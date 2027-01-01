// PDF de presupuestos y facturas. Se genera en el navegador con pdf-lib (incluida en /vendor, sin internet).
// construirPdf(PDFLib, { doc, lineas, impuestos }) -> Uint8Array. Los datos son los que devuelve GET /api/documentos/:id.
// Solo depende de dinero.js, para poder probarlo fuera del navegador.
import { tasaTexto, cantidadTexto, aRifSeniat, usdABs } from "./dinero.js?v=20270101v743";

const etiquetaExencionPdf = (t) => (t === "EXONERADA" ? "Exon." : t === "NO_SUJETA" ? "No Suj." : "Exento");
const etiquetaProvidenciaPdf = (fechaIso, corte = "2027-04-19") => {
  const f = String(fechaIso ?? "").trim().slice(0, 10) || new Date().toISOString().slice(0, 10);
  const fechaCorte = /^\d{4}-\d{2}-\d{2}$/.test(String(corte ?? "").trim()) ? String(corte).trim() : "2027-04-19";
  return f < fechaCorte ? "Providencia SENIAT SNAT/2024/000102 (en adecuación a SNAT/2026/00093)" : "Providencia SENIAT SNAT/2026/00093";
};

const ANCHO = 595.28, ALTO = 841.89, M = 40;
const num = (c) => (c / 100).toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fecha = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");
const horaCaracas = (iso) => {
  if (!iso) return "";
  const ms = Date.parse(String(iso));
  if (!Number.isFinite(ms)) return "";
  const ccs = new Date(ms - 4 * 3600 * 1000);
  let h = ccs.getUTCHours();
  const ampm = h >= 12 ? "p.m." : "a.m.";
  h = h % 12 || 12;
  return `${String(h).padStart(2, "0")}.${String(ccs.getUTCMinutes()).padStart(2, "0")}.${String(ccs.getUTCSeconds()).padStart(2, "0")} ${ampm}`;
};
export const numeroDoc = (d) => (d.numero == null ? "" : d.tipo === "PRESUPUESTO" ? `P-${String(d.numero).padStart(6, "0")}` : d.es_nota_credito ? `NC-${String(d.numero).padStart(8, "0")}` : d.es_nota_debito ? `ND-${String(d.numero).padStart(8, "0")}` : String(d.numero).padStart(8, "0"));
const bonito = (t) => { const d = String(t ?? "").replace(/\D/g, ""); return /^584\d{9}$/.test(d) ? `+58 ${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}` : String(t ?? ""); };
const masDias = (iso, dias) => { const f = new Date(`${iso}T12:00:00Z`); f.setUTCDate(f.getUTCDate() + dias); return f.toISOString().slice(0, 10); };

export function nombreArchivo(d, esDemo = false) {
  const base = d.tipo === "PRESUPUESTO" ? "Presupuesto" : d.es_nota_credito ? "Nota-de-Credito" : d.es_nota_debito ? "Nota-de-Debito" : "Factura";
  const pref = esDemo || d?.es_demo ? "DEMO-" : d.modo === "PRACTICA" ? "PRACTICA-" : "";
  return `${pref}${base}-${numeroDoc(d)}.pdf`;
}

async function incrustarLogo(pdf, dataUrl) {
  if (!dataUrl || typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) return null;
  try {
    return dataUrl.startsWith("data:image/png") ? await pdf.embedPng(dataUrl) : await pdf.embedJpg(dataUrl);
  } catch {
    return null;
  }
}

