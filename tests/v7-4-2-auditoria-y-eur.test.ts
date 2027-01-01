import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { crearBaseDatosD1 } from "./d1";
import app from "../src/index";
import { migrar } from "../src/migraciones";
import { extraerTasaEurBcvHtml } from "../src/tasa-bcv";
import { eurABs, bsAEur, eurAUsd, usdAEur, aTasaE8 } from "../public/dinero.js";
import { combinarPaginasLibro } from "../public/informe-tabla.js";
import { celdaCsvSegura } from "../src/zip-export";
import { TRIGGERS_INMUTABILIDAD } from "../src/salud-bd";
import { firmarHmacLotesRespaldo, verificarHmacLotesRespaldo } from "../src/cifrado";
import { sha256LoteCanonical, calcularHashesLotes } from "../public/restaurar-nucleo.js";
import { VALOR_UT_DEFECTO_BS_CENT } from "../src/reglas-fiscales";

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

test("v7.4.2 (H-02): firma HMAC por lote valida integridad y rechaza alteración de un solo carácter", async () => {
  const datos = {
    clientes: [{ id: 1, nombre: "Ana", rif: "V-12345678-1" }],
    catalogo: [{ id: 1, nombre: "Servicio", precio_usd: 1500 }],
  };
  const hashes = await calcularHashesLotes(datos, ["clientes", "catalogo"]);
  assert.equal(hashes.clientes.length, 1);
  assert.equal(hashes.catalogo.length, 1);
  const env = { MASTER_KEY: "clave-lotes-hmac-test-32bytes-ok!!" };
  const conteos = { clientes: 1, catalogo: 1 };
  const sumas = {};
  const firma = await firmarHmacLotesRespaldo("REAL", hashes, conteos, sumas, env);
  assert.ok(firma.startsWith("hmac-lotes:v1:"));
  const ok = await verificarHmacLotesRespaldo(firma, "REAL", hashes, conteos, sumas, env);
  assert.equal(ok, true);

  const alterado = {
    clientes: hashes.clientes,
    catalogo: [await sha256LoteCanonical("catalogo", [{ id: 1, nombre: "Servicio", precio_usd: 1600 }])],
  };
  const fail = await verificarHmacLotesRespaldo(firma, "REAL", alterado, conteos, sumas, env);
  assert.equal(fail, false);
});

test("v7.4.2 (H-05): triggers de auditoría bloquean UPDATE y DELETE reciente pero permiten DELETE > 12 meses", async () => {
  const db = crearBaseDatosD1(":memory:");
  await migrar(db);
  assert.equal(TRIGGERS_INMUTABILIDAD.length, 27);

  const ahoraIso = new Date().toISOString();
  const viejaIso = new Date(Date.now() - 400 * 86400_000).toISOString();
  await db.prepare(`INSERT INTO auditoria (usuario_id, accion, detalle, creado_en) VALUES (1, 'TEST_RECIENTE', 'ok', ?)`).bind(ahoraIso).run();
  await db.prepare(`INSERT INTO auditoria (usuario_id, accion, detalle, creado_en) VALUES (1, 'TEST_VIEJA', 'ok', ?)`).bind(viejaIso).run();

  await assert.rejects(
    async () => {
      await db.prepare(`UPDATE auditoria SET detalle = 'alterado' WHERE accion = 'TEST_RECIENTE'`).run();
    },
    /no se pueden modificar|auditoria/i
  );
  await assert.rejects(
    async () => {
      await db.prepare(`DELETE FROM auditoria WHERE accion = 'TEST_RECIENTE'`).run();
    },
    /12 meses|no se pueden borrar|auditoria/i
  );

  // Registro con más de 12 meses sí puede depurarse (mantenimiento anual tras respaldo R2)
  const delVieja = await db.prepare(`DELETE FROM auditoria WHERE accion = 'TEST_VIEJA'`).run();
  assert.equal(delVieja.meta.changes, 1);
});

