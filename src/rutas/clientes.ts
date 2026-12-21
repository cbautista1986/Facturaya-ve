// Módulo CLIENTES: /api/clientes
import { Hono } from "hono";
import { aRifSeniat } from "../../public/dinero.js";
import { EMAIL, PAGADO, RIF, auditar, comodin, esForanea, esUnico, falla, idParam, leerJson, modoActual, normalizarWhatsapp, requiereSesion, texto, type Env } from "../comun";

const clientes = new Hono<Env>();
clientes.use("*", requiereSesion);

const COLUMNAS = "id, rif_cedula, nombre_apellido, direccion, whatsapp, email";

function normalizarRifCedula(bruto: string): string {
  const s = bruto.trim().toUpperCase();
  const cedula = s.match(/^([VE])-?(\d{6,8})$/);
  if (cedula) return `${cedula[1]}-${cedula[2]}`;
  return aRifSeniat(s) ?? s;
}

function validar(b: Record<string, unknown>) {
  const rifBruto = texto(b.rif_cedula, 20).toUpperCase(), nombre = texto(b.nombre_apellido, 120);
  const direccion = texto(b.direccion, 200), whatsapp = normalizarWhatsapp(texto(b.whatsapp, 40));
  const email = texto(b.email, 120).toLowerCase() || null;
  if (!RIF.test(rifBruto)) return "La cédula o el RIF no es válido (ejemplos: V-12345678, J-12345678-9).";
  const rif = normalizarRifCedula(rifBruto);
  if (nombre.length < 2) return "Escribe el nombre y apellido (o la razón social).";
  if (email && !EMAIL.test(email)) return "El correo no es válido.";
  if (whatsapp !== null && typeof whatsapp === "object") return whatsapp.error;
  return { rif, nombre, direccion, whatsapp, email };
}

clientes.get("/", async (c) => {
  const q = texto(c.req.query("q"), 60), like = `%${comodin(q)}%`;
  const num = q.replace(/\D/g, "").replace(/^0+/, ""), likeNum = num.length >= 3 ? `%${num}%` : like; // "0414-123" también encuentra 58414123…
  const conDeuda = c.req.query("con_deuda") === "1";
  const usaPagina = c.req.query("pagina") !== undefined;
  const pagina = Math.max(0, Math.floor(Number(c.req.query("pagina") || 0) || 0));
  const limite = Math.max(1, Math.min(200, Math.floor(Number(c.req.query("limite") || 100) || 100)));
  const offset = pagina * limite;

  const modo = conDeuda ? await modoActual(c.env.DB) : "REAL";
  const filtroQ = `(? = '' OR c.nombre_apellido LIKE ? ESCAPE '\\' OR c.rif_cedula LIKE ? ESCAPE '\\' OR c.whatsapp LIKE ? ESCAPE '\\')`;
  const sqlSaldo = `(SELECT COALESCE(SUM(MAX(0, d.total_usd - ${PAGADO})), 0)
    FROM documentos d WHERE d.cliente_id = c.id AND d.tipo = 'FACTURA' AND d.es_nota_credito = 0 AND d.estado = 'EMITIDO' AND d.modo = ?)`;

  const where = conDeuda ? `${filtroQ} AND ${sqlSaldo} > 0` : filtroQ;
  const cols = conDeuda
    ? `c.id, c.rif_cedula, c.nombre_apellido, c.direccion, c.whatsapp, c.email, ${sqlSaldo} AS saldo_usd`
    : `c.id, c.rif_cedula, c.nombre_apellido, c.direccion, c.whatsapp, c.email`;
  const bindsBase: (string | number)[] = conDeuda ? [modo, q, like, like, likeNum, modo] : [q, like, like, likeNum];

  if (usaPagina) {
    const { results } = await c.env.DB.prepare(
      `SELECT ${cols} FROM clientes c WHERE ${where} ORDER BY c.nombre_apellido COLLATE NOCASE LIMIT ? OFFSET ?`
    ).bind(...bindsBase, limite + 1, offset).all();
    const hayMas = results.length > limite;
    return c.json({ ok: true, clientes: hayMas ? results.slice(0, limite) : results, pagina, limite, hay_mas: hayMas });
  }

  const { results } = await c.env.DB.prepare(
    `SELECT ${cols} FROM clientes c WHERE ${where} ORDER BY c.nombre_apellido COLLATE NOCASE LIMIT 100`
  ).bind(...bindsBase).all();
  return c.json({ ok: true, clientes: results });
});

clientes.get("/:id", async (c) => {
  const f = await c.env.DB.prepare(`SELECT ${COLUMNAS} FROM clientes WHERE id = ?`).bind(idParam(c)).first();
  return f ? c.json({ ok: true, cliente: f }) : falla(c, 404, "Cliente no encontrado.");
});

clientes.post("/", async (c) => {
  const v = validar(await leerJson(c));
  if (typeof v === "string") return falla(c, 400, v);
  try {
    const r = await c.env.DB.prepare(
      `INSERT INTO clientes (rif_cedula, nombre_apellido, direccion, whatsapp, email) VALUES (?, ?, ?, ?, ?)`
    ).bind(v.rif, v.nombre, v.direccion, v.whatsapp, v.email).run();
    await auditar(c, c.get("usuario").id, "CLIENTE_CREAR", v.rif);
    return c.json({ ok: true, id: r.meta.last_row_id });
  } catch (e) {
    if (esUnico(e)) return falla(c, 409, "Ya existe un cliente con esa cédula o RIF.");
    throw e;
  }
});

clientes.put("/:id", async (c) => {
  const id = idParam(c), v = validar(await leerJson(c));
  if (typeof v === "string") return falla(c, 400, v);
  try {
    const r = await c.env.DB.prepare(
      `UPDATE clientes SET rif_cedula = ?, nombre_apellido = ?, direccion = ?, whatsapp = ?, email = ? WHERE id = ?`
    ).bind(v.rif, v.nombre, v.direccion, v.whatsapp, v.email, id).run();
    if (!r.meta.changes) return falla(c, 404, "Cliente no encontrado.");
    await auditar(c, c.get("usuario").id, "CLIENTE_EDITAR", `${id} ${v.rif}`);
    return c.json({ ok: true });
  } catch (e) {
    if (esUnico(e)) return falla(c, 409, "Ya existe otro cliente con esa cédula o RIF.");
    throw e;
  }
});

clientes.delete("/:id", async (c) => {
  const id = idParam(c);
  try {
    const r = await c.env.DB.prepare(`DELETE FROM clientes WHERE id = ?`).bind(id).run();
    if (!r.meta.changes) return falla(c, 404, "Cliente no encontrado.");
    await auditar(c, c.get("usuario").id, "CLIENTE_ELIMINAR", String(id));
    return c.json({ ok: true });
  } catch (e) {
    if (esForanea(e)) return falla(c, 409, "Este cliente ya tiene documentos y no se puede eliminar.");
    throw e;
  }
});

export default clientes;
