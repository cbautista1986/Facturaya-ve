// Tarjeta MODALIDAD DE FACTURACIÓN DIGITAL + CG La Imprenta Digital (SNAT/INTI/012) + Visor de Plan y Consumo.
import { $, esc, api, aviso, campo, enviar, puede, etiquetaProvidencia, ERROR } from "./comun.js?v=20261225v731";

const dia = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas" }).format(d);
const fechaDoc = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");

export const NOMBRE_MEDIO = {
  APP_SENIAT: "Sistema Digital SENIAT",
  IMPRENTA_DIGITAL: "Imprenta Digital Autorizada (API)",
  SIN_DEFINIR: "Sin definir",
};
const nombreMedioDinamico = (codigo, provObj) =>
  codigo === "APP_SENIAT" ? `Sistema Digital SENIAT (${etiquetaProvidencia(null, provObj)})` : (NOMBRE_MEDIO[codigo] ?? codigo);

const HOST_CG_CALIDAD = "https://calidad.cgimprenta.digital/";
const HOST_CG_PROD_EJEMPLO = "https://produccion.cgimprenta.digital/";
const HOST_TFHKA_DEMO = "https://demoemisionv2.thefactoryhka.com.ve/";
const HOST_TFHKA_PROD = "https://emisionv2.thefactoryhka.com.ve/";
const PLANES_RAPIDOS = [
  { nombre: "Emprende I (100 números)", cupo: 100 },
  { nombre: "Emprende II (500 números)", cupo: 500 },
  { nombre: "Emprende III (1.000 números)", cupo: 1000 },
  { nombre: "Volumen I (5.000 números)", cupo: 5000 },
];

const colorAlerta = (nivel) => {
  if (nivel === "OK") return "verde";
  if (nivel === "AVISO") return "ambar";
  if (nivel === "CRITICO" || nivel === "AGOTADO" || nivel === "VENCIDO") return "rojo";
  return "gris";
};

const etiquetaAlerta = (nivel) => {
  if (nivel === "OK") return "Al día";
  if (nivel === "AVISO") return "Consumo alto";
  if (nivel === "CRITICO") return "Por agotarse";
  if (nivel === "AGOTADO") return "Agotado";
  if (nivel === "VENCIDO") return "Vigencia vencida";
  return "Sin plan cargado";
};

const urlSeguraHttps = (u) => {
  const s = String(u || "").trim();
  return /^https:\/\/[a-z0-9]/i.test(s) ? s : "";
};

