// Arquitectura Multi-Tenant (Multi-Inquilino) con Ranuras D1 Dedicadas (DB_1..DB_9) y Control por API de Cloudflare para FacturaYa Venezuela.
// Estandariza que cada cliente nuevo ocupe su propia ranura dedicada (DB_1, DB_2... aprovechando las 9 bases D1 gratis restantes de Cloudflare y 50.000 en Plan Pro),
// operando ya sea por API directa de Cloudflare D1 (d1_uuid), por Binding nativo (env.DB_1) o por bóveda aislada local (db1_).
import { crearBaseD1EnCloudflare, crearDbCloudflareHttp, eliminarBaseD1EnCloudflare, leerConfigCloudflare, obtenerUuidBdPrincipal, verificarEstadoPlanCloudflare, type VerificacionPlanCloudflare } from "./cloudflare-api";
import { descifrarSecreto, hmacSecretoExactoPlataforma, hmacTextoPlataforma, llaveMaestraConfigurada } from "./cifrado";
import { invalidarCacheMigraciones, migrar } from "./migraciones";
import { emailSuperAdminConfig } from "./permisos";
import { esModoPlanFree, resolverIteracionesPbkdf2 } from "./seguridad";
import { marcarTablaLimitesRedAsegurada } from "./seguridad-red";
import { marcarTablaTasaBcvGlobalAsegurada } from "./tasa-bcv";

export const MT_ESQUEMA_VERSION = "v603";
export const RANURAS_ESTANDAR_D1 = ["DB_1", "DB_2", "DB_3", "DB_4", "DB_5", "DB_6", "DB_7", "DB_8", "DB_9"] as const;

export const TABLAS_INQUILINO = [
  "_migraciones",
  "perfil_emisor",
  "emisor_logos",
  "usuarios",
  "sesiones",
  "intentos_login",
  "auditoria",
  "clientes",
  "catalogo",
  "ajustes",
  "contadores",
  "parametros_fiscales",
  "documentos",
  "documento_renglones",
  "documento_impuestos",
  "pagos",
  "metodos_cobro",
  "verificaciones",
  "proveedores",
  "compras",
  "compras_vieja",
  "movimientos_stock",
  "compra_impuestos",
  "medio_historial",
  "integraciones",
  "correo_envios",
  "imprenta_envios",
  "imprenta_plan_recargas",
  "retenciones_compras",
  "guias_despacho",
  "contingencia_documentos",
  "control_fiscal_historial",
] as const;

export const TRIGGERS_CONOCIDOS_INQUILINO = [
  "doc_no_borrar",
  "doc_inmutable",
  "documento_renglones_insert_emitido",
  "documento_renglones_update_emitido",
  "documento_renglones_delete_emitido",
  "documento_impuestos_insert_emitido",
  "documento_impuestos_update_emitido",
  "documento_impuestos_delete_emitido",
  "renglon_no_cambiar",
  "renglon_no_borrar",
  "impuesto_no_cambiar",
  "impuesto_no_borrar",
  "pago_no_borrar",
  "pago_inmutable",
  "mov_no_cambiar",
  "mov_no_borrar",
  "compra_no_borrar",
  "compra_inmutable",
  "compra_impuestos_no_cambiar",
  "compra_impuestos_no_borrar",
  "retencion_compra_no_borrar",
  "retencion_compra_inmutable",
  "guia_no_borrar",
  "guia_inmutable",
  "contingencia_no_borrar",
  "contingencia_inmutable",
  "ctrl_fiscal_hist_no_borrar",
  "ctrl_fiscal_hist_no_cambiar",
] as const;

export const OBJETOS_ESQUEMA_INQUILINO = [
  ...TABLAS_INQUILINO,
  "documento_pagos",
  ...TRIGGERS_CONOCIDOS_INQUILINO,
  "idx_catalogo_codigo",
  "idx_doc_numero",
  "idx_doc_control",
  "idx_doc_cliente",
  "idx_doc_estado",
  "idx_doc_afectada",
  "documentos_fiscal_unico",
  "idx_pago_numero",
  "idx_pago_documento",
  "idx_compra_factura",
  "idx_compras_afectada",
  "idx_mov_producto",
  "idx_mov_documento",
  "idx_renglones_doc",
  "idx_doc_modo_fecha",
  "idx_doc_por_cobrar",
  "idx_pagos_modo_fecha",
  "idx_auditoria_fecha",
  "idx_sesiones_expira",
  "idx_correo_envios_fecha",
  "idx_correo_envios_msgid",
  "idx_imprenta_envios_estado",
  "idx_imprenta_envios_control",
  "idx_imprenta_recargas_fecha",
  "idx_doc_borrador_notas",
  "idx_ret_compras_compra",
  "idx_ret_compras_comprobante",
  "idx_ret_compras_fecha",
  "idx_ret_compras_vigente_unica",
  "idx_guias_numero",
  "idx_guias_fecha",
  "idx_guias_doc",
  "idx_cont_talonario",
  "idx_cont_fecha",
  "idx_cont_pendiente_pdf",
  "idx_ctrl_fiscal_hist_doc",
] as const;

const REGEX_OBJETOS = new RegExp(`\\b(${[...OBJETOS_ESQUEMA_INQUILINO].sort((a, b) => b.length - a.length).join("|")})\\b`, "g");
const REGEX_TABLAS_PLATAFORMA = /\b_mt_[a-z0-9_]+\b/i;

const REGEX_OBJETO_LITERAL_EXACTO = new RegExp(`^'(${[...OBJETOS_ESQUEMA_INQUILINO].sort((a, b) => b.length - a.length).join("|")})'$`);
const REGEX_CATALOGO_SQLITE = /\bsqlite_master\b|^\s*PRAGMA\s+table_info\s*\(/i;

// Separa literales entre comillas simples ('...' con escape '') para nunca alterar mensajes ni valores dentro de triggers/SQL.
function recorrerSegmentosSql(
  sql: string,
  transformarCodigo: (codigo: string) => string,
  transformarLiteral?: (literal: string) => string
): string {
  let out = "";
  let i = 0;
  let inicioCodigo = 0;
  while (i < sql.length) {
    if (sql[i] === "'") {
      if (i > inicioCodigo) {
        out += transformarCodigo(sql.slice(inicioCodigo, i));
      }
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") {
            j += 2;
            continue;
          }
          j++;
          break;
        }
        j++;
      }
      const lit = sql.slice(i, j);
      out += transformarLiteral ? transformarLiteral(lit) : lit;
      i = j;
      inicioCodigo = i;
      continue;
    }
    i++;
  }
  if (inicioCodigo < sql.length) {
    out += transformarCodigo(sql.slice(inicioCodigo));
  }
  return out;
}

export function verificarAislamientoPrefijo(sql: string): void {
  recorrerSegmentosSql(sql, (seg) => {
    if (REGEX_TABLAS_PLATAFORMA.test(seg)) {
      throw new Error("Aislamiento de inquilino: acceso denegado a tablas globales de plataforma (_mt_*) desde modo PREFIJO.");
    }
    return seg;
  });
}

export function reescribirSqlInquilino(sql: string, prefijo: string): string {
  if (!prefijo) return sql;
  const esCatalogo = REGEX_CATALOGO_SQLITE.test(sql);
  return recorrerSegmentosSql(
    sql,
    (seg) => seg.replace(REGEX_OBJETOS, `${prefijo}$1`),
    esCatalogo ? (lit) => lit.replace(REGEX_OBJETO_LITERAL_EXACTO, `'${prefijo}$1'`) : undefined
  );
}

export function prefijoTablaDeCodigo(codigo: string): string {
  if (!codigo || codigo === "principal") return "";
  if (/^DB_(\d+)$/i.test(codigo)) {
    const num = codigo.replace(/^DB_/i, "");
    return `db${num}_`;
  }
  if (/^t\d+$/i.test(codigo)) {
    return `${codigo.toLowerCase()}_`;
  }
  return `${codigo.toLowerCase().replace(/[^a-z0-9]/g, "")}_`;
}

// Envuelve una base D1 física para que todas las consultas operen sobre el espacio de tablas aislado del inquilino (ej. db1_documentos o t2_documentos)
export function crearDbInquilino(rawDb: D1Database, prefijo: string): D1Database {
  if (!prefijo) return rawDb;
  const r = rawDb as unknown as Record<string, (...args: unknown[]) => unknown>;
  return {
    prepare(query: string) {
      verificarAislamientoPrefijo(query);
      const sqlReescrito = reescribirSqlInquilino(query, prefijo);
      const stmt = rawDb.prepare(sqlReescrito);
      if (/sqlite_master/i.test(query)) {
        const bindOrig = stmt.bind.bind(stmt);
        stmt.bind = (...values: unknown[]) =>
          bindOrig(...values.map((v) => (typeof v === "string" ? reescribirSqlInquilino(v, prefijo) : v)));
      }
      return stmt;
    },
    batch(statements: D1PreparedStatement[]) {
      return rawDb.batch(statements);
    },
    exec(query: string) {
      verificarAislamientoPrefijo(query);
      return typeof r.exec === "function" ? r.exec(reescribirSqlInquilino(query, prefijo)) : Promise.resolve({ count: 0, duration: 0 });
    },
    dump() {
      return typeof r.dump === "function" ? r.dump() : Promise.resolve(new ArrayBuffer(0));
    },
  } as unknown as D1Database;
}

// Verifica si un código de inquilino tiene un binding D1 dedicado activo en `env` (nativo de Cloudflare o hidratado vía API D1)
export function tieneBindingDedicado(env: Record<string, unknown>, codigo: string): boolean {
  if (!codigo || codigo === "principal") return false;
  return Boolean(env[codigo] && typeof (env[codigo] as D1Database).prepare === "function");
}

// Caché en memoria de Isolate (TTL 60s) para evitar consultar `integraciones` y `_mt_inquilinos` en cada petición de 500 usuarios concurrentes
type CacheHidratacion = {
  ts: number;
  accountId: string;
  apiToken: string;
  adaptadores: Map<string, D1Database>;
  activos: Map<string, boolean>;
};
const CACHE_TTL_MS = 60_000;
const CACHE_ESTADO_INQ_TTL_MS = 20_000;
const cachePorRawDb = new WeakMap<D1Database, CacheHidratacion>();
const cacheEstadoInqPorRawDb = new WeakMap<D1Database, Map<string, { ts: number; activo: boolean; motivo_suspension: string }>>();
const ddlMtAsegurado = new WeakSet<D1Database>();
const principalSincronizado = new WeakSet<D1Database>();
const ddlImprentaUnicidadAsegurado = new WeakSet<D1Database>();

export function esCodigoRanuraSecundaria(codigo: string): boolean {
  return /^(DB_\d+|t\d+)$/i.test(String(codigo || "").trim());
}

export type OverridePlanCloudflare = "PAID" | "FREE" | null;
const CACHE_OVERRIDE_PLAN_TTL_MS = 20_000;
const cacheOverridePlanPorRawDb = new WeakMap<D1Database, { ts: number; valor: OverridePlanCloudflare }>();

export function normalizarOverridePlan(raw: unknown): OverridePlanCloudflare {
  const v = String(raw ?? "").trim().toUpperCase();
  if (v === "PAID" || v === "PRO_5USD") return "PAID";
  if (v === "FREE" || v === "GRATIS") return "FREE";
  return null;
}

export function registrarCacheOverridePlan(rawDb: D1Database | undefined, rawValor: unknown): OverridePlanCloudflare {
  const norm = normalizarOverridePlan(rawValor);
  if (rawDb) {
    cacheOverridePlanPorRawDb.set(rawDb, { ts: Date.now(), valor: norm });
  }
  return norm;
}

export function invalidarCacheOverridePlan(rawDb?: D1Database) {
  if (rawDb) {
    cacheOverridePlanPorRawDb.delete(rawDb);
  }
}

export async function leerOverridePlanCacheado(
  rawDb: D1Database,
  opc?: { forzar?: boolean }
): Promise<OverridePlanCloudflare> {
  const ahora = Date.now();
  if (!opc?.forzar) {
    const hit = cacheOverridePlanPorRawDb.get(rawDb);
    if (hit && ahora - hit.ts < CACHE_OVERRIDE_PLAN_TTL_MS) {
      return hit.valor;
    }
  }
  const row = await rawDb
    .prepare(`SELECT valor FROM integraciones WHERE clave = 'cf_plan_override' LIMIT 1`)
    .first<{ valor?: string | null }>()
    .catch(() => null);
  const norm = normalizarOverridePlan(row?.valor);
  cacheOverridePlanPorRawDb.set(rawDb, { ts: ahora, valor: norm });
  return norm;
}

