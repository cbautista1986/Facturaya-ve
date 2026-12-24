import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("v7.1.3 PWA: actualización rápida en PC y móvil sin recargar formularios abiertos", () => {
  const swJs = fs.readFileSync("public/sw.js", "utf8");
  assert.match(swJs, /cache:\s*"no-cache"/, "sw.js debe revalidar HTML/JS/CSS sin quedarse pegado en caché de disco");
  assert.match(swJs, /\/api\//, "sw.js jamás debe cachear /api/*");
  assert.match(swJs, /skipWaiting\(\)/);
  assert.match(swJs, /clients\.claim\(\)/);

  const pwaJs = fs.readFileSync("public/pwa.js", "utf8");
  assert.match(pwaJs, /updateViaCache:\s*"none"/, "Debe registrar /sw.js con updateViaCache: 'none'");
  assert.match(pwaJs, /addEventListener\("controllerchange"/, "Debe escuchar controllerchange para avisar nueva versión");
  assert.match(pwaJs, /visibilitychange/, "Debe revisar actualizaciones al volver a primer plano");
  assert.match(pwaJs, /facturaya:app-resume/, "Debe disparar facturaya:app-resume al volver a la app");
  assert.match(pwaJs, /pwa-update-banner/, "Debe mostrar aviso no intrusivo sin recargar a la fuerza");

  const appJs = fs.readFileSync("public/app.js", "utf8");
  assert.match(appJs, /addEventListener\("facturaya:app-resume"/, "app.js debe refrescar estado/tasa BCV al volver al Inicio");
  assert.match(appJs, /hashPath !== "inicio"/, "Solo debe refrescar en Inicio para nunca interrumpir formularios abiertos");
});
