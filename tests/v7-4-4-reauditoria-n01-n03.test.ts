import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import worker from "../src/index";
import { crearBaseDatosD1 } from "./d1";
import { migrar } from "../src/migraciones";
import { crearDbInquilino } from "../src/inquilinos-db";

function fechaCaracas(): string {
  return new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10);
}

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

test("N-01: bloqueo de tasa USD/EUR manipulada en pagos EUR, BS, USD y vuelto + auditoría de override", async () => {
  const db = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY: "llave-maestra-n01-pruebas-32bytes!",
    SUPER_ADMIN_EMAIL: "super@n01.test",
  };
  await migrar(db);
  const hoy = fechaCaracas();

  const inst = await reqApi(env, "/api/instalar", {
    method: "POST",
    body: {
      nombre: "EMPRESA N01 C.A.",
      rif: "J-50001001-1",
      direccion: "Caracas",
      telefono: "04140001001",
      email: "super@n01.test",
      clave: "ClaveSegura2027!N01",
      tipo_contribuyente: "ORDINARIO",
      medio_facturacion: "APP_SENIAT",
    },
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.json));
  const superCookie = inst.cookie!;

  // Tasas del día: USD = 100,00 / EUR = 120,00
  const cfg = await reqApi(env, "/api/config", {
    method: "PUT",
    cookie: superCookie,
    body: {
      tasa_bcv: "100,00",
      tasa_bcv_fecha: hoy,
      tasa_bcv_modo: "MANUAL",
      tasa_eur_bcv: "120,00",
      tasa_eur_fecha: hoy,
      monedas_referencia: "AMBOS",
      confirmar_tasa_distinta: true,
    },
  });
  assert.equal(cfg.status, 200, JSON.stringify(cfg.json));

  // Crear usuario CAJERO y activar clave definitiva
  const uCaj = await reqApi(env, "/api/usuarios", {
    method: "POST",
    cookie: superCookie,
    body: { nombre: "Cajero N01", email: "cajero@n01.test", rol: "CAJERO" },
  });
  assert.equal(uCaj.status, 200, JSON.stringify(uCaj.json));
  const loginCaj1 = await reqApi(env, "/api/login", {
    method: "POST",
    body: { email: "cajero@n01.test", clave: uCaj.json.clave_temporal },
  });
  assert.equal(loginCaj1.status, 200);
  const cambioCaj = await reqApi(env, "/api/cuenta/clave", {
    method: "POST",
    cookie: loginCaj1.cookie!,
    body: { actual: uCaj.json.clave_temporal, nueva: "CajeroSeguro2027!" },
  });
  assert.equal(cambioCaj.status, 200, JSON.stringify(cambioCaj.json));
  const loginCaj2 = await reqApi(env, "/api/login", {
    method: "POST",
    body: { email: "cajero@n01.test", clave: "CajeroSeguro2027!" },
  });
  assert.equal(loginCaj2.status, 200);
  const cajeroCookie = loginCaj2.cookie!;

  // Cliente y factura a crédito por USD 1.000,00 + 16% IVA = USD 1.160,00
  const cli = await reqApi(env, "/api/clientes", {
    method: "POST",
    cookie: superCookie,
    body: { nombre_apellido: "Cliente Crédito N01", rif_cedula: "J-30001001-2" },
  });
  assert.equal(cli.status, 200);
  const bor = await reqApi(env, "/api/documentos", {
    method: "POST",
    cookie: superCookie,
    body: {
      tipo: "FACTURA",
      cliente_id: cli.json.id,
      condicion_pago: "CREDITO",
      lineas: [{ tipo: "SERVICIO", descripcion: "Servicio N01", cantidad: "1", precio_usd: "1000,00", alicuota_iva: 16 }],
    },
  });
  assert.equal(bor.status, 200, JSON.stringify(bor.json));
  const em = await reqApi(env, `/api/documentos/${bor.json.id}/emitir`, {
    method: "POST",
    cookie: superCookie,
    body: { condicion_pago: "CREDITO" },
  });
  assert.equal(em.status, 200, JSON.stringify(em.json));
  const docId = bor.json.id;

  // 1) CAJERO intenta saldar USD 1.160 pagando 1 EUR con tasa USD falsa (0,103448) -> 409
  const atkUsd = await reqApi(env, "/api/pagos", {
    method: "POST",
    cookie: cajeroCookie,
    body: {
      documento_id: docId,
      moneda: "EUR",
      metodo: "EFECTIVO",
      monto: "1,00",
      fecha: hoy,
      tasa: "0,103448",
    },
  });
  assert.equal(atkUsd.status, 409, `Se esperaba 409 por tasa USD manipulada, fue ${atkUsd.status}: ${JSON.stringify(atkUsd.json)}`);
  assert.equal(atkUsd.json?.codigo, "TASA_DISTINTA");

  // 2) CAJERO intenta manipular tasa_eur -> 409
  const atkEur = await reqApi(env, "/api/pagos", {
    method: "POST",
    cookie: cajeroCookie,
    body: {
      documento_id: docId,
      moneda: "EUR",
      metodo: "EFECTIVO",
      monto: "1,00",
      fecha: hoy,
      tasa_eur: "116000,00",
    },
  });
  assert.equal(atkEur.status, 409, `Se esperaba 409 por tasa EUR manipulada, fue ${atkEur.status}: ${JSON.stringify(atkEur.json)}`);
  assert.equal(atkEur.json?.codigo, "TASA_DISTINTA");

  // 3) Pago EUR normal sin tasas manuales -> 200 con conversión exacta 100 EUR * 120 / 100 = USD 120,00
  const okEur = await reqApi(env, "/api/pagos", {
    method: "POST",
    cookie: cajeroCookie,
    body: {
      documento_id: docId,
      moneda: "EUR",
      metodo: "EFECTIVO",
      monto: "100,00",
      fecha: hoy,
    },
  });
  assert.equal(okEur.status, 200, JSON.stringify(okEur.json));
  assert.equal(okEur.json?.saldo_usd, 116000 - 12000);

  // 4) CAJERO intenta vuelto en BS con tasa USD falsa en pago USD -> 409
  const atkVuelto = await reqApi(env, "/api/pagos", {
    method: "POST",
    cookie: cajeroCookie,
    body: {
      documento_id: docId,
      moneda: "USD",
      metodo: "EFECTIVO",
      monto: "10,00",
      fecha: hoy,
      tasa: "10,00",
      vuelto_moneda: "BS",
      billetes: [{ denom_cent: 2000, cantidad: 1 }],
    },
  });
  assert.equal(atkVuelto.status, 409, `Se esperaba 409 por tasa falsa en vuelto USD->BS, fue ${atkVuelto.status}: ${JSON.stringify(atkVuelto.json)}`);

  // 5) Admin con confirmación explícita en tasa USD distinta -> 200 y queda auditado
  const admOverride = await reqApi(env, "/api/pagos", {
    method: "POST",
    cookie: superCookie,
    body: {
      documento_id: docId,
      moneda: "EUR",
      metodo: "TRANSFERENCIA",
      monto: "10,00",
      fecha: hoy,
      tasa: "80,00",
      referencia: "REF-EUR-OVR-01",
      banco_emisor: "BANESCO",
      confirmar_tasa_distinta: true,
    },
  });
  assert.equal(admOverride.status, 200, JSON.stringify(admOverride.json));
  const auditRow = await db
    .prepare(`SELECT accion, detalle FROM auditoria WHERE accion = 'TASA_PAGO_DISTINTA_OVERRIDE' ORDER BY id DESC LIMIT 1`)
    .first<{ accion: string; detalle: string }>();
  assert.ok(auditRow, "Debe auditarse el override de tasa USD en pago EUR");
  assert.match(auditRow!.detalle, /usd_ingresada=80\.0000|ingresada=80\.0000/);

  // 6) Sin tasa de referencia cargada: CAJERO no puede imponer tasa manual en EUR ni BS -> 409
  await db.prepare(`UPDATE perfil_emisor SET tasa_bcv = 0, tasa_eur_bcv = NULL WHERE id = 1`).run();
  const sinRef = await reqApi(env, "/api/pagos", {
    method: "POST",
    cookie: cajeroCookie,
    body: {
      documento_id: docId,
      moneda: "BS",
      metodo: "EFECTIVO",
      monto: "100,00",
      fecha: hoy,
      tasa: "1,00",
    },
  });
  assert.equal(sinRef.status, 409, `Sin tasa de referencia, CAJERO no debe fijar tasa manual: ${sinRef.status} ${JSON.stringify(sinRef.json)}`);
});

