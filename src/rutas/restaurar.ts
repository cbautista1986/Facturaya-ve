// Módulo RESTAURAR RESPALDO (Fase 7.2): /api/sistema/restaurar/*  (solo el administrador, ya lo exige permisos.ts).
//
// REGLAS (por qué es así):
//  1. Solo se restaura en un sistema RECIÉN INSTALADO Y VACÍO. Nunca se mezcla con datos existentes ni se sobrescribe nada.
//  2. Los candados contables (facturas, pagos, compras y movimientos reales no se editan ni se borran) NO se apagan jamás. Los datos se cargan
//     como «práctica» (donde los candados no aplican), se verifican por completo y SOLO AL FINAL, en una sola operación, se pasan a «real».
//     Si algo falla antes de ese paso se puede cancelar y todo se limpia (el sistema queda como estaba).
//  3. Mientras dura la restauración nadie más puede guardar nada (el control central devuelve 423).
//  4. Cada tabla nueva del sistema debe figurar en PLAN o en NO_RESTAURAR: si no, la restauración se niega (así nunca se pierden datos en silencio).
import { Hono } from "hono";
import { calcular } from "../../public/dinero.js";
import { sha256LoteCanonical } from "../../public/restaurar-nucleo.js";
import { verificarHmacDigestRespaldo, verificarHmacLotesRespaldo, verificarHmacRespaldo } from "../cifrado";
import { auditar, falla, leerJson, modoActual, requiereAdmin, requiereSesion, type Ctx, type Env } from "../comun";
import { asegurarTablasMultiTenant, buscarDuenioCorreoDirectorio, prefijoTablaDeCodigo, registrarCorreoDirectorio, tieneBindingDedicado } from "../inquilinos";
import { claveTemporal, hashClave, sha256, verificarClave } from "../seguridad";
import { esSuperAdmin, listaSuperAdminEmails } from "../permisos";

export const restaurar = new Hono<Env>();
restaurar.use("*", requiereSesion, requiereAdmin);
type Fila = Record<string, any>;
type Plan = { tabla: string; tipo: "usuarios" | "singleton" | "ajustes" | "upsert" | "insertar" | "auditoria"; modo?: boolean; usuarios?: string[]; sumas?: string[] };
// El ORDEN importa (primero lo que otros necesitan: clientes antes que documentos, documentos antes que pagos...)
export const PLAN: Plan[] = [
  { tabla: "usuarios", tipo: "usuarios" },
  { tabla: "perfil_emisor", tipo: "singleton" },
  { tabla: "ajustes", tipo: "ajustes" },
  { tabla: "contadores", tipo: "upsert" },
  { tabla: "metodos_cobro", tipo: "upsert" },
  { tabla: "medio_historial", tipo: "insertar", usuarios: ["cambiado_por"] },
  { tabla: "clientes", tipo: "insertar" },
  { tabla: "proveedores", tipo: "insertar" },
  { tabla: "catalogo", tipo: "insertar" },
  { tabla: "documentos", tipo: "insertar", modo: true, usuarios: ["creado_por", "anulado_por"], sumas: ["total_usd", "total_bs"] },
  { tabla: "control_fiscal_historial", tipo: "insertar", usuarios: ["corregido_por"] },
  { tabla: "documento_renglones", tipo: "insertar", sumas: ["monto_usd", "monto_bs"] },
  { tabla: "documento_impuestos", tipo: "insertar", sumas: ["base_bs", "iva_bs"] },
  { tabla: "guias_despacho", tipo: "insertar", modo: true, usuarios: ["creado_por", "anulado_por"] },
  { tabla: "contingencia_documentos", tipo: "insertar", modo: true, usuarios: ["creado_por", "anulado_por"] },
  { tabla: "compras", tipo: "insertar", modo: true, usuarios: ["registrado_por", "anulado_por"], sumas: ["total_usd"] },
  { tabla: "compra_impuestos", tipo: "insertar" },
  { tabla: "retenciones_compras", tipo: "insertar", modo: true, usuarios: ["creado_por", "anulado_por"] },
  { tabla: "movimientos_stock", tipo: "insertar", modo: true, usuarios: ["creado_por"], sumas: ["cantidad_milli", "valor_usd"] },
  { tabla: "pagos", tipo: "insertar", modo: true, usuarios: ["registrado_por", "anulado_por"], sumas: ["monto_usd"] },
  { tabla: "auditoria", tipo: "auditoria", usuarios: ["usuario_id"] },
];
// Tablas que se exportan pero NO se restauran porque las maneja el código (migraciones), se deduplican automáticamente o son temporales
export const NO_RESTAURAR = ["_migraciones", "sesiones", "intentos_login", "verificaciones", "parametros_fiscales", "integraciones", "emisor_logos", "correo_envios", "imprenta_envios", "imprenta_plan_recargas"]; // integraciones = claves de la imprenta; correo_envios/imprenta_* = historial operativo de entregas y lotes
const VACIO_SI = ["clientes", "proveedores", "catalogo", "documentos", "guias_despacho", "contingencia_documentos", "pagos", "compras", "movimientos_stock"]; // sin una sola fila
const MAX_LOTE = 100;
const nombreValido = (t: string) => /^[a-z_]+$/.test(t);

// Sumas de control (las usa el respaldo al exportar y la verificación final)
export function calcularSumas(datos: Record<string, Fila[]>) {
  const s: Record<string, Record<string, number>> = {};
  for (const p of PLAN) if (p.sumas) { s[p.tabla] = {}; for (const col of p.sumas) s[p.tabla][col] = (datos[p.tabla] ?? []).reduce((a, f) => a + (Number(f[col]) || 0), 0); }
  return s;
}

const leerEstado = async (db: D1Database) => {
  const r = await db.prepare(`SELECT valor FROM ajustes WHERE clave = 'restauracion'`).first<{ valor: string }>();
  return r ? (JSON.parse(r.valor) as Fila) : null;
};

// Micro-caché en memoria por isolate (15s) para evitar consultar `ajustes` en cada petición mutante normal (v5.6 · Sección 9.3).
const CACHE_RESTAURACION_TTL_MS = 15_000;
const cacheRestauracion = new WeakMap<D1Database, { ts: number; enCurso: boolean }>();

