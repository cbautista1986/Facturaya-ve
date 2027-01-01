// Entrada de la aplicación: instalador, login, inicio, ajustes y panel Multi-Tenant Súper Admin.
import { $, raiz, esc, bs, usd, fechaLocal, api, aviso, campo, enviar, montarTurnstile, navegacion, activar, fijarPermisos, fijarInquilinoTab, puede, etiquetaProvidencia, ERROR } from "./comun.js?v=20270101v744";
import { estadoSemaforoTasaBcv, aTasaE8 } from "./dinero.js?v=20270101v744";
import { pantallaCodigo, vistaRecuperar, vistaCambiarClave, vistaUsuarios, formularioCodigo, enlazarCodigo } from "./usuarios.js?v=20270101v744";
import { iniciarPwaYConectividad, botonInstalarPwaHtml, enlazarBotonesPwa, puedeMostrarBotonInstalar } from "./pwa.js?v=20270101v744";

// Carga bajo demanda (v7.2.0): los módulos internos solo se descargan tras iniciar sesión o abrir su sección,
// acelerando la portada pública en móviles y datos lentos.
const modRestaurar = () => import("./restaurar.js?v=20270101v744");
const modMedio = () => import("./medio.js?v=20270101v744");
const modClientes = () => import("./clientes.js?v=20270101v744");
const modCatalogo = () => import("./catalogo.js?v=20270101v744");
const modFactura = () => import("./factura.js?v=20270101v744");
const modGuias = () => import("./guias.js?v=20270101v744");
const modContingencia = () => import("./contingencia.js?v=20270101v744");
const modPagos = () => import("./pagos.js?v=20270101v744");
const modCompras = () => import("./compras.js?v=20270101v744");
const modInformes = () => import("./informes.js?v=20270101v744");
const modQr = () => import("./qr.js?v=20270101v744");
const modCorreos = () => import("./correos.js?v=20270101v744");
const modInquilinos = () => import("./inquilinos.js?v=20270101v744");

const NEGOCIO = [
  ["nombre_razon_social", "🏷️ Nombre o razón social (según RIF SENIAT)"],
  ["rif", "🪪 RIF fiscal (ej: V-12345678-0 o J-12345678-9)"],
  ["direccion_fiscal", "📍 Domicilio fiscal completo (según RIF)"],
  ["representante_nombre", "👤 Nombre completo del Administrador / Representante Legal"],
  ["representante_cedula", "🪪 Cédula de Identidad del Administrador (ej: V-12345678)"],
  ["telefono", "📞 Teléfono / WhatsApp de contacto"],
  ["email", "✉️ Correo del negocio"],
];
let estado = {};

const URL_PORTAL_OFICIAL = "https://facturayave.com";
const ICONO_WA_SVG = `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.5 0 .16 5.34.16 11.9c0 2.1.55 4.15 1.59 5.95L0 24l6.33-1.66a11.84 11.84 0 0 0 5.73 1.46h.01c6.56 0 11.9-5.34 11.9-11.9 0-3.18-1.24-6.17-3.45-8.42ZM12.07 21.8h-.01a9.87 9.87 0 0 1-5.04-1.38l-.36-.21-3.76.99 1-3.66-.24-.38a9.84 9.84 0 0 1-1.51-5.26c0-5.45 4.44-9.89 9.91-9.89 2.65 0 5.13 1.03 7 2.9a9.83 9.83 0 0 1 2.9 7c0 5.46-4.44 9.89-9.89 9.89Zm5.42-7.41c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.07-.15-.67-1.61-.92-2.21-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.22 3.08.15.2 2.1 3.21 5.08 4.5.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.69.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35Z"/></svg>`;

function datosWhatsappContacto(modo = "comercial") {
  const raw = estado?.whatsapp_contacto;
  if (!raw) return null;
  const activo = raw === true || (typeof raw === "object" && (raw.activo === true || Boolean(raw.digitos))) || (typeof raw === "string" && raw.trim().length > 0);
  if (!activo) return null;
  // Nunca se expone el número en el HTML ni en el cliente: la redirección ocurre en el servidor (/api/contacto/whatsapp).
  return { url: modo === "soporte" ? "/api/contacto/whatsapp?modo=soporte" : "/api/contacto/whatsapp" };
}

const REGIMENES_UI = {
  FORMAL: {
    etiqueta: "🩺 Contribuyente Formal",
    insignia: "azul",
    corto: "Formal (Exento IVA)",
    ayuda: "Para médicos, psicólogos, odontólogos y actividades 100% exentas (Art. 8 Ley IVA). Factura con IVA 0%, sin IGTF e imprime la leyenda obligatoria «CONTRIBUYENTES FORMALES DEL IVA · Sin derecho a crédito fiscal».",
  },
  ORDINARIO: {
    etiqueta: "🏢 Contribuyente Ordinario",
    insignia: "verde",
    corto: "Ordinario",
    ayuda: "Para la mayoría de profesionales, comercios y empresas en Venezuela. Cobra IVA (16%, 8% o Exento) y NO cobra IGTF (0% incluso si te pagan en divisas).",
  },
  ESPECIAL: {
    etiqueta: "⭐ Contribuyente Especial (SPE)",
    insignia: "ambar",
    corto: "Especial (SPE)",
    ayuda: "Solo para empresas calificadas formalmente por el SENIAT como Sujeto Pasivo Especial (SPE). Cobra IVA y habilita la percepción y declaración de IGTF (3% SNAT/2022/000013) en pagos en divisas.",
  },
};
const infoRegimen = (tipo) => REGIMENES_UI[tipo] || REGIMENES_UI.ORDINARIO;
const opcionesRegimenHtml = (actual = "ORDINARIO") => [
  ["ORDINARIO", "🏢 Contribuyente Ordinario (Estándar — IVA normal, sin IGTF)"],
  ["FORMAL", "🩺 Contribuyente Formal (Médicos / Psicólogos / Exentos — IVA 0%, sin IGTF)"],
  ["ESPECIAL", "⭐ Contribuyente Especial / SPE (Designado SENIAT — IVA + IGTF 3%)"],
].map(([v, t]) => `<option value="${v}" ${v === actual ? "selected" : ""}>${t}</option>`).join("");

function correoCorporativo(usuario) {
  // Ensamblado dinámico para evitar que bots raspadores lean correos en texto plano en el HTML estático.
  return [usuario, ["facturayave", "com"].join(".")].join("@");
}

async function copiarTextoSeguro(texto) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(texto);
      return true;
    }
  } catch { /* fallback silencioso */ }
  return false;
}

document.addEventListener("click", async (e) => {
  const btnCorreoCom = e.target.closest("[data-correo-comercial]");
  if (btnCorreoCom) {
    const dir = correoCorporativo("contacto");
    const copiado = await copiarTextoSeguro(dir);
    aviso(copiado ? `✉️ ${dir} copiado al portapapeles` : `✉️ Correo comercial: ${dir}`);
    const a = document.createElement("a");
    a.href = `mailto:${dir}?subject=${encodeURIComponent("Solicitud de información — FacturaYa Venezuela")}`;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    return;
  }
  const btnCopiar = e.target.closest("[data-copiar-correo]");
  if (btnCopiar) {
    const dir = correoCorporativo(btnCopiar.dataset.copiarCorreo || "soporte");
    const copiado = await copiarTextoSeguro(dir);
    aviso(copiado ? `📋 ${dir} copiado ✅` : `✉️ ${dir}`);
    return;
  }
  const btnEscribir = e.target.closest("[data-escribir-correo]");
  if (btnEscribir) {
    const u = btnEscribir.dataset.escribirCorreo || "soporte";
    const dir = correoCorporativo(u);
    const asunto = u === "pagos"
      ? `Pagos / Suscripción — ${estado?.negocio?.nombre_razon_social || "FacturaYa Venezuela"}`
      : `Soporte Técnico — ${estado?.negocio?.nombre_razon_social || "FacturaYa Venezuela"}`;
    const a = document.createElement("a");
    a.href = `mailto:${dir}?subject=${encodeURIComponent(asunto)}`;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    return;
  }
});

// Optimiza el logo en el navegador (<canvas>) para guardarlo gratis en D1 (máx. 360x140 PNG)
function optimizarLogo(archivo) {
  return new Promise((resolve, reject) => {
    if (!archivo || !archivo.type.startsWith("image/")) return reject(new Error("Elige una imagen PNG, JPG o WebP."));
    const lector = new FileReader();
    lector.onerror = () => reject(new Error("No se pudo leer la imagen."));
    lector.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Formato de imagen no compatible."));
      img.onload = () => {
        const maxW = 360, maxH = 140;
        const escala = Math.min(maxW / img.width, maxH / img.height, 1);
        const w = Math.max(1, Math.round(img.width * escala));
        const h = Math.max(1, Math.round(img.height * escala));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        let dataUrl = canvas.toDataURL("image/png");
        if (dataUrl.length > 180000) dataUrl = canvas.toDataURL("image/jpeg", 0.85);
        resolve(dataUrl);
      };
      img.src = lector.result;
    };
    lector.readAsDataURL(archivo);
  });
}

function inicialesNegocio(nombre) {
  const palabras = String(nombre ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!palabras.length) return "";
  if (palabras.length === 1) return palabras[0].slice(0, 2).toUpperCase();
  return `${palabras[0][0]}${palabras[1][0]}`.toUpperCase();
}

function logoHeader(n) {
  if (n?.logo_base64 && String(n.logo_base64).startsWith("data:image/")) {
    return `<span class="logo logo-con-img"><img src="${esc(n.logo_base64)}" alt="Logo" class="logo-img"></span>`;
  }
  const ini = inicialesNegocio(n?.nombre_razon_social);
  if (ini) {
    return `<span class="logo logo-avatar" title="Sin logo cargado — puedes subir el tuyo en Ajustes" aria-label="Sin logo (${esc(ini)})">${esc(ini)}</span>`;
  }
  return `<span class="logo logo-avatar" title="Sin logo cargado — puedes subir el tuyo en Ajustes" aria-label="Sin logo"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21h18"/><path d="M5 21V7l8-4v18"/><path d="M19 21V11l-6-4"/><path d="M9 9v.01"/><path d="M9 12v.01"/><path d="M9 15v.01"/><path d="M9 18v.01"/></svg></span>`;
}

