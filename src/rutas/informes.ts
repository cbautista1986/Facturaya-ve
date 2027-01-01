// Módulo INFORMES (Fase 6 + IGTF y Notas de Crédito): libros de ventas y compras, resumen mensual de IVA, ganancias, por cobrar, inventario valorizado: /api/informes
// SOLO LECTURA: ningún informe escribe en la base. Todo sale de los mismos datos que ya guardan los demás módulos.
import { Hono } from "hono";
import { redondear } from "../../public/dinero.js";
import { PAGADO, auditar, falla, fechaCaracas, leerJson, modoActual, requiereSesion, texto, type Ctx, type Env } from "../comun";
import { enviarCierreMensualInquilino } from "../tasa-bcv";
import { leerTipoContribuyente } from "../regimen";
import { veCostos } from "../permisos";
import { esModoPlanFree } from "../seguridad";
import {
  aplicarProrrataCreditoBs,
  calcularProrrataIva,
  expandirFilasTxtRetencionIvaPorAlicuota,
  generarTxtRetencionIvaSeniat,
  generarXmlRetencionIslrSeniat,
  sumarBasesUnicasPorFactura,
} from "../reglas-fiscales";

export const MAX_DIAS_INFORME_FREE = 62;
export const MAX_FILAS_INFORME_FREE = 400;
export const MAX_FILAS_POR_COBRAR_FREE = 300;

const informes = new Hono<Env>();
informes.use("*", requiereSesion);
type Fila = Record<string, any>;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const fechaValida = (f: string) => FECHA.test(f) && new Date(`${f}T12:00:00Z`).toISOString().slice(0, 10) === f;

function rango(c: Ctx, opts?: { permitirAnioEnFree?: boolean }): { desde: string; hasta: string } | string {
  const hoy = fechaCaracas();
  const desde = c.req.query("desde") ?? `${hoy.slice(0, 8)}01`, hasta = c.req.query("hasta") ?? hoy;
  if (!fechaValida(desde) || !fechaValida(hasta)) return "Las fechas deben tener la forma AAAA-MM-DD.";
  if (desde > hasta) return "La fecha «desde» no puede ser posterior a «hasta».";
  const dias = Math.round((Date.parse(hasta) - Date.parse(desde)) / 86400000);
  if (dias > 366) return "El periodo no puede pasar de un año.";
  const envObj = c.env as unknown as Record<string, unknown>;
  if (!opts?.permitirAnioEnFree && esModoPlanFree(envObj) && dias > MAX_DIAS_INFORME_FREE) {
    return `En Plan Free el periodo máximo para este informe es de ${MAX_DIAS_INFORME_FREE} días (2 meses). Acorta el rango de fechas o consulta mes a mes.`;
  }
  return { desde, hasta };
}
const suma = (xs: Fila[], k: string) => xs.reduce((s, x) => s + (x[k] ?? 0), 0);

