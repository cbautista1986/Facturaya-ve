import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import app from "../src/index";
import { crearBaseDatosD1 } from "./d1";
import { fechaCaracas } from "../src/comun";
import {
  alicuotaATipoImpuestoCg,
  construirPayloadFacturaCg,
  construirPayloadNcParcialCg,
  esCgPayloadV2,
  limpiarDocumentoIdentidadCg,
  validarDocumentoIdentidadCg,
  type PayloadImprentaDocumento,
} from "../src/imprenta-cg-payloads";
import { construirDocumentoElectronicoTfhka } from "../src/imprenta-tfhka-payloads";
import {
  CONTROL_FISCAL_FORMATOS_DEFECTO,
  evaluarSaltoSecuenciaControlFiscal,
  evaluarVentanaCorreccionControlFiscal,
  validarFormatoControlFiscal,
} from "../src/reglas-fiscales";

const CLAVE_V614 = "ClaveAjustesV6014!";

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

async function prepararEmpresa(opts: {
  medio?: "APP_SENIAT" | "IMPRENTA_DIGITAL";
  tipo?: "FORMAL" | "ORDINARIO" | "ESPECIAL";
  extraEnv?: Record<string, unknown>;
} = {}) {
  const db = crearBaseDatosD1(":memory:");
  const emailAdmin = "admin-v614@ejemplo.invalid";
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY: "llave_maestra_sintetica_v6014_ajustes",
    SUPER_ADMIN_EMAIL: emailAdmin,
    ...(opts.extraEnv ?? {}),
  };
  const jar: Record<string, string> = {};
  const inst = await reqJson(env, jar, "/api/instalar", "POST", {
    nombre: "COMERCIAL AJUSTES V614 C.A.",
    rif: "J-50061400-1",
    direccion: "Av. Urdaneta, Caracas",
    telefono: "0414-0006014",
    email: emailAdmin,
    tipo_contribuyente: opts.tipo ?? "ESPECIAL",
    medio_facturacion: opts.medio ?? "APP_SENIAT",
    clave: CLAVE_V614,
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.data));
  await db
    .prepare(`UPDATE perfil_emisor SET tasa_bcv = '50.00', tasa_bcv_fecha = ? WHERE id = 1`)
    .bind(new Date().toISOString())
    .run();
  return { db, env, jar, emailAdmin };
}

async function crearClienteYFactura(
  env: Record<string, unknown>,
  jar: Record<string, string>,
  rif = "J-40112233-4",
  opts: { tipo_exencion?: string; alicuota_iva?: number; duplicarLinea?: boolean } = {}
) {
  const cli = await reqJson(env, jar, "/api/clientes", "POST", {
    rif_cedula: rif,
    nombre_apellido: "Cliente Prueba V614 C.A.",
    direccion: "Chacao, Caracas",
    whatsapp: "04141234567",
    email: "cliente614@ejemplo.invalid",
  });
  assert.equal(cli.status, 200, JSON.stringify(cli.data));
  const alic = opts.alicuota_iva ?? 16;
  let catId: number | undefined;
  if (opts.duplicarLinea) {
    const catRes = await reqJson(env, jar, "/api/catalogo", "POST", {
      nombre: "Consultoría administrativa",
      tipo: "SERVICIO",
      precio_usd: "100.00",
      alicuota_iva: alic,
      ...(alic === 0 && opts.tipo_exencion ? { tipo_exencion: opts.tipo_exencion } : {}),
    });
    assert.equal(catRes.status, 200, JSON.stringify(catRes.data));
    catId = Number(catRes.data.id);
  }
  const lineas: any[] = [
    {
      ...(catId ? { catalogo_id: catId } : {}),
      tipo: "SERVICIO",
      descripcion: "Consultoría administrativa",
      cantidad: "1",
      precio_usd: "100.00",
      alicuota_iva: alic,
      ...(alic === 0 && opts.tipo_exencion ? { tipo_exencion: opts.tipo_exencion } : {}),
    },
  ];
  if (opts.duplicarLinea) {
    lineas.push({
      ...(catId ? { catalogo_id: catId } : {}),
      tipo: "SERVICIO",
      descripcion: "Consultoría administrativa",
      cantidad: "2",
      precio_usd: "50.00",
      alicuota_iva: alic,
      ...(alic === 0 && opts.tipo_exencion ? { tipo_exencion: opts.tipo_exencion } : {}),
    });
  }
  const bor = await reqJson(env, jar, "/api/documentos", "POST", {
    tipo: "FACTURA",
    cliente_id: cli.data.id,
    condicion: "CREDITO",
    dias_credito: 15,
    lineas,
  });
  assert.equal(bor.status, 200, JSON.stringify(bor.data));
  return { clienteId: cli.data.id as number, docId: bor.data.id as number };
}

