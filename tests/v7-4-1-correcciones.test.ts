import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { crearBaseDatosD1 } from "./d1";
import app from "../src/index";
import { migrar, MIGRACIONES } from "../src/migraciones";
import { permitido } from "../src/permisos";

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
  const res = await app.fetch(
    new Request(`https://facturayave.com${ruta}`, {
      method: opts.method ?? "GET",
      headers,
      body,
    }),
    env as any
  );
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

test("v7.4.1 (1): compra_ref vincula exactamente por modo y tipo_documento (FACTURA vs NOTA_CREDITO)", async () => {
  const db = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY: "clave-maestra-v741-pruebas-32bytes!",
    SUPER_ADMIN_EMAIL: "super@v741.test",
  };
  await migrar(db);
  const hoy = new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10);
  const inst = await reqApi(env, "/api/instalar", {
    method: "POST",
    body: {
      nombre: "COMERCIAL V741 C.A.",
      rif: "J-50741001-1",
      direccion: "Caracas",
      telefono: "04140007410",
      email: "super@v741.test",
      clave: "ClaveSegura2026!V741",
      tipo_contribuyente: "ORDINARIO",
      medio_facturacion: "APP_SENIAT",
    },
  });
  const cookie = inst.cookie!;
  await reqApi(env, "/api/config", {
    method: "PUT",
    cookie,
    body: { tasa_bcv: "100", tasa_bcv_fecha: hoy, tasa_bcv_modo: "MANUAL", confirmar_tasa_distinta: true },
  });

  const prov = await reqApi(env, "/api/proveedores", { method: "POST", cookie, body: { nombre: "Dist Alpha", rif: "J-40111222-3" } });
  const prod = await reqApi(env, "/api/catalogo", { method: "POST", cookie, body: { tipo: "PRODUCTO", nombre: "Repuesto A", precio_usd: "10,00", alicuota_iva: 16, controla_stock: true } });
  const pid = prod.json?.id;

  const cFac = await reqApi(env, "/api/compras", {
    method: "POST",
    cookie,
    body: { proveedor_id: prov.json?.id, tipo_documento: "FACTURA", factura_numero: "F-100", fecha: hoy, lineas: [{ tipo: "PRODUCTO", producto_id: pid, cantidad: "10", costo_usd: "5,00", alicuota_iva: 16 }] },
  });
  assert.equal(cFac.status, 200, JSON.stringify(cFac.json));
  const facId = cFac.json?.id;

  const cNc = await reqApi(env, "/api/compras", {
    method: "POST",
    cookie,
    body: { proveedor_id: prov.json?.id, tipo_documento: "NOTA_CREDITO", compra_afectada_id: facId, factura_numero: "F-100", fecha: hoy, lineas: [{ tipo: "PRODUCTO", producto_id: pid, cantidad: "2", costo_usd: "5,00", alicuota_iva: 16 }] },
  });
  assert.equal(cNc.status, 200, JSON.stringify(cNc.json));
  const ncId = cNc.json?.id;
  assert.notEqual(facId, ncId);

  const movFac = await db.prepare(`SELECT compra_id, cantidad_milli FROM movimientos_stock WHERE producto_id = ? AND tipo = 'COMPRA'`).bind(pid).first<{ compra_id: number; cantidad_milli: number }>();
  const movNc = await db.prepare(`SELECT compra_id, cantidad_milli FROM movimientos_stock WHERE producto_id = ? AND tipo = 'AJUSTE'`).bind(pid).first<{ compra_id: number; cantidad_milli: number }>();
  assert.equal(movFac?.compra_id, facId, "COMPRA debe quedar enlazada a la factura");
  assert.equal(movNc?.compra_id, ncId, "AJUSTE de NC debe quedar enlazado a la nota de crédito, no a la factura");

  // Guarda atómica de NC en anulación concurrente con producto
  const cli = await reqApi(env, "/api/clientes", { method: "POST", cookie, body: { rif_cedula: "J-40222333-4", nombre_apellido: "Cliente NC", direccion: "Caracas" } });
  const facV = await reqApi(env, "/api/documentos", { method: "POST", cookie, body: { tipo: "FACTURA", cliente_id: cli.json?.id, lineas: [{ tipo: "PRODUCTO", catalogo_id: pid, cantidad: "4", precio_usd: "10,00", alicuota_iva: 16 }] } });
  const facVId = facV.json?.doc?.id ?? facV.json?.id;
  await reqApi(env, `/api/documentos/${facVId}/emitir`, { method: "POST", cookie, body: {} });
  const ncV = await reqApi(env, `/api/documentos/${facVId}/devolver`, { method: "POST", cookie, body: { motivo: "Devolución", usar_tasa_factura: true, lineas: [{ orden: 1, cantidad: "2" }] } });
  const ncVId = ncV.json?.doc?.id ?? ncV.json?.id;

  const [a1, a2] = await Promise.all([
    reqApi(env, `/api/documentos/${ncVId}/anular`, { method: "POST", cookie, body: { motivo: "Error 1" } }),
    reqApi(env, `/api/documentos/${ncVId}/anular`, { method: "POST", cookie, body: { motivo: "Error 2" } }),
  ]);
  assert.deepEqual([a1.status, a2.status].sort((x, y) => x - y), [200, 409]);

  const movsAnul = await db.prepare(`SELECT COUNT(*) AS n FROM movimientos_stock WHERE documento_id = ? AND tipo = 'VENTA'`).bind(ncVId).first<{ n: number }>();
  assert.equal(movsAnul?.n, 1, "Debe existir exactamente un movimiento de reversión de inventario");
});

