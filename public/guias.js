// Pantalla de GUÍAS DE DESPACHO y ÓRDENES DE ENTREGA (Etapa 2 · v6.0.13)
import { $, raiz, esc, bs, usd, api, aviso, campo, enviar, navegacion, activar, descargar, cargarPdfLib, puede, ERROR } from "./comun.js?v=20261223v710";
import { aCantidadMilli, aCentavos, aTasaE8, calcular, cantidadTexto } from "./dinero.js?v=20261223v710";
import { construirPdfGuiaDespacho, nombrePdfGuiaDespacho } from "./pdf.js?v=20261223v710";

const etiquetaTipo = (t) => (t === "ORDEN_ENTREGA" ? "Orden de Entrega" : "Guía de Despacho");
const nroGuia = (g) => `${g.tipo_entrega === "ORDEN_ENTREGA" ? "OE" : "GD"}-${String(Number(g.numero || 0)).padStart(8, "0")}`;

export async function vistaGuias(estado, id, extra) {
  if (id === "nuevo") return crearGuia(estado, extra);
  if (id && /^\d+$/.test(String(id))) return verGuia(estado, Number(id));
  return listarGuias(estado);
}

async function listarGuias(estado) {
  const modo = estado.modo;
  const esImprenta = modo === "REAL" && estado.negocio?.medio_facturacion === "IMPRENTA_DIGITAL";
  const puedeCrear = puede("caja") || puede("inventario");
  let filtroTipo = "";
  let filtroQ = "";

  raiz.innerHTML = `
    <header class="encabezado">
      <a class="icono" href="#/inicio" aria-label="Volver al inicio">←</a>
      <h1>Guías y Órdenes de Entrega</h1>
      ${puedeCrear ? `<a class="icono verde" href="#/guias/nuevo" aria-label="Nueva guía o nota de entrega">＋</a>` : `<span class="vacio"></span>`}
    </header>
    ${modo === "PRACTICA" ? `<div class="aviso-practica">🧪 MODO PRÁCTICA — Las guías emitidas aquí no tienen validez fiscal real</div>` : ""}
    <div class="chips" role="tablist" aria-label="Tipo de traslado">
      <button type="button" class="chip activo" data-tipo="">Todas</button>
      <button type="button" class="chip" data-tipo="GUIA_DESPACHO">Guías de Despacho</button>
      <button type="button" class="chip" data-tipo="ORDEN_ENTREGA">Órdenes de Entrega</button>
    </div>
    <input type="search" id="guias-buscar" class="campo-buscar" placeholder="Buscar por N.º, cliente, RIF, origen o destino…" aria-label="Buscar guías">
    <div id="guias-lista" class="lista"><p class="vacio">Cargando guías…</p></div>
    ${navegacion("factura")}
  `;
  activar();

  let timer = 0;
  const cargar = async () => {
    const qs = new URLSearchParams();
    if (filtroTipo) qs.set("tipo", filtroTipo);
    if (filtroQ.trim()) qs.set("q", filtroQ.trim());
    const box = $("#guias-lista");
    if (!box) return;
    try {
      const r = await api(`guias${qs.toString() ? `?${qs}` : ""}`);
      const filas = r.guias ?? [];
      if (!filas.length) {
        box.innerHTML = `<p class="vacio">${filtroQ || filtroTipo ? "Sin coincidencias para este filtro." : "Aún no has emitido guías de despacho ni órdenes de entrega."}</p>`;
        return;
      }
      box.innerHTML = filas
        .map((g) => {
          const anulada = g.estado === "ANULADA";
          const insEstado = anulada
            ? `<span class="insignia rojo">Anulada</span>`
            : `<span class="insignia verde">Emitida</span>`;
          const insImp = esImprenta && !anulada
            ? (g.control_fiscal
                ? `<span class="insignia azul">🏛️ Ctl: ${esc(g.control_fiscal)}</span>`
                : `<span class="insignia ambar">⏳ Pendiente Imprenta</span>`)
            : "";
          const docVinc = g.factura_numero ? ` · Fact. ${String(g.factura_numero).padStart(8, "0")}` : "";
          return `
            <a class="fila ${anulada ? "apagado" : ""}" href="#/guias/${g.id}">
              <div class="fila-detalle">
                <strong>${esc(nroGuia(g))} · ${esc(etiquetaTipo(g.tipo_entrega))}</strong>
                <span>${esc(g.cliente_nombre)} (${esc(g.cliente_rif)})${docVinc}</span>
                <span>${esc(g.fecha_emision)} · ${esc(g.origen)} → ${esc(g.destino)}</span>
                <div class="fila-badges">${insEstado}${insImp}</div>
              </div>
              <div class="monto">${usd(g.total_usd)}<small>Bs. ${bs((g.total_bs || 0) / 100)}</small></div>
            </a>
          `;
        })
        .join("");
    } catch (e) {
      box.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    }
  };

  raiz.querySelectorAll(".chip[data-tipo]").forEach((btn) =>
    btn.addEventListener("click", () => {
      raiz.querySelectorAll(".chip[data-tipo]").forEach((x) => x.classList.remove("activo"));
      btn.classList.add("activo");
      filtroTipo = btn.dataset.tipo || "";
      cargar();
    })
  );
  $("#guias-buscar").addEventListener("input", (e) => {
    filtroQ = e.target.value;
    clearTimeout(timer);
    timer = setTimeout(cargar, 200);
  });
  await cargar();
}

