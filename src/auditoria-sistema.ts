// Informe de Auditoría Técnica Anónimo (Solo Lectura · Sin PII ni Secretos)
// Diseñado para diagnosticar producción "en el aire" (migraciones, triggers, índices,
// bindings DB_n desconectados, latencias D1, crons y circuitos de correo) sin exponer
// clientes, RIFs, correos, teléfonos, facturas, contraseñas ni llaves de API.
import { leerConfigCloudflare } from "./cloudflare-api";
import { leerCircuitos, leerConfigPlataforma, leerUsoHoy } from "./correo-plataforma";
import { fechaCaracas } from "./comun";
import { asegurarTablasMultiTenant, obtenerDbInquilino } from "./inquilinos";
import { esModoPlanFree, horaCaracas, leerEstadoMantenimiento, listarLogsMantenimiento } from "./mantenimiento";
import { MIGRACIONES } from "./migraciones";
import { obtenerBucketR2 } from "./respaldos-r2";
import { diagnosticarInquilino } from "./salud-bd";

export const FORMATO_INFORME_AUDITORIA = "facturaya-informe-auditoria/v1";
const VERSION_PLATAFORMA = "6.0.17";

const PATRON_EMAIL = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PATRON_RIF = /\b[JVEGPC]-?\d{6,9}(?:-?\d)?\b/gi;
const PATRON_TEL = /(?:\+?58[\s-]?)?0?(?:412|414|416|424|426|2\d{2})[\s-]?\d{3}[\s-]?\d{4}\b/g;
const PATRON_SECRETOS = /\b(?:sk|pk|xkeysib|re|Bearer|eyJ)[A-Za-z0-9._-]{12,}\b/g;
const PATRON_HEX_LARGO = /\b[a-f0-9]{32,}\b/gi;
const PATRON_IP = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const PATRON_URL_QUERY = /(https?:\/\/[^\s?#"']+)\?[^\s#"']+/gi;

// Limpia cualquier dato personal o credencial antes de incluir mensajes técnicos/errores.
export function sanitizarTextoAuditoria(bruto: unknown, maxLen = 180): string {
  const s = String(bruto ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  const limpio = s
    .replace(PATRON_EMAIL, "[correo]")
    .replace(PATRON_URL_QUERY, "$1?[params]")
    .replace(PATRON_SECRETOS, "[credencial]")
    .replace(PATRON_HEX_LARGO, "[hash]")
    .replace(PATRON_RIF, "[RIF]")
    .replace(PATRON_TEL, "[telefono]")
    .replace(PATRON_IP, "[ip]");
  return limpio.length > maxLen ? `${limpio.slice(0, maxLen - 1)}…` : limpio;
}

export interface ResultadoCheckLectura {
  id: string;
  ok: boolean;
  detalle: string;
}

async function medirConteo(db: D1Database, sql: string): Promise<number | null> {
  try {
    const r = await db.prepare(sql).first<{ n: number }>();
    return Number(r?.n ?? 0);
  } catch {
    return null;
  }
}

export async function generarInformeAuditoriaSistema(
  rawDb: D1Database,
  envObj: Record<string, unknown>,
  opts?: { desde?: number; limite?: number }
) {
  const inicioTotal = Date.now();
  await asegurarTablasMultiTenant(rawDb);

  const desde = Math.max(0, Math.floor(Number(opts?.desde ?? 0) || 0));
  const limite = Math.max(1, Math.min(25, Math.floor(Number(opts?.limite ?? 25) || 25)));
  const totalMigracionesEsperadas = MIGRACIONES.length;
  const ultimaMigracionEsperada = MIGRACIONES[MIGRACIONES.length - 1]?.id ?? "";

  // 1) Inventario de inquilinos (SOLO metadatos no personales)
  let inquilinosFilas: Array<{
    codigo: string;
    tipo_db: string;
    tipo_contribuyente: string;
    medio_facturacion: string;
    estado?: string;
    d1_uuid?: string | null;
  }> = [];
  try {
    const r = await rawDb
      .prepare(
        `SELECT codigo, tipo_db, tipo_contribuyente, medio_facturacion, estado, d1_uuid
         FROM _mt_inquilinos
         ORDER BY CASE WHEN codigo = 'principal' THEN 0 ELSE 1 END, creado_en ASC`
      )
      .all<typeof inquilinosFilas[number]>();
    inquilinosFilas = r.results ?? [];
  } catch {
    const r = await rawDb
      .prepare(
        `SELECT codigo, tipo_db, tipo_contribuyente, medio_facturacion
         FROM _mt_inquilinos
         ORDER BY CASE WHEN codigo = 'principal' THEN 0 ELSE 1 END, creado_en ASC`
      )
      .all<typeof inquilinosFilas[number]>();
    inquilinosFilas = r.results ?? [];
  }

  const empresasBase = inquilinosFilas.length
    ? inquilinosFilas
    : [{ codigo: "principal", tipo_db: "PRINCIPAL", tipo_contribuyente: "ORDINARIO", medio_facturacion: "APP_SENIAT", estado: "ACTIVO", d1_uuid: null }];

  // Detección de bindings D1 desconectados (sin tocar ni revelar UUIDs ni nombres)
  const bindingsDesconectados: string[] = [];
  let empresasPrefijo = 0;
  let empresasDedicadas = 0;
  let empresasConUuid = 0;
  for (const e of empresasBase) {
    if (e.tipo_db === "PREFIJO") {
      empresasPrefijo++;
    } else if (e.codigo !== "principal" && e.codigo.startsWith("DB_")) {
      empresasDedicadas++;
      if (e.d1_uuid) empresasConUuid++;
      if (!envObj[e.codigo]) bindingsDesconectados.push(e.codigo);
    }
  }

  // 2) Sonda de latencia y estructura en BD principal (solo lectura)
  const t0Principal = Date.now();
  const idxComprasPrincipal = await rawDb
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_compras_modo_fecha'`)
    .first<{ name: string }>()
    .catch(() => null);
  const latenciaPrincipalMs = Date.now() - t0Principal;

  // Sonda DB_DEMO (solo lectura)
  let demoOperativa = false;
  let latenciaDemoMs: number | null = null;
  const dbDemo = envObj.DB_DEMO as D1Database | undefined;
  if (dbDemo && typeof dbDemo.prepare === "function") {
    const t0Demo = Date.now();
    try {
      await dbDemo.prepare(`SELECT 1 AS ok`).first();
      demoOperativa = true;
      latenciaDemoMs = Date.now() - t0Demo;
    } catch {
      demoOperativa = false;
      latenciaDemoMs = Date.now() - t0Demo;
    }
  }

  // 3) Diagnóstico anonimizado por lote de empresas
  const lote = empresasBase.slice(desde, desde + limite);
  const empresasDiagnostico: Array<Record<string, unknown>> = [];
  let todasMigracionesOk = true;
  let todosTriggersOk = true;
  let todosIndicesOk = true;

  for (const inq of lote) {
    const t0Emp = Date.now();
    const bindingPresente =
      inq.codigo === "principal" || inq.tipo_db === "PREFIJO" ? true : Boolean(envObj[inq.codigo]);
    if (!bindingPresente) {
      todasMigracionesOk = false;
      todosTriggersOk = false;
      todosIndicesOk = false;
      empresasDiagnostico.push({
        codigo: inq.codigo,
        tipo_db: inq.tipo_db,
        regimen: inq.tipo_contribuyente,
        medio: inq.medio_facturacion,
        estado_inquilino: inq.estado ?? "DESCONOCIDO",
        binding_conectado: false,
        sano: false,
        latencia_ms: Date.now() - t0Emp,
        problemas: [`Binding ${inq.codigo} desconectado en runtime (requiere reconexión Cloudflare).`],
      });
      continue;
    }

    const diag = await diagnosticarInquilino(rawDb, envObj, {
      codigo: inq.codigo,
      tipo_db: inq.tipo_db,
      nombre_negocio: inq.codigo, // Nunca exponer nombre real
      rif: "", // Nunca exponer RIF real
    });

    const dbEmp = obtenerDbInquilino(envObj, inq.codigo);
    const idxCompras = await dbEmp
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE '%idx_compras_modo_fecha'`)
      .first<{ name: string }>()
      .catch(() => null);
    const tieneIdxCompras = Boolean(idxCompras);
    if (!tieneIdxCompras) todosIndicesOk = false;

    if (!diag.migraciones_ok) todasMigracionesOk = false;
    if (!diag.triggers_ok) todosTriggersOk = false;

    // Conteos numéricos puros (sin contenido ni nombres)
    const [nDocsTotal, nComprasTotal, nPagosTotal, nRet, nUsers] = await Promise.all([
      medirConteo(dbEmp, `SELECT COUNT(*) AS n FROM documentos`),
      medirConteo(dbEmp, `SELECT COUNT(*) AS n FROM compras`),
      medirConteo(dbEmp, `SELECT COUNT(*) AS n FROM pagos`),
      medirConteo(dbEmp, `SELECT COUNT(*) AS n FROM retenciones_compras`),
      medirConteo(dbEmp, `SELECT COUNT(*) AS n FROM usuarios`),
    ]);

    // Errores recientes de imprenta digital (SOLO estado, proveedor_tipo y código/mensaje saneado)
    let erroresImprenta: Array<{ proveedor_tipo: string; estado: string; intentos: number; mensaje: string; fecha: string }> = [];
    try {
      const rImp = await dbEmp
        .prepare(
          `SELECT proveedor_tipo, estado, intentos, ultimo_error, actualizado_en
           FROM imprenta_envios
           WHERE estado IN ('ERROR', 'RECHAZADO', 'PENDIENTE') OR (ultimo_error IS NOT NULL AND ultimo_error != '')
           ORDER BY id DESC LIMIT 10`
        )
        .all<{ proveedor_tipo: string; estado: string; intentos: number; ultimo_error: string; actualizado_en: string }>();
      erroresImprenta = (rImp.results ?? []).map((x) => ({
        proveedor_tipo: String(x.proveedor_tipo ?? ""),
        estado: String(x.estado ?? ""),
        intentos: Number(x.intentos ?? 0),
        mensaje: sanitizarTextoAuditoria(x.ultimo_error, 140),
        fecha: String(x.actualizado_en ?? ""),
      }));
    } catch {
      erroresImprenta = [];
    }

    empresasDiagnostico.push({
      codigo: inq.codigo,
      tipo_db: inq.tipo_db,
      modo: diag.modo,
      regimen: inq.tipo_contribuyente,
      medio: inq.medio_facturacion,
      estado_inquilino: inq.estado ?? "ACTIVO",
      binding_conectado: true,
      sano: Boolean(diag.sano) && tieneIdxCompras,
      latencia_ms: Date.now() - t0Emp,
      migraciones_ok: diag.migraciones_ok,
      migraciones_faltantes: diag.migraciones_faltantes,
      triggers_ok: diag.triggers_ok,
      triggers_esperados: diag.triggers_esperados,
      triggers_faltantes: diag.triggers_faltantes,
      sqlite_ok: diag.sqlite_ok,
      fk_rotas: diag.fk_rotas,
      correlativos_ok: diag.correlativos_ok,
      descuadres_centavos: diag.descuadres_centavos,
      tiene_idx_compras_modo_fecha: tieneIdxCompras,
      conteos: {
        clientes: diag.conteo.clientes,
        documentos_real: diag.conteo.documentos_real,
        documentos_total: nDocsTotal,
        compras_real: diag.conteo.compras_real,
        compras_total: nComprasTotal,
        pagos_real: diag.conteo.pagos_real,
        pagos_total: nPagosTotal,
        retenciones_compras: nRet,
        usuarios: nUsers,
      },
      errores_imprenta_recientes: erroresImprenta,
      problemas: (diag.problemas ?? []).map((p) => ({
        codigo: p.codigo,
        severidad: p.nivel,
        mensaje: sanitizarTextoAuditoria(p.mensaje, 180),
      })),
    });
  }

  // 4) Huérfanos en directorio maestro
  const dirHuerfanos = (await medirConteo(
    rawDb,
    `SELECT COUNT(*) AS n FROM _mt_directorio WHERE inquilino_codigo NOT IN (SELECT codigo FROM _mt_inquilinos)`
  )) ?? 0;

  // 5) Mantenimiento y logs recientes (saneados — sin emails)
  const estadoMant = await leerEstadoMantenimiento(rawDb).catch(() => null);
  const logsMantRaw = await listarLogsMantenimiento(rawDb, 25).catch(() => []);
  const logsMant = logsMantRaw.map((l) => ({
    iniciado_en: l.iniciado_en,
    finalizado_en: l.finalizado_en,
    tipo: l.tipo,
    estado: l.estado,
    duracion_ms: l.duracion_ms,
    empresas_revisadas: l.empresas_revisadas,
    empresas_sanas: l.empresas_sanas,
    bindings_sanados: l.bindings_sanados,
    respaldos_ok: l.respaldos_ok,
    sesiones_purgadas: l.sesiones_purgadas,
    alertas_count: l.alertas_count,
    resumen: sanitizarTextoAuditoria(l.resumen, 200),
  }));

  // 6) Correo de plataforma (estado de circuitos y cuotas UTC — SIN direcciones ni claves)
  const cfgCorreo = leerConfigPlataforma(envObj);
  const proveedoresCorreo = cfgCorreo.proveedores_disponibles;
  const circuitosRaw = await leerCircuitos(rawDb).catch(() => ({}));
  const ahoraMs = Date.now();
  const circuitos = Object.entries(circuitosRaw).map(([prov, est]) => ({
    proveedor: prov,
    abierto: Boolean(est && est.abierto_hasta > ahoraMs),
    abierto_hasta_iso: est && est.abierto_hasta > 0 ? new Date(est.abierto_hasta).toISOString() : null,
    fallos_consecutivos: Number(est?.fallos_consecutivos ?? 0),
    ultimo_estado_http: Number(est?.ultimo_estado_http ?? 0),
    ultimo_error: sanitizarTextoAuditoria(est?.ultimo_error ?? "", 120),
  }));
  const circuitosAbiertos = circuitos.filter((x) => x.abierto);
  const usoHoy = await leerUsoHoy(rawDb, "principal").catch(() => null);

  // 7) Eventos de auditoría técnica recientes en BD principal (SIN IP, SIN usuario_id, SIN detalle PII)
  let eventosAlerta: Array<{ accion: string; cantidad: number; ultimo: string }> = [];
  try {
    const rAud = await rawDb
      .prepare(
        `SELECT accion, COUNT(*) AS n, MAX(creado_en) AS ultimo
         FROM (SELECT accion, creado_en FROM auditoria ORDER BY id DESC LIMIT 200)
         WHERE accion LIKE '%ERROR%' OR accion LIKE '%FAIL%' OR accion LIKE '%ALERTA%'
            OR accion LIKE '%REPARAR%' OR accion LIKE '%RESTAURAR%' OR accion LIKE '%ANOMAL%'
            OR accion LIKE '%BLOCK%' OR accion LIKE '%DENEG%'
         GROUP BY accion
         ORDER BY n DESC LIMIT 15`
      )
      .all<{ accion: string; n: number; ultimo: string }>();
    eventosAlerta = (rAud.results ?? []).map((x) => ({
      accion: String(x.accion ?? ""),
      cantidad: Number(x.n ?? 0),
      ultimo: String(x.ultimo ?? ""),
    }));
  } catch {
    eventosAlerta = [];
  }

  // 8) Bandera booleana de entorno e integraciones cifradas (NUNCA valores secretos ni account_id)
  const r2Presente = Boolean(obtenerBucketR2(envObj));
  const envCfTok = Boolean(String(envObj.CF_API_TOKEN ?? "").trim());
  const cfgCf = await leerConfigCloudflare(rawDb, envObj).catch(() => null);
  const tieneCfTok = Boolean(cfgCf?.api_token) || envCfTok;
  const cfConfigurada = Boolean(cfgCf?.configurado);
  const filaTokBd = await rawDb
    .prepare(`SELECT 1 AS ok FROM integraciones WHERE clave = 'cf_api_token' AND TRIM(COALESCE(valor, '')) != ''`)
    .first<{ ok: number }>()
    .catch(() => null);
  const cfOrigen = filaTokBd && cfgCf?.api_token ? "panel_bd_cifrado" : envCfTok ? "env_secret" : "ninguno";

  const entorno = {
    modo_plan_free: esModoPlanFree(envObj),
    tiene_db_principal: Boolean(envObj.DB),
    tiene_db_demo: Boolean(dbDemo),
    tiene_r2_respaldos: r2Presente,
    tiene_master_key: Boolean(String(envObj.MASTER_KEY ?? "").trim()),
    tiene_turnstile: Boolean(String(envObj.TURNSTILE_SITE_KEY ?? "").trim() && String(envObj.TURNSTILE_SECRET_KEY ?? "").trim()),
    tiene_cf_api_token: tieneCfTok,
    cf_api_configurada: cfConfigurada,
    cf_api_origen: cfOrigen,
    proveedores_correo_configurados: proveedoresCorreo,
  };

  // 9) Smoke Test NO destructivo de solo lectura
  const checks: ResultadoCheckLectura[] = [
    {
      id: "todos_bindings_conectados",
      ok: bindingsDesconectados.length === 0,
      detalle: bindingsDesconectados.length === 0
        ? "Todos los bindings DB_n registrados están conectados."
        : `Desconectados: ${bindingsDesconectados.join(", ")}`,
    },
    {
      id: "migraciones_al_dia",
      ok: todasMigracionesOk,
      detalle: todasMigracionesOk
        ? `Todas las empresas del lote están al día (${totalMigracionesEsperadas} migraciones, hasta ${ultimaMigracionEsperada}).`
        : "Una o más empresas tienen migraciones pendientes.",
    },
    {
      id: "triggers_inmutabilidad",
      ok: todosTriggersOk,
      detalle: todosTriggersOk
        ? "Candados SQLite de inmutabilidad fiscal presentes en el lote."
        : "Faltan triggers de inmutabilidad en alguna empresa.",
    },
    {
      id: "indice_compras_0033",
      ok: Boolean(idxComprasPrincipal) && todosIndicesOk,
      detalle: Boolean(idxComprasPrincipal) && todosIndicesOk
        ? "Índice idx_compras_modo_fecha (migración 0033) activo en todas las empresas del lote."
        : "Falta idx_compras_modo_fecha en principal o alguna empresa del lote.",
    },
    {
      id: "directorio_sin_huerfanos",
      ok: dirHuerfanos === 0,
      detalle: dirHuerfanos === 0 ? "Sin registros huérfanos en _mt_directorio." : `${dirHuerfanos} registro(s) huérfano(s).`,
    },
    {
      id: "latencia_d1_principal",
      ok: latenciaPrincipalMs < 350,
      detalle: `Consulta D1 principal: ${latenciaPrincipalMs} ms.`,
    },
    {
      id: "circuitos_correo",
      ok: circuitosAbiertos.length === 0,
      detalle: circuitosAbiertos.length === 0
        ? "Sin proveedores de correo en cortocircuito."
        : `En pausa por fallos: ${circuitosAbiertos.map((x) => x.proveedor).join(", ")}`,
    },
    {
      id: "db_demo_operativa",
      ok: !dbDemo || demoOperativa,
      detalle: !dbDemo ? "DB_DEMO no configurada en este entorno." : demoOperativa ? `DB_DEMO operativa (${latenciaDemoMs} ms).` : "DB_DEMO no respondió.",
    },
  ];

  // 10) Lista priorizada de hallazgos accionables
  const hallazgos: string[] = [];
  for (const ch of checks) {
    if (!ch.ok) hallazgos.push(`[${ch.id}] ${ch.detalle}`);
  }
  for (const emp of empresasDiagnostico) {
    const erroresImp = (emp.errores_imprenta_recientes as Array<unknown>) ?? [];
    if (erroresImp.length > 0) {
      hallazgos.push(`[imprenta:${String(emp.codigo)}] ${erroresImp.length} envío(s) reciente(s) con error o pendiente.`);
    }
  }
  if (!r2Presente) {
    hallazgos.push("[r2_respaldos] Bucket R2 de respaldos automáticos no está vinculado.");
  }

  const todoOk = checks.every((c) => c.ok);
  return {
    meta: {
      formato: FORMATO_INFORME_AUDITORIA,
      generado_en: new Date().toISOString(),
      fecha_caracas: fechaCaracas(),
      hora_caracas: horaCaracas(),
      version_plataforma: VERSION_PLATAFORMA,
      total_migraciones_codigo: totalMigracionesEsperadas,
      ultima_migracion_codigo: ultimaMigracionEsperada,
      latencia_total_ms: Date.now() - inicioTotal,
      politica_privacidad: "Informe estrictamente anónimo: NO contiene nombres, RIFs, correos, teléfonos, IPs, facturas, contraseñas ni API keys.",
    },
    resumen_global: {
      estado: todoOk && hallazgos.length === 0 ? "SALUDABLE" : todoOk ? "OBSERVACIONES_MENORES" : "REQUIERE_ATENCION",
      todo_ok: todoOk,
      hallazgos,
      total_empresas: empresasBase.length,
      auditadas_en_lote: lote.length,
      desde,
      limite,
      hay_mas: desde + lote.length < empresasBase.length,
    },
    entorno,
    bindings_d1: {
      total_empresas_registradas: empresasBase.length,
      empresas_prefijo: empresasPrefijo,
      empresas_dedicadas_binding: empresasDedicadas,
      empresas_con_uuid_d1: empresasConUuid,
      bindings_desconectados: bindingsDesconectados,
      directorio_huerfanos: dirHuerfanos,
      demo_operativa: demoOperativa,
      latencia_demo_ms: latenciaDemoMs,
    },
    smoke_test_solo_lectura: checks,
    empresas: empresasDiagnostico,
    mantenimiento: {
      estado: estadoMant
        ? {
            mantenimiento_despliegue_activo: Boolean(estadoMant.activo),
            etapa: estadoMant.etapa,
            ultimo_build_estado: sanitizarTextoAuditoria(estadoMant.ultimo_build_estado, 40),
            correo_resumen_modo: estadoMant.correo_resumen_modo,
          }
        : null,
      logs_recientes: logsMant,
    },
    correo_plataforma: {
      proveedores_configurados: proveedoresCorreo,
      circuitos,
      enviados_hoy_por_proveedor_utc: usoHoy?.porProveedor ?? {},
    },
    auditoria_alertas_resumen: eventosAlerta,
  };
}
