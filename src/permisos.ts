// Permisos por rol (Fase 7.1 + Escalón de Poder SaaS). UNA sola tabla decide quién puede qué: el servidor la aplica a CADA petición.
// Jerarquía: SUPER_ADMIN (Plataforma) -> ADMIN (Dueño del negocio) -> SUPERVISOR -> CAJERO / BODEGA / CONTADOR.
export const ROLES = ["SUPER_ADMIN", "ADMIN", "SUPERVISOR", "CAJERO", "BODEGA", "CONTADOR"] as const;
export type Rol = (typeof ROLES)[number];
export const NOMBRE_ROL: Record<string, string> = {
  SUPER_ADMIN: "Súper Administrador (Plataforma)",
  ADMIN: "Administrador",
  SUPERVISOR: "Supervisor",
  CAJERO: "Cajero (Facturación y Cobros)",
  BODEGA: "Bodega (Inventario y Compras)",
  CONTADOR: "Contador (Libros e Informes SENIAT)",
};

export type Permiso = "super" | "admin" | "caja" | "anular" | "inventario" | "informes_caja" | "informes_contador" | "tasa";
const POR_ROL: Record<string, Permiso[]> = {
  SUPER_ADMIN: ["super", "admin", "caja", "anular", "inventario", "informes_caja", "informes_contador", "tasa"],
  ADMIN: ["admin", "caja", "anular", "inventario", "informes_caja", "informes_contador", "tasa"],
  SUPERVISOR: ["caja", "anular", "inventario", "informes_caja", "tasa"],
  CAJERO: ["caja"],
  BODEGA: ["inventario"],
  CONTADOR: ["informes_caja", "informes_contador"],
};

export function emailSuperAdminConfig(env: Record<string, unknown>): string {
  return String(env?.SUPER_ADMIN_EMAIL ?? "").trim().toLowerCase();
}

