// Módulo COMPRAS (pantallas): facturas de compra, proveedores y existencias de cada producto.
// Las existencias y el costo promedio los calcula el servidor; aquí solo se muestran y se registran movimientos.
import { $, raiz, esc, usd, bs, api, aviso, campo, enviar, navegacion, activar, telefono, descargar, cargarPdfLib, puede, ERROR } from "./comun.js?v=20261231v742";
import { aCantidadMilli, aCentavos, aTasaE8, calcular, cantidadTexto, redondear } from "./dinero.js?v=20261231v742";
import { construirPdfComprobanteRetencion, nombreComprobanteRetencion } from "./pdf.js?v=20261231v742";
import { fijarFiltro } from "./catalogo.js?v=20261231v742";

const OPCIONES_EXENCION = [
  ["EXENTA", "Exento (Art. 17–19 LIVA)"],
  ["EXONERADA", "Exonerado (Decreto Ejecutivo)"],
  ["NO_SUJETA", "No Sujeto (Art. 16 LIVA)"],
];
const etiquetaExencion = (t) => (t === "EXONERADA" ? "Exonerado" : t === "NO_SUJETA" ? "No Sujeto" : "Exento");

const fechaDoc = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");
const hoyCaracas = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas" }).format(new Date());
const CATEGORIAS_GASTO = [
  ["SERVICIOS", "Servicios (Internet, luz, agua, software)"],
  ["ALQUILER", "Alquiler de local / oficina"],
  ["HONORARIOS", "Honorarios profesionales / contabilidad"],
  ["FLETE", "Flete, transporte o encomienda"],
  ["PAPELERIA", "Papelería e insumos de oficina"],
  ["MANTENIMIENTO", "Mantenimiento y reparaciones"],
  ["OTRO", "Otro gasto operativo"],
];
const ETIQUETA_CAT_GASTO = Object.fromEntries(CATEGORIAS_GASTO);
const BADGE_TIPO_COMPRA = (t) =>
  t === "GASTO"
    ? `<span class="insignia morado">💼 Gasto/Servicio</span>`
    : t === "MIXTA"
      ? `<span class="insignia azul">📦+💼 Mixta</span>`
      : "";
const BADGE_TIPO_DOC = (td) =>
  td === "NOTA_CREDITO"
    ? `<span class="insignia ambar">↩️ NC Prov.</span>`
    : td === "NOTA_DEBITO"
      ? `<span class="insignia azul">📈 ND Prov.</span>`
      : "";
const TEXTO_TIPO_DOC = (td) => (td === "NOTA_CREDITO" ? "Nota de Crédito de proveedor" : td === "NOTA_DEBITO" ? "Nota de Débito de proveedor" : "Factura de compra");
const TEXTO_CREDITO_FISCAL = (tc) =>
  tc === "PRORRATA" ? "Uso común / Prorrata (Art. 34 LIVA)"
    : tc === "SIN_DERECHO" ? "Sin derecho a crédito fiscal (Costo / Gasto)"
      : "Crédito fiscal 100% deducible";
const TEXTO_TIPO_COMPRA = (t) => (t === "GASTO" ? "Gasto / Servicio (sin inventario)" : t === "MIXTA" ? "Mixta (mercancía + gastos)" : "Mercancía (inventario)");
const pestanas = () => `<div class="chips tres">${[["PRODUCTO", "📦 Productos"], ["SERVICIO", "🛠️ Servicios"], ["COMPRAS", "🧾 Compras"]]
  .map(([v, t]) => `<button class="chip ${v === "COMPRAS" ? "activo" : ""}" data-f="${v}">${t}</button>`).join("")}</div>`;
const cablearPestanas = () => raiz.querySelectorAll(".chip").forEach((b) => b.addEventListener("click", () => {
  if (b.dataset.f === "COMPRAS") return; fijarFiltro(b.dataset.f); location.hash = "#/inventario";
}));

// ------------------------------------------------------------------ rutas
export async function vistaCompras(estado, id) {
  try {
    if (id === "nueva") return nuevaCompra(estado);
    if (id) return await verCompra(id, estado);
  } catch (e) { aviso(e.message); location.hash = "#/compras"; return; }
  listaCompras();
}
export async function vistaProveedores(estado, id) {
  try {
    if (id === "nuevo") return formProveedor(null);
    if (id) return formProveedor((await api(`proveedores/${encodeURIComponent(id)}`)).proveedor);
  } catch (e) { aviso(e.message); location.hash = "#/proveedores"; return; }
  listaProveedores();
}
export async function vistaExistencias(estado, id) {
  try { return await detalleStock(id); } catch (e) { aviso(e.message); location.hash = "#/inventario"; }
}

// ------------------------------------------------------------------ lista de compras
function listaCompras() {
  raiz.innerHTML = `
    <header class="encabezado"><h1>🧾 Compras</h1><button class="icono" id="provs" data-ayuda="Proveedores" aria-label="Proveedores">👥</button>
      <button class="icono azul" id="nueva" data-ayuda="Registrar una compra" aria-label="Nueva compra">＋</button></header>
    ${pestanas()}
    <input id="buscar" type="search" placeholder="🔎 Buscar por proveedor o factura" aria-label="Buscar" autocomplete="off">
    <div id="lista" class="lista"><p class="suave">Cargando…</p></div>${navegacion("inventario")}`;
  $("#nueva").addEventListener("click", () => (location.hash = "#/compras/nueva"));
  $("#provs").addEventListener("click", () => (location.hash = "#/proveedores"));
  cablearPestanas(); activar();
  const cargar = async () => {
    if (!$("#buscar")) return;
    try {
      const { compras } = await api(`compras?q=${encodeURIComponent($("#buscar").value)}`);
      const caja = $("#lista"); if (!caja) return;
      caja.innerHTML = compras.length ? compras.map((x) => `<article class="fila ${x.estado === "ANULADA" ? "apagado" : ""}" data-id="${x.id}">
        <div class="dato"><strong>${x.tipo_documento === "NOTA_CREDITO" ? "NC" : x.tipo_documento === "NOTA_DEBITO" ? "ND" : "Factura"} ${esc(x.factura_numero)} · ${esc(x.proveedor_nombre)}</strong>
          <small class="suave">${fechaDoc(x.fecha)}${x.total_usd != null ? ` · ${x.tipo_documento === "NOTA_CREDITO" ? "-" : ""}${usd(x.total_usd)}` : ""}${x.planilla_importacion ? ` · DUA ${esc(x.planilla_importacion)}` : ""}</small></div>
        ${BADGE_TIPO_DOC(x.tipo_documento)}${BADGE_TIPO_COMPRA(x.tipo_compra)}${x.estado === "ANULADA" ? `<span class="insignia rojo">Anulada</span>` : ""}${x.modo === "PRACTICA" ? `<span class="insignia">🧪</span>` : ""}</article>`).join("")
        : `<p class="suave">${$("#buscar").value ? "Sin resultados." : "Aún no has registrado compras. Toca ＋ para registrar la primera."}</p>`;
      caja.querySelectorAll("[data-id]").forEach((el) => el.addEventListener("click", () => (location.hash = `#/compras/${el.dataset.id}`)));
    } catch (e) { if ($("#lista")) $("#lista").innerHTML = `<p class="error">${esc(e.message)}</p>`; }
  };
  let espera; $("#buscar").addEventListener("input", () => { clearTimeout(espera); espera = setTimeout(cargar, 250); });
  cargar();
}