test("v7.4.2 (H-06): celdaCsvSegura neutraliza fórmulas tipo -2+3 conservando números con signo", () => {
  assert.equal(celdaCsvSegura("-2+3"), "'-2+3");
  assert.equal(celdaCsvSegura("+CMD|' /C calc'!A0"), "'+CMD|' /C calc'!A0");
  assert.equal(celdaCsvSegura("=SUM(A1:A2)"), "'=SUM(A1:A2)");
  assert.equal(celdaCsvSegura("-15,50"), '"-15,50"');
  assert.equal(celdaCsvSegura("-1234.56"), "-1234.56");
});

test("v7.4.2 (H-03 + Opción B): parseo EUR del mismo HTML BCV y matemática exacta BigInt", () => {
  const html = `
    <div id="euro" class="col-sm-12 col-xs-12">
      <div class="row recuadrotsmc">
        <div class="col-sm-6 col-xs-6 centrar"><strong> 51,23450000 </strong></div>
      </div>
    </div>
    <div id="dolar" class="col-sm-12 col-xs-12">
      <div class="row recuadrotsmc">
        <div class="col-sm-6 col-xs-6 centrar"><strong> 46,50000000 </strong></div>
      </div>
    </div>
  `;
  assert.equal(extraerTasaEurBcvHtml(html)?.tasa, "51.2345");
  assert.equal(extraerTasaEurBcvHtml("<html>sin bloque</html>"), null);

  const tEur = aTasaE8("51,2345");
  const tUsd = aTasaE8("46,50");
  assert.equal(eurABs(10000, tEur), 512345); // EUR 100,00 -> Bs. 5.123,45 exacto
  assert.equal(eurAUsd(10000, tEur, tUsd), 11018); // Bs. 5.123,45 / 46,50 -> $110,18 exacto
  assert.equal(bsAEur(512345, tEur), 10000);
  assert.ok(usdAEur(11018, tUsd, tEur) >= 9999 && usdAEur(11018, tUsd, tEur) <= 10001);
});

