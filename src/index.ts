import { Hono } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { asegurarLlavePlataforma, cargarLlavesLegadas, descifrarSecreto, ErrorLlaveMaestra, llaveMaestraConfigurada } from "./cifrado";
import { recifrarSecretosHeredados } from "./recifrado";
import { migrar } from "./migraciones";
import { claveFalsaPara, claveTemporal, codigoRecuperacion, esModoPlanFree, hashClave, necesitaRehashClave, normalizarCodigo, resolverIteracionesPbkdf2, sha256, tokenAleatorio, verificarClave } from "./seguridad";
import { VALOR_UT_DEFECTO_BS_CENT, esModoUtValido, evaluarPlausibilidadTasaManual, formatearTasaE8, resolverMaxDesviacionTasaManualPct, resolverProvidenciaFacturacionVigente, validarCalendarioSeniatAnual } from "./reglas-fiscales";
import { NOMBRE_ROL, emailSuperAdminConfig, esSuperAdmin, permisosDe, permitido, sinCostos, tiene, veCostos } from "./permisos";
import { enviarCorreo } from "./correo";
import { aplicarOverridePlanEnv, asegurarTablasMultiTenant, buscarInquilinoPorCorreo, esCorreoSuperAdmin, esErrorBaseDedicadaNoDisponible, fijarVistaSuperAdmin, hidratarBindingsCloudflare, invalidarCacheInquilinos, leerOverridePlanCacheado, obtenerDbInquilinoSeguro, obtenerEstadoInquilino, obtenerSuperAdminPrincipal, registrarCorreoDirectorio, tieneBindingDedicado, type InquilinoInfo } from "./inquilinos";
import { usuarios, cuenta } from "./rutas/usuarios";
import { estaRestaurandoCacheado, restaurar } from "./rutas/restaurar";
import { EMAIL, ErrorPayloadGrande, RIF, ahora, auditar, auditarPlataforma, falla, fechaCaracas, ip, leerJson, modoActual, usuarioActual, validarAceptacionTerminos, type Ctx, type Env } from "./comun";
import {
  POLITICA_LIMITE,
  asegurarTablaLimitesRed,
  limitePayloadPorRuta,
  limpiarLimiteIp,
  registrarEventoIp,
  verificarLimiteIp,
  verificarTurnstile,
} from "./seguridad-red";
import { aCentavos, aRifSeniat, aTasaE8 } from "../public/dinero.js";
import {
  COOLDOWN_SYNC_BCV_MS,
  guardarConfigSemaforoBcv,
  intentarCierreMensualAutomatico,
  leerConfigSemaforoBcv,
  leerTasaPendienteBcv,
  mesAnteriorCaracas,
  obtenerTasaBcvGlobal,
  resolverTasaPendienteBcv,
  sincronizarTasaInquilinoSiAuto,
} from "./tasa-bcv";
import { leerUltimoErrorR2, obtenerBucketR2 } from "./respaldos-r2";
import {
  ejecutarMantenimientoNocturno,
  esCronMantenimientoNocturno,
  esHorarioDiurnoCaracas,
  leerEstadoMantenimiento,
} from "./mantenimiento";
import { verificarCodigoTotp, verificarYConsumirCodigoRespaldo2fa } from "./totp";
import { normalizarTipoContribuyente, reglasRegimen, validarTipoContribuyenteEstricto } from "./regimen";
import clientes from "./rutas/clientes";
import catalogo from "./rutas/catalogo";
import documentos from "./rutas/documentos";
import sistema from "./rutas/sistema";
import pagos from "./rutas/pagos";
import proveedores from "./rutas/proveedores";
import compras, { leerUnidadTributariaVigente } from "./rutas/compras";
import { CALENDARIO_BASE_2027 } from "../public/calendario-2027.js";
import guias from "./rutas/guias";
import contingencia from "./rutas/contingencia";
import existencias from "./rutas/existencias";
import informes from "./rutas/informes";
import informesComerciales from "./rutas/informes-comerciales";
import inquilinos from "./rutas/inquilinos";
import demo from "./rutas/demo";
import correos, { webhookCorreo } from "./rutas/correos";
import { obtenerResumenImprenta } from "./imprenta-cg";
import {
  CODIGO_DEMO,
  MENSAJE_DEMO_EXPIRADO,
  calcularEstadoDemo,
  leerFilaDemoEstado,
  limpiarDemoExpiradaSiCorresponde,
  motivoBloqueoDemo,
  obtenerDbDemoAislada,
} from "./demo";

const app = new Hono<Env>();
const SESION_SEGUNDOS = 60 * 60 * 24 * 7;

// Campos del negocio que el administrador puede editar (lista blanca: nada más se puede tocar)
const OBLIGATORIOS = ["nombre_razon_social", "rif", "direccion_fiscal"];
const OPCIONALES = [
  "telefono", "email", "datos_pago_movil", "datos_transferencia", "datos_zelle", "datos_binance", "datos_paypal",
  "firma_personal", "zona_postal", "sector_seniat", "rif_comprobante", "rif_fecha_inscripcion", "rif_fecha_actualizacion", "rif_codigo_firma",
  "representante_nombre", "representante_cedula", "representante_fecha_nac", "representante_estado_civil", "representante_cedula_venc",
];
const COLUMNAS_NEGOCIO = [...OBLIGATORIOS, ...OPCIONALES, "logo_base64", "tasa_bcv", "tasa_bcv_fecha", "tasa_bcv_modo", "tasa_eur_bcv", "tasa_eur_fecha", "tasa_eur_modo", "monedas_referencia", "cierre_mensual_correo", "ultimo_cierre_correo", "medio_facturacion", "igtf_activo", "tipo_contribuyente"].join(", ");

function flagsCookieSesion(c: Ctx) {
  const url = new URL(c.req.url);
  const esHttps = c.req.header("x-forwarded-proto") === "https" || url.protocol === "https:";
  const enIframePreview = url.hostname.endsWith(".run.app");
  return {
    httpOnly: true,
    sameSite: (enIframePreview && esHttps ? "None" : "Lax") as "None" | "Lax",
    path: "/",
    secure: enIframePreview ? esHttps : url.hostname !== "127.0.0.1" && url.hostname !== "localhost",
  };
}

function fijarCookieInquilino(c: Ctx, codigo: string) {
  const flags = flagsCookieSesion(c);
  setCookie(c, "inq", codigo, { ...flags, maxAge: SESION_SEGUNDOS });
}

function limpiarCookiesSesion(c: Ctx) {
  const flags = flagsCookieSesion(c);
  deleteCookie(c, "sid", { path: flags.path, sameSite: flags.sameSite, secure: flags.secure });
  deleteCookie(c, "inq", { path: flags.path, sameSite: flags.sameSite, secure: flags.secure });
}

async function abrirSesion(c: Ctx, usuarioId: number, inquilinoCodigo = "principal") {
  const token = tokenAleatorio();
  await c.env.DB.prepare(`INSERT INTO sesiones (token_hash, usuario_id, expira_en) VALUES (?, ?, ?)`)
    .bind(await sha256(token), usuarioId, ahora() + SESION_SEGUNDOS).run();
  const flags = flagsCookieSesion(c);
  setCookie(c, "sid", token, { ...flags, maxAge: SESION_SEGUNDOS });
  fijarCookieInquilino(c, inquilinoCodigo);
}

// La base de datos principal y el enrutador Multi-Tenant se preparan en cada petición
const migrados = new WeakSet<object>();
const migradosPorDb = new WeakMap<object, Set<string>>();
app.use("/api/*", async (c, next) => {
  const maxBody = limitePayloadPorRuta(c.req.path);
  const contentLen = Number(c.req.header("Content-Length") || 0);
  if (contentLen > maxBody) {
    return falla(c, 413, "La petición excede el tamaño máximo permitido.");
  }
  const rawDb = c.env.DB;
  c.set("rawDb", rawDb);
  if (!migrados.has(rawDb)) {
    const envBoot = c.env as unknown as Record<string, unknown>;
    await migrar(rawDb);
    await asegurarTablasMultiTenant(rawDb, envBoot);
    await asegurarTablaLimitesRed(rawDb);
    await asegurarLlavePlataforma(rawDb, envBoot);
    await cargarLlavesLegadas(rawDb);
    if (typeof envBoot.MASTER_KEY_ANTERIOR === "string" && envBoot.MASTER_KEY_ANTERIOR.trim()) {
      await recifrarSecretosHeredados(rawDb, envBoot, rawDb).catch((e) => console.error("[recifrado] principal:", e));
    }
    migrados.add(rawDb);
  }
  const inqHeader = String(c.req.header("X-Inquilino") || "").trim();
  const inqDeTab = /^(principal|DB_DEMO|DB_\d+|t\d+)$/i.test(inqHeader)
    ? (inqHeader.toLowerCase() === "principal" ? "principal" : inqHeader.toUpperCase() === CODIGO_DEMO ? CODIGO_DEMO : inqHeader.toUpperCase().startsWith("DB_") ? inqHeader.toUpperCase() : inqHeader.toLowerCase())
    : "";
  let inqCookie = inqDeTab || getCookie(c, "inq") || "principal";
  const planOverride = await leerOverridePlanCacheado(rawDb);
  const envConPlan = aplicarOverridePlanEnv(c.env as unknown as Record<string, unknown>, planOverride);
  c.env = ({ ...envConPlan, __rawDb: rawDb } as unknown) as Env["Bindings"];
  const envObj = c.env as unknown as Record<string, unknown>;
  const rutaApi = c.req.path;
  const requiereHidratacionCf =
    rutaApi === "/api/login" ||
    rutaApi === "/api/recuperar" ||
    rutaApi === "/api/recuperar-correo" ||
    rutaApi.startsWith("/api/inquilinos") ||
    rutaApi === "/api/sistema/reiniciar-fabrica" ||
    (inqCookie !== "principal" && inqCookie !== CODIGO_DEMO && !tieneBindingDedicado(envObj, inqCookie));
  if (requiereHidratacionCf) {
    await hidratarBindingsCloudflare(rawDb, envObj);
  }
  if (inqCookie === CODIGO_DEMO) {
    const dbDemo = obtenerDbDemoAislada(envObj, rawDb);
    if (!dbDemo) {
      fijarCookieInquilino(c, "principal");
      inqCookie = "principal";
      c.env = { ...c.env, __rawDb: rawDb, __inquilinoCodigo: inqCookie } as Env["Bindings"];
    } else {
      c.env = { ...c.env, DB: dbDemo, __rawDb: rawDb, __inquilinoCodigo: CODIGO_DEMO } as Env["Bindings"];
    }
  } else if (inqCookie !== "principal") {
    const filaInq = await rawDb
      .prepare(`SELECT tipo_db, d1_uuid FROM _mt_inquilinos WHERE codigo = ?`)
      .bind(inqCookie)
      .first<{ tipo_db?: string; d1_uuid?: string | null }>()
      .catch(() => null);
    const existeInq = tieneBindingDedicado(envObj, inqCookie) || Boolean(filaInq);
    if (!existeInq) {
      await fijarVistaSuperAdmin(rawDb, "principal", undefined, envObj).catch(() => {});
      fijarCookieInquilino(c, "principal");
      inqCookie = "principal";
    } else {
      let dbInq: D1Database;
      try {
        dbInq = obtenerDbInquilinoSeguro(envObj, inqCookie, filaInq?.tipo_db, filaInq?.d1_uuid);
      } catch (errDb) {
        if (esErrorBaseDedicadaNoDisponible(errDb)) {
          return c.json({ ok: false, codigo: errDb.codigo, error: errDb.message }, 503);
        }
        throw errDb;
      }
      let setInq = migradosPorDb.get(rawDb);
      if (!setInq) {
        setInq = new Set(["principal"]);
        migradosPorDb.set(rawDb, setInq);
      }
      if (!setInq.has(inqCookie)) {
        try {
          await migrar(dbInq);
          if (typeof envObj.MASTER_KEY_ANTERIOR === "string" && envObj.MASTER_KEY_ANTERIOR.trim()) {
            await recifrarSecretosHeredados(dbInq, envObj, rawDb).catch((e) => console.error(`[recifrado] ${inqCookie}:`, e));
          }
          setInq.add(inqCookie);
        } catch {
          // Si falla transitoriamente D1, no marcar como migrado para reintentar en la siguiente petición
        }
      }
      c.env = { ...c.env, DB: dbInq, __rawDb: rawDb, __inquilinoCodigo: inqCookie } as Env["Bindings"];
    }
  } else {
    c.env = { ...c.env, __rawDb: rawDb, __inquilinoCodigo: inqCookie } as Env["Bindings"];
  }
  c.set("inquilinoCodigo", inqCookie);
  await next();
  c.res.headers.set("Cache-Control", "no-store");
  c.res.headers.set("X-Content-Type-Options", "nosniff");
  c.res.headers.set("X-Frame-Options", "DENY");
  c.res.headers.set("Referrer-Policy", "no-referrer");
  c.res.headers.set("Permissions-Policy", "geolocation=(), microphone=(), camera=()");
  c.res.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  if ((c.res.headers.get("Content-Type") || "").trim().toLowerCase() === "application/json") {
    c.res.headers.set("Content-Type", "application/json; charset=utf-8");
  }
});

function digitosWhatsappContacto(raw?: string): string | null {
  const dig = String(raw ?? "").replace(/\D/g, "");
  if (dig.length < 10 || dig.length > 15) return null;
  return dig;
}

function mensajeSuspension(motivo?: string): string {
  const m = String(motivo || "").trim().toUpperCase();
  if (!m || m === "FALTA_PAGO") {
    return "⚠️ Servicio suspendido por falta de pago. Envíe la captura o comprobante de su pago a pagos@facturayave.com para reactivar el acceso.";
  }
  return "⚠️ El servicio de facturación de este negocio está temporalmente suspendido. Escriba a soporte@facturayave.com o pagos@facturayave.com.";
}