// ------------------------------------------------------------------ registrar una compra
function nuevaCompra(estado) {
  const hoy = hoyCaracas(), d = { proveedor: null, lineas: [] }, tasaInicial = String(estado?.negocio?.tasa_bcv ?? "").replace(".", ",");
  const esFormal = (estado?.negocio?.tipo_contribuyente || "ORDINARIO") === "FORMAL";
  raiz.innerHTML = `
    <header class="encabezado"><button class="icono" id="atras" data-ayuda="Volver" aria-label="Volver">←</button><h1>Registrar compra</h1></header>
    <section class="tarjeta" id="sec-prov"></section>
    <section class="tarjeta"><span class="etiqueta">🧾 DOCUMENTO DEL PROVEEDOR</span>
      <label for="tipo_documento">Tipo de documento (Art. 70 RLIVA)
        <select id="tipo_documento">
          <option value="FACTURA" selected>Factura de compra</option>
          <option value="NOTA_CREDITO">↩️ Nota de Crédito de proveedor (resta IVA / devolución)</option>
          <option value="NOTA_DEBITO">📈 Nota de Débito de proveedor (suma ajuste / recargo)</option>
        </select>
      </label>
      <div id="caja-compra-afectada" hidden>
        <label for="compra_afectada_id">Factura afectada del proveedor (opcional si es histórica)
          <select id="compra_afectada_id"><option value="">— Selecciona primero el proveedor —</option></select>
        </label>
      </div>
      ${campo("factura_numero", "Número del documento (Factura / NC / ND)", "", "text", 'required maxlength="40"')}
      ${campo("control_numero", "Número de control (opcional)", "", "text", 'maxlength="40"')}
      ${campo("fecha", "📅 Fecha del documento", hoy, "date", `max="${hoy}" required`)}
      ${campo("tasa_bcv", "💱 Tasa BCV de la fecha del documento (Bs por USD)", tasaInicial, "text", 'required inputmode="decimal" maxlength="20"')}
      <p class="pista">Con esta tasa se pasa el documento a bolívares para el Libro de Compras. Si es de otro día, escribe la tasa BCV de ese día.</p>
      ${!esFormal ? `<label for="tipo_credito_fiscal" style="margin-top:8px">⚖️ Tratamiento del IVA en Libro de Compras (Art. 34 LIVA)
        <select id="tipo_credito_fiscal">
          <option value="TOTAL" selected>Crédito fiscal 100% deducible (ventas gravadas)</option>
          <option value="PRORRATA">Uso común / Prorrata automática (ventas gravadas y exentas)</option>
          <option value="SIN_DERECHO">Sin derecho a crédito fiscal (IVA va al costo / gasto)</option>
        </select>
      </label>` : `<input type="hidden" id="tipo_credito_fiscal" value="SIN_DERECHO">`}
      <details style="margin-top:8px"><summary class="suave" style="cursor:pointer">🚢 Importación (Planilla DUA / Expediente — opcional)</summary>
        <div style="margin-top:6px">
          ${campo("planilla_importacion", "Planilla de Importación (DUA)", "", "text", 'maxlength="40" placeholder="Ej: C-2026-000123"')}
          ${campo("expediente_importacion", "N.º Expediente de Importación", "", "text", 'maxlength="40" placeholder="Ej: EXP-2026-045"')}
        </div>
      </details></section>
    <section class="tarjeta"><span class="etiqueta">📦 PRODUCTOS O 💼 GASTOS / SERVICIOS</span><div id="lineas"></div>
      <div class="dos-botones">
        <button type="button" class="boton chico morado" id="add-prod">🏷️ Agregar producto</button>
        <button type="button" class="boton chico contorno-azul" id="add-gasto">💼 Agregar gasto o servicio</button>
      </div>
      <div id="picker" hidden></div></section>
    <section class="tarjeta" id="sec-totales"></section>
    <section class="tarjeta"><label for="nota">📝 Nota (opcional)</label><textarea id="nota" rows="2" maxlength="300"></textarea></section>
    <p class="error" id="error" role="alert" hidden></p>
    <button class="boton verde" type="button" id="registrar">REGISTRAR COMPRA</button>`;
  $("#atras").addEventListener("click", () => (location.hash = "#/compras"));

  const cargarFacturasProveedor = async () => {
    const sel = $("#compra_afectada_id");
    if (!sel) return;
    if (!d.proveedor) {
      sel.innerHTML = `<option value="">— Selecciona primero el proveedor —</option>`;
      return;
    }
    try {
      const { compras: facs } = await api(`compras?proveedor_id=${d.proveedor.id}&tipo_documento=FACTURA&solo_vigentes=1`);
      sel.innerHTML = `<option value="">— Sin vincular (factura histórica fuera del sistema) —</option>`
        + facs.map((f) => `<option value="${f.id}">Factura ${esc(f.factura_numero)} · ${fechaDoc(f.fecha)}${f.total_usd != null ? ` · ${usd(f.total_usd)}` : ""}</option>`).join("");
    } catch {
      sel.innerHTML = `<option value="">— Sin vincular —</option>`;
    }
  };
  $("#tipo_documento").addEventListener("change", () => {
    const td = $("#tipo_documento").value;
    $("#caja-compra-afectada").hidden = td === "FACTURA";
    if (td !== "FACTURA") cargarFacturasProveedor();
  });

  const pintarProv = () => {
    const s = $("#sec-prov");
    if (d.proveedor) {
      s.innerHTML = `<span class="etiqueta">👥 PROVEEDOR</span><div class="fila sin-borde"><div class="dato"><strong>${esc(d.proveedor.nombre)}</strong><small class="suave">${esc(d.proveedor.rif)}</small></div><button type="button" class="boton chico" id="prov-cambiar">Cambiar</button></div>`;
      $("#prov-cambiar").addEventListener("click", () => { d.proveedor = null; pintarProv(); cargarFacturasProveedor(); });
      if ($("#tipo_documento").value !== "FACTURA") cargarFacturasProveedor();
      return;
    }
    s.innerHTML = `<span class="etiqueta">👥 PROVEEDOR</span>
      <input id="prov-q" type="search" placeholder="🔎 Buscar proveedor" autocomplete="off" aria-label="Buscar proveedor"><div id="prov-res" class="lista"></div>
      <button type="button" class="boton chico" id="prov-nuevo">＋ Proveedor nuevo</button>
      <form id="prov-form" hidden>${campo("rif", "🪪 RIF o cédula", "", "text", 'required placeholder="J-12345678-9" autocapitalize="characters"')}
        ${campo("nombre", "🏢 Nombre o razón social", "", "text", "required")}${ERROR}<button class="boton" type="submit">GUARDAR Y USAR</button></form>`;
    const buscar = async () => {
      if (!$("#prov-q")) return;
      try {
        const { proveedores } = await api(`proveedores?q=${encodeURIComponent($("#prov-q").value)}`);
        if (!$("#prov-res")) return;
        $("#prov-res").innerHTML = (proveedores.length ? `<p class="pista">Toca un proveedor para elegirlo:</p>` : "") + proveedores.slice(0, 6).map((p) =>
          `<article class="fila" data-p="${p.id}"><div class="dato"><strong>${esc(p.nombre)}</strong><small class="suave">${esc(p.rif)}</small></div></article>`).join("")
          || `<p class="suave">No hay coincidencias. Crea el proveedor con «＋ Proveedor nuevo».</p>`;
        $("#prov-res").querySelectorAll("[data-p]").forEach((el) => el.addEventListener("click", () => { d.proveedor = proveedores.find((p) => String(p.id) === el.dataset.p); pintarProv(); }));
      } catch (e) { if ($("#prov-res")) $("#prov-res").innerHTML = `<p class="error">${esc(e.message)}</p>`; }
    };
    let espera; $("#prov-q").addEventListener("input", () => { clearTimeout(espera); espera = setTimeout(buscar, 250); });
    $("#prov-nuevo").addEventListener("click", () => { $("#prov-form").hidden = !$("#prov-form").hidden; });
    enviar($("#prov-form"), async (v) => { const { id } = await api("proveedores", "POST", v); d.proveedor = (await api(`proveedores/${id}`)).proveedor; pintarProv(); });
    buscar();
  };

  const pintarLineas = () => {
    $("#lineas").innerHTML = d.lineas.length ? d.lineas.map((l, i) => l.tipo === "GASTO" ? `
      <div class="reng" data-i="${i}">
        <div class="reng-cab"><span>💼 Gasto / servicio operativo</span><button type="button" class="x" data-quitar="${i}" aria-label="Quitar renglón">✕</button></div>
        <label>Categoría<select data-campo="categoria" aria-label="Categoría del gasto">${CATEGORIAS_GASTO.map(([k, t]) => `<option value="${k}" ${k === l.categoria ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
        <label>Concepto o descripción<input data-campo="descripcion" value="${esc(l.descripcion)}" maxlength="200" placeholder="Ej: Alquiler mensual, Internet fibra, Honorarios" aria-label="Concepto del gasto o servicio"></label>
        <div class="reng-fila">
          <label>Cant.<input data-campo="cantidad" value="${esc(l.cantidad)}" inputmode="decimal" aria-label="Cantidad"></label>
          <label>Monto USD<input data-campo="costo" value="${esc(l.costo)}" inputmode="decimal" placeholder="0,00" aria-label="Monto en USD"></label>
          <label>IVA<select data-campo="alicuota_iva" aria-label="IVA">${[[16, "16%"], [8, "8%"], [31, "31%"], [0, "0% Sin IVA"]].map(([n, t]) => `<option value="${n}" ${n === l.alicuota_iva ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        </div>
        ${l.alicuota_iva === 0 ? `<label>Clasificación IVA 0% (Art. 70 RLIVA)<select data-campo="tipo_exencion" aria-label="Clasificación IVA 0%">${OPCIONES_EXENCION.map(([k, t]) => `<option value="${k}" ${k === (l.tipo_exencion || "EXENTA") ? "selected" : ""}>${t}</option>`).join("")}</select></label>` : ""}
        <small class="suave" data-sub="${i}"></small>
        <small class="suave">💼 Entra al Libro de Compras (Art. 70 RLIVA) e IVA crédito fiscal sin tocar el inventario.</small>
      </div>` : `
      <div class="reng" data-i="${i}">
        <div class="reng-cab"><span>📦 ${esc(l.nombre)}</span><button type="button" class="x" data-quitar="${i}" aria-label="Quitar renglón">✕</button></div>
        <div class="reng-fila">
          <label>Cant.<input data-campo="cantidad" value="${esc(l.cantidad)}" inputmode="decimal" aria-label="Cantidad"></label>
          <label>Costo USD c/u<input data-campo="costo" value="${esc(l.costo)}" inputmode="decimal" placeholder="0,00" aria-label="Costo por unidad en USD"></label>
          <label>IVA<select data-campo="alicuota_iva" aria-label="IVA">${[[16, "16%"], [8, "8%"], [31, "31%"], [0, "0% Sin IVA"]].map(([n, t]) => `<option value="${n}" ${n === l.alicuota_iva ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        </div>
        ${l.alicuota_iva === 0 ? `<label>Clasificación IVA 0% (Art. 70 RLIVA)<select data-campo="tipo_exencion" aria-label="Clasificación IVA 0%">${OPCIONES_EXENCION.map(([k, t]) => `<option value="${k}" ${k === (l.tipo_exencion || "EXENTA") ? "selected" : ""}>${t}</option>`).join("")}</select></label>` : ""}
        <small class="suave" data-sub="${i}"></small>
        ${l.controla ? `<small class="suave">Ahora hay ${cantidadTexto(l.stock_milli)} en existencias.</small>` : `<small class="suave">⚠️ Este producto aún no controla existencias: al guardar empezará a controlarlas con esta cantidad.</small>`}
      </div>`).join("") : `<p class="suave">Agrega productos de inventario o gastos/servicios de la factura del proveedor (alquiler, internet, flete, honorarios…).</p>`;
    refrescar();
  };
  const editar = (e) => {
    const el = e.target.closest("[data-campo]"); if (!el) return;
    const l = d.lineas[Number(el.closest("[data-i]").dataset.i)], k = el.dataset.campo;
    if (k === "alicuota_iva") {
      const prev = l.alicuota_iva;
      l.alicuota_iva = Number(el.value);
      if (l.alicuota_iva > 0) l.tipo_exencion = "EXENTA";
      if ((prev === 0) !== (l.alicuota_iva === 0)) { pintarLineas(); return; }
    } else {
      l[k] = el.value;
    }
    refrescar();
  };
  $("#lineas").addEventListener("input", editar); $("#lineas").addEventListener("change", editar);
  $("#lineas").addEventListener("click", (e) => { const q = e.target.closest("[data-quitar]"); if (q) { d.lineas.splice(Number(q.dataset.quitar), 1); pintarLineas(); } });
  $("#add-gasto").addEventListener("click", () => {
    $("#picker").hidden = true;
    d.lineas.push({ tipo: "GASTO", categoria: "SERVICIOS", descripcion: "", cantidad: "1", costo: "", alicuota_iva: 16, tipo_exencion: "EXENTA" });
    pintarLineas();
    const ult = raiz.querySelector(`[data-i="${d.lineas.length - 1}"] [data-campo="descripcion"]`);
    ult?.focus();
  });
  $("#add-prod").addEventListener("click", () => {
    const p = $("#picker"); p.hidden = !p.hidden; if (p.hidden) return;
    p.innerHTML = `<input id="inv-q" type="search" placeholder="🔎 Buscar en el inventario" autocomplete="off" aria-label="Buscar en el inventario"><div id="inv-res" class="lista"></div>`;
    const cargar = async () => {
      if (!$("#inv-q")) return;
      try {
        const { items } = await api(`catalogo?tipo=PRODUCTO&q=${encodeURIComponent($("#inv-q").value)}`), activos = items.filter((i) => i.activo);
        if (!$("#inv-res")) return;
        $("#inv-res").innerHTML = activos.map((i) => `<article class="fila" data-it="${i.id}"><span class="icono-tipo">📦</span><div class="dato"><strong>${esc(i.nombre)}</strong>
          <small class="suave">${i.controla_stock ? `Existencias: ${cantidadTexto(i.stock_milli)}` : "Sin control de existencias"}</small></div></article>`).join("")
          || `<p class="suave">No hay productos. Créalos primero en Inventario o usa «💼 Agregar gasto o servicio».</p>`;
        $("#inv-res").querySelectorAll("[data-it]").forEach((el) => el.addEventListener("click", () => {
          const i = activos.find((x) => String(x.id) === el.dataset.it);
          d.lineas.push({ tipo: "PRODUCTO", producto_id: i.id, nombre: i.nombre, cantidad: "1", costo: "", alicuota_iva: i.alicuota_iva, tipo_exencion: i.tipo_exencion || "EXENTA", controla: !!i.controla_stock, stock_milli: i.stock_milli });
          p.hidden = true; pintarLineas();
        }));
      } catch (e) { if ($("#inv-res")) $("#inv-res").innerHTML = `<p class="error">${esc(e.message)}</p>`; }
    };
    let espera; $("#inv-q").addEventListener("input", () => { clearTimeout(espera); espera = setTimeout(cargar, 250); }); cargar();
  });

  const calculo = () => {
    const validas = []; let malas = 0;
    d.lineas.forEach((l, i) => {
      const cant = aCantidadMilli(l.cantidad), costo = aCentavos(l.costo);
      const descMala = l.tipo === "GASTO" && String(l.descripcion || "").trim().length < 2;
      if (descMala || cant === null || Number.isNaN(cant) || !costo || Number.isNaN(costo)) { malas++; return; }
      validas.push({ cantidad_milli: cant, precio_usd: costo, alicuota_cent: Math.round(l.alicuota_iva * 100), tipo_exencion: l.alicuota_iva === 0 ? (l.tipo_exencion || "EXENTA") : "EXENTA", _i: i });
    });
    const tasa = aTasaE8($("#tasa_bcv")?.value ?? ""), e8 = tasa && !Number.isNaN(tasa) ? tasa : null;
    try { return { r: calcular(validas, e8), validas, malas, e8 }; } catch (e) { return { error: e.message, validas, malas }; }
  };
  function refrescar() {
    const c = calculo(), t = $("#sec-totales");
    if (c.error) { t.innerHTML = `<p class="error">${esc(c.error)}</p>`; return; }
    c.validas.forEach((v, k) => { const el = raiz.querySelector(`[data-sub="${v._i}"]`); if (el) el.textContent = `Subtotal ${usd(c.r.renglones[k].monto_usd)}`; });
    d.lineas.forEach((l, i) => {
      if (!c.validas.some((v) => v._i === i)) {
        const el = raiz.querySelector(`[data-sub="${i}"]`);
        if (el) el.textContent = l.tipo === "GASTO"
          ? "⚠️ Escribe el concepto, la cantidad y el monto en USD (ejemplo: Alquiler, 1 y 120,00)"
          : "⚠️ Escribe la cantidad y el costo (ejemplo: 10 y 3,50)";
      }
    });
    t.innerHTML = `<span class="etiqueta">💰 TOTAL DE LA COMPRA</span>
      <div class="tot"><span>Subtotal</span><b>${usd(c.r.subtotal_usd)}</b></div><div class="tot"><span>IVA</span><b>${usd(c.r.iva_usd)}</b></div>
      <div class="tot grande"><span>TOTAL USD</span><b>${usd(c.r.total_usd)}</b></div>
      ${c.e8 ? `<div class="tot"><span>IVA en bolívares</span><b>${bs(c.r.iva_bs / 100)}</b></div><div class="tot grande"><span>TOTAL Bs</span><b>${bs(c.r.total_bs / 100)}</b></div>` : `<p class="error">Escribe una tasa BCV válida (ejemplo: 36,50).</p>`}`;
  }
  $("#tasa_bcv").addEventListener("input", refrescar);

  $("#registrar").addEventListener("click", async () => {
    const err = $("#error"), btn = $("#registrar"); err.hidden = true; btn.disabled = true;
    try {
      if (!d.proveedor) throw new Error("Elige el proveedor.");
      const c = calculo();
      if (c.error) throw new Error(c.error);
      if (!c.e8) throw new Error("Escribe una tasa BCV válida (ejemplo: 36,50).");
      if (!d.lineas.length || c.malas) throw new Error("Revisa los renglones: hay descripciones, cantidades o montos que faltan o están mal escritos.");
      const hayProd = d.lineas.some((l) => l.tipo !== "GASTO");
      const hayGasto = d.lineas.some((l) => l.tipo === "GASTO");
      const nuevos = d.lineas.filter((l) => l.tipo !== "GASTO" && !l.controla).map((l) => l.nombre);
      const notaStock = hayProd && hayGasto
        ? "Los productos entrarán a existencias y los gastos/servicios irán al Libro de Compras sin tocar el inventario."
        : hayGasto
          ? "Entrará al Libro de Compras y al crédito fiscal de IVA sin modificar existencias de inventario."
          : "Entrarán a las existencias y se actualiza el costo promedio.";
      if (!confirm(`¿Registrar la factura ${$("#factura_numero").value} de ${d.proveedor.nombre} por ${usd(c.r.total_usd)} (${bs(c.r.total_bs / 100)} a tasa ${$("#tasa_bcv").value})?\n\n${notaStock}`
        + (nuevos.length ? `\n\nEmpezarán a controlar existencias: ${[...new Set(nuevos)].join(", ")}.` : ""))) return;
      const tipoDoc = $("#tipo_documento").value || "FACTURA";
      const compraAfId = tipoDoc !== "FACTURA" ? Number($("#compra_afectada_id")?.value || 0) || null : null;
      const r = await api("compras", "POST", {
        proveedor_id: d.proveedor.id,
        tipo_documento: tipoDoc,
        ...(compraAfId ? { compra_afectada_id: compraAfId } : {}),
        tipo_credito_fiscal: $("#tipo_credito_fiscal")?.value || "TOTAL",
        planilla_importacion: $("#planilla_importacion")?.value || "",
        expediente_importacion: $("#expediente_importacion")?.value || "",
        factura_numero: $("#factura_numero").value,
        control_numero: $("#control_numero").value,
        fecha: $("#fecha").value,
        tasa_bcv: $("#tasa_bcv").value,
        nota: $("#nota").value,
        lineas: d.lineas.map((l) => l.tipo === "GASTO"
          ? { tipo: "GASTO", categoria: l.categoria, descripcion: l.descripcion, cantidad: l.cantidad, costo_usd: l.costo, alicuota_iva: l.alicuota_iva, tipo_exencion: l.alicuota_iva === 0 ? (l.tipo_exencion || "EXENTA") : "EXENTA" }
          : { tipo: "PRODUCTO", producto_id: l.producto_id, cantidad: l.cantidad, costo_usd: l.costo, alicuota_iva: l.alicuota_iva, tipo_exencion: l.alicuota_iva === 0 ? (l.tipo_exencion || "EXENTA") : "EXENTA" }),
      });
      aviso(`${tipoDoc === "NOTA_CREDITO" ? "Nota de Crédito" : tipoDoc === "NOTA_DEBITO" ? "Nota de Débito" : "Compra"} registrada ✅`);
      location.hash = `#/compras/${r.id}`;
    } catch (e) { err.textContent = e.message; err.hidden = false; } finally { btn.disabled = false; }
  });
  pintarProv(); pintarLineas();
}

// ------------------------------------------------------------------ ver una compra
async function verCompra(id, estado) {
  const res = await api(`compras/${encodeURIComponent(id)}`);
  const { compra: C, renglones, impuestos = [], notas_relacionadas: notasRel = [], retenciones = [] } = res;
  const anulada = C.estado === "ANULADA";
  const tipoContrib = estado?.negocio?.tipo_contribuyente || "ORDINARIO";
  const esEspecial = tipoContrib === "ESPECIAL";
  const esFormal = tipoContrib === "FORMAL";
  const puedeEmitirRet = !anulada && C.tasa_e8 != null && !esFormal && puede("admin");
  const puedeAnular = !anulada && puede("admin");
  const esDemo = Boolean(estado?.demo?.activo);
  const hoy = hoyCaracas();
  const retIvaVigente = retenciones.find((r) => r.tipo_impuesto === "IVA" && r.estado === "VIGENTE");
  const retIslrVigente = retenciones.find((r) => r.tipo_impuesto === "ISLR" && r.estado === "VIGENTE");
  const puedeRetIva = puedeEmitirRet && esEspecial && (C.iva_bs ?? 0) > 0 && !retIvaVigente;
  const puedeRetIslr = puedeEmitirRet && (C.subtotal_bs ?? 0) > 0 && !retIslrVigente;
  const tipoDocTitulo = C.tipo_documento === "NOTA_CREDITO" ? "NC Proveedor" : C.tipo_documento === "NOTA_DEBITO" ? "ND Proveedor" : "Compra";

  raiz.innerHTML = `
    <header class="encabezado"><button class="icono" id="atras" data-ayuda="Volver" aria-label="Volver">←</button><h1>${tipoDocTitulo} ${esc(C.factura_numero)}</h1>
      <span class="insignia ${anulada ? "rojo" : "verde"}">${anulada ? "Anulada" : "Registrada"}</span></header>
    ${C.modo === "PRACTICA" ? `<section class="aviso-practica"><b>🧪 MODO PRÁCTICA</b> · compra de prueba.</section>` : ""}
    ${anulada ? `<section class="aviso-anulado">⛔ ANULADA el ${fechaDoc(C.anulado_en)} · Motivo: ${esc(C.motivo_anulacion)}</section>` : ""}
    <section class="tarjeta">
      <div class="tot"><span>Proveedor</span><b>${esc(C.proveedor_nombre)}</b></div><div class="tot"><span>RIF</span><b>${esc(C.proveedor_rif)}</b></div>
      <div class="tot"><span>Documento</span><b>${esc(TEXTO_TIPO_DOC(C.tipo_documento))}</b></div>
      ${C.compra_afectada ? `<div class="tot"><span>Factura afectada</span><b><a href="#/compras/${C.compra_afectada.id}">Factura ${esc(C.compra_afectada.factura_numero)} (${fechaDoc(C.compra_afectada.fecha)})</a></b></div>` : ""}
      <div class="tot"><span>Clasificación</span><b>${esc(TEXTO_TIPO_COMPRA(C.tipo_compra))}</b></div>
      ${!esFormal ? `<div class="tot"><span>Crédito fiscal IVA</span><b>${esc(TEXTO_CREDITO_FISCAL(C.tipo_credito_fiscal))}</b></div>` : ""}
      <div class="tot"><span>Fecha del documento</span><b>${fechaDoc(C.fecha)}</b></div>
      ${C.control_numero ? `<div class="tot"><span>N.º de control</span><b>${esc(C.control_numero)}</b></div>` : ""}
      ${C.planilla_importacion ? `<div class="tot"><span>Planilla Importación (DUA)</span><b>${esc(C.planilla_importacion)}</b></div>` : ""}
      ${C.expediente_importacion ? `<div class="tot"><span>Expediente Importación</span><b>${esc(C.expediente_importacion)}</b></div>` : ""}
    </section>
    ${notasRel.length ? `<section class="tarjeta"><span class="etiqueta">🔗 NOTAS DE CRÉDITO / DÉBITO VINCULADAS</span>
      ${notasRel.map((n) => `<div class="reng-ver ${n.estado === "ANULADA" ? "apagado" : "enlace"}" data-compra="${n.id}">
        <div><b>${n.tipo_documento === "NOTA_CREDITO" ? "↩️ NC" : "📈 ND"} ${esc(n.factura_numero)}</b>${n.estado === "ANULADA" ? " · anulada" : ""}<br><small class="suave">${fechaDoc(n.fecha)}</small></div>
        ${n.total_usd != null ? `<b>${n.tipo_documento === "NOTA_CREDITO" ? "-" : "+"}${usd(n.total_usd)}</b>` : ""}</div>`).join("")}</section>` : ""}
    <section class="tarjeta"><span class="etiqueta">${C.tipo_compra === "GASTO" ? "💼 GASTOS Y SERVICIOS" : C.tipo_compra === "MIXTA" ? "📦 PRODUCTOS Y 💼 GASTOS" : "📦 PRODUCTOS"}</span>${renglones.map((l) => {
      const esGasto = l.tipo === "GASTO" || l.producto_id == null;
      const cat = esGasto && l.categoria ? ` · ${ETIQUETA_CAT_GASTO[l.categoria] || l.categoria}` : "";
      return `<div class="reng-ver"><div><b>${esGasto ? "💼" : "📦"} ${esc(l.descripcion)}</b><br>
      <small class="suave">${cantidadTexto(l.cantidad_milli)}${l.costo_usd != null ? ` × ${usd(l.costo_usd)}` : ""} · ${l.alicuota_cent ? "IVA " + l.alicuota_cent / 100 + "%" : etiquetaExencion(l.tipo_exencion)}${esc(cat)}</small></div>${l.monto_usd != null ? `<b>${usd(l.monto_usd)}</b>` : ""}</div>`;
    }).join("")}</section>
    ${C.total_usd != null ? `<section class="tarjeta"><div class="tot"><span>Subtotal</span><b>${usd(C.subtotal_usd)}</b></div><div class="tot"><span>IVA</span><b>${usd(C.iva_usd)}</b></div>
      <div class="tot grande"><span>TOTAL</span><b>${usd(C.total_usd)}</b></div></section>` : ""}
    ${C.tasa_e8 && C.total_bs != null ? `<section class="tarjeta"><span class="etiqueta">🇻🇪 EN BOLÍVARES (Libro de Compras)</span>
      <div class="tot"><span>Tasa BCV usada</span><b>${(C.tasa_e8 / 1e8).toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}</b></div>
      ${impuestos.flatMap((i) => {
        if (i.alicuota_cent !== 0) return [`<div class="tot"><span>Base ${i.alicuota_cent / 100}% · IVA ${bs(i.iva_bs / 100)}</span><b>${bs(i.base_bs / 100)}</b></div>`];
        const exo = i.exonerada_bs ?? 0, ns = i.no_sujeta_bs ?? 0, ex = i.exenta_bs ?? (i.base_bs - exo - ns);
        const filas = [];
        if (ex) filas.push(`<div class="tot"><span>Exentas</span><b>${bs(ex / 100)}</b></div>`);
        if (exo) filas.push(`<div class="tot"><span>Exoneradas</span><b>${bs(exo / 100)}</b></div>`);
        if (ns) filas.push(`<div class="tot"><span>No Sujetas</span><b>${bs(ns / 100)}</b></div>`);
        return filas.length ? filas : [`<div class="tot"><span>Exentas</span><b>${bs(i.base_bs / 100)}</b></div>`];
      }).join("")}
      <div class="tot"><span>IVA en documento</span><b>${bs(C.iva_bs / 100)}</b></div><div class="tot grande"><span>TOTAL Bs</span><b>${bs(C.total_bs / 100)}</b></div></section>`
      : C.total_usd != null ? `<section class="tarjeta"><p class="pista">Compra registrada antes de guardar la tasa: no tiene montos en bolívares.</p></section>` : ""}
    ${C.tasa_e8 && C.total_bs != null && !esFormal ? `<section class="tarjeta" id="sec-retenciones">
      <div class="reng-cab"><span class="etiqueta">🏛️ RETENCIONES PRACTICADAS (AGENTE DE RETENCIÓN)</span>
        <span class="insignia ${esEspecial ? "azul" : "gris"}">${esEspecial ? "SPE · IVA e ISLR" : "Ordinario · ISLR"}</span></div>
      ${retenciones.length ? retenciones.map((rt) => {
        const esImpRet = C.modo === "REAL" && estado?.negocio?.medio_facturacion === "IMPRENTA_DIGITAL" && rt.estado === "VIGENTE";
        return `
        <div class="reng ${rt.estado === "ANULADA" ? "apagado" : ""}">
          <div class="reng-cab">
            <strong>${rt.tipo_impuesto === "IVA" ? "🧾 Retención IVA" : "📑 Retención ISLR"} · ${esc(rt.numero_comprobante)}</strong>
            <span class="insignia ${rt.estado === "ANULADA" ? "rojo" : "verde"}">${rt.estado === "ANULADA" ? "Anulada" : "Vigente"}</span>
          </div>
          ${rt.control_fiscal ? `<div><span class="insignia azul">🏛️ Control Imprenta: ${esc(rt.control_fiscal)}</span></div>` : esImpRet ? `<div><span class="insignia ambar">⏳ Pendiente de Imprenta Digital</span></div>` : ""}
          ${esImpRet && !rt.control_fiscal && rt.imprenta_error ? `<p class="error" style="margin:4px 0">${esc(rt.imprenta_error)}</p>` : ""}
          <small class="suave">Fecha: ${fechaDoc(rt.fecha_retencion)} · ${(rt.porcentaje_cent / 100).toLocaleString("es-VE", { maximumFractionDigits: 2 })}%${rt.sustraendo_bs ? ` · Sustr. Bs. ${bs(rt.sustraendo_bs / 100)}` : ""}${rt.concepto_codigo ? ` · Cód. ${esc(rt.concepto_codigo)}` : ""}</small>
          <div class="tot"><span>Impuesto retenido</span><b>Bs. ${bs(rt.monto_retenido_bs / 100)}</b></div>
          ${rt.tipo_impuesto === "IVA" && rt.estado === "VIGENTE" ? `<small class="pista" style="display:block;margin-top:4px">Plazo legal de entrega al proveedor: dentro de los 2 días hábiles del período siguiente (Art. 16 SNAT/2025/000054).</small>` : ""}
          <div class="dos-botones" style="margin-top:6px">
            <button type="button" class="boton chico verde" data-ret-pdf="${rt.id}">🖨️ PDF Interno</button>
            ${C.modo === "REAL" && rt.control_fiscal ? `<button type="button" class="boton chico" data-ret-imprenta-pdf="${rt.id}">🏛️ PDF Imprenta Oficial</button>` : ""}
            ${esImpRet && !rt.control_fiscal && puedeEmitirRet ? `<button type="button" class="boton chico contorno-azul" data-ret-reintentar="${rt.id}">🔄 Reintentar Imprenta</button>` : ""}
            ${rt.estado === "VIGENTE" && puede("admin") ? `<button type="button" class="boton chico contorno" data-ret-anular="${rt.id}">⛔ Anular</button>` : ""}
          </div>
          ${rt.estado === "VIGENTE" && puede("admin") ? `<form class="tarjeta" data-ret-anular-form="${rt.id}" hidden style="margin-top:8px">
            ${campo(`mot_ret_${rt.id}`, "Motivo de anulación (mínimo 5 letras)", "", "text", 'required minlength="5" maxlength="200"')}
            ${ERROR}<button class="boton chico rojo" type="submit">CONFIRMAR ANULACIÓN</button></form>` : ""}
        </div>`;
      }).join("") : `<p class="suave">Aún no se han emitido comprobantes de retención para esta compra.</p>`}
      ${(puedeRetIva || puedeRetIslr) ? `
        <button type="button" class="boton chico morado" id="btn-abrir-ret" style="margin-top:8px">＋ Emitir Comprobante de Retención</button>
        <form id="ret-form" class="tarjeta" hidden style="margin-top:8px">
          <label for="ret_tipo">Tipo de impuesto a retener
            <select id="ret_tipo" name="tipo_impuesto">
              ${puedeRetIva ? `<option value="IVA">IVA (Providencia SNAT/2025/000054 · SPE)</option>` : ""}
              ${puedeRetIslr ? `<option value="ISLR">ISLR (Decreto 1.808)</option>` : ""}
            </select>
          </label>
          ${campo("fecha_retencion", "📅 Fecha del comprobante", hoy >= C.fecha ? hoy : C.fecha, "date", `min="${C.fecha}" max="${hoy}" required`)}
          <div id="caja-ret-iva" ${puedeRetIva ? "" : "hidden"}>
            <label for="ret_pct_iva">% Retención IVA
              <select id="ret_pct_iva"><option value="75" selected>75% (Proveedor contribuyente ordinario)</option><option value="100">100% (Factura sin requisitos / caso especial)</option></select>
            </label>
            <small class="pista" style="display:block;margin-top:4px">SNAT/2025/000054: entregar al proveedor en los primeros <strong>2 días hábiles</strong> del período siguiente (Art. 16). Referencia: compras de caja chica o viáticos ≤ <strong>20 UT</strong> suelen estar exceptuadas (confirme con su contador).</small>
          </div>
          <div id="caja-ret-islr" ${puedeRetIva ? "hidden" : ""}>
            <label for="ret_preset_islr">Concepto Decreto 1.808 (opcional)
              <select id="ret_preset_islr"><option value="">Cargando catálogo Decreto 1.808…</option></select>
            </label>
            <div class="reng-fila">
              <label>Código SENIAT<input id="ret_cod" maxlength="10" value="${/^[JGC]/i.test(String(C.proveedor_rif || "").trim()) ? "055" : "053"}" placeholder="053 / 055"></label>
              <label>% ISLR (1–34%)<input id="ret_pct_islr" inputmode="decimal" value="${/^[JGC]/i.test(String(C.proveedor_rif || "").trim()) ? "2" : "1"}" placeholder="2"></label>
            </div>
            ${campo("ret_concepto_desc", "Descripción del concepto", "Servicios / Honorarios profesionales", "text", 'maxlength="160"')}
            ${campo("ret_sustraendo_bs", "Sustraendo en Bs (auto para PN residentes)", "", "text", 'inputmode="decimal" placeholder="0,00"')}
            <div class="fila" style="justify-content:space-between;align-items:center;gap:8px;margin-top:4px">
              <small class="suave" id="ret-ut-info">Unidad Tributaria vigente: Bs. 43,00</small>
              ${puede("ajustes") ? `<button type="button" class="boton-mini" id="btn-editar-ut">Ajustar UT</button>` : ""}
            </div>
            <div id="caja-editar-ut" style="margin-top:6px" hidden>
              <div class="fila" style="gap:6px;flex-wrap:wrap;align-items:center">
                <input id="inp-ut-bs" type="text" inputmode="decimal" placeholder="43,00" style="max-width:120px" aria-label="Valor Unidad Tributaria en Bs">
                <input id="inp-ut-vigente" type="date" aria-label="Fecha de vigencia de la Unidad Tributaria" style="max-width:165px">
                <button type="button" class="boton-mini" id="btn-guardar-ut">Guardar UT</button>
              </div>
              <small class="pista" style="display:block;margin-top:4px">Según el Art. 356 del COT 2026 (G.O. Ext. 7.120), para <strong>retenciones</strong> una nueva UT rige el <strong>1.er día hábil del mes siguiente</strong>. Confirme el valor y la fecha con su contador antes de guardar.</small>
            </div>
          </div>
          <p class="pista" id="ret-preview"></p>
          ${ERROR}<button class="boton verde" type="submit">EMITIR COMPROBANTE DE RETENCIÓN</button>
        </form>` : !esEspecial && !anulada && puedeEmitirRet ? `<p class="pista" style="margin-top:6px">Las retenciones de IVA en compras solo aplican a Contribuyentes Especiales (SPE).</p>` : ""}
    </section>` : ""}
    ${C.nota ? `<section class="tarjeta"><span class="etiqueta">📝 NOTA</span><p>${esc(C.nota)}</p></section>` : ""}
    <p class="error" id="error" role="alert" hidden></p>
    ${puedeAnular ? `<button type="button" class="boton contorno" id="anular">⛔ Anular documento</button>
      <form id="anular-form" class="tarjeta" hidden>${campo("motivo", "Motivo de la anulación (mínimo 5 letras)", "", "text", 'required minlength="5" maxlength="200"')}
      ${ERROR}<button class="boton rojo" type="submit">CONFIRMAR ANULACIÓN</button></form>` : ""}`;

  $("#atras").addEventListener("click", () => (location.hash = "#/compras"));
  raiz.querySelectorAll("[data-compra]").forEach((el) => el.addEventListener("click", () => (location.hash = `#/compras/${el.dataset.compra}`)));

  // Descarga PDF de comprobantes de retención
  raiz.querySelectorAll("[data-ret-pdf]").forEach((btn) => btn.addEventListener("click", async () => {
    const rt = retenciones.find((x) => String(x.id) === btn.dataset.retPdf);
    if (!rt) return;
    try {
      const bytes = await construirPdfComprobanteRetencion(await cargarPdfLib(), { retencion: rt, compra: C, negocio: estado?.negocio || {}, esDemo });
      descargar(new Blob([bytes], { type: "application/pdf" }), nombreComprobanteRetencion(rt, esDemo));
      aviso("Comprobante PDF descargado ✅");
    } catch (e) { aviso(e.message); }
  }));

  // Descarga PDF oficial de Imprenta Digital en retenciones selladas
  raiz.querySelectorAll("[data-ret-imprenta-pdf]").forEach((btn) => btn.addEventListener("click", async () => {
    const retId = btn.dataset.retImprentaPdf;
    const rt = retenciones.find((x) => String(x.id) === retId);
    try {
      const resp = await fetch(`/api/compras/retenciones/${retId}/imprenta-pdf?descarga=1`, { credentials: "same-origin" });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.error || "No se pudo descargar el PDF oficial de la Imprenta Digital.");
      }
      const bytes = new Uint8Array(await resp.arrayBuffer());
      descargar(new Blob([bytes], { type: "application/pdf" }), nombreComprobanteRetencion(rt || { numero_comprobante: retId }, esDemo));
      aviso("PDF oficial de Imprenta descargado ✅");
    } catch (e) { aviso(e.message); }
  }));

  // Reintentar sellado en Imprenta Digital para retenciones pendientes
  raiz.querySelectorAll("[data-ret-reintentar]").forEach((btn) => btn.addEventListener("click", async () => {
    const retId = btn.dataset.retReintentar;
    btn.disabled = true;
    try {
      const r = await api(`compras/retenciones/${retId}/imprenta-reintentar`, "POST", {});
      aviso(`Retención sellada en Imprenta ✅ (${r.retencion?.control_fiscal || "OK"})`);
      await verCompra(id, estado);
    } catch (e) {
      aviso(e.message);
      await verCompra(id, estado);
    }
  }));

  // Anular comprobante de retención individual
  raiz.querySelectorAll("[data-ret-anular]").forEach((btn) => btn.addEventListener("click", () => {
    const f = raiz.querySelector(`[data-ret-anular-form="${btn.dataset.retAnular}"]`);
    if (f) { f.hidden = !f.hidden; if (!f.hidden) f.querySelector("input")?.focus(); }
  }));
  raiz.querySelectorAll("[data-ret-anular-form]").forEach((f) => {
    const retId = f.dataset.retAnularForm;
    enviar(f, async (v) => {
      const motivo = v[`mot_ret_${retId}`];
      const resAn = await api(`compras/retenciones/${retId}/anular`, "POST", { motivo });
      if (resAn?.imprenta_anulacion && !resAn.imprenta_anulacion.ok && resAn.imprenta_anulacion.error) {
        aviso(`Anulada localmente. Aviso imprenta: ${resAn.imprenta_anulacion.error}`);
      } else {
        aviso("Comprobante de retención anulado ✅");
      }
      await verCompra(id, estado);
    });
  });

  // Formulario de emisión de nueva retención
  if ($("#ret-form")) {
    let catalogoIslr = [];
    let utBsCent = 4300;
    let utVigenteDesde = "2025-06-02";
    const primerDiaMesSiguiente = (iso) => {
      const m = /^(\d{4})-(\d{2})/.exec(String(iso || ""));
      if (!m) return hoy;
      const y = Number(m[1]), mo = Number(m[2]);
      const ny = mo === 12 ? y + 1 : y, nmo = mo === 12 ? 1 : mo + 1;
      return `${ny}-${String(nmo).padStart(2, "0")}-01`;
    };
    const calcularSustraendoAutoCent = (pctNum) => {
      const pctCent = Math.round((Number(pctNum) || 0) * 100);
      if (utBsCent <= 0 || pctCent <= 0) return 0;
      return Math.floor((utBsCent * pctCent + 60) / 120);
    };
    const refrescarInfoUt = () => {
      const el = $("#ret-ut-info");
      if (el) el.textContent = `Unidad Tributaria vigente: Bs. ${bs(utBsCent / 100)} (desde ${utVigenteDesde} · sustraendo PN automático)`;
    };
    const actualizarPreviewRet = () => {
      const p = $("#ret-preview"); if (!p) return;
      const tipo = $("#ret_tipo").value;
      if (tipo === "IVA") {
        const pct = Number($("#ret_pct_iva").value) || 75;
        const retBs = redondear(C.iva_bs || 0, pct * 100, 10000);
        p.innerHTML = `IVA compra: <b>Bs. ${bs((C.iva_bs || 0) / 100)}</b> × ${pct}% = <b>Bs. ${bs(retBs / 100)}</b> a retener.`;
      } else {
        const pct = Number(String($("#ret_pct_islr").value || "0").replace(",", ".")) || 0;
        const sust = aCentavos($("#ret_sustraendo_bs")?.value || "") || 0;
        const bruto = redondear(C.subtotal_bs || 0, Math.round(pct * 100), 10000);
        const neto = Math.max(0, bruto - (Number.isNaN(sust) ? 0 : sust));
        p.innerHTML = `Base imponible: <b>Bs. ${bs((C.subtotal_bs || 0) / 100)}</b> × ${pct}%${sust > 0 ? ` − Sustr. Bs. ${bs(sust / 100)}` : ""} = <b>Bs. ${bs(neto / 100)}</b> a retener.`;
      }
    };
    const syncTipoRet = () => {
      const esIva = $("#ret_tipo").value === "IVA";
      $("#caja-ret-iva").hidden = !esIva;
      $("#caja-ret-islr").hidden = esIva;
      actualizarPreviewRet();
    };
    $("#btn-abrir-ret")?.addEventListener("click", async () => {
      $("#ret-form").hidden = !$("#ret-form").hidden;
      syncTipoRet();
      if (!$("#ret-form").hidden && !catalogoIslr.length) {
        try {
          const r = await api("compras/catalogo-islr");
          catalogoIslr = r.conceptos || [];
          if (Number(r.unidad_tributaria_bs_cent) > 0) utBsCent = Number(r.unidad_tributaria_bs_cent);
          if (r.unidad_tributaria_vigente_desde) utVigenteDesde = String(r.unidad_tributaria_vigente_desde);
          refrescarInfoUt();
          const sel = $("#ret_preset_islr");
          if (sel) {
            const esPjSel = /^[JGC]/i.test(String(C.proveedor_rif || "").trim());
            sel.innerHTML = `<option value="">— Elegir concepto Decreto 1.808 —</option>`
              + catalogoIslr.map((x) => {
                const codTxt = esPjSel ? (x.codigo_pj || x.codigo) : (x.codigo_pn || x.codigo);
                const marca = x.por_confirmar_contador ? " · confirmar contador" : "";
                return `<option value="${esc(x.codigo)}">${esc(codTxt)} · ${esc(x.concepto)} (PN ${x.porcentaje_pn}% / PJ ${x.porcentaje_pj}%${marca})</option>`;
              }).join("");
          }
        } catch {}
      }
    });
    $("#btn-editar-ut")?.addEventListener("click", () => {
      const box = $("#caja-editar-ut");
      if (!box) return;
      box.hidden = !box.hidden;
      if (!box.hidden && $("#inp-ut-bs")) {
        $("#inp-ut-bs").value = (utBsCent / 100).toFixed(2).replace(".", ",");
        if ($("#inp-ut-vigente") && !$("#inp-ut-vigente").value) {
          $("#inp-ut-vigente").value = primerDiaMesSiguiente(hoy);
        }
        $("#inp-ut-bs").focus();
      }
    });
    $("#btn-guardar-ut")?.addEventListener("click", async () => {
      const val = $("#inp-ut-bs")?.value || "";
      const vig = $("#inp-ut-vigente")?.value || "";
      try {
        const payload = vig ? { valor_bs: val, vigente_desde: vig } : { valor_bs: val };
        const r = await api("compras/unidad-tributaria", "PUT", payload);
        if (Number(r.unidad_tributaria_bs_cent) > 0 && (!vig || vig <= hoy)) {
          utBsCent = Number(r.unidad_tributaria_bs_cent);
          utVigenteDesde = String(r.unidad_tributaria_vigente_desde || utVigenteDesde);
        }
        refrescarInfoUt();
        $("#caja-editar-ut").hidden = true;
        $("#ret_preset_islr")?.dispatchEvent(new Event("change"));
        aviso(vig && vig > hoy
          ? `UT programada: Bs. ${bs(Number(r.unidad_tributaria_bs_cent) / 100)} desde ${vig} ✅`
          : `Unidad Tributaria actualizada a Bs. ${bs(Number(r.unidad_tributaria_bs_cent) / 100)} ✅`);
      } catch (e) { aviso(e.message); }
    });
    $("#ret_tipo")?.addEventListener("change", syncTipoRet);
    $("#ret_pct_iva")?.addEventListener("change", actualizarPreviewRet);
    $("#ret_pct_islr")?.addEventListener("input", actualizarPreviewRet);
    $("#ret_sustraendo_bs")?.addEventListener("input", actualizarPreviewRet);
    $("#ret_preset_islr")?.addEventListener("change", () => {
      const it = catalogoIslr.find((x) => x.codigo === $("#ret_preset_islr").value);
      if (it) {
        const esPj = /^[JGC]/i.test(String(C.proveedor_rif || "").trim());
        const pctElegido = esPj ? it.porcentaje_pj : it.porcentaje_pn;
        const codElegido = esPj ? (it.codigo_pj || it.codigo) : (it.codigo_pn || it.codigo);
        $("#ret_cod").value = codElegido;
        $("#ret_pct_islr").value = String(pctElegido);
        $("#ret_concepto_desc").value = it.concepto;
        if (!esPj && it.sustraendo_pn) {
          const sustCent = calcularSustraendoAutoCent(pctElegido);
          $("#ret_sustraendo_bs").value = (sustCent / 100).toFixed(2).replace(".", ",");
        } else {
          $("#ret_sustraendo_bs").value = "";
        }
        actualizarPreviewRet();
      }
    });
    enviar($("#ret-form"), async () => {
      const tipo = $("#ret_tipo").value;
      const body = tipo === "IVA"
        ? { tipo_impuesto: "IVA", porcentaje: Number($("#ret_pct_iva").value), fecha_retencion: $("#fecha_retencion").value }
        : {
            tipo_impuesto: "ISLR",
            porcentaje: $("#ret_pct_islr").value,
            sustraendo_bs: $("#ret_sustraendo_bs").value,
            concepto_codigo: $("#ret_cod").value,
            concepto_descripcion: $("#ret_concepto_desc").value,
            fecha_retencion: $("#fecha_retencion").value,
          };
      const r = await api(`compras/${C.id}/retenciones`, "POST", body);
      aviso(r.imprenta_aviso || `Comprobante ${r.retencion?.numero_comprobante || ""} emitido ✅`);
      await verCompra(id, estado);
    });
  }

  $("#anular")?.addEventListener("click", () => { $("#anular-form").hidden = false; $("#motivo").focus(); });
  if ($("#anular-form")) enviar($("#anular-form"), async (v) => { await api(`compras/${C.id}/anular`, "POST", { motivo: v.motivo }); aviso("Documento anulado ✅"); await verCompra(id, estado); });
}

// ------------------------------------------------------------------ proveedores
function listaProveedores() {
  raiz.innerHTML = `
    <header class="encabezado"><button class="icono" id="atras" data-ayuda="Volver" aria-label="Volver">←</button><h1>👥 Proveedores</h1>
      <button class="icono azul" id="nuevo" data-ayuda="Agregar un proveedor" aria-label="Nuevo proveedor">＋</button></header>
    <input id="buscar" type="search" placeholder="🔎 Buscar por nombre o RIF" aria-label="Buscar" autocomplete="off">
    <div id="lista" class="lista"><p class="suave">Cargando…</p></div>${navegacion("inventario")}`;
  $("#atras").addEventListener("click", () => (location.hash = "#/compras"));
  $("#nuevo").addEventListener("click", () => (location.hash = "#/proveedores/nuevo")); activar();
  const cargar = async () => {
    if (!$("#buscar")) return;
    try {
      const { proveedores } = await api(`proveedores?q=${encodeURIComponent($("#buscar").value)}`);
      const caja = $("#lista"); if (!caja) return;
      caja.innerHTML = proveedores.length ? proveedores.map((p) => `<article class="fila" data-id="${p.id}"><div class="dato"><strong>${esc(p.nombre)}</strong>
        <small class="suave">${esc(p.rif)}${p.whatsapp ? " · " + esc(telefono(p.whatsapp)?.bonito ?? p.whatsapp) : ""}</small></div></article>`).join("")
        : `<p class="suave">${$("#buscar").value ? "Sin resultados." : "Aún no tienes proveedores. Toca ＋ para agregar el primero."}</p>`;
      caja.querySelectorAll("[data-id]").forEach((el) => el.addEventListener("click", () => (location.hash = `#/proveedores/${el.dataset.id}`)));
    } catch (e) { if ($("#lista")) $("#lista").innerHTML = `<p class="error">${esc(e.message)}</p>`; }
  };
  let espera; $("#buscar").addEventListener("input", () => { clearTimeout(espera); espera = setTimeout(cargar, 250); });
  cargar();
}

function formProveedor(p) {
  const v = p ?? {};
  raiz.innerHTML = `
    <header class="encabezado"><button class="icono" id="atras" data-ayuda="Volver" aria-label="Volver">←</button><h1>${p ? "Editar proveedor" : "Nuevo proveedor"}</h1></header>
    <form id="f" class="tarjeta">
      ${campo("rif", "🪪 RIF o cédula", v.rif, "text", 'required placeholder="J-12345678-9" autocapitalize="characters"')}
      ${campo("nombre", "🏢 Nombre o razón social", v.nombre, "text", "required")}
      ${campo("whatsapp", "📲 WhatsApp (opcional)", v.whatsapp ? (telefono(v.whatsapp)?.bonito ?? v.whatsapp) : "", "tel", 'placeholder="0414-1234567"')}
      ${campo("email", "✉️ Correo (opcional)", v.email, "email")}
      ${campo("direccion", "📍 Dirección (opcional)", v.direccion)}
      ${ERROR}<button class="boton" type="submit">${p ? "GUARDAR CAMBIOS" : "GUARDAR"}</button>
      ${p ? `<button class="boton contorno" type="button" id="borrar">Eliminar proveedor</button>` : ""}</form>`;
  $("#atras").addEventListener("click", () => (location.hash = "#/proveedores"));
  enviar($("#f"), async (d) => { await api(p ? `proveedores/${p.id}` : "proveedores", p ? "PUT" : "POST", d); aviso("Guardado ✅"); location.hash = "#/proveedores"; });
  $("#borrar")?.addEventListener("click", async () => {
    if (!confirm(`¿Eliminar a "${p.nombre}"?`)) return;
    try { await api(`proveedores/${p.id}`, "DELETE"); aviso("Eliminado"); location.hash = "#/proveedores"; } catch (e) { aviso(e.message); }
  });
}

// ------------------------------------------------------------------ existencias de un producto
const MOTIVOS = [["DANADO", "Dañado"], ["PERDIDO", "Perdido o robado"], ["GARANTIA", "Garantía (devuelto al proveedor)"], ["USO_INTERNO", "Uso interno"], ["SOBRANTE", "Sobrante (apareció de más)"]];
const etiquetaMov = (m) => ({
  COMPRA: "🧾 Compra",
  CARGA: "➕ Carga directa",
  VENTA: "🧾 Venta",
  DEVOLUCION_VENTA: String(m.nota || "").startsWith("Nota de crédito") ? "↩️ Devolución (Nota de crédito)" : "↩️ Devolución (factura anulada)",
  ANULACION_COMPRA: "⛔ Compra anulada",
  AJUSTE: `🛠️ Ajuste: ${MOTIVOS.find((x) => x[0] === m.motivo)?.[1] ?? ""}`,
})[m.tipo] ?? m.tipo;

async function detalleStock(id) {
  const m = await api(`existencias/${encodeURIComponent(id)}/movimientos`), P = m.producto;
  const estado = !P.controla_stock ? "" : m.stock_milli <= 0 ? "AGOTADO" : P.stock_minimo_milli != null && m.stock_milli <= P.stock_minimo_milli ? "BAJO" : "";
  raiz.innerHTML = `
    <header class="encabezado"><button class="icono" id="atras" data-ayuda="Volver" aria-label="Volver">←</button><h1>${esc(P.nombre)}</h1>
      ${estado ? `<span class="insignia ${estado === "AGOTADO" ? "rojo" : "ambar"}">${estado === "AGOTADO" ? "Agotado" : "Poco stock"}</span>` : ""}</header>
    <section class="tarjeta">
      <div class="tot"><span>Controla existencias</span><b>${P.controla_stock ? "Sí" : "No"}</b></div>
      <div class="tot grande"><span>Existencias</span><b>${P.controla_stock ? cantidadTexto(m.stock_milli) : "—"}</b></div>
      <div class="tot"><span>Valor en inventario</span><b>${usd(m.valor_usd)}</b></div>
      <div class="tot"><span>Costo promedio</span><b>${usd(P.costo_centavos)}</b></div>
      ${P.stock_minimo_milli != null ? `<div class="tot"><span>Avisar cuando queden</span><b>${cantidadTexto(P.stock_minimo_milli)} o menos</b></div>` : ""}</section>
    <p class="error" id="error" role="alert" hidden></p>
    <button type="button" class="boton verde" id="b-carga">➕ Cargar existencias (sin factura)</button>
    <form id="f-carga" class="tarjeta" hidden>
      ${campo("cantidad", "Cantidad que entra", "", "text", 'required inputmode="decimal"')}${campo("costo_usd", "Costo por unidad en USD", "", "text", 'required inputmode="decimal" placeholder="0,00"')}
      ${campo("nota", "Nota (opcional)", "", "text", 'maxlength="200" placeholder="Ejemplo: inventario inicial"')}${ERROR}<button class="boton" type="submit">GUARDAR CARGA</button></form>
    <button type="button" class="boton contorno-azul" id="b-ajuste">🛠️ Ajustar existencias</button>
    <form id="f-ajuste" class="tarjeta" hidden>
      <label for="motivo">Motivo</label><select id="motivo" name="motivo">${MOTIVOS.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select>
      ${campo("a_cantidad", "Cantidad", "", "text", 'required inputmode="decimal"')}${campo("a_nota", "Explica el ajuste (mínimo 5 letras)", "", "text", 'required minlength="5" maxlength="200"')}
      ${ERROR}<button class="boton rojo" type="submit">GUARDAR AJUSTE</button></form>
    <section class="tarjeta"><span class="etiqueta">📜 MOVIMIENTOS</span>${m.movimientos.length ? m.movimientos.map((x) => `<div class="reng-ver ${x.documento_id || x.compra_id ? "enlace" : ""}" ${x.documento_id ? `data-ir="#/factura/${x.documento_id}"` : x.compra_id ? `data-ir="#/compras/${x.compra_id}"` : ""}>
      <div><b>${etiquetaMov(x)}</b><br><small class="suave">${fechaDoc(x.fecha)}${x.nota ? " · " + esc(x.nota) : ""}</small></div>
      <b class="${x.cantidad_milli < 0 ? "rojo-txt" : ""}">${x.cantidad_milli > 0 ? "+" : ""}${cantidadTexto(x.cantidad_milli)}</b></div>`).join("") : `<p class="suave">Todavía no hay movimientos.</p>`}</section>`;
  $("#atras").addEventListener("click", () => (location.hash = "#/inventario"));
  raiz.querySelectorAll("[data-ir]").forEach((el) => el.addEventListener("click", () => (location.hash = el.dataset.ir)));
  $("#b-carga").addEventListener("click", () => { $("#f-carga").hidden = !$("#f-carga").hidden; });
  $("#b-ajuste").addEventListener("click", () => { $("#f-ajuste").hidden = !$("#f-ajuste").hidden; });
  enviar($("#f-carga"), async (v) => { await api("existencias/carga", "POST", { producto_id: P.id, cantidad: v.cantidad, costo_usd: v.costo_usd, nota: v.nota }); aviso("Existencias cargadas ✅"); await detalleStock(id); });
  enviar($("#f-ajuste"), async (v) => { await api("existencias/ajuste", "POST", { producto_id: P.id, motivo: v.motivo, cantidad: v.a_cantidad, nota: v.a_nota }); aviso("Ajuste guardado ✅"); await detalleStock(id); });
}