test("N-02: empresa en modo PREFIJO tiene exactamente los mismos índices y triggers que la principal", async () => {
  const db = crearBaseDatosD1(":memory:");
  await migrar(db);

  const dbPref = crearDbInquilino(db, "db1_");
  await migrar(dbPref);

  const idxMain = await db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_autoindex%' AND name NOT LIKE 'db1_%' AND name NOT LIKE '_mt_%' ORDER BY name`)
    .all<{ name: string }>();
  const idxPref = await db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'db1_%' ORDER BY name`)
    .all<{ name: string }>();

  const setMain = new Set((idxMain.results || []).map((r) => r.name));
  const setPref = new Set((idxPref.results || []).map((r) => r.name.replace(/^db1_/, "")));

  const faltanEnPref = [...setMain].filter((n) => !setPref.has(n));
  const sobranEnPref = [...setPref].filter((n) => !setMain.has(n));
  assert.deepEqual(faltanEnPref, [], `Índices faltantes en empresa PREFIJO: ${faltanEnPref.join(", ")}`);
  assert.deepEqual(sobranEnPref, [], `Índices extra en empresa PREFIJO: ${sobranEnPref.join(", ")}`);

  const trgMain = await db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name NOT LIKE 'db1_%' ORDER BY name`)
    .all<{ name: string }>();
  const trgPref = await db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'db1_%' ORDER BY name`)
    .all<{ name: string }>();

  const tMain = (trgMain.results || []).map((r) => r.name);
  const tPref = (trgPref.results || []).map((r) => r.name.replace(/^db1_/, ""));
  assert.deepEqual(tPref, tMain, "Triggers en modo PREFIJO deben coincidir con la empresa principal");
});

test("N-04: textos web sin menciones obsoletas a 'UT Bs. 43,00'", () => {
  for (const rel of ["public/index.html", "exenetve-site/index.html"]) {
    if (rel.startsWith("exenetve-site/") && !fs.existsSync(rel)) continue;
    const txt = fs.readFileSync(rel, "utf8");
    assert.doesNotMatch(txt, /UT Bs\. 43,00/i, `${rel} no debe anunciar UT Bs. 43,00 como vigente`);
  }
});
