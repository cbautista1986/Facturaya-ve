// Módulo SISTEMA (solo administrador): salir del modo práctica, servicio de correo, respaldo completo y reinicio de fábrica (solo Super Admin).
import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { cifrarSecreto, descifrarSecreto } from "../cifrado";
import { EMAIL, ahora, auditar, auditarPlataforma, falla, fechaCaracas, leerJson, modoActual, requiereAdmin, requiereSesion, texto, type Env } from "../comun";
import { enviarCorreo, leerConfigCorreo } from "../correo";
import { eliminarBaseD1EnCloudflare, obtenerUuidBdPrincipal } from "../cloudflare-api";
import { fijarVistaSuperAdmin, hidratarBindingsCloudflare, invalidarCacheInquilinos, liberarUnicidadImprenta, obtenerSuperAdminPrincipal, verificarYReservarUnicidadImprenta } from "../inquilinos";
import { invalidarCacheMigraciones, migrar } from "../migraciones";
import { emailSuperAdminConfig, esSuperAdmin } from "../permisos";
import { sha256, verificarClave } from "../seguridad";
import { CONTROL_FISCAL_FORMATOS_DEFECTO, parsearFormatosControlFiscal, resolverProvidenciaFacturacionVigente } from "../reglas-fiscales";
import { generarRespaldoNegocio, obtenerFirmaCoberturaReal } from "../salud-bd";
import { generarExportacionPortableZip } from "../zip-export";
import {
  PROVEEDOR_CG,
  PROVEEDOR_GENERICO,
  PROVEEDOR_TFHKA,
  ambitoFiscalImprenta,
  anularFacturaCg,
  anularGuiaCg,
  anularRetencionCg,
  conciliarDocumentosCg,
  ejecutarSuiteCertificacionCg,
  enviarDocumentoCg,
  enviarGuiaOOrdenCg,
  enviarRetencionCg,
  leerConfigImprentaCompleta,
  limpiarSucursalCg,
  normalizarHostCg,
  numeroDocumentoCg,
  obtenerResumenImprenta,
  ocultarSecretoImprenta,
  probarConexionCg,
  registrarEnvioImprentaDb,
  validarUrlImprentaSegura,
  validarUrlPdfSegura,
  type PayloadGuiaImprenta,
  type PayloadImprentaDocumento,
  type PayloadRetencionImprenta,
  type ResultadoEnvioImprenta,
  type TipoProveedorImprenta,
} from "../imprenta-cg";
import {
  anularDocumentoTfhka,
  conciliarDocumentosTfhka,
  consultarNumeracionesTfhka,
  descargarPdfTfhka,
  ejecutarSuiteCertificacionTfhka,
  enviarDocumentoTfhka,
  enviarGuiaDespachoTfhka,
  enviarRetencionTfhka,
  normalizarHostTfhka,
  numeroDocumentoTfhka,
  probarConexionTfhka,
} from "../imprenta-tfhka";

const sistema = new Hono<Env>();
sistema.use("*", requiereSesion, requiereAdmin);

const entero = (v: unknown) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 999999999 ? n : 0; };

// Ruta legada (reemplazada por el Entorno Demo aislado): bloqueada para inquilinos/clientes; solo Súper Admin en contingencia.
sistema.post("/salir-en-vivo", async (c) => {
  const yo = c.get("usuario"), envObj = c.env as unknown as Record<string, unknown>;
  if (!esSuperAdmin(yo.rol, yo.email, envObj)) {
    return falla(c, 403, "El modo práctica fue reemplazado por el Entorno Demo aislado. Todas las empresas operan directamente en modo fiscal real.");
  }
  const db = c.env.DB, b = await leerJson(c);
  const medio = await db.prepare(`SELECT medio_facturacion AS m FROM perfil_emisor WHERE id = 1`).first<{ m: string }>();
  if (medio?.m === "SIN_DEFINIR") return falla(c, 400, "Antes de salir en vivo elige tu modalidad de facturación digital (App SENIAT o Imprenta Digital) en Ajustes.");
  const f = entero(b.primer_factura), k = entero(b.primer_control), p = entero(b.primer_presupuesto), rec = entero(b.primer_recibo ?? 1), nc = entero(b.primer_nota_credito ?? 1), nd = entero(b.primer_nota_debito ?? 1);
  if (!f || !k || !p || !rec || !nc || !nd) return falla(c, 400, "Escribe los números iniciales (mínimo 1).");
  if (b.confirmo !== true) return falla(c, 400, "Marca la casilla para confirmar.");
  const modo = await modoActual(db);
  if (modo !== "PRACTICA") {
    const yaEmitidos = await db
      .prepare(`SELECT 1 AS x FROM documentos WHERE modo = 'REAL' AND estado <> 'BORRADOR' LIMIT 1`)
      .first();
    if (yaEmitidos) return falla(c, 409, "El sistema ya está en vivo.");
  }
  await db.batch([
    db.prepare(`DELETE FROM pagos WHERE modo = 'PRACTICA'`),
    db.prepare(`DELETE FROM movimientos_stock WHERE modo = 'PRACTICA'`),
    db.prepare(`DELETE FROM retenciones_compras WHERE modo = 'PRACTICA'`),
    db.prepare(`DELETE FROM guias_despacho WHERE modo = 'PRACTICA'`),
    db.prepare(`DELETE FROM contingencia_documentos WHERE modo = 'PRACTICA'`),
    db.prepare(`DELETE FROM compra_impuestos WHERE compra_id IN (SELECT id FROM compras WHERE modo = 'PRACTICA')`),
    db.prepare(`UPDATE compras SET compra_afectada_id = NULL WHERE modo = 'PRACTICA'`),
    db.prepare(`DELETE FROM compras WHERE modo = 'PRACTICA'`),
    db.prepare(`DELETE FROM documento_impuestos WHERE documento_id IN (SELECT id FROM documentos WHERE modo = 'PRACTICA')`),
    db.prepare(`DELETE FROM documento_renglones WHERE documento_id IN (SELECT id FROM documentos WHERE modo = 'PRACTICA')`),
    db.prepare(`DELETE FROM control_fiscal_historial WHERE documento_id IN (SELECT id FROM documentos WHERE modo = 'PRACTICA')`),
    db.prepare(`UPDATE documentos SET presupuesto_id = NULL, factura_afectada_id = NULL WHERE modo = 'PRACTICA'`),
    db.prepare(`DELETE FROM documentos WHERE modo = 'PRACTICA'`),
    db.prepare(`UPDATE contadores SET valor = 0 WHERE clave LIKE '%:PRACTICA'`),
    db.prepare(`UPDATE contadores SET valor = ? WHERE clave = 'FACTURA:REAL'`).bind(f - 1),
    db.prepare(`UPDATE contadores SET valor = ? WHERE clave = 'CONTROL:REAL'`).bind(k - 1),
    db.prepare(`UPDATE contadores SET valor = ? WHERE clave = 'PRESUPUESTO:REAL'`).bind(p - 1),
    db.prepare(`UPDATE contadores SET valor = ? WHERE clave = 'RECIBO:REAL'`).bind(rec - 1),
    db.prepare(`UPDATE contadores SET valor = ? WHERE clave = 'NOTA_CREDITO:REAL'`).bind(nc - 1),
    db.prepare(`UPDATE contadores SET valor = ? WHERE clave = 'NOTA_DEBITO:REAL'`).bind(nd - 1),
    db.prepare(`UPDATE catalogo SET controla_stock = 0 WHERE controla_stock = 1 AND NOT EXISTS (SELECT 1 FROM movimientos_stock m WHERE m.producto_id = catalogo.id)`),
    db.prepare(`UPDATE ajustes SET valor = 'REAL' WHERE clave = 'modo'`),
  ]);
  await auditar(c, c.get("usuario").id, "SALIR_EN_VIVO", `factura ${f}, control ${k}, presupuesto ${p}, nc ${nc}, nd ${nd}`);
  return c.json({ ok: true });
});

// MODALIDAD DE FACTURACIÓN DIGITAL: Aplicación Digital SENIAT (APP_SENIAT) o Imprenta Digital Autorizada (IMPRENTA_DIGITAL).
// Solo el dueño lo cambia, con su contraseña y un motivo; queda en el historial.
const MEDIOS = ["APP_SENIAT", "IMPRENTA_DIGITAL"];
sistema.get("/medio", async (c) => {
  const db = c.env.DB, envObj = c.env as unknown as Record<string, unknown>, yo = c.get("usuario");
  const esSuper = esSuperAdmin(yo.rol, yo.email, envObj);
  const p = await db.prepare(`SELECT medio_facturacion AS medio FROM perfil_emisor WHERE id = 1`).first<{ medio: string }>();
  const { results } = await db
    .prepare(`SELECT h.medio_anterior, h.medio_nuevo, h.motivo, h.cambiado_en, u.nombre AS por, u.rol AS por_rol, u.email AS por_email FROM medio_historial h LEFT JOIN usuarios u ON u.id = h.cambiado_por ORDER BY h.id DESC LIMIT 10`)
    .all<Record<string, unknown>>();
  const historial = results.map(({ por_rol, por_email, ...rest }) => ({
    ...rest,
    por: !esSuper && esSuperAdmin(String(por_rol ?? ""), String(por_email ?? ""), envObj) ? "Soporte Plataforma" : rest.por,
  }));
  const [estadoImpRaw, provRes] = await Promise.all([
    obtenerResumenImprenta(db, envObj, fechaCaracas(), { incluirHistorial: true }),
    db
      .prepare(
        `SELECT clave, valor FROM parametros_fiscales
         WHERE clave IN ('providencia_facturacion_vigente', 'providencia_facturacion_entrada_vigor')
         ORDER BY vigente_desde DESC`
      )
      .all<{ clave: string; valor: string }>()
      .catch(() => ({ results: [] as { clave: string; valor: string }[] })),
  ]);
  const estadoImp = await normalizarResumenImprenta(db, estadoImpRaw);
  const provParamVal = String(provRes.results.find((r) => r.clave === "providencia_facturacion_vigente")?.valor ?? "").trim() || null;
  const provEntradaVigor = String(provRes.results.find((r) => r.clave === "providencia_facturacion_entrada_vigor")?.valor ?? "").trim() || undefined;
  return c.json({
    ok: true,
    medio: p?.medio ?? "APP_SENIAT",
    historial,
    imprenta: await leerImprenta(db, envObj),
    imprenta_estado: estadoImp,
    providencia_vigente: resolverProvidenciaFacturacionVigente(fechaCaracas(), provParamVal, provEntradaVigor),
  });
});

sistema.get("/parametros-fiscales", async (c) => {
  const db = c.env.DB;
  const fila = await db
    .prepare(`SELECT valor, vigente_desde, nota FROM parametros_fiscales WHERE clave = 'control_fiscal_formatos' ORDER BY vigente_desde DESC LIMIT 1`)
    .first<{ valor?: string; vigente_desde?: string; nota?: string }>()
    .catch(() => null);
  const raw = String(fila?.valor ?? "").trim() || CONTROL_FISCAL_FORMATOS_DEFECTO;
  return c.json({
    ok: true,
    control_fiscal_formatos_raw: raw,
    control_fiscal_formatos: parsearFormatosControlFiscal(raw),
    defecto: CONTROL_FISCAL_FORMATOS_DEFECTO,
  });
});

sistema.put("/parametros-fiscales/control-fiscal-formatos", async (c) => {
  const db = c.env.DB, yo = c.get("usuario"), b = await leerJson(c);
  const entrada = b.formatos ?? b.valor ?? b.control_fiscal_formatos;
  const candidatos: string[] = Array.isArray(entrada)
    ? entrada.map((x) => String(x ?? "").trim()).filter(Boolean)
    : String(entrada ?? "")
        .split(/\r?\n/)
        .map((x) => x.trim())
        .filter(Boolean);
  if (!candidatos.length) {
    return falla(c, 400, "Escribe al menos una expresión regular válida para el N.º de control (ej.: ^\\d{2}-\\d{8}$).");
  }
  if (candidatos.length > 10) {
    return falla(c, 400, "Máximo 10 formatos permitidos.");
  }
  for (const pat of candidatos) {
    if (pat.length > 80) return falla(c, 400, `El patrón «${pat.slice(0, 30)}...» excede los 80 caracteres.`);
    try {
      new RegExp(pat, "i");
    } catch {
      return falla(c, 400, `La expresión regular «${pat}» no es válida.`);
    }
  }
  const valorFinal = candidatos.join("\n");
  await db.batch([
    db.prepare(`DELETE FROM parametros_fiscales WHERE clave = 'control_fiscal_formatos'`),
    db
      .prepare(`INSERT INTO parametros_fiscales (clave, vigente_desde, valor, nota) VALUES ('control_fiscal_formatos', '2026-01-01', ?, ?)`)
      .bind(valorFinal, "Lista configurable (una expresión regular por línea) de formatos válidos para N.º de control manual APP_SENIAT"),
  ]);
  await auditar(c, yo.id, "PARAMETROS_FISCALES_EDITAR", `control_fiscal_formatos=${candidatos.join(" | ")}`);
  return c.json({
    ok: true,
    control_fiscal_formatos_raw: valorFinal,
    control_fiscal_formatos: candidatos,
  });
});