test("v7.4.1 (2): migración 0034 detecta duplicados históricos con diagnóstico claro sin borrar datos", async () => {
  const db = crearBaseDatosD1(":memory:");
  await migrar(db);
  // Simular base previa a 0034 con duplicado histórico en documento_renglones
  await db.prepare(`DELETE FROM _migraciones WHERE id = '0034_indices_renglones_y_compras_modo'`).run();
  await db.prepare(`DROP INDEX IF EXISTS idx_doc_renglon_orden`).run();
  await db.prepare(`INSERT INTO clientes (rif_cedula, nombre_apellido, direccion, creado_en) VALUES ('V-11111111', 'Demo', 'CCS', '2026-12-01')`).run();
  await db.prepare(`INSERT INTO documentos (modo, tipo, estado, cliente_id, cliente_rif, cliente_nombre, tasa_e8, subtotal_usd, iva_usd, total_usd, subtotal_bs, iva_bs, total_bs, fecha_emision, creado_en, creado_por) VALUES ('PRACTICA', 'FACTURA', 'BORRADOR', 1, 'V-11111111', 'Demo', 100000000, 100, 0, 100, 10000, 0, 10000, '2026-12-01', '2026-12-01', 1)`).run();
  await db.prepare(`INSERT INTO documento_renglones (documento_id, orden, tipo, descripcion, cantidad_milli, precio_usd, alicuota_cent, monto_usd, monto_bs) VALUES (1, 1, 'SERVICIO', 'A', 1000, 50, 0, 50, 5000)`).run();
  await db.prepare(`INSERT INTO documento_renglones (documento_id, orden, tipo, descripcion, cantidad_milli, precio_usd, alicuota_cent, monto_usd, monto_bs) VALUES (1, 1, 'SERVICIO', 'B', 1000, 50, 0, 50, 5000)`).run();

  const m0034 = MIGRACIONES.find((m) => m.id === "0034_indices_renglones_y_compras_modo");
  assert.ok(m0034?.antes, "La migración 0034 debe incluir verificación previa antes()");
  await assert.rejects(() => m0034!.antes!(db), /renglones duplicados históricos.*no se eliminó ningún dato/i);

  const conteo = await db.prepare(`SELECT COUNT(*) AS n FROM documento_renglones WHERE documento_id = 1`).first<{ n: number }>();
  assert.equal(conteo?.n, 2, "La verificación previa jamás debe borrar registros fiscales");
});

test("v7.4.1 (3 y 4): guarda verificaciones en anulación NC y rol CONTADOR estrictamente solo lectura", () => {
  const env = {};
  assert.equal(permitido("CONTADOR", "GET", "/api/informes/ventas", "c@x.com", env), true);
  assert.equal(permitido("CONTADOR", "GET", "/api/informes/compras", "c@x.com", env), true);
  assert.equal(permitido("CONTADOR", "GET", "/api/compras/1/retenciones", "c@x.com", env), true);
  assert.equal(permitido("CONTADOR", "GET", "/api/compras/retenciones/1/imprenta-pdf", "c@x.com", env), true);
  assert.equal(permitido("CONTADOR", "POST", "/api/compras/1/retenciones", "c@x.com", env), false);
  assert.equal(permitido("CONTADOR", "POST", "/api/compras/retenciones/1/imprenta-reintentar", "c@x.com", env), false);
  assert.equal(permitido("CONTADOR", "POST", "/api/informes/enviar-cierre", "c@x.com", env), false);
  assert.equal(permitido("ADMIN", "POST", "/api/compras/1/retenciones", "a@x.com", env), true);
  assert.equal(permitido("ADMIN", "POST", "/api/compras/retenciones/1/imprenta-reintentar", "a@x.com", env), true);
  assert.equal(permitido("ADMIN", "POST", "/api/informes/enviar-cierre", "a@x.com", env), true);

  const comprasJs = fs.readFileSync(path.resolve("public/compras.js"), "utf8");
  assert.match(comprasJs, /const puedeEmitirRet = !anulada && C\.tasa_e8 != null && !esFormal && puede\("admin"\);/);
  const informesJs = fs.readFileSync(path.resolve("public/informes.js"), "utf8");
  assert.match(informesJs, /\$\{puede\("admin"\) \? `<section class="tarjeta" id="cierre-correo-card">/);
  const docsTs = fs.readFileSync(path.resolve("src/rutas/documentos.ts"), "utf8");
  assert.match(docsTs, /INSERT INTO verificaciones \(ok\) SELECT 0 WHERE NOT EXISTS \(SELECT 1 FROM documentos WHERE id = \? AND estado = 'EMITIDO'\)/);
});
