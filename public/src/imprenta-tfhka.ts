// Cliente HTTP, persistencia D1, descarga PDF y suite de certificación The Factory HKA Venezuela (Emisión v2).
// Los normalizadores, monto en letras, constructores DocumentoElectronico/Retenciones y parseo viven en ./imprenta-tfhka-payloads.

import { cifrarSecreto, descifrarSecreto } from "./cifrado";
import {
  PROVEEDOR_TFHKA,
  ambitoFiscalImprenta,
  fechaHoraAsignacionCaracas,
  formatearCentavosCg,
  normalizarCorreoCg,
  registrarEnvioImprentaDb,
  validarUrlImprentaSegura,
  validarUrlPdfSegura,
  type ConfigImprentaConSecreto,
  type PayloadImprentaDocumento,
  type PayloadRetencionImprenta,
  type PayloadGuiaImprenta,
  type ResultadoEnvioImprenta,
  type TipoProveedorImprenta,
} from "./imprenta-cg";
import {
  TFHKA_RAZON_SOCIAL_DEFECTO,
  TFHKA_AUTORIZACION_DEFECTO,
  normalizarHostTfhka,
  tipoDocumentoTfhka,
  numeroDocumentoTfhka,
  normalizarNumeroComprobanteRetencionTfhka,
  formatearFechaTfhka,
  limpiarTextoTfhka,
  limpiarTransaccionIdTfhka,
  construirDocumentoElectronicoTfhka,
  construirComprobanteRetencionIvaTfhka,
  construirComprobanteRetencionIslrTfhka,
  construirGuiaDespachoTfhka,
  extraerTokenTfhka,
  evaluarResultadoOperacionTfhka,
  extraerRespuestaEmisionTfhka,
} from "./imprenta-tfhka-payloads";
export * from "./imprenta-tfhka-payloads";

// ---------------------------------------------------------------- Cliente HTTP oficial The Factory HKA v2

export async function obtenerTokenTfhka(
  hostBase: string,
  usuario: string,
  clave: string,
  fetchFn: typeof fetch = fetch
): Promise<{ ok: true; token: string; apiPrefix: "" | "api/"; expiracionIso?: string | null } | { ok: false; error: string }> {
  const host = normalizarHostTfhka(hostBase);
  // En Swagger oficial TFHKA v2 todos los endpoints viven bajo /api/...; probamos "api/" primero y "" como respaldo.
  const prefijos: ("" | "api/")[] = /\/api\/$/i.test(host) ? [""] : ["api/", ""];
  let ultimoErr = "No se pudo autenticar con The Factory HKA.";

  for (const prefijo of prefijos) {
    try {
      const r = await fetchFn(`${host}${prefijo}Autenticacion`, {
        method: "POST",
        signal: AbortSignal.timeout(10_000),
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          usuario: usuario.trim(),
          clave,
        }),
      });
      const rawTxt = await r.text().catch(() => "");
      let j: Record<string, any> | null = null;
      try {
        j = rawTxt ? JSON.parse(rawTxt) : null;
      } catch {
        j = null;
      }
      const token = r.ok ? extraerTokenTfhka(rawTxt, j) : null;
      if (r.ok && token) {
        const expiracionIso = typeof j?.expiracion === "string" && j.expiracion.trim() ? j.expiracion.trim() : null;
        return { ok: true, token, apiPrefix: prefijo, expiracionIso };
      }
      const msg = j?.mensaje || j?.message || j?.error || `HTTP ${r.status}`;
      ultimoErr = `The Factory HKA rechazó la autenticación (${msg}). Verifica usuario y clave API.`;
      if (r.status !== 404) {
        return { ok: false, error: ultimoErr };
      }
    } catch (e) {
      return { ok: false, error: `No se pudo conectar con The Factory HKA: ${(e as Error).message}` };
    }
  }
  return { ok: false, error: ultimoErr };
}

async function obtenerOCachearTokenTfhka(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  cfg: ConfigImprentaConSecreto,
  forzarRenovar: boolean,
  fetchFn: typeof fetch = fetch
): Promise<{ ok: true; token: string; apiPrefix: "" | "api/" } | { ok: false; error: string }> {
  const ahoraMs = Date.now();
  const hostNorm = normalizarHostTfhka(cfg.url);
  const userNorm = cfg.usuario.trim().toLowerCase();
  if (!forzarRenovar) {
    const rows = (
      await db
        .prepare(
          `SELECT clave, valor FROM integraciones
           WHERE clave IN ('imprenta_tfhka_jwt', 'imprenta_tfhka_jwt_exp', 'imprenta_tfhka_jwt_host', 'imprenta_tfhka_jwt_user', 'imprenta_tfhka_api_prefix')`
        )
        .all<{ clave: string; valor: string }>()
        .catch(() => ({ results: [] }))
    ).results;
    const m = Object.fromEntries(rows.map((r) => [r.clave, r.valor]));
    const expMs = Number(m.imprenta_tfhka_jwt_exp || 0);
    if (
      m.imprenta_tfhka_jwt &&
      m.imprenta_tfhka_jwt_host === hostNorm &&
      (!m.imprenta_tfhka_jwt_user || m.imprenta_tfhka_jwt_user === userNorm) &&
      expMs > ahoraMs + 120_000
    ) {
      const tok = await descifrarSecreto(m.imprenta_tfhka_jwt, env);
      if (tok) {
        const apiPrefix: "" | "api/" = m.imprenta_tfhka_api_prefix === "api/" ? "api/" : "";
        return { ok: true, token: tok, apiPrefix };
      }
    }
  }

  const nuevo = await obtenerTokenTfhka(cfg.url, cfg.usuario, cfg.clave_clara, fetchFn);
  if (!nuevo.ok) return nuevo;

  // Respetamos el campo oficial `expiracion` (ISO-8601) con 5 min de margen; si no viene, usamos 11 h (vigencia oficial 12 h)
  const ahoraIso = new Date().toISOString();
  const expDefectoMs = ahoraMs + 11 * 3600_000;
  let expCalcMs = expDefectoMs;
  if (nuevo.expiracionIso) {
    const parsedExp = Date.parse(nuevo.expiracionIso);
    if (Number.isFinite(parsedExp) && parsedExp > ahoraMs + 6 * 60_000) {
      expCalcMs = Math.min(expDefectoMs, parsedExp - 5 * 60_000);
    }
  }
  const expMs = String(expCalcMs);
  const jwtCifrado = await cifrarSecreto(nuevo.token, env).catch(() => "");
  if (jwtCifrado) {
    await db
      .batch([
        db
          .prepare(`INSERT INTO integraciones (clave, valor, actualizado_en) VALUES ('imprenta_tfhka_jwt', ?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`)
          .bind(jwtCifrado, ahoraIso),
        db
          .prepare(`INSERT INTO integraciones (clave, valor, actualizado_en) VALUES ('imprenta_tfhka_jwt_exp', ?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`)
          .bind(expMs, ahoraIso),
        db
          .prepare(`INSERT INTO integraciones (clave, valor, actualizado_en) VALUES ('imprenta_tfhka_jwt_host', ?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`)
          .bind(hostNorm, ahoraIso),
        db
          .prepare(`INSERT INTO integraciones (clave, valor, actualizado_en) VALUES ('imprenta_tfhka_jwt_user', ?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`)
          .bind(userNorm, ahoraIso),
        db
          .prepare(`INSERT INTO integraciones (clave, valor, actualizado_en) VALUES ('imprenta_tfhka_api_prefix', ?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`)
          .bind(nuevo.apiPrefix, ahoraIso),
      ])
      .catch(() => {});
  }
  return nuevo;
}

async function peticionAutenticadaTfhka(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  cfg: ConfigImprentaConSecreto,
  rutaRelativa: string,
  init: { method: "GET" | "POST"; body?: Record<string, unknown>; timeoutMs?: number },
  fetchFn: typeof fetch = fetch
): Promise<{ ok: boolean; status: number; data: Record<string, any> | null; error?: string }> {
  const valUrl = validarUrlImprentaSegura(cfg.url);
  if (!valUrl.ok) return { ok: false, status: 400, data: null, error: valUrl.error };
  if (!cfg.usuario || !cfg.clave_clara) {
    return { ok: false, status: 400, data: null, error: "Faltan las credenciales API de The Factory HKA (usuario y clave)." };
  }
  const host = normalizarHostTfhka(valUrl.url);
  const rutaLimpia = rutaRelativa.replace(/^\/+/, "");

  for (let intento = 0; intento < 2; intento++) {
    const auth = await obtenerOCachearTokenTfhka(db, env, cfg, intento === 1, fetchFn);
    if (!auth.ok) return { ok: false, status: 401, data: null, error: auth.error };
    const endpoint = `${host}${auth.apiPrefix}${rutaLimpia}`;
    try {
      const r = await fetchFn(endpoint, {
        method: init.method,
        signal: AbortSignal.timeout(init.timeoutMs ?? 15_000),
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          Authorization: `Bearer ${auth.token}`,
        },
        ...(init.body ? { body: JSON.stringify(init.body) } : {}),
      });
      if (r.status === 401 && intento === 0) continue; // renovar JWT una vez automáticamente
      const data = (await r.json().catch(() => null)) as Record<string, any> | null;
      return { ok: r.ok, status: r.status, data };
    } catch (e) {
      return { ok: false, status: 0, data: null, error: `Error de red con The Factory HKA: ${(e as Error).message}` };
    }
  }
  return { ok: false, status: 401, data: null, error: "Token rechazado por The Factory HKA." };
}

export async function asignarNumeracionTfhka(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  cfg: ConfigImprentaConSecreto,
  tipoDocumento: "FACTURA" | "NOTA_CREDITO" | "NOTA_DEBITO",
  numero: number,
  fetchFn: typeof fetch = fetch
): Promise<{ ok: boolean; error?: string }> {
  const numStr = numeroDocumentoTfhka(numero);
  const body = {
    detalleAsignacion: [
      {
        serie: cfg.serie || "",
        tipoDocumento: tipoDocumentoTfhka(tipoDocumento),
        numeroDocumentoInicio: numStr,
        numeroDocumentoFin: numStr,
      },
    ],
  };
  const res = await peticionAutenticadaTfhka(
    db,
    env,
    cfg,
    "AsignarNumeraciones",
    { method: "POST", body, timeoutMs: 12_000 },
    fetchFn
  );
  const evalOp = evaluarResultadoOperacionTfhka(res, "AsignarNumeraciones");
  if (!evalOp.ok) {
    return { ok: false, error: evalOp.error };
  }
  return { ok: true };
}

