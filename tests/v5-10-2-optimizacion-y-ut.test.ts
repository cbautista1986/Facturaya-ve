import test from "node:test";
import assert from "node:assert/strict";
import { crearBaseDatosD1 } from "./d1";
import app from "../src/index";
import { migrar } from "../src/migraciones";
import { crearBaseD1EnCloudflare, guardarConfigCloudflare } from "../src/cloudflare-api";
import { calcularSustraendoIslrBsCent, esProveedorPersonaJuridica } from "../src/reglas-fiscales";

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
  const res = await app.fetch(new Request(`https://facturayave.com${ruta}`, { method: opts.method ?? "GET", headers, body }), env as any);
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

test("v5.10.2 (1): crearBaseD1EnCloudflare envía primary_location_hint='enam' (región más cercana a Venezuela)", async () => {
  const db = crearBaseDatosD1(":memory:");
  await migrar(db);
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY: "llave-maestra-v5102-enam-32bytes!",
  };
  await guardarConfigCloudflare(db, env, {
    account_id: "00000000000000000000000000000001",
    api_token: "cf_token_secreto_1234",
    worker_name: "facturaya",
  });
  let bodyEnviado: Record<string, unknown> | null = null;
  const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (init?.method === "GET" && u.includes("/d1/database?name=")) {
      return new Response(JSON.stringify({ success: true, result: [] }), { status: 200 });
    }
    if (init?.method === "POST" && u.endsWith("/d1/database")) {
      bodyEnviado = JSON.parse(String(init.body || "{}"));
      return new Response(
        JSON.stringify({ success: true, result: { uuid: "11111111-2222-3333-4444-555555555555", name: "facturaya_cliente_01" } }),
        { status: 200 }
      );
    }
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;

  const r = await crearBaseD1EnCloudflare(db, env, "facturaya_cliente_01", mockFetch);
  assert.equal(r.ok, true);
  assert.equal(bodyEnviado?.name, "facturaya_cliente_01");
  assert.equal(bodyEnviado?.primary_location_hint, "enam");
});