export function validarCoherenciaAmbienteUrlImprenta(
  provTipo: TipoProveedorImprenta,
  ambiente: string,
  urlFinal: string
): { ok: true } | { ok: false; error: string } {
  let host = "";
  try {
    host = new URL(urlFinal).hostname.toLowerCase();
  } catch {
    return { ok: true };
  }
  if (provTipo === PROVEEDOR_TFHKA) {
    if (ambiente === "PRODUCCION" && host.includes("demoemisionv2.thefactoryhka.com.ve")) {
      return {
        ok: false,
        error:
          "Seleccionaste ambiente Producción, pero la URL todavía apunta al servidor Demo de The Factory HKA. Cambia a https://emisionv2.thefactoryhka.com.ve/.",
      };
    }
    if (ambiente === "PRUEBAS" && host.includes("emisionv2.thefactoryhka.com.ve") && !host.startsWith("demo")) {
      return {
        ok: false,
        error:
          "Bloqueado por seguridad fiscal: seleccionaste ambiente Pruebas/Demo, pero la URL apunta al servidor de Producción de The Factory HKA (emisionv2.thefactoryhka.com.ve).",
      };
    }
  } else if (provTipo === PROVEEDOR_CG) {
    if (ambiente === "PRODUCCION" && host.includes("calidad.cgimprenta.digital")) {
      return {
        ok: false,
        error:
          "Seleccionaste ambiente Producción, pero la URL todavía apunta a Calidad (Pruebas) de CG La Imprenta Digital. Coloca la URL productiva entregada por CG.",
      };
    }
    if (ambiente === "PRUEBAS" && host.includes("produccion.cgimprenta.digital")) {
      return {
        ok: false,
        error:
          "Bloqueado por seguridad fiscal: seleccionaste ambiente Calidad/Pruebas, pero la URL apunta a Producción de CG La Imprenta Digital.",
      };
    }
  }
  return { ok: true };
}

// IMPRENTA DIGITAL: datos de conexión (proveedor_tipo, proveedor, dirección de su API, usuario, clave, ambiente, serie)
// y plan contratado (nombre, cupo total, fecha pagada, vigencia, consumo previo). La clave y el JWT se guardan cifrados (AES-256-GCM),
// NO salen en los respaldos y nunca se devuelven enteros (solo los últimos 4 caracteres).
async function leerImprenta(db: D1Database, env?: Record<string, unknown>) {
  const cfg = ocultarSecretoImprenta(await leerConfigImprentaCompleta(db, env));
  const ambRow = await db
    .prepare(`SELECT valor FROM integraciones WHERE clave = 'imprenta_ambiente' LIMIT 1`)
    .first<{ valor?: string }>()
    .catch(() => null);
  if (!ambRow?.valor && !cfg.url && !cfg.clave_configurada && !cfg.usuario) {
    return { ...cfg, ambiente: "PRODUCCION" as const };
  }
  return cfg;
}

async function normalizarResumenImprenta<T extends { configurado?: boolean; ambiente?: string }>(db: D1Database, estado: T): Promise<T> {
  if (estado && !estado.configurado) {
    const ambRow = await db
      .prepare(`SELECT valor FROM integraciones WHERE clave = 'imprenta_ambiente' LIMIT 1`)
      .first<{ valor?: string }>()
      .catch(() => null);
    if (!ambRow?.valor) {
      estado.ambiente = "PRODUCCION";
    }
  }
  return estado;
}

// Conector HTTP en vivo para Imprenta Digital Autorizada (SNAT/2024/000102 / SNAT/2026/00093 / CG SNAT/INTI/012).
// Se invoca exclusivamente cuando medio_facturacion === 'IMPRENTA_DIGITAL' y modo === 'REAL' (APP_SENIAT no se toca).
export async function solicitarControlImprentaDigital(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  payload: PayloadImprentaDocumento,
  fetchFn: typeof fetch = fetch
): Promise<ResultadoEnvioImprenta> {
  if (payload.modo && String(payload.modo).toUpperCase() !== "REAL") {
    return { ok: false, control_fiscal: null, error: "La Imprenta Digital solo se invoca en documentos fiscales reales (modo REAL)." };
  }
  const cfg = await leerConfigImprentaCompleta(db, env);
  const url = String(cfg.url ?? "").trim();
  const claveClara = cfg.clave_clara;
  if (!url || !claveClara) {
    return { ok: false, control_fiscal: null, error: "Imprenta Digital no configurada" };
  }

  let emisor = payload.emisor;
  if (!emisor) {
    const p = await db
      .prepare(`SELECT rif, nombre_razon_social, direccion_fiscal, email FROM perfil_emisor WHERE id = 1`)
      .first<{ rif: string; nombre_razon_social: string; direccion_fiscal: string; email?: string | null }>()
      .catch(() => null);
    emisor = {
      rif: String(p?.rif ?? ""),
      nombre_razon_social: String(p?.nombre_razon_social ?? ""),
      direccion_fiscal: String(p?.direccion_fiscal ?? ""),
      email: p?.email ?? null,
    };
  }
  const renglones =
    payload.renglones ??
    (
      await db
        .prepare(
          `SELECT orden, catalogo_id, tipo, descripcion, cantidad_milli, precio_usd, alicuota_cent, COALESCE(tipo_exencion, 'EXENTA') AS tipo_exencion, monto_usd, monto_bs
           FROM documento_renglones WHERE documento_id = ? ORDER BY orden ASC`
        )
        .bind(payload.documento_id)
        .all<NonNullable<PayloadImprentaDocumento["renglones"]>[number]>()
        .catch(() => ({ results: [] as NonNullable<PayloadImprentaDocumento["renglones"]> }))
    ).results;
  const impuestos =
    payload.impuestos ??
    (
      await db
        .prepare(
          `SELECT alicuota_cent, base_usd, iva_usd, base_bs, iva_bs
           FROM documento_impuestos WHERE documento_id = ? ORDER BY alicuota_cent ASC`
        )
        .bind(payload.documento_id)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] as Record<string, unknown>[] }))
    ).results;

  const idempotencyKey = `${(emisor.rif || "EMISOR").replace(/[^A-Z0-9]/gi, "")}-${payload.tipo_documento}-${payload.modo || "REAL"}-${payload.numero}`;
  const registrarPendiente = async (motivoError: string) => {
    const ahoraIso = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO integraciones (clave, valor, actualizado_en) VALUES (?, ?, ?)
         ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`
      )
      .bind(`imprenta_pendiente_${payload.documento_id}`, JSON.stringify({ error: motivoError, idempotency_key: idempotencyKey, en: ahoraIso }), ahoraIso)
      .run()
      .catch(() => {});
  };

  // Ruta oficial CG La Imprenta Digital (API Gateway CG v14)
  if (cfg.proveedor_tipo === PROVEEDOR_CG) {
    try {
      const resCg = await enviarDocumentoCg(
        db,
        env,
        cfg,
        { ...payload, emisor, renglones, impuestos },
        idempotencyKey,
        fetchFn
      );
      if (!resCg.ok) {
        await registrarPendiente(resCg.error || "Error con CG Imprenta Digital");
      }
      return resCg;
    } catch (err) {
      const errMsg = `Error inesperado comunicando con CG Imprenta Digital: ${String((err as Error)?.message || err).slice(0, 180)}`;
      console.error("[imprenta-cg] enviarDocumentoCg:", err);
      await registrarPendiente(errMsg);
      await registrarEnvioImprentaDb(db, {
        documento_id: payload.documento_id,
        proveedor: cfg.proveedor || "CG La Imprenta Digital",
        proveedor_tipo: PROVEEDOR_CG,
        ambiente: cfg.ambiente,
        tipo_documento: payload.tipo_documento,
        numero_documento: numeroDocumentoCg(payload.numero),
        numero_serie: cfg.serie,
        control_fiscal: null,
        pdf_url: null,
        estado: "PENDIENTE",
        ultimo_error: errMsg,
        idempotency_key: idempotencyKey,
      });
      return {
        ok: false,
        control_fiscal: null,
        pdf_url: null,
        proveedor: cfg.proveedor || "CG La Imprenta Digital",
        proveedor_tipo: PROVEEDOR_CG,
        error: errMsg,
        idempotency_key: idempotencyKey,
      };
    }
  }

  // Ruta oficial The Factory HKA Venezuela (API Emisión v2 · SNAT/2024/000102)
  if (cfg.proveedor_tipo === PROVEEDOR_TFHKA) {
    try {
      const resTf = await enviarDocumentoTfhka(
        db,
        env,
        cfg,
        { ...payload, emisor, renglones, impuestos },
        idempotencyKey,
        fetchFn
      );
      if (!resTf.ok) {
        await registrarPendiente(resTf.error || "Error con The Factory HKA");
      }
      return resTf;
    } catch (err) {
      const errMsg = `Error inesperado comunicando con The Factory HKA: ${String((err as Error)?.message || err).slice(0, 180)}`;
      console.error("[imprenta-tfhka] enviarDocumentoTfhka:", err);
      await registrarPendiente(errMsg);
      await registrarEnvioImprentaDb(db, {
        documento_id: payload.documento_id,
        proveedor: cfg.proveedor || "The Factory HKA Venezuela",
        proveedor_tipo: PROVEEDOR_TFHKA,
        ambiente: cfg.ambiente,
        tipo_documento: payload.tipo_documento,
        numero_documento: numeroDocumentoTfhka(payload.numero),
        numero_serie: cfg.serie,
        control_fiscal: null,
        pdf_url: null,
        estado: "PENDIENTE",
        ultimo_error: errMsg,
        idempotency_key: idempotencyKey,
      });
      return {
        ok: false,
        control_fiscal: null,
        pdf_url: null,
        proveedor: cfg.proveedor || "The Factory HKA Venezuela",
        proveedor_tipo: PROVEEDOR_TFHKA,
        error: errMsg,
        idempotency_key: idempotencyKey,
      };
    }
  }

  // Ruta genérica compatible con otros proveedores autorizados (webhook Bearer + JSON)
  const numDocStr = numeroDocumentoCg(payload.numero);
  try {
    const res = await fetchFn(url, {
      method: "POST",
      signal: AbortSignal.timeout(8_000),
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${claveClara}`,
        "Idempotency-Key": idempotencyKey,
        "X-Imprenta-Usuario": String(cfg.usuario ?? ""),
        "X-Imprenta-Ambiente": String(cfg.ambiente ?? "PRUEBAS"),
      },
      body: JSON.stringify({
        proveedor: cfg.proveedor ?? "",
        ambiente: cfg.ambiente ?? "PRUEBAS",
        usuario: cfg.usuario ?? "",
        idempotency_key: idempotencyKey,
        emisor,
        documento: {
          ...payload,
          emisor,
          renglones,
          impuestos,
        },
      }),
    });
    if (!res.ok) {
      const errMsg = `HTTP ${res.status}`;
      await registrarPendiente(errMsg);
      await registrarEnvioImprentaDb(db, {
        documento_id: payload.documento_id,
        proveedor: cfg.proveedor,
        proveedor_tipo: PROVEEDOR_GENERICO,
        ambiente: cfg.ambiente,
        tipo_documento: payload.tipo_documento,
        numero_documento: numDocStr,
        numero_serie: cfg.serie,
        control_fiscal: null,
        pdf_url: null,
        estado: "PENDIENTE",
        ultimo_error: errMsg,
        idempotency_key: idempotencyKey,
      });
      return { ok: false, control_fiscal: null, proveedor: cfg.proveedor, proveedor_tipo: PROVEEDOR_GENERICO, error: errMsg, idempotency_key: idempotencyKey };
    }
    const data = (await res.json().catch(() => ({}))) as Record<string, any>;
    const rawCtrl = String(
      data?.control_fiscal ??
        data?.numero_control ??
        data?.control_number ??
        data?.control ??
        data?.resultado?.control_fiscal ??
        data?.resultado?.numero_control ??
        ""
    )
      .trim()
      .toUpperCase();
    const pdfSeguro = validarUrlPdfSegura(data?.invoice_pdf ?? data?.pdf_url ?? data?.url_pdf ?? data?.resultado?.pdf_url ?? null);
    if (!/^[0-9A-Z][0-9A-Z-]{0,29}$/.test(rawCtrl)) {
      const errMsg = "Formato de número de control inválido";
      await registrarPendiente(errMsg);
      await registrarEnvioImprentaDb(db, {
        documento_id: payload.documento_id,
        proveedor: cfg.proveedor,
        proveedor_tipo: PROVEEDOR_GENERICO,
        ambiente: cfg.ambiente,
        tipo_documento: payload.tipo_documento,
        numero_documento: numDocStr,
        numero_serie: cfg.serie,
        control_fiscal: null,
        pdf_url: null,
        estado: "PENDIENTE",
        ultimo_error: errMsg,
        idempotency_key: idempotencyKey,
      });
      return { ok: false, control_fiscal: null, proveedor: cfg.proveedor, proveedor_tipo: PROVEEDOR_GENERICO, error: errMsg, idempotency_key: idempotencyKey };
    }
    const ambitoFiscal = ambitoFiscalImprenta(cfg);
    await db.batch([
      db
        .prepare(
          `UPDATE documentos
           SET control_fiscal = ?, control_fiscal_registrado_en = COALESCE(control_fiscal_registrado_en, datetime('now')), fiscal_serial = COALESCE(fiscal_serial, ?)
           WHERE id = ? AND control_fiscal IS NULL AND estado = 'EMITIDO'`
        )
        .bind(rawCtrl, ambitoFiscal, payload.documento_id),
      db.prepare(`DELETE FROM integraciones WHERE clave = ?`).bind(`imprenta_pendiente_${payload.documento_id}`),
    ]);
    await registrarEnvioImprentaDb(db, {
      documento_id: payload.documento_id,
      proveedor: cfg.proveedor,
      proveedor_tipo: PROVEEDOR_GENERICO,
      ambiente: cfg.ambiente,
      tipo_documento: payload.tipo_documento,
      numero_documento: numDocStr,
      numero_serie: cfg.serie,
      control_fiscal: rawCtrl,
      pdf_url: pdfSeguro,
      estado: "ENVIADO_OK",
      ultimo_error: "",
      idempotency_key: idempotencyKey,
      retornado_en: new Date().toISOString(),
    });
    return { ok: true, control_fiscal: rawCtrl, pdf_url: pdfSeguro, proveedor: cfg.proveedor, proveedor_tipo: PROVEEDOR_GENERICO, idempotency_key: idempotencyKey };
  } catch (err) {
    const errMsg = (err as Error).message || "Error de red o timeout con la Imprenta Digital";
    await registrarPendiente(errMsg);
    await registrarEnvioImprentaDb(db, {
      documento_id: payload.documento_id,
      proveedor: cfg.proveedor,
      proveedor_tipo: PROVEEDOR_GENERICO,
      ambiente: cfg.ambiente,
      tipo_documento: payload.tipo_documento,
      numero_documento: numDocStr,
      numero_serie: cfg.serie,
      control_fiscal: null,
      pdf_url: null,
      estado: "PENDIENTE",
      ultimo_error: errMsg,
      idempotency_key: idempotencyKey,
    });
    return { ok: false, control_fiscal: null, proveedor: cfg.proveedor, proveedor_tipo: PROVEEDOR_GENERICO, error: errMsg, idempotency_key: idempotencyKey };
  }
}