let timerDemo = null;
function formatoRelojDemo(segTotal) {
  const s = Math.max(0, Math.floor(Number(segTotal) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
}

function detenerRelojDemo() {
  if (timerDemo) {
    clearInterval(timerDemo);
    timerDemo = null;
  }
}

function montarBarraDemo() {
  detenerRelojDemo();
  const d = estado?.demo;
  const superAdmin = puede("super");
  const codAct = estado?.inquilino_actual || estado?.inquilino_activo || "principal";
  if (!d || !d.activo) {
    if (superAdmin && codAct === "DB_DEMO") {
      const cont = document.createElement("aside");
      cont.className = "barra-demo";
      cont.id = "barra-demo";
      cont.setAttribute("aria-label", "Salida de Entorno Demo");
      cont.innerHTML = `<div class="barra-demo-top">
        <div class="barra-demo-tit"><span>🧪 ENTORNO DEMO FINALIZADO</span></div>
        <button type="button" class="boton chico" id="demo-salir-super">↩️ Volver a Principal</button>
      </div>`;
      raiz.prepend(cont);
      $("#demo-salir-super")?.addEventListener("click", async () => {
        try {
          fijarInquilinoTab("");
          await api("inquilinos/cambiar", "POST", { codigo: "principal" });
          aviso("De vuelta en tu empresa principal ✅");
          location.hash = "#/inquilinos/demo";
          await ruta();
        } catch (e) { aviso(e.message); }
      });
    }
    return;
  }
  const reg = infoRegimen(d.regimen);
  const cont = document.createElement("aside");
  cont.className = "barra-demo";
  cont.id = "barra-demo";
  cont.setAttribute("aria-label", "Entorno Demo Activo");
  const cuotaCorreoTxt = d.correo_habilitado
    ? ` · ✉️ Correos de prueba: <b>${d.correos_enviados}/${d.max_correos}</b> (redirigidos a ${esc(d.email_prospecto_mascara)})`
    : " · ✉️ Envío de correos desactivado en esta demo";
  cont.innerHTML = `
    <div class="barra-demo-top">
      <div class="barra-demo-tit">
        <span>🧪 MODO DEMO · ${esc(reg.corto)}</span>
        <span class="barra-demo-reloj" id="demo-reloj">${formatoRelojDemo(d.segundos_restantes)}</span>
      </div>
      ${superAdmin ? `<button type="button" class="boton chico" id="demo-salir-super">↩️ Volver a Principal</button>` : ""}
    </div>
    <div class="barra-demo-sub">Datos ficticios sin validez fiscal · Vence: <b>${esc(d.expira_hora_caracas || "")}</b>${cuotaCorreoTxt}</div>
    <details class="demo-guia">
      <summary>🧭 ¿Qué probar en esta demo? (4 pasos rápidos)</summary>
      <ol>
        <li><b>Facturar o Presupuestar:</b> entra a <b>🧾 Factura</b>, emite una factura nueva o convierte un presupuesto y descarga su PDF (con marca de agua demo).</li>
        <li><b>Cobros y Recibos:</b> entra a <b>💳 Pagos</b>, registra un abono en Bolívares o Divisas (opcionalmente con banco, referencia única o billetes/vuelto) y genera el recibo PDF.</li>
        <li><b>Libros SENIAT:</b> entra a <b>📊 Libros</b> y revisa los 6 meses precargados (Libro de Ventas, Compras, IVA${d.regimen === "ESPECIAL" ? ", IGTF 3%, Retenciones SPE" : ""} e ISLR) en Excel CSV y PDF.</li>
        <li><b>Roles:</b> cierra sesión y prueba entrar como <b>Cajero</b> (sin ver costos ni ganancias) o <b>Contador</b> (solo lectura contable).</li>
      </ol>
    </details>`;
  raiz.prepend(cont);
  $("#demo-salir-super")?.addEventListener("click", async () => {
    try {
      fijarInquilinoTab("");
      await api("inquilinos/cambiar", "POST", { codigo: "principal" });
      aviso("De vuelta en tu empresa principal ✅");
      location.hash = "#/inquilinos/demo";
      await ruta();
    } catch (e) { aviso(e.message); }
  });
  const expiraMs = Number(d.expira_en || 0) * 1000;
  if (expiraMs > 0) {
    timerDemo = setInterval(() => {
      const el = document.getElementById("demo-reloj");
      if (!el) { detenerRelojDemo(); return; }
      const rest = Math.max(0, Math.floor((expiraMs - Date.now()) / 1000));
      el.textContent = formatoRelojDemo(rest);
      if (rest <= 0) {
        detenerRelojDemo();
        ruta();
      }
    }, 1000);
  }
}

function barraSuper() {
  if (!puede("super")) return "";
  const cod = estado.inquilino_actual || estado.inquilino_activo || "principal";
  if (cod === "DB_DEMO") return "";
  const mant = estado.mantenimiento_despliegue;
  const alertaMant = mant?.activo
    ? `<div class="barra-mant-super" role="alert">
        <div>🔒 <b>MODO MANTENIMIENTO ACTIVO</b> · Solo tú (Súper Admin) puedes acceder · Etapa: <b>${esc(mant.etapa || "SESIONES_CERRADAS")}</b></div>
        <button type="button" class="boton chico" data-destino="#/inquilinos/builds">🚀 Controlar / Reabrir</button>
      </div>`
    : "";
  return `${alertaMant}<div class="barra-super">
    <div><small>👑 MODO SÚPER ADMIN · VIENDO NEGOCIO:</small><b>🏢 ${esc(estado.negocio?.nombre_razon_social || "Principal")} (${esc(cod)})</b></div>
    <button type="button" class="boton chico" data-destino="#/inquilinos">Mis Inquilinos</button>
  </div>`;
}

function vistaInstalar() {
  raiz.innerHTML = `<section class="tarjeta">
    <div class="instalar-marca">
      <img src="/logo-oficial.png?v=20270101v744" alt="FacturaYa Venezuela" width="52" height="52">
      <div>
        <h1 style="margin:0">Bienvenido a FacturaYa Venezuela</h1>
        <p class="suave" style="margin:4px 0 0">Configuración inicial del contribuyente conforme a la normativa SENIAT (${esc(etiquetaProvidencia(null, estado?.providencia_vigente))}).</p>
      </div>
    </div>
    <form id="f">
      ${campo("nombre", "👤 Nombre o razón social", "", "text", 'required autocomplete="organization"')}
      ${campo("rif", "🪪 RIF fiscal (ej: V-12345678-0 o J-12345678-9)", "", "text", 'required placeholder="V-12345678-0 o J-12345678-9"')}
      ${campo("direccion", "📍 Domicilio fiscal", "", "text", 'required autocomplete="street-address"')}
      ${campo("telefono", "📞 Teléfono", "", "tel", 'autocomplete="tel"')}
      ${campo("email", "✉️ Correo del administrador", "", "email", 'required autocomplete="username"')}
      <label for="tipo_contribuyente">⚖️ Condición Fiscal / Tipo de Contribuyente (SENIAT)</label>
      <select id="tipo_contribuyente" name="tipo_contribuyente">
        ${opcionesRegimenHtml("ORDINARIO")}
      </select>
      <p class="pista" id="inst-regimen-pista">${esc(infoRegimen("ORDINARIO").ayuda)}</p>
      <label for="medio_facturacion">🧾 Modalidad digital (${esc(etiquetaProvidencia(null, estado?.providencia_vigente))})</label>
      <select id="medio_facturacion" name="medio_facturacion">
        <option value="APP_SENIAT" selected>📱 Sistema Digital SENIAT (${esc(etiquetaProvidencia(null, estado?.providencia_vigente))})</option>
        <option value="IMPRENTA_DIGITAL">🌐 Imprenta Digital Autorizada (API)</option>
      </select>
      ${campo("clave", "🔒 Contraseña (mínimo 10 caracteres)", "", "password", 'required minlength="10" autocomplete="new-password"')}
      <label class="opcion" for="acepto_terminos" style="align-items:flex-start;margin:12px 0 8px">
        <input type="checkbox" id="acepto_terminos" name="acepto_terminos" value="true" required style="margin-top:3px">
        <span>Al crear este perfil acepto los <a href="/terminos" target="_blank" rel="noopener noreferrer">Términos y Condiciones de Uso</a> y la <a href="/privacidad" target="_blank" rel="noopener noreferrer">Política de Privacidad</a> de FacturaYa Venezuela.</span>
      </label>
      <div class="dos-botones" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;margin-bottom:12px">
        <a class="boton chico contorno" href="/terminos" target="_blank" rel="noopener noreferrer">📄 Términos</a>
        <a class="boton chico contorno" href="/privacidad" target="_blank" rel="noopener noreferrer">🔒 Privacidad</a>
        <a class="boton chico contorno-azul" href="/Manual-FacturaYa-VE.pdf" download>📘 Manual PDF</a>
        <a class="boton chico contorno-azul" href="/Guia-Formalizacion-FacturaYa-VE.pdf" download>🧾 Guía PDF</a>
      </div>
      <div id="ts-instalar" class="ts-caja"></div>
      ${ERROR}<button class="boton" type="submit">CREAR SISTEMA Y ENTRAR ➔</button>
    </form></section>`;
  $("#tipo_contribuyente")?.addEventListener("change", (e) => {
    const p = $("#inst-regimen-pista");
    if (p) p.textContent = infoRegimen(e.target.value).ayuda;
  });
  const tsInst = montarTurnstile($("#ts-instalar"), estado.turnstile_site_key, "instalar");
  enviar($("#f"), async (d) => {
    try {
      const r = await api("instalar", "POST", {
        ...d,
        acepto_terminos: Boolean($("#acepto_terminos")?.checked),
        cf_turnstile_response: d["cf-turnstile-response"] || tsInst.token(),
      });
      pantallaCodigo(r.codigo_recuperacion, { alContinuar: ruta });
    } catch (e) {
      tsInst.reset();
      throw e;
    }
  });
}

function vistaLogin() {
  detenerRelojDemo();
  document.body.classList.add("modo-portada");
  const wa = datosWhatsappContacto("comercial");
  const avisoDemoExpHtml = estado?.demo_expirado
    ? `<div class="aviso-demo-expirado" role="alert">
        <div><b>⏳ Su prueba guiada de FacturaYa Venezuela ha finalizado.</b><br>${esc(estado.mensaje_demo_expirado || "El entorno temporal fue cerrado y limpiado automáticamente. ¿Desea activar su empresa real con sus propios datos fiscales?")}</div>
        ${wa ? `<a class="portada-btn-wa" href="${esc(wa.url)}" target="_blank" rel="nofollow noopener noreferrer">${ICONO_WA_SVG}<span>Activar mi empresa por WhatsApp</span></a>` : ""}
      </div>`
    : "";
  const avisoMantHtml = estado?.mantenimiento
    ? `<div class="aviso-mantenimiento-login" role="alert">
        <div><b>🛠️ Actualización y mantenimiento programado en curso.</b><br>${esc(estado.mensaje_mantenimiento || "Estamos actualizando FacturaYa Venezuela para mejorar el servicio. Por seguridad, las sesiones fueron cerradas temporalmente; podrá ingresar en unos minutos.")}</div>
        <button type="button" class="boton chico contorno-azul" id="mant-reintentar-btn">🔄 Verificar si ya terminó</button>
      </div>`
    : "";
  const avisoSuspHtml = estado?.suspendido
    ? `<div class="aviso-susp-login" role="alert">${esc(estado.mensaje_suspension || "⚠️ Servicio suspendido por falta de pago. Envíe la captura o comprobante de su pago a pagos@facturayave.com para reactivar el acceso.")}</div>`
    : "";
  raiz.innerHTML = `
    <div class="portada">
      <header class="portada-topbar" id="inicio-portada">
        <button type="button" class="portada-marca" data-scroll="inicio-portada" aria-label="FacturaYa Venezuela">
          <img src="/logo-oficial.png?v=20270101v744" alt="FacturaYa Venezuela" width="38" height="38">
          <span>FacturaYa Venezuela</span>
        </button>
        <nav class="portada-nav" aria-label="Secciones principales">
          <button type="button" class="portada-nav-link" data-scroll="capacidades">Soluciones</button>
          <button type="button" class="portada-nav-link" data-scroll="marco-legal">Cumplimiento</button>
          <button type="button" class="portada-nav-link" data-scroll="planes">Planes</button>
          <button type="button" class="portada-nav-link" data-scroll="preguntas">Preguntas</button>
          <button type="button" class="portada-nav-link" data-scroll="contacto">Contacto</button>
        </nav>
        <div class="portada-nav-accion">
          ${botonInstalarPwaHtml("topbar")}
          <button type="button" class="portada-btn-nav" data-scroll="acceso-empresa">Iniciar sesión</button>
        </div>
      </header>
      ${avisoMantHtml}
      ${avisoDemoExpHtml}
      ${avisoSuspHtml}

      <section class="portada-hero" aria-labelledby="hero-titulo">
        <div class="portada-hero-texto">
          <p class="portada-kicker">FACTURAYAVE.COM · PLATAFORMA EMPRESARIAL DE EXENET PARA VENEZUELA</p>
          <h1 id="hero-titulo">Facturación digital en bolívares y dólares, lista para el SENIAT y fácil de usar.</h1>
          <p class="portada-lead">Emita facturas, presupuestos y comprobantes con su imagen corporativa a tasa oficial del BCV, desde cualquier teléfono, tablet o computadora. Preparado para conectarse con <b>The Factory HKA</b>, <b>CG La Imprenta Digital</b> o el <b>Sistema Digital SENIAT</b>, y entregar los libros contables listos a su contador.</p>
          <div class="portada-hero-ctas">
            ${wa
              ? `<a class="portada-btn-wa" href="${esc(wa.url)}" target="_blank" rel="nofollow noopener noreferrer">${ICONO_WA_SVG}<span>Solicitar activación por WhatsApp</span></a>
                 <button type="button" class="portada-btn-sec" data-scroll="acceso-empresa">Acceso para clientes ↓</button>`
              : `<button type="button" class="portada-btn-wa" data-scroll="acceso-empresa">Ingresar al sistema ↓</button>
                 <button type="button" class="portada-btn-sec" data-scroll="marco-legal">Ver cumplimiento SENIAT</button>`}
          </div>
          <p class="portada-meta">Compatible con The Factory HKA · CG La Imprenta Digital · Sistema Digital SENIAT · SNAT/2026/00093 · IGTF 3% · Art. 128 Ley BCV</p>
        </div>

        <div class="portada-hero-media">
          <figure class="portada-hero-foto">
            <img src="/img/home-hero.jpg" alt="Dirección moderna operando FacturaYa Venezuela en laptop y teléfono" width="1280" height="720" fetchpriority="high" referrerpolicy="no-referrer">
          </figure>
          <div class="doc-demo" aria-hidden="true">
            <div class="doc-demo-cab">
              <div class="doc-demo-emisor">
                <img src="/logo-oficial.png?v=20270101v744" alt="FacturaYa Venezuela" width="36" height="36">
                <div>
                  <strong>Su Empresa C.A.</strong>
                  <span>RIF J-00000000-0 · Imprenta Digital</span>
                </div>
              </div>
              <div class="doc-demo-num">
                <small>Factura N.°</small>
                <strong>00000148</strong>
                <span>Control 00-00000148</span>
              </div>
            </div>
            <div class="doc-demo-filas">
              <div class="doc-demo-fila">
                <div><strong>Servicio corporativo mensual</strong><span>Cant. 1 · IVA 16%</span></div>
                <b>Bs. 12.000,00</b>
              </div>
              <div class="doc-demo-fila">
                <div><strong>Material técnico impreso (libro)</strong><span>Cant. 1 · Exento (Art. 18 LIVA)</span></div>
                <b>Bs. 3.900,00</b>
              </div>
            </div>
            <div class="doc-demo-totales">
              <div><span>Base imponible + Exento</span><b>Bs. 15.900,00</b></div>
              <div><span>IVA (16% s/ Bs. 12.000,00)</span><b>Bs. 1.920,00</b></div>
              <div><span>IGTF (3% s/ Bs. 6.000,00 en divisas · solo SPE)</span><b>Bs. 180,00</b></div>
              <div class="doc-demo-total-final"><span>Total legal en Bolívares</span><b>Bs. 18.000,00</b></div>
              <div class="doc-demo-ref"><span>Ref. ilustrativa BCV Bs. 60,00/USD (Art. 128)</span><span>USD 300,00</span></div>
            </div>
            <div class="doc-demo-pie">
              <span>PDF con su marca</span>
              <span>·</span>
              <span>Envío por WhatsApp</span>
              <span>·</span>
              <span>Libro de Ventas automático</span>
            </div>
          </div>
        </div>
      </section>

      <section class="portada-metricas" aria-label="Ventajas comprobables">
        <div class="metrica-item">
          <strong class="metrica-val">0</strong>
          <span class="metrica-tit">Errores de redondeo</span>
          <p>Cada monto se calcula al céntimo exacto para que sus facturas y libros contables cuadren siempre.</p>
        </div>
        <div class="metrica-item">
          <strong class="metrica-val">3</strong>
          <span class="metrica-tit">Regímenes SENIAT</span>
          <p>Configurado para Contribuyente Formal, Ordinario y Especial (SPE con IGTF 3% total o parcial).</p>
        </div>
        <div class="metrica-item">
          <strong class="metrica-val">100%</strong>
          <span class="metrica-tit">En cualquier dispositivo</span>
          <p>Úselo desde Android, iPhone, tablet o computadora sin instalaciones complejas ni licencias adicionales.</p>
        </div>
        <div class="metrica-item">
          <strong class="metrica-val">ZIP/JSON</strong>
          <span class="metrica-tit">Información portable</span>
          <p>Descargue sus datos en respaldo restaurable (.json) o en hojas CSV para Excel cuando lo necesite.</p>
        </div>
      </section>

      <section class="portada-seccion" id="capacidades" aria-labelledby="tit-capacidades">
        <div class="portada-sec-cab">
          <p class="portada-kicker">GESTIÓN COMERCIAL Y CUMPLIMIENTO FISCAL</p>
          <h2 id="tit-capacidades">Operación ágil en caja y orden total en su contabilidad</h2>
          <p class="portada-sec-sub">Una interfaz clara y directa: su equipo aprende a facturar en minutos mientras el sistema resguarda cada requisito fiscal de manera automática.</p>
        </div>
        <div class="portada-bento">
          <article class="bento-card bento-wide bento-con-foto">
            <div class="bento-texto">
              <span class="bento-num">01 · Ventas, Imprenta Digital y cobros</span>
              <h3>Documentos fiscales claros con la imagen de su empresa</h3>
              <p>Emita facturas, presupuestos, notas de crédito, notas de débito, guías de despacho y recibos desde un solo panel. Funciona con <b>The Factory HKA</b>, <b>CG La Imprenta Digital</b> (contrato API del contribuyente) o <b>Sistema Digital SENIAT</b>, y registra pagos mixtos con IGTF del 3% únicamente sobre el monto pagado en divisas.</p>
              <p class="bento-ley">Alineado con SNAT/2026/00093 (en adecuación), SNAT/2024/000102 y SNAT/2022/000013.</p>
            </div>
            <figure class="bento-foto">
              <img src="/img/home-pos.jpg" alt="Comercio moderno emitiendo facturas digitales desde teléfono y tablet" width="960" height="720" loading="lazy" referrerpolicy="no-referrer">
            </figure>
          </article>

          <article class="bento-card">
            <span class="bento-num">02 · Tasa oficial BCV y regímenes fiscales</span>
            <h3>Cálculo en dos monedas sin cuentas manuales</h3>
            <p>Actualiza la tasa oficial del BCV cada día, fija el valor exacto al emitir cada documento y aplica correctamente el IVA (16%, 8%, 31%, Exento, Exonerado y No Sujeto) según su condición ante el SENIAT.</p>
            <p class="bento-ley">Respaldo: Art. 128 Ley del BCV · Arts. 8, 18, 19 y 27 Ley de IVA.</p>
          </article>

          <article class="bento-card" id="equipos">
            <span class="bento-num">03 · Inventario, gastos y permisos</span>
            <h3>Delegue con orden y proteja la información de su negocio</h3>
            <p>Separe la mercancía de los gastos operativos, ubique documentos al instante por cliente, RIF o N.º de control y asigne accesos por función: Administrador, Supervisor, Cajero, Bodega y Contador.</p>
            <p class="bento-ley">Control de permisos validado en el servidor.</p>
          </article>

          <article class="bento-card bento-wide bento-con-foto">
            <div class="bento-texto">
              <span class="bento-num">04 · Libros oficiales y reportes gerenciales</span>
              <h3>Su contador recibe todo organizado y usted conoce sus ventas</h3>
              <p>Descargue en PDF o Excel el Libro de Ventas, Libro de Compras, Resumen de IVA, Retenciones de IVA (TXT oficial), Retenciones de ISLR (XML oficial) y el cierre diario de caja. Además, revise 7 reportes comerciales y otorgue acceso de solo lectura a su contador.</p>
              <p class="bento-ley">Cumple Arts. 70 y 72 RLIVA · SNAT/2025/000054 · SNAT/2025/000048 · Decreto 1.808.</p>
            </div>
            <figure class="bento-foto">
              <img src="/img/home-libros.jpg" alt="Gerente y contador revisando Libros de Ventas y Compras en pantalla" width="960" height="720" loading="lazy" referrerpolicy="no-referrer">
            </figure>
          </article>
        </div>
      </section>

      <section class="portada-seguridad" id="seguridad" aria-labelledby="tit-seguridad">
        <div class="portada-seguridad-contenido">
          <div class="portada-seguridad-texto">
            <p class="portada-kicker claro">INFRAESTRUCTURA EN LA NUBE DE NIVEL EMPRESARIAL</p>
            <h2 id="tit-seguridad">Estabilidad hoy y respaldo fiscal por años</h2>
            <p class="portada-seguridad-lead">No dependa de computadoras lentas, fallas de disco ni pérdida de archivos. FacturaYa Venezuela opera en la nube sobre infraestructura segura de alta disponibilidad.</p>
            <div class="seguridad-pilares">
              <div class="seguridad-pilar">
                <strong>Entorno aislado por empresa</strong>
                <p>Sus clientes, facturas, precios y libros contables permanecen separados y cifrados bajo sus propias credenciales.</p>
              </div>
              <div class="seguridad-pilar">
                <strong>Documentos fiscales inmutables</strong>
                <p>Una factura real emitida no se puede editar ni borrar; toda corrección deja rastro legal con Notas de Crédito o Débito.</p>
              </div>
              <div class="seguridad-pilar">
                <strong>Respaldos automáticos nocturnos</strong>
                <p>Sus copias de seguridad se generan cada madrugada sin interrumpir la atención en caja durante el día.</p>
              </div>
              <div class="seguridad-pilar">
                <strong>Verificación en 2 pasos (2FA) y contingencia</strong>
                <p>Proteja las cuentas administradoras con códigos temporales y registre talonarios físicos ante cortes de luz o internet.</p>
              </div>
            </div>
          </div>
          <figure class="portada-seguridad-foto">
            <img src="/img/home-nube.jpg" alt="Infraestructura empresarial segura en la nube para resguardo fiscal" width="1280" height="720" loading="lazy" referrerpolicy="no-referrer">
          </figure>
        </div>
      </section>

      <section class="portada-seccion" id="marco-legal" aria-labelledby="tit-legal">
        <div class="portada-sec-cab">
          <p class="portada-kicker">CUMPLIMIENTO FISCAL VERIFICABLE</p>
          <h2 id="tit-legal">Normativa venezolana integrada en cada cálculo y reporte</h2>
          <p class="portada-sec-sub">Cada comprobante, correlativo y libro contable responde punto por punto a las providencias vigentes del SENIAT y del BCV.</p>
        </div>
        <div class="legal-lista">
          <div class="legal-item"><strong>Providencia SNAT/2026/00093</strong><p>Régimen general de facturación digital (Gaceta 43.484 · 21-oct-2026, adecuación de 180 días hasta 19–20 abr. 2027): libre elección de medio, correlativos atómicos, hora exacta de emisión, guías de despacho y contingencia con talonario físico.</p></div>
          <div class="legal-item"><strong>Transición SNAT/2024/000102</strong><p>Integración técnica con Imprentas Digitales autorizadas (The Factory HKA y CG La Imprenta Digital, con contrato API directo del contribuyente) para número de control oficial y código QR legal. FacturaYa no es una imprenta digital.</p></div>
          <div class="legal-item"><strong>Arts. 128 y 129 · Ley del BCV</strong><p>Expresión obligatoria de montos legales en Bolívares junto a su referencia en divisas a la tasa oficial vigente congelada al emitir (Art. 128) y contabilidad en Bolívares (Art. 129).</p></div>
          <div class="legal-item"><strong>Providencia SNAT/2022/000013</strong><p>Percepción y desglose exacto del IGTF (3%) en pagos totales o parciales en moneda extranjera para Sujetos Pasivos Especiales (SPE).</p></div>
          <div class="legal-item"><strong>Arts. 70 y 72 · Reglamento Ley IVA</strong><p>Libros oficiales de Ventas y Compras con separación de operaciones Gravadas, Exentas, Exoneradas y No Sujetas (Arts. 18, 19 y 27 LIVA).</p></div>
          <div class="legal-item"><strong>SNAT/2025/000054 · SNAT/2025/000048 · Dto. 1.808</strong><p>Retenciones de IVA (75% / 100%, entrega en 2 días hábiles Art. 16, ref. caja chica ≤ 20 UT, TXT oficial) y Retenciones de ISLR con UT automática de mayor valor BCV (Art. 356 COT 2026; respaldo histórico Bs. 43,00 · G.O. 43.140) y XML oficial. Confirme códigos 002S, 051, 073 y 078 con su contador.</p></div>
          <div class="legal-item"><strong>Reforma del COT 2026 (G.O. Ext. 7.120)</strong><p>Vigente desde el 31-dic-2026: UT = moneda de mayor valor BCV hasta 31-dic-2028 e INPC mensual desde ene-2029 (Art. 356; retenciones rigen el 1.er día hábil mes siguiente, Art. 3), Domicilio Fiscal Electrónico obligatorio (3.er día hábil; 15 días hábiles para actualizar, Arts. 34–44 y 166.9), días inhábiles por fallas del Portal Fiscal ≥ 2 h (Art. 10), prescripción 5 años ordinaria / 10 años extendida y penal (Arts. 65–67), mora 1,1× (Art. 76), amonestación y reapertura electrónica para Ordinarios hasta 31-dic-2028 (Art. 353 / Art. 111 RIF), Documentación Electrónica en 6 meses (Art. 354) y derogación de 5 parafiscales: LOCTI, Deporte, Turismo, Antidrogas/FONA y Resorte (Art. 364).</p></div>
          <div class="legal-item"><strong>RIF SNAT/2026/00080 · Amnistía 7.121</strong><p>Reforma parcial del RIF (G.O. 43.435 · 12-ago-2026): comprobante digital permanente y RIF visible en publicidad digital (Art. 10). Ley de Remisión de Deudas y Amnistía (G.O. Ext. 7.121, vigente desde 11-feb-2027 por 180 días) para regularización de períodos hasta dic-2025.</p></div>
          <div class="legal-item"><strong>ISLR (G.O. Ext. 7.122) · Calendario 2027 (G.O. 43.530)</strong><p>Reforma del ISLR (vigente 29-dic-2026): elimina el Impuesto a los Grandes Patrimonios y crea declaración informativa (&gt;50M UT). Calendario 2027 SPE y Contribución de Pensiones (SNAT/2026/000102) disponible para consulta por dígito de RIF dentro de Libros e Informes.</p></div>
        </div>
      </section>

      <section class="portada-seccion" id="planes" aria-labelledby="tit-planes">
        <div class="portada-sec-cab"><p class="portada-kicker">UN SOLO PLAN · TODO INCLUIDO</p><h2 id="tit-planes">Tarifa clara y sin impresora fiscal costosa</h2><p class="portada-sec-sub">Un único plan completo para Contribuyentes Formales, Ordinarios y Especiales (SPE). Todos los precios incluyen IVA y se calculan a tasa oficial del BCV.</p></div>
        <div class="planes-grid">
          <article class="plan-card">
            <div class="plan-cab"><span class="plan-etiqueta">Promoción inicial</span><h3>Todo lo que su empresa necesita para facturar legalmente</h3><p class="plan-sub">Acceda al sistema completo desde el primer día: paga tarifa promocional durante los primeros 3 meses y luego la tarifa regular mensual.</p></div>
            <div class="plan-etapas">
              <div class="plan-etapa promo"><span class="plan-etapa-lbl">Meses 1 al 3</span><div class="plan-precio"><strong>USD 5</strong><span>/ mes · IVA incluido</span></div></div>
              <span class="plan-flecha" aria-hidden="true">→</span>
              <div class="plan-etapa"><span class="plan-etapa-lbl">Desde el mes 4</span><div class="plan-precio"><strong>USD 10</strong><span>/ mes · IVA incluido</span></div></div>
            </div>
            <ul class="plan-lista"><li>Facturas, presupuestos, NC, ND, recibos, guías y contingencia.</li><li>Libros de Ventas y Compras con separación Exento, Exonerado y No Sujeto.</li><li>Tasa oficial BCV automática con semáforo de vigencia y respaldo diario en la nube.</li><li>Integración lista para The Factory HKA, CG La Imprenta Digital y Sistema Digital SENIAT.</li><li>Roles por función: Admin, Supervisor, Cajero, Bodega y Contador.</li><li>IGTF 3% total o parcial, retenciones IVA (TXT) e ISLR (XML) y 7 reportes comerciales.</li></ul>
            <div class="plan-acciones">${wa ? `<a class="portada-btn-wa" href="${esc(wa.url)}" target="_blank" rel="nofollow noopener noreferrer">${ICONO_WA_SVG}<span>Solicitar activación por WhatsApp</span></a><button type="button" class="portada-btn-sec" data-correo-comercial>Solicitar por correo</button>` : `<button type="button" class="portada-btn-wa" data-correo-comercial>Solicitar activación por correo</button>`}</div>
          </article>
        </div>
        <p class="plan-nota">FacturaYa no es una imprenta digital: si emite por Imprenta Digital, los lotes de números de control se contratan directamente con The Factory HKA o CG La Imprenta Digital.</p>
      </section>

      <section class="portada-seccion" id="preguntas" aria-labelledby="tit-preguntas">
        <div class="portada-sec-cab"><p class="portada-kicker">PREGUNTAS FRECUENTES</p><h2 id="tit-preguntas">Consultas frecuentes antes de activar su empresa</h2></div>
        <div class="faq-lista">
          <details class="faq-item" open><summary>¿FacturaYa Venezuela cumple con la normativa del SENIAT?</summary><p>Sí. Incorpora correlativos atómicos inmutables, hora exacta de emisión, guías de despacho y registro de contingencia alineados con las Providencias SNAT/2026/00093 (G.O. 43.484, en adecuación de 180 días hasta 19–20 abr. 2027) y SNAT/2024/000102, integración técnica con The Factory HKA, CG La Imprenta Digital (mediante contrato API del contribuyente) y Sistema Digital SENIAT, expresión dual a tasa BCV (Arts. 128 y 129 Ley BCV) y Libros de Ventas y Compras con separación Exento, Exonerado y No Sujeto (Arts. 70 y 72 RLIVA), además de referencias actualizadas a RIF SNAT/2026/00080, COT 2026 (G.O. Ext. 7.120), Ley de Remisión y Amnistía (G.O. Ext. 7.121), Reforma del ISLR (G.O. Ext. 7.122) y Calendarios SENIAT 2027 (G.O. N.° 43.530 · SNAT/2026/000102).</p></details>
          <details class="faq-item"><summary>¿Soporta IGTF 3% parcial cuando un cliente paga parte en divisas y parte en bolívares?</summary><p>Sí. Para Contribuyentes Especiales (SPE), puede indicar el monto exacto pagado en divisas y el sistema calcula el 3% de IGTF únicamente sobre esa porción conforme a la Providencia SNAT/2022/000013, reflejándolo en la factura, notas de crédito, informe de IGTF e Imprenta Digital.</p></details>
          <details class="faq-item"><summary>¿Separa operaciones Exentas, Exoneradas y No Sujetas en los libros contables?</summary><p>Sí. En el catálogo, la facturación y las compras puede clasificar cada renglón al 0% como Exento, Exonerado o No Sujeto, generando columnas separadas en el Libro de Ventas, Libro de Compras, Resumen de IVA y cierre mensual por correo según los Arts. 70 y 72 del RLIVA.</p></details>
          <details class="faq-item"><summary>¿Funciona para Contribuyentes Formales, Ordinarios y Especiales?</summary><p>Sí. Cada empresa se configura según su condición fiscal ante el SENIAT: Contribuyente Formal (exento de IVA con leyenda legal), Contribuyente Ordinario (IVA 16%, 8% o 0% sin IGTF) o Contribuyente Especial (IVA más IGTF 3% total o parcial).</p></details>
          <details class="faq-item"><summary>¿Puedo facturar desde el celular y dar acceso a mi contador sin exponer claves?</summary><p>Sí. Funciona desde cualquier teléfono, tablet o computadora sin instalar programas. Puede crear usuarios para cajeros y un usuario Contador de solo lectura para descargar libros contables y retenciones cada mes.</p></details>
        </div>
      </section>

      <section class="portada-cta-banda" id="contacto" aria-labelledby="tit-contacto">
        <div>
          <h2 id="tit-contacto">Solicite la activación de FacturaYa Venezuela para su empresa</h2>
          <p>Le acompañamos paso a paso en la configuración de su RIF, logotipo, equipo de trabajo y régimen fiscal para iniciar el mismo día.</p>
        </div>
        <div class="portada-cta-botones">
          ${wa ? `<a class="portada-btn-wa grande" href="${esc(wa.url)}" target="_blank" rel="nofollow noopener noreferrer">${ICONO_WA_SVG}<span>Escribir por WhatsApp</span></a>` : ""}
          <button type="button" class="portada-btn-correo" data-correo-comercial>✉️ Solicitar por correo</button>
        </div>
      </section>

      <section class="portada-exenet" id="ecosistema-exenet" aria-labelledby="tit-exenet">
        <div class="portada-exenet-cab">
          <div>
            <p class="portada-kicker">RESPALDADO POR EXENET · INFRAESTRUCTURA E INGENIERÍA TI</p>
            <h2 id="tit-exenet">¿Necesita también ordenar y proteger las redes o equipos de su empresa?</h2>
            <p class="portada-sec-sub">FacturaYa Venezuela forma parte de <b>EXENET</b>. Además de la facturación digital, brindamos soporte técnico directo y ordenado (buenas prácticas <b>ITIL / ISO</b>) para comercios, consultorios y PYMEs.</p>
          </div>
          <a class="portada-exenet-cta" href="https://exenetve.facturayave.com" target="_blank" rel="noopener noreferrer">Conocer servicios de EXENET →</a>
        </div>
        <div class="portada-exenet-grid">
          <article class="exenet-card"><span class="bento-num">01 · Redes y conectividad</span><h3>Wi-Fi estable y puntos de venta aislados</h3><p>Separamos la red de clientes de sus cajas y equipos administrativos para evitar caídas y proteger su operación.</p></article>
          <article class="exenet-card"><span class="bento-num">02 · Soporte especializado</span><h3>Mantenimiento de equipos Windows y macOS</h3><p>Diagnóstico, optimización y migración limpia de equipos con atención presencial o remota y respaldo escrito.</p></article>
          <article class="exenet-card"><span class="bento-num">03 · Seguridad y continuidad</span><h3>Servidores, respaldos y acceso remoto seguro</h3><p>Administración de servidores, copias de seguridad automáticas y conexión cifrada entre sus sedes.</p></article>
          <article class="exenet-card"><span class="bento-num">04 · Videovigilancia IP</span><h3>Cámaras CCTV con acceso remoto 24h</h3><p>Instalación profesional integrada en su red empresarial para supervisar sus instalaciones desde el teléfono o la oficina.</p></article>
        </div>
        <div class="portada-exenet-pie">
          <div class="portada-exenet-sello">
            <img src="/logo-oficial.png?v=20270101v744" alt="EXENET Venezuela" width="32" height="32">
            <span><b>EXENET Venezuela</b> · Soporte directo de ingeniería · Certificación CompTIA A+</span>
          </div>
          <a class="portada-exenet-link" href="https://exenetve.facturayave.com" target="_blank" rel="noopener noreferrer">Explorar exenetve.facturayave.com ↗</a>
        </div>
      </section>

      <section class="portada-acceso" id="acceso-empresa" aria-labelledby="tit-acceso">
        <div class="portada-acceso-info">
          <p class="portada-kicker">ACCESO PARA EMPRESAS ACTIVAS</p>
          <h2 id="tit-acceso">Ingrese a su cuenta empresarial</h2>
          <p>Inicie sesión en <b>facturayave.com</b> con el correo y la contraseña asignados a su empresa. Funciona igual en teléfono, tablet y computadora.</p>
          <ul class="portada-acceso-puntos">
            <li>Acceso diferenciado para Administrador, Supervisor, Cajero, Bodega y Contador.</li>
            <li>Sesiones cifradas con verificación en 2 pasos (2FA) opcional para administradores.</li>
            <li>¿Olvidó su clave? Solicite una clave temporal al correo principal del Administrador.</li>
          </ul>
        </div>
        <div class="portada-acceso-card">
          ${avisoSuspHtml}
          <form id="f">
            ${campo("email", "Correo electrónico", "", "email", 'required autocomplete="username" placeholder="correo@empresa.com"')}
            ${campo("clave", "Contraseña", "", "password", 'required autocomplete="current-password"')}
            <div id="bloque-2fa" hidden>
              <p class="pista" id="msg-2fa">Esta cuenta tiene verificación en 2 pasos activa. Ingrese el código de 6 dígitos de su aplicación autenticadora (o un código de respaldo).</p>
              ${campo("codigo_2fa", "Código 2FA (6 dígitos o respaldo)", "", "text", 'autocomplete="one-time-code" maxlength="20" placeholder="123456"')}
            </div>
            <div id="ts-login" class="ts-caja"></div>
            ${ERROR}<button class="boton" type="submit" id="btn-login">Ingresar al sistema</button>
          </form>
          <button class="boton contorno-azul" id="olvide" type="button" style="margin-top:12px">¿Olvidó su contraseña? Recíbala en el correo del Administrador</button>
        </div>
      </section>

      <footer class="portada-pie">
        <span class="portada-pie-marca"><img src="/logo-oficial.png?v=20270101v744" alt="FacturaYa Venezuela" width="24" height="24">FacturaYa Venezuela · Respaldado por EXENET · facturayave.com</span>
        <div class="portada-pie-enlaces">
          <a href="/manual" target="_blank" rel="noopener noreferrer">Manual ilustrado</a>
          <a href="/guia-formalizacion" target="_blank" rel="noopener noreferrer">Guía de formalización</a>
          <a href="https://exenetve.facturayave.com" target="_blank" rel="noopener noreferrer">EXENET · Infraestructura TI</a>
          <a href="/terminos">Términos de Uso</a>
          <a href="/privacidad">Privacidad</a>
          ${wa ? `<a href="${esc(wa.url)}" target="_blank" rel="nofollow noopener noreferrer">WhatsApp comercial</a>` : ""}
          <button type="button" class="portada-pie-btn" data-correo-comercial>Correo de solicitudes</button>
        </div>
      </footer>
    </div>`;

  enlazarBotonesPwa(raiz, aviso);
  $("#mant-reintentar-btn")?.addEventListener("click", () => ruta());

  raiz.querySelectorAll("[data-scroll]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = document.getElementById(btn.dataset.scroll);
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
      if (btn.dataset.scroll === "acceso-empresa") {
        setTimeout(() => $("#email")?.focus(), 450);
      }
    });
  });

  $("#olvide").addEventListener("click", () => {
    document.body.classList.remove("modo-portada");
    vistaRecuperar(vistaLogin, estado.turnstile_site_key);
  });
  const tsLogin = montarTurnstile($("#ts-login"), estado.turnstile_site_key, "login");
  let emailCon2fa = "";
  const ocultarBloque2fa = () => {
    emailCon2fa = "";
    const b2 = $("#bloque-2fa");
    if (b2) b2.hidden = true;
    const inp = $("#codigo_2fa");
    if (inp) {
      inp.required = false;
      inp.value = "";
    }
    if ($("#btn-login")) $("#btn-login").textContent = "Ingresar al sistema";
  };
  const sincronizarCambioCorreo2fa = () => {
    const actual = ($("#email")?.value || "").trim().toLowerCase();
    if (emailCon2fa && actual !== emailCon2fa) ocultarBloque2fa();
  };
  $("#email")?.addEventListener("input", sincronizarCambioCorreo2fa);
  $("#email")?.addEventListener("change", sincronizarCambioCorreo2fa);
  $("#email")?.addEventListener("blur", sincronizarCambioCorreo2fa);
  enviar($("#f"), async (d) => {
    try {
      const emailActual = String(d.email || "").trim().toLowerCase();
      if (emailCon2fa && emailActual !== emailCon2fa) ocultarBloque2fa();
      const b2Visible = $("#bloque-2fa") && !$("#bloque-2fa").hidden;
      const payload = { ...d, cf_turnstile_response: d["cf-turnstile-response"] || tsLogin.token() };
      if (!b2Visible) delete payload.codigo_2fa;
      const r = await api("login", "POST", payload);
      if (r?.requiere_2fa) {
        emailCon2fa = emailActual;
        const b2 = $("#bloque-2fa");
        if (b2) b2.hidden = false;
        if (r.mensaje && $("#msg-2fa")) $("#msg-2fa").textContent = r.mensaje;
        const inp = $("#codigo_2fa");
        if (inp) { inp.required = true; inp.focus(); }
        if ($("#btn-login")) $("#btn-login").textContent = "Verificar 2FA e ingresar";
        tsLogin.reset();
        return;
      }
      await ruta();
    } catch (e) {
      tsLogin.reset();
      if (e?.mantenimiento) {
        estado = { ...estado, sesion: false, mantenimiento: true, mensaje_mantenimiento: e.mensaje_mantenimiento || e.message };
        vistaLogin();
        window.scrollTo(0, 0);
        return;
      }
      if (e?.demo_expirado) {
        estado = { ...estado, sesion: false, demo_expirado: true, mensaje_demo_expirado: e.message };
        vistaLogin();
        window.scrollTo(0, 0);
        return;
      }
      throw e;
    }
  });
}

