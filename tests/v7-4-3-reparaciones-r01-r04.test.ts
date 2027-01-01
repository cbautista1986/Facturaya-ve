import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import worker from "../src/index";
import { crearBaseDatosD1 } from "./d1";
import { migrar } from "../src/migraciones";
import { esFlagVerdadero, fechaCaracas } from "../src/comun";
import { calcularDesgloseEfectivo } from "../src/pagos-conciliacion";
import { bsAEur, bsAUsd, eurABs, usdABs } from "../public/dinero.js";

async function reqApi(
  env: Record<string, unknown>,
  ruta: string,
  opts: { method?: string; cookie?: string; body?: unknown } = {}
): Promise<{ status: number; json: any; cookie: string | null }> {
  const headers: Record<string, string> = {
    Origin: "https://facturayave.com",
  };
  if (opts.cookie) headers.Cookie = opts.cookie;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  const res = await worker.fetch(
    new Request(`https://facturayave.com${ruta}`, {
      method: opts.method || "GET",
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    }),
    env as any
  );
  const setCookie = res.headers.get("set-cookie");
  const cookie = setCookie ? setCookie.split(";")[0] : opts.cookie ?? null;
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, cookie };
}

test("v7.4.3 (R-01): esFlagVerdadero rechaza cadenas falsas y solo acepta literales verdaderos", () => {
  for (const ok of [true, 1, "1", "true", "on"]) {
    assert.equal(esFlagVerdadero(ok), true, `Debió aceptar ${JSON.stringify(ok)}`);
  }
  for (const no of [false, 0, "0", "false", "FALSE", "no", "off", "", " ", null, undefined, {}, []]) {
    assert.equal(esFlagVerdadero(no), false, `Debió rechazar ${JSON.stringify(no)}`);
  }
});

