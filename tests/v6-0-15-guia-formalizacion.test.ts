import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const RAIZ = path.resolve(import.meta.dirname, "..");
const PUBLIC_DIR = path.join(RAIZ, "public");
const GUIA_HTML = path.join(PUBLIC_DIR, "guia-formalizacion.html");
const GUIA_JS = path.join(PUBLIC_DIR, "guia-formalizacion.js");
const GUIA_PDF = path.join(PUBLIC_DIR, "Guia-Formalizacion-FacturaYa-VE.pdf");
const GUIA_IMG_DIR = path.join(PUBLIC_DIR, "guia-img");

test("guia de formalizacion: archivos, ilustraciones y PDF generados", () => {
  assert.ok(fs.existsSync(GUIA_HTML), "falta public/guia-formalizacion.html");
  assert.ok(fs.existsSync(GUIA_JS), "falta public/guia-formalizacion.js");
  assert.ok(fs.existsSync(GUIA_PDF), "falta public/Guia-Formalizacion-FacturaYa-VE.pdf");

  const pdfBuf = fs.readFileSync(GUIA_PDF);
  assert.ok(pdfBuf.length > 50_000, `PDF demasiado pequeño (${pdfBuf.length} bytes)`);
  assert.equal(pdfBuf.subarray(0, 5).toString(), "%PDF-", "el archivo PDF no tiene cabecera válida");

  const imgsEsperadas = [
    "hero-formalizacion.jpg",
    "tres-regimenes.jpg",
    "ciclo-documentos.jpg",
    "calendario-libros.jpg",
  ];
  for (const img of imgsEsperadas) {
    const ruta = path.join(GUIA_IMG_DIR, img);
    assert.ok(fs.existsSync(ruta), `falta ilustración ${img}`);
    assert.ok(fs.statSync(ruta).size > 20_000, `ilustración ${img} demasiado pequeña`);
  }
});

test("guia de formalizacion: CSP-safe, sin versión de la app ni términos de Super Admin", () => {
  const html = fs.readFileSync(GUIA_HTML, "utf8");
  const js = fs.readFileSync(GUIA_JS, "utf8");

  // Sin scripts inline (solo script src externo)
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.equal(scripts.length, 1, "debe haber exactamente un <script> externo");
  assert.match(scripts[0][1], /src="\/guia-formalizacion\.js"/, "el script debe apuntar a /guia-formalizacion.js");
  assert.equal(scripts[0][2].trim(), "", "no se permiten scripts inline por CSP");

  // Sin número de versión del sistema (guía atemporal)
  for (const [nombre, contenido] of [["HTML", html], ["JS", js]]) {
    assert.doesNotMatch(contenido, /\bv[56]\.\d+\.\d+\b/i, `${nombre} no debe mencionar versiones del programa`);
    assert.doesNotMatch(contenido, /\b6\.0\.1\d?\b/, `${nombre} no debe mencionar versión 6.0.1x`);
    assert.doesNotMatch(contenido, /s[uú]per\s*admin/i, `${nombre} no debe mencionar Súper Admin`);
  }

  // Exactitud normativa: SNAT/2025/000054 vigente y SNAT/2015/0049 solo como derogada
  assert.match(html, /SNAT\/2025\/000054/);
  assert.match(html, /derog[oó] la antigua SNAT\/2015\/0049/i);
  assert.match(html, /por confirmar/i);

  // Diagrama SVG en español (sin "CANCELED")
  assert.match(html, /<svg\b[\s\S]*Anulaci[oó]n[\s\S]*Nota de Cr[eé]dito[\s\S]*<\/svg>/i);
  assert.doesNotMatch(html, /\bCANCELED\b/i);

  // Equilibrio web / impresión PDF
  assert.match(html, /@media print/);
  assert.match(html, /solo-web/);
  assert.match(html, /solo-print/);
});

test("guia de formalizacion: enlaces integrados en app.js, manual.html, _headers, sitemap y package.json", () => {
  const appJs = fs.readFileSync(path.join(PUBLIC_DIR, "app.js"), "utf8");
  const manualHtml = fs.readFileSync(path.join(PUBLIC_DIR, "manual.html"), "utf8");
  const headers = fs.readFileSync(path.join(PUBLIC_DIR, "_headers"), "utf8");
  const sitemap = fs.readFileSync(path.join(PUBLIC_DIR, "sitemap.xml"), "utf8");
  const facturaJs = fs.readFileSync(path.join(PUBLIC_DIR, "factura.js"), "utf8");
  const pkg = JSON.parse(fs.readFileSync(path.join(RAIZ, "package.json"), "utf8"));

  assert.match(appJs, /href="\/guia-formalizacion"[^>]*>Guía de formalización<\/a>/);
  assert.match(appJs, /Guía de formalización para novatos/);
  assert.match(appJs, /href="\/Guia-Formalizacion-FacturaYa-VE\.pdf"/);
  assert.match(manualHtml, /href="\/guia-formalizacion"/);
  assert.match(headers, /\/guia-formalizacion\s+Cache-Control:\s*no-cache/);
  assert.match(headers, /\/guia-formalizacion\.html\s+Cache-Control:\s*no-cache/);
  assert.match(headers, /\/guia-img\/\*\s+Cache-Control:\s*public,\s*max-age=2592000/);
  assert.match(sitemap, /https:\/\/facturayave\.com\/guia-formalizacion<\/loc>/);
  assert.match(facturaJs, /esEspecial \? "una quincena fiscal anterior" : "un mes fiscal anterior"/);
  assert.equal(pkg.scripts?.["manual:pdf"], "node scripts/generar-manual-pdf.mjs");
  assert.equal(pkg.scripts?.["guia:pdf"], "node scripts/generar-manual-pdf.mjs --solo-guia");
});

test("guia de formalizacion: PDF legible sin versión de la app ni errores de texto", () => {
  const whichGs = spawnSync("which", ["gs"], { encoding: "utf8" });
  if (whichGs.status !== 0) return;
  const r = spawnSync(
    "gs",
    ["-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=txtwrite", "-sOutputFile=-", GUIA_PDF],
    { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 }
  );
  assert.equal(r.status, 0, `gs falló: ${r.stderr}`);
  const texto = (r.stdout || "").replace(/\s+/g, " ");
  assert.match(texto, /Guía/i);
  assert.match(texto, /SNAT\/2025\/000054/);
  assert.match(texto, /Nota de Crédito/i);
  assert.match(texto, /Ejemplo resuelto de pago mixto/i);
  assert.match(texto, /facturayave\.com\/guia-\s*formalizacion(?:\.html)?/i);
  assert.doesNotMatch(texto, /\bv[56]\.\d+\.\d+\b/i, "el PDF no debe incluir versión del programa");
  assert.doesNotMatch(texto, /S[uú]per\s*Admin/i, "el PDF no debe incluir términos de Súper Admin");
});
