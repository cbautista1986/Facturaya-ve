import test from "node:test";
import assert from "node:assert/strict";
import app from "../src/index";
import { crearBaseDatosD1 } from "./d1";
import { migrar } from "../src/migraciones";
import { asegurarTablasMultiTenant, registrarCorreoDirectorio } from "../src/inquilinos";
import { asegurarTablaLimitesRed } from "../src/seguridad-red";
import { hashClave } from "../src/seguridad";
import { fechaCaracas } from "../src/comun";
import { aTasaE8 } from "../public/dinero.js";
import { construirModelo } from "../public/informe-tabla.js";
import { createRequire } from "node:module";
import { construirPdfComprobanteRetencion } from "../public/pdf.js";
const PDFLib = createRequire(import.meta.url)("../public/vendor/pdf-lib.min.js");
import {
  calcularProrrataIva,
  aplicarProrrataCreditoBs,
  etiquetaExencionImprenta,
  evaluarAnulacionRetencionCompra,
  generarTxtRetencionIvaSeniat,
  generarXmlRetencionIslrSeniat,
} from "../src/reglas-fiscales";
import { construirPayloadFacturaCg, construirPayloadNdCg, type PayloadImprentaDocumento } from "../src/imprenta-cg";
import { construirDocumentoElectronicoTfhka } from "../src/imprenta-tfhka";
import { diagnosticarInquilino } from "../src/salud-bd";

const MASTER_KEY = "ClaveMaestraTestFiscalV580!!";
const SUPER_EMAIL = "super@v58.test";
const PASS = "ClaveSegura2026!";

async function reqApi(
  env: Record<string, unknown>,
  path: string,
  opts: { method?: string; cookie?: string; body?: unknown; raw?: boolean } = {}
) {
  const headers: Record<string, string> = {};
  if (opts.cookie) headers["Cookie"] = opts.cookie;
  let bodyStr: string | undefined;
  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    bodyStr = JSON.stringify(opts.body);
  }
  const res = await app.fetch(
    new Request(`https://facturayave.com${path}`, {
      method: opts.method || "GET",
      headers,
      body: bodyStr,
    }),
    env as never
  );
  if (opts.raw) {
    return { status: res.status, text: await res.text(), json: null as Record<string, any> | null, headers: res.headers };
  }
  const json = (await res.json().catch(() => null)) as Record<string, any> | null;
  return { status: res.status, text: "", json, headers: res.headers };
}

async function loginComo(env: Record<string, unknown>, email: string): Promise<string> {
  const r = await reqApi(env, "/api/login", { method: "POST", body: { email, clave: PASS } });
  assert.equal(r.status, 200, `Login falló: ${JSON.stringify(r.json)}`);
  const setCookies = r.headers.getSetCookie?.() || [r.headers.get("set-cookie") || ""];
  return setCookies.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
}

async function prepararEntorno(tipoContribuyente: "ORDINARIO" | "ESPECIAL" | "FORMAL" = "ESPECIAL", tasaBcv = 50) {
  const db = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY,
    SUPER_ADMIN_EMAIL: SUPER_EMAIL,
  };
  await migrar(db);
  await asegurarTablasMultiTenant(db);
  await asegurarTablaLimitesRed(db);

  const hoy = fechaCaracas();
  await db.batch([
    db.prepare(
      `INSERT OR REPLACE INTO perfil_emisor (id, instalado, nombre_razon_social, rif, direccion_fiscal, tasa_bcv, tasa_bcv_fecha, tasa_bcv_modo, medio_facturacion, tipo_contribuyente, igtf_activo)
       VALUES (1, 1, 'Inversiones Fiscales V58 C.A.', 'J-40998877-1', 'Caracas, Venezuela', ?, ?, 'MANUAL', 'APP_SENIAT', ?, ?)`
    ).bind(tasaBcv, hoy, tipoContribuyente, tipoContribuyente === "ESPECIAL" ? 1 : 0),
    db.prepare(`INSERT OR REPLACE INTO ajustes (clave, valor) VALUES ('modo', 'REAL')`),
  ]);

  const hash = await hashClave(PASS, env);
  await db
    .prepare(
      `INSERT INTO usuarios (nombre, email, password_hash, rol, activo, debe_cambiar_clave) VALUES ('Super Admin', ?, ?, 'SUPER_ADMIN', 1, 0)`
    )
    .bind(SUPER_EMAIL, hash)
    .run();
  await registrarCorreoDirectorio(db, SUPER_EMAIL, "principal", "SUPER_ADMIN", env);

  const cookie = await loginComo(env, SUPER_EMAIL);
  return { db, env, cookie, hoy };
}