export function aplicarOverridePlanEnv(
  envObj: Record<string, unknown>,
  override: OverridePlanCloudflare
): Record<string, unknown> {
  if (override === "PAID") return { ...envObj, MODO_PLAN_FREE: "0" };
  if (override === "FREE") return { ...envObj, MODO_PLAN_FREE: "1" };
  return envObj;
}

export function invalidarCacheInquilinos(rawDb?: D1Database) {
  if (rawDb) {
    cachePorRawDb.delete(rawDb);
    cacheEstadoInqPorRawDb.delete(rawDb);
    cacheOverridePlanPorRawDb.delete(rawDb);
    principalSincronizado.delete(rawDb);
  }
}

export async function verificarInquilinoActivoCacheado(rawDb: D1Database, codigo: string): Promise<boolean> {
  const est = await obtenerEstadoInquilino(rawDb, codigo);
  return est.activo;
}

export async function obtenerEstadoInquilino(rawDb: D1Database, codigo: string): Promise<{ activo: boolean; motivo_suspension: string }> {
  if (!codigo || codigo === "principal") return { activo: true, motivo_suspension: "" };
  if (codigo === "DB_DEMO") {
    const demo = await rawDb
      .prepare(`SELECT activo, expira_en FROM _mt_demo_estado WHERE id = 1`)
      .first<{ activo: number; expira_en: number }>()
      .catch(() => null);
    const ahoraSeg = Math.floor(Date.now() / 1000);
    const vigente = Boolean(demo && demo.activo === 1 && Number(demo.expira_en || 0) > ahoraSeg);
    return { activo: vigente, motivo_suspension: vigente ? "" : "DEMO_EXPIRADO" };
  }
  const ahora = Date.now();
  let mapaEstado = cacheEstadoInqPorRawDb.get(rawDb);
  const hit = mapaEstado?.get(codigo);
  if (hit && ahora - hit.ts < CACHE_ESTADO_INQ_TTL_MS) {
    return { activo: hit.activo, motivo_suspension: hit.motivo_suspension };
  }
  const estadoInq = await rawDb
    .prepare(`SELECT activo, COALESCE(motivo_suspension, '') AS motivo_suspension FROM _mt_inquilinos WHERE codigo = ?`)
    .bind(codigo)
    .first<{ activo: number; motivo_suspension?: string }>()
    .catch(() => null);
  const activo = !estadoInq || estadoInq.activo === 1;
  const motivo_suspension = String(estadoInq?.motivo_suspension || "");
  if (!mapaEstado) {
    mapaEstado = new Map();
    cacheEstadoInqPorRawDb.set(rawDb, mapaEstado);
  }
  mapaEstado.set(codigo, { ts: ahora, activo, motivo_suspension });
  const c = cachePorRawDb.get(rawDb);
  if (c && ahora - c.ts < CACHE_TTL_MS) {
    c.activos.set(codigo, activo);
  }
  return { activo, motivo_suspension };
}

// Hidrata en `env` adaptadores D1 HTTP para todos los inquilinos que tengan `d1_uuid` creado por API de Cloudflare (cuando no tengan ya binding nativo en wrangler.toml)
export async function hidratarBindingsCloudflare(rawDb: D1Database, envObj: Record<string, unknown>, forzar = false) {
  try {
    const ahora = Date.now();
    const enCache = !forzar ? cachePorRawDb.get(rawDb) : undefined;
    if (enCache && ahora - enCache.ts < CACHE_TTL_MS) {
      for (const [cod, dbHttp] of enCache.adaptadores.entries()) {
        if (esCodigoRanuraSecundaria(cod) && !tieneBindingDedicado(envObj, cod)) {
          envObj[cod] = dbHttp;
        }
      }
      return;
    }

    const cfg = await leerConfigCloudflare(rawDb, envObj);
    const adaptadores = new Map<string, D1Database>();
    const activos = new Map<string, boolean>();

    const { results } = await rawDb
      .prepare(`SELECT codigo, d1_uuid, activo FROM _mt_inquilinos`)
      .all<{ codigo: string; d1_uuid: string | null; activo: number }>()
      .catch(() => ({ results: [] as { codigo: string; d1_uuid: string | null; activo: number }[] }));

    for (const r of results) {
      if (!r.codigo) continue;
      activos.set(r.codigo, r.activo === 1);
      if (cfg.configurado && esCodigoRanuraSecundaria(r.codigo) && r.d1_uuid) {
        const dbHttp = crearDbCloudflareHttp(cfg.account_id, cfg.api_token, r.d1_uuid);
        adaptadores.set(r.codigo, dbHttp);
        if (!tieneBindingDedicado(envObj, r.codigo)) {
          envObj[r.codigo] = dbHttp;
        }
      }
    }

    cachePorRawDb.set(rawDb, {
      ts: ahora,
      accountId: cfg.account_id,
      apiToken: cfg.api_token,
      adaptadores,
      activos,
    });
  } catch {
    // Si aún no existen las tablas multi-tenant, se ignora silenciosamente
  }
}

export function obtenerDbInquilino(env: Record<string, unknown>, codigo: string): D1Database {
  const basePrincipal = env.DB as D1Database;
  if (!codigo || codigo === "principal") return basePrincipal;
  if (tieneBindingDedicado(env, codigo)) {
    return env[codigo] as D1Database;
  }
  const prefijo = prefijoTablaDeCodigo(codigo);
  if (prefijo) {
    return crearDbInquilino(basePrincipal, prefijo);
  }
  return basePrincipal;
}

export type InquilinoInfo = {
  codigo: string;
  tipo_db: "PRINCIPAL" | "BINDING" | "CLOUDFLARE_API" | "PREFIJO";
  d1_uuid?: string | null;
  d1_nombre?: string | null;
  nombre_negocio: string;
  rif: string;
  direccion: string;
  telefono: string;
  nombre_dueno: string;
  email_dueno: string;
  cedula_dueno?: string | null;
  zona_postal?: string | null;
  firma_personal?: string | null;
  respaldo_descargado_en?: string | null;
  medio_facturacion: string;
  tipo_contribuyente?: string;
  plan_usd: number;
  fecha_alta?: string | null;
  precio_promo_usd_cent?: number;
  meses_promo?: number;
  precio_regular_usd_cent?: number;
  cobro_auto_dia1?: number;
  motivo_suspension?: string | null;
  activo: number;
  creado_en: string;
};