test("v6.0.14 Tarea 3: src/d1.ts eliminado, sin node:sqlite en src/ y sin mención a tsconfig.json en mensajes de runtime", () => {
  const root = process.cwd();
  assert.equal(fs.existsSync(path.join(root, "src", "d1.ts")), false, "src/d1.ts debe haber sido eliminado");

  const cfApi = fs.readFileSync(path.join(root, "src", "cloudflare-api.ts"), "utf8");
  assert.equal(cfApi.includes("tsconfig.json"), false, "cloudflare-api.ts no debe sugerir editar tsconfig.json");

  const archivosSrc: string[] = [];
  const recorrer = (dir: string) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) recorrer(p);
      else if (ent.name.endsWith(".ts")) archivosSrc.push(p);
    }
  };
  recorrer(path.join(root, "src"));
  for (const arch of archivosSrc) {
    const srcTxt = fs.readFileSync(arch, "utf8");
    assert.equal(srcTxt.includes("node:sqlite"), false, `Ningún módulo de src/ debe importar node:sqlite (${arch})`);
  }
});

test("v6.0.14 Tarea 1: validación de formatos configurables, saltos, filtro sin_control y ventana 24h de corrección en APP_SENIAT", async () => {
  // 1) Pure helpers
  assert.equal(validarFormatoControlFiscal("00-00000001", CONTROL_FISCAL_FORMATOS_DEFECTO).ok, true);
  assert.equal(validarFormatoControlFiscal("ABC", CONTROL_FISCAL_FORMATOS_DEFECTO).ok, false);
  const advSalto = evaluarSaltoSecuenciaControlFiscal(
    "00-00000005",
    [{ id: 1, numero: 1, control_fiscal: "00-00000001" }],
    2
  );
  assert.ok(advSalto.length > 0, "Debe advertir salto de secuencia entre 00-00000001 y 00-00000005");
  assert.equal(
    evaluarSaltoSecuenciaControlFiscal(
      "00-00000002",
      [{ id: 1, numero: 1, control_fiscal: "00-00000001" }],
      2
    ).length,
    0
  );

  // 2) Flujo HTTP completo en APP_SENIAT
  const { db, env, jar } = await prepararEmpresa({ medio: "APP_SENIAT", tipo: "ESPECIAL" });

  // Crear un usuario CAJERO para probar RBAC en corrección 24h
  const resCaj = await reqJson(env, jar, "/api/usuarios", "POST", {
    nombre: "Cajero Prueba",
    email: "cajero-v614@ejemplo.invalid",
    rol: "CAJERO",
  });
  assert.equal(resCaj.status, 200, JSON.stringify(resCaj.data));
  const jarCajero: Record<string, string> = {};
  const logCaj = await reqJson(env, jarCajero, "/api/login", "POST", {
    email: "cajero-v614@ejemplo.invalid",
    clave: resCaj.data.clave_temporal,
  });
  assert.equal(logCaj.status, 200, JSON.stringify(logCaj.data));
  // Cambiar clave obligatoria del cajero
  const chgCaj = await reqJson(env, jarCajero, "/api/cuenta/clave", "POST", {
    actual: resCaj.data.clave_temporal,
    nueva: "ClaveCajeroNueva614!",
  });
  assert.equal(chgCaj.status, 200, JSON.stringify(chgCaj.data));

  // Emitir Factura 1 y Factura 2
  const f1 = await crearClienteYFactura(env, jar, "J-40112233-1");
  const em1 = await reqJson(env, jar, `/api/documentos/${f1.docId}/emitir`, "POST", {});
  assert.equal(em1.status, 200, JSON.stringify(em1.data));

  const f2 = await crearClienteYFactura(env, jar, "J-40112233-2");
  const em2 = await reqJson(env, jar, `/api/documentos/${f2.docId}/emitir`, "POST", {});
  assert.equal(em2.status, 200, JSON.stringify(em2.data));

  // /api/estado debe reportar 2 facturas sin N.º de control y GET ?sin_control=1 las lista
  const est0 = await reqJson(env, jar, "/api/estado");
  assert.equal(est0.status, 200);
  assert.equal(est0.data.facturas_sin_control, 2);

  const sinCtrl0 = await reqJson(env, jar, "/api/documentos?tipo=FACTURA&sin_control=1");
  assert.equal(sinCtrl0.status, 200);
  assert.equal(sinCtrl0.data.documentos.length, 2);

  // Formato inválido -> 400
  const badFmt = await reqJson(env, jar, `/api/documentos/${f1.docId}/fiscal`, "POST", { numero: "ABC" });
  assert.equal(badFmt.status, 400, JSON.stringify(badFmt.data));

  // Registro válido -> 200
  const okF1 = await reqJson(env, jar, `/api/documentos/${f1.docId}/fiscal`, "POST", { numero: "00-00000001" });
  assert.equal(okF1.status, 200, JSON.stringify(okF1.data));
  assert.equal(okF1.data.control_fiscal, "00-00000001");

  // Duplicado en f2 -> 409
  const dupF2 = await reqJson(env, jar, `/api/documentos/${f2.docId}/fiscal`, "POST", { numero: "00-00000001" });
  assert.equal(dupF2.status, 409, JSON.stringify(dupF2.data));

  // Salto de secuencia en f2 (00-00000001 -> 00-00000005) -> 200 con advertencias
  const saltoF2 = await reqJson(env, jar, `/api/documentos/${f2.docId}/fiscal`, "POST", { numero: "00-00000005" });
  assert.equal(saltoF2.status, 200, JSON.stringify(saltoF2.data));
  assert.ok(Array.isArray(saltoF2.data.advertencias) && saltoF2.data.advertencias.length > 0);

  // Ahora quedan 0 facturas sin control
  const est1 = await reqJson(env, jar, "/api/estado");
  assert.equal(est1.data.facturas_sin_control, 0);

  // Cajero intenta corregir N.º de control dentro de 24h -> 403
  const corrCaj = await reqJson(env, jarCajero, `/api/documentos/${f2.docId}/fiscal`, "POST", {
    corregir: true,
    numero: "00-00000002",
    motivo: "Intento no autorizado de cajero",
  });
  assert.equal(corrCaj.status, 403, JSON.stringify(corrCaj.data));

  // Admin corrige dentro de 24h sin entrega ni pagos -> 200 + historial append-only + auditoría
  const corrAdmin = await reqJson(env, jar, `/api/documentos/${f2.docId}/fiscal`, "POST", {
    corregir: true,
    numero: "00-00000002",
    motivo: "Error de transcripción del comprobante SENIAT",
  });
  assert.equal(corrAdmin.status, 200, JSON.stringify(corrAdmin.data));
  assert.equal(corrAdmin.data.corregido, true);
  assert.equal(corrAdmin.data.control_anterior, "00-00000005");
  assert.equal(corrAdmin.data.control_fiscal, "00-00000002");

  const detF2 = await reqJson(env, jar, `/api/documentos/${f2.docId}`);
  assert.equal(detF2.status, 200);
  assert.equal(detF2.data.control_fiscal_historial.length, 1);
  assert.equal(detF2.data.control_fiscal_historial[0].control_anterior, "00-00000005");
  assert.equal(detF2.data.control_fiscal_historial[0].control_nuevo, "00-00000002");

  const audCorr = await db
    .prepare(`SELECT COUNT(*) AS n FROM auditoria WHERE accion = 'CONTROL_FISCAL_CORREGIDO'`)
    .first<{ n: number }>();
  assert.equal(Number(audCorr?.n ?? 0), 1);

  // Triggers append-only sobre control_fiscal_historial bloquean UPDATE y DELETE
  await assert.rejects(
    db.prepare(`UPDATE control_fiscal_historial SET motivo = 'Alterado' WHERE documento_id = ?`).bind(f2.docId).run(),
    /inmutable|modificar/i
  );
  await assert.rejects(
    db.prepare(`DELETE FROM control_fiscal_historial WHERE documento_id = ?`).bind(f2.docId).run(),
    /inmutable|eliminar/i
  );

  // Si se registra un pago vigente sobre f2 -> corrección se bloquea con 409
  const pagoF2 = await reqJson(env, jar, "/api/pagos", "POST", {
    documento_id: f2.docId,
    metodo: "TRANSFERENCIA",
    moneda: "USD",
    monto: "10.00",
    referencia: "REF-614",
    confirmar_sin_igtf: true,
  });
  assert.equal(pagoF2.status, 200, JSON.stringify(pagoF2.data));

  const corrTrasPago = await reqJson(env, jar, `/api/documentos/${f2.docId}/fiscal`, "POST", {
    corregir: true,
    numero: "00-00000009",
    motivo: "Corrección después de cobro",
  });
  assert.equal(corrTrasPago.status, 409, JSON.stringify(corrTrasPago.data));

  // Bloqueo tras entrega (entregado_en) y tras >24h incluso en trigger SQLite doc_inmutable
  const f3 = await crearClienteYFactura(env, jar, "J-40112233-3");
  await reqJson(env, jar, `/api/documentos/${f3.docId}/emitir`, "POST", {});
  await reqJson(env, jar, `/api/documentos/${f3.docId}/fiscal`, "POST", { numero: "00-00000003" });

  // Simular entrega al cliente
  await db.prepare(`UPDATE documentos SET entregado_en = datetime('now') WHERE id = ?`).bind(f3.docId).run();
  const corrEntregado = await reqJson(env, jar, `/api/documentos/${f3.docId}/fiscal`, "POST", {
    corregir: true,
    numero: "00-00000004",
    motivo: "Corrección tras entrega",
  });
  assert.equal(corrEntregado.status, 409, JSON.stringify(corrEntregado.data));
  await assert.rejects(
    db.prepare(`UPDATE documentos SET control_fiscal = '00-00000004' WHERE id = ?`).bind(f3.docId).run(),
    /no se puede modificar|inmutable/i
  );

  // Verificar expiración de >24h (pure + trigger SQLite)
  const evalExp = evaluarVentanaCorreccionControlFiscal({
    medio: "APP_SENIAT",
    estado: "EMITIDO",
    control_fiscal: "00-00000006",
    control_fiscal_registrado_en: "2026-12-01T00:00:00Z",
    entregado_en: null,
    tiene_pago_vigente: false,
    tiene_envio_correo: false,
    rol: "ADMIN",
    es_super: false,
    ahora_ms: Date.parse("2026-12-03T00:00:00Z"),
  });
  assert.equal(evalExp.puede_corregir, false);

  // Personalizar formatos en parametros_fiscales y validar FA-000123
  const pfGet = await reqJson(env, jar, "/api/sistema/parametros-fiscales");
  assert.equal(pfGet.status, 200);
  assert.ok(pfGet.data.control_fiscal_formatos.includes("^\\d{2}-\\d{8}$"));

  const pfPut = await reqJson(env, jar, "/api/sistema/parametros-fiscales/control-fiscal-formatos", "PUT", {
    formatos: "^\\d{2}-\\d{8}$\n^FA-\\d{6}$",
  });
  assert.equal(pfPut.status, 200, JSON.stringify(pfPut.data));

  const f4 = await crearClienteYFactura(env, jar, "J-40112233-5");
  await reqJson(env, jar, `/api/documentos/${f4.docId}/emitir`, "POST", {});
  const okCustom = await reqJson(env, jar, `/api/documentos/${f4.docId}/fiscal`, "POST", { numero: "FA-000123" });
  assert.equal(okCustom.status, 200, JSON.stringify(okCustom.data));
  assert.equal(okCustom.data.control_fiscal, "FA-000123");
});

