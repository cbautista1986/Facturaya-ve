// Sub-rutas de infraestructura Súper Admin (Cloudflare API, plan switch, salud BD, auditoría, respaldos R2 y mantenimiento).
// Extraídas de src/rutas/inquilinos.ts en v7.1.0 sin cambios de comportamiento.
// Módulo INQUILINOS (Multi-Tenant · Exclusivo del Súper Administrador): /api/inquilinos
// Permite dar de alta nuevos clientes/negocios con ranuras estándar D1 dedicadas (DB_1, DB_2... hasta DB_9 en plan gratis y más en Pro),
// controlar y crear bases de datos D1 directamente en Cloudflare vía API sin entrar a dash.cloudflare.com,
// descargar el respaldo individual de un cliente para entregárselo al finalizar su contrato,
// y dar de baja definitiva a un ex-cliente liberando su base D1 y su ranura DB_X para el próximo cliente.
import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { aRifSeniat, aTasaE8 } from "../../public/dinero.js";
import {
  MESES_PROMO_DEFECTO,
  PRECIO_PROMO_DEFECTO_CENT,
  PRECIO_REGULAR_DEFECTO_CENT,
  calcularCobroSuscripcion,
  emitirYEnviarCobroSaas,
  registrarPagoCobroSaas,
  sincronizarClienteEnPrincipal,
  type FilaCobroSaas,
} from "../suscripciones";
import { desglosarMontoConIvaIncluido } from "../reglas-fiscales";
import { normalizarTipoContribuyente } from "../regimen";
import { cifrarSecreto, exigirLlaveMaestra } from "../cifrado";
import { normalizarHostCg, PROVEEDOR_CG, PROVEEDOR_GENERICO, PROVEEDOR_TFHKA, validarUrlImprentaSegura, type TipoProveedorImprenta } from "../imprenta-cg";
import { limpiarSucursalCg } from "../imprenta-cg-payloads";
import { normalizarHostTfhka } from "../imprenta-tfhka";
import { validarCoherenciaAmbienteUrlImprenta } from "./sistema";
import {
  consultarDesplieguesYBuilds,
  consultarEstadoCloudflare,
  consultarLogBuildCloudflare,
  crearBaseD1EnCloudflare,
  crearDbCloudflareHttp,
  descubrirAccountIdCloudflare,
  eliminarBaseD1EnCloudflare,
  guardarConfigCloudflare,
  leerConfigCloudflare,
  listarSnapshotsBindingsCloudflare,
  obtenerUuidBdPrincipal,
  relanzarBuildCloudflare,
  revertirBindingsD1Cloudflare,
  rollbackWorkerCloudflare,
  sincronizarBindingsD1Cloudflare,
  verificarEstadoPlanCloudflare,
} from "../cloudflare-api";
import {
  activarModoMantenimientoDespliegue,
  actualizarEtapaDespliegue,
  configurarCorreoResumenMantenimiento,
  desactivarModoMantenimientoDespliegue,
  ejecutarMantenimientoNocturno,
  esHorarioDiurnoCaracas,
  guardarLogMantenimiento,
  horaCaracas,
  leerEstadoMantenimiento,
  listarLogsMantenimiento,
  obtenerChecklistMantenimientoHoy,
  verificarYAlertarDesajustePlanCf,
} from "../mantenimiento";
import { EMAIL, RIF, ahora, auditarPlataforma, falla, fechaCaracas, leerJson, modoActual, requiereSesion, texto, validarAceptacionTerminos, type Env } from "../comun";
import { enviarCorreo } from "../correo";
import {
  asegurarTablasMultiTenant,
  ejecutarSwitchPlanCloudflare,
  eliminarInquilinoDefinitivo,
  esCorreoSuperAdmin,
  fijarVistaSuperAdmin,
  generarListaRanurasD1,
  generarWranglerTomlBindings,
  hidratarBindingsCloudflare,
  invalidarCacheInquilinos,
  liberarUnicidadImprenta,
  listarEmpresasImprentaAfectadas,
  migrarInquilinoPrefijoADedicada,
  obtenerDbInquilino,
  obtenerDiagnosticoPlanCloudflare,
  obtenerSuperAdminPrincipal,
  registrarCacheOverridePlan,
  registrarCorreoDirectorio,
  siguienteRanuraD1Libre,
  tieneBindingDedicado,
  verificarYReservarUnicidadImprenta,
  type InquilinoInfo,
} from "../inquilinos";
import { migrar } from "../migraciones";
import { NOMBRE_ROL, esSuperAdmin } from "../permisos";
import { reglasRegimen, validarTipoContribuyenteEstricto } from "../regimen";
import { claveR2Valida, ejecutarRespaldoR2, listarRespaldosR2, obtenerBucketR2 } from "../respaldos-r2";
import { diagnosticarTodoElSistema, generarRespaldoMaestro, generarRespaldoNegocio, obtenerFirmaCoberturaReal, repararInquilino } from "../salud-bd";
import { restaurarEmpresaDesdeRespaldo, restaurarPuntoRestauracionMaestro } from "../restaurar-maestro";
import { generarExportacionPortableZip } from "../zip-export";
import { generarInformeAuditoriaSistema } from "../auditoria-sistema";
import { leerTasaPendienteBcv } from "../tasa-bcv";
import { claveFalsaPara, claveTemporal, codigoRecuperacion, hashClave, normalizarCodigo, sha256, verificarClave } from "../seguridad";