function vistaInicio() {
  const n = estado.negocio || {}, tasa = Number(n.tasa_bcv) || 0;
  const tasaEur = Number(String(n.tasa_eur_bcv ?? "").replace(",", ".")) || 0;
  const monedasRef = ["USD", "EUR", "AMBOS"].includes(String(n.monedas_referencia || "").toUpperCase())
    ? String(n.monedas_referencia).toUpperCase()
    : "AMBOS";
  const modoTasa = n.tasa_bcv_modo === "MANUAL" ? "MANUAL" : "AUTOMATICO";
  const semTasa = estadoSemaforoTasaBcv(tasa, n.tasa_bcv_fecha);
  const semEur = estadoSemaforoTasaBcv(tasaEur, n.tasa_eur_fecha || n.tasa_bcv_fecha);
  const semMostrar = monedasRef === "EUR" ? semEur : semTasa;
  const regInfo = infoRegimen(n.tipo_contribuyente);
  const esFormal = n.tipo_contribuyente === "FORMAL";
  const subTasa = n.tasa_bcv_fecha
    ? `${semMostrar.detalle ? `${semMostrar.detalle} · ` : ""}Actualizada: ${fechaLocal(monedasRef === "EUR" ? (n.tasa_eur_fecha || n.tasa_bcv_fecha) : n.tasa_bcv_fecha)}`
    : semMostrar.detalle;
  const tasaPrincipalHtml = monedasRef === "EUR"
    ? `<strong id="inicio-tasa-eur">${tasaEur ? `Bs. ${bs(tasaEur)} <small style="font-size:0.55em;font-weight:600">/ EUR</small>` : "EUR sin definir"}</strong>`
    : monedasRef === "USD"
      ? `<strong>${tasa ? `Bs. ${bs(tasa)} <small style="font-size:0.55em;font-weight:600">/ USD</small>` : "Sin definir"}</strong>`
      : `<strong>${tasa ? `Bs. ${bs(tasa)} <small style="font-size:0.55em;font-weight:600">/ USD</small>` : "Sin definir"}</strong>
         <div id="inicio-tasa-eur" style="font-size:0.95rem;font-weight:700;margin-top:2px;color:var(--tinta)">${semEur.punto} EUR BCV: ${tasaEur ? `Bs. ${bs(tasaEur)}` : "Sin definir"}</div>`;
  raiz.innerHTML = `
    ${barraSuper()}
    <header class="encabezado">${logoHeader(n)}<h1>Hola, ${esc(n.nombre_razon_social || "Mi Negocio")}</h1>
      <button class="icono" id="ajustes" data-ayuda="Ajustes del negocio, tasa BCV, datos de cobro y cerrar sesión" aria-label="Ajustes">⚙️</button></header>
    ${botonInstalarPwaHtml("inicio")}
    ${estado.seguridad && !estado.seguridad.master_key ? `<section class="aviso-control">🔐 <b>Falta MASTER_KEY.</b> Sin ella no se pueden guardar claves de API ni firmar respaldos. Configúrala en Cloudflare: <code>wrangler secret put MASTER_KEY</code>.</section>` : ""}
    ${estado.seguridad && !estado.seguridad.turnstile_secreto ? `<section class="aviso-control">🛡️ <b>Falta TURNSTILE_SECRET_KEY.</b> Con la clave pública activa, el acceso y la recuperación exigen el secreto: <code>wrangler secret put TURNSTILE_SECRET_KEY</code>.</section>` : ""}
    ${estado.seguridad?.ultimo_error_r2 ? `<section class="aviso-anulado" data-destino="#/inquilinos/salud">☁️ <b>Alerta de respaldo R2 (${esc(estado.seguridad.ultimo_error_r2.tipo || "cron")}):</b> ${esc(estado.seguridad.ultimo_error_r2.mensaje || "Error en la última ejecución.")} <small>(${esc(estado.seguridad.ultimo_error_r2.fecha || "")})</small></section>` : ""}
    ${n.medio_facturacion === "SIN_DEFINIR" && puede("super") ? `<section class="aviso-control" data-destino="#/ajustes">⚠️ Define la <b>modalidad de facturación digital (${esc(etiquetaProvidencia(null, estado?.providencia_vigente))})</b> en Ajustes.</section>` : ""}
    ${n.medio_facturacion === "IMPRENTA_DIGITAL" && estado.modo !== "PRACTICA" && n.imprenta_configurada === false ? `<section class="aviso-anulado" id="inicio-aviso-imprenta-sin-config" data-destino="#/ajustes">⚠️ <b>IMPRENTA DIGITAL SIN CONFIGURAR:</b> Tu empresa opera en Modo Real con Imprenta Digital, pero faltan las credenciales de Producción. Configúrala y prueba la conexión en Ajustes antes de emitir facturas reales.</section>` : ""}
    ${n.imprenta_en_pruebas && estado.modo !== "PRACTICA" ? `<section class="aviso-anulado" id="inicio-aviso-imprenta-pruebas" data-destino="#/ajustes">⚠️ <b>IMPRENTA DIGITAL EN AMBIENTE PRUEBAS:</b> Tu empresa opera en Modo Real, pero la Imprenta Digital apunta a Pruebas/Calidad. La emisión real está bloqueada hasta configurarla en <b>Producción</b> y verificar conexión en Ajustes.</section>` : ""}
    ${(estado.contingencia_pdf_pendientes || 0) > 0 ? `<section class="aviso-control" id="inicio-aviso-contingencia-pdf" data-destino="#/contingencia">📋 <b>CONTINGENCIA SNAT/2026/00093:</b> Tienes <b>${estado.contingencia_pdf_pendientes}</b> documento(s) de talonario físico con envío de PDF electrónico pendiente (plazo hasta el día siguiente). Toca aquí para gestionar.</section>` : ""}
    ${(estado.facturas_sin_control || 0) > 0 && puede("caja") ? `<section class="aviso-control" id="inicio-aviso-sin-control" data-destino="#/factura?sin_control=1">⏳ <b>FACTURAS SIN N.º DE CONTROL:</b> Tienes <b>${estado.facturas_sin_control}</b> factura(s) emitida(s) pendiente(s) de registrar su N.º de control fiscal. Toca aquí para verlas.</section>` : ""}
    <div id="onboarding-slot"></div>
    <div class="inicio-resumen">
      <section class="tarjeta tasa ${semMostrar.clase}" id="inicio-tasa-card" data-tasa-estado="${semMostrar.estado}" data-monedas-ref="${monedasRef}">
        <div id="tasa-vista">
          <span class="etiqueta">${semMostrar.punto} TASA OFICIAL BCV (ART. 128 LEY BCV)</span><br>
          ${tasaPrincipalHtml}
          <div class="tasa-insignias">
            <span class="insignia ${semMostrar.insignia}" id="tasa-estado-badge">${esc(semMostrar.etiqueta)}</span>
            <span class="insignia ${modoTasa === "MANUAL" ? "ambar" : "verde"}" id="tasa-modo-badge">${modoTasa === "MANUAL" ? "✍️ Manual" : "🔄 Automático BCV"}</span>
            <span class="insignia ${regInfo.insignia}" id="inicio-regimen-badge">${esc(regInfo.corto)}</span>
          </div>
          <small class="suave">${esc(subTasa)}</small>
        </div>
        ${puede("tasa") ? `<button class="boton chico contorno-azul" type="button" id="tasa-ir-ajustes" data-destino="#/ajustes" data-ayuda="Configurar tasa BCV automática o manual en Ajustes">⚙️ Ajustes</button>` : ""}
      </section>
      ${puede("admin") ? `<section class="tarjeta ganancia" data-destino="#/informes" data-nombre="Informes" data-ayuda="Informes para el contador: ventas, compras, ganancias, por cobrar e inventario"><span class="etiqueta">💰 TU GANANCIA NETA (ESTE MES)</span><strong id="gan-total">$ 0,00</strong>
        <small class="suave" id="gan-det">🟣 Servicios: $0 · 🔵 Productos: $0 · Toca para ver Libros SENIAT</small></section>`
        : puede("informes_contador") ? `<section class="tarjeta ganancia" data-destino="#/informes" data-nombre="Libros SENIAT"><span class="etiqueta">${esFormal ? "📊 RELACIÓN DE VENTAS Y COMPRAS (FORMAL)" : "📊 LIBROS CONTABLES (ART. 70 Y 72 RLIVA)"}</span><strong>${esFormal ? "Relación de Ventas, Compras e ISLR" : "Ventas, Compras y Resumen IVA"}</strong>
        <small class="suave">Descarga en PDF o Excel (CSV).</small></section>` : ""}
    </div>
    <div class="rejilla">
      ${puede("caja") ? `<button class="accion azul" data-destino="#/factura" data-nombre="Factura" data-ayuda="Presupuestos, facturas, notas de crédito y débito"><span>🧾</span>Factura<small>Facturas y presupuestos</small></button>
      <button class="accion ambar" data-destino="#/clientes" data-nombre="Clientes" data-ayuda="Tus clientes, RIF y correo"><span>👥</span>Clientes<small>Tus clientes</small></button>
      <button class="accion verde" data-destino="#/pagos" data-nombre="Pagos" data-ayuda="Por cobrar, pagos recibidos y tus datos de cobro"><span>💳</span>Pagos<small>Cobros y por cobrar</small></button>` : ""}
      ${puede("inventario") ? `<button class="accion morado" data-destino="#/inventario" data-nombre="Inventario" data-ayuda="Tus productos, servicios y compras"><span>📦</span>Inventario<small>Productos y compras</small></button>` : ""}
      ${puede("caja") || puede("inventario") ? `<button class="accion azul" data-destino="#/guias" data-nombre="Guías / Entregas" data-ayuda="Guías de despacho y órdenes de entrega"><span>🚚</span>Guías / Entregas<small>Despacho y entregas</small></button>` : ""}
      ${puede("caja") || puede("informes_contador") ? `<button class="accion ambar" data-destino="#/contingencia" data-nombre="Contingencia" data-ayuda="Registro de talonario físico SNAT/2026/00093"><span>📋</span>Contingencia<small>Talonario SNAT/2026/00093</small></button>` : ""}
      ${puede("informes_contador") ? `<button class="accion azul" data-destino="#/informes" data-nombre="Libros SENIAT" data-ayuda="${esFormal ? "Relación de ventas y compras (Formal), ISLR y Cierre Z" : "Libros de ventas, compras, resumen IVA, ISLR y Cierre Z"}"><span>📊</span>Libros SENIAT<small>${esFormal ? "Relación ventas y compras" : "Ventas, compras e IVA"}</small></button>` : ""}
      ${puede("super") ? `<button class="accion morado" data-destino="#/inquilinos" data-nombre="Inquilinos" data-ayuda="Panel Multi-Tenant para crear y administrar clientes"><span>🏢</span>Inquilinos<small>Empresas afiliadas</small></button>` : ""}
    </div>
    <section class="tarjeta"><span class="etiqueta">🔔 ALERTAS RÁPIDAS</span><p class="suave" id="alertas-txt">Todo en orden ✅</p></section>
    ${navegacion("inicio")}`;
  $("#ajustes").addEventListener("click", () => (location.hash = "#/ajustes"));
  enlazarBotonesPwa(raiz, aviso);
  activar();
  if (puede("admin")) api("documentos/resumen").then((r) => {
    $("#gan-total").textContent = usd(r.total); $("#gan-det").textContent = `🟣 Servicios: ${usd(r.servicios)} · 🔵 Productos: ${usd(r.productos)} · Toca para ver Libros SENIAT`;
  }).catch(() => {});
  if (puede("admin") && !localStorage.getItem(`fy_onboarding_oculto_${estado?.inquilino?.codigo || "principal"}`)) {
    api("onboarding").then((ob) => {
      const slot = $("#onboarding-slot");
      if (!slot || !ob?.ok || ob.listo || !Array.isArray(ob.pasos)) return;
      slot.innerHTML = `<section class="tarjeta" id="onboarding-card" style="border-left:4px solid #006874">
        <div class="reng-cab">
          <span class="etiqueta">🚀 PRIMEROS PASOS (${Number(ob.completados || 0)}/${Number(ob.total || 5)})</span>
          <button type="button" class="icono" id="btn-cerrar-onboarding" aria-label="Ocultar guía" title="Ocultar guía">✕</button>
        </div>
        <div style="background:#e2e8f0;border-radius:6px;height:6px;margin:6px 0 10px;overflow:hidden">
          <div style="background:#006874;height:100%;width:${Math.round((Number(ob.completados || 0) / Math.max(1, Number(ob.total || 5))) * 100)}%"></div>
        </div>
        <div class="lista">${ob.pasos.map((p) => `<button type="button" class="fila" data-ob-ruta="${esc(p.ruta)}" style="padding:8px 10px${p.hecho ? ";opacity:0.65" : ""}">
          <span style="margin-right:8px">${p.hecho ? "✅" : "⬜"}</span>
          <span class="dato"><strong>${esc(p.titulo)}</strong></span>
          <span aria-hidden="true">›</span></button>`).join("")}</div>
      </section>`;
      slot.querySelectorAll("[data-ob-ruta]").forEach((b) => b.addEventListener("click", () => (location.hash = b.dataset.obRuta)));
      $("#btn-cerrar-onboarding")?.addEventListener("click", () => {
        try { localStorage.setItem(`fy_onboarding_oculto_${estado?.inquilino?.codigo || "principal"}`, "1"); } catch {}
        slot.innerHTML = "";
      });
    }).catch(() => {});
  }
  Promise.all([puede("caja") ? api("pagos/resumen").catch(() => null) : null, puede("inventario") ? api("existencias/alertas").catch(() => null) : null]).then(([r, e]) => {
    const t = $("#alertas-txt"); if (!t) return;
    const lineas = [];
    if (r?.vencidas_n) lineas.push([`⚠️ ${r.vencidas_n} factura(s) vencida(s): ${usd(r.vencidas_usd)}`, "#/pagos"]);
    if (r?.por_cobrar_n) lineas.push([`💵 Por cobrar: ${usd(r.por_cobrar_usd)} en ${r.por_cobrar_n} factura(s)`, "#/pagos"]);
    if (e?.agotados) lineas.push([`📦 ${e.agotados} producto(s) agotado(s)`, "#/inventario"]);
    if (e?.bajos) lineas.push([`🔔 ${e.bajos} producto(s) con poco stock`, "#/inventario"]);
    if (!lineas.length) return;
    t.innerHTML = lineas.map(([x, ir]) => `<span class="alerta-linea" data-ir="${ir}">${esc(x)}</span>`).join("<br>");
    t.querySelectorAll(".alerta-linea").forEach((el) => el.addEventListener("click", () => (location.hash = el.dataset.ir)));
  });
}

