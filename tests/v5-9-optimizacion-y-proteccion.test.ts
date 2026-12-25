import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { crearBaseDatosD1 } from "./d1";
import app from "../src/index";
import { migrar, MIGRACIONES } from "../src/migraciones";
import { diagnosticarInquilino } from "../src/salud-bd";
import { construirPayloadFacturaCg, construirPayloadNdCg } from "../src/imprenta-cg-payloads";
import { construirDocumentoElectronicoTfhka, montoEnLetrasEntero } from "../src/imprenta-tfhka-payloads";

const ROOT = process.cwd();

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

test("v5.9 (1): Imágenes de portada y marca optimizadas sin romper formatos ni referencias", () => {
  const homeImgs = [
    "public/img/home-hero.jpg",
    "public/img/home-libros.jpg",
    "public/img/home-nube.jpg",
    "public/img/home-pos.jpg",
  ];
  let totalHome = 0;
  for (const rel of homeImgs) {
    const abs = path.join(ROOT, rel);
    assert.equal(fs.existsSync(abs), true, `Falta imagen ${rel}`);
    const buf = fs.readFileSync(abs);
    // Cabecera JPEG válida (FF D8 FF)
    assert.equal(buf[0], 0xff, `${rel} debe tener firma JPEG`);
    assert.equal(buf[1], 0xd8, `${rel} debe tener firma JPEG`);
    assert.equal(buf[2], 0xff, `${rel} debe tener firma JPEG`);
    assert.ok(buf.byteLength <= 220 * 1024, `${rel} supera presupuesto de 220KB (${buf.byteLength}B)`);
    totalHome += buf.byteLength;
  }
  assert.ok(totalHome <= 600 * 1024, `Peso total de imágenes Home debe ser <= 600KB (actual: ${totalHome}B)`);

  for (const rel of ["public/logo-oficial.png", "public/og-facturaya.png", "public/pwa-512x512.png", "public/pwa-maskable-512x512.png"]) {
    const buf = fs.readFileSync(path.join(ROOT, rel));
    // Cabecera PNG válida (89 50 4E 47)
    assert.equal(buf[0], 0x89, `${rel} debe ser PNG válido`);
    assert.equal(buf[1], 0x50, `${rel} debe ser PNG válido`);
    assert.equal(buf[2], 0x4e, `${rel} debe ser PNG válido`);
    assert.equal(buf[3], 0x47, `${rel} debe ser PNG válido`);
    assert.ok(buf.byteLength <= 300 * 1024, `${rel} supera presupuesto de 300KB (${buf.byteLength}B)`);
  }
});

