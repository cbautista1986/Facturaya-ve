// Utilidades compartidas por todas las pantallas.
try {
  for (const obj of [window, Window?.prototype]) {
    const d = obj && Object.getOwnPropertyDescriptor(obj, "fetch");
    if (d && !d.writable && !d.set && d.configurable !== false) {
      let fn = d.get ? d.get.call(window) : d.value;
      Object.defineProperty(obj, "fetch", { configurable: true, enumerable: true, get: () => fn, set: (v) => { if (typeof v === "function") fn = v; } });
    }
  }
} catch {}
export const raiz = document.getElementById("app");
const burbuja = document.getElementById("burbuja");
export const $ = (s) => raiz.querySelector(s);
export const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const bs = (n) => Number(n).toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const usd = (centavos) => (centavos == null ? "—" : `$ ${bs(centavos / 100)}`); // centavos -> "$ 12,50"
export const aTexto = (centavos) => (centavos == null ? "" : (centavos / 100).toFixed(2).replace(".", ",")); // centavos -> "12,50"
export const fechaLocal = (f) => {
  if (f == null || f === "") return "—";
  const s = String(f).trim();
  const soloFecha = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (soloFecha) return `${soloFecha[3]}/${soloFecha[2]}/${soloFecha[1]}`;
  if (/^\d{9,13}$/.test(s)) {
    const n = Number(s);
    return new Date(s.length <= 10 ? n * 1000 : n).toLocaleString("es-VE", { dateStyle: "short", timeStyle: "short" });
  }
  const iso = s.replace(" ", "T");
  const d = new Date(/(Z|[+-]\d{2}:?\d{2})$/i.test(iso) ? iso : `${iso}Z`);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleString("es-VE", { dateStyle: "short", timeStyle: "short" });
};
export const ERROR = `<p class="error" role="alert" hidden></p>`;

export function fijarInquilinoTab(cod) {
  try {
    if (cod) sessionStorage.setItem("inq_tab", String(cod));
    else sessionStorage.removeItem("inq_tab");
  } catch {}
}

export function traducirErrorHttp(status, mensajeBruto = "") {
  const limpio = String(mensajeBruto ?? "").trim();
  const pareceTecnico = !limpio
    || /^error\s+\d{3}$/i.test(limpio)
    || /SQLITE_|D1_ERROR|TypeError|SyntaxError|ReferenceError|Unexpected token|Failed to fetch|NetworkError/i.test(limpio);
  if (!pareceTecnico) return limpio;
  switch (Number(status)) {
    case 400: return "Revisa los datos ingresados: falta algún campo obligatorio o tiene un formato incorrecto.";
    case 401: return "Tu sesión venció o no has iniciado sesión. Ingresa de nuevo con tu correo y contraseña.";
    case 403: return "No tienes permiso para realizar esta acción con tu rol actual.";
    case 404: return "No encontramos el registro o la pantalla que buscas. Actualiza la página e intenta de nuevo.";
    case 408: return "La solicitud tardó demasiado por señal lenta. Intenta de nuevo en unos segundos.";
    case 413: return "El archivo o imagen que intentas subir es demasiado grande. Usa uno más liviano e intenta de nuevo.";
    case 429: return "Hiciste demasiados intentos seguidos. Espera un minuto antes de volver a intentar.";
    case 502:
    case 504: return "Un servicio externo (como BCV o la Imprenta Digital) no respondió a tiempo. Intenta de nuevo en unos segundos.";
    case 503: return "El sistema está en mantenimiento breve o temporalmente ocupado. Intenta de nuevo en un momento.";
    default: return "Ocurrió un inconveniente temporal con el servidor. Intenta de nuevo en unos segundos.";
  }
}

