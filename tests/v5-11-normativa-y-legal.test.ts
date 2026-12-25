import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { crearBaseDatosD1 } from "./d1";
import app from "../src/index";
import { migrar, MIGRACIONES } from "../src/migraciones";
import { CATALOGO_ISLR_1808, NORMATIVA_FACTURACION_ACTUAL } from "../src/reglas-fiscales";

async function reqApi(
  env: Record<string, unknown>,
  ruta: string,
  opts: { method?: string; body?: unknown; cookie?: string } = {}
): Promise<{ status: number; json: Record<string, any> | null; cookie: string | null }> {
  const headers: Record<string, string> = { Origin: "https://facturayave.com" };
  if (opts.cookie) headers.Cookie = opts.cookie;
  let body: string | undefined;
  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  const res = await app.fetch(new Request(`https://facturayave.com${ruta}`, { method: opts.method ?? "GET", headers, body }), env as any);
  const setCookie = res.headers.get("set-cookie");
  const m = setCookie ? /sid=[^;]+/.exec(setCookie) : null;
  let json: Record<string, any> | null = null;
  try {
    json = (await res.json()) as Record<string, any>;
  } catch {
    json = null;
  }
  return { status: res.status, json, cookie: m ? m[0] : null };
}

test("v6.0.11 (1): Higiene de versión (6.0.11 + lockfile), ausencia de RIF personal, sitemap/README, portada HKA+CG, PDF redirect manual y login 2FA opcional", () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve("package.json"), "utf8"));
  const lock = JSON.parse(fs.readFileSync(path.resolve("package-lock.json"), "utf8"));
  assert.equal(pkg.version, "7.1.4");
  assert.equal(lock.version, "7.1.4");
  assert.equal(lock.packages?.[""]?.version, "7.1.4");
  assert.equal(NORMATIVA_FACTURACION_ACTUAL, "SNAT/2026/00093");

  // Verificar por SHA-256 (sin texto legible en pruebas) que no existan RIF ni dirección personal en src/, tests/, public/, exenetve-site/ ni README
  const huellasSensibles = new Set([
    "b0d55fa418de0a533e2f498b9a65d12f8a948835193255c3e1542bdcea300d25",
    "44a199650081e7e7ffbbb86be6059d6aeae81f07267a141519f5c48b2ed3378b",
    "21fb609013803a5632488a0b9b95ac5bc01cc1b790a3e3b2b00ec688a49e3036",
    "c451de45d3c8aab443a919a2e41c67a4799cff183b3ede5beceb13147dc99245",
    "0232be765ca1e3462887be3386cd9590ff481ea1e62cb9f512c257ed9b111026",
    "8c291756451f154394f21b7a523bae598b76bbd5fb4cbf4c90e9e838bd50ce2c",
  ]);
  const verificarSinDatosSensibles = (rutaArchivo: string) => {
    const txt = fs.readFileSync(rutaArchivo, "utf8").toLowerCase();
    const tokens = txt.match(/[a-z0-9áéíóúüñ]+/g) || [];
    for (let i = 0; i < tokens.length; i++) {
      for (const n of [1, 2, 3, 5]) {
        if (i + n > tokens.length) continue;
        const h = crypto.createHash("sha256").update(tokens.slice(i, i + n).join(" ")).digest("hex");
        assert.equal(huellasSensibles.has(h), false, `Dato personal sensible detectado en ${rutaArchivo}`);
      }
    }
  };
  const revisarDir = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === "assets" || ent.name === "node_modules" || ent.name === "vendor") continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        revisarDir(full);
      } else if (ent.isFile() && /\.(ts|js|mjs|json|html|md|txt|xml)$/.test(ent.name)) {
        verificarSinDatosSensibles(full);
      }
    }
  };
  revisarDir(path.resolve("src"));
  revisarDir(path.resolve("tests"));
  revisarDir(path.resolve("public"));
  revisarDir(path.resolve("exenetve-site"));
  verificarSinDatosSensibles(path.resolve("README.md"));

  // Páginas legales estáticas existen, respetan CSP (sin <script>) y están enlazadas en app.js y sitemap.xml
  const terminos = fs.readFileSync(path.resolve("public/terminos.html"), "utf8");
  const privacidad = fs.readFileSync(path.resolve("public/privacidad.html"), "utf8");
  const appJs = fs.readFileSync(path.resolve("public/app.js"), "utf8");
  const indexHtml = fs.readFileSync(path.resolve("public/index.html"), "utf8");
  const sitemap = fs.readFileSync(path.resolve("public/sitemap.xml"), "utf8");
  const readme = fs.readFileSync(path.resolve("README.md"), "utf8");
  const docsTs = fs.readFileSync(path.resolve("src/rutas/documentos.ts"), "utf8");

  assert.match(terminos, /SNAT\/2026\/00093/);
  assert.equal(/<script/i.test(terminos), false, "terminos.html no debe contener scripts inline");
  assert.match(privacidad, /AES-256-GCM/);
  assert.equal(/<script/i.test(privacidad), false, "privacidad.html no debe contener scripts inline");
  assert.match(appJs, /href="\/terminos\.html"/);
  assert.match(appJs, /href="\/privacidad\.html"/);
  assert.match(appJs, /The Factory HKA/);
  assert.match(appJs, /CG La Imprenta Digital/);
  assert.match(indexHtml, /The Factory HKA/);
  assert.match(indexHtml, /CG La Imprenta Digital/);
  assert.match(sitemap, /https:\/\/facturayave\.com\/terminos\.html/);
  assert.match(sitemap, /https:\/\/facturayave\.com\/privacidad\.html/);
  const changelog = fs.readFileSync(path.resolve("CHANGELOG.md"), "utf8");
  assert.match(changelog, /v5\.11\.2/);
  assert.match(readme, /CHANGELOG\.md/);
  assert.match(changelog, /0029_snat_2026_00093_y_ut_v5_11/);
  assert.match(readme, /The Factory HKA/);
  assert.match(readme, /CG La Imprenta Digital/);
  assert.match(docsTs, /redirect:\s*"manual"/);
  assert.match(appJs, /ocultarBloque2fa/);
  const inqJs = fs.readFileSync(path.resolve("public/inquilinos.js"), "utf8");
  assert.match(inqJs, /triggers_esperados/);
  assert.equal(inqJs.includes('"16/16"'), false, "Salud BD no debe tener 16/16 fijo");
});