test("v6.0.14 Tarea 2: bandera CG_PAYLOAD_V2 (activa por defecto según CG v14, apagable con '0'), validación estricta de RIF HTTP 400 antes de red y checklist TFHKA en README", async () => {
  // 1) Pure helpers & default V2 vs V1
  assert.equal(esCgPayloadV2(undefined), true);
  assert.equal(esCgPayloadV2({ CG_PAYLOAD_V2: "0" }), false);
  assert.equal(esCgPayloadV2({ CG_PAYLOAD_V2: "false" }), false);
  assert.equal(esCgPayloadV2({ CG_PAYLOAD_V2: "1" }), true);
  assert.equal(alicuotaATipoImpuestoCg(0, "NO_SUJETA"), "E");
  assert.equal(alicuotaATipoImpuestoCg(0, "NO_SUJETA", true), "N");

  const payloadDoc: PayloadImprentaDocumento = {
    documento_id: 1,
    tipo_documento: "FACTURA",
    modo: "REAL",
    numero: 1,
    control_interno: 1,
    fecha_emision: "2026-12-16",
    cliente_rif: "J-50012345-6",
    cliente_nombre: "Cliente Flag C.A.",
    cliente_email: "flag@ejemplo.invalid",
    cliente_direccion: "Caracas",
    cliente_telefono: "04141234567",
    subtotal_bs: 10000,
    iva_bs: 0,
    igtf_base_bs: 10000,
    igtf_bs: 300,
    total_bs: 10300,
    subtotal_usd: 200,
    iva_usd: 0,
    igtf_base_usd: 200,
    igtf_usd: 6,
    total_usd: 206,
    tasa_e8: 5000000000,
    renglones: [
      { orden: 1, catalogo_id: 1, descripcion: "Servicio A", cantidad_milli: 1000, precio_usd: 100, alicuota_cent: 0, tipo_exencion: "NO_SUJETA" },
      { orden: 2, catalogo_id: 1, descripcion: "Servicio A", cantidad_milli: 1000, precio_usd: 100, alicuota_cent: 0, tipo_exencion: "NO_SUJETA" },
    ],
  };

  const v1 = construirPayloadFacturaCg(payloadDoc, "A", { sucursal: "Sucursal Norte" });
  const facV1 = (v1.facturas as any[])[0];
  assert.equal("sucursal" in facV1, false);
  assert.equal("mostrar_formas_de_pago" in facV1, false);
  assert.equal("order_payment_methods" in facV1, false);
  assert.equal(facV1.productos[0].tipoImpuesto, "E");
  assert.equal(facV1.productos[0].codigoProducto, "PROD-1-E");
  assert.equal(facV1.productos[1].codigoProducto, "PROD-1-E");

  const v2 = construirPayloadFacturaCg(payloadDoc, "A", { sucursal: "Sucursal Norte", v2: true });
  const facV2 = (v2.facturas as any[])[0];
  assert.equal(facV2.sucursal, "SUCURSAL NORTE");
  assert.equal(facV2.mostrar_formas_de_pago, 1);
  assert.deepEqual(facV2.order_payment_methods, [{ order_payment_method: "divisa", monto: "100.00" }]);
  assert.equal(facV2.productos[0].tipoImpuesto, "N");
  assert.equal(facV2.productos[1].codigoProducto, "PROD-1D2-N");

  // 2) Validación estricta de RIF en CG (no fabrica V00000000)
  assert.equal(validarDocumentoIdentidadCg("J-ABC12345").ok, false);
  assert.equal(validarDocumentoIdentidadCg("").ok, false);
  assert.equal(validarDocumentoIdentidadCg("V-000000").ok, false);
  assert.throws(() => limpiarDocumentoIdentidadCg("J-ABC12345"), /RIF|cédula|dígito/i);
  assert.equal(limpiarDocumentoIdentidadCg("J-12345678-9"), "J123456789");

  // 3) E2E HTTP: rechazo 400 antes de llamar fetch + envío V1 (apagado por defecto) vs V2 (CG_PAYLOAD_V2="1")
  const cuerposCapturados: any[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (u.includes("create_token_authenticator")) {
      return new Response(JSON.stringify({ success: true, token: "jwt-cg-614" }), { status: 200 });
    }
    if (u.includes("add_list_invoice")) {
      const cuerpo = init?.body ? JSON.parse(String(init.body)) : null;
      cuerposCapturados.push(cuerpo);
      const n = cuerposCapturados.length;
      return new Response(
        JSON.stringify({
          success: true,
          invoice_list_success: [
            {
              invoice_number: cuerpo.facturas[0].numeroFactura,
              control_number: `00-0000800${n}`,
              invoice_pdf: `https://produccion.cgimprenta.digital/readonly/export_pdf/doc-${n}`,
            },
          ],
        }),
        { status: 200 }
      );
    }
    throw new Error(`Fetch inesperado en prueba CG V1/V2: ${u}`);
  }) as typeof fetch;

  try {
    // A) V1 explícito con CG_PAYLOAD_V2 = "0"
    const emp1 = await prepararEmpresa({
      medio: "IMPRENTA_DIGITAL",
      tipo: "ESPECIAL",
      extraEnv: { CG_PAYLOAD_V2: "0" },
    });
    const cfg1 = await reqJson(emp1.env, emp1.jar, "/api/sistema/imprenta", "POST", {
      proveedor_tipo: "CG_IMPRENTA",
      proveedor: "CG La Imprenta Digital, C.A.",
      url: "https://produccion.cgimprenta.digital/",
      usuario: "usuario_cg_v1",
      clave: "ClaveCgTest614!",
      ambiente: "PRODUCCION",
      serie: "A",
      sucursal: "Principal",
      password: CLAVE_V614,
      confirmo: true,
    });
    assert.equal(cfg1.status, 200, JSON.stringify(cfg1.data));

    // Cliente con RIF corrupto en BD debe ser rechazado con 400 SIN invocar fetch a CG
    const cliBad = await crearClienteYFactura(emp1.env, emp1.jar, "J-40112233-6", { alicuota_iva: 0, tipo_exencion: "NO_SUJETA" });
    await emp1.db.prepare(`UPDATE clientes SET rif_cedula = 'J-ABC12345' WHERE id = ?`).bind(cliBad.clienteId).run();
    const emBad = await reqJson(emp1.env, emp1.jar, `/api/documentos/${cliBad.docId}/emitir`, "POST", {});
    assert.equal(emBad.status, 400, JSON.stringify(emBad.data));
    assert.match(String(emBad.data.error), /RIF|cédula/i);
    assert.equal(cuerposCapturados.length, 0, "RIF inválido no debe hacer ninguna llamada HTTP a CG");

    // Cliente válido con CG_PAYLOAD_V2="0" -> envía V1 sin sucursal/order_payment_methods y con tipoImpuesto = "E"
    const facV1Req = await crearClienteYFactura(emp1.env, emp1.jar, "J-40112233-7", {
      alicuota_iva: 0,
      tipo_exencion: "NO_SUJETA",
      duplicarLinea: true,
    });
    const emV1 = await reqJson(emp1.env, emp1.jar, `/api/documentos/${facV1Req.docId}/emitir`, "POST", {});
    assert.equal(emV1.status, 200, JSON.stringify(emV1.data));
    assert.equal(cuerposCapturados.length, 1);
    const enviadoV1 = cuerposCapturados[0].facturas[0];
    assert.equal("sucursal" in enviadoV1, false);
    assert.equal("mostrar_formas_de_pago" in enviadoV1, false);
    assert.equal("order_payment_methods" in enviadoV1, false);
    assert.equal(enviadoV1.productos[0].tipoImpuesto, "E");
    assert.equal(enviadoV1.productos[1].codigoProducto, enviadoV1.productos[0].codigoProducto);

    // B) V2 activo por defecto (sin variable CG_PAYLOAD_V2)
    const emp2 = await prepararEmpresa({
      medio: "IMPRENTA_DIGITAL",
      tipo: "ESPECIAL",
    });
    const cfg2 = await reqJson(emp2.env, emp2.jar, "/api/sistema/imprenta", "POST", {
      proveedor_tipo: "CG_IMPRENTA",
      proveedor: "CG La Imprenta Digital, C.A.",
      url: "https://produccion.cgimprenta.digital/",
      usuario: "usuario_cg_v2",
      clave: "ClaveCgTest614!",
      ambiente: "PRODUCCION",
      serie: "A",
      sucursal: "Principal",
      password: CLAVE_V614,
      confirmo: true,
    });
    assert.equal(cfg2.status, 200, JSON.stringify(cfg2.data));

    const facV2Req = await crearClienteYFactura(emp2.env, emp2.jar, "J-40112233-8", {
      alicuota_iva: 0,
      tipo_exencion: "NO_SUJETA",
      duplicarLinea: true,
    });
    const emV2 = await reqJson(emp2.env, emp2.jar, `/api/documentos/${facV2Req.docId}/emitir`, "POST", {});
    assert.equal(emV2.status, 200, JSON.stringify(emV2.data));
    assert.equal(cuerposCapturados.length, 2);
    const enviadoV2 = cuerposCapturados[1].facturas[0];
    assert.equal(enviadoV2.sucursal, "PRINCIPAL");
    assert.equal(enviadoV2.mostrar_formas_de_pago, 0);
    assert.equal(enviadoV2.productos[0].tipoImpuesto, "N");
    assert.match(String(enviadoV2.productos[1].codigoProducto), /D2-N$/);
  } finally {
    globalThis.fetch = origFetch;
  }

  // README documenta CG_PAYLOAD_V2 y checklist TFHKA Demo
  const readme = fs.readFileSync(path.join(process.cwd(), "README.md"), "utf8");
  assert.ok(readme.includes("CG_PAYLOAD_V2"), "README.md debe documentar CG_PAYLOAD_V2");
  assert.ok(readme.includes("The Factory HKA") && readme.includes("demoemisionv2.thefactoryhka.com.ve"), "README.md debe incluir checklist de TFHKA Demo");
});