// ---------------------------------------------------------------- libro de ventas (facturas, notas de crédito y retenciones de IVA, montos legales en Bs)
informes.get("/ventas", async (c) => {
  const r = rango(c); if (typeof r === "string") return falla(c, 400, r);
  const envObj = c.env as unknown as Record<string, unknown>;
  const enFree = esModoPlanFree(envObj);
  const pagRaw = c.req.query("pagina");
  const limRaw = c.req.query("limite");
  const paginado = pagRaw !== undefined && pagRaw !== "";
  const pagina = paginado ? Math.max(1, Math.floor(Number(pagRaw) || 1)) : 1;
  const limite = paginado ? Math.max(1, Math.min(MAX_FILAS_INFORME_FREE, Math.floor(Number(limRaw) || 250))) : MAX_FILAS_INFORME_FREE;
  const offset = (pagina - 1) * limite;
  const limiteSql = paginado ? ` LIMIT ${limite + 1} OFFSET ${offset}` : (enFree ? ` LIMIT ${MAX_FILAS_INFORME_FREE + 1}` : "");
  const modo = await modoActual(c.env.DB), db = c.env.DB;
  const impSql = paginado
    ? `SELECT i.documento_id, i.alicuota_cent, i.base_bs, i.iva_bs, COALESCE(i.exonerada_bs, 0) AS exonerada_bs, COALESCE(i.no_sujeta_bs, 0) AS no_sujeta_bs
       FROM documento_impuestos i
       WHERE i.documento_id IN (
         SELECT d2.id FROM documentos d2
         WHERE d2.tipo = 'FACTURA' AND d2.modo = ? AND d2.estado IN ('EMITIDO', 'ANULADO') AND d2.fecha_emision BETWEEN ? AND ?
         ORDER BY d2.fecha_emision, d2.id LIMIT ${limite} OFFSET ${offset}
       )`
    : `SELECT i.documento_id, i.alicuota_cent, i.base_bs, i.iva_bs, COALESCE(i.exonerada_bs, 0) AS exonerada_bs, COALESCE(i.no_sujeta_bs, 0) AS no_sujeta_bs FROM documento_impuestos i JOIN documentos d ON d.id = i.documento_id
        WHERE d.tipo = 'FACTURA' AND d.modo = ? AND d.estado IN ('EMITIDO', 'ANULADO') AND d.fecha_emision BETWEEN ? AND ?`;
  const [docs, imp, rets, contRes] = await Promise.all([
    db.prepare(`SELECT d.id, d.es_nota_credito, COALESCE(d.es_nota_debito, 0) AS es_nota_debito, d.factura_afectada_id,
          (SELECT fa.numero FROM documentos fa WHERE fa.id = d.factura_afectada_id) AS factura_afectada_numero,
          (SELECT fa.tasa_e8 FROM documentos fa WHERE fa.id = d.factura_afectada_id) AS factura_afectada_tasa_e8,
          d.numero, d.control_interno, d.control_fiscal, d.medio, d.fecha_emision,
          d.cliente_rif, d.cliente_nombre, d.estado, d.tasa_e8,
          CASE WHEN d.es_nota_credito = 1 AND json_valid(d.parametros_json) AND json_extract(d.parametros_json, '$.usar_tasa_factura') IN (1, 'true') THEN 1 ELSE 0 END AS usar_tasa_factura,
          d.aplica_igtf, d.igtf_base_usd, d.igtf_base_bs, d.igtf_usd, d.igtf_bs, d.total_usd, d.total_bs
        FROM documentos d WHERE d.tipo = 'FACTURA' AND d.modo = ? AND d.estado IN ('EMITIDO', 'ANULADO') AND d.fecha_emision BETWEEN ? AND ? ORDER BY d.fecha_emision, d.id${limiteSql}`)
      .bind(modo, r.desde, r.hasta).all<Fila>(),
    db.prepare(impSql).bind(modo, r.desde, r.hasta).all<Fila>(),
    // v4.2.1: una fila por retención recibida en el período (por fecha del pago/comprobante), aunque la factura sea de otro mes.
    db.prepare(`SELECT p.id AS pago_id, p.documento_id, p.fecha_pago, p.comprobante_retencion,
          d.numero AS factura_numero, d.es_nota_credito, d.cliente_rif, d.cliente_nombre, d.fecha_emision AS factura_fecha_emision,
          CASE WHEN p.moneda = 'BS' THEN p.monto_recibido ELSE (p.monto_usd * p.tasa_e8 + 50000000) / 100000000 END AS iva_retenido_bs
        FROM pagos p JOIN documentos d ON d.id = p.documento_id
        WHERE p.estado = 'VIGENTE' AND p.es_retencion_iva = 1 AND p.moneda = 'BS' AND d.tipo = 'FACTURA' AND d.modo = ? AND p.fecha_pago BETWEEN ? AND ?
        ORDER BY p.fecha_pago, p.id`)
      .bind(modo, r.desde, r.hasta).all<Fila>(),
    (!paginado || pagina === 1)
      ? db.prepare(`SELECT * FROM contingencia_documentos WHERE modo = ? AND fecha_emision BETWEEN ? AND ? ORDER BY fecha_emision, id`)
          .bind(modo, r.desde, r.hasta).all<Fila>().catch(() => ({ results: [] as Fila[] }))
      : Promise.resolve({ results: [] as Fila[] }),
  ]);
  const hayMasDocs = paginado && docs.results.length > limite;
  const docsPagina = hayMasDocs ? docs.results.slice(0, limite) : docs.results;
  if (!paginado && enFree && docsPagina.length + contRes.results.length > MAX_FILAS_INFORME_FREE) {
    return falla(c, 400, `Este periodo supera el límite de ${MAX_FILAS_INFORME_FREE} documentos en Plan Free. Acorta el rango de fechas (por ejemplo, por quincena o semana).`);
  }
  const porDoc = new Map<number, Fila[]>();
  for (const i of imp.results) porDoc.set(i.documento_id, [...(porDoc.get(i.documento_id) ?? []), i]);
  const retPorDoc = new Map<number, { comprobante_retencion: string; iva_retenido_bs: number }>();
  const retenciones_periodo: Fila[] = [];
  let totalRetenidoPeriodoBs = 0;
  for (const rt of rets.results) {
    const montoRet = Number(rt.iva_retenido_bs ?? 0) || 0;
    totalRetenidoPeriodoBs += montoRet;
    const facturaEnPeriodo = String(rt.factura_fecha_emision ?? "") >= r.desde && String(rt.factura_fecha_emision ?? "") <= r.hasta;
    retenciones_periodo.push({ ...rt, iva_retenido_bs: montoRet, factura_en_periodo: facturaEnPeriodo });
    if (!facturaEnPeriodo) continue;
    const previa = retPorDoc.get(rt.documento_id);
    retPorDoc.set(rt.documento_id, {
      comprobante_retencion: [previa?.comprobante_retencion, rt.comprobante_retencion].filter(Boolean).join(" / "),
      iva_retenido_bs: (previa?.iva_retenido_bs ?? 0) + montoRet,
    });
  }
  const ivaRetenidoOtrosPeriodosBs = retenciones_periodo.filter((x) => !x.factura_en_periodo).reduce((t, x) => t + x.iva_retenido_bs, 0);
  const filasDocs: Fila[] = docsPagina.map((d) => {
    const signo = d.es_nota_credito ? -1 : 1;
    const rt = retPorDoc.get(d.id);
    const imps = (porDoc.get(d.id) ?? []).map((i) => {
      const esCero = Number(i.alicuota_cent) === 0;
      const exonerada = esCero ? (Number(i.exonerada_bs ?? 0) || 0) : 0;
      const noSujeta = esCero ? (Number(i.no_sujeta_bs ?? 0) || 0) : 0;
      const exenta = esCero ? Math.max(0, (Number(i.base_bs ?? 0) || 0) - exonerada - noSujeta) : 0;
      return {
        alicuota_cent: i.alicuota_cent,
        base_bs: i.base_bs * signo,
        iva_bs: i.iva_bs * signo,
        ...(esCero ? { exenta_bs: exenta * signo, exonerada_bs: exonerada * signo, no_sujeta_bs: noSujeta * signo } : {}),
      };
    });
    const imp0 = imps.find((x) => x.alicuota_cent === 0);
    return {
      ...d,
      es_contingencia: false,
      usar_tasa_factura: Boolean(d.es_nota_credito && Number(d.usar_tasa_factura ?? 0) === 1),
      comprobante_retencion: d.estado === "EMITIDO" ? (rt?.comprobante_retencion ?? "") : "",
      iva_retenido_bs: d.estado === "EMITIDO" ? (rt?.iva_retenido_bs ?? 0) : 0,
      exenta_bs: imp0?.exenta_bs ?? 0,
      exonerada_bs: imp0?.exonerada_bs ?? 0,
      no_sujeta_bs: imp0?.no_sujeta_bs ?? 0,
      igtf_bs: (d.igtf_bs ?? 0) * signo,
      igtf_usd: (d.igtf_usd ?? 0) * signo,
      total_bs: (d.total_bs ?? 0) * signo,
      total_usd: (d.total_usd ?? 0) * signo,
      impuestos: imps,
    };
  });
  const filasCont: Fila[] = contRes.results.map((cd) => {
    const esNc = cd.tipo_documento === "NOTA_CREDITO";
    const esNd = cd.tipo_documento === "NOTA_DEBITO";
    const signo = esNc ? -1 : 1;
    const exentaAbs = Number(cd.exenta_bs ?? 0) || 0;
    const exoAbs = Number(cd.exonerada_bs ?? 0) || 0;
    const nsAbs = Number(cd.no_sujeta_bs ?? 0) || 0;
    const base0Abs = exentaAbs + exoAbs + nsAbs;
    const imps: Fila[] = [];
    if (base0Abs > 0) {
      imps.push({
        alicuota_cent: 0,
        base_bs: base0Abs * signo,
        iva_bs: 0,
        exenta_bs: exentaAbs * signo,
        exonerada_bs: exoAbs * signo,
        no_sujeta_bs: nsAbs * signo,
      });
    }
    if ((Number(cd.base_8_bs ?? 0) || 0) > 0 || (Number(cd.iva_8_bs ?? 0) || 0) > 0) {
      imps.push({ alicuota_cent: 800, base_bs: Number(cd.base_8_bs ?? 0) * signo, iva_bs: Number(cd.iva_8_bs ?? 0) * signo });
    }
    if ((Number(cd.base_16_bs ?? 0) || 0) > 0 || (Number(cd.iva_16_bs ?? 0) || 0) > 0) {
      imps.push({ alicuota_cent: 1600, base_bs: Number(cd.base_16_bs ?? 0) * signo, iva_bs: Number(cd.iva_16_bs ?? 0) * signo });
    }
    if ((Number(cd.base_31_bs ?? 0) || 0) > 0 || (Number(cd.iva_31_bs ?? 0) || 0) > 0) {
      imps.push({ alicuota_cent: 3100, base_bs: Number(cd.base_31_bs ?? 0) * signo, iva_bs: Number(cd.iva_31_bs ?? 0) * signo });
    }
    return {
      id: -Number(cd.id),
      contingencia_id: Number(cd.id),
      es_contingencia: true,
      es_nota_credito: esNc ? 1 : 0,
      es_nota_debito: esNd ? 1 : 0,
      factura_afectada_id: null,
      factura_afectada_numero: null,
      factura_afectada_tasa_e8: null,
      numero: cd.numero_talonario,
      control_interno: null,
      control_fiscal: cd.control_talonario,
      medio: "CONTINGENCIA",
      fecha_emision: cd.fecha_emision,
      hora_emision: cd.hora_emision,
      cliente_rif: cd.cliente_rif,
      cliente_nombre: cd.cliente_nombre,
      estado: cd.estado === "EMITIDO" ? "EMITIDO" : "ANULADO",
      tasa_e8: cd.tasa_e8,
      usar_tasa_factura: false,
      aplica_igtf: (Number(cd.igtf_bs ?? 0) || 0) > 0 ? 1 : 0,
      igtf_base_usd: 0,
      igtf_base_bs: 0,
      igtf_usd: (Number(cd.igtf_usd ?? 0) || 0) * signo,
      igtf_bs: (Number(cd.igtf_bs ?? 0) || 0) * signo,
      total_usd: (Number(cd.total_usd ?? 0) || 0) * signo,
      total_bs: (Number(cd.total_bs ?? 0) || 0) * signo,
      comprobante_retencion: "",
      iva_retenido_bs: 0,
      exenta_bs: exentaAbs * signo,
      exonerada_bs: exoAbs * signo,
      no_sujeta_bs: nsAbs * signo,
      pdf_envio_estado: cd.pdf_envio_estado,
      motivo_contingencia: cd.motivo_contingencia,
      impuestos: imps,
    };
  });
  const filas: Fila[] = [...filasDocs, ...filasCont].sort((a, b) =>
    String(a.fecha_emision || "").localeCompare(String(b.fecha_emision || "")) || Number(a.id) - Number(b.id)
  );
  // Totales: las anuladas se listan (para que la numeración no tenga saltos) pero NO suman; las Notas de Crédito vigentes restan y las Notas de Débito suman.
  const vigentes = filas.filter((f) => f.estado === "EMITIDO");
  const porAlicuota = new Map<number, { base_bs: number; iva_bs: number; exenta_bs?: number; exonerada_bs?: number; no_sujeta_bs?: number }>();
  for (const f of vigentes) for (const i of f.impuestos) {
    const t = porAlicuota.get(i.alicuota_cent) ?? (i.alicuota_cent === 0 ? { base_bs: 0, iva_bs: 0, exenta_bs: 0, exonerada_bs: 0, no_sujeta_bs: 0 } : { base_bs: 0, iva_bs: 0 });
    t.base_bs += i.base_bs;
    t.iva_bs += i.iva_bs;
    if (i.alicuota_cent === 0) {
      t.exenta_bs = (t.exenta_bs ?? 0) + (i.exenta_bs ?? 0);
      t.exonerada_bs = (t.exonerada_bs ?? 0) + (i.exonerada_bs ?? 0);
      t.no_sujeta_bs = (t.no_sujeta_bs ?? 0) + (i.no_sujeta_bs ?? 0);
    }
    porAlicuota.set(i.alicuota_cent, t);
  }
  const alicuotas = [...porAlicuota].sort((a, b) => a[0] - b[0]).map(([alicuota_cent, t]) => ({ alicuota_cent, ...t }));
  const tipo_contribuyente = await leerTipoContribuyente(db);
  return c.json({
    ok: true, modo, tipo_contribuyente, desde: r.desde, hasta: r.hasta, filas, alicuotas,
    n_vigentes: vigentes.filter((f) => !f.es_nota_credito && !f.es_nota_debito).length,
    n_notas_credito: vigentes.filter((f) => f.es_nota_credito).length,
    n_notas_debito: vigentes.filter((f) => f.es_nota_debito).length,
    n_contingencia: vigentes.filter((f) => f.es_contingencia).length,
    n_anuladas: filas.length - vigentes.length,
    n_sin_fiscal: vigentes.filter((f) => f.medio && !f.control_fiscal).length,
    ventas_exentas_bs: suma(vigentes, "exenta_bs"),
    ventas_exoneradas_bs: suma(vigentes, "exonerada_bs"),
    ventas_no_sujetas_bs: suma(vigentes, "no_sujeta_bs"),
    ...(paginado ? { pagina, limite, hay_mas: hayMasDocs } : {}),
    iva_retenido_bs: paginado && pagina > 1 ? 0 : totalRetenidoPeriodoBs,
    // Retenciones del período cuya factura es de otro mes: no tienen fila en el libro, por eso se listan aparte.
    iva_retenido_otros_periodos_bs: paginado && pagina > 1 ? 0 : ivaRetenidoOtrosPeriodosBs,
    retenciones_periodo: paginado && pagina > 1 ? [] : retenciones_periodo,
    igtf_bs: suma(vigentes, "igtf_bs"), igtf_usd: suma(vigentes, "igtf_usd"),
    total_bs: suma(vigentes, "total_bs"), total_usd: suma(vigentes, "total_usd"),
  });
});

