// Pantallas de USUARIOS Y CUENTA (Fase 7.1): lista y alta de usuarios (solo el administrador), claves temporales, código de recuperación,
// recuperar la clave olvidada y cambio de clave. Las claves temporales y los códigos se muestran UNA sola vez.
import { $, raiz, esc, api, aviso, campo, enviar, montarTurnstile, ERROR } from "./comun.js?v=20261225v720";

const ETIQUETA_ROL = {
  SUPER_ADMIN: "Súper Administrador (Plataforma)",
  ADMIN: "Administrador",
  SUPERVISOR: "Supervisor",
  CAJERO: "Cajero",
  BODEGA: "Bodega",
  CONTADOR: "Contador (Libros SENIAT)",
};
const AYUDA_ROL = {
  SUPER_ADMIN: "Control total + reinicio de fábrica",
  ADMIN: "Todo el negocio y usuarios",
  SUPERVISOR: "Caja, devoluciones, inventario y tasa",
  CAJERO: "Solo facturación, clientes y cobros",
  BODEGA: "Inventario, proveedores y compras",
  CONTADOR: "Solo lectura y descarga de Libros SENIAT",
};

// Tarjeta con un secreto que se muestra una sola vez (clave temporal o código de recuperación) y botón de copiar
export function tarjetaSecreto(secreto, aviso1) {
  return `<section class="tarjeta secreto"><p class="suave">${aviso1}</p><p class="codigo" id="secreto" aria-label="Valor secreto">${esc(secreto)}</p>
    <button type="button" class="boton chico contorno" id="copiar">📋 Copiar</button></section>`;
}
export function enlazarCopiar(texto) {
  const b = $("#copiar"); if (!b) return;
  b.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(texto); aviso("Copiado ✅"); }
    catch { const r = document.createRange(); r.selectNodeContents($("#secreto")); getSelection().removeAllRanges(); getSelection().addRange(r); aviso("Selecciónalo y cópialo"); }
  });
}

function enlacesLegalesYManualesHtml() {
  return `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:8px;margin-top:10px">
    <a class="boton chico contorno" href="/terminos.html" target="_blank" rel="noopener noreferrer">📄 Términos</a>
    <a class="boton chico contorno" href="/privacidad.html" target="_blank" rel="noopener noreferrer">🔒 Privacidad</a>
    <a class="boton chico contorno-azul" href="/Manual-FacturaYa-VE.pdf" download>📘 Manual PDF</a>
    <a class="boton chico contorno-azul" href="/Guia-Formalizacion-FacturaYa-VE.pdf" download>🧾 Guía PDF</a>
  </div>`;
}

// Pantalla completa para guardar el código de recuperación (no se puede seguir sin confirmar que se guardó)
export function pantallaCodigo(codigo, { titulo = "🔐 Tu código de recuperación", boton = "CONTINUAR ➔", alContinuar }) {
  raiz.innerHTML = `<section class="tarjeta"><h1>${titulo}</h1>
    <p class="suave">Guárdalo en un lugar seguro: permite recuperar el acceso de administrador sin depender del correo. <b>Se muestra una sola vez.</b></p>
    ${tarjetaSecreto(codigo, "Tu código:")}
    <p class="pista" style="margin:10px 0 4px">Documentos legales y guías de tu cuenta (disponibles para ver o descargar):</p>
    ${enlacesLegalesYManualesHtml()}
    <label class="opcion" style="margin-top:12px"><input type="checkbox" id="guardado"> Ya guardé mi código en un lugar seguro.</label>
    <button class="boton" id="seguir" disabled>${boton}</button></section>`;
  enlazarCopiar(codigo);
  $("#guardado").addEventListener("change", (e) => { $("#seguir").disabled = !e.target.checked; });
  $("#seguir").addEventListener("click", alContinuar);
}

