import test from "node:test";
import assert from "node:assert/strict";
import { crearBaseDatosD1 } from "./d1";
import app from "../src/index";
import { migrar, MIGRACIONES } from "../src/migraciones";
import {
  evaluarAnulacionCompra,
  expandirFilasTxtRetencionIvaPorAlicuota,
  generarTxtRetencionIvaSeniat,
  sumarBasesUnicasPorFactura,
} from "../src/reglas-fiscales";
import { cifrarSecreto, descifrarSecreto, firmarHmacDigestRespaldo, verificarHmacDigestRespaldo } from "../src/cifrado";
import { registrarEnvioInquilino, actualizarEnvioInquilino } from "../src/correo-plataforma";
import { diagnosticarInquilino, repararInquilino, TRIGGERS_INMUTABILIDAD } from "../src/salud-bd";
import { ejecutarRespaldoR2, type AlmacenR2 } from "../src/respaldos-r2";

const MASTER_KEY_OLD = "ClaveMaestraAnteriorV59ParaRotacion2026!";
const MASTER_KEY_NEW = "ClaveMaestraNuevaV510ParaRotacion2026!!";

test("v5.10 (1): Ciclo de vida de correo actualiza fila INTENTANDO in-place sin duplicados ni huérfanos", async () => {
  const db = crearBaseDatosD1(":memory:");
  await migrar(db);

  const id = await registrarEnvioInquilino(db, {
    tipo: "FACTURA",
    destinatario: "cliente@empresa.ve",
    asunto: "Factura 00000001",
    proveedor: "RESEND",
    estado: "INTENTANDO",
  });
  assert.ok(typeof id === "number" && id > 0, "registrarEnvioInquilino debe devolver el id insertado");

  await actualizarEnvioInquilino(db, id!, {
    estado: "INDETERMINADO",
    proveedor: "RESEND",
    motivo: "AbortError: timeout de red",
  });

  const filas = await db.prepare(`SELECT id, estado, motivo FROM correo_envios`).all<{ id: number; estado: string; motivo: string }>();
  assert.equal(filas.results.length, 1, "No debe duplicar filas en correo_envios");
  assert.equal(filas.results[0].id, id);
  assert.equal(filas.results[0].estado, "INDETERMINADO");
  assert.match(filas.results[0].motivo, /timeout/i);

  await actualizarEnvioInquilino(db, id!, {
    estado: "ENVIADO",
    proveedor: "BREVO",
    message_id: "msg-ok-123",
    motivo: "",
  });
  const final = await db.prepare(`SELECT estado, proveedor, message_id, motivo FROM correo_envios WHERE id = ?`).bind(id).first<any>();
  assert.equal(final.estado, "ENVIADO");
  assert.equal(final.proveedor, "BREVO");
  assert.equal(final.message_id, "msg-ok-123");
  assert.equal(final.motivo, "");
});

test("v5.10 (2): Rotación de MASTER_KEY con MASTER_KEY_ANTERIOR descifra secretos y valida firmas HMAC", async () => {
  const secreto = "TokenSecretoImprenta2026!";
  const cifradoConVieja = await cifrarSecreto(secreto, { MASTER_KEY: MASTER_KEY_OLD });
  assert.ok(cifradoConVieja.startsWith("enc:v2:mk:"));

  // Con la nueva MASTER_KEY sola debe fallar el descifrado (devuelve "")
  const sinAnterior = await descifrarSecreto(cifradoConVieja, { MASTER_KEY: MASTER_KEY_NEW });
  assert.equal(sinAnterior, "");

  // Con MASTER_KEY + MASTER_KEY_ANTERIOR debe descifrar limpiamente
  const conAnterior = await descifrarSecreto(cifradoConVieja, {
    MASTER_KEY: MASTER_KEY_NEW,
    MASTER_KEY_ANTERIOR: MASTER_KEY_OLD,
  });
  assert.equal(conAnterior, secreto);

  // Verificación HMAC v2 de respaldos históricos durante rotación
  const payload = '{"version":1,"datos":{"ok":true}}';
  const hashBuf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  const shaHex = [...new Uint8Array(hashBuf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const conteos = { documentos: 5 };
  const sumas = { total_usd: 12500 };

  const firmaVieja = await firmarHmacDigestRespaldo("REAL", shaHex, conteos, sumas, { MASTER_KEY: MASTER_KEY_OLD });
  assert.ok(firmaVieja.startsWith("hmac:v2:mk:"));

  const verifSinAnterior = await verificarHmacDigestRespaldo(firmaVieja, "REAL", shaHex, conteos, sumas, {
    MASTER_KEY: MASTER_KEY_NEW,
  });
  assert.equal(verifSinAnterior, false);

  const verifConAnterior = await verificarHmacDigestRespaldo(firmaVieja, "REAL", shaHex, conteos, sumas, {
    MASTER_KEY: MASTER_KEY_NEW,
    MASTER_KEY_ANTERIOR: MASTER_KEY_OLD,
  });
  assert.equal(verifConAnterior, true, "Debe validar firma HMAC emitida con MASTER_KEY_ANTERIOR");
});

test("v5.10 (3): Payload JSON sobredimensionado devuelve HTTP 413 uniforme vía ErrorPayloadGrande", async () => {
  const db = crearBaseDatosD1(":memory:");
  await migrar(db);
  const gigante = JSON.stringify({ email: "a@b.com", password: "x".repeat(300_000) });
  const res = await app.fetch(
    new Request("https://facturayave.com/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://facturayave.com" },
      body: gigante,
    }),
    { DB: db, MASTER_KEY: MASTER_KEY_NEW } as any
  );
  assert.equal(res.status, 413);
  const body = (await res.json()) as { error?: string };
  assert.match(String(body.error ?? ""), /grande|permitido/i);
});