export async function consultarEstadoDocumentoTfhka(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  cfg: ConfigImprentaConSecreto,
  tipoDocumento: "FACTURA" | "NOTA_CREDITO" | "NOTA_DEBITO",
  numero: number,
  fetchFn: typeof fetch = fetch,
  transaccionId?: string
): Promise<{
  control_fiscal: string;
  pdf_url: string | null;
  url_consulta?: string | null;
  estado_documento?: string | null;
  fecha_asignacion: string | null;
  hora_asignacion: string | null;
  imprenta_razon_social: string | null;
  imprenta_autorizacion: string | null;
} | null> {
  const txLimpio = transaccionId ? limpiarTransaccionIdTfhka(transaccionId, 50) : null;
  const body: Record<string, unknown> = {
    serie: cfg.serie || "",
    tipoDocumento: tipoDocumentoTfhka(tipoDocumento),
    numeroDocumento: numeroDocumentoTfhka(numero),
    ...(txLimpio ? { transaccionId: txLimpio } : {}),
  };
  const res = await peticionAutenticadaTfhka(
    db,
    env,
    cfg,
    "EstadoDocumento",
    { method: "POST", body, timeoutMs: 12_000 },
    fetchFn
  );
  if (!res.ok || res.error) return null;
  const parsed = extraerRespuestaEmisionTfhka(res.data, res.status);
  if (!parsed.ok || !parsed.control_fiscal) return null;
  return {
    control_fiscal: parsed.control_fiscal,
    pdf_url: parsed.pdf_url,
    url_consulta: parsed.url_consulta ?? null,
    estado_documento: parsed.estado_documento ?? null,
    fecha_asignacion: parsed.fecha_asignacion,
    hora_asignacion: parsed.hora_asignacion,
    imprenta_razon_social: parsed.imprenta_razon_social,
    imprenta_autorizacion: parsed.imprenta_autorizacion,
  };
}

export type ResumenNumeracionesTfhka = {
  ok: boolean;
  fuente: "ConsultaNumeraciones" | "ListadoAsignaciones" | "NINGUNA";
  disponibles: number | null;
  utilizados: number | null;
  total_asignados: number | null;
  rangos: number;
  detalle?: unknown[];
  error?: string;
};

