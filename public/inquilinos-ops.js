// Subvistas operativas Súper Admin: Despliegues/Builds + Modo Mantenimiento + Mantenimiento Nocturno.
// Extraído de public/inquilinos.js en v7.1.0 sin cambios de comportamiento.
import { $, raiz, esc, fechaLocal, api, aviso, campo, enviar, ERROR } from "./comun.js?v=20261223v710";

export async function renderVistaBuilds({ barraVolverInq, estado, ruta }) {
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

export async function renderVistaMantenimiento({ barraVolverInq }) {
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