export function renderVisorImprentaHtml(estadoImp, opts = {}) {
  const res = estadoImp?.resumen;
  if (!res) return "";
  const color = colorAlerta(res.nivel_alerta);
  const pct = Math.max(0, Math.min(100, Number(res.porcentaje_uso || 0)));
  const esCompacto = !!opts.compacto;
  const provNombre =
    estadoImp.proveedor ||
    (estadoImp.proveedor_tipo === "CG_IMPRENTA"
      ? "CG La Imprenta Digital"
      : estadoImp.proveedor_tipo === "THE_FACTORY_HKA"
        ? "The Factory HKA Venezuela"
        : "Imprenta Digital");
  const ambTxt = estadoImp.ambiente === "PRODUCCION" ? "Producción" : "Calidad / Pruebas";
  const ambClase = estadoImp.ambiente === "PRODUCCION" ? "verde" : "morado";

  if (esCompacto) {
    const numHkaComp = estadoImp.proveedor_tipo === "THE_FACTORY_HKA" ? estadoImp.ultima_numeracion : null;
    const planComp = res.plan_cupo_total > 0 ? String(res.plan_cupo_total) : (numHkaComp?.total_asignados ? String(numHkaComp.total_asignados) : "—");
    const dispComp = res.disponibles !== null ? String(res.disponibles) : (numHkaComp?.disponibles !== null && numHkaComp?.disponibles !== undefined ? String(numHkaComp.disponibles) : "—");
    return `<section class="tarjeta imp-visor imp-inicio" data-destino="#/ajustes" data-nombre="Plan Imprenta Digital">
      <div class="reng-cab">
        <span class="etiqueta">🏛️ ${esc(provNombre.toUpperCase())}</span>
        <span>
          <span class="insignia ${ambClase}">${esc(ambTxt)}</span>
          <span class="insignia ${color}">${esc(etiquetaAlerta(res.nivel_alerta))}</span>
        </span>
      </div>
      <div class="imp-grid">
        <div class="imp-stat"><small>Plan</small><strong>${esc(planComp)}</strong></div>
        <div class="imp-stat"><small>Enviadas OK</small><strong>${esc(String(res.enviadas_ok))}${res.plan_consumo_previo > 0 ? ` <span class="imp-sub">+${esc(String(res.plan_consumo_previo))} prev.</span>` : ""}</strong></div>
        <div class="imp-stat"><small>Disponibles</small><strong class="imp-num-${color}">${esc(dispComp)}</strong></div>
        <div class="imp-stat"><small>Pendientes</small><strong class="${res.pendientes > 0 ? "rojo-txt" : ""}">${esc(String(res.pendientes))}</strong></div>
      </div>
      ${res.plan_cupo_total > 0 ? `<div class="imp-barra" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Consumo de números de control">
        <div class="imp-barra-fill ${color}" style="width:${pct}%"></div>
      </div>` : ""}
      <small class="suave">
        <b>${esc(res.plan_nombre)}</b>${res.plan_fecha_pago ? ` · Pagado: <b>${esc(fechaDoc(res.plan_fecha_pago))}</b>` : ""}${res.plan_fecha_vence ? ` · Vigencia: <b>${esc(fechaDoc(res.plan_fecha_vence))}</b>` : ""} · Toca para administrar
      </small>
    </section>`;
  }

  const conc = estadoImp.ultima_conciliacion;
  const numHka = estadoImp.proveedor_tipo === "THE_FACTORY_HKA" ? estadoImp.ultima_numeracion : null;
  const envios = Array.isArray(estadoImp.envios_recientes) ? estadoImp.envios_recientes : [];
  const recargas = Array.isArray(estadoImp.recargas) ? estadoImp.recargas : [];
  const esTfhkaVisor = estadoImp.proveedor_tipo === "THE_FACTORY_HKA";
  const cupoMostrar = res.plan_cupo_total > 0 ? String(res.plan_cupo_total) : (numHka?.total_asignados ? String(numHka.total_asignados) : "Sin definir");
  const dispMostrar = res.disponibles !== null ? String(res.disponibles) : (numHka?.disponibles !== null && numHka?.disponibles !== undefined ? String(numHka.disponibles) : "—");

  return `<div class="imp-visor" id="imp-visor-panel">
    <div class="reng-cab">
      <span class="etiqueta">📊 VISOR DE PLAN Y CONSUMO · ${esc(provNombre.toUpperCase())}</span>
      <span>
        <span class="insignia ${ambClase}">${esc(ambTxt)}</span>
        <span class="insignia ${color}">${esc(etiquetaAlerta(res.nivel_alerta))}</span>
      </span>
    </div>
    <p class="suave" style="margin:4px 0 8px">
      <b>${esc(res.plan_nombre)}</b>
      ${res.plan_fecha_pago ? ` · Pagado el <b>${esc(fechaDoc(res.plan_fecha_pago))}</b>` : ""}
      ${res.plan_fecha_vence ? ` · Vigencia hasta <b>${esc(fechaDoc(res.plan_fecha_vence))}</b>` : ""}
    </p>
    <div class="imp-grid">
      <div class="imp-stat"><small>Contratadas</small><strong>${esc(cupoMostrar)}</strong></div>
      <div class="imp-stat"><small>Enviadas y retornadas</small><strong>${esc(String(res.enviadas_ok))}${res.plan_consumo_previo > 0 ? ` <span class="imp-sub">+${esc(String(res.plan_consumo_previo))} prev.</span>` : ""}</strong></div>
      <div class="imp-stat"><small>Disponibles</small><strong class="imp-num-${color}">${esc(dispMostrar)}</strong></div>
      <div class="imp-stat"><small>Pendientes / Error</small><strong class="${(Number(res.pendientes || 0) + Number(res.errores || 0)) > 0 ? "rojo-txt" : ""}">${esc(String(Number(res.pendientes || 0) + Number(res.errores || 0)))}${Number(res.pendientes || 0) > 0 && Number(res.errores || 0) > 0 ? ` <span class="imp-sub">(${res.pendientes}p/${res.errores}e)</span>` : ""}</strong></div>
    </div>
    ${res.plan_cupo_total > 0 ? `<div class="imp-barra" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Porcentaje de consumo del plan">
      <div class="imp-barra-fill ${color}" style="width:${pct}%"></div>
    </div>` : ""}
    <small class="suave" style="display:block;margin-top:6px">
      ${esc(res.mensaje_alerta)}
      <br>Desglose retornado: <b>${res.facturas_ok}</b> Facturas · <b>${res.nc_ok}</b> N. Crédito · <b>${res.nd_ok}</b> N. Débito · <b>${res.anuladas_ok}</b> Anuladas${res.plan_consumo_previo > 0 ? ` · <b>${res.plan_consumo_previo}</b> consumo previo` : ""}.
      ${numHka ? `<br>Cupo en servidor HKA (${esc(fechaDoc(numHka.en))}): ${numHka.disponibles !== null ? `<b>${numHka.disponibles}</b> disponibles` : ""}${numHka.utilizados !== null ? ` · <b>${numHka.utilizados}</b> usados` : ""}${numHka.total_asignados !== null ? ` de <b>${numHka.total_asignados}</b>` : ""} (${numHka.rangos} rango${numHka.rangos === 1 ? "" : "s"}).` : ""}
      ${conc ? `<br>Snapshot de conciliación Imprenta (${esc(fechaDoc(conc.en))}): <b>${conc.total_cg}</b> en servidor vs <b>${conc.total_local}</b> en FacturaYa${conc.recuperados ? ` · <b>${conc.recuperados}</b> recuperado(s)` : ""}${Number(conc.total_local) !== Number(res.enviadas_ok) ? ` · hoy <b>${res.enviadas_ok}</b> enviadas (toca «Conciliar» para refrescar)` : ""}.` : ""}
    </small>
    <div class="imp-acciones">
      <button type="button" class="boton chico contorno-azul" id="imp-probar-btn" ${estadoImp.configurado ? "" : "disabled"}>🔌 Probar conexión</button>
      ${esTfhkaVisor ? `<button type="button" class="boton chico contorno-azul" id="imp-numeraciones-btn" ${estadoImp.configurado ? "" : "disabled"}>📊 Consultar cupo HKA</button>` : ""}
      <button type="button" class="boton chico contorno-azul" id="imp-conciliar-btn" ${estadoImp.configurado && (estadoImp.proveedor_tipo === "CG_IMPRENTA" || estadoImp.proveedor_tipo === "THE_FACTORY_HKA") ? "" : "disabled"}>🔄 Conciliar con Imprenta</button>
      <button type="button" class="boton chico verde" id="imp-abrir-recarga-btn">➕ Cargar recarga / lote</button>
    </div>
    <p class="suave" id="imp-acc-msg" hidden style="margin:8px 0 0"></p>

    <form id="imp-recarga-form" class="tarjeta" hidden style="margin-top:10px">
      <div class="reng-cab"><span class="etiqueta">➕ REGISTRAR RECARGA / NUEVO LOTE DE NÚMEROS DE CONTROL</span><button type="button" class="boton chico contorno" id="imp-cerrar-recarga">Cerrar</button></div>
      <div class="chips chips-wrap" style="margin-bottom:8px">
        ${PLANES_RAPIDOS.map((p) => `<button type="button" class="chip" data-rec-preset="${p.cupo}" data-rec-nom="${esc(p.nombre)}">+${p.cupo}</button>`).join("")}
      </div>
      ${campo("rec_plan_nombre", "Nombre del plan / lote", "", "text", 'maxlength="80" placeholder="Ej: Emprende II (500 números)"')}
      ${campo("rec_cantidad", "Cantidad de números de control comprados", "500", "number", 'required min="1" max="10000000" step="1"')}
      ${campo("rec_fecha_pago", "📅 Fecha pagada del plan", dia(new Date()), "date", "required")}
      ${campo("rec_fecha_vence", "📅 Vigencia / renovación anual (opcional)", "", "date")}
      ${campo("rec_referencia", "Referencia de pago / factura Imprenta (opcional)", "", "text", 'maxlength="60" placeholder="Ej: FAC-IMP-00123"')}
      ${campo("rec_nota", "Nota (opcional)", "", "text", 'maxlength="200"')}
      ${campo("rec_password", "🔒 Tu contraseña (Administrador o Súper Admin)", "", "password", 'required autocomplete="current-password"')}
      <label class="opcion"><input type="checkbox" id="rec-confirmo" required> ☑️ Confirmo sumar este lote al cupo de Imprenta Digital de este negocio.</label>
      ${ERROR}<button class="boton chico verde" type="submit" id="rec-ir" disabled>Guardar recarga de lote</button>
    </form>

    ${envios.length ? `<details style="margin-top:10px"><summary class="suave" style="cursor:pointer;font-weight:600">📜 Últimos ${envios.length} documentos enviados/retornados (${envios.filter((e) => e.estado === "ENVIADO_OK" || e.estado === "ANULADO_OK").length} OK)</summary>
      <div style="margin-top:6px">${envios.slice(0, 8).map((e) => {
        const pdf = urlSeguraHttps(e.pdf_url);
        const pdfTfhka = !pdf && e.proveedor_tipo === "THE_FACTORY_HKA" && e.control_fiscal ? `/api/documentos/${encodeURIComponent(e.documento_id)}/imprenta-pdf` : "";
        const estCl = e.estado === "ENVIADO_OK" ? "verde" : e.estado === "ANULADO_OK" ? "gris" : "rojo";
        const estLbl = e.estado === "ENVIADO_OK" ? "Retornado OK" : e.estado === "ANULADO_OK" ? "Anulado Imprenta" : "Pendiente";
        const fhAsig = e.fecha_asignacion ? ` · Asignado: ${esc(e.fecha_asignacion)}${e.hora_asignacion ? ` ${esc(e.hora_asignacion)}` : ""}` : "";
        return `<div class="reng" style="padding:8px 10px">
          <div class="reng-cab">
            <span><a href="#/factura/${e.documento_id}"><b>${esc(e.tipo_documento)} ${esc(e.numero_documento)}</b></a>${e.cliente_nombre ? ` · ${esc(e.cliente_nombre)}` : ""}</span>
            <span class="insignia ${estCl}">${estLbl}</span>
          </div>
          <small class="suave">
            ${e.control_fiscal ? `Control: <code>${esc(e.control_fiscal)}</code>` : "Sin N.º de control aún"}${fhAsig}
            · Intentos: ${e.intentos || 1}
            ${pdf ? ` · <a href="${esc(pdf)}" target="_blank" rel="noopener noreferrer">🏛️ PDF oficial Imprenta</a>` : pdfTfhka ? ` · <a href="${esc(pdfTfhka)}" target="_blank" rel="noopener noreferrer">🏛️ PDF oficial HKA</a>` : ""}
            ${e.ultimo_error ? `<br><span class="rojo-txt">Error: ${esc(e.ultimo_error)}</span>` : ""}
          </small>
        </div>`;
      }).join("")}</div>
    </details>` : ""}

    ${recargas.length ? `<details style="margin-top:8px"><summary class="suave" style="cursor:pointer;font-weight:600">🧾 Historial de lotes / pagos cargados (${recargas.length})</summary>
      <div style="margin-top:6px">${recargas.map((r) => `<div class="reng" style="padding:8px 10px">
        <div class="reng-cab"><span><b>${esc(r.plan_nombre)}</b></span><span class="insignia verde">+${esc(String(r.cantidad_numeros))} núm.</span></div>
        <small class="suave">Pagado: <b>${esc(fechaDoc(r.fecha_pago))}</b>${r.fecha_vence ? ` · Vigencia: ${esc(fechaDoc(r.fecha_vence))}` : ""}${r.referencia ? ` · Ref: ${esc(r.referencia)}` : ""}</small>
      </div>`).join("")}</div>
    </details>` : ""}
  </div>`;
}

