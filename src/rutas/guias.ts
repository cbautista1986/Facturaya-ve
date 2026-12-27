// Módulo GUÍAS DE DESPACHO Y ÓRDENES DE ENTREGA (Etapa 2 · v6.0.13): /api/guias
// Soporta Guías de Despacho y Órdenes de Entrega independientes o vinculadas a Facturas,
// con timbrado ante Imprenta Digital (CG + TFHKA) e inmutabilidad fiscal en modo REAL.
import { Hono } from "hono";
import { aCantidadMilli, aCentavos, aRifSeniat, aTasaE8, calcular, usdABs } from "../../public/dinero.js";
import {
  RIF,
  auditar,
  comodin,
  esUnico,
  falla,
  fechaCaracas,
  idParam,
  leerJson,
  modoActual,
  parametrosVigentes,
  requiereSesion,
  texto,
  type Env,
} from "../comun";
import { PROVEEDOR_TFHKA } from "../imprenta-cg";
import { normalizarTipoContribuyente, reglasRegimen } from "../regimen";
import {
  esTipoExencionValido,
  normalizarTipoExencion,
  puedeInvocarImprentaDigital,
  type TipoExencion,
} from "../reglas-fiscales";
import { sha256 } from "../seguridad";
import {
  anularGuiaImprentaDigital,
  emitirGuiaImprentaDigital,
  obtenerPdfOficialPorUrlOImprenta,
} from "./sistema";

const guias = new Hono<Env>();
guias.use("*", requiereSesion);
type Fila = Record<string, any>;

function limpiarTextoOptional(v: unknown, max: number): string | null {
  const s = texto(v, max);
  return s || null;
}