test("v7.4.2 (H-03, H-07, Opción B): stock_minimo 0, UT de plataforma heredable, moneda_referencia AMBOS y cobro EUR inmutable con guardia IGTF SPE", async () => {
  assert.equal(VALOR_UT_DEFECTO_BS_CENT, 4300);
  const db = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY: "clave-maestra-v742-pruebas-32bytes!",
    SUPER_ADMIN_EMAIL: "super@v742.test",
  };
  await migrar(db);
  const hoy = new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10);

  const inst = await reqApi(env, "/api/instalar", {
    method: "POST",
    body: {
      nombre: "COMERCIAL V742 C.A.",
      rif: "J-50742001-9",
      direccion: "Caracas",
      telefono: "04140007420",
      email: "super@v742.test",
      clave: "ClaveSegura2026!V742",
      tipo_contribuyente: "ESPECIAL",
      medio_facturacion: "APP_SENIAT",
    },
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.json));
  const cookie = inst.cookie!;

  // Por defecto AMBOS y UT 43,00
  const est = await reqApi(env, "/api/estado", { cookie });
  assert.equal(est.json?.negocio?.monedas_referencia, "AMBOS");

  // Histórico pre-COT 2026 (2026-12-30): UT Bs. 43,00; desde 2026-12-31: Art. 356 COT 2026 (MAYOR_VALOR_BCV)
  const utPre = await reqApi(env, "/api/compras/catalogo-islr?fecha=2026-12-30", { cookie });
  assert.equal(utPre.json?.unidad_tributaria_bs_cent, 4300);
  const utIni = await reqApi(env, "/api/compras/catalogo-islr", { cookie });
  assert.ok(utIni.json?.unidad_tributaria_bs_cent >= 4300);
  if (hoy >= "2026-12-31" && hoy <= "2028-12-31") {
    assert.equal(utIni.json?.unidad_tributaria_modo, "MAYOR_VALOR_BCV");
  }

  // Actualizar UT de plataforma (solo SUPER_ADMIN) y verificar herencia
  const utPut = await reqApi(env, "/api/sistema/unidad-tributaria-plataforma", {
    method: "PUT",
    cookie,
    body: { valor_bs: "45,00", vigente_desde: hoy },
  });
  assert.equal(utPut.status, 200, JSON.stringify(utPut.json));
  const utHered = await reqApi(env, "/api/compras/catalogo-islr", { cookie });
  assert.equal(utHered.json?.unidad_tributaria_bs_cent, 4500);
  assert.equal(utHered.json?.unidad_tributaria_origen, "PLATAFORMA");

  // Configurar tasas USD y EUR manuales
  const cfg = await reqApi(env, "/api/config", {
    method: "PUT",
    cookie,
    body: {
      tasa_bcv: "46,50",
      tasa_bcv_fecha: hoy,
      tasa_bcv_modo: "MANUAL",
      tasa_eur_bcv: "51,2345",
      tasa_eur_fecha: hoy,
      monedas_referencia: "AMBOS",
      confirmar_tasa_distinta: true,
    },
  });
  assert.equal(cfg.status, 200, JSON.stringify(cfg.json));

  // H-07: stock_minimo "0" permitido
  const prod = await reqApi(env, "/api/catalogo", {
    method: "POST",
    cookie,
    body: { tipo: "PRODUCTO", nombre: "Item Cero", precio_usd: "100,00", alicuota_iva: 16, controla_stock: true, stock_minimo: "0" },
  });
  assert.equal(prod.status, 200, JSON.stringify(prod.json));
  const cat = await reqApi(env, "/api/catalogo", { cookie });
  const itemCero = (cat.json?.items || []).find((x: any) => x.id === prod.json?.id);
  assert.equal(itemCero?.stock_minimo_milli, 0);

  // Crear factura SIN IGTF (SPE) para probar guardia SIN_IGTF_DIVISAS en EUR
  const cli = await reqApi(env, "/api/clientes", {
    method: "POST",
    cookie,
    body: { nombre_apellido: "Cliente EUR", rif_cedula: "J-30111222-3" },
  });
  assert.equal(cli.status, 200, JSON.stringify(cli.json));
  const borrador = await reqApi(env, "/api/documentos", {
    method: "POST",
    cookie,
    body: {
      tipo: "FACTURA",
      cliente_id: cli.json?.id,
      condicion: "CREDITO",
      dias_credito: 15,
      aplica_igtf: false,
      lineas: [{ descripcion: "Consultoría EUR", cantidad: "1", precio_usd: "100,00", alicuota_iva: 0, tipo_exencion: "EXENTA" }],
    },
  });
  assert.equal(borrador.status, 200, JSON.stringify(borrador.json));
  const em = await reqApi(env, `/api/documentos/${borrador.json?.id}/emitir`, { method: "POST", cookie, body: {} });
  assert.equal(em.status, 200, JSON.stringify(em.json));

  // Sin confirmar_sin_igtf debe responder 409 SIN_IGTF_DIVISAS
  const pagoSinConf = await reqApi(env, "/api/pagos", {
    method: "POST",
    cookie,
    body: {
      documento_id: borrador.json?.id,
      metodo: "TRANSFERENCIA",
      moneda: "EUR",
      monto: "50,00",
      tasa_eur: "51,2345",
      tasa: "46,50",
    },
  });
  assert.equal(pagoSinConf.status, 409);
  assert.equal(pagoSinConf.json?.codigo, "SIN_IGTF_DIVISAS");

  // Con confirmar_sin_igtf: true (ADMIN) registra pago EUR y congela tasa_eur_e8
  const pagoOk = await reqApi(env, "/api/pagos", {
    method: "POST",
    cookie,
    body: {
      documento_id: borrador.json?.id,
      metodo: "TRANSFERENCIA",
      moneda: "EUR",
      monto: "50,00",
      tasa_eur: "51,2345",
      tasa: "46,50",
      confirmar_sin_igtf: true,
    },
  });
  assert.equal(pagoOk.status, 200, JSON.stringify(pagoOk.json));

  const rec = await reqApi(env, `/api/pagos/${pagoOk.json?.id}`, { cookie });
  assert.equal(rec.json?.pago?.moneda, "EUR");
  assert.equal(rec.json?.pago?.tasa_eur_e8, 5123450000);
  assert.equal(rec.json?.pago?.tasa_e8, 4650000000);
  assert.equal(rec.json?.pago?.monto_usd, eurAUsd(5000, 5123450000, 4650000000));

  // Trigger pago_inmutable bloquea alterar tasa_eur_e8
  await assert.rejects(
    async () => {
      await db.prepare(`UPDATE pagos SET tasa_eur_e8 = 1 WHERE id = ?`).bind(pagoOk.json?.id).run();
    },
    /no se puede|inmutable|pago/i
  );
});

