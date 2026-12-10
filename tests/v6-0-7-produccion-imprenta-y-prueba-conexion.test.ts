import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import app from "../src/index";
import { crearBaseDatosD1 } from "./d1";

const CLAVE_TEST = "ClaveProdTest2026!";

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
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

async function prepararInquilinoReal(opts: {
  superAdminEmail?: string;
  adminEmail?: string;
  medio?: "IMPRENTA_DIGITAL" | "APP_SENIAT";
} = {}) {
  const db = crearBaseDatosD1(":memory:");
  const emailAdmin = opts.adminEmail || "admin-v607@ejemplo.invalid";
  const env: Record<string, unknown> = {
    DB: db,
    MASTER_KEY: "llave_maestra_sintetica_v607_produccion_imprenta",
    SUPER_ADMIN_EMAIL: opts.superAdminEmail || emailAdmin,
  };
  const jar: Record<string, string> = {};
  const inst = await reqJson(env, jar, "/api/instalar", "POST", {
    nombre: "EXENET COMERCIAL V607 C.A.",
    rif: "J-50060700-1",
    direccion: "Av. Francisco de Miranda, Caracas",
    telefono: "0414-5550607",
    email: emailAdmin,
    tipo_contribuyente: "ORDINARIO",
    medio_facturacion: opts.medio || "IMPRENTA_DIGITAL",
    clave: CLAVE_TEST,
  });
  assert.equal(inst.status, 200, `Instalar falló: ${JSON.stringify(inst.data)}`);
  await db
    .prepare(`UPDATE perfil_emisor SET tasa_bcv = '50.00', tasa_bcv_fecha = ? WHERE id = 1`)
    .bind(new Date().toISOString())
    .run();
  return { db, env, jar };
}

test("v6.0.7 (1): Empresa nueva inicia siempre en REAL y medio/alta de Imprenta Digital arrancan en PRODUCCION por defecto", async () => {
  const { env, jar } = await prepararInquilinoReal();

  // 1.1 Verificar estado inicial en REAL y medio sin configurar aún (imprenta_en_pruebas = false)
  const est = await reqJson(env, jar, "/api/estado");
  assert.equal(est.status, 200);
  assert.equal(est.data.modo, "REAL");
  assert.equal(est.data.negocio.imprenta_configurada, false);
  assert.equal(est.data.negocio.imprenta_en_pruebas, false);

  // 1.2 GET /api/sistema/medio sin credenciales previas debe ofrecer ambiente PRODUCCION por defecto tanto en imprenta como en imprenta_estado
  const medio = await reqJson(env, jar, "/api/sistema/medio");
  assert.equal(medio.status, 200);
  assert.equal(medio.data.imprenta.ambiente, "PRODUCCION");
  assert.equal(medio.data.imprenta_estado.ambiente, "PRODUCCION");

  // 1.3 Dar de alta cliente vía POST /api/inquilinos omitiendo modo_inicial e imprenta_ambiente -> REAL + PRODUCCION
  // Si trae URL de Calidad bajo PRODUCCION por defecto -> debe rechazar con HTTP 400
  const altaUrlCalidad = await reqJson(env, jar, "/api/inquilinos", "POST", {
    ranura_db: "DB_1",
    nombre_negocio: "CLINICA PRUEBA V607 C.A.",
    rif: "J-40998801-2",
    direccion: "Valencia, Carabobo",
    nombre_dueno: "Ana Gómez",
    telefono: "0414-2223344",
    email_dueno: "ana@clinica-v607.invalid",
    medio_facturacion: "IMPRENTA_DIGITAL",
    imprenta_proveedor: "CG La Imprenta Digital",
    imprenta_url: "https://calidad.cgimprenta.digital/",
    imprenta_usuario: "usuario_clinica",
    imprenta_clave: "clave_clinica_sintetica",
  });
  assert.equal(altaUrlCalidad.status, 400, "Debe rechazar URL de Calidad si imprenta_ambiente por defecto es PRODUCCION");

  // Con URL de Producción y sin pasar modo_inicial ni imprenta_ambiente -> guarda REAL y PRODUCCION
  const altaProd = await reqJson(env, jar, "/api/inquilinos", "POST", {
    ranura_db: "DB_1",
    nombre_negocio: "CLINICA PRODUCCION V607 C.A.",
    rif: "J-40998802-0",
    direccion: "Valencia, Carabobo",
    nombre_dueno: "Carlos Ruiz",
    telefono: "0414-2223345",
    email_dueno: "carlos@clinica-prod.invalid",
    medio_facturacion: "IMPRENTA_DIGITAL",
    imprenta_proveedor: "CG La Imprenta Digital",
    imprenta_url: "https://produccion.cgimprenta.digital/",
    imprenta_usuario: "usuario_prod_cg",
    imprenta_clave: "clave_prod_cg_sintetica",
  });
  assert.equal(altaProd.status, 200, `Alta producción falló: ${JSON.stringify(altaProd.data)}`);

  // Iniciar sesión como dueño del cliente DB_1 y verificar que arrancó en REAL + PRODUCCION
  const jarCliente: Record<string, string> = {};
  const loginCli = await reqJson(env, jarCliente, "/api/login", "POST", {
    email: "carlos@clinica-prod.invalid",
    clave: altaProd.data.clave_temporal,
  });
  assert.equal(loginCli.status, 200);
  await reqJson(env, jarCliente, "/api/cuenta/clave", "POST", {
    actual: altaProd.data.clave_temporal,
    nueva: "ClaveNuevaCliente2026!",
  });

  const estCli = await reqJson(env, jarCliente, "/api/estado");
  assert.equal(estCli.status, 200);
  assert.equal(estCli.data.modo, "REAL");
  assert.equal(estCli.data.negocio.imprenta_configurada, true);
  assert.equal(estCli.data.negocio.imprenta_ambiente, "PRODUCCION");
  assert.equal(estCli.data.negocio.imprenta_en_pruebas, false);
});

