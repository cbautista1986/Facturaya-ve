// Reglas fiscales puras SENIAT (LIVA Arts. 36, 50 y 58 · Providencias SNAT/2026/00093, SNAT/2024/000102, SNAT/2011/0071, SNAT/2022/000013 y SNAT/2025/000054).
export const NORMATIVA_FACTURACION_ACTUAL = "SNAT/2026/00093";
export const NORMATIVA_FACTURACION_TRANSICION = "SNAT/2024/000102";
export const FECHA_VIGENCIA_SNAT_2026_00093 = "2027-04-19";
export const NORMATIVA_FACTURACION_ETIQUETA = "SNAT/2024/000102 (adecuación SNAT/2026/00093)";

export interface ProvidenciaFacturacionResuelta {
  codigo: string;
  proxima: string | null;
  fecha_entrada_vigor: string;
  en_transicion: boolean;
  etiqueta_corta: string;
  etiqueta_pdf: string;
}

// Lee el parámetro `providencia_facturacion_vigente` y la fecha (YYYY-MM-DD) para emitir la cita legal exacta:
// antes del 19-abr-2027 rige SNAT/2024/000102 en adecuación a SNAT/2026/00093; desde el 19-abr-2027 rige SNAT/2026/00093.
export function resolverProvidenciaFacturacionVigente(
  fechaIso?: string | null,
  valorParametro?: string | null,
  fechaEntradaVigor = FECHA_VIGENCIA_SNAT_2026_00093
): ProvidenciaFacturacionResuelta {
  const fecha = String(fechaIso ?? "").trim().slice(0, 10) || new Date().toISOString().slice(0, 10);
  const corteRaw = String(fechaEntradaVigor ?? "").trim().slice(0, 10);
  const corte = /^\d{4}-\d{2}-\d{2}$/.test(corteRaw) ? corteRaw : FECHA_VIGENCIA_SNAT_2026_00093;
  const param = String(valorParametro ?? "").trim();
  const objetivo = param || NORMATIVA_FACTURACION_ACTUAL;
  if (objetivo === NORMATIVA_FACTURACION_ACTUAL && fecha < corte) {
    return {
      codigo: NORMATIVA_FACTURACION_TRANSICION,
      proxima: NORMATIVA_FACTURACION_ACTUAL,
      fecha_entrada_vigor: corte,
      en_transicion: true,
      etiqueta_corta: `${NORMATIVA_FACTURACION_TRANSICION} (adecuación ${NORMATIVA_FACTURACION_ACTUAL})`,
      etiqueta_pdf: `Providencia SENIAT ${NORMATIVA_FACTURACION_TRANSICION} (en adecuación a ${NORMATIVA_FACTURACION_ACTUAL})`,
    };
  }
  return {
    codigo: objetivo,
    proxima: null,
    fecha_entrada_vigor: corte,
    en_transicion: false,
    etiqueta_corta: objetivo,
    etiqueta_pdf: `Providencia SENIAT ${objetivo}`,
  };
}
// Módulo sin dependencias externas para compartir la misma lógica verificable entre rutas y pruebas unitarias.

export interface DocFiscalAnulacion {
  tipo?: string | null;
  estado?: string | null;
  modo?: string | null;
  es_nota_credito?: number | boolean | null;
  es_nota_debito?: number | boolean | null;
  fecha_emision?: string | null;
  medio?: string | null;
  control_fiscal?: string | null;
}

export interface ContextoAnulacionDoc {
  pagosVigentes: number;
  notasVigentes: number;
  mesActualCaracas?: string; // formato AAAA-MM (compatibilidad)
  fechaActualCaracas?: string; // formato AAAA-MM-DD (preferido para quincenas SPE)
  tipoContribuyente?: string | null; // FORMAL | ORDINARIO | ESPECIAL
}

export interface ResultadoAnulacionDoc {
  permitida: boolean;
  codigo:
    | "ESTADO_NO_EMITIDO"
    | "TIENE_PAGOS_VIGENTES"
    | "TIENE_NOTAS_VIGENTES"
    | "MES_FISCAL_CERRADO"
    | "QUINCENA_FISCAL_CERRADA"
    | "NOTA_CON_CONTROL_IMPRENTA"
    | null;
  motivo: string | null;
  sugerirNotaCredito: boolean;
}

export interface PagoFiscalAnulacion {
  estado?: string | null;
  fecha_pago?: string | null;
  es_retencion_iva?: number | boolean | null;
  es_retencion_islr?: number | boolean | null;
}

export interface ResultadoAnulacionPago {
  permitida: boolean;
  codigo: "PAGO_NO_VIGENTE" | "DOC_ANULADO" | "RETENCION_MES_CERRADO" | "RETENCION_QUINCENA_CERRADA" | null;
  motivo: string | null;
}

export function quincenaDeFecha(fechaIso: string | null | undefined): string | null {
  const s = String(fechaIso ?? "").trim().slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const dia = Number(m[3]);
  if (!Number.isInteger(dia) || dia < 1 || dia > 31) return null;
  return `${m[1]}-${m[2]}-Q${dia <= 15 ? 1 : 2}`;
}

export function esPeriodoFiscalCerrado(
  fechaRegistro: string | null | undefined,
  fechaActualCaracas: string | null | undefined,
  modalidad: "MENSUAL" | "QUINCENAL"
): { cerrado: boolean; porQuincena: boolean } {
  const reg = String(fechaRegistro ?? "").trim();
  const act = String(fechaActualCaracas ?? "").trim();
  const mesReg = reg.slice(0, 7);
  const mesAct = act.slice(0, 7);
  if (!mesReg || !mesAct || !/^\d{4}-\d{2}$/.test(mesReg) || !/^\d{4}-\d{2}$/.test(mesAct)) {
    return { cerrado: false, porQuincena: false };
  }
  if (mesReg !== mesAct) {
    return { cerrado: true, porQuincena: false };
  }
  if (modalidad === "QUINCENAL") {
    const qReg = quincenaDeFecha(reg);
    const qAct = quincenaDeFecha(act);
    if (qReg && qAct && qReg !== qAct) {
      return { cerrado: true, porQuincena: true };
    }
  }
  return { cerrado: false, porQuincena: false };
}

export function formatearControlFiscal(
  controlFiscal: string | null | undefined,
  controlInterno: number | string | null | undefined,
  numero?: number | string | null
): string {
  const cf = String(controlFiscal ?? "").trim();
  if (cf) return cf;
  const base = controlInterno ?? numero ?? 1;
  const s = String(base).trim();
  if (!s) return "00-00000001";
  if (s.includes("-")) return s;
  if (/^\d+$/.test(s)) return `00-${s.padStart(8, "0")}`;
  return s;
}

export function puedeInvocarImprentaDigital(medio: string | null | undefined, modo: string | null | undefined): boolean {
  return String(medio ?? "").toUpperCase() === "IMPRENTA_DIGITAL" && String(modo ?? "").toUpperCase() === "REAL";
}

export type TipoExencion = "EXENTA" | "EXONERADA" | "NO_SUJETA";
export const TIPOS_EXENCION: readonly TipoExencion[] = ["EXENTA", "EXONERADA", "NO_SUJETA"];

export function esTipoExencionValido(v: unknown): boolean {
  const s = String(v ?? "").trim().toUpperCase();
  return s === "EXENTA" || s === "EXONERADA" || s === "NO_SUJETA";
}

export function normalizarTipoExencion(v: unknown): TipoExencion {
  const s = String(v ?? "").trim().toUpperCase();
  if (s === "EXONERADA" || s === "NO_SUJETA") return s;
  return "EXENTA";
}

export function resolverBaseIgtfFacturaUsd(doc: {
  aplica_igtf?: number | boolean | null;
  igtf_base_usd?: number | null;
  subtotal_usd?: number | null;
  iva_usd?: number | null;
}): number {
  if (!doc.aplica_igtf) return 0;
  const explicita = Number(doc.igtf_base_usd ?? 0);
  if (Number.isInteger(explicita) && explicita > 0) return explicita;
  return Math.max(0, Number(doc.subtotal_usd ?? 0) + Number(doc.iva_usd ?? 0));
}