test("v5.11 (2): Migración 0029 alinea UT oficial (2025-06-02) y SNAT/2026/00093, y catálogo ISLR tiene 16 conceptos con validación estricta por defecto", async () => {
  assert.ok(CATALOGO_ISLR_1808.length >= 16, `Esperado >= 16 conceptos ISLR, actual: ${CATALOGO_ISLR_1808.length}`);
  assert.ok(MIGRACIONES.some((m) => m.id === "0029_snat_2026_00093_y_ut_v5_11"));

  const db = crearBaseDatosD1(":memory:");
  await migrar(db);

  const utRow = await db
    .prepare("SELECT valor, vigente_desde FROM parametros_fiscales WHERE clave = 'unidad_tributaria_bs_cent' AND vigente_desde = '2025-06-02'")
    .first<{ valor: string; vigente_desde: string }>();
  assert.equal(utRow?.valor, "4300");
  assert.equal(utRow?.vigente_desde, "2025-06-02");

  const normRow = await db
    .prepare("SELECT valor, vigente_desde FROM parametros_fiscales WHERE clave = 'providencia_facturacion_vigente'")
    .first<{ valor: string; vigente_desde: string }>();
  assert.equal(normRow?.valor, "SNAT/2026/00093");
  assert.equal(normRow?.vigente_desde, "2026-10-21");

  // Probar validación estricta por defecto en /api/compras/:id/retenciones sin enviar validar_catalogo:true
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY: "clave-maestra-v511-normativa-32b!",
    SUPER_ADMIN_EMAIL: "admin@v511.test",
  };
  const inst = await reqApi(env, "/api/instalar", {
    method: "POST",
    body: {
      nombre: "Corporación Demo 511 C.A.",
      rif: "J-50987654-3",
      direccion: "Caracas",
      telefono: "04125550011",
      email: "admin@v511.test",
      clave: "ClaveSegura2026!V511",
      tipo_contribuyente: "ESPECIAL",
      medio_facturacion: "APP_SENIAT",
    },
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.json));
  const cookie = inst.cookie!;

  const hoy = new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10);
  await reqApi(env, "/api/config", {
    method: "PUT",
    cookie,
    body: { tasa_bcv: "100", tasa_bcv_fecha: hoy, tasa_bcv_modo: "MANUAL" },
  });

  const prov = await reqApi(env, "/api/proveedores", {
    method: "POST",
    cookie,
    body: { nombre: "Servicios Técnicos Norte C.A.", rif: "J-40112233-4" },
  });
  assert.equal(prov.status, 200);

  const compra = await reqApi(env, "/api/compras", {
    method: "POST",
    cookie,
    body: {
      proveedor_id: prov.json?.id,
      factura_numero: "FAC-511-001",
      fecha: hoy,
      lineas: [{ tipo: "GASTO", categoria: "SERVICIOS", descripcion: "Mantenimiento servidores", cantidad: "1", costo_usd: "100,00", alicuota_iva: 0 }],
    },
  });
  assert.equal(compra.status, 200);

  // Código "053" (Servicios / Contratistas PJ = 2%): enviar 9% SIN validar_catalogo debe rechazarse por defecto
  const retRechazada = await reqApi(env, `/api/compras/${compra.json?.id}/retenciones`, {
    method: "POST",
    cookie,
    body: {
      tipo_impuesto: "ISLR",
      concepto_codigo: "053",
      porcentaje: "9",
      fecha_retencion: hoy,
    },
  });
  assert.equal(retRechazada.status, 400);
  assert.match(String(retRechazada.json?.error || ""), /Decreto 1\.808/);

  // Con porcentaje_manual: true debe permitir excepción explícita
  const retManual = await reqApi(env, `/api/compras/${compra.json?.id}/retenciones`, {
    method: "POST",
    cookie,
    body: {
      tipo_impuesto: "ISLR",
      concepto_codigo: "053",
      porcentaje: "5",
      porcentaje_manual: true,
      fecha_retencion: hoy,
    },
  });
  assert.equal(retManual.status, 200, JSON.stringify(retManual.json));
  assert.equal(retManual.json?.retencion?.porcentaje_cent, 500);
});