export async function construirPdf(L, { doc: D, lineas, impuestos, factura_afectada: FA, imprenta_envio: impEnv = null, negocio, esDemo = false }) {
  if (!D.emisor_json || D.numero == null) throw new Error("Solo se puede crear el PDF de un documento emitido.");
  const { PDFDocument, StandardFonts, rgb, degrees } = L;
  const pdf = await PDFDocument.create();
  const f = await pdf.embedFont(StandardFonts.Helvetica), fb = await pdf.embedFont(StandardFonts.HelveticaBold);
  const permitido = new Set(f.getCharacterSet());
  const limpio = (t) => [...String(t ?? "").replace(/\s+/g, " ").trim()].map((ch) => (permitido.has(ch.codePointAt(0)) ? ch : "?")).join("");
  const emisorGuardado = JSON.parse(D.emisor_json), reglas = JSON.parse(D.parametros_json || "{}");
  const esDemoPdf = Boolean(esDemo || emisorGuardado.es_demo || reglas.es_demo || D?.es_demo);
  const congelado = D.modo === "REAL" && D.estado !== "BORRADOR";
  const emisor = {
    nombre_razon_social: congelado ? (emisorGuardado.nombre_razon_social || negocio?.nombre_razon_social) : (negocio?.nombre_razon_social || emisorGuardado.nombre_razon_social),
    rif: aRifSeniat(congelado ? (emisorGuardado.rif || negocio?.rif) : (negocio?.rif || emisorGuardado.rif)),
    direccion_fiscal: congelado ? (emisorGuardado.direccion_fiscal || negocio?.direccion_fiscal) : (negocio?.direccion_fiscal || emisorGuardado.direccion_fiscal),
    telefono: congelado ? (emisorGuardado.telefono ?? negocio?.telefono) : (negocio?.telefono ?? emisorGuardado.telefono),
    email: congelado ? (emisorGuardado.email ?? negocio?.email) : (negocio?.email ?? emisorGuardado.email),
    logo_base64: emisorGuardado.logo_base64 ?? negocio?.logo_base64 ?? null,
    tipo_contribuyente: emisorGuardado.tipo_contribuyente || negocio?.tipo_contribuyente || "ORDINARIO",
  };
  const esFormal = emisor.tipo_contribuyente === "FORMAL";
  const logoImg = await incrustarLogo(pdf, emisor.logo_base64);
  const esFactura = D.tipo === "FACTURA", esNc = !!D.es_nota_credito, esNd = !!D.es_nota_debito;
  const titulo = esNc ? "NOTA DE CRÉDITO" : esNd ? "NOTA DE DÉBITO" : esFactura ? "FACTURA" : "PRESUPUESTO";

  const esImprentaPendiente = esFactura && D.medio === "IMPRENTA_DIGITAL" && D.modo === "REAL" && !D.control_fiscal;
  const esImprentaSellada = esFactura && D.medio === "IMPRENTA_DIGITAL" && D.modo === "REAL" && Boolean(D.control_fiscal);
  const esImprentaPruebas = D.modo === "REAL" && (reglas.imprenta_en_pruebas === true || String(D.fiscal_serial || "").includes(":PRUEBAS"));

  const paginas = []; let pag, y;
  const diagonal = (p, txt, size, grados, color, opacity, dy = 0) => {
    const w = fb.widthOfTextAtSize(txt, size), a = (grados * Math.PI) / 180, h = size * 0.7;
    p.drawText(txt, { x: ANCHO / 2 - (w / 2) * Math.cos(a) + (h / 2) * Math.sin(a), y: ALTO / 2 - dy - (w / 2) * Math.sin(a) - (h / 2) * Math.cos(a),
      size, font: fb, color: rgb(...color), rotate: degrees(grados), opacity });
  };
  const marcas = (p) => {
    if (esDemoPdf) diagonal(p, "DEMO - SIN VALIDEZ FISCAL", 34, 35, [0.82, 0.42, 0.08], 0.28, 120);
    else if (D.modo === "PRACTICA") diagonal(p, "PRÁCTICA - SIN VALOR", 40, 35, [0.6, 0.6, 0.6], 0.4, 150);
    else if (esImprentaPruebas) diagonal(p, "DOCUMENTO DE PRUEBA SIN VALIDEZ FISCAL", 22, 35, [0.82, 0.16, 0.14], 0.28, 110);
    else if (esImprentaPendiente) diagonal(p, "PENDIENTE IMPRENTA - SIN VALIDEZ FISCAL", 24, 35, [0.78, 0.35, 0.08], 0.26, 100);
    if (D.estado === "ANULADO") diagonal(p, "ANULADA", 100, 35, [0.85, 0.15, 0.15], 0.22, -40);
  };
  const nueva = () => { pag = pdf.addPage([ANCHO, ALTO]); paginas.push(pag); marcas(pag); y = M; };
  const T = (t, x, top, { s = 10, b = false, c = [0.12, 0.12, 0.12], der = false, p = pag } = {}) => {
    const txt = limpio(t), fuente = b ? fb : f, w = fuente.widthOfTextAtSize(txt, s);
    p.drawText(txt, { x: der ? x - w : x, y: ALTO - top - s, size: s, font: fuente, color: rgb(...c) });
    return w;
  };
  const envolver = (t, max, s, b = false) => {
    const fuente = b ? fb : f, salida = []; let linea = "";
    for (const palabra of limpio(t).split(" ")) {
      const prueba = linea ? `${linea} ${palabra}` : palabra;
      if (linea && fuente.widthOfTextAtSize(prueba, s) > max) { salida.push(linea); linea = palabra; } else linea = prueba;
    }
    if (linea) salida.push(linea);
    return salida.length ? salida : [""];
  };
  const caja = (top, alto, relleno, borde) => pag.drawRectangle({ x: M, y: ALTO - top - alto, width: ANCHO - 2 * M, height: alto, color: rgb(...relleno), borderColor: borde ? rgb(...borde) : undefined, borderWidth: borde ? 1 : 0 });

  nueva();
  // ---- encabezado: logo + emisor a la izquierda, título y números a la derecha
  let ey = y;
  if (logoImg) {
    const esc = Math.min(115 / logoImg.width, 40 / logoImg.height, 1);
    const lw = logoImg.width * esc, lh = logoImg.height * esc;
    pag.drawImage(logoImg, { x: M, y: ALTO - ey - lh, width: lw, height: lh });
    ey += lh + 6;
  }
  T(emisor.nombre_razon_social, M, ey, { s: 14, b: true }); ey += 19;
  T(`RIF: ${emisor.rif}`, M, ey); ey += 14;
  for (const l of envolver(emisor.direccion_fiscal, 280, 9)) { T(l, M, ey, { s: 9 }); ey += 12; }
  const contacto = [emisor.telefono, emisor.email].filter(Boolean).join("  ·  ");
  if (contacto) { T(contacto, M, ey, { s: 9 }); ey += 12; }
  let dy = y; const R = ANCHO - M;
  T(titulo, R, dy, { s: titulo.length > 14 ? 15 : 22, b: true, der: true }); dy += 26;
  T(`N.º: ${numeroDoc(D)}`, R, dy, { s: 11, b: true, der: true }); dy += 15;
  const esAppSeniatDoc = esFactura && D.medio === "APP_SENIAT";
  const esAppSeniatInterno = esAppSeniatDoc && !D.control_fiscal;
  if (esAppSeniatDoc) {
    T("CONTROL INTERNO", R, dy, { s: 8.5, b: true, c: [0.45, 0.28, 0.1], der: true }); dy += 12;
  }
  if (esFactura) {
    if (esImprentaPendiente) {
      T("N.º de Control: PENDIENTE DE IMPRENTA", R, dy, { s: 9, b: true, c: [0.75, 0.25, 0.05], der: true }); dy += 13;
    } else {
      const nroControl = D.control_fiscal || `00-${String(D.control_interno ?? D.numero ?? 1).padStart(8, "0")}`;
      T(`${esAppSeniatInterno ? "N.º de Control Interno" : "N.º de Control (Ref. SENIAT)"}: ${nroControl}`, R, dy, { s: 9, b: true, der: true }); dy += 13;
    }
  }
  T(`Fecha de emisión: ${fecha(D.fecha_emision)}`, R, dy, { s: 9, der: true }); dy += 13;
  const horaEmi = impEnv?.hora_asignacion || horaCaracas(D.emitido_en);
  if (esFactura && horaEmi) { T(`Hora de emisión: ${horaEmi}`, R, dy, { s: 9, der: true }); dy += 13; }
  if (esFactura && !D.es_nota_credito && !D.es_nota_debito && reglas?.guia_despacho_numero != null) {
    const gNum = `GD-${String(reglas.guia_despacho_numero).padStart(8, "0")}`;
    T(`Guía de Despacho: ${gNum}${reglas.guia_despacho_control ? ` (Ctl: ${reglas.guia_despacho_control})` : ""}`, R, dy, { s: 8.5, der: true }); dy += 12;
  }
  if (!esFactura) { T(`Válido hasta: ${fecha(masDias(D.fecha_emision, Number(reglas.validez_presupuesto_dias ?? 15)))}`, R, dy, { s: 9, der: true }); dy += 13; }
  y = Math.max(ey, dy) + 8;

  if (esDemoPdf) {
    const lsDemo = envolver("DOCUMENTO DEMOSTRATIVO — SIN VALIDEZ FISCAL · Entorno Demo FacturaYa Venezuela (datos ficticios).", ANCHO - 2 * M - 16, 9, true);
    const hDemo = lsDemo.length * 12 + 10;
    caja(y, hDemo, [1, 0.96, 0.88], [0.86, 0.46, 0.08]);
    lsDemo.forEach((l, i) => T(l, M + 8, y + 6 + i * 12, { s: 9, b: true, c: [0.68, 0.3, 0.04] }));
    y += hDemo + 8;
  } else if (esImprentaPruebas) {
    const lsPruebas = envolver("DOCUMENTO DE PRUEBA SIN VALIDEZ FISCAL — Emitido con Imprenta Digital en ambiente Pruebas/Calidad.", ANCHO - 2 * M - 16, 9, true);
    const hPruebas = lsPruebas.length * 12 + 10;
    caja(y, hPruebas, [0.99, 0.92, 0.92], [0.82, 0.16, 0.14]);
    lsPruebas.forEach((l, i) => T(l, M + 8, y + 6 + i * 12, { s: 9, b: true, c: [0.72, 0.12, 0.12] }));
    y += hPruebas + 8;
  }

  const fechaCortePdf = /^\d{4}-\d{2}-\d{2}$/.test(String(reglas?.providencia_entrada_vigor ?? "").trim()) ? String(reglas.providencia_entrada_vigor).trim() : "2027-04-19";
  const provDocPdf = (String(D.fecha_emision ?? "").trim().slice(0, 10) || new Date().toISOString().slice(0, 10)) < fechaCortePdf ? "Providencia SENIAT SNAT/2011/0071" : "Providencia SENIAT SNAT/2026/00093";
  if (esFormal && esFactura) {
    const lsFormal = envolver(`CONTRIBUYENTES FORMALES DEL IVA · SIN DERECHO A CRÉDITO FISCAL (${provDocPdf})`, ANCHO - 2 * M - 16, 9, true);
    const hFormal = lsFormal.length * 12 + 10;
    caja(y, hFormal, [0.95, 0.97, 0.99], [0.16, 0.34, 0.66]);
    lsFormal.forEach((l, i) => T(l, M + 8, y + 6 + i * 12, { s: 9, b: true, c: [0.12, 0.28, 0.54] }));
    y += hFormal + 8;
  }

  if (D.estado === "ANULADO") {
    const ls = envolver(`DOCUMENTO ANULADO el ${fecha(D.anulado_en)}. Motivo: ${D.motivo_anulacion || ""}`, ANCHO - 2 * M - 16, 9, true), h = ls.length * 12 + 10;
    caja(y, h, [0.98, 0.9, 0.9], [0.85, 0.15, 0.15]); ls.forEach((l, i) => T(l, M + 8, y + 6 + i * 12, { s: 9, b: true, c: [0.7, 0.1, 0.1] })); y += h + 10;
  }
  if (esNc || esNd) {
    const numAf = FA?.numero ?? reglas.factura_afectada_numero, fecAf = FA?.fecha_emision ?? reglas.factura_afectada_fecha, ctlAf = FA?.control_fiscal || FA?.control_interno || reglas.factura_afectada_control;
    const fmtCtlAf = (v) => {
      const s = String(v ?? "").trim();
      if (!s) return "";
      return s.includes("-") ? s : /^\d+$/.test(s) ? `00-${s.padStart(8, "0")}` : s;
    };
    const mtoAfBs = FA?.total_bs ?? reglas.factura_afectada_total_bs;
    const mtoAfUsd = FA?.total_usd ?? reglas.factura_afectada_total_usd;
    const montoAfTxt = mtoAfBs != null ? `  ·  Monto orig.: Bs. ${num(mtoAfBs)}${mtoAfUsd != null ? ` (ref. $ ${num(mtoAfUsd)})` : ""}` : "";
    const refTxt = `FACTURA AFECTADA (${provDocPdf}): Factura N.º ${String(numAf ?? "").padStart(8, "0")}  ·  Fecha: ${fecha(fecAf)}${ctlAf ? `  ·  Control: ${fmtCtlAf(ctlAf)}` : ""}${montoAfTxt}`;
    const motTxt = `Motivo de ${esNd ? "la nota de débito / recargo" : "la devolución / ajuste"}: ${D.motivo_nc || D.nota || ""}`;
    const ls = [...envolver(refTxt, ANCHO - 2 * M - 16, 9, true), ...envolver(motTxt, ANCHO - 2 * M - 16, 9)], h = ls.length * 12 + 10;
    caja(y, h, [0.94, 0.96, 1], [0.16, 0.34, 0.66]);
    ls.forEach((l, i) => T(l, M + 8, y + 6 + i * 12, { s: 9, b: i === 0, c: [0.1, 0.25, 0.55] }));
    y += h + 10;
  }

  // ---- cliente
  const datosCliente = [["Cliente", D.cliente_nombre], ["RIF / C.I.", D.cliente_rif], D.cliente_direccion && ["Dirección", D.cliente_direccion], D.cliente_whatsapp && ["WhatsApp", bonito(D.cliente_whatsapp)]].filter(Boolean);
  const textoCliente = datosCliente.flatMap(([k, v]) => envolver(v, 400, 10).map((l, i) => [i === 0 ? k : "", l]));
  const hc = textoCliente.length * 14 + 12;
  caja(y, hc, [0.95, 0.96, 0.98]); textoCliente.forEach(([k, v], i) => { T(k, M + 8, y + 6 + i * 14, { s: 9, c: [0.4, 0.4, 0.4] }); T(v, M + 80, y + 6 + i * 14, { s: 10, b: k === "Cliente" }); });
  y += hc + 12;

  // ---- renglones (Art. 13 SNAT/2011/0071: valor unitario expresado en Bs. cuando existe tasa BCV)
  const mostrarPuBs = esFactura && Number(D.tasa_e8) > 0;
  const col = { cant: M + 4, desc: M + 48, pu: 374, iva: 422, usd: 488, bs: R - 2 };
  const encabezadoTabla = () => {
    caja(y, 18, [0.16, 0.34, 0.66]);
    const c = [1, 1, 1];
    T("Cant.", col.cant, y + 4, { s: 8.5, b: true, c }); T("Descripción", col.desc, y + 4, { s: 8.5, b: true, c });
    T(mostrarPuBs ? "P. unit. Bs." : "P. unit. USD", col.pu, y + 4, { s: 8.5, b: true, c, der: true }); T("IVA", col.iva, y + 4, { s: 8.5, b: true, c, der: true });
    T("Monto USD", col.usd, y + 4, { s: 8.5, b: true, c, der: true }); T("Monto Bs.", col.bs, y + 4, { s: 8.5, b: true, c, der: true });
    y += 22;
  };
  encabezadoTabla();
  for (const l of lineas) {
    const descMostrada = l.alicuota_cent === 0 ? `${l.descripcion} (E)` : l.descripcion;
    const ds = envolver(descMostrada, col.pu - col.desc - 72, 9.5), h = ds.length * 12 + 6;
    if (y + h > ALTO - M - 30) { nueva(); encabezadoTabla(); }
    const puMostrar = mostrarPuBs ? usdABs(l.precio_usd, D.tasa_e8) : l.precio_usd;
    T(cantidadTexto(l.cantidad_milli), col.cant, y + 3, { s: 9.5 });
    ds.forEach((t, i) => T(t, col.desc, y + 3 + i * 12, { s: 9.5 }));
    T(num(puMostrar), col.pu, y + 3, { s: 9.5, der: true }); T(l.alicuota_cent === 0 ? etiquetaExencionPdf(l.tipo_exencion) : `${l.alicuota_cent / 100}%`, col.iva, y + 3, { s: 9.5, der: true });
    T(num(l.monto_usd), col.usd, y + 3, { s: 9.5, der: true }); T(num(l.monto_bs), col.bs, y + 3, { s: 9.5, der: true });
    pag.drawLine({ start: { x: M, y: ALTO - y - h }, end: { x: R, y: ALTO - y - h }, thickness: 0.4, color: rgb(0.85, 0.85, 0.85) });
    y += h;
  }

  // ---- totales (USD de referencia; Bs. son los montos legales)
  const filas = [];
  for (const i of impuestos) {
    if (i.alicuota_cent === 0) {
      const exoU = i.exonerada_usd ?? 0, nsU = i.no_sujeta_usd ?? 0, exU = i.exenta_usd ?? (i.base_usd - exoU - nsU);
      const exoB = i.exonerada_bs ?? 0, nsB = i.no_sujeta_bs ?? 0, exB = i.exenta_bs ?? (i.base_bs - exoB - nsB);
      let agr = 0;
      if (exU || exB) { filas.push(["Monto exento", exU, exB]); agr++; }
      if (exoU || exoB) { filas.push(["Monto exonerado", exoU, exoB]); agr++; }
      if (nsU || nsB) { filas.push(["Monto no sujeto", nsU, nsB]); agr++; }
      if (!agr) filas.push(["Monto exento", i.base_usd, i.base_bs]);
    } else {
      filas.push([`Base imponible ${i.alicuota_cent / 100}%`, i.base_usd, i.base_bs]);
      filas.push([`IVA ${i.alicuota_cent / 100}%`, i.iva_usd, i.iva_bs]);
    }
  }
  if (D.aplica_igtf && D.igtf_usd > 0) {
    const alicIgtf = (D.igtf_alicuota_cent || 300) / 100;
    const totalConIvaUsd = (D.subtotal_usd ?? 0) + (D.iva_usd ?? 0);
    const totalConIvaBs = (D.subtotal_bs ?? 0) + (D.iva_bs ?? 0);
    filas.push(["Subtotal + IVA", totalConIvaUsd, totalConIvaBs]);
    if ((D.igtf_base_usd ?? 0) > 0 && D.igtf_base_usd < totalConIvaUsd) {
      filas.push(["Base IGTF (divisas)", D.igtf_base_usd, D.igtf_base_bs ?? 0]);
    }
    filas.push([`IGTF (${alicIgtf}%)`, D.igtf_usd, D.igtf_bs ?? 0]);
  }
  const notaLineas = D.nota ? envolver(`Nota: ${D.nota}`, ANCHO - 2 * M, 9) : [];
  const cambio = envolver(reglas.leyenda_cambio || "", ANCHO - 2 * M, 8);
  const necesario = 30 + filas.length * 14 + 30 + 14 + cambio.length * 11 + notaLineas.length * 12 + 20;
  if (y + necesario > ALTO - M - 24) nueva();
  y += 10;
  T("USD", col.usd, y, { s: 8, c: [0.45, 0.45, 0.45], der: true }); T("Bs.", col.bs, y, { s: 8, c: [0.45, 0.45, 0.45], der: true }); y += 13;
  for (const [t, u, b] of filas) { T(t, col.pu - 60, y, { s: 9.5 }); T(num(u), col.usd, y, { s: 9.5, der: true }); T(num(b), col.bs, y, { s: 9.5, der: true }); y += 14; }
  pag.drawLine({ start: { x: col.pu - 60, y: ALTO - y + 2 }, end: { x: R, y: ALTO - y + 2 }, thickness: 0.8, color: rgb(0.2, 0.2, 0.2) }); y += 4;
  T(D.aplica_igtf && D.igtf_usd > 0 ? "TOTAL + IGTF" : "TOTAL", col.pu - 60, y, { s: 12, b: true }); T(num(D.total_usd), col.usd, y, { s: 12, b: true, der: true }); T(num(D.total_bs), col.bs, y, { s: 12, b: true, der: true }); y += 26;

  T(`Tasa de cambio BCV: Bs. ${tasaTexto(D.tasa_e8)} por USD`, M, y, { s: 9, b: true }); y += 14;
  cambio.forEach((l) => { T(l, M, y, { s: 8, c: [0.4, 0.4, 0.4] }); y += 11; });
  y += 4; notaLineas.forEach((l) => { T(l, M, y, { s: 9 }); y += 12; });

  const etqProvPdf = etiquetaProvidenciaPdf(D.fecha_emision, fechaCortePdf);
  paginas.forEach((p, i) => { // pie de cada página
    if (esImprentaSellada) {
      const razonImp = impEnv?.imprenta_razon_social || impEnv?.proveedor || "Imprenta Digital Autorizada";
      const fechaHoraImp = impEnv?.fecha_asignacion ? ` · Asignado: ${impEnv.fecha_asignacion}${impEnv.hora_asignacion ? ` ${impEnv.hora_asignacion}` : ""}` : "";
      const autImp = impEnv?.imprenta_autorizacion || `Imprenta Digital Autorizada por el SENIAT · ${etqProvPdf}`;
      const lineaImp = `COPIA INTERNA DE RESPALDO · Imprenta Digital: ${razonImp} · Control: ${D.control_fiscal}${fechaHoraImp}`;
      const maxAnchoPie = ANCHO - 2 * M;
      let tamPieImp = 6.8;
      while (tamPieImp > 5.0 && fb.widthOfTextAtSize(limpio(lineaImp), tamPieImp) > maxAnchoPie) tamPieImp -= 0.3;
      const lineaImpFinal = fb.widthOfTextAtSize(limpio(lineaImp), tamPieImp) > maxAnchoPie
        ? `${lineaImp.slice(0, Math.max(40, Math.floor((lineaImp.length * maxAnchoPie) / fb.widthOfTextAtSize(limpio(lineaImp), tamPieImp)) - 3))}…`
        : lineaImp;
      T(lineaImpFinal, M, ALTO - 49, { s: tamPieImp, b: true, c: [0.22, 0.28, 0.38], p });
      T(`${autImp} · El documento fiscal legal con QR es el PDF emitido por la Imprenta Digital.`, M, ALTO - 39, { s: 6.6, c: [0.42, 0.46, 0.52], p });
    } else if (esAppSeniatDoc) {
      T("Ejemplar de control interno · Sin validez fiscal ni derecho a crédito fiscal", M, ALTO - 49, { s: 7.4, b: true, c: [0.35, 0.25, 0.12], p });
      T("Respaldo administrativo. Documento fiscal sujeto a emisión por medio autorizado (SNAT/2026/00093).", M, ALTO - 39, { s: 6.7, c: [0.45, 0.45, 0.48], p });
    }
    T(`Página ${i + 1} de ${paginas.length}  ·  Conforme a ${etqProvPdf}`, ANCHO / 2 + 115, ALTO - 28, { s: 7.5, c: [0.55, 0.55, 0.55], der: true, p });
  });
  return pdf.save();
}

