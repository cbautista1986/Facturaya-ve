import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { crearBaseDatosD1 } from "./d1";
import app from "../src/index";
import { migrar } from "../src/migraciones";
import {
  MESES_CORTOS_2027,
  MATRIZ_A_2027,
  MATRIZ_B_2027,
  ISLR_ANUAL_2026_POR_RIF,
  digitoTerminalRif,
  obtenerCalendario2027PorRif,
} from "../public/calendario-2027.js";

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

test("v7.4.1b (1): calendario-2027.js coincide exactamente con Gaceta Oficial N.° 43.530 (Matriz A, Matriz B y Literal f)", () => {
  assert.deepEqual(MESES_CORTOS_2027, ["ENE", "FEB", "MAR", "ABR", "MAY", "JUN", "JUL", "AGO", "SEP", "OCT", "NOV", "DIC"]);

  const esperadaA: Record<string, number[]> = {
    "0": [25, 23, 18, 30, 28, 25, 23, 19, 27, 26, 17, 20],
    "1": [21, 19, 16, 20, 20, 21, 19, 23, 30, 28, 30, 30],
    "2": [22, 26, 30, 23, 21, 28, 22, 25, 22, 25, 25, 17],
    "3": [20, 17, 29, 27, 25, 18, 20, 20, 28, 22, 18, 28],
    "4": [28, 24, 19, 21, 19, 16, 27, 18, 20, 20, 23, 21],
    "5": [19, 16, 31, 28, 26, 23, 21, 17, 17, 21, 19, 27],
    "6": [27, 26, 22, 22, 18, 17, 30, 30, 23, 19, 24, 16],
    "7": [26, 18, 17, 16, 27, 22, 29, 27, 29, 27, 29, 29],
    "8": [18, 22, 23, 29, 31, 29, 26, 24, 24, 18, 22, 23],
    "9": [29, 25, 24, 26, 24, 30, 28, 26, 21, 29, 26, 22],
  };

  const esperadaB: Record<string, number[]> = {
    "0": [8, 12, 2, 9, 12, 11, 13, 2, 13, 13, 8, 1],
    "1": [6, 1, 4, 6, 7, 2, 6, 6, 8, 11, 10, 14],
    "2": [11, 15, 12, 14, 4, 9, 7, 3, 7, 7, 3, 2],
    "3": [13, 2, 3, 8, 13, 3, 9, 5, 3, 8, 5, 8],
    "4": [15, 12, 10, 7, 10, 7, 2, 9, 9, 4, 11, 6],
    "5": [4, 3, 8, 13, 14, 15, 1, 4, 6, 6, 2, 3],
    "6": [12, 10, 11, 2, 5, 4, 8, 10, 15, 1, 4, 7],
    "7": [5, 11, 5, 5, 6, 14, 14, 12, 14, 14, 9, 13],
    "8": [7, 4, 9, 12, 11, 10, 12, 11, 10, 5, 12, 10],
    "9": [14, 5, 15, 15, 3, 8, 15, 13, 2, 15, 15, 9],
  };

  const esperadoIslr: Record<string, string> = {
    "0": "04/03/2027",
    "1": "12/03/2027",
    "2": "09/03/2027",
    "3": "29/01/2027",
    "4": "04/03/2027",
    "5": "29/01/2027",
    "6": "09/03/2027",
    "7": "26/02/2027",
    "8": "12/03/2027",
    "9": "26/02/2027",
  };

  assert.deepEqual(MATRIZ_A_2027, esperadaA);
  assert.deepEqual(MATRIZ_B_2027, esperadaB);
  assert.deepEqual(ISLR_ANUAL_2026_POR_RIF, esperadoIslr);

  assert.equal(digitoTerminalRif("J-50741001-7"), "7");
  assert.equal(digitoTerminalRif("V-12345678-0 "), "0");
  assert.equal(digitoTerminalRif(""), null);

  const cal5 = obtenerCalendario2027PorRif("J-40000000-5");
  assert.equal(cal5.digito, "5");
  assert.equal(cal5.islrAnual2026, "29/01/2027");
  assert.equal(cal5.meses.length, 12);
  assert.deepEqual(cal5.meses[0], { mes: "ENE", matrizA: "19", matrizB: "04" });
  assert.deepEqual(cal5.meses[2], { mes: "MAR", matrizA: "31", matrizB: "08" });

  // Si recibe entrada sin dígitos cae con seguridad al dígito 0
  const calFallback = obtenerCalendario2027PorRif("SIN-DIGITOS");
  assert.equal(calFallback.digito, "0");
  assert.equal(calFallback.islrAnual2026, "04/03/2027");
});