// CONTROL CENTRAL DE PERMISOS (Fase 7.1 + Multi-Tenant + CSRF Same-Origin v5.5): toda petición a /api pasa por aquí antes de llegar a su módulo.
const PUBLICAS = new Set(["/api/estado", "/api/contacto/whatsapp", "/api/instalar", "/api/login", "/api/logout", "/api/recuperar", "/api/recuperar-correo"]);
const METODOS_MUTANTES = new Set(["POST", "PUT", "PATCH", "DELETE"]);
app.use("/api/*", async (c, next) => {
  const ruta = c.req.path;
  if (ruta.startsWith("/api/correo/eventos/")) return next();
  // Protección Same-Origin (CSRF v5.6):
  // 1) Derivar host esperado EXCLUSIVAMENTE de c.req.url (jamás confiar en x-forwarded-host ni host manipulables).
  // 2) Validar cabecera Origin si está presente y también Sec-Fetch-Site en peticiones con cookie sid.
  if (METODOS_MUTANTES.has(c.req.method.toUpperCase())) {
    const reqUrl = new URL(c.req.url);
    const reqHost = reqUrl.host.toLowerCase();
    const origin = c.req.header("origin");
    let originHost = "";
    if (origin !== undefined) {
      try {
        const uOrig = new URL(origin);
        if (uOrig.protocol === "http:" || uOrig.protocol === "https:") {
          originHost = uOrig.host.toLowerCase();
        }
      } catch {
        originHost = "";
      }
      if (!originHost || originHost !== reqHost) {
        return falla(c, 403, "Solicitud rechazada por validación de origen de seguridad.");
      }
    }
    const secFetchSite = String(c.req.header("sec-fetch-site") || "").trim().toLowerCase();
    if (secFetchSite && getCookie(c, "sid")) {
      const esPreviewIframe = reqUrl.hostname.endsWith(".run.app") && origin !== undefined && originHost === reqHost;
      if (secFetchSite !== "same-origin" && secFetchSite !== "none" && !esPreviewIframe) {
        return falla(c, 403, "Solicitud rechazada por política de origen (Sec-Fetch-Site).");
      }
    }
  }
  if (PUBLICAS.has(ruta)) return next();
  const u = await usuarioActual(c).catch(() => null);
  if (!u) {
    const rawDbMant = c.get("rawDb") || c.env.DB;
    const mant = await leerEstadoMantenimiento(rawDbMant);
    if (mant.activo) {
      return c.json({ ok: false, mantenimiento: true, etapa: mant.etapa, error: mant.mensaje, mensaje: mant.mensaje }, 503);
    }
    return falla(c, 401, "Inicia sesión para continuar.");
  }
  c.set("usuario", u);
  const envObj = c.env as unknown as Record<string, unknown>;
  const inqCod = c.get("inquilinoCodigo") || "principal";
  if (!esSuperAdmin(u.rol, u.email, envObj)) {
    const rawDbMant = c.get("rawDb") || c.env.DB;
    const mant = await leerEstadoMantenimiento(rawDbMant);
    if (mant.activo) {
      return c.json({ ok: false, mantenimiento: true, etapa: mant.etapa, error: mant.mensaje, mensaje: mant.mensaje }, 503);
    }
  }
  if (inqCod === CODIGO_DEMO) {
    const rawDb = c.get("rawDb") || c.env.DB;
    const estDemo = calcularEstadoDemo(await leerFilaDemoEstado(rawDb));
    if (!estDemo.activo) {
      await limpiarDemoExpiradaSiCorresponde(rawDb, envObj).catch(() => {});
      if (esSuperAdmin(u.rol, u.email, envObj)) {
        await fijarVistaSuperAdmin(rawDb, "principal", u.email, envObj).catch(() => {});
      }
      limpiarCookiesSesion(c);
      return c.json({ ok: false, demo_expirado: true, sesion: false, error: MENSAJE_DEMO_EXPIRADO }, 403);
    }
    if (!esSuperAdmin(u.rol, u.email, envObj)) {
      const bloqueo = motivoBloqueoDemo(c.req.method, ruta);
      if (bloqueo) return falla(c, 403, bloqueo);
    }
  } else if (inqCod !== "principal" && !esSuperAdmin(u.rol, u.email, envObj)) {
    const rawDb = c.get("rawDb") || c.env.DB;
    const estadoInq = await obtenerEstadoInquilino(rawDb, inqCod);
    if (!estadoInq.activo) {
      return falla(c, 403, mensajeSuspension(estadoInq.motivo_suspension));
    }
  }
  if (!permitido(u.rol, c.req.method, ruta, u.email, envObj)) return falla(c, 403, "Tu usuario no tiene permiso para esto.");
  if (u.debe_cambiar_clave && ruta !== "/api/cuenta/clave") return c.json({ ok: false, error: "Debes cambiar tu clave temporal antes de continuar.", cambiar_clave: true }, 403);
  // Mientras se restaura un respaldo nadie guarda nada (la restauración la hace UNA persona de principio a fin)
  if (c.req.method !== "GET" && !ruta.startsWith("/api/sistema/restaurar/") && (await estaRestaurandoCacheado(c.env.DB)))
    return c.json({ ok: false, error: "El sistema está restaurando un respaldo. Espera a que el administrador termine.", restaurando: true }, 423);
  await next();
  if (!veCostos(u.rol, u.email, envObj) && (c.res.headers.get("content-type") ?? "").includes("application/json")) { // quien no ve costos tampoco los recibe, aunque la pantalla no los pida
    const datos = await c.res.clone().json().catch(() => null);
    if (datos) c.res = new Response(JSON.stringify(sinCostos(datos)), { status: c.res.status, headers: c.res.headers });
  }
});

// Redirección privada a WhatsApp: el número nunca se expone en HTML, JS ni JSON público (protección anti-bots/scrapers).
// Soporta ?modo=soporte (clientes activos FacturaYa), ?modo=exenet&tema=... (web EXENET) y mensaje comercial FacturaYa por defecto.
const MENSAJES_EXENET_TEMA: Record<string, string> = {
  diagnostico: "Hola EXENET, quiero solicitar un diagnóstico de infraestructura TI.",
  activar: "Hola EXENET, vengo de la web y quiero activar FacturaYa Venezuela para mi empresa.",
  info: "Hola EXENET, quiero más información sobre sus servicios.",
  asesoria: "Hola EXENET, deseo solicitar asesoría técnica para mi empresa.",
  soporte: "Hola EXENET, necesito asesoría técnica.",
};