// Olvidé mi contraseña: 1) Recuperación jerárquica por correo al Administrador, o 2) Código maestro de un solo uso
export function vistaRecuperar(alVolver, turnstileKey = null) {
  raiz.innerHTML = `
    <section class="tarjeta"><h1>✉️ Recuperar clave por correo</h1>
      <p class="suave">Por seguridad jerárquica, la clave temporal de cualquier usuario se envía siempre al <b>correo del Administrador</b>.</p>
      <form id="f-correo">
        ${campo("email_correo", "✉️ Correo del usuario a recuperar", "", "email", 'required autocomplete="username" placeholder="usuario@tunegocio.com"')}
        <div id="ts-rec-correo" class="ts-caja"></div>
        <p id="ok-correo" class="ganancia-txt" hidden></p>
        ${ERROR}<button class="boton verde" type="submit">ENVIAR CLAVE AL CORREO DEL ADMINISTRADOR ➔</button>
      </form>
    </section>
    <section class="tarjeta"><h2>🔐 O recuperar con Código Maestro (1 uso)</h2>
      <p class="suave">Exclusivo para el administrador con el código guardado al instalar:</p>
      <form id="f">
        ${campo("email", "✉️ Correo del administrador", "", "email", 'required autocomplete="username"')}
        ${campo("codigo", "🔐 Código de recuperación", "", "text", 'required autocomplete="off" autocapitalize="characters" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX"')}
        ${campo("clave_nueva", "🔒 Contraseña nueva (mínimo 10 caracteres)", "", "password", 'required minlength="10" autocomplete="new-password"')}
        <div id="ts-rec-codigo" class="ts-caja"></div>
        ${ERROR}<button class="boton" type="submit">CAMBIAR CONTRASEÑA CON CÓDIGO ➔</button>
      </form>
      <button class="boton contorno" id="volver" type="button">← Volver al inicio de sesión</button>
    </section>`;
  $("#volver").addEventListener("click", alVolver);
  const tsCorreo = montarTurnstile($("#ts-rec-correo"), turnstileKey, "recuperar_correo");
  const tsCodigo = montarTurnstile($("#ts-rec-codigo"), turnstileKey, "recuperar_codigo");
  enviar($("#f-correo"), async (d) => {
    try {
      const r = await api("recuperar-correo", "POST", { email: d.email_correo, cf_turnstile_response: d["cf-turnstile-response"] || tsCorreo.token() });
      const msg = $("#ok-correo");
      msg.textContent = r.mensaje || "Solicitud procesada ✅ Revisa el correo del Administrador.";
      msg.hidden = false;
      aviso("Clave enviada al correo del Administrador ✅");
    } catch (e) {
      tsCorreo.reset();
      throw e;
    }
  });
  enviar($("#f"), async (d) => {
    try {
      const r = await api("recuperar", "POST", { ...d, cf_turnstile_response: d["cf-turnstile-response"] || tsCodigo.token() });
      pantallaCodigo(r.codigo_recuperacion, { titulo: "✅ Contraseña cambiada · tu código NUEVO", boton: "IR A INICIAR SESIÓN ➔", alContinuar: alVolver });
    } catch (e) {
      tsCodigo.reset();
      throw e;
    }
  });
}

// Cambio de clave: obligatorio con una clave temporal (forzado = true) o voluntario desde Ajustes
export function vistaCambiarClave(estado, { forzado, alTerminar }) {
  const extraActual = forzado
    ? 'required autocomplete="one-time-code" autocapitalize="characters" placeholder="Ej: XXXX-XXXX-XXXX"'
    : 'required autocomplete="current-password"';
  raiz.innerHTML = `<section class="tarjeta"><h1>🔑 ${forzado ? "Elige tu contraseña" : "Cambiar mi contraseña"}</h1>
    ${forzado ? `<p class="suave">Entraste con una clave temporal (formato <b>XXXX-XXXX-XXXX</b>). Pégala arriba, elige tu contraseña nueva abajo (mínimo 10 caracteres) y toca 👁️ si deseas verificar lo que escribiste.</p>` : ""}
    <form id="f">
      ${campo("actual", forzado ? "🔒 Clave temporal (del correo)" : "🔒 Contraseña actual", "", "password", extraActual)}
      ${campo("nueva", "🆕 Contraseña nueva (mínimo 10 caracteres)", "", "password", 'required minlength="10" autocomplete="new-password"')}
      ${ERROR}<button class="boton" type="submit">GUARDAR MI CONTRASEÑA ➔</button>
    </form>${forzado ? `<button class="boton contorno" id="salir" type="button">Cerrar sesión</button>` : `<button class="boton contorno" id="volver" type="button">← Volver</button>`}</section>`;
  if (forzado) $("#salir").addEventListener("click", async () => { await api("logout", "POST"); alTerminar(); });
  else $("#volver").addEventListener("click", alTerminar);
  enviar($("#f"), async (d) => {
    const payload = forzado ? { actual: String(d.actual ?? "").trim(), nueva: String(d.nueva ?? "") } : d;
    await api("cuenta/clave", "POST", payload);
    aviso("Contraseña cambiada ✅");
    alTerminar();
  });
}