export async function anularFacturaImprentaDigital(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  datos: {
    documento_id: number;
    tipo_documento?: "FACTURA" | "NOTA_CREDITO" | "NOTA_DEBITO";
    numero_documento: number | string;
    control_fiscal: string;
    motivo?: string;
  },
  fetchFn: typeof fetch = fetch
): Promise<{ ok: boolean; omitido?: boolean; pdf_url?: string | null; error?: string }> {
  const cfg = await leerConfigImprentaCompleta(db, env);
  if (!cfg.url || !cfg.clave_clara) return { ok: true, omitido: true };
  if (cfg.proveedor_tipo === PROVEEDOR_CG) {
    try {
      return await anularFacturaCg(db, env, cfg, datos, fetchFn);
    } catch (err) {
      console.error("[imprenta-cg] anularFacturaCg:", err);
      return { ok: false, error: `Error inesperado anulando en CG: ${String((err as Error)?.message || err).slice(0, 180)}` };
    }
  }
  if (cfg.proveedor_tipo === PROVEEDOR_TFHKA) {
    try {
      return await anularDocumentoTfhka(db, env, cfg, datos, fetchFn);
    } catch (err) {
      console.error("[imprenta-tfhka] anularDocumentoTfhka:", err);
      return { ok: false, error: `Error inesperado anulando en The Factory HKA: ${String((err as Error)?.message || err).slice(0, 180)}` };
    }
  }
  await registrarEnvioImprentaDb(db, {
    documento_id: datos.documento_id,
    proveedor: cfg.proveedor,
    proveedor_tipo: PROVEEDOR_GENERICO,
    ambiente: cfg.ambiente,
    tipo_documento: datos.tipo_documento || "FACTURA",
    numero_documento: typeof datos.numero_documento === "number" ? numeroDocumentoCg(datos.numero_documento) : String(datos.numero_documento),
    numero_serie: cfg.serie,
    control_fiscal: datos.control_fiscal,
    pdf_url: null,
    estado: "ANULADO_OK",
    ultimo_error: "",
    anulado_en: new Date().toISOString(),
  });
  return { ok: true, omitido: true };
}

// ---------------------------------------------------------------- Etapa 2: Orquestadores Imprenta para Retenciones y Guías + descarga PDF segura

export async function descargarPdfRemotoSeguro(
  pdfUrlRaw: string | null | undefined,
  filenameDefecto: string,
  fetchFn: typeof fetch = fetch
): Promise<{ ok: true; bytes: Uint8Array; filename: string } | { ok: false; status: number; error: string }> {
  const pdfSeguro = validarUrlPdfSegura(pdfUrlRaw);
  if (!pdfSeguro) {
    return { ok: false, status: 404, error: "Este documento no cuenta con un enlace PDF oficial remoto en la Imprenta Digital." };
  }
  let urlActual = pdfSeguro;
  let res: Response | null = null;
  for (let salto = 0; salto <= 3; salto++) {
    try {
      res = await fetchFn(urlActual, {
        method: "GET",
        headers: { Accept: "application/pdf,*/*" },
        redirect: "manual",
        signal: AbortSignal.timeout(12_000),
      });
    } catch (e) {
      return {
        ok: false,
        status: 502,
        error: `No se pudo conectar con la Imprenta Digital para descargar el PDF oficial (${String((e as Error)?.message || e).slice(0, 120)}).`,
      };
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc || salto === 3) {
        return { ok: false, status: 502, error: "La Imprenta Digital devolvió demasiadas redirecciones al descargar el PDF oficial." };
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
  if (!res) return { ok: false, status: 502, error: "Sin respuesta válida de la Imprenta Digital al descargar el PDF." };
  if (res.url && !validarUrlPdfSegura(res.url)) {
    return { ok: false, status: 502, error: "La redirección del PDF de la Imprenta Digital apunta a una URL no permitida." };
  }
  if (!res.ok) {
    return { ok: false, status: 502, error: `La Imprenta Digital respondió HTTP ${res.status} al descargar el PDF oficial.` };
  }
  const ct = String(res.headers.get("content-type") || "").toLowerCase();
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length < 32 || bytes.length > 8_000_000) {
    return { ok: false, status: 502, error: "El archivo devuelto por la Imprenta Digital tiene un tamaño inválido." };
  }
  const esPdf = bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
  if (!esPdf && !ct.includes("pdf")) {
    return { ok: false, status: 502, error: "La Imprenta Digital no devolvió un archivo PDF válido." };
  }
  return { ok: true, bytes, filename: filenameDefecto };
}

export async function emitirRetencionImprentaDigital(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  payload: PayloadRetencionImprenta,
  fetchFn: typeof fetch = fetch
): Promise<{
  ok: boolean;
  control_fiscal: string | null;
  fiscal_serial: string | null;
  pdf_url: string | null;
  proveedor: string;
  proveedor_tipo: TipoProveedorImprenta;
  error?: string;
}> {
  const cfg = await leerConfigImprentaCompleta(db, env);
  if (!cfg.url || !cfg.clave_clara) {
    return {
      ok: false,
      control_fiscal: null,
      fiscal_serial: null,
      pdf_url: null,
      proveedor: cfg.proveedor || "",
      proveedor_tipo: cfg.proveedor_tipo,
      error: "Falta configurar la API de Imprenta Digital en Ajustes → Medio de Facturación.",
    };
  }
  const fiscalSerial = ambitoFiscalImprenta(cfg);
  if (cfg.proveedor_tipo === PROVEEDOR_CG) {
    try {
      const r = await enviarRetencionCg(db, env, cfg, payload, fetchFn);
      return { ...r, fiscal_serial: r.ok ? fiscalSerial : null };
    } catch (err) {
      return {
        ok: false,
        control_fiscal: null,
        fiscal_serial: null,
        pdf_url: null,
        proveedor: cfg.proveedor || "CG La Imprenta Digital",
        proveedor_tipo: PROVEEDOR_CG,
        error: `Error inesperado con CG La Imprenta Digital: ${String((err as Error)?.message || err).slice(0, 180)}`,
      };
    }
  }
  if (cfg.proveedor_tipo === PROVEEDOR_TFHKA) {
    try {
      const r = await enviarRetencionTfhka(db, env, cfg, payload, fetchFn);
      return { ...r, fiscal_serial: r.ok ? fiscalSerial : null };
    } catch (err) {
      return {
        ok: false,
        control_fiscal: null,
        fiscal_serial: null,
        pdf_url: null,
        proveedor: cfg.proveedor || "The Factory HKA Venezuela",
        proveedor_tipo: PROVEEDOR_TFHKA,
        error: `Error inesperado con The Factory HKA: ${String((err as Error)?.message || err).slice(0, 180)}`,
      };
    }
  }
  try {
    const valUrl = validarUrlImprentaSegura(cfg.url);
    if (!valUrl.ok) {
      return { ok: false, control_fiscal: null, fiscal_serial: null, pdf_url: null, proveedor: cfg.proveedor, proveedor_tipo: PROVEEDOR_GENERICO, error: valUrl.error };
    }
    const r = await fetchFn(valUrl.url, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.clave_clara}`,
        "Idempotency-Key": `ret-${payload.retencion_id}-${payload.numero_comprobante}`,
      },
      body: JSON.stringify({ tipo: `RETENCION_${payload.tipo_retencion}`, retencion: payload }),
    });
    const j = (await r.json().catch(() => null)) as Record<string, any> | null;
    const ctrl = String(j?.control_fiscal ?? j?.numero_control ?? j?.control_number ?? "").trim().toUpperCase();
    if (!r.ok || !/^[0-9A-Z][0-9A-Z-]{0,29}$/.test(ctrl)) {
      return {
        ok: false,
        control_fiscal: null,
        fiscal_serial: null,
        pdf_url: null,
        proveedor: cfg.proveedor,
        proveedor_tipo: PROVEEDOR_GENERICO,
        error: String(j?.error || j?.message || `HTTP ${r.status}`).slice(0, 260),
      };
    }
    return {
      ok: true,
      control_fiscal: ctrl,
      fiscal_serial: fiscalSerial,
      pdf_url: validarUrlPdfSegura(j?.pdf_url ?? j?.url_pdf ?? j?.pdf ?? null),
      proveedor: cfg.proveedor,
      proveedor_tipo: PROVEEDOR_GENERICO,
    };
  } catch (err) {
    return {
      ok: false,
      control_fiscal: null,
      fiscal_serial: null,
      pdf_url: null,
      proveedor: cfg.proveedor,
      proveedor_tipo: PROVEEDOR_GENERICO,
      error: String((err as Error)?.message || err).slice(0, 180),
    };
  }
}

export async function anularRetencionImprentaDigital(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  datos: { retencion_id: number; tipo_retencion: "IVA" | "ISLR"; numero_comprobante: string; control_fiscal: string; motivo?: string },
  fetchFn: typeof fetch = fetch
): Promise<{ ok: boolean; omitido?: boolean; error?: string }> {
  const cfg = await leerConfigImprentaCompleta(db, env);
  if (!cfg.url || !cfg.clave_clara) return { ok: true, omitido: true };
  if (cfg.proveedor_tipo === PROVEEDOR_CG) {
    try {
      return await anularRetencionCg(db, env, cfg, datos, fetchFn);
    } catch (err) {
      return { ok: false, error: `Error anulando retención en CG: ${String((err as Error)?.message || err).slice(0, 180)}` };
    }
  }
  if (cfg.proveedor_tipo === PROVEEDOR_TFHKA) {
    try {
      return await anularDocumentoTfhka(
        db,
        env,
        cfg,
        {
          documento_id: datos.retencion_id,
          tipo_documento: datos.tipo_retencion === "ISLR" ? "RETENCION_ISLR" : "RETENCION_IVA",
          numero_documento: datos.numero_comprobante,
          control_fiscal: datos.control_fiscal,
          motivo: datos.motivo,
          registrar_envio: false,
        },
        fetchFn
      );
    } catch (err) {
      return { ok: false, error: `Error anulando retención en TFHKA: ${String((err as Error)?.message || err).slice(0, 180)}` };
    }
  }
  return { ok: true, omitido: true };
}

export async function emitirGuiaImprentaDigital(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  payload: PayloadGuiaImprenta,
  fetchFn: typeof fetch = fetch
): Promise<{
  ok: boolean;
  control_fiscal: string | null;
  fiscal_serial: string | null;
  pdf_url: string | null;
  proveedor: string;
  proveedor_tipo: TipoProveedorImprenta;
  error?: string;
}> {
  const cfg = await leerConfigImprentaCompleta(db, env);
  if (!cfg.url || !cfg.clave_clara) {
    return {
      ok: false,
      control_fiscal: null,
      fiscal_serial: null,
      pdf_url: null,
      proveedor: cfg.proveedor || "",
      proveedor_tipo: cfg.proveedor_tipo,
      error: "Falta configurar la API de Imprenta Digital en Ajustes → Medio de Facturación.",
    };
  }
  const fiscalSerial = ambitoFiscalImprenta(cfg);
  if (cfg.proveedor_tipo === PROVEEDOR_CG) {
    try {
      const r = await enviarGuiaOOrdenCg(db, env, cfg, payload, fetchFn);
      return { ...r, fiscal_serial: r.ok ? fiscalSerial : null };
    } catch (err) {
      return {
        ok: false,
        control_fiscal: null,
        fiscal_serial: null,
        pdf_url: null,
        proveedor: cfg.proveedor || "CG La Imprenta Digital",
        proveedor_tipo: PROVEEDOR_CG,
        error: `Error inesperado con CG La Imprenta Digital: ${String((err as Error)?.message || err).slice(0, 180)}`,
      };
    }
  }
  if (cfg.proveedor_tipo === PROVEEDOR_TFHKA) {
    try {
      const r = await enviarGuiaDespachoTfhka(db, env, cfg, payload, fetchFn);
      return { ...r, fiscal_serial: r.ok ? fiscalSerial : null };
    } catch (err) {
      return {
        ok: false,
        control_fiscal: null,
        fiscal_serial: null,
        pdf_url: null,
        proveedor: cfg.proveedor || "The Factory HKA Venezuela",
        proveedor_tipo: PROVEEDOR_TFHKA,
        error: `Error inesperado con The Factory HKA: ${String((err as Error)?.message || err).slice(0, 180)}`,
      };
    }
  }
  try {
    const valUrl = validarUrlImprentaSegura(cfg.url);
    if (!valUrl.ok) {
      return { ok: false, control_fiscal: null, fiscal_serial: null, pdf_url: null, proveedor: cfg.proveedor, proveedor_tipo: PROVEEDOR_GENERICO, error: valUrl.error };
    }
    const r = await fetchFn(valUrl.url, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.clave_clara}`,
        "Idempotency-Key": `guia-${payload.guia_id}-${payload.numero}`,
      },
      body: JSON.stringify({ tipo: payload.tipo, guia: payload }),
    });
    const j = (await r.json().catch(() => null)) as Record<string, any> | null;
    const ctrl = String(j?.control_fiscal ?? j?.numero_control ?? j?.control_number ?? "").trim().toUpperCase();
    if (!r.ok || !/^[0-9A-Z][0-9A-Z-]{0,29}$/.test(ctrl)) {
      return {
        ok: false,
        control_fiscal: null,
        fiscal_serial: null,
        pdf_url: null,
        proveedor: cfg.proveedor,
        proveedor_tipo: PROVEEDOR_GENERICO,
        error: String(j?.error || j?.message || `HTTP ${r.status}`).slice(0, 260),
      };
    }
    return {
      ok: true,
      control_fiscal: ctrl,
      fiscal_serial: fiscalSerial,
      pdf_url: validarUrlPdfSegura(j?.pdf_url ?? j?.url_pdf ?? j?.pdf ?? null),
      proveedor: cfg.proveedor,
      proveedor_tipo: PROVEEDOR_GENERICO,
    };
  } catch (err) {
    return {
      ok: false,
      control_fiscal: null,
      fiscal_serial: null,
      pdf_url: null,
      proveedor: cfg.proveedor,
      proveedor_tipo: PROVEEDOR_GENERICO,
      error: String((err as Error)?.message || err).slice(0, 180),
    };
  }
}

