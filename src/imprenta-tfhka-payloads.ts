// Módulo oficial de integración con The Factory HKA Venezuela (API Emisión v2 · SNAT/2024/000102).
// Reglas inquebrantables:
// - Toda aritmética monetaria opera EXCLUSIVAMENTE en centavos enteros (jamás decimales flotantes).
// - Las credenciales y el JWT cacheado (vigencia 12 h) se almacenan cifrados con AES-256-GCM.
// - Protección estricta contra URLs locales/privadas en host de Imprenta y enlaces PDF devueltos.

import { usdABs } from "../public/dinero.js";
import { etiquetaExencionImprenta } from "./reglas-fiscales";
import { fechaHoraAsignacionCaracas } from "./imprenta-cg";
import {
  alicuotaATipoImpuestoCg,
  codigoProductoCg,
  formatearCantidadMilliCg,
  formatearCentavosCg,
  formatearTasaCg,
  normalizarCorreoCg,
  normalizarTelefonoCg,
  validarUrlPdfSegura,
  type PayloadImprentaDocumento,
} from "./imprenta-cg-payloads";

export const HOST_TFHKA_DEMO = "https://demoemisionv2.thefactoryhka.com.ve/";
export const HOST_TFHKA_PROD = "https://emisionv2.thefactoryhka.com.ve/";
export const TFHKA_RAZON_SOCIAL_DEFECTO = "THE FACTORY HKA VENEZUELA, C.A.";
export const TFHKA_AUTORIZACION_DEFECTO = "Imprenta Digital Autorizada por el SENIAT · Providencia SNAT/2024/000102";

// ---------------------------------------------------------------- Normalizadores y utilidades puras

export function normalizarHostTfhka(urlRaw: string): string {
  const parsed = new URL(urlRaw.trim());
  let path = parsed.pathname
    .replace(/\/swagger(?:\/index\.html|\/v\d+\/swagger\.json)?\/?$/i, "/")
    .replace(
      /\/(?:Documentos\/Relacionar|EmisionDNF\/constanciaRecepcion|FacturacionLote\/(?:Enviar|Estado)|Correo\/(?:Enviar|Rastreo|EnviaOrden|RastreoOrden)|Autenticacion|Emision|EmisionARC|EmisionDNF|EstadoDocumento|EstadoLote|Anular|AsignarNumeraciones|ListadoAsignaciones|ListadoDocumentos|ConsultaNumeraciones|ConsultaReservaciones|DescargaArchivo|DescargarArchivo|AplicarRetencionISLR|AplicarRetencion|UltimoDocumento|SubirLote|ResultadoLote|Correo)\/?$/i,
      "/"
    );
  if (!path.endsWith("/")) path += "/";
  return `${parsed.origin}${path}`;
}

export function tipoDocumentoTfhka(tipo: "FACTURA" | "NOTA_CREDITO" | "NOTA_DEBITO" | string): "01" | "02" | "03" {
  const t = String(tipo ?? "").toUpperCase();
  if (t === "NOTA_CREDITO" || t === "02") return "02";
  if (t === "NOTA_DEBITO" || t === "03") return "03";
  return "01";
}

export function numeroDocumentoTfhka(numero: number | string): string {
  const s = String(numero ?? "").trim();
  if (/^\d+$/.test(s)) {
    const n = Math.max(1, Math.trunc(Number(s) || 1));
    return String(n).padStart(8, "0");
  }
  return s.slice(0, 20) || "00000001";
}