export async function api(ruta, metodo = "GET", cuerpo) {
  const headers = {};
  if (cuerpo) headers["Content-Type"] = "application/json";
  try {
    const inqTab = sessionStorage.getItem("inq_tab");
    if (inqTab && ruta !== "login") headers["X-Inquilino"] = inqTab;
  } catch {}
  const inicioMs = Date.now();
  let r;
  try {
    r = await fetch(`/api/${ruta}`, {
      method: metodo,
      headers,
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
  } catch {
    try { window.dispatchEvent(new CustomEvent("facturaya:red-caida")); } catch {}
    throw new Error(
      navigator.onLine === false
        ? "Sin conexión a internet. Verifica tu señal y vuelve a intentar."
        : "Conexión inestable o interrumpida con el servidor. Intenta de nuevo en unos segundos."
    );
  }
  const duracionMs = Date.now() - inicioMs;
  if (duracionMs >= 4000) {
    try { window.dispatchEvent(new CustomEvent("facturaya:red-lenta", { detail: { ms: duracionMs } })); } catch {}
  } else {
    try { window.dispatchEvent(new CustomEvent("facturaya:red-ok")); } catch {}
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(traducirErrorHttp(r.status, j.error));
    err.status = r.status;
    err.codigo = j.codigo || "";
    err.datos = j;
    if (r.status === 503 && j.mantenimiento) {
      err.mantenimiento = true;
      err.mensaje_mantenimiento = j.mensaje || j.error || "";
      fijarInquilinoTab("");
      try { window.dispatchEvent(new CustomEvent("facturaya:mantenimiento", { detail: j })); } catch {}
    }
    if (j.demo_expirado) {
      err.demo_expirado = true;
      if (ruta !== "login") {
        fijarInquilinoTab("");
        try { window.dispatchEvent(new CustomEvent("facturaya:demo-expirado", { detail: j })); } catch {}
      }
    }
    throw err;
  }
  if (ruta === "logout" || (ruta === "estado" && j && (j.sesion === false || j.instalado === false))) {
    fijarInquilinoTab("");
  } else if (j && typeof j.inquilino_actual === "string" && j.inquilino_actual) {
    fijarInquilinoTab(j.inquilino_actual);
  }
  return j;
}

let tAviso;
export function aviso(texto) {
  burbuja.textContent = texto; burbuja.hidden = false;
  clearTimeout(tAviso); tAviso = setTimeout(() => (burbuja.hidden = true), 2400);
}

// Diálogo de confirmación propio de la app (no usa window.confirm, que puede bloquearse en iframes/WebViews)
export function confirmar(mensaje, { titulo = "Confirmar acción", ok = "Confirmar", cancelar = "Cancelar", peligro = false } = {}) {
  return new Promise((resolve) => {
    const fondo = document.createElement("div");
    fondo.className = "modal-fondo";
    fondo.setAttribute("role", "dialog");
    fondo.setAttribute("aria-modal", "true");
    const caja = document.createElement("div");
    caja.className = "modal-caja tarjeta";
    const h = document.createElement("h2");
    h.className = "modal-titulo";
    h.textContent = titulo;
    const p = document.createElement("p");
    p.className = "modal-texto";
    p.textContent = mensaje;
    const acciones = document.createElement("div");
    acciones.className = "dos-botones modal-acciones";
    const btnNo = document.createElement("button");
    btnNo.type = "button";
    btnNo.className = "boton chico contorno-azul";
    btnNo.textContent = cancelar;
    const btnSi = document.createElement("button");
    btnSi.type = "button";
    btnSi.className = peligro ? "boton chico rojo" : "boton chico";
    btnSi.textContent = ok;
    let cerrado = false;
    const cerrar = (valor) => {
      if (cerrado) return;
      cerrado = true;
      document.removeEventListener("keydown", onKey);
      fondo.remove();
      resolve(valor);
    };
    const onKey = (ev) => {
      if (ev.key === "Escape") cerrar(false);
    };
    btnNo.addEventListener("click", () => cerrar(false));
    btnSi.addEventListener("click", () => cerrar(true));
    fondo.addEventListener("click", (ev) => { if (ev.target === fondo) cerrar(false); });
    document.addEventListener("keydown", onKey);
    acciones.append(btnNo, btnSi);
    caja.append(h, p, acciones);
    fondo.append(caja);
    document.body.append(fondo);
    btnSi.focus({ preventScroll: true });
  });
}

// Leyendas: al dejar presionado medio segundo cualquier elemento con data-ayuda
let pulso;
document.addEventListener("pointerdown", (e) => {
  const el = e.target.closest("[data-ayuda]");
  if (el) pulso = setTimeout(() => aviso(el.dataset.ayuda), 500);
});
for (const ev of ["pointerup", "pointercancel", "pointerleave", "scroll"]) document.addEventListener(ev, () => clearTimeout(pulso), true);

document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-ver-clave]");
  if (!btn) return;
  const id = btn.dataset.verClave;
  const inp = (id && document.getElementById(id)) || btn.closest(".campo-clave")?.querySelector("input");
  if (!inp) return;
  const mostrar = inp.type === "password";
  inp.type = mostrar ? "text" : "password";
  btn.textContent = mostrar ? "🙈" : "👁️";
  btn.setAttribute("aria-pressed", String(mostrar));
  btn.setAttribute("aria-label", mostrar ? "Ocultar contraseña" : "Mostrar contraseña");
  inp.focus({ preventScroll: true });
});