// ---------------------------------------------------------------- libro de compras (4.4 + 4.3 completo: NC/ND, crédito fiscal, DUA y retenciones practicadas)
informes.get("/compras", async (c) => {
  const r = rango(c); if (typeof r === "string") return falla(c, 400, r);
  const envObj = c.env as unknown as Record<string, unknown>;
  const enFree = esModoPlanFree(envObj);
  const pagRaw = c.req.query("pagina");
  const limRaw = c.req.query("limite");
  const paginado = pagRaw !== undefined && pagRaw !== "";
  const pagina = paginado ? Math.max(1, Math.floor(Number(pagRaw) || 1)) : 1;
  const limite = paginado ? Math.max(1, Math.min(MAX_FILAS_INFORME_FREE, Math.floor(Number(limRaw) || 250))) : MAX_FILAS_INFORME_FREE;
  const offset = (pagina - 1) * limite;
  const limiteSql = paginado ? ` LIMIT ${limite + 1} OFFSET ${offset}` : (enFree ? ` LIMIT ${MAX_FILAS_INFORME_FREE + 1}` : "");
  const modo = await modoActual(c.env.DB), db = c.env.DB;
  const impSql = paginado
    ? `SELECT i.compra_id, i.alicuota_cent, i.base_bs, i.iva_bs, COALESCE(i.exonerada_bs, 0) AS exonerada_bs, COALESCE(i.no_sujeta_bs, 0) AS no_sujeta_bs
       FROM compra_impuestos i
       WHERE i.compra_id IN (
         SELECT c2.id FROM compras c2
         WHERE c2.modo = ? AND c2.fecha BETWEEN ? AND ?
         ORDER BY c2.fecha, c2.id LIMIT ${limite} OFFSET ${offset}
       )`
    : `SELECT i.compra_id, i.alicuota_cent, i.base_bs, i.iva_bs, COALESCE(i.exonerada_bs, 0) AS exonerada_bs, COALESCE(i.no_sujeta_bs, 0) AS no_sujeta_bs FROM compra_impuestos i JOIN compras c ON c.id = i.compra_id
        WHERE c.modo = ? AND c.fecha BETWEEN ? AND ?`;
  const [docs, imp, rets] = await Promise.all([
    db.prepare(`SELECT c.id, c.fecha, c.proveedor_rif, c.proveedor_nombre, c.factura_numero, c.control_numero, c.estado, c.tasa_e8,
        COALESCE(c.tipo_documento, 'FACTURA') AS tipo_documento, c.compra_afectada_id,
        (SELECT ca.factura_numero FROM compras ca WHERE ca.id = c.compra_afectada_id) AS compra_afectada_factura,
        COALESCE(c.tipo_credito_fiscal, 'TOTAL') AS tipo_credito_fiscal, c.planilla_importacion, c.expediente_importacion,
        c.subtotal_usd, c.iva_usd, c.total_usd, c.subtotal_bs, c.iva_bs, c.total_bs,
        CASE
          WHEN json_valid(c.renglones_json) AND json_type(c.renglones_json) = 'array' AND json_array_length(c.renglones_json) > 0 THEN
            CASE
              WHEN EXISTS (SELECT 1 FROM json_each(c.renglones_json) je WHERE json_extract(je.value, '$.tipo') = 'GASTO' OR json_extract(je.value, '$.producto_id') IS NULL)
               AND EXISTS (SELECT 1 FROM json_each(c.renglones_json) je WHERE COALESCE(json_extract(je.value, '$.tipo'), '') <> 'GASTO' AND json_extract(je.value, '$.producto_id') IS NOT NULL)
              THEN 'MIXTA'
              WHEN EXISTS (SELECT 1 FROM json_each(c.renglones_json) je WHERE json_extract(je.value, '$.tipo') = 'GASTO' OR json_extract(je.value, '$.producto_id') IS NULL)
              THEN 'GASTO'
              ELSE 'PRODUCTO'
            END
          ELSE 'PRODUCTO'
        END AS tipo_compra
        FROM compras c WHERE c.modo = ? AND c.fecha BETWEEN ? AND ? ORDER BY c.fecha, c.id${limiteSql}`).bind(modo, r.desde, r.hasta).all<Fila>(),
    db.prepare(impSql).bind(modo, r.desde, r.hasta).all<Fila>(),
    db.prepare(`SELECT rc.compra_id, rc.tipo_impuesto, rc.numero_comprobante, rc.monto_retenido_bs, rc.porcentaje_cent, rc.fecha_retencion,
        rc.proveedor_rif, rc.proveedor_nombre, rc.factura_numero, co.fecha AS compra_fecha
        FROM retenciones_compras rc JOIN compras co ON co.id = rc.compra_id
        WHERE rc.modo = ? AND rc.estado = 'VIGENTE' AND rc.fecha_retencion BETWEEN ? AND ?
        ORDER BY rc.fecha_retencion ASC, rc.id ASC`)
      .bind(modo, r.desde, r.hasta).all<Fila>().catch(() => ({ results: [] as Fila[] })),
  ]);
  const hayMasDocs = paginado && docs.results.length > limite;
  const docsPagina = hayMasDocs ? docs.results.slice(0, limite) : docs.results;
  if (!paginado && enFree && docsPagina.length > MAX_FILAS_INFORME_FREE) {
    return falla(c, 400, `Este periodo supera el límite de ${MAX_FILAS_INFORME_FREE} compras en Plan Free. Acorta el rango de fechas (por ejemplo, por quincena o semana).`);
  }
  const idsComprasMes = new Set(docsPagina.map((d) => Number(d.id)));
  const porCompra = new Map<number, Fila[]>();
  for (const i of imp.results) porCompra.set(i.compra_id, [...(porCompra.get(i.compra_id) ?? []), i]);
  const retPorCompra = new Map<number, { ivaComp: string; ivaBs: number; islrComp: string; islrBs: number }>();
  const retencionesPeriodo: Fila[] = [];
  let ivaRetOtrosPeriodosBs = 0;
  let islrRetOtrosPeriodosBs = 0;
  for (const rt of rets.results) {
    const enEstePeriodo = idsComprasMes.has(Number(rt.compra_id));
    const montoBs = Number(rt.monto_retenido_bs ?? 0) || 0;
    retencionesPeriodo.push({
      compra_id: rt.compra_id,
      tipo_impuesto: rt.tipo_impuesto,
      numero_comprobante: rt.numero_comprobante,
      fecha_retencion: rt.fecha_retencion,
      compra_fecha: rt.compra_fecha,
      factura_numero: rt.factura_numero,
      proveedor_rif: rt.proveedor_rif,
      proveedor_nombre: rt.proveedor_nombre,
      porcentaje_cent: Number(rt.porcentaje_cent ?? 0) || 0,
      monto_retenido_bs: montoBs,
      otro_periodo: !enEstePeriodo,
    });
    if (enEstePeriodo) {
      const prev = retPorCompra.get(rt.compra_id) ?? { ivaComp: "", ivaBs: 0, islrComp: "", islrBs: 0 };
      if (rt.tipo_impuesto === "IVA") {
        prev.ivaComp = [prev.ivaComp, rt.numero_comprobante].filter(Boolean).join(" / ");
        prev.ivaBs += montoBs;
      } else if (rt.tipo_impuesto === "ISLR") {
        prev.islrComp = [prev.islrComp, rt.numero_comprobante].filter(Boolean).join(" / ");
        prev.islrBs += montoBs;
      }
      retPorCompra.set(rt.compra_id, prev);
    } else {
      if (rt.tipo_impuesto === "IVA") ivaRetOtrosPeriodosBs += montoBs;
      else if (rt.tipo_impuesto === "ISLR") islrRetOtrosPeriodosBs += montoBs;
    }
  }
  const filas: Fila[] = docsPagina.map((d) => {
    const signo = d.tipo_documento === "NOTA_CREDITO" ? -1 : 1;
    const rt = retPorCompra.get(d.id);
    const imps = (porCompra.get(d.id) ?? []).map((i) => {
      const esCero = Number(i.alicuota_cent) === 0;
      const exonerada = esCero ? (Number(i.exonerada_bs ?? 0) || 0) : 0;
      const noSujeta = esCero ? (Number(i.no_sujeta_bs ?? 0) || 0) : 0;
      const exenta = esCero ? Math.max(0, (Number(i.base_bs ?? 0) || 0) - exonerada - noSujeta) : 0;
      return {
        alicuota_cent: i.alicuota_cent,
        base_bs: (Number(i.base_bs ?? 0) || 0) * signo,
        iva_bs: (Number(i.iva_bs ?? 0) || 0) * signo,
        ...(esCero ? { exenta_bs: exenta * signo, exonerada_bs: exonerada * signo, no_sujeta_bs: noSujeta * signo } : {}),
      };
    });
    const imp0 = imps.find((x) => x.alicuota_cent === 0);
    const ivaBsSigned = d.iva_bs == null ? null : (Number(d.iva_bs) || 0) * signo;
    return {
      ...d,
      tipo_compra: d.tipo_compra || "PRODUCTO",
      subtotal_usd: (Number(d.subtotal_usd ?? 0) || 0) * signo,
      iva_usd: (Number(d.iva_usd ?? 0) || 0) * signo,
      total_usd: (Number(d.total_usd ?? 0) || 0) * signo,
      subtotal_bs: d.subtotal_bs == null ? null : (Number(d.subtotal_bs) || 0) * signo,
      iva_bs: ivaBsSigned,
      total_bs: d.total_bs == null ? null : (Number(d.total_bs) || 0) * signo,
      iva_sin_derecho_bs: d.tipo_credito_fiscal === "SIN_DERECHO" ? (ivaBsSigned ?? 0) : 0,
      iva_credito_prorrata_bs: d.tipo_credito_fiscal === "PRORRATA" ? (ivaBsSigned ?? 0) : 0,
      iva_credito_total_bs: d.tipo_credito_fiscal === "TOTAL" ? (ivaBsSigned ?? 0) : 0,
      comprobante_retencion_iva: d.estado === "REGISTRADA" ? (rt?.ivaComp ?? "") : "",
      iva_retenido_bs: d.estado === "REGISTRADA" ? (rt?.ivaBs ?? 0) : 0,
      comprobante_retencion_islr: d.estado === "REGISTRADA" ? (rt?.islrComp ?? "") : "",
      islr_retenido_bs: d.estado === "REGISTRADA" ? (rt?.islrBs ?? 0) : 0,
      exenta_bs: imp0?.exenta_bs ?? 0,
      exonerada_bs: imp0?.exonerada_bs ?? 0,
      no_sujeta_bs: imp0?.no_sujeta_bs ?? 0,
      impuestos: imps,
    };
  });
  const vigentes = filas.filter((f) => f.estado === "REGISTRADA");
  const porAlicuota = new Map<number, { base_bs: number; iva_bs: number; exenta_bs?: number; exonerada_bs?: number; no_sujeta_bs?: number }>();
  for (const f of vigentes) for (const i of f.impuestos) {
    const t = porAlicuota.get(i.alicuota_cent) ?? (i.alicuota_cent === 0 ? { base_bs: 0, iva_bs: 0, exenta_bs: 0, exonerada_bs: 0, no_sujeta_bs: 0 } : { base_bs: 0, iva_bs: 0 });
    t.base_bs += i.base_bs;
    t.iva_bs += i.iva_bs;
    if (i.alicuota_cent === 0) {
      t.exenta_bs = (t.exenta_bs ?? 0) + (i.exenta_bs ?? 0);
      t.exonerada_bs = (t.exonerada_bs ?? 0) + (i.exonerada_bs ?? 0);
      t.no_sujeta_bs = (t.no_sujeta_bs ?? 0) + (i.no_sujeta_bs ?? 0);
    }
    porAlicuota.set(i.alicuota_cent, t);
  }
  const alicuotas = [...porAlicuota].sort((a, b) => a[0] - b[0]).map(([alicuota_cent, t]) => ({ alicuota_cent, ...t }));
  return c.json({
    ok: true, modo, desde: r.desde, hasta: r.hasta, filas, alicuotas,
    ...(paginado ? { pagina, limite, hay_mas: hayMasDocs } : {}),
    retenciones_periodo: paginado && pagina > 1 ? [] : retencionesPeriodo,
    n_vigentes: vigentes.length,
    n_facturas: vigentes.filter((f) => f.tipo_documento === "FACTURA").length,
    n_notas_credito: vigentes.filter((f) => f.tipo_documento === "NOTA_CREDITO").length,
    n_notas_debito: vigentes.filter((f) => f.tipo_documento === "NOTA_DEBITO").length,
    n_anuladas: filas.length - vigentes.length,
    n_sin_tasa: vigentes.filter((f) => f.tasa_e8 == null).length,
    compras_exentas_bs: suma(vigentes, "exenta_bs"),
    compras_exoneradas_bs: suma(vigentes, "exonerada_bs"),
    compras_no_sujetas_bs: suma(vigentes, "no_sujeta_bs"),
    iva_credito_total_bs: suma(vigentes, "iva_credito_total_bs"),
    iva_credito_prorrata_bs: suma(vigentes, "iva_credito_prorrata_bs"),
    iva_sin_derecho_bs: suma(vigentes, "iva_sin_derecho_bs"),
    iva_retenido_otros_periodos_bs: paginado && pagina > 1 ? 0 : ivaRetOtrosPeriodosBs,
    islr_retenido_otros_periodos_bs: paginado && pagina > 1 ? 0 : islrRetOtrosPeriodosBs,
    iva_retenido_practicado_bs: suma(vigentes, "iva_retenido_bs") + (paginado && pagina > 1 ? 0 : ivaRetOtrosPeriodosBs),
    islr_retenido_practicado_bs: suma(vigentes, "islr_retenido_bs") + (paginado && pagina > 1 ? 0 : islrRetOtrosPeriodosBs),
    subtotal_bs: suma(vigentes, "subtotal_bs"), iva_bs: suma(vigentes, "iva_bs"), total_bs: suma(vigentes, "total_bs"),
    subtotal_usd: suma(vigentes, "subtotal_usd"), iva_usd: suma(vigentes, "iva_usd"), total_usd: suma(vigentes, "total_usd"),
  });
});

