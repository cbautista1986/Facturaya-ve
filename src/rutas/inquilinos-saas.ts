// Sub-rutas de suscripciones y cobros mensuales SaaS del Súper Administrador.
// Extraídas de src/rutas/inquilinos.ts en v7.3.2 para mantenerlo compacto (<1800 líneas) sin cambios de comportamiento.
import type { Hono } from "hono";
import { aRifSeniat } from "../../public/dinero.js";
import { auditarPlataforma, falla, fechaCaracas, leerJson, modoActual, texto, type Env } from "../comun";
import { asegurarTablasMultiTenant, invalidarCacheInquilinos } from "../inquilinos";
import { normalizarTipoContribuyente } from "../regimen";
import { desglosarMontoConIvaIncluido } from "../reglas-fiscales";
import {
  MESES_PROMO_DEFECTO,
  PRECIO_PROMO_DEFECTO_CENT,
  PRECIO_REGULAR_DEFECTO_CENT,
  emitirYEnviarCobroSaas,
  registrarPagoCobroSaas,
  sincronizarClienteEnPrincipal,
  type FilaCobroSaas,
} from "../suscripciones";

export function registrarRutasInquilinosSaas(inquilinos: Hono<Env>) {
  // Configurar fecha de alta, tarifa promocional/regular y switch de cobro automático día 1 (NUNCA suspende)
  inquilinos.put("/:codigo/suscripcion", async (c) => {
    const rawDb = c.get("rawDb") || c.env.DB;
    await asegurarTablasMultiTenant(rawDb);
    const codigo = texto(c.req.param("codigo"), 20);
    if (codigo === "principal") return falla(c, 400, "Tu empresa principal no lleva suscripción mensual.");
    const actual = await rawDb
      .prepare(
        `SELECT codigo, COALESCE(NULLIF(fecha_alta, ''), substr(creado_en, 1, 10)) AS fecha_alta,
                COALESCE(precio_promo_usd_cent, 500) AS precio_promo_usd_cent,
                COALESCE(meses_promo, 3) AS meses_promo,
                COALESCE(precio_regular_usd_cent, 1000) AS precio_regular_usd_cent,
                COALESCE(limite_usuarios, 5) AS limite_usuarios,
                COALESCE(cobro_auto_dia1, 0) AS cobro_auto_dia1
         FROM _mt_inquilinos WHERE codigo = ?`
      )
      .bind(codigo)
      .first<Record<string, any>>();
    if (!actual) return falla(c, 404, "Empresa cliente no encontrada.");

    const b = await leerJson(c);
    const fechaAlta = "fecha_alta" in b ? texto(b.fecha_alta, 20) : String(actual.fecha_alta || fechaCaracas()).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaAlta)) {
      return falla(c, 400, "La fecha de alta debe tener formato AAAA-MM-DD.");
    }

    const parseCent = (val: unknown, fallback: number, label: string) => {
      if (val === undefined || val === null || String(val).trim() === "") return fallback;
      const n = Number(String(val).replace(",", "."));
      if (!Number.isFinite(n) || n < 0 || n > 9999) throw new Error(`${label} debe ser un monto válido en USD (0 o mayor).`);
      return Math.round(n * 100);
    };
    let promoCent = Number(actual.precio_promo_usd_cent ?? PRECIO_PROMO_DEFECTO_CENT);
    let regularCent = Number(actual.precio_regular_usd_cent ?? PRECIO_REGULAR_DEFECTO_CENT);
    try {
      if ("precio_promo_usd_cent" in b) promoCent = Math.trunc(Number(b.precio_promo_usd_cent));
      else if ("precio_promo_usd" in b) promoCent = parseCent(b.precio_promo_usd, promoCent, "Tarifa promocional");
      if ("precio_regular_usd_cent" in b) regularCent = Math.trunc(Number(b.precio_regular_usd_cent));
      else if ("precio_regular_usd" in b) regularCent = parseCent(b.precio_regular_usd, regularCent, "Tarifa regular");
    } catch (e) {
      return falla(c, 400, (e as Error).message);
    }
    if (!Number.isInteger(promoCent) || promoCent < 0 || promoCent > 999_900) return falla(c, 400, "Tarifa promocional inválida.");
    if (!Number.isInteger(regularCent) || regularCent < 0 || regularCent > 999_900) return falla(c, 400, "Tarifa regular inválida.");

    const mesesPromo = "meses_promo" in b ? Math.trunc(Number(b.meses_promo)) : Number(actual.meses_promo ?? MESES_PROMO_DEFECTO);
    if (!Number.isInteger(mesesPromo) || mesesPromo < 0 || mesesPromo > 120) {
      return falla(c, 400, "Los meses promocionales deben estar entre 0 y 120 (hasta 10 años).");
    }
    const limiteUsuarios = "limite_usuarios" in b && String(b.limite_usuarios ?? "").trim() !== ""
      ? Math.trunc(Number(b.limite_usuarios))
      : Math.max(1, Math.min(30, Number(actual.limite_usuarios ?? 5) || 5));
    if (!Number.isInteger(limiteUsuarios) || limiteUsuarios < 1 || limiteUsuarios > 30) {
      return falla(c, 400, "El límite de usuarios debe estar entre 1 y 30.");
    }
    const cobroAuto =
      "cobro_auto_dia1" in b
        ? b.cobro_auto_dia1 === true || b.cobro_auto_dia1 === 1 || b.cobro_auto_dia1 === "1" || b.cobro_auto_dia1 === "on"
          ? 1
          : 0
        : Number(actual.cobro_auto_dia1 ?? 0);

    await rawDb
      .prepare(
        `UPDATE _mt_inquilinos
         SET fecha_alta = ?, precio_promo_usd_cent = ?, meses_promo = ?, precio_regular_usd_cent = ?, plan_usd = ?, limite_usuarios = ?, cobro_auto_dia1 = ?
         WHERE codigo = ?`
      )
      .bind(fechaAlta, promoCent, mesesPromo, regularCent, Math.round(regularCent / 100), limiteUsuarios, cobroAuto, codigo)
      .run();
    invalidarCacheInquilinos(rawDb);
    await auditarPlataforma(
      c,
      "SAAS_SUSCRIPCION_CONFIG",
      `${codigo} · alta=${fechaAlta} · promo=$${(promoCent / 100).toFixed(2)}x${mesesPromo}m · reg=$${(regularCent / 100).toFixed(2)} · usr=${limiteUsuarios} · autoDia1=${cobroAuto}`
    );
    return c.json({
      ok: true,
      fecha_alta: fechaAlta,
      precio_promo_usd_cent: promoCent,
      meses_promo: mesesPromo,
      precio_regular_usd_cent: regularCent,
      limite_usuarios: limiteUsuarios,
      cobro_auto_dia1: !!cobroAuto,
    });
  });

  // Convertir un inquilino SaaS en cliente de la empresa principal (idempotente por RIF normalizado)
  inquilinos.post("/:codigo/convertir-cliente", async (c) => {
    const rawDb = c.get("rawDb") || c.env.DB;
    await asegurarTablasMultiTenant(rawDb);
    const codigo = texto(c.req.param("codigo"), 20);
    if (!codigo || codigo === "principal") return falla(c, 400, "No puedes convertir tu propia empresa principal en cliente.");

    const inq = await rawDb
      .prepare(`SELECT codigo, nombre_negocio, rif, direccion, telefono, email_dueno FROM _mt_inquilinos WHERE codigo = ?`)
      .bind(codigo)
      .first<Record<string, any>>();
    if (!inq) return falla(c, 404, "Empresa cliente no encontrada.");
    if (!String(inq.rif || "").trim()) return falla(c, 400, "Esta empresa no tiene RIF cargado.");

    const clienteId = await sincronizarClienteEnPrincipal(rawDb, {
      rif: String(inq.rif || ""),
      nombre_negocio: String(inq.nombre_negocio || codigo),
      direccion: String(inq.direccion || ""),
      telefono: String(inq.telefono || ""),
      email_dueno: String(inq.email_dueno || ""),
    });
    await auditarPlataforma(c, "SAAS_CONVERTIR_CLIENTE", `${codigo} -> cliente_id=${clienteId}`);
    return c.json({ ok: true, cliente_id: clienteId, rif: aRifSeniat(String(inq.rif || "")), nombre: String(inq.nombre_negocio || codigo) });
  });

  // Generar BORRADOR de factura SaaS en la empresa principal con IVA incluido exacto ($5 o $10 o monto promo manual).
  // Nunca emite fiscalmente de forma automática: deja el borrador listo para revisión y emisión manual en #/factura/<id>.
  inquilinos.post("/:codigo/generar-borrador-factura", async (c) => {
    const rawDb = c.get("rawDb") || c.env.DB;
    await asegurarTablasMultiTenant(rawDb);
    const codigo = texto(c.req.param("codigo"), 20);
    if (!codigo || codigo === "principal") return falla(c, 400, "No se genera factura SaaS a tu propia empresa principal.");

    const inq = await rawDb
      .prepare(
        `SELECT codigo, nombre_negocio, rif, direccion, telefono, email_dueno, creado_en,
                COALESCE(NULLIF(fecha_alta, ''), substr(creado_en, 1, 10)) AS fecha_alta,
                COALESCE(precio_promo_usd_cent, 500) AS precio_promo_usd_cent,
                COALESCE(meses_promo, 3) AS meses_promo,
                COALESCE(precio_regular_usd_cent, 1000) AS precio_regular_usd_cent
         FROM _mt_inquilinos WHERE codigo = ?`
      )
      .bind(codigo)
      .first<Record<string, any>>();
    if (!inq) return falla(c, 404, "Empresa cliente no encontrada.");
    if (!String(inq.rif || "").trim()) return falla(c, 400, "Esta empresa no tiene RIF cargado.");

    const b = await leerJson(c).catch(() => ({} as Record<string, unknown>));
    const hoy = fechaCaracas();
    const periodoRaw = texto(b.periodo_ym, 7);
    const periodoYm = /^\d{4}-\d{2}$/.test(periodoRaw) ? periodoRaw : hoy.slice(0, 7);

    const perfil = await rawDb
      .prepare(`SELECT tipo_contribuyente, igtf_activo FROM perfil_emisor WHERE id = 1`)
      .first<{ tipo_contribuyente?: string; igtf_activo?: number }>()
      .catch(() => null);
    const tipoContrib = normalizarTipoContribuyente(perfil?.tipo_contribuyente, perfil?.igtf_activo);
    const alicuotaCent = tipoContrib === "FORMAL" ? 0 : 1600;

    // Determinar monto TOTAL en USD (con IVA incluido), respetando la regla v7.0.0:
    // si el alta fue después del día 1, ese mes parcial no consume un mes completo de promoción.
    const fechaAlta = String(inq.fecha_alta || hoy).slice(0, 10);
    const altaAnio = Number(fechaAlta.slice(0, 4)) || Number(hoy.slice(0, 4));
    const altaMes = Number(fechaAlta.slice(5, 7)) || Number(hoy.slice(5, 7));
    const altaDia = Number(fechaAlta.slice(8, 10)) || 1;
    const perAnio = Number(periodoYm.slice(0, 4));
    const perMes = Number(periodoYm.slice(5, 7));
    const indiceMes = Math.max(1, (perAnio - altaAnio) * 12 + (perMes - altaMes) + 1);
    const esAltaParcial = altaDia > 1;
    const esMesAltaParcial = esAltaParcial && perAnio === altaAnio && perMes === altaMes;
    const mesPromoNum = esAltaParcial ? (esMesAltaParcial ? 0 : Math.max(1, indiceMes - 1)) : indiceMes;
    const mesesPromo = Math.max(0, Math.trunc(Number(inq.meses_promo ?? MESES_PROMO_DEFECTO)));
    const promoCent = Math.max(0, Math.trunc(Number(inq.precio_promo_usd_cent ?? PRECIO_PROMO_DEFECTO_CENT)));
    const regularCent = Math.max(0, Math.trunc(Number(inq.precio_regular_usd_cent ?? PRECIO_REGULAR_DEFECTO_CENT)));

    let esPromo = mesesPromo > 0 && (esMesAltaParcial || mesPromoNum <= mesesPromo);
    let totalUsdCent = esPromo ? promoCent : regularCent;

    if (b.usar_promo === true || b.usar_promo === 1 || b.usar_promo === "1") {
      esPromo = true;
      totalUsdCent = promoCent;
    } else if (b.usar_promo === false || b.usar_promo === 0 || b.usar_promo === "0") {
      esPromo = false;
      totalUsdCent = regularCent;
    }

    if (b.monto_usd_cent !== undefined && b.monto_usd_cent !== null && String(b.monto_usd_cent).trim() !== "") {
      const ovCent = Math.trunc(Number(b.monto_usd_cent));
      if (!Number.isInteger(ovCent) || ovCent <= 0 || ovCent > 999_900) {
        return falla(c, 400, "El monto personalizado en USD debe ser mayor a 0.");
      }
      totalUsdCent = ovCent;
      esPromo = totalUsdCent <= promoCent;
    } else if (b.monto_usd !== undefined && b.monto_usd !== null && String(b.monto_usd).trim() !== "") {
      const s = String(b.monto_usd).trim().replace(",", ".");
      if (!/^\d{1,5}(\.\d{1,2})?$/.test(s)) return falla(c, 400, "El monto en USD no es válido (ejemplo: 5 o 10,00).");
      const [ent, dec = ""] = s.split(".");
      const ovCent = Number(ent) * 100 + Number(dec.padEnd(2, "0"));
      if (!Number.isInteger(ovCent) || ovCent <= 0 || ovCent > 999_900) {
        return falla(c, 400, "El monto en USD debe ser mayor a 0.");
      }
      totalUsdCent = ovCent;
      esPromo = totalUsdCent <= promoCent;
    }

    if (totalUsdCent <= 0) return falla(c, 400, "Esta empresa tiene plan de cortesía ($0,00): no requiere borrador de factura. Indica un monto manual si deseas facturar.");

    const desglose = desglosarMontoConIvaIncluido(totalUsdCent, alicuotaCent);

    // Asegurar cliente en principal.clientes
    const clienteId = await sincronizarClienteEnPrincipal(rawDb, {
      rif: String(inq.rif || ""),
      nombre_negocio: String(inq.nombre_negocio || codigo),
      direccion: String(inq.direccion || ""),
      telefono: String(inq.telefono || ""),
      email_dueno: String(inq.email_dueno || ""),
    });

    // Asegurar servicio base en principal.catalogo (sin precio fijo para permitir promo o tarifa regular)
    const NOMBRE_SERVICIO = "Suscripción Mensual FacturaYa Venezuela";
    let catRow = await rawDb
      .prepare(`SELECT id FROM catalogo WHERE nombre = ? AND tipo = 'SERVICIO' LIMIT 1`)
      .bind(NOMBRE_SERVICIO)
      .first<{ id: number }>();
    if (!catRow?.id) {
      const insCat = await rawDb
        .prepare(`INSERT INTO catalogo (codigo, nombre, tipo, costo_centavos, precio_centavos, alicuota_iva, activo) VALUES ('SAAS-FY', ?, 'SERVICIO', 0, NULL, ?, 1)`)
        .bind(NOMBRE_SERVICIO, alicuotaCent === 0 ? 0 : 16)
        .run()
        .catch(() => null);
      if (insCat?.meta?.last_row_id) {
        catRow = { id: Number(insCat.meta.last_row_id) };
      } else {
        catRow = await rawDb.prepare(`SELECT id FROM catalogo WHERE codigo = 'SAAS-FY' OR nombre = ? LIMIT 1`).bind(NOMBRE_SERVICIO).first<{ id: number }>();
      }
    }
    const catalogoId = catRow?.id ?? null;

    const modo = await modoActual(rawDb);
    const etiquetaTarifa = esMesAltaParcial
      ? "Prorrateo inicial (no consume mes promo)"
      : esPromo
        ? `Promo mes ${mesPromoNum}${mesesPromo ? `/${mesesPromo}` : ""}`
        : "Tarifa regular";
    const concepto = `${NOMBRE_SERVICIO} · ${periodoYm} (${etiquetaTarifa}${alicuotaCent > 0 ? ", IVA incl." : ", Exento"})`;
    const nota = `Factura SaaS FacturaYa Venezuela (${codigo} · ${periodoYm}). Total acordado: $${(desglose.total_cent / 100).toFixed(2)}${alicuotaCent > 0 ? " IVA incluido" : ""}.`;
    const u = c.get("usuario");

    const doc = await rawDb
      .prepare(
        `INSERT INTO documentos (tipo, estado, modo, cliente_id, nota, subtotal_usd, iva_usd, aplica_igtf, igtf_alicuota_cent, igtf_base_usd, igtf_usd, total_usd, costo_total_usd, creado_por, condicion, dias_credito)
         VALUES ('FACTURA', 'BORRADOR', ?, ?, ?, ?, ?, 0, 300, 0, 0, ?, 0, ?, 'CONTADO', 0) RETURNING id`
      )
      .bind(modo, clienteId, nota, desglose.base_cent, desglose.iva_cent, desglose.total_cent, u.id)
      .first<{ id: number }>();
    if (!doc?.id) return c.json({ ok: false, error: "No se pudo crear el borrador de la factura." }, 500);

    await rawDb
      .prepare(
        `INSERT INTO documento_renglones (documento_id, orden, catalogo_id, tipo, descripcion, cantidad_milli, precio_usd, costo_usd, alicuota_cent, tipo_exencion, monto_usd)
         VALUES (?, 1, ?, 'SERVICIO', ?, 1000, ?, NULL, ?, 'EXENTA', ?)`
      )
      .bind(doc.id, catalogoId, concepto, desglose.base_cent, alicuotaCent, desglose.base_cent)
      .run();

    await auditarPlataforma(
      c,
      "SAAS_BORRADOR_FACTURA",
      `${codigo} · doc_id=${doc.id} · ${periodoYm} · total=$${(desglose.total_cent / 100).toFixed(2)} (base=$${(desglose.base_cent / 100).toFixed(2)} + iva=$${(desglose.iva_cent / 100).toFixed(2)})`
    );

    return c.json({
      ok: true,
      documento_id: doc.id,
      cliente_id: clienteId,
      catalogo_id: catalogoId,
      total_usd: desglose.total_cent,
      base_usd: desglose.base_cent,
      iva_usd: desglose.iva_cent,
      alicuota_cent: alicuotaCent,
      es_promo: esPromo,
      periodo: periodoYm,
      concepto,
    });
  });

  // Vista previa o emisión real + envío de correo de cobro mensual SaaS (idempotente por período AAAA-MM)
  inquilinos.post("/:codigo/cobrar", async (c) => {
    const rawDb = c.get("rawDb") || c.env.DB;
    const envObj = c.env as unknown as Record<string, unknown>;
    const codigo = texto(c.req.param("codigo"), 20);
    const b = await leerJson(c).catch(() => ({} as Record<string, unknown>));
    const periodoYm = texto(b.periodo_ym, 10) || undefined;
    const soloVistaPrevia = Boolean(b.solo_vista_previa);
    const forzarReenvioCorreo = Boolean(b.reenviar_correo);
    try {
      const res = await emitirYEnviarCobroSaas(rawDb, envObj, {
        codigo,
        periodoYm,
        usuarioId: c.get("usuario").id,
        soloVistaPrevia,
        forzarReenvioCorreo,
      });
      if (!soloVistaPrevia) {
        await auditarPlataforma(
          c,
          res.cortesia ? "SAAS_COBRO_CORTESIA" : forzarReenvioCorreo ? "SAAS_COBRO_REENVIAR" : "SAAS_COBRAR",
          res.cortesia
            ? `${codigo} · ${res.calculo?.periodo_ym || periodoYm || ""} · Cortesía ($0,00 · omitido)`
            : `${codigo} · ${res.calculo.periodo_ym} · Fac #${res.cobro?.numero_factura ?? "-"} · USD ${(res.calculo.total_usd_cent / 100).toFixed(2)}`
        );
      }
      return c.json(res);
    } catch (e) {
      return falla(c, 400, (e as Error).message || "No se pudo procesar el cobro mensual.");
    }
  });

  // Historial de cobros mensuales SaaS de una empresa (con paginación y filtro por período opcional, v5.7 · 3.2)
  inquilinos.get("/:codigo/cobros", async (c) => {
    const rawDb = c.get("rawDb") || c.env.DB;
    await asegurarTablasMultiTenant(rawDb);
    const codigo = texto(c.req.param("codigo"), 20);
    const filtroPeriodo = texto(c.req.query("periodo"), 7);
    const paginaRaw = Math.trunc(Number(c.req.query("pagina") || 1));
    const limiteRaw = Math.trunc(Number(c.req.query("limite") || 36));
    const pagina = Number.isFinite(paginaRaw) && paginaRaw >= 1 ? paginaRaw : 1;
    const limite = Number.isFinite(limiteRaw) ? Math.min(200, Math.max(1, limiteRaw)) : 36;
    const offset = (pagina - 1) * limite;

    const where = [`inquilino_codigo = ?`];
    const params: unknown[] = [codigo];
    if (filtroPeriodo) {
      if (!/^\d{4}-\d{2}$/.test(filtroPeriodo)) return falla(c, 400, "El período debe tener formato AAAA-MM.");
      where.push(`periodo_ym = ?`);
      params.push(filtroPeriodo);
    }
    const clausulaWhere = `WHERE ${where.join(" AND ")}`;

    const [conteo, { results }] = await Promise.all([
      rawDb.prepare(`SELECT COUNT(*) AS total FROM _mt_cobros_saas ${clausulaWhere}`).bind(...params).first<{ total: number }>(),
      rawDb
        .prepare(`SELECT * FROM _mt_cobros_saas ${clausulaWhere} ORDER BY periodo_ym DESC, id DESC LIMIT ? OFFSET ?`)
        .bind(...params, limite, offset)
        .all<FilaCobroSaas>(),
    ]);
    const total = Number(conteo?.total || 0);
    const cobros = results || [];
    return c.json({
      ok: true,
      cobros,
      total,
      pagina,
      limite,
      total_paginas: Math.max(1, Math.ceil(total / limite)),
      hay_mas: offset + cobros.length < total,
    });
  });

  // Registrar pago recibido (emite recibo atómico en tu negocio principal y marca el período PAGADO)
  inquilinos.post("/:codigo/cobros/:cobroId/pagar", async (c) => {
    const rawDb = c.get("rawDb") || c.env.DB;
    const codigo = texto(c.req.param("codigo"), 20);
    const cobroId = Number(c.req.param("cobroId"));
    if (!Number.isInteger(cobroId) || cobroId <= 0) return falla(c, 400, "ID de cobro inválido.");
    const b = await leerJson(c);
    const metodo = texto(b.metodo, 30).toUpperCase() || "PAGO_MOVIL";
    const moneda = texto(b.moneda, 10).toUpperCase() === "USD" ? "USD" : "BS";
    const referencia = texto(b.referencia, 60);
    const nota = texto(b.nota, 200);
    try {
      const res = await registrarPagoCobroSaas(rawDb, {
        codigo,
        cobroId,
        metodo,
        moneda,
        referencia,
        nota,
        usuarioId: c.get("usuario").id,
      });
      await auditarPlataforma(
        c,
        "SAAS_PAGO",
        `${codigo} · ${res.cobro.periodo_ym} · ${metodo} ${moneda} · ref=${referencia || "-"} · Recibo #${res.recibo_numero ?? "-"}`
      );
      return c.json(res);
    } catch (e) {
      return falla(c, 400, (e as Error).message || "No se pudo registrar el pago.");
    }
  });
}
