// Pantalla de CONTINGENCIA SNAT/2026/00093 (Etapa 2 · v6.0.13)
// Registro de facturas/NC/ND emitidas por talonario físico impreso sin alterar contadores digitales.
import { $, raiz, esc, bs, usd, fechaLocal, api, aviso, campo, enviar, navegacion, activar, puede, ERROR } from "./comun.js?v=20270101v743";
import { aCantidadMilli, aCentavos, aTasaE8, calcular } from "./dinero.js?v=20270101v743";

const NOMBRE_TIPO = {
  FACTURA: "Factura",
  NOTA_CREDITO: "Nota de Crédito",
  NOTA_DEBITO: "Nota de Débito",
};

export async function vistaContingencia(estado) {
  const modo = estado.modo;
  const reg = estado.regimen || estado.negocio?.regimen || {};
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const tasaDef = estado.negocio?.tasa_bcv || "1";
  const puedeCrear = puede("caja") || puede("admin");
  const puedeAnular = puede("anular") || puede("admin");
  const esFormal = !(reg.cobraIva ?? reg.cobra_iva);
  const cobraIgtf = Boolean(reg.cobraIgtf ?? reg.cobra_igtf);

  const d = {
    cliente_id: "",
    lineas: [
      {
        tipo: "SERVICIO",
        descripcion: "",
        cantidad: "1",
        precio_usd: "1.00",
        alicuota_iva: esFormal ? 0 : 16,
        tipo_exencion: "EXENTA",
      },
    ],
  };

  const horaAhora = (() => {
    try {
      return new Intl.DateTimeFormat("en-GB", { timeZone: "America/Caracas", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
    } catch {
      return "12:00";
    }
  })();

  raiz.innerHTML = `
    <header class="encabezado">
      <a class="icono" href="#/inicio" aria-label="Volver al inicio">←</a>
      <h1>Contingencia SNAT/2026/00093</h1>
      <span class="insignia gris" id="cont-badge-pend">0 pend. PDF</span>
    </header>
    ${modo === "PRACTICA" ? `<div class="aviso-practica">🧪 MODO PRÁCTICA — Registros de contingencia de prueba</div>` : ""}
    <section class="tarjeta aviso-control">
      <strong>Uso exclusivo en contingencia (talonario físico impreso)</strong>
      <p class="pista" style="margin:4px 0 0">
        Si falló la electricidad o la conectividad, registra aquí el documento emitido en talonario físico preimpreso.
        No altera tus correlativos digitales y tienes hasta el día siguiente para remitir el PDF electrónico al cliente.
      </p>
    </section>

    ${
      puedeCrear
        ? `<section class="tarjeta">
            <h2 class="subtitulo">Registrar documento de talonario físico</h2>
            <form id="f-contingencia" novalidate>
              <div class="fila-dos-campos">
                <div class="campo">
                  <label for="tipo_documento">Tipo de documento</label>
                  <select id="tipo_documento" name="tipo_documento">
                    <option value="FACTURA">Factura</option>
                    <option value="NOTA_CREDITO">Nota de Crédito</option>
                    <option value="NOTA_DEBITO">Nota de Débito</option>
                  </select>
                </div>
                ${campo("tasa_bcv", "Tasa BCV *", tasaDef, "number", 'step="0.0001" min="0.0001" required')}
              </div>
              <div class="fila-dos-campos">
                ${campo("numero_talonario", "N.º documento talonario *", "", "text", 'placeholder="Ej.: 000125" required')}
                ${campo("control_talonario", "N.º de Control talonario *", "", "text", 'placeholder="Ej.: 00-000125" required')}
              </div>
              <div class="fila-dos-campos">
                ${campo("fecha_emision", "Fecha de emisión *", hoy, "date", `max="${esc(hoy)}" required`)}
                ${campo("hora_emision", "Hora (VET) *", horaAhora, "time", "required")}
              </div>
              <div class="campo">
                <label for="cont-buscar-cli">Buscar cliente registrado (opcional)</label>
                <input type="search" id="cont-buscar-cli" placeholder="Buscar cliente por nombre o RIF…">
                <div id="cont-sug-cli" class="lista compacto"></div>
              </div>
              <div class="fila-dos-campos">
                ${campo("cliente_rif", "RIF / Cédula cliente *", "", "text", 'placeholder="J-12345678-9 o V-12345678" required')}
                ${campo("cliente_nombre", "Nombre o razón social *", "", "text", "required")}
              </div>
              ${campo("motivo_contingencia", "Motivo de contingencia *", "Falla eléctrica / pérdida de conectividad", "text", 'minlength="5" required')}
              ${campo("observacion", "Observación adicional (opcional)")}

              <div class="reng-cab" style="margin-top:8px">
                <strong>Renglones del talonario</strong>
                <button type="button" class="boton chico contorno-azul" id="cont-add-linea">＋ Renglón</button>
              </div>
              <div id="cont-lineas"></div>

              ${
                cobraIgtf
                  ? `<label class="opcion" style="margin-top:8px">
                      <input type="checkbox" id="aplica_igtf" name="aplica_igtf" value="1">
                      <span>Cobró IGTF (3%) en divisas</span>
                    </label>
                    <div id="cont-igtf-box" style="display:none;margin-top:6px">
                      ${campo("igtf_base_usd", "Base cobrada en divisas USD (vacío = total)", "", "number", 'step="0.01" min="0"')}
                    </div>`
                  : ""
              }

              <div id="cont-totales" class="totales-resumen" style="margin-top:8px"></div>
              ${ERROR}
              <button type="submit" class="boton">Registrar documento de contingencia</button>
            </form>
          </section>`
        : ""
    }

    <section class="tarjeta">
      <h2 class="subtitulo">Documentos en contingencia</h2>
      <div class="filtros-barra">
        <input type="search" id="cont-q" placeholder="Buscar N.º talonario, control o cliente…" aria-label="Buscar documentos de contingencia">
        <input type="date" id="cont-desde" aria-label="Desde">
        <input type="date" id="cont-hasta" aria-label="Hasta">
      </div>
      <label class="opcion" style="margin:6px 0 10px">
        <input type="checkbox" id="cont-solo-pend">
        <span>Solo pendientes por envío de PDF</span>
      </label>
      <div id="cont-lista" class="lista"><p class="vacio">Cargando registros…</p></div>
    </section>
    ${navegacion("factura")}
  `;
  activar();

  const calcularPreview = () => {
    const box = $("#cont-totales");
    if (!box) return;
    try {
      const tasaE8 = aTasaE8($("#tasa_bcv")?.value || tasaDef) || 100_000_000;
      const items = d.lineas.map((l) => ({
        cantidad_milli: aCantidadMilli(l.cantidad) || 0,
        precio_usd: Math.max(0, aCentavos(l.precio_usd) || 0),
        alicuota_cent: (Number(l.alicuota_iva) || 0) * 100,
      }));
      if (!items.length || items.some((x) => x.cantidad_milli <= 0 || x.precio_usd <= 0)) {
        box.innerHTML = `<p class="pista">Completa los renglones para ver el cálculo exacto en USD y Bs.</p>`;
        return;
      }
      const aplicaIgtf = Boolean(cobraIgtf && $("#aplica_igtf")?.checked);
      const baseRaw = $("#igtf_base_usd")?.value?.trim();
      const baseUsd = aplicaIgtf && baseRaw ? aCentavos(baseRaw) : null;
      const calc = calcular(items, tasaE8, {
        aplica_igtf: aplicaIgtf,
        ...(baseUsd !== null && !Number.isNaN(baseUsd) && baseUsd > 0 ? { igtf_base_usd: baseUsd } : {}),
      });
      box.innerHTML = `
        <div class="tot"><span>Subtotal</span><span>${usd(calc.subtotal_usd)} · Bs. ${bs(calc.subtotal_bs / 100)}</span></div>
        <div class="tot"><span>IVA</span><span>${usd(calc.iva_usd)} · Bs. ${bs(calc.iva_bs / 100)}</span></div>
        ${calc.igtf_usd > 0 ? `<div class="tot"><span>IGTF (3%)</span><span>${usd(calc.igtf_usd)} · Bs. ${bs(calc.igtf_bs / 100)}</span></div>` : ""}
        <div class="tot grande"><span>Total talonario</span><span>${usd(calc.total_usd)} · Bs. ${bs(calc.total_bs / 100)}</span></div>
      `;
    } catch {
      box.innerHTML = "";
    }
  };

  const pintarLineas = () => {
    const cont = $("#cont-lineas");
    if (!cont) return;
    cont.innerHTML = d.lineas
      .map((l, i) => `
        <div class="reng" data-idx="${i}">
          <div class="reng-cab">
            <strong>Renglón #${i + 1}</strong>
            ${d.lineas.length > 1 ? `<button type="button" class="boton-mini rojo" data-del="${i}" aria-label="Quitar renglón ${i + 1}">✕</button>` : ""}
          </div>
          <input type="text" class="c-desc" value="${esc(l.descripcion)}" placeholder="Descripción del bien o servicio" aria-label="Descripción del bien o servicio del renglón ${i + 1}" required>
          <div class="reng-fila">
            <label>Tipo<select class="c-tipo">
              <option value="SERVICIO" ${l.tipo === "SERVICIO" ? "selected" : ""}>Servicio</option>
              <option value="PRODUCTO" ${l.tipo === "PRODUCTO" ? "selected" : ""}>Producto</option>
            </select></label>
            <label>Cant.<input type="number" step="0.001" min="0.001" class="c-cant" value="${esc(String(l.cantidad))}"></label>
            <label>USD<input type="number" step="0.01" min="0.01" class="c-precio" value="${esc(String(l.precio_usd))}"></label>
            ${
              esFormal
                ? `<label>IVA<input type="text" value="0% Exento" readonly></label>`
                : `<label>IVA<select class="c-iva">
                    <option value="16" ${Number(l.alicuota_iva) === 16 ? "selected" : ""}>16%</option>
                    <option value="8" ${Number(l.alicuota_iva) === 8 ? "selected" : ""}>8%</option>
                    <option value="31" ${Number(l.alicuota_iva) === 31 ? "selected" : ""}>31%</option>
                    <option value="0" ${Number(l.alicuota_iva) === 0 ? "selected" : ""}>0%</option>
                  </select></label>`
            }
          </div>
          ${
            Number(l.alicuota_iva) === 0
              ? `<div class="campo" style="margin-top:6px"><label>Condición 0%<select class="c-ex">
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
      el.querySelector(".c-desc").addEventListener("input", (e) => { d.lineas[i].descripcion = e.target.value; });
      el.querySelector(".c-tipo").addEventListener("change", (e) => { d.lineas[i].tipo = e.target.value; });
      el.querySelector(".c-cant").addEventListener("input", (e) => { d.lineas[i].cantidad = e.target.value; calcularPreview(); });
      el.querySelector(".c-precio").addEventListener("input", (e) => { d.lineas[i].precio_usd = e.target.value; calcularPreview(); });
      const selIva = el.querySelector(".c-iva");
      if (selIva) {
        selIva.addEventListener("change", (e) => {
          d.lineas[i].alicuota_iva = Number(e.target.value);
          pintarLineas();
        });
      }
      const selEx = el.querySelector(".c-ex");
      if (selEx) selEx.addEventListener("change", (e) => { d.lineas[i].tipo_exencion = e.target.value; });
    });
    calcularPreview();
  };

  if (puedeCrear) {
    pintarLineas();
    $("#cont-add-linea").addEventListener("click", () => {
      d.lineas.push({
        tipo: "SERVICIO",
        descripcion: "",
        cantidad: "1",
        precio_usd: "1.00",
        alicuota_iva: esFormal ? 0 : 16,
        tipo_exencion: "EXENTA",
      });
      pintarLineas();
    });
    $("#tasa_bcv").addEventListener("input", calcularPreview);
    if (cobraIgtf) {
      $("#aplica_igtf").addEventListener("change", (e) => {
        $("#cont-igtf-box").style.display = e.target.checked ? "block" : "none";
        calcularPreview();
      });
      $("#igtf_base_usd").addEventListener("input", calcularPreview);
    }

    let tCli = 0;
    $("#cont-buscar-cli").addEventListener("input", (e) => {
      clearTimeout(tCli);
      const q = e.target.value.trim();
      const sug = $("#cont-sug-cli");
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
              $("#cliente_rif").value = c.rif_cedula || "";
              $("#cliente_nombre").value = c.nombre_apellido || "";
              sug.innerHTML = "";
            })
          );
        } catch {}
      }, 200);
    });
    ["#cliente_rif", "#cliente_nombre"].forEach((s) =>
      $(s).addEventListener("input", () => { d.cliente_id = ""; })
    );

    enviar($("#f-contingencia"), async (datos) => {
      const cuerpo = {
        tipo_documento: datos.tipo_documento,
        numero_talonario: datos.numero_talonario,
        control_talonario: datos.control_talonario,
        fecha_emision: datos.fecha_emision,
        hora_emision: datos.hora_emision,
        motivo_contingencia: datos.motivo_contingencia,
        observacion: datos.observacion || "",
        tasa_bcv: datos.tasa_bcv,
        ...(d.cliente_id
          ? { cliente_id: Number(d.cliente_id) }
          : { cliente_rif: datos.cliente_rif, cliente_nombre: datos.cliente_nombre }),
        ...(cobraIgtf
          ? {
              aplica_igtf: $("#aplica_igtf")?.checked === true,
              ...(datos.igtf_base_usd ? { igtf_base_usd: datos.igtf_base_usd } : {}),
            }
          : {}),
        lineas: d.lineas.map((l) => ({
          tipo: l.tipo,
          descripcion: l.descripcion,
          cantidad: l.cantidad,
          precio_usd: l.precio_usd,
          alicuota_iva: l.alicuota_iva,
          tipo_exencion: l.tipo_exencion,
        })),
      };
      await api("contingencia", "POST", cuerpo);
      aviso("Documento de contingencia registrado.");
      await vistaContingencia(estado);
    });
  }

  const cargarListado = async () => {
    const qs = new URLSearchParams();
    const q = ($("#cont-q")?.value || "").trim();
    const desde = ($("#cont-desde")?.value || "").trim();
    const hasta = ($("#cont-hasta")?.value || "").trim();
    const pend = $("#cont-solo-pend")?.checked;
    if (q) qs.set("q", q);
    if (desde) qs.set("desde", desde);
    if (hasta) qs.set("hasta", hasta);
    if (pend) qs.set("pendiente_pdf", "1");
    const box = $("#cont-lista");
    if (!box) return;
    try {
      const r = await api(`contingencia${qs.toString() ? `?${qs}` : ""}`);
      const pendN = Number(r.pendientes_pdf ?? 0);
      const badge = $("#cont-badge-pend");
      if (badge) {
        badge.textContent = `${pendN} pend. PDF`;
        badge.className = `insignia ${pendN > 0 ? "ambar" : "verde"}`;
      }
      const docs = r.documentos || [];
      if (!docs.length) {
        box.innerHTML = `<p class="vacio">No hay documentos de contingencia para este filtro.</p>`;
        return;
      }
      box.innerHTML = docs
        .map((doc) => {
          const anulado = doc.estado === "ANULADO";
          const pdfEnviado = doc.pdf_envio_estado === "ENVIADO";
          const insPdf = anulado
            ? `<span class="insignia rojo">Anulado</span>`
            : pdfEnviado
              ? `<span class="insignia verde">✅ PDF enviado</span>`
              : doc.pdf_vencido
                ? `<span class="insignia rojo">⚠️ Plazo vencido (límite ${esc(doc.pdf_fecha_limite)})</span>`
                : `<span class="insignia ambar">⏳ PDF pendiente (hasta ${esc(doc.pdf_fecha_limite)})</span>`;
          return `
            <div class="fila ${anulado ? "apagado" : ""}" style="flex-direction:column;align-items:stretch;gap:6px">
              <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start">
                <div class="fila-detalle">
                  <strong>${esc(NOMBRE_TIPO[doc.tipo_documento] || doc.tipo_documento)} · Tal. ${esc(doc.numero_talonario)}</strong>
                  <span>Ctl: ${esc(doc.control_talonario)} · ${esc(doc.fecha_emision)} ${esc(doc.hora_emision || "")}</span>
                  <span>${esc(doc.cliente_nombre)} (${esc(doc.cliente_rif)})</span>
                  <span class="pista">${esc(doc.motivo_contingencia)}${doc.pdf_enviado_en ? ` · PDF enviado: ${esc(fechaLocal(doc.pdf_enviado_en))}` : ""}</span>
                </div>
                <div class="monto">${usd(doc.total_usd)}<small>Bs. ${bs((doc.total_bs || 0) / 100)}</small></div>
              </div>
              <div class="fila-badges">${insPdf}</div>
              ${
                !anulado
                  ? `<div class="dos-botones">
                      ${!pdfEnviado && puedeCrear ? `<button type="button" class="boton chico verde" data-cont-enviar="${doc.id}">📤 Marcar PDF enviado</button>` : ""}
                      ${puedeAnular ? `<button type="button" class="boton chico rojo" data-cont-anular="${doc.id}">⛔ Anular</button>` : ""}
                    </div>
                    ${puedeAnular ? `<form class="tarjeta" data-cont-anular-form="${doc.id}" hidden style="margin-top:6px">
                      ${campo(`mot_cont_${doc.id}`, "Motivo de anulación (mínimo 5 letras)", "", "text", 'required minlength="5" maxlength="200"')}
                      ${ERROR}<button class="boton chico rojo" type="submit">Confirmar anulación</button>
                    </form>` : ""}`
                  : ""
              }
            </div>
          `;
        })
        .join("");

      box.querySelectorAll("[data-cont-enviar]").forEach((b) =>
        b.addEventListener("click", async () => {
          try {
            await api(`contingencia/${b.dataset.contEnviar}/marcar-pdf-enviado`, "POST", { referencia: "Enviado al cliente" });
            aviso("PDF marcado como enviado.");
            await cargarListado();
          } catch (e) {
            aviso(e.message);
          }
        })
      );
      box.querySelectorAll("[data-cont-anular]").forEach((b) =>
        b.addEventListener("click", () => {
          const f = box.querySelector(`[data-cont-anular-form="${b.dataset.contAnular}"]`);
          if (f) { f.hidden = !f.hidden; if (!f.hidden) f.querySelector("input")?.focus(); }
        })
      );
      box.querySelectorAll("[data-cont-anular-form]").forEach((f) => {
        const contId = f.dataset.contAnularForm;
        enviar(f, async (v) => {
          await api(`contingencia/${contId}/anular`, "POST", { motivo: v[`mot_cont_${contId}`] });
          aviso("Registro de contingencia anulado.");
          await cargarListado();
        });
      });
    } catch (e) {
      box.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    }
  };

  let tBus = 0;
  $("#cont-q").addEventListener("input", () => {
    clearTimeout(tBus);
    tBus = setTimeout(cargarListado, 200);
  });
  ["#cont-desde", "#cont-hasta", "#cont-solo-pend"].forEach((sel) =>
    $(sel).addEventListener("change", cargarListado)
  );
  await cargarListado();
}