// ---------------------------------------------------------------- resumen mensual de IVA + Prorrata (Art. 34 LIVA) + Ingresos Brutos Municipales (Alcaldía)
informes.get("/resumen-iva", async (c) => {
  const r = rango(c, { permitirAnioEnFree: true }); if (typeof r === "string") return falla(c, 400, r);
  const modo = await modoActual(c.env.DB), db = c.env.DB;
  const signo = `(CASE WHEN d.es_nota_credito = 1 THEN -1 ELSE 1 END)`;
  const signoCompra = `(CASE WHEN COALESCE(c.tipo_documento, 'FACTURA') = 'NOTA_CREDITO' THEN -1 ELSE 1 END)`;
  const [ventas, compras, sinTasa, retenciones, retPracticadas, ventasCont] = await Promise.all([
    db.prepare(`SELECT substr(d.fecha_emision, 1, 7) AS mes,
        SUM(CASE WHEN i.alicuota_cent > 0 THEN i.base_bs * ${signo} ELSE 0 END) AS gravadas_bs,
        SUM(CASE WHEN i.alicuota_cent = 0 THEN (i.base_bs - COALESCE(i.exonerada_bs, 0) - COALESCE(i.no_sujeta_bs, 0)) * ${signo} ELSE 0 END) AS exentas_bs,
        SUM(CASE WHEN i.alicuota_cent = 0 THEN COALESCE(i.exonerada_bs, 0) * ${signo} ELSE 0 END) AS exoneradas_bs,
        SUM(CASE WHEN i.alicuota_cent = 0 THEN COALESCE(i.no_sujeta_bs, 0) * ${signo} ELSE 0 END) AS no_sujetas_bs,
        SUM(CASE WHEN i.alicuota_cent > 0 THEN i.base_usd * ${signo} ELSE 0 END) AS gravadas_usd,
        SUM(CASE WHEN i.alicuota_cent = 0 THEN (i.base_usd - COALESCE(i.exonerada_usd, 0) - COALESCE(i.no_sujeta_usd, 0)) * ${signo} ELSE 0 END) AS exentas_usd,
        SUM(CASE WHEN i.alicuota_cent = 0 THEN COALESCE(i.exonerada_usd, 0) * ${signo} ELSE 0 END) AS exoneradas_usd,
        SUM(CASE WHEN i.alicuota_cent = 0 THEN COALESCE(i.no_sujeta_usd, 0) * ${signo} ELSE 0 END) AS no_sujetas_usd,
        SUM(i.iva_bs * ${signo}) AS iva_bs
        FROM documento_impuestos i JOIN documentos d ON d.id = i.documento_id
        WHERE d.tipo = 'FACTURA' AND d.estado = 'EMITIDO' AND d.modo = ? AND d.fecha_emision BETWEEN ? AND ? GROUP BY mes`).bind(modo, r.desde, r.hasta).all<Fila>(),
    db.prepare(`SELECT substr(c.fecha, 1, 7) AS mes,
        SUM(CASE WHEN i.alicuota_cent > 0 THEN i.base_bs * ${signoCompra} ELSE 0 END) AS gravadas_bs,
        SUM(CASE WHEN i.alicuota_cent = 0 THEN (i.base_bs - COALESCE(i.exonerada_bs, 0) - COALESCE(i.no_sujeta_bs, 0)) * ${signoCompra} ELSE 0 END) AS exentas_bs,
        SUM(CASE WHEN i.alicuota_cent = 0 THEN COALESCE(i.exonerada_bs, 0) * ${signoCompra} ELSE 0 END) AS exoneradas_bs,
        SUM(CASE WHEN i.alicuota_cent = 0 THEN COALESCE(i.no_sujeta_bs, 0) * ${signoCompra} ELSE 0 END) AS no_sujetas_bs,
        SUM(CASE WHEN COALESCE(c.tipo_credito_fiscal, 'TOTAL') = 'TOTAL' THEN i.iva_bs * ${signoCompra} ELSE 0 END) AS credito_directo_bs,
        SUM(CASE WHEN COALESCE(c.tipo_credito_fiscal, 'TOTAL') = 'PRORRATA' THEN i.iva_bs * ${signoCompra} ELSE 0 END) AS credito_comun_bs,
        SUM(CASE WHEN COALESCE(c.tipo_credito_fiscal, 'TOTAL') = 'SIN_DERECHO' THEN i.iva_bs * ${signoCompra} ELSE 0 END) AS iva_sin_derecho_bs,
        SUM(i.iva_bs * ${signoCompra}) AS iva_bruto_bs
        FROM compra_impuestos i JOIN compras c ON c.id = i.compra_id
        WHERE c.estado = 'REGISTRADA' AND c.modo = ? AND c.fecha BETWEEN ? AND ? GROUP BY mes`).bind(modo, r.desde, r.hasta).all<Fila>(),
    db.prepare(`SELECT substr(fecha, 1, 7) AS mes, COUNT(*) AS n FROM compras WHERE estado = 'REGISTRADA' AND tasa_e8 IS NULL AND modo = ? AND fecha BETWEEN ? AND ? GROUP BY mes`)
      .bind(modo, r.desde, r.hasta).all<Fila>(),
    db.prepare(`SELECT substr(p.fecha_pago, 1, 7) AS mes,
        COALESCE(SUM(CASE WHEN p.moneda = 'BS' THEN p.monto_recibido ELSE (p.monto_usd * p.tasa_e8 + 50000000) / 100000000 END), 0) AS retenido_bs
        FROM pagos p JOIN documentos d ON d.id = p.documento_id
        WHERE p.estado = 'VIGENTE' AND p.es_retencion_iva = 1 AND p.moneda = 'BS' AND d.tipo = 'FACTURA' AND d.modo = ? AND p.fecha_pago BETWEEN ? AND ? GROUP BY mes`)
      .bind(modo, r.desde, r.hasta).all<Fila>(),
    db.prepare(`SELECT substr(fecha_retencion, 1, 7) AS mes,
        COALESCE(SUM(CASE WHEN tipo_impuesto = 'IVA' THEN monto_retenido_bs ELSE 0 END), 0) AS iva_practicado_bs,
        COALESCE(SUM(CASE WHEN tipo_impuesto = 'ISLR' THEN monto_retenido_bs ELSE 0 END), 0) AS islr_practicado_bs
        FROM retenciones_compras WHERE estado = 'VIGENTE' AND modo = ? AND fecha_retencion BETWEEN ? AND ? GROUP BY mes`)
      .bind(modo, r.desde, r.hasta).all<Fila>().catch(() => ({ results: [] as Fila[] })),
    db.prepare(`SELECT substr(fecha_emision, 1, 7) AS mes, tipo_documento, exenta_bs, exonerada_bs, no_sujeta_bs,
        base_16_bs, base_8_bs, base_31_bs, iva_bs, subtotal_bs, subtotal_usd
        FROM contingencia_documentos
        WHERE estado = 'EMITIDO' AND modo = ? AND fecha_emision BETWEEN ? AND ?`)
      .bind(modo, r.desde, r.hasta).all<Fila>().catch(() => ({ results: [] as Fila[] })),
  ]);
  const V = new Map<string, Fila>();
  for (const x of ventas.results) V.set(x.mes, { ...x });
  for (const cd of ventasCont.results) {
    const mes = String(cd.mes || "");
    if (!mes) continue;
    const signoC = cd.tipo_documento === "NOTA_CREDITO" ? -1 : 1;
    const gravBsAbs = (Number(cd.base_16_bs ?? 0) || 0) + (Number(cd.base_8_bs ?? 0) || 0) + (Number(cd.base_31_bs ?? 0) || 0);
    const exBsAbs = Number(cd.exenta_bs ?? 0) || 0;
    const exoBsAbs = Number(cd.exonerada_bs ?? 0) || 0;
    const nsBsAbs = Number(cd.no_sujeta_bs ?? 0) || 0;
    const ivaBsAbs = Number(cd.iva_bs ?? 0) || 0;
    const subBsAbs = (Number(cd.subtotal_bs ?? 0) || 0) || (gravBsAbs + exBsAbs + exoBsAbs + nsBsAbs);
    const subUsdAbs = Number(cd.subtotal_usd ?? 0) || 0;
    const aUsdProp = (parteBs: number) => (subBsAbs > 0 && subUsdAbs > 0 && parteBs > 0 ? redondear(subUsdAbs, parteBs, subBsAbs) : 0);
    const cur = V.get(mes) ?? {
      mes,
      gravadas_bs: 0, exentas_bs: 0, exoneradas_bs: 0, no_sujetas_bs: 0,
      gravadas_usd: 0, exentas_usd: 0, exoneradas_usd: 0, no_sujetas_usd: 0,
      iva_bs: 0,
    };
    cur.gravadas_bs = (cur.gravadas_bs ?? 0) + gravBsAbs * signoC;
    cur.exentas_bs = (cur.exentas_bs ?? 0) + exBsAbs * signoC;
    cur.exoneradas_bs = (cur.exoneradas_bs ?? 0) + exoBsAbs * signoC;
    cur.no_sujetas_bs = (cur.no_sujetas_bs ?? 0) + nsBsAbs * signoC;
    cur.gravadas_usd = (cur.gravadas_usd ?? 0) + aUsdProp(gravBsAbs) * signoC;
    cur.exentas_usd = (cur.exentas_usd ?? 0) + aUsdProp(exBsAbs) * signoC;
    cur.exoneradas_usd = (cur.exoneradas_usd ?? 0) + aUsdProp(exoBsAbs) * signoC;
    cur.no_sujetas_usd = (cur.no_sujetas_usd ?? 0) + aUsdProp(nsBsAbs) * signoC;
    cur.iva_bs = (cur.iva_bs ?? 0) + ivaBsAbs * signoC;
    V.set(mes, cur);
  }
  const C = new Map(compras.results.map((x) => [x.mes, x]));
  const S = new Map(sinTasa.results.map((x) => [x.mes, x.n])), R = new Map(retenciones.results.map((x) => [x.mes, x.retenido_bs]));
  const RP = new Map(retPracticadas.results.map((x) => [x.mes, x]));
  const meses = [...new Set([...V.keys(), ...C.keys(), ...S.keys(), ...R.keys(), ...RP.keys()])].sort();
  const filas = meses.map((mes) => {
    const v = V.get(mes) ?? {}, k = C.get(mes) ?? {}, rp = RP.get(mes) ?? {};
    const debito_bs = v.iva_bs ?? 0, retenciones_bs = R.get(mes) ?? 0;
    const ventas_gravadas_bs = v.gravadas_bs ?? 0;
    const ventas_exentas_bs = v.exentas_bs ?? 0;
    const ventas_exoneradas_bs = v.exoneradas_bs ?? 0;
    const ventas_no_sujetas_bs = v.no_sujetas_bs ?? 0;
    const ventas_sin_iva_bs = ventas_exentas_bs + ventas_exoneradas_bs + ventas_no_sujetas_bs;
    const ventas_gravadas_usd = v.gravadas_usd ?? 0;
    const ventas_exentas_usd = v.exentas_usd ?? 0;
    const ventas_exoneradas_usd = v.exoneradas_usd ?? 0;
    const ventas_no_sujetas_usd = v.no_sujetas_usd ?? 0;
    const ventas_sin_iva_usd = ventas_exentas_usd + ventas_exoneradas_usd + ventas_no_sujetas_usd;
    const compras_gravadas_bs = k.gravadas_bs ?? 0;
    const compras_exentas_bs = k.exentas_bs ?? 0;
    const compras_exoneradas_bs = k.exoneradas_bs ?? 0;
    const compras_no_sujetas_bs = k.no_sujetas_bs ?? 0;
    const compras_sin_iva_bs = compras_exentas_bs + compras_exoneradas_bs + compras_no_sujetas_bs;

    // Cálculo Art. 34 LIVA: crédito total (100%) + crédito común (prorrateado) + IVA sin derecho (0% deducible)
    const credito_directo_bs = k.credito_directo_bs ?? 0;
    const credito_comun_bs = k.credito_comun_bs ?? 0;
    const iva_sin_derecho_bs = k.iva_sin_derecho_bs ?? 0;
    const prorrata = calcularProrrataIva(ventas_gravadas_bs, ventas_sin_iva_bs);
    const pror = aplicarProrrataCreditoBs(credito_comun_bs, prorrata.factor_e6);
    const credito_bs = credito_directo_bs + pror.deducible_bs;
    const iva_no_deducible_total_bs = iva_sin_derecho_bs + pror.no_deducible_bs;

    const diferencia_bs = debito_bs - credito_bs;
    const cuota_tributaria_bs = diferencia_bs - retenciones_bs;
    return {
      mes, ventas_gravadas_bs, ventas_exentas_bs, ventas_exoneradas_bs, ventas_no_sujetas_bs, ventas_sin_iva_bs, debito_bs,
      compras_gravadas_bs, compras_exentas_bs, compras_exoneradas_bs, compras_no_sujetas_bs, compras_sin_iva_bs,
      credito_directo_bs, credito_comun_bs,
      prorrata_aplica: prorrata.aplica && credito_comun_bs !== 0,
      prorrata_pct_cent: prorrata.porcentaje_cent,
      credito_prorrata_deducible_bs: pror.deducible_bs,
      credito_prorrata_no_deducible_bs: pror.no_deducible_bs,
      iva_sin_derecho_bs,
      iva_no_deducible_total_bs,
      credito_bs, diferencia_bs, retenciones_bs, cuota_tributaria_bs,
      iva_retenido_practicado_bs: rp.iva_practicado_bs ?? 0,
      islr_retenido_practicado_bs: rp.islr_practicado_bs ?? 0,
      ingresos_brutos_bs: ventas_gravadas_bs + ventas_sin_iva_bs,
      ingresos_brutos_usd: ventas_gravadas_usd + ventas_sin_iva_usd,
      ventas_gravadas_usd, ventas_exentas_usd, ventas_exoneradas_usd, ventas_no_sujetas_usd, ventas_sin_iva_usd,
      compras_sin_tasa: S.get(mes) ?? 0,
    };
  });
  const t = (k: string) => suma(filas, k);
  const tipo_contribuyente = await leerTipoContribuyente(db);
  return c.json({
    ok: true, modo, tipo_contribuyente, desde: r.desde, hasta: r.hasta, filas,
    total: {
      ventas_gravadas_bs: t("ventas_gravadas_bs"),
      ventas_exentas_bs: t("ventas_exentas_bs"),
      ventas_exoneradas_bs: t("ventas_exoneradas_bs"),
      ventas_no_sujetas_bs: t("ventas_no_sujetas_bs"),
      ventas_sin_iva_bs: t("ventas_sin_iva_bs"),
      debito_bs: t("debito_bs"),
      compras_gravadas_bs: t("compras_gravadas_bs"),
      compras_exentas_bs: t("compras_exentas_bs"),
      compras_exoneradas_bs: t("compras_exoneradas_bs"),
      compras_no_sujetas_bs: t("compras_no_sujetas_bs"),
      compras_sin_iva_bs: t("compras_sin_iva_bs"),
      credito_directo_bs: t("credito_directo_bs"),
      credito_comun_bs: t("credito_comun_bs"),
      credito_prorrata_deducible_bs: t("credito_prorrata_deducible_bs"),
      credito_prorrata_no_deducible_bs: t("credito_prorrata_no_deducible_bs"),
      iva_sin_derecho_bs: t("iva_sin_derecho_bs"),
      iva_no_deducible_total_bs: t("iva_no_deducible_total_bs"),
      credito_bs: t("credito_bs"),
      diferencia_bs: t("diferencia_bs"), retenciones_bs: t("retenciones_bs"), cuota_tributaria_bs: t("cuota_tributaria_bs"),
      iva_retenido_practicado_bs: t("iva_retenido_practicado_bs"),
      islr_retenido_practicado_bs: t("islr_retenido_practicado_bs"),
      ingresos_brutos_bs: t("ingresos_brutos_bs"), ingresos_brutos_usd: t("ingresos_brutos_usd"),
      ventas_gravadas_usd: t("ventas_gravadas_usd"),
      ventas_exentas_usd: t("ventas_exentas_usd"),
      ventas_exoneradas_usd: t("ventas_exoneradas_usd"),
      ventas_no_sujetas_usd: t("ventas_no_sujetas_usd"),
      ventas_sin_iva_usd: t("ventas_sin_iva_usd"),
      compras_sin_tasa: t("compras_sin_tasa"),
    },
  });
});