test("v6.0.14 Tareas 1 y 4 UI: doble entrada, preview, ventana 24h, filtro sin_control y guía de 4 pasos APP_SENIAT", () => {
  const root = process.cwd();
  const medioJs = fs.readFileSync(path.join(root, "public", "medio.js"), "utf8");
  const facturaJs = fs.readFileSync(path.join(root, "public", "factura.js"), "utf8");
  const appJs = fs.readFileSync(path.join(root, "public", "app.js"), "utf8");

  // Guía 4 pasos APP_SENIAT + aviso "de referencia"
  assert.ok(medioJs.includes("id=\"guia-app-seniat\""), "medio.js debe incluir #guia-app-seniat");
  assert.ok(medioJs.includes("de referencia"), "medio.js debe aclarar que el PDF sin N.º de Control es de referencia");
  assert.ok(medioJs.includes("form-control-formatos"), "medio.js debe permitir editar formatos de N.º de control");

  // Doble entrada + vista previa + corrección 24h + filtro sin control
  assert.ok(facturaJs.includes("id=\"fiscal-preview\""), "factura.js debe mostrar vista previa ampliada del N.º de control");
  assert.ok(facturaJs.includes("name=\"numero_confirm\"") || facturaJs.includes("\"numero_confirm\""), "factura.js debe exigir doble entrada de N.º de control");
  assert.ok(facturaJs.includes("id=\"fiscal-corregir-form\""), "factura.js debe incluir formulario de corrección 24h");
  assert.ok(facturaJs.includes("id=\"filtro-sin-control\""), "factura.js debe incluir filtro sin N.º de control");
  assert.ok(appJs.includes("id=\"inicio-aviso-sin-control\""), "app.js debe mostrar aviso clickable de facturas sin N.º de control");
});

