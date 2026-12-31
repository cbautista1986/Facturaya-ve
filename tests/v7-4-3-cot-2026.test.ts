import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { crearBaseDatosD1 } from "./d1";
import app from "../src/index";
import { migrar } from "../src/migraciones";
import {
  calcularUtMayorValorBcvBsCent,
  tasaE8ABsCent,
  validarCalendarioSeniatAnual,
  calcularSustraendoIslrBsCent,
} from "../src/reglas-fiscales";
import { aTasaE8 } from "../public/dinero.js";
import { CALENDARIO_BASE_2027, obtenerCalendarioPorAnioYRif } from "../public/calendario-2027.js";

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

test("COT 2026 (1): matemática exacta BigInt para UT = moneda de mayor valor BCV y validador de calendarios", () => {
  assert.equal(tasaE8ABsCent(aTasaE8("51,2345")), 5123);
  assert.equal(tasaE8ABsCent(aTasaE8("51,2350")), 5124);

  const mvEur = calcularUtMayorValorBcvBsCent(aTasaE8("46,50"), aTasaE8("51,2345"));
  assert.deepEqual({ ut: mvEur.ut_bs_cent, moneda: mvEur.moneda }, { ut: 5123, moneda: "EUR" });

  const mvUsd = calcularUtMayorValorBcvBsCent(aTasaE8("60,10"), aTasaE8("55,00"));
  assert.deepEqual({ ut: mvUsd.ut_bs_cent, moneda: "USD" }, { ut: 6010, moneda: "USD" });

  const mvVacio = calcularUtMayorValorBcvBsCent(0, 0);
  assert.equal(mvVacio.ut_bs_cent, 0);
  assert.equal(mvVacio.moneda, null);

  // Sustraendo PN 3% con UT = Bs. 51,23 -> round(5123 * 300 / 120) = 12808 cent (Bs. 128,08)
  assert.equal(calcularSustraendoIslrBsCent(5123, 300), 12808);

  // Validador multi-año acepta calendario completo 2028 y rechaza datos incompletos
  const cal2028 = {
    ...CALENDARIO_BASE_2027,
    anio: 2028,
    gaceta: "G.O. N.° 43.999 (28/12/2027)",
    providencia: "SNAT/2027/000999",
  };
  const ok = validarCalendarioSeniatAnual(cal2028);
  assert.equal(ok.ok, true);
  assert.equal(validarCalendarioSeniatAnual({ anio: 2028, gaceta: "" }).ok, false);
  assert.equal(
    validarCalendarioSeniatAnual({
      ...cal2028,
      matriz_a: { ...cal2028.matriz_a, "0": [1, 2, 3] },
    }).ok,
    false
  );
  assert.equal(obtenerCalendarioPorAnioYRif({ "2027": CALENDARIO_BASE_2027 }, 2028, "2"), null);
  assert.equal(obtenerCalendarioPorAnioYRif({ "2027": CALENDARIO_BASE_2027 }, 2027, "2")?.islrAnual, "09/03/2027");
});

