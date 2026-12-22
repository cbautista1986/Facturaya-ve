// Panel Multi-Tenant Exclusivo del Súper Administrador (SUPER_ADMIN):
// Alta/baja de clientes, suscripciones, Cloudflare D1/builds, Salud BD, respaldo R2, mantenimiento nocturno y correos.
import { $, raiz, esc, bs, usd, fechaLocal, api, aviso, campo, enviar, navegacion, activar, fijarInquilinoTab, puede, ERROR } from "./comun.js?v=20261220v617";
import { vistaPanelCorreosPlataforma } from "./correos.js?v=20261220v617";

export async function vistaInquilinos(subvista = "", ctx = {}) {
  const {
    estado,
    URL_PORTAL_OFICIAL,
    infoRegimen,
    opcionesRegimenHtml,
    copiarTextoSeguro,
    optimizarLogo,
    vistaInicio,
    ruta,
  } = ctx;

  if (!puede("super")) return vistaInicio();
  const data = await api("inquilinos");
  const lista = data.inquilinos || [];
  const directorio = data.directorio || [];
  const ranurasD1 = data.ranuras_d1 || [];
  const proximaRanura = data.proxima_ranura || "DB_1";
  const activo = data.inquilino_actual || data.inquilino_activo || "principal";
  const inqActualObj =
    activo === "DB_DEMO"
      ? { codigo: "DB_DEMO", nombre_negocio: estado.demo?.nombre_negocio || estado.negocio?.nombre_razon_social || "Entorno Demo" }
      : (lista.find((x) => x.codigo === activo) || lista[0] || {});
  const limiteD1 = Number(data.limite_d1 || 10);
  const usadasD1 = Number(data.usadas_d1 || lista.length || 1);
  const libresD1 = Math.max(0, Number(data.libres_d1 ?? (limiteD1 - usadasD1)));
  const txtLimiteD1 = limiteD1.toLocaleString("es-VE");
  const txtLibresD1 = libresD1.toLocaleString("es-VE");
  const esPlan5Usd = data.plan_d1 === "PRO_5USD" || limiteD1 > 10;
  const activasN = lista.filter((x) => x.activo !== 0 && x.activo !== false && x.estado !== "SUSPENDIDO").length;
  const periodoActual = data.periodo_actual || new Date().toISOString().slice(0, 7);
  const tasaPrincipal = Number(data.tasa_bcv_principal || 0);
  const medioPrincipal = data.medio_principal || "APP_SENIAT";

  // 1) Menú Principal de Mis Inquilinos con Botones Cuadrados + Selector Rápido Buscable (100+ BD)
  if (!subvista) {
    const diagPlan = data.diagnostico_plan || null;
    const alertaPlan = Boolean(diagPlan && (diagPlan.alerta_limite_d1 || diagPlan.alerta_espacio));
    const badgeDiag = diagPlan
      ? diagPlan.alerta_espacio || diagPlan.d1_dedicadas_usadas >= diagPlan.limite_d1
        ? `<span class="insignia ambar">⚠️ Atención recomendada</span>`
        : diagPlan.alerta_limite_d1
          ? `<span class="insignia ambar">📊 Cupo D1 ≥ 80%</span>`
          : `<span class="insignia verde">✅ Saludable</span>`
      : "";
    raiz.innerHTML = `
      <header class="encabezado"><button class="icono" id="atras" aria-label="Volver">←</button><h1>🏢 Mis Inquilinos</h1></header>
      <section class="tarjeta">
        <div class="reng-cab"><span class="etiqueta">👑 CENTRO MULTI-TENANT · SÚPER ADMIN</span><span class="insignia verde" id="inq-cuota-badge">${usadasD1}/${txtLimiteD1} D1 ocupadas · ${txtLibresD1} libres</span></div>
        <p class="suave" style="margin-bottom:8px">Empresa activa en pantalla: <b>${esc(inqActualObj.nombre_negocio || estado.negocio?.nombre_razon_social || "Principal")} (${esc(activo)})</b> · Próxima ranura libre: <b>${esc(proximaRanura)}</b> (${esPlan5Usd ? "Plan $5/mes · hasta 50.000 BD" : "Plan Beta Gratis · 10 BD · Escalable a 50.000 BD"}).</p>
        ${lista.length > 1 ? `<details id="sw-rapido-det">
          <summary style="cursor:pointer;font-weight:600;color:#1A73E8">🔄 Cambiar empresa activa para «⚙️ Ajustes (${esc(activo)})» (${lista.length} disponibles)</summary>
          <div style="margin-top:8px">
            <input type="search" id="sw-buscar" placeholder="🔍 Buscar por nombre, RIF o ranura DB_X…" autocomplete="off" style="margin-bottom:6px">
            <div class="mini-lista-sw" id="sw-lista"></div>
          </div>
        </details>` : ""}
      </section>
      ${data.tasa_bcv_pendiente ? (() => {
        const tp = data.tasa_bcv_pendiente;
        return `<section class="tarjeta" id="card-tasa-bcv-pendiente" style="border-left:4px solid #d93025">
          <div class="reng-cab">
            <span class="etiqueta">⚠️ TASA BCV PENDIENTE DE APROBACIÓN</span>
            <span class="insignia rojo">${tp.variacion_pct > 0 ? `+${Number(tp.variacion_pct).toFixed(2)}%` : `${Number(tp.variacion_pct).toFixed(2)}%`}</span>
          </div>
          <p class="suave" style="margin:6px 0 10px">
            Se retuvo una variación sin doble confirmación: de <b>Bs. ${esc(tp.tasa_anterior)}</b> a <b>Bs. ${esc(tp.tasa_bcv)}</b>.<br>
            Fuente: <b>${esc(tp.fuente)}</b> · Fecha valor: <b>${esc(tp.fecha_valor || "—")}</b>
          </p>
          <div class="dos-botones">
            <button type="button" class="boton chico verde" id="btn-bcv-aprobar">✅ Aprobar tasa</button>
            <button type="button" class="boton chico contorno-azul" id="btn-bcv-rechazar">✕ Rechazar</button>
          </div>
        </section>`;
      })() : ""}
      ${diagPlan ? (() => {
        const esPaidAct = !diagPlan.modo_plan_free || diagPlan.plan_d1 === "PRO_5USD";
        const destinoOpuesto = esPaidAct ? "FREE" : "PAID";
        const etqOrigen = diagPlan.origen_plan === "SWITCH_GRAFICO" ? "Switch gráfico" : "Configuración base";
        return `<section class="tarjeta" id="card-diagnostico-plan" style="${alertaPlan ? "border-left:4px solid #f59e0b" : esPaidAct ? "border-left:4px solid #1E8E3E" : ""}">
        <div class="reng-cab">
          <span class="etiqueta">📊 PLAN CLOUDFLARE Y SWITCH DE PRODUCCIÓN</span>
          <span class="insignia ${esPaidAct ? "verde" : "azul"}" id="diag-plan-badge">${esPaidAct ? "🚀 Workers Paid ($5/mes)" : "🆓 Plan Gratis (Free)"}</span>
        </div>
        <div class="correo-kpi-grid" style="margin:8px 0">
          <div class="correo-kpi${esPaidAct ? " ok" : ""}">
            <small class="suave">Bases D1</small>
            <div class="correo-kpi-val" id="diag-kpi-d1">${diagPlan.d1_dedicadas_usadas}/${Number(diagPlan.limite_d1 || 10).toLocaleString("es-VE")}</div>
          </div>
          <div class="correo-kpi${esPaidAct ? " ok" : ""}">
            <small class="suave">PBKDF2</small>
            <div class="correo-kpi-val" id="diag-kpi-pbkdf2">${Number(diagPlan.pbkdf2_iteraciones || (diagPlan.modo_plan_free ? 50000 : 100000)).toLocaleString("es-VE")}</div>
          </div>
          <div class="correo-kpi">
            <small class="suave">Nocturno 2 AM</small>
            <div class="correo-kpi-val" id="diag-kpi-lote">${Number(diagPlan.empresas_por_turno || (diagPlan.modo_plan_free ? 1 : 25))} emp./turno</div>
          </div>
          <div class="correo-kpi">
            <small class="suave">Informes</small>
            <div class="correo-kpi-val" id="diag-kpi-informes">${diagPlan.modo_plan_free ? "Tope 62 días" : "Sin topes"}</div>
          </div>
        </div>
        <p class="suave" style="margin-bottom:8px">
          Plan: <b>${diagPlan.plan_d1 === "PRO_5USD" ? "Workers Paid ($5/mes)" : "Plan Gratis"}</b> (${esc(etqOrigen)}) ·
          Bases D1 dedicadas: <b>${diagPlan.d1_dedicadas_usadas}/${Number(diagPlan.limite_d1 || 10).toLocaleString("es-VE")}</b> (${Number(diagPlan.d1_dedicadas_libres || 0).toLocaleString("es-VE")} libres) ·
          Empresas: <b>${diagPlan.empresas_binding} dedicada(s)</b> · <b>${diagPlan.empresas_prefijo} en modo PREFIJO</b><br>
          Tamaño BD principal: <b>${Number(diagPlan.db_principal_mb || 0).toFixed(2)} MB</b> de ${diagPlan.limite_db_mb} MB (<b>${Number(diagPlan.porcentaje_db_principal || 0).toFixed(1)}%</b>)<br>
          Iteraciones PBKDF2 vigentes: <b id="diag-pbkdf2-iter">${Number(diagPlan.pbkdf2_iteraciones || (diagPlan.modo_plan_free ? 50000 : 100000)).toLocaleString("es-VE")}</b> (${esc(diagPlan.pbkdf2_plan || (diagPlan.modo_plan_free ? "Plan Free" : "Plan Paid"))})
        </p>
        ${diagPlan.alerta_plan_cf?.mensaje ? `<div class="aviso-anulado" id="diag-alerta-desajuste-cf" style="margin:6px 0;border-left:4px solid #d93025">🚨 <b>Alerta automática (${esc(diagPlan.alerta_plan_cf.fecha || "hoy")}):</b> ${esc(diagPlan.alerta_plan_cf.mensaje)}</div>` : ""}
        ${(diagPlan.alertas || []).length ? `<div class="aviso-anulado" style="margin:6px 0">${diagPlan.alertas.map((a) => `<div>⚠️ ${esc(a)}</div>`).join("")}</div>` : ""}
        <div class="correo-caja" id="cf-plan-switch-panel" style="margin-top:10px">
          <div class="reng-cab" style="margin-bottom:6px">
            <strong>⚡ Switch Visual: Plan Gratis ↔ Workers Paid ($5/mes)</strong>
            ${badgeDiag}
          </div>
          <label class="conmutador" for="sw-plan-toggle" style="margin-top:4px">
            <span class="conmutador-txt">
              <span>${esPaidAct ? "🚀 Modo Workers Paid ($5/mes) ACTIVO" : "🚀 Activar Modo Workers Paid ($5/mes)"}</span>
              <small>${esPaidAct ? "50.000 D1 · 100.000 PBKDF2 · 25 empresas/turno · Informes completos" : "Mueve el switch cuando ya hayas pagado en Cloudflare (sin editar código)"}</small>
            </span>
            <span class="switch">
              <input type="checkbox" role="switch" id="sw-plan-toggle" ${esPaidAct ? "checked" : ""} aria-label="Activar modo Workers Paid de 5 dólares">
              <span class="switch-pista" aria-hidden="true"></span>
            </span>
          </label>
          ${esPaidAct ? `<div class="aviso-control" id="cf-plan-paid-aviso-gasto" style="margin-top:10px">💡 <b>Recordatorio de facturación Cloudflare:</b> Fija un <b>límite de gasto</b> en Workers y configura una <b>alerta de facturación</b> (<code>dash.cloudflare.com → Billing</code>) para controlar cualquier consumo adicional sobre los $5/mes.</div>` : ""}
          <div style="margin-top:10px">
            <button type="button" class="boton chico contorno-azul" id="btn-verificar-plan-cf">🔍 1. Verificar Cloudflare y salud del plan</button>
          </div>
          <div id="cf-plan-verif-box" style="margin-top:10px" hidden></div>
          <form id="form-switch-plan-cf" data-destino="${destinoOpuesto}" style="margin-top:10px;padding-top:10px;border-top:1px solid var(--borde)" hidden>
            <p class="suave" id="sw-plan-aviso" style="margin-bottom:8px">
              ${destinoOpuesto === "PAID"
                ? "<b>Paso 2:</b> Confirma que ya activaste <b>Workers Paid ($5/mes)</b> en Cloudflare (o estás validando el modo Paid). El sistema aplicará el cambio con auto-verificación y reversión automática si algo falla."
                : "<b>Paso 2:</b> Regresarás la plataforma a <b>Plan Gratis</b> (10 D1, 50.000 PBKDF2, informes acotados a 62 días). Las contraseñas ya en 100.000 PBKDF2 jamás se degradan."}
            </p>
            <div id="cf-plan-forzar-box" class="aviso-anulado" style="margin-bottom:8px" hidden>
              <div>⛔ <b>Cloudflare todavía muestra Workers Free.</b> Paga el plan Workers Paid ($5/mes) y espera 1–2 minutos antes de activar Paid.</div>
              <div style="margin-top:8px">
                <label for="sw_plan_forzar_texto">Segunda confirmación escrita (solo si ya pagaste y deseas forzar el cambio):</label>
                <input id="sw_plan_forzar_texto" name="sw_plan_forzar_texto" type="text" placeholder="Escribe FORZAR-PAID para activar sin confirmación de Billing" autocomplete="off">
              </div>
            </div>
            ${destinoOpuesto === "FREE" && diagPlan.puede_volver_free === false
              ? `<div class="aviso-anulado" style="margin-bottom:8px">⛔ No puedes regresar a Plan Gratis porque ya ocupas <b>${diagPlan.d1_dedicadas_usadas}</b> bases D1 (límite gratuito: 10).</div>`
              : `<label class="opcion"><input type="checkbox" id="sw-plan-confirmo" required> ${destinoOpuesto === "PAID" ? "Confirmo que ya activé Workers Paid ($5/mes) en Cloudflare y quiero cambiar el sistema a modo Paid." : "Confirmo que deseo cambiar el sistema a modo Plan Gratis."}</label>
                 ${campo("sw_plan_clave", "🔒 Tu contraseña de Súper Admin", "", "password", 'required autocomplete="current-password"')}
                 ${ERROR}
                 <div class="dos-botones" style="margin-top:10px">
                   <button type="submit" class="boton ${destinoOpuesto === "PAID" ? "verde" : "contorno-azul"}" id="btn-switch-plan-cf" disabled>${destinoOpuesto === "PAID" ? "🚀 Confirmar y Activar Plan Paid ($5/mes)" : "↩️ Confirmar y Volver a Plan Gratis"}</button>
                   <button type="button" class="boton chico contorno" id="btn-cancelar-switch-cf">Cancelar</button>
                 </div>`}
          </form>
        </div>
        <small class="suave" style="display:block;margin-top:8px">${esc(diagPlan.recomendacion || "")}</small>
      </section>`;
      })() : ""}
      ${(() => {
        const afectadas = data.empresas_afectadas || [];
        return `<section class="tarjeta" id="card-empresas-afectadas" style="${afectadas.length ? "border-left:4px solid #d93025" : ""}">
          <div class="reng-cab">
            <span class="etiqueta">⚠️ INFORME · EMPRESAS AFECTADAS (REAL + IMPRENTA DIGITAL)</span>
            <span class="insignia ${afectadas.length ? "ambar" : "verde"}" id="afectadas-badge">${afectadas.length ? `${afectadas.length} afectada(s)` : "0 afectadas"}</span>
          </div>
          ${afectadas.length
            ? `<p class="suave" style="margin-bottom:8px">Estas empresas operan en <b>Modo Real</b> con <b>Imprenta Digital</b>, pero su ambiente sigue en <b>Pruebas</b> o sin credenciales de Producción. La emisión real permanece bloqueada hasta pasarlas a Producción:</p>
               <div class="tabla-scroll"><table class="tabla" id="tabla-empresas-afectadas">
                 <thead><tr><th>Empresa</th><th>Proveedor</th><th>Ambiente</th><th>Última factura emitida</th><th>Acción</th></tr></thead>
                 <tbody>${afectadas.map((e) => `<tr>
                   <td><b>${esc(e.nombre_negocio)}</b><br><small class="suave">${esc(e.codigo)}${e.rif ? ` · ${esc(e.rif)}` : ""}</small></td>
                   <td>${esc(e.proveedor)}</td>
                   <td><span class="insignia ${e.ambiente === "PRUEBAS" ? "ambar" : "rojo"}">${esc(e.ambiente === "PRUEBAS" ? "PRUEBAS" : "SIN CONFIGURAR")}</span></td>
                   <td>${e.ultima_factura_numero != null ? `N.º ${String(e.ultima_factura_numero).padStart(8, "0")}${e.ultima_factura_fecha ? ` · ${esc(String(e.ultima_factura_fecha).slice(0, 10))}` : ""}` : "<span class=\"suave\">Sin facturas</span>"}</td>
                   <td><button type="button" class="boton chico contorno-azul" data-afectada-cod="${esc(e.codigo)}">⚙️ Ajustes</button></td>
                 </tr>`).join("")}</tbody>
               </table></div>`
            : `<p class="suave">✅ Ninguna empresa activa en Modo Real con Imprenta Digital opera en ambiente de Pruebas ni sin credenciales de Producción.</p>`}
        </section>`;
      })()}
      <div class="rejilla">
        <button class="accion verde" data-destino="#/inquilinos/alta" data-nombre="Dar de Alta Cliente">
          <span>➕</span><b>Dar de Alta Cliente</b><small>Próxima: ${esc(proximaRanura)} · RIF y Contacto</small>
        </button>
        <button class="accion ambar" data-destino="#/inquilinos/demo" data-nombre="Demo para Prospectos">
          <span>🧪</span><b>Demo para Prospectos</b><small>${estado.demo_resumen?.activo ? `🟢 Activa (${esc(infoRegimen(estado.demo_resumen.regimen).corto)} · ${Math.max(1, Math.ceil((estado.demo_resumen.segundos_restantes || 0) / 60))}m)` : "Crear prueba aislada 30m/1h/2h"}</small>
        </button>
        <button class="accion azul" data-destino="#/inquilinos/empresas" data-nombre="Empresas Afiliadas">
          <span>🏢</span><b>Empresas (${lista.length})</b><small>${activasN} activa(s) · Buscar y gestionar</small>
        </button>
        <button class="accion morado" data-destino="#/inquilinos/cloudflare" data-nombre="Cloudflare D1">
          <span>☁️</span><b id="btn-cf-titulo">Cloudflare D1 (${usadasD1}/${txtLimiteD1})</b><small id="btn-cf-sub">${txtLibresD1} libres · incluye BD Demo/Principal</small>
        </button>
        <button class="accion azul" data-destino="#/inquilinos/builds" data-nombre="Despliegues y Builds">
          <span>🚀</span><b id="btn-builds-titulo">Despliegues y Builds</b><small id="btn-builds-sub">${estado.mantenimiento_despliegue?.activo ? "🔒 Mantenimiento ACTIVO · Reabrir" : "Mantenimiento, Logs y Rollback"}</small>
        </button>
        <button class="accion morado" data-destino="#/inquilinos/mantenimiento" data-nombre="Mantenimiento Nocturno">
          <span>🌙</span><b>Mantenimiento Nocturno</b><small>2:00 AM VET · Silencio 6 AM–9 PM</small>
        </button>
        <button class="accion ambar" data-destino="#/inquilinos/salud" data-nombre="Salud BD y Respaldo">
          <span>🩺</span><b>Salud y Respaldos (${lista.length} BD)</b><small>18 candados SENIAT y Backup</small>
        </button>
        <button class="accion azul" data-destino="#/inquilinos/correos" data-nombre="Directorio de Correos">
          <span>📧</span><b>Directorio Correos (${directorio.length})</b><small>${directorio.length} usuario(s) en ${lista.length} empresa(s)</small>
        </button>
        <button class="accion verde" data-destino="#/inquilinos/correos-plataforma" data-nombre="Correos de Plataforma">
          <span>📨</span><b>Correos Plataforma</b><small>Cuotas UTC, rebotes y failover</small>
        </button>
        <button class="accion morado" data-destino="#/ajustes" data-nombre="Ajustes Empresa Activa">
          <span>⚙️</span><b>Ajustes (${esc(activo)})</b><small>Empresa activa: ${esc(inqActualObj.nombre_negocio || "Principal")}</small>
        </button>
      </div>
      ${navegacion("inicio")}`;
    $("#atras").addEventListener("click", () => (location.hash = "#/inicio"));
    activar();

    const pintarSwitcher = (q = "") => {
      const box = $("#sw-lista");
      if (!box) return;
      const t = q.trim().toLowerCase();
      const filt = t
        ? lista.filter((x) => `${x.codigo} ${x.nombre_negocio || ""} ${x.rif || ""} ${x.email_dueno || ""}`.toLowerCase().includes(t))
        : lista;
      const tope = filt.slice(0, 15);
      box.innerHTML =
        tope.map((x) => {
          const esAct = x.codigo === activo;
          return `<div class="mini-sw-item${esAct ? " activo" : ""}">
            <div style="min-width:0;overflow:hidden;text-overflow:ellipsis"><b>${esc(x.codigo)}</b> · ${esc(x.nombre_negocio || "Empresa")} <small class="suave">(${esc(x.rif)})</small></div>
            ${esAct
              ? `<span class="insignia azul">Activa</span>`
              : `<button type="button" class="boton chico" data-sw-cod="${esc(x.codigo)}">Entrar</button>`}
          </div>`;
        }).join("") +
        (filt.length > 15 ? `<small class="suave">Mostrando 15 de ${filt.length}. Escribe para filtrar o ve a Empresas.</small>` : "") ||
        `<small class="suave">Sin coincidencias.</small>`;
      box.querySelectorAll("[data-sw-cod]").forEach((b) =>
        b.addEventListener("click", async () => {
          const codigo = b.dataset.swCod;
          b.disabled = true;
          try {
            await api("inquilinos/cambiar", "POST", { codigo });
            aviso(`Empresa activa: ${codigo} ✅`);
            await ruta();
          } catch (e) {
            aviso(e.message);
            b.disabled = false;
          }
        })
      );
    };
    if ($("#sw-buscar")) {
      pintarSwitcher("");
      $("#sw-buscar").addEventListener("input", (e) => pintarSwitcher(e.target.value));
    }

    // Si la API de Cloudflare está conectada, sincronizar en caliente el conteo físico real de bases D1 en segundo plano
    if (data.cloudflare_configurado) {
      api("inquilinos/cloudflare/estado").then((cf) => {
        if (!cf || !cf.ok || !cf.cuota_d1) return;
        const c = cf.cuota_d1;
        const lim = Number(c.limite_plan || c.limite_gratis || limiteD1).toLocaleString("es-VE");
        const lib = Number(c.libres_plan ?? c.libres_gratis ?? libresD1).toLocaleString("es-VE");
        const badgeEl = document.getElementById("inq-cuota-badge");
        const titEl = document.getElementById("btn-cf-titulo");
        const subEl = document.getElementById("btn-cf-sub");
        if (badgeEl) badgeEl.textContent = `${c.usadas}/${lim} D1 ocupadas · ${lib} libres`;
        if (titEl) titEl.textContent = `Cloudflare D1 (${c.usadas}/${lim})`;
        if (subEl) subEl.textContent = `${lib} de ${lim} libres · Worker y API`;
      }).catch(() => {});
    }

    // Switch Visual Plan Gratis ↔ Workers Paid ($5/mes)
    const ejecutarVerificacionPlan = async (manual = true) => {
      const btnVer = $("#btn-verificar-plan-cf");
      const box = $("#cf-plan-verif-box");
      if (!box) return null;
      if (btnVer) {
        btnVer.disabled = true;
        btnVer.textContent = "⏳ Verificando Cloudflare y salud…";
      }
      box.hidden = false;
      box.innerHTML = `<p class="suave">Verificando API Cloudflare, Worker, suscripción y candados SENIAT…</p>`;
      try {
        const res = await api("inquilinos/plan-cloudflare/verificar", "POST", {});
        const v = res.verificacion || {};
        const iconoCheck = (est) => (est === "ok" ? "✅" : est === "aviso" ? "⚠️" : est === "error" ? "❌" : "ℹ️");
        const claseCheck = (est) => (est === "error" ? "alerta" : est === "aviso" ? "aviso" : "");
        const itemsHtml = (v.checks || []).map((ch) => `
          <div class="correo-item ${claseCheck(ch.estado)}" style="margin-bottom:6px">
            <div style="font-weight:600">${iconoCheck(ch.estado)} ${esc(ch.etiqueta)}</div>
            <small class="suave">${esc(ch.detalle)}</small>
          </div>`).join("");
        const forzarBox = $("#cf-plan-forzar-box");
        const destinoActual = $("#form-switch-plan-cf")?.dataset?.destino === "FREE" ? "FREE" : "PAID";
        let avisoExtra = "";
        if (destinoActual === "PAID" && v.suscripcion_cf === "FREE_DETECTADO") {
          avisoExtra = `<div class="aviso-anulado" id="aviso-cf-free-detectado" style="margin-bottom:8px">⛔ <b>Cloudflare todavía muestra Workers Free.</b> Paga el plan Workers Paid ($5/mes) y espera uno o dos minutos antes de activar Paid.</div>`;
          if (forzarBox) forzarBox.hidden = false;
        } else {
          if (forzarBox) forzarBox.hidden = true;
          if (destinoActual === "PAID" && (v.suscripcion_cf === "SIN_TOKEN_CF" || v.suscripcion_cf === "NO_DISPONIBLE_TOKEN")) {
            avisoExtra = `<div class="aviso-control" id="aviso-cf-billing-manual" style="margin-bottom:8px">⚠️ <b>Verificación manual requerida (${esc(v.suscripcion_cf)}):</b> No se pudo consultar Facturación en Cloudflare automáticamente. Confirma en <code>dash.cloudflare.com</code> que Workers Paid ($5/mes) esté pagado antes de continuar.</div>`;
          }
        }
        box.innerHTML = `
          <div class="correo-banner" style="margin-bottom:8px">
            <div class="correo-banner-tit">Resultado de verificación</div>
            <small>${esc(v.mensaje || "Chequeo completado.")}</small>
          </div>
          ${avisoExtra}
          ${itemsHtml}`;
        const elAlertaPlan = $("#diag-alerta-desajuste-cf");
        const nuevaAlerta = res.diagnostico_plan?.alerta_plan_cf;
        if (elAlertaPlan && !nuevaAlerta?.mensaje) {
          elAlertaPlan.remove();
        } else if (elAlertaPlan && nuevaAlerta?.mensaje) {
          elAlertaPlan.innerHTML = `🚨 <b>Alerta automática (${esc(nuevaAlerta.fecha || "hoy")}):</b> ${esc(nuevaAlerta.mensaje)}`;
        }
        if (manual) aviso(nuevaAlerta?.mensaje ? "Verificación completada: sigue detectando desajuste ⚠️" : "Verificación completada: sin desajuste ✅");
        return res;
      } catch (e) {
        box.innerHTML = `<p class="error">${esc(e.message)}</p>`;
        if (manual) aviso(e.message);
        return null;
      } finally {
        if (btnVer) {
          btnVer.disabled = false;
          btnVer.textContent = "🔍 1. Verificar Cloudflare y salud del plan";
        }
      }
    };

    raiz.querySelectorAll("[data-afectada-cod]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        const codigo = btn.dataset.afectadaCod;
        if (!codigo) return;
        btn.disabled = true;
        try {
          await api("inquilinos/cambiar", "POST", { codigo });
          aviso(`Empresa activa: ${codigo} ✅`);
          location.hash = "#/ajustes";
          await ruta();
        } catch (e) {
          aviso(e.message);
          btn.disabled = false;
        }
      })
    );

    const swToggle = $("#sw-plan-toggle");
    const formSwitch = $("#form-switch-plan-cf");
    const chkSw = $("#sw-plan-confirmo");
    const btnSw = $("#btn-switch-plan-cf");
    const estPaidIni = Boolean(diagPlan && (!diagPlan.modo_plan_free || diagPlan.plan_d1 === "PRO_5USD"));

    $("#btn-verificar-plan-cf")?.addEventListener("click", () => {
      ejecutarVerificacionPlan(true);
    });

    const resolverBcvPendiente = async (aprobar) => {
      const bAp = $("#btn-bcv-aprobar"), bRe = $("#btn-bcv-rechazar");
      if (bAp) bAp.disabled = true;
      if (bRe) bRe.disabled = true;
      try {
        const r = await api("sistema/tasa-bcv/aprobar-pendiente", "POST", { aprobar });
        $("#card-tasa-bcv-pendiente")?.remove();
        aviso(aprobar ? `Tasa BCV aprobada: Bs. ${r.tasa?.tasa_bcv ?? ""} ✅` : "Tasa BCV pendiente rechazada.");
      } catch (e) {
        if (bAp) bAp.disabled = false;
        if (bRe) bRe.disabled = false;
        aviso(e.message || ERROR);
      }
    };
    $("#btn-bcv-aprobar")?.addEventListener("click", () => resolverBcvPendiente(true));
    $("#btn-bcv-rechazar")?.addEventListener("click", () => resolverBcvPendiente(false));

    swToggle?.addEventListener("change", () => {
      const cambioSolicitado = swToggle.checked !== estPaidIni;
      if (formSwitch) formSwitch.hidden = !cambioSolicitado;
      if (cambioSolicitado) {
        ejecutarVerificacionPlan(false);
        chkSw?.focus();
      }
    });

    $("#btn-cancelar-switch-cf")?.addEventListener("click", () => {
      if (swToggle) swToggle.checked = estPaidIni;
      if (formSwitch) formSwitch.hidden = true;
      if (chkSw) chkSw.checked = false;
      if (btnSw) btnSw.disabled = true;
      if ($("#cf-plan-forzar-box")) $("#cf-plan-forzar-box").hidden = true;
      if ($("#sw_plan_forzar_texto")) $("#sw_plan_forzar_texto").value = "";
    });

    chkSw?.addEventListener("change", () => {
      if (btnSw) btnSw.disabled = !chkSw.checked;
    });

    if (formSwitch) {
      enviar(formSwitch, async (v) => {
        const destino = formSwitch.dataset.destino === "FREE" ? "FREE" : "PAID";
        const forzarBox = $("#cf-plan-forzar-box");
        const pedirForzado = Boolean(forzarBox && !forzarBox.hidden && destino === "PAID");
        let forzar = false;
        if (pedirForzado) {
          const frase = String($("#sw_plan_forzar_texto")?.value || v.sw_plan_forzar_texto || "").trim().toUpperCase();
          if (frase !== "FORZAR-PAID") {
            throw new Error("Cloudflare todavía reporta Workers Free. Paga y espera 1–2 minutos, o escribe exactamente FORZAR-PAID en la segunda confirmación.");
          }
          forzar = true;
        }
        try {
          const res = await api("inquilinos/plan-cloudflare/switch", "POST", {
            destino,
            confirmo: Boolean(chkSw?.checked),
            clave: String(v.sw_plan_clave || ""),
            ...(forzar ? { forzar: true } : {}),
          });
          estado.modo_plan_free = Boolean(res.modo_plan_free);
          if (estado.seguridad && res.pbkdf2_iteraciones) {
            estado.seguridad.pbkdf2_iteraciones = Number(res.pbkdf2_iteraciones);
          }
          const avisoBase =
            res.advertencia ||
            (destino === "PAID"
              ? "🚀 Modo Workers Paid ($5/mes) activado y verificado sin tocar código ✅"
              : "🆓 Modo Plan Gratis restaurado y verificado ✅");
          aviso(
            destino === "PAID"
              ? `${avisoBase} Recuerda fijar un límite de gasto de Workers y una alerta de facturación en Cloudflare.`
              : avisoBase
          );
          await vistaInquilinos("", ctx);
        } catch (err) {
          if (err?.codigo === "FREE_DETECTADO" && forzarBox) {
            forzarBox.hidden = false;
            $("#sw_plan_forzar_texto")?.focus();
          }
          throw err;
        }
      });
    }
    return;
  }

  const barraVolverInq = (titulo) => `
    <header class="encabezado"><button class="icono" id="volver-inq" aria-label="Volver a Mis Inquilinos">←</button><h1>${titulo}</h1></header>`;

  if (subvista === "correos-plataforma") {
    await vistaPanelCorreosPlataforma(raiz, barraVolverInq, () => (location.hash = "#/inquilinos"));
    return;
  }

  // 1b) Subvista: DEMO PARA PROSPECTOS (#/inquilinos/demo) — Base D1 aislada DB_DEMO, 6 meses de historial realista, vencimiento automático
  if (subvista === "demo") {
    const respDemo = await api("demo");
    const d = respDemo.demo || {};
    const regAct = infoRegimen(d.regimen || "ORDINARIO");
    const minRest = Math.max(0, Math.ceil((Number(d.segundos_restantes) || 0) / 60));
    raiz.innerHTML = `
      ${barraVolverInq("🧪 Demo para Prospectos")}
      ${!d.db_demo_configurada ? `<section class="aviso-anulado">⚠️ <b>Falta vincular <code>DB_DEMO</code> en Cloudflare:</b> asegúrate de desplegar el último <code>wrangler.toml</code> con el binding <code>DB_DEMO</code> apuntando a <code>facturaya_demo_db</code>.</section>` : ""}
      ${d.activo ? `<section class="tarjeta secreto" id="card-demo-activa">
        <div class="reng-cab">
          <span class="etiqueta">🟢 ENTORNO DEMO ACTIVO (DB_DEMO AISLADA)</span>
          <span class="insignia ${regAct.insignia}">${esc(regAct.etiqueta)}</span>
        </div>
        <p class="suave" style="margin-bottom:6px">
          <b>${esc(d.nombre_negocio)}</b> · Quedan aprox. <b>${minRest} min</b> (vence: <b>${esc(d.expira_hora_caracas)}</b>).<br>
          ✉️ Correos de prueba: ${d.email_prospecto
            ? `<b>${d.correos_enviados}/${d.max_correos}</b> enviados · Redirigidos exclusivamente a <b>${esc(d.email_prospecto)}</b>.`
            : "<b>Desactivados</b> (sin correo del prospecto configurado)."}
        </p>
        <div class="demo-cred-box">
          <div class="demo-cred-fila"><span>👑 Administrador:</span><code>${esc(d.credenciales?.admin || "")}</code></div>
          <div class="demo-cred-fila"><span>🧾 Cajero (sin costos):</span><code>${esc(d.credenciales?.cajero || "")}</code></div>
          <div class="demo-cred-fila"><span>📊 Contador (solo libros):</span><code>${esc(d.credenciales?.contador || "")}</code></div>
          <div class="demo-cred-fila"><span>🔑 Contraseña (3 roles):</span><code>${esc(d.credenciales?.clave || "")}</code></div>
        </div>
        <details style="margin:8px 0">
          <summary style="cursor:pointer;font-weight:600;color:#1A73E8">💬 Ver texto completo de invitación para WhatsApp</summary>
          <pre class="demo-wa-pre" style="margin-top:8px">${esc(d.invitacion_whatsapp || "")}</pre>
        </details>
        <div class="dos-botones" style="margin-top:10px">
          <button type="button" class="boton verde" id="demo-copiar-wa">📋 Copiar invitación WhatsApp</button>
          <button type="button" class="boton" id="demo-entrar-ver">👁️ Entrar a ver la Demo</button>
        </div>
        <div class="dos-botones" style="margin-top:8px">
          <button type="button" class="boton chico contorno-azul" id="demo-extender">⏱️ Extender +1 hora</button>
          <button type="button" class="boton chico rojo" id="demo-cerrar-ahora">🗑️ Cerrar y borrar demo ahora</button>
        </div>
      </section>` : `<section class="tarjeta">
        <div class="reng-cab"><span class="etiqueta">🧪 ESTADO DE DB_DEMO</span><span class="insignia gris">Libre y limpia</span></div>
        <p class="suave">No hay ninguna sesión demo abierta en este momento. Tu base <code>facturaya_demo_db</code> está vacía y lista para generar una prueba aislada en segundos sin tocar jamás tus clientes reales.</p>
      </section>`}

      <section class="tarjeta">
        <h2>${d.activo ? "🔄 Reemplazar y generar una nueva Demo" : "🚀 Generar nuevo Entorno Demo Aislado"}</h2>
        <p class="suave">Crea en <code>DB_DEMO</code> una empresa ficticia con <b>6 meses completos de facturación realista</b> (48 facturas, 18 compras/gastos, clientes, inventario, cobros en Bs./Divisas con datos bancarios Fase 1 y efectivo/vuelto, guías de despacho, contingencia, retenciones IVA/ISLR en SPE, Nota de Crédito, Nota de Débito y Presupuestos) y los 3 roles listos sin cambio de clave. Al vencer o cerrarse, se cierra sesión en todos los dispositivos y se borra por completo.</p>
        <form id="form-crear-demo">
          <label for="demo_regimen">⚖️ Régimen fiscal del prospecto (SENIAT)</label>
          <select id="demo_regimen" name="regimen">
            ${opcionesRegimenHtml(d.regimen || "ORDINARIO")}
          </select>
          <p class="pista" id="demo-regimen-pista">${esc(infoRegimen(d.regimen || "ORDINARIO").ayuda)}</p>
          <label for="demo_duracion">⏱️ Duración de la prueba</label>
          <select id="demo_duracion" name="duracion_min">
            <option value="30">30 minutos (Demo rápida en llamada)</option>
            <option value="60">1 hora (Evaluación estándar)</option>
            <option value="120" selected>2 horas (Evaluación completa con contador)</option>
          </select>
          ${campo("nombre_negocio", "🏢 Nombre del negocio ejemplo (opcional)", "", "text", 'maxlength="120" placeholder="Ej: Comercial Demo Los Andes C.A. (si lo dejas vacío se sugiere según régimen)"')}
          ${campo("email_prospecto", "✉️ Correo del prospecto (opcional · habilita prueba real de PDF)", "", "email", 'maxlength="120" placeholder="prospecto@correo.com — máx. 5 correos, todos redirigidos SOLO aquí"')}
          <p class="pista">🛡️ <b>Seguridad blindada:</b> la demo jamás toca tus empresas reales ni respaldos R2, bloquea Imprenta Digital, 2FA y configuración de APIs, y todos los PDF salen marcados como <b>«DOCUMENTO DEMOSTRATIVO — SIN VALIDEZ FISCAL»</b>.</p>
          ${ERROR}<button type="submit" class="boton verde" ${!d.db_demo_configurada ? "disabled" : ""}>🧪 ${d.activo ? "REEMPLAZAR Y GENERAR NUEVA DEMO" : "GENERAR ENTORNO DEMO AISLADO"}</button>
        </form>
      </section>`;

    $("#volver-inq").addEventListener("click", () => (location.hash = "#/inquilinos"));
    $("#demo_regimen")?.addEventListener("change", (e) => {
      const p = $("#demo-regimen-pista");
      if (p) p.textContent = infoRegimen(e.target.value).ayuda;
    });
    $("#demo-copiar-wa")?.addEventListener("click", async () => {
      const ok = await copiarTextoSeguro(d.invitacion_whatsapp || "");
      aviso(ok ? "Invitación copiada para pegar en WhatsApp 📋✅" : "Abre el desplegable para copiar el texto manualmente.");
    });
    $("#demo-entrar-ver")?.addEventListener("click", async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      try {
        await api("inquilinos/cambiar", "POST", { codigo: "DB_DEMO" });
        aviso("Entrando a la Demo aislada 🧪");
        location.hash = "#/inicio";
        await ruta();
      } catch (e) {
        aviso(e.message);
        btn.disabled = false;
      }
    });
    $("#demo-extender")?.addEventListener("click", async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      try {
        await api("demo/extender", "POST", { minutos: 60 });
        aviso("Tiempo de demo extendido +1 hora ⏱️✅");
        await vistaInquilinos("demo", ctx);
      } catch (e) {
        aviso(e.message);
        btn.disabled = false;
      }
    });
    $("#demo-cerrar-ahora")?.addEventListener("click", async (ev) => {
      if (!confirm("¿Cerrar y borrar ahora mismo toda la base de datos Demo (DB_DEMO)?\n\nTus empresas reales no se tocan en absoluto.")) return;
      const btn = ev.currentTarget;
      btn.disabled = true;
      try {
        await api("demo/cerrar", "POST", {});
        aviso("Entorno Demo cerrado y DB_DEMO limpiada ✅");
        await vistaInquilinos("demo", ctx);
      } catch (e) {
        aviso(e.message);
        btn.disabled = false;
      }
    });
    enviar($("#form-crear-demo"), async (v) => {
      const r = await api("demo/crear", "POST", {
        regimen: v.regimen,
        duracion_min: Number(v.duracion_min || 120),
        nombre_negocio: v.nombre_negocio || "",
        email_prospecto: v.email_prospecto || "",
      });
      aviso(`Entorno Demo ${r.estado?.regimen || ""} generado con 6 meses de datos ✅`);
      await vistaInquilinos("demo", ctx);
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    return;
  }

  // 2) Subvista: DAR DE ALTA CLIENTE (#/inquilinos/alta) — Limpio: solo datos legales SENIAT, contacto usual, correlativos iniciales y APIs opcionales
  if (subvista === "alta") {
    let logoAlta = null;
    const ranurasLibres = ranurasD1.filter((r) => !r.ocupada);
    const ranurasOcupadasN = ranurasD1.filter((r) => r.ocupada).length;
    const opcionesRanura = (ranurasLibres.length ? ranurasLibres : [{ codigo: proximaRanura, nombre_bd_sugerido: `facturaya_${proximaRanura.toLowerCase()}`, ocupada: false }])
      .slice(0, 12)
      .map((r) => `<option value="${esc(r.codigo)}" ${r.codigo === proximaRanura ? "selected" : ""}>${esc(r.codigo)} (${esc(r.nombre_bd_sugerido)}) — 🟢 Disponible</option>`)
      .join("");
    raiz.innerHTML = `
      ${barraVolverInq("➕ Dar de Alta Cliente")}
      <div id="credenciales-nuevo"></div>
      <section class="tarjeta">
        <h2>📋 Alta de Cliente (SENIAT + Contacto + Correlativos Iniciales)</h2>
        <p class="suave">Al crear la empresa se provisiona automáticamente su base de datos <b>Cloudflare D1</b> dedicada. Solo se piden los datos estrictamente exigidos por el SENIAT y de contacto del administrador. El <b>Logo</b> y las <b>APIs</b> son opcionales.</p>
        <form id="form-nuevo-inq">
          <span class="etiqueta">1️⃣ RANURA DE BASE DE DATOS CLOUDFLARE D1 (AUTO-ESCALABLE)</span>
          <label for="ranura_db">🗄️ Ranura D1 dedicada (${esPlan5Usd ? "Plan $5/mes activo: hasta 50.000 BD D1" : "Beta 10 BD · Plan $5 escala hasta 50.000 BD"} · ${ranurasOcupadasN} ocupadas)</label>
          <select id="ranura_db" name="ranura_db">
            ${opcionesRanura}
          </select>

          <hr>
          <span class="etiqueta">2️⃣ DATOS FISCALES OBLIGATORIOS PARA EL SENIAT (ART. 13 SNAT/2011/0071 Y ART. 7 SNAT/2024/000102)</span>
          ${campo("nombre_negocio", "🏷️ Nombre o Razón Social (según RIF)", "", "text", 'required placeholder="Ej: COMERCIAL DEMO C.A."')}
          ${campo("rif", "🪪 RIF Fiscal (ej: J-12345678-9 o V-12345678-0)", "", "text", 'required placeholder="J-12345678-9 o V-12345678-0" autocapitalize="characters"')}
          ${campo("direccion", "📍 Domicilio Fiscal completo", "", "text", 'required placeholder="Ej: Av. Principal, Edif. Centro, Local 3, Caracas, Distrito Capital"')}
          <label for="tipo_contribuyente">⚖️ Condición Fiscal / Tipo de Contribuyente (SENIAT)</label>
          <select id="tipo_contribuyente" name="tipo_contribuyente">
            ${opcionesRegimenHtml("ORDINARIO")}
          </select>
          <p class="pista" id="alta-regimen-pista">${esc(infoRegimen("ORDINARIO").ayuda)}</p>

          <hr>
          <span class="etiqueta">3️⃣ DATOS DE CONTACTO Y ACCESO DEL ADMINISTRADOR</span>
          ${campo("nombre_dueno", "👤 Nombre Completo del Administrador / Representante Legal", "", "text", 'required placeholder="Ej: Nombre y Apellido"')}
          ${campo("cedula_dueno", "🪪 Cédula de Identidad", "", "text", 'required placeholder="Ej: V-12345678"')}
          <div class="dos-botones">
            <div>${campo("telefono", "📞 Teléfono / WhatsApp", "", "tel", 'required placeholder="0414-0000000"')}</div>
            <div>${campo("email_dueno", "✉️ Correo Electrónico (será su usuario)", "", "email", 'required placeholder="admin@empresa.com"')}</div>
          </div>

          <hr>
          <span class="etiqueta">4️⃣ NUMERACIÓN CORRELATIVA INICIAL SENIAT (NUEVO O TRANSICIÓN DE FACTURERO MANUAL A DIGITAL)</span>
          <p class="suave">Si el cliente arranca desde cero en facturación digital, déjalos en <b>1</b> (<code>00000001</code>). Si viene de un facturero manual o de otro sistema y debe continuar su secuencia en el Libro de Ventas, indica con qué número inicia:</p>
          <div class="dos-botones">
            <div>${campo("primer_factura", "🧾 Primer N.º de Factura (1 = 00000001)", "1", "number", 'min="1" max="999999999" required inputmode="numeric"')}</div>
            <div>${campo("primer_control", "🔢 Primer N.º de Control (1 = 00-00000001)", "1", "number", 'min="1" max="999999999" required inputmode="numeric"')}</div>
          </div>
          <div class="dos-botones">
            <div>${campo("primer_nota_credito", "↩️ Primer N.º Nota de Crédito (1 = NC-00000001)", "1", "number", 'min="1" max="999999999" required inputmode="numeric"')}</div>
            <div>${campo("primer_nota_debito", "📈 Primer N.º Nota de Débito (1 = ND-00000001)", "1", "number", 'min="1" max="999999999" required inputmode="numeric"')}</div>
          </div>
          <div class="dos-botones">
            <div>${campo("primer_presupuesto", "📋 Primer N.º Presupuesto (1 = P-000001)", "1", "number", 'min="1" max="999999999" required inputmode="numeric"')}</div>
            <div>${campo("primer_recibo", "💵 Primer N.º de Recibo de Pago (1 = 00000001)", "1", "number", 'min="1" max="999999999" required inputmode="numeric"')}</div>
          </div>

          <hr>
          <span class="etiqueta">5️⃣ LOGO DE LA EMPRESA (OPCIONAL · SI NO TIENE, SALE SIN LOGO)</span>
          <div class="logo-caja" style="margin-top:6px">
            <div class="logo-preview" id="alta-logo-vista"><span class="suave">Sin logo</span></div>
            <div style="flex:1;min-width:0">
              <input type="file" id="alta-logo-archivo" accept="image/png,image/jpeg,image/webp">
              <button type="button" class="boton chico contorno" id="alta-logo-quitar" hidden>Quitar logo</button>
            </div>
          </div>

          <hr>
          <span class="etiqueta">6️⃣ MODALIDAD DIGITAL SENIAT Y APIS (OPCIONALES EN EL ALTA)</span>
          <label for="medio_facturacion">🧾 Modalidad de facturación digital (SNAT/2024/000102)</label>
          <select id="medio_facturacion" name="medio_facturacion">
            <option value="APP_SENIAT" selected>📱 Sistema Digital SENIAT Gratuito (No requiere API de Imprenta)</option>
            <option value="IMPRENTA_DIGITAL">🌐 Imprenta Digital Autorizada (Con API del cliente)</option>
          </select>

          <div id="caja-alta-imprenta" hidden style="margin-top:10px;padding:10px;border:1px solid #dadce0;border-radius:10px">
            <strong>🌐 API de Imprenta Digital del Cliente (opcional ahora; editable luego en Ajustes)</strong>
            <label for="imprenta_proveedor_tipo">Empresa de Imprenta Digital</label>
            <select id="imprenta_proveedor_tipo" name="imprenta_proveedor_tipo">
              <option value="CG_IMPRENTA" selected>🏛️ CG La Imprenta Digital, C.A.</option>
              <option value="THE_FACTORY_HKA">🏭 The Factory HKA Venezuela, C.A.</option>
              <option value="GENERICO">🌐 Otro proveedor autorizado (API genérica)</option>
            </select>
            ${campo("imprenta_proveedor", "Nombre del proveedor", "CG La Imprenta Digital, C.A.", "text", 'placeholder="Ej: The Factory HKA Venezuela, C.A."')}
            ${campo("imprenta_url", "URL base única de la API (https://…)", "", "url", 'placeholder="https://produccion.cgimprenta.digital/"')}
            <div class="dos-botones">
              <div>${campo("imprenta_usuario", "Usuario API del cliente", "", "text", 'autocomplete="off" placeholder="Usuario API propio del cliente"')}</div>
              <div>
                <label for="imprenta_ambiente">Ambiente</label>
                <select id="imprenta_ambiente" name="imprenta_ambiente">
                  <option value="PRODUCCION" selected>🟢 Producción</option>
                  <option value="PRUEBAS">🧪 Calidad / Pruebas</option>
                </select>
              </div>
            </div>
            <div class="dos-botones">
              <div>${campo("imprenta_serie", "Serie (CG: A · HKA: opcional)", "A", "text", 'maxlength="10" placeholder="A o vacío en HKA"')}</div>
              <div>${campo("imprenta_sucursal", "Sucursal CG (opc. — máx. 300 car.)", "", "text", 'maxlength="300" placeholder="Opcional (ej: Sucursal Norte)"')}</div>
            </div>
            <div class="dos-botones">
              <div>${campo("imprenta_plan_cupo_total", "Cupo contratado (opc.)", "", "number", 'min="0" max="10000000" step="1" placeholder="Ej: 100 o 500"')}</div>
              <div>${campo("imprenta_plan_nombre", "Plan contratado (opc.)", "", "text", 'maxlength="80" placeholder="Ej: Emprende I (100 núm.)"')}</div>
            </div>
            <label for="imprenta_clave">🔑 Contraseña API / Token de Imprenta Digital (propia del cliente · AES-256-GCM)</label>
            <div style="display:flex;gap:6px;align-items:center;margin-bottom:8px">
              <input id="imprenta_clave" name="imprenta_clave" type="password" value="" style="flex:1;margin:0" maxlength="200" autocomplete="new-password" placeholder="Dejar en blanco si se configurará después">
              <button type="button" class="boton chico contorno" id="alta-ver-imp-clave" style="width:auto;white-space:nowrap;margin:0" aria-label="Mostrar u ocultar clave API">👁️ Ver</button>
            </div>
            <div style="margin-top:8px">
              <button type="button" class="boton chico verde" id="alta-imprenta-probar-btn">🟢 Probar API de Producción (sin crear factura)</button>
              <div id="alta-imprenta-test-res" class="tarjeta" hidden style="margin-top:8px"></div>
            </div>
          </div>

          <p class="pista" style="margin-top:10px">✉️ <b>Correo de Plataforma incluido:</b> este cliente enviará facturas, recibos y cierres mensuales automáticamente con el correo central de FacturaYa Venezuela (con <i>Reply-To</i> al correo del negocio).</p>

          <hr>
          <span class="etiqueta">7️⃣ SUSCRIPCIÓN MENSUAL SAAS (CORTE DÍA 1 · PRORRATEO MES 1 · TASA BCV)</span>
          <p class="suave">Si se da de alta después del día 1, el primer mes se calcula automáticamente con prorrateo exacto. La Imprenta Digital la paga cada cliente directamente a su proveedor.</p>
          <div>${campo("fecha_alta", "📅 Fecha de alta", new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas" }).format(new Date()), "date", "required")}</div>
          <div class="dos-botones">
            <div>${campo("precio_promo_usd", "🏷️ Tarifa promo (USD/mes)", "5", "number", 'min="0" max="999" step="0.01"')}</div>
            <div>${campo("meses_promo", "🗓️ Meses promocionales", "3", "number", 'min="0" max="120" step="1"')}</div>
          </div>
          <div class="dos-botones">
            <div>${campo("precio_regular_usd", "💵 Tarifa regular desde mes 4 (USD/mes)", "10", "number", 'min="1" max="999" step="0.01"')}</div>
            <div style="display:flex;align-items:flex-end">
              <label class="saas-switch" style="margin-bottom:8px">
                <input type="checkbox" id="cobro_auto_dia1" name="cobro_auto_dia1">
                <span>Enviar cobro automático día 1</span>
              </label>
            </div>
          </div>
          <p class="pista">📌 Los correlativos iniciales de Factura y Control se fijan al dar de alta el sistema; luego avanzan de forma automática e inmutable según el SENIAT. Política de mora: atraso mayor a 1 mes → bloqueo de acceso + 1 mes de gracia de cortesía → envío de datos al correo del administrador y eliminación del perfil.</p>
          <label class="opcion" for="acepto_terminos_inq" style="align-items:flex-start;margin:10px 0 12px">
            <input type="checkbox" id="acepto_terminos_inq" name="acepto_terminos" value="true" required style="margin-top:3px">
            <span>Confirmo que el titular fue informado y acepta los <a href="/terminos.html" target="_blank" rel="noopener noreferrer">Términos y Condiciones de Uso</a> y la <a href="/privacidad.html" target="_blank" rel="noopener noreferrer">Política de Privacidad</a> (al crear el perfil se envían enlaces y descargas junto con los manuales).</span>
          </label>
          ${ERROR}<button class="boton verde" type="submit">🚀 CREAR BASE DE DATOS D1 Y DAR DE ALTA CLIENTE</button>
        </form>
      </section>`;

    $("#volver-inq").addEventListener("click", () => (location.hash = "#/inquilinos"));
    $("#tipo_contribuyente")?.addEventListener("change", (e) => {
      const p = $("#alta-regimen-pista");
      if (p) p.textContent = infoRegimen(e.target.value).ayuda;
    });
    $("#medio_facturacion").addEventListener("change", (e) => {
      $("#caja-alta-imprenta").hidden = e.target.value !== "IMPRENTA_DIGITAL";
    });
    const limpiarTestAlta = () => {
      const b = $("#alta-imprenta-test-res");
      if (b) {
        b.hidden = true;
        b.innerHTML = "";
      }
    };
    const actualizarAltaImprenta = (cambioTipo = false) => {
      const t = $("#imprenta_proveedor_tipo")?.value || "CG_IMPRENTA";
      const amb = $("#imprenta_ambiente")?.value || "PRODUCCION";
      const esProd = amb === "PRODUCCION";
      const urlInp = $("#imprenta_url");
      const provInp = $("#imprenta_proveedor");
      const btnProbarAlta = $("#alta-imprenta-probar-btn");
      if (cambioTipo) {
        if ($("#imprenta_clave")) $("#imprenta_clave").value = "";
        if ($("#imprenta_usuario")) $("#imprenta_usuario").value = "";
      }
      if (btnProbarAlta) {
        btnProbarAlta.textContent = esProd
          ? "🟢 Probar API de Producción (sin crear factura)"
          : "🧪 Probar API de Pruebas (sin crear factura)";
        btnProbarAlta.className = `boton chico ${esProd ? "verde" : "contorno-azul"}`;
      }
      const sucInp = $("#imprenta_sucursal");
      const sucLbl = document.querySelector('label[for="imprenta_sucursal"]');
      if (t === "THE_FACTORY_HKA") {
        if (provInp) provInp.value = "The Factory HKA Venezuela, C.A.";
        if (urlInp) {
          urlInp.value = esProd ? "https://emisionv2.thefactoryhka.com.ve/" : "https://demoemisionv2.thefactoryhka.com.ve/";
          urlInp.placeholder = esProd ? "https://emisionv2.thefactoryhka.com.ve/" : "https://demoemisionv2.thefactoryhka.com.ve/";
        }
        if ($("#imprenta_serie").value.trim() === "A") $("#imprenta_serie").value = "";
        if (sucLbl) sucLbl.textContent = "Sucursal HKA (opc. — vacío)";
        if (sucInp) {
          sucInp.maxLength = 10;
          sucInp.placeholder = "(vacío)";
        }
      } else if (t === "CG_IMPRENTA") {
        if (provInp) provInp.value = "CG La Imprenta Digital, C.A.";
        if (urlInp) {
          if (!esProd && (!urlInp.value.trim() || /thefactoryhka|miimprenta/i.test(urlInp.value))) {
            urlInp.value = "https://calidad.cgimprenta.digital/";
          } else if (esProd && /thefactoryhka|calidad\.cgimprenta/i.test(urlInp.value)) {
            urlInp.value = "";
          }
          urlInp.placeholder = esProd ? "https://produccion.cgimprenta.digital/" : "https://calidad.cgimprenta.digital/";
        }
        if (!$("#imprenta_serie").value.trim()) $("#imprenta_serie").value = "A";
        if (sucLbl) sucLbl.textContent = "Sucursal CG (opc. — máx. 300 car.)";
        if (sucInp) {
          sucInp.maxLength = 300;
          sucInp.placeholder = "Opcional (ej: Sucursal Norte)";
        }
      } else {
        if (cambioTipo && provInp && /cg\s*(la\s*)?imprenta|the\s*factory/i.test(provInp.value)) provInp.value = "";
        if (urlInp) {
          if (cambioTipo && /cgimprenta\.digital|thefactoryhka\.com\.ve/i.test(urlInp.value)) urlInp.value = "";
          urlInp.placeholder = "https://api.imprenta.ejemplo/";
        }
        if (sucLbl) sucLbl.textContent = "Sucursal (opc. — vacío)";
        if (sucInp) {
          sucInp.maxLength = 10;
          sucInp.placeholder = "(vacío)";
        }
      }
    };
    $("#imprenta_proveedor_tipo")?.addEventListener("change", () => { limpiarTestAlta(); actualizarAltaImprenta(true); });
    $("#imprenta_ambiente")?.addEventListener("change", () => { limpiarTestAlta(); actualizarAltaImprenta(false); });
    $("#imprenta_url")?.addEventListener("input", limpiarTestAlta);
    $("#imprenta_usuario")?.addEventListener("input", limpiarTestAlta);
    $("#imprenta_clave")?.addEventListener("input", limpiarTestAlta);
    actualizarAltaImprenta(false);
    $("#alta-imprenta-probar-btn")?.addEventListener("click", async () => {
      const btn = $("#alta-imprenta-probar-btn");
      const box = $("#alta-imprenta-test-res");
      const provTipo = $("#imprenta_proveedor_tipo")?.value || "CG_IMPRENTA";
      const amb = $("#imprenta_ambiente")?.value || "PRODUCCION";
      const urlVal = $("#imprenta_url")?.value?.trim() || "";
      const usuVal = $("#imprenta_usuario")?.value?.trim() || "";
      const claveVal = $("#imprenta_clave")?.value || "";
      if (!urlVal) {
        if (box) {
          box.hidden = false;
          box.innerHTML = `<p class="error">⚠️ Ingresa la URL base HTTPS de la Imprenta Digital antes de probar.</p>`;
        }
        aviso("Ingresa la URL base de la API primero.");
        return;
      }
      if ((provTipo === "CG_IMPRENTA" || provTipo === "THE_FACTORY_HKA") && !usuVal) {
        if (box) {
          box.hidden = false;
          box.innerHTML = `<p class="error">⚠️ Ingresa el usuario API del cliente antes de probar la conexión.</p>`;
        }
        aviso("Ingresa el usuario API primero.");
        return;
      }
      if (!claveVal) {
        if (box) {
          box.hidden = false;
          box.innerHTML = `<p class="error">⚠️ Escribe la contraseña o clave API del nuevo cliente para probar la conexión.</p>`;
        }
        aviso("Escribe la contraseña o clave API primero.");
        return;
      }
      const txtOrig = btn.textContent;
      btn.disabled = true;
      btn.textContent = "⏳ Verificando conexión de solo lectura…";
      if (box) {
        box.hidden = false;
        box.innerHTML = `<p class="suave">⏳ Autenticando contra ${esc(urlVal)} sin emitir facturas…</p>`;
      }
      try {
        const r = await api("sistema/imprenta/probar", "POST", {
          proveedor_tipo: provTipo,
          proveedor: $("#imprenta_proveedor")?.value?.trim() || "",
          url: urlVal,
          usuario: usuVal,
          clave: claveVal,
          usar_clave_guardada: false,
          ambiente: amb,
          serie: $("#imprenta_serie")?.value?.trim() || "",
          sucursal: $("#imprenta_sucursal")?.value?.trim() || "",
        });
        const enVivo = r.verificacion_en_vivo !== false;
        if (box) {
          box.hidden = false;
          box.innerHTML = `<div class="reng-cab"><span class="etiqueta">${enVivo ? "✅ CONEXIÓN VERIFICADA" : "ℹ️ PARÁMETROS VÁLIDOS (SIN PRUEBA EN VIVO)"}</span><span class="insignia ${enVivo ? "verde" : "gris"}">0 facturas emitidas · Solo lectura</span></div>
            <p class="suave" style="margin:6px 0 4px"><b>${esc(r.mensaje || "Conexión verificada correctamente.")}</b></p>
            <small class="suave">Proveedor: <b>${esc(r.proveedor_tipo || provTipo)}</b> · Ambiente: <b>${esc(r.ambiente || amb)}</b> · URL: <code>${esc(r.url || urlVal)}</code>${r.endpoint_verificado ? `<br>Endpoint verificado: <code>${esc(r.endpoint_verificado)}</code>` : ""}<br>🛡️ Garantía fiscal: <b>0 facturas emitidas · 0 correlativos consumidos</b>.</small>`;
        }
        aviso(enVivo ? "Conexión API verificada sin crear facturas ✅" : "Parámetros validados (proveedor genérico)");
      } catch (e) {
        if (box) {
          box.hidden = false;
          box.innerHTML = `<p class="error">⚠️ ${esc(e.message)}</p>`;
        }
        aviso(e.message);
      } finally {
        btn.disabled = false;
        btn.textContent = txtOrig;
      }
    });
    $("#alta-ver-imp-clave")?.addEventListener("click", () => {
      const inp = $("#imprenta_clave");
      const btn = $("#alta-ver-imp-clave");
      if (!inp || !btn) return;
      const mostrar = inp.type === "password";
      inp.type = mostrar ? "text" : "password";
      btn.textContent = mostrar ? "🙈 Ocultar" : "👁️ Ver";
    });
    $("#imprenta_usuario")?.addEventListener("paste", (ev) => {
      const txt = ev.clipboardData?.getData("text");
      if (txt && /[\r\n\u200B-\u200D\uFEFF]/.test(txt)) {
        ev.preventDefault();
        $("#imprenta_usuario").value = txt.replace(/[\s\u200B-\u200D\uFEFF]+/g, "");
      }
    });
    $("#imprenta_clave")?.addEventListener("paste", (ev) => {
      const txt = ev.clipboardData?.getData("text");
      if (txt && /[\r\n\u200B-\u200D\uFEFF]/.test(txt)) {
        ev.preventDefault();
        $("#imprenta_clave").value = txt.replace(/[\r\n\u200B-\u200D\uFEFF]+/g, "").trim();
      }
    });
    $("#alta-logo-archivo").addEventListener("change", async (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      try {
        logoAlta = await optimizarLogo(file);
        $("#alta-logo-vista").innerHTML = `<img src="${esc(logoAlta)}" alt="Logo">`;
        $("#alta-logo-quitar").hidden = false;
        aviso("Logo listo para el alta ✅");
      } catch (err) {
        aviso(err.message);
      }
    });
    $("#alta-logo-quitar").addEventListener("click", () => {
      logoAlta = null;
      $("#alta-logo-vista").innerHTML = `<span class="suave">Sin logo</span>`;
      $("#alta-logo-quitar").hidden = true;
      $("#alta-logo-archivo").value = "";
    });

    enviar($("#form-nuevo-inq"), async (d) => {
      d.logo_base64 = logoAlta || "";
      d.modo_inicial = "REAL";
      d.cobro_auto_dia1 = $("#cobro_auto_dia1")?.checked ? 1 : 0;
      d.plan_usd = d.precio_regular_usd || 10;
      d.acepto_terminos = Boolean($("#acepto_terminos_inq")?.checked);
      const r = await api("inquilinos", "POST", d);
      const c = r.credenciales || r;
      const corr = c.correlativos_iniciales || {};
      const facIni = String(corr.primer_factura || d.primer_factura || 1).padStart(8, "0");
      const ctrlIni = `00-${String(corr.primer_control || d.primer_control || 1).padStart(8, "0")}`;
      const nombreEmp = c.nombre_negocio || c.nombre_razon_social || d.nombre_negocio || "";
      const urlBaseDoc = typeof URL_PORTAL_OFICIAL === "string" && URL_PORTAL_OFICIAL ? URL_PORTAL_OFICIAL.replace(/\/+$/, "") : "https://facturayave.com";
      const msgWa = `Hola ${d.nombre_dueno}, tu sistema *FacturaYa Venezuela* para *${nombreEmp}* (${c.rif}) ya está activo en su base dedicada *${c.codigo}*.\n\n🔗 *Acceso:* ${URL_PORTAL_OFICIAL}\n✉️ *Usuario:* ${c.email_dueno}\n🔑 *Contraseña temporal:* ${c.clave_temporal}\n🛡️ *Código maestro de respaldo (1 uso):* ${c.codigo_recuperacion}\n🧾 *Correlativo inicial:* Factura N.º ${facIni} · Control N.º ${ctrlIni}\n\nAl ingresar por primera vez el sistema te solicitará definir tu contraseña personal.\n\n📚 *Documentos legales y manuales:*\n📄 Términos de Uso: ${urlBaseDoc}/terminos.html\n🔒 Política de Privacidad: ${urlBaseDoc}/privacidad.html\n📘 Manual de Usuario (PDF): ${urlBaseDoc}/Manual-FacturaYa-VE.pdf\n🧾 Guía de Formalización (PDF): ${urlBaseDoc}/Guia-Formalizacion-FacturaYa-VE.pdf\n\n_La creación de tu perfil constituye la aceptación de los Términos de Uso y la Política de Privacidad vigentes._`;
      $("#credenciales-nuevo").innerHTML = `<section class="tarjeta secreto">
        <div class="reng-cab"><span class="etiqueta">🎉 CLIENTE DADO DE ALTA EN ${esc(c.codigo)} (${esc(c.d1_nombre || `facturaya_${c.codigo.toLowerCase()}`)})</span><span class="insignia verde">Activa</span></div>
        <p class="suave"><b>${esc(nombreEmp)}</b> · Credenciales iniciales del administrador (<b>${esc(c.email_dueno)}</b>):</p>
        <p class="codigo">${esc(c.clave_temporal)}</p>
        <p class="suave">Código maestro (1 uso): <b>${esc(c.codigo_recuperacion)}</b><br>
        🧾 Correlativo inicial SENIAT: <b>Factura N.º ${esc(facIni)}</b> · <b>Control N.º ${esc(ctrlIni)}</b><br>
        📅 Fecha de alta: <b>${esc(c.fecha_alta || d.fecha_alta || "")}</b><br>
        ✉️ Correo de bienvenida con legales y manuales: <b>${r.correo_enviado ? "Enviado ✅" : "No enviado (usa el botón de WhatsApp o descarga abajo)"}</b></p>
        ${r.binding_nativo_aviso ? `<p class="pista" style="margin-bottom:10px">${esc(r.binding_nativo_aviso)}</p>` : ""}
        <div class="dos-botones">
          <button type="button" class="boton verde" id="copiar-acc">📋 Copiar bienvenida WhatsApp</button>
          <button type="button" class="boton" id="entrar-nuevo">⚙️ Entrar a Ajustes del Cliente</button>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px;margin-top:10px">
          <a class="boton chico contorno" href="/terminos.html" target="_blank" rel="noopener noreferrer">📄 Términos de Uso</a>
          <a class="boton chico contorno" href="/privacidad.html" target="_blank" rel="noopener noreferrer">🔒 Privacidad</a>
          <a class="boton chico contorno-azul" href="/Manual-FacturaYa-VE.pdf" download>📘 Manual PDF</a>
          <a class="boton chico contorno-azul" href="/Guia-Formalizacion-FacturaYa-VE.pdf" download>🧾 Guía PDF</a>
        </div>
      </section>`;
      $("#copiar-acc").addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(msgWa); aviso("Mensaje copiado con enlaces legales y manuales 📋"); } catch { aviso("Copia manualmente los datos en pantalla."); }
      });
      $("#entrar-nuevo").addEventListener("click", async () => {
        await api("inquilinos/cambiar", "POST", { codigo: c.codigo });
        await ruta();
        location.hash = "#/ajustes";
      });
      $("#form-nuevo-inq").reset();
      $("#caja-alta-imprenta").hidden = $("#medio_facturacion")?.value !== "IMPRENTA_DIGITAL";
      limpiarTestAlta();
      actualizarAltaImprenta(false);
      logoAlta = null;
      $("#alta-logo-vista").innerHTML = `<span class="suave">Sin logo</span>`;
      $("#alta-logo-quitar").hidden = true;
      aviso(`Cliente creado en ${c.codigo} ✅`);
      $("#credenciales-nuevo").scrollIntoView({ behavior: "smooth", block: "center" });
    });
    return;
  }

  // 3) Subvista: EMPRESAS AFILIADAS (#/inquilinos/empresas) — Buscador + Filtros + Paginación (100+ BD)
  if (subvista === "empresas") {
    const suspTotal = lista.length - activasN;
    let filtroEst = "TODAS";
    let busquedaEmp = "";
    let paginaEmp = 0;
    const POR_PAG_EMP = 20;

    raiz.innerHTML = `
      ${barraVolverInq("🏢 Empresas Afiliadas")}
      <section class="tarjeta">
        <div class="reng-cab"><span class="etiqueta">👑 GESTIÓN DE INQUILINOS Y COBROS SAAS (${lista.length} EMPRESAS)</span><button type="button" class="boton chico verde" id="ir-alta-btn">➕ Dar de Alta Cliente</button></div>
        <p class="suave">Período actual: <b>${esc(periodoActual)}</b> · Tasa BCV principal: <b>${tasaPrincipal ? `Bs. ${bs(tasaPrincipal)}` : "Sin definir"}</b> · Emisor principal: <b>${medioPrincipal === "IMPRENTA_DIGITAL" ? "Imprenta Digital (API)" : "Sistema Digital SENIAT"}</b>.<br>
        El cobro mensual emite la factura en tu negocio principal y envía el correo con tus datos de Pago Móvil/Binance (<b>Reply-To: pagos@facturayave.com</b>). Las acciones manuales de suspensión/reactivación requieren tu contraseña (política en Términos: mora &gt;1 mes → bloqueo + 1 mes de gracia → envío de datos y borrado del perfil).</p>
        <input type="search" id="emp-buscar" placeholder="🔍 Buscar empresa, RIF, ranura DB_X, administrador o correo…" autocomplete="off">
        <div class="chips tres">
          <button type="button" class="chip activo" data-emp-chip="TODAS">Todas (${lista.length})</button>
          <button type="button" class="chip" data-emp-chip="ACTIVAS">Activas (${activasN})</button>
          <button type="button" class="chip" data-emp-chip="SUSPENDIDAS">Suspendidas (${suspTotal})</button>
        </div>
        <div class="lista" id="lista-inq"></div>
        <div class="paginacion" id="emp-paginacion"></div>
      </section>`;

    $("#volver-inq").addEventListener("click", () => (location.hash = "#/inquilinos"));
    $("#ir-alta-btn").addEventListener("click", () => (location.hash = "#/inquilinos/alta"));

    const pintarEmpresas = () => {
      const q = busquedaEmp.trim().toLowerCase();
      const filtradas = lista.filter((inq) => {
        const susp = inq.activo === 0 || inq.activo === false || inq.estado === "SUSPENDIDO";
        if (filtroEst === "ACTIVAS" && susp) return false;
        if (filtroEst === "SUSPENDIDAS" && !susp) return false;
        if (!q) return true;
        return `${inq.codigo} ${inq.nombre_negocio || ""} ${inq.rif || ""} ${inq.nombre_dueno || ""} ${inq.email_dueno || ""}`.toLowerCase().includes(q);
      });
      const totalPags = Math.max(1, Math.ceil(filtradas.length / POR_PAG_EMP));
      if (paginaEmp >= totalPags) paginaEmp = totalPags - 1;
      const inicio = paginaEmp * POR_PAG_EMP;
      const visibles = filtradas.slice(inicio, inicio + POR_PAG_EMP);

      const cont = $("#lista-inq");
      cont.innerHTML = visibles.map((inq) => {
        const esActual = inq.codigo === activo;
        const esPrincipal = inq.codigo === "principal";
        const susp = inq.activo === 0 || inq.activo === false || inq.estado === "SUSPENDIDO";
        const yaDescargo = !!inq.respaldo_descargado_en;
        const bdTxt = esPrincipal
          ? "facturacion_ve_db (Principal)"
          : inq.d1_uuid
            ? `${inq.d1_nombre || `facturaya_${inq.codigo.toLowerCase()}`} (Cloudflare D1)`
            : `${inq.d1_nombre || `facturaya_${inq.codigo.toLowerCase()}`} (${inq.codigo})`;
        const regInq = infoRegimen(inq.tipo_contribuyente);
        const fechaAlta = String(inq.fecha_alta || inq.creado_en || "").slice(0, 10) || "—";
        const promoUsd = (Number(inq.precio_promo_usd_cent ?? 500) / 100).toFixed(2);
        const regUsd = (Number(inq.precio_regular_usd_cent ?? 1000) / 100).toFixed(2);
        const mesesPromo = Number(inq.meses_promo ?? 3);
        const autoDia1 = Number(inq.cobro_auto_dia1 ?? 0) === 1;
        const cobroMes = inq.cobro_mes_actual || null;
        const proy = inq.proyeccion_mes || null;
        const facNumTxt = cobroMes?.numero_factura ? String(cobroMes.numero_factura).padStart(8, "0") : "";
        const badgeCobro = cobroMes
          ? cobroMes.estado === "PAGADO"
            ? `<span class="insignia verde">✅ Pagado (${esc(periodoActual)})</span>`
            : `<span class="insignia ambar">📨 Facturado #${esc(facNumTxt)} · Pendiente</span>`
          : `<span class="insignia gris">⏳ Sin facturar (${esc(periodoActual)})</span>`;
        const etapaTxt = proy
          ? proy.es_promo
            ? `Promo USD ${promoUsd} (Mes ${proy.indice_mes}/${mesesPromo})${proy.prorrateado ? ` · Prorrateo ${proy.dias_cobrados}/${proy.dias_mes}d` : ""}`
            : `Regular USD ${regUsd} (Mes ${proy.indice_mes})`
          : `Promo USD ${promoUsd} (${mesesPromo}m) → Regular USD ${regUsd}`;

        const esPrefijo = !esPrincipal && String(inq.tipo_db || "").toUpperCase() === "PREFIJO";
        return `<div class="reng${esActual ? " activo" : ""}">
          <div class="reng-cab">
            <strong>${esPrincipal ? "👑 " : "🏢 "}${esc(inq.nombre_negocio || inq.nombre_razon_social || "Empresa")} <small class="suave">(${esc(inq.rif)})</small></strong>
            <div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap">
              ${esPrefijo ? `<span class="insignia ambar">PREFIJO</span>` : ""}
              <span class="insignia ${susp ? "rojo" : esActual ? "azul" : "verde"}">${susp ? (inq.motivo_suspension === "FALTA_PAGO" ? "SUSPENDIDO · FALTA DE PAGO" : "SUSPENDIDO") : esActual ? "ACTIVO (ACTUAL)" : "ACTIVO"}</span>
            </div>
          </div>
          <small class="suave">
            ${esPrincipal ? "<b>Tu negocio principal</b> · " : ""}Ranura: <b>${esc(inq.codigo)}</b> · Régimen: <b>${esc(regInq.etiqueta)}</b> · Base D1: <b>${esc(bdTxt)}</b>${esPrefijo ? " <b>(PREFIJO en DB)</b>" : ""}<br>
            Administrador: <b>${esc(inq.nombre_dueno || "—")}</b> ${inq.cedula_dueno ? `(${esc(inq.cedula_dueno)})` : ""} · Correo: <b>${esc(inq.email_dueno || "—")}</b><br>
            Domicilio: ${esc(inq.direccion || "—")}${inq.zona_postal ? ` · Z.P. ${esc(inq.zona_postal)}` : ""}
          </small>

          ${!esPrincipal ? `<div class="saas-caja">
            <div class="saas-cab">
              <span class="etiqueta" style="margin:0">💳 SUSCRIPCIÓN SAAS</span>
              ${badgeCobro}
            </div>
            <div class="saas-meta">
              📅 Fecha de alta: <b>${esc(fechaAlta)}</b> · Tarifa: <b>${esc(etapaTxt)}</b><br>
              ${cobroMes
                ? `🧾 Factura <b>#${esc(facNumTxt)}</b> · Total: <b>${usd(cobroMes.total_usd_cent)}</b> (<b>Bs. ${bs(cobroMes.total_bs_cent / 100)}</b>) · Correo: <b>${cobroMes.correo_enviado ? "Enviado ✅" : "Pendiente"}</b>${cobroMes.estado === "PAGADO" && cobroMes.referencia_pago ? ` · Ref: <b>${esc(cobroMes.referencia_pago)}</b>` : ""}`
                : proy
                  ? `💵 Estimado ${esc(periodoActual)}: <b>${usd(proy.total_usd_cent)}</b> (<b>Bs. ${bs(proy.total_bs_cent / 100)}</b> a tasa BCV)`
                  : `⚠️ Define o sincroniza la tasa BCV en tu empresa principal para calcular en Bolívares.`}
            </div>
            <label class="saas-switch">
              <input type="checkbox" data-auto-dia1="${esc(inq.codigo)}" ${autoDia1 ? "checked" : ""}>
              <span>Cobro automático día 1 del mes <small class="suave">(nunca suspende)</small></span>
            </label>
            <div class="dos-botones" style="margin-top:6px">
              ${!cobroMes
                ? `<button type="button" class="boton chico azul" data-preview-cobro="${esc(inq.codigo)}">📧 Facturar y cobrar mes</button>`
                : `<button type="button" class="boton chico contorno-azul" data-reenviar-cobro="${esc(inq.codigo)}">📨 Reenviar factura</button>`}
              ${cobroMes && cobroMes.estado !== "PAGADO"
                ? `<button type="button" class="boton chico verde" data-abrir-pago="${esc(inq.codigo)}">💰 Registrar pago recibido</button>`
                : ""}
            </div>
            <div id="saas-prev-${esc(inq.codigo)}" hidden></div>
            ${cobroMes && cobroMes.estado !== "PAGADO" ? `<form class="saas-preview" id="form-pago-saas-${esc(inq.codigo)}" data-pago-saas-form="${esc(inq.codigo)}" data-cobro-id="${cobroMes.id}" hidden>
              <span class="etiqueta">💰 REGISTRAR PAGO RECIBIDO (${esc(periodoActual)} · FAC #${esc(facNumTxt)})</span>
              <p class="saas-meta">Emite el recibo oficial en tu empresa principal y marca este mes como <b>PAGADO</b>.</p>
              <div class="dos-botones">
                <div>
                  <label>Método</label>
                  <select name="metodo">
                    <option value="PAGO_MOVIL">Pago Móvil (Bs)</option>
                    <option value="BINANCE">Binance Pay (USDT)</option>
                    <option value="TRANSFERENCIA">Transferencia</option>
                    <option value="ZELLE">Zelle</option>
                    <option value="PAYPAL">PayPal</option>
                  </select>
                </div>
                <div>
                  <label>Moneda</label>
                  <select name="moneda">
                    <option value="BS">Bolívares (Bs)</option>
                    <option value="USD">Dólares / USDT</option>
                  </select>
                </div>
              </div>
              <input type="text" name="referencia" placeholder="N.º de referencia del Pago Móvil o Binance" maxlength="60" autocomplete="off">
              <div class="dos-botones" style="margin-top:6px">
                <button type="submit" class="boton chico verde">✅ Confirmar pago y emitir recibo</button>
                <button type="button" class="boton chico contorno" data-cerrar-pago="${esc(inq.codigo)}">Cancelar</button>
              </div>
            </form>` : ""}
            <details style="margin-top:8px">
              <summary style="cursor:pointer;font-size:12.5px;font-weight:600;color:var(--azul)">⚙️ Editar fecha de alta y tarifas ($${esc(promoUsd)} / $${esc(regUsd)})</summary>
              <form data-suscripcion-form="${esc(inq.codigo)}" style="margin-top:8px">
                <div class="dos-botones">
                  <div><label>Fecha de alta</label><input type="date" name="fecha_alta" value="${esc(fechaAlta)}" required></div>
                  <div><label>Meses promo</label><input type="number" name="meses_promo" min="0" max="120" value="${mesesPromo}" required></div>
                </div>
                <div class="dos-botones">
                  <div><label>Promo USD (IVA incl.)</label><input type="number" name="precio_promo_usd" min="0" max="999" step="0.01" value="${esc(promoUsd)}" required></div>
                  <div><label>Regular USD (IVA incl.)</label><input type="number" name="precio_regular_usd" min="1" max="999" step="0.01" value="${esc(regUsd)}" required></div>
                </div>
                <p class="pista" style="margin:4px 0">Puedes extender la promo hasta 120 meses o bajar temporalmente un cliente de $10 a $5.</p>
                <button type="submit" class="boton chico contorno-azul" style="margin-top:6px">💾 Guardar condiciones SaaS</button>
              </form>
            </details>
            <div class="dos-botones" style="margin-top:8px">
              <button type="button" class="boton chico contorno-azul" data-convertir-cli="${esc(inq.codigo)}">👤 Convertir en cliente</button>
              <button type="button" class="boton chico azul" data-abrir-borrador-fac="${esc(inq.codigo)}">🧾 Borrador factura ($ IVA incl.)</button>
            </div>
            <form id="form-borrador-fac-${esc(inq.codigo)}" data-borrador-fac-form="${esc(inq.codigo)}" hidden style="margin-top:8px;padding:10px;border:1px solid var(--borde);border-radius:10px">
              <div class="dos-botones">
                <div><label>Período</label><input type="month" name="periodo_ym" value="${esc(periodoActual)}" required></div>
                <div><label>Total USD (IVA incl., opcional)</label><input type="text" name="monto_usd" inputmode="decimal" placeholder="Auto (${esc(inq.estado_suscripcion?.es_promo ? promoUsd : regUsd)})"></div>
              </div>
              <p class="pista" style="margin:4px 0">Crea un <b>BORRADOR</b> en tu empresa principal (desglosa base + IVA 16% exacto; $5 = $4,31 + $0,69 · $10 = $8,62 + $1,38). Nunca emite solo.</p>
              <div class="dos-botones" style="margin-top:6px">
                <button type="submit" class="boton chico verde">✅ Crear borrador y abrir</button>
                <button type="button" class="boton chico contorno" data-cerrar-borrador-fac="${esc(inq.codigo)}">Cancelar</button>
              </div>
            </form>
          </div>` : ""}

          <div class="dos-botones" style="margin-top:8px">
            ${esActual
              ? `<button type="button" class="boton chico verde" data-ir-ajustes="1">⚙️ Ir a Ajustes</button>`
              : `<button type="button" class="boton chico" data-cambiar-inq="${esc(inq.codigo)}">🔄 Entrar / Configurar</button>`}
            ${!esPrincipal
              ? `<button type="button" class="boton chico ${susp ? "verde" : "contorno"}" data-abrir-susp="${esc(inq.codigo)}">${susp ? "▶️ Reactivar empresa" : "⏸️ Suspender por falta de pago"}</button>`
              : ""}
          </div>
          ${!esPrincipal
            ? `<form class="susp-form${susp ? " reactivar" : ""}" id="form-susp-${esc(inq.codigo)}" data-susp-form="${esc(inq.codigo)}" data-objetivo-activo="${susp ? "1" : "0"}" hidden>
                <span class="etiqueta">${susp ? "▶️ REACTIVACIÓN MANUAL DE EMPRESA" : "⏸️ SUSPENSIÓN MANUAL POR FALTA DE PAGO"}</span>
                <p class="saas-meta">${susp
                  ? "Restaura de inmediato el acceso del Administrador y sus usuarios tras confirmar el comprobante en <b>pagos@facturayave.com</b>."
                  : "Cerrará de inmediato la sesión del <b>Administrador y todos los usuarios</b> de esta empresa y bloqueará su ingreso mostrando el aviso de suspensión por falta de pago."}</p>
                <input type="password" name="clave" placeholder="🔒 Tu contraseña de Súper Admin (obligatoria)" required autocomplete="current-password" style="margin-top:6px">
                <div class="dos-botones" style="margin-top:6px">
                  <button type="submit" class="boton chico ${susp ? "verde" : "rojo"}">${susp ? "▶️ Confirmar reactivación" : "⏸️ Confirmar suspensión y cerrar sesiones"}</button>
                  <button type="button" class="boton chico contorno" data-cancelar-susp="${esc(inq.codigo)}">Cancelar</button>
                </div>
              </form>
              ${esPrefijo
                ? `<div style="margin-top:6px">
                    <button type="button" class="boton chico contorno-azul" data-abrir-migrar-d1="${esc(inq.codigo)}">☁️ Migrar a D1 dedicada</button>
                    <form class="tarjeta" id="form-migrar-d1-${esc(inq.codigo)}" data-migrar-d1-form="${esc(inq.codigo)}" hidden style="margin-top:6px;border:1px solid #1A73E8">
                      <span class="etiqueta">☁️ MIGRAR ${esc(inq.codigo)} DE PREFIJO A D1 DEDICADA</span>
                      <p class="suave">Copia las 27 tablas respetando los 18 candados fiscales, valida conteos y sumas centavo a centavo y cambia el puntero de forma atómica.</p>
                      <input type="password" name="clave" placeholder="🔒 Tu contraseña de Súper Admin (obligatoria)" required autocomplete="current-password" style="margin-top:6px">
                      <div class="dos-botones" style="margin-top:6px">
                        <button type="submit" class="boton chico azul">☁️ Confirmar migración a D1</button>
                        <button type="button" class="boton chico contorno" data-cancelar-migrar-d1="${esc(inq.codigo)}">Cancelar</button>
                      </div>
                    </form>
                  </div>`
                : ""}
              <div class="dos-botones">
                <button type="button" class="boton chico contorno-azul" data-respaldo-inq="${esc(inq.codigo)}" data-nombre-inq="${esc(inq.nombre_negocio || inq.codigo)}">📦 Descargar BD Cliente</button>
                <button type="button" class="boton chico contorno" data-abrir-baja="${esc(inq.codigo)}">🗑️ Dar de Baja y Liberar ${esc(inq.codigo)}</button>
              </div>
              <form class="tarjeta" id="form-baja-${esc(inq.codigo)}" data-baja-form="${esc(inq.codigo)}" hidden style="margin-top:8px;border:1px solid #d93025">
                <span class="etiqueta">⚠️ PROCEDIMIENTO OBLIGATORIO DE BAJA (${esc(inq.codigo)})</span>
                <p class="suave"><b>Paso 1 (Obligatorio):</b> Descarga toda la base de datos del cliente a tu equipo (tú decides si enviársela por tu Gmail o por WhatsApp).<br>
                <b>Paso 2:</b> Una vez descargada la data, se desbloquea el botón rojo para borrar la empresa y su base de datos D1 en Cloudflare.</p>
                <p class="pista" id="estado-baja-dl-${esc(inq.codigo)}">${yaDescargo ? `✅ Respaldo descargado (${esc(String(inq.respaldo_descargado_en).slice(0, 16).replace("T", " "))}). Paso 2 habilitado.` : "🔒 Candado activo: Pulsa primero «📦 1. Descargar BD Completa» abajo para desbloquear el borrado."}</p>
                <button type="button" class="boton chico verde" data-respaldo-inq="${esc(inq.codigo)}" data-nombre-inq="${esc(inq.nombre_negocio || inq.codigo)}">📦 1. Descargar BD Completa del Cliente</button>
                <input type="password" name="clave" placeholder="🔒 Tu contraseña de Súper Admin" required autocomplete="current-password" style="margin-top:8px">
                <input type="text" name="confirmar" placeholder="✍️ Escribe ELIMINAR o ${esc(inq.codigo)}" required autocomplete="off">
                <div class="dos-botones">
                  <button type="submit" class="boton chico rojo" id="btn-confirmar-baja-${esc(inq.codigo)}" ${yaDescargo ? "" : "disabled"}>🗑️ 2. BORRAR EMPRESA Y BASE DE DATOS ${esc(inq.codigo)}</button>
                  <button type="button" class="boton chico contorno" data-cancelar-baja="${esc(inq.codigo)}">Cancelar</button>
                </div>
              </form>`
            : ""}
        </div>`;
      }).join("") || `<p class="suave">No hay empresas que coincidan con tu filtro.</p>`;

      const pagEl = $("#emp-paginacion");
      pagEl.innerHTML = filtradas.length > POR_PAG_EMP
        ? `<small>Mostrando ${inicio + 1}–${inicio + visibles.length} de ${filtradas.length} empresas</small>
           <div class="dos-botones" style="margin:0">
             <button type="button" class="boton chico contorno-azul" id="emp-prev" ${paginaEmp === 0 ? "disabled" : ""}>⬅️ Anterior</button>
             <button type="button" class="boton chico contorno-azul" id="emp-next" ${paginaEmp >= totalPags - 1 ? "disabled" : ""}>Siguiente ➡️</button>
           </div>`
        : `<small>${filtradas.length} empresa(s) encontrada(s)</small>`;

      $("#emp-prev")?.addEventListener("click", () => { paginaEmp--; pintarEmpresas(); window.scrollTo(0, 0); });
      $("#emp-next")?.addEventListener("click", () => { paginaEmp++; pintarEmpresas(); window.scrollTo(0, 0); });

      cont.querySelectorAll("[data-ir-ajustes]").forEach((b) => b.addEventListener("click", () => (location.hash = "#/ajustes")));
      cont.querySelectorAll("[data-abrir-migrar-d1]").forEach((b) =>
        b.addEventListener("click", () => {
          const f = document.getElementById(`form-migrar-d1-${b.dataset.abrirMigrarD1}`);
          if (f) f.hidden = !f.hidden;
        })
      );
      cont.querySelectorAll("[data-cancelar-migrar-d1]").forEach((b) =>
        b.addEventListener("click", () => {
          const f = document.getElementById(`form-migrar-d1-${b.dataset.cancelarMigrarD1}`);
          if (f) f.hidden = true;
        })
      );
      cont.querySelectorAll("[data-migrar-d1-form]").forEach((f) => {
        f.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const cod = f.dataset.migrarD1Form;
          const btn = f.querySelector('button[type="submit"]');
          const clave = String(new FormData(f).get("clave") || "");
          if (!clave) return aviso("Escribe tu contraseña de Súper Admin.");
          if (btn) btn.disabled = true;
          try {
            const r = await api(`inquilinos/${encodeURIComponent(cod)}/migrar-d1`, "POST", { clave });
            aviso(`${cod} migrado a D1 dedicada (${r.tablas_copiadas} tablas · ${r.filas_totales} filas verificadas) ✅`);
            await vistaInquilinos("empresas", ctx);
          } catch (e) {
            aviso(e.message);
            if (btn) btn.disabled = false;
          }
        });
      });
      cont.querySelectorAll("[data-cambiar-inq]").forEach((b) => b.addEventListener("click", async () => {
        const codigo = b.dataset.cambiarInq;
        await api("inquilinos/cambiar", "POST", { codigo });
        aviso(`Empresa activa: ${codigo} ✅`);
        await ruta();
      }));

      // Switch de cobro automático día 1
      cont.querySelectorAll("[data-auto-dia1]").forEach((chk) => {
        chk.addEventListener("change", async () => {
          const cod = chk.dataset.autoDia1;
          const activoAuto = chk.checked;
          chk.disabled = true;
          try {
            await api(`inquilinos/${encodeURIComponent(cod)}/suscripcion`, "PUT", { cobro_auto_dia1: activoAuto });
            aviso(activoAuto ? `Cobro automático día 1 activado para ${cod} ✅` : `Cobro automático día 1 desactivado para ${cod} ✅`);
          } catch (e) {
            chk.checked = !activoAuto;
            aviso(e.message);
          } finally {
            chk.disabled = false;
          }
        });
      });

      // Editar fecha de alta / tarifas SaaS
      cont.querySelectorAll("[data-suscripcion-form]").forEach((f) => {
        f.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const cod = f.dataset.suscripcionForm;
          const fd = new FormData(f);
          try {
            await api(`inquilinos/${encodeURIComponent(cod)}/suscripcion`, "PUT", {
              fecha_alta: String(fd.get("fecha_alta") || ""),
              meses_promo: Number(fd.get("meses_promo") || 0),
              precio_promo_usd: Number(fd.get("precio_promo_usd") || 0),
              precio_regular_usd: Number(fd.get("precio_regular_usd") || 10),
            });
            aviso(`Condiciones SaaS actualizadas para ${cod} ✅`);
            await vistaInquilinos("empresas", ctx);
          } catch (e) {
            aviso(e.message);
          }
        });
      });

      // Convertir inquilino en cliente de la empresa principal (sin duplicar RIF)
      cont.querySelectorAll("[data-convertir-cli]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const cod = btn.dataset.convertirCli;
          btn.disabled = true;
          try {
            const r = await api(`inquilinos/${encodeURIComponent(cod)}/convertir-cliente`, "POST", {});
            aviso(`Cliente listo en tu empresa principal: ${r.nombre} (${r.rif}) ✅`);
          } catch (e) {
            aviso(e.message);
          } finally {
            btn.disabled = false;
          }
        });
      });

      // Generar BORRADOR de factura SaaS con IVA incluido exacto y abrir en editor
      cont.querySelectorAll("[data-abrir-borrador-fac]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const f = document.getElementById(`form-borrador-fac-${btn.dataset.abrirBorradorFac}`);
          if (f) f.hidden = !f.hidden;
        });
      });
      cont.querySelectorAll("[data-cerrar-borrador-fac]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const f = document.getElementById(`form-borrador-fac-${btn.dataset.cerrarBorradorFac}`);
          if (f) f.hidden = true;
        });
      });
      cont.querySelectorAll("[data-borrador-fac-form]").forEach((f) => {
        f.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const cod = f.dataset.borradorFacForm;
          const fd = new FormData(f);
          const btnSub = f.querySelector('button[type="submit"]');
          if (btnSub) btnSub.disabled = true;
          try {
            const montoTxt = String(fd.get("monto_usd") || "").trim();
            const r = await api(`inquilinos/${encodeURIComponent(cod)}/generar-borrador-factura`, "POST", {
              periodo_ym: String(fd.get("periodo_ym") || "").trim(),
              ...(montoTxt ? { monto_usd: montoTxt } : {}),
            });
            aviso(`Borrador creado: ${usd(r.base_usd)} + IVA ${usd(r.iva_usd)} = ${usd(r.total_usd)} ✅`);
            location.hash = `#/factura/${r.documento_id}`;
          } catch (e) {
            aviso(e.message);
          } finally {
            if (btnSub) btnSub.disabled = false;
          }
        });
      });

      // Vista previa y emisión real de factura mensual + correo (pagos@facturayave.com)
      cont.querySelectorAll("[data-preview-cobro]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const cod = btn.dataset.previewCobro;
          const caja = document.getElementById(`saas-prev-${cod}`);
          if (!caja) return;
          if (!caja.hidden) { caja.hidden = true; return; }
          btn.disabled = true;
          try {
            const prev = await api(`inquilinos/${encodeURIComponent(cod)}/cobrar`, "POST", { solo_vista_previa: true });
            const cal = prev.calculo;
            const metodosHtml = (prev.metodos || []).length
              ? prev.metodos.map((m) => `<div><b>${esc(m.etiqueta)}:</b> ${esc(m.lineas.join(" · "))}</div>`).join("")
              : `<div class="suave">⚠️ Aún no tienes Pago Móvil ni Binance activos en tu empresa principal (Pagos → Mis datos).</div>`;
            caja.innerHTML = `<div class="saas-preview">
              <div class="etiqueta" style="margin-bottom:6px">📧 VISTA PREVIA DE FACTURA Y COBRO (${esc(cal.periodo_ym)})</div>
              <div class="saas-preview-row"><span>Concepto</span><b>${esc(cal.concepto)}</b></div>
              <div class="saas-preview-row"><span>Tasa BCV</span><b>Bs. ${bs(prev.tasa_bcv)} / USD</b></div>
              <div class="saas-preview-row"><span>Total USD ref.</span><b>${usd(cal.total_usd_cent)}</b></div>
              <div class="saas-preview-row"><span>Total legal Bs</span><b>Bs. ${bs(cal.total_bs_cent / 100)}</b></div>
              <div class="saas-preview-row"><span>Emisión en tu principal</span><b>${prev.emisor_medio === "IMPRENTA_DIGITAL" ? "Imprenta Digital (API)" : "Sistema Digital SENIAT"}</b></div>
              <div class="saas-meta" style="margin-top:8px"><b>Datos de pago que irán en el correo (Reply-To: pagos@facturayave.com):</b><br>${metodosHtml}</div>
              <div class="dos-botones" style="margin-top:10px">
                <button type="button" class="boton chico verde" data-emitir-cobro="${esc(cod)}">✅ Emitir factura y enviar correo</button>
                <button type="button" class="boton chico contorno" data-cerrar-prev="${esc(cod)}">Cancelar</button>
              </div>
            </div>`;
            caja.hidden = false;
            caja.querySelector("[data-cerrar-prev]")?.addEventListener("click", () => { caja.hidden = true; });
            caja.querySelector("[data-emitir-cobro]")?.addEventListener("click", async (evBtn) => {
              const bEmitir = evBtn.currentTarget;
              bEmitir.disabled = true;
              try {
                const res = await api(`inquilinos/${encodeURIComponent(cod)}/cobrar`, "POST", { periodo_ym: cal.periodo_ym });
                const nFac = res.cobro?.numero_factura ? String(res.cobro.numero_factura).padStart(8, "0") : "";
                aviso(res.correo?.enviado
                  ? `Factura #${nFac} emitida y correo enviado a ${cod} ✅`
                  : `Factura #${nFac} emitida en tu principal ✅ (Correo pendiente: ${res.correo?.motivo || "revisa proveedor de correo"})`);
                await vistaInquilinos("empresas", ctx);
              } catch (err) {
                aviso(err.message);
                bEmitir.disabled = false;
              }
            });
          } catch (e) {
            aviso(e.message);
          } finally {
            btn.disabled = false;
          }
        });
      });

      // Reenviar correo de cobro ya emitido (sin duplicar factura)
      cont.querySelectorAll("[data-reenviar-cobro]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const cod = btn.dataset.reenviarCobro;
          btn.disabled = true;
          try {
            const res = await api(`inquilinos/${encodeURIComponent(cod)}/cobrar`, "POST", { periodo_ym: periodoActual, reenviar_correo: true });
            aviso(res.correo?.enviado ? `Factura reenviada al correo de ${cod} ✅` : `No se pudo reenviar el correo: ${res.correo?.motivo || "error"}`);
            await vistaInquilinos("empresas", ctx);
          } catch (e) {
            aviso(e.message);
          } finally {
            btn.disabled = false;
          }
        });
      });

      // Registrar pago recibido (recibo atómico en principal)
      cont.querySelectorAll("[data-abrir-pago]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const f = document.getElementById(`form-pago-saas-${btn.dataset.abrirPago}`);
          if (f) f.hidden = !f.hidden;
        });
      });
      cont.querySelectorAll("[data-cerrar-pago]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const f = document.getElementById(`form-pago-saas-${btn.dataset.cerrarPago}`);
          if (f) f.hidden = true;
        });
      });
      cont.querySelectorAll("[data-pago-saas-form]").forEach((f) => {
        f.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const cod = f.dataset.pagoSaasForm;
          const cobroId = f.dataset.cobroId;
          const fd = new FormData(f);
          try {
            const res = await api(`inquilinos/${encodeURIComponent(cod)}/cobros/${encodeURIComponent(cobroId)}/pagar`, "POST", {
              metodo: String(fd.get("metodo") || "PAGO_MOVIL"),
              moneda: String(fd.get("moneda") || "BS"),
              referencia: String(fd.get("referencia") || "").trim(),
            });
            aviso(`Pago registrado ✅ Recibo #${res.recibo_numero || "emitido"} en tu negocio principal.`);
            await vistaInquilinos("empresas", ctx);
          } catch (e) {
            aviso(e.message);
          }
        });
      });

      // Suspensión / Reactivación 100% manual con contraseña del Súper Admin
      cont.querySelectorAll("[data-abrir-susp]").forEach((b) => b.addEventListener("click", () => {
        const f = document.getElementById(`form-susp-${b.dataset.abrirSusp}`);
        if (f) f.hidden = !f.hidden;
      }));
      cont.querySelectorAll("[data-cancelar-susp]").forEach((b) => b.addEventListener("click", () => {
        const f = document.getElementById(`form-susp-${b.dataset.cancelarSusp}`);
        if (f) f.hidden = true;
      }));
      cont.querySelectorAll("[data-susp-form]").forEach((f) => {
        f.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const cod = f.dataset.suspForm;
          const objetivoActivo = f.dataset.objetivoActivo === "1";
          const fd = new FormData(f);
          const clave = String(fd.get("clave") || "");
          try {
            const res = await api(`inquilinos/${encodeURIComponent(cod)}/estado`, "PUT", {
              activo: objetivoActivo,
              clave,
              motivo: objetivoActivo ? "" : "FALTA_PAGO",
            });
            aviso(objetivoActivo
              ? `Empresa ${cod} reactivada ✅`
              : `Empresa ${cod} suspendida por falta de pago (${res.sesiones_cerradas || 0} sesión(es) cerrada(s)) ✅`);
            await vistaInquilinos("empresas", ctx);
          } catch (e) {
            aviso(e.message);
          }
        });
      });

      cont.querySelectorAll("[data-respaldo-inq]").forEach((b) => b.addEventListener("click", async () => {
        const codigo = b.dataset.respaldoInq;
        b.disabled = true;
        try {
          const r = await fetch(`/api/inquilinos/${encodeURIComponent(codigo)}/respaldo`);
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "No se pudo descargar la base de datos del cliente.");
          const a = document.createElement("a");
          a.href = URL.createObjectURL(await r.blob());
          a.download = `entrega-cliente-${codigo.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.json`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 5000);
          const btnBaja = document.getElementById(`btn-confirmar-baja-${codigo}`);
          if (btnBaja) btnBaja.disabled = false;
          const txtEstado = document.getElementById(`estado-baja-dl-${codigo}`);
          if (txtEstado) txtEstado.textContent = "✅ Respaldo descargado en tu equipo. Ya puedes enviárselo por Gmail/WhatsApp y confirmar el Paso 2.";
          aviso(`Base de datos de ${codigo} descargada ✅ Paso 2 de baja desbloqueado.`);
        } catch (e) {
          aviso(e.message);
        } finally {
          b.disabled = false;
        }
      }));
      cont.querySelectorAll("[data-abrir-baja]").forEach((b) => b.addEventListener("click", () => {
        const f = document.getElementById(`form-baja-${b.dataset.abrirBaja}`);
        if (f) f.hidden = !f.hidden;
      }));
      cont.querySelectorAll("[data-cancelar-baja]").forEach((b) => b.addEventListener("click", () => {
        const f = document.getElementById(`form-baja-${b.dataset.cancelarBaja}`);
        if (f) f.hidden = true;
      }));
      cont.querySelectorAll("[data-baja-form]").forEach((f) => {
        f.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const cod = f.dataset.bajaForm;
          const fd = new FormData(f);
          const clave = String(fd.get("clave") || "");
          const confirmar = String(fd.get("confirmar") || "").trim();
          const btnSub = f.querySelector("button[type='submit']");
          if (btnSub) btnSub.disabled = true;
          try {
            const res = await api(`inquilinos/${encodeURIComponent(cod)}/eliminar`, "POST", { clave, confirmar, eliminar_d1_cloudflare: true });
            if (activo === cod || res?.inquilino_actual === "principal") {
              fijarInquilinoTab("principal");
            }
            const msgExtra = res?.advertencia_d1 ? ` (${res.advertencia_d1})` : "";
            aviso(`Cliente ${cod} eliminado y base D1 liberada ✅${msgExtra}`);
            await vistaInquilinos("empresas", ctx);
          } catch (e) {
            aviso(e.message);
            if (btnSub) btnSub.disabled = false;
          }
        });
      });
    };

    $("#emp-buscar").addEventListener("input", (e) => { busquedaEmp = e.target.value; paginaEmp = 0; pintarEmpresas(); });
    raiz.querySelectorAll("[data-emp-chip]").forEach((ch) => ch.addEventListener("click", () => {
      filtroEst = ch.dataset.empChip;
      paginaEmp = 0;
      raiz.querySelectorAll("[data-emp-chip]").forEach((x) => x.classList.toggle("activo", x === ch));
      pintarEmpresas();
    }));
    pintarEmpresas();
    return;
  }

  // 4) Subvista: CONTROL CLOUDFLARE D1 (#/inquilinos/cloudflare) — sin botón repetido de Crear D1
  if (subvista === "cloudflare") {
    raiz.innerHTML = `
      ${barraVolverInq("☁️ Control Cloudflare D1")}
      <section class="tarjeta" id="cf-control-card">
        <div class="reng-cab">
          <h2>☁️ Centro de Control Cloudflare (Exclusivo Súper Admin)</h2>
          <span class="insignia gris" id="cf-badge">Consultando…</span>
        </div>
        <p class="suave">Monitorea tus bases D1 en Cloudflare (<b>10 BD en Plan Gratis</b> o <b>50.000 BD en el Plan Workers Paid de $5/mes</b>), tu Worker y Turnstile sin cambiar código. <b>Bindings Nativos automáticos:</b> si das de alta un cliente de noche (9:00 PM–5:59 AM VET), se conecta al Worker al instante; si lo haces de día (6:00 AM–8:59 PM VET), opera aislado por HTTP D1 sin tocar el Worker y el mantenimiento nocturno de las 2:00 AM VET lo promueve a Binding Nativo.</p>
        <div id="cf-resumen"><p class="suave">Verificando conexión con Cloudflare API…</p></div>
        <div class="dos-botones" style="margin-top:10px">
          <button type="button" class="boton chico contorno-azul" id="cf-refrescar">🔄 Sincronizar Cloudflare</button>
          <button type="button" class="boton chico verde" id="cf-sync-bindings">⚡ Sincronizar Bindings Nativos ahora</button>
        </div>
        <div class="dos-botones" style="margin-top:6px">
          <button type="button" class="boton chico azul" id="cf-ir-builds">🚀 Ver Builds, Mantenimiento y Rollback</button>
          <button type="button" class="boton chico contorno-azul" id="cf-generar-toml">📄 Ver / Descargar wrangler.toml (respaldo)</button>
        </div>
        <div style="margin-top:6px">
          <button type="button" class="boton chico contorno" id="cf-ver-snapshots-bindings">⏪ Respaldos y Reversión de Bindings D1</button>
        </div>
        <div id="cf-snapshots-box" class="tarjeta" style="margin-top:8px" hidden></div>
        <div style="margin-top:6px">
          <button type="button" class="boton chico contorno" id="cf-ir-alta">➕ Dar de Alta Cliente (Crea su D1)</button>
        </div>
        <div id="cf-toml-box" class="tarjeta" hidden style="margin-top:10px;border:1px solid #1A73E8"></div>
        <details style="margin-top:12px">
          <summary style="cursor:pointer;font-weight:600;color:#1A73E8">🔑 Configurar API Token y Plan de Cloudflare (Cifrado AES-256-GCM · Solo Súper Admin)</summary>
          <form id="cf-config-form" style="margin-top:10px">
            <p class="suave"><b>¿Qué hace esta API?</b> Conecta tu panel Súper Admin con tu cuenta de Cloudflare para administrar bases D1 y monitorear compilaciones, logs y rollbacks de tu Worker. Nadie más tiene acceso a esta sección.</p>
            <label for="plan_d1">🚀 Plan de tu cuenta Cloudflare (Escala sin cambiar código)</label>
            <select id="plan_d1" name="plan_d1">
              <option value="GRATIS" ${!esPlan5Usd ? "selected" : ""}>Plan Gratis Cloudflare (Hasta 10 Bases D1: Principal + DB_1 a DB_9)</option>
              <option value="PRO_5USD" ${esPlan5Usd ? "selected" : ""}>Plan Workers Paid $5/mes (Hasta 50.000 Bases D1: DB_1, DB_2, DB_10, DB_11…)</option>
            </select>
            ${campo("api_token", "🔑 API Token de Usuario Cloudflare (D1 Edit, Workers Builds Edit, Workers Scripts Edit, Turnstile Read, Account Billing Read)", "", "password", 'autocomplete="off" placeholder="Pega aquí tu Token de Cloudflare"')}
            <small class="suave" id="cf-token-pista"></small>
            ${campo("account_id", "🆔 Account ID de Cloudflare (opcional: se detecta solo con tu Token)", "", "text", 'autocomplete="off" placeholder="Se detecta automáticamente si lo dejas en blanco"')}
            ${campo("worker_name", "⚙️ Nombre de tu Worker", "facturaya", "text", 'placeholder="facturaya"')}
            ${campo("clave", "🔒 Tu contraseña de Súper Admin", "", "password", 'required autocomplete="current-password"')}
            <label class="opcion"><input type="checkbox" id="cf-confirmo" required> ☑️ Estoy seguro de guardar o actualizar el API Token y Plan maestro de Cloudflare.</label>
            ${ERROR}<button class="boton" type="submit" id="cf-guardar-btn" disabled>💾 CONECTAR Y GUARDAR API DE CLOUDFLARE</button>
          </form>
        </details>
      </section>`;

    $("#volver-inq").addEventListener("click", () => (location.hash = "#/inquilinos"));
    $("#cf-ir-alta").addEventListener("click", () => (location.hash = "#/inquilinos/alta"));
    $("#cf-ir-builds")?.addEventListener("click", () => (location.hash = "#/inquilinos/builds"));
    $("#cf-confirmo")?.addEventListener("change", () => {
      $("#cf-guardar-btn").disabled = !$("#cf-confirmo").checked;
    });

    function pintarCloudflare(cf) {
      const badge = $("#cf-badge"), resEl = $("#cf-resumen"), pista = $("#cf-token-pista");
      if (!badge || !resEl) return;
      if ($("#account_id") && cf.account_id && !$("#account_id").value) $("#account_id").value = cf.account_id;
      if ($("#worker_name") && cf.worker_name) $("#worker_name").value = cf.worker_name;
      if ($("#plan_d1") && cf.plan_d1) $("#plan_d1").value = cf.plan_d1;
      if (pista) {
        pista.textContent = cf.token_final
          ? `Token cifrado guardado (termina en …${cf.token_final}). Déjalo en blanco si solo quieres cambiar de Plan Gratis a Plan $5/mes o actualizar el Account ID.`
          : "Aún no has conectado tu API Token de Cloudflare.";
      }
      if (!cf.configurado) {
        badge.textContent = "⚪ SIN CONECTAR";
        badge.className = "insignia gris";
        resEl.innerHTML = `<p class="suave">Abre abajo <b>🔑 Configurar API Token y Plan de Cloudflare</b> y pega tu token para controlar tus bases D1 (10 en Plan Gratis o 50.000 en Plan $5/mes), Turnstile y Worker desde aquí.</p>`;
        return;
      }
      if (!cf.ok || cf.error_api) {
        badge.textContent = "🔴 ERROR API";
        badge.className = "insignia rojo";
        resEl.innerHTML = `<p class="error">${esc(cf.error_api || "No se pudo conectar con Cloudflare API.")}</p>`;
        return;
      }
      const c = cf.cuota_d1 || { usadas: 0, limite_gratis: 10, libres_gratis: 10, limite_plan: 10, libres_plan: 10 };
      const limPlan = Number(c.limite_plan || c.limite_gratis || 10);
      const libPlan = Number(c.libres_plan ?? c.libres_gratis ?? 10);
      badge.textContent = `🟢 ${c.usadas}/${limPlan.toLocaleString("es-VE")} D1 USADAS · ${libPlan.toLocaleString("es-VE")} LIBRES`;
      badge.className = `insignia ${libPlan > 0 ? "verde" : "ambar"}`;

      const tsInfo = (cf.turnstile_widgets || []).map((w) => `${w.name} (${(w.domains || []).join(", ")})`).join(" · ") || "Activo por variables de entorno";
      const bindingsInfo = (cf.worker_bindings || []).map((b) => `${b.name} (${b.type})`).join(", ") || "DB → facturacion_ve_db";
      const todasBases = cf.bases_d1 || [];
      let filtroCf = "TODAS";
      let busqCf = "";
      let pagCf = 0;
      const POR_PAG_CF = 20;

      resEl.innerHTML = `
        <div class="reng">
          <small class="suave">
            <b>🆔 Account ID:</b> <code>${esc(cf.account_id)}</code> · <b>⚙️ Worker:</b> <b>${esc(cf.worker_name)}</b><br>
            <b>🔗 Bindings en Worker:</b> ${esc(bindingsInfo)}<br>
            <b>🛡️ Turnstile Anti-Bots:</b> ${esc(tsInfo)}
          </small>
        </div>
        ${todasBases.length > 6 ? `<div style="margin-top:10px">
          <input type="search" id="cf-buscar" placeholder="🔍 Buscar base D1, UUID o empresa asignada…" autocomplete="off">
          <div class="chips">
            <button type="button" class="chip activo" data-cf-chip="TODAS">Todas (${todasBases.length})</button>
            <button type="button" class="chip" data-cf-chip="ASIGNADAS">Asignadas</button>
            <button type="button" class="chip" data-cf-chip="HUERFANAS">Huérfanas</button>
          </div>
        </div>` : ""}
        <div class="lista" id="cf-bases-lista" style="margin-top:8px"></div>
        <div class="paginacion" id="cf-bases-pag"></div>`;

      const pintarBasesD1 = () => {
        const q = busqCf.trim().toLowerCase();
        const filt = todasBases.filter((db) => {
          const esDemoDb = !!db.es_demo || String(db.name || "").toLowerCase() === "facturaya_demo_db";
          const esAsig = !!(db.es_principal || esDemoDb || db.asignada_a);
          if (filtroCf === "ASIGNADAS" && !esAsig) return false;
          if (filtroCf === "HUERFANAS" && esAsig) return false;
          if (!q) return true;
          return `${db.name} ${db.uuid} ${db.asignada_a || ""} ${esDemoDb ? "demo db_demo sistema" : ""}`.toLowerCase().includes(q);
        });
        const totalPags = Math.max(1, Math.ceil(filt.length / POR_PAG_CF));
        if (pagCf >= totalPags) pagCf = totalPags - 1;
        const inicio = pagCf * POR_PAG_CF;
        const vis = filt.slice(inicio, inicio + POR_PAG_CF);

        const listaBox = $("#cf-bases-lista");
        listaBox.innerHTML = vis.map((db) => {
          const kb = db.file_size ? `${(db.file_size / 1024).toFixed(1)} KB` : "0 KB";
          const esPrin = !!db.es_principal;
          const esDemoDb = !esPrin && (!!db.es_demo || String(db.name || "").toLowerCase() === "facturaya_demo_db");
          const asignacion = esPrin
            ? "👑 Principal (Tu negocio)"
            : esDemoDb
              ? "🧪 Demo oficial (DB_DEMO)"
              : db.asignada_a
                ? `🏢 ${db.asignada_a}`
                : "🟢 Huérfana / Sin cliente asignado";
          return `<div class="reng">
            <div class="reng-cab">
              <strong>🗄️ ${esc(db.name)} <small class="suave">(${esc(kb)})</small></strong>
              <span class="insignia ${esPrin ? "azul" : esDemoDb ? "morado" : db.asignada_a ? "verde" : "gris"}">${esc(asignacion)}</span>
            </div>
            <small class="suave">UUID: <code>${esc(db.uuid)}</code></small>
            ${!esPrin && !esDemoDb && !db.asignada_a
              ? `<button type="button" class="boton chico contorno" data-cf-abrir-del="${esc(db.uuid)}">🗑️ Borrar esta D1 suelta en Cloudflare</button>
                 <form class="tarjeta" id="cf-del-${esc(db.uuid)}" data-cf-del-form="${esc(db.uuid)}" data-cf-del-nom="${esc(db.name)}" hidden style="margin-top:6px;border:1px solid #d93025">
                   <small class="suave">Confirma tu contraseña de Súper Admin para borrar <b>${esc(db.name)}</b> de Cloudflare:</small>
                   <input type="password" name="clave" placeholder="🔒 Contraseña de Súper Admin" required autocomplete="current-password">
                   <div class="dos-botones">
                     <button type="submit" class="boton chico rojo">🗑️ Confirmar borrado D1</button>
                     <button type="button" class="boton chico contorno" data-cf-cancel-del="${esc(db.uuid)}">Cancelar</button>
                   </div>
                 </form>`
              : ""}
          </div>`;
        }).join("") || `<p class="suave">No se encontraron bases D1 con ese filtro.</p>`;

        const pagBox = $("#cf-bases-pag");
        pagBox.innerHTML = filt.length > POR_PAG_CF
          ? `<small>Mostrando ${inicio + 1}–${inicio + vis.length} de ${filt.length} bases D1</small>
             <div class="dos-botones" style="margin:0">
               <button type="button" class="boton chico contorno-azul" id="cf-prev" ${pagCf === 0 ? "disabled" : ""}>⬅️ Anterior</button>
               <button type="button" class="boton chico contorno-azul" id="cf-next" ${pagCf >= totalPags - 1 ? "disabled" : ""}>Siguiente ➡️</button>
             </div>`
          : "";

        $("#cf-prev")?.addEventListener("click", () => { pagCf--; pintarBasesD1(); });
        $("#cf-next")?.addEventListener("click", () => { pagCf++; pintarBasesD1(); });
        listaBox.querySelectorAll("[data-cf-abrir-del]").forEach((btn) => btn.addEventListener("click", () => {
          const f = document.getElementById(`cf-del-${btn.dataset.cfAbrirDel}`);
          if (f) f.hidden = !f.hidden;
        }));
        listaBox.querySelectorAll("[data-cf-cancel-del]").forEach((btn) => btn.addEventListener("click", () => {
          const f = document.getElementById(`cf-del-${btn.dataset.cfCancelDel}`);
          if (f) f.hidden = true;
        }));
        listaBox.querySelectorAll("[data-cf-del-form]").forEach((f) => f.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const uuid = f.dataset.cfDelForm;
          const nom = f.dataset.cfDelNom;
          const clave = String(new FormData(f).get("clave") || "");
          try {
            const r = await api("inquilinos/cloudflare/eliminar-bd", "POST", { uuid, clave });
            aviso(`Base D1 ${nom} eliminada de Cloudflare ✅`);
            if (r.estado) pintarCloudflare(r.estado);
          } catch (e) {
            aviso(e.message);
          }
        }));
      };

      $("#cf-buscar")?.addEventListener("input", (e) => { busqCf = e.target.value; pagCf = 0; pintarBasesD1(); });
      resEl.querySelectorAll("[data-cf-chip]").forEach((ch) => ch.addEventListener("click", () => {
        filtroCf = ch.dataset.cfChip;
        pagCf = 0;
        resEl.querySelectorAll("[data-cf-chip]").forEach((x) => x.classList.toggle("activo", x === ch));
        pintarBasesD1();
      }));
      pintarBasesD1();
    }

    const cargarCloudflare = async (manual = false) => {
      const btn = $("#cf-refrescar");
      if (manual && btn) { btn.disabled = true; btn.textContent = "⏳ Sincronizando…"; }
      try {
        const cf = await api("inquilinos/cloudflare/estado");
        pintarCloudflare(cf);
        if (manual) aviso(cf.configurado && cf.ok ? "Estado de Cloudflare sincronizado ✅" : "Configura tu API Token abajo para conectar con Cloudflare.");
      } catch (e) {
        if (manual) aviso(e.message);
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = "🔄 Sincronizar Cloudflare"; }
      }
    };
    cargarCloudflare(false);
    $("#cf-refrescar")?.addEventListener("click", () => cargarCloudflare(true));
    $("#cf-sync-bindings")?.addEventListener("click", async () => {
      const btn = $("#cf-sync-bindings");
      if (btn) { btn.disabled = true; btn.textContent = "⏳ Sincronizando bindings…"; }
      try {
        const res = await api("inquilinos/cloudflare/sincronizar-bindings", "POST", {});
        aviso(res.resultado?.mensaje || res.mensaje || "Bindings nativos sincronizados ✅");
        if (res.estado) pintarCloudflare(res.estado);
        else await cargarCloudflare(false);
      } catch (e) {
        aviso(e.message);
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = "⚡ Sincronizar Bindings Nativos ahora"; }
      }
    });
    $("#cf-ver-snapshots-bindings")?.addEventListener("click", async () => {
      const box = $("#cf-snapshots-box");
      if (!box) return;
      box.hidden = false;
      box.innerHTML = `<p class="suave">Cargando respaldos previos de bindings…</p>`;
      try {
        const res = await api("inquilinos/cloudflare/bindings-snapshots");
        const snaps = res.snapshots || [];
        if (!snaps.length) {
          box.innerHTML = `<div class="reng-cab"><strong>⏪ Respaldos de Bindings D1</strong><button type="button" class="boton chico contorno" id="cf-snap-cerrar">✕ Cerrar</button></div>
            <p class="suave" style="margin:6px 0">Todavía no hay respaldos previos guardados. Se creará uno automáticamente antes del próximo PATCH de bindings.</p>`;
          $("#cf-snap-cerrar")?.addEventListener("click", () => { box.hidden = true; });
          return;
        }
        box.innerHTML = `
          <div class="reng-cab">
            <strong>⏪ Respaldos previos de Bindings D1 (${snaps.length})</strong>
            <button type="button" class="boton chico contorno" id="cf-snap-cerrar">✕ Cerrar</button>
          </div>
          <p class="suave" style="margin:6px 0">Antes de cada PATCH a Cloudflare se guarda una copia de seguridad de los bindings (sin secretos). Si un cambio parcial fallara, puedes revertir al estado previo.</p>
          <form id="cf-revertir-bindings-form">
            <label for="cf-snap-sel">Snapshot a restaurar</label>
            <select id="cf-snap-sel" name="snapshot_id">${snaps.map((s) => `<option value="${esc(s.id)}">${esc(s.creado_en.slice(0, 19).replace("T", " "))} · ${esc(s.motivo)} · D1: ${esc((s.d1_bindings || []).join(", "))}</option>`).join("")}</select>
            ${campo("cf_snap_clave", "🔑 Contraseña de Súper Admin para confirmar reversión", "", "password", 'required autocomplete="current-password"')}
            ${ERROR}
            <button type="submit" class="boton chico rojo">⏪ Revertir Bindings al snapshot seleccionado</button>
          </form>`;
        $("#cf-snap-cerrar")?.addEventListener("click", () => { box.hidden = true; });
        enviar($("#cf-revertir-bindings-form"), async (v) => {
          const rev = await api("inquilinos/cloudflare/bindings-revertir", "POST", {
            snapshot_id: v.snapshot_id,
            clave: v.cf_snap_clave,
          });
          aviso(rev.resultado?.mensaje || "Bindings revertidos correctamente ✅");
          if (rev.estado) pintarCloudflare(rev.estado);
          box.hidden = true;
        });
      } catch (e) {
        box.innerHTML = `<p class="error">${esc(e.message)}</p>`;
      }
    });
    $("#cf-generar-toml")?.addEventListener("click", async () => {
      const box = $("#cf-toml-box");
      if (!box) return;
      box.hidden = false;
      box.innerHTML = `<p class="suave">Generando configuración de Bindings Nativos D1…</p>`;
      try {
        const res = await api("inquilinos/cloudflare/wrangler-toml");
        box.innerHTML = `
          <div class="reng-cab">
            <strong>⚡ wrangler.toml con Bindings Nativos D1 (${res.bindings_con_uuid} base(s) D1 activa(s))</strong>
            <button type="button" class="boton chico contorno" id="cf-toml-cerrar">✕ Cerrar</button>
          </div>
          <p class="suave" style="margin:6px 0">En el Plan Pro con muchas empresas simultáneas, pegar estos bloques <code>[[d1_databases]]</code> en tu archivo <code>wrangler.toml</code> de GitHub conecta cada base D1 por canal nativo interno de Cloudflare (~1 ms) sin consumir el límite de 1.200 req/5min de la API REST.</p>
          <textarea id="cf-toml-txt" rows="10" readonly style="font-family:monospace;font-size:12px;width:100%;margin-bottom:8px">${esc(res.toml)}</textarea>
          <div class="dos-botones">
            <button type="button" class="boton chico azul" id="cf-toml-copiar">📋 Copiar wrangler.toml</button>
            <button type="button" class="boton chico verde" id="cf-toml-descargar">⬇️ Descargar wrangler.toml</button>
          </div>`;
        $("#cf-toml-cerrar")?.addEventListener("click", () => { box.hidden = true; });
        $("#cf-toml-copiar")?.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(res.toml);
            aviso("wrangler.toml copiado al portapapeles ✅");
          } catch {
            $("#cf-toml-txt")?.select();
            aviso("Selecciona y copia el texto ✅");
          }
        });
        $("#cf-toml-descargar")?.addEventListener("click", () => {
          const blob = new Blob([res.toml], { type: "text/plain;charset=utf-8" });
          const a = document.createElement("a");
          a.href = URL.createObjectURL(blob);
          a.download = "wrangler.toml";
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 5000);
          aviso("Archivo wrangler.toml descargado ✅");
        });
      } catch (e) {
        box.innerHTML = `<p class="error">${esc(e.message)}</p>`;
      }
    });
    if ($("#cf-config-form")) {
      enviar($("#cf-config-form"), async (d) => {
        const r = await api("inquilinos/cloudflare/config", "POST", d);
        $("#api_token").value = "";
        $("#cf-config-form input[name='clave']").value = "";
        if (d.plan_d1 === "PRO_5USD" || d.plan_d1 === "GRATIS") {
          estado.modo_plan_free = d.plan_d1 !== "PRO_5USD";
        }
        pintarCloudflare(r);
        aviso(r.configurado && r.ok ? "API de Cloudflare conectada y cifrada ✅" : "Datos guardados; verifica el Token o Account ID.");
      });
    }
    return;
  }

  // 4b) Subvista: DESPLIEGUES Y BUILDS CLOUDFLARE (#/inquilinos/builds) + MODO MANTENIMIENTO DESPLIEGUE
  if (subvista === "builds") {
    raiz.innerHTML = `
      ${barraVolverInq("🚀 Despliegues y Builds")}
      <section class="tarjeta" id="mant-despliegue-card">
        <div class="reng-cab">
          <h2>🛠️ Modo Mantenimiento para Despliegues</h2>
          <span class="insignia gris" id="mant-badge">Consultando…</span>
        </div>
        <p class="suave">Activa este interruptor <b>antes de subir un push a GitHub</b> cuando haya cambios de código o leyes SENIAT. Cierra la sesión de todos los usuarios de todas las empresas (<b>excepto la tuya de Súper Admin</b>), los envía a la portada con aviso de actualización y bloquea operaciones hasta que verifiques el despliegue OK y reabras las sesiones.</p>
        <div class="mant-pasos" id="mant-pasos-box">
          <div class="mant-paso" data-paso="1"><span>1️⃣ 🔒</span><strong>Sesiones cerradas</strong></div>
          <div class="mant-paso" data-paso="2"><span>2️⃣ 🚀</span><strong>Despliegue realizándose</strong></div>
          <div class="mant-paso" data-paso="3"><span>3️⃣ ✅</span><strong>Despliegue verificado OK</strong></div>
          <div class="mant-paso" data-paso="4"><span>4️⃣ 🟢</span><strong>Sesiones listas para usar</strong></div>
        </div>
        <div id="mant-despliegue-zona"><p class="suave">Cargando estado de mantenimiento…</p></div>
        <div id="mant-logs-despliegue" style="margin-top:12px"></div>
      </section>

      <section class="tarjeta" id="builds-card">
        <div class="reng-cab">
          <h2>🚀 Control de Compilaciones y Despliegues (Cloudflare)</h2>
          <span class="insignia gris" id="builds-badge">Consultando…</span>
        </div>
        <p class="suave">Revisa en vivo si las compilaciones desde GitHub terminaron en <b>Listo</b> o presentaron algún error, inspecciona el log exacto y relanza un build o restaura una versión estable anterior (<i>Rollback</i>).</p>
        <p class="pista" style="margin-bottom:8px">💡 <b>Buenas prácticas GitHub → Cloudflare:</b> sube tus cambios siempre a la rama <code>main</code> (sin tildes ni espacios en nombres de ramas) y mantén desactivada la opción <i>«Builds for non-production branches»</i> en Cloudflare Workers para evitar builds fallidos en 0s de ramas secundarias.</p>
        <div class="dos-botones" style="margin-top:8px">
          <button type="button" class="boton chico contorno-azul" id="builds-refrescar">🔄 Actualizar estado</button>
          <button type="button" class="boton chico verde" id="builds-abrir-reintentar">▶️ Relanzar compilación</button>
        </div>
        <form id="builds-reintentar-form" class="tarjeta" hidden style="margin-top:10px;border:1px solid #1A73E8">
          <h3 style="margin-top:0">▶️ Relanzar compilación en Cloudflare</h3>
          <p class="suave">Ejecuta manualmente el trigger conectado a GitHub para volver a compilar y publicar tu rama principal.</p>
          <div id="builds-trigger-box"></div>
          <label class="opcion"><input type="checkbox" name="purgar_cache"> 🧹 Limpiar caché de compilación antes de construir</label>
          ${campo("clave", "🔒 Tu contraseña de Súper Admin", "", "password", 'required autocomplete="current-password"')}
          ${ERROR}
          <div class="dos-botones">
            <button type="submit" class="boton chico">▶️ Confirmar y compilar</button>
            <button type="button" class="boton chico contorno" id="builds-cancel-reintentar">Cancelar</button>
          </div>
        </form>
        <div id="builds-resumen" style="margin-top:12px"><p class="suave">Consultando Workers Builds y Deployments en Cloudflare…</p></div>
      </section>
      <section class="tarjeta" id="builds-logs-card" hidden>
        <div class="reng-cab">
          <h2 id="builds-log-titulo">🧾 Log de compilación</h2>
          <button type="button" class="boton chico contorno" id="builds-log-cerrar">Cerrar</button>
        </div>
        <div id="builds-log-diag"></div>
        <pre id="builds-log-pre" style="background:#0f172a;color:#e2e8f0;padding:12px;border-radius:10px;overflow:auto;max-height:360px;font-size:12px;line-height:1.45;white-space:pre-wrap;word-break:break-word"></pre>
      </section>`;

    $("#volver-inq").addEventListener("click", () => (location.hash = "#/inquilinos"));
    const formReintentar = $("#builds-reintentar-form");
    let triggersActuales = [];
    $("#builds-abrir-reintentar")?.addEventListener("click", () => {
      if (formReintentar) formReintentar.hidden = !formReintentar.hidden;
    });
    $("#builds-cancel-reintentar")?.addEventListener("click", () => {
      if (formReintentar) formReintentar.hidden = true;
    });
    $("#builds-log-cerrar")?.addEventListener("click", () => {
      const cLog = $("#builds-logs-card");
      if (cLog) cLog.hidden = true;
    });

    const fmtFechaIso = (s) => {
      if (!s) return "—";
      const d = new Date(s);
      if (Number.isNaN(d.getTime())) return String(s);
      return d.toLocaleString("es-VE", { timeZone: "America/Caracas", dateStyle: "short", timeStyle: "short" });
    };

    const pintarEstadoMantenimiento = (mant, logsDesp = []) => {
      const badge = $("#mant-badge"), zona = $("#mant-despliegue-zona"), pasosBox = $("#mant-pasos-box"), logsBox = $("#mant-logs-despliegue");
      if (!badge || !zona) return;
      const activo = Boolean(mant?.activo);
      const etapa = mant?.etapa || "NORMAL";
      estado.mantenimiento_despliegue = mant || { activo: false, etapa: "NORMAL" };

      const pasoActivo = !activo
        ? 4
        : etapa === "VERIFICADO_OK"
          ? 3
          : etapa === "DESPLEGANDO"
            ? 2
            : 1;
      pasosBox?.querySelectorAll("[data-paso]").forEach((el) => {
        const n = Number(el.dataset.paso || 0);
        el.classList.remove("hecho", "actual");
        if (!activo) {
          if (n === 4) el.classList.add("hecho");
        } else if (n < pasoActivo) {
          el.classList.add("hecho");
        } else if (n === pasoActivo) {
          el.classList.add("actual");
        }
      });

      if (activo) {
        badge.textContent = etapa === "VERIFICADO_OK"
          ? "✅ DESPLIEGUE OK · LISTO PARA REABRIR"
          : etapa === "DESPLEGANDO"
            ? "🚀 DESPLIEGUE EN CURSO"
            : "🔒 SESIONES CERRADAS";
        badge.className = `insignia ${etapa === "VERIFICADO_OK" ? "verde" : "rojo"}`;
        zona.innerHTML = `
          <div class="aviso-anulado" style="margin-bottom:10px">
            <b>🔒 Modo Mantenimiento ACTIVO desde ${esc(fmtFechaIso(mant.activado_en))}</b><br>
            Sesiones cerradas: <b>${Number(mant.sesiones_cerradas_total || 0)}</b> en <b>${Number(mant.empresas_cerradas || 0)}</b> empresa(s). Solo tu cuenta Súper Admin puede operar.<br>
            <small>Aviso visible a usuarios: «${esc(mant.mensaje || "")}»</small>
          </div>
          <div class="dos-botones" style="margin-bottom:10px">
            <button type="button" class="boton chico contorno-azul" id="mant-marcar-desp">🚀 Marcar: Despliegue realizándose</button>
            <button type="button" class="boton chico contorno-azul" id="mant-marcar-ok">✅ Marcar: Despliegue OK</button>
          </div>
          <form id="mant-desactivar-form" class="tarjeta" style="border:1.5px solid #10b981;margin-bottom:0">
            <h3 style="margin-top:0">🔓 Finalizar mantenimiento y reabrir sesiones</h3>
            <p class="suave">Una vez que el último build en Cloudflare figure como <b>✅ Listo</b>, reabre el sistema para todos los clientes.</p>
            <label class="opcion"><input type="checkbox" name="sincronizar_bindings" checked> ⚡ Sincronizar Bindings Nativos D1 en Cloudflare automáticamente al reabrir</label>
            ${campo("mant_clave_off", "🔒 Tu contraseña de Súper Admin", "", "password", 'required autocomplete="current-password"')}
            ${ERROR}
            <button type="submit" class="boton verde">🟢 FINALIZAR MANTENIMIENTO Y REABRIR SESIONES</button>
          </form>`;
        $("#mant-marcar-desp")?.addEventListener("click", async () => {
          try {
            const r = await api("inquilinos/mantenimiento/despliegue/etapa", "POST", { etapa: "DESPLEGANDO" });
            aviso("Etapa actualizada: Despliegue realizándose 🚀");
            pintarEstadoMantenimiento(r.estado || r.mantenimiento, logsDesp);
          } catch (e) { aviso(e.message); }
        });
        $("#mant-marcar-ok")?.addEventListener("click", async () => {
          try {
            const r = await api("inquilinos/mantenimiento/despliegue/etapa", "POST", { etapa: "VERIFICADO_OK" });
            aviso("Etapa actualizada: Despliegue verificado OK ✅");
            pintarEstadoMantenimiento(r.estado || r.mantenimiento, logsDesp);
          } catch (e) { aviso(e.message); }
        });
        enviar($("#mant-desactivar-form"), async (d) => {
          const r = await api("inquilinos/mantenimiento/despliegue/desactivar", "POST", {
            clave: d.mant_clave_off,
            sincronizar_bindings: Boolean($("#mant-desactivar-form [name='sincronizar_bindings']")?.checked),
          });
          aviso("Sesiones listas para usar ✅ Sistema reabierto para todos los clientes.");
          pintarEstadoMantenimiento(r.estado || r.mantenimiento, r.logs_despliegue || logsDesp);
          await cargarBuilds(false);
        });
      } else {
        badge.textContent = "🟢 SESIONES LISTAS PARA USAR";
        badge.className = "insignia verde";
        zona.innerHTML = `
          <button type="button" class="boton rojo" id="mant-abrir-activar">🔒 Activar Modo Mantenimiento (Cerrar sesiones y preparar despliegue)</button>
          <form id="mant-activar-form" class="tarjeta" hidden style="margin-top:10px;border:1.5px solid #dc2626">
            <h3 style="margin-top:0">🔒 Confirmar cierre temporal de sesiones</h3>
            <p class="suave">Esta acción cerrará inmediatamente las sesiones de todos los usuarios de todas las empresas (excepto tú) y los redirigirá a la portada mientras subes y verificas la actualización.</p>
            ${campo("mant_mensaje", "📢 Aviso visible a los usuarios en la portada", "Estamos actualizando FacturaYa Venezuela para mejorar el servicio. Por seguridad, las sesiones fueron cerradas temporalmente; podrás ingresar en unos minutos.", "text", 'maxlength="240"')}
            ${campo("mant_clave_on", "🔒 Tu contraseña de Súper Admin", "", "password", 'required autocomplete="current-password"')}
            <label class="opcion"><input type="checkbox" id="mant-confirmo" required> ☑️ Confirmo cerrar todas las sesiones de clientes para realizar un despliegue seguro.</label>
            ${ERROR}
            <div class="dos-botones">
              <button type="submit" class="boton rojo">🔒 Cerrar sesiones ahora</button>
              <button type="button" class="boton contorno" id="mant-cancel-activar">Cancelar</button>
            </div>
          </form>`;
        $("#mant-abrir-activar")?.addEventListener("click", () => {
          const f = $("#mant-activar-form");
          if (f) f.hidden = !f.hidden;
        });
        $("#mant-cancel-activar")?.addEventListener("click", () => {
          const f = $("#mant-activar-form");
          if (f) f.hidden = true;
        });
        enviar($("#mant-activar-form"), async (d) => {
          const r = await api("inquilinos/mantenimiento/despliegue/activar", "POST", {
            clave: d.mant_clave_on,
            mensaje: d.mant_mensaje,
          });
          aviso(`Modo mantenimiento activado: ${r.sesiones_cerradas} sesión(es) cerrada(s) 🔒`);
          pintarEstadoMantenimiento(r.estado || r.mantenimiento, r.logs_despliegue || logsDesp);
          await cargarBuilds(false);
        });
      }

      if (logsBox) {
        logsBox.innerHTML = logsDesp.length
          ? `<details>
              <summary style="cursor:pointer;font-weight:600;color:#1A73E8">📜 Historial de ventanas de despliegue (${logsDesp.length})</summary>
              <div class="lista" style="margin-top:8px">
                ${logsDesp.map((l) => `<div class="reng">
                  <div class="reng-cab">
                    <strong>${l.tipo === "DESPLIEGUE_INICIO" ? "🔒 Cierre de sesiones" : l.tipo === "DESPLIEGUE_FIN" ? "🟢 Sesiones reabiertas" : "⚡ Bindings Nativos"}</strong>
                    <span class="insignia ${l.estado === "OK" ? "verde" : l.estado === "ADVERTENCIA" ? "ambar" : "rojo"}">${esc(l.estado)}</span>
                  </div>
                  <small class="suave">${esc(l.resumen)}<br>${esc(fmtFechaIso(l.iniciado_en || l.finalizado_en))} · ${Number(l.duracion_ms || 0)} ms</small>
                </div>`).join("")}
              </div>
            </details>`
          : "";
      }
    };

    const abrirLog = async (buildUuid, etiqueta) => {
      const card = $("#builds-logs-card"), pre = $("#builds-log-pre"), diagBox = $("#builds-log-diag"), tit = $("#builds-log-titulo");
      if (!card || !pre) return;
      card.hidden = false;
      if (tit) tit.textContent = `🧾 Log · ${etiqueta || buildUuid.slice(0, 8)}`;
      if (diagBox) diagBox.innerHTML = "";
      pre.textContent = "Descargando log desde Cloudflare…";
      card.scrollIntoView({ behavior: "smooth", block: "nearest" });
      try {
        const res = await api(`inquilinos/cloudflare/builds/${encodeURIComponent(buildUuid)}/logs`);
        if (res.diagnostico && diagBox) {
          diagBox.innerHTML = `<div class="aviso-anulado" style="margin-bottom:10px">
            <b>⚠️ Diagnóstico detectado (${esc(res.diagnostico.codigo)}):</b> ${esc(res.diagnostico.resumen)}<br>
            <small><b>Cómo resolverlo:</b> ${esc(res.diagnostico.sugerencia)}</small>
          </div>`;
        }
        pre.textContent = res.texto || "(El log de esta compilación está vacío o ya expiró tras 90 días.)";
      } catch (e) {
        pre.textContent = `Error consultando log: ${e.message}`;
      }
    };

    const pintarBuilds = (dataCf) => {
      if (dataCf.mantenimiento !== undefined) {
        pintarEstadoMantenimiento(dataCf.mantenimiento, dataCf.logs_despliegue || []);
      }
      const badge = $("#builds-badge"), box = $("#builds-resumen"), trigBox = $("#builds-trigger-box"), btnRetry = $("#builds-abrir-reintentar");
      if (!badge || !box) return;
      if (btnRetry) btnRetry.hidden = !dataCf.configurado;
      if (!dataCf.configurado) {
        if (formReintentar) formReintentar.hidden = true;
        badge.textContent = "⚪ SIN CONECTAR";
        badge.className = "insignia gris";
        box.innerHTML = `<p class="suave">${esc(dataCf.aviso_api || "Conecta tu API Token de Cloudflare para monitorear compilaciones.")}</p>
          <button type="button" class="boton chico" id="builds-ir-cf">☁️ Conectar API Token de Cloudflare</button>`;
        $("#builds-ir-cf")?.addEventListener("click", () => (location.hash = "#/inquilinos/cloudflare"));
        return;
      }
      if (!dataCf.ok && dataCf.error_api) {
        badge.textContent = "🔴 ERROR PERMISOS";
        badge.className = "insignia rojo";
        box.innerHTML = `<p class="error">${esc(dataCf.error_api)}</p>
          <button type="button" class="boton chico contorno-azul" id="builds-ir-cf">☁️ Revisar Token en Cloudflare D1</button>`;
        $("#builds-ir-cf")?.addEventListener("click", () => (location.hash = "#/inquilinos/cloudflare"));
        return;
      }

      const estMap = {
        SANO: { texto: "🟢 PRODUCCIÓN SANA", cls: "verde" },
        ERROR_BUILD: { texto: "🔴 ÚLTIMO BUILD FALLÓ", cls: "rojo" },
        COMPILANDO: { texto: "🟡 COMPILANDO AHORA", cls: "ambar" },
        SIN_BUILDS: { texto: "🔵 SIN BUILDS RECIENTES", cls: "azul" },
      };
      const est = estMap[dataCf.estado_general] || estMap.SIN_BUILDS;
      badge.textContent = est.texto;
      badge.className = `insignia ${est.cls}`;

      const trigs = dataCf.triggers || [];
      triggersActuales = trigs;
      if (trigBox) {
        trigBox.innerHTML = trigs.length
          ? `<label for="builds-trig-sel">Rama / Trigger conectado</label>
             <select id="builds-trig-sel" name="trigger_uuid">
               ${trigs.map((t) => `<option value="${esc(t.trigger_uuid)}" data-branch="${esc(t.branch || "main")}">${esc(t.trigger_name)} (rama: ${esc(t.branch || "main")})</option>`).join("")}
             </select>`
          : `<p class="suave">No se detectó un trigger de compilación automático en este Worker.</p>`;
      }

      const advHtml = (dataCf.advertencias || []).length
        ? `<div class="aviso-anulado" style="margin-bottom:10px">${dataCf.advertencias.map((w) => esc(w)).join("<br>")}</div>`
        : "";

      const buildsHtml = (dataCf.builds || []).length
        ? dataCf.builds.map((b) => {
            const rawEst = `${b.status} ${b.build_outcome}`.toLowerCase();
            const esOk = /success|succeed/.test(rawEst) && !/fail|error/.test(rawEst);
            const esErr = /fail|error|cancel/.test(rawEst);
            const insCls = esOk ? "verde" : esErr ? "rojo" : "ambar";
            const insTxt = esOk ? "✅ Listo" : esErr ? "❌ Erróneo" : "⏳ En curso";
            const durTxt = b.duracion_seg != null ? ` · ${b.duracion_seg}s` : "";
            return `<div class="reng">
              <div class="reng-cab">
                <strong>${esc(b.commit_message || "Compilación manual / Git")}</strong>
                <span class="insignia ${insCls}">${insTxt}${esc(durTxt)}</span>
              </div>
              <small class="suave">
                Rama: <b>${esc(b.branch || "main")}</b>${b.commit_hash ? ` · Commit: <code>${esc(b.commit_hash)}</code>` : ""}
                · Fecha: ${esc(fmtFechaIso(b.created_on))}${b.author ? ` · Por: ${esc(b.author)}` : ""}
              </small>
              <div style="margin-top:6px">
                <button type="button" class="boton chico contorno-azul" data-ver-log="${esc(b.build_uuid)}" data-log-etq="${esc(b.commit_hash || b.branch)}">🔍 Ver log${esErr ? " del error" : ""}</button>
              </div>
            </div>`;
          }).join("")
        : `<p class="suave">No hay compilaciones recientes registradas para <b>${esc(dataCf.worker_name)}</b>.</p>`;

      const depsHtml = (dataCf.deployments || []).length
        ? dataCf.deployments.map((d) => {
            const shortVer = (d.version_id || d.id || "").slice(0, 8);
            return `<div class="reng">
              <div class="reng-cab">
                <strong>${d.activa ? "🟢 Activa" : "🕘 Anterior"} · <code>${esc(shortVer)}</code> ${d.mensaje ? `· ${esc(d.mensaje)}` : ""}</strong>
                <span class="insignia ${d.activa ? "verde" : "gris"}">${d.activa ? `100% tráfico` : "Historial"}</span>
              </div>
              <small class="suave">Fecha: ${esc(fmtFechaIso(d.created_on))} · Origen: ${esc(d.source || "api")}${d.author_email ? ` · ${esc(d.author_email)}` : ""}</small>
              ${!d.activa && d.version_id
                ? `<div style="margin-top:6px">
                     <button type="button" class="boton chico contorno" data-abrir-rb="${esc(d.version_id)}">⏪ Restaurar esta versión (Rollback)</button>
                   </div>
                   <form class="tarjeta" id="rb-form-${esc(d.version_id)}" data-rb-form="${esc(d.version_id)}" hidden style="margin-top:8px;border:1px solid #d93025">
                     <small class="suave" style="display:block;margin-bottom:8px">Devolverá el <b>100% del tráfico</b> de producción a la versión <code>${esc(shortVer)}</code>.</small>
                     <input type="text" name="motivo" value="Rollback desde FacturaYa Control" placeholder="Motivo del rollback" aria-label="Motivo del rollback" maxlength="120" style="margin-bottom:8px">
                     <input type="password" name="clave" placeholder="🔒 Contraseña de Súper Admin" aria-label="Contraseña de Súper Admin" required autocomplete="current-password">
                     <div class="dos-botones">
                       <button type="submit" class="boton chico rojo">⏪ Confirmar</button>
                       <button type="button" class="boton chico contorno" data-cancel-rb="${esc(d.version_id)}">Cancelar</button>
                     </div>
                   </form>`
                : ""}
            </div>`;
          }).join("")
        : `<p class="suave">Sin historial de despliegues disponible.</p>`;

      box.innerHTML = `${advHtml}
        <h3>🔨 Compilaciones recientes (Workers Builds)</h3>
        <div class="lista" style="margin-bottom:14px">${buildsHtml}</div>
        <h3>📦 Versiones desplegadas y Rollback rápido</h3>
        <div class="lista">${depsHtml}</div>`;

      box.querySelectorAll("[data-ver-log]").forEach((btn) =>
        btn.addEventListener("click", () => abrirLog(btn.dataset.verLog, btn.dataset.logEtq))
      );
      box.querySelectorAll("[data-abrir-rb]").forEach((btn) =>
        btn.addEventListener("click", () => {
          const f = document.getElementById(`rb-form-${btn.dataset.abrirRb}`);
          if (f) f.hidden = !f.hidden;
        })
      );
      box.querySelectorAll("[data-cancel-rb]").forEach((btn) =>
        btn.addEventListener("click", () => {
          const f = document.getElementById(`rb-form-${btn.dataset.cancelRb}`);
          if (f) f.hidden = true;
        })
      );
      box.querySelectorAll("[data-rb-form]").forEach((f) =>
        f.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const fd = new FormData(f);
          const version_id = f.dataset.rbForm;
          const motivo = String(fd.get("motivo") || "");
          const clave = String(fd.get("clave") || "");
          try {
            const r = await api("inquilinos/cloudflare/rollback", "POST", { version_id, motivo, clave });
            aviso("Rollback aplicado en Cloudflare ✅");
            if (r.estado) pintarBuilds(r.estado);
          } catch (e) {
            aviso(e.message);
          }
        })
      );
    };

    const cargarBuilds = async (manual = false) => {
      const btn = $("#builds-refrescar");
      if (manual && btn) { btn.disabled = true; btn.textContent = "⏳ Actualizando…"; }
      try {
        const res = await api("inquilinos/cloudflare/builds");
        pintarBuilds(res);
        if (manual) aviso(res.configurado ? "Estado de compilaciones actualizado ✅" : "Estado de mantenimiento actualizado ✅");
      } catch (e) {
        if (manual) aviso(e.message);
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = "🔄 Actualizar estado"; }
      }
    };
    cargarBuilds(false);
    $("#builds-refrescar")?.addEventListener("click", () => cargarBuilds(true));
    if (formReintentar) {
      enviar(formReintentar, async (d) => {
        const trigObj = triggersActuales.find((t) => t.trigger_uuid === d.trigger_uuid) || triggersActuales[0];
        const r = await api("inquilinos/cloudflare/builds/reintentar", "POST", {
          trigger_uuid: d.trigger_uuid || "",
          branch: trigObj?.branch || "main",
          purgar_cache: Boolean(formReintentar.querySelector('[name="purgar_cache"]')?.checked),
          clave: d.clave,
        });
        formReintentar.hidden = true;
        const cl = formReintentar.querySelector('[name="clave"]');
        if (cl) cl.value = "";
        aviso("Compilación relanzada en Cloudflare ✅");
        if (r.estado) pintarBuilds(r.estado);
      });
    }
    return;
  }

  // 4c) Subvista: MANTENIMIENTO NOCTURNO AUTOMÁTICO (#/inquilinos/mantenimiento)
  if (subvista === "mantenimiento") {
    raiz.innerHTML = `
      ${barraVolverInq("🌙 Mantenimiento Nocturno")}
      <section class="tarjeta" id="mant-nocturno-card">
        <div class="reng-cab">
          <h2>🌙 Mantenimiento Automático Nocturno (2:00–3:58 AM VET)</h2>
          <span class="insignia gris" id="mn-horario-badge">Consultando…</span>
        </div>
        <p class="suave">Protección operativa garantizada: entre <b>6:00 AM y 9:00 PM (hora Venezuela)</b> el sistema mantiene <b>silencio total</b> (cero respaldos R2, cero escaneos PRAGMA ni cierres pesados) para no afectar a ningún cajero. En la madrugada procesa <b>empresa por empresa cada 2 min (<code>*/2 6-7 * * *</code>)</b> en Plan Free sin saturar la CPU ni las consultas D1.</p>
        <div id="mn-resumen"><p class="suave">Cargando estado y bitácora…</p></div>
        <div class="dos-botones" style="margin-top:10px">
          <button type="button" class="boton chico verde" id="mn-ejecutar-ahora">▶️ Ejecutar mantenimiento ahora</button>
          <button type="button" class="boton chico contorno-azul" id="mn-refrescar">🔄 Actualizar bitácora</button>
        </div>
        <div style="margin-top:12px">
          <label for="mn-correo-modo">✉️ Reporte por correo al Súper Admin</label>
          <select id="mn-correo-modo">
            <option value="SOLO_ALERTAS">Solo si hay alertas o errores (Recomendado)</option>
            <option value="SIEMPRE">Enviar resumen diario todas las madrugadas</option>
            <option value="DESACTIVADO">No enviar correos (solo guardar logs en panel)</option>
          </select>
        </div>
      </section>
      <section class="tarjeta" id="mn-checklist-card">
        <div class="reng-cab">
          <h2>✅ Checklist de Empresas (Hoy)</h2>
          <span class="insignia gris" id="mn-checklist-badge">Cargando…</span>
        </div>
        <p class="suave" id="mn-checklist-meta">Verificando turno y avance por empresa…</p>
        <div id="mn-checklist-lista" class="lista"><p class="suave">Cargando empresas…</p></div>
      </section>
      <section class="tarjeta">
        <h2>📜 Historial de Ejecuciones y Logs</h2>
        <div id="mn-logs" class="lista"><p class="suave">Cargando registros…</p></div>
      </section>`;

    $("#volver-inq").addEventListener("click", () => (location.hash = "#/inquilinos"));

    const pintarMantenimientoNocturno = (res) => {
      const badge = $("#mn-horario-badge"), resBox = $("#mn-resumen"), logsBox = $("#mn-logs"), selCorreo = $("#mn-correo-modo");
      const checkBadge = $("#mn-checklist-badge"), checkMeta = $("#mn-checklist-meta"), checkLista = $("#mn-checklist-lista");
      if (badge) {
        const esDiurno = Boolean(res.horario_diurno_vet);
        const horaTxt = typeof res.hora_caracas === "number" ? `${String(res.hora_caracas).padStart(2, "0")}:00` : String(res.hora_caracas || "");
        badge.textContent = esDiurno
          ? `☀️ ${horaTxt} VET · Silencio diurno activo`
          : `🌙 ${horaTxt} VET · Ventana nocturna`;
        badge.className = `insignia ${esDiurno ? "verde" : "azul"}`;
      }
      const modoCorreo = res.mantenimiento?.correo_resumen_modo || res.correo_resumen_modo;
      if (selCorreo && modoCorreo) selCorreo.value = modoCorreo;

      const chk = res.checklist;
      if (chk && checkBadge && checkMeta && checkLista) {
        const todoOk = chk.total > 0 && chk.pendientes === 0 && chk.con_alerta === 0;
        checkBadge.textContent = `${chk.completadas}/${chk.total} listas`;
        checkBadge.className = `insignia ${todoOk ? "verde" : chk.con_alerta > 0 ? "ambar" : "azul"}`;
        checkMeta.innerHTML = `Fecha Caracas: <b>${esc(chk.fecha)}</b> · Modalidad: <b>${chk.modo_plan_free ? "Plan Free (1 empresa por turno cada 2 min · */2 6-7 * * *)" : `Plan Paid (${chk.lote_por_turno} empresas por turno)`}</b>${chk.pendientes > 0 ? ` · <b>${chk.pendientes} pendiente(s)</b>` : " · <b>Jornada completada ✅</b>"}`;
        checkLista.innerHTML = (chk.empresas || []).length
          ? chk.empresas.map((emp) => {
              const estColor = emp.estado === "OK" ? "verde" : emp.estado === "PENDIENTE" ? "gris" : emp.estado === "ALERTA" ? "ambar" : "rojo";
              const estTxt = emp.estado === "OK" ? "✅ Lista" : emp.estado === "PENDIENTE" ? "⏳ Pendiente" : emp.estado === "ALERTA" ? "⚠️ Alerta" : "❌ Error";
              const r2Txt = emp.respaldo_r2_ok ? "☁️ Respaldo R2 hoy" : emp.ultimo_respaldo_r2 ? `Último R2: ${emp.ultimo_respaldo_r2}` : "Sin respaldo R2 registrado";
              return `<div class="reng">
                <div class="reng-cab">
                  <strong>${esc(emp.nombre)} <small class="suave">(${esc(emp.codigo)})</small></strong>
                  <span class="insignia ${estColor}">${estTxt}</span>
                </div>
                <small class="suave">${esc(emp.resumen)}${emp.hora_vet ? ` · ${esc(emp.hora_vet)}` : ""} · ${esc(r2Txt)}</small>
              </div>`;
            }).join("")
          : `<p class="suave">No hay empresas registradas aún.</p>`;
      }

      const logs = res.logs || [];
      const ultimoNocturno = logs.find((l) => l.tipo === "NOCTURNO_AUTO" || l.tipo === "NOCTURNO_MANUAL");
      if (resBox) {
        resBox.innerHTML = ultimoNocturno
          ? `<div class="reng">
              <div class="reng-cab">
                <strong>Último mantenimiento (${ultimoNocturno.tipo === "NOCTURNO_AUTO" ? "Automático 2:00 AM" : "Manual"})</strong>
                <span class="insignia ${ultimoNocturno.estado === "OK" ? "verde" : ultimoNocturno.estado === "ADVERTENCIA" ? "ambar" : "rojo"}">${esc(ultimoNocturno.estado)}</span>
              </div>
              <small class="suave">${esc(ultimoNocturno.resumen)}<br>Fecha: ${esc(fechaLocal(ultimoNocturno.iniciado_en || ultimoNocturno.finalizado_en))} · Duración: ${Number(ultimoNocturno.duracion_ms || 0)} ms</small>
            </div>`
          : `<p class="suave">Aún no se ha registrado ninguna corrida nocturna. Se ejecutará automáticamente a las 2:00 AM VET o puedes probarla ahora con el botón inferior.</p>`;
      }

      if (logsBox) {
        logsBox.innerHTML = logs.length
          ? logs.map((l) => {
              const etqTipo = {
                NOCTURNO_AUTO: "🌙 Mantenimiento 2:00 AM",
                NOCTURNO_MANUAL: "🛠️ Mantenimiento Manual",
                DESPLIEGUE_INICIO: "🔒 Despliegue: Sesiones cerradas",
                DESPLIEGUE_FIN: "🟢 Despliegue: Sesiones reabiertas",
                BINDINGS_SYNC: "⚡ Sync Bindings Nativos",
              }[l.tipo] || l.tipo;
              const detItems = [];
              if (Number(l.empresas_revisadas || 0) > 0) detItems.push(`BD auditadas: ${l.empresas_sanas}/${l.empresas_revisadas} sanas`);
              if (Number(l.bindings_sanados || 0) > 0) detItems.push(`Bindings nativos enlazados: ${l.bindings_sanados}`);
              if (Number(l.respaldos_ok || 0) > 0) detItems.push(`Respaldos R2: ${l.respaldos_ok} OK`);
              if (Number(l.sesiones_purgadas || 0) > 0) detItems.push(`Sesiones purgadas: ${l.sesiones_purgadas}`);
              if (Number(l.alertas_count || 0) > 0) detItems.push(`Alertas: ${l.alertas_count}`);
              return `<div class="reng">
                <div class="reng-cab">
                  <strong>${esc(etqTipo)}</strong>
                  <span class="insignia ${l.estado === "OK" ? "verde" : l.estado === "ADVERTENCIA" ? "ambar" : "rojo"}">${esc(l.estado)}</span>
                </div>
                <small class="suave">${esc(l.resumen)}</small>
                ${detItems.length ? `<small class="suave" style="display:block;margin-top:4px">${esc(detItems.join(" · "))}</small>` : ""}
                <small class="suave" style="display:block;margin-top:4px">${esc(fechaLocal(l.iniciado_en || l.finalizado_en))} · ${Number(l.duracion_ms || 0)} ms</small>
              </div>`;
            }).join("")
          : `<p class="suave">Sin registros todavía.</p>`;
      }
    };

    const cargarMantenimiento = async (manual = false) => {
      try {
        const res = await api("inquilinos/mantenimiento/estado");
        pintarMantenimientoNocturno(res);
        if (manual) aviso("Bitácora de mantenimiento actualizada ✅");
      } catch (e) {
        if (manual) aviso(e.message);
      }
    };
    cargarMantenimiento(false);
    $("#mn-refrescar")?.addEventListener("click", () => cargarMantenimiento(true));
    $("#mn-correo-modo")?.addEventListener("change", async (e) => {
      try {
        await api("inquilinos/mantenimiento/correo-modo", "POST", { modo: e.target.value });
        aviso("Preferencia de reporte por correo guardada ✅");
      } catch (err) {
        aviso(err.message);
      }
    });
    $("#mn-ejecutar-ahora")?.addEventListener("click", async () => {
      const btn = $("#mn-ejecutar-ahora");
      if (btn) { btn.disabled = true; btn.textContent = "⏳ Ejecutando auditoría y respaldos…"; }
      try {
        const r = await api("inquilinos/mantenimiento/nocturno/ejecutar", "POST", {});
        aviso(`Mantenimiento finalizado (${r.resultado?.estado || "OK"}) ✅`);
        await cargarMantenimiento(false);
      } catch (err) {
        aviso(err.message);
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = "▶️ Ejecutar mantenimiento ahora"; }
      }
    });
    return;
  }

  // 5) Subvista: SALUD BD Y RESPALDOS (#/inquilinos/salud) — Por lotes de 8 BD + Buscador + Paginación (100+ BD)
  if (subvista === "salud") {
    let desdeSalud = 0;
    const LOTE_SALUD = 8;
    let busqBackup = "";
    let pagBackup = 0;
    const POR_PAG_BK = 20;

    raiz.innerHTML = `
      ${barraVolverInq("🩺 Salud BD y Respaldos")}
      <section class="tarjeta" id="salud-bd-card">
        <div class="reng-cab"><h2>🩺 Salud y Protección BD (SENIAT)</h2><span class="insignia gris" id="salud-badge">Analizando…</span></div>
        <p class="suave">Verifica migraciones, los 18 candados SQLite de inmutabilidad fiscal, correlativos y cuadre en centavos sin borrar datos. Audita por lotes de hasta ${LOTE_SALUD} BD para no saturar Cloudflare Workers aunque tengas 100+ clientes.</p>
        <div id="salud-lista"><p class="suave">Ejecutando auditoría…</p></div>
        <div class="dos-botones">
          <button type="button" class="boton chico contorno-azul" id="salud-refrescar">🔄 Re-verificar lote</button>
          ${lista.length > 25
            ? `<select id="lote-maestro" aria-label="Lote de Respaldo Maestro" style="flex:1;min-width:160px">
                ${Array.from({ length: Math.ceil(lista.length / 25) }, (_, idx) => {
                  const ini = idx * 25;
                  const fin = Math.min(ini + 25, lista.length);
                  return `<option value="${ini}">Lote ${idx + 1}: Empresas ${ini + 1}–${fin}</option>`;
                }).join("")}
              </select>
              <button type="button" class="boton chico verde" id="respaldo-maestro">📦 Descargar Lote</button>`
            : `<button type="button" class="boton chico verde" id="respaldo-maestro">💾 Crear Punto de Restauración (Todas)</button>`}
        </div>
        <hr style="border:none;border-top:1px solid var(--borde,#dde3ec);margin:14px 0">
        <h3 style="margin:0 0 6px">♻️ Restaurar Punto de Restauración Total (tipo Windows)</h3>
        <p class="suave">Sube un archivo <code>respaldo-maestro-facturaya-*.json</code> para recuperar todas las empresas (o solo las que falten) si ocurre un incidente grave. Valida la huella SHA-256 y la firma HMAC antes de modificar cualquier dato.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px">
          <input type="file" id="rm-archivo" accept=".json,application/json" aria-label="Archivo Punto de Restauración Maestro" style="flex:1;min-width:200px">
          <select id="rm-modo" aria-label="Modo de restauración maestra" style="width:auto;min-width:210px;margin:0">
            <option value="solo_faltantes">🛡️ Solo crear/restaurar faltantes</option>
            <option value="reemplazar">♻️ Reemplazar empresas existentes</option>
          </select>
        </div>
        <div id="rm-panel" hidden style="background:var(--fondo);border:1px solid var(--borde);border-radius:12px;padding:12px;margin-top:8px">
          <p id="rm-preview" class="pista" style="margin:0 0 8px"></p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">
            <input type="password" id="rm-clave" placeholder="Contraseña Súper Admin" autocomplete="current-password" style="flex:1;min-width:180px;margin:0">
            <input type="text" id="rm-confirmar" placeholder="Escribe: RESTAURAR-TODO" autocomplete="off" style="flex:1;min-width:180px;margin:0">
          </div>
          <button type="button" class="boton chico rojo" id="rm-ejecutar">♻️ Ejecutar Restauración Total</button>
          <div id="rm-resultado" style="margin-top:8px"></div>
        </div>
      </section>
      <section class="tarjeta" id="r2-respaldos-card">
        <div class="reng-cab"><h2>☁️ Respaldo Operativo Automático (Cloudflare R2)</h2><span class="insignia gris" id="r2-badge">Consultando…</span></div>
        <p class="suave">Guarda automáticamente respaldos diarios cifrados y firmados (retención de <b>30 días</b>) y respaldos mensuales operativos (sin poda automática). <b>Aviso:</b> FacturaYa no sustituye la custodia fiscal legal de 10 años, que corresponde al contribuyente y a su Imprenta Digital autorizada.</p>
        <div id="r2-contenido"><p class="suave">Cargando estado de R2…</p></div>
      </section>
      <section class="tarjeta">
        <h2>💾 Respaldo, Exportación Portable y Restauración por Empresa (${lista.length})</h2>
        <p class="suave">Descarga la copia JSON restaurable, el paquete portable <b>ZIP (CSV para Excel / otros sistemas + JSON)</b> o restaura una empresa puntual:</p>
        <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px">
          <input type="search" id="bk-buscar" placeholder="🔍 Buscar empresa, RIF o ranura DB_X…" autocomplete="off" style="flex:1;margin:0">
          <select id="bk-anio" aria-label="Año fiscal del respaldo" style="width:auto;min-width:165px;margin:0">
            <option value="">📅 Todos los años (Completo)</option>
            ${[0, 1, 2, 3, 4].map((offset) => {
              const y = new Date().getFullYear() - offset;
              return `<option value="${y}">📅 Solo año ${y}</option>`;
            }).join("")}
          </select>
        </div>
        <div class="lista" id="bk-lista"></div>
        <div class="paginacion" id="bk-paginacion"></div>
        <div id="bk-restaurar-box" hidden style="margin-top:12px;background:var(--fondo);border:1px solid var(--borde);border-left:4px solid #ea580c;border-radius:12px;padding:12px">
          <h3 style="margin:0 0 6px" id="bk-rest-tit">♻️ Restaurar empresa</h3>
          <p class="suave" style="margin:0 0 8px">Carga un respaldo JSON de esta empresa. Los triggers de inmutabilidad se preservan y recrean automáticamente al terminar.</p>
          <input type="file" id="bk-rest-archivo" accept=".json,application/json" style="margin-bottom:8px">
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">
            <input type="password" id="bk-rest-clave" placeholder="Contraseña Súper Admin" autocomplete="current-password" style="flex:1;min-width:170px;margin:0">
            <input type="text" id="bk-rest-confirmar" placeholder="Escribe: RESTAURAR-EMPRESA" autocomplete="off" style="flex:1;min-width:190px;margin:0">
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="boton chico rojo" id="bk-rest-ejecutar">♻️ Restaurar ahora</button>
            <button type="button" class="boton chico contorno" id="bk-rest-cerrar">Cancelar</button>
          </div>
        </div>
      </section>
      <section class="tarjeta" id="informe-auditoria-card">
        <div class="reng-cab"><h2>🕵️ Informe de Auditoría Anónimo</h2><span class="insignia gris">Solo lectura</span></div>
        <p class="suave">Descarga o copia un reporte JSON de diagnóstico externo con migraciones, triggers, índices, bindings <code>DB_n</code> desconectados, latencias D1, crons y circuitos de correo. <b>Cero datos personales:</b> no incluye clientes, RIFs, correos, teléfonos, facturas, contraseñas ni API keys.</p>
        <div class="dos-botones" style="margin-top:10px">
          <button type="button" class="boton chico verde" id="btn-descargar-informe-auditoria">⬇️ Descargar Informe Anónimo (.json)</button>
          <button type="button" class="boton chico contorno-azul" id="btn-copiar-informe-auditoria">📋 Copiar resumen</button>
        </div>
        <p id="informe-auditoria-estado" class="pista" style="margin:10px 0 0" hidden></p>
      </section>`;

    $("#volver-inq").addEventListener("click", () => (location.hash = "#/inquilinos"));

    const pintarRespaldosInd = () => {
      const q = busqBackup.trim().toLowerCase();
      const filt = q
        ? lista.filter((inq) => `${inq.codigo} ${inq.nombre_negocio || ""} ${inq.rif || ""}`.toLowerCase().includes(q))
        : lista;
      const totalPags = Math.max(1, Math.ceil(filt.length / POR_PAG_BK));
      if (pagBackup >= totalPags) pagBackup = totalPags - 1;
      const inicio = pagBackup * POR_PAG_BK;
      const vis = filt.slice(inicio, inicio + POR_PAG_BK);

      const box = $("#bk-lista");
      box.innerHTML = vis.map((inq) => `<div class="reng">
        <div class="reng-cab" style="flex-wrap:wrap;gap:6px">
          <strong>${esc(inq.nombre_negocio || inq.codigo)} <small class="suave">(${esc(inq.codigo)} · ${esc(inq.rif)})</small></strong>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="boton chico contorno-azul" data-dl-salud-inq="${esc(inq.codigo)}">⬇️ JSON</button>
            <button type="button" class="boton chico verde" data-dl-zip-inq="${esc(inq.codigo)}">📊 ZIP (CSV+JSON)</button>
            <button type="button" class="boton chico contorno" data-rest-inq="${esc(inq.codigo)}" data-rest-nombre="${esc(inq.nombre_negocio || inq.codigo)}">♻️ Restaurar</button>
          </div>
        </div>
        ${inq.respaldo_descargado_en ? `<small class="suave">Último respaldo descargado: ${esc(String(inq.respaldo_descargado_en).slice(0, 16).replace("T", " "))}</small>` : ""}
      </div>`).join("") || `<p class="suave">Sin coincidencias.</p>`;

      const pagEl = $("#bk-paginacion");
      pagEl.innerHTML = filt.length > POR_PAG_BK
        ? `<small>Mostrando ${inicio + 1}–${inicio + vis.length} de ${filt.length} empresas</small>
           <div class="dos-botones" style="margin:0">
             <button type="button" class="boton chico contorno-azul" id="bk-prev" ${pagBackup === 0 ? "disabled" : ""}>⬅️ Anterior</button>
             <button type="button" class="boton chico contorno-azul" id="bk-next" ${pagBackup >= totalPags - 1 ? "disabled" : ""}>Siguiente ➡️</button>
           </div>`
        : "";
      $("#bk-prev")?.addEventListener("click", () => { pagBackup--; pintarRespaldosInd(); });
      $("#bk-next")?.addEventListener("click", () => { pagBackup++; pintarRespaldosInd(); });

      box.querySelectorAll("[data-dl-salud-inq]").forEach((b) => b.addEventListener("click", async () => {
        const codigo = b.dataset.dlSaludInq;
        const anioSel = $("#bk-anio")?.value || "";
        const qAnio = anioSel ? `?anio=${encodeURIComponent(anioSel)}` : "";
        b.disabled = true;
        try {
          const url = codigo === "principal" ? `/api/sistema/respaldo${qAnio}` : `/api/inquilinos/${encodeURIComponent(codigo)}/respaldo${qAnio}`;
          const r = await fetch(url);
          if (!r.ok) throw new Error("No se pudo descargar el respaldo.");
          const a = document.createElement("a");
          a.href = URL.createObjectURL(await r.blob());
          a.download = `respaldo-${codigo.toLowerCase()}${anioSel ? `-${anioSel}` : ""}-${new Date().toISOString().slice(0, 10)}.json`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 5000);
          aviso(`Respaldo de ${codigo}${anioSel ? ` (${anioSel})` : ""} descargado ✅`);
        } catch (e) {
          aviso(e.message);
        } finally {
          b.disabled = false;
        }
      }));

      box.querySelectorAll("[data-dl-zip-inq]").forEach((b) => b.addEventListener("click", async () => {
        const codigo = b.dataset.dlZipInq;
        const anioSel = $("#bk-anio")?.value || "";
        const qAnio = anioSel ? `?anio=${encodeURIComponent(anioSel)}` : "";
        b.disabled = true;
        try {
          const url = codigo === "principal" ? `/api/sistema/respaldo-portable${qAnio}` : `/api/inquilinos/${encodeURIComponent(codigo)}/respaldo-portable${qAnio}`;
          const r = await fetch(url);
          if (!r.ok) throw new Error("No se pudo descargar el paquete ZIP.");
          const disp = r.headers.get("Content-Disposition") || "";
          const m = disp.match(/filename="([^"]+)"/);
          const a = document.createElement("a");
          a.href = URL.createObjectURL(await r.blob());
          a.download = m ? m[1] : `exportacion-${codigo.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.zip`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 5000);
          aviso(`Paquete portable ZIP de ${codigo} descargado ✅`);
        } catch (e) {
          aviso(e.message);
        } finally {
          b.disabled = false;
        }
      }));

      box.querySelectorAll("[data-rest-inq]").forEach((b) => b.addEventListener("click", () => {
        const cod = b.dataset.restInq;
        const nom = b.dataset.restNombre || cod;
        const panel = $("#bk-restaurar-box");
        panel.dataset.codigo = cod;
        $("#bk-rest-tit").textContent = `♻️ Restaurar empresa: ${nom} (${cod})`;
        $("#bk-rest-archivo").value = "";
        $("#bk-rest-clave").value = "";
        $("#bk-rest-confirmar").value = "";
        panel.hidden = false;
        panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }));
    };

    // Enlace de restauración por empresa
    $("#bk-rest-cerrar")?.addEventListener("click", () => { $("#bk-restaurar-box").hidden = true; });
    $("#bk-rest-ejecutar")?.addEventListener("click", async (ev) => {
      const btn = ev.currentTarget;
      const panel = $("#bk-restaurar-box");
      const cod = panel.dataset.codigo || "";
      const file = $("#bk-rest-archivo")?.files?.[0];
      const clave = $("#bk-rest-clave")?.value || "";
      const confirmacion = ($("#bk-rest-confirmar")?.value || "").trim();
      if (!file) return aviso("Selecciona primero el archivo .json del respaldo.");
      if (!clave) return aviso("Ingresa tu contraseña de Súper Administrador.");
      if (confirmacion.toUpperCase() !== "RESTAURAR-EMPRESA") return aviso("Escribe exactamente RESTAURAR-EMPRESA.");
      btn.disabled = true;
      btn.textContent = "⏳ Restaurando…";
      try {
        const respaldo = JSON.parse(await file.text());
        const res = await api(`inquilinos/${encodeURIComponent(cod)}/restaurar`, "POST", {
          respaldo,
          clave,
          confirmacion,
          reemplazar: true,
        });
        aviso(`Empresa ${cod} restaurada (${res.cargadas?.documentos ?? 0} docs, ${res.triggers_restaurados} triggers OK) ✅`);
        panel.hidden = true;
      } catch (e) {
        aviso(e.message);
      } finally {
        btn.disabled = false;
        btn.textContent = "♻️ Restaurar ahora";
      }
    });

    // Enlace de Punto de Restauración Maestro (plataforma completa)
    let maestroJsonCargado = null;
    $("#rm-archivo")?.addEventListener("change", async () => {
      const panel = $("#rm-panel");
      const file = $("#rm-archivo")?.files?.[0];
      maestroJsonCargado = null;
      $("#rm-resultado").innerHTML = "";
      if (!file) { panel.hidden = true; return; }
      try {
        const parsed = JSON.parse(await file.text());
        if (parsed?.formato !== "respaldo-maestro-facturaya" || !parsed?.negocios) {
          throw new Error("El archivo no es un Punto de Restauración Maestro válido.");
        }
        maestroJsonCargado = parsed;
        const cods = Object.keys(parsed.negocios);
        const totalDocs = cods.reduce((s, k) => s + Number(parsed.negocios[k]?.datos?.documentos?.length ?? parsed.negocios[k]?.conteos?.documentos ?? 0), 0);
        $("#rm-preview").textContent = `📦 Archivo listo: ${cods.length} empresa(s) (${cods.join(", ")}) · ${totalDocs} documento(s) · generado ${String(parsed.generado_en || "").slice(0, 16).replace("T", " ")}.`;
        panel.hidden = false;
      } catch (e) {
        panel.hidden = true;
        aviso(e.message);
      }
    });
    $("#rm-ejecutar")?.addEventListener("click", async (ev) => {
      const btn = ev.currentTarget;
      if (!maestroJsonCargado) return aviso("Selecciona primero un archivo de Punto de Restauración válido.");
      const clave = $("#rm-clave")?.value || "";
      const confirmacion = ($("#rm-confirmar")?.value || "").trim();
      const modo = $("#rm-modo")?.value || "solo_faltantes";
      if (!clave) return aviso("Ingresa tu contraseña de Súper Administrador.");
      if (confirmacion.toUpperCase() !== "RESTAURAR-TODO") return aviso("Escribe exactamente RESTAURAR-TODO.");
      btn.disabled = true;
      btn.textContent = "⏳ Restaurando plataforma…";
      try {
        const res = await api("inquilinos/restaurar-maestro", "POST", {
          maestro: maestroJsonCargado,
          modo,
          clave,
          confirmacion,
        });
        $("#rm-resultado").innerHTML = `<p class="pista">✅ Completado: <b>${res.restauradas}</b> restaurada(s) · <b>${res.omitidas}</b> omitida(s) · <b>${res.fallidas}</b> con error.</p>
          <ul class="suave" style="margin:4px 0 0 18px">${(res.detalle || []).map((d) => `<li><b>${esc(d.codigo)}:</b> ${esc(d.estado)} (${d.documentos} docs)${d.error ? ` — ${esc(d.error)}` : ""}</li>`).join("")}</ul>`;
        aviso("Punto de Restauración procesado ✅");
      } catch (e) {
        aviso(e.message);
      } finally {
        btn.disabled = false;
        btn.textContent = "♻️ Ejecutar Restauración Total";
      }
    });
    $("#bk-buscar")?.addEventListener("input", (e) => { busqBackup = e.target.value; pagBackup = 0; pintarRespaldosInd(); });
    pintarRespaldosInd();

    function pintarSalud(rep) {
      const badge = $("#salud-badge"), listaEl = $("#salud-lista");
      if (!badge || !listaEl) return;
      const hora = new Date().toLocaleTimeString("es-VE", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      const totalEmp = Number(rep.total_empresas ?? (rep.reportes || []).length);
      const loteEmp = (rep.reportes || []).length;
      const ini = Number(rep.desde ?? 0);
      badge.textContent = rep.sano_global ? "🟢 LOTE SANO" : "🔴 ATENCIÓN REQUERIDA";
      badge.className = `insignia ${rep.sano_global ? "verde" : "rojo"}`;
      const items = (rep.reportes || []).map((r) => {
        const probs = (r.problemas || []).map((p) => `<li><b>${esc(p.codigo)}:</b> ${esc(p.mensaje)}</li>`).join("");
        const totTrig = Number(r.triggers_esperados || 18);
        const faltTrig = Array.isArray(r.triggers_faltantes) ? r.triggers_faltantes.length : 0;
        const trigTxt = r.triggers_ok ? `${totTrig}/${totTrig}` : `${Math.max(0, totTrig - faltTrig)}/${totTrig} (Incompletos)`;
        return `<div class="reng">
          <div class="reng-cab">
            <strong>${esc(r.nombre_negocio)} <small class="suave">(${esc(r.codigo)})</small></strong>
            <span class="insignia ${r.sano ? "verde" : "rojo"}">${r.sano ? "SANA ✅" : `${r.problemas.length} alerta(s)`}</span>
          </div>
          <small class="suave">
            Modo: <b>${esc(r.modo)}</b> · Migraciones: <b>${r.migraciones_ok ? "OK" : "Faltan"}</b> · Candados SENIAT: <b>${trigTxt}</b> · Correlativos: <b>${r.correlativos_ok ? "OK" : "Desfase"}</b><br>
            Docs REAL: <b>${r.conteo?.documentos_real ?? 0}</b> · Pagos REAL: <b>${r.conteo?.pagos_real ?? 0}</b> · Clientes: <b>${r.conteo?.clientes ?? 0}</b>
          </small>
          ${probs ? `<ul class="lista-errores">${probs}</ul>` : ""}
          ${r.reparables > 0 ? `<button type="button" class="boton chico verde" data-reparar-inq="${esc(r.codigo)}">🛠️ Reparar estructura y contadores (sin borrar datos)</button>` : ""}
        </div>`;
      }).join("");
      const navLotes = totalEmp > LOTE_SALUD
        ? `<div class="paginacion">
             <small>Lote ${ini + 1}–${ini + loteEmp} de ${totalEmp} empresas</small>
             <div class="dos-botones" style="margin:0">
               <button type="button" class="boton chico contorno-azul" id="salud-prev" ${ini === 0 ? "disabled" : ""}>⬅️ Lote anterior</button>
               <button type="button" class="boton chico contorno-azul" id="salud-next" ${!rep.hay_mas ? "disabled" : ""}>Siguiente lote ➡️</button>
             </div>
           </div>`
        : "";
      const pie = `<p class="pista">🕒 Verificado a las <b>${esc(hora)}</b> · ${loteEmp} de ${totalEmp} empresa(s) auditada(s).</p>`;
      listaEl.innerHTML = `<div class="lista">${items || `<p class="suave">Sin empresas registradas.</p>`}</div>${navLotes}${pie}`;
      $("#salud-prev")?.addEventListener("click", () => { desdeSalud = Math.max(0, ini - LOTE_SALUD); cargarSalud(true); });
      $("#salud-next")?.addEventListener("click", () => { desdeSalud = ini + LOTE_SALUD; cargarSalud(true); });
      listaEl.querySelectorAll("[data-reparar-inq]").forEach((btn) => btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          const res = await api("inquilinos/reparar", "POST", { codigo: btn.dataset.repararInq });
          aviso("Reparación completada sin pérdida de datos ✅");
          if (res.reporte) pintarSalud(res.reporte);
        } catch (e) {
          aviso(e.message);
          btn.disabled = false;
        }
      }));
      return { totalEmp, loteEmp, sano: !!rep.sano_global };
    }

    const cargarSalud = async (manual = false) => {
      const btn = $("#salud-refrescar"), b = $("#salud-badge");
      if (manual && btn) { btn.disabled = true; btn.textContent = "⏳ Verificando…"; }
      if (b) { b.textContent = "Verificando…"; b.className = "insignia gris"; }
      try {
        const rep = await api(`inquilinos/salud?desde=${desdeSalud}&limite=${LOTE_SALUD}`);
        const info = pintarSalud(rep);
        if (manual && info) {
          aviso(info.sano ? `Lote verificado: ${info.loteEmp}/${info.loteEmp} BD sanas ✅` : "Diagnóstico completado: hay alertas por revisar ⚠️");
        }
      } catch (e) {
        if (b) { b.textContent = "Error"; b.className = "insignia rojo"; }
        const l = $("#salud-lista");
        if (l) l.innerHTML = `<p class="error">${esc(e.message)}</p>`;
        if (manual) aviso(e.message);
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = "🔄 Re-verificar lote"; }
      }
    };
    cargarSalud(false);
    $("#salud-refrescar")?.addEventListener("click", () => cargarSalud(true));
    $("#respaldo-maestro")?.addEventListener("click", async () => {
      try {
        const loteSel = $("#lote-maestro");
        const desdeLote = loteSel ? Number(loteSel.value || 0) : 0;
        const finLote = Math.min(desdeLote + 25, lista.length);
        const url = lista.length > 25
          ? `/api/inquilinos/respaldo-maestro?desde=${desdeLote}&limite=25`
          : "/api/inquilinos/respaldo-maestro";
        const r = await fetch(url);
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "No se pudo descargar el respaldo maestro.");
        const a = document.createElement("a");
        a.href = URL.createObjectURL(await r.blob());
        const sufijo = lista.length > 25 ? `-lote-${desdeLote + 1}-a-${finLote}` : "";
        a.download = `respaldo-maestro-facturaya-${new Date().toISOString().slice(0, 10)}${sufijo}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        aviso(lista.length > 25 ? `Respaldo Maestro (lote ${desdeLote + 1}–${finLote}) descargado ✅` : "Respaldo Maestro descargado ✅");
      } catch (e) {
        aviso(e.message);
      }
    });
    const ejecutarInformeAuditoria = async (descargar) => {
      const btn = descargar ? $("#btn-descargar-informe-auditoria") : $("#btn-copiar-informe-auditoria");
      const estadoEl = $("#informe-auditoria-estado");
      const textoOrig = btn ? btn.textContent : "";
      if (btn) { btn.disabled = true; btn.textContent = "⏳ Generando diagnóstico…"; }
      try {
        const url = descargar
          ? "/api/inquilinos/informe-auditoria?descargar=1&desde=0&limite=25"
          : "/api/inquilinos/informe-auditoria?desde=0&limite=25";
        const r = await fetch(url);
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "No se pudo generar el informe de auditoría.");
        const textoJson = await r.text();
        let data = null;
        try { data = JSON.parse(textoJson); } catch {}
        if (descargar) {
          const a = document.createElement("a");
          a.href = URL.createObjectURL(new Blob([textoJson], { type: "application/json;charset=utf-8" }));
          a.download = `informe-auditoria-facturaya-${new Date().toISOString().slice(0, 10)}.json`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 5000);
          aviso("Informe de auditoría anónimo descargado ✅");
        } else if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(textoJson);
          aviso("Informe anónimo copiado al portapapeles ✅");
        } else {
          throw new Error("Tu navegador no permite copiar automáticamente; usa el botón Descargar.");
        }
        if (estadoEl && data?.resumen_global) {
          const rg = data.resumen_global;
          const hall = (rg.hallazgos || []).length;
          estadoEl.hidden = false;
          estadoEl.innerHTML = `Estado: <b>${esc(rg.estado)}</b> · ${esc(String(rg.auditadas_en_lote))}/${esc(String(rg.total_empresas))} empresa(s) revisadas · ${hall} hallazgo(s) · ${esc(String(data.meta?.latencia_total_ms ?? 0))} ms.`;
        }
      } catch (e) {
        aviso(e.message);
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = textoOrig; }
      }
    };
    $("#btn-descargar-informe-auditoria")?.addEventListener("click", () => ejecutarInformeAuditoria(true));
    $("#btn-copiar-informe-auditoria")?.addEventListener("click", () => ejecutarInformeAuditoria(false));

    const fmtTam = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(2)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`);
    const pintarR2 = (info) => {
      const badge = $("#r2-badge"), cont = $("#r2-contenido");
      if (!badge || !cont) return;
      if (!info.configurado) {
        badge.textContent = "⚪ Sin vincular";
        badge.className = "insignia gris";
        cont.innerHTML = `<div class="aviso-control">
          <b>Cómo activarlo en Cloudflare (2 minutos, gratis hasta 10 GB):</b><br>
          1. En Cloudflare abre <b>R2 Object Storage</b> → crea el bucket <code>facturaya-respaldos</code>.<br>
          2. En <b>Workers y Pages → facturaya → Configuración → Vinculaciones</b>, añade una vinculación R2 con variable <code>RESPALDOS_R2</code> apuntando a <code>facturaya-respaldos</code>.<br>
          3. A partir de ese momento el Cron diario guardará tus respaldos automáticamente aquí.
        </div>`;
        return;
      }
      badge.textContent = "🟢 R2 ACTIVO";
      badge.className = "insignia verde";
      const ult = info.ultimo_respaldo;
      const errR2 = info.ultimo_error;
      const alertaErr = errR2
        ? `<div class="aviso-anulado">⚠️ <b>Último error en respaldo R2 (${esc(errR2.tipo || "cron")} · ${esc(errR2.fecha || "")}):</b> ${esc(errR2.mensaje || "")}</div>`
        : "";
      const tipoTxt = (t) => (t === "mensual" ? "🏛️ Mensual (sin poda)" : t === "manual" ? "☁️ Manual" : "📅 Diario (30 días)");
      const resumenUlt = ult
        ? `<p class="pista">Último respaldo R2: <b>${esc(ult.fecha || "")}</b> (${tipoTxt(ult.tipo)} · ${ult.total_empresas ?? 1} empresa(s) · 1 archivo/empresa · ${fmtTam(Number(ult.bytes_totales || 0))}${ult.firmado ? " · 🔐 HMAC" : ""})</p>`
        : `<p class="pista">Aún no se ha subido el primer respaldo al bucket R2 privado. Los respaldos diarios se conservan 30 días y los <b>respaldos mensuales operativos</b> se guardan sin poda automática (la custodia fiscal legal de 10 años corresponde al contribuyente y a su Imprenta Digital).</p>`;
      const filasObj = (info.objetos || []).slice(0, 20).map((o) => `<div class="reng">
        <div class="reng-cab">
          <strong>${tipoTxt(o.tipo)} · ${esc(o.fecha || "")}${o.inquilino ? ` · ${esc(o.inquilino)}` : ""}</strong>
          <button type="button" class="boton chico contorno-azul" data-dl-r2="${esc(o.key)}">⬇️ Descargar</button>
        </div>
        <small class="suave">${esc(o.nombre)} · ${fmtTam(o.size)}${o.firmado ? " · 🔐 Firmado" : ""}</small>
      </div>`).join("");
      cont.innerHTML = `${alertaErr}${resumenUlt}
        <div class="dos-botones">
          <button type="button" class="boton chico verde" id="r2-ejecutar">☁️ Respaldar ahora en R2</button>
          <button type="button" class="boton chico contorno-azul" id="r2-mensual">🏛️ Archivar mes (sin poda)</button>
        </div>
        <div style="margin-bottom:10px">
          <button type="button" class="boton chico contorno" id="r2-refrescar">🔄 Actualizar lista</button>
        </div>
        <div class="lista">${filasObj || `<p class="suave">Sin archivos todavía en el bucket.</p>`}</div>`;
      $("#r2-refrescar")?.addEventListener("click", () => cargarR2(true));
      const lanzarRespaldoR2 = async (btn, tipo, etiquetaOrig) => {
        btn.disabled = true;
        btn.textContent = "⏳ Subiendo a R2…";
        try {
          const r = await api("inquilinos/respaldos-r2/ejecutar", "POST", { tipo });
          aviso(tipo === "mensual"
            ? `Respaldo mensual operativo archivado en R2 (${fmtTam(r.resultado?.bytes_totales || 0)}) ✅`
            : `Respaldo subido a R2 (${fmtTam(r.resultado?.bytes_totales || 0)}) ✅`);
          if (r.estado) pintarR2(r.estado);
        } catch (e) {
          aviso(e.message);
          btn.disabled = false;
          btn.textContent = etiquetaOrig;
        }
      };
      $("#r2-ejecutar")?.addEventListener("click", (ev) => lanzarRespaldoR2(ev.currentTarget, "manual", "☁️ Respaldar ahora en R2"));
      $("#r2-mensual")?.addEventListener("click", (ev) => lanzarRespaldoR2(ev.currentTarget, "mensual", "🏛️ Archivar mes (sin poda)"));
      cont.querySelectorAll("[data-dl-r2]").forEach((btn) => btn.addEventListener("click", async () => {
        const key = btn.dataset.dlR2;
        btn.disabled = true;
        try {
          const r = await fetch(`/api/inquilinos/respaldos-r2/descargar?key=${encodeURIComponent(key)}`);
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "No se pudo descargar desde R2.");
          const a = document.createElement("a");
          a.href = URL.createObjectURL(await r.blob());
          a.download = key.split("/").pop() || "respaldo-r2.json";
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 5000);
          aviso("Respaldo descargado desde R2 ✅");
        } catch (e) {
          aviso(e.message);
        } finally {
          btn.disabled = false;
        }
      }));
    };
    const cargarR2 = async (manual = false) => {
      try {
        const info = await api("inquilinos/respaldos-r2");
        pintarR2(info);
        if (manual) aviso("Lista de respaldos R2 actualizada ✅");
      } catch (e) {
        if ($("#r2-badge")) { $("#r2-badge").textContent = "Error"; $("#r2-badge").className = "insignia rojo"; }
        if ($("#r2-contenido")) $("#r2-contenido").innerHTML = `<p class="error">${esc(e.message)}</p>`;
      }
    };
    cargarR2(false);
    return;
  }

  // 6) Subvista: DIRECTORIO DE CORREOS (#/inquilinos/correos) — Buscador + Paginación (100+ BD)
  if (subvista === "correos") {
    let busqDir = "";
    let pagDir = 0;
    const POR_PAG_DIR = 25;

    raiz.innerHTML = `
      ${barraVolverInq("📧 Directorio de Correos")}
      <section class="tarjeta" id="directorio-correos">
        <h2>📧 Directorio de correos asignados (${directorio.length})</h2>
        <p class="suave">Usuarios registrados en cada negocio. Si un correo quedó en <b>principal</b> por error, pulsa <b>🔓 Liberar correo</b> antes de darle de alta en su propia empresa.</p>
        ${directorio.length > 8 ? `<input type="search" id="dir-buscar" placeholder="🔍 Buscar correo, empresa, ranura DB_X o rol…" autocomplete="off">` : ""}
        <div class="lista" id="dir-lista"></div>
        <div class="paginacion" id="dir-pag"></div>
      </section>`;
    $("#volver-inq").addEventListener("click", () => (location.hash = "#/inquilinos"));

    const pintarDir = () => {
      const q = busqDir.trim().toLowerCase();
      const filt = q
        ? directorio.filter((d) => `${d.email} ${d.nombre_negocio || ""} ${d.inquilino_codigo || ""} ${d.rol || ""}`.toLowerCase().includes(q))
        : directorio;
      const totalPags = Math.max(1, Math.ceil(filt.length / POR_PAG_DIR));
      if (pagDir >= totalPags) pagDir = totalPags - 1;
      const inicio = pagDir * POR_PAG_DIR;
      const vis = filt.slice(inicio, inicio + POR_PAG_DIR);

      const box = $("#dir-lista");
      box.innerHTML = vis.map((d) => `<div class="reng">
        <div class="reng-cab">
          <strong>${esc(d.email)}</strong>
          <span class="insignia gris">${esc(d.rol)}</span>
        </div>
        <small class="suave">Empresa: <b>${esc(d.nombre_negocio)}</b> (${esc(d.inquilino_codigo)})</small>
        ${d.email !== estado.usuario?.email
          ? `<button type="button" class="boton chico contorno" data-liberar-correo="${esc(d.email)}">🔓 Liberar correo</button>`
          : `<small class="suave">👑 Correo Súper Admin protegido</small>`}
      </div>`).join("") || `<p class="suave">Sin registros que coincidan.</p>`;

      const pagBox = $("#dir-pag");
      pagBox.innerHTML = filt.length > POR_PAG_DIR
        ? `<small>Mostrando ${inicio + 1}–${inicio + vis.length} de ${filt.length} correos</small>
           <div class="dos-botones" style="margin:0">
             <button type="button" class="boton chico contorno-azul" id="dir-prev" ${pagDir === 0 ? "disabled" : ""}>⬅️ Anterior</button>
             <button type="button" class="boton chico contorno-azul" id="dir-next" ${pagDir >= totalPags - 1 ? "disabled" : ""}>Siguiente ➡️</button>
           </div>`
        : `<small>${filt.length} correo(s) mostrado(s)</small>`;

      $("#dir-prev")?.addEventListener("click", () => { pagDir--; pintarDir(); window.scrollTo(0, 0); });
      $("#dir-next")?.addEventListener("click", () => { pagDir++; pintarDir(); window.scrollTo(0, 0); });
      box.querySelectorAll("[data-liberar-correo]").forEach((b) => b.addEventListener("click", async () => {
        const email = b.dataset.liberarCorreo;
        try {
          await api("inquilinos/liberar-correo", "POST", { email });
          aviso(`Correo ${email} liberado ✅`);
          await vistaInquilinos("correos", ctx);
        } catch (e) {
          aviso(e.message);
        }
      }));
    };
    $("#dir-buscar")?.addEventListener("input", (e) => { busqDir = e.target.value; pagDir = 0; pintarDir(); });
    pintarDir();
    return;
  }

  location.hash = "#/inquilinos";
}
