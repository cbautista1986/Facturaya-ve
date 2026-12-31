// Pantallas de INFORMES (Fase 6): menú de informes y cada informe con selector de periodo, vista compacta y exportación CSV / PDF.
// Todo el contenido sale de informe-tabla.js (mismo modelo para pantalla, CSV y PDF); aquí solo se dibuja y se descarga.
import { $, raiz, esc, api, aviso, navegacion, activar, descargar, cargarPdfLib, puede, ERROR } from "./comun.js?v=20261231v742";
import { informesDisponibles, comercialesDisponibles, construirModelo, aCsv, construirPdfInforme, nombreArchivoInforme, hoyCaracas, esErrorRangoExcedidoInforme, quincenasDePeriodo, combinarPaginasLibro } from "./informe-tabla.js?v=20261231v742";
import { CALENDARIO_BASE_2027, digitoTerminalRif, obtenerCalendarioPorAnioYRif } from "./calendario-2027.js?v=20261231v742";

let periodo = null; // { preset, desde, hasta }: se recuerda al pasar de un informe a otro
let pedido = 0;     // contador para ignorar respuestas tardías

function rangoDe(preset, hoy) {
  if (preset === "hoy") return { desde: hoy, hasta: hoy };
  const y = Number(hoy.slice(0, 4)), m = Number(hoy.slice(5, 7)), dd = (n) => String(n).padStart(2, "0");
  if (preset === "anio") return { desde: `${y}-01-01`, hasta: hoy };
  if (preset === "anterior") {
    const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1, ultimo = new Date(Date.UTC(py, pm, 0)).getUTCDate();
    return { desde: `${py}-${dd(pm)}-01`, hasta: `${py}-${dd(pm)}-${dd(ultimo)}` };
  }
  return { desde: `${hoy.slice(0, 8)}01`, hasta: hoy };
}

