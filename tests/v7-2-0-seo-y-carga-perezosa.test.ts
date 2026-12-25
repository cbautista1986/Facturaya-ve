import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("v7.2.0 (1): Portada visible incluye Planes ($5/$10 IVA incluido) y las 5 FAQ exactas del JSON-LD", () => {
  const indexHtml = fs.readFileSync(path.resolve("public/index.html"), "utf8");
  const appJs = fs.readFileSync(path.resolve("public/app.js"), "utf8");
  const css = fs.readFileSync(path.resolve("public/estilos.css"), "utf8");

  assert.match(appJs, /id="planes"/);
  assert.match(appJs, /USD 5/);
  assert.match(appJs, /USD 10/);
  assert.match(appJs, /IVA incluido/);
  assert.match(appJs, /id="preguntas"/);
  assert.match(appJs, /data-scroll="planes"/);
  assert.match(appJs, /data-scroll="preguntas"/);
  assert.match(css, /\.planes-grid/);
  assert.match(css, /\.faq-item/);

  // Extraer las 5 preguntas de FAQPage JSON-LD y confirmar que todas son visibles en la portada
  const preguntasLd = [...indexHtml.matchAll(/"@type":\s*"Question",\s*"name":\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.equal(preguntasLd.length, 5, "Deben existir exactamente 5 preguntas en FAQPage JSON-LD");
  for (const q of preguntasLd) {
    assert.ok(appJs.includes(`<summary>${q}</summary>`), `Falta pregunta visible en portada: ${q}`);
  }
});

test("v7.2.0 (2): public/app.js carga módulos autenticados bajo demanda (import dinámico)", () => {
  const appJs = fs.readFileSync(path.resolve("public/app.js"), "utf8");
  const modulosLazy = [
    "restaurar.js",
    "medio.js",
    "clientes.js",
    "catalogo.js",
    "factura.js",
    "guias.js",
    "contingencia.js",
    "pagos.js",
    "compras.js",
    "informes.js",
    "qr.js",
    "correos.js",
    "inquilinos.js",
  ];
  for (const mod of modulosLazy) {
    const estatico = new RegExp(`^import\\s+[^;]*from\\s+"\\.\\/${mod.replace(".", "\\.")}`, "m");
    assert.doesNotMatch(appJs, estatico, `El módulo interno ${mod} no debe importarse estáticamente en el arranque`);
    const dinamico = new RegExp(`import\\("\\.\\/${mod.replace(".", "\\.")}\\?v=20261225v720"\\)`);
    assert.match(appJs, dinamico, `Falta import() dinámico versionado para ${mod}`);
  }
  assert.doesNotMatch(appJs, /vistaPanelCorreosPlataforma/, "Import sin uso debe permanecer eliminado");
});

test("v7.2.0 (3): wrangler.toml desactiva traces por defecto para proteger el presupuesto", () => {
  const wrangler = fs.readFileSync(path.resolve("wrangler.toml"), "utf8");
  assert.match(wrangler, /\[observability\.traces\][\s\S]*?enabled\s*=\s*false/);
  assert.match(wrangler, /head_sampling_rate\s*=\s*0\.05/);
  assert.match(wrangler, /MODO_PLAN_FREE\s*=\s*"1"/);
});
