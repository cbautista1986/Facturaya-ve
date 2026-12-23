// Módulo DOCUMENTOS (presupuestos, facturas y notas de crédito): /api/documentos
// Ciclo de vida: BORRADOR (editable, sin número) -> EMITIDO (número asignado, ya no se modifica) -> ANULADO.
// Un presupuesto emitido pasa a FACTURADO cuando se emite la factura creada desde él.
// Una factura emitida puede recibir Devoluciones mediante Nota de Crédito (es_nota_credito = 1) conforme a la Providencia SENIAT SNAT/2011/0071.
import { Hono } from "hono";
import { aCantidadMilli, aRifSeniat, aTasaE8, calcular, cantidadTexto, redondear } from "../../public/dinero.js";
import { enviarCorreo } from "../correo";
import { costoPromedio, guardaSaldo, movimiento, saldos, valorSalida } from "../stock";
import { esSuperAdmin, veCostos } from "../permisos";
import { sha256 } from "../seguridad";
import { anularFacturaImprentaDigital, solicitarControlImprentaDigital } from "./sistema";
import { EMAIL, PAGADO, aCentavos, auditar, comodin, falla, fechaCaracas, idParam, leerBytesLimitados, leerJson, masDias, modoActual, parametrosVigentes, requiereSesion, texto, type Ctx, type Env } from "../comun";
import { leerTipoContribuyente, normalizarTipoContribuyente, reglasRegimen } from "../regimen";
import {
  CONTROL_FISCAL_FORMATOS_DEFECTO,
  calcularBaseIgtfNcSugerida,
  esTipoExencionValido,
  evaluarAnulacionDocumento,
  evaluarSaltoSecuenciaControlFiscal,
  evaluarVentanaCorreccionControlFiscal,
  normalizarTipoExencion,
  parsearFormatosControlFiscal,
  puedeInvocarImprentaDigital,
  resolverBaseIgtfFacturaUsd,
  resolverProvidenciaFacturacionVigente,
  validarFormatoControlFiscal,
  validarIgtfNotaCredito,
  type TipoExencion,
} from "../reglas-fiscales";
import { PROVEEDOR_CG, PROVEEDOR_TFHKA, leerConfigImprentaCompleta, validarDocumentoIdentidadCg, validarUrlPdfSegura } from "../imprenta-cg";
import { descargarPdfTfhka } from "../imprenta-tfhka";
import { validarTasaFiscalVigente } from "../tasa-bcv";

const documentos = new Hono<Env>();
documentos.use("*", requiereSesion);

async function codigoProvidenciaVigente(db: D1Database, fechaIso?: string | null): Promise<string> {
  const { results } = await db
    .prepare(
      `SELECT clave, valor FROM parametros_fiscales
       WHERE clave IN ('providencia_facturacion_vigente', 'providencia_facturacion_entrada_vigor')
       ORDER BY vigente_desde DESC`
    )
    .all<{ clave: string; valor: string }>()
    .catch(() => ({ results: [] as { clave: string; valor: string }[] }));
  const paramVal = String(results.find((r) => r.clave === "providencia_facturacion_vigente")?.valor ?? "").trim() || null;
  const entradaVigor = String(results.find((r) => r.clave === "providencia_facturacion_entrada_vigor")?.valor ?? "").trim() || undefined;
  return resolverProvidenciaFacturacionVigente(fechaIso || fechaCaracas(), paramVal, entradaVigor).codigo;
}

async function validarAmbienteImprentaParaEmisionReal(
  db: D1Database,
  envObj: Record<string, unknown>,
  medio: string | null | undefined,
  modo: string | null | undefined,
  usuario: { rol: string; email: string },
  body: Record<string, unknown>
): Promise<
  | { ok: true; forzado_pruebas: boolean; forzado_sin_configurar: boolean; ambiente_imprenta: string | null }
  | { ok: false; status: 409 | 503; codigo: string; error: string; puede_forzar: boolean }
> {
  if (modo !== "REAL" || medio !== "IMPRENTA_DIGITAL") {
    return { ok: true, forzado_pruebas: false, forzado_sin_configurar: false, ambiente_imprenta: null };
  }
  let cfgImp: Awaited<ReturnType<typeof leerConfigImprentaCompleta>>;
  try {
    cfgImp = await leerConfigImprentaCompleta(db, envObj);
    if (!cfgImp.clave_clara) {
      const filaClaveRaw = await db
        .prepare(`SELECT valor FROM integraciones WHERE clave = 'imprenta_clave'`)
        .first<{ valor?: string }>();
      if (filaClaveRaw?.valor && String(filaClaveRaw.valor).trim()) {
        throw new Error("La clave guardada en integraciones (imprenta_clave) no pudo descifrarse con la MASTER_KEY vigente.");
      }
    }
  } catch (err) {
    console.error("[imprenta] Error leyendo/descifrando configuración de imprenta:", err);
    return {
      ok: false,
      status: 503,
      codigo: "IMPRENTA_CONFIG_ILEGIBLE",
      error: "No se pudo leer o descifrar la configuración de la Imprenta Digital. Verifica MASTER_KEY y la configuración en Ajustes antes de emitir.",
      puede_forzar: false,
    };
  }
  const puedeForzar = esSuperAdmin(usuario.rol, usuario.email, envObj);
  if (!cfgImp || !cfgImp.url || !cfgImp.usuario || !cfgImp.clave_clara) {
    const confirmaSinConfig =
      body?.confirmar_imprenta_sin_configurar === true ||
      body?.confirmar_imprenta_sin_configurar === 1 ||
      body?.confirmar_imprenta_sin_configurar === "1";
    if (puedeForzar && confirmaSinConfig) {
      return { ok: true, forzado_pruebas: false, forzado_sin_configurar: true, ambiente_imprenta: cfgImp?.ambiente ?? null };
    }
    return {
      ok: false,
      status: 409,
      codigo: "IMPRENTA_NO_CONFIGURADA",
      error: "Configura primero tu imprenta digital en Producción antes de emitir facturas reales.",
      puede_forzar: puedeForzar,
    };
  }
  if (cfgImp.ambiente === "PRODUCCION") {
    return { ok: true, forzado_pruebas: false, forzado_sin_configurar: false, ambiente_imprenta: cfgImp.ambiente };
  }
  const confirmaForzar =
    body?.confirmar_imprenta_pruebas === true ||
    body?.confirmar_imprenta_pruebas === 1 ||
    body?.confirmar_imprenta_pruebas === "1";
  if (puedeForzar && confirmaForzar) {
    return { ok: true, forzado_pruebas: true, forzado_sin_configurar: false, ambiente_imprenta: cfgImp.ambiente };
  }
  return {
    ok: false,
    status: 409,
    codigo: "IMPRENTA_EN_PRUEBAS",
    error: "Tu empresa está en modo fiscal real, pero tu imprenta sigue en ambiente de Pruebas. Cambia a Producción antes de emitir.",
    puede_forzar: puedeForzar,
  };
}

async function prepararEmisorDeduplicado(db: D1Database, perfil: Record<string, any>) {
  const logoRaw = typeof perfil?.logo_base64 === "string" && perfil.logo_base64.trim() ? perfil.logo_base64.trim() : null;
  const logoHash = logoRaw ? await sha256(logoRaw) : null;
  const stmtLogo = logoHash && logoRaw
    ? db.prepare(`INSERT OR IGNORE INTO emisor_logos (hash, logo_base64) VALUES (?, ?)`).bind(logoHash, logoRaw)
    : null;
  return {
    stmtLogo,
    emisor: {
      nombre_razon_social: perfil?.nombre_razon_social,
      rif: aRifSeniat(perfil?.rif || ""),
      direccion_fiscal: perfil?.direccion_fiscal,
      telefono: perfil?.telefono,
      email: perfil?.email,
      tipo_contribuyente: normalizarTipoContribuyente(perfil?.tipo_contribuyente, perfil?.igtf_activo),
      logo_hash: logoHash,
      logo_base64: null as string | null,
    },
  };
}

async function resolverLogoEmisor(db: D1Database, emisorPrevio: Record<string, any>, perfilActual: Record<string, any> | null) {
  if (emisorPrevio?.logo_base64) return String(emisorPrevio.logo_base64);
  if (emisorPrevio?.logo_hash) {
    const fila = await db
      .prepare(`SELECT logo_base64 FROM emisor_logos WHERE hash = ?`)
      .bind(String(emisorPrevio.logo_hash))
      .first<{ logo_base64: string }>()
      .catch(() => null);
    if (fila?.logo_base64) return fila.logo_base64;
  }
  return perfilActual?.logo_base64 ?? null;
}

type Linea = {
  catalogo_id: number | null;
  tipo: "SERVICIO" | "PRODUCTO";
  descripcion: string;
  cantidad_milli: number;
  precio_usd: number;
  costo_usd: number | null;
  alicuota_cent: number;
  tipo_exencion: TipoExencion;
};
type Fila = Record<string, any>;

async function validarRifParaCgSiAplica(
  db: D1Database,
  envObj: Record<string, unknown>,
  medio: string | null | undefined,
  modo: string | null | undefined,
  rif: string | null | undefined
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!puedeInvocarImprentaDigital(medio, modo)) return { ok: true };
  const cfg = await leerConfigImprentaCompleta(db, envObj).catch(() => null);
  if (!cfg || cfg.proveedor_tipo !== PROVEEDOR_CG) return { ok: true };
  const val = validarDocumentoIdentidadCg(String(rif ?? ""));
  if (!val.ok) return { ok: false, error: val.error };
  return { ok: true };
}

const COLUMNAS_SIN_COSTO = `id, tipo, es_nota_credito, COALESCE(es_nota_debito, 0) AS es_nota_debito, factura_afectada_id, motivo_nc, estado, modo, numero, control_interno, control_fiscal, control_fiscal_registrado_en, entregado_en, fiscal_serial, medio,
  presupuesto_id, cliente_id, cliente_rif, cliente_nombre, cliente_direccion, cliente_whatsapp, cliente_email, nota, fecha_emision, emitido_en,
  tasa_e8, tasa_cargada_en, subtotal_usd, iva_usd, aplica_igtf, igtf_alicuota_cent, igtf_base_usd, igtf_usd, total_usd,
  subtotal_bs, iva_bs, igtf_base_bs, igtf_bs, total_bs, parametros_json, emisor_json, anulado_en, motivo_anulacion, creado_en, condicion, dias_credito, vence_el`;
const COLUMNAS = `${COLUMNAS_SIN_COSTO}, costo_total_usd`;

function leerBaseIgtfOpcional(b: Record<string, unknown>): number | null | "INVALIDA" {
  const rawCent = b.igtf_base_centavos;
  if (rawCent !== undefined && rawCent !== null && String(rawCent).trim() !== "") {
    const n = Number(rawCent);
    return Number.isSafeInteger(n) && n >= 0 ? n : "INVALIDA";
  }
  const rawUsd = b.igtf_base_usd !== undefined ? b.igtf_base_usd : b.monto_divisa_usd;
  if (rawUsd === undefined || rawUsd === null || String(rawUsd).trim() === "") return null;
  const c = aCentavos(rawUsd);
  return c === null || Number.isNaN(c) || c < 0 ? "INVALIDA" : c;
}

async function cargar(c: Ctx, id: number, incluirCostos = true) {
  const db = c.env.DB;
  const doc = await db.prepare(`SELECT ${incluirCostos ? COLUMNAS : COLUMNAS_SIN_COSTO} FROM documentos WHERE id = ?`).bind(id).first<Fila>();
  if (!doc) return null;
  const colsReng = incluirCostos
    ? `id, orden, catalogo_id, tipo, descripcion, cantidad_milli, precio_usd, costo_usd, alicuota_cent, tipo_exencion, monto_usd, monto_bs`
    : `id, orden, catalogo_id, tipo, descripcion, cantidad_milli, precio_usd, alicuota_cent, tipo_exencion, monto_usd, monto_bs`;
  const [l, i] = await db.batch([
    db.prepare(`SELECT ${colsReng} FROM documento_renglones WHERE documento_id = ? ORDER BY orden`).bind(id),
    db.prepare(`SELECT alicuota_cent, base_usd, iva_usd, base_bs, iva_bs, exonerada_usd, exonerada_bs, no_sujeta_usd, no_sujeta_bs FROM documento_impuestos WHERE documento_id = ? ORDER BY alicuota_cent`).bind(id),
  ]);
  const impuestos = (i.results as Fila[]).map((x) => {
    const exonerada_usd = Number(x.exonerada_usd ?? 0) || 0;
    const exonerada_bs = Number(x.exonerada_bs ?? 0) || 0;
    const no_sujeta_usd = Number(x.no_sujeta_usd ?? 0) || 0;
    const no_sujeta_bs = Number(x.no_sujeta_bs ?? 0) || 0;
    const esCero = Number(x.alicuota_cent) === 0;
    return {
      ...x,
      exenta_usd: esCero ? Math.max(0, Number(x.base_usd ?? 0) - exonerada_usd - no_sujeta_usd) : 0,
      exenta_bs: esCero && x.base_bs != null ? Math.max(0, Number(x.base_bs ?? 0) - exonerada_bs - no_sujeta_bs) : x.base_bs != null ? 0 : null,
      exonerada_usd: esCero ? exonerada_usd : 0,
      exonerada_bs: esCero ? exonerada_bs : 0,
      no_sujeta_usd: esCero ? no_sujeta_usd : 0,
      no_sujeta_bs: esCero ? no_sujeta_bs : 0,
    };
  });
  return { doc, lineas: l.results as Fila[], impuestos };
}

async function normalizarLineas(c: Ctx, bruto: unknown, permitidas: number[], max: number): Promise<Linea[] | string> {
  if (!Array.isArray(bruto) || bruto.length === 0) return "Agrega al menos un renglón.";
  if (bruto.length > max) return `Máximo ${max} renglones por documento: divide la venta en dos documentos.`;
  type Item = { id: number; nombre: string; tipo: "SERVICIO" | "PRODUCTO"; costo_centavos: number | null; alicuota_iva: number; tipo_exencion?: string | null; activo: number };
  const ids = [...new Set(bruto.map((r) => Number(((r ?? {}) as Record<string, unknown>).catalogo_id) || 0).filter(Boolean))];
  const items = new Map<number, Item>();
  if (ids.length) {
    const { results } = await c.env.DB.prepare(`SELECT id, nombre, tipo, costo_centavos, alicuota_iva, tipo_exencion, activo FROM catalogo WHERE id IN (${ids.map(() => "?").join(",")})`)
      .bind(...ids).all<Item>();
    for (const it of results) items.set(it.id, it);
  }
  const salida: Linea[] = [];
  for (const [n, r] of bruto.entries()) {
    const b = (r ?? {}) as Record<string, unknown>, pos = `Renglón ${n + 1}`;
    const cant = aCantidadMilli(b.cantidad), precio = aCentavos(b.precio_usd);
    if (cant === null || Number.isNaN(cant)) return `${pos}: la cantidad no es válida (ejemplos: 1 o 1,5).`;
    if (precio === null || Number.isNaN(precio)) return `${pos}: escribe el precio en USD (ejemplo: 12,50).`;
    const catId = Number(b.catalogo_id) || 0;
    let tipo: "SERVICIO" | "PRODUCTO" = "SERVICIO", costo: number | null = null, alic: number, desc = texto(b.descripcion, 200);
    let teCatalogo: string | null = null;
    if (catId) {
      const it = items.get(catId);
      if (!it) return `${pos}: ese producto o servicio ya no existe.`;
      if (!it.activo) return `${pos}: «${it.nombre}» está desactivado en el inventario.`;
      tipo = it.tipo; costo = it.costo_centavos; alic = it.alicuota_iva * 100; desc = desc || it.nombre;
      teCatalogo = it.tipo_exencion ?? null;
    } else {
      const alVuelo = texto(b.tipo, 10) === "PRODUCTO";
      if (desc.length < 2) return `${pos}: escribe la descripción del ${alVuelo ? "producto" : "servicio"}.`;
      alic = Math.round(Number(b.alicuota_iva) * 100);
      if (alVuelo) {
        const c0 = aCentavos(b.costo_usd);
        if (Number.isNaN(c0)) return `${pos}: el costo no es válido (ejemplo: 8,50).`;
        tipo = "PRODUCTO"; costo = c0;
      }
    }
    if (!permitidas.includes(alic)) return `${pos}: el IVA no es válido.`;
    const teRaw = texto(b.tipo_exencion, 20).toUpperCase();
    if (alic === 0 && teRaw && !esTipoExencionValido(teRaw)) {
      return `${pos}: la clasificación sin IVA debe ser Exenta, Exonerada o No Sujeta.`;
    }
    const tipo_exencion: TipoExencion = alic === 0 ? normalizarTipoExencion(teRaw || teCatalogo) : "EXENTA";
    salida.push({ catalogo_id: catId || null, tipo, descripcion: desc, cantidad_milli: cant, precio_usd: precio, costo_usd: costo, alicuota_cent: alic, tipo_exencion });
  }
  return salida;
}

async function validarBorrador(c: Ctx, b: Record<string, unknown>, tipo: string) {
  const db = c.env.DB;
  const params = await parametrosVigentes(db, fechaCaracas());
  const tipoContrib = await leerTipoContribuyente(db);
  const reglasTipo = reglasRegimen(tipoContrib);
  const permitidas = (params.iva_alicuotas_cent ?? "0,800,1600,3100").split(",").map(Number);
  const alicuotaIgtf = Number(params.igtf_alicuota_cent ?? 300) || 300;
  const clienteId = Number(b.cliente_id) || null;
  if (clienteId && !(await db.prepare(`SELECT 1 AS x FROM clientes WHERE id = ?`).bind(clienteId).first())) return "El cliente elegido ya no existe.";
  const lineas = await normalizarLineas(c, b.lineas, permitidas, Number(params.max_renglones ?? 30));
  if (typeof lineas === "string") return lineas;
  if (!reglasTipo.cobraIva && lineas.some((l) => l.alicuota_cent !== 0)) {
    return "Como Contribuyente Formal (Art. 8 Ley del IVA), todos los renglones deben ser Exentos de IVA (0%).";
  }
  let condicion = "CONTADO", dias: number | null = null;
  if (tipo === "FACTURA" && texto(b.condicion, 10) === "CREDITO") {
    dias = Number(b.dias_credito);
    if (!Number.isInteger(dias) || dias < 1 || dias > 365) return "Escribe los días de crédito (un número entre 1 y 365).";
    condicion = "CREDITO";
  }
  const aplicaIgtf = tipo === "FACTURA" && (b.aplica_igtf === true || b.aplica_igtf === 1 || b.aplica_igtf === "1" || b.aplica_igtf === "on") ? 1 : 0;
  if (aplicaIgtf && !reglasTipo.cobraIgtf) {
    return `Solo los Contribuyentes Especiales (SPE) designados por el SENIAT pueden cobrar IGTF (3%). Tu negocio es Contribuyente ${reglasTipo.etiquetaCorta}.`;
  }
  let baseIgtfOpt: number | undefined;
  if (aplicaIgtf) {
    const parsed = leerBaseIgtfOpcional(b);
    if (parsed === "INVALIDA") return "El monto pagado en divisas para IGTF no es válido (ejemplo: 40,00).";
    if (parsed === 0) return "Si aplicas IGTF (3%), el monto pagado en divisas debe ser mayor que 0 (o déjalo vacío para aplicar al 100%).";
    if (parsed !== null) baseIgtfOpt = parsed;
  }
  try {
    return {
      clienteId, nota: texto(b.nota, 500) || null, lineas,
      calculo: calcular(lineas, null, { aplica_igtf: aplicaIgtf === 1, igtf_alicuota_cent: alicuotaIgtf, igtf_base_usd: baseIgtfOpt }),
      condicion, dias, aplicaIgtf,
    };
  } catch (e) { return (e as Error).message; }
}

