import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import app from "../src/index";
import { crearBaseDatosD1 } from "./d1";

test("v7.4.2 (1): /api/contacto/whatsapp soporta modo=exenet con lista blanca de temas sin filtrar número", async () => {
  const db = crearBaseDatosD1(":memory:");
  const env = {
    DB: db,
    MASTER_KEY: "llave-maestra-test-v742-exenet-wa-32chars!",
    SUPER_ADMIN_EMAIL: "super@facturayave.com",
    WHATSAPP_CONTACTO: "584121234567",
  };

  for (const [tema, esperado] of [
    ["diagnostico", "diagnóstico de infraestructura TI"],
    ["activar", "activar FacturaYa Venezuela"],
    ["info", "más información sobre sus servicios"],
    ["asesoria", "asesoría técnica para mi empresa"],
    ["soporte", "necesito asesoría técnica"],
    ["texto_malicioso_inject", "asesoría técnica para mi empresa"],
  ]) {
    const res = await app.fetch(
      new Request(`https://facturayave.com/api/contacto/whatsapp?modo=exenet&tema=${encodeURIComponent(tema)}`),
      env as unknown as Parameters<typeof app.fetch>[1]
    );
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("x-robots-tag"), "noindex, nofollow");
    const loc = res.headers.get("location") || "";
    assert.ok(loc.startsWith("https://wa.me/584121234567?text="), `URL inválida para tema=${tema}: ${loc}`);
    assert.ok(decodeURIComponent(loc).includes(esperado), `Mensaje inesperado para tema=${tema}`);
    assert.ok(!decodeURIComponent(loc).includes("texto_malicioso_inject"));
  }
});

test("v7.4.2 (2): Fuentes locales autoalojadas en FacturaYa (cero dependencias de Google Fonts en HTML y CSP)", () => {
  const htmlFiles = fs.readdirSync("public").filter((f) => f.endsWith(".html"));
  assert.ok(htmlFiles.length >= 5);
  for (const f of htmlFiles) {
    const html = fs.readFileSync(path.join("public", f), "utf8");
    assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/i, `${f} no debe depender de Google Fonts`);
    assert.match(html, /href="\/fonts\.css/, `${f} debe cargar /fonts.css local`);
  }

  const fontsCss = fs.readFileSync("public/fonts.css", "utf8");
  const woffRefs = [...fontsCss.matchAll(/url\('\/fonts\/([^']+\.woff2)'\)/g)].map((m) => m[1]);
  assert.ok(woffRefs.length >= 6, "public/fonts.css debe declarar al menos 6 variantes .woff2");
  for (const fn of new Set(woffRefs)) {
    assert.ok(fs.existsSync(path.join("public/fonts", fn)), `Falta fuente local public/fonts/${fn}`);
  }

  const headers = fs.readFileSync("public/_headers", "utf8");
  assert.doesNotMatch(headers, /fonts\.googleapis\.com|fonts\.gstatic\.com/i);
  assert.match(headers, /\/fonts\/\*/);
});

test("v7.4.2 (3): EXENET v1.6 sin número telefónico en cliente, con legales sin scripts, WebP, fuentes locales y botón copiar correo", (t) => {
  if (!fs.existsSync("exenetve-site/index.html")) {
    t.skip("exenetve-site no forma parte del repositorio FacturaYa");
    return;
  }

  const indexHtml = fs.readFileSync("exenetve-site/index.html", "utf8");
  const appJs = fs.readFileSync("exenetve-site/app.js", "utf8");
  const terminos = fs.readFileSync("exenetve-site/terminos.html", "utf8");
  const privacidad = fs.readFileSync("exenetve-site/privacidad.html", "utf8");
  const sitemap = fs.readFileSync("exenetve-site/sitemap.xml", "utf8");
  const headers = fs.readFileSync("exenetve-site/_headers", "utf8");
  const fontsCss = fs.readFileSync("exenetve-site/fonts.css", "utf8");

  // Cero teléfono y cero mailto en HTML estático / cero teléfono en JS
  assert.doesNotMatch(indexHtml, /wa\.me\/|58414|414[\s-]?226|mailto:/i);
  assert.doesNotMatch(appJs, /58414|414|226|5423|wa\.me\//);
  assert.match(appJs, /https:\/\/facturayave\.com\/api\/contacto\/whatsapp\?modo=exenet&tema=/);
  assert.match(indexHtml, /data-copy-mail="contacto"/);
  assert.match(indexHtml, /href="\.\/terminos"/);
  assert.match(indexHtml, /href="\.\/privacidad"/);

  // Legales sin scripts
  assert.doesNotMatch(terminos, /<script/i);
  assert.doesNotMatch(privacidad, /<script/i);
  assert.match(sitemap, /https:\/\/exenetve\.facturayave\.com\/terminos<\/loc>/);
  assert.match(sitemap, /https:\/\/exenetve\.facturayave\.com\/privacidad<\/loc>/);

  // 5 imágenes WebP más livianas que sus JPG y presentes en <picture>
  for (const base of ["hero-infra", "redes-pos", "ciberseguridad", "cctv-soporte", "facturaya-pos"]) {
    const jpgSize = fs.statSync(path.join("exenetve-site/img", `${base}.jpg`)).size;
    const webpSize = fs.statSync(path.join("exenetve-site/img", `${base}.webp`)).size;
    assert.ok(webpSize > 0 && webpSize < jpgSize, `${base}.webp debe ser más pequeño que .jpg`);
    assert.match(indexHtml, new RegExp(`srcset="\\./img/${base}\\.webp`));
  }

  // Fuentes locales y CSP limpia
  assert.doesNotMatch(indexHtml, /fonts\.googleapis\.com|fonts\.gstatic\.com/i);
  assert.doesNotMatch(terminos, /fonts\.googleapis\.com|fonts\.gstatic\.com/i);
  assert.doesNotMatch(privacidad, /fonts\.googleapis\.com|fonts\.gstatic\.com/i);
  assert.doesNotMatch(headers, /fonts\.googleapis\.com|fonts\.gstatic\.com/i);
  const woffRefs = [...fontsCss.matchAll(/url\('\.\/fonts\/([^']+\.woff2)'\)/g)].map((m) => m[1]);
  assert.ok(woffRefs.length >= 4);
  for (const fn of new Set(woffRefs)) {
    assert.ok(fs.existsSync(path.join("exenetve-site/fonts", fn)), `Falta fuente local exenetve-site/fonts/${fn}`);
  }
});
