// Tarjeta MODALIDAD DE FACTURACIÓN DIGITAL + CG La Imprenta Digital (SNAT/INTI/012) + Visor de Plan y Consumo.
import { $, esc, api, aviso, campo, enviar, puede, ERROR } from "./comun.js?v=20261130v5100";

const dia = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas" }).format(d);
const fechaDoc = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");

export const NOMBRE_MEDIO = {
  APP_SENIAT: "Sistema Digital SENIAT (SNAT/2024/000102)",
  IMPRENTA_DIGITAL: "Imprenta Digital Autorizada (API)",
  SIN_DEFINIR: "Sin definir",
};

const HOST_CG_CALIDAD = "https://calidad.cgimprenta.digital/";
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

export const tarjetaMedio = () => `<section class="tarjeta" id="medio-zona"><h2>🧾 Modalidad Digital (SNAT/2024/000102)</h2><p class="suave">Cargando…</p></section>`;

export async function enlazarMedio(alCambiar) {
  const zona = $("#medio-zona"); if (!zona) return;
  const { medio, historial, imprenta, imprenta_estado } = await api("sistema/medio");
  if (!$("#medio-zona")) return;
  const otro = medio === "APP_SENIAT" ? "IMPRENTA_DIGITAL" : medio === "IMPRENTA_DIGITAL" ? "APP_SENIAT" : null;
  const provTipoActual = imprenta.proveedor_tipo || "CG_IMPRENTA";
  const esCg = provTipoActual === "CG_IMPRENTA";
  const esTfhka = provTipoActual === "THE_FACTORY_HKA";
  const esOficial = esCg || esTfhka;

  zona.innerHTML = `<h2>🧾 Modalidad Digital (SNAT/2024/000102)</h2>
    <p><span class="etiqueta">MODALIDAD ACTIVA</span><br><strong id="medio-actual">${esc(NOMBRE_MEDIO[medio] ?? medio)}</strong></p>
    ${medio === "SIN_DEFINIR" ? `<p class="error">⚠️ Define la modalidad digital antes de activar la numeración en vivo.</p>` : ""}
    <p class="suave">Emisión digital conforme a las Providencias <b>SNAT/2011/0071</b> y <b>SNAT/2024/000102</b> (correlativo <b>00000001</b> y N.º de Control <b>00-00000001</b>).</p>
    <form id="medio-form">
      <label for="medio">${medio === "SIN_DEFINIR" ? "Seleccionar modalidad" : "Cambiar a"}</label>
      <select id="medio" name="medio">${(otro ? [otro] : ["APP_SENIAT", "IMPRENTA_DIGITAL"]).map((m) => `<option value="${m}">${NOMBRE_MEDIO[m]}</option>`).join("")}</select>
      ${campo("motivo", "📝 Motivo del cambio", "", "text", 'required minlength="5" maxlength="300" autocomplete="off"')}
      ${campo("medio_clave", "🔒 Tu contraseña", "", "password", 'required autocomplete="current-password"')}
      <label class="opcion"><input type="checkbox" id="medio-confirmo"> ☑️ Estoy seguro de cambiar la modalidad de facturación digital (define si los números de control fiscal se asignan vía Sistema Digital SENIAT o vía Imprenta Digital Autorizada).</label>
      ${ERROR}<button class="boton chico" type="submit" id="medio-ir" disabled>${medio === "SIN_DEFINIR" ? "Guardar modalidad" : "Cambiar modalidad"}</button></form>
    ${medio === "IMPRENTA_DIGITAL" ? `<hr>
      ${renderVisorImprentaHtml(imprenta_estado)}
      <hr><h3>🌐 Configuración API y Plan · Imprenta Digital Autorizada</h3>
      <p class="suave"><b>Conectores oficiales:</b> <b>CG La Imprenta Digital (SNAT/INTI/012)</b> y <b>The Factory HKA Venezuela (Emisión v2)</b>, además de proveedores compatibles. La contraseña y el token JWT se guardan cifrados con AES-256-GCM. En modalidad Imprenta Digital los números de control se obtienen exclusivamente desde la API (sin edición manual, conforme a SNAT/2024/000102).</p>
      <form id="imp-form">
        <label for="imp_proveedor_tipo">Conector / Imprenta Digital</label>
        <select id="imp_proveedor_tipo" name="imp_proveedor_tipo">
          <option value="CG_IMPRENTA" ${esCg ? "selected" : ""}>🏛️ CG La Imprenta Digital (Oficial · SNAT/INTI/012)</option>
          <option value="THE_FACTORY_HKA" ${esTfhka ? "selected" : ""}>🏭 The Factory HKA Venezuela (Oficial · Emisión v2)</option>
          <option value="GENERICO" ${!esOficial ? "selected" : ""}>🌐 Otro proveedor autorizado (API genérica)</option>
        </select>
        <label for="imp_ambiente">Ambiente</label>
        <select id="imp_ambiente" name="imp_ambiente">
          <option value="PRUEBAS" ${imprenta.ambiente === "PRUEBAS" ? "selected" : ""}>🧪 Calidad / Pruebas (Sandbox / Demo)</option>
          <option value="PRODUCCION" ${imprenta.ambiente === "PRODUCCION" ? "selected" : ""}>🟢 Producción (Fiscal en vivo)</option>
        </select>
        ${campo("imp_proveedor", "Nombre del proveedor", imprenta.proveedor || (esCg ? "CG La Imprenta Digital" : esTfhka ? "The Factory HKA Venezuela" : ""), "text", 'required maxlength="60" autocomplete="off" placeholder="Ej: The Factory HKA Venezuela o CG La Imprenta Digital"')}
        ${campo("imp_url", "URL base única de la API (https://…)", imprenta.url || (esCg && imprenta.ambiente !== "PRODUCCION" ? HOST_CG_CALIDAD : esTfhka ? (imprenta.ambiente === "PRODUCCION" ? HOST_TFHKA_PROD : HOST_TFHKA_DEMO) : ""), "url", 'required maxlength="200" autocomplete="off" placeholder="https://demoemisionv2.thefactoryhka.com.ve/ o https://calidad.cgimprenta.digital/"')}
        <small class="pista" id="imp-url-guia" style="display:block;margin:-4px 0 8px">${esTfhka
          ? "Solo pegas UNA URL base: Demo <code>https://demoemisionv2.thefactoryhka.com.ve/</code> · Producción <code>https://emisionv2.thefactoryhka.com.ve/</code>. FacturaYa agrega automáticamente <code>/api/Autenticacion</code>, <code>/api/Emision</code>, <code>/api/EstadoDocumento</code>, <code>/api/Anular</code>, <code>/api/ConsultaNumeraciones</code> y <code>/api/DescargaArchivo</code>."
          : esCg
            ? "Solo pegas UNA URL base (Calidad: <code>https://calidad.cgimprenta.digital/</code> o tu URL de Producción entregada por CG). FacturaYa conecta todos los endpoints automáticamente."
            : "Pega la URL base HTTPS entregada por tu Imprenta Digital Autorizada."}</small>
        <small class="error" id="imp-url-aviso" hidden style="display:block;margin:-4px 0 8px"></small>
        <label for="imp_usuario" id="lbl-imp-usuario">${esTfhka ? "Usuario API The Factory HKA (SERVICIOS WEB / API)" : esCg ? "Correo / Usuario API CG" : "Usuario o RIF"}</label>
        <input id="imp_usuario" name="imp_usuario" type="text" value="${esc(imprenta.usuario || "")}" ${esOficial ? "required " : ""}maxlength="100" autocomplete="off" placeholder="${esTfhka ? "Ej: usuario_tfhka" : "usuario@empresa.com"}">
        <small class="pista" id="imp-usuario-guia" style="display:block;margin:-4px 0 8px">${esTfhka
          ? "Usa el usuario y la clave de la columna derecha <b>SERVICIOS WEB (API)</b> de tu correo de HKA (termina en <code>_tfhka</code>), <b>NO</b> el correo del Portal Web."
          : esCg
            ? "Usa el correo/usuario y la contraseña API entregados por CG La Imprenta Digital."
            : "Usuario o identificador API entregado por tu proveedor."}</small>
        <label for="imp_clave" id="lbl-imp-clave">${imprenta.clave_configurada ? `Contraseña API / Token (••••${esc(imprenta.clave_final)}; vacío para conservar)` : (esTfhka ? "Clave API The Factory HKA (SERVICIOS WEB / API)" : esCg ? "Contraseña API CG" : "Token / API Key")}</label>
        <div style="display:flex;gap:6px;align-items:center;margin-bottom:8px">
          <input id="imp_clave" name="imp_clave" type="password" value="" style="flex:1;margin:0" maxlength="200" autocomplete="new-password"${imprenta.clave_configurada ? "" : " required"} placeholder="${esTfhka ? "Clave exacta de SERVICIOS WEB (API)" : "Contraseña API"}">
          <button type="button" class="boton chico contorno" id="imp-ver-clave" style="width:auto;white-space:nowrap;margin:0" aria-label="Mostrar u ocultar clave API">👁️ Ver</button>
        </div>
        <label for="imp_serie" id="lbl-imp-serie">${esTfhka ? "Serie de facturación (opcional en HKA; dejar vacío)" : "Serie de facturación (ej: A)"}</label>
        <input id="imp_serie" name="imp_serie" type="text" value="${esc(esTfhka ? (imprenta.serie || "") : (imprenta.serie || "A"))}" maxlength="10" autocomplete="off" placeholder="${esTfhka ? "(vacío)" : "A"}">
        <details id="imp-tfhka-extra" ${esTfhka ? "" : "hidden"} style="margin:6px 0 10px">
          <summary class="suave" style="cursor:pointer;font-weight:600">⚙️ Opciones avanzadas de HKA (opcional — normalmente no se tocan)</summary>
          <div style="margin-top:8px">
            ${campo("imp_sucursal", "Sucursal HKA (opcional — dejar vacío)", imprenta.sucursal || "", "text", 'maxlength="10" autocomplete="off" placeholder="(vacío)"')}
            <label class="opcion"><input type="checkbox" id="imp_reservar_previo" ${imprenta.reservar_previo ? "checked" : ""}> <span>📋 Reservar numeración previa (<code>AsignarNumeraciones</code>) — solo si HKA te lo exige; normalmente dejar desmarcado</span></label>
          </div>
        </details>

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
            ? "🧪 Suite de Certificación Calidad (CG La Imprenta Digital · 13 pruebas · Solo Súper Admin)"
            : "🧪 Suite de Certificación Demo (The Factory HKA · 21 pruebas · Solo Súper Admin)"}</summary>
          <p class="suave" style="margin:8px 0">${esCg
            ? "Ejecuta los 13 escenarios de certificación contra el ambiente de Calidad de CG La Imprenta Digital (IVA 16%, 8%, 31%, Exento, Mixta, Multi-renglón, Nota de Crédito Total, Nota de Crédito Parcial por productos, Nota de Débito, Anulación, Consulta en línea y 2 validaciones de error) <b>exclusivamente en ambiente Pruebas/Calidad</b>, sin tocar tus facturas ni correlativos locales."
            : "Ejecuta los 21 escenarios oficiales requeridos por The Factory HKA Venezuela (IVA 16%, 8%, 31%, Exento, Percibido, Mixta, USD+VES, USD pagada en Bs, IGTF 3%, Descuento por renglón y global, 25 ítems, NC Total/Parcial, ND, Retención IVA 75%/100%, ISLR, Guía de Despacho y 2 validaciones de error) <b>exclusivamente en ambiente Demo</b>, sin tocar tus facturas ni correlativos locales."}</p>
          <form id="imp-cert-form">
            ${campo("imp_cert_inicio", esCg ? "Número de documento inicial para la batería Calidad CG" : "Número de documento inicial para la batería Demo", "100", "number", 'required min="1" max="99999000" step="1"')}
            ${campo("imp_cert_email", "Correo de prueba para el comprador (opcional; vacío = certificacion@facturayave.com)", "", "email", 'maxlength="120" placeholder="certificacion@facturayave.com"')}
            ${esCg ? `<label class="opcion"><input type="checkbox" id="imp_cert_anulacion" checked> <span>Incluir prueba de anulación fiscal (<code>cancel_invoice</code>)</span></label>` : ""}
            <label class="opcion"><input type="checkbox" id="imp_cert_errores" checked> Incluir las 2 pruebas de rechazo controlado (duplicado + campos faltantes)</label>
            ${campo("imp_cert_password", "🔒 Tu contraseña (Súper Administrador)", "", "password", 'required autocomplete="current-password"')}
            <label class="opcion"><input type="checkbox" id="imp_cert_confirmo" required> ☑️ ${esCg
              ? "Confirmo ejecutar la batería de certificación únicamente en el ambiente Calidad / Pruebas de CG La Imprenta Digital."
              : "Confirmo ejecutar la batería de certificación únicamente en el ambiente Demo de The Factory HKA."}</label>
            ${ERROR}<button class="boton chico morado" type="submit" id="imp-cert-ir" disabled>${esCg
              ? "🚀 Ejecutar batería Calidad CG (13 pruebas)"
              : "🚀 Ejecutar batería Demo (21 pruebas)"}</button>
          </form>
          <div id="imp-cert-res" hidden style="margin-top:12px"></div>
        </details>` : ""}` : `<p class="pista" style="margin-top:10px">🔌 <b>¿Quieres conectar The Factory HKA o CG La Imprenta Digital?</b> Cambia primero la modalidad arriba a <b>Imprenta Digital Autorizada (API)</b> para abrir el formulario donde pegas tu <b>URL base única</b>, usuario y clave API, el contador de folios y el botón de prueba.</p>`}
    ${historial.length ? `<small class="suave">Historial: ${historial.map((h) => `${esc(String(h.cambiado_en).slice(0, 10))}: ${esc(NOMBRE_MEDIO[h.medio_anterior] ?? h.medio_anterior)} → ${esc(NOMBRE_MEDIO[h.medio_nuevo] ?? h.medio_nuevo)}${h.por ? ` (${esc(h.por)})` : ""}`).join(" · ")}</small>` : ""}`;

  $("#medio-confirmo").addEventListener("change", () => { $("#medio-ir").disabled = !$("#medio-confirmo").checked; });
  $("#imp-confirmo")?.addEventListener("change", () => { $("#imp-ir").disabled = !$("#imp-confirmo").checked; });
  $("#rec-confirmo")?.addEventListener("change", () => { $("#rec-ir").disabled = !$("#rec-confirmo").checked; });
  $("#imp_cert_confirmo")?.addEventListener("change", () => { $("#imp-cert-ir").disabled = !$("#imp_cert_confirmo").checked; });

  // Autocompletado inteligente al elegir CG Imprenta Digital o The Factory HKA y cambiar ambiente
  const selTipo = $("#imp_proveedor_tipo");
  const selAmb = $("#imp_ambiente");
  const inpUrl = $("#imp_url");
  const inpProv = $("#imp_proveedor");
  const inpSerie = $("#imp_serie");
  const boxTfhka = $("#imp-tfhka-extra");
  const urlAviso = $("#imp-url-aviso");
  const validarAvisoUrlAmbiente = () => {
    if (!urlAviso || !selTipo || !selAmb || !inpUrl) return;
    const u = inpUrl.value.trim().toLowerCase();
    if (selTipo.value === "CG_IMPRENTA" && selAmb.value === "PRODUCCION" && u.includes("calidad.cgimprenta.digital")) {
      urlAviso.textContent = "⚠️ Seleccionaste Producción, pero la URL todavía apunta a Calidad (Pruebas). Pega la URL de Producción entregada por CG para este cliente.";
      urlAviso.hidden = false;
    } else if (selTipo.value === "THE_FACTORY_HKA" && selAmb.value === "PRODUCCION" && u.includes("demoemisionv2.thefactoryhka.com.ve")) {
      urlAviso.textContent = "⚠️ Seleccionaste Producción, pero la URL todavía apunta a Demo. Usa https://emisionv2.thefactoryhka.com.ve/ cuando pases a Producción.";
      urlAviso.hidden = false;
    } else {
      urlAviso.textContent = "";
      urlAviso.hidden = true;
    }
  };
  const aplicarPresetImprenta = (cambioTipo = false) => {
    if (!selTipo) return;
    const tipo = selTipo.value;
    if (boxTfhka) boxTfhka.hidden = tipo !== "THE_FACTORY_HKA";
    if (tipo === "CG_IMPRENTA") {
      if (cambioTipo || !inpProv.value.trim() || /the\s*factory/i.test(inpProv.value)) inpProv.value = "CG La Imprenta Digital";
      if (selAmb?.value === "PRUEBAS" && (!inpUrl.value.trim() || /thefactoryhka|miimprenta/i.test(inpUrl.value))) {
        inpUrl.value = HOST_CG_CALIDAD;
      }
      if (cambioTipo && !inpSerie.value.trim()) inpSerie.value = "A";
    } else if (tipo === "THE_FACTORY_HKA") {
      if (cambioTipo || !inpProv.value.trim() || /cg\s*(la\s*)?imprenta/i.test(inpProv.value)) inpProv.value = "The Factory HKA Venezuela";
      const urlAct = inpUrl.value.trim();
      const esUrlConocida = !urlAct || /cgimprenta|thefactoryhka|miimprenta/i.test(urlAct);
      if (esUrlConocida) {
        inpUrl.value = selAmb?.value === "PRODUCCION" ? HOST_TFHKA_PROD : HOST_TFHKA_DEMO;
      }
      if (cambioTipo && inpSerie.value.trim().toUpperCase() === "A") inpSerie.value = "";
    }
    const guiaUrl = $("#imp-url-guia");
    if (guiaUrl) {
      guiaUrl.innerHTML =
        tipo === "THE_FACTORY_HKA"
          ? "Solo pegas UNA URL base: Demo <code>https://demoemisionv2.thefactoryhka.com.ve/</code> · Producción <code>https://emisionv2.thefactoryhka.com.ve/</code>. FacturaYa agrega automáticamente <code>/api/Autenticacion</code>, <code>/api/Emision</code>, <code>/api/EstadoDocumento</code>, <code>/api/Anular</code>, <code>/api/ConsultaNumeraciones</code> y <code>/api/DescargaArchivo</code>."
          : tipo === "CG_IMPRENTA"
            ? "Solo pegas UNA URL base (Calidad: <code>https://calidad.cgimprenta.digital/</code> o tu URL de Producción entregada por CG). FacturaYa conecta todos los endpoints automáticamente."
            : "Pega la URL base HTTPS entregada por tu Imprenta Digital Autorizada.";
    }
    const lblUsu = $("#lbl-imp-usuario");
    const inpUsu = $("#imp_usuario");
    const guiaUsu = $("#imp-usuario-guia");
    const lblClave = $("#lbl-imp-clave");
    const inpClave = $("#imp_clave");
    const lblSerie = $("#lbl-imp-serie");
    if (lblUsu) {
      lblUsu.textContent =
        tipo === "THE_FACTORY_HKA"
          ? "Usuario API The Factory HKA (SERVICIOS WEB / API)"
          : tipo === "CG_IMPRENTA"
            ? "Correo / Usuario API CG"
            : "Usuario o RIF";
    }
    if (inpUsu) {
      inpUsu.placeholder = tipo === "THE_FACTORY_HKA" ? "Ej: usuario_tfhka" : "usuario@empresa.com";
      inpUsu.required = tipo === "THE_FACTORY_HKA" || tipo === "CG_IMPRENTA";
    }
    if (guiaUsu) {
      guiaUsu.innerHTML =
        tipo === "THE_FACTORY_HKA"
          ? "Usa el usuario y la clave de la columna derecha <b>SERVICIOS WEB (API)</b> de tu correo de HKA (termina en <code>_tfhka</code>), <b>NO</b> el correo del Portal Web."
          : tipo === "CG_IMPRENTA"
            ? "Usa el correo/usuario y la contraseña API entregados por CG La Imprenta Digital."
            : "Usuario o identificador API entregado por tu proveedor.";
    }
    if (lblClave && !imprenta.clave_configurada) {
      lblClave.textContent =
        tipo === "THE_FACTORY_HKA"
          ? "Clave API The Factory HKA (SERVICIOS WEB / API)"
          : tipo === "CG_IMPRENTA"
            ? "Contraseña API CG"
            : "Token / API Key";
    }
    if (inpClave) {
      inpClave.placeholder = tipo === "THE_FACTORY_HKA" ? "Clave exacta de SERVICIOS WEB (API)" : "Contraseña API";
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
    validarAvisoUrlAmbiente();
  };
  selTipo?.addEventListener("change", () => aplicarPresetImprenta(true));
  selAmb?.addEventListener("change", () => aplicarPresetImprenta(false));
  inpUrl?.addEventListener("input", validarAvisoUrlAmbiente);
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
    mostrarMsg("Conectando con tu Imprenta Digital…");
    try {
      const r = await api("sistema/imprenta/probar", "POST", {});
      aviso("Conexión con Imprenta Digital OK ✅");
      if (r.imprenta_estado) {
        await enlazarMedio(alCambiar);
        const msgPost = $("#imp-acc-msg");
        if (msgPost) {
          msgPost.hidden = false;
          msgPost.className = "suave";
          msgPost.textContent = `✅ ${r.mensaje || "Conexión verificada correctamente."}`;
        }
      } else {
        mostrarMsg(`✅ ${r.mensaje || "Conexión verificada correctamente."}`);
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
