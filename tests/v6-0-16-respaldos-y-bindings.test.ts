// Pruebas de endurecimiento post-auditoría:
// - Migración 0033 (idx_compras_modo_fecha)
// - Exportación portable ZIP (CRC-32 + CSV Excel con neutralización de fórmulas + respaldo JSON)
// - Restauración por empresa y Punto de Restauración Maestro (tipo Windows) preservando triggers
// - Deploy seguro keep_bindings y textos legales sin promesa de custodia fiscal de 10 años
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import app from "../src/index";
import { migrar } from "../src/migraciones";
import { restaurarEmpresaDesdeRespaldo, restaurarPuntoRestauracionMaestro } from "../src/restaurar-maestro";
import { generarRespaldoMaestro, generarRespaldoNegocio } from "../src/salud-bd";
import { aCsvExcel, crearZip, crc32, generarExportacionPortableZip } from "../src/zip-export";
import { crearBaseDatosD1 } from "./d1";

const MASTER_KEY = "clave-maestra-test-respaldos-y-bindings-2026-abcdef";
const SUPER_EMAIL = "super@test.invalid";

function crearEnv(db = crearBaseDatosD1(":memory:")) {
  return {
    DB: db,
    MASTER_KEY,
    SUPER_ADMIN_EMAIL: SUPER_EMAIL,
    PBKDF2_ITERACIONES: "30000",
    ASSETS: { fetch: async () => new Response("Not Found", { status: 404 }) },
  } as any;
}

async function instalarYLogin(env: any) {
  const rInst = await app.fetch(
    new Request("http://localhost/api/instalar", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost" },
      body: JSON.stringify({
        nombre: "Super Prueba",
        email: SUPER_EMAIL,
        clave: "ClaveSegura#2026",
        nombre_razon_social: "Empresa Principal C.A.",
        rif: "J-12345678-9",
        direccion: "Caracas, Venezuela",
        tasa_bcv: "50",
        tipo_contribuyente: "ORDINARIO",
      }),
    }),
    env
  );
  assert.equal(rInst.status, 200);
  const setCookie = rInst.headers.get("set-cookie") || "";
  const sid = setCookie.split(";")[0];
  return sid;
}

test("Migración 0033: crea idx_compras_modo_fecha sin alterar datos existentes", async () => {
  const db = crearBaseDatosD1(":memory:");
  await migrar(db);
  const idx = await db
    .prepare(`SELECT name, tbl_name FROM sqlite_master WHERE type = 'index' AND name = 'idx_compras_modo_fecha'`)
    .first<{ name: string; tbl_name: string }>();
  assert.ok(idx, "Debe existir idx_compras_modo_fecha");
  assert.equal(idx.tbl_name, "compras");
});

test("ZIP/CSV portable: CRC-32, BOM UTF-8, neutralización de fórmulas y contenido completo", async () => {
  // Vector estándar IEEE CRC-32 ("123456789" === 0xCBF43926)
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);

  const csv = aCsvExcel([
    { nombre: "=cmd|'/C calc'!A0", monto: -1500, nota: 'Texto "con comas", y\nsalto' },
  ]);
  assert.ok(csv.startsWith("\uFEFF"), "CSV debe llevar BOM UTF-8 para Excel");
  assert.ok(csv.includes("'=cmd"), "Debe neutralizar fórmulas peligrosas en texto");
  assert.ok(csv.includes(",-1500,"), "Los números negativos deben preservarse intactos");
  assert.ok(csv.includes('"Texto ""con comas"", y\nsalto"'));

  const zipBytes = crearZip([{ nombre: "LEEME.txt", contenido: "Hola" }]);
  assert.equal(zipBytes[0], 0x50); // P
  assert.equal(zipBytes[1], 0x4b); // K
  assert.equal(zipBytes[2], 0x03);
  assert.equal(zipBytes[3], 0x04);

  const env = crearEnv();
  const cookie = await instalarYLogin(env);

  // Crear un cliente y probar GET /api/sistema/respaldo-portable
  const rCli = await app.fetch(
    new Request("http://localhost/api/clientes", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost", Cookie: cookie },
      body: JSON.stringify({ nombre_apellido: "Cliente Portable", rif_cedula: "J-99999999-1", direccion: "Caracas" }),
    }),
    env
  );
  assert.equal(rCli.status, 200);

  const { zip, nombreArchivo } = await generarExportacionPortableZip(env.DB, { env });
  assert.match(nombreArchivo, /^exportacion-facturaya-J-12345678-9-.*\.zip$/);
  const textoZip = new TextDecoder("utf-8", { fatal: false }).decode(zip);
  assert.ok(textoZip.includes("LEEME.txt"));
  assert.ok(textoZip.includes("respaldo-completo.json"));
  assert.ok(textoZip.includes("csv/clientes.csv"));
  assert.ok(textoZip.includes("csv/pagos.csv"));
  assert.ok(textoZip.includes("Cliente Portable"));
  assert.ok(textoZip.includes("NO sustituye la obligación"));

  const rHttp = await app.fetch(
    new Request("http://localhost/api/sistema/respaldo-portable", {
      headers: { Cookie: cookie },
    }),
    env
  );
  assert.equal(rHttp.status, 200);
  assert.equal(rHttp.headers.get("content-type"), "application/zip");
  assert.ok((await rHttp.arrayBuffer()).byteLength > 500);
});