export function resolverBaseIgtfFacturaBs(doc: {
  aplica_igtf?: number | boolean | null;
  igtf_base_bs?: number | null;
  subtotal_bs?: number | null;
  iva_bs?: number | null;
}): number {
  if (!doc.aplica_igtf) return 0;
  const explicita = Number(doc.igtf_base_bs ?? 0);
  if (Number.isInteger(explicita) && explicita > 0) return explicita;
  return Math.max(0, Number(doc.subtotal_bs ?? 0) + Number(doc.iva_bs ?? 0));
}

export function calcularBaseIgtfNcSugerida(
  totalConIvaNcUsd: number,
  totalConIvaFacturaUsd: number,
  baseIgtfFacturaUsd: number,
  baseIgtfYaReversadaUsd = 0
): number {
  const disponible = Math.max(0, Math.trunc(baseIgtfFacturaUsd) - Math.trunc(baseIgtfYaReversadaUsd));
  if (disponible <= 0 || totalConIvaNcUsd <= 0) return 0;
  if (totalConIvaFacturaUsd <= 0 || baseIgtfFacturaUsd >= totalConIvaFacturaUsd) {
    return Math.min(totalConIvaNcUsd, disponible);
  }
  if (totalConIvaNcUsd >= totalConIvaFacturaUsd) {
    return Math.min(totalConIvaNcUsd, disponible);
  }
  const proporcional = Number(
    (BigInt(totalConIvaNcUsd) * BigInt(baseIgtfFacturaUsd) + BigInt(totalConIvaFacturaUsd) / 2n) / BigInt(totalConIvaFacturaUsd)
  );
  return Math.min(disponible, totalConIvaNcUsd, proporcional);
}

export function validarIgtfNotaCredito(
  aplicaIgtfNc: boolean,
  facturaOriginalAplicaIgtf: boolean,
  ctx?: { baseIgtfNcUsd?: number; baseIgtfDisponibleUsd?: number; totalConIvaNcUsd?: number }
): { ok: true } | { ok: false; error: string } {
  if (aplicaIgtfNc && !facturaOriginalAplicaIgtf) {
    return {
      ok: false,
      error: "No se puede reversar IGTF (3%) en la Nota de Crédito porque la factura original no incluyó IGTF.",
    };
  }
  if (aplicaIgtfNc && ctx && ctx.baseIgtfNcUsd !== undefined) {
    if (!Number.isInteger(ctx.baseIgtfNcUsd) || ctx.baseIgtfNcUsd < 0) {
      return { ok: false, error: "La base en divisas para reversar IGTF no es válida." };
    }
    if (ctx.totalConIvaNcUsd !== undefined && ctx.baseIgtfNcUsd > ctx.totalConIvaNcUsd) {
      return {
        ok: false,
        error: "La base IGTF a reversar en la Nota de Crédito no puede superar el Subtotal + IVA de la devolución.",
      };
    }
    if (ctx.baseIgtfDisponibleUsd !== undefined && ctx.baseIgtfNcUsd > ctx.baseIgtfDisponibleUsd) {
      return {
        ok: false,
        error: "La base IGTF a reversar supera el monto en divisas disponible de la factura original.",
      };
    }
  }
  return { ok: true };
}

export function evaluarAnulacionDocumento(
  doc: DocFiscalAnulacion,
  ctx: ContextoAnulacionDoc
): ResultadoAnulacionDoc {
  const esNc = Boolean(doc.es_nota_credito);
  const esNd = Boolean(doc.es_nota_debito);
  const esFacturaBase = doc.tipo === "FACTURA" && !esNc && !esNd;

  if (doc.estado !== "EMITIDO") {
    return {
      permitida: false,
      codigo: "ESTADO_NO_EMITIDO",
      motivo: "Solo se puede anular un documento emitido (no un borrador, ni uno ya anulado o facturado).",
      sugerirNotaCredito: false,
    };
  }

  if (ctx.pagosVigentes > 0) {
    if (esFacturaBase) {
      return {
        permitida: false,
        codigo: "TIENE_PAGOS_VIGENTES",
        motivo:
          "Según la normativa SENIAT (LIVA Art. 58 · Providencia SNAT/2011/0071 Arts. 22 y 23), esta factura tiene pagos registrados y no puede anularse directamente: debes emitir una Nota de Crédito («↩️ Devolver»).",
        sugerirNotaCredito: true,
      };
    }
    if (esNd) {
      return {
        permitida: false,
        codigo: "TIENE_PAGOS_VIGENTES",
        motivo:
          "Esta Nota de Débito tiene pagos registrados y no puede anularse directamente: corresponde ajustar mediante Nota de Crédito o revisar el cobro del período actual.",
        sugerirNotaCredito: false,
      };
    }
    return {
      permitida: false,
      codigo: "TIENE_PAGOS_VIGENTES",
      motivo: "Este presupuesto tiene pagos registrados: anula primero los abonos si deseas anularlo.",
      sugerirNotaCredito: false,
    };
  }

  if (ctx.notasVigentes > 0 && esFacturaBase) {
    return {
      permitida: false,
      codigo: "TIENE_NOTAS_VIGENTES",
      motivo:
        "Esta factura ya tiene Notas de Crédito o Débito emitidas: según la normativa SENIAT (LIVA Art. 58 · SNAT/2011/0071) no se puede anular directamente.",
      sugerirNotaCredito: false,
    };
  }

  if (doc.tipo === "FACTURA") {
    const fechaRef = ctx.fechaActualCaracas || ctx.mesActualCaracas || "";
    const modalidadPeriodo = String(ctx.tipoContribuyente ?? "").toUpperCase() === "ESPECIAL" ? "QUINCENAL" : "MENSUAL";
    const periodo = esPeriodoFiscalCerrado(doc.fecha_emision, fechaRef, modalidadPeriodo);
    if (periodo.cerrado) {
      if (periodo.porQuincena) {
        return {
          permitida: false,
          codigo: "QUINCENA_FISCAL_CERRADA",
          motivo:
            esNc || esNd
              ? "Según la normativa SENIAT para Contribuyentes Especiales (declaración quincenal), una Nota de Crédito o Débito de un período fiscal anterior (quincena cerrada) no puede anularse directamente."
              : "Según la normativa SENIAT para Contribuyentes Especiales (LIVA Art. 58 · declaración quincenal), una factura de un período fiscal anterior (quincena cerrada) no puede anularse directamente: debes emitir una Nota de Crédito («↩️ Devolver»).",
          sugerirNotaCredito: esFacturaBase,
        };
      }
      return {
        permitida: false,
        codigo: "MES_FISCAL_CERRADO",
        motivo:
          esNc || esNd
            ? "Según la normativa SENIAT (LIVA Arts. 50 y 58), una Nota de Crédito o Débito de un período fiscal anterior no puede anularse directamente porque altera el Libro de Ventas cerrado."
            : "Según la normativa SENIAT (LIVA Arts. 50 y 58 · Providencia SNAT/2011/0071 Arts. 22 y 23), una factura de un período fiscal anterior no puede anularse directamente porque altera el Libro de Ventas cerrado: debes emitir una Nota de Crédito («↩️ Devolver»).",
        sugerirNotaCredito: esFacturaBase,
      };
    }

    if ((esNc || esNd) && String(doc.medio ?? "").toUpperCase() === "IMPRENTA_DIGITAL" && String(doc.control_fiscal ?? "").trim()) {
      return {
        permitida: false,
        codigo: "NOTA_CON_CONTROL_IMPRENTA",
        motivo:
          "Esta Nota Fiscal ya cuenta con N.º de Control asignado por Imprenta Digital Autorizada: según la normativa SENIAT no puede anularse directamente; emite una nota inversa de ajuste.",
        sugerirNotaCredito: false,
      };
    }
  }

  return { permitida: true, codigo: null, motivo: null, sugerirNotaCredito: false };
}