test("v6.0.14 Producción CG y TFHKA: NC parcial D2 en CG, IGTF parcial USD-only en TFHKA, retención IVA multi-alícuota/exento y ISLR NC sin SerieDocumento del comprador", async () => {
  // 1) CG NC Parcial en V2 desambigua líneas con mismo código y descripción
  const ncParcialV2 = construirPayloadNcParcialCg(
    {
      documento_id: 10,
      tipo_documento: "NOTA_CREDITO",
      modo: "REAL",
      numero: 2,
      control_interno: 2,
      factura_afectada_numero: 1,
      motivo_nc: "Devolución parcial",
      fecha_emision: "2026-12-17",
      cliente_rif: "J-50012345-6",
      cliente_nombre: "Cliente NC",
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
      tasa_e8: 5000000000,
      renglones: [
        { orden: 1, catalogo_id: 9, descripcion: "Servicio repetido", cantidad_milli: 1000, precio_usd: 100, alicuota_cent: 1600 },
        { orden: 2, catalogo_id: 9, descripcion: "Servicio repetido", cantidad_milli: 1000, precio_usd: 100, alicuota_cent: 1600 },
      ],
    },
    { v2: true }
  );
  const prodsNc = ncParcialV2.productos as any[];
  assert.equal(prodsNc[0].codigo, "PROD-9-G");
  assert.equal(prodsNc[1].codigo, "PROD-9D2-G");

  // 2) TFHKA IGTF parcial cuando solo se provee igtf_base_usd: deriva baseIgtfBs con tasa BCV y divide FormasPago 09/02
  const docIgtfUsdOnly = construirDocumentoElectronicoTfhka({
    documento_id: 20,
    tipo_documento: "FACTURA",
    modo: "REAL",
    numero: 5,
    control_interno: 5,
    fecha_emision: "2026-12-17",
    cliente_rif: "J-40123456-7",
    cliente_nombre: "Cliente IGTF C.A.",
    subtotal_bs: 10000,
    iva_bs: 1600,
    igtf_base_bs: 0,
    igtf_bs: 150,
    total_bs: 11750,
    subtotal_usd: 200,
    iva_usd: 32,
    igtf_base_usd: 100,
    igtf_usd: 3,
    total_usd: 235,
    tasa_e8: 5000000000,
    renglones: [
      { orden: 1, catalogo_id: 1, descripcion: "Producto gravado", cantidad_milli: 1000, precio_usd: 200, alicuota_cent: 1600 },
    ],
  });
  const encIgtf = (docIgtfUsdOnly.DocumentoElectronico as any).Encabezado;
  assert.deepEqual(encIgtf.Totales.FormasPago, [
    {
      Descripcion: "Efectivo Divisas",
      Fecha: "17/12/2026",
      Forma: "09",
      Monto: "1.00",
      Moneda: "USD",
      TipoCambio: "50.0000",
    },
    {
      Descripcion: "Contado Bolivares",
      Fecha: "17/12/2026",
      Forma: "02",
      Monto: "67.50",
      Moneda: "VES",
      TipoCambio: "0.0000",
    },
  ]);
  const impIgtf = encIgtf.Totales.ImpuestosSubtotal.find((x: any) => x.CodigoTotalImp === "IGTF");
  assert.equal(impIgtf.BaseImponibleImp, "50.00");
  assert.equal(impIgtf.ValorTotalImp, "1.50");

  // 3) E2E Compras TFHKA: retención IVA multi-alícuota/exento + retención ISLR sobre Nota de Crédito (TipoDocumento "02") sin copiar serie del comprador
  const hka = await prepararEmpresa({ medio: "IMPRENTA_DIGITAL", tipo: "ESPECIAL" });
  const cfgHka = await reqJson(hka.env, hka.jar, "/api/sistema/imprenta", "POST", {
    proveedor_tipo: "THE_FACTORY_HKA",
    proveedor: "The Factory HKA Venezuela, C.A.",
    url: "https://emisionv2.thefactoryhka.com.ve/",
    usuario: "usuario_tfhka_prod",
    clave: "ClaveTfhkaProd614!",
    ambiente: "PRODUCCION",
    serie: "B",
    sucursal: "PRINCIPAL",
    password: CLAVE_V614,
    confirmo: true,
  });
  assert.equal(cfgHka.status, 200, JSON.stringify(cfgHka.data));

  const prov = await reqJson(hka.env, hka.jar, "/api/proveedores", "POST", {
    rif: "J-30991122-5",
    nombre: "PROVEEDOR MIXTO C.A.",
    direccion: "Caracas",
    whatsapp: "04141112233",
    email: "mixto@ejemplo.invalid",
  });
  assert.equal(prov.status, 200, JSON.stringify(prov.data));

  const hoy = fechaCaracas();
  const compMixta = await reqJson(hka.env, hka.jar, "/api/compras", "POST", {
    fecha: hoy,
    proveedor_id: prov.data.id,
    proveedor_rif: "J-30991122-5",
    proveedor_nombre: "PROVEEDOR MIXTO C.A.",
    factura_numero: "000901",
    control_numero: "00-00000901",
    tipo_documento: "FACTURA",
    tipo_gasto: "GASTO_OPERATIVO",
    credito_fiscal: "TOTAL",
    lineas: [
      { descripcion: "Servicio profesional gravado", cantidad: "1", costo_usd: "20.00", alicuota_iva: 16 },
      { descripcion: "Insumo médico exento", cantidad: "1", costo_usd: "10.00", alicuota_iva: 0 },
    ],
  });
  assert.equal(compMixta.status, 200, JSON.stringify(compMixta.data));

  const compNc = await reqJson(hka.env, hka.jar, "/api/compras", "POST", {
    fecha: hoy,
    proveedor_id: prov.data.id,
    proveedor_rif: "J-30991122-5",
    proveedor_nombre: "PROVEEDOR MIXTO C.A.",
    factura_numero: "NC-0001",
    control_numero: "00-00000902",
    tipo_documento: "NOTA_CREDITO",
    compra_afectada_id: compMixta.data.id,
    tipo_gasto: "GASTO_OPERATIVO",
    credito_fiscal: "TOTAL",
    lineas: [{ descripcion: "Ajuste servicio profesional", cantidad: "1", costo_usd: "5.00", alicuota_iva: 16 }],
  });
  assert.equal(compNc.status, 200, JSON.stringify(compNc.data));

  const cuerposTfhka: any[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (u.includes("Autenticacion")) {
      return new Response(
        JSON.stringify({ token: "jwt-tfhka-prod-614", expiracion: new Date(Date.now() + 3600_000).toISOString() }),
        { status: 200 }
      );
    }
    if (u.includes("Emision")) {
      const parsed = init?.body ? JSON.parse(String(init.body)) : null;
      cuerposTfhka.push(parsed);
      return new Response(
        JSON.stringify({
          codigo: "200",
          mensaje: "Emitido",
          resultado: { numeroControl: `00-0000910${cuerposTfhka.length}`, transaccionId: `TX910${cuerposTfhka.length}` },
        }),
        { status: 200 }
      );
    }
    throw new Error(`Fetch inesperado en prueba producción TFHKA: ${u}`);
  }) as typeof fetch;

  try {
    const retIvaMixta = await reqJson(hka.env, hka.jar, `/api/compras/${compMixta.data.id}/retenciones`, "POST", {
      tipo_impuesto: "IVA",
      porcentaje: 75,
      fecha_retencion: hoy,
    });
    assert.equal(retIvaMixta.status, 200, JSON.stringify(retIvaMixta.data));
    assert.equal(retIvaMixta.data.retencion.imprenta_estado, "EMITIDA_OK");

    const retIslrNc = await reqJson(hka.env, hka.jar, `/api/compras/${compNc.data.id}/retenciones`, "POST", {
      tipo_impuesto: "ISLR",
      concepto_codigo: "053",
      porcentaje: 2,
      fecha_retencion: hoy,
    });
    assert.equal(retIslrNc.status, 200, JSON.stringify(retIslrNc.data));
    assert.equal(retIslrNc.data.retencion.imprenta_estado, "EMITIDA_OK");

    assert.equal(cuerposTfhka.length, 2);

    // Verificar Tipo 05 multilínea (gravado + exento) y SerieDocumento sin heredar "B" del comprador
    const doc05 = cuerposTfhka[0].DocumentoElectronico;
    assert.equal(doc05.Encabezado.IdentificacionDocumento.TipoDocumento, "05");
    assert.equal(doc05.Encabezado.IdentificacionDocumento.Serie, "B");
    assert.equal(doc05.Encabezado.TotalesRetencion.TotalBaseImponible, "1000.00");
    assert.equal(doc05.DetallesRetencion.length, 2);
    assert.equal(doc05.DetallesRetencion[0].SerieDocumento, "");
    assert.equal(doc05.DetallesRetencion[0].BaseImponible, "1000.00");
    assert.equal(doc05.DetallesRetencion[0].MontoIVA, "160.00");
    assert.equal(doc05.DetallesRetencion[0].Retenido, "120.00");
    assert.equal(doc05.DetallesRetencion[1].MontoExento, "500.00");
    assert.equal(doc05.DetallesRetencion[1].BaseImponible, "0.00");
    assert.equal(doc05.DetallesRetencion[1].Porcentaje, "0.00");

    // Verificar Tipo 06 ISLR sobre Nota de Crédito ("02"), sin SerieDocumento del comprador y cumpliendo regla [0128]
    const doc06 = cuerposTfhka[1].DocumentoElectronico;
    assert.equal(doc06.Encabezado.IdentificacionDocumento.TipoDocumento, "06");
    assert.equal(doc06.DetallesRetencion[0].TipoDocumento, "02");
    assert.equal(doc06.DetallesRetencion[0].SerieDocumento, "");
    assert.equal("TotalIVA" in doc06.Encabezado.TotalesRetencion, false);
    assert.equal("MontoExento" in doc06.DetallesRetencion[0], false);
  } finally {
    globalThis.fetch = origFetch;
  }
});