// ------------------------------------------------------------------ RECIBO DE PAGO (comprobante interno, sin valor fiscal)
const METODO = { PAGO_MOVIL: "Pago móvil", TRANSFERENCIA: "Transferencia", EFECTIVO: "Efectivo", ZELLE: "Zelle", BINANCE: "Binance Pay", PAYPAL: "PayPal", RETENCION_IVA: "Retención IVA SENIAT", RETENCION_ISLR: "Retención ISLR (Decreto 1.808)", OTRO: "Otro" };
export const metodoNombre = (m) => METODO[m] ?? m;
export const numeroRecibo = (n) => String(n).padStart(8, "0");
export const nombreRecibo = (p, esDemo = false) => `${esDemo || p?.es_demo ? "DEMO-" : p.modo === "PRACTICA" ? "PRACTICA-" : ""}Recibo-${numeroRecibo(p.numero)}.pdf`;
const dolar = (c) => `$ ${num(c)}`;

// construirRecibo(PDFLib, { pago, documento, esDemo }) -> Uint8Array. Datos tal como los devuelve GET /api/pagos/:id.
export async function construirRecibo(L, { pago: P, documento: D, esDemo = false }) {
  const { PDFDocument, StandardFonts, rgb, degrees } = L;
  const pdf = await PDFDocument.create();
  const f = await pdf.embedFont(StandardFonts.Helvetica), fb = await pdf.embedFont(StandardFonts.HelveticaBold);
  const permitido = new Set(f.getCharacterSet());
  const limpio = (t) => [...String(t ?? "").replace(/\s+/g, " ").trim()].map((ch) => (permitido.has(ch.codePointAt(0)) ? ch : "?")).join("");
  const emisor = JSON.parse(D.emisor_json || "{}"), reglas = JSON.parse(P.reglas_json || "{}"), docReglas = JSON.parse(D.parametros_json || "{}");
  const esDemoPdf = Boolean(esDemo || emisor.es_demo || reglas.es_demo || P?.es_demo || D?.es_demo);
  const logoImg = await incrustarLogo(pdf, emisor.logo_base64);
  const pag = pdf.addPage([ANCHO, ALTO]), R = ANCHO - M;
  const T = (t, x, top, { s = 10, b = false, c = [0.12, 0.12, 0.12], der = false } = {}) => {
    const txt = limpio(t), fuente = b ? fb : f, w = fuente.widthOfTextAtSize(txt, s);
    pag.drawText(txt, { x: der ? x - w : x, y: ALTO - top - s, size: s, font: fuente, color: rgb(...c) }); return w;
  };
  const envolver = (t, max, s, b = false) => {
    const fuente = b ? fb : f, salida = []; let linea = "";
    for (const palabra of limpio(t).split(" ")) {
      const prueba = linea ? `${linea} ${palabra}` : palabra;
      if (linea && fuente.widthOfTextAtSize(prueba, s) > max) { salida.push(linea); linea = palabra; } else linea = prueba;
    }
    if (linea) salida.push(linea); return salida.length ? salida : [""];
  };
  const caja = (top, alto, relleno, borde) => pag.drawRectangle({ x: M, y: ALTO - top - alto, width: ANCHO - 2 * M, height: alto, color: rgb(...relleno), borderColor: borde ? rgb(...borde) : undefined, borderWidth: borde ? 1 : 0 });
  const diagonal = (txt, size, color, opacity, dy) => {
    const w = fb.widthOfTextAtSize(txt, size), a = (35 * Math.PI) / 180, h = size * 0.7;
    pag.drawText(txt, { x: ANCHO / 2 - (w / 2) * Math.cos(a) + (h / 2) * Math.sin(a), y: ALTO / 2 - dy - (w / 2) * Math.sin(a) - (h / 2) * Math.cos(a), size, font: fb, color: rgb(...color), rotate: degrees(35), opacity });
  };
  if (esDemoPdf) diagonal("DEMO - SIN VALIDEZ FISCAL", 34, [0.82, 0.42, 0.08], 0.28, 120);
  else if (P.modo === "PRACTICA") diagonal("PRÁCTICA - SIN VALOR", 40, [0.6, 0.6, 0.6], 0.4, 150);
  if (P.estado === "ANULADO") diagonal("ANULADO", 100, [0.85, 0.15, 0.15], 0.22, -40);

  let y = M, ey = y;
  if (logoImg) {
    const esc = Math.min(115 / logoImg.width, 40 / logoImg.height, 1);
    const lw = logoImg.width * esc, lh = logoImg.height * esc;
    pag.drawImage(logoImg, { x: M, y: ALTO - ey - lh, width: lw, height: lh });
    ey += lh + 6;
  }
  T(emisor.nombre_razon_social, M, ey, { s: 14, b: true }); ey += 19;
  T(`RIF: ${aRifSeniat(emisor.rif)}`, M, ey); ey += 14;
  for (const l of envolver(emisor.direccion_fiscal, 280, 9)) { T(l, M, ey, { s: 9 }); ey += 12; }
  const contacto = [emisor.telefono, emisor.email].filter(Boolean).join("  ·  ");
  if (contacto) { T(contacto, M, ey, { s: 9 }); ey += 12; }
  let dy = y;
  T("RECIBO DE PAGO", R, dy, { s: 17, b: true, der: true }); dy += 25;
  T(`N.º: ${numeroRecibo(P.numero)}`, R, dy, { s: 11, b: true, der: true }); dy += 15;
  T(`Fecha del pago: ${fecha(P.fecha_pago)}`, R, dy, { s: 9, der: true }); dy += 13;
  y = Math.max(ey, dy) + 10;

  if (esDemoPdf) {
    const lsDemo = envolver("DOCUMENTO DEMOSTRATIVO — SIN VALIDEZ FISCAL · Entorno Demo FacturaYa Venezuela (datos ficticios).", ANCHO - 2 * M - 16, 9, true);
    const hDemo = lsDemo.length * 12 + 10;
    caja(y, hDemo, [1, 0.96, 0.88], [0.86, 0.46, 0.08]);
    lsDemo.forEach((l, i) => T(l, M + 8, y + 6 + i * 12, { s: 9, b: true, c: [0.68, 0.3, 0.04] }));
    y += hDemo + 10;
  }

  if (P.estado === "ANULADO") {
    const ls = envolver(`RECIBO ANULADO el ${fecha(P.anulado_en)}. Motivo: ${P.motivo_anulacion || ""}`, ANCHO - 2 * M - 16, 9, true), h = ls.length * 12 + 10;
    caja(y, h, [0.98, 0.9, 0.9], [0.85, 0.15, 0.15]); ls.forEach((l, i) => T(l, M + 8, y + 6 + i * 12, { s: 9, b: true, c: [0.7, 0.1, 0.1] })); y += h + 10;
  }
  const nroControl = D.tipo === "FACTURA" ? (D.control_fiscal || `00-${String(D.control_interno ?? D.numero ?? 1).padStart(8, "0")}`) : null;
  const nroPresupuesto = D.presupuesto_numero != null ? `P-${String(D.presupuesto_numero).padStart(6, "0")}` : null;
  let detEf = null;
  if (P.detalle_efectivo_json) {
    try { detEf = typeof P.detalle_efectivo_json === "string" ? JSON.parse(P.detalle_efectivo_json) : P.detalle_efectivo_json; } catch { detEf = null; }
  }
  const fmtBilletePdf = (b, mon) => {
    const val = b.denominacion_cent / 100;
    const et = mon === "BS" ? `Bs.${val}` : `$${val}`;
    return `${b.cantidad}x${et}`;
  };
  const billetesTxt = detEf?.billetes?.length ? detEf.billetes.map((b) => fmtBilletePdf(b, detEf.moneda || P.moneda)).join(", ") : "";
  const vueltoTxt = detEf && detEf.vuelto_cent > 0
    ? (detEf.vuelto_moneda === "BS" ? `Bs. ${num(detEf.vuelto_entregado_cent)}` : dolar(detEf.vuelto_entregado_cent))
    : "";
  const filas = [
    ["Recibimos de", D.cliente_nombre], ["RIF / C.I.", D.cliente_rif],
    ["Por concepto de", `${D.tipo === "FACTURA" ? (D.es_nota_debito ? "Pago de la Nota de Débito N.º" : "Pago de la factura N.º") : "Abono al presupuesto N.º"} ${numeroDoc(D)}`],
    nroControl && ["N.º de Control Fiscal", nroControl],
    nroPresupuesto && ["Presupuesto de origen N.º", nroPresupuesto],
    ["Forma de pago", `${metodoNombre(P.metodo)} (${P.moneda === "BS" ? "Bolívares" : P.moneda === "EUR" ? "Divisas EUR" : "Divisas USD"})`],
    P.comprobante_retencion && [P.es_retencion_islr ? `Comprobante Retención ISLR (${P.porcentaje_retencion || ""}%)` : "Comprobante Retención SENIAT", P.comprobante_retencion],
    P.referencia && P.referencia !== P.comprobante_retencion && ["Referencia", P.referencia],
    P.banco_emisor && ["Banco emisor", P.banco_emisor],
    P.banco_receptor && ["Banco receptor", P.banco_receptor],
    P.pagador_nombre && ["Titular / Pagador", P.pagador_documento ? `${P.pagador_nombre} (${P.pagador_documento})` : P.pagador_nombre],
    !P.pagador_nombre && P.pagador_documento && ["C.I. / RIF del pagador", P.pagador_documento],
    P.pagador_contacto && ["Contacto del pago", P.pagador_contacto],
    billetesTxt && ["Billetes recibidos", `${billetesTxt} (${detEf.moneda === "BS" ? `Bs. ${num(detEf.recibido_cent)}` : dolar(detEf.recibido_cent)})`],
    vueltoTxt && ["Vuelto entregado", detEf.vuelto_moneda !== detEf.moneda && detEf.vuelto_tasa_e8 ? `${vueltoTxt} (tasa Bs. ${tasaTexto(detEf.vuelto_tasa_e8)})` : vueltoTxt],
    ["Monto recibido", P.moneda === "BS" ? `Bs. ${num(P.monto_recibido)}` : P.moneda === "EUR" ? `EUR ${num(P.monto_recibido)}` : dolar(P.monto_recibido)],
    P.moneda === "BS" && ["Tasa BCV del día del pago", `Bs. ${tasaTexto(P.tasa_e8)} por USD`],
    P.moneda === "EUR" && ["Tasa BCV EUR del día del pago", `Bs. ${tasaTexto(P.tasa_eur_e8)} por EUR`],
    P.moneda === "EUR" && ["Tasa BCV USD del día del pago", `Bs. ${tasaTexto(P.tasa_e8)} por USD`],
    ["Equivale a (acreditado)", dolar(P.monto_usd)], ["Total del documento", dolar(D.total_usd)],
    ["Saldo después de este pago", P.saldo_despues_usd === 0 ? `${dolar(0)}  (PAGADO)` : dolar(P.saldo_despues_usd)],
  ].filter(Boolean);
  const alto = filas.length * 20 + 14;
  caja(y, alto, [0.95, 0.96, 0.98]);
  filas.forEach(([k, v], i) => { T(k, M + 10, y + 9 + i * 20, { s: 9.5, c: [0.4, 0.4, 0.4] }); T(v, M + 190, y + 8 + i * 20, { s: 10.5, b: ["Monto recibido", "Equivale a (acreditado)", "Recibimos de"].includes(k) }); });
  y += alto + 14;
  if (P.nota) { for (const l of envolver(`Nota: ${P.nota}`, ANCHO - 2 * M, 9)) { T(l, M, y, { s: 9 }); y += 12; } y += 4; }
  for (const l of envolver("Comprobante de cobro vinculado a documento emitido conforme a normativa SENIAT.", ANCHO - 2 * M, 8)) { T(l, M, y, { s: 8, c: [0.45, 0.45, 0.45] }); y += 11; }
  const corteReciboRaw = String(reglas?.providencia_entrada_vigor ?? docReglas?.providencia_entrada_vigor ?? "").trim();
  const corteRecibo = /^\d{4}-\d{2}-\d{2}$/.test(corteReciboRaw) ? corteReciboRaw : "2027-04-19";
  const pieReciboProv = (String(P.fecha_pago ?? P.fecha ?? D.fecha_emision ?? "").trim().slice(0, 10) || new Date().toISOString().slice(0, 10)) < corteRecibo ? "Providencia SENIAT SNAT/2011/0071" : "Providencia SENIAT SNAT/2026/00093";
  T(`FacturaYa Venezuela (facturayave.com) · ${pieReciboProv}`, ANCHO / 2 + 90, ALTO - 28, { s: 7.5, c: [0.55, 0.55, 0.55], der: true });
  return pdf.save();
}