app.get("/api/contacto/whatsapp", (c) => {
  const digitos = digitosWhatsappContacto(c.env.WHATSAPP_CONTACTO);
  if (!digitos) return falla(c, 404, "Canal de WhatsApp no disponible.");
  const modo = String(c.req.query("modo") ?? "").trim().toLowerCase();
  const tema = String(c.req.query("tema") ?? "").trim().toLowerCase();
  const mensaje =
    modo === "soporte"
      ? "Hola, soy cliente activo de FacturaYa Venezuela. Dejo mis datos de empresa y consulta para atención de soporte:"
      : modo === "exenet"
        ? (MENSAJES_EXENET_TEMA[tema] ?? MENSAJES_EXENET_TEMA.asesoria)
        : "Hola, deseo información para activar FacturaYa Venezuela en mi empresa.";
  const destino = `https://wa.me/${digitos}?text=${encodeURIComponent(mensaje)}`;
  return new Response(null, {
    status: 302,
    headers: {
      Location: destino,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
});

app.get("/api/estado", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  const turnstileKey = String(c.env.TURNSTILE_SITE_KEY ?? "").trim() || null;
  const whatsappContacto = digitosWhatsappContacto(c.env.WHATSAPP_CONTACTO) ? { activo: true } : null;
  const tieneSid = Boolean(getCookie(c, "sid"));
  const [mantEstado, adminInit] = await Promise.all([
    leerEstadoMantenimiento(rawDb),
    tieneSid
      ? Promise.resolve({ x: 1 } as Record<string, unknown>)
      : rawDb.prepare(`SELECT 1 AS x FROM usuarios LIMIT 1`).first<Record<string, unknown>>(),
  ]);
  let hayAdmin: Record<string, unknown> | null = adminInit;
  if (!hayAdmin) return c.json({ instalado: false, turnstile_site_key: turnstileKey, providencia_vigente: resolverProvidenciaFacturacionVigente(fechaCaracas()), ...(whatsappContacto ? { whatsapp_contacto: whatsappContacto } : {}) });
  let tenantRoto = false;
  let usuario = tieneSid
    ? await usuarioActual(c).catch(() => {
        tenantRoto = true;
        return null;
      })
    : null;
  let inqCod = c.get("inquilinoCodigo") || "principal";
  if (!usuario && tieneSid) {
    hayAdmin = await rawDb.prepare(`SELECT 1 AS x FROM usuarios LIMIT 1`).first();
    if (!hayAdmin) return c.json({ instalado: false, turnstile_site_key: turnstileKey, providencia_vigente: resolverProvidenciaFacturacionVigente(fechaCaracas()), ...(whatsappContacto ? { whatsapp_contacto: whatsappContacto } : {}) });
  }
  if (!usuario && tenantRoto && inqCod !== "principal") {
    const tok = getCookie(c, "sid");
    const uPrin = tok
      ? await rawDb
          .prepare(
            `SELECT u.id, u.nombre, u.email, u.rol, u.debe_cambiar_clave FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id
             WHERE s.token_hash = ? AND s.expira_en > ? AND u.activo = 1`
          )
          .bind(await sha256(tok), ahora())
          .first<{ id: number; nombre: string; email: string; rol: string; debe_cambiar_clave: number }>()
          .catch(() => null)
      : null;
    if (uPrin && esSuperAdmin(uPrin.rol, uPrin.email, envObj)) {
      usuario = uPrin;
    } else {
      fijarCookieInquilino(c, "principal");
    }
  }
  if (!usuario) {
    if (mantEstado.activo) {
      return c.json({
        instalado: true,
        sesion: false,
        mantenimiento: true,
        mantenimiento_etapa: mantEstado.etapa,
        mantenimiento_mensaje: mantEstado.mensaje,
        mensaje_mantenimiento: mantEstado.mensaje,
        turnstile_site_key: turnstileKey,
        ...(whatsappContacto ? { whatsapp_contacto: whatsappContacto } : {}),
      });
    }
    if (inqCod === CODIGO_DEMO) {
      await limpiarDemoExpiradaSiCorresponde(rawDb, envObj).catch(() => {});
      const filaDemo = await leerFilaDemoEstado(rawDb);
      const estDemo = calcularEstadoDemo(filaDemo);
      limpiarCookiesSesion(c);
      if (!estDemo.activo) {
        return c.json({
          instalado: true,
          sesion: false,
          demo_expirado: true,
          mensaje_demo_expirado: MENSAJE_DEMO_EXPIRADO,
          turnstile_site_key: turnstileKey,
          ...(whatsappContacto ? { whatsapp_contacto: whatsappContacto } : {}),
        });
      }
    } else if (inqCod !== "principal") {
      const estadoInq = await obtenerEstadoInquilino(rawDb, inqCod);
      if (!estadoInq.activo) {
        return c.json({
          instalado: true,
          sesion: false,
          suspendido: true,
          motivo_suspension: estadoInq.motivo_suspension || "FALTA_PAGO",
          mensaje_suspension: mensajeSuspension(estadoInq.motivo_suspension),
          turnstile_site_key: turnstileKey,
          ...(whatsappContacto ? { whatsapp_contacto: whatsappContacto } : {}),
        });
      }
    }
    return c.json({
      instalado: true,
      sesion: false,
      turnstile_site_key: turnstileKey,
      ...(whatsappContacto ? { whatsapp_contacto: whatsappContacto } : {}),
    });
  }
  if (mantEstado.activo && !esSuperAdmin(usuario.rol, usuario.email, envObj)) {
    return c.json({
      instalado: true,
      sesion: false,
      mantenimiento: true,
      mantenimiento_etapa: mantEstado.etapa,
      mantenimiento_mensaje: mantEstado.mensaje,
      mensaje_mantenimiento: mantEstado.mensaje,
      turnstile_site_key: turnstileKey,
      ...(whatsappContacto ? { whatsapp_contacto: whatsappContacto } : {}),
    });
  }
  if (inqCod === CODIGO_DEMO) {
    const estDemo = calcularEstadoDemo(await leerFilaDemoEstado(rawDb));
    if (!estDemo.activo) {
      await limpiarDemoExpiradaSiCorresponde(rawDb, envObj).catch(() => {});
      if (esSuperAdmin(usuario.rol, usuario.email, envObj)) {
        await fijarVistaSuperAdmin(rawDb, "principal", usuario.email, envObj).catch(() => {});
      }
      limpiarCookiesSesion(c);
      return c.json({
        instalado: true,
        sesion: false,
        demo_expirado: true,
        mensaje_demo_expirado: MENSAJE_DEMO_EXPIRADO,
        turnstile_site_key: turnstileKey,
        ...(whatsappContacto ? { whatsapp_contacto: whatsappContacto } : {}),
      });
    }
  } else if (inqCod !== "principal" && !esSuperAdmin(usuario.rol, usuario.email, envObj)) {
    const estadoInq = await obtenerEstadoInquilino(rawDb, inqCod);
    if (!estadoInq.activo) {
      return c.json({
        instalado: true,
        sesion: false,
        suspendido: true,
        motivo_suspension: estadoInq.motivo_suspension || "FALTA_PAGO",
        mensaje_suspension: mensajeSuspension(estadoInq.motivo_suspension),
        turnstile_site_key: turnstileKey,
        ...(whatsappContacto ? { whatsapp_contacto: whatsappContacto } : {}),
      });
    }
  }
  let negocio = await c.env.DB.prepare(`SELECT ${COLUMNAS_NEGOCIO} FROM perfil_emisor WHERE id = 1`).first<Record<string, unknown>>().catch(() => null);
  // Autocuración segura (nunca destructiva en un GET): si el Súper Admin apuntaba a un inquilino vacío o con error transitorio de red, regresarlo a 'principal' sin borrar el registro del cliente
  if (!negocio && inqCod !== "principal" && esSuperAdmin(usuario.rol, usuario.email, envObj)) {
    const tok = getCookie(c, "sid");
    const uPrin = await obtenerSuperAdminPrincipal(rawDb, envObj);
    if (tok && uPrin) {
      await rawDb.prepare(`INSERT OR REPLACE INTO sesiones (token_hash, usuario_id, expira_en) VALUES (?, ?, ?)`)
        .bind(await sha256(tok), uPrin.id, ahora() + SESION_SEGUNDOS).run().catch(() => {});
    }
    await fijarVistaSuperAdmin(rawDb, "principal", usuario.email, envObj).catch(() => {});
    fijarCookieInquilino(c, "principal");
    inqCod = "principal";
    c.env = { ...c.env, DB: rawDb, __rawDb: rawDb, __inquilinoCodigo: "principal" } as Env["Bindings"];
    c.set("inquilinoCodigo", "principal");
    negocio = await rawDb.prepare(`SELECT ${COLUMNAS_NEGOCIO} FROM perfil_emisor WHERE id = 1`).first<Record<string, unknown>>().catch(() => null);
  }
  if (negocio && typeof negocio.rif === "string") {
    const rifFormateado = aRifSeniat(negocio.rif);
    if (rifFormateado && rifFormateado !== negocio.rif) {
      negocio.rif = rifFormateado;
      await c.env.DB.prepare(`UPDATE perfil_emisor SET rif = ? WHERE id = 1`).bind(rifFormateado).run().catch(() => {});
    }
  }
  if (negocio) {
    const esNavegador = Boolean(c.req.header("user-agent"));
    const tasaVacia = !negocio.tasa_bcv || Number(negocio.tasa_bcv) <= 0;
    const syncBcv = await sincronizarTasaInquilinoSiAuto(rawDb, c.env.DB, {
      permitirRed: tasaVacia,
    }).catch(() => null);
    if (syncBcv?.actualizado && syncBcv.tasa_bcv) {
      negocio.tasa_bcv = syncBcv.tasa_bcv;
      negocio.tasa_bcv_fecha = syncBcv.tasa_bcv_fecha ?? negocio.tasa_bcv_fecha;
      negocio.tasa_bcv_modo = "AUTOMATICO";
    }
    if (syncBcv?.actualizado && syncBcv.tasa_eur_bcv) {
      negocio.tasa_eur_bcv = syncBcv.tasa_eur_bcv;
      negocio.tasa_eur_fecha = syncBcv.tasa_eur_fecha ?? negocio.tasa_eur_fecha;
    }
    if (esNavegador && !tasaVacia && (negocio.tasa_bcv_modo !== "MANUAL" || negocio.tasa_eur_modo !== "MANUAL")) {
      const promBcv = sincronizarTasaInquilinoSiAuto(rawDb, c.env.DB, { permitirRed: true }).catch(() => null);
      try {
        c.executionCtx?.waitUntil?.(promBcv);
      } catch {
        // En entorno local sin executionCtx se ejecuta en segundo plano
      }
    }
    negocio.tasa_bcv_modo = negocio.tasa_bcv_modo === "MANUAL" ? "MANUAL" : "AUTOMATICO";
    negocio.tasa_eur_modo = negocio.tasa_eur_modo === "MANUAL" ? "MANUAL" : "AUTOMATICO";
    const monRef = String(negocio.monedas_referencia ?? "AMBOS").trim().toUpperCase();
    negocio.monedas_referencia = monRef === "USD" || monRef === "EUR" ? monRef : "AMBOS";
    negocio.tasa_bcv_fuente = syncBcv?.fuente || (negocio.tasa_bcv_modo === "MANUAL" ? "Manual" : "BCV Oficial");
    negocio.tasa_eur_fuente = syncBcv?.fuente_eur || (negocio.tasa_eur_modo === "MANUAL" ? "Manual" : "BCV Oficial");

    // Envío automático de cierre mensual en los primeros 5 días del mes SOLO fuera de horario comercial diurno (nunca de 6 AM a 9 PM ni en Demo)
    const hoyIso = fechaCaracas();
    const diaMes = Number(hoyIso.slice(8, 10));
    const mesAnt = mesAnteriorCaracas(hoyIso);
    if (inqCod !== CODIGO_DEMO && !esHorarioDiurnoCaracas() && esNavegador && Number(negocio.cierre_mensual_correo ?? 1) === 1 && diaMes >= 1 && diaMes <= 5 && negocio.ultimo_cierre_correo !== mesAnt) {
      const envStr = c.env as unknown as Record<string, string>;
      const promCierre = intentarCierreMensualAutomatico(c.env.DB, envStr, mesAnt, inqCod).catch(() => false);
      try {
        c.executionCtx?.waitUntil?.(promCierre);
      } catch {
        // En entorno local sin executionCtx se ejecuta en segundo plano
      }
    }
  }
  const esSuper = esSuperAdmin(usuario.rol, usuario.email, envObj);
  const rolEfectivo = esSuper ? "SUPER_ADMIN" : usuario.rol;
  const tipoContrib = normalizarTipoContribuyente(negocio?.tipo_contribuyente, negocio?.igtf_activo);
  if (negocio) {
    negocio.tipo_contribuyente = tipoContrib;
    negocio.igtf_activo = tipoContrib === "ESPECIAL" ? 1 : 0;
  }
  // Empaquetado db.batch() v6.0.2: agrupa todas las lecturas de la BD activa en 1 sola operación D1 (reduce CPU y consultas en Plan Free)
  const stmtsDb: D1PreparedStatement[] = [
    c.env.DB.prepare(`SELECT 1 AS x FROM documentos WHERE tipo = 'FACTURA' AND aplica_igtf = 1 AND igtf_bs > 0 LIMIT 1`),
    c.env.DB.prepare(`SELECT valor FROM ajustes WHERE clave = 'modo' LIMIT 1`),
    c.env.DB.prepare(`SELECT clave, valor FROM parametros_fiscales WHERE clave IN ('providencia_facturacion_vigente', 'providencia_facturacion_entrada_vigor') ORDER BY vigente_desde DESC`),
    c.env.DB.prepare(`SELECT clave, valor FROM integraciones WHERE clave IN ('imprenta_ambiente', 'imprenta_url', 'imprenta_usuario', 'imprenta_clave', 'imprenta_proveedor_tipo')`),
    c.env.DB.prepare(`SELECT modo, COUNT(*) AS n FROM documentos WHERE tipo = 'FACTURA' AND estado = 'EMITIDO' AND (control_fiscal IS NULL OR TRIM(control_fiscal) = '') GROUP BY modo`),
  ];
  const idxFacturasReales = esSuper ? stmtsDb.length : -1;
  if (esSuper) {
    stmtsDb.push(c.env.DB.prepare(`SELECT COUNT(*) AS n FROM documentos WHERE modo = 'REAL' AND estado <> 'BORRADOR'`));
  }
  const idxTotpAdmin = !esSuper && usuario.rol === "ADMIN" ? stmtsDb.length : -1;
  if (idxTotpAdmin >= 0) {
    stmtsDb.push(c.env.DB.prepare(`SELECT totp_activo, totp_secreto FROM usuarios WHERE id = ? LIMIT 1`).bind(usuario.id));
  }

  const [
    batchDbRes,
    restaurandoAhora,
    filaDemoGlobal,
    datosSuper,
    contPendRes,
    tasaGlobalEstadoRow,
  ] = await Promise.all([
    c.env.DB.batch(stmtsDb).catch(() => null),
    estaRestaurandoCacheado(c.env.DB),
    inqCod === CODIGO_DEMO ? leerFilaDemoEstado(rawDb) : Promise.resolve(null),
    esSuper
      ? (async () => {
          await asegurarTablasMultiTenant(rawDb);
          const batchSuper = await rawDb
            .batch([
              rawDb.prepare(
                `SELECT codigo, tipo_db, nombre_negocio, rif, direccion, telefono, nombre_dueno, email_dueno, cedula_dueno, zona_postal, firma_personal, respaldo_descargado_en, medio_facturacion, tipo_contribuyente, plan_usd,
                        COALESCE(NULLIF(fecha_alta, ''), substr(creado_en, 1, 10)) AS fecha_alta,
                        COALESCE(precio_promo_usd_cent, 500) AS precio_promo_usd_cent,
                        COALESCE(meses_promo, 3) AS meses_promo,
                        COALESCE(precio_regular_usd_cent, 1000) AS precio_regular_usd_cent,
                        COALESCE(cobro_auto_dia1, 0) AS cobro_auto_dia1,
                        COALESCE(motivo_suspension, '') AS motivo_suspension,
                        activo, creado_en, d1_uuid, d1_nombre
                 FROM _mt_inquilinos ORDER BY CASE WHEN codigo = 'principal' THEN 0 ELSE 1 END, creado_en DESC`
              ),
              rawDb.prepare(`SELECT * FROM _mt_demo_estado WHERE id = 1`),
              rawDb.prepare(`SELECT valor FROM integraciones WHERE clave = 'ultimo_error_respaldo_r2' LIMIT 1`),
              rawDb.prepare(`SELECT id, nombre, email, rol, totp_activo, totp_secreto FROM usuarios WHERE rol IN ('SUPER_ADMIN', 'ADMIN') ORDER BY CASE WHEN rol = 'SUPER_ADMIN' THEN 0 ELSE 1 END, id ASC LIMIT 5`),
            ])
            .catch(() => null);
          const listaInquilinos = ((batchSuper?.[0]?.results ?? []) as InquilinoInfo[]);
          const filaDemoSuper = (batchSuper?.[1]?.results?.[0] ?? null) as Record<string, unknown> | null;
          const errR2Raw = String((batchSuper?.[2]?.results?.[0] as { valor?: string } | undefined)?.valor ?? "").trim();
          let ultimoErrorR2: Record<string, unknown> | null = null;
          if (errR2Raw) {
            try {
              const p = JSON.parse(errR2Raw) as Record<string, unknown>;
              if (p && typeof p === "object") ultimoErrorR2 = p;
            } catch {}
          }
          const adminsPrin = (batchSuper?.[3]?.results ?? []) as Array<{ email?: string; rol?: string; totp_activo?: number | null; totp_secreto?: string | null }>;
          const emailConf = emailSuperAdminConfig(envObj);
          const superRow =
            (emailConf ? adminsPrin.find((a) => String(a.email || "").trim().toLowerCase() === emailConf) : null) ??
            adminsPrin.find((a) => String(a.email || "").trim().toLowerCase() === usuario.email.trim().toLowerCase()) ??
            adminsPrin[0] ??
            null;
          return {
            listaInquilinos,
            filaDemoSuper,
            totpActivo: Boolean(superRow && Number(superRow.totp_activo ?? 0) === 1 && superRow.totp_secreto),
            ultimoErrorR2,
          };
        })()
      : Promise.resolve(null),
    c.env.DB.prepare(`SELECT modo, COUNT(*) AS n FROM contingencia_documentos WHERE estado = 'EMITIDO' AND pdf_envio_estado = 'PENDIENTE' GROUP BY modo`)
      .all<{ modo?: string; n?: number }>()
      .catch(() => ({ results: [] as { modo?: string; n?: number }[] })),
    negocio
      ? rawDb
          .prepare(`SELECT tasa_bcv, tasa_eur_bcv, fecha_valor_eur, fuente_eur FROM _mt_tasa_bcv_global WHERE id = 1`)
          .first<{ tasa_bcv?: string | null; tasa_eur_bcv?: string | null; fecha_valor_eur?: string | null; fuente_eur?: string | null }>()
          .catch(() => null)
      : Promise.resolve(null),
  ]);

  const tieneIgtfRow = batchDbRes?.[0]?.results?.[0] ?? null;
  const modoRaw = String((batchDbRes?.[1]?.results?.[0] as { valor?: string } | undefined)?.valor ?? "");
  const modoAhora = modoRaw === "REAL" ? "REAL" : "PRACTICA";
  const contingenciaPdfPendientes = Number(contPendRes?.results?.find((x) => x.modo === modoAhora)?.n ?? 0) || 0;
  const filasProv = (batchDbRes?.[2]?.results ?? []) as Array<{ clave?: string; valor?: string }>;
  const provParamVal = String(filasProv.find((r) => r.clave === "providencia_facturacion_vigente")?.valor ?? "").trim() || null;
  const provEntradaVigor = String(filasProv.find((r) => r.clave === "providencia_facturacion_entrada_vigor")?.valor ?? "").trim() || undefined;
  const providenciaVigente = resolverProvidenciaFacturacionVigente(fechaCaracas(), provParamVal, provEntradaVigor);
  const filasImp = (batchDbRes?.[3]?.results ?? []) as Array<{ clave?: string; valor?: string }>;
  const mapImp = new Map(filasImp.map((r) => [String(r.clave || ""), String(r.valor || "").trim()]));
  const impConfigurada = Boolean(mapImp.get("imprenta_url") && mapImp.get("imprenta_usuario") && mapImp.get("imprenta_clave"));
  const impAmbRaw = (mapImp.get("imprenta_ambiente") || "").toUpperCase();
  const impAmbiente = impAmbRaw === "PRODUCCION" ? "PRODUCCION" : impConfigurada || impAmbRaw === "PRUEBAS" ? "PRUEBAS" : "PRODUCCION";
  if (negocio) {
    negocio.imprenta_configurada = impConfigurada;
    negocio.imprenta_ambiente = impAmbiente;
    negocio.imprenta_en_pruebas = Boolean(
      negocio.medio_facturacion === "IMPRENTA_DIGITAL" &&
        modoAhora === "REAL" &&
        impConfigurada &&
        impAmbiente !== "PRODUCCION"
    );
    negocio.tasa_bcv_global = tasaGlobalEstadoRow?.tasa_bcv ?? null;
    negocio.tasa_eur_bcv_global = tasaGlobalEstadoRow?.tasa_eur_bcv ?? null;
    negocio.tasa_manual_max_desviacion_pct = resolverMaxDesviacionTasaManualPct(envObj);
  }
  const filasSinControl = (batchDbRes?.[4]?.results ?? []) as Array<{ modo?: string; n?: number }>;
  const facturasSinControl = Number(filasSinControl.find((x) => x.modo === modoAhora)?.n ?? 0) || 0;
  const facturasRealesN =
    idxFacturasReales >= 0 ? Number((batchDbRes?.[idxFacturasReales]?.results?.[0] as { n?: number } | undefined)?.n ?? 0) : 0;
  const filaTotpAdmin =
    idxTotpAdmin >= 0
      ? ((batchDbRes?.[idxTotpAdmin]?.results?.[0] ?? null) as { totp_activo?: number | null; totp_secreto?: string | null } | null)
      : null;

  const tieneDocumentosIgtf = Boolean(tieneIgtfRow);
  const listaInquilinos: InquilinoInfo[] = datosSuper?.listaInquilinos ?? [];
  const ultimoErrorR2 = datosSuper?.ultimoErrorR2 ?? null;
  const totpActivoUsuario = esSuper
    ? Boolean(datosSuper?.totpActivo)
    : Boolean(filaTotpAdmin && Number(filaTotpAdmin.totp_activo ?? 0) === 1 && filaTotpAdmin.totp_secreto);
  const filaDemoFinal = esSuper ? (datosSuper?.filaDemoSuper ?? null) : filaDemoGlobal;
  const estDemoGlobal = inqCod === CODIGO_DEMO || esSuper ? calcularEstadoDemo(filaDemoFinal as Parameters<typeof calcularEstadoDemo>[0]) : null;
  const demoInfoRespuesta =
    inqCod === CODIGO_DEMO && estDemoGlobal
      ? {
          activo: estDemoGlobal.activo,
          regimen: estDemoGlobal.regimen,
          nombre_negocio: estDemoGlobal.nombre_negocio,
          expira_en: estDemoGlobal.expira_en,
          segundos_restantes: estDemoGlobal.segundos_restantes,
          expira_hora_caracas: estDemoGlobal.expira_hora_caracas,
          correos_enviados: estDemoGlobal.correos_enviados,
          max_correos: estDemoGlobal.max_correos,
          correos_restantes: estDemoGlobal.correos_restantes,
          email_prospecto_mascara: estDemoGlobal.email_prospecto_mascara,
          correo_habilitado: Boolean(estDemoGlobal.email_prospecto),
        }
      : null;

  return c.json({
    instalado: true, sesion: true,
    turnstile_site_key: turnstileKey,
    ...(whatsappContacto ? { whatsapp_contacto: whatsappContacto } : {}),
    usuario: { ...usuario, rol_nombre: NOMBRE_ROL[rolEfectivo] ?? usuario.rol, es_super: esSuper, totp_activo: totpActivoUsuario },
    permisos: permisosDe(usuario.rol, usuario.email, envObj), ve_costos: veCostos(usuario.rol, usuario.email, envObj),
    restaurando: restaurandoAhora,
    negocio, regimen: reglasRegimen(tipoContrib), tiene_documentos_igtf: tieneDocumentosIgtf, modo: modoAhora,
    contingencia_pdf_pendientes: contingenciaPdfPendientes,
    facturas_sin_control: facturasSinControl,
    modo_plan_free: esModoPlanFree(envObj),
    providencia_vigente: providenciaVigente,
    inquilino_actual: inqCod,
    ...(demoInfoRespuesta ? { demo: demoInfoRespuesta } : {}),
    ...(esSuper ? {
      inquilinos: listaInquilinos, facturas_reales_n: facturasRealesN,
      mantenimiento_despliegue: mantEstado,
      demo_resumen: estDemoGlobal
        ? {
            activo: estDemoGlobal.activo,
            regimen: estDemoGlobal.regimen,
            segundos_restantes: estDemoGlobal.segundos_restantes,
            expira_hora_caracas: estDemoGlobal.expira_hora_caracas,
          }
        : null,
      seguridad: {
        master_key: llaveMaestraConfigurada(envObj),
        turnstile_secreto: Boolean(String(c.env.TURNSTILE_SECRET_KEY ?? "").trim()) || !String(c.env.TURNSTILE_SITE_KEY ?? "").trim(),
        totp_activo: totpActivoUsuario,
        r2_respaldos: Boolean(obtenerBucketR2(envObj)),
        ultimo_error_r2: ultimoErrorR2,
        pbkdf2_iteraciones: resolverIteracionesPbkdf2(envObj),
      },
    } : {}),
  });
});

// Instalador inicial del negocio principal (solo funciona cuando la base principal aún no tiene usuarios).
app.post("/api/instalar", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const ipCliente = ip(c);
  const limIp = await verificarLimiteIp(rawDb, POLITICA_LIMITE.INSTALAR_IP, ipCliente);
  if (limIp.bloqueado) return falla(c, 429, "Demasiados intentos desde esta red. Espera 15 minutos.");
  c.env = { ...c.env, DB: rawDb };
  if (await rawDb.prepare(`SELECT 1 FROM usuarios LIMIT 1`).first()) return falla(c, 409, "El sistema ya está instalado.");
  const b = await leerJson(c);
  if (b.__demasiadoGrande) return falla(c, 413, "La petición es demasiado grande.");
  const ts = await verificarTurnstile(c.env.TURNSTILE_SECRET_KEY, String(b.cf_turnstile_response ?? ""), ipCliente, fetch, {
    expectedAction: "instalar",
    allowedHostnames: c.env.TURNSTILE_HOSTNAMES,
    produccionEstricto: Boolean(String(c.env.TURNSTILE_SITE_KEY ?? "").trim()),
  });
  if (!ts.ok) {
    await registrarEventoIp(rawDb, POLITICA_LIMITE.INSTALAR_IP, ipCliente);
    return falla(c, 403, ts.error || "Verificación anti-bots fallida.");
  }
  const t = (k: string) => String(b[k] ?? "").trim();
  const nombre = t("nombre").slice(0, 120), rifBruto = t("rif").toUpperCase(), direccion = t("direccion").slice(0, 200);
  const telefono = t("telefono").slice(0, 40) || null, email = t("email").toLowerCase();
  const clave = String(b.clave ?? "");
  if (nombre.length < 2) return falla(c, 400, "Escribe el nombre del negocio.");
  if (!RIF.test(rifBruto)) return falla(c, 400, "RIF no válido (ejemplo: V-12345678-0 o J-12345678-9).");
  const rif = aRifSeniat(rifBruto);
  if (direccion.length < 5) return falla(c, 400, "Escribe la dirección fiscal.");
  if (!EMAIL.test(email)) return falla(c, 400, "El correo no es válido.");
  if (clave.length < 10) return falla(c, 400, "La contraseña debe tener al menos 10 caracteres.");
  const termInst = validarAceptacionTerminos(b.acepto_terminos);
  if (!termInst.ok) return falla(c, 400, "Debes aceptar los Términos de Uso y la Política de Privacidad.");

  const envObj = c.env as unknown as Record<string, unknown>;
  const medioElegido = t("medio_facturacion") === "IMPRENTA_DIGITAL" ? "IMPRENTA_DIGITAL" : "APP_SENIAT";
  const tipoContribRaw = t("tipo_contribuyente");
  const tipoContrib = tipoContribRaw ? validarTipoContribuyenteEstricto(tipoContribRaw) : "ORDINARIO";
  if (!tipoContrib) return falla(c, 400, "Tipo de contribuyente no válido. Elige FORMAL, ORDINARIO o ESPECIAL.");
  const igtfInicial = tipoContrib === "ESPECIAL" ? 1 : 0;
  const cfgSuper = emailSuperAdminConfig(envObj);
  if (!cfgSuper) {
    return falla(c, 503, "Falta configurar el secreto SUPER_ADMIN_EMAIL en Cloudflare (Variables and Secrets) antes de instalar la plataforma.");
  }
  if (email !== cfgSuper) {
    return falla(c, 403, "Solo el correo configurado en SUPER_ADMIN_EMAIL puede completar la instalación inicial de la plataforma.");
  }
  const rolInicial = "SUPER_ADMIN";
  const hash = await hashClave(clave, envObj), codigo = codigoRecuperacion();
  const r = await rawDb.batch([
    rawDb.prepare(
      `INSERT OR REPLACE INTO ajustes (clave, valor) SELECT 'modo', 'REAL' WHERE NOT EXISTS (SELECT 1 FROM usuarios)`
    ),
    rawDb.prepare(
      `INSERT OR REPLACE INTO perfil_emisor (id, instalado, nombre_razon_social, rif, direccion_fiscal, telefono, email, tasa_bcv, medio_facturacion, tipo_contribuyente, igtf_activo)
       SELECT 1, 1, ?, ?, ?, ?, ?, 0, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM usuarios)`
    ).bind(nombre, rif, direccion, telefono, email, medioElegido, tipoContrib, igtfInicial),
    rawDb.prepare(
      `INSERT INTO usuarios (nombre, email, password_hash, rol, codigo_recuperacion_hash) SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM usuarios)`
    ).bind(nombre, email, hash, rolInicial, await hashClave(codigo.replace(/-/g, ""), envObj)),
  ]);
  if (!r[2].meta.changes) return falla(c, 409, "El sistema ya está instalado.");
  const id = Number(r[2].meta.last_row_id);
  await asegurarTablasMultiTenant(rawDb);
  await rawDb.prepare(
    `INSERT OR REPLACE INTO _mt_inquilinos (codigo, tipo_db, nombre_negocio, rif, direccion, telefono, nombre_dueno, email_dueno, medio_facturacion, tipo_contribuyente, plan_usd, activo)
     VALUES ('principal', 'PRINCIPAL', ?, ?, ?, ?, ?, ?, ?, ?, 0, 1)`
  ).bind(nombre, rif, direccion, telefono || "", nombre, email, medioElegido, tipoContrib).run();
  await registrarCorreoDirectorio(rawDb, email, "principal", rolInicial, envObj);
  await abrirSesion(c, id, "principal");
  await auditar(c, id, "INSTALAR", email);
  if (termInst.aceptado) {
    await auditar(c, id, "TERMINOS_ACEPTADOS", `${email} · terminos y privacidad (diciembre 2026)`);
  }
  return c.json({ ok: true, codigo_recuperacion: codigo });
});

app.post("/api/login", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const ipCliente = ip(c), t = ahora();
  const limGlobal = await verificarLimiteIp(rawDb, POLITICA_LIMITE.LOGIN_IP, ipCliente, t);
  if (limGlobal.bloqueado) return falla(c, 429, "Demasiados intentos desde esta dirección IP. Espera 15 minutos e inténtalo de nuevo.");

  const b = await leerJson(c);
  if (b.__demasiadoGrande) return falla(c, 413, "La petición excede el tamaño máximo permitido.");
  const ts = await verificarTurnstile(c.env.TURNSTILE_SECRET_KEY, String(b.cf_turnstile_response ?? ""), ipCliente, fetch, {
    expectedAction: "login",
    allowedHostnames: c.env.TURNSTILE_HOSTNAMES,
    produccionEstricto: Boolean(String(c.env.TURNSTILE_SITE_KEY ?? "").trim()),
  });
  if (!ts.ok) {
    await registrarEventoIp(rawDb, POLITICA_LIMITE.LOGIN_IP, ipCliente, t);
    return falla(c, 403, ts.error || "Verificación de seguridad inválida.");
  }

  const email = String(b.email ?? "").trim().toLowerCase(), clave = String(b.clave ?? "");
  if (!email || !clave) return falla(c, 400, "Escribe tu correo y tu contraseña.");

  const envObjLogin = c.env as unknown as Record<string, unknown>;
  const esSuperLogin = await esCorreoSuperAdmin(rawDb, email, envObjLogin);
  if (!esSuperLogin) {
    const mantLogin = await leerEstadoMantenimiento(rawDb);
    if (mantLogin.activo) {
      return c.json({ ok: false, mantenimiento: true, etapa: mantLogin.etapa, error: mantLogin.mensaje, mensaje: mantLogin.mensaje }, 503);
    }
  }
  let infoInq = await buscarInquilinoPorCorreo(rawDb, email, envObjLogin);
  if (esSuperLogin && infoInq.codigo === CODIGO_DEMO) {
    await fijarVistaSuperAdmin(rawDb, "principal", email, envObjLogin).catch(() => {});
    infoInq = { codigo: "principal", activo: true, nombre_negocio: "Negocio Principal", motivo_suspension: "" };
  }
  if ((infoInq.codigo === CODIGO_DEMO && !infoInq.activo) || (email.endsWith("@demo.facturayave.com") && infoInq.codigo !== CODIGO_DEMO)) {
    await limpiarDemoExpiradaSiCorresponde(rawDb, envObjLogin).catch(() => {});
    return c.json({ ok: false, demo_expirado: true, error: MENSAJE_DEMO_EXPIRADO }, 403);
  }
  if (!infoInq.activo) {
    return falla(c, 403, mensajeSuspension(infoInq.motivo_suspension));
  }
  let db: D1Database;
  try {
    db = obtenerDbInquilinoSeguro({ ...envObjLogin, DB: rawDb }, infoInq.codigo, infoInq.tipo_db, infoInq.d1_uuid);
  } catch (errDb) {
    if (esErrorBaseDedicadaNoDisponible(errDb)) {
      return c.json({ ok: false, codigo: errDb.codigo, error: errDb.message }, 503);
    }
    throw errDb;
  }
  await migrar(db).catch(() => {});
  if (infoInq.codigo !== "principal" && esSuperLogin) {
    const tienePerfil = await db.prepare(`SELECT 1 FROM perfil_emisor WHERE id = 1`).first().catch(() => null);
    if (!tienePerfil) {
      await fijarVistaSuperAdmin(rawDb, "principal", email, envObjLogin);
      infoInq = { codigo: "principal", activo: true, nombre_negocio: "Negocio Principal" };
      db = rawDb;
    }
  }
  c.env = { ...c.env, DB: db };
  c.set("inquilinoCodigo", infoInq.codigo);

  const llave = `${email}|${ipCliente}`;
  const llaveCuenta = `cuenta|${email}`;
  const [lim, limCuenta] = await Promise.all([
    db.prepare(`SELECT fallos, bloqueado_hasta FROM intentos_login WHERE clave = ?`).bind(llave).first<{ fallos: number; bloqueado_hasta: number }>(),
    db.prepare(`SELECT fallos, bloqueado_hasta FROM intentos_login WHERE clave = ?`).bind(llaveCuenta).first<{ fallos: number; bloqueado_hasta: number }>(),
  ]);
  if ((lim && lim.bloqueado_hasta > t) || (limCuenta && limCuenta.bloqueado_hasta > t)) {
    return falla(c, 429, "Demasiados intentos. Espera 15 minutos e inténtalo de nuevo.");
  }
  if ((limCuenta?.fallos ?? 0) >= 3 && String(c.env.TURNSTILE_SECRET_KEY ?? "").trim() && !String(b.cf_turnstile_response ?? "").trim()) {
    return falla(c, 403, "Se detectaron varios intentos fallidos sobre esta cuenta. Completa la verificación anti-bots para continuar.");
  }

  let u = await db.prepare(`SELECT id, rol, password_hash, clave_temporal_hash, clave_temporal_expira, activo FROM usuarios WHERE lower(email) = ?`).bind(email)
    .first<{ id: number; rol: string; password_hash: string; clave_temporal_hash?: string | null; clave_temporal_expira?: number | null; activo: number }>();

  // Si es el Súper Admin entrando a un inquilino donde aún no estaba sincronizado su usuario, sincronizarlo desde principal
  if (!u && esSuperLogin && infoInq.codigo !== "principal") {
    const uPrin = await rawDb.prepare(`SELECT nombre, email, password_hash, codigo_recuperacion_hash FROM usuarios WHERE lower(email) = ?`).bind(email).first<Record<string, any>>();
    if (uPrin) {
      await db.prepare(
        `INSERT OR IGNORE INTO usuarios (nombre, email, password_hash, rol, activo, debe_cambiar_clave, codigo_recuperacion_hash)
         VALUES (?, ?, ?, 'SUPER_ADMIN', 1, 0, ?)`
      ).bind(uPrin.nombre, email, uPrin.password_hash, uPrin.codigo_recuperacion_hash).run();
      u = await db.prepare(`SELECT id, rol, password_hash, clave_temporal_hash, clave_temporal_expira, activo FROM usuarios WHERE lower(email) = ?`).bind(email)
        .first<{ id: number; rol: string; password_hash: string; clave_temporal_hash?: string | null; clave_temporal_expira?: number | null; activo: number }>();
    }
  }

  const okNormal = await verificarClave(clave, u?.password_hash ?? claveFalsaPara(envObjLogin), envObjLogin);
  const okTemporal = !okNormal
    && Boolean(u?.clave_temporal_hash && Number(u.clave_temporal_expira ?? 0) > t)
    && (await verificarClave(clave, String(u!.clave_temporal_hash), envObjLogin));

  if (!u || !u.activo || (!okNormal && !okTemporal)) {
    const fallos = (lim?.fallos ?? 0) + 1, bloquear = fallos >= 5;
    const fallosCuenta = (limCuenta?.fallos ?? 0) + 1, bloquearCuenta = fallosCuenta >= 12;
    await db.batch([
      db.prepare(
        `INSERT INTO intentos_login (clave, fallos, bloqueado_hasta) VALUES (?, ?, ?)
         ON CONFLICT(clave) DO UPDATE SET fallos = excluded.fallos, bloqueado_hasta = excluded.bloqueado_hasta`
      ).bind(llave, bloquear ? 0 : fallos, bloquear ? t + 900 : 0),
      db.prepare(
        `INSERT INTO intentos_login (clave, fallos, bloqueado_hasta) VALUES (?, ?, ?)
         ON CONFLICT(clave) DO UPDATE SET fallos = excluded.fallos, bloqueado_hasta = excluded.bloqueado_hasta`
      ).bind(llaveCuenta, bloquearCuenta ? 0 : fallosCuenta, bloquearCuenta ? t + 900 : 0),
    ]);
    await registrarEventoIp(rawDb, POLITICA_LIMITE.LOGIN_IP, ipCliente, t);
    return falla(c, 401, "Correo o contraseña incorrectos.");
  }

  // Verificación 2FA TOTP (Súper Admin en rawDb; Dueño/ADMIN en la base de su empresa)
  let usoRespaldo2fa = false;
  const db2fa = esSuperLogin || esSuperAdmin(u.rol, email, envObjLogin) ? rawDb : db;
  if (esSuperLogin || u.rol === "SUPER_ADMIN" || u.rol === "ADMIN") {
    const fila2fa = await db2fa
      .prepare(`SELECT id, totp_activo, totp_secreto, totp_ultimo_paso, totp_respaldo_json FROM usuarios WHERE lower(email) = ? LIMIT 1`)
      .bind(email)
      .first<{
        id: number;
        totp_activo?: number | null;
        totp_secreto?: string | null;
        totp_ultimo_paso?: number | null;
        totp_respaldo_json?: string | null;
      }>()
      .catch(() => null);

    if (fila2fa && Number(fila2fa.totp_activo ?? 0) === 1 && fila2fa.totp_secreto) {
      const codigo2fa = String(b.codigo_2fa ?? "").trim();
      if (!codigo2fa) {
        return c.json({
          ok: true,
          requiere_2fa: true,
          mensaje: "Ingresa el código de 6 dígitos de tu app autenticadora (o un código de respaldo).",
        });
      }
      const envObj2fa = { ...envObjLogin, DB: db2fa };
      const secretoPlano = await descifrarSecreto(fila2fa.totp_secreto, envObj2fa);
      const verTotp = secretoPlano
        ? await verificarCodigoTotp(secretoPlano, codigo2fa, { ultimoPaso: Number(fila2fa.totp_ultimo_paso ?? 0) })
        : { ok: false };

      if (verTotp.ok && verTotp.paso) {
        await db2fa.prepare(`UPDATE usuarios SET totp_ultimo_paso = ? WHERE id = ?`).bind(verTotp.paso, fila2fa.id).run();
      } else {
        const verRespaldo = !verTotp.repetido
          ? await verificarYConsumirCodigoRespaldo2fa(codigo2fa, email, fila2fa.totp_respaldo_json)
          : { ok: false };
        if (verRespaldo.ok && verRespaldo.restantesJson !== undefined) {
          usoRespaldo2fa = true;
          await db2fa
            .prepare(`UPDATE usuarios SET totp_respaldo_json = ? WHERE id = ?`)
            .bind(verRespaldo.restantesJson, fila2fa.id)
            .run();
        } else {
          const fallos = (lim?.fallos ?? 0) + 1, bloquear = fallos >= 5;
          const fallosCuenta = (limCuenta?.fallos ?? 0) + 1, bloquearCuenta = fallosCuenta >= 12;
          await db.batch([
            db.prepare(
              `INSERT INTO intentos_login (clave, fallos, bloqueado_hasta) VALUES (?, ?, ?)
               ON CONFLICT(clave) DO UPDATE SET fallos = excluded.fallos, bloqueado_hasta = excluded.bloqueado_hasta`
            ).bind(llave, bloquear ? 0 : fallos, bloquear ? t + 900 : 0),
            db.prepare(
              `INSERT INTO intentos_login (clave, fallos, bloqueado_hasta) VALUES (?, ?, ?)
               ON CONFLICT(clave) DO UPDATE SET fallos = excluded.fallos, bloqueado_hasta = excluded.bloqueado_hasta`
            ).bind(llaveCuenta, bloquearCuenta ? 0 : fallosCuenta, bloquearCuenta ? t + 900 : 0),
          ]);
          await registrarEventoIp(rawDb, POLITICA_LIMITE.LOGIN_IP, ipCliente, t);
          return falla(
            c,
            401,
            verTotp.repetido
              ? "Ese código de 6 dígitos ya fue usado. Espera el próximo código en tu app autenticadora."
              : "Código de verificación 2FA incorrecto."
          );
        }
      }
    }
  }

  const pasosLimpieza: D1PreparedStatement[] = [
    db.prepare(`DELETE FROM intentos_login WHERE clave IN (?, ?) OR (bloqueado_hasta > 0 AND bloqueado_hasta < ?)`).bind(llave, llaveCuenta, t - 3600),
    db.prepare(`DELETE FROM sesiones WHERE expira_en < ?`).bind(t),
  ];
  if (okTemporal) {
    // El usuario acaba de confirmar el uso de la clave temporal: ahora sí promovemos la clave temporal y exigimos elegir una nueva
    pasosLimpieza.push(
      db.prepare(`UPDATE usuarios SET password_hash = ?, debe_cambiar_clave = 1, clave_temporal_hash = NULL, clave_temporal_expira = 0 WHERE id = ?`)
        .bind(u.clave_temporal_hash, u.id),
      db.prepare(`DELETE FROM sesiones WHERE usuario_id = ?`).bind(u.id)
    );
  } else {
    if (okNormal && necesitaRehashClave(u.password_hash, envObjLogin)) {
      // Migración transparente v5.6: actualiza cuentas legadas pbkdf2$ a pbkdf2p$ con pepper MASTER_KEY en el primer login exitoso.
      const hashConPepper = await hashClave(clave, envObjLogin);
      pasosLimpieza.push(db.prepare(`UPDATE usuarios SET password_hash = ? WHERE id = ?`).bind(hashConPepper, u.id));
      if (esSuperLogin && rawDb !== db) {
        await rawDb.prepare(`UPDATE usuarios SET password_hash = ? WHERE lower(email) = ?`).bind(hashConPepper, email).run().catch(() => {});
      }
    }
    if (u.clave_temporal_hash) {
      // Inició sesión con su contraseña habitual: descartar cualquier solicitud temporal pendiente
      pasosLimpieza.push(
        db.prepare(`UPDATE usuarios SET clave_temporal_hash = NULL, clave_temporal_expira = 0 WHERE id = ?`).bind(u.id)
      );
    }
  }
  await db.batch(pasosLimpieza);
  await limpiarLimiteIp(rawDb, POLITICA_LIMITE.LOGIN_IP, ipCliente);
  await abrirSesion(c, u.id, infoInq.codigo);
  await auditar(c, u.id, okTemporal ? "LOGIN_CLAVE_TEMPORAL" : usoRespaldo2fa ? "LOGIN_2FA_RESPALDO" : "LOGIN", email);
  return c.json({ ok: true, inquilino_actual: infoInq.codigo });
});

