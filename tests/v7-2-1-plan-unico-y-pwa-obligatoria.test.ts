import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("v7.2.1 (1): Portada muestra un solo Plan Único ($5 meses 1-3 -> $10 desde mes 4) y FAQ #5 sin paréntesis", () => {
  const appJs = fs.readFileSync(path.resolve("public/app.js"), "utf8");
  const indexHtml = fs.readFileSync(path.resolve("public/index.html"), "utf8");
  const css = fs.readFileSync(path.resolve("public/estilos.css"), "utf8");

  const cards = appJs.match(/class="plan-card"/g) || [];
  assert.equal(cards.length, 1, "Debe existir una sola tarjeta .plan-card (Plan Único)");
  assert.doesNotMatch(appJs, /Arranque Empresarial|Operación Completa/);
  assert.doesNotMatch(appJs, /Plan Único FacturaYa/);
  assert.match(appJs, /<span class="plan-etiqueta">Promoción inicial<\/span>/);
  assert.match(appJs, /USD 5/);
  assert.match(appJs, /USD 10/);
  assert.match(css, /\.plan-etapas/);

  assert.doesNotMatch(appJs, /cajeros \(sin ver costos ni ganancias\)/);
  assert.doesNotMatch(indexHtml, /cajeros \(sin ver costos ni ganancias\)/);
  assert.match(appJs, /Puedes crear usuarios para cajeros y un usuario Contador de solo lectura/);
  assert.match(indexHtml, /Puedes crear usuarios para cajeros y un usuario Contador de solo lectura/);
});

test("v7.2.1 (2): Modal corporativo obligatorio de actualización sin botón X y comparación exacta de versión SW", () => {
  const pwaJs = fs.readFileSync(path.resolve("public/pwa.js"), "utf8");
  const swJs = fs.readFileSync(path.resolve("public/sw.js"), "utf8");
  const indexHtml = fs.readFileSync(path.resolve("public/index.html"), "utf8");
  const css = fs.readFileSync(path.resolve("public/estilos.css"), "utf8");

  assert.match(indexHtml, /<meta name="app-version" content="facturaya-shell-v722">/);
  assert.match(swJs, /const CACHE_NAME = "facturaya-shell-v722"/);
  assert.match(swJs, /type:\s*"SW_UPDATED"/);
  assert.match(swJs, /GET_VERSION/);

  assert.match(pwaJs, /meta\[name="app-version"\]/);
  assert.match(pwaJs, /consultarVersionSw/);
  assert.match(pwaJs, /versionSw === versionPagina/);
  assert.match(pwaJs, /pwa-update-backdrop/);
  assert.match(pwaJs, /pwa-update-card/);
  assert.match(pwaJs, /Actualizar versión/);
  const idxAviso = pwaJs.indexOf("function mostrarAvisoActualizacionPwa()");
  const finAviso = pwaJs.indexOf("const INTERVALO_REVISION_PWA_MS", idxAviso);
  const cuerpoAviso = pwaJs.slice(idxAviso, finAviso);
  assert.ok(idxAviso > 0 && finAviso > idxAviso);
  assert.doesNotMatch(cuerpoAviso, /pwa-upd-cerrar/, "El aviso obligatorio no debe incluir botón X para omitir");
  assert.doesNotMatch(cuerpoAviso, /barra-red/, "No debe reutilizar .barra-red (evita estiramiento con top:0)");

  assert.match(css, /\.pwa-update-backdrop\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?inset:\s*0;/);
  assert.match(css, /\.pwa-update-card\s*\{/);
  assert.match(css, /prefers-color-scheme:\s*dark[\s\S]*?\.pwa-update-card/);
});