test("v5.10.2 (2): Unidad Tributaria configurable, sustraendo ISLR Decreto 1.808 en BigInt y /api/estado paralelo", async () => {
  // Matemática pura en céntimos enteros (cero flotantes)
  assert.equal(calcularSustraendoIslrBsCent(900, 100), 750);     // UT Bs 9,00 * 1% = Bs 7,50
  assert.equal(calcularSustraendoIslrBsCent(900, 300), 2250);    // UT Bs 9,00 * 3% = Bs 22,50
  assert.equal(calcularSustraendoIslrBsCent(4300, 100), 3583);   // UT Bs 43,00 * 1% = Bs 35,83
  assert.equal(calcularSustraendoIslrBsCent(4300, 300), 10750);  // UT Bs 43,00 * 3% = Bs 107,50
  assert.equal(esProveedorPersonaJuridica("J-12345678-9"), true);
  assert.equal(esProveedorPersonaJuridica("V-12345678-9"), false);

  const db = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY: "clave-maestra-v5102-pruebas-ut-32b!",
    SUPER_ADMIN_EMAIL: "super@ut.test",
  };
  await migrar(db);

  // Instalar empresa inicial y autenticar como SUPER_ADMIN
  const inst = await reqApi(env, "/api/instalar", {
    method: "POST",
    body: {
      nombre: "EXENET C.A.",
      rif: "J-50123456-7",
      direccion: "Caracas",
      telefono: "04141112233",
      email: "super@ut.test",
      clave: "ClaveSegura2026!V5102",
      tipo_contribuyente: "ESPECIAL",
      medio_facturacion: "APP_SENIAT",
    },
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.json));
  const cookieSuper = inst.cookie!;
  assert.ok(cookieSuper);

  // 1) Verificar /api/estado paralelizado devuelve todos los bloques clave sin regresiones
  const est = await reqApi(env, "/api/estado", { cookie: cookieSuper });
  assert.equal(est.status, 200);
  assert.equal(est.json?.instalado, true);
  assert.equal(est.json?.sesion, true);
  assert.equal(est.json?.usuario?.es_super, true);
  assert.equal(typeof est.json?.modo, "string");
  assert.equal(typeof est.json?.restaurando, "boolean");
  assert.ok(Array.isArray(est.json?.inquilinos));
  assert.ok(est.json?.seguridad);

  // 2) Catálogo ISLR incluye UT histórica (Bs. 43,00 pre-COT 2026) y UT vigente COT 2026 (MAYOR_VALOR_BCV desde 2026-12-31)
  const catPre = await reqApi(env, "/api/compras/catalogo-islr?fecha=2026-12-30", { cookie: cookieSuper });
  assert.equal(catPre.status, 200);
  assert.equal(catPre.json?.unidad_tributaria_bs_cent, 4300);
  const cat1 = await reqApi(env, "/api/compras/catalogo-islr", { cookie: cookieSuper });
  assert.equal(cat1.status, 200);
  assert.ok(cat1.json?.unidad_tributaria_bs_cent >= 4300);

  // 3) Actualizar UT a Bs. 50,00 (5000 cent)
  const updUt = await reqApi(env, "/api/compras/unidad-tributaria", {
    method: "PUT",
    cookie: cookieSuper,
    body: { valor_bs: "50,00", vigente_desde: "2026-01-01" },
  });
  assert.equal(updUt.status, 200);
  assert.equal(updUt.json?.unidad_tributaria_bs_cent, 5000);

  // 4) Configurar tasa BCV y registrar compra de proveedor Persona Natural (V-)
  const hoy = new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10);
  const tasaRes = await reqApi(env, "/api/config", {
    method: "PUT",
    cookie: cookieSuper,
    body: { tasa_bcv: "100", tasa_bcv_fecha: hoy, tasa_bcv_modo: "MANUAL", confirmar_tasa_distinta: true },
  });
  assert.equal(tasaRes.status, 200, JSON.stringify(tasaRes.json));

  const prov = await reqApi(env, "/api/proveedores", {
    method: "POST",
    cookie: cookieSuper,
    body: { nombre: "Consultor Natural", rif: "V-12345678-9" },
  });
  assert.equal(prov.status, 200, JSON.stringify(prov.json));

  const compra = await reqApi(env, "/api/compras", {
    method: "POST",
    cookie: cookieSuper,
    body: {
      proveedor_id: prov.json?.id,
      factura_numero: "FAC-UT-001",
      fecha: hoy,
      lineas: [{ tipo: "GASTO", categoria: "HONORARIOS", descripcion: "Honorarios técnicos", cantidad: "1", costo_usd: "200,00", alicuota_iva: 0 }],
    },
  });
  assert.equal(compra.status, 200, JSON.stringify(compra.json));

  // 5) Validación estricta contra catálogo rechaza % incorrecto para PN código 002 (espera 3%)
  const retBad = await reqApi(env, `/api/compras/${compra.json?.id}/retenciones`, {
    method: "POST",
    cookie: cookieSuper,
    body: {
      tipo_impuesto: "ISLR",
      concepto_codigo: "002",
      porcentaje: "5",
      validar_catalogo: true,
      fecha_retencion: hoy,
    },
  });
  assert.equal(retBad.status, 400);

  // 6) Emisión automática: toma 3% (PN código 002) y calcula sustraendo = round(5000 * 300 / 120) = 12500 cent (Bs. 125,00)
  // Base = $200 * Bs 100 = Bs 20.000,00 (2000000 cent); bruto 3% = 60000 cent (Bs 600,00); neto = 47500 cent (Bs 475,00)
  const retOk = await reqApi(env, `/api/compras/${compra.json?.id}/retenciones`, {
    method: "POST",
    cookie: cookieSuper,
    body: {
      tipo_impuesto: "ISLR",
      concepto_codigo: "002",
      validar_catalogo: true,
      usar_sustraendo_auto: true,
      fecha_retencion: hoy,
    },
  });
  assert.equal(retOk.status, 200, `Error retención: ${JSON.stringify(retOk.json)}`);
  assert.equal(retOk.json?.retencion?.porcentaje_cent, 300);
  assert.equal(retOk.json?.retencion?.sustraendo_bs, 12500);
  assert.equal(retOk.json?.retencion?.monto_retenido_bs, 47500);
});
