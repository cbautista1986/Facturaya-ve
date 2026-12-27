// Sub-rutas de Notas de Crédito (devolver) y Notas de Débito extraídas de src/rutas/documentos.ts (v7.1.0).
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


export type LineaDocNota = {
  catalogo_id: number | null;
  tipo: "SERVICIO" | "PRODUCTO";
  descripcion: string;
  cantidad_milli: number;
  precio_usd: number;
  costo_usd: number | null;
  alicuota_cent: number;
  tipo_exencion: TipoExencion;
};
export type FilaDocNota = Record<string, any>;

export interface DocumentosNotasDeps {
  validarAmbienteImprentaParaEmisionReal: (...args: any[]) => Promise<any>;
  prepararEmisorDeduplicado: (db: D1Database, perfil: Record<string, any>) => Promise<any>;
  validarRifParaCgSiAplica: (...args: any[]) => Promise<any>;
  leerBaseIgtfOpcional: (b: Record<string, unknown>) => number | null | "INVALIDA";
  cargar: (c: Ctx, id: number, incluirCostos?: boolean) => Promise<{ doc: FilaDocNota; lineas: FilaDocNota[] } | null>;
  normalizarLineas: (c: Ctx, bruto: unknown, permitidas: number[], max: number) => Promise<LineaDocNota[] | string>;
}

export function registrarRutasDocumentosNotas(documentos: Hono<Env>, deps: DocumentosNotasDeps) {
  type Linea = LineaDocNota;
  type Fila = FilaDocNota;
  const {
    validarAmbienteImprentaParaEmisionReal,
    prepararEmisorDeduplicado,
    validarRifParaCgSiAplica,
    leerBaseIgtfOpcional,
    cargar,
    normalizarLineas,
  } = deps;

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
  const ordenesVistos = new Set<number>();
  const acumuladoPorOrden = new Map<number, number>();
  for (const item of pedidas) {
    const orden = Number(item?.orden) || 0;
    const orig = rengsOrigen.find((r) => r.orden === orden);
    if (!orig) continue;
    const cant = aCantidadMilli(item?.cantidad);
    if (cant === null || cant === 0) continue;
    if (Number.isNaN(cant) || cant < 0) return falla(c, 400, `Renglón «${orig.descripcion}»: la cantidad a devolver no es válida.`);
    if (ordenesVistos.has(orden)) {
      return falla(c, 400, `El renglón «${orig.descripcion}» (orden ${orden}) está repetido en la solicitud. Agrupa la cantidad en una sola fila.`);
    }
    ordenesVistos.add(orden);
    const totalSolicitado = (acumuladoPorOrden.get(orden) ?? 0) + cant;
    const disponible = orig.cantidad_milli - (yaDevuelto.get(orden) ?? 0);
    if (totalSolicitado > disponible) {
      return falla(c, 409, `En «${orig.descripcion}» solo quedan ${cantidadTexto(Math.max(disponible, 0))} disponibles por devolver.`);
    }
    acumuladoPorOrden.set(orden, totalSolicitado);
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
  const usarTasaFactura =
    b.usar_tasa_factura === undefined || b.usar_tasa_factura === null || b.usar_tasa_factura === ""
      ? true
      : b.usar_tasa_factura === true || b.usar_tasa_factura === 1 || b.usar_tasa_factura === "1";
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

}