test("v6.0.7 (2): Botón Probar API de Producción valida CG y TFHKA sin crear facturas ni consumir correlativos (formulario sin guardar y guardado)", async () => {
  const { db, env, jar } = await prepararInquilinoReal();
  await db
    .prepare(
      `INSERT INTO integraciones (clave, valor, actualizado_en) VALUES ('imprenta_cg_jwt', 'jwt-previo-cifrado', ?)`
    )
    .bind(new Date().toISOString())
    .run();

  const llamadas: string[] = [];
  const fetchOrig = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    llamadas.push(`${init?.method || "GET"} ${url}`);

    if (url === "https://produccion.cgimprenta.digital/api/Invoice/create_token_authenticator") {
      assert.equal(body.userName, "prod_cg_sin_guardar");
      assert.equal(body.userPassword, "secreto-cg-prod-test");
      return new Response(JSON.stringify({ success: true, token: "tok-cg-prod-lectura" }), { status: 200 });
    }
    if (url === "https://produccion.cgimprenta.digital/api/Invoice/payments_methods") {
      return new Response(JSON.stringify({ success: true, payment_methods: [{ id: 1 }, { id: 2 }, { id: 3 }] }), { status: 200 });
    }
    if (url === "https://emisionv2.thefactoryhka.com.ve/api/Autenticacion") {
      assert.equal(body.usuario, "prod_tfhka_sin_guardar");
      assert.equal(body.clave, "secreto-tfhka-prod-test");
      return new Response(
        JSON.stringify({ codigo: 0, mensaje: "OK", token: "tok-tfhka-prod-lectura", expiracion: new Date(Date.now() + 3600_000).toISOString() }),
        { status: 200 }
      );
    }
    if (url === "https://emisionv2.thefactoryhka.com.ve/api/ConsultaNumeraciones") {
      return new Response(
        JSON.stringify({
          codigo: "200",
          mensaje: "OK",
          numeraciones: [{ titulo: "Producción Principal", serie: "", tipoDocumento: "01", prefijo: "00", desde: 1, hasta: 1000, correlativo: 25, estado: true }],
        }),
        { status: 200 }
      );
    }
    throw new Error(`Endpoint inesperado o mutador durante prueba read-only: ${init?.method || "GET"} ${url}`);
  }) as typeof fetch;

  try {
    // 2.1 Rechazo 400 si intentan probar URL Calidad/Demo marcada como PRODUCCION
    const cruceProd = await reqJson(env, jar, "/api/sistema/imprenta/probar", "POST", {
      proveedor_tipo: "CG_IMPRENTA",
      url: "https://calidad.cgimprenta.digital/",
      usuario: "prod_cg_sin_guardar",
      clave: "secreto-cg-prod-test",
      ambiente: "PRODUCCION",
    });
    assert.equal(cruceProd.status, 400);

    // 2.2 Prueba con formulario SIN guardar para CG Producción -> 1 solo login JWT + 1 GET payments_methods
    const llamadasInicioCg = llamadas.length;
    const probarCgForm = await reqJson(env, jar, "/api/sistema/imprenta/probar", "POST", {
      proveedor_tipo: "CG_IMPRENTA",
      url: "https://produccion.cgimprenta.digital/",
      usuario: "prod_cg_sin_guardar",
      clave: "secreto-cg-prod-test",
      ambiente: "PRODUCCION",
      serie: "A",
    });
    assert.equal(probarCgForm.status, 200, `Prueba CG form falló: ${JSON.stringify(probarCgForm.data)}`);
    assert.equal(probarCgForm.data.ok, true);
    assert.equal(probarCgForm.data.verificacion_en_vivo, true);
    assert.equal(probarCgForm.data.sin_facturas_emitidas, true);
    assert.equal(probarCgForm.data.solo_lectura, true);
    assert.equal(probarCgForm.data.correlativos_consumidos, 0);
    assert.equal(probarCgForm.data.metodos_pago, 3);
    assert.equal(probarCgForm.data.ambiente, "PRODUCCION");
    const callsCg = llamadas.slice(llamadasInicioCg);
    assert.equal(callsCg.filter((u) => u.includes("create_token_authenticator")).length, 1, "Debe autenticar solo 1 vez gracias a caché RAM");

    // Verificar que crearDbSoloLecturaImprenta NO modificó imprenta_cg_jwt ni imprenta_proveedor_tipo
    const jwtAntes = await db.prepare(`SELECT valor FROM integraciones WHERE clave = 'imprenta_cg_jwt'`).first<{ valor: string }>();
    assert.equal(jwtAntes?.valor, "jwt-previo-cifrado", "La prueba con datos sin guardar no debe sobrescribir la BD real");

    // 2.3 Prueba con formulario SIN guardar para The Factory HKA Producción -> 1 solo Autenticacion + 1 ConsultaNumeraciones
    const llamadasInicioTfhka = llamadas.length;
    const probarTfhkaForm = await reqJson(env, jar, "/api/sistema/imprenta/probar", "POST", {
      proveedor_tipo: "THE_FACTORY_HKA",
      url: "https://emisionv2.thefactoryhka.com.ve/",
      usuario: "prod_tfhka_sin_guardar",
      clave: "secreto-tfhka-prod-test",
      ambiente: "PRODUCCION",
    });
    assert.equal(probarTfhkaForm.status, 200, `Prueba TFHKA form falló: ${JSON.stringify(probarTfhkaForm.data)}`);
    assert.equal(probarTfhkaForm.data.ok, true);
    assert.equal(probarTfhkaForm.data.verificacion_en_vivo, true);
    assert.equal(probarTfhkaForm.data.sin_facturas_emitidas, true);
    assert.equal(probarTfhkaForm.data.solo_lectura, true);
    assert.equal(probarTfhkaForm.data.correlativos_consumidos, 0);
    assert.equal(probarTfhkaForm.data.numeraciones?.disponibles, 975);
    assert.equal(probarTfhkaForm.data.ambiente, "PRODUCCION");
    const callsTfhka = llamadas.slice(llamadasInicioTfhka);
    assert.equal(callsTfhka.filter((u) => u.includes("Autenticacion")).length, 1, "Debe autenticar solo 1 vez en TFHKA gracias a caché RAM");

    // Verificar que ningún endpoint de emisión ni creación de documentos fue tocado
    assert.equal(llamadas.some((l) => /\/(add_list_invoice|Emision|AsignarNumeraciones)\b/i.test(l)), false);
    const docsTotal = await db.prepare(`SELECT COUNT(*) AS n FROM documentos`).first<{ n: number }>();
    assert.equal(docsTotal?.n, 0, "Jamás debe crear facturas locales en la prueba de conexión");

    // 2.4 Guardar TFHKA Producción, verificar prueba guardada `{}` y guardia anti-exfiltración / aislamiento entre inquilinos
    const saveProd = await reqJson(env, jar, "/api/sistema/imprenta", "POST", {
      proveedor_tipo: "THE_FACTORY_HKA",
      url: "https://emisionv2.thefactoryhka.com.ve/",
      usuario: "prod_tfhka_sin_guardar",
      clave: "secreto-tfhka-prod-test",
      ambiente: "PRODUCCION",
      password: CLAVE_TEST,
      confirmo: true,
    });
    assert.equal(saveProd.status, 200);

    const probarGuardada = await reqJson(env, jar, "/api/sistema/imprenta/probar", "POST", {});
    assert.equal(probarGuardada.status, 200);
    assert.equal(probarGuardada.data.verificacion_en_vivo, true);
    assert.equal(probarGuardada.data.sin_facturas_emitidas, true);
    assert.equal(probarGuardada.data.correlativos_consumidos, 0);

    // Si cambian la URL o usuario en el form sin escribir clave nueva -> NO debe reenviar clave guardada a otro destino (400)
    const antiExfil = await reqJson(env, jar, "/api/sistema/imprenta/probar", "POST", {
      proveedor_tipo: "THE_FACTORY_HKA",
      url: "https://otro-servidor.ejemplo.invalid/",
      usuario: "prod_tfhka_sin_guardar",
      clave: "",
      ambiente: "PRODUCCION",
    });
    assert.equal(antiExfil.status, 400);

    // Si viene desde formulario de Alta de nuevo cliente (`usar_clave_guardada: false`), jamás debe usar la clave guardada del inquilino activo (400)
    const bloqCrossTenant = await reqJson(env, jar, "/api/sistema/imprenta/probar", "POST", {
      proveedor_tipo: "THE_FACTORY_HKA",
      url: "https://emisionv2.thefactoryhka.com.ve/",
      usuario: "prod_tfhka_sin_guardar",
      clave: "",
      usar_clave_guardada: false,
      ambiente: "PRODUCCION",
    });
    assert.equal(bloqCrossTenant.status, 400);

    // Proveedor GENERICO marca verificacion_en_vivo: false sin afirmar prueba HTTP remota
    const probeGenerico = await reqJson(env, jar, "/api/sistema/imprenta/probar", "POST", {
      proveedor_tipo: "GENERICO",
      proveedor: "Otra Imprenta C.A.",
      url: "https://api.otraimprenta.invalid/facturar",
      usuario: "gen_user",
      clave: "gen_secret_key",
      usar_clave_guardada: false,
      ambiente: "PRODUCCION",
    });
    assert.equal(probeGenerico.status, 200);
    assert.equal(probeGenerico.data.verificacion_en_vivo, false);
    assert.equal(probeGenerico.data.correlativos_consumidos, 0);
  } finally {
    globalThis.fetch = fetchOrig;
  }
});