test("v5.10 (4): Bloqueo Art. 70 RLIVA para anulación de compras REAL en períodos cerrados (mensual y quincenal SPE)", () => {
  // Contribuyente ORDINARIO: período mensual
  const rMesCerrado = evaluarAnulacionCompra(
    { estado: "REGISTRADA", modo: "REAL", fecha: "2026-09-28" },
    { fechaActualCaracas: "2026-10-02", tipoContribuyente: "ORDINARIO" }
  );
  assert.equal(rMesCerrado.permitida, false);
  assert.equal(rMesCerrado.codigo, "COMPRA_MES_CERRADO");
  assert.match(rMesCerrado.motivo ?? "", /mes fiscal|Nota de Crédito/i);

  const rMesAbierto = evaluarAnulacionCompra(
    { estado: "REGISTRADA", modo: "REAL", fecha: "2026-10-01" },
    { fechaActualCaracas: "2026-10-25", tipoContribuyente: "ORDINARIO" }
  );
  assert.equal(rMesAbierto.permitida, true);

  // Contribuyente ESPECIAL (SPE): período quincenal (1-15 y 16-fin)
  const rQuincenaCerrada = evaluarAnulacionCompra(
    { estado: "REGISTRADA", modo: "REAL", fecha: "2026-10-14" },
    { fechaActualCaracas: "2026-10-16", tipoContribuyente: "ESPECIAL" }
  );
  assert.equal(rQuincenaCerrada.permitida, false);
  assert.equal(rQuincenaCerrada.codigo, "COMPRA_QUINCENA_CERRADA");
  assert.match(rQuincenaCerrada.motivo ?? "", /quincena|Nota de Crédito/i);

  const rQuincenaAbierta = evaluarAnulacionCompra(
    { estado: "REGISTRADA", modo: "REAL", fecha: "2026-10-16" },
    { fechaActualCaracas: "2026-10-28", tipoContribuyente: "ESPECIAL" }
  );
  assert.equal(rQuincenaAbierta.permitida, true);

  // Modo PRACTICA siempre permitido
  const rPractica = evaluarAnulacionCompra(
    { estado: "REGISTRADA", modo: "PRACTICA", fecha: "2025-01-01" },
    { fechaActualCaracas: "2026-10-28", tipoContribuyente: "ESPECIAL" }
  );
  assert.equal(rPractica.permitida, true);
});

test("v5.10 (5): Expansión multi-alícuota TXT IVA SENIAT divide retención en centavos exactos sin duplicar exento", () => {
  const filas = expandirFilasTxtRetencionIvaPorAlicuota([
    {
      fecha_documento: "2026-10-10",
      tipo_documento: "FACTURA",
      proveedor_rif: "J-87654321-0",
      factura_numero: "FAC-001",
      control_numero: "00-00000101",
      total_compra_bs: 264_00, // 100 base@16% (16 IVA) + 100 base@8% (8 IVA) + 40 exento = 264,00 Bs
      base_imponible_bs: 200_00,
      monto_retenido_bs: 18_01, // 75% de 24,00 = 18,00 + 1 centavo impar para probar residuo exacto
      documento_afectado: null,
      numero_comprobante: "20261000000001",
      expediente_importacion: null,
      impuestos: [
        { alicuota_cent: 1600, base_bs: 100_00, iva_bs: 16_00 },
        { alicuota_cent: 800, base_bs: 100_00, iva_bs: 8_00 },
        { alicuota_cent: 0, base_bs: 40_00, iva_bs: 0 },
      ],
    },
  ]);

  assert.equal(filas.length, 2, "Debe generar 1 fila por cada alícuota gravada (8% y 16%)");
  assert.equal(filas[0].alicuota_cent, 800);
  assert.equal(filas[1].alicuota_cent, 1600);
  assert.equal(filas[0].monto_exento_bs, 40_00, "Exento va solo en la primera fila");
  assert.equal(filas[1].monto_exento_bs, 0, "Exento no debe duplicarse en la segunda fila");
  assert.equal(
    filas[0].monto_retenido_bs + filas[1].monto_retenido_bs,
    18_01,
    "La suma exacta en centavos de las filas debe igualar el monto retenido total"
  );

  const txt = generarTxtRetencionIvaSeniat("J-12345678-9", "202610", filas);
  const lineas = txt.trim().split("\r\n");
  assert.equal(lineas.length, 2);
  assert.equal(lineas[0].split("\t").length, 16);
  assert.equal(lineas[1].split("\t").length, 16);
});

