import test from "node:test";
import assert from "node:assert/strict";
import app from "../src/index";
import { crearBaseDatosD1 } from "./d1";
import { migrar } from "../src/migraciones";
import { asegurarTablasMultiTenant, registrarCorreoDirectorio } from "../src/inquilinos";
import { asegurarTablaLimitesRed } from "../src/seguridad-red";
import { cifrarSecreto, firmarHmacDigestRespaldo } from "../src/cifrado";
import { hashClave } from "../src/seguridad";
import { ejecutarMantenimientoNocturno, limpiarBorradoresNotasHuerfanos } from "../src/mantenimiento";
import {
  guardarConfigCloudflare,
  listarSnapshotsBindingsCloudflare,
  revertirBindingsD1Cloudflare,
  sincronizarBindingsD1Cloudflare,
} from "../src/cloudflare-api";
import {
  ErrorRespaldoTamano,
  leerRespaldoCualquierFormato,
  verificarIntegridadRespaldo,
} from "../src/rutas/restaurar";
import { ejecutarRespaldoR2, type AlmacenR2 } from "../src/respaldos-r2";
import { fechaCaracas } from "../src/comun";

const MASTER_KEY = "ClaveMaestraPruebasV570Tecnicas!";
const SUPER_EMAIL = "super@v57.test";
const ADMIN_EMAIL = "admin@v57.test";
const CAJERO_EMAIL = "cajero@v57.test";
const PASS = "ClaveSegura2026!";

async function inicializarBase() {
  const db = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY,
    SUPER_ADMIN_EMAIL: SUPER_EMAIL,
  };
  await migrar(db);
  await asegurarTablasMultiTenant(db);
  await asegurarTablaLimitesRed(db);
  const hash = await hashClave(PASS, env);
  const hoy = fechaCaracas();
  await db.batch([
    db.prepare(
      `INSERT OR REPLACE INTO perfil_emisor (id, instalado, nombre_razon_social, rif, direccion_fiscal, tasa_bcv, tasa_bcv_fecha, tasa_bcv_modo, tipo_contribuyente)
       VALUES (1, 1, 'Pruebas v5.7 C.A.', 'J-50123456-7', 'Caracas', '50.00', ?, 'MANUAL', 'ORDINARIO')`
    ).bind(`${hoy}T12:00:00.000Z`),
    db.prepare(`INSERT INTO usuarios (nombre, email, password_hash, rol, activo, debe_cambiar_clave) VALUES ('Super', ?, ?, 'SUPER_ADMIN', 1, 0)`).bind(SUPER_EMAIL, hash),
    db.prepare(`INSERT INTO usuarios (nombre, email, password_hash, rol, activo, debe_cambiar_clave) VALUES ('Admin', ?, ?, 'ADMIN', 1, 0)`).bind(ADMIN_EMAIL, hash),
    db.prepare(`INSERT INTO usuarios (nombre, email, password_hash, rol, activo, debe_cambiar_clave) VALUES ('Cajero', ?, ?, 'CAJERO', 1, 0)`).bind(CAJERO_EMAIL, hash),
  ]);
  await registrarCorreoDirectorio(db, SUPER_EMAIL, "principal", "SUPER_ADMIN", env);
  await registrarCorreoDirectorio(db, ADMIN_EMAIL, "principal", "ADMIN", env);
  await registrarCorreoDirectorio(db, CAJERO_EMAIL, "principal", "CAJERO", env);
  return { db, env, hoy };
}

async function login(env: Record<string, unknown>, email: string, clave = PASS): Promise<string> {
  const r = await app.fetch(
    new Request("https://facturayave.com/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://facturayave.com" },
      body: JSON.stringify({ email, clave }),
    }),
    env as never
  );
  assert.equal(r.status, 200, `Login falló para ${email}: ${await r.clone().text()}`);
  const setCookies = r.headers.getSetCookie?.() || [r.headers.get("set-cookie") || ""];
  return setCookies
    .map((c) => c.split(";")[0])
    .filter(Boolean)
    .join("; ");
}

