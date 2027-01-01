// Módulo CONTINGENCIA SNAT/2026/00093 (Etapa 2 · v6.0.13): /api/contingencia
// Registra documentos emitidos por talonario físico impreso en contingencia (falla eléctrica/conectividad)
// SIN tocar jamás los correlativos digitales en `contadores`, y controla la obligación de envío PDF al día siguiente.
import { Hono } from "hono";
import { aCantidadMilli, aCentavos, aRifSeniat, aTasaE8, calcular, usdABs } from "../../public/dinero.js";
import {
  RIF,
  auditar,
  comodin,
  esFlagVerdadero,
  esUnico,
  falla,
  fechaCaracas,
  idParam,
  leerJson,
  masDias,
  modoActual,
  parametrosVigentes,
  requiereSesion,
  texto,
  type Env,
} from "../comun";
import { tiene } from "../permisos";
import { leerTipoContribuyente, reglasRegimen } from "../regimen";
import { esTipoExencionValido, normalizarTipoExencion, type TipoExencion } from "../reglas-fiscales";

const contingencia = new Hono<Env>();
contingencia.use("*", requiereSesion);
type Fila = Record<string, any>;

const TIPOS_DOC = new Set(["FACTURA", "NOTA_CREDITO", "NOTA_DEBITO"]);
const FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;
const HORA_HM = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

function horaCaracasActual(): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "America/Caracas",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date());
  } catch {
    return "12:00";
  }
}

function enriquecerContingencia(row: Fila, hoy: string): Fila {
  const fechaEm = String(row.fecha_emision || "");
  const limite = FECHA_ISO.test(fechaEm) ? masDias(fechaEm, 1) : "";
  const pendientePdf = row.estado === "EMITIDO" && row.pdf_envio_estado === "PENDIENTE";
  return {
    ...row,
    pdf_fecha_limite: limite,
    pdf_vencido: Boolean(pendientePdf && limite && hoy > limite),
  };
}

contingencia.get("/", async (c) => {
  const db = c.env.DB;
  const modo = await modoActual(db);
  const hoy = fechaCaracas();
  const q = texto(c.req.query("q"), 60);
  const like = `%${comodin(q)}%`;
  const desde = texto(c.req.query("desde"), 10);
  const hasta = texto(c.req.query("hasta"), 10);
  const soloPend = c.req.query("pendiente_pdf") === "1";

  const conds = [`modo = ?`];
  const binds: (string | number)[] = [modo];
  if (q) {
    conds.push(`(cliente_nombre LIKE ? ESCAPE '\\' OR cliente_rif LIKE ? ESCAPE '\\' OR numero_talonario LIKE ? ESCAPE '\\' OR control_talonario LIKE ? ESCAPE '\\')`);
    binds.push(like, like, like, like);
  }
  if (FECHA_ISO.test(desde)) {
    conds.push(`fecha_emision >= ?`);
    binds.push(desde);
  }
  if (FECHA_ISO.test(hasta)) {
    conds.push(`fecha_emision <= ?`);
    binds.push(hasta);
  }
  if (soloPend) {
    conds.push(`estado = 'EMITIDO' AND pdf_envio_estado = 'PENDIENTE'`);
  }

  const [resFilas, resPend] = await Promise.all([
    db
      .prepare(`SELECT * FROM contingencia_documentos WHERE ${conds.join(" AND ")} ORDER BY fecha_emision DESC, id DESC LIMIT 150`)
      .bind(...binds)
      .all<Fila>(),
    db
      .prepare(`SELECT COUNT(*) AS n FROM contingencia_documentos WHERE modo = ? AND estado = 'EMITIDO' AND pdf_envio_estado = 'PENDIENTE'`)
      .bind(modo)
      .first<{ n: number }>()
      .catch(() => ({ n: 0 })),
  ]);

  return c.json({
    ok: true,
    modo,
    hoy,
    pendientes_pdf: Number(resPend?.n ?? 0) || 0,
    documentos: resFilas.results.map((r) => enriquecerContingencia(r, hoy)),
  });
});