// Recuperar la clave del ADMINISTRADOR con su código de recuperación.
app.post("/api/recuperar", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB, ipCliente = ip(c), t = ahora();
  const limGlobal = await verificarLimiteIp(rawDb, POLITICA_LIMITE.RECUPERAR_IP, ipCliente, t);
  if (limGlobal.bloqueado) return falla(c, 429, "Demasiados intentos desde esta dirección IP. Espera 15 minutos.");

  const b = await leerJson(c);
  if (b.__demasiadoGrande) return falla(c, 413, "La petición excede el tamaño máximo permitido.");
  const ts = await verificarTurnstile(c.env.TURNSTILE_SECRET_KEY, String(b.cf_turnstile_response ?? ""), ipCliente, fetch, {
    expectedAction: "recuperar_codigo",
    allowedHostnames: c.env.TURNSTILE_HOSTNAMES,
    produccionEstricto: Boolean(String(c.env.TURNSTILE_SITE_KEY ?? "").trim()),
  });
  if (!ts.ok) {
    await registrarEventoIp(rawDb, POLITICA_LIMITE.RECUPERAR_IP, ipCliente, t);
    return falla(c, 403, ts.error || "Verificación de seguridad inválida.");
  }

  const email = String(b.email ?? "").trim().toLowerCase(), codigo = normalizarCodigo(String(b.codigo ?? "")), nueva = String(b.clave_nueva ?? "");
  if (!email || !codigo) return falla(c, 400, "Escribe tu correo y tu código de recuperación.");
  if (nueva.length < 10) return falla(c, 400, "La clave nueva debe tener al menos 10 caracteres.");

  const envObjRec = c.env as unknown as Record<string, unknown>;
  if (!(await esCorreoSuperAdmin(rawDb, email, envObjRec))) {
    const mantRec = await leerEstadoMantenimiento(rawDb);
    if (mantRec.activo) {
      return c.json({ ok: false, mantenimiento: true, etapa: mantRec.etapa, error: mantRec.mensaje, mensaje: mantRec.mensaje }, 503);
    }
  }
  const infoInq = await buscarInquilinoPorCorreo(rawDb, email, envObjRec);
  if (infoInq.codigo === CODIGO_DEMO) return falla(c, 403, "La recuperación de contraseña no está disponible en el Entorno Demo.");
  if (!infoInq.activo) return falla(c, 403, mensajeSuspension(infoInq.motivo_suspension));
  let db: D1Database;
  try {
    db = obtenerDbInquilinoSeguro({ ...envObjRec, DB: rawDb }, infoInq.codigo, infoInq.tipo_db, infoInq.d1_uuid);
  } catch (errDb) {
    if (esErrorBaseDedicadaNoDisponible(errDb)) {
      return c.json({ ok: false, codigo: errDb.codigo, error: errDb.message }, 503);
    }
    throw errDb;
  }
  await migrar(db).catch(() => {});
  c.env = { ...c.env, DB: db };

  const llave = `rec|${email}|${ipCliente}`;
  const lim = await db.prepare(`SELECT fallos, bloqueado_hasta FROM intentos_login WHERE clave = ?`).bind(llave).first<{ fallos: number; bloqueado_hasta: number }>();
  if (lim && lim.bloqueado_hasta > t) return falla(c, 429, "Demasiados intentos. Espera 15 minutos e inténtalo de nuevo.");
  const u = await db.prepare(`SELECT id, rol, codigo_recuperacion_hash AS h, totp_activo FROM usuarios WHERE email = ? AND rol IN ('ADMIN', 'SUPER_ADMIN') AND activo = 1`).bind(email).first<{ id: number; rol: string; h: string | null; totp_activo?: number | null }>();
  const ok = await verificarClave(codigo, u?.h ?? claveFalsaPara(envObjRec), envObjRec);
  if (!u || !u.h || !ok) {
    const fallos = (lim?.fallos ?? 0) + 1, bloquear = fallos >= 5;
    await db.prepare(`INSERT INTO intentos_login (clave, fallos, bloqueado_hasta) VALUES (?, ?, ?)
      ON CONFLICT(clave) DO UPDATE SET fallos = excluded.fallos, bloqueado_hasta = excluded.bloqueado_hasta`).bind(llave, bloquear ? 0 : fallos, bloquear ? t + 900 : 0).run();
    await registrarEventoIp(rawDb, POLITICA_LIMITE.RECUPERAR_IP, ipCliente, t);
    return falla(c, 401, "El correo o el código de recuperación no son correctos.");
  }
  const nuevoCodigo = codigoRecuperacion();
  const esSuperRec = await esCorreoSuperAdmin(rawDb, email, envObjRec);
  const nuevoPassHash = await hashClave(nueva, envObjRec);
  const nuevoCodHash = await hashClave(nuevoCodigo.replace(/-/g, ""), envObjRec);
  await db.batch([
    db.prepare(
      `UPDATE usuarios
       SET password_hash = ?, debe_cambiar_clave = 0, codigo_recuperacion_hash = ?,
           totp_activo = 0, totp_secreto = NULL, totp_pendiente = NULL, totp_ultimo_paso = 0, totp_respaldo_json = NULL
       WHERE id = ?`
    ).bind(nuevoPassHash, nuevoCodHash, u.id),
    db.prepare(`DELETE FROM sesiones WHERE usuario_id = ?`).bind(u.id),
    db.prepare(`DELETE FROM intentos_login WHERE clave = ?`).bind(llave),
  ]);
  if (esSuperRec && rawDb !== db) {
    // Válvula anti-bloqueo: recuperar con el Código Maestro offline también sincroniza clave, código maestro, 2FA y sesiones en la base principal
    await rawDb
      .batch([
        rawDb
          .prepare(
            `UPDATE usuarios
             SET password_hash = ?, debe_cambiar_clave = 0, codigo_recuperacion_hash = ?,
                 totp_activo = 0, totp_secreto = NULL, totp_pendiente = NULL, totp_ultimo_paso = 0, totp_respaldo_json = NULL
             WHERE lower(email) = ?`
          )
          .bind(nuevoPassHash, nuevoCodHash, email),
        rawDb
          .prepare(`DELETE FROM sesiones WHERE usuario_id IN (SELECT id FROM usuarios WHERE lower(email) = ?)`)
          .bind(email),
      ])
      .catch(() => {});
  }
  await limpiarLimiteIp(rawDb, POLITICA_LIMITE.RECUPERAR_IP, ipCliente);
  await auditar(c, u.id, esSuperRec || Number(u.totp_activo ?? 0) === 1 ? "RECUPERAR_CLAVE_Y_RESET_2FA" : "RECUPERAR_CLAVE", email);
  return c.json({ ok: true, codigo_recuperacion: nuevoCodigo });
});