test("v5.10 (6): Deduplicación de bases imponibles ISLR evita doble conteo cuando hay múltiples abonos", () => {
  const res = sumarBasesUnicasPorFactura([
    { factura_id: 10, base_imponible_bs: 500_00, base_imponible_usd: 10_00 },
    { factura_id: 10, base_imponible_bs: 500_00, base_imponible_usd: 10_00 },
    { factura_id: 11, base_imponible_bs: 300_00, base_imponible_usd: 6_00 },
  ]);
  assert.equal(res.base_imponible_bs, 800_00);
  assert.equal(res.base_imponible_usd, 16_00);
});

test("v5.10 (7): Migración 0027 protege contra retenciones duplicadas VIGENTE y habilita alícuota 31%", async () => {
  const db = crearBaseDatosD1(":memory:");
  await migrar(db);
  assert.ok(MIGRACIONES.some((m) => m.id === "0027_estabilizacion_v5_10"));

  const param = await db
    .prepare(`SELECT valor FROM parametros_fiscales WHERE clave = 'iva_alicuotas_cent' ORDER BY vigente_desde DESC LIMIT 1`)
    .first<{ valor: string }>();
  assert.ok(param?.valor.includes("3100"), `parametros_fiscales debe incluir 3100 (actual: ${param?.valor})`);

  // Insertar proveedor y compra
  await db.prepare(`INSERT INTO proveedores (id, rif, nombre) VALUES (1, 'J-30000001-1', 'Proveedor Test')`).run();
  await db
    .prepare(
      `INSERT INTO compras (id, modo, proveedor_id, proveedor_rif, proveedor_nombre, factura_numero, fecha, subtotal_usd, iva_usd, total_usd, tasa_e8, subtotal_bs, iva_bs, total_bs, renglones_json, registrado_en)
       VALUES (1, 'REAL', 1, 'J-30000001-1', 'Proveedor Test', 'F-001', '2026-10-10', 10000, 1600, 11600, 5000000000, 500000, 80000, 580000, '[]', '2026-10-10T12:00:00Z')`
    )
    .run();

  const insertarRet = (comp: string, corr: number, estado = "VIGENTE") =>
    db
      .prepare(
        `INSERT INTO retenciones_compras (modo, compra_id, tipo_impuesto, periodo_ym, correlativo, numero_comprobante, fecha_retencion, proveedor_rif, proveedor_nombre, factura_numero, base_imponible_bs, iva_compra_bs, porcentaje_cent, monto_retenido_bs, estado)
         VALUES ('REAL', 1, 'IVA', '202610', ?, ?, '2026-10-10', 'J-30000001-1', 'Proveedor Test', 'F-001', 500000, 80000, 7500, 60000, ?)`
      )
      .bind(corr, comp, estado)
      .run();

  await insertarRet("20261000000001", 1, "VIGENTE");

  // Segundo comprobante VIGENTE para el mismo (compra_id, tipo_impuesto) debe fallar por índice único parcial
  await assert.rejects(() => insertarRet("20261000000002", 2, "VIGENTE"), /UNIQUE/i);

  // Tras anular el primero, se puede emitir uno nuevo VIGENTE limpiamente
  await db.prepare(`UPDATE retenciones_compras SET estado = 'ANULADA', motivo_anulacion = 'Error de porcentaje' WHERE id = 1`).run();
  await insertarRet("20261000000002", 2, "VIGENTE");
  const totalV = await db.prepare(`SELECT COUNT(*) AS n FROM retenciones_compras WHERE compra_id = 1 AND estado = 'VIGENTE'`).first<{ n: number }>();
  assert.equal(totalV?.n, 1);
});