test("v7.4.2 (H-04): combinarPaginasLibro suma exacto y rechaza páginas fallidas sin totales parciales", () => {
  const p1 = {
    ok: true,
    modo: "REAL",
    tipo_contribuyente: "ORDINARIO",
    desde: "2026-12-01",
    hasta: "2026-12-31",
    filas: [
      { id: 1, estado: "EMITIDO", fecha_emision: "2026-12-01", es_nota_credito: 0, es_nota_debito: 0, exenta_bs: 0, exonerada_bs: 0, no_sujeta_bs: 0, igtf_bs: 0, igtf_usd: 0, total_bs: 11600, total_usd: 116, impuestos: [{ alicuota_cent: 1600, base_bs: 10000, iva_bs: 1600 }] },
    ],
    retenciones_periodo: [{ pago_id: 9, iva_retenido_bs: 1200, factura_en_periodo: true }],
  };
  const p2 = {
    ok: true,
    modo: "REAL",
    tipo_contribuyente: "ORDINARIO",
    desde: "2026-12-01",
    hasta: "2026-12-31",
    filas: [
      { id: 2, estado: "EMITIDO", fecha_emision: "2026-12-02", es_nota_credito: 0, es_nota_debito: 0, exenta_bs: 5000, exonerada_bs: 0, no_sujeta_bs: 0, igtf_bs: 0, igtf_usd: 0, total_bs: 5000, total_usd: 50, impuestos: [{ alicuota_cent: 0, base_bs: 5000, iva_bs: 0, exenta_bs: 5000, exonerada_bs: 0, no_sujeta_bs: 0 }] },
    ],
    retenciones_periodo: [],
  };
  const comb = combinarPaginasLibro("ventas", [p1, p2]);
  assert.equal(comb.total_bs, 16600);
  assert.equal(comb.total_usd, 166);
  assert.equal(comb.ventas_exentas_bs, 5000);
  assert.equal(comb.iva_retenido_bs, 1200);
  assert.equal(comb.alicuotas.length, 2);

  assert.throws(() => combinarPaginasLibro("ventas", [p1, { ok: false }]), /parciales|falló/i);
});

test("v7.4.2 (H-08): portada y sitio EXENET con textos precisos", () => {
  const appJs = fs.readFileSync(path.join(process.cwd(), "public/app.js"), "utf8");
  assert.match(appJs, /Ref\. ilustrativa/);
  assert.match(appJs, /solo SPE/);
  assert.match(appJs, /Preparado para conectarse con <b>The Factory HKA<\/b>/);
  const exenetPath = path.join(process.cwd(), "exenetve-site/index.html");
  if (fs.existsSync(exenetPath)) {
    const exenetHtml = fs.readFileSync(exenetPath, "utf8");
    assert.match(exenetHtml, /10\+ años/);
    assert.match(exenetHtml, /UT Art\. 356 COT 2026/);
  }
});