// ---------------------------------------------------------------- declaración de IGTF (3% SNAT/2022/000013 — soporta base parcial en divisas)
informes.get("/igtf", async (c) => {
  const r = rango(c); if (typeof r === "string") return falla(c, 400, r);
  const envObj = c.env as unknown as Record<string, unknown>;
  const enFree = esModoPlanFree(envObj);
  const limiteSql = enFree ? ` LIMIT ${MAX_FILAS_INFORME_FREE + 1}` : "";
  const modo = await modoActual(c.env.DB), db = c.env.DB;
  const { results } = await db.prepare(
    `SELECT d.id, d.es_nota_credito, COALESCE(d.es_nota_debito, 0) AS es_nota_debito, d.factura_afectada_id,
            (SELECT fa.numero FROM documentos fa WHERE fa.id = d.factura_afectada_id) AS factura_afectada_numero,
            d.numero, d.control_interno, d.control_fiscal, d.medio, d.fecha_emision,
            d.cliente_rif, d.cliente_nombre, d.estado, d.tasa_e8,
            d.subtotal_usd, d.iva_usd, d.subtotal_bs, d.iva_bs,
            d.igtf_alicuota_cent, d.igtf_base_usd, d.igtf_base_bs, d.igtf_usd, d.igtf_bs, d.total_usd, d.total_bs
     FROM documentos d
     WHERE d.tipo = 'FACTURA' AND d.modo = ? AND d.aplica_igtf = 1 AND d.igtf_bs > 0
       AND d.estado IN ('EMITIDO', 'ANULADO') AND d.fecha_emision BETWEEN ? AND ?
     ORDER BY d.fecha_emision, d.id${limiteSql}`
  ).bind(modo, r.desde, r.hasta).all<Fila>();
  if (enFree && results.length > MAX_FILAS_INFORME_FREE) {
    return falla(c, 400, `Este periodo supera el límite de ${MAX_FILAS_INFORME_FREE} documentos en Plan Free. Acorta el rango de fechas.`);
  }
  const filas: Fila[] = results.map((d) => {
    const signo = d.es_nota_credito ? -1 : 1;
    const totalConIvaUsd = (d.subtotal_usd ?? 0) + (d.iva_usd ?? 0);
    const totalConIvaBs = (d.subtotal_bs ?? 0) + (d.iva_bs ?? 0);
    const baseOrigUsd = Number(d.igtf_base_usd ?? 0) > 0 ? Number(d.igtf_base_usd) : totalConIvaUsd;
    const baseOrigBs = Number(d.igtf_base_bs ?? 0) > 0 ? Number(d.igtf_base_bs) : totalConIvaBs;
    const base_divisas_usd = baseOrigUsd * signo;
    const base_divisas_bs = baseOrigBs * signo;
    return {
      ...d,
      es_igtf_parcial: baseOrigUsd > 0 && baseOrigUsd < totalConIvaUsd,
      base_divisas_usd,
      base_divisas_bs,
      base_igtf_usd: base_divisas_usd,
      base_igtf_bs: base_divisas_bs,
      igtf_usd: (d.igtf_usd ?? 0) * signo,
      igtf_bs: (d.igtf_bs ?? 0) * signo,
      total_usd: (d.total_usd ?? 0) * signo,
      total_bs: (d.total_bs ?? 0) * signo,
    };
  });
  const vigentes = filas.filter((f) => f.estado === "EMITIDO");
  const base_divisas_bs = suma(vigentes, "base_divisas_bs");
  const base_divisas_usd = suma(vigentes, "base_divisas_usd");
  const tipo_contribuyente = await leerTipoContribuyente(db);
  return c.json({
    ok: true, modo, tipo_contribuyente, desde: r.desde, hasta: r.hasta, filas,
    n_documentos: vigentes.length,
    n_vigentes: vigentes.filter((f) => !f.es_nota_credito && !f.es_nota_debito).length,
    n_notas_credito: vigentes.filter((f) => f.es_nota_credito).length,
    n_notas_debito: vigentes.filter((f) => f.es_nota_debito).length,
    n_anuladas: filas.length - vigentes.length,
    base_divisas_bs,
    base_divisas_usd,
    base_igtf_bs: base_divisas_bs,
    base_igtf_usd: base_divisas_usd,
    igtf_bs: suma(vigentes, "igtf_bs"),
    igtf_usd: suma(vigentes, "igtf_usd"),
  });
});