async function intentarTimbrarGuiaImprenta(
  db: D1Database,
  envObj: Record<string, unknown>,
  guiaId: number
): Promise<{ ok: boolean; guia: Fila | null; error?: string }> {
  const g = await db
    .prepare(
      `SELECT g.*, (SELECT fa.numero FROM documentos fa WHERE fa.id = g.documento_id) AS factura_afectada_numero
       FROM guias_despacho g WHERE g.id = ?`
    )
    .bind(guiaId)
    .first<Fila>();
  if (!g) return { ok: false, guia: null, error: "Guía o nota de entrega no encontrada." };

  let veh: Record<string, any> = {};
  let cond: Record<string, any> = {};
  let rengs: Array<Record<string, any>> = [];
  let paramsExtra: Record<string, any> = {};
  try { veh = JSON.parse(String(g.vehiculo_json || "{}")); } catch {}
  try { cond = JSON.parse(String(g.conductor_json || "{}")); } catch {}
  try { rengs = JSON.parse(String(g.renglones_json || "[]")); } catch {}
  try { paramsExtra = JSON.parse(String(g.parametros_json || "{}")); } catch {}

  const tasaE8 = Number(g.tasa_e8 ?? 0) || 0;
  const renglonesImp = rengs.map((r, i) => {
    const precioUsd = Number(r.precio_usd ?? 0) || 0;
    const precioBs =
      Number(r.precio_bs ?? 0) ||
      (tasaE8 > 0 && precioUsd > 0 ? usdABs(precioUsd, tasaE8) : Math.max(100, precioUsd || 100));
    return {
      catalogo_id: r.catalogo_id ?? null,
      codigo: r.codigo ?? null,
      descripcion: String(r.descripcion || `Artículo ${i + 1}`),
      cantidad_milli: Number(r.cantidad_milli ?? 1000) || 1000,
      precio_bs_cent: precioBs,
      alicuota_cent: Number(r.alicuota_cent ?? 0) || 0,
      tipo_exencion: r.tipo_exencion ?? "EXENTA",
    };
  });

  const resImp = await emitirGuiaImprentaDigital(db, envObj, {
    guia_id: Number(g.id),
    tipo: g.tipo_entrega === "ORDEN_ENTREGA" ? "ORDEN_ENTREGA" : "GUIA_DESPACHO",
    numero: Number(g.numero),
    fecha_emision: String(g.fecha_emision),
    cliente_rif: String(g.cliente_rif),
    cliente_nombre: String(g.cliente_nombre),
    cliente_email: g.cliente_email ?? null,
    cliente_direccion: g.cliente_direccion ?? null,
    cliente_telefono: g.cliente_whatsapp ?? null,
    origen: String(g.origen),
    destino: String(g.destino),
    motivo_traslado: g.motivo_traslado ?? null,
    tipo_producto: paramsExtra.tipo_producto ?? null,
    peso_total: paramsExtra.peso_total ?? null,
    factura_afectada_numero: g.factura_afectada_numero ?? null,
    conductor_nombre: cond.nombre ?? null,
    conductor_rif: cond.rif ?? null,
    conductor_licencia: cond.licencia ?? null,
    conductor_contacto: cond.contacto ?? null,
    conductor_correo: cond.correo ?? null,
    vehiculo_tipo: veh.tipo ?? null,
    vehiculo_placa: veh.placa ?? null,
    vehiculo_color: veh.color ?? null,
    vehiculo_numero: veh.numero ?? null,
    transportista: cond.transportista ?? null,
    transportista_rif: cond.transportista_rif ?? null,
    transportista_domicilio: cond.transportista_domicilio ?? null,
    tasa_e8: tasaE8,
    renglones: renglonesImp,
  });

  if (resImp.ok && resImp.control_fiscal) {
    await db
      .prepare(
        `UPDATE guias_despacho
         SET control_fiscal = ?, fiscal_serial = ?, imprenta_proveedor = ?, imprenta_pdf_url = ?,
             imprenta_estado = 'EMITIDA_OK', imprenta_error = NULL
         WHERE id = ? AND estado = 'EMITIDA'`
      )
      .bind(
        resImp.control_fiscal,
        resImp.fiscal_serial,
        resImp.proveedor || resImp.proveedor_tipo,
        resImp.pdf_url,
        guiaId
      )
      .run();
  } else {
    await db
      .prepare(
        `UPDATE guias_despacho
         SET imprenta_proveedor = ?, imprenta_estado = 'PENDIENTE', imprenta_error = ?
         WHERE id = ? AND estado = 'EMITIDA'`
      )
      .bind(
        resImp.proveedor || resImp.proveedor_tipo || null,
        String(resImp.error || "No se pudo obtener respuesta de la Imprenta Digital.").slice(0, 280),
        guiaId
      )
      .run();
  }

  const actualizada = await db.prepare(`SELECT * FROM guias_despacho WHERE id = ?`).bind(guiaId).first<Fila>();
  return { ok: Boolean(resImp.ok && resImp.control_fiscal), guia: actualizada, error: resImp.error };
}

guias.get("/", async (c) => {
  const db = c.env.DB;
  const modo = await modoActual(db);
  const q = texto(c.req.query("q"), 60);
  const like = `%${comodin(q)}%`;
  const tipo = texto(c.req.query("tipo"), 20).toUpperCase();
  const estado = texto(c.req.query("estado"), 16).toUpperCase();
  const soloDisp = c.req.query("solo_disponibles") === "1";

  const conds = [`g.modo = ?`];
  const binds: (string | number)[] = [modo];
  if (q) {
    conds.push(`(g.cliente_nombre LIKE ? ESCAPE '\\' OR g.cliente_rif LIKE ? ESCAPE '\\' OR g.destino LIKE ? ESCAPE '\\' OR CAST(g.numero AS TEXT) LIKE ? ESCAPE '\\')`);
    binds.push(like, like, like, like);
  }
  if (tipo === "GUIA_DESPACHO" || tipo === "ORDEN_ENTREGA") {
    conds.push(`g.tipo_entrega = ?`);
    binds.push(tipo);
  }
  if (soloDisp) {
    conds.push(`g.estado = 'EMITIDA'`);
  } else if (estado === "EMITIDA" || estado === "ANULADA") {
    conds.push(`g.estado = ?`);
    binds.push(estado);
  }

  const [resGuias, perfil] = await Promise.all([
    db
      .prepare(
        `SELECT g.id, g.modo, g.tipo_entrega, g.estado, g.numero, g.control_interno, g.control_fiscal,
                g.documento_id, (SELECT fa.numero FROM documentos fa WHERE fa.id = g.documento_id) AS factura_numero,
                g.cliente_id, g.cliente_rif, g.cliente_nombre, g.origen, g.destino, g.motivo_traslado,
                g.total_usd, g.total_bs, g.fecha_emision, g.emitido_en, g.imprenta_estado, g.imprenta_pdf_url, g.imprenta_error
         FROM guias_despacho g
         WHERE ${conds.join(" AND ")}
         ORDER BY g.id DESC LIMIT 120`
      )
      .bind(...binds)
      .all<Fila>(),
    db.prepare(`SELECT medio_facturacion, direccion_fiscal FROM perfil_emisor WHERE id = 1`).first<Fila>().catch(() => null),
  ]);

  return c.json({
    ok: true,
    modo,
    medio_facturacion: perfil?.medio_facturacion ?? "APP_SENIAT",
    direccion_fiscal: perfil?.direccion_fiscal ?? "",
    guias: resGuias.results,
  });
});