test("v5.8 (4.1 Opción A): Imprentas CG y TFHKA distinguen EXONERADA y NO_SUJETA manteniendo código fiscal E y EXENTA intacta", () => {
  assert.equal(etiquetaExencionImprenta("Consulta", 0, "EXENTA"), "Consulta");
  assert.equal(etiquetaExencionImprenta("Equipo", 0, "EXONERADA"), "Equipo [EXONERADA]");
  assert.equal(etiquetaExencionImprenta("Reembolso", 0, "NO_SUJETA"), "Reembolso [NO SUJETA]");

  const doc: PayloadImprentaDocumento = {
    documento_id: 1,
    tipo_documento: "FACTURA",
    numero: 101,
    control_interno: 101,
    fecha_emision: "2026-11-28",
    condicion: "CONTADO",
    tasa_e8: aTasaE8("50")!,
    subtotal_usd: 30000,
    iva_usd: 0,
    igtf_usd: 0,
    total_usd: 30000,
    subtotal_bs: 1500000,
    iva_bs: 0,
    igtf_bs: 0,
    total_bs: 1500000,
    cliente_nombre: "Cliente Prueba C.A.",
    cliente_rif: "J-30111222-3",
    cliente_direccion: "Caracas",
    cliente_email: "cli@prueba.test",
    cliente_telefono: null,
    nota: null,
    renglones: [
      { orden: 1, descripcion: "Consulta Médica", cantidad_milli: 1000, precio_usd: 10000, alicuota_cent: 0, tipo_exencion: "EXENTA", monto_usd: 10000, monto_bs: 500000 },
      { orden: 2, descripcion: "Maquinaria Decreto 4944", cantidad_milli: 1000, precio_usd: 10000, alicuota_cent: 0, tipo_exencion: "EXONERADA", monto_usd: 10000, monto_bs: 500000 },
      { orden: 3, descripcion: "Reembolso Gastos", cantidad_milli: 1000, precio_usd: 10000, alicuota_cent: 0, tipo_exencion: "NO_SUJETA", monto_usd: 10000, monto_bs: 500000 },
    ],
    impuestos: [{ alicuota_cent: 0, base_usd: 30000, iva_usd: 0, base_bs: 1500000, iva_bs: 0 }],
  };

  // CG Factura (V1 por defecto mantiene E; V2 habilita N)
  const cgV1 = construirPayloadFacturaCg(doc, "A") as { facturas: Array<{ productos: Array<Record<string, unknown>> }> };
  assert.equal(cgV1.facturas[0].productos[2].tipoImpuesto, "E");
  const cg = construirPayloadFacturaCg(doc, "A", { v2: true }) as { facturas: Array<{ productos: Array<Record<string, unknown>> }> };
  const prods = cg.facturas[0].productos;
  assert.equal(prods[0].tipoImpuesto, "E");
  assert.equal(prods[0].descripcionProducto, "Consulta Médica");
  assert.equal(prods[0].product_note, "");

  assert.equal(prods[1].tipoImpuesto, "E");
  assert.equal(prods[1].descripcionProducto, "Maquinaria Decreto 4944 [EXONERADA]");
  assert.match(String(prods[1].product_note), /EXONERADA/i);

  assert.equal(prods[2].tipoImpuesto, "N");
  assert.equal(prods[2].descripcionProducto, "Reembolso Gastos [NO SUJETA]");
  assert.match(String(prods[2].product_note), /NO SUJETA/i);

  // CG Nota de Débito (V1 por defecto mantiene E; V2 habilita N)
  const cgNdV1 = construirPayloadNdCg({ ...doc, tipo_documento: "NOTA_DEBITO", factura_afectada_numero: 101 }) as { productos_nuevos: Array<Record<string, unknown>> };
  assert.equal(cgNdV1.productos_nuevos[2].tipoImpuesto, "E");
  const cgNd = construirPayloadNdCg({ ...doc, tipo_documento: "NOTA_DEBITO", factura_afectada_numero: 101 }, { v2: true }) as { productos_nuevos: Array<Record<string, unknown>> };
  assert.equal(cgNd.productos_nuevos[1].tipoImpuesto, "E");
  assert.equal(cgNd.productos_nuevos[1].descripcionProducto, "Maquinaria Decreto 4944 [EXONERADA]");
  assert.equal(cgNd.productos_nuevos[2].tipoImpuesto, "N");
  assert.equal(cgNd.productos_nuevos[2].descripcionProducto, "Reembolso Gastos [NO SUJETA]");

  // TFHKA
  const tf = construirDocumentoElectronicoTfhka(doc, { serie: "A", sucursal: "001" }) as { DocumentoElectronico: { DetallesItems: Array<Record<string, unknown>> } };
  const items = tf.DocumentoElectronico.DetallesItems;
  assert.equal(items[0].CodigoImpuesto, "E");
  assert.equal(items[0].Descripcion, "Consulta Médica");
  assert.equal(items[1].CodigoImpuesto, "E");
  assert.equal(items[1].Descripcion, "Maquinaria Decreto 4944 [EXONERADA]");
  assert.equal(items[2].CodigoImpuesto, "E");
  assert.equal(items[2].Descripcion, "Reembolso Gastos [NO SUJETA]");
});

