import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import app from "../src/index";
import { asegurarTablasMultiTenant, MT_ESQUEMA_VERSION } from "../src/inquilinos";
import {
  CRON_MANTENIMIENTO_NOCTURNO,
  CRON_MANTENIMIENTO_NOCTURNO_LOTES,
  ejecutarMantenimientoNocturno,
  esModoPlanFree,
  MAX_EMPRESAS_LOTE_NOCTURNO_FREE,
  MAX_LOTES_NOCTURNO_DIA_FREE,
  obtenerChecklistMantenimientoHoy,
} from "../src/mantenimiento";
import { migrar } from "../src/migraciones";
import {
  FECHA_VIGENCIA_SNAT_2026_00093,
  NORMATIVA_FACTURACION_ACTUAL,
  NORMATIVA_FACTURACION_TRANSICION,
  resolverProvidenciaFacturacionVigente,
} from "../src/reglas-fiscales";
import {
  claveFalsaPara,
  hashClave,
  resolverIteracionesPbkdf2,
  verificarClave,
} from "../src/seguridad";
import { extraerTasaUsdBcvHtml } from "../src/tasa-bcv";
import { crearBaseDatosD1 } from "./d1";

interface ContadorD1 {
  consultas: number;
  lotes: number;
  sqls: string[];
  reiniciar: () => void;
}

/**
 * Envuelve un D1Database para contabilizar con precisión cada llamada real a D1
 * (1 consulta por .first()/.all()/.run(), 1 llamada por .batch([...])).
 * En Cloudflare Workers Free, cada invocación tiene límite de 50 consultas D1 y 10 ms de CPU.
 */
function envolverD1ConContador(db: D1Database, compartido?: ContadorD1): { db: D1Database; stats: ContadorD1 } {
  const stats: ContadorD1 = compartido || {
    consultas: 0,
    lotes: 0,
    sqls: [],
    reiniciar() {
      this.consultas = 0;
      this.lotes = 0;
      this.sqls = [];
    },
  };

  const envolverStmt = (stmt: D1PreparedStatement, sql: string): D1PreparedStatement => {
    const proxy = new Proxy(stmt, {
      get(target, prop, receiver) {
        if (prop === "bind") {
          return (...args: unknown[]) => envolverStmt(target.bind(...args), sql);
        }
        if (prop === "first" || prop === "all" || prop === "run" || prop === "raw") {
          return (...args: unknown[]) => {
            stats.consultas++;
            stats.sqls.push(sql.trim().replace(/\s+/g, " ").slice(0, 120));
            return (target[prop] as (...a: unknown[]) => Promise<unknown>).apply(target, args);
          };
        }
        const val = Reflect.get(target, prop, receiver);
        return typeof val === "function" ? val.bind(target) : val;
      },
    });
    (proxy as unknown as { __rawStmt?: D1PreparedStatement }).__rawStmt = stmt;
    return proxy;
  };

  const dbProxy = new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (sql: string) => envolverStmt(target.prepare(sql), sql);
      }
      if (prop === "batch") {
        return (stmts: D1PreparedStatement[]) => {
          stats.consultas++;
          stats.lotes++;
          stats.sqls.push(`BATCH(${stmts.length})`);
          const unwrapped = stmts.map(
            (s) => (s as unknown as { __rawStmt?: D1PreparedStatement }).__rawStmt ?? s
          );
          return target.batch(unwrapped);
        };
      }
      if (prop === "exec") {
        return (sql: string) => {
          stats.consultas++;
          stats.sqls.push(`EXEC:${sql.trim().slice(0, 80)}`);
          return target.exec(sql);
        };
      }
      const val = Reflect.get(target, prop, receiver);
      return typeof val === "function" ? val.bind(target) : val;
    },
  });

  return { db: dbProxy, stats };
}

