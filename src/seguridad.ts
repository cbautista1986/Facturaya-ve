// Seguridad: contraseñas (PBKDF2), tokens de sesión y comparación segura.
// Cloudflare Workers permite como máximo 100.000 iteraciones de PBKDF2.
// En Plan Free (MODO_PLAN_FREE=1) se puede usar 50.000 iteraciones junto al pepper HMAC-SHA256 (MASTER_KEY)
// para mantener el login dentro del presupuesto de 10ms de CPU; verificarClave() siempre respeta las iteraciones guardadas en cada hash.
const ITERACIONES = 100_000;
const ITERACIONES_PLAN_FREE = 50_000;
const ITERACIONES_MIN_SEGURAS = 30_000;
const enc = new TextEncoder();

export function esModoPlanFree(env?: Record<string, unknown>): boolean {
  const modoFree = String(env?.MODO_PLAN_FREE ?? "").trim().toLowerCase();
  return modoFree === "1" || modoFree === "true" || modoFree === "si";
}

export function resolverIteracionesPbkdf2(env?: Record<string, unknown>): number {
  const raw = env?.PBKDF2_ITERACIONES;
  if (raw !== undefined && raw !== null && String(raw).trim() !== "") {
    const n = Math.trunc(Number(raw));
    if (Number.isFinite(n) && n >= ITERACIONES_MIN_SEGURAS && n <= ITERACIONES) {
      return n;
    }
  }
  if (esModoPlanFree(env)) {
    return ITERACIONES_PLAN_FREE;
  }
  return ITERACIONES;
}

const aB64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const deB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derivar(clave: string, sal: Uint8Array<ArrayBuffer>, iteraciones: number) {
  const base = await crypto.subtle.importKey("raw", enc.encode(clave), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: sal, iterations: iteraciones }, base, 256);
  return new Uint8Array(bits);
}

async function aplicarPepper(clave: string, secreto: string): Promise<string> {
  const llave = await crypto.subtle.importKey(
    "raw",
    enc.encode(`facturaya:pw-pepper:v1:${secreto}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", llave, enc.encode(clave));
  return aB64(new Uint8Array(sig));
}

function leerPepperEnv(env?: Record<string, unknown>): { actual: string; anterior: string } {
  const actual = typeof env?.MASTER_KEY === "string" ? env.MASTER_KEY.trim() : "";
  const anterior = typeof env?.MASTER_KEY_ANTERIOR === "string" ? env.MASTER_KEY_ANTERIOR.trim() : "";
  return { actual, anterior };
}

function compararConstante(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let dif = 0;
  for (let i = 0; i < a.length; i++) dif |= a[i] ^ b[i];
  return dif === 0;
}

// Formato guardado:
// - Con MASTER_KEY: pbkdf2p$iteraciones$sal$hash (clave pre-mezclada con HMAC-SHA256 pepper derivado de MASTER_KEY)
// - Legado / sin MASTER_KEY: pbkdf2$iteraciones$sal$hash (retrocompatible para cuentas anteriores)
export async function hashClave(clave: string, env?: Record<string, unknown>) {
  const sal = crypto.getRandomValues(new Uint8Array(16));
  const iter = resolverIteracionesPbkdf2(env);
  const { actual } = leerPepperEnv(env);
  if (actual) {
    const pre = await aplicarPepper(clave, actual);
    return `pbkdf2p$${iter}$${aB64(sal)}$${aB64(await derivar(pre, sal, iter))}`;
  }
  return `pbkdf2$${iter}$${aB64(sal)}$${aB64(await derivar(clave, sal, iter))}`;
}

const SAL_FALSA_B64 = aB64(new Uint8Array(16));
const HASH_FALSO_B64 = aB64(new Uint8Array(32));

// Hash de relleno: el login tarda lo mismo aunque el correo no exista.
export const CLAVE_FALSA = `pbkdf2$${ITERACIONES}$${SAL_FALSA_B64}$${HASH_FALSO_B64}`;

export function claveFalsaPara(env?: Record<string, unknown>): string {
  return `pbkdf2$${resolverIteracionesPbkdf2(env)}$${SAL_FALSA_B64}$${HASH_FALSO_B64}`;
}

export async function verificarClave(clave: string, guardado: string, env?: Record<string, unknown>) {
  const [alg, iter, sal, hash] = String(guardado || "").split("$");
  if (!iter || !sal || !hash) return false;
  const iterNum = Number(iter);
  if (!Number.isFinite(iterNum) || iterNum <= 0) return false;
  const salBytes = deB64(sal);
  const esperado = deB64(hash);

  if (alg === "pbkdf2") {
    const calculado = await derivar(clave, salBytes, iterNum);
    return compararConstante(calculado, esperado);
  }
  if (alg === "pbkdf2p") {
    const { actual, anterior } = leerPepperEnv(env);
    if (!actual && !anterior) return false;
    if (actual) {
      const pre = await aplicarPepper(clave, actual);
      const calculado = await derivar(pre, salBytes, iterNum);
      if (compararConstante(calculado, esperado)) return true;
    }
    if (anterior && anterior !== actual) {
      const preAnt = await aplicarPepper(clave, anterior);
      const calculadoAnt = await derivar(preAnt, salBytes, iterNum);
      if (compararConstante(calculadoAnt, esperado)) return true;
    }
    return false;
  }
  return false;
}

// Indica si una cuenta debe actualizar transparentemente su hash tras un login exitoso:
// 1) Hash legado sin pepper (pbkdf2$) cuando MASTER_KEY está configurada.
// 2) Hash con pepper (pbkdf2p$) cuyas iteraciones sean MENORES al objetivo actual (ej. 50.000 -> 100.000 al pasar de Plan Free a Paid).
// REGLA DE SEGURIDAD: Jamás degrada iteraciones hacia abajo (100.000 -> 50.000).
export function necesitaRehashClave(guardado: string, env?: Record<string, unknown>): boolean {
  const texto = String(guardado || "");
  const [alg, iterStr] = texto.split("$");
  const { actual } = leerPepperEnv(env);
  if (alg === "pbkdf2") return Boolean(actual);
  if (alg === "pbkdf2p") {
    const iterActual = Number(iterStr);
    const objetivo = resolverIteracionesPbkdf2(env);
    return Number.isFinite(iterActual) && iterActual > 0 && iterActual < objetivo;
  }
  return false;
}

export async function sha256(texto: string) {
  return aB64(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(texto))));
}

export function tokenAleatorio() {
  return aB64(crypto.getRandomValues(new Uint8Array(32))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Códigos que una persona copia o teclea (recuperación de clave, claves temporales): letras y números sin confusiones (sin 0/O, 1/I/L).
const ALFABETO = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // 31 símbolos
function sorteo(largo: number) {
  let s = "";
  while (s.length < largo) for (const b of crypto.getRandomValues(new Uint8Array(32))) { if (b < 248 && s.length < largo) s += ALFABETO[b % 31]; } // 248 = 31 × 8: sin sesgo
  return s;
}
// Código de recuperación: 20 símbolos (≈ 99 bits), se muestra UNA sola vez, ejemplo: K7QM-2XTA-9RBD-HW4P-N6ZC
export const codigoRecuperacion = () => sorteo(20).match(/.{4}/g)!.join("-");
export const normalizarCodigo = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, "");
// Clave temporal para un usuario nuevo o restablecido: 12 símbolos, ejemplo: H7KQ-2MXA-9RBD (debe cambiarla al entrar)
export const claveTemporal = () => sorteo(12).match(/.{4}/g)!.join("-");