test("v5.8 (4.2 Opción A): Notas de Crédito usan tasa histórica de la factura por defecto y permiten tasa del día explícita (usar_tasa_factura: false)", async () => {
  const { db, env, cookie, hoy } = await prepararEntorno("ORDINARIO", 50);

  // Crear cliente
  const cli = await reqApi(env, "/api/clientes", {
    method: "POST",
    cookie,
    body: { rif_cedula: "J-30123456-7", nombre_apellido: "Cliente Tasa NC C.A.", direccion: "Caracas, Venezuela" },
  });
  assert.equal(cli.status, 200);

  // Emitir factura a tasa Bs 50 (2 unidades de $100 c/u = $200 + IVA 16% $32 = $232 = Bs 11.600)
  const borr = await reqApi(env, "/api/documentos", {
    method: "POST",
    cookie,
    body: {
      tipo: "FACTURA",
      cliente_id: cli.json!.id,
      condicion: "CONTADO",
      lineas: [{ tipo: "SERVICIO", descripcion: "Consultoría IT", cantidad: "2", precio_usd: "100", alicuota_iva: 16 }],
    },
  });
  assert.equal(borr.status, 200);
  const em = await reqApi(env, `/api/documentos/${borr.json!.id}/emitir`, { method: "POST", cookie });
  assert.equal(em.status, 200);

  // Cambiar la tasa BCV del día a Bs 60
  await db.prepare(`UPDATE perfil_emisor SET tasa_bcv = 60, tasa_bcv_fecha = ? WHERE id = 1`).bind(hoy).run();

  // 1) NC devolviendo 1 unidad con usar_tasa_factura: false explícito -> debe usar Bs 60
  const ncHoy = await reqApi(env, `/api/documentos/${borr.json!.id}/devolver`, {
    method: "POST",
    cookie,
    body: { motivo: "Devolución parcial tasa hoy", usar_tasa_factura: false, lineas: [{ orden: 1, cantidad: "1" }] },
  });
  assert.equal(ncHoy.status, 200, JSON.stringify(ncHoy.json));
  assert.equal(ncHoy.json!.usar_tasa_factura, false);
  assert.equal(ncHoy.json!.tasa_e8, aTasaE8("60"));

  const detNcHoy = await reqApi(env, `/api/documentos/${ncHoy.json!.id}`, { cookie });
  assert.equal(detNcHoy.json!.documento.total_bs, 116 * 60 * 100); // $116 * 60 = Bs 6.960,00

  // 2) NC devolviendo la 2da unidad SIN enviar usar_tasa_factura (default seguro -> tasa histórica Bs 50)
  await db.prepare(`UPDATE perfil_emisor SET tasa_bcv_fecha = '2026-01-01' WHERE id = 1`).run();
  const ncHist = await reqApi(env, `/api/documentos/${borr.json!.id}/devolver`, {
    method: "POST",
    cookie,
    body: { motivo: "Devolución parcial tasa histórica factura", lineas: [{ orden: 1, cantidad: "1" }] },
  });
  assert.equal(ncHist.status, 200, JSON.stringify(ncHist.json));
  assert.equal(ncHist.json!.usar_tasa_factura, true);
  assert.equal(ncHist.json!.tasa_e8, aTasaE8("50"));

  const detNcHist = await reqApi(env, `/api/documentos/${ncHist.json!.id}`, { cookie });
  assert.equal(detNcHist.json!.documento.total_bs, 116 * 50 * 100); // $116 * 50 = Bs 5.800,00

  // Verificar metadatos expuestos en Libro de Ventas
  const lv = await reqApi(env, `/api/informes/ventas?desde=${hoy}&hasta=${hoy}`, { cookie });
  assert.equal(lv.status, 200);
  const filaHist = lv.json!.filas.find((f: any) => f.id === ncHist.json!.id);
  assert.equal(filaHist.usar_tasa_factura, true);
  assert.equal(filaHist.factura_afectada_tasa_e8, aTasaE8("50"));
});