export function listaSuperAdminEmails(env: Record<string, unknown>): string[] {
  return String(env?.SUPER_ADMIN_EMAIL ?? "")
    .split(/[,;\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export const esSuperAdmin = (rol: string | undefined, email: string | undefined, env: Record<string, unknown>) => {
  if (rol === "SUPER_ADMIN") return true;
  const cfg = emailSuperAdminConfig(env);
  return Boolean(cfg && String(email ?? "").trim().toLowerCase() === cfg);
};

export const permisosDe = (rol: string, email: string | undefined, env: Record<string, unknown>): Permiso[] => {
  const base = POR_ROL[rol] ?? [];
  if (esSuperAdmin(rol, email, env) && !base.includes("super")) return ["super", ...POR_ROL.SUPER_ADMIN.filter((p) => p !== "super")];
  return base;
};
export const tiene = (rol: string, p: Permiso, email: string | undefined, env: Record<string, unknown>) => permisosDe(rol, email, env).includes(p);
// Quién ve costos contables: Súper Admin, Dueño (ADMIN), Bodega (compras/inventario) y Contador (solo lectura de libros e inventario valorizado).
// Cajero y Supervisor jamás ven costos ni márgenes; /api/informes/ganancias sigue siendo exclusivo de ADMIN/SUPER_ADMIN.
export const veCostos = (rol: string, email: string | undefined, env: Record<string, unknown>) =>
  tiene(rol, "admin", email, env) || rol === "BODEGA" || rol === "CONTADOR";

type Regla = [metodo: RegExp, ruta: RegExp, quien: Permiso[]];
const G = /^GET$/, P = /^POST$/, U = /^PUT$/, D = /^DELETE$/, TODOS = /^(GET|POST|PUT|DELETE)$/;
// La PRIMERA regla que coincide manda. Una regla = alguno de esos permisos basta.
const REGLAS: Regla[] = [
  [TODOS, /^\/api\/cuenta\/2fa(\/|$)/, ["admin"]],                       // 2FA TOTP: Súper Administrador y Dueño/Administrador de empresa
  [TODOS, /^\/api\/cuenta(\/|$)/, []],                                   // mi cuenta: cualquier usuario con sesión
  [TODOS, /^\/api\/inquilinos(\/|$)/, ["super"]],                        // gestión Multi-Tenant y API Cloudflare: EXCLUSIVO del Súper Administrador
  [TODOS, /^\/api\/demo(\/|$)/, ["super"]],                              // gestión de Entorno Demo efímero: EXCLUSIVO del Súper Administrador
  [G, /^\/api\/correos\/historial$/, ["admin"]],                         // historial propio de envíos y rebotes del inquilino
  [TODOS, /^\/api\/correos(\/|$)/, ["super"]],                           // panel global de correos, cuotas, circuitos y bloqueos: EXCLUSIVO Súper Admin
  [TODOS, /^\/api\/sistema\/reiniciar-fabrica(\/|$)/, ["super"]],        // Reinicio / borrado de base de datos: EXCLUSIVO del Súper Administrador
  [TODOS, /^\/api\/sistema\/salir-en-vivo(\/|$)/, ["super"]],            // Ruta legada retirada por Entorno Demo: bloqueada para clientes (solo Súper Admin)
  [P, /^\/api\/sistema\/correo$/, ["super"]],                            // API Key de correo propia retirada para clientes (solo Correo de Plataforma)
  [G, /^\/api\/sistema\/correo$/, ["admin"]],                            // Estado del Correo de Plataforma y Reply-To del negocio
  [P, /^\/api\/sistema\/correo\/probar$/, ["admin"]],                    // Enviar correo de prueba usando el Correo de Plataforma
  [G, /^\/api\/imprenta\/visor$/, []],                                   // visor de consumo de Imprenta Digital (solo lectura, sin secretos)
  [TODOS, /^\/api\/sistema\/(medio|imprenta)(\/|$)/, ["admin"]],         // Imprenta Digital y Modalidad: Dueño del negocio (ADMIN) y Súper Admin
  [G, /^\/api\/sistema\/tasa-bcv\/config$/, ["admin", "tasa"]],         // configuración de feriados/pendiente BCV (solo lectura)
  [P, /^\/api\/sistema\/tasa-bcv\/feriados$/, ["super"]],                // gestión de feriados nacionales / día sin publicación BCV (Súper Admin)
  [P, /^\/api\/sistema\/tasa-bcv\/aprobar-pendiente$/, ["super"]],       // aprobar o descartar salto anómalo de tasa BCV (Súper Admin)
  [P, /^\/api\/sistema\/tasa-bcv\/sincronizar$/, ["admin", "tasa"]],     // sincronizar tasa BCV oficial (Dueño, Súper Admin o Supervisor)
  [G, /^\/api\/sistema\/unidad-tributaria-plataforma$/, ["admin", "inventario", "informes_contador"]], // leer UT de plataforma
  [U, /^\/api\/sistema\/unidad-tributaria-plataforma$/, ["super"]],       // editar UT global de plataforma: EXCLUSIVO Súper Admin
  [TODOS, /^\/api\/usuarios(\/|$)/, ["admin"]],
  [TODOS, /^\/api\/sistema(\/|$)/, ["admin"]],
  [U, /^\/api\/config\/regimen$/, ["admin"]],                             // cambio de tipo de contribuyente: solo Dueño o Súper Admin (con clave + confirmación)
  [U, /^\/api\/config$/, ["admin", "tasa"]],                             // el supervisor solo puede la tasa (se revisa dentro)
  [P, /^\/api\/documentos\/\d+\/(anular|devolver|nota-debito)$/, ["anular"]],
  [G, /^\/api\/documentos\/resumen$/, ["admin"]],                        // ganancia del mes
  [G, /^\/api\/documentos(\/|$)/, ["caja", "informes_contador"]],        // el contador puede consultar facturas emitidas
  [TODOS, /^\/api\/documentos(\/|$)/, ["caja"]],
  [P, /^\/api\/pagos\/\d+\/anular$/, ["anular"]],
  [U, /^\/api\/pagos\/metodos\//, ["admin"]],
  [G, /^\/api\/pagos(\/|$)/, ["caja", "informes_contador"]],
  [TODOS, /^\/api\/pagos(\/|$)/, ["caja"]],
  [D, /^\/api\/clientes\//, ["admin"]],
  [TODOS, /^\/api\/clientes(\/|$)/, ["caja"]],
  [G, /^\/api\/catalogo(\/|$)/, ["caja", "inventario", "informes_contador"]],
  [TODOS, /^\/api\/catalogo(\/|$)/, ["inventario"]],
  [P, /^\/api\/compras\/\d+\/anular$/, ["admin"]],
  [P, /^\/api\/compras\/retenciones\/\d+\/anular$/, ["admin"]],
  [P, /^\/api\/compras\/retenciones\/\d+\/imprenta-reintentar$/, ["admin"]],
  [G, /^\/api\/compras\/retenciones\/\d+\/imprenta-pdf$/, ["admin", "inventario", "informes_contador"]],
  [P, /^\/api\/compras\/\d+\/retenciones$/, ["admin"]],
  [G, /^\/api\/(compras|proveedores|existencias)(\/|$)/, ["inventario", "informes_contador"]],
  [TODOS, /^\/api\/(compras|proveedores|existencias)(\/|$)/, ["inventario"]],
  [P, /^\/api\/guias\/\d+\/anular$/, ["anular", "admin"]],
  [G, /^\/api\/guias(\/|$)/, ["caja", "inventario", "informes_contador"]],
  [TODOS, /^\/api\/guias(\/|$)/, ["caja", "inventario"]],
  [P, /^\/api\/contingencia\/\d+\/anular$/, ["anular", "admin"]],
  [G, /^\/api\/contingencia(\/|$)/, ["caja", "informes_caja", "informes_contador"]],
  [TODOS, /^\/api\/contingencia(\/|$)/, ["caja", "admin"]],
  [G, /^\/api\/onboarding$/, ["admin"]],                                   // guía de inicio rápido de 5 pasos (Dueño / Súper Admin)
  [G, /^\/api\/informes\/comercial\/rentabilidad$/, ["admin"]],            // márgenes y ganancia por producto: EXCLUSIVO ADMIN
  [G, /^\/api\/informes\/comercial\/proveedores$/, ["admin", "inventario", "informes_contador"]],
  [G, /^\/api\/informes\/comercial\/(productos|clientes|dias-horas|meses|precios)$/, ["informes_caja", "informes_contador"]],
  [G, /^\/api\/informes\/(ventas|por-cobrar|cierre-caja|igtf|islr)$/, ["informes_caja", "informes_contador"]],
  [G, /^\/api\/informes\/inventario$/, ["inventario", "informes_contador"]],
  [G, /^\/api\/informes\/(compras|resumen-iva|retenciones-compras)(\/|$)/, ["admin", "informes_contador"]],
  [P, /^\/api\/informes\/enviar-cierre$/, ["admin"]],
  [G, /^\/api\/informes\/ganancias$/, ["admin"]],
];
export function exigido(metodo: string, ruta: string): Permiso[] {
  for (const [m, r, quien] of REGLAS) if (m.test(metodo) && r.test(ruta)) return quien;
  return ["admin"];
}
export const permitido = (rol: string, metodo: string, ruta: string, email: string | undefined, env: Record<string, unknown>) => {
  const quien = exigido(metodo, ruta);
  return quien.length === 0 || quien.some((p) => tiene(rol, p, email, env));
};

// Red de seguridad secundaria (v5.6.0): además de la lista blanca SQL/DTO por rol en cada ruta,
// elimina recursivamente cualquier campo de costos, valoración de inventario, márgenes o utilidades.
export const CAMPO_PRIVADO = /^(costos?|ganancias?|total_costos?|total_ganancias?|valor_usd|valor_total_usd|margen(es)?|utilidad(es)?|precio_compra|promedio)(_|$)/i;
const CAMPO_PRIVADO_RENGLON_COMPRA = /^(costos?|ganancias?|total_costos?|total_ganancias?|valor_usd|valor_total_usd|margen(es)?|utilidad(es)?|precio_compra|promedio|monto_usd|monto_bs)(_|$)/i;

function limpiarRenglonesCompraJson(raw: string): string {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return "[]";
    const limpios = parsed.map((item) => {
      if (!item || typeof item !== "object") return item;
      const o: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
        if (!CAMPO_PRIVADO_RENGLON_COMPRA.test(k)) o[k] = sinCostos(v);
      }
      return o;
    });
    return JSON.stringify(limpios);
  } catch {
    return "[]";
  }
}

export function sinCostos(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(sinCostos);
  if (x && typeof x === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x)) {
      if (CAMPO_PRIVADO.test(k)) continue;
      if (k === "renglones_json" && typeof v === "string") {
        o[k] = limpiarRenglonesCompraJson(v);
        continue;
      }
      o[k] = sinCostos(v);
    }
    return o;
  }
  return x;
}