// Panel Multi-Tenant extraído a ./inquilinos.js (v5.9.0)
async function vistaAjustes() {
  const n = estado.negocio || {}, admin = puede("admin"), superAdmin = puede("super"), puedeTasa = puede("tasa");
  const esDemoCliente = Boolean(estado?.demo?.activo) && !superAdmin;
  const [{ tarjetaMedio, enlazarMedio }, { tarjetaRestaurar }, { renderHistorialCorreoInquilino }] = !esDemoCliente
    ? await Promise.all([modMedio(), modRestaurar(), modCorreos()])
    : [{ tarjetaMedio: () => "", enlazarMedio: async () => {} }, { tarjetaRestaurar: () => "" }, { renderHistorialCorreoInquilino: () => {} }];
  const codActivo = estado.inquilino_actual || estado.inquilino_activo || "principal";
  const tasaActual = Number(n.tasa_bcv) || 0;
  const modoTasaActual = n.tasa_bcv_modo === "MANUAL" ? "MANUAL" : "AUTOMATICO";
  const cierreAutoActivo = Number(n.cierre_mensual_correo ?? 1) === 1;
  let logoActual = n.logo_base64 || null;

  raiz.innerHTML = `
    ${barraSuper()}
    <header class="encabezado"><button class="icono" id="atras" data-ayuda="Volver al inicio" aria-label="Volver">←</button><h1>Ajustes</h1></header>
    <section class="tarjeta"><h2>🔑 Mi cuenta</h2><p class="suave">${esc(estado.usuario.nombre)} · ${esc(estado.usuario.rol_nombre)} (${esc(estado.usuario.email)})</p>
      ${esDemoCliente
        ? `<p class="pista">🧪 En la Demo guiada el cambio de clave y 2FA están deshabilitados por seguridad.</p>`
        : `<button class="boton chico contorno" id="cambiar-clave" type="button">Cambiar mi contraseña</button>`}</section>
    ${admin && !esDemoCliente ? `<section class="tarjeta" id="card-2fa">
      <div class="reng-cab"><h2>🛡️ Autenticación en 2 Pasos (2FA · ${superAdmin ? "Súper Admin" : "Administrador"})</h2><span class="insignia gris" id="totp-badge">Consultando…</span></div>
      <p class="suave">Protege tu acceso de ${superAdmin ? "Súper Administrador" : "Administrador"} con códigos temporales de 6 dígitos en <b>Google Authenticator</b> o <b>Authy</b> (estándar RFC 6238). Incluye 8 códigos de respaldo de un solo uso y protección contra fuerza bruta.</p>
      <div id="totp-zona"><p class="suave">Cargando estado 2FA…</p></div>
    </section>` : ""}
    ${puedeTasa ? `<section class="tarjeta" id="ajustes-tasa-card">
      <div class="reng-cab">
        <h2>💱 Tasa de Cambio BCV (Art. 128 Ley BCV)</h2>
        <span class="insignia ${modoTasaActual === "MANUAL" ? "ambar" : "verde"}" id="aj-tasa-badge">${modoTasaActual === "MANUAL" ? "✍️ Manual" : "🔄 Automático (BCV Oficial)"}</span>
      </div>
      <p class="suave">USD vigente: <b id="aj-tasa-valor">${tasaActual ? `Bs. ${bs(tasaActual)}` : "Sin definir"}</b> · EUR vigente: <b id="aj-tasa-eur-valor">${Number(String(n.tasa_eur_bcv ?? "").replace(",", ".")) > 0 ? `Bs. ${bs(Number(String(n.tasa_eur_bcv).replace(",", ".")))}` : "Sin definir"}</b> · <span id="aj-tasa-fecha">${n.tasa_bcv_fecha ? `Actualizada: ${fechaLocal(n.tasa_bcv_fecha)}` : "Sin fecha registrada"}</span></p>
      <p class="pista">En modo <b>Automático</b>, el sistema consulta USD y EUR oficiales del BCV en una sola lectura y los replica a todas las empresas. Los precios, facturas, notas y libros siguen en <b>Bs. + USD</b> (exigencia SENIAT/imprentas digitales); los pagos también aceptan EUR convertido con su tasa BCV congelada.</p>
      <form id="tasa-ajustes-form">
        <label for="tasa_bcv_modo">Modo de actualización de la tasa BCV</label>
        <select id="tasa_bcv_modo" name="tasa_bcv_modo">
          <option value="AUTOMATICO" ${modoTasaActual === "AUTOMATICO" ? "selected" : ""}>🔄 Automático (Sincronización Oficial BCV)</option>
          <option value="MANUAL" ${modoTasaActual === "MANUAL" ? "selected" : ""}>✍️ Manual (Yo escribo la tasa cuando quiera)</option>
        </select>
        <label for="monedas_referencia">Moneda de referencia en pantalla principal</label>
        <select id="monedas_referencia" name="monedas_referencia">
          <option value="AMBOS" ${(n.monedas_referencia || "AMBOS") === "AMBOS" ? "selected" : ""}>💵💶 Ambos (Dólar USD y Euro EUR)</option>
          <option value="USD" ${n.monedas_referencia === "USD" ? "selected" : ""}>💵 Solo Dólar (USD)</option>
          <option value="EUR" ${n.monedas_referencia === "EUR" ? "selected" : ""}>💶 Solo Euro (EUR)</option>
        </select>
        <div id="caja-tasa-manual" ${modoTasaActual === "MANUAL" ? "" : "hidden"}>
          ${campo("tasa_bcv", "✍️ Tasa BCV manual (Bs por USD)", tasaActual ? String(tasaActual).replace(".", ",") : "", "text", 'inputmode="decimal" placeholder="Ej: 95,45"')}
          ${campo("tasa_eur_bcv", "✍️ Tasa BCV Euro manual (Bs por EUR, opcional)", n.tasa_eur_bcv ? String(n.tasa_eur_bcv).replace(".", ",") : "", "text", 'inputmode="decimal" placeholder="Ej: 103,80"')}
          <div id="tasa-advertencia-desv" class="aviso-anulado" hidden style="margin:8px 0"></div>
          ${admin ? `<label class="opcion" id="caja-tasa-confirmar" hidden><input type="checkbox" id="tasa_confirmar_distinta" name="confirmar_tasa_distinta"> ☑️ Confirmo aplicar esta tasa BCV distinta a la referencia (${superAdmin ? "Súper Admin" : "Administrador"}).</label>` : ""}
        </div>
        ${ERROR}
        <div class="dos-botones">
          <button class="boton verde" type="submit" id="tasa-guardar-btn">${modoTasaActual === "MANUAL" ? "💾 Guardar Tasa Manual" : "💾 Guardar Configuración BCV"}</button>
          <button class="boton contorno-azul" type="button" id="tasa-sync-ahora">🔄 Sincronizar con BCV ahora</button>
        </div>
      </form>
    </section>` : ""}
    ${superAdmin && codActivo === "DB_DEMO" ? `<section class="tarjeta">
      <div class="reng-cab"><h2>🧪 Estás viendo la Demo aislada</h2><span class="insignia ambar">Súper Admin</span></div>
      <p class="suave">Esta vista es temporal y no está vinculada permanentemente a tu correo. Regresa en cualquier momento a tu empresa principal.</p>
      <button class="boton verde" id="salir-demo-ajustes" type="button">↩️ Salir de Demo y volver a Principal</button>
    </section>` : ""}
    ${superAdmin && codActivo !== "DB_DEMO" ? `<section class="tarjeta">
      <div class="reng-cab"><h2>🏢 Mis Inquilinos / Empresas</h2><span class="insignia azul">Exclusivo Súper Admin</span></div>
      <p class="suave">Empresa activa: <b>${esc(n.nombre_razon_social)} (${esc(codActivo)})</b>. Accede al panel de botones cuadrados para dar de alta clientes, controlar Cloudflare D1, crear Demos, respaldar o dar de baja empresas.</p>
      <button class="boton" id="ir-inquilinos" type="button">🏢 Abrir Menú de Mis Inquilinos</button>
    </section>` : ""}
    ${admin ? `<form id="f" class="tarjeta">
      <div class="reng-cab"><h2>🏷️ Datos Fiscales, RIF SENIAT y Logo</h2><span class="insignia verde">${superAdmin ? "Administrador / Súper Admin" : "Exclusivo Administrador"}</span></div>
      <p class="suave"><b>¿Qué hace esta sección?</b> Define los datos fiscales oficiales del RIF (Art. 13 Providencia SNAT/2011/0071 y Art. 8 SNAT/2026/00093), los datos del representante legal y el logo que se imprimen en el encabezado de tus facturas, presupuestos, notas de crédito, notas de débito y recibos. Si dejas el logo en blanco, los documentos salen sin logo.</p>
      <label>🖼️ Logo en PDF y encabezado (opcional)</label>
      <div class="logo-caja">
        <div class="logo-preview" id="logo-vista">${logoActual ? `<img src="${esc(logoActual)}" alt="Logo">` : `<span class="suave">Sin logo</span>`}</div>
        <div style="flex:1;min-width:0">
          <label for="logo-archivo" class="pista" style="margin-top:0">Subir logotipo (PNG, JPG o WebP)</label>
          <input type="file" id="logo-archivo" accept="image/png,image/jpeg,image/webp" aria-label="Seleccionar imagen del logotipo de la empresa">
          <button type="button" class="boton chico contorno" id="logo-quitar" ${logoActual ? "" : "hidden"}>Quitar logo</button>
        </div>
      </div>
      ${NEGOCIO.map(([id, et]) => campo(id, et, n[id] ?? "")).join("")}
      <p class="pista">💳 Configura tus cuentas receptoras (Pago Móvil, Transferencia, Zelle, Binance, PayPal) en <b>Pagos → Mis datos</b>.${esDemoCliente ? "" : " Para cambiar entre Contribuyente Formal, Ordinario o Especial (IGTF 3%), usa la tarjeta <b>Condición Fiscal</b> justo debajo."}</p>
      <label class="opcion"><input type="checkbox" id="fiscal-confirmo" required> ☑️ Estoy seguro de guardar o modificar los datos fiscales y de contacto de este negocio (solo Administrador${superAdmin ? " y Súper Admin" : ""}).</label>
      ${ERROR}<button class="boton verde" type="submit" id="fiscal-guardar-btn" disabled>GUARDAR DATOS FISCALES Y LOGO</button>
    </form>
    ${!esDemoCliente ? `<section class="tarjeta" id="card-regimen-fiscal">
      <div class="reng-cab">
        <h2>⚖️ Condición Fiscal / Tipo de Contribuyente</h2>
        <span class="insignia ${infoRegimen(n.tipo_contribuyente).insignia}" id="regimen-actual-badge">${esc(infoRegimen(n.tipo_contribuyente).etiqueta)}</span>
      </div>
      <p class="suave">Controla automáticamente qué impuestos, leyendas en PDF y reportes SENIAT muestra el sistema según tu calificación vigente ante el SENIAT. Los documentos emitidos anteriormente conservan su configuración histórica congelada.</p>
      <form id="regimen-form">
        <label for="regimen_tipo">🏛️ Tipo de contribuyente ante el SENIAT</label>
        <select id="regimen_tipo" name="tipo_contribuyente">
          ${opcionesRegimenHtml(n.tipo_contribuyente || "ORDINARIO")}
        </select>
        <p class="pista" id="regimen-pista">${esc(infoRegimen(n.tipo_contribuyente).ayuda)}</p>
        ${campo("regimen_clave", `🔒 Tu contraseña actual (Administrador${superAdmin ? " o Súper Admin" : ""})`, "", "password", 'required autocomplete="current-password" placeholder="Ingresa tu contraseña para autorizar"')}
        <label class="opcion"><input type="checkbox" id="regimen-confirmo" required> ☑️ Estoy seguro de cambiar la condición fiscal (Tipo de Contribuyente) de este negocio según su estatus vigente ante el SENIAT.</label>
        ${ERROR}<button class="boton verde" type="submit" id="regimen-guardar-btn" disabled>GUARDAR CONDICIÓN FISCAL</button>
      </form>
    </section>` : ""}
    <section class="tarjeta"><h2>👥 Usuarios y Empleados</h2><p class="suave">Exclusivo del Administrador: crea usuarios para tus empleados (cajero, supervisor, bodega, contador), cámbiales la contraseña o desactívalos.</p>
      <button class="boton chico" id="usuarios" type="button">Administrar usuarios y claves</button></section>
    ${!esDemoCliente ? tarjetaMedio() : ""}
    ${!esDemoCliente ? `<section class="tarjeta" id="correo-config">
      <div class="reng-cab"><h2>✉️ Servicio de Correo y Cierre Mensual</h2><span class="insignia gris" id="correo-estado">Cargando…</span></div>
      <div id="correo-plat-banner" hidden class="correo-banner">
        <div class="correo-banner-tit" id="correo-plat-tit">✅ Correo de plataforma activo (incluido en tu plan)</div>
        <p class="suave" id="correo-plat-detalle" style="margin:4px 0 0;font-size:13px"></p>
      </div>
      <p class="suave"><b>¿Qué hace este servicio?</b> Envía facturas, notas y recibos en PDF a tus clientes y despacha automáticamente los <b>Libros Contables SENIAT en Excel (CSV)</b> al inicio de cada mes al correo del Administrador y Contador.</p>
      <label class="opcion" style="margin-bottom:12px">
        <input type="checkbox" id="cierre-mensual-chk" ${cierreAutoActivo ? "checked" : ""}>
        📊 Enviar automáticamente el Cierre Contable Mensual (${n.tipo_contribuyente === "FORMAL" ? "Relación de Ventas, Compras e ISLR en CSV" : n.tipo_contribuyente === "ESPECIAL" ? "Libros de Ventas, Compras, IVA, IGTF e ISLR en CSV" : "Libros de Ventas, Compras, IVA e ISLR en CSV"}) al inicio de cada mes al Administrador y Contador${n.ultimo_cierre_correo ? ` <small class="suave">(último enviado: ${esc(n.ultimo_cierre_correo)})</small>` : ""}.
      </label>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
        <button class="boton chico contorno-azul" id="correo-probar" type="button">📨 Enviar correo de prueba</button>
        ${superAdmin ? `<button class="boton chico contorno" id="ir-panel-correos-plat" type="button">👑 Panel Global de Correos</button>` : ""}
      </div>
      <div id="correo-historial-box"></div>
    </section>
    ${formularioCodigo()}
    <section class="tarjeta"><h2>💾 Respaldo y Exportación Portable</h2><p class="suave">Exclusivo del Administrador: descarga en cualquier momento la totalidad de tus datos en formato <b>restaurable (.json)</b> o en <b>paquete portable (.zip con hojas .csv para Excel y otros sistemas + respaldo .json)</b>. <b>Importante:</b> FacturaYa no sustituye la custodia fiscal legal de 10 años, la cual corresponde al contribuyente y a su Imprenta Digital autorizada.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="boton" id="respaldo" type="button">⬇️ Descargar respaldo completo (.json)</button>
        <button class="boton contorno-azul" id="respaldo-portable" type="button">📊 Exportar datos portables (.zip CSV + JSON)</button>
      </div></section>
    ${tarjetaRestaurar()}` : `<section class="tarjeta">
      <div class="reng-cab"><h2>✉️ Correos de Prueba en Entorno Demo</h2><span class="insignia ${estado.demo?.correo_habilitado ? "verde" : "gris"}">${estado.demo?.correo_habilitado ? `${estado.demo.correos_enviados}/${estado.demo.max_correos} usados` : "Desactivado"}</span></div>
      <p class="suave">${estado.demo?.correo_habilitado
        ? `Puedes probar el envío real de facturas y recibos PDF (hasta <b>${estado.demo.max_correos} correos</b> en total). Por seguridad, todos los envíos se redirigen exclusivamente a tu correo registrado (<b>${esc(estado.demo.email_prospecto_mascara)}</b>).`
        : "El envío de correos no fue habilitado en esta sesión demo. Puedes descargar y revisar cualquier factura, nota o recibo PDF directamente desde la pantalla."}</p>
      <p class="pista">🛡️ Las funciones administrativas críticas (Imprenta Digital, API de correo, 2FA, respaldos y restauración) están reservadas para cuentas de empresas activas.</p>
    </section>`}
    ${superAdmin && estado.modo === "PRACTICA" && codActivo !== "DB_DEMO" ? `<section class="tarjeta" id="card-salir-practica-emergencia">
      <div class="reng-cab"><h2>🚀 Activar Modo Real (Producción)</h2><span class="insignia ambar">Recuperación Súper Admin</span></div>
      <p class="suave">Esta empresa se encuentra marcada en <b>MODO PRÁCTICA</b>. Pulsa el botón inferior para pasarla inmediatamente a <b>MODO REAL</b> (numeración oficial SENIAT) y limpiar cualquier borrador de prueba.</p>
      <button type="button" class="boton verde" id="btn-activar-real-emergencia">✅ Activar Modo Real ahora</button>
    </section>` : ""}
    ${superAdmin && codActivo !== "DB_DEMO" ? `<section class="tarjeta">
      <div class="reng-cab"><h2>🗑️ ${codActivo === "principal" ? "Reiniciar base de datos de fábrica" : "Eliminar empresa y sus datos"}</h2><span class="insignia rojo">Exclusivo Súper Admin</span></div>
      <p class="suave">${codActivo === "principal"
        ? "Reinicia desde cero toda la base de datos de tu empresa principal (deja el sistema sin instalar)."
        : `Elimina por completo las tablas y datos de <b>${esc(n.nombre_razon_social || codActivo)}</b> (${esc(codActivo)}) y vuelve a tu empresa principal.`}</p>
      ${(codActivo === "principal" || (estado.modo === "REAL" && (estado.facturas_reales_n || 0) > 0))
        ? `<div class="aviso-anulado">⚠️ Protección Fiscal SENIAT: ${codActivo === "principal" ? "Esta es tu empresa principal" : "Negocio en Modo Real"} (${estado.facturas_reales_n || 0} documento(s) emitidos). Descarga un respaldo antes de continuar y escribe exactamente <b>REINICIAR-DEFINITIVAMENTE</b>.</div>`
        : ""}
      <form id="reiniciar-form">
        ${campo("clave_reinicio", "🔒 Tu contraseña de Súper Admin", "", "password", 'required autocomplete="current-password"')}
        ${(codActivo === "principal" || (estado.modo === "REAL" && (estado.facturas_reales_n || 0) > 0))
          ? campo("frase_confirmacion", "✍️ Escribe exactamente: REINICIAR-DEFINITIVAMENTE", "", "text", 'required autocomplete="off" placeholder="REINICIAR-DEFINITIVAMENTE"')
          : ""}
        <label class="opcion"><input type="checkbox" name="confirmo_reinicio" required> Confirmo borrar los datos de esta empresa.</label>
        ${ERROR}<button class="boton rojo" type="submit">🗑️ ${codActivo === "principal" ? "BORRAR Y REINSTALAR" : "ELIMINAR EMPRESA"}</button>
      </form></section>` : ""}` : ""}
    <section class="tarjeta" id="card-soporte">
      <h2>🛠️ Soporte y Atención al Cliente</h2>
      <p class="suave">¿Necesitas ayuda técnica con tu cuenta, facturas, libros SENIAT o gestión de tu suscripción? Escríbenos a nuestros canales oficiales:</p>
      <div class="soporte-lista">
        <div class="soporte-item">
          <div class="soporte-item-info">
            <div class="soporte-item-tit">📘 Manual ilustrado paso a paso</div>
            <div class="soporte-item-sub">Guía visual con capturas numeradas botón por botón (disponible en web y PDF para WhatsApp).</div>
          </div>
          <div class="soporte-item-acciones">
            <a class="boton chico contorno-azul" href="/manual" target="_blank" rel="noopener noreferrer">📖 Abrir manual</a>
            <a class="boton chico verde" href="/Manual-FacturaYa-VE.pdf" download="Manual-FacturaYa-VE.pdf">⬇️ PDF</a>
          </div>
        </div>
        <div class="soporte-item">
          <div class="soporte-item-info">
            <div class="soporte-item-tit">🧭 Guía de formalización para novatos</div>
            <div class="soporte-item-sub">Guía financiera y legal sencilla: regímenes SENIAT, anulación vs. Nota de Crédito, retenciones, IGTF y libros (web interactiva y PDF).</div>
          </div>
          <div class="soporte-item-acciones">
            <a class="boton chico contorno-azul" href="/guia-formalizacion" target="_blank" rel="noopener noreferrer">📖 Abrir guía</a>
            <a class="boton chico verde" href="/Guia-Formalizacion-FacturaYa-VE.pdf" download="Guia-Formalizacion-FacturaYa-VE.pdf">⬇️ PDF</a>
          </div>
        </div>
        <div class="soporte-item">
          <div class="soporte-item-info">
            <div class="soporte-item-tit">🛟 Soporte técnico e incidencias</div>
            <div class="soporte-item-dir">${esc(correoCorporativo("soporte"))}</div>
            <div class="soporte-item-sub">Fallos, dudas operativas, configuración de usuarios o reportes.</div>
          </div>
          <div class="soporte-item-acciones">
            <button type="button" class="boton chico contorno-azul" data-escribir-correo="soporte">✉️ Escribir</button>
            <button type="button" class="boton chico soporte-btn-copiar" data-copiar-correo="soporte">📋 Copiar</button>
          </div>
        </div>
        <div class="soporte-item">
          <div class="soporte-item-info">
            <div class="soporte-item-tit">💳 Pagos y suscripción</div>
            <div class="soporte-item-dir">${esc(correoCorporativo("pagos"))}</div>
            <div class="soporte-item-sub">Comprobantes de pago, renovaciones, planes y activaciones.</div>
          </div>
          <div class="soporte-item-acciones">
            <button type="button" class="boton chico contorno-azul" data-escribir-correo="pagos">✉️ Escribir</button>
            <button type="button" class="boton chico soporte-btn-copiar" data-copiar-correo="pagos">📋 Copiar</button>
          </div>
        </div>
        ${datosWhatsappContacto("soporte") ? `<div class="soporte-item">
          <div class="soporte-item-info">
            <div class="soporte-item-tit">💬 Soporte por WhatsApp (clientes activos)</div>
            <div class="soporte-item-sub">Deja tus datos de empresa y consulta por WhatsApp; te responderemos en breve.</div>
          </div>
          <div class="soporte-item-acciones">
            <a class="boton chico verde" href="${esc(datosWhatsappContacto("soporte").url)}" target="_blank" rel="nofollow noopener noreferrer">Escribir a soporte</a>
          </div>
        </div>` : ""}
      </div>
    </section>
    ${botonInstalarPwaHtml("ajustes") ? `<section class="tarjeta" id="card-pwa-ajustes" data-pwa-seccion${puedeMostrarBotonInstalar() ? "" : " hidden"}>
      <h2>📲 Aplicación Instalable (Celular y PC)</h2>
      <p class="suave">Instala FacturaYa Venezuela en la pantalla principal de tu teléfono, tablet o computadora para abrirlo a pantalla completa en un toque, sin perder las actualizaciones automáticas ni la sincronización fiscal SENIAT.</p>
      ${botonInstalarPwaHtml("ajustes")}
    </section>` : ""}
    <button class="boton contorno" id="salir">Cerrar sesión</button>`;

  $("#atras").addEventListener("click", () => (location.hash = "#/inicio"));
  $("#ir-inquilinos")?.addEventListener("click", () => (location.hash = "#/inquilinos"));
  $("#salir-demo-ajustes")?.addEventListener("click", async () => {
    try {
      fijarInquilinoTab("");
      await api("inquilinos/cambiar", "POST", { codigo: "principal" });
      aviso("De vuelta en tu empresa principal ✅");
      location.hash = "#/inquilinos/demo";
      await ruta();
    } catch (e) { aviso(e.message); }
  });
  raiz.querySelectorAll(".barra-super [data-destino], .barra-mant-super [data-destino]").forEach((b) => b.addEventListener("click", () => (location.hash = b.dataset.destino)));
  enlazarBotonesPwa(raiz, aviso);
  $("#cambiar-clave")?.addEventListener("click", () => vistaCambiarClave(estado, { forzado: false, alTerminar: () => { if (location.hash !== "#/ajustes") location.hash = "#/ajustes"; return ruta(); } }));
  $("#salir").addEventListener("click", async () => { fijarInquilinoTab(""); await api("logout", "POST"); history.replaceState(null, "", "/"); await ruta(); });

  if (admin && !esDemoCliente) {
    const pintar2fa = async (info, pasoSetup = null, codigosNuevos = null) => {
      const badge = $("#totp-badge"), zona = $("#totp-zona");
      if (!badge || !zona) return;
      if (codigosNuevos) {
        badge.textContent = "🟢 2FA ACTIVO";
        badge.className = "insignia verde";
        const textoCodigos = codigosNuevos.join("\n");
        zona.innerHTML = `<div class="aviso-control"><b>✅ 2FA activado correctamente.</b> Guarda estos <b>8 códigos de respaldo de un solo uso</b> en un lugar seguro (si pierdes el teléfono, cada uno te permite entrar una vez). Se muestran una sola vez:</div>
          <pre class="codigo" id="codigos-2fa-txt" style="white-space:pre-wrap;text-align:center;line-height:1.8">${esc(textoCodigos)}</pre>
          <div class="dos-botones">
            <button type="button" class="boton chico contorno-azul" id="copiar-2fa-cods">📋 Copiar 8 códigos</button>
            <button type="button" class="boton chico verde" id="listo-2fa">Ya los guardé ✅</button>
          </div>`;
        $("#copiar-2fa-cods")?.addEventListener("click", async () => {
          try { await navigator.clipboard.writeText(textoCodigos); aviso("Códigos de respaldo copiados ✅"); }
          catch { aviso("Selecciona los códigos y cópialos manualmente."); }
        });
        $("#listo-2fa")?.addEventListener("click", () => cargar2fa());
        return;
      }
      if (pasoSetup) {
        badge.textContent = "⏳ Escanea el QR";
        badge.className = "insignia ambar";
        const { generarQrSvg } = await modQr();
        const svgQr = generarQrSvg(pasoSetup.otpauth_uri, { tamPx: 210 });
        zona.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;gap:10px;margin:10px 0">
            <div style="background:#fff;padding:10px;border-radius:12px;border:1px solid #d5dde7">${svgQr}</div>
            <small class="suave">Escanea este QR con <b>Google Authenticator</b> o <b>Authy</b>. Si prefieres ingresarlo a mano, usa esta clave:</small>
            <code class="codigo" id="totp-secreto-txt" style="font-size:14px;word-break:break-all">${esc(pasoSetup.secreto)}</code>
            <button type="button" class="boton chico contorno-azul" id="copiar-totp-sec">📋 Copiar clave manual</button>
          </div>
          <form id="f-2fa-activar">
            ${campo("codigo", "🔢 Código de 6 dígitos de tu app autenticadora", "", "text", 'required inputmode="numeric" maxlength="10" autocomplete="one-time-code" placeholder="123456"')}
            ${ERROR}
            <div class="dos-botones">
              <button type="submit" class="boton verde">✅ Confirmar y activar 2FA</button>
              <button type="button" class="boton contorno" id="cancelar-2fa">Cancelar</button>
            </div>
          </form>`;
        $("#copiar-totp-sec")?.addEventListener("click", async () => {
          try { await navigator.clipboard.writeText(pasoSetup.secreto); aviso("Clave secreta copiada ✅"); }
          catch { aviso("Selecciona la clave y cópiala."); }
        });
        $("#cancelar-2fa")?.addEventListener("click", () => cargar2fa());
        enviar($("#f-2fa-activar"), async (d) => {
          const r = await api("cuenta/2fa/activar", "POST", { codigo: d.codigo });
          aviso("2FA activado ✅");
          pintar2fa({ ...info, activo: true, codigos_respaldo_restantes: r.codigos_respaldo?.length || 8 }, null, r.codigos_respaldo);
        });
        return;
      }
      if (info.activo) {
        badge.textContent = "🟢 2FA ACTIVO";
        badge.className = "insignia verde";
        zona.innerHTML = `<p class="pista">Tu cuenta de ${superAdmin ? "Súper Administrador" : "Administrador"} exige un código TOTP al iniciar sesión. Códigos de respaldo restantes: <b>${info.codigos_respaldo_restantes}</b>.</p>
          <button type="button" class="boton chico contorno" id="abrir-desactivar-2fa">🔓 Desactivar 2FA</button>
          <form id="f-2fa-desactivar" hidden style="margin-top:10px">
            ${campo("clave_2fa_off", "🔒 Tu contraseña actual", "", "password", 'required autocomplete="current-password"')}
            ${campo("codigo_2fa_off", "🔢 Código 2FA actual (o código de respaldo)", "", "text", 'required maxlength="20" autocomplete="one-time-code" placeholder="123456"')}
            ${ERROR}<button type="submit" class="boton rojo">Desactivar 2FA</button>
          </form>`;
        $("#abrir-desactivar-2fa")?.addEventListener("click", () => { $("#f-2fa-desactivar").hidden = !$("#f-2fa-desactivar").hidden; });
        enviar($("#f-2fa-desactivar"), async (d) => {
          await api("cuenta/2fa/desactivar", "POST", { clave: d.clave_2fa_off, codigo: d.codigo_2fa_off });
          aviso("2FA desactivado.");
          await cargar2fa();
        });
      } else {
        badge.textContent = "⚪ Desactivado";
        badge.className = "insignia gris";
        zona.innerHTML = `${!info.master_key_lista ? `<p class="error">Configura primero <code>MASTER_KEY</code> en Cloudflare para cifrar tu secreto 2FA.</p>` : ""}
          <form id="f-2fa-iniciar">
            ${campo("clave_2fa_on", "🔒 Confirma tu contraseña actual para generar el QR", "", "password", 'required autocomplete="current-password"')}
            ${ERROR}<button type="submit" class="boton chico verde" ${!info.master_key_lista ? "disabled" : ""}>🔐 Configurar 2FA (Generar QR)</button>
          </form>`;
        enviar($("#f-2fa-iniciar"), async (d) => {
          const r = await api("cuenta/2fa/iniciar", "POST", { clave: d.clave_2fa_on });
          pintar2fa(info, r);
        });
      }
    };
    const cargar2fa = async () => {
      try {
        const info = await api("cuenta/2fa/estado");
        pintar2fa(info);
      } catch (e) {
        if ($("#totp-badge")) { $("#totp-badge").textContent = "Error"; $("#totp-badge").className = "insignia rojo"; }
        if ($("#totp-zona")) $("#totp-zona").innerHTML = `<p class="error">${esc(e.message)}</p>`;
      }
    };
    cargar2fa();
  }

  if (puedeTasa) {
    const selModo = $("#tasa_bcv_modo");
    const cajaManual = $("#caja-tasa-manual");
    const inpTasaManual = $("#tasa_bcv");
    const boxAdvTasa = $("#tasa-advertencia-desv");
    const cajaConfirmarTasa = $("#caja-tasa-confirmar");
    const chkConfirmarTasa = $("#tasa_confirmar_distinta");
    const btnGuardarTasa = $("#tasa-guardar-btn");
    const maxDesvPctCfg = Number(n.tasa_manual_max_desviacion_pct) || 15;
    const tasaEmpE8 = tasaActual > 0 ? aTasaE8(String(tasaActual)) : null;
    const tasaGlobE8 = n.tasa_bcv_global ? aTasaE8(String(n.tasa_bcv_global)) : null;

    const evaluarAdvertenciaTasaUi = () => {
      if (!boxAdvTasa || !selModo || selModo.value !== "MANUAL") {
        if (boxAdvTasa) boxAdvTasa.hidden = true;
        if (cajaConfirmarTasa) cajaConfirmarTasa.hidden = true;
        if (chkConfirmarTasa) chkConfirmarTasa.checked = false;
        return;
      }
      const nuevaE8 = aTasaE8(inpTasaManual?.value || "");
      if (!nuevaE8 || Number.isNaN(nuevaE8)) {
        boxAdvTasa.hidden = true;
        if (cajaConfirmarTasa) cajaConfirmarTasa.hidden = true;
        return;
      }
      const nuevaB = BigInt(nuevaE8);
      const calcPct = (refE8) => {
        if (!refE8 || Number.isNaN(refE8) || refE8 <= 0) return { pct: 0, absurda: false };
        const refB = BigInt(refE8);
        const diff = nuevaB >= refB ? nuevaB - refB : refB - nuevaB;
        const pct = Number((diff * 10000n) / refB) / 100;
        const absurda = nuevaB * 10n < refB || nuevaB > refB * 10n;
        return { pct, absurda };
      };
      const rEmp = calcPct(tasaEmpE8);
      const rGlob = calcPct(tasaGlobE8);
      const maxPct = Math.max(rEmp.pct, rGlob.pct);
      const esAbsurda = rEmp.absurda || rGlob.absurda;
      const superaTope = esAbsurda || maxPct > maxDesvPctCfg;
      if (maxPct >= 0.5) {
        const pctTexto = (rEmp.pct > 0 ? rEmp.pct : maxPct).toFixed(2).replace(".", ",");
        const refNota = rGlob.pct > rEmp.pct ? ` (y ${rGlob.pct.toFixed(2).replace(".", ",")} % frente a la tasa oficial BCV)` : "";
        let extra = "";
        if (esAbsurda && !superAdmin) {
          extra = " Valor extremo fuera del rango permitido (1/10× a 10×): solo el Súper Administrador puede aplicarlo.";
        } else if (superaTope) {
          extra = admin
            ? ` Supera el tope de ±${maxDesvPctCfg} %. Marca la casilla de confirmación inferior para guardar.`
            : ` Supera el tope de ±${maxDesvPctCfg} %. Un Supervisor no puede forzar cambios amplios; requiere autorización de un Administrador.`;
        }
        boxAdvTasa.textContent = `⚠️ La nueva tasa difiere ${pctTexto} % de la anterior${refNota}.${extra}`;
        boxAdvTasa.hidden = false;
      } else {
        boxAdvTasa.hidden = true;
      }
      if (cajaConfirmarTasa) {
        const mostrarCheck = admin && superaTope && (!esAbsurda || superAdmin);
        cajaConfirmarTasa.hidden = !mostrarCheck;
        if (!mostrarCheck && chkConfirmarTasa) chkConfirmarTasa.checked = false;
      }
    };
    selModo?.addEventListener("change", () => {
      const esManual = selModo.value === "MANUAL";
      if (cajaManual) cajaManual.hidden = !esManual;
      if (btnGuardarTasa) btnGuardarTasa.textContent = esManual ? "💾 Guardar Tasa Manual" : "💾 Guardar Modo Automático";
      evaluarAdvertenciaTasaUi();
    });
    inpTasaManual?.addEventListener("input", evaluarAdvertenciaTasaUi);
    evaluarAdvertenciaTasaUi();
    enviar($("#tasa-ajustes-form"), async (d) => {
      const modoElegido = d.tasa_bcv_modo === "MANUAL" ? "MANUAL" : "AUTOMATICO";
      const monRef = ["USD", "EUR", "AMBOS"].includes(String(d.monedas_referencia || "").toUpperCase())
        ? String(d.monedas_referencia).toUpperCase()
        : "AMBOS";
      const payload = { tasa_bcv_modo: modoElegido, tasa_eur_modo: modoElegido, monedas_referencia: monRef };
      if (modoElegido === "MANUAL") {
        payload.tasa_bcv = d.tasa_bcv;
        if (String(d.tasa_eur_bcv || "").trim()) payload.tasa_eur_bcv = d.tasa_eur_bcv;
        if (admin && chkConfirmarTasa?.checked) payload.confirmar_tasa_distinta = true;
      }
      try {
        await api("config", "PUT", payload);
      } catch (err) {
        if (err?.codigo === "TASA_FUERA_DE_RANGO") {
          const pct = Number(err?.datos?.desviacion_pct || 0).toFixed(2).replace(".", ",");
          if (boxAdvTasa) {
            boxAdvTasa.textContent = `⚠️ La nueva tasa difiere ${pct} % de la anterior. ${err.message}`;
            boxAdvTasa.hidden = false;
          }
          if (cajaConfirmarTasa) {
            cajaConfirmarTasa.hidden = !(admin && err?.datos?.puede_forzar);
          }
        }
        throw err;
      }
      aviso(modoElegido === "MANUAL" ? "Tasas BCV manuales y moneda de referencia guardadas ✅" : "Configuración BCV guardada ✅");
      await ruta();
    });
    $("#tasa-sync-ahora")?.addEventListener("click", async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      btn.textContent = "⏳ Consultando BCV…";
      try {
        const r = await api("sistema/tasa-bcv/sincronizar", "POST", {});
        const eurNota = r.tasa_eur_bcv ? ` · EUR Bs. ${bs(Number(r.tasa_eur_bcv))}` : "";
        if (r.pendiente_aprobacion && r.tasa_pendiente) {
          aviso(`⚠️ Tasa retenida por variación alta (${r.tasa_pendiente.variacion_pct}%): Bs. ${bs(Number(r.tasa_pendiente.tasa_bcv))} requiere aprobación del Súper Admin. Sigue vigente Bs. ${bs(Number(r.tasa_bcv))}.`);
        } else if (r.enfriamiento_activo) {
          const hace = r.minutos_hace > 0 ? `hace ${r.minutos_hace} min` : "hace menos de 1 min";
          aviso(`Tasa BCV al día (${hace}): USD Bs. ${bs(Number(r.tasa_bcv))}${eurNota} (${r.fuente}) ✅`);
        } else {
          aviso(`Tasa BCV sincronizada: USD Bs. ${bs(Number(r.tasa_bcv))}${eurNota} (${r.fuente}) ✅`);
        }
        await ruta();
      } catch (e) {
        aviso(e.message);
      } finally {
        btn.disabled = false;
        btn.textContent = "🔄 Sincronizar con BCV ahora";
      }
    });
  }

  if (!admin) return;

  $("#cierre-mensual-chk")?.addEventListener("change", async (ev) => {
    try {
      await api("config", "PUT", { cierre_mensual_correo: ev.target.checked ? 1 : 0 });
      aviso(ev.target.checked ? "Envío automático de cierre mensual activado ✅" : "Envío automático de cierre mensual desactivado.");
    } catch (e) {
      aviso(e.message);
    }
  });

  $("#fiscal-confirmo")?.addEventListener("change", () => {
    $("#fiscal-guardar-btn").disabled = !$("#fiscal-confirmo").checked;
  });
  $("#regimen-confirmo")?.addEventListener("change", () => {
    $("#regimen-guardar-btn").disabled = !$("#regimen-confirmo").checked;
  });
  $("#regimen_tipo")?.addEventListener("change", (e) => {
    const p = $("#regimen-pista");
    if (p) p.textContent = infoRegimen(e.target.value).ayuda;
  });
  if ($("#regimen-form")) enviar($("#regimen-form"), async (d) => {
    const r = await api("config/regimen", "PUT", {
      tipo_contribuyente: d.tipo_contribuyente,
      clave_actual: d.regimen_clave,
      confirmo_regimen: $("#regimen-confirmo")?.checked,
    });
    $("#regimen_clave").value = "";
    $("#regimen-confirmo").checked = false;
    $("#regimen-guardar-btn").disabled = true;
    aviso(`Condición fiscal actualizada a ${infoRegimen(r.tipo_contribuyente).etiqueta} ✅`);
    await ruta();
  });

  $("#logo-archivo")?.addEventListener("change", async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      logoActual = await optimizarLogo(file);
      $("#logo-vista").innerHTML = `<img src="${esc(logoActual)}" alt="Logo">`;
      $("#logo-quitar").hidden = false;
      aviso("Logo listo: marca la casilla de confirmación y pulsa «GUARDAR DATOS FISCALES Y LOGO» ✅");
    } catch (err) {
      aviso(err.message);
    }
  });
  $("#logo-quitar")?.addEventListener("click", () => {
    logoActual = "";
    $("#logo-vista").innerHTML = `<span class="suave">Sin logo</span>`;
    $("#logo-quitar").hidden = true;
    if ($("#logo-archivo")) $("#logo-archivo").value = "";
  });

  $("#usuarios")?.addEventListener("click", () => (location.hash = "#/usuarios"));
  if (!esDemoCliente) {
    enlazarCodigo(ruta);
    enlazarMedio(ruta).catch((e) => aviso(e.message));
    api("sistema/correo").then((cfg) => {
      const est = $("#correo-estado");
      if (!est) return;
      const ban = $("#correo-plat-banner");
      const tit = $("#correo-plat-tit");
      const det = $("#correo-plat-detalle");
      const nomNeg = cfg.negocio_nombre || n.nombre_razon_social || "Tu negocio";
      const reply = cfg.reply_to || n.email || "tu correo en Datos Fiscales";
      if (cfg.modo_plataforma) {
        est.textContent = "Plataforma activa";
        est.className = "insignia verde";
        if (ban) ban.hidden = false;
        if (tit) tit.textContent = "✅ Correo de plataforma activo (incluido en tu plan)";
        if (det) {
          det.innerHTML = `Remitente visible: <b>${esc(nomNeg)} (vía ${esc(cfg.nombre_plataforma || "FacturaYa Venezuela")})</b> &lt;${esc(cfg.remitente_plataforma || cfg.remitente)}&gt; · Respuestas directas (Reply-To) a: <b>${esc(reply)}</b>.`;
        }
      } else {
        est.textContent = cfg.clave_configurada ? `Activo · ${cfg.proveedor}` : "Administrado por plataforma";
        est.className = `insignia ${cfg.clave_configurada ? "verde" : "gris"}`;
        if (ban) ban.hidden = false;
        if (tit) tit.textContent = cfg.clave_configurada ? "✅ Servicio de correo activo" : "ℹ️ Correo administrado por FacturaYa Venezuela";
        if (det) {
          det.innerHTML = cfg.clave_configurada
            ? `Remitente configurado: <b>${esc(cfg.nombre_remitente || nomNeg)}</b> &lt;${esc(cfg.remitente)}&gt;.`
            : `El envío de facturas y cierres mensuales es administrado por la plataforma sin necesidad de configurar API Keys en tu empresa. Las respuestas llegarán a <b>${esc(reply)}</b>.`;
        }
      }
    }).catch(() => {});
    renderHistorialCorreoInquilino($("#correo-historial-box"));
    $("#ir-panel-correos-plat")?.addEventListener("click", () => (location.hash = "#/inquilinos/correos-plataforma"));
    $("#correo-probar")?.addEventListener("click", async () => {
      try {
        const r = await api("sistema/correo/probar", "POST", {});
        aviso(`Correo de prueba enviado a ${r.destino} ✅`);
        renderHistorialCorreoInquilino($("#correo-historial-box"));
      } catch (e) {
        aviso(e.message);
        renderHistorialCorreoInquilino($("#correo-historial-box"));
      }
    });
    $("#restaurar-ir")?.addEventListener("click", () => (location.hash = "#/restaurar"));
    $("#respaldo")?.addEventListener("click", async () => {
      try {
        const r = await fetch("/api/sistema/respaldo"); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "No se pudo descargar el respaldo.");
        const a = document.createElement("a"); a.href = URL.createObjectURL(await r.blob()); a.download = `respaldo-${new Date().toISOString().slice(0, 10)}.json`; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000); aviso("Respaldo descargado ✅");
      } catch (e) { aviso(e.message); }
    });
    $("#respaldo-portable")?.addEventListener("click", async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      try {
        const r = await fetch("/api/sistema/respaldo-portable");
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "No se pudo exportar el paquete ZIP.");
        const disp = r.headers.get("Content-Disposition") || "";
        const m = disp.match(/filename="([^"]+)"/);
        const a = document.createElement("a");
        a.href = URL.createObjectURL(await r.blob());
        a.download = m ? m[1] : `exportacion-facturaya-${new Date().toISOString().slice(0, 10)}.zip`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        aviso("Exportación portable (.zip con CSV + JSON) descargada ✅");
      } catch (e) { aviso(e.message); }
      finally { btn.disabled = false; }
    });
  }
  enviar($("#f"), async (d) => {
    d.logo_base64 = logoActual ?? "";
    d.confirmo_fiscal = $("#fiscal-confirmo")?.checked;
    await api("config", "PUT", d);
    aviso("Datos fiscales y logo guardados ✅");
    location.hash = "#/inicio";
  });
  $("#btn-activar-real-emergencia")?.addEventListener("click", async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    btn.textContent = "⏳ Activando Modo Real…";
    try {
      await api("sistema/salir-en-vivo", "POST", {
        primer_factura: 1,
        primer_control: 1,
        primer_presupuesto: 1,
        primer_recibo: 1,
        primer_nota_credito: 1,
        primer_nota_debito: 1,
        confirmo: true,
      });
      aviso("Modo Real activado correctamente ✅");
      await ruta();
    } catch (e) {
      aviso(e.message);
      btn.disabled = false;
      btn.textContent = "✅ Activar Modo Real ahora";
    }
  });
  if ($("#reiniciar-form")) enviar($("#reiniciar-form"), async (d) => {
    if (!confirm("⚠️ ¿Seguro que deseas BORRAR TODA LA BASE DE DATOS de este negocio y reinstalar desde cero?")) return;
    if (estado.modo === "REAL" && (estado.facturas_reales_n || 0) > 0) {
      const rResp = await fetch("/api/sistema/respaldo");
      if (!rResp.ok) throw new Error((await rResp.json().catch(() => ({}))).error || "No se pudo descargar el respaldo obligatorio previo al borrado.");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await rResp.blob());
      a.download = `respaldo-previo-baja-${codActivo}-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }
    const rRein = await api("sistema/reiniciar-fabrica", "POST", {
      clave: d.clave_reinicio,
      confirmo: d.confirmo_reinicio === "on",
      frase_confirmacion: d.frase_confirmacion || "",
    });
    if (rRein?.regreso_a_principal) fijarInquilinoTab("principal");
    else fijarInquilinoTab("");
    aviso("Respaldo descargado y base de datos reiniciada de fábrica ✅");
    history.replaceState(null, "", "/");
    await ruta();
  });
}

