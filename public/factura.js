// Módulo FACTURA (pantallas): lista, editor de borradores, vista del documento, IGTF por factura, Notas de Crédito (devoluciones SENIAT) y PDF.
// Toda la matemática del dinero sale de dinero.js (la misma que usa el servidor).
import { $, raiz, esc, bs, usd, aTexto, api, aviso, confirmar, campo, enviar, navegacion, activar, descargar, compartir, cargarPdfLib, abrirEnlace, puede, etiquetaProvidencia, ERROR } from "./comun.js?v=20261231v742";
import { aTasaE8, aCantidadMilli, aCentavos, calcular, cantidadTexto, usdABs } from "./dinero.js?v=20261231v742";
import { construirPdf, nombreArchivo, numeroDoc, numeroRecibo, metodoNombre } from "./pdf.js?v=20261231v742";
import { mensajeDocumento, enlaceWhatsApp } from "./pagos.js?v=20261231v742";

const OPCIONES_EXENCION = [
  ["EXENTA", "Exento (E)"],
  ["EXONERADA", "Exonerado (EX)"],
  ["NO_SUJETA", "No Sujeto (NS)"],
];
const etiquetaExencion = (t) => (t === "EXONERADA" ? "Exonerado" : t === "NO_SUJETA" ? "No Sujeto" : "Exento");
const filasSinIvaHtml = (i, conBs = false) => {
  const exoU = i.exonerada_usd ?? 0, nsU = i.no_sujeta_usd ?? 0, exU = i.exenta_usd ?? (i.base_usd - exoU - nsU);
  const exoB = i.exonerada_bs ?? 0, nsB = i.no_sujeta_bs ?? 0, exB = i.exenta_bs ?? ((i.base_bs ?? 0) - exoB - nsB);
  const out = [];
  if (exU || exB) out.push(`<div class="tot"><span>Monto exento</span><b>${usd(exU)}${conBs ? ` · Bs. ${bs(exB / 100)}` : ""}</b></div>`);
  if (exoU || exoB) out.push(`<div class="tot"><span>Monto exonerado</span><b>${usd(exoU)}${conBs ? ` · Bs. ${bs(exoB / 100)}` : ""}</b></div>`);
  if (nsU || nsB) out.push(`<div class="tot"><span>Monto no sujeto</span><b>${usd(nsU)}${conBs ? ` · Bs. ${bs(nsB / 100)}` : ""}</b></div>`);
  return out.length ? out.join("") : `<div class="tot"><span>Monto exento</span><b>${usd(i.base_usd)}${conBs ? ` · Bs. ${bs((i.base_bs ?? 0) / 100)}` : ""}</b></div>`;
};

const NOMBRE = { FACTURA: "Factura", PRESUPUESTO: "Presupuesto", NOTA_CREDITO: "Nota de crédito", NOTA_DEBITO: "Nota de débito" };
const nombreDe = (d) => (d.es_nota_credito ? "Nota de crédito" : d.es_nota_debito ? "Nota de débito" : NOMBRE[d.tipo] ?? d.tipo);
const ESTADOS = { BORRADOR: ["Borrador", "gris"], EMITIDO: ["Emitido", "verde"], FACTURADO: ["Facturado", "azul"], ANULADO: ["Anulado", "rojo"] };
const dia = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas" }).format(d);
const fechaDoc = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");
const costoAlVuelo = (t) => { const c = aCentavos(t); return c == null || Number.isNaN(c) ? null : c; };
const stockPoco = (l, q) => (l?.controla && q > l.stock_milli ? ` · ⚠️ Solo hay ${cantidadTexto(Math.max(l.stock_milli, 0))} en existencias` : "");
const bannerPractica = (estado) => (estado.modo === "PRACTICA"
  ? `<section class="aviso-practica"><b>🧪 MODO PRÁCTICA</b> · Documentos de prueba; se limpian al activar la numeración oficial en Ajustes.</section>` : "");
const bannerImprentaPruebas = (estado) => {
  if (estado?.modo === "PRACTICA") return "";
  const n = estado?.negocio;
  if (n?.imprenta_en_pruebas) {
    return `<section class="aviso-anulado" id="aviso-imprenta-pruebas">⚠️ <b>IMPRENTA DIGITAL EN AMBIENTE PRUEBAS:</b> Tu empresa está en <b>Modo Real</b>, pero la Imprenta Digital apunta a <b>Pruebas/Calidad</b>. La emisión fiscal real está bloqueada hasta configurarla en <b>Producción</b> en <a href="#/ajustes">Ajustes</a>.</section>`;
  }
  if (n?.medio_facturacion === "IMPRENTA_DIGITAL" && n?.imprenta_configurada === false) {
    return `<section class="aviso-anulado" id="aviso-imprenta-sin-config">⚠️ <b>IMPRENTA DIGITAL SIN CONFIGURAR:</b> Tu empresa está en <b>Modo Real</b> bajo modalidad Imprenta Digital, pero faltan tus credenciales de <b>Producción</b>. Configúrala en <a href="#/ajustes">Ajustes</a> antes de emitir facturas reales.</section>`;
  }
  return "";
};
async function reintentarSiImprentaPruebas(err, fnReintento) {
  if (err?.codigo === "IMPRENTA_EN_PRUEBAS") {
    if (err?.datos?.puede_forzar && confirm(`⚠️ ${err.message}\n\n¿Deseas FORZAR esta emisión en modo Pruebas como Súper Administrador? Quedará registrada en auditoría y marcada SIN VALIDEZ FISCAL.`)) {
      return await fnReintento({ confirmar_imprenta_pruebas: true });
    }
    throw err;
  }
  if (err?.codigo === "IMPRENTA_NO_CONFIGURADA") {
    if (err?.datos?.puede_forzar && confirm(`⚠️ ${err.message}\n\n¿Deseas FORZAR esta emisión sin configurar la Imprenta Digital como Súper Administrador? Quedará registrada en auditoría.`)) {
      return await fnReintento({ confirmar_imprenta_sin_configurar: true });
    }
    throw err;
  }
  throw err;
}

function parseFechaUtc(s) {
  const t = String(s || "").trim().replace(" ", "T");
  if (!t) return null;
  const f = new Date(/(Z|[+-]\d{2}:?\d{2})$/i.test(t) ? t : `${t}Z`);
  return Number.isNaN(f.getTime()) ? null : f;
}

function tasaInfo(estado) {
  const n = estado.negocio, e8 = aTasaE8(String(n.tasa_bcv));
  const f = n.tasa_bcv_fecha ? parseFechaUtc(n.tasa_bcv_fecha) : null;
  const dias = f ? Math.round((Date.parse(`${dia(new Date())}T00:00:00Z`) - Date.parse(`${dia(f)}T00:00:00Z`)) / 86400000) : null;
  const cuando = dias === null ? "sin fecha" : dias <= 0 ? "actualizada hoy" : dias === 1 ? "actualizada ayer" : `actualizada hace ${dias} días`;
  return { e8: e8 && !Number.isNaN(e8) ? e8 : null, valor: Number(n.tasa_bcv) || 0, cuando, vieja: dias === null || dias > 3 };
}

let tab = "FACTURA"; // FACTURA | PRESUPUESTO | NOTA_CREDITO | NOTA_DEBITO
let soloSinControl = false;

export async function vistaFactura(estado, id, extra, opts = {}) {
  if (id === "nuevo") return editor(estado, null, extra === "PRESUPUESTO" ? "PRESUPUESTO" : "FACTURA");
  if (id) {
    try { return extra === "editar" ? await editor(estado, await cargarBorrador(id)) : await ver(estado, id); }
    catch (e) { aviso(e.message); location.hash = "#/factura"; return; }
  }
  if (opts && typeof opts.sinControl === "boolean") {
    soloSinControl = opts.sinControl;
    if (soloSinControl) tab = "FACTURA";
  }
  lista(estado);
}

// ------------------------------------------------------------------ lista
const estadoVisible = (x) => {
  if (x.es_nota_credito) return x.estado === "ANULADO" ? ["Anulada", "rojo"] : ["Aplicada", "azul"];
  if (x.tipo === "FACTURA" && x.estado === "EMITIDO") {
    if (x.total_usd - x.pagado_usd <= 0) return ["Pagada", "verde"];
    if (x.vence_el && x.vence_el < dia(new Date())) return ["Vencida", "rojo"];
    return x.pagado_usd > 0 ? ["Abonada", "ambar"] : ["Por cobrar", "gris"];
  }
  return ESTADOS[x.estado];
};
const fila = (x) => {
  const [txt, color] = estadoVisible(x);
  const nom = nombreDe(x);
  const titulo = x.numero == null ? `${nom} (borrador)` : `${nom} ${numeroDoc(x)}`;
  const refAf = (x.es_nota_credito || x.es_nota_debito) && x.factura_afectada_numero != null ? ` · Afecta Factura ${String(x.factura_afectada_numero).padStart(8, "0")}` : "";
  const sinControl = x.tipo === "FACTURA" && !x.es_nota_credito && !x.es_nota_debito && x.estado === "EMITIDO" && x.modo === "REAL" && !x.control_fiscal;
  return `<article class="fila" data-id="${x.id}">
    <div class="dato"><strong>${esc(titulo)}</strong>
      <small class="suave">${esc(x.cliente ?? "Sin cliente")}${x.fecha_emision ? " · " + fechaDoc(x.fecha_emision) : ""}${esc(refAf)}</small>
      <small class="suave">${usd(x.total_usd)}${x.total_bs != null ? ` · Bs. ${bs(x.total_bs / 100)}` : ""}${x.aplica_igtf ? " · IGTF 3%" : ""}${x.tipo === "FACTURA" && !x.es_nota_credito && x.estado === "EMITIDO" && x.total_usd - x.pagado_usd > 0 ? ` · Saldo ${usd(x.total_usd - x.pagado_usd)}` : ""}</small></div>
    ${sinControl ? `<span class="insignia ambar">Sin N.º de control</span>` : ""}<span class="insignia ${color}">${txt}</span>${x.modo === "PRACTICA" ? `<span class="insignia" title="Práctica">🧪</span>` : ""}</article>`;
};

function lista(estado) {
  let pagina = 0;
  const limite = 50;
  raiz.innerHTML = `
    <header class="encabezado"><h1>🧾 Factura</h1><button class="icono azul" id="nuevo" data-ayuda="Crear una factura o presupuesto nuevo" aria-label="Nuevo">＋</button></header>
    ${bannerPractica(estado)}
    ${bannerImprentaPruebas(estado)}
    <div class="chips">${[["FACTURA", "🧾 Facturas"], ["PRESUPUESTO", "📋 Presupuestos"], ["NOTA_CREDITO", "↩️ Notas de crédito"], ["NOTA_DEBITO", "📈 Notas de débito"]].map(([v, t]) => `<button class="chip ${v === tab ? "activo" : ""}" data-t="${v}">${t}</button>`).join("")}</div>
    <div class="dos-botones" style="margin-bottom:10px">
      <a class="boton chico contorno-azul" href="#/guias">🚚 Guías / Órdenes</a>
      <a class="boton chico contorno-azul" href="#/contingencia">📋 Contingencia</a>
    </div>
    <div class="filtros-barra">
      <input id="buscar" type="search" placeholder="🔎 Cliente, RIF, número o control fiscal" aria-label="Buscar" autocomplete="off">
      <input id="filtro-mes" class="filtro-mes" type="month" aria-label="Filtrar por mes" title="Filtrar por período mensual">
      <select id="filtro-estado" aria-label="Filtrar por estado" title="Filtrar por estado">
        <option value="">Todos los estados</option>
        <option value="EMITIDO">Emitido</option>
        <option value="BORRADOR">Borrador</option>
        <option value="ANULADO">Anulado</option>
        <option value="FACTURADO">Facturado</option>
      </select>
      <button type="button" class="chip ${soloSinControl ? "activo" : ""}" id="filtro-sin-control" ${tab !== "FACTURA" ? "hidden" : ""}>⏳ Sin N.º de control</button>
    </div>
    <div id="lista" class="lista"><p class="suave">Cargando…</p></div>
    <div id="paginacion-doc" class="dos-botones" style="margin-top:8px" hidden></div>
    ${navegacion("factura")}`;
  $("#nuevo").addEventListener("click", () => (location.hash = `#/factura/nuevo/${tab === "PRESUPUESTO" ? "PRESUPUESTO" : "FACTURA"}`));
  activar();
  const cargar = async () => {
    if (!$("#buscar")) return;
    const q = $("#buscar").value;
    const mes = $("#filtro-mes")?.value || "";
    const estadoDoc = $("#filtro-estado")?.value || "";
    const sinCtrlParam = soloSinControl && tab === "FACTURA" ? "&sin_control=1" : "";
    try {
      const { documentos, hay_mas } = await api(`documentos?tipo=${tab}&q=${encodeURIComponent(q)}&mes=${encodeURIComponent(mes)}${estadoDoc ? `&estado=${encodeURIComponent(estadoDoc)}` : ""}${sinCtrlParam}&pagina=${pagina}&limite=${limite}`);
      const caja = $("#lista"), pagCaja = $("#paginacion-doc"); if (!caja) return;
      const vacioTxt = soloSinControl && tab === "FACTURA"
        ? "Todas las facturas emitidas ya tienen su N.º de control registrado ✅."
        : tab === "NOTA_CREDITO"
        ? "No hay notas de crédito emitidas. Para crear una devolución, abre la factura original y toca «↩️ Devolver (Nota de crédito)»."
        : tab === "NOTA_DEBITO"
        ? "No hay notas de débito emitidas. Para registrar un recargo o ajuste posterior, abre la factura original y toca «📈 Emitir Nota de débito»."
        : `Aún no tienes ${tab === "FACTURA" ? "facturas" : "presupuestos"}. Toca ＋ para crear ${tab === "FACTURA" ? "la primera" : "el primero"}.`;
      caja.innerHTML = documentos.length ? documentos.map(fila).join("") : `<p class="suave">${q || mes ? "Sin resultados para este filtro." : vacioTxt}</p>`;
      caja.querySelectorAll("[data-id]").forEach((el) => el.addEventListener("click", () => (location.hash = `#/factura/${el.dataset.id}`)));
      if (pagCaja) {
        if (pagina > 0 || hay_mas) {
          pagCaja.hidden = false;
          pagCaja.innerHTML = `
            <button type="button" class="boton chico" id="doc-ant" ${pagina <= 0 ? "disabled" : ""}>← Anterior</button>
            <span class="suave" style="align-self:center;text-align:center;font-size:13px">Pág. ${pagina + 1}</span>
            <button type="button" class="boton chico" id="doc-sig" ${!hay_mas ? "disabled" : ""}>Siguiente →</button>`;
          $("#doc-ant")?.addEventListener("click", () => { if (pagina > 0) { pagina--; cargar(); } });
          $("#doc-sig")?.addEventListener("click", () => { if (hay_mas) { pagina++; cargar(); } });
        } else {
          pagCaja.hidden = true;
          pagCaja.innerHTML = "";
        }
      }
    } catch (e) { if ($("#lista")) $("#lista").innerHTML = `<p class="error">${esc(e.message)}</p>`; }
  };
  const btnSinCtrl = $("#filtro-sin-control");
  btnSinCtrl?.addEventListener("click", () => {
    soloSinControl = !soloSinControl;
    pagina = 0;
    btnSinCtrl.classList.toggle("activo", soloSinControl);
    cargar();
  });
  raiz.querySelectorAll(".chip[data-t]").forEach((b) => b.addEventListener("click", () => {
    tab = b.dataset.t; pagina = 0;
    raiz.querySelectorAll(".chip[data-t]").forEach((x) => x.classList.toggle("activo", x === b));
    if (btnSinCtrl) btnSinCtrl.hidden = tab !== "FACTURA";
    cargar();
  }));
  let espera;
  $("#buscar").addEventListener("input", () => { clearTimeout(espera); pagina = 0; espera = setTimeout(cargar, 250); });
  $("#filtro-mes").addEventListener("change", () => { pagina = 0; cargar(); });
  $("#filtro-estado")?.addEventListener("change", () => { pagina = 0; cargar(); });
  cargar();
}

