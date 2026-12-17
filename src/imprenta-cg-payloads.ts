// Módulo oficial de integración con CG La Imprenta Digital (API Gateway CG v14 · Providencia SENIAT/INTI/012)
// y gestión de planes/contadores de consumo ida y vuelta para Imprenta Digital Autorizada.
// Reglas inquebrantables:
// - Toda conversión monetaria USD -> Bs. pasa por `usdABs` (centavos enteros, jamás punto flotante).
// - Las credenciales (contraseña API y token JWT cacheado) se guardan cifradas con AES-256-GCM y jamás salen en respuestas ni respaldos.
// - Protección SSRF estricta en URLs de Imprenta y validación https:// en enlaces PDF devueltos.

import { usdABs } from "../public/dinero.js";
import { etiquetaExencionImprenta, notaExencionImprenta } from "./reglas-fiscales";

export const HOST_CG_CALIDAD = "https://calidad.cgimprenta.digital/";
export const PROVEEDOR_CG = "CG_IMPRENTA" as const;
export const PROVEEDOR_TFHKA = "THE_FACTORY_HKA" as const;
export const PROVEEDOR_GENERICO = "GENERICO" as const;
export type TipoProveedorImprenta = typeof PROVEEDOR_CG | typeof PROVEEDOR_TFHKA | typeof PROVEEDOR_GENERICO;

export const CG_IMPRENTA_RAZON_SOCIAL = "CG LA IMPRENTA DIGITAL, C.A. · RIF J-504526711";
export const CG_IMPRENTA_AUTORIZACION = "Imprenta Digital Autorizada por el SENIAT · Providencia SNAT/INTI/012";

export const PLANES_CG_PREDEFINIDOS = [
  { codigo: "EMPRENDE_1", nombre: "Emprende I (100 números)", cantidad: 100 },
  { codigo: "EMPRENDE_2", nombre: "Emprende II (500 números)", cantidad: 500 },
  { codigo: "EMPRENDE_3", nombre: "Emprende III (1.000 números)", cantidad: 1000 },
  { codigo: "VOLUMEN_1", nombre: "Volumen I (5.000 números)", cantidad: 5000 },
  { codigo: "VOLUMEN_2", nombre: "Volumen II (15.000 números)", cantidad: 15000 },
] as const;

export type ConfigImprentaCompleta = {
  proveedor_tipo: TipoProveedorImprenta;
  proveedor: string;
  url: string;
  usuario: string;
  ambiente: "PRUEBAS" | "PRODUCCION";
  serie: string;
  sucursal: string;
  reservar_previo: boolean;
  clave_configurada: boolean;
  clave_final: string;
  plan_nombre: string;
  plan_cupo_total: number;
  plan_fecha_pago: string;
  plan_fecha_vence: string;
  plan_consumo_previo: number;
  plan_nota: string;
  ultima_conciliacion: {
    en: string;
    total_cg: number;
    total_local: number;
    diferencia: number;
    recuperados: number;
  } | null;
  ultima_numeracion?: {
    en: string;
    fuente: string;
    disponibles: number | null;
    utilizados: number | null;
    total_asignados: number | null;
    rangos: number;
  } | null;
};

export type ConfigImprentaConSecreto = ConfigImprentaCompleta & {
  clave_clara: string;
};

export type PayloadImprentaDocumento = {
  documento_id: number;
  tipo_documento: "FACTURA" | "NOTA_CREDITO" | "NOTA_DEBITO";
  modo?: string;
  numero: number;
  control_interno: number;
  fecha_emision: string;
  cliente_rif: string;
  cliente_nombre: string;
  cliente_email?: string | null;
  cliente_direccion?: string | null;
  cliente_telefono?: string | null;
  nota?: string | null;
  motivo_nc?: string | null;
  es_nc_total?: boolean;
  subtotal_bs: number;
  iva_bs: number;
  igtf_base_bs?: number;
  igtf_bs: number;
  total_bs: number;
  subtotal_usd: number;
  iva_usd: number;
  igtf_base_usd?: number;
  igtf_usd: number;
  total_usd: number;
  tasa_e8: number;
  factura_afectada_numero?: number | null;
  factura_afectada_fecha?: string | null;
  factura_afectada_monto_bs?: number | null;
  condicion?: string | null;
  vendedor_nombre?: string | null;
  moneda_base?: "VES" | "USD";
  descuento_global_bs?: number;
  descuento_global_usd?: number;
  descuento_global_desc?: string | null;
  emisor?: { rif: string; nombre_razon_social: string; direccion_fiscal?: string; email?: string | null };
  renglones?: {
    orden?: number;
    catalogo_id?: number | null;
    tipo?: string;
    descripcion?: string;
    cantidad_milli?: number;
    precio_usd?: number;
    alicuota_cent?: number;
    tipo_exencion?: string | null;
    monto_usd?: number;
    monto_bs?: number;
    descuento_bs?: number;
    descuento_usd?: number;
    es_percibido?: boolean;
  }[];
  guia_relacionada_numero?: number | string | null;
  guia_relacionada_serie?: string | null;
  impuestos?: Record<string, unknown>[];
};

export type ResultadoEnvioImprenta = {
  ok: boolean;
  control_fiscal: string | null;
  pdf_url?: string | null;
  proveedor?: string;
  proveedor_tipo?: TipoProveedorImprenta;
  fecha_asignacion?: string | null;
  hora_asignacion?: string | null;
  imprenta_razon_social?: string | null;
  imprenta_autorizacion?: string | null;
  error?: string;
  idempotency_key?: string;
  sin_cupo?: boolean;
  sin_suscripcion?: boolean;
};

export type ResumenPlanImprenta = {
  plan_nombre: string;
  plan_cupo_total: number;
  plan_consumo_previo: number;
  plan_fecha_pago: string;
  plan_fecha_vence: string;
  enviadas_ok: number;
  facturas_ok: number;
  nc_ok: number;
  nd_ok: number;
  anuladas_ok: number;
  pendientes: number;
  errores: number;
  total_intentos_envio: number;
  consumidas_total: number;
  disponibles: number | null;
  porcentaje_uso: number;
  dias_restantes_plan: number | null;
  nivel_alerta: "OK" | "AVISO" | "CRITICO" | "AGOTADO" | "VENCIDO" | "SIN_PLAN";
  mensaje_alerta: string;
};

export function ambitoFiscalImprenta(cfg: {
  proveedor_tipo?: string | null;
  ambiente?: string | null;
  serie?: string | null;
}): string {
  const prov =
    String(cfg.proveedor_tipo || PROVEEDOR_GENERICO)
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, "")
      .slice(0, 24) || PROVEEDOR_GENERICO;
  const amb = String(cfg.ambiente || "PRUEBAS").trim().toUpperCase() === "PRODUCCION" ? "PROD" : "PRUEBAS";
  const ser = String(cfg.serie || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "")
    .slice(0, 10);
  return ser ? `${prov}:${amb}:${ser}` : `${prov}:${amb}`;
}

// ---------------------------------------------------------------- Validación SSRF y saneamiento de URLs

function esHostPrivadoOLocal(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!h) return true;
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h === "::1" || h === "0:0:0:0:0:0:0:1" || h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd")) return true;
  // Bloquear direcciones IPv4 literales (incluye loopback, RFC1918 y metadata cloud 169.254.169.254)
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true;
  // Bloquear IPv6 literales
  if (h.includes(":")) return true;
  return false;
}