test("v7.4.1b (2): UT con vigente_desde futuro no altera consultas de hoy y error sustraendo>=bruto muestra Bs. exactos", async () => {
  const db = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY: "clave-maestra-v741b-pruebas-32bytes",
    SUPER_ADMIN_EMAIL: "super@v741b.test",
  };
  await migrar(db);
  const hoy = new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10);
  const inst = await reqApi(env, "/api/instalar", {
    method: "POST",
    body: {
      nombre: "ESPECIAL V741B C.A.",
      rif: "J-50741002-9",
      direccion: "Caracas",
      telefono: "04140007412",
      email: "super@v741b.test",
      clave: "ClaveSegura2026!V741b",
      tipo_contribuyente: "ESPECIAL",
      medio_facturacion: "APP_SENIAT",
    },
  });
  const cookie = inst.cookie!;
  await reqApi(env, "/api/config", {
    method: "PUT",
    cookie,
    body: { tasa_bcv: "100", tasa_bcv_fecha: hoy, tasa_bcv_modo: "MANUAL", confirmar_tasa_distinta: true },
  });

  // Programar UT futura sin afectar la UT vigente hoy (Bs. 43,00)
  const fechaFutura = "2099-01-01";
  const putUt = await reqApi(env, "/api/compras/unidad-tributaria", {
    method: "PUT",
    cookie,
    body: { valor_bs: "85,50", vigente_desde: fechaFutura },
  });
  assert.equal(putUt.status, 200, JSON.stringify(putUt.json));
  assert.equal(putUt.json?.unidad_tributaria_bs_cent, 8550);
  assert.equal(putUt.json?.unidad_tributaria_vigente_desde, fechaFutura);

  const catHoy = await reqApi(env, `/api/compras/catalogo-islr?fecha=${hoy}`, { cookie });
  assert.equal(catHoy.status, 200);
  // COT 2026 Art. 356: desde 31-dic-2026 sin EUR cargado usa la mayor tasa oficial BCV disponible (USD Bs. 100,00 = 10000 cent)
  assert.equal(catHoy.json?.unidad_tributaria_bs_cent, 10000, "La UT de hoy no debe cambiar al programar una futura");
  assert.equal(catHoy.json?.unidad_tributaria_modo, "MAYOR_VALOR_BCV");

  const catFut = await reqApi(env, `/api/compras/catalogo-islr?fecha=${fechaFutura}`, { cookie });
  assert.equal(catFut.status, 200);
  assert.equal(catFut.json?.unidad_tributaria_bs_cent, 8550, "La UT futura debe aplicar desde su vigente_desde");

  // Error HTTP 400 con montos exactos en Bolívares cuando sustraendo >= retenido bruto
  const provPn = await reqApi(env, "/api/proveedores", {
    method: "POST",
    cookie,
    body: { nombre: "Juan Perez", rif: "V-12345678-9" },
  });
  const compra = await reqApi(env, "/api/compras", {
    method: "POST",
    cookie,
    body: {
      proveedor_id: provPn.json?.id,
      tipo_documento: "FACTURA",
      factura_numero: "PN-001",
      fecha: hoy,
      lineas: [{ tipo: "GASTO", descripcion: "Honorarios", cantidad: "1", costo_usd: "10,00", alicuota_iva: 0 }],
    },
  });
  assert.equal(compra.status, 200, JSON.stringify(compra.json));

  const retErr = await reqApi(env, `/api/compras/${compra.json?.id}/retenciones`, {
    method: "POST",
    cookie,
    body: {
      tipo_impuesto: "ISLR",
      concepto_codigo: "002",
      porcentaje: "3",
      usar_sustraendo_auto: true,
      fecha_retencion: hoy,
    },
  });
  assert.equal(retErr.status, 400);
  const msg = String(retErr.json?.error || "");
  // 10 USD * 100 Bs/USD = 1.000,00 Bs -> 3% bruto = Bs. 30,00; sustraendo 3% con UT Bs. 100,00 = round(10000*300/120) = Bs. 250,00
  assert.match(msg, /Bs\. 250,00/, `Debe incluir sustraendo exacto en Bs: ${msg}`);
  assert.match(msg, /Bs\. 30,00/, `Debe incluir retenido bruto exacto en Bs: ${msg}`);
});

