import test from "node:test";
import assert from "node:assert/strict";
import app from "../src/index";
import { crearBaseDatosD1 } from "./d1";
import {
  normalizarReferenciaPago,
  validarReferenciaOpcional,
  calcularDesgloseEfectivo,
  limpiarConciliacionPago,
} from "../src/pagos-conciliacion";
import { diagnosticarInquilino } from "../src/salud-bd";
import { fechaCaracas } from "../src/comun";

const CLAVE = "ClaveConciliacionV6016!";

async function reqJson(
  env: Record<string, unknown>,
  jar: Record<string, string>,
  ruta: string,
  method = "GET",
  body?: unknown
) {
  const headers: Record<string, string> = {};
  const cookie = Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  if (cookie) headers["Cookie"] = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await app.fetch(
    new Request(`http://local${ruta}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
    env
  );
  const setCookie = res.headers.get("set-cookie");
  if (setCookie) {
    for (const part of setCookie.split(/,(?=\s*[a-zA-Z0-9_-]+=)/)) {
      const m = /^\s*([^=]+)=([^;]*)/.exec(part);
      if (m) {
        if (m[2] === "") delete jar[m[1].trim()];
        else jar[m[1].trim()] = m[2];
      }
    }
  }
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

async function prepararEmpresa() {
  const db = crearBaseDatosD1(":memory:");
  const emailAdmin = "admin-concil@ejemplo.invalid";
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY: "llave_maestra_sintetica_v6016_pagos",
    SUPER_ADMIN_EMAIL: emailAdmin,
  };
  const jar: Record<string, string> = {};
  const inst = await reqJson(env, jar, "/api/instalar", "POST", {
    nombre: "COMERCIAL CONCILIACION C.A.",
    rif: "J-50061600-1",
    direccion: "Av. Libertador, Caracas",
    telefono: "0414-0006016",
    email: emailAdmin,
    tipo_contribuyente: "ORDINARIO",
    medio_facturacion: "APP_SENIAT",
    clave: CLAVE,
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.data));
  await db
    .prepare(`UPDATE perfil_emisor SET tasa_bcv = '50.00', tasa_bcv_fecha = ? WHERE id = 1`)
    .bind(new Date().toISOString())
    .run();

  const cli = await reqJson(env, jar, "/api/clientes", "POST", {
    rif_cedula: "V-12345678",
    nombre_apellido: "María Pérez",
    whatsapp: "0412-5551234",
    email: "maria@ejemplo.invalid",
  });
  assert.equal(cli.status, 200, JSON.stringify(cli.data));
  const item = await reqJson(env, jar, "/api/catalogo", "POST", {
    tipo: "SERVICIO",
    nombre: "Servicio Contable",
    precio_usd: "100,00",
    iva_porcentaje: 16,
  });
  assert.equal(item.status, 200, JSON.stringify(item.data));

  const crearFacturaEmitida = async (precioUsd: string) => {
    const bor = await reqJson(env, jar, "/api/documentos", "POST", {
      tipo: "FACTURA",
      cliente_id: cli.data.id,
      condicion: "CONTADO",
      lineas: [
        {
          catalogo_id: item.data.id,
          tipo: "SERVICIO",
          descripcion: "Servicio Contable",
          cantidad: "1",
          precio_usd: precioUsd,
          alicuota_iva: 16,
        },
      ],
    });
    assert.equal(bor.status, 200, JSON.stringify(bor.data));
    const emi = await reqJson(env, jar, `/api/documentos/${bor.data.id}/emitir`, "POST", {});
    assert.equal(emi.status, 200, JSON.stringify(emi.data));
    return bor.data.id as number;
  };

  return { db, env, jar, crearFacturaEmitida };
}

test("v6.0.16 (1): Matemática pura de referencias y billetes/vuelto en enteros exactos", () => {
  assert.equal(normalizarReferenciaPago(" ref-001 234 "), "REF001234");
  assert.equal(normalizarReferenciaPago("12"), null);
  assert.equal(validarReferenciaOpcional("").ok, true);
  assert.equal(validarReferenciaOpcional("12").ok, false);

  // Pago USD en billetes: 2x$20 + 1x$10 = $50, aplicado $35 -> vuelto $15 (exacto)
  const usdOk = calcularDesgloseEfectivo({
    moneda: "USD",
    billetesRaw: [
      { denominacion_cent: 2000, cantidad: 2 },
      { denominacion_cent: 1000, cantidad: 1 },
    ],
    montoAplicadoCent: 3500,
    vueltoMonedaRaw: "USD",
  });
  assert.equal(usdOk.ok, true);
  if (usdOk.ok && usdOk.desglose) {
    assert.equal(usdOk.desglose.recibido_cent, 5000);
    assert.equal(usdOk.desglose.aplicado_cent, 3500);
    assert.equal(usdOk.desglose.vuelto_cent, 1500);
    assert.equal(usdOk.desglose.vuelto_entregado_cent, 1500);
  }

  // Vuelto en Bs a tasa BCV 50,00 -> $15 = Bs. 750,00
  const mixOk = calcularDesgloseEfectivo({
    moneda: "USD",
    billetesRaw: [{ denominacion_cent: 5000, cantidad: 1 }],
    montoAplicadoCent: 3500,
    vueltoMonedaRaw: "BS",
    tasaE8: 50_00000000,
  });
  assert.equal(mixOk.ok, true);
  if (mixOk.ok && mixOk.desglose) {
    assert.equal(mixOk.desglose.vuelto_moneda, "BS");
    assert.equal(mixOk.desglose.vuelto_entregado_cent, 75000);
  }

  // Insuficiente -> rechazado
  const insuf = calcularDesgloseEfectivo({
    moneda: "USD",
    billetesRaw: [{ denominacion_cent: 2000, cantidad: 1 }],
    montoAplicadoCent: 3500,
  });
  assert.equal(insuf.ok, false);

  // Cantidad inválida o denominación desconocida -> rechazado
  assert.equal(
    calcularDesgloseEfectivo({
      moneda: "USD",
      billetesRaw: [{ denominacion_cent: 2000, cantidad: 1.5 }],
      montoAplicadoCent: 1000,
    }).ok,
    false
  );
  assert.equal(
    calcularDesgloseEfectivo({
      moneda: "USD",
      billetesRaw: [{ denominacion_cent: 7777, cantidad: 1 }],
      montoAplicadoCent: 1000,
    }).ok,
    false
  );

  // Todos en cero -> null (opcional)
  const vacio = calcularDesgloseEfectivo({
    moneda: "USD",
    billetesRaw: [{ denominacion_cent: 2000, cantidad: 0 }],
    montoAplicadoCent: 1000,
  });
  assert.equal(vacio.ok, true);
  if (vacio.ok) assert.equal(vacio.desglose, null);

  // Normalización de teléfono Pago Móvil
  const pm = limpiarConciliacionPago({
    metodo: "PAGO_MOVIL",
    moneda: "BS",
    esRetencion: false,
    montoAplicadoCent: 50000,
    body: {
      banco_emisor: "0134 Banesco",
      pagador_contacto: "+58 412-5551234",
      pagador_documento: "V-12345678",
      referencia: "0012-3456",
    },
  });
  assert.equal(pm.ok, true);
  if (pm.ok) {
    assert.equal(pm.datos.pagador_contacto, "04125551234");
    assert.equal(pm.datos.referencia_norm, "00123456");
  }
});

test("v6.0.16 (2): Anti-duplicados (Pago Móvil por banco/fecha, Zelle global), liberación al anular, búsqueda y Cierre de Caja", async () => {
  const { db, env, jar, crearFacturaEmitida } = await prepararEmpresa();
  const hoy = fechaCaracas();
  const f1 = await crearFacturaEmitida("50,00");
  const f2 = await crearFacturaEmitida("50,00");

  // Pago Móvil 1 con datos completos
  const p1 = await reqJson(env, jar, "/api/pagos", "POST", {
    documento_id: f1,
    metodo: "PAGO_MOVIL",
    moneda: "BS",
    monto: "1000,00",
    tasa: "50,00",
    banco_emisor: "0134 Banesco",
    banco_receptor: "0102 Banco de Venezuela",
    pagador_nombre: "María Pérez",
    pagador_documento: "V-12345678",
    pagador_contacto: "0412-5551234",
    referencia: "1234-5678",
    fecha: hoy,
  });
  assert.equal(p1.status, 200, JSON.stringify(p1.data));

  // Repetir la misma referencia normalizada en el mismo banco y fecha -> 409 REFERENCIA_DUPLICADA
  const pDup = await reqJson(env, jar, "/api/pagos", "POST", {
    documento_id: f2,
    metodo: "PAGO_MOVIL",
    moneda: "BS",
    monto: "500,00",
    tasa: "50,00",
    banco_emisor: "0134 Banesco",
    referencia: "12345678",
    fecha: hoy,
  });
  assert.equal(pDup.status, 409);
  assert.equal(pDup.data.codigo, "REFERENCIA_DUPLICADA");
  assert.match(pDup.data.error, /REC-00000001/);

  // Misma referencia pero en OTRO banco emisor -> permitido
  const pOtroBanco = await reqJson(env, jar, "/api/pagos", "POST", {
    documento_id: f2,
    metodo: "PAGO_MOVIL",
    moneda: "BS",
    monto: "500,00",
    tasa: "50,00",
    banco_emisor: "0105 Mercantil",
    referencia: "12345678",
    fecha: hoy,
  });
  assert.equal(pOtroBanco.status, 200, JSON.stringify(pOtroBanco.data));

  // Anular p1 -> libera la referencia en 0134 Banesco
  const an = await reqJson(env, jar, `/api/pagos/${p1.data.id}/anular`, "POST", { motivo: "Error de carga inicial" });
  assert.equal(an.status, 200, JSON.stringify(an.data));

  const pReuso = await reqJson(env, jar, "/api/pagos", "POST", {
    documento_id: f1,
    metodo: "PAGO_MOVIL",
    moneda: "BS",
    monto: "1000,00",
    tasa: "50,00",
    banco_emisor: "0134 Banesco",
    referencia: "12345678",
    fecha: hoy,
  });
  assert.equal(pReuso.status, 200, JSON.stringify(pReuso.data));

  // Zelle global: misma referencia aunque cambie correo o documento -> 409
  const z1 = await reqJson(env, jar, "/api/pagos", "POST", {
    documento_id: f1,
    metodo: "ZELLE",
    moneda: "USD",
    monto: "20,00",
    pagador_nombre: "María Pérez",
    pagador_contacto: "maria@ejemplo.invalid",
    referencia: "ZEL-998877",
    fecha: hoy,
  });
  assert.equal(z1.status, 200, JSON.stringify(z1.data));

  const zDup = await reqJson(env, jar, "/api/pagos", "POST", {
    documento_id: f2,
    metodo: "ZELLE",
    moneda: "USD",
    monto: "10,00",
    pagador_contacto: "otro@ejemplo.invalid",
    referencia: "zel998877",
    fecha: hoy,
  });
  assert.equal(zDup.status, 409);
  assert.equal(zDup.data.codigo, "REFERENCIA_DUPLICADA");

  // Efectivo con billetes: $40 en billetes aplicado a $15 -> monto_usd queda en 1500 (no 4000) y guarda vuelto 2500
  const ef = await reqJson(env, jar, "/api/pagos", "POST", {
    documento_id: f2,
    metodo: "EFECTIVO",
    moneda: "USD",
    monto: "15,00",
    billetes: [{ denominacion_cent: 2000, cantidad: 2 }],
    vuelto_moneda: "USD",
    fecha: hoy,
  });
  assert.equal(ef.status, 200, JSON.stringify(ef.data));

  const recEf = await reqJson(env, jar, `/api/pagos/${ef.data.id}`);
  assert.equal(recEf.status, 200);
  assert.equal(recEf.data.pago.monto_recibido, 1500);
  assert.equal(recEf.data.pago.monto_usd, 1500);
  const detEf = JSON.parse(recEf.data.pago.detalle_efectivo_json);
  assert.equal(detEf.recibido_cent, 4000);
  assert.equal(detEf.vuelto_cent, 2500);

  // Trigger pago_inmutable impide modificar las nuevas columnas en REAL
  await assert.rejects(
    db.prepare(`UPDATE pagos SET referencia_norm = 'ALTERADO' WHERE id = ?`).bind(z1.data.id).run()
  );
  await assert.rejects(
    db.prepare(`UPDATE pagos SET banco_emisor = '0191 BNC' WHERE id = ?`).bind(pReuso.data.id).run()
  );
  await assert.rejects(
    db.prepare(`UPDATE pagos SET detalle_efectivo_json = '{}' WHERE id = ?`).bind(ef.data.id).run()
  );

  // Búsqueda en GET /api/pagos por correo, banco y referencia normalizada
  const bMail = await reqJson(env, jar, "/api/pagos?q=maria@ejemplo.invalid");
  assert.equal(bMail.status, 200);
  assert.ok(bMail.data.pagos.some((x: any) => x.id === z1.data.id));

  const bBanco = await reqJson(env, jar, "/api/pagos?q=Mercantil");
  assert.equal(bBanco.status, 200);
  assert.ok(bBanco.data.pagos.some((x: any) => x.id === pOtroBanco.data.id));

  // Cierre de caja devuelve las columnas de conciliación
  const cierre = await reqJson(env, jar, `/api/informes/cierre-caja?desde=${hoy}&hasta=${hoy}`);
  assert.equal(cierre.status, 200);
  const pagoZ = cierre.data.recaudacion.pagos.find((x: any) => x.id === z1.data.id);
  assert.equal(pagoZ.pagador_contacto, "maria@ejemplo.invalid");
  const pagoEf = cierre.data.recaudacion.pagos.find((x: any) => x.id === ef.data.id);
  assert.ok(pagoEf.detalle_efectivo_json);

  // Salud BD reconoce la migración 0032 y el trigger pago_inmutable actualizado
  const salud = await diagnosticarInquilino(db, env, { codigo: "principal" });
  assert.equal(salud.migraciones_faltantes.length, 0);
  assert.equal(salud.triggers_faltantes.length, 0);
});
