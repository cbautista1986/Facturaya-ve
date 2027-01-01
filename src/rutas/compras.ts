// Módulo COMPRAS (4.3 Agente de Retención + 4.4 Libro de Compras completo): /api/compras
// Soporta facturas de compra, Notas de Crédito y Notas de Débito de proveedores, clasificación de crédito fiscal (TOTAL / PRORRATA / SIN_DERECHO),
// importaciones (Planilla DUA / Expediente) y emisión de Comprobantes de Retención de IVA (SPE 75%/100%) e ISLR (Decreto 1.808) con correlativo atómico AAAAMMSSSSSSSS.
import { Hono } from "hono";
import { aCantidadMilli, aCentavos, aTasaE8, calcular, redondear } from "../../public/dinero.js";
import { auditar, comodin, esFlagVerdadero, esUnico, falla, fechaCaracas, idParam, leerJson, modoActual, parametrosVigentes, requiereAdmin, requiereSesion, texto, type Env } from "../comun";
import { esSuperAdmin, tiene, veCostos } from "../permisos";
import { leerTipoContribuyente, reglasRegimen } from "../regimen";
import {
  CATALOGO_ISLR_1808,
  buscarConceptoIslr1808,
  codigoIslrSegunPersona,
  FECHA_FIN_UT_MAYOR_VALOR_BCV,
  FECHA_VIGENCIA_COT_2026,
  MODO_UT_DEFECTO,
  VALOR_UT_DEFECTO_BS_CENT,
  calcularSustraendoIslrBsCent,
  calcularUtMayorValorBcvBsCent,
  esModoUtValido,
  esProveedorPersonaJuridica,
  esTipoCreditoFiscalValido,
  esTipoDocCompraValido,
  esTipoExencionValido,
  evaluarAnulacionCompra,
  evaluarAnulacionRetencionCompra,
  normalizarTipoCreditoFiscal,
  normalizarTipoDocCompra,
  normalizarTipoExencion,
  puedeInvocarImprentaDigital,
  type ModoUt,
  type TipoCreditoFiscal,
  type TipoDocCompra,
  type TipoExencion,
} from "../reglas-fiscales";
import { PROVEEDOR_TFHKA } from "../imprenta-cg";
import {
  anularRetencionImprentaDigital,
  emitirRetencionImprentaDigital,
  obtenerPdfOficialPorUrlOImprenta,
} from "./sistema";
import { costoPromedio, guardaSaldo, movimiento, saldos } from "../stock";

const compras = new Hono<Env>();
compras.use("*", requiereSesion);
type Fila = Record<string, any>;
const CAMBIO = /CHECK constraint failed/;

export const CATEGORIAS_GASTO = [
  "SERVICIOS",
  "ALQUILER",
  "HONORARIOS",
  "FLETE",
  "PAPELERIA",
  "MANTENIMIENTO",
  "OTRO",
] as const;
const SET_CATEGORIAS_GASTO = new Set<string>(CATEGORIAS_GASTO);

export function clasificarRenglonesCompra(renglonesJson: string | null | undefined): "PRODUCTO" | "GASTO" | "MIXTA" {
  try {
    const arr = JSON.parse(String(renglonesJson ?? "[]"));
    if (!Array.isArray(arr) || !arr.length) return "PRODUCTO";
    let hayProd = false;
    let hayGasto = false;
    for (const r of arr) {
      const esGasto = r && (r.tipo === "GASTO" || r.producto_id == null);
      if (esGasto) hayGasto = true;
      else hayProd = true;
    }
    if (hayProd && hayGasto) return "MIXTA";
    return hayGasto ? "GASTO" : "PRODUCTO";
  } catch {
    return "PRODUCTO";
  }
}

function sanitizarRenglonesCompraSinCosto(renglonesJson: string | null | undefined): Fila[] {
  try {
    const arr = JSON.parse(String(renglonesJson ?? "[]"));
    if (!Array.isArray(arr)) return [];
    return arr.map((r) => ({
      tipo: r?.tipo === "GASTO" || r?.producto_id == null ? "GASTO" : "PRODUCTO",
      ...(r?.categoria ? { categoria: r.categoria } : {}),
      producto_id: r?.producto_id ?? null,
      descripcion: r?.descripcion ?? "",
      cantidad_milli: r?.cantidad_milli ?? 0,
      alicuota_cent: r?.alicuota_cent ?? 0,
      tipo_exencion: normalizarTipoExencion(r?.tipo_exencion),
    }));
  } catch {
    return [];
  }
}

const COLS_COMPRA_CON_COSTO = `id, modo, proveedor_id, proveedor_rif, proveedor_nombre, factura_numero, control_numero, fecha,
  COALESCE(tipo_documento, 'FACTURA') AS tipo_documento, compra_afectada_id,
  COALESCE(tipo_credito_fiscal, 'TOTAL') AS tipo_credito_fiscal, planilla_importacion, expediente_importacion,
  subtotal_usd, iva_usd, total_usd, tasa_e8, subtotal_bs, iva_bs, total_bs, nota, estado,
  registrado_en, registrado_por, anulado_en, anulado_por, motivo_anulacion, renglones_json`;
const COLS_COMPRA_SIN_COSTO = `id, modo, proveedor_id, proveedor_rif, proveedor_nombre, factura_numero, control_numero, fecha,
  COALESCE(tipo_documento, 'FACTURA') AS tipo_documento, compra_afectada_id,
  COALESCE(tipo_credito_fiscal, 'TOTAL') AS tipo_credito_fiscal, planilla_importacion, expediente_importacion,
  nota, estado, registrado_en, anulado_en, motivo_anulacion, renglones_json`;

export interface UtVigenteInfo {
  ut_bs_cent: number;
  vigente_desde: string;
  origen: "PLATAFORMA" | "COT_2026" | "DEFECTO";
  modo: ModoUt;
  moneda: "EUR" | "USD" | "BS";
  nota: string;
  tasa_usd_bcv: string | null;
  tasa_eur_bcv: string | null;
  sin_tasa_bcv?: boolean;
}

async function leerTasasBcvParaUt(
  db: D1Database,
  rawDb?: D1Database
): Promise<{ usdStr: string | null; eurStr: string | null; usdE8: number; eurE8: number }> {
  let usdStr: string | null = null;
  let eurStr: string | null = null;
  if (rawDb) {
    const g = await rawDb
      .prepare(`SELECT tasa_bcv, tasa_eur_bcv FROM _mt_tasa_bcv_global WHERE id = 1 LIMIT 1`)
      .first<{ tasa_bcv?: string | null; tasa_eur_bcv?: string | null }>()
      .catch(() => null);
    if (g?.tasa_bcv) usdStr = String(g.tasa_bcv);
    if (g?.tasa_eur_bcv) eurStr = String(g.tasa_eur_bcv);
  }
  if (!usdStr || !eurStr) {
    const p = await db
      .prepare(`SELECT tasa_bcv, tasa_eur_bcv FROM perfil_emisor WHERE id = 1 LIMIT 1`)
      .first<{ tasa_bcv?: number | string | null; tasa_eur_bcv?: number | string | null }>()
      .catch(() => null);
    if (!usdStr && p?.tasa_bcv && Number(p.tasa_bcv) > 0) usdStr = String(p.tasa_bcv);
    if (!eurStr && p?.tasa_eur_bcv && Number(p.tasa_eur_bcv) > 0) eurStr = String(p.tasa_eur_bcv);
  }
  const usdParsed = usdStr ? aTasaE8(usdStr) : 0;
  const eurParsed = eurStr ? aTasaE8(eurStr) : 0;
  return {
    usdStr,
    eurStr,
    usdE8: usdParsed !== null && Number.isFinite(usdParsed) && usdParsed > 0 ? usdParsed : 0,
    eurE8: eurParsed !== null && Number.isFinite(eurParsed) && eurParsed > 0 ? eurParsed : 0,
  };
}