contingencia.post("/", async (c) => {
  const db = c.env.DB, u = c.get("usuario"), b = await leerJson(c);
  const modo = await modoActual(db);
  const hoy = fechaCaracas();

  const tipoDoc = texto(b.tipo_documento, 20).toUpperCase() || "FACTURA";
  if (!TIPOS_DOC.has(tipoDoc)) {
    return falla(c, 400, "El tipo de documento de contingencia debe ser FACTURA, NOTA_CREDITO o NOTA_DEBITO.");
  }

  const numeroTalonario = texto(b.numero_talonario, 40).toUpperCase();
  const controlTalonario = texto(b.control_talonario, 40).toUpperCase();
  if (numeroTalonario.length < 1) return falla(c, 400, "Indica el número del documento preimpreso en el talonario físico.");
  if (controlTalonario.length < 2) return falla(c, 400, "Indica el N.º de Control preimpreso del talonario físico.");

  const fechaEmision = texto(b.fecha_emision, 10) || hoy;
  if (!FECHA_ISO.test(fechaEmision) || fechaEmision > hoy) {
    return falla(c, 400, "La fecha de emisión debe tener formato AAAA-MM-DD y no puede ser futura.");
  }
  const horaBruta = texto(b.hora_emision, 8) || horaCaracasActual();
  const horaEmision = HORA_HM.test(horaBruta) ? horaBruta.slice(0, 5) : horaCaracasActual();

  const motivoContingencia = texto(b.motivo_contingencia, 220);
  if (motivoContingencia.length < 5) {
    return falla(c, 400, "Indica el motivo de contingencia (ej.: falla eléctrica o pérdida de conectividad, mínimo 5 letras).");
  }

  let clienteId = Number(b.cliente_id) || null;
  let clienteRif = "";
  let clienteNombre = "";
  if (clienteId) {
    const cli = await db
      .prepare(`SELECT id, rif_cedula, nombre_apellido FROM clientes WHERE id = ?`)
      .bind(clienteId)
      .first<Fila>();
    if (!cli) return falla(c, 400, "El cliente elegido ya no existe.");
    clienteRif = aRifSeniat(cli.rif_cedula);
    clienteNombre = cli.nombre_apellido;
  } else {
    const rifBruto = texto(b.cliente_rif, 20).toUpperCase();
    clienteNombre = texto(b.cliente_nombre, 120);
    if (!RIF.test(rifBruto)) return falla(c, 400, "Indica un RIF o cédula válido del cliente.");
    if (clienteNombre.length < 2) return falla(c, 400, "Indica el nombre o razón social del cliente.");
    clienteRif = aRifSeniat(rifBruto);
    clienteId = null;
  }

  const perfil = await db
    .prepare(`SELECT tasa_bcv, tipo_contribuyente, igtf_activo FROM perfil_emisor WHERE id = 1`)
    .first<Fila>();
  const tasaDadaStr = b.tasa_bcv !== undefined && b.tasa_bcv !== null ? String(b.tasa_bcv).trim() : "";
  const tasa = aTasaE8(tasaDadaStr || String(perfil?.tasa_bcv ?? ""));
  if (!tasa || Number.isNaN(tasa) || tasa <= 0) {
    return falla(c, 400, "Indica una tasa BCV válida para expresar el documento de contingencia.");
  }
  let overrideTasaCont = "";
  if (tasaDadaStr && fechaEmision === hoy && modo === "REAL") {
    const envObj = c.env as unknown as Record<string, unknown>;
    const refE8 = perfil?.tasa_bcv ? aTasaE8(perfil.tasa_bcv) : null;
    if (refE8 && !Number.isNaN(refE8) && refE8 > 0) {
      const maxPctRaw = Number(envObj?.MAX_DESVIACION_TASA_PAGO_PCT);
      const tolPct = Number.isFinite(maxPctRaw) && maxPctRaw > 0 && maxPctRaw <= 100 ? maxPctRaw : 5;
      const diffE8 = BigInt(Math.abs(tasa - refE8));
      const baseE8 = BigInt(refE8);
      if (diffE8 * 10000n > baseE8 * BigInt(Math.round(tolPct * 100))) {
        const desv = Number((diffE8 * 10000n) / baseE8) / 100;
        const puedeForzar = tiene(u.rol, "admin", u.email, envObj);
        if (!puedeForzar || !esFlagVerdadero(b.confirmar_tasa_distinta)) {
          return c.json(
            {
              ok: false,
              codigo: "TASA_DISTINTA",
              puede_forzar: puedeForzar,
              desviacion_pct: desv,
              tolerancia_pct: tolPct,
              error: puedeForzar
                ? `La tasa BCV ingresada (${(tasa / 1e8).toFixed(4)}) difiere en ${desv.toFixed(2)}% de la vigente hoy (${(refE8 / 1e8).toFixed(4)}). Confirma explícitamente si deseas registrar la contingencia con esa tasa.`
                : `La tasa BCV ingresada (${(tasa / 1e8).toFixed(4)}) difiere más de ${tolPct}% de la vigente hoy (${(refE8 / 1e8).toFixed(4)}). Solo un Administrador puede autorizar una tasa distinta.`,
            },
            409
          );
        }
        overrideTasaCont = `ingresada=${(tasa / 1e8).toFixed(4)} vigente=${(refE8 / 1e8).toFixed(4)} desv=${desv.toFixed(2)}%`;
      }
    }
  }

  const tipoContrib = await leerTipoContribuyente(db);
  const reglasTipo = reglasRegimen(tipoContrib);
  const params = await parametrosVigentes(db, fechaEmision);
  const permitidas = (params.iva_alicuotas_cent ?? "0,800,1600,3100").split(",").map(Number);
  const alicuotaIgtf = Number(params.igtf_alicuota_cent ?? 300) || 300;
  const aplicaIgtf = b.aplica_igtf === true || b.aplica_igtf === 1 || b.aplica_igtf === "1";
  if (aplicaIgtf && !reglasTipo.cobraIgtf) {
    return falla(c, 400, `Solo los Contribuyentes Especiales (SPE) pueden cobrar IGTF (3%).`);
  }

  let subtotalUsd = 0;
  let ivaUsd = 0;
  let igtfUsd = 0;
  let totalUsd = 0;
  let exentaBs = 0;
  let exoneradaBs = 0;
  let noSujetaBs = 0;
  let base16Bs = 0;
  let iva16Bs = 0;
  let base8Bs = 0;
  let iva8Bs = 0;
  let base31Bs = 0;
  let iva31Bs = 0;
  let subtotalBs = 0;
  let ivaBs = 0;
  let igtfBs = 0;
  let totalBs = 0;

  if (Array.isArray(b.lineas) && b.lineas.length > 0) {
    type LineaCont = {
      tipo: "SERVICIO" | "PRODUCTO";
      descripcion: string;
      cantidad_milli: number;
      precio_usd: number;
      costo_usd: null;
      alicuota_cent: number;
      tipo_exencion: TipoExencion;
    };
    const lineas: LineaCont[] = [];
    for (const [idx, raw] of (b.lineas as Record<string, unknown>[]).entries()) {
      const cant = aCantidadMilli(raw?.cantidad);
      const precio = aCentavos(raw?.precio_usd);
      if (cant === null || Number.isNaN(cant) || cant <= 0) {
        return falla(c, 400, `Renglón ${idx + 1}: cantidad inválida.`);
      }
      if (precio === null || Number.isNaN(precio) || precio <= 0) {
        return falla(c, 400, `Renglón ${idx + 1}: precio USD inválido.`);
      }
      const alicCent = Math.round(Number(raw?.alicuota_iva ?? 0) * 100);
      if (!permitidas.includes(alicCent)) {
        return falla(c, 400, `Renglón ${idx + 1}: alícuota de IVA no válida.`);
      }
      if (!reglasTipo.cobraIva && alicCent !== 0) {
        return falla(c, 400, "Como Contribuyente Formal, todas las líneas de contingencia deben ser Exentas (0%).");
      }
      const teRaw = texto(raw?.tipo_exencion, 20).toUpperCase();
      if (alicCent === 0 && teRaw && !esTipoExencionValido(teRaw)) {
        return falla(c, 400, `Renglón ${idx + 1}: clasificación 0% inválida.`);
      }
      lineas.push({
        tipo: raw?.tipo === "PRODUCTO" ? "PRODUCTO" : "SERVICIO",
        descripcion: texto(raw?.descripcion, 200) || `Concepto ${idx + 1}`,
        cantidad_milli: cant,
        precio_usd: precio,
        costo_usd: null,
        alicuota_cent: alicCent,
        tipo_exencion: alicCent === 0 ? normalizarTipoExencion(teRaw) : "EXENTA",
      });
    }
    const baseIgtfUsdRaw = aplicaIgtf && b.igtf_base_usd !== undefined && String(b.igtf_base_usd).trim() !== "" ? aCentavos(b.igtf_base_usd) : null;
    if (baseIgtfUsdRaw !== null && (Number.isNaN(baseIgtfUsdRaw) || baseIgtfUsdRaw < 0)) {
      return falla(c, 400, "Base en divisas para IGTF inválida.");
    }
    let calc;
    try {
      calc = calcular(lineas, tasa, {
        aplica_igtf: aplicaIgtf,
        igtf_alicuota_cent: alicuotaIgtf,
        ...(baseIgtfUsdRaw !== null && baseIgtfUsdRaw > 0 ? { igtf_base_usd: baseIgtfUsdRaw } : {}),
      });
    } catch (e) {
      return falla(c, 400, (e as Error).message);
    }
    subtotalUsd = calc.subtotal_usd;
    ivaUsd = calc.iva_usd;
    igtfUsd = calc.igtf_usd;
    totalUsd = calc.total_usd;
    subtotalBs = calc.subtotal_bs;
    ivaBs = calc.iva_bs;
    igtfBs = calc.igtf_bs ?? 0;
    totalBs = calc.total_bs;
    for (const imp of calc.impuestos as Fila[]) {
      const a = Number(imp.alicuota_cent ?? 0);
      if (a === 0) {
        exoneradaBs += Number(imp.exonerada_bs ?? 0) || 0;
        noSujetaBs += Number(imp.no_sujeta_bs ?? 0) || 0;
        exentaBs += Math.max(0, (Number(imp.base_bs ?? 0) || 0) - (Number(imp.exonerada_bs ?? 0) || 0) - (Number(imp.no_sujeta_bs ?? 0) || 0));
      } else if (a === 1600) {
        base16Bs += Number(imp.base_bs ?? 0) || 0;
        iva16Bs += Number(imp.iva_bs ?? 0) || 0;
      } else if (a === 800) {
        base8Bs += Number(imp.base_bs ?? 0) || 0;
        iva8Bs += Number(imp.iva_bs ?? 0) || 0;
      } else if (a === 3100) {
        base31Bs += Number(imp.base_bs ?? 0) || 0;
        iva31Bs += Number(imp.iva_bs ?? 0) || 0;
      }
    }
  } else {
    const leerBs = (k: string) => {
      if (b[k] === undefined || b[k] === null || String(b[k]).trim() === "") return 0;
      const cent = aCentavos(b[k]);
      if (cent === null || Number.isNaN(cent) || cent < 0) return -1;
      return cent;
    };
    exentaBs = leerBs("exenta_bs");
    exoneradaBs = leerBs("exonerada_bs");
    noSujetaBs = leerBs("no_sujeta_bs");
    base16Bs = leerBs("base_16_bs");
    base8Bs = leerBs("base_8_bs");
    base31Bs = leerBs("base_31_bs");
    iva16Bs = leerBs("iva_16_bs");
    iva8Bs = leerBs("iva_8_bs");
    iva31Bs = leerBs("iva_31_bs");
    igtfBs = leerBs("igtf_bs");
    if ([exentaBs, exoneradaBs, noSujetaBs, base16Bs, base8Bs, base31Bs, iva16Bs, iva8Bs, iva31Bs, igtfBs].some((x) => x < 0)) {
      return falla(c, 400, "Alguno de los montos en bolívares no es válido.");
    }
    if (!reglasTipo.cobraIva && (base16Bs > 0 || base8Bs > 0 || base31Bs > 0 || iva16Bs > 0 || iva8Bs > 0 || iva31Bs > 0)) {
      return falla(c, 400, "Como Contribuyente Formal, solo puedes registrar montos Exentos (0%).");
    }
    if (igtfBs > 0 && !reglasTipo.cobraIgtf) {
      return falla(c, 400, "Solo Contribuyentes Especiales (SPE) registran IGTF.");
    }
    const calcIvaBs = (base: number, alicCent: number) =>
      base > 0 ? Number((BigInt(base) * BigInt(alicCent) + 5000n) / 10000n) : 0;
    iva16Bs = iva16Bs > 0 ? iva16Bs : calcIvaBs(base16Bs, 1600);
    iva8Bs = iva8Bs > 0 ? iva8Bs : calcIvaBs(base8Bs, 800);
    iva31Bs = iva31Bs > 0 ? iva31Bs : calcIvaBs(base31Bs, 3100);
    subtotalBs = exentaBs + exoneradaBs + noSujetaBs + base16Bs + base8Bs + base31Bs;
    ivaBs = iva16Bs + iva8Bs + iva31Bs;
    totalBs = subtotalBs + ivaBs + igtfBs;
    if (totalBs <= 0) {
      return falla(c, 400, "Agrega renglones o montos mayores que Bs. 0,00 para registrar el documento de contingencia.");
    }
    const tasaBig = BigInt(tasa);
    const bsAUsd = (bs: number) =>
      bs > 0 && tasaBig > 0n ? Number((BigInt(bs) * 100_000_000n + tasaBig / 2n) / tasaBig) : 0;
    subtotalUsd = bsAUsd(subtotalBs);
    ivaUsd = bsAUsd(ivaBs);
    igtfUsd = bsAUsd(igtfBs);
    totalUsd = bsAUsd(totalBs);
  }

  try {
    const ins = await db
      .prepare(
        `INSERT INTO contingencia_documentos (
           modo, tipo_documento, numero_talonario, control_talonario, fecha_emision, hora_emision,
           cliente_id, cliente_rif, cliente_nombre, tasa_e8,
           subtotal_usd, iva_usd, igtf_usd, total_usd,
           exenta_bs, exonerada_bs, no_sujeta_bs, base_16_bs, iva_16_bs, base_8_bs, iva_8_bs, base_31_bs, iva_31_bs,
           subtotal_bs, iva_bs, igtf_bs, total_bs,
           estado, pdf_envio_estado, motivo_contingencia, observacion, creado_en, creado_por
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'EMITIDO', 'PENDIENTE', ?, ?, ?, ?)
         RETURNING *`
      )
      .bind(
        modo,
        tipoDoc,
        numeroTalonario,
        controlTalonario,
        fechaEmision,
        horaEmision,
        clienteId,
        clienteRif,
        clienteNombre,
        tasa,
        subtotalUsd,
        ivaUsd,
        igtfUsd,
        totalUsd,
        exentaBs,
        exoneradaBs,
        noSujetaBs,
        base16Bs,
        iva16Bs,
        base8Bs,
        iva8Bs,
        base31Bs,
        iva31Bs,
        subtotalBs,
        ivaBs,
        igtfBs,
        totalBs,
        motivoContingencia,
        texto(b.observacion, 300) || null,
        new Date().toISOString(),
        u.id
      )
      .first<Fila>();

    if (overrideTasaCont) {
      await auditar(c, u.id, "TASA_CONTINGENCIA_DISTINTA_OVERRIDE", `${tipoDoc} ${numeroTalonario} · ${overrideTasaCont}`);
    }
    await auditar(c, u.id, "CONTINGENCIA_REGISTRAR", `${tipoDoc} ${numeroTalonario} (Ctl ${controlTalonario}) -> ${clienteNombre}`);
    return c.json({ ok: true, documento: enriquecerContingencia(ins!, hoy) });
  } catch (e) {
    if (esUnico(e)) {
      return falla(c, 409, "Ya registraste ese número de talonario en contingencia para este tipo de documento.");
    }
    throw e;
  }
});