function menu(estado) {
  const disponibles = informesDisponibles(estado, puede("admin"));
  const comerciales = comercialesDisponibles(estado, puede("admin"));
  const tipoContrib = estado?.negocio?.tipo_contribuyente || "ORDINARIO";
  const esFormal = tipoContrib === "FORMAL";
  const esEspecial = tipoContrib === "ESPECIAL";
  const hoy = hoyCaracas();
  const y = Number(hoy.slice(0, 4)), m = Number(hoy.slice(5, 7));
  const mesAnt = `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, "0")}`;
  const mesAct = hoy.slice(0, 7);
  const autoActivo = estado?.negocio?.cierre_mensual_correo !== 0;
  const ultimoEnvio = estado?.negocio?.ultimo_cierre_correo || "";
  const subtituloInformes = esFormal
    ? "Relación de ventas y compras en Bolívares (Contribuyente Formal · SNAT/2011/0071), Cierre Z de Caja, Retenciones ISLR y reportes gerenciales en PDF y Excel (CSV)."
    : esEspecial
      ? "Libros legales en Bolívares (Art. 70 y 72 RLIVA), Cierre Z de Caja, Retenciones ISLR/IVA, Declaración de IGTF 3% (SPE) y reportes gerenciales en PDF y Excel (CSV)."
      : "Libros legales en Bolívares (Art. 70 y 72 RLIVA), Cierre Z de Caja, Resumen de IVA, Retenciones ISLR/IVA y reportes gerenciales en PDF y Excel (CSV).";
  const descCierre = esFormal
    ? "Envía el resumen ejecutivo y los archivos en CSV (Excel) —Relación de Ventas, Relación de Compras, Resumen de Ingresos y Retenciones ISLR— usando el correo transaccional de tu empresa hacia el Administrador y Contadores activos."
    : esEspecial
      ? "Envía el resumen ejecutivo y los <b>4 libros en CSV (Excel)</b> —Libro de Ventas, Libro de Compras, Resumen IVA/IGTF/Alcaldía y Retenciones IVA/ISLR— usando el correo transaccional de tu empresa hacia el Administrador y Contadores activos."
      : "Envía el resumen ejecutivo y los <b>4 libros en CSV (Excel)</b> —Libro de Ventas, Libro de Compras, Resumen IVA/Alcaldía y Retenciones IVA/ISLR— usando el correo transaccional de tu empresa hacia el Administrador y Contadores activos.";
  raiz.innerHTML = `
    <header class="encabezado"><button class="icono" id="atras" data-ayuda="Volver al inicio" aria-label="Volver">←</button><h1>📊 Libros e Informes SENIAT</h1></header>
    <p class="suave">${subtituloInformes}</p>
    <div class="lista">${disponibles.map((i) => `<button type="button" class="fila" data-informe="${i.clave}" data-ayuda="${esc(i.ayuda)}">
      <span class="icono-tipo">${i.icono}</span><span class="dato"><strong>${esc(i.nombre)}</strong><small class="suave">${esc(i.ayuda)}</small></span><span aria-hidden="true">›</span></button>`).join("")}</div>
    ${comerciales.length ? `<section style="margin-top:18px" id="seccion-comerciales">
      <h2 style="margin:0 0 6px;font-size:15px">📈 Reportes Comerciales (No fiscales)</h2>
      <p class="suave" style="margin:0 0 8px">Análisis de ventas, rentabilidad, clientes, horarios, meses, proveedores y precios para tomar mejores decisiones.</p>
      <div class="lista">${comerciales.map((i) => `<button type="button" class="fila" data-informe="${i.clave}" data-ayuda="${esc(i.ayuda)}">
        <span class="icono-tipo">${i.icono}</span><span class="dato"><strong>${esc(i.nombre)}</strong><small class="suave">${esc(i.ayuda)}</small></span><span aria-hidden="true">›</span></button>`).join("")}</div>
    </section>` : ""}
    ${puede("admin") ? `<section class="tarjeta" id="cierre-correo-card">
      <div class="reng-cab">
        <span class="etiqueta">✉️ CIERRE CONTABLE MENSUAL POR CORREO</span>
        <span class="insignia ${autoActivo ? "verde" : "gris"}">${autoActivo ? "🔄 Fin de mes automático" : "✍️ Solo envío manual"}</span>
      </div>
      <p class="suave">${descCierre}${ultimoEnvio ? ` Último período enviado automáticamente: <b>${esc(ultimoEnvio)}</b>.` : ""}</p>
      <form id="cierre-correo-form">
        <div class="fila-dos-campos">
          <label for="cierre-mes">📅 Mes a enviar
            <input id="cierre-mes" name="mes" type="month" value="${mesAnt}" max="${mesAct}" required>
          </label>
          <label for="cierre-email">✉️ Correo destino (opcional)
            <input id="cierre-email" name="email" type="email" placeholder="Dejar vacío = Admin y Contadores">
          </label>
        </div>
        ${ERROR}
        <button class="boton contorno-azul" type="submit" id="btn-enviar-cierre">📨 Enviar Libros Contables del Mes por Correo</button>
      </form>
    </section>` : ""}
    <section class="tarjeta" id="cal2027-card" style="margin-top:18px">
      <div class="reng-cab">
        <span class="etiqueta" id="cal-titulo">📅 CALENDARIO FISCAL SENIAT 2027 (G.O. 43.530)</span>
        <span class="insignia ${esEspecial ? "azul" : "gris"}" id="cal-badge">${esEspecial ? "SPE · SNAT/2026/000102" : "Consulta referencial"}</span>
      </div>
      <p class="suave" id="cal-sub" style="margin:6px 0 10px">${esEspecial ? "Fechas oficiales según el último dígito del RIF (Providencia SNAT/2026/000102 y Contribución de Pensiones)." : "Consulta rápida del calendario oficial para Sujetos Pasivos Especiales (SNAT/2026/000102) y Contribución de Pensiones (personas jurídicas privadas)."}</p>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px">
        <label for="cal-anio" style="display:inline-flex;align-items:center;gap:6px;margin:0;font-weight:600">Año:
          <select id="cal-anio" style="width:auto;min-width:84px"><option value="2027" selected>2027</option></select>
        </label>
        <label for="cal2027-digito" style="display:inline-flex;align-items:center;gap:6px;margin:0;font-weight:600">Terminal de RIF:
          <select id="cal2027-digito" style="width:auto;min-width:74px">${["0","1","2","3","4","5","6","7","8","9"].map((d) => `<option value="${d}"${(digitoTerminalRif(estado?.negocio?.rif) ?? "0") === d ? " selected" : ""}>${d}</option>`).join("")}</select>
        </label>
        <span class="pista" id="cal2027-islr" style="margin:0"></span>
      </div>
      <div class="cal-desliza-hint" id="cal-desliza-hint" aria-hidden="true">Desliza → para ver todos los meses</div>
      <div id="cal2027-tabla" class="tabla-scroll"></div>
      <p class="pista" id="cal-nota" style="margin:8px 0 0"><strong>Matriz A (16–31):</strong> IVA, Anticipos, IGTF, Ret. IVA días 1–15 y Contribución de Pensiones (Art. 2: salarios en divisas se convierten a tasa oficial BCV del día de pago). <strong>Matriz B (1–15):</strong> IVA, Anticipos, IGTF, Ret. IVA días 16–fin, Ret. ISLR y Estimadas. PN SPE: 2.ª porción +20 días, 3.ª +40 días continuos (Art. 4°). Confirme siempre contra la Gaceta Oficial y su contador.</p>
    </section>
    ${navegacion("informes")}`;
  $("#atras").addEventListener("click", () => (location.hash = "#/inicio"));
  raiz.querySelectorAll("[data-informe]").forEach((b) => b.addEventListener("click", () => (location.hash = `#/informes/${b.dataset.informe}`)));
  let calendariosMap = { "2027": CALENDARIO_BASE_2027 };
  const pintarCalendario = () => {
    const selAnio = $("#cal-anio");
    const sel = $("#cal2027-digito");
    const box = $("#cal2027-tabla");
    const islrEl = $("#cal2027-islr");
    const titEl = $("#cal-titulo");
    const badEl = $("#cal-badge");
    const notaEl = $("#cal-nota");
    const hintEl = $("#cal-desliza-hint");
    if (!sel || !box) return;
    const anioSel = selAnio?.value || "2027";
    const cal = obtenerCalendarioPorAnioYRif(calendariosMap, anioSel, sel.value);
    if (!cal) {
      if (titEl) titEl.textContent = `📅 CALENDARIO FISCAL SENIAT ${anioSel}`;
      if (islrEl) islrEl.textContent = "";
      if (hintEl) hintEl.hidden = true;
      box.innerHTML = `<p class="suave" style="margin:6px 0">El calendario fiscal SENIAT <b>${esc(anioSel)}</b> aún no ha sido publicado por la plataforma. Puedes seguir consultando el calendario 2027 disponible.</p>`;
      return;
    }
    if (hintEl) hintEl.hidden = false;
    if (titEl) titEl.textContent = `📅 CALENDARIO FISCAL SENIAT ${cal.anio} (${cal.gaceta.replace(/Ordinaria.*/i, "").trim()})`;
    if (badEl) badEl.textContent = esEspecial ? `SPE · ${cal.providencia}` : "Consulta referencial";
    if (islrEl) islrEl.innerHTML = `ISLR anual (Lit. f): <b>${esc(cal.islrAnual)}</b>`;
    if (notaEl && cal.nota) {
      notaEl.innerHTML = `${esc(cal.nota)} Confirme siempre contra la Gaceta Oficial y su contador.`;
    }
    box.innerHTML = `<table class="informe"><thead><tr><th>Matriz</th>${cal.meses.map((x) => `<th class="der">${esc(x.mes)}</th>`).join("")}</tr></thead>
      <tbody>
        <tr><th>A (16–31 / DPP)</th>${cal.meses.map((x) => `<td class="der">${esc(x.matrizA)}</td>`).join("")}</tr>
        <tr><th>B (01–15 / ISLR)</th>${cal.meses.map((x) => `<td class="der">${esc(x.matrizB)}</td>`).join("")}</tr>
      </tbody></table>`;
  };
  $("#cal2027-digito")?.addEventListener("change", pintarCalendario);
  $("#cal-anio")?.addEventListener("change", pintarCalendario);
  pintarCalendario();
  api("sistema/calendarios-seniat")
    .then((r) => {
      if (!r?.ok || !r?.calendarios) return;
      calendariosMap = { "2027": CALENDARIO_BASE_2027, ...r.calendarios };
      const selAnio = $("#cal-anio");
      if (selAnio) {
        const anios = Object.keys(calendariosMap).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
        const anioAct = Number(hoy.slice(0, 4));
        const defAnio = anios.includes(anioAct) ? String(anioAct) : String(anios[anios.length - 1] || 2027);
        selAnio.innerHTML = anios.map((a) => `<option value="${a}"${String(a) === defAnio ? " selected" : ""}>${a}</option>`).join("");
      }
      pintarCalendario();
    })
    .catch(() => {});
  $("#cierre-correo-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("#btn-enviar-cierre"), err = $("#cierre-correo-form .error");
    err.hidden = true; btn.disabled = true;
    try {
      const mes = $("#cierre-mes").value;
      const email = $("#cierre-email").value.trim();
      const r = await api("informes/enviar-cierre", "POST", { mes, ...(email ? { email } : {}) });
      aviso(`Cierre contable ${r.mes} enviado a ${(r.destinatarios || []).join(", ")} ✅`);
    } catch (ex) {
      err.textContent = ex.message; err.hidden = false;
    } finally {
      btn.disabled = false;
    }
  });
  activar();
}