test("Punto de Restauración por empresa y Maestro (tipo Windows) preserva todos los triggers", async () => {
  const env = crearEnv();
  await instalarYLogin(env);

  const contarTriggers = async () =>
    ((await env.DB.prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger'`).first()) as any).n;

  const triggersAntes = await contarTriggers();
  assert.ok(triggersAntes >= 24, `Esperaba >= 24 triggers, hay ${triggersAntes}`);

  // Agregar cliente antes del snapshot
  await env.DB
    .prepare(`INSERT INTO clientes (nombre_apellido, rif_cedula, direccion) VALUES ('Cliente Antes', 'J-11111111-1', 'Valencia')`)
    .run();

  const respaldoEmpresa = await generarRespaldoNegocio(env.DB, { env });
  const maestro = await generarRespaldoMaestro(env.DB, env);

  // Simular daño / cambio posterior
  await env.DB
    .prepare(`INSERT INTO clientes (nombre_apellido, rif_cedula, direccion) VALUES ('Cliente Error', 'J-22222222-2', 'Error')`)
    .run();

  // Restaurar empresa puntual con reemplazo
  const resEmp = await restaurarEmpresaDesdeRespaldo(env.DB, env, "principal", respaldoEmpresa, {
    reemplazar: true,
    usuarioEjecutorId: 1,
  });
  assert.equal(resEmp.ok, true, resEmp.error);
  const triggersDespuesEmp = await contarTriggers();
  assert.equal(triggersDespuesEmp, triggersAntes, "Los triggers deben quedar intactos tras restaurar");

  const clientes = ((await env.DB.prepare(`SELECT nombre_apellido FROM clientes`).all()).results as any[]).map((x) => x.nombre_apellido);
  assert.deepEqual(clientes, ["Cliente Antes"]);

  // Restaurar maestro (solo_faltantes omite principal; reemplazar recupera todo)
  const resSkip = await restaurarPuntoRestauracionMaestro(env.DB, env, maestro, {
    modo: "solo_faltantes",
    usuarioEjecutorId: 1,
  });
  assert.equal(resSkip.ok, true);
  assert.equal(resSkip.omitidas, 1);

  const resFull = await restaurarPuntoRestauracionMaestro(env.DB, env, maestro, {
    modo: "reemplazar",
    usuarioEjecutorId: 1,
  });
  assert.equal(resFull.ok, true);
  assert.equal(resFull.restauradas, 1);
  assert.equal(await contarTriggers(), triggersAntes);

  // Rechaza firma adulterada
  const alterado = structuredClone(maestro);
  alterado.negocios.principal.datos.clientes[0].nombre_apellido = "ADULTERADO";
  const resMal = await restaurarPuntoRestauracionMaestro(env.DB, env, alterado, {
    modo: "reemplazar",
    usuarioEjecutorId: 1,
  });
  assert.equal(resMal.ok, false);
});

test("Deploy seguro keep_bindings y eliminación de promesas inexactas de custodia 10 años", () => {
  const deployScript = fs.readFileSync("scripts/deploy-seguro-cloudflare.mjs", "utf8");
  assert.match(deployScript, /keep_bindings:\s*\["d1",\s*"r2_bucket",\s*"plain_text",\s*"secret_text",\s*"assets"\]/);
  assert.match(deployScript, /keep_assets:\s*true/);

  const appJs = fs.readFileSync("public/app.js", "utf8");
  assert.doesNotMatch(appJs, /metrica-val">10 años</);
  assert.match(appJs, /Exportar datos portables/);

  if (fs.existsSync("exenetve-site/index.html")) {
    const exenet = fs.readFileSync("exenetve-site/index.html", "utf8");
    assert.doesNotMatch(exenet, /Archivo fiscal 10 años/i);
    assert.match(exenet, /Arts\. 8 y 19 Ley IVA/);
  }

  const terminos = fs.readFileSync("public/terminos.html", "utf8");
  assert.match(terminos, /no sustituye ni asume la obligación legal de conservación fiscal por diez \(10\) años/i);

  const privacidad = fs.readFileSync("public/privacidad.html", "utf8");
  assert.match(privacidad, /no sustituye la custodia fiscal legal de la Imprenta Digital/i);

  const inqJs = fs.readFileSync("public/inquilinos.js", "utf8");
  assert.doesNotMatch(inqJs, /Mensual \(10 años\)/);
  assert.match(inqJs, /Restaurar Punto de Restauración Total/);
  assert.match(inqJs, /btn-descargar-informe-auditoria/);
  assert.match(inqJs, /btn-copiar-informe-auditoria/);
  // Contraste seguro en modo oscuro y ubicación separada fuera de respaldo/restauración
  assert.doesNotMatch(inqJs, /background:#f0f9ff|background:#f8fafc|background:#fff7ed/i);
  assert.ok(
    inqJs.indexOf('id="informe-auditoria-card"') > inqJs.indexOf('id="bk-restaurar-box"'),
    "Informe de Auditoría Anónimo debe ir después de Respaldo y Restauración"
  );
});

test("Informe de Auditoría Anónimo: sanitiza PII/secretos, exige SUPER_ADMIN y detecta DB_n desconectados", async () => {
  const { sanitizarTextoAuditoria } = await import("../src/auditoria-sistema");

  const sucio = "Error para user@empresa.com RIF J-12345678-9 tel 0414-1234567 IP 192.168.1.10 token Bearer eyJhbGciOiJIUzI1NiJ9.abcdef123456 url https://api.ejemplo.com/pdf?token=secret123 hash aabbccddeeff00112233445566778899";
  const limpio = sanitizarTextoAuditoria(sucio, 300);
  assert.doesNotMatch(limpio, /user@empresa\.com|J-12345678-9|0414-1234567|192\.168\.1\.10|eyJhbGci|token=secret123|aabbccddeeff/);
  assert.match(limpio, /\[correo\]/);
  assert.match(limpio, /\[RIF\]/);
  assert.match(limpio, /\[telefono\]/);
  assert.match(limpio, /\[ip\]/);
  assert.match(limpio, /\[credencial\]/);
  assert.match(limpio, /\[params\]/);
  assert.match(limpio, /\[hash\]/);

  const env = crearEnv();
  // Sin sesión -> 401
  const rNoAuth = await app.fetch(new Request("http://localhost/api/inquilinos/informe-auditoria"), env);
  assert.equal(rNoAuth.status, 401);

  const cookie = await instalarYLogin(env);
  // Insertar cliente con datos sensibles y una empresa DB_1 desconectada
  await env.DB
    .prepare(`INSERT INTO clientes (nombre_apellido, rif_cedula, direccion, whatsapp, email) VALUES ('Cliente Secreto S.A.', 'J-98765432-1', 'Av. Privada', '584149998877', 'privado@cliente.com')`)
    .run();
  await env.DB
    .prepare(
      `INSERT INTO _mt_inquilinos (codigo, tipo_db, nombre_negocio, rif, nombre_dueno, email_dueno, d1_uuid)
       VALUES ('DB_1', 'BINDING', 'Empresa Desconectada C.A.', 'J-55555555-5', 'Dueño Privado', 'dueno@privado.com', 'uuid-falso-1234')`
    )
    .run();

  const rOk = await app.fetch(
    new Request("http://localhost/api/inquilinos/informe-auditoria?descargar=1", {
      headers: { Cookie: cookie },
    }),
    env
  );
  assert.equal(rOk.status, 200);
  assert.match(rOk.headers.get("content-disposition") || "", /informe-auditoria-facturaya-.*\.json/);
  const texto = await rOk.text();

  // Garantía estricta: CERO PII ni secretos en la salida JSON
  for (const prohibido of [
    MASTER_KEY,
    SUPER_EMAIL,
    "J-12345678-9",
    "Empresa Principal C.A.",
    "Cliente Secreto S.A.",
    "J-98765432-1",
    "privado@cliente.com",
    "Empresa Desconectada C.A.",
    "J-55555555-5",
    "dueno@privado.com",
    "uuid-falso-1234",
  ]) {
    assert.equal(texto.includes(prohibido), false, `El informe anónimo filtró un dato sensible: ${prohibido}`);
  }

  const json = JSON.parse(texto);
  assert.equal(json.meta.formato, "facturaya-informe-auditoria/v1");
  assert.equal(json.resumen_global.estado, "REQUIERE_ATENCION");
  assert.deepEqual(json.bindings_d1.bindings_desconectados, ["DB_1"]);
  assert.equal(json.entorno.tiene_master_key, true);
  assert.equal(json.entorno.tiene_cf_api_token, false);
  assert.equal(json.entorno.cf_api_origen, "ninguno");
  assert.ok(Array.isArray(json.smoke_test_solo_lectura) && json.smoke_test_solo_lectura.length >= 6);

  // Cuando el token se guarda cifrado desde el panel (integraciones), debe detectarlo sin filtrarlo
  const { guardarConfigCloudflare } = await import("../src/cloudflare-api");
  const fakeToken = "cf_token_super_secreto_1234567890abcdef";
  const fakeAccount = "acc_id_super_secreto_abcdef123456";
  await guardarConfigCloudflare(env.DB, env, { account_id: fakeAccount, api_token: fakeToken, worker_name: "facturaya" });

  const rCf = await app.fetch(
    new Request("http://localhost/api/inquilinos/informe-auditoria", { headers: { Cookie: cookie } }),
    env
  );
  assert.equal(rCf.status, 200);
  const textoCf = await rCf.text();
  assert.equal(textoCf.includes(fakeToken), false, "Jamás debe filtrar el token CF");
  assert.equal(textoCf.includes(fakeAccount), false, "Jamás debe filtrar el account_id CF");
  assert.equal(textoCf.includes(fakeToken.slice(-4)), false, "Jamás debe filtrar ni siquiera los últimos 4 dígitos");
  const jsonCf = JSON.parse(textoCf);
  assert.equal(jsonCf.entorno.tiene_cf_api_token, true);
  assert.equal(jsonCf.entorno.cf_api_configurada, true);
  assert.equal(jsonCf.entorno.cf_api_origen, "panel_bd_cifrado");
});

test("Actualización legal (abogado): 5 puntos en Términos/Privacidad, checkboxes y descargas al crear perfil", async () => {
  const terminos = fs.readFileSync("public/terminos.html", "utf8");
  const privacidad = fs.readFileSync("public/privacidad.html", "utf8");

  // Cero etiquetas script en páginas legales
  assert.doesNotMatch(terminos, /<script/i);
  assert.doesNotMatch(privacidad, /<script/i);

  // 1) Custodia legal de 10 años exclusiva de la Imprenta Digital
  assert.match(terminos, /único responsable legal de mantener y conservar las facturas emitidas durante diez \(10\) años es la Imprenta Digital/i);
  assert.match(privacidad, /único responsable legal de mantener y resguardar la facturación emitida durante diez \(10\) años es la Imprenta Digital/i);

  // 2) Tasa BCV automática oficial y contingencia manual bajo responsabilidad del usuario
  assert.match(terminos, /automático y oficial/i);
  assert.match(terminos, /contingencia/i);
  assert.match(terminos, /exclusiva responsabilidad/i);

  // 3) Mora > 1 mes -> bloqueo -> 1 mes de gracia -> envío de datos al correo del admin y borrado
  assert.match(terminos, /atraso superior a un \(1\) mes/i);
  assert.match(terminos, /bloqueará la entrada al sistema/i);
  assert.match(terminos, /mes adicional de gracia por cortesía/i);
  assert.match(terminos, /correo de contacto suministrado por el Administrador/i);
  assert.match(terminos, /eliminar el perfil/i);
  assert.doesNotMatch(terminos, /no suspende cuentas de forma automática/i);

  // 4) Datos privados en la nube, ubicación de servidores (enam / EE.UU.) y régimen legal Venezuela
  assert.match(privacidad, /privada dentro de la nube cifrada/i);
  assert.match(privacidad, /Estados Unidos/i);
  assert.match(privacidad, /enam/i);
  assert.match(privacidad, /República Bolivariana de Venezuela/i);
  assert.match(terminos, /Estados Unidos/i);
  assert.match(terminos, /República Bolivariana de Venezuela/i);

  // 5) Creación de perfil = aceptación expresa + checkboxes y enlaces de descarga/correo
  assert.match(terminos, /creación de un perfil o cuenta de usuario en <strong>FacturaYa Venezuela<\/strong>.*significa la <strong>aceptación plena/i);
  assert.match(privacidad, /creación de un perfil en FacturaYa Venezuela implica/i);

  const appJs = fs.readFileSync("public/app.js", "utf8");
  assert.match(appJs, /id="acepto_terminos"[^>]*required/);
  assert.match(appJs, /\/Manual-FacturaYa-VE\.pdf/);
  assert.match(appJs, /\/Guia-Formalizacion-FacturaYa-VE\.pdf/);

  const inqJs = fs.readFileSync("public/inquilinos.js", "utf8");
  assert.match(inqJs, /id="acepto_terminos_inq"[^>]*required/);
  assert.doesNotMatch(inqJs, /Ninguna empresa se suspende automáticamente/i);
  assert.match(inqJs, /Manual-FacturaYa-VE\.pdf/);
  assert.match(inqJs, /Guia-Formalizacion-FacturaYa-VE\.pdf/);

  const usuJs = fs.readFileSync("public/usuarios.js", "utf8");
  assert.match(usuJs, /id="acepto_terminos_usu"[^>]*required/);
  assert.match(usuJs, /copiar-bienvenida-usu/);
  assert.match(usuJs, /Manual-FacturaYa-VE\.pdf/);

  const inqRuta = fs.readFileSync("src/rutas/inquilinos.ts", "utf8");
  assert.match(inqRuta, /facturayave\.com\/terminos\.html/);
  assert.match(inqRuta, /facturayave\.com\/privacidad\.html/);
  assert.match(inqRuta, /facturayave\.com\/Manual-FacturaYa-VE\.pdf/);
  assert.match(inqRuta, /facturayave\.com\/Guia-Formalizacion-FacturaYa-VE\.pdf/);

  // Backend /api/instalar rechaza acepto_terminos: false explícito, pero permite true u omitido (compatibilidad)
  const envRechazo = crearEnv();
  const rFalse = await app.fetch(
    new Request("http://localhost/api/instalar", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost" },
      body: JSON.stringify({
        nombre: "Super Prueba",
        email: SUPER_EMAIL,
        clave: "ClaveSegura#2026",
        rif: "J-12345678-9",
        direccion: "Caracas, Venezuela",
        acepto_terminos: false,
      }),
    }),
    envRechazo
  );
  assert.equal(rFalse.status, 400);

  const rTrue = await app.fetch(
    new Request("http://localhost/api/instalar", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost" },
      body: JSON.stringify({
        nombre: "Super Prueba",
        email: SUPER_EMAIL,
        clave: "ClaveSegura#2026",
        rif: "J-12345678-9",
        direccion: "Caracas, Venezuela",
        acepto_terminos: true,
      }),
    }),
    envRechazo
  );
  assert.equal(rTrue.status, 200);
  const aud = await envRechazo.DB
    .prepare(`SELECT accion FROM auditoria WHERE accion = 'TERMINOS_ACEPTADOS' LIMIT 1`)
    .first<{ accion: string }>();
  assert.equal(aud?.accion, "TERMINOS_ACEPTADOS");
});