contingencia.post("/:id/marcar-pdf-enviado", async (c) => {
  const db = c.env.DB, id = idParam(c), u = c.get("usuario"), b = await leerJson(c);
  const hoy = fechaCaracas();
  const doc = await db.prepare(`SELECT * FROM contingencia_documentos WHERE id = ?`).bind(id).first<Fila>();
  if (!doc) return falla(c, 404, "Registro de contingencia no encontrado.");
  if (doc.estado !== "EMITIDO") return falla(c, 409, "No se puede marcar enviado un documento de contingencia anulado.");
  if (doc.pdf_envio_estado === "ENVIADO") return falla(c, 409, "Este documento ya fue marcado con PDF enviado al cliente.");

  const ref = texto(b.referencia, 120) || "Enviado al cliente";
  const enviadoEn = new Date().toISOString();
  await db
    .prepare(
      `UPDATE contingencia_documentos
       SET pdf_envio_estado = 'ENVIADO', pdf_envio_en = ?, pdf_envio_referencia = ?
       WHERE id = ? AND estado = 'EMITIDO' AND pdf_envio_estado = 'PENDIENTE'`
    )
    .bind(enviadoEn, ref, id)
    .run();

  const actualizado = await db.prepare(`SELECT * FROM contingencia_documentos WHERE id = ?`).bind(id).first<Fila>();
  await auditar(c, u.id, "CONTINGENCIA_PDF_ENVIADO", `${doc.tipo_documento} ${doc.numero_talonario}: ${ref}`);
  return c.json({ ok: true, documento: enriquecerContingencia(actualizado!, hoy) });
});

