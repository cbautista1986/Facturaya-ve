// Módulo INFORMES COMERCIALES (NO FISCALES · v6.0.17): /api/informes/comercial/:tipo
// SOLO LECTURA: reportes gerenciales derivados de las ventas, clientes, catálogo y compras existentes.
// Toda la matemática monetaria y porcentual corre en enteros / BigInt exactos (cero punto flotante).
import { Hono } from "hono";
import { falla, fechaCaracas, modoActual, requiereSesion, type Ctx, type Env } from "../comun";
import { MAX_DIAS_INFORME_FREE } from "./informes";
import { esModoPlanFree } from "../seguridad";
import { tiene } from "../permisos";

const comerciales = new Hono<Env>();
comerciales.use("*", requiereSesion);

type Fila = Record<string, any>;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const fechaValida = (f: string) => FECHA.test(f) && new Date(`${f}T12:00:00Z`).toISOString().slice(0, 10) === f;

function rango(c: Ctx): { desde: string; hasta: string } | string {
  const hoy = fechaCaracas();
  const desde = c.req.query("desde") ?? `${hoy.slice(0, 8)}01`;
  const hasta = c.req.query("hasta") ?? hoy;
  if (!fechaValida(desde) || !fechaValida(hasta)) return "Las fechas deben tener la forma AAAA-MM-DD.";
  if (desde > hasta) return "La fecha «desde» no puede ser posterior a «hasta».";
  const dias = Math.round((Date.parse(hasta) - Date.parse(desde)) / 86400000);
  if (dias > 366) return "El periodo no puede pasar de un año.";
  const envObj = c.env as unknown as Record<string, unknown>;
  if (esModoPlanFree(envObj) && dias > MAX_DIAS_INFORME_FREE) {
    return `En Plan Free el periodo máximo para este reporte es de ${MAX_DIAS_INFORME_FREE} días (2 meses). Acorta el rango de fechas o consulta mes a mes.`;
  }
  return { desde, hasta };
}

/** Calcula porcentaje en centésimas (ej. 1250 = 12,50%) con BigInt exacto. */
function pctCent(parte: number, total: number): number {
  const p = BigInt(Math.trunc(Number(parte) || 0));
  const t = BigInt(Math.trunc(Number(total) || 0));
  if (t <= 0n) return 0;
  const signo = p < 0n ? -1n : 1n;
  const absP = p < 0n ? -p : p;
  return Number(signo * ((absP * 10000n + t / 2n) / t));
}

/** Calcula variación porcentual en centésimas ((actual - base) / base) con BigInt exacto. */
function varPctCent(actual: number, base: number): number {
  const a = BigInt(Math.trunc(Number(actual) || 0));
  const b = BigInt(Math.trunc(Number(base) || 0));
  if (b === 0n) return 0;
  const diff = a - b;
  const absB = b < 0n ? -b : b;
  const signo = diff < 0n ? -1n : 1n;
  const absDiff = diff < 0n ? -diff : diff;
  return Number(signo * ((absDiff * 10000n + absB / 2n) / absB));
}

const DIAS_SEMANA_ES = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const FRANJAS_ES = [
  { clave: "00-07", etiqueta: "Madrugada (00:00–07:59)" },
  { clave: "08-11", etiqueta: "Mañana (08:00–11:59)" },
  { clave: "12-15", etiqueta: "Mediodía (12:00–15:59)" },
  { clave: "16-19", etiqueta: "Tarde (16:00–19:59)" },
  { clave: "20-23", etiqueta: "Noche (20:00–23:59)" },
];

function franjaDeHora(h: number): string {
  if (h < 8) return "00-07";
  if (h < 12) return "08-11";
  if (h < 16) return "12-15";
  if (h < 20) return "16-19";
  return "20-23";
}

function esAdmin(c: Ctx): boolean {
  const u = c.get("usuario");
  return tiene(u.rol, "admin", u.email, c.env as unknown as Record<string, unknown>);
}