async function reqApi(
  env: Record<string, unknown>,
  ruta: string,
  opts: { method?: string; cookie?: string; body?: unknown; rawBody?: BodyInit; headers?: Record<string, string> } = {}
) {
  const headers: Record<string, string> = {
    Origin: "https://facturayave.com",
    ...(opts.headers || {}),
  };
  if (opts.cookie) headers.Cookie = opts.cookie;
  let body: BodyInit | undefined = opts.rawBody;
  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  const r = await app.fetch(
    new Request(`https://facturayave.com${ruta}`, { method: opts.method || "GET", headers, body }),
    env as never
  );
  const texto = await r.text();
  let json: Record<string, any> | null = null;
  try { json = JSON.parse(texto); } catch {}
  return { status: r.status, json, texto };
}

async function comprimirGzip(texto: string): Promise<Uint8Array> {
  const cs = new CompressionStream("gzip");
  const writer = cs.writable.getWriter();
  const writeP = writer.write(new TextEncoder().encode(texto)).then(() => writer.close());
  const reader = cs.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value?.byteLength) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  await writeP;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const ch of chunks) {
    out.set(ch, pos);
    pos += ch.byteLength;
  }
  return out;
}

// ============================================================================
// 3.1 Borradores huérfanos de Notas de Crédito/Débito (>24h)
// ============================================================================
test("v5.7 (3.1): limpieza nocturna purga borradores huérfanos NC/ND >24h y respeta recientes, facturas borrador y emitidos", async () => {
  const { db, env } = await inicializarBase();
  const ahoraMs = Date.parse("2026-11-28T12:00:00.000Z");
  const hace30h = new Date(ahoraMs - 30 * 3_600_000).toISOString();
  const hace48h = new Date(ahoraMs - 48 * 3_600_000).toISOString().replace("T", " ").slice(0, 19);
  const hace4h = new Date(ahoraMs - 4 * 3_600_000).toISOString();
  const hace72h = new Date(ahoraMs - 72 * 3_600_000).toISOString();

  await db.prepare(`INSERT INTO clientes (rif_cedula, nombre_apellido, direccion) VALUES ('V-12345678-0', 'Cliente Prueba', 'Caracas')`).run();
  const cli = await db.prepare(`SELECT id FROM clientes LIMIT 1`).first<{ id: number }>();
  const usr = await db.prepare(`SELECT id FROM usuarios LIMIT 1`).first<{ id: number }>();

  const insertarDoc = async (p: {
    tipo: "FACTURA" | "PRESUPUESTO";
    esNc: number;
    esNd: number;
    estado: "BORRADOR" | "EMITIDO";
    numero: number | null;
    creadoEn: string;
  }) => {
    const r = await db
      .prepare(
        `INSERT INTO documentos (tipo, es_nota_credito, es_nota_debito, modo, estado, numero, cliente_id, cliente_rif, cliente_nombre, tasa_e8, subtotal_usd, iva_usd, total_usd, subtotal_bs, iva_bs, total_bs, creado_en, creado_por)
         VALUES (?, ?, ?, 'PRACTICA', ?, ?, ?, 'V-12345678-0', 'Cliente Prueba', 5000000000, 1000, 160, 1160, 50000, 8000, 58000, ?, ?)
         RETURNING id`
      )
      .bind(p.tipo, p.esNc, p.esNd, p.estado, p.numero, cli!.id, p.creadoEn, usr!.id)
      .first<{ id: number }>();
    const docId = r!.id;
    await db.batch([
      db
        .prepare(
          `INSERT INTO documento_renglones (documento_id, orden, tipo, descripcion, cantidad_milli, precio_usd, alicuota_cent, monto_usd, monto_bs)
           VALUES (?, 1, 'SERVICIO', 'Item prueba', 1000, 1000, 1600, 1000, 50000)`
        )
        .bind(docId),
      db
        .prepare(
          `INSERT INTO documento_impuestos (documento_id, alicuota_cent, base_usd, iva_usd, base_bs, iva_bs)
           VALUES (?, 1600, 1000, 160, 50000, 8000)`
        )
        .bind(docId),
    ]);
    return docId;
  };

  const idNcHuerfana = await insertarDoc({ tipo: "FACTURA", esNc: 1, esNd: 0, estado: "BORRADOR", numero: null, creadoEn: hace30h });
  const idNdHuerfana = await insertarDoc({ tipo: "FACTURA", esNc: 0, esNd: 1, estado: "BORRADOR", numero: null, creadoEn: hace48h });
  const idNcReciente = await insertarDoc({ tipo: "FACTURA", esNc: 1, esNd: 0, estado: "BORRADOR", numero: null, creadoEn: hace4h });
  const idFacturaBorrador = await insertarDoc({ tipo: "FACTURA", esNc: 0, esNd: 0, estado: "BORRADOR", numero: null, creadoEn: hace72h });
  const idPresupuestoBorrador = await insertarDoc({ tipo: "PRESUPUESTO", esNc: 0, esNd: 0, estado: "BORRADOR", numero: null, creadoEn: hace72h });
  const idNcEmitida = await insertarDoc({ tipo: "FACTURA", esNc: 1, esNd: 0, estado: "EMITIDO", numero: 1, creadoEn: hace72h });

  const res = await limpiarBorradoresNotasHuerfanos(db, { ahoraMs });
  assert.equal(res.eliminados, 2, "Debe eliminar exactamente las 2 notas borrador huérfanas >24h");
  assert.deepEqual(res.ids.sort((a, b) => a - b), [idNcHuerfana, idNdHuerfana].sort((a, b) => a - b));

  // Verificar que sus renglones e impuestos también desaparecieron
  const huerfanosRest = await db
    .prepare(`SELECT COUNT(*) AS n FROM documentos WHERE id IN (?, ?)`)
    .bind(idNcHuerfana, idNdHuerfana)
    .first<{ n: number }>();
  const rengRest = await db
    .prepare(`SELECT COUNT(*) AS n FROM documento_renglones WHERE documento_id IN (?, ?)`)
    .bind(idNcHuerfana, idNdHuerfana)
    .first<{ n: number }>();
  const impRest = await db
    .prepare(`SELECT COUNT(*) AS n FROM documento_impuestos WHERE documento_id IN (?, ?)`)
    .bind(idNcHuerfana, idNdHuerfana)
    .first<{ n: number }>();
  assert.equal(huerfanosRest?.n, 0);
  assert.equal(rengRest?.n, 0);
  assert.equal(impRest?.n, 0);

  // Verificar que los 4 documentos protegidos siguen intactos
  const { results: vivos } = await db.prepare(`SELECT id FROM documentos ORDER BY id ASC`).all<{ id: number }>();
  assert.deepEqual(
    vivos.map((v) => v.id),
    [idNcReciente, idFacturaBorrador, idPresupuestoBorrador, idNcEmitida].sort((a, b) => a - b),
    "No debe tocar NC recientes (<24h), facturas/presupuestos borrador ni NC emitidas"
  );

  // Insertar otro huérfano >24h real (respecto a Date.now()) y verificar que ejecutarMantenimientoNocturno lo purga y reporta
  const hace36hReal = new Date(Date.now() - 36 * 3_600_000).toISOString();
  await insertarDoc({ tipo: "FACTURA", esNc: 1, esNd: 0, estado: "BORRADOR", numero: null, creadoEn: hace36hReal });
  const mant = await ejecutarMantenimientoNocturno(db, env, {
    tipo: "NOCTURNO_MANUAL",
    fetchFn: async () => new Response("{}", { status: 503 }),
  });
  assert.equal(mant.borradores_notas_purgados, 1);
  assert.ok(
    mant.acciones_sanacion.some((a) => a.includes("borrador(es) huérfano(s) de NC/ND")),
    `Debe registrar la purga en acciones_sanacion: ${JSON.stringify(mant.acciones_sanacion)}`
  );
});

