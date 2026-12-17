import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import app from "../src/index";
import { crearBaseDatosD1 } from "./d1";
import { migrar } from "../src/migraciones";
import {
  alicuotaATipoImpuestoCg,
  codigoProductoCg,
  construirPayloadFacturaCg,
  construirPayloadNcParcialCg,
  construirPayloadNdCg,
  extraerRespuestaCg,
  limpiarDocumentoIdentidadCg,
  limpiarSucursalCg,
  type ConfigImprentaConSecreto,
  type PayloadImprentaDocumento,
} from "../src/imprenta-cg-payloads";
import { enviarDocumentoCg } from "../src/imprenta-cg";
import {
  construirComprobanteRetencionIslrTfhka,
  construirComprobanteRetencionIvaTfhka,
  construirDocumentoElectronicoTfhka,
} from "../src/imprenta-tfhka-payloads";

const CLAVE_TEST = "ClaveEtapa1V6012!";

function basePayload(overrides: Partial<PayloadImprentaDocumento> = {}): PayloadImprentaDocumento {
  return {
    documento_id: 1,
    tipo_documento: "FACTURA",
    modo: "REAL",
    numero: 1,
    control_interno: 1,
    fecha_emision: "2026-12-13",
    cliente_rif: "J-50012345-6",
    cliente_nombre: "Cliente Etapa 1 C.A.",
    cliente_email: "cliente@ejemplo.invalid",
    cliente_direccion: "Av. Bolívar, Valencia",
    cliente_telefono: "04141234567",
    subtotal_bs: 10000,
    iva_bs: 1600,
    igtf_base_bs: 0,
    igtf_bs: 0,
    total_bs: 11600,
    subtotal_usd: 200,
    iva_usd: 32,
    igtf_base_usd: 0,
    igtf_usd: 0,
    total_usd: 232,
    tasa_e8: 5000000000, // Bs 50,00
    condicion: "CONTADO",
    renglones: [
      {
        orden: 1,
        catalogo_id: 10,
        descripcion: "Servicio técnico",
        cantidad_milli: 1000,
        precio_usd: 200,
        alicuota_cent: 1600,
      },
    ],
    ...overrides,
  };
}

