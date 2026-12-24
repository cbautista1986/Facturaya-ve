import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("v7.1.0 (1): public/app.js está completamente limpio de código preview y referencias a ZIP", () => {
  const appJs = fs.readFileSync(path.resolve("public/app.js"), "utf8");
  for (const prohibido of [
    "TARJETA_GITHUB_ZIP",
    "esEntornoPreview",
    "data-dl-cf",
    "facturaya-ve-github.zip",
    "exenetve-pages.zip",
    "/descargar-cf/",
  ]) {
    assert.equal(appJs.includes(prohibido), false, `public/app.js no debe contener '${prohibido}'`);
  }
});

test("v7.1.0 (2): los 4 archivos más grandes fueron modularizados con importaciones/re-exportaciones activas", () => {
  const pares: Array<[string, string, string, number]> = [
    ["src/rutas/sistema.ts", "src/rutas/sistema-imprenta.ts", "./sistema-imprenta", 1400],
    ["src/rutas/inquilinos.ts", "src/rutas/inquilinos-infra.ts", "./inquilinos-infra", 1800],
    ["src/rutas/documentos.ts", "src/rutas/documentos-notas.ts", "./documentos-notas", 1750],
    ["public/inquilinos.js", "public/inquilinos-ops.js", "./inquilinos-ops.js?v=20261224v712", 2300],
  ];

  for (const [origen, nuevo, ref, maxLineas] of pares) {
    assert.equal(fs.existsSync(path.resolve(nuevo)), true, `Debe existir ${nuevo}`);
    const srcOrigen = fs.readFileSync(path.resolve(origen), "utf8");
    const lineas = srcOrigen.split("\n").length;
    assert.ok(srcOrigen.includes(ref), `${origen} debe importar o re-exportar ${ref}`);
    assert.ok(lineas < maxLineas, `${origen} debe mantenerse compacto (<${maxLineas} líneas), actual: ${lineas}`);
  }
});

test("v7.1.0 (3): Manual PDF existe, no está truncado y versión 7.1.0 está sincronizada", () => {
  const pdfPath = path.resolve("public/Manual-FacturaYa-VE.pdf");
  assert.equal(fs.existsSync(pdfPath), true);
  const stat = fs.statSync(pdfPath);
  assert.ok(stat.size > 500_000, `Manual PDF demasiado pequeño: ${stat.size}`);
  const header = fs.readFileSync(pdfPath).subarray(0, 5).toString("latin1");
  assert.equal(header, "%PDF-");

  const pkg = JSON.parse(fs.readFileSync(path.resolve("package.json"), "utf8"));
  const lock = JSON.parse(fs.readFileSync(path.resolve("package-lock.json"), "utf8"));
  assert.equal(pkg.version, "7.1.2");
  assert.equal(lock.version, "7.1.2");
  assert.equal(lock.packages?.[""]?.version, "7.1.2");

  const changelog = fs.readFileSync(path.resolve("CHANGELOG.md"), "utf8");
  assert.match(changelog, /v7\.1\.2/);
  const readme = fs.readFileSync(path.resolve("README.md"), "utf8");
  assert.match(readme, /v7\.1\.2/);
});