// ------------------------------------------------------------------ COMPROBANTE DE RETENCIÓN PRACTICADA A PROVEEDORES (IVA SNAT/2025/000054 · ISLR Decreto 1.808)
export const nombreComprobanteRetencion = (ret, esDemo = false) =>
  `${esDemo ? "DEMO-" : ret?.modo === "PRACTICA" ? "PRACTICA-" : ""}Comprobante-Retencion-${ret?.tipo_impuesto || "IVA"}-${ret?.numero_comprobante || ret?.id || "0"}.pdf`;

export async function construirPdfComprobanteRetencion(L, { retencion: R, compra: C = null, negocio = {}, esDemo = false }) {
  const { PDFDocument, StandardFonts, rgb, degrees } = L;
  const pdf = await PDFDocument.create();
  const f = await pdf.embedFont(StandardFonts.Helvetica), fb = await pdf.embedFont(StandardFonts.HelveticaBold);
  const permitido = new Set(f.getCharacterSet());
  const limpio = (t) => [...String(t ?? "").replace(/\s+/g, " ").trim()].map((ch) => (permitido.has(ch.codePointAt(0)) ? ch : "?")).join("");
  const logoImg = await incrustarLogo(pdf, negocio?.logo_base64);
  const pag = pdf.addPage([ANCHO, ALTO]), Rgt = ANCHO - M;
  const esIva = R.tipo_impuesto === "IVA";

  const T = (t, x, top, { s = 10, b = false, c = [0.12, 0.12, 0.12], der = false } = {}) => {
    const txt = limpio(t), fuente = b ? fb : f, w = fuente.widthOfTextAtSize(txt, s);
    pag.drawText(txt, { x: der ? x - w : x, y: ALTO - top - s, size: s, font: fuente, color: rgb(...c) });
    return w;
  };
  const envolver = (t, max, s, b = false) => {
    const fuente = b ? fb : f, salida = []; let linea = "";
    for (const palabra of limpio(t).split(" ")) {
      const prueba = linea ? `${linea} ${palabra}` : palabra;
      if (linea && fuente.widthOfTextAtSize(prueba, s) > max) { salida.push(linea); linea = palabra; } else linea = prueba;
    }
    if (linea) salida.push(linea);
    return salida.length ? salida : [""];
  };
  const caja = (top, alto, relleno, borde) => pag.drawRectangle({ x: M, y: ALTO - top - alto, width: ANCHO - 2 * M, height: alto, color: rgb(...relleno), borderColor: borde ? rgb(...borde) : undefined, borderWidth: borde ? 1 : 0 });
  const diagonal = (txt, size, color, opacity, dy) => {
    const w = fb.widthOfTextAtSize(txt, size), a = (35 * Math.PI) / 180, h = size * 0.7;
    pag.drawText(txt, { x: ANCHO / 2 - (w / 2) * Math.cos(a) + (h / 2) * Math.sin(a), y: ALTO / 2 - dy - (w / 2) * Math.sin(a) - (h / 2) * Math.cos(a), size, font: fb, color: rgb(...color), rotate: degrees(35), opacity });
  };
  if (esDemo) diagonal("DEMO - SIN VALIDEZ FISCAL", 34, [0.82, 0.42, 0.08], 0.28, 120);
  else if (R.modo === "PRACTICA") diagonal("PRÁCTICA - SIN VALOR", 40, [0.6, 0.6, 0.6], 0.4, 150);
  if (R.estado === "ANULADA") diagonal("ANULADA", 100, [0.85, 0.15, 0.15], 0.22, -40);

  let y = M, ey = y;
  if (logoImg) {
    const escImg = Math.min(110 / logoImg.width, 38 / logoImg.height, 1);
    const lw = logoImg.width * escImg, lh = logoImg.height * escImg;
    pag.drawImage(logoImg, { x: M, y: ALTO - ey - lh, width: lw, height: lh });
    ey += lh + 6;
  }
  T("AGENTE DE RETENCIÓN", M, ey, { s: 8, b: true, c: [0.16, 0.34, 0.66] }); ey += 12;
  T(negocio?.nombre_razon_social || "Emisor", M, ey, { s: 13, b: true }); ey += 17;
  T(`RIF: ${aRifSeniat(negocio?.rif || "")}`, M, ey, { s: 10 }); ey += 13;
  for (const l of envolver(negocio?.direccion_fiscal || "", 265, 8.5)) { T(l, M, ey, { s: 8.5 }); ey += 11; }

  let dy = y;
  T(esIva ? "COMPROBANTE DE RETENCIÓN DE IVA" : "COMPROBANTE DE RETENCIÓN DE ISLR", Rgt, dy, { s: 12.5, b: true, c: [0.16, 0.34, 0.66], der: true }); dy += 18;
  T(`N.º Comprobante: ${R.numero_comprobante}`, Rgt, dy, { s: 11, b: true, der: true }); dy += 15;
  if (R.control_fiscal) { T(`N.º Control Imprenta: ${R.control_fiscal}`, Rgt, dy, { s: 9.5, b: true, der: true }); dy += 13; }
  T(`Fecha de emisión: ${fecha(R.fecha_retencion)}`, Rgt, dy, { s: 9.5, der: true }); dy += 13;
  T(`Fecha de entrega: ${R.fecha_entrega ? fecha(R.fecha_entrega) : "____/____/________"}`, Rgt, dy, { s: 9, c: [0.35, 0.35, 0.35], der: true }); dy += 13;
  T(`Período Fiscal: ${R.periodo_ym}`, Rgt, dy, { s: 9.5, der: true }); dy += 13;
  T(esIva ? "Providencia SENIAT SNAT/2025/000054" : "Decreto N.º 1.808 (Reglamento ISLR)", Rgt, dy, { s: 8, c: [0.4, 0.4, 0.4], der: true }); dy += 12;
  y = Math.max(ey, dy) + 12;

  if (R.estado === "ANULADA") {
    const ls = envolver(`COMPROBANTE ANULADO el ${fecha(R.anulado_en)}. Motivo: ${R.motivo_anulacion || ""}`, ANCHO - 2 * M - 16, 9, true);
    const hAnu = ls.length * 12 + 10;
    caja(y, hAnu, [0.98, 0.9, 0.9], [0.85, 0.15, 0.15]);
    ls.forEach((l, i) => T(l, M + 8, y + 6 + i * 12, { s: 9, b: true, c: [0.7, 0.1, 0.1] }));
    y += hAnu + 10;
  }

  // Sujeto retenido (proveedor) — incluye domicilio y correo (SNAT/2026/00093 Art. 18)
  const dirProvLineas = R.proveedor_direccion ? envolver(`Domicilio: ${R.proveedor_direccion}`, ANCHO - 2 * M - 20, 8.5) : [];
  const mailProvTxt = R.proveedor_email ? `Correo: ${R.proveedor_email}` : "";
  const extraProvLineas = [...dirProvLineas, ...(mailProvTxt ? [mailProvTxt] : [])];
  const hProv = 40 + (extraProvLineas.length ? extraProvLineas.length * 11 + 6 : 0);
  caja(y, hProv, [0.95, 0.96, 0.98], [0.84, 0.87, 0.92]);
  T("SUJETO RETENIDO (PROVEEDOR)", M + 10, y + 7, { s: 8, b: true, c: [0.16, 0.34, 0.66] });
  T(R.proveedor_nombre || "", M + 10, y + 20, { s: 11, b: true });
  T(`RIF / C.I.: ${aRifSeniat(R.proveedor_rif || "")}`, Rgt - 10, y + 20, { s: 10, b: true, der: true });
  extraProvLineas.forEach((l, idx) => T(l, M + 10, y + 36 + idx * 11, { s: 8.5, c: [0.32, 0.34, 0.38] }));
  y += hProv + 14;

  // Detalle de la operación y cálculo legal
  const tipoDocTxt = R.compra_tipo_documento === "NOTA_CREDITO" ? "Nota de Crédito" : R.compra_tipo_documento === "NOTA_DEBITO" ? "Nota de Débito" : "Factura";
  const pctTxt = `${(Number(R.porcentaje_cent || 0) / 100).toLocaleString("es-VE", { maximumFractionDigits: 2 })}%`;
  const filas = [
    ["Tipo de documento", tipoDocTxt],
    ["N.º de documento", R.factura_numero || ""],
    R.control_numero && ["N.º de Control", R.control_numero],
    C?.fecha && ["Fecha del documento", fecha(C.fecha)],
    C?.total_bs != null && ["Total del documento (Bs.)", `Bs. ${num(C.total_bs)}`],
    ["Base imponible (Bs.)", `Bs. ${num(R.base_imponible_bs || 0)}`],
    esIva && ["IVA causado en compra (Bs.)", `Bs. ${num(R.iva_compra_bs || 0)}`],
    !esIva && ["Concepto Decreto 1.808", `${R.concepto_codigo || "053"} — ${R.concepto_descripcion || "Retención ISLR"}`],
    ["Porcentaje de retención aplicado", pctTxt],
    !esIva && (R.sustraendo_bs || 0) > 0 && ["Sustraendo aplicado (Bs.)", `Bs. ${num(R.sustraendo_bs)}`],
    ["TOTAL IMPUESTO RETENIDO (Bs.)", `Bs. ${num(R.monto_retenido_bs || 0)}`],
  ].filter(Boolean);

  const altoCaja = filas.length * 22 + 16;
  caja(y, altoCaja, [0.97, 0.98, 1], [0.16, 0.34, 0.66]);
  filas.forEach(([k, v], i) => {
    const esTotal = k.startsWith("TOTAL");
    T(k, M + 12, y + 10 + i * 22, { s: esTotal ? 10.5 : 9.5, b: esTotal, c: esTotal ? [0.1, 0.25, 0.55] : [0.35, 0.35, 0.35] });
    T(v, Rgt - 12, y + 9 + i * 22, { s: esTotal ? 12 : 10, b: esTotal || k === "N.º de documento", der: true });
  });
  y += altoCaja + 22;

  const notaLegal = esIva
    ? "Comprobante emitido conforme al Art. 11 de la Ley del IVA y la Providencia Administrativa SENIAT SNAT/2025/000054. El monto retenido deberá ser enterado al Tesoro Nacional por el Agente de Retención en el período quincenal correspondiente."
    : "Comprobante emitido conforme al Decreto N.º 1.808 (Reglamento Parcial de la Ley de ISLR en materia de Retenciones). Sirve de soporte fiscal para el proveedor retenido y la relación anual ARC.";
  for (const l of envolver(notaLegal, ANCHO - 2 * M, 8.5)) { T(l, M, y, { s: 8.5, c: [0.38, 0.38, 0.38] }); y += 12; }

  // Bloque de firmas
  y += 40;
  pag.drawLine({ start: { x: M + 20, y: ALTO - y }, end: { x: M + 220, y: ALTO - y }, thickness: 0.8, color: rgb(0.3, 0.3, 0.3) });
  pag.drawLine({ start: { x: Rgt - 220, y: ALTO - y }, end: { x: Rgt - 20, y: ALTO - y }, thickness: 0.8, color: rgb(0.3, 0.3, 0.3) });
  T("Firma y Sello · Agente de Retención", M + 45, y + 6, { s: 8.5, c: [0.35, 0.35, 0.35] });
  T("Recibido por · Sujeto Retenido", Rgt - 185, y + 6, { s: 8.5, c: [0.35, 0.35, 0.35] });

  if (R.control_fiscal) {
    T(`Emitido mediante Imprenta Digital Autorizada · N.º Control: ${R.control_fiscal} (SNAT/2026/00093 Art. 18 num. 9).`, M, ALTO - 40, { s: 7, c: [0.35, 0.38, 0.44] });
  }
  T("FacturaYa Venezuela (facturayave.com) · Comprobante de Retención Fiscal SENIAT", Rgt, ALTO - 28, { s: 7.5, c: [0.55, 0.55, 0.55], der: true });
  return pdf.save();
}