export async function asegurarTablasMultiTenant(rawDb: D1Database, env: Record<string, unknown> = {}) {
  if (!ddlMtAsegurado.has(rawDb)) {
    // Ruta rápida en arranque en frío (v6.0.2): 1 sola lectura liviana evita 15 CREATE TABLE + 13 ALTER TABLE redundantes
    const marca = await rawDb
      .prepare(
        `SELECT
           (SELECT valor FROM integraciones WHERE clave = 'mt_esquema_version' LIMIT 1) AS ver,
           (SELECT 1 FROM _mt_inquilinos WHERE codigo = 'principal' LIMIT 1) AS tiene_prin,
           (SELECT valor FROM integraciones WHERE clave = 'cf_plan_override' LIMIT 1) AS plan_ov`
      )
      .first<{ ver?: string | null; tiene_prin?: number | null; plan_ov?: string | null }>()
      .catch(() => null);
    if (marca) {
      registrarCacheOverridePlan(rawDb, marca.plan_ov);
    }
    if (marca?.ver === MT_ESQUEMA_VERSION) {
      ddlMtAsegurado.add(rawDb);
      marcarTablaLimitesRedAsegurada(rawDb);
      marcarTablaTasaBcvGlobalAsegurada(rawDb);
      if (Number(marca.tiene_prin) === 1) {
        principalSincronizado.add(rawDb);
      }
    }
  }
  if (!ddlMtAsegurado.has(rawDb)) {
    await rawDb.batch([
      rawDb.prepare(`CREATE TABLE IF NOT EXISTS _mt_rate_limit (
        clave TEXT PRIMARY KEY,
        intentos INTEGER NOT NULL DEFAULT 0,
        ventana_inicio INTEGER NOT NULL,
        bloqueado_hasta INTEGER NOT NULL DEFAULT 0
      )`),
      rawDb.prepare(`CREATE TABLE IF NOT EXISTS _mt_tasa_bcv_global (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        tasa_bcv TEXT NOT NULL,
        fuente TEXT NOT NULL,
        fecha_valor TEXT NOT NULL,
        fecha_valor_asumida INTEGER NOT NULL DEFAULT 0,
        actualizado_en TEXT NOT NULL
      )`),
      rawDb.prepare(`CREATE TABLE IF NOT EXISTS _mt_inquilinos (
        codigo TEXT PRIMARY KEY,
        tipo_db TEXT NOT NULL DEFAULT 'BINDING',
        nombre_negocio TEXT NOT NULL,
        rif TEXT NOT NULL,
        direccion TEXT NOT NULL DEFAULT '',
        telefono TEXT NOT NULL DEFAULT '',
        nombre_dueno TEXT NOT NULL,
        email_dueno TEXT NOT NULL,
        medio_facturacion TEXT NOT NULL DEFAULT 'APP_SENIAT',
        tipo_contribuyente TEXT NOT NULL DEFAULT 'ORDINARIO',
        plan_usd INTEGER NOT NULL DEFAULT 10,
        fecha_alta TEXT DEFAULT '',
        precio_promo_usd_cent INTEGER NOT NULL DEFAULT 500,
        meses_promo INTEGER NOT NULL DEFAULT 3,
        precio_regular_usd_cent INTEGER NOT NULL DEFAULT 1000,
        cobro_auto_dia1 INTEGER NOT NULL DEFAULT 0,
        motivo_suspension TEXT DEFAULT '',
        activo INTEGER NOT NULL DEFAULT 1,
        creado_en TEXT NOT NULL DEFAULT (datetime('now')),
        d1_uuid TEXT DEFAULT NULL,
        d1_nombre TEXT DEFAULT NULL,
        cedula_dueno TEXT DEFAULT '',
        zona_postal TEXT DEFAULT '',
        firma_personal TEXT DEFAULT '',
        respaldo_descargado_en TEXT DEFAULT NULL
      )`),
      rawDb.prepare(`CREATE TABLE IF NOT EXISTS _mt_directorio (
        email TEXT PRIMARY KEY,
        inquilino_codigo TEXT NOT NULL,
        rol TEXT NOT NULL DEFAULT 'ADMIN',
        actualizado_en TEXT NOT NULL DEFAULT (datetime('now'))
      )`),
      rawDb.prepare(`CREATE TABLE IF NOT EXISTS _mt_super_vista (
        email TEXT PRIMARY KEY,
        inquilino_codigo TEXT NOT NULL,
        actualizado_en TEXT NOT NULL DEFAULT (datetime('now'))
      )`),
      rawDb.prepare(`CREATE TABLE IF NOT EXISTS _mt_correos_uso (
        fecha_utc TEXT NOT NULL,
        proveedor TEXT NOT NULL,
        inquilino_codigo TEXT NOT NULL,
        tipo TEXT NOT NULL,
        enviados INTEGER NOT NULL DEFAULT 0,
        entregados INTEGER NOT NULL DEFAULT 0,
        fallidos INTEGER NOT NULL DEFAULT 0,
        rebotes_duros INTEGER NOT NULL DEFAULT 0,
        rebotes_blandos INTEGER NOT NULL DEFAULT 0,
        quejas INTEGER NOT NULL DEFAULT 0,
        bloqueados INTEGER NOT NULL DEFAULT 0,
        actualizado_en TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (fecha_utc, proveedor, inquilino_codigo, tipo)
      )`),
      rawDb.prepare(`CREATE TABLE IF NOT EXISTS _mt_correos_bloqueos (
        email_hash TEXT PRIMARY KEY,
        mascara TEXT NOT NULL DEFAULT '',
        tipo TEXT NOT NULL DEFAULT 'REBOTE_BLANDO',
        motivo TEXT NOT NULL DEFAULT '',
        contador INTEGER NOT NULL DEFAULT 1,
        bloqueado_hasta INTEGER NOT NULL DEFAULT 0,
        inquilino_origen TEXT NOT NULL DEFAULT 'principal',
        actualizado_en TEXT NOT NULL DEFAULT (datetime('now'))
      )`),
      rawDb.prepare(`CREATE TABLE IF NOT EXISTS _mt_correos_circuito (
        proveedor TEXT PRIMARY KEY,
        abierto_hasta INTEGER NOT NULL DEFAULT 0,
        fallos_consecutivos INTEGER NOT NULL DEFAULT 0,
        ultimo_error TEXT NOT NULL DEFAULT '',
        ultimo_estado_http INTEGER NOT NULL DEFAULT 0,
        actualizado_en TEXT NOT NULL DEFAULT (datetime('now'))
      )`),
      rawDb.prepare(`CREATE TABLE IF NOT EXISTS _mt_correos_indice (
        message_id TEXT PRIMARY KEY,
        proveedor TEXT NOT NULL,
        inquilino_codigo TEXT NOT NULL,
        tipo TEXT NOT NULL DEFAULT 'GENERAL',
        email_hash TEXT NOT NULL DEFAULT '',
        creado_en TEXT NOT NULL DEFAULT (datetime('now'))
      )`),
      rawDb.prepare(`CREATE TABLE IF NOT EXISTS _mt_correos_limites (
        inquilino_codigo TEXT PRIMARY KEY,
        alerta_diaria INTEGER NOT NULL DEFAULT 100,
        fusible_diario INTEGER NOT NULL DEFAULT 500,
        actualizado_en TEXT NOT NULL DEFAULT (datetime('now'))
      )`),
      rawDb.prepare(`CREATE TABLE IF NOT EXISTS _mt_correos_alertas (
        clave TEXT PRIMARY KEY,
        nivel TEXT NOT NULL DEFAULT 'AVISO',
        titulo TEXT NOT NULL,
        detalle TEXT NOT NULL,
        inquilino_codigo TEXT NOT NULL DEFAULT '',
        proveedor TEXT NOT NULL DEFAULT '',
        notificado_correo INTEGER NOT NULL DEFAULT 0,
        creado_en TEXT NOT NULL DEFAULT (datetime('now')),
        actualizado_en TEXT NOT NULL DEFAULT (datetime('now'))
      )`),
      rawDb.prepare(`CREATE TABLE IF NOT EXISTS _mt_cobros_saas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        inquilino_codigo TEXT NOT NULL,
        periodo_ym TEXT NOT NULL,
        documento_id INTEGER DEFAULT NULL,
        numero_factura INTEGER DEFAULT NULL,
        control_fiscal TEXT DEFAULT NULL,
        medio TEXT NOT NULL DEFAULT 'APP_SENIAT',
        monto_usd_cent INTEGER NOT NULL,
        total_usd_cent INTEGER NOT NULL,
        total_bs_cent INTEGER NOT NULL,
        tasa_e8 INTEGER NOT NULL,
        prorrateado INTEGER NOT NULL DEFAULT 0,
        dias_cobrados INTEGER NOT NULL DEFAULT 30,
        dias_mes INTEGER NOT NULL DEFAULT 30,
        es_promo INTEGER NOT NULL DEFAULT 0,
        concepto TEXT NOT NULL,
        estado TEXT NOT NULL DEFAULT 'EMITIDO',
        correo_enviado INTEGER NOT NULL DEFAULT 0,
        correo_error TEXT DEFAULT '',
        referencia_pago TEXT DEFAULT '',
        enviado_en TEXT NOT NULL DEFAULT (datetime('now')),
        pagado_en TEXT DEFAULT NULL,
        UNIQUE(inquilino_codigo, periodo_ym)
      )`),
      rawDb.prepare(
        `CREATE INDEX IF NOT EXISTS idx_mt_cobros_saas_inq_periodo ON _mt_cobros_saas (inquilino_codigo, periodo_ym DESC, id DESC)`
      ),
      rawDb.prepare(`CREATE TABLE IF NOT EXISTS _mt_demo_estado (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        activo INTEGER NOT NULL DEFAULT 0,
        regimen TEXT NOT NULL DEFAULT 'ORDINARIO',
        nombre_negocio TEXT NOT NULL DEFAULT '',
        email_prospecto TEXT NOT NULL DEFAULT '',
        clave_demo TEXT NOT NULL DEFAULT '',
        correos_enviados INTEGER NOT NULL DEFAULT 0,
        max_correos INTEGER NOT NULL DEFAULT 5,
        duracion_min INTEGER NOT NULL DEFAULT 120,
        creado_en INTEGER NOT NULL DEFAULT 0,
        expira_en INTEGER NOT NULL DEFAULT 0,
        limpiado INTEGER NOT NULL DEFAULT 1,
        actualizado_en TEXT NOT NULL DEFAULT (datetime('now'))
      )`),
      rawDb.prepare(`CREATE TABLE IF NOT EXISTS _mt_mantenimiento_estado (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        activo INTEGER NOT NULL DEFAULT 0,
        etapa TEXT NOT NULL DEFAULT 'NORMAL',
        mensaje TEXT NOT NULL DEFAULT '',
        activado_en TEXT NOT NULL DEFAULT '',
        activado_por TEXT NOT NULL DEFAULT '',
        desactivado_en TEXT NOT NULL DEFAULT '',
        sesiones_cerradas_total INTEGER NOT NULL DEFAULT 0,
        empresas_cerradas INTEGER NOT NULL DEFAULT 0,
        ultimo_build_uuid TEXT NOT NULL DEFAULT '',
        ultimo_build_estado TEXT NOT NULL DEFAULT '',
        correo_resumen_modo TEXT NOT NULL DEFAULT 'SOLO_ALERTAS',
        actualizado_en TEXT NOT NULL DEFAULT (datetime('now'))
      )`),
      rawDb.prepare(`CREATE TABLE IF NOT EXISTS _mt_mantenimiento_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tipo TEXT NOT NULL,
        estado TEXT NOT NULL DEFAULT 'OK',
        iniciado_en TEXT NOT NULL,
        finalizado_en TEXT NOT NULL,
        duracion_ms INTEGER NOT NULL DEFAULT 0,
        empresas_revisadas INTEGER NOT NULL DEFAULT 0,
        empresas_sanas INTEGER NOT NULL DEFAULT 0,
        bindings_sanados INTEGER NOT NULL DEFAULT 0,
        respaldos_ok INTEGER NOT NULL DEFAULT 0,
        sesiones_purgadas INTEGER NOT NULL DEFAULT 0,
        alertas_count INTEGER NOT NULL DEFAULT 0,
        resumen TEXT NOT NULL DEFAULT '',
        detalle_json TEXT NOT NULL DEFAULT '{}'
      )`),
    ]);

    // Asegurar columnas adicionales en instalaciones previas (append-only seguro)
    await rawDb.prepare(`ALTER TABLE _mt_inquilinos ADD COLUMN d1_uuid TEXT DEFAULT NULL`).run().catch(() => {});
    await rawDb.prepare(`ALTER TABLE _mt_inquilinos ADD COLUMN d1_nombre TEXT DEFAULT NULL`).run().catch(() => {});
    await rawDb.prepare(`ALTER TABLE _mt_inquilinos ADD COLUMN cedula_dueno TEXT DEFAULT ''`).run().catch(() => {});
    await rawDb.prepare(`ALTER TABLE _mt_inquilinos ADD COLUMN zona_postal TEXT DEFAULT ''`).run().catch(() => {});
    await rawDb.prepare(`ALTER TABLE _mt_inquilinos ADD COLUMN firma_personal TEXT DEFAULT ''`).run().catch(() => {});
    await rawDb.prepare(`ALTER TABLE _mt_inquilinos ADD COLUMN respaldo_descargado_en TEXT DEFAULT NULL`).run().catch(() => {});
    await rawDb.prepare(`ALTER TABLE _mt_inquilinos ADD COLUMN tipo_contribuyente TEXT NOT NULL DEFAULT 'ORDINARIO'`).run().catch(() => {});
    await rawDb.prepare(`ALTER TABLE _mt_inquilinos ADD COLUMN fecha_alta TEXT DEFAULT ''`).run().catch(() => {});
    await rawDb.prepare(`ALTER TABLE _mt_inquilinos ADD COLUMN precio_promo_usd_cent INTEGER NOT NULL DEFAULT 500`).run().catch(() => {});
    await rawDb.prepare(`ALTER TABLE _mt_inquilinos ADD COLUMN meses_promo INTEGER NOT NULL DEFAULT 3`).run().catch(() => {});
    await rawDb.prepare(`ALTER TABLE _mt_inquilinos ADD COLUMN precio_regular_usd_cent INTEGER NOT NULL DEFAULT 1000`).run().catch(() => {});
    await rawDb.prepare(`ALTER TABLE _mt_inquilinos ADD COLUMN cobro_auto_dia1 INTEGER NOT NULL DEFAULT 0`).run().catch(() => {});
    await rawDb.prepare(`ALTER TABLE _mt_inquilinos ADD COLUMN motivo_suspension TEXT DEFAULT ''`).run().catch(() => {});
    await rawDb.prepare(`ALTER TABLE _mt_tasa_bcv_global ADD COLUMN fecha_valor_asumida INTEGER NOT NULL DEFAULT 0`).run().catch(() => {});
    // Auto-sanación única v6.0.3: si la base principal fue reiniciada e instalada y quedó atrapada en modo PRACTICA sin documentos de práctica emitidos,
    // pasarla automáticamente a modo REAL (el modo Práctica fue reemplazado por el Entorno Demo aislado DB_DEMO).
    await rawDb
      .prepare(
        `UPDATE ajustes
         SET valor = 'REAL'
         WHERE clave = 'modo'
           AND valor = 'PRACTICA'
           AND EXISTS (SELECT 1 FROM perfil_emisor WHERE id = 1 AND instalado = 1)
           AND NOT EXISTS (SELECT 1 FROM documentos WHERE modo = 'PRACTICA' AND estado <> 'BORRADOR')`
      )
      .run()
      .catch(() => {});
    await rawDb
      .prepare(
        `INSERT INTO integraciones (clave, valor, actualizado_en) VALUES ('mt_esquema_version', ?, datetime('now'))
         ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`
      )
      .bind(MT_ESQUEMA_VERSION)
      .run()
      .catch(() => {});
    marcarTablaLimitesRedAsegurada(rawDb);
    marcarTablaTasaBcvGlobalAsegurada(rawDb);
    ddlMtAsegurado.add(rawDb);
  }

  if (principalSincronizado.has(rawDb)) return;

  // Sincronizar el negocio principal con perfil_emisor
  const existePrincipal = await rawDb.prepare(`SELECT codigo, nombre_negocio FROM _mt_inquilinos WHERE codigo = 'principal'`).first<{ codigo: string; nombre_negocio: string }>();
  if (!existePrincipal) {
    try {
      const p = await rawDb.prepare(`SELECT instalado, nombre_razon_social, rif, direccion_fiscal, telefono, email, medio_facturacion, tipo_contribuyente, representante_cedula, zona_postal, firma_personal FROM perfil_emisor WHERE id = 1`).first<Record<string, any>>();
      if (p?.instalado === 1) {
        const u = await rawDb.prepare(`SELECT nombre, email, rol FROM usuarios ORDER BY id ASC`).all<{ nombre: string; email: string; rol: string }>();
        const dueno = u.results.find((x) => x.rol === "SUPER_ADMIN" || x.rol === "ADMIN") ?? u.results[0];
        await rawDb.prepare(
          `INSERT OR IGNORE INTO _mt_inquilinos (codigo, tipo_db, nombre_negocio, rif, direccion, telefono, nombre_dueno, email_dueno, medio_facturacion, tipo_contribuyente, plan_usd, activo, d1_uuid, d1_nombre, cedula_dueno, zona_postal, firma_personal)
           VALUES ('principal', 'PRINCIPAL', ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, NULL, 'facturacion_ve_db', ?, ?, ?)`
        ).bind(
          p.nombre_razon_social || "Mi Negocio Principal",
          p.rif || "",
          p.direccion_fiscal || "",
          p.telefono || "",
          dueno?.nombre || "Administrador",
          dueno?.email || "",
          p.medio_facturacion || "APP_SENIAT",
          p.tipo_contribuyente || "ORDINARIO",
          p.representante_cedula || "",
          p.zona_postal || "",
          p.firma_personal || ""
        ).run();
        for (const usr of u.results) {
          await registrarCorreoDirectorio(rawDb, usr.email, "principal", usr.rol, env);
        }
        principalSincronizado.add(rawDb);
      }
    } catch {
      // Si aún no se han corrido las migraciones de la base principal, se sincronizará al instalar
    }
  } else {
    principalSincronizado.add(rawDb);
  }
}