// Recuperación jerárquica por correo: cualquier usuario solicita recuperar su clave, y llega al correo del Dueño (ADMIN) del negocio.
app.post("/api/recuperar-correo", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB, ipCliente = ip(c), t = ahora();
  const limGlobal = await verificarLimiteIp(rawDb, POLITICA_LIMITE.CORREO_REC_IP, ipCliente, t);
  if (limGlobal.bloqueado) return falla(c, 429, "Demasiadas solicitudes de recuperación desde esta red. Espera 15 minutos.");

  const b = await leerJson(c);
  if (b.__demasiadoGrande) return falla(c, 413, "La petición excede el tamaño máximo permitido.");
  const ts = await verificarTurnstile(c.env.TURNSTILE_SECRET_KEY, String(b.cf_turnstile_response ?? ""), ipCliente, fetch, {
    expectedAction: "recuperar_correo",
    allowedHostnames: c.env.TURNSTILE_HOSTNAMES,
    produccionEstricto: Boolean(String(c.env.TURNSTILE_SITE_KEY ?? "").trim()),
  });
  if (!ts.ok) {
    await registrarEventoIp(rawDb, POLITICA_LIMITE.CORREO_REC_IP, ipCliente, t);
    return falla(c, 403, ts.error || "Verificación de seguridad inválida.");
  }

  const email = String(b.email ?? "").trim().toLowerCase();
  if (!EMAIL.test(email)) return falla(c, 400, "Escribe un correo electrónico válido.");

  // Contar cada solicitud válida de recuperación por IP para proteger cuota de correo Brevo/Resend contra bots
  await registrarEventoIp(rawDb, POLITICA_LIMITE.CORREO_REC_IP, ipCliente, t);

  const envObjRecCor = c.env as unknown as Record<string, unknown>;
  if (!(await esCorreoSuperAdmin(rawDb, email, envObjRecCor))) {
    const mantRecCor = await leerEstadoMantenimiento(rawDb);
    if (mantRecCor.activo) {
      return c.json({ ok: false, mantenimiento: true, etapa: mantRecCor.etapa, error: mantRecCor.mensaje, mensaje: mantRecCor.mensaje }, 503);
    }
  }
  const msgGenerico = "Si el correo pertenece a un usuario activo, se ha enviado una clave temporal al Administrador del negocio.";
  const infoInq = await buscarInquilinoPorCorreo(rawDb, email, envObjRecCor);
  if (infoInq.codigo === CODIGO_DEMO || !infoInq.activo) {
    return c.json({ ok: true, mensaje: msgGenerico });
  }
  let db: D1Database;
  try {
    db = obtenerDbInquilinoSeguro({ ...envObjRecCor, DB: rawDb }, infoInq.codigo, infoInq.tipo_db, infoInq.d1_uuid);
  } catch (errDb) {
    if (esErrorBaseDedicadaNoDisponible(errDb)) {
      return c.json({ ok: false, codigo: errDb.codigo, error: errDb.message }, 503);
    }
    throw errDb;
  }
  await migrar(db).catch(() => {});
  c.env = { ...c.env, DB: db };

  const llave = `reccor|${email}|${ipCliente}`;
  const llaveEmail = `reccor_email|${email}`;
  const [lim, limEmail] = await Promise.all([
    db.prepare(`SELECT fallos, bloqueado_hasta FROM intentos_login WHERE clave = ?`).bind(llave).first<{ fallos: number; bloqueado_hasta: number }>(),
    db.prepare(`SELECT fallos, bloqueado_hasta FROM intentos_login WHERE clave = ?`).bind(llaveEmail).first<{ fallos: number; bloqueado_hasta: number }>(),
  ]);
  const bloqueoHasta = Math.max(lim?.bloqueado_hasta ?? 0, limEmail?.bloqueado_hasta ?? 0);
  if (bloqueoHasta > t) {
    const mins = Math.max(1, Math.ceil((bloqueoHasta - t) / 60));
    return falla(c, 429, `Ya se envió una solicitud recientemente. Espera ${mins} ${mins === 1 ? "minuto" : "minutos"}.`);
  }

  const u = await db.prepare(`SELECT id, nombre, email, rol, activo FROM usuarios WHERE email = ? AND activo = 1`).bind(email).first<{ id: number; nombre: string; email: string; rol: string; activo: number }>();
  if (!u) {
    const fallos = (lim?.fallos ?? 0) + 1;
    await db.prepare(`INSERT INTO intentos_login (clave, fallos, bloqueado_hasta) VALUES (?, ?, ?)
      ON CONFLICT(clave) DO UPDATE SET fallos = excluded.fallos, bloqueado_hasta = excluded.bloqueado_hasta`).bind(llave, fallos >= 4 ? 0 : fallos, fallos >= 4 ? t + 900 : 0).run();
    return c.json({ ok: true, mensaje: msgGenerico });
  }

  const admins = await db.prepare(`SELECT email, nombre, rol FROM usuarios WHERE rol IN ('ADMIN', 'SUPER_ADMIN') AND activo = 1 ORDER BY CASE WHEN rol = 'ADMIN' THEN 0 ELSE 1 END, id ASC`).all<{ email: string; nombre: string; rol: string }>();
  const perfil = await db.prepare(`SELECT nombre_razon_social, rif, email FROM perfil_emisor WHERE id = 1`).first<{ nombre_razon_social: string; rif: string; email: string | null }>();
  const superPrin = await obtenerSuperAdminPrincipal(rawDb, envObjRecCor);
  const correosDueno = [
    ...admins.results.filter((a) => infoInq.codigo === "principal" || a.rol !== "SUPER_ADMIN").map((a) => a.email),
    ...(perfil?.email ? [perfil.email] : []),
  ].filter(Boolean);
  const destinatarios = [...new Set(correosDueno.length ? correosDueno : superPrin?.email ? [superPrin.email] : [])];
  if (!destinatarios.length) {
    console.warn(`[recuperar-correo] Sin correo de administrador configurado para inquilino ${infoInq.codigo}`);
    return c.json({ ok: true, mensaje: msgGenerico });
  }

  const temporal = claveTemporal();
  const escHtmlMail = (v: unknown) =>
    String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  const rolEtiqueta = NOMBRE_ROL[u.rol] ?? u.rol;
  const envio = await enviarCorreo(db, { ...envObjRecCor, __rawDb: rawDb, __inquilinoCodigo: infoInq.codigo }, {
    para: destinatarios,
    alcance: "PLATAFORMA",
    tipo: "RECUPERACION",
    inquilinoCodigo: infoInq.codigo,
    asunto: `🔐 Recuperación de clave (${u.nombre} - ${rolEtiqueta}) · ${perfil?.nombre_razon_social ?? "FacturaYa"}`,
    html: `<div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:20px;border:1px solid #dde3ec;border-radius:16px">
      <h2 style="margin-top:0;color:#1A73E8">🔐 Solicitud de restablecimiento de contraseña</h2>
      <p>Se ha solicitado restablecer la contraseña en <b>${escHtmlMail(perfil?.nombre_razon_social ?? "FacturaYa")}</b> (${escHtmlMail(perfil?.rif ?? "")}).</p>
      <p>Por seguridad jerárquica, esta clave temporal se envía <b>exclusivamente al Administrador Principal del negocio</b>:</p>
      <ul style="background:#f8fafd;padding:14px 28px;border-radius:12px">
        <li><b>Usuario solicitante:</b> ${escHtmlMail(u.nombre)} (${escHtmlMail(u.email)})</li>
        <li><b>Rol:</b> ${escHtmlMail(rolEtiqueta)}</li>
      </ul>
      <p style="margin-bottom:6px"><b>Clave temporal de un solo uso (válida por 30 minutos):</b></p>
      <div style="font:700 22px monospace;background:#fff4e0;padding:14px;text-align:center;border-radius:12px;border:1px dashed #e37400;letter-spacing:2px">${escHtmlMail(temporal)}</div>
      <p style="margin:14px 0 0;font-size:14px">Ingresa desde el portal oficial: <a href="https://facturayave.com" style="color:#1A73E8;font-weight:700">https://facturayave.com</a></p>
      <p style="font-size:13px;color:#5f6b7a;margin-top:12px">Si tú o el usuario no solicitaron este cambio, ignora este mensaje: <b>la contraseña actual y las sesiones activas siguen funcionando sin cambios</b> hasta que alguien inicie sesión con esta clave temporal.</p>
    </div>`,
    texto: `Recuperación de clave para ${u.nombre} (${u.email} - ${u.rol}). Clave temporal (válida 30 min): ${temporal}\nPortal oficial: https://facturayave.com`,
  });

  if (!envio.ok) {
    console.error(`[recuperar-correo] Fallo al enviar correo de recuperación (${infoInq.codigo}):`, envio.error || "sin detalle");
    return c.json({ ok: true, mensaje: msgGenerico });
  }

  // Recuperación NO destructiva (anti-DoS): NO pisamos password_hash ni cerramos sesiones activas hasta que el usuario inicie sesión con la clave temporal
  const enfriamiento = t + 300;
  await db.batch([
    db.prepare(`UPDATE usuarios SET clave_temporal_hash = ?, clave_temporal_expira = ? WHERE id = ?`).bind(await hashClave(temporal, envObjRecCor), t + 1800, u.id),
    db.prepare(`INSERT INTO intentos_login (clave, fallos, bloqueado_hasta) VALUES (?, 0, ?)
      ON CONFLICT(clave) DO UPDATE SET fallos = 0, bloqueado_hasta = excluded.bloqueado_hasta`).bind(llave, enfriamiento),
    db.prepare(`INSERT INTO intentos_login (clave, fallos, bloqueado_hasta) VALUES (?, 0, ?)
      ON CONFLICT(clave) DO UPDATE SET fallos = 0, bloqueado_hasta = excluded.bloqueado_hasta`).bind(llaveEmail, enfriamiento),
  ]);
  await auditar(c, u.id, "RECUPERAR_CORREO", `${u.email} -> clave temporal pendiente (30m)`);
  return c.json({ ok: true, mensaje: msgGenerico });
});