export function validarUrlImprentaSegura(urlRaw: string): { ok: true; url: string } | { ok: false; error: string } {
  const raw = String(urlRaw ?? "").trim();
  if (!raw) return { ok: false, error: "Escribe la dirección HTTPS de la API de tu Imprenta Digital." };
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, error: "La dirección de la API no es una URL válida (debe empezar por https://)." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "La dirección de la API debe usar protocolo seguro https://." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "No incluyas usuario ni contraseña dentro de la URL." };
  }
  if (esHostPrivadoOLocal(parsed.hostname)) {
    return { ok: false, error: "Por seguridad, la URL de la Imprenta Digital debe apuntar a un dominio público HTTPS (no IP ni direcciones locales)." };
  }
  if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(parsed.hostname) || !parsed.hostname.includes(".")) {
    return { ok: false, error: "El dominio de la Imprenta Digital no es válido." };
  }
  return { ok: true, url: parsed.toString() };
}

export function normalizarHostCg(urlRaw: string): string {
  const parsed = new URL(urlRaw.trim());
  // Si el usuario pegó una ruta interna (/api/Invoice/..., /api/..., /auth/login, /doc/...), recortamos al host/base raíz
  let path = parsed.pathname
    .replace(/\/api\/invoice\/.*$/i, "/")
    .replace(/\/api\/?$/i, "/")
    .replace(/\/auth\/login\/?$/i, "/")
    .replace(/\/doc\/.*$/i, "/");
  if (!path.endsWith("/")) path += "/";
  return `${parsed.origin}${path}`;
}

export function validarUrlPdfSegura(urlRaw: unknown): string | null {
  const s = String(urlRaw ?? "").trim();
  if (!s || s.length > 500) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== "https:") return null;
    if (esHostPrivadoOLocal(u.hostname)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- Formateadores puros (100% aritmética entera)

export function formatearFechaDdMmYyyy(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(isoDate ?? "").trim());
  if (!m) return "01-01-2026";
  return `${m[3]}-${m[2]}-${m[1]}`;
}

export function formatearTasaCg(tasaE8: number): string {
  const n = Math.max(0, Math.round(Number(tasaE8) || 0));
  // tasa_e8 tiene 8 decimales; CG acepta hasta 8 decimales, mostramos 4 decimales exactos redondeados (estándar BCV)
  const e4 = Math.floor((n + 5000) / 10000);
  const ent = Math.floor(e4 / 10000);
  const dec = String(e4 % 10000).padStart(4, "0");
  return `${ent}.${dec}`;
}

export function formatearCentavosCg(centavos: number): string {
  const n = Math.max(0, Math.round(Number(centavos) || 0));
  const ent = Math.floor(n / 100);
  const dec = String(n % 100).padStart(2, "0");
  return `${ent}.${dec}`;
}

export function formatearCantidadMilliCg(cantidadMilli: number): string {
  const m = Math.max(1, Math.round(Number(cantidadMilli) || 1000));
  if (m % 1000 === 0) return String(m / 1000);
  const ent = Math.floor(m / 1000);
  const dec = String(m % 1000).padStart(3, "0").replace(/0+$/, "");
  return `${ent}.${dec}`;
}

export type TipoImpuestoCg = "G" | "R" | "A" | "E" | "N";

export function esCgPayloadV2(env?: Record<string, unknown> | null): boolean {
  const val = String(env?.CG_PAYLOAD_V2 ?? "").trim().toLowerCase();
  return val !== "0" && val !== "false" && val !== "no";
}

export function alicuotaATipoImpuestoCg(alicuotaCent: number, tipoExencion?: string | null, v2 = false): TipoImpuestoCg {
  const a = Math.round(Number(alicuotaCent) || 0);
  if (a === 1600) return "G";
  if (a === 800) return "R";
  if (a === 3100) return "A";
  if (a > 0) return "G";
  if (v2) {
    const ex = String(tipoExencion ?? "").trim().toUpperCase();
    if (ex === "NO_SUJETA" || ex === "N") return "N";
  }
  return "E";
}

export function codigoProductoCg(
  catalogoId: number | null | undefined,
  orden: number | undefined,
  tipoImpuesto?: TipoImpuestoCg
): string {
  const id = Number(catalogoId);
  const sufijo = tipoImpuesto && /^[GRAEN]$/.test(tipoImpuesto) ? `-${tipoImpuesto}` : "";
  const maxBase = 13 - sufijo.length;
  if (Number.isInteger(id) && id > 0) {
    return `${`PROD-${id}`.slice(0, maxBase)}${sufijo}`;
  }
  const ord = Number(orden);
  const idx = Number.isInteger(ord) && ord > 0 ? ord : 1;
  return `${`ITEM-${idx}`.slice(0, maxBase)}${sufijo}`;
}

export function validarDocumentoIdentidadCg(
  rif: string
): { ok: true; documento: string } | { ok: false; error: string } {
  const bruto = String(rif ?? "").trim().toUpperCase();
  if (!bruto) {
    return {
      ok: false,
      error: "RIF del cliente inválido o vacío. Indica una cédula o RIF válido (ej. V-12345678 o J-12345678-9).",
    };
  }
  // Acepta letra inicial opcional [A-Z] (validada contra VEJPGC) + separadores opcionales + solo dígitos (opcional un único guion verificador final).
  const m = /^(?:([A-Z])[\s-]*)?(\d+(?:-\d+)?)$/.exec(bruto);
  if (!m) {
    return {
      ok: false,
      error: `RIF del cliente inválido ("${bruto.slice(0, 30)}"). Debe iniciar por V, E, P, J, G o C seguido solo de dígitos.`,
    };
  }
  const letra = m[1] || "V";
  if (!/^[VEJPGC]$/.test(letra)) {
    return {
      ok: false,
      error: `RIF del cliente inválido ("${bruto.slice(0, 30)}"). La letra inicial debe ser V, E, P, J, G o C.`,
    };
  }
  const digRaw = m[2].replace(/\D/g, "");
  if (digRaw.length < 4 || digRaw.length > 12 || /^0+$/.test(digRaw)) {
    return {
      ok: false,
      error: `RIF del cliente inválido ("${bruto.slice(0, 30)}"). Debe contener entre 4 y 12 dígitos no nulos.`,
    };
  }
  const digs = digRaw.length < 6 ? digRaw.padStart(6, "0") : digRaw.slice(0, 10);
  return { ok: true, documento: `${letra}${digs}` };
}

export function limpiarDocumentoIdentidadCg(rif: string): string {
  const res = validarDocumentoIdentidadCg(rif);
  if (!res.ok) throw new Error(res.error);
  return res.documento;
}

export function numeroDocumentoCg(numero: number): string {
  const n = Math.max(1, Math.trunc(Number(numero) || 1));
  return String(n).padStart(6, "0");
}

function limpiarTextoCg(v: unknown, max: number, defecto = ""): string {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  return (s || defecto).slice(0, max);
}