contingencia.post("/:id/anular", async (c) => {
  const db = c.env.DB, id = idParam(c), u = c.get("usuario"), b = await leerJson(c);
  const hoy = fechaCaracas();
  const motivo = texto(b.motivo, 200);
  if (motivo.length < 5) return falla(c, 400, "Escribe el motivo de la anulación (mínimo 5 letras).");

  const doc = await db.prepare(`SELECT * FROM contingencia_documentos WHERE id = ?`).bind(id).first<Fila>();
  if (!doc) return falla(c, 404, "Registro de contingencia no encontrado.");
  if (doc.estado !== "EMITIDO") return falla(c, 409, "Este documento de contingencia ya está anulado.");

  await db
    .prepare(`UPDATE contingencia_documentos SET estado = 'ANULADO', anulado_en = ?, anulado_por = ?, motivo_anulacion = ? WHERE id = ? AND estado = 'EMITIDO'`)
    .bind(new Date().toISOString(), u.id, motivo, id)
    .run();

  const actualizado = await db.prepare(`SELECT * FROM contingencia_documentos WHERE id = ?`).bind(id).first<Fila>();
  await auditar(c, u.id, "CONTINGENCIA_ANULAR", `${doc.tipo_documento} ${doc.numero_talonario}: ${motivo}`);
  return c.json({ ok: true, documento: enriquecerContingencia(actualizado!, hoy) });
});

export default contingencia;