// ------------------------------------------------------------------ editor de borradores
async function cargarBorrador(id) {
  const { documento: D, lineas, guia_despacho = null } = await api(`documentos/${encodeURIComponent(id)}`);
  if (D.estado !== "BORRADOR") throw new Error("Solo se puede editar un borrador.");
  const cliente = D.cliente_id ? (await api(`clientes/${D.cliente_id}`)).cliente : null;
  const totalConIva = (D.subtotal_usd ?? 0) + (D.iva_usd ?? 0);
  const esParcial = !!D.aplica_igtf && (D.igtf_base_usd ?? 0) > 0 && D.igtf_base_usd < totalConIva;
  let guiaRegla = "";
  try { guiaRegla = JSON.parse(D.parametros_json || "{}").guia_despacho_id || ""; } catch {}
  return {
    id: D.id, tipo: D.tipo, cliente, nota: D.nota ?? "", condicion: D.condicion ?? "CONTADO", dias_credito: D.dias_credito ?? "",
    guia_despacho_id: String(guia_despacho?.guia_despacho_id || guiaRegla || ""),
    aplica_igtf: !!D.aplica_igtf,
    igtf_base_usd: esParcial ? aTexto(D.igtf_base_usd) : "",
    lineas: lineas.map((l) => ({
      catalogo_id: l.catalogo_id, tipo: l.tipo, descripcion: l.descripcion, cantidad: cantidadTexto(l.cantidad_milli),
      precio: aTexto(l.precio_usd), alicuota_iva: l.alicuota_cent / 100, tipo_exencion: l.tipo_exencion || "EXENTA",
      costo_usd: l.costo_usd, costo: l.catalogo_id ? "" : aTexto(l.costo_usd),
    })),
  };
}

