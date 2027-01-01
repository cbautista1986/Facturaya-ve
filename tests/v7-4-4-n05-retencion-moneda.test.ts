import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index";
import { crearBaseDatosD1 } from "./d1";
import { migrar } from "../src/migraciones";
import { crearDbInquilino } from "../src/inquilinos-db";
import { diagnosticarInquilino, repararInquilino } from "../src/salud-bd";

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

async function crearUsuarioConSesion(
  env: Record<string, unknown>,
  adminCookie: string,
  nombre: string,
  email: string,
  rol: string,
  claveDefinitiva: string
): Promise<string> {
  const u = await reqApi(env, "/api/usuarios", {
    method: "POST",
    cookie: adminCookie,
    body: { nombre, email, rol },
  });
  assert.equal(u.status, 200, JSON.stringify(u.json));
  const login1 = await reqApi(env, "/api/login", {
    method: "POST",
    body: { email, clave: u.json.clave_temporal },
  });
  assert.equal(login1.status, 200);
  const cambio = await reqApi(env, "/api/cuenta/clave", {
    method: "POST",
    cookie: login1.cookie!,
    body: { actual: u.json.clave_temporal, nueva: claveDefinitiva },
  });
  assert.equal(cambio.status, 200, JSON.stringify(cambio.json));
  const login2 = await reqApi(env, "/api/login", {
    method: "POST",
    body: { email, clave: claveDefinitiva },
  });
  assert.equal(login2.status, 200);
  return login2.cookie!;
}