export function evaluarAnulacionPago(
  pago: PagoFiscalAnulacion,
  doc: Pick<DocFiscalAnulacion, "tipo" | "estado" | "modo"> | null | undefined,
  fechaOMesActualCaracas: string
): ResultadoAnulacionPago {
  if (pago.estado !== "VIGENTE") {
    return {
      permitida: false,
      codigo: "PAGO_NO_VIGENTE",
      motivo: "Ese pago no existe o ya estaba anulado.",
    };
  }
  if (doc && doc.estado === "ANULADO") {
    return {
      permitida: false,
      codigo: "DOC_ANULADO",
      motivo: "El documento asociado ya está anulado; este comprobante de pago no puede anularse.",
    };
  }
  const esRetIva = Boolean(pago.es_retencion_iva);
  const esRetIslr = Boolean(pago.es_retencion_islr);
  if (
    (esRetIva || esRetIslr) &&
    doc &&
    doc.tipo === "FACTURA" &&
    String(doc.modo ?? "").toUpperCase() === "REAL"
  ) {
    // Retenciones de IVA se declaran y enteran quincenalmente (Providencia SNAT/2025/000054 Art. 11); ISLR es mensual (Decreto 1.808).
    const periodo = esPeriodoFiscalCerrado(pago.fecha_pago, fechaOMesActualCaracas, esRetIva ? "QUINCENAL" : "MENSUAL");
    if (periodo.cerrado) {
      if (esRetIva && periodo.porQuincena) {
        return {
          permitida: false,
          codigo: "RETENCION_QUINCENA_CERRADA",
          motivo:
            "Según la Providencia SENIAT SNAT/2025/000054 (Art. 11), una retención de IVA de una quincena ya cerrada (período fiscal anterior) no puede anularse directamente porque su enteramiento quincenal ya cerró.",
        };
      }
      return {
        permitida: false,
        codigo: "RETENCION_MES_CERRADO",
        motivo: esRetIva
          ? "Según la Providencia SENIAT SNAT/2025/000054 (Art. 11), una retención de IVA de un período fiscal anterior no puede anularse porque altera las declaraciones y libros ya cerrados."
          : "Según la normativa SENIAT (Decreto 1.808), una retención de ISLR de un período fiscal anterior no puede anularse porque altera las declaraciones y libros ya cerrados.",
      };
    }
  }
  return { permitida: true, codigo: null, motivo: null };
}

// ============================================================================
// v5.8.0 — Reglas fiscales avanzadas (4.1 Imprenta 0%, 4.3 Agente Retención, 4.4 Compras/Prorrata)
// ============================================================================

// 4.1 Opción A: etiqueta legal descriptiva para renglones al 0% en Imprentas Digitales (CG / TFHKA),
// manteniendo el código de impuesto "E" requerido por ambos proveedores. No modifica renglones EXENTA ni gravados.
export function etiquetaExencionImprenta(
  descripcion: string,
  alicuotaCent: number,
  tipoExencion: string | null | undefined,
  maxLen = 120
): string {
  const base = String(descripcion ?? "").replace(/\s+/g, " ").trim();
  if (Math.round(Number(alicuotaCent) || 0) !== 0) return base.slice(0, maxLen);
  const tipo = normalizarTipoExencion(tipoExencion);
  if (tipo === "EXENTA") return base.slice(0, maxLen);
  const sufijo = tipo === "EXONERADA" ? " [EXONERADA]" : " [NO SUJETA]";
  if (base.toUpperCase().includes(sufijo.trim())) return base.slice(0, maxLen);
  const limiteBase = Math.max(1, maxLen - sufijo.length);
  return `${base.slice(0, limiteBase).trimEnd()}${sufijo}`;
}

export function notaExencionImprenta(alicuotaCent: number, tipoExencion: string | null | undefined): string {
  if (Math.round(Number(alicuotaCent) || 0) !== 0) return "";
  const tipo = normalizarTipoExencion(tipoExencion);
  if (tipo === "EXONERADA") return "Operación Exonerada de IVA (Decreto Ejecutivo)";
  if (tipo === "NO_SUJETA") return "Operación No Sujeta a IVA (Art. 16 LIVA)";
  return "";
}

// 4.4 Tipos de documento de compra y tratamiento del crédito fiscal (Art. 34 LIVA)
export const TIPOS_DOC_COMPRA = ["FACTURA", "NOTA_CREDITO", "NOTA_DEBITO"] as const;
export type TipoDocCompra = (typeof TIPOS_DOC_COMPRA)[number];

export function esTipoDocCompraValido(v: unknown): boolean {
  const s = String(v ?? "").trim().toUpperCase();
  return s === "FACTURA" || s === "NOTA_CREDITO" || s === "NOTA_DEBITO";
}

export function normalizarTipoDocCompra(v: unknown): TipoDocCompra {
  const s = String(v ?? "").trim().toUpperCase();
  if (s === "NOTA_CREDITO" || s === "NOTA_DEBITO") return s;
  return "FACTURA";
}

export const TIPOS_CREDITO_FISCAL = ["TOTAL", "PRORRATA", "SIN_DERECHO"] as const;
export type TipoCreditoFiscal = (typeof TIPOS_CREDITO_FISCAL)[number];

export function esTipoCreditoFiscalValido(v: unknown): boolean {
  const s = String(v ?? "").trim().toUpperCase();
  return s === "TOTAL" || s === "PRORRATA" || s === "SIN_DERECHO";
}

export function normalizarTipoCreditoFiscal(v: unknown): TipoCreditoFiscal {
  const s = String(v ?? "").trim().toUpperCase();
  if (s === "PRORRATA" || s === "SIN_DERECHO") return s;
  return "TOTAL";
}

// Prorrata del Crédito Fiscal (Art. 34 Ley del IVA):
// factor = ventas_gravadas / (ventas_gravadas + ventas_sin_iva), expresado en escala e6 (1_000_000 = 100.0000%).
// Toda la aritmética usa BigInt entero (cero flotantes).
export function calcularProrrataIva(ventasGravadasBs: number, ventasSinIvaBs: number): {
  aplica: boolean;
  factor_e6: number;
  porcentaje_cent: number; // 0..10000 (ej. 6000 = 60.00%)
} {
  const grav = BigInt(Math.max(0, Math.trunc(Number(ventasGravadasBs) || 0)));
  const sinIva = BigInt(Math.max(0, Math.trunc(Number(ventasSinIvaBs) || 0)));
  const total = grav + sinIva;
  if (total === 0n || sinIva === 0n) {
    return { aplica: false, factor_e6: 1_000_000, porcentaje_cent: 10_000 };
  }
  if (grav === 0n) {
    return { aplica: true, factor_e6: 0, porcentaje_cent: 0 };
  }
  const factor_e6 = Number((grav * 1_000_000n + total / 2n) / total);
  const porcentaje_cent = Number((BigInt(factor_e6) * 10_000n + 500_000n) / 1_000_000n);
  return { aplica: true, factor_e6, porcentaje_cent };
}

export function aplicarProrrataCreditoBs(ivaComunBs: number, factor_e6: number): {
  deducible_bs: number;
  no_deducible_bs: number;
} {
  const iva = BigInt(Math.trunc(Number(ivaComunBs) || 0));
  const f = BigInt(Math.max(0, Math.min(1_000_000, Math.trunc(Number(factor_e6) || 0))));
  if (iva === 0n) return { deducible_bs: 0, no_deducible_bs: 0 };
  const abs = iva < 0n ? -iva : iva;
  const dedAbs = (abs * f + 500_000n) / 1_000_000n;
  const ded = iva < 0n ? -dedAbs : dedAbs;
  const noDed = iva - ded;
  return { deducible_bs: Number(ded), no_deducible_bs: Number(noDed) };
}

// 4.3 Catálogo referencial Decreto N.º 1.808 (ISLR Venezuela) para Agente de Retención en compras.
// Cada concepto distingue el código oficial SENIAT XML para Persona Natural Residente (codigo_pn)
// y Persona Jurídica Domiciliada (codigo_pj). Los conceptos marcados con por_confirmar_contador
// deben validarse con el Contador Público antes de declarar en el portal SENIAT.
export interface ConceptoIslr1808 {
  codigo: string; // Clave de catálogo (por defecto coincide con codigo_pn o código histórico)
  codigo_pn: string; // Código XML oficial SENIAT para Persona Natural Residente (PNR)
  codigo_pj: string; // Código XML oficial SENIAT para Persona Jurídica Domiciliada (PJD)
  concepto: string;
  porcentaje_pn: number; // % Persona Natural residente (ej. 3)
  porcentaje_pj: number; // % Persona Jurídica domiciliada (ej. 5)
  sustraendo_pn: boolean;
  por_confirmar_contador?: boolean;
}