export interface InquilinosInfraDeps {
  verificarClaveSuperAdmin: (rawDb: D1Database, clave: string, envObj: Record<string, unknown>) => Promise<boolean>;
}

export function registrarRutasInquilinosInfra(inquilinos: Hono<Env>, deps: InquilinosInfraDeps) {
  const { verificarClaveSuperAdmin } = deps;


inquilinos.post("/plan-cloudflare/verificar", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  await asegurarTablasMultiTenant(rawDb, envObj);
  const verificacion = await verificarEstadoPlanCloudflare(rawDb, envObj);
  await verificarYAlertarDesajustePlanCf(rawDb, envObj, { forzar: true, preVerificacion: verificacion }).catch(() => null);
  const diagnostico_plan = await obtenerDiagnosticoPlanCloudflare(rawDb, envObj);
  return c.json({
    ok: true,
    diagnostico_plan,
    verificacion,
  });
});

inquilinos.post("/plan-cloudflare/switch", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  await asegurarTablasMultiTenant(rawDb, envObj);

  const b = await leerJson(c);
  const destinoRaw = texto(b.destino, 20).toUpperCase();
  if (destinoRaw !== "PAID" && destinoRaw !== "FREE") {
    return falla(c, 400, "Destino de plan no válido (usa PAID o FREE).");
  }
  const confirmo = b.confirmo === true || b.confirmo === "true" || b.confirmo === 1 || b.confirmo === "1";
  if (!confirmo) {
    return falla(c, 400, "Marca la casilla de confirmación antes de cambiar el plan de la plataforma.");
  }
  const clave = String(b.clave ?? "");
  if (!clave || !(await verificarClaveSuperAdmin(rawDb, clave, envObj))) {
    return falla(c, 401, "Tu contraseña de Súper Administrador no es correcta.");
  }

  const forzar = b.forzar === true || b.forzar === "true" || b.forzar === 1 || b.forzar === "1";

  const res = await ejecutarSwitchPlanCloudflare(rawDb, envObj, {
    destino: destinoRaw,
    forzar,
  });
  if (!res.ok) {
    const code = res.status === 409 ? 409 : res.status === 500 ? 500 : 400;
    return c.json(
      {
        ok: false,
        error: res.error,
        ...(res.codigo ? { codigo: res.codigo } : {}),
        ...(res.puede_forzar ? { puede_forzar: true } : {}),
        revertido: Boolean(res.revertido),
        ...(res.verificacion ? { verificacion: res.verificacion } : {}),
      },
      code
    );
  }

  await auditarPlataforma(
    c,
    res.forzado ? "PLATAFORMA_PLAN_SWITCH_FORZADO" : "PLATAFORMA_PLAN_SWITCH",
    `${res.previo || "ENV"} -> ${res.destino} · LimiteD1=${res.limite_d1} · PBKDF2=${res.pbkdf2_iteraciones} · CF=${res.verificacion.suscripcion_cf}${res.forzado ? " · FORZADO_FREE_DETECTADO" : ""}`
  );
  return c.json(res);
});

// ---- CENTRO DE CONTROL CLOUDFLARE (API D1, Cuota 10 Gratis, Turnstile y Worker) ----

inquilinos.get("/cloudflare/estado", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  await asegurarTablasMultiTenant(rawDb);
  const estado = await consultarEstadoCloudflare(rawDb, envObj);
  return c.json(estado);
});