function crearBucketR2Mock() {
  const objetos = new Map<string, { data: Uint8Array; customMetadata?: Record<string, string>; uploaded: Date }>();
  return {
    objetos,
    async put(key: string, value: string | ArrayBuffer | ArrayBufferView | ReadableStream<Uint8Array>, opts?: { customMetadata?: Record<string, string> }) {
      let bytes: Uint8Array;
      if (typeof value === "string") bytes = new TextEncoder().encode(value);
      else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value);
      else if (ArrayBuffer.isView(value)) bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      else bytes = new Uint8Array(0);
      const uploaded = new Date();
      objetos.set(key, { data: bytes, customMetadata: opts?.customMetadata, uploaded });
      return { key, size: bytes.byteLength, uploaded, customMetadata: opts?.customMetadata };
    },
    async get(key: string) {
      const it = objetos.get(key);
      if (!it) return null;
      return {
        key,
        size: it.data.byteLength,
        uploaded: it.uploaded,
        customMetadata: it.customMetadata,
        async text() {
          return new TextDecoder().decode(it.data);
        },
        async arrayBuffer() {
          return it.data.buffer.slice(it.data.byteOffset, it.data.byteOffset + it.data.byteLength);
        },
      };
    },
    async list(opts?: { prefix?: string; limit?: number }) {
      const pref = opts?.prefix || "";
      const lim = opts?.limit ?? 100;
      const list = [...objetos.entries()]
        .filter(([k]) => k.startsWith(pref))
        .slice(0, lim)
        .map(([key, v]) => ({ key, size: v.data.byteLength, uploaded: v.uploaded, customMetadata: v.customMetadata }));
      return { objects: list, truncated: false };
    },
    async delete(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) objetos.delete(k);
    },
  };
}

async function reqApi(
  env: Record<string, unknown>,
  ruta: string,
  opc?: { method?: string; cookie?: string; body?: unknown; headers?: Record<string, string> }
) {
  const headers: Record<string, string> = { ...(opc?.headers || {}) };
  if (opc?.cookie) headers.Cookie = opc.cookie;
  if (opc?.body !== undefined) headers["Content-Type"] = "application/json";
  const res = await app.fetch(
    new Request(`http://127.0.0.1${ruta}`, {
      method: opc?.method || "GET",
      headers,
      body: opc?.body !== undefined ? JSON.stringify(opc.body) : undefined,
    }),
    env as never
  );
  const setCookies = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() || [];
  const rawSet = setCookies.length ? setCookies.join("; ") : res.headers.get("set-cookie") || "";
  const sidMatch = rawSet.match(/sid=[^;]+/);
  const inqMatch = rawSet.match(/inq=[^;]+/);
  const partes = [sidMatch?.[0], inqMatch?.[0]].filter(Boolean);
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json, cookie: partes.join("; ") || null };
}

test("v6.0.2 (1): Arranque en frío (cold start) en BD ya migrada ejecuta <= 2 consultas D1 (sin DDL ni 13 ALTER TABLE)", async () => {
  const archivoTmp = path.join(os.tmpdir(), `facturaya-v602-cold-${Date.now()}-${Math.random().toString(16).slice(2)}.sqlite`);
  try {
    // 1) Primer arranque (instancia 1): instala plataforma y deja marca mt_esquema_version = v602 + principal en _mt_inquilinos
    const db1 = crearBaseDatosD1(archivoTmp);
    const inst = await reqApi(
      {
        DB: db1,
        MASTER_KEY: "clave-maestra-v602-cold-start!!!",
        SUPER_ADMIN_EMAIL: "cold.start@example.com",
        MODO_PLAN_FREE: "1",
      },
      "/api/instalar",
      {
        method: "POST",
        body: {
          nombre: "Empresa Cold Start C.A.",
          rif: "J-50009999-1",
          direccion: "Caracas",
          telefono: "04120009999",
          email: "cold.start@example.com",
          clave: "ClaveColdStart!2026",
          tipo_contribuyente: "ORDINARIO",
          medio_facturacion: "APP_SENIAT",
        },
      }
    );
    assert.equal(inst.status, 200, JSON.stringify(inst.json));

    const marca = await db1
      .prepare(`SELECT valor FROM integraciones WHERE clave = 'mt_esquema_version'`)
      .first<{ valor: string }>();
    assert.equal(marca?.valor, MT_ESQUEMA_VERSION);

    // 2) Segundo arranque en frío (instancia 2 nueva sobre la misma BD, WeakSet vacío -> simula cold start real en Cloudflare Workers)
    const db2Raw = crearBaseDatosD1(archivoTmp);
    const { db: db2, stats } = envolverD1ConContador(db2Raw);

    await migrar(db2);
    await asegurarTablasMultiTenant(db2, {});

    assert.ok(
      stats.consultas <= 2,
      `Cold start debía ejecutar <= 2 consultas D1, pero ejecutó ${stats.consultas}: ${JSON.stringify(stats.sqls)}`
    );
    assert.equal(
      stats.sqls.some((s) => /CREATE TABLE|ALTER TABLE/i.test(s)),
      false,
      `Cold start no debe correr DDL ni ALTER TABLE en una BD ya en ${MT_ESQUEMA_VERSION}: ${JSON.stringify(stats.sqls)}`
    );
  } finally {
    for (const suf of ["", "-wal", "-shm"]) {
      try {
        fs.unlinkSync(archivoTmp + suf);
      } catch {
        // ignorar
      }
    }
  }
});