// ============================================================================
// 3.2 Historial de cobros SaaS sin tope 1200 + paginación + índice 0025
// ============================================================================
test("v5.7 (3.2): historial de cobros SaaS con 130 inquilinos × 14 meses (1.820 filas) sin truncamiento e índice 0025", async () => {
  const { db, env } = await inicializarBase();
  const cSuper = await login(env, SUPER_EMAIL);

  // Verificar existencia de índices creados por migración 0025 + asegurarTablasMultiTenant
  const idxCobros = await db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_mt_cobros_saas_inq_periodo'`)
    .first<{ name: string }>();
  const idxNotas = await db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_doc_borrador_notas'`)
    .first<{ name: string }>();
  assert.equal(idxCobros?.name, "idx_mt_cobros_saas_inq_periodo");
  assert.equal(idxNotas?.name, "idx_doc_borrador_notas");

  // Poblar 130 inquilinos × 14 meses = 1.820 cobros SaaS (supera holgadamente el antiguo LIMIT 1200)
  const meses = [
    "2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03", "2026-04",
    "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11",
  ];
  const stmtsInq: D1PreparedStatement[] = [];
  for (let i = 1; i <= 130; i++) {
    const cod = `DB_${i}`;
    stmtsInq.push(
      db
        .prepare(
          `INSERT INTO _mt_inquilinos (codigo, tipo_db, nombre_negocio, rif, nombre_dueno, email_dueno, activo)
           VALUES (?, 'PREFIJO', ?, ?, 'Dueño', ?, 1)`
        )
        .bind(cod, `Empresa ${i} C.A.`, `J-${40000000 + i}-0`, `emp${i}@v57.test`)
    );
  }
  await db.batch(stmtsInq);

  for (let i = 1; i <= 130; i++) {
    const cod = `DB_${i}`;
    const loteCobros = meses.map((mes, idx) =>
      db
        .prepare(
          `INSERT INTO _mt_cobros_saas (inquilino_codigo, periodo_ym, monto_usd_cent, total_usd_cent, total_bs_cent, tasa_e8, concepto, estado)
           VALUES (?, ?, 1000, 1160, 58000, 5000000000, ?, ?)`
        )
        .bind(cod, mes, `Suscripción ${mes}`, idx < 12 ? "PAGADO" : "EMITIDO")
    );
    await db.batch(loteCobros);
  }

  // 1) Recorrer TODAS las páginas de GET /api/inquilinos/cobros -> deben salir las 1.820 filas sin pérdida
  const idsVistos = new Set<number>();
  let pagina = 1;
  let hayMas = true;
  while (hayMas) {
    const r = await reqApi(env, `/api/inquilinos/cobros?pagina=${pagina}&limite=200`, { cookie: cSuper });
    assert.equal(r.status, 200, r.texto);
    assert.equal(r.json!.total, 1820);
    assert.equal(r.json!.total_paginas, 10);
    for (const cb of r.json!.cobros) idsVistos.add(cb.id);
    hayMas = Boolean(r.json!.hay_mas);
    pagina++;
    assert.ok(pagina <= 15, "Bucle infinito inesperado en paginación");
  }
  assert.equal(idsVistos.size, 1820, "Debe paginar el total completo de 1.820 cobros sin tope 1200");

  // 2) Filtrar por el mes más antiguo (2025-10, que antes quedaba fuera del LIMIT 1200)
  const rMesAnt = await reqApi(env, `/api/inquilinos/cobros?periodo=2025-10&limite=200`, { cookie: cSuper });
  assert.equal(rMesAnt.status, 200);
  assert.equal(rMesAnt.json!.total, 130);
  assert.equal(rMesAnt.json!.cobros.length, 130);

  // 3) Filtrar por un inquilino específico (DB_130) -> sus 14 meses completos
  const rInq130 = await reqApi(env, `/api/inquilinos/DB_130/cobros?limite=50`, { cookie: cSuper });
  assert.equal(rInq130.status, 200);
  assert.equal(rInq130.json!.total, 14);
  assert.equal(rInq130.json!.cobros.length, 14);

  // 4) GET /api/inquilinos debe devolver cobros recientes para TODOS los 130 inquilinos (incluyendo DB_1 y DB_130)
  const rListado = await reqApi(env, `/api/inquilinos`, { cookie: cSuper });
  assert.equal(rListado.status, 200);
  const mapaRec = new Map<string, any[]>((rListado.json!.inquilinos as any[]).map((x) => [x.codigo, x.cobros_recientes]));
  assert.equal(mapaRec.get("DB_1")?.length, 6);
  assert.equal(mapaRec.get("DB_130")?.length, 6);
});