async function ruta() {
  detenerRelojDemo();
  document.body.classList.remove("modo-portada");
  window.scrollTo(0, 0);
  try {
    try {
      estado = await api("estado");
    } catch (eEstado) {
      const hashActual = (location.hash || "").trim();
      const esRutaPublica = !hashActual || hashActual === "#" || hashActual === "#/" || hashActual === "#/login";
      if (esRutaPublica) {
        // Si un rastreador (ej. Googlebot) cancela /api/estado o hay un corte momentáneo en portada,
        // siempre mostramos la portada pública completa en lugar de una pantalla de error (evita Soft 404).
        estado = { instalado: true, sesion: false, turnstile_site_key: null, whatsapp_contacto: { activo: true } };
        return vistaLogin();
      }
      throw eEstado;
    }
    if (!estado.instalado) return vistaInstalar();
    if (!estado.sesion) return vistaLogin();
    fijarPermisos(estado.permisos);
    if (estado.restaurando && !puede("admin")) return (await modRestaurar()).pantallaOcupado(ruta);
    if (estado.usuario.debe_cambiar_clave) return vistaCambiarClave(estado, { forzado: true, alTerminar: ruta });
    const [hashPath, hashQuery = ""] = location.hash.replace(/^#\/?/, "").split("?");
    const [seccion, id, extra] = hashPath.split("/");
    const queryParams = new URLSearchParams(hashQuery);
    if (estado.restaurando && seccion !== "restaurar") return (await modRestaurar()).vistaRestaurar(estado, ruta);
    if (seccion === "restaurar") { if (puede("admin") && !estado?.demo?.activo) (await modRestaurar()).vistaRestaurar(estado, ruta); else vistaInicio(); }
    else if (seccion === "inquilinos") { if (puede("super")) await (await modInquilinos()).vistaInquilinos(id, { estado, URL_PORTAL_OFICIAL, infoRegimen, opcionesRegimenHtml, copiarTextoSeguro, optimizarLogo, vistaInicio, ruta }); else vistaInicio(); }
    else if (seccion === "ajustes") await vistaAjustes();
    else if (seccion === "usuarios") { if (puede("admin")) await vistaUsuarios(estado); else vistaInicio(); }
    else if (seccion === "clientes") await (await modClientes()).vistaClientes(estado, id);
    else if (seccion === "factura") await (await modFactura()).vistaFactura(estado, id, extra, { sinControl: queryParams.get("sin_control") === "1" });
    else if (seccion === "guias") await (await modGuias()).vistaGuias(estado, id, extra);
    else if (seccion === "contingencia") await (await modContingencia()).vistaContingencia(estado);
    else if (seccion === "pagos") await (await modPagos()).vistaPagos(estado, id, extra);
    else if (seccion === "compras") await (await modCompras()).vistaCompras(estado, id);
    else if (seccion === "proveedores") await (await modCompras()).vistaProveedores(estado, id);
    else if (seccion === "existencias") await (await modCompras()).vistaExistencias(estado, id);
    else if (seccion === "informes") await (await modInformes()).vistaInformes(estado, id);
    else if (seccion === "inventario" || seccion === "catalogo") await (await modCatalogo()).vistaCatalogo(estado, id);
    else vistaInicio();
    montarBarraDemo();
  } catch (e) {
    raiz.innerHTML = `<section class="tarjeta"><h1>⚠️ No se pudo cargar</h1><p class="error">${esc(e.message)}</p><button class="boton" id="reintentar">Reintentar</button></section>`;
    $("#reintentar").addEventListener("click", ruta);
  }
}
window.addEventListener("facturaya:mantenimiento", (ev) => {
  detenerRelojDemo();
  estado = {
    ...estado,
    sesion: false,
    mantenimiento: true,
    mensaje_mantenimiento: ev?.detail?.mensaje || ev?.detail?.error || "",
  };
  history.replaceState(null, "", "/");
  vistaLogin();
  window.scrollTo(0, 0);
});
window.addEventListener("facturaya:demo-expirado", (ev) => {
  detenerRelojDemo();
  fijarInquilinoTab("");
  try { sessionStorage.removeItem("inq_tab"); } catch { /* noop */ }
  estado = {
    ...estado,
    sesion: false,
    demo: null,
    demo_expirado: true,
    mensaje_demo_expirado: ev?.detail?.error || "",
  };
  history.replaceState(null, "", "/");
  vistaLogin();
  window.scrollTo(0, 0);
});
let refrescandoResumen = false;
window.addEventListener("facturaya:app-resume", async () => {
  if (refrescandoResumen || !estado?.sesion || navigator.onLine === false) return;
  const [hashPath] = location.hash.replace(/^#\/?/, "").split("?");
  if (hashPath && hashPath !== "inicio") return; // Nunca interrumpir formularios abiertos
  refrescandoResumen = true;
  try {
    const prevTasa = String(estado?.negocio?.tasa_bcv ?? "");
    const prevFecha = String(estado?.negocio?.tasa_bcv_fecha ?? "");
    const prevModo = String(estado?.negocio?.tasa_bcv_modo ?? "");
    const nuevo = await api("estado");
    if (nuevo?.sesion && nuevo?.negocio) {
      const cambio =
        String(nuevo.negocio.tasa_bcv ?? "") !== prevTasa ||
        String(nuevo.negocio.tasa_bcv_fecha ?? "") !== prevFecha ||
        String(nuevo.negocio.tasa_bcv_modo ?? "") !== prevModo;
      estado = nuevo;
      if (cambio) vistaInicio();
    }
  } catch {} finally { refrescandoResumen = false; }
});
window.addEventListener("hashchange", ruta);
iniciarPwaYConectividad();
ruta();