export async function leerUnidadTributariaVigente(
  db: D1Database,
  fechaIso: string,
  rawDb?: D1Database
): Promise<UtVigenteInfo> {
  const f = /^\d{4}-\d{2}-\d{2}$/.test(fechaIso) ? fechaIso : fechaCaracas();
  const tasas = await leerTasasBcvParaUt(db, rawDb);

  let cfgRow: { clave?: string; valor?: string; vigente_desde?: string; nota?: string } | null = null;
  if (rawDb) {
    cfgRow = await rawDb
      .prepare(
        `SELECT clave, valor, vigente_desde, nota FROM _mt_parametros_plataforma
         WHERE clave IN ('unidad_tributaria_config', 'unidad_tributaria_bs_cent') AND vigente_desde <= ?
         ORDER BY vigente_desde DESC, CASE WHEN clave = 'unidad_tributaria_config' THEN 0 ELSE 1 END LIMIT 1`
      )
      .bind(f)
      .first<{ clave?: string; valor?: string; vigente_desde?: string; nota?: string }>()
      .catch(() => null);
  }

  let modo: ModoUt = f >= FECHA_VIGENCIA_COT_2026 && f <= FECHA_FIN_UT_MAYOR_VALOR_BCV ? MODO_UT_DEFECTO : "FIJA_BS";
  let valorFijoCent = VALOR_UT_DEFECTO_BS_CENT;
  let vig = f >= FECHA_VIGENCIA_COT_2026 && f <= FECHA_FIN_UT_MAYOR_VALOR_BCV ? FECHA_VIGENCIA_COT_2026 : "2025-06-02";
  let nota = f >= FECHA_VIGENCIA_COT_2026 && f <= FECHA_FIN_UT_MAYOR_VALOR_BCV
    ? "Art. 356 COT 2026 (G.O. Ext. 7.120): moneda de mayor valor publicada por el BCV."
    : f > FECHA_FIN_UT_MAYOR_VALOR_BCV
      ? "Art. 356 COT 2026: reajuste mensual INPC pendiente de cargar por la plataforma."
      : "Gaceta Oficial 43.140 (valor histórico Bs. 43,00).";
  let origen: "PLATAFORMA" | "COT_2026" | "DEFECTO" = f >= FECHA_VIGENCIA_COT_2026 && f <= FECHA_FIN_UT_MAYOR_VALOR_BCV ? "COT_2026" : "DEFECTO";

  if (cfgRow) {
    vig = String(cfgRow.vigente_desde || vig);
    if (cfgRow.nota) nota = String(cfgRow.nota);
    if (cfgRow.clave === "unidad_tributaria_config") {
      try {
        const parsed = JSON.parse(String(cfgRow.valor || "{}")) as Record<string, unknown>;
        if (esModoUtValido(parsed.modo)) {
          modo = parsed.modo;
          origen = "PLATAFORMA";
        }
        const vc = Math.trunc(Number(parsed.valor_bs_cent ?? 0));
        if (Number.isFinite(vc) && vc > 0) valorFijoCent = vc;
      } catch {}
    } else if (cfgRow.clave === "unidad_tributaria_bs_cent") {
      const vc = Math.trunc(Number(cfgRow.valor ?? 0));
      if (Number.isFinite(vc) && vc > 0) {
        modo = "FIJA_BS";
        valorFijoCent = vc;
        origen = "PLATAFORMA";
      }
    }
  }

  if (modo === "MAYOR_VALOR_BCV") {
    const mv = calcularUtMayorValorBcvBsCent(tasas.usdE8, tasas.eurE8);
    if (mv.ut_bs_cent > 0 && mv.moneda) {
      return {
        ut_bs_cent: mv.ut_bs_cent,
        vigente_desde: vig,
        origen,
        modo: "MAYOR_VALOR_BCV",
        moneda: mv.moneda,
        nota,
        tasa_usd_bcv: tasas.usdStr,
        tasa_eur_bcv: tasas.eurStr,
      };
    }
    return {
      ut_bs_cent: valorFijoCent,
      vigente_desde: vig,
      origen: "DEFECTO",
      modo: "MAYOR_VALOR_BCV",
      moneda: "BS",
      nota: "ADVERTENCIA: Sin tasa oficial BCV cargada aún; sincroniza la tasa BCV antes de emitir retenciones (respaldo temporal: Bs. 43,00).",
      tasa_usd_bcv: tasas.usdStr,
      tasa_eur_bcv: tasas.eurStr,
      sin_tasa_bcv: true,
    };
  }

  return {
    ut_bs_cent: valorFijoCent,
    vigente_desde: vig,
    origen,
    modo,
    moneda: "BS",
    nota,
    tasa_usd_bcv: tasas.usdStr,
    tasa_eur_bcv: tasas.eurStr,
    sin_tasa_bcv: false,
  };
}

// Catálogo referencial Decreto 1.808 (ISLR Venezuela) + Unidad Tributaria vigente de plataforma (solo lectura para clientes)
compras.get("/catalogo-islr", async (c) => {
  const fechaQ = texto(c.req.query("fecha"), 10) || fechaCaracas();
  const ut = await leerUnidadTributariaVigente(c.env.DB, fechaQ, c.get("rawDb") || c.env.DB);
  return c.json({
    ok: true,
    conceptos: CATALOGO_ISLR_1808,
    unidad_tributaria_bs_cent: ut.ut_bs_cent,
    unidad_tributaria_vigente_desde: ut.vigente_desde,
    unidad_tributaria_origen: ut.origen,
    unidad_tributaria_modo: ut.modo,
    unidad_tributaria_moneda: ut.moneda,
    unidad_tributaria_nota: ut.nota,
    sin_tasa_bcv: Boolean(ut.sin_tasa_bcv),
  });
});

// La Unidad Tributaria es un parámetro nacional heredado de la plataforma: solo Súper Admin puede modificarlo (COT 2026 · G.O. Ext. 7.120).
compras.put("/unidad-tributaria", requiereAdmin, async (c) => {
  const u = c.get("usuario");
  const envObj = c.env as unknown as Record<string, unknown>;
  if (!esSuperAdmin(u.rol, u.email, envObj)) {
    return falla(
      c,
      403,
      "La Unidad Tributaria es un parámetro nacional administrado exclusivamente por la plataforma según el COT 2026 (G.O. Ext. 7.120)."
    );
  }
  const b = await leerJson(c);
  const rawDb = c.get("rawDb") || c.env.DB;
  const modoSolicitado = b.modo !== undefined ? String(b.modo).trim().toUpperCase() : "FIJA_BS";
  if (!esModoUtValido(modoSolicitado)) {
    return falla(c, 400, "Modo de Unidad Tributaria inválido (MAYOR_VALOR_BCV, FIJA_BS o INPC_MENSUAL).");
  }
  let valorCent = VALOR_UT_DEFECTO_BS_CENT;
  if (modoSolicitado !== "MAYOR_VALOR_BCV") {
    const parsed = aCentavos(b.valor_bs);
    if (parsed === null || Number.isNaN(parsed) || parsed < 1 || parsed > 100_000_000) {
      return falla(c, 400, "Indica un valor válido de Unidad Tributaria en bolívares (ejemplo: 43,00).");
    }
    valorCent = parsed;
  }
  const vig = texto(b.vigente_desde, 10) || fechaCaracas();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(vig)) {
    return falla(c, 400, "Fecha de vigencia inválida (usa AAAA-MM-DD).");
  }
  const nota = texto(b.nota, 200) || `UT plataforma (${modoSolicitado}) actualizada por ${u.email}`;
  await rawDb
    .prepare(
      `INSERT INTO _mt_parametros_plataforma (clave, vigente_desde, valor, nota, actualizado_en)
       VALUES ('unidad_tributaria_config', ?, ?, ?, datetime('now'))
       ON CONFLICT(clave, vigente_desde) DO UPDATE SET valor = excluded.valor, nota = excluded.nota, actualizado_en = excluded.actualizado_en`
    )
    .bind(vig, JSON.stringify({ modo: modoSolicitado, valor_bs_cent: valorCent }), nota)
    .run();
  await auditar(c, u.id, "UT_ACTUALIZAR", `UT plataforma modo=${modoSolicitado} val=${valorCent} cent (${vig})`);
  const resUt = await leerUnidadTributariaVigente(c.env.DB, vig, rawDb);
  return c.json({
    ok: true,
    unidad_tributaria_bs_cent: resUt.ut_bs_cent,
    unidad_tributaria_vigente_desde: vig,
    unidad_tributaria_modo: resUt.modo,
    unidad_tributaria_moneda: resUt.moneda,
    unidad_tributaria_origen: "PLATAFORMA",
  });
});

compras.get("/", async (c) => {
  const u = c.get("usuario"), envObj = c.env as unknown as Record<string, unknown>;
  const puedeVerCostos = veCostos(u.rol, u.email, envObj) || tiene(u.rol, "informes_contador", u.email, envObj);
  const q = texto(c.req.query("q"), 60), like = `%${comodin(q)}%`;
  const provId = Number(c.req.query("proveedor_id") || 0) || 0;
  const tipoDocFiltro = texto(c.req.query("tipo_documento"), 20).toUpperCase();
  const soloVigentes = c.req.query("solo_vigentes") === "1";

  const conds: string[] = [
    `(? = '' OR proveedor_nombre LIKE ? ESCAPE '\\' OR factura_numero LIKE ? ESCAPE '\\')`,
  ];
  const binds: (string | number)[] = [q, like, like];
  if (provId > 0) {
    conds.push(`proveedor_id = ?`);
    binds.push(provId);
  }
  if (tipoDocFiltro && esTipoDocCompraValido(tipoDocFiltro)) {
    conds.push(`COALESCE(tipo_documento, 'FACTURA') = ?`);
    binds.push(tipoDocFiltro);
  }
  if (soloVigentes) {
    conds.push(`estado = 'REGISTRADA'`);
  }

  const campos = puedeVerCostos
    ? `id, modo, proveedor_id, proveedor_nombre, factura_numero, control_numero, fecha, COALESCE(tipo_documento, 'FACTURA') AS tipo_documento, compra_afectada_id, COALESCE(tipo_credito_fiscal, 'TOTAL') AS tipo_credito_fiscal, planilla_importacion, total_usd, total_bs, estado, renglones_json`
    : `id, modo, proveedor_id, proveedor_nombre, factura_numero, control_numero, fecha, COALESCE(tipo_documento, 'FACTURA') AS tipo_documento, compra_afectada_id, COALESCE(tipo_credito_fiscal, 'TOTAL') AS tipo_credito_fiscal, planilla_importacion, estado, renglones_json`;
  const sql = `SELECT ${campos} FROM compras WHERE ${conds.join(" AND ")} ORDER BY fecha DESC, id DESC LIMIT 100`;
  const { results } = await c.env.DB.prepare(sql).bind(...binds).all<Fila>();
  const lista = results.map(({ renglones_json, ...resto }) => ({
    ...resto,
    tipo_compra: clasificarRenglonesCompra(renglones_json),
  }));
  return c.json({ ok: true, compras: lista });
});