test("N-05: bloquea efectivo/divisas marcados como retención, restringe rol, protege informes y blinda con trigger", async () => {
  const db = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY: "llave-maestra-n05-pruebas-32bytes!",
    SUPER_ADMIN_EMAIL: "super@n05.test",
  };
  await migrar(db);
  const hoy = fechaCaracas();

  // Instalar empresa Ordinaria en APP_SENIAT
  const inst = await reqApi(env, "/api/instalar", {
    method: "POST",
    body: {
      nombre: "EMPRESA N05 C.A.",
      rif: "J-50005005-5",
      direccion: "Caracas",
      telefono: "04140005005",
      email: "super@n05.test",
      clave: "ClaveSegura2027!N05",
      tipo_contribuyente: "ORDINARIO",
      medio_facturacion: "APP_SENIAT",
    },
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.json));
  const adminCookie = inst.cookie!;

  // Tasas del día: USD = 100,00 / EUR = 120,00
  const cfg = await reqApi(env, "/api/config", {
    method: "PUT",
    cookie: adminCookie,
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

  const cajeroCookie = await crearUsuarioConSesion(env, adminCookie, "Cajero N05", "cajero@n05.test", "CAJERO", "CajeroN05!2027");
  const supervisorCookie = await crearUsuarioConSesion(env, adminCookie, "Supervisor N05", "sup@n05.test", "SUPERVISOR", "SupervisorN05!2027");

  // Cliente y factura a crédito por USD 1.000,00 + 16% IVA = USD 1.160,00 (Bs. 116.000,00)
  const cli = await reqApi(env, "/api/clientes", {
    method: "POST",
    cookie: adminCookie,
    body: { nombre_apellido: "Cliente N05 C.A.", rif_cedula: "J-30005005-1" },
  });
  assert.equal(cli.status, 200);
  const bor = await reqApi(env, "/api/documentos", {
    method: "POST",
    cookie: adminCookie,
    body: {
      tipo: "FACTURA",
      cliente_id: cli.json.id,
      condicion_pago: "CREDITO",
      lineas: [{ tipo: "SERVICIO", descripcion: "Consultoría N05", cantidad: "1", precio_usd: "1000,00", alicuota_iva: 16 }],
    },
  });
  assert.equal(bor.status, 200, JSON.stringify(bor.json));
  const em = await reqApi(env, `/api/documentos/${bor.json.id}/emitir`, {
    method: "POST",
    cookie: adminCookie,
    body: { condicion_pago: "CREDITO" },
  });
  assert.equal(em.status, 200, JSON.stringify(em.json));
  const docId = bor.json.id;

  // 1) Payload exacto de la auditoría: CAJERO envía EFECTIVO USD con es_retencion_islr: true
  const atkCajeroIslr = await reqApi(env, "/api/pagos", {
    method: "POST",
    cookie: cajeroCookie,
    body: {
      documento_id: docId,
      metodo: "EFECTIVO",
      moneda: "USD",
      monto: "1160,00",
      es_retencion_islr: true,
      porcentaje_retencion: 3,
      comprobante_retencion: "ISLR-202701-003",
      fecha: hoy,
    },
  });
  assert.equal(atkCajeroIslr.status, 400, `CAJERO con es_retencion_islr en EFECTIVO USD debe dar 400, fue ${atkCajeroIslr.status}: ${JSON.stringify(atkCajeroIslr.json)}`);

  // Verificar que la factura sigue intacta con saldo completo
  const docTrasAtk = await reqApi(env, `/api/documentos/${docId}`, { cookie: adminCookie });
  assert.equal(docTrasAtk.json.saldo_usd, 116000);

  // 2) Variantes con es_retencion_iva / EUR / strings truthy / ADMIN / método cruzado
  const variantes = [
    { cookie: cajeroCookie, body: { documento_id: docId, metodo: "EFECTIVO", moneda: "USD", monto: "120,00", es_retencion_iva: true, comprobante_retencion: "20270100000001", fecha: hoy } },
    { cookie: cajeroCookie, body: { documento_id: docId, metodo: "EFECTIVO", moneda: "EUR", monto: "100,00", es_retencion_islr: true, porcentaje_retencion: 3, comprobante_retencion: "ISLR-202701-004", fecha: hoy } },
    { cookie: adminCookie, body: { documento_id: docId, metodo: "EFECTIVO", moneda: "USD", monto: "100,00", es_retencion_islr: true, porcentaje_retencion: 3, comprobante_retencion: "ISLR-202701-005", fecha: hoy } },
    { cookie: adminCookie, body: { documento_id: docId, metodo: "EFECTIVO", moneda: "USD", monto: "100,00", es_retencion_iva: "true", comprobante_retencion: "20270100000002", fecha: hoy } },
    { cookie: adminCookie, body: { documento_id: docId, metodo: "EFECTIVO", moneda: "BS", monto: "12000,00", es_retencion_iva: 1, comprobante_retencion: "20270100000003", fecha: hoy } },
    { cookie: adminCookie, body: { documento_id: docId, metodo: "TRANSFERENCIA", moneda: "BS", monto: "3000,00", es_retencion_islr: "1", porcentaje_retencion: 3, comprobante_retencion: "ISLR-202701-006", fecha: hoy } },
    { cookie: adminCookie, body: { documento_id: docId, metodo: "RETENCION_IVA", moneda: "USD", monto: "120,00", comprobante_retencion: "20270100000004", fecha: hoy } },
    { cookie: adminCookie, body: { documento_id: docId, metodo: "RETENCION_ISLR", moneda: "EUR", monto: "30,00", porcentaje_retencion: 3, comprobante_retencion: "ISLR-202701-007", fecha: hoy } },
    { cookie: adminCookie, body: { documento_id: docId, metodo: "RETENCION_IVA", moneda: "BS", monto: "12000,00", es_retencion_islr: true, comprobante_retencion: "20270100000005", fecha: hoy } },
    { cookie: adminCookie, body: { documento_id: docId, metodo: "RETENCION_ISLR", moneda: "BS", monto: "3000,00", es_retencion_iva: true, porcentaje_retencion: 3, comprobante_retencion: "ISLR-202701-008", fecha: hoy } },
  ];
  for (const v of variantes) {
    const r = await reqApi(env, "/api/pagos", { method: "POST", cookie: v.cookie, body: v.body });
    assert.equal(r.status, 400, `Variante inválida debe dar 400 (${JSON.stringify(v.body)}), fue ${r.status}: ${JSON.stringify(r.json)}`);
  }

  // 3) Solo ADMIN/SUPER_ADMIN pueden registrar retenciones legítimas
  const cajLegitIva = await reqApi(env, "/api/pagos", {
    method: "POST",
    cookie: cajeroCookie,
    body: {
      documento_id: docId,
      metodo: "RETENCION_IVA",
      moneda: "BS",
      monto: "12000,00",
      comprobante_retencion: "20270100000010",
      fecha: hoy,
    },
  });
  assert.equal(cajLegitIva.status, 403, `CAJERO no debe registrar RETENCION_IVA, fue ${cajLegitIva.status}`);

  const supLegitIslr = await reqApi(env, "/api/pagos", {
    method: "POST",
    cookie: supervisorCookie,
    body: {
      documento_id: docId,
      metodo: "RETENCION_ISLR",
      moneda: "BS",
      monto: "3000,00",
      porcentaje_retencion: 3,
      comprobante_retencion: "ISLR-202701-010",
      fecha: hoy,
    },
  });
  assert.equal(supLegitIslr.status, 403, `SUPERVISOR no debe registrar RETENCION_ISLR, fue ${supLegitIslr.status}`);

  // 4) ADMIN registra retenciones legítimas en BS -> 200
  const okIva = await reqApi(env, "/api/pagos", {
    method: "POST",
    cookie: adminCookie,
    body: {
      documento_id: docId,
      metodo: "RETENCION_IVA",
      moneda: "BS",
      monto: "12000,00",
      tasa: "100,00",
      comprobante_retencion: "20270100000010",
      fecha: hoy,
    },
  });
  assert.equal(okIva.status, 200, JSON.stringify(okIva.json));

  const okIslr = await reqApi(env, "/api/pagos", {
    method: "POST",
    cookie: adminCookie,
    body: {
      documento_id: docId,
      metodo: "RETENCION_ISLR",
      moneda: "BS",
      monto: "3000,00",
      tasa: "100,00",
      porcentaje_retencion: 3,
      comprobante_retencion: "ISLR-202701-010",
      fecha: hoy,
    },
  });
  assert.equal(okIslr.status, 200, JSON.stringify(okIslr.json));

  // 5) Trigger SQLite pago_retencion_solo_bs impide insertar retención en USD/EUR en principal y PREFIJO
  await assert.rejects(
    async () => {
      await db
        .prepare(
          `INSERT INTO pagos (documento_id, modo, numero, metodo, es_retencion_islr, moneda, monto_recibido, tasa_e8, monto_usd, saldo_despues_usd, fecha_pago, registrado_en, registrado_por, reglas_json)
           VALUES (?, 'PRACTICA', 9901, 'OTRO', 1, 'USD', 116000, NULL, 116000, 0, ?, ?, 1, '{}')`
        )
        .bind(docId, hoy, new Date().toISOString())
        .run();
    },
    /bolívares|retención/i,
    "El trigger pago_retencion_solo_bs debe bloquear retención ISLR en USD"
  );

  await assert.rejects(
    async () => {
      await db
        .prepare(
          `INSERT INTO pagos (documento_id, modo, numero, metodo, es_retencion_iva, moneda, monto_recibido, tasa_e8, monto_usd, saldo_despues_usd, fecha_pago, registrado_en, registrado_por, reglas_json)
           VALUES (?, 'PRACTICA', 9902, 'OTRO', 1, 'EUR', 10000, 10000000000, 12000, 0, ?, ?, 1, '{}')`
        )
        .bind(docId, hoy, new Date().toISOString())
        .run();
    },
    /bolívares|retención/i,
    "El trigger pago_retencion_solo_bs debe bloquear retención IVA en EUR"
  );

  // Verificar paridad en modo PREFIJO
  const dbPref = crearDbInquilino(db, "db1_");
  await migrar(dbPref);
  const trgPref = await db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'db1_pago_retencion_solo_bs'`)
    .first<{ name: string }>();
  assert.ok(trgPref, "La empresa PREFIJO debe tener el trigger db1_pago_retencion_solo_bs");

  // 6) Defensa en profundidad en informes + detección en salud-bd ante fila legada corrupta
  await db.prepare(`DROP TRIGGER IF EXISTS pago_retencion_solo_bs`).run();
  await db
    .prepare(
      `INSERT INTO pagos (documento_id, modo, numero, metodo, es_retencion_islr, moneda, monto_recibido, tasa_e8, monto_usd, saldo_despues_usd, fecha_pago, registrado_en, registrado_por, reglas_json, comprobante_retencion, porcentaje_retencion)
       VALUES (?, 'PRACTICA', 9903, 'OTRO', 1, 'USD', 116000, NULL, 116000, 0, ?, ?, 1, '{}', 'ISLR-CORRUPT-1', 3)`
    )
    .bind(docId, hoy, new Date().toISOString())
    .run();
  await db
    .prepare(
      `INSERT INTO pagos (documento_id, modo, numero, metodo, es_retencion_iva, moneda, monto_recibido, tasa_e8, monto_usd, saldo_despues_usd, fecha_pago, registrado_en, registrado_por, reglas_json, comprobante_retencion)
       VALUES (?, 'PRACTICA', 9904, 'OTRO', 1, 'EUR', 50000, 10000000000, 60000, 0, ?, ?, 1, '{}', '20270100009999')`
    )
    .bind(docId, hoy, new Date().toISOString())
    .run();

  const cierre = await reqApi(env, `/api/informes/cierre-caja?desde=${hoy}&hasta=${hoy}`, { cookie: adminCookie });
  assert.equal(cierre.status, 200, JSON.stringify(cierre.json));
  assert.equal(cierre.json.recaudacion.retenciones_iva_bs, 1200000, "cierre-caja no debe sumar retenciones IVA en divisas como Bs");
  assert.equal(cierre.json.recaudacion.retenciones_islr_bs, 300000, "cierre-caja no debe sumar retenciones ISLR en divisas como Bs");

  const islrInf = await reqApi(env, `/api/informes/islr?desde=${hoy}&hasta=${hoy}`, { cookie: adminCookie });
  assert.equal(islrInf.status, 200, JSON.stringify(islrInf.json));
  assert.equal(islrInf.json.retenido_bs, 300000, "informe ISLR no debe incluir filas corruptas en divisas");
  assert.equal(islrInf.json.n_retenciones, 1);

  const ventasInf = await reqApi(env, `/api/informes/ventas?desde=${hoy}&hasta=${hoy}`, { cookie: adminCookie });
  assert.equal(ventasInf.status, 200, JSON.stringify(ventasInf.json));
  assert.equal(ventasInf.json.retenciones_periodo.length, 1, "Libro de Ventas no debe incluir retenciones IVA en divisas");
  assert.equal(ventasInf.json.iva_retenido_bs, 1200000);

  const mes = hoy.slice(0, 7);
  const resIva = await reqApi(env, `/api/informes/resumen-iva?desde=${mes}-01&hasta=${hoy}`, { cookie: adminCookie });
  assert.equal(resIva.status, 200, JSON.stringify(resIva.json));
  assert.equal(resIva.json.filas[0]?.retenciones_bs, 1200000);
  assert.equal(resIva.json.total?.retenciones_bs, 1200000);

  // salud-bd detecta tanto el trigger faltante como las filas corruptas en moneda <> 'BS' y repara el trigger
  const diag = await diagnosticarInquilino(db, env, { codigo: "principal" });
  assert.ok(diag.triggers_faltantes.includes("pago_retencion_solo_bs"), "salud-bd debe detectar falta de pago_retencion_solo_bs");
  assert.ok(diag.problemas.some((p) => p.codigo === "RETENCION_MONEDA_INVALIDA"), "salud-bd debe advertir retenciones corruptas en divisas");

  await repararInquilino(db, env, "principal");
  const trgRep = await db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'pago_retencion_solo_bs'`)
    .first<{ name: string }>();
  assert.ok(trgRep, "repararInquilino debe restaurar pago_retencion_solo_bs");
});