export async function anularGuiaImprentaDigital(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  datos: { guia_id: number; numero: number | string; control_fiscal: string; motivo?: string },
  fetchFn: typeof fetch = fetch
): Promise<{ ok: boolean; omitido?: boolean; error?: string }> {
  const cfg = await leerConfigImprentaCompleta(db, env);
  if (!cfg.url || !cfg.clave_clara) return { ok: true, omitido: true };
  if (cfg.proveedor_tipo === PROVEEDOR_CG) {
    try {
      return await anularGuiaCg(db, env, cfg, { numero_documento: datos.numero, control_fiscal: datos.control_fiscal }, fetchFn);
    } catch (err) {
      return { ok: false, error: `Error anulando guía en CG: ${String((err as Error)?.message || err).slice(0, 180)}` };
    }
  }
  if (cfg.proveedor_tipo === PROVEEDOR_TFHKA) {
    try {
      return await anularDocumentoTfhka(
        db,
        env,
        cfg,
        {
          documento_id: datos.guia_id,
          tipo_documento: "GUIA_DESPACHO",
          numero_documento: datos.numero,
          control_fiscal: datos.control_fiscal,
          motivo: datos.motivo,
          registrar_envio: false,
        },
        fetchFn
      );
    } catch (err) {
      return { ok: false, error: `Error anulando guía en TFHKA: ${String((err as Error)?.message || err).slice(0, 180)}` };
    }
  }
  return { ok: true, omitido: true };
}

export async function obtenerPdfOficialPorUrlOImprenta(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  params: {
    tipo_documento: "GUIA_DESPACHO" | "RETENCION_IVA" | "RETENCION_ISLR";
    numero_documento: number | string;
    pdf_url: string | null | undefined;
    proveedor_tipo?: string | null;
    filenameDefecto: string;
  },
  fetchFn: typeof fetch = fetch
): Promise<{ ok: true; bytes: Uint8Array; filename: string } | { ok: false; status: number; error: string }> {
  const cfg = await leerConfigImprentaCompleta(db, env);
  const esTfhka = params.proveedor_tipo === PROVEEDOR_TFHKA || (!params.proveedor_tipo && cfg.proveedor_tipo === PROVEEDOR_TFHKA);
  if (esTfhka) {
    const res = await descargarPdfTfhka(
      db,
      env,
      cfg,
      { tipo_documento: params.tipo_documento, numero_documento: params.numero_documento, serie: cfg.serie },
      fetchFn
    );
    if (!res.ok) return { ok: false, status: 502, error: res.error };
    return { ok: true, bytes: res.bytes, filename: params.filenameDefecto };
  }
  return descargarPdfRemotoSeguro(params.pdf_url, params.filenameDefecto, fetchFn);
}

sistema.get("/imprenta", async (c) => c.json({ ok: true, ...(await leerImprenta(c.env.DB, c.env as unknown as Record<string, unknown>)) }));

sistema.get("/imprenta/estado", async (c) => {
  const db = c.env.DB, envObj = c.env as unknown as Record<string, unknown>;
  const estado = await normalizarResumenImprenta(db, await obtenerResumenImprenta(db, envObj, fechaCaracas(), { incluirHistorial: true }));
  return c.json({ ok: true, ...estado });
});

async function verificarClaveOperador(
  rawDb: D1Database,
  db: D1Database,
  yo: { id: number; email: string; rol: string },
  envObj: Record<string, unknown>,
  password: string
): Promise<boolean> {
  if (esSuperAdmin(yo.rol, yo.email, envObj)) {
    const emailLow = String(yo.email || "").trim().toLowerCase();
    const filaRaw = emailLow
      ? await rawDb
          .prepare(`SELECT password_hash FROM usuarios WHERE lower(email) = ? AND activo = 1 LIMIT 1`)
          .bind(emailLow)
          .first<{ password_hash: string }>()
          .catch(() => null)
      : null;
    if (filaRaw?.password_hash) {
      return verificarClave(password, filaRaw.password_hash, envObj);
    }
  }
  const filaLocal = await db
    .prepare(`SELECT password_hash FROM usuarios WHERE id = ? AND activo = 1`)
    .bind(yo.id)
    .first<{ password_hash: string }>()
    .catch(() => null);
  return Boolean(filaLocal?.password_hash && (await verificarClave(password, filaLocal.password_hash, envObj)));
}