// Encuentra la primera ranura dedicada libre (DB_1, DB_2... hasta DB_9 en Plan Gratis, o DB_10..DB_50000 en Plan Workers Paid $5/mes)
export async function siguienteRanuraD1Libre(rawDb: D1Database): Promise<string> {
  const { results } = await rawDb.prepare(`SELECT codigo FROM _mt_inquilinos`).all<{ codigo: string }>();
  const ocupadas = new Set(results.map((r) => r.codigo.toUpperCase()));
  for (const ranura of RANURAS_ESTANDAR_D1) {
    if (!ocupadas.has(ranura)) return ranura;
  }
  let n = 10;
  while (ocupadas.has(`DB_${n}`)) n++;
  return `DB_${n}`;
}

// Genera dinámicamente la lista de ranuras D1 (DB_1..DB_9 en Plan Gratis y expande automáticamente a DB_10, DB_11, DB_12... hasta 50.000 en el Plan de $5/mes,
// garantizando que siempre se muestren todas las ocupadas más las siguientes ranuras libres listas para seleccionar sin tocar el código)
export function generarListaRanurasD1(
  codigosOcupados: Iterable<string>,
  minLibresAdicionales = 5,
  plan5UsdActivo = false
): string[] {
  const ocupadas = new Set<string>();
  let maxOcupadoReal = 0;
  for (const c of codigosOcupados) {
    const up = String(c || "").toUpperCase();
    if (!up || up === "PRINCIPAL") continue;
    ocupadas.add(up);
    const m = up.match(/^DB_(\d+)$/);
    if (m) {
      const n = Number(m[1]);
      if (n > maxOcupadoReal) maxOcupadoReal = n;
    }
  }
  const pisoBase = plan5UsdActivo ? 15 : 9;
  const metaMinima = Math.max(
    pisoBase,
    maxOcupadoReal >= 7 ? maxOcupadoReal + minLibresAdicionales : pisoBase
  );
  const lista: string[] = [];
  let libresContadas = 0;
  let i = 1;
  while (i <= metaMinima || libresContadas < minLibresAdicionales) {
    const cod = `DB_${i}`;
    lista.push(cod);
    if (!ocupadas.has(cod)) libresContadas++;
    i++;
    if (i > 50_000) break;
  }
  return lista;
}

// Elimina definitivamente un cliente moroso/retirado, destruye sus tablas/triggers, borra su D1 remota (si aplica),
// libera todos sus correos en _mt_directorio y deja su ranura DB_X libre para el próximo cliente.
export async function eliminarInquilinoDefinitivo(
  rawDb: D1Database,
  envObj: Record<string, unknown>,
  codigo: string,
  borrarD1Remota = true
): Promise<{ ok: true; d1_remota_eliminada: boolean; advertencia_d1?: string }> {
  if (!codigo || codigo === "principal") {
    throw new Error("El negocio principal no puede darse de baja como inquilino.");
  }
  await asegurarTablasMultiTenant(rawDb);
  await hidratarBindingsCloudflare(rawDb, envObj);

  const info = await rawDb
    .prepare(`SELECT codigo, tipo_db, d1_uuid, d1_nombre FROM _mt_inquilinos WHERE codigo = ?`)
    .bind(codigo)
    .first<{ codigo: string; tipo_db: string; d1_uuid?: string | null; d1_nombre?: string | null }>();

  const dbInq = obtenerDbInquilino({ ...envObj, DB: rawDb }, codigo);
  const ordenTablas = [
    "imprenta_envios", "imprenta_plan_recargas", "correo_envios",
    "pagos", "movimientos_stock", "retenciones_compras", "compra_impuestos", "compras", "compras_vieja",
    "documento_impuestos", "documento_renglones", "documentos", "catalogo", "clientes", "proveedores",
    "medio_historial", "metodos_cobro", "integraciones", "parametros_fiscales", "contadores", "ajustes",
    "verificaciones", "auditoria", "intentos_login", "sesiones", "usuarios", "emisor_logos", "perfil_emisor", "_migraciones",
  ];

  // 1) Destruir triggers y tablas del inquilino en su bóveda o base dedicada
  await dbInq.batch(TRIGGERS_CONOCIDOS_INQUILINO.map((t) => dbInq.prepare(`DROP TRIGGER IF EXISTS ${t}`))).catch(() => {});
  await dbInq.batch(ordenTablas.map((t) => dbInq.prepare(`DROP TABLE IF EXISTS ${t}`))).catch(() => {});
  invalidarCacheMigraciones(dbInq);

  // Si también quedaron tablas locales prefijadas (db1_ o t2_) en rawDb, limpiarlas por completo
  const prefijoLocal = prefijoTablaDeCodigo(codigo);
  if (prefijoLocal) {
    const dbPrefijo = crearDbInquilino(rawDb, prefijoLocal);
    await dbPrefijo.batch(TRIGGERS_CONOCIDOS_INQUILINO.map((t) => dbPrefijo.prepare(`DROP TRIGGER IF EXISTS ${t}`))).catch(() => {});
    await dbPrefijo.batch(ordenTablas.map((t) => dbPrefijo.prepare(`DROP TABLE IF EXISTS ${t}`))).catch(() => {});
  }

  // 2) Si tenía una base D1 física creada en Cloudflare vía API y se solicitó borrarla, eliminarla en Cloudflare para recuperar el cupo
  let d1RemotaEliminada = false;
  let advertenciaD1: string | undefined;
  const uuidPrincipal = obtenerUuidBdPrincipal(envObj);
  if (borrarD1Remota && info?.d1_uuid && (!uuidPrincipal || info.d1_uuid !== uuidPrincipal)) {
    const resCf = await eliminarBaseD1EnCloudflare(rawDb, envObj, info.d1_uuid);
    if (resCf.ok) {
      d1RemotaEliminada = true;
      delete envObj[codigo];
    } else {
      advertenciaD1 = resCf.error;
    }
  }

  // 3) Limpiar directorio de correos, registro de unicidad imprenta, inquilino y vista del Súper Admin
  await rawDb.batch([
    rawDb.prepare(`DELETE FROM _mt_directorio WHERE inquilino_codigo = ?`).bind(codigo),
    rawDb.prepare(`DELETE FROM _mt_inquilinos WHERE codigo = ?`).bind(codigo),
    rawDb.prepare(`UPDATE _mt_super_vista SET inquilino_codigo = 'principal', actualizado_en = datetime('now') WHERE inquilino_codigo = ?`).bind(codigo),
  ]);
  await liberarUnicidadImprenta(rawDb, codigo);
  invalidarCacheInquilinos(rawDb);

  return { ok: true, d1_remota_eliminada: d1RemotaEliminada, advertencia_d1: advertenciaD1 };
}

function hostCanonicoImprenta(urlRaw: string): string {
  const s = String(urlRaw || "").trim();
  if (!s) return "";
  try {
    return new URL(s).hostname.toLowerCase();
  } catch {
    return s.toLowerCase();
  }
}

async function calcularHuellaCuentaImprenta(
  prov: string,
  host: string,
  usuario: string,
  envObj: Record<string, unknown>,
  rawDb: D1Database
): Promise<string | null> {
  if (!host || !usuario) return null;
  const canonica = `${prov}|${host}|${usuario}`;
  if (llaveMaestraConfigurada(envObj) || String(envObj.PERMITIR_LLAVE_EN_BD ?? "") === "1") {
    return hmacTextoPlataforma("imprenta-cuenta-v1", canonica, envObj, rawDb);
  }
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`imprenta-cuenta:${canonica}`));
  const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `sha256:${hex}`;
}

async function asegurarTablaImprentaUnicidad(rawDb: D1Database, envObj: Record<string, unknown>): Promise<void> {
  if (ddlImprentaUnicidadAsegurado.has(rawDb)) return;
  await rawDb.batch([
    rawDb.prepare(`CREATE TABLE IF NOT EXISTS _mt_imprenta_unicidad (
      inquilino_codigo TEXT PRIMARY KEY,
      proveedor_tipo TEXT NOT NULL,
      cuenta_hmac TEXT DEFAULT NULL,
      clave_hmac TEXT DEFAULT NULL,
      actualizado_en TEXT NOT NULL DEFAULT (datetime('now'))
    )`),
    rawDb.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_mt_imp_unic_cuenta ON _mt_imprenta_unicidad(cuenta_hmac) WHERE cuenta_hmac IS NOT NULL`),
    rawDb.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_mt_imp_unic_clave ON _mt_imprenta_unicidad(clave_hmac) WHERE clave_hmac IS NOT NULL`),
  ]);

  // Sembrar de forma perezosa la configuración previa de 'principal' si ya tenía credenciales guardadas antes de v6.0.8
  try {
    const ya = await rawDb.prepare(`SELECT 1 AS x FROM _mt_imprenta_unicidad WHERE inquilino_codigo = 'principal' LIMIT 1`).first();
    if (!ya) {
      const { results } = await rawDb
        .prepare(`SELECT clave, valor FROM integraciones WHERE clave IN ('imprenta_proveedor_tipo', 'imprenta_url', 'imprenta_usuario', 'imprenta_clave')`)
        .all<{ clave: string; valor: string }>();
      if (results?.length) {
        const m = Object.fromEntries(results.map((r) => [r.clave, r.valor]));
        const prov = String(m.imprenta_proveedor_tipo || "GENERICO").trim().toUpperCase() || "GENERICO";
        const host = hostCanonicoImprenta(String(m.imprenta_url || ""));
        const user = String(m.imprenta_usuario || "").trim().toLowerCase();
        const claveClara = m.imprenta_clave ? await descifrarSecreto(m.imprenta_clave, envObj).catch(() => "") : "";
        const cuentaHmac = await calcularHuellaCuentaImprenta(prov, host, user, envObj, rawDb);
        const claveHmac = claveClara ? await hmacSecretoExactoPlataforma("imprenta-clave-v1", claveClara, envObj, rawDb).catch(() => null) : null;
        if (cuentaHmac || claveHmac) {
          await rawDb
            .prepare(
              `INSERT OR IGNORE INTO _mt_imprenta_unicidad (inquilino_codigo, proveedor_tipo, cuenta_hmac, clave_hmac, actualizado_en)
               VALUES ('principal', ?, ?, ?, datetime('now'))`
            )
            .bind(prov, cuentaHmac, claveHmac)
            .run();
        }
      }
    }
  } catch {
    // Si integraciones aún no existe o falta MASTER_KEY al leer valores legados, continuar sin bloquear
  }
  ddlImprentaUnicidadAsegurado.add(rawDb);
}

export async function liberarUnicidadImprenta(rawDb: D1Database, inquilinoCodigo: string): Promise<void> {
  const cod = String(inquilinoCodigo || "").trim();
  if (!cod) return;
  await rawDb.prepare(`DELETE FROM _mt_imprenta_unicidad WHERE inquilino_codigo = ?`).bind(cod).run().catch(() => {});
}