guias.get("/:id", async (c) => {
  const db = c.env.DB, id = idParam(c);
  const g = await db
    .prepare(
      `SELECT g.*, (SELECT fa.numero FROM documentos fa WHERE fa.id = g.documento_id) AS factura_numero,
              (SELECT fa.control_fiscal FROM documentos fa WHERE fa.id = g.documento_id) AS factura_control_fiscal
       FROM guias_despacho g WHERE g.id = ?`
    )
    .bind(id)
    .first<Fila>();
  if (!g) return falla(c, 404, "Guía o nota de entrega no encontrada.");

  let emisorObj: Record<string, any> = {};
  try { emisorObj = JSON.parse(String(g.emisor_json || "{}")); } catch {}
  if (!emisorObj.logo_base64 && emisorObj.logo_hash) {
    const logo = await db
      .prepare(`SELECT logo_base64 FROM emisor_logos WHERE hash = ?`)
      .bind(String(emisorObj.logo_hash))
      .first<{ logo_base64?: string }>()
      .catch(() => null);
    if (logo?.logo_base64) emisorObj.logo_base64 = logo.logo_base64;
  }

  let vehiculo: Record<string, any> = {};
  let conductor: Record<string, any> = {};
  let renglones: Fila[] = [];
  let parametros: Record<string, any> = {};
  try { vehiculo = JSON.parse(String(g.vehiculo_json || "{}")); } catch {}
  try { conductor = JSON.parse(String(g.conductor_json || "{}")); } catch {}
  try { renglones = JSON.parse(String(g.renglones_json || "[]")); } catch {}
  try { parametros = JSON.parse(String(g.parametros_json || "{}")); } catch {}

  return c.json({
    ok: true,
    guia: {
      ...g,
      emisor: emisorObj,
      vehiculo,
      conductor,
      renglones,
      parametros,
    },
  });
});