test("v6.0.7 (3): Bloqueo HTTP 409 IMPRENTA_EN_PRUEBAS en REAL protege emitir/devolver/nota-debito/reintentar sin consumir correlativos ni stock", async () => {
  // Instalar con SUPER_ADMIN y luego crear un usuario ADMIN común (no Súper Admin)
  const { db, env, jar: jarSuper } = await prepararInquilinoReal({
    superAdminEmail: "super@plataforma.invalid",
    adminEmail: "super@plataforma.invalid",
  });

  // Crear usuario ADMIN común dentro del inquilino
  const uAdmin = await reqJson(env, jarSuper, "/api/usuarios", "POST", {
    nombre: "Dueño Negocio",
    email: "dueno@empresa.invalid",
    rol: "ADMIN",
  });
  assert.equal(uAdmin.status, 200);
  await reqJson(env, jarSuper, `/api/usuarios/${uAdmin.data.id}/reset-clave`, "POST", {
    clave_nueva: CLAVE_TEST,
    forzar_cambio: false,
  });
  const jarAdmin: Record<string, string> = {};
  const loginAdmin = await reqJson(env, jarAdmin, "/api/login", "POST", {
    email: "dueno@empresa.invalid",
    clave: CLAVE_TEST,
  });
  assert.equal(loginAdmin.status, 200);

  // Configurar CG Calidad (PRUEBAS) en empresa REAL
  const cfgPruebas = await reqJson(env, jarAdmin, "/api/sistema/imprenta", "POST", {
    proveedor_tipo: "CG_IMPRENTA",
    url: "https://calidad.cgimprenta.digital/",
    usuario: "calidad_user@cg.invalid",
    clave: "clave-calidad-sintetica",
    ambiente: "PRUEBAS",
    serie: "A",
    password: CLAVE_TEST,
    confirmo: true,
  });
  assert.equal(cfgPruebas.status, 200);

  // /api/estado expone imprenta_en_pruebas = true
  const est = await reqJson(env, jarAdmin, "/api/estado");
  assert.equal(est.status, 200);
  assert.equal(est.data.negocio.imprenta_en_pruebas, true);
  assert.equal(est.data.negocio.imprenta_ambiente, "PRUEBAS");

  // Crear cliente y producto con stock 10
  const cli = await reqJson(env, jarAdmin, "/api/clientes", "POST", {
    rif_cedula: "J-30123456-7",
    nombre_apellido: "CLIENTE PRUEBAS BLOQ C.A.",
    direccion: "Caracas",
    email: "cli@bloq.invalid",
  });
  assert.equal(cli.status, 200);
  const prod = await reqJson(env, jarAdmin, "/api/catalogo", "POST", {
    codigo: "SKU-BLQ-1",
    nombre: "Producto Inventario",
    tipo: "PRODUCTO",
    precio_usd: "20,00",
    alicuota_iva: 16,
  });
  assert.equal(prod.status, 200);
  await db
    .prepare(
      `INSERT INTO movimientos_stock (producto_id, modo, tipo, cantidad_milli, valor_usd, fecha, creado_en, creado_por)
       VALUES (?, 'REAL', 'AJUSTE', 10000, 10000, '2026-12-09', ?, 1)`
    )
    .bind(prod.data.id, new Date().toISOString())
    .run();

  const bor = await reqJson(env, jarAdmin, "/api/documentos", "POST", {
    tipo: "FACTURA",
    cliente_id: cli.data.id,
    lineas: [{ tipo: "PRODUCTO", catalogo_id: prod.data.id, descripcion: "Producto Inventario", cantidad: "2", precio_usd: "20,00", alicuota_iva: 16 }],
  });
  assert.equal(bor.status, 200);

  let llamadasFetch = 0;
  let seqCtrl = 100;
  const fetchOrig = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    llamadasFetch++;
    const u = String(input);
    if (u.endsWith("/api/Invoice/create_token_authenticator")) {
      return new Response(JSON.stringify({ success: true, token: "jwt-bloq" }), { status: 200 });
    }
    if (u.endsWith("/api/Invoice/add_list_invoice") || u.endsWith("/api/Invoice/add_credit_note_with_products") || u.endsWith("/api/Invoice/add_debit_note")) {
      seqCtrl++;
      return new Response(
        JSON.stringify({
          success: true,
          control_number: `00-00000${seqCtrl}`,
          invoice_pdf: `https://calidad.cgimprenta.digital/pdf/${seqCtrl}`,
        }),
        { status: 200 }
      );
    }
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;

  try {
    // 3.1 ADMIN normal intenta emitir en REAL con imprenta PRUEBAS -> 409 IMPRENTA_EN_PRUEBAS (puede_forzar: false)
    const bloqAdmin = await reqJson(env, jarAdmin, `/api/documentos/${bor.data.id}/emitir`, "POST", {});
    assert.equal(bloqAdmin.status, 409);
    assert.equal(bloqAdmin.data.codigo, "IMPRENTA_EN_PRUEBAS");
    assert.equal(bloqAdmin.data.puede_forzar, false);

    // Aun enviando confirmar_imprenta_pruebas: true, un ADMIN normal NO puede forzarla
    const bloqAdminForce = await reqJson(env, jarAdmin, `/api/documentos/${bor.data.id}/emitir`, "POST", { confirmar_imprenta_pruebas: true });
    assert.equal(bloqAdminForce.status, 409);
    assert.equal(bloqAdminForce.data.puede_forzar, false);

    // 3.2 SUPER_ADMIN sin confirmar -> 409 IMPRENTA_EN_PRUEBAS (puede_forzar: true)
    const bloqSuper = await reqJson(env, jarSuper, `/api/documentos/${bor.data.id}/emitir`, "POST", {});
    assert.equal(bloqSuper.status, 409);
    assert.equal(bloqSuper.data.codigo, "IMPRENTA_EN_PRUEBAS");
    assert.equal(bloqSuper.data.puede_forzar, true);

    // Verificar que NINGÚN correlativo, stock ni llamado a imprenta ocurrió durante los rechazos 409
    assert.equal(llamadasFetch, 0);
    const cntFac = await db.prepare(`SELECT valor FROM contadores WHERE clave = 'FACTURA:REAL'`).first<{ valor: number }>();
    assert.equal(cntFac?.valor ?? 0, 0, "El bloqueo 409 no debe consumir correlativo FACTURA:REAL");
    const stockRow = await db
      .prepare(`SELECT COALESCE(SUM(cantidad_milli), 0) AS stock FROM movimientos_stock WHERE producto_id = ?`)
      .bind(prod.data.id)
      .first<{ stock: number }>();
    assert.equal(stockRow?.stock, 10000, "El bloqueo 409 no debe descontar inventario");

    // 3.3 SUPER_ADMIN confirma emisión de prueba -> procede, audita IMPRENTA_PRUEBAS_FORZADA y marca imprenta_en_pruebas
    const emOk = await reqJson(env, jarSuper, `/api/documentos/${bor.data.id}/emitir`, "POST", { confirmar_imprenta_pruebas: true });
    assert.equal(emOk.status, 200);
    assert.equal(emOk.data.control_fiscal, "00-00000101");

    const rowDoc = await db.prepare(`SELECT parametros_json, fiscal_serial FROM documentos WHERE id = ?`).bind(bor.data.id).first<{ parametros_json: string; fiscal_serial: string }>();
    assert.equal(JSON.parse(rowDoc?.parametros_json || "{}").imprenta_en_pruebas, true);
    assert.ok(String(rowDoc?.fiscal_serial || "").includes(":PRUEBAS"));

    // GET /api/documentos/:id también debe exponer fiscal_serial al frontend/PDF
    const getDoc = await reqJson(env, jarAdmin, `/api/documentos/${bor.data.id}`);
    assert.equal(getDoc.status, 200);
    assert.ok(String(getDoc.data.documento?.fiscal_serial || "").includes(":PRUEBAS"));

    const auditRow = await db.prepare(`SELECT accion FROM auditoria WHERE accion = 'IMPRENTA_PRUEBAS_FORZADA' ORDER BY id DESC LIMIT 1`).first<{ accion: string }>();
    assert.equal(auditRow?.accion, "IMPRENTA_PRUEBAS_FORZADA");

    // 3.4 Verificar también bloqueo 409 en devolver (NC), nota-debito (ND) y /fiscal reintentar_imprenta
    const ncBloq = await reqJson(env, jarAdmin, `/api/documentos/${bor.data.id}/devolver`, "POST", {
      motivo: "Prueba NC bloqueada",
      lineas: [{ orden: 1, cantidad: "1" }],
    });
    assert.equal(ncBloq.status, 409);
    assert.equal(ncBloq.data.codigo, "IMPRENTA_EN_PRUEBAS");

    const ndBloq = await reqJson(env, jarAdmin, `/api/documentos/${bor.data.id}/nota-debito`, "POST", {
      motivo: "Prueba ND bloqueada",
      lineas: [{ descripcion: "Extra", cantidad: "1", precio_usd: "5,00", alicuota_iva: 16 }],
    });
    assert.equal(ndBloq.status, 409);
    assert.equal(ndBloq.data.codigo, "IMPRENTA_EN_PRUEBAS");

    // Documento pendiente de control fiscal bloquea /fiscal reintentar_imprenta para ADMIN sin confirmación
    const borPend = await reqJson(env, jarSuper, "/api/documentos", "POST", {
      tipo: "FACTURA",
      cliente_id: cli.data.id,
      lineas: [{ tipo: "SERVICIO", descripcion: "Pendiente", cantidad: "1", precio_usd: "10,00", alicuota_iva: 0 }],
    });
    assert.equal(borPend.status, 200);
    // Simular fallo 503 al timbrar para dejarlo pendiente de reintento
    const fetchAct = globalThis.fetch;
    globalThis.fetch = (async () => new Response("Service Unavailable", { status: 503 })) as typeof fetch;
    const emPend = await reqJson(env, jarSuper, `/api/documentos/${borPend.data.id}/emitir`, "POST", { confirmar_imprenta_pruebas: true });
    assert.equal(emPend.status, 200);
    assert.equal(emPend.data.control_fiscal, undefined);
    globalThis.fetch = fetchAct;

    const retryBloq = await reqJson(env, jarAdmin, `/api/documentos/${borPend.data.id}/fiscal`, "POST", { reintentar_imprenta: true });
    assert.equal(retryBloq.status, 409);
    assert.equal(retryBloq.data.codigo, "IMPRENTA_EN_PRUEBAS");

    const retryOk = await reqJson(env, jarSuper, `/api/documentos/${borPend.data.id}/fiscal`, "POST", { reintentar_imprenta: true, confirmar_imprenta_pruebas: true });
    assert.equal(retryOk.status, 200);

    // 3.5 Cambiar a PRACTICA permite emitir sin tocar imprenta
    await db.prepare(`UPDATE ajustes SET valor = 'PRACTICA' WHERE clave = 'modo'`).run();
    const borPrac = await reqJson(env, jarAdmin, "/api/documentos", "POST", {
      tipo: "FACTURA",
      cliente_id: cli.data.id,
      lineas: [{ tipo: "SERVICIO", descripcion: "Práctica", cantidad: "1", precio_usd: "10,00", alicuota_iva: 0 }],
    });
    const fetchAntesPrac = llamadasFetch;
    const emPrac = await reqJson(env, jarAdmin, `/api/documentos/${borPrac.data.id}/emitir`, "POST", {});
    assert.equal(emPrac.status, 200);
    assert.equal(llamadasFetch, fetchAntesPrac, "En modo PRACTICA no se debe invocar la imprenta");
  } finally {
    globalThis.fetch = fetchOrig;
  }
});