compras.get("/:id", async (c) => {
  const u = c.get("usuario"), envObj = c.env as unknown as Record<string, unknown>;
  const puedeVerCostos = veCostos(u.rol, u.email, envObj) || tiene(u.rol, "informes_contador", u.email, envObj);
  const f = await c.env.DB
    .prepare(`SELECT ${puedeVerCostos ? COLS_COMPRA_CON_COSTO : COLS_COMPRA_SIN_COSTO} FROM compras WHERE id = ?`)
    .bind(idParam(c))
    .first<Fila>();
  if (!f) return falla(c, 404, "Compra no encontrada.");
  const { renglones_json, ...resto } = f;

  let compraAfectada: Fila | null = null;
  if (f.compra_afectada_id) {
    compraAfectada = await c.env.DB
      .prepare(`SELECT id, factura_numero, control_numero, fecha, estado FROM compras WHERE id = ?`)
      .bind(f.compra_afectada_id)
      .first<Fila>()
      .catch(() => null);
  }

  const notasRel = (
    await c.env.DB
      .prepare(
        `SELECT id, COALESCE(tipo_documento, 'FACTURA') AS tipo_documento, factura_numero, fecha, estado${puedeVerCostos ? ", total_usd, total_bs" : ""}
         FROM compras WHERE compra_afectada_id = ? ORDER BY fecha ASC, id ASC`
      )
      .bind(f.id)
      .all<Fila>()
      .catch(() => ({ results: [] as Fila[] }))
  ).results;

  const retenciones = puedeVerCostos
    ? (
        await c.env.DB
          .prepare(
            `SELECT rc.id, rc.modo, rc.compra_id, rc.tipo_impuesto, rc.periodo_ym, rc.correlativo, rc.numero_comprobante, rc.fecha_retencion,
                    rc.proveedor_rif, rc.proveedor_nombre, rc.factura_numero, rc.control_numero, rc.compra_tipo_documento,
                    rc.base_imponible_bs, rc.iva_compra_bs, rc.porcentaje_cent, rc.sustraendo_bs, rc.monto_retenido_bs,
                    rc.concepto_codigo, rc.concepto_descripcion, rc.estado, rc.creado_en, rc.anulado_en, rc.motivo_anulacion,
                    rc.ut_bs_cent, rc.ut_modo, rc.ut_moneda,
                    rc.control_fiscal, rc.fiscal_serial, rc.imprenta_proveedor, rc.imprenta_pdf_url, rc.imprenta_estado, rc.imprenta_error, rc.imprenta_enviado_en,
                    prov.direccion AS proveedor_direccion, prov.email AS proveedor_email, prov.whatsapp AS proveedor_telefono
             FROM retenciones_compras rc
             JOIN compras co ON co.id = rc.compra_id
             LEFT JOIN proveedores prov ON prov.id = co.proveedor_id
             WHERE rc.compra_id = ? ORDER BY rc.id DESC`
          )
          .bind(f.id)
          .all<Fila>()
          .catch(() => ({ results: [] as Fila[] }))
      ).results
    : [];

  if (!puedeVerCostos) {
    return c.json({
      ok: true,
      compra: {
        ...resto,
        tipo_compra: clasificarRenglonesCompra(renglones_json),
        ...(compraAfectada ? { compra_afectada: compraAfectada } : {}),
      },
      renglones: sanitizarRenglonesCompraSinCosto(renglones_json),
      impuestos: [],
      notas_relacionadas: notasRel,
      retenciones: [],
    });
  }
  const { results: impuestosRaw } = await c.env.DB
    .prepare(`SELECT alicuota_cent, base_usd, iva_usd, base_bs, iva_bs, exonerada_usd, exonerada_bs, no_sujeta_usd, no_sujeta_bs FROM compra_impuestos WHERE compra_id = ? ORDER BY alicuota_cent`)
    .bind(f.id)
    .all<Fila>();
  const impuestos = impuestosRaw.map((x) => {
    const exonerada_usd = Number(x.exonerada_usd ?? 0) || 0;
    const exonerada_bs = Number(x.exonerada_bs ?? 0) || 0;
    const no_sujeta_usd = Number(x.no_sujeta_usd ?? 0) || 0;
    const no_sujeta_bs = Number(x.no_sujeta_bs ?? 0) || 0;
    const esCero = Number(x.alicuota_cent) === 0;
    return {
      ...x,
      exenta_usd: esCero ? Math.max(0, Number(x.base_usd ?? 0) - exonerada_usd - no_sujeta_usd) : 0,
      exenta_bs: esCero ? Math.max(0, Number(x.base_bs ?? 0) - exonerada_bs - no_sujeta_bs) : 0,
      exonerada_usd: esCero ? exonerada_usd : 0,
      exonerada_bs: esCero ? exonerada_bs : 0,
      no_sujeta_usd: esCero ? no_sujeta_usd : 0,
      no_sujeta_bs: esCero ? no_sujeta_bs : 0,
    };
  });
  return c.json({
    ok: true,
    compra: {
      ...resto,
      tipo_compra: clasificarRenglonesCompra(renglones_json),
      ...(compraAfectada ? { compra_afectada: compraAfectada } : {}),
    },
    renglones: JSON.parse(renglones_json),
    impuestos,
    notas_relacionadas: notasRel,
    retenciones,
  });
});