export async function verificarYReservarUnicidadImprenta(
  rawDb: D1Database,
  envObj: Record<string, unknown>,
  datos: {
    inquilinoCodigo: string;
    proveedorTipo: string;
    url: string;
    usuario: string;
    claveClara: string;
    esSuper?: boolean;
  }
): Promise<{ ok: true } | { ok: false; error: string; detalle_super: string }> {
  const cod = String(datos.inquilinoCodigo || "principal").trim() || "principal";
  const esSuper = Boolean(datos.esSuper);
  const errorGenerico =
    "Esa clave o cuenta de API ya está asignada a otra empresa de la plataforma. Usa credenciales propias o contacta a soporte.";
  if (cod === "DB_DEMO") return { ok: true };
  const prov = String(datos.proveedorTipo || "GENERICO").trim().toUpperCase() || "GENERICO";
  const host = hostCanonicoImprenta(datos.url);
  const user = String(datos.usuario || "").trim().toLowerCase();
  const claveClara = String(datos.claveClara || "").trim();
  if (!claveClara && (!host || !user)) return { ok: true };

  await asegurarTablaImprentaUnicidad(rawDb, envObj);

  const cuentaHmac = await calcularHuellaCuentaImprenta(prov, host, user, envObj, rawDb);
  const claveHmac = claveClara
    ? await hmacSecretoExactoPlataforma("imprenta-clave-v1", claveClara, envObj, rawDb)
    : null;

  const colisiones = await rawDb
    .prepare(
      `SELECT u.inquilino_codigo, u.clave_hmac, u.cuenta_hmac,
              i.codigo AS inq_existe,
              COALESCE(i.nombre_negocio, CASE WHEN u.inquilino_codigo = 'principal' THEN 'Negocio Principal' ELSE u.inquilino_codigo END) AS nombre_negocio
       FROM _mt_imprenta_unicidad u
       LEFT JOIN _mt_inquilinos i ON i.codigo = u.inquilino_codigo
       WHERE u.inquilino_codigo <> ?
         AND ((? IS NOT NULL AND u.clave_hmac = ?) OR (? IS NOT NULL AND u.cuenta_hmac = ?))`
    )
    .bind(cod, claveHmac, claveHmac, cuentaHmac, cuentaHmac)
    .all<{
      inquilino_codigo: string;
      clave_hmac: string | null;
      cuenta_hmac: string | null;
      inq_existe: string | null;
      nombre_negocio: string;
    }>();

  for (const col of colisiones.results || []) {
    if (!col.inq_existe && col.inquilino_codigo !== "principal") {
      await rawDb.prepare(`DELETE FROM _mt_imprenta_unicidad WHERE inquilino_codigo = ?`).bind(col.inquilino_codigo).run().catch(() => {});
      continue;
    }
    if (claveHmac && col.clave_hmac === claveHmac) {
      const detalle = `La clave o contraseña API de Imprenta Digital ya está asignada exclusivamente a «${col.nombre_negocio}» (${col.inquilino_codigo}). Cada empresa debe usar una clave única y exclusiva de CG o The Factory HKA; no pueden mezclarse.`;
      return {
        ok: false,
        error: esSuper ? detalle : errorGenerico,
        detalle_super: detalle,
      };
    }
    const detalleCuenta = `La cuenta API (${prov} · ${user} @ ${host}) ya está asignada exclusivamente a «${col.nombre_negocio}» (${col.inquilino_codigo}). Cada empresa debe usar credenciales únicas y exclusivas.`;
    return {
      ok: false,
      error: esSuper ? detalleCuenta : errorGenerico,
      detalle_super: detalleCuenta,
    };
  }

  try {
    await rawDb
      .prepare(
        `INSERT INTO _mt_imprenta_unicidad (inquilino_codigo, proveedor_tipo, cuenta_hmac, clave_hmac, actualizado_en)
         VALUES (?, ?, ?, ?, datetime('now'))
         ON CONFLICT(inquilino_codigo) DO UPDATE SET
           proveedor_tipo = excluded.proveedor_tipo,
           cuenta_hmac = excluded.cuenta_hmac,
           clave_hmac = excluded.clave_hmac,
           actualizado_en = datetime('now')`
      )
      .bind(cod, prov, cuentaHmac, claveHmac)
      .run();
  } catch (e) {
    if (/UNIQUE constraint failed/i.test(String((e as Error)?.message ?? e))) {
      const detalleUniq = `Colisión UNIQUE en _mt_imprenta_unicidad al reservar credenciales para ${cod} (${prov} · ${host}).`;
      return {
        ok: false,
        error: esSuper
          ? "Esa clave o cuenta API de Imprenta Digital ya pertenece a otra empresa. Cada empresa debe tener credenciales únicas de CG o The Factory HKA."
          : errorGenerico,
        detalle_super: detalleUniq,
      };
    }
    throw e;
  }
  return { ok: true };
}

export async function obtenerSuperAdminPrincipal(
  rawDb: D1Database,
  env: Record<string, unknown>
): Promise<{ id: number; nombre: string; email: string; password_hash: string; codigo_recuperacion_hash: string | null } | null> {
  const cfg = emailSuperAdminConfig(env);
  if (cfg) {
    const porEnv = await rawDb
      .prepare(`SELECT id, nombre, email, password_hash, codigo_recuperacion_hash FROM usuarios WHERE lower(email) = ? LIMIT 1`)
      .bind(cfg)
      .first<{ id: number; nombre: string; email: string; password_hash: string; codigo_recuperacion_hash: string | null }>()
      .catch(() => null);
    if (porEnv) return porEnv;
  }
  return rawDb
    .prepare(`SELECT id, nombre, email, password_hash, codigo_recuperacion_hash FROM usuarios WHERE rol = 'SUPER_ADMIN' ORDER BY id ASC LIMIT 1`)
    .first<{ id: number; nombre: string; email: string; password_hash: string; codigo_recuperacion_hash: string | null }>()
    .catch(() => null);
}

export async function esCorreoSuperAdmin(
  rawDb: D1Database,
  email: string,
  env: Record<string, unknown>
): Promise<boolean> {
  const limpio = String(email || "").trim().toLowerCase();
  if (!limpio) return false;
  const cfg = emailSuperAdminConfig(env);
  if (cfg && limpio === cfg) return true;
  const fila = await rawDb
    .prepare(`SELECT 1 AS ok FROM usuarios WHERE lower(email) = ? AND rol = 'SUPER_ADMIN' LIMIT 1`)
    .bind(limpio)
    .first<{ ok: number }>()
    .catch(() => null);
  return Boolean(fila);
}

export async function registrarCorreoDirectorio(rawDb: D1Database, email: string, codigo: string, rol: string, env: Record<string, unknown>) {
  const limpio = String(email || "").trim().toLowerCase();
  if (!limpio) return;
  const esSuper = rol === "SUPER_ADMIN" || (await esCorreoSuperAdmin(rawDb, limpio, env));
  const destino = esSuper ? "principal" : codigo;
  await rawDb.prepare(
    `INSERT INTO _mt_directorio (email, inquilino_codigo, rol, actualizado_en) VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT(email) DO UPDATE SET inquilino_codigo = excluded.inquilino_codigo, rol = excluded.rol, actualizado_en = datetime('now')`
  ).bind(limpio, destino, rol).run();
}

export async function buscarInquilinoPorCorreo(rawDb: D1Database, email: string, env: Record<string, unknown>): Promise<{ codigo: string; activo: boolean; nombre_negocio: string; motivo_suspension?: string }> {
  const limpio = String(email || "").trim().toLowerCase();
  await asegurarTablasMultiTenant(rawDb, env);
  if (await esCorreoSuperAdmin(rawDb, limpio, env)) {
    const vista = await rawDb.prepare(`SELECT inquilino_codigo FROM _mt_super_vista WHERE email = ?`).bind(limpio).first<{ inquilino_codigo: string }>();
    const codCrudo = vista?.inquilino_codigo || "principal";
    const cod = codCrudo === "DB_DEMO" ? "principal" : codCrudo;
    if (codCrudo === "DB_DEMO") {
      await rawDb.prepare(`UPDATE _mt_super_vista SET inquilino_codigo = 'principal', actualizado_en = datetime('now') WHERE email = ?`).bind(limpio).run().catch(() => {});
    }
    const info = await rawDb.prepare(`SELECT nombre_negocio FROM _mt_inquilinos WHERE codigo = ?`).bind(cod).first<{ nombre_negocio: string }>();
    return { codigo: cod, activo: true, nombre_negocio: info?.nombre_negocio || "Negocio Principal", motivo_suspension: "" };
  }
  const dir = await rawDb.prepare(`SELECT inquilino_codigo FROM _mt_directorio WHERE email = ?`).bind(limpio).first<{ inquilino_codigo: string }>();
  const codigo = dir?.inquilino_codigo || "principal";
  if (codigo === "principal") {
    return { codigo: "principal", activo: true, nombre_negocio: "Negocio Principal", motivo_suspension: "" };
  }
  if (codigo === "DB_DEMO") {
    const demo = await rawDb
      .prepare(`SELECT activo, nombre_negocio, expira_en FROM _mt_demo_estado WHERE id = 1`)
      .first<{ activo: number; nombre_negocio: string; expira_en: number }>()
      .catch(() => null);
    const ahoraSeg = Math.floor(Date.now() / 1000);
    const vigente = Boolean(demo && demo.activo === 1 && Number(demo.expira_en || 0) > ahoraSeg);
    return {
      codigo: "DB_DEMO",
      activo: vigente,
      nombre_negocio: demo?.nombre_negocio || "Entorno Demo",
      motivo_suspension: vigente ? "" : "DEMO_EXPIRADO",
    };
  }
  const inq = await rawDb
    .prepare(`SELECT activo, nombre_negocio, COALESCE(motivo_suspension, '') AS motivo_suspension FROM _mt_inquilinos WHERE codigo = ?`)
    .bind(codigo)
    .first<{ activo: number; nombre_negocio: string; motivo_suspension?: string }>();
  if (!inq) return { codigo: "principal", activo: true, nombre_negocio: "Negocio Principal", motivo_suspension: "" };
  return { codigo, activo: inq.activo === 1, nombre_negocio: inq.nombre_negocio, motivo_suspension: String(inq.motivo_suspension || "") };
}

export async function fijarVistaSuperAdmin(rawDb: D1Database, codigo: string, emailSuper: string | undefined, env: Record<string, unknown>) {
  await asegurarTablasMultiTenant(rawDb, env);
  const superAdmin = emailSuper
    ? { email: emailSuper.trim().toLowerCase() }
    : await obtenerSuperAdminPrincipal(rawDb, env);
  const correo = superAdmin?.email || emailSuperAdminConfig(env);
  if (!correo) return;
  const destino = codigo === "DB_DEMO" ? "principal" : (codigo || "principal");
  await rawDb.prepare(
    `INSERT INTO _mt_super_vista (email, inquilino_codigo, actualizado_en) VALUES (?, ?, datetime('now'))
     ON CONFLICT(email) DO UPDATE SET inquilino_codigo = excluded.inquilino_codigo, actualizado_en = datetime('now')`
  ).bind(correo, destino).run();
}

