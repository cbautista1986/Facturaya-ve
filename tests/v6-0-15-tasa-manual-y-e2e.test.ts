import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import worker from "../src/index";
import { evaluarPlausibilidadTasaManual } from "../src/reglas-fiscales";
import { aTasaE8 } from "../public/dinero.js";
import { crearBaseDatosD1 } from "./d1";

async function reqJson(
  env: Record<string, unknown>,
  cookieJar: Record<string, string>,
  ruta: string,
  method = "GET",
  body?: unknown
) {
  const cookieHeader = Object.entries(cookieJar)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  const headers: Record<string, string> = {
    Origin: "https://facturayave.com",
    "Sec-Fetch-Site": "same-origin",
  };
  if (cookieHeader) headers.Cookie = cookieHeader;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const req = new Request(`https://facturayave.com${ruta}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const res = await worker.fetch(req, env as never);
  const getSetCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  const setCookies = typeof getSetCookie === "function" ? getSetCookie.call(res.headers) : [];
  if (!setCookies.length) {
    const raw = res.headers.get("set-cookie");
    if (raw) setCookies.push(raw);
  }
  for (const sc of setCookies) {
    const par = sc.split(";")[0];
    const eq = par.indexOf("=");
    if (eq > 0) cookieJar[par.slice(0, eq).trim()] = par.slice(eq + 1).trim();
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

test("v6.0.15 Pure: evaluarPlausibilidadTasaManual en BigInt exacto (rango ±15 %, absurda <1/10 o >10x y referencia global)", () => {
  const e8 = (v: string) => aTasaE8(v) as number;
  const ok4 = evaluarPlausibilidadTasaManual({ nuevaTasaE8: e8("104"), tasaEmpresaE8: e8("100") });
  assert.equal(ok4.ok, true);
  assert.equal(ok4.absurda, false);
  assert.equal(ok4.fuera_de_rango, false);
  assert.equal(ok4.desviacion_pct, 4);

  const menos30 = evaluarPlausibilidadTasaManual({ nuevaTasaE8: e8("70"), tasaEmpresaE8: e8("100") });
  assert.equal(menos30.ok, false);
  assert.equal(menos30.absurda, false);
  assert.equal(menos30.fuera_de_rango, true);
  assert.equal(menos30.desviacion_pct, 30);

  const absurdaBaja = evaluarPlausibilidadTasaManual({ nuevaTasaE8: e8("1"), tasaEmpresaE8: e8("100") });
  assert.equal(absurdaBaja.ok, false);
  assert.equal(absurdaBaja.absurda, true);

  const absurdaAlta = evaluarPlausibilidadTasaManual({ nuevaTasaE8: e8("1500"), tasaGlobalE8: e8("100"), tasaEmpresaE8: e8("1450") });
  assert.equal(absurdaAlta.ok, false);
  assert.equal(absurdaAlta.absurda, true);
  assert.equal(absurdaAlta.referencia_tipo, "OFICIAL_GLOBAL");
});

test("v6.0.15 HTTP: Validación de plausibilidad BCV manual, auditoría TASA_BCV_CAMBIO, correo por Supervisor y solo Súper Admin en extremos", async () => {
  const db = crearBaseDatosD1(":memory:");
  const correosEnviados: Array<{ to?: Array<{ email?: string }>; cc?: Array<{ email?: string }>; subject?: string }> = [];
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY: "llave_maestra_v6015_tasa_bcv_test_32b",
    SUPER_ADMIN_EMAIL: "super-v615@ejemplo.invalid",
    BREVO_API_KEY: "xkeysib-sintetica-v615",
    EMAIL_REMITENTE: "alertas@facturayave.com",
  };
  const jarSuper: Record<string, string> = {};
  const jarAdmin: Record<string, string> = {};
  const jarSup: Record<string, string> = {};

  const inst = await reqJson(env, jarSuper, "/api/instalar", "POST", {
    nombre: "Comercial Plausible V615 C.A.",
    rif: "J-50615000-1",
    direccion: "Caracas, Venezuela",
    telefono: "0414-0006015",
    email: "super-v615@ejemplo.invalid",
    tipo_contribuyente: "ORDINARIO",
    medio_facturacion: "APP_SENIAT",
    clave: "ClaveSuperV615!2026",
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.data));

  // Crear usuario ADMIN de negocio y SUPERVISOR (usan clave_temporal generada por el servidor)
  const creaAdmin = await reqJson(env, jarSuper, "/api/usuarios", "POST", {
    nombre: "Admin Negocio",
    email: "admin-v615@ejemplo.invalid",
    rol: "ADMIN",
  });
  assert.equal(creaAdmin.status, 200, JSON.stringify(creaAdmin.data));
  const claveAdmin = String(creaAdmin.data.clave_temporal || "");
  assert.ok(claveAdmin.length >= 10);

  const creaSup = await reqJson(env, jarSuper, "/api/usuarios", "POST", {
    nombre: "Supervisor Tasa",
    email: "sup-v615@ejemplo.invalid",
    rol: "SUPERVISOR",
  });
  assert.equal(creaSup.status, 200, JSON.stringify(creaSup.data));
  const claveSup = String(creaSup.data.clave_temporal || "");
  assert.ok(claveSup.length >= 10);

  const loginAdmin = await reqJson(env, jarAdmin, "/api/login", "POST", { email: "admin-v615@ejemplo.invalid", clave: claveAdmin });
  assert.equal(loginAdmin.status, 200, JSON.stringify(loginAdmin.data));
  assert.equal(
    (await reqJson(env, jarAdmin, "/api/cuenta/clave", "POST", { actual: claveAdmin, nueva: "ClaveAdminV615!Def2026" })).status,
    200
  );

  const loginSup = await reqJson(env, jarSup, "/api/login", "POST", { email: "sup-v615@ejemplo.invalid", clave: claveSup });
  assert.equal(loginSup.status, 200, JSON.stringify(loginSup.data));
  assert.equal(
    (await reqJson(env, jarSup, "/api/cuenta/clave", "POST", { actual: claveSup, nueva: "ClaveSupV615!Def2026" })).status,
    200
  );

  // Sembrar tasa inicial 100,00 en empresa y en _mt_tasa_bcv_global
  assert.equal((await reqJson(env, jarAdmin, "/api/config", "PUT", { tasa_bcv_modo: "MANUAL", tasa_bcv: "100,00" })).status, 200);
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS _mt_tasa_bcv_global (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        tasa_bcv TEXT NOT NULL,
        fuente TEXT NOT NULL,
        fecha_valor TEXT NOT NULL,
        fecha_valor_asumida INTEGER NOT NULL DEFAULT 0,
        actualizado_en TEXT NOT NULL
      )`
    )
    .run();
  await db
    .prepare(`INSERT OR REPLACE INTO _mt_tasa_bcv_global (id, tasa_bcv, fuente, fecha_valor, actualizado_en) VALUES (1, '100', 'BCV Oficial', '2026-12-18', datetime('now'))`)
    .run();

  // 1) ADMIN 100 -> 104 (+4%) => 200
  const rOk4 = await reqJson(env, jarAdmin, "/api/config", "PUT", { tasa_bcv_modo: "MANUAL", tasa_bcv: "104,00" });
  assert.equal(rOk4.status, 200, JSON.stringify(rOk4.data));

  // Regresar a 100,00 para comparar desde 100 exacto
  assert.equal((await reqJson(env, jarAdmin, "/api/config", "PUT", { tasa_bcv_modo: "MANUAL", tasa_bcv: "100,00" })).status, 200);

  // 2) ADMIN 100 -> 70 (-30%) sin confirmar => 409 TASA_FUERA_DE_RANGO
  const rSinConf = await reqJson(env, jarAdmin, "/api/config", "PUT", { tasa_bcv_modo: "MANUAL", tasa_bcv: "70,00" });
  assert.equal(rSinConf.status, 409, JSON.stringify(rSinConf.data));
  assert.equal(rSinConf.data.codigo, "TASA_FUERA_DE_RANGO");
  assert.equal(rSinConf.data.puede_forzar, true);

  // 3) ADMIN 100 -> 70 con confirmar_tasa_distinta: true => 200
  const rConConf = await reqJson(env, jarAdmin, "/api/config", "PUT", {
    tasa_bcv_modo: "MANUAL",
    tasa_bcv: "70,00",
    confirmar_tasa_distinta: true,
  });
  assert.equal(rConConf.status, 200, JSON.stringify(rConConf.data));

  // Verificar auditoría TASA_BCV_CAMBIO conservando anterior y nueva
  const audAdmin = await db
    .prepare(`SELECT detalle FROM auditoria WHERE accion = 'TASA_BCV_CAMBIO' ORDER BY id DESC LIMIT 1`)
    .first<{ detalle: string }>();
  const audObj = JSON.parse(audAdmin?.detalle || "{}");
  assert.equal(audObj.anterior, "100");
  assert.equal(audObj.nueva, "70");
  assert.equal(audObj.modo, "MANUAL");
  assert.equal(audObj.forzado, true);

  // 4) SUPERVISOR intentando forzar con confirmar_tasa_distinta => 403
  const rSupConf = await reqJson(env, jarSup, "/api/config", "PUT", {
    tasa_bcv_modo: "MANUAL",
    tasa_bcv: "75,00",
    confirmar_tasa_distinta: true,
  });
  assert.equal(rSupConf.status, 403, JSON.stringify(rSupConf.data));

  // SUPERVISOR >15% contra tasa global 100 (ej. 75,00) sin confirmar => 409 sin poder forzar
  const rSupFuera = await reqJson(env, jarSup, "/api/config", "PUT", { tasa_bcv_modo: "MANUAL", tasa_bcv: "75,00" });
  assert.equal(rSupFuera.status, 409, JSON.stringify(rSupFuera.data));
  assert.equal(rSupFuera.data.puede_forzar, false);

  // 5) Valor absurdo 100 -> 1,00 (<1/10) y 100 -> 2000 (>10x):
  // Incluso con confirmar_tasa_distinta=true, el ADMIN recibe 409; solo SUPER_ADMIN puede forzarlo
  const rAbsurdaBajaAdmin = await reqJson(env, jarAdmin, "/api/config", "PUT", {
    tasa_bcv_modo: "MANUAL",
    tasa_bcv: "1,00",
    confirmar_tasa_distinta: true,
  });
  assert.equal(rAbsurdaBajaAdmin.status, 409, JSON.stringify(rAbsurdaBajaAdmin.data));
  assert.equal(rAbsurdaBajaAdmin.data.absurda, true);
  assert.equal(rAbsurdaBajaAdmin.data.puede_forzar, false);

  const rAbsurdaAltaAdmin = await reqJson(env, jarAdmin, "/api/config", "PUT", {
    tasa_bcv_modo: "MANUAL",
    tasa_bcv: "2000,00",
    confirmar_tasa_distinta: true,
  });
  assert.equal(rAbsurdaAltaAdmin.status, 409, JSON.stringify(rAbsurdaAltaAdmin.data));

  const rSuperForzar = await reqJson(env, jarSuper, "/api/config", "PUT", {
    tasa_bcv_modo: "MANUAL",
    tasa_bcv: "100,00",
    confirmar_tasa_distinta: true,
  });
  assert.equal(rSuperForzar.status, 200, JSON.stringify(rSuperForzar.data));

  // SUPER_ADMIN forzando valor absurdo >10x => 200 y luego regresando a 100
  assert.equal(
    (await reqJson(env, jarSuper, "/api/config", "PUT", { tasa_bcv_modo: "MANUAL", tasa_bcv: "1500,00", confirmar_tasa_distinta: true })).status,
    200
  );
  assert.equal(
    (await reqJson(env, jarSuper, "/api/config", "PUT", { tasa_bcv_modo: "MANUAL", tasa_bcv: "100,00", confirmar_tasa_distinta: true })).status,
    200
  );

  // 6) SUPERVISOR cambia tasa dentro del rango (±15%: 100 -> 104) => 200 y envía correo de alerta a ADMIN + SUPER_ADMIN
  const fetchOrig = globalThis.fetch;
  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("api.brevo.com")) {
        correosEnviados.push(JSON.parse(String(init?.body || "{}")));
        return new Response(JSON.stringify({ messageId: "msg-tasa-sup-v615" }), { status: 201 });
      }
      return fetchOrig(input, init);
    }) as typeof fetch;

    const rSupOk = await reqJson(env, jarSup, "/api/config", "PUT", { tasa_bcv_modo: "MANUAL", tasa_bcv: "104,00" });
    assert.equal(rSupOk.status, 200, JSON.stringify(rSupOk.data));
  } finally {
    globalThis.fetch = fetchOrig;
  }

  assert.equal(correosEnviados.length, 1, "Debe notificar por correo cuando el Supervisor cambia la tasa");
  const destinos = [
    ...(correosEnviados[0].to || []).map((x) => x.email),
    ...(correosEnviados[0].cc || []).map((x) => x.email),
  ];
  assert.ok(destinos.includes("admin-v615@ejemplo.invalid"), `Debe incluir al ADMIN: ${JSON.stringify(destinos)}`);
  assert.ok(destinos.includes("super-v615@ejemplo.invalid"), `Debe incluir al SUPER_ADMIN: ${JSON.stringify(destinos)}`);
  assert.match(String(correosEnviados[0].subject || ""), /Supervisor/i);

  // /api/estado expone tasa_bcv_global y tasa_manual_max_desviacion_pct
  const est = await reqJson(env, jarAdmin, "/api/estado");
  assert.equal(est.status, 200);
  assert.equal(est.data.negocio.tasa_bcv_global, "100");
  assert.equal(est.data.negocio.tasa_manual_max_desviacion_pct, 15);
});

