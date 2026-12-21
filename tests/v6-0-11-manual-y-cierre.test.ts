import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import worker from "../src/index";
import { crearBaseDatosD1 } from "./d1";

const CLAVE_SUPER = "ClaveSuperV611!123";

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

test("v6.0.11 (1-3): Manual público sin Súper Admin, citas por confirmar, texto normativo y sincronía HTML -> PDF", () => {
  const manualHtml = fs.readFileSync(path.resolve("public/manual.html"), "utf8");
  const manualPdfPath = path.resolve("public/Manual-FacturaYa-VE.pdf");
  const pkg = JSON.parse(fs.readFileSync(path.resolve("package.json"), "utf8"));
  const lock = JSON.parse(fs.readFileSync(path.resolve("package-lock.json"), "utf8"));

  // TAREA 1: Prohibido exponer terminología interna de Súper Admin en el manual público
  for (const prohibido of ["Mis Inquilinos", "Súper Admin", "Super Admin", "Panel Global", "Reiniciar base de datos"]) {
    assert.equal(
      manualHtml.toLowerCase().includes(prohibido.toLowerCase()),
      false,
      `public/manual.html no debe contener «${prohibido}»`
    );
  }

  // Verificar que existan las 20 imágenes enlazadas (incluidas las 4 recapturadas como ADMIN)
  const imgs = Array.from(manualHtml.matchAll(/src="\/manual-img\/([^"]+)"/g)).map((m) => m[1]);
  assert.ok(imgs.length >= 20, "Debe referenciar todas las capturas del manual");
  for (const img of imgs) {
    const rutaImg = path.resolve("public/manual-img", img);
    assert.ok(fs.existsSync(rutaImg) && fs.statSync(rutaImg).size > 10_000, `Falta imagen válida: ${img}`);
  }

  // TAREA 2: Certificaciones en ambiente de pruebas, edición/transición, anulación quincenal, citas por confirmar y TXT/XML
  assert.equal(manualHtml.includes("soporte nativo certificado"), false, "No debe afirmar soporte nativo certificado en producción");
  assert.match(manualHtml, /integración con .*The Factory HKA.*CG La Imprenta Digital/s);
  assert.match(manualHtml, /certificada en el ambiente de pruebas del proveedor/);

  assert.match(manualHtml, /Edición 21-dic-2026 · v6\.0\.17/);
  assert.match(
    manualHtml,
    /Esta edición cita SNAT\/2011\/0071 y SNAT\/2024\/000102 vigentes hasta la entrada en vigor de la SNAT\/2026\/00093 \(fecha a confirmar, ≈ 19-abr-2027\); revise la edición vigente\./
  );

  // Cobertura Etapa 1-3, v6.0.14 y v6.0.15 en el manual público
  assert.match(manualHtml, /Sistema Digital SENIAT \(4 pasos\)/);
  assert.match(manualHtml, /únicamente <strong>de referencia<\/strong>/);
  assert.match(manualHtml, /Sin N\.º de control/);
  assert.match(manualHtml, /ventana de 24 horas/);
  assert.match(manualHtml, /Guías de Despacho y Órdenes de Entrega/);
  assert.match(manualHtml, /Contingencia con Talonario Físico \(SNAT\/2026\/00093\)/);
  assert.match(manualHtml, /PDF Imprenta Oficial/);

  assert.match(manualHtml, /mes en curso, o quincena en curso si eres Contribuyente Especial/);
  assert.match(manualHtml, /Art\. 128 Ley del BCV \(por confirmar\)/);
  assert.match(manualHtml, /Art\. 37 SNAT\/2011\/0071, <em>por confirmar<\/em>/);
  assert.match(manualHtml, /Forma 99032 \(SNAT\/2022\/000013, <em>por confirmar<\/em>\)/);
  assert.match(manualHtml, /<!--[\s\S]*REVISIÓN LEGAL Y CONTABLE PENDIENTE[\s\S]*Art\. 128 Ley del BCV[\s\S]*Art\. 37[\s\S]*SNAT\/2022\/000013[\s\S]*-->/);
  assert.match(manualHtml, /archivo generado según la especificación del SENIAT; valídelo en el portal antes de presentarlo\./);

  // TAREA 3: Script de fuente única HTML -> PDF y verificación del archivo PDF generado
  assert.ok(fs.existsSync(path.resolve("scripts/generar-manual-pdf.mjs")));
  assert.equal(pkg.scripts?.["manual:pdf"], "node scripts/generar-manual-pdf.mjs");
  assert.ok(fs.existsSync(manualPdfPath), "Debe existir public/Manual-FacturaYa-VE.pdf");
  const pdfBuf = fs.readFileSync(manualPdfPath);
  assert.ok(pdfBuf.subarray(0, 5).toString() === "%PDF-" && pdfBuf.length > 500_000, "Manual-FacturaYa-VE.pdf debe ser un PDF completo válido");

  const tieneGs = spawnSync("which", ["gs"], { encoding: "utf8" });
  if (tieneGs.status === 0) {
    const ext = spawnSync("gs", ["-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=txtwrite", "-sOutputFile=-", manualPdfPath], {
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
    });
    assert.equal(ext.status, 0, `Ghostscript falló extrayendo texto del PDF: ${ext.stderr}`);
    const pdfTxt = ext.stdout || "";
    for (const prohibido of ["Mis Inquilinos", "Súper Admin", "Super Admin", "Panel Global", "Reiniciar base de datos"]) {
      assert.equal(
        pdfTxt.toLowerCase().includes(prohibido.toLowerCase()),
        false,
        `Manual-FacturaYa-VE.pdf no debe contener «${prohibido}»`
      );
    }
    assert.match(pdfTxt, /21-dic-2026|21-\s*dic-2026/i);
    assert.match(pdfTxt, /v6\.0\.17/i);
    assert.match(pdfTxt, /quincena en curso/i);
    assert.match(pdfTxt, /especificación del SENIAT/i);
    assert.match(pdfTxt, /por confirmar/i);
    assert.match(pdfTxt, /Guías de Despacho/i);
    assert.match(pdfTxt, /Contingencia con Talonario Físico/i);
    assert.match(pdfTxt, /Sistema Digital SENIAT \(4 pasos\)/i);
  }

  // Versión 6.0.17 sincronizada en metadatos y módulos JS
  assert.equal(pkg.version, "6.0.17");
  assert.equal(lock.version, "6.0.17");
  assert.equal(lock.packages?.[""]?.version, "6.0.17");
});