test("v5.9 (2): Modularización limpia (app.js, inquilinos.js, imprenta-cg-payloads, imprenta-tfhka-payloads) y grafo ES Modules íntegro", () => {
  assert.equal(typeof construirPayloadFacturaCg, "function");
  assert.equal(typeof construirPayloadNdCg, "function");
  assert.equal(typeof construirDocumentoElectronicoTfhka, "function");
  assert.match(montoEnLetrasEntero(12500, "VES"), /CIENTO VEINTICINCO/i);

  // public/app.js reducido tras extraer public/inquilinos.js
  const appLines = fs.readFileSync(path.join(ROOT, "public/app.js"), "utf8").split("\n").length;
  assert.ok(appLines < 1600, `public/app.js debe mantenerse compacto (<1600 líneas), actual: ${appLines}`);
  assert.equal(fs.existsSync(path.join(ROOT, "public/inquilinos.js")), true);

  // Verificar que cada import relativo en public/*.js apunta a un archivo existente y cada símbolo importado está exportado
  const pubDir = path.join(ROOT, "public");
  const jsFiles = fs.readdirSync(pubDir).filter((f) => f.endsWith(".js"));
  assert.ok(jsFiles.length >= 20, "Debe haber al menos 20 módulos JS en public/");
  const exportsMap = new Map<string, Set<string>>();
  for (const file of jsFiles) {
    const src = fs.readFileSync(path.join(pubDir, file), "utf8");
    const exps = new Set<string>();
    for (const em of src.matchAll(/export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g)) exps.add(em[1]);
    for (const em of src.matchAll(/export\s*\{([^}]+)\}/g)) {
      for (const part of em[1].split(",")) {
        const p = part.trim().split(/\s+as\s+/);
        if (p[p.length - 1]) exps.add(p[p.length - 1].trim());
      }
    }
    exportsMap.set(file, exps);
  }
  const importRe = /import\s*(?:\{([^}]+)\}\s*from\s*)?["'](\.\/[^"'?]+)(?:\?[^"']*)?["']/g;
  for (const file of jsFiles) {
    const src = fs.readFileSync(path.join(pubDir, file), "utf8");
    let m: RegExpExecArray | null;
    while ((m = importRe.exec(src)) !== null) {
      const target = path.resolve(pubDir, m[2]);
      assert.equal(fs.existsSync(target), true, `Import roto en public/${file}: ${m[2]}`);
      if (m[1]) {
        const targetExps = exportsMap.get(path.basename(target)) ?? new Set<string>();
        for (const part of m[1].split(",")) {
          const sym = part.trim().split(/\s+as\s+/)[0].trim();
          if (sym) assert.equal(targetExps.has(sym), true, `Símbolo "${sym}" importado en public/${file} no existe en ${m[2]}`);
        }
      }
    }
  }

  // Verificar con TypeScript (--allowJs --checkJs) que ningún módulo en public/*.js tenga identificadores sin importar (TS2304/TS2552)
  const modFiles = jsFiles.filter((f) => f !== "sw.js").map((f) => path.join(pubDir, f));
  const tscScript = path.join(ROOT, "node_modules", "typescript", "bin", "tsc");
  const baseArgs = ["--noEmit", "--allowJs", "--checkJs", "--target", "ES2022", "--module", "ES2022", "--lib", "ES2022,DOM,DOM.Iterable", ...modFiles];
  let tscRes = spawnSync(process.execPath, [tscScript, ...baseArgs], { encoding: "utf8" });
  let tscOut = `${tscRes.stdout ?? ""}\n${tscRes.stderr ?? ""}`;
  if (/TS5112/.test(tscOut)) {
    tscRes = spawnSync(process.execPath, [tscScript, "--ignoreConfig", ...baseArgs], { encoding: "utf8" });
    tscOut = `${tscRes.stdout ?? ""}\n${tscRes.stderr ?? ""}`;
  }
  assert.equal(tscRes.error, undefined, `No se pudo ejecutar tsc: ${tscRes.error?.message}`);
  assert.doesNotMatch(tscOut, /TS5112|TS5023/, `Error de invocación tsc: ${tscOut.slice(0, 300)}`);
  const undefErrors = tscOut
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /error TS(2304|2552):/.test(l));
  assert.deepEqual(undefErrors, [], `Identificadores sin definir en public/*.js: ${undefErrors.join(" | ")}`);

  // Verificar que index.html referencia app.js y estilos.css con etiquetas válidas y parámetro de versión
  const html = fs.readFileSync(path.join(pubDir, "index.html"), "utf8");
  assert.match(html, /src="\/app\.js\?v=[0-9a-zA-Z._-]+"/);
  assert.match(html, /href="\/estilos\.css\?v=[0-9a-zA-Z._-]+"/);
});

test("v5.9 (3): Cero aritmética de punto flotante en montos monetarios en todo src/ (incluido demo.ts)", () => {
  const srcDir = path.join(ROOT, "src");
  const tsFiles: string[] = [];
  const walk = (d: string) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.name.endsWith(".ts")) tsFiles.push(p);
    }
  };
  walk(srcDir);

  const floatMoneyRe = /(monto|precio|subtotal|iva|igtf|total|base|retenido|sustraendo)[^=\n]*\*\s*0\.\d/i;
  const hallazgos: string[] = [];
  for (const f of tsFiles) {
    const lines = fs.readFileSync(f, "utf8").split("\n");
    lines.forEach((ln, idx) => {
      if (floatMoneyRe.test(ln)) hallazgos.push(`${path.relative(ROOT, f)}:${idx + 1}: ${ln.trim()}`);
    });
  }
  assert.deepEqual(hallazgos, [], `Se encontró aritmética flotante en montos: ${hallazgos.join("; ")}`);
});