app.post("/api/logout", async (c) => {
  const token = getCookie(c, "sid");
  if (token) await c.env.DB.prepare(`DELETE FROM sesiones WHERE token_hash = ?`).bind(await sha256(token)).run().catch(() => {});
  limpiarCookiesSesion(c);
  return c.json({ ok: true });
});

app.put("/api/config", async (c) => {
  const usuario = c.get("usuario"), b = await leerJson(c, 380_000);
  if (b.__demasiadoGrande) return falla(c, 413, "La configuración o el logo exceden el tamaño permitido.");
  const rawDb = c.get("rawDb") || c.env.DB, inqCod = c.get("inquilinoCodigo") || "principal";
  const CAMPOS_TASA = new Set(["tasa_bcv", "tasa_bcv_modo", "tasa_eur_bcv", "tasa_eur_modo", "monedas_referencia", "confirmar_tasa_distinta"]);
  const envObjCfg = c.env as unknown as Record<string, unknown>;
  const esAdmin = tiene(usuario.rol, "admin", usuario.email, envObjCfg);
  const esSuper = esSuperAdmin(usuario.rol, usuario.email, envObjCfg);
  if (!esAdmin && (!tiene(usuario.rol, "tasa", usuario.email, envObjCfg) || Object.keys(b).some((k) => !CAMPOS_TASA.has(k))))
    return falla(c, 403, "Solo el administrador puede cambiar la configuración. Tú puedes actualizar la tasa BCV.");
  const CAMPOS_FISCALES = new Set([...OBLIGATORIOS, ...OPCIONALES, "logo_base64"]);
  const tocaFiscal = Object.keys(b).some((k) => CAMPOS_FISCALES.has(k));
  if (tocaFiscal && b.confirmo_fiscal !== true && b.confirmo_fiscal !== "on" && b.confirmo_fiscal !== 1) {
    return falla(c, 400, "Marca la casilla «Estoy seguro» para guardar la configuración fiscal y logo del negocio.");
  }
  const sets: string[] = [], valores: unknown[] = [];

  for (const campo of OBLIGATORIOS) {
    if (!(campo in b)) continue;
    const v = String(b[campo] ?? "").trim().slice(0, 200);
    if (!v) return falla(c, 400, "Nombre, RIF y dirección fiscal no pueden quedar vacíos.");
    if (campo === "rif" && !RIF.test(v.toUpperCase())) return falla(c, 400, "RIF no válido (ejemplo: V-12345678-0 o J-12345678-9).");
    sets.push(`${campo} = ?`); valores.push(campo === "rif" ? aRifSeniat(v.toUpperCase()) : v);
  }
  for (const campo of OPCIONALES) {
    if (!(campo in b)) continue;
    sets.push(`${campo} = ?`); valores.push(String(b[campo] ?? "").trim().slice(0, 300) || null);
  }
  let logoNuevoGuardar: string | null = null;
  if ("logo_base64" in b) {
    const logo = String(b.logo_base64 ?? "").trim();
    if (logo && (!/^data:image\/(png|jpeg|jpg);base64,[A-Za-z0-9+/=]+$/.test(logo) || logo.length > 220_000)) {
      return falla(c, 400, "El logo debe ser una imagen PNG o JPG válida (máximo 150 KB).");
    }
    sets.push("logo_base64 = ?");
    valores.push(logo || null);
    if (logo) logoNuevoGuardar = logo;
  }

  const confirmaTasa =
    b.confirmar_tasa_distinta === true ||
    b.confirmar_tasa_distinta === "true" ||
    b.confirmar_tasa_distinta === 1 ||
    b.confirmar_tasa_distinta === "1" ||
    b.confirmar_tasa_distinta === "on";
  if (!esAdmin && confirmaTasa) {
    return falla(c, 403, "El Supervisor no puede confirmar variaciones amplias de tasa BCV. Requiere autorización de un Administrador.");
  }

  const tocaTasa = "tasa_bcv" in b || "tasa_bcv_modo" in b || "tasa_eur_bcv" in b || "tasa_eur_modo" in b || "monedas_referencia" in b;
  const perfilAntes = tocaTasa
    ? await c.env.DB
        .prepare(`SELECT tasa_bcv, tasa_bcv_modo, tasa_eur_bcv, tasa_eur_modo, monedas_referencia, nombre_razon_social, rif, email FROM perfil_emisor WHERE id = 1`)
        .first<{ tasa_bcv?: number | string | null; tasa_bcv_modo?: string | null; tasa_eur_bcv?: string | null; tasa_eur_modo?: string | null; monedas_referencia?: string | null; nombre_razon_social?: string; rif?: string; email?: string | null }>()
        .catch(() => null)
    : null;
  const globalTasaAntes =
    tocaTasa
      ? await rawDb
          .prepare(`SELECT tasa_bcv, tasa_eur_bcv FROM _mt_tasa_bcv_global WHERE id = 1`)
          .first<{ tasa_bcv?: string | null; tasa_eur_bcv?: string | null }>()
          .catch(() => null)
      : null;

  let modoTasaNuevo: "AUTOMATICO" | "MANUAL" | null = null;
  if ("tasa_bcv_modo" in b) {
    const m = String(b.tasa_bcv_modo ?? "").trim().toUpperCase();
    if (m !== "AUTOMATICO" && m !== "MANUAL") {
      return falla(c, 400, "El modo de la tasa BCV debe ser AUTOMATICO o MANUAL.");
    }
    modoTasaNuevo = m;
    sets.push("tasa_bcv_modo = ?");
    valores.push(m);
  }

  let evalTasaPlaus: ReturnType<typeof evaluarPlausibilidadTasaManual> | null = null;
  if ("tasa_bcv" in b && modoTasaNuevo !== "AUTOMATICO") {
    const tasa = Number(String(b.tasa_bcv).replace(",", "."));
    const tasaNuevaE8 = aTasaE8(b.tasa_bcv);
    if (!Number.isFinite(tasa) || tasa <= 0 || tasa > 1e9 || !tasaNuevaE8 || Number.isNaN(tasaNuevaE8)) {
      return falla(c, 400, "La tasa BCV debe ser un número mayor que 0.");
    }
    const tasaEmpE8Raw = perfilAntes?.tasa_bcv != null && Number(perfilAntes.tasa_bcv) > 0 ? aTasaE8(String(perfilAntes.tasa_bcv)) : null;
    const tasaEmpE8 = tasaEmpE8Raw && !Number.isNaN(tasaEmpE8Raw) ? tasaEmpE8Raw : null;
    const tasaGlobE8Raw = globalTasaAntes?.tasa_bcv ? aTasaE8(String(globalTasaAntes.tasa_bcv)) : null;
    const tasaGlobE8 = tasaGlobE8Raw && !Number.isNaN(tasaGlobE8Raw) ? tasaGlobE8Raw : null;

    const maxDesvPct = resolverMaxDesviacionTasaManualPct(envObjCfg);
    evalTasaPlaus = evaluarPlausibilidadTasaManual({
      nuevaTasaE8: tasaNuevaE8,
      tasaEmpresaE8: tasaEmpE8,
      tasaGlobalE8: tasaGlobE8,
      maxDesviacionPct: maxDesvPct,
    });

    if (evalTasaPlaus.absurda && !esSuper) {
      return c.json(
        {
          ok: false,
          codigo: "TASA_FUERA_DE_RANGO",
          absurda: true,
          puede_forzar: false,
          solo_super_admin: true,
          desviacion_pct: evalTasaPlaus.desviacion_pct,
          tolerancia_pct: evalTasaPlaus.tolerancia_pct,
          tasa_anterior: tasaEmpE8 ? formatearTasaE8(tasaEmpE8) : null,
          tasa_global: tasaGlobE8 ? formatearTasaE8(tasaGlobE8) : null,
          tasa_nueva: formatearTasaE8(tasaNuevaE8),
          error: `La tasa ingresada (${formatearTasaE8(tasaNuevaE8)} Bs/USD) es extrema respecto a la referencia (${formatearTasaE8(evalTasaPlaus.referencia_e8 || 0)} Bs/USD; rango permitido 1/10× a 10×). Solo el Súper Administrador puede forzar valores extremos.`,
        },
        409
      );
    }

    if (evalTasaPlaus.absurda || evalTasaPlaus.fuera_de_rango) {
      if (!esAdmin) {
        return c.json(
          {
            ok: false,
            codigo: "TASA_FUERA_DE_RANGO",
            absurda: evalTasaPlaus.absurda,
            puede_forzar: false,
            desviacion_pct: evalTasaPlaus.desviacion_pct,
            tolerancia_pct: evalTasaPlaus.tolerancia_pct,
            tasa_anterior: tasaEmpE8 ? formatearTasaE8(tasaEmpE8) : null,
            tasa_global: tasaGlobE8 ? formatearTasaE8(tasaGlobE8) : null,
            tasa_nueva: formatearTasaE8(tasaNuevaE8),
            error: `La nueva tasa difiere ${evalTasaPlaus.desviacion_pct.toFixed(2)}% de la tasa ${evalTasaPlaus.referencia_tipo === "OFICIAL_GLOBAL" ? "oficial BCV" : "anterior"} (${formatearTasaE8(evalTasaPlaus.referencia_e8 || 0)} Bs/USD, tope ±${evalTasaPlaus.tolerancia_pct}%). Un Supervisor no puede forzar cambios amplios de tasa; requiere confirmación de un Administrador.`,
          },
          409
        );
      }
      if (!confirmaTasa) {
        return c.json(
          {
            ok: false,
            codigo: "TASA_FUERA_DE_RANGO",
            absurda: evalTasaPlaus.absurda,
            puede_forzar: true,
            desviacion_pct: evalTasaPlaus.desviacion_pct,
            tolerancia_pct: evalTasaPlaus.tolerancia_pct,
            tasa_anterior: tasaEmpE8 ? formatearTasaE8(tasaEmpE8) : null,
            tasa_global: tasaGlobE8 ? formatearTasaE8(tasaGlobE8) : null,
            tasa_nueva: formatearTasaE8(tasaNuevaE8),
            error: `La nueva tasa difiere ${evalTasaPlaus.desviacion_pct.toFixed(2)}% de la tasa ${evalTasaPlaus.referencia_tipo === "OFICIAL_GLOBAL" ? "oficial BCV" : "anterior"} (${formatearTasaE8(evalTasaPlaus.referencia_e8 || 0)} Bs/USD, tope ±${evalTasaPlaus.tolerancia_pct}%). Envía confirmar_tasa_distinta para aplicarla.`,
          },
          409
        );
      }
    }

    sets.push("tasa_bcv = ?", "tasa_bcv_fecha = datetime('now')"); valores.push(tasa);
  }
  let modoEurNuevo: "AUTOMATICO" | "MANUAL" | null = null;
  if ("monedas_referencia" in b) {
    const mr = String(b.monedas_referencia ?? "").trim().toUpperCase();
    if (mr !== "AMBOS" && mr !== "USD" && mr !== "EUR") {
      return falla(c, 400, "La moneda de referencia debe ser AMBOS, USD o EUR.");
    }
    sets.push("monedas_referencia = ?");
    valores.push(mr);
  }
  if ("tasa_eur_modo" in b) {
    const me = String(b.tasa_eur_modo ?? "").trim().toUpperCase();
    if (me !== "AUTOMATICO" && me !== "MANUAL") {
      return falla(c, 400, "El modo de la tasa EUR debe ser AUTOMATICO o MANUAL.");
    }
    modoEurNuevo = me;
    sets.push("tasa_eur_modo = ?");
    valores.push(me);
  }
  if ("tasa_eur_bcv" in b && modoEurNuevo !== "AUTOMATICO") {
    const rawEur = String(b.tasa_eur_bcv ?? "").trim();
    if (rawEur) {
      const tasaEur = Number(rawEur.replace(",", "."));
      const eurNuevaE8 = aTasaE8(rawEur);
      if (!Number.isFinite(tasaEur) || tasaEur <= 0 || tasaEur > 1e9 || !eurNuevaE8 || Number.isNaN(eurNuevaE8)) {
        return falla(c, 400, "La tasa EUR BCV debe ser un número mayor que 0.");
      }
      const eurEmpE8Raw = perfilAntes?.tasa_eur_bcv && Number(String(perfilAntes.tasa_eur_bcv).replace(",", ".")) > 0
        ? aTasaE8(String(perfilAntes.tasa_eur_bcv))
        : null;
      const eurGlobE8Raw = globalTasaAntes?.tasa_eur_bcv ? aTasaE8(String(globalTasaAntes.tasa_eur_bcv)) : null;
      const evalEur = evaluarPlausibilidadTasaManual({
        nuevaTasaE8: eurNuevaE8,
        tasaEmpresaE8: eurEmpE8Raw && !Number.isNaN(eurEmpE8Raw) ? eurEmpE8Raw : null,
        tasaGlobalE8: eurGlobE8Raw && !Number.isNaN(eurGlobE8Raw) ? eurGlobE8Raw : null,
        maxDesviacionPct: resolverMaxDesviacionTasaManualPct(envObjCfg),
      });
      if ((evalEur.absurda && !esSuper) || ((evalEur.absurda || evalEur.fuera_de_rango) && (!esAdmin || !confirmaTasa))) {
        return c.json(
          {
            ok: false,
            codigo: "TASA_FUERA_DE_RANGO",
            absurda: evalEur.absurda,
            puede_forzar: esAdmin && (!evalEur.absurda || esSuper),
            desviacion_pct: evalEur.desviacion_pct,
            tolerancia_pct: evalEur.tolerancia_pct,
            error: `La tasa EUR ingresada (${formatearTasaE8(eurNuevaE8)} Bs/EUR) difiere ${evalEur.desviacion_pct.toFixed(2)}% de la referencia. Confirma como Administrador para aplicarla.`,
          },
          409
        );
      }
      sets.push("tasa_eur_bcv = ?", "tasa_eur_fecha = datetime('now')");
      valores.push(String(tasaEur));
    }
  }
  if ("tipo_contribuyente" in b || "igtf_activo" in b) {
    return falla(c, 400, "Para cambiar la condición fiscal (Formal, Ordinario o Especial) usa la sección «Condición Fiscal» en Ajustes con tu contraseña y confirmación.");
  }
  if ("cierre_mensual_correo" in b) {
    sets.push("cierre_mensual_correo = ?");
    valores.push(b.cierre_mensual_correo === true || b.cierre_mensual_correo === 1 || b.cierre_mensual_correo === "1" || b.cierre_mensual_correo === "on" ? 1 : 0);
  }
  if (!sets.length) return falla(c, 400, "No hay cambios que guardar.");

  await c.env.DB.prepare(`UPDATE perfil_emisor SET ${sets.join(", ")} WHERE id = 1`).bind(...valores).run();
  if (logoNuevoGuardar) {
    const hLogo = await sha256(logoNuevoGuardar);
    await c.env.DB.prepare(`INSERT OR IGNORE INTO emisor_logos (hash, logo_base64) VALUES (?, ?)`).bind(hLogo, logoNuevoGuardar).run().catch(() => {});
  }
  if (modoTasaNuevo === "AUTOMATICO" || modoEurNuevo === "AUTOMATICO") {
    await sincronizarTasaInquilinoSiAuto(rawDb, c.env.DB, { permitirRed: true }).catch(() => null);
  }
  if ("nombre_razon_social" in b || "rif" in b || "direccion_fiscal" in b || "representante_cedula" in b || "zona_postal" in b || "firma_personal" in b) {
    const p = await c.env.DB.prepare(`SELECT nombre_razon_social, rif, direccion_fiscal, telefono, representante_cedula, zona_postal, firma_personal FROM perfil_emisor WHERE id = 1`).first<Record<string, any>>();
    if (p) {
      await rawDb.prepare(`UPDATE _mt_inquilinos SET nombre_negocio = ?, rif = ?, direccion = ?, telefono = ?, cedula_dueno = ?, zona_postal = ?, firma_personal = ? WHERE codigo = ?`)
        .bind(p.nombre_razon_social, p.rif, p.direccion_fiscal || "", p.telefono || "", p.representante_cedula || "", p.zona_postal || "", p.firma_personal || "", inqCod).run().catch(() => {});
      invalidarCacheInquilinos(rawDb);
    }
  }
  if (tocaTasa) {
    const perfilDespues = await c.env.DB
      .prepare(`SELECT tasa_bcv, tasa_bcv_modo FROM perfil_emisor WHERE id = 1`)
      .first<{ tasa_bcv?: number | string | null; tasa_bcv_modo?: string | null }>()
      .catch(() => null);
    const tasaAnteriorTexto = perfilAntes?.tasa_bcv != null && Number(perfilAntes.tasa_bcv) > 0 ? String(perfilAntes.tasa_bcv) : "0";
    const tasaNuevaTexto = perfilDespues?.tasa_bcv != null && Number(perfilDespues.tasa_bcv) > 0 ? String(perfilDespues.tasa_bcv) : tasaAnteriorTexto;
    const modoFinal = perfilDespues?.tasa_bcv_modo === "MANUAL" ? "MANUAL" : "AUTOMATICO";
    await auditar(
      c,
      usuario.id,
      "TASA_BCV_CAMBIO",
      JSON.stringify({
        anterior: tasaAnteriorTexto,
        nueva: tasaNuevaTexto,
        modo: modoFinal,
        usuario_id: usuario.id,
        usuario_email: usuario.email,
        rol: esSuper ? "SUPER_ADMIN" : usuario.rol,
        desv_pct: evalTasaPlaus?.desviacion_pct ?? 0,
        forzado: Boolean(confirmaTasa && (evalTasaPlaus?.absurda || evalTasaPlaus?.fuera_de_rango)),
      })
    );
    if (!esAdmin) {
      const adminsRows = await c.env.DB
        .prepare(`SELECT email FROM usuarios WHERE rol = 'ADMIN' AND activo = 1`)
        .all<{ email: string }>()
        .catch(() => ({ results: [] as { email: string }[] }));
      const listaPara = new Set<string>();
      for (const a of adminsRows.results) {
        const em = String(a.email || "").trim().toLowerCase();
        if (EMAIL.test(em)) listaPara.add(em);
      }
      const emailNeg = String(perfilAntes?.email || "").trim().toLowerCase();
      if (EMAIL.test(emailNeg)) listaPara.add(emailNeg);
      const emailSuper = emailSuperAdminConfig(envObjCfg);
      const ccLista = emailSuper && EMAIL.test(emailSuper) && !listaPara.has(emailSuper) ? [emailSuper] : [];
      if (!listaPara.size && emailSuper && EMAIL.test(emailSuper)) {
        listaPara.add(emailSuper);
      }
      if (listaPara.size) {
        const escHtmlCfg = (s: unknown) =>
          String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] || ch);
        const nomNeg = String(perfilAntes?.nombre_razon_social || inqCod);
        const rifNeg = String(perfilAntes?.rif || "");
        const desvStr = `${(evalTasaPlaus?.desviacion_pct ?? 0).toFixed(2)}%`;
        await enviarCorreo(
          c.env.DB,
          { ...envObjCfg, __rawDb: rawDb, __inquilinoCodigo: inqCod },
          {
            para: [...listaPara],
            ...(ccLista.length ? { cc: ccLista } : {}),
            alcance: "INQUILINO",
            tipo: "ALERTA",
            asunto: `⚠️ Cambio de tasa BCV por Supervisor · ${nomNeg}`,
            html: `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:auto;border:1px solid #e2e8f0;border-radius:12px;padding:18px;color:#0f172a">
              <h2 style="margin:0 0 8px;color:#b45309">⚠️ Aviso de cambio de tasa BCV por Supervisor</h2>
              <p style="margin:0 0 12px">El usuario <b>${escHtmlCfg(usuario.nombre)}</b> (${escHtmlCfg(usuario.email)}, rol <b>${escHtmlCfg(usuario.rol)}</b>) actualizó la configuración de tasa BCV en <b>${escHtmlCfg(nomNeg)}</b>${rifNeg ? ` (${escHtmlCfg(rifNeg)})` : ""}:</p>
              <ul style="margin:0 0 12px;padding-left:18px">
                <li><b>Tasa anterior:</b> Bs. ${escHtmlCfg(tasaAnteriorTexto)}</li>
                <li><b>Tasa nueva:</b> Bs. ${escHtmlCfg(tasaNuevaTexto)}</li>
                <li><b>Modo:</b> ${escHtmlCfg(modoFinal)}</li>
                <li><b>Variación:</b> ${escHtmlCfg(desvStr)}</li>
              </ul>
              <p style="margin:0;font-size:12px;color:#64748b">Si no reconoces este ajuste, revisa de inmediato Ajustes → Tasa BCV en FacturaYa Venezuela.</p>
            </div>`,
            texto: `Cambio de tasa BCV por Supervisor (${usuario.nombre} · ${usuario.email}) en ${nomNeg}: anterior Bs. ${tasaAnteriorTexto} -> nueva Bs. ${tasaNuevaTexto} (modo ${modoFinal}, variación ${desvStr}).`,
          }
        ).catch(() => null);
      }
    }
  }
  await auditar(c, usuario.id, "CONFIG", Object.keys(b).join(","));
  return c.json({ ok: true });
});