comerciales.get("/:tipo", async (c) => {
  const tipo = String(c.req.param("tipo") || "").trim().toLowerCase();
  const r = rango(c);
  if (typeof r === "string") return falla(c, 400, r);
  const db = c.env.DB;
  const modo = await modoActual(db);

  // 1) Productos / servicios más y menos vendidos (restando Notas de Crédito)
  if (tipo === "productos") {
    const { results } = await db.prepare(
      `SELECT COALESCE(r.catalogo_id, 0) AS catalogo_id,
              r.descripcion,
              r.tipo,
              SUM(CASE WHEN d.es_nota_credito = 1 THEN -r.cantidad_milli ELSE r.cantidad_milli END) AS cantidad_milli,
              SUM(CASE WHEN d.es_nota_credito = 1 THEN -r.monto_usd ELSE r.monto_usd END) AS ingreso_usd,
              COUNT(DISTINCT CASE WHEN d.es_nota_credito = 0 AND COALESCE(d.es_nota_debito, 0) = 0 THEN d.id END) AS n_facturas
       FROM documento_renglones r
       JOIN documentos d ON d.id = r.documento_id
       WHERE d.tipo = 'FACTURA' AND d.modo = ? AND d.estado = 'EMITIDO' AND d.fecha_emision BETWEEN ? AND ?
       GROUP BY COALESCE(r.catalogo_id, 0), r.descripcion, r.tipo
       ORDER BY cantidad_milli DESC, ingreso_usd DESC`
    ).bind(modo, r.desde, r.hasta).all<Fila>();

    const totalIngreso = results.reduce((s, x) => s + Math.trunc(Number(x.ingreso_usd) || 0), 0);
    const totalCant = results.reduce((s, x) => s + Math.trunc(Number(x.cantidad_milli) || 0), 0);
    const filas = results.map((x) => {
      const ing = Math.trunc(Number(x.ingreso_usd) || 0);
      return {
        catalogo_id: Number(x.catalogo_id) || null,
        descripcion: String(x.descripcion || ""),
        tipo: String(x.tipo || "SERVICIO"),
        cantidad_milli: Math.trunc(Number(x.cantidad_milli) || 0),
        ingreso_usd: ing,
        n_facturas: Math.trunc(Number(x.n_facturas) || 0),
        participacion_pct_cent: pctCent(ing, totalIngreso),
      };
    });
    return c.json({
      ok: true,
      tipo: "productos",
      modo,
      desde: r.desde,
      hasta: r.hasta,
      total_ingreso_usd: totalIngreso,
      total_cantidad_milli: totalCant,
      filas,
    });
  }

  // 2) Rentabilidad por producto / servicio (EXCLUSIVO ADMIN)
  if (tipo === "rentabilidad") {
    if (!esAdmin(c)) return falla(c, 403, "Este reporte de rentabilidad es exclusivo del Administrador.");
    const { results } = await db.prepare(
      `SELECT COALESCE(r.catalogo_id, 0) AS catalogo_id,
              r.descripcion,
              r.tipo,
              SUM(CASE WHEN d.es_nota_credito = 1 THEN -r.cantidad_milli ELSE r.cantidad_milli END) AS cantidad_milli,
              SUM(CASE WHEN d.es_nota_credito = 1 THEN -r.monto_usd ELSE r.monto_usd END) AS ingreso_usd,
              SUM(CASE WHEN r.costo_usd IS NULL THEN 0
                       WHEN d.es_nota_credito = 1 THEN -((r.costo_usd * r.cantidad_milli + 500) / 1000)
                       ELSE ((r.costo_usd * r.cantidad_milli + 500) / 1000) END) AS costo_total_usd
       FROM documento_renglones r
       JOIN documentos d ON d.id = r.documento_id
       WHERE d.tipo = 'FACTURA' AND d.modo = ? AND d.estado = 'EMITIDO' AND d.fecha_emision BETWEEN ? AND ?
       GROUP BY COALESCE(r.catalogo_id, 0), r.descripcion, r.tipo`
    ).bind(modo, r.desde, r.hasta).all<Fila>();

    let totIng = 0, totCosto = 0;
    const filas = results.map((x) => {
      const ing = Math.trunc(Number(x.ingreso_usd) || 0);
      const costo = Math.trunc(Number(x.costo_total_usd) || 0);
      const gan = ing - costo;
      totIng += ing;
      totCosto += costo;
      return {
        catalogo_id: Number(x.catalogo_id) || null,
        descripcion: String(x.descripcion || ""),
        tipo: String(x.tipo || "SERVICIO"),
        cantidad_milli: Math.trunc(Number(x.cantidad_milli) || 0),
        ingreso_usd: ing,
        costo_total_usd: costo,
        ganancia_usd: gan,
        margen_pct_cent: pctCent(gan, ing),
      };
    }).sort((a, b) => b.ganancia_usd - a.ganancia_usd);

    const totGan = totIng - totCosto;
    return c.json({
      ok: true,
      tipo: "rentabilidad",
      modo,
      desde: r.desde,
      hasta: r.hasta,
      total_ingreso_usd: totIng,
      total_costo_usd: totCosto,
      total_ganancia_usd: totGan,
      margen_global_pct_cent: pctCent(totGan, totIng),
      filas,
    });
  }

  // 3) Clientes frecuentes y mejores compradores
  if (tipo === "clientes") {
    const { results } = await db.prepare(
      `SELECT COALESCE(d.cliente_rif, '') AS cliente_rif,
              COALESCE(d.cliente_nombre, 'Sin nombre') AS cliente_nombre,
              COUNT(CASE WHEN d.es_nota_credito = 0 AND COALESCE(d.es_nota_debito, 0) = 0 THEN 1 END) AS n_facturas,
              COUNT(CASE WHEN d.es_nota_credito = 1 THEN 1 END) AS n_nc,
              SUM(CASE WHEN d.es_nota_credito = 1 THEN -d.total_usd ELSE d.total_usd END) AS total_usd,
              MAX(d.fecha_emision) AS ultima_compra
       FROM documentos d
       WHERE d.tipo = 'FACTURA' AND d.modo = ? AND d.estado = 'EMITIDO' AND d.fecha_emision BETWEEN ? AND ?
       GROUP BY COALESCE(d.cliente_rif, ''), COALESCE(d.cliente_nombre, 'Sin nombre')
       ORDER BY total_usd DESC, n_facturas DESC`
    ).bind(modo, r.desde, r.hasta).all<Fila>();

    const totalGlobal = results.reduce((s, x) => s + Math.trunc(Number(x.total_usd) || 0), 0);
    const filas = results.map((x) => {
      const tot = Math.trunc(Number(x.total_usd) || 0);
      const nFact = Math.trunc(Number(x.n_facturas) || 0);
      const totBig = BigInt(tot);
      const absTot = totBig < 0n ? -totBig : totBig;
      const sgn = totBig < 0n ? -1n : 1n;
      const ticketProm = nFact > 0 ? Number(sgn * ((absTot + BigInt(Math.trunc(nFact / 2))) / BigInt(nFact))) : 0;
      return {
        cliente_rif: String(x.cliente_rif || ""),
        cliente_nombre: String(x.cliente_nombre || ""),
        n_facturas: nFact,
        n_nc: Math.trunc(Number(x.n_nc) || 0),
        total_usd: tot,
        ticket_promedio_usd: ticketProm,
        ultima_compra: String(x.ultima_compra || ""),
        participacion_pct_cent: pctCent(tot, totalGlobal),
      };
    });
    return c.json({
      ok: true,
      tipo: "clientes",
      modo,
      desde: r.desde,
      hasta: r.hasta,
      total_usd: totalGlobal,
      n_clientes: filas.length,
      filas,
    });
  }

  // 4) Días de semana y franjas horarias (VET = UTC-4 desde emitido_en)
  if (tipo === "dias-horas") {
    const { results } = await db.prepare(
      `SELECT CAST(strftime('%w', datetime(COALESCE(d.emitido_en, d.creado_en), '-4 hours')) AS INTEGER) AS dow,
              CAST(strftime('%H', datetime(COALESCE(d.emitido_en, d.creado_en), '-4 hours')) AS INTEGER) AS hora,
              COUNT(*) AS n_docs,
              SUM(d.total_usd) AS total_usd
       FROM documentos d
       WHERE d.tipo = 'FACTURA' AND d.es_nota_credito = 0 AND COALESCE(d.es_nota_debito, 0) = 0
         AND d.modo = ? AND d.estado = 'EMITIDO' AND d.fecha_emision BETWEEN ? AND ?
       GROUP BY dow, hora`
    ).bind(modo, r.desde, r.hasta).all<Fila>();

    const porDia = DIAS_SEMANA_ES.map((nombre, idx) => ({ dia_idx: idx, dia: nombre, n_facturas: 0, total_usd: 0 }));
    const porFranjaMap = new Map<string, { franja: string; etiqueta: string; n_facturas: number; total_usd: number }>();
    for (const f of FRANJAS_ES) porFranjaMap.set(f.clave, { franja: f.clave, etiqueta: f.etiqueta, n_facturas: 0, total_usd: 0 });

    let totalDocs = 0, totalUsd = 0;
    for (const x of results) {
      const dow = Math.max(0, Math.min(6, Math.trunc(Number(x.dow) || 0)));
      const hora = Math.max(0, Math.min(23, Math.trunc(Number(x.hora) || 0)));
      const n = Math.trunc(Number(x.n_docs) || 0);
      const tot = Math.trunc(Number(x.total_usd) || 0);
      porDia[dow].n_facturas += n;
      porDia[dow].total_usd += tot;
      const fr = porFranjaMap.get(franjaDeHora(hora));
      if (fr) {
        fr.n_facturas += n;
        fr.total_usd += tot;
      }
      totalDocs += n;
      totalUsd += tot;
    }

    const filas = [
      ...porDia.map((d) => ({ grupo: "Día", etiqueta: d.dia, n_facturas: d.n_facturas, total_usd: d.total_usd, participacion_pct_cent: pctCent(d.total_usd, totalUsd) })),
      ...[...porFranjaMap.values()].map((f) => ({ grupo: "Franja (VET)", etiqueta: f.etiqueta, n_facturas: f.n_facturas, total_usd: f.total_usd, participacion_pct_cent: pctCent(f.total_usd, totalUsd) })),
    ];
    return c.json({
      ok: true,
      tipo: "dias-horas",
      modo,
      desde: r.desde,
      hasta: r.hasta,
      total_facturas: totalDocs,
      total_usd: totalUsd,
      por_dia: porDia,
      por_franja: [...porFranjaMap.values()],
      filas,
    });
  }

  // 5) Mejores y peores meses de venta con variación % vs mes anterior
  if (tipo === "meses") {
    const { results } = await db.prepare(
      `SELECT substr(d.fecha_emision, 1, 7) AS mes,
              COUNT(CASE WHEN d.es_nota_credito = 0 AND COALESCE(d.es_nota_debito, 0) = 0 THEN 1 END) AS n_facturas,
              COUNT(CASE WHEN d.es_nota_credito = 1 THEN 1 END) AS n_nc,
              SUM(CASE WHEN d.es_nota_credito = 1 THEN -d.total_usd ELSE d.total_usd END) AS total_usd
       FROM documentos d
       WHERE d.tipo = 'FACTURA' AND d.modo = ? AND d.estado = 'EMITIDO' AND d.fecha_emision BETWEEN ? AND ?
       GROUP BY substr(d.fecha_emision, 1, 7)
       ORDER BY mes ASC`
    ).bind(modo, r.desde, r.hasta).all<Fila>();

    let prevTotal = 0;
    let totalGlobal = 0;
    const filas = results.map((x, idx) => {
      const tot = Math.trunc(Number(x.total_usd) || 0);
      totalGlobal += tot;
      const varCent = idx === 0 ? 0 : varPctCent(tot, prevTotal);
      prevTotal = tot;
      return {
        mes: String(x.mes || ""),
        n_facturas: Math.trunc(Number(x.n_facturas) || 0),
        n_nc: Math.trunc(Number(x.n_nc) || 0),
        total_usd: tot,
        variacion_pct_cent: varCent,
      };
    });
    return c.json({
      ok: true,
      tipo: "meses",
      modo,
      desde: r.desde,
      hasta: r.hasta,
      total_usd: totalGlobal,
      filas,
    });
  }

  // 6) Proveedores a los que más compramos (+ % del gasto)
  if (tipo === "proveedores") {
    const { results } = await db.prepare(
      `SELECT c.proveedor_rif,
              c.proveedor_nombre,
              COUNT(CASE WHEN COALESCE(c.tipo_documento, 'FACTURA') != 'NOTA_CREDITO' THEN 1 END) AS n_compras,
              SUM(CASE WHEN COALESCE(c.tipo_documento, 'FACTURA') = 'NOTA_CREDITO' THEN -c.total_usd ELSE c.total_usd END) AS total_usd
       FROM compras c
       WHERE c.modo = ? AND c.estado = 'REGISTRADA' AND c.fecha BETWEEN ? AND ?
       GROUP BY c.proveedor_rif, c.proveedor_nombre
       ORDER BY total_usd DESC, n_compras DESC`
    ).bind(modo, r.desde, r.hasta).all<Fila>();

    const totalGasto = results.reduce((s, x) => s + Math.trunc(Number(x.total_usd) || 0), 0);
    const filas = results.map((x) => {
      const tot = Math.trunc(Number(x.total_usd) || 0);
      return {
        proveedor_rif: String(x.proveedor_rif || ""),
        proveedor_nombre: String(x.proveedor_nombre || ""),
        n_compras: Math.trunc(Number(x.n_compras) || 0),
        total_usd: tot,
        participacion_pct_cent: pctCent(tot, totalGasto),
      };
    });
    return c.json({
      ok: true,
      tipo: "proveedores",
      modo,
      desde: r.desde,
      hasta: r.hasta,
      total_usd: totalGasto,
      filas,
    });
  }

  // 7) Evolución de precios en ventas y compras (inicial, final, mínimo, máximo y variación %)
  if (tipo === "precios") {
    const [ventasRes, comprasRes] = await Promise.all([
      db.prepare(
        `SELECT r.descripcion, d.fecha_emision AS fecha, r.precio_usd, d.id AS doc_id
         FROM documento_renglones r
         JOIN documentos d ON d.id = r.documento_id
         WHERE d.tipo = 'FACTURA' AND d.es_nota_credito = 0 AND COALESCE(d.es_nota_debito, 0) = 0
           AND d.modo = ? AND d.estado = 'EMITIDO' AND d.fecha_emision BETWEEN ? AND ?
         ORDER BY d.fecha_emision ASC, d.id ASC`
      ).bind(modo, r.desde, r.hasta).all<Fila>(),
      db.prepare(
        `SELECT c.fecha, c.id AS doc_id, c.renglones_json
         FROM compras c
         WHERE c.modo = ? AND c.estado = 'REGISTRADA' AND COALESCE(c.tipo_documento, 'FACTURA') != 'NOTA_CREDITO'
           AND c.fecha BETWEEN ? AND ?
         ORDER BY c.fecha ASC, c.id ASC`
      ).bind(modo, r.desde, r.hasta).all<Fila>(),
    ]);

    type PuntoPrecio = {
      origen: "VENTA" | "COMPRA";
      descripcion: string;
      precio_inicial_usd: number;
      fecha_inicial: string;
      precio_final_usd: number;
      fecha_final: string;
      precio_min_usd: number;
      precio_max_usd: number;
      muestras: number;
    };
    const mapa = new Map<string, PuntoPrecio>();
    const registrar = (origen: "VENTA" | "COMPRA", descRaw: string, fechaRaw: string, precioRaw: number) => {
      const desc = String(descRaw || "").trim();
      const precio = Math.trunc(Number(precioRaw) || 0);
      if (!desc || precio <= 0) return;
      const clave = `${origen}::${desc.toUpperCase()}`;
      const prev = mapa.get(clave);
      if (!prev) {
        mapa.set(clave, {
          origen,
          descripcion: desc,
          precio_inicial_usd: precio,
          fecha_inicial: fechaRaw,
          precio_final_usd: precio,
          fecha_final: fechaRaw,
          precio_min_usd: precio,
          precio_max_usd: precio,
          muestras: 1,
        });
      } else {
        prev.precio_final_usd = precio;
        prev.fecha_final = fechaRaw;
        if (precio < prev.precio_min_usd) prev.precio_min_usd = precio;
        if (precio > prev.precio_max_usd) prev.precio_max_usd = precio;
        prev.muestras += 1;
      }
    };

    for (const v of ventasRes.results || []) {
      registrar("VENTA", String(v.descripcion || ""), String(v.fecha || ""), Number(v.precio_usd || 0));
    }
    const adminPuedeVerCostos = esAdmin(c);
    if (adminPuedeVerCostos || tiene(c.get("usuario").rol, "inventario", c.get("usuario").email, c.env as unknown as Record<string, unknown>) || tiene(c.get("usuario").rol, "informes_contador", c.get("usuario").email, c.env as unknown as Record<string, unknown>)) {
      for (const co of comprasRes.results || []) {
        let items: Fila[] = [];
        try {
          const parsed = JSON.parse(String(co.renglones_json || "[]"));
          if (Array.isArray(parsed)) items = parsed;
        } catch {
          items = [];
        }
        for (const it of items) {
          const costo = Math.trunc(Number(it?.costo_usd ?? it?.precio_usd ?? 0) || 0);
          registrar("COMPRA", String(it?.descripcion || it?.nombre || ""), String(co.fecha || ""), costo);
        }
      }
    }

    const filas = [...mapa.values()]
      .map((p) => ({
        ...p,
        variacion_pct_cent: varPctCent(p.precio_final_usd, p.precio_inicial_usd),
      }))
      .sort((a, b) => Math.abs(b.variacion_pct_cent) - Math.abs(a.variacion_pct_cent) || a.descripcion.localeCompare(b.descripcion));

    return c.json({
      ok: true,
      tipo: "precios",
      modo,
      desde: r.desde,
      hasta: r.hasta,
      filas,
    });
  }

  return falla(c, 404, "Tipo de reporte comercial no reconocido.");
});

export default comerciales;
