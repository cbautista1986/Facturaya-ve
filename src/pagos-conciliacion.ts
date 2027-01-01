// Validación pura y cálculo exacto en enteros (BigInt) para conciliación opcional de pagos (Fase 1).
// Soporta normalización de referencias anti-duplicados, saneamiento de datos del pagador y desglose de billetes/vuelto.
import { bsAEur, bsAUsd, eurABs, usdABs } from "../public/dinero.js";

export const METODOS_REF_GLOBAL = new Set(["ZELLE", "BINANCE", "PAYPAL"]);
export const METODOS_REF_BANCARIA = new Set(["PAGO_MOVIL", "TRANSFERENCIA"]);

export const DENOMINACIONES_USD_CENT = [10000, 5000, 2000, 1000, 500, 200, 100] as const;
export const DENOMINACIONES_EUR_CENT = [50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100] as const;
export const DENOMINACIONES_BS_CENT = [50000, 20000, 10000, 5000, 2000, 1000, 500, 100] as const;

export type MonedaEfectivo = "USD" | "EUR" | "BS";

export type BilleteItem = {
  denominacion_cent: number;
  cantidad: number;
  subtotal_cent: number;
};

export type DesgloseEfectivo = {
  moneda: MonedaEfectivo;
  billetes: BilleteItem[];
  recibido_cent: number;
  aplicado_cent: number;
  vuelto_cent: number;
  vuelto_moneda: MonedaEfectivo;
  vuelto_entregado_cent: number;
  vuelto_tasa_e8: number | null;
  vuelto_tasa_eur_e8?: number | null;
};

export type ConciliacionPagoLimpia = {
  banco_emisor: string | null;
  banco_receptor: string | null;
  pagador_nombre: string | null;
  pagador_documento: string | null;
  pagador_contacto: string | null;
  referencia_norm: string | null;
  detalle_efectivo_json: string | null;
};

