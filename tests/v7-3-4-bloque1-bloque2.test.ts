import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { crearBaseDatosD1 } from "./d1";
import app from "../src/index";
import { migrar } from "../src/migraciones";
import {
  CATALOGO_ISLR_1808,
  buscarConceptoIslr1808,
  codigoIslrSegunPersona,
} from "../src/reglas-fiscales";

async function reqApi(
  env: Record<string, unknown>,
  ruta: string,
  opts: { method?: string; body?: unknown; cookie?: string } = {}
): Promise<{ status: number; json: Record<string, any> | null; cookie: string | null }> {
  const headers: Record<string, string> = { Origin: "https://facturayave.com" };
  if (opts.cookie) headers.Cookie = opts.cookie;
  let body: string | undefined;
  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  const res = await app.fetch(
    new Request(`https://facturayave.com${ruta}`, {
      method: opts.method ?? "GET",
      headers,
      body,
    }),
    env as any
  );
  const setCookie = res.headers.get("set-cookie");
  const m = setCookie ? /sid=[^;]+/.exec(setCookie) : null;
  let json: Record<string, any> | null = null;
  try {
    json = (await res.json()) as Record<string, any>;
  } catch {
    json = null;
  }
  return { status: res.status, json, cookie: m ? m[0] : null };
}

test("v7.3.4 Bloque 2: Catálogo ISLR Decreto 1.808 distingue códigos PNR/PJD y API persiste código según proveedor", async () => {
  const hon = buscarConceptoIslr1808("002");
  assert.ok(hon, "Honorarios debe encontrarse por código PNR 002");
  assert.equal(hon.codigo_pn, "002");
  assert.equal(hon.codigo_pj, "004");
  assert.equal(codigoIslrSegunPersona(hon, false), "002");
  assert.equal(codigoIslrSegunPersona(hon, true), "004");
  assert.equal(buscarConceptoIslr1808("001"), undefined, "001 corresponde a sueldos, no honorarios");

  const obr = buscarConceptoIslr1808("053");
  assert.ok(obr, "Obras y servicios técnicos debe encontrarse por 053");
  assert.equal(obr.codigo_pn, "053");
  assert.equal(obr.codigo_pj, "055");
  assert.equal(codigoIslrSegunPersona(obr, false), "053");
  assert.equal(codigoIslrSegunPersona(obr, true), "055");

  const pendientes = CATALOGO_ISLR_1808.filter((c) => c.por_confirmar_contador);
  assert.ok(pendientes.length >= 4, "Conceptos pendientes de confirmar por contador deben estar marcados");

  const db = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY: "clave-maestra-v734-islr-pruebas-32b!",
    SUPER_ADMIN_EMAIL: "super@v734.test",
  };
  await migrar(db);

  const inst = await reqApi(env, "/api/instalar", {
    method: "POST",
    body: {
      nombre: "COMERCIAL V734 C.A.",
      rif: "J-50734001-1",
      direccion: "Caracas",
      telefono: "04140007340",
      email: "super@v734.test",
      clave: "ClaveSegura2026!V734",
      tipo_contribuyente: "ESPECIAL",
      medio_facturacion: "APP_SENIAT",
    },
  });
  assert.equal(inst.status, 200);
  const cookie = inst.cookie!;

  const hoy = new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10);
  await reqApi(env, "/api/config", {
    method: "PUT",
    cookie,
    body: { tasa_bcv: "100", tasa_bcv_fecha: hoy, tasa_bcv_modo: "MANUAL", confirmar_tasa_distinta: true },
  });

  // Proveedor PJ -> al enviar concepto_codigo "053" guarda "055" y espera 2%
  const provPj = await reqApi(env, "/api/proveedores", {
    method: "POST",
    cookie,
    body: {
      nombre: "Servicios Técnicos Alpha C.A.",
      rif: "J-40112233-4",
      direccion: "Av. Principal Caracas",
      email: "alpha@proveedor.test",
    },
  });
  const compPj = await reqApi(env, "/api/compras", {
    method: "POST",
    cookie,
    body: {
      proveedor_id: provPj.json?.id,
      factura_numero: "FAC-PJ-055",
      fecha: hoy,
      lineas: [{ tipo: "GASTO", categoria: "MANTENIMIENTO", descripcion: "Servicio técnico", cantidad: "1", costo_usd: "100,00", alicuota_iva: 16 }],
    },
  });
  const retPj = await reqApi(env, `/api/compras/${compPj.json?.id}/retenciones`, {
    method: "POST",
    cookie,
    body: { tipo_impuesto: "ISLR", concepto_codigo: "053", fecha_retencion: hoy },
  });
  assert.equal(retPj.status, 200, JSON.stringify(retPj.json));
  assert.equal(retPj.json?.retencion?.concepto_codigo, "055");
  assert.equal(retPj.json?.retencion?.porcentaje_cent, 200);

  // Detalle de compra devuelve domicilio y correo del proveedor para comprobante PDF
  const detPj = await reqApi(env, `/api/compras/${compPj.json?.id}`, { cookie });
  assert.equal(detPj.status, 200);
  const retRow = detPj.json?.retenciones?.[0];
  assert.equal(retRow?.proveedor_direccion, "Av. Principal Caracas");
  assert.equal(retRow?.proveedor_email, "alpha@proveedor.test");

  // Proveedor PN -> al enviar concepto_codigo "053" guarda "053" y espera 1%
  const provPn = await reqApi(env, "/api/proveedores", {
    method: "POST",
    cookie,
    body: { nombre: "Técnico Independiente", rif: "V-18112233-4" },
  });
  const compPn = await reqApi(env, "/api/compras", {
    method: "POST",
    cookie,
    body: {
      proveedor_id: provPn.json?.id,
      factura_numero: "FAC-PN-053",
      fecha: hoy,
      lineas: [{ tipo: "GASTO", categoria: "MANTENIMIENTO", descripcion: "Soporte técnico", cantidad: "1", costo_usd: "100,00", alicuota_iva: 0 }],
    },
  });
  const retPn = await reqApi(env, `/api/compras/${compPn.json?.id}/retenciones`, {
    method: "POST",
    cookie,
    body: { tipo_impuesto: "ISLR", concepto_codigo: "053", fecha_retencion: hoy },
  });
  assert.equal(retPn.status, 200, JSON.stringify(retPn.json));
  assert.equal(retPn.json?.retencion?.concepto_codigo, "053");
  assert.equal(retPn.json?.retencion?.porcentaje_cent, 100);
});