test("v5.11.2 (3): Primer ingreso de cliente nuevo en DB_1 con clave temporal NO pide 2FA (aunque Súper Admin tenga 2FA activo) y solicita clave personal", async () => {
  const dbPrincipal = crearBaseDatosD1(":memory:");
  const dbCliente1 = crearBaseDatosD1(":memory:");
  await migrar(dbPrincipal);

  const env: Record<string, unknown> = {
    DB: dbPrincipal,
    DB_1: dbCliente1,
    MASTER_KEY: "clave-maestra-v5112-login-2fa-32!",
    SUPER_ADMIN_EMAIL: "super@facturaya.test",
  };

  // 1) Instalar plataforma principal como Súper Admin
  const inst = await reqApi(env, "/api/instalar", {
    method: "POST",
    body: {
      nombre: "Operador SaaS C.A.",
      rif: "J-50111222-3",
      direccion: "Caracas",
      telefono: "04120001122",
      email: "super@facturaya.test",
      clave: "SuperClaveSegura2026!",
      tipo_contribuyente: "ORDINARIO",
      medio_facturacion: "APP_SENIAT",
    },
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.json));
  const cookieSuper = inst.cookie!;

  // Simular que el Súper Admin tiene 2FA activo en principal
  await dbPrincipal
    .prepare("UPDATE usuarios SET totp_activo = 1, totp_secreto = 'enc:dummy-secret' WHERE lower(email) = ?")
    .bind("super@facturaya.test")
    .run();

  // Verificar que el Súper Admin SÍ recibe requiere_2fa: true al intentar ingresar sin código
  const loginSuper = await reqApi(env, "/api/login", {
    method: "POST",
    body: { email: "super@facturaya.test", clave: "SuperClaveSegura2026!" },
  });
  assert.equal(loginSuper.status, 200);
  assert.equal(loginSuper.json?.requiere_2fa, true);

  // 2) Dar de alta un nuevo cliente en DB_1
  const alta = await reqApi(env, "/api/inquilinos", {
    method: "POST",
    cookie: cookieSuper,
    body: {
      nombre_negocio: "Acme Prueba C.A.",
      rif: "J-12344678-9",
      direccion: "El Marques, Caracas",
      nombre_dueno: "Admin Acme",
      email_dueno: "cliente.acme@ejemplo.test",
      telefono: "04141234567",
      tipo_contribuyente: "ORDINARIO",
      medio_facturacion: "APP_SENIAT",
      ranura_db: "DB_1",
    },
  });
  assert.equal(alta.status, 200, JSON.stringify(alta.json));
  assert.equal(alta.json?.codigo, "DB_1");
  const claveTemporal = String(alta.json?.clave_temporal || "");
  assert.ok(claveTemporal.length >= 10);

  // 3) Primer ingreso del cliente nuevo con correo + clave temporal: NO debe pedir 2FA
  const loginCliente = await reqApi(env, "/api/login", {
    method: "POST",
    body: { email: "cliente.acme@ejemplo.test", clave: claveTemporal },
  });
  assert.equal(loginCliente.status, 200, JSON.stringify(loginCliente.json));
  assert.equal(loginCliente.json?.ok, true);
  assert.equal(loginCliente.json?.requiere_2fa, undefined, "Cliente nuevo NO debe requerir 2FA en su primer ingreso");
  assert.equal(loginCliente.json?.inquilino_actual, "DB_1");
  assert.ok(loginCliente.cookie, "Debe emitir cookie de sesión al cliente nuevo");

  // 4) Verificar estado: exige definir contraseña personal y confirma 2FA desactivado (opcional)
  const estadoCliente = await reqApi(env, "/api/estado", {
    cookie: `${loginCliente.cookie}; inq=DB_1`,
  });
  assert.equal(estadoCliente.status, 200, JSON.stringify(estadoCliente.json));
  assert.equal(estadoCliente.json?.sesion, true);
  assert.equal(estadoCliente.json?.usuario?.debe_cambiar_clave, 1);
  assert.equal(estadoCliente.json?.usuario?.totp_activo, false);

  // 5) El cliente define su contraseña personal y ya puede operar normalmente sin 2FA
  const cambio = await reqApi(env, "/api/cuenta/clave", {
    method: "POST",
    cookie: `${loginCliente.cookie}; inq=DB_1`,
    body: { actual: claveTemporal, nueva: "MiClavePersonal2026!" },
  });
  assert.equal(cambio.status, 200, JSON.stringify(cambio.json));

  const loginPersonal = await reqApi(env, "/api/login", {
    method: "POST",
    body: { email: "cliente.acme@ejemplo.test", clave: "MiClavePersonal2026!" },
  });
  assert.equal(loginPersonal.status, 200);
  assert.equal(loginPersonal.json?.requiere_2fa, undefined, "2FA debe seguir siendo opcional tras cambiar clave");
});