export const CATALOGO_ISLR_1808: readonly ConceptoIslr1808[] = [
  { codigo: "002", codigo_pn: "002", codigo_pj: "004", concepto: "Honorarios profesionales no mercantiles", porcentaje_pn: 3, porcentaje_pj: 5, sustraendo_pn: true },
  { codigo: "002S", codigo_pn: "002", codigo_pj: "004", concepto: "Honorarios profesionales (sociedades / especialistas)", porcentaje_pn: 3, porcentaje_pj: 5, sustraendo_pn: true, por_confirmar_contador: true },
  { codigo: "014", codigo_pn: "014", codigo_pj: "016", concepto: "Comisiones por venta de bienes inmuebles", porcentaje_pn: 3, porcentaje_pj: 5, sustraendo_pn: true },
  { codigo: "018", codigo_pn: "018", codigo_pj: "020", concepto: "Comisiones mercantiles (distintas a remuneraciones accesorias)", porcentaje_pn: 3, porcentaje_pj: 5, sustraendo_pn: true },
  { codigo: "025", codigo_pn: "025", codigo_pj: "027", concepto: "Intereses sobre capitales y financiamientos", porcentaje_pn: 3, porcentaje_pj: 5, sustraendo_pn: true },
  { codigo: "051", codigo_pn: "051", codigo_pj: "051", concepto: "Regalías y participaciones análogas", porcentaje_pn: 3, porcentaje_pj: 5, sustraendo_pn: true, por_confirmar_contador: true },
  { codigo: "053", codigo_pn: "053", codigo_pj: "055", concepto: "Ejecución de obras y prestación de servicios (contratistas/subcontratistas)", porcentaje_pn: 1, porcentaje_pj: 2, sustraendo_pn: true },
  { codigo: "053T", codigo_pn: "053", codigo_pj: "055", concepto: "Servicios técnicos, mantenimiento y asistencia en el país", porcentaje_pn: 1, porcentaje_pj: 2, sustraendo_pn: true },
  { codigo: "057", codigo_pn: "057", codigo_pj: "059", concepto: "Arrendamiento de bienes inmuebles", porcentaje_pn: 3, porcentaje_pj: 5, sustraendo_pn: true },
  { codigo: "061", codigo_pn: "061", codigo_pj: "063", concepto: "Arrendamiento de bienes muebles", porcentaje_pn: 3, porcentaje_pj: 5, sustraendo_pn: true },
  { codigo: "071", codigo_pn: "071", codigo_pj: "072", concepto: "Fletes nacionales (transporte de carga)", porcentaje_pn: 1, porcentaje_pj: 3, sustraendo_pn: true },
  { codigo: "083", codigo_pn: "083", codigo_pj: "084", concepto: "Publicidad y propaganda", porcentaje_pn: 3, porcentaje_pj: 5, sustraendo_pn: true },
  { codigo: "073", codigo_pn: "053", codigo_pj: "055", concepto: "Servicios de telecomunicaciones, alojamiento y tecnología", porcentaje_pn: 1, porcentaje_pj: 2, sustraendo_pn: true, por_confirmar_contador: true },
  { codigo: "078", codigo_pn: "078", codigo_pj: "078", concepto: "Primas de seguros y reaseguros", porcentaje_pn: 3, porcentaje_pj: 5, sustraendo_pn: false, por_confirmar_contador: true },
  { codigo: "079", codigo_pn: "079", codigo_pj: "081", concepto: "Adquisición / enajenación de fondos de comercio", porcentaje_pn: 3, porcentaje_pj: 5, sustraendo_pn: true },
  { codigo: "071E", codigo_pn: "071", codigo_pj: "072", concepto: "Gastos de transporte y encomiendas", porcentaje_pn: 1, porcentaje_pj: 3, sustraendo_pn: true },
];

export function buscarConceptoIslr1808(codigoRaw: string | null | undefined): ConceptoIslr1808 | undefined {
  const cod = String(codigoRaw ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!cod) return undefined;
  return (
    CATALOGO_ISLR_1808.find((x) => x.codigo === cod) ??
    CATALOGO_ISLR_1808.find((x) => x.codigo_pn === cod || x.codigo_pj === cod)
  );
}

export function codigoIslrSegunPersona(item: ConceptoIslr1808, esPj: boolean): string {
  return esPj ? item.codigo_pj : item.codigo_pn;
}

// Valor referencial histórico de la Unidad Tributaria SENIAT en céntimos de Bs (Bs. 43,00 · Gaceta 43.140 / SNAT/2025/000048 del 02-jun-2025; respaldo previo al 31-dic-2026)
export const VALOR_UT_DEFECTO_BS_CENT = 4300;

// Reforma del COT 2026 (G.O. Ext. 7.120 · 28/12/2026 · Art. 356 / Disp. Transitoria Séptima y Art. 366):
// Desde el 31/12/2026 hasta el 31/12/2028 la UT equivale al tipo de cambio oficial de la moneda de mayor valor publicada por el BCV.
// A partir de enero de 2029 pasa a reajustarse mensualmente según el INPC del BCV (base al 31/12/2028).
export const FECHA_VIGENCIA_COT_2026 = "2026-12-31";
export const FECHA_FIN_UT_MAYOR_VALOR_BCV = "2028-12-31";
export const MODOS_UT = ["MAYOR_VALOR_BCV", "FIJA_BS", "INPC_MENSUAL"] as const;
export type ModoUt = (typeof MODOS_UT)[number];
export const MODO_UT_DEFECTO: ModoUt = "MAYOR_VALOR_BCV";

export function esModoUtValido(valor: unknown): valor is ModoUt {
  return typeof valor === "string" && (MODOS_UT as readonly string[]).includes(valor);
}

// Convierte una tasa oficial BCV en escala 10^8 (tasa_e8) a céntimos de Bs (escala 10^2) usando BigInt exacto.
export function tasaE8ABsCent(tasaE8: number | string | bigint): number {
  let n: bigint;
  try {
    n = typeof tasaE8 === "bigint" ? tasaE8 : BigInt(Math.trunc(Number(tasaE8) || 0));
  } catch {
    return 0;
  }
  if (n <= 0n) return 0;
  return Number((n + 500_000n) / 1_000_000n);
}

// Art. 356 COT 2026: compara USD y EUR oficiales del BCV en enteros exactos (escala 10^8) y devuelve la moneda de mayor valor.
export function calcularUtMayorValorBcvBsCent(
  tasaUsdE8: number | string | bigint | null | undefined,
  tasaEurE8: number | string | bigint | null | undefined
): { ut_bs_cent: number; moneda: "EUR" | "USD" | null; tasa_e8: number } {
  const norm = (v: number | string | bigint | null | undefined): bigint => {
    try {
      const b = typeof v === "bigint" ? v : BigInt(Math.trunc(Number(v) || 0));
      return b > 0n ? b : 0n;
    } catch {
      return 0n;
    }
  };
  const usd = norm(tasaUsdE8);
  const eur = norm(tasaEurE8);
  if (usd === 0n && eur === 0n) {
    return { ut_bs_cent: 0, moneda: null, tasa_e8: 0 };
  }
  if (eur >= usd) {
    return { ut_bs_cent: tasaE8ABsCent(eur), moneda: "EUR", tasa_e8: Number(eur) };
  }
  return { ut_bs_cent: tasaE8ABsCent(usd), moneda: "USD", tasa_e8: Number(usd) };
}

export interface CalendarioSeniatAnual {
  anio: number;
  gaceta: string;
  providencia: string;
  meses: string[];
  matriz_a: Record<string, number[]>;
  matriz_b: Record<string, number[]>;
  islr_anual: Record<string, string>;
  nota?: string;
}

const MESES_CORTOS_STD = ["ENE", "FEB", "MAR", "ABR", "MAY", "JUN", "JUL", "AGO", "SEP", "OCT", "NOV", "DIC"];