const limpiarTexto = (v: unknown, max: number): string =>
  String(v ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

export function normalizarReferenciaPago(raw: unknown): string | null {
  const limpio = String(raw ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (!limpio) return null;
  if (limpio.length < 4) return null;
  return limpio.slice(0, 60);
}

export function validarReferenciaOpcional(raw: unknown): { ok: true; norm: string | null; raw: string | null } | { ok: false; error: string } {
  const textoRaw = limpiarTexto(raw, 60);
  if (!textoRaw) return { ok: true, norm: null, raw: null };
  const norm = textoRaw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (norm.length < 4) {
    return { ok: false, error: "La referencia debe tener al menos 4 letras o dígitos (o déjala vacía si no aplica)." };
  }
  if (norm.length > 60) {
    return { ok: false, error: "La referencia no puede superar los 60 caracteres." };
  }
  return { ok: true, norm, raw: textoRaw };
}

export function calcularDesgloseEfectivo(params: {
  moneda: string;
  billetesRaw: unknown;
  montoAplicadoCent: number;
  vueltoMonedaRaw?: unknown;
  tasaE8?: number | null;
  tasaEurE8?: number | null;
}): { ok: true; desglose: DesgloseEfectivo | null } | { ok: false; error: string } {
  const moneda: MonedaEfectivo | null =
    params.moneda === "BS" ? "BS" : params.moneda === "USD" ? "USD" : params.moneda === "EUR" ? "EUR" : null;
  if (!moneda) return { ok: false, error: "Moneda inválida para desglose de efectivo." };
  if (params.billetesRaw === undefined || params.billetesRaw === null) return { ok: true, desglose: null };

  const permitidas = new Set<number>(
    moneda === "USD" ? DENOMINACIONES_USD_CENT : moneda === "EUR" ? DENOMINACIONES_EUR_CENT : DENOMINACIONES_BS_CENT
  );
  const pares: Array<[unknown, unknown]> = [];

  if (Array.isArray(params.billetesRaw)) {
    for (const item of params.billetesRaw) {
      if (item && typeof item === "object") {
        const obj = item as Record<string, unknown>;
        pares.push([obj.denominacion_cent ?? obj.denominacion, obj.cantidad]);
      }
    }
  } else if (typeof params.billetesRaw === "object") {
    for (const [k, v] of Object.entries(params.billetesRaw as Record<string, unknown>)) {
      pares.push([k, v]);
    }
  } else {
    return { ok: false, error: "El formato del desglose de billetes no es válido." };
  }

  const mapa = new Map<number, bigint>();
  for (const [denRaw, cantRaw] of pares) {
    if (cantRaw === "" || cantRaw === null || cantRaw === undefined) continue;
    const cantNum = Number(cantRaw);
    if (!Number.isInteger(cantNum) || cantNum < 0 || cantNum > 9999) {
      return { ok: false, error: "La cantidad de cada billete debe ser un número entero entre 0 y 9.999." };
    }
    if (cantNum === 0) continue;
    const denNum = Number(denRaw);
    if (!Number.isInteger(denNum) || !permitidas.has(denNum)) {
      return { ok: false, error: `Denominación de billete no válida para ${moneda}.` };
    }
    mapa.set(denNum, (mapa.get(denNum) ?? 0n) + BigInt(cantNum));
  }

  if (mapa.size === 0) return { ok: true, desglose: null };

  const billetes: BilleteItem[] = [];
  let recibidoBig = 0n;
  const ordenadas = [...mapa.keys()].sort((a, b) => b - a);
  for (const den of ordenadas) {
    const cant = mapa.get(den)!;
    const sub = BigInt(den) * cant;
    recibidoBig += sub;
    billetes.push({
      denominacion_cent: den,
      cantidad: Number(cant),
      subtotal_cent: Number(sub),
    });
  }

  if (recibidoBig > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { ok: false, error: "El monto contado en billetes es demasiado grande." };
  }
  const recibidoCent = Number(recibidoBig);
  const aplicadoCent = Math.trunc(params.montoAplicadoCent);
  if (!Number.isInteger(aplicadoCent) || aplicadoCent <= 0) {
    return { ok: false, error: "El monto a aplicar debe ser mayor que cero." };
  }
  if (recibidoCent < aplicadoCent) {
    const sym = moneda === "BS" ? "Bs." : moneda === "EUR" ? "€" : "$";
    const fmt = (c: number) => `${sym} ${(c / 100).toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    return {
      ok: false,
      error: `El efectivo contado en billetes (${fmt(recibidoCent)}) es menor al monto a aplicar (${fmt(aplicadoCent)}).`,
    };
  }

  const vueltoCent = recibidoCent - aplicadoCent;
  const vmStr = String(params.vueltoMonedaRaw ?? "").trim().toUpperCase();
  const vueltoMoneda: MonedaEfectivo = vmStr === "BS" || vmStr === "USD" || vmStr === "EUR" ? vmStr : moneda;
  let vueltoEntregadoCent = vueltoCent;
  let vueltoTasaE8: number | null = null;
  let vueltoTasaEurE8: number | null = null;

  if (vueltoCent > 0 && vueltoMoneda !== moneda) {
    const tasaUsd = params.tasaE8 && Number.isInteger(params.tasaE8) && params.tasaE8 > 0 ? params.tasaE8 : null;
    const tasaEur = params.tasaEurE8 && Number.isInteger(params.tasaEurE8) && params.tasaEurE8 > 0 ? params.tasaEurE8 : null;
    if (moneda === "USD" && vueltoMoneda === "BS") {
      if (!tasaUsd) return { ok: false, error: "Indica una tasa BCV USD válida para calcular el vuelto en bolívares." };
      vueltoTasaE8 = tasaUsd;
      vueltoEntregadoCent = usdABs(vueltoCent, tasaUsd);
    } else if (moneda === "BS" && vueltoMoneda === "USD") {
      if (!tasaUsd) return { ok: false, error: "Indica una tasa BCV USD válida para calcular el vuelto en dólares." };
      vueltoTasaE8 = tasaUsd;
      vueltoEntregadoCent = bsAUsd(vueltoCent, tasaUsd);
    } else if (moneda === "EUR" && vueltoMoneda === "BS") {
      if (!tasaEur) return { ok: false, error: "Indica una tasa BCV EUR válida para calcular el vuelto en bolívares." };
      vueltoTasaEurE8 = tasaEur;
      vueltoEntregadoCent = eurABs(vueltoCent, tasaEur);
    } else if (moneda === "BS" && vueltoMoneda === "EUR") {
      if (!tasaEur) return { ok: false, error: "Indica una tasa BCV EUR válida para calcular el vuelto en euros." };
      vueltoTasaEurE8 = tasaEur;
      vueltoEntregadoCent = bsAEur(vueltoCent, tasaEur);
    } else if (moneda === "EUR" && vueltoMoneda === "USD") {
      if (!tasaEur || !tasaUsd) return { ok: false, error: "Indica las tasas BCV EUR y USD válidas para calcular el vuelto en dólares." };
      vueltoTasaE8 = tasaUsd;
      vueltoTasaEurE8 = tasaEur;
      vueltoEntregadoCent = bsAUsd(eurABs(vueltoCent, tasaEur), tasaUsd);
    } else if (moneda === "USD" && vueltoMoneda === "EUR") {
      if (!tasaEur || !tasaUsd) return { ok: false, error: "Indica las tasas BCV USD y EUR válidas para calcular el vuelto en euros." };
      vueltoTasaE8 = tasaUsd;
      vueltoTasaEurE8 = tasaEur;
      vueltoEntregadoCent = bsAEur(usdABs(vueltoCent, tasaUsd), tasaEur);
    }
  }

  return {
    ok: true,
    desglose: {
      moneda,
      billetes,
      recibido_cent: recibidoCent,
      aplicado_cent: aplicadoCent,
      vuelto_cent: vueltoCent,
      vuelto_moneda: vueltoMoneda,
      vuelto_entregado_cent: vueltoEntregadoCent,
      vuelto_tasa_e8: vueltoTasaE8,
      ...(vueltoTasaEurE8 !== null ? { vuelto_tasa_eur_e8: vueltoTasaEurE8 } : {}),
    },
  };
}

export function limpiarConciliacionPago(params: {
  metodo: string;
  moneda: string;
  esRetencion: boolean;
  body: Record<string, unknown>;
  montoAplicadoCent: number;
  tasaE8?: number | null;
  tasaEurE8?: number | null;
}): { ok: true; datos: ConciliacionPagoLimpia; referenciaVisible: string | null } | { ok: false; error: string } {
  const vacio: ConciliacionPagoLimpia = {
    banco_emisor: null,
    banco_receptor: null,
    pagador_nombre: null,
    pagador_documento: null,
    pagador_contacto: null,
    referencia_norm: null,
    detalle_efectivo_json: null,
  };
  if (params.esRetencion) {
    return { ok: true, datos: vacio, referenciaVisible: null };
  }

  const b = params.body;
  const valRef = validarReferenciaOpcional(b.referencia);
  if (!valRef.ok) return valRef;

  const bancoEmisor = limpiarTexto(b.banco_emisor, 80) || null;
  const bancoReceptor = limpiarTexto(b.banco_receptor, 80) || null;
  const pagadorNombre = limpiarTexto(b.pagador_nombre, 100) || null;
  let pagadorDocumento = limpiarTexto(b.pagador_documento, 24).toUpperCase() || null;
  if (pagadorDocumento && !/^(?:[VEJGPC]-?)?\d{5,11}(?:-?\d)?$/.test(pagadorDocumento.replace(/\s+/g, ""))) {
    return { ok: false, error: "La cédula o RIF del pagador no tiene un formato válido (ejemplo: V-12345678)." };
  }
  if (pagadorDocumento) pagadorDocumento = pagadorDocumento.replace(/\s+/g, "");

  let pagadorContacto = limpiarTexto(b.pagador_contacto, 120) || null;
  if (pagadorContacto && params.metodo === "PAGO_MOVIL") {
    const dig = pagadorContacto.replace(/\D/g, "");
    if (dig.length < 10 || dig.length > 13) {
      return { ok: false, error: "El teléfono del Pago Móvil debe tener entre 10 y 13 dígitos (ejemplo: 0414-1234567)." };
    }
    pagadorContacto = dig.startsWith("58") && dig.length >= 12 ? `0${dig.slice(2)}` : dig;
  }

  let detalleEfectivoJson: string | null = null;
  if (params.metodo === "EFECTIVO" && b.billetes !== undefined && b.billetes !== null) {
    const calc = calcularDesgloseEfectivo({
      moneda: params.moneda,
      billetesRaw: b.billetes,
      montoAplicadoCent: params.montoAplicadoCent,
      vueltoMonedaRaw: b.vuelto_moneda,
      tasaE8: params.tasaE8,
      tasaEurE8: params.tasaEurE8,
    });
    if (!calc.ok) return calc;
    if (calc.desglose) detalleEfectivoJson = JSON.stringify(calc.desglose);
  }

  return {
    ok: true,
    referenciaVisible: valRef.raw,
    datos: {
      banco_emisor: METODOS_REF_BANCARIA.has(params.metodo) || params.metodo === "OTRO" ? bancoEmisor : null,
      banco_receptor: METODOS_REF_BANCARIA.has(params.metodo) ? bancoReceptor : null,
      pagador_nombre: pagadorNombre,
      pagador_documento: pagadorDocumento,
      pagador_contacto: pagadorContacto,
      referencia_norm:
        METODOS_REF_BANCARIA.has(params.metodo) || METODOS_REF_GLOBAL.has(params.metodo)
          ? valRef.norm
          : null,
      detalle_efectivo_json: detalleEfectivoJson,
    },
  };
}
