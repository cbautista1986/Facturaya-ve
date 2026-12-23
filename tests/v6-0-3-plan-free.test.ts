import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import app from "../src/index";
import { crearBaseDatosD1 } from "./d1";
import {
  asegurarTablasMultiTenant,
  crearDbInquilino,
  migrarInquilinoPrefijoADedicada,
  MT_ESQUEMA_VERSION,
  obtenerDiagnosticoPlanCloudflare,
  prefijoTablaDeCodigo,
  reescribirSqlInquilino,
  TABLAS_DATOS_INQUILINO,
  verificarAislamientoPrefijo,
} from "../src/inquilinos";
import { migrar } from "../src/migraciones";
import {
  calcularMaxLotesDiaFree,
  CRON_MANTENIMIENTO_NOCTURNO_LOTES,
  esCronMantenimientoNocturno,
  limpiarBorradoresNotasHuerfanos,
} from "../src/mantenimiento";
import {
  MAX_PROMOCION_MENSUAL_R2_LOTE,
  podarRespaldosDiariosR2,
  promoverArchivoMensualR2Lote,
} from "../src/respaldos-r2";
import {
  esModoPlanFree,
  hashClave,
  necesitaRehashClave,
  resolverIteracionesPbkdf2,
} from "../src/seguridad";
import {
  DIAS_COBRO_SAAS_AUTO,
  ejecutarCobroAutomaticoDia1,
  MAX_COBROS_SAAS_POR_TURNO_FREE,
} from "../src/suscripciones";
import {
  MAX_DIAS_INFORME_FREE,
  MAX_FILAS_INFORME_FREE,
  MAX_FILAS_POR_COBRAR_FREE,
} from "../src/rutas/informes";

function crearD1Memoria(): D1Database {
  return crearBaseDatosD1(":memory:");
}

function crearR2Memoria() {
  const objetos = new Map<string, { data: Uint8Array; uploaded: Date; customMetadata?: Record<string, string> }>();
  return {
    objetos,
    async put(key: string, value: ArrayBuffer | Uint8Array | string | ReadableStream<Uint8Array>, opts?: { customMetadata?: Record<string, string> }) {
      let bytes: Uint8Array;
      if (typeof value === "string") {
        bytes = new TextEncoder().encode(value);
      } else if (value instanceof Uint8Array) {
        bytes = value;
      } else if (value instanceof ArrayBuffer) {
        bytes = new Uint8Array(value);
      } else {
        const reader = value.getReader();
        const chunks: Uint8Array[] = [];
        while (true) {
          const { done, value: ch } = await reader.read();
          if (done) break;
          if (ch) chunks.push(ch);
        }
        const total = chunks.reduce((a, b) => a + b.length, 0);
        bytes = new Uint8Array(total);
        let off = 0;
        for (const c of chunks) {
          bytes.set(c, off);
          off += c.length;
        }
      }
      objetos.set(key, { data: bytes, uploaded: new Date(), customMetadata: opts?.customMetadata });
      return { key, size: bytes.length, uploaded: new Date() };
    },
    async get(key: string) {
      const obj = objetos.get(key);
      if (!obj) return null;
      return {
        key,
        size: obj.data.length,
        uploaded: obj.uploaded,
        customMetadata: obj.customMetadata,
        async arrayBuffer() {
          return obj.data.slice().buffer;
        },
        async text() {
          return new TextDecoder().decode(obj.data);
        },
      };
    },
    async list(opts?: { prefix?: string; cursor?: string }) {
      const prefix = opts?.prefix || "";
      const list = Array.from(objetos.entries())
        .filter(([k]) => k.startsWith(prefix))
        .map(([key, v]) => ({
          key,
          size: v.data.length,
          uploaded: v.uploaded,
          customMetadata: v.customMetadata,
        }));
      return { objects: list, truncated: false };
    },
    async delete(keys: string | string[]) {
      const arr = Array.isArray(keys) ? keys : [keys];
      for (const k of arr) objetos.delete(k);
    },
  };
}

