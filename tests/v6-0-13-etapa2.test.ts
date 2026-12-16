import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import app from "../src/index";
import { crearBaseDatosD1 } from "./d1";

const CLAVE_ETAPA2 = "ClaveEtapa2V6013!";
const PDF_MINIMO = new TextEncoder().encode("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");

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
  const ctype = (res.headers.get("content-type") || "").toLowerCase();
  if (ctype.includes("application/pdf")) {
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { status: res.status, data: null as any, bytes, headers: res.headers };
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data, bytes: null as Uint8Array | null, headers: res.headers };
}

async function prepararEmpresa(opts: {
  tipo?: "FORMAL" | "ORDINARIO" | "ESPECIAL";
  medio?: "APP_SENIAT" | "IMPRENTA_DIGITAL";
} = {}) {
  const db = crearBaseDatosD1(":memory:");
  const emailAdmin = "admin-etapa2@ejemplo.invalid";
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY: "llave_maestra_sintetica_v6013_etapa2",
    SUPER_ADMIN_EMAIL: emailAdmin,
  };
  const jar: Record<string, string> = {};
  const inst = await reqJson(env, jar, "/api/instalar", "POST", {
    nombre: "COMERCIAL ETAPA DOS C.A.",
    rif: "J-50061300-1",
    direccion: "Av. Francisco de Miranda, Caracas",
    telefono: "0414-0006013",
    email: emailAdmin,
    tipo_contribuyente: opts.tipo ?? "ESPECIAL",
    medio_facturacion: opts.medio ?? "IMPRENTA_DIGITAL",
    clave: CLAVE_ETAPA2,
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.data));
  await db
    .prepare(`UPDATE perfil_emisor SET tasa_bcv = '50.00', tasa_bcv_fecha = ? WHERE id = 1`)
    .bind(new Date().toISOString())
    .run();
  return { db, env, jar };
}