function tabla(s) {
  if (!s.filas.length) return `<p class="suave">Sin datos en este periodo.</p>`;
  const negrita = (f) => /^(Subtotal|TOTAL)/.test(f[0]);
  const fila = (f, extra = "") => `<tr class="${extra}${f.includes("ANULADA") ? " anulada" : ""}${negrita(f) ? " total" : ""}">${f.map((t, i) => `<${i === 0 && negrita(f) ? "th" : "td"}${s.columnas[i]?.der ? ' class="der"' : ""}>${esc(t)}</${i === 0 && negrita(f) ? "th" : "td"}>`).join("")}</tr>`;
  return `<div class="tabla-scroll"><table class="informe"><thead><tr>${s.columnas.map((c) => `<th${c.der ? ' class="der"' : ""}>${esc(c.t)}</th>`).join("")}</tr></thead>
    <tbody>${s.filas.map((f) => fila(f)).join("")}</tbody>${s.totales.length ? `<tfoot>${s.totales.map((f) => fila(f, "total")).join("")}</tfoot>` : ""}</table></div>`;
}

export async function vistaInformes(estado, clave) {
  const inf = [...informesDisponibles(estado, puede("admin")), ...comercialesDisponibles(estado, puede("admin"))].find((i) => i.clave === clave);
  if (!inf) return menu(estado);
  const hoy = hoyCaracas();
  const ocultarAnioFree = Boolean(estado?.modo_plan_free) && clave !== "resumen-iva";
  if (!periodo || (ocultarAnioFree && periodo.preset === "anio")) {
    const def = clave === "cierre-caja" ? "hoy" : "mes";
    periodo = { preset: def, ...rangoDe(def, hoy) };
  }
  const presetsChips = [["hoy", "Hoy"], ["mes", "Este mes"], ["anterior", "Mes anterior"], ...(ocultarAnioFree ? [] : [["anio", "Este año"]]), ["otro", "Otro"]];
  raiz.innerHTML = `
    <header class="encabezado"><button class="icono" id="atras" data-ayuda="Volver a informes" aria-label="Volver">←</button><h1>${inf.icono} ${esc(inf.nombre)}</h1></header>
    ${inf.periodo ? `<div class="chips" id="chips">${presetsChips
      .map(([k, t]) => `<button type="button" class="chip${periodo.preset === k ? " activo" : ""}" data-preset="${k}">${t}</button>`).join("")}</div>
      <form id="rango" class="tarjeta" ${periodo.preset === "otro" ? "" : "hidden"}>
        <label for="desde">Desde</label><input id="desde" name="desde" type="date" value="${periodo.desde}" required max="${hoy}">
        <label for="hasta">Hasta</label><input id="hasta" name="hasta" type="date" value="${periodo.hasta}" required max="${hoy}">
        ${ERROR}<button class="boton chico" type="submit">Ver informe</button></form>` : ""}
    <div id="resultado"><p class="cargando">Cargando…</p></div>
    <section class="tarjeta" id="exportar" hidden><span class="etiqueta">⬇️ DESCARGAR</span>
      <div class="dos-botones"><button type="button" class="boton chico" id="csv">CSV (Excel)</button><button type="button" class="boton chico verde" id="pdf">PDF</button></div>
      ${clave === "retenciones-compras" ? `<div class="dos-botones" style="margin-top:8px">
        <button type="button" class="boton chico morado" id="txt-iva">📄 TXT IVA (SENIAT)</button>
        <button type="button" class="boton chico contorno-azul" id="xml-islr">📄 XML ISLR (SENIAT)</button>
      </div>` : ""}</section>`;
  $("#atras").addEventListener("click", () => (location.hash = "#/informes"));
  let ultimo = null; // { m, datos }

  async function cargar() {
    const mio = ++pedido;
    $("#exportar").hidden = true; $("#resultado").innerHTML = `<p class="cargando">Cargando…</p>`;
    try {
      const rutaApi = inf.apiTipo ? `informes/comercial/${inf.apiTipo}` : `informes/${clave}`;
      const esLibroPaginable = clave === "ventas" || clave === "compras";
      const cargarPaginado = async () => {
        const paginas = [];
        let pag = 1;
        let completo = false;
        while (pag <= 60) {
          if (mio !== pedido || !$("#resultado")) return null;
          $("#resultado").innerHTML = `<p class="cargando">Cargando página ${pag} del libro…</p>`;
          const resp = await api(`${rutaApi}?desde=${periodo.desde}&hasta=${periodo.hasta}&pagina=${pag}&limite=250`);
          if (!resp?.ok || !Array.isArray(resp.filas)) {
            throw new Error(`No se pudo cargar la página ${pag} del libro. Se canceló para no mostrar totales incompletos.`);
          }
          paginas.push(resp);
          if (!resp.hay_mas) {
            completo = true;
            break;
          }
          pag++;
        }
        if (!completo) {
          throw new Error("El periodo supera 15.000 documentos y no puede ensamblarse completo en una sola consulta. Acorta el rango de fechas para obtener totales exactos.");
        }
        return combinarPaginasLibro(clave, paginas);
      };
      let datos;
      if (esLibroPaginable && estado?.modo_plan_free) {
        datos = await cargarPaginado();
      } else {
        try {
          datos = await api(`${rutaApi}${inf.periodo ? `?desde=${periodo.desde}&hasta=${periodo.hasta}` : ""}`);
        } catch (errPrim) {
          if (esLibroPaginable && esErrorRangoExcedidoInforme(errPrim)) {
            datos = await cargarPaginado();
          } else {
            throw errPrim;
          }
        }
      }
      if (!datos || mio !== pedido || !$("#resultado")) return; // llegó tarde: el usuario ya cambió de pantalla o de periodo
      const m = construirModelo(clave, datos, { tipo_contribuyente: estado?.negocio?.tipo_contribuyente || "ORDINARIO" }); ultimo = { m, datos };
      $("#resultado").innerHTML = `
        <section class="tarjeta resumen"><span class="etiqueta">${esc(m.periodo)}${datos.modo === "PRACTICA" ? " · 🧪 PRÁCTICA" : ""}</span>
          <div class="res-rejilla">${m.resumen.map(([k, v]) => `<div class="res"><small class="suave">${esc(k)}</small><strong>${esc(v)}</strong></div>`).join("")}</div></section>
        ${m.secciones.map((s) => `<section class="tarjeta"><h2>${esc(s.titulo)}</h2>${tabla(s)}</section>`).join("")}
        ${m.notas.map((n) => `<p class="pista">${esc(n)}</p>`).join("")}`;
      $("#exportar").hidden = false;
    } catch (e) {
      if (mio !== pedido || !$("#resultado")) return;
      if (inf.periodo && esErrorRangoExcedidoInforme(e)) {
        const qs = quincenasDePeriodo(periodo.desde, periodo.hasta, hoy);
        $("#resultado").innerHTML = `
          <section class="tarjeta" id="informe-rango-excedido">
            <p class="error" role="alert" style="margin-top:0">${esc(e.message)}</p>
            <p class="suave">Divide la consulta por quincena (${esc(qs.mes)}) para obtener el reporte rápido:</p>
            <div class="dos-botones">
              <button type="button" class="boton chico" id="btn-q1" data-quincena="1">📅 Primera quincena</button>
              <button type="button" class="boton chico contorno-azul" id="btn-q2" data-quincena="2"${qs.segundaDisponible ? "" : ` disabled title="La segunda quincena aún no comienza"`}>📅 Segunda quincena</button>
            </div>
          </section>`;
        const repetirQuincena = (rangoQ) => {
          periodo = { preset: "otro", desde: rangoQ.desde, hasta: rangoQ.hasta };
          if ($("#desde")) $("#desde").value = rangoQ.desde;
          if ($("#hasta")) $("#hasta").value = rangoQ.hasta;
          if ($("#rango")) $("#rango").hidden = false;
          raiz.querySelectorAll("[data-preset]").forEach((x) => x.classList.toggle("activo", x.dataset.preset === "otro"));
          cargar();
        };
        $("#btn-q1")?.addEventListener("click", () => repetirQuincena(qs.q1));
        if (qs.segundaDisponible) {
          $("#btn-q2")?.addEventListener("click", () => repetirQuincena(qs.q2));
        }
      } else {
        $("#resultado").innerHTML = `<p class="error" role="alert">${esc(e.message)}</p>`;
      }
    }
  }

  if (inf.periodo) {
    raiz.querySelectorAll("[data-preset]").forEach((b) => b.addEventListener("click", () => {
      const preset = b.dataset.preset;
      raiz.querySelectorAll("[data-preset]").forEach((x) => x.classList.toggle("activo", x === b));
      $("#rango").hidden = preset !== "otro";
      if (preset === "otro") { periodo = { ...periodo, preset }; return; }
      periodo = { preset, ...rangoDe(preset, hoy) }; cargar();
    }));
    $("#rango").addEventListener("submit", (e) => {
      e.preventDefault();
      const desde = $("#desde").value, hasta = $("#hasta").value, err = $("#rango .error");
      err.hidden = true;
      if (!desde || !hasta || desde > hasta) { err.textContent = "Elige las dos fechas; «desde» no puede ser posterior a «hasta»."; err.hidden = false; return; }
      periodo = { preset: "otro", desde, hasta }; cargar();
    });
  }
  const esDemo = Boolean(estado?.demo?.activo);
  const exportar = (tipo) => async () => {
    if (!ultimo) return;
    try {
      const { m, datos } = ultimo;
      if (tipo === "csv") descargar(new Blob([aCsv(m, estado.negocio)], { type: "text/csv;charset=utf-8" }), nombreArchivoInforme(m, datos.modo, "csv", datos, esDemo));
      else {
        const bytes = await construirPdfInforme(await cargarPdfLib(), m, { negocio: estado.negocio, modo: datos.modo, esDemo });
        descargar(new Blob([bytes], { type: "application/pdf" }), nombreArchivoInforme(m, datos.modo, "pdf", datos, esDemo));
      }
      aviso("Descargado ✅");
    } catch (e) { aviso(e.message); }
  };
  $("#csv").addEventListener("click", exportar("csv")); $("#pdf").addEventListener("click", exportar("pdf"));
  const descargarSeniat = (subruta, nombreDef, mime) => async () => {
    try {
      const res = await fetch(`/api/informes/retenciones-compras/${subruta}?desde=${encodeURIComponent(periodo.desde)}&hasta=${encodeURIComponent(periodo.hasta)}`, { credentials: "same-origin" });
      if (!res.ok) {
        let msg = `Error descargando archivo (HTTP ${res.status}).`;
        try { const j = await res.json(); if (j?.error) msg = j.error; } catch {}
        throw new Error(msg);
      }
      const txt = await res.text();
      descargar(new Blob([txt], { type: mime }), nombreDef);
      aviso("Archivo oficial SENIAT descargado ✅");
    } catch (e) { aviso(e.message); }
  };
  $("#txt-iva")?.addEventListener("click", descargarSeniat("txt-iva", `Retenciones-IVA-SENIAT-${periodo.desde}_${periodo.hasta}.txt`, "text/plain;charset=utf-8"));
  $("#xml-islr")?.addEventListener("click", descargarSeniat("xml-islr", `Retenciones-ISLR-SENIAT-${periodo.desde}_${periodo.hasta}.xml`, "application/xml;charset=utf-8"));
  await cargar();
}