export function limpiarSucursalCg(v: unknown): string {
  return String(v ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/[<>]/g, "")
    .replace(/[\x00-\x1F\x7F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase()
    .slice(0, 300);
}

function desambiguarCodigoProductoCg(
  codigoBase: string,
  descripcion: string,
  tipoImpuesto: TipoImpuestoCg,
  vistos: Set<string>,
  v2 = false
): string {
  const baseLimpia = String(codigoBase ?? "").replace(/\s+/g, "").slice(0, 13) || "ITEM-1";
  if (!v2) return baseLimpia;
  const descClave = String(descripcion ?? "").trim().toUpperCase();
  const claveInicial = `${baseLimpia}::${descClave}`;
  if (!vistos.has(claveInicial)) {
    vistos.add(claveInicial);
    return baseLimpia;
  }
  const sufijoEsperado = `-${tipoImpuesto}`;
  const sufijo = baseLimpia.endsWith(sufijoEsperado) ? sufijoEsperado : "";
  const prefijo = sufijo ? baseLimpia.slice(0, baseLimpia.length - sufijo.length) : baseLimpia;
  for (let n = 2; n <= 999; n++) {
    const etiqueta = `D${n}`;
    const maxPref = Math.max(1, 13 - sufijo.length - etiqueta.length);
    const candidato = `${prefijo.slice(0, maxPref)}${etiqueta}${sufijo}`.slice(0, 13);
    const claveCand = `${candidato}::${descClave}`;
    if (!vistos.has(claveCand)) {
      vistos.add(claveCand);
      return candidato;
    }
  }
  return baseLimpia;
}

function calcularTotalSinIgtfCgCent(
  items: { precioBsCent: number; cantMilli: number; alicCent: number }[],
  fallbackSubtotalBs: number,
  fallbackIvaBs: number
): number {
  if (!items.length) return Math.max(0, Math.round(fallbackSubtotalBs) + Math.round(fallbackIvaBs));
  const basesPorAlic = new Map<number, number>();
  let sumBases = 0;
  for (const it of items) {
    const base = Math.floor((it.precioBsCent * it.cantMilli + 500) / 1000);
    sumBases += base;
    basesPorAlic.set(it.alicCent, (basesPorAlic.get(it.alicCent) ?? 0) + base);
  }
  let sumIva = 0;
  for (const [alic, base] of basesPorAlic.entries()) {
    if (alic > 0 && base > 0) {
      sumIva += Math.floor((base * alic + 5000) / 10000);
    }
  }
  return Math.max(0, sumBases + sumIva);
}

function construirFormasPagoIgtfCg(
  payload: PayloadImprentaDocumento,
  totalSinIgtfBsCent: number
): { order_payment_method: string; monto: string }[] | null {
  const igtfBs = Math.max(0, Math.round(Number(payload.igtf_bs ?? 0) || 0));
  const igtfUsd = Math.max(0, Math.round(Number(payload.igtf_usd ?? 0) || 0));
  if (igtfBs <= 0 && igtfUsd <= 0) return null;
  const totalSinIgtf = Math.max(1, totalSinIgtfBsCent);
  const baseDivisaRaw = Math.max(0, Math.round(Number(payload.igtf_base_bs ?? 0) || 0));
  if (baseDivisaRaw > 0 && baseDivisaRaw < totalSinIgtf) {
    const remanenteBs = totalSinIgtf - baseDivisaRaw;
    return [
      { order_payment_method: "divisa", monto: formatearCentavosCg(baseDivisaRaw) },
      { order_payment_method: "efectivo", monto: formatearCentavosCg(remanenteBs) },
    ];
  }
  return [{ order_payment_method: "divisa", monto: formatearCentavosCg(totalSinIgtf) }];
}

export function normalizarCorreoCg(correoCliente: unknown, correoEmisor?: unknown): string {
  const rx = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
  const cli = String(correoCliente ?? "").trim().toLowerCase();
  if (cli && cli.length <= 120 && rx.test(cli)) return cli;
  const emi = String(correoEmisor ?? "").trim().toLowerCase();
  if (emi && emi.length <= 120 && rx.test(emi)) return emi;
  return "sin-correo@facturayave.com";
}

export function normalizarTelefonoCg(telRaw: unknown): string {
  const limpio = String(telRaw ?? "").trim().replace(/[^0-9+]/g, "");
  const digitos = limpio.replace(/\D/g, "");
  if (digitos.length >= 7) return limpio.slice(0, 20);
  return "00000000000";
}

// ---------------------------------------------------------------- Constructores de payloads exactos (API Gateway CG v14)

export function construirPayloadFacturaCg(
  payload: PayloadImprentaDocumento,
  serie = "A",
  opts?: { incluirDescripcion?: boolean; sucursal?: string | null; v2?: boolean }
): Record<string, unknown> {
  const v2 = Boolean(opts?.v2);
  const numStr = numeroDocumentoCg(payload.numero);
  const serieLimpia = limpiarTextoCg(serie, 5, "A").toUpperCase();
  const rengs = payload.renglones ?? [];
  const tasaSegura = Math.max(0, Math.round(Number(payload.tasa_e8) || 0));
  const vistos = new Set<string>();
  const itemsParaTotal: { precioBsCent: number; cantMilli: number; alicCent: number }[] = [];

  const productos = rengs.map((r, i) => {
    const precioUsdSeguro = Math.max(0, Math.round(Number(r.precio_usd ?? 0) || 0));
    const precioBsCent = tasaSegura > 0 ? Math.max(1, usdABs(precioUsdSeguro, tasaSegura)) : Math.max(1, precioUsdSeguro);
    const alicCent = Number(r.alicuota_cent ?? 0);
    const cantMilli = Math.max(1, Math.round(Number(r.cantidad_milli ?? 1000) || 1000));
    const descBase = limpiarTextoCg(r.descripcion, 120, `Renglón ${i + 1}`);
    const desc = etiquetaExencionImprenta(descBase, alicCent, r.tipo_exencion, 120);
    const tipoImp = alicuotaATipoImpuestoCg(alicCent, r.tipo_exencion, v2);
    const codBase = codigoProductoCg(r.catalogo_id, r.orden ?? i + 1, tipoImp);
    const codigoUnico = desambiguarCodigoProductoCg(codBase, desc, tipoImp, vistos, v2);
    itemsParaTotal.push({
      precioBsCent,
      cantMilli,
      alicCent: tipoImp === "E" || tipoImp === "N" ? 0 : Math.max(0, Math.round(alicCent)),
    });
    return {
      codigoProducto: codigoUnico,
      nombreProducto: etiquetaExencionImprenta(descBase, alicCent, r.tipo_exencion, 60),
      descripcionProducto: desc,
      product_note: notaExencionImprenta(alicCent, r.tipo_exencion),
      tipoImpuesto: tipoImp,
      cantidadAdquirida: formatearCantidadMilliCg(cantMilli),
      precioProducto: formatearCentavosCg(precioBsCent),
      discount: 0,
    };
  });

  const totalSinIgtfCg = v2
    ? calcularTotalSinIgtfCgCent(itemsParaTotal, Number(payload.subtotal_bs || 0), Number(payload.iva_bs || 0))
    : 0;
  const formasPagoIgtf = v2 ? construirFormasPagoIgtfCg(payload, totalSinIgtfCg) : null;
  const sucursalLimpia = v2 ? limpiarSucursalCg(opts?.sucursal) : "";

  // Según doc oficial CG v14, `descripcionFactura` es opcional y falla con HTTP 400 si el comercio tiene Coletilla / Mensaje Fijo activo.
  // Solo la incluimos si el usuario escribió una nota explícita (y nunca si se reintenta por conflicto de Coletilla).
  const notaLimpia = opts?.incluirDescripcion === false ? "" : limpiarTextoCg(payload.nota, 200);
  const facturaObj: Record<string, unknown> = {
    numeroFactura: numStr,
    ...(notaLimpia ? { descripcionFactura: notaLimpia } : {}),
    ...(sucursalLimpia ? { sucursal: sucursalLimpia } : {}),
    documentoIdentidadCliente: limpiarDocumentoIdentidadCg(payload.cliente_rif),
    nombreRazonSocialCliente: limpiarTextoCg(payload.cliente_nombre, 120, "Cliente"),
    correoCliente: normalizarCorreoCg(payload.cliente_email),
    direccionCliente: limpiarTextoCg(payload.cliente_direccion, 200, "Venezuela"),
    telefonoCliente: normalizarTelefonoCg(payload.cliente_telefono),
    tasa_del_dia: formatearTasaCg(payload.tasa_e8),
    fecha_tasa: formatearFechaDdMmYyyy(payload.fecha_emision),
    ...(v2 ? { mostrar_formas_de_pago: formasPagoIgtf ? 1 : 0 } : {}),
    productos,
    ...(v2 && formasPagoIgtf ? { order_payment_methods: formasPagoIgtf } : {}),
  };

  return {
    numeroSerie: serieLimpia,
    cantidadFactura: 1,
    facturas: [facturaObj],
  };
}

export function construirPayloadNcTotalCg(payload: PayloadImprentaDocumento): Record<string, unknown> {
  return {
    numeroFactura: numeroDocumentoCg(Number(payload.factura_afectada_numero ?? 0)),
    numeroNotaCredito: numeroDocumentoCg(payload.numero),
    // CG v14 impone estrictamente un máximo de 50 caracteres en `descripcion` para NC/ND
    descripcion: limpiarTextoCg(payload.motivo_nc || payload.nota, 50, "Devolución total de factura"),
  };
}

export function construirPayloadNcParcialCg(
  payload: PayloadImprentaDocumento,
  opts?: { v2?: boolean }
): Record<string, unknown> {
  const v2 = Boolean(opts?.v2);
  const rengs = payload.renglones ?? [];
  const vistos = new Set<string>();
  return {
    numeroFactura: numeroDocumentoCg(Number(payload.factura_afectada_numero ?? 0)),
    numeroNotaCredito: numeroDocumentoCg(payload.numero),
    descripcion: limpiarTextoCg(payload.motivo_nc || payload.nota, 50, "Devolución parcial de mercancía"),
    productos: rengs.map((r, i) => {
      const tipoImp =
        r.alicuota_cent !== undefined
          ? alicuotaATipoImpuestoCg(Number(r.alicuota_cent), r.tipo_exencion, v2)
          : undefined;
      const desc = limpiarTextoCg(r.descripcion, 120, `Renglón ${i + 1}`);
      const codBase = codigoProductoCg(r.catalogo_id, r.orden ?? i + 1, tipoImp);
      return {
        codigo: desambiguarCodigoProductoCg(codBase, desc, tipoImp ?? "G", vistos, v2),
        descripcion: desc,
        cantidad: formatearCantidadMilliCg(Number(r.cantidad_milli ?? 1000)),
      };
    }),
  };
}

export function construirPayloadNdCg(
  payload: PayloadImprentaDocumento,
  opts?: { v2?: boolean }
): Record<string, unknown> {
  const v2 = Boolean(opts?.v2);
  const rengs = payload.renglones ?? [];
  const tasaSeguraNd = Math.max(0, Math.round(Number(payload.tasa_e8) || 0));
  const vistos = new Set<string>();
  const itemsParaTotal: { precioBsCent: number; cantMilli: number; alicCent: number }[] = [];

  const productosNuevos = rengs.map((r, i) => {
    const precioUsdSeguro = Math.max(0, Math.round(Number(r.precio_usd ?? 0) || 0));
    const precioBsCent = tasaSeguraNd > 0 ? Math.max(1, usdABs(precioUsdSeguro, tasaSeguraNd)) : Math.max(1, precioUsdSeguro);
    const alicCent = Number(r.alicuota_cent ?? 0);
    const cantMilli = Math.max(1, Math.round(Number(r.cantidad_milli ?? 1000) || 1000));
    const descBase = limpiarTextoCg(r.descripcion, 120, `Recargo ${i + 1}`);
    const desc = etiquetaExencionImprenta(descBase, alicCent, r.tipo_exencion, 120);
    const tipoImp = alicuotaATipoImpuestoCg(alicCent, r.tipo_exencion, v2);
    const codBase = `ND-${payload.numero}-${i + 1}`.slice(0, 13);
    const codigoUnico = desambiguarCodigoProductoCg(codBase, desc, tipoImp, vistos, v2);
    itemsParaTotal.push({
      precioBsCent,
      cantMilli,
      alicCent: tipoImp === "E" || tipoImp === "N" ? 0 : Math.max(0, Math.round(alicCent)),
    });
    return {
      codigoProducto: codigoUnico,
      nombreProducto: etiquetaExencionImprenta(descBase, alicCent, r.tipo_exencion, 60),
      descripcionProducto: desc,
      tipoImpuesto: tipoImp,
      cantidadAdquirida: Number(formatearCantidadMilliCg(cantMilli)),
      precioProducto: formatearCentavosCg(precioBsCent),
    };
  });

  const totalSinIgtfCg = v2
    ? calcularTotalSinIgtfCgCent(itemsParaTotal, Number(payload.subtotal_bs || 0), Number(payload.iva_bs || 0))
    : 0;
  const formasPagoIgtf = v2 ? construirFormasPagoIgtfCg(payload, totalSinIgtfCg) : null;

  return {
    numeroFactura: numeroDocumentoCg(Number(payload.factura_afectada_numero ?? 0)),
    numeroNotaDebito: numeroDocumentoCg(payload.numero),
    descripcion: limpiarTextoCg(payload.motivo_nc || payload.nota, 50, "Nota de débito / ajuste"),
    tasa_del_dia: formatearTasaCg(payload.tasa_e8),
    fecha_tasa: formatearFechaDdMmYyyy(payload.fecha_emision),
    productos_nuevos: productosNuevos,
    ...(v2 && formasPagoIgtf ? { order_payment_methods: formasPagoIgtf } : {}),
  };
}

export function construirPayloadAnulacionCg(numeroFactura: number | string, controlFiscal: string): Record<string, unknown> {
  const numDoc = typeof numeroFactura === "number" ? numeroDocumentoCg(numeroFactura) : String(numeroFactura).trim();
  return {
    numero_documento: numDoc,
    numero_control: String(controlFiscal ?? "").trim().toUpperCase(),
  };
}

// ---------------------------------------------------------------- Parseo robusto de respuestas CG

export function extraerListaDocumentosCg(data: Record<string, any> | null | undefined): Record<string, any>[] {
  if (!data || typeof data !== "object") return [];
  const raw = Array.isArray(data.invoices)
    ? data.invoices
    : Array.isArray(data.data)
      ? data.data
      : Array.isArray(data.facturas)
        ? data.facturas
        : [];
  const planos: Record<string, any>[] = [];
  const aplanar = (arr: unknown[]) => {
    for (const el of arr) {
      if (Array.isArray(el)) aplanar(el);
      else if (el && typeof el === "object") planos.push(el as Record<string, any>);
    }
  };
  aplanar(raw);
  return planos;
}

export function normalizarTipoDocumentoCg(docRaw: unknown): "FACTURA" | "NOTA_CREDITO" | "NOTA_DEBITO" | "OTRO" {
  const s = String(docRaw ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase();
  if (!s || s.includes("FACTURA")) return "FACTURA";
  if (s.includes("CREDITO") || s === "NC" || s === "NOTA_CREDITO") return "NOTA_CREDITO";
  if (s.includes("DEBITO") || s === "ND" || s === "NOTA_DEBITO") return "NOTA_DEBITO";
  return "OTRO";
}

export function claveNumeroCg(numRaw: unknown): string {
  const s = String(numRaw ?? "").trim().toUpperCase();
  if (!s) return "";
  if (/^\d+$/.test(s)) return String(Number(s));
  return s;
}

export function extraerRespuestaCg(
  data: Record<string, any> | null | undefined,
  _tipo?: string,
  httpStatus?: number
): {
  ok: boolean;
  control_fiscal: string | null;
  pdf_url: string | null;
  error?: string;
  sin_cupo?: boolean;
  sin_suscripcion?: boolean;
  duplicada?: boolean;
  coletilla_conflicto?: boolean;
  sin_control_en_200?: boolean;
} {
  if (!data || typeof data !== "object") {
    return { ok: false, control_fiscal: null, pdf_url: null, error: "Respuesta vacía de CG Imprenta Digital." };
  }

  // Verificar arreglo invoice_errors (add_list_invoice)
  const invErrors = Array.isArray(data.invoice_errors) ? data.invoice_errors : [];
  const rawExito = Array.isArray(data.invoice_list_success)
    ? data.invoice_list_success
    : Array.isArray(data.credit_note_list_success)
      ? data.credit_note_list_success
      : Array.isArray(data.debit_note_list_success)
        ? data.debit_note_list_success
        : [];
  // Aplanar posibles arreglos bidimensionales (ej. [[ { control_number, ... } ]]) igual que en get_list_invoices
  const listaExito: Record<string, any>[] = [];
  const aplanarExito = (arr: unknown[]) => {
    for (const el of arr) {
      if (Array.isArray(el)) aplanarExito(el);
      else if (el && typeof el === "object") listaExito.push(el as Record<string, any>);
    }
  };
  aplanarExito(rawExito);
  const primero = listaExito[0] ?? (data.data && typeof data.data === "object" ? data.data : null) ?? (data.resultado && typeof data.resultado === "object" ? data.resultado : null) ?? data;

  const rawCtrl = String(
    primero?.control_number ??
      primero?.numero_control ??
      primero?.numeroControl ??
      primero?.control_fiscal ??
      primero?.details?.control_number ??
      primero?.details?.numero_control ??
      data.control_number ??
      data.numero_control ??
      data.numeroControl ??
      data.control_fiscal ??
      data.details?.control_number ??
      data.details?.numero_control ??
      ""
  )
    .trim()
    .toUpperCase();

  const rawPdf =
    primero?.invoice_pdf ??
    primero?.credit_note_pdf ??
    primero?.debit_note_pdf ??
    primero?.pdf_factura ??
    primero?.pdf_nota_credito ??
    primero?.pdf_nota_debito ??
    primero?.details?.pdf_factura ??
    primero?.details?.invoice_pdf ??
    primero?.pdf_url ??
    primero?.url_pdf ??
    primero?.pdf ??
    data.invoice_pdf ??
    data.credit_note_pdf ??
    data.debit_note_pdf ??
    data.details?.pdf_factura ??
    data.details?.invoice_pdf ??
    data.pdf_factura ??
    data.pdf_nota_credito ??
    data.pdf_nota_debito ??
    data.pdf_url ??
    data.url_pdf ??
    data.pdf ??
    null;

  const pdfSeguro = validarUrlPdfSegura(rawPdf);

  if (rawCtrl && /^[0-9A-Z][0-9A-Z-]{0,29}$/.test(rawCtrl)) {
    return { ok: true, control_fiscal: rawCtrl, pdf_url: pdfSeguro };
  }

  const baseMsg = String(data.message ?? data.error ?? "").trim();
  const invErrTxt = invErrors.length
    ? invErrors
        .map((e: any) =>
          typeof e === "string"
            ? e.trim()
            : e?.error || e?.message || e?.errors?.join?.("; ") || JSON.stringify(e)
        )
        .filter(Boolean)
        .join(" | ")
    : "";
  const dataErrTxt = Array.isArray(data.errors)
    ? data.errors
        .map((e: any) => (typeof e === "string" ? e.trim() : e?.message || JSON.stringify(e)))
        .filter(Boolean)
        .join(" | ")
    : "";
  const detalleErr = invErrTxt || dataErrTxt;

  const msgErr =
    (baseMsg && detalleErr
      ? baseMsg.includes(detalleErr)
        ? baseMsg
        : `${baseMsg} (${detalleErr})`
      : baseMsg || detalleErr) || "CG Imprenta Digital no devolvió un número de control válido.";

  const codeUpper = String(data.code ?? "").trim().toUpperCase();
  const sinSuscripcion = httpStatus === 403 || codeUpper === "SUSCRIPCION";
  const sinCupo = !sinSuscripcion && /no posee m[aá]s n[uú]meros de control|sin n[uú]meros de control|agotad[oa]/i.test(msgErr);
  const coletillaConflicto = !sinSuscripcion && /coletilla|mensaje fijo|fixed_message/i.test(msgErr);
  const soloNumerosEnInvErrors =
    invErrors.length > 0 && invErrors.every((e: any) => typeof e === "string" && /^\d+$/.test(e.trim()));
  const duplicada =
    !sinSuscripcion &&
    !sinCupo &&
    !coletillaConflicto &&
    (httpStatus === 409 ||
      /ya registrad|ya est[aá] en uso|duplicad|already registered/i.test(msgErr) ||
      soloNumerosEnInvErrors);

  const sinControlEn200 =
    !sinSuscripcion &&
    !sinCupo &&
    !coletillaConflicto &&
    (httpStatus === 200 || httpStatus === 201) &&
    (data.success === true || rawExito.length > 0) &&
    invErrors.length === 0;

  return {
    ok: false,
    control_fiscal: null,
    pdf_url: null,
    error: msgErr.slice(0, 300),
    sin_cupo: sinCupo,
    sin_suscripcion: sinSuscripcion,
    duplicada,
    coletilla_conflicto: coletillaConflicto,
    sin_control_en_200: sinControlEn200,
  };
}

// ---------------------------------------------------------------- Cálculo puro del Contador / Visor de Plan

export function calcularResumenPlanImprenta(params: {
  plan_nombre: string;
  plan_cupo_total: number;
  plan_consumo_previo: number;
  plan_fecha_pago: string;
  plan_fecha_vence: string;
  facturas_ok: number;
  nc_ok: number;
  nd_ok: number;
  anuladas_ok: number;
  pendientes: number;
  errores: number;
  total_intentos_envio: number;
  hoyIso: string;
}): ResumenPlanImprenta {
  const cupoTotal = Math.max(0, Math.trunc(Number(params.plan_cupo_total) || 0));
  const consumoPrevio = Math.max(0, Math.trunc(Number(params.plan_consumo_previo) || 0));
  const facturasOk = Math.max(0, Math.trunc(Number(params.facturas_ok) || 0));
  const ncOk = Math.max(0, Math.trunc(Number(params.nc_ok) || 0));
  const ndOk = Math.max(0, Math.trunc(Number(params.nd_ok) || 0));
  const anuladasOk = Math.max(0, Math.trunc(Number(params.anuladas_ok) || 0));
  const pendientes = Math.max(0, Math.trunc(Number(params.pendientes) || 0));
  const errores = Math.max(0, Math.trunc(Number(params.errores) || 0));
  const totalIntentos = Math.max(0, Math.trunc(Number(params.total_intentos_envio) || 0));

  // Las facturas anuladas igualmente consumieron un número de control fiscal en CG (jamás se reutilizan por ley SENIAT)
  const enviadasOk = facturasOk + ncOk + ndOk + anuladasOk;
  const consumidasTotal = consumoPrevio + enviadasOk;
  const disponibles = cupoTotal > 0 ? Math.max(0, cupoTotal - consumidasTotal) : null;
  const porcentajeUso = cupoTotal > 0 ? Math.min(100, Math.round((consumidasTotal * 100) / cupoTotal)) : 0;

  let diasRestantes: number | null = null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(params.plan_fecha_vence) && /^\d{4}-\d{2}-\d{2}$/.test(params.hoyIso)) {
    const tVence = Date.parse(`${params.plan_fecha_vence}T00:00:00Z`);
    const tHoy = Date.parse(`${params.hoyIso}T00:00:00Z`);
    if (Number.isFinite(tVence) && Number.isFinite(tHoy)) {
      diasRestantes = Math.round((tVence - tHoy) / 86_400_000);
    }
  }

  let nivel: ResumenPlanImprenta["nivel_alerta"] = "OK";
  let mensaje = "";
  if (cupoTotal <= 0) {
    nivel = "SIN_PLAN";
    mensaje = "Carga el lote contratado y la fecha pagada para activar el medidor de disponibles.";
  } else if (disponibles === 0) {
    nivel = "AGOTADO";
    mensaje = "Cupo agotado: registra una recarga de números de control para seguir timbrando en tu Imprenta Digital.";
  } else if (diasRestantes !== null && diasRestantes < 0) {
    nivel = "VENCIDO";
    mensaje = `La vigencia anual del plan venció hace ${Math.abs(diasRestantes)} día(s). Renueva el almacenamiento/plan.`;
  } else if (porcentajeUso >= 95 || (disponibles !== null && disponibles <= 10)) {
    nivel = "CRITICO";
    mensaje = `Quedan solo ${disponibles} número(s) de control disponibles (${porcentajeUso}% consumido).`;
  } else if (porcentajeUso >= 80 || (diasRestantes !== null && diasRestantes <= 15)) {
    nivel = "AVISO";
    mensaje =
      porcentajeUso >= 80
        ? `Has consumido el ${porcentajeUso}% de tu lote (${disponibles} disponibles). Planifica tu recarga.`
        : `Tu plan vence en ${diasRestantes} día(s) (${params.plan_fecha_vence}).`;
  } else {
    nivel = "OK";
    mensaje = `${disponibles} número(s) de control disponibles de ${cupoTotal} contratados.`;
  }

  return {
    plan_nombre: params.plan_nombre || (cupoTotal > 0 ? `Lote ${cupoTotal} números` : "Sin plan cargado"),
    plan_cupo_total: cupoTotal,
    plan_consumo_previo: consumoPrevio,
    plan_fecha_pago: params.plan_fecha_pago || "",
    plan_fecha_vence: params.plan_fecha_vence || "",
    enviadas_ok: enviadasOk,
    facturas_ok: facturasOk,
    nc_ok: ncOk,
    nd_ok: ndOk,
    anuladas_ok: anuladasOk,
    pendientes,
    errores,
    total_intentos_envio: totalIntentos,
    consumidas_total: consumidasTotal,
    disponibles,
    porcentaje_uso: porcentajeUso,
    dias_restantes_plan: diasRestantes,
    nivel_alerta: nivel,
    mensaje_alerta: mensaje,
  };
}

// ---------------------------------------------------------------- Etapa 2: Constructores puros CG (Retenciones IVA/ISLR, Guías de Despacho, Órdenes de Entrega)

export function formatearComaDecimalMilesCg(centavos: number): string {
  const n = Math.max(0, Math.round(Number(centavos) || 0));
  const ent = Math.floor(n / 100);
  const dec = String(n % 100).padStart(2, "0");
  const entMiles = String(ent).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${entMiles},${dec}`;
}

function formatearFechaIsoCg(fechaRaw: string): string {
  const s = String(fechaRaw ?? "").trim();
  const mIso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (mIso) return `${mIso[1]}-${mIso[2]}-${mIso[3]}`;
  const mDmy = /^(\d{2})[/-](\d{2})[/-](\d{4})/.exec(s);
  if (mDmy) return `${mDmy[3]}-${mDmy[2]}-${mDmy[1]}`;
  return "2026-01-01";
}

function formatearPorcentajeCortoCg(pctCent: number): string {
  const c = Math.max(0, Math.round(Number(pctCent) || 0));
  if (c % 100 === 0) return `${Math.floor(c / 100)}%`;
  return `${formatearCentavosCg(c).replace(/0+$/, "").replace(/\.$/, "")}%`;
}

export type PayloadRetencionImprenta = {
  retencion_id: number;
  tipo_retencion: "IVA" | "ISLR";
  numero_comprobante: string;
  fecha_emision: string;
  sujeto_rif: string;
  sujeto_nombre: string;
  sujeto_email?: string | null;
  sujeto_direccion?: string | null;
  sujeto_telefono?: string | null;
  compra_fecha: string;
  compra_tipo_documento?: "FACTURA" | "NOTA_CREDITO" | "NOTA_DEBITO" | string;
  compra_numero: string;
  compra_control?: string | null;
  compra_factura_afectada?: string | null;
  compra_serie?: string | null;
  monto_total_bs: number;
  monto_exento_bs: number;
  compra_sin_derecho_bs?: number;
  base_imponible_bs: number;
  alicuota_iva_cent?: number;
  porcentaje_retencion_cent: number;
  monto_iva_bs?: number;
  sustraendo_bs?: number;
  monto_retenido_bs: number;
  codigo_concepto?: string | null;
  concepto_pago?: string | null;
  detalles?: {
    monto_total_bs: number;
    monto_exento_bs: number;
    base_imponible_bs: number;
    alicuota_iva_cent: number;
    monto_iva_bs: number;
    monto_retenido_bs: number;
  }[];
};

export type PayloadGuiaImprenta = {
  guia_id: number;
  tipo: "GUIA_DESPACHO" | "ORDEN_ENTREGA";
  numero: number;
  fecha_emision: string;
  cliente_rif: string;
  cliente_nombre: string;
  cliente_email?: string | null;
  cliente_direccion?: string | null;
  cliente_telefono?: string | null;
  origen: string;
  destino: string;
  motivo_traslado?: string | null;
  tipo_producto?: string | null;
  peso_total?: string | null;
  factura_afectada_numero?: number | string | null;
  conductor_nombre?: string | null;
  conductor_rif?: string | null;
  conductor_licencia?: string | null;
  conductor_contacto?: string | null;
  conductor_correo?: string | null;
  vehiculo_tipo?: string | null;
  vehiculo_placa?: string | null;
  vehiculo_color?: string | null;
  vehiculo_numero?: string | null;
  transportista?: string | null;
  transportista_rif?: string | null;
  transportista_domicilio?: string | null;
  tasa_e8?: number;
  renglones: {
    catalogo_id?: number | null;
    codigo?: string | null;
    descripcion: string;
    cantidad_milli: number;
    precio_bs_cent?: number;
    alicuota_cent?: number;
    tipo_exencion?: string | null;
  }[];
};

export function construirPayloadRetencionIvaCg(p: PayloadRetencionImprenta): Record<string, unknown> {
  const tipoComp = String(p.compra_tipo_documento ?? "FACTURA").toUpperCase();
  const numDoc = limpiarTextoCg(p.compra_numero, 30, "000001");
  const isNd = tipoComp === "NOTA_DEBITO" || tipoComp === "ND" || tipoComp === "03";
  const isNc = tipoComp === "NOTA_CREDITO" || tipoComp === "NC" || tipoComp === "02";
  const numeroFactura = !isNd && !isNc ? numDoc : "N/A";
  const numeroNotaDeDebito = isNd ? numDoc : "N/A";
  const numeroNotaDeCredito = isNc ? numDoc : "N/A";
  const numeroFacturaAfectada =
    isNd || isNc ? limpiarTextoCg(p.compra_factura_afectada, 30, "N/A") : "N/A";

  const alicCent = Math.max(0, Math.round(Number(p.alicuota_iva_cent ?? 1600) || 1600));
  const pctRetCent = Math.max(0, Math.round(Number(p.porcentaje_retencion_cent ?? 7500) || 7500));

  return {
    data: [
      {
        cliente: [
          {
            documentoIdentidadCliente: limpiarDocumentoIdentidadCg(p.sujeto_rif),
            nombreRazonSocialCliente: limpiarTextoCg(p.sujeto_nombre, 120, "Proveedor"),
            correoCliente: normalizarCorreoCg(p.sujeto_email),
            direccionCliente: limpiarTextoCg(p.sujeto_direccion, 200, "Venezuela"),
            telefonoCliente: normalizarTelefonoCg(p.sujeto_telefono),
          },
        ],
        RetencionIva: [
          {
            fechaDeFactura: formatearFechaIsoCg(p.compra_fecha),
            numeroFactura,
            numeroControl: limpiarTextoCg(p.compra_control, 30, "00-00000001"),
            numeroNotaDeDebito,
            numeroNotaDeCredito,
            numeroFacturaAfectada,
            totalDeCompraIncluyendoIva: formatearComaDecimalMilesCg(p.monto_total_bs),
            compraSinDerechoACreditoFiscal: formatearComaDecimalMilesCg(
              p.compra_sin_derecho_bs ?? p.monto_exento_bs ?? 0
            ),
            baseImponible: formatearComaDecimalMilesCg(p.base_imponible_bs),
            porcentaje_iva: `${formatearCentavosCg(alicCent)}%`,
            porcentaje: formatearPorcentajeCortoCg(pctRetCent),
          },
        ],
      },
    ],
  };
}

export function construirPayloadRetencionIslrCg(p: PayloadRetencionImprenta): Record<string, unknown> {
  const cod = limpiarTextoCg(p.codigo_concepto, 12, "004");
  const pctRetCent = Math.max(0, Math.round(Number(p.porcentaje_retencion_cent ?? 200) || 200));
  return {
    data: [
      {
        cliente: [
          {
            documentoIdentidadCliente: limpiarDocumentoIdentidadCg(p.sujeto_rif),
            nombreRazonSocialCliente: limpiarTextoCg(p.sujeto_nombre, 120, "Proveedor"),
            correoCliente: normalizarCorreoCg(p.sujeto_email),
            direccionCliente: limpiarTextoCg(p.sujeto_direccion, 200, "Venezuela"),
            telefonoCliente: normalizarTelefonoCg(p.sujeto_telefono),
          },
        ],
        retencionIslr: [
          {
            numeroDocumento: limpiarTextoCg(p.compra_numero, 30, "000001"),
            numeroControl: limpiarTextoCg(p.compra_control, 30, "00-00000001"),
            fecha: formatearFechaIsoCg(p.compra_fecha),
            codigo: cod,
            conceptoPago: limpiarTextoCg(p.concepto_pago, 120, "Servicios profesionales"),
            codigoRetencionIslr: cod,
            porcentaje: formatearPorcentajeCortoCg(pctRetCent),
            montoDocumento: formatearComaDecimalMilesCg(p.monto_total_bs),
            baseRetencion: formatearComaDecimalMilesCg(p.base_imponible_bs),
            montoRetenido: formatearComaDecimalMilesCg(p.monto_retenido_bs),
          },
        ],
      },
    ],
  };
}

export function construirPayloadAnulacionRetencionCg(
  numeroComprobante: string,
  controlFiscal: string,
  tipo: "IVA" | "ISLR"
): Record<string, unknown> {
  return {
    numero_comprobante: limpiarTextoCg(numeroComprobante, 30),
    numero_control: String(controlFiscal ?? "").trim().toUpperCase(),
    tipo_documento: tipo === "ISLR" ? "ISLR" : "IVA",
  };
}

function construirProductosGuiaCg(
  renglones: PayloadGuiaImprenta["renglones"],
  v2 = false
): Record<string, unknown>[] {
  const vistos = new Set<string>();
  return renglones.map((r, i) => {
    const alicCent = Math.max(0, Math.round(Number(r.alicuota_cent ?? 0) || 0));
    const tipoImp = alicuotaATipoImpuestoCg(alicCent, r.tipo_exencion, v2);
    const codRaw = r.codigo ? String(r.codigo).trim().replace(/\s+/g, "").slice(0, 13) : codigoProductoCg(r.catalogo_id, i + 1, tipoImp);
    const desc = limpiarTextoCg(r.descripcion, 120, `Artículo ${i + 1}`);
    const codUnico = desambiguarCodigoProductoCg(codRaw, desc, tipoImp, vistos, v2);
    const precioBs = Math.max(1, Math.round(Number(r.precio_bs_cent ?? 100) || 100));
    return {
      codigoProducto: codUnico,
      nombreProducto: limpiarTextoCg(r.descripcion, 60, `Artículo ${i + 1}`),
      descripcionProducto: desc,
      tipoImpuesto: tipoImp,
      cantidadAdquirida: formatearCantidadMilliCg(r.cantidad_milli),
      precioProducto: formatearCentavosCg(precioBs),
    };
  });
}

function construirTransporteGuiaCg(p: PayloadGuiaImprenta): {
  empleados?: Record<string, unknown>[];
  vehiculo?: Record<string, unknown>;
} {
  const tieneConductor = !!String(p.conductor_nombre ?? "").trim() && !!String(p.conductor_rif ?? "").trim();
  const tieneVehiculo = !!String(p.vehiculo_placa ?? "").trim();
  if (!tieneConductor || !tieneVehiculo) return {};
  const partes = limpiarTextoCg(p.conductor_nombre, 80, "Conductor").split(" ");
  const nombre = partes[0] || "Conductor";
  const apellido = partes.slice(1).join(" ") || "N/A";
  return {
    empleados: [
      {
        nombre,
        apellido,
        DocumentoIdentidad: limpiarDocumentoIdentidadCg(String(p.conductor_rif)),
        cargo: "chofer",
        correo: normalizarCorreoCg(p.conductor_correo, p.cliente_email),
      },
    ],
    vehiculo: {
      placaVehiculo: limpiarTextoCg(p.vehiculo_placa, 12, "AA000AA").toUpperCase(),
      tipoVehiculo: limpiarTextoCg(p.vehiculo_tipo, 40, "CAMION").toUpperCase(),
      colorVehiculo: limpiarTextoCg(p.vehiculo_color, 30, "BLANCO").toUpperCase(),
      codigoVehiculo: limpiarTextoCg(p.vehiculo_numero, 20, "VEH-01").toUpperCase(),
    },
  };
}

export function construirPayloadGuiaDespachoCg(
  p: PayloadGuiaImprenta,
  serie = "A",
  opts?: { v2?: boolean }
): { ruta: string; body: Record<string, unknown> } {
  const v2 = Boolean(opts?.v2);
  const serieLimpia = limpiarTextoCg(serie, 5, "A").toUpperCase();
  const transp = construirTransporteGuiaCg(p);
  const completo = !!(transp.empleados && transp.vehiculo);
  const guiaObj: Record<string, unknown> = {
    numeroDeGuiaDeDespacho: numeroDocumentoCg(p.numero),
    documentoIdentidadCliente: limpiarDocumentoIdentidadCg(p.cliente_rif),
    nombreRazonSocialCliente: limpiarTextoCg(p.cliente_nombre, 120, "Destinatario"),
    correoCliente: normalizarCorreoCg(p.cliente_email),
    direccionCliente: limpiarTextoCg(p.cliente_direccion, 200, "Venezuela"),
    telefonoCliente: normalizarTelefonoCg(p.cliente_telefono),
    origen: limpiarTextoCg(p.origen, 200, "Depósito Principal"),
    destino: limpiarTextoCg(p.destino, 200, p.cliente_direccion || "Dirección del Cliente"),
    productos: construirProductosGuiaCg(p.renglones, v2),
    ...(completo ? transp : {}),
  };
  return {
    ruta: completo ? "api/Invoice/add_list_dispatch_guide" : "api/Invoice/add_list_dispatch_guide_optional",
    body: {
      numeroSerie: serieLimpia,
      cantidadGDP: 1,
      guiasDeDespacho: [guiaObj],
    },
  };
}

export function construirPayloadOrdenEntregaCg(
  p: PayloadGuiaImprenta,
  serie = "A",
  opts?: { v2?: boolean }
): { ruta: string; body: Record<string, unknown> } {
  const v2 = Boolean(opts?.v2);
  const serieLimpia = limpiarTextoCg(serie, 5, "A").toUpperCase();
  const transp = construirTransporteGuiaCg(p);
  if (p.factura_afectada_numero) {
    const notaEntregaVinculada: Record<string, unknown> = {
      numeroFacturaAfectar: numeroDocumentoCg(Number(p.factura_afectada_numero)),
      numeroDeNotaDeEntrega: numeroDocumentoCg(p.numero),
      origen: limpiarTextoCg(p.origen, 200, "Depósito Principal"),
      destino: limpiarTextoCg(p.destino, 200, p.cliente_direccion || "Dirección del Cliente"),
      ...(transp.vehiculo ? { vehiculo: transp.vehiculo } : {}),
      ...(transp.empleados ? { empleados: transp.empleados } : {}),
    };
    return {
      ruta: "api/Invoice/add_list_delivery",
      body: {
        numeroSerie: serieLimpia,
        notasDeEntregas: [notaEntregaVinculada],
      },
    };
  }
  const notaIndep: Record<string, unknown> = {
    numeroDeNotaDeEntrega: numeroDocumentoCg(p.numero),
    documentoIdentidadCliente: limpiarDocumentoIdentidadCg(p.cliente_rif),
    nombreRazonSocialCliente: limpiarTextoCg(p.cliente_nombre, 120, "Destinatario"),
    correoCliente: normalizarCorreoCg(p.cliente_email),
    direccionCliente: limpiarTextoCg(p.cliente_direccion, 200, "Venezuela"),
    telefonoCliente: normalizarTelefonoCg(p.cliente_telefono),
    origen: limpiarTextoCg(p.origen, 200, "Depósito Principal"),
    destino: limpiarTextoCg(p.destino, 200, p.cliente_direccion || "Dirección del Cliente"),
    productos: construirProductosGuiaCg(p.renglones, v2),
    ...(transp.empleados ? { empleados: transp.empleados } : {}),
    ...(transp.vehiculo ? { vehiculo: transp.vehiculo } : {}),
  };
  return {
    ruta: "api/Invoice/add_list_delivery_independent",
    body: {
      numeroSerie: serieLimpia,
      cantidadNE: 1,
      notasDeEntregas: [notaIndep],
    },
  };
}

export function extraerRespuestaRetencionCg(
  data: Record<string, any> | null | undefined,
  httpStatus?: number
): { ok: boolean; control_fiscal: string | null; pdf_url: string | null; error?: string } {
  if (!data || typeof data !== "object") {
    return { ok: false, control_fiscal: null, pdf_url: null, error: "Respuesta vacía de CG Imprenta Digital." };
  }
  const base = extraerRespuestaCg(data, "RETENCION", httpStatus);
  if (base.ok && base.control_fiscal) {
    return { ok: true, control_fiscal: base.control_fiscal, pdf_url: base.pdf_url };
  }
  const listas = [
    data.retenciones,
    data.retention_list_success,
    data.retencion_list_success,
    data.data,
    data.resultados,
  ].filter(Array.isArray) as unknown[][];
  const objs: Record<string, any>[] = [];
  const aplanar = (arr: unknown[]) => {
    for (const el of arr) {
      if (Array.isArray(el)) aplanar(el);
      else if (el && typeof el === "object") objs.push(el as Record<string, any>);
    }
  };
  for (const l of listas) aplanar(l);
  for (const obj of objs) {
    const ctrl = String(
      obj.control_number ??
        obj.numero_control ??
        obj.numeroControl ??
        obj.control_fiscal ??
        obj.details?.control_number ??
        obj.details?.numero_control ??
        ""
    )
      .trim()
      .toUpperCase();
    if (ctrl && /^[0-9A-Z][0-9A-Z-]{0,29}$/.test(ctrl)) {
      const pdf = validarUrlPdfSegura(
        obj.retention_pdf ??
          obj.pdf_retencion ??
          obj.comprobante_pdf ??
          obj.invoice_pdf ??
          obj.pdf_url ??
          obj.url_pdf ??
          obj.pdf ??
          null
      );
      return { ok: true, control_fiscal: ctrl, pdf_url: pdf };
    }
  }
  const pdfTop = validarUrlPdfSegura(
    data.retention_pdf ?? data.pdf_retencion ?? data.comprobante_pdf ?? data.pdf_url ?? data.url_pdf ?? data.pdf ?? null
  );
  return {
    ok: false,
    control_fiscal: null,
    pdf_url: pdfTop,
    error: base.error || String(data.Mensaje ?? data.message ?? "CG Imprenta Digital no devolvió número de control."),
  };
}

export function extraerRespuestaGuiaCg(
  data: Record<string, any> | null | undefined,
  httpStatus?: number
): { ok: boolean; control_fiscal: string | null; pdf_url: string | null; error?: string } {
  if (!data || typeof data !== "object") {
    return { ok: false, control_fiscal: null, pdf_url: null, error: "Respuesta vacía de CG Imprenta Digital." };
  }
  const base = extraerRespuestaCg(data, "GUIA_DESPACHO", httpStatus);
  if (base.ok && base.control_fiscal) {
    return { ok: true, control_fiscal: base.control_fiscal, pdf_url: base.pdf_url };
  }
  const listas = [
    data.dispatch_guide_list_success,
    data.guide_list_success,
    data.guiasDeDespacho,
    data.delivery_list_success,
    data.notasDeEntregas,
    data.data,
  ].filter(Array.isArray) as unknown[][];
  const objs: Record<string, any>[] = [];
  const aplanar = (arr: unknown[]) => {
    for (const el of arr) {
      if (Array.isArray(el)) aplanar(el);
      else if (el && typeof el === "object") objs.push(el as Record<string, any>);
    }
  };
  for (const l of listas) aplanar(l);
  for (const obj of objs) {
    const ctrl = String(
      obj.control_number ??
        obj.numero_control ??
        obj.numeroControl ??
        obj.control_fiscal ??
        obj.details?.control_number ??
        obj.details?.numero_control ??
        ""
    )
      .trim()
      .toUpperCase();
    if (ctrl && /^[0-9A-Z][0-9A-Z-]{0,29}$/.test(ctrl)) {
      const pdf = validarUrlPdfSegura(
        obj.dispatch_guide_pdf ??
          obj.guide_pdf ??
          obj.delivery_pdf ??
          obj.pdf_guia ??
          obj.pdf_nota_entrega ??
          obj.invoice_pdf ??
          obj.pdf_url ??
          obj.url_pdf ??
          obj.pdf ??
          null
      );
      return { ok: true, control_fiscal: ctrl, pdf_url: pdf };
    }
  }
  return {
    ok: false,
    control_fiscal: null,
    pdf_url: null,
    error: base.error || String(data.message ?? data.error ?? "CG Imprenta Digital no devolvió número de control."),
  };
}