export function nombrePdfGuiaDespacho(g, esDemo = false) {
  const pref = esDemo ? "DEMO-" : g?.modo === "PRACTICA" ? "PRACTICA-" : "";
  const tipo = g?.tipo_entrega === "ORDEN_ENTREGA" ? "Orden-Entrega" : "Guia-Despacho";
  const cod = `${g?.tipo_entrega === "ORDEN_ENTREGA" ? "OE" : "GD"}-${String(Number(g?.numero || 0)).padStart(8, "0")}`;
  return `${pref}${tipo}-${cod}${g?.estado === "ANULADA" ? "-ANULADA" : ""}.pdf`;
}

export async function construirPdfGuiaDespacho(L, { guia: G, negocio = {}, esDemo = false }) {
  if (!G || !G.numero) throw new Error("Guía de despacho inválida para generar PDF.");
  const { PDFDocument, StandardFonts, rgb, degrees } = L;
  const pdf = await PDFDocument.create();
  const f = await pdf.embedFont(StandardFonts.Helvetica), fb = await pdf.embedFont(StandardFonts.HelveticaBold);
  const permitido = new Set(f.getCharacterSet());
  const limpio = (t) => [...String(t ?? "").replace(/\s+/g, " ").trim()].map((ch) => (permitido.has(ch.codePointAt(0)) ? ch : "?")).join("");
  const em = G.emisor || {};
  const nombreEm = em.nombre_razon_social || negocio?.nombre_razon_social || "Emisor";
  const rifEm = aRifSeniat(em.rif || negocio?.rif || "");
  const dirEm = em.direccion_fiscal || negocio?.direccion_fiscal || "";
  const logoImg = await incrustarLogo(pdf, em.logo_base64 || negocio?.logo_base64);
  let pag = pdf.addPage([ANCHO, ALTO]);
  const Rgt = ANCHO - M;

  const T = (txt, x, top, o = {}) => {
    const t = limpio(txt); if (!t) return;
    const font = o.b ? fb : f, size = o.s ?? 10;
    const x2 = o.der ? x - font.widthOfTextAtSize(t, size) : x;
    pag.drawText(t, { x: x2, y: ALTO - top - size, size, font, color: rgb(...(o.c ?? [0.12, 0.14, 0.18])) });
  };
  const envolver = (txt, maxW, size = 9, b = false) => {
    const font = b ? fb : f, palabras = limpio(txt).split(" "), res = [];
    let cur = "";
    for (const p of palabras) {
      if (!p) continue;
      const cand = cur ? `${cur} ${p}` : p;
      if (font.widthOfTextAtSize(cand, size) <= maxW) cur = cand;
      else { if (cur) res.push(cur); cur = p; }
    }
    if (cur) res.push(cur);
    return res;
  };
  const caja = (top, alto, relleno, borde) => pag.drawRectangle({ x: M, y: ALTO - top - alto, width: ANCHO - 2 * M, height: alto, color: rgb(...relleno), borderColor: borde ? rgb(...borde) : undefined, borderWidth: borde ? 1 : 0 });
  const diagonal = (txt, size, color, opacity, dy) => {
    const w = fb.widthOfTextAtSize(txt, size), a = (35 * Math.PI) / 180, h = size * 0.7;
    pag.drawText(txt, { x: ANCHO / 2 - (w / 2) * Math.cos(a) + (h / 2) * Math.sin(a), y: ALTO / 2 - dy - (w / 2) * Math.sin(a) - (h / 2) * Math.cos(a), size, font: fb, color: rgb(...color), rotate: degrees(35), opacity });
  };
  const dibujarMarcasGuia = () => {
    if (esDemo) diagonal("DEMO - SIN VALIDEZ FISCAL", 34, [0.82, 0.42, 0.08], 0.28, 120);
    else if (G.modo === "PRACTICA") diagonal("PRÁCTICA - SIN VALOR", 40, [0.6, 0.6, 0.6], 0.4, 150);
    if (G.estado === "ANULADA") diagonal("ANULADA", 100, [0.85, 0.15, 0.15], 0.22, -40);
  };
  dibujarMarcasGuia();

  let y = M, ey = y;
  if (logoImg) {
    const escImg = Math.min(110 / logoImg.width, 38 / logoImg.height, 1);
    const lw = logoImg.width * escImg, lh = logoImg.height * escImg;
    pag.drawImage(logoImg, { x: M, y: ALTO - ey - lh, width: lw, height: lh });
    ey += lh + 6;
  }
  T(nombreEm, M, ey, { s: 13, b: true }); ey += 17;
  T(`RIF: ${rifEm}`, M, ey, { s: 9.5 }); ey += 13;
  for (const l of envolver(dirEm, 265, 8.5)) { T(l, M, ey, { s: 8.5 }); ey += 11; }

  let dy = y;
  const esOrden = G.tipo_entrega === "ORDEN_ENTREGA";
  const codDoc = `${esOrden ? "OE" : "GD"}-${String(Number(G.numero || 0)).padStart(8, "0")}`;
  T(esOrden ? "ORDEN / NOTA DE ENTREGA" : "GUÍA DE DESPACHO", Rgt, dy, { s: 14, b: true, c: [0.16, 0.34, 0.66], der: true }); dy += 19;
  T(`N.º: ${codDoc}`, Rgt, dy, { s: 11, b: true, der: true }); dy += 15;
  if (G.control_fiscal) { T(`N.º Control Fiscal: ${G.control_fiscal}`, Rgt, dy, { s: 9.5, b: true, der: true }); dy += 13; }
  else { T(`Control Interno: 00-${String(G.control_interno ?? G.numero ?? 1).padStart(8, "0")}`, Rgt, dy, { s: 9, der: true }); dy += 13; }
  T(`Fecha de emisión: ${fecha(G.fecha_emision)}`, Rgt, dy, { s: 9, der: true }); dy += 13;
  const hEmi = horaCaracas(G.emitido_en);
  if (hEmi) { T(`Hora (VET): ${hEmi}`, Rgt, dy, { s: 8.5, der: true }); dy += 12; }
  y = Math.max(ey, dy) + 12;

  if (G.estado === "ANULADA") {
    const ls = envolver(`DOCUMENTO ANULADO el ${fecha(G.anulado_en)}. Motivo: ${G.motivo_anulacion || ""}`, ANCHO - 2 * M - 16, 9, true);
    const hAnu = ls.length * 12 + 10;
    caja(y, hAnu, [0.98, 0.9, 0.9], [0.85, 0.15, 0.15]);
    ls.forEach((l, i) => T(l, M + 8, y + 6 + i * 12, { s: 9, b: true, c: [0.7, 0.1, 0.1] }));
    y += hAnu + 10;
  }

  const infoRuta = [
    `Destinatario: ${G.cliente_nombre || ""} (${aRifSeniat(G.cliente_rif || "")})`,
    `Origen: ${G.origen || ""}`,
    `Destino: ${G.destino || ""}`,
    `Motivo de traslado: ${G.motivo_traslado || "Traslado de mercancía"}`,
    G.factura_numero ? `Factura vinculada: ${String(G.factura_numero).padStart(8, "0")}${G.factura_control_fiscal ? ` · Ctl ${G.factura_control_fiscal}` : ""}` : "",
  ].filter(Boolean);
  const veh = G.vehiculo || {}, cond = G.conductor || {}, par = G.parametros || {};
  const trTxt = [
    cond.nombre ? `Conductor: ${cond.nombre}${cond.rif ? ` (${cond.rif})` : ""}` : "",
    veh.tipo || veh.placa ? `Vehículo: ${veh.tipo || ""} ${veh.placa ? `Placa ${veh.placa}` : ""} ${veh.color ? `(${veh.color})` : ""}` : "",
    cond.transportista ? `Transportista: ${cond.transportista}` : "",
    par.peso_total ? `Peso / capacidad / volumen: ${par.peso_total}` : "Peso / capacidad / volumen: (indicar antes del traslado — SNAT/2026/00093)",
  ].filter(Boolean).join(" · ");
  if (trTxt) infoRuta.push(trTxt);

  const lineasBox = infoRuta.flatMap((tx) => envolver(tx, ANCHO - 2 * M - 20, 9));
  const altoDatos = lineasBox.length * 13 + 14;
  caja(y, altoDatos, [0.96, 0.97, 0.99], [0.84, 0.87, 0.92]);
  lineasBox.forEach((l, i) => T(l, M + 10, y + 8 + i * 13, { s: 9, b: i === 0 }));
  y += altoDatos + 14;

  // Tabla de artículos
  const dibujarCabeceraTablaGuia = () => {
    caja(y, 20, [0.92, 0.94, 0.98]);
    T("Descripción del artículo / mercancía", M + 8, y + 5, { s: 8.5, b: true });
    T("Cant.", M + 315, y + 5, { s: 8.5, b: true, der: true });
    T("Precio USD", M + 395, y + 5, { s: 8.5, b: true, der: true });
    T("IVA", M + 435, y + 5, { s: 8.5, b: true, der: true });
    T("Total USD", Rgt - 8, y + 5, { s: 8.5, b: true, der: true });
    y += 22;
  };
  dibujarCabeceraTablaGuia();

  for (const rg of G.renglones || []) {
    const descGuia = Number(rg.alicuota_cent || 0) === 0 ? `${rg.descripcion || ""} (E)` : (rg.descripcion || "");
    const descLs = envolver(descGuia, 245, 9);
    const altoRg = Math.max(18, descLs.length * 12 + 6);
    if (y + altoRg > ALTO - 110) {
      pag = pdf.addPage([ANCHO, ALTO]);
      y = M;
      dibujarMarcasGuia();
      dibujarCabeceraTablaGuia();
    }
    descLs.forEach((dl, idx) => T(dl, M + 8, y + 4 + idx * 12, { s: 9 }));
    T(cantidadTexto(rg.cantidad_milli || 1000), M + 315, y + 4, { s: 9, der: true });
    T(`$${num(rg.precio_usd || 0)}`, M + 395, y + 4, { s: 9, der: true });
    T(`${Math.round(Number(rg.alicuota_cent || 0) / 100)}%`, M + 435, y + 4, { s: 9, der: true });
    T(`$${num(rg.monto_usd || 0)}`, Rgt - 8, y + 4, { s: 9, b: true, der: true });
    y += altoRg;
    pag.drawLine({ start: { x: M, y: ALTO - y }, end: { x: Rgt, y: ALTO - y }, thickness: 0.4, color: rgb(0.88, 0.9, 0.93) });
  }
  y += 12;

  T(`Tasa BCV ref.: Bs. ${tasaTexto(G.tasa_e8 || 100000000)}`, M, y, { s: 8.5, c: [0.4, 0.4, 0.4] });
  T(`Subtotal: $${num(G.subtotal_usd || 0)} · Bs. ${num(G.subtotal_bs || 0)}`, Rgt, y, { s: 9.5, der: true }); y += 14;
  T(`IVA: $${num(G.iva_usd || 0)} · Bs. ${num(G.iva_bs || 0)}`, Rgt, y, { s: 9.5, der: true }); y += 16;
  T(`TOTAL TRASLADO: $${num(G.total_usd || 0)} · Bs. ${num(G.total_bs || 0)}`, Rgt, y, { s: 11, b: true, c: [0.16, 0.34, 0.66], der: true }); y += 22;

  if (G.nota) {
    for (const l of envolver(`Nota: ${G.nota}`, ANCHO - 2 * M, 8.5)) { T(l, M, y, { s: 8.5, c: [0.38, 0.38, 0.38] }); y += 11; }
  }
  if (!G.control_fiscal || esDemo) {
    T("Ejemplar de control interno · Sin validez fiscal ni derecho a crédito fiscal", M, ALTO - 49, { s: 7.4, b: true, c: [0.35, 0.25, 0.12] });
    T("Respaldo administrativo de traslado. Documento fiscal sujeto a emisión por medio autorizado (SNAT/2026/00093).", M, ALTO - 39, { s: 6.7, c: [0.45, 0.45, 0.48] });
  }
  T("FacturaYa Venezuela (facturayave.com) · Documento de Traslado conforme a SNAT/2026/00093", Rgt, ALTO - 28, { s: 7.5, c: [0.55, 0.55, 0.55], der: true });
  return pdf.save();
}