test("v6.0.11 (4): GET /api/inquilinos/empresas-afectadas incluye REAL+IMPRENTA+PRUEBAS y excluye PRODUCCION, y UI Paid advierte límite de gasto", async () => {
  const dbPrin = crearBaseDatosD1(":memory:");
  const db1 = crearBaseDatosD1(":memory:");
  const db2 = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: dbPrin,
    DB_1: db1,
    DB_2: db2,
    MASTER_KEY: "llave_maestra_sintetica_v6011_test",
    SUPER_ADMIN_EMAIL: "super-v611@ejemplo.invalid",
  };
  const jarSuper: Record<string, string> = {};

  const inst = await reqJson(env, jarSuper, "/api/instalar", "POST", {
    nombre: "PLATAFORMA V611 C.A.",
    rif: "J-50061100-1",
    direccion: "Caracas",
    telefono: "0414-0006011",
    email: "super-v611@ejemplo.invalid",
    tipo_contribuyente: "ORDINARIO",
    medio_facturacion: "APP_SENIAT",
    clave: CLAVE_SUPER,
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.data));

  // Empresa en REAL + IMPRENTA_DIGITAL + PRUEBAS -> SÍ debe aparecer
  const altaPruebas = await reqJson(env, jarSuper, "/api/inquilinos", "POST", {
    ranura_db: "DB_1",
    nombre_negocio: "COMERCIAL EN PRUEBAS C.A.",
    rif: "J-40061101-1",
    direccion: "Valencia",
    nombre_dueno: "Pedro Pruebas",
    telefono: "0414-1116011",
    email_dueno: "pedro-pruebas@ejemplo.invalid",
    medio_facturacion: "IMPRENTA_DIGITAL",
    imprenta_proveedor_tipo: "THE_FACTORY_HKA",
    imprenta_url: "https://demoemisionv2.thefactoryhka.com.ve/",
    imprenta_usuario: "pedro_hka_demo",
    imprenta_clave: "ClavePedroDemo!1",
    imprenta_ambiente: "PRUEBAS",
  });
  assert.equal(altaPruebas.status, 200, JSON.stringify(altaPruebas.data));

  // Empresa en REAL + IMPRENTA_DIGITAL + PRODUCCION -> NO debe aparecer
  const altaProd = await reqJson(env, jarSuper, "/api/inquilinos", "POST", {
    ranura_db: "DB_2",
    nombre_negocio: "COMERCIAL PRODUCCION C.A.",
    rif: "J-40061102-2",
    direccion: "Maracaibo",
    nombre_dueno: "Laura Produccion",
    telefono: "0414-2226011",
    email_dueno: "laura-prod@ejemplo.invalid",
    medio_facturacion: "IMPRENTA_DIGITAL",
    imprenta_proveedor_tipo: "CG_IMPRENTA",
    imprenta_url: "https://api.cgimprenta.digital/",
    imprenta_usuario: "laura_cg_prod",
    imprenta_clave: "ClaveLauraProd!1",
    imprenta_ambiente: "PRODUCCION",
  });
  assert.equal(altaProd.status, 200, JSON.stringify(altaProd.data));

  const resAfec = await reqJson(env, jarSuper, "/api/inquilinos/empresas-afectadas");
  assert.equal(resAfec.status, 200, JSON.stringify(resAfec.data));
  const lista: Array<{ codigo: string; ambiente: string; motivo: string }> = resAfec.data.empresas_afectadas || [];

  assert.equal(lista.length, 1, `Solo debe aparecer DB_1 en pruebas: ${JSON.stringify(lista)}`);
  assert.equal(lista[0].codigo, "DB_1");
  assert.equal(lista[0].ambiente, "PRUEBAS");
  assert.equal(lista[0].motivo, "IMPRENTA_EN_PRUEBAS");
  assert.equal(lista.some((x) => x.codigo === "DB_2"), false, "La empresa en PRODUCCION no debe aparecer");

  // UI Súper Admin recuerda fijar límite de gasto y alerta de facturación en Cloudflare tras pasar a Paid
  const inqJs = fs.readFileSync(path.resolve("public/inquilinos.js"), "utf8");
  assert.match(inqJs, /cf-plan-paid-aviso-gasto/);
  assert.match(inqJs, /límite de gasto/i);
  assert.match(inqJs, /alerta de facturación/i);

  // Versión ?v= unificada en todos los archivos JS/HTML del frontend
  const swJs = fs.readFileSync(path.resolve("public/sw.js"), "utf8");
  const indexHtml = fs.readFileSync(path.resolve("public/index.html"), "utf8");
  assert.match(swJs, /facturaya-shell-v617/);
  assert.match(indexHtml, /"softwareVersion":\s*"6\.0\.17"/);
  assert.match(indexHtml, /\?v=20261220v617/);
  for (const archivo of fs.readdirSync(path.resolve("public"))) {
    if (!archivo.endsWith(".js") || archivo === "sw.js") continue;
    const src = fs.readFileSync(path.resolve("public", archivo), "utf8");
    const importsV = src.match(/from\s+"\.\/[^"]+\?v=[^"]+"/g) || [];
    for (const imp of importsV) {
      assert.match(imp, /\?v=20261220v617"/, `Import desactualizado en public/${archivo}: ${imp}`);
    }
  }
});