test("COT 2026 (2): UT MAYOR_VALOR_BCV activa, solo SUPER_ADMIN edita UT y calendarios, y congela ut_* en retenciones", async () => {
  const db = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY: "clave-maestra-cot2026-pruebas-32b!",
    SUPER_ADMIN_EMAIL: "super@cot2026.test",
  };
  await migrar(db);
  const hoy = new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10);

  const inst = await reqApi(env, "/api/instalar", {
    method: "POST",
    body: {
      nombre: "EMPRESA COT 2026 C.A.",
      rif: "J-50999001-2",
      direccion: "Caracas",
      telefono: "04140009991",
      email: "super@cot2026.test",
      clave: "ClaveSegura2026!COT",
      tipo_contribuyente: "ESPECIAL",
      medio_facturacion: "APP_SENIAT",
    },
  });
  assert.equal(inst.status, 200);
  const superCookie = inst.cookie!;

  // Configurar USD 46,50 y EUR 51,2345 -> mayor valor = EUR 51,23 (5123 cent)
  const cfg = await reqApi(env, "/api/config", {
    method: "PUT",
    cookie: superCookie,
    body: {
      tasa_bcv: "46,50",
      tasa_bcv_fecha: hoy,
      tasa_bcv_modo: "MANUAL",
      tasa_eur_bcv: "51,2345",
      tasa_eur_fecha: hoy,
      confirmar_tasa_distinta: true,
    },
  });
  assert.equal(cfg.status, 200);

  const utRes = await reqApi(env, `/api/compras/catalogo-islr?fecha=${hoy}`, { cookie: superCookie });
  assert.equal(utRes.status, 200);
  assert.equal(utRes.json?.unidad_tributaria_modo, "MAYOR_VALOR_BCV");
  assert.equal(utRes.json?.unidad_tributaria_moneda, "EUR");
  assert.equal(utRes.json?.unidad_tributaria_bs_cent, 5123);

  // Emitir retención ISLR y confirmar que congela ut_bs_cent=5123, ut_modo=MAYOR_VALOR_BCV, ut_moneda=EUR
  const prov = await reqApi(env, "/api/proveedores", {
    method: "POST",
    cookie: superCookie,
    body: { nombre: "Consultora PN", rif: "V-15222333-4" },
  });
  const compra = await reqApi(env, "/api/compras", {
    method: "POST",
    cookie: superCookie,
    body: {
      proveedor_id: prov.json?.id,
      tipo_documento: "FACTURA",
      factura_numero: "COT-001",
      fecha: hoy,
      lineas: [{ tipo: "GASTO", descripcion: "Honorarios", cantidad: "1", costo_usd: "500,00", alicuota_iva: 0 }],
    },
  });
  assert.equal(compra.status, 200);

  const ret = await reqApi(env, `/api/compras/${compra.json?.id}/retenciones`, {
    method: "POST",
    cookie: superCookie,
    body: {
      tipo_impuesto: "ISLR",
      concepto_codigo: "002",
      porcentaje: "3",
      usar_sustraendo_auto: true,
      fecha_retencion: hoy,
    },
  });
  assert.equal(ret.status, 200, JSON.stringify(ret.json));
  assert.equal(ret.json?.retencion?.ut_bs_cent, 5123);
  assert.equal(ret.json?.retencion?.ut_modo, "MAYOR_VALOR_BCV");
  assert.equal(ret.json?.retencion?.ut_moneda, "EUR");
  assert.equal(ret.json?.retencion?.sustraendo_bs, 12808);

  // En REAL no se puede alterar ut_bs_cent por trigger retencion_compra_inmutable
  await reqApi(env, "/api/sistema/salir-en-vivo", { method: "POST", cookie: superCookie, body: { confirmar: true } });
  const cReal = await reqApi(env, "/api/compras", {
    method: "POST",
    cookie: superCookie,
    body: {
      proveedor_id: prov.json?.id,
      tipo_documento: "FACTURA",
      factura_numero: "COT-R01",
      fecha: hoy,
      lineas: [{ tipo: "GASTO", descripcion: "Honorarios Real", cantidad: "1", costo_usd: "500,00", alicuota_iva: 0 }],
    },
  });
  const rReal = await reqApi(env, `/api/compras/${cReal.json?.id}/retenciones`, {
    method: "POST",
    cookie: superCookie,
    body: {
      tipo_impuesto: "ISLR",
      concepto_codigo: "002",
      porcentaje: "3",
      usar_sustraendo_auto: true,
      fecha_retencion: hoy,
    },
  });
  assert.equal(rReal.status, 200);
  await assert.rejects(
    db.prepare(`UPDATE retenciones_compras SET ut_bs_cent = 9999 WHERE id = ?`).bind(rReal.json?.retencion?.id).run()
  );

  // Calendario multi-año: publicar 2028 como SUPER_ADMIN y leerlo en /calendarios-seniat
  const cal2028 = {
    ...CALENDARIO_BASE_2027,
    anio: 2028,
    gaceta: "G.O. N.° 43.999 (28/12/2027)",
    providencia: "SNAT/2027/000999",
  };
  const putCal = await reqApi(env, "/api/sistema/calendarios-seniat", {
    method: "PUT",
    cookie: superCookie,
    body: cal2028,
  });
  assert.equal(putCal.status, 200, JSON.stringify(putCal.json));
  const getCal = await reqApi(env, "/api/sistema/calendarios-seniat", { cookie: superCookie });
  assert.equal(getCal.status, 200);
  assert.deepEqual(getCal.json?.anios, [2027, 2028]);

  // Crear usuario ADMIN regular (no Súper Admin) y verificar 403 en UT y calendarios
  const uAdm = await reqApi(env, "/api/usuarios", {
    method: "POST",
    cookie: superCookie,
    body: { nombre: "Admin Cliente", email: "cliente@cot2026.test", rol: "ADMIN" },
  });
  assert.equal(uAdm.status, 200);
  const loginCli = await reqApi(env, "/api/login", {
    method: "POST",
    body: { email: "cliente@cot2026.test", clave: uAdm.json?.clave_temporal },
  });
  const cliCookieIni = loginCli.cookie!;
  const cambioCli = await reqApi(env, "/api/cuenta/clave", {
    method: "POST",
    cookie: cliCookieIni,
    body: { actual: uAdm.json?.clave_temporal, nueva: "ClienteCot2026!Seguro" },
  });
  assert.equal(cambioCli.status, 200, JSON.stringify(cambioCli.json));
  const loginCli2 = await reqApi(env, "/api/login", {
    method: "POST",
    body: { email: "cliente@cot2026.test", clave: "ClienteCot2026!Seguro" },
  });
  assert.equal(loginCli2.status, 200, JSON.stringify(loginCli2.json));
  const cliCookie = loginCli2.cookie!;
  assert.equal((await reqApi(env, "/api/compras/unidad-tributaria", { method: "PUT", cookie: cliCookie, body: { valor_bs: "10,00" } })).status, 403);
  assert.equal((await reqApi(env, "/api/sistema/unidad-tributaria-plataforma", { method: "PUT", cookie: cliCookie, body: { modo: "FIJA_BS", valor_bs: "10,00" } })).status, 403);
  assert.equal((await reqApi(env, "/api/sistema/calendarios-seniat", { method: "PUT", cookie: cliCookie, body: cal2028 })).status, 403);
  // Sí puede leerlos
  assert.equal((await reqApi(env, "/api/sistema/calendarios-seniat", { cookie: cliCookie })).status, 200);
});

test("COT 2026 (3): textos legales corregidos (Art. 353/111, sin 'por confirmar' en Arts. 65-67, Art. 354, Art. 10, 5 parafiscales)", () => {
  for (const rel of ["public/app.js", "public/manual.html", "public/guia-formalizacion.html", "public/terminos.html"]) {
    const txt = fs.readFileSync(path.resolve(rel), "utf8");
    assert.doesNotMatch(txt, /reapertura electrónica \(Art\. 112\)/i, `${rel} no debe citar Art. 112 para reapertura electrónica`);
    assert.match(txt, /Art\. 353/, `${rel} debe citar Art. 353`);
    assert.match(txt, /Art\. 354/, `${rel} debe citar Art. 354`);
    assert.match(txt, /Art\. 10/, `${rel} debe citar Art. 10`);
    assert.match(txt, /LOCTI/, `${rel} debe listar parafiscales derogadas (LOCTI)`);
    assert.doesNotMatch(txt, /65–67 por confirmar/i, `${rel} no debe dejar Arts. 65-67 por confirmar`);
  }
});