test("v7.4.3 (R-01 + R-02 + R-03): flags falsos bloqueados, vigencia EUR real y efectivo EUR con vuelto BigInt", async () => {
  const db = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY: "llave-maestra-v743-pruebas-32bytes!",
    SUPER_ADMIN_EMAIL: "super@v743.test",
  };
  await migrar(db);
  const hoy = fechaCaracas();

  const inst = await reqApi(env, "/api/instalar", {
    method: "POST",
    body: {
      nombre: "EMPRESA V743 C.A.",
      rif: "J-50007430-1",
      direccion: "Caracas",
      telefono: "04140007430",
      email: "super@v743.test",
      clave: "ClaveSegura2027!V743",
      tipo_contribuyente: "ORDINARIO",
      medio_facturacion: "APP_SENIAT",
    },
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.json));
  const cookie = inst.cookie!;

  // Tasas iniciales: USD 100,00 (hoy) y EUR 110,00 (hoy)
  const cfg = await reqApi(env, "/api/config", {
    method: "PUT",
    cookie,
    body: { tasa_bcv_modo: "MANUAL", tasa_bcv: "100,00", tasa_eur_modo: "MANUAL", tasa_eur_bcv: "110,00", confirmar_tasa_distinta: true },
  });
  assert.equal(cfg.status, 200, JSON.stringify(cfg.json));
  await db.prepare(`UPDATE perfil_emisor SET tasa_bcv = '100', tasa_bcv_fecha = ?, tasa_eur_bcv = '110', tasa_eur_fecha = ? WHERE id = 1`).bind(hoy, hoy).run();

  // Salir a Modo REAL
  const real = await reqApi(env, "/api/sistema/salir-en-vivo", {
    method: "POST",
    cookie,
    body: { primer_factura: 1, primer_nota_credito: 1, primer_nota_debito: 1, primer_control: 1, primer_presupuesto: 1, primer_recibo: 1, confirmo: true },
  });
  assert.equal(real.status, 200, JSON.stringify(real.json));

  // Cliente, proveedor y factura emitida por $100 + IVA 16% = $116
  const cli = await reqApi(env, "/api/clientes", {
    method: "POST",
    cookie,
    body: { rif_cedula: "J-30743001-2", nombre_apellido: "Cliente V743 C.A.", direccion: "Caracas" },
  });
  assert.equal(cli.status, 200);
  const prov = await reqApi(env, "/api/proveedores", {
    method: "POST",
    cookie,
    body: { rif: "J-30743002-0", nombre: "Proveedor V743 C.A." },
  });
  assert.equal(prov.status, 200);
  const bor = await reqApi(env, "/api/documentos", {
    method: "POST",
    cookie,
    body: { tipo: "FACTURA", cliente_id: cli.json.id, condicion: "CONTADO", lineas: [{ descripcion: "Servicio V743", cantidad: "1", precio_usd: "100,00", alicuota_iva: 16 }] },
  });
  assert.equal(bor.status, 200);
  const em = await reqApi(env, `/api/documentos/${bor.json.id}/emitir`, { method: "POST", cookie, body: {} });
  assert.equal(em.status, 200);
  const docId = bor.json.id;

  // R-01: confirmar_tasa_distinta: "false" y "0" deben devolver 409 TASA_DISTINTA en pagos, compras y contingencia
  for (const flagFalso of ["false", "0"]) {
    const pBad = await reqApi(env, "/api/pagos", {
      method: "POST",
      cookie,
      body: { documento_id: docId, metodo: "TRANSFERENCIA", moneda: "BS", monto: "1000,00", tasa: "150,00", fecha: hoy, confirmar_tasa_distinta: flagFalso },
    });
    assert.equal(pBad.status, 409, `pagos debió bloquear ${flagFalso}: ${JSON.stringify(pBad.json)}`);
    assert.equal(pBad.json?.codigo, "TASA_DISTINTA");

    const cBad = await reqApi(env, "/api/compras", {
      method: "POST",
      cookie,
      body: {
        proveedor_id: prov.json.id,
        factura_numero: `F-${flagFalso}`,
        fecha: hoy,
        tasa_bcv: "150,00",
        confirmar_tasa_distinta: flagFalso,
        lineas: [{ tipo: "GASTO", descripcion: "Gasto prueba", cantidad: "1", costo_usd: "10,00", alicuota_iva: 16 }],
      },
    });
    assert.equal(cBad.status, 409, `compras debió bloquear ${flagFalso}: ${JSON.stringify(cBad.json)}`);
    assert.equal(cBad.json?.codigo, "TASA_DISTINTA");

    const kBad = await reqApi(env, "/api/contingencia", {
      method: "POST",
      cookie,
      body: {
        tipo_documento: "FACTURA",
        numero_talonario: `CONT-${flagFalso}`,
        control_talonario: `00-743000${flagFalso === "0" ? "1" : "2"}`,
        fecha_emision: hoy,
        cliente_nombre: "Cliente Cont",
        cliente_rif: "V-12345678-1",
        tasa_bcv: "150,00",
        confirmar_tasa_distinta: flagFalso,
        motivo_contingencia: "Falla prueba R-01",
        lineas: [{ descripcion: "Servicio cont", cantidad: "1", precio_usd: "10,00", alicuota_iva: 16 }],
      },
    });
    assert.equal(kBad.status, 409, `contingencia debió bloquear ${flagFalso}: ${JSON.stringify(kBad.json)}`);
    assert.equal(kBad.json?.codigo, "TASA_DISTINTA");
  }

  // R-02: tasa_bcv_fecha = hoy (USD vigente) pero tasa_eur_fecha vencida -> pago EUR en REAL debe devolver 409 TASA_DESACTUALIZADA
  await db.prepare(`UPDATE perfil_emisor SET tasa_eur_fecha = '2025-01-02' WHERE id = 1`).run();
  const eurVieja = await reqApi(env, "/api/pagos", {
    method: "POST",
    cookie,
    body: { documento_id: docId, metodo: "EFECTIVO", moneda: "EUR", monto: "10,00", fecha: hoy },
  });
  assert.equal(eurVieja.status, 409, JSON.stringify(eurVieja.json));
  assert.equal(eurVieja.json?.codigo, "TASA_DESACTUALIZADA");
  assert.match(String(eurVieja.json?.error || ""), /BCV EUR/i);

  // R-03: con confirmar_tasa_vieja: true + billetes EUR (1 billete de 20€ para aplicar 10€) + vuelto en USD
  const eurEf = await reqApi(env, "/api/pagos", {
    method: "POST",
    cookie,
    body: {
      documento_id: docId,
      metodo: "EFECTIVO",
      moneda: "EUR",
      monto: "10,00",
      billetes: [{ denominacion_cent: 2000, cantidad: 1 }],
      vuelto_moneda: "USD",
      fecha: hoy,
      confirmar_tasa_vieja: true,
    },
  });
  assert.equal(eurEf.status, 200, JSON.stringify(eurEf.json));

  const pagoRow = await db.prepare(`SELECT detalle_efectivo_json, tasa_eur_e8 FROM pagos WHERE id = ?`).bind(eurEf.json.id).first<{ detalle_efectivo_json: string; tasa_eur_e8: number }>();
  assert.ok(pagoRow?.detalle_efectivo_json, "Debe guardar detalle_efectivo_json para EUR");
  const det = JSON.parse(pagoRow!.detalle_efectivo_json);
  assert.equal(det.moneda, "EUR");
  assert.equal(det.recibido_cent, 2000);
  assert.equal(det.aplicado_cent, 1000);
  assert.equal(det.vuelto_cent, 1000);
  assert.equal(det.vuelto_moneda, "USD");
  // 10€ * 110 Bs/EUR = 1.100 Bs; / 100 Bs/USD = $11,00 exacto
  assert.equal(det.vuelto_entregado_cent, 1100);
  assert.equal(det.vuelto_tasa_eur_e8, 11000000000);
  assert.equal(det.vuelto_tasa_e8, 10000000000);

  const auditOverride = await db
    .prepare(`SELECT detalle FROM auditoria WHERE accion = 'TASA_VIEJA_OVERRIDE' ORDER BY id DESC LIMIT 1`)
    .first<{ detalle: string }>();
  assert.match(String(auditOverride?.detalle || ""), /fecha_eur=2025-01-02/);
});