test("v6.0.2 (2): GET /api/estado usa db.batch(), cumple presupuesto Plan Free y expone providencia_vigente", async () => {
  const rawBase = crearBaseDatosD1(":memory:");
  const { db: rawDb, stats } = envolverD1ConContador(rawBase);
  const env: Record<string, unknown> = {
    DB: rawDb,
    MASTER_KEY: "clave-maestra-v602-estado-free!!",
    SUPER_ADMIN_EMAIL: "super.free@example.com",
    MODO_PLAN_FREE: "1",
  };

  const inst = await reqApi(env, "/api/instalar", {
    method: "POST",
    body: {
      nombre: "Negocio Plan Free C.A.",
      rif: "J-50112233-4",
      direccion: "Caracas",
      telefono: "04125551122",
      email: "super.free@example.com",
      clave: "ClaveFreeSuper!2026",
      tipo_contribuyente: "ORDINARIO",
      medio_facturacion: "APP_SENIAT",
    },
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.json));
  const cookie = inst.cookie!;

  // Interceptar BCV para evitar acceso a red externa y precargar caché global
  const fetchOrig = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("bcv.org.ve")) return new Response("offline", { status: 503 });
    if (url.includes("dolarapi.com")) {
      return new Response(JSON.stringify({ promedio: 54.5, fechaActualizacion: "2026-12-04T06:00:00.000Z" }), { status: 200 });
    }
    return fetchOrig(input, init);
  }) as typeof fetch;

  try {
    // 1ra llamada sincroniza BCV en caché global; 2da llamada representa tráfico normal en caliente
    const est1 = await reqApi(env, "/api/estado", { cookie });
    assert.equal(est1.status, 200, JSON.stringify(est1.json));

    stats.reiniciar();
    const est = await reqApi(env, "/api/estado", { cookie });
    assert.equal(est.status, 200, JSON.stringify(est.json));
    assert.equal(est.json.sesion, true);
    assert.ok(est.json.providencia_vigente?.codigo, "Debe exponer providencia_vigente");
    assert.ok(est.json.providencia_vigente?.etiqueta_corta);
    assert.equal(
      stats.sqls.some((s) => /CREATE TABLE|ALTER TABLE/i.test(s)),
      false,
      `GET /api/estado no debe correr DDL ni ALTER TABLE: ${JSON.stringify(stats.sqls)}`
    );
    assert.ok(
      stats.lotes >= 2,
      `GET /api/estado para Súper Admin debe agrupar lecturas en >= 2 batch(), actual: ${stats.lotes} (${JSON.stringify(stats.sqls)})`
    );
    assert.ok(
      stats.consultas <= 10,
      `GET /api/estado debe consumir <= 10 consultas D1 en Plan Free, actual: ${stats.consultas} (${JSON.stringify(stats.sqls)})`
    );
  } finally {
    globalThis.fetch = fetchOrig;
  }
});