// ---------------------------------------------------------------- corte X y cierre Z de caja y facturación
informes.get("/cierre-caja", async (c) => {
  const r = rango(c); if (typeof r === "string") return falla(c, 400, r);
  const modo = await modoActual(c.env.DB), db = c.env.DB;
  const [docsRes, impRes, pagosRes] = await Promise.all([
    db.prepare(
      `SELECT id, tipo, es_nota_credito, COALESCE(es_nota_debito, 0) AS es_nota_debito, estado, numero, control_interno, control_fiscal, fecha_emision,
              subtotal_usd, iva_usd, igtf_usd, total_usd, subtotal_bs, iva_bs, igtf_bs, total_bs
       FROM documentos
       WHERE modo = ? AND estado IN ('EMITIDO', 'FACTURADO', 'ANULADO') AND fecha_emision BETWEEN ? AND ?
       ORDER BY id`
    ).bind(modo, r.desde, r.hasta).all<Fila>(),
    db.prepare(
      `SELECT i.alicuota_cent,
              SUM(CASE WHEN d.es_nota_credito = 1 THEN -i.base_bs ELSE i.base_bs END) AS base_bs,
              SUM(CASE WHEN d.es_nota_credito = 1 THEN -i.iva_bs ELSE i.iva_bs END) AS iva_bs,
              SUM(CASE WHEN d.es_nota_credito = 1 THEN -i.base_usd ELSE i.base_usd END) AS base_usd,
              SUM(CASE WHEN d.es_nota_credito = 1 THEN -i.iva_usd ELSE i.iva_usd END) AS iva_usd,
              SUM(CASE WHEN i.alicuota_cent = 0 THEN (CASE WHEN d.es_nota_credito = 1 THEN -(i.base_bs - COALESCE(i.exonerada_bs, 0) - COALESCE(i.no_sujeta_bs, 0)) ELSE (i.base_bs - COALESCE(i.exonerada_bs, 0) - COALESCE(i.no_sujeta_bs, 0)) END) ELSE 0 END) AS exenta_bs,
              SUM(CASE WHEN i.alicuota_cent = 0 THEN (CASE WHEN d.es_nota_credito = 1 THEN -COALESCE(i.exonerada_bs, 0) ELSE COALESCE(i.exonerada_bs, 0) END) ELSE 0 END) AS exonerada_bs,
              SUM(CASE WHEN i.alicuota_cent = 0 THEN (CASE WHEN d.es_nota_credito = 1 THEN -COALESCE(i.no_sujeta_bs, 0) ELSE COALESCE(i.no_sujeta_bs, 0) END) ELSE 0 END) AS no_sujeta_bs
       FROM documento_impuestos i JOIN documentos d ON d.id = i.documento_id
       WHERE d.tipo = 'FACTURA' AND d.modo = ? AND d.estado = 'EMITIDO' AND d.fecha_emision BETWEEN ? AND ?
       GROUP BY i.alicuota_cent ORDER BY i.alicuota_cent`
    ).bind(modo, r.desde, r.hasta).all<Fila>(),
    db.prepare(
      `SELECT p.id, p.numero,
              CASE WHEN p.es_retencion_iva = 1 THEN 'RETENCION_IVA' WHEN COALESCE(p.es_retencion_islr, 0) = 1 THEN 'RETENCION_ISLR' ELSE p.metodo END AS metodo,
              p.es_retencion_iva, COALESCE(p.es_retencion_islr, 0) AS es_retencion_islr, p.porcentaje_retencion, p.comprobante_retencion,
              p.moneda, p.monto_recibido, p.tasa_e8, p.monto_usd,
              p.referencia, p.banco_emisor, p.banco_receptor, p.pagador_nombre, p.pagador_documento, p.pagador_contacto, p.detalle_efectivo_json,
              p.fecha_pago, p.estado, d.tipo AS doc_tipo, COALESCE(d.es_nota_debito, 0) AS doc_es_nota_debito, d.numero AS doc_numero, d.cliente_nombre, d.cliente_rif
       FROM pagos p JOIN documentos d ON d.id = p.documento_id
       WHERE p.modo = ? AND p.fecha_pago BETWEEN ? AND ?
       ORDER BY p.id`
    ).bind(modo, r.desde, r.hasta).all<Fila>(),
  ]);

  const docs = docsRes.results;
  const facturas = docs.filter((d) => d.tipo === "FACTURA" && !d.es_nota_credito && !d.es_nota_debito);
  const notasDebito = docs.filter((d) => d.tipo === "FACTURA" && d.es_nota_debito);
  const notasCredito = docs.filter((d) => d.tipo === "FACTURA" && d.es_nota_credito);
  const docFiscales = docs.filter((d) => d.tipo === "FACTURA");

  const facVig = facturas.filter((d) => d.estado === "EMITIDO");
  const ndVig = notasDebito.filter((d) => d.estado === "EMITIDO");
  const ncVig = notasCredito.filter((d) => d.estado === "EMITIDO");

  const minMax = (xs: Fila[], campo = "numero") => {
    const nums = xs.map((x) => x[campo]).filter((n) => n != null) as number[];
    return nums.length ? [Math.min(...nums), Math.max(...nums)] : [null, null];
  };
  const [factura_desde, factura_hasta] = minMax(facturas);
  const [nd_desde, nd_hasta] = minMax(notasDebito);
  const [nc_desde, nc_hasta] = minMax(notasCredito);
  const [control_desde, control_hasta] = minMax(docFiscales, "control_interno");
  const controlesFiscales = docFiscales
    .map((x) => (typeof x.control_fiscal === "string" ? x.control_fiscal.trim() : ""))
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const control_fiscal_desde = controlesFiscales.length ? controlesFiscales[0] : null;
  const control_fiscal_hasta = controlesFiscales.length ? controlesFiscales[controlesFiscales.length - 1] : null;

  const pagos = pagosRes.results;
  const pagosVig = pagos.filter((p) => p.estado === "VIGENTE");
  const [recibo_desde, recibo_hasta] = minMax(pagos);

  const porMetodoMap = new Map<string, { metodo: string; moneda: string; operaciones: number; monto_moneda: number; equiv_bs: number; equiv_usd: number }>();
  for (const p of pagosVig) {
    const k = `${p.metodo}:${p.moneda}`;
    const actual = porMetodoMap.get(k) ?? { metodo: p.metodo, moneda: p.moneda, operaciones: 0, monto_moneda: 0, equiv_bs: 0, equiv_usd: 0 };
    actual.operaciones += 1;
    actual.monto_moneda += p.monto_recibido ?? 0;
    const eqBs = p.moneda === "BS" ? (p.monto_recibido ?? 0) : (p.tasa_e8 ? redondear(p.monto_recibido ?? 0, p.tasa_e8, 1e8) : 0);
    actual.equiv_bs += eqBs;
    actual.equiv_usd += p.monto_usd ?? 0;
    porMetodoMap.set(k, actual);
  }
  const metodos = [...porMetodoMap.values()];

  const neta = (k: string) => suma(facVig, k) + suma(ndVig, k) - suma(ncVig, k);
  const recaudacion = {
    metodos,
    cobrado_bs: pagosVig.filter((p) => p.moneda === "BS" && !p.es_retencion_iva && !p.es_retencion_islr).reduce((s, p) => s + (p.monto_recibido ?? 0), 0),
    retenciones_iva_bs: pagosVig.filter((p) => p.moneda === "BS" && p.es_retencion_iva).reduce((s, p) => s + (p.monto_recibido ?? 0), 0),
    retenciones_islr_bs: pagosVig.filter((p) => p.moneda === "BS" && p.es_retencion_islr).reduce((s, p) => s + (p.monto_recibido ?? 0), 0),
    cobrado_divisas_usd: pagosVig.filter((p) => p.moneda === "USD").reduce((s, p) => s + (p.monto_recibido ?? 0), 0),
    total_equiv_bs: suma(metodos, "equiv_bs"),
    total_equiv_usd: suma(pagosVig, "monto_usd"),
    pagos,
  };

  return c.json({
    ok: true,
    modo,
    desde: r.desde,
    hasta: r.hasta,
    numeracion: {
      factura_desde,
      factura_hasta,
      facturas_vigentes: facVig.length,
      facturas_anuladas: facturas.length - facVig.length,
      nd_desde,
      nd_hasta,
      nd_vigentes: ndVig.length,
      nd_anuladas: notasDebito.length - ndVig.length,
      nc_desde,
      nc_hasta,
      nc_vigentes: ncVig.length,
      nc_anuladas: notasCredito.length - ncVig.length,
      control_desde,
      control_hasta,
      control_fiscal_desde,
      control_fiscal_hasta,
      recibo_desde,
      recibo_hasta,
      recibos_vigentes: pagosVig.length,
      recibos_anuladas: pagos.length - pagosVig.length,
    },
    facturacion: {
      subtotal_bs: neta("subtotal_bs"),
      iva_bs: neta("iva_bs"),
      igtf_bs: neta("igtf_bs"),
      total_bs: neta("total_bs"),
      subtotal_usd: neta("subtotal_usd"),
      iva_usd: neta("iva_usd"),
      igtf_usd: neta("igtf_usd"),
      total_usd: neta("total_usd"),
      alicuotas: impRes.results,
    },
    recaudacion,
  });
});

// ---------------------------------------------------------------- ganancias (privadas: solo para el dueño; netas de notas de crédito)
const SIGNO = `(CASE WHEN d.es_nota_credito = 1 THEN -1 ELSE 1 END)`;
const COSTO = `(((r.cantidad_milli * COALESCE(r.costo_usd, 0) + 500) / 1000) * ${SIGNO})`;
const INGRESO = `(r.monto_usd * ${SIGNO})`;
informes.get("/ganancias", async (c) => {
  const u = c.get("usuario"), envObj = c.env as unknown as Record<string, unknown>;
  if (!veCostos(u.rol, u.email, envObj)) return falla(c, 403, "Tu usuario no tiene permiso para ver ganancias ni costos.");
  const r = rango(c); if (typeof r === "string") return falla(c, 400, r);
  const modo = await modoActual(c.env.DB), db = c.env.DB;
  const base = `FROM documento_renglones r JOIN documentos d ON d.id = r.documento_id
    WHERE d.tipo = 'FACTURA' AND d.estado = 'EMITIDO' AND d.modo = ? AND d.fecha_emision BETWEEN ? AND ?`;
  const [tipos, items, clientes] = await Promise.all([
    db.prepare(`SELECT r.tipo, SUM(${INGRESO}) AS ingresos, SUM(${COSTO}) AS costos ${base} GROUP BY r.tipo`).bind(modo, r.desde, r.hasta).all<Fila>(),
    db.prepare(`SELECT r.tipo, MIN(r.descripcion) AS nombre, SUM(r.cantidad_milli * ${SIGNO}) AS cantidad_milli, SUM(${INGRESO}) AS ingresos, SUM(${COSTO}) AS costos ${base}
        GROUP BY r.tipo, COALESCE(CAST(r.catalogo_id AS TEXT), r.descripcion) ORDER BY SUM(${INGRESO}) - SUM(${COSTO}) DESC LIMIT 100`).bind(modo, r.desde, r.hasta).all<Fila>(),
    db.prepare(`SELECT COALESCE(d.cliente_rif, '') AS rif, MIN(d.cliente_nombre) AS nombre, SUM(${INGRESO}) AS ingresos, SUM(${COSTO}) AS costos ${base}
        GROUP BY COALESCE(d.cliente_rif, '') ORDER BY SUM(${INGRESO}) - SUM(${COSTO}) DESC LIMIT 100`).bind(modo, r.desde, r.hasta).all<Fila>(),
  ]);
  const con = (f: Fila): Fila => ({ ...f, ganancia: f.ingresos - f.costos });
  const t = (x: string) => con(tipos.results.find((f) => f.tipo === x) ?? { tipo: x, ingresos: 0, costos: 0 });
  const servicios = t("SERVICIO"), productos = t("PRODUCTO");
  return c.json({ ok: true, modo, desde: r.desde, hasta: r.hasta, servicios, productos,
    total: { ingresos: servicios.ingresos + productos.ingresos, costos: servicios.costos + productos.costos, ganancia: servicios.ganancia + productos.ganancia },
    por_item: items.results.map(con), por_cliente: clientes.results.map(con) });
});

