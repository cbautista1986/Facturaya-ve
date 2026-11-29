// Reglas fiscales puras SENIAT (LIVA Arts. 36, 50 y 58 · Providencias SNAT/2011/0071, SNAT/2022/000013, SNAT/2024/000102 y SNAT/2025/000054).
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

// 4.3 Catálogo referencial Decreto N.º 1.808 (ISLR Venezuela) para Agente de Retención en compras
export interface ConceptoIslr1808 {
  codigo: string;
  concepto: string;
  porcentaje_pn: number; // % Persona Natural residente (ej. 3)
  porcentaje_pj: number; // % Persona Jurídica domiciliada (ej. 5)
  sustraendo_pn: boolean;
}

export const CATALOGO_ISLR_1808: readonly ConceptoIslr1808[] = [
  { codigo: "001", concepto: "Honorarios profesionales no mercantiles", porcentaje_pn: 3, porcentaje_pj: 5, sustraendo_pn: true },
  { codigo: "015", concepto: "Comisiones mercantiles (distintas a remuneraciones accesorias)", porcentaje_pn: 3, porcentaje_pj: 5, sustraendo_pn: true },
  { codigo: "053", concepto: "Ejecución de obras y prestación de servicios (contratistas/subcontratistas)", porcentaje_pn: 1, porcentaje_pj: 2, sustraendo_pn: true },
  { codigo: "056", concepto: "Arrendamiento de bienes inmuebles", porcentaje_pn: 3, porcentaje_pj: 5, sustraendo_pn: true },
  { codigo: "058", concepto: "Arrendamiento de bienes muebles", porcentaje_pn: 3, porcentaje_pj: 5, sustraendo_pn: true },
  { codigo: "064", concepto: "Fletes nacionales (transporte de carga)", porcentaje_pn: 1, porcentaje_pj: 3, sustraendo_pn: true },
  { codigo: "071", concepto: "Publicidad y propaganda", porcentaje_pn: 3, porcentaje_pj: 5, sustraendo_pn: true },
  { codigo: "078", concepto: "Primas de seguros y reaseguros", porcentaje_pn: 3, porcentaje_pj: 5, sustraendo_pn: false },
];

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
      const cod = String(f.concepto_codigo ?? "001").trim() || "001";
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
