// Submódulo UI de suscripciones SaaS, cortesía ($0,00) y límite de usuarios por empresa (v7.0.0).
// Extraído de public/inquilinos.js para mantener el panel multi-inquilino más ligero y mantenible.
import { esc, bs, usd, api, aviso } from "./comun.js?v=20261225v721";

export function renderCajaSuscripcionEmpresa(inq, periodoActual) {
  const fechaAlta = String(inq.fecha_alta || inq.creado_en || "").slice(0, 10) || "—";
  const promoCent = Number(inq.precio_promo_usd_cent ?? 500);
  const regCent = Number(inq.precio_regular_usd_cent ?? 1000);
  const promoUsd = (promoCent / 100).toFixed(2);
  const regUsd = (regCent / 100).toFixed(2);
  const mesesPromo = Number(inq.meses_promo ?? 3);
  const limiteUsuarios = Math.max(1, Math.min(30, Number(inq.limite_usuarios ?? 5) || 5));
  const autoDia1 = Number(inq.cobro_auto_dia1 ?? 0) === 1;
  const cobroMes = inq.cobro_mes_actual || null;
  const proy = inq.proyeccion_mes || null;
  const esCortesia = Boolean(proy?.cortesia || (regCent === 0 && (mesesPromo === 0 || promoCent === 0)));
  const facNumTxt = cobroMes?.numero_factura ? String(cobroMes.numero_factura).padStart(8, "0") : "";

  const badgeCobro = cobroMes
    ? cobroMes.estado === "PAGADO"
      ? `<span class="insignia verde">✅ Pagado (${esc(periodoActual)})</span>`
      : `<span class="insignia ambar">📨 Facturado #${esc(facNumTxt)} · Pendiente</span>`
    : esCortesia
      ? `<span class="insignia azul">🎁 Cortesía / Piloto ($0,00)</span>`
      : `<span class="insignia gris">⏳ Sin facturar (${esc(periodoActual)})</span>`;

  const etapaTxt = esCortesia
    ? `Cortesía / Piloto · USD 0,00`
    : proy
      ? proy.es_promo
        ? proy.mes_promo_num === 0
          ? `Prorrateo inicial USD ${promoUsd} (no consume promo)${proy.prorrateado ? ` · ${proy.dias_cobrados}/${proy.dias_mes}d` : ""}`
          : `Promo USD ${promoUsd} (Mes ${proy.mes_promo_num ?? proy.indice_mes}/${mesesPromo})${proy.prorrateado ? ` · Prorrateo ${proy.dias_cobrados}/${proy.dias_mes}d` : ""}`
        : `Regular USD ${regUsd} (Mes ${proy.indice_mes})`
      : `Promo USD ${promoUsd} (${mesesPromo}m) → Regular USD ${regUsd}`;

  return `<div class="saas-caja">
    <div class="saas-cab">
      <span class="etiqueta" style="margin:0">💳 SUSCRIPCIÓN SAAS</span>
      ${badgeCobro}
    </div>
    <div class="saas-meta">
      📅 Fecha de alta: <b>${esc(fechaAlta)}</b> · Tarifa: <b>${esc(etapaTxt)}</b> · Tope: <b>${limiteUsuarios} usuario(s)</b><br>
      ${cobroMes
        ? `🧾 Factura <b>#${esc(facNumTxt)}</b> · Total: <b>${usd(cobroMes.total_usd_cent)}</b> (<b>Bs. ${bs(cobroMes.total_bs_cent / 100)}</b>) · Correo: <b>${cobroMes.correo_enviado ? "Enviado ✅" : "Pendiente"}</b>${cobroMes.estado === "PAGADO" && cobroMes.referencia_pago ? ` · Ref: <b>${esc(cobroMes.referencia_pago)}</b>` : ""}`
        : esCortesia
          ? `🎁 Empresa en plan de cortesía / piloto ($0,00). No se emitirá factura ni cobro automático.`
          : proy
            ? `💵 Estimado ${esc(periodoActual)}: <b>${usd(proy.total_usd_cent)}</b> (<b>Bs. ${bs(proy.total_bs_cent / 100)}</b> a tasa BCV, IVA incl.)`
            : `⚠️ Define o sincroniza la tasa BCV en tu empresa principal para calcular en Bolívares.`}
    </div>
    <label class="saas-switch">
      <input type="checkbox" data-auto-dia1="${esc(inq.codigo)}" ${autoDia1 ? "checked" : ""}>
      <span>Cobro automático día 1 del mes <small class="suave">(nunca suspende)</small></span>
    </label>
    <div class="dos-botones" style="margin-top:6px">
      ${!cobroMes
        ? `<button type="button" class="boton chico azul" data-preview-cobro="${esc(inq.codigo)}"${esCortesia ? " disabled title=\"Plan de cortesía $0,00\"" : ""}>${esCortesia ? "🎁 Plan cortesía ($0,00)" : "📧 Facturar y cobrar mes"}</button>`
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
      <summary style="cursor:pointer;font-size:12.5px;font-weight:600;color:var(--azul)">⚙️ Editar fecha, tarifas ($${esc(promoUsd)} / $${esc(regUsd)}) y usuarios (${limiteUsuarios})</summary>
      <form data-suscripcion-form="${esc(inq.codigo)}" style="margin-top:8px">
        <div class="dos-botones">
          <div><label>Fecha de alta</label><input type="date" name="fecha_alta" value="${esc(fechaAlta)}" required></div>
          <div><label>Meses promo</label><input type="number" name="meses_promo" min="0" max="120" value="${mesesPromo}" required></div>
        </div>
        <div class="dos-botones">
          <div><label>Promo USD (IVA incl.)</label><input type="number" name="precio_promo_usd" min="0" max="999" step="0.01" value="${esc(promoUsd)}" required></div>
          <div><label>Regular USD (IVA incl.)</label><input type="number" name="precio_regular_usd" min="0" max="999" step="0.01" value="${esc(regUsd)}" required></div>
        </div>
        <div style="margin-top:6px">
          <label>Límite de usuarios (1–30)</label>
          <input type="number" name="limite_usuarios" min="1" max="30" step="1" value="${limiteUsuarios}" required>
        </div>
        <p class="pista" style="margin:4px 0">Usa <b>0</b> en ambas tarifas para cuentas de cortesía o piloto. Si el alta fue después del día 1, ese mes parcial no consume mes promocional.</p>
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
        <div><label>Total USD (IVA incl., opcional)</label><input type="text" name="monto_usd" inputmode="decimal" placeholder="${esCortesia ? "Monto manual" : `Auto (${esc(proy?.es_promo ? promoUsd : regUsd)})`}"></div>
      </div>
      <p class="pista" style="margin:4px 0">Crea un <b>BORRADOR</b> en tu empresa principal (desglosa base + IVA 16% exacto; $5 = $4,31 + $0,69 · $10 = $8,62 + $1,38). Nunca emite solo.</p>
      <div class="dos-botones" style="margin-top:6px">
        <button type="submit" class="boton chico verde">✅ Crear borrador y abrir</button>
        <button type="button" class="boton chico contorno" data-cerrar-borrador-fac="${esc(inq.codigo)}">Cancelar</button>
      </div>
    </form>
  </div>`;
}

export function enlazarEventosSuscripcion(cont, { periodoActual, recargarEmpresas }) {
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

  cont.querySelectorAll("[data-suscripcion-form]").forEach((f) => {
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const cod = f.dataset.suscripcionForm;
      const fd = new FormData(f);
      try {
        await api(`inquilinos/${encodeURIComponent(cod)}/suscripcion`, "PUT", {
          fecha_alta: String(fd.get("fecha_alta") || ""),
          meses_promo: Number(fd.get("meses_promo") || 0),
          precio_promo_usd: Number(fd.get("precio_promo_usd") ?? 0),
          precio_regular_usd: Number(fd.get("precio_regular_usd") ?? 0),
          limite_usuarios: Number(fd.get("limite_usuarios") || 5),
        });
        aviso(`Condiciones SaaS actualizadas para ${cod} ✅`);
        await recargarEmpresas();
      } catch (e) {
        aviso(e.message);
      }
    });
  });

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
        if (prev.cortesia || cal?.cortesia) {
          caja.innerHTML = `<div class="saas-preview"><div class="etiqueta">🎁 PLAN CORTESÍA / PILOTO</div><p class="saas-meta">Esta empresa tiene tarifa USD 0,00 para ${esc(cal?.periodo_ym || periodoActual)}. No se emitirá factura ni cobro.</p></div>`;
          caja.hidden = false;
          return;
        }
        const metodosHtml = (prev.metodos || []).length
          ? prev.metodos.map((m) => `<div><b>${esc(m.etiqueta)}:</b> ${esc(m.lineas.join(" · "))}</div>`).join("")
          : `<div class="suave">⚠️ Aún no tienes Pago Móvil ni Binance activos en tu empresa principal (Pagos → Mis datos).</div>`;
        caja.innerHTML = `<div class="saas-preview">
          <div class="etiqueta" style="margin-bottom:6px">📧 VISTA PREVIA DE FACTURA Y COBRO (${esc(cal.periodo_ym)})</div>
          <div class="saas-preview-row"><span>Concepto</span><b>${esc(cal.concepto)}</b></div>
          <div class="saas-preview-row"><span>Tasa BCV</span><b>Bs. ${bs(prev.tasa_bcv)} / USD</b></div>
          <div class="saas-preview-row"><span>Base imponible</span><b>${usd(cal.subtotal_usd_cent)}</b></div>
          <div class="saas-preview-row"><span>IVA incluido</span><b>${usd(cal.iva_usd_cent)}</b></div>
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
            await recargarEmpresas();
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

  cont.querySelectorAll("[data-reenviar-cobro]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cod = btn.dataset.reenviarCobro;
      btn.disabled = true;
      try {
        const res = await api(`inquilinos/${encodeURIComponent(cod)}/cobrar`, "POST", { periodo_ym: periodoActual, reenviar_correo: true });
        aviso(res.correo?.enviado ? `Factura reenviada al correo de ${cod} ✅` : `No se pudo reenviar el correo: ${res.correo?.motivo || "error"}`);
        await recargarEmpresas();
      } catch (e) {
        aviso(e.message);
      } finally {
        btn.disabled = false;
      }
    });
  });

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
        await recargarEmpresas();
      } catch (e) {
        aviso(e.message);
      }
    });
  });
}