export function validarCalendarioSeniatAnual(
  raw: unknown
): { ok: true; calendario: CalendarioSeniatAnual } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Envía un objeto JSON válido con los datos del calendario anual." };
  }
  const obj = raw as Record<string, unknown>;
  const anio = Math.trunc(Number(obj.anio));
  if (!Number.isFinite(anio) || anio < 2026 || anio > 2100) {
    return { ok: false, error: "El año del calendario debe estar entre 2026 y 2100." };
  }
  const gaceta = String(obj.gaceta ?? "").trim().slice(0, 120);
  if (!gaceta) {
    return { ok: false, error: "Indica el número y fecha de la Gaceta Oficial." };
  }
  const providencia = String(obj.providencia ?? "").trim().slice(0, 120);
  if (!providencia) {
    return { ok: false, error: "Indica el número de la Providencia Administrativa (ej. SNAT/2027/000XXX)." };
  }
  const mesesRaw = Array.isArray(obj.meses) && obj.meses.length === 12 ? obj.meses : MESES_CORTOS_STD;
  const meses = mesesRaw.map((m) => String(m ?? "").trim().toUpperCase().slice(0, 5));
  if (meses.some((m) => !m)) {
    return { ok: false, error: "Los 12 nombres cortos de meses deben ser texto no vacío." };
  }
  const validarMatriz = (mRaw: unknown, nombre: string): Record<string, number[]> | string => {
    if (!mRaw || typeof mRaw !== "object") return `Falta ${nombre} (objeto con terminales "0" a "9").`;
    const m = mRaw as Record<string, unknown>;
    const out: Record<string, number[]> = {};
    for (let d = 0; d <= 9; d++) {
      const k = String(d);
      const arr = m[k];
      if (!Array.isArray(arr) || arr.length !== 12) {
        return `${nombre}: el terminal "${k}" debe tener exactamente 12 días (uno por mes).`;
      }
      const nums: number[] = [];
      for (let i = 0; i < 12; i++) {
        const dia = Math.trunc(Number(arr[i]));
        if (!Number.isInteger(dia) || dia < 1 || dia > 31) {
          return `${nombre}: día inválido en terminal "${k}", mes ${meses[i]} (debe ser 1–31).`;
        }
        nums.push(dia);
      }
      out[k] = nums;
    }
    return out;
  };
  const matA = validarMatriz(obj.matriz_a, "Matriz A");
  if (typeof matA === "string") return { ok: false, error: matA };
  const matB = validarMatriz(obj.matriz_b, "Matriz B");
  if (typeof matB === "string") return { ok: false, error: matB };

  const islrRaw = obj.islr_anual;
  if (!islrRaw || typeof islrRaw !== "object") {
    return { ok: false, error: 'Falta islr_anual (objeto con fechas para terminales "0" a "9").' };
  }
  const islrObj = islrRaw as Record<string, unknown>;
  const islrAnual: Record<string, string> = {};
  for (let d = 0; d <= 9; d++) {
    const k = String(d);
    const val = String(islrObj[k] ?? "").trim().slice(0, 20);
    if (!/^(\d{2}\/\d{2}\/\d{4}|\d{4}-\d{2}-\d{2})$/.test(val)) {
      return { ok: false, error: `islr_anual: fecha inválida en terminal "${k}" (usa DD/MM/AAAA o AAAA-MM-DD).` };
    }
    islrAnual[k] = val;
  }
  const nota = String(obj.nota ?? "").trim().slice(0, 400);
  return {
    ok: true,
    calendario: {
      anio,
      gaceta,
      providencia,
      meses,
      matriz_a: matA,
      matriz_b: matB,
      islr_anual: islrAnual,
      ...(nota ? { nota } : {}),
    },
  };
}

export function esProveedorPersonaJuridica(rifRaw: string | null | undefined): boolean {
  return /^[JGC]/i.test(String(rifRaw ?? "").trim());
}

// Fórmula legal Decreto 1.808 (Art. 9 Parágrafo Segundo) en céntimos enteros exactos con BigInt:
// Sustraendo (Bs) = UT * (1000 / 12) * (% / 100) => en céntimos: round(utBsCent * porcentajeCent / 120)
export function calcularSustraendoIslrBsCent(utBsCent: number, porcentajeCent: number): number {
  const ut = BigInt(Math.max(0, Math.trunc(Number(utBsCent) || 0)));
  const pct = BigInt(Math.max(0, Math.trunc(Number(porcentajeCent) || 0)));
  if (ut === 0n || pct === 0n) return 0;
  return Number((ut * pct + 60n) / 120n);
}

// Numeración legal SENIAT de comprobante de retención: AAAAMMSSSSSSSS (14 dígitos exactos)
export function formatearNumeroComprobanteRetencion(fechaIso: string, correlativo: number): string {
  const limpio = String(fechaIso ?? "").trim();
  const m = /^(\d{4})-(\d{2})/.exec(limpio);
  const ym = m ? `${m[1]}${m[2]}` : "000000";
  const seq = String(Math.max(1, Math.trunc(Number(correlativo) || 1))).padStart(8, "0");
  return `${ym}${seq}`;
}

export function evaluarAnulacionRetencionCompra(
  ret: { estado?: string | null; modo?: string | null; tipo_impuesto?: string | null; fecha_retencion?: string | null },
  fechaActualCaracas: string
): { permitida: boolean; codigo: string | null; motivo: string | null } {
  if (ret.estado !== "VIGENTE") {
    return { permitida: false, codigo: "RETENCION_NO_VIGENTE", motivo: "Este comprobante de retención ya estaba anulado." };
  }
  if (String(ret.modo ?? "").toUpperCase() === "REAL") {
    const esIva = String(ret.tipo_impuesto ?? "").toUpperCase() === "IVA";
    const periodo = esPeriodoFiscalCerrado(ret.fecha_retencion, fechaActualCaracas, esIva ? "QUINCENAL" : "MENSUAL");
    if (periodo.cerrado) {
      return {
        permitida: false,
        codigo: esIva && periodo.porQuincena ? "RETENCION_QUINCENA_CERRADA" : "RETENCION_MES_CERRADO",
        motivo: esIva
          ? "Según la Providencia SENIAT SNAT/2025/000054, no se puede anular un comprobante de retención de IVA de una quincena ya cerrada."
          : "Según el Decreto 1.808, no se puede anular un comprobante de retención de ISLR de un mes fiscal ya cerrado.",
      };
    }
  }
  return { permitida: true, codigo: null, motivo: null };
}

export function evaluarAnulacionCompra(
  compra: { estado?: string | null; modo?: string | null; fecha?: string | null; tipo_documento?: string | null },
  ctx: { fechaActualCaracas: string; tipoContribuyente?: string | null }
): { permitida: boolean; codigo: string | null; motivo: string | null } {
  if (compra.estado !== "REGISTRADA") {
    return { permitida: false, codigo: "COMPRA_YA_ANULADA", motivo: "Esta compra ya estaba anulada." };
  }
  if (String(compra.modo ?? "").toUpperCase() === "REAL") {
    const esEspecial = String(ctx.tipoContribuyente ?? "").toUpperCase() === "ESPECIAL";
    const periodo = esPeriodoFiscalCerrado(compra.fecha, ctx.fechaActualCaracas, esEspecial ? "QUINCENAL" : "MENSUAL");
    if (periodo.cerrado) {
      return {
        permitida: false,
        codigo: periodo.porQuincena ? "COMPRA_QUINCENA_CERRADA" : "COMPRA_MES_CERRADO",
        motivo: periodo.porQuincena
          ? "Según la normativa SENIAT (Art. 70 RLIVA · declaración quincenal de Contribuyentes Especiales), no se puede anular una compra de una quincena ya cerrada: registra la Nota de Crédito del proveedor."
          : "Según la normativa SENIAT (Art. 70 RLIVA), no se puede anular una compra de un mes fiscal ya cerrado porque altera el Libro de Compras declarado: registra la Nota de Crédito del proveedor.",
      };
    }
  }
  return { permitida: true, codigo: null, motivo: null };
}