export function dividirRifTfhka(rifRaw: string): { tipo: "V" | "J" | "E" | "G" | "P"; numero: string } {
  const limpio = String(rifRaw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const m = /^([VEJGP])(\d{5,12})$/.exec(limpio);
  if (m) {
    return { tipo: m[1] as "V" | "J" | "E" | "G" | "P", numero: m[2] };
  }
  const soloDig = limpio.replace(/\D/g, "");
  if (soloDig.length >= 5) {
    return { tipo: "V", numero: soloDig.slice(0, 12) };
  }
  return { tipo: "V", numero: "00000000" };
}

export function formatearFechaTfhka(isoDate: string): string {
  const raw = String(isoDate ?? "").trim();
  const mIso = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (mIso) return `${mIso[3]}/${mIso[2]}/${mIso[1]}`;
  const mSlash = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(raw);
  if (mSlash) return `${mSlash[1]}/${mSlash[2]}/${mSlash[3]}`;
  const mDash = /^(\d{2})-(\d{2})-(\d{4})/.exec(raw);
  if (mDash) return `${mDash[1]}/${mDash[2]}/${mDash[3]}`;
  return fechaHoraAsignacionCaracas().fecha;
}

export function horaCaracas12h(fechaRef: Date = new Date()): string {
  // Swagger oficial TFHKA v2 usa "hh:mm:ss am|pm" en minúsculas (ej: "10:30:00 am", "10:04:10 pm")
  return fechaHoraAsignacionCaracas(fechaRef).hora.toLowerCase();
}

export function limpiarTextoTfhka(v: unknown, max: number, defecto = ""): string {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  return (s || defecto).slice(0, max);
}

// Conversión 100% en enteros de centavos a texto legal español para MontoEnLetras (VES o USD)
const UNIDADES = ["", "UN", "DOS", "TRES", "CUATRO", "CINCO", "SEIS", "SIETE", "OCHO", "NUEVE"];
const ESPECIALES_10 = ["DIEZ", "ONCE", "DOCE", "TRECE", "CATORCE", "QUINCE", "DIECISEIS", "DIECISIETE", "DIECIOCHO", "DIECINUEVE"];
const VEINTIS = ["VEINTE", "VEINTIUN", "VEINTIDOS", "VEINTITRES", "VEINTICUATRO", "VEINTICINCO", "VEINTISEIS", "VEINTISIETE", "VEINTIOCHO", "VEINTINUEVE"];
const DECENAS = ["", "DIEZ", "VEINTE", "TREINTA", "CUARENTA", "CINCUENTA", "SESENTA", "SETENTA", "OCHENTA", "NOVENTA"];
const CENTENAS = ["", "CIENTO", "DOSCIENTOS", "TRESCIENTOS", "CUATROCIENTOS", "QUINIENTOS", "SEISCIENTOS", "SETECIENTOS", "OCHOCIENTOS", "NOVECIENTOS"];

function bloqueCientos(n: number): string {
  if (n === 0) return "";
  if (n === 100) return "CIEN";
  const c = Math.floor(n / 100);
  const r = n % 100;
  const partes: string[] = [];
  if (c > 0) partes.push(CENTENAS[c]);
  if (r > 0) {
    if (r < 10) partes.push(UNIDADES[r]);
    else if (r < 20) partes.push(ESPECIALES_10[r - 10]);
    else if (r < 30) partes.push(VEINTIS[r - 20]);
    else {
      const d = Math.floor(r / 10);
      const u = r % 10;
      partes.push(u > 0 ? `${DECENAS[d]} Y ${UNIDADES[u]}` : DECENAS[d]);
    }
  }
  return partes.join(" ");
}

function enteroALetrasEs(entero: number): string {
  if (entero === 0) return "CERO";
  const partes: string[] = [];
  const milesMillones = Math.floor(entero / 1_000_000_000);
  const remMilMill = entero % 1_000_000_000;
  const millones = Math.floor(remMilMill / 1_000_000);
  const remMill = remMilMill % 1_000_000;
  const miles = Math.floor(remMill / 1000);
  const cientos = remMill % 1000;

  if (milesMillones > 0) {
    partes.push(milesMillones === 1 ? "MIL MILLONES" : `${bloqueCientos(milesMillones)} MIL MILLONES`);
  }
  if (millones > 0) {
    partes.push(millones === 1 ? "UN MILLON" : `${bloqueCientos(millones)} MILLONES`);
  }
  if (miles > 0) {
    partes.push(miles === 1 ? "MIL" : `${bloqueCientos(miles)} MIL`);
  }
  if (cientos > 0) {
    partes.push(bloqueCientos(cientos));
  }
  return partes.join(" ").replace(/\s+/g, " ").trim();
}

export function montoEnLetrasEntero(centavos: number, moneda: "VES" | "USD" = "VES"): string {
  const n = Math.max(0, Math.round(Number(centavos) || 0));
  const ent = Math.floor(n / 100);
  const dec = String(n % 100).padStart(2, "0");
  const letras = enteroALetrasEs(ent);
  const unidad =
    moneda === "USD"
      ? ent === 1
        ? "DOLAR"
        : "DOLARES"
      : ent === 1
        ? "BOLIVAR"
        : "BOLIVARES";
  return `${letras} ${unidad} CON ${dec}/100`;
}

function tasaAlicuotaStr(alicuotaCent: number): string {
  const a = Math.max(0, Math.round(Number(alicuotaCent) || 0));
  if (a === 0) return "00.00";
  return formatearCentavosCg(a);
}

function tasaIvaEnteraStr(alicuotaCent: number): string {
  const a = Math.max(0, Math.round(Number(alicuotaCent) || 0));
  if (a % 100 === 0) return String(Math.floor(a / 100));
  return formatearCentavosCg(a);
}

type CodigoImpuestoTfhka = "G" | "R" | "A" | "E" | "P";

function codigoImpuestoLineaTfhka(alicuotaCent: number, esPercibido?: boolean): CodigoImpuestoTfhka {
  const a = Math.max(0, Math.round(Number(alicuotaCent) || 0));
  if (a === 0 && esPercibido) return "P";
  return alicuotaATipoImpuestoCg(a);
}

// ---------------------------------------------------------------- Constructor oficial DocumentoElectronico (Emisión v2)

export function construirDocumentoElectronicoTfhka(
  payload: PayloadImprentaDocumento,
  opts?: { serie?: string; sucursal?: string; fechaRef?: Date; transaccionId?: string }
): { DocumentoElectronico: Record<string, unknown> } {
  const tipoCod = tipoDocumentoTfhka(payload.tipo_documento);
  const numDocStr = numeroDocumentoTfhka(payload.numero);
  const serieLimpia = String(opts?.serie ?? "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 10);
  const sucursalLimpia = limpiarTextoTfhka(opts?.sucursal, 10, "");
  const fechaEmision = formatearFechaTfhka(payload.fecha_emision);
  const horaEmision = horaCaracas12h(opts?.fechaRef);
  const tasaSegura = Math.max(0, Math.round(Number(payload.tasa_e8) || 0));
  const tasaStr = formatearTasaCg(tasaSegura);
  const esBaseUsd = payload.moneda_base === "USD";

  const esCredito = String(payload.condicion ?? "").toUpperCase() === "CREDITO";
  const compradorId = dividirRifTfhka(payload.cliente_rif);
  const correoCliente = normalizarCorreoCg(payload.cliente_email);
  const telCliente = normalizarTelefonoCg(payload.cliente_telefono);

  const rengs = payload.renglones ?? [];
  let gravadoBs = 0;
  let exentoBs = 0;
  let percibidoBs = 0;
  let gravadoUsd = 0;
  let exentoUsd = 0;
  let percibidoUsd = 0;

  type ImpGroup = {
    codigo: CodigoImpuestoTfhka;
    alicuota_cent: number;
    base_bs: number;
    iva_bs: number;
    base_usd: number;
    iva_usd: number;
  };
  const gruposLineas = new Map<string, ImpGroup>();

  const detallesItems = rengs.map((r, i) => {
    const alicCent = Math.max(0, Math.round(Number(r.alicuota_cent ?? 0) || 0));
    const codImp = codigoImpuestoLineaTfhka(alicCent, Boolean(r.es_percibido));
    const cantMilli = Math.max(1, Math.round(Number(r.cantidad_milli ?? 1000) || 1000));
    const precioUsdCent = Math.max(0, Math.round(Number(r.precio_usd ?? 0) || 0));
    const brutoUsdCent = Math.floor((cantMilli * precioUsdCent + 500) / 1000);
    const descUsdCent = Math.min(brutoUsdCent, Math.max(0, Math.round(Number(r.descuento_usd ?? 0) || 0)));
    const montoUsdCent =
      Number(r.monto_usd ?? 0) > 0
        ? Math.round(Number(r.monto_usd))
        : Math.max(0, brutoUsdCent - descUsdCent);
    const precioAntesDescUsdCent = montoUsdCent + descUsdCent;

    const precioUnitBsCent = tasaSegura > 0 ? Math.max(1, usdABs(precioUsdCent, tasaSegura)) : Math.max(1, precioUsdCent);
    const brutoBsCent = tasaSegura > 0 ? Math.max(1, usdABs(brutoUsdCent, tasaSegura)) : brutoUsdCent;
    const descBsCent =
      r.descuento_bs !== undefined
        ? Math.min(brutoBsCent, Math.max(0, Math.round(Number(r.descuento_bs) || 0)))
        : descUsdCent > 0
          ? Math.min(brutoBsCent, tasaSegura > 0 ? usdABs(descUsdCent, tasaSegura) : descUsdCent)
          : 0;
    const montoBsCent =
      Number(r.monto_bs ?? 0) > 0
        ? Math.round(Number(r.monto_bs))
        : Math.max(0, brutoBsCent - descBsCent);
    const precioAntesDescBsCent = montoBsCent + descBsCent;

    const valorIvaBsCent = alicCent > 0 ? Math.floor((montoBsCent * alicCent + 5000) / 10000) : 0;
    const valorIvaUsdCent = alicCent > 0 ? Math.floor((montoUsdCent * alicCent + 5000) / 10000) : 0;

    if (codImp === "P") {
      percibidoBs += montoBsCent;
      percibidoUsd += montoUsdCent;
    } else if (alicCent > 0) {
      gravadoBs += montoBsCent;
      gravadoUsd += montoUsdCent;
    } else {
      exentoBs += montoBsCent;
      exentoUsd += montoUsdCent;
    }

    const gk = `${codImp}:${alicCent}`;
    const prev = gruposLineas.get(gk);
    if (prev) {
      prev.base_bs += montoBsCent;
      prev.iva_bs += valorIvaBsCent;
      prev.base_usd += montoUsdCent;
      prev.iva_usd += valorIvaUsdCent;
    } else {
      gruposLineas.set(gk, {
        codigo: codImp,
        alicuota_cent: alicCent,
        base_bs: montoBsCent,
        iva_bs: valorIvaBsCent,
        base_usd: montoUsdCent,
        iva_usd: valorIvaUsdCent,
      });
    }

    const precioUnitItem = esBaseUsd ? precioUsdCent : precioUnitBsCent;
    const descItem = esBaseUsd ? descUsdCent : descBsCent;
    const precioItemNeto = esBaseUsd ? montoUsdCent : montoBsCent;
    const precioItemAntes = esBaseUsd ? precioAntesDescUsdCent : precioAntesDescBsCent;
    const ivaItem = esBaseUsd ? valorIvaUsdCent : valorIvaBsCent;
    const totalItem = precioItemNeto + ivaItem;
    const precioUnitDesc =
      descItem > 0 ? Math.floor((descItem * 1000 + Math.floor(cantMilli / 2)) / cantMilli) : 0;

    const descBase = limpiarTextoTfhka(r.descripcion, 200, `Renglón ${i + 1}`);
    const desc = etiquetaExencionImprenta(descBase, alicCent, r.tipo_exencion, 200);
    const esProducto = String(r.tipo ?? "").toUpperCase() === "PRODUCTO";
    return {
      NumeroLinea: String(i + 1),
      CodigoCIIU: "0000",
      CodigoPLU: codigoProductoCg(r.catalogo_id, r.orden ?? i + 1),
      IndicadorBienoServicio: esProducto ? "1" : "2",
      Descripcion: desc,
      Cantidad: formatearCantidadMilliCg(cantMilli),
      UnidadMedida: "UND",
      PrecioUnitario: formatearCentavosCg(precioUnitItem),
      PrecioUnitarioDescuento: formatearCentavosCg(precioUnitDesc),
      MontoBonificacion: "0.00",
      DescripcionBonificacion: "",
      DescuentoMonto: formatearCentavosCg(descItem),
      RecargoMonto: "0.00",
      PrecioItem: formatearCentavosCg(precioItemNeto),
      PrecioAntesDescuento: formatearCentavosCg(precioItemAntes),
      CodigoImpuesto: codImp,
      TasaIVA: tasaIvaEnteraStr(alicCent),
      ValorIVA: formatearCentavosCg(ivaItem),
      ValorTotalItem: formatearCentavosCg(totalItem),
      InfoAdicionalItem: [],
    };
  });

  // Consolidar impuestos en VES y USD desde tabla documento_impuestos (si viene) o agrupando renglones por (codigo, alícuota)
  const impFuente: ImpGroup[] = [];
  if (Array.isArray(payload.impuestos) && payload.impuestos.length > 0) {
    gravadoBs = 0;
    exentoBs = 0;
    percibidoBs = 0;
    gravadoUsd = 0;
    exentoUsd = 0;
    percibidoUsd = 0;
    for (const row of payload.impuestos) {
      const a = Math.max(0, Math.round(Number(row.alicuota_cent ?? 0) || 0));
      const esPerc = String(row.codigo_impuesto ?? "").toUpperCase() === "P";
      const cod = codigoImpuestoLineaTfhka(a, esPerc);
      const bBs = Math.max(0, Math.round(Number(row.base_bs ?? 0) || 0));
      const iBs = Math.max(0, Math.round(Number(row.iva_bs ?? 0) || 0));
      const bUsd = Math.max(0, Math.round(Number(row.base_usd ?? 0) || 0));
      const iUsd = Math.max(0, Math.round(Number(row.iva_usd ?? 0) || 0));
      impFuente.push({ codigo: cod, alicuota_cent: a, base_bs: bBs, iva_bs: iBs, base_usd: bUsd, iva_usd: iUsd });
      if (cod === "P") {
        percibidoBs += bBs;
        percibidoUsd += bUsd;
      } else if (a > 0) {
        gravadoBs += bBs;
        gravadoUsd += bUsd;
      } else {
        exentoBs += bBs;
        exentoUsd += bUsd;
      }
    }
  } else if (gruposLineas.size > 0) {
    const ordenCod: Record<CodigoImpuestoTfhka, number> = { G: 1, R: 2, A: 3, E: 4, P: 5 };
    const lista = [...gruposLineas.values()].sort((x, y) => ordenCod[x.codigo] - ordenCod[y.codigo]);
    const gravados = lista.filter((g) => g.alicuota_cent > 0);
    if (gravados.length === 1) {
      if (Number(payload.iva_bs) >= 0) gravados[0].iva_bs = Math.max(0, Math.round(Number(payload.iva_bs) || 0));
      if (Number(payload.iva_usd) >= 0) gravados[0].iva_usd = Math.max(0, Math.round(Number(payload.iva_usd) || 0));
    }
    impFuente.push(...lista);
  } else {
    const subFallbackBs = Math.max(0, Math.round(Number(payload.subtotal_bs) || 0));
    const subFallbackUsd = Math.max(0, Math.round(Number(payload.subtotal_usd) || 0));
    const ivaFallbackBs = Math.max(0, Math.round(Number(payload.iva_bs) || 0));
    const ivaFallbackUsd = Math.max(0, Math.round(Number(payload.iva_usd) || 0));
    if (ivaFallbackBs > 0 || ivaFallbackUsd > 0) {
      gravadoBs = subFallbackBs;
      gravadoUsd = subFallbackUsd;
      impFuente.push({
        codigo: "G",
        alicuota_cent: 1600,
        base_bs: gravadoBs,
        iva_bs: ivaFallbackBs,
        base_usd: gravadoUsd,
        iva_usd: ivaFallbackUsd,
      });
    } else if (subFallbackBs > 0 || subFallbackUsd > 0) {
      exentoBs = subFallbackBs;
      exentoUsd = subFallbackUsd;
      impFuente.push({ codigo: "E", alicuota_cent: 0, base_bs: exentoBs, iva_bs: 0, base_usd: exentoUsd, iva_usd: 0 });
    }
  }

  const descGlobalBs = Math.max(0, Math.round(Number(payload.descuento_global_bs ?? 0) || 0));
  const descGlobalUsd =
    payload.descuento_global_usd !== undefined
      ? Math.max(0, Math.round(Number(payload.descuento_global_usd) || 0))
      : descGlobalBs > 0 && tasaSegura > 0
        ? Math.floor((descGlobalBs * 100_000_000 + Math.floor(tasaSegura / 2)) / tasaSegura)
        : 0;
  const descGlobalTxt = limpiarTextoTfhka(payload.descuento_global_desc, 120, "Descuento comercial");

  const subtotalBs = Math.max(0, Math.round(Number(payload.subtotal_bs) || 0));
  const ivaBs = Math.max(0, Math.round(Number(payload.iva_bs) || 0));
  const igtfBs = Math.max(0, Math.round(Number(payload.igtf_bs) || 0));
  const totalBs = Math.max(0, Math.round(Number(payload.total_bs) || 0));
  const totalConIvaBs = subtotalBs + ivaBs;

  const subtotalUsd = Math.max(0, Math.round(Number(payload.subtotal_usd) || 0));
  const ivaUsd = Math.max(0, Math.round(Number(payload.iva_usd) || 0));
  const igtfUsd = Math.max(0, Math.round(Number(payload.igtf_usd) || 0));
  const totalUsd = Math.max(0, Math.round(Number(payload.total_usd) || 0));
  const totalConIvaUsd = subtotalUsd + ivaUsd;

  const impuestosSubtotalBs: Record<string, string>[] = impFuente.map((x) => ({
    CodigoTotalImp: x.codigo,
    AlicuotaImp: tasaAlicuotaStr(x.alicuota_cent),
    BaseImponibleImp: formatearCentavosCg(x.base_bs),
    ValorTotalImp: formatearCentavosCg(x.iva_bs),
  }));
  const impuestosSubtotalUsd: Record<string, string>[] = impFuente.map((x) => ({
    CodigoTotalImp: x.codigo,
    AlicuotaImp: tasaAlicuotaStr(x.alicuota_cent),
    BaseImponibleImp: formatearCentavosCg(x.base_usd),
    ValorTotalImp: formatearCentavosCg(x.iva_usd),
  }));

  const baseIgtfBs =
    payload.igtf_base_bs !== undefined && Math.round(Number(payload.igtf_base_bs) || 0) > 0
      ? Math.min(totalConIvaBs, Math.round(Number(payload.igtf_base_bs)))
      : totalConIvaBs;
  const baseIgtfUsd =
    payload.igtf_base_usd !== undefined && Math.round(Number(payload.igtf_base_usd) || 0) > 0
      ? Math.min(totalConIvaUsd, Math.round(Number(payload.igtf_base_usd)))
      : totalConIvaUsd;

  if (igtfBs > 0) {
    impuestosSubtotalBs.push({
      CodigoTotalImp: "IGTF",
      AlicuotaImp: "3.00",
      BaseImponibleImp: formatearCentavosCg(baseIgtfBs),
      ValorTotalImp: formatearCentavosCg(igtfBs),
    });
  }
  if (igtfUsd > 0) {
    impuestosSubtotalUsd.push({
      CodigoTotalImp: "IGTF",
      AlicuotaImp: "3.00",
      BaseImponibleImp: formatearCentavosCg(baseIgtfUsd),
      ValorTotalImp: formatearCentavosCg(igtfUsd),
    });
  }

  const identificacionDocumento: Record<string, unknown> = {
    TipoDocumento: tipoCod,
    NumeroDocumento: numDocStr,
    TipoProveedor: null,
    TipoTransaccion: "01",
    NumeroPlanillaImportacion: null,
    NumeroExpedienteImportacion: null,
    SerieFacturaAfectada: tipoCod === "02" || tipoCod === "03" ? serieLimpia : null,
    NumeroFacturaAfectada:
      (tipoCod === "02" || tipoCod === "03") && payload.factura_afectada_numero
        ? numeroDocumentoTfhka(payload.factura_afectada_numero)
        : null,
    FechaFacturaAfectada:
      (tipoCod === "02" || tipoCod === "03") && payload.factura_afectada_fecha
        ? formatearFechaTfhka(payload.factura_afectada_fecha)
        : null,
    MontoFacturaAfectada:
      (tipoCod === "02" || tipoCod === "03") && payload.factura_afectada_monto_bs
        ? formatearCentavosCg(payload.factura_afectada_monto_bs)
        : null,
    ComentarioFacturaAfectada:
      tipoCod === "02" || tipoCod === "03"
        ? limpiarTextoTfhka(payload.motivo_nc || payload.nota, 200, tipoCod === "02" ? "Nota de crédito" : "Nota de débito")
        : null,
    RegimenEspTributacion: null,
    FechaEmision: fechaEmision,
    FechaVencimiento: fechaEmision,
    HoraEmision: horaEmision,
    Anulado: false,
    TipoDePago: esCredito ? "CREDITO" : "Inmediato",
    Serie: serieLimpia,
    Sucursal: sucursalLimpia,
    TipoDeVenta: "Interna",
    Moneda: esBaseUsd ? "USD" : "VES",
    TransaccionId: opts?.transaccionId ? limpiarTextoTfhka(opts.transaccionId, 64) : null,
    UrlPdf: null,
  };

  const infoAdicional: { Campo: string; Valor: string }[] = [];
  if (payload.nota) {
    infoAdicional.push({ Campo: "Observacion", Valor: limpiarTextoTfhka(payload.nota, 250) });
  }
  if (tasaSegura > 0) {
    infoAdicional.push({ Campo: "TasaBCV", Valor: `Bs. ${tasaStr} por USD` });
  }

  // Formas de pago oficiales TFHKA:
  // - Con IGTF 3% total -> Forma "09" (Divisas), Moneda "USD", TipoCambio tasa BCV
  // - Con IGTF 3% parcial (pago mixto SNAT/2022/000013) -> Forma "09" (porción divisas + IGTF) + Forma "02" (remanente VES)
  // - Sin IGTF -> Forma "02" (Bolívares VES), TipoCambio tasa BCV si moneda base es USD o "0.0000" si base es VES
  const tieneIgtf = igtfBs > 0 || igtfUsd > 0;
  const esIgtfParcial =
    tieneIgtf && ((baseIgtfUsd > 0 && baseIgtfUsd < totalConIvaUsd) || (baseIgtfBs > 0 && baseIgtfBs < totalConIvaBs));
  const formasPago = tieneIgtf
    ? esIgtfParcial
      ? [
          {
            Descripcion: esCredito ? "Credito Divisas" : "Efectivo Divisas",
            Fecha: fechaEmision,
            Forma: "09",
            Monto: formatearCentavosCg(totalUsd > 0 ? baseIgtfUsd + igtfUsd : baseIgtfBs + igtfBs),
            Moneda: "USD",
            TipoCambio: tasaStr,
          },
          ...(totalBs - (baseIgtfBs + igtfBs) > 0
            ? [
                {
                  Descripcion: esCredito ? "Credito Bolivares" : "Contado Bolivares",
                  Fecha: fechaEmision,
                  Forma: "02",
                  Monto: formatearCentavosCg(totalBs - (baseIgtfBs + igtfBs)),
                  Moneda: "VES",
                  TipoCambio: esBaseUsd ? tasaStr : "0.0000",
                },
              ]
            : []),
        ]
      : [
          {
            Descripcion: esCredito ? "Credito Divisas" : "Efectivo Divisas",
            Fecha: fechaEmision,
            Forma: "09",
            Monto: formatearCentavosCg(totalUsd > 0 ? totalUsd : totalBs),
            Moneda: "USD",
            TipoCambio: tasaStr,
          },
        ]
    : [
        {
          Descripcion: esCredito ? "Credito" : "Contado",
          Fecha: fechaEmision,
          Forma: "02",
          Monto: formatearCentavosCg(totalBs),
          Moneda: "VES",
          TipoCambio: esBaseUsd ? tasaStr : "0.0000",
        },
      ];

  const listaDescBs = descGlobalBs > 0 ? [{ DescDescuento: descGlobalTxt, MontoDescuento: formatearCentavosCg(descGlobalBs) }] : null;
  const listaDescUsd = descGlobalUsd > 0 ? [{ DescDescuento: descGlobalTxt, MontoDescuento: formatearCentavosCg(descGlobalUsd) }] : null;

  const totalesPrincipal = esBaseUsd
    ? {
        NroItems: String(detallesItems.length),
        MontoGravadoTotal: formatearCentavosCg(gravadoUsd),
        MontoExentoTotal: formatearCentavosCg(exentoUsd),
        MontoPercibidoTotal: formatearCentavosCg(percibidoUsd),
        SubtotalAntesDescuento: formatearCentavosCg(subtotalUsd + descGlobalUsd),
        TotalDescuento: formatearCentavosCg(descGlobalUsd),
        TotalRecargos: "0.00",
        Subtotal: formatearCentavosCg(subtotalUsd),
        TotalIVA: formatearCentavosCg(ivaUsd),
        MontoTotalConIVA: formatearCentavosCg(totalConIvaUsd),
        TotalAPagar: formatearCentavosCg(totalUsd),
        MontoEnLetras: montoEnLetrasEntero(totalUsd, "USD"),
        ListaRecargo: null,
        ListaDescBonificacion: listaDescUsd,
        ImpuestosSubtotal: impuestosSubtotalUsd,
        OtrosImpuestosSubtotal: null,
        FormasPago: formasPago,
        TotalIGTF: formatearCentavosCg(igtfUsd),
        TotalIGTF_VES: formatearCentavosCg(igtfBs),
      }
    : {
        NroItems: String(detallesItems.length),
        MontoGravadoTotal: formatearCentavosCg(gravadoBs),
        MontoExentoTotal: formatearCentavosCg(exentoBs),
        MontoPercibidoTotal: formatearCentavosCg(percibidoBs),
        SubtotalAntesDescuento: formatearCentavosCg(subtotalBs + descGlobalBs),
        TotalDescuento: formatearCentavosCg(descGlobalBs),
        TotalRecargos: "0.00",
        Subtotal: formatearCentavosCg(subtotalBs),
        TotalIVA: formatearCentavosCg(ivaBs),
        MontoTotalConIVA: formatearCentavosCg(totalConIvaBs),
        TotalAPagar: formatearCentavosCg(totalBs),
        MontoEnLetras: montoEnLetrasEntero(totalBs, "VES"),
        ListaRecargo: null,
        ListaDescBonificacion: listaDescBs,
        ImpuestosSubtotal: impuestosSubtotalBs,
        OtrosImpuestosSubtotal: null,
        FormasPago: formasPago,
        TotalIGTF: formatearCentavosCg(igtfBs),
        TotalIGTF_VES: formatearCentavosCg(igtfBs),
      };

  const totalesOtraMoneda =
    tasaSegura > 0
      ? esBaseUsd
        ? {
            Moneda: "VES",
            TipoCambio: tasaStr,
            MontoGravadoTotal: formatearCentavosCg(gravadoBs),
            MontoExentoTotal: formatearCentavosCg(exentoBs),
            MontoPercibidoTotal: formatearCentavosCg(percibidoBs),
            Subtotal: formatearCentavosCg(subtotalBs),
            TotalAPagar: formatearCentavosCg(totalBs),
            TotalIVA: formatearCentavosCg(ivaBs),
            MontoTotalConIVA: formatearCentavosCg(totalConIvaBs),
            MontoEnLetras: montoEnLetrasEntero(totalBs, "VES"),
            SubtotalAntesDescuento: formatearCentavosCg(subtotalBs + descGlobalBs),
            TotalDescuento: formatearCentavosCg(descGlobalBs),
            TotalRecargos: "0.00",
            ListaRecargo: null,
            ListaDescBonificacion: listaDescBs,
            ImpuestosSubtotal: impuestosSubtotalBs,
            OtrosImpuestosSubtotal: null,
          }
        : {
            Moneda: "USD",
            TipoCambio: tasaStr,
            MontoGravadoTotal: formatearCentavosCg(gravadoUsd),
            MontoExentoTotal: formatearCentavosCg(exentoUsd),
            MontoPercibidoTotal: formatearCentavosCg(percibidoUsd),
            Subtotal: formatearCentavosCg(subtotalUsd),
            TotalAPagar: formatearCentavosCg(totalUsd),
            TotalIVA: formatearCentavosCg(ivaUsd),
            MontoTotalConIVA: formatearCentavosCg(totalConIvaUsd),
            MontoEnLetras: montoEnLetrasEntero(totalUsd, "USD"),
            SubtotalAntesDescuento: formatearCentavosCg(subtotalUsd + descGlobalUsd),
            TotalDescuento: formatearCentavosCg(descGlobalUsd),
            TotalRecargos: "0.00",
            ListaRecargo: null,
            ListaDescBonificacion: listaDescUsd,
            ImpuestosSubtotal: impuestosSubtotalUsd,
            OtrosImpuestosSubtotal: null,
          }
      : null;

  return {
    DocumentoElectronico: {
      Encabezado: {
        IdentificacionDocumento: identificacionDocumento,
        Vendedor: {
          Codigo: "01",
          Nombre: limpiarTextoTfhka(payload.vendedor_nombre || payload.emisor?.nombre_razon_social, 80, "Principal"),
          NumCajero: "01",
        },
        Comprador: {
          TipoIdentificacion: compradorId.tipo,
          NumeroIdentificacion: compradorId.numero,
          RazonSocial: limpiarTextoTfhka(payload.cliente_nombre, 120, "Cliente"),
          Direccion: limpiarTextoTfhka(payload.cliente_direccion, 200, "Venezuela"),
          Ubigeo: null,
          Pais: "VE",
          Notificar: payload.cliente_email ? "Si" : "No",
          Telefono: [telCliente],
          Correo: [correoCliente],
          OtrosEnvios: null,
        },
        SujetoRetenido: null,
        Terceros: null,
        Totales: totalesPrincipal,
        TotalesOtraMoneda: totalesOtraMoneda,
        TotalesRetencion: null,
      },
      DetallesItems: detallesItems,
      DetallesRetencion: null,
      Viajes: null,
      InfoAdicional: infoAdicional,
      GuiaDespacho: null,
      Transporte: null,
      EsLote: null,
      EsMinimo: null,
    },
  };
}

// ---------------------------------------------------------------- Constructores adicionales oficiales TFHKA (04 Guía, 05 Ret. IVA, 06 Ret. ISLR)

export type PayloadRetencionIvaTfhka = {
  numero: number;
  numero_comprobante: string;
  fecha_emision: string;
  sujeto_rif: string;
  sujeto_nombre: string;
  sujeto_direccion?: string;
  sujeto_telefono?: string;
  sujeto_email?: string;
  factura_fecha: string;
  factura_numero: number | string;
  factura_control: string;
  factura_serie?: string;
  monto_total_bs: number;
  monto_exento_bs: number;
  base_imponible_bs: number;
  alicuota_iva_cent: number; // ej: 1600 -> 16% -> "0.16"
  porcentaje_retencion_cent: number; // ej: 7500 -> "0.75", 10000 -> "1.00"
  monto_iva_bs: number;
  monto_retenido_bs: number;
};

function fraccionDecimalDesdeCent(cent: number): string {
  const c = Math.max(0, Math.round(Number(cent) || 0));
  const ent = Math.floor(c / 10000);
  const dec = String(Math.floor((c % 10000) / 100)).padStart(2, "0");
  return `${ent}.${dec}`;
}

export function construirComprobanteRetencionIvaTfhka(
  input: PayloadRetencionIvaTfhka,
  opts?: { serie?: string; sucursal?: string; fechaRef?: Date }
): { DocumentoElectronico: Record<string, unknown> } {
  const serieLimpia = String(opts?.serie ?? "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 10);
  const sucursalLimpia = limpiarTextoTfhka(opts?.sucursal, 10, "");
  const fechaEmision = formatearFechaTfhka(input.fecha_emision);
  const horaEmision = horaCaracas12h(opts?.fechaRef);
  const sujetoId = dividirRifTfhka(input.sujeto_rif);
  const percibidoBs = Math.max(0, Math.round(input.monto_iva_bs) - Math.round(input.monto_retenido_bs));

  return {
    DocumentoElectronico: {
      Encabezado: {
        IdentificacionDocumento: {
          TipoDocumento: "05",
          NumeroDocumento: numeroDocumentoTfhka(input.numero),
          TipoProveedor: null,
          TipoTransaccion: "01",
          FechaEmision: fechaEmision,
          FechaVencimiento: fechaEmision,
          HoraEmision: horaEmision,
          Anulado: false,
          TipoDePago: "Inmediato",
          Serie: serieLimpia,
          Sucursal: sucursalLimpia,
          TipoDeVenta: "Interna",
          Moneda: "VES",
        },
        SujetoRetenido: {
          TipoIdentificacion: sujetoId.tipo,
          NumeroIdentificacion: sujetoId.numero,
          RazonSocial: limpiarTextoTfhka(input.sujeto_nombre, 120, "Proveedor"),
          Direccion: limpiarTextoTfhka(input.sujeto_direccion, 200, "Venezuela"),
          Pais: "VE",
          Notificar: input.sujeto_email ? "Si" : "No",
          Telefono: [normalizarTelefonoCg(input.sujeto_telefono)],
          Correo: [normalizarCorreoCg(input.sujeto_email)],
        },
        TotalesRetencion: {
          TotalBaseImponible: formatearCentavosCg(input.base_imponible_bs),
          NumeroCompRetencion: limpiarTextoTfhka(input.numero_comprobante, 20, "20261100000001"),
          FechaEmisionCR: fechaEmision,
          TotalIVA: formatearCentavosCg(input.monto_iva_bs),
          TotalRetenido: formatearCentavosCg(input.monto_retenido_bs),
          TotalISRL: null,
          TipoComprobante: null,
        },
      },
      DetallesRetencion: [
        {
          NumeroLinea: "1",
          FechaDocumento: formatearFechaTfhka(input.factura_fecha),
          TipoDocumento: "01",
          SerieDocumento: limpiarTextoTfhka(input.factura_serie, 10, serieLimpia),
          NumeroDocumento: numeroDocumentoTfhka(input.factura_numero),
          NumeroControl: limpiarTextoTfhka(input.factura_control, 30, "00-00000001"),
          TipoTransaccion: "01",
          MontoTotal: formatearCentavosCg(input.monto_total_bs),
          MontoExento: formatearCentavosCg(input.monto_exento_bs),
          BaseImponible: formatearCentavosCg(input.base_imponible_bs),
          Porcentaje: fraccionDecimalDesdeCent(input.alicuota_iva_cent),
          PorcentajeRetencion: fraccionDecimalDesdeCent(input.porcentaje_retencion_cent),
          MontoIVA: formatearCentavosCg(input.monto_iva_bs),
          Retenido: formatearCentavosCg(input.monto_retenido_bs),
          Percibido: formatearCentavosCg(percibidoBs),
          Moneda: "VES",
        },
      ],
      DetallesItems: null,
      InfoAdicional: [],
      GuiaDespacho: null,
    },
  };
}

export type PayloadRetencionIslrTfhka = {
  numero: number;
  numero_comprobante: string;
  fecha_emision: string;
  sujeto_rif: string;
  sujeto_nombre: string;
  sujeto_direccion?: string;
  sujeto_telefono?: string;
  sujeto_email?: string;
  factura_fecha: string;
  factura_numero: number | string;
  factura_control: string;
  factura_serie?: string;
  monto_total_bs: number;
  base_imponible_bs: number;
  porcentaje_retencion_cent: number; // ej: 200 -> 2% -> "0.02"
  sustraendo_bs?: number;
  monto_retenido_bs: number;
  codigo_concepto?: string;
};

export function construirComprobanteRetencionIslrTfhka(
  input: PayloadRetencionIslrTfhka,
  opts?: { serie?: string; sucursal?: string; fechaRef?: Date }
): { DocumentoElectronico: Record<string, unknown> } {
  const serieLimpia = String(opts?.serie ?? "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 10);
  const sucursalLimpia = limpiarTextoTfhka(opts?.sucursal, 10, "");
  const fechaEmision = formatearFechaTfhka(input.fecha_emision);
  const horaEmision = horaCaracas12h(opts?.fechaRef);
  const sujetoId = dividirRifTfhka(input.sujeto_rif);
  const sustraendoBs = Math.max(0, Math.round(Number(input.sustraendo_bs ?? 0) || 0));
  const percibidoBs = Math.max(0, Math.round(input.base_imponible_bs) - Math.round(input.monto_retenido_bs));

  return {
    DocumentoElectronico: {
      Encabezado: {
        IdentificacionDocumento: {
          TipoDocumento: "06",
          NumeroDocumento: numeroDocumentoTfhka(input.numero),
          TipoProveedor: null,
          TipoTransaccion: "01",
          FechaEmision: fechaEmision,
          FechaVencimiento: fechaEmision,
          HoraEmision: horaEmision,
          Anulado: false,
          TipoDePago: "Inmediato",
          Serie: serieLimpia,
          Sucursal: sucursalLimpia,
          TipoDeVenta: "Interna",
          Moneda: "VES",
        },
        SujetoRetenido: {
          TipoIdentificacion: sujetoId.tipo,
          NumeroIdentificacion: sujetoId.numero,
          RazonSocial: limpiarTextoTfhka(input.sujeto_nombre, 120, "Proveedor"),
          Direccion: limpiarTextoTfhka(input.sujeto_direccion, 200, "Venezuela"),
          Pais: "VE",
          Notificar: input.sujeto_email ? "Si" : "No",
          Telefono: [normalizarTelefonoCg(input.sujeto_telefono)],
          Correo: [normalizarCorreoCg(input.sujeto_email)],
        },
        TotalesRetencion: {
          TotalBaseImponible: formatearCentavosCg(input.base_imponible_bs),
          NumeroCompRetencion: limpiarTextoTfhka(input.numero_comprobante, 20, "20261100000002"),
          FechaEmisionCR: fechaEmision,
          TotalIVA: null,
          TotalISRL: formatearCentavosCg(input.monto_retenido_bs),
          TotalRetenido: formatearCentavosCg(input.monto_retenido_bs),
          TipoComprobante: "1",
        },
      },
      DetallesRetencion: [
        {
          NumeroLinea: "1",
          FechaDocumento: formatearFechaTfhka(input.factura_fecha),
          TipoDocumento: "01",
          SerieDocumento: limpiarTextoTfhka(input.factura_serie, 10, serieLimpia),
          NumeroDocumento: numeroDocumentoTfhka(input.factura_numero),
          NumeroControl: limpiarTextoTfhka(input.factura_control, 30, "00-00000001"),
          TipoTransaccion: "01",
          MontoTotal: formatearCentavosCg(input.monto_total_bs),
          MontoExento: "0.00",
          BaseImponible: formatearCentavosCg(input.base_imponible_bs),
          Porcentaje: fraccionDecimalDesdeCent(input.porcentaje_retencion_cent),
          PorcentajeRetencion: fraccionDecimalDesdeCent(input.porcentaje_retencion_cent),
          Sustraendo: formatearCentavosCg(sustraendoBs),
          Retenido: formatearCentavosCg(input.monto_retenido_bs),
          Percibido: formatearCentavosCg(percibidoBs),
          CodigoConcepto: limpiarTextoTfhka(input.codigo_concepto, 10, "053"),
          Moneda: "VES",
        },
      ],
      DetallesItems: null,
      InfoAdicional: [],
      GuiaDespacho: null,
    },
  };
}

export type PayloadGuiaDespachoTfhka = {
  numero: number;
  fecha_emision: string;
  cliente_rif: string;
  cliente_nombre: string;
  cliente_direccion?: string;
  cliente_telefono?: string;
  cliente_email?: string;
  motivo_traslado: string;
  origen_producto: string;
  destino_producto: string;
  conductor_nombre: string;
  conductor_rif: string;
  vehiculo_tipo?: string;
  vehiculo_placa: string;
  transportista?: string;
  peso_total?: string;
  renglones: { descripcion: string; cantidad_milli: number; codigo?: string }[];
};

export function construirGuiaDespachoTfhka(
  input: PayloadGuiaDespachoTfhka,
  opts?: { serie?: string; sucursal?: string; fechaRef?: Date }
): { DocumentoElectronico: Record<string, unknown> } {
  const serieLimpia = String(opts?.serie ?? "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 10);
  const sucursalLimpia = limpiarTextoTfhka(opts?.sucursal, 10, "");
  const fechaEmision = formatearFechaTfhka(input.fecha_emision);
  const horaEmision = horaCaracas12h(opts?.fechaRef);
  const compradorId = dividirRifTfhka(input.cliente_rif);
  const conductorId = dividirRifTfhka(input.conductor_rif);

  const detallesItems = input.renglones.map((r, i) => ({
    NumeroLinea: String(i + 1),
    CodigoCIIU: "0000",
    CodigoPLU: limpiarTextoTfhka(r.codigo, 13, `GUIA-${i + 1}`),
    IndicadorBienoServicio: "1",
    Descripcion: limpiarTextoTfhka(r.descripcion, 200, `Artículo ${i + 1}`),
    Cantidad: formatearCantidadMilliCg(r.cantidad_milli),
    UnidadMedida: "UND",
    PrecioUnitario: "0.00",
    PrecioUnitarioDescuento: "0.00",
    MontoBonificacion: "0.00",
    DescripcionBonificacion: "",
    DescuentoMonto: "0.00",
    RecargoMonto: "0.00",
    PrecioItem: "0.00",
    PrecioAntesDescuento: "0.00",
    CodigoImpuesto: "E",
    TasaIVA: "0",
    ValorIVA: "0.00",
    ValorTotalItem: "0.00",
    InfoAdicionalItem: [],
  }));

  return {
    DocumentoElectronico: {
      Encabezado: {
        IdentificacionDocumento: {
          TipoDocumento: "04",
          NumeroDocumento: numeroDocumentoTfhka(input.numero),
          TipoProveedor: null,
          TipoTransaccion: "01",
          FechaEmision: fechaEmision,
          FechaVencimiento: fechaEmision,
          HoraEmision: horaEmision,
          Anulado: false,
          TipoDePago: "Inmediato",
          Serie: serieLimpia,
          Sucursal: sucursalLimpia,
          TipoDeVenta: "Interna",
          Moneda: "VES",
        },
        Comprador: {
          TipoIdentificacion: compradorId.tipo,
          NumeroIdentificacion: compradorId.numero,
          RazonSocial: limpiarTextoTfhka(input.cliente_nombre, 120, "Destinatario"),
          Direccion: limpiarTextoTfhka(input.cliente_direccion, 200, "Venezuela"),
          Pais: "VE",
          Notificar: input.cliente_email ? "Si" : "No",
          Telefono: [normalizarTelefonoCg(input.cliente_telefono)],
          Correo: [normalizarCorreoCg(input.cliente_email)],
        },
      },
      DetallesItems: detallesItems,
      GuiaDespacho: {
        esGuiaDespacho: "1",
        motivoTraslado: limpiarTextoTfhka(input.motivo_traslado, 120, "Traslado de mercancía"),
        descripcionServicio: limpiarTextoTfhka(input.motivo_traslado, 120, "Traslado de mercancía"),
        origenProducto: limpiarTextoTfhka(input.origen_producto, 150, "Depósito Principal"),
        destinoProducto: limpiarTextoTfhka(input.destino_producto, 150, "Dirección del Cliente"),
        nombreCompleto: limpiarTextoTfhka(input.conductor_nombre, 80, "Conductor"),
        tipoIdentificacion: conductorId.tipo,
        numeroIdentificacion: conductorId.numero,
        tipoVehiculo: limpiarTextoTfhka(input.vehiculo_tipo, 40, "Camioneta"),
        numeroPlaca: limpiarTextoTfhka(input.vehiculo_placa, 16, "AA000AA"),
        transportista: limpiarTextoTfhka(input.transportista, 80, "Transporte Propio"),
        pesoTotal: limpiarTextoTfhka(input.peso_total, 20, "10.00"),
      },
      InfoAdicional: [],
    },
  };
}

// ---------------------------------------------------------------- Parseo robusto de respuestas The Factory HKA v2

export function extraerTokenTfhka(rawBody: string, json: Record<string, any> | null): string | null {
  const candidatos = [
    json?.token,
    json?.access_token,
    json?.jwt,
    json?.resultado?.token,
    json?.data?.token,
  ];
  for (const c of candidatos) {
    if (typeof c === "string" && c.trim().length > 12) return c.trim();
  }
  const limpio = String(rawBody ?? "").trim().replace(/^"+|"+$/g, "");
  if (limpio && !limpio.startsWith("{") && !limpio.startsWith("<") && limpio.length > 15 && !/\s/.test(limpio)) {
    return limpio;
  }
  return null;
}

export function evaluarResultadoOperacionTfhka(
  res: { ok: boolean; status: number; data: Record<string, any> | null; error?: string },
  accion: string
): { ok: true; mensaje: string } | { ok: false; error: string } {
  if (!res.ok || res.error) {
    const validaciones = Array.isArray(res.data?.validaciones)
      ? res.data.validaciones.map((v: any) => (typeof v === "string" ? v : v?.mensaje || v?.error || JSON.stringify(v))).filter(Boolean).join(" | ")
      : "";
    const base = String(res.error || res.data?.mensaje || res.data?.message || `The Factory HKA respondió HTTP ${res.status} en ${accion}.`).trim();
    return { ok: false, error: (validaciones && !base.includes(validaciones) ? `${base} (${validaciones})` : base).slice(0, 300) };
  }
  const data = res.data;
  if (data && typeof data === "object") {
    const rawCod = data.codigo;
    const codStr = rawCod !== undefined && rawCod !== null ? String(rawCod).trim() : "";
    const validaciones = Array.isArray(data.validaciones)
      ? data.validaciones.map((v: any) => (typeof v === "string" ? v : v?.mensaje || v?.error || JSON.stringify(v))).filter(Boolean).join(" | ")
      : "";
    const codOk = codStr === "" || codStr === "0" || codStr === "200" || codStr === "201";
    if (!codOk) {
      const base = String(data.mensaje || data.message || `The Factory HKA rechazó ${accion} (código ${codStr}).`).trim();
      return { ok: false, error: (validaciones ? `${base} (${validaciones})` : base).slice(0, 300) };
    }
    if (validaciones && /error|rechaz|inv[aá]lid|no\s+se\s+pudo|fall[oó]/i.test(`${data.mensaje ?? ""} ${validaciones}`)) {
      const base = String(data.mensaje || data.message || `Observación en ${accion}`).trim();
      return { ok: false, error: `${base} (${validaciones})`.slice(0, 300) };
    }
  }
  return { ok: true, mensaje: String(data?.mensaje || `${accion} ejecutado correctamente en The Factory HKA.`) };
}

export function extraerRespuestaEmisionTfhka(
  data: Record<string, any> | null | undefined,
  httpStatus?: number
): {
  ok: boolean;
  control_fiscal: string | null;
  pdf_url: string | null;
  url_consulta?: string | null;
  transaccion_id?: string | null;
  estado_documento?: string | null;
  fecha_asignacion: string | null;
  hora_asignacion: string | null;
  imprenta_razon_social: string | null;
  imprenta_autorizacion: string | null;
  error?: string;
  sin_cupo?: boolean;
  duplicada?: boolean;
  sin_numeracion?: boolean;
  sin_control_en_200?: boolean;
} {
  if (!data || typeof data !== "object") {
    return {
      ok: false,
      control_fiscal: null,
      pdf_url: null,
      url_consulta: null,
      transaccion_id: null,
      estado_documento: null,
      fecha_asignacion: null,
      hora_asignacion: null,
      imprenta_razon_social: null,
      imprenta_autorizacion: null,
      error: "Respuesta vacía de The Factory HKA.",
    };
  }

  // Swagger oficial TFHKA v2:
  // - POST /api/Emision devuelve { codigo, mensaje, validaciones, resultado: { numeroControl, ... } }
  // - POST /api/EstadoDocumento devuelve { codigo, mensaje, validaciones, estado: { estadoDocumento, numeroControl, ... } }
  const res =
    (data.resultado && typeof data.resultado === "object" ? data.resultado : null) ??
    (data.estado && typeof data.estado === "object" ? data.estado : null) ??
    (data.data && typeof data.data === "object" ? data.data : null) ??
    data;

  const rawCtrl = String(
    res?.numeroControl ??
      res?.numero_control ??
      res?.control_number ??
      res?.control_fiscal ??
      data.numeroControl ??
      data.numero_control ??
      ""
  )
    .trim()
    .toUpperCase();

  const pdfSeguro = validarUrlPdfSegura(
    res?.urlPdf ?? res?.url_pdf ?? res?.pdf_url ?? res?.pdf ?? data.urlPdf ?? data.pdf_url ?? null
  );
  const urlConsultaSegura = validarUrlPdfSegura(
    res?.urlConsulta ?? res?.url_consulta ?? data.urlConsulta ?? data.url_consulta ?? null
  );
  const transaccionId = String(res?.transaccionId ?? data.transaccionId ?? "").trim() || null;
  const estadoDocumento = String(res?.estadoDocumento ?? data.estadoDocumento ?? "").trim() || null;

  const fechaAsig =
    String(
      res?.fechaAsignacion ??
        res?.fechaAsignacionNumeroControl ??
        data.fechaAsignacion ??
        data.fechaAsignacionNumeroControl ??
        ""
    ).trim() || null;
  const horaAsig =
    String(
      res?.horaAsignacion ??
        res?.horaAsignacionNumeroControl ??
        data.horaAsignacion ??
        data.horaAsignacionNumeroControl ??
        ""
    ).trim() || null;
  const razonImp = String(res?.imprentaDigital ?? res?.imprenta ?? data.imprentaDigital ?? data.imprenta ?? "").trim() || TFHKA_RAZON_SOCIAL_DEFECTO;
  const autImp = String(res?.autorizado ?? res?.autorizacion ?? data.autorizado ?? data.autorizacion ?? "").trim() || TFHKA_AUTORIZACION_DEFECTO;

  if (rawCtrl && /^[0-9A-Z][0-9A-Z-]{0,29}$/.test(rawCtrl)) {
    return {
      ok: true,
      control_fiscal: rawCtrl,
      pdf_url: pdfSeguro,
      url_consulta: urlConsultaSegura,
      transaccion_id: transaccionId,
      estado_documento: estadoDocumento,
      fecha_asignacion: fechaAsig,
      hora_asignacion: horaAsig,
      imprenta_razon_social: razonImp,
      imprenta_autorizacion: autImp,
    };
  }

  const codigo = String(data.codigo ?? res?.codigo ?? "").trim();
  const baseMsg = String(data.mensaje ?? data.message ?? res?.mensaje ?? data.error ?? "").trim();
  const validaciones = Array.isArray(data.validaciones)
    ? data.validaciones.map((v: any) => (typeof v === "string" ? v : v?.mensaje || v?.error || JSON.stringify(v))).filter(Boolean).join(" | ")
    : "";
  const msgErr =
    (baseMsg && validaciones ? `${baseMsg} (${validaciones})` : baseMsg || validaciones || (codigo ? `Código TFHKA ${codigo}` : "")) ||
    "The Factory HKA no devolvió un número de control válido.";

  const sinCupo = /sin\s+n[uú]meros\s+de\s+control|agotad[oa]|no\s+posee\s+folios|sin\s+saldo/i.test(msgErr);
  const sinNumeracion = /no\s+se\s+encuentra\s+asignad|numeraci[oó]n\s+no\s+asignad|asignar\s*numeraci/i.test(msgErr);
  const duplicada =
    !sinCupo &&
    !sinNumeracion &&
    (httpStatus === 409 || /ya\s+fue\s+emitid|ya\s+existe|duplicad|documento\s+registrado/i.test(msgErr));
  const sinControlEn200 =
    !sinCupo &&
    !sinNumeracion &&
    (httpStatus === 200 || httpStatus === 201) &&
    (codigo === "200" || codigo === "0" || data.procesado === true);

  return {
    ok: false,
    control_fiscal: null,
    pdf_url: null,
    url_consulta: urlConsultaSegura,
    transaccion_id: transaccionId,
    estado_documento: estadoDocumento,
    fecha_asignacion: null,
    hora_asignacion: null,
    imprenta_razon_social: null,
    imprenta_autorizacion: null,
    error: msgErr.slice(0, 300),
    sin_cupo: sinCupo,
    duplicada,
    sin_numeracion: sinNumeracion,
    sin_control_en_200: sinControlEn200,
  };
}

