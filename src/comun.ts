// Piezas compartidas por todos los módulos del servidor.
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { getCookie } from "hono/cookie";
import { sha256 } from "./seguridad";
import { tiene } from "./permisos";
import type { AlmacenR2 } from "./respaldos-r2";

export type Usuario = { id: number; nombre: string; email: string; rol: string; debe_cambiar_clave: number };
export type Env = {
  Bindings: {
    DB: D1Database;
    DB_DEMO?: D1Database;
    RESPALDOS_R2?: AlmacenR2;
    TURNSTILE_SITE_KEY?: string;
    TURNSTILE_SECRET_KEY?: string;
    TURNSTILE_HOSTNAMES?: string;
    MASTER_KEY?: string;
    MASTER_KEY_ANTERIOR?: string;
    CF_ACCOUNT_ID?: string;
    CF_API_TOKEN?: string;
    SUPER_ADMIN_EMAIL?: string;
    WHATSAPP_CONTACTO?: string;
    PRINCIPAL_D1_UUID?: string;
    MODO_PLAN_FREE?: string;
    PBKDF2_ITERACIONES?: string;
    CG_PAYLOAD_V2?: string;
    EMAIL_REMITENTE?: string;
    EMAIL_NOMBRE_PLATAFORMA?: string;
    ASSETS?: Fetcher;
  };
  Variables: { usuario: Usuario; rawDb?: D1Database; inquilinoCodigo?: string };
};
export type Ctx = Context<Env>;
export type Estado = 400 | 401 | 403 | 404 | 409 | 413 | 429 | 502 | 503;

export const RIF = /^[VEJGPC]-?\d{6,9}(-?\d)?$/;
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const ahora = () => Math.floor(Date.now() / 1000);
export const falla = (c: Ctx, estado: Estado, error: string) => c.json({ ok: false, error }, estado);
export const ip = (c: Ctx) => {
  const cfIp = c.req.header("CF-Connecting-IP")?.trim();
  if (cfIp) return cfIp;
  try {
    const host = new URL(c.req.url).hostname;
    if (host === "localhost" || host === "127.0.0.1" || host.endsWith(".run.app") || host.endsWith(".local")) {
      return c.req.header("X-Forwarded-For")?.split(",")[0]?.trim() || "local";
    }
  } catch {}
  return "local";
};
export class ErrorPayloadGrande extends Error {
  readonly status = 413 as const;
  constructor(mensaje = "La petición excede el tamaño máximo permitido.") {
    super(mensaje);
    this.name = "ErrorPayloadGrande";
  }
}

export const leerJson = async (c: Ctx, maxBytes = 262_144, mensajeLimite?: string) => {
  const len = Number(c.req.header("Content-Length") || 0);
  if (len > maxBytes) throw new ErrorPayloadGrande(mensajeLimite);
  const raw = await c.req.text().catch(() => "");
  if (!raw) return {} as Record<string, unknown>;
  if (new TextEncoder().encode(raw).length > maxBytes) throw new ErrorPayloadGrande(mensajeLimite);
  try {
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}) as Record<string, unknown>;
  } catch {
    return {} as Record<string, unknown>;
  }
};

/**
 * Lee el cuerpo de un Request o Response en streaming imponiendo un tope estricto de bytes,
 * incluso cuando falta o no coincide la cabecera Content-Length (ej. Transfer-Encoding: chunked).
 * Cancela inmediatamente el stream al superar maxBytes.
 */