test("v5.9 (Protección de datos en actualizaciones): migrar() repetido y rollback ante error jamás borran ni alteran facturas, NC, clientes, compras ni retenciones", async () => {
  const db = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY: "clave-maestra-proteccion-datos-v59-32b!!",
    SUPER_ADMIN_EMAIL: "super@proteccion.test",
  };

  // 1) Instalar negocio SPE en Modo REAL y crear datos críticos completos
  const inst = await reqApi(env, "/api/instalar", {
    method: "POST",
    body: {
      nombre: "Comercial Segura V59 C.A.",
      rif: "J-40112233-4",
      direccion: "Caracas",
      telefono: "04141112233",
      email: "super@proteccion.test",
      clave: "ClaveSegura2026!V59",
      tipo_contribuyente: "ESPECIAL",
      medio_facturacion: "APP_SENIAT",
    },
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.json));
  const cookie = inst.cookie!;
  const hoy = new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10);

  const tasaRes = await reqApi(env, "/api/config", {
    method: "PUT",
    cookie,
    body: { tasa_bcv: "50", tasa_bcv_fecha: hoy, tasa_bcv_modo: "MANUAL" },
  });
  assert.equal(tasaRes.status, 200, JSON.stringify(tasaRes.json));
  const realRes = await reqApi(env, "/api/sistema/salir-en-vivo", {
    method: "POST",
    cookie,
    body: { primer_factura: 1, primer_control: 1, primer_presupuesto: 1, confirmo: true },
  });
  assert.ok(realRes.status === 200 || realRes.status === 409, JSON.stringify(realRes.json));

  const cli = await reqApi(env, "/api/clientes", {
    method: "POST",
    cookie,
    body: { rif_cedula: "J-30555666-7", nombre_apellido: "Cliente Protegido C.A.", direccion: "Caracas, Venezuela" },
  });
  assert.equal(cli.status, 200, JSON.stringify(cli.json));

  const fac = await reqApi(env, "/api/documentos", {
    method: "POST",
    cookie,
    body: {
      tipo: "FACTURA",
      cliente_id: cli.json!.id,
      condicion: "CONTADO",
      lineas: [{ tipo: "SERVICIO", descripcion: "Licencia Anual", cantidad: "2", precio_usd: "100", alicuota_iva: 16 }],
    },
  });
  assert.equal(fac.status, 200, JSON.stringify(fac.json));
  const em = await reqApi(env, `/api/documentos/${fac.json!.id}/emitir`, { method: "POST", cookie, body: {} });
  assert.equal(em.status, 200, JSON.stringify(em.json));

  const nc = await reqApi(env, `/api/documentos/${fac.json!.id}/devolver`, {
    method: "POST",
    cookie,
    body: { motivo: "Ajuste parcial de prueba", lineas: [{ orden: 1, cantidad: "1" }] },
  });
  assert.equal(nc.status, 200, JSON.stringify(nc.json));

  const prov = await reqApi(env, "/api/proveedores", {
    method: "POST",
    cookie,
    body: { rif: "J-30999888-1", nombre: "Proveedor Seguro C.A." },
  });
  assert.equal(prov.status, 200, JSON.stringify(prov.json));

  const comp = await reqApi(env, "/api/compras", {
    method: "POST",
    cookie,
    body: {
      proveedor_id: prov.json!.id,
      factura_numero: "F-0001",
      control_numero: "00-00001",
      fecha: hoy,
      lineas: [{ descripcion: "Insumo Operativo", cantidad: "1", costo_usd: "200", alicuota_iva: 16, afecta_stock: false }],
    },
  });
  assert.equal(comp.status, 200, JSON.stringify(comp.json));

  const ret = await reqApi(env, `/api/compras/${comp.json!.id}/retenciones`, {
    method: "POST",
    cookie,
    body: { tipo_impuesto: "IVA", porcentaje: 75, fecha_retencion: hoy },
  });
  assert.equal(ret.status, 200, JSON.stringify(ret.json));

  // Instantánea exacta de conteos y sumas antes de simular actualizaciones
  const tomarHuella = async () => ({
    clientes: (await db.prepare(`SELECT COUNT(*) AS n FROM clientes`).first<{ n: number }>())?.n,
    documentos: (await db.prepare(`SELECT COUNT(*) AS n, SUM(total_bs) AS sum_bs FROM documentos WHERE modo = 'REAL'`).first<{ n: number; sum_bs: number }>()),
    compras: (await db.prepare(`SELECT COUNT(*) AS n, SUM(total_bs) AS sum_bs FROM compras WHERE modo = 'REAL'`).first<{ n: number; sum_bs: number }>()),
    retenciones: (await db.prepare(`SELECT COUNT(*) AS n, SUM(monto_retenido_bs) AS sum_bs FROM retenciones_compras WHERE modo = 'REAL'`).first<{ n: number; sum_bs: number }>()),
    migraciones: (await db.prepare(`SELECT COUNT(*) AS n FROM _migraciones`).first<{ n: number }>())?.n,
  });
  const antes = await tomarHuella();
  assert.equal(antes.clientes, 1);
  assert.equal(antes.documentos?.n, 2); // 1 Factura + 1 NC
  assert.equal(antes.compras?.n, 1);
  assert.equal(antes.retenciones?.n, 1);
  assert.equal(antes.migraciones, MIGRACIONES.length);

  // 2) Re-ejecutar migrar(db) múltiples veces (simula despliegues sucesivos / cold starts)
  await migrar(db);
  await migrar(db);
  const despuesMigrar = await tomarHuella();
  assert.deepEqual(despuesMigrar, antes, "Re-ejecutar migraciones jamás debe alterar datos existentes");

  // 3) Simular un error a mitad de un batch de actualización -> SQLite hace rollback atómico completo
  await assert.rejects(() =>
    db.batch([
      db.prepare(`CREATE TABLE IF NOT EXISTS _tmp_prueba_v59 (id INTEGER PRIMARY KEY)`),
      db.prepare(`ALTER TABLE tabla_inexistente_simulada ADD COLUMN x TEXT`),
    ])
  );
  const tmpExiste = await db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_tmp_prueba_v59'`).first();
  assert.equal(tmpExiste, null, "El batch fallido debe revertirse por completo sin dejar cambios parciales");
  assert.deepEqual(await tomarHuella(), antes, "Un fallo en actualización jamás debe tocar facturas, notas, compras ni retenciones");

  // 4) Triggers de inmutabilidad bloquean borrado accidental en Modo REAL
  await assert.rejects(() => db.prepare(`DELETE FROM documentos WHERE id = ?`).bind(fac.json!.id).run(), /no se borra|no se puede borrar|solo se puede anular/i);
  await assert.rejects(() => db.prepare(`DELETE FROM compras WHERE id = ?`).bind(comp.json!.id).run(), /no se borra|no se puede borrar/i);
  await assert.rejects(() => db.prepare(`DELETE FROM retenciones_compras WHERE id = ?`).bind(ret.json!.retencion.id).run(), /no se puede borrar/i);

  // 5) Diagnóstico de salud confirma 100% de integridad y todos los triggers presentes
  const diag = await diagnosticarInquilino(db, env, { codigo: "principal", nombre_negocio: "Comercial Segura V59 C.A." });
  assert.equal(diag.sano, true, JSON.stringify(diag.problemas));
  assert.equal(diag.triggers_ok, true, JSON.stringify(diag.triggers_faltantes));
  assert.equal(diag.descuadres_centavos, 0);
});