type GuiaDespachoParam = {
  guia_despacho_id: number;
  guia_despacho_numero: number;
  guia_despacho_control: string | null;
  guia_despacho_serie: string | null;
};

function extraerGuiaParametros(raw: unknown): GuiaDespachoParam | null {
  if (!raw) return null;
  try {
    const p = typeof raw === "string" ? (JSON.parse(raw) as Record<string, unknown>) : (raw as Record<string, unknown>);
    const id = Number(p?.guia_despacho_id ?? 0);
    const num = Number(p?.guia_despacho_numero ?? 0);
    if (!id || !num) return null;
    return {
      guia_despacho_id: id,
      guia_despacho_numero: num,
      guia_despacho_control: typeof p.guia_despacho_control === "string" && p.guia_despacho_control.trim() ? p.guia_despacho_control.trim() : null,
      guia_despacho_serie: typeof p.guia_despacho_serie === "string" && p.guia_despacho_serie.trim() ? p.guia_despacho_serie.trim() : null,
    };
  } catch {
    return null;
  }
}

async function resolverGuiaDespacho(
  db: D1Database,
  modo: string,
  guiaIdRaw: unknown
): Promise<{ ok: true; guia: GuiaDespachoParam | null } | { ok: false; error: string }> {
  const guiaId = Number(guiaIdRaw) || 0;
  if (!guiaId) return { ok: true, guia: null };
  const g = await db
    .prepare(`SELECT id, numero, control_fiscal, estado, modo FROM guias_despacho WHERE id = ?`)
    .bind(guiaId)
    .first<{ id: number; numero: number; control_fiscal: string | null; estado: string; modo: string }>()
    .catch(() => null);
  if (!g || g.estado !== "EMITIDA" || g.modo !== modo) {
    return { ok: false, error: "La Guía de Despacho seleccionada no existe, está anulada o pertenece a otro modo." };
  }
  const serieRow = await db
    .prepare(`SELECT valor FROM integraciones WHERE clave = 'imprenta_serie' LIMIT 1`)
    .first<{ valor?: string }>()
    .catch(() => null);
  return {
    ok: true,
    guia: {
      guia_despacho_id: Number(g.id),
      guia_despacho_numero: Number(g.numero),
      guia_despacho_control: g.control_fiscal ?? null,
      guia_despacho_serie: serieRow?.valor ? String(serieRow.valor).trim().toUpperCase().slice(0, 10) : null,
    },
  };
}

const insertarLineas = (c: Ctx, id: number, lineas: Linea[], montos: { monto_usd: number }[]) =>
  lineas.map((l, i) => c.env.DB.prepare(
    `INSERT INTO documento_renglones (documento_id, orden, catalogo_id, tipo, descripcion, cantidad_milli, precio_usd, costo_usd, alicuota_cent, tipo_exencion, monto_usd)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, i + 1, l.catalogo_id, l.tipo, l.descripcion, l.cantidad_milli, l.precio_usd, l.costo_usd, l.alicuota_cent, l.tipo_exencion, montos[i].monto_usd));

// ---------------------------------------------------------------- consultas (con paginación y filtro por mes/fechas v4.0)
documentos.get("/", async (c) => {
  const q = texto(c.req.query("q"), 60), like = `%${comodin(q)}%`, tipo = texto(c.req.query("tipo"), 16);
  const estado = texto(c.req.query("estado"), 16).toUpperCase();
  const sinControl = c.req.query("sin_control") === "1";
  const mes = texto(c.req.query("mes"), 7);
  const desde = texto(c.req.query("desde"), 10);
  const hasta = texto(c.req.query("hasta"), 10);
  const pagina = Math.max(0, Math.floor(Number(c.req.query("pagina") || 0) || 0));
  const limite = Math.max(1, Math.min(200, Math.floor(Number(c.req.query("limite") || 100) || 100)));
  const offset = pagina * limite;

  const filtroTipo = tipo === "NOTA_CREDITO"
    ? `d.tipo = 'FACTURA' AND d.es_nota_credito = 1`
    : tipo === "NOTA_DEBITO"
      ? `d.tipo = 'FACTURA' AND COALESCE(d.es_nota_debito, 0) = 1`
      : tipo === "FACTURA"
        ? `d.tipo = 'FACTURA' AND d.es_nota_credito = 0 AND COALESCE(d.es_nota_debito, 0) = 0`
        : tipo === "PRESUPUESTO"
          ? `d.tipo = 'PRESUPUESTO'`
          : `1 = 1`;

  const conds: string[] = [
    `(${filtroTipo})`,
    `(? = '' OR COALESCE(d.cliente_nombre, c.nombre_apellido) LIKE ? ESCAPE '\\' OR COALESCE(d.cliente_rif, c.rif_cedula) LIKE ? ESCAPE '\\' OR CAST(d.numero AS TEXT) LIKE ? ESCAPE '\\' OR COALESCE(d.control_fiscal, '') LIKE ? ESCAPE '\\')`,
  ];
  const binds: (string | number)[] = [q, like, like, like, like];

  if (sinControl) {
    conds.push(`d.tipo = 'FACTURA' AND d.estado = 'EMITIDO' AND (d.control_fiscal IS NULL OR TRIM(d.control_fiscal) = '')`);
  }
  if (["BORRADOR", "EMITIDO", "ANULADO", "FACTURADO"].includes(estado)) {
    conds.push(`d.estado = ?`);
    binds.push(estado);
  }
  if (/^\d{4}-\d{2}$/.test(mes)) {
    conds.push(`substr(COALESCE(d.fecha_emision, d.creado_en), 1, 7) = ?`);
    binds.push(mes);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(desde)) {
    conds.push(`substr(COALESCE(d.fecha_emision, d.creado_en), 1, 10) >= ?`);
    binds.push(desde);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(hasta)) {
    conds.push(`substr(COALESCE(d.fecha_emision, d.creado_en), 1, 10) <= ?`);
    binds.push(hasta);
  }

  binds.push(limite + 1, offset);
  const { results } = await c.env.DB.prepare(
    `SELECT d.id, d.tipo, d.es_nota_credito, COALESCE(d.es_nota_debito, 0) AS es_nota_debito, d.factura_afectada_id, d.motivo_nc, d.estado, d.modo, d.numero, d.control_interno, d.control_fiscal, d.control_fiscal_registrado_en, d.medio,
            COALESCE(d.cliente_nombre, c.nombre_apellido) AS cliente,
            d.fecha_emision, d.aplica_igtf, d.igtf_usd, d.igtf_bs, d.total_usd, d.total_bs, d.creado_en, d.vence_el, d.condicion,
            (SELECT fa.numero FROM documentos fa WHERE fa.id = d.factura_afectada_id) AS factura_afectada_numero,
            ${PAGADO} AS pagado_usd
     FROM documentos d LEFT JOIN clientes c ON c.id = d.cliente_id
     WHERE ${conds.join(" AND ")}
     ORDER BY COALESCE(d.emitido_en, d.creado_en) DESC, d.id DESC LIMIT ? OFFSET ?`
  ).bind(...binds).all();

  const hayMas = results.length > limite;
  const filas = hayMas ? results.slice(0, limite) : results;
  return c.json({ ok: true, documentos: filas, pagina, limite, hay_mas: hayMas });
});

// Ganancia del mes (facturas emitidas menos notas de crédito emitidas del mes en el modo actual).
documentos.get("/resumen", async (c) => {
  const modo = await modoActual(c.env.DB);
  const { results } = await c.env.DB.prepare(
    `SELECT r.tipo,
            SUM(CASE WHEN d.es_nota_credito = 1 THEN -r.monto_usd ELSE r.monto_usd END) AS ingresos,
            SUM(CASE WHEN d.es_nota_credito = 1 THEN -((r.cantidad_milli * COALESCE(r.costo_usd, 0) + 500) / 1000) ELSE ((r.cantidad_milli * COALESCE(r.costo_usd, 0) + 500) / 1000) END) AS costos
     FROM documento_renglones r JOIN documentos d ON d.id = r.documento_id
     WHERE d.tipo = 'FACTURA' AND d.estado = 'EMITIDO' AND d.modo = ? AND substr(d.fecha_emision, 1, 7) = ? GROUP BY r.tipo`
  ).bind(modo, fechaCaracas().slice(0, 7)).all<{ tipo: string; ingresos: number; costos: number }>();
  const g = (t: string) => { const f = results.find((x) => x.tipo === t); return f ? f.ingresos - f.costos : 0; };
  return c.json({ ok: true, servicios: g("SERVICIO"), productos: g("PRODUCTO"), total: g("SERVICIO") + g("PRODUCTO") });
});

documentos.get("/:id", async (c) => {
  const u = c.get("usuario"), envObj = c.env as unknown as Record<string, unknown>;
  const puedeVerCostos = veCostos(u.rol, u.email, envObj);
  const id = idParam(c), db = c.env.DB, r = await cargar(c, id, puedeVerCostos);
  if (!r) return falla(c, 404, "Documento no encontrado.");
  const { results: resultsRaw } = await db.prepare(
    `SELECT id, documento_id, numero, CASE WHEN es_retencion_iva = 1 THEN 'RETENCION_IVA' WHEN COALESCE(es_retencion_islr, 0) = 1 THEN 'RETENCION_ISLR' ELSE metodo END AS metodo, es_retencion_iva, COALESCE(es_retencion_islr, 0) AS es_retencion_islr, porcentaje_retencion, comprobante_retencion, moneda, monto_recibido, tasa_e8, monto_usd, saldo_despues_usd, referencia, fecha_pago, estado, motivo_anulacion
     FROM pagos WHERE documento_id IN (?, ?) ORDER BY id`).bind(id, r.doc.presupuesto_id ?? 0).all<Fila>();
  const results = resultsRaw;
  const esFacturaBase = r.doc.tipo === "FACTURA" && !r.doc.es_nota_credito && !r.doc.es_nota_debito;
  const { results: notasCredito } = esFacturaBase
    ? await db.prepare(`SELECT id, numero, control_interno, control_fiscal, fecha_emision, estado, motivo_nc, aplica_igtf, igtf_base_usd, subtotal_usd, iva_usd, igtf_usd, total_usd, total_bs
                        FROM documentos WHERE factura_afectada_id = ? AND es_nota_credito = 1 ORDER BY id`).bind(id).all<Fila>()
    : { results: [] as Fila[] };
  const { results: notasDebito } = esFacturaBase
    ? await db.prepare(`SELECT id, numero, control_interno, control_fiscal, fecha_emision, estado, motivo_nc, total_usd, total_bs
                        FROM documentos WHERE factura_afectada_id = ? AND COALESCE(es_nota_debito, 0) = 1 ORDER BY id`).bind(id).all<Fila>()
    : { results: [] as Fila[] };
  const facturaAfectada = r.doc.factura_afectada_id
    ? await db.prepare(`SELECT id, numero, control_interno, control_fiscal, fecha_emision, total_usd, total_bs, tasa_e8
                        FROM documentos WHERE id = ?`).bind(r.doc.factura_afectada_id).first<Fila>()
    : null;
  // Cantidades ya devueltas por renglón (orden) en notas de crédito vigentes
  const { results: rengsDev } = esFacturaBase
    ? await db.prepare(`SELECT dr.orden, COALESCE(SUM(dr.cantidad_milli), 0) AS devuelto_milli
                        FROM documento_renglones dr JOIN documentos nc ON nc.id = dr.documento_id
                        WHERE nc.factura_afectada_id = ? AND nc.es_nota_credito = 1 AND nc.estado = 'EMITIDO'
                        GROUP BY dr.orden`).bind(id).all<{ orden: number; devuelto_milli: number }>()
    : { results: [] as { orden: number; devuelto_milli: number }[] };
  const mapaDev = new Map(rengsDev.map((x) => [x.orden, x.devuelto_milli]));
  const lineasConDev = r.lineas.map((l) => ({ ...l, devuelto_milli: mapaDev.get(l.orden) ?? 0 }));
  const perfilActual = await db.prepare(`SELECT nombre_razon_social, rif, direccion_fiscal, telefono, email, logo_base64, tipo_contribuyente FROM perfil_emisor WHERE id = 1`).first<Fila>();
  if (perfilActual) {
    let emisorPrevio: Fila = {};
    try { emisorPrevio = JSON.parse(r.doc.emisor_json || "{}"); } catch {}
    const congelado = r.doc.modo === "REAL" && r.doc.estado !== "BORRADOR";
    const logoResuelto = await resolverLogoEmisor(db, emisorPrevio, perfilActual);
    r.doc.emisor_json = JSON.stringify({
      ...emisorPrevio,
      nombre_razon_social: congelado ? (emisorPrevio.nombre_razon_social || perfilActual.nombre_razon_social) : (perfilActual.nombre_razon_social || emisorPrevio.nombre_razon_social),
      rif: aRifSeniat(congelado ? (emisorPrevio.rif || perfilActual.rif || "") : (perfilActual.rif || emisorPrevio.rif || "")),
      direccion_fiscal: congelado ? (emisorPrevio.direccion_fiscal || perfilActual.direccion_fiscal) : (perfilActual.direccion_fiscal || emisorPrevio.direccion_fiscal),
      telefono: emisorPrevio.telefono ?? perfilActual.telefono,
      email: emisorPrevio.email ?? perfilActual.email,
      logo_base64: logoResuelto,
    });
  }
  const pagadoEfectivo = results.filter((p) => p.estado === "VIGENTE").reduce((s, p) => s + p.monto_usd, 0);
  const acreditadoNc = notasCredito.filter((n) => n.estado === "EMITIDO").reduce((s, n) => s + (n.total_usd ?? 0), 0);
  const pagadoTotal = pagadoEfectivo + acreditadoNc;
  const hoyCcs = fechaCaracas();
  const evalAnul = evaluarAnulacionDocumento(r.doc, {
    pagosVigentes: results.filter((p) => p.estado === "VIGENTE").length,
    notasVigentes: notasCredito.filter((n) => n.estado === "EMITIDO").length + notasDebito.filter((n) => n.estado === "EMITIDO").length,
    mesActualCaracas: hoyCcs.slice(0, 7),
    fechaActualCaracas: hoyCcs,
    tipoContribuyente: perfilActual?.tipo_contribuyente ?? null,
  });
  const imprentaEnvio = await db
    .prepare(
      `SELECT proveedor, proveedor_tipo, ambiente, numero_documento, numero_serie, control_fiscal, pdf_url, estado, intentos, ultimo_error, enviado_en, retornado_en, anulado_en,
              fecha_asignacion, hora_asignacion, imprenta_razon_social, imprenta_autorizacion
       FROM imprenta_envios WHERE documento_id = ?`
    )
    .bind(id)
    .first<Fila>()
    .catch(() => null);
  const baseIgtfOrigUsd = esFacturaBase ? resolverBaseIgtfFacturaUsd(r.doc) : 0;
  const baseIgtfReversadaUsd = esFacturaBase
    ? notasCredito.filter((n) => n.estado === "EMITIDO" && n.aplica_igtf).reduce((s, n) => s + resolverBaseIgtfFacturaUsd(n), 0)
    : 0;
  const igtfBaseDisponibleUsd = Math.max(0, baseIgtfOrigUsd - baseIgtfReversadaUsd);
  const guiaDoc = esFacturaBase ? extraerGuiaParametros(r.doc.parametros_json) : null;
  const docNumPad = String(r.doc.numero ?? 0).padStart(8, "0");
  const [fmtCtrlRow, histCtrlRes, correoAudRow] = await Promise.all([
    db
      .prepare(`SELECT valor FROM parametros_fiscales WHERE clave = 'control_fiscal_formatos' ORDER BY vigente_desde DESC LIMIT 1`)
      .first<{ valor?: string }>()
      .catch(() => null),
    db
      .prepare(
        `SELECT h.id, h.control_anterior, h.control_nuevo, h.motivo, h.corregido_por, h.corregido_en,
                COALESCE(u.nombre, '') AS corregido_por_nombre
         FROM control_fiscal_historial h LEFT JOIN usuarios u ON u.id = h.corregido_por
         WHERE h.documento_id = ? ORDER BY h.id DESC`
      )
      .bind(id)
      .all<Fila>()
      .catch(() => ({ results: [] as Fila[] })),
    r.doc.tipo === "FACTURA" && r.doc.estado === "EMITIDO" && r.doc.control_fiscal
      ? db
          .prepare(
            `SELECT 1 AS x FROM auditoria
             WHERE accion = 'DOC_CORREO' AND creado_en >= COALESCE(?, ?) AND detalle LIKE ?
             LIMIT 1`
          )
          .bind(r.doc.emitido_en ?? r.doc.creado_en, r.doc.creado_en, `%${docNumPad}%`)
          .first<{ x: number }>()
          .catch(() => null)
      : Promise.resolve(null),
  ]);
  const pagosVigentesN = results.filter((p) => p.estado === "VIGENTE").length;
  const rolEsAdminCtrl = esSuperAdmin(u.rol, u.email, envObj) || u.rol === "ADMIN" || u.rol === "SUPER_ADMIN";
  const evalCtrlEdit =
    r.doc.tipo === "FACTURA"
      ? evaluarVentanaCorreccionControlFiscal({
          medio: r.doc.medio,
          estado: r.doc.estado,
          control_fiscal: r.doc.control_fiscal,
          control_fiscal_registrado_en: r.doc.control_fiscal_registrado_en,
          entregado_en: r.doc.entregado_en,
          tiene_pago_vigente: pagosVigentesN > 0,
          tiene_envio_correo: Boolean(correoAudRow),
          rol: u.rol,
          es_super: rolEsAdminCtrl,
        })
      : {
          puede_corregir: false,
          motivo_bloqueo: "Solo facturas emitidas admiten corrección del N.º de control.",
          expira_en: null,
          dentro_ventana: false,
          entregado: false,
        };
  const horasRestantesCtrl = evalCtrlEdit.expira_en
    ? Math.max(0, Math.ceil((Date.parse(evalCtrlEdit.expira_en) - Date.now()) / 3_600_000))
    : 0;
  return c.json({
    ok: true, documento: r.doc, lineas: lineasConDev, impuestos: r.impuestos,
    pagos: results, notas_credito: notasCredito, notas_debito: notasDebito, factura_afectada: facturaAfectada,
    imprenta_envio: imprentaEnvio,
    ...(guiaDoc ? { guia_despacho: guiaDoc } : {}),
    pagado_usd: pagadoTotal, acreditado_nc_usd: acreditadoNc,
    igtf_base_disponible_usd: igtfBaseDisponibleUsd,
    saldo_usd: r.doc.estado === "BORRADOR" || r.doc.es_nota_credito ? null : Math.max((r.doc.total_usd ?? 0) - pagadoTotal, 0),
    control_fiscal_formatos: parsearFormatosControlFiscal(fmtCtrlRow?.valor),
    control_fiscal_historial: histCtrlRes.results,
    control_fiscal_edit: {
      ...evalCtrlEdit,
      autorizado_rol: rolEsAdminCtrl,
      permitida: evalCtrlEdit.puede_corregir && rolEsAdminCtrl,
      motivo: evalCtrlEdit.motivo_bloqueo,
      horas_restantes: horasRestantesCtrl,
    },
    anulacion: {
      permitida: evalAnul.permitida,
      codigo: evalAnul.codigo,
      motivo: evalAnul.motivo,
      sugerir_nota_credito: evalAnul.sugerirNotaCredito,
    },
  });
});

// ---------------------------------------------------------------- borradores
documentos.post("/", async (c) => {
  const b = await leerJson(c), tipo = texto(b.tipo, 12);
  if (tipo !== "FACTURA" && tipo !== "PRESUPUESTO") return falla(c, 400, "El tipo de documento no es válido.");
  const v = await validarBorrador(c, b, tipo);
  if (typeof v === "string") return falla(c, 400, v);
  const modo = await modoActual(c.env.DB);
  let paramsJson: string | null = null;
  if (tipo === "FACTURA" && b.guia_despacho_id !== undefined && b.guia_despacho_id !== null && String(b.guia_despacho_id).trim() !== "") {
    const resG = await resolverGuiaDespacho(c.env.DB, modo, b.guia_despacho_id);
    if (!resG.ok) return falla(c, 400, resG.error);
    if (resG.guia) paramsJson = JSON.stringify(resG.guia);
  }
  const t = v.calculo, u = c.get("usuario");
  const fila = await c.env.DB.prepare(
    `INSERT INTO documentos (tipo, estado, modo, cliente_id, nota, subtotal_usd, iva_usd, aplica_igtf, igtf_alicuota_cent, igtf_base_usd, igtf_usd, total_usd, costo_total_usd, parametros_json, creado_por, condicion, dias_credito)
     VALUES (?, 'BORRADOR', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
  ).bind(tipo, modo, v.clienteId, v.nota, t.subtotal_usd, t.iva_usd, v.aplicaIgtf, t.igtf_alicuota_cent, t.igtf_base_usd, t.igtf_usd, t.total_usd, t.costo_total_usd, paramsJson, u.id, v.condicion, v.dias).first<{ id: number }>();
  await c.env.DB.batch(insertarLineas(c, fila!.id, v.lineas, t.renglones));
  await auditar(c, u.id, "DOC_CREAR", `${tipo} ${fila!.id}`);
  return c.json({ ok: true, id: fila!.id });
});