async function crearGuia(estado, facturaPreId) {
  const modo = estado.modo;
  const reg = estado.regimen || estado.negocio?.regimen || {};
  const tasaDef = estado.negocio?.tasa_bcv || "1";
  const tasaE8 = aTasaE8(tasaDef) || 100_000_000;
  const dirFiscal = estado.negocio?.direccion_fiscal || "";
  const preDocId = facturaPreId && /^\d+$/.test(String(facturaPreId)) ? String(facturaPreId) : "";

  const d = {
    tipo_entrega: "GUIA_DESPACHO",
    documento_id: preDocId,
    cliente_id: "",
    cliente_rif: "",
    cliente_nombre: "",
    cliente_direccion: "",
    cliente_whatsapp: "",
    cliente_email: "",
    origen: dirFiscal,
    destino: "",
    motivo_traslado: "Traslado de mercancía",
    lineas: [],
  };

  raiz.innerHTML = `
    <header class="encabezado">
      <a class="icono" href="#/guias" aria-label="Volver al listado de guías">←</a>
      <h1>Nueva Guía / Entrega</h1>
      <span class="vacio"></span>
    </header>
    ${modo === "PRACTICA" ? `<div class="aviso-practica">🧪 MODO PRÁCTICA — Emisión de prueba sin control fiscal real</div>` : ""}
    <form id="f-guia" novalidate>
      <section class="tarjeta">
        <h2 class="subtitulo">Tipo de documento y factura asociada</h2>
        <div class="fila-dos-campos">
          <div class="campo">
            <label for="tipo_entrega">Tipo de traslado</label>
            <select id="tipo_entrega" name="tipo_entrega">
              <option value="GUIA_DESPACHO">Guía de Despacho (SENIAT)</option>
              <option value="ORDEN_ENTREGA">Orden / Nota de Entrega</option>
            </select>
          </div>
          <div class="campo">
            <label for="documento_id">Factura emitida (opcional)</label>
            <select id="documento_id" name="documento_id">
              <option value="">— Sin factura asociada —</option>
            </select>
          </div>
        </div>
        <p class="pista">Si eliges una factura emitida, el destinatario, el destino y los renglones se cargan automáticamente.</p>
      </section>

      <section class="tarjeta">
        <h2 class="subtitulo">Destinatario / Cliente</h2>
        <div class="campo">
          <label for="guia-buscar-cliente">Buscar cliente guardado</label>
          <input type="search" id="guia-buscar-cliente" placeholder="Buscar por nombre o RIF…">
          <div id="guia-sug-clientes" class="lista compacto"></div>
        </div>
        <div class="fila-dos-campos">
          ${campo("cliente_rif", "RIF o cédula *", "", "text", 'placeholder="J-12345678-9 o V-12345678" required')}
          ${campo("cliente_nombre", "Nombre o razón social *", "", "text", "required")}
        </div>
        <div class="fila-dos-campos">
          ${campo("cliente_whatsapp", "Teléfono / WhatsApp", "", "tel", 'placeholder="0414-1234567"')}
          ${campo("cliente_email", "Correo electrónico", "", "email", 'placeholder="cliente@correo.com"')}
        </div>
        ${campo("cliente_direccion", "Dirección del destinatario", "", "text")}
      </section>

      <section class="tarjeta">
        <h2 class="subtitulo">Ruta y motivo del traslado</h2>
        ${campo("origen", "Dirección de origen *", d.origen, "text", "required")}
        ${campo("destino", "Dirección de destino *", d.destino, "text", 'placeholder="Dirección completa de entrega" required')}
        ${campo("motivo_traslado", "Motivo del traslado *", d.motivo_traslado, "text", "required")}
      </section>

      <section class="tarjeta">
        <details>
          <summary><strong>Datos opcionales de transporte, vehículo y carga</strong></summary>
          <div style="margin-top:10px">
            <div class="fila-dos-campos">
              ${campo("conductor_nombre", "Nombre del conductor")}
              ${campo("conductor_rif", "Cédula / RIF conductor")}
            </div>
            <div class="fila-dos-campos">
              ${campo("conductor_licencia", "Licencia de conducir")}
              ${campo("conductor_contacto", "Teléfono del conductor")}
            </div>
            <div class="fila-dos-campos">
              ${campo("vehiculo_tipo", "Tipo de vehículo", "", "text", 'placeholder="Camión, Furgón, Moto…"')}
              ${campo("vehiculo_placa", "Placa")}
            </div>
            <div class="fila-dos-campos">
              ${campo("vehiculo_color", "Color")}
              ${campo("vehiculo_numero", "N.º interno / unidad")}
            </div>
            <div class="fila-dos-campos">
              ${campo("transportista", "Empresa transportista")}
              ${campo("transportista_rif", "RIF transportista")}
            </div>
            ${campo("transportista_domicilio", "Domicilio del transportista")}
            <div class="fila-dos-campos">
              ${campo("tipo_producto", "Tipo de mercancía / carga")}
              ${campo("peso_total", "Peso total (ej.: 250 kg)")}
            </div>
          </div>
        </details>
      </section>

      <section class="tarjeta">
        <div class="reng-cab">
          <h2 class="subtitulo" style="margin:0">Artículos trasladados</h2>
          <button type="button" class="boton chico contorno-azul" id="guia-add-manual">＋ Renglón manual</button>
        </div>
        <div class="campo" style="margin-top:8px">
          <label for="guia-buscar-cat">Agregar del catálogo / inventario</label>
          <input type="search" id="guia-buscar-cat" placeholder="Buscar producto o servicio…">
          <div id="guia-sug-cat" class="lista compacto"></div>
        </div>
        <div id="guia-lineas"></div>
        <div id="guia-totales" class="totales-resumen"></div>
      </section>

      <section class="tarjeta">
        ${campo("nota", "Observación / Nota interna (opcional)")}
        ${ERROR}
        <button type="submit" class="boton">Emitir Guía / Orden de Entrega</button>
      </section>
    </form>
    ${navegacion("factura")}
  `;
  activar();

  const syncClienteInputs = () => {
    $("#cliente_rif").value = d.cliente_rif;
    $("#cliente_nombre").value = d.cliente_nombre;
    $("#cliente_direccion").value = d.cliente_direccion;
    $("#cliente_whatsapp").value = d.cliente_whatsapp;
    $("#cliente_email").value = d.cliente_email;
    if (!($("#destino").value || "").trim() && d.cliente_direccion) {
      $("#destino").value = d.cliente_direccion;
    }
  };

  const actualizarTotales = () => {
    const box = $("#guia-totales");
    if (!box) return;
    try {
      const listas = d.lineas.map((l) => ({
        cantidad_milli: aCantidadMilli(l.cantidad) || 0,
        precio_usd: Math.max(0, aCentavos(l.precio_usd) || 0),
        alicuota_cent: (Number(l.alicuota_iva) || 0) * 100,
      }));
      if (!listas.length || listas.some((x) => x.cantidad_milli <= 0 || x.precio_usd <= 0)) {
        box.innerHTML = `<p class="pista">Completa cantidades y precios válidos para ver el resumen.</p>`;
        return;
      }
      const calc = calcular(listas, tasaE8);
      box.innerHTML = `
        <div class="tot"><span>Subtotal</span><span>${usd(calc.subtotal_usd)} · ${bs(calc.subtotal_bs / 100)} Bs.</span></div>
        <div class="tot"><span>IVA</span><span>${usd(calc.iva_usd)} · ${bs(calc.iva_bs / 100)} Bs.</span></div>
        <div class="tot grande"><span>Total traslado</span><span>${usd(calc.total_usd)} · Bs. ${bs(calc.total_bs / 100)}</span></div>
      `;
    } catch {
      box.innerHTML = "";
    }
  };

  const pintarLineas = () => {
    const cont = $("#guia-lineas");
    if (!cont) return;
    if (!d.lineas.length) {
      cont.innerHTML = `<p class="vacio">Agrega al menos un artículo del catálogo, un renglón manual o selecciona una factura emitida.</p>`;
      $("#guia-totales").innerHTML = "";
      return;
    }
    const esFormal = !(reg.cobraIva ?? reg.cobra_iva);
    cont.innerHTML = d.lineas
      .map((l, i) => `
        <div class="reng" data-idx="${i}">
          <div class="reng-cab">
            <strong>#${i + 1}${l.catalogo_id ? " (Catálogo)" : ""}</strong>
            <button type="button" class="boton-mini rojo" data-del="${i}" aria-label="Quitar renglón ${i + 1}">✕</button>
          </div>
          <input type="text" class="g-desc" value="${esc(l.descripcion)}" placeholder="Descripción del artículo o servicio" aria-label="Descripción renglón ${i + 1}">
          <div class="reng-fila">
            <label>Cant.<input type="number" step="0.001" min="0.001" class="g-cant" value="${esc(String(l.cantidad))}"></label>
            <label>Precio USD<input type="number" step="0.01" min="0.01" class="g-precio" value="${esc(String(l.precio_usd))}"></label>
            ${
              esFormal
                ? `<label>IVA<input type="text" value="0% Exento" readonly></label>`
                : `<label>IVA<select class="g-iva">
                    <option value="16" ${Number(l.alicuota_iva) === 16 ? "selected" : ""}>16%</option>
                    <option value="8" ${Number(l.alicuota_iva) === 8 ? "selected" : ""}>8%</option>
                    <option value="31" ${Number(l.alicuota_iva) === 31 ? "selected" : ""}>31%</option>
                    <option value="0" ${Number(l.alicuota_iva) === 0 ? "selected" : ""}>0%</option>
                  </select></label>`
            }
          </div>
          ${
            Number(l.alicuota_iva) === 0
              ? `<div class="campo" style="margin-top:6px"><label>Condición 0%<select class="g-exencion">
                  <option value="EXENTA" ${l.tipo_exencion === "EXENTA" ? "selected" : ""}>Exenta</option>
                  <option value="EXONERADA" ${l.tipo_exencion === "EXONERADA" ? "selected" : ""}>Exonerada</option>
                  <option value="NO_SUJETA" ${l.tipo_exencion === "NO_SUJETA" ? "selected" : ""}>No Sujeta (Art. 16 LIVA)</option>
                </select></label></div>`
              : ""
          }
        </div>
      `)
      .join("");

    cont.querySelectorAll("[data-del]").forEach((b) =>
      b.addEventListener("click", () => {
        d.lineas.splice(Number(b.dataset.del), 1);
        pintarLineas();
      })
    );
    cont.querySelectorAll(".reng").forEach((el) => {
      const i = Number(el.dataset.idx);
      el.querySelector(".g-desc").addEventListener("input", (e) => { d.lineas[i].descripcion = e.target.value; });
      el.querySelector(".g-cant").addEventListener("input", (e) => { d.lineas[i].cantidad = e.target.value; actualizarTotales(); });
      el.querySelector(".g-precio").addEventListener("input", (e) => { d.lineas[i].precio_usd = e.target.value; actualizarTotales(); });
      const selIva = el.querySelector(".g-iva");
      if (selIva) {
        selIva.addEventListener("change", (e) => {
          d.lineas[i].alicuota_iva = Number(e.target.value);
          pintarLineas();
        });
      }
      const selEx = el.querySelector(".g-exencion");
      if (selEx) selEx.addEventListener("change", (e) => { d.lineas[i].tipo_exencion = e.target.value; });
    });
    actualizarTotales();
  };

  const cargarDesdeFactura = async (docId) => {
    if (!docId) return;
    try {
      const r = await api(`documentos/${docId}`);
      const doc = r.documento || {};
      d.cliente_id = doc.cliente_id ? String(doc.cliente_id) : "";
      d.cliente_rif = doc.cliente_rif || "";
      d.cliente_nombre = doc.cliente_nombre || "";
      d.cliente_direccion = doc.cliente_direccion || "";
      d.cliente_whatsapp = doc.cliente_whatsapp || "";
      d.cliente_email = doc.cliente_email || "";
      syncClienteInputs();
      if (doc.cliente_direccion) $("#destino").value = doc.cliente_direccion;
      d.lineas = (r.lineas || []).map((rg) => ({
        catalogo_id: rg.catalogo_id || null,
        descripcion: rg.descripcion || "Artículo",
        cantidad: cantidadTexto(rg.cantidad_milli || 1000).replace(",", "."),
        precio_usd: ((Number(rg.precio_usd || 100)) / 100).toFixed(2),
        alicuota_iva: Math.round(Number(rg.alicuota_cent ?? 0) / 100),
        tipo_exencion: rg.tipo_exencion || "EXENTA",
      }));
      pintarLineas();
    } catch (e) {
      aviso(e.message);
    }
  };

  api("documentos?tipo=FACTURA&estado=EMITIDO&limite=40")
    .then((r) => {
      const sel = $("#documento_id");
      if (!sel) return;
      const docs = (r.documentos || []).filter((x) => !x.es_nota_credito && !x.es_nota_debito);
      sel.innerHTML = `<option value="">— Sin factura asociada —</option>` + docs
        .map((x) => `<option value="${x.id}">Fact. ${String(x.numero || "").padStart(8, "0")} — ${esc(x.cliente_nombre)} (${usd(x.total_usd)})</option>`)
        .join("");
      if (preDocId) {
        sel.value = preDocId;
        cargarDesdeFactura(preDocId);
      }
    })
    .catch(() => {});

  $("#documento_id").addEventListener("change", (e) => {
    d.documento_id = e.target.value;
    if (d.documento_id) cargarDesdeFactura(d.documento_id);
  });

  let tCli = 0;
  $("#guia-buscar-cliente").addEventListener("input", (e) => {
    clearTimeout(tCli);
    const q = e.target.value.trim();
    const sug = $("#guia-sug-clientes");
    if (q.length < 2) { sug.innerHTML = ""; return; }
    tCli = setTimeout(async () => {
      try {
        const r = await api(`clientes?q=${encodeURIComponent(q)}`);
        const cs = r.clientes || [];
        sug.innerHTML = cs.slice(0, 6).map((c) => `
          <button type="button" class="fila" data-cid="${c.id}">
            <span><strong>${esc(c.nombre_apellido)}</strong><small>${esc(c.rif_cedula)}</small></span>
          </button>
        `).join("");
        sug.querySelectorAll("[data-cid]").forEach((b) =>
          b.addEventListener("click", () => {
            const c = cs.find((x) => String(x.id) === b.dataset.cid);
            if (!c) return;
            d.cliente_id = String(c.id);
            d.cliente_rif = c.rif_cedula || "";
            d.cliente_nombre = c.nombre_apellido || "";
            d.cliente_direccion = c.direccion || "";
            d.cliente_whatsapp = c.whatsapp || "";
            d.cliente_email = c.email || "";
            syncClienteInputs();
            if (d.cliente_direccion) $("#destino").value = d.cliente_direccion;
            sug.innerHTML = "";
          })
        );
      } catch {}
    }, 200);
  });

  ["#cliente_rif", "#cliente_nombre"].forEach((sel) =>
    $(sel).addEventListener("input", () => { d.cliente_id = ""; })
  );

  let tCat = 0;
  $("#guia-buscar-cat").addEventListener("input", (e) => {
    clearTimeout(tCat);
    const q = e.target.value.trim();
    const sug = $("#guia-sug-cat");
    if (q.length < 1) { sug.innerHTML = ""; return; }
    tCat = setTimeout(async () => {
      try {
        const r = await api(`catalogo?q=${encodeURIComponent(q)}`);
        const items = r.items || r.catalogo || [];
        sug.innerHTML = items.slice(0, 6).map((it) => `
          <button type="button" class="fila" data-cat="${it.id}">
            <span><strong>${esc(it.nombre)}</strong><small>${usd(it.precio_centavos)}</small></span>
          </button>
        `).join("");
        sug.querySelectorAll("[data-cat]").forEach((b) =>
          b.addEventListener("click", () => {
            const it = items.find((x) => String(x.id) === b.dataset.cat);
            if (!it) return;
            d.lineas.push({
              catalogo_id: it.id,
              descripcion: it.nombre,
              cantidad: "1",
              precio_usd: ((Number(it.precio_centavos || 100)) / 100).toFixed(2),
              alicuota_iva: (reg.cobraIva ?? reg.cobra_iva) ? Number(it.alicuota_iva ?? 16) : 0,
              tipo_exencion: it.tipo_exencion || "EXENTA",
            });
            sug.innerHTML = "";
            $("#guia-buscar-cat").value = "";
            pintarLineas();
          })
        );
      } catch {}
    }, 200);
  });

  $("#guia-add-manual").addEventListener("click", () => {
    d.lineas.push({
      catalogo_id: null,
      descripcion: "",
      cantidad: "1",
      precio_usd: "1.00",
      alicuota_iva: (reg.cobraIva ?? reg.cobra_iva) ? 16 : 0,
      tipo_exencion: "EXENTA",
    });
    pintarLineas();
  });

  pintarLineas();

  enviar($("#f-guia"), async (datos) => {
    const cuerpo = {
      ...datos,
      documento_id: datos.documento_id ? Number(datos.documento_id) : null,
      ...(d.cliente_id ? { cliente_id: Number(d.cliente_id) } : {}),
      lineas: d.lineas.map((l) => ({
        ...(l.catalogo_id ? { catalogo_id: Number(l.catalogo_id) } : {}),
        descripcion: l.descripcion,
        cantidad: l.cantidad,
        precio_usd: l.precio_usd,
        alicuota_iva: l.alicuota_iva,
        tipo_exencion: l.tipo_exencion,
      })),
    };
    const r = await api("guias", "POST", cuerpo);
    aviso(r.imprenta_aviso || `Emitida: ${nroGuia(r.guia)}`);
    location.hash = `#/guias/${r.guia.id}`;
  });
}

