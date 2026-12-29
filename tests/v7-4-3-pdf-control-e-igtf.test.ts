import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import app from "../src/index";
import { migrar } from "../src/migraciones";
import { crearBaseDatosD1 } from "./d1";
import { construirPdf, construirPdfGuiaDespacho } from "../public/pdf.js";

const require = createRequire(import.meta.url);
const PDFLib = require("../public/vendor/pdf-lib.min.js");

function extraerTextoDePdf(bytes: Uint8Array): string {
  const bin = Buffer.from(bytes);
  const raw = bin.toString("latin1");
  const partes: string[] = [];
  const regex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(raw)) !== null) {
    const chunk = Buffer.from(m[1], "latin1");
    let decoded = "";
    try {
      decoded = zlib.inflateSync(chunk).toString("latin1");
    } catch {
      decoded = m[1];
    }
    // Literal strings (...) Tj / TJ
    for (const s of decoded.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g)) {
      partes.push(s[1].replace(/\\([()\\])/g, "$1"));
    }
    // Hex strings <...> Tj / TJ (pdf-lib encodes Helvetica strings as hex)
    for (const h of decoded.matchAll(/<([0-9A-Fa-f]{4,})>\s*Tj/g)) {
      partes.push(Buffer.from(h[1], "hex").toString("latin1"));
    }
  }
  return partes.join("\n");
}

function baseDocAppSeniat(extra: Record<string, unknown> = {}) {
  return {
    id: 1,
    tipo: "FACTURA",
    es_nota_credito: 0,
    es_nota_debito: 0,
    numero: 15,
    control_interno: 15,
    control_fiscal: null,
    medio: "APP_SENIAT",
    modo: "REAL",
    estado: "EMITIDO",
    fecha_emision: "2026-12-29",
    emitido_en: "2026-12-29T14:30:00.000Z",
    cliente_nombre: "Comercial Prueba C.A.",
    cliente_rif: "J-12345678-9",
    cliente_direccion: "Caracas, Venezuela",
    subtotal_usd: 10000,
    iva_usd: 1600,
    total_usd: 11600,
    subtotal_bs: 500000,
    iva_bs: 80000,
    total_bs: 580000,
    tasa_e8: 5000000000,
    aplica_igtf: 0,
    igtf_usd: 0,
    igtf_bs: 0,
    emisor_json: JSON.stringify({
      nombre_razon_social: "Empresa Demo C.A.",
      rif: "J-98765432-1",
      direccion_fiscal: "Av. Principal, Caracas",
      telefono: "0212-5550000",
      email: "ventas@ejemplo.invalid",
      tipo_contribuyente: "ORDINARIO",
    }),
    parametros_json: JSON.stringify({
      leyenda_cambio: "Monto expresado en Bolívares a tasa oficial BCV.",
      providencia_entrada_vigor: "2027-04-19",
    }),
    ...extra,
  };
}

