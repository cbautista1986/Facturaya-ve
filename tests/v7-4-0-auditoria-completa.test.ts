import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { crearBaseDatosD1 } from "./d1";
import app from "../src/index";
import { migrar } from "../src/migraciones";
import { generarXmlRetencionIslrSeniat } from "../src/reglas-fiscales";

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

async function prepararNegocio(tipoContribuyente: "FORMAL" | "ORDINARIO" | "ESPECIAL" = "ORDINARIO") {
  const db = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY: "clave-maestra-v740-audit-pruebas-32b!",
    SUPER_ADMIN_EMAIL: "super@v740.test",
  };
  await migrar(db);
  const hoy = new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10);
  const inst = await reqApi(env, "/api/instalar", {
    method: "POST",
    body: {
      nombre: "COMERCIAL V740 C.A.",
      rif: "J-50740001-1",
      direccion: "Av. Principal Caracas",
      telefono: "04140007400",
      email: "super@v740.test",
      clave: "ClaveSegura2026!V740",
      tipo_contribuyente: tipoContribuyente,
      medio_facturacion: "APP_SENIAT",
    },
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.json));
  const cookie = inst.cookie!;
  await reqApi(env, "/api/config", {
    method: "PUT",
    cookie,
    body: { tasa_bcv: "100", tasa_bcv_fecha: hoy, tasa_bcv_modo: "MANUAL", confirmar_tasa_distinta: true },
  });
  return { db, env, cookie, hoy };
}

test("v7.4.0 Alta: NC rechaza renglón con orden duplicado (400) y migración 0034 impide duplicar orden en BD", async () => {
  const { db, env, cookie } = await prepararNegocio("ORDINARIO");

  const cli = await reqApi(env, "/api/clientes", {
    method: "POST",
    cookie,
    body: { rif_cedula: "J-40123456-7", nombre_apellido: "Cliente Prueba NC C.A.", direccion: "Caracas" },
  });
  assert.equal(cli.status, 200);

  const borrador = await reqApi(env, "/api/documentos", {
    method: "POST",
    cookie,
    body: {
      tipo: "FACTURA",
      cliente_id: cli.json?.id,
      lineas: [{ tipo: "SERVICIO", descripcion: "Consultoría IT", cantidad: "5", precio_usd: "10,00", alicuota_iva: 16 }],
    },
  });
  assert.equal(borrador.status, 200, JSON.stringify(borrador.json));
  const docId = borrador.json?.doc?.id ?? borrador.json?.id;

  const em = await reqApi(env, `/api/documentos/${docId}/emitir`, { method: "POST", cookie, body: {} });
  assert.equal(em.status, 200, JSON.stringify(em.json));

  // Dos filas en la misma solicitud con el mismo orden = 1 -> HTTP 400 (antes pasaban ambas si cada una <= disponible)
  const ncDup = await reqApi(env, `/api/documentos/${docId}/devolver`, {
    method: "POST",
    cookie,
    body: {
      motivo: "Devolución parcial",
      usar_tasa_factura: true,
      lineas: [
        { orden: 1, cantidad: "3" },
        { orden: 1, cantidad: "3" },
      ],
    },
  });
  assert.equal(ncDup.status, 400, JSON.stringify(ncDup.json));

  // Índice único idx_doc_renglon_orden impide insertar un renglón duplicado por orden a nivel SQL (en un BORRADOR)
  const borradorDup = await reqApi(env, "/api/documentos", {
    method: "POST",
    cookie,
    body: {
      tipo: "FACTURA",
      cliente_id: cli.json?.id,
      lineas: [{ tipo: "SERVICIO", descripcion: "Renglón base", cantidad: "1", precio_usd: "10,00", alicuota_iva: 16 }],
    },
  });
  const borradorDupId = borradorDup.json?.doc?.id ?? borradorDup.json?.id;
  await assert.rejects(
    () =>
      db
        .prepare(
          `INSERT INTO documento_renglones (documento_id, orden, tipo, descripcion, cantidad_milli, precio_usd, alicuota_cent, monto_usd, monto_bs)
           VALUES (?, 1, 'SERVICIO', 'Dup', 1000, 100, 1600, 100, 10000)`
        )
        .bind(borradorDupId)
        .run(),
    /UNIQUE/i
  );

  // Anular una NC dos veces seguidas debe responder 409 (no 500)
  const ncOk = await reqApi(env, `/api/documentos/${docId}/devolver`, {
    method: "POST",
    cookie,
    body: { motivo: "Ajuste", usar_tasa_factura: true, lineas: [{ orden: 1, cantidad: "1" }] },
  });
  assert.equal(ncOk.status, 200, JSON.stringify(ncOk.json));
  const ncId = ncOk.json?.doc?.id ?? ncOk.json?.id;

  const [a1, a2] = await Promise.all([
    reqApi(env, `/api/documentos/${ncId}/anular`, { method: "POST", cookie, body: { motivo: "Error de emisión" } }),
    reqApi(env, `/api/documentos/${ncId}/anular`, { method: "POST", cookie, body: { motivo: "Error de emisión" } }),
  ]);
  const estados = [a1.status, a2.status].sort((x, y) => x - y);
  assert.deepEqual(estados, [200, 409]);
});