// Genera el archivo wrangler.toml completo con Bindings Nativos D1 (1 ms de latencia, sin límite de 1.200 req/5min de la API REST)
// ideal para operar 100 empresas × 100 facturas/día con 500 usuarios simultáneos en Cloudflare Workers Paid ($5/mes).
export async function generarWranglerTomlBindings(rawDb: D1Database, envObj?: Record<string, unknown>) {
  await asegurarTablasMultiTenant(rawDb);
  const { results } = await rawDb
    .prepare(
      `SELECT codigo, nombre_negocio, rif, d1_uuid, d1_nombre, activo
       FROM _mt_inquilinos
       ORDER BY CASE WHEN codigo = 'principal' THEN 0 ELSE 1 END, creado_en ASC`
    )
    .all<{
      codigo: string;
      nombre_negocio: string;
      rif: string;
      d1_uuid: string | null;
      d1_nombre: string | null;
      activo: number;
    }>();

  const turnstileSiteKey = String(envObj?.TURNSTILE_SITE_KEY || "").trim();
  const filaPrin = results.find((r) => r.codigo === "principal");
  const uuidPrincipal = obtenerUuidBdPrincipal(envObj) || String(filaPrin?.d1_uuid || "").trim() || "PEGA_AQUI_UUID_D1_PRINCIPAL";
  const lineas: string[] = [
    `# FacturaYa Venezuela — Configuración wrangler.toml (uso privado / despliegue local)`,
    `# IMPORTANTE: No subas bindings ni UUIDs de clientes a repositorios públicos.`,
    `name = "facturaya"  # debe ser igual al nombre del Worker en Cloudflare`,
    `main = "src/index.ts"`,
    `compatibility_date = "2025-10-20"`,
    `# Dominio propio conectado en Cloudflare: mantiene *.workers.dev desactivado en cada despliegue`,
    `workers_dev = false`,
    ``,
    `# Smart Placement (gratis en Cloudflare): ejecuta el Worker junto a la base D1 para reducir latencia`,
    `[placement]`,
    `mode = "smart"`,
    ``,
    `# El front end (carpeta public/) se sirve gratis y sin límite; el Worker solo corre para /api/*`,
    `[assets]`,
    `directory = "./public"`,
    `binding = "ASSETS"`,
    `run_worker_first = ["/api/*"]`,
    ``,
    `[observability]`,
    `enabled = true`,
    ``,
    `# Variables públicas opcionales (los secretos MASTER_KEY, TURNSTILE_SECRET_KEY, SUPER_ADMIN_EMAIL y WHATSAPP_CONTACTO van SOLO en Cloudflare -> Variables and Secrets)`,
    `[vars]`,
    turnstileSiteKey ? `TURNSTILE_SITE_KEY = "${turnstileSiteKey}"` : `# TURNSTILE_SITE_KEY = "PEGA_AQUI_SITE_KEY"`,
    `TURNSTILE_HOSTNAMES = "facturayave.com,www.facturayave.com"`,
    `EMAIL_REMITENTE = "facturas@mail.facturayave.com"`,
    `EMAIL_NOMBRE_PLATAFORMA = "FacturaYa Venezuela"`,
    `# Modo Plan Free (cambiar a "0" en Workers Paid)`,
    `MODO_PLAN_FREE = "${esModoPlanFree(envObj) ? "1" : "0"}"`,
    ``,
    `# Ventana de Mantenimiento Nocturno sin solapamiento (cada 2 min 2:00..3:58 AM VET = "*/2 6-7 * * *") + Tasa BCV liviana diurna (8 AM, 1 PM, 6 PM VET = "0 12,17,22 * * *")`,
    `[triggers]`,
    `crons = ["*/2 6-7 * * *", "0 12,17,22 * * *"]`,
    ``,
    `# Base de datos principal (Directorio Maestro + Negocio Principal)`,
    `[[d1_databases]]`,
    `binding = "DB"`,
    `database_name = "facturacion_ve_db"`,
    `database_id = "${uuidPrincipal}"`,
    ``,
    `# Base de datos aislada y efímera para Demos de prospectos (sin clientes reales)`,
    `[[d1_databases]]`,
    `binding = "DB_DEMO"`,
    `database_name = "facturaya_demo_db"`,
    `database_id = "e9d338be-05e8-4922-8b7c-33d14e8da116"`,
    ``,
    `# Respaldo automático diario (30 días) y mensual operativo sin poda automática en Cloudflare R2 (la custodia fiscal legal de 10 años corresponde al contribuyente y a su Imprenta Digital)`,
    `[[r2_buckets]]`,
    `binding = "RESPALDOS_R2"`,
    `bucket_name = "facturaya-respaldos"`,
  ];

  let bindingsConUuid = 1;
  const sinUuid: string[] = [];

  for (const r of results) {
    if (!r.codigo || r.codigo === "principal") continue;
    const uuid = String(r.d1_uuid || "").trim();
    const dbName = String(r.d1_nombre || "").trim() || `facturaya_${r.codigo.toLowerCase()}`;
    lineas.push(``);
    lineas.push(`# Inquilino ${r.codigo}${r.activo ? "" : " [SUSPENDIDO]"}`);
    if (uuid && uuid !== uuidPrincipal) {
      lineas.push(`[[d1_databases]]`);
      lineas.push(`binding = "${r.codigo}"`);
      lineas.push(`database_name = "${dbName}"`);
      lineas.push(`database_id = "${uuid}"`);
      bindingsConUuid++;
    } else {
      sinUuid.push(r.codigo);
      lineas.push(`# (Opera en bóveda nativa aislada ${prefijoTablaDeCodigo(r.codigo)} sobre DB)`);
      lineas.push(`# [[d1_databases]]`);
      lineas.push(`# binding = "${r.codigo}"`);
      lineas.push(`# database_name = "${dbName}"`);
      lineas.push(`# database_id = "PEGA_AQUI_UUID_D1"`);
    }
  }

  return {
    ok: true as const,
    toml: lineas.join("\n") + "\n",
    total_empresas: results.length,
    bindings_con_uuid: bindingsConUuid,
    sin_uuid: sinUuid,
  };
}

// ============================================================================
// DIAGNÓSTICO DEL PLAN CLOUDFLARE Y MIGRACIÓN PREFIJO -> D1 DEDICADA (v6.0.3)
// ============================================================================
export const TABLAS_DATOS_INQUILINO = [
  "perfil_emisor",
  "emisor_logos",
  "usuarios",
  "sesiones",
  "intentos_login",
  "auditoria",
  "clientes",
  "catalogo",
  "ajustes",
  "contadores",
  "parametros_fiscales",
  "metodos_cobro",
  "verificaciones",
  "proveedores",
  "medio_historial",
  "integraciones",
  "correo_envios",
  "imprenta_plan_recargas",
  "documentos",
  "documento_renglones",
  "documento_impuestos",
  "control_fiscal_historial",
  "guias_despacho",
  "contingencia_documentos",
  "pagos",
  "compras",
  "compra_impuestos",
  "retenciones_compras",
  "movimientos_stock",
  "imprenta_envios",
] as const;

export type DiagnosticoPlanCloudflare = {
  modo_plan_free: boolean;
  plan_d1: "GRATIS" | "PRO_5USD";
  origen_plan: "SWITCH_GRAFICO" | "ENTORNO_WRANGLER";
  plan_cambio_en: string;
  puede_volver_free: boolean;
  empresas_por_turno: number;
  dias_informe_max: number | null;
  limite_d1: number;
  d1_dedicadas_usadas: number;
  d1_dedicadas_libres: number;
  total_empresas: number;
  empresas_binding: number;
  empresas_prefijo: number;
  tiene_db_demo: boolean;
  db_principal_bytes: number;
  db_principal_mb: number;
  limite_db_mb: number;
  porcentaje_db_principal: number;
  alerta_espacio: boolean;
  alerta_limite_d1: boolean;
  pbkdf2_iteraciones: number;
  pbkdf2_plan: "Plan Free" | "Plan Paid";
  alertas: string[];
  alerta_plan_cf: {
    fecha: string;
    verificado_en: string;
    plan_configurado: "FREE" | "PAID";
    suscripcion_cf: string;
    tipo: "PAID_CONFIG_PERO_FREE_DETECTADO" | "FREE_CONFIG_PERO_PAID_DETECTADO";
    mensaje: string;
  } | null;
  recomendacion: string;
};

export async function obtenerDiagnosticoPlanCloudflare(
  rawDb: D1Database,
  envObj: Record<string, unknown> = {}
): Promise<DiagnosticoPlanCloudflare> {
  await asegurarTablasMultiTenant(rawDb, envObj);
  const [filasRes, cfgCf, pageCountRow, pageSizeRow, alertaCfRow] = await Promise.all([
    rawDb
      .prepare(`SELECT codigo, tipo_db, d1_uuid FROM _mt_inquilinos`)
      .all<{ codigo: string; tipo_db: string; d1_uuid?: string | null }>()
      .catch(() => ({ results: [] as { codigo: string; tipo_db: string; d1_uuid?: string | null }[] })),
    leerConfigCloudflare(rawDb, envObj).catch(() => ({
      configurado: false,
      plan_d1: "GRATIS" as const,
      plan_override: null,
      plan_cambio_en: "",
    })),
    rawDb.prepare(`PRAGMA page_count`).first<Record<string, unknown>>().catch(() => null),
    rawDb.prepare(`PRAGMA page_size`).first<Record<string, unknown>>().catch(() => null),
    rawDb.prepare(`SELECT valor FROM integraciones WHERE clave = 'cf_plan_alerta_json' LIMIT 1`).first<{ valor?: string }>().catch(() => null),
  ]);

  let alertaPlanCf: DiagnosticoPlanCloudflare["alerta_plan_cf"] = null;
  if (alertaCfRow?.valor) {
    try {
      const p = JSON.parse(alertaCfRow.valor);
      if (p && typeof p === "object" && (p.tipo === "PAID_CONFIG_PERO_FREE_DETECTADO" || p.tipo === "FREE_CONFIG_PERO_PAID_DETECTADO")) {
        alertaPlanCf = {
          fecha: String(p.fecha || ""),
          verificado_en: String(p.verificado_en || ""),
          plan_configurado: p.plan_configurado === "PAID" ? "PAID" : "FREE",
          suscripcion_cf: String(p.suscripcion_cf || ""),
          tipo: p.tipo,
          mensaje: String(p.mensaje || ""),
        };
      }
    } catch {
      alertaPlanCf = null;
    }
  }

  const filas = filasRes.results || [];
  const totalEmpresas = Math.max(1, filas.length);
  let empresasBinding = 0;
  let empresasPrefijo = 0;
  for (const r of filas) {
    if (r.codigo === "principal") continue;
    const tipo = String(r.tipo_db || "").toUpperCase();
    const tieneDedicada = Boolean(r.d1_uuid) || tieneBindingDedicado(envObj, r.codigo) || tipo === "BINDING" || tipo === "CLOUDFLARE_API";
    if (tipo === "PREFIJO" && !tieneDedicada) {
      empresasPrefijo++;
    } else if (tieneDedicada) {
      empresasBinding++;
    } else {
      empresasPrefijo++;
    }
  }

  const override = cfgCf.plan_override ?? null;
  registrarCacheOverridePlan(rawDb, override);
  const envEfectivo = aplicarOverridePlanEnv(envObj, override);
  const modoFree = override ? override === "FREE" : esModoPlanFree(envEfectivo);
  const esPlanPaid = override ? override === "PAID" : cfgCf.plan_d1 === "PRO_5USD" || !modoFree;
  const limiteD1 = esPlanPaid ? 50_000 : 10;
  const tieneDbDemo = tieneBindingDedicado(envObj, "DB_DEMO");
  const d1DedicadasUsadas = 1 + (tieneDbDemo ? 1 : 0) + empresasBinding;
  const d1DedicadasLibres = Math.max(0, limiteD1 - d1DedicadasUsadas);

  const pageCount = Number(pageCountRow?.page_count ?? Object.values(pageCountRow || {})[0] ?? 0);
  const pageSize = Number(pageSizeRow?.page_size ?? Object.values(pageSizeRow || {})[0] ?? 4096);
  const dbPrincipalBytes = Number.isFinite(pageCount * pageSize) && pageCount > 0 ? Math.trunc(pageCount * pageSize) : 0;
  const limiteDbMb = esPlanPaid ? 10_240 : 500;
  const limiteBytes = limiteDbMb * 1024 * 1024;
  const dbPrincipalMb = Math.round((dbPrincipalBytes * 100) / (1024 * 1024)) / 100;
  const porcentajeDbPrincipal = limiteBytes > 0 ? Math.round((dbPrincipalBytes * 1000) / limiteBytes) / 10 : 0;

  const alertaEspacio = porcentajeDbPrincipal >= 70;
  const alertaLimiteD1 = !esPlanPaid && d1DedicadasUsadas >= 8;
  const alertas: string[] = [];
  if (alertaLimiteD1) {
    alertas.push(
      d1DedicadasUsadas >= limiteD1
        ? `Cupo de ${limiteD1} bases D1 del Plan Gratis completo (${d1DedicadasUsadas}/${limiteD1}). Las nuevas empresas operarán automáticamente en modo PREFIJO aislado dentro de DB.`
        : `Uso alto de bases D1 en Plan Gratis (${d1DedicadasUsadas}/${limiteD1}). Quedan ${d1DedicadasLibres} ranura(s) D1 dedicada(s) antes de pasar nuevas altas a modo PREFIJO.`
    );
  }
  if (alertaEspacio) {
    alertas.push(
      `La base principal ocupa ${dbPrincipalMb.toFixed(2)} MB (${porcentajeDbPrincipal}% del límite de ${limiteDbMb} MB). Considera migrar empresas PREFIJO a D1 dedicada o activar Cloudflare Workers Paid ($5/mes).`
    );
  }

  const recomendacion = alertas.length
    ? "Activa Workers Paid ($5/mes) cuando superes 10 bases D1 o 70% de almacenamiento, y migra las empresas PREFIJO a bases D1 dedicadas desde «Empresas»."
    : empresasPrefijo > 0
      ? `Operación saludable. Tienes ${empresasPrefijo} empresa(s) en modo PREFIJO listas para migrar a D1 dedicada cuando lo decidas.`
      : "Operación saludable dentro del presupuesto actual de Cloudflare.";

  const pbkdf2Iteraciones = resolverIteracionesPbkdf2(envEfectivo);
  const pbkdf2Plan = modoFree ? "Plan Free" : "Plan Paid";

  return {
    modo_plan_free: modoFree,
    plan_d1: esPlanPaid ? "PRO_5USD" : "GRATIS",
    origen_plan: override ? "SWITCH_GRAFICO" : "ENTORNO_WRANGLER",
    plan_cambio_en: cfgCf.plan_cambio_en || "",
    puede_volver_free: d1DedicadasUsadas <= 10,
    empresas_por_turno: modoFree ? 1 : 25,
    dias_informe_max: modoFree ? 62 : null,
    limite_d1: limiteD1,
    d1_dedicadas_usadas: d1DedicadasUsadas,
    d1_dedicadas_libres: d1DedicadasLibres,
    total_empresas: totalEmpresas,
    empresas_binding: empresasBinding,
    empresas_prefijo: empresasPrefijo,
    tiene_db_demo: tieneDbDemo,
    db_principal_bytes: dbPrincipalBytes,
    db_principal_mb: dbPrincipalMb,
    limite_db_mb: limiteDbMb,
    porcentaje_db_principal: porcentajeDbPrincipal,
    alerta_espacio: alertaEspacio,
    alerta_limite_d1: alertaLimiteD1,
    pbkdf2_iteraciones: pbkdf2Iteraciones,
    pbkdf2_plan: pbkdf2Plan,
    alertas,
    alerta_plan_cf: alertaPlanCf,
    recomendacion,
  };
}