sistema.post("/imprenta", async (c) => {
  const db = c.env.DB, rawDb = c.get("rawDb") || db, b = await leerJson(c), yo = c.get("usuario"), envObj = c.env as unknown as Record<string, unknown>;
  if (b.confirmo !== true && b.confirmo !== "on" && b.confirmo !== 1) {
    return falla(c, 400, "Marca la casilla «Estoy seguro» para guardar la configuración de la API de Imprenta Digital.");
  }
  if (!(await verificarClaveOperador(rawDb, db, yo, envObj, String(b.password ?? "")))) return falla(c, 400, "La contraseña no es correcta.");

  const provTipoRaw = texto(b.proveedor_tipo, 24).toUpperCase();
  const proveedorTxt = texto(b.proveedor, 60);
  const urlRaw = texto(b.url, 200);
  const provTipo: TipoProveedorImprenta =
    provTipoRaw === PROVEEDOR_CG || (!provTipoRaw && /cg\s*imprenta|cgimprenta\.digital/i.test(`${proveedorTxt} ${urlRaw}`))
      ? PROVEEDOR_CG
      : provTipoRaw === PROVEEDOR_TFHKA ||
          (!provTipoRaw && /thefactoryhka\.com\.ve/i.test(urlRaw))
        ? PROVEEDOR_TFHKA
        : PROVEEDOR_GENERICO;

  const proveedor =
    proveedorTxt ||
    (provTipo === PROVEEDOR_CG
      ? "CG La Imprenta Digital, C.A."
      : provTipo === PROVEEDOR_TFHKA
        ? "The Factory HKA Venezuela, C.A."
        : "");
  if (proveedor.length < 2) return falla(c, 400, "Escribe el nombre de tu imprenta digital.");

  const valUrl = validarUrlImprentaSegura(urlRaw);
  if (!valUrl.ok) return falla(c, 400, valUrl.error);
  const urlFinal =
    provTipo === PROVEEDOR_CG
      ? normalizarHostCg(valUrl.url)
      : provTipo === PROVEEDOR_TFHKA
        ? normalizarHostTfhka(valUrl.url)
        : valUrl.url;

  const ambiente = texto(b.ambiente, 12).toUpperCase();
  if (!["PRUEBAS", "PRODUCCION"].includes(ambiente)) return falla(c, 400, "Elige el ambiente: pruebas o producción.");
  const coh = validarCoherenciaAmbienteUrlImprenta(provTipo, ambiente, urlFinal);
  if (!coh.ok) return falla(c, 400, coh.error);

  const cfgPrevia = await leerConfigImprentaCompleta(db, envObj).catch(() => null);
  const usuarioRaw = texto(b.usuario, 100);
  const usuarioApi =
    provTipo === PROVEEDOR_CG || provTipo === PROVEEDOR_TFHKA
      ? usuarioRaw.replace(/[\s\u200B-\u200D\uFEFF]+/g, "")
      : usuarioRaw;
  if ((provTipo === PROVEEDOR_CG || provTipo === PROVEEDOR_TFHKA) && !usuarioApi) {
    return falla(c, 400, `Indica el usuario de tu cuenta API en ${provTipo === PROVEEDOR_TFHKA ? "The Factory HKA" : "CG La Imprenta Digital"}.`);
  }
  const serie =
    provTipo === PROVEEDOR_TFHKA
      ? texto(b.serie, 10).toUpperCase().replace(/[^A-Z0-9_-]/g, "")
      : (texto(b.serie, 5) || "A").toUpperCase().replace(/[^A-Z0-9]/g, "") || "A";
  const sucursal =
    provTipo === PROVEEDOR_CG
      ? limpiarSucursalCg(b.sucursal)
      : texto(b.sucursal, 10).replace(/[^A-Za-z0-9_-]/g, "");
  const reservarPrevio =
    b.reservar_previo === true || b.reservar_previo === 1 || b.reservar_previo === "1" || b.reservar_previo === "on"
      ? "1"
      : "0";

  // Limpiar solo saltos de línea / caracteres invisibles de copiado móvil preservando símbolos finales como '-'
  const claveNueva = String(b.clave ?? "").replace(/[\r\n\u200B-\u200D\uFEFF]+/g, "").trim().slice(0, 200);
  const cambioDeProveedor = Boolean(cfgPrevia && cfgPrevia.clave_configurada && cfgPrevia.proveedor_tipo !== provTipo);
  if (cambioDeProveedor && !claveNueva) {
    return falla(
      c,
      400,
      `Cambiaste el proveedor de Imprenta Digital (${cfgPrevia!.proveedor_tipo} → ${provTipo}). Debes escribir la clave/contraseña API exclusiva de ${proveedor} para no mezclar claves entre proveedores.`
    );
  }
  const previa = (await db.prepare(`SELECT valor FROM integraciones WHERE clave = 'imprenta_clave'`).first<{ valor: string }>())?.valor;
  if (!claveNueva && !previa) return falla(c, 400, "Escribe la clave (contraseña API o token) de tu imprenta.");

  const inqCod = c.get("inquilinoCodigo") || "principal";
  const esSuper = esSuperAdmin(yo.rol, yo.email, envObj);
  const claveEfectiva = claveNueva || (!cambioDeProveedor ? cfgPrevia?.clave_clara || "" : "");
  const unicRes = await verificarYReservarUnicidadImprenta(rawDb, envObj, {
    inquilinoCodigo: inqCod,
    proveedorTipo: provTipo,
    url: urlFinal,
    usuario: usuarioApi,
    claveClara: claveEfectiva,
    esSuper,
  });
  if (!unicRes.ok) {
    await auditarPlataforma(c, "IMPRENTA_CREDENCIAL_DUPLICADA", `${inqCod} (${esSuper ? "SUPER_ADMIN" : yo.rol}): ${unicRes.detalle_super}`).catch(() => {});
    return falla(c, 409, unicRes.error);
  }

  // Datos opcionales del Plan contratado y Fecha pagada
  const tienePlanEnBody =
    b.plan_cupo_total !== undefined ||
    b.plan_nombre !== undefined ||
    b.plan_fecha_pago !== undefined ||
    b.plan_fecha_vence !== undefined ||
    b.plan_consumo_previo !== undefined ||
    b.plan_nota !== undefined;

  const planNombre = texto(b.plan_nombre, 80);
  const planCupo = b.plan_cupo_total !== undefined && b.plan_cupo_total !== "" ? Math.trunc(Number(b.plan_cupo_total)) : null;
  if (planCupo !== null && (!Number.isFinite(planCupo) || planCupo < 0 || planCupo > 10_000_000)) {
    return falla(c, 400, "El cupo contratado debe ser un número entero mayor o igual a 0.");
  }
  const planPrevio = b.plan_consumo_previo !== undefined && b.plan_consumo_previo !== "" ? Math.trunc(Number(b.plan_consumo_previo)) : null;
  if (planPrevio !== null && (!Number.isFinite(planPrevio) || planPrevio < 0 || planPrevio > 10_000_000)) {
    return falla(c, 400, "El consumo previo debe ser un número entero mayor o igual a 0.");
  }
  const planFechaPago = texto(b.plan_fecha_pago, 10);
  if (planFechaPago && !/^\d{4}-\d{2}-\d{2}$/.test(planFechaPago)) {
    return falla(c, 400, "La fecha pagada del plan debe tener formato AAAA-MM-DD.");
  }
  const planFechaVence = texto(b.plan_fecha_vence, 10);
  if (planFechaVence && !/^\d{4}-\d{2}-\d{2}$/.test(planFechaVence)) {
    return falla(c, 400, "La fecha de vigencia/renovación debe tener formato AAAA-MM-DD.");
  }
  const planNota = texto(b.plan_nota, 200);

  const ahoraIso = new Date().toISOString();
  const pares: [string, string][] = [
    ["imprenta_proveedor_tipo", provTipo],
    ["imprenta_proveedor", proveedor],
    ["imprenta_url", urlFinal],
    ["imprenta_usuario", usuarioApi],
    ["imprenta_ambiente", ambiente],
    ["imprenta_serie", serie],
    ["imprenta_sucursal", sucursal],
    ["imprenta_reservar_previo", reservarPrevio],
  ];
  if (claveNueva) {
    pares.push(["imprenta_clave", await cifrarSecreto(claveNueva, envObj)]);
  }
  if (tienePlanEnBody) {
    if (b.plan_nombre !== undefined) pares.push(["imprenta_plan_nombre", planNombre]);
    if (planCupo !== null) pares.push(["imprenta_plan_cupo_total", String(planCupo)]);
    if (b.plan_fecha_pago !== undefined) pares.push(["imprenta_plan_fecha_pago", planFechaPago]);
    if (b.plan_fecha_vence !== undefined) pares.push(["imprenta_plan_fecha_vence", planFechaVence]);
    if (planPrevio !== null) pares.push(["imprenta_plan_consumo_previo", String(planPrevio)]);
    if (b.plan_nota !== undefined) pares.push(["imprenta_plan_nota", planNota]);
  }

  const pasos: D1PreparedStatement[] = pares.map(([k, val]) =>
    db
      .prepare(
        `INSERT INTO integraciones (clave, valor, actualizado_en) VALUES (?, ?, ?)
         ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`
      )
      .bind(k, val, ahoraIso)
  );
  // Al cambiar credenciales/URL invalidamos los JWT cacheados (CG y TFHKA) y el snapshot de cupo HKA;
  // si cambió de proveedor (ej. CG -> HKA), limpiamos también el snapshot de conciliación del proveedor anterior.
  const clavesBorrar = [
    "imprenta_cg_jwt",
    "imprenta_cg_jwt_exp",
    "imprenta_cg_jwt_host",
    "imprenta_cg_jwt_user",
    "imprenta_tfhka_jwt",
    "imprenta_tfhka_jwt_exp",
    "imprenta_tfhka_jwt_host",
    "imprenta_tfhka_jwt_user",
    "imprenta_tfhka_api_prefix",
    "imprenta_tfhka_numeraciones_json",
    ...(cfgPrevia && cfgPrevia.proveedor_tipo !== provTipo ? ["imprenta_ultima_conciliacion_json"] : []),
  ];
  pasos.push(
    db.prepare(`DELETE FROM integraciones WHERE clave IN (${clavesBorrar.map(() => "?").join(",")})`).bind(...clavesBorrar)
  );
  await db.batch(pasos);

  // Si es la primera vez que se registra un cupo > 0, dejar constancia en el historial de recargas
  if (planCupo !== null && planCupo > 0) {
    const yaRec = await db.prepare(`SELECT COUNT(*) AS n FROM imprenta_plan_recargas`).first<{ n: number }>().catch(() => ({ n: 1 }));
    if ((yaRec?.n ?? 0) === 0) {
      await db
        .prepare(
          `INSERT INTO imprenta_plan_recargas (plan_nombre, cantidad_numeros, fecha_pago, fecha_vence, monto_usd_centavos, referencia, nota, registrado_por, creado_en)
           VALUES (?, ?, ?, ?, 0, 'PLAN-INICIAL', ?, ?, ?)`
        )
        .bind(planNombre || `Lote ${planCupo} números`, planCupo, planFechaPago || fechaCaracas(), planFechaVence || null, planNota, yo.id, ahoraIso)
        .run()
        .catch(() => {});
    }
  }

  await auditar(c, yo.id, "IMPRENTA_CONFIG", `${provTipo}:${proveedor} ${ambiente} serie=${serie || "(vacía)"}${planCupo !== null ? ` cupo=${planCupo}` : ""}${claveNueva ? " (clave nueva)" : ""}`);
  const estado = await obtenerResumenImprenta(db, envObj, fechaCaracas(), { incluirHistorial: true });
  return c.json({ ok: true, ...(await leerImprenta(db, envObj)), imprenta_estado: estado });
});

sistema.post("/imprenta/recarga", async (c) => {
  const db = c.env.DB, rawDb = c.get("rawDb") || db, b = await leerJson(c), yo = c.get("usuario"), envObj = c.env as unknown as Record<string, unknown>;
  if (b.confirmo !== true && b.confirmo !== "on" && b.confirmo !== 1) {
    return falla(c, 400, "Marca la casilla de confirmación para registrar la recarga de lote.");
  }
  if (!(await verificarClaveOperador(rawDb, db, yo, envObj, String(b.password ?? "")))) return falla(c, 400, "La contraseña no es correcta.");

  const cantidad = Math.trunc(Number(b.cantidad_numeros));
  if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > 10_000_000) {
    return falla(c, 400, "Indica la cantidad de números de control comprados (mínimo 1).");
  }
  const planNombre = texto(b.plan_nombre, 80) || `Recarga +${cantidad} números`;
  const fechaPago = texto(b.fecha_pago, 10) || fechaCaracas();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaPago)) return falla(c, 400, "La fecha pagada debe tener formato AAAA-MM-DD.");
  const fechaVence = texto(b.fecha_vence, 10);
  if (fechaVence && !/^\d{4}-\d{2}-\d{2}$/.test(fechaVence)) return falla(c, 400, "La fecha de vigencia debe tener formato AAAA-MM-DD.");
  const referencia = texto(b.referencia, 60);
  const nota = texto(b.nota, 200);
  const montoCent = Math.max(0, Math.round(Number(b.monto_usd_centavos ?? 0) || 0));

  const cfgActual = await leerConfigImprentaCompleta(db, envObj);
  const nuevoCupo = cfgActual.plan_cupo_total + cantidad;
  const ahoraIso = new Date().toISOString();

  const pasos: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO imprenta_plan_recargas (plan_nombre, cantidad_numeros, fecha_pago, fecha_vence, monto_usd_centavos, referencia, nota, registrado_por, creado_en)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(planNombre, cantidad, fechaPago, fechaVence || null, montoCent, referencia, nota, yo.id, ahoraIso),
    db
      .prepare(`INSERT INTO integraciones (clave, valor, actualizado_en) VALUES ('imprenta_plan_cupo_total', ?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`)
      .bind(String(nuevoCupo), ahoraIso),
    db
      .prepare(`INSERT INTO integraciones (clave, valor, actualizado_en) VALUES ('imprenta_plan_nombre', ?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`)
      .bind(planNombre, ahoraIso),
    db
      .prepare(`INSERT INTO integraciones (clave, valor, actualizado_en) VALUES ('imprenta_plan_fecha_pago', ?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`)
      .bind(fechaPago, ahoraIso),
  ];
  if (fechaVence) {
    pasos.push(
      db
        .prepare(`INSERT INTO integraciones (clave, valor, actualizado_en) VALUES ('imprenta_plan_fecha_vence', ?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`)
        .bind(fechaVence, ahoraIso)
    );
  }
  await db.batch(pasos);
  await auditar(c, yo.id, "IMPRENTA_RECARGA", `+${cantidad} (total=${nuevoCupo}) plan=${planNombre} pago=${fechaPago}`);
  const estado = await obtenerResumenImprenta(db, envObj, fechaCaracas(), { incluirHistorial: true });
  return c.json({ ok: true, nuevo_cupo: nuevoCupo, imprenta_estado: estado });
});