export function invalidarCacheRestauracion(db?: D1Database) {
  if (db) cacheRestauracion.delete(db);
}

export async function estaRestaurandoCacheado(db: D1Database): Promise<boolean> {
  const ahoraMs = Date.now();
  const c = cacheRestauracion.get(db);
  if (c && ahoraMs - c.ts < CACHE_RESTAURACION_TTL_MS) return c.enCurso;
  const enCurso = Boolean(await db.prepare(`SELECT 1 FROM ajustes WHERE clave = 'restauracion'`).first().catch(() => null));
  cacheRestauracion.set(db, { ts: ahoraMs, enCurso });
  return enCurso;
}

// Tope máximo configurable para el tamaño descomprimido de un respaldo .json.gz (v5.7 · 3.7)
// Protege al Worker frente a zip-bombs o archivos manipulados que agoten la memoria del isolate.
export const MAX_BYTES_RESPALDO_DESCOMPRIMIDO_DEFECTO = 50 * 1024 * 1024; // 50 MB

export class ErrorRespaldoTamano extends Error {
  readonly code = "RESPALDO_DEMASIADO_GRANDE";
  readonly status = 413;
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "ErrorRespaldoTamano";
  }
}

export class ErrorRespaldoFirma extends Error {
  readonly code = "FIRMA_RESPALDO_INVALIDA";
  readonly status = 400;
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "ErrorRespaldoFirma";
  }
}

export function resolverMaxBytesRespaldo(env?: Record<string, unknown>, maxBytes?: number): number {
  if (typeof maxBytes === "number" && Number.isFinite(maxBytes) && maxBytes > 0) {
    return Math.trunc(maxBytes);
  }
  const mbEnv = Number(env?.MAX_BYTES_RESPALDO_MB);
  if (Number.isFinite(mbEnv) && mbEnv >= 1 && mbEnv <= 512) {
    return Math.round(mbEnv * 1024 * 1024);
  }
  return MAX_BYTES_RESPALDO_DESCOMPRIMIDO_DEFECTO;
}

// Verifica la firma HMAC (v2 con SHA-256 real de `datos` si existe, o v1) de un respaldo completo
// ANTES de tocar cualquier fila en la base de datos (v5.7 · 3.7).
export async function verificarIntegridadRespaldo(
  respaldo: Fila,
  envObj?: Record<string, unknown>,
  opts?: { permitirSinFirma?: boolean }
): Promise<
  | { ok: true; modo_origen: "REAL" | "PRACTICA"; version: number; firmado: boolean; algoritmo: "hmac:v2" | "hmac:v1" | "sin_firma" }
  | { ok: false; codigo: "FORMATO_INVALIDO" | "FIRMA_INVALIDA" | "DIGEST_INVALIDO"; error: string }
> {
  if (!respaldo || typeof respaldo !== "object") {
    return { ok: false, codigo: "FORMATO_INVALIDO", error: "El archivo no contiene un objeto JSON de respaldo válido." };
  }
  // Si es un envoltorio maestro de R2 (`respaldo-maestro-facturaya`), verificar cada negocio contenido
  if (respaldo.formato === "respaldo-maestro-facturaya" && respaldo.negocios && typeof respaldo.negocios === "object") {
    const entradas = Object.values(respaldo.negocios as Record<string, Fila>);
    if (!entradas.length) {
      return { ok: false, codigo: "FORMATO_INVALIDO", error: "El respaldo maestro no contiene negocios válidos." };
    }
    let ultimoOk: { modo_origen: "REAL" | "PRACTICA"; version: number; firmado: boolean; algoritmo: "hmac:v2" | "hmac:v1" | "sin_firma" } = {
      modo_origen: "PRACTICA",
      version: 2,
      firmado: false,
      algoritmo: "sin_firma",
    };
    for (const neg of entradas) {
      const rNeg = await verificarIntegridadRespaldo(neg, envObj, opts);
      if (!rNeg.ok) return rNeg;
      ultimoOk = rNeg;
    }
    return { ok: true, ...ultimoOk };
  }

  const version = Number(respaldo.version);
  if (![1, 2].includes(version) || typeof respaldo.conteos !== "object" || typeof respaldo.sumas !== "object") {
    return { ok: false, codigo: "FORMATO_INVALIDO", error: "El archivo no parece un respaldo válido de FacturaYa." };
  }
  const modoOrigen: "REAL" | "PRACTICA" = respaldo.modo_origen === "REAL" ? "REAL" : "PRACTICA";
  const firmaRecibida = typeof respaldo.firma_hmac === "string" ? respaldo.firma_hmac.trim() : "";
  const firmaLegada = firmaRecibida.startsWith("hmac:v1:def:");

  if (!firmaRecibida || firmaLegada) {
    if (opts?.permitirSinFirma) {
      return { ok: true, modo_origen: modoOrigen, version, firmado: false, algoritmo: "sin_firma" };
    }
    return {
      ok: false,
      codigo: "FIRMA_INVALIDA",
      error: "El respaldo no posee una firma criptográfica HMAC válida; se rechaza antes de aplicar cambios.",
    };
  }

  if (firmaRecibida.startsWith("hmac:v2:")) {
    const shaDeclarado = typeof respaldo.sha256_datos === "string" ? respaldo.sha256_datos.trim().toLowerCase() : "";
    if (!/^[0-9a-f]{64}$/.test(shaDeclarado)) {
      return { ok: false, codigo: "DIGEST_INVALIDO", error: "El respaldo v2 no incluye una huella SHA-256 válida de sus datos." };
    }
    if (respaldo.datos && typeof respaldo.datos === "object") {
      const digestBuf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(respaldo.datos)));
      const shaCalculado = [...new Uint8Array(digestBuf)].map((b) => b.toString(16).padStart(2, "0")).join("");
      if (shaCalculado !== shaDeclarado) {
        return {
          ok: false,
          codigo: "DIGEST_INVALIDO",
          error: "El contenido del respaldo fue alterado: la huella SHA-256 de los datos no coincide.",
        };
      }
    }
    const okV2 = await verificarHmacDigestRespaldo(firmaRecibida, modoOrigen, shaDeclarado, respaldo.conteos, respaldo.sumas, envObj);
    if (!okV2) {
      return {
        ok: false,
        codigo: "FIRMA_INVALIDA",
        error: "La firma criptográfica HMAC v2 del respaldo no es válida, fue alterada o corresponde a otra llave maestra.",
      };
    }
    return { ok: true, modo_origen: modoOrigen, version, firmado: true, algoritmo: "hmac:v2" };
  }

  const okV1 = await verificarHmacRespaldo(
    firmaRecibida,
    modoOrigen,
    respaldo.conteos,
    respaldo.sumas,
    envObj,
    typeof respaldo.huella === "string" ? respaldo.huella : undefined
  );
  if (!okV1) {
    return {
      ok: false,
      codigo: "FIRMA_INVALIDA",
      error: "La firma criptográfica HMAC del respaldo no es válida, fue alterada o corresponde a otra llave maestra.",
    };
  }
  return { ok: true, modo_origen: modoOrigen, version, firmado: true, algoritmo: "hmac:v1" };
}