export const campo = (id, etiqueta, valor = "", tipo = "text", extra = "") => {
  const inputHtml = `<input id="${id}" name="${id}" type="${tipo}" value="${esc(valor)}" ${extra}>`;
  if (tipo === "password") {
    return `<label for="${id}">${etiqueta}</label><div class="campo-clave">${inputHtml}<button type="button" class="btn-ver-clave" data-ver-clave="${id}" aria-label="Mostrar contraseña" aria-pressed="false" title="Mostrar u ocultar contraseña">👁️</button></div>`;
  }
  return `<label for="${id}">${etiqueta}</label>${inputHtml}`;
};

export function enviar(form, accion) {
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const boton = form.querySelector("button[type=submit]"), err = form.querySelector(".error");
    boton.disabled = true; err.hidden = true;
    try { await accion(Object.fromEntries(new FormData(form))); }
    catch (ex) { err.textContent = ex.message; err.hidden = false; }
    finally { boton.disabled = false; }
  });
}

// Barra inferior: destino "#/ruta" = pantalla lista; "Fase N" = todavía no existe
const NAV = [
  ["inicio", "🏠", "Inicio", "#/inicio"], ["factura", "🧾", "Factura", "#/factura", "caja"], ["clientes", "👥", "Clientes", "#/clientes", "caja"],
  ["pagos", "💳", "Pagos", "#/pagos", "caja"], ["inventario", "📦", "Inventario", "#/inventario", "inventario"],
  ["informes", "📊", "Libros", "#/informes", "informes_contador"],
];
// Permisos de quien tiene la sesión (los manda el servidor en /api/estado). Solo sirven para MOSTRAR u ocultar: el servidor es quien los hace cumplir.
// Se guardan en globalThis para mantener una única fuente de verdad incluso ante cachés parciales de ES Modules.
if (!Array.isArray(globalThis.__FACTURAYA_PERMISOS__)) globalThis.__FACTURAYA_PERMISOS__ = [];
export const fijarPermisos = (p) => { globalThis.__FACTURAYA_PERMISOS__ = Array.isArray(p) ? p : []; };
export const puede = (p) => Array.isArray(globalThis.__FACTURAYA_PERMISOS__) && globalThis.__FACTURAYA_PERMISOS__.includes(p);
export function navegacion(activo) {
  return `<nav class="nav">${NAV.filter(([, , , , req]) => !req || puede(req)).map(([id, icono, nombre, destino]) =>
    `<button data-nombre="${nombre}" data-destino="${destino}" data-ayuda="${nombre}" class="${id === activo ? "activo" : ""}"><span>${icono}</span>${nombre}</button>`).join("")}</nav>`;
}
// Enlaza todos los botones con data-destino de la pantalla actual
export function activar() {
  raiz.querySelectorAll("[data-destino]").forEach((b) => b.addEventListener("click", () => {
    const d = b.dataset.destino;
    if (d.startsWith("#")) location.hash = d; else aviso(`${b.dataset.nombre} llega en la ${d}`);
  }));
}