export async function leerBytesLimitados(
  mensaje: Pick<Request | Response, "headers" | "body" | "arrayBuffer">,
  maxBytes: number
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; motivo: "TAMANO" | "LECTURA" }> {
  const lenHeader = Number(mensaje.headers.get("Content-Length") || 0);
  if (Number.isFinite(lenHeader) && lenHeader > maxBytes) {
    await mensaje.body?.cancel().catch(() => {});
    return { ok: false, motivo: "TAMANO" };
  }
  const body = mensaje.body;
  if (!body) {
    try {
      const ab = await mensaje.arrayBuffer();
      const bytes = new Uint8Array(ab);
      if (bytes.length > maxBytes) return { ok: false, motivo: "TAMANO" };
      return { ok: true, bytes };
    } catch {
      return { ok: false, motivo: "LECTURA" };
    }
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, motivo: "TAMANO" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, motivo: "LECTURA" };
  }
  const salida = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    salida.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: salida };
}

/**
 * Valida la aceptación expresa de Términos de Uso y Política de Privacidad:
 * - true: permitido y debe registrarse TERMINOS_ACEPTADOS en auditoría.
 * - undefined: permitido por compatibilidad con integraciones antiguas (NO registra TERMINOS_ACEPTADOS).
 * - cualquier otro valor (false, null, 0, "false", ""): rechazado con HTTP 400.
 */
export function validarAceptacionTerminos(valor: unknown): { ok: true; aceptado: boolean } | { ok: false } {
  if (valor === true) return { ok: true, aceptado: true };
  if (valor === undefined) return { ok: true, aceptado: false };
  return { ok: false };
}

/**
 * Convierte un indicador booleano recibido en JSON/formulario de forma estricta:
 * evita que cadenas como "false" o "0" pasen como verdaderas al usar Boolean(...).
 */
export function esFlagVerdadero(v: unknown): boolean {
  return v === true || v === 1 || v === "1" || v === "true" || v === "on";
}

export const texto = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
export const idParam = (c: Ctx) => { const n = Number(c.req.param("id")); return Number.isInteger(n) && n > 0 ? n : 0; };
export const comodin = (q: string) => q.replace(/[\\%_]/g, "\\$&"); // para búsquedas LIKE ... ESCAPE '\'
export const esUnico = (e: unknown) => String(e).includes("UNIQUE");
export const esForanea = (e: unknown) => String(e).includes("FOREIGN KEY");

// El dinero se guarda en centavos enteros (nunca decimales). La lectura de montos vive en public/dinero.js (misma regla en servidor y navegador).
export { aCentavos } from "../public/dinero.js";

export async function auditar(c: Ctx, usuarioId: number | null, accion: string, detalle = "", db?: D1Database) {
  await (db || c.env.DB).prepare(`INSERT INTO auditoria (usuario_id, accion, detalle, ip) VALUES (?, ?, ?, ?)`)
    .bind(usuarioId, accion, detalle.slice(0, 300), ip(c)).run();
}

/** Registra una acción global de plataforma (Súper Admin) siempre en la BD principal (rawDb), nunca en la BD del cliente en vista. */
export async function auditarPlataforma(c: Ctx, accion: string, detalle = "") {
  const rawDb = c.get("rawDb") || c.env.DB;
  const u = c.get("usuario");
  let uid: number | null = u?.id ?? null;
  if (rawDb !== c.env.DB && u?.email) {
    const row = await rawDb
      .prepare(`SELECT id FROM usuarios WHERE lower(email) = ? LIMIT 1`)
      .bind(u.email.trim().toLowerCase())
      .first<{ id: number }>()
      .catch(() => null);
    uid = row?.id ?? null;
  }
  await auditar(c, uid, accion, detalle, rawDb).catch(() => {});
}

export async function usuarioActual(c: Ctx) {
  const token = getCookie(c, "sid");
  if (!token) return null;
  return c.env.DB.prepare(
    `SELECT u.id, u.nombre, u.email, u.rol, u.debe_cambiar_clave FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id
     WHERE s.token_hash = ? AND s.expira_en > ? AND u.activo = 1`
  ).bind(await sha256(token), ahora()).first<Usuario>();
}