// ============================================================================
// 3.3 Tasa manual en pagos Bs contrastada contra perfil_emisor.tasa_bcv
// ============================================================================
test("v5.7 (3.3): pago en Bs con tasa manual fuera de tolerancia (>5%) devuelve 409 TASA_DISTINTA; ADMIN puede confirmar con auditoría", async () => {
  const { db, env, hoy } = await inicializarBase();
  const cAdmin = await login(env, ADMIN_EMAIL);
  const cCajero = await login(env, CAJERO_EMAIL);

  // Crear cliente, servicio y emitir factura por $100 + IVA = $116
  const rCli = await reqApi(env, "/api/clientes", {
    method: "POST",
    cookie: cAdmin,
    body: { rif_cedula: "V-20111222-0", nombre_apellido: "Cliente Pago", direccion: "Caracas" },
  });
  assert.equal(rCli.status, 200, rCli.texto);

  const rDraft = await reqApi(env, "/api/documentos", {
    method: "POST",
    cookie: cAdmin,
    body: {
      tipo: "FACTURA",
      cliente_id: rCli.json!.id,
      condicion: "CREDITO",
      dias_credito: 15,
      lineas: [{ tipo: "SERVICIO", descripcion: "Consultoría", cantidad: "1", precio_usd: "100,00", alicuota_iva: 16 }],
    },
  });
  assert.equal(rDraft.status, 200, rDraft.texto);
  const docId = rDraft.json!.id;
  const rEmit = await reqApi(env, `/api/documentos/${docId}/emitir`, { method: "POST", cookie: cAdmin, body: {} });
  assert.equal(rEmit.status, 200, rEmit.texto);

  // 1) CAJERO intenta registrar pago en Bs con tasa 80,00 (desv +60% vs 50,00) -> 409, puede_forzar = false
  const rCajBloq = await reqApi(env, "/api/pagos", {
    method: "POST",
    cookie: cCajero,
    body: { documento_id: docId, metodo: "PAGO_MOVIL", moneda: "BS", monto: "800,00", tasa: "80,00", fecha: hoy },
  });
  assert.equal(rCajBloq.status, 409, rCajBloq.texto);
  assert.equal(rCajBloq.json!.codigo, "TASA_DISTINTA");
  assert.equal(rCajBloq.json!.puede_forzar, false);

  // 2) CAJERO tampoco puede forzar aunque envíe confirmar_tasa_distinta: true
  const rCajForzar = await reqApi(env, "/api/pagos", {
    method: "POST",
    cookie: cCajero,
    body: { documento_id: docId, metodo: "PAGO_MOVIL", moneda: "BS", monto: "800,00", tasa: "80,00", fecha: hoy, confirmar_tasa_distinta: true },
  });
  assert.equal(rCajForzar.status, 409);
  assert.equal(rCajForzar.json!.codigo, "TASA_DISTINTA");

  // 3) ADMIN sin confirmar_tasa_distinta -> 409 con puede_forzar = true
  const rAdmBloq = await reqApi(env, "/api/pagos", {
    method: "POST",
    cookie: cAdmin,
    body: { documento_id: docId, metodo: "PAGO_MOVIL", moneda: "BS", monto: "800,00", tasa: "80,00", fecha: hoy },
  });
  assert.equal(rAdmBloq.status, 409);
  assert.equal(rAdmBloq.json!.codigo, "TASA_DISTINTA");
  assert.equal(rAdmBloq.json!.puede_forzar, true);
  assert.equal(rAdmBloq.json!.desviacion_pct, 60);

  // 4) Tasa dentro del margen ±5% (52,00 = +4%) -> 200 sin override
  const rDentroRango = await reqApi(env, "/api/pagos", {
    method: "POST",
    cookie: cCajero,
    body: { documento_id: docId, metodo: "PAGO_MOVIL", moneda: "BS", monto: "520,00", tasa: "52,00", fecha: hoy },
  });
  assert.equal(rDentroRango.status, 200, rDentroRango.texto);

  // 5) Tolerancia configurable (MAX_DESVIACION_TASA_PAGO_PCT=2): +4% (52,00) ahora se bloquea con 409
  const envEstricto = { ...env, MAX_DESVIACION_TASA_PAGO_PCT: "2" };
  const rEstricto = await reqApi(envEstricto, "/api/pagos", {
    method: "POST",
    cookie: cCajero,
    body: { documento_id: docId, metodo: "PAGO_MOVIL", moneda: "BS", monto: "520,00", tasa: "52,00", fecha: hoy },
  });
  assert.equal(rEstricto.status, 409);
  assert.equal(rEstricto.json!.codigo, "TASA_DISTINTA");
  assert.equal(rEstricto.json!.tolerancia_pct, 2);

  // 6) ADMIN confirma con confirmar_tasa_distinta: true -> 200 y auditoría TASA_PAGO_DISTINTA_OVERRIDE registrada
  const rAdmOk = await reqApi(env, "/api/pagos", {
    method: "POST",
    cookie: cAdmin,
    body: { documento_id: docId, metodo: "PAGO_MOVIL", moneda: "BS", monto: "800,00", tasa: "80,00", fecha: hoy, confirmar_tasa_distinta: true },
  });
  assert.equal(rAdmOk.status, 200, rAdmOk.texto);
  const audit = await db
    .prepare(`SELECT accion, detalle FROM auditoria WHERE accion = 'TASA_PAGO_DISTINTA_OVERRIDE' ORDER BY id DESC LIMIT 1`)
    .first<{ accion: string; detalle: string }>();
  assert.equal(audit?.accion, "TASA_PAGO_DISTINTA_OVERRIDE");
  assert.ok(String(audit?.detalle || "").includes("ingresada=80.0000"), audit?.detalle);
  assert.ok(String(audit?.detalle || "").includes("vigente=50.0000"), audit?.detalle);
});