function editor(estado, existente, tipoNuevo) {
  const tipoContrib = estado?.negocio?.tipo_contribuyente || "ORDINARIO";
  const esFormal = tipoContrib === "FORMAL";
  const esEspecial = tipoContrib === "ESPECIAL";
  const d = existente ?? {
    id: null, tipo: tipoNuevo, cliente: null, nota: "", condicion: "CONTADO", dias_credito: "", guia_despacho_id: "",
    aplica_igtf: tipoNuevo === "FACTURA" && esEspecial && !!estado.negocio?.igtf_activo, igtf_base_usd: "", lineas: [],
  };
  if (d.guia_despacho_id == null) d.guia_despacho_id = "";
  if (d.igtf_base_usd == null) d.igtf_base_usd = "";
  if (!esEspecial) { d.aplica_igtf = false; d.igtf_base_usd = ""; }
  if (esFormal) d.lineas.forEach((l) => { l.alicuota_iva = 0; });
  const tasa = tasaInfo(estado), nombre = NOMBRE[d.tipo];
  raiz.innerHTML = `
    <header class="encabezado"><button class="icono" id="atras" data-ayuda="Volver" aria-label="Volver">←</button><h1>${d.id ? `Editar ${nombre.toLowerCase()}` : d.tipo === "FACTURA" ? "Nueva factura" : "Nuevo presupuesto"}</h1></header>
    ${bannerPractica(estado)}
    ${bannerImprentaPruebas(estado)}
    ${esFormal ? `<section class="aviso-control">🩺 <b>Contribuyente Formal (Art. 8 Ley IVA):</b> operaciones sin IVA (0%) y sin IGTF. La factura imprimirá la leyenda legal «Sin derecho a crédito fiscal».</section>` : ""}
    <section class="tarjeta" id="sec-cliente"></section>
    <section class="tarjeta"><span class="etiqueta">🧾 RENGLONES</span><div id="lineas"></div>
      <div class="dos-botones"><button type="button" class="boton chico morado" id="add-inv">🏷️ Del inventario</button><button type="button" class="boton chico" id="add-srv">🛠️ Servicio al momento</button><button type="button" class="boton chico" id="add-prod">📦 Producto al vuelo</button></div>
      <div id="picker" hidden></div></section>
    ${d.tipo === "FACTURA" && esEspecial ? `<section class="tarjeta" id="card-igtf-factura"><div class="reng-cab"><span class="etiqueta">💱 MONEDA DE COBRO E IGTF 3% (SNAT/2022/000013 · SPE)</span><span id="igtf-insignia" class="insignia ${d.aplica_igtf ? "verde" : "gris"}">${d.aplica_igtf ? "IGTF 3% Activo (Divisas)" : "Sin IGTF (Bolívares)"}</span></div>
      <label for="medio_cobro_igtf">💳 ¿En qué moneda o medio pagará el cliente?</label>
      <select id="medio_cobro_igtf">
        <option value="BS" ${!d.aplica_igtf ? "selected" : ""}>🇻🇪 Bolívares (Pago Móvil / Transferencia Bs / Efectivo Bs) — Sin IGTF (0%)</option>
        <option value="USD" ${d.aplica_igtf ? "selected" : ""}>💵 Divisas o Pago Mixto (Zelle / Binance / Efectivo USD) — Activa IGTF (3%)</option>
      </select>
      <label class="conmutador" for="aplica_igtf" style="margin-top:8px">
        <span class="conmutador-txt"><span>Calcular IGTF (3%) sobre monto en divisas</span><small id="igtf-subtxt">${d.aplica_igtf ? "Aplica 3% sobre el monto pagado en divisas (total o parcial en pagos mixtos)." : "Sin IGTF: pago en Bolívares (solo Subtotal + IVA)."}</small></span>
        <span class="switch"><input type="checkbox" role="switch" id="aplica_igtf" aria-checked="${d.aplica_igtf ? "true" : "false"}" ${d.aplica_igtf ? "checked" : ""}><span class="switch-pista" aria-hidden="true"></span></span>
      </label>
      <div id="caja-igtf-base" ${d.aplica_igtf ? "" : "hidden"} style="margin-top:8px">
        ${campo("igtf_base_usd", "💵 Monto pagado en divisas (USD) — vacío = 100% de la factura", d.igtf_base_usd, "text", 'inputmode="decimal" placeholder="Vacío = 100% (Subtotal + IVA)"')}
        <p class="pista">Si el cliente paga una parte en divisas y el resto en Bolívares, indica aquí solo la porción en divisas (USD). El 3% de IGTF se calcula únicamente sobre esa base (SNAT/2022/000013).</p>
      </div></section>` : ""}
    ${d.tipo === "FACTURA" ? `<section class="tarjeta" id="card-guia-factura"><label for="guia_despacho_id">🚚 Guía de Despacho vinculada (opcional)</label><select id="guia_despacho_id"><option value="">— Sin guía de despacho —</option></select><small class="suave">Puedes relacionar una guía emitida previamente antes de facturar.</small></section>` : ""}
    <section class="tarjeta" id="sec-totales"></section>
    ${d.tipo === "FACTURA" ? `<section class="tarjeta"><span class="etiqueta">🗓️ CONDICIÓN DE PAGO</span>
      <label class="opcion"><input type="radio" name="condicion" value="CONTADO" ${d.condicion !== "CREDITO" ? "checked" : ""}> Contado</label>
      <label class="opcion"><input type="radio" name="condicion" value="CREDITO" ${d.condicion === "CREDITO" ? "checked" : ""}> A crédito (paga después)</label>
      <div id="dias-box" hidden>${campo("dias_credito", "Días de plazo", d.dias_credito, "text", 'inputmode="numeric" maxlength="3"')}</div></section>` : ""}
    <section class="tarjeta"><label for="nota">📝 Nota o garantía (sale en el PDF)</label><textarea id="nota" rows="3" maxlength="500">${esc(d.nota)}</textarea></section>
    <p class="error" id="error" role="alert" hidden></p>
    <button class="boton verde" type="button" id="emitir">EMITIR ${nombre.toUpperCase()}</button>
    <button class="boton contorno-azul" type="button" id="guardar">Guardar borrador</button>`;
  $("#atras").addEventListener("click", () => (location.hash = d.id ? `#/factura/${d.id}` : "#/factura"));

  // ---- cliente
  const pintarCliente = () => {
    const s = $("#sec-cliente");
    if (d.cliente) {
      s.innerHTML = `<span class="etiqueta">👤 CLIENTE</span><div class="fila sin-borde"><div class="dato"><strong>${esc(d.cliente.nombre_apellido)}</strong><small class="suave">${esc(d.cliente.rif_cedula)}</small></div><button type="button" class="boton chico" id="cli-cambiar">Cambiar</button></div>`;
      $("#cli-cambiar").addEventListener("click", () => { d.cliente = null; pintarCliente(); });
      return;
    }
    s.innerHTML = `<span class="etiqueta">👤 CLIENTE</span>
      <input id="cli-q" type="search" placeholder="🔎 Buscar cliente" autocomplete="off" aria-label="Buscar cliente">
      <div id="cli-res" class="lista"></div>
      <button type="button" class="boton chico" id="cli-nuevo">＋ Cliente nuevo</button>
      <form id="cli-form" hidden>
        ${campo("rif_cedula", "🪪 Cédula o RIF (obligatorio)", "", "text", 'required placeholder="V-12345678 o J-12345678-9" autocapitalize="characters"')}
        ${campo("nombre_apellido", "👤 Nombre y apellido o razón social (obligatorio)", "", "text", "required")}
        ${campo("direccion", "📍 Dirección fiscal o domicilio (obligatorio SENIAT)", "", "text", 'required minlength="3" maxlength="200" placeholder="Ej: Av. Principal, Edif. Centro, Caracas"')}
        ${campo("whatsapp", "📲 WhatsApp / Teléfono (opcional)", "", "tel", 'placeholder="0414-1234567"')}
        ${campo("email", "✉️ Correo electrónico (opcional)", "", "email", 'placeholder="cliente@correo.com"')}
        ${ERROR}<button class="boton" type="submit">GUARDAR Y USAR</button></form>`;
    const buscar = async () => {
      if (!$("#cli-q")) return;
      try {
        const { clientes } = await api(`clientes?q=${encodeURIComponent($("#cli-q").value)}`);
        if (!$("#cli-res")) return;
        $("#cli-res").innerHTML = (clientes.length ? `<p class="pista">Toca un cliente para elegirlo:</p>` : "") + clientes.slice(0, 6).map((c) => `<article class="fila" data-c="${c.id}"><div class="dato"><strong>${esc(c.nombre_apellido)}</strong><small class="suave">${esc(c.rif_cedula)}</small></div></article>`).join("")
          || `<p class="suave">No hay coincidencias. Crea el cliente con «＋ Cliente nuevo».</p>`;
        $("#cli-res").querySelectorAll("[data-c]").forEach((el) => el.addEventListener("click", () => { d.cliente = clientes.find((c) => String(c.id) === el.dataset.c); pintarCliente(); }));
      } catch (e) { if ($("#cli-res")) $("#cli-res").innerHTML = `<p class="error">${esc(e.message)}</p>`; }
    };
    let espera; $("#cli-q").addEventListener("input", () => { clearTimeout(espera); espera = setTimeout(buscar, 250); });
    $("#cli-nuevo").addEventListener("click", () => { $("#cli-form").hidden = !$("#cli-form").hidden; });
    enviar($("#cli-form"), async (v) => {
      const { id } = await api("clientes", "POST", v);
      d.cliente = (await api(`clientes/${id}`)).cliente; pintarCliente();
    });
    buscar();
  };

  // ---- renglones
  const pintarLineas = () => {
    $("#lineas").innerHTML = d.lineas.length ? d.lineas.map((l, i) => `
      <div class="reng" data-i="${i}">
        <div class="reng-cab"><span>${l.catalogo_id ? (l.tipo === "SERVICIO" ? "🛠️ Servicio" : "📦 Producto") : l.tipo === "PRODUCTO" ? "📦 Producto al vuelo" : "🛠️ Servicio al momento"}</span><button type="button" class="x" data-quitar="${i}" aria-label="Quitar renglón">✕</button></div>
        <input data-campo="descripcion" value="${esc(l.descripcion)}" placeholder="Descripción" maxlength="200" aria-label="Descripción">
        <div class="reng-fila">
          <label>Cant.<input data-campo="cantidad" value="${esc(l.cantidad)}" inputmode="decimal" aria-label="Cantidad"></label>
          <label>Precio USD<input data-campo="precio" value="${esc(l.precio)}" inputmode="decimal" placeholder="0,00" aria-label="Precio en USD"></label>
          <label>IVA${esFormal ? `<span class="iva-fijo">0% (${etiquetaExencion(l.tipo_exencion)})</span>`
            : l.catalogo_id ? `<span class="iva-fijo">${l.alicuota_iva ? l.alicuota_iva + "%" : etiquetaExencion(l.tipo_exencion)}</span>`
            : `<select data-campo="alicuota_iva" aria-label="IVA">${[[16, "16%"], [8, "8%"], [31, "31%"], [0, "0% Sin IVA"]].map(([n, t]) => `<option value="${n}" ${n === l.alicuota_iva ? "selected" : ""}>${t}</option>`).join("")}</select>`}</label>
        </div>
        ${l.alicuota_iva === 0 ? `<label>Clasificación IVA 0% (Art. 72 RLIVA)<select data-campo="tipo_exencion" aria-label="Clasificación IVA 0%">${OPCIONES_EXENCION.map(([k, t]) => `<option value="${k}" ${k === (l.tipo_exencion || "EXENTA") ? "selected" : ""}>${t}</option>`).join("")}</select></label>` : ""}
        ${!l.catalogo_id && l.tipo === "PRODUCTO" ? `<label>🔒 Costo USD c/u (solo lo ves tú)<input data-campo="costo" value="${esc(l.costo ?? "")}" inputmode="decimal" placeholder="Opcional" aria-label="Costo en USD"></label>` : ""}
        <small class="suave" data-sub="${i}"></small>
      </div>`).join("") : `<p class="suave">Agrega productos o servicios del inventario, o un servicio al momento.</p>`;
    refrescar();
  };
  const editarCampo = (e) => {
    const el = e.target.closest("[data-campo]"); if (!el) return;
    const l = d.lineas[Number(el.closest("[data-i]").dataset.i)], k = el.dataset.campo;
    if (k === "alicuota_iva") {
      const prev = l.alicuota_iva;
      l.alicuota_iva = esFormal ? 0 : Number(el.value);
      if (l.alicuota_iva > 0) l.tipo_exencion = "EXENTA";
      if ((prev === 0) !== (l.alicuota_iva === 0)) { pintarLineas(); return; }
    } else {
      l[k] = el.value;
    }
    refrescar();
  };
  $("#lineas").addEventListener("input", editarCampo); $("#lineas").addEventListener("change", editarCampo);
  $("#lineas").addEventListener("click", (e) => { const q = e.target.closest("[data-quitar]"); if (q) { d.lineas.splice(Number(q.dataset.quitar), 1); pintarLineas(); } });
  $("#add-srv").addEventListener("click", () => {
    d.lineas.push({ catalogo_id: null, tipo: "SERVICIO", descripcion: "", cantidad: "1", precio: "", alicuota_iva: esFormal ? 0 : 16, tipo_exencion: "EXENTA", costo_usd: null });
    pintarLineas(); raiz.querySelector(`[data-i="${d.lineas.length - 1}"] [data-campo="descripcion"]`).focus();
  });
  $("#add-prod").addEventListener("click", () => {
    d.lineas.push({ catalogo_id: null, tipo: "PRODUCTO", descripcion: "", cantidad: "1", precio: "", costo: "", alicuota_iva: esFormal ? 0 : 16, tipo_exencion: "EXENTA", costo_usd: null });
    pintarLineas(); raiz.querySelector(`[data-i="${d.lineas.length - 1}"] [data-campo="descripcion"]`).focus();
  });
  $("#add-inv").addEventListener("click", () => {
    const p = $("#picker"); p.hidden = !p.hidden; if (p.hidden) return;
    p.innerHTML = `<input id="inv-q" type="search" placeholder="🔎 Buscar en el inventario" autocomplete="off" aria-label="Buscar en el inventario"><div id="inv-res" class="lista"></div>`;
    const cargar = async () => {
      if (!$("#inv-q")) return;
      try {
        const { items } = await api(`catalogo?q=${encodeURIComponent($("#inv-q").value)}`), activos = items.filter((i) => i.activo);
        if (!$("#inv-res")) return;
        $("#inv-res").innerHTML = activos.map((i) => `<article class="fila" data-it="${i.id}"><span class="icono-tipo ${i.tipo === "SERVICIO" ? "morado" : ""}">${i.tipo === "SERVICIO" ? "🛠️" : "📦"}</span>
          <div class="dato"><strong>${esc(i.nombre)}</strong><small class="suave">${i.precio_centavos == null ? "Precio a definir" : usd(i.precio_centavos)}${i.tipo === "PRODUCTO" && i.controla_stock ? ` · Stock ${cantidadTexto(i.stock_milli)}` : ""}</small></div></article>`).join("") || `<p class="suave">Nada por aquí. Crea productos y servicios en Inventario.</p>`;
        $("#inv-res").querySelectorAll("[data-it]").forEach((el) => el.addEventListener("click", () => {
          const it = activos.find((x) => String(x.id) === el.dataset.it);
          d.lineas.push({ catalogo_id: it.id, tipo: it.tipo, descripcion: it.nombre, cantidad: "1", precio: aTexto(it.precio_centavos), alicuota_iva: esFormal ? 0 : it.alicuota_iva, tipo_exencion: it.tipo_exencion || "EXENTA", costo_usd: it.costo_centavos, controla: it.tipo === "PRODUCTO" && !!it.controla_stock, stock_milli: it.stock_milli });
          p.hidden = true; pintarLineas();
        }));
      } catch (e) { if ($("#inv-res")) $("#inv-res").innerHTML = `<p class="error">${esc(e.message)}</p>`; }
    };
    let espera; $("#inv-q").addEventListener("input", () => { clearTimeout(espera); espera = setTimeout(cargar, 250); }); cargar();
  });

  // ---- totales en vivo (mismo cálculo que el servidor, incluyendo IGTF total o parcial)
  const calculoActual = () => {
    const validas = []; let malas = 0;
    d.lineas.forEach((l, i) => {
      const cant = aCantidadMilli(l.cantidad), precio = aCentavos(l.precio);
      if (cant === null || Number.isNaN(cant) || precio === null || Number.isNaN(precio)) { malas++; return; }
      validas.push({ cantidad_milli: cant, precio_usd: precio, alicuota_cent: Math.round(l.alicuota_iva * 100), tipo_exencion: l.alicuota_iva === 0 ? (l.tipo_exencion || "EXENTA") : "EXENTA", costo_usd: l.catalogo_id ? l.costo_usd : costoAlVuelo(l.costo), _i: i });
    });
    const opcIgtf = { aplica_igtf: d.tipo === "FACTURA" && d.aplica_igtf };
    if (opcIgtf.aplica_igtf && String(d.igtf_base_usd || "").trim() !== "") {
      const baseDiv = aCentavos(d.igtf_base_usd);
      if (baseDiv === null || Number.isNaN(baseDiv) || baseDiv <= 0) {
        return { error: "El monto pagado en divisas (USD) debe ser un número mayor que 0 (o déjalo vacío para 100%).", validas, malas };
      }
      opcIgtf.igtf_base_usd = baseDiv;
    }
    try { return { r: calcular(validas, tasa.e8, opcIgtf), validas, malas }; }
    catch (e) { return { error: e.message, validas, malas }; }
  };
  function refrescar() {
    const c = calculoActual(), t = $("#sec-totales");
    if (c.error) { t.innerHTML = `<p class="error">${esc(c.error)}</p>`; return; }
    c.validas.forEach((v, k) => { const el = raiz.querySelector(`[data-sub="${v._i}"]`); if (el) el.textContent = `Subtotal ${usd(c.r.renglones[k].monto_usd)}${c.r.renglones[k].monto_bs != null ? ` · Bs. ${bs(c.r.renglones[k].monto_bs / 100)}` : ""}${stockPoco(d.lineas[v._i], v.cantidad_milli)}`; });
    d.lineas.forEach((l, i) => { if (!c.validas.some((v) => v._i === i)) { const el = raiz.querySelector(`[data-sub="${i}"]`); if (el) el.textContent = "⚠️ Revisa la cantidad y el precio (ejemplo: 1 y 12,50)"; } });
    const r = c.r, hayCosto = c.validas.some((v) => v.costo_usd != null);
    const totalConIvaUsd = r.subtotal_usd + r.iva_usd;
    const esIgtfParcial = d.tipo === "FACTURA" && d.aplica_igtf && r.igtf_base_usd > 0 && r.igtf_base_usd < totalConIvaUsd;
    t.innerHTML = `<span class="etiqueta">💰 TOTALES</span>
      ${r.impuestos.map((i) => i.alicuota_cent === 0 ? filasSinIvaHtml(i, false)
        : `<div class="tot"><span>Base ${i.alicuota_cent / 100}% · IVA</span><b>${usd(i.base_usd)} · ${usd(i.iva_usd)}</b></div>`).join("")}
      ${d.tipo === "FACTURA" && d.aplica_igtf ? `<div class="tot"><span>Subtotal + IVA</span><b>${usd(totalConIvaUsd)}${r.subtotal_bs != null ? ` · Bs. ${bs((r.subtotal_bs + r.iva_bs) / 100)}` : ""}</b></div>
        ${esIgtfParcial ? `<div class="tot"><span>Base IGTF (divisas)</span><b>${usd(r.igtf_base_usd)}${r.igtf_base_bs != null ? ` · Bs. ${bs(r.igtf_base_bs / 100)}` : ""}</b></div>` : ""}
        <div class="tot"><span>IGTF (3%)</span><b>${usd(r.igtf_usd)}${r.igtf_bs != null ? ` · Bs. ${bs(r.igtf_bs / 100)}` : ""}</b></div>` : ""}
      <div class="tot grande"><span>${d.tipo === "FACTURA" && d.aplica_igtf ? "TOTAL + IGTF (USD)" : "TOTAL USD"}</span><b>${usd(r.total_usd)}</b></div>
      ${r.total_bs != null ? `<div class="tot"><span>Total en Bs.</span><b>Bs. ${bs(r.total_bs / 100)}</b></div>` : ""}
      <small class="suave">${tasa.e8 ? `Tasa BCV: Bs. ${bs(tasa.valor)}${tasa.vieja ? " · ⚠️ " : " · "}${tasa.cuando}` : "⚠️ Define la tasa BCV en Ajustes para ver y emitir en Bs."}</small>
      ${hayCosto ? `<small class="ganancia-txt">🔒 Ganancia: ${usd(r.subtotal_usd - r.costo_total_usd)} (solo la ves tú)</small>` : ""}`;
  }

  const sincronizarIgtfUI = (activo) => {
    d.aplica_igtf = !!activo;
    const chk = $("#aplica_igtf"), sel = $("#medio_cobro_igtf"), ins = $("#igtf-insignia"), sub = $("#igtf-subtxt"), cajaBase = $("#caja-igtf-base");
    if (chk) { chk.checked = d.aplica_igtf; chk.setAttribute("aria-checked", d.aplica_igtf ? "true" : "false"); }
    if (sel) sel.value = d.aplica_igtf ? "USD" : "BS";
    if (ins) { ins.textContent = d.aplica_igtf ? "IGTF 3% Activo (Divisas)" : "Sin IGTF (Bolívares)"; ins.className = `insignia ${d.aplica_igtf ? "verde" : "gris"}`; }
    if (sub) sub.textContent = d.aplica_igtf ? "Aplica 3% sobre el monto pagado en divisas (total o parcial en pagos mixtos)." : "Sin IGTF: pago en Bolívares (solo Subtotal + IVA).";
    if (cajaBase) cajaBase.hidden = !d.aplica_igtf;
    refrescar();
  };
  $("#aplica_igtf")?.addEventListener("change", (e) => sincronizarIgtfUI(e.target.checked));
  $("#medio_cobro_igtf")?.addEventListener("change", (e) => sincronizarIgtfUI(e.target.value === "USD"));
  $("#igtf_base_usd")?.addEventListener("input", (e) => { d.igtf_base_usd = e.target.value; refrescar(); });

  // ---- guardar y emitir
  const cuerpo = () => ({
    tipo: d.tipo, cliente_id: d.cliente?.id ?? null, nota: $("#nota").value, condicion: d.condicion, dias_credito: d.dias_credito,
    ...(d.tipo === "FACTURA" ? { guia_despacho_id: d.guia_despacho_id ? Number(d.guia_despacho_id) : null } : {}),
    aplica_igtf: d.tipo === "FACTURA" && esEspecial && d.aplica_igtf ? 1 : 0,
    igtf_base_usd: d.tipo === "FACTURA" && esEspecial && d.aplica_igtf ? String(d.igtf_base_usd || "").trim() : "",
    lineas: d.lineas.map((l) => ({ catalogo_id: l.catalogo_id, descripcion: l.descripcion, cantidad: l.cantidad, precio_usd: l.precio, alicuota_iva: esFormal ? 0 : l.alicuota_iva, tipo_exencion: (esFormal || l.alicuota_iva === 0) ? (l.tipo_exencion || "EXENTA") : "EXENTA", ...(l.catalogo_id ? {} : { tipo: l.tipo, costo_usd: l.costo ?? "" }) })),
  });
  const guardar = async () => { if (d.id) await api(`documentos/${d.id}`, "PUT", cuerpo()); else d.id = (await api("documentos", "POST", cuerpo())).id; };
  const ejecutar = async (fn) => {
    const err = $("#error"), botones = [$("#emitir"), $("#guardar")]; err.hidden = true; botones.forEach((b) => (b.disabled = true));
    try { await fn(); } catch (e) { err.textContent = e.message; err.hidden = false; } finally { botones.forEach((b) => (b.disabled = false)); }
  };
  $("#guardar").addEventListener("click", () => ejecutar(async () => { await guardar(); aviso("Borrador guardado ✅"); location.hash = `#/factura/${d.id}`; }));
  $("#emitir").addEventListener("click", () => ejecutar(async () => {
    if (!d.cliente) throw new Error("Elige el cliente primero.");
    const c = calculoActual();
    if (c.error) throw new Error(c.error);
    if (c.malas) throw new Error("Revisa los renglones: hay cantidades o precios con formato inválido.");
    if (!c.r.total_bs) throw new Error("Define la tasa BCV de hoy en Ajustes antes de emitir.");
    await guardar();
    const aviso1 = `¿Emitir ${nombre.toLowerCase()} a ${d.cliente.nombre_apellido} por ${usd(c.r.total_usd)} (Bs. ${bs(c.r.total_bs / 100)})${d.aplica_igtf ? " [incluye IGTF 3%]" : ""}?\n\nCondición de pago: ${d.tipo === "FACTURA" && d.condicion === "CREDITO" ? `a crédito, ${d.dias_credito} días` : "contado"}.\n\nDespués NO se puede editar ni borrar: solo anular o ajustar con Nota de Crédito.`
      + `\n\nTasa BCV usada: Bs. ${bs(tasa.valor)} (${tasa.cuando})${tasa.vieja ? " ⚠️ revísala antes de emitir" : ""}.${estado.modo === "PRACTICA" ? "\n\n🧪 Modo práctica: es un documento de prueba." : ""}`;
    if (!(await confirmar(aviso1, { titulo: `Confirmar emisión de ${nombre.toLowerCase()}`, ok: `Emitir ${nombre.toLowerCase()}`, cancelar: "Seguir editando" }))) { aviso("Quedó guardado como borrador."); return; }
    try {
      const resEmit = await api(`documentos/${d.id}/emitir`, "POST");
      aviso(resEmit?.imprenta_aviso ? `${nombre} emitida ⚠️ Revisa el aviso de la Imprenta Digital en el detalle.` : `${nombre} emitida ✅`);
      location.hash = `#/factura/${d.id}`;
    } catch (eEmit) {
      if (eEmit?.codigo === "IMPRENTA_EN_PRUEBAS" || eEmit?.codigo === "IMPRENTA_NO_CONFIGURADA") {
        const resForzado = await reintentarSiImprentaPruebas(eEmit, (extra) => api(`documentos/${d.id}/emitir`, "POST", extra));
        aviso(resForzado?.imprenta_aviso ? `${nombre} emitida ⚠️ Revisa el aviso de la Imprenta Digital en el detalle.` : `${nombre} emitida ✅`);
        location.hash = `#/factura/${d.id}`;
        return;
      }
      // Si hubo corte de red o respuesta interrumpida tras guardar en el servidor, verificamos si el documento sí quedó EMITIDO
      const verif = d.id ? await api(`documentos/${d.id}`).catch(() => null) : null;
      if (verif?.documento?.estado === "EMITIDO") {
        aviso(`${nombre} emitida ⚠️ Revisa el estado de la Imprenta Digital en el detalle.`);
        location.hash = `#/factura/${d.id}`;
        return;
      }
      throw eEmit;
    }
  }));
  if (d.tipo === "FACTURA") {
    const mostrar = () => { $("#dias-box").hidden = d.condicion !== "CREDITO"; };
    raiz.querySelectorAll('input[name="condicion"]').forEach((x) => x.addEventListener("change", () => { d.condicion = x.value; mostrar(); }));
    $("#dias_credito").addEventListener("input", (e) => { d.dias_credito = e.target.value; });
    mostrar();
    const selGuia = $("#guia_despacho_id");
    if (selGuia) {
      selGuia.addEventListener("change", (e) => { d.guia_despacho_id = e.target.value; });
      api("guias?solo_disponibles=1").then((r) => {
        const gs = r.guias || [];
        const opts = [`<option value="">— Sin guía de despacho —</option>`];
        let vistaPrevia = false;
        for (const g of gs) {
          if (String(g.id) === String(d.guia_despacho_id)) vistaPrevia = true;
          const cod = `${g.tipo_entrega === "ORDEN_ENTREGA" ? "OE" : "GD"}-${String(g.numero || 0).padStart(8, "0")}`;
          opts.push(`<option value="${g.id}">${esc(cod)} — ${esc(g.cliente_nombre)} (${esc(g.fecha_emision)})</option>`);
        }
        if (d.guia_despacho_id && !vistaPrevia) {
          opts.push(`<option value="${esc(d.guia_despacho_id)}">Guía #${esc(d.guia_despacho_id)} (vinculada)</option>`);
        }
        selGuia.innerHTML = opts.join("");
        if (d.guia_despacho_id) selGuia.value = String(d.guia_despacho_id);
      }).catch(() => {});
    }
  }
  pintarCliente(); pintarLineas();
}