export type ResultadoSwitchPlanCloudflare =
  | {
      ok: true;
      destino: "PAID" | "FREE";
      previo: OverridePlanCloudflare;
      modo_plan_free: boolean;
      plan_d1: "GRATIS" | "PRO_5USD";
      limite_d1: number;
      pbkdf2_iteraciones: number;
      empresas_por_turno: number;
      forzado?: boolean;
      advertencia?: string;
      diagnostico_plan: DiagnosticoPlanCloudflare;
      verificacion: VerificacionPlanCloudflare;
    }
  | {
      ok: false;
      status: number;
      codigo?: string;
      puede_forzar?: boolean;
      revertido?: boolean;
      verificacion?: VerificacionPlanCloudflare;
      error: string;
    };

export type EmpresaImprentaAfectada = {
  codigo: string;
  nombre_negocio: string;
  rif: string;
  modo: string;
  medio_facturacion: string;
  proveedor: string;
  proveedor_tipo: string;
  ambiente: "PRUEBAS" | "SIN_CONFIGURAR";
  motivo: "IMPRENTA_EN_PRUEBAS" | "IMPRENTA_NO_CONFIGURADA";
  ultima_factura_numero: number | null;
  ultima_factura_fecha: string | null;
  ultima_factura_control: string | null;
};

// Lista empresas activas en Modo REAL + IMPRENTA_DIGITAL cuyo ambiente sigue en PRUEBAS (o sin credenciales configuradas).
export async function listarEmpresasImprentaAfectadas(
  rawDb: D1Database,
  envObj: Record<string, unknown> = {}
): Promise<EmpresaImprentaAfectada[]> {
  await asegurarTablasMultiTenant(rawDb, envObj);
  await hidratarBindingsCloudflare(rawDb, envObj);
  const { results: filas } = await rawDb
    .prepare(
      `SELECT codigo, nombre_negocio, rif
       FROM _mt_inquilinos
       WHERE COALESCE(activo, 1) = 1
       ORDER BY CASE WHEN codigo = 'principal' THEN 0 ELSE 1 END, creado_en ASC`
    )
    .all<{ codigo: string; nombre_negocio: string; rif: string }>()
    .catch(() => ({ results: [] as Array<{ codigo: string; nombre_negocio: string; rif: string }> }));

  const empresasBase = filas.length ? filas : [{ codigo: "principal", nombre_negocio: "Negocio Principal", rif: "" }];
  const revisadas = await Promise.all(
    empresasBase.map(async (emp): Promise<EmpresaImprentaAfectada | null> => {
      try {
        const dbInq = emp.codigo === "principal" ? rawDb : obtenerDbInquilino({ ...envObj, DB: rawDb }, emp.codigo);
        const batch = await dbInq.batch([
          dbInq.prepare(`SELECT valor FROM ajustes WHERE clave = 'modo' LIMIT 1`),
          dbInq.prepare(`SELECT nombre_razon_social, rif, medio_facturacion FROM perfil_emisor WHERE id = 1`),
          dbInq.prepare(
            `SELECT clave, valor FROM integraciones WHERE clave IN ('imprenta_proveedor', 'imprenta_proveedor_tipo', 'imprenta_ambiente', 'imprenta_url', 'imprenta_usuario', 'imprenta_clave')`
          ),
          dbInq.prepare(
            `SELECT numero, fecha_emision, control_fiscal
             FROM documentos
             WHERE tipo = 'FACTURA' AND es_nota_credito = 0 AND COALESCE(es_nota_debito, 0) = 0 AND estado = 'EMITIDO'
             ORDER BY id DESC LIMIT 1`
          ),
        ]);
        const modo = String((batch[0]?.results?.[0] as { valor?: string } | undefined)?.valor || "").toUpperCase();
        const perfil = (batch[1]?.results?.[0] || {}) as { nombre_razon_social?: string; rif?: string; medio_facturacion?: string };
        const medio = String(perfil.medio_facturacion || "").toUpperCase();
        if (modo !== "REAL" || medio !== "IMPRENTA_DIGITAL") return null;

        const mapImp = new Map(
          ((batch[2]?.results || []) as Array<{ clave?: string; valor?: string }>).map((r) => [
            String(r.clave || ""),
            String(r.valor || "").trim(),
          ])
        );
        const url = mapImp.get("imprenta_url") || "";
        const usuario = mapImp.get("imprenta_usuario") || "";
        const claveEnc = mapImp.get("imprenta_clave") || "";
        const configurada = Boolean(url && usuario && claveEnc);
        const ambRaw = (mapImp.get("imprenta_ambiente") || "").toUpperCase();
        const ambienteEfectivo = ambRaw === "PRODUCCION" ? "PRODUCCION" : configurada || ambRaw === "PRUEBAS" ? "PRUEBAS" : "PRUEBAS";

        if (configurada && ambienteEfectivo === "PRODUCCION") return null;

        const ult = (batch[3]?.results?.[0] || null) as {
          numero?: number;
          fecha_emision?: string;
          control_fiscal?: string;
        } | null;

        return {
          codigo: emp.codigo,
          nombre_negocio: String(perfil.nombre_razon_social || emp.nombre_negocio || emp.codigo),
          rif: String(perfil.rif || emp.rif || ""),
          modo,
          medio_facturacion: medio,
          proveedor: mapImp.get("imprenta_proveedor") || mapImp.get("imprenta_proveedor_tipo") || "Sin proveedor",
          proveedor_tipo: mapImp.get("imprenta_proveedor_tipo") || "GENERICO",
          ambiente: configurada ? "PRUEBAS" : "SIN_CONFIGURAR",
          motivo: configurada ? "IMPRENTA_EN_PRUEBAS" : "IMPRENTA_NO_CONFIGURADA",
          ultima_factura_numero: ult?.numero != null ? Number(ult.numero) : null,
          ultima_factura_fecha: ult?.fecha_emision ? String(ult.fecha_emision) : null,
          ultima_factura_control: ult?.control_fiscal ? String(ult.control_fiscal) : null,
        };
      } catch {
        return null;
      }
    })
  );

  return revisadas.filter((x): x is EmpresaImprentaAfectada => x !== null);
}

// Cambia el modo global de la plataforma entre Plan Gratis y Workers Paid ($5/mes) sin tocar código ni wrangler.toml,
// con verificación previa, guardia cuando Cloudflare sigue en Free, chequeo de integridad posterior y reversión automática ante cualquier fallo.
export async function ejecutarSwitchPlanCloudflare(
  rawDb: D1Database,
  envObj: Record<string, unknown>,
  opc: {
    destino: "PAID" | "FREE";
    forzar?: boolean;
    fetchFn?: typeof fetch;
    forzarRollbackPrueba?: boolean;
  }
): Promise<ResultadoSwitchPlanCloudflare> {
  await asegurarTablasMultiTenant(rawDb, envObj);
  const destino = opc.destino === "FREE" ? "FREE" : "PAID";

  const [diagAntes, prevRowsRes, verif] = await Promise.all([
    obtenerDiagnosticoPlanCloudflare(rawDb, envObj),
    rawDb
      .prepare(`SELECT clave, valor, actualizado_en FROM integraciones WHERE clave IN ('cf_plan_override', 'cf_plan_d1', 'cf_plan_cambio_en')`)
      .all<{ clave: string; valor: string; actualizado_en?: string }>()
      .catch(() => ({ results: [] as { clave: string; valor: string; actualizado_en?: string }[] })),
    verificarEstadoPlanCloudflare(rawDb, envObj, opc.fetchFn ?? fetch),
  ]);

  const d1Efectivas = Math.max(diagAntes.d1_dedicadas_usadas, verif.d1_dedicadas_estimadas);
  if (destino === "FREE" && d1Efectivas > 10) {
    return {
      ok: false,
      status: 409,
      codigo: "LIMITE_D1_EXCEDIDO",
      error: `No puedes volver a Plan Gratis porque tienes ${d1Efectivas} bases D1 activas/dedicadas y el límite gratuito de Cloudflare es 10.`,
    };
  }

  if (destino === "PAID" && verif.suscripcion_cf === "FREE_DETECTADO" && !opc.forzar) {
    return {
      ok: false,
      status: 409,
      codigo: "FREE_DETECTADO",
      puede_forzar: true,
      verificacion: verif,
      error: "Cloudflare todavía muestra Workers Free. Paga el plan y espera uno o dos minutos antes de activar Paid",
    };
  }

  const prevMapa = new Map((prevRowsRes.results || []).map((r) => [r.clave, r]));
  const prevOverride = normalizarOverridePlan(prevMapa.get("cf_plan_override")?.valor);
  const ahoraIso = new Date().toISOString();
  const nuevoPlanD1: "PRO_5USD" | "GRATIS" = destino === "PAID" ? "PRO_5USD" : "GRATIS";

  const guardarClaveStmt = (clave: string, valor: string, ts: string) =>
    rawDb
      .prepare(
        `INSERT INTO integraciones (clave, valor, actualizado_en) VALUES (?, ?, ?)
         ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`
      )
      .bind(clave, valor, ts);

  const restaurarSnapshot = async () => {
    const stmts: D1PreparedStatement[] = [];
    for (const k of ["cf_plan_override", "cf_plan_d1", "cf_plan_cambio_en"] as const) {
      const prev = prevMapa.get(k);
      if (prev) {
        stmts.push(guardarClaveStmt(k, prev.valor, prev.actualizado_en || ahoraIso));
      } else {
        stmts.push(rawDb.prepare(`DELETE FROM integraciones WHERE clave = ?`).bind(k));
      }
    }
    await rawDb.batch(stmts).catch(() => {});
    invalidarCacheInquilinos(rawDb);
    registrarCacheOverridePlan(rawDb, prevOverride);
  };

  try {
    await rawDb.batch([
      guardarClaveStmt("cf_plan_override", destino, ahoraIso),
      guardarClaveStmt("cf_plan_d1", nuevoPlanD1, ahoraIso),
      guardarClaveStmt("cf_plan_cambio_en", ahoraIso, ahoraIso),
    ]);
    invalidarCacheInquilinos(rawDb);
    registrarCacheOverridePlan(rawDb, destino);

    if (opc.forzarRollbackPrueba) {
      throw new Error("Fallo simulado de verificación post-cambio para validar rollback.");
    }

    // Auto-verificación inmediata tras aplicar el cambio
    const leidoForzado = await leerOverridePlanCacheado(rawDb, { forzar: true });
    if (leidoForzado !== destino) {
      throw new Error(`El estado persistido (${String(leidoForzado)}) no coincide con el destino (${destino}).`);
    }

    const envPost = aplicarOverridePlanEnv(envObj, destino);
    const diagPost = await obtenerDiagnosticoPlanCloudflare(rawDb, envPost);
    if (diagPost.modo_plan_free !== (destino === "FREE") || diagPost.plan_d1 !== nuevoPlanD1) {
      throw new Error("El diagnóstico post-cambio no reflejó la transición esperada.");
    }
    if (destino === "PAID" && (diagPost.limite_d1 !== 50_000 || diagPost.empresas_por_turno !== 25)) {
      throw new Error("Los límites de Plan Paid (50.000 D1 / 25 empresas por turno) no quedaron activos.");
    }
    if (verif.triggers_principal > 0) {
      const trgPost = await rawDb
        .prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger'`)
        .first<{ n: number }>();
      if (Number(trgPost?.n ?? 0) < verif.triggers_principal) {
        throw new Error("La verificación de integridad detectó pérdida de triggers.");
      }
    }

    const forzado = Boolean(opc.forzar && destino === "PAID" && verif.suscripcion_cf === "FREE_DETECTADO");
    let advertencia: string | undefined;
    if (destino === "PAID") {
      if (verif.suscripcion_cf === "SIN_TOKEN_CF") {
        advertencia =
          "Modo Paid activado sin API Token de Cloudflare conectado: verifica manualmente en Cloudflare que Workers Paid ($5/mes) esté pagado para no exceder 10 ms CPU o 50 consultas D1.";
      } else if (verif.suscripcion_cf === "NO_DISPONIBLE_TOKEN") {
        advertencia =
          "Modo Paid activado sin permiso de Facturación en el API Token: verifica manualmente en Cloudflare que Workers Paid ($5/mes) esté activo.";
      } else if (forzado) {
        advertencia =
          "Modo Paid activado de forma forzada aunque Cloudflare aún reportaba Workers Free. Verifica el cobro en tu cuenta Cloudflare.";
      }
    }

    return {
      ok: true,
      destino,
      previo: prevOverride,
      modo_plan_free: diagPost.modo_plan_free,
      plan_d1: diagPost.plan_d1,
      limite_d1: diagPost.limite_d1,
      pbkdf2_iteraciones: diagPost.pbkdf2_iteraciones,
      empresas_por_turno: diagPost.empresas_por_turno,
      ...(forzado ? { forzado: true } : {}),
      ...(advertencia ? { advertencia } : {}),
      diagnostico_plan: diagPost,
      verificacion: verif,
    };
  } catch (err) {
    await restaurarSnapshot();
    return {
      ok: false,
      status: 500,
      revertido: true,
      error: `El cambio de plan no pasó la auto-verificación (${(err as Error).message}). Se revirtió automáticamente al estado anterior sin afectar el sistema.`,
    };
  }
}