// Teléfonos: la persona escribe como quiera y se guarda siempre igual (código de país + número, sin "+" ni espacios).
// Devuelve null si está vacío, { error } si no se entiende, o { digitos: "584141234567", bonito: "+58 414 123 4567" }.
// Debe comportarse igual que normalizarWhatsapp() de src/comun.ts.
const MSG_VE = "Un celular venezolano tiene 10 dígitos y empieza por 4 (ejemplo: 0414-1234567).";
const MSG_OTRO = "No reconozco ese número. Escríbelo como 0414-1234567, o con + y el código del país (ejemplo: +1 305 555 1234).";
export function telefono(texto) {
  const t = String(texto ?? "").trim();
  if (!t) return null;
  let d = t.replace(/\D/g, "");
  const conCodigo = t.startsWith("+") || d.startsWith("00");
  if (d.startsWith("00")) d = d.slice(2);
  if (conCodigo) { if (d.startsWith("580")) d = "58" + d.slice(3); }
  else if (d.startsWith("0")) d = "58" + d.replace(/^0+/, "");
  else if (d.length === 10 && d[0] === "4") d = "58" + d;
  const venezolano = d.startsWith("58");
  if (venezolano && !/^584\d{9}$/.test(d)) return { error: MSG_VE };
  if (!/^\d{8,15}$/.test(d) || d.startsWith("0") || (!conCodigo && !venezolano)) return { error: MSG_OTRO };
  return { digitos: d, bonito: venezolano ? `+58 ${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}` : `+${d}` };
}

// ---- Archivos y PDF (los usan Factura y Pagos)
let promesaPdf;
export const cargarPdfLib = () => (window.PDFLib ? Promise.resolve(window.PDFLib) : (promesaPdf ??= new Promise((ok, mal) => {
  const s = document.createElement("script"); s.src = "/vendor/pdf-lib.min.js";
  s.onload = () => ok(window.PDFLib); s.onerror = () => { promesaPdf = null; mal(new Error("No se pudo cargar el generador de PDF.")); };
  document.head.appendChild(s);
})));
export function descargar(blob, nombre) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = nombre; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
export async function compartir(blob, nombre) { // menú Compartir del celular (WhatsApp, Gmail...); si no existe, descarga
  const archivo = new File([blob], nombre, { type: "application/pdf" });
  if (navigator.canShare?.({ files: [archivo] })) { await navigator.share({ files: [archivo], title: nombre }); return; }
  descargar(blob, nombre); aviso("Tu navegador no puede compartir archivos: se descargó el PDF.");
}
export function abrirEnlace(url) { const a = document.createElement("a"); a.href = url; a.target = "_blank"; a.rel = "noopener"; a.click(); }

// ---- Verificación anti-bots opcional (Cloudflare Turnstile, solo se carga si está configurada)
let promesaTurnstile;
function cargarTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  return (promesaTurnstile ??= new Promise((ok, mal) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.defer = true;
    s.onload = () => ok(window.turnstile);
    s.onerror = () => { promesaTurnstile = null; mal(new Error("No se pudo cargar la verificación anti-bots.")); };
    document.head.appendChild(s);
  }));
}

export function montarTurnstile(contenedor, siteKey, accion = "") {
  if (!contenedor || !siteKey) return { token: () => "", reset: () => {} };
  let widgetId = null, ultimoToken = "";
  cargarTurnstile().then((ts) => {
    if (!ts || !contenedor.isConnected) return;
    const opts = {
      sitekey: siteKey,
      theme: "auto",
      callback: (t) => { ultimoToken = t || ""; },
      "expired-callback": () => { ultimoToken = ""; },
      "error-callback": () => { ultimoToken = ""; },
    };
    if (accion) opts.action = accion;
    widgetId = ts.render(contenedor, opts);
  }).catch(() => {});
  return {
    token: () => {
      if (widgetId != null && window.turnstile) return window.turnstile.getResponse(widgetId) || ultimoToken;
      return ultimoToken;
    },
    reset: () => {
      ultimoToken = "";
      if (widgetId != null && window.turnstile) window.turnstile.reset(widgetId);
    },
  };
}

// Etiqueta normativa dinámica según providencia_facturacion_vigente y fecha (transición hasta 19-abr-2027)
export function etiquetaProvidencia(fechaIso, provObj) {
  if (provObj?.etiqueta_corta && !fechaIso) return provObj.etiqueta_corta;
  const f = String(fechaIso ?? "").trim().slice(0, 10) || new Date().toISOString().slice(0, 10);
  const corte = provObj?.fecha_entrada_vigor || "2027-04-19";
  return f < corte ? "SNAT/2024/000102 (adecuación SNAT/2026/00093)" : "SNAT/2026/00093";
}

