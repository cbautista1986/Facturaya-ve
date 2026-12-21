// Pruebas de endurecimiento aplicadas tras auditoría de código (sin tocar imprentas digitales ni pdf.js):
// 1) leerBytesLimitados: tope estricto en streaming incluso sin cabecera Content-Length
// 2) Webhook público de correos: HTTP 413 si supera 512 KB en streaming
// 3) validarAceptacionTerminos: rechazo estricto de valores inválidos y auditoría TERMINOS_ACEPTADOS exacta en instalar/usuarios/inquilinos
// 4) Descarga de PDF oficial: conserva límite de 8 MB y redirect manual con lectura en streaming
// 5) /api/recuperar-correo: respuestas unificadas (sin filtrar estado Demo/suspendido/fallo envío) y enfriamiento por correo entre IPs
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import app from "../src/index";
import { leerBytesLimitados, validarAceptacionTerminos } from "../src/comun";
import { crearBaseDatosD1 } from "./d1";

const MASTER_KEY = "clave-maestra-test-hardening-auditoria-2026-abcdef";
const SUPER_EMAIL = "super@test.invalid";

function crearEnv(db = crearBaseDatosD1(":memory:")) {
  return {
    DB: db,
    MASTER_KEY,
    SUPER_ADMIN_EMAIL: SUPER_EMAIL,
    PBKDF2_ITERACIONES: "30000",
    ASSETS: { fetch: async () => new Response("Not Found", { status: 404 }) },
  } as any;
}

function cookieDe(res: Response): string {
  const sc = res.headers.get("set-cookie") || "";
  return sc.split(";")[0] || "";
}

test("leerBytesLimitados rechaza por Content-Length, corta streams sin cabecera y acepta datos exactos", async () => {
  // 1) Content-Length excedido se rechaza sin consumir el stream
  let leido = false;
  const streamNoLeido = new ReadableStream<Uint8Array>({
    pull(controller) {
      leido = true;
      controller.enqueue(new Uint8Array([1, 2, 3]));
      controller.close();
    },
  });
  const rHeader = await leerBytesLimitados(
    new Response(streamNoLeido, { headers: { "Content-Length": "100" } }),
    10
  );
  assert.deepEqual(rHeader, { ok: false, motivo: "TAMANO" });
  assert.equal(leido, false);

  // 2) Stream chunked SIN Content-Length se cancela apenas supera maxBytes
  let cancelado = false;
  let chunksEnviados = 0;
  const streamGrande = new ReadableStream<Uint8Array>({
    pull(controller) {
      chunksEnviados++;
      if (chunksEnviados <= 20) {
        controller.enqueue(new Uint8Array(6)); // 6 bytes por chunk; supera 10 al 2do chunk
      } else {
        controller.close();
      }
    },
    cancel() {
      cancelado = true;
    },
  });
  const rStream = await leerBytesLimitados(new Response(streamGrande), 10);
  assert.deepEqual(rStream, { ok: false, motivo: "TAMANO" });
  assert.equal(cancelado, true);
  assert.ok(chunksEnviados <= 3, `Debe cortar temprano (envió ${chunksEnviados} chunks)`);

  // 3) Stream válido en múltiples chunks hasta el tope exacto
  const partes = [new TextEncoder().encode("hola "), new TextEncoder().encode("mundo")];
  const streamOk = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const p of partes) controller.enqueue(p);
      controller.close();
    },
  });
  const rOk = await leerBytesLimitados(new Response(streamOk), 10);
  assert.equal(rOk.ok, true);
  if (rOk.ok) {
    assert.equal(new TextDecoder().decode(rOk.bytes), "hola mundo");
  }
});

test("validarAceptacionTerminos solo acepta true o undefined y rechaza cualquier otro valor", () => {
  assert.deepEqual(validarAceptacionTerminos(true), { ok: true, aceptado: true });
  assert.deepEqual(validarAceptacionTerminos(undefined), { ok: true, aceptado: false });
  for (const invalido of [false, null, 0, 1, "false", "true", "", {}]) {
    assert.deepEqual(validarAceptacionTerminos(invalido), { ok: false });
  }
});

test("Webhook de correos rechaza cuerpos chunked > 512 KB con HTTP 413 incluso sin Content-Length", async () => {
  const env = crearEnv();
  const tamanoExcesivo = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(513 * 1024).fill(97));
      controller.close();
    },
  });
  const req = new Request("http://localhost/api/correo/eventos/brevo", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: tamanoExcesivo,
    // @ts-expect-error duplex requerido por Node fetch al pasar ReadableStream
    duplex: "half",
  });
  const res = await app.fetch(req, env);
  assert.equal(res.status, 413);
});