function centavosAPuntoDecimal(cent: number): string {
  const n = Math.trunc(Number(cent) || 0);
  const neg = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  return `${neg}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

function limpiarRifSeniatArchivo(rif: string | null | undefined): string {
  return String(rif ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function tipoDocCodigoTxtIva(tipoDoc: string | null | undefined): "01" | "02" | "03" {
  const t = String(tipoDoc ?? "").toUpperCase();
  if (t === "NOTA_DEBITO") return "02";
  if (t === "NOTA_CREDITO") return "03";
  return "01";
}

export interface FilaTxtRetencionIva {
  fecha_documento: string; // AAAA-MM-DD
  tipo_documento: string; // FACTURA | NOTA_CREDITO | NOTA_DEBITO
  proveedor_rif: string;
  factura_numero: string;
  control_numero: string | null;
  total_compra_bs: number; // centavos
  base_imponible_bs: number; // centavos
  monto_retenido_bs: number; // centavos
  documento_afectado: string | null;
  numero_comprobante: string; // AAAAMMSSSSSSSS
  monto_exento_bs: number; // centavos
  alicuota_cent: number; // ej. 1600 -> 16.00
  expediente_importacion: string | null;
}

// Formato oficial SENIAT TXT delimitado por tabulaciones (Providencia SNAT/2025/000054 · 16 columnas por línea)
export function generarTxtRetencionIvaSeniat(
  rifAgente: string,
  periodoYm: string, // AAAA-MM o AAAAMM
  filas: FilaTxtRetencionIva[]
): string {
  const agente = limpiarRifSeniatArchivo(rifAgente);
  const periodo = String(periodoYm ?? "").replace(/[^0-9]/g, "").slice(0, 6);
  return filas
    .map((f) => {
      const cols = [
        agente,
        periodo,
        String(f.fecha_documento ?? "").slice(0, 10),
        "C", // Compra
        tipoDocCodigoTxtIva(f.tipo_documento),
        limpiarRifSeniatArchivo(f.proveedor_rif),
        String(f.factura_numero ?? "").trim() || "0",
        String(f.control_numero ?? "").trim() || "0",
        centavosAPuntoDecimal(f.total_compra_bs),
        centavosAPuntoDecimal(f.base_imponible_bs),
        centavosAPuntoDecimal(f.monto_retenido_bs),
        String(f.documento_afectado ?? "").trim() || "0",
        String(f.numero_comprobante ?? "").trim(),
        centavosAPuntoDecimal(f.monto_exento_bs),
        centavosAPuntoDecimal(f.alicuota_cent),
        String(f.expediente_importacion ?? "").trim() || "0",
      ];
      return cols.join("\t");
    })
    .join("\r\n");
}

function escXml(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export interface FilaXmlRetencionIslr {
  proveedor_rif: string;
  factura_numero: string;
  control_numero: string | null;
  fecha_operacion: string; // AAAA-MM-DD -> DD/MM/AAAA
  concepto_codigo: string; // ej. 001
  base_imponible_bs: number; // centavos
  porcentaje_cent: number; // ej. 500 -> 5.00
}

// Formato oficial SENIAT XML mensual de Retenciones ISLR (Decreto 1.808)
export function generarXmlRetencionIslrSeniat(
  rifAgente: string,
  periodoYm: string,
  filas: FilaXmlRetencionIslr[]
): string {
  const agente = limpiarRifSeniatArchivo(rifAgente);
  const periodo = String(periodoYm ?? "").replace(/[^0-9]/g, "").slice(0, 6);
  const detalles = filas
    .map((f) => {
      const fechaIso = String(f.fecha_operacion ?? "").slice(0, 10);
      const fechaDdMmYyyy = /^\d{4}-\d{2}-\d{2}$/.test(fechaIso)
        ? `${fechaIso.slice(8, 10)}/${fechaIso.slice(5, 7)}/${fechaIso.slice(0, 4)}`
        : fechaIso;
      const ctrl = String(f.control_numero ?? "").trim() || "NA";
      const cod = String(f.concepto_codigo ?? "").trim();
      return [
        "  <DetalleRetencion>",
        `    <RifRetenido>${escXml(limpiarRifSeniatArchivo(f.proveedor_rif))}</RifRetenido>`,
        `    <NumeroFactura>${escXml(String(f.factura_numero ?? "").trim() || "0")}</NumeroFactura>`,
        `    <NumeroControl>${escXml(ctrl)}</NumeroControl>`,
        `    <FechaOperacion>${escXml(fechaDdMmYyyy)}</FechaOperacion>`,
        `    <CodigoConcepto>${escXml(cod)}</CodigoConcepto>`,
        `    <MontoOperacion>${centavosAPuntoDecimal(f.base_imponible_bs)}</MontoOperacion>`,
        `    <PorcentajeRetencion>${centavosAPuntoDecimal(f.porcentaje_cent)}</PorcentajeRetencion>`,
        "  </DetalleRetencion>",
      ].join("\n");
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<RelacionRetencionesISLR RifAgente="${escXml(agente)}" Periodo="${escXml(periodo)}">\n${detalles}${detalles ? "\n" : ""}</RelacionRetencionesISLR>\n`;
}

export interface ImpuestoCompraTxt {
  alicuota_cent: number;
  base_bs: number;
  iva_bs: number;
}

export interface EntradaRetencionIvaTxt {
  fecha_documento: string;
  tipo_documento: string;
  proveedor_rif: string;
  factura_numero: string;
  control_numero: string | null;
  total_compra_bs: number;
  base_imponible_bs: number;
  monto_retenido_bs: number;
  documento_afectado: string | null;
  numero_comprobante: string;
  expediente_importacion: string | null;
  impuestos: ImpuestoCompraTxt[];
}

// Providencia SNAT/2025/000054: cuando una factura tiene múltiples alícuotas gravadas (ej. 16% y 8%),
// el TXT de retenciones IVA debe generar 1 línea por alícuota sin duplicar el monto exento y reconciliando al centavo exacto.
export function expandirFilasTxtRetencionIvaPorAlicuota(entradas: EntradaRetencionIvaTxt[]): FilaTxtRetencionIva[] {
  const salida: FilaTxtRetencionIva[] = [];
  for (const e of entradas) {
    const imps = Array.isArray(e.impuestos) ? e.impuestos : [];
    const montoExentoTotal = imps
      .filter((i) => Math.trunc(Number(i.alicuota_cent) || 0) === 0)
      .reduce((acc, i) => acc + Math.trunc(Number(i.base_bs) || 0), 0);

    // Agrupar alícuotas gravadas (>0) por porcentaje
    const porAli = new Map<number, { base_bs: number; iva_bs: number }>();
    for (const i of imps) {
      const ali = Math.trunc(Number(i.alicuota_cent) || 0);
      if (ali <= 0) continue;
      const prev = porAli.get(ali) ?? { base_bs: 0, iva_bs: 0 };
      prev.base_bs += Math.trunc(Number(i.base_bs) || 0);
      prev.iva_bs += Math.trunc(Number(i.iva_bs) || 0);
      porAli.set(ali, prev);
    }
    const gravadas = [...porAli.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([alicuota_cent, v]) => ({ alicuota_cent, ...v }));

    if (gravadas.length <= 1) {
      const unica = gravadas[0];
      salida.push({
        fecha_documento: e.fecha_documento,
        tipo_documento: e.tipo_documento,
        proveedor_rif: e.proveedor_rif,
        factura_numero: e.factura_numero,
        control_numero: e.control_numero,
        total_compra_bs: Math.trunc(Number(e.total_compra_bs) || 0),
        base_imponible_bs: unica ? unica.base_bs : Math.trunc(Number(e.base_imponible_bs) || 0),
        monto_retenido_bs: Math.trunc(Number(e.monto_retenido_bs) || 0),
        documento_afectado: e.documento_afectado,
        numero_comprobante: e.numero_comprobante,
        monto_exento_bs: montoExentoTotal,
        alicuota_cent: unica ? unica.alicuota_cent : 1600,
        expediente_importacion: e.expediente_importacion,
      });
      continue;
    }

    const totalRet = BigInt(Math.trunc(Number(e.monto_retenido_bs) || 0));
    const totalIva = gravadas.reduce((acc, g) => acc + BigInt(Math.max(0, g.iva_bs)), 0n);
    const totalBase = gravadas.reduce((acc, g) => acc + BigInt(Math.max(0, g.base_bs)), 0n);
    let asignado = 0n;

    gravadas.forEach((g, idx) => {
      const esUltima = idx === gravadas.length - 1;
      let retLinea: bigint;
      if (esUltima) {
        retLinea = totalRet - asignado;
      } else if (totalIva > 0n) {
        const peso = BigInt(Math.max(0, g.iva_bs));
        retLinea = (totalRet * peso + totalIva / 2n) / totalIva;
      } else if (totalBase > 0n) {
        const peso = BigInt(Math.max(0, g.base_bs));
        retLinea = (totalRet * peso + totalBase / 2n) / totalBase;
      } else {
        retLinea = 0n;
      }
      asignado += retLinea;
      salida.push({
        fecha_documento: e.fecha_documento,
        tipo_documento: e.tipo_documento,
        proveedor_rif: e.proveedor_rif,
        factura_numero: e.factura_numero,
        control_numero: e.control_numero,
        total_compra_bs: Math.trunc(Number(e.total_compra_bs) || 0),
        base_imponible_bs: g.base_bs,
        monto_retenido_bs: Number(retLinea),
        documento_afectado: e.documento_afectado,
        numero_comprobante: e.numero_comprobante,
        // Colocar monto exento únicamente en la primera línea para evitar duplicarlo en el archivo SENIAT
        monto_exento_bs: idx === 0 ? montoExentoTotal : 0,
        alicuota_cent: g.alicuota_cent,
        expediente_importacion: e.expediente_importacion,
      });
    });
  }
  return salida;
}