compras.post("/", async (c) => {
  const db = c.env.DB, u = c.get("usuario"), b = await leerJson(c), hoy = fechaCaracas();
  const prov = await db.prepare(`SELECT id, rif, nombre FROM proveedores WHERE id = ?`).bind(Number(b.proveedor_id) || 0).first<Fila>();
  if (!prov) return falla(c, 400, "Elige el proveedor.");

  // 4.4 Tipo de documento (FACTURA | NOTA_CREDITO | NOTA_DEBITO) y tratamiento del crédito fiscal (TOTAL | PRORRATA | SIN_DERECHO)
  const tipoDocRaw = texto(b.tipo_documento, 20).toUpperCase();
  if (tipoDocRaw && !esTipoDocCompraValido(tipoDocRaw)) {
    return falla(c, 400, "El tipo de documento de compra debe ser Factura, Nota de Crédito o Nota de Débito.");
  }
  const tipoDocumento: TipoDocCompra = normalizarTipoDocCompra(tipoDocRaw);

  const tipoCredRaw = texto(b.tipo_credito_fiscal, 20).toUpperCase();
  if (tipoCredRaw && !esTipoCreditoFiscalValido(tipoCredRaw)) {
    return falla(c, 400, "El tratamiento del crédito fiscal debe ser TOTAL, PRORRATA o SIN_DERECHO.");
  }
  const tipoCreditoFiscal: TipoCreditoFiscal = normalizarTipoCreditoFiscal(tipoCredRaw);

  const planillaImportacion = texto(b.planilla_importacion, 60) || null;
  const expedienteImportacion = texto(b.expediente_importacion, 60) || null;
  const modo = await modoActual(db);

  let compraAfectadaId: number | null = null;
  if (tipoDocumento !== "FACTURA") {
    const afId = Number(b.compra_afectada_id) || 0;
    if (!afId) {
      return falla(c, 400, `Para registrar una ${tipoDocumento === "NOTA_CREDITO" ? "Nota de Crédito" : "Nota de Débito"} de proveedor debes seleccionar la factura de compra afectada.`);
    }
    const afectada = await db
      .prepare(`SELECT id, proveedor_id, modo, estado, COALESCE(tipo_documento, 'FACTURA') AS tipo_documento, factura_numero FROM compras WHERE id = ?`)
      .bind(afId)
      .first<Fila>();
    if (!afectada) return falla(c, 404, "La factura de compra afectada no existe.");
    if (afectada.estado !== "REGISTRADA") return falla(c, 409, "No se puede emitir una nota sobre una compra anulada.");
    if (afectada.modo !== modo) return falla(c, 409, "La compra afectada pertenece a otro modo (Práctica/Real).");
    if (Number(afectada.proveedor_id) !== Number(prov.id)) return falla(c, 400, "La factura afectada debe pertenecer al mismo proveedor.");
    if (afectada.tipo_documento !== "FACTURA") return falla(c, 400, "Solo se pueden asociar notas de crédito o débito a una factura de compra.");
    compraAfectadaId = Number(afectada.id);
  }

  const factura = texto(b.factura_numero, 40), control = texto(b.control_numero, 40) || null, fecha = texto(b.fecha, 10) || hoy;
  if (!factura) {
    return falla(c, 400, tipoDocumento === "FACTURA" ? "Escribe el número de la factura del proveedor." : "Escribe el número de la nota del proveedor.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha > hoy) return falla(c, 400, "La fecha del documento no es válida (no puede ser futura).");
  const params = await parametrosVigentes(db, hoy), permitidas = (params.iva_alicuotas_cent ?? "0,800,1600,3100").split(",").map(Number), max = Number(params.max_renglones ?? 30);
  const bruto = b.lineas;
  if (!Array.isArray(bruto) || !bruto.length) return falla(c, 400, "Agrega al menos un producto o gasto/servicio.");
  if (bruto.length > max) return falla(c, 400, `Máximo ${max} renglones por compra: divídela en dos.`);

  const esLineaGasto = (x: Record<string, unknown>) => {
    const tipoRaw = texto(x.tipo, 16).toUpperCase();
    if (tipoRaw === "GASTO" || tipoRaw === "SERVICIO") return true;
    const pid = Number(x.producto_id) || 0;
    return !pid && Boolean(texto(x.descripcion, 200));
  };

  const ids = [
    ...new Set(
      bruto
        .map((r) => (r ?? {}) as Record<string, unknown>)
        .filter((x) => !esLineaGasto(x))
        .map((x) => Number(x.producto_id) || 0)
        .filter(Boolean)
    ),
  ];
  const { results: prods } = ids.length
    ? await db.prepare(`SELECT id, nombre, tipo, activo, alicuota_iva, tipo_exencion, controla_stock FROM catalogo WHERE id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all<Fila>()
    : { results: [] as Fila[] };
  const P = new Map(prods.map((p) => [p.id, p]));

  type LineaCompra = {
    tipo: "PRODUCTO" | "GASTO";
    categoria?: string;
    producto_id: number | null;
    descripcion: string;
    cantidad_milli: number;
    costo_usd: number;
    alicuota_cent: number;
    tipo_exencion: TipoExencion;
  };
  const ls: LineaCompra[] = [];
  for (const [n, r] of bruto.entries()) {
    const x = (r ?? {}) as Record<string, unknown>, pos = `Renglón ${n + 1}`;
    const teRaw = texto(x.tipo_exencion, 20).toUpperCase();
    if (esLineaGasto(x)) {
      const desc = texto(x.descripcion, 200);
      if (desc.length < 2) return falla(c, 400, `${pos}: describe el gasto o servicio (ej. Alquiler mensual, Internet, Honorarios).`);
      const catRaw = texto(x.categoria, 24).toUpperCase() || "SERVICIOS";
      if (!SET_CATEGORIAS_GASTO.has(catRaw)) return falla(c, 400, `${pos}: la categoría del gasto no es válida.`);
      const cantEntrada = x.cantidad === undefined || x.cantidad === null || String(x.cantidad).trim() === "" ? "1" : x.cantidad;
      const cant = aCantidadMilli(cantEntrada), costo = aCentavos(x.costo_usd);
      if (cant === null || Number.isNaN(cant)) return falla(c, 400, `${pos}: la cantidad no es válida (ejemplos: 1 o 2,5).`);
      if (!costo || Number.isNaN(costo)) return falla(c, 400, `${pos}: escribe el monto del gasto/servicio en USD (mayor que 0).`);
      const alic = x.alicuota_iva === undefined || x.alicuota_iva === "" || x.alicuota_iva === null
        ? 1600
        : Math.round(Number(x.alicuota_iva) * 100);
      if (!permitidas.includes(alic)) return falla(c, 400, `${pos}: el IVA no es válido.`);
      if (alic === 0 && teRaw && !esTipoExencionValido(teRaw)) return falla(c, 400, `${pos}: la clasificación sin IVA debe ser Exenta, Exonerada o No Sujeta.`);
      const tipo_exencion: TipoExencion = alic === 0 ? normalizarTipoExencion(teRaw) : "EXENTA";
      ls.push({ tipo: "GASTO", categoria: catRaw, producto_id: null, descripcion: desc, cantidad_milli: cant, costo_usd: costo, alicuota_cent: alic, tipo_exencion });
    } else {
      const p = P.get(Number(x.producto_id));
      if (!p || p.tipo !== "PRODUCTO") return falla(c, 400, `${pos}: elige un producto del inventario o cambia la línea a gasto/servicio.`);
      if (!p.activo) return falla(c, 400, `${pos}: «${p.nombre}» está desactivado.`);
      const cant = aCantidadMilli(x.cantidad), costo = aCentavos(x.costo_usd);
      if (cant === null || Number.isNaN(cant)) return falla(c, 400, `${pos}: la cantidad no es válida (ejemplos: 10 o 2,5).`);
      if (!costo || Number.isNaN(costo)) return falla(c, 400, `${pos}: escribe el costo por unidad en USD (mayor que 0).`);
      const alic = x.alicuota_iva === undefined || x.alicuota_iva === "" || x.alicuota_iva === null ? p.alicuota_iva * 100 : Math.round(Number(x.alicuota_iva) * 100);
      if (!permitidas.includes(alic)) return falla(c, 400, `${pos}: el IVA no es válido.`);
      if (alic === 0 && teRaw && !esTipoExencionValido(teRaw)) return falla(c, 400, `${pos}: la clasificación sin IVA debe ser Exenta, Exonerada o No Sujeta.`);
      const tipo_exencion: TipoExencion = alic === 0 ? normalizarTipoExencion(teRaw || p.tipo_exencion) : "EXENTA";
      ls.push({ tipo: "PRODUCTO", producto_id: p.id, descripcion: p.nombre, cantidad_milli: cant, costo_usd: costo, alicuota_cent: alic, tipo_exencion });
    }
  }
  // Tasa BCV de la fecha de la factura del proveedor (la escribe quien registra; si no, la de hoy). Con ella se sacan los montos en Bs del libro de compras.
  const dada = texto(b.tasa_bcv, 20), perfil = await db.prepare(`SELECT tasa_bcv FROM perfil_emisor WHERE id = 1`).first<Fila>();
  const tasa = aTasaE8(dada || String(perfil?.tasa_bcv ?? ""));
  if (!tasa || Number.isNaN(tasa) || tasa <= 0) return falla(c, 400, dada ? "La tasa BCV no es válida (ejemplo: 36,50)." : "Escribe la tasa BCV de la fecha de la factura (o define la de hoy en Ajustes).");
  let overrideTasaCompra = "";
  if (dada && fecha === hoy && modo === "REAL") {
    const envObj = c.env as unknown as Record<string, unknown>;
    const refE8 = perfil?.tasa_bcv ? aTasaE8(perfil.tasa_bcv) : null;
    if (refE8 && !Number.isNaN(refE8) && refE8 > 0) {
      const maxPctRaw = Number(envObj?.MAX_DESVIACION_TASA_PAGO_PCT);
      const tolPct = Number.isFinite(maxPctRaw) && maxPctRaw > 0 && maxPctRaw <= 100 ? maxPctRaw : 5;
      const diffE8 = BigInt(Math.abs(tasa - refE8));
      const baseE8 = BigInt(refE8);
      if (diffE8 * 10000n > baseE8 * BigInt(Math.round(tolPct * 100))) {
        const desv = Number((diffE8 * 10000n) / baseE8) / 100;
        const puedeForzar = tiene(u.rol, "admin", u.email, envObj);
        if (!puedeForzar || !esFlagVerdadero(b.confirmar_tasa_distinta)) {
          return c.json(
            {
              ok: false,
              codigo: "TASA_DISTINTA",
              puede_forzar: puedeForzar,
              desviacion_pct: desv,
              tolerancia_pct: tolPct,
              error: puedeForzar
                ? `La tasa BCV ingresada (${(tasa / 1e8).toFixed(4)}) difiere en ${desv.toFixed(2)}% de la vigente hoy (${(refE8 / 1e8).toFixed(4)}). Confirma explícitamente si deseas registrar la compra con esa tasa.`
                : `La tasa BCV ingresada (${(tasa / 1e8).toFixed(4)}) difiere más de ${tolPct}% de la vigente hoy (${(refE8 / 1e8).toFixed(4)}). Solo un Administrador puede autorizar una tasa distinta.`,
            },
            409
          );
        }
        overrideTasaCompra = `ingresada=${(tasa / 1e8).toFixed(4)} vigente=${(refE8 / 1e8).toFixed(4)} desv=${desv.toFixed(2)}%`;
      }
    }
  }
  let calc;
  try { calc = calcular(ls.map((l) => ({ cantidad_milli: l.cantidad_milli, precio_usd: l.costo_usd, alicuota_cent: l.alicuota_cent, tipo_exencion: l.tipo_exencion })), tasa); }
  catch (e) { return falla(c, 400, (e as Error).message); }
  const renglones = ls.map((l, i) => ({ ...l, monto_usd: calc.renglones[i].monto_usd }));
  const entradas = new Map<number, { cant: number; valor: number }>();
  // Solo las FACTURAS y NOTAS_CREDITO con productos impactan existencias; las NOTAS_DEBITO son recargos monetarios sin duplicar unidades.
  if (tipoDocumento !== "NOTA_DEBITO") {
    for (const r of renglones) {
      if (r.producto_id == null) continue;
      const e = entradas.get(r.producto_id) ?? { cant: 0, valor: 0 };
      e.cant += r.cantidad_milli;
      e.valor += r.monto_usd;
      entradas.set(r.producto_id, e);
    }
  }
  if (await db.prepare(`SELECT id FROM compras WHERE modo = ? AND proveedor_id = ? AND COALESCE(tipo_documento, 'FACTURA') = ? AND factura_numero = ? AND estado = 'REGISTRADA'`).bind(modo, prov.id, tipoDocumento, factura).first())
    return falla(c, 409, "Ya registraste ese documento de este proveedor.");
  const sal = await saldos(db, [...entradas.keys()]);
  if (tipoDocumento === "NOTA_CREDITO") {
    for (const [pid, e] of entradas) {
      const disp = sal.get(pid)?.stock ?? 0;
      if (disp < e.cant) {
        const prod = P.get(pid);
        return falla(c, 409, `No hay existencias suficientes de «${prod?.nombre ?? pid}» para rebajar con esta Nota de Crédito.`);
      }
    }
  }
  const pasos = [db.prepare(
    `INSERT INTO compras (modo, proveedor_id, proveedor_rif, proveedor_nombre, factura_numero, control_numero, fecha,
       tipo_documento, compra_afectada_id, tipo_credito_fiscal, planilla_importacion, expediente_importacion,
       subtotal_usd, iva_usd, total_usd, tasa_e8, subtotal_bs, iva_bs, total_bs, nota, renglones_json, registrado_en, registrado_por)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    modo, prov.id, prov.rif, prov.nombre, factura, control, fecha,
    tipoDocumento, compraAfectadaId, tipoCreditoFiscal, planillaImportacion, expedienteImportacion,
    calc.subtotal_usd, calc.iva_usd, calc.total_usd,
    tasa, calc.subtotal_bs, calc.iva_bs, calc.total_bs, texto(b.nota, 300) || null, JSON.stringify(renglones), new Date().toISOString(), u.id
  )];
  // Base e IVA por alícuota (en USD y en Bs), pegados a la compra recién insertada en este mismo lote
  for (const i of calc.impuestos)
    pasos.push(db.prepare(`INSERT INTO compra_impuestos (compra_id, alicuota_cent, base_usd, iva_usd, base_bs, iva_bs, exonerada_usd, exonerada_bs, no_sujeta_usd, no_sujeta_bs)
      SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM compras WHERE modo = ? AND proveedor_id = ? AND COALESCE(tipo_documento, 'FACTURA') = ? AND factura_numero = ? AND estado = 'REGISTRADA'`)
      .bind(i.alicuota_cent, i.base_usd, i.iva_usd, i.base_bs, i.iva_bs, i.exonerada_usd ?? 0, i.exonerada_bs ?? 0, i.no_sujeta_usd ?? 0, i.no_sujeta_bs ?? 0, modo, prov.id, tipoDocumento, factura));
  for (const [pid, e] of entradas) {
    if (tipoDocumento === "NOTA_CREDITO") {
      pasos.push(
        guardaSaldo(db, pid, sal.get(pid)!),
        movimiento(db, { producto_id: pid, modo, tipo: "AJUSTE", motivo: "GARANTIA", cantidad_milli: -e.cant, valor_usd: -e.valor, compra_ref: [prov.id, factura, modo, tipoDocumento], nota: `NC proveedor ${factura}`, fecha, uid: u.id }),
        costoPromedio(db, pid)
      );
    } else {
      pasos.push(
        guardaSaldo(db, pid, sal.get(pid)!),
        movimiento(db, { producto_id: pid, modo, tipo: "COMPRA", cantidad_milli: e.cant, valor_usd: e.valor, compra_ref: [prov.id, factura, modo, tipoDocumento], fecha, uid: u.id }),
        db.prepare(`UPDATE catalogo SET controla_stock = 1 WHERE id = ?`).bind(pid),
        costoPromedio(db, pid)
      );
    }
  }
  try { await db.batch(pasos); }
  catch (e) {
    if (esUnico(e)) return falla(c, 409, "Ya registraste ese documento de este proveedor.");
    if (CAMBIO.test(String(e))) return falla(c, 409, "Las existencias cambiaron mientras guardabas. Revisa y vuelve a intentarlo.");
    throw e;
  }
  const f = await db.prepare(`SELECT id FROM compras WHERE modo = ? AND proveedor_id = ? AND COALESCE(tipo_documento, 'FACTURA') = ? AND factura_numero = ? AND estado = 'REGISTRADA'`).bind(modo, prov.id, tipoDocumento, factura).first<{ id: number }>();
  const tipoCompra = clasificarRenglonesCompra(JSON.stringify(renglones));
  if (overrideTasaCompra) {
    await auditar(c, u.id, "TASA_COMPRA_DISTINTA_OVERRIDE", `${prov.rif} ${tipoDocumento} ${factura} · ${overrideTasaCompra}`);
  }
  await auditar(c, u.id, "COMPRA_REGISTRAR", `${prov.rif} ${tipoDocumento} ${factura} (${tipoCompra} · ${tipoCreditoFiscal})`);
  return c.json({
    ok: true,
    id: f?.id,
    tipo_documento: tipoDocumento,
    tipo_credito_fiscal: tipoCreditoFiscal,
    tipo_compra: tipoCompra,
    activados: tipoDocumento === "FACTURA" ? prods.filter((p) => !p.controla_stock).map((p) => p.nombre) : [],
  });
});

async function intentarEmitirRetencionImprenta(
  db: D1Database,
  envObj: Record<string, unknown>,
  retId: number
): Promise<{ ok: boolean; retencion: Fila | null; error?: string }> {
  const ret = await db
    .prepare(
      `SELECT rc.*, co.fecha AS compra_fecha, co.total_bs AS compra_total_bs, co.subtotal_bs AS compra_subtotal_bs,
              COALESCE(co.tipo_credito_fiscal, 'TOTAL') AS compra_tipo_credito_fiscal,
              (SELECT ca.factura_numero FROM compras ca WHERE ca.id = co.compra_afectada_id) AS compra_factura_afectada,
              prov.email AS proveedor_email, prov.direccion AS proveedor_direccion, prov.whatsapp AS proveedor_telefono
       FROM retenciones_compras rc
       JOIN compras co ON co.id = rc.compra_id
       LEFT JOIN proveedores prov ON prov.id = co.proveedor_id
       WHERE rc.id = ?`
    )
    .bind(retId)
    .first<Fila>();
  if (!ret) return { ok: false, retencion: null, error: "Comprobante de retención no encontrado." };

  const impsRes = await db
    .prepare(`SELECT alicuota_cent, base_bs, iva_bs FROM compra_impuestos WHERE compra_id = ? ORDER BY iva_bs DESC`)
    .bind(ret.compra_id)
    .all<{ alicuota_cent: number; base_bs: number; iva_bs: number }>()
    .catch(() => ({ results: [] as { alicuota_cent: number; base_bs: number; iva_bs: number }[] }));

  const montoExentoBs = impsRes.results
    .filter((x) => Number(x.alicuota_cent) === 0)
    .reduce((s, x) => s + (Number(x.base_bs ?? 0) || 0), 0);
  const baseGravadaBs = impsRes.results
    .filter((x) => Number(x.alicuota_cent) > 0)
    .reduce((s, x) => s + (Number(x.base_bs ?? 0) || 0), 0);
  const alicPrincipal = impsRes.results.find((x) => Number(x.alicuota_cent) > 0)?.alicuota_cent ?? 1600;
  const sinDerechoBs =
    ret.compra_tipo_credito_fiscal === "SIN_DERECHO"
      ? Number(ret.compra_subtotal_bs ?? 0) || 0
      : montoExentoBs;

  const esRetIva = ret.tipo_impuesto !== "ISLR";
  const pctRetCent = Math.max(0, Math.round(Number(ret.porcentaje_cent ?? 0) || 0));
  const totalRetenidoBs = Math.max(0, Math.round(Number(ret.monto_retenido_bs ?? 0) || 0));
  let detallesRetIva:
    | {
        monto_total_bs: number;
        monto_exento_bs: number;
        base_imponible_bs: number;
        alicuota_iva_cent: number;
        monto_iva_bs: number;
        monto_retenido_bs: number;
      }[]
    | undefined;
  if (esRetIva && impsRes.results.length > 1) {
    detallesRetIva = impsRes.results.map((banda) => {
      const alic = Math.max(0, Math.round(Number(banda.alicuota_cent ?? 0) || 0));
      const base = Math.max(0, Math.round(Number(banda.base_bs ?? 0) || 0));
      const iva = Math.max(0, Math.round(Number(banda.iva_bs ?? 0) || 0));
      if (alic === 0) {
        return {
          monto_total_bs: base,
          monto_exento_bs: base,
          base_imponible_bs: 0,
          alicuota_iva_cent: 0,
          monto_iva_bs: 0,
          monto_retenido_bs: 0,
        };
      }
      const retenido = Math.floor((iva * pctRetCent + 5000) / 10000);
      return {
        monto_total_bs: base + iva,
        monto_exento_bs: 0,
        base_imponible_bs: base,
        alicuota_iva_cent: alic,
        monto_iva_bs: iva,
        monto_retenido_bs: retenido,
      };
    });
    const sumaRet = detallesRetIva.reduce((s, d) => s + d.monto_retenido_bs, 0);
    const diffRet = totalRetenidoBs - sumaRet;
    if (diffRet !== 0) {
      const idxMayor = detallesRetIva.findIndex((d) => d.alicuota_iva_cent > 0 && d.monto_iva_bs > 0);
      if (idxMayor >= 0) {
        detallesRetIva[idxMayor].monto_retenido_bs = Math.max(0, detallesRetIva[idxMayor].monto_retenido_bs + diffRet);
      }
    }
  }

  const resImp = await emitirRetencionImprentaDigital(db, envObj, {
    retencion_id: Number(ret.id),
    tipo_retencion: ret.tipo_impuesto === "ISLR" ? "ISLR" : "IVA",
    numero_comprobante: String(ret.numero_comprobante),
    fecha_emision: String(ret.fecha_retencion),
    sujeto_rif: String(ret.proveedor_rif),
    sujeto_nombre: String(ret.proveedor_nombre),
    sujeto_email: ret.proveedor_email ?? null,
    sujeto_direccion: ret.proveedor_direccion ?? null,
    sujeto_telefono: ret.proveedor_telefono ?? null,
    compra_fecha: String(ret.compra_fecha || ret.fecha_retencion),
    compra_tipo_documento: String(ret.compra_tipo_documento || "FACTURA"),
    compra_numero: String(ret.factura_numero),
    compra_control: ret.control_numero ?? null,
    compra_factura_afectada: ret.compra_factura_afectada ?? null,
    compra_serie: null,
    monto_total_bs: Number(ret.compra_total_bs ?? 0) || 0,
    monto_exento_bs: montoExentoBs,
    compra_sin_derecho_bs: sinDerechoBs,
    base_imponible_bs: esRetIva && montoExentoBs > 0 && baseGravadaBs > 0 ? baseGravadaBs : Number(ret.base_imponible_bs ?? 0) || 0,
    alicuota_iva_cent: Number(alicPrincipal) || 1600,
    porcentaje_retencion_cent: Number(ret.porcentaje_cent ?? 0) || 0,
    monto_iva_bs: Number(ret.iva_compra_bs ?? 0) || 0,
    sustraendo_bs: Number(ret.sustraendo_bs ?? 0) || 0,
    monto_retenido_bs: Number(ret.monto_retenido_bs ?? 0) || 0,
    codigo_concepto: ret.concepto_codigo ?? null,
    concepto_pago: ret.concepto_descripcion ?? null,
    ...(detallesRetIva ? { detalles: detallesRetIva } : {}),
  });

  const enviadoEn = new Date().toISOString();
  if (resImp.ok && resImp.control_fiscal) {
    await db
      .prepare(
        `UPDATE retenciones_compras
         SET control_fiscal = ?, fiscal_serial = ?, imprenta_proveedor = ?, imprenta_pdf_url = ?,
             imprenta_estado = 'EMITIDA_OK', imprenta_error = NULL, imprenta_enviado_en = ?
         WHERE id = ? AND estado = 'VIGENTE'`
      )
      .bind(
        resImp.control_fiscal,
        resImp.fiscal_serial,
        resImp.proveedor || resImp.proveedor_tipo,
        resImp.pdf_url,
        enviadoEn,
        retId
      )
      .run();
  } else {
    await db
      .prepare(
        `UPDATE retenciones_compras
         SET imprenta_proveedor = ?, imprenta_estado = 'PENDIENTE', imprenta_error = ?, imprenta_enviado_en = ?
         WHERE id = ? AND estado = 'VIGENTE'`
      )
      .bind(
        resImp.proveedor || resImp.proveedor_tipo || null,
        String(resImp.error || "No se pudo obtener respuesta de la Imprenta Digital.").slice(0, 280),
        enviadoEn,
        retId
      )
      .run();
  }

  const actualizada = await db
    .prepare(
      `SELECT id, modo, compra_id, tipo_impuesto, periodo_ym, correlativo, numero_comprobante, fecha_retencion,
              proveedor_rif, proveedor_nombre, factura_numero, control_numero, compra_tipo_documento,
              base_imponible_bs, iva_compra_bs, porcentaje_cent, sustraendo_bs, monto_retenido_bs,
              concepto_codigo, concepto_descripcion, estado, creado_en,
              control_fiscal, fiscal_serial, imprenta_proveedor, imprenta_pdf_url, imprenta_estado, imprenta_error, imprenta_enviado_en
       FROM retenciones_compras WHERE id = ?`
    )
    .bind(retId)
    .first<Fila>();

  return { ok: Boolean(resImp.ok && resImp.control_fiscal), retencion: actualizada, error: resImp.error };
}

// ---------------------------------------------------------------- 4.3 Agente de Retención en Compras (IVA 75%/100% SPE e ISLR Decreto 1.808)
compras.post("/:id/retenciones", async (c) => {
  const db = c.env.DB, id = idParam(c), u = c.get("usuario"), b = await leerJson(c), hoy = fechaCaracas();
  const envObj = c.env as unknown as Record<string, unknown>;
  const tipoImp = texto(b.tipo_impuesto, 10).toUpperCase();
  if (tipoImp !== "IVA" && tipoImp !== "ISLR") {
    return falla(c, 400, "El tipo de retención debe ser IVA o ISLR.");
  }

  const tipoContrib = await leerTipoContribuyente(db);
  const reglas = reglasRegimen(tipoContrib);
  if (tipoImp === "IVA" && !reglas.practicaRetencionIva) {
    return falla(c, 403, `Solo los Contribuyentes Especiales (SPE) designados por el SENIAT pueden practicar Retenciones de IVA a proveedores. Tu negocio es Contribuyente ${reglas.etiquetaCorta}.`);
  }
  if (tipoImp === "ISLR" && !reglas.practicaRetencionIslr) {
    return falla(c, 403, `Tu régimen fiscal (${reglas.etiquetaCorta}) no está habilitado como agente de retención de ISLR en compras.`);
  }

  const co = await db
    .prepare(
      `SELECT id, modo, estado, proveedor_rif, proveedor_nombre, factura_numero, control_numero, fecha,
              COALESCE(tipo_documento, 'FACTURA') AS tipo_documento, tasa_e8, subtotal_bs, iva_bs, total_bs
       FROM compras WHERE id = ?`
    )
    .bind(id)
    .first<Fila>();
  if (!co) return falla(c, 404, "Compra no encontrada.");
  if (co.estado !== "REGISTRADA") return falla(c, 409, "No se puede practicar retención sobre una compra anulada.");
  if (co.tasa_e8 == null) return falla(c, 400, "Esta compra no tiene tasa BCV ni montos en bolívares.");

  const fechaRet = texto(b.fecha_retencion, 10) || hoy;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaRet) || fechaRet > hoy) {
    return falla(c, 400, "La fecha de la retención no es válida (no puede ser futura).");
  }
  if (fechaRet < String(co.fecha)) {
    return falla(c, 400, "La fecha del comprobante de retención no puede ser anterior a la fecha de la factura de compra.");
  }

  // Evitar duplicar retención vigente del mismo impuesto sobre la misma compra
  const dup = await db
    .prepare(`SELECT id, numero_comprobante FROM retenciones_compras WHERE compra_id = ? AND tipo_impuesto = ? AND estado = 'VIGENTE'`)
    .bind(id, tipoImp)
    .first<Fila>();
  if (dup) {
    return falla(c, 409, `Esta compra ya tiene un comprobante vigente de retención de ${tipoImp} (N.º ${dup.numero_comprobante}).`);
  }

  let porcentajeCent = 0;
  let sustraendoBs = 0;
  let montoRetenidoBs = 0;
  let conceptoCodigo: string | null = null;
  let conceptoDescripcion: string | null = null;
  let utBsCentAplicada: number | null = null;
  let utModoAplicado: string | null = null;
  let utMonedaAplicada: string | null = null;

  if (tipoImp === "IVA") {
    const ivaBs = Number(co.iva_bs ?? 0) || 0;
    if (ivaBs <= 0) return falla(c, 400, "Esta compra no tiene IVA gravado en bolívares para retener.");
    const pctNum = Number(b.porcentaje);
    if (pctNum !== 75 && pctNum !== 100) {
      return falla(c, 400, "El porcentaje de retención de IVA debe ser 75% o 100% (Providencia SENIAT SNAT/2025/000054).");
    }
    porcentajeCent = pctNum * 100;
    montoRetenidoBs = redondear(ivaBs, porcentajeCent, 10000);
    if (montoRetenidoBs <= 0) return falla(c, 400, "El monto de IVA a retener debe ser mayor que Bs. 0,00.");
  } else {
    const baseBs = Number(co.subtotal_bs ?? 0) || 0;
    if (baseBs <= 0) return falla(c, 400, "Esta compra no tiene base imponible en bolívares para retener ISLR.");

    const codRaw = texto(b.concepto_codigo, 10).toUpperCase().replace(/[^A-Z0-9]/g, "");
    const itemCat = buscarConceptoIslr1808(codRaw);
    const esPj = esProveedorPersonaJuridica(co.proveedor_rif);
    const codOficial = itemCat ? codigoIslrSegunPersona(itemCat, esPj) : "";

    if (b.validar_catalogo === true && !itemCat) {
      return falla(c, 400, "El código de concepto ISLR no existe en el catálogo Decreto 1.808.");
    }

    const pctRawStr = String(b.porcentaje ?? "").trim();
    const pctCentLeido = pctRawStr === "" && itemCat
      ? (esPj ? itemCat.porcentaje_pj : itemCat.porcentaje_pn) * 100
      : aCentavos(pctRawStr);
    if (pctCentLeido === null || Number.isNaN(pctCentLeido) || pctCentLeido < 100 || pctCentLeido > 3400) {
      return falla(c, 400, "El porcentaje de retención de ISLR debe estar entre 1% y 34% (Decreto 1.808).");
    }
    porcentajeCent = pctCentLeido;
    if (itemCat && b.validar_catalogo !== false && b.porcentaje_manual !== true) {
      const pctEsperado = (esPj ? itemCat.porcentaje_pj : itemCat.porcentaje_pn) * 100;
      if (porcentajeCent !== pctEsperado) {
        return falla(
          c,
          400,
          `Según el catálogo Decreto 1.808 para el código ${codOficial} (${esPj ? "Persona Jurídica" : "Persona Natural"}), el porcentaje esperado es ${pctEsperado / 100}%.`
        );
      }
    }

    const utInfo = await leerUnidadTributariaVigente(db, fechaRet, c.get("rawDb") || db);
    utBsCentAplicada = utInfo.ut_bs_cent;
    utModoAplicado = utInfo.modo;
    utMonedaAplicada = utInfo.moneda;

    const sustRaw = b.sustraendo_bs;
    const usarAutoSust = b.usar_sustraendo_auto === true || String(sustRaw ?? "").trim().toLowerCase() === "auto";
    if (usarAutoSust) {
      const aplicaSustraendo = !esPj && (itemCat ? itemCat.sustraendo_pn : true);
      if (aplicaSustraendo) {
        sustraendoBs = calcularSustraendoIslrBsCent(utInfo.ut_bs_cent, porcentajeCent);
      } else {
        sustraendoBs = 0;
      }
    } else if (sustRaw !== undefined && sustRaw !== null && String(sustRaw).trim() !== "") {
      const parsedSust = aCentavos(sustRaw);
      if (parsedSust === null || Number.isNaN(parsedSust) || parsedSust < 0) {
        return falla(c, 400, "El sustraendo en bolívares no es válido (ejemplo: 120,50).");
      }
      sustraendoBs = parsedSust;
    }
    const brutoRet = redondear(baseBs, porcentajeCent, 10000);
    if (sustraendoBs >= brutoRet) {
      const fmtBs = (cent: number) => {
        const neg = cent < 0 ? "-" : "";
        const abs = Math.trunc(Math.abs(cent));
        const ent = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
        return `${neg}${ent},${String(abs % 100).padStart(2, "0")}`;
      };
      return falla(
        c,
        400,
        `El sustraendo (Bs. ${fmtBs(sustraendoBs)}) no puede ser igual o mayor al impuesto retenido bruto (Bs. ${fmtBs(brutoRet)}). Revisa la Unidad Tributaria vigente o consulta con tu contador.`
      );
    }
    montoRetenidoBs = brutoRet - sustraendoBs;

    conceptoCodigo = codOficial || codRaw || (esPj ? "055" : "053");
    conceptoDescripcion = texto(b.concepto_descripcion, 160) || itemCat?.concepto || "Retención ISLR Decreto 1.808";
  }

  const periodoYm = fechaRet.slice(0, 7); // AAAA-MM
  const prefijoYm = periodoYm.replace("-", ""); // AAAAMM
  const claveCont = `RET_${tipoImp}_COMPRA:${co.modo}:${prefijoYm}`;
  const ahoraIso = new Date().toISOString();

  // Correlativo atómico legal SENIAT AAAAMMSSSSSSSS dentro del mismo db.batch()
  const pasos = [
    db.prepare(`INSERT INTO contadores (clave, valor) VALUES (?, 1) ON CONFLICT(clave) DO UPDATE SET valor = valor + 1`).bind(claveCont),
    db
      .prepare(
        `INSERT INTO retenciones_compras (
           modo, compra_id, tipo_impuesto, periodo_ym, correlativo, numero_comprobante, fecha_retencion,
           proveedor_rif, proveedor_nombre, factura_numero, control_numero, compra_tipo_documento,
           base_imponible_bs, iva_compra_bs, porcentaje_cent, sustraendo_bs, monto_retenido_bs,
           concepto_codigo, concepto_descripcion, ut_bs_cent, ut_modo, ut_moneda, estado, creado_en, creado_por
         )
         VALUES (
           ?, ?, ?, ?,
           (SELECT valor FROM contadores WHERE clave = ?),
           ? || printf('%08d', (SELECT valor FROM contadores WHERE clave = ?)),
           ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'VIGENTE', ?, ?
         )`
      )
      .bind(
        co.modo, co.id, tipoImp, periodoYm,
        claveCont,
        prefijoYm, claveCont,
        fechaRet, co.proveedor_rif, co.proveedor_nombre, co.factura_numero, co.control_numero ?? null, co.tipo_documento,
        Number(co.subtotal_bs ?? 0), Number(co.iva_bs ?? 0), porcentajeCent, sustraendoBs, montoRetenidoBs,
        conceptoCodigo, conceptoDescripcion, utBsCentAplicada, utModoAplicado, utMonedaAplicada, ahoraIso, u.id
      ),
  ];

  try {
    await db.batch(pasos);
  } catch (e) {
    if (esUnico(e)) {
      return falla(c, 409, `Esta compra ya tiene un comprobante vigente de retención de ${tipoImp}.`);
    }
    throw e;
  }
  let creada = await db
    .prepare(
      `SELECT id, modo, compra_id, tipo_impuesto, periodo_ym, correlativo, numero_comprobante, fecha_retencion,
              proveedor_rif, proveedor_nombre, factura_numero, control_numero, compra_tipo_documento,
              base_imponible_bs, iva_compra_bs, porcentaje_cent, sustraendo_bs, monto_retenido_bs,
              concepto_codigo, concepto_descripcion, ut_bs_cent, ut_modo, ut_moneda, estado, creado_en,
              control_fiscal, fiscal_serial, imprenta_proveedor, imprenta_pdf_url, imprenta_estado, imprenta_error, imprenta_enviado_en
       FROM retenciones_compras WHERE compra_id = ? AND tipo_impuesto = ? AND estado = 'VIGENTE' ORDER BY id DESC LIMIT 1`
    )
    .bind(co.id, tipoImp)
    .first<Fila>();

  const perfilMedio = await db
    .prepare(`SELECT medio_facturacion FROM perfil_emisor WHERE id = 1`)
    .first<{ medio_facturacion?: string }>()
    .catch(() => null);
  let imprentaAviso: string | null = null;
  if (creada && puedeInvocarImprentaDigital(perfilMedio?.medio_facturacion, String(co.modo))) {
    try {
      const resImp = await intentarEmitirRetencionImprenta(db, envObj, Number(creada.id));
      if (resImp.retencion) creada = resImp.retencion;
      if (resImp.ok && creada?.control_fiscal) {
        await auditar(c, u.id, "RETENCION_IMPRENTA_AUTO", `${tipoImp} ${creada.numero_comprobante} -> ${creada.control_fiscal}`).catch(() => {});
      } else if (resImp.error) {
        imprentaAviso = resImp.error;
      }
    } catch (e) {
      console.error("[retencion] imprenta:", e);
      imprentaAviso = "El comprobante se registró localmente, pero ocurrió un error al comunicarse con la Imprenta Digital. Puedes reintentar luego.";
    }
  }

  await auditar(
    c,
    u.id,
    "RETENCION_COMPRA_EMITIR",
    `${tipoImp} ${creada?.numero_comprobante} · Compra ${co.factura_numero} (${co.proveedor_rif}) · Bs ${(montoRetenidoBs / 100).toFixed(2)}`
  );
  return c.json({ ok: true, retencion: creada, ...(imprentaAviso ? { imprenta_aviso: imprentaAviso } : {}) });
});