async function verGuia(estado, id) {
  raiz.innerHTML = `<header class="encabezado"><a class="icono" href="#/guias">←</a><h1>Cargando guía…</h1><span class="vacio"></span></header>`;
  try {
    const { guia: G } = await api(`guias/${id}`);
    const esImprenta = G.modo === "REAL" && estado.negocio?.medio_facturacion === "IMPRENTA_DIGITAL";
    const anulada = G.estado === "ANULADA";
    const esDemo = Boolean(estado.demo_activo || estado.demo?.activo);
    const puedeAnular = !anulada && (puede("anular") || puede("admin"));
    const veh = G.vehiculo || {};
    const cond = G.conductor || {};
    const params = G.parametros || {};
    const lineas = G.renglones || [];

    const bloqueImprenta = esImprenta && !anulada
      ? `<section class="tarjeta">
          <h2 class="subtitulo">Imprenta Digital</h2>
          ${
            G.control_fiscal
              ? `<p><span class="insignia azul">🏛️ N.º Control Fiscal: ${esc(G.control_fiscal)}</span>${G.imprenta_proveedor ? ` · ${esc(G.imprenta_proveedor)}` : ""}</p>
                 <div class="dos-botones" style="margin-top:8px">
                   <button type="button" class="boton chico" id="guia-pdf-imprenta">🏛️ Descargar PDF Oficial</button>
                 </div>`
              : `<p><span class="insignia ambar">⏳ Pendiente por sellar en Imprenta Digital</span></p>
                 ${G.imprenta_error ? `<p class="error">${esc(G.imprenta_error)}</p>` : ""}
                 <button type="button" class="boton chico" id="guia-reintentar-imp" style="margin-top:8px">🔄 Reintentar sellado en Imprenta</button>`
          }
        </section>`
      : "";

    raiz.innerHTML = `
      <header class="encabezado">
        <a class="icono" href="#/guias" aria-label="Volver a guías">←</a>
        <h1>${esc(nroGuia(G))}</h1>
        <span class="insignia ${anulada ? "rojo" : "verde"}">${anulada ? "Anulada" : "Emitida"}</span>
      </header>
      ${G.modo === "PRACTICA" ? `<div class="aviso-practica">🧪 MODO PRÁCTICA — Documento sin validez fiscal real</div>` : ""}
      ${anulada ? `<div class="aviso-anulado">⛔ ANULADA${G.motivo_anulacion ? ` · ${esc(G.motivo_anulacion)}` : ""}</div>` : ""}
      ${bloqueImprenta}

      <section class="tarjeta">
        <h2 class="subtitulo">${esc(etiquetaTipo(G.tipo_entrega))}</h2>
        <p><strong>Emisión:</strong> ${esc(G.fecha_emision)}</p>
        <p><strong>Destinatario:</strong> ${esc(G.cliente_nombre)} (${esc(G.cliente_rif)})</p>
        <p><strong>Origen:</strong> ${esc(G.origen)}</p>
        <p><strong>Destino:</strong> ${esc(G.destino)}</p>
        <p><strong>Motivo del traslado:</strong> ${esc(G.motivo_traslado)}</p>
        ${G.documento_id ? `<p><strong>Factura vinculada:</strong> <a href="#/factura/${G.documento_id}">Fact. ${esc(String(G.factura_numero || "").padStart(8, "0"))}${G.factura_control_fiscal ? ` · Ctl ${esc(G.factura_control_fiscal)}` : ""}</a></p>` : ""}
        ${cond.nombre || veh.placa || cond.transportista || params.peso_total ? `
          <hr class="sep">
          <p class="pista">
            ${cond.nombre ? `Conductor: ${esc(cond.nombre)}${cond.rif ? ` (${esc(cond.rif)})` : ""}<br>` : ""}
            ${veh.tipo || veh.placa ? `Vehículo: ${esc(veh.tipo || "")} ${veh.placa ? `Placa ${esc(veh.placa)}` : ""} ${veh.color ? `(${esc(veh.color)})` : ""}<br>` : ""}
            ${cond.transportista ? `Transportista: ${esc(cond.transportista)}${cond.transportista_rif ? ` (${esc(cond.transportista_rif)})` : ""}<br>` : ""}
            ${params.tipo_producto || params.peso_total ? `Carga: ${esc(params.tipo_producto || "")} ${params.peso_total ? `· Peso: ${esc(params.peso_total)}` : ""}` : ""}
          </p>` : ""}
        ${G.nota ? `<p class="pista">Nota: ${esc(G.nota)}</p>` : ""}
      </section>

      <section class="tarjeta">
        <h2 class="subtitulo">Artículos trasladados</h2>
        <div class="lista compacto">
          ${lineas.map((l) => `
            <div class="fila">
              <div>
                <strong>${esc(l.descripcion)}</strong>
                <span>${esc(cantidadTexto(l.cantidad_milli))} × ${usd(l.precio_usd)} · IVA ${(Number(l.alicuota_cent || 0) / 100).toFixed(0)}%</span>
              </div>
              <div class="monto">${usd(l.monto_usd)}<small>Bs. ${bs((l.monto_bs || 0) / 100)}</small></div>
            </div>
          `).join("")}
        </div>
        <div class="totales-resumen" style="margin-top:10px">
          <div class="tot"><span>Subtotal</span><span>${usd(G.subtotal_usd)} · Bs. ${bs((G.subtotal_bs || 0) / 100)}</span></div>
          <div class="tot"><span>IVA</span><span>${usd(G.iva_usd)} · Bs. ${bs((G.iva_bs || 0) / 100)}</span></div>
          <div class="tot grande"><span>Total traslado</span><span>${usd(G.total_usd)} · Bs. ${bs((G.total_bs || 0) / 100)}</span></div>
        </div>
      </section>

      <section class="tarjeta">
        <div class="dos-botones">
          <button type="button" class="boton" id="guia-pdf-local">📄 Descargar PDF</button>
          ${puedeAnular ? `<button type="button" class="boton rojo" id="guia-anular">⛔ Anular</button>` : ""}
        </div>
        <div id="guia-anular-box" style="display:none;margin-top:10px">
          <form id="f-anular-guia">
            ${campo("motivo", "Motivo de anulación *", "", "text", 'minlength="5" required placeholder="Mínimo 5 caracteres"')}
            ${ERROR}
            <button type="submit" class="boton rojo">Confirmar anulación</button>
          </form>
        </div>
      </section>
      ${navegacion("factura")}
    `;
    activar();

    $("#guia-pdf-local").addEventListener("click", async () => {
      try {
        const L = await cargarPdfLib();
        const bytes = await construirPdfGuiaDespacho(L, { guia: G, negocio: estado.negocio, esDemo });
        descargar(new Blob([bytes], { type: "application/pdf" }), nombrePdfGuiaDespacho(G, esDemo));
      } catch (e) {
        aviso(e.message);
      }
    });

    const btnImpPdf = $("#guia-pdf-imprenta");
    if (btnImpPdf) {
      btnImpPdf.addEventListener("click", async () => {
        try {
          const resp = await fetch(`/api/guias/${G.id}/imprenta-pdf?descarga=1`, { credentials: "same-origin" });
          if (!resp.ok) {
            const err = await resp.json().catch(() => ({}));
            throw new Error(err.error || "No se pudo descargar el PDF oficial de la Imprenta.");
          }
          const bytes = new Uint8Array(await resp.arrayBuffer());
          descargar(new Blob([bytes], { type: "application/pdf" }), nombrePdfGuiaDespacho(G, esDemo));
        } catch (e) {
          aviso(e.message);
        }
      });
    }

    const btnReintentar = $("#guia-reintentar-imp");
    if (btnReintentar) {
      btnReintentar.addEventListener("click", async () => {
        btnReintentar.disabled = true;
        try {
          const r = await api(`guias/${G.id}/imprenta-reintentar`, "POST", {});
          aviso(`Control asignado: ${r.guia?.control_fiscal || "OK"}`);
          await verGuia(estado, id);
        } catch (e) {
          aviso(e.message);
          await verGuia(estado, id);
        }
      });
    }

    const btnAnular = $("#guia-anular");
    if (btnAnular) {
      btnAnular.addEventListener("click", () => {
        const box = $("#guia-anular-box");
        box.style.display = box.style.display === "none" ? "block" : "none";
      });
      enviar($("#f-anular-guia"), async (datos) => {
        const r = await api(`guias/${G.id}/anular`, "POST", { motivo: datos.motivo });
        if (r.imprenta_anulacion && !r.imprenta_anulacion.ok && r.imprenta_anulacion.error) {
          aviso(`Anulada localmente. Aviso imprenta: ${r.imprenta_anulacion.error}`);
        } else {
          aviso("Guía anulada correctamente.");
        }
        await verGuia(estado, id);
      });
    }
  } catch (e) {
    raiz.innerHTML = `<header class="encabezado"><a class="icono" href="#/guias">←</a><h1>Error</h1><span class="vacio"></span></header><p class="error">${esc(e.message)}</p>${navegacion("factura")}`;
    activar();
  }
}