test("v6.0.7 (4): UI medio.js, inquilinos.js, factura.js, pdf.js, app.js y cache bust v6.0.7 consistentes", () => {
  const medioSrc = fs.readFileSync(path.resolve("public/medio.js"), "utf8");
  const inqSrc = fs.readFileSync(path.resolve("public/inquilinos.js"), "utf8");
  const facSrc = fs.readFileSync(path.resolve("public/factura.js"), "utf8");
  const pdfSrc = fs.readFileSync(path.resolve("public/pdf.js"), "utf8");
  const appSrc = fs.readFileSync(path.resolve("public/app.js"), "utf8");
  const swSrc = fs.readFileSync(path.resolve("public/sw.js"), "utf8");
  const indexSrc = fs.readFileSync(path.resolve("public/index.html"), "utf8");

  assert.match(medioSrc, /Probar API de Producción \(sin crear factura\)/);
  assert.match(medioSrc, /imp-probar-prod-btn/);
  assert.match(medioSrc, /imp-aviso-pruebas/);
  assert.match(medioSrc, /produccion\.cgimprenta\.digital/);
  assert.match(medioSrc, /emisionv2\.thefactoryhka\.com\.ve/);

  assert.match(inqSrc, /alta-imprenta-probar-btn/);
  assert.match(inqSrc, /Probar API de Producción \(sin crear factura\)/);
  assert.match(inqSrc, /option value="PRODUCCION" selected/);

  assert.match(facSrc, /IMPRENTA_EN_PRUEBAS/);
  assert.match(facSrc, /confirmar_imprenta_pruebas/);

  assert.match(pdfSrc, /DOCUMENTO DE PRUEBA SIN VALIDEZ FISCAL/);
  assert.match(pdfSrc, /imprenta_en_pruebas/);

  assert.match(appSrc, /inicio-aviso-imprenta-pruebas/);
  assert.match(swSrc, /facturaya-shell-v607/);
  assert.match(indexSrc, /v=20261209v607/);
});