compras.post("/retenciones/:retId/imprenta-reintentar", async (c) => {
  const db = c.env.DB, retId = Number(c.req.param("retId")) || 0, u = c.get("usuario");
  const envObj = c.env as unknown as Record<string, unknown>;
  const ret = await db
    .prepare(`SELECT id, modo, estado, tipo_impuesto, numero_comprobante, control_fiscal FROM retenciones_compras WHERE id = ?`)
    .bind(retId)
    .first<Fila>();
  if (!ret) return falla(c, 404, "Comprobante de retención no encontrado.");
  if (ret.estado !== "VIGENTE") return falla(c, 409, "No se puede timbrar un comprobante anulado.");
  if (ret.control_fiscal) return falla(c, 409, "Este comprobante ya cuenta con número de control de Imprenta Digital.");
  const perfilMedio = await db
    .prepare(`SELECT medio_facturacion FROM perfil_emisor WHERE id = 1`)
    .first<{ medio_facturacion?: string }>()
    .catch(() => null);
  if (!puedeInvocarImprentaDigital(perfilMedio?.medio_facturacion, String(ret.modo))) {
    return falla(c, 409, "El reintento ante Imprenta Digital solo aplica en modo REAL con modalidad Imprenta Digital.");
  }

  const resImp = await intentarEmitirRetencionImprenta(db, envObj, retId);
  if (!resImp.ok || !resImp.retencion?.control_fiscal) {
    return c.json(
      {
        ok: false,
        error: resImp.error || "No se pudo obtener respuesta de la Imprenta Digital.",
        retencion: resImp.retencion,
      },
      502
    );
  }
  await auditar(c, u.id, "RETENCION_IMPRENTA_REINTENTO", `${ret.tipo_impuesto} ${ret.numero_comprobante} -> ${resImp.retencion.control_fiscal}`).catch(() => {});
  return c.json({ ok: true, retencion: resImp.retencion });
});