async function configurarImprenta(
  env: Record<string, unknown>,
  jar: Record<string, string>,
  proveedorTipo: "CG_IMPRENTA" | "THE_FACTORY_HKA"
) {
  const esTfhka = proveedorTipo === "THE_FACTORY_HKA";
  const res = await reqJson(env, jar, "/api/sistema/imprenta", "POST", {
    proveedor_tipo: proveedorTipo,
    proveedor: esTfhka ? "The Factory HKA Venezuela, C.A." : "CG La Imprenta Digital, C.A.",
    url: esTfhka ? "https://emisionv2.thefactoryhka.com.ve/" : "https://produccion.cgimprenta.digital/",
    usuario: esTfhka ? "usuario_tfhka_etapa2" : "usuario_cg_etapa2",
    clave: "ClaveImprentaEtapa2!",
    ambiente: "PRODUCCION",
    serie: esTfhka ? "" : "A",
    sucursal: esTfhka ? "" : "Principal",
    password: CLAVE_ETAPA2,
    confirmo: true,
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
}

test("v6.0.13 Etapa 2 (1): Retenciones IVA e ISLR vía Imprenta Digital (CG + TFHKA), reintento tras fallo, descarga PDF oficial y anulación", async () => {
  // Parte A: CG La Imprenta Digital (fallo inicial + reintento exitoso + PDF + anulación)
  const cg = await prepararEmpresa({ tipo: "ESPECIAL", medio: "IMPRENTA_DIGITAL" });
  await configurarImprenta(cg.env, cg.jar, "CG_IMPRENTA");

  const provCg = await reqJson(cg.env, cg.jar, "/api/proveedores", "POST", {
    rif: "J-30112233-4",
    nombre: "PROVEEDOR CG SERVICIOS C.A.",
    direccion: "Valencia, Carabobo",
    whatsapp: "04141112200",
    email: "provcg@ejemplo.invalid",
  });
  assert.equal(provCg.status, 200, JSON.stringify(provCg.data));

  const hoy = new Date().toISOString().slice(0, 10);
  const compCg = await reqJson(cg.env, cg.jar, "/api/compras", "POST", {
    fecha: hoy,
    proveedor_id: provCg.data.id,
    proveedor_rif: "J-30112233-4",
    proveedor_nombre: "PROVEEDOR CG SERVICIOS C.A.",
    factura_numero: "F-000451",
    control_numero: "00-00000451",
    tipo_documento: "FACTURA",
    tipo_gasto: "GASTO_OPERATIVO",
    credito_fiscal: "TOTAL",
    lineas: [{ descripcion: "Servicio de soporte", cantidad: "1", costo_usd: "100.00", alicuota_iva: 16 }],
  });
  assert.equal(compCg.status, 200, JSON.stringify(compCg.data));
  const compraCgId = compCg.data.id;

  const origFetch = globalThis.fetch;
  let fallarRetIva = true;
  let llamoCancelRet = false;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (u.includes("create_token_authenticator")) {
      return new Response(JSON.stringify({ success: true, token: "jwt-cg-etapa2" }), { status: 200 });
    }
    if (u.includes("add_retention_iva")) {
      if (fallarRetIva) {
        return new Response(JSON.stringify({ success: false, message: "Timeout temporal en CG Retencion IVA" }), { status: 500 });
      }
      return new Response(
        JSON.stringify({
          success: true,
          retention_list_success: [
            {
              control_number: "00-00009001",
              retention_pdf: "https://produccion.cgimprenta.digital/readonly/export_pdf/ret-iva-9001",
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (u.includes("add_retention_islr")) {
      return new Response(
        JSON.stringify({
          success: true,
          retention_list_success: [
            {
              control_number: "00-00009002",
              retention_pdf: "https://produccion.cgimprenta.digital/readonly/export_pdf/ret-islr-9002",
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (u.includes("cancel_retention")) {
      llamoCancelRet = true;
      return new Response(JSON.stringify({ success: true, message: "Retención anulada en CG" }), { status: 200 });
    }
    if (u.includes("/readonly/export_pdf/ret-iva-9001")) {
      return new Response(PDF_MINIMO, {
        status: 200,
        headers: { "Content-Type": "application/pdf" },
      });
    }
    throw new Error(`Fetch inesperado CG: ${u}`);
  }) as typeof fetch;

  try {
    // 1) Retención IVA con fallo inicial -> crea local con imprenta_estado = PENDIENTE e imprenta_aviso
    const retIva1 = await reqJson(cg.env, cg.jar, `/api/compras/${compraCgId}/retenciones`, "POST", {
      tipo_impuesto: "IVA",
      porcentaje: 75,
      fecha_retencion: hoy,
    });
    assert.equal(retIva1.status, 200, JSON.stringify(retIva1.data));
    assert.ok(retIva1.data.imprenta_aviso, "Debe informar imprenta_aviso cuando falla el timbrado automático");
    assert.equal(retIva1.data.retencion.imprenta_estado, "PENDIENTE");
    assert.equal(retIva1.data.retencion.control_fiscal, null);
    const retIvaId = retIva1.data.retencion.id;

    // 2) Reintento exitoso -> sella control_fiscal y URL oficial
    fallarRetIva = false;
    const reint = await reqJson(cg.env, cg.jar, `/api/compras/retenciones/${retIvaId}/imprenta-reintentar`, "POST", {});
    assert.equal(reint.status, 200, JSON.stringify(reint.data));
    assert.equal(reint.data.retencion.control_fiscal, "00-00009001");
    assert.equal(reint.data.retencion.imprenta_estado, "EMITIDA_OK");

    // 3) Descarga de PDF oficial de Imprenta Digital
    const pdfRes = await reqJson(cg.env, cg.jar, `/api/compras/retenciones/${retIvaId}/imprenta-pdf?descarga=1`);
    assert.equal(pdfRes.status, 200);
    assert.ok(pdfRes.bytes && pdfRes.bytes.byteLength > 10);
    assert.equal(new TextDecoder().decode(pdfRes.bytes.slice(0, 5)), "%PDF-");

    // 4) Retención ISLR sellada automáticamente en CG + anulación invocando cancel_retention
    const retIslr = await reqJson(cg.env, cg.jar, `/api/compras/${compraCgId}/retenciones`, "POST", {
      tipo_impuesto: "ISLR",
      concepto_codigo: "053",
      porcentaje: 2,
      fecha_retencion: hoy,
    });
    assert.equal(retIslr.status, 200, JSON.stringify(retIslr.data));
    assert.equal(retIslr.data.retencion.control_fiscal, "00-00009002");
    assert.equal(retIslr.data.retencion.imprenta_estado, "EMITIDA_OK");

    const anul = await reqJson(cg.env, cg.jar, `/api/compras/retenciones/${retIslr.data.retencion.id}/anular`, "POST", {
      motivo: "Error en concepto ISLR durante prueba",
    });
    assert.equal(anul.status, 200, JSON.stringify(anul.data));
    assert.equal(llamoCancelRet, true, "Anular retención sellada debe notificar cancel_retention en CG");
  } finally {
    globalThis.fetch = origFetch;
  }

  // Parte B: The Factory HKA (Retención IVA tipo 05 + descarga PDF vía DescargaArchivo)
  const hka = await prepararEmpresa({ tipo: "ESPECIAL", medio: "IMPRENTA_DIGITAL" });
  await configurarImprenta(hka.env, hka.jar, "THE_FACTORY_HKA");
  const provHka = await reqJson(hka.env, hka.jar, "/api/proveedores", "POST", {
    rif: "J-30998877-1",
    nombre: "PROVEEDOR TFHKA C.A.",
    direccion: "Barquisimeto, Lara",
    whatsapp: "04149988771",
    email: "provtfhka@ejemplo.invalid",
  });
  assert.equal(provHka.status, 200, JSON.stringify(provHka.data));

  const compHka = await reqJson(hka.env, hka.jar, "/api/compras", "POST", {
    fecha: hoy,
    proveedor_id: provHka.data.id,
    proveedor_rif: "J-30998877-1",
    proveedor_nombre: "PROVEEDOR TFHKA C.A.",
    factura_numero: "000881",
    control_numero: "00-00000881",
    tipo_documento: "FACTURA",
    tipo_gasto: "GASTO_OPERATIVO",
    credito_fiscal: "TOTAL",
    lineas: [{ descripcion: "Honorarios técnicos", cantidad: "1", costo_usd: "40.00", alicuota_iva: 16 }],
  });
  assert.equal(compHka.status, 200, JSON.stringify(compHka.data));

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (u.includes("Autenticacion")) {
      return new Response(JSON.stringify({ token: "jwt-tfhka-etapa2", expiracion: new Date(Date.now() + 3600_000).toISOString() }), { status: 200 });
    }
    if (u.includes("Emision")) {
      return new Response(
        JSON.stringify({
          codigo: "200",
          mensaje: "Emitido",
          resultado: { numeroControl: "00-00007701", transaccionId: "TX7701" },
        }),
        { status: 200 }
      );
    }
    if (u.includes("DescargaArchivo")) {
      return new Response(PDF_MINIMO, { status: 200, headers: { "Content-Type": "application/pdf" } });
    }
    throw new Error(`Fetch inesperado TFHKA: ${u}`);
  }) as typeof fetch;

  try {
    const retHka = await reqJson(hka.env, hka.jar, `/api/compras/${compHka.data.id}/retenciones`, "POST", {
      tipo_impuesto: "IVA",
      porcentaje: 100,
      fecha_retencion: hoy,
    });
    assert.equal(retHka.status, 200, JSON.stringify(retHka.data));
    assert.equal(retHka.data.retencion.control_fiscal, "00-00007701");

    const pdfHka = await reqJson(hka.env, hka.jar, `/api/compras/retenciones/${retHka.data.retencion.id}/imprenta-pdf`);
    assert.equal(pdfHka.status, 200);
    assert.equal(new TextDecoder().decode(pdfHka.bytes!.slice(0, 5)), "%PDF-");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("v6.0.13 Etapa 2 (2): Guías de Despacho y Órdenes de Entrega (CRUD, Imprenta CG+TFHKA, enlace Factura->Guía e inmutabilidad SQLite)", async () => {
  const cg = await prepararEmpresa({ tipo: "ESPECIAL", medio: "IMPRENTA_DIGITAL" });
  await configurarImprenta(cg.env, cg.jar, "CG_IMPRENTA");

  const cli = await reqJson(cg.env, cg.jar, "/api/clientes", "POST", {
    rif_cedula: "J-40123456-7",
    nombre_apellido: "DISTRIBUIDORA NORTE C.A.",
    direccion: "Av. Bolívar Norte, Valencia",
    whatsapp: "04145556677",
    email: "norte@ejemplo.invalid",
  });
  assert.equal(cli.status, 200, JSON.stringify(cli.data));

  const prod = await reqJson(cg.env, cg.jar, "/api/catalogo", "POST", {
    codigo: "EQ-200",
    tipo: "PRODUCTO",
    nombre: "Bomba Centrífuga 2HP",
    precio_usd: "120.00",
    alicuota_iva: 16,
  });
  assert.equal(prod.status, 200, JSON.stringify(prod.data));

  const origFetch = globalThis.fetch;
  let fallarGuia = true;
  let llamoCancelGuia = false;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (u.includes("create_token_authenticator")) {
      return new Response(JSON.stringify({ success: true, token: "jwt-cg-guias" }), { status: 200 });
    }
    if (u.includes("add_list_dispatch_guide")) {
      if (fallarGuia) {
        return new Response(JSON.stringify({ success: false, message: "Error temporal guía CG" }), { status: 500 });
      }
      return new Response(
        JSON.stringify({
          success: true,
          dispatch_guide_list_success: [
            {
              control_number: "00-00008101",
              dispatch_guide_pdf: "https://produccion.cgimprenta.digital/readonly/export_pdf/guia-8101",
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (u.includes("add_list_delivery")) {
      return new Response(
        JSON.stringify({
          success: true,
          delivery_list_success: [
            {
              control_number: "00-00008102",
              delivery_pdf: "https://produccion.cgimprenta.digital/readonly/export_pdf/entrega-8102",
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (u.includes("add_list_invoice")) {
      return new Response(
        JSON.stringify({
          success: true,
          invoice_list_success: [
            {
              invoice_number: "000001",
              control_number: "00-00008103",
              invoice_pdf: "https://produccion.cgimprenta.digital/readonly/export_pdf/fac-8103",
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (u.includes("cancel_invoice")) {
      llamoCancelGuia = true;
      return new Response(JSON.stringify({ success: true, message: "Anulado en CG" }), { status: 200 });
    }
    if (u.includes("/readonly/export_pdf/guia-8101")) {
      return new Response(PDF_MINIMO, { status: 200, headers: { "Content-Type": "application/pdf" } });
    }
    throw new Error(`Fetch inesperado en guías: ${u}`);
  }) as typeof fetch;

  try {
    // 1) Crear Guía de Despacho independiente (falla 1er intento -> reintenta OK -> PDF oficial)
    const gRes = await reqJson(cg.env, cg.jar, "/api/guias", "POST", {
      tipo_entrega: "GUIA_DESPACHO",
      cliente_id: cli.data.id,
      origen: "Almacén Central Caracas",
      destino: "Valencia, Edo. Carabobo",
      motivo_traslado: "Despacho de pedido",
      vehiculo_tipo: "Camión 350",
      vehiculo_placa: "A11BB22",
      conductor_nombre: "Pedro Chofer",
      conductor_rif: "V-18223344",
      lineas: [{ catalogo_id: prod.data.id, descripcion: "Bomba Centrífuga 2HP", cantidad: "2", precio_usd: "120.00", alicuota_iva: 16 }],
    });
    assert.equal(gRes.status, 200, JSON.stringify(gRes.data));
    assert.ok(gRes.data.imprenta_aviso);
    assert.equal(gRes.data.guia.imprenta_estado, "PENDIENTE");
    const guiaId = gRes.data.guia.id;

    fallarGuia = false;
    const reintGuia = await reqJson(cg.env, cg.jar, `/api/guias/${guiaId}/imprenta-reintentar`, "POST", {});
    assert.equal(reintGuia.status, 200, JSON.stringify(reintGuia.data));
    assert.equal(reintGuia.data.guia.control_fiscal, "00-00008101");

    const pdfGuia = await reqJson(cg.env, cg.jar, `/api/guias/${guiaId}/imprenta-pdf`);
    assert.equal(pdfGuia.status, 200);
    assert.equal(new TextDecoder().decode(pdfGuia.bytes!.slice(0, 5)), "%PDF-");

    // 2) Crear Factura vinculada a la Guía (guia_despacho_id) -> debe guardarse y exponerse en GET /api/documentos/:id
    const bor = await reqJson(cg.env, cg.jar, "/api/documentos", "POST", {
      tipo: "FACTURA",
      cliente_id: cli.data.id,
      condicion: "CONTADO",
      guia_despacho_id: guiaId,
      lineas: [{ catalogo_id: prod.data.id, tipo: "PRODUCTO", descripcion: "Bomba Centrífuga 2HP", cantidad: "2", precio_usd: "120.00", alicuota_iva: 16 }],
    });
    assert.equal(bor.status, 200, JSON.stringify(bor.data));

    const emFac = await reqJson(cg.env, cg.jar, `/api/documentos/${bor.data.id}/emitir`, "POST", {});
    assert.equal(emFac.status, 200, JSON.stringify(emFac.data));
    const facVer = await reqJson(cg.env, cg.jar, `/api/documentos/${bor.data.id}`);
    assert.equal(facVer.status, 200);
    assert.ok(facVer.data.guia_despacho, "La factura debe devolver la guía vinculada");
    assert.equal(facVer.data.guia_despacho.guia_despacho_id, guiaId);

    // 3) Orden de Entrega vinculada a factura emitida + trigger de inmutabilidad en guias_despacho REAL
    const ord = await reqJson(cg.env, cg.jar, "/api/guias", "POST", {
      tipo_entrega: "ORDEN_ENTREGA",
      documento_id: bor.data.id,
      origen: "Almacén Central Caracas",
      destino: "Valencia, Edo. Carabobo",
    });
    assert.equal(ord.status, 200, JSON.stringify(ord.data));
    assert.equal(ord.data.guia.control_fiscal, "00-00008102");
    assert.equal(ord.data.guia.documento_id, bor.data.id);

    // Inmutabilidad SQLite: no se puede borrar ni modificar origen de guía emitida en REAL
    await assert.rejects(async () => {
      await cg.db.prepare(`DELETE FROM guias_despacho WHERE id = ?`).bind(guiaId).run();
    }, /no se puede borrar, solo anular/i);
    await assert.rejects(async () => {
      await cg.db.prepare(`UPDATE guias_despacho SET origen = 'Alterado' WHERE id = ?`).bind(guiaId).run();
    }, /solo se puede anular/i);

    // Anulación de la orden -> invoca cancel_invoice en CG
    const anulOrd = await reqJson(cg.env, cg.jar, `/api/guias/${ord.data.guia.id}/anular`, "POST", {
      motivo: "Cambio de destinatario antes del despacho",
    });
    assert.equal(anulOrd.status, 200, JSON.stringify(anulOrd.data));
    assert.equal(llamoCancelGuia, true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("v6.0.13 Etapa 2 (3): Contingencia SNAT/2026/00093 (talonario sin tocar correlativos digitales, PDF día siguiente, Formal vs Especial, Libro de Ventas y triggers)", async () => {
  const ayer = new Date(Date.now() - 2 * 86400_000).toISOString().slice(0, 10);
  const hoy = new Date().toISOString().slice(0, 10);

  // Parte A: Contribuyente Formal (solo exento 0%, prohíbe IVA e IGTF)
  const formal = await prepararEmpresa({ tipo: "FORMAL", medio: "APP_SENIAT" });
  const failFormal = await reqJson(formal.env, formal.jar, "/api/contingencia", "POST", {
    tipo_documento: "FACTURA",
    numero_talonario: "000001",
    control_talonario: "00-0001001",
    fecha_emision: ayer,
    hora_emision: "09:15",
    cliente_rif: "V-15223344",
    cliente_nombre: "Cliente Formal Contingencia",
    motivo_contingencia: "Falla eléctrica en zona comercial",
    lineas: [{ tipo: "SERVICIO", descripcion: "Soporte", cantidad: "1", precio_usd: "20.00", alicuota_iva: 16 }],
  });
  assert.equal(failFormal.status, 400);

  // Parte B: Contribuyente Especial (IVA + IGTF + no tocar contadores digitales + Libro de Ventas + PDF vencido/enviado)
  const esp = await prepararEmpresa({ tipo: "ESPECIAL", medio: "APP_SENIAT" });
  const contAntes = await esp.db
    .prepare(`SELECT clave, valor FROM contadores WHERE clave IN ('FACTURA:REAL', 'NOTA_CREDITO:REAL', 'NOTA_DEBITO:REAL')`)
    .all<{ clave: string; valor: number }>();

  const facCont = await reqJson(esp.env, esp.jar, "/api/contingencia", "POST", {
    tipo_documento: "FACTURA",
    numero_talonario: "TAL-0001",
    control_talonario: "00-0099001",
    fecha_emision: ayer,
    hora_emision: "10:40",
    cliente_rif: "J-50112233-4",
    cliente_nombre: "IMPORTADORA CONTINGENCIA C.A.",
    tasa_bcv: "50.00",
    aplica_igtf: true,
    motivo_contingencia: "Interrupción eléctrica sectorial",
    lineas: [{ tipo: "SERVICIO", descripcion: "Consultoría de emergencia", cantidad: "1", precio_usd: "100.00", alicuota_iva: 16 }],
  });
  assert.equal(facCont.status, 200, JSON.stringify(facCont.data));
  assert.equal(facCont.data.documento.pdf_vencido, true, "Un registro de hace 2 días sin enviar PDF debe venir vencido");
  assert.ok(facCont.data.documento.igtf_bs > 0);
  const contDocId = facCont.data.documento.id;

  // Duplicado del mismo tipo y numero_talonario debe devolver 409
  const dup = await reqJson(esp.env, esp.jar, "/api/contingencia", "POST", {
    tipo_documento: "FACTURA",
    numero_talonario: "TAL-0001",
    control_talonario: "00-0099002",
    fecha_emision: hoy,
    cliente_rif: "J-50112233-4",
    cliente_nombre: "IMPORTADORA CONTINGENCIA C.A.",
    motivo_contingencia: "Intento duplicado",
    lineas: [{ tipo: "SERVICIO", descripcion: "Otro", cantidad: "1", precio_usd: "10.00", alicuota_iva: 0 }],
  });
  assert.equal(dup.status, 409);

  // Correlativos digitales permanecen exactamente intactos
  const contDespues = await esp.db
    .prepare(`SELECT clave, valor FROM contadores WHERE clave IN ('FACTURA:REAL', 'NOTA_CREDITO:REAL', 'NOTA_DEBITO:REAL')`)
    .all<{ clave: string; valor: number }>();
  assert.deepEqual(contDespues.results, contAntes.results, "Contingencia jamás debe incrementar los contadores digitales");

  // /api/estado reporta contingencia_pdf_pendientes = 1 -> al marcar enviado baja a 0
  const est1 = await reqJson(esp.env, esp.jar, "/api/estado");
  assert.equal(est1.status, 200);
  assert.equal(est1.data.contingencia_pdf_pendientes, 1);

  const envPdf = await reqJson(esp.env, esp.jar, `/api/contingencia/${contDocId}/marcar-pdf-enviado`, "POST", {
    referencia: "Enviado por correo institucional",
  });
  assert.equal(envPdf.status, 200, JSON.stringify(envPdf.data));
  assert.equal(envPdf.data.documento.pdf_envio_estado, "ENVIADO");
  assert.equal(envPdf.data.documento.pdf_vencido, false);

  const est2 = await reqJson(esp.env, esp.jar, "/api/estado");
  assert.equal(est2.data.contingencia_pdf_pendientes, 0);

  // Libro de Ventas y Resumen IVA deben reflejar la factura de contingencia marcada con es_contingencia = true
  const mesYm = ayer.slice(0, 7);
  const ventas = await reqJson(esp.env, esp.jar, `/api/informes/ventas?desde=${ayer}&hasta=${hoy}`);
  assert.equal(ventas.status, 200, JSON.stringify(ventas.data));
  const filaCont = (ventas.data.filas || []).find((x: any) => x.es_contingencia);
  assert.ok(filaCont, "El Libro de Ventas debe incluir el documento de contingencia");
  assert.equal(filaCont.numero, "TAL-0001");
  assert.equal(filaCont.control_fiscal, "00-0099001");

  const resIva = await reqJson(esp.env, esp.jar, `/api/informes/resumen-iva?desde=${ayer}&hasta=${hoy}`);
  assert.equal(resIva.status, 200, JSON.stringify(resIva.data));
  assert.ok((resIva.data.total?.debito_bs ?? 0) > 0, "Resumen IVA debe incluir débitos fiscales de contingencia");

  // Trigger SQLite impide borrar o alterar montos de contingencia_documentos
  await assert.rejects(async () => {
    await esp.db.prepare(`DELETE FROM contingencia_documentos WHERE id = ?`).bind(contDocId).run();
  }, /no se puede borrar, solo anular/i);
  await assert.rejects(async () => {
    await esp.db.prepare(`UPDATE contingencia_documentos SET total_bs = 999 WHERE id = ?`).bind(contDocId).run();
  }, /solo se puede marcar PDF enviado o anular/i);

  // NC en contingencia también se registra y se puede anular
  const ncCont = await reqJson(esp.env, esp.jar, "/api/contingencia", "POST", {
    tipo_documento: "NOTA_CREDITO",
    numero_talonario: "NC-TAL-01",
    control_talonario: "00-0099003",
    fecha_emision: hoy,
    cliente_rif: "J-50112233-4",
    cliente_nombre: "IMPORTADORA CONTINGENCIA C.A.",
    motivo_contingencia: "Devolución durante falla eléctrica",
    lineas: [{ tipo: "SERVICIO", descripcion: "Ajuste", cantidad: "1", precio_usd: "10.00", alicuota_iva: 16 }],
  });
  assert.equal(ncCont.status, 200, JSON.stringify(ncCont.data));
  const anulCont = await reqJson(esp.env, esp.jar, `/api/contingencia/${ncCont.data.documento.id}/anular`, "POST", {
    motivo: "Error de transcripción en talonario físico",
  });
  assert.equal(anulCont.status, 200, JSON.stringify(anulCont.data));
  assert.equal(anulCont.data.documento.estado, "ANULADO");
});

test("v6.0.13 Etapa 2 (4): Integración Frontend Etapa 2 (guias.js, contingencia.js, pdf.js, compras.js, factura.js, informe-tabla.js, app.js, sw.js)", () => {
  const guiasJs = fs.readFileSync(path.resolve("public/guias.js"), "utf8");
  const contJs = fs.readFileSync(path.resolve("public/contingencia.js"), "utf8");
  const pdfJs = fs.readFileSync(path.resolve("public/pdf.js"), "utf8");
  const comprasJs = fs.readFileSync(path.resolve("public/compras.js"), "utf8");
  const facturaJs = fs.readFileSync(path.resolve("public/factura.js"), "utf8");
  const tablaJs = fs.readFileSync(path.resolve("public/informe-tabla.js"), "utf8");
  const appJs = fs.readFileSync(path.resolve("public/app.js"), "utf8");
  const swJs = fs.readFileSync(path.resolve("public/sw.js"), "utf8");
  const indexHtml = fs.readFileSync(path.resolve("public/index.html"), "utf8");

  assert.match(guiasJs, /export async function vistaGuias\(/);
  assert.match(guiasJs, /estado\.regimen/);
  assert.match(guiasJs, /reg\.cobraIva/);
  assert.match(guiasJs, /imprenta-reintentar/);
  assert.match(guiasJs, /imprenta-pdf/);
  assert.match(guiasJs, /construirPdfGuiaDespacho/);

  assert.match(contJs, /export async function vistaContingencia\(/);
  assert.match(contJs, /estado\.regimen/);
  assert.match(contJs, /reg\.cobraIva/);
  assert.match(contJs, /reg\.cobraIgtf/);
  assert.match(contJs, /SNAT\/2026\/00093/);
  assert.match(contJs, /marcar-pdf-enviado/);

  assert.match(pdfJs, /export async function construirPdfGuiaDespacho\(/);
  assert.match(pdfJs, /export function nombrePdfGuiaDespacho\(/);
  assert.match(pdfJs, /N\.º Control Imprenta/);
  assert.match(pdfJs, /Guía de Despacho/);

  assert.match(comprasJs, /imprenta-reintentar/);
  assert.match(comprasJs, /imprenta-pdf/);
  assert.match(comprasJs, /data-ret-imprenta-pdf/);

  assert.match(facturaJs, /guia_despacho_id/);
  assert.match(facturaJs, /#\/guias\/nuevo\//);
  assert.match(facturaJs, /#\/contingencia/);

  assert.match(tablaJs, /CONTINGENCIA/);
  assert.match(tablaJs, /es_contingencia/);

  assert.match(appJs, /vistaGuias/);
  assert.match(appJs, /vistaContingencia/);
  assert.match(appJs, /inicio-aviso-contingencia-pdf/);
  assert.match(appJs, /seccion === "guias"/);
  assert.match(appJs, /seccion === "contingencia"/);

  assert.match(swJs, /"\/guias\.js"/);
  assert.match(swJs, /"\/contingencia\.js"/);
  assert.match(swJs, /facturaya-shell-v613/);
  assert.match(indexHtml, /"softwareVersion":\s*"6\.0\.13"/);
  assert.match(indexHtml, /\?v=20261214v613/);
});