test("v7.4.3 (1): PDFs reales APP_SENIAT (Factura, NC, ND, Guía) muestran leyenda ejecutiva completa sin recortarse", async () => {
  const linea1 = "Ejemplar de control interno · Sin validez fiscal ni derecho a crédito fiscal";
  const linea2 = "Respaldo administrativo. Documento fiscal sujeto a emisión por medio autorizado (SNAT/2026/00093).";
  const maxAnchoUtil = 595.28 - 2 * 40; // 515.28 pt

  const pdfMedida = await PDFLib.PDFDocument.create();
  const f = await pdfMedida.embedFont(PDFLib.StandardFonts.Helvetica);
  const fb = await pdfMedida.embedFont(PDFLib.StandardFonts.HelveticaBold);
  const ancho1 = fb.widthOfTextAtSize(linea1, 7.4);
  const ancho2 = f.widthOfTextAtSize(linea2, 6.7);
  assert.ok(ancho1 < maxAnchoUtil, `Línea 1 excede el ancho útil (${ancho1} >= ${maxAnchoUtil})`);
  assert.ok(ancho2 < maxAnchoUtil, `Línea 2 excede el ancho útil (${ancho2} >= ${maxAnchoUtil})`);

  const lineas = [{ descripcion: "Servicio profesional", cantidad_milli: 1000, precio_usd: 10000, alicuota_cent: 1600, monto_usd: 10000, tipo: "SERVICIO" }];
  const impuestos = [{ alicuota_cent: 1600, base_usd: 10000, base_bs: 500000, iva_usd: 1600, iva_bs: 80000 }];

  for (const [nombre, extra] of [
    ["Factura", {}],
    ["Nota de Crédito", { es_nota_credito: 1, factura_afectada_numero: 10 }],
    ["Nota de Débito", { es_nota_debito: 1, factura_afectada_numero: 10 }],
  ] as const) {
    const bytes = await construirPdf(PDFLib, {
      doc: baseDocAppSeniat(extra),
      lineas,
      impuestos,
      factura_afectada: extra.es_nota_credito || extra.es_nota_debito ? { numero: 10, fecha_emision: "2026-12-28", total_usd: 11600, total_bs: 580000 } : null,
      negocio: { nombre_razon_social: "Empresa Demo C.A.", rif: "J-98765432-1" },
    });
    assert.ok(bytes.length > 500 && Buffer.from(bytes.slice(0, 5)).toString("ascii") === "%PDF-", `${nombre} PDF inválido`);
    const texto = extraerTextoDePdf(bytes);
    assert.ok(texto.includes("CONTROL INTERNO"), `${nombre} debe mostrar subtítulo CONTROL INTERNO`);
    assert.ok(texto.includes(linea1), `${nombre} debe incluir línea 1 completa`);
    assert.ok(texto.includes(linea2), `${nombre} debe incluir línea 2 completa`);
    assert.ok(!texto.includes("NO ES LA FACTURA FISCAL"), `${nombre} no debe conservar la frase antigua`);
  }

  // Verificar coordenadas X >= 40 en PDF real de factura (ningún texto sale por la izquierda)
  const factBytes = await construirPdf(PDFLib, {
    doc: baseDocAppSeniat(),
    lineas,
    impuestos,
    negocio: { nombre_razon_social: "Empresa Demo C.A.", rif: "J-98765432-1" },
  });
  const factRaw = Buffer.from(factBytes).toString("latin1");
  const mStream = /stream\r?\n([\s\S]*?)\r?\nendstream/.exec(factRaw);
  assert.ok(mStream);
  let factContent = "";
  try {
    factContent = zlib.inflateSync(Buffer.from(mStream[1], "latin1")).toString("latin1");
  } catch {
    factContent = mStream[1];
  }
  for (const tm of factContent.matchAll(/1 0 0 1 (-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?) Tm/g)) {
    const x = Number(tm[1]);
    assert.ok(x >= 39.5, `Texto dibujado fuera del margen izquierdo en x=${x}`);
  }

  // Guía de despacho sin sello fiscal
  const guiaBytes = await construirPdfGuiaDespacho(PDFLib, {
    guia: {
      numero: 4,
      control_interno: 4,
      control_fiscal: null,
      modo: "REAL",
      estado: "EMITIDA",
      fecha_emision: "2026-12-29",
      emitido_en: "2026-12-29T15:00:00.000Z",
      cliente_nombre: "Cliente Destino C.A.",
      cliente_rif: "J-11111111-1",
      origen: "Almacén Caracas",
      destino: "Sucursal Valencia",
      motivo_traslado: "Entrega de mercancía",
      tasa_e8: 5000000000,
      subtotal_usd: 5000,
      subtotal_bs: 250000,
      iva_usd: 800,
      iva_bs: 40000,
      total_usd: 5800,
      total_bs: 290000,
      renglones: [{ descripcion: "Caja de repuestos", cantidad_milli: 1000, precio_usd: 5000, alicuota_cent: 1600, monto_usd: 5000 }],
    },
    negocio: { nombre_razon_social: "Empresa Demo C.A.", rif: "J-98765432-1", direccion_fiscal: "Caracas" },
  });
  const guiaTxt = extraerTextoDePdf(guiaBytes);
  assert.ok(guiaTxt.includes(linea1), "Guía de despacho sin sello debe mostrar línea 1 ejecutiva");
  assert.ok(guiaTxt.includes("Respaldo administrativo de traslado"), "Guía sin sello debe mostrar línea 2 de traslado");

  // Regímenes Demo (FORMAL, ORDINARIO, ESPECIAL): todos imprimen leyenda ejecutiva sin recorte
  for (const reg of ["FORMAL", "ORDINARIO", "ESPECIAL"] as const) {
    const esF = reg === "FORMAL", esE = reg === "ESPECIAL";
    const demoBytes = await construirPdf(PDFLib, {
      esDemo: true,
      doc: baseDocAppSeniat({
        control_fiscal: "DEMO-00000001",
        aplica_igtf: esE ? 1 : 0,
        igtf_usd: esE ? 348 : 0,
        igtf_bs: esE ? 17400 : 0,
        iva_usd: esF ? 0 : 1600,
        iva_bs: esF ? 0 : 80000,
        total_usd: esF ? 10000 : esE ? 11948 : 11600,
        total_bs: esF ? 500000 : esE ? 597400 : 580000,
        emisor_json: JSON.stringify({
          nombre_razon_social: `Empresa Demo ${reg} C.A.`,
          rif: "J-98765432-1",
          direccion_fiscal: "Av. Principal, Caracas",
          telefono: "0212-5550000",
          email: "ventas@ejemplo.invalid",
          tipo_contribuyente: reg,
          es_demo: true,
        }),
      }),
      lineas: [{ descripcion: "Servicio profesional", cantidad_milli: 1000, precio_usd: 10000, alicuota_cent: esF ? 0 : 1600, monto_usd: 10000, tipo: "SERVICIO" }],
      impuestos: esF ? [{ alicuota_cent: 0, base_usd: 10000, base_bs: 500000, iva_usd: 0, iva_bs: 0 }] : impuestos,
      negocio: { nombre_razon_social: `Empresa Demo ${reg} C.A.`, rif: "J-98765432-1" },
    });
    const demoTxt = extraerTextoDePdf(demoBytes);
    assert.ok(demoTxt.includes(linea1), `Demo ${reg} debe incluir línea 1 con 'Sin validez fiscal ni derecho a crédito fiscal'`);
    assert.ok(demoTxt.includes("DEMO - SIN VALIDEZ FISCAL"), `Demo ${reg} debe mostrar marca de agua DEMO`);
    if (esF) assert.ok(demoTxt.includes("CONTRIBUYENTES FORMALES DEL IVA"), "Demo FORMAL debe mostrar aviso legal de contribuyente formal");
    if (esE) assert.ok(demoTxt.includes("IGTF"), "Demo ESPECIAL con pago en divisas debe mostrar IGTF");
  }

  // Guía de despacho demo con control_fiscal DEMO-... también debe mostrar pie ejecutivo
  const guiaDemoBytes = await construirPdfGuiaDespacho(PDFLib, {
    esDemo: true,
    guia: {
      numero: 1,
      control_interno: 1,
      control_fiscal: "DEMO-GD-00001",
      modo: "REAL",
      estado: "EMITIDA",
      fecha_emision: "2026-12-29",
      emitido_en: "2026-12-29T15:00:00.000Z",
      cliente_nombre: "Cliente Demo C.A.",
      cliente_rif: "J-11111111-1",
      origen: "Almacén Caracas",
      destino: "Sucursal Valencia",
      motivo_traslado: "Entrega demostrativa",
      tasa_e8: 5000000000,
      subtotal_usd: 5000,
      subtotal_bs: 250000,
      iva_usd: 800,
      iva_bs: 40000,
      total_usd: 5800,
      total_bs: 290000,
      renglones: [{ descripcion: "Producto demo", cantidad_milli: 1000, precio_usd: 5000, alicuota_cent: 1600, monto_usd: 5000 }],
    },
    negocio: { nombre_razon_social: "Empresa Demo ORDINARIO C.A.", rif: "J-98765432-1", direccion_fiscal: "Caracas" },
  });
  const guiaDemoTxt = extraerTextoDePdf(guiaDemoBytes);
  assert.ok(guiaDemoTxt.includes(linea1), "Guía de despacho demo debe mostrar pie ejecutivo completo");

  // Informe PDF
  const informeJs = fs.readFileSync("public/informe-tabla.js", "utf8");
  assert.match(informeJs, /Reporte administrativo de control interno · Documento de consulta/);
});