app.put("/api/config/regimen", async (c) => {
  const usuario = c.get("usuario"), b = await leerJson(c);
  if (b.__demasiadoGrande) return falla(c, 413, "La petición excede el tamaño permitido.");
  const rawDb = c.get("rawDb") || c.env.DB, inqCod = c.get("inquilinoCodigo") || "principal";
  const envObj = c.env as unknown as Record<string, unknown>;
  if (!tiene(usuario.rol, "admin", usuario.email, envObj)) {
    return falla(c, 403, "Solo el Administrador o el Súper Administrador puede cambiar el tipo de contribuyente.");
  }
  const nuevoTipo = validarTipoContribuyenteEstricto(b.tipo_contribuyente);
  if (!nuevoTipo) return falla(c, 400, "Tipo de contribuyente no válido. Elige FORMAL, ORDINARIO o ESPECIAL.");
  const confirmo = b.confirmo_regimen === true || b.confirmo_regimen === "on" || b.confirmo_regimen === 1 || b.confirmo_regimen === "1";
  if (!confirmo) return falla(c, 400, "Marca la casilla «Estoy seguro» para cambiar la condición fiscal del negocio.");
  const claveActual = String(b.clave_actual ?? b.password ?? "");
  if (!claveActual) return falla(c, 400, "Escribe tu contraseña actual para confirmar el cambio de condición fiscal.");

  let hashReal: string | null = null;
  if (esSuperAdmin(usuario.rol, usuario.email, envObj)) {
    const filaSuper = await rawDb
      .prepare(`SELECT password_hash FROM usuarios WHERE lower(email) = ? AND activo = 1 LIMIT 1`)
      .bind(usuario.email.trim().toLowerCase())
      .first<{ password_hash: string }>()
      .catch(() => null);
    hashReal = filaSuper?.password_hash ?? null;
  }
  if (!hashReal) {
    const filaLocal = await c.env.DB
      .prepare(`SELECT password_hash FROM usuarios WHERE id = ? AND activo = 1 LIMIT 1`)
      .bind(usuario.id)
      .first<{ password_hash: string }>()
      .catch(() => null);
    hashReal = filaLocal?.password_hash ?? null;
  }
  if (!hashReal || !(await verificarClave(claveActual, hashReal, envObj))) {
    return falla(c, 403, "Contraseña incorrecta. No se modificó el tipo de contribuyente.");
  }

  const previo = await c.env.DB
    .prepare(`SELECT tipo_contribuyente, igtf_activo FROM perfil_emisor WHERE id = 1`)
    .first<{ tipo_contribuyente?: string | null; igtf_activo?: number | null }>()
    .catch(() => null);
  const tipoPrevio = normalizarTipoContribuyente(previo?.tipo_contribuyente, previo?.igtf_activo);
  const nuevoIgtf = nuevoTipo === "ESPECIAL" ? 1 : 0;

  await c.env.DB
    .prepare(`UPDATE perfil_emisor SET tipo_contribuyente = ?, igtf_activo = ? WHERE id = 1`)
    .bind(nuevoTipo, nuevoIgtf)
    .run();
  await rawDb
    .prepare(`UPDATE _mt_inquilinos SET tipo_contribuyente = ? WHERE codigo = ?`)
    .bind(nuevoTipo, inqCod)
    .run()
    .catch(() => {});
  invalidarCacheInquilinos(rawDb);
  await auditar(c, usuario.id, "TIPO_CONTRIBUYENTE_CAMBIO", `${tipoPrevio} -> ${nuevoTipo}`);
  return c.json({ ok: true, tipo_contribuyente: nuevoTipo, igtf_activo: nuevoIgtf, regimen: reglasRegimen(nuevoTipo) });
});

app.get("/api/sistema/tasa-bcv/config", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const [config, tasaGlobal, tasaPendiente] = await Promise.all([
    leerConfigSemaforoBcv(rawDb),
    obtenerTasaBcvGlobal(rawDb, { permitirRed: false }),
    leerTasaPendienteBcv(rawDb),
  ]);
  return c.json({
    ok: true,
    config,
    tasa_global: tasaGlobal,
    tasa_pendiente: tasaPendiente,
  });
});

app.post("/api/sistema/tasa-bcv/feriados", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const usuario = c.get("usuario");
  const b = await leerJson(c);
  const feriados = Array.isArray(b.feriados) ? b.feriados.map((x) => String(x || "")) : undefined;
  const sinPub = "sin_publicacion_hoy" in b ? (b.sin_publicacion_hoy ? String(b.sin_publicacion_hoy) : "") : undefined;
  const config = await guardarConfigSemaforoBcv(rawDb, { feriados, sin_publicacion_hoy: sinPub });
  await auditarPlataforma(c, "TASA_BCV_FERIADOS", JSON.stringify(config));
  return c.json({ ok: true, config });
});

app.post("/api/sistema/tasa-bcv/aprobar-pendiente", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const usuario = c.get("usuario");
  const b = await leerJson(c);
  const aprobar = b.aprobar !== false && b.aprobar !== 0 && b.aprobar !== "0";
  const res = await resolverTasaPendienteBcv(rawDb, aprobar);
  if (!res.ok) return falla(c, 404, res.error);
  if (res.aprobada && res.tasa) {
    const fechaGuardar = res.tasa.fecha_valor_asumida ? res.tasa.actualizado_en : res.tasa.fecha_valor || res.tasa.actualizado_en;
    await c.env.DB
      .prepare(`UPDATE perfil_emisor SET tasa_bcv = ?, tasa_bcv_fecha = ? WHERE id = 1 AND COALESCE(tasa_bcv_modo, 'AUTOMATICO') <> 'MANUAL'`)
      .bind(res.tasa.tasa_bcv, fechaGuardar)
      .run()
      .catch(() => {});
  }
  await auditarPlataforma(c, aprobar ? "TASA_BCV_PENDIENTE_APROBAR" : "TASA_BCV_PENDIENTE_RECHAZAR", res.tasa ? `${res.tasa.tasa_bcv}` : "rechazada");
  return c.json(res);
});

app.post("/api/sistema/tasa-bcv/sincronizar", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const envObj = c.env as unknown as Record<string, unknown>;
  const usuario = c.get("usuario");
  const b = await leerJson(c).catch(() => ({} as Record<string, unknown>));
  const esSuperForzado = esSuperAdmin(usuario.rol, usuario.email, envObj) && b.forzar === true;
  const global = await obtenerTasaBcvGlobal(rawDb, {
    forzar: true,
    permitirRed: true,
    cooldownMs: esSuperForzado ? 0 : COOLDOWN_SYNC_BCV_MS,
    env: envObj,
  });
  if (!global?.tasa_bcv) {
    return falla(c, 502, "No se pudo consultar la tasa oficial del BCV en este momento; se mantiene la última tasa registrada.");
  }
  if (!global.pendiente_aprobacion) {
    const fechaGuardar = global.fecha_valor_asumida ? global.actualizado_en : global.fecha_valor || global.actualizado_en;
    const fechaEurGuardar = global.fecha_valor_eur_asumida
      ? global.actualizado_en_eur || global.actualizado_en
      : global.fecha_valor_eur || global.actualizado_en_eur || global.actualizado_en;
    if (global.tasa_eur_bcv) {
      await c.env.DB
        .prepare(
          `UPDATE perfil_emisor
           SET tasa_bcv = ?, tasa_bcv_fecha = ?, tasa_bcv_modo = 'AUTOMATICO',
               tasa_eur_bcv = ?, tasa_eur_fecha = ?, tasa_eur_modo = 'AUTOMATICO'
           WHERE id = 1`
        )
        .bind(global.tasa_bcv, fechaGuardar, global.tasa_eur_bcv, fechaEurGuardar)
        .run();
    } else {
      await c.env.DB
        .prepare(`UPDATE perfil_emisor SET tasa_bcv = ?, tasa_bcv_fecha = ?, tasa_bcv_modo = 'AUTOMATICO' WHERE id = 1`)
        .bind(global.tasa_bcv, fechaGuardar)
        .run();
    }
  }

  // Escala Pro (50–200+ empresas): NO iteramos las N bases de clientes en una sola petición HTTP.
  // La tasa oficial ya quedó guardada en `_mt_tasa_bcv_global` y cada empresa en modo AUTOMATICO la hereda
  // instantáneamente en su siguiente lectura de `/api/estado` (y durante el mantenimiento nocturno 2:00 AM).
  if (!global.enfriamiento_activo) {
    await auditar(c, usuario.id, "TASA_BCV_SYNC", `${global.tasa_bcv}${global.tasa_eur_bcv ? ` | EUR ${global.tasa_eur_bcv}` : ""} (${global.fuente})${global.pendiente_aprobacion ? " [PENDIENTE_APROBACION]" : ""}`);
  }
  return c.json({
    ok: true,
    tasa_bcv: global.tasa_bcv,
    fuente: global.fuente,
    fecha_valor: global.fecha_valor,
    fecha_valor_asumida: global.fecha_valor_asumida ?? 0,
    tasa_eur_bcv: global.tasa_eur_bcv ?? null,
    fuente_eur: global.fuente_eur ?? null,
    fecha_valor_eur: global.fecha_valor_eur ?? null,
    fecha_valor_eur_asumida: global.fecha_valor_eur_asumida ?? 0,
    actualizado_en: global.actualizado_en,
    desde_cache: Boolean(global.desde_cache),
    enfriamiento_activo: Boolean(global.enfriamiento_activo),
    minutos_hace: global.minutos_hace ?? 0,
    alerta_discrepancia: global.alerta_discrepancia ?? null,
    pendiente_aprobacion: Boolean(global.pendiente_aprobacion),
    tasa_pendiente: global.tasa_pendiente ?? null,
  });
});