test("v7.3.4 Bloque 1 y 2: PDF, UI NC/ISLR y textos legales (SNAT/2026/00093, APP_SENIAT, Art. 44, PREFIJO y sin lectura en mora)", () => {
  const pdfJs = fs.readFileSync(path.resolve("public/pdf.js"), "utf8");
  assert.match(pdfJs, /CONTROL INTERNO/);
  assert.match(pdfJs, /Ejemplar de control interno · Sin validez fiscal ni derecho a crédito fiscal/);
  assert.match(pdfJs, /Respaldo administrativo\. Documento fiscal sujeto a emisión por medio autorizado \(SNAT\/2026\/00093\)\./);
  assert.match(pdfJs, /CONTRIBUYENTES FORMALES DEL IVA/);
  assert.match(pdfJs, /a\.m\./);
  assert.match(pdfJs, /p\.m\./);
  assert.match(pdfJs, / \(E\)/);
  assert.match(pdfJs, /Fecha de entrega/);
  assert.match(pdfJs, /Domicilio:/);
  assert.match(pdfJs, /Correo:/);
  assert.match(pdfJs, /Peso \/ capacidad \/ volumen:/);

  const facturaJs = fs.readFileSync(path.resolve("public/factura.js"), "utf8");
  assert.match(facturaJs, /<option value="1" selected>/);
  assert.doesNotMatch(facturaJs, /estándar SENIAT/i);

  const manualHtml = fs.readFileSync(path.resolve("public/manual.html"), "utf8");
  assert.doesNotMatch(manualHtml, /estándar SENIAT/i);

  const comprasJs = fs.readFileSync(path.resolve("public/compras.js"), "utf8");
  assert.match(comprasJs, /confirmar contador/);
  assert.match(comprasJs, /\? "055" : "053"/);

  const terminos = fs.readFileSync(path.resolve("public/terminos.html"), "utf8");
  const privacidad = fs.readFileSync(path.resolve("public/privacidad.html"), "utf8");
  for (const html of [terminos, privacidad]) {
    assert.doesNotMatch(html, /<script/i);
    assert.match(html, /Art\. 44/);
    assert.match(html, /prefijo/i);
    assert.match(html, /Sistema Digital SENIAT/);
    assert.match(html, /AES-256-GCM/);
    assert.match(html, /HMAC/);
  }
  assert.match(terminos, /USD 5,00\/mes/);
  assert.match(terminos, /USD 10,00\/mes/);
  assert.match(terminos, /dolo o culpa grave/i);
  assert.match(terminos, /sin condicionar(?:lo)? al pago/i);
  assert.doesNotMatch(terminos, /modo lectura/i);
  assert.match(privacidad, /encargado/i);
  assert.match(privacidad, /72 horas/);
  assert.match(privacidad, /2FA/);
});