test("v6.0.15 UI y E2E workerd: advertencia previa en app.js, script prueba_e2e_workerd_facturaya.py válido y protegido contra producción", () => {
  const appJs = fs.readFileSync(path.resolve("public/app.js"), "utf8");
  const readme = fs.readFileSync(path.resolve("README.md"), "utf8");
  const scriptPath = path.resolve("scripts/prueba_e2e_workerd_facturaya.py");

  assert.match(appJs, /tasa-advertencia-desv/);
  assert.match(appJs, /tasa_confirmar_distinta/);
  assert.match(appJs, /La nueva tasa difiere/);

  assert.equal(fs.existsSync(scriptPath), true);
  const pySrc = fs.readFileSync(scriptPath, "utf8");
  assert.match(pySrc, /NO ejecutar este script contra producción/);
  assert.match(readme, /prueba_e2e_workerd_facturaya\.py/);
  assert.match(readme, /NO ejecutar contra producción/);

  const pyBin = ["python3", "python", "py"].find((cmd) => spawnSync(cmd, ["--version"], { encoding: "utf8" }).status === 0) ?? "python3";
  const pyCheck = spawnSync(pyBin, ["-m", "py_compile", scriptPath], { encoding: "utf8" });
  assert.equal(pyCheck.status, 0, `Error de sintaxis Python: ${pyCheck.stderr ?? pyCheck.error?.message ?? ""}`);

  const pyProdGuard = spawnSync(pyBin, [scriptPath, "--base-url", "https://facturayave.com"], { encoding: "utf8" });
  assert.notEqual(pyProdGuard.status, 0, "Debe negarse a ejecutarse contra producción");
  assert.match(`${pyProdGuard.stdout ?? ""}\n${pyProdGuard.stderr ?? ""}`, /BLOQUEADO POR SEGURIDAD/);
});