test("v6.0.2 (3): Mantenimiento nocturno en Plan Free procesa 1 empresa por turno (< 50 consultas D1/turno) con checklist progresivo y sin repetir", async () => {
  const statsGlobal: ContadorD1 = {
    consultas: 0,
    lotes: 0,
    sqls: [],
    reiniciar() {
      this.consultas = 0;
      this.lotes = 0;
      this.sqls = [];
    },
  };
  const rawDb = envolverD1ConContador(crearBaseDatosD1(":memory:"), statsGlobal).db;
  const db1 = envolverD1ConContador(crearBaseDatosD1(":memory:"), statsGlobal).db;
  const db2 = envolverD1ConContador(crearBaseDatosD1(":memory:"), statsGlobal).db;
  const db3 = envolverD1ConContador(crearBaseDatosD1(":memory:"), statsGlobal).db;
  const r2 = crearBucketR2Mock();

  const env: Record<string, unknown> = {
    DB: rawDb,
    DB_1: db1,
    DB_2: db2,
    DB_3: db3,
    RESPALDOS_R2: r2,
    MASTER_KEY: "clave-maestra-v602-nocturno-free!",
    SUPER_ADMIN_EMAIL: "super.cron@example.com",
    MODO_PLAN_FREE: "1",
  };

  assert.equal(esModoPlanFree(env), true);
  assert.equal(MAX_EMPRESAS_LOTE_NOCTURNO_FREE, 1);
  assert.equal(MAX_LOTES_NOCTURNO_DIA_FREE, 12);

  // 1) Instalar principal + dar de alta 3 clientes (total = 4 empresas: principal, DB_1, DB_2, DB_3)
  const inst = await reqApi(env, "/api/instalar", {
    method: "POST",
    body: {
      nombre: "Operador Principal C.A.",
      rif: "J-50000100-1",
      direccion: "Caracas",
      telefono: "04121110000",
      email: "super.cron@example.com",
      clave: "ClaveCronFree!2026",
      tipo_contribuyente: "ORDINARIO",
      medio_facturacion: "APP_SENIAT",
    },
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.json));
  const cookieSuper = inst.cookie!;

  for (let i = 1; i <= 3; i++) {
    const alta = await reqApi(env, "/api/inquilinos", {
      method: "POST",
      cookie: cookieSuper,
      body: {
        ranura_db: `DB_${i}`,
        nombre_negocio: `Cliente Free ${i} C.A.`,
        rif: `J-4000000${i}-${i}`,
        direccion: "Caracas",
        telefono: `0414111000${i}`,
        nombre_dueno: `Dueño ${i}`,
        email_dueno: `cliente${i}@example.com`,
        tipo_contribuyente: "ORDINARIO",
        medio_facturacion: "APP_SENIAT",
      },
    });
    assert.equal(alta.status, 200, `Alta DB_${i} falló: ${JSON.stringify(alta.json)}`);
  }

  // Interceptar BCV para respuesta instantánea sin depender de red
  const fetchOrig = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("bcv.org.ve")) return new Response("offline", { status: 503 });
    if (url.includes("dolarapi.com")) {
      return new Response(JSON.stringify({ promedio: 55.1, fechaActualizacion: "2026-12-04T06:00:00.000Z" }), { status: 200 });
    }
    return fetchOrig(input, init);
  }) as typeof fetch;

  try {
    const procesadasEnOrden: string[] = [];
    const consultasPorTurno: number[] = [];

    // 4 turnos nocturnos de empresas (1 empresa por turno en Plan Free) + fases de cierre (< 50 consultas D1 en CADA turno)
    for (let turno = 1; turno <= 4; turno++) {
      statsGlobal.reiniciar();
      const res = await ejecutarMantenimientoNocturno(rawDb, env, {
        tipo: "NOCTURNO_AUTO",
      });

      consultasPorTurno.push(statsGlobal.consultas);
      assert.ok(!res.omitido_ya_completado, `Turno ${turno} no debía omitirse`);
      assert.equal(res.empresas_revisadas, turno, `Acumulado de empresas revisadas tras turno ${turno} debe ser ${turno} (1 nueva por turno)`);
      assert.equal(Boolean(res.lote_parcial), true, `Turno ${turno} debe dejar pendiente el siguiente paso o el turno dedicado de cierre`);
      assert.equal(res.pendientes_lote ?? 0, 4 - turno);

      // Presupuesto Cloudflare D1 Free: < 50 consultas D1 por turno
      assert.ok(
        statsGlobal.consultas < 50,
        `Turno ${turno} excedió presupuesto Plan Free (< 50 consultas D1): ${statsGlobal.consultas} consultas (${JSON.stringify(statsGlobal.sqls)})`
      );

      // Verificar checklist en vivo tras cada turno
      const checklist = await obtenerChecklistMantenimientoHoy(rawDb, env);
      assert.equal(checklist.modo_plan_free, true);
      assert.equal(checklist.lote_por_turno, 1);
      assert.equal(checklist.total, 4);
      assert.equal(checklist.completadas, turno);
      assert.equal(checklist.pendientes, 4 - turno);
      assert.equal(checklist.empresas.length, 4);
      const listas = checklist.empresas.filter((it) => it.estado !== "PENDIENTE");
      assert.equal(listas.length, turno);
      const recienProcesada = listas.find((it) => !procesadasEnOrden.includes(it.codigo));
      assert.ok(recienProcesada, `Turno ${turno} debió marcar una empresa nueva en el checklist`);
      procesadasEnOrden.push(recienProcesada.codigo);
    }

    // Confirmar que se procesaron las 4 empresas distintas sin repetir ninguna
    assert.deepEqual(procesadasEnOrden, ["principal", "DB_1", "DB_2", "DB_3"]);
    // Confirmar respaldos en R2 para todas las empresas
    assert.ok(r2.objetos.size >= 4, `Esperado >= 4 respaldos R2, actual: ${r2.objetos.size}`);

    // Turnos restantes de cierre (promoción mensual R2 / cobro SaaS días 1-3 + turno dedicado de cierre):
    // cada turno debe mantenerse por debajo de 50 consultas D1 hasta cerrar la jornada.
    let cierreCompleto = false;
    for (let extra = 1; extra <= 6; extra++) {
      statsGlobal.reiniciar();
      const resExtra = await ejecutarMantenimientoNocturno(rawDb, env, {
        tipo: "NOCTURNO_AUTO",
      });
      assert.ok(
        statsGlobal.consultas < 50,
        `Turno cierre ${extra} excedió presupuesto Plan Free (< 50 consultas D1): ${statsGlobal.consultas}`
      );
      if (!resExtra.lote_parcial) {
        cierreCompleto = true;
        break;
      }
    }
    assert.equal(cierreCompleto, true, "La jornada nocturna Plan Free debe cerrarse limpiamente");

    // Turno siguiente el mismo día: debe salir de inmediato sin repetir trabajo
    statsGlobal.reiniciar();
    const resOmitido = await ejecutarMantenimientoNocturno(rawDb, env, {
      tipo: "NOCTURNO_AUTO",
    });
    assert.equal(resOmitido.omitido_ya_completado, true);
    assert.equal(resOmitido.empresas_revisadas, 0);
    assert.ok(statsGlobal.consultas <= 6, `Turno omitido debe costar <= 6 consultas D1, actual: ${statsGlobal.consultas}`);

    // Verificar endpoint GET /api/inquilinos/mantenimiento/estado devuelve el checklist completo al panel Súper Admin
    const estMant = await reqApi(env, "/api/inquilinos/mantenimiento/estado", { cookie: cookieSuper });
    assert.equal(estMant.status, 200, JSON.stringify(estMant.json));
    assert.equal(estMant.json.checklist.modo_plan_free, true);
    assert.equal(estMant.json.checklist.completadas, 4);
    assert.equal(estMant.json.checklist.pendientes, 0);
    assert.equal(estMant.json.checklist.completado_hoy, true);
    assert.equal(estMant.json.checklist.empresas.length, 4);
  } finally {
    globalThis.fetch = fetchOrig;
  }
});