test("v7.4.1b (3): UI, manuales, legales y portada mantienen coherencia normativa exacta", () => {
  const comprasJs = fs.readFileSync(path.resolve("public/compras.js"), "utf8");
  assert.doesNotMatch(comprasJs, /id="btn-editar-ut"/, "La edición de UT debe estar oculta a clientes");
  assert.match(comprasJs, /COT 2026/);
  assert.match(comprasJs, /2 días hábiles/);
  assert.match(comprasJs, /20 UT/);

  const inqJs = fs.readFileSync(path.resolve("public/inquilinos.js"), "utf8");
  assert.match(inqJs, /id="ut-plat-modo"/);
  assert.match(inqJs, /id="ut-plat-fecha"/);
  assert.match(inqJs, /id="form-cal-seniat"/);

  const informesJs = fs.readFileSync(path.resolve("public/informes.js"), "utf8");
  assert.match(informesJs, /calendario-2027\.js\?v=20270101v743/);
  assert.match(informesJs, /id="cal-anio"/);
  assert.match(informesJs, /id="cal2027-digito"/);
  assert.match(informesJs, /id="cal2027-card"/);
  assert.match(informesJs, /Desliza →/);

  const docsRevisar = [
    "public/guia-formalizacion.html",
    "public/manual.html",
    "public/terminos.html",
    "public/index.html",
    "public/app.js",
    "README.md",
    "CONTEXTO_MAESTRO_EXENET_FACTURAYA.md",
  ];
  for (const rel of docsRevisar) {
    const txt = fs.readFileSync(path.resolve(rel), "utf8");
    assert.match(txt, /7\.122/, `${rel} debe citar G.O. Ext. 7.122 (ISLR/IGP)`);
    assert.match(txt, /43\.530/, `${rel} debe citar G.O. N.° 43.530 (Calendarios 2027)`);
    assert.match(txt, /SNAT\/2026\/000102/, `${rel} debe citar SNAT/2026/000102`);
    assert.match(txt, /129/, `${rel} debe citar Art. 129 Ley del BCV`);
    assert.doesNotMatch(txt, /SNAT\/2011\/00071/, `${rel} no debe contener el typo SNAT/2011/00071`);
  }

  for (const rel of ["public/contingencia.js", "public/manual.html", "public/guia-formalizacion.html"]) {
    const txt = fs.readFileSync(path.resolve(rel), "utf8");
    assert.doesNotMatch(txt, /día hábil siguiente/i, `${rel} debe decir "día siguiente" (Art. 7 SNAT/2026/00093)`);
  }

  // Verificar que los PDFs existen y fueron generados con contenido no vacío
  assert.ok(fs.statSync(path.resolve("public/Manual-FacturaYa-VE.pdf")).size > 500_000);
  assert.ok(fs.statSync(path.resolve("public/Guia-Formalizacion-FacturaYa-VE.pdf")).size > 500_000);
});