test("v7.4.0 Alta: XML ISLR no rellena código vacío con 001", () => {
  const xml = generarXmlRetencionIslrSeniat("J-50740001-1", "202612", [
    {
      proveedor_rif: "J-40112233-4",
      factura_numero: "FAC-1",
      control_numero: "00-1",
      fecha_operacion: "2026-12-27",
      concepto_codigo: "",
      base_imponible_bs: 100000,
      porcentaje_cent: 200,
    },
  ]);
  assert.match(xml, /<CodigoConcepto><\/CodigoConcepto>/);
  assert.doesNotMatch(xml, /<CodigoConcepto>001<\/CodigoConcepto>/);
});

test("v7.4.0 Media: Contingencia valida IVA manual (400) y bloquea IVA en Contribuyente Formal", async () => {
  const { env: envOrd, cookie: cOrd, hoy } = await prepararNegocio("ORDINARIO");
  const badIva = await reqApi(envOrd, "/api/contingencia", {
    method: "POST",
    cookie: cOrd,
    body: {
      tipo_documento: "FACTURA",
      numero_talonario: "000123",
      control_talonario: "00-000123",
      fecha_emision: hoy,
      motivo_contingencia: "Falla eléctrica prolongada",
      cliente_rif: "V-12345678",
      cliente_nombre: "Cliente Contingencia",
      base_16_bs: "100,00",
      iva_16_bs: "abc",
    },
  });
  assert.equal(badIva.status, 400, JSON.stringify(badIva.json));

  const customIva = await reqApi(envOrd, "/api/contingencia", {
    method: "POST",
    cookie: cOrd,
    body: {
      tipo_documento: "FACTURA",
      numero_talonario: "000124",
      control_talonario: "00-000124",
      fecha_emision: hoy,
      motivo_contingencia: "Falla de conectividad",
      cliente_rif: "V-12345678",
      cliente_nombre: "Cliente Contingencia",
      base_16_bs: "100,00",
      iva_16_bs: "16,05",
    },
  });
  assert.equal(customIva.status, 200, JSON.stringify(customIva.json));
  assert.equal(customIva.json?.documento?.iva_16_bs, 1605);

  const { env: envFor, cookie: cFor } = await prepararNegocio("FORMAL");
  const formalIva = await reqApi(envFor, "/api/contingencia", {
    method: "POST",
    cookie: cFor,
    body: {
      tipo_documento: "FACTURA",
      numero_talonario: "000125",
      control_talonario: "00-000125",
      fecha_emision: hoy,
      motivo_contingencia: "Falla eléctrica local",
      cliente_rif: "V-12345678",
      cliente_nombre: "Cliente Formal",
      exenta_bs: "100,00",
      iva_16_bs: "16,00",
    },
  });
  assert.equal(formalIva.status, 400, JSON.stringify(formalIva.json));
});