test("v5.8 (4.4): Libro de Compras completo (NC/ND proveedor, Prorrata Art. 34 LIVA, Sin Derecho, DUA Importaciones)", async () => {
  // Pruebas unitarias exactas BigInt de prorrata Art. 34 LIVA
  const pr60 = calcularProrrataIva(600000, 400000);
  assert.equal(pr60.aplica, true);
  assert.equal(pr60.factor_e6, 600000);
  assert.equal(pr60.porcentaje_cent, 6000);
  const resPr = aplicarProrrataCreditoBs(100000, pr60.factor_e6);
  assert.equal(resPr.deducible_bs, 60000);
  assert.equal(resPr.no_deducible_bs, 40000);

  const { env, cookie, hoy } = await prepararEntorno("ORDINARIO", 50);

  // Crear cliente y proveedor y producto
  const cli = await reqApi(env, "/api/clientes", { method: "POST", cookie, body: { rif_cedula: "V-15222333", nombre_apellido: "Cliente Mixto", direccion: "Caracas, Venezuela" } });
  const prov = await reqApi(env, "/api/proveedores", { method: "POST", cookie, body: { rif: "J-30555666-8", nombre: "Importadora Global C.A." } });
  const prod = await reqApi(env, "/api/catalogo", {
    method: "POST",
    cookie,
    body: { tipo: "PRODUCTO", nombre: "Repuesto A", precio_usd: "50", alicuota_iva: 16, controla_stock: true },
  });
  assert.equal(cli.status, 200);
  assert.equal(prov.status, 200);
  assert.equal(prod.status, 200);

  // Emitir venta con 60% gravada ($600 = Bs 30.000, IVA Bs 4.800) y 40% exenta ($400 = Bs 20.000)
  const vta = await reqApi(env, "/api/documentos", {
    method: "POST",
    cookie,
    body: {
      tipo: "FACTURA",
      cliente_id: cli.json!.id,
      condicion: "CONTADO",
      lineas: [
        { tipo: "SERVICIO", descripcion: "Servicio gravado", cantidad: "1", precio_usd: "600", alicuota_iva: 16 },
        { tipo: "SERVICIO", descripcion: "Servicio exento", cantidad: "1", precio_usd: "400", alicuota_iva: 0, tipo_exencion: "EXENTA" },
      ],
    },
  });
  assert.equal((await reqApi(env, `/api/documentos/${vta.json!.id}/emitir`, { method: "POST", cookie })).status, 200);

  // 1) Compra 100% deducible + Importación DUA (10 uds x $10 = $100 = Bs 5.000, IVA Bs 800)
  const c1 = await reqApi(env, "/api/compras", {
    method: "POST",
    cookie,
    body: {
      proveedor_id: prov.json!.id,
      tipo_documento: "FACTURA",
      tipo_credito_fiscal: "TOTAL",
      planilla_importacion: "C-2026-009876",
      expediente_importacion: "EXP-2026-01",
      factura_numero: "FAC-001",
      control_numero: "00-0001001",
      fecha: hoy,
      tasa_bcv: "50",
      lineas: [{ tipo: "PRODUCTO", producto_id: prod.json!.id, cantidad: "10", costo_usd: "10", alicuota_iva: 16 }],
    },
  });
  assert.equal(c1.status, 200, JSON.stringify(c1.json));

  // 2) Compra de uso común (PRORRATA): $100 = Bs 5.000, IVA Bs 800 -> al 60% = Bs 480 deducible + Bs 320 no deducible
  const c2 = await reqApi(env, "/api/compras", {
    method: "POST",
    cookie,
    body: {
      proveedor_id: prov.json!.id,
      tipo_documento: "FACTURA",
      tipo_credito_fiscal: "PRORRATA",
      factura_numero: "FAC-002",
      control_numero: "00-0001002",
      fecha: hoy,
      tasa_bcv: "50",
      lineas: [{ tipo: "GASTO", categoria: "ALQUILER", descripcion: "Alquiler oficina común", cantidad: "1", costo_usd: "100", alicuota_iva: 16 }],
    },
  });
  assert.equal(c2.status, 200);

  // 3) Compra SIN_DERECHO: $50 = Bs 2.500, IVA Bs 400 -> Bs 0 deducible, Bs 400 sin derecho
  const c3 = await reqApi(env, "/api/compras", {
    method: "POST",
    cookie,
    body: {
      proveedor_id: prov.json!.id,
      tipo_documento: "FACTURA",
      tipo_credito_fiscal: "SIN_DERECHO",
      factura_numero: "FAC-003",
      fecha: hoy,
      tasa_bcv: "50",
      lineas: [{ tipo: "GASTO", categoria: "OTRO", descripcion: "Atención sin derecho a crédito", cantidad: "1", costo_usd: "50", alicuota_iva: 16 }],
    },
  });
  assert.equal(c3.status, 200);

  // 4) Nota de Crédito de proveedor devolviendo 2 uds ($20 = Bs 1.000, IVA -Bs 160) sobre c1
  const ncProv = await reqApi(env, "/api/compras", {
    method: "POST",
    cookie,
    body: {
      proveedor_id: prov.json!.id,
      tipo_documento: "NOTA_CREDITO",
      compra_afectada_id: c1.json!.id,
      tipo_credito_fiscal: "TOTAL",
      factura_numero: "NC-001",
      control_numero: "00-0001003",
      fecha: hoy,
      tasa_bcv: "50",
      lineas: [{ tipo: "PRODUCTO", producto_id: prod.json!.id, cantidad: "2", costo_usd: "10", alicuota_iva: 16 }],
    },
  });
  assert.equal(ncProv.status, 200, JSON.stringify(ncProv.json));

  // Verificar que stock bajó de 10 a 8 por la NC del proveedor
  const stockDespNc = await reqApi(env, `/api/existencias/${prod.json!.id}/movimientos`, { cookie });
  assert.equal(stockDespNc.json!.stock_milli, 8000);

  // 5) Nota de Débito de proveedor (+$10 = +Bs 500, IVA +Bs 80) sobre c1 (no toca stock)
  const ndProv = await reqApi(env, "/api/compras", {
    method: "POST",
    cookie,
    body: {
      proveedor_id: prov.json!.id,
      tipo_documento: "NOTA_DEBITO",
      compra_afectada_id: c1.json!.id,
      tipo_credito_fiscal: "TOTAL",
      factura_numero: "ND-001",
      fecha: hoy,
      tasa_bcv: "50",
      lineas: [{ tipo: "GASTO", categoria: "FLETE", descripcion: "Recargo flete aduana", cantidad: "1", costo_usd: "10", alicuota_iva: 16 }],
    },
  });
  assert.equal(ndProv.status, 200);
  const stockDespNd = await reqApi(env, `/api/existencias/${prod.json!.id}/movimientos`, { cookie });
  assert.equal(stockDespNd.json!.stock_milli, 8000);

  // Bloqueo: no se puede anular c1 mientras tenga NC/ND vigentes vinculadas
  const anuC1 = await reqApi(env, `/api/compras/${c1.json!.id}/anular`, { method: "POST", cookie, body: { motivo: "Intento indebido" } });
  assert.equal(anuC1.status, 409);

  // Verificar Libro de Compras
  const lc = await reqApi(env, `/api/informes/compras?desde=${hoy}&hasta=${hoy}`, { cookie });
  assert.equal(lc.status, 200);
  assert.equal(lc.json!.n_facturas, 3);
  assert.equal(lc.json!.n_notas_credito, 1);
  assert.equal(lc.json!.n_notas_debito, 1);
  // IVA TOTAL neto: c1 (80000) - ncProv (16000) + ndProv (8000) = 72000 (Bs 720,00)
  assert.equal(lc.json!.iva_credito_total_bs, 72000);
  assert.equal(lc.json!.iva_credito_prorrata_bs, 80000);
  assert.equal(lc.json!.iva_sin_derecho_bs, 40000);
  const mCompras = construirModelo("compras", lc.json!);
  assert.ok(mCompras.secciones[0].columnas.some((c: any) => c.t === "Planilla DUA"));

  // Verificar Resumen IVA con Prorrata Art. 34 LIVA
  const rIva = await reqApi(env, `/api/informes/resumen-iva?desde=${hoy}&hasta=${hoy}`, { cookie });
  assert.equal(rIva.status, 200);
  const tot = rIva.json!.total;
  assert.equal(tot.credito_directo_bs, 72000);
  assert.equal(tot.credito_comun_bs, 80000);
  assert.equal(tot.credito_prorrata_deducible_bs, 48000); // 60% de Bs 800
  assert.equal(tot.credito_prorrata_no_deducible_bs, 32000); // 40% de Bs 800
  assert.equal(tot.iva_sin_derecho_bs, 40000);
  assert.equal(tot.credito_bs, 72000 + 48000); // Bs 1.200,00 deducible total
  assert.equal(tot.iva_no_deducible_total_bs, 32000 + 40000); // Bs 720,00 no deducible
  const mResumen = construirModelo("resumen-iva", rIva.json!);
  assert.ok(mResumen.secciones[0].columnas.some((c: any) => c.t === "Prorrata %"));
});

