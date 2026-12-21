// Pruebas Ronda 1 (v6.0.17):
// 1) Matemática pura IVA incluido en BigInt exacto ($5 = $4,31 + $0,69; $10 = $8,62 + $1,38)
// 2) Detector automático Free/Paid con alerta diaria deduplicada y exposición en DiagnosticoPlanCloudflare
// 3) Facturación propia SaaS: promo flexible hasta 120 meses, convertir-cliente idempotente y generar-borrador-factura (nunca emite solo)
// 4) 7 reportes comerciales no fiscales (/api/informes/comercial/:tipo) + RBAC (rentabilidad exclusivo admin) + tope 62 días Free
// 5) Búsqueda y filtros: clientes paginación + con_deuda, documentos control_fiscal, pagos metodo/banco
// 6) Onboarding guiado de 5 pasos (GET /api/onboarding)
import assert from "node:assert/strict";
import test from "node:test";
import app from "../src/index";
import { desglosarMontoConIvaIncluido } from "../src/reglas-fiscales";
import { CLAVE_ALERTA_PLAN_CF, verificarYAlertarDesajustePlanCf } from "../src/mantenimiento";
import { obtenerDiagnosticoPlanCloudflare } from "../src/inquilinos";
import { cifrarSecreto } from "../src/cifrado";
import { crearBaseDatosD1 } from "./d1";

const MASTER_KEY = "clave-maestra-test-ronda1-v6017-2026-abcdef123456";
const SUPER_EMAIL = "super@test.invalid";

function crearEnv(db = crearBaseDatosD1(":memory:"), extra: Record<string, unknown> = {}) {
  return {
    DB: db,
    MASTER_KEY,
    SUPER_ADMIN_EMAIL: SUPER_EMAIL,
    PBKDF2_ITERACIONES: "30000",
    ASSETS: { fetch: async () => new Response("Not Found", { status: 404 }) },
    ...extra,
  } as any;
}

function cookieDe(res: Response): string {
  return (res.headers.get("set-cookie") || "").split(";")[0] || "";
}

async function reqJson(env: any, path: string, method = "GET", body?: unknown, cookie = "") {
  const headers: Record<string, string> = { Origin: "https://facturayave.com" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers["Cookie"] = cookie;
  const res = await app.request(
    `https://facturayave.com${path}`,
    { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) },
    env
  );
  const data = await res.json().catch(() => ({})) as any;
  return { res, status: res.status, data, cookie: cookieDe(res) || cookie };
}