test("v6.0.7 (5): Alta sin clave preserva proveedor/PRODUCCION y emisión completa CG + TFHKA en PRODUCCION funciona sin regresiones", async () => {
  const { env, jar } = await prepararInquilinoReal();

  // 5.1 Alta con IMPRENTA_DIGITAL (The Factory HKA) SIN imprenta_clave -> conserva proveedor, PRODUCCION y URL
  const altaSinClave = await reqJson(env, jar, "/api/inquilinos", "POST", {
    ranura_db: "DB_2",
    nombre_negocio: "COMERCIAL HKA PENDIENTE C.A.",
    rif: "J-50112233-4",
    direccion: "Maracaibo, Zulia",
    nombre_dueno: "Luis Pérez",
    telefono: "0414-3334455",
    email_dueno: "luis@hkapendiente.invalid",
    medio_facturacion: "IMPRENTA_DIGITAL",
    imprenta_proveedor_tipo: "THE_FACTORY_HKA",
    imprenta_proveedor: "The Factory HKA Venezuela, C.A.",
    imprenta_url: "https://emisionv2.thefactoryhka.com.ve/",
    imprenta_usuario: "luis_tfhka",
    imprenta_clave: "",
    imprenta_plan_cupo_total: "500",
    imprenta_plan_nombre: "Emprende II (500 números)",
  });
  assert.equal(altaSinClave.status, 200, `Alta sin clave falló: ${JSON.stringify(altaSinClave.data)}`);

  const jarCli: Record<string, string> = {};
  await reqJson(env, jarCli, "/api/login", "POST", {
    email: "luis@hkapendiente.invalid",
    clave: altaSinClave.data.clave_temporal,
  });
  await reqJson(env, jarCli, "/api/cuenta/clave", "POST", {
    actual: altaSinClave.data.clave_temporal,
    nueva: "ClaveNuevaHka2026!",
  });

  const estCli = await reqJson(env, jarCli, "/api/estado");
  assert.equal(estCli.status, 200);
  assert.equal(estCli.data.modo, "REAL");
  assert.equal(estCli.data.negocio.imprenta_configurada, false);
  assert.equal(estCli.data.negocio.imprenta_en_pruebas, false);
  assert.equal(estCli.data.negocio.imprenta_ambiente, "PRODUCCION");

  const medioCli = await reqJson(env, jarCli, "/api/sistema/medio");
  assert.equal(medioCli.status, 200);
  assert.equal(medioCli.data.imprenta.proveedor_tipo, "THE_FACTORY_HKA");
  assert.equal(medioCli.data.imprenta.ambiente, "PRODUCCION");
  assert.equal(medioCli.data.imprenta.usuario, "luis_tfhka");
  assert.equal(medioCli.data.imprenta_estado.ambiente, "PRODUCCION");

  // 5.2 Regresión cero: emisión de Factura, NC, ND y Anulación en PRODUCCION (CG y TFHKA) por ADMIN normal (sin confirmar_imprenta_pruebas)
  const { env: envProd, jar: jarAdmin } = await prepararInquilinoReal();
  const cli = await reqJson(envProd, jarAdmin, "/api/clientes", "POST", {
    rif_cedula: "J-30888999-0",
    nombre_apellido: "COMPRADOR PRODUCCION C.A.",
    direccion: "Caracas",
    email: "comp@prod.invalid",
  });
  const srv = await reqJson(envProd, jarAdmin, "/api/catalogo", "POST", {
    codigo: "SRV-1",
    nombre: "Honorarios Profesionales",
    tipo: "SERVICIO",
    precio_usd: "100,00",
    alicuota_iva: 16,
  });

  const cfgTfhkaProd = await reqJson(envProd, jarAdmin, "/api/sistema/imprenta", "POST", {
    proveedor_tipo: "THE_FACTORY_HKA",
    url: "https://emisionv2.thefactoryhka.com.ve/",
    usuario: "prod_tfhka_ok",
    clave: "clave_tfhka_ok",
    ambiente: "PRODUCCION",
    password: CLAVE_TEST,
    confirmo: true,
  });
  assert.equal(cfgTfhkaProd.status, 200);

  let seq = 500;
  const fetchOrig = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = String(input);
    if (u.endsWith("/api/Autenticacion")) {
      return new Response(JSON.stringify({ codigo: 0, token: "jwt-tfhka-produccion-2026" }), { status: 200 });
    }
    if (u.endsWith("/api/Emision")) {
      seq++;
      return new Response(JSON.stringify({ codigo: "200", resultado: { numeroControl: `00-00000${seq}`, imprenta: "THE FACTORY HKA" } }), { status: 200 });
    }
    if (u.endsWith("/api/Anular")) {
      return new Response(JSON.stringify({ codigo: "200", mensaje: "Anulado" }), { status: 200 });
    }
    if (u.endsWith("/api/Invoice/create_token_authenticator")) {
      return new Response(JSON.stringify({ success: true, token: "jwt-cg-produccion-2026" }), { status: 200 });
    }
    if (u.endsWith("/api/Invoice/add_list_invoice") || u.endsWith("/api/Invoice/add_credit_note_with_products") || u.endsWith("/api/Invoice/add_debit_note")) {
      seq++;
      return new Response(JSON.stringify({ success: true, control_number: `00-00000${seq}`, invoice_pdf: `https://produccion.cgimprenta.digital/pdf/${seq}` }), { status: 200 });
    }
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;

  try {
    // Emitir factura TFHKA PRODUCCION -> OK sin bloqueos
    const b1 = await reqJson(envProd, jarAdmin, "/api/documentos", "POST", {
      tipo: "FACTURA",
      cliente_id: cli.data.id,
      lineas: [{ tipo: "SERVICIO", catalogo_id: srv.data.id, descripcion: "Honorarios Profesionales", cantidad: "1", precio_usd: "100,00", alicuota_iva: 16 }],
    });
    const em1 = await reqJson(envProd, jarAdmin, `/api/documentos/${b1.data.id}/emitir`, "POST", {});
    assert.equal(em1.status, 200);
    assert.ok(String(em1.data.control_fiscal || "").startsWith("00-00000"));

    // Nota de Crédito + Nota de Débito sobre Factura TFHKA PRODUCCION
    const nc1 = await reqJson(envProd, jarAdmin, `/api/documentos/${b1.data.id}/devolver`, "POST", {
      motivo: "Descuento comercial",
      lineas: [{ orden: 1, cantidad: "0.5" }],
    });
    assert.equal(nc1.status, 200);
    assert.ok(String(nc1.data.control_fiscal || "").startsWith("00-00000"));

    const nd1 = await reqJson(envProd, jarAdmin, `/api/documentos/${b1.data.id}/nota-debito`, "POST", {
      motivo: "Recargo ajuste tarifa",
      lineas: [{ descripcion: "Recargo", cantidad: "1", precio_usd: "10,00", alicuota_iva: 16 }],
    });
    assert.equal(nd1.status, 200);
    assert.ok(String(nd1.data.control_fiscal || "").startsWith("00-00000"));

    // Cambiar a CG La Imprenta Digital PRODUCCION y emitir Factura
    const cfgCgProd = await reqJson(envProd, jarAdmin, "/api/sistema/imprenta", "POST", {
      proveedor_tipo: "CG_IMPRENTA",
      url: "https://produccion.cgimprenta.digital/",
      usuario: "prod_cg_ok",
      clave: "clave_cg_ok",
      ambiente: "PRODUCCION",
      serie: "A",
      password: CLAVE_TEST,
      confirmo: true,
    });
    assert.equal(cfgCgProd.status, 200);

    const b2 = await reqJson(envProd, jarAdmin, "/api/documentos", "POST", {
      tipo: "FACTURA",
      cliente_id: cli.data.id,
      lineas: [{ tipo: "SERVICIO", catalogo_id: srv.data.id, descripcion: "Honorarios CG", cantidad: "1", precio_usd: "50,00", alicuota_iva: 16 }],
    });
    const em2 = await reqJson(envProd, jarAdmin, `/api/documentos/${b2.data.id}/emitir`, "POST", {});
    assert.equal(em2.status, 200);
    assert.ok(String(em2.data.control_fiscal || "").startsWith("00-00000"));
  } finally {
    globalThis.fetch = fetchOrig;
  }
});