function crearDbSoloLecturaImprenta(db: D1Database): D1Database {
  const cacheMemoria = new Map<string, string>();
  const extraerClavesImprenta = (sql: string, args: unknown[]): string[] => {
    const claves = new Set<string>();
    const re = /'(imprenta_(?:cg|tfhka)_[a-z0-9_]+)'/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(sql)) !== null) claves.add(m[1]);
    for (const a of args) {
      if (typeof a === "string" && /^imprenta_(?:cg|tfhka)_[a-z0-9_]+$/i.test(a)) claves.add(a);
    }
    return [...claves];
  };
  const registrarEscrituraEnRam = (sql: string, args: unknown[]) => {
    const norm = String(sql || "").trim();
    if (/^INSERT\b/i.test(norm) && /\bintegraciones\b/i.test(norm)) {
      const mLit = /VALUES\s*\(\s*'(imprenta_(?:cg|tfhka)_[a-z0-9_]+)'/i.exec(norm);
      if (mLit && args.length >= 1) {
        cacheMemoria.set(mLit[1], String(args[0] ?? ""));
      } else if (/VALUES\s*\(\s*\?/i.test(norm) && typeof args[0] === "string" && /^imprenta_(?:cg|tfhka)_/i.test(args[0])) {
        cacheMemoria.set(args[0], String(args[1] ?? ""));
      }
    } else if (/^DELETE\b/i.test(norm) && /\bintegraciones\b/i.test(norm)) {
      for (const k of extraerClavesImprenta(norm, args)) cacheMemoria.delete(k);
    }
  };
  const leerCacheImprenta = (sql: string, args: unknown[]): Array<{ clave: string; valor: string }> | null => {
    const norm = String(sql || "").trim();
    if (!/^SELECT\b/i.test(norm)) return null;
    if (!/imprenta_(?:cg|tfhka)_/i.test(norm) && !args.some((a) => typeof a === "string" && /imprenta_(?:cg|tfhka)_/i.test(a))) {
      return null;
    }
    const claves = extraerClavesImprenta(norm, args);
    const filas: Array<{ clave: string; valor: string }> = [];
    for (const k of claves) {
      if (cacheMemoria.has(k)) filas.push({ clave: k, valor: cacheMemoria.get(k)! });
    }
    return filas;
  };
  const esSoloLecturaReal = (sql: string) => /^SELECT\b/i.test(String(sql || "").trim());
  const envolverStmt = (sql: string, args: unknown[] = []) => {
    const stmt: D1PreparedStatement = {
      bind(...params: unknown[]) {
        return envolverStmt(sql, params);
      },
      async first<T = unknown>(col?: string): Promise<T | null> {
        const hit = leerCacheImprenta(sql, args);
        if (hit !== null) {
          const fila = hit[0] ?? null;
          if (!fila) return null;
          return (col !== undefined ? (fila as Record<string, unknown>)[col] : fila) as T;
        }
        if (!esSoloLecturaReal(sql)) {
          registrarEscrituraEnRam(sql, args);
          return null;
        }
        const real = db.prepare(sql).bind(...args);
        return col !== undefined ? real.first<T>(col) : real.first<T>();
      },
      async all<T = unknown>() {
        const hit = leerCacheImprenta(sql, args);
        if (hit !== null) {
          return { results: hit as unknown as T[], success: true, meta: { duration: 0 } as any };
        }
        if (!esSoloLecturaReal(sql)) {
          registrarEscrituraEnRam(sql, args);
          return { results: [] as T[], success: true, meta: { changes: 0, last_row_id: 0, duration: 0 } as any };
        }
        return db.prepare(sql).bind(...args).all<T>();
      },
      async run() {
        if (!esSoloLecturaReal(sql)) {
          registrarEscrituraEnRam(sql, args);
          return { success: true, meta: { changes: 0, last_row_id: 0, duration: 0 } as any, results: [] };
        }
        const hit = leerCacheImprenta(sql, args);
        if (hit !== null) {
          return { success: true, meta: { changes: 0, last_row_id: 0, duration: 0 } as any, results: hit };
        }
        return db.prepare(sql).bind(...args).run();
      },
      async raw<T = unknown[]>() {
        const hit = leerCacheImprenta(sql, args);
        if (hit !== null) return hit.map((r) => [r.clave, r.valor]) as unknown as T[];
        if (!esSoloLecturaReal(sql)) {
          registrarEscrituraEnRam(sql, args);
          return [] as T[];
        }
        return (db.prepare(sql).bind(...args) as any).raw() as Promise<T[]>;
      },
    } as unknown as D1PreparedStatement;
    return stmt;
  };
  return {
    prepare(sql: string) {
      return envolverStmt(sql);
    },
    async batch<T = unknown>(stmts: D1PreparedStatement[]) {
      const salida = [];
      for (const s of stmts) salida.push(await s.all<T>());
      return salida;
    },
    async exec() {
      return { count: 0, duration: 0 };
    },
    async dump() {
      return new ArrayBuffer(0);
    },
  } as unknown as D1Database;
}

sistema.post("/imprenta/probar", async (c) => {
  const db = c.env.DB, envObj = c.env as unknown as Record<string, unknown>;
  const b = await leerJson(c).catch(() => ({} as Record<string, unknown>));
  const cfgGuardada = await leerConfigImprentaCompleta(db, envObj);

  const hayOverrideForm = Boolean(
    b &&
      (b.url !== undefined ||
        b.usuario !== undefined ||
        b.clave !== undefined ||
        b.ambiente !== undefined ||
        b.proveedor_tipo !== undefined)
  );

  let cfg = cfgGuardada;
  let dbPrueba: D1Database = db;

  if (hayOverrideForm) {
    const provTipoRaw = texto(b.proveedor_tipo, 24).toUpperCase();
    const provTxt = texto(b.proveedor, 60);
    const urlBruta = b.url !== undefined ? texto(b.url, 200) : cfgGuardada.url;
    const provTipo: TipoProveedorImprenta =
      provTipoRaw === PROVEEDOR_CG || (!provTipoRaw && /cg\s*imprenta|cgimprenta\.digital/i.test(`${provTxt} ${urlBruta}`))
        ? PROVEEDOR_CG
        : provTipoRaw === PROVEEDOR_TFHKA || (!provTipoRaw && /thefactoryhka\.com\.ve/i.test(urlBruta))
          ? PROVEEDOR_TFHKA
          : provTipoRaw === PROVEEDOR_GENERICO
            ? PROVEEDOR_GENERICO
            : cfgGuardada.proveedor_tipo;

    const valUrl = validarUrlImprentaSegura(urlBruta);
    if (!valUrl.ok) return falla(c, 400, valUrl.error);
    const urlFinal =
      provTipo === PROVEEDOR_CG
        ? normalizarHostCg(valUrl.url)
        : provTipo === PROVEEDOR_TFHKA
          ? normalizarHostTfhka(valUrl.url)
          : valUrl.url;

    const ambRaw = b.ambiente !== undefined ? texto(b.ambiente, 12).toUpperCase() : "";
    const ambiente: "PRUEBAS" | "PRODUCCION" =
      ambRaw === "PRUEBAS" ? "PRUEBAS" : ambRaw === "PRODUCCION" ? "PRODUCCION" : cfgGuardada.url ? cfgGuardada.ambiente : "PRODUCCION";

    const coh = validarCoherenciaAmbienteUrlImprenta(provTipo, ambiente, urlFinal);
    if (!coh.ok) return falla(c, 400, coh.error);

    const usuarioRaw = b.usuario !== undefined ? texto(b.usuario, 100) : cfgGuardada.usuario;
    const usuarioApi =
      provTipo === PROVEEDOR_CG || provTipo === PROVEEDOR_TFHKA
        ? usuarioRaw.replace(/[\s\u200B-\u200D\uFEFF]+/g, "")
        : usuarioRaw;
    if ((provTipo === PROVEEDOR_CG || provTipo === PROVEEDOR_TFHKA) && !usuarioApi) {
      return falla(c, 400, `Indica el usuario de tu cuenta API en ${provTipo === PROVEEDOR_TFHKA ? "The Factory HKA" : "CG La Imprenta Digital"}.`);
    }

    const permiteClaveGuardada = b.usar_clave_guardada !== false && b.usar_clave_guardada !== "false";
    const claveNueva = String(b.clave ?? "").replace(/[\r\n\u200B-\u200D\uFEFF]+/g, "").trim().slice(0, 200);
    let claveUsar = claveNueva;
    if (!claveUsar) {
      const hostGuardado = (() => {
        try { return cfgGuardada.url ? new URL(cfgGuardada.url).hostname.toLowerCase() : ""; } catch { return ""; }
      })();
      const hostNuevo = (() => {
        try { return new URL(urlFinal).hostname.toLowerCase(); } catch { return ""; }
      })();
      const usuarioGuardado = String(cfgGuardada.usuario || "").trim();
      const mismoUsuario =
        provTipo === PROVEEDOR_CG || provTipo === PROVEEDOR_TFHKA
          ? Boolean(usuarioGuardado && usuarioApi.toLowerCase() === usuarioGuardado.toLowerCase())
          : usuarioApi === usuarioGuardado;
      const mismoDestino = Boolean(
        permiteClaveGuardada &&
          cfgGuardada.proveedor_tipo === provTipo &&
          hostGuardado &&
          hostGuardado === hostNuevo &&
          mismoUsuario
      );
      if (mismoDestino && cfgGuardada.clave_clara) {
        claveUsar = cfgGuardada.clave_clara;
      } else {
        return falla(c, 400, "Escribe la contraseña o clave API para probar la conexión con esa URL o usuario.");
      }
    }

    const proveedorNombre =
      provTxt ||
      (provTipo === PROVEEDOR_CG
        ? "CG La Imprenta Digital, C.A."
        : provTipo === PROVEEDOR_TFHKA
          ? "The Factory HKA Venezuela, C.A."
          : cfgGuardada.proveedor || "Imprenta Digital");

    cfg = {
      ...cfgGuardada,
      proveedor_tipo: provTipo,
      proveedor: proveedorNombre,
      url: urlFinal,
      usuario: usuarioApi,
      clave_clara: claveUsar,
      clave_configurada: true,
      ambiente,
      serie:
        b.serie !== undefined
          ? provTipo === PROVEEDOR_TFHKA
            ? texto(b.serie, 10).toUpperCase().replace(/[^A-Z0-9_-]/g, "")
            : (texto(b.serie, 5) || "A").toUpperCase().replace(/[^A-Z0-9]/g, "") || "A"
          : cfgGuardada.serie,
      sucursal:
        b.sucursal !== undefined
          ? provTipo === PROVEEDOR_CG
            ? limpiarSucursalCg(b.sucursal)
            : texto(b.sucursal, 10).replace(/[^A-Za-z0-9_-]/g, "")
          : cfgGuardada.sucursal,
    };
    dbPrueba = crearDbSoloLecturaImprenta(db);
  } else if (!cfg.url || !cfg.clave_clara) {
    return falla(c, 400, "Guarda primero las credenciales de tu Imprenta Digital o completa los campos antes de probar la conexión.");
  }

  if (cfg.proveedor_tipo === PROVEEDOR_TFHKA) {
    const res = await probarConexionTfhka(dbPrueba, envObj, cfg);
    if (!res.ok) return falla(c, 502, res.error || "No se pudo validar la conexión con The Factory HKA.");
    await auditar(c, c.get("usuario").id, "IMPRENTA_PROBAR", `TFHKA OK (${cfg.ambiente})${hayOverrideForm ? " [FORM]" : ""}`);
    const estado = hayOverrideForm ? undefined : await obtenerResumenImprenta(db, envObj, fechaCaracas(), { incluirHistorial: true });
    return c.json({
      ...res,
      ok: true,
      verificacion_en_vivo: true,
      proveedor_tipo: PROVEEDOR_TFHKA,
      ambiente: cfg.ambiente,
      url: res.host || cfg.url,
      sin_facturas_emitidas: true,
      solo_lectura: true,
      correlativos_consumidos: 0,
      endpoint_verificado: "ConsultaNumeraciones / ListadoAsignaciones",
      mensaje: `${res.mensaje || "Conexión verificada con The Factory HKA Venezuela."} Verificación de solo lectura: 0 facturas emitidas · 0 correlativos consumidos.`,
      ...(estado ? { imprenta_estado: estado } : {}),
    });
  }
  if (cfg.proveedor_tipo !== PROVEEDOR_CG) {
    return c.json({
      ok: true,
      verificacion_en_vivo: false,
      proveedor_tipo: cfg.proveedor_tipo,
      ambiente: cfg.ambiente,
      url: cfg.url,
      sin_facturas_emitidas: true,
      solo_lectura: true,
      correlativos_consumidos: 0,
      mensaje: `Parámetros válidos para proveedor genérico (${cfg.proveedor}) en ${cfg.ambiente}. Este conector no tiene endpoint estándar de verificación sin emitir; la prueba en vivo aplica a CG La Imprenta Digital y The Factory HKA Venezuela.`,
    });
  }
  const res = await probarConexionCg(dbPrueba, envObj, cfg);
  if (!res.ok) return falla(c, 502, res.error || "No se pudo validar la conexión con CG Imprenta Digital.");
  await auditar(c, c.get("usuario").id, "IMPRENTA_PROBAR", `CG OK (${cfg.ambiente})${hayOverrideForm ? " [FORM]" : ""}`);
  const estado = hayOverrideForm ? undefined : await obtenerResumenImprenta(db, envObj, fechaCaracas(), { incluirHistorial: true });
  return c.json({
    ...res,
    ok: true,
    verificacion_en_vivo: true,
    proveedor_tipo: PROVEEDOR_CG,
    ambiente: cfg.ambiente,
    url: res.host || cfg.url,
    sin_facturas_emitidas: true,
    solo_lectura: true,
    correlativos_consumidos: 0,
    endpoint_verificado: "api/Invoice/payments_methods",
    mensaje: `${res.mensaje || "Conexión verificada con CG Imprenta Digital."} Verificación de solo lectura: 0 facturas emitidas · 0 correlativos consumidos.`,
    ...(estado ? { imprenta_estado: estado } : {}),
  });
});

sistema.post("/imprenta/conciliar", async (c) => {
  const db = c.env.DB, b = await leerJson(c), envObj = c.env as unknown as Record<string, unknown>;
  const cfg = await leerConfigImprentaCompleta(db, envObj);
  if (!cfg.url || !cfg.clave_clara) {
    return falla(c, 400, "Configura primero tu API de Imprenta Digital.");
  }
  if (cfg.proveedor_tipo === PROVEEDOR_TFHKA) {
    const res = await conciliarDocumentosTfhka(db, envObj, cfg);
    if (!res.ok) return falla(c, 502, res.error || "No se pudo conciliar con The Factory HKA.");
    await auditar(c, c.get("usuario").id, "IMPRENTA_CONCILIAR", `TFHKA consultados=${res.consultados ?? 0} recuperados=${res.recuperados}`);
    const estado = await obtenerResumenImprenta(db, envObj, fechaCaracas(), { incluirHistorial: true });
    return c.json({ ok: true, conciliacion: res, imprenta_estado: estado });
  }
  if (cfg.proveedor_tipo !== PROVEEDOR_CG) {
    return falla(c, 400, "La conciliación automática contra servidores remotos está disponible para CG La Imprenta Digital y The Factory HKA Venezuela.");
  }
  const fechaInicio = texto(b.fechaInicio, 10);
  const fechaFin = texto(b.fechaFin, 10);
  const res = await conciliarDocumentosCg(db, envObj, cfg, { fechaInicio, fechaFin });
  if (!res.ok) return falla(c, 502, res.error || "No se pudo conciliar con CG Imprenta Digital.");
  await auditar(c, c.get("usuario").id, "IMPRENTA_CONCILIAR", `CG=${res.total_cg} local=${res.total_local} recuperados=${res.recuperados}`);
  const estado = await obtenerResumenImprenta(db, envObj, fechaCaracas(), { incluirHistorial: true });
  return c.json({ ok: true, conciliacion: res, imprenta_estado: estado });
});

sistema.post("/imprenta/numeraciones", async (c) => {
  const db = c.env.DB, envObj = c.env as unknown as Record<string, unknown>;
  const cfg = await leerConfigImprentaCompleta(db, envObj);
  if (!cfg.url || !cfg.clave_clara) {
    return falla(c, 400, "Configura primero tu API de Imprenta Digital.");
  }
  if (cfg.proveedor_tipo !== PROVEEDOR_TFHKA) {
    return c.json({
      ok: true,
      numeraciones: null,
      mensaje: "La consulta en línea de cupo (ConsultaNumeraciones) está disponible para The Factory HKA Venezuela. En CG La Imprenta Digital puedes ver el saldo en el módulo Indicadores de su portal.",
    });
  }
  const num = await consultarNumeracionesTfhka(db, envObj, cfg);
  if (!num.ok) return falla(c, 502, num.error || "No se pudo consultar el cupo de numeraciones en The Factory HKA.");
  const estado = await obtenerResumenImprenta(db, envObj, fechaCaracas(), { incluirHistorial: true });
  return c.json({ ok: true, numeraciones: num, imprenta_estado: estado });
});

sistema.post("/imprenta/certificar-tfhka", async (c) => {
  const db = c.env.DB, rawDb = c.get("rawDb") || db, b = await leerJson(c), yo = c.get("usuario"), envObj = c.env as unknown as Record<string, unknown>;
  if (!esSuperAdmin(yo.rol, yo.email, envObj)) {
    return falla(c, 403, "La Suite de Certificación de Imprenta Digital es exclusiva del Súper Administrador de la plataforma.");
  }
  if (b.confirmo !== true && b.confirmo !== "on" && b.confirmo !== 1) {
    return falla(c, 400, "Marca la casilla de confirmación para ejecutar la suite de certificación Demo en The Factory HKA.");
  }
  if (!(await verificarClaveOperador(rawDb, db, yo, envObj, String(b.password ?? "")))) {
    return falla(c, 400, "La contraseña no es correcta.");
  }

  const cfg = await leerConfigImprentaCompleta(db, envObj);
  if (cfg.proveedor_tipo !== PROVEEDOR_TFHKA) {
    return falla(c, 403, "La Suite de Certificación Demo aplica únicamente cuando el conector activo es The Factory HKA Venezuela.");
  }
  if (cfg.ambiente !== "PRUEBAS") {
    return falla(c, 403, "Bloqueado por seguridad fiscal: la Suite de Certificación The Factory HKA solo puede ejecutarse en ambiente PRUEBAS (Demo), jamás en PRODUCCION.");
  }
  if (!cfg.url || !cfg.usuario || !cfg.clave_clara) {
    return falla(c, 400, "Guarda primero las credenciales API de The Factory HKA Demo.");
  }

  const numInicio = Math.max(1, Math.min(99_999_000, Math.trunc(Number(b.numero_inicio ?? 100) || 100)));
  const incluirErrores = b.incluir_errores !== false;
  const perfil = await db
    .prepare(`SELECT rif, nombre_razon_social, email FROM perfil_emisor WHERE id = 1`)
    .first<{ rif: string; nombre_razon_social: string; email: string | null }>()
    .catch(() => null);

  const res = await ejecutarSuiteCertificacionTfhka(db, envObj, cfg, {
    numero_inicio: numInicio,
    rif_emisor: perfil?.rif,
    razon_emisor: perfil?.nombre_razon_social,
    email_prueba: texto(b.email_prueba, 120) || undefined,
    incluir_errores: incluirErrores,
  });

  if (res.error && !res.resultados) {
    return falla(c, 502, res.error);
  }
  await auditar(
    c,
    yo.id,
    "IMPRENTA_TFHKA_CERTIFICAR",
    `inicio=${numInicio} ok=${res.resumen?.aprobados ?? 0}+err=${res.resumen?.errores_controlados_ok ?? 0}/${res.resumen?.total ?? 0} fail=${res.resumen?.fallidos ?? 0}`
  );
  return c.json(res);
});

sistema.post("/imprenta/certificar-cg", async (c) => {
  const db = c.env.DB, rawDb = c.get("rawDb") || db, b = await leerJson(c), yo = c.get("usuario"), envObj = c.env as unknown as Record<string, unknown>;
  if (!esSuperAdmin(yo.rol, yo.email, envObj)) {
    return falla(c, 403, "La Suite de Certificación de Imprenta Digital es exclusiva del Súper Administrador de la plataforma.");
  }
  if (b.confirmo !== true && b.confirmo !== "on" && b.confirmo !== 1) {
    return falla(c, 400, "Marca la casilla de confirmación para ejecutar la suite de certificación en CG La Imprenta Digital (Calidad).");
  }
  if (!(await verificarClaveOperador(rawDb, db, yo, envObj, String(b.password ?? "")))) {
    return falla(c, 400, "La contraseña no es correcta.");
  }

  const cfg = await leerConfigImprentaCompleta(db, envObj);
  if (cfg.proveedor_tipo !== PROVEEDOR_CG) {
    return falla(c, 403, "La Suite de Certificación CG aplica únicamente cuando el conector activo es CG La Imprenta Digital.");
  }
  if (cfg.ambiente !== "PRUEBAS") {
    return falla(c, 403, "Bloqueado por seguridad fiscal: la Suite de Certificación CG solo puede ejecutarse en ambiente PRUEBAS (Calidad), jamás en PRODUCCION.");
  }
  if (!cfg.url || !cfg.usuario || !cfg.clave_clara) {
    return falla(c, 400, "Guarda primero las credenciales API de CG La Imprenta Digital (Calidad).");
  }

  const numInicio = Math.max(1, Math.min(99_999_000, Math.trunc(Number(b.numero_inicio ?? 100) || 100)));
  const incluirAnulacion = b.incluir_anulacion !== false;
  const incluirErrores = b.incluir_errores !== false;
  const perfil = await db
    .prepare(`SELECT rif, nombre_razon_social, email FROM perfil_emisor WHERE id = 1`)
    .first<{ rif: string; nombre_razon_social: string; email: string | null }>()
    .catch(() => null);

  const res = await ejecutarSuiteCertificacionCg(db, envObj, cfg, {
    numero_inicio: numInicio,
    rif_emisor: perfil?.rif,
    razon_emisor: perfil?.nombre_razon_social,
    email_prueba: texto(b.email_prueba, 120) || undefined,
    incluir_anulacion: incluirAnulacion,
    incluir_errores: incluirErrores,
  });

  if (res.error && !res.resultados) {
    return falla(c, 502, res.error);
  }
  await auditar(
    c,
    yo.id,
    "IMPRENTA_CG_CERTIFICAR",
    `inicio=${numInicio} ok=${res.resumen?.aprobados ?? 0}+err=${res.resumen?.errores_controlados_ok ?? 0}/${res.resumen?.total ?? 0} fail=${res.resumen?.fallidos ?? 0}`
  );
  return c.json(res);
});

// SERVICIO DE CORREO ELECTRÓNICO (Resend / Brevo) para enviar facturas a clientes y recuperación jerárquica de claves.
sistema.get("/correo", async (c) => {
  const db = c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  const [cfg, perfil] = await Promise.all([
    leerConfigCorreo(db, envObj),
    db.prepare(`SELECT nombre_razon_social, email FROM perfil_emisor WHERE id = 1`).first<{ nombre_razon_social: string; email: string | null }>().catch(() => null),
  ]);
  return c.json({
    ok: true,
    proveedor: cfg.proveedor,
    remitente: cfg.remitente,
    nombre_remitente: cfg.nombre_remitente,
    clave_configurada: !!cfg.clave,
    clave_final: cfg.clave ? cfg.clave.slice(-4) : "",
    modo_plataforma: cfg.modo_plataforma,
    proveedores_plataforma: cfg.proveedores_plataforma,
    remitente_plataforma: cfg.remitente_plataforma,
    nombre_plataforma: cfg.nombre_plataforma,
    negocio_nombre: perfil?.nombre_razon_social || "",
    reply_to: perfil?.email || "",
  });
});

sistema.post("/correo", async (c) => {
  const db = c.env.DB, rawDb = c.get("rawDb") || db, b = await leerJson(c), yo = c.get("usuario"), envObj = c.env as unknown as Record<string, unknown>;
  if (!esSuperAdmin(yo.rol, yo.email, envObj)) {
    return falla(c, 403, "El envío de correos es gestionado por FacturaYa Venezuela (Correo de Plataforma). No necesitas configurar API Keys propias.");
  }
  if (b.confirmo !== true && b.confirmo !== "on" && b.confirmo !== 1) {
    return falla(c, 400, "Marca la casilla «Estoy seguro» para guardar la configuración de la API de Correo.");
  }
  if (!(await verificarClaveOperador(rawDb, db, yo, envObj, String(b.password ?? "")))) return falla(c, 400, "La contraseña no es correcta.");
  const proveedor = texto(b.proveedor, 20).toUpperCase() === "BREVO" ? "BREVO" : "RESEND";
  const remitente = texto(b.remitente, 120).toLowerCase();
  const nombre_remitente = texto(b.nombre_remitente, 80);
  const clave = texto(b.clave, 200);
  if (!EMAIL.test(remitente)) return falla(c, 400, "Escribe un correo remitente válido (ejemplo: facturacion@tudominio.com o onboarding@resend.dev).");
  const previa = (await db.prepare(`SELECT valor FROM integraciones WHERE clave = 'correo_clave'`).first<{ valor: string }>())?.valor;
  if (!clave && !previa) return falla(c, 400, `Escribe la API Key de ${proveedor}.`);
  const ahora = new Date().toISOString();
  const pares: [string, string][] = [
    ["correo_proveedor", proveedor],
    ["correo_remitente", remitente],
    ["correo_nombre_remitente", nombre_remitente],
  ];
  if (clave) pares.push(["correo_clave", await cifrarSecreto(clave, envObj)]);
  await db.batch(
    pares.map(([k, val]) =>
      db.prepare(`INSERT INTO integraciones (clave, valor, actualizado_en) VALUES (?, ?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`).bind(k, val, ahora)
    )
  );
  await auditar(c, yo.id, "CORREO_CONFIG", `${proveedor} <${remitente}>${clave ? " (API key actualizada)" : ""}`);
  const cfg = await leerConfigCorreo(db, envObj);
  return c.json({ ok: true, proveedor: cfg.proveedor, remitente: cfg.remitente, nombre_remitente: cfg.nombre_remitente, clave_configurada: !!cfg.clave, clave_final: cfg.clave ? cfg.clave.slice(-4) : "" });
});

sistema.post("/correo/probar", async (c) => {
  const db = c.env.DB, b = await leerJson(c), yo = c.get("usuario");
  const envObj = c.env as unknown as Record<string, unknown>;
  const inqCod = c.get("inquilinoCodigo") || "principal";
  const emailSuper = emailSuperAdminConfig(envObj);
  const pedido = texto(b.para, 120).toLowerCase();

  let destino = pedido;
  if (inqCod !== "principal") {
    // En la cuenta de un inquilino, el correo de prueba SIEMPRE se envía al Administrador del cliente (jamás al Gmail del Súper Admin)
    const esEmailSuperPedido = Boolean(destino && ((emailSuper && destino === emailSuper) || (esSuperAdmin(yo.rol, yo.email, envObj) && destino === yo.email.trim().toLowerCase())));
    if (!destino || esEmailSuperPedido) {
      const adminCliente = await db
        .prepare(`SELECT email FROM usuarios WHERE rol = 'ADMIN' AND activo = 1 ORDER BY id ASC LIMIT 1`)
        .first<{ email: string }>()
        .catch(() => null);
      const perfil = await db
        .prepare(`SELECT email FROM perfil_emisor WHERE id = 1`)
        .first<{ email: string }>()
        .catch(() => null);
      const candidatoAdmin = String(adminCliente?.email ?? "").trim().toLowerCase();
      const candidatoPerfil = String(perfil?.email ?? "").trim().toLowerCase();
      destino = (EMAIL.test(candidatoAdmin) && candidatoAdmin !== emailSuper ? candidatoAdmin : "")
        || (EMAIL.test(candidatoPerfil) && candidatoPerfil !== emailSuper ? candidatoPerfil : "")
        || (!esSuperAdmin(yo.rol, yo.email, envObj) ? yo.email.trim().toLowerCase() : "");
    }
  } else if (!destino) {
    destino = yo.email.trim().toLowerCase();
  }

  if (!EMAIL.test(destino)) {
    return falla(c, 400, "No hay un correo de Administrador configurado en esta empresa. Registra primero el correo del administrador o de la empresa en Ajustes.");
  }
  const r = await enviarCorreo(db, envObj, {
    para: destino,
    alcance: "PLATAFORMA",
    tipo: "PRUEBA",
    asunto: "✅ Prueba de correo · FacturaYa Venezuela",
    html: `<div style="font-family:system-ui,sans-serif;max-width:520px;margin:0 auto;padding:24px;border:1px solid #dde3ec;border-radius:16px">
      <h2 style="margin:0 0 12px;color:#1A73E8">✉️ Servicio de correo activo</h2>
      <p>Tu configuración de correo en <b>FacturaYa Venezuela</b> (<a href="https://facturayave.com" style="color:#1A73E8">facturayave.com</a>) funciona correctamente.</p>
      <p style="font-size:13px;color:#5f6b7a">Ya puedes enviar facturas, presupuestos y notas de crédito con PDF adjunto a tus clientes, así como recibir recuperaciones de contraseña.</p>
    </div>`,
    texto: "Servicio de correo activo en FacturaYa Venezuela (https://facturayave.com). Ya puedes enviar facturas a tus clientes y recuperar contraseñas por correo.",
  });
  if (!r.ok) return falla(c, 400, r.error);
  await auditar(c, yo.id, "CORREO_PRUEBA", destino);
  return c.json({ ok: true, destino, proveedor: r.proveedor });
});

sistema.post("/medio", async (c) => {
  const db = c.env.DB, rawDb = c.get("rawDb") || db, b = await leerJson(c), yo = c.get("usuario"), envObj = c.env as unknown as Record<string, unknown>;
  const medio = texto(b.medio, 20), motivo = texto(b.motivo, 300);
  if (!MEDIOS.includes(medio)) return falla(c, 400, "Elige Aplicación Digital SENIAT o Imprenta Digital.");
  if (!(await verificarClaveOperador(rawDb, db, yo, envObj, String(b.clave ?? "")))) return falla(c, 400, "La contraseña no es correcta.");
  if (motivo.length < 5) return falla(c, 400, "Escribe el motivo del cambio (mínimo 5 letras).");
  if (b.confirmo !== true) return falla(c, 400, "Confirma que entiendes el cambio.");
  const actual = (await db.prepare(`SELECT medio_facturacion AS m FROM perfil_emisor WHERE id = 1`).first<{ m: string }>())?.m ?? "APP_SENIAT";
  if (actual === medio) return falla(c, 409, "Esa ya es tu modalidad de facturación.");
  await db.batch([
    db.prepare(`UPDATE perfil_emisor SET medio_facturacion = ? WHERE id = 1 AND medio_facturacion = ?`).bind(medio, actual),
    db.prepare(`INSERT INTO medio_historial (medio_anterior, medio_nuevo, motivo, cambiado_por, cambiado_en) VALUES (?, ?, ?, ?, ?)`).bind(actual, medio, motivo, yo.id, new Date().toISOString()),
  ]);
  await auditar(c, yo.id, "MEDIO_FACTURACION", `${actual} -> ${medio}`);
  return c.json({ ok: true, medio });
});

// REINICIAR BASE DE DATOS DE FÁBRICA (EXCLUSIVO DEL SÚPER ADMINISTRADOR):
// elimina triggers y tablas del inquilino actual y vuelve a correr las migraciones desde cero para dejar el negocio recién instalado.
sistema.post("/reiniciar-fabrica", async (c) => {
  const db = c.env.DB, rawDb = c.get("rawDb") || db, inqCod = c.get("inquilinoCodigo") || "principal";
  const envObj = c.env as unknown as Record<string, unknown>;
  const b = await leerJson(c), yo = c.get("usuario");
  if (!esSuperAdmin(yo.rol, yo.email, envObj)) {
    return falla(c, 403, "Solo el Súper Administrador del sistema tiene permiso para reiniciar la base de datos de fábrica.");
  }
  if (b.confirmo !== true) return falla(c, 400, "Marca la casilla de confirmación para borrar toda la base de datos.");
  const modo = await modoActual(db).catch(() => "PRACTICA");
  const cob = await obtenerFirmaCoberturaReal(db);
  const realesN = cob.n;
  if (inqCod === "principal" || (modo === "REAL" && realesN > 0)) {
    if (texto(b.frase_confirmacion, 40) !== "REINICIAR-DEFINITIVAMENTE") {
      return falla(c, 400, "Por seguridad fiscal SENIAT, escribe exactamente REINICIAR-DEFINITIVAMENTE para confirmar el borrado.");
    }
  }
  if (modo === "REAL" && realesN > 0) {
    const respLocal = await db
      .prepare(`SELECT valor FROM integraciones WHERE clave = 'ultimo_respaldo_descargado'`)
      .first<{ valor: string }>()
      .catch(() => null);
    const cobLocal = await db
      .prepare(`SELECT valor FROM integraciones WHERE clave = 'ultimo_respaldo_cobertura'`)
      .first<{ valor: string }>()
      .catch(() => null);
    const respInq = await rawDb
      .prepare(`SELECT respaldo_descargado_en FROM _mt_inquilinos WHERE codigo = ?`)
      .bind(inqCod)
      .first<{ respaldo_descargado_en?: string | null }>()
      .catch(() => null);
    if (!respLocal?.valor && !respInq?.respaldo_descargado_en) {
      return falla(
        c,
        409,
        "⚠️ Candado de Respaldo Obligatorio: Esta empresa tiene documentos fiscales REALES emitidos. Descarga primero el respaldo completo («📦 Guardar respaldo ahora» o «📦 1. Descargar BD Cliente») para entregárselo al cliente antes de vaciar o dar de baja su base de datos."
      );
    }
    const cobInq = respInq?.respaldo_descargado_en?.includes("|") ? respInq.respaldo_descargado_en.split("|")[1] : "";
    const coberturaCoincide = cobLocal?.valor === cob.firma || cobInq === cob.firma;
    if (!coberturaCoincide) {
      return falla(
        c,
        409,
        "⚠️ Candado de Respaldo Obligatorio: Se emitieron nuevos documentos fiscales REALES después del último respaldo descargado. Descarga un respaldo completo actualizado antes de reiniciar la base de datos."
      );
    }
  }
  if (!(await verificarClaveOperador(rawDb, db, yo, envObj, String(b.clave ?? "")))) return falla(c, 400, "La contraseña del Súper Administrador no es correcta.");

  let d1UuidRemota: string | null = null;
  if (inqCod !== "principal") {
    await hidratarBindingsCloudflare(rawDb, envObj);
    const infoInq = await rawDb
      .prepare(`SELECT d1_uuid FROM _mt_inquilinos WHERE codigo = ?`)
      .bind(inqCod)
      .first<{ d1_uuid?: string | null }>()
      .catch(() => null);
    d1UuidRemota = infoInq?.d1_uuid ?? null;
  }

  const triggersConocidos = [
    "doc_no_borrar", "doc_inmutable",
    "documento_renglones_insert_emitido", "documento_renglones_update_emitido", "documento_renglones_delete_emitido",
    "documento_impuestos_insert_emitido", "documento_impuestos_update_emitido", "documento_impuestos_delete_emitido",
    "renglon_no_cambiar", "renglon_no_borrar",
    "impuesto_no_cambiar", "impuesto_no_borrar", "pago_no_borrar", "pago_inmutable",
    "mov_no_cambiar", "mov_no_borrar", "compra_no_borrar", "compra_inmutable",
    "compra_impuestos_no_cambiar", "compra_impuestos_no_borrar",
    "retencion_compra_no_borrar", "retencion_compra_inmutable",
    "guia_no_borrar", "guia_inmutable",
    "contingencia_no_borrar", "contingencia_inmutable",
    "ctrl_fiscal_hist_no_borrar", "ctrl_fiscal_hist_no_cambiar",
  ];
  await db.batch(triggersConocidos.map((t) => db.prepare(`DROP TRIGGER IF EXISTS ${t}`))).catch(() => {});
  const ordenTablas = [
    "pagos", "movimientos_stock", "retenciones_compras", "compra_impuestos", "compras", "compras_vieja",
    "guias_despacho", "contingencia_documentos",
    "control_fiscal_historial", "documento_impuestos", "documento_renglones", "documentos", "catalogo", "clientes", "proveedores",
    "imprenta_envios", "imprenta_plan_recargas", "correo_envios",
    "medio_historial", "metodos_cobro", "integraciones", "parametros_fiscales", "contadores", "ajustes",
    "verificaciones", "auditoria", "intentos_login", "sesiones", "usuarios", "emisor_logos", "perfil_emisor", "_migraciones",
  ];
  await db.batch(ordenTablas.map((t) => db.prepare(`DROP TABLE IF EXISTS ${t}`))).catch(() => {});
  invalidarCacheMigraciones(db);
  if (inqCod === "principal") {
    await migrar(db);
    await db.prepare(`INSERT OR REPLACE INTO ajustes (clave, valor) VALUES ('modo', 'REAL')`).run().catch(() => {});
    await rawDb.prepare(`DELETE FROM _mt_inquilinos WHERE codigo = 'principal'`).run().catch(() => {});
    await rawDb.prepare(`DELETE FROM _mt_directorio WHERE inquilino_codigo = 'principal'`).run().catch(() => {});
    await liberarUnicidadImprenta(rawDb, "principal");
    await rawDb.prepare(`DELETE FROM _mt_super_vista`).run().catch(() => {});
    invalidarCacheInquilinos(rawDb);
  } else {
    const uuidPrincipal = obtenerUuidBdPrincipal(envObj);
    if (d1UuidRemota && (!uuidPrincipal || d1UuidRemota !== uuidPrincipal)) {
      await eliminarBaseD1EnCloudflare(rawDb, envObj, d1UuidRemota).catch(() => {});
      delete envObj[inqCod];
    }
    // Al borrar un inquilino secundario, eliminar su registro y devolver al Súper Admin a 'principal' con su sesión intacta
    await rawDb.prepare(`DELETE FROM _mt_inquilinos WHERE codigo = ?`).bind(inqCod).run().catch(() => {});
    await rawDb.prepare(`DELETE FROM _mt_directorio WHERE inquilino_codigo = ?`).bind(inqCod).run().catch(() => {});
    await liberarUnicidadImprenta(rawDb, inqCod);
    await fijarVistaSuperAdmin(rawDb, "principal", yo.email, envObj);
    const tok = getCookie(c, "sid");
    const uPrin = await obtenerSuperAdminPrincipal(rawDb, envObj);
    if (tok && uPrin) {
      await rawDb.prepare(`INSERT OR REPLACE INTO sesiones (token_hash, usuario_id, expira_en) VALUES (?, ?, ?)`)
        .bind(await sha256(tok), uPrin.id, ahora() + 7 * 86400).run().catch(() => {});
    }
    const url = new URL(c.req.url);
    const esHttps = c.req.header("x-forwarded-proto") === "https" || url.protocol === "https:";
    const enIframePreview = url.hostname.endsWith(".run.app");
    setCookie(c, "inq", "principal", {
      httpOnly: true, sameSite: enIframePreview && esHttps ? "None" : "Lax", path: "/", maxAge: 7 * 86400,
      secure: enIframePreview ? esHttps : url.hostname !== "127.0.0.1" && url.hostname !== "localhost",
    });
  }
  return c.json({ ok: true, regreso_a_principal: inqCod !== "principal" });
});

// Copia completa (o filtrada por ?anio=YYYY para bases multi-anuales grandes) de los datos del negocio actual.
sistema.get("/respaldo", async (c) => {
  const db = c.env.DB, rawDb = c.get("rawDb") || db, inqCod = c.get("inquilinoCodigo") || "principal";
  const envObj = c.env as unknown as Record<string, unknown>;
  const anioParam = Number(c.req.query("anio") || 0);
  const anio = Number.isInteger(anioParam) && anioParam >= 2000 && anioParam <= 2100 ? anioParam : undefined;
  const respaldo = await generarRespaldoNegocio(db, {
    ...(anio ? { anio } : {}),
    env: envObj,
    excluirSuperAdmin: inqCod !== "principal",
  });
  if (!anio) {
    const ahoraIso = new Date().toISOString();
    const firmaCob = respaldo.cobertura_real?.firma ?? "0:0";
    await db
      .batch([
        db
          .prepare(
            `INSERT INTO integraciones (clave, valor, actualizado_en) VALUES ('ultimo_respaldo_descargado', ?, ?)
             ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`
          )
          .bind(ahoraIso, ahoraIso),
        db
          .prepare(
            `INSERT INTO integraciones (clave, valor, actualizado_en) VALUES ('ultimo_respaldo_cobertura', ?, ?)
             ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`
          )
          .bind(firmaCob, ahoraIso),
      ])
      .catch(() => {});
    await rawDb
      .prepare(`UPDATE _mt_inquilinos SET respaldo_descargado_en = ? WHERE codigo = ?`)
      .bind(`${ahoraIso}|${firmaCob}`, inqCod)
      .run()
      .catch(() => {});
  }
  await auditar(c, c.get("usuario").id, "RESPALDO", anio ? `Año ${anio}` : "Completo");
  const sufijoAnio = anio ? `-${anio}` : "";
  return new Response(JSON.stringify(respaldo), { headers: {
    "Content-Type": "application/json", "Cache-Control": "no-store", "Content-Disposition": `attachment; filename="respaldo${sufijoAnio}-${fechaCaracas()}.json"` } });
});

// Exportación portable ZIP: respaldo JSON restaurable + hojas CSV compatibles con Excel / otros sistemas
sistema.get("/respaldo-portable", async (c) => {
  const db = c.env.DB, rawDb = c.get("rawDb") || db, inqCod = c.get("inquilinoCodigo") || "principal";
  const envObj = c.env as unknown as Record<string, unknown>;
  const anioParam = Number(c.req.query("anio") || 0);
  const anio = Number.isInteger(anioParam) && anioParam >= 2000 && anioParam <= 2100 ? anioParam : undefined;
  const { zip, nombreArchivo, respaldo } = await generarExportacionPortableZip(db, {
    ...(anio ? { anio } : {}),
    env: envObj,
    excluirSuperAdmin: inqCod !== "principal",
    codigo: inqCod,
  });
  if (!anio) {
    const ahoraIso = new Date().toISOString();
    const firmaCob = respaldo.cobertura_real?.firma ?? "0:0";
    await rawDb
      .prepare(`UPDATE _mt_inquilinos SET respaldo_descargado_en = ? WHERE codigo = ?`)
      .bind(`${ahoraIso}|${firmaCob}`, inqCod)
      .run()
      .catch(() => {});
  }
  await auditar(c, c.get("usuario").id, "RESPALDO_PORTABLE_ZIP", anio ? `Año ${anio}` : "Completo");
  return new Response(zip as BodyInit, {
    headers: {
      "Content-Type": "application/zip",
      "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="${nombreArchivo}"`,
    },
  });
});

export default sistema;
