import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import app from "../src/index";
import { crearBaseDatosD1 } from "./d1";
import { verificarEstadoPlanCloudflare } from "../src/cloudflare-api";
import {
  aplicarOverridePlanEnv,
  asegurarTablasMultiTenant,
  ejecutarSwitchPlanCloudflare,
  invalidarCacheInquilinos,
  invalidarCacheOverridePlan,
  leerOverridePlanCacheado,
  obtenerDiagnosticoPlanCloudflare,
} from "../src/inquilinos";
import { obtenerChecklistMantenimientoHoy } from "../src/mantenimiento";
import { hashClave } from "../src/seguridad";

const CLAVE_SUPER = "ClaveSuperSwitch2026!";

async function reqJson(
  env: Record<string, unknown>,
  jar: Record<string, string>,
  ruta: string,
  method = "GET",
  body?: unknown
) {
  const headers: Record<string, string> = {};
  const cookie = Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  if (cookie) headers["Cookie"] = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await app.fetch(
    new Request(`http://local${ruta}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
    env as never
  );
  const setCookie = res.headers.get("set-cookie");
  if (setCookie) {
    for (const part of setCookie.split(/,(?=\s*[a-zA-Z0-9_-]+=)/)) {
      const m = /^\s*([^=]+)=([^;]*)/.exec(part);
      if (m) {
        if (m[2] === "") delete jar[m[1].trim()];
        else jar[m[1].trim()] = m[2];
      }
    }
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

async function prepararPlataformaFree() {
  const db = crearBaseDatosD1(":memory:");
  const emailSuper = "super-v609@ejemplo.invalid";
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY: "llave_maestra_sintetica_v609_switch_plan_paid",
    SUPER_ADMIN_EMAIL: emailSuper,
    MODO_PLAN_FREE: "1",
  };
  const jar: Record<string, string> = {};
  const inst = await reqJson(env, jar, "/api/instalar", "POST", {
    nombre: "EXENET PRINCIPAL V609 C.A.",
    rif: "J-50060900-1",
    direccion: "Caracas, Distrito Capital",
    telefono: "0414-5550609",
    email: emailSuper,
    tipo_contribuyente: "ORDINARIO",
    medio_facturacion: "APP_SENIAT",
    clave: CLAVE_SUPER,
  });
  assert.equal(inst.status, 200, `Instalar falló: ${JSON.stringify(inst.data)}`);
  return { db, env, jar, emailSuper };
}

test("v6.0.9 (1): RBAC, validación de confirmación y contraseña de Súper Admin en endpoints del Switch", async () => {
  const { db, env, jar } = await prepararPlataformaFree();

  // Crear usuario Cajero y probar que recibe 403
  const hashCaj = await hashClave("CajeroClave!2026", env);
  await db
    .prepare(
      `INSERT INTO usuarios (nombre, email, password_hash, rol, activo, debe_cambiar_clave)
       VALUES ('Cajero Prueba', 'cajero-v609@ejemplo.invalid', ?, 'CAJERO', 1, 0)`
    )
    .bind(hashCaj)
    .run();

  const jarCaj: Record<string, string> = {};
  const logCaj = await reqJson(env, jarCaj, "/api/login", "POST", {
    email: "cajero-v609@ejemplo.invalid",
    clave: "CajeroClave!2026",
  });
  assert.equal(logCaj.status, 200);

  const verCaj = await reqJson(env, jarCaj, "/api/inquilinos/plan-cloudflare/verificar", "POST", {});
  assert.equal(verCaj.status, 403);

  const swCaj = await reqJson(env, jarCaj, "/api/inquilinos/plan-cloudflare/switch", "POST", {
    destino: "PAID",
    confirmo: true,
    clave: CLAVE_SUPER,
  });
  assert.equal(swCaj.status, 403);

  // Súper Admin sin confirmar -> 400
  const sinConf = await reqJson(env, jar, "/api/inquilinos/plan-cloudflare/switch", "POST", {
    destino: "PAID",
    confirmo: false,
    clave: CLAVE_SUPER,
  });
  assert.equal(sinConf.status, 400);

  // Súper Admin con destino inválido -> 400
  const destBad = await reqJson(env, jar, "/api/inquilinos/plan-cloudflare/switch", "POST", {
    destino: "ENTERPRISE",
    confirmo: true,
    clave: CLAVE_SUPER,
  });
  assert.equal(destBad.status, 400);

  // Súper Admin con clave errónea -> 401
  const claveMal = await reqJson(env, jar, "/api/inquilinos/plan-cloudflare/switch", "POST", {
    destino: "PAID",
    confirmo: true,
    clave: "ClaveIncorrecta999!",
  });
  assert.equal(claveMal.status, 401);
});

test("v6.0.9 (2): verificarEstadoPlanCloudflare inspecciona D1/Worker/Billing sin fallar cuando faltan tokens o Billing Read", async () => {
  const { db, env } = await prepararPlataformaFree();

  // 2.1 Sin API Token -> SIN_TOKEN_CF + triggers >= 18
  const verLocal = await verificarEstadoPlanCloudflare(db, env);
  assert.equal(verLocal.ok, true);
  assert.equal(verLocal.cloudflare_configurado, false);
  assert.equal(verLocal.suscripcion_cf, "SIN_TOKEN_CF");
  assert.ok(verLocal.triggers_principal >= 18, `Esperaba >= 18 triggers, recibió ${verLocal.triggers_principal}`);

  // Configurar token CF en integraciones para probar lectura remota mockeada
  await db
    .prepare(
      `INSERT OR REPLACE INTO integraciones (clave, valor, actualizado_en)
       VALUES ('cf_account_id', 'acc_sintetico_v609', datetime('now')),
              ('cf_api_token', 'tok_sintetico_v609', datetime('now')),
              ('cf_worker_name', 'facturaya', datetime('now'))`
    )
    .run();
  invalidarCacheInquilinos(db);

  // 2.2 Token con permisos D1+Worker pero /subscriptions devuelve 403 -> NO_DISPONIBLE_TOKEN sin error
  const mockNoBilling: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("/d1/database")) {
      return new Response(JSON.stringify({ success: true, result: [{ uuid: "u1" }, { uuid: "u2" }] }), { status: 200 });
    }
    if (url.includes("/workers/scripts/") && url.includes("/settings")) {
      return new Response(JSON.stringify({ success: true, result: { bindings: [{ name: "DB", type: "d1" }] } }), { status: 200 });
    }
    if (url.includes("/subscriptions")) {
      return new Response(JSON.stringify({ success: false, errors: [{ message: "Forbidden" }] }), { status: 403 });
    }
    return new Response("Not found", { status: 404 });
  };
  const vNoBill = await verificarEstadoPlanCloudflare(db, env, mockNoBilling);
  assert.equal(vNoBill.d1_api_ok, true);
  assert.equal(vNoBill.worker_ok, true);
  assert.equal(vNoBill.bases_d1_remotas, 2);
  assert.equal(vNoBill.worker_bindings_count, 1);
  assert.equal(vNoBill.billing_api_disponible, false);
  assert.equal(vNoBill.suscripcion_cf, "NO_DISPONIBLE_TOKEN");

  // 2.3 Billing devuelve workers_paid -> PAID_CONFIRMADO
  const mockPaid: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("/d1/database")) {
      return new Response(JSON.stringify({ success: true, result: [{ uuid: "u1" }, { uuid: "u2" }] }), { status: 200 });
    }
    if (url.includes("/workers/scripts/") && url.includes("/settings")) {
      return new Response(JSON.stringify({ success: true, result: { bindings: [{ name: "DB", type: "d1" }] } }), { status: 200 });
    }
    if (url.includes("/subscriptions")) {
      return new Response(
        JSON.stringify({
          success: true,
          result: [{ rate_plan: { id: "workers_paid", public_name: "Workers Paid" }, state: "Paid" }],
        }),
        { status: 200 }
      );
    }
    return new Response("Not found", { status: 404 });
  };
  const vPaid = await verificarEstadoPlanCloudflare(db, env, mockPaid);
  assert.equal(vPaid.billing_api_disponible, true);
  assert.equal(vPaid.suscripcion_cf, "PAID_CONFIRMADO");

  // 2.4 Billing devuelve workers_free con <= 10 D1 -> FREE_DETECTADO
  const mockFree: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("/d1/database")) {
      return new Response(JSON.stringify({ success: true, result: [{ uuid: "u1" }, { uuid: "u2" }] }), { status: 200 });
    }
    if (url.includes("/workers/scripts/") && url.includes("/settings")) {
      return new Response(JSON.stringify({ success: true, result: { bindings: [] } }), { status: 200 });
    }
    if (url.includes("/subscriptions")) {
      return new Response(
        JSON.stringify({
          success: true,
          result: [{ rate_plan: { id: "workers_free", public_name: "Workers Free" }, state: "Active" }],
        }),
        { status: 200 }
      );
    }
    return new Response("Not found", { status: 404 });
  };
  const vFree = await verificarEstadoPlanCloudflare(db, env, mockFree);
  assert.equal(vFree.suscripcion_cf, "FREE_DETECTADO");
  assert.equal(vFree.billing_api_disponible, true);

  // 2.4b Billing devuelve result: [] (cuenta en Plan Free sin suscripciones de pago aún, pero token SÍ tiene Billing Read)
  const mockFreeEmpty: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("/d1/database")) {
      return new Response(JSON.stringify({ success: true, result: [{ uuid: "u1" }, { uuid: "u2" }] }), { status: 200 });
    }
    if (url.includes("/workers/scripts/") && url.includes("/settings")) {
      return new Response(JSON.stringify({ success: true, result: { bindings: [] } }), { status: 200 });
    }
    if (url.includes("/subscriptions")) {
      return new Response(JSON.stringify({ success: true, result: [] }), { status: 200 });
    }
    return new Response("Not found", { status: 404 });
  };
  const vFreeEmpty = await verificarEstadoPlanCloudflare(db, env, mockFreeEmpty);
  assert.equal(vFreeEmpty.billing_api_disponible, true);
  assert.equal(vFreeEmpty.suscripcion_cf, "FREE_DETECTADO");
  assert.match(vFreeEmpty.suscripcion_detalle, /API Billing conectada/i);

  // 2.4c Suscripciones pagadas de OTROS productos (R2, dominio/Registrar) o $0 NO deben dar falso positivo de Workers Paid
  const mockOtrosPaid: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("/d1/database")) {
      return new Response(JSON.stringify({ success: true, result: [{ uuid: "u1" }, { uuid: "u2" }] }), { status: 200 });
    }
    if (url.includes("/workers/scripts/") && url.includes("/settings")) {
      return new Response(JSON.stringify({ success: true, result: { bindings: [] } }), { status: 200 });
    }
    if (url.includes("/subscriptions")) {
      return new Response(
        JSON.stringify({
          success: true,
          result: [
            { rate_plan: { id: "r2_paid", public_name: "R2 Paid" }, product: { name: "r2" }, state: "Paid" },
            { rate_plan: { id: "registrar_domain", public_name: "Domain Registration" }, state: "Paid" },
            { rate_plan: { id: "workers_standard", public_name: "Workers Standard", price: 0 }, product: { name: "workers" }, state: "Paid" },
            { rate_plan: { id: "workers_free", public_name: "Workers Free" }, product: { name: "workers" }, state: "Active" },
          ],
        }),
        { status: 200 }
      );
    }
    return new Response("Not found", { status: 404 });
  };
  const vOtros = await verificarEstadoPlanCloudflare(db, env, mockOtrosPaid);
  assert.equal(vOtros.billing_api_disponible, true);
  assert.equal(vOtros.suscripcion_cf, "FREE_DETECTADO");
  assert.match(vPaid.suscripcion_detalle, /workers_paid/i);

  // 2.5 Más de 10 bases D1 remotas auto-confirma PAID incluso sin Billing API
  const mock12D1: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("/d1/database")) {
      const list = Array.from({ length: 12 }, (_, i) => ({ uuid: `u-${i}` }));
      return new Response(JSON.stringify({ success: true, result: list }), { status: 200 });
    }
    if (url.includes("/workers/scripts/") && url.includes("/settings")) {
      return new Response(JSON.stringify({ success: true, result: { bindings: [] } }), { status: 200 });
    }
    return new Response(JSON.stringify({ success: false }), { status: 403 });
  };
  const v12 = await verificarEstadoPlanCloudflare(db, env, mock12D1);
  assert.equal(v12.bases_d1_remotas, 12);
  assert.equal(v12.suscripcion_cf, "PAID_CONFIRMADO");
  assert.equal(v12.puede_volver_free, false);
});

test("v6.0.9 (3): Switch FREE -> PAID desbloquea informes > 62 días, 50.000 D1, lote 25 en cron y sube PBKDF2 a 100.000 en siguiente login", async () => {
  const { db, env, jar, emailSuper } = await prepararPlataformaFree();

  // Estado inicial Plan Free
  const estAntes = await reqJson(env, jar, "/api/estado");
  assert.equal(estAntes.status, 200);
  assert.equal(estAntes.data.modo_plan_free, true);
  assert.equal(estAntes.data.seguridad.pbkdf2_iteraciones, 50_000);

  // Rango > 62 días bloqueado en Plan Free
  const infAntes = await reqJson(env, jar, "/api/informes/ventas?desde=2026-01-01&hasta=2026-12-31");
  assert.equal(infAntes.status, 400);

  // Hash inicial debe tener pbkdf2p$50000$
  const uAntes = await db.prepare(`SELECT password_hash FROM usuarios WHERE email = ?`).bind(emailSuper).first<{ password_hash: string }>();
  assert.match(String(uAntes?.password_hash || ""), /^pbkdf2p\$50000\$/);

  // Verificación previa endpoint HTTP
  const verHttp = await reqJson(env, jar, "/api/inquilinos/plan-cloudflare/verificar", "POST", {});
  assert.equal(verHttp.status, 200);
  assert.equal(verHttp.data.ok, true);
  assert.equal(verHttp.data.diagnostico_plan.modo_plan_free, true);

  // Accionar el Switch gráfico a PAID
  const swPaid = await reqJson(env, jar, "/api/inquilinos/plan-cloudflare/switch", "POST", {
    destino: "PAID",
    confirmo: true,
    clave: CLAVE_SUPER,
  });
  assert.equal(swPaid.status, 200, JSON.stringify(swPaid.data));
  assert.equal(swPaid.data.ok, true);
  assert.equal(swPaid.data.destino, "PAID");
  assert.equal(swPaid.data.modo_plan_free, false);
  assert.equal(swPaid.data.plan_d1, "PRO_5USD");
  assert.equal(swPaid.data.limite_d1, 50_000);
  assert.equal(swPaid.data.pbkdf2_iteraciones, 100_000);
  assert.equal(swPaid.data.empresas_por_turno, 25);

  // Verificar que env original del caller NO fue mutado
  assert.equal(env.MODO_PLAN_FREE, "1");

  // GET /api/estado ahora refleja Plan Paid sin tocar env ni código
  const estDespues = await reqJson(env, jar, "/api/estado");
  assert.equal(estDespues.status, 200);
  assert.equal(estDespues.data.modo_plan_free, false);
  assert.equal(estDespues.data.seguridad.pbkdf2_iteraciones, 100_000);

  // Informes > 62 días ahora pasan sin error HTTP 400
  const infDespues = await reqJson(env, jar, "/api/informes/ventas?desde=2026-01-01&hasta=2026-12-31");
  assert.equal(infDespues.status, 200, JSON.stringify(infDespues.data));

  // Panel /api/inquilinos muestra 50.000 D1 y origen SWITCH_GRAFICO
  const panInq = await reqJson(env, jar, "/api/inquilinos");
  assert.equal(panInq.status, 200);
  assert.equal(panInq.data.plan_d1, "PRO_5USD");
  assert.equal(panInq.data.limite_d1, 50_000);
  assert.equal(panInq.data.diagnostico_plan.modo_plan_free, false);
  assert.equal(panInq.data.diagnostico_plan.origen_plan, "SWITCH_GRAFICO");

  // Simular cron scheduled(): debe resolver lote_por_turno = 25 aunque env base tenga MODO_PLAN_FREE="1"
  const ovCron = await leerOverridePlanCacheado(db, { forzar: true });
  assert.equal(ovCron, "PAID");
  const envCron = aplicarOverridePlanEnv(env, ovCron);
  const chkCron = await obtenerChecklistMantenimientoHoy(db, envCron, "2026-12-10");
  assert.equal(chkCron.modo_plan_free, false);
  assert.equal(chkCron.lote_por_turno, 25);

  // Siguiente login del Súper Admin debe actualizar automáticamente su hash de 50k -> 100k iteraciones
  const jarNuevo: Record<string, string> = {};
  const loginUp = await reqJson(env, jarNuevo, "/api/login", "POST", {
    email: emailSuper,
    clave: CLAVE_SUPER,
  });
  assert.equal(loginUp.status, 200);
  const uDespues = await db.prepare(`SELECT password_hash FROM usuarios WHERE email = ?`).bind(emailSuper).first<{ password_hash: string }>();
  assert.match(String(uDespues?.password_hash || ""), /^pbkdf2p\$100000\$/, `Debió subir hash a 100000: ${uDespues?.password_hash}`);

  // Auditoría registrada
  const aud = await db
    .prepare(`SELECT accion, detalle FROM auditoria WHERE accion = 'PLATAFORMA_PLAN_SWITCH' ORDER BY id DESC LIMIT 1`)
    .first<{ accion: string; detalle: string }>();
  assert.ok(aud, "Debe registrar PLATAFORMA_PLAN_SWITCH en auditoría");
  assert.match(aud.detalle, /-> PAID/);
});

test("v6.0.9 (4): Rollback automático preserva estado exacto y bloqueo 409 impide bajar a Free con > 10 bases D1", async () => {
  const { db, env, jar } = await prepararPlataformaFree();

  // Simular fallo en auto-verificación post-switch FREE -> PAID => debe revertir automáticamente a ausencia de override (ENV) / FREE
  const fallo = await ejecutarSwitchPlanCloudflare(db, env, {
    destino: "PAID",
    forzarRollbackPrueba: true,
  });
  assert.equal(fallo.ok, false);
  if (!fallo.ok) {
    assert.equal(fallo.status, 500);
    assert.equal(fallo.revertido, true);
  }
  const ovTrasFallo = await leerOverridePlanCacheado(db, { forzar: true });
  assert.equal(ovTrasFallo, null);
  const diagTrasFallo = await obtenerDiagnosticoPlanCloudflare(db, env);
  assert.equal(diagTrasFallo.modo_plan_free, true);

  // Subir a PAID correctamente y luego bajar a FREE cuando <= 10 D1 -> permitido
  const okPaid = await reqJson(env, jar, "/api/inquilinos/plan-cloudflare/switch", "POST", {
    destino: "PAID",
    confirmo: true,
    clave: CLAVE_SUPER,
  });
  assert.equal(okPaid.status, 200);

  const okBackFree = await reqJson(env, jar, "/api/inquilinos/plan-cloudflare/switch", "POST", {
    destino: "FREE",
    confirmo: true,
    clave: CLAVE_SUPER,
  });
  assert.equal(okBackFree.status, 200);
  assert.equal(okBackFree.data.modo_plan_free, true);

  // Volver a PAID y poblar 11 D1 físicas (principal + DB_DEMO + DB_1..DB_9)
  const okPaid2 = await reqJson(env, jar, "/api/inquilinos/plan-cloudflare/switch", "POST", {
    destino: "PAID",
    confirmo: true,
    clave: CLAVE_SUPER,
  });
  assert.equal(okPaid2.status, 200);

  const envCon11D1: Record<string, unknown> = {
    ...env,
    DB_DEMO: crearBaseDatosD1(":memory:"),
  };
  for (let i = 1; i <= 9; i++) {
    const cod = `DB_${i}`;
    envCon11D1[cod] = crearBaseDatosD1(":memory:");
    await db
      .prepare(
        `INSERT OR REPLACE INTO _mt_inquilinos (codigo, tipo_db, nombre_negocio, rif, direccion, telefono, nombre_dueno, email_dueno, medio_facturacion, tipo_contribuyente, plan_usd, activo, d1_uuid, d1_nombre)
         VALUES (?, 'BINDING', ?, ?, 'Caracas', '04120000000', 'Dueño', ?, 'APP_SENIAT', 'ORDINARIO', 1000, 1, ?, ?)`
      )
      .bind(cod, `Empresa ${cod}`, `J-500609${String(i).padStart(2, "0")}-1`, `dueno${i}@ejemplo.invalid`, `uuid-d1-${i}`, `facturaya_db_${i}`)
      .run();
  }
  invalidarCacheInquilinos(db);

  // Intentar bajar a FREE con 11 bases D1 -> bloqueado con HTTP 409
  const bloqueoFree = await reqJson(envCon11D1, jar, "/api/inquilinos/plan-cloudflare/switch", "POST", {
    destino: "FREE",
    confirmo: true,
    clave: CLAVE_SUPER,
  });
  assert.equal(bloqueoFree.status, 409);
  assert.match(String(bloqueoFree.data.error || ""), /11 bases D1/i);
});

test("v6.0.9 (5): Sincronización POST /cloudflare/config (plan_d1) y presencia del Switch visual en public/inquilinos.js", async () => {
  const { db, env, jar } = await prepararPlataformaFree();

  const cfgRes = await reqJson(env, jar, "/api/inquilinos/cloudflare/config", "POST", {
    clave: CLAVE_SUPER,
    plan_d1: "PRO_5USD",
  });
  assert.equal(cfgRes.status, 200);

  const estPostCfg = await reqJson(env, jar, "/api/estado");
  assert.equal(estPostCfg.status, 200);
  assert.equal(estPostCfg.data.modo_plan_free, false);

  invalidarCacheOverridePlan(db);
  await asegurarTablasMultiTenant(db, env);
  assert.equal(await leerOverridePlanCacheado(db, { forzar: true }), "PAID");

  // Validación estática de UI en public/inquilinos.js
  const inqJs = fs.readFileSync(path.resolve("public/inquilinos.js"), "utf8");
  for (const token of [
    "sw-plan-toggle",
    "btn-verificar-plan-cf",
    "cf-plan-verif-box",
    "form-switch-plan-cf",
    "sw-plan-confirmo",
    "sw_plan_clave",
    "btn-switch-plan-cf",
    "inquilinos/plan-cloudflare/verificar",
    "inquilinos/plan-cloudflare/switch",
    "Iteraciones PBKDF2 vigentes:",
  ]) {
    assert.ok(inqJs.includes(token), `Falta elemento/referencia '${token}' en public/inquilinos.js`);
  }
  assert.ok(!inqJs.includes('id="plan_d1"'), "El desplegable duplicado plan_d1 no debe volver a aparecer en public/inquilinos.js");
});

test("v6.0.9 (6): Doble-check de coherencia MODO_PLAN_FREE=0 en GET /inquilinos, result_info.total_count > 100 y limpieza de caché tras reiniciar fábrica", async () => {
  const { db, env, jar } = await prepararPlataformaFree();

  // 1) Con MODO_PLAN_FREE='0' en env sin override previo, GET /api/inquilinos debe exponer PRO_5USD y límite 50.000
  const envPaidBase = { ...env, MODO_PLAN_FREE: "0" };
  const inqPaidBase = await reqJson(envPaidBase, jar, "/api/inquilinos");
  assert.equal(inqPaidBase.status, 200);
  assert.equal(inqPaidBase.data.plan_d1, "PRO_5USD");
  assert.equal(inqPaidBase.data.limite_d1, 50_000);
  assert.equal(inqPaidBase.data.diagnostico_plan.modo_plan_free, false);

  // 2) verificarEstadoPlanCloudflare usa result_info.total_count cuando hay >100 bases D1 en Cloudflare
  await db
    .prepare(
      `INSERT OR REPLACE INTO integraciones (clave, valor, actualizado_en)
       VALUES ('cf_account_id', 'acc_sintetico_145', datetime('now')),
              ('cf_api_token', 'tok_sintetico_145', datetime('now')),
              ('cf_worker_name', 'facturaya', datetime('now'))`
    )
    .run();
  const mock145: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("/d1/database")) {
      return new Response(
        JSON.stringify({
          success: true,
          result: Array.from({ length: 100 }, (_, i) => ({ uuid: `u-${i}` })),
          result_info: { total_count: 145 },
        }),
        { status: 200 }
      );
    }
    if (url.includes("/workers/scripts/") && url.includes("/settings")) {
      return new Response(JSON.stringify({ success: true, result: { bindings: [] } }), { status: 200 });
    }
    return new Response(JSON.stringify({ success: false }), { status: 403 });
  };
  const v145 = await verificarEstadoPlanCloudflare(db, env, mock145);
  assert.equal(v145.bases_d1_remotas, 145);
  assert.equal(v145.suscripcion_cf, "PAID_CONFIRMADO");

  // 3) Switch a PAID + ejecutar scheduled() diurno/nocturno sin romper y reiniciar fábrica limpia el caché
  const swPaid = await reqJson(env, jar, "/api/inquilinos/plan-cloudflare/switch", "POST", {
    destino: "PAID",
    confirmo: true,
    clave: CLAVE_SUPER,
  });
  assert.equal(swPaid.status, 200);
  const scheduledFn = (app as unknown as { scheduled: (ev: unknown, e: unknown) => Promise<void> }).scheduled;
  await scheduledFn({ cron: "0 12,17,22 * * *" }, env);
  assert.equal(await leerOverridePlanCacheado(db), "PAID");

  // Reiniciar fábrica limpia integraciones y el caché vuelve a null (MODO_PLAN_FREE=1)
  const reset = await reqJson(env, jar, "/api/sistema/reiniciar-fabrica", "POST", {
    confirmo: true,
    frase_confirmacion: "REINICIAR-DEFINITIVAMENTE",
    clave: CLAVE_SUPER,
  });
  assert.equal(reset.status, 200, JSON.stringify(reset.data));
  assert.equal(await leerOverridePlanCacheado(db), null);
  const estReset = await reqJson(env, {}, "/api/estado");
  assert.equal(estReset.status, 200);
  assert.equal(estReset.data.instalado, false);
});