test("v5.10 (8): Salud BD audita 18 candados, descuadre en Bs y repara correlativos de retenciones_compras", async () => {
  const db = crearBaseDatosD1(":memory:");
  await migrar(db);
  assert.equal(TRIGGERS_INMUTABILIDAD.length, 18);

  // Sembrar una retención sin fila correspondiente en tabla correlativos
  await db.prepare(`INSERT INTO proveedores (id, rif, nombre) VALUES (1, 'J-30000002-2', 'Prov Correl')`).run();
  await db
    .prepare(
      `INSERT INTO compras (id, modo, proveedor_id, proveedor_rif, proveedor_nombre, factura_numero, fecha, subtotal_usd, iva_usd, total_usd, tasa_e8, subtotal_bs, iva_bs, total_bs, renglones_json, registrado_en)
       VALUES (1, 'REAL', 1, 'J-30000002-2', 'Prov Correl', 'F-002', '2026-10-12', 10000, 1600, 11600, 5000000000, 500000, 80000, 580000, '[]', '2026-10-12T12:00:00Z')`
    )
    .run();
  await db
    .prepare(
      `INSERT INTO retenciones_compras (modo, compra_id, tipo_impuesto, periodo_ym, correlativo, numero_comprobante, fecha_retencion, proveedor_rif, proveedor_nombre, factura_numero, base_imponible_bs, iva_compra_bs, porcentaje_cent, monto_retenido_bs, estado)
       VALUES ('REAL', 1, 'IVA', '202610', 7, '20261000000007', '2026-10-12', 'J-30000002-2', 'Prov Correl', 'F-002', 500000, 80000, 7500, 60000, 'VIGENTE')`
    )
    .run();

  const diag1 = await diagnosticarInquilino(db, "principal", "Principal");
  assert.equal(diag1.triggers_esperados, 18);
  assert.equal(diag1.triggers_ok, true);
  assert.ok(
    diag1.problemas.some((p) => p.mensaje.includes("RET_IVA_COMPRA:REAL:202610")),
    `Debe detectar desfase de correlativo RET_IVA_COMPRA:REAL:202610 (problemas: ${diag1.problemas.map((p) => p.mensaje).join("; ")})`
  );

  const rep = await repararInquilino(db, { DB: db }, "principal");
  assert.ok(rep.acciones.some((a) => a.includes("RET_IVA_COMPRA:REAL:202610")));

  const diag2 = await diagnosticarInquilino(db, "principal", "Principal");
  assert.equal(diag2.problemas.length, 0, `Tras reparar no debe haber problemas (quedan: ${diag2.problemas.map((p) => p.mensaje).join("; ")})`);
});

test("v5.10 (9): Respaldo R2 pequeño (<= 5 MB) usa bucket.put() con sha256_datos, sha256_gz y firma_hmac completos", async () => {
  const db = crearBaseDatosD1(":memory:");
  await migrar(db);
  await db.prepare(`INSERT OR REPLACE INTO ajustes (clave, valor) VALUES ('nombre', 'Demo R2 Put'), ('rif', 'J-50000001-1')`).run();

  let putCalls = 0;
  let multipartCalls = 0;
  const objetos = new Map<string, { bytes: Uint8Array; customMetadata?: Record<string, string> }>();
  const bucket: AlmacenR2 = {
    async put(key, value, options) {
      putCalls++;
      const bytes = value instanceof Uint8Array ? value : new Uint8Array(value as ArrayBuffer);
      objetos.set(key, { bytes, customMetadata: options?.customMetadata });
      return { key, size: bytes.byteLength, uploaded: new Date(), customMetadata: options?.customMetadata };
    },
    async createMultipartUpload() {
      multipartCalls++;
      throw new Error("No debería abrir multipart para un respaldo pequeño (< 5 MB)");
    },
    async get(key) {
      const it = objetos.get(key);
      if (!it) return null;
      return {
        key,
        size: it.bytes.byteLength,
        uploaded: new Date(),
        customMetadata: it.customMetadata,
        async text() {
          return new TextDecoder().decode(it.bytes);
        },
        async arrayBuffer() {
          return it.bytes.buffer.slice(it.bytes.byteOffset, it.bytes.byteOffset + it.bytes.byteLength);
        },
      };
    },
    async list() {
      return { objects: [], truncated: false };
    },
    async delete() {},
  };

  const res = await ejecutarRespaldoR2(
    db,
    { DB: db, RESPALDOS_R2: bucket, MASTER_KEY: MASTER_KEY_NEW },
    { tipo: "manual", hoyIso: "2026-10-15" }
  );

  assert.equal(res.ok, true);
  assert.equal(putCalls, 1, "Respaldo normal debe usar single PUT");
  assert.equal(multipartCalls, 0, "No debe iniciar multipart por debajo de 5 MB");

  const meta = [...objetos.values()][0]?.customMetadata ?? {};
  assert.match(meta.sha256_datos ?? "", /^[a-f0-9]{64}$/, "Debe incluir sha256_datos real en customMetadata");
  assert.match(meta.sha256_gz ?? "", /^[a-f0-9]{64}$/, "Debe incluir sha256_gz real en customMetadata");
  assert.match(meta.firma_hmac ?? "", /^hmac:v2:/, "Debe incluir firma_hmac v2 real en customMetadata");
});