// ------------------------------------------------------------------ vista de un documento
const seccionPagos = (D, pagos, notasCredito, notasDebito, pagado, acreditadoNc, saldo) => `<section class="tarjeta"><span class="etiqueta">💵 ${D.tipo === "FACTURA" ? "PAGOS Y NOTAS DE AJUSTE" : "ABONOS"}</span>
  ${D.tipo === "FACTURA" ? `<div class="tot"><span>Condición</span><b>${D.condicion === "CREDITO" ? `Crédito ${D.dias_credito} días · vence ${fechaDoc(D.vence_el)}` : "Contado"}</b></div>` : ""}
  <div class="tot"><span>${D.tipo === "FACTURA" ? "Pagado" : "Abonado"}</span><b>${usd(pagado - acreditadoNc)}</b></div>
  ${acreditadoNc > 0 ? `<div class="tot"><span>Acreditado por Notas de Crédito</span><b>${usd(acreditadoNc)}</b></div>` : ""}
  <div class="tot grande"><span>${saldo > 0 ? "SALDO" : "SALDADA"}</span><b>${usd(Math.max(saldo, 0))}</b></div>
  ${notasCredito.map((nc) => `<div class="reng-ver ${nc.estado === "ANULADO" ? "apagado" : "enlace"}" data-doc="${nc.id}"><div><b>↩️ Nota de crédito NC-${String(nc.numero).padStart(8, "0")}</b>${nc.estado === "ANULADO" ? " · anulada" : ""}<br>
    <small class="suave">${fechaDoc(nc.fecha_emision)} · ${esc(nc.motivo_nc || "Devolución")}</small></div><b>-${usd(nc.total_usd)}</b></div>`).join("")}
  ${notasDebito.map((nd) => `<div class="reng-ver ${nd.estado === "ANULADO" ? "apagado" : "enlace"}" data-doc="${nd.id}"><div><b>📈 Nota de débito ND-${String(nd.numero).padStart(8, "0")}</b>${nd.estado === "ANULADO" ? " · anulada" : ""}<br>
    <small class="suave">${fechaDoc(nd.fecha_emision)} · ${esc(nd.motivo_nc || "Recargo / Ajuste")}</small></div><b>+${usd(nd.total_usd)}</b></div>`).join("")}
  ${pagos.map((p) => `<div class="reng-ver ${p.estado === "ANULADO" ? "apagado" : ""}" data-recibo="${p.id}"><div><b>Recibo ${numeroRecibo(p.numero)}</b>${p.estado === "ANULADO" ? " · anulado" : ""}<br>
    <small class="suave">${esc(metodoNombre(p.metodo))} · ${p.moneda === "BS" ? "Bs. " + bs(p.monto_recibido / 100) : usd(p.monto_recibido)} · ${fechaDoc(p.fecha_pago)}</small></div><b>${usd(p.monto_usd)}</b></div>`).join("")}</section>`;