test("v7.4.3 (2): Servidor exige confirmación explícita (409 SIN_IGTF_DIVISAS) cuando un ESPECIAL cobra en USD sin IGTF", async () => {
  const db = crearBaseDatosD1(":memory:");
  await migrar(db);
  const env = {
    DB: db,
    MASTER_KEY: "llave-maestra-test-v743-igtf-32chars!!",
    SUPER_ADMIN_EMAIL: "admin@ejemplo.invalid",
  };
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

  const req = async (ruta: string, method = "GET", body?: unknown, cookie?: string) => {
    const headers: Record<string, string> = { Origin: "https://facturayave.com" };
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await app.fetch(
      new Request(`https://facturayave.com${ruta}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
      env as any
    );
    const sc = res.headers.get("set-cookie");
    const m = sc ? /sid=[^;]+/.exec(sc) : null;
    const json = (await res.json().catch(() => null)) as Record<string, any> | null;
    return { status: res.status, json, cookie: m ? m[0] : null };
  };

  const inst = await req("/api/instalar", "POST", {
    nombre: "Especial IGTF Test C.A.",
    rif: "J-50000111-2",
    direccion: "Caracas",
    telefono: "04141234567",
    email: "admin@ejemplo.invalid",
    clave: "ClaveSegura!2026",
    tipo_contribuyente: "ESPECIAL",
    medio_facturacion: "APP_SENIAT",
    acepto_terminos: true,
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.json));
  const cookie = inst.cookie!;
  assert.ok(cookie);

  await req("/api/config", "PUT", { tasa_bcv: "50,00", tasa_bcv_fecha: hoy, tasa_bcv_modo: "MANUAL" }, cookie);
  const cli = await req("/api/clientes", "POST", { nombre_apellido: "Comprador C.A.", rif_cedula: "J-40000222-3" }, cookie);
  assert.equal(cli.status, 200, JSON.stringify(cli.json));

  const bor = await req(
    "/api/documentos",
    "POST",
    {
      tipo: "FACTURA",
      cliente_id: cli.json?.id,
      condicion: "CONTADO",
      aplica_igtf: false,
      lineas: [{ tipo: "SERVICIO", descripcion: "Consultoría", cantidad: "1", precio_usd: "100,00", alicuota_iva: 16 }],
    },
    cookie
  );
  assert.equal(bor.status, 200, JSON.stringify(bor.json));
  const em = await req(`/api/documentos/${bor.json?.id}/emitir`, "POST", {}, cookie);
  assert.equal(em.status, 200, JSON.stringify(em.json));

  // Crear usuario CAJERO y verificar que NO puede forzar confirmar_sin_igtf (IG-2)
  const caj = await req(
    "/api/usuarios",
    "POST",
    { nombre: "Cajero Prueba", email: "cajero@ejemplo.invalid", rol: "CAJERO" },
    cookie
  );
  assert.equal(caj.status, 200, JSON.stringify(caj.json));
  const loginCaj = await req("/api/login", "POST", { email: "cajero@ejemplo.invalid", clave: caj.json?.clave_temporal });
  assert.equal(loginCaj.status, 200, JSON.stringify(loginCaj.json));
  const cambioCaj = await req(
    "/api/cuenta/clave",
    "POST",
    { actual: caj.json?.clave_temporal, nueva: "CajeroClave!2026" },
    loginCaj.cookie!
  );
  assert.equal(cambioCaj.status, 200, JSON.stringify(cambioCaj.json));
  const cookieCaj = cambioCaj.cookie || loginCaj.cookie!;

  const pCaj = await req(
    "/api/pagos",
    "POST",
    { documento_id: bor.json?.id, metodo: "ZELLE", moneda: "USD", monto: "116,00", referencia: "ZEL-V743-01", fecha: hoy, confirmar_sin_igtf: true },
    cookieCaj
  );
  assert.equal(pCaj.status, 409, JSON.stringify(pCaj.json));
  assert.equal(pCaj.json?.codigo, "SIN_IGTF_DIVISAS");
  assert.equal(pCaj.json?.puede_confirmar, false);
  assert.doesNotMatch(String(pCaj.json?.error || ""), /Nota de Débito por el 3%/i);

  // ADMIN sin confirmar -> 409 SIN_IGTF_DIVISAS con puede_confirmar: true y mensaje suavizado
  const p1 = await req(
    "/api/pagos",
    "POST",
    { documento_id: bor.json?.id, metodo: "ZELLE", moneda: "USD", monto: "116,00", referencia: "ZEL-V743-01", fecha: hoy },
    cookie
  );
  assert.equal(p1.status, 409, JSON.stringify(p1.json));
  assert.equal(p1.json?.codigo, "SIN_IGTF_DIVISAS");
  assert.equal(p1.json?.puede_confirmar, true);
  assert.match(String(p1.json?.error || ""), /contador/i);
  assert.doesNotMatch(String(p1.json?.error || ""), /Nota de Débito por el 3%/i);

  // ADMIN con confirmación explícita -> 200 + auditoría
  const p2 = await req(
    "/api/pagos",
    "POST",
    { documento_id: bor.json?.id, metodo: "ZELLE", moneda: "USD", monto: "116,00", referencia: "ZEL-V743-01", fecha: hoy, confirmar_sin_igtf: true },
    cookie
  );
  assert.equal(p2.status, 200, JSON.stringify(p2.json));
  const auditRow = await db.prepare(`SELECT accion FROM auditoria WHERE accion = 'PAGO_DIVISAS_SIN_IGTF_CONFIRMADO'`).first<{ accion: string }>();
  assert.equal(auditRow?.accion, "PAGO_DIVISAS_SIN_IGTF_CONFIRMADO");
});

test("v7.4.3 (3): Etiquetas accesibles en Contingencia/Ajustes y redacción precisa en EXENET", () => {
  const contJs = fs.readFileSync("public/contingencia.js", "utf8");
  const appJs = fs.readFileSync("public/app.js", "utf8");
  assert.match(contJs, /aria-label="Descripción del bien o servicio del renglón/);
  assert.match(appJs, /for="logo-archivo"/);
  assert.match(appJs, /id="logo-archivo"[^>]*aria-label=/);

  if (fs.existsSync("exenetve-site/index.html")) {
    const exHtml = fs.readFileSync("exenetve-site/index.html", "utf8");
    assert.doesNotMatch(exHtml, /emitir facturas legales/i);
    assert.doesNotMatch(exHtml, /sin invertir en impresoras fiscales/i);
    assert.match(exHtml, /gestione su facturación digital desde la nube/i);
    assert.match(exHtml, /\+50/);
    assert.match(exHtml, /10\+ años/);
  }
});
