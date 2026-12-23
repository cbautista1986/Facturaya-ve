// Helpers y pasarelas de Imprenta Digital extraídos de src/rutas/sistema.ts (v7.1.0).
// No modifica ni reemplaza los conectores certificados src/imprenta-cg*.ts ni src/imprenta-tfhka*.ts.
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
export async function leerImprenta(db: D1Database, env?: Record<string, unknown>) {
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

export async function normalizarResumenImprenta<T extends { configurado?: boolean; ambiente?: string }>(db: D1Database, estado: T): Promise<T> {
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