guias.post("/", async (c) => {
  const db = c.env.DB, u = c.get("usuario"), b = await leerJson(c);
  const envObj = c.env as unknown as Record<string, unknown>;
  const modo = await modoActual(db);
  const tipoEntregaRaw = texto(b.tipo_entrega || b.tipo, 20).toUpperCase();
  const tipoEntrega: "GUIA_DESPACHO" | "ORDEN_ENTREGA" =
    tipoEntregaRaw === "ORDEN_ENTREGA" ? "ORDEN_ENTREGA" : "GUIA_DESPACHO";

  const perfil = await db
    .prepare(
      `SELECT nombre_razon_social, rif, direccion_fiscal, telefono, email, tasa_bcv, medio_facturacion, tipo_contribuyente, igtf_activo, logo_base64
       FROM perfil_emisor WHERE id = 1`
    )
    .first<Fila>();
  if (!perfil) return falla(c, 400, "Configura los datos del negocio antes de emitir guías.");

  let docRef: Fila | null = null;
  let docLineas: Fila[] = [];
  const documentoId = Number(b.documento_id) || null;
  if (documentoId) {
    docRef = await db
      .prepare(
        `SELECT id, tipo, es_nota_credito, COALESCE(es_nota_debito, 0) AS es_nota_debito, modo, estado,
                numero, cliente_id, cliente_rif, cliente_nombre, cliente_direccion, cliente_whatsapp, cliente_email, tasa_e8
         FROM documentos WHERE id = ?`
      )
      .bind(documentoId)
      .first<Fila>();
    if (!docRef || docRef.tipo !== "FACTURA" || docRef.es_nota_credito || docRef.es_nota_debito || docRef.estado !== "EMITIDO" || docRef.modo !== modo) {
      return falla(c, 400, "La factura asociada debe ser una factura emitida vigente en el modo actual.");
    }
    const { results } = await db
      .prepare(
        `SELECT orden, catalogo_id, tipo, descripcion, cantidad_milli, precio_usd, alicuota_cent, COALESCE(tipo_exencion, 'EXENTA') AS tipo_exencion
         FROM documento_renglones WHERE documento_id = ? ORDER BY orden ASC`
      )
      .bind(documentoId)
      .all<Fila>();
    docLineas = results;
  }

  let clienteId = Number(b.cliente_id) || (docRef?.cliente_id ? Number(docRef.cliente_id) : null);
  let clienteRif = "";
  let clienteNombre = "";
  let clienteDireccion = "";
  let clienteWhatsapp: string | null = null;
  let clienteEmail: string | null = null;

  if (clienteId) {
    const cli = await db
      .prepare(`SELECT id, rif_cedula, nombre_apellido, direccion, whatsapp, email FROM clientes WHERE id = ?`)
      .bind(clienteId)
      .first<Fila>();
    if (!cli) return falla(c, 400, "El cliente elegido ya no existe.");
    clienteRif = aRifSeniat(cli.rif_cedula);
    clienteNombre = cli.nombre_apellido;
    clienteDireccion = cli.direccion || "";
    clienteWhatsapp = cli.whatsapp ?? null;
    clienteEmail = cli.email ?? null;
  } else if (docRef) {
    clienteRif = aRifSeniat(docRef.cliente_rif);
    clienteNombre = docRef.cliente_nombre;
    clienteDireccion = docRef.cliente_direccion || "";
    clienteWhatsapp = docRef.cliente_whatsapp ?? null;
    clienteEmail = docRef.cliente_email ?? null;
  } else {
    const rifBruto = texto(b.cliente_rif, 20).toUpperCase();
    clienteNombre = texto(b.cliente_nombre, 120);
    if (!RIF.test(rifBruto)) return falla(c, 400, "Indica un RIF o cédula válido del destinatario (ej.: J-12345678-9 o V-12345678).");
    if (clienteNombre.length < 2) return falla(c, 400, "Indica el nombre o razón social del destinatario.");
    clienteRif = aRifSeniat(rifBruto);
    clienteDireccion = texto(b.cliente_direccion, 200);
    clienteWhatsapp = limpiarTextoOptional(b.cliente_whatsapp, 30);
    clienteEmail = limpiarTextoOptional(b.cliente_email, 120);
  }

  const origen = texto(b.origen, 220) || String(perfil.direccion_fiscal || "").trim().slice(0, 220);
  const destino = texto(b.destino, 220) || clienteDireccion;
  if (origen.length < 3) return falla(c, 400, "Indica la dirección de origen del traslado.");
  if (destino.length < 3) return falla(c, 400, "Indica la dirección de destino del traslado.");

  const motivoTraslado = texto(b.motivo_traslado, 120) || "Traslado de mercancía";
  const fecha = fechaCaracas();
  const params = await parametrosVigentes(db, fecha);
  const permitidas = (params.iva_alicuotas_cent ?? "0,800,1600,3100").split(",").map(Number);

  const tasaActual = aTasaE8(String(perfil.tasa_bcv ?? ""));
  const tasa =
    (tasaActual && !Number.isNaN(tasaActual) ? tasaActual : 0) ||
    (Number(docRef?.tasa_e8 ?? 0) || 0) ||
    100_000_000;

  type LineaGuia = {
    catalogo_id: number | null;
    codigo?: string | null;
    tipo: "SERVICIO" | "PRODUCTO";
    descripcion: string;
    cantidad_milli: number;
    precio_usd: number;
    costo_usd: number | null;
    alicuota_cent: number;
    tipo_exencion: TipoExencion;
  };
  const lineas: LineaGuia[] = [];

  if (Array.isArray(b.lineas) && b.lineas.length > 0) {
    if (b.lineas.length > 60) return falla(c, 400, "Máximo 60 renglones por guía.");
    const catIds = [...new Set((b.lineas as Record<string, unknown>[]).map((x) => Number(x?.catalogo_id) || 0).filter(Boolean))];
    const catMap = new Map<number, Fila>();
    if (catIds.length) {
      const { results } = await db
        .prepare(`SELECT id, codigo, nombre, tipo, precio_centavos, alicuota_iva, tipo_exencion FROM catalogo WHERE id IN (${catIds.map(() => "?").join(",")})`)
        .bind(...catIds)
        .all<Fila>();
      for (const it of results) catMap.set(Number(it.id), it);
    }
    for (const [idx, raw] of (b.lineas as Record<string, unknown>[]).entries()) {
      const cant = aCantidadMilli(raw?.cantidad);
      if (cant === null || Number.isNaN(cant) || cant <= 0) {
        return falla(c, 400, `Renglón ${idx + 1}: la cantidad debe ser mayor que 0.`);
      }
      const catId = Number(raw?.catalogo_id) || 0;
      const it = catId ? catMap.get(catId) : null;
      if (catId && !it) return falla(c, 400, `Renglón ${idx + 1}: el producto elegido ya no existe.`);
      const desc = texto(raw?.descripcion, 200) || String(it?.nombre || "");
      if (desc.length < 2) return falla(c, 400, `Renglón ${idx + 1}: escribe la descripción del artículo.`);
      const tienePrecioExplicito = raw?.precio_usd !== undefined && raw?.precio_usd !== null && String(raw.precio_usd).trim() !== "";
      let precioUsd = aCentavos(raw?.precio_usd);
      if (precioUsd === null || Number.isNaN(precioUsd)) {
        if (tienePrecioExplicito) {
          return falla(c, 400, `Renglón ${idx + 1}: el precio en USD no es válido.`);
        }
        precioUsd = it ? Number(it.precio_centavos ?? 100) || 100 : 100;
      }
      if (precioUsd <= 0) {
        return falla(c, 400, `Renglón ${idx + 1}: el precio en USD debe ser mayor que 0.`);
      }
      const tieneAlicExplicita = raw?.alicuota_iva !== undefined && raw?.alicuota_iva !== null && String(raw.alicuota_iva).trim() !== "";
      const alicCent = it
        ? Number(it.alicuota_iva ?? 0) * 100
        : tieneAlicExplicita
          ? Math.round(Number(raw.alicuota_iva) * 100)
          : 0;
      if (!permitidas.includes(alicCent)) {
        return falla(c, 400, `Renglón ${idx + 1}: la alícuota de IVA no es válida.`);
      }
      const reglasGuia = reglasRegimen(perfil.tipo_contribuyente, perfil.igtf_activo);
      if (!reglasGuia.cobraIva && alicCent !== 0) {
        return falla(c, 400, "Como Contribuyente Formal (Art. 8 Ley del IVA), todos los renglones de la guía deben ser Exentos (0%).");
      }
      const alicFinal = alicCent;
      const teRaw = texto(raw?.tipo_exencion, 20).toUpperCase();
      if (alicFinal === 0 && teRaw && !esTipoExencionValido(teRaw)) {
        return falla(c, 400, `Renglón ${idx + 1}: tipo de exención inválido.`);
      }
      lineas.push({
        catalogo_id: it ? Number(it.id) : null,
        codigo: it?.codigo ?? null,
        tipo: it?.tipo === "SERVICIO" ? "SERVICIO" : "PRODUCTO",
        descripcion: desc,
        cantidad_milli: cant,
        precio_usd: precioUsd,
        costo_usd: null,
        alicuota_cent: alicFinal,
        tipo_exencion: alicFinal === 0 ? normalizarTipoExencion(teRaw || it?.tipo_exencion) : "EXENTA",
      });
    }
  } else if (docLineas.length > 0) {
    for (const dl of docLineas) {
      lineas.push({
        catalogo_id: dl.catalogo_id ?? null,
        codigo: null,
        tipo: dl.tipo === "SERVICIO" ? "SERVICIO" : "PRODUCTO",
        descripcion: String(dl.descripcion || "Artículo"),
        cantidad_milli: Number(dl.cantidad_milli ?? 1000) || 1000,
        precio_usd: Math.max(100, Number(dl.precio_usd ?? 100) || 100),
        costo_usd: null,
        alicuota_cent: Number(dl.alicuota_cent ?? 0) || 0,
        tipo_exencion: normalizarTipoExencion(dl.tipo_exencion),
      });
    }
  } else {
    return falla(c, 400, "Agrega al menos un artículo o selecciona una factura emitida.");
  }

  let calc;
  try {
    calc = calcular(lineas, tasa, { aplica_igtf: false });
  } catch (e) {
    return falla(c, 400, (e as Error).message);
  }

  const renglonesGuardar = lineas.map((l, i) => ({
    orden: i + 1,
    catalogo_id: l.catalogo_id,
    codigo: l.codigo ?? null,
    tipo: l.tipo,
    descripcion: l.descripcion,
    cantidad_milli: l.cantidad_milli,
    precio_usd: l.precio_usd,
    alicuota_cent: l.alicuota_cent,
    tipo_exencion: l.tipo_exencion,
    monto_usd: calc.renglones[i].monto_usd,
    monto_bs: calc.renglones[i].monto_bs,
  }));

  const vehiculo = {
    tipo: limpiarTextoOptional(b.vehiculo_tipo, 40),
    placa: limpiarTextoOptional(b.vehiculo_placa, 20)?.toUpperCase() ?? null,
    color: limpiarTextoOptional(b.vehiculo_color, 30),
    numero: limpiarTextoOptional(b.vehiculo_numero, 30),
  };
  const conductor = {
    nombre: limpiarTextoOptional(b.conductor_nombre, 100),
    rif: limpiarTextoOptional(b.conductor_rif, 20)?.toUpperCase() ?? null,
    licencia: limpiarTextoOptional(b.conductor_licencia, 30),
    contacto: limpiarTextoOptional(b.conductor_contacto, 30),
    correo: limpiarTextoOptional(b.conductor_correo, 120),
    transportista: limpiarTextoOptional(b.transportista, 120),
    transportista_rif: limpiarTextoOptional(b.transportista_rif, 20)?.toUpperCase() ?? null,
    transportista_domicilio: limpiarTextoOptional(b.transportista_domicilio, 200),
  };
  const paramsExtra = {
    tipo_producto: limpiarTextoOptional(b.tipo_producto, 60),
    peso_total: limpiarTextoOptional(b.peso_total, 40),
  };

  const logoRaw = typeof perfil.logo_base64 === "string" && perfil.logo_base64.trim() ? perfil.logo_base64.trim() : null;
  const logoHash = logoRaw ? await sha256(logoRaw) : null;
  const emisorObj = {
    nombre_razon_social: perfil.nombre_razon_social,
    rif: aRifSeniat(perfil.rif || ""),
    direccion_fiscal: perfil.direccion_fiscal,
    telefono: perfil.telefono,
    email: perfil.email,
    tipo_contribuyente: normalizarTipoContribuyente(perfil.tipo_contribuyente, perfil.igtf_activo),
    logo_hash: logoHash,
  };

  const claveCont = `${tipoEntrega}:${modo}`;
  const ahoraIso = new Date().toISOString();
  const pasos: D1PreparedStatement[] = [];
  if (logoHash && logoRaw) {
    pasos.push(db.prepare(`INSERT OR IGNORE INTO emisor_logos (hash, logo_base64) VALUES (?, ?)`).bind(logoHash, logoRaw));
  }
  pasos.push(
    db.prepare(`INSERT INTO contadores (clave, valor) VALUES (?, 1) ON CONFLICT(clave) DO UPDATE SET valor = valor + 1`).bind(claveCont),
    db
      .prepare(
        `INSERT INTO guias_despacho (
           modo, tipo_entrega, estado, numero, control_interno, documento_id, cliente_id,
           cliente_rif, cliente_nombre, cliente_direccion, cliente_whatsapp, cliente_email,
           origen, destino, motivo_traslado, vehiculo_json, conductor_json, renglones_json,
           subtotal_usd, iva_usd, total_usd, subtotal_bs, iva_bs, total_bs, tasa_e8,
           nota, emisor_json, parametros_json, fecha_emision, emitido_en, creado_en, creado_por
         )
         VALUES (
           ?, ?, 'EMITIDA',
           (SELECT valor FROM contadores WHERE clave = ?),
           (SELECT valor FROM contadores WHERE clave = ?),
           ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         )
         RETURNING *`
      )
      .bind(
        modo,
        tipoEntrega,
        claveCont,
        claveCont,
        documentoId,
        clienteId,
        clienteRif,
        clienteNombre,
        clienteDireccion,
        clienteWhatsapp,
        clienteEmail,
        origen,
        destino,
        motivoTraslado,
        JSON.stringify(vehiculo),
        JSON.stringify(conductor),
        JSON.stringify(renglonesGuardar),
        calc.subtotal_usd,
        calc.iva_usd,
        calc.total_usd,
        calc.subtotal_bs,
        calc.iva_bs,
        calc.total_bs,
        tasa,
        limpiarTextoOptional(b.nota, 300),
        JSON.stringify(emisorObj),
        JSON.stringify(paramsExtra),
        fecha,
        ahoraIso,
        ahoraIso,
        u.id
      )
  );
  const posInsertGuia = pasos.length - 1;

  let resBatch: D1Result<Fila>[];
  try {
    resBatch = await db.batch<Fila>(pasos);
  } catch (e) {
    if (esUnico(e)) return falla(c, 409, "Conflicto de correlativo al emitir la guía. Intenta de nuevo.");
    throw e;
  }

  let creada: Fila | null = (resBatch?.[posInsertGuia]?.results?.[0] as Fila | undefined) ?? null;

  let imprentaAviso: string | null = null;
  if (creada && puedeInvocarImprentaDigital(perfil.medio_facturacion, modo)) {
    try {
      const resImp = await intentarTimbrarGuiaImprenta(db, envObj, Number(creada.id));
      if (resImp.guia) creada = resImp.guia;
      if (resImp.ok && creada?.control_fiscal) {
        await auditar(c, u.id, "GUIA_IMPRENTA_AUTO", `${tipoEntrega} ${creada.numero} -> ${creada.control_fiscal}`).catch(() => {});
      } else if (resImp.error) {
        imprentaAviso = resImp.error;
      }
    } catch (e) {
      console.error("[guias] imprenta:", e);
      imprentaAviso = "La guía se emitió localmente, pero ocurrió un error al comunicarse con la Imprenta Digital. Puedes reintentar desde el listado.";
    }
  }

  await auditar(c, u.id, "GUIA_EMITIR", `${tipoEntrega} ${modo} n.º ${creada?.numero} -> ${clienteNombre}`);
  return c.json({ ok: true, guia: creada, ...(imprentaAviso ? { imprenta_aviso: imprentaAviso } : {}) });
});