inquilinos.post("/cloudflare/config", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  const b = await leerJson(c);
  const clave = String(b.clave ?? "");
  if (!(await verificarClaveSuperAdmin(rawDb, clave, envObj))) {
    return falla(c, 401, "Tu contraseña de Súper Administrador no es correcta.");
  }

  let accountId = texto(b.account_id, 80);
  const apiToken = texto(b.api_token, 250);
  const workerName = texto(b.worker_name, 80) || "facturaya";
  const planD1 = b.plan_d1 === "PRO_5USD" ? "PRO_5USD" : b.plan_d1 === "GRATIS" ? "GRATIS" : undefined;

  if (planD1 === "GRATIS") {
    const diagActual = await obtenerDiagnosticoPlanCloudflare(rawDb, envObj);
    if (diagActual.d1_dedicadas_usadas > 10) {
      return falla(
        c,
        409,
        `No puedes cambiar a Plan Gratis porque tienes ${diagActual.d1_dedicadas_usadas} bases D1 dedicadas (límite gratis: 10).`
      );
    }
  }

  // Si se pega el API Token y se deja Account ID en blanco, lo auto-descubrimos consultando la API de Cloudflare
  const tokenEfectivo = apiToken || (await leerConfigCloudflare(rawDb, envObj)).api_token;
  if (!accountId && tokenEfectivo) {
    const desc = await descubrirAccountIdCloudflare(tokenEfectivo);
    if (!desc.ok) {
      return falla(c, 400, desc.error || "No pudimos detectar tu Account ID con ese API Token.");
    }
    accountId = desc.account_id;
  }

  await guardarConfigCloudflare(rawDb, envObj, {
    account_id: accountId,
    api_token: apiToken || undefined,
    worker_name: workerName,
    plan_d1: planD1,
  });
  if (planD1 === "PRO_5USD" || planD1 === "GRATIS") {
    const ov = planD1 === "PRO_5USD" ? "PAID" : "FREE";
    const tsIso = new Date().toISOString();
    await rawDb.batch([
      rawDb
        .prepare(
          `INSERT INTO integraciones (clave, valor, actualizado_en) VALUES ('cf_plan_override', ?, ?)
           ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`
        )
        .bind(ov, tsIso),
      rawDb
        .prepare(
          `INSERT INTO integraciones (clave, valor, actualizado_en) VALUES ('cf_plan_cambio_en', ?, ?)
           ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`
        )
        .bind(tsIso, tsIso),
    ]);
    invalidarCacheInquilinos(rawDb);
    registrarCacheOverridePlan(rawDb, ov);
  } else {
    invalidarCacheInquilinos(rawDb);
  }

  await auditarPlataforma(c, "CLOUDFLARE_API_CONFIG", `Account: ${accountId.slice(0, 8)}… · Worker: ${workerName} · Plan: ${planD1 || "AUTO"}`);
  const estado = await consultarEstadoCloudflare(rawDb, envObj);
  return c.json(estado);
});

inquilinos.get("/cloudflare/wrangler-toml", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const res = await generarWranglerTomlBindings(rawDb, c.env as unknown as Record<string, unknown>);
  return c.json(res);
});

inquilinos.post("/cloudflare/crear-bd", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  const b = await leerJson(c);
  const ranura = texto(b.ranura, 20).toUpperCase();
  const nombre = texto(b.nombre, 64).toLowerCase() || (ranura ? `facturaya_${ranura.toLowerCase()}` : "");
  if (!nombre) return falla(c, 400, "Indica el nombre de la base de datos D1 (ej. facturaya_db_N).");

  const res = await crearBaseD1EnCloudflare(rawDb, envObj, nombre);
  if (!res.ok) return falla(c, 400, res.error || "No se pudo crear la base D1 en Cloudflare.");

  // Si esa ranura ya pertenece a un inquilino registrado, vincularle su d1_uuid automáticamente
  if (ranura && res.uuid) {
    await rawDb
      .prepare(`UPDATE _mt_inquilinos SET d1_uuid = ?, d1_nombre = ?, tipo_db = 'BINDING' WHERE upper(codigo) = ?`)
      .bind(res.uuid, res.name || nombre, ranura)
      .run()
      .catch(() => {});
  }
  invalidarCacheInquilinos(rawDb);

  await auditarPlataforma(c, "CLOUDFLARE_D1_CREAR", `${res.name} (${res.uuid})`);
  const estado = await consultarEstadoCloudflare(rawDb, envObj);
  return c.json({ ok: true, creada: res, estado });
});

inquilinos.post("/cloudflare/eliminar-bd", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  const b = await leerJson(c);
  const clave = String(b.clave ?? "");
  const uuid = texto(b.uuid, 80);
  if (!(await verificarClaveSuperAdmin(rawDb, clave, envObj))) {
    return falla(c, 401, "Tu contraseña de Súper Administrador no es correcta.");
  }
  if (!uuid) return falla(c, 400, "Indica el UUID de la base de datos D1 a eliminar.");

  // Proteger la base de datos principal y las bases actualmente asignadas a clientes activos
  const asignada = await rawDb
    .prepare(`SELECT codigo, nombre_negocio FROM _mt_inquilinos WHERE d1_uuid = ?`)
    .bind(uuid)
    .first<{ codigo: string; nombre_negocio: string }>();
  if (asignada) {
    return falla(
      c,
      409,
      `Esa base D1 está asignada a «${asignada.nombre_negocio}» (${asignada.codigo}). Usa el botón «Dar de Baja y Liberar Ranura» en su tarjeta de cliente.`
    );
  }

  const res = await eliminarBaseD1EnCloudflare(rawDb, envObj, uuid);
  if (!res.ok) return falla(c, 400, res.error || "No se pudo eliminar la base D1 en Cloudflare.");
  invalidarCacheInquilinos(rawDb);

  await auditarPlataforma(c, "CLOUDFLARE_D1_ELIMINAR", uuid);
  const estado = await consultarEstadoCloudflare(rawDb, envObj);
  return c.json({ ok: true, estado });
});

