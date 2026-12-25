import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { CAMPO_PRIVADO, sinCostos, veCostos } from "../src/permisos";

test("v7.1.4 (1): CAMPO_PRIVADO y sinCostos() eliminan total_costo_usd y total_ganancia_usd", () => {
  assert.equal(CAMPO_PRIVADO.test("total_costo_usd"), true);
  assert.equal(CAMPO_PRIVADO.test("total_ganancia_usd"), true);
  assert.equal(CAMPO_PRIVADO.test("costo_usd"), true);
  assert.equal(CAMPO_PRIVADO.test("ganancia_usd"), true);
  assert.equal(CAMPO_PRIVADO.test("total_usd"), false);
  const limpio = sinCostos({
    ok: true,
    total_usd: 15000,
    total_costo_usd: 9000,
    total_ganancia_usd: 6000,
    filas: [{ descripcion: "Prod", precio_usd: 1500, total_costo_usd: 900, total_ganancia_usd: 600 }],
  }) as Record<string, any>;
  assert.equal(limpio.total_usd, 15000);
  assert.equal("total_costo_usd" in limpio, false);
  assert.equal("total_ganancia_usd" in limpio, false);
  assert.equal("total_costo_usd" in limpio.filas[0], false);
  assert.equal("total_ganancia_usd" in limpio.filas[0], false);
});

test("v7.1.4 (2): SUPERVISOR y CAJERO no ven costos de compra en /api/informes/comercial/precios", () => {
  const env = { SUPER_ADMIN_EMAIL: "admin@test.ve" };
  assert.equal(veCostos("SUPERVISOR", "sup@test.ve", env), false);
  assert.equal(veCostos("CAJERO", "caj@test.ve", env), false);
  assert.equal(veCostos("BODEGA", "bod@test.ve", env), true);
  assert.equal(veCostos("CONTADOR", "cont@test.ve", env), true);
  assert.equal(veCostos("ADMIN", "due@test.ve", env), true);
  assert.equal(veCostos("SUPER_ADMIN", "admin@test.ve", env), true);

  const src = fs.readFileSync(path.resolve("src/rutas/informes-comerciales.ts"), "utf8");
  assert.match(src, /import\s+\{[^}]*veCostos[^}]*\}\s+from\s+"\.\.\/permisos"/);
  assert.match(src, /if\s*\(\s*veCostos\(/);
  assert.doesNotMatch(src, /tiene\([^)]*"inventario"[^)]*\)\s*\|\|\s*tiene\([^)]*"informes_contador"/);
});

test("v7.1.4 (3): Script E2E Python actualizado con rutas reales, 409 en sobredevolución y activación de clave", () => {
  const e2e = fs.readFileSync(path.resolve("scripts/prueba_e2e_workerd_facturaya.py"), "utf8");
  assert.doesNotMatch(e2e, /\/api\/informes\/libro-ventas/);
  assert.doesNotMatch(e2e, /\/enviar-pdf"/);
  assert.match(e2e, /\/api\/informes\/ventas/);
  assert.match(e2e, /\/marcar-pdf-enviado/);
  assert.match(e2e, /Sobredevolución rechazada -> 409/);
  assert.match(e2e, /ses\.json\("GET", "\/api\/estado"\)/);
  assert.match(e2e, /Supervisor NO recibe costos de compra/);
});

test("v7.1.4 (4): Portabilidad Windows en los 3 tests de CI", () => {
  const t59 = fs.readFileSync(path.resolve("tests/v5-9-optimizacion-y-proteccion.test.ts"), "utf8");
  assert.match(t59, /process\.execPath/);
  assert.doesNotMatch(t59, /tsc\.cmd/);
  const t615 = fs.readFileSync(path.resolve("tests/v6-0-15-tasa-manual-y-e2e.test.ts"), "utf8");
  assert.match(t615, /\["python3",\s*"python",\s*"py"\]/);
  const t70 = fs.readFileSync(path.resolve("tests/v7-0-mejoras.test.ts"), "utf8");
  assert.match(t70, /\["python3",\s*"python",\s*"py"\]/);
});

test("v7.1.4 (5): Pulido móvil/accesibilidad de EXENET cuando exenetve-site está presente", (t) => {
  const cssPath = path.resolve("exenetve-site/styles.css");
  if (!fs.existsSync(cssPath)) {
    t.skip("exenetve-site no forma parte del repositorio FacturaYa");
    return;
  }
  const css = fs.readFileSync(cssPath, "utf8");
  const appJs = fs.readFileSync(path.resolve("exenetve-site/app.js"), "utf8");
  assert.match(css, /scroll-margin-top:\s*88px/);
  assert.match(css, /padding:\s*36px\s+0\s+92px/);
  assert.match(css, /\.menu-toggle[\s\S]*?width:\s*44px;[\s\S]*?height:\s*44px;/);
  assert.match(appJs, /Cerrar menú/);
});