export async function consultarNumeracionesTfhka(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  cfg: ConfigImprentaConSecreto,
  fetchFn: typeof fetch = fetch
): Promise<ResumenNumeracionesTfhka> {
  const guardarSnapshot = async (resumen: ResumenNumeracionesTfhka) => {
    const ahoraIso = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO integraciones (clave, valor, actualizado_en) VALUES ('imprenta_tfhka_numeraciones_json', ?, ?)
         ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`
      )
      .bind(
        JSON.stringify({
          en: ahoraIso,
          fuente: resumen.fuente,
          disponibles: resumen.disponibles,
          utilizados: resumen.utilizados,
          total_asignados: resumen.total_asignados,
          rangos: resumen.rangos,
        }),
        ahoraIso
      )
      .run()
      .catch(() => {});
  };

  // Endpoint oficial Swagger TFHKA v2: POST /api/ConsultaNumeraciones ({ serie, tipoDocumento, prefix })
  const resNum = await peticionAutenticadaTfhka(
    db,
    env,
    cfg,
    "ConsultaNumeraciones",
    {
      method: "POST",
      body: {
        serie: cfg.serie || "",
        tipoDocumento: "01",
        prefix: "",
      },
      timeoutMs: 10_000,
    },
    fetchFn
  ).catch(() => null);

  if (resNum?.ok && resNum.data) {
    const d = resNum.data.resultado ?? resNum.data.data ?? resNum.data;
    const lista = Array.isArray(d)
      ? d
      : Array.isArray(d?.numeraciones)
        ? d.numeraciones
        : Array.isArray(d?.asignaciones)
          ? d.asignaciones
          : Array.isArray(resNum.data.numeraciones)
            ? resNum.data.numeraciones
            : [];
    const dispDirecto = Number(d?.disponibles ?? d?.cantidadDisponible ?? d?.saldoDisponible ?? NaN);
    const usadDirecto = Number(d?.utilizados ?? d?.consumidos ?? d?.cantidadUtilizada ?? NaN);
    const totDirecto = Number(d?.totalAsignados ?? d?.cantidadAsignada ?? d?.total ?? NaN);
    let disp = Number.isFinite(dispDirecto) ? Math.max(0, Math.trunc(dispDirecto)) : null;
    let usad = Number.isFinite(usadDirecto) ? Math.max(0, Math.trunc(usadDirecto)) : null;
    let tot = Number.isFinite(totDirecto) ? Math.max(0, Math.trunc(totDirecto)) : null;
    if (disp === null && lista.length > 0) {
      let sDisp = 0;
      let sUsad = 0;
      let sTot = 0;
      let vioAlgo = false;
      const hayActivos = lista.some((it: any) => it && typeof it === "object" && it.estado !== false);
      for (const item of lista) {
        if (!item || typeof item !== "object") continue;
        // Si hay rangos activos, sumar solo los activos para no inflar el saldo con rangos cerrados
        if (hayActivos && item.estado === false) continue;
        const nD = Number(item.disponibles ?? item.cantidadDisponible ?? item.restantes ?? NaN);
        const nU = Number(item.utilizados ?? item.consumidos ?? NaN);
        const nT = Number(item.cantidad ?? item.total ?? item.asignados ?? NaN);
        if (Number.isFinite(nD) || Number.isFinite(nU) || Number.isFinite(nT)) {
          if (Number.isFinite(nD)) { sDisp += Math.max(0, Math.trunc(nD)); vioAlgo = true; }
          if (Number.isFinite(nU)) { sUsad += Math.max(0, Math.trunc(nU)); vioAlgo = true; }
          if (Number.isFinite(nT)) { sTot += Math.max(0, Math.trunc(nT)); vioAlgo = true; }
          continue;
        }
        // Esquema oficial Swagger TFHKA v2 (pág. 11): { titulo, serie, tipoDocumento, prefijo, desde, hasta, correlativo, estado }
        const desde = Number(item.desde ?? NaN);
        const hasta = Number(item.hasta ?? NaN);
        const correlativo = Number(item.correlativo ?? 0);
        if (Number.isFinite(desde) && Number.isFinite(hasta) && hasta >= desde && hasta > 0) {
          const dInt = Math.max(0, Math.trunc(desde));
          const hInt = Math.trunc(hasta);
          const cInt = Number.isFinite(correlativo) ? Math.max(0, Math.trunc(correlativo)) : 0;
          const rTot = hInt - dInt + 1;
          const rUsad = cInt >= dInt ? Math.min(rTot, cInt - dInt + 1) : 0;
          const rDisp = Math.max(0, rTot - rUsad);
          sTot += rTot;
          sUsad += rUsad;
          sDisp += rDisp;
          vioAlgo = true;
        }
      }
      if (vioAlgo) {
        disp = sDisp;
        usad = sUsad;
        tot = sTot || sDisp + sUsad;
      }
    }
    const resFinal: ResumenNumeracionesTfhka = {
      ok: true,
      fuente: "ConsultaNumeraciones",
      disponibles: disp,
      utilizados: usad,
      total_asignados: tot,
      rangos: lista.length || (disp !== null ? 1 : 0),
      detalle: lista.slice(0, 20),
    };
    await guardarSnapshot(resFinal);
    return resFinal;
  }

  // Respaldo compatible: POST /api/ListadoAsignaciones (Swagger pág. 26 con fechaInicio y fechaFin)
  const hoy = fechaHoraAsignacionCaracas();
  const haceUnAnio = fechaHoraAsignacionCaracas(new Date(Date.now() - 365 * 86400_000));
  const resAsig = await peticionAutenticadaTfhka(
    db,
    env,
    cfg,
    "ListadoAsignaciones",
    {
      method: "POST",
      body: {
        serie: cfg.serie || "",
        tipoDocumento: "01",
        numeroDocumentoInicio: "00000001",
        numeroDocumentoFin: "99999999",
        fechaInicio: haceUnAnio.fecha,
        fechaFin: hoy.fecha,
        numPagina: 1,
      },
      timeoutMs: 10_000,
    },
    fetchFn
  ).catch(() => null);

  if (resAsig?.ok && resAsig.data) {
    const lista = resAsig.data.resultado?.asignaciones ?? resAsig.data.asignaciones ?? resAsig.data.data ?? [];
    const arr = Array.isArray(lista) ? lista : [];
    const resFinal: ResumenNumeracionesTfhka = {
      ok: true,
      fuente: "ListadoAsignaciones",
      disponibles: null,
      utilizados: null,
      total_asignados: null,
      rangos: arr.length,
      detalle: arr.slice(0, 20),
    };
    await guardarSnapshot(resFinal);
    return resFinal;
  }

  return {
    ok: false,
    fuente: "NINGUNA",
    disponibles: null,
    utilizados: null,
    total_asignados: null,
    rangos: 0,
    error: resNum?.error || resAsig?.error || "No se pudo consultar el cupo de numeraciones.",
  };
}

export async function probarConexionTfhka(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  cfg: ConfigImprentaConSecreto,
  fetchFn: typeof fetch = fetch
): Promise<{
  ok: boolean;
  host?: string;
  api_prefix?: "" | "api/";
  asignaciones?: number;
  numeraciones?: ResumenNumeracionesTfhka;
  mensaje?: string;
  error?: string;
}> {
  const valUrl = validarUrlImprentaSegura(cfg.url);
  if (!valUrl.ok) return { ok: false, error: valUrl.error };
  const host = normalizarHostTfhka(valUrl.url);

  const auth = await obtenerOCachearTokenTfhka(db, env, cfg, true, fetchFn);
  if (!auth.ok) return { ok: false, error: auth.error };

  const num = await consultarNumeracionesTfhka(db, env, cfg, fetchFn);
  const asignaciones = num.rangos;
  const cupoTxt =
    num.disponibles !== null
      ? ` · ${num.disponibles} N.º de control disponibles${num.total_asignados ? ` de ${num.total_asignados}` : ""}`
      : asignaciones > 0
        ? ` · ${asignaciones} rango(s) de numeración`
        : "";

  return {
    ok: true,
    host,
    api_prefix: auth.apiPrefix,
    asignaciones,
    numeraciones: num,
    mensaje: `Conexión verificada con The Factory HKA Venezuela (${cfg.ambiente === "PRODUCCION" ? "Producción" : "Demo / Pruebas"}) · Token JWT activo (12 h)${cupoTxt}.`,
  };
}

export async function enviarDocumentoTfhka(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  cfg: ConfigImprentaConSecreto,
  payload: PayloadImprentaDocumento,
  idempotencyKey: string,
  fetchFn: typeof fetch = fetch
): Promise<ResultadoEnvioImprenta> {
  const numDocStr = numeroDocumentoTfhka(payload.numero);
  const provNombre = cfg.proveedor || "The Factory HKA Venezuela";

  if (cfg.reservar_previo) {
    await asignarNumeracionTfhka(db, env, cfg, payload.tipo_documento, payload.numero, fetchFn).catch(() => {});
  }

  const body = construirDocumentoElectronicoTfhka(payload, {
    serie: cfg.serie,
    sucursal: cfg.sucursal,
    transaccionId: idempotencyKey,
  });
  let res = await peticionAutenticadaTfhka(db, env, cfg, "Emision", { method: "POST", body, timeoutMs: 25_000 }, fetchFn);

  let parsed: ReturnType<typeof extraerRespuestaEmisionTfhka>;
  if (res.error) {
    const remotoTrasCorte =
      res.status === 0
        ? await consultarEstadoDocumentoTfhka(db, env, cfg, payload.tipo_documento, payload.numero, fetchFn, idempotencyKey).catch(() => null)
        : null;
    if (remotoTrasCorte?.control_fiscal) {
      parsed = { ok: true, ...remotoTrasCorte };
      res = { ok: true, status: 200, data: null };
    } else {
      await registrarEnvioImprentaDb(db, {
        documento_id: payload.documento_id,
        proveedor: provNombre,
        proveedor_tipo: PROVEEDOR_TFHKA,
        ambiente: cfg.ambiente,
        tipo_documento: payload.tipo_documento,
        numero_documento: numDocStr,
        numero_serie: cfg.serie,
        control_fiscal: null,
        pdf_url: null,
        estado: "PENDIENTE",
        ultimo_error: res.error,
        idempotency_key: idempotencyKey,
      });
      return {
        ok: false,
        control_fiscal: null,
        pdf_url: null,
        proveedor: provNombre,
        proveedor_tipo: PROVEEDOR_TFHKA,
        error: res.error,
        idempotency_key: idempotencyKey,
      };
    }
  } else {
    parsed = extraerRespuestaEmisionTfhka(res.data, res.status);
  }

  // Si TFHKA exige AsignarNumeraciones previa y no estaba activado el switch, asignar automáticamente una vez y reintentar
  if ((!res.ok || !parsed.ok) && parsed.sin_numeracion && !cfg.reservar_previo) {
    const resAsig = await asignarNumeracionTfhka(db, env, cfg, payload.tipo_documento, payload.numero, fetchFn).catch(() => ({ ok: false }));
    if (resAsig.ok) {
      const resRetry = await peticionAutenticadaTfhka(db, env, cfg, "Emision", { method: "POST", body, timeoutMs: 25_000 }, fetchFn);
      if (!resRetry.error) {
        res = resRetry;
        parsed = extraerRespuestaEmisionTfhka(res.data, res.status);
      }
    }
  }

  // Si ya existía emitido o vino 200 sin número de control en línea, recuperar vía EstadoDocumento
  if ((!res.ok || !parsed.ok || !parsed.control_fiscal) && (parsed.duplicada || parsed.sin_control_en_200)) {
    const remoto = await consultarEstadoDocumentoTfhka(db, env, cfg, payload.tipo_documento, payload.numero, fetchFn, idempotencyKey).catch(() => null);
    if (remoto?.control_fiscal) {
      parsed = { ok: true, ...remoto };
      res = { ...res, ok: true };
    }
  }

  if (!res.ok || !parsed.ok || !parsed.control_fiscal) {
    const errMsg = parsed.error || `The Factory HKA respondió HTTP ${res.status}`;
    await registrarEnvioImprentaDb(db, {
      documento_id: payload.documento_id,
      proveedor: provNombre,
      proveedor_tipo: PROVEEDOR_TFHKA,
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
    return {
      ok: false,
      control_fiscal: null,
      pdf_url: null,
      proveedor: provNombre,
      proveedor_tipo: PROVEEDOR_TFHKA,
      error: errMsg,
      idempotency_key: idempotencyKey,
      sin_cupo: parsed.sin_cupo,
    };
  }

  const ahoraIso = new Date().toISOString();
  const fhDef = fechaHoraAsignacionCaracas();
  const fechaAsig = parsed.fecha_asignacion || fhDef.fecha;
  const horaAsig = parsed.hora_asignacion || fhDef.hora;
  const impRazon = parsed.imprenta_razon_social || TFHKA_RAZON_SOCIAL_DEFECTO;
  const impAut = parsed.imprenta_autorizacion || TFHKA_AUTORIZACION_DEFECTO;

  const ambitoFiscal = ambitoFiscalImprenta(cfg);
  try {
    await db.batch([
      db
        .prepare(
          `UPDATE documentos
           SET control_fiscal = ?, control_fiscal_registrado_en = COALESCE(control_fiscal_registrado_en, datetime('now')), fiscal_serial = COALESCE(fiscal_serial, ?)
           WHERE id = ? AND control_fiscal IS NULL AND estado = 'EMITIDO'`
        )
        .bind(parsed.control_fiscal, ambitoFiscal, payload.documento_id),
      db.prepare(`DELETE FROM integraciones WHERE clave = ?`).bind(`imprenta_pendiente_${payload.documento_id}`),
    ]);
  } catch (e) {
    const rawErr = String((e as Error)?.message ?? e);
    let msgUsuario = "No se pudo guardar el número de control en la base local. Usa Conciliar con Imprenta o reintenta.";
    let estadoErr: "ERROR" | "PENDIENTE" = "PENDIENTE";
    if (/UNIQUE|documentos_fiscal_unico/i.test(rawErr)) {
      estadoErr = "ERROR";
      const dueno =
        (await db
          .prepare(
            `SELECT numero FROM documentos
             WHERE control_fiscal = ? AND modo = 'REAL' AND COALESCE(medio, '') = 'IMPRENTA_DIGITAL' AND COALESCE(fiscal_serial, '') = ?
             LIMIT 1`
          )
          .bind(parsed.control_fiscal, ambitoFiscal)
          .first<{ numero: number }>()
          .catch(() => null)) ??
        (await db
          .prepare(`SELECT numero FROM documentos WHERE control_fiscal = ? LIMIT 1`)
          .bind(parsed.control_fiscal)
          .first<{ numero: number }>()
          .catch(() => null));
      const duenoTxt = dueno?.numero ? ` (doc. n.º ${numeroDocumentoTfhka(dueno.numero)})` : "";
      msgUsuario = `El número de control ${parsed.control_fiscal} devuelto por The Factory HKA ya está asignado a otro documento local${duenoTxt} dentro del mismo ámbito (${ambitoFiscal}).`;
    } else if (/Documento emitido|inmutable/i.test(rawErr)) {
      estadoErr = "ERROR";
      msgUsuario = "El documento ya estaba cerrado o no tenía modalidad de Imprenta Digital asignada al emitirse.";
    }
    await registrarEnvioImprentaDb(db, {
      documento_id: payload.documento_id,
      proveedor: provNombre,
      proveedor_tipo: PROVEEDOR_TFHKA,
      ambiente: cfg.ambiente,
      tipo_documento: payload.tipo_documento,
      numero_documento: numDocStr,
      numero_serie: cfg.serie,
      control_fiscal: null,
      pdf_url: null,
      estado: estadoErr,
      ultimo_error: msgUsuario,
      idempotency_key: idempotencyKey,
    });
    return {
      ok: false,
      control_fiscal: null,
      pdf_url: null,
      proveedor: provNombre,
      proveedor_tipo: PROVEEDOR_TFHKA,
      error: msgUsuario,
      idempotency_key: idempotencyKey,
    };
  }

  await registrarEnvioImprentaDb(db, {
    documento_id: payload.documento_id,
    proveedor: provNombre,
    proveedor_tipo: PROVEEDOR_TFHKA,
    ambiente: cfg.ambiente,
    tipo_documento: payload.tipo_documento,
    numero_documento: numDocStr,
    numero_serie: cfg.serie,
    control_fiscal: parsed.control_fiscal,
    pdf_url: parsed.pdf_url,
    estado: "ENVIADO_OK",
    ultimo_error: "",
    idempotency_key: idempotencyKey,
    retornado_en: ahoraIso,
    fecha_asignacion: fechaAsig,
    hora_asignacion: horaAsig,
    imprenta_razon_social: impRazon,
    imprenta_autorizacion: impAut,
  });

  return {
    ok: true,
    control_fiscal: parsed.control_fiscal,
    pdf_url: parsed.pdf_url,
    proveedor: provNombre,
    proveedor_tipo: PROVEEDOR_TFHKA,
    fecha_asignacion: fechaAsig,
    hora_asignacion: horaAsig,
    imprenta_razon_social: impRazon,
    imprenta_autorizacion: impAut,
    idempotency_key: idempotencyKey,
  };
}

export async function anularDocumentoTfhka(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  cfg: ConfigImprentaConSecreto,
  datos: {
    documento_id: number;
    tipo_documento?: "FACTURA" | "NOTA_CREDITO" | "NOTA_DEBITO" | "GUIA_DESPACHO" | "RETENCION_IVA" | "RETENCION_ISLR" | string;
    numero_documento: number | string;
    control_fiscal: string;
    motivo?: string;
    registrar_envio?: boolean;
  },
  fetchFn: typeof fetch = fetch
): Promise<{ ok: boolean; pdf_url?: string | null; error?: string }> {
  const fh = fechaHoraAsignacionCaracas();
  const numStr =
    datos.tipo_documento === "RETENCION_IVA" || datos.tipo_documento === "RETENCION_ISLR"
      ? normalizarNumeroComprobanteRetencionTfhka(String(datos.numero_documento), new Date().toISOString().slice(0, 10), datos.documento_id)
      : numeroDocumentoTfhka(datos.numero_documento);
  const tipoDoc = datos.tipo_documento ?? "FACTURA";
  const body = {
    serie: cfg.serie || "",
    tipoDocumento: tipoDocumentoTfhka(tipoDoc),
    numeroDocumento: numStr,
    motivoAnulacion: limpiarTextoTfhka(datos.motivo, 180, "Anulación de documento fiscal"),
    fechaAnulacion: fh.fecha,
    horaAnulacion: fh.hora.toLowerCase(),
  };
  const res = await peticionAutenticadaTfhka(db, env, cfg, "Anular", { method: "POST", body, timeoutMs: 12_000 }, fetchFn);
  const evalOp = evaluarResultadoOperacionTfhka(res, "Anular");
  if (!evalOp.ok) {
    return { ok: false, error: evalOp.error };
  }
  const ahoraIso = new Date().toISOString();
  if (datos.registrar_envio !== false) {
    await registrarEnvioImprentaDb(db, {
      documento_id: datos.documento_id,
      proveedor: cfg.proveedor || "The Factory HKA Venezuela",
      proveedor_tipo: PROVEEDOR_TFHKA,
      ambiente: cfg.ambiente,
      tipo_documento: tipoDoc,
      numero_documento: numStr,
      numero_serie: cfg.serie,
      control_fiscal: datos.control_fiscal,
      pdf_url: null,
      estado: "ANULADO_OK",
      ultimo_error: "",
      anulado_en: ahoraIso,
    });
  }
  return { ok: true, pdf_url: null };
}

export async function conciliarDocumentosTfhka(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  cfg: ConfigImprentaConSecreto,
  _opts?: { fechaInicio?: string; fechaFin?: string },
  fetchFn: typeof fetch = fetch
): Promise<{
  ok: boolean;
  total_cg?: number;
  total_local?: number;
  diferencia?: number;
  recuperados?: number;
  consultados?: number;
  error?: string;
}> {
  // Validar autenticación fresca primero
  const auth = await obtenerOCachearTokenTfhka(db, env, cfg, false, fetchFn);
  if (!auth.ok) return { ok: false, error: auth.error };

  const pendientesLocales = (
    await db
      .prepare(
        `SELECT id, numero, es_nota_credito, COALESCE(es_nota_debito, 0) AS es_nota_debito
         FROM documentos
         WHERE tipo = 'FACTURA' AND modo = 'REAL' AND estado = 'EMITIDO'
           AND medio = 'IMPRENTA_DIGITAL' AND control_fiscal IS NULL
         ORDER BY id DESC LIMIT 25`
      )
      .all<{ id: number; numero: number; es_nota_credito: number; es_nota_debito: number }>()
      .catch(() => ({ results: [] }))
  ).results;

  let recuperados = 0;
  const ambitoFiscal = ambitoFiscalImprenta(cfg);
  for (const d of pendientesLocales) {
    const tipoLocal: "FACTURA" | "NOTA_CREDITO" | "NOTA_DEBITO" = d.es_nota_credito
      ? "NOTA_CREDITO"
      : d.es_nota_debito
        ? "NOTA_DEBITO"
        : "FACTURA";
    const remoto = await consultarEstadoDocumentoTfhka(db, env, cfg, tipoLocal, d.numero, fetchFn).catch(() => null);
    if (remoto?.control_fiscal) {
      const rUpd = await db
        .prepare(
          `UPDATE documentos
           SET control_fiscal = ?, control_fiscal_registrado_en = COALESCE(control_fiscal_registrado_en, datetime('now')), fiscal_serial = COALESCE(fiscal_serial, ?)
           WHERE id = ? AND control_fiscal IS NULL AND estado = 'EMITIDO'`
        )
        .bind(remoto.control_fiscal, ambitoFiscal, d.id)
        .run()
        .catch(() => ({ meta: { changes: 0 } }));
      if ((rUpd.meta?.changes ?? 0) > 0) {
        recuperados++;
        const fh = fechaHoraAsignacionCaracas();
        await db.prepare(`DELETE FROM integraciones WHERE clave = ?`).bind(`imprenta_pendiente_${d.id}`).run().catch(() => {});
        await registrarEnvioImprentaDb(db, {
          documento_id: d.id,
          proveedor: cfg.proveedor || "The Factory HKA Venezuela",
          proveedor_tipo: PROVEEDOR_TFHKA,
          ambiente: cfg.ambiente,
          tipo_documento: tipoLocal,
          numero_documento: numeroDocumentoTfhka(d.numero),
          numero_serie: cfg.serie,
          control_fiscal: remoto.control_fiscal,
          pdf_url: remoto.pdf_url,
          estado: "ENVIADO_OK",
          ultimo_error: "",
          retornado_en: new Date().toISOString(),
          fecha_asignacion: remoto.fecha_asignacion || fh.fecha,
          hora_asignacion: remoto.hora_asignacion || fh.hora,
          imprenta_razon_social: remoto.imprenta_razon_social || TFHKA_RAZON_SOCIAL_DEFECTO,
          imprenta_autorizacion: remoto.imprenta_autorizacion || TFHKA_AUTORIZACION_DEFECTO,
        });
      }
    }
  }

  const localOkRow = await db
    .prepare(`SELECT COUNT(*) AS n FROM imprenta_envios WHERE estado IN ('ENVIADO_OK', 'ANULADO_OK')`)
    .first<{ n: number }>()
    .catch(() => ({ n: 0 }));

  const totalLocal = Number(localOkRow?.n ?? 0);
  // Refrescar también el contador de cupo en línea de TFHKA (ConsultaNumeraciones) para mantener el Visor al día
  const numRemoto = await consultarNumeracionesTfhka(db, env, cfg, fetchFn).catch(() => null);
  const totalServidor =
    numRemoto?.ok && typeof numRemoto.utilizados === "number" && Number.isFinite(numRemoto.utilizados)
      ? numRemoto.utilizados
      : totalLocal;
  const diferencia = totalServidor - totalLocal;

  const ahoraIso = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO integraciones (clave, valor, actualizado_en) VALUES ('imprenta_ultima_conciliacion_json', ?, ?)
       ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`
    )
    .bind(JSON.stringify({ en: ahoraIso, total_cg: totalServidor, total_local: totalLocal, diferencia, recuperados }), ahoraIso)
    .run()
    .catch(() => {});

  return {
    ok: true,
    total_cg: totalServidor,
    total_local: totalLocal,
    diferencia,
    recuperados,
    consultados: pendientesLocales.length,
  };
}