test("v7.4.0 Media: Compras permite mismo número entre modo/tipo distinto y reversa stock usando co.modo", async () => {
  const { db, env, cookie, hoy } = await prepararNegocio("ORDINARIO");
  const prov = await reqApi(env, "/api/proveedores", {
    method: "POST",
    cookie,
    body: { nombre: "Proveedor Alpha C.A.", rif: "J-40998877-6" },
  });
  assert.equal(prov.status, 200);
  const provId = prov.json?.id;

  const prod = await reqApi(env, "/api/catalogo", {
    method: "POST",
    cookie,
    body: { tipo: "PRODUCTO", nombre: "Repuesto X", precio_usd: "10,00", alicuota_iva: 16, lleva_stock: true, stock_actual: 5 },
  });
  assert.equal(prod.status, 200, JSON.stringify(prod.json));
  const prodId = prod.json?.id;

  // Colocar negocio en modo PRACTICA antes de registrar c1 y cNc para verificar luego la reversión con co.modo
  await db.prepare(`INSERT OR REPLACE INTO ajustes (clave, valor) VALUES ('modo', 'PRACTICA')`).run();

  const c1 = await reqApi(env, "/api/compras", {
    method: "POST",
    cookie,
    body: {
      proveedor_id: provId,
      tipo_documento: "FACTURA",
      factura_numero: "DUP-001",
      fecha: hoy,
      lineas: [{ tipo: "PRODUCTO", producto_id: prodId, cantidad: "2", costo_usd: "5,00", alicuota_iva: 16 }],
    },
  });
  assert.equal(c1.status, 200, JSON.stringify(c1.json));
  const c1Id = c1.json?.id;

  // Mismo proveedor y mismo factura_numero en NOTA_CREDITO -> permitido por idx_compra_factura_modo_tipo
  const cNc = await reqApi(env, "/api/compras", {
    method: "POST",
    cookie,
    body: {
      proveedor_id: provId,
      tipo_documento: "NOTA_CREDITO",
      factura_numero: "DUP-001",
      compra_afectada_id: c1Id,
      fecha: hoy,
      lineas: [{ tipo: "GASTO", categoria: "MANTENIMIENTO", descripcion: "Ajuste NC", cantidad: "1", costo_usd: "2,00", alicuota_iva: 16 }],
    },
  });
  assert.equal(cNc.status, 200, JSON.stringify(cNc.json));

  const cNcId = cNc.json?.id;
  // Mismo número en REAL cuando c1 es PRACTICA -> también permitido por índice único
  const idx = await db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_compra_factura_modo_tipo'`)
    .first<{ name: string }>();
  assert.equal(idx?.name, "idx_compra_factura_modo_tipo");

  // Simular cambio de modo en ajustes a REAL antes de anular la compra c1 de PRACTICA (anulando antes su NC asociada)
  await db.prepare(`INSERT OR REPLACE INTO ajustes (clave, valor) VALUES ('modo', 'REAL')`).run();
  const anNc = await reqApi(env, `/api/compras/${cNcId}/anular`, {
    method: "POST",
    cookie,
    body: { motivo: "Anular NC previa para liberar factura" },
  });
  assert.equal(anNc.status, 200, JSON.stringify(anNc.json));

  const an = await reqApi(env, `/api/compras/${c1Id}/anular`, {
    method: "POST",
    cookie,
    body: { motivo: "Compra cargada por error en práctica" },
  });
  assert.equal(an.status, 200, JSON.stringify(an.json));

  const mov = await db
    .prepare(`SELECT modo, tipo FROM movimientos_stock WHERE compra_id = ? AND tipo = 'ANULACION_COMPRA' ORDER BY id DESC LIMIT 1`)
    .bind(c1Id)
    .first<{ modo: string; tipo: string }>();
  assert.equal(mov?.modo, "PRACTICA", "La reversión de stock debe conservar el modo original de la compra");
});