// Código de recuperación para cuentas anteriores a esta versión (o para reemplazar el que se perdió)
export function formularioCodigo() {
  return `<section class="tarjeta"><h2>🔐 Código de recuperación</h2>
    <p class="suave">Genera un código nuevo de emergencia (invalida el anterior).</p>
    <form id="cod">${campo("clave", "🔒 Tu contraseña actual", "", "password", 'required autocomplete="current-password"')}
      ${ERROR}<button class="boton chico contorno" type="submit">Generar código nuevo</button></form></section>`;
}
export function enlazarCodigo(alVolver) {
  enviar($("#cod"), async (d) => { const r = await api("cuenta/codigo-recuperacion", "POST", d); pantallaCodigo(r.codigo, { boton: "LISTO ➔", alContinuar: alVolver }); });
}

// Lista y gestión de usuarios (solo el administrador)
export async function vistaUsuarios(estado) {
  const { usuarios, roles } = await api("usuarios");
  if (!location.hash.startsWith("#/usuarios")) return; // la persona ya se fue a otra pantalla mientras cargaba: no se la pisa
  const opciones = (sel) => roles.map((r) => `<option value="${r.clave}" ${r.clave === sel ? "selected" : ""}>${esc(r.nombre)} · ${esc(AYUDA_ROL[r.clave] ?? "")}</option>`).join("");
  raiz.innerHTML = `
    <header class="encabezado"><button class="icono" id="atras" data-ayuda="Volver a ajustes" aria-label="Volver">←</button><h1>👥 Usuarios</h1></header>
    <div id="secreto-zona"></div>
    <div class="lista">${usuarios.map((u) => `<section class="tarjeta usuario${u.activo ? "" : " inactivo"}" data-id="${u.id}">
      <div class="fila-usuario"><span class="dato"><strong>${esc(u.nombre)}</strong><small class="suave">${esc(u.email)}</small></span>
        <span class="etiqueta">${u.activo ? esc(ETIQUETA_ROL[u.rol] ?? u.rol) : "DESACTIVADO"}</span></div>
      ${u.debe_cambiar_clave ? `<small class="suave">⏳ Aún no ha cambiado su clave temporal.</small>` : ""}
      ${u.id === estado.usuario.id ? `<small class="suave">Esta es tu cuenta (puedes cambiar tu contraseña en Ajustes).</small>` : `
      <div class="acciones-usuario"><select data-rol aria-label="Rol de ${esc(u.nombre)}">${opciones(u.rol)}</select>
        <button class="boton chico contorno" data-guardar-rol>Cambiar rol</button>
        <button class="boton chico contorno-azul" data-abrir-clave>🔑 Cambiar clave</button>
        <button class="boton chico contorno" data-reset>⚡ Clave temporal</button>
        <button class="boton chico ${u.activo ? "rojo" : "verde"}" data-activo="${u.activo ? 0 : 1}">${u.activo ? "Desactivar" : "Reactivar"}</button></div>
      <form class="tarjeta" data-form-clave hidden style="margin-top:8px">
        <label>🔒 Nueva contraseña para ${esc(u.nombre)} (mínimo 10 caracteres)</label>
        <div class="campo-clave">
          <input type="password" name="clave_nueva" minlength="10" required placeholder="Escribe la nueva contraseña del empleado" autocomplete="new-password">
          <button type="button" class="btn-ver-clave" data-ver-clave="" aria-label="Mostrar contraseña" aria-pressed="false" title="Mostrar u ocultar contraseña">👁️</button>
        </div>
        <div class="dos-botones">
          <button type="submit" class="boton chico verde">Guardar nueva clave</button>
          <button type="button" class="boton chico contorno" data-cerrar-clave>Cancelar</button>
        </div>
      </form>`}
    </section>`).join("")}</div>
    <section class="tarjeta"><h2>➕ Nuevo usuario / empleado</h2>
      <p class="suave">Exclusivo del Administrador: crea cuentas para tus cajeros, supervisores, bodega o contador.</p>
      <form id="nuevo">${campo("nombre", "👤 Nombre", "", "text", "required")}${campo("email", "✉️ Correo (será su usuario)", "", "email", 'required autocomplete="off"')}
        <label for="rol">Rol</label><select id="rol" name="rol">${opciones("CAJERO")}</select>
        <p class="pista">Se le da una clave temporal que verás una sola vez; al entrar deberá elegir la suya.</p>
        <label class="opcion" for="acepto_terminos_usu" style="align-items:flex-start;margin:10px 0 12px">
          <input type="checkbox" id="acepto_terminos_usu" name="acepto_terminos" value="true" required style="margin-top:3px">
          <span>Confirmo que este usuario conoce y acepta los <a href="/terminos.html" target="_blank" rel="noopener noreferrer">Términos y Condiciones de Uso</a> y la <a href="/privacidad.html" target="_blank" rel="noopener noreferrer">Política de Privacidad</a>.</span>
        </label>
        ${ERROR}<button class="boton" type="submit">CREAR USUARIO</button></form></section>`;
  $("#atras").addEventListener("click", () => (location.hash = "#/ajustes"));
  const mostrar = (clave, quien, emailUsu = "") => {
    const base = location.origin && !location.origin.includes("localhost") ? location.origin : "https://facturayave.com";
    const msgBienvenida = `Hola ${quien}, se creó tu usuario en *FacturaYa Venezuela*.\n\n🔗 Acceso: ${base}\n${emailUsu ? `✉️ Usuario: ${emailUsu}\n` : ""}🔑 Clave temporal: ${clave}\n\nAl entrar el sistema te pedirá elegir tu contraseña personal.\n\n📄 Términos de Uso: ${base}/terminos.html\n🔒 Política de Privacidad: ${base}/privacidad.html\n📘 Manual PDF: ${base}/Manual-FacturaYa-VE.pdf\n🧾 Guía PDF: ${base}/Guia-Formalizacion-FacturaYa-VE.pdf`;
    $("#secreto-zona").innerHTML = `<section class="tarjeta secreto"><p class="suave">Clave temporal de <b>${esc(quien)}</b> (se ve una sola vez; pásasela y deberá cambiarla al entrar):</p><p class="codigo" id="secreto" aria-label="Valor secreto">${esc(clave)}</p>
      <div class="dos-botones">
        <button type="button" class="boton chico contorno" id="copiar">📋 Copiar clave</button>
        <button type="button" class="boton chico verde" id="copiar-bienvenida-usu">📤 Copiar bienvenida + enlaces</button>
      </div>
      ${enlacesLegalesYManualesHtml()}
    </section>`;
    enlazarCopiar(clave);
    $("#copiar-bienvenida-usu")?.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(msgBienvenida); aviso("Bienvenida con enlaces copiada 📋"); }
      catch { aviso("Copia manualmente la clave y los enlaces."); }
    });
    scrollTo(0, 0);
  };
  const refrescar = (clave, quien, emailUsu = "") => vistaUsuarios(estado).then(() => clave && mostrar(clave, quien, emailUsu));
  enviar($("#nuevo"), async (d) => {
    const r = await api("usuarios", "POST", { ...d, acepto_terminos: Boolean($("#acepto_terminos_usu")?.checked) });
    aviso("Usuario creado ✅");
    await refrescar(r.clave_temporal, d.nombre, d.email);
  });
  raiz.querySelectorAll(".usuario[data-id]").forEach((el) => {
    const id = el.dataset.id, nombre = el.querySelector("strong").textContent;
    const hacer = (fn) => async () => { try { await fn(); } catch (e) { aviso(e.message); } };
    const fClave = el.querySelector("[data-form-clave]");
    el.querySelector("[data-guardar-rol]")?.addEventListener("click", hacer(async () => { await api(`usuarios/${id}`, "PUT", { rol: el.querySelector("[data-rol]").value }); aviso("Rol cambiado ✅ (si estaba conectado, deberá entrar de nuevo)"); await refrescar(); }));
    el.querySelector("[data-abrir-clave]")?.addEventListener("click", () => { if (fClave) fClave.hidden = !fClave.hidden; });
    el.querySelector("[data-cerrar-clave]")?.addEventListener("click", () => { if (fClave) fClave.hidden = true; });
    fClave?.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const claveNueva = String(new FormData(fClave).get("clave_nueva") || "");
      try {
        await api(`usuarios/${id}/reset-clave`, "POST", { clave_nueva: claveNueva, forzar_cambio: false });
        aviso(`Contraseña de ${nombre} actualizada ✅`);
        await refrescar();
      } catch (e) {
        aviso(e.message);
      }
    });
    el.querySelector("[data-reset]")?.addEventListener("click", hacer(async () => { if (!confirm(`¿Generar una clave temporal para ${nombre}? Se cerrará su sesión actual.`)) return; const r = await api(`usuarios/${id}/reset-clave`, "POST", {}); await refrescar(r.clave_temporal, nombre); }));
    el.querySelector("[data-activo]")?.addEventListener("click", hacer(async () => { const a = Number(el.querySelector("[data-activo]").dataset.activo); if (!a && !confirm(`¿Desactivar a ${nombre}? Dejará de poder entrar (no se borra nada).`)) return; await api(`usuarios/${id}`, "PUT", { activo: !!a }); aviso(a ? "Reactivado ✅" : "Desactivado ✅"); await refrescar(); }));
  });
}