// Descomprime respaldos .json.gz (formato v2) o lee respaldos .json legados (formato v1) de forma transparente,
// aplicando un tope estricto de bytes descomprimidos durante el streaming para mitigar zip-bombs (v5.7 · 3.7).
export async function leerRespaldoCualquierFormato(
  entrada: Uint8Array | ArrayBuffer | string,
  opts?: { maxBytes?: number; env?: Record<string, unknown>; verificarFirma?: boolean; permitirSinFirma?: boolean }
): Promise<Fila> {
  const maxBytes = resolverMaxBytesRespaldo(opts?.env, opts?.maxBytes);
  let parsed: Fila;

  if (typeof entrada === "string") {
    const tam = new TextEncoder().encode(entrada).byteLength;
    if (tam > maxBytes) {
      throw new ErrorRespaldoTamano(
        `El respaldo supera el límite máximo permitido (${(maxBytes / (1024 * 1024)).toFixed(1)} MB).`
      );
    }
    parsed = JSON.parse(entrada) as Fila;
  } else {
    const bytes = entrada instanceof Uint8Array ? entrada : new Uint8Array(entrada);
    const esGzip = bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
    if (!esGzip) {
      if (bytes.byteLength > maxBytes) {
        throw new ErrorRespaldoTamano(
          `El respaldo supera el límite máximo permitido (${(maxBytes / (1024 * 1024)).toFixed(1)} MB).`
        );
      }
      parsed = JSON.parse(new TextDecoder().decode(bytes)) as Fila;
    } else {
      const ds = new DecompressionStream("gzip");
      const writer = ds.writable.getWriter();
      const copia = new Uint8Array(bytes.byteLength);
      copia.set(bytes);
      const writeP = writer.write(copia).then(() => writer.close()).catch(() => {});
      const chunks: Uint8Array[] = [];
      let total = 0;
      const reader = ds.readable.getReader();
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value?.byteLength) {
            total += value.byteLength;
            if (total > maxBytes) {
              await reader.cancel().catch(() => {});
              await writer.abort(new Error("RESPALDO_DEMASIADO_GRANDE")).catch(() => {});
              throw new ErrorRespaldoTamano(
                `El respaldo descomprimido supera el límite máximo permitido (${(maxBytes / (1024 * 1024)).toFixed(1)} MB).`
              );
            }
            chunks.push(value);
          }
        }
      } finally {
        await writeP;
      }
      const out = new Uint8Array(total);
      let pos = 0;
      for (const ch of chunks) {
        out.set(ch, pos);
        pos += ch.byteLength;
      }
      parsed = JSON.parse(new TextDecoder().decode(out)) as Fila;
    }
  }

  if (opts?.verificarFirma) {
    const ver = await verificarIntegridadRespaldo(parsed, opts.env, { permitirSinFirma: opts.permitirSinFirma });
    if (!ver.ok) throw new ErrorRespaldoFirma(ver.error);
  }
  return parsed;
}

const guardarEstado = (db: D1Database, e: Fila) => db.prepare(`INSERT INTO ajustes (clave, valor) VALUES ('restauracion', ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor`).bind(JSON.stringify(e));
const n = async (db: D1Database, t: string) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>())?.n ?? 0;

function prefijoActivo(c: Ctx): string {
  const cod = c.get("inquilinoCodigo") || "principal";
  if (cod === "principal") return "";
  if (tieneBindingDedicado(c.env as unknown as Record<string, unknown>, cod)) return "";
  return prefijoTablaDeCodigo(cod);
}