test("v6.0.2 (4): PBKDF2 configurable para Plan Free (50k) mantiene compatibilidad total con hashes existentes de 100k", async () => {
  assert.equal(resolverIteracionesPbkdf2({}), 100_000);
  assert.equal(resolverIteracionesPbkdf2({ MODO_PLAN_FREE: "1" }), 50_000);
  assert.equal(resolverIteracionesPbkdf2({ PBKDF2_ITERACIONES: "60000" }), 60_000);
  assert.equal(resolverIteracionesPbkdf2({ PBKDF2_ITERACIONES: "30000" }), 30_000);
  assert.equal(resolverIteracionesPbkdf2({ PBKDF2_ITERACIONES: "5000" }), 100_000, "Valores por debajo del piso seguro de 30.000 se ignoran");
  assert.equal(resolverIteracionesPbkdf2({ PBKDF2_ITERACIONES: "999999" }), 100_000, "Valores por encima de 100.000 se ignoran");

  const mk = "clave-maestra-v602-pbkdf2-test!!";
  const hashPaid = await hashClave("ClaveSecreta!2026", { MODO_PLAN_FREE: "0", MASTER_KEY: mk });
  const hashFree = await hashClave("ClaveSecreta!2026", { MODO_PLAN_FREE: "1", MASTER_KEY: mk });
  assert.match(hashPaid, /^pbkdf2p\$100000\$/);
  assert.match(hashFree, /^pbkdf2p\$50000\$/);
  assert.match(claveFalsaPara({ MODO_PLAN_FREE: "1" }), /^pbkdf2\$50000\$/);

  // Ambos hashes deben verificarse en cualquier modo (compatibilidad retroactiva total)
  assert.equal(await verificarClave("ClaveSecreta!2026", hashPaid, { MODO_PLAN_FREE: "1", MASTER_KEY: mk }), true);
  assert.equal(await verificarClave("ClaveSecreta!2026", hashFree, { MODO_PLAN_FREE: "0", MASTER_KEY: mk }), true);
  assert.equal(await verificarClave("ClaveIncorrecta!1", hashFree, { MODO_PLAN_FREE: "1", MASTER_KEY: mk }), false);
});