// ---------------------------------------------------------------- Descarga oficial de PDF (DescargaArchivo)

const MAX_PDF_BYTES_TFHKA = 10 * 1024 * 1024;

function decodificarBase64Bytes(b64Raw: string): Uint8Array | null {
  const limpio = b64Raw.replace(/^data:application\/pdf;base64,/i, "").replace(/\s+/g, "");
  if (!limpio || limpio.length < 16) return null;
  try {
    const bin = atob(limpio);
    if (bin.length > MAX_PDF_BYTES_TFHKA) return null;
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function esPdfValido(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 8 || bytes.byteLength > MAX_PDF_BYTES_TFHKA) return false;
  return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
}

export async function descargarPdfTfhka(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  cfg: ConfigImprentaConSecreto,
  params: {
    tipo_documento: "FACTURA" | "NOTA_CREDITO" | "NOTA_DEBITO" | string;
    numero_documento: number | string;
    serie?: string;
  },
  fetchFn: typeof fetch = fetch
): Promise<{ ok: true; bytes: Uint8Array; filename: string } | { ok: false; error: string }> {
  const valUrl = validarUrlImprentaSegura(cfg.url);
  if (!valUrl.ok) return { ok: false, error: valUrl.error };
  if (!cfg.usuario || !cfg.clave_clara) {
    return { ok: false, error: "Faltan las credenciales API de The Factory HKA." };
  }
  const host = normalizarHostTfhka(valUrl.url);
  const serieUsar = params.serie !== undefined ? String(params.serie).trim() : cfg.serie || "";
  const tipoCod = tipoDocumentoTfhka(params.tipo_documento);
  const numStr = numeroDocumentoTfhka(params.numero_documento);
  const filename = `TFHKA-${tipoCod}-${numStr}.pdf`;
  const body = {
    serie: serieUsar,
    tipoDocumento: tipoCod,
    numeroDocumento: numStr,
    tipoArchivo: "pdf",
  };

  for (let intento = 0; intento < 2; intento++) {
    const auth = await obtenerOCachearTokenTfhka(db, env, cfg, intento === 1, fetchFn);
    if (!auth.ok) return { ok: false, error: auth.error };
    const endpoint = `${host}${auth.apiPrefix}DescargaArchivo`;
    try {
      const r = await fetchFn(endpoint, {
        method: "POST",
        signal: AbortSignal.timeout(20_000),
        headers: {
          "Content-Type": "application/json",
          Accept: "application/pdf, application/json",
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify(body),
      });
      if (r.status === 401 && intento === 0) continue;
      if (!r.ok) {
        const jErr = (await r.json().catch(() => null)) as Record<string, any> | null;
        return {
          ok: false,
          error: String(jErr?.mensaje || jErr?.message || `The Factory HKA respondió HTTP ${r.status} en DescargaArchivo.`).slice(0, 260),
        };
      }
      const ctype = (r.headers.get("content-type") || "").toLowerCase();
      if (ctype.includes("application/pdf") || ctype.includes("application/octet-stream")) {
        const buf = new Uint8Array(await r.arrayBuffer());
        if (!esPdfValido(buf)) {
          return { ok: false, error: "El archivo recibido de The Factory HKA no es un PDF válido." };
        }
        return { ok: true, bytes: buf, filename };
      }

      const rawTxt = await r.text();
      let j: Record<string, any> | null = null;
      try {
        j = rawTxt ? JSON.parse(rawTxt) : null;
      } catch {
        j = null;
      }
      const b64 =
        j?.archivo ??
        j?.pdf ??
        j?.documento ??
        j?.resultado?.archivo ??
        j?.resultado?.pdf ??
        j?.data?.archivo ??
        j?.data?.pdf ??
        (typeof j?.resultado === "string" ? j.resultado : null) ??
        null;
      if (typeof b64 === "string") {
        const bytes = decodificarBase64Bytes(b64);
        if (bytes && esPdfValido(bytes)) {
          return { ok: true, bytes, filename };
        }
      }
      const urlPdfSeg = validarUrlPdfSegura(j?.urlPdf ?? j?.resultado?.urlPdf ?? j?.pdf_url ?? null);
      if (urlPdfSeg) {
        const rPdf = await fetchFn(urlPdfSeg, { signal: AbortSignal.timeout(15_000) });
        if (rPdf.ok) {
          const bytes = new Uint8Array(await rPdf.arrayBuffer());
          if (esPdfValido(bytes)) return { ok: true, bytes, filename };
        }
      }
      return {
        ok: false,
        error: String(j?.mensaje || j?.message || "The Factory HKA no devolvió un PDF válido en DescargaArchivo.").slice(0, 260),
      };
    } catch (e) {
      return { ok: false, error: `Error de red descargando PDF de The Factory HKA: ${(e as Error).message}` };
    }
  }
  return { ok: false, error: "Token rechazado por The Factory HKA al descargar PDF." };
}

// ---------------------------------------------------------------- Aplicar Retención sobre documento emitido (AplicarRetencion)

export async function aplicarRetencionTfhka(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  cfg: ConfigImprentaConSecreto,
  datos: {
    serie?: string;
    tipo_documento?: "FACTURA" | "NOTA_CREDITO" | "NOTA_DEBITO" | string;
    numero_documento: number | string;
    numero_control: string;
    base_imponible_bs: number;
    numero_comprobante_retencion: string;
    fecha_emision_cr: string;
    total_iva_bs: number;
    total_retenido_bs: number;
  },
  fetchFn: typeof fetch = fetch
): Promise<{ ok: boolean; mensaje?: string; error?: string }> {
  const fh = fechaHoraAsignacionCaracas();
  const body = {
    serie: datos.serie !== undefined ? datos.serie : cfg.serie || "",
    tipoDocumento: tipoDocumentoTfhka(datos.tipo_documento ?? "FACTURA"),
    numeroDocumento: numeroDocumentoTfhka(datos.numero_documento),
    numeroControl: limpiarTextoTfhka(datos.numero_control, 30),
    totalRetencion: {
      totalBaseImponible: formatearCentavosCg(datos.base_imponible_bs),
      numeroCompRetencion: limpiarTextoTfhka(datos.numero_comprobante_retencion, 20),
      fechaEmisionCR: formatearFechaTfhka(datos.fecha_emision_cr),
      totalIVA: formatearCentavosCg(datos.total_iva_bs),
      totalRetenido: formatearCentavosCg(datos.total_retenido_bs),
    },
    fechaAplicacion: fh.fecha,
    horaAplicacion: fh.hora.toLowerCase(),
  };
  const res = await peticionAutenticadaTfhka(db, env, cfg, "AplicarRetencion", { method: "POST", body, timeoutMs: 15_000 }, fetchFn);
  const evalOp = evaluarResultadoOperacionTfhka(res, "AplicarRetencion");
  if (!evalOp.ok) {
    return { ok: false, error: evalOp.error };
  }
  return { ok: true, mensaje: evalOp.mensaje };
}

// ---------------------------------------------------------------- Suite de Certificación Demo oficial TFHKA (21 escenarios)

export type ResultadoCasoCertificacionTfhka = {
  codigo: string;
  descripcion: string;
  tipo_documento: string;
  numero_documento: string;
  esperaba_error: boolean;
  ok: boolean;
  http_status: number;
  control_fiscal: string | null;
  mensaje: string;
};

export async function ejecutarSuiteCertificacionTfhka(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  cfg: ConfigImprentaConSecreto,
  opts?: {
    numero_inicio?: number;
    rif_emisor?: string;
    razon_emisor?: string;
    email_prueba?: string;
    incluir_errores?: boolean;
  },
  fetchFn: typeof fetch = fetch
): Promise<{
  ok: boolean;
  ambiente?: string;
  host?: string;
  fecha_ejecucion?: string;
  resumen?: { total: number; aprobados: number; fallidos: number; errores_controlados_ok: number };
  resultados?: ResultadoCasoCertificacionTfhka[];
  reporte_texto?: string;
  error?: string;
}> {
  // CANDADO CRÍTICO: jamás correr pruebas de certificación en ambiente PRODUCCION
  if (cfg.ambiente !== "PRUEBAS") {
    return {
      ok: false,
      error: "Bloqueado por seguridad fiscal: la Suite de Certificación The Factory HKA solo puede ejecutarse en ambiente PRUEBAS (Demo).",
    };
  }
  const valUrl = validarUrlImprentaSegura(cfg.url);
  if (!valUrl.ok) return { ok: false, error: valUrl.error };
  const host = normalizarHostTfhka(valUrl.url);

  const auth = await obtenerOCachearTokenTfhka(db, env, cfg, true, fetchFn);
  if (!auth.ok) return { ok: false, error: auth.error };

  const numInicio = Math.max(1, Math.min(99_999_000, Math.trunc(Number(opts?.numero_inicio ?? 100) || 100)));
  const incluirErrores = opts?.incluir_errores !== false;
  const emailPrueba = normalizarCorreoCg(opts?.email_prueba, "certificacion@facturayave.com");
  const fechaIso = new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
  const tasaE8 = 50_00000000; // Bs. 50.0000 por USD (exacto entero para cálculos limpios)
  const serieOpt = { serie: cfg.serie || "", sucursal: cfg.sucursal || "" };
  const emisorDemo = {
    rif: opts?.rif_emisor || "J-40123456-7",
    nombre_razon_social: opts?.razon_emisor || "EMPRESA CERTIFICACION FACTURAYA",
    email: emailPrueba,
  };

  let seq = numInicio;
  const nextNum = () => seq++;

  const numFac16 = nextNum();
  const numFac8 = nextNum();
  const numFac31 = nextNum();
  const numFacExenta = nextNum();
  const numFacPerc = nextNum();
  const numFacMixta = nextNum();
  const numFacUsdVes = nextNum();
  const numFacUsdBs = nextNum();
  const numFacIgtf = nextNum();
  const numFacDescRen = nextNum();
  const numFacDescGlob = nextNum();
  const numFacExtensa = nextNum();
  const numNcTotal = nextNum();
  const numNcParcial = nextNum();
  const numNd = nextNum();
  const numRetIva75 = nextNum();
  const numRetIva100 = nextNum();
  const numRetIslr = nextNum();
  const numGuia = nextNum();

  type Caso = {
    codigo: string;
    descripcion: string;
    tipo_documento: string;
    numero_documento: string;
    esperaba_error: boolean;
    construir: (controles: Record<string, string>) => Record<string, unknown>;
  };

  const baseComun = (num: number, extra: Partial<PayloadImprentaDocumento>): PayloadImprentaDocumento => ({
    documento_id: 0,
    tipo_documento: "FACTURA",
    numero: num,
    control_interno: num,
    fecha_emision: fechaIso,
    cliente_rif: "J-30111222-3",
    cliente_nombre: "CLIENTE PRUEBA CERTIFICACION C.A.",
    cliente_email: emailPrueba,
    cliente_direccion: "Av. Francisco de Miranda, Caracas",
    cliente_telefono: "04145551234",
    condicion: "CONTADO",
    emisor: emisorDemo,
    tasa_e8: tasaE8,
    subtotal_bs: 500000,
    iva_bs: 80000,
    igtf_bs: 0,
    total_bs: 580000,
    subtotal_usd: 10000,
    iva_usd: 1600,
    igtf_usd: 0,
    total_usd: 11600,
    ...extra,
  });

  const casos: Caso[] = [
    {
      codigo: "FAC_IVA_16",
      descripcion: "Factura gravada alícuota general 16% (G)",
      tipo_documento: "01",
      numero_documento: numeroDocumentoTfhka(numFac16),
      esperaba_error: false,
      construir: () =>
        construirDocumentoElectronicoTfhka(
          baseComun(numFac16, {
            nota: "Certificación TFHKA: Factura IVA 16%",
            renglones: [{ orden: 1, descripcion: "Servicio de soporte técnico 16%", cantidad_milli: 1000, precio_usd: 10000, alicuota_cent: 1600 }],
          }),
          serieOpt
        ),
    },
    {
      codigo: "FAC_IVA_8",
      descripcion: "Factura gravada alícuota reducida 8% (R)",
      tipo_documento: "01",
      numero_documento: numeroDocumentoTfhka(numFac8),
      esperaba_error: false,
      construir: () =>
        construirDocumentoElectronicoTfhka(
          baseComun(numFac8, {
            nota: "Certificación TFHKA: Factura IVA 8%",
            subtotal_bs: 500000, iva_bs: 40000, total_bs: 540000,
            subtotal_usd: 10000, iva_usd: 800, total_usd: 10800,
            renglones: [{ orden: 1, descripcion: "Servicio gravado alícuota reducida 8%", cantidad_milli: 1000, precio_usd: 10000, alicuota_cent: 800 }],
          }),
          serieOpt
        ),
    },
    {
      codigo: "FAC_IVA_31",
      descripcion: "Factura gravada alícuota adicional suntuaria 31% (A)",
      tipo_documento: "01",
      numero_documento: numeroDocumentoTfhka(numFac31),
      esperaba_error: false,
      construir: () =>
        construirDocumentoElectronicoTfhka(
          baseComun(numFac31, {
            nota: "Certificación TFHKA: Factura IVA 31%",
            subtotal_bs: 500000, iva_bs: 155000, total_bs: 655000,
            subtotal_usd: 10000, iva_usd: 3100, total_usd: 13100,
            renglones: [{ orden: 1, tipo: "PRODUCTO", descripcion: "Artículo suntuario 31%", cantidad_milli: 1000, precio_usd: 10000, alicuota_cent: 3100 }],
          }),
          serieOpt
        ),
    },
    {
      codigo: "FAC_EXENTA",
      descripcion: "Factura exenta de IVA 0% (E)",
      tipo_documento: "01",
      numero_documento: numeroDocumentoTfhka(numFacExenta),
      esperaba_error: false,
      construir: () =>
        construirDocumentoElectronicoTfhka(
          baseComun(numFacExenta, {
            nota: "Certificación TFHKA: Factura Exenta",
            subtotal_bs: 250000, iva_bs: 0, total_bs: 250000,
            subtotal_usd: 5000, iva_usd: 0, total_usd: 5000,
            renglones: [{ orden: 1, descripcion: "Servicio exento de IVA", cantidad_milli: 1000, precio_usd: 5000, alicuota_cent: 0 }],
          }),
          serieOpt
        ),
    },
    {
      codigo: "FAC_PERCIBIDO",
      descripcion: "Factura con IVA percibido 0% (P)",
      tipo_documento: "01",
      numero_documento: numeroDocumentoTfhka(numFacPerc),
      esperaba_error: false,
      construir: () =>
        construirDocumentoElectronicoTfhka(
          baseComun(numFacPerc, {
            nota: "Certificación TFHKA: Factura Percibida",
            subtotal_bs: 250000, iva_bs: 0, total_bs: 250000,
            subtotal_usd: 5000, iva_usd: 0, total_usd: 5000,
            renglones: [{ orden: 1, tipo: "PRODUCTO", descripcion: "Producto con IVA percibido", cantidad_milli: 1000, precio_usd: 5000, alicuota_cent: 0, es_percibido: true }],
          }),
          serieOpt
        ),
    },
    {
      codigo: "FAC_MIXTA_COMPLETA",
      descripcion: "Factura mixta con 5 alícuotas (16% G + 8% R + 31% A + Exento E + Percibido P)",
      tipo_documento: "01",
      numero_documento: numeroDocumentoTfhka(numFacMixta),
      esperaba_error: false,
      construir: () =>
        construirDocumentoElectronicoTfhka(
          baseComun(numFacMixta, {
            nota: "Certificación TFHKA: Mixta completa",
            subtotal_bs: 500000, iva_bs: 55000, total_bs: 555000, // 5 renglones de Bs 1000 ($20): IVA 160+80+310+0+0 = Bs 550
            subtotal_usd: 10000, iva_usd: 1100, total_usd: 11100,
            renglones: [
              { orden: 1, descripcion: "Ítem gravado 16%", cantidad_milli: 1000, precio_usd: 2000, alicuota_cent: 1600 },
              { orden: 2, descripcion: "Ítem reducido 8%", cantidad_milli: 1000, precio_usd: 2000, alicuota_cent: 800 },
              { orden: 3, tipo: "PRODUCTO", descripcion: "Ítem adicional 31%", cantidad_milli: 1000, precio_usd: 2000, alicuota_cent: 3100 },
              { orden: 4, descripcion: "Ítem exento 0%", cantidad_milli: 1000, precio_usd: 2000, alicuota_cent: 0 },
              { orden: 5, tipo: "PRODUCTO", descripcion: "Ítem percibido 0%", cantidad_milli: 1000, precio_usd: 2000, alicuota_cent: 0, es_percibido: true },
            ],
          }),
          serieOpt
        ),
    },
    {
      codigo: "FAC_USD_VES",
      descripcion: "Factura en divisa USD con equivalencia VES e IGTF 3%",
      tipo_documento: "01",
      numero_documento: numeroDocumentoTfhka(numFacUsdVes),
      esperaba_error: false,
      construir: () =>
        construirDocumentoElectronicoTfhka(
          baseComun(numFacUsdVes, {
            moneda_base: "USD",
            nota: "Certificación TFHKA: USD con equivalencia VES + IGTF",
            subtotal_bs: 500000, iva_bs: 80000, igtf_bs: 17400, total_bs: 597400,
            subtotal_usd: 10000, iva_usd: 1600, igtf_usd: 348, total_usd: 11948,
            renglones: [{ orden: 1, descripcion: "Licencia anual en USD", cantidad_milli: 1000, precio_usd: 10000, alicuota_cent: 1600 }],
          }),
          serieOpt
        ),
    },
    {
      codigo: "FAC_USD_PAGADA_BS",
      descripcion: "Factura en divisa USD pagada en Bolívares (sin IGTF)",
      tipo_documento: "01",
      numero_documento: numeroDocumentoTfhka(numFacUsdBs),
      esperaba_error: false,
      construir: () =>
        construirDocumentoElectronicoTfhka(
          baseComun(numFacUsdBs, {
            moneda_base: "USD",
            nota: "Certificación TFHKA: USD pagada en VES sin IGTF",
            subtotal_bs: 500000, iva_bs: 80000, igtf_bs: 0, total_bs: 580000,
            subtotal_usd: 10000, iva_usd: 1600, igtf_usd: 0, total_usd: 11600,
            renglones: [{ orden: 1, descripcion: "Servicio referenciado en USD pagado en Bs", cantidad_milli: 1000, precio_usd: 10000, alicuota_cent: 1600 }],
          }),
          serieOpt
        ),
    },
    {
      codigo: "FAC_IGTF_3",
      descripcion: "Factura VES con pago en divisas + IGTF 3% (Forma 09)",
      tipo_documento: "01",
      numero_documento: numeroDocumentoTfhka(numFacIgtf),
      esperaba_error: false,
      construir: () =>
        construirDocumentoElectronicoTfhka(
          baseComun(numFacIgtf, {
            nota: "Certificación TFHKA: IGTF 3%",
            subtotal_bs: 500000, iva_bs: 80000, igtf_bs: 17400, total_bs: 597400,
            subtotal_usd: 10000, iva_usd: 1600, igtf_usd: 348, total_usd: 11948,
            renglones: [{ orden: 1, descripcion: "Servicio con pago en divisas + IGTF", cantidad_milli: 1000, precio_usd: 10000, alicuota_cent: 1600 }],
          }),
          serieOpt
        ),
    },
    {
      codigo: "FAC_DESC_RENGLON",
      descripcion: "Factura con descuento por renglón (DescuentoMonto)",
      tipo_documento: "01",
      numero_documento: numeroDocumentoTfhka(numFacDescRen),
      esperaba_error: false,
      construir: () =>
        construirDocumentoElectronicoTfhka(
          baseComun(numFacDescRen, {
            nota: "Certificación TFHKA: Descuento por renglón",
            subtotal_bs: 450000, iva_bs: 72000, total_bs: 522000,
            subtotal_usd: 9000, iva_usd: 1440, total_usd: 10440,
            renglones: [
              {
                orden: 1,
                descripcion: "Servicio con 10% descuento en renglón",
                cantidad_milli: 1000,
                precio_usd: 10000,
                descuento_usd: 1000,
                descuento_bs: 50000,
                monto_usd: 9000,
                monto_bs: 450000,
                alicuota_cent: 1600,
              },
            ],
          }),
          serieOpt
        ),
    },
    {
      codigo: "FAC_DESC_GLOBAL",
      descripcion: "Factura con descuento global (ListaDescBonificacion)",
      tipo_documento: "01",
      numero_documento: numeroDocumentoTfhka(numFacDescGlob),
      esperaba_error: false,
      construir: () =>
        construirDocumentoElectronicoTfhka(
          baseComun(numFacDescGlob, {
            nota: "Certificación TFHKA: Descuento global",
            descuento_global_bs: 50000,
            descuento_global_usd: 1000,
            descuento_global_desc: "Descuento pronto pago 10%",
            subtotal_bs: 450000, iva_bs: 72000, total_bs: 522000,
            subtotal_usd: 9000, iva_usd: 1440, total_usd: 10440,
            // Ítem con precio bruto (5000.00 Bs): el descuento global (500.00 Bs) se aplica a nivel Totales/ImpuestosSubtotal (reglas [1006] y [1044]).
            renglones: [{ orden: 1, descripcion: "Consultoría con descuento global", cantidad_milli: 1000, precio_usd: 10000, alicuota_cent: 1600 }],
          }),
          serieOpt
        ),
    },
    {
      codigo: "FAC_DETALLE_EXTENSO",
      descripcion: "Factura con detalle extenso (25 ítems / paginación)",
      tipo_documento: "01",
      numero_documento: numeroDocumentoTfhka(numFacExtensa),
      esperaba_error: false,
      construir: () =>
        construirDocumentoElectronicoTfhka(
          baseComun(numFacExtensa, {
            nota: "Certificación TFHKA: Detalle extenso 25 ítems",
            subtotal_bs: 1_250_000, iva_bs: 200_000, total_bs: 1_450_000,
            subtotal_usd: 25_000, iva_usd: 4_000, total_usd: 29_000,
            renglones: Array.from({ length: 25 }, (_, i) => ({
              orden: i + 1,
              tipo: i % 2 === 0 ? "SERVICIO" : "PRODUCTO",
              descripcion: `Ítem de certificación n.º ${i + 1}`,
              cantidad_milli: 1000,
              precio_usd: 1000,
              alicuota_cent: 1600,
            })),
          }),
          serieOpt
        ),
    },
    {
      codigo: "NC_TOTAL",
      descripcion: "Nota de Crédito Total (02) afectando Factura 16%",
      tipo_documento: "02",
      numero_documento: numeroDocumentoTfhka(numNcTotal),
      esperaba_error: false,
      construir: () =>
        construirDocumentoElectronicoTfhka(
          baseComun(numNcTotal, {
            tipo_documento: "NOTA_CREDITO",
            factura_afectada_numero: numFac16,
            factura_afectada_fecha: fechaIso,
            factura_afectada_monto_bs: 580000,
            motivo_nc: "Anulación / Devolución total de prueba certificación",
            renglones: [{ orden: 1, descripcion: "Devolución servicio 16%", cantidad_milli: 1000, precio_usd: 10000, alicuota_cent: 1600 }],
          }),
          serieOpt
        ),
    },
    {
      codigo: "NC_PARCIAL",
      descripcion: "Nota de Crédito Parcial (02) afectando Factura Mixta",
      tipo_documento: "02",
      numero_documento: numeroDocumentoTfhka(numNcParcial),
      esperaba_error: false,
      construir: () =>
        construirDocumentoElectronicoTfhka(
          baseComun(numNcParcial, {
            tipo_documento: "NOTA_CREDITO",
            factura_afectada_numero: numFacMixta,
            factura_afectada_fecha: fechaIso,
            factura_afectada_monto_bs: 555000,
            motivo_nc: "Devolución parcial ítem 16%",
            subtotal_bs: 100000, iva_bs: 16000, total_bs: 116000,
            subtotal_usd: 2000, iva_usd: 320, total_usd: 2320,
            renglones: [{ orden: 1, descripcion: "Ítem gravado 16%", cantidad_milli: 1000, precio_usd: 2000, alicuota_cent: 1600 }],
          }),
          serieOpt
        ),
    },
    {
      codigo: "ND_RECARGO",
      descripcion: "Nota de Débito por recargo (03)",
      tipo_documento: "03",
      numero_documento: numeroDocumentoTfhka(numNd),
      esperaba_error: false,
      construir: () =>
        construirDocumentoElectronicoTfhka(
          baseComun(numNd, {
            tipo_documento: "NOTA_DEBITO",
            factura_afectada_numero: numFac16,
            factura_afectada_fecha: fechaIso,
            factura_afectada_monto_bs: 580000,
            motivo_nc: "Recargo por flete adicional certificación",
            subtotal_bs: 100000, iva_bs: 16000, total_bs: 116000,
            subtotal_usd: 2000, iva_usd: 320, total_usd: 2320,
            renglones: [{ orden: 1, descripcion: "Recargo por flete", cantidad_milli: 1000, precio_usd: 2000, alicuota_cent: 1600 }],
          }),
          serieOpt
        ),
    },
    {
      codigo: "RET_IVA_75",
      descripcion: "Comprobante de Retención IVA 75% (05)",
      tipo_documento: "05",
      numero_documento: normalizarNumeroComprobanteRetencionTfhka(undefined, fechaIso, numRetIva75),
      esperaba_error: false,
      construir: (controles) =>
        construirComprobanteRetencionIvaTfhka(
          {
            numero: numRetIva75,
            numero_comprobante: normalizarNumeroComprobanteRetencionTfhka(undefined, fechaIso, numRetIva75),
            fecha_emision: fechaIso,
            sujeto_rif: "J-30111222-3",
            sujeto_nombre: "PROVEEDOR CERTIFICACION C.A.",
            sujeto_email: emailPrueba,
            factura_fecha: fechaIso,
            factura_numero: numFac16,
            factura_control: controles.FAC_IVA_16 || "00-00000001",
            monto_total_bs: 580000,
            monto_exento_bs: 0,
            base_imponible_bs: 500000,
            alicuota_iva_cent: 1600,
            porcentaje_retencion_cent: 7500,
            monto_iva_bs: 80000,
            monto_retenido_bs: 60000,
          },
          serieOpt
        ),
    },
    {
      codigo: "RET_IVA_100",
      descripcion: "Comprobante de Retención IVA 100% (05)",
      tipo_documento: "05",
      numero_documento: normalizarNumeroComprobanteRetencionTfhka(undefined, fechaIso, numRetIva100),
      esperaba_error: false,
      construir: (controles) =>
        construirComprobanteRetencionIvaTfhka(
          {
            numero: numRetIva100,
            numero_comprobante: normalizarNumeroComprobanteRetencionTfhka(undefined, fechaIso, numRetIva100),
            fecha_emision: fechaIso,
            sujeto_rif: "J-30111222-3",
            sujeto_nombre: "PROVEEDOR CERTIFICACION C.A.",
            sujeto_email: emailPrueba,
            factura_fecha: fechaIso,
            factura_numero: numFac8,
            factura_control: controles.FAC_IVA_8 || "00-00000002",
            monto_total_bs: 540000,
            monto_exento_bs: 0,
            base_imponible_bs: 500000,
            alicuota_iva_cent: 800,
            porcentaje_retencion_cent: 10000,
            monto_iva_bs: 40000,
            monto_retenido_bs: 40000,
          },
          serieOpt
        ),
    },
    {
      codigo: "RET_ISLR",
      descripcion: "Comprobante de Retención ISLR (06)",
      tipo_documento: "06",
      numero_documento: normalizarNumeroComprobanteRetencionTfhka(undefined, fechaIso, numRetIslr),
      esperaba_error: false,
      construir: (controles) =>
        construirComprobanteRetencionIslrTfhka(
          {
            numero: numRetIslr,
            numero_comprobante: normalizarNumeroComprobanteRetencionTfhka(undefined, fechaIso, numRetIslr),
            fecha_emision: fechaIso,
            sujeto_rif: "J-30111222-3",
            sujeto_nombre: "PROVEEDOR SERVICIOS C.A.",
            sujeto_email: emailPrueba,
            factura_fecha: fechaIso,
            factura_numero: numFac16,
            factura_control: controles.FAC_IVA_16 || "00-00000001",
            monto_total_bs: 580000,
            base_imponible_bs: 500000,
            porcentaje_retencion_cent: 200,
            sustraendo_bs: 0,
            monto_retenido_bs: 10000,
            codigo_concepto: "053",
          },
          serieOpt
        ),
    },
    {
      codigo: "GUIA_DESPACHO",
      descripcion: "Guía de Despacho (04)",
      tipo_documento: "04",
      numero_documento: numeroDocumentoTfhka(numGuia),
      esperaba_error: false,
      construir: () =>
        construirGuiaDespachoTfhka(
          {
            numero: numGuia,
            fecha_emision: fechaIso,
            cliente_rif: "J-30111222-3",
            cliente_nombre: "DESTINATARIO CERTIFICACION C.A.",
            cliente_direccion: "Valencia, Carabobo",
            cliente_email: emailPrueba,
            motivo_traslado: "Venta",
            tipo_producto: "Equipos de computación",
            origen_producto: "Almacén Central Caracas",
            destino_producto: "Sucursal Valencia",
            conductor_nombre: "Carlos Conductor",
            conductor_rif: "V-18123456",
            vehiculo_tipo: "Camión 350",
            vehiculo_placa: "A12BC3D",
            transportista: "Transporte Propio, C.A.",
            transportista_rif: "J-301112223",
            transportista_domicilio: "Almacén Central Caracas",
            peso_total: "25 kg",
            renglones: [{ descripcion: "Equipos de computación sellados", cantidad_milli: 2000, codigo: "EQ-01" }],
          },
          serieOpt
        ),
    },
  ];

  if (incluirErrores) {
    casos.push(
      {
        codigo: "ERR_DUPLICADO",
        descripcion: "Validación negativa: rechazo por N.º de documento duplicado",
        tipo_documento: "01",
        numero_documento: numeroDocumentoTfhka(numFac16),
        esperaba_error: true,
        construir: () =>
          construirDocumentoElectronicoTfhka(
            baseComun(numFac16, {
              nota: "Intento duplicado controlado",
              renglones: [{ orden: 1, descripcion: "Duplicado controlado", cantidad_milli: 1000, precio_usd: 10000, alicuota_cent: 1600 }],
            }),
            serieOpt
          ),
      },
      {
        codigo: "ERR_CAMPOS_FALTANTES",
        descripcion: "Validación negativa: rechazo por campos obligatorios faltantes",
        tipo_documento: "01",
        numero_documento: numeroDocumentoTfhka(nextNum()),
        esperaba_error: true,
        construir: () => ({
          DocumentoElectronico: {
            Encabezado: {
              IdentificacionDocumento: {
                TipoDocumento: "01",
                NumeroDocumento: "",
                Serie: serieOpt.serie,
                Sucursal: serieOpt.sucursal,
              },
              Comprador: { TipoIdentificacion: "", NumeroIdentificacion: "", RazonSocial: "" },
              Totales: null,
            },
            DetallesItems: [],
          },
        }),
      }
    );
  }

  const controlesObtenidos: Record<string, string> = {};
  const resultados: ResultadoCasoCertificacionTfhka[] = [];

  for (const caso of casos) {
    const body = caso.construir(controlesObtenidos);
    const res = await peticionAutenticadaTfhka(db, env, cfg, "Emision", { method: "POST", body, timeoutMs: 25_000 }, fetchFn);
    const parsed = res.error ? null : extraerRespuestaEmisionTfhka(res.data, res.status);

    if (caso.esperaba_error) {
      const rechazadoOk = !res.ok || !parsed?.ok || !parsed?.control_fiscal;
      resultados.push({
        codigo: caso.codigo,
        descripcion: caso.descripcion,
        tipo_documento: caso.tipo_documento,
        numero_documento: caso.numero_documento,
        esperaba_error: true,
        ok: rechazadoOk,
        http_status: res.status,
        control_fiscal: parsed?.control_fiscal ?? null,
        mensaje: rechazadoOk
          ? `Rechazo controlado OK: ${parsed?.error || res.error || `HTTP ${res.status}`}`
          : "Se esperaba rechazo de validación, pero la API devolvió éxito.",
      });
    } else if (res.ok && parsed?.ok && parsed.control_fiscal) {
      controlesObtenidos[caso.codigo] = parsed.control_fiscal;
      resultados.push({
        codigo: caso.codigo,
        descripcion: caso.descripcion,
        tipo_documento: caso.tipo_documento,
        numero_documento: caso.numero_documento,
        esperaba_error: false,
        ok: true,
        http_status: res.status,
        control_fiscal: parsed.control_fiscal,
        mensaje: `Control asignado: ${parsed.control_fiscal}`,
      });
    } else {
      resultados.push({
        codigo: caso.codigo,
        descripcion: caso.descripcion,
        tipo_documento: caso.tipo_documento,
        numero_documento: caso.numero_documento,
        esperaba_error: false,
        ok: false,
        http_status: res.status,
        control_fiscal: null,
        mensaje: res.error || parsed?.error || `HTTP ${res.status}`,
      });
    }
  }

  const aprobados = resultados.filter((r) => r.ok && !r.esperaba_error).length;
  const erroresControladosOk = resultados.filter((r) => r.ok && r.esperaba_error).length;
  const fallidos = resultados.filter((r) => !r.ok).length;
  const fechaEjec = new Date().toISOString();

  const lineasReporte = [
    `REPORTE DE CERTIFICACIÓN DEMO — THE FACTORY HKA VENEZUELA (FacturaYa Venezuela v5.10.0)`,
    `Fecha: ${fechaEjec} | Ambiente: PRUEBAS (Demo) | Host: ${host}${auth.apiPrefix}`,
    `Emisor: ${emisorDemo.nombre_razon_social} (${emisorDemo.rif}) | Serie: "${serieOpt.serie}" | Sucursal: "${serieOpt.sucursal}"`,
    `Resultado: ${aprobados + erroresControladosOk}/${resultados.length} OK (${aprobados} emisiones + ${erroresControladosOk} errores controlados, ${fallidos} fallidos)`,
    ``,
    ...resultados.map(
      (r, idx) =>
        `${String(idx + 1).padStart(2, "0")}. [${r.ok ? "OK" : "FAIL"}] ${r.codigo} (Tipo ${r.tipo_documento} · Doc ${r.numero_documento}) -> ${
          r.control_fiscal ? `Control ${r.control_fiscal}` : r.mensaje
        }`
    ),
  ];

  return {
    ok: fallidos === 0,
    ambiente: "PRUEBAS",
    host: `${host}${auth.apiPrefix}`,
    fecha_ejecucion: fechaEjec,
    resumen: {
      total: resultados.length,
      aprobados,
      fallidos,
      errores_controlados_ok: erroresControladosOk,
    },
    resultados,
    reporte_texto: lineasReporte.join("\n"),
  };
}

// ---------------------------------------------------------------- Etapa 2: Emisión HTTP en TFHKA para Retenciones (05/06) y Guías (04)

export async function enviarRetencionTfhka(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  cfg: ConfigImprentaConSecreto,
  payload: PayloadRetencionImprenta,
  fetchFn: typeof fetch = fetch
): Promise<{
  ok: boolean;
  control_fiscal: string | null;
  pdf_url: string | null;
  proveedor: string;
  proveedor_tipo: TipoProveedorImprenta;
  error?: string;
}> {
  const provNombre = cfg.proveedor || "The Factory HKA Venezuela";
  const serieOpt = { serie: cfg.serie || "", sucursal: cfg.sucursal || "" };
  const tipoCompra = String(payload.compra_tipo_documento ?? "FACTURA").toUpperCase();
  const tipoCodCompra: "01" | "02" | "03" =
    tipoCompra === "NOTA_CREDITO" || tipoCompra === "NC"
      ? "02"
      : tipoCompra === "NOTA_DEBITO" || tipoCompra === "ND"
        ? "03"
        : "01";

  const detallesIvaTfhka =
    Array.isArray(payload.detalles) && payload.detalles.length > 0
      ? payload.detalles.map((d) => ({
          fecha_documento: payload.compra_fecha,
          tipo_documento: tipoCodCompra,
          serie_documento: payload.compra_serie ?? "",
          numero_documento: payload.compra_numero,
          numero_control: payload.compra_control || "00-00000001",
          tipo_transaccion: "01" as const,
          monto_total_bs: d.monto_total_bs,
          monto_exento_bs: d.monto_exento_bs,
          base_imponible_bs: d.base_imponible_bs,
          alicuota_iva_cent: d.alicuota_iva_cent,
          porcentaje_retencion_cent: payload.porcentaje_retencion_cent,
          monto_iva_bs: d.monto_iva_bs,
          monto_retenido_bs: d.monto_retenido_bs,
          factura_afectada_nc: payload.compra_factura_afectada ?? undefined,
        }))
      : undefined;

  const body =
    payload.tipo_retencion === "ISLR"
      ? construirComprobanteRetencionIslrTfhka(
          {
            numero: payload.retencion_id,
            numero_comprobante: payload.numero_comprobante,
            fecha_emision: payload.fecha_emision,
            sujeto_rif: payload.sujeto_rif,
            sujeto_nombre: payload.sujeto_nombre,
            sujeto_direccion: payload.sujeto_direccion ?? undefined,
            sujeto_telefono: payload.sujeto_telefono ?? undefined,
            sujeto_email: payload.sujeto_email ?? undefined,
            factura_fecha: payload.compra_fecha,
            factura_numero: payload.compra_numero,
            factura_control: payload.compra_control || "00-00000001",
            factura_serie: payload.compra_serie ?? "",
            factura_tipo_documento: tipoCodCompra,
            monto_total_bs: payload.monto_total_bs,
            base_imponible_bs: payload.base_imponible_bs,
            porcentaje_retencion_cent: payload.porcentaje_retencion_cent,
            sustraendo_bs: payload.sustraendo_bs ?? 0,
            monto_retenido_bs: payload.monto_retenido_bs,
            codigo_concepto: payload.codigo_concepto ?? undefined,
          },
          serieOpt
        )
      : construirComprobanteRetencionIvaTfhka(
          {
            numero: payload.retencion_id,
            numero_comprobante: payload.numero_comprobante,
            fecha_emision: payload.fecha_emision,
            sujeto_rif: payload.sujeto_rif,
            sujeto_nombre: payload.sujeto_nombre,
            sujeto_direccion: payload.sujeto_direccion ?? undefined,
            sujeto_telefono: payload.sujeto_telefono ?? undefined,
            sujeto_email: payload.sujeto_email ?? undefined,
            factura_fecha: payload.compra_fecha,
            factura_numero: payload.compra_numero,
            factura_control: payload.compra_control || "00-00000001",
            factura_serie: payload.compra_serie ?? "",
            factura_tipo_documento: tipoCodCompra,
            es_negativo: tipoCodCompra === "02",
            factura_afectada_nc: payload.compra_factura_afectada ?? undefined,
            monto_total_bs: payload.monto_total_bs,
            monto_exento_bs: payload.monto_exento_bs,
            base_imponible_bs: payload.base_imponible_bs,
            alicuota_iva_cent: payload.alicuota_iva_cent ?? 1600,
            porcentaje_retencion_cent: payload.porcentaje_retencion_cent,
            monto_iva_bs: payload.monto_iva_bs ?? 0,
            monto_retenido_bs: payload.monto_retenido_bs,
            detalles: detallesIvaTfhka,
          },
          serieOpt
        );

  const res = await peticionAutenticadaTfhka(db, env, cfg, "Emision", { method: "POST", body, timeoutMs: 25_000 }, fetchFn);
  if (res.error) {
    return {
      ok: false,
      control_fiscal: null,
      pdf_url: null,
      proveedor: provNombre,
      proveedor_tipo: PROVEEDOR_TFHKA,
      error: res.error,
    };
  }
  const parsed = extraerRespuestaEmisionTfhka(res.data, res.status);
  if (!res.ok || !parsed.ok || !parsed.control_fiscal) {
    return {
      ok: false,
      control_fiscal: null,
      pdf_url: null,
      proveedor: provNombre,
      proveedor_tipo: PROVEEDOR_TFHKA,
      error: parsed.error || `The Factory HKA respondió HTTP ${res.status}`,
    };
  }
  return {
    ok: true,
    control_fiscal: parsed.control_fiscal,
    pdf_url: parsed.pdf_url,
    proveedor: provNombre,
    proveedor_tipo: PROVEEDOR_TFHKA,
  };
}

export async function enviarGuiaDespachoTfhka(
  db: D1Database,
  env: Record<string, unknown> | undefined,
  cfg: ConfigImprentaConSecreto,
  payload: PayloadGuiaImprenta,
  fetchFn: typeof fetch = fetch
): Promise<{
  ok: boolean;
  control_fiscal: string | null;
  pdf_url: string | null;
  proveedor: string;
  proveedor_tipo: TipoProveedorImprenta;
  error?: string;
}> {
  const provNombre = cfg.proveedor || "The Factory HKA Venezuela";
  const serieOpt = { serie: cfg.serie || "", sucursal: cfg.sucursal || "" };
  const body = construirGuiaDespachoTfhka(
    {
      numero: payload.numero,
      fecha_emision: payload.fecha_emision,
      cliente_rif: payload.cliente_rif,
      cliente_nombre: payload.cliente_nombre,
      cliente_direccion: payload.cliente_direccion ?? undefined,
      cliente_telefono: payload.cliente_telefono ?? undefined,
      cliente_email: payload.cliente_email ?? undefined,
      motivo_traslado: payload.motivo_traslado || "Traslado de mercancía",
      tipo_producto: payload.tipo_producto || "Mercancía general",
      origen_producto: payload.origen || "Depósito Principal",
      destino_producto: payload.destino || payload.cliente_direccion || "Dirección del Cliente",
      conductor_nombre: payload.conductor_nombre || "Conductor Autorizado",
      conductor_rif: payload.conductor_rif || payload.cliente_rif,
      conductor_licencia: payload.conductor_licencia ?? undefined,
      conductor_contacto: payload.conductor_contacto ?? undefined,
      vehiculo_tipo: payload.vehiculo_tipo ?? undefined,
      vehiculo_numero: payload.vehiculo_numero ?? undefined,
      vehiculo_placa: payload.vehiculo_placa || "AA000AA",
      transportista: payload.transportista ?? undefined,
      transportista_rif: payload.transportista_rif ?? undefined,
      transportista_domicilio: payload.transportista_domicilio ?? undefined,
      peso_total: payload.peso_total ?? undefined,
      renglones: payload.renglones.map((r) => ({
        descripcion: r.descripcion,
        cantidad_milli: r.cantidad_milli,
        codigo: r.codigo ?? undefined,
      })),
    },
    serieOpt
  );

  const res = await peticionAutenticadaTfhka(db, env, cfg, "Emision", { method: "POST", body, timeoutMs: 25_000 }, fetchFn);
  if (res.error) {
    return {
      ok: false,
      control_fiscal: null,
      pdf_url: null,
      proveedor: provNombre,
      proveedor_tipo: PROVEEDOR_TFHKA,
      error: res.error,
    };
  }
  const parsed = extraerRespuestaEmisionTfhka(res.data, res.status);
  if (!res.ok || !parsed.ok || !parsed.control_fiscal) {
    return {
      ok: false,
      control_fiscal: null,
      pdf_url: null,
      proveedor: provNombre,
      proveedor_tipo: PROVEEDOR_TFHKA,
      error: parsed.error || `The Factory HKA respondió HTTP ${res.status}`,
    };
  }
  return {
    ok: true,
    control_fiscal: parsed.control_fiscal,
    pdf_url: parsed.pdf_url,
    proveedor: provNombre,
    proveedor_tipo: PROVEEDOR_TFHKA,
  };
}