// ¿Puede restaurarse aquí? Devuelve las razones por las que NO.
async function razonesNo(db: D1Database, prefijo = ""): Promise<string[]> {
  const r: string[] = [];
  if (await leerEstado(db)) r.push("Ya hay una restauración en curso.");
  for (const t of VACIO_SI) { const c = await n(db, t); if (c > 0) r.push(`El sistema ya tiene datos (${t}: ${c}). Solo se restaura en un sistema vacío.`); }
  const cont = await db.prepare(`SELECT COALESCE(SUM(valor), 0) AS s FROM contadores`).first<{ s: number }>();
  if ((cont?.s ?? 0) > 0) r.push("El sistema ya numeró documentos.");
  const { results } = await db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE '_mt_%'`).all<{ name: string }>();
  const conocidas = new Set([...PLAN.map((p) => p.tabla), ...NO_RESTAURAR]);
  const raras = results
    .map((x) => x.name)
    .filter((t) => {
      if (prefijo) return t.startsWith(prefijo) && !conocidas.has(t.slice(prefijo.length));
      return !conocidas.has(t) && !/^(?:t|db)\d+_/.test(t);
    });
  if (raras.length) r.push(`Este sistema tiene tablas que el restaurador no conoce (${raras.join(", ")}): hay que actualizarlo antes de restaurar.`);
  return r;
}

restaurar.get("/plan", (c) => c.json({ ok: true, orden: PLAN.map((p) => ({ tabla: p.tabla, tipo: p.tipo, sumas: p.sumas ?? [], modo: !!p.modo })), max_lote: MAX_LOTE, max_bytes_descomprimido: resolverMaxBytesRespaldo(c.env as unknown as Record<string, unknown>) }));

// Validar y descomprimir un archivo .json.gz o .json en servidor aplicando límite de tamaño descomprimido + HMAC (v5.7 · 3.7)
// SOLO LECTURA: jamás modifica la base de datos.
restaurar.post("/validar-archivo", async (c) => {
  const envObj = c.env as unknown as Record<string, unknown>;
  const yo = c.get("usuario");
  const maxBytes = resolverMaxBytesRespaldo(envObj);
  const buf = await c.req.arrayBuffer();
  if (!buf.byteLength) return falla(c, 400, "No se recibió ningún archivo de respaldo.");
  if (buf.byteLength > maxBytes) {
    return c.json({ ok: false, codigo: "RESPALDO_DEMASIADO_GRANDE", error: `El archivo supera el límite máximo permitido (${(maxBytes / (1024 * 1024)).toFixed(1)} MB).` }, 413);
  }
  try {
    const respaldo = await leerRespaldoCualquierFormato(buf, {
      env: envObj,
      maxBytes,
      verificarFirma: true,
      permitirSinFirma: esSuperAdmin(yo.rol, yo.email, envObj),
    });
    const ver = await verificarIntegridadRespaldo(respaldo, envObj, {
      permitirSinFirma: esSuperAdmin(yo.rol, yo.email, envObj),
    });
    if (!ver.ok) return c.json({ ok: false, codigo: ver.codigo, error: ver.error }, 400);
    return c.json({
      ok: true,
      version: ver.version,
      modo_origen: ver.modo_origen,
      firmado: ver.firmado,
      algoritmo: ver.algoritmo,
      formato: respaldo.formato ?? "respaldo-negocio",
    });
  } catch (e) {
    if (e instanceof ErrorRespaldoTamano) {
      return c.json({ ok: false, codigo: e.code, error: e.message }, 413);
    }
    if (e instanceof ErrorRespaldoFirma) {
      return c.json({ ok: false, codigo: e.code, error: e.message }, 400);
    }
    return falla(c, 400, "No se pudo leer o descomprimir el archivo de respaldo.");
  }
});

restaurar.get("/estado", async (c) => {
  const e = await leerEstado(c.env.DB), razones = e ? [] : await razonesNo(c.env.DB, prefijoActivo(c));
  return c.json({ ok: true, en_curso: !!e, progreso: e ? { desde: e.desde, cargadas: e.cargadas, conteos: e.conteos } : null, vacio: !e && razones.length === 0, razones });
});

// 1) Iniciar: comprueba que el sistema esté vacío, guarda cómo estaba y bloquea las escrituras de los demás
restaurar.post("/iniciar", async (c) => {
  const db = c.env.DB, yo = c.get("usuario"), b = await leerJson(c, 2_097_152);
  const envObj = c.env as unknown as Record<string, unknown>;
  if (b.__demasiadoGrande) return falla(c, 413, "El manifiesto de respaldo es demasiado grande.");
  const u = await db.prepare(`SELECT password_hash FROM usuarios WHERE id = ?`).bind(yo.id).first<{ password_hash: string }>();
  if (!u || !(await verificarClave(String(b.clave ?? ""), u.password_hash, envObj))) return falla(c, 400, "La contraseña no es correcta.");
  const razones = await razonesNo(db, prefijoActivo(c));
  if (razones.length) return falla(c, 409, razones[0]);
  const m = b.manifiesto as Fila | undefined;
  if (!m || typeof m !== "object" || ![1, 2].includes(Number(m.version)) || typeof m.conteos !== "object" || typeof m.sumas !== "object") return falla(c, 400, "El archivo no parece un respaldo de este sistema.");
  const modoOrigen = m.modo_origen === "REAL" ? "REAL" : "PRACTICA";
  const esSuper = esSuperAdmin(yo.rol, yo.email, envObj);
  // v4.2.1 + v5.6: soporta tanto firma legada hmac:v1:<kid>:<hex> como firma streaming hmac:v2:<kid>:<hex> (SHA-256 de datos).
  const firmaRecibida = typeof m.firma_hmac === "string" ? m.firma_hmac.trim() : "";
  const firmaLegada = firmaRecibida.startsWith("hmac:v1:def:"); // v4.1: firmada con una semilla pública, no prueba nada -> se trata como respaldo sin firma
  let algoritmoFirma: string = "sin_firma";
  if (firmaRecibida && !firmaLegada) {
    const sha256Datos = typeof m.sha256_datos === "string" ? m.sha256_datos : typeof m.huella === "string" ? m.huella : "";
    const okFirma = firmaRecibida.startsWith("hmac:v2:")
      ? await verificarHmacDigestRespaldo(firmaRecibida, modoOrigen, sha256Datos, m.conteos, m.sumas, envObj)
      : await verificarHmacRespaldo(
          firmaRecibida,
          modoOrigen,
          m.conteos,
          m.sumas,
          envObj,
          typeof m.huella === "string" ? m.huella : undefined
        );
    if (!okFirma) return falla(c, 400, "La firma criptográfica HMAC del respaldo no es válida, fue alterada o se firmó con otra llave maestra.");
    algoritmoFirma = firmaRecibida.startsWith("hmac:v2:") ? "hmac:v2" : "hmac:v1";
  } else if (!esSuper) {
    return falla(c, 403, "Este respaldo no está firmado. Por seguridad solo el Súper Admin puede restaurar respaldos sin firma; descarga uno nuevo con MASTER_KEY configurada.");
  }
  // H-02: restaurar un respaldo EN VIVO (REAL) queda restringido exclusivamente al Súper Admin.
  if (modoOrigen === "REAL" && !esSuper) {
    return falla(c, 403, "Por seguridad, restaurar respaldos EN VIVO (REAL) solo está permitido para el Súper Admin.");
  }
  // H-02: firma criptográfica por lote (hmac-lotes:v1 + lotes_hashes SHA-256).
  // Respaldos legados sin firma_lotes_hmac solo pueden restaurarse por el Súper Admin.
  const firmaLotes = typeof m.firma_lotes_hmac === "string" ? m.firma_lotes_hmac.trim() : "";
  let lotesHashesValidados: Record<string, string[]> | null = null;
  if (firmaLotes) {
    const lh = m.lotes_hashes;
    if (!lh || typeof lh !== "object" || Array.isArray(lh)) {
      return falla(c, 400, "El manifiesto no contiene los hashes por lote requeridos.");
    }
    const tablasValidas = new Set(PLAN.map((p) => p.tabla));
    const limpio: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(lh as Record<string, unknown>)) {
      if (!tablasValidas.has(k) || !Array.isArray(v) || !v.every((h) => typeof h === "string" && /^[0-9a-f]{64}$/.test(h))) {
        return falla(c, 400, "Los hashes por lote del manifiesto no son válidos.");
      }
      limpio[k] = v as string[];
    }
    const okLotes = await verificarHmacLotesRespaldo(firmaLotes, modoOrigen, limpio, m.conteos, m.sumas, envObj);
    if (!okLotes) {
      return falla(c, 400, "La firma HMAC por lotes del respaldo no es válida, fue alterada o corresponde a otra llave maestra.");
    }
    lotesHashesValidados = limpio;
    algoritmoFirma = `${algoritmoFirma}+hmac-lotes:v1`;
  } else if (!esSuper) {
    return falla(c, 403, "Este respaldo es de una versión anterior sin verificación criptográfica por lote. Por seguridad solo el Súper Admin puede restaurarlo; descarga un respaldo nuevo.");
  }
  // Se guarda cómo estaba lo pequeño que la restauración reemplaza, por si hay que cancelar
  const previo = { perfil: await db.prepare(`SELECT * FROM perfil_emisor WHERE id = 1`).first(), ajustes: (await db.prepare(`SELECT * FROM ajustes`).all()).results,
    contadores: (await db.prepare(`SELECT * FROM contadores`).all()).results, metodos: (await db.prepare(`SELECT * FROM metodos_cobro`).all()).results,
    auditoria_max: (await db.prepare(`SELECT COALESCE(MAX(id), 0) AS m FROM auditoria`).first<{ m: number }>())?.m ?? 0,
    medio_historial_max: (await db.prepare(`SELECT COALESCE(MAX(id), 0) AS m FROM medio_historial`).first<{ m: number }>())?.m ?? 0,
    usuarios_max: (await db.prepare(`SELECT COALESCE(MAX(id), 0) AS m FROM usuarios`).first<{ m: number }>())?.m ?? 0,
    auditoria_n: await n(db, "auditoria") };
  await db.batch([
    db.prepare(`INSERT INTO ajustes (clave, valor) VALUES ('restauracion_previo', ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor`).bind(JSON.stringify(previo)),
    db.prepare(`INSERT INTO ajustes (clave, valor) VALUES ('restauracion_usuarios', '{}') ON CONFLICT(clave) DO UPDATE SET valor = '{}'`),
    guardarEstado(db, {
      desde: new Date().toISOString(),
      por: yo.id,
      version: Number(m.version),
      modo_origen: modoOrigen,
      conteos: m.conteos,
      sumas: m.sumas,
      cargadas: {},
      algoritmo_firma: algoritmoFirma,
      lotes_hashes: lotesHashesValidados,
      lotes_recibidos: {},
      huella: typeof m.huella === "string" ? m.huella.slice(0, 64) : null,
    }),
  ]);
  invalidarCacheRestauracion(db);
  await auditar(c, yo.id, "RESTAURAR_INICIO", `${modoOrigen} v${m.version} · actor=${yo.email} · firma=${algoritmoFirma}`);
  // El registro de «inicio» es de esta restauración, no del respaldo: el punto de partida para contar y para cancelar se fija DESPUÉS de anotarlo (así queda constancia aunque se cancele)
  previo.auditoria_max = (await db.prepare(`SELECT COALESCE(MAX(id), 0) AS m FROM auditoria`).first<{ m: number }>())?.m ?? 0;
  previo.auditoria_n = await n(db, "auditoria");
  await db.prepare(`UPDATE ajustes SET valor = ? WHERE clave = 'restauracion_previo'`).bind(JSON.stringify(previo)).run();
  return c.json({ ok: true, lotes_verificados: Boolean(lotesHashesValidados) });
});

const columnasDe = async (db: D1Database, t: string) => new Set(((await db.prepare(`PRAGMA table_info(${t})`).all()).results as Fila[]).map((x) => String(x.name)));
const mapaUsuarios = async (db: D1Database) => JSON.parse((await db.prepare(`SELECT valor FROM ajustes WHERE clave = 'restauracion_usuarios'`).first<{ valor: string }>())?.valor ?? "{}") as Record<string, number>;

// 2) Cargar un lote de filas de una tabla (hasta 100). Las filas no se creen: cada columna se comprueba contra la tabla real.
restaurar.post("/lote", async (c) => {
  const db = c.env.DB, rawDb = c.get("rawDb") || db, inqCod = c.get("inquilinoCodigo") || "principal", yo = c.get("usuario"), b = await leerJson(c, 2_097_152), e = await leerEstado(db);
  if (b.__demasiadoGrande) return falla(c, 413, "El lote de respaldo excede los 2 MB permitidos.");
  if (!e) return falla(c, 409, "No hay una restauración iniciada.");
  const plan = PLAN.find((p) => p.tabla === b.tabla);
  if (!plan || !nombreValido(plan.tabla)) return falla(c, 400, "Tabla desconocida.");
  const filas = b.filas;
  if (!Array.isArray(filas) || !filas.length || filas.length > MAX_LOTE) return falla(c, 400, `Cada lote lleva de 1 a ${MAX_LOTE} filas.`);
  const t = plan.tabla;
  // H-02: si el manifiesto trae hashes SHA-256 por lote firmados con HMAC, validar índice, unicidad y hash ANTES de tocar la BD.
  let loteIdxValidado: number | null = null;
  if (e.lotes_hashes && typeof e.lotes_hashes === "object") {
    const esperados = (e.lotes_hashes as Record<string, string[]>)[t];
    if (!Array.isArray(esperados) || !esperados.length) {
      return falla(c, 400, `La tabla ${t} no estaba autorizada en el manifiesto firmado.`);
    }
    const idx = b.lote_idx;
    if (typeof idx !== "number" || !Number.isInteger(idx) || idx < 0 || idx >= esperados.length) {
      return falla(c, 400, `Índice de lote inválido para ${t}.`);
    }
    const recibidos = ((e.lotes_recibidos as Record<string, number[]> | undefined)?.[t] ?? []);
    if (recibidos.includes(idx)) {
      return falla(c, 400, `El lote ${idx} de ${t} ya fue cargado anteriormente (duplicado rechazado).`);
    }
    const hashReal = await sha256LoteCanonical(t, filas);
    if (hashReal !== esperados[idx]) {
      return falla(c, 400, `El lote ${idx} de ${t} no coincide con su huella SHA-256 firmada (datos alterados).`);
    }
    loteIdxValidado = idx;
  }
  const cols = await columnasDe(db, plan.tabla), mapa = await mapaUsuarios(db);
  const remapUsuario = (v: unknown) => (v == null ? null : (mapa[String(v)] ?? yo.id));
  const sentencias: D1PreparedStatement[] = [];
  const nuevosUsuarios: number[] = [];
  const nuevosCorreos: string[] = [];
  const envObj = c.env as unknown as Record<string, unknown>;
  if (plan.tipo === "usuarios") {
    await asegurarTablasMultiTenant(rawDb);
    // H-01: pre-validar TODOS los correos del lote ANTES de insertar una sola fila para impedir secuestro entre empresas.
    const supers = new Set(listaSuperAdminEmails(envObj));
    const vistosEnLote = new Set<string>();
    for (const f of filas as Fila[]) {
      if (!f || typeof f !== "object" || Array.isArray(f)) return falla(c, 400, "Una fila del respaldo no es válida.");
      const email = String(f.email ?? "").trim().toLowerCase();
      if (!email) return falla(c, 400, "Una fila de usuario en el respaldo no tiene correo válido.");
      if (vistosEnLote.has(email)) return falla(c, 400, `El correo ${email} está repetido dentro del mismo lote de usuarios.`);
      vistosEnLote.add(email);
      const existente = await db.prepare(`SELECT id FROM usuarios WHERE email = ?`).bind(email).first<{ id: number }>();
      if (existente) continue;
      if (inqCod !== "principal" && supers.has(email)) {
        return falla(c, 409, `El correo ${email} pertenece al administrador de plataforma y no puede restaurarse en otra empresa.`);
      }
      const duenio = await buscarDuenioCorreoDirectorio(rawDb, email);
      if (duenio && duenio.inquilino_codigo !== inqCod) {
        return falla(c, 409, `El correo ${email} ya pertenece a otra empresa registrada. No se aplicaron cambios en este lote.`);
      }
    }
  }
  for (const f of filas as Fila[]) {
    if (!f || typeof f !== "object" || Array.isArray(f)) return falla(c, 400, "Una fila del respaldo no es válida.");
    const claves = Object.keys(f);
    const validas = claves.filter((k) => cols.has(k));
    for (const k of validas) { const v = f[k]; if (v !== null && !["string", "number"].includes(typeof v)) return falla(c, 400, `Valor no válido en ${t}.${k}.`); }
    const fila: Fila = {}; for (const k of validas) fila[k] = f[k];
    if (plan.tipo === "usuarios") {
      const email = String(f.email ?? "").trim().toLowerCase(), existente = await db.prepare(`SELECT id FROM usuarios WHERE email = ?`).bind(email).first<{ id: number }>();
      if (existente) { mapa[String(f.id)] = existente.id; continue; } // la misma persona (ej. el dueño que restaura)
      const rolValido = ["ADMIN", "SUPERVISOR", "CAJERO", "BODEGA", "CONTADOR"].includes(String(f.rol)) ? String(f.rol) : "CAJERO";
      const duenioPrevio = await buscarDuenioCorreoDirectorio(rawDb, email);
      // Los usuarios del respaldo vuelven DESACTIVADOS y con clave inutilizable: el dueño los reactiva y les da clave nueva si quiere
      const r = await db.prepare(`INSERT INTO usuarios (nombre, email, password_hash, rol, activo, debe_cambiar_clave) VALUES (?, ?, ?, ?, 0, 1) RETURNING id`)
        .bind(String(f.nombre ?? "Usuario").slice(0, 120), email, await hashClave(claveTemporal(), envObj), rolValido).first<{ id: number }>();
      await registrarCorreoDirectorio(rawDb, email, inqCod, rolValido, envObj);
      mapa[String(f.id)] = r!.id;
      nuevosUsuarios.push(r!.id);
      if (!duenioPrevio) nuevosCorreos.push(email);
      continue;
    }
    if (plan.tipo === "singleton") { // perfil_emisor: una sola fila, se reemplaza su contenido (el id no se toca)
      const ks = validas.filter((k) => k !== "id"); if (!ks.length) continue;
      sentencias.push(db.prepare(`UPDATE perfil_emisor SET ${ks.map((k) => `${k} = ?`).join(", ")} WHERE id = 1`).bind(...ks.map((k) => fila[k]))); continue;
    }
    if (plan.tipo === "ajustes") { // el modo y los marcadores de la restauración los maneja este módulo, no el respaldo
      if (!f.clave || String(f.clave) === "modo" || String(f.clave).startsWith("restauracion")) continue;
      sentencias.push(db.prepare(`INSERT INTO ajustes (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor`).bind(String(f.clave), String(f.valor ?? ""))); continue;
    }
    if (plan.tipo === "upsert") {
      const pk = t === "contadores" ? "clave" : "metodo", ks = validas.filter((k) => k !== pk);
      sentencias.push(db.prepare(`INSERT INTO ${t} (${[pk, ...ks].join(", ")}) VALUES (${[pk, ...ks].map(() => "?").join(", ")}) ON CONFLICT(${pk}) DO UPDATE SET ${ks.map((k) => `${k} = excluded.${k}`).join(", ")}`).bind(fila[pk], ...ks.map((k) => fila[k]))); continue;
    }
    // insertar / auditoria
    for (const k of plan.usuarios ?? []) if (k in fila) fila[k] = remapUsuario(fila[k]);
    if (plan.modo) { // origen REAL: se carga como PRÁCTICA (sin candados) y se pasa a REAL al final, todo junto
      if (f.modo !== e.modo_origen) return falla(c, 400, `El respaldo mezcla datos reales y de práctica (${t}); no se puede restaurar.`);
      if (e.modo_origen === "REAL") fila.modo = "PRACTICA";
    }
    let ks = Object.keys(fila);
    if (plan.tipo === "auditoria") ks = ks.filter((k) => k !== "id"); // el número de auditoría lo asigna este sistema (ya tiene sus propios registros)
    sentencias.push(db.prepare(`INSERT OR IGNORE INTO ${t} (${ks.join(", ")}) VALUES (${ks.map(() => "?").join(", ")})`).bind(...ks.map((k) => fila[k])));
  }
  try {
    const res = sentencias.length ? await db.batch(sentencias) : [];
    const cuantas = plan.tipo === "usuarios" ? (filas as Fila[]).length : res.reduce((s, r) => s + (r.meta.changes ?? 0), 0);
    if (plan.tipo === "usuarios") await db.prepare(`UPDATE ajustes SET valor = ? WHERE clave = 'restauracion_usuarios'`).bind(JSON.stringify(mapa)).run();
    e.cargadas[t] = (e.cargadas[t] ?? 0) + cuantas;
    if (loteIdxValidado !== null) {
      e.lotes_recibidos = e.lotes_recibidos ?? {};
      e.lotes_recibidos[t] = [...(e.lotes_recibidos[t] ?? []), loteIdxValidado];
    }
    if (nuevosUsuarios.length) e.usuarios_creados = [...(e.usuarios_creados ?? []), ...nuevosUsuarios];
    if (nuevosCorreos.length) e.correos_creados = [...(e.correos_creados ?? []), ...nuevosCorreos];
    await guardarEstado(db, e).run();
    return c.json({ ok: true, cargadas: e.cargadas[t] });
  } catch (err) {
    return falla(c, 400, `No se pudo cargar ${t}: ${String(err).replace(/^Error: D1_ERROR: /, "").slice(0, 160)}`);
  }
});

// Compras de antes de guardar los impuestos por alícuota: se reconstruyen con la misma cuenta que las registra (y se comprueba que cuadre)
async function reconstruirImpuestosCompras(db: D1Database): Promise<string | null> {
  const { results } = await db.prepare(`SELECT id, tasa_e8, total_bs, renglones_json FROM compras c WHERE tasa_e8 IS NOT NULL AND NOT EXISTS (SELECT 1 FROM compra_impuestos i WHERE i.compra_id = c.id)`).all<Fila>();
  const pasos: D1PreparedStatement[] = [];
  for (const k of results) {
    const lineas = JSON.parse(k.renglones_json) as Fila[];
    const calc = calcular(lineas.map((l) => ({ cantidad_milli: l.cantidad_milli, precio_usd: l.costo_usd, alicuota_cent: l.alicuota_cent, tipo_exencion: l.tipo_exencion })), k.tasa_e8);
    if (calc.total_bs !== k.total_bs) return `La compra ${k.id} no cuadra al reconstruir sus impuestos.`;
    for (const i of calc.impuestos) pasos.push(db.prepare(`INSERT INTO compra_impuestos (compra_id, alicuota_cent, base_usd, iva_usd, base_bs, iva_bs, exonerada_usd, exonerada_bs, no_sujeta_usd, no_sujeta_bs) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(k.id, i.alicuota_cent, i.base_usd, i.iva_usd, i.base_bs, i.iva_bs, i.exonerada_usd ?? 0, i.exonerada_bs ?? 0, i.no_sujeta_usd ?? 0, i.no_sujeta_bs ?? 0));
  }
  if (pasos.length) await db.batch(pasos);
  return null;
}