// Deduplica base_imponible por factura_id para evitar doble conteo cuando una factura tiene múltiples pagos/comprobantes ISLR.
export function sumarBasesUnicasPorFactura(
  filas: ReadonlyArray<{ factura_id?: number | null; base_imponible_bs?: number | null; base_imponible_usd?: number | null }>
): { base_imponible_bs: number; base_imponible_usd: number } {
  const vistas = new Set<number>();
  let baseBs = 0;
  let baseUsd = 0;
  for (const f of filas) {
    const fid = Number(f.factura_id ?? 0);
    if (fid > 0) {
      if (vistas.has(fid)) continue;
      vistas.add(fid);
    }
    baseBs += Math.trunc(Number(f.base_imponible_bs ?? 0) || 0);
    baseUsd += Math.trunc(Number(f.base_imponible_usd ?? 0) || 0);
  }
  return { base_imponible_bs: baseBs, base_imponible_usd: baseUsd };
}

// ============================================================================
// CONTROL FISCAL MANUAL (APP_SENIAT): FORMATOS CONFIGURABLES, SECUENCIA Y VENTANA 24H (v6.0.14)
// ============================================================================

export const CONTROL_FISCAL_FORMATOS_DEFECTO = ["^\\d{2}-\\d{8}$"] as const;
export const MS_VENTANA_CORRECCION_CONTROL_FISCAL = 86_400_000;

export function parsearFormatosControlFiscal(valor: unknown): string[] {
  let brutos: string[] = [];
  if (Array.isArray(valor)) {
    brutos = valor.map((x) => String(x ?? "").trim());
  } else if (typeof valor === "string") {
    const t = valor.trim();
    if (t.startsWith("[") && t.endsWith("]")) {
      try {
        const parsed = JSON.parse(t);
        if (Array.isArray(parsed)) brutos = parsed.map((x) => String(x ?? "").trim());
      } catch {
        brutos = t.split(/\r?\n/).map((x) => x.trim());
      }
    } else {
      brutos = t.split(/\r?\n/).map((x) => x.trim());
    }
  }
  const vistos = new Set<string>();
  const validos: string[] = [];
  for (const pat of brutos) {
    if (!pat || pat.length > 80 || vistos.has(pat)) continue;
    try {
      new RegExp(pat);
      vistos.add(pat);
      validos.push(pat);
      if (validos.length >= 10) break;
    } catch {
      // Ignorar patrones mal formados guardados manualmente
    }
  }
  return validos.length > 0 ? validos : [...CONTROL_FISCAL_FORMATOS_DEFECTO];
}

export function validarFormatoControlFiscal(
  numero: string,
  formatosRaw?: unknown
): { ok: true; normalizado: string; patrones: string[] } | { ok: false; error: string; patrones: string[] } {
  const normalizado = String(numero ?? "").trim().toUpperCase();
  const patrones = parsearFormatosControlFiscal(formatosRaw);
  if (!normalizado || normalizado.length > 30 || !/^[0-9A-Z-]+$/.test(normalizado)) {
    return {
      ok: false,
      error: `El número de control «${normalizado || "(vacío)"}» tiene caracteres inválidos (ejemplo esperado: 00-00000001).`,
      patrones,
    };
  }
  const coincide = patrones.some((pat) => {
    try {
      return new RegExp(pat).test(normalizado);
    } catch {
      return false;
    }
  });
  if (!coincide) {
    return {
      ok: false,
      error: `El número de control «${normalizado}» no coincide con los formatos autorizados (${patrones.join(" · ")}). Ejemplo: 00-00000001.`,
      patrones,
    };
  }
  return { ok: true, normalizado, patrones };
}

export function evaluarSaltoSecuenciaControlFiscal(
  nuevoControl: string,
  existentes: ReadonlyArray<{ id?: number | null; numero?: number | null; control_fiscal: string | null }>,
  excluirDocumentoId?: number | null
): string[] {
  const norm = String(nuevoControl ?? "").trim().toUpperCase();
  const mNuevo = /^(.*?)(\d+)$/.exec(norm);
  if (!mNuevo) return [];
  const prefNuevo = mNuevo[1];
  const sufijoNuevo = mNuevo[2];
  const valNuevo = Number(sufijoNuevo);
  if (!Number.isSafeInteger(valNuevo)) return [];

  const advertencias: string[] = [];
  let maxMismoPrefijo = -1;
  let maxControlStr = "";
  let distintoPrefijoMatch: string | null = null;

  for (const item of existentes) {
    if (excluirDocumentoId && Number(item.id ?? 0) === Number(excluirDocumentoId)) continue;
    const cf = String(item.control_fiscal ?? "").trim().toUpperCase();
    if (!cf || cf === norm) continue;
    const m = /^(.*?)(\d+)$/.exec(cf);
    if (!m) continue;
    if (m[2] === sufijoNuevo && m[1] !== prefNuevo && !distintoPrefijoMatch) {
      distintoPrefijoMatch = cf;
    }
    if (m[1] === prefNuevo) {
      const n = Number(m[2]);
      if (Number.isSafeInteger(n) && n > maxMismoPrefijo) {
        maxMismoPrefijo = n;
        maxControlStr = cf;
      }
    }
  }

  if (distintoPrefijoMatch) {
    advertencias.push(
      `La terminación numérica «${sufijoNuevo}» ya existe en otro documento con distinto prefijo (${distintoPrefijoMatch}). Verifica que no sea un error de serie.`
    );
  }
  if (maxMismoPrefijo >= 0) {
    if (valNuevo > maxMismoPrefijo + 1) {
      advertencias.push(
        `Posible salto en la secuencia de números de control: el último registrado fue ${maxControlStr} y estás ingresando ${norm}.`
      );
    } else if (valNuevo < maxMismoPrefijo) {
      advertencias.push(
        `El número de control ${norm} es menor al último correlativo registrado (${maxControlStr}).`
      );
    }
  }
  return advertencias;
}

function parsearFechaUtcControlFiscalMs(raw: unknown): number {
  const s = String(raw ?? "").trim();
  if (!s) return Number.NaN;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) {
    return Date.parse(`${s.replace(" ", "T")}Z`);
  }
  return Date.parse(s);
}