inquilinos.post("/cloudflare/sincronizar-bindings", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  await asegurarTablasMultiTenant(rawDb);
  const t0 = Date.now();
  const iniciadoEn = new Date().toISOString();
  const res = await sincronizarBindingsD1Cloudflare(rawDb, envObj);
  await guardarLogMantenimiento(rawDb, {
    tipo: "BINDINGS_SYNC",
    estado: res.ok ? "OK" : "ADVERTENCIA",
    iniciado_en: iniciadoEn,
    finalizado_en: new Date().toISOString(),
    duracion_ms: Date.now() - t0,
    empresas_revisadas: res.enlazados.length + res.ya_nativos.length,
    empresas_sanas: res.enlazados.length + res.ya_nativos.length,
    bindings_sanados: res.cambios,
    respaldos_ok: 0,
    sesiones_purgadas: 0,
    alertas_count: res.ok ? 0 : 1,
    resumen: res.ok ? (res.mensaje || "Bindings D1 sincronizados.") : (res.error || "No se pudo sincronizar bindings D1."),
    detalle_json: JSON.stringify(res),
  });
  await auditarPlataforma(c, "CLOUDFLARE_BINDINGS_SYNC", `${res.cambios} enlazado(s): ${res.enlazados.join(", ") || "sin cambios"}`);
  const estado = await consultarEstadoCloudflare(rawDb, envObj);
  if (!res.ok) return c.json({ ok: false, error: res.error, permiso_faltante: res.permiso_faltante, resultado: res, estado }, 400);
  return c.json({ ok: true, resultado: res, estado });
});

inquilinos.get("/cloudflare/bindings-snapshots", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  await asegurarTablasMultiTenant(rawDb);
  const lista = await listarSnapshotsBindingsCloudflare(rawDb);
  return c.json({
    ok: true,
    snapshots: lista.map((s) => ({
      id: s.id,
      creado_en: s.creado_en,
      worker_name: s.worker_name,
      motivo: s.motivo,
      cambios_previstos: s.cambios_previstos,
      total_bindings: s.bindings.length,
      d1_bindings: s.bindings
        .filter((b) => String(b.type || "") === "d1")
        .map((b) => String(b.name || "")),
    })),
  });
});

inquilinos.post("/cloudflare/bindings-revertir", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  await asegurarTablasMultiTenant(rawDb);
  const b = await leerJson(c);
  const clave = String(b.clave ?? "");
  if (!clave || !(await verificarClaveSuperAdmin(rawDb, clave, envObj))) {
    return falla(c, 401, "Tu contraseña de Súper Administrador no es correcta.");
  }
  const snapshotId = texto(b.snapshot_id, 80) || undefined;
  const t0 = Date.now();
  const iniciadoEn = new Date().toISOString();
  const res = await revertirBindingsD1Cloudflare(rawDb, envObj, snapshotId);
  await guardarLogMantenimiento(rawDb, {
    tipo: "BINDINGS_SYNC",
    estado: res.ok ? "OK" : "ADVERTENCIA",
    iniciado_en: iniciadoEn,
    finalizado_en: new Date().toISOString(),
    duracion_ms: Date.now() - t0,
    empresas_revisadas: res.d1_bindings.length,
    empresas_sanas: res.d1_bindings.length,
    bindings_sanados: res.ok ? res.restaurados : 0,
    respaldos_ok: 0,
    sesiones_purgadas: 0,
    alertas_count: res.ok ? 0 : 1,
    resumen: res.ok ? (res.mensaje || "Bindings D1 revertidos.") : (res.error || "No se pudo revertir los bindings D1."),
    detalle_json: JSON.stringify(res),
  });
  await auditarPlataforma(
    c,
    "CLOUDFLARE_BINDINGS_REVERTIR",
    `${res.snapshot_id || "ultimo"} -> ${res.ok ? `OK (${res.d1_bindings.join(", ")})` : `ERROR: ${res.error}`}`
  );
  const estado = await consultarEstadoCloudflare(rawDb, envObj);
  if (!res.ok) return c.json({ ok: false, error: res.error, permiso_faltante: res.permiso_faltante, resultado: res, estado }, 400);
  return c.json({ ok: true, resultado: res, estado });
});

inquilinos.get("/cloudflare/builds", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  await asegurarTablasMultiTenant(rawDb);
  const [res, mant, logs] = await Promise.all([
    consultarDesplieguesYBuilds(rawDb, envObj),
    leerEstadoMantenimiento(rawDb, { omitirCache: true }),
    listarLogsMantenimiento(rawDb, 15),
  ]);
  // Si el Modo Mantenimiento de despliegue está activo, sincronizar automáticamente la etapa con el estado real del último build de main
  let mantFinal = mant;
  if (mant.activo && res.configurado && res.builds?.length) {
    const ultimoMain = res.builds.find((b) => (b.branch || "main") === "main") || res.builds[0];
    if (ultimoMain) {
      const estRaw = `${ultimoMain.status} ${ultimoMain.build_outcome}`.toLowerCase();
      const creadoMs = Date.parse(ultimoMain.created_on || "");
      const activadoMs = Date.parse(mant.activado_en || "");
      const esPosterior = Number.isFinite(creadoMs) && Number.isFinite(activadoMs) && creadoMs >= activadoMs - 60_000;
      if (esPosterior) {
        if (/queued|running|initializing|active|pending/.test(estRaw) && !/success|succeed|fail|error/.test(estRaw)) {
          mantFinal = await actualizarEtapaDespliegue(rawDb, "DESPLEGANDO", {
            ultimo_build_uuid: ultimoMain.build_uuid,
            ultimo_build_estado: "COMPILANDO",
          });
        } else if (/success|succeed/.test(estRaw) && !/fail|error/.test(estRaw)) {
          mantFinal = await actualizarEtapaDespliegue(rawDb, "VERIFICADO_OK", {
            ultimo_build_uuid: ultimoMain.build_uuid,
            ultimo_build_estado: "OK",
          });
        }
      }
    }
  }
  return c.json({ ...res, mantenimiento: mantFinal, logs_despliegue: logs.filter((l) => l.tipo === "DESPLIEGUE_INICIO" || l.tipo === "DESPLIEGUE_FIN").slice(0, 10) });
});