// 3) Terminar: verifica TODO (conteos, sumas, claves foráneas) y solo entonces pasa los datos a «real» en una sola operación
restaurar.post("/terminar", async (c) => {
  const db = c.env.DB, yo = c.get("usuario"), e = await leerEstado(db);
  if (!e) return falla(c, 409, "No hay una restauración iniciada.");
  const malo = await reconstruirImpuestosCompras(db);
  if (malo) return falla(c, 409, malo);
  const previo = JSON.parse((await db.prepare(`SELECT valor FROM ajustes WHERE clave = 'restauracion_previo'`).first<{ valor: string }>())!.valor);
  const problemas: string[] = [];
  for (const p of PLAN.filter((x) => x.tipo === "insertar")) {
    const esperado = Number(e.conteos[p.tabla] ?? 0), real = await n(db, p.tabla);
    if (p.tabla === "compra_impuestos") continue; // puede reconstruirse: se valida con las sumas de compras
    if (real !== esperado) problemas.push(`${p.tabla}: llegaron ${real} de ${esperado} filas`);
  }
  const audEsperada = Number(e.conteos.auditoria ?? 0), audReal = (await n(db, "auditoria")) - previo.auditoria_n;
  if (audReal !== audEsperada) problemas.push(`auditoria: llegaron ${audReal} de ${audEsperada} filas`);
  for (const p of PLAN) for (const col of p.sumas ?? []) {
    const r = await db.prepare(`SELECT COALESCE(SUM(${col}), 0) AS s FROM ${p.tabla}`).first<{ s: number }>();
    if ((r?.s ?? 0) !== Number(e.sumas?.[p.tabla]?.[col] ?? 0)) problemas.push(`${p.tabla}.${col}: la suma no coincide con el respaldo`);
  }
  const fkAll = (await db.prepare(`PRAGMA foreign_key_check`).all<Record<string, unknown>>()).results;
  const pref = prefijoActivo(c);
  const fk = fkAll.filter((row) => {
    const tabla = String(row.table ?? "");
    if (pref) return tabla.startsWith(pref);
    return !/^(?:t|db)\d+_/.test(tabla) && !tabla.startsWith("_mt_");
  });
  if (fk.length) problemas.push(`${fk.length} referencias rotas entre tablas`);
  // H-02: comprobar que todos los lotes firmados hayan llegado íntegramente.
  if (e.lotes_hashes && typeof e.lotes_hashes === "object") {
    for (const [tabla, esperados] of Object.entries(e.lotes_hashes as Record<string, string[]>)) {
      const rec = new Set<number>((e.lotes_recibidos as Record<string, number[]> | undefined)?.[tabla] ?? []);
      if (rec.size !== esperados.length) {
        problemas.push(`${tabla}: llegaron ${rec.size} de ${esperados.length} lotes firmados`);
      }
    }
  }
  if (problemas.length) return c.json({ ok: false, error: "La verificación no cuadra: " + problemas.slice(0, 5).join("; ") + ". No se activó nada; puedes reintentar el envío o cancelar.", problemas }, 409);
  const pasos = [db.prepare(`DELETE FROM ajustes WHERE clave IN ('restauracion', 'restauracion_previo', 'restauracion_usuarios')`)];
  if (e.modo_origen === "REAL") pasos.unshift(
    db.prepare(`UPDATE documentos SET modo = 'REAL' WHERE modo = 'PRACTICA'`), db.prepare(`UPDATE pagos SET modo = 'REAL' WHERE modo = 'PRACTICA'`),
    db.prepare(`UPDATE guias_despacho SET modo = 'REAL' WHERE modo = 'PRACTICA'`), db.prepare(`UPDATE contingencia_documentos SET modo = 'REAL' WHERE modo = 'PRACTICA'`),
    db.prepare(`UPDATE compras SET modo = 'REAL' WHERE modo = 'PRACTICA'`), db.prepare(`UPDATE retenciones_compras SET modo = 'REAL' WHERE modo = 'PRACTICA'`),
    db.prepare(`UPDATE movimientos_stock SET modo = 'REAL' WHERE modo = 'PRACTICA'`),
    db.prepare(`UPDATE ajustes SET valor = 'REAL' WHERE clave = 'modo'`));
  await db.batch(pasos); // una sola operación: o pasa todo a real, o nada
  invalidarCacheRestauracion(db);
  await auditar(c, yo.id, "RESTAURAR_FIN", `${e.modo_origen} · actor=${yo.email} · firma=${e.algoritmo_firma ?? "desconocida"}: ${Object.entries(e.cargadas).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  return c.json({ ok: true, modo: e.modo_origen, cargadas: e.cargadas });
});

// 4) Cancelar: borra lo cargado (todo está como «práctica», así que se puede) y deja el sistema como estaba.
// H-05: la tabla `auditoria` es inmutable y NUNCA se borra al cancelar una restauración.
restaurar.post("/cancelar", async (c) => {
  const db = c.env.DB, rawDb = c.get("rawDb") || db, inqCod = c.get("inquilinoCodigo") || "principal", yo = c.get("usuario"), e = await leerEstado(db);
  if (!e) return falla(c, 409, "No hay una restauración en curso.");
  const previo = JSON.parse((await db.prepare(`SELECT valor FROM ajustes WHERE clave = 'restauracion_previo'`).first<{ valor: string }>())!.valor) as Fila;
  const p = previo.perfil as Fila, cols = Object.keys(p).filter((k) => k !== "id");
  const pasos: D1PreparedStatement[] = [
    db.prepare(`DELETE FROM pagos WHERE modo = 'PRACTICA'`), db.prepare(`DELETE FROM movimientos_stock WHERE modo = 'PRACTICA'`),
    db.prepare(`DELETE FROM retenciones_compras WHERE modo = 'PRACTICA'`),
    db.prepare(`DELETE FROM compra_impuestos`), db.prepare(`UPDATE compras SET compra_afectada_id = NULL WHERE modo = 'PRACTICA'`), db.prepare(`DELETE FROM compras WHERE modo = 'PRACTICA'`),
    db.prepare(`DELETE FROM guias_despacho WHERE modo = 'PRACTICA'`), db.prepare(`DELETE FROM contingencia_documentos WHERE modo = 'PRACTICA'`),
    db.prepare(`DELETE FROM documento_impuestos`), db.prepare(`DELETE FROM documento_renglones`),
    db.prepare(`UPDATE documentos SET presupuesto_id = NULL, factura_afectada_id = NULL WHERE modo = 'PRACTICA'`), db.prepare(`DELETE FROM documentos WHERE modo = 'PRACTICA'`),
    db.prepare(`DELETE FROM catalogo`), db.prepare(`DELETE FROM proveedores`), db.prepare(`DELETE FROM clientes`),
    db.prepare(`DELETE FROM medio_historial WHERE id > ?`).bind(previo.medio_historial_max ?? 0),
    db.prepare(`UPDATE perfil_emisor SET ${cols.map((k) => `${k} = ?`).join(", ")} WHERE id = 1`).bind(...cols.map((k) => p[k])),
  ];
  for (const f of previo.contadores as Fila[]) pasos.push(db.prepare(`UPDATE contadores SET valor = ? WHERE clave = ?`).bind(f.valor, f.clave));
  for (const f of previo.metodos as Fila[]) pasos.push(db.prepare(`UPDATE metodos_cobro SET activo = ?, datos_json = ? WHERE metodo = ?`).bind(f.activo, f.datos_json, f.metodo));
  for (const id of (e.usuarios_creados ?? []) as number[]) pasos.push(db.prepare(`DELETE FROM usuarios WHERE id = ?`).bind(id));
  const clavesPrevias = (previo.ajustes as Fila[]).map((f) => f.clave);
  for (const f of previo.ajustes as Fila[]) pasos.push(db.prepare(`UPDATE ajustes SET valor = ? WHERE clave = ?`).bind(f.valor, f.clave));
  pasos.push(db.prepare(`DELETE FROM ajustes WHERE clave NOT IN (${clavesPrevias.map(() => "?").join(", ")})`).bind(...clavesPrevias)); // incluye los marcadores de la restauración
  await db.batch(pasos);
  invalidarCacheRestauracion(db);
  if (Array.isArray(e.correos_creados) && e.correos_creados.length > 0) {
    await asegurarTablasMultiTenant(rawDb);
    for (const em of e.correos_creados as string[]) {
      await rawDb.prepare(`DELETE FROM _mt_directorio WHERE email = ? AND inquilino_codigo = ?`).bind(em, inqCod).run();
    }
  }
  await auditar(c, yo.id, "RESTAURAR_CANCELAR", `actor=${yo.email} · firma=${e.algoritmo_firma ?? "desconocida"}`);
  return c.json({ ok: true });
});