// ============================================================================
// 3.5 Snapshot previo de bindings Cloudflare + reversión tras fallo simulado
// ============================================================================
test("v5.7 (3.5): auto-sync de bindings guarda copia previa antes del PATCH y revierte tras fallo simulado", async () => {
  const { db, env } = await inicializarBase();
  const cSuper = await login(env, SUPER_EMAIL);
  const cAdmin = await login(env, ADMIN_EMAIL);

  const objetosR2 = new Map<string, string>();
  const r2Mock = {
    async put(key: string, val: string) {
      objetosR2.set(key, String(val));
      return { key };
    },
  };
  const envConR2 = { ...env, RESPALDOS_R2: r2Mock };

  await guardarConfigCloudflare(db, envConR2, {
    account_id: "acc1234567890abcdef1234567890ab",
    api_token: "cf-token-prueba-v57",
    worker_name: "facturaya",
    plan_d1: "PRO_5USD",
  });
  await db
    .prepare(
      `INSERT INTO _mt_inquilinos (codigo, tipo_db, nombre_negocio, rif, nombre_dueno, email_dueno, activo, d1_uuid, d1_nombre)
       VALUES ('DB_1', 'BINDING', 'Cliente 1', 'J-40123456-7', 'Dueño', 'c1@v57.test', 1, '11111111-1111-4111-8111-111111111111', 'facturaya_db_1')`
    )
    .run();

  const bindingsIniciales = [
    { type: "d1", name: "DB", id: "00000000-0000-4000-8000-000000000000" },
    { type: "d1", name: "DB_DEMO", id: "e9d338be-05e8-4922-8b7c-33d14e8da116" },
    { type: "r2_bucket", name: "RESPALDOS_R2", bucket_name: "facturaya-respaldos" },
    { type: "secret_text", name: "MASTER_KEY" },
    { type: "assets", name: "ASSETS" },
  ];

  // 1) Simular fallo HTTP 500 a mitad del PATCH en Cloudflare
  const fetchFalloPatch: typeof fetch = async (_url, init) => {
    if ((init?.method || "GET") === "GET") {
      return new Response(JSON.stringify({ success: true, result: { bindings: bindingsIniciales } }), { status: 200 });
    }
    return new Response(JSON.stringify({ success: false, errors: [{ message: "Simulated partial PATCH failure" }] }), { status: 500 });
  };

  const syncFallido = await sincronizarBindingsD1Cloudflare(db, envConR2, undefined, fetchFalloPatch);
  assert.equal(syncFallido.ok, false);
  assert.ok(syncFallido.snapshot_id, "Debe devolver snapshot_id guardado antes del PATCH fallido");

  // Verificar snapshot persistido en D1 y en R2, sin secretos ni assets
  const snaps = await listarSnapshotsBindingsCloudflare(db);
  assert.equal(snaps.length, 1);
  assert.equal(snaps[0].id, syncFallido.snapshot_id);
  assert.deepEqual(snaps[0].cambios_previstos, ["DB_1"]);
  assert.equal(snaps[0].bindings.some((b) => b.type === "secret_text" || b.type === "assets"), false);
  assert.equal(snaps[0].bindings.some((b) => b.name === "DB" && b.type === "d1"), true);
  assert.ok(objetosR2.has(`sistema/bindings-snapshots/${syncFallido.snapshot_id}.json`), "Debe respaldar copia en R2");

  // 2) Verificar reversión al snapshot previo
  let payloadPatchRevert: Record<string, any> | null = null;
  const fetchRevertOk: typeof fetch = async (_url, init) => {
    assert.equal(init?.method, "PATCH");
    const fd = init?.body as FormData;
    payloadPatchRevert = JSON.parse(String(fd.get("settings") || "{}"));
    return new Response(JSON.stringify({ success: true, result: {} }), { status: 200 });
  };

  const rev = await revertirBindingsD1Cloudflare(db, envConR2, syncFallido.snapshot_id, fetchRevertOk);
  assert.equal(rev.ok, true, rev.error);
  assert.equal(rev.snapshot_id, syncFallido.snapshot_id);
  assert.deepEqual(rev.d1_bindings, ["DB", "DB_DEMO"]);
  assert.ok(payloadPatchRevert);
  assert.deepEqual(payloadPatchRevert!.keep_bindings, ["secret_text", "assets"]);
  assert.equal(payloadPatchRevert!.keep_assets, true);
  assert.equal(
    (payloadPatchRevert!.bindings as any[]).some((b) => b.name === "DB_1"),
    false,
    "La reversión debe restaurar exactamente los bindings previos al PATCH fallido"
  );

  // 3) Verificar endpoints SUPER_ADMIN y RBAC
  const rListSuper = await reqApi(envConR2, "/api/inquilinos/cloudflare/bindings-snapshots", { cookie: cSuper });
  assert.equal(rListSuper.status, 200);
  assert.equal(rListSuper.json!.snapshots.length, 1);

  const rListAdmin = await reqApi(envConR2, "/api/inquilinos/cloudflare/bindings-snapshots", { cookie: cAdmin });
  assert.equal(rListAdmin.status, 403, "Solo SUPER_ADMIN puede consultar snapshots de Cloudflare");

  const rRevClaveMal = await reqApi(envConR2, "/api/inquilinos/cloudflare/bindings-revertir", {
    method: "POST",
    cookie: cSuper,
    body: { snapshot_id: syncFallido.snapshot_id, clave: "ClaveIncorrecta!" },
  });
  assert.equal(rRevClaveMal.status, 401, "Debe exigir contraseña válida del Súper Admin");
});