guias.post("/:id/imprenta-reintentar", async (c) => {
  const db = c.env.DB, id = idParam(c), u = c.get("usuario");
  const envObj = c.env as unknown as Record<string, unknown>;
  const g = await db.prepare(`SELECT id, modo, estado, tipo_entrega, numero, control_fiscal FROM guias_despacho WHERE id = ?`).bind(id).first<Fila>();
  if (!g) return falla(c, 404, "Guía o nota de entrega no encontrada.");
  if (g.estado !== "EMITIDA") return falla(c, 409, "No se puede timbrar una guía anulada.");
  if (g.control_fiscal) return falla(c, 409, "Esta guía ya cuenta con N.º de Control oficial de Imprenta Digital.");
  const perfil = await db.prepare(`SELECT medio_facturacion FROM perfil_emisor WHERE id = 1`).first<{ medio_facturacion?: string }>().catch(() => null);
  if (!puedeInvocarImprentaDigital(perfil?.medio_facturacion, String(g.modo))) {
    return falla(c, 409, "El reintento ante Imprenta Digital solo aplica en modo REAL con modalidad Imprenta Digital.");
  }

  const resImp = await intentarTimbrarGuiaImprenta(db, envObj, id);
  if (!resImp.ok || !resImp.guia?.control_fiscal) {
    return c.json(
      { ok: false, error: resImp.error || "No se pudo obtener respuesta de la Imprenta Digital.", guia: resImp.guia },
      502
    );
  }
  await auditar(c, u.id, "GUIA_IMPRENTA_REINTENTO", `${g.tipo_entrega} ${g.numero} -> ${resImp.guia.control_fiscal}`).catch(() => {});
  return c.json({ ok: true, guia: resImp.guia });
});