inquilinos.get("/cloudflare/builds/:buildUuid/logs", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  const buildUuid = texto(c.req.param("buildUuid"), 80);
  const res = await consultarLogBuildCloudflare(rawDb, envObj, buildUuid);
  if (!res.ok) return falla(c, 400, res.error);
  return c.json(res);
});

inquilinos.post("/cloudflare/builds/reintentar", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  const b = await leerJson(c);
  const clave = String(b.clave ?? "");
  if (!(await verificarClaveSuperAdmin(rawDb, clave, envObj))) {
    return falla(c, 401, "Tu contraseña de Súper Administrador no es correcta.");
  }
  const triggerUuid = texto(b.trigger_uuid, 80);
  const branch = texto(b.branch, 80);
  const purgarCache = Boolean(b.purgar_cache);
  const res = await relanzarBuildCloudflare(rawDb, envObj, {
    trigger_uuid: triggerUuid || undefined,
    branch: branch || undefined,
    purgar_cache: purgarCache,
  });
  if (!res.ok) return falla(c, 400, res.error);
  const mant = await leerEstadoMantenimiento(rawDb, { omitirCache: true });
  if (mant.activo) {
    await actualizarEtapaDespliegue(rawDb, "DESPLEGANDO", { ultimo_build_uuid: res.build_uuid, ultimo_build_estado: "COMPILANDO" });
  }
  await auditarPlataforma(c, "CLOUDFLARE_BUILD_REINTENTAR", `Build: ${res.build_uuid} · Rama: ${res.branch} · Cache: ${purgarCache ? "purgado" : "normal"}`);
  const [estado, mantDespues, logsDesp] = await Promise.all([
    consultarDesplieguesYBuilds(rawDb, envObj),
    leerEstadoMantenimiento(rawDb, { omitirCache: true }),
    listarLogsMantenimiento(rawDb, 15),
  ]);
  const logsFiltrados = logsDesp.filter((l) => l.tipo === "DESPLIEGUE_INICIO" || l.tipo === "DESPLIEGUE_FIN").slice(0, 10);
  return c.json({ ok: true, lanzado: res, estado: { ...estado, mantenimiento: mantDespues, logs_despliegue: logsFiltrados } });
});

inquilinos.post("/cloudflare/rollback", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  const b = await leerJson(c);
  const clave = String(b.clave ?? "");
  if (!(await verificarClaveSuperAdmin(rawDb, clave, envObj))) {
    return falla(c, 401, "Tu contraseña de Súper Administrador no es correcta.");
  }
  const versionId = texto(b.version_id, 80);
  const motivo = texto(b.motivo, 120) || "Rollback manual desde Centro de Control FacturaYa";
  if (!versionId) return falla(c, 400, "Selecciona la versión a la que deseas restaurar el tráfico.");

  const res = await rollbackWorkerCloudflare(rawDb, envObj, versionId, motivo);
  if (!res.ok) return falla(c, 400, res.error);
  await auditarPlataforma(c, "CLOUDFLARE_ROLLBACK", `Version: ${res.version_id} · ${motivo}`);
  const [estado, mantDespues, logsDesp] = await Promise.all([
    consultarDesplieguesYBuilds(rawDb, envObj),
    leerEstadoMantenimiento(rawDb, { omitirCache: true }),
    listarLogsMantenimiento(rawDb, 15),
  ]);
  const logsFiltrados = logsDesp.filter((l) => l.tipo === "DESPLIEGUE_INICIO" || l.tipo === "DESPLIEGUE_FIN").slice(0, 10);
  return c.json({ ok: true, rollback: res, estado: { ...estado, mantenimiento: mantDespues, logs_despliegue: logsFiltrados } });
});

// Diagnóstico integral de salud de base de datos en las empresas (soporta ?desde=0&limite=8 o ?codigo=DB_X para 100+ BD)
inquilinos.get("/salud", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  await hidratarBindingsCloudflare(rawDb, envObj);
  const desdeQ = c.req.query("desde");
  const limiteQ = c.req.query("limite");
  const codigoQ = texto(c.req.query("codigo"), 20) || undefined;
  const opts =
    codigoQ || desdeQ !== undefined || limiteQ !== undefined
      ? {
          codigo: codigoQ,
          desde: desdeQ !== undefined ? Number(desdeQ) : undefined,
          limite: limiteQ !== undefined ? Number(limiteQ) : undefined,
        }
      : undefined;
  const reporte = await diagnosticarTodoElSistema(rawDb, envObj, opts);
  return c.json({ ok: true, ...reporte });
});