async function reqApi(
  env: Record<string, unknown>,
  ruta: string,
  opts: { method?: string; body?: unknown; cookie?: string } = {}
) {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.cookie) headers["Cookie"] = opts.cookie;
  const req = new Request(`https://facturayave.test${ruta}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const res = await app.fetch(req, env as any);
  const cookies =
    typeof (res.headers as any).getSetCookie === "function"
      ? ((res.headers as any).getSetCookie() as string[])
      : [res.headers.get("set-cookie") || ""].filter(Boolean);
  const pares = cookies
    .map((s) => s.split(";")[0]?.trim())
    .filter((s) => Boolean(s && (s.startsWith("sid=") || s.startsWith("inq="))));
  let json: Record<string, any> | null = null;
  try {
    json = (await res.json()) as Record<string, any>;
  } catch {
    json = null;
  }
  return { status: res.status, json, cookie: pares.join("; ") };
}

async function instalarPrincipal(
  rawDb: D1Database,
  emailSuper = "super@facturayave.test",
  extraEnv: Record<string, unknown> = {}
) {
  const env: Record<string, unknown> = {
    DB: rawDb,
    MASTER_KEY: "clave-maestra-v603-pruebas-seguras!!",
    SUPER_ADMIN_EMAIL: emailSuper,
    MODO_PLAN_FREE: "1",
    ...extraEnv,
  };
  const r = await reqApi(env, "/api/instalar", {
    method: "POST",
    body: {
      nombre: "EXENET Principal C.A.",
      rif: "J-50000101-1",
      direccion: "Av. Principal de Caracas",
      telefono: "04120000001",
      email: emailSuper,
      clave: "SuperPassword!2026",
      tipo_contribuyente: "ORDINARIO",
      medio_facturacion: "APP_SENIAT",
    },
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return { env, cookie: r.cookie };
}

test("v6.0.3 (1): Fix definitivo MODO PRÁCTICA — instalar, reiniciar-fabrica y autocuración v602->v603 dejan siempre en REAL", async () => {
  const rawDb = crearD1Memoria();
  const { env, cookie } = await instalarPrincipal(rawDb);

  // 1) Al instalar recién, /api/estado debe arrancar directamente en REAL (jamás en PRACTICA)
  const est1 = await reqApi(env, "/api/estado", { cookie });
  assert.equal(est1.status, 200);
  assert.equal(est1.json?.modo, "REAL");
  assert.equal(est1.json?.modo_plan_free, true);
  assert.equal(est1.json?.seguridad?.pbkdf2_iteraciones, 50_000);

  // 2) Tras reiniciar-fabrica en principal y reinstalar, debe volver a quedar en REAL
  const reset = await reqApi(env, "/api/sistema/reiniciar-fabrica", {
    method: "POST",
    cookie,
    body: {
      clave: "SuperPassword!2026",
      confirmo: true,
      frase_confirmacion: "REINICIAR-DEFINITIVAMENTE",
    },
  });
  assert.equal(reset.status, 200, JSON.stringify(reset.json));

  const modoTrasReset = await rawDb
    .prepare(`SELECT valor FROM ajustes WHERE clave = 'modo'`)
    .first<{ valor: string }>();
  assert.equal(modoTrasReset?.valor, "REAL");

  // Reinstalar y confirmar modo REAL
  const reinst = await instalarPrincipal(rawDb, "super@facturayave.test");
  const est2 = await reqApi(reinst.env, "/api/estado", { cookie: reinst.cookie });
  assert.equal(est2.status, 200);
  assert.equal(est2.json?.modo, "REAL");

  const rawDbProd = crearD1Memoria();
  await migrar(rawDbProd);
  const ahoraSeg = Math.floor(Date.now() / 1000);
  await rawDbProd
    .prepare(
      `INSERT OR REPLACE INTO perfil_emisor (id, instalado, nombre_razon_social, rif, direccion_fiscal, email, tasa_bcv, medio_facturacion, tipo_contribuyente, igtf_activo)
       VALUES (1, 1, 'Prod Atrapada C.A.', 'J-50000102-2', 'Caracas', 'prod@example.com', 50, 'APP_SENIAT', 'ORDINARIO', 0)`
    )
    .run();
  await rawDbProd.prepare(`INSERT OR REPLACE INTO ajustes (clave, valor) VALUES ('modo', 'PRACTICA')`).run();
  await rawDbProd
    .prepare(`INSERT OR REPLACE INTO integraciones (clave, valor, actualizado_en) VALUES ('mt_esquema_version', 'v602', ?)`)
    .bind(ahoraSeg)
    .run();

  assert.equal(MT_ESQUEMA_VERSION, "v700");
  await asegurarTablasMultiTenant(rawDbProd);
  const modoCurado = await rawDbProd
    .prepare(`SELECT valor FROM ajustes WHERE clave = 'modo'`)
    .first<{ valor: string }>();
  assert.equal(modoCurado?.valor, "REAL", "Una BD en producción atascada en PRACTICA sin docs de prueba debe autocurarse a REAL en v603");
});

test("v6.0.3 (2): TAREA 1 — Informes acotados en Plan Free (62 días / 400 filas), /resumen-iva anual y /pagos paginado + batch", async () => {
  assert.equal(MAX_DIAS_INFORME_FREE, 62);
  assert.equal(MAX_FILAS_INFORME_FREE, 400);
  assert.equal(MAX_FILAS_POR_COBRAR_FREE, 300);

  const rawDb = crearD1Memoria();
  const { env, cookie } = await instalarPrincipal(rawDb);

  // Rango > 62 días rechazado en Plan Free para /informes/ventas y /informes/compras
  const ventasLargo = await reqApi(env, "/api/informes/ventas?desde=2026-01-01&hasta=2026-12-31", { cookie });
  assert.equal(ventasLargo.status, 400);
  assert.match(String(ventasLargo.json?.error || ""), /62 d[ií]as/i);

  const comprasLargo = await reqApi(env, "/api/informes/compras?desde=2026-01-01&hasta=2026-12-31", { cookie });
  assert.equal(comprasLargo.status, 400);

  // En Plan Paid (MODO_PLAN_FREE=0) el rango anual sí está permitido
  const envPaid = { ...env, MODO_PLAN_FREE: "0" };
  const ventasPaid = await reqApi(envPaid, "/api/informes/ventas?desde=2026-01-01&hasta=2026-12-31", { cookie });
  assert.equal(ventasPaid.status, 200);

  // /resumen-iva sigue permitiendo rango anual incluso en Plan Free
  const resumenAnual = await reqApi(env, "/api/informes/resumen-iva?desde=2026-01-01&hasta=2026-12-31", { cookie });
  assert.equal(resumenAnual.status, 200);

  // /pagos/por-cobrar paginado y /pagos/resumen en batch
  const porCobrar = await reqApi(env, "/api/pagos/por-cobrar?pagina=1&limite=25", { cookie });
  assert.equal(porCobrar.status, 200);
  assert.equal(porCobrar.json?.pagina, 1);
  assert.equal(porCobrar.json?.limite, 25);
  assert.ok(Array.isArray(porCobrar.json?.facturas));

  const resPagos = await reqApi(env, "/api/pagos/resumen", { cookie });
  assert.equal(resPagos.status, 200);
  assert.equal(typeof resPagos.json?.cobrado_mes_usd, "number");
  assert.equal(typeof resPagos.json?.por_cobrar_usd, "number");
});

test("v6.0.3 (3): TAREA 2 y TAREA 7 — Cron */2 6-7 * * *, calcularMaxLotesDiaFree, promoción R2 sin D1 y limpieza segura NC/ND", async () => {
  assert.equal(CRON_MANTENIMIENTO_NOCTURNO_LOTES, "*/2 6-7 * * *");
  assert.equal(esCronMantenimientoNocturno("*/2 6-7 * * *"), true);
  assert.equal(esCronMantenimientoNocturno("0 6 * * *"), true);
  assert.equal(calcularMaxLotesDiaFree(4), 12);
  assert.equal(calcularMaxLotesDiaFree(20), 22);
  assert.equal(calcularMaxLotesDiaFree(100), 102);
  assert.equal(MAX_PROMOCION_MENSUAL_R2_LOTE, 8);

  // Promoción mensual R2 por lotes (0 lecturas D1 para los datos de cada empresa) y poda diaria
  const rawDb = crearD1Memoria();
  await migrar(rawDb);
  const r2 = crearR2Memoria();
  const envR2: Record<string, unknown> = {
    RESPALDOS_R2: r2,
    MASTER_KEY: "clave-r2-promocion-v603-test!!",
  };
  const hoyIso = "2026-12-01";
  await r2.put(`respaldos/diarios/${hoyIso}/respaldo-${hoyIso}-principal.json.gz`, new Uint8Array([1, 2, 3, 4]));
  await r2.put(`respaldos/diarios/${hoyIso}/respaldo-${hoyIso}-db_1.json.gz`, new Uint8Array([5, 6, 7, 8]));
  // Respaldo antiguo (>30 días) para verificar poda
  await r2.put(`respaldos/diarios/2026-09-01/respaldo-2026-09-01-principal.json.gz`, new Uint8Array([9, 9]));

  const prom = await promoverArchivoMensualR2Lote(rawDb, envR2, {
    hoyIso,
    mesIso: "2026-11",
    codigos: ["principal", "DB_1"],
    totalEmpresas: 2,
    finalizarMes: true,
  });
  assert.equal(prom.ok, true);
  assert.deepEqual(prom.promovidas, ["principal", "DB_1"]);
  assert.equal(prom.finalizado, true);
  assert.ok(r2.objetos.has("respaldos/mensuales/2026-11/respaldo-fiscal-2026-11-principal.json.gz"));
  assert.ok(r2.objetos.has("respaldos/mensuales/2026-11/respaldo-fiscal-2026-11-db_1.json.gz"));

  const poda = await podarRespaldosDiariosR2(envR2, hoyIso, 30);
  assert.equal(poda.ok, true);
  assert.equal(poda.podados, 1);
  assert.equal(r2.objetos.has("respaldos/diarios/2026-09-01/respaldo-2026-09-01-principal.json.gz"), false);

  // TAREA 7: limpiarBorradoresNotasHuerfanos solo borra borradores NC/ND > 24h y JAMÁS toca facturas o notas emitidas
  const ahoraMs = Date.parse("2026-12-05T12:00:00Z");
  const viejoSqlite = "2026-12-03 10:00:00";
  await rawDb
    .prepare(
      `INSERT INTO documentos (id, modo, tipo, numero, estado, es_nota_credito, es_nota_debito, fecha_emision, creado_en, tasa_e8, subtotal_usd, subtotal_bs, iva_usd, iva_bs, total_usd, total_bs, creado_por)
       VALUES
         (101, 'REAL', 'FACTURA', NULL, 'BORRADOR', 1, 0, '2026-12-03', ?, 5000000000, 100, 5000, 16, 800, 116, 5800, 1),
         (102, 'REAL', 'FACTURA', NULL, 'BORRADOR', 0, 0, '2026-12-03', ?, 5000000000, 200, 10000, 32, 1600, 232, 11600, 1),
         (103, 'REAL', 'FACTURA', 1, 'BORRADOR', 1, 0, '2026-12-03', ?, 5000000000, 100, 5000, 16, 800, 116, 5800, 1)`
    )
    .bind(viejoSqlite, viejoSqlite, viejoSqlite)
    .run();
  await rawDb
    .prepare(
      `INSERT INTO documento_renglones (documento_id, orden, tipo, descripcion, cantidad_milli, precio_usd, alicuota_cent, monto_usd, monto_bs)
       VALUES
         (101, 1, 'SERVICIO', 'Renglón NC huérfana', 1000, 100, 1600, 100, 5000),
         (102, 1, 'SERVICIO', 'Renglón factura borrador', 1000, 200, 1600, 200, 10000),
         (103, 1, 'SERVICIO', 'Renglón NC emitida', 1000, 100, 1600, 100, 5000)`
    )
    .run();
  await rawDb.prepare(`UPDATE documentos SET estado = 'EMITIDO' WHERE id = 103`).run();

  const lim = await limpiarBorradoresNotasHuerfanos(rawDb, { ahoraMs });
  assert.equal(lim.eliminados, 1);
  const docsQuedan = await rawDb.prepare(`SELECT id FROM documentos ORDER BY id`).all<{ id: number }>();
  assert.deepEqual(
    docsQuedan.results.map((d) => d.id),
    [102, 103]
  );
  const rengsQuedan = await rawDb.prepare(`SELECT documento_id FROM documento_renglones ORDER BY documento_id`).all<{ documento_id: number }>();
  assert.deepEqual(
    rengsQuedan.results.map((r) => r.documento_id),
    [102, 103]
  );
});

test("v6.0.3 (4): TAREA 3 — PBKDF2 auto-rehash SOLO hacia arriba (50k -> 100k, jamás 100k -> 50k)", async () => {
  const mk = "llave-maestra-rehash-v603-segura!!";
  assert.equal(esModoPlanFree({ MODO_PLAN_FREE: "1" }), true);
  assert.equal(esModoPlanFree({ MODO_PLAN_FREE: "0" }), false);
  assert.equal(resolverIteracionesPbkdf2({ MODO_PLAN_FREE: "1" }), 50_000);
  assert.equal(resolverIteracionesPbkdf2({ MODO_PLAN_FREE: "0" }), 100_000);

  const hash50k = await hashClave("ClavePrueba!2026", { MODO_PLAN_FREE: "1", MASTER_KEY: mk });
  const hash100k = await hashClave("ClavePrueba!2026", { MODO_PLAN_FREE: "0", MASTER_KEY: mk });

  // Al subir a Paid (100k): hash de 50k SÍ requiere rehash hacia arriba
  assert.equal(necesitaRehashClave(hash50k, { MODO_PLAN_FREE: "0", MASTER_KEY: mk }), true);
  // Al quedarse en Free (50k): hash de 50k NO requiere rehash
  assert.equal(necesitaRehashClave(hash50k, { MODO_PLAN_FREE: "1", MASTER_KEY: mk }), false);
  // Al bajar a Free (50k): hash de 100k JAMÁS se degrada
  assert.equal(necesitaRehashClave(hash100k, { MODO_PLAN_FREE: "1", MASTER_KEY: mk }), false);
  // Hash legado sin pepper con MASTER_KEY SÍ requiere rehash
  assert.equal(necesitaRehashClave("pbkdf2$100000$AAAA$BBBB", { MODO_PLAN_FREE: "1", MASTER_KEY: mk }), true);
});

test("v6.0.3 (5): TAREA 4 — Modo PREFIJO seguro (literales, anti-_mt_*), Diagnóstico Plan y Migración PREFIJO -> D1 dedicada", async () => {
  // 1) reescribirSqlInquilino preserva literales de texto '...' y solo reescribe identificadores de tablas
  const sql = `SELECT nombre FROM clientes WHERE descripcion = 'clientes y documentos pagos' AND id = ?`;
  const reesc = reescribirSqlInquilino(sql, "inq_db_9_");
  assert.ok(reesc.includes("FROM inq_db_9_clientes"));
  assert.ok(reesc.includes("'clientes y documentos pagos'"), "Los literales de texto NO deben ser reescritos");

  // 2) verificarAislamientoPrefijo bloquea cualquier intento de leer/escribir _mt_* desde un inquilino PREFIJO
  assert.throws(() => verificarAislamientoPrefijo("SELECT * FROM _mt_inquilinos"), /aislamiento/i);
  assert.doesNotThrow(() => verificarAislamientoPrefijo("SELECT * FROM clientes WHERE nota = '_mt_inquilinos'"));

  // 3) Diagnóstico Plan Cloudflare + Migración completa PREFIJO -> D1 dedicada (incluyendo Formal sin documento_impuestos y documentos emitidos/anulados)
  const rawDb = crearD1Memoria();
  const { env } = await instalarPrincipal(rawDb);
  const codigo = "DB_10";
  const pref = prefijoTablaDeCodigo(codigo);
  const dbPrefijo = crearDbInquilino(rawDb, pref);
  await migrar(dbPrefijo);

  await rawDb
    .prepare(
      `INSERT INTO _mt_inquilinos (codigo, tipo_db, nombre_negocio, rif, direccion, telefono, nombre_dueno, email_dueno, medio_facturacion, tipo_contribuyente, plan_usd, activo)
       VALUES (?, 'PREFIJO', 'Clínica Formal C.A.', 'J-50000999-1', 'Valencia', '04140000000', 'Dra. Ana', 'ana@clinica.test', 'APP_SENIAT', 'FORMAL', 500, 1)`
    )
    .bind(codigo)
    .run();

  await dbPrefijo
    .prepare(
      `INSERT OR REPLACE INTO perfil_emisor (id, instalado, nombre_razon_social, rif, direccion_fiscal, email, tasa_bcv, medio_facturacion, tipo_contribuyente, igtf_activo)
       VALUES (1, 1, 'Clínica Formal C.A.', 'J-50000999-1', 'Valencia', 'ana@clinica.test', 5000000000, 'APP_SENIAT', 'FORMAL', 0)`
    )
    .run();
  await dbPrefijo.prepare(`INSERT OR REPLACE INTO ajustes (clave, valor) VALUES ('modo', 'REAL')`).run();
  await dbPrefijo
    .prepare(`INSERT INTO usuarios (id, nombre, email, password_hash, rol, activo) VALUES (1, 'Dra. Ana', 'ana@clinica.test', 'pbkdf2p$50000$aa$bb', 'ADMIN', 1)`)
    .run();
  await dbPrefijo
    .prepare(`INSERT INTO clientes (id, rif_cedula, nombre_apellido, direccion) VALUES (1, 'V-11223344', 'Paciente Uno', 'Valencia')`)
    .run();
  // Insertar factura EMITIDA (sin filas en documento_impuestos por ser Contribuyente Formal!) + factura ANULADA
  // respetando los triggers: primero BORRADOR -> documento_renglones -> transición a EMITIDO/ANULADO
  await dbPrefijo
    .prepare(
      `INSERT INTO documentos (id, modo, tipo, numero, estado, cliente_id, cliente_nombre, cliente_rif, fecha_emision, tasa_e8, subtotal_usd, subtotal_bs, iva_usd, iva_bs, total_usd, total_bs, creado_por)
       VALUES
         (1, 'REAL', 'FACTURA', 1, 'BORRADOR', 1, 'Paciente Uno', 'V-11223344', '2026-12-04', 5000000000, 5000, 250000, 0, 0, 5000, 250000, 1),
         (2, 'REAL', 'FACTURA', 2, 'BORRADOR', 1, 'Paciente Uno', 'V-11223344', '2026-12-04', 5000000000, 2500, 125000, 0, 0, 2500, 125000, 1)`
    )
    .run();
  await dbPrefijo
    .prepare(
      `INSERT INTO documento_renglones (documento_id, orden, tipo, descripcion, cantidad_milli, precio_usd, alicuota_cent, monto_usd, monto_bs)
       VALUES
         (1, 1, 'SERVICIO', 'Consulta Médica', 1000, 5000, 0, 5000, 250000),
         (2, 1, 'SERVICIO', 'Consulta Anulada', 1000, 2500, 0, 2500, 125000)`
    )
    .run();
  await dbPrefijo.prepare(`UPDATE documentos SET estado = 'EMITIDO' WHERE id = 1`).run();
  await dbPrefijo.prepare(`UPDATE documentos SET estado = 'ANULADO' WHERE id = 2`).run();

  const diag = await obtenerDiagnosticoPlanCloudflare(rawDb, env);
  assert.equal(diag.modo_plan_free, true);
  assert.equal(diag.limite_d1, 10);
  assert.equal(diag.empresas_prefijo, 1);

  const dbDedicada = crearD1Memoria();
  const mig = await migrarInquilinoPrefijoADedicada(rawDb, env, codigo, {
    dbDestino: dbDedicada,
    d1Uuid: "uuid-d1-test-10",
    d1Nombre: "facturaya-cli-db10",
    limpiarPrefijoOrigen: true,
  });
  assert.equal(mig.ok, true);
  assert.equal(mig.tablas_copiadas, TABLAS_DATOS_INQUILINO.length);
  assert.equal(mig.verificacion_centavos_ok, true);

  // Confirmar que ambos documentos en la D1 dedicada restauraron correctamente EMITIDO y ANULADO pese a 0 filas en documento_impuestos
  const docsDest = await dbDedicada
    .prepare(`SELECT id, estado, total_usd, total_bs FROM documentos ORDER BY id`)
    .all<{ id: number; estado: string; total_usd: number; total_bs: number }>();
  assert.deepEqual(
    docsDest.results.map((r) => ({ ...r })),
    [
      { id: 1, estado: "EMITIDO", total_usd: 5000, total_bs: 250000 },
      { id: 2, estado: "ANULADO", total_usd: 2500, total_bs: 125000 },
    ]
  );

  const filaMt = await rawDb
    .prepare(`SELECT tipo_db, d1_uuid FROM _mt_inquilinos WHERE codigo = ?`)
    .bind(codigo)
    .first<{ tipo_db: string; d1_uuid: string }>();
  assert.equal(filaMt?.tipo_db, "BINDING");
  assert.equal(filaMt?.d1_uuid, "uuid-d1-test-10");
});

test("v6.0.3 (6): TAREA 5 y TAREA 6 — Legales diarios con identificación completa del titular y cobros SaaS días 1–3 con tope 2/turno sin suspender", async () => {
  // TAREA 5: Legales
  const terminos = fs.readFileSync(path.resolve("public/terminos.html"), "utf8");
  const privacidad = fs.readFileSync(path.resolve("public/privacidad.html"), "utf8");
  for (const html of [terminos, privacidad]) {
    assert.match(html, /todos los d[ií]as,\s*de 8:00 AM a 8:00 PM/i);
    assert.match(html, /Cristian Augusto Bautista Meier/);
    assert.match(html, /Estado Bolivariano de Miranda/i);
    assert.equal(/V-\d{7,9}-\d/.test(html), false, "No debe exponerse el RIF personal en documentos públicos");
    assert.equal(/\[COMPLETAR/i.test(html), false, "No deben quedar marcadores [COMPLETAR] en las páginas legales");
    assert.equal(/<script/i.test(html), false);
  }

  // TAREA 6: Cobros SaaS automáticos en días 1-3, máx 2/turno en Plan Free, jamás suspende
  assert.deepEqual([...DIAS_COBRO_SAAS_AUTO], [1, 2, 3]);
  assert.equal(MAX_COBROS_SAAS_POR_TURNO_FREE, 2);

  const rawDb = crearD1Memoria();
  const { env } = await instalarPrincipal(rawDb);
  // Configurar tasa BCV decimal en principal para emitir recibos SaaS
  await rawDb
    .prepare(`UPDATE perfil_emisor SET tasa_bcv = 50, tasa_bcv_fecha = '2026-12-02' WHERE id = 1`)
    .run();

  // Crear 3 inquilinos con cobro automático activo
  for (let i = 1; i <= 3; i++) {
    await rawDb
      .prepare(
        `INSERT INTO _mt_inquilinos (codigo, tipo_db, nombre_negocio, rif, direccion, telefono, nombre_dueno, email_dueno, medio_facturacion, tipo_contribuyente, plan_usd, fecha_alta, precio_promo_usd_cent, meses_promo, precio_regular_usd_cent, cobro_auto_dia1, activo)
         VALUES (?, 'PREFIJO', ?, ?, 'Caracas', '04120000000', 'Dueño', ?, 'APP_SENIAT', 'ORDINARIO', 500, '2026-11-01', 500, 3, 1000, 1, 1)`
      )
      .bind(`DB_${i}`, `Cliente SaaS ${i} C.A.`, `J-5000100${i}-1`, `cli${i}@saas.test`)
      .run();
  }

  // Día 4: fuera de ventana 1-3 -> 0 ejecutados
  const dia4 = await ejecutarCobroAutomaticoDia1(rawDb, env, "2026-12-04");
  assert.equal(dia4.ejecutados, 0);
  assert.equal(dia4.pendientes, false);

  // Día 2, Turno 1 en Plan Free: ejecuta máx. 2 y marca pendientes = true
  const t1 = await ejecutarCobroAutomaticoDia1(rawDb, env, "2026-12-02");
  assert.equal(t1.ejecutados, 2);
  assert.equal(t1.pendientes, true);

  // Día 2, Turno 2 en Plan Free: ejecuta el 3ro y marca pendientes = false
  const t2 = await ejecutarCobroAutomaticoDia1(rawDb, env, "2026-12-02");
  assert.equal(t2.ejecutados, 1);
  assert.equal(t2.pendientes, false);

  // Ningún inquilino fue suspendido automáticamente
  const inactivos = await rawDb
    .prepare(`SELECT COUNT(*) AS n FROM _mt_inquilinos WHERE activo = 0`)
    .first<{ n: number }>();
  assert.equal(Number(inactivos?.n ?? 0), 0);
});