compras.get("/retenciones/:retId/imprenta-pdf", async (c) => {
  const db = c.env.DB, retId = Number(c.req.param("retId")) || 0, envObj = c.env as unknown as Record<string, unknown>;
  const ret = await db
    .prepare(`SELECT id, modo, tipo_impuesto, numero_comprobante, control_fiscal, imprenta_proveedor, imprenta_pdf_url FROM retenciones_compras WHERE id = ?`)
    .bind(retId)
    .first<Fila>();
  if (!ret) return falla(c, 404, "Comprobante de retención no encontrado.");
  if (ret.modo !== "REAL" || !ret.control_fiscal) {
    return falla(c, 409, "El PDF oficial de Imprenta Digital solo está disponible para retenciones reales selladas.");
  }
  const provTipo = /factory\s*hka|tfhka/i.test(String(ret.imprenta_proveedor || "")) ? PROVEEDOR_TFHKA : null;
  const pdfRes = await obtenerPdfOficialPorUrlOImprenta(db, envObj, {
    tipo_documento: ret.tipo_impuesto === "ISLR" ? "RETENCION_ISLR" : "RETENCION_IVA",
    numero_documento: String(ret.numero_comprobante),
    pdf_url: ret.imprenta_pdf_url ?? null,
    proveedor_tipo: provTipo,
    filenameDefecto: `Retencion-${ret.tipo_impuesto}-${ret.numero_comprobante}-Oficial.pdf`,
  });
  if (!pdfRes.ok) {
    return falla(c, (pdfRes.status === 404 ? 404 : 502) as 404 | 502, pdfRes.error);
  }
  const disp = c.req.query("descarga") === "1" ? "attachment" : "inline";
  return new Response(new Uint8Array(pdfRes.bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${disp}; filename="${pdfRes.filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

compras.post("/retenciones/:retId/anular", requiereAdmin, async (c) => {
  const db = c.env.DB, retId = Number(c.req.param("retId")) || 0, u = c.get("usuario"), hoy = fechaCaracas();
  const envObj = c.env as unknown as Record<string, unknown>;
  const motivo = texto((await leerJson(c)).motivo, 200);
  if (motivo.length < 5) return falla(c, 400, "Escribe el motivo de la anulación (mínimo 5 letras).");

  const ret = await db
    .prepare(`SELECT id, modo, tipo_impuesto, numero_comprobante, fecha_retencion, estado, control_fiscal FROM retenciones_compras WHERE id = ?`)
    .bind(retId)
    .first<Fila>();
  if (!ret) return falla(c, 404, "Comprobante de retención no encontrado.");

  const ev = evaluarAnulacionRetencionCompra(ret, hoy);
  if (!ev.permitida) {
    return c.json({ ok: false, codigo: ev.codigo, error: ev.motivo }, 409);
  }

  await db
    .prepare(`UPDATE retenciones_compras SET estado = 'ANULADA', anulado_en = ?, anulado_por = ?, motivo_anulacion = ? WHERE id = ? AND estado = 'VIGENTE'`)
    .bind(new Date().toISOString(), u.id, motivo, retId)
    .run();

  let imprentaAnulacion: { ok: boolean; error?: string } | null = null;
  if (ret.modo === "REAL" && ret.control_fiscal) {
    const resAnul = await anularRetencionImprentaDigital(db, envObj, {
      retencion_id: retId,
      tipo_retencion: ret.tipo_impuesto === "ISLR" ? "ISLR" : "IVA",
      numero_comprobante: String(ret.numero_comprobante),
      control_fiscal: String(ret.control_fiscal),
      motivo,
    });
    if (!resAnul.omitido) {
      imprentaAnulacion = { ok: resAnul.ok, ...(resAnul.error ? { error: resAnul.error } : {}) };
    }
  }

  await auditar(c, u.id, "RETENCION_COMPRA_ANULAR", `${ret.tipo_impuesto} ${ret.numero_comprobante}: ${motivo}`);
  return c.json({ ok: true, ...(imprentaAnulacion ? { imprenta_anulacion: imprentaAnulacion } : {}) });
});

compras.post("/:id/anular", requiereAdmin, async (c) => {
  const db = c.env.DB, id = idParam(c), u = c.get("usuario"), motivo = texto((await leerJson(c)).motivo, 200);
  if (motivo.length < 5) return falla(c, 400, "Escribe el motivo de la anulación (mínimo 5 letras).");
  const co = await db
    .prepare(`SELECT id, estado, modo, fecha, COALESCE(tipo_documento, 'FACTURA') AS tipo_documento FROM compras WHERE id = ?`)
    .bind(id)
    .first<Fila>();
  if (!co) return falla(c, 404, "Compra no encontrada.");
  const tipoContrib = await leerTipoContribuyente(db);
  const evalAnul = evaluarAnulacionCompra(co, { fechaActualCaracas: fechaCaracas(), tipoContribuyente: tipoContrib });
  if (!evalAnul.permitida) {
    return c.json({ ok: false, codigo: evalAnul.codigo, error: evalAnul.motivo }, 409);
  }

  // Impedir anulación si existen retenciones vigentes o notas NC/ND vigentes vinculadas
  const [retVig, notasVig] = await Promise.all([
    db.prepare(`SELECT COUNT(*) AS n FROM retenciones_compras WHERE compra_id = ? AND estado = 'VIGENTE'`).bind(id).first<{ n: number }>(),
    db.prepare(`SELECT COUNT(*) AS n FROM compras WHERE compra_afectada_id = ? AND estado = 'REGISTRADA'`).bind(id).first<{ n: number }>(),
  ]);
  if ((retVig?.n ?? 0) > 0) {
    return falla(c, 409, "Esta compra tiene comprobantes de retención vigentes. Anula primero las retenciones asociadas.");
  }
  if ((notasVig?.n ?? 0) > 0) {
    return falla(c, 409, "Esta compra tiene Notas de Crédito o Débito vigentes asociadas. Anúlalas primero.");
  }

  const { results: movs } = await db.prepare(`SELECT m.id, m.producto_id, m.cantidad_milli, m.valor_usd, c.nombre FROM movimientos_stock m JOIN catalogo c ON c.id = m.producto_id
    WHERE m.compra_id = ? AND m.tipo = 'COMPRA'`).bind(id).all<Fila>();
  const pids = movs.map((m) => m.producto_id), sal = await saldos(db, pids);
  const { results: ult } = pids.length
    ? await db.prepare(`SELECT producto_id, MAX(id) AS ultimo FROM movimientos_stock WHERE producto_id IN (${pids.map(() => "?").join(",")}) GROUP BY producto_id`).bind(...pids).all<Fila>()
    : { results: [] as Fila[] };
  for (const m of movs) {
    if (ult.find((x) => x.producto_id === m.producto_id)?.ultimo !== m.id || sal.get(m.producto_id)!.stock < m.cantidad_milli)
      return falla(c, 409, `Después de esta compra hubo otros movimientos de «${m.nombre}»: no se puede anular. Corrígelo con un ajuste.`);
  }
  const pasos = [
    db.prepare(`INSERT INTO verificaciones (ok) SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM compras WHERE id = ? AND estado = 'REGISTRADA')`).bind(id),
    db.prepare(`UPDATE compras SET estado = 'ANULADA', anulado_en = ?, anulado_por = ?, motivo_anulacion = ? WHERE id = ? AND estado = 'REGISTRADA'`).bind(new Date().toISOString(), u.id, motivo, id),
  ];
  const modo = String(co.modo || (await modoActual(db))), fecha = fechaCaracas();
  for (const m of movs)
    pasos.push(guardaSaldo(db, m.producto_id, sal.get(m.producto_id)!),
      movimiento(db, { producto_id: m.producto_id, modo, tipo: "ANULACION_COMPRA", cantidad_milli: -m.cantidad_milli, valor_usd: -m.valor_usd, compra_id: id, nota: "Compra anulada", fecha, uid: u.id }),
      costoPromedio(db, m.producto_id));
  try { await db.batch(pasos); }
  catch (e) { if (CAMBIO.test(String(e))) return falla(c, 409, "La compra o las existencias cambiaron mientras anulabas. Revisa y vuelve a intentarlo."); throw e; }
  await auditar(c, u.id, "COMPRA_ANULAR", `${id}: ${motivo}`);
  return c.json({ ok: true });
});

export default compras;