async function ver(estado, id, advertenciasPrevias = []) {
  const datos = await api(`documentos/${encodeURIComponent(id)}`);
  const { documento: D, lineas, impuestos, pagos = [], notas_credito = [], notas_debito = [], factura_afectada: FA = null, imprenta_envio: impEnv = null, guia_despacho: guiaDoc = null, pagado_usd = 0, acreditado_nc_usd = 0, saldo_usd = null, igtf_base_disponible_usd = null, control_fiscal_formatos: formatosControl = ["^\\d{2}-\\d{8}$"], control_fiscal_historial: historialControl = [], control_fiscal_edit: editControl = null } = datos;
  const pdfOficialCg = impEnv?.pdf_url && /^https:\/\/[a-z0-9]/i.test(String(impEnv.pdf_url).trim()) ? String(impEnv.pdf_url).trim() : "";
  const [estTxt, estColor] = ESTADOS[D.estado], emitido = D.estado !== "BORRADOR", esNc = !!D.es_nota_credito, esNd = !!D.es_nota_debito, reglas = JSON.parse(D.parametros_json || "{}");
  const tipoContrib = estado?.negocio?.tipo_contribuyente || "ORDINARIO";
  const esFormal = tipoContrib === "FORMAL";
  const esEspecial = tipoContrib === "ESPECIAL";
  const emisorDoc = JSON.parse(D.emisor_json || "{}");
  const docEsFormal = (emisorDoc.tipo_contribuyente || tipoContrib) === "FORMAL";
  const permitirIgtfNc = !!D.aplica_igtf && (D.igtf_usd ?? 0) > 0;
  const cliente = D.cliente_nombre ? { nombre: D.cliente_nombre, rif: D.cliente_rif, email: D.cliente_email || "" } : D.cliente_id ? await api(`clientes/${D.cliente_id}`).then((r) => ({ nombre: r.cliente.nombre_apellido, rif: r.cliente.rif_cedula, email: r.cliente.email || "" })) : null;
  const nom = nombreDe(D);
  const titulo = esNc ? "Nota de crédito" : esNd ? "Nota de débito" : nom;
  const medioEfectivo = D.medio || estado.negocio?.medio_facturacion || "APP_SENIAT";
  const esAppSeniat = D.tipo === "FACTURA" && emitido && medioEfectivo === "APP_SENIAT";
  const esImprenta = D.tipo === "FACTURA" && emitido && medioEfectivo === "IMPRENTA_DIGITAL";
  const nroControlMostrar = D.control_fiscal || `00-${String(D.control_interno ?? D.numero ?? 1).padStart(8, "0")}`;
  const imprentaPendiente = esImprenta && D.modo === "REAL" && !D.control_fiscal;
  const nroControlEtiqueta = imprentaPendiente ? `⏳ Pendiente de Imprenta (Int. ${nroControlMostrar})` : nroControlMostrar;
  const pideFiscal = D.tipo === "FACTURA" && D.estado === "EMITIDO" && !D.control_fiscal;
  const tieneDisponibleDevolver = D.tipo === "FACTURA" && !esNc && !esNd && D.estado === "EMITIDO" && lineas.some((l) => l.cantidad_milli - (l.devuelto_milli ?? 0) > 0);
  const puedeEmitirNd = D.tipo === "FACTURA" && !esNc && !esNd && D.estado === "EMITIDO" && puede("anular");

  const tienePagosVigentes = pagos.some((p) => p.estado === "VIGENTE");
  const tieneNcVigentes = notas_credito.some((n) => n.estado === "EMITIDO");
  const tieneNdVigentes = notas_debito.some((n) => n.estado === "EMITIDO");
  const mesCerrado = D.tipo === "FACTURA" && D.fecha_emision && String(D.fecha_emision).slice(0, 7) !== dia(new Date()).slice(0, 7);
  const anulServer = datos.anulacion;
  const bloqueoAnularFactura = anulServer && anulServer.permitida === false
    ? anulServer.motivo
    : D.tipo === "FACTURA"
      ? (tienePagosVigentes ? (esNd ? "Esta Nota de Débito tiene pagos registrados y no puede anularse directamente." : "Según la normativa SENIAT (LIVA Art. 58 · Providencia SNAT/2011/0071 Arts. 22 y 23), esta factura tiene pagos registrados y no puede anularse directamente: debes emitir una Nota de Crédito («↩️ Devolver»).")
        : !esNc && !esNd && tieneNcVigentes ? "Esta factura ya tiene Notas de Crédito aplicadas; no puede anularse directamente."
        : !esNc && !esNd && tieneNdVigentes ? "Esta factura ya tiene Notas de Débito asociadas; no puede anularse directamente."
        : mesCerrado ? (esNc || esNd
          ? `Esta Nota de ${esNd ? "Débito" : "Crédito"} pertenece a ${esEspecial ? "una quincena fiscal anterior" : "un mes fiscal anterior"}. Según la normativa SENIAT no puede anularse directamente porque altera el Libro de Ventas cerrado.`
          : `Esta factura pertenece a ${esEspecial ? "una quincena fiscal anterior" : "un mes fiscal anterior"}. Para no alterar el Libro de Ventas cerrado, debes emitir una Nota de Crédito.`)
        : (esNc || esNd) && esImprenta && D.control_fiscal ? "Esta Nota Fiscal ya cuenta con N.º de Control asignado por Imprenta Digital Autorizada: no puede anularse directamente."
        : null)
      : (tienePagosVigentes ? "Este presupuesto tiene abonos registrados: anula primero los abonos si deseas anularlo." : null);
  const puedeAnularDirecto = D.estado === "EMITIDO" && puede("anular") && !bloqueoAnularFactura;

  const esImprentaSellada = esImprenta && D.modo === "REAL" && Boolean(D.control_fiscal);
  const provEtiqueta = impEnv?.proveedor || (impEnv?.proveedor_tipo === "THE_FACTORY_HKA" ? "The Factory HKA Venezuela" : "Imprenta Digital");
  const urlPdfOficialImprenta = esImprentaSellada && (pdfOficialCg || impEnv?.proveedor_tipo === "THE_FACTORY_HKA" || D.control_fiscal)
    ? `/api/documentos/${encodeURIComponent(D.id)}/imprenta-pdf`
    : "";
  const tienePdfOficialImprenta = esImprentaSellada && Boolean(urlPdfOficialImprenta);
  const nombrePdfOficial = `${esNc ? "Nota-Credito" : esNd ? "Nota-Debito" : "Factura"}-${String(D.numero ?? 1).padStart(8, "0")}${D.estado === "ANULADO" ? "-ANULADA" : ""}-Oficial.pdf`;
  const botones = D.estado === "BORRADOR"
    ? [["editar", "✏️ Editar", ""], ["emitir", `EMITIR ${nom.toUpperCase()}`, "verde"], ["borrar", "Eliminar borrador", "contorno"]]
    : [
      ...(!imprentaPendiente
        ? (esImprentaSellada
            ? [["pdf", "🏛️ Descargar PDF Fiscal Oficial", "verde"], ["compartir", "📤 Compartir PDF Fiscal Oficial", ""], ["correo", "✉️ Enviar PDF Oficial por correo", "contorno-azul"]]
            : [["pdf", "📄 Descargar PDF", ""], ["compartir", "📤 Compartir PDF", "verde"], ["correo", "✉️ Enviar por correo al cliente", "contorno-azul"]])
        : []),
      ...(esAppSeniat ? [["clonar_seniat", "📋 Copiar resumen fiscal SENIAT", "contorno-azul"]] : []),
      ...(D.tipo === "FACTURA" && D.estado === "EMITIDO" && !esNc && saldo_usd > 0 ? [["pagar", "💵 Registrar pago", "verde"]] : []),
      ...(!imprentaPendiente ? [["whatsapp", "💬 Enviar por WhatsApp", ""]] : []),
      ...(D.tipo === "PRESUPUESTO" && D.estado === "EMITIDO" ? [["convertir", "🧾 Convertir en factura", "verde"]] : []),
      ...(!esNc && !esNd ? [["copiar", "📑 Copiar como borrador nuevo", "contorno-azul"]] : []),
      ...(tieneDisponibleDevolver && puede("anular") ? [["devolver", "↩️ Devolver (Nota de crédito SENIAT)", "morado"]] : []),
      ...(puedeEmitirNd ? [["nota_debito", "📈 Emitir Nota de débito (Recargo / Ajuste)", "contorno-azul"]] : []),
      ...(puedeAnularDirecto ? [["anular", "⛔ Anular", "contorno"]] : [])];

  const etqProv = etiquetaProvidencia(D.fecha_emision, estado?.providencia_vigente);
  raiz.innerHTML = `
    <header class="encabezado"><button class="icono" id="atras" data-ayuda="Volver a la lista" aria-label="Volver">←</button>
      <h1>${esc(titulo)} ${emitido ? esc(numeroDoc(D)) : "(borrador)"}</h1><span class="insignia ${estColor}">${estTxt}</span></header>
    ${D.modo === "PRACTICA" ? bannerPractica({ modo: "PRACTICA" }) : ""}
    ${bannerImprentaPruebas(estado)}
    ${D.modo === "REAL" && (reglas.imprenta_en_pruebas || String(D.fiscal_serial || "").includes(":PRUEBAS")) ? `<section class="aviso-anulado" id="aviso-doc-imprenta-pruebas">⚠️ <b>DOCUMENTO DE PRUEBA SIN VALIDEZ FISCAL:</b> Este documento fue emitido mientras la Imprenta Digital estaba en ambiente Pruebas.</section>` : ""}
    ${imprentaPendiente ? `<section class="aviso-control" id="aviso-imprenta-pendiente">⏳ <b>PENDIENTE DE IMPRENTA DIGITAL (${esc(etqProv)}):</b> Este documento aún no tiene N.º de Control oficial asignado por tu Imprenta Digital. Por normativa legal, la descarga y envío al cliente están bloqueados hasta obtener el sello digital (usa <b>Reintentar</b> abajo o <b>Conciliar</b> en Ajustes).</section>` : ""}
    ${docEsFormal && D.tipo === "FACTURA" ? `<section class="aviso-control">🩺 <b>CONTRIBUYENTES FORMALES DEL IVA · SIN DERECHO A CRÉDITO FISCAL</b> (Providencia SENIAT ${esc(etqProv)} · SNAT/2011/0071).</section>` : ""}
    ${D.estado === "ANULADO" ? `<section class="aviso-anulado">⛔ ANULADO el ${fechaDoc(D.anulado_en)} · Motivo: ${esc(D.motivo_anulacion)}</section>` : ""}
    ${esNc || esNd ? `<section class="tarjeta"><span class="etiqueta">${esNd ? "📈 FACTURA AFECTADA POR NOTA DE DÉBITO (SENIAT)" : "↩️ FACTURA AFECTADA (NORMATIVA SENIAT)"}</span>
      <div class="tot"><span>Factura original</span><b>${FA ? `<a href="#/factura/${FA.id}">Factura ${String(FA.numero).padStart(8, "0")}</a>` : esc(String(reglas.factura_afectada_numero ?? "").padStart(8, "0"))}</b></div>
      <div class="tot"><span>Fecha factura original</span><b>${fechaDoc(FA?.fecha_emision ?? reglas.factura_afectada_fecha)}</b></div>
      ${esNc && reglas.usar_tasa_factura ? `<div class="tot"><span>Criterio tasa BCV</span><b>Tasa histórica de la factura original (Bs. ${bs((D.tasa_e8 ?? 0) / 1e8)})</b></div>` : ""}
      <div class="tot"><span>Motivo de ${esNd ? "la nota de débito" : "la devolución"}</span><b>${esc(D.motivo_nc || "")}</b></div></section>` : ""}
    <section class="tarjeta">
      <div class="tot"><span>Cliente</span><b>${cliente ? esc(cliente.nombre) : "(sin elegir)"}</b></div>
      ${cliente ? `<div class="tot"><span>RIF / C.I.</span><b>${esc(cliente.rif)}</b></div>` : ""}
      ${cliente?.email ? `<div class="tot"><span>Correo</span><b>${esc(cliente.email)}</b></div>` : ""}
      ${emitido ? `<div class="tot"><span>Fecha de emisión</span><b>${fechaDoc(D.fecha_emision)}</b></div>` : ""}
      ${emitido && (impEnv?.hora_asignacion || D.emitido_en) ? `<div class="tot"><span>Hora de emisión (VE)</span><b>${esc(impEnv?.hora_asignacion || new Date(String(D.emitido_en).includes("T") ? D.emitido_en : String(D.emitido_en).replace(" ", "T") + "Z").toLocaleTimeString("es-VE", { timeZone: "America/Caracas", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true }))}</b></div>` : ""}
      ${D.tipo === "FACTURA" && emitido ? `<div class="tot"><span>N.º de Control</span><b>${esc(nroControlEtiqueta)}</b></div>
        <div class="tot"><span>Modalidad digital</span><b>${esImprenta ? `🌐 Imprenta Digital (${esc(etqProv)})` : `📱 Sistema Digital SENIAT (${esc(etqProv)})`}</b></div>` : ""}
      ${impEnv ? `<div class="tot"><span>Estado Imprenta (${esc(provEtiqueta)})</span><b><span class="insignia ${impEnv.estado === "ENVIADO_OK" ? "verde" : impEnv.estado === "ANULADO_OK" ? "gris" : "rojo"}">${impEnv.estado === "ENVIADO_OK" ? "✅ Retornado OK" : impEnv.estado === "ANULADO_OK" ? "⛔ Anulado en Imprenta" : "⏳ Pendiente"}</span></b></div>` : ""}
      ${impEnv?.ultimo_error && !D.control_fiscal ? `<p class="error" style="margin:6px 0 0">Último error imprenta: ${esc(impEnv.ultimo_error)}</p>` : ""}
      ${emitido ? `<div class="tot"><span>Tasa BCV (Art. 128 Ley BCV)</span><b>Bs. ${bs(D.tasa_e8 / 1e8)}</b></div>` : ""}
      ${guiaDoc?.guia_despacho_id ? `<div class="tot"><span>Guía de Despacho</span><b><a href="#/guias/${guiaDoc.guia_despacho_id}">GD-${esc(String(guiaDoc.guia_despacho_numero || 0).padStart(8, "0"))}${guiaDoc.guia_despacho_control ? ` · Ctl ${esc(guiaDoc.guia_despacho_control)}` : ""}</a></b></div>` : ""}
    </section>
    ${D.tipo === "FACTURA" && !esNc && !esNd && D.estado === "EMITIDO" && !guiaDoc?.guia_despacho_id && (puede("caja") || puede("inventario")) ? `<div style="margin-bottom:10px"><a class="boton chico contorno-azul" href="#/guias/nuevo/${D.id}">🚚 Emitir Guía de Despacho</a></div>` : ""}
    ${esImprentaSellada ? `<section class="tarjeta" id="sello-legal-imprenta">
      <span class="etiqueta">🏛️ DOCUMENTO FISCAL LEGAL · IMPRENTA DIGITAL (${esc(etqProv)})</span>
      <div class="tot"><span>Imprenta Digital Autorizada</span><b>${esc(impEnv?.imprenta_razon_social || provEtiqueta)}</b></div>
      <div class="tot"><span>N.º de Control Fiscal</span><b><code>${esc(D.control_fiscal)}</code></b></div>
      ${impEnv?.fecha_asignacion ? `<div class="tot"><span>Fecha y hora de asignación</span><b>${esc(impEnv.fecha_asignacion)}${impEnv.hora_asignacion ? ` · ${esc(impEnv.hora_asignacion)}` : ""}</b></div>` : ""}
      ${urlPdfOficialImprenta ? `<div style="margin-top:10px"><a class="boton verde" id="btn-pdf-oficial-imprenta" href="${esc(urlPdfOficialImprenta)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;height:auto;padding:12px 20px;line-height:1.3;border-radius:18px;text-align:center">🏛️ Ver PDF Fiscal Oficial (${esc(provEtiqueta)})</a></div>` : ""}
      <small class="suave" style="display:block;margin-top:6px">${esc(impEnv?.imprenta_autorizacion || `Imprenta Digital Autorizada por el SENIAT · Providencia ${etqProv}`)}. Descargar, compartir y enviar por correo entregan exclusivamente este PDF oficial con código QR y pie de imprenta.</small>
    </section>` : ""}
    <section class="tarjeta"><span class="etiqueta">🧾 RENGLONES</span>${lineas.map((l) => `<div class="reng-ver"><div><b>${esc(l.descripcion)}</b><br><small class="suave">${cantidadTexto(l.cantidad_milli)} × ${usd(l.precio_usd)} · ${l.alicuota_cent ? "IVA " + l.alicuota_cent / 100 + "%" : etiquetaExencion(l.tipo_exencion)}${l.devuelto_milli > 0 ? ` · ↩️ Devuelto: ${cantidadTexto(l.devuelto_milli)}` : ""}</small></div><b>${usd(l.monto_usd)}</b></div>`).join("")}</section>
    <section class="tarjeta"><span class="etiqueta">💰 TOTALES</span>
      ${emitido ? impuestos.map((i) => i.alicuota_cent === 0 ? filasSinIvaHtml(i, true)
        : `<div class="tot"><span>Base ${i.alicuota_cent / 100}%</span><b>${usd(i.base_usd)} · Bs. ${bs(i.base_bs / 100)}</b></div><div class="tot"><span>IVA ${i.alicuota_cent / 100}%</span><b>${usd(i.iva_usd)} · Bs. ${bs(i.iva_bs / 100)}</b></div>`).join("") : ""}
      ${D.aplica_igtf && D.igtf_usd > 0 ? `<div class="tot"><span>Subtotal + IVA</span><b>${usd((D.subtotal_usd ?? 0) + (D.iva_usd ?? 0))}${emitido ? ` · Bs. ${bs(((D.subtotal_bs ?? 0) + (D.iva_bs ?? 0)) / 100)}` : ""}</b></div>
        ${(D.igtf_base_usd ?? 0) > 0 && D.igtf_base_usd < (D.subtotal_usd ?? 0) + (D.iva_usd ?? 0) ? `<div class="tot"><span>Base IGTF (divisas)</span><b>${usd(D.igtf_base_usd)}${emitido && D.igtf_base_bs != null ? ` · Bs. ${bs(D.igtf_base_bs / 100)}` : ""}</b></div>` : ""}
        <div class="tot"><span>IGTF (${(D.igtf_alicuota_cent || 300) / 100}%)</span><b>${usd(D.igtf_usd)}${emitido && D.igtf_bs != null ? ` · Bs. ${bs(D.igtf_bs / 100)}` : ""}</b></div>` : ""}
      <div class="tot grande"><span>${D.aplica_igtf && D.igtf_usd > 0 ? "TOTAL + IGTF" : "TOTAL"}</span><b>${usd(D.total_usd)}</b></div>
      ${emitido ? `<div class="tot"><span>Total en Bs.</span><b>Bs. ${bs(D.total_bs / 100)}</b></div>` : `<small class="suave">Los montos en Bs. se fijan al emitir a la tasa BCV vigente.</small>`}
      ${D.costo_total_usd ? `<small class="ganancia-txt">🔒 Ganancia: ${usd(D.subtotal_usd - D.costo_total_usd)} (solo la ves tú)</small>` : ""}</section>
    <section class="aviso-control" id="fiscal-advertencias" ${Array.isArray(advertenciasPrevias) && advertenciasPrevias.length ? "" : "hidden"}>
      ${(Array.isArray(advertenciasPrevias) ? advertenciasPrevias : []).map((a) => `<div>⚠️ ${esc(a)}</div>`).join("")}
    </section>
    ${pideFiscal ? `<section class="tarjeta"><span class="etiqueta">🔢 ${esAppSeniat ? `CONTROL INTERNO Y N.º FISCAL SENIAT (${esc(etqProv)})` : "N.º DE CONTROL FISCAL (IMPRENTA DIGITAL)"}</span>
      ${imprentaPendiente
        ? `<p class="suave">Correlativo interno: <b>${esc(nroControlMostrar)}</b>. Por normativa <b>${esc(etqProv)}</b>, en modalidad Imprenta Digital el N.º de Control <b>no se escribe ni edita manualmente</b>: se obtiene exclusivamente desde la API de tu Imprenta Digital.</p>
           <div class="dos-botones">
             <button type="button" class="boton chico verde" id="reintentar-imprenta">🔄 Reintentar / Recuperar N.º de Control</button>
             <a class="boton chico contorno-azul" href="#/ajustes" style="text-align:center;text-decoration:none">⚙️ Ir a Conciliar en Ajustes</a>
           </div>`
        : `<p class="suave">${esAppSeniat
            ? `Control interno asignado: <b>${esc(nroControlMostrar)}</b>. Emite la factura en el portal del SENIAT y registra aquí el N.º de Control oficial escribiéndolo <b>dos veces</b> (formatos válidos: ${formatosControl.map((f) => `<code>${esc(f)}</code>`).join(" · ")}):`
            : `Correlativo interno: <b>${esc(nroControlMostrar)}</b>. Registra un N.º de Control de prueba:`}</p>
           <div class="codigo" id="fiscal-preview" aria-live="polite">—</div>
           <form id="fiscal-form">
             ${campo("numero", "N.º de Control definitivo (ej.: 00-00000001)", "", "text", 'required maxlength="30" autocomplete="off" placeholder="00-00000001"')}
             ${campo("numero_confirm", "Confirma el N.º de Control (escríbelo de nuevo)", "", "text", 'required maxlength="30" autocomplete="off" placeholder="Repite el N.º de Control"')}
             ${ERROR}<button class="boton chico" type="submit">GUARDAR N.º DE CONTROL</button></form>`}
    </section>` : ""}
    ${D.tipo === "FACTURA" && D.estado === "EMITIDO" && D.control_fiscal && (editControl?.permitida || historialControl.length > 0 || ((puede("admin") || puede("super")) && D.medio === "APP_SENIAT" && editControl?.motivo)) ? `<section class="tarjeta" id="card-control-fiscal-historial">
      <span class="etiqueta">🛠️ CONTROL FISCAL Y AUDITORÍA (VENTANA 24H)</span>
      ${editControl?.permitida ? `<p class="pista">Puedes corregir este N.º de Control dentro de las primeras 24 horas mientras el documento no haya sido entregado ni pagado (${Math.max(1, Math.floor(Number(editControl.horas_restantes) || 0))}h restantes). Formatos: ${formatosControl.map((f) => `<code>${esc(f)}</code>`).join(" · ")}</p>
        <div class="codigo" id="fiscal-corr-preview" aria-live="polite">${esc(D.control_fiscal)}</div>
        <form id="fiscal-corregir-form">
          ${campo("numero_corr", "Nuevo N.º de Control", "", "text", 'required maxlength="30" autocomplete="off" placeholder="00-00000001"')}
          ${campo("numero_corr_confirm", "Confirma el nuevo N.º de Control", "", "text", 'required maxlength="30" autocomplete="off" placeholder="Repite el nuevo N.º de Control"')}
          ${campo("motivo_corr", "Motivo de la corrección (mínimo 5 letras)", "", "text", 'required minlength="5" maxlength="300" autocomplete="off" placeholder="Ej: Error de transcripción en el N.º del SENIAT"')}
          ${ERROR}<button class="boton chico ambar" type="submit">CORREGIR N.º DE CONTROL</button>
        </form>` : ((puede("admin") || puede("super")) && D.medio === "APP_SENIAT" && editControl?.motivo ? `<p class="pista" id="fiscal-correccion-bloqueada">🔒 ${esc(editControl.motivo)}</p>` : "")}
      ${historialControl.length ? `<div id="control-fiscal-historial" style="margin-top:10px">
        <strong style="font-size:13px">Historial de correcciones:</strong>
        ${historialControl.map((h) => `<div class="reng" style="padding:8px 10px">
          <div><code>${esc(h.control_anterior)}</code> → <code>${esc(h.control_nuevo)}</code></div>
          <small class="suave">${esc(h.motivo)}${h.corregido_por_nombre ? ` · ${esc(h.corregido_por_nombre)}` : ""}${h.corregido_en ? ` · ${esc(String(h.corregido_en).slice(0, 16))}` : ""}</small>
        </div>`).join("")}
      </div>` : ""}
    </section>` : ""}
    ${emitido && !esNc && (D.tipo === "FACTURA" || pagos.length > 0) ? seccionPagos(D, pagos, notas_credito, notas_debito, pagado_usd, acreditado_nc_usd, saldo_usd) : ""}
    ${D.nota ? `<section class="tarjeta"><span class="etiqueta">📝 NOTA</span><p>${esc(D.nota)}</p></section>` : ""}
    ${D.estado === "EMITIDO" && puede("anular") && bloqueoAnularFactura ? `<section class="tarjeta" id="aviso-proteccion-fiscal">
      <span class="etiqueta">🛡️ PROTECCIÓN FISCAL SENIAT (LIVA ART. 58 · SNAT/2011/0071 ARTS. 22–23)</span>
      <p class="suave" style="margin:6px 0 0">${esc(bloqueoAnularFactura)}</p>
    </section>` : ""}
    <p class="error" id="error" role="alert" hidden></p>
    ${botones.map(([id2, txt, clase]) => `<button type="button" class="boton ${clase}" data-acc="${id2}">${txt}</button>`).join("")}
    <form id="correo-form" class="tarjeta" hidden>
      <h2>✉️ Enviar ${esc(titulo.toLowerCase())} + PDF ${esImprentaSellada ? "Fiscal Oficial " : ""}por correo</h2>
      <p class="pista">${esImprentaSellada
        ? `Se adjuntará automáticamente el <b>PDF Fiscal Oficial con código QR</b> emitido por ${esc(provEtiqueta)}.`
        : "Envía el detalle en Bolívares y USD con el PDF adjunto."}</p>
      ${!(D.cliente_email || cliente?.email) ? `<p class="aviso-control">ℹ️ Este cliente no tiene correo guardado en su ficha. Escribe el correo aquí para enviarlo ahora, o guárdalo luego en <b>Clientes</b>.</p>` : ""}
      ${campo("email_destino", "✉️ Correo del cliente", D.cliente_email || cliente?.email || "", "email", 'required placeholder="cliente@correo.com"')}
      ${ERROR}<button class="boton verde" type="submit">${esImprentaSellada ? "ENVIAR PDF FISCAL OFICIAL ➔" : "ENVIAR CORREO CON PDF ➔"}</button>
    </form>
    <form id="devolver-form" class="tarjeta" hidden>
      <h2>↩️ Emitir Nota de Crédito (LIVA Art. 58 · SNAT/2011/0071)</h2>
      <p class="pista">Ajusta parcial o totalmente la Factura ${esc(numeroDoc(D))} y reingresa las existencias al inventario.</p>
      <div class="dos-botones">
        <button type="button" class="boton chico" id="dev-todo">Devolución total</button>
        <button type="button" class="boton chico contorno-azul" id="dev-cero">Poner en 0 (elegir parcial)</button>
      </div>
      <div id="devolver-lineas">
        ${lineas.map((l) => {
          const disp = l.cantidad_milli - (l.devuelto_milli ?? 0);
          if (disp <= 0) return "";
          return `<div class="reng">
            <div class="reng-cab"><span>${esc(l.descripcion)}</span><small class="suave">${usd(l.precio_usd)} c/u · Disponible: ${cantidadTexto(disp)}</small></div>
            <label>Cantidad a devolver (0 = no devolver este renglón)
              <input data-dev-orden="${l.orden}" data-max="${cantidadTexto(disp)}" value="${cantidadTexto(disp)}" inputmode="decimal" aria-label="Cantidad a devolver de ${esc(l.descripcion)}">
            </label>
          </div>`;
        }).join("")}
      </div>
      <label for="dev_usar_tasa_factura" style="margin-top:8px">💱 Tasa BCV para emitir la Nota de Crédito
        <select id="dev_usar_tasa_factura">
          <option value="1" selected>Tasa histórica de la factura original (Bs. ${bs((D.tasa_e8 || 0) / 1e8)}) — recomendada para devoluciones</option>
          <option value="0">Tasa BCV del día de hoy (Bs. ${bs((tasaInfo(estado).e8 || D.tasa_e8) / 1e8)}) — confirmar con su contador</option>
        </select>
      </label>
      ${permitirIgtfNc ? `<label class="opcion"><input type="checkbox" id="dev_igtf" ${D.aplica_igtf ? "checked" : ""}> Incluir reverso de IGTF (3%) en la Nota de Crédito</label>
        <div id="caja-dev-igtf-base" ${D.aplica_igtf ? "" : "hidden"} style="margin-top:6px">
          ${campo("dev_igtf_base_usd", "💵 Base en divisas a reversar (USD) — vacío = proporcional automático", "", "text", 'inputmode="decimal" placeholder="Vacío = proporcional automático"')}
          <p class="pista">Base IGTF disponible en esta factura: <b>${usd(igtf_base_disponible_usd ?? ((D.igtf_base_usd ?? 0) > 0 ? D.igtf_base_usd : ((D.subtotal_usd ?? 0) + (D.iva_usd ?? 0))))}</b>.</p>
        </div>` : ""}
      <div id="dev-totales" class="tarjeta"></div>
      ${campo("motivo_nc", "Motivo de la devolución / Nota de Crédito (mínimo 5 letras)", "", "text", 'required minlength="5" maxlength="200" placeholder="Ej: Devolución de mercancía por el cliente"')}
      ${ERROR}<button class="boton morado" type="submit">EMITIR NOTA DE CRÉDITO</button>
    </form>
    <form id="nd-form" class="tarjeta" hidden>
      <h2>📈 Emitir Nota de Débito (LIVA Art. 58 · SNAT/2011/0071)</h2>
      <p class="pista">Registra un recargo, interés moratorio, flete o ajuste adicional sobre la Factura ${esc(numeroDoc(D))}.</p>
      ${campo("motivo_nd", "Motivo de la Nota de Débito (mínimo 5 letras)", "", "text", 'required minlength="5" maxlength="200" placeholder="Ej: Recargo por flete adicional / ajuste de precio"')}
      ${campo("descripcion_nd", "Descripción del renglón / concepto", "", "text", 'required maxlength="200" placeholder="Ej: Servicio de flete adicional"')}
      <div class="reng-fila">
        <label>Monto base USD<input id="monto_nd" name="monto_nd" inputmode="decimal" required placeholder="0,00"></label>
        <label>IVA<select id="alicuota_nd" name="alicuota_nd">${esFormal
          ? `<option value="0" selected>Sin IVA (0% — Formal)</option>`
          : `<option value="16" selected>16% General</option><option value="8">8% Reducida</option><option value="0">0% Sin IVA</option>`}</select></label>
      </div>
      <div id="caja-nd-exencion" ${esFormal ? "" : "hidden"}>
        <label for="tipo_exencion_nd">⚖️ Clasificación IVA 0% (Art. 72 RLIVA)</label>
        <select id="tipo_exencion_nd" name="tipo_exencion_nd">${OPCIONES_EXENCION.map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}</select>
      </div>
      ${esEspecial ? `<label class="opcion"><input type="checkbox" id="nd_igtf" ${D.aplica_igtf ? "checked" : ""}> Aplicar IGTF (3%) sobre esta Nota de Débito</label>
        <div id="caja-nd-igtf-base" ${D.aplica_igtf ? "" : "hidden"} style="margin-top:6px">
          ${campo("nd_igtf_base_usd", "💵 Monto en divisas USD (vacío = 100% de la Nota de Débito)", "", "text", 'inputmode="decimal" placeholder="Vacío = 100% (Subtotal + IVA)"')}
        </div>` : ""}
      <div id="nd-totales" class="tarjeta"></div>
      ${ERROR}<button class="boton" type="submit">EMITIR NOTA DE DÉBITO</button>
    </form>
    <form id="anular-form" class="tarjeta" hidden>
      <h2>⛔ Anular ${esc(nom.toLowerCase())}</h2>
      ${bloqueoAnularFactura ? `<p class="error">${esc(bloqueoAnularFactura)}</p>
        ${tieneDisponibleDevolver ? `<button type="button" class="boton morado" id="ir-a-nc">↩️ Emitir Nota de Crédito en su lugar</button>` : ""}` : `
      <p class="pista">⚠️ <b>Art. 36 Providencia SNAT/2011/0071:</b> Solo procede en el mismo mes fiscal cuando se conservan todos los ejemplares sin entregar al cliente. En caso contrario, emite Nota de Crédito.</p>
      ${D.tipo === "FACTURA" && !esNc ? `<label class="opcion"><input type="checkbox" id="confirmar_ejemplares" required> Confirmo conservar original y copias sin entregar al cliente</label>` : ""}
      ${campo("motivo", "Motivo de la anulación", "", "text", 'required minlength="5" maxlength="200" placeholder="Ej: Error de transcripción"')}
      ${ERROR}<button class="boton rojo" type="submit">CONFIRMAR ANULACIÓN</button>`}</form>`;

  $("#atras").addEventListener("click", () => (location.hash = "#/factura"));
  const pedir = async (fn) => { try { await fn(); } catch (e) { const er = $("#error"); er.textContent = e.message; er.hidden = false; } };
  const esDemo = Boolean(estado?.demo?.activo);
  const bytesPdf = async () => await construirPdf(await cargarPdfLib(), { doc: D, lineas, impuestos, factura_afectada: FA, imprenta_envio: impEnv, negocio: estado.negocio, esDemo });
  const blobPdf = async () => new Blob([await bytesPdf()], { type: "application/pdf" });
  const tasaNc = tasaInfo(estado).e8 || D.tasa_e8;
  const baseIgtfOrigUsd = (D.igtf_base_usd ?? 0) > 0 ? D.igtf_base_usd : ((D.subtotal_usd ?? 0) + (D.iva_usd ?? 0));
  const baseIgtfDispUsd = igtf_base_disponible_usd ?? baseIgtfOrigUsd;
  const recalcularNc = () => {
    const caja = $("#dev-totales"); if (!caja) return;
    const seleccion = [];
    for (const inp of raiz.querySelectorAll("[data-dev-orden]")) {
      const orden = Number(inp.dataset.devOrden), orig = lineas.find((l) => l.orden === orden);
      const cant = aCantidadMilli(inp.value);
      if (!orig || cant === null || cant === 0) continue;
      if (Number.isNaN(cant) || cant < 0 || cant > orig.cantidad_milli - (orig.devuelto_milli ?? 0)) {
        caja.innerHTML = `<p class="error">⚠️ Revisa la cantidad en «${esc(orig?.descripcion ?? "")}» (máximo disponible: ${cantidadTexto(orig.cantidad_milli - (orig.devuelto_milli ?? 0))}).</p>`;
        return;
      }
      seleccion.push({ cantidad_milli: cant, precio_usd: orig.precio_usd, alicuota_cent: orig.alicuota_cent, tipo_exencion: orig.tipo_exencion || "EXENTA", costo_usd: orig.costo_usd });
    }
    if (!seleccion.length) {
      caja.innerHTML = `<p class="suave">Indica al menos un renglón con cantidad mayor que 0 para calcular la Nota de Crédito.</p>`;
      return;
    }
    try {
      const usarTasaOrig = $("#dev_usar_tasa_factura")?.value === "1";
      const tasaEfectivaNc = usarTasaOrig ? D.tasa_e8 : tasaNc;
      const aplicaIgtfNc = Boolean($("#dev_igtf")?.checked);
      const opcNc = { aplica_igtf: aplicaIgtfNc };
      if (aplicaIgtfNc) {
        const previo = calcular(seleccion, tasaEfectivaNc, { aplica_igtf: false });
        const totConIvaNc = previo.subtotal_usd + previo.iva_usd;
        const totConIvaOrig = (D.subtotal_usd ?? 0) + (D.iva_usd ?? 0);
        const txtBase = String($("#dev_igtf_base_usd")?.value || "").trim();
        if (txtBase !== "") {
          const baseExp = aCentavos(txtBase);
          if (baseExp === null || Number.isNaN(baseExp) || baseExp <= 0) {
            caja.innerHTML = `<p class="error">⚠️ La base en divisas a reversar debe ser mayor que 0 (o déjala vacía).</p>`;
            return;
          }
          if (baseExp > baseIgtfDispUsd) {
            caja.innerHTML = `<p class="error">⚠️ La base IGTF a reversar (${usd(baseExp)}) supera el saldo IGTF disponible de la factura (${usd(baseIgtfDispUsd)}).</p>`;
            return;
          }
          opcNc.igtf_base_usd = baseExp;
        } else if (totConIvaOrig > 0 && baseIgtfOrigUsd < totConIvaOrig) {
          const prop = Math.round((totConIvaNc * baseIgtfOrigUsd) / totConIvaOrig);
          const sug = Math.min(prop, totConIvaNc, baseIgtfDispUsd);
          if (sug > 0) opcNc.igtf_base_usd = sug;
          else opcNc.aplica_igtf = false;
        } else if (baseIgtfDispUsd < totConIvaNc) {
          if (baseIgtfDispUsd > 0) opcNc.igtf_base_usd = baseIgtfDispUsd;
          else opcNc.aplica_igtf = false;
        }
      }
      const calc = calcular(seleccion, tasaEfectivaNc, opcNc);
      const nuevoSaldo = Math.max((saldo_usd ?? 0) - calc.total_usd, 0);
      const esParcialNc = calc.igtf_usd > 0 && calc.igtf_base_usd < calc.subtotal_usd + calc.iva_usd;
      caja.innerHTML = `<span class="etiqueta">📋 RESUMEN DE LA NOTA DE CRÉDITO</span>
        <div class="tot"><span>Tasa BCV aplicada</span><b>Bs. ${bs(tasaEfectivaNc / 1e8)}${usarTasaOrig ? " (histórica)" : " (hoy)"}</b></div>
        <div class="tot"><span>Subtotal a reversar</span><b>-${usd(calc.subtotal_usd)}${calc.subtotal_bs != null ? ` · -Bs. ${bs(calc.subtotal_bs / 100)}` : ""}</b></div>
        <div class="tot"><span>IVA a reversar</span><b>-${usd(calc.iva_usd)}${calc.iva_bs != null ? ` · -Bs. ${bs(calc.iva_bs / 100)}` : ""}</b></div>
        ${esParcialNc ? `<div class="tot"><span>Base IGTF a reversar</span><b>-${usd(calc.igtf_base_usd)}${calc.igtf_base_bs != null ? ` · -Bs. ${bs(calc.igtf_base_bs / 100)}` : ""}</b></div>` : ""}
        ${calc.igtf_usd > 0 ? `<div class="tot"><span>IGTF (3%) a reversar</span><b>-${usd(calc.igtf_usd)}${calc.igtf_bs != null ? ` · -Bs. ${bs(calc.igtf_bs / 100)}` : ""}</b></div>` : ""}
        <div class="tot grande"><span>TOTAL A ACREDITAR</span><b>-${usd(calc.total_usd)}${calc.total_bs != null ? ` (-Bs. ${bs(calc.total_bs / 100)})` : ""}</b></div>
        <div class="tot"><span>Saldo de la factura tras aplicar NC</span><b>${usd(nuevoSaldo)}</b></div>`;
    } catch (e) { caja.innerHTML = `<p class="error">${esc(e.message)}</p>`; }
  };

  const recalcularNd = () => {
    const caja = $("#nd-totales"); if (!caja) return;
    const precio = aCentavos($("#monto_nd")?.value || "");
    if (!precio || Number.isNaN(precio) || precio <= 0) {
      caja.innerHTML = `<p class="suave">Ingresa el monto base en USD para calcular la Nota de Débito.</p>`;
      return;
    }
    try {
      const alic = esFormal ? 0 : Math.round(Number($("#alicuota_nd")?.value ?? 16) * 100);
      const tipoExNd = alic === 0 ? ($("#tipo_exencion_nd")?.value || "EXENTA") : "EXENTA";
      const opcNd = { aplica_igtf: Boolean($("#nd_igtf")?.checked) };
      if (opcNd.aplica_igtf && String($("#nd_igtf_base_usd")?.value || "").trim() !== "") {
        const bNd = aCentavos($("#nd_igtf_base_usd").value);
        if (bNd === null || Number.isNaN(bNd) || bNd <= 0) {
          caja.innerHTML = `<p class="error">⚠️ El monto en divisas (USD) debe ser mayor que 0 (o déjalo vacío para 100%).</p>`;
          return;
        }
        opcNd.igtf_base_usd = bNd;
      }
      const calc = calcular([{ cantidad_milli: 1000, precio_usd: precio, alicuota_cent: alic, tipo_exencion: tipoExNd, costo_usd: null }], tasaNc, opcNd);
      const esParcialNd = calc.igtf_usd > 0 && calc.igtf_base_usd < calc.subtotal_usd + calc.iva_usd;
      caja.innerHTML = `<span class="etiqueta">📋 RESUMEN DE LA NOTA DE DÉBITO</span>
        <div class="tot"><span>${alic === 0 ? `Monto ${etiquetaExencion(tipoExNd).toLowerCase()}` : "Base imponible / Subtotal"}</span><b>+${usd(calc.subtotal_usd)}${calc.subtotal_bs != null ? ` · +Bs. ${bs(calc.subtotal_bs / 100)}` : ""}</b></div>
        ${alic > 0 ? `<div class="tot"><span>IVA (${alic / 100}%)</span><b>+${usd(calc.iva_usd)}${calc.iva_bs != null ? ` · +Bs. ${bs(calc.iva_bs / 100)}` : ""}</b></div>` : ""}
        ${esParcialNd ? `<div class="tot"><span>Base IGTF (divisas)</span><b>+${usd(calc.igtf_base_usd)}${calc.igtf_base_bs != null ? ` · +Bs. ${bs(calc.igtf_base_bs / 100)}` : ""}</b></div>` : ""}
        ${calc.igtf_usd > 0 ? `<div class="tot"><span>IGTF (3%)</span><b>+${usd(calc.igtf_usd)}${calc.igtf_bs != null ? ` · +Bs. ${bs(calc.igtf_bs / 100)}` : ""}</b></div>` : ""}
        <div class="tot grande"><span>TOTAL A CARGAR (ND)</span><b>+${usd(calc.total_usd)}${calc.total_bs != null ? ` (+Bs. ${bs(calc.total_bs / 100)})` : ""}</b></div>`;
    } catch (e) { caja.innerHTML = `<p class="error">${esc(e.message)}</p>`; }
  };

  const blobPdfOficialImprenta = async () => {
    const res = await fetch(urlPdfOficialImprenta, { credentials: "same-origin" });
    if (!res.ok) {
      let msg = `No se pudo descargar el PDF Fiscal Oficial (HTTP ${res.status}).`;
      try { const j = await res.json(); if (j?.error) msg = j.error; } catch {}
      throw new Error(msg);
    }
    return await res.blob();
  };
  const accion = {
    editar: () => (location.hash = `#/factura/${id}/editar`),
    emitir: () => pedir(async () => {
      if (!confirm(`¿Emitir ${nom.toLowerCase()} por ${usd(D.total_usd)}?\n\nDespués NO se puede editar ni borrar: solo anular o ajustar con Nota de Crédito.`)) return;
      let resEmit;
      try {
        resEmit = await api(`documentos/${id}/emitir`, "POST");
      } catch (eEmit) {
        resEmit = await reintentarSiImprentaPruebas(eEmit, (extra) => api(`documentos/${id}/emitir`, "POST", extra));
      }
      aviso(resEmit?.imprenta_aviso ? "Emitida ⚠️ Revisa el aviso de la Imprenta Digital." : "Emitida ✅");
      await ver(estado, id);
    }),
    borrar: () => pedir(async () => { if (!confirm("¿Eliminar este borrador?")) return; await api(`documentos/${id}`, "DELETE"); aviso("Borrador eliminado"); location.hash = "#/factura"; }),
    pdf: () => pedir(async () => {
      if (imprentaPendiente) throw new Error("Este documento requiere primero el N.º de Control oficial de la Imprenta Digital.");
      if (tienePdfOficialImprenta) {
        descargar(await blobPdfOficialImprenta(), nombrePdfOficial);
        return;
      }
      descargar(await blobPdf(), nombreArchivo(D, esDemo));
    }),
    compartir: () => pedir(async () => {
      if (imprentaPendiente) throw new Error("Este documento requiere primero el N.º de Control oficial de la Imprenta Digital.");
      if (tienePdfOficialImprenta) {
        compartir(await blobPdfOficialImprenta(), nombrePdfOficial);
        return;
      }
      compartir(await blobPdf(), nombreArchivo(D, esDemo));
    }),
    correo: () => {
      if (imprentaPendiente) { aviso("Obtén primero el N.º de Control oficial de la Imprenta Digital."); return; }
      $("#correo-form").hidden = !$("#correo-form").hidden;
      if (!$("#correo-form").hidden) $("#email_destino")?.focus();
    },
    clonar_seniat: () => pedir(async () => {
      const regimenEmisor = (emisorDoc.tipo_contribuyente || tipoContrib) === "FORMAL"
        ? "Contribuyente Formal (Exento IVA · Art. 8 Ley IVA)"
        : (emisorDoc.tipo_contribuyente || tipoContrib) === "ESPECIAL"
          ? "Contribuyente Especial (SPE · Agente IGTF)"
          : "Contribuyente Ordinario";
      const desgloseIva = impuestos.flatMap((i) => {
        if (i.alicuota_cent !== 0) return [`Base ${i.alicuota_cent / 100}%: Bs. ${bs(i.base_bs / 100)} (${usd(i.base_usd)}) | IVA ${i.alicuota_cent / 100}%: Bs. ${bs(i.iva_bs / 100)} (${usd(i.iva_usd)})`];
        const exoU = i.exonerada_usd ?? 0, nsU = i.no_sujeta_usd ?? 0, exU = i.exenta_usd ?? (i.base_usd - exoU - nsU);
        const exoB = i.exonerada_bs ?? 0, nsB = i.no_sujeta_bs ?? 0, exB = i.exenta_bs ?? (i.base_bs - exoB - nsB);
        const out = [];
        if (exU || exB) out.push(`Base Exenta (0%): Bs. ${bs(exB / 100)} (${usd(exU)})`);
        if (exoU || exoB) out.push(`Base Exonerada (0%): Bs. ${bs(exoB / 100)} (${usd(exoU)})`);
        if (nsU || nsB) out.push(`Base No Sujeta (0%): Bs. ${bs(nsB / 100)} (${usd(nsU)})`);
        return out.length ? out : [`Base Exenta (0%): Bs. ${bs(i.base_bs / 100)} (${usd(i.base_usd)})`];
      });
      const esParcialIgtf = D.aplica_igtf && D.igtf_usd > 0 && (D.igtf_base_usd ?? 0) > 0 && D.igtf_base_usd < (D.subtotal_usd ?? 0) + (D.iva_usd ?? 0);
      const resumenSeniat = [
        `DOCUMENTO: ${esNc ? "NOTA DE CRÉDITO" : esNd ? "NOTA DE DÉBITO" : "FACTURA"} N.º ${numeroDoc(D)}`,
        `RÉGIMEN EMISOR: ${regimenEmisor}`,
        `${D.control_fiscal ? "N.º DE CONTROL FISCAL" : "N.º DE CONTROL INTERNO"}: ${nroControlMostrar}`,
        `FECHA EMISIÓN: ${fechaDoc(D.fecha_emision)} | CONDICIÓN: ${D.condicion === "CREDITO" ? `Crédito (${D.dias_credito} días)` : "Contado"}`,
        `CLIENTE: ${cliente?.nombre ?? D.cliente_nombre ?? ""}`,
        `RIF / C.I.: ${cliente?.rif ?? D.cliente_rif ?? ""}`,
        `DIRECCIÓN: ${D.cliente_direccion || "-"}`,
        ...(cliente?.email ? [`CORREO: ${cliente.email}`] : []),
        `TASA BCV: Bs. ${bs(D.tasa_e8 / 1e8)}`,
        `--- RENGLONES ---`,
        ...lineas.map((l, idx) => `${idx + 1}. ${l.descripcion} | Cant: ${cantidadTexto(l.cantidad_milli)} | P.Unit: Bs. ${bs(usdABs(l.precio_usd, D.tasa_e8) / 100)} (${usd(l.precio_usd)}) | IVA: ${l.alicuota_cent ? `${l.alicuota_cent / 100}%` : etiquetaExencion(l.tipo_exencion)} | Monto: Bs. ${bs(l.monto_bs / 100)} (${usd(l.monto_usd)})`),
        `--- DESGLOSE FISCAL ---`,
        ...desgloseIva,
        `Subtotal: Bs. ${bs(D.subtotal_bs / 100)} (${usd(D.subtotal_usd)})`,
        `IVA Total: Bs. ${bs(D.iva_bs / 100)} (${usd(D.iva_usd)})`,
        ...(esParcialIgtf ? [`Base IGTF (divisas): Bs. ${bs((D.igtf_base_bs ?? 0) / 100)} (${usd(D.igtf_base_usd)})`] : []),
        ...(D.aplica_igtf && D.igtf_usd > 0 ? [`IGTF (3%): Bs. ${bs((D.igtf_bs ?? 0) / 100)} (${usd(D.igtf_usd)})`] : []),
        `TOTAL: Bs. ${bs(D.total_bs / 100)} (${usd(D.total_usd)})`,
      ].join("\n");
      await navigator.clipboard.writeText(resumenSeniat);
      aviso("Resumen fiscal SENIAT copiado 📋");
    }),
    convertir: () => pedir(async () => { const r = await api(`documentos/${id}/convertir`, "POST"); aviso("Borrador de factura creado"); location.hash = `#/factura/${r.id}`; }),
    copiar: () => pedir(async () => { const r = await api(`documentos/${id}/copiar`, "POST"); aviso("Copia creada como borrador"); location.hash = `#/factura/${r.id}`; }),
    pagar: () => (location.hash = `#/pagos/nuevo/${id}`),
    whatsapp: () => pedir(async () => {
      if (!D.cliente_whatsapp) throw new Error("Este cliente no tiene WhatsApp guardado en su ficha. Ve a Clientes para agregar su número antes de enviar por WhatsApp.");
      const { metodos } = await api("pagos/metodos");
      abrirEnlace(enlaceWhatsApp(D.cliente_whatsapp, mensajeDocumento({ D, pagado: pagado_usd, saldo: saldo_usd ?? D.total_usd, metodos })));
      aviso("Se abrió WhatsApp con el mensaje. Adjunta el PDF con «Compartir PDF».");
    }),
    devolver: () => { $("#anular-form").hidden = true; $("#nd-form").hidden = true; $("#devolver-form").hidden = !$("#devolver-form").hidden; if (!$("#devolver-form").hidden) { recalcularNc(); $("#motivo_nc").focus(); } },
    nota_debito: () => { $("#anular-form").hidden = true; $("#devolver-form").hidden = true; $("#nd-form").hidden = !$("#nd-form").hidden; if (!$("#nd-form").hidden) { recalcularNd(); $("#motivo_nd").focus(); } },
    anular: () => { $("#devolver-form").hidden = true; $("#nd-form").hidden = true; $("#anular-form").hidden = !$("#anular-form").hidden; if (!$("#anular-form").hidden && $("#motivo")) $("#motivo").focus(); },
  };
  raiz.querySelectorAll("[data-acc]").forEach((b) => b.addEventListener("click", () => accion[b.dataset.acc]()));
  $("#ir-a-nc")?.addEventListener("click", () => accion.devolver());
  $("#dev-todo")?.addEventListener("click", () => { raiz.querySelectorAll("[data-dev-orden]").forEach((inp) => (inp.value = inp.dataset.max)); recalcularNc(); });
  $("#dev-cero")?.addEventListener("click", () => { raiz.querySelectorAll("[data-dev-orden]").forEach((inp) => (inp.value = "0")); recalcularNc(); });
  $("#devolver-lineas")?.addEventListener("input", recalcularNc);
  $("#dev_usar_tasa_factura")?.addEventListener("change", recalcularNc);
  $("#dev_igtf")?.addEventListener("change", () => {
    const c = $("#caja-dev-igtf-base");
    if (c) c.hidden = !$("#dev_igtf").checked;
    recalcularNc();
  });
  $("#dev_igtf_base_usd")?.addEventListener("input", recalcularNc);
  $("#monto_nd")?.addEventListener("input", recalcularNd);
  $("#alicuota_nd")?.addEventListener("change", () => {
    const c = $("#caja-nd-exencion");
    if (c) c.hidden = Number($("#alicuota_nd").value) !== 0;
    recalcularNd();
  });
  $("#tipo_exencion_nd")?.addEventListener("change", recalcularNd);
  $("#nd_igtf")?.addEventListener("change", () => {
    const c = $("#caja-nd-igtf-base");
    if (c) c.hidden = !$("#nd_igtf").checked;
    recalcularNd();
  });
  $("#nd_igtf_base_usd")?.addEventListener("input", recalcularNd);
  $("#reintentar-imprenta")?.addEventListener("click", () => pedir(async () => {
    let r;
    try {
      r = await api(`documentos/${id}/fiscal`, "POST", { reintentar_imprenta: true });
    } catch (eImp) {
      r = await reintentarSiImprentaPruebas(eImp, (extra) => api(`documentos/${id}/fiscal`, "POST", { reintentar_imprenta: true, ...extra }));
    }
    aviso(`N.º de Control asignado por Imprenta Digital: ${r.control_fiscal} ✅`);
    await ver(estado, id);
  }));
  const coincideFormatoControl = (val) => {
    const limpio = String(val || "").trim().toUpperCase();
    for (const pat of formatosControl) {
      try { if (new RegExp(pat, "i").test(limpio)) return true; } catch {}
    }
    return false;
  };
  if ($("#fiscal-form")) {
    const inpNum = $("#numero"), prevNum = $("#fiscal-preview");
    inpNum?.addEventListener("input", () => {
      if (prevNum) prevNum.textContent = String(inpNum.value || "").trim().toUpperCase() || "—";
    });
    enviar($("#fiscal-form"), async (d) => {
      const n1 = String(d.numero || "").trim().toUpperCase();
      const n2 = String(d.numero_confirm || "").trim().toUpperCase();
      if (n1 !== n2) throw new Error("Los dos números de control no coinciden. Verifica antes de guardar.");
      if (!coincideFormatoControl(n1)) {
        throw new Error(`El N.º de control «${n1}» no coincide con los formatos permitidos (${formatosControl.join(" | ")}).`);
      }
      const r = await api(`documentos/${id}/fiscal`, "POST", { numero: n1 });
      aviso(r?.advertencias?.length ? "N.º de Control guardado ⚠️ Revisa el aviso de secuencia." : "N.º de Control guardado ✅");
      await ver(estado, id, r?.advertencias || []);
    });
  }
  if ($("#fiscal-corregir-form")) {
    const inpCorr = $("#numero_corr"), prevCorr = $("#fiscal-corr-preview");
    inpCorr?.addEventListener("input", () => {
      if (prevCorr) prevCorr.textContent = String(inpCorr.value || "").trim().toUpperCase() || D.control_fiscal || "—";
    });
    enviar($("#fiscal-corregir-form"), async (d) => {
      const n1 = String(d.numero_corr || "").trim().toUpperCase();
      const n2 = String(d.numero_corr_confirm || "").trim().toUpperCase();
      if (n1 !== n2) throw new Error("Los dos números de control nuevos no coinciden.");
      if (!coincideFormatoControl(n1)) {
        throw new Error(`El N.º de control «${n1}» no coincide con los formatos permitidos (${formatosControl.join(" | ")}).`);
      }
      const r = await api(`documentos/${id}/fiscal`, "POST", { numero: n1, corregir: true, motivo: d.motivo_corr });
      aviso(r?.advertencias?.length ? "N.º de Control corregido ⚠️ Revisa el aviso de secuencia." : "N.º de Control corregido ✅");
      await ver(estado, id, r?.advertencias || []);
    });
  }
  if ($("#correo-form")) enviar($("#correo-form"), async (v) => {
    let payloadCorreo = { email: v.email_destino };
    if (!esImprentaSellada) {
      const bytes = await bytesPdf();
      let bin = "";
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      payloadCorreo = {
        email: v.email_destino,
        pdf_base64: btoa(bin),
        nombre_archivo: nombreArchivo(D, esDemo),
      };
    }
    const r = await api(`documentos/${id}/enviar-correo`, "POST", payloadCorreo);
    aviso(
      r?.demo_redirigido_a
        ? `🧪 Correo de prueba enviado a ${r.demo_redirigido_a} (quedan ${r.demo_restantes ?? 0} de ${estado?.demo?.max_correos ?? 5}) ✅`
        : r?.pdf_origen === "IMPRENTA_OFICIAL"
          ? `PDF Fiscal Oficial enviado por correo a ${v.email_destino} ✅`
          : `Correo enviado a ${v.email_destino} ✅`
    );
    $("#correo-form").hidden = true;
    await ver(estado, id);
  });
  raiz.querySelectorAll("[data-recibo]").forEach((el) => el.addEventListener("click", () => (location.hash = `#/pagos/recibo/${el.dataset.recibo}`)));
  raiz.querySelectorAll("[data-doc]").forEach((el) => el.addEventListener("click", () => (location.hash = `#/factura/${el.dataset.doc}`)));
  if ($("#devolver-form")) enviar($("#devolver-form"), async (v) => {
    const ls = [...raiz.querySelectorAll("[data-dev-orden]")].map((inp) => ({ orden: Number(inp.dataset.devOrden), cantidad: inp.value }));
    if (!confirm(`¿Emitir Nota de Crédito sobre la Factura ${numeroDoc(D)}?\n\nEsta operación devolverá al inventario las unidades indicadas y reducirá el saldo de la factura.`)) return;
    const baseDevTxt = $("#dev_igtf")?.checked ? String($("#dev_igtf_base_usd")?.value || "").trim() : "";
    const payloadDev = {
      motivo: v.motivo_nc,
      usar_tasa_factura: $("#dev_usar_tasa_factura")?.value === "1",
      aplica_igtf: Boolean($("#dev_igtf")?.checked),
      ...(baseDevTxt ? { igtf_base_usd: baseDevTxt } : {}),
      lineas: ls,
    };
    let r;
    try {
      r = await api(`documentos/${id}/devolver`, "POST", payloadDev);
    } catch (eDev) {
      r = await reintentarSiImprentaPruebas(eDev, (extra) => api(`documentos/${id}/devolver`, "POST", { ...payloadDev, ...extra }));
    }
    if (r?.imprenta_aviso) {
      aviso(`Nota de Crédito emitida, pero la Imprenta Digital reportó: ${r.imprenta_aviso}`, "error");
    } else {
      aviso(`Nota de Crédito NC-${String(r.numero).padStart(8, "0")} emitida ✅`);
    }
    location.hash = `#/factura/${r.id}`;
  });
  if ($("#nd-form")) enviar($("#nd-form"), async (v) => {
    if (!confirm(`¿Emitir Nota de Débito sobre la Factura ${numeroDoc(D)}?\n\nSe registrará como documento independiente en el Libro de Ventas y Cuentas por Cobrar.`)) return;
    const alicNd = esFormal ? 0 : Number(v.alicuota_nd);
    const baseNdTxt = $("#nd_igtf")?.checked ? String($("#nd_igtf_base_usd")?.value || "").trim() : "";
    const payloadNd = {
      motivo: v.motivo_nd,
      aplica_igtf: Boolean($("#nd_igtf")?.checked),
      ...(baseNdTxt ? { igtf_base_usd: baseNdTxt } : {}),
      lineas: [{ descripcion: v.descripcion_nd, cantidad: "1", precio_usd: v.monto_nd, alicuota_iva: alicNd, tipo_exencion: alicNd === 0 ? ($("#tipo_exencion_nd")?.value || "EXENTA") : "EXENTA" }],
    };
    let r;
    try {
      r = await api(`documentos/${id}/nota-debito`, "POST", payloadNd);
    } catch (eNd) {
      r = await reintentarSiImprentaPruebas(eNd, (extra) => api(`documentos/${id}/nota-debito`, "POST", { ...payloadNd, ...extra }));
    }
    if (r?.imprenta_aviso) {
      aviso(`Nota de Débito emitida, pero la Imprenta Digital reportó: ${r.imprenta_aviso}`, "error");
    } else {
      aviso(`Nota de Débito ND-${String(r.numero).padStart(8, "0")} emitida ✅`);
    }
    location.hash = `#/factura/${r.id}`;
  });
  if ($("#anular-form") && !bloqueoAnularFactura) enviar($("#anular-form"), async (v) => {
    await api(`documentos/${id}/anular`, "POST", { motivo: v.motivo });
    aviso("Documento anulado ✅");
    await ver(estado, id);
  });
}