// ============================================================================
// 3.7 Restauración .json.gz: límite anti zip-bomb + verificación HMAC antes de tocar BD
// ============================================================================
test("v5.7 (3.7): respaldos .json.gz rechazan archivo inflado (zip-bomb) y firma HMAC inválida sin tocar la BD", async () => {
  const { db, env } = await inicializarBase();
  const cAdmin = await login(env, ADMIN_EMAIL);

  // 1) Crear una bomba gzip de ~1,5 MB descomprimidos (comprimida pesa solo unos pocos KB)
  const relleno = "A".repeat(1_500_000);
  const gzBomba = await comprimirGzip(JSON.stringify({ version: 2, relleno }));
  assert.ok(gzBomba.byteLength < 10_000, `El gzip de prueba debe ser compacto (${gzBomba.byteLength} B)`);

  // leerRespaldoCualquierFormato debe abortar durante el streaming al exceder maxBytes
  await assert.rejects(
    () => leerRespaldoCualquierFormato(gzBomba, { maxBytes: 128 * 1024 }),
    (err: unknown) => err instanceof ErrorRespaldoTamano && err.code === "RESPALDO_DEMASIADO_GRANDE" && err.status === 413
  );

  // Endpoint POST /api/sistema/restaurar/validar-archivo con límite de 1 MB debe devolver HTTP 413
  const envLimite1Mb = { ...env, MAX_BYTES_RESPALDO_MB: "1" };
  const rBomba = await reqApi(envLimite1Mb, "/api/sistema/restaurar/validar-archivo", {
    method: "POST",
    cookie: cAdmin,
    rawBody: gzBomba as unknown as BodyInit,
    headers: { "Content-Type": "application/gzip" },
  });
  assert.equal(rBomba.status, 413, rBomba.texto);
  assert.equal(rBomba.json!.codigo, "RESPALDO_DEMASIADO_GRANDE");

  // 2) Generar un respaldo real v2 en R2, alterarle un dato interno y verificar rechazo DIGEST_INVALIDO y FIRMA_INVALIDA
  const objetos = new Map<string, Uint8Array>();
  const bucket: AlmacenR2 = {
    async put(key, val) {
      const b = val instanceof Uint8Array ? val : new Uint8Array(await new Response(val as BodyInit).arrayBuffer());
      objetos.set(key, b);
      return { key, size: b.byteLength };
    },
    async get() { return null; },
    async list() { return { objects: [], truncated: false }; },
    async delete() {},
  };
  await db.prepare(`INSERT INTO integraciones (clave, valor, actualizado_en) VALUES ('sec_test', ?, datetime('now'))`).bind(await cifrarSecreto("SECRETO", env)).run();
  const rResp = await ejecutarRespaldoR2(db, { ...env, RESPALDOS_R2: bucket }, { tipo: "manual", hoyIso: "2026-11-28" });
  assert.equal(rResp.ok, true);
  const gzValido = objetos.get(rResp.claves[0])!;

  // Archivo válido pasa validación completa con HTTP 200
  const rValOk = await reqApi(env, "/api/sistema/restaurar/validar-archivo", {
    method: "POST",
    cookie: cAdmin,
    rawBody: gzValido as unknown as BodyInit,
    headers: { "Content-Type": "application/gzip" },
  });
  assert.equal(rValOk.status, 200, rValOk.texto);
  assert.equal(rValOk.json!.algoritmo, "hmac:v2");

  // Alterar los datos internos del JSON manteniendo firma_hmac y sha256_datos viejos -> DIGEST_INVALIDO (400)
  const parsed = await leerRespaldoCualquierFormato(gzValido);
  const neg = parsed.negocios.principal;
  neg.datos.clientes.push({ id: 999, rif_cedula: "V-99999999-9", nombre_apellido: "Inyectado" });
  const verAlterado = await verificarIntegridadRespaldo(parsed, env);
  assert.equal(verAlterado.ok, false);
  if (!verAlterado.ok) assert.equal(verAlterado.codigo, "DIGEST_INVALIDO");

  const gzAlterado = await comprimirGzip(JSON.stringify(parsed));
  const rValMal = await reqApi(env, "/api/sistema/restaurar/validar-archivo", {
    method: "POST",
    cookie: cAdmin,
    rawBody: gzAlterado as unknown as BodyInit,
    headers: { "Content-Type": "application/gzip" },
  });
  assert.equal(rValMal.status, 400);

  // 3) En una BD vacía, enviar firma HMAC v2 falsa a /api/sistema/restaurar/iniciar debe rechazar con 400 SIN tocar ajustes ni BD
  const dbVacia = crearBaseDatosD1(":memory:");
  const envVacia: Record<string, unknown> = { DB: dbVacia, MASTER_KEY, SUPER_ADMIN_EMAIL: SUPER_EMAIL };
  await migrar(dbVacia);
  await asegurarTablasMultiTenant(dbVacia);
  await asegurarTablaLimitesRed(dbVacia);
  const hash = await hashClave(PASS, envVacia);
  await dbVacia.batch([
    dbVacia.prepare(`INSERT OR REPLACE INTO perfil_emisor (id, instalado, nombre_razon_social, rif, direccion_fiscal, tasa_bcv) VALUES (1, 1, 'Vacia C.A.', 'J-50123456-7', 'Caracas', 50)`),
    dbVacia.prepare(`INSERT INTO usuarios (nombre, email, password_hash, rol, activo, debe_cambiar_clave) VALUES ('Admin', ?, ?, 'ADMIN', 1, 0)`).bind(ADMIN_EMAIL, hash),
  ]);
  await registrarCorreoDirectorio(dbVacia, ADMIN_EMAIL, "principal", "ADMIN", envVacia);
  const cAdmVacia = await login(envVacia, ADMIN_EMAIL);

  const firmaOtroSecreto = await firmarHmacDigestRespaldo("PRACTICA", neg.sha256_datos, neg.conteos, neg.sumas, { MASTER_KEY: "OtraLlaveMaestraDistinta!" });
  const rIniMal = await reqApi(envVacia, "/api/sistema/restaurar/iniciar", {
    method: "POST",
    cookie: cAdmVacia,
    body: {
      clave: PASS,
      manifiesto: {
        version: 2,
        modo_origen: "PRACTICA",
        conteos: neg.conteos,
        sumas: neg.sumas,
        sha256_datos: neg.sha256_datos,
        firma_hmac: firmaOtroSecreto,
      },
    },
  });
  assert.equal(rIniMal.status, 400, rIniMal.texto);

  // Confirmar que NO se escribió ningún estado de restauración en ajustes
  const estRest = await dbVacia
    .prepare(`SELECT COUNT(*) AS n FROM ajustes WHERE clave LIKE 'restauracion%'`)
    .first<{ n: number }>();
  assert.equal(estRest?.n, 0, "Una firma HMAC inválida nunca debe crear estado ni modificar la BD");
});