// Informe técnico de auditoría ANÓNIMO (solo lectura · sin RIF, nombres, correos, facturas ni secretos)
inquilinos.get("/informe-auditoria", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  await hidratarBindingsCloudflare(rawDb, envObj);
  const desdeQ = c.req.query("desde");
  const limiteQ = c.req.query("limite");
  const informe = await generarInformeAuditoriaSistema(rawDb, envObj, {
    desde: desdeQ !== undefined ? Number(desdeQ) : undefined,
    limite: limiteQ !== undefined ? Number(limiteQ) : undefined,
  });
  await auditarPlataforma(
    c,
    "INFORME_AUDITORIA",
    `estado=${informe.resumen_global.estado} lote=${informe.resumen_global.auditadas_en_lote}/${informe.resumen_global.total_empresas}`
  );
  const quiereDescarga = c.req.query("descargar") === "1";
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  };
  if (quiereDescarga) {
    headers["Content-Disposition"] = `attachment; filename="informe-auditoria-facturaya-${fechaCaracas()}.json"`;
  }
  return new Response(JSON.stringify(informe, null, 2), { status: 200, headers });
});

// Reparación quirúrgica NO destructiva: re-aplica migraciones/triggers faltantes y sincroniza contadores atrasados
inquilinos.post("/reparar", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  const yo = c.get("usuario");
  const b = await leerJson(c);
  const codigo = texto(b.codigo, 20);
  await asegurarTablasMultiTenant(rawDb);
  await hidratarBindingsCloudflare(rawDb, envObj);

  const codigos: string[] = [];
  if (codigo && codigo !== "*") {
    codigos.push(codigo);
  } else {
    const { results } = await rawDb
      .prepare(`SELECT codigo FROM _mt_inquilinos ORDER BY CASE WHEN codigo = 'principal' THEN 0 ELSE 1 END, creado_en ASC`)
      .all<{ codigo: string }>();
    codigos.push(...(results.length ? results.map((r) => r.codigo) : ["principal"]));
  }

  const resultados = [];
  for (const cod of codigos) {
    resultados.push(await repararInquilino(rawDb, envObj, cod, yo.id, c));
  }
  const reporte = await diagnosticarTodoElSistema(rawDb, envObj, codigo && codigo !== "*" ? { codigo } : undefined);
  return c.json({ ok: true, resultados, reporte });
});