test("v7.4.3 (R-03): calcularDesgloseEfectivo soporta las 6 combinaciones USD/EUR/BS en BigInt exacto", () => {
  const tUsd = 100_00000000; // 100,00 Bs/USD
  const tEur = 115_00000000; // 115,00 Bs/EUR

  // EUR -> BS
  const r1 = calcularDesgloseEfectivo({
    moneda: "EUR",
    billetesRaw: [{ denominacion_cent: 5000, cantidad: 1 }],
    montoAplicadoCent: 4000,
    vueltoMonedaRaw: "BS",
    tasaE8: tUsd,
    tasaEurE8: tEur,
  });
  assert.equal(r1.ok, true);
  if (r1.ok && r1.desglose) {
    assert.equal(r1.desglose.vuelto_entregado_cent, eurABs(1000, tEur));
  }

  // BS -> EUR
  const r2 = calcularDesgloseEfectivo({
    moneda: "BS",
    billetesRaw: [{ denominacion_cent: 50000, cantidad: 3 }],
    montoAplicadoCent: 35000,
    vueltoMonedaRaw: "EUR",
    tasaE8: tUsd,
    tasaEurE8: tEur,
  });
  assert.equal(r2.ok, true);
  if (r2.ok && r2.desglose) {
    assert.equal(r2.desglose.vuelto_entregado_cent, bsAEur(115000, tEur));
  }

  // USD -> EUR
  const r3 = calcularDesgloseEfectivo({
    moneda: "USD",
    billetesRaw: [{ denominacion_cent: 5000, cantidad: 1 }],
    montoAplicadoCent: 3000,
    vueltoMonedaRaw: "EUR",
    tasaE8: tUsd,
    tasaEurE8: tEur,
  });
  assert.equal(r3.ok, true);
  if (r3.ok && r3.desglose) {
    assert.equal(r3.desglose.vuelto_entregado_cent, bsAEur(usdABs(2000, tUsd), tEur));
  }

  // EUR -> USD
  const r4 = calcularDesgloseEfectivo({
    moneda: "EUR",
    billetesRaw: [{ denominacion_cent: 10000, cantidad: 1 }],
    montoAplicadoCent: 7500,
    vueltoMonedaRaw: "USD",
    tasaE8: tUsd,
    tasaEurE8: tEur,
  });
  assert.equal(r4.ok, true);
  if (r4.ok && r4.desglose) {
    assert.equal(r4.desglose.vuelto_entregado_cent, bsAUsd(eurABs(2500, tEur), tUsd));
  }

  // Denominación inválida EUR rechazada
  const bad = calcularDesgloseEfectivo({
    moneda: "EUR",
    billetesRaw: [{ denominacion_cent: 1500, cantidad: 1 }],
    montoAplicadoCent: 1000,
  });
  assert.equal(bad.ok, false);
});

test("v7.4.3 (R-04 + R-06): sw.js limpio, _headers con payment=(), E2E dinámico y CHANGELOG exacto", () => {
  const sw = fs.readFileSync("public/sw.js", "utf8");
  assert.equal(sw.includes("__preview_compat.js"), false);
  assert.match(sw, /facturaya-shell-v744/);

  const headers = fs.readFileSync("public/_headers", "utf8");
  assert.match(headers, /Permissions-Policy:.*payment=\(\)/);

  const e2e = fs.readFileSync("scripts/prueba_e2e_workerd_facturaya.py", "utf8");
  assert.equal(e2e.includes('"102,00"'), false, "La prueba E2E no debe fijar 102,00");
  assert.match(e2e, /tasa_mas_2_str/);

  const changelog = fs.readFileSync("CHANGELOG.md", "utf8");
  assert.equal(changelog.includes("CSP estricta sin `'unsafe-inline'`."), false);
  assert.match(changelog, /style-src 'self' 'unsafe-inline'/);
});