// Úsalo en cada módulo nuevo: router.use("*", requiereSesion)
export const requiereSesion = createMiddleware<Env>(async (c, next) => {
  if (c.get("usuario")) return next(); // ya la comprobó el control central de permisos (index.ts)
  const u = await usuarioActual(c);
  if (!u) return falla(c, 401, "Inicia sesión para continuar.");
  c.set("usuario", u);
  await next();
});

// Teléfonos: la persona escribe como quiera y se guarda siempre igual: código de país + número, sin "+" ni espacios
// (así sirve directo para https://wa.me/584141234567). Devuelve null si está vacío o { error } si no se entiende.
const MSG_VE = "Un celular venezolano tiene 10 dígitos y empieza por 4 (ejemplo: 0414-1234567).";
const MSG_OTRO = "No reconozco ese número. Escríbelo como 0414-1234567, o con + y el código del país (ejemplo: +1 305 555 1234).";
export function normalizarWhatsapp(v: unknown): string | null | { error: string } {
  const t = String(v ?? "").trim();
  if (!t) return null;
  let d = t.replace(/\D/g, "");
  const conCodigo = t.startsWith("+") || d.startsWith("00");
  if (d.startsWith("00")) d = d.slice(2);
  if (conCodigo) { if (d.startsWith("580")) d = "58" + d.slice(3); } // +58 0414…: ese 0 sobra
  else if (d.startsWith("0")) d = "58" + d.replace(/^0+/, "");
  else if (d.length === 10 && d[0] === "4") d = "58" + d;
  const venezolano = d.startsWith("58");
  if (venezolano && !/^584\d{9}$/.test(d)) return { error: MSG_VE };
  if (!/^\d{8,15}$/.test(d) || d.startsWith("0") || (!conCodigo && !venezolano)) return { error: MSG_OTRO };
  return d;
}

// ---- Fechas, modo de trabajo y reglas fiscales vigentes
export const fechaCaracas = (d = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas", year: "numeric", month: "2-digit", day: "2-digit" }).format(d); // 2026-10-19

export async function modoActual(db: D1Database): Promise<"PRACTICA" | "REAL"> {
  const f = await db.prepare(`SELECT valor FROM ajustes WHERE clave = 'modo'`).first<{ valor: string }>();
  return f?.valor === "REAL" ? "REAL" : "PRACTICA";
}

// Reglas fiscales (IVA permitido, leyendas, validez...) vigentes en una fecha. Ver tabla parametros_fiscales.
export async function parametrosVigentes(db: D1Database, fecha: string) {
  const { results } = await db.prepare(
    `SELECT p.clave, p.valor FROM parametros_fiscales p
     WHERE p.vigente_desde = (SELECT MAX(q.vigente_desde) FROM parametros_fiscales q WHERE q.clave = p.clave AND q.vigente_desde <= ?)`
  ).bind(fecha).all<{ clave: string; valor: string }>();
  return Object.fromEntries(results.map((r) => [r.clave, r.valor])) as Record<string, string>;
}

export const requiereAdmin = createMiddleware<Env>(async (c, next) => {
  const u = c.get("usuario");
  if (!tiene(u.rol, "admin", u.email, c.env as unknown as Record<string, unknown>)) return falla(c, 403, "Solo el administrador puede hacer esto.");
  await next();
});

export const masDias = (iso: string, dias: number) => {
  const f = new Date(`${iso}T12:00:00Z`); f.setUTCDate(f.getUTCDate() + dias);
  return f.toISOString().slice(0, 10);
};

// Pagos vigentes de un documento "d" (más abonos al presupuesto de origen y notas de crédito emitidas sobre la factura).
export const PAGADO = `((SELECT COALESCE(SUM(p.monto_usd), 0) FROM pagos p WHERE p.estado = 'VIGENTE' AND (p.documento_id = d.id OR p.documento_id = d.presupuesto_id)) + (SELECT COALESCE(SUM(nc.total_usd), 0) FROM documentos nc WHERE nc.factura_afectada_id = d.id AND nc.es_nota_credito = 1 AND nc.estado = 'EMITIDO'))`;