// ---------------------------------------------------------------- cuentas por cobrar: estado de cuenta por cliente y antigüedad
const TRAMOS = [["SIN_VENCER", "Al día"], ["D1_30", "1 a 30 días"], ["D31_60", "31 a 60 días"], ["D61_90", "61 a 90 días"], ["D91_MAS", "Más de 90 días"]] as const;
const tramo = (atraso: number) => (atraso <= 0 ? "SIN_VENCER" : atraso <= 30 ? "D1_30" : atraso <= 60 ? "D31_60" : atraso <= 90 ? "D61_90" : "D91_MAS");
informes.get("/por-cobrar", async (c) => {
  const envObj = c.env as unknown as Record<string, unknown>;
  const enFree = esModoPlanFree(envObj);
  const limiteSql = enFree ? ` LIMIT ${MAX_FILAS_POR_COBRAR_FREE + 1}` : "";
  const modo = await modoActual(c.env.DB), hoy = fechaCaracas();
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM (SELECT d.id, d.numero, COALESCE(d.es_nota_debito, 0) AS es_nota_debito, d.cliente_rif, d.cliente_nombre, d.fecha_emision, d.vence_el, d.condicion, d.total_usd, ${PAGADO} AS pagado_usd
       FROM documentos d WHERE d.tipo = 'FACTURA' AND d.es_nota_credito = 0 AND d.estado = 'EMITIDO' AND d.modo = ?) WHERE total_usd - pagado_usd > 0 ORDER BY cliente_nombre COLLATE NOCASE, fecha_emision, id${limiteSql}`
  ).bind(modo).all<Fila>();
  const recortado = enFree && results.length > MAX_FILAS_POR_COBRAR_FREE;
  const filasVisibles = recortado ? results.slice(0, MAX_FILAS_POR_COBRAR_FREE) : results;
  const vacios = () => Object.fromEntries(TRAMOS.map(([k]) => [k, 0])) as Record<string, number>;
  const clientes = new Map<string, Fila>(), tramos = vacios();
  for (const f of filasVisibles) {
    const atraso = f.vence_el && f.vence_el < hoy ? Math.round((Date.parse(hoy) - Date.parse(f.vence_el)) / 86400000) : 0, saldo = f.total_usd - f.pagado_usd, t = tramo(atraso);
    const k = f.cliente_rif ?? "", cli = clientes.get(k) ?? { rif: k, nombre: f.cliente_nombre, saldo_usd: 0, tramos: vacios(), facturas: [] };
    cli.saldo_usd += saldo; cli.tramos[t] += saldo; tramos[t] += saldo;
    cli.facturas.push({ id: f.id, numero: f.numero, es_nota_debito: f.es_nota_debito, fecha_emision: f.fecha_emision, vence_el: f.vence_el, condicion: f.condicion, total_usd: f.total_usd, pagado_usd: f.pagado_usd, saldo_usd: saldo, dias_atraso: atraso, tramo: t });
    clientes.set(k, cli);
  }
  const lista = [...clientes.values()].sort((a, b) => b.saldo_usd - a.saldo_usd);
  return c.json({ ok: true, modo, hoy, tramos: TRAMOS.map(([clave, etiqueta]) => ({ clave, etiqueta, saldo_usd: tramos[clave] })),
    total_usd: lista.reduce((s, x) => s + x.saldo_usd, 0), n_facturas: filasVisibles.length, clientes: lista,
    recortado, limite_filas: enFree ? MAX_FILAS_POR_COBRAR_FREE : null });
});

// ---------------------------------------------------------------- inventario valorizado y movimientos del periodo
informes.get("/inventario", async (c) => {
  const r = rango(c); if (typeof r === "string") return falla(c, 400, r);
  const modo = await modoActual(c.env.DB), db = c.env.DB;
  const u = c.get("usuario"), envObj = c.env as unknown as Record<string, unknown>;
  const puedeVerCostos = veCostos(u.rol, u.email, envObj);
  if (!puedeVerCostos) {
    const [prod, movs, resumen] = await Promise.all([
      db.prepare(`SELECT c.id, c.codigo, c.nombre, COALESCE(SUM(m.cantidad_milli), 0) AS stock_milli
          FROM catalogo c LEFT JOIN movimientos_stock m ON m.producto_id = c.id AND m.modo = ?
          WHERE c.tipo = 'PRODUCTO' AND c.controla_stock = 1 GROUP BY c.id HAVING c.activo = 1 OR stock_milli <> 0 ORDER BY c.nombre COLLATE NOCASE`).bind(modo).all<Fila>(),
      db.prepare(`SELECT m.id, m.fecha, c.nombre AS producto, m.tipo, m.motivo, m.cantidad_milli FROM movimientos_stock m JOIN catalogo c ON c.id = m.producto_id
          WHERE m.modo = ? AND m.fecha BETWEEN ? AND ? ORDER BY m.fecha DESC, m.id DESC LIMIT 300`).bind(modo, r.desde, r.hasta).all<Fila>(),
      db.prepare(`SELECT tipo, COUNT(*) AS n FROM movimientos_stock WHERE modo = ? AND fecha BETWEEN ? AND ? GROUP BY tipo ORDER BY tipo`)
        .bind(modo, r.desde, r.hasta).all<Fila>(),
    ]);
    const nMovs = suma(resumen.results, "n");
    return c.json({ ok: true, modo, desde: r.desde, hasta: r.hasta, items: prod.results, movimientos: movs.results,
      movimientos_n: nMovs, movimientos_recortados: nMovs > movs.results.length, resumen_movimientos: resumen.results });
  }
  const [prod, movs, resumen] = await Promise.all([
    db.prepare(`SELECT c.id, c.codigo, c.nombre, COALESCE(SUM(m.cantidad_milli), 0) AS stock_milli, COALESCE(SUM(m.valor_usd), 0) AS valor_usd
        FROM catalogo c LEFT JOIN movimientos_stock m ON m.producto_id = c.id AND m.modo = ?
        WHERE c.tipo = 'PRODUCTO' AND c.controla_stock = 1 GROUP BY c.id HAVING c.activo = 1 OR stock_milli <> 0 ORDER BY c.nombre COLLATE NOCASE`).bind(modo).all<Fila>(),
    db.prepare(`SELECT m.id, m.fecha, c.nombre AS producto, m.tipo, m.motivo, m.cantidad_milli, m.valor_usd FROM movimientos_stock m JOIN catalogo c ON c.id = m.producto_id
        WHERE m.modo = ? AND m.fecha BETWEEN ? AND ? ORDER BY m.fecha DESC, m.id DESC LIMIT 300`).bind(modo, r.desde, r.hasta).all<Fila>(),
    db.prepare(`SELECT tipo, COUNT(*) AS n, SUM(valor_usd) AS valor_usd FROM movimientos_stock WHERE modo = ? AND fecha BETWEEN ? AND ? GROUP BY tipo ORDER BY tipo`)
      .bind(modo, r.desde, r.hasta).all<Fila>(),
  ]);
  const items = prod.results.map((p) => ({ ...p, costo_prom_usd: p.stock_milli > 0 ? redondear(1000, p.valor_usd, p.stock_milli) : 0 }));
  const nMovs = suma(resumen.results, "n");
  return c.json({ ok: true, modo, desde: r.desde, hasta: r.hasta, items, valor_total_usd: suma(items, "valor_usd"), movimientos: movs.results,
    movimientos_n: nMovs, movimientos_recortados: nMovs > movs.results.length, resumen_movimientos: resumen.results });
});

// ---------------------------------------------------------------- retenciones de ISLR recibidas (Decreto 1.808 / Relación ARC)
informes.get("/islr", async (c) => {
  const r = rango(c); if (typeof r === "string") return falla(c, 400, r);
  const envObj = c.env as unknown as Record<string, unknown>;
  const enFree = esModoPlanFree(envObj);
  const limiteSql = enFree ? ` LIMIT ${MAX_FILAS_INFORME_FREE + 1}` : "";
  const modo = await modoActual(c.env.DB), db = c.env.DB;
  const { results } = await db.prepare(
    `SELECT p.id, p.numero AS recibo_numero, p.fecha_pago, p.comprobante_retencion, p.referencia,
            p.porcentaje_retencion, p.monto_recibido AS retenido_bs, p.monto_usd AS retenido_usd, p.tasa_e8, p.estado,
            d.id AS factura_id, d.numero AS factura_numero, COALESCE(d.es_nota_debito, 0) AS es_nota_debito,
            d.control_interno, d.control_fiscal, d.fecha_emision, d.cliente_rif, d.cliente_nombre,
            d.subtotal_bs AS base_imponible_bs, d.subtotal_usd AS base_imponible_usd
     FROM pagos p JOIN documentos d ON d.id = p.documento_id
     WHERE p.modo = ? AND COALESCE(p.es_retencion_islr, 0) = 1 AND p.moneda = 'BS' AND p.fecha_pago BETWEEN ? AND ?
     ORDER BY p.fecha_pago ASC, p.id ASC${limiteSql}`
  ).bind(modo, r.desde, r.hasta).all<Fila>();
  if (enFree && results.length > MAX_FILAS_INFORME_FREE) {
    return falla(c, 400, `Este periodo supera el límite de ${MAX_FILAS_INFORME_FREE} comprobantes en Plan Free. Acorta el rango de fechas.`);
  }

  const vigentes = results.filter((x) => x.estado === "VIGENTE");
  const totalRetBs = suma(vigentes, "retenido_bs");
  const totalRetUsd = suma(vigentes, "retenido_usd");
  const basesUnicas = sumarBasesUnicasPorFactura(vigentes);
  return c.json({
    ok: true,
    modo,
    desde: r.desde,
    hasta: r.hasta,
    filas: results,
    n_retenciones: vigentes.length,
    n_comprobantes: vigentes.length,
    n_anulados: results.length - vigentes.length,
    base_imponible_bs: basesUnicas.base_imponible_bs,
    base_imponible_usd: basesUnicas.base_imponible_usd,
    retenido_bs: totalRetBs,
    retenido_usd: totalRetUsd,
    total_retenido_bs: totalRetBs,
    total_retenido_usd: totalRetUsd,
  });
});

// ---------------------------------------------------------------- 4.3 Retenciones practicadas a proveedores (Agente de Retención IVA SPE / ISLR Decreto 1.808)
informes.get("/retenciones-compras", async (c) => {
  const r = rango(c); if (typeof r === "string") return falla(c, 400, r);
  const envObj = c.env as unknown as Record<string, unknown>;
  const enFree = esModoPlanFree(envObj);
  const limiteSql = enFree ? ` LIMIT ${MAX_FILAS_INFORME_FREE + 1}` : "";
  const modo = await modoActual(c.env.DB), db = c.env.DB;
  const tipo = texto(c.req.query("tipo"), 10).toUpperCase();
  const condTipo = tipo === "IVA" || tipo === "ISLR" ? ` AND rc.tipo_impuesto = ?` : "";
  const binds: (string | number)[] = [modo, r.desde, r.hasta];
  if (condTipo) binds.push(tipo);

  const { results } = await db
    .prepare(
      `SELECT rc.id, rc.compra_id, rc.tipo_impuesto, rc.periodo_ym, rc.correlativo, rc.numero_comprobante, rc.fecha_retencion,
              rc.proveedor_rif, rc.proveedor_nombre, rc.factura_numero, rc.control_numero, rc.compra_tipo_documento,
              rc.base_imponible_bs, rc.iva_compra_bs, rc.porcentaje_cent, rc.sustraendo_bs, rc.monto_retenido_bs,
              rc.concepto_codigo, rc.concepto_descripcion, rc.estado, rc.motivo_anulacion,
              co.fecha AS fecha_documento, co.total_bs AS total_compra_bs, co.expediente_importacion,
              (SELECT ca.factura_numero FROM compras ca WHERE ca.id = co.compra_afectada_id) AS documento_afectado
       FROM retenciones_compras rc JOIN compras co ON co.id = rc.compra_id
       WHERE rc.modo = ? AND rc.fecha_retencion BETWEEN ? AND ?${condTipo}
       ORDER BY rc.fecha_retencion ASC, rc.id ASC${limiteSql}`
    )
    .bind(...binds)
    .all<Fila>();
  if (enFree && results.length > MAX_FILAS_INFORME_FREE) {
    return falla(c, 400, `Este periodo supera el límite de ${MAX_FILAS_INFORME_FREE} retenciones en Plan Free. Acorta el rango de fechas.`);
  }

  const vigentes = results.filter((x) => x.estado === "VIGENTE");
  const vigIva = vigentes.filter((x) => x.tipo_impuesto === "IVA");
  const vigIslr = vigentes.filter((x) => x.tipo_impuesto === "ISLR");
  const tipo_contribuyente = await leerTipoContribuyente(db);
  return c.json({
    ok: true,
    modo,
    tipo_contribuyente,
    desde: r.desde,
    hasta: r.hasta,
    filas: results,
    n_vigentes: vigentes.length,
    n_iva: vigIva.length,
    n_islr: vigIslr.length,
    n_anuladas: results.length - vigentes.length,
    total_iva_retenido_bs: suma(vigIva, "monto_retenido_bs"),
    total_islr_retenido_bs: suma(vigIslr, "monto_retenido_bs"),
    total_retenido_bs: suma(vigentes, "monto_retenido_bs"),
  });
});

// Exportación TXT oficial SENIAT (Providencia SNAT/2025/000054) para enteramiento quincenal de Retenciones de IVA practicadas
informes.get("/retenciones-compras/txt-iva", async (c) => {
  const r = rango(c); if (typeof r === "string") return falla(c, 400, r);
  if (r.desde.slice(0, 7) !== r.hasta.slice(0, 7)) {
    return falla(c, 400, "El archivo TXT de Retenciones IVA SENIAT debe corresponder a un solo mes fiscal (mismo año y mes en «desde» y «hasta»).");
  }
  const modo = await modoActual(c.env.DB), db = c.env.DB;
  const [perfil, rets] = await Promise.all([
    db.prepare(`SELECT rif FROM perfil_emisor WHERE id = 1`).first<{ rif: string }>(),
    db
      .prepare(
        `SELECT rc.compra_id, rc.numero_comprobante, rc.proveedor_rif, rc.factura_numero, rc.control_numero,
                rc.compra_tipo_documento, rc.base_imponible_bs, rc.monto_retenido_bs, rc.periodo_ym,
                co.fecha AS fecha_documento, co.total_bs AS total_compra_bs, co.expediente_importacion,
                (SELECT ca.factura_numero FROM compras ca WHERE ca.id = co.compra_afectada_id) AS documento_afectado
         FROM retenciones_compras rc JOIN compras co ON co.id = rc.compra_id
         WHERE rc.modo = ? AND rc.tipo_impuesto = 'IVA' AND rc.estado = 'VIGENTE' AND rc.fecha_retencion BETWEEN ? AND ?
         ORDER BY rc.numero_comprobante ASC, rc.id ASC`
      )
      .bind(modo, r.desde, r.hasta)
      .all<Fila>(),
  ]);
  const compraIds = [...new Set(rets.results.map((x) => Number(x.compra_id)).filter((id) => Number.isInteger(id) && id > 0))];
  const impsPorCompra = new Map<number, { alicuota_cent: number; base_bs: number; iva_bs: number }[]>();
  if (compraIds.length > 0) {
    const placeholders = compraIds.map(() => "?").join(",");
    const impsRes = await db
      .prepare(`SELECT compra_id, alicuota_cent, base_bs, iva_bs FROM compra_impuestos WHERE compra_id IN (${placeholders}) ORDER BY alicuota_cent ASC`)
      .bind(...compraIds)
      .all<Fila>();
    for (const imp of impsRes.results) {
      const cid = Number(imp.compra_id);
      const lista = impsPorCompra.get(cid) ?? [];
      lista.push({
        alicuota_cent: Number(imp.alicuota_cent ?? 0) || 0,
        base_bs: Number(imp.base_bs ?? 0) || 0,
        iva_bs: Number(imp.iva_bs ?? 0) || 0,
      });
      impsPorCompra.set(cid, lista);
    }
  }
  const periodoYm = r.desde.slice(0, 7);
  const filasTxt = expandirFilasTxtRetencionIvaPorAlicuota(
    rets.results.map((x) => ({
      fecha_documento: String(x.fecha_documento ?? ""),
      tipo_documento: String(x.compra_tipo_documento ?? "FACTURA"),
      proveedor_rif: String(x.proveedor_rif ?? ""),
      factura_numero: String(x.factura_numero ?? ""),
      control_numero: x.control_numero ?? null,
      total_compra_bs: Number(x.total_compra_bs ?? 0) || 0,
      base_imponible_bs: Number(x.base_imponible_bs ?? 0) || 0,
      monto_retenido_bs: Number(x.monto_retenido_bs ?? 0) || 0,
      documento_afectado: x.documento_afectado ?? null,
      numero_comprobante: String(x.numero_comprobante ?? ""),
      expediente_importacion: x.expediente_importacion ?? null,
      impuestos: impsPorCompra.get(Number(x.compra_id)) ?? [],
    }))
  );
  const txt = generarTxtRetencionIvaSeniat(String(perfil?.rif ?? ""), periodoYm, filasTxt);
  const nombre = `Retenciones-IVA-SENIAT-${r.desde}_${r.hasta}${modo === "PRACTICA" ? "-PRACTICA" : ""}.txt`;
  return new Response(txt, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="${nombre}"`,
      "Cache-Control": "no-store",
    },
  });
});