export const tarjetaMedio = () => `<section class="tarjeta" id="medio-zona"><h2>🧾 Modalidad Digital</h2><p class="suave">Cargando…</p></section>`;

export async function enlazarMedio(alCambiar) {
  const zona = $("#medio-zona"); if (!zona) return;
  const { medio, historial, imprenta, imprenta_estado, providencia_vigente: provVig } = await api("sistema/medio");
  if (!$("#medio-zona")) return;
  const otro = medio === "APP_SENIAT" ? "IMPRENTA_DIGITAL" : medio === "IMPRENTA_DIGITAL" ? "APP_SENIAT" : null;
  const provInicial = imprenta.proveedor_tipo || "";
  const provTipoActual = provInicial || "CG_IMPRENTA";
  const ambInicial = imprenta.ambiente === "PRUEBAS" ? "PRUEBAS" : "PRODUCCION";
  const esCg = provTipoActual === "CG_IMPRENTA";
  const esTfhka = provTipoActual === "THE_FACTORY_HKA";
  const esOficial = esCg || esTfhka;
  const esProdInicial = ambInicial === "PRODUCCION";
  const etqProv = etiquetaProvidencia(null, provVig);
  const textoLeyBase = provVig?.en_transicion
    ? "Emisión digital conforme a las Providencias <b>SNAT/2011/0071</b> y <b>SNAT/2024/000102</b> (en adecuación a <b>SNAT/2026/00093</b>)"
    : "Emisión digital conforme a la Providencia <b>SNAT/2026/00093</b>";

  zona.innerHTML = `<h2>🧾 Modalidad Digital (${esc(etqProv)})</h2>
    <p><span class="etiqueta">MODALIDAD ACTIVA</span><br><strong id="medio-actual">${esc(nombreMedioDinamico(medio, provVig))}</strong></p>
    ${medio === "SIN_DEFINIR" ? `<p class="error">⚠️ Define la modalidad digital antes de activar la numeración en vivo.</p>` : ""}
    <p class="suave">${textoLeyBase} (correlativo <b>00000001</b> y N.º de Control <b>00-00000001</b>).</p>
    <p class="pista" style="margin:6px 0 10px">ℹ️ <b>Aviso SENAT:</b> Si cambias de modalidad o medio de facturación, debes informarlo a la <b>Gerencia Regional de Tributos Internos</b> de tu domicilio fiscal. Mantén además talonarios físicos de contingencia elaborados por imprenta autorizada en tu establecimiento.</p>
    <form id="medio-form">
      <label for="medio">${medio === "SIN_DEFINIR" ? "Seleccionar modalidad" : "Cambiar a"}</label>
      <select id="medio" name="medio">${(otro ? [otro] : ["APP_SENIAT", "IMPRENTA_DIGITAL"]).map((m) => `<option value="${m}">${esc(nombreMedioDinamico(m, provVig))}</option>`).join("")}</select>
      ${campo("motivo", "📝 Motivo del cambio", "", "text", 'required minlength="5" maxlength="300" autocomplete="off"')}
      ${campo("medio_clave", "🔒 Tu contraseña", "", "password", 'required autocomplete="current-password"')}
      <label class="opcion"><input type="checkbox" id="medio-confirmo"> ☑️ Estoy seguro de cambiar la modalidad de facturación digital (define si los números de control fiscal se asignan vía Sistema Digital SENIAT o vía Imprenta Digital Autorizada).</label>
      ${ERROR}<button class="boton chico" type="submit" id="medio-ir" disabled>${medio === "SIN_DEFINIR" ? "Guardar modalidad" : "Cambiar modalidad"}</button></form>
    <section class="aviso-control" id="guia-app-seniat" ${medio === "APP_SENIAT" || medio === "SIN_DEFINIR" ? "" : "hidden"} style="margin-top:12px">
      <strong>📱 Guía rápida · Sistema Digital SENIAT (4 pasos)</strong>
      <ol style="margin:8px 0 8px 18px;padding:0;line-height:1.5">
        <li><b>Emite en FacturaYa:</b> registra la venta para generar el control interno y actualizar inventario y libros.</li>
        <li><b>Emite la factura en el sistema del SENIAT con los mismos datos:</b> usa el botón «📋 Copiar resumen fiscal SENIAT» del detalle.</li>
        <li><b>Copia el N.º de Control al registro de FacturaYa:</b> abre la factura en FacturaYa e ingresa dos veces el N.º de Control oficial del SENIAT.</li>
        <li><b>Entrega al cliente el documento del SENIAT:</b> ese comprobante oficial es el válido ante el cliente.</li>
      </ol>
      <p style="margin:0">⚠️ <b>Importante:</b> El PDF de FacturaYa sin N.º de Control es <b>únicamente de referencia</b> (uso interno).</p>
    </section>
    ${medio === "IMPRENTA_DIGITAL" ? `<hr>
      ${renderVisorImprentaHtml(imprenta_estado)}
      ${imprenta.clave_configurada && !esProdInicial ? `<section class="aviso-anulado" id="imp-aviso-pruebas" style="margin:10px 0">⚠️ <b>IMPRENTA EN AMBIENTE PRUEBAS:</b> Tu empresa opera en <b>Modo Real</b>, pero la Imprenta Digital está configurada en <b>Calidad / Pruebas</b>. La emisión real está bloqueada hasta cambiar a <b>Producción</b> y verificar la conexión abajo.</section>` : ""}
      <hr><h3>🌐 Configuración API y Plan · Imprenta Digital Autorizada</h3>
      <p class="suave"><b>Conectores oficiales:</b> <b>CG La Imprenta Digital (SNAT/INTI/012)</b> y <b>The Factory HKA Venezuela (Emisión v2)</b>, además de proveedores compatibles. La contraseña y el token JWT se guardan cifrados con AES-256-GCM. En modalidad Imprenta Digital los números de control se obtienen exclusivamente desde la API (sin edición manual, conforme a ${esc(provVig?.codigo || "SNAT/2024/000102")}).</p>
      <div id="imp-prod-guia" class="pista" style="margin:6px 0 10px" ${esProdInicial ? "" : "hidden"}>🟢 <b>Checklist de Producción (${esTfhka ? "The Factory HKA" : esCg ? "CG La Imprenta Digital" : "Imprenta"}):</b> 1) Selecciona proveedor e ingresa tu URL y credenciales de <b>Producción</b> · 2) Pulsa <b>«🟢 Probar API de Producción (sin crear factura)»</b> para verificar conexión sin consumir correlativos · 3) Guarda la configuración.</div>
      <form id="imp-form">
        <label for="imp_proveedor_tipo">Empresa de Imprenta Digital</label>
        <select id="imp_proveedor_tipo" name="imp_proveedor_tipo">
          <option value="CG_IMPRENTA" ${esCg ? "selected" : ""}>🏛️ CG La Imprenta Digital, C.A.</option>
          <option value="THE_FACTORY_HKA" ${esTfhka ? "selected" : ""}>🏭 The Factory HKA Venezuela, C.A.</option>
          <option value="GENERICO" ${!esOficial ? "selected" : ""}>🌐 Otro proveedor autorizado (API genérica)</option>
        </select>
        <label for="imp_ambiente">Ambiente</label>
        <select id="imp_ambiente" name="imp_ambiente">
          <option value="PRODUCCION" ${esProdInicial ? "selected" : ""}>🟢 Producción (Fiscal en vivo)</option>
          <option value="PRUEBAS" ${!esProdInicial ? "selected" : ""}>🧪 Calidad / Pruebas (Sandbox / Demo)</option>
        </select>
        ${campo("imp_proveedor", "Nombre del proveedor", imprenta.proveedor || (esCg ? "CG La Imprenta Digital, C.A." : esTfhka ? "The Factory HKA Venezuela, C.A." : ""), "text", 'required maxlength="60" autocomplete="off" placeholder="Ej: The Factory HKA Venezuela, C.A."')}
        ${campo("imp_url", "URL base única de la API (https://…)", imprenta.url || (esCg && !esProdInicial ? HOST_CG_CALIDAD : esTfhka ? (esProdInicial ? HOST_TFHKA_PROD : HOST_TFHKA_DEMO) : ""), "url", `required maxlength="200" autocomplete="off" placeholder="${esTfhka ? (esProdInicial ? HOST_TFHKA_PROD : HOST_TFHKA_DEMO) : esCg ? (esProdInicial ? HOST_CG_PROD_EJEMPLO : HOST_CG_CALIDAD) : "https://api.imprenta.ejemplo/"}"`)}
        <small class="error" id="imp-url-aviso" hidden style="display:block;margin:-4px 0 8px"></small>
        <label for="imp_usuario" id="lbl-imp-usuario">${esTfhka ? "Usuario API (The Factory HKA)" : esCg ? "Correo / Usuario API (CG)" : "Usuario o RIF"}</label>
        <input id="imp_usuario" name="imp_usuario" type="text" value="${esc(imprenta.usuario || "")}" ${esOficial ? "required " : ""}maxlength="100" autocomplete="off" placeholder="${esTfhka ? "Ej: usuario_tfhka" : "usuario@empresa.com"}">
        <label for="imp_clave" id="lbl-imp-clave">${imprenta.clave_configurada ? `Contraseña API / Token (••••${esc(imprenta.clave_final)}; vacío para conservar)` : (esTfhka ? "Clave API (The Factory HKA)" : esCg ? "Contraseña API (CG)" : "Token / API Key")}</label>
        <div style="display:flex;gap:6px;align-items:center;margin-bottom:8px">
          <input id="imp_clave" name="imp_clave" type="password" value="" style="flex:1;margin:0" maxlength="200" autocomplete="new-password"${imprenta.clave_configurada ? "" : " required"} placeholder="Contraseña o clave API">
          <button type="button" class="boton chico contorno" id="imp-ver-clave" style="width:auto;white-space:nowrap;margin:0" aria-label="Mostrar u ocultar clave API">👁️ Ver</button>
        </div>
        <label for="imp_serie" id="lbl-imp-serie">${esTfhka ? "Serie de facturación (opcional en HKA; dejar vacío)" : "Serie de facturación (ej: A)"}</label>
        <input id="imp_serie" name="imp_serie" type="text" value="${esc(esTfhka ? (imprenta.serie || "") : (imprenta.serie || "A"))}" maxlength="10" autocomplete="off" placeholder="${esTfhka ? "(vacío)" : "A"}">
        <div id="imp-sucursal-box" ${esOficial ? "" : "hidden"} style="margin:6px 0 8px">
          <label for="imp_sucursal" id="lbl-imp-sucursal">${esCg ? "Sucursal CG (opcional — ej: Sucursal Este · máx. 300 car.)" : "Sucursal HKA (opcional — dejar vacío)"}</label>
          <input id="imp_sucursal" name="imp_sucursal" type="text" value="${esc(imprenta.sucursal || "")}" maxlength="${esCg ? "300" : "10"}" autocomplete="off" placeholder="${esCg ? "Opcional (ej: Sucursal Norte)" : "(vacío)"}">
        </div>
        <details id="imp-tfhka-extra" ${esTfhka ? "" : "hidden"} style="margin:6px 0 10px">
          <summary class="suave" style="cursor:pointer;font-weight:600">⚙️ Opciones avanzadas de HKA (opcional — normalmente no se tocan)</summary>
          <div style="margin-top:8px">
            <label class="opcion"><input type="checkbox" id="imp_reservar_previo" ${imprenta.reservar_previo ? "checked" : ""}> <span>📋 Reservar numeración previa (<code>AsignarNumeraciones</code>) — solo si HKA te lo exige; normalmente dejar desmarcado</span></label>
          </div>
        </details>

        <div style="margin:10px 0 12px">
          <button type="button" class="boton chico ${esProdInicial ? "verde" : "contorno-azul"}" id="imp-probar-prod-btn">${esProdInicial ? "🟢 Probar API de Producción (sin crear factura)" : "🧪 Probar API de Pruebas (sin crear factura)"}</button>
          <div id="imp-prod-test-res" class="tarjeta" hidden style="margin-top:8px"></div>
        </div>

        <hr><span class="etiqueta">📦 PLAN CONTRATADO Y FECHA PAGADA (VISOR DEL CLIENTE)</span>
        <div class="chips chips-wrap" style="margin:6px 0 8px">
          ${PLANES_RAPIDOS.map((p) => `<button type="button" class="chip" data-plan-preset="${p.cupo}" data-plan-nom="${esc(p.nombre)}">${p.cupo} núm.</button>`).join("")}
        </div>
        ${campo("imp_plan_nombre", "Nombre del plan contratado", imprenta.plan_nombre || "", "text", 'maxlength="80" placeholder="Ej: Emprende II (500 números)"')}
        ${campo("imp_plan_cupo_total", "Cupo total de números de control contratados", imprenta.plan_cupo_total ? String(imprenta.plan_cupo_total) : "", "number", 'min="0" max="10000000" step="1" placeholder="Ej: 500"')}
        ${campo("imp_plan_fecha_pago", "📅 Fecha pagada del plan", imprenta.plan_fecha_pago || "", "date")}
        ${campo("imp_plan_fecha_vence", "📅 Vigencia / renovación anual (opcional)", imprenta.plan_fecha_vence || "", "date")}
        ${campo("imp_plan_consumo_previo", "Documentos ya usados fuera de FacturaYa (opcional)", imprenta.plan_consumo_previo ? String(imprenta.plan_consumo_previo) : "0", "number", 'min="0" max="10000000" step="1"')}
        ${campo("imp_plan_nota", "Nota interna del plan (opcional)", imprenta.plan_nota || "", "text", 'maxlength="200" placeholder="Ej: Almacenamiento anual activo"')}

        ${campo("imp_password", "🔒 Tu contraseña (Administrador o Súper Admin)", "", "password", 'required autocomplete="current-password"')}
        <label class="opcion"><input type="checkbox" id="imp-confirmo" required> ☑️ Estoy seguro de guardar o modificar la API y el plan de Imprenta Digital de este negocio.</label>
        ${ERROR}<button class="boton chico" type="submit" id="imp-ir" disabled>Guardar API y Plan de Imprenta</button></form>
      ${puede("super") && (esTfhka || esCg) && imprenta.ambiente === "PRUEBAS" && imprenta.clave_configurada ? `<hr>
        <details id="imp-cert-box">
          <summary style="cursor:pointer;font-weight:700">${esCg
            ? "🧪 Suite de Certificación Calidad (CG La Imprenta Digital, C.A. · 13 pruebas · Solo Súper Admin)"
            : "🧪 Suite de Certificación Demo (The Factory HKA Venezuela, C.A. · 21 pruebas · Solo Súper Admin)"}</summary>
          <p class="suave" style="margin:8px 0">${esCg
            ? "Ejecuta los 13 escenarios de certificación contra el ambiente de Calidad de CG La Imprenta Digital, C.A. (IVA 16%, 8%, 31%, Exento, Mixta, Multi-renglón, Nota de Crédito Total, Nota de Crédito Parcial por productos, Nota de Débito, Anulación, Consulta en línea y 2 validaciones de error) <b>exclusivamente en ambiente Pruebas/Calidad</b>, sin tocar tus facturas ni correlativos locales."
            : "Ejecuta los 21 escenarios oficiales requeridos por The Factory HKA Venezuela, C.A. (IVA 16%, 8%, 31%, Exento, Percibido, Mixta, USD+VES, USD pagada en Bs, IGTF 3%, Descuento por renglón y global, 25 ítems, NC Total/Parcial, ND, Retención IVA 75%/100%, ISLR, Guía de Despacho y 2 validaciones de error) <b>exclusivamente en ambiente Demo</b>, sin tocar tus facturas ni correlativos locales."}</p>
          <form id="imp-cert-form">
            ${campo("imp_cert_inicio", esCg ? "Número de documento inicial para la batería Calidad CG" : "Número de documento inicial para la batería Demo", "100", "number", 'required min="1" max="99999000" step="1"')}
            ${campo("imp_cert_email", "Correo de prueba para el comprador (opcional; vacío = certificacion@facturayave.com)", "", "email", 'maxlength="120" placeholder="certificacion@facturayave.com"')}
            ${esCg ? `<label class="opcion"><input type="checkbox" id="imp_cert_anulacion" checked> <span>Incluir prueba de anulación fiscal (<code>cancel_invoice</code>)</span></label>` : ""}
            <label class="opcion"><input type="checkbox" id="imp_cert_errores" checked> Incluir las 2 pruebas de rechazo controlado (duplicado + campos faltantes)</label>
            ${campo("imp_cert_password", "🔒 Tu contraseña (Súper Administrador)", "", "password", 'required autocomplete="current-password"')}
            <label class="opcion"><input type="checkbox" id="imp_cert_confirmo" required> ☑️ ${esCg
              ? "Confirmo ejecutar la batería de certificación únicamente en el ambiente Calidad / Pruebas de CG La Imprenta Digital, C.A."
              : "Confirmo ejecutar la batería de certificación únicamente en el ambiente Demo de The Factory HKA Venezuela, C.A."}</label>
            ${ERROR}<button class="boton chico morado" type="submit" id="imp-cert-ir" disabled>${esCg
              ? "🚀 Ejecutar batería Calidad CG (13 pruebas)"
              : "🚀 Ejecutar batería Demo (21 pruebas)"}</button>
          </form>
          <div id="imp-cert-res" hidden style="margin-top:12px"></div>
        </details>` : ""}` : `<p class="pista" style="margin-top:10px">🔌 <b>¿Quieres conectar The Factory HKA Venezuela, C.A. o CG La Imprenta Digital, C.A.?</b> Cambia primero la modalidad arriba a <b>Imprenta Digital Autorizada (API)</b> para abrir el formulario de credenciales, el contador de folios y el botón de prueba.</p>`}
    ${puede("admin") || puede("super") ? `<hr><section id="card-control-fiscal-formatos">
      <h3>🔢 Formatos válidos de N.º de Control manual (APP_SENIAT)</h3>
      <p class="suave">Expresiones regulares admitidas al registrar manualmente el N.º de Control (una por línea; por defecto <code>^\\d{2}-\\d{8}$</code>, ej.: <code>00-00000001</code>). Máximo 10 formatos.</p>
      <form id="form-control-formatos">
        <label for="ctrl_formatos">Formatos permitidos (regex, uno por línea)</label>
        <textarea id="ctrl_formatos" name="formatos" rows="3" maxlength="900" required placeholder="^\\d{2}-\\d{8}$">^\\d{2}-\\d{8}$</textarea>
        ${ERROR}
        <div class="dos-botones">
          <button type="button" class="boton chico contorno-azul" id="ctrl-formatos-defecto">Restaurar por defecto</button>
          <button type="submit" class="boton chico verde" id="ctrl-formatos-guardar">Guardar formatos</button>
        </div>
      </form>
    </section>` : ""}
    ${historial.length ? `<small class="suave">Historial: ${historial.map((h) => `${esc(String(h.cambiado_en).slice(0, 10))}: ${esc(NOMBRE_MEDIO[h.medio_anterior] ?? h.medio_anterior)} → ${esc(NOMBRE_MEDIO[h.medio_nuevo] ?? h.medio_nuevo)}${h.por ? ` (${esc(h.por)})` : ""}`).join(" · ")}</small>` : ""}`;

  const selMedioEl = $("#medio");
  const guiaSeniatEl = $("#guia-app-seniat");
  const sincronizarGuiaSeniat = () => {
    if (!guiaSeniatEl) return;
    guiaSeniatEl.hidden = !(medio === "APP_SENIAT" || selMedioEl?.value === "APP_SENIAT");
  };
  selMedioEl?.addEventListener("change", sincronizarGuiaSeniat);
  sincronizarGuiaSeniat();

  if ($("#form-control-formatos")) {
    let formatosDefecto = "^\\d{2}-\\d{8}$";
    api("sistema/parametros-fiscales")
      .then((pf) => {
        if (pf?.defecto) formatosDefecto = String(pf.defecto);
        const ta = $("#ctrl_formatos");
        if (ta && pf?.control_fiscal_formatos_raw) ta.value = String(pf.control_fiscal_formatos_raw);
      })
      .catch(() => {});
    $("#ctrl-formatos-defecto")?.addEventListener("click", () => {
      const ta = $("#ctrl_formatos");
      if (ta) ta.value = formatosDefecto;
    });
    enviar($("#form-control-formatos"), async (d) => {
      const r = await api("sistema/parametros-fiscales/control-fiscal-formatos", "PUT", { formatos: d.formatos });
      if ($("#ctrl_formatos") && r?.control_fiscal_formatos_raw) $("#ctrl_formatos").value = r.control_fiscal_formatos_raw;
      aviso("Formatos de N.º de Control guardados ✅");
    });
  }

  $("#medio-confirmo").addEventListener("change", () => { $("#medio-ir").disabled = !$("#medio-confirmo").checked; });
  $("#imp-confirmo")?.addEventListener("change", () => { actualizarBotonImp(); });
  $("#rec-confirmo")?.addEventListener("change", () => { $("#rec-ir").disabled = !$("#rec-confirmo").checked; });
  $("#imp_cert_confirmo")?.addEventListener("change", () => { $("#imp-cert-ir").disabled = !$("#imp_cert_confirmo").checked; });

  // Autocompletado inteligente al elegir CG Imprenta Digital o The Factory HKA y cambiar ambiente
  const selTipo = $("#imp_proveedor_tipo");
  const selAmb = $("#imp_ambiente");
  const inpUrl = $("#imp_url");
  const inpProv = $("#imp_proveedor");
  const inpSerie = $("#imp_serie");
  const boxSucursal = $("#imp-sucursal-box");
  const lblSucursal = $("#lbl-imp-sucursal");
  const inpSucursal = $("#imp_sucursal");
  const boxTfhka = $("#imp-tfhka-extra");
  const urlAviso = $("#imp-url-aviso");
  const prodGuia = $("#imp-prod-guia");
  let urlConErrorAmbiente = false;
  const actualizarBotonImp = () => {
    const btnImp = $("#imp-ir");
    const chkImp = $("#imp-confirmo");
    if (btnImp) btnImp.disabled = !chkImp?.checked || urlConErrorAmbiente;
  };
  const validarAvisoUrlAmbiente = () => {
    if (!urlAviso || !selTipo || !selAmb || !inpUrl) return;
    if (prodGuia) prodGuia.hidden = selAmb.value !== "PRODUCCION";
    const u = inpUrl.value.trim().toLowerCase();
    let msg = "";
    if (selTipo.value === "CG_IMPRENTA" && selAmb.value === "PRODUCCION" && u.includes("calidad.cgimprenta.digital")) {
      msg = "⚠️ Seleccionaste Producción, pero la URL todavía apunta a Calidad (Pruebas). Pega la URL de Producción entregada por CG para este cliente.";
    } else if (selTipo.value === "CG_IMPRENTA" && selAmb.value === "PRUEBAS" && u.includes("produccion.cgimprenta.digital")) {
      msg = "🛑 Bloqueado: seleccionaste Calidad/Pruebas pero la URL apunta a Producción de CG.";
    } else if (selTipo.value === "THE_FACTORY_HKA" && selAmb.value === "PRODUCCION" && u.includes("demoemisionv2.thefactoryhka.com.ve")) {
      msg = "⚠️ Seleccionaste Producción, pero la URL todavía apunta a Demo. Usa https://emisionv2.thefactoryhka.com.ve/ cuando pases a Producción.";
    } else if (selTipo.value === "THE_FACTORY_HKA" && selAmb.value === "PRUEBAS" && u.includes("emisionv2.thefactoryhka.com.ve") && !u.includes("demoemisionv2")) {
      msg = "🛑 Bloqueado: seleccionaste Pruebas/Demo pero la URL apunta a Producción de The Factory HKA.";
    }
    urlConErrorAmbiente = Boolean(msg);
    urlAviso.textContent = msg;
    urlAviso.hidden = !msg;
    actualizarBotonImp();
  };
  const btnProbarProd = $("#imp-probar-prod-btn");
  const boxProdRes = $("#imp-prod-test-res");
  const actualizarTextoBtnProbarProd = () => {
    if (!btnProbarProd || !selAmb) return;
    const esProd = selAmb.value === "PRODUCCION";
    btnProbarProd.textContent = esProd
      ? "🟢 Probar API de Producción (sin crear factura)"
      : "🧪 Probar API de Pruebas (sin crear factura)";
    btnProbarProd.className = `boton chico ${esProd ? "verde" : "contorno-azul"}`;
  };
  const limpiarResultadoProbe = () => {
    if (boxProdRes) {
      boxProdRes.hidden = true;
      boxProdRes.innerHTML = "";
    }
  };
  const aplicarPresetImprenta = (cambioTipo = false) => {
    if (!selTipo) return;
    const tipo = selTipo.value;
    const esProd = (selAmb?.value || "PRODUCCION") === "PRODUCCION";
    if (boxTfhka) boxTfhka.hidden = tipo !== "THE_FACTORY_HKA";
    if (boxSucursal) boxSucursal.hidden = tipo !== "CG_IMPRENTA" && tipo !== "THE_FACTORY_HKA";
    if (lblSucursal) {
      lblSucursal.textContent =
        tipo === "CG_IMPRENTA"
          ? "Sucursal CG (opcional — ej: Sucursal Este · máx. 300 car.)"
          : "Sucursal HKA (opcional — dejar vacío)";
    }
    if (inpSucursal) {
      inpSucursal.maxLength = tipo === "CG_IMPRENTA" ? 300 : 10;
      inpSucursal.placeholder = tipo === "CG_IMPRENTA" ? "Opcional (ej: Sucursal Norte)" : "(vacío)";
    }
    if (prodGuia) {
      const nombreGuia = tipo === "THE_FACTORY_HKA" ? "The Factory HKA" : tipo === "CG_IMPRENTA" ? "CG La Imprenta Digital" : "Imprenta";
      prodGuia.innerHTML = `🟢 <b>Checklist de Producción (${esc(nombreGuia)}):</b> 1) Selecciona proveedor e ingresa tu URL y credenciales de <b>Producción</b> · 2) Pulsa <b>«🟢 Probar API de Producción (sin crear factura)»</b> para verificar conexión sin consumir correlativos · 3) Guarda la configuración.`;
    }
    if (tipo === "CG_IMPRENTA") {
      if (cambioTipo || !inpProv.value.trim() || /the\s*factory/i.test(inpProv.value)) inpProv.value = "CG La Imprenta Digital, C.A.";
      if (!esProd && (!inpUrl.value.trim() || /thefactoryhka|miimprenta/i.test(inpUrl.value))) {
        inpUrl.value = HOST_CG_CALIDAD;
      } else if (esProd && (!inpUrl.value.trim() || /thefactoryhka|calidad\.cgimprenta/i.test(inpUrl.value))) {
        inpUrl.value = imprenta.url && !/thefactoryhka|calidad\.cgimprenta/i.test(imprenta.url) ? imprenta.url : "";
      }
      if (cambioTipo && !inpSerie.value.trim()) inpSerie.value = "A";
    } else if (tipo === "THE_FACTORY_HKA") {
      if (cambioTipo || !inpProv.value.trim() || /cg\s*(la\s*)?imprenta/i.test(inpProv.value)) inpProv.value = "The Factory HKA Venezuela, C.A.";
      const urlAct = inpUrl.value.trim();
      const esUrlConocida = !urlAct || /cgimprenta|thefactoryhka|miimprenta/i.test(urlAct);
      if (esUrlConocida) {
        inpUrl.value = esProd ? HOST_TFHKA_PROD : HOST_TFHKA_DEMO;
      }
      if (cambioTipo && inpSerie.value.trim().toUpperCase() === "A") inpSerie.value = "";
    } else if (cambioTipo) {
      if (/cg\s*(la\s*)?imprenta|the\s*factory/i.test(inpProv.value)) inpProv.value = "";
      if (/cgimprenta\.digital|thefactoryhka\.com\.ve/i.test(inpUrl.value)) inpUrl.value = "";
    }
    const lblUsu = $("#lbl-imp-usuario");
    const inpUsu = $("#imp_usuario");
    const lblClave = $("#lbl-imp-clave");
    const inpClave = $("#imp_clave");
    const lblSerie = $("#lbl-imp-serie");
    const mismaClaveGuardadaDisponible = Boolean(imprenta.clave_configurada && provInicial && tipo === provInicial);
    if (cambioTipo) {
      if (inpClave) {
        inpClave.value = "";
      }
      if (inpUsu) {
        if (tipo !== provInicial) {
          inpUsu.value = "";
        } else if (!inpUsu.value.trim() && imprenta.usuario) {
          inpUsu.value = imprenta.usuario;
        }
      }
      if (tipo === provInicial && inpUrl && !inpUrl.value.trim() && imprenta.url) {
        inpUrl.value = imprenta.url;
      }
    }
    if (lblUsu) {
      lblUsu.textContent =
        tipo === "THE_FACTORY_HKA"
          ? "Usuario API (The Factory HKA)"
          : tipo === "CG_IMPRENTA"
            ? "Correo / Usuario API (CG)"
            : "Usuario o RIF";
    }
    if (inpUsu) {
      inpUsu.placeholder = tipo === "THE_FACTORY_HKA" ? "Ej: usuario_tfhka" : "usuario@empresa.com";
      inpUsu.required = tipo === "THE_FACTORY_HKA" || tipo === "CG_IMPRENTA";
    }
    if (inpUrl) {
      inpUrl.placeholder =
        tipo === "THE_FACTORY_HKA"
          ? (esProd ? HOST_TFHKA_PROD : HOST_TFHKA_DEMO)
          : tipo === "CG_IMPRENTA"
            ? (esProd ? HOST_CG_PROD_EJEMPLO : HOST_CG_CALIDAD)
            : "https://api.imprenta.ejemplo/";
    }
    if (lblClave) {
      lblClave.textContent = mismaClaveGuardadaDisponible
        ? `Contraseña API / Token (••••${imprenta.clave_final}; vacío para conservar)`
        : tipo === "THE_FACTORY_HKA"
          ? "Clave API única (The Factory HKA)"
          : tipo === "CG_IMPRENTA"
            ? "Contraseña API única (CG)"
            : "Token / API Key único";
    }
    if (inpClave) {
      inpClave.required = !mismaClaveGuardadaDisponible;
      inpClave.placeholder = "Contraseña o clave API";
    }
    if (lblSerie) {
      lblSerie.textContent =
        tipo === "THE_FACTORY_HKA"
          ? "Serie de facturación (opcional en HKA; dejar vacío)"
          : "Serie de facturación (ej: A)";
    }
    if (inpSerie) {
      inpSerie.placeholder = tipo === "THE_FACTORY_HKA" ? "(vacío)" : "A";
    }
    actualizarTextoBtnProbarProd();
    validarAvisoUrlAmbiente();
  };
  selTipo?.addEventListener("change", () => { limpiarResultadoProbe(); aplicarPresetImprenta(true); });
  selAmb?.addEventListener("change", () => { limpiarResultadoProbe(); aplicarPresetImprenta(false); });
  inpUrl?.addEventListener("input", () => { limpiarResultadoProbe(); validarAvisoUrlAmbiente(); });
  $("#imp_usuario")?.addEventListener("input", limpiarResultadoProbe);
  $("#imp_clave")?.addEventListener("input", limpiarResultadoProbe);
  btnProbarProd?.addEventListener("click", async () => {
    const provTipo = selTipo?.value || "CG_IMPRENTA";
    const amb = selAmb?.value || "PRODUCCION";
    const urlVal = inpUrl?.value?.trim() || "";
    const usuVal = $("#imp_usuario")?.value?.trim() || "";
    const claveVal = $("#imp_clave")?.value || "";
    if (!urlVal) {
      if (boxProdRes) {
        boxProdRes.hidden = false;
        boxProdRes.innerHTML = `<p class="error">⚠️ Ingresa la URL base HTTPS de tu Imprenta Digital antes de probar la conexión.</p>`;
      }
      aviso("Ingresa la URL base de la API primero.");
      return;
    }
    if ((provTipo === "CG_IMPRENTA" || provTipo === "THE_FACTORY_HKA") && !usuVal) {
      if (boxProdRes) {
        boxProdRes.hidden = false;
        boxProdRes.innerHTML = `<p class="error">⚠️ Escribe el usuario de tu cuenta API antes de probar la conexión.</p>`;
      }
      aviso("Ingresa el usuario de la API primero.");
      return;
    }
    if (urlConErrorAmbiente) {
      if (boxProdRes) {
        boxProdRes.hidden = false;
        boxProdRes.innerHTML = `<p class="error">${esc(urlAviso?.textContent || "Corrige el cruce entre ambiente y URL antes de probar.")}</p>`;
      }
      return;
    }
    const mismaClaveGuardadaDisponible = Boolean(imprenta.clave_configurada && provInicial && provTipo === provInicial);
    if (!claveVal && !mismaClaveGuardadaDisponible) {
      if (boxProdRes) {
        boxProdRes.hidden = false;
        boxProdRes.innerHTML = `<p class="error">⚠️ Escribe la contraseña o clave API única de este proveedor para probar la conexión.</p>`;
      }
      aviso("Ingresa la contraseña o clave API primero.");
      return;
    }
    const labelOriginal = btnProbarProd.textContent;
    btnProbarProd.disabled = true;
    btnProbarProd.textContent = "⏳ Verificando conexión de solo lectura…";
    if (boxProdRes) {
      boxProdRes.hidden = false;
      boxProdRes.innerHTML = `<p class="suave">⏳ Autenticando contra ${esc(urlVal)} en modo de solo lectura (sin emitir facturas)…</p>`;
    }
    try {
      const r = await api("sistema/imprenta/probar", "POST", {
        proveedor_tipo: provTipo,
        proveedor: inpProv?.value?.trim() || "",
        url: urlVal,
        usuario: usuVal,
        clave: claveVal,
        usar_clave_guardada: mismaClaveGuardadaDisponible,
        ambiente: amb,
        serie: inpSerie?.value?.trim() || "",
        sucursal: $("#imp_sucursal")?.value?.trim() || "",
      });
      const enVivo = r.verificacion_en_vivo !== false;
      if (boxProdRes) {
        boxProdRes.hidden = false;
        boxProdRes.innerHTML = `<div class="reng-cab"><span class="etiqueta">${enVivo ? "✅ CONEXIÓN VERIFICADA" : "ℹ️ PARÁMETROS VÁLIDOS (SIN PRUEBA EN VIVO)"}</span><span class="insignia ${enVivo ? "verde" : "gris"}">0 facturas emitidas · Solo lectura</span></div>
          <p class="suave" style="margin:6px 0 4px"><b>${esc(r.mensaje || "Conexión verificada correctamente.")}</b></p>
          <small class="suave">Proveedor: <b>${esc(r.proveedor_tipo || provTipo)}</b> · Ambiente: <b>${esc(r.ambiente || amb)}</b> · URL: <code>${esc(r.url || urlVal)}</code>${r.endpoint_verificado ? `<br>Endpoint verificado: <code>${esc(r.endpoint_verificado)}</code>` : ""}<br>🛡️ Garantía fiscal: <b>0 facturas emitidas · 0 correlativos consumidos</b>.</small>`;
      }
      aviso(enVivo ? "Conexión API verificada sin crear facturas ✅" : "Formato validado (proveedor genérico sin endpoint de prueba)");
    } catch (e) {
      if (boxProdRes) {
        boxProdRes.hidden = false;
        boxProdRes.innerHTML = `<p class="error">⚠️ ${esc(e.message)}</p>`;
      }
      aviso(e.message);
    } finally {
      btnProbarProd.disabled = false;
      btnProbarProd.textContent = labelOriginal;
    }
  });
  $("#imp-ver-clave")?.addEventListener("click", () => {
    const inp = $("#imp_clave");
    const btn = $("#imp-ver-clave");
    if (!inp || !btn) return;
    const mostrar = inp.type === "password";
    inp.type = mostrar ? "text" : "password";
    btn.textContent = mostrar ? "🙈 Ocultar" : "👁️ Ver";
  });
  $("#imp_usuario")?.addEventListener("paste", (ev) => {
    const txt = ev.clipboardData?.getData("text");
    if (txt && /[\r\n\u200B-\u200D\uFEFF]/.test(txt)) {
      ev.preventDefault();
      $("#imp_usuario").value = txt.replace(/[\s\u200B-\u200D\uFEFF]+/g, "");
    }
  });
  $("#imp_clave")?.addEventListener("paste", (ev) => {
    const txt = ev.clipboardData?.getData("text");
    if (txt && /[\r\n\u200B-\u200D\uFEFF]/.test(txt)) {
      ev.preventDefault();
      $("#imp_clave").value = txt.replace(/[\r\n\u200B-\u200D\uFEFF]+/g, "").trim();
    }
  });
  validarAvisoUrlAmbiente();

  // Chips rápidos de plan en configuración y en recarga
  zona.querySelectorAll("[data-plan-preset]").forEach((btn) =>
    btn.addEventListener("click", () => {
      $("#imp_plan_cupo_total").value = btn.dataset.planPreset;
      $("#imp_plan_nombre").value = btn.dataset.planNom;
      if (!$("#imp_plan_fecha_pago").value) $("#imp_plan_fecha_pago").value = dia(new Date());
    })
  );
  zona.querySelectorAll("[data-rec-preset]").forEach((btn) =>
    btn.addEventListener("click", () => {
      $("#rec_cantidad").value = btn.dataset.recPreset;
      $("#rec_plan_nombre").value = btn.dataset.recNom;
    })
  );

  // Botones del visor: Probar conexión, Conciliar con CG y Recarga
  const msgAcc = $("#imp-acc-msg");
  const mostrarMsg = (txt, esErr = false) => {
    if (!msgAcc) return;
    msgAcc.hidden = false;
    msgAcc.className = esErr ? "error" : "suave";
    msgAcc.textContent = txt;
  };
  $("#imp-probar-btn")?.addEventListener("click", async () => {
    const b = $("#imp-probar-btn");
    b.disabled = true;
    mostrarMsg("Conectando con tu Imprenta Digital (solo lectura, sin emitir facturas)…");
    try {
      const r = await api("sistema/imprenta/probar", "POST", {});
      const enVivo = r.verificacion_en_vivo !== false;
      aviso(enVivo ? "Conexión con Imprenta Digital OK (0 facturas emitidas) ✅" : "Parámetros validados (proveedor genérico sin prueba en vivo)");
      const prefMsg = enVivo ? "✅" : "ℹ️";
      if (r.imprenta_estado) {
        await enlazarMedio(alCambiar);
        const msgPost = $("#imp-acc-msg");
        if (msgPost) {
          msgPost.hidden = false;
          msgPost.className = "suave";
          msgPost.textContent = `${prefMsg} ${r.mensaje || "Conexión verificada correctamente."} (0 facturas emitidas · 0 correlativos consumidos).`;
        }
      } else {
        mostrarMsg(`${prefMsg} ${r.mensaje || "Conexión verificada correctamente."} (0 facturas emitidas · 0 correlativos consumidos).`);
        b.disabled = false;
      }
    } catch (e) {
      mostrarMsg(`⚠️ ${e.message}`, true);
      b.disabled = false;
    }
  });
  $("#imp-numeraciones-btn")?.addEventListener("click", async () => {
    const b = $("#imp-numeraciones-btn");
    b.disabled = true;
    mostrarMsg("Consultando cupo de numeraciones en línea en The Factory HKA…");
    try {
      const r = await api("sistema/imprenta/numeraciones", "POST", {});
      const n = r.numeraciones || {};
      const txt =
        n.disponibles !== null && n.disponibles !== undefined
          ? `✅ Cupo HKA en línea: ${n.disponibles} disponibles · ${n.utilizados ?? 0} usados${n.total_asignados ? ` de ${n.total_asignados}` : ""} (${n.rangos ?? 0} rango(s)).`
          : `✅ Consulta HKA OK (${n.rangos ?? 0} rango(s) de numeración encontrados).`;
      aviso("Cupo HKA actualizado ✅");
      await enlazarMedio(alCambiar);
      const msgPost = $("#imp-acc-msg");
      if (msgPost) {
        msgPost.hidden = false;
        msgPost.className = "suave";
        msgPost.textContent = txt;
      }
    } catch (e) {
      mostrarMsg(`⚠️ ${e.message}`, true);
      b.disabled = false;
    }
  });
  $("#imp-conciliar-btn")?.addEventListener("click", async () => {
    const b = $("#imp-conciliar-btn");
    b.disabled = true;
    mostrarMsg("Consultando documentos emitidos en tu Imprenta Digital…");
    try {
      const r = await api("sistema/imprenta/conciliar", "POST", {});
      const c = r.conciliacion || {};
      aviso(`Conciliación lista: ${c.total_cg ?? 0} en servidor · ${c.total_local ?? 0} en FacturaYa${c.recuperados ? ` · ${c.recuperados} recuperado(s)` : ""} ✅`);
      await enlazarMedio(alCambiar);
    } catch (e) {
      mostrarMsg(`⚠️ ${e.message}`, true);
      b.disabled = false;
    }
  });
  $("#imp-abrir-recarga-btn")?.addEventListener("click", () => {
    const f = $("#imp-recarga-form");
    if (f) f.hidden = !f.hidden;
  });
  $("#imp-cerrar-recarga")?.addEventListener("click", () => {
    const f = $("#imp-recarga-form");
    if (f) f.hidden = true;
  });

  if ($("#imp-recarga-form")) {
    enviar($("#imp-recarga-form"), async (d) => {
      await api("sistema/imprenta/recarga", "POST", {
        plan_nombre: d.rec_plan_nombre,
        cantidad_numeros: Number(d.rec_cantidad),
        fecha_pago: d.rec_fecha_pago,
        fecha_vence: d.rec_fecha_vence,
        referencia: d.rec_referencia,
        nota: d.rec_nota,
        password: d.rec_password,
        confirmo: $("#rec-confirmo")?.checked,
      });
      aviso("Recarga de lote registrada ✅");
      await enlazarMedio(alCambiar);
    });
  }

  if ($("#imp-form")) {
    enviar($("#imp-form"), async (d) => {
      await api("sistema/imprenta", "POST", {
        proveedor_tipo: d.imp_proveedor_tipo,
        proveedor: d.imp_proveedor,
        url: d.imp_url,
        usuario: d.imp_usuario,
        clave: d.imp_clave,
        ambiente: d.imp_ambiente,
        serie: d.imp_serie,
        sucursal: d.imp_sucursal || "",
        reservar_previo: Boolean($("#imp_reservar_previo")?.checked),
        plan_nombre: d.imp_plan_nombre,
        plan_cupo_total: d.imp_plan_cupo_total === "" ? undefined : Number(d.imp_plan_cupo_total),
        plan_fecha_pago: d.imp_plan_fecha_pago,
        plan_fecha_vence: d.imp_plan_fecha_vence,
        plan_consumo_previo: d.imp_plan_consumo_previo === "" ? 0 : Number(d.imp_plan_consumo_previo),
        plan_nota: d.imp_plan_nota,
        password: d.imp_password,
        confirmo: $("#imp-confirmo")?.checked,
      });
      aviso("API y plan de Imprenta Digital guardados ✅");
      await alCambiar();
    });
  }

  if ($("#imp-cert-form")) {
    enviar($("#imp-cert-form"), async (d) => {
      const provNombreCert = esCg ? "CG La Imprenta Digital" : "The Factory HKA";
      const rutaCert = esCg ? "sistema/imprenta/certificar-cg" : "sistema/imprenta/certificar-tfhka";
      const box = $("#imp-cert-res");
      if (box) {
        box.hidden = false;
        box.innerHTML = `<p class="suave">⏳ Ejecutando batería de certificación contra ${esc(provNombreCert)}… esto puede tardar unos segundos.</p>`;
      }
      const payloadCert = {
        numero_inicio: Number(d.imp_cert_inicio) || 100,
        email_prueba: d.imp_cert_email || "",
        incluir_errores: Boolean($("#imp_cert_errores")?.checked),
        password: d.imp_cert_password,
        confirmo: $("#imp_cert_confirmo")?.checked,
      };
      if (esCg) {
        payloadCert.incluir_anulacion = Boolean($("#imp_cert_anulacion")?.checked);
      }
      const r = await api(rutaCert, "POST", payloadCert);
      const resu = r.resumen || {};
      const lista = Array.isArray(r.resultados) ? r.resultados : [];
      const reporteTxt = String(r.reporte_texto || "");
      if (box) {
        box.hidden = false;
        box.innerHTML = `<div class="reng-cab" style="margin-bottom:8px">
            <strong>Resultado: ${(resu.aprobados || 0) + (resu.errores_controlados_ok || 0)}/${resu.total || lista.length} OK</strong>
            <span class="insignia ${resu.fallidos ? "rojo" : "verde"}">${resu.fallidos ? `${resu.fallidos} con observación` : "100% Aprobado"}</span>
          </div>
          <button type="button" class="boton chico contorno-azul" id="imp-cert-copiar" style="margin-bottom:8px">📋 Copiar reporte para ${esc(provNombreCert)}</button>
          <div>${lista.map((it) => {
            const pdfCert = urlSeguraHttps(it.pdf_url);
            return `<div class="reng" style="padding:6px 10px">
            <div class="reng-cab">
              <span><b>${esc(it.codigo)}</b> · ${esc(it.tipo_documento)} · Doc <code>${esc(it.numero_documento)}</code></span>
              <span class="insignia ${it.ok ? "verde" : "rojo"}">${it.ok ? (it.esperaba_error ? "Error OK" : "OK") : "Falló"}</span>
            </div>
            <small class="suave">${esc(it.descripcion)}<br>${it.control_fiscal ? `Control: <code>${esc(it.control_fiscal)}</code>` : esc(it.mensaje)}${pdfCert ? ` · <a href="${esc(pdfCert)}" target="_blank" rel="noopener noreferrer">🏛️ PDF oficial</a>` : ""}</small>
          </div>`;
          }).join("")}</div>`;
        $("#imp-cert-copiar")?.addEventListener("click", async () => {
          try {
            if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(reporteTxt);
            aviso("Reporte de certificación copiado al portapapeles 📋✅");
          } catch {
            aviso("No se pudo copiar automáticamente; selecciona el reporte manualmente.");
          }
        });
      }
      aviso(resu.fallidos ? `Certificación ${provNombreCert} finalizada con ${resu.fallidos} observación(es).` : `Batería ${provNombreCert} aprobada 100% ✅`);
    });
  }

  enviar($("#medio-form"), async (d) => {
    await api("sistema/medio", "POST", {
      medio: d.medio,
      motivo: d.motivo,
      clave: d.medio_clave,
      confirmo: $("#medio-confirmo").checked,
    });
    aviso("Modalidad de facturación guardada ✅");
    await alCambiar();
  });
}