guias.get("/:id/imprenta-pdf", async (c) => {
  const db = c.env.DB, id = idParam(c), envObj = c.env as unknown as Record<string, unknown>;
  const g = await db
    .prepare(`SELECT id, modo, tipo_entrega, numero, control_fiscal, imprenta_proveedor, imprenta_pdf_url FROM guias_despacho WHERE id = ?`)
    .bind(id)
    .first<Fila>();
  if (!g) return falla(c, 404, "Guía o nota de entrega no encontrada.");
  if (g.modo !== "REAL" || !g.control_fiscal) {
    return falla(c, 409, "El PDF oficial de Imprenta Digital solo está disponible para guías reales selladas.");
  }
  const provTipo = /factory\s*hka|tfhka/i.test(String(g.imprenta_proveedor || "")) ? PROVEEDOR_TFHKA : null;
  const pdfRes = await obtenerPdfOficialPorUrlOImprenta(db, envObj, {
    tipo_documento: "GUIA_DESPACHO",
    numero_documento: Number(g.numero),
    pdf_url: g.imprenta_pdf_url ?? null,
    proveedor_tipo: provTipo,
    filenameDefecto: `${g.tipo_entrega === "ORDEN_ENTREGA" ? "Orden-Entrega" : "Guia-Despacho"}-${String(g.numero).padStart(8, "0")}-Oficial.pdf`,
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

guias.post("/:id/anular", async (c) => {
  const db = c.env.DB, id = idParam(c), u = c.get("usuario"), b = await leerJson(c);
  const envObj = c.env as unknown as Record<string, unknown>;
  const motivo = texto(b.motivo, 200);
  if (motivo.length < 5) return falla(c, 400, "Escribe el motivo de la anulación (mínimo 5 letras).");

  const g = await db
    .prepare(`SELECT id, modo, tipo_entrega, numero, estado, control_fiscal FROM guias_despacho WHERE id = ?`)
    .bind(id)
    .first<Fila>();
  if (!g) return falla(c, 404, "Guía o nota de entrega no encontrada.");
  if (g.estado !== "EMITIDA") return falla(c, 409, "Esta guía ya fue anulada.");

  const updAnul = await db
    .prepare(`UPDATE guias_despacho SET estado = 'ANULADA', anulado_en = ?, anulado_por = ?, motivo_anulacion = ? WHERE id = ? AND estado = 'EMITIDA'`)
    .bind(new Date().toISOString(), u.id, motivo, id)
    .run();
  if (!updAnul.meta.changes) return falla(c, 409, "Esta guía ya fue anulada.");

  let imprentaAnulacion: { ok: boolean; error?: string } | null = null;
  if (g.modo === "REAL" && g.control_fiscal) {
    const resAnul = await anularGuiaImprentaDigital(db, envObj, {
      guia_id: id,
      numero: Number(g.numero),
      control_fiscal: String(g.control_fiscal),
      motivo,
    });
    if (!resAnul.omitido) {
      imprentaAnulacion = { ok: resAnul.ok, ...(resAnul.error ? { error: resAnul.error } : {}) };
    }
  }

  await auditar(c, u.id, "GUIA_ANULAR", `${g.tipo_entrega} ${g.numero}: ${motivo}`);
  return c.json({ ok: true, ...(imprentaAnulacion ? { imprenta_anulacion: imprentaAnulacion } : {}) });
});

export default guias;