async function instalarPrincipal(env: any) {
  const r = await reqJson(env, "/api/instalar", "POST", {
    nombre: "FacturaYa Principal C.A.",
    rif: "J-50000001-9",
    direccion: "Caracas, Venezuela",
    telefono: "04141234567",
    email: SUPER_EMAIL,
    tasa_bcv: "50,00",
    admin_nombre: "Admin Principal",
    clave: "ClaveSegura2026!",
    tipo_contribuyente: "ORDINARIO",
    medio_facturacion: "APP_SENIAT",
    acepto_terminos: true,
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.cookie;
}

test("v6.0.17 (1): desglosarMontoConIvaIncluido calcula $5 y $10 en BigInt exacto sin punto flotante", () => {
  const cinco = desglosarMontoConIvaIncluido(500, 1600);
  assert.deepEqual(cinco, { total_cent: 500, base_cent: 431, iva_cent: 69, alicuota_cent: 1600 });
  assert.equal(cinco.base_cent + cinco.iva_cent, cinco.total_cent);

  const diez = desglosarMontoConIvaIncluido(1000, 1600);
  assert.deepEqual(diez, { total_cent: 1000, base_cent: 862, iva_cent: 138, alicuota_cent: 1600 });
  assert.equal(diez.base_cent + diez.iva_cent, diez.total_cent);

  const exento = desglosarMontoConIvaIncluido(500, 0);
  assert.deepEqual(exento, { total_cent: 500, base_cent: 500, iva_cent: 0, alicuota_cent: 0 });

  for (const total of [1, 99, 100, 333, 500, 750, 1000, 1999, 12345]) {
    for (const ali of [0, 800, 1600, 3100]) {
      const d = desglosarMontoConIvaIncluido(total, ali);
      assert.equal(d.base_cent + d.iva_cent, total, `Suma exacta falló para ${total} @ ${ali}`);
      assert.ok(Number.isInteger(d.base_cent) && Number.isInteger(d.iva_cent));
    }
  }
});

test("v6.0.17 (2): Detector diario Free/Paid detecta desajuste, deduplica por día y limpia al coincidir", async () => {
  const db = crearBaseDatosD1(":memory:");
  const env = crearEnv(db);
  await instalarPrincipal(env);

  // Configurar credenciales Cloudflare falsas en integraciones y override PAID
  const tokEnc = await cifrarSecreto("cf-token-fake-123456", env);
  await db.prepare(`INSERT OR REPLACE INTO integraciones (clave, valor, actualizado_en) VALUES ('cf_api_token', ?, datetime('now'))`).bind(tokEnc).run();
  await db.prepare(`INSERT OR REPLACE INTO integraciones (clave, valor, actualizado_en) VALUES ('cf_account_id', 'acc123456789', datetime('now'))`).run();
  await db.prepare(`INSERT OR REPLACE INTO integraciones (clave, valor, actualizado_en) VALUES ('cf_worker_name', 'facturaya', datetime('now'))`).run();
  await db.prepare(`INSERT OR REPLACE INTO integraciones (clave, valor, actualizado_en) VALUES ('cf_plan_override', 'PAID', datetime('now'))`).run();

  let llamadas = 0;
  const mockFetchFree = async (url: string | URL | Request) => {
    llamadas++;
    const u = String(url);
    if (u.includes("/subscriptions")) {
      return new Response(JSON.stringify({ success: true, result: [{ rate_plan: { id: "workers_free", public_name: "Workers Free" }, state: "Paid" }] }), { status: 200 });
    }
    if (u.includes("/d1/database")) {
      return new Response(JSON.stringify({ success: true, result: [{ uuid: "db-1", name: "facturacion_ve_db" }] }), { status: 200 });
    }
    if (u.includes("/workers/scripts/")) {
      return new Response(JSON.stringify({ success: true, result: { bindings: [] } }), { status: 200 });
    }
    return new Response(JSON.stringify({ success: true, result: {} }), { status: 200 });
  };

  // Primera corrida del día: detecta PAID configurado vs FREE real en Cloudflare
  const r1 = await verificarYAlertarDesajustePlanCf(db, env, { hoyIso: "2026-12-20", fetchFn: mockFetchFree as any });
  assert.equal(r1.desajuste, true);
  assert.equal(r1.alerta?.tipo, "PAID_CONFIG_PERO_FREE_DETECTADO");
  assert.ok(llamadas > 0);

  // Segunda corrida mismo día: deduplicada (no vuelve a consultar Cloudflare API)
  const llamadasPrev = llamadas;
  const r2 = await verificarYAlertarDesajustePlanCf(db, env, { hoyIso: "2026-12-20", fetchFn: mockFetchFree as any });
  assert.equal(r2.omitido, true);
  assert.equal(r2.desajuste, true);
  assert.equal(llamadas, llamadasPrev);

  // El diagnóstico expone la alerta al panel de Súper Admin
  const diag = await obtenerDiagnosticoPlanCloudflare(db, env);
  assert.equal(diag.alerta_plan_cf?.tipo, "PAID_CONFIG_PERO_FREE_DETECTADO");

  // Cuando Cloudflare confirma PAID, la alerta se limpia automáticamente
  const mockFetchPaid = async (url: string | URL | Request) => {
    const u = String(url);
    if (u.includes("/subscriptions")) {
      return new Response(JSON.stringify({ success: true, result: [{ rate_plan: { id: "workers_paid", public_name: "Workers Paid" }, state: "Paid" }] }), { status: 200 });
    }
    if (u.includes("/d1/database")) {
      return new Response(JSON.stringify({ success: true, result: [{ uuid: "db-1", name: "facturacion_ve_db" }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ success: true, result: { bindings: [] } }), { status: 200 });
  };
  const r3 = await verificarYAlertarDesajustePlanCf(db, env, { hoyIso: "2026-12-21", fetchFn: mockFetchPaid as any });
  assert.equal(r3.desajuste, false);
  const rawRow = await db.prepare(`SELECT valor FROM integraciones WHERE clave = ?`).bind(CLAVE_ALERTA_PLAN_CF).first<{ valor: string }>();
  assert.ok(rawRow?.valor);
  const diagLimpio = await obtenerDiagnosticoPlanCloudflare(db, env);
  assert.equal(diagLimpio.alerta_plan_cf, null);
});

test("v6.0.17 (3): Promo flexible hasta 120 meses, convertir-cliente idempotente y generar-borrador-factura (IVA incl.)", async () => {
  const db = crearBaseDatosD1(":memory:");
  const env = crearEnv(db);
  const cookie = await instalarPrincipal(env);

  // Sembrar inquilino de prueba directamente en _mt_inquilinos (sin necesidad de D1 remota)
  await db.prepare(
    `INSERT INTO _mt_inquilinos (codigo, tipo_db, nombre_negocio, rif, direccion, telefono, nombre_dueno, email_dueno, medio_facturacion, tipo_contribuyente, plan_usd, fecha_alta, precio_promo_usd_cent, meses_promo, precio_regular_usd_cent, activo)
     VALUES ('DB_1', 'PREFIJO', 'Taller Prueba C.A.', 'J-40123456-7', 'Valencia, Carabobo', '04129876543', 'Pedro Prueba', 'pedro@taller.invalid', 'APP_SENIAT', 'ORDINARIO', 10, '2026-01-01', 500, 3, 1000, 1)`
  ).run();

  // Extender promo hasta 120 meses (10 años)
  const rSub = await reqJson(env, "/api/inquilinos/DB_1/suscripcion", "PUT", {
    fecha_alta: "2026-01-01",
    meses_promo: 120,
    precio_promo_usd: 5,
    precio_regular_usd: 10,
  }, cookie);
  assert.equal(rSub.status, 200, JSON.stringify(rSub.data));
  assert.equal(rSub.data.meses_promo, 120);

  // Rechazar > 120 meses
  const rSubBad = await reqJson(env, "/api/inquilinos/DB_1/suscripcion", "PUT", { meses_promo: 121 }, cookie);
  assert.equal(rSubBad.status, 400);

  // Convertir en cliente dos veces: idempotente por RIF (no duplica)
  const rc1 = await reqJson(env, "/api/inquilinos/DB_1/convertir-cliente", "POST", {}, cookie);
  const rc2 = await reqJson(env, "/api/inquilinos/DB_1/convertir-cliente", "POST", {}, cookie);
  assert.equal(rc1.status, 200);
  assert.equal(rc2.status, 200);
  assert.equal(rc1.data.cliente_id, rc2.data.cliente_id);

  // Generar borrador automático ($5 promo porque meses_promo=120) -> base $4,31 + IVA $0,69 = $5,00
  const rf1 = await reqJson(env, "/api/inquilinos/DB_1/generar-borrador-factura", "POST", { periodo_ym: "2026-12" }, cookie);
  assert.equal(rf1.status, 200, JSON.stringify(rf1.data));
  assert.equal(rf1.data.total_usd, 500);
  assert.equal(rf1.data.base_usd, 431);
  assert.equal(rf1.data.iva_usd, 69);
  assert.equal(rf1.data.es_promo, true);

  // Confirmar que quedó en BORRADOR (nunca emitida automáticamente)
  const doc1 = await db.prepare(`SELECT estado, numero, subtotal_usd, iva_usd, total_usd FROM documentos WHERE id = ?`).bind(rf1.data.documento_id).first<any>();
  assert.equal(doc1.estado, "BORRADOR");
  assert.equal(doc1.numero, null);
  assert.equal(doc1.subtotal_usd, 431);
  assert.equal(doc1.iva_usd, 69);
  assert.equal(doc1.total_usd, 500);

  // Override manual a $10 IVA incl. -> base $8,62 + IVA $1,38 = $10,00
  const rf2 = await reqJson(env, "/api/inquilinos/DB_1/generar-borrador-factura", "POST", { periodo_ym: "2027-01", monto_usd: "10,00" }, cookie);
  assert.equal(rf2.status, 200);
  assert.equal(rf2.data.total_usd, 1000);
  assert.equal(rf2.data.base_usd, 862);
  assert.equal(rf2.data.iva_usd, 138);
});

test("v6.0.17 (4): Onboarding 5 pasos, 7 reportes comerciales + RBAC, y filtros de clientes/documentos/pagos", async () => {
  const db = crearBaseDatosD1(":memory:");
  const env = crearEnv(db);
  const cookieAdmin = await instalarPrincipal(env);

  // Onboarding inicial: perfil=true, tasa=false (aún sin configurar), cliente=false, catalogo=false, factura=false
  const ob1 = await reqJson(env, "/api/onboarding", "GET", undefined, cookieAdmin);
  assert.equal(ob1.status, 200);
  assert.equal(ob1.data.completados, 1);
  assert.equal(ob1.data.listo, false);

  // Configurar tasa BCV
  const cfg = await reqJson(env, "/api/config", "PUT", { tasa_bcv: "50,00" }, cookieAdmin);
  assert.equal(cfg.status, 200, JSON.stringify(cfg.data));

  // Crear cliente + catálogo + borrador + emitir factura + registrar pago
  const cli = await reqJson(env, "/api/clientes", "POST", {
    rif_cedula: "V-12345678-9",
    nombre_apellido: "Cliente Alfa",
    direccion: "Caracas",
    whatsapp: "04141112233",
  }, cookieAdmin);
  assert.equal(cli.status, 200);

  const cli2 = await reqJson(env, "/api/clientes", "POST", {
    rif_cedula: "V-22334455-1",
    nombre_apellido: "Cliente Beta",
    direccion: "Maracaibo",
  }, cookieAdmin);
  assert.equal(cli2.status, 200);

  const prod = await reqJson(env, "/api/catalogo", "POST", {
    codigo: "P-01",
    nombre: "Servicio Consultoría",
    tipo: "SERVICIO",
    costo_usd: "5,00",
    precio_usd: "20,00",
    alicuota_iva: 16,
  }, cookieAdmin);
  assert.equal(prod.status, 200);

  const bor = await reqJson(env, "/api/documentos", "POST", {
    tipo: "FACTURA",
    cliente_id: cli.data.id,
    condicion: "CREDITO",
    dias_credito: 15,
    lineas: [{ catalogo_id: prod.data.id, tipo: "SERVICIO", descripcion: "Servicio Consultoría", cantidad: "2", precio_usd: "20,00", alicuota_iva: 16 }],
  }, cookieAdmin);
  assert.equal(bor.status, 200);

  const em = await reqJson(env, `/api/documentos/${bor.data.id}/emitir`, "POST", {}, cookieAdmin);
  assert.equal(em.status, 200, JSON.stringify(em.data));

  // Registrar control fiscal para probar búsqueda por control_fiscal
  const rFis = await reqJson(env, `/api/documentos/${bor.data.id}/fiscal`, "POST", { numero: "00-99887766" }, cookieAdmin);
  assert.equal(rFis.status, 200, JSON.stringify(rFis.data));

  // Onboarding ahora 5/5 (listo: true)
  const ob2 = await reqJson(env, "/api/onboarding", "GET", undefined, cookieAdmin);
  assert.equal(ob2.status, 200);
  assert.equal(ob2.data.completados, 5);
  assert.equal(ob2.data.listo, true);

  // Clientes: paginación + con_deuda=1 (solo Cliente Alfa tiene deuda)
  const cPag = await reqJson(env, "/api/clientes?pagina=0&limite=1", "GET", undefined, cookieAdmin);
  assert.equal(cPag.status, 200);
  assert.equal(cPag.data.clientes.length, 1);
  assert.equal(cPag.data.hay_mas, true);

  const cDeuda = await reqJson(env, "/api/clientes?con_deuda=1", "GET", undefined, cookieAdmin);
  assert.equal(cDeuda.status, 200);
  assert.equal(cDeuda.data.clientes.length, 1);
  assert.equal(cDeuda.data.clientes[0].id, cli.data.id);
  assert.ok(cDeuda.data.clientes[0].saldo_usd > 0);

  // Documentos: búsqueda por N.º de control fiscal
  const dSearch = await reqJson(env, "/api/documentos?tipo=FACTURA&q=99887766", "GET", undefined, cookieAdmin);
  assert.equal(dSearch.status, 200);
  assert.equal(dSearch.data.documentos.length, 1);
  assert.equal(dSearch.data.documentos[0].id, bor.data.id);

  // Registrar un pago y filtrar por método y banco
  const saldoAntesPago = cDeuda.data.clientes[0].saldo_usd;
  const pg = await reqJson(env, "/api/pagos", "POST", {
    documento_id: bor.data.id,
    metodo: "PAGO_MOVIL",
    moneda: "BS",
    monto: "1000,00",
    referencia: "REF123456",
    banco_emisor: "0134 Banesco",
    fecha_pago: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas" }).format(new Date()),
  }, cookieAdmin);
  assert.equal(pg.status, 200, JSON.stringify(pg.data));

  const cDeudaDesp = await reqJson(env, "/api/clientes?con_deuda=1", "GET", undefined, cookieAdmin);
  assert.equal(cDeudaDesp.status, 200);
  assert.equal(cDeudaDesp.data.clientes.length, 1);
  assert.ok(cDeudaDesp.data.clientes[0].saldo_usd < saldoAntesPago, "El saldo con_deuda=1 debe reducirse tras el abono VIGENTE");

  const pMet = await reqJson(env, "/api/pagos?metodo=PAGO_MOVIL&banco=Banesco", "GET", undefined, cookieAdmin);
  assert.equal(pMet.status, 200);
  assert.equal(pMet.data.pagos.length, 1);
  const pOtro = await reqJson(env, "/api/pagos?metodo=ZELLE", "GET", undefined, cookieAdmin);
  assert.equal(pOtro.data.pagos.length, 0);

  // Registrar proveedor y compra para reportes proveedores/precios
  const prov = await reqJson(env, "/api/proveedores", "POST", { rif: "J-30111222-3", nombre: "Proveedor Uno" }, cookieAdmin);
  assert.equal(prov.status, 200);
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas" }).format(new Date());
  await reqJson(env, "/api/compras", "POST", {
    proveedor_id: prov.data.id,
    factura_numero: "COMP-001",
    control_numero: "00-1122",
    fecha: hoy,
    renglones: [{ tipo: "SERVICIO", descripcion: "Hosting", cantidad: "1", costo_usd: "10,00", alicuota_iva: 16 }],
  }, cookieAdmin);

  // Todos los 7 reportes comerciales responden OK al admin
  const tipos = ["productos", "rentabilidad", "clientes", "dias-horas", "meses", "proveedores", "precios"];
  for (const t of tipos) {
    const r = await reqJson(env, `/api/informes/comercial/${t}?desde=${hoy.slice(0, 8)}01&hasta=${hoy}`, "GET", undefined, cookieAdmin);
    assert.equal(r.status, 200, `Reporte ${t} falló: ${JSON.stringify(r.data)}`);
    assert.equal(r.data.ok, true);
    assert.ok(Array.isArray(r.data.filas));
  }

  // Crear usuario SUPERVISOR y verificar RBAC: rentabilidad=403, onboarding=403, productos=200
  const uSup = await reqJson(env, "/api/usuarios", "POST", {
    nombre: "Super Visor",
    email: "sup@test.invalid",
    clave: "ClaveSupervisor2026!",
    rol: "SUPERVISOR",
    acepto_terminos: true,
  }, cookieAdmin);
  assert.equal(uSup.status, 200, JSON.stringify(uSup.data));
  const claveSup = uSup.data.clave_temporal || "ClaveSupervisor2026!";
  const loginSup = await reqJson(env, "/api/login", "POST", { email: "sup@test.invalid", clave: claveSup });
  assert.equal(loginSup.status, 200, JSON.stringify(loginSup.data));
  await db.prepare(`UPDATE usuarios SET debe_cambiar_clave = 0 WHERE email = 'sup@test.invalid'`).run();

  const rRentSup = await reqJson(env, `/api/informes/comercial/rentabilidad?desde=${hoy}&hasta=${hoy}`, "GET", undefined, loginSup.cookie);
  assert.equal(rRentSup.status, 403, JSON.stringify(rRentSup.data));
  assert.equal(rRentSup.data.cambiar_clave, undefined);
  const rObSup = await reqJson(env, "/api/onboarding", "GET", undefined, loginSup.cookie);
  assert.equal(rObSup.status, 403, JSON.stringify(rObSup.data));
  assert.equal(rObSup.data.cambiar_clave, undefined);
  const rProdSup = await reqJson(env, `/api/informes/comercial/productos?desde=${hoy}&hasta=${hoy}`, "GET", undefined, loginSup.cookie);
  assert.equal(rProdSup.status, 200, JSON.stringify(rProdSup.data));

  // Tope de 62 días en Plan Free
  const envFree = crearEnv(db, { MODO_PLAN_FREE: "1" });
  const rFree = await reqJson(envFree, "/api/informes/comercial/productos?desde=2026-01-01&hasta=2026-12-20", "GET", undefined, cookieAdmin);
  assert.equal(rFree.status, 400);
  assert.match(String(rFree.data.error || ""), /62/);
});