test("Aceptación de términos: rechaza null/0/'false', omite auditoría si undefined y registra en instalar/usuarios/inquilinos solo si true", async () => {
  // 1) /api/instalar con valores inválidos
  const env = crearEnv();
  for (const val of [false, null, 0, "false"]) {
    const r = await app.fetch(
      new Request("http://localhost/api/instalar", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://localhost" },
        body: JSON.stringify({
          nombre: "Super",
          email: SUPER_EMAIL,
          clave: "ClaveSegura#2026",
          rif: "J-12345678-9",
          direccion: "Caracas, Venezuela",
          acepto_terminos: val,
        }),
      }),
      env
    );
    assert.equal(r.status, 400, `Debe rechazar acepto_terminos=${JSON.stringify(val)}`);
  }

  // 2) /api/instalar omitido (undefined) permite compatibilidad pero NO graba TERMINOS_ACEPTADOS
  const rOmitido = await app.fetch(
    new Request("http://localhost/api/instalar", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost" },
      body: JSON.stringify({
        nombre: "Super",
        email: SUPER_EMAIL,
        clave: "ClaveSegura#2026",
        rif: "J-12345678-9",
        direccion: "Caracas, Venezuela",
      }),
    }),
    env
  );
  assert.equal(rOmitido.status, 200);
  const cookie = cookieDe(rOmitido);
  const audInst = await env.DB
    .prepare(`SELECT COUNT(*) AS n FROM auditoria WHERE accion = 'TERMINOS_ACEPTADOS'`)
    .first<{ n: number }>();
  assert.equal(audInst?.n, 0, "No debe grabar TERMINOS_ACEPTADOS cuando acepto_terminos fue omitido");

  // 3) /api/usuarios rechaza null/'false' y solo graba TERMINOS_ACEPTADOS con true
  const rUsuBad = await app.fetch(
    new Request("http://localhost/api/usuarios", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost", Cookie: cookie },
      body: JSON.stringify({ nombre: "Cajero Mal", email: "cajero1@test.invalid", rol: "CAJERO", acepto_terminos: "false" }),
    }),
    env
  );
  assert.equal(rUsuBad.status, 400);

  const rUsuOmit = await app.fetch(
    new Request("http://localhost/api/usuarios", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost", Cookie: cookie },
      body: JSON.stringify({ nombre: "Cajero Sin Check", email: "cajero2@test.invalid", rol: "CAJERO" }),
    }),
    env
  );
  assert.equal(rUsuOmit.status, 200);
  assert.equal(
    (await env.DB.prepare(`SELECT COUNT(*) AS n FROM auditoria WHERE accion = 'TERMINOS_ACEPTADOS'`).first<{ n: number }>())?.n,
    0
  );

  const rUsuTrue = await app.fetch(
    new Request("http://localhost/api/usuarios", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost", Cookie: cookie },
      body: JSON.stringify({ nombre: "Cajero Ok", email: "cajero3@test.invalid", rol: "CAJERO", acepto_terminos: true }),
    }),
    env
  );
  assert.equal(rUsuTrue.status, 200);
  assert.equal(
    (await env.DB.prepare(`SELECT COUNT(*) AS n FROM auditoria WHERE accion = 'TERMINOS_ACEPTADOS'`).first<{ n: number }>())?.n,
    1
  );

  // 4) /api/inquilinos rechaza null y graba TERMINOS_ACEPTADOS cuando acepto_terminos === true
  const rInqNull = await app.fetch(
    new Request("http://localhost/api/inquilinos", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost", Cookie: cookie },
      body: JSON.stringify({
        nombre_negocio: "Comercial Prueba C.A.",
        rif: "J-23456789-0",
        direccion: "Valencia, Carabobo",
        nombre_dueno: "Maria Perez",
        email_dueno: "dueno@comercial.invalid",
        modo_bd: "PREFIJO",
        primer_factura: 1,
        primer_control: 1,
        primer_nota_credito: 1,
        primer_nota_debito: 1,
        primer_presupuesto: 1,
        primer_recibo: 1,
        acepto_terminos: null,
      }),
    }),
    env
  );
  assert.equal(rInqNull.status, 400);

  const rInqOk = await app.fetch(
    new Request("http://localhost/api/inquilinos", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost", Cookie: cookie },
      body: JSON.stringify({
        nombre_negocio: "Comercial Prueba C.A.",
        rif: "J-23456789-0",
        direccion: "Valencia, Carabobo",
        nombre_dueno: "Maria Perez",
        email_dueno: "dueno@comercial.invalid",
        modo_bd: "PREFIJO",
        primer_factura: 1,
        primer_control: 1,
        primer_nota_credito: 1,
        primer_nota_debito: 1,
        primer_presupuesto: 1,
        primer_recibo: 1,
        acepto_terminos: true,
      }),
    }),
    env
  );
  assert.equal(rInqOk.status, 200);
  const audInq = await env.DB
    .prepare(`SELECT COUNT(*) AS n FROM auditoria WHERE accion = 'TERMINOS_ACEPTADOS' AND detalle LIKE '%dueno@comercial.invalid%'`)
    .first<{ n: number }>();
  assert.equal(audInq?.n, 1);
});