test("v7.4.0 Media: Guías validan precio/alícuota/Formal, usan RETURNING * y devuelven 409 en doble anulación", async () => {
  const { env: envOrd, cookie: cOrd } = await prepararNegocio("ORDINARIO");

  const baseGuia = {
    cliente_rif: "J-40555666-7",
    cliente_nombre: "Destinatario Guía C.A.",
    origen: "Caracas Centro",
    destino: "Valencia Norte",
    motivo_traslado: "Venta",
  };

  const badPrecio = await reqApi(envOrd, "/api/guias", {
    method: "POST",
    cookie: cOrd,
    body: { ...baseGuia, lineas: [{ descripcion: "Caja de repuestos", cantidad: "1", precio_usd: "0", alicuota_iva: 16 }] },
  });
  assert.equal(badPrecio.status, 400, JSON.stringify(badPrecio.json));

  const badAlic = await reqApi(envOrd, "/api/guias", {
    method: "POST",
    cookie: cOrd,
    body: { ...baseGuia, lineas: [{ descripcion: "Caja de repuestos", cantidad: "1", precio_usd: "10,00", alicuota_iva: 12 }] },
  });
  assert.equal(badAlic.status, 400, JSON.stringify(badAlic.json));

  const gOk = await reqApi(envOrd, "/api/guias", {
    method: "POST",
    cookie: cOrd,
    body: { ...baseGuia, lineas: [{ descripcion: "Caja de repuestos", cantidad: "2", precio_usd: "15,00", alicuota_iva: 16 }] },
  });
  assert.equal(gOk.status, 200, JSON.stringify(gOk.json));
  const guiaId = gOk.json?.guia?.id;
  assert.ok(guiaId > 0, "Debe retornar la guía insertada vía RETURNING *");

  const [an1, an2] = await Promise.all([
    reqApi(envOrd, `/api/guias/${guiaId}/anular`, { method: "POST", cookie: cOrd, body: { motivo: "Despacho cancelado" } }),
    reqApi(envOrd, `/api/guias/${guiaId}/anular`, { method: "POST", cookie: cOrd, body: { motivo: "Despacho cancelado" } }),
  ]);
  assert.deepEqual([an1.status, an2.status].sort((x, y) => x - y), [200, 409]);

  const { env: envFor, cookie: cFor } = await prepararNegocio("FORMAL");
  const formalIvaGuia = await reqApi(envFor, "/api/guias", {
    method: "POST",
    cookie: cFor,
    body: { ...baseGuia, lineas: [{ descripcion: "Material formal", cantidad: "1", precio_usd: "10,00", alicuota_iva: 16 }] },
  });
  assert.equal(formalIvaGuia.status, 400, JSON.stringify(formalIvaGuia.json));
});

test("v7.4.0 Media y Baja: Modal confirmar(), PDF multipágina/peso/pie dinámico, DOC_CORREO y sin fallback 001", () => {
  const comunJs = fs.readFileSync(path.resolve("public/comun.js"), "utf8");
  assert.match(comunJs, /export function confirmar\(/);
  assert.match(comunJs, /modal-fondo/);

  const estilosCss = fs.readFileSync(path.resolve("public/estilos.css"), "utf8");
  assert.match(estilosCss, /\.modal-fondo\b/);
  assert.match(estilosCss, /\.modal-caja\b/);

  const facturaJs = fs.readFileSync(path.resolve("public/factura.js"), "utf8");
  assert.match(facturaJs, /await confirmar\(aviso1/);
  assert.doesNotMatch(facturaJs, /confirm\(aviso1\)/);

  const pdfJs = fs.readFileSync(path.resolve("public/pdf.js"), "utf8");
  assert.match(pdfJs, /indicar antes del traslado — SNAT\/2026\/00093/);
  assert.match(pdfJs, /const dibujarMarcasGuia = \(\) =>/);
  assert.match(pdfJs, /const dibujarCabeceraTablaGuia = \(\) =>/);
  assert.match(pdfJs, /let tamPieImp = 6\.8;/);
  assert.match(pdfJs, /while \(tamPieImp > 5\.0/);

  const informeTablaJs = fs.readFileSync(path.resolve("public/informe-tabla.js"), "utf8");
  assert.match(informeTablaJs, /f\.concepto_codigo \|\| "—"/);
  assert.doesNotMatch(informeTablaJs, /f\.concepto_codigo \|\| "001"/);

  const informesTs = fs.readFileSync(path.resolve("src/rutas/informes.ts"), "utf8");
  assert.doesNotMatch(informesTs, /concepto_codigo \?\? "001"/);

  const docsTs = fs.readFileSync(path.resolve("src/rutas/documentos.ts"), "utf8");
  assert.match(docsTs, /if \(!esPdfValido\(bytes\)\)/);
  assert.match(docsTs, /Nota de Crédito NC-\$\{docNumPad\}/);
  assert.match(docsTs, /Nota de Débito ND-\$\{docNumPad\}/);
  assert.match(docsTs, /Factura \$\{docNumPad\}/);

  const respaldosTs = fs.readFileSync(path.resolve("src/respaldos-r2.ts"), "utf8");
  assert.match(respaldosTs, /no sustituye la custodia fiscal/i);
});