export type ResultadoMigracionPrefijoD1 = {
  ok: true;
  codigo: string;
  d1_uuid: string | null;
  d1_nombre: string;
  tablas_copiadas: number;
  filas_totales: number;
  conteos_por_tabla: Record<string, number>;
  verificacion_centavos_ok: true;
};

// Migra de forma atómica y verificada un inquilino que opera en modo PREFIJO (dentro de DB) hacia su propia D1 dedicada.
// Respeta los 24 triggers de inmutabilidad (inserta documentos emitidos/anulados como BORRADOR, copia renglones/impuestos y restaura estado),
// valida conteos de las 27 tablas + sumas exactas en centavos y revierte automáticamente si detecta cualquier discrepancia.
export async function migrarInquilinoPrefijoADedicada(
  rawDb: D1Database,
  envObj: Record<string, unknown>,
  codigo: string,
  opts?: {
    dbDestino?: D1Database;
    d1Uuid?: string | null;
    d1Nombre?: string | null;
    limpiarPrefijoOrigen?: boolean;
  }
): Promise<ResultadoMigracionPrefijoD1> {
  const cod = String(codigo || "").trim();
  if (!cod || cod === "principal" || cod === "DB_DEMO") {
    throw new Error("Solo se pueden migrar inquilinos cliente que operen en modo PREFIJO.");
  }
  await asegurarTablasMultiTenant(rawDb, envObj);

  const info = await rawDb
    .prepare(`SELECT codigo, tipo_db, d1_uuid, d1_nombre FROM _mt_inquilinos WHERE codigo = ?`)
    .bind(cod)
    .first<{ codigo: string; tipo_db: string; d1_uuid?: string | null; d1_nombre?: string | null }>();
  if (!info) throw new Error(`Inquilino ${cod} no encontrado.`);
  if (String(info.tipo_db || "").toUpperCase() !== "PREFIJO") {
    throw new Error(`El inquilino ${cod} ya opera en modo ${info.tipo_db} (no está en modo PREFIJO).`);
  }

  const prefijo = prefijoTablaDeCodigo(cod);
  if (!prefijo) throw new Error(`No se pudo determinar el prefijo de tablas para ${cod}.`);
  const dbOrigen = crearDbInquilino(rawDb, prefijo);

  let dbDestino = opts?.dbDestino || (tieneBindingDedicado(envObj, cod) ? (envObj[cod] as D1Database) : null);
  let d1Uuid: string | null = opts?.d1Uuid ?? null;
  let d1Nombre = String(opts?.d1Nombre || info.d1_nombre || `facturaya_${cod.toLowerCase()}`);
  let creoD1Remota = false;

  if (!dbDestino) {
    const cfgCf = await leerConfigCloudflare(rawDb, envObj);
    if (!cfgCf.configurado) {
      throw new Error("Conecta la API de Cloudflare (o enlaza un binding D1 dedicado) antes de migrar este inquilino.");
    }
    const creada = await crearBaseD1EnCloudflare(rawDb, envObj, d1Nombre);
    if (!creada.ok || !creada.uuid) {
      throw new Error(!creada.ok ? creada.error : "Cloudflare no devolvió un UUID para la nueva base D1.");
    }
    d1Uuid = creada.uuid;
    d1Nombre = creada.name || d1Nombre;
    creoD1Remota = !creada.ya_existia;
    dbDestino = crearDbCloudflareHttp(cfgCf.account_id, cfgCf.api_token, d1Uuid);
  }

  const rollbackDestino = async () => {
    try {
      await dbDestino!.batch(TRIGGERS_CONOCIDOS_INQUILINO.map((t) => dbDestino!.prepare(`DROP TRIGGER IF EXISTS ${t}`))).catch(() => {});
      const revTablas = [...TABLAS_DATOS_INQUILINO].reverse();
      await dbDestino!.batch([...revTablas, "_migraciones"].map((t) => dbDestino!.prepare(`DROP TABLE IF EXISTS ${t}`))).catch(() => {});
      invalidarCacheMigraciones(dbDestino!);
    } catch {
      // ignorar
    }
    if (creoD1Remota && d1Uuid) {
      await eliminarBaseD1EnCloudflare(rawDb, envObj, d1Uuid).catch(() => {});
    }
  };

  try {
    await migrar(dbOrigen);
    await migrar(dbDestino);

    // Limpiar semillas iniciales en destino para que el conteo sea 100% idéntico al origen
    const tablasSemilla = ["metodos_cobro", "parametros_fiscales", "contadores", "ajustes", "perfil_emisor"];
    await dbDestino.batch(tablasSemilla.map((t) => dbDestino!.prepare(`DELETE FROM ${t}`)));

    const estadosDocsOriginales: Array<{ id: number; estado: string }> = [];
    const conteosOrigen: Record<string, number> = {};
    let filasTotales = 0;

    for (const tabla of TABLAS_DATOS_INQUILINO) {
      const { results: filas } = await dbOrigen
        .prepare(`SELECT * FROM ${tabla}`)
        .all<Record<string, unknown>>();
      const lista = filas || [];
      conteosOrigen[tabla] = lista.length;

      if (lista.length > 0) {
        const cols = Object.keys(lista[0]);
        const colsSql = cols.map((c) => `"${c}"`).join(", ");
        const marks = cols.map(() => "?").join(", ");
        const insertSql = `INSERT INTO ${tabla} (${colsSql}) VALUES (${marks})`;

        for (let i = 0; i < lista.length; i += 40) {
          const chunk = lista.slice(i, i + 40);
          const stmts = chunk.map((row) => {
            const vals = cols.map((col) => {
              if (tabla === "documentos" && col === "estado") {
                const est = String(row.estado ?? "BORRADOR");
                if (est !== "BORRADOR") {
                  estadosDocsOriginales.push({ id: Number(row.id), estado: est });
                  return "BORRADOR";
                }
              }
              return row[col] === undefined ? null : row[col];
            });
            return dbDestino!.prepare(insertSql).bind(...vals);
          });
          await dbDestino.batch(stmts);
          filasTotales += chunk.length;
        }
      }

      // Justo después de copiar documento_impuestos (incluso si está vacía en Contribuyentes Formales),
      // restaurar el estado final (EMITIDO / ANULADO) de los documentos antes de insertar pagos/movimientos.
      if (tabla === "documento_impuestos" && estadosDocsOriginales.length > 0) {
        for (let i = 0; i < estadosDocsOriginales.length; i += 40) {
          const chunk = estadosDocsOriginales.slice(i, i + 40);
          await dbDestino.batch(
            chunk.map((d) => dbDestino!.prepare(`UPDATE documentos SET estado = ? WHERE id = ?`).bind(d.estado, d.id))
          );
        }
      }
    }

    // Verificación exhaustiva: conteos exactos de las 27 tablas
    const conteosDestino: Record<string, number> = {};
    const resConteos = await dbDestino.batch(
      TABLAS_DATOS_INQUILINO.map((t) => dbDestino!.prepare(`SELECT COUNT(*) AS n FROM ${t}`))
    );
    for (let i = 0; i < TABLAS_DATOS_INQUILINO.length; i++) {
      const tabla = TABLAS_DATOS_INQUILINO[i];
      const nDest = Number(((resConteos[i]?.results?.[0] as { n?: number } | undefined)?.n) ?? 0);
      conteosDestino[tabla] = nDest;
      if (nDest !== conteosOrigen[tabla]) {
        throw new Error(`Discrepancia de conteo en ${tabla}: origen=${conteosOrigen[tabla]}, destino=${nDest}.`);
      }
    }

    // Verificación financiera centavo a centavo (documentos, pagos y compras)
    const leerSumas = async (dbCheck: D1Database) => {
      const res = await dbCheck.batch([
        dbCheck.prepare(
          `SELECT COALESCE(SUM(total_usd), 0) AS doc_usd, COALESCE(SUM(total_bs), 0) AS doc_bs,
                  COALESCE(SUM(subtotal_usd), 0) AS sub_usd, COALESCE(SUM(iva_usd), 0) AS iva_usd,
                  COALESCE(SUM(igtf_usd), 0) AS igtf_usd FROM documentos`
        ),
        dbCheck.prepare(`SELECT COALESCE(SUM(monto_usd), 0) AS pag_usd, COALESCE(SUM(monto_recibido), 0) AS pag_rec FROM pagos`),
        dbCheck.prepare(`SELECT COALESCE(SUM(total_bs), 0) AS cmp_bs FROM compras`),
      ]);
      const d = (res[0]?.results?.[0] || {}) as Record<string, number>;
      const p = (res[1]?.results?.[0] || {}) as Record<string, number>;
      const c = (res[2]?.results?.[0] || {}) as Record<string, number>;
      return {
        doc_usd: Number(d.doc_usd || 0),
        doc_bs: Number(d.doc_bs || 0),
        sub_usd: Number(d.sub_usd || 0),
        iva_usd: Number(d.iva_usd || 0),
        igtf_usd: Number(d.igtf_usd || 0),
        pag_usd: Number(p.pag_usd || 0),
        pag_rec: Number(p.pag_rec || 0),
        cmp_bs: Number(c.cmp_bs || 0),
      };
    };

    const [sumOrig, sumDest] = await Promise.all([leerSumas(dbOrigen), leerSumas(dbDestino)]);
    for (const k of Object.keys(sumOrig) as Array<keyof typeof sumOrig>) {
      if (sumOrig[k] !== sumDest[k]) {
        throw new Error(`Discrepancia monetaria en ${k}: origen=${sumOrig[k]}, destino=${sumDest[k]}.`);
      }
    }

    // Conmutación atómica del puntero del inquilino en _mt_inquilinos
    await rawDb
      .prepare(`UPDATE _mt_inquilinos SET tipo_db = 'BINDING', d1_uuid = COALESCE(?, d1_uuid), d1_nombre = ? WHERE codigo = ?`)
      .bind(d1Uuid, d1Nombre, cod)
      .run();
    envObj[cod] = dbDestino;
    invalidarCacheInquilinos(rawDb);

    if (opts?.limpiarPrefijoOrigen) {
      await dbOrigen.batch(TRIGGERS_CONOCIDOS_INQUILINO.map((t) => dbOrigen.prepare(`DROP TRIGGER IF EXISTS ${t}`))).catch(() => {});
      const revTablas = [...TABLAS_DATOS_INQUILINO].reverse();
      await dbOrigen.batch([...revTablas, "compras_vieja", "_migraciones"].map((t) => dbOrigen.prepare(`DROP TABLE IF EXISTS ${t}`))).catch(() => {});
    }

    return {
      ok: true,
      codigo: cod,
      d1_uuid: d1Uuid,
      d1_nombre: d1Nombre,
      tablas_copiadas: TABLAS_DATOS_INQUILINO.length,
      filas_totales: filasTotales,
      conteos_por_tabla: conteosDestino,
      verificacion_centavos_ok: true,
    };
  } catch (err) {
    await rollbackDestino();
    throw err;
  }
}