// Unidad Tributaria global de plataforma (COT 2026 · G.O. Ext. 7.120 · Art. 356):
// Solo lectura para clientes; edición exclusiva SUPER_ADMIN. Por defecto desde 31/12/2026: MAYOR_VALOR_BCV (max USD/EUR oficial BCV).
app.get("/api/sistema/unidad-tributaria-plataforma", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  await asegurarTablasMultiTenant(rawDb);
  const fechaQ = String(c.req.query("fecha") || "").trim().slice(0, 10) || fechaCaracas();
  const f = /^\d{4}-\d{2}-\d{2}$/.test(fechaQ) ? fechaQ : fechaCaracas();
  const ut = await leerUnidadTributariaVigente(c.env.DB, f, rawDb);
  return c.json({
    ok: true,
    unidad_tributaria_bs_cent: ut.ut_bs_cent,
    vigente_desde: ut.vigente_desde,
    modo: ut.modo,
    moneda: ut.moneda,
    nota: ut.nota,
    origen: ut.origen,
    tasa_usd_bcv: ut.tasa_usd_bcv,
    tasa_eur_bcv: ut.tasa_eur_bcv,
  });
});

app.put("/api/sistema/unidad-tributaria-plataforma", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const usuario = c.get("usuario");
  const envObj = c.env as unknown as Record<string, unknown>;
  if (!esSuperAdmin(usuario?.rol, usuario?.email, envObj)) {
    return falla(c, 403, "Solo el Súper Administrador puede modificar la Unidad Tributaria global de la plataforma.");
  }
  await asegurarTablasMultiTenant(rawDb);
  const b = await leerJson(c);
  const modoRaw = b.modo !== undefined && String(b.modo).trim() !== "" ? String(b.modo).trim().toUpperCase() : "FIJA_BS";
  if (!esModoUtValido(modoRaw)) {
    return falla(c, 400, "Modo de UT inválido. Usa MAYOR_VALOR_BCV, FIJA_BS o INPC_MENSUAL.");
  }
  let valorCent = VALOR_UT_DEFECTO_BS_CENT;
  if (modoRaw !== "MAYOR_VALOR_BCV") {
    const parsed = aCentavos(b.valor_bs);
    if (parsed === null || Number.isNaN(parsed) || parsed < 1 || parsed > 100_000_000) {
      return falla(c, 400, "Indica un valor válido de Unidad Tributaria en bolívares (ejemplo: 43,00).");
    }
    valorCent = parsed;
  } else if (b.valor_bs !== undefined && String(b.valor_bs).trim() !== "") {
    const parsed = aCentavos(b.valor_bs);
    if (parsed !== null && !Number.isNaN(parsed) && parsed > 0 && parsed <= 100_000_000) {
      valorCent = parsed;
    }
  }
  const vig = String(b.vigente_desde ?? "").trim().slice(0, 10) || fechaCaracas();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(vig)) {
    return falla(c, 400, "Fecha de vigencia inválida (usa AAAA-MM-DD).");
  }
  const notaDef = modoRaw === "MAYOR_VALOR_BCV"
    ? "Art. 356 COT 2026 (G.O. Ext. 7.120): moneda de mayor valor publicada por el BCV."
    : modoRaw === "INPC_MENSUAL"
      ? `UT reajustada por INPC mensual (${usuario.email})`
      : `UT fija de plataforma actualizada por ${usuario.email}`;
  const nota = String(b.nota ?? "").trim().slice(0, 200) || notaDef;
  await rawDb
    .prepare(
      `INSERT INTO _mt_parametros_plataforma (clave, vigente_desde, valor, nota, actualizado_en)
       VALUES ('unidad_tributaria_config', ?, ?, ?, datetime('now'))
       ON CONFLICT(clave, vigente_desde) DO UPDATE SET
         valor = excluded.valor,
         nota = excluded.nota,
         actualizado_en = excluded.actualizado_en`
    )
    .bind(vig, JSON.stringify({ modo: modoRaw, valor_bs_cent: valorCent }), nota)
    .run();
  await auditarPlataforma(c, "UT_PLATAFORMA_ACTUALIZAR", `modo=${modoRaw} · UT=${valorCent} cent · vigente_desde=${vig} · actor=${usuario.email}`);
  const ut = await leerUnidadTributariaVigente(c.env.DB, vig, rawDb);
  return c.json({
    ok: true,
    unidad_tributaria_bs_cent: ut.ut_bs_cent,
    vigente_desde: vig,
    modo: ut.modo,
    moneda: ut.moneda,
    nota,
    origen: "PLATAFORMA",
    tasa_usd_bcv: ut.tasa_usd_bcv,
    tasa_eur_bcv: ut.tasa_eur_bcv,
  });
});

// Calendarios Fiscales SENIAT multi-año: 2027 oficial integrado + años futuros (2028+) cargados por Súper Admin.
app.get("/api/sistema/calendarios-seniat", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  await asegurarTablasMultiTenant(rawDb);
  const calendarios: Record<string, unknown> = { "2027": CALENDARIO_BASE_2027 };
  const filas = await rawDb
    .prepare(
      `SELECT clave, valor FROM _mt_parametros_plataforma
       WHERE clave LIKE 'calendario_seniat_%'
       ORDER BY clave ASC`
    )
    .all<{ clave?: string; valor?: string }>()
    .catch(() => ({ results: [] as { clave?: string; valor?: string }[] }));
  for (const r of filas.results || []) {
    const m = /^calendario_seniat_(\d{4})$/.exec(String(r.clave || ""));
    if (!m) continue;
    try {
      const parsed = JSON.parse(String(r.valor || "{}"));
      const val = validarCalendarioSeniatAnual(parsed);
      if (val.ok) calendarios[String(val.calendario.anio)] = val.calendario;
    } catch {}
  }
  const anios = Object.keys(calendarios).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  return c.json({ ok: true, anios, calendarios });
});

app.put("/api/sistema/calendarios-seniat", async (c) => {
  const rawDb = c.get("rawDb") || c.env.DB;
  const usuario = c.get("usuario");
  const envObj = c.env as unknown as Record<string, unknown>;
  if (!esSuperAdmin(usuario?.rol, usuario?.email, envObj)) {
    return falla(c, 403, "Solo el Súper Administrador puede cargar o actualizar calendarios fiscales SENIAT.");
  }
  await asegurarTablasMultiTenant(rawDb);
  const b = await leerJson(c);
  const validado = validarCalendarioSeniatAnual(b?.calendario ?? b);
  if (!validado.ok) {
    return falla(c, 400, validado.error);
  }
  const cal = validado.calendario;
  const clave = `calendario_seniat_${cal.anio}`;
  const vig = `${cal.anio}-01-01`;
  await rawDb
    .prepare(
      `INSERT INTO _mt_parametros_plataforma (clave, vigente_desde, valor, nota, actualizado_en)
       VALUES (?, ?, ?, ?, datetime('now'))
       ON CONFLICT(clave, vigente_desde) DO UPDATE SET
         valor = excluded.valor,
         nota = excluded.nota,
         actualizado_en = excluded.actualizado_en`
    )
    .bind(clave, vig, JSON.stringify(cal), `${cal.gaceta} · ${cal.providencia} · actor=${usuario.email}`)
    .run();
  await auditarPlataforma(c, "CALENDARIO_SENIAT_GUARDAR", `anio=${cal.anio} · ${cal.providencia} · actor=${usuario.email}`);
  return c.json({ ok: true, anio: cal.anio, calendario: cal });
});

// Visor de consumo de Imprenta Digital de solo lectura (sin secretos ni credenciales) para el cliente/equipo.
app.get("/api/imprenta/visor", async (c) => {
  if (!c.get("usuario")) return falla(c, 401, "Inicia sesión para consultar el visor de Imprenta Digital.");
  const visor = await obtenerResumenImprenta(c.env.DB, c.env as unknown as Record<string, unknown>, fechaCaracas(), {
    incluirHistorial: false,
  });
  return c.json({ ok: true, ...visor });
});

// Guía de inicio rápido de 5 pasos (1 db.batch() liviano de solo lectura, exclusivo admin/Súper Admin).
app.get("/api/onboarding", async (c) => {
  const u = c.get("usuario");
  if (!u) return falla(c, 401, "Inicia sesión para consultar la guía de inicio.");
  const db = c.env.DB;
  const res = await db.batch([
    db.prepare(`SELECT nombre_razon_social, rif FROM perfil_emisor WHERE id = 1 LIMIT 1`),
    db.prepare(`SELECT tasa_bcv FROM perfil_emisor WHERE id = 1 AND tasa_bcv > 0 LIMIT 1`),
    db.prepare(`SELECT 1 AS ok FROM clientes LIMIT 1`),
    db.prepare(`SELECT 1 AS ok FROM catalogo LIMIT 1`),
    db.prepare(`SELECT 1 AS ok FROM documentos WHERE estado = 'EMITIDO' LIMIT 1`),
  ]);
  const perfil = (res[0]?.results?.[0] || null) as { nombre_razon_social?: string; rif?: string } | null;
  const perfilOk = Boolean(perfil && String(perfil.nombre_razon_social || "").trim().length >= 2 && String(perfil.rif || "").trim().length >= 6);
  const tasaOk = Boolean(res[1]?.results?.length);
  const clienteOk = Boolean(res[2]?.results?.length);
  const catalogoOk = Boolean(res[3]?.results?.length);
  const docOk = Boolean(res[4]?.results?.length);
  const pasos = [
    { id: "perfil", titulo: "Completa tu perfil fiscal y RIF", hecho: perfilOk, ruta: "#/ajustes" },
    { id: "tasa", titulo: "Verifica o sincroniza la tasa BCV", hecho: tasaOk, ruta: "#/ajustes" },
    { id: "cliente", titulo: "Registra tu primer cliente", hecho: clienteOk, ruta: "#/clientes" },
    { id: "catalogo", titulo: "Agrega un producto o servicio", hecho: catalogoOk, ruta: "#/catalogo" },
    { id: "factura", titulo: "Emite tu primera factura o presupuesto", hecho: docOk, ruta: "#/factura" },
  ];
  const completados = pasos.filter((p) => p.hecho).length;
  return c.json({ ok: true, completados, total: pasos.length, listo: completados === pasos.length, pasos });
});

app.route("/api/inquilinos", inquilinos);
app.route("/api/demo", demo);
app.route("/api/clientes", clientes);
app.route("/api/catalogo", catalogo);
app.route("/api/documentos", documentos);
app.route("/api/sistema", sistema);
app.route("/api/pagos", pagos);
app.route("/api/proveedores", proveedores);
app.route("/api/compras", compras);
app.route("/api/guias", guias);
app.route("/api/contingencia", contingencia);
app.route("/api/existencias", existencias);
app.route("/api/informes/comercial", informesComerciales);
app.route("/api/informes", informes);
app.route("/api/usuarios", usuarios);
app.route("/api/cuenta", cuenta);
app.route("/api/sistema/restaurar", restaurar);
app.route("/api/correo", webhookCorreo);
app.route("/api/correos", correos);

app.notFound((c) => c.json({ ok: false, error: "No encontramos el recurso o la pantalla solicitada. Verifica e intenta de nuevo." }, 404));
app.onError((e, c) => {
  if (e instanceof ErrorPayloadGrande) {
    return c.json({ ok: false, error: e.message }, 413);
  }
  if (e instanceof ErrorLlaveMaestra) {
    return c.json({ ok: false, error: e.message, codigo: e.codigo }, 503);
  }
  const ref = crypto.randomUUID().slice(0, 8).toUpperCase();
  console.error(`[500:${ref}] ${c.req.method} ${c.req.path}:`, e);
  const u = c.get("usuario");
  const envObj = c.env as unknown as Record<string, unknown>;
  if (u && esSuperAdmin(u.rol, u.email, envObj)) {
    const raw = String((e as Error)?.message ?? e ?? "")
      .replace(/https?:\/\/\S+/gi, "[url]")
      .replace(/bearer\s+\S+/gi, "[token]")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 140);
    return c.json(
      { ok: false, error: `Ocurrió un error interno (Ref. ${ref}: ${raw || "error inesperado"}). Revisa el registro del servidor para más detalle.`, ref },
      500
    );
  }
  return c.json(
    { ok: false, error: `Ocurrió un inconveniente temporal en el servidor. Intenta de nuevo en unos segundos (Ref. ${ref}).`, ref },
    500
  );
});

// Tarea programada (Cron Trigger de Cloudflare Workers v5.0.0):
// - Cron Nocturno ("*/2 6-7 * * *" = 2:00 AM – 3:58 AM VET, 60 turnos/noche con candado exclusivo; 1 empresa/turno en Plan Free):
//   Ejecuta mantenimiento completo: auto-bindings D1, salud/sanación/optimización de todas las BD, respaldos R2 general y por cliente,
//   cierre mensual (días 1–5), cobro SaaS (día 1), limpieza de sesiones/demo, log en _mt_mantenimiento_logs y correo resumen.
// - Cron Diurno ("0 12,17,22 * * *" = 8:00 AM, 1:00 PM y 6:00 PM VET — Silencio diurno estricto de 6 AM a 9 PM):
//   ÚNICAMENTE consulta la tasa BCV oficial (1 petición + 1 fila en la base principal) y limpia DB_DEMO si ya expiró.
//   CERO respaldos R2, CERO auditorías masivas y CERO toques a bases de clientes en horario comercial.
(app as unknown as { scheduled: (event: unknown, env: Env["Bindings"]) => Promise<void> }).scheduled = async (event, env) => {
  const rawDb = env.DB;
  if (!rawDb) return;
  await migrar(rawDb);
  await asegurarTablasMultiTenant(rawDb);
  const planOverrideCron = await leerOverridePlanCacheado(rawDb, { forzar: true });
  const envObj = aplicarOverridePlanEnv(env as unknown as Record<string, unknown>, planOverrideCron);
  await cargarLlavesLegadas(rawDb);

  const cronExpr = String((event as { cron?: string } | null)?.cron || "").trim();
  if (esCronMantenimientoNocturno(cronExpr)) {
    await ejecutarMantenimientoNocturno(rawDb, envObj, { tipo: "NOCTURNO_AUTO" }).catch((e) =>
      console.error("[mantenimiento-nocturno-cron]:", e)
    );
    return;
  }

  // Modo Diurno Ultraligero (6:00 AM – 9:00 PM VET): solo tasa BCV global + limpieza Demo expirada (sin tocar BD de clientes)
  await obtenerTasaBcvGlobal(rawDb, { forzar: true, permitirRed: true, env: envObj }).catch(() => null);
  await limpiarDemoExpiradaSiCorresponde(rawDb, envObj).catch((e) => console.error("[demo-cron]:", e));
};

export default app;
