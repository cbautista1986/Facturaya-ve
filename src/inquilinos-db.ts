// Submódulo de enrutamiento y aislamiento de bases D1 por inquilino (v7.0.0).
// Extraído de src/inquilinos.ts para facilitar mantenimiento y garantizar fallo seguro 503 en bases dedicadas.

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
  "pago_retencion_solo_bs",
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
  "auditoria_no_editar",
  "auditoria_no_borrar_reciente",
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
  "idx_pagos_ref_banco_unica",
  "idx_pagos_ref_global_unica",
  "idx_compra_factura",
  "idx_compra_factura_modo_tipo",
  "idx_compras_afectada",
  "idx_compras_modo_fecha",
  "idx_mov_producto",
  "idx_mov_documento",
  "idx_renglones_doc",
  "idx_doc_renglon_orden",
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

// Error tipado para fallo seguro 503 cuando una empresa con base D1 dedicada pierde su enlace/binding.
// Jamás se debe caer silenciosamente a tablas con prefijo en la base principal (evita tablas fantasma vacías).
export class ErrorBaseDedicadaNoDisponible extends Error {
  readonly codigo = "DB_DEDICADA_NO_DISPONIBLE";
  readonly inquilinoCodigo: string;
  readonly tipoDb: string;

  constructor(inquilinoCodigo: string, tipoDb: string) {
    super(
      `La base de datos dedicada de esta empresa (${inquilinoCodigo}) no está disponible temporalmente. Intenta en unos minutos o contacta a soporte.`
    );
    this.name = "ErrorBaseDedicadaNoDisponible";
    this.inquilinoCodigo = inquilinoCodigo;
    this.tipoDb = tipoDb;
  }
}

export function esTipoDbDedicada(tipoDb: unknown): boolean {
  const t = String(tipoDb ?? "").trim().toUpperCase();
  return t === "BINDING" || t === "CLOUDFLARE_API";
}

export function esErrorBaseDedicadaNoDisponible(err: unknown): err is ErrorBaseDedicadaNoDisponible {
  return err instanceof ErrorBaseDedicadaNoDisponible || (err as { codigo?: string } | null)?.codigo === "DB_DEDICADA_NO_DISPONIBLE";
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

// Variante segura v7.0.0: si el registro en _mt_inquilinos exige base dedicada (BINDING / CLOUDFLARE_API)
// y no existe el binding activo en `env`, lanza ErrorBaseDedicadaNoDisponible en vez de crear tablas fantasma en DB.
export function obtenerDbInquilinoSeguro(
  env: Record<string, unknown>,
  codigo: string,
  tipoDb?: string | null,
  d1Uuid?: string | null
): D1Database {
  const basePrincipal = env.DB as D1Database;
  if (!codigo || codigo === "principal") return basePrincipal;
  if (tieneBindingDedicado(env, codigo)) {
    return env[codigo] as D1Database;
  }
  const t = String(tipoDb ?? "").trim().toUpperCase();
  const exigeDedicada = esTipoDbDedicada(t) && (t === "CLOUDFLARE_API" || Boolean(String(d1Uuid ?? "").trim()));
  if (exigeDedicada) {
    throw new ErrorBaseDedicadaNoDisponible(codigo, t);
  }
  // En instalaciones locales/emulador sin UUID remoto, solo permitimos prefijo si explícitamente no es CLOUDFLARE_API ni posee d1_uuid.
  if (t === "CLOUDFLARE_API") {
    throw new ErrorBaseDedicadaNoDisponible(codigo, t);
  }
  return obtenerDbInquilino(env, codigo);
}