test("v5.8 (4.3): Agente de Retención en Compras (IVA SPE 75%/100%, ISLR 1.808, correlativo atómico, triggers, período, TXT IVA, XML ISLR y PDF)", async () => {
  // 1) Probar regla pura de anulación por período cerrado
  assert.equal(evaluarAnulacionRetencionCompra({ modo: "REAL", tipo_impuesto: "IVA", estado: "VIGENTE", fecha_retencion: "2026-11-10" }, "2026-11-18").permitida, false);
  assert.equal(evaluarAnulacionRetencionCompra({ modo: "REAL", tipo_impuesto: "IVA", estado: "VIGENTE", fecha_retencion: "2026-11-16" }, "2026-11-28").permitida, true);
  assert.equal(evaluarAnulacionRetencionCompra({ modo: "REAL", tipo_impuesto: "ISLR", estado: "VIGENTE", fecha_retencion: "2026-10-20" }, "2026-11-02").permitida, false);

  // 2) Entorno ORDINARIO: debe rechazar retención IVA (403) y permitir ISLR
  const ord = await prepararEntorno("ORDINARIO", 50);
  const provOrd = await reqApi(ord.env, "/api/proveedores", { method: "POST", cookie: ord.cookie, body: { rif: "J-31000111-2", nombre: "Servicios Pro C.A." } });
  const cOrd = await reqApi(ord.env, "/api/compras", {
    method: "POST",
    cookie: ord.cookie,
    body: {
      proveedor_id: provOrd.json!.id,
      factura_numero: "0001",
      control_numero: "00-000001",
      fecha: ord.hoy,
      tasa_bcv: "50",
      lineas: [{ tipo: "GASTO", categoria: "HONORARIOS", descripcion: "Asesoría legal", cantidad: "1", costo_usd: "100", alicuota_iva: 16 }],
    },
  });
  const rechIva = await reqApi(ord.env, `/api/compras/${cOrd.json!.id}/retenciones`, {
    method: "POST",
    cookie: ord.cookie,
    body: { tipo_impuesto: "IVA", porcentaje: 75, fecha_retencion: ord.hoy },
  });
  assert.equal(rechIva.status, 403);

  const okIslrOrd = await reqApi(ord.env, `/api/compras/${cOrd.json!.id}/retenciones`, {
    method: "POST",
    cookie: ord.cookie,
    body: { tipo_impuesto: "ISLR", porcentaje: 5, sustraendo_bs: "10,00", concepto_codigo: "002", fecha_retencion: ord.hoy },
  });
  assert.equal(okIslrOrd.status, 200, JSON.stringify(okIslrOrd.json));
  // Base Bs 5.000,00 (500000 cent) * 5% = 25000 - sustraendo 1000 = 24000 (Bs 240,00)
  assert.equal(okIslrOrd.json!.retencion.monto_retenido_bs, 24000);
  const prefYm = ord.hoy.slice(0, 7).replace("-", "");
  assert.equal(okIslrOrd.json!.retencion.numero_comprobante, `${prefYm}00000001`);

  // 3) Entorno ESPECIAL (SPE): emitir IVA 75% + IVA 100% secuenciales + ISLR, verificar triggers y exportaciones SENIAT
  const { db, env, cookie, hoy } = await prepararEntorno("ESPECIAL", 50);
  const prov = await reqApi(env, "/api/proveedores", { method: "POST", cookie, body: { rif: "J-30888999-4", nombre: "Proveedor SPE & Cía <Test>" } });
  const catIslr = await reqApi(env, "/api/compras/catalogo-islr", { cookie });
  assert.equal(catIslr.status, 200);
  assert.ok(catIslr.json!.conceptos.length >= 8);

  const c1 = await reqApi(env, "/api/compras", {
    method: "POST",
    cookie,
    body: {
      proveedor_id: prov.json!.id,
      factura_numero: "F-100",
      control_numero: "00-00000100",
      fecha: hoy,
      tasa_bcv: "50",
      lineas: [{ tipo: "GASTO", categoria: "SERVICIOS", descripcion: "Soporte técnico", cantidad: "1", costo_usd: "200", alicuota_iva: 16 }],
    },
  });
  const c2 = await reqApi(env, "/api/compras", {
    method: "POST",
    cookie,
    body: {
      proveedor_id: prov.json!.id,
      factura_numero: "F-101",
      control_numero: "00-00000101",
      fecha: hoy,
      tasa_bcv: "50",
      lineas: [{ tipo: "GASTO", categoria: "FLETE", descripcion: "Flete nacional", cantidad: "1", costo_usd: "100", alicuota_iva: 16 }],
    },
  });
  assert.equal(c1.status, 200);
  assert.equal(c2.status, 200);

  // Retención IVA 75% en c1 (IVA = Bs 1.600,00 -> 75% = Bs 1.200,00 = 120000 cent)
  const rIva1 = await reqApi(env, `/api/compras/${c1.json!.id}/retenciones`, {
    method: "POST",
    cookie,
    body: { tipo_impuesto: "IVA", porcentaje: 75, fecha_retencion: hoy },
  });
  assert.equal(rIva1.status, 200, JSON.stringify(rIva1.json));
  assert.equal(rIva1.json!.retencion.monto_retenido_bs, 120000);
  assert.equal(rIva1.json!.retencion.numero_comprobante, `${prefYm}00000001`);

  // No permitir duplicar retención IVA vigente en c1
  const rIvaDup = await reqApi(env, `/api/compras/${c1.json!.id}/retenciones`, {
    method: "POST",
    cookie,
    body: { tipo_impuesto: "IVA", porcentaje: 75, fecha_retencion: hoy },
  });
  assert.equal(rIvaDup.status, 409);

  // Retención IVA 100% en c2 -> correlativo secuencial atómico ...00000002
  const rIva2 = await reqApi(env, `/api/compras/${c2.json!.id}/retenciones`, {
    method: "POST",
    cookie,
    body: { tipo_impuesto: "IVA", porcentaje: 100, fecha_retencion: hoy },
  });
  assert.equal(rIva2.status, 200);
  assert.equal(rIva2.json!.retencion.monto_retenido_bs, 80000);
  assert.equal(rIva2.json!.retencion.numero_comprobante, `${prefYm}00000002`);

  // Retención ISLR 3% en c2 (Base Bs 5.000,00 * 3% = Bs 150,00 = 15000 cent)
  const rIslr = await reqApi(env, `/api/compras/${c2.json!.id}/retenciones`, {
    method: "POST",
    cookie,
    body: { tipo_impuesto: "ISLR", porcentaje: 3, concepto_codigo: "054", fecha_retencion: hoy },
  });
  assert.equal(rIslr.status, 200);
  assert.equal(rIslr.json!.retencion.monto_retenido_bs, 15000);
  assert.equal(rIslr.json!.retencion.numero_comprobante, `${prefYm}00000001`);

  // Triggers D1 inmutabilidad: DELETE prohibido y UPDATE de monto en REAL prohibido
  await assert.rejects(
    () => db.prepare(`DELETE FROM retenciones_compras WHERE id = ?`).bind(rIva1.json!.retencion.id).run(),
    /no se puede borrar/i
  );
  await assert.rejects(
    () => db.prepare(`UPDATE retenciones_compras SET monto_retenido_bs = 1 WHERE id = ?`).bind(rIva1.json!.retencion.id).run(),
    /solo se puede anular/i
  );

  // Bloqueo de anulación de compra con retenciones vigentes
  const anuBloq = await reqApi(env, `/api/compras/${c1.json!.id}/anular`, { method: "POST", cookie, body: { motivo: "Intento con retención" } });
  assert.equal(anuBloq.status, 409);

  // Informe retenciones-compras + TXT IVA SENIAT (16 columnas tabuladas) + XML ISLR SENIAT
  const infRet = await reqApi(env, `/api/informes/retenciones-compras?desde=${hoy}&hasta=${hoy}`, { cookie });
  assert.equal(infRet.status, 200);
  assert.equal(infRet.json!.n_iva, 2);
  assert.equal(infRet.json!.n_islr, 1);
  assert.equal(infRet.json!.total_iva_retenido_bs, 200000);
  assert.equal(infRet.json!.total_islr_retenido_bs, 15000);
  const mRet = construirModelo("retenciones-compras", infRet.json!);
  assert.equal(mRet.secciones[0].filas.length, 3);

  const txtRes = await reqApi(env, `/api/informes/retenciones-compras/txt-iva?desde=${hoy}&hasta=${hoy}`, { cookie, raw: true });
  assert.equal(txtRes.status, 200);
  const lineasTxt = txtRes.text.trim().split("\r\n");
  assert.equal(lineasTxt.length, 2);
  const cols = lineasTxt[0].split("\t");
  assert.equal(cols.length, 16);
  assert.equal(cols[0], "J409988771");
  assert.equal(cols[1], prefYm);
  assert.equal(cols[4], "01"); // Factura
  assert.equal(cols[5], "J308889994");
  assert.equal(cols[10], "1200.00");
  assert.equal(cols[12], `${prefYm}00000001`);

  const xmlRes = await reqApi(env, `/api/informes/retenciones-compras/xml-islr?desde=${hoy}&hasta=${hoy}`, { cookie, raw: true });
  assert.equal(xmlRes.status, 200);
  assert.match(xmlRes.text, /<RelacionRetencionesISLR RifAgente="J409988771" Periodo="\d{6}">/);
  assert.match(xmlRes.text, /<CodigoConcepto>054<\/CodigoConcepto>/);
  assert.match(xmlRes.text, /<MontoOperacion>5000\.00<\/MontoOperacion>/);
  assert.match(xmlRes.text, /<PorcentajeRetencion>3\.00<\/PorcentajeRetencion>/);

  // Generar PDF oficial de Comprobante de Retención IVA y validar cabecera %PDF-
  const pdfBytes = await construirPdfComprobanteRetencion(PDFLib, {
    retencion: rIva1.json!.retencion,
    compra: { fecha: hoy, total_bs: 1160000 },
    negocio: { nombre_razon_social: "Inversiones Fiscales V58 C.A.", rif: "J-40998877-1", direccion_fiscal: "Caracas" },
  });
  assert.equal(new TextDecoder().decode(pdfBytes.slice(0, 5)), "%PDF-");

  // Salud BD verifica todos los triggers incluyendo retencion_compra_no_borrar y retencion_compra_inmutable
  const diag = await diagnosticarInquilino(db, env, { codigo: "principal", nombre_negocio: "Inversiones Fiscales V58 C.A." });
  assert.equal(diag.sano, true, JSON.stringify(diag.problemas));
  assert.equal(diag.triggers_ok, true, JSON.stringify(diag.triggers_faltantes));

  // Verificar helpers puros TXT y XML con escape de caracteres especiales
  const xmlEsc = generarXmlRetencionIslrSeniat("J-40998877-1", "2026-11", [
    { proveedor_rif: "J-12345678-9", factura_numero: "F&1<2>", control_numero: "00-1", fecha_operacion: "2026-11-28", concepto_codigo: "001", base_imponible_bs: 10000, porcentaje_cent: 200 },
  ]);
  assert.match(xmlEsc, /F&amp;1&lt;2&gt;/);
  const txtSolo = generarTxtRetencionIvaSeniat("J-40998877-1", "2026-11", []);
  assert.equal(txtSolo, "");
});