test("v6.0.2 (5): Parser HTML del BCV acotado extrae USD y fecha valor rápidamente incluso en documentos >200 KB", () => {
  const relleno = "<div><span>Indicadores económicos del Banco Central de Venezuela</span></div>".repeat(3000);
  const htmlGrande = `<!doctype html><html><body>${relleno}
    <div id="dolar" class="col-sm-12"><div class="centrado"><strong> 54,87650000 </strong></div></div>
    <div class="pull-right dinpro center">Fecha Valor: <span class="date-display-single" content="2026-12-04T00:00:00-04:00">Viernes, 04 Diciembre 2026</span></div>
    ${relleno}</body></html>`;
  assert.ok(htmlGrande.length > 200_000);

  const t0 = performance.now();
  const extraido = extraerTasaUsdBcvHtml(htmlGrande);
  const dt = performance.now() - t0;

  assert.ok(extraido, "Debe extraer la tasa del bloque id=dolar");
  assert.equal(extraido.tasa, "54.8765");
  assert.equal(extraido.fecha_valor, "2026-12-04");
  assert.ok(dt < 50, `El parser acotado debe completarse en < 50ms, tomó ${dt.toFixed(2)}ms`);
});

test("v6.0.2 (6): Providencia dinámica de facturación respeta transición SNAT/2024/000102 -> SNAT/2026/00093 el 19/04/2027", () => {
  assert.equal(NORMATIVA_FACTURACION_ACTUAL, "SNAT/2026/00093");
  assert.equal(NORMATIVA_FACTURACION_TRANSICION, "SNAT/2024/000102");
  assert.equal(FECHA_VIGENCIA_SNAT_2026_00093, "2027-04-19");

  const antes = resolverProvidenciaFacturacionVigente("2026-12-04");
  assert.equal(antes.codigo, "SNAT/2024/000102");
  assert.equal(antes.en_transicion, true);
  assert.match(antes.etiqueta_corta, /SNAT\/2024\/000102/);
  assert.match(antes.etiqueta_pdf, /SNAT\/2026\/00093/);

  const vigente = resolverProvidenciaFacturacionVigente("2027-04-19");
  assert.equal(vigente.codigo, "SNAT/2026/00093");
  assert.equal(vigente.en_transicion, false);
  assert.equal(vigente.etiqueta_corta, "SNAT/2026/00093");
  assert.equal(vigente.etiqueta_pdf, "Providencia SENIAT SNAT/2026/00093");
});

test("v6.0.2 (7): Configuración Plan Free en wrangler.toml, legales actualizados (EXENET/Cloudflare/soporte auditado) y UI de checklist", () => {
  const wrangler = fs.readFileSync(path.resolve("wrangler.toml"), "utf8");
  const terminos = fs.readFileSync(path.resolve("public/terminos.html"), "utf8");
  const privacidad = fs.readFileSync(path.resolve("public/privacidad.html"), "utf8");
  const inquilinosJs =
    fs.readFileSync(path.resolve("public/inquilinos.js"), "utf8") +
    "\n" +
    fs.readFileSync(path.resolve("public/inquilinos-ops.js"), "utf8");

  assert.match(wrangler, /MODO_PLAN_FREE\s*=\s*"1"/);
  assert.ok(wrangler.includes(CRON_MANTENIMIENTO_NOCTURNO));
  assert.ok(wrangler.includes(CRON_MANTENIMIENTO_NOCTURNO_LOTES));

  // Cláusulas legales solicitadas (sin <script> para respetar CSP)
  assert.match(terminos, /EXENET/);
  assert.match(terminos, /todos los d[ií]as/i);
  assert.match(terminos, /8:00 AM/);
  assert.match(terminos, /8:00 PM/);
  assert.match(terminos, /Acceso t[eé]cnico auditado para soporte/i);
  assert.match(terminos, /Cloudflare/);
  assert.equal(/<script/i.test(terminos), false);

  assert.match(privacidad, /EXENET/);
  assert.match(privacidad, /enam/i);
  assert.match(privacidad, /Acceso t[eé]cnico auditado para soporte/i);
  assert.match(privacidad, /todos los d[ií]as/i);
  assert.equal(/<script/i.test(privacidad), false);

  // Panel de mantenimiento incluye checklist empresa por empresa
  assert.ok(inquilinosJs.includes("mn-checklist-card"));
  assert.ok(inquilinosJs.includes("Checklist de Empresas (Hoy)"));
});