async function reqJson(
  env: Record<string, unknown>,
  jar: Record<string, string>,
  ruta: string,
  method = "GET",
  body?: unknown
) {
  const headers: Record<string, string> = {};
  const cookie = Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  if (cookie) headers["Cookie"] = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await app.fetch(
    new Request(`http://local${ruta}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
    env
  );
  const setCookie = res.headers.get("set-cookie");
  if (setCookie) {
    for (const part of setCookie.split(/,(?=\s*[a-zA-Z0-9_-]+=)/)) {
      const m = /^\s*([^=]+)=([^;]*)/.exec(part);
      if (m) {
        if (m[2] === "") delete jar[m[1].trim()];
        else jar[m[1].trim()] = m[2];
      }
    }
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

async function prepararEmpresaCg() {
  const db = crearBaseDatosD1(":memory:");
  const emailAdmin = "admin-v6012@ejemplo.invalid";
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY: "llave_maestra_sintetica_v6012_etapa1",
    SUPER_ADMIN_EMAIL: emailAdmin,
  };
  const jar: Record<string, string> = {};
  const inst = await reqJson(env, jar, "/api/instalar", "POST", {
    nombre: "COMERCIAL ETAPA UNO C.A.",
    rif: "J-50061200-1",
    direccion: "Av. Urdaneta, Caracas",
    telefono: "0414-0006012",
    email: emailAdmin,
    tipo_contribuyente: "ESPECIAL",
    medio_facturacion: "IMPRENTA_DIGITAL",
    clave: CLAVE_TEST,
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.data));
  await db
    .prepare(`UPDATE perfil_emisor SET tasa_bcv = '50.00', tasa_bcv_fecha = ? WHERE id = 1`)
    .bind(new Date().toISOString())
    .run();
  return { db, env, jar };
}

test("v6.0.12 Etapa 1 (1): CG tipoImpuesto N para NO_SUJETA con CG_PAYLOAD_V2 (V1 mantiene E), E para EXENTA/EXONERADA y TFHKA mantiene E", () => {
  assert.equal(alicuotaATipoImpuestoCg(0), "E");
  assert.equal(alicuotaATipoImpuestoCg(0, "EXENTA"), "E");
  assert.equal(alicuotaATipoImpuestoCg(0, "EXONERADA"), "E");
  assert.equal(alicuotaATipoImpuestoCg(0, "NO_SUJETA"), "E");
  assert.equal(alicuotaATipoImpuestoCg(0, "NO_SUJETA", true), "N");
  assert.equal(alicuotaATipoImpuestoCg(1600, "NO_SUJETA", true), "G");
  assert.equal(codigoProductoCg(7, 1, "N"), "PROD-7-N");

  const facPayload = basePayload({
    renglones: [
      { orden: 1, catalogo_id: 11, descripcion: "Tasa pública no sujeta", cantidad_milli: 1000, precio_usd: 100, alicuota_cent: 0, tipo_exencion: "NO_SUJETA" },
      { orden: 2, catalogo_id: 12, descripcion: "Alimento exento", cantidad_milli: 1000, precio_usd: 100, alicuota_cent: 0, tipo_exencion: "EXENTA" },
      { orden: 3, catalogo_id: 13, descripcion: "Equipo decreto", cantidad_milli: 1000, precio_usd: 100, alicuota_cent: 0, tipo_exencion: "EXONERADA" },
    ],
  });
  // V1 por defecto: NO_SUJETA va como "E"
  const facCgV1 = construirPayloadFacturaCg(facPayload, "A");
  const prodsFacV1 = (facCgV1.facturas as any[])[0].productos;
  assert.equal(prodsFacV1[0].tipoImpuesto, "E");
  assert.equal(prodsFacV1[0].codigoProducto, "PROD-11-E");

  // V2 activo: NO_SUJETA va como "N"
  const facCg = construirPayloadFacturaCg(facPayload, "A", { v2: true });
  const prodsFac = (facCg.facturas as any[])[0].productos;
  assert.equal(prodsFac[0].tipoImpuesto, "N");
  assert.equal(prodsFac[0].codigoProducto, "PROD-11-N");
  assert.equal(prodsFac[1].tipoImpuesto, "E");
  assert.equal(prodsFac[1].codigoProducto, "PROD-12-E");
  assert.equal(prodsFac[2].tipoImpuesto, "E");
  assert.equal(prodsFac[2].codigoProducto, "PROD-13-E");

  const ncCg = construirPayloadNcParcialCg({ ...facPayload, numero: 2, factura_afectada_numero: 1 }, { v2: true });
  assert.equal((ncCg.productos as any[])[0].codigo, "PROD-11-N");
  assert.equal((ncCg.productos as any[])[1].codigo, "PROD-12-E");

  const ndCg = construirPayloadNdCg({
    ...facPayload,
    numero: 3,
    factura_afectada_numero: 1,
    renglones: [
      { orden: 1, catalogo_id: 11, descripcion: "Flete no sujeto", cantidad_milli: 1000, precio_usd: 50, alicuota_cent: 0, tipo_exencion: "NO_SUJETA" },
    ],
  }, { v2: true });
  assert.equal((ndCg.productos_nuevos as any[])[0].tipoImpuesto, "N");

  // TFHKA jamás debe recibir "N": siempre mapea IVA 0% NO_SUJETA a "E"
  const docTfhka = construirDocumentoElectronicoTfhka(facPayload);
  const itemsTf = (docTfhka.DocumentoElectronico as any).DetallesItems;
  assert.equal(itemsTf[0].CodigoImpuesto, "E");
  assert.equal(itemsTf[1].CodigoImpuesto, "E");
  assert.equal(itemsTf[2].CodigoImpuesto, "E");
});

test("v6.0.12 Etapa 1 (2): CG order_payment_methods + mostrar_formas_de_pago con CG_PAYLOAD_V2 en IGTF total, parcial y ND, y omisión en V1", () => {
  // Sin IGTF -> mostrar_formas_de_pago: 0 en V2 y omitido en V1
  const sinIgtfV1 = construirPayloadFacturaCg(basePayload(), "A");
  assert.equal("mostrar_formas_de_pago" in (sinIgtfV1.facturas as any[])[0], false);
  const sinIgtf = construirPayloadFacturaCg(basePayload(), "A", { v2: true });
  const fSin = (sinIgtf.facturas as any[])[0];
  assert.equal(fSin.mostrar_formas_de_pago, 0);
  assert.equal(fSin.order_payment_methods, undefined);

  // IGTF Total (precio_usd = 10000 = $100, qty 1.5 = 1500 milli -> base 7500 Bs + 16% = 8700 Bs sin IGTF)
  const payloadTotal = basePayload({
    igtf_base_bs: 870000,
    igtf_bs: 26100,
    total_bs: 896100,
    igtf_base_usd: 17400,
    igtf_usd: 522,
    total_usd: 17922,
    renglones: [{ orden: 1, catalogo_id: 5, descripcion: "Producto fraccionado", cantidad_milli: 1500, precio_usd: 10000, alicuota_cent: 1600 }],
  });
  const cgTotalV1 = construirPayloadFacturaCg(payloadTotal, "A");
  assert.equal((cgTotalV1.facturas as any[])[0].order_payment_methods, undefined);

  const cgTotal = construirPayloadFacturaCg(payloadTotal, "A", { v2: true });
  const fTot = (cgTotal.facturas as any[])[0];
  assert.equal(fTot.mostrar_formas_de_pago, 1);
  assert.deepEqual(fTot.order_payment_methods, [{ order_payment_method: "divisa", monto: "8700.00" }]);

  // IGTF Parcial (base divisa 3000.00 Bs, remanente 5700.00 Bs)
  const cgParcial = construirPayloadFacturaCg(
    { ...payloadTotal, igtf_base_bs: 300000, igtf_bs: 9000, total_bs: 879000, igtf_base_usd: 6000, igtf_usd: 180, total_usd: 17580 },
    "A",
    { v2: true }
  );
  const fParc = (cgParcial.facturas as any[])[0];
  assert.equal(fParc.mostrar_formas_de_pago, 1);
  assert.deepEqual(fParc.order_payment_methods, [
    { order_payment_method: "divisa", monto: "3000.00" },
    { order_payment_method: "efectivo", monto: "5700.00" },
  ]);

  // Nota de Débito con IGTF parcial también incluye order_payment_methods en V2
  const ndIgtf = construirPayloadNdCg({
    ...basePayload({ tipo_documento: "NOTA_DEBITO", numero: 4, factura_afectada_numero: 1 }),
    igtf_base_bs: 5000,
    igtf_bs: 150,
    total_bs: 11750,
    igtf_base_usd: 100,
    igtf_usd: 3,
    total_usd: 235,
  }, { v2: true });
  assert.deepEqual(ndIgtf.order_payment_methods, [
    { order_payment_method: "divisa", monto: "50.00" },
    { order_payment_method: "efectivo", monto: "66.00" },
  ]);
});

test("v6.0.12 Etapa 1 (3): CG desambiguación (V2), RIF 6-10 dígitos con rechazo estricto y saneamiento sucursal hasta 300 car.", () => {
  // Desambiguación determinista <= 13 caracteres, sin espacios, preservando sufijo -G (solo en V2)
  const facDup = construirPayloadFacturaCg(
    basePayload({
      renglones: [
        { orden: 1, catalogo_id: 25, descripcion: "Servicio repetido", cantidad_milli: 1000, precio_usd: 100, alicuota_cent: 1600 },
        { orden: 2, catalogo_id: 25, descripcion: "Servicio repetido", cantidad_milli: 2000, precio_usd: 100, alicuota_cent: 1600 },
        { orden: 3, catalogo_id: 25, descripcion: "Servicio distinto", cantidad_milli: 1000, precio_usd: 100, alicuota_cent: 1600 },
      ],
    }),
    "A",
    { v2: true }
  );
  const prods = (facDup.facturas as any[])[0].productos;
  assert.equal(prods[0].codigoProducto, "PROD-25-G");
  assert.notEqual(prods[1].codigoProducto, prods[0].codigoProducto);
  assert.ok(prods[1].codigoProducto.endsWith("-G"));
  assert.ok(prods[1].codigoProducto.length <= 13 && !/\s/.test(prods[1].codigoProducto));
  // Descripción distinta mantiene mismo codigoProducto (permitido por CG cuando descripcionProducto difiere)
  assert.equal(prods[2].codigoProducto, "PROD-25-G");

  // Documento identidad CG: rellena 4-5 dígitos y recorta >10 dígitos; rechaza formatos inválidos
  assert.equal(limpiarDocumentoIdentidadCg("V-1234"), "V001234");
  assert.equal(limpiarDocumentoIdentidadCg("J-123456789012"), "J1234567890");
  assert.equal(limpiarDocumentoIdentidadCg("C-88123"), "C088123");
  assert.throws(() => limpiarDocumentoIdentidadCg("J-ABC12345"), /RIF del cliente inválido/);

  // Sucursal CG: elimina HTML y < >, mantiene #, °, &, tildes y ñ, mayúsculas, máx 300 caracteres
  const sucLarga = limpiarSucursalCg(`<b>Sucursal N° 2 & Peña</b> #10 ${"X".repeat(320)}`);
  assert.equal(sucLarga.length, 300);
  assert.match(sucLarga, /^SUCURSAL N° 2 & PEÑA #10 X+/);
  assert.equal(/[<>]/.test(sucLarga), false);

  const facConSucV1 = construirPayloadFacturaCg(basePayload(), "A", { sucursal: "<b>Sede Este #1</b>" });
  assert.equal("sucursal" in (facConSucV1.facturas as any[])[0], false);

  const facConSuc = construirPayloadFacturaCg(basePayload(), "A", { sucursal: "<b>Sede Este #1</b>", v2: true });
  assert.equal((facConSuc.facturas as any[])[0].sucursal, "SEDE ESTE #1");

  const facSinSuc = construirPayloadFacturaCg(basePayload(), "A", { sucursal: "   ", v2: true });
  assert.equal("sucursal" in (facSinSuc.facturas as any[])[0], false);
});

test("v6.0.12 Etapa 1 (4): CG 403 SUSCRIPCION y query numeroDeFactura en get_list_invoices (HTTP mock)", async () => {
  const db = crearBaseDatosD1(":memory:");
  await migrar(db);
  const cfg: ConfigImprentaConSecreto = {
    proveedor_tipo: "CG_IMPRENTA",
    proveedor: "CG La Imprenta Digital, C.A.",
    url: "https://calidad.cgimprenta.digital/",
    usuario: "demo_cg_v6012",
    ambiente: "PRUEBAS",
    serie: "A",
    sucursal: "Sucursal Centro #4",
    reservar_previo: false,
    clave_configurada: true,
    clave_final: "clave",
    clave_clara: "ClaveMockCg123",
    plan_nombre: "Emprende I",
    plan_cupo_total: 100,
    plan_fecha_pago: "2026-12-01",
    plan_fecha_vence: "",
    plan_consumo_previo: 0,
    plan_nota: "",
    ultima_conciliacion: null,
  };

  // a) extraerRespuestaCg detecta 403 / SUSCRIPCION sin marcar duplicada ni sin_cupo
  const r403 = extraerRespuestaCg(
    { success: false, status: false, code: "SUSCRIPCION", message: "La suscripción del negocio está por pagar o vencida." },
    "FACTURA",
    403
  );
  assert.equal(r403.ok, false);
  assert.equal(r403.sin_suscripcion, true);
  assert.equal(r403.duplicada, false);
  assert.equal(r403.sin_cupo, false);

  // b) enviarDocumentoCg con CG_PAYLOAD_V2="1" propaga sin_suscripcion, envía sucursal y NO reintenta get_list_invoices
  const llamadasSuscripcion: string[] = [];
  const fetch403: typeof fetch = async (input, init) => {
    const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    llamadasSuscripcion.push(u);
    if (u.includes("create_token_authenticator")) {
      return new Response(JSON.stringify({ success: true, token: "jwt-token-mock-1234567890" }), { status: 200 });
    }
    if (u.includes("add_list_invoice")) {
      const enviado = JSON.parse(String(init?.body || "{}"));
      assert.equal(enviado.facturas?.[0]?.sucursal, "SUCURSAL CENTRO #4");
      return new Response(
        JSON.stringify({ success: false, status: false, code: "SUSCRIPCION", message: "Suscripción por pagar." }),
        { status: 403 }
      );
    }
    throw new Error(`No debió consultar ${u}`);
  };
  const resSus = await enviarDocumentoCg(db, { MASTER_KEY: "llave_maestra_sintetica_cg", CG_PAYLOAD_V2: "1" }, cfg, basePayload(), "idem-403", fetch403);
  assert.equal(resSus.ok, false);
  assert.equal(resSus.sin_suscripcion, true);
  assert.equal(llamadasSuscripcion.some((u) => u.includes("get_list_invoices")), false);

  // c) Cuando add_list_invoice devuelve 409 duplicado, buscarDocumentoRemotoCg consulta ?numeroDeFactura=000015
  const queriesGet: string[] = [];
  const fetchDup: typeof fetch = async (input) => {
    const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (u.includes("create_token_authenticator")) {
      return new Response(JSON.stringify({ success: true, token: "jwt-token-mock-1234567890" }), { status: 200 });
    }
    if (u.includes("add_list_invoice")) {
      return new Response(JSON.stringify({ success: false, message: "Error: facturas ya registradas." }), { status: 409 });
    }
    if (u.includes("get_list_invoices")) {
      queriesGet.push(u);
      return new Response(
        JSON.stringify({
          success: true,
          invoices: [[{
            document: "FACTURA",
            invoice_number: "000015",
            control_number: "00-00000099",
            invoice_pdf: "https://calidad.cgimprenta.digital/readonly/export_pdf/mock-99",
          }]],
        }),
        { status: 200 }
      );
    }
    throw new Error(`URL inesperada: ${u}`);
  };
  await db
    .prepare(
      `INSERT INTO clientes (id, rif_cedula, nombre_apellido, direccion, whatsapp, email) VALUES (1, 'J-50012345-6', 'Cli', 'CCS', '04141234567', 'c@ejemplo.invalid')`
    )
    .run();
  await db
    .prepare(
      `INSERT INTO documentos (id, tipo, estado, modo, medio, numero, control_interno, cliente_id, fecha_emision, subtotal_usd, iva_usd, total_usd, subtotal_bs, iva_bs, total_bs, tasa_e8)
       VALUES (15, 'FACTURA', 'EMITIDO', 'REAL', 'IMPRENTA_DIGITAL', 15, 15, 1, '2026-12-13', 200, 32, 232, 10000, 1600, 11600, 5000000000)`
    )
    .run();

  const resRecup = await enviarDocumentoCg(
    db,
    { MASTER_KEY: "llave_maestra_sintetica_cg" },
    cfg,
    basePayload({ documento_id: 15, numero: 15 }),
    "idem-15",
    fetchDup
  );
  assert.equal(resRecup.ok, true);
  assert.equal(resRecup.control_fiscal, "00-00000099");
  assert.ok(queriesGet.some((u) => u.includes("numeroDeFactura=000015")));
});

test("v6.0.12 Etapa 1 (5): TFHKA Retención IVA Tipo 05 (multilínea + NC negativa) y Retención ISLR Tipo 06 (4 decimales + TipoComprobante + [0128])", () => {
  // Tipo 05 multilínea (gravado + exento) y Nota de Crédito negativa con Fafectada
  const retIva = construirComprobanteRetencionIvaTfhka({
    numero: 12,
    numero_comprobante: "20261200000012",
    fecha_emision: "2026-12-13",
    sujeto_rif: "J-40099887-1",
    sujeto_nombre: "Proveedor Uno C.A.",
    factura_fecha: "2026-12-10",
    factura_numero: 300,
    factura_control: "00-00000300",
    factura_tipo_documento: "02",
    es_negativo: true,
    factura_afectada_nc: "00000250",
    monto_total_bs: 15600,
    monto_exento_bs: 4000,
    base_imponible_bs: 10000,
    alicuota_iva_cent: 1600,
    porcentaje_retencion_cent: 7500,
    monto_iva_bs: 1600,
    monto_retenido_bs: 1200,
    detalles: [
      {
        fecha_documento: "2026-12-10",
        tipo_documento: "02",
        numero_documento: 300,
        numero_control: "00-00000300",
        monto_total_bs: 11600,
        monto_exento_bs: 0,
        base_imponible_bs: 10000,
        alicuota_iva_cent: 1600,
        porcentaje_retencion_cent: 7500,
        monto_iva_bs: 1600,
        monto_retenido_bs: 1200,
        factura_afectada_nc: "00000250",
      },
      {
        fecha_documento: "2026-12-10",
        tipo_documento: "02",
        numero_documento: 300,
        numero_control: "00-00000300",
        monto_total_bs: 4000,
        monto_exento_bs: 4000,
        base_imponible_bs: 0,
        alicuota_iva_cent: 0,
        porcentaje_retencion_cent: 7500,
        monto_iva_bs: 0,
        monto_retenido_bs: 0,
      },
    ],
  });
  const doc05 = retIva.DocumentoElectronico as any;
  assert.equal(doc05.Encabezado.TotalesRetencion.EsNegativo, true);
  assert.equal(doc05.DetallesRetencion.length, 2);
  assert.equal(doc05.DetallesRetencion[0].TipoDocumento, "02");
  assert.deepEqual(doc05.DetallesRetencion[0].InfoAdicionalItem, [{ Campo: "Fafectada", Valor: "00000250" }]);
  assert.equal(doc05.DetallesRetencion[1].MontoExento, "40.00");

  // Tipo 06 ISLR con sustraendo (TipoComprobante "2") y porcentaje fraccionario 1.50% -> "0.0150"
  const islrSust = construirComprobanteRetencionIslrTfhka({
    numero: 8,
    numero_comprobante: "20261200000008",
    fecha_emision: "2026-12-13",
    sujeto_rif: "V-15223344",
    sujeto_nombre: "Profesional Natural",
    factura_fecha: "2026-12-12",
    factura_numero: 45,
    factura_control: "00-00000045",
    monto_total_bs: 100000,
    base_imponible_bs: 100000,
    porcentaje_retencion_cent: 150, // 1.5%
    sustraendo_bs: 3583,
    monto_retenido_bs: 0,
  });
  const tot06 = (islrSust.DocumentoElectronico as any).Encabezado.TotalesRetencion;
  const det06 = (islrSust.DocumentoElectronico as any).DetallesRetencion[0];
  assert.equal(tot06.TipoComprobante, "2");
  assert.equal(det06.PorcentajeRetencion, "0.0150");
  // Regla [0128]: campos prohibidos no deben aparecer
  assert.equal("TotalIVA" in tot06, false);
  assert.equal("TotalRetenido" in tot06, false);
  assert.equal("MontoExento" in det06, false);
  assert.equal("Porcentaje" in det06, false);

  // Tipo 06 sin sustraendo -> TipoComprobante "1" y 4.56% -> "0.0456"
  const islrSinSust = construirComprobanteRetencionIslrTfhka({
    numero: 9,
    numero_comprobante: "20261200000009",
    fecha_emision: "2026-12-13",
    sujeto_rif: "J-40011223-4",
    sujeto_nombre: "Consultora S.A.",
    factura_fecha: "2026-12-12",
    factura_numero: 46,
    factura_control: "00-00000046",
    monto_total_bs: 100000,
    base_imponible_bs: 100000,
    porcentaje_retencion_cent: 456,
    sustraendo_bs: 0,
    monto_retenido_bs: 4560,
  });
  assert.equal((islrSinSust.DocumentoElectronico as any).Encabezado.TotalesRetencion.TipoComprobante, "1");
  assert.equal((islrSinSust.DocumentoElectronico as any).DetallesRetencion[0].PorcentajeRetencion, "0.0456");
});

test("v6.0.12 Etapa 1 (6): Sucursal CG (300 car.) en /api/sistema/imprenta y respuesta imprenta_aviso en NC y ND + UI factura/medio", async () => {
  const { db, env, jar } = await prepararEmpresaCg();

  // Guardar configuración CG con sucursal larga (>10 caracteres, hasta 300)
  const sucursalLarga = "Sucursal Este #4 & Valencia (Piso 2)";
  const resCfg = await reqJson(env, jar, "/api/sistema/imprenta", "POST", {
    proveedor_tipo: "CG_IMPRENTA",
    proveedor: "CG La Imprenta Digital, C.A.",
    url: "https://produccion.cgimprenta.digital/",
    usuario: "usuario_cg_test",
    clave: "ClaveCgTest2026!",
    ambiente: "PRODUCCION",
    serie: "A",
    sucursal: `<b>${sucursalLarga}</b>`,
    password: CLAVE_TEST,
    confirmo: true,
  });
  assert.equal(resCfg.status, 200, JSON.stringify(resCfg.data));
  const rowSuc = await db.prepare(`SELECT valor FROM integraciones WHERE clave = 'imprenta_sucursal'`).first<{ valor: string }>();
  assert.equal(rowSuc?.valor, sucursalLarga.toUpperCase());

  // Crear cliente y borrador de factura
  const cli = await reqJson(env, jar, "/api/clientes", "POST", {
    rif_cedula: "J-50088990-1",
    nombre_apellido: "Cliente NC ND C.A.",
    direccion: "Caracas",
    whatsapp: "04141112233",
    email: "cli-ncnd@ejemplo.invalid",
  });
  assert.equal(cli.status, 200, JSON.stringify(cli.data));

  const bor = await reqJson(env, jar, "/api/documentos", "POST", {
    tipo: "FACTURA",
    cliente_id: cli.data.id,
    condicion: "CONTADO",
    lineas: [{ tipo: "SERVICIO", descripcion: "Consultoría mensual", cantidad: "1", precio_usd: "100.00", alicuota_iva: 16 }],
  });
  assert.equal(bor.status, 200, JSON.stringify(bor.data));

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (u.includes("create_token_authenticator")) {
      return new Response(JSON.stringify({ success: true, token: "jwt-e2e-v6012-1234567890" }), { status: 200 });
    }
    if (u.includes("add_list_invoice")) {
      return new Response(
        JSON.stringify({
          success: true,
          invoice_errors: [],
          invoice_list_success: [{
            invoice_number: "000001",
            control_number: "00-00000101",
            invoice_pdf: "https://produccion.cgimprenta.digital/readonly/export_pdf/fac-101",
          }],
        }),
        { status: 200 }
      );
    }
    if (u.includes("add_credit_note_with_products")) {
      return new Response(JSON.stringify({ success: false, message: "Error simulado en Imprenta para NC" }), { status: 500 });
    }
    if (u.includes("add_debit_note")) {
      return new Response(
        JSON.stringify({
          success: true,
          debit_note_list_success: [{
            control_number: "00-00000102",
            debit_note_pdf: "https://produccion.cgimprenta.digital/readonly/export_pdf/nd-102",
          }],
        }),
        { status: 200 }
      );
    }
    throw new Error(`Fetch inesperado en test E2E: ${u}`);
  }) as typeof fetch;

  try {
    const emFac = await reqJson(env, jar, `/api/documentos/${bor.data.id}/emitir`, "POST", {});
    assert.equal(emFac.status, 200, JSON.stringify(emFac.data));
    assert.equal(emFac.data.control_fiscal, "00-00000101");
    const facId = bor.data.id;

    // NC con fallo en Imprenta -> emite local pero devuelve imprenta_aviso claro para mostrar en UI
    const ncRes = await reqJson(env, jar, `/api/documentos/${facId}/devolver`, "POST", {
      motivo: "Devolución parcial de prueba Etapa 1",
      lineas: [{ orden: 1, cantidad: "0.5" }],
      usar_tasa_factura: true,
    });
    assert.equal(ncRes.status, 200, JSON.stringify(ncRes.data));
    assert.equal(ncRes.data.ok, true);
    assert.ok(typeof ncRes.data.imprenta_aviso === "string" && ncRes.data.imprenta_aviso.length > 0, "NC debe devolver imprenta_aviso si CG falla");

    // ND con éxito en Imprenta -> devuelve imprenta_pdf_url y registra auditoría FISCAL_IMPRENTA_AUTO
    const ndRes = await reqJson(env, jar, `/api/documentos/${facId}/nota-debito`, "POST", {
      motivo: "Cargo adicional de prueba Etapa 1",
      lineas: [{ tipo: "SERVICIO", descripcion: "Recargo flete", cantidad: "1", precio_usd: "10.00", alicuota_iva: 16 }],
      usar_tasa_factura: true,
    });
    assert.equal(ndRes.status, 200, JSON.stringify(ndRes.data));
    assert.equal(ndRes.data.ok, true);
    assert.equal(ndRes.data.control_fiscal, "00-00000102");
    assert.equal(ndRes.data.imprenta_pdf_url, "https://produccion.cgimprenta.digital/readonly/export_pdf/nd-102");
    const audNd = await db
      .prepare(`SELECT accion, detalle FROM auditoria WHERE accion = 'FISCAL_IMPRENTA_AUTO' AND detalle LIKE '%00-00000102%'`)
      .first<{ accion: string; detalle: string }>();
    assert.ok(audNd, "Debe registrar auditoría FISCAL_IMPRENTA_AUTO al sellar ND en Imprenta");
  } finally {
    globalThis.fetch = origFetch;
  }

  // Verificar que factura.js muestra imprenta_aviso en devolver-form y nd-form y medio.js expone #imp-sucursal-box para CG y HKA
  const facJs = fs.readFileSync(path.resolve("public/factura.js"), "utf8");
  const medioJs = fs.readFileSync(path.resolve("public/medio.js"), "utf8");
  const inqJs = fs.readFileSync(path.resolve("public/inquilinos.js"), "utf8");
  assert.match(facJs, /r\?\.imprenta_aviso/);
  assert.match(medioJs, /id="imp-sucursal-box"/);
  assert.match(medioJs, /Sucursal CG/);
  assert.match(inqJs, /Sucursal CG \(opc\. — máx\. 300 car\.\)/);
});