documentos.put("/:id", async (c) => {
  const id = idParam(c), db = c.env.DB;
  const d = await db.prepare(`SELECT estado, tipo, modo, es_nota_credito, COALESCE(es_nota_debito, 0) AS es_nota_debito, parametros_json FROM documentos WHERE id = ?`).bind(id).first<{ estado: string; tipo: string; modo: string; es_nota_credito: number; es_nota_debito: number; parametros_json: string | null }>();
  if (!d) return falla(c, 404, "Documento no encontrado.");
  if (d.estado !== "BORRADOR") return falla(c, 409, "Solo se puede editar un borrador: un documento emitido no se modifica.");
  if (d.es_nota_credito || d.es_nota_debito) return falla(c, 409, "Una nota de crédito o débito no se edita como borrador.");
  const cuerpo = await leerJson(c);
  if (!veCostos(c.get("usuario").rol, c.get("usuario").email, c.env as unknown as Record<string, unknown>) && Array.isArray(cuerpo.lineas)) {
    const { results } = await db.prepare(`SELECT descripcion, costo_usd FROM documento_renglones WHERE documento_id = ? AND catalogo_id IS NULL AND tipo = 'PRODUCTO' AND costo_usd IS NOT NULL ORDER BY orden`).bind(id).all<{ descripcion: string; costo_usd: number }>();
    for (const l of cuerpo.lineas as Record<string, unknown>[]) {
      if (l && !l.catalogo_id && l.tipo === "PRODUCTO" && !String(l.costo_usd ?? "").trim()) {
        const k = results.findIndex((r) => r.descripcion === texto(l.descripcion, 200));
        if (k >= 0) l.costo_usd = (results.splice(k, 1)[0].costo_usd / 100).toFixed(2).replace(".", ",");
      }
    }
  }
  const v = await validarBorrador(c, cuerpo, d.tipo);
  if (typeof v === "string") return falla(c, 400, v);
  let paramsJson: string | null = d.parametros_json ?? null;
  if (d.tipo === "FACTURA" && "guia_despacho_id" in cuerpo) {
    const resG = await resolverGuiaDespacho(db, d.modo, cuerpo.guia_despacho_id);
    if (!resG.ok) return falla(c, 400, resG.error);
    paramsJson = resG.guia ? JSON.stringify(resG.guia) : null;
  }
  const t = v.calculo;
  await db.batch([
    db.prepare(`DELETE FROM documento_renglones WHERE documento_id = ?`).bind(id),
    ...insertarLineas(c, id, v.lineas, t.renglones),
    db.prepare(`UPDATE documentos SET cliente_id = ?, nota = ?, subtotal_usd = ?, iva_usd = ?, aplica_igtf = ?, igtf_alicuota_cent = ?, igtf_base_usd = ?, igtf_usd = ?, total_usd = ?, costo_total_usd = ?, parametros_json = ?, condicion = ?, dias_credito = ?
                WHERE id = ? AND estado = 'BORRADOR'`).bind(v.clienteId, v.nota, t.subtotal_usd, t.iva_usd, v.aplicaIgtf, t.igtf_alicuota_cent, t.igtf_base_usd, t.igtf_usd, t.total_usd, t.costo_total_usd, paramsJson, v.condicion, v.dias, id),
  ]);
  await auditar(c, c.get("usuario").id, "DOC_EDITAR", String(id));
  return c.json({ ok: true });
});