test("/api/recuperar-correo unifica respuestas (no filtra suspendido/demo/fallo) y enfría por correo entre distintas IPs", async () => {
  const env = crearEnv();
  const rInst = await app.fetch(
    new Request("http://localhost/api/instalar", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost" },
      body: JSON.stringify({
        nombre: "Super",
        email: SUPER_EMAIL,
        clave: "ClaveSegura#2026",
        rif: "J-12345678-9",
        direccion: "Caracas, Venezuela",
        acepto_terminos: true,
      }),
    }),
    env
  );
  assert.equal(rInst.status, 200);
  const cookie = cookieDe(rInst);

  // Configurar correo de plataforma (Brevo simulado) por el endpoint oficial
  const rMailCfg = await app.fetch(
    new Request("http://localhost/api/sistema/correo", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost", Cookie: cookie },
      body: JSON.stringify({
        proveedor: "BREVO",
        remitente: "no-reply@test.invalid",
        nombre_remitente: "FacturaYa Test",
        clave: "xkeysib-test-hardening",
        password: "ClaveSegura#2026",
        confirmo: true,
      }),
    }),
    env
  );
  assert.equal(rMailCfg.status, 200);

  // Inquilino suspendido
  await env.DB.prepare(
    `INSERT INTO _mt_inquilinos (codigo, tipo_db, nombre_negocio, rif, direccion, telefono, nombre_dueno, email_dueno, plan_usd, activo, motivo_suspension)
     VALUES ('DB_99', 'PREFIJO', 'Suspendido CA', 'J-33333333-3', 'Caracas', '', 'Ana', 'suspendido@test.invalid', 10, 0, 'MORA')`
  ).run();
  await env.DB.prepare(
    `INSERT OR REPLACE INTO _mt_directorio (email, inquilino_codigo, rol) VALUES ('suspendido@test.invalid', 'DB_99', 'ADMIN')`
  ).run();

  const pedir = (email: string, ipHdr: string) =>
    app.fetch(
      new Request("http://localhost/api/recuperar-correo", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://localhost", "CF-Connecting-IP": ipHdr },
        body: JSON.stringify({ email }),
      }),
      env
    );

  // 1) Inexistente, suspendido y fallo de envío devuelven exactamente el mismo 200 genérico
  const rNoExiste = await pedir("noexiste@test.invalid", "198.51.100.1");
  const dNoExiste = (await rNoExiste.json()) as { ok: boolean; mensaje: string };
  assert.equal(rNoExiste.status, 200);

  const rSusp = await pedir("suspendido@test.invalid", "198.51.100.2");
  const dSusp = (await rSusp.json()) as { ok: boolean; mensaje: string };
  assert.equal(rSusp.status, 200);
  assert.equal(dSusp.mensaje, dNoExiste.mensaje);

  const fetchOrig = globalThis.fetch;
  try {
    globalThis.fetch = (async () => new Response("error proveedor", { status: 500 })) as typeof fetch;
    const rFalloEnvio = await pedir(SUPER_EMAIL, "198.51.100.3");
    const dFalloEnvio = (await rFalloEnvio.json()) as { ok: boolean; mensaje: string };
    assert.equal(rFalloEnvio.status, 200);
    assert.equal(dFalloEnvio.mensaje, dNoExiste.mensaje);

    // 2) Envío exitoso desde IP A -> bloquea reintento inmediato del MISMO correo desde IP B con "5 minutos"
    globalThis.fetch = (async () => new Response(JSON.stringify({ messageId: "ok-hard" }), { status: 201 })) as typeof fetch;
    const rOk = await pedir(SUPER_EMAIL, "198.51.100.4");
    assert.equal(rOk.status, 200);

    const rDesdeOtraIp = await pedir(SUPER_EMAIL, "203.0.113.77");
    const dOtraIp = (await rDesdeOtraIp.json()) as { ok: boolean; error: string };
    assert.equal(rDesdeOtraIp.status, 429);
    assert.match(dOtraIp.error, /5 minutos/);
  } finally {
    globalThis.fetch = fetchOrig;
  }
});

test("Descarga PDF oficial conserva tope de 8 MB en streaming y redirect manual sin tocar conectores de imprenta", () => {
  const docsSrc = fs.readFileSync("src/rutas/documentos.ts", "utf8");
  assert.match(docsSrc, /redirect:\s*"manual"/);
  assert.match(docsSrc, /MAX_PDF_OFICIAL_BYTES\s*=\s*8_000_000/);
  assert.match(docsSrc, /leerBytesLimitados\(res,\s*MAX_PDF_OFICIAL_BYTES\)/);
});