export function evaluarVentanaCorreccionControlFiscal(params: {
  medio?: string | null;
  estado?: string | null;
  control_fiscal?: string | null;
  control_fiscal_registrado_en?: string | null;
  entregado_en?: string | null;
  tiene_pago_vigente?: boolean;
  tiene_envio_correo?: boolean;
  rol?: string | null;
  es_super?: boolean;
  ahora_ms?: number;
}): {
  puede_corregir: boolean;
  motivo_bloqueo: string | null;
  expira_en: string | null;
  dentro_ventana: boolean;
  entregado: boolean;
} {
  const entregado = Boolean(params.entregado_en || params.tiene_pago_vigente || params.tiene_envio_correo);
  if (!params.control_fiscal) {
    return {
      puede_corregir: false,
      motivo_bloqueo: "Este documento aún no tiene N.º de control registrado.",
      expira_en: null,
      dentro_ventana: false,
      entregado,
    };
  }
  if (params.medio !== "APP_SENIAT") {
    return {
      puede_corregir: false,
      motivo_bloqueo: "Solo los documentos emitidos en Sistema Digital SENIAT admiten corrección manual del N.º de control.",
      expira_en: null,
      dentro_ventana: false,
      entregado,
    };
  }
  if (params.estado !== "EMITIDO") {
    return {
      puede_corregir: false,
      motivo_bloqueo: "Solo los documentos emitidos y vigentes admiten corrección del N.º de control.",
      expira_en: null,
      dentro_ventana: false,
      entregado,
    };
  }
  if (entregado) {
    return {
      puede_corregir: false,
      motivo_bloqueo: "Este documento ya fue entregado al cliente (PDF enviado o con pago registrado). Por normativa SENIAT debes emitir una Nota de Crédito.",
      expira_en: null,
      dentro_ventana: false,
      entregado: true,
    };
  }
  const regMs = parsearFechaUtcControlFiscalMs(params.control_fiscal_registrado_en);
  if (!Number.isFinite(regMs)) {
    return {
      puede_corregir: false,
      motivo_bloqueo: "Este documento fue registrado sin ventana de edición; para corregir su N.º de control emite una Nota de Crédito.",
      expira_en: null,
      dentro_ventana: false,
      entregado: false,
    };
  }
  const expiraMs = regMs + MS_VENTANA_CORRECCION_CONTROL_FISCAL;
  const expiraIso = new Date(expiraMs).toISOString();
  const ahoraMs = Number.isFinite(params.ahora_ms) ? Number(params.ahora_ms) : Date.now();
  if (ahoraMs > expiraMs) {
    return {
      puede_corregir: false,
      motivo_bloqueo: "Venció la ventana de 24 horas para corregir el N.º de control. Por normativa SENIAT debes emitir una Nota de Crédito.",
      expira_en: expiraIso,
      dentro_ventana: false,
      entregado: false,
    };
  }
  const rol = String(params.rol ?? "").toUpperCase();
  const esAdmin = Boolean(params.es_super) || rol === "ADMIN" || rol === "SUPER_ADMIN";
  if (!esAdmin) {
    return {
      puede_corregir: false,
      motivo_bloqueo: "Solo un Administrador puede corregir el N.º de control dentro de las primeras 24 horas.",
      expira_en: expiraIso,
      dentro_ventana: true,
      entregado: false,
    };
  }
  return {
    puede_corregir: true,
    motivo_bloqueo: null,
    expira_en: expiraIso,
    dentro_ventana: true,
    entregado: false,
  };
}

// ============================================================================
// PLAUSIBILIDAD DE TASA BCV MANUAL (v6.0.15 — aritmética entera BigInt)
// ============================================================================

export const MAX_DESVIACION_TASA_MANUAL_DEFECTO = 15;
const E8_BIG = 100_000_000n;

export function resolverMaxDesviacionTasaManualPct(env?: Record<string, unknown>): number {
  const bruto = env?.MAX_DESVIACION_TASA_MANUAL_PCT ?? env?.BCV_MAX_VARIACION_PCT;
  const n = Number(bruto);
  if (Number.isFinite(n) && n >= 1 && n <= 100) return n;
  return MAX_DESVIACION_TASA_MANUAL_DEFECTO;
}

export function formatearTasaE8(e8: number): string {
  if (!Number.isInteger(e8) || e8 <= 0) return "0";
  const b = BigInt(e8);
  const ent = b / E8_BIG;
  const dec = (b % E8_BIG).toString().padStart(8, "0").replace(/0+$/, "");
  return dec ? `${ent}.${dec}` : String(ent);
}

export type ResultadoPlausibilidadTasaManual = {
  ok: boolean;
  absurda: boolean;
  fuera_de_rango: boolean;
  desviacion_pct: number;
  tolerancia_pct: number;
  referencia_tipo: "OFICIAL_GLOBAL" | "EMPRESA_VIGENTE" | null;
  referencia_e8: number | null;
  nueva_e8: number;
};

export function evaluarPlausibilidadTasaManual(params: {
  nuevaTasaE8: number;
  tasaEmpresaE8?: number | null;
  tasaGlobalE8?: number | null;
  maxDesviacionPct?: number;
}): ResultadoPlausibilidadTasaManual {
  const nuevaE8 = Math.trunc(Number(params.nuevaTasaE8) || 0);
  const toleranciaPct =
    Number.isFinite(params.maxDesviacionPct) && Number(params.maxDesviacionPct) >= 1 && Number(params.maxDesviacionPct) <= 100
      ? Number(params.maxDesviacionPct)
      : MAX_DESVIACION_TASA_MANUAL_DEFECTO;
  if (nuevaE8 <= 0) {
    return {
      ok: false,
      absurda: true,
      fuera_de_rango: true,
      desviacion_pct: 100,
      tolerancia_pct: toleranciaPct,
      referencia_tipo: null,
      referencia_e8: null,
      nueva_e8: nuevaE8,
    };
  }

  const refs: Array<{ tipo: "OFICIAL_GLOBAL" | "EMPRESA_VIGENTE"; e8: number }> = [];
  if (Number.isInteger(params.tasaGlobalE8) && Number(params.tasaGlobalE8) > 0) {
    refs.push({ tipo: "OFICIAL_GLOBAL", e8: Number(params.tasaGlobalE8) });
  }
  if (Number.isInteger(params.tasaEmpresaE8) && Number(params.tasaEmpresaE8) > 0) {
    refs.push({ tipo: "EMPRESA_VIGENTE", e8: Number(params.tasaEmpresaE8) });
  }
  if (!refs.length) {
    return {
      ok: true,
      absurda: false,
      fuera_de_rango: false,
      desviacion_pct: 0,
      tolerancia_pct: toleranciaPct,
      referencia_tipo: null,
      referencia_e8: null,
      nueva_e8: nuevaE8,
    };
  }

  const nuevaB = BigInt(nuevaE8);
  const toleranciaBps = BigInt(Math.round(toleranciaPct * 100));
  let absurda = false;
  let refAbsurda: { tipo: "OFICIAL_GLOBAL" | "EMPRESA_VIGENTE"; e8: number } | null = null;
  let maxDesvBps = -1n;
  let superaTolerancia = false;
  let refMax: { tipo: "OFICIAL_GLOBAL" | "EMPRESA_VIGENTE"; e8: number } | null = null;

  for (const ref of refs) {
    const refB = BigInt(ref.e8);
    if (nuevaB * 10n < refB || nuevaB > refB * 10n) {
      if (!absurda) refAbsurda = ref;
      absurda = true;
    }
    const diff = nuevaB >= refB ? nuevaB - refB : refB - nuevaB;
    const desvBps = (diff * 10000n) / refB;
    if (diff * 10000n > refB * toleranciaBps) superaTolerancia = true;
    if (desvBps > maxDesvBps) {
      maxDesvBps = desvBps;
      refMax = ref;
    }
  }

  const refElegida = refAbsurda ?? refMax;
  const desviacionPct = maxDesvBps >= 0n ? Number(maxDesvBps) / 100 : 0;
  const fueraDeRango = absurda || superaTolerancia;
  return {
    ok: !fueraDeRango,
    absurda,
    fuera_de_rango: fueraDeRango,
    desviacion_pct: desviacionPct,
    tolerancia_pct: toleranciaPct,
    referencia_tipo: refElegida?.tipo ?? null,
    referencia_e8: refElegida?.e8 ?? null,
    nueva_e8: nuevaE8,
  };
}

/**
 * Desglosa un monto TOTAL en centavos con IVA incluido usando aritmética entera BigInt exacta.
 * Garantiza siempre que `base_cent + iva_cent === total_cent` sin errores de punto flotante.
 * Ejemplos al 16% (1600):
 *  - $5,00 (500) -> base 431 ($4,31) + iva 69 ($0,69) = 500
 *  - $10,00 (1000) -> base 862 ($8,62) + iva 138 ($1,38) = 1000
 */
export function desglosarMontoConIvaIncluido(
  totalCent: number,
  alicuotaCent = 1600
): { total_cent: number; base_cent: number; iva_cent: number; alicuota_cent: number } {
  const totalInt = Math.max(0, Math.trunc(Number(totalCent) || 0));
  const aliInt = Math.max(0, Math.trunc(Number(alicuotaCent) || 0));
  if (totalInt === 0 || aliInt === 0) {
    return { total_cent: totalInt, base_cent: totalInt, iva_cent: 0, alicuota_cent: aliInt };
  }
  const total = BigInt(totalInt);
  const denom = 10000n + BigInt(aliInt);
  const base = (total * 10000n + denom / 2n) / denom;
  const iva = total - base;
  return {
    total_cent: totalInt,
    base_cent: Number(base),
    iva_cent: Number(iva),
    alicuota_cent: aliInt,
  };
}