documentos.delete("/:id", async (c) => {
  const id = idParam(c), db = c.env.DB;
  const d = await db.prepare(`SELECT estado FROM documentos WHERE id = ?`).bind(id).first<{ estado: string }>();
  if (!d) return falla(c, 404, "Documento no encontrado.");
  if (d.estado !== "BORRADOR") return falla(c, 409, "Un documento emitido no se borra: se anula.");
  await db.batch([db.prepare(`DELETE FROM documento_renglones WHERE documento_id = ?`).bind(id),
    db.prepare(`DELETE FROM documentos WHERE id = ? AND estado = 'BORRADOR'`).bind(id)]);
  await auditar(c, c.get("usuario").id, "DOC_BORRAR_BORRADOR", String(id));
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- emitir
documentos.post("/:id/emitir", async (c) => {
  const id = idParam(c), db = c.env.DB, u = c.get("usuario"), bEmitir = await leerJson(c);
  const cargado = await cargar(c, id);
  if (!cargado) return falla(c, 404, "Documento no encontrado.");
  const { doc, lineas } = cargado;
  if (doc.estado !== "BORRADOR") return falla(c, 409, "Este documento ya fue emitido.");
  if (!doc.cliente_id) return falla(c, 400, "Elige el cliente antes de emitir.");
  if (!lineas.length) return falla(c, 400, "Agrega al menos un renglón.");
  if (lineas.some((l) => l.precio_usd <= 0)) return falla(c, 400, "Todos los renglones deben tener un precio mayor que 0.");

  const perfil = await db.prepare(`SELECT nombre_razon_social, rif, direccion_fiscal, telefono, email, tasa_bcv, tasa_bcv_fecha, medio_facturacion, tipo_contribuyente, igtf_activo, logo_base64 FROM perfil_emisor WHERE id = 1`).first<Fila>();
  if (doc.tipo === "FACTURA" && doc.modo === "REAL" && (!perfil?.medio_facturacion || perfil.medio_facturacion === "SIN_DEFINIR")) {
    return falla(c, 400, "Antes de emitir facturas fiscales reales, elige tu modalidad digital (Sistema Digital SENIAT o Imprenta Digital) en Ajustes.");
  }
  const reglasTipo = reglasRegimen(perfil?.tipo_contribuyente, perfil?.igtf_activo);
  if (!reglasTipo.cobraIva && lineas.some((l) => Number(l.alicuota_cent) !== 0)) {
    return falla(c, 400, "Este borrador tiene renglones con IVA, pero el negocio es Contribuyente Formal (Art. 8 Ley del IVA). Edita el borrador para dejarlos Exentos (0%).");
  }
  if (doc.aplica_igtf && !reglasTipo.cobraIgtf) {
    return falla(c, 400, `Este borrador incluye IGTF (3%), pero el negocio es Contribuyente ${reglasTipo.etiquetaCorta}. Solo los Contribuyentes Especiales (SPE) pueden cobrar IGTF.`);
  }
  const tasa = aTasaE8(String(perfil?.tasa_bcv ?? ""));
  if (!tasa || Number.isNaN(tasa)) return falla(c, 400, "Define la tasa BCV de hoy en Ajustes antes de emitir.");
  let usoOverrideTasa = false;
  if (doc.tipo === "FACTURA" && doc.modo === "REAL") {
    const rawDb = c.get("rawDb") || db;
    const valTasa = await validarTasaFiscalVigente(rawDb, perfil, doc.modo, u, c.env as unknown as Record<string, unknown>, bEmitir);
    if (!valTasa.ok) {
      return c.json({ ok: false, error: valTasa.error, codigo: valTasa.codigo, puede_forzar: valTasa.puede_forzar, semaforo: valTasa.semaforo }, 409);
    }
    usoOverrideTasa = valTasa.override;
  }
  let imprentaEnPruebasForzada = false;
  let imprentaSinConfigurarForzada = false;
  if (doc.tipo === "FACTURA" && doc.modo === "REAL") {
    const valAmb = await validarAmbienteImprentaParaEmisionReal(
      db,
      c.env as unknown as Record<string, unknown>,
      perfil?.medio_facturacion,
      doc.modo,
      u,
      bEmitir
    );
    if (!valAmb.ok) {
      return c.json({ ok: false, error: valAmb.error, codigo: valAmb.codigo, puede_forzar: valAmb.puede_forzar }, valAmb.status);
    }
    imprentaEnPruebasForzada = valAmb.forzado_pruebas;
    imprentaSinConfigurarForzada = valAmb.forzado_sin_configurar;
  }
  const cli = await db.prepare(`SELECT rif_cedula, nombre_apellido, direccion, whatsapp, email FROM clientes WHERE id = ?`).bind(doc.cliente_id).first<Fila>();
  if (!cli) return falla(c, 400, "El cliente ya no existe.");
  const esFactura = doc.tipo === "FACTURA";
  if (esFactura && doc.modo === "REAL") {
    const valRifCg = await validarRifParaCgSiAplica(db, c.env as unknown as Record<string, unknown>, perfil?.medio_facturacion, doc.modo, cli.rif_cedula);
    if (!valRifCg.ok) return falla(c, 400, valRifCg.error);
  }

  const fecha = fechaCaracas(), params = await parametrosVigentes(db, fecha);
  const alicuotaIgtf = Number(params.igtf_alicuota_cent ?? 300) || 300;
  const baseIgtfGuardada = doc.aplica_igtf && Number(doc.igtf_base_usd ?? 0) > 0 ? Number(doc.igtf_base_usd) : undefined;
  let calc;
  try { calc = calcular(lineas as Linea[], tasa, { aplica_igtf: !!doc.aplica_igtf, igtf_alicuota_cent: alicuotaIgtf, igtf_base_usd: baseIgtfGuardada }); }
  catch (e) { return falla(c, 400, (e as Error).message); }

  const vence = esFactura ? (doc.condicion === "CREDITO" ? masDias(fecha, Number(doc.dias_credito)) : fecha) : null;
  let guiaVinculada = esFactura ? extraerGuiaParametros(doc.parametros_json) : null;
  if (esFactura && "guia_despacho_id" in bEmitir) {
    const resG = await resolverGuiaDespacho(db, String(doc.modo), bEmitir.guia_despacho_id);
    if (!resG.ok) return falla(c, 400, resG.error);
    guiaVinculada = resG.guia;
  }
  const claveNum = `${doc.es_nota_credito ? "NOTA_CREDITO" : doc.tipo}:${doc.modo}`, claveCtl = `CONTROL:${doc.modo}`;
  const sigueBorrador = `EXISTS (SELECT 1 FROM documentos WHERE id = ? AND estado = 'BORRADOR')`;
  const { emisor, stmtLogo } = await prepararEmisorDeduplicado(db, perfil!);
  const reglas = {
    iva_alicuotas_cent: params.iva_alicuotas_cent, igtf_alicuota_cent: params.igtf_alicuota_cent ?? "300",
    titulo_sin_control: params.titulo_sin_control, leyenda_sin_control: params.leyenda_sin_control,
    leyenda_cambio: params.leyenda_cambio, validez_presupuesto_dias: Number(params.validez_presupuesto_dias ?? 15), plantilla_version: Number(params.plantilla_version ?? 1),
    ...(guiaVinculada ?? {}),
    ...(imprentaEnPruebasForzada ? { imprenta_en_pruebas: true } : {}),
    ...(imprentaSinConfigurarForzada ? { imprenta_sin_configurar: true } : {}),
  };

  // Existencias: los productos con control descuentan lo vendido; si no alcanza, no se emite.
  // v7.0.0: reintento automático breve (máx. 4 intentos) cuando varios cajeros venden el mismo producto en simultáneo.
  const idsProd = [...new Set(lineas.filter((l: Fila) => l.catalogo_id).map((l: Fila) => l.catalogo_id as number))];
  const salidas = new Map<number, { nombre: string; cant: number }>();
  if (doc.tipo === "FACTURA" && !doc.es_nota_credito && idsProd.length) {
    const { results: ctrl } = await db.prepare(`SELECT id, nombre FROM catalogo WHERE tipo = 'PRODUCTO' AND controla_stock = 1 AND id IN (${idsProd.map(() => "?").join(",")})`).bind(...idsProd).all<Fila>();
    for (const p of ctrl) salidas.set(p.id, { nombre: p.nombre, cant: lineas.filter((l: Fila) => l.catalogo_id === p.id).reduce((t: number, l: Fila) => t + l.cantidad_milli, 0) });
  }
  const MAX_INTENTOS_STOCK = salidas.size > 0 ? 4 : 1;
  let emitidoOk = false;
  for (let intento = 1; intento <= MAX_INTENTOS_STOCK; intento++) {
    const sal = await saldos(db, [...salidas.keys()]);
    for (const [pid, sd] of salidas) {
      const hay = sal.get(pid)!.stock;
      if (hay < sd.cant) return falla(c, 409, `No hay existencias suficientes de «${sd.nombre}»: hay ${cantidadTexto(Math.max(hay, 0))} y quieres vender ${cantidadTexto(sd.cant)}.`);
    }

    const pasos: D1PreparedStatement[] = [];
    if (stmtLogo) pasos.push(stmtLogo);
    pasos.push(db.prepare(`UPDATE contadores SET valor = valor + 1 WHERE clave = ? AND ${sigueBorrador}`).bind(claveNum, id));
    if (esFactura) pasos.push(db.prepare(`UPDATE contadores SET valor = valor + 1 WHERE clave = ? AND ${sigueBorrador}`).bind(claveCtl, id));
    calc.renglones.forEach((r: Fila, i: number) => pasos.push(
      db.prepare(`UPDATE documento_renglones SET monto_usd = ?, monto_bs = ? WHERE id = ?`).bind(r.monto_usd, r.monto_bs, lineas[i].id)));
    calc.impuestos.forEach((x: Fila) => pasos.push(
      db.prepare(`INSERT INTO documento_impuestos (documento_id, alicuota_cent, base_usd, iva_usd, base_bs, iva_bs, exonerada_usd, exonerada_bs, no_sujeta_usd, no_sujeta_bs) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(id, x.alicuota_cent, x.base_usd, x.iva_usd, x.base_bs, x.iva_bs, x.exonerada_usd ?? 0, x.exonerada_bs ?? 0, x.no_sujeta_usd ?? 0, x.no_sujeta_bs ?? 0)));
    for (const [pid, sd] of salidas) {
      const saldo = sal.get(pid)!;
      pasos.push(guardaSaldo(db, pid, saldo), movimiento(db, { producto_id: pid, modo: doc.modo, tipo: "VENTA", cantidad_milli: -sd.cant, valor_usd: -valorSalida(saldo, sd.cant), documento_id: id, fecha, uid: u.id }));
    }
    const posEmision = pasos.length;
    pasos.push(db.prepare(
      `UPDATE documentos SET estado = 'EMITIDO', numero = (SELECT valor FROM contadores WHERE clave = ?),
         control_interno = ${esFactura ? "(SELECT valor FROM contadores WHERE clave = ?)" : "NULL"},
         cliente_rif = ?, cliente_nombre = ?, cliente_direccion = ?, cliente_whatsapp = ?, cliente_email = ?,
         fecha_emision = ?, emitido_en = ?, tasa_e8 = ?, tasa_cargada_en = ?,
         subtotal_usd = ?, iva_usd = ?, igtf_alicuota_cent = ?, igtf_base_usd = ?, igtf_usd = ?, total_usd = ?,
         subtotal_bs = ?, iva_bs = ?, igtf_base_bs = ?, igtf_bs = ?, total_bs = ?, costo_total_usd = ?,
         parametros_json = ?, emisor_json = ?, vence_el = ?, medio = ?
       WHERE id = ? AND estado = 'BORRADOR'`
    ).bind(...[claveNum, ...(esFactura ? [claveCtl] : []), cli.rif_cedula, cli.nombre_apellido, cli.direccion, cli.whatsapp, cli.email,
      fecha, new Date().toISOString(), tasa, perfil!.tasa_bcv_fecha,
      calc.subtotal_usd, calc.iva_usd, calc.igtf_alicuota_cent, calc.igtf_base_usd ?? 0, calc.igtf_usd, calc.total_usd,
      calc.subtotal_bs, calc.iva_bs, calc.igtf_base_bs ?? 0, calc.igtf_bs ?? 0, calc.total_bs, calc.costo_total_usd,
      JSON.stringify(reglas), JSON.stringify(emisor), vence, esFactura && perfil!.medio_facturacion !== "SIN_DEFINIR" ? perfil!.medio_facturacion : null, id]));
    if (esFactura && doc.presupuesto_id)
      pasos.push(db.prepare(`UPDATE documentos SET estado = 'FACTURADO' WHERE id = ? AND estado = 'EMITIDO'`).bind(doc.presupuesto_id));

    try {
      const r = await db.batch(pasos);
      if (!r?.[posEmision]?.meta?.changes) return falla(c, 409, "Este documento ya fue emitido.");
      emitidoOk = true;
      break;
    } catch (e) {
      if (/Documento emitido|UNIQUE|PRIMARY KEY/.test(String(e))) return falla(c, 409, "Este documento ya fue emitido.");
      if (/CHECK constraint failed/.test(String(e))) {
        if (intento < MAX_INTENTOS_STOCK) {
          const esperaMs = 15 * intento + Math.floor(Math.random() * 20);
          await new Promise((res) => setTimeout(res, esperaMs));
          continue;
        }
        return falla(c, 409, "Las existencias cambiaron mientras emitías. Revisa y vuelve a intentarlo.");
      }
      console.error("[emitir] db.batch:", e);
      throw e;
    }
  }
  if (!emitidoOk) return falla(c, 409, "No se pudo completar la emisión por alta concurrencia. Vuelve a intentarlo.");
  const f = await db.prepare(`SELECT numero, control_interno FROM documentos WHERE id = ?`).bind(id).first<Fila>();
  let controlFiscalAsignado: string | null = null;
  let imprentaPdfUrl: string | null = null;
  let imprentaAviso: string | null = null;
  if (esFactura && puedeInvocarImprentaDigital(perfil?.medio_facturacion, doc.modo) && f?.numero) {
    try {
      const resImp = await solicitarControlImprentaDigital(db, c.env as unknown as Record<string, unknown>, {
        documento_id: id,
        tipo_documento: "FACTURA",
        modo: String(doc.modo),
        numero: Number(f.numero),
        control_interno: Number(f.control_interno ?? f.numero),
        fecha_emision: fecha,
        cliente_rif: cli.rif_cedula,
        cliente_nombre: cli.nombre_apellido,
        cliente_email: cli.email ?? null,
        cliente_direccion: cli.direccion ?? null,
        cliente_telefono: cli.whatsapp ?? null,
        nota: doc.nota ?? null,
        subtotal_bs: calc.subtotal_bs,
        iva_bs: calc.iva_bs,
        igtf_base_bs: calc.igtf_base_bs ?? 0,
        igtf_bs: calc.igtf_bs ?? 0,
        total_bs: calc.total_bs,
        subtotal_usd: calc.subtotal_usd,
        iva_usd: calc.iva_usd,
        igtf_base_usd: calc.igtf_base_usd ?? 0,
        igtf_usd: calc.igtf_usd ?? 0,
        total_usd: calc.total_usd,
        tasa_e8: tasa,
        condicion: doc.condicion ?? "CONTADO",
        vendedor_nombre: u.nombre ?? null,
        guia_relacionada_numero: guiaVinculada?.guia_despacho_numero ?? null,
        guia_relacionada_serie: guiaVinculada?.guia_despacho_serie ?? null,
      });
      if (resImp.ok && resImp.control_fiscal) {
        controlFiscalAsignado = resImp.control_fiscal;
        imprentaPdfUrl = resImp.pdf_url ?? null;
        await auditar(c, u.id, "FISCAL_IMPRENTA_AUTO", `${id} IMPRENTA_DIGITAL ${controlFiscalAsignado}`).catch((e) => console.error("[auditar]", e));
      } else if (resImp.error) {
        imprentaAviso = resImp.error;
      }
    } catch (e) {
      console.error("[emitir] imprenta:", e);
      imprentaAviso = "La factura se emitió, pero ocurrió un error al comunicarse con la Imprenta Digital. Puedes reintentar desde el detalle.";
    }
  }
  if (usoOverrideTasa) {
    await auditar(c, u.id, "TASA_VIEJA_OVERRIDE", `FACTURA ${doc.modo} n.º ${f?.numero} · tasa=${perfil?.tasa_bcv} fecha=${perfil?.tasa_bcv_fecha ?? ""}`).catch((e) => console.error("[auditar]", e));
  }
  if (imprentaEnPruebasForzada) {
    await auditar(c, u.id, "IMPRENTA_PRUEBAS_FORZADA", `FACTURA ${doc.modo} n.º ${f?.numero} emitida con imprenta en ambiente PRUEBAS`).catch((e) => console.error("[auditar]", e));
  }
  if (imprentaSinConfigurarForzada) {
    await auditar(c, u.id, "IMPRENTA_SIN_CONFIGURAR_FORZADA", `FACTURA ${doc.modo} n.º ${f?.numero} emitida sin imprenta digital configurada`).catch((e) => console.error("[auditar]", e));
  }
  await auditar(c, u.id, "DOC_EMITIR", `${doc.tipo} ${doc.modo} n.º ${f?.numero}`).catch((e) => console.error("[auditar]", e));
  return c.json({
    ok: true,
    numero: f?.numero,
    control_interno: f?.control_interno,
    ...(controlFiscalAsignado ? { control_fiscal: controlFiscalAsignado } : {}),
    ...(imprentaPdfUrl ? { imprenta_pdf_url: imprentaPdfUrl } : {}),
    ...(imprentaAviso ? { imprenta_aviso: imprentaAviso } : {}),
  });
});

// ---------------------------------------------------------------- devolución (Nota de Crédito según ley venezolana SENIAT)
documentos.post("/:id/devolver", async (c) => {
  const id = idParam(c), db = c.env.DB, u = c.get("usuario"), b = await leerJson(c);
  const motivo = texto(b.motivo, 200);
  if (motivo.length < 5) return falla(c, 400, "Escribe el motivo de la devolución / nota de crédito (mínimo 5 letras).");

  const origen = await cargar(c, id);
  if (!origen) return falla(c, 404, "Factura no encontrada.");
  const { doc: F, lineas: rengsOrigen } = origen;
  if (F.tipo !== "FACTURA" || F.es_nota_credito || F.es_nota_debito || F.estado !== "EMITIDO") {
    return falla(c, 409, "Solo se puede emitir una Nota de Crédito sobre una factura emitida y vigente.");
  }

  // Cantidades ya devueltas en otras notas de crédito vigentes de esta factura
  const { results: previas } = await db.prepare(
    `SELECT dr.orden, COALESCE(SUM(dr.cantidad_milli), 0) AS devuelto_milli
     FROM documento_renglones dr JOIN documentos nc ON nc.id = dr.documento_id
     WHERE nc.factura_afectada_id = ? AND nc.es_nota_credito = 1 AND nc.estado = 'EMITIDO'
     GROUP BY dr.orden`
  ).bind(id).all<{ orden: number; devuelto_milli: number }>();
  const yaDevuelto = new Map(previas.map((x) => [x.orden, x.devuelto_milli]));

  const pedidas = Array.isArray(b.lineas) ? (b.lineas as Record<string, unknown>[]) : [];
  const lineasNc: (Linea & { orden_origen: number })[] = [];
  for (const item of pedidas) {
    const orden = Number(item?.orden) || 0;
    const orig = rengsOrigen.find((r) => r.orden === orden);
    if (!orig) continue;
    const cant = aCantidadMilli(item?.cantidad);
    if (cant === null || cant === 0) continue;
    if (Number.isNaN(cant) || cant < 0) return falla(c, 400, `Renglón «${orig.descripcion}»: la cantidad a devolver no es válida.`);
    const disponible = orig.cantidad_milli - (yaDevuelto.get(orden) ?? 0);
    if (cant > disponible) {
      return falla(c, 409, `En «${orig.descripcion}» solo quedan ${cantidadTexto(Math.max(disponible, 0))} disponibles por devolver.`);
    }
    lineasNc.push({
      orden_origen: orig.orden,
      catalogo_id: orig.catalogo_id,
      tipo: orig.tipo,
      descripcion: orig.descripcion,
      cantidad_milli: cant,
      precio_usd: orig.precio_usd,
      costo_usd: orig.costo_usd,
      alicuota_cent: orig.alicuota_cent,
      tipo_exencion: normalizarTipoExencion(orig.tipo_exencion),
    });
  }
  if (!lineasNc.length) return falla(c, 400, "Indica al menos un renglón con cantidad a devolver mayor que 0.");

  const perfil = await db.prepare(`SELECT nombre_razon_social, rif, direccion_fiscal, telefono, email, tasa_bcv, tasa_bcv_fecha, medio_facturacion, tipo_contribuyente, igtf_activo, logo_base64 FROM perfil_emisor WHERE id = 1`).first<Fila>();
  const usarTasaFactura = b.usar_tasa_factura === true || b.usar_tasa_factura === 1 || b.usar_tasa_factura === "1";
  const tasaDiaNc = aTasaE8(String(perfil?.tasa_bcv ?? ""));
  const tasa = usarTasaFactura && Number(F.tasa_e8) > 0
    ? Number(F.tasa_e8)
    : (tasaDiaNc && !Number.isNaN(tasaDiaNc) ? tasaDiaNc : Number(F.tasa_e8));
  if (!tasa || Number.isNaN(tasa)) return falla(c, 400, "Define la tasa BCV en Ajustes antes de emitir la Nota de Crédito.");
  let usoOverrideTasaNc = false;
  // Si el usuario eligió anclar la NC a la tasa histórica de la factura original (4.2 Opción A), no bloqueamos por semáforo del día.
  if (F.modo === "REAL" && !usarTasaFactura) {
    const rawDb = c.get("rawDb") || db;
    const valTasa = await validarTasaFiscalVigente(rawDb, perfil, F.modo, u, c.env as unknown as Record<string, unknown>, b);
    if (!valTasa.ok) {
      return c.json({ ok: false, error: valTasa.error, codigo: valTasa.codigo, puede_forzar: valTasa.puede_forzar, semaforo: valTasa.semaforo }, 409);
    }
    usoOverrideTasaNc = valTasa.override;
  }
  const medioNcEfectivo = perfil?.medio_facturacion && perfil.medio_facturacion !== "SIN_DEFINIR" ? perfil.medio_facturacion : F.medio;
  const valAmbNc = await validarAmbienteImprentaParaEmisionReal(
    db,
    c.env as unknown as Record<string, unknown>,
    medioNcEfectivo,
    F.modo,
    u,
    b
  );
  if (!valAmbNc.ok) {
    return c.json({ ok: false, error: valAmbNc.error, codigo: valAmbNc.codigo, puede_forzar: valAmbNc.puede_forzar }, valAmbNc.status);
  }
  const imprentaEnPruebasNc = valAmbNc.forzado_pruebas;
  const imprentaSinConfigurarNc = valAmbNc.forzado_sin_configurar;
  const valRifCgNc = await validarRifParaCgSiAplica(db, c.env as unknown as Record<string, unknown>, medioNcEfectivo, F.modo, F.cliente_rif);
  if (!valRifCgNc.ok) return falla(c, 400, valRifCgNc.error);

  const fecha = fechaCaracas(), params = await parametrosVigentes(db, fecha);
  const aplicaIgtfPedido = b.aplica_igtf === undefined ? !!F.aplica_igtf : (b.aplica_igtf === true || b.aplica_igtf === 1 || b.aplica_igtf === "1" || b.aplica_igtf === "on");
  const prevIgtfRow = await db.prepare(
    `SELECT COALESCE(SUM(CASE WHEN nc.aplica_igtf = 1 THEN COALESCE(NULLIF(nc.igtf_base_usd, 0), nc.subtotal_usd + nc.iva_usd) ELSE 0 END), 0) AS rev_usd
     FROM documentos nc WHERE nc.factura_afectada_id = ? AND nc.es_nota_credito = 1 AND nc.estado = 'EMITIDO'`
  ).bind(id).first<{ rev_usd: number }>();
  const baseIgtfOrigUsd = resolverBaseIgtfFacturaUsd(F);
  const baseIgtfYaRevUsd = Number(prevIgtfRow?.rev_usd ?? 0) || 0;
  const baseIgtfDisponibleUsd = Math.max(0, baseIgtfOrigUsd - baseIgtfYaRevUsd);
  const alicuotaIgtf = Number(params.igtf_alicuota_cent ?? F.igtf_alicuota_cent ?? 300) || 300;
  const calcPrev = calcular(lineasNc, tasa, { aplica_igtf: false });
  const totalConIvaNcUsd = calcPrev.subtotal_usd + calcPrev.iva_usd;

  let aplicaIgtf = aplicaIgtfPedido;
  let baseIgtfNcUsd: number | undefined;
  if (aplicaIgtf) {
    const parsedBase = leerBaseIgtfOpcional(b);
    if (parsedBase === "INVALIDA") return falla(c, 400, "La base en divisas para reversar IGTF no es válida (ejemplo: 40,00).");
    if (!F.aplica_igtf) {
      const val0 = validarIgtfNotaCredito(true, false);
      if (!val0.ok) return falla(c, 400, val0.error);
    }
    if (parsedBase !== null) {
      baseIgtfNcUsd = parsedBase;
    } else if (baseIgtfDisponibleUsd === 0) {
      if (b.aplica_igtf === undefined) {
        aplicaIgtf = false;
      } else {
        return falla(c, 400, "El IGTF de la factura original ya fue reversado en su totalidad en notas de crédito anteriores.");
      }
    } else {
      baseIgtfNcUsd = calcularBaseIgtfNcSugerida(totalConIvaNcUsd, (F.subtotal_usd ?? 0) + (F.iva_usd ?? 0), baseIgtfOrigUsd, baseIgtfYaRevUsd);
    }
    if (aplicaIgtf) {
      const validacionIgtf = validarIgtfNotaCredito(true, Boolean(F.aplica_igtf), {
        baseIgtfNcUsd,
        baseIgtfDisponibleUsd,
        totalConIvaNcUsd,
      });
      if (!validacionIgtf.ok) return falla(c, 400, validacionIgtf.error);
      if (baseIgtfNcUsd === 0) aplicaIgtf = false;
    }
  }
  const calc = calcular(lineasNc, tasa, { aplica_igtf: aplicaIgtf, igtf_alicuota_cent: alicuotaIgtf, igtf_base_usd: aplicaIgtf ? baseIgtfNcUsd : undefined });

  const { emisor, stmtLogo } = await prepararEmisorDeduplicado(db, perfil!);
  const reglas = {
    iva_alicuotas_cent: params.iva_alicuotas_cent, igtf_alicuota_cent: String(alicuotaIgtf),
    titulo_sin_control: "NOTA DE CRÉDITO", leyenda_sin_control: params.leyenda_sin_control,
    leyenda_cambio: params.leyenda_cambio, plantilla_version: Number(params.plantilla_version ?? 1),
    factura_afectada_numero: F.numero, factura_afectada_fecha: F.fecha_emision, factura_afectada_control: F.control_fiscal || F.control_interno,
    factura_afectada_total_usd: F.total_usd, factura_afectada_total_bs: F.total_bs,
    factura_afectada_tasa_e8: Number(F.tasa_e8 ?? 0),
    usar_tasa_factura: usarTasaFactura,
    ...(imprentaEnPruebasNc ? { imprenta_en_pruebas: true } : {}),
    ...(imprentaSinConfigurarNc ? { imprenta_sin_configurar: true } : {}),
  };

  // Crear borrador temporal de la Nota de Crédito y emitirlo en lote junto con la devolución de existencias
  const borrador = await db.prepare(
    `INSERT INTO documentos (tipo, es_nota_credito, factura_afectada_id, motivo_nc, estado, modo, cliente_id, nota,
       subtotal_usd, iva_usd, aplica_igtf, igtf_alicuota_cent, igtf_base_usd, igtf_usd, total_usd, costo_total_usd, creado_por, condicion)
     VALUES ('FACTURA', 1, ?, ?, 'BORRADOR', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CONTADO') RETURNING id`
  ).bind(id, motivo, F.modo, F.cliente_id, `Nota de crédito sobre Factura ${String(F.numero).padStart(8, "0")}: ${motivo}`,
    calc.subtotal_usd, calc.iva_usd, aplicaIgtf ? 1 : 0, calc.igtf_alicuota_cent, calc.igtf_base_usd ?? 0, calc.igtf_usd, calc.total_usd, calc.costo_total_usd, u.id).first<{ id: number }>();
  const ncId = borrador!.id;

  const idsProd = [...new Set(lineasNc.filter((l) => l.catalogo_id && l.tipo === "PRODUCTO").map((l) => l.catalogo_id as number))];
  const entradas = new Map<number, { cant: number; valor: number }>();
  if (idsProd.length) {
    const { results: ctrl } = await db.prepare(`SELECT id, costo_centavos FROM catalogo WHERE tipo = 'PRODUCTO' AND controla_stock = 1 AND id IN (${idsProd.map(() => "?").join(",")})`).bind(...idsProd).all<Fila>();
    for (const p of ctrl) {
      const rengsProd = lineasNc.filter((l) => l.catalogo_id === p.id);
      const cant = rengsProd.reduce((s, l) => s + l.cantidad_milli, 0);
      const valor = rengsProd.reduce((s, l) => s + redondear(l.cantidad_milli, l.costo_usd ?? p.costo_centavos ?? 0, 1000), 0);
      if (cant > 0) entradas.set(p.id, { cant, valor });
    }
  }
  const sal = await saldos(db, [...entradas.keys()]);
  const claveNum = `NOTA_CREDITO:${F.modo}`, claveCtl = `CONTROL:${F.modo}`;
  const sigueBorrador = `EXISTS (SELECT 1 FROM documentos WHERE id = ? AND estado = 'BORRADOR')`;

  const pasos: D1PreparedStatement[] = [];
  if (stmtLogo) pasos.push(stmtLogo);
  for (const l of lineasNc) {
    const origCant = rengsOrigen.find((r) => r.orden === l.orden_origen)!.cantidad_milli;
    pasos.push(
      db.prepare(
        `INSERT INTO verificaciones (ok) SELECT 0 WHERE
           NOT EXISTS (SELECT 1 FROM documentos WHERE id = ? AND tipo = 'FACTURA' AND es_nota_credito = 0 AND COALESCE(es_nota_debito, 0) = 0 AND estado = 'EMITIDO')
           OR (SELECT COALESCE(SUM(dr.cantidad_milli), 0)
               FROM documento_renglones dr JOIN documentos nc ON nc.id = dr.documento_id
               WHERE nc.factura_afectada_id = ? AND nc.es_nota_credito = 1 AND nc.estado = 'EMITIDO' AND dr.orden = ?) + ? > ?`
      ).bind(id, id, l.orden_origen, l.cantidad_milli, origCant)
    );
  }
  if (aplicaIgtf && (calc.igtf_base_usd ?? 0) > 0) {
    pasos.push(
      db.prepare(
        `INSERT INTO verificaciones (ok) SELECT 0 WHERE
           (SELECT COALESCE(SUM(CASE WHEN nc.aplica_igtf = 1 THEN COALESCE(NULLIF(nc.igtf_base_usd, 0), nc.subtotal_usd + nc.iva_usd) ELSE 0 END), 0)
            FROM documentos nc
            WHERE nc.factura_afectada_id = ? AND nc.es_nota_credito = 1 AND nc.estado = 'EMITIDO') + ? > ?`
      ).bind(id, calc.igtf_base_usd ?? 0, baseIgtfOrigUsd)
    );
  }
  pasos.push(
    db.prepare(`UPDATE contadores SET valor = valor + 1 WHERE clave = ? AND ${sigueBorrador}`).bind(claveNum, ncId),
    db.prepare(`UPDATE contadores SET valor = valor + 1 WHERE clave = ? AND ${sigueBorrador}`).bind(claveCtl, ncId),
  );
  lineasNc.forEach((l, i) => pasos.push(
    db.prepare(
      `INSERT INTO documento_renglones (documento_id, orden, catalogo_id, tipo, descripcion, cantidad_milli, precio_usd, costo_usd, alicuota_cent, tipo_exencion, monto_usd, monto_bs)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(ncId, l.orden_origen, l.catalogo_id, l.tipo, l.descripcion, l.cantidad_milli, l.precio_usd, l.costo_usd, l.alicuota_cent, l.tipo_exencion, calc.renglones[i].monto_usd, calc.renglones[i].monto_bs)
  ));
  calc.impuestos.forEach((x: Fila) => pasos.push(
    db.prepare(`INSERT INTO documento_impuestos (documento_id, alicuota_cent, base_usd, iva_usd, base_bs, iva_bs, exonerada_usd, exonerada_bs, no_sujeta_usd, no_sujeta_bs) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(ncId, x.alicuota_cent, x.base_usd, x.iva_usd, x.base_bs, x.iva_bs, x.exonerada_usd ?? 0, x.exonerada_bs ?? 0, x.no_sujeta_usd ?? 0, x.no_sujeta_bs ?? 0)
  ));
  for (const [pid, ent] of entradas) {
    const saldo = sal.get(pid)!;
    pasos.push(
      guardaSaldo(db, pid, saldo),
      movimiento(db, {
        producto_id: pid, modo: F.modo, tipo: "DEVOLUCION_VENTA",
        cantidad_milli: ent.cant, valor_usd: ent.valor, documento_id: ncId,
        nota: `Nota de crédito (Factura ${String(F.numero).padStart(8, "0")})`, fecha, uid: u.id,
      }),
      costoPromedio(db, pid)
    );
  }
  const posEmision = pasos.length;
  pasos.push(db.prepare(
    `UPDATE documentos SET estado = 'EMITIDO',
       numero = (SELECT valor FROM contadores WHERE clave = ?),
       control_interno = (SELECT valor FROM contadores WHERE clave = ?),
       cliente_rif = ?, cliente_nombre = ?, cliente_direccion = ?, cliente_whatsapp = ?, cliente_email = ?,
       fecha_emision = ?, emitido_en = ?, tasa_e8 = ?, tasa_cargada_en = ?,
       subtotal_usd = ?, iva_usd = ?, igtf_alicuota_cent = ?, igtf_base_usd = ?, igtf_usd = ?, total_usd = ?,
       subtotal_bs = ?, iva_bs = ?, igtf_base_bs = ?, igtf_bs = ?, total_bs = ?, costo_total_usd = ?,
       parametros_json = ?, emisor_json = ?, vence_el = ?, medio = ?
     WHERE id = ? AND estado = 'BORRADOR'`
  ).bind(
    claveNum, claveCtl, F.cliente_rif, F.cliente_nombre, F.cliente_direccion, F.cliente_whatsapp, F.cliente_email,
    fecha, new Date().toISOString(), tasa, perfil!.tasa_bcv_fecha,
    calc.subtotal_usd, calc.iva_usd, calc.igtf_alicuota_cent, calc.igtf_base_usd ?? 0, calc.igtf_usd, calc.total_usd,
    calc.subtotal_bs, calc.iva_bs, calc.igtf_base_bs ?? 0, calc.igtf_bs ?? 0, calc.total_bs, calc.costo_total_usd,
    JSON.stringify(reglas), JSON.stringify(emisor), fecha,
    perfil!.medio_facturacion !== "SIN_DEFINIR" ? perfil!.medio_facturacion : F.medio, ncId
  ));

  const limpiarBorradorNc = () =>
    db.batch([
      db.prepare(`DELETE FROM documento_impuestos WHERE documento_id = ?`).bind(ncId),
      db.prepare(`DELETE FROM documento_renglones WHERE documento_id = ?`).bind(ncId),
      db.prepare(`DELETE FROM documentos WHERE id = ? AND estado = 'BORRADOR'`).bind(ncId),
    ]).catch(() => {});

  try {
    const r = await db.batch(pasos);
    if (!r[posEmision]?.meta.changes) {
      await limpiarBorradorNc();
      return falla(c, 409, "No se pudo emitir la Nota de Crédito porque el estado cambió. Vuelve a intentarlo.");
    }
  } catch (e) {
    await limpiarBorradorNc();
    if (/CHECK constraint failed/.test(String(e))) {
      return falla(c, 409, "Las cantidades disponibles para devolución o el inventario cambiaron mientras emitías. Revisa y vuelve a intentarlo.");
    }
    throw e;
  }
  const emitida = await db.prepare(`SELECT numero, control_interno FROM documentos WHERE id = ?`).bind(ncId).first<{ numero: number; control_interno: number }>();
  let controlFiscalNc: string | null = null;
  let imprentaPdfNc: string | null = null;
  let imprentaAvisoNc: string | null = null;
  if (puedeInvocarImprentaDigital(perfil?.medio_facturacion, F.modo) && emitida?.numero) {
    const devueltoPrevTotal = [...previas].reduce((s, p) => s + Number(p.devuelto_milli ?? 0), 0);
    const totalOrigMilli = rengsOrigen.reduce((s, l) => s + Number(l.cantidad_milli ?? 0), 0);
    const totalNcMilli = lineasNc.reduce((s, l) => s + Number(l.cantidad_milli ?? 0), 0);
    const esNcTotal = devueltoPrevTotal === 0 && totalNcMilli === totalOrigMilli && lineasNc.length === rengsOrigen.length;
    try {
      const resImp = await solicitarControlImprentaDigital(db, c.env as unknown as Record<string, unknown>, {
        documento_id: ncId,
        tipo_documento: "NOTA_CREDITO",
        modo: String(F.modo),
        numero: Number(emitida.numero),
        control_interno: Number(emitida.control_interno ?? emitida.numero),
        fecha_emision: fecha,
        cliente_rif: F.cliente_rif,
        cliente_nombre: F.cliente_nombre,
        cliente_email: F.cliente_email ?? null,
        cliente_direccion: F.cliente_direccion ?? null,
        cliente_telefono: F.cliente_whatsapp ?? null,
        motivo_nc: motivo,
        es_nc_total: esNcTotal,
        subtotal_bs: calc.subtotal_bs,
        iva_bs: calc.iva_bs,
        igtf_base_bs: calc.igtf_base_bs ?? 0,
        igtf_bs: calc.igtf_bs ?? 0,
        total_bs: calc.total_bs,
        subtotal_usd: calc.subtotal_usd,
        iva_usd: calc.iva_usd,
        igtf_base_usd: calc.igtf_base_usd ?? 0,
        igtf_usd: calc.igtf_usd ?? 0,
        total_usd: calc.total_usd,
        tasa_e8: tasa,
        factura_afectada_numero: F.numero,
        factura_afectada_fecha: F.fecha_emision ?? null,
        factura_afectada_monto_bs: Number(F.total_bs ?? 0),
        condicion: "CONTADO",
        vendedor_nombre: u.nombre ?? null,
      });
      if (resImp.ok && resImp.control_fiscal) {
        controlFiscalNc = resImp.control_fiscal;
        imprentaPdfNc = resImp.pdf_url ?? null;
        await auditar(c, u.id, "FISCAL_IMPRENTA_AUTO", `${ncId} IMPRENTA_DIGITAL ${controlFiscalNc}`).catch((e) => console.error("[auditar]", e));
      } else if (resImp.error) {
        imprentaAvisoNc = resImp.error;
      }
    } catch (e) {
      console.error("[devolver] imprenta:", e);
      imprentaAvisoNc = "La Nota de Crédito se emitió, pero ocurrió un error al comunicarse con la Imprenta Digital. Puedes reintentar desde el detalle.";
    }
  }
  if (usoOverrideTasaNc) {
    await auditar(c, u.id, "TASA_VIEJA_OVERRIDE", `NOTA_CREDITO ${F.modo} n.º ${emitida?.numero} · tasa=${perfil?.tasa_bcv} fecha=${perfil?.tasa_bcv_fecha ?? ""}`).catch((e) => console.error("[auditar]", e));
  }
  if (imprentaEnPruebasNc) {
    await auditar(c, u.id, "IMPRENTA_PRUEBAS_FORZADA", `NOTA_CREDITO ${F.modo} n.º ${emitida?.numero} emitida con imprenta en ambiente PRUEBAS`).catch((e) => console.error("[auditar]", e));
  }
  if (imprentaSinConfigurarNc) {
    await auditar(c, u.id, "IMPRENTA_SIN_CONFIGURAR_FORZADA", `NOTA_CREDITO ${F.modo} n.º ${emitida?.numero} emitida sin imprenta digital configurada`).catch((e) => console.error("[auditar]", e));
  }
  await auditar(c, u.id, "NOTA_CREDITO_EMITIR", `NC ${emitida?.numero} -> Factura ${F.numero} (${usarTasaFactura ? "tasa_factura" : "tasa_dia"}): ${motivo}`).catch((e) => console.error("[auditar]", e));
  return c.json({
    ok: true,
    id: ncId,
    numero: emitida?.numero,
    tasa_e8: tasa,
    usar_tasa_factura: usarTasaFactura,
    ...(controlFiscalNc ? { control_fiscal: controlFiscalNc } : {}),
    ...(imprentaPdfNc ? { imprenta_pdf_url: imprentaPdfNc } : {}),
    ...(imprentaAvisoNc ? { imprenta_aviso: imprentaAvisoNc } : {}),
  });
});

// ---------------------------------------------------------------- Nota de Débito (Recargo / Ajuste positivo Art. 72 RLIVA y SNAT/2011/0071)
documentos.post("/:id/nota-debito", async (c) => {
  const id = idParam(c), db = c.env.DB, u = c.get("usuario"), b = await leerJson(c);
  const motivo = texto(b.motivo, 200);
  if (motivo.length < 5) return falla(c, 400, "Escribe el motivo de la Nota de Débito (mínimo 5 letras, ej.: Intereses de mora o ajuste de precio).");

  const origen = await cargar(c, id);
  if (!origen) return falla(c, 404, "Factura no encontrada.");
  const { doc: F } = origen;
  if (F.tipo !== "FACTURA" || F.es_nota_credito || F.es_nota_debito || F.estado !== "EMITIDO") {
    return falla(c, 409, "Solo se puede emitir una Nota de Débito sobre una factura emitida y vigente.");
  }

  const perfil = await db.prepare(`SELECT nombre_razon_social, rif, direccion_fiscal, telefono, email, tasa_bcv, tasa_bcv_fecha, medio_facturacion, tipo_contribuyente, igtf_activo, logo_base64 FROM perfil_emisor WHERE id = 1`).first<Fila>();
  const reglasTipo = reglasRegimen(perfil?.tipo_contribuyente, perfil?.igtf_activo);
  const fecha = fechaCaracas(), params = await parametrosVigentes(db, fecha);
  const permitidas = (params.iva_alicuotas_cent ?? "0,800,1600,3100").split(",").map(Number);
  const brutoLineas = Array.isArray(b.lineas) && b.lineas.length > 0
    ? b.lineas
    : [{
        descripcion: texto(b.concepto || motivo, 200),
        cantidad: b.cantidad ?? "1",
        precio_usd: b.monto_usd ?? b.precio_usd,
        alicuota_iva: b.alicuota_iva ?? (reglasTipo.cobraIva ? 16 : 0),
        tipo_exencion: b.tipo_exencion,
        tipo: "SERVICIO",
      }];

  const lineasNd = await normalizarLineas(c, brutoLineas, permitidas, Number(params.max_renglones ?? 30));
  if (typeof lineasNd === "string") return falla(c, 400, lineasNd);
  if (lineasNd.some((l) => l.precio_usd <= 0)) return falla(c, 400, "El monto de la Nota de Débito debe ser mayor que 0.");
  if (!reglasTipo.cobraIva && lineasNd.some((l) => l.alicuota_cent !== 0)) {
    return falla(c, 400, "Como Contribuyente Formal (Art. 8 Ley del IVA), la Nota de Débito debe ser Exenta de IVA (0%).");
  }

  const tasaActual = aTasaE8(String(perfil?.tasa_bcv ?? ""));
  let usoOverrideTasaNd = false;
  if (F.modo === "REAL" && b.usar_tasa_factura !== true) {
    const rawDb = c.get("rawDb") || db;
    const valTasa = await validarTasaFiscalVigente(rawDb, perfil, F.modo, u, c.env as unknown as Record<string, unknown>, b);
    if (!valTasa.ok) {
      return c.json({ ok: false, error: valTasa.error, codigo: valTasa.codigo, puede_forzar: valTasa.puede_forzar, semaforo: valTasa.semaforo }, 409);
    }
    usoOverrideTasaNd = valTasa.override;
  }
  const medioNdEfectivo = perfil?.medio_facturacion && perfil.medio_facturacion !== "SIN_DEFINIR" ? perfil.medio_facturacion : F.medio;
  const valAmbNd = await validarAmbienteImprentaParaEmisionReal(
    db,
    c.env as unknown as Record<string, unknown>,
    medioNdEfectivo,
    F.modo,
    u,
    b
  );
  if (!valAmbNd.ok) {
    return c.json({ ok: false, error: valAmbNd.error, codigo: valAmbNd.codigo, puede_forzar: valAmbNd.puede_forzar }, valAmbNd.status);
  }
  const imprentaEnPruebasNd = valAmbNd.forzado_pruebas;
  const imprentaSinConfigurarNd = valAmbNd.forzado_sin_configurar;
  const valRifCgNd = await validarRifParaCgSiAplica(db, c.env as unknown as Record<string, unknown>, medioNdEfectivo, F.modo, F.cliente_rif);
  if (!valRifCgNd.ok) return falla(c, 400, valRifCgNd.error);

  const tasa = b.usar_tasa_factura === true ? Number(F.tasa_e8) : (tasaActual && !Number.isNaN(tasaActual) ? tasaActual : Number(F.tasa_e8));
  const aplicaIgtf = b.aplica_igtf !== undefined
    ? (b.aplica_igtf === true || b.aplica_igtf === 1 || b.aplica_igtf === "1" || b.aplica_igtf === "on")
    : (reglasTipo.cobraIgtf && Boolean(F.aplica_igtf));
  if (aplicaIgtf && !reglasTipo.cobraIgtf) {
    return falla(c, 400, `Solo los Contribuyentes Especiales (SPE) pueden aplicar IGTF (3%) en Notas de Débito. Tu negocio es Contribuyente ${reglasTipo.etiquetaCorta}.`);
  }
  const alicuotaIgtf = Number(F.igtf_alicuota_cent || params.igtf_alicuota_cent || 300) || 300;
  let baseIgtfNdOpt: number | undefined;
  if (aplicaIgtf) {
    const parsed = leerBaseIgtfOpcional(b);
    if (parsed === "INVALIDA") return falla(c, 400, "El monto pagado en divisas para IGTF no es válido (ejemplo: 40,00).");
    if (parsed === 0) return falla(c, 400, "Si aplicas IGTF (3%), el monto pagado en divisas debe ser mayor que 0 (o déjalo vacío para aplicar al 100%).");
    if (parsed !== null) baseIgtfNdOpt = parsed;
  }

  let calc;
  try {
    calc = calcular(lineasNd, tasa, { aplica_igtf: aplicaIgtf, igtf_alicuota_cent: alicuotaIgtf, igtf_base_usd: baseIgtfNdOpt });
  } catch (e) {
    return falla(c, 400, (e as Error).message);
  }

  const { emisor, stmtLogo } = await prepararEmisorDeduplicado(db, perfil!);
  const reglas = {
    iva_alicuotas_cent: params.iva_alicuotas_cent,
    igtf_alicuota_cent: String(alicuotaIgtf),
    titulo_sin_control: "NOTA DE DÉBITO",
    leyenda_sin_control: params.leyenda_sin_control,
    leyenda_cambio: params.leyenda_cambio,
    validez_presupuesto_dias: Number(params.validez_presupuesto_dias ?? 15),
    plantilla_version: Number(params.plantilla_version ?? 1),
    factura_afectada_numero: F.numero,
    factura_afectada_fecha: F.fecha_emision,
    factura_afectada_control: F.control_fiscal || F.control_interno,
    factura_afectada_total_usd: F.total_usd,
    factura_afectada_total_bs: F.total_bs,
    ...(imprentaEnPruebasNd ? { imprenta_en_pruebas: true } : {}),
    ...(imprentaSinConfigurarNd ? { imprenta_sin_configurar: true } : {}),
  };

  const notaTexto = `Nota de débito sobre Factura N.º ${String(F.numero).padStart(8, "0")} — Motivo: ${motivo}`;
  const borrador = await db.prepare(
    `INSERT INTO documentos (tipo, es_nota_credito, es_nota_debito, factura_afectada_id, motivo_nc, estado, modo, cliente_id, nota, subtotal_usd, iva_usd, aplica_igtf, igtf_alicuota_cent, igtf_base_usd, igtf_usd, total_usd, costo_total_usd, creado_por, condicion, dias_credito)
     VALUES ('FACTURA', 0, 1, ?, ?, 'BORRADOR', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CONTADO', NULL) RETURNING id`
  ).bind(
    id, motivo, F.modo, F.cliente_id, notaTexto,
    calc.subtotal_usd, calc.iva_usd, aplicaIgtf ? 1 : 0, calc.igtf_alicuota_cent, calc.igtf_base_usd ?? 0, calc.igtf_usd, calc.total_usd, calc.costo_total_usd, u.id
  ).first<{ id: number }>();

  const ndId = borrador!.id;
  const claveNum = `NOTA_DEBITO:${F.modo}`, claveCtl = `CONTROL:${F.modo}`;
  const sigueBorrador = `EXISTS (SELECT 1 FROM documentos WHERE id = ? AND estado = 'BORRADOR')`;

  const pasos: D1PreparedStatement[] = [];
  if (stmtLogo) pasos.push(stmtLogo);
  pasos.push(
    db.prepare(`UPDATE contadores SET valor = valor + 1 WHERE clave = ? AND ${sigueBorrador}`).bind(claveNum, ndId),
    db.prepare(`UPDATE contadores SET valor = valor + 1 WHERE clave = ? AND ${sigueBorrador}`).bind(claveCtl, ndId),
  );
  lineasNd.forEach((l, i) => pasos.push(
    db.prepare(
      `INSERT INTO documento_renglones (documento_id, orden, catalogo_id, tipo, descripcion, cantidad_milli, precio_usd, costo_usd, alicuota_cent, tipo_exencion, monto_usd, monto_bs)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(ndId, i + 1, l.catalogo_id, l.tipo, l.descripcion, l.cantidad_milli, l.precio_usd, l.costo_usd, l.alicuota_cent, l.tipo_exencion, calc.renglones[i].monto_usd, calc.renglones[i].monto_bs)
  ));
  calc.impuestos.forEach((x: Fila) => pasos.push(
    db.prepare(`INSERT INTO documento_impuestos (documento_id, alicuota_cent, base_usd, iva_usd, base_bs, iva_bs, exonerada_usd, exonerada_bs, no_sujeta_usd, no_sujeta_bs) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(ndId, x.alicuota_cent, x.base_usd, x.iva_usd, x.base_bs, x.iva_bs, x.exonerada_usd ?? 0, x.exonerada_bs ?? 0, x.no_sujeta_usd ?? 0, x.no_sujeta_bs ?? 0)
  ));

  const posEmision = pasos.length;
  pasos.push(db.prepare(
    `UPDATE documentos SET estado = 'EMITIDO',
       numero = (SELECT valor FROM contadores WHERE clave = ?),
       control_interno = (SELECT valor FROM contadores WHERE clave = ?),
       cliente_rif = ?, cliente_nombre = ?, cliente_direccion = ?, cliente_whatsapp = ?, cliente_email = ?,
       fecha_emision = ?, emitido_en = ?, tasa_e8 = ?, tasa_cargada_en = ?,
       subtotal_usd = ?, iva_usd = ?, igtf_alicuota_cent = ?, igtf_base_usd = ?, igtf_usd = ?, total_usd = ?,
       subtotal_bs = ?, iva_bs = ?, igtf_base_bs = ?, igtf_bs = ?, total_bs = ?, costo_total_usd = ?,
       parametros_json = ?, emisor_json = ?, vence_el = ?, medio = ?
     WHERE id = ? AND estado = 'BORRADOR'`
  ).bind(
    claveNum, claveCtl, F.cliente_rif, F.cliente_nombre, F.cliente_direccion, F.cliente_whatsapp, F.cliente_email,
    fecha, new Date().toISOString(), tasa, perfil!.tasa_bcv_fecha,
    calc.subtotal_usd, calc.iva_usd, calc.igtf_alicuota_cent, calc.igtf_base_usd ?? 0, calc.igtf_usd, calc.total_usd,
    calc.subtotal_bs, calc.iva_bs, calc.igtf_base_bs ?? 0, calc.igtf_bs ?? 0, calc.total_bs, calc.costo_total_usd,
    JSON.stringify(reglas), JSON.stringify(emisor), fecha,
    perfil!.medio_facturacion !== "SIN_DEFINIR" ? perfil!.medio_facturacion : F.medio, ndId
  ));

  const limpiarBorradorNd = () =>
    db.batch([
      db.prepare(`DELETE FROM documento_impuestos WHERE documento_id = ?`).bind(ndId),
      db.prepare(`DELETE FROM documento_renglones WHERE documento_id = ?`).bind(ndId),
      db.prepare(`DELETE FROM documentos WHERE id = ? AND estado = 'BORRADOR'`).bind(ndId),
    ]).catch(() => {});

  try {
    const r = await db.batch(pasos);
    if (!r[posEmision]?.meta.changes) {
      await limpiarBorradorNd();
      return falla(c, 409, "No se pudo emitir la Nota de Débito porque el estado cambió. Vuelve a intentarlo.");
    }
  } catch (e) {
    await limpiarBorradorNd();
    throw e;
  }
  const emitida = await db.prepare(`SELECT numero, control_interno FROM documentos WHERE id = ?`).bind(ndId).first<{ numero: number; control_interno: number }>();
  let controlFiscalNd: string | null = null;
  let imprentaPdfNd: string | null = null;
  let imprentaAvisoNd: string | null = null;
  if (puedeInvocarImprentaDigital(perfil?.medio_facturacion, F.modo) && emitida?.numero) {
    try {
      const resImp = await solicitarControlImprentaDigital(db, c.env as unknown as Record<string, unknown>, {
        documento_id: ndId,
        tipo_documento: "NOTA_DEBITO",
        modo: String(F.modo),
        numero: Number(emitida.numero),
        control_interno: Number(emitida.control_interno ?? emitida.numero),
        fecha_emision: fecha,
        cliente_rif: F.cliente_rif,
        cliente_nombre: F.cliente_nombre,
        subtotal_bs: calc.subtotal_bs,
        iva_bs: calc.iva_bs,
        cliente_email: F.cliente_email ?? null,
        cliente_direccion: F.cliente_direccion ?? null,
        cliente_telefono: F.cliente_whatsapp ?? null,
        motivo_nc: motivo,
        igtf_base_bs: calc.igtf_base_bs ?? 0,
        igtf_bs: calc.igtf_bs ?? 0,
        total_bs: calc.total_bs,
        subtotal_usd: calc.subtotal_usd,
        iva_usd: calc.iva_usd,
        igtf_base_usd: calc.igtf_base_usd ?? 0,
        igtf_usd: calc.igtf_usd ?? 0,
        total_usd: calc.total_usd,
        tasa_e8: tasa,
        factura_afectada_numero: F.numero,
        factura_afectada_fecha: F.fecha_emision ?? null,
        factura_afectada_monto_bs: Number(F.total_bs ?? 0),
        condicion: "CONTADO",
        vendedor_nombre: u.nombre ?? null,
      });
      if (resImp.ok && resImp.control_fiscal) {
        controlFiscalNd = resImp.control_fiscal;
        imprentaPdfNd = resImp.pdf_url ?? null;
        await auditar(c, u.id, "FISCAL_IMPRENTA_AUTO", `${ndId} IMPRENTA_DIGITAL ${controlFiscalNd}`).catch((e) => console.error("[auditar]", e));
      } else if (resImp.error) {
        imprentaAvisoNd = resImp.error;
      }
    } catch (e) {
      console.error("[nota-debito] imprenta:", e);
      imprentaAvisoNd = "La Nota de Débito se emitió, pero ocurrió un error al comunicarse con la Imprenta Digital. Puedes reintentar desde el detalle.";
    }
  }
  if (usoOverrideTasaNd) {
    await auditar(c, u.id, "TASA_VIEJA_OVERRIDE", `NOTA_DEBITO ${F.modo} n.º ${emitida?.numero} · tasa=${perfil?.tasa_bcv} fecha=${perfil?.tasa_bcv_fecha ?? ""}`).catch((e) => console.error("[auditar]", e));
  }
  if (imprentaEnPruebasNd) {
    await auditar(c, u.id, "IMPRENTA_PRUEBAS_FORZADA", `NOTA_DEBITO ${F.modo} n.º ${emitida?.numero} emitida con imprenta en ambiente PRUEBAS`).catch((e) => console.error("[auditar]", e));
  }
  if (imprentaSinConfigurarNd) {
    await auditar(c, u.id, "IMPRENTA_SIN_CONFIGURAR_FORZADA", `NOTA_DEBITO ${F.modo} n.º ${emitida?.numero} emitida sin imprenta digital configurada`).catch((e) => console.error("[auditar]", e));
  }
  await auditar(c, u.id, "NOTA_DEBITO_EMITIR", `ND ${emitida?.numero} -> Factura ${F.numero}: ${motivo}`).catch((e) => console.error("[auditar]", e));
  return c.json({
    ok: true,
    id: ndId,
    numero: emitida?.numero,
    control_interno: emitida?.control_interno,
    total_usd: calc.total_usd,
    total_bs: calc.total_bs,
    ...(controlFiscalNd ? { control_fiscal: controlFiscalNd } : {}),
    ...(imprentaPdfNd ? { imprenta_pdf_url: imprentaPdfNd } : {}),
    ...(imprentaAvisoNd ? { imprenta_aviso: imprentaAvisoNd } : {}),
  });
});

// ---------------------------------------------------------------- anular, convertir, copiar
documentos.post("/:id/anular", async (c) => {
  const id = idParam(c), cuerpo = await leerJson(c), motivo = texto(cuerpo.motivo, 200), u = c.get("usuario"), db = c.env.DB;
  if (motivo.length < 5) return falla(c, 400, "Escribe el motivo de la anulación (mínimo 5 letras).");
  const doc = await db.prepare(`SELECT id, tipo, es_nota_credito, COALESCE(es_nota_debito, 0) AS es_nota_debito, presupuesto_id, modo, estado, numero, fecha_emision, medio, control_fiscal FROM documentos WHERE id = ?`).bind(id).first<Fila>();
  if (!doc) return falla(c, 404, "Documento no encontrado.");

  const conPagos = await db.prepare(`SELECT COUNT(*) AS n FROM pagos WHERE (documento_id = ? OR (? IS NOT NULL AND documento_id = ?)) AND estado = 'VIGENTE'`)
    .bind(id, doc.presupuesto_id ?? null, doc.presupuesto_id ?? null).first<{ n: number }>();
  const conNc = await db.prepare(`SELECT COUNT(*) AS n FROM documentos WHERE factura_afectada_id = ? AND (es_nota_credito = 1 OR COALESCE(es_nota_debito, 0) = 1) AND estado = 'EMITIDO'`).bind(id).first<{ n: number }>();
  const hoyCcs = fechaCaracas();
  const tipoContrib = await leerTipoContribuyente(db);
  const evalAnul = evaluarAnulacionDocumento(doc, {
    pagosVigentes: conPagos?.n ?? 0,
    notasVigentes: conNc?.n ?? 0,
    mesActualCaracas: hoyCcs.slice(0, 7),
    fechaActualCaracas: hoyCcs,
    tipoContribuyente: tipoContrib,
  });
  if (!evalAnul.permitida) {
    return falla(c, 409, evalAnul.motivo || "Este documento no puede anularse directamente.");
  }

  const notificarAnulacionImprenta = async (): Promise<{ ok: boolean; error?: string } | null> => {
    if (
      doc.tipo !== "FACTURA" ||
      !puedeInvocarImprentaDigital(doc.medio, doc.modo) ||
      !doc.control_fiscal ||
      !doc.numero
    ) {
      return null;
    }
    const tipoDocImp: "FACTURA" | "NOTA_CREDITO" | "NOTA_DEBITO" = doc.es_nota_credito
      ? "NOTA_CREDITO"
      : doc.es_nota_debito
        ? "NOTA_DEBITO"
        : "FACTURA";
    try {
      const resAnul = await anularFacturaImprentaDigital(db, c.env as unknown as Record<string, unknown>, {
        documento_id: id,
        tipo_documento: tipoDocImp,
        numero_documento: Number(doc.numero),
        control_fiscal: String(doc.control_fiscal),
        motivo,
      });
      if (!resAnul.omitido) {
        return { ok: resAnul.ok, ...(resAnul.error ? { error: resAnul.error } : {}) };
      }
      return null;
    } catch (e) {
      console.error("[anular] imprenta:", e);
      return { ok: false, error: "Error inesperado al notificar la anulación a la Imprenta Digital." };
    }
  };

  if (doc.es_nota_credito) {
    // Anular una Nota de Crédito revierte el reingreso de stock (verifica primero que aún haya existencias)
    const { results: movs } = await db.prepare(
      `SELECT m.producto_id, m.cantidad_milli, m.valor_usd, c.nombre
       FROM movimientos_stock m JOIN catalogo c ON c.id = m.producto_id
       WHERE m.documento_id = ? AND m.tipo = 'DEVOLUCION_VENTA'`
    ).bind(id).all<Fila>();
    const sal = await saldos(db, movs.map((m) => m.producto_id));
    for (const m of movs) {
      if ((sal.get(m.producto_id)?.stock ?? 0) < m.cantidad_milli) {
        return falla(c, 409, `No hay existencias suficientes de «${m.nombre}» para revertir esta Nota de Crédito.`);
      }
    }
    const pasos: D1PreparedStatement[] = [
      db.prepare(`UPDATE documentos SET estado = 'ANULADO', anulado_en = ?, anulado_por = ?, motivo_anulacion = ? WHERE id = ? AND estado = 'EMITIDO'`).bind(new Date().toISOString(), u.id, motivo, id),
    ];
    for (const m of movs) {
      pasos.push(
        guardaSaldo(db, m.producto_id, sal.get(m.producto_id)!),
        movimiento(db, {
          producto_id: m.producto_id, modo: doc.modo, tipo: "VENTA",
          cantidad_milli: -m.cantidad_milli, valor_usd: -m.valor_usd, documento_id: id,
          nota: "Nota de crédito anulada", fecha: fechaCaracas(), uid: u.id,
        }),
        costoPromedio(db, m.producto_id)
      );
    }
    await db.batch(pasos);
    const imprentaAnulacion = await notificarAnulacionImprenta();
    await auditar(c, u.id, "NC_ANULAR", `${id}: ${motivo}${imprentaAnulacion ? ` [IMP:${imprentaAnulacion.ok ? "OK" : "PEND"}]` : ""}`).catch((e) => console.error("[auditar]", e));
    return c.json({ ok: true, ...(imprentaAnulacion ? { imprenta_anulacion: imprentaAnulacion } : {}) });
  }

  const rr = await db.batch([
    db.prepare(`UPDATE documentos SET estado = 'ANULADO', anulado_en = ?, anulado_por = ?, motivo_anulacion = ? WHERE id = ? AND estado = 'EMITIDO'`).bind(new Date().toISOString(), u.id, motivo, id),
    db.prepare(`INSERT INTO movimientos_stock (producto_id, modo, tipo, cantidad_milli, valor_usd, documento_id, nota, fecha, creado_en, creado_por)
      SELECT m.producto_id, m.modo, 'DEVOLUCION_VENTA', -m.cantidad_milli, -m.valor_usd, m.documento_id, 'Factura anulada', ?, ?, ?
      FROM movimientos_stock m WHERE m.documento_id = ? AND m.tipo = 'VENTA'
        AND EXISTS (SELECT 1 FROM documentos WHERE id = ? AND estado = 'ANULADO')
        AND NOT EXISTS (SELECT 1 FROM movimientos_stock r WHERE r.documento_id = m.documento_id AND r.producto_id = m.producto_id AND r.tipo = 'DEVOLUCION_VENTA')`
    ).bind(fechaCaracas(), new Date().toISOString(), u.id, id, id),
    db.prepare(`UPDATE catalogo SET costo_centavos = (SELECT CASE WHEN SUM(m.cantidad_milli) > 0 THEN (SUM(m.valor_usd) * 2000 + SUM(m.cantidad_milli)) / (2 * SUM(m.cantidad_milli))
      ELSE catalogo.costo_centavos END FROM movimientos_stock m WHERE m.producto_id = catalogo.id)
      WHERE id IN (SELECT producto_id FROM movimientos_stock WHERE documento_id = ? AND tipo = 'DEVOLUCION_VENTA')`).bind(id),
  ]);
  if (!rr[0].meta.changes) return falla(c, 409, "Solo se puede anular un documento emitido (no un borrador, ni uno ya anulado o facturado).");
  const imprentaAnulacion = await notificarAnulacionImprenta();
  await auditar(c, u.id, "DOC_ANULAR", `${id}: ${motivo}${imprentaAnulacion ? ` [CG:${imprentaAnulacion.ok ? "OK" : "PEND"}]` : ""}`).catch((e) => console.error("[auditar]", e));
  return c.json({ ok: true, ...(imprentaAnulacion ? { imprenta_anulacion: imprentaAnulacion } : {}) });
});

async function clonar(c: Ctx, origenId: number, tipo: "FACTURA" | "PRESUPUESTO", presupuestoId: number | null) {
  const db = c.env.DB;
  const origen = await cargar(c, origenId);
  const reglasTipo = reglasRegimen(await leerTipoContribuyente(db));
  const params = await parametrosVigentes(db, fechaCaracas());
  const alicuotaIgtf = Number(params.igtf_alicuota_cent ?? 300) || 300;
  const origDoc = origen!.doc;
  const aplicaIgtf = tipo === "FACTURA" && reglasTipo.cobraIgtf && Boolean(origDoc.aplica_igtf) ? 1 : 0;
  const lineasSanitizadas: Linea[] = origen!.lineas.map((l) => ({
    catalogo_id: l.catalogo_id ?? null,
    tipo: l.tipo,
    descripcion: l.descripcion,
    cantidad_milli: l.cantidad_milli,
    precio_usd: l.precio_usd,
    costo_usd: l.costo_usd ?? null,
    alicuota_cent: reglasTipo.cobraIva ? Number(l.alicuota_cent ?? 0) : 0,
    tipo_exencion: (reglasTipo.cobraIva ? Number(l.alicuota_cent ?? 0) : 0) === 0 ? normalizarTipoExencion(l.tipo_exencion) : "EXENTA",
  }));
  const baseIgtfClone = aplicaIgtf === 1 && Number(origDoc.igtf_base_usd ?? 0) > 0 ? Number(origDoc.igtf_base_usd) : undefined;
  const calc = calcular(lineasSanitizadas, null, { aplica_igtf: aplicaIgtf === 1, igtf_alicuota_cent: alicuotaIgtf, igtf_base_usd: baseIgtfClone });
  const nuevo = await db.prepare(
    `INSERT INTO documentos (tipo, estado, modo, cliente_id, nota, presupuesto_id, subtotal_usd, iva_usd, aplica_igtf, igtf_alicuota_cent, igtf_base_usd, igtf_usd, total_usd, costo_total_usd, creado_por, condicion, dias_credito)
     VALUES (?, 'BORRADOR', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
  ).bind(
    tipo,
    await modoActual(db),
    origDoc.cliente_id ?? null,
    origDoc.nota ?? null,
    presupuestoId,
    calc.subtotal_usd,
    calc.iva_usd,
    aplicaIgtf,
    calc.igtf_alicuota_cent,
    calc.igtf_base_usd ?? 0,
    calc.igtf_usd,
    calc.total_usd,
    calc.costo_total_usd,
    c.get("usuario").id,
    tipo === "FACTURA" ? (origDoc.condicion ?? "CONTADO") : "CONTADO",
    tipo === "FACTURA" ? (origDoc.dias_credito ?? null) : null
  ).first<{ id: number }>();
  if (lineasSanitizadas.length) {
    await db.batch(insertarLineas(c, nuevo!.id, lineasSanitizadas, calc.renglones));
  }
  return nuevo!.id;
}

documentos.post("/:id/fiscal", async (c) => {
  const id = idParam(c), b = await leerJson(c), db = c.env.DB, u = c.get("usuario"), envObj = c.env as unknown as Record<string, unknown>;
  const d = await db
    .prepare(
      `SELECT id, tipo, es_nota_credito, COALESCE(es_nota_debito, 0) AS es_nota_debito, modo, estado, medio,
              control_fiscal, control_fiscal_registrado_en, entregado_en, emitido_en, creado_en,
              numero, control_interno, fecha_emision, cliente_rif, cliente_nombre, cliente_email, cliente_direccion, cliente_whatsapp,
              nota, motivo_nc, parametros_json,
              subtotal_bs, iva_bs, COALESCE(igtf_base_bs, 0) AS igtf_base_bs, COALESCE(igtf_bs, 0) AS igtf_bs, total_bs,
              subtotal_usd, iva_usd, COALESCE(igtf_base_usd, 0) AS igtf_base_usd, COALESCE(igtf_usd, 0) AS igtf_usd, total_usd, tasa_e8, factura_afectada_id
       FROM documentos WHERE id = ?`
    )
    .bind(id)
    .first<Fila>();
  if (!d) return falla(c, 404, "Documento no encontrado.");
  if (d.tipo !== "FACTURA" || d.estado !== "EMITIDO") return falla(c, 409, "El número de control se registra en una factura o nota de crédito emitida y vigente.");
  if (!d.medio) return falla(c, 409, "Este documento se emitió antes de definir el medio de facturación.");

  const numeroManual = texto(b.numero, 30).toUpperCase();
  const corregir = b.corregir === true || b.corregir === 1 || b.corregir === "1";

  // Corrección de N.º de control dentro de ventana de 24h (solo APP_SENIAT, ADMIN/SUPER_ADMIN y sin entrega al cliente)
  if (d.control_fiscal) {
    if (!corregir) {
      return falla(c, 409, "Este documento ya tiene su número de control definitivo asignado; no se puede cambiar.");
    }
    const esAdminCtrl = esSuperAdmin(u.rol, u.email, envObj) || u.rol === "ADMIN" || u.rol === "SUPER_ADMIN";
    if (!esAdminCtrl) {
      return falla(c, 403, "Solo un Administrador puede corregir el número de control dentro de las primeras 24 horas.");
    }
    const docNumPad = String(d.numero ?? 0).padStart(8, "0");
    const [pagoVigRow, correoAudRow, fmtRow, existentesRes] = await Promise.all([
      db.prepare(`SELECT COUNT(*) AS n FROM pagos WHERE documento_id = ? AND estado = 'VIGENTE'`).bind(id).first<{ n: number }>().catch(() => ({ n: 0 })),
      db
        .prepare(
          `SELECT 1 AS x FROM auditoria
           WHERE accion = 'DOC_CORREO' AND creado_en >= COALESCE(?, ?) AND detalle LIKE ?
           LIMIT 1`
        )
        .bind(d.emitido_en ?? d.creado_en, d.creado_en, `%${docNumPad}%`)
        .first<{ x: number }>()
        .catch(() => null),
      db
        .prepare(`SELECT valor FROM parametros_fiscales WHERE clave = 'control_fiscal_formatos' ORDER BY vigente_desde DESC LIMIT 1`)
        .first<{ valor?: string }>()
        .catch(() => null),
      db
        .prepare(
          `SELECT id, numero, control_fiscal FROM documentos
           WHERE modo = ? AND tipo = 'FACTURA' AND id <> ? AND control_fiscal IS NOT NULL AND TRIM(control_fiscal) <> ''
           ORDER BY id DESC LIMIT 200`
        )
        .bind(d.modo, id)
        .all<{ id: number; numero: number | null; control_fiscal: string | null }>()
        .catch(() => ({ results: [] as { id: number; numero: number | null; control_fiscal: string | null }[] })),
    ]);
    const evalWin = evaluarVentanaCorreccionControlFiscal({
      medio: d.medio,
      estado: d.estado,
      control_fiscal: d.control_fiscal,
      control_fiscal_registrado_en: d.control_fiscal_registrado_en,
      entregado_en: d.entregado_en,
      tiene_pago_vigente: (Number(pagoVigRow?.n ?? 0) || 0) > 0,
      tiene_envio_correo: Boolean(correoAudRow),
      rol: u.rol,
      es_super: esAdminCtrl,
    });
    if (!evalWin.puede_corregir) {
      return c.json(
        {
          ok: false,
          error: evalWin.motivo_bloqueo || "No es posible corregir el número de control.",
          codigo: evalWin.entregado ? "CONTROL_FISCAL_ENTREGADO" : "CONTROL_FISCAL_VENTANA_CERRADA",
        },
        409
      );
    }
    const motivoCorr = texto(b.motivo, 300);
    if (motivoCorr.length < 5) {
      return falla(c, 400, "Escribe el motivo de la corrección del número de control (mínimo 5 letras).");
    }
    const valFmt = validarFormatoControlFiscal(numeroManual, fmtRow?.valor ?? CONTROL_FISCAL_FORMATOS_DEFECTO);
    if (!valFmt.ok) return falla(c, 400, valFmt.error);
    if (numeroManual === String(d.control_fiscal).trim().toUpperCase()) {
      return falla(c, 400, "El nuevo número de control debe ser distinto al actual.");
    }
    const existentes = existentesRes.results;
    if (existentes.some((e) => String(e.control_fiscal || "").trim().toUpperCase() === numeroManual)) {
      return falla(c, 409, "Ese número de control ya está registrado en otro documento.");
    }
    const advertencias = evaluarSaltoSecuenciaControlFiscal(numeroManual, existentes, id);
    const controlAnterior = String(d.control_fiscal);
    try {
      const r = await db.batch([
        db
          .prepare(`UPDATE documentos SET control_fiscal = ? WHERE id = ? AND estado = 'EMITIDO' AND control_fiscal = ?`)
          .bind(numeroManual, id, controlAnterior),
        db
          .prepare(
            `INSERT INTO control_fiscal_historial (documento_id, control_anterior, control_nuevo, motivo, corregido_por, corregido_en)
             VALUES (?, ?, ?, ?, ?, datetime('now'))`
          )
          .bind(id, controlAnterior, numeroManual, motivoCorr, u.id),
      ]);
      if (!r[0]?.meta?.changes) {
        return falla(c, 409, "No se pudo actualizar el número de control porque el documento cambió o venció la ventana de 24 horas.");
      }
    } catch (e) {
      const msg = String(e);
      if (/UNIQUE/i.test(msg)) return falla(c, 409, "Ese número de control ya está registrado en otro documento.");
      if (/Documento emitido|inmutable/i.test(msg)) {
        return falla(c, 409, "La ventana de 24 horas venció o el documento ya fue entregado; las correcciones posteriores requieren Nota de Crédito.");
      }
      throw e;
    }
    await auditar(c, u.id, "CONTROL_FISCAL_CORREGIDO", `${id} ${controlAnterior} -> ${numeroManual} (${motivoCorr})`);
    return c.json({ ok: true, control_fiscal: numeroManual, corregido: true, control_anterior: controlAnterior, advertencias });
  }

  const esImprentaReal = d.medio === "IMPRENTA_DIGITAL" && d.modo === "REAL";

  // Candado legal estricto SNAT/2024/000102: en Imprenta Digital + REAL JAMÁS se admite ingreso o edición manual del N.º de Control.
  // En APP_SENIAT y en modo PRACTICA el ingreso manual sigue funcionando exactamente igual.
  if (esImprentaReal && numeroManual && b.reintentar_imprenta !== true) {
    const codProv = await codigoProvidenciaVigente(db, d.fecha_emision);
    return falla(
      c,
      403,
      `Por normativa ${codProv}, en modalidad Imprenta Digital el N.º de Control solo puede ser asignado automáticamente por la API de tu Imprenta Digital (no se admite carga manual). Usa «Reintentar con Imprenta» o «Conciliar».`
    );
  }

  if (d.medio === "IMPRENTA_DIGITAL" && (b.reintentar_imprenta === true || !numeroManual)) {
    if (!puedeInvocarImprentaDigital(d.medio, d.modo)) {
      return falla(c, 409, "La Imprenta Digital en vivo solo se invoca en documentos fiscales reales (modo REAL). En modo práctica registra un número de control de prueba.");
    }
    const valAmbRetry = await validarAmbienteImprentaParaEmisionReal(
      db,
      envObj,
      d.medio,
      d.modo,
      u,
      b
    );
    if (!valAmbRetry.ok) {
      return c.json({ ok: false, error: valAmbRetry.error, codigo: valAmbRetry.codigo, puede_forzar: valAmbRetry.puede_forzar }, valAmbRetry.status);
    }
    const valRifRetry = await validarRifParaCgSiAplica(db, envObj, d.medio, d.modo, d.cliente_rif);
    if (!valRifRetry.ok) return falla(c, 400, valRifRetry.error);
    let facAfectadaNum: number | null = null;
    let facAfectadaFecha: string | null = null;
    let facAfectadaMontoBs: number | null = null;
    let esNcTotalRetry = false;
    if (d.factura_afectada_id) {
      const fa = await db
        .prepare(`SELECT numero, fecha_emision, total_usd, total_bs FROM documentos WHERE id = ?`)
        .bind(d.factura_afectada_id)
        .first<{ numero: number; fecha_emision: string | null; total_usd: number; total_bs: number }>()
        .catch(() => null);
      facAfectadaNum = fa?.numero ?? null;
      facAfectadaFecha = fa?.fecha_emision ?? null;
      facAfectadaMontoBs = fa ? Number(fa.total_bs ?? 0) : null;
      if (d.es_nota_credito && fa && Number(d.total_usd) === Number(fa.total_usd)) esNcTotalRetry = true;
    }
    const guiaFiscal = !d.es_nota_credito && !d.es_nota_debito ? extraerGuiaParametros(d.parametros_json) : null;
    const resImp = await solicitarControlImprentaDigital(db, envObj, {
      documento_id: id,
      tipo_documento: d.es_nota_credito ? "NOTA_CREDITO" : d.es_nota_debito ? "NOTA_DEBITO" : "FACTURA",
      modo: String(d.modo ?? "REAL"),
      numero: Number(d.numero ?? 1),
      control_interno: Number(d.control_interno ?? d.numero ?? 1),
      fecha_emision: String(d.fecha_emision ?? fechaCaracas()),
      cliente_rif: String(d.cliente_rif ?? ""),
      cliente_nombre: String(d.cliente_nombre ?? ""),
      cliente_email: d.cliente_email ?? null,
      cliente_direccion: d.cliente_direccion ?? null,
      cliente_telefono: d.cliente_whatsapp ?? null,
      nota: d.nota ?? null,
      motivo_nc: d.motivo_nc ?? null,
      es_nc_total: esNcTotalRetry,
      subtotal_bs: Number(d.subtotal_bs ?? 0),
      iva_bs: Number(d.iva_bs ?? 0),
      igtf_base_bs: Number(d.igtf_base_bs ?? 0),
      igtf_bs: Number(d.igtf_bs ?? 0),
      total_bs: Number(d.total_bs ?? 0),
      subtotal_usd: Number(d.subtotal_usd ?? 0),
      iva_usd: Number(d.iva_usd ?? 0),
      igtf_base_usd: Number(d.igtf_base_usd ?? 0),
      igtf_usd: Number(d.igtf_usd ?? 0),
      total_usd: Number(d.total_usd ?? 0),
      tasa_e8: Number(d.tasa_e8 ?? 0),
      factura_afectada_numero: facAfectadaNum,
      factura_afectada_fecha: facAfectadaFecha,
      factura_afectada_monto_bs: facAfectadaMontoBs,
      vendedor_nombre: u.nombre ?? null,
      guia_relacionada_numero: guiaFiscal?.guia_despacho_numero ?? null,
      guia_relacionada_serie: guiaFiscal?.guia_despacho_serie ?? null,
    });
    if (!resImp.ok || !resImp.control_fiscal) {
      return falla(c, 502, `No se pudo obtener el número de control de la Imprenta Digital (${resImp.error || "sin respuesta"}). Revisa la conexión o reintenta.`);
    }
    if (valAmbRetry.forzado_pruebas) {
      await auditar(c, u.id, "IMPRENTA_PRUEBAS_FORZADA", `${id} REINTENTO_IMPRENTA con ambiente PRUEBAS`).catch((e) => console.error("[auditar]", e));
    }
    if (valAmbRetry.forzado_sin_configurar) {
      await auditar(c, u.id, "IMPRENTA_SIN_CONFIGURAR_FORZADA", `${id} REINTENTO_IMPRENTA sin imprenta digital configurada`).catch((e) => console.error("[auditar]", e));
    }
    await auditar(c, u.id, "FISCAL_IMPRENTA_REINTENTO", `${id} IMPRENTA_DIGITAL ${resImp.control_fiscal}`);
    return c.json({
      ok: true,
      control_fiscal: resImp.control_fiscal,
      ...(resImp.pdf_url ? { pdf_url: resImp.pdf_url } : {}),
      ...(resImp.fecha_asignacion ? { fecha_asignacion: resImp.fecha_asignacion } : {}),
      ...(resImp.hora_asignacion ? { hora_asignacion: resImp.hora_asignacion } : {}),
      ...(resImp.imprenta_razon_social ? { imprenta_razon_social: resImp.imprenta_razon_social } : {}),
      ...(resImp.imprenta_autorizacion ? { imprenta_autorizacion: resImp.imprenta_autorizacion } : {}),
      idempotency_key: resImp.idempotency_key,
    });
  }

  const [fmtRow, existentesRes] = await Promise.all([
    db
      .prepare(`SELECT valor FROM parametros_fiscales WHERE clave = 'control_fiscal_formatos' ORDER BY vigente_desde DESC LIMIT 1`)
      .first<{ valor?: string }>()
      .catch(() => null),
    db
      .prepare(
        `SELECT id, numero, control_fiscal FROM documentos
         WHERE modo = ? AND tipo = 'FACTURA' AND id <> ? AND control_fiscal IS NOT NULL AND TRIM(control_fiscal) <> ''
         ORDER BY id DESC LIMIT 200`
      )
      .bind(d.modo, id)
      .all<{ id: number; numero: number | null; control_fiscal: string | null }>()
      .catch(() => ({ results: [] as { id: number; numero: number | null; control_fiscal: string | null }[] })),
  ]);
  const valFmt = validarFormatoControlFiscal(numeroManual, fmtRow?.valor ?? CONTROL_FISCAL_FORMATOS_DEFECTO);
  if (!valFmt.ok) return falla(c, 400, valFmt.error);
  const existentes = existentesRes.results;
  if (existentes.some((e) => String(e.control_fiscal || "").trim().toUpperCase() === numeroManual)) {
    return falla(c, 409, "Ese número de control ya está registrado en otro documento.");
  }
  const advertencias = evaluarSaltoSecuenciaControlFiscal(numeroManual, existentes, id);
  try {
    const r = await db
      .prepare(
        `UPDATE documentos
         SET control_fiscal = ?, control_fiscal_registrado_en = COALESCE(control_fiscal_registrado_en, datetime('now'))
         WHERE id = ? AND control_fiscal IS NULL AND estado = 'EMITIDO'`
      )
      .bind(numeroManual, id)
      .run();
    if (!r.meta.changes) return falla(c, 409, "Este documento ya tiene su número de control asignado; no se puede cambiar.");
    await db.prepare(`DELETE FROM integraciones WHERE clave = ?`).bind(`imprenta_pendiente_${id}`).run().catch(() => {});
  } catch (e) {
    if (String(e).includes("UNIQUE")) return falla(c, 409, "Ese número de control ya está registrado en otro documento.");
    throw e;
  }
  await auditar(c, u.id, "FISCAL_REGISTRAR", `${id} ${d.medio} ${numeroManual}`);
  return c.json({ ok: true, control_fiscal: numeroManual, advertencias });
});

documentos.post("/:id/convertir", async (c) => {
  const id = idParam(c);
  const o = await c.env.DB.prepare(`SELECT tipo, estado FROM documentos WHERE id = ?`).bind(id).first<Fila>();
  if (!o) return falla(c, 404, "Documento no encontrado.");
  if (o.tipo !== "PRESUPUESTO" || o.estado !== "EMITIDO") return falla(c, 409, "Solo un presupuesto emitido (y no facturado) se convierte en factura.");
  const previo = await c.env.DB.prepare(`SELECT id FROM documentos WHERE presupuesto_id = ? AND estado = 'BORRADOR'`).bind(id).first<{ id: number }>();
  if (previo) return c.json({ ok: true, id: previo.id });
  const nuevo = await clonar(c, id, "FACTURA", id);
  await auditar(c, c.get("usuario").id, "DOC_CONVERTIR", `${id} -> ${nuevo}`);
  return c.json({ ok: true, id: nuevo });
});

documentos.post("/:id/copiar", async (c) => {
  const id = idParam(c);
  const o = await c.env.DB.prepare(`SELECT tipo, es_nota_credito, COALESCE(es_nota_debito, 0) AS es_nota_debito, estado FROM documentos WHERE id = ?`).bind(id).first<Fila>();
  if (!o) return falla(c, 404, "Documento no encontrado.");
  if (o.es_nota_credito || o.es_nota_debito) return falla(c, 409, "Una nota de crédito o débito no se copia como borrador.");
  if (o.estado === "BORRADOR") return falla(c, 409, "Un borrador ya se puede editar.");
  const nuevo = await clonar(c, id, o.tipo, null);
  await auditar(c, c.get("usuario").id, "DOC_COPIAR", `${id} -> ${nuevo}`);
  return c.json({ ok: true, id: nuevo });
});

function bytesABase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    const sub = bytes.subarray(i, i + chunk);
    for (let j = 0; j < sub.length; j++) bin += String.fromCharCode(sub[j]);
  }
  return btoa(bin);
}

function esPdfValido(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d    // -
  );
}

function nombrePdfOficialDoc(doc: { es_nota_credito?: unknown; es_nota_debito?: unknown; numero?: unknown; estado?: unknown }): string {
  const num = String(doc.numero ?? 1).padStart(8, "0");
  const pref = doc.es_nota_credito ? "Nota-Credito" : doc.es_nota_debito ? "Nota-Debito" : "Factura";
  const sufAnul = doc.estado === "ANULADO" ? "-ANULADA" : "";
  return `${pref}-${num}${sufAnul}-Oficial.pdf`;
}

async function obtenerPdfOficialImprenta(
  db: D1Database,
  envObj: Record<string, unknown>,
  doc: Fila,
  impEnv: { proveedor_tipo: string | null; numero_serie: string | null; pdf_url: string | null } | null
): Promise<{ ok: true; bytes: Uint8Array; filename: string } | { ok: false; status: number; error: string }> {
  const cfg = await leerConfigImprentaCompleta(db, envObj);
  const esTfhka = impEnv?.proveedor_tipo === PROVEEDOR_TFHKA || (!impEnv?.proveedor_tipo && cfg.proveedor_tipo === PROVEEDOR_TFHKA);

  if (esTfhka) {
    const tipoDoc = doc.es_nota_credito ? "NOTA_CREDITO" : doc.es_nota_debito ? "NOTA_DEBITO" : "FACTURA";
    const pdfRes = await descargarPdfTfhka(db, envObj, cfg, {
      tipo_documento: tipoDoc,
      numero_documento: Number(doc.numero ?? 1),
      serie: impEnv?.numero_serie !== null && impEnv?.numero_serie !== undefined ? impEnv.numero_serie : cfg.serie,
    });
    if (!pdfRes.ok) {
      return { ok: false, status: 502, error: pdfRes.error };
    }
    return { ok: true, bytes: pdfRes.bytes, filename: pdfRes.filename || nombrePdfOficialDoc(doc) };
  }

  const pdfSeguro = validarUrlPdfSegura(impEnv?.pdf_url);
  if (!pdfSeguro) {
    return { ok: false, status: 404, error: "Este documento no cuenta con un enlace PDF oficial remoto en la Imprenta Digital." };
  }

  let urlActual = pdfSeguro;
  let res: Response | null = null;
  for (let salto = 0; salto <= 3; salto++) {
    try {
      res = await fetch(urlActual, {
        method: "GET",
        headers: { Accept: "application/pdf,*/*" },
        redirect: "manual",
        signal: AbortSignal.timeout(12_000),
      });
    } catch (e) {
      return { ok: false, status: 502, error: `No se pudo conectar con la Imprenta Digital para descargar el PDF oficial (${String((e as Error)?.message || e).slice(0, 120)}).` };
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc || salto === 3) {
        return { ok: false, status: 502, error: "La Imprenta Digital devolvió demasiadas redirecciones o una redirección inválida al descargar el PDF oficial." };
      }
      let siguiente: string | null = null;
      try {
        siguiente = validarUrlPdfSegura(new URL(loc, urlActual).toString());
      } catch {
        siguiente = null;
      }
      if (!siguiente) {
        return { ok: false, status: 502, error: "La redirección del PDF de la Imprenta Digital apunta a una URL no permitida." };
      }
      urlActual = siguiente;
      continue;
    }
    break;
  }

  if (!res) {
    return { ok: false, status: 502, error: "No se obtuvo respuesta válida de la Imprenta Digital al descargar el PDF oficial." };
  }
  if (res.url && !validarUrlPdfSegura(res.url)) {
    return { ok: false, status: 502, error: "La redirección del PDF de la Imprenta Digital apunta a una URL no permitida." };
  }
  if (!res.ok) {
    return { ok: false, status: 502, error: `La Imprenta Digital respondió HTTP ${res.status} al descargar el PDF oficial.` };
  }
  const ct = String(res.headers.get("content-type") || "").toLowerCase();
  const MAX_PDF_OFICIAL_BYTES = 8_000_000;
  const lecturaPdf = await leerBytesLimitados(res, MAX_PDF_OFICIAL_BYTES);
  if (!lecturaPdf.ok) {
    return {
      ok: false,
      status: 502,
      error:
        lecturaPdf.motivo === "TAMANO"
          ? "El archivo devuelto por la Imprenta Digital supera el tamaño máximo permitido (8 MB)."
          : "No se pudo leer el archivo PDF devuelto por la Imprenta Digital.",
    };
  }
  const bytes = lecturaPdf.bytes;
  if (bytes.length < 32) {
    return { ok: false, status: 502, error: "El archivo devuelto por la Imprenta Digital tiene un tamaño inválido." };
  }
  if (!esPdfValido(bytes) && !ct.includes("pdf")) {
    return { ok: false, status: 502, error: "La Imprenta Digital no devolvió un archivo PDF válido." };
  }
  return { ok: true, bytes, filename: nombrePdfOficialDoc(doc) };
}

// Enviar factura, nota de crédito, nota de débito o presupuesto por correo electrónico al cliente (con detalle HTML y PDF adjunto)
documentos.post("/:id/enviar-correo", async (c) => {
  const id = idParam(c), db = c.env.DB, b = await leerJson(c, 1_500_000), u = c.get("usuario"), envObj = c.env as unknown as Record<string, unknown>;
  if (b.__demasiadoGrande) return falla(c, 413, "El adjunto PDF excede el tamaño máximo permitido (1,5 MB).");
  const cargado = await cargar(c, id);
  if (!cargado) return falla(c, 404, "Documento no encontrado.");
  const { doc, lineas } = cargado;
  if (doc.estado === "BORRADOR") return falla(c, 409, "Emite el documento antes de enviarlo por correo.");
  // Candado legal SNAT/2024/000102: en Imprenta Digital + REAL no se entrega documento fiscal al cliente hasta tener control_fiscal oficial.
  // APP_SENIAT, PRESUPUESTO y PRACTICA siguen intactos.
  if (doc.tipo === "FACTURA" && doc.medio === "IMPRENTA_DIGITAL" && doc.modo === "REAL" && !doc.control_fiscal) {
    const codProv = await codigoProvidenciaVigente(db, doc.fecha_emision);
    return falla(
      c,
      409,
      `No puedes enviar este documento fiscal al cliente todavía: en modalidad Imprenta Digital (${codProv}) requiere primero el N.º de Control oficial asignado por tu Imprenta Digital.`
    );
  }
  const destino = texto(b.email || doc.cliente_email, 120).toLowerCase();
  if (!EMAIL.test(destino)) return falla(c, 400, "Escribe un correo electrónico válido del cliente.");
  if (doc.cliente_id && destino !== doc.cliente_email) {
    await db.prepare(`UPDATE clientes SET email = ? WHERE id = ? AND (email IS NULL OR email = '')`).bind(destino, doc.cliente_id).run().catch(() => {});
    if (doc.modo === "PRACTICA") {
      await db.prepare(`UPDATE documentos SET cliente_email = ? WHERE id = ?`).bind(destino, id).run().catch(() => {});
    }
  }
  const perfil = await db.prepare(`SELECT nombre_razon_social, rif, telefono, email FROM perfil_emisor WHERE id = 1`).first<Fila>();
  const nombreNegocio = perfil?.nombre_razon_social || "FacturaYa Venezuela";
  const rifNegocio = aRifSeniat(perfil?.rif || "");
  const esNc = !!doc.es_nota_credito;
  const esNd = !!doc.es_nota_debito;
  const tituloDoc = esNc ? "Nota de Crédito" : esNd ? "Nota de Débito" : doc.tipo === "FACTURA" ? "Factura" : "Presupuesto";
  const nroDoc = esNc
    ? `NC-${String(doc.numero ?? 1).padStart(8, "0")}`
    : esNd
      ? `ND-${String(doc.numero ?? 1).padStart(8, "0")}`
      : doc.tipo === "FACTURA"
        ? String(doc.numero ?? 1).padStart(8, "0")
        : `P-${String(doc.numero ?? 1).padStart(6, "0")}`;
  const nroControl = doc.tipo === "FACTURA" ? (doc.control_fiscal || `00-${String(doc.control_interno ?? doc.numero ?? 1).padStart(8, "0")}`) : null;
  const fmtBs = (cent: number) => `Bs. ${(Number(cent || 0) / 100).toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const fmtUsd = (cent: number) => `$ ${(Number(cent || 0) / 100).toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const escHtml = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] || ch);

  const filasHtml = lineas.map((l) => `<tr>
    <td style="padding:8px;border-bottom:1px solid #e5e7eb">${escHtml(l.descripcion)}</td>
    <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:right">${escHtml(cantidadTexto(l.cantidad_milli))}</td>
    <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:right">${fmtBs(l.monto_bs)}<br><small style="color:#6b7280">${fmtUsd(l.monto_usd)}</small></td>
  </tr>`).join("");

  const esImprentaSellada = doc.tipo === "FACTURA" && doc.medio === "IMPRENTA_DIGITAL" && doc.modo === "REAL" && Boolean(doc.control_fiscal);
  const impLegal = esImprentaSellada
    ? await db
        .prepare(
          `SELECT proveedor_tipo, numero_serie, pdf_url, fecha_asignacion, hora_asignacion, imprenta_razon_social, imprenta_autorizacion
           FROM imprenta_envios WHERE documento_id = ?`
        )
        .bind(id)
        .first<Fila>()
        .catch(() => null)
    : null;

  // v5.4.0: En modalidad Imprenta Digital REAL, el adjunto enviado al cliente es EXCLUSIVAMENTE el PDF Fiscal Oficial
  // de la Imprenta Digital (CG La Imprenta Digital o The Factory HKA) con código QR y pie de imprenta.
  let pdfBase64: string | null = null;
  let nombrePdf = texto(b.nombre_archivo, 80) || `${tituloDoc.replace(/\s+/g, "-")}-${nroDoc}.pdf`;
  let pdfOrigen: "IMPRENTA_OFICIAL" | "FACTURAYA" = "FACTURAYA";

  if (esImprentaSellada) {
    const pdfOficial = await obtenerPdfOficialImprenta(db, envObj, doc, {
      proveedor_tipo: impLegal?.proveedor_tipo ?? null,
      numero_serie: impLegal?.numero_serie ?? null,
      pdf_url: impLegal?.pdf_url ?? null,
    });
    if (!pdfOficial.ok) {
      return falla(
        c,
        pdfOficial.status === 404 ? 409 : 502,
        `No se pudo obtener el PDF Fiscal Oficial desde la Imprenta Digital (${pdfOficial.error}). Reintenta en unos segundos para enviar el comprobante legal con código QR al cliente.`
      );
    }
    pdfBase64 = bytesABase64(pdfOficial.bytes);
    nombrePdf = pdfOficial.filename;
    pdfOrigen = "IMPRENTA_OFICIAL";
  } else {
    pdfBase64 = typeof b.pdf_base64 === "string" && b.pdf_base64.length > 50 && b.pdf_base64.length < 4_000_000 ? b.pdf_base64 : null;
  }

  const codProvSello = impLegal ? await codigoProvidenciaVigente(db, doc.fecha_emision) : "";
  const pieLegalHtml = impLegal
    ? `<div style="margin-top:16px;padding:10px 12px;border-top:1px dashed #cbd5e1;font-size:12px;color:#475569;line-height:1.5">
         <b>Sello Digital Autorizado (${escHtml(codProvSello)}):</b> ${escHtml(impLegal.imprenta_razon_social || "Imprenta Digital Autorizada")}<br>
         N.º de Control Fiscal: <b>${escHtml(doc.control_fiscal)}</b>${impLegal.fecha_asignacion ? ` · Asignado: ${escHtml(impLegal.fecha_asignacion)} ${escHtml(impLegal.hora_asignacion || "")}` : ""}<br>
         ${impLegal.imprenta_autorizacion ? `${escHtml(impLegal.imprenta_autorizacion)}<br>` : ""}
         Se adjunta el <b>PDF Fiscal Oficial</b> con código QR verificable emitido por la Imprenta Digital Autorizada.
       </div>`
    : "";

  const html = `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #dde3ec;border-radius:16px;color:#1f2933">
    <div style="border-bottom:2px solid #1A73E8;padding-bottom:12px;margin-bottom:16px">
      <h2 style="margin:0;color:#1A73E8">${escHtml(nombreNegocio)}</h2>
      <p style="margin:4px 0 0;font-size:13px;color:#5f6b7a">RIF: ${escHtml(rifNegocio)}${perfil?.telefono ? ` · Tel: ${escHtml(perfil.telefono)}` : ""}</p>
    </div>
    <h3 style="margin:0 0 8px">${tituloDoc} N.º ${escHtml(nroDoc)}${doc.estado === "ANULADO" ? " [ANULADA]" : ""}${nroControl ? ` <span style="font-weight:normal;color:#5f6b7a">(Control: ${escHtml(nroControl)})</span>` : ""}</h3>
    <p style="margin:0 0 16px;font-size:14px;color:#4b5563">
      <b>Cliente:</b> ${escHtml(doc.cliente_nombre)} (${escHtml(doc.cliente_rif)})<br>
      <b>Fecha de emisión:</b> ${escHtml(doc.fecha_emision)} · <b>Tasa BCV:</b> Bs. ${(Number(doc.tasa_e8 || 0) / 1e8).toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
    </p>
    <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:16px">
      <thead><tr style="background:#f8fafd;text-align:left">
        <th style="padding:8px;border-bottom:2px solid #dde3ec">Descripción</th>
        <th style="padding:8px;border-bottom:2px solid #dde3ec;text-align:right">Cant.</th>
        <th style="padding:8px;border-bottom:2px solid #dde3ec;text-align:right">Monto</th>
      </tr></thead>
      <tbody>${filasHtml}</tbody>
    </table>
    <div style="background:#f8fafd;padding:14px;border-radius:12px;font-size:14px">
      <div style="display:flex;justify-content:space-between;margin-bottom:4px"><span>Subtotal:</span><b>${fmtBs(doc.subtotal_bs)} (${fmtUsd(doc.subtotal_usd)})</b></div>
      <div style="display:flex;justify-content:space-between;margin-bottom:4px"><span>IVA:</span><b>${fmtBs(doc.iva_bs)} (${fmtUsd(doc.iva_usd)})</b></div>
      ${doc.aplica_igtf && doc.igtf_usd > 0 && Number(doc.igtf_base_usd || 0) > 0 && Number(doc.igtf_base_usd) < (Number(doc.subtotal_usd || 0) + Number(doc.iva_usd || 0))
        ? `<div style="display:flex;justify-content:space-between;margin-bottom:4px"><span>Base IGTF (divisas):</span><b>${fmtBs(doc.igtf_base_bs)} (${fmtUsd(doc.igtf_base_usd)})</b></div>` : ""}
      ${doc.aplica_igtf && doc.igtf_usd > 0 ? `<div style="display:flex;justify-content:space-between;margin-bottom:4px"><span>IGTF (3%):</span><b>${fmtBs(doc.igtf_bs)} (${fmtUsd(doc.igtf_usd)})</b></div>` : ""}
      <div style="display:flex;justify-content:space-between;margin-top:8px;padding-top:8px;border-top:2px solid #dde3ec;font-size:16px"><span><b>TOTAL:</b></span><b>${fmtBs(doc.total_bs)} (${fmtUsd(doc.total_usd)})</b></div>
    </div>
    ${doc.nota ? `<p style="margin:14px 0 0;font-size:13px;color:#5f6b7a"><b>Nota:</b> ${escHtml(doc.nota)}</p>` : ""}
    ${pieLegalHtml}
  </div>`;

  const textoPlano = `${nombreNegocio} (RIF ${rifNegocio})\n${tituloDoc} N.º ${nroDoc}${doc.estado === "ANULADO" ? " [ANULADA]" : ""}${nroControl ? ` | Control: ${nroControl}` : ""}\nCliente: ${doc.cliente_nombre} (${doc.cliente_rif})\nTotal: ${fmtBs(doc.total_bs)} (${fmtUsd(doc.total_usd)})`;

  const res = await enviarCorreo(db, envObj, {
    para: destino,
    alcance: "INQUILINO",
    tipo: "DOCUMENTO",
    responderA: perfil?.email ? String(perfil.email).trim() : undefined,
    asunto: `${tituloDoc} ${nroDoc}${doc.estado === "ANULADO" ? " [ANULADA]" : ""} · ${nombreNegocio}`,
    html,
    texto: textoPlano,
    adjuntos: pdfBase64 ? [{ filename: nombrePdf, content: pdfBase64 }] : undefined,
  });
  if (!res.ok) return falla(c, 400, res.error);
  await db.prepare(`UPDATE documentos SET entregado_en = COALESCE(entregado_en, datetime('now')) WHERE id = ?`).bind(id).run().catch(() => {});
  await auditar(c, u.id, "DOC_CORREO", `${tituloDoc} ${nroDoc} [${pdfOrigen}] -> ${res.demo_redirigido_a || destino}`);
  return c.json({
    ok: true,
    email: res.demo_redirigido_a || destino,
    pdf_origen: pdfOrigen,
    nombre_archivo: nombrePdf,
    ...(res.demo_redirigido_a ? { demo_redirigido_a: res.demo_redirigido_a, demo_restantes: res.demo_restantes } : {}),
  });
});

// Descargar la representación gráfica PDF oficial directamente desde la Imprenta Digital (TFHKA DescargaArchivo o proxy seguro CG)
documentos.get("/:id/imprenta-pdf", async (c) => {
  const id = idParam(c), db = c.env.DB, envObj = c.env as unknown as Record<string, unknown>;
  const doc = await db
    .prepare(
      `SELECT id, tipo, es_nota_credito, COALESCE(es_nota_debito, 0) AS es_nota_debito, modo, estado, medio, numero, control_fiscal
       FROM documentos WHERE id = ?`
    )
    .bind(id)
    .first<Fila>();
  if (!doc) return falla(c, 404, "Documento no encontrado.");
  if (doc.tipo !== "FACTURA" || doc.modo !== "REAL" || doc.medio !== "IMPRENTA_DIGITAL" || !doc.control_fiscal) {
    return falla(c, 409, "El PDF oficial de Imprenta Digital solo está disponible para documentos fiscales reales sellados con N.º de Control.");
  }

  const impEnv = await db
    .prepare(`SELECT proveedor_tipo, numero_serie, pdf_url FROM imprenta_envios WHERE documento_id = ?`)
    .bind(id)
    .first<{ proveedor_tipo: string | null; numero_serie: string | null; pdf_url: string | null }>()
    .catch(() => null);

  const pdfRes = await obtenerPdfOficialImprenta(db, envObj, doc, impEnv);
  if (!pdfRes.ok) {
    return falla(c, pdfRes.status as 404 | 502, pdfRes.error);
  }
  const disposicion = c.req.query("descarga") === "1" ? "attachment" : "inline";
  return new Response(new Uint8Array(pdfRes.bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${disposicion}; filename="${pdfRes.filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

export default documentos;
