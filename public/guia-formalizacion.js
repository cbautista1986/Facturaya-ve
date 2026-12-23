/**
 * Lógica interactiva de la Guía de Formalización para Emprendedores (CSP-safe).
 * Sin scripts en línea y sin dependencias externas.
 */
(() => {
  "use strict";

  const CLAVE_CHECK = "facturaya_guia_formalizacion_check_v1";

  /* ── 1. Lista de arranque con persistencia local ── */
  const checklist = document.getElementById("checklist-arranque");
  const progresoTxt = document.getElementById("check-progreso");
  const progresoBarra = document.getElementById("check-barra");
  const btnReiniciar = document.getElementById("check-reiniciar");

  function cargarChecks() {
    try {
      const raw = localStorage.getItem(CLAVE_CHECK);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  function guardarChecks(mapa) {
    try {
      localStorage.setItem(CLAVE_CHECK, JSON.stringify(mapa));
    } catch {
      // Silencioso si el navegador bloquea almacenamiento local.
    }
  }

  function actualizarProgresoCheck() {
    if (!checklist) return;
    const items = Array.from(checklist.querySelectorAll(".check-item"));
    let hechos = 0;
    items.forEach((li) => {
      const input = li.querySelector('input[type="checkbox"]');
      const marcado = Boolean(input && input.checked);
      li.classList.toggle("completado", marcado);
      if (marcado) hechos += 1;
    });
    const total = items.length;
    const pct = total > 0 ? Math.round((hechos / total) * 100) : 0;
    if (progresoTxt) {
      progresoTxt.textContent = `${hechos} de ${total} pasos completados (${pct}%)`;
    }
    if (progresoBarra) {
      progresoBarra.style.width = `${pct}%`;
    }
  }

  if (checklist) {
    const estado = cargarChecks();
    checklist.querySelectorAll(".check-item").forEach((li) => {
      const id = li.dataset.checkId;
      const input = li.querySelector('input[type="checkbox"]');
      if (!input || !id) return;
      input.checked = Boolean(estado[id]);
      input.addEventListener("change", () => {
        const actual = cargarChecks();
        actual[id] = input.checked;
        guardarChecks(actual);
        actualizarProgresoCheck();
      });
    });
    actualizarProgresoCheck();
  }

  if (btnReiniciar && checklist) {
    btnReiniciar.addEventListener("click", () => {
      checklist.querySelectorAll('input[type="checkbox"]').forEach((input) => {
        input.checked = false;
      });
      guardarChecks({});
      actualizarProgresoCheck();
    });
  }

  /* ── 2. Selector interactivo de los 3 regímenes ── */
  const REGIMENES = {
    FORMAL: {
      titulo: "Contribuyente Formal (el más simple)",
      resumen: "Personas o negocios que realizan exclusivamente actividades exentas de IVA según la ley, por ejemplo médicos, odontólogos u otros servicios exentos.",
      cobra: "No cobra IVA (16%, 8%, 31%) ni IGTF 3%. Tampoco aprovecha crédito fiscal en sus compras.",
      leyenda: "Sus facturas deben llevar la leyenda obligatoria: «CONTRIBUYENTE FORMAL · SIN DERECHO A CRÉDITO FISCAL».",
      ejemplo: "Una consulta de $40 se factura por $40 (convertidos a Bolívares a tasa BCV), sin sumar IVA ni IGTF.",
      plazo: "Su ventana para anulación directa (cuando no hay pagos) es el mes en curso. Lleva una Relación de Ventas ordenada.",
      sistema: "En FacturaYa solo ves precios limpios sin casillas de IVA ni IGTF que te confundan, y obtienes tu Relación de Ventas lista para la alcaldía."
    },
    ORDINARIO: {
      titulo: "Contribuyente Ordinario (el más común)",
      resumen: "Tiendas, ferreterías, restaurantes, talleres, consultoras y profesionales que venden bienes o servicios gravados con IVA.",
      cobra: "Actúas como puente: cobras IVA al vender (16%, 8% o 31%) y descuentas el IVA pagado en tus compras y gastos fiscales. No cobras IGTF 3% ni retienes IVA.",
      leyenda: "Separa correctamente tus ventas gravadas, exentas, exoneradas y no sujetas en tus facturas y libros.",
      ejemplo: "Vendes una camisa en $10 + $1,60 de IVA ($11,60). Si pagaste $0,80 de IVA en mercancía, al cerrar el mes solo debes $0,80 al SENIAT ($1,60 menos $0,80).",
      plazo: "Cierra por mes completo. Sí puede practicar retención de ISLR a proveedores cuando aplica según el Decreto 1.808.",
      sistema: "FacturaYa calcula tu IVA al centavo, bloquea cobros indebidos de IGTF, prepara tus retenciones de ISLR y arma tu Libro de Ventas y de Compras."
    },
    ESPECIAL: {
      titulo: "Contribuyente Especial / SPE (el más estricto)",
      resumen: "Empresas o comercios designados expresamente por el SENIAT por su volumen de operación (SNAT/2026/00099, G.O. 43.485 · vigente 01/11/2026; excluye durante sus primeros 3 años a emprendimientos en el RNE).",
      cobra: "Hace todo lo de un Ordinario y suma tres deberes clave: cobrar IGTF 3% en pagos en divisas (total o parcial), retener IVA (75% o 100%) y operar por quincenas.",
      leyenda: "Las retenciones de IVA se rigen por la vigente SNAT/2025/000054 (G.O. 43.171), que derogó la antigua SNAT/2015/0049.",
      ejemplo: "En una venta de $100 + $16 de IVA ($116) cobrada totalmente en efectivo USD, se agrega $3,48 de IGTF 3%. Si paga $50 en divisas y $66 en Bs, el 3% solo aplica a los $50 ($1,50).",
      plazo: "Sus cierres, retenciones de IVA, declaraciones de IGTF y ventana para anulación directa son quincenales (días 1–15 y 16–fin de mes).",
      sistema: "FacturaYa controla el IGTF parcial en pagos mixtos, emite comprobantes IVA/ISLR numerados, protege las quincenas cerradas y exporta TXT IVA (16 columnas) y XML ISLR."
    }
  };

  const panelRegimen = document.getElementById("regimen-detalle");
  const btnsRegimen = Array.from(document.querySelectorAll(".seg-btn[data-regimen]"));

  function renderRegimen(clave) {
    const d = REGIMENES[clave] || REGIMENES.FORMAL;
    btnsRegimen.forEach((b) => {
      b.setAttribute("aria-selected", String(b.dataset.regimen === clave));
    });
    if (!panelRegimen) return;
    panelRegimen.replaceChildren();

    const h3 = document.createElement("h3");
    h3.textContent = d.titulo;
    panelRegimen.appendChild(h3);

    const pResumen = document.createElement("p");
    pResumen.style.margin = "0";
    pResumen.textContent = d.resumen;
    panelRegimen.appendChild(pResumen);

    const grid = document.createElement("div");
    grid.className = "regimen-grid";

    const bloques = [
      ["Cómo funciona con los impuestos", d.cobra],
      ["Regla legal clave", d.leyenda],
      ["Ejemplo en la vida real", d.ejemplo],
      ["Plazos y cierres", d.plazo]
    ];
    bloques.forEach(([tit, txt]) => {
      const box = document.createElement("div");
      box.className = "mini-bloque";
      const h4 = document.createElement("h4");
      h4.textContent = tit;
      const p = document.createElement("p");
      p.textContent = txt;
      box.append(h4, p);
      grid.appendChild(box);
    });
    panelRegimen.appendChild(grid);

    const tip = document.createElement("p");
    tip.style.margin = "14px 0 0";
    tip.style.fontSize = "0.9rem";
    tip.style.color = "#006874";
    tip.style.fontWeight = "600";
    tip.textContent = `En FacturaYa: ${d.sistema}`;
    panelRegimen.appendChild(tip);
  }

  if (btnsRegimen.length && panelRegimen) {
    btnsRegimen.forEach((btn) => {
      btn.addEventListener("click", () => renderRegimen(btn.dataset.regimen));
    });
    renderRegimen("FORMAL");
  }

  /* ── 3. Simulador de pago mixto (enteros en centavos) ── */
  const simBase = document.getElementById("sim-base");
  const simDivisas = document.getElementById("sim-divisas");
  const simRegimen = document.getElementById("sim-regimen");
  const elSubIva = document.getElementById("sim-sub-iva");
  const elIgtfBase = document.getElementById("sim-igtf-base");
  const elIgtfVal = document.getElementById("sim-igtf-val");
  const elTotal = document.getElementById("sim-total");

  function fmtUsd(cent) {
    const neg = cent < 0 ? "-" : "";
    const abs = Math.abs(cent);
    const ent = Math.floor(abs / 100);
    const dec = String(abs % 100).padStart(2, "0");
    return `${neg}$${ent.toLocaleString("es-VE")},${dec}`;
  }

  function actualizarSimulador() {
    if (!simBase || !simDivisas || !simRegimen) return;
    const baseNum = Math.max(0, Number(simBase.value) || 0);
    const baseCent = Math.round(baseNum * 100);
    const regimen = simRegimen.value;
    const ivaCent = regimen === "FORMAL" ? 0 : Math.round((baseCent * 16) / 100);
    const subIvaCent = baseCent + ivaCent;

    const divNum = Math.max(0, Number(simDivisas.value) || 0);
    const divCentDeseado = Math.round(divNum * 100);
    const baseIgtfCent = regimen === "ESPECIAL" ? Math.min(divCentDeseado, subIvaCent) : 0;
    const igtfCent = regimen === "ESPECIAL" ? Math.round((baseIgtfCent * 3) / 100) : 0;
    const totalCent = subIvaCent + igtfCent;

    if (elSubIva) elSubIva.textContent = fmtUsd(subIvaCent);
    if (elIgtfBase) elIgtfBase.textContent = fmtUsd(baseIgtfCent);
    if (elIgtfVal) elIgtfVal.textContent = fmtUsd(igtfCent);
    if (elTotal) elTotal.textContent = fmtUsd(totalCent);
  }

  if (simBase && simDivisas && simRegimen) {
    [simBase, simDivisas, simRegimen].forEach((el) => {
      el.addEventListener("input", actualizarSimulador);
      el.addEventListener("change", actualizarSimulador);
    });
    actualizarSimulador();
  }

  /* ── 4. Asistente interactivo Anular vs Nota de Crédito ── */
  const wizEstado = { pago: "NO", periodo: "ABIERTO", regimen: "ORDINARIO" };
  const wizBtns = Array.from(document.querySelectorAll(".wiz-btn[data-wiz]"));
  const wizVeredicto = document.getElementById("wiz-veredicto");

  function renderWizard() {
    if (!wizVeredicto) return;
    wizBtns.forEach((b) => {
      const k = b.dataset.wiz;
      const v = b.dataset.val;
      b.setAttribute("aria-pressed", String(wizEstado[k] === v));
    });

    const esEsp = wizEstado.regimen === "ESPECIAL";
    const enMisma = esEsp ? "a la misma quincena fiscal abierta" : "al mismo mes fiscal abierto";
    const deCerrada = esEsp ? "de una quincena fiscal ya cerrada" : "de un mes fiscal ya cerrado";
    const aCerrada = esEsp ? "a una quincena fiscal ya cerrada" : "a un mes fiscal ya cerrado";
    let clase = "nc";
    let titulo = "";
    let explicacion = "";
    let detalle = "";

    if (wizEstado.pago === "NO" && wizEstado.periodo === "ABIERTO") {
      clase = "ok";
      titulo = "Caso 1: Puedes anular directamente (si tu medio lo permite)";
      explicacion = `No hay pagos ni retenciones y la factura pertenece ${enMisma}. Si aún no fue contabilizada por el cliente ni cerrada en máquina fiscal o imprenta, márcala como «Anulada» indicando el motivo.`;
      detalle = "Conserva siempre el original y copias sin tachaduras (Art. 36 SNAT/2011/0071). En el Libro de Ventas queda en Bs. 0,00 para no dejar saltos. Si ya no admite anulación directa, emite una Nota de Crédito total.";
    } else if (wizEstado.pago === "SI" && wizEstado.periodo === "ABIERTO") {
      clase = "nc";
      titulo = "Caso 2: Emite una Nota de Crédito total + devolución del dinero";
      explicacion = `Aunque sigues ${esEsp ? "en la misma quincena fiscal" : "en el mismo mes fiscal"}, ya ocurrió un pago, abono o retención. Lo legal y contablemente limpio es emitir una Nota de Crédito vinculada a la factura original y reintegrar el dinero con soporte bancario.`;
      detalle = esEsp
        ? "Como Contribuyente Especial (SPE), si hubo IGTF 3% y aún no ha sido enterado en esta quincena, revisa el soporte de devolución con tu contador antes de declarar. Si ya se enteró, el reintegro formal al Tesoro Nacional se tramita aparte según el COT."
        : "Si tu cliente te retuvo IVA dentro de la misma quincena y aún no lo ha enterado al SENIAT, puede ajustar la retención conforme al Art. 11 de la SNAT/2025/000054.";
    } else if (wizEstado.pago === "NO" && wizEstado.periodo === "CERRADO") {
      clase = "nc";
      titulo = "Caso 3: Prohibido anular — emite Nota de Crédito total con fecha actual";
      explicacion = `La factura pertenece ${aCerrada}. No puedes anularla ni pedirla de vuelta para romperla, ni debes hacer una Declaración Sustitutiva para bajar impuestos (LIVA Art. 50).`;
      detalle = "Emite una Nota de Crédito total con fecha de hoy referenciando el número, fecha, control y monto de la factura original. Esta descuenta el débito fiscal en el período en curso (LIVA Art. 36).";
    } else {
      clase = "nc";
      titulo = "Caso 4: Prohibido anular — Nota de Crédito total + devolución + trámite aparte";
      explicacion = `Al haber pago y tratarse ${deCerrada}, corresponde emitir una Nota de Crédito total con fecha actual y devolver el monto neto cobrado.`;
      detalle = "Los impuestos ya enterados (retenciones de IVA según SNAT/2025/000054 Art. 11, ISLR según Decreto 1.808 o IGTF 3% según SNAT/2022/000013) no se borran del período pasado: tu contador gestiona su aprovechamiento o solicitud formal de reintegro ante el SENIAT.";
    }

    wizVeredicto.className = `wiz-veredicto ${clase}`;
    wizVeredicto.replaceChildren();
    const pTit = document.createElement("p");
    pTit.className = "wiz-veredicto-tit";
    pTit.textContent = titulo;
    const pExp = document.createElement("p");
    pExp.textContent = explicacion;
    const pDet = document.createElement("p");
    pDet.style.fontSize = "0.87rem";
    pDet.style.color = "#4C5B64";
    pDet.textContent = detalle;
    wizVeredicto.append(pTit, pExp, pDet);
  }

  if (wizBtns.length && wizVeredicto) {
    wizBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        wizEstado[btn.dataset.wiz] = btn.dataset.val;
        renderWizard();
      });
    });
    renderWizard();
  }

  /* ── 5. Buscador rápido por capítulos ── */
  const buscador = document.getElementById("buscador-guia");
  const buscadorEstado = document.getElementById("buscador-estado");
  const capitulos = Array.from(document.querySelectorAll(".capitulo"));

  function normalizar(texto) {
    return String(texto || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
  }

  if (buscador && capitulos.length) {
    buscador.addEventListener("input", () => {
      const q = normalizar(buscador.value.trim());
      if (!q) {
        capitulos.forEach((c) => { c.hidden = false; });
        if (buscadorEstado) buscadorEstado.textContent = "";
        return;
      }
      let visibles = 0;
      capitulos.forEach((c) => {
        const coincide = normalizar(c.textContent).includes(q);
        c.hidden = !coincide;
        if (coincide) visibles += 1;
      });
      if (buscadorEstado) {
        buscadorEstado.textContent = visibles === 0
          ? "No se encontraron capítulos con esa búsqueda."
          : `${visibles} de ${capitulos.length} capítulos coinciden.`;
      }
    });
  }

  /* ── 6. Resaltar capítulo activo en el índice ── */
  const enlacesToc = Array.from(document.querySelectorAll("#toc-lista a"));
  if ("IntersectionObserver" in window && enlacesToc.length && capitulos.length) {
    const mapaEnlaces = new Map(enlacesToc.map((a) => [a.getAttribute("href"), a]));
    const obs = new IntersectionObserver(
      (entradas) => {
        entradas.forEach((ent) => {
          if (!ent.isIntersecting) return;
          const href = `#${ent.target.id}`;
          enlacesToc.forEach((a) => a.classList.remove("activo"));
          const activo = mapaEnlaces.get(href);
          if (activo) activo.classList.add("activo");
        });
      },
      { rootMargin: "-20% 0px -65% 0px", threshold: 0 }
    );
    capitulos.forEach((c) => obs.observe(c));
  }

  /* ── 7. Botón de impresión ── */
  const btnImprimir = document.getElementById("btn-imprimir");
  if (btnImprimir) {
    btnImprimir.addEventListener("click", () => {
      capitulos.forEach((c) => { c.hidden = false; });
      window.print();
    });
  }
})();