// Respaldo Maestro Multi-Tenant (principal + empresas afiliadas; soporta ?desde=0&limite=25 para 100+ BD)
inquilinos.get("/respaldo-maestro", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  await hidratarBindingsCloudflare(rawDb, envObj);
  const desdeQ = c.req.query("desde");
  const limiteQ = c.req.query("limite");
  const codigoQ = texto(c.req.query("codigo"), 20) || undefined;
  const anioParam = Number(c.req.query("anio") || 0);
  const anioQ = Number.isInteger(anioParam) && anioParam >= 2000 && anioParam <= 2100 ? anioParam : undefined;
  const opts =
    codigoQ || desdeQ !== undefined || limiteQ !== undefined || anioQ !== undefined
      ? {
          codigo: codigoQ,
          desde: desdeQ !== undefined ? Number(desdeQ) : undefined,
          limite: limiteQ !== undefined ? Number(limiteQ) : undefined,
          anio: anioQ,
        }
      : undefined;
  const maestro = await generarRespaldoMaestro(rawDb, envObj, opts);
  const sufijoLote = maestro.empresas_en_archivo < maestro.total_empresas
    ? `-lote-${maestro.desde + 1}-a-${maestro.desde + maestro.empresas_en_archivo}`
    : "";
  const sufijoAnio = anioQ ? `-${anioQ}` : "";
  await auditarPlataforma(c, "RESPALDO_MAESTRO", `${maestro.empresas_en_archivo}/${maestro.total_empresas} empresa(s)${anioQ ? ` (${anioQ})` : ""}`);
  return new Response(JSON.stringify(maestro), {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="respaldo-maestro-facturaya${sufijoAnio}-${fechaCaracas()}${sufijoLote}.json"`,
    },
  });
});

// Restaurar Punto de Restauración Maestro de toda la plataforma (tipo «Restaurar Sistema» de Windows)
inquilinos.post("/restaurar-maestro", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const yo = c.get("usuario");
  const envObj = c.env as unknown as Record<string, unknown>;
  await asegurarTablasMultiTenant(rawDb);
  await hidratarBindingsCloudflare(rawDb, envObj);

  const b = await leerJson(c, 45 * 1024 * 1024);
  if (b.__demasiadoGrande) return falla(c, 413, "El archivo maestro supera el límite máximo permitido por carga (45 MB).");

  const uSuper = await rawDb.prepare(`SELECT password_hash FROM usuarios WHERE id = ?`).bind(yo.id).first<{ password_hash: string }>();
  if (!uSuper || !(await verificarClave(String(b.clave ?? ""), uSuper.password_hash, envObj))) {
    return falla(c, 403, "Contraseña de Súper Administrador incorrecta.");
  }
  if (String(b.confirmacion ?? "").trim().toUpperCase() !== "RESTAURAR-TODO") {
    return falla(c, 400, "Escribe exactamente RESTAURAR-TODO para confirmar la restauración completa.");
  }
  if (!b.maestro || typeof b.maestro !== "object") {
    return falla(c, 400, "No se recibió el contenido JSON del Punto de Restauración Maestro.");
  }

  const modo = b.modo === "reemplazar" ? "reemplazar" : "solo_faltantes";
  const res = await restaurarPuntoRestauracionMaestro(rawDb, envObj, b.maestro as Record<string, any>, {
    modo,
    permitirSinFirma: Boolean(b.permitir_sin_firma),
    usuarioEjecutorId: yo.id,
  });

  await auditarPlataforma(
    c,
    "RESTAURAR_MAESTRO",
    `modo=${modo} restauradas=${res.restauradas} omitidas=${res.omitidas} fallidas=${res.fallidas}`
  );
  if (!res.ok && res.restauradas === 0 && res.omitidas === 0) {
    return falla(c, 400, res.error || "No se pudo restaurar el punto maestro.");
  }
  return c.json(res);
});

// ---- RESPALDOS AUTOMÁTICOS DIARIOS Y ARCHIVO FISCAL MENSUAL EN CLOUDFLARE R2 (v4.5) ----
inquilinos.get("/respaldos-r2", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  const estado = await listarRespaldosR2(rawDb, envObj);
  return c.json(estado);
});

inquilinos.post("/respaldos-r2/ejecutar", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  if (!obtenerBucketR2(envObj)) {
    return falla(c, 400, "El bucket Cloudflare R2 (RESPALDOS_R2) aún no está vinculado en el Worker.");
  }
  const b = await leerJson(c).catch(() => ({} as Record<string, unknown>));
  const tipo = String(b.tipo ?? "").trim().toLowerCase() === "mensual" ? "mensual" : "manual";
  const mesIso = /^\d{4}-\d{2}$/.test(String(b.mes ?? "").trim()) ? String(b.mes).trim() : undefined;
  await hidratarBindingsCloudflare(rawDb, envObj);
  const resultado = await ejecutarRespaldoR2(rawDb, envObj, { tipo, ...(mesIso ? { mesIso } : {}) });
  await auditarPlataforma(
    c,
    tipo === "mensual" ? "RESPALDO_R2_MENSUAL_MANUAL" : "RESPALDO_R2_MANUAL",
    `${resultado.claves.length} archivo(s) · ${resultado.total_empresas} emp · ${resultado.bytes_totales} B`
  );
  const estado = await listarRespaldosR2(rawDb, envObj);
  return c.json({ ok: true, resultado, estado });
});

inquilinos.get("/respaldos-r2/descargar", async (c) => {
  const envObj = c.env as unknown as Record<string, unknown>;
  const bucket = obtenerBucketR2(envObj);
  if (!bucket) return falla(c, 400, "El bucket Cloudflare R2 (RESPALDOS_R2) no está vinculado.");
  const key = texto(c.req.query("key"), 220);
  if (!claveR2Valida(key)) return falla(c, 400, "Clave de respaldo R2 no válida.");
  const obj = await bucket.get(key);
  if (!obj) return falla(c, 404, "Respaldo no encontrado en R2.");
  const esGz = key.endsWith(".json.gz");
  const descomprimir = esGz && c.req.query("descomprimir") === "1";
  const nombreRaw = (key.split("/").pop() || (esGz ? "respaldo-r2.json.gz" : "respaldo-r2.json")).replace(/[^a-zA-Z0-9._-]/g, "_");
  const nombre = descomprimir ? nombreRaw.replace(/\.gz$/, "") : nombreRaw;
  await auditarPlataforma(c, "RESPALDO_R2_DESCARGAR", key);

  let cuerpo: unknown = obj.body ?? (await obj.arrayBuffer());
  if (descomprimir) {
    const streamEntrada = obj.body ?? new ReadableStream({
      start(ctrl) {
        ctrl.enqueue(new Uint8Array(cuerpo as ArrayBuffer));
        ctrl.close();
      },
    });
    cuerpo = streamEntrada.pipeThrough(new DecompressionStream("gzip"));
  }

  const headers: Record<string, string> = {
    "Content-Type": esGz && !descomprimir ? "application/gzip" : "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Disposition": `attachment; filename="${nombre}"`,
  };
  if (!descomprimir && Number.isFinite(obj.size) && obj.size > 0) {
    headers["Content-Length"] = String(obj.size);
  }
  return new Response(cuerpo as ConstructorParameters<typeof Response>[0], { headers });
});

// ---- MODO MANTENIMIENTO PARA DESPLIEGUES Y MANTENIMIENTO NOCTURNO AUTOMÁTICO (v5.0.0) ----

inquilinos.get("/mantenimiento/estado", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  await asegurarTablasMultiTenant(rawDb);
  const [mantenimiento, logs, checklist] = await Promise.all([
    leerEstadoMantenimiento(rawDb, { omitirCache: true }),
    listarLogsMantenimiento(rawDb, 40),
    obtenerChecklistMantenimientoHoy(rawDb, envObj),
  ]);
  return c.json({
    ok: true,
    mantenimiento,
    horario_diurno_vet: esHorarioDiurnoCaracas(),
    hora_caracas: horaCaracas(),
    ventana_nocturna: "1:00 AM – 5:00 AM (Hora Venezuela · Turnos cada 5 min de 2:00 a 2:55 AM)",
    silencio_diurno: "6:00 AM – 9:00 PM (Cero tareas pesadas ni respaldos)",
    checklist,
    logs,
  });
});

inquilinos.post("/mantenimiento/despliegue/activar", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  const b = await leerJson(c);
  const clave = String(b.clave ?? "");
  if (!(await verificarClaveSuperAdmin(rawDb, clave, envObj))) {
    return falla(c, 401, "Tu contraseña de Súper Administrador no es correcta.");
  }
  const mensaje = texto(b.mensaje, 280);
  const res = await activarModoMantenimientoDespliegue(rawDb, envObj, {
    emailSuper: c.get("usuario").email,
    mensaje: mensaje || undefined,
  });
  await auditarPlataforma(
    c,
    "MANTENIMIENTO_DESPLIEGUE_ACTIVAR",
    `${res.sesiones_cerradas} sesión(es) cerrada(s) en ${res.empresas_procesadas} empresa(s)`
  );
  const logs = await listarLogsMantenimiento(rawDb, 15);
  return c.json({ ok: true, ...res, logs_despliegue: logs.filter((l) => l.tipo === "DESPLIEGUE_INICIO" || l.tipo === "DESPLIEGUE_FIN").slice(0, 10) });
});

inquilinos.post("/mantenimiento/despliegue/etapa", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const b = await leerJson(c);
  const etapaRaw = texto(b.etapa, 30).toUpperCase();
  if (!["SESIONES_CERRADAS", "DESPLEGANDO", "VERIFICADO_OK"].includes(etapaRaw)) {
    return falla(c, 400, "Etapa de despliegue no válida.");
  }
  const actual = await leerEstadoMantenimiento(rawDb, { omitirCache: true });
  if (!actual.activo) {
    return falla(c, 409, "Activa primero el Modo Mantenimiento antes de cambiar la etapa de despliegue.");
  }
  const estado = await actualizarEtapaDespliegue(rawDb, etapaRaw as "SESIONES_CERRADAS" | "DESPLEGANDO" | "VERIFICADO_OK");
  return c.json({ ok: true, estado });
});

inquilinos.post("/mantenimiento/despliegue/desactivar", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  const b = await leerJson(c);
  const clave = String(b.clave ?? "");
  if (!(await verificarClaveSuperAdmin(rawDb, clave, envObj))) {
    return falla(c, 401, "Tu contraseña de Súper Administrador no es correcta.");
  }
  const res = await desactivarModoMantenimientoDespliegue(rawDb, envObj, {
    emailSuper: c.get("usuario").email,
    sincronizarBindings: b.sincronizar_bindings !== false,
  });
  await auditarPlataforma(
    c,
    "MANTENIMIENTO_DESPLIEGUE_DESACTIVAR",
    `Sesiones listas para usar · bindings sanados: ${res.bindings_sanados}`
  );
  const logs = await listarLogsMantenimiento(rawDb, 15);
  return c.json({ ok: true, ...res, logs_despliegue: logs.filter((l) => l.tipo === "DESPLIEGUE_INICIO" || l.tipo === "DESPLIEGUE_FIN").slice(0, 10) });
});

inquilinos.post("/mantenimiento/nocturno/ejecutar", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  const resultado = await ejecutarMantenimientoNocturno(rawDb, envObj, { tipo: "NOCTURNO_MANUAL" });
  await auditarPlataforma(c, "MANTENIMIENTO_NOCTURNO_MANUAL", resultado.resumen);
  const logs = await listarLogsMantenimiento(rawDb, 40);
  return c.json({ ok: true, resultado, logs });
});

inquilinos.post("/mantenimiento/correo-modo", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const b = await leerJson(c);
  const modoRaw = texto(b.modo, 20).toUpperCase();
  if (!["SOLO_ALERTAS", "SIEMPRE", "DESACTIVADO"].includes(modoRaw)) {
    return falla(c, 400, "Modo de correo no válido (SOLO_ALERTAS, SIEMPRE o DESACTIVADO).");
  }
  const mantenimiento = await configurarCorreoResumenMantenimiento(rawDb, modoRaw as "SOLO_ALERTAS" | "SIEMPRE" | "DESACTIVADO");
  await auditarPlataforma(c, "MANTENIMIENTO_CORREO_MODO", modoRaw);
  return c.json({ ok: true, mantenimiento });
});

}