// Exportación XML oficial SENIAT (Decreto 1.808) para declaración mensual de Retenciones de ISLR practicadas
informes.get("/retenciones-compras/xml-islr", async (c) => {
  const r = rango(c); if (typeof r === "string") return falla(c, 400, r);
  if (r.desde.slice(0, 7) !== r.hasta.slice(0, 7)) {
    return falla(c, 400, "El archivo XML de Retenciones ISLR SENIAT debe corresponder a un solo mes fiscal (mismo año y mes en «desde» y «hasta»).");
  }
  const modo = await modoActual(c.env.DB), db = c.env.DB;
  const [perfil, rets] = await Promise.all([
    db.prepare(`SELECT rif FROM perfil_emisor WHERE id = 1`).first<{ rif: string }>(),
    db
      .prepare(
        `SELECT rc.proveedor_rif, rc.factura_numero, rc.control_numero, rc.fecha_retencion,
                rc.concepto_codigo, rc.base_imponible_bs, rc.porcentaje_cent
         FROM retenciones_compras rc
         WHERE rc.modo = ? AND rc.tipo_impuesto = 'ISLR' AND rc.estado = 'VIGENTE' AND rc.fecha_retencion BETWEEN ? AND ?
         ORDER BY rc.numero_comprobante ASC, rc.id ASC`
      )
      .bind(modo, r.desde, r.hasta)
      .all<Fila>(),
  ]);
  const periodoYm = r.desde.slice(0, 7);
  const xml = generarXmlRetencionIslrSeniat(
    String(perfil?.rif ?? ""),
    periodoYm,
    rets.results.map((x) => ({
      proveedor_rif: String(x.proveedor_rif ?? ""),
      factura_numero: String(x.factura_numero ?? ""),
      control_numero: x.control_numero ?? null,
      fecha_operacion: String(x.fecha_retencion ?? ""),
      concepto_codigo: String(x.concepto_codigo ?? "").trim(),
      base_imponible_bs: Number(x.base_imponible_bs ?? 0) || 0,
      porcentaje_cent: Number(x.porcentaje_cent ?? 0) || 0,
    }))
  );
  const nombre = `Retenciones-ISLR-SENIAT-${r.desde}_${r.hasta}${modo === "PRACTICA" ? "-PRACTICA" : ""}.xml`;
  return new Response(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Content-Disposition": `attachment; filename="${nombre}"`,
      "Cache-Control": "no-store",
    },
  });
});

// ---------------------------------------------------------------- envío de cierre contable mensual con CSV adjuntos por correo
informes.post("/enviar-cierre", async (c) => {
  const b = await leerJson(c), u = c.get("usuario");
  const mes = texto(b.mes, 7) || fechaCaracas().slice(0, 7);
  const emailExtra = texto(b.email, 120).toLowerCase() || undefined;
  const inqCod = c.get("inquilinoCodigo") || "principal";
  const res = await enviarCierreMensualInquilino(c.env.DB, c.env as unknown as Record<string, string>, mes, emailExtra, inqCod);
  if (!res.ok) return falla(c, 400, res.error);
  await auditar(c, u.id, "CIERRE_MENSUAL_CORREO", `${mes} -> ${res.destinos.join(",")}`);
  return c.json({ ok: true, mes: res.mes, destinos: res.destinos, destinatarios: res.destinos });
});

export default informes;
