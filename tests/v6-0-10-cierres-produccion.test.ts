import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import app from "../src/index";
import { cifrarSecreto } from "../src/cifrado";
import {
  ejecutarSwitchPlanCloudflare,
  invalidarCacheInquilinos,
  leerOverridePlanCacheado,
  listarEmpresasImprentaAfectadas,
} from "../src/inquilinos";
import { crearBaseDatosD1 } from "./d1";

const CLAVE_SUPER = "ClaveSuperV610!2026";
const CLAVE_ADMIN = "ClaveAdminV610!2026";

async function reqJson(
  env: Record<string, unknown>,
  jar: Record<string, string>,
  ruta: string,
  method = "GET",
  body?: unknown,
  extraHeaders: Record<string, string> = {}
) {
  const headers: Record<string, string> = { ...extraHeaders };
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
    { ...env } as never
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

async function prepararPlataforma(opts?: { conDb1?: boolean; modoFree?: boolean }) {
  const dbPrin = crearBaseDatosD1(":memory:");
  const db1 = opts?.conDb1 ? crearBaseDatosD1(":memory:") : null;
  const env: Record<string, unknown> = {
    DB: dbPrin,
    ...(db1 ? { DB_1: db1 } : {}),
    MASTER_KEY: "llave_maestra_sintetica_v6010_cierres_produccion",
    SUPER_ADMIN_EMAIL: "super-v610@ejemplo.invalid",
    ...(opts?.modoFree ? { MODO_PLAN_FREE: "1" } : {}),
  };
  const jarSuper: Record<string, string> = {};
  const inst = await reqJson(env, jarSuper, "/api/instalar", "POST", {
    nombre: "CORPORACION PRINCIPAL V610 C.A.",
    rif: "J-50061000-1",
    direccion: "Av. Francisco de Miranda, Caracas",
    telefono: "0414-0006100",
    email: "super-v610@ejemplo.invalid",
    tipo_contribuyente: "ORDINARIO",
    medio_facturacion: "IMPRENTA_DIGITAL",
    clave: CLAVE_SUPER,
  });
  assert.equal(inst.status, 200, `Instalar falló: ${JSON.stringify(inst.data)}`);
  await dbPrin
    .prepare(`UPDATE perfil_emisor SET tasa_bcv = '52.00', tasa_bcv_fecha = ? WHERE id = 1`)
    .bind(new Date().toISOString())
    .run();

  // Crear cliente y producto para pruebas de emisión
  const cli = await reqJson(env, jarSuper, "/api/clientes", "POST", {
    nombre_apellido: "CLIENTE FISCAL PRUEBA S.A.",
    rif_cedula: "J-40012345-6",
    direccion: "Caracas",
    whatsapp: "0412-0001122",
    email: "cliente-v610@ejemplo.invalid",
  });
  assert.equal(cli.status, 200, `Cliente falló: ${JSON.stringify(cli.data)}`);
  const prod = await reqJson(env, jarSuper, "/api/catalogo", "POST", {
    tipo: "SERVICIO",
    nombre: "Consultoría Fiscal Digital",
    precio_usd: 100,
    alicuota_iva: 16,
  });
  assert.equal(prod.status, 200);

  return {
    dbPrin,
    db1,
    env,
    jarSuper,
    clienteId: Number(cli.data.id),
    productoId: Number(prod.data.id),
  };
}

async function crearAdminLocal(db: ReturnType<typeof crearBaseDatosD1>, env: Record<string, unknown>, email: string) {
  const { hashClave } = await import("../src/seguridad");
  const hash = await hashClave(CLAVE_ADMIN, env);
  await db
    .prepare(
      `INSERT INTO usuarios (nombre, email, password_hash, rol, activo, debe_cambiar_clave)
       VALUES ('Administrador Prueba', ?, ?, 'ADMIN', 1, 0)`
    )
    .bind(email.toLowerCase(), hash)
    .run();
  const jar: Record<string, string> = {};
  const log = await reqJson(env, jar, "/api/login", "POST", { email, clave: CLAVE_ADMIN });
  assert.equal(log.status, 200, `Login Admin falló: ${JSON.stringify(log.data)}`);
  return jar;
}

test("v6.0.10 (1): No emitir en REAL con IMPRENTA_DIGITAL sin configurar (409), fallo cerrado (503) y override auditado de Súper Admin", async () => {
  const { dbPrin, env, jarSuper, clienteId, productoId } = await prepararPlataforma();
  const jarAdmin = await crearAdminLocal(dbPrin, env, "admin-local@ejemplo.invalid");

  // Confirmar /api/estado reporta imprenta_configurada=false
  const estAntes = await reqJson(env, jarAdmin, "/api/estado");
  assert.equal(estAntes.status, 200);
  assert.equal(estAntes.data.modo, "REAL");
  assert.equal(estAntes.data.negocio.imprenta_configurada, false);

  // Crear borrador como Admin
  const borr = await reqJson(env, jarAdmin, "/api/documentos", "POST", {
    cliente_id: clienteId,
    tipo: "FACTURA",
    lineas: [{ catalogo_id: productoId, cantidad: 1, precio_usd: 100 }],
  });
  assert.equal(borr.status, 200, JSON.stringify(borr.data));
  const docId = Number(borr.data.id);

  // 1) Sin credenciales -> 409 IMPRENTA_NO_CONFIGURADA sin consumir correlativos
  const emSinCfg = await reqJson(env, jarAdmin, `/api/documentos/${docId}/emitir`, "POST", {});
  assert.equal(emSinCfg.status, 409, JSON.stringify(emSinCfg.data));
  assert.equal(emSinCfg.data.codigo, "IMPRENTA_NO_CONFIGURADA");
  assert.match(String(emSinCfg.data.error), /Configura primero tu imprenta digital en Producción/i);

  const cont = await dbPrin.prepare(`SELECT valor FROM contadores WHERE clave = 'FACTURA:REAL'`).first<{ valor: number }>();
  assert.equal(Number(cont?.valor ?? 0), 0, "No debe consumir correlativo FACTURA:REAL ante bloqueo 409");
  const docSigueBorr = await dbPrin.prepare(`SELECT estado FROM documentos WHERE id = ?`).bind(docId).first<{ estado: string }>();
  assert.equal(docSigueBorr?.estado, "BORRADOR");

  // 2) Fallo cerrado (503 IMPRENTA_CONFIG_ILEGIBLE) si imprenta_clave existe cifrada con otra MASTER_KEY o ilegible
  const claveCifradaOtra = await cifrarSecreto("ClaveProduccionSecreta123", { MASTER_KEY: "otra_llave_distinta_32_bytes_minimo!" });
  await dbPrin
    .prepare(
      `INSERT OR REPLACE INTO integraciones (clave, valor, actualizado_en) VALUES
       ('imprenta_proveedor_tipo', 'THE_FACTORY_HKA', datetime('now')),
       ('imprenta_proveedor', 'The Factory HKA Venezuela', datetime('now')),
       ('imprenta_url', 'https://emisionv2.thefactoryhka.com.ve/', datetime('now')),
       ('imprenta_usuario', 'usr_hka_prod', datetime('now')),
       ('imprenta_ambiente', 'PRODUCCION', datetime('now')),
       ('imprenta_clave', ?, datetime('now'))`
    )
    .bind(claveCifradaOtra)
    .run();

  const emIlegible = await reqJson(env, jarAdmin, `/api/documentos/${docId}/emitir`, "POST", {});
  assert.equal(emIlegible.status, 503, JSON.stringify(emIlegible.data));
  assert.equal(emIlegible.data.codigo, "IMPRENTA_CONFIG_ILEGIBLE");
  const contPost503 = await dbPrin.prepare(`SELECT valor FROM contadores WHERE clave = 'FACTURA:REAL'`).first<{ valor: number }>();
  assert.equal(Number(contPost503?.valor ?? 0), 0);

  // Limpiar integraciones para probar forzado de Súper Admin y luego emisión configurada en Producción
  await dbPrin.prepare(`DELETE FROM integraciones WHERE clave LIKE 'imprenta_%'`).run();

  // Admin común NO puede forzar
  const adminForce = await reqJson(env, jarAdmin, `/api/documentos/${docId}/emitir`, "POST", {
    confirmar_imprenta_sin_configurar: true,
  });
  assert.equal(adminForce.status, 409);
  assert.equal(adminForce.data.codigo, "IMPRENTA_NO_CONFIGURADA");

  // 3) Súper Admin sí puede forzar con confirmar_imprenta_sin_configurar: true y queda auditado
  const superForce = await reqJson(env, jarSuper, `/api/documentos/${docId}/emitir`, "POST", {
    confirmar_imprenta_sin_configurar: true,
  });
  assert.equal(superForce.status, 200, JSON.stringify(superForce.data));
  assert.equal(superForce.data.numero, 1);

  const audForce = await dbPrin
    .prepare(`SELECT accion, detalle FROM auditoria WHERE accion = 'IMPRENTA_SIN_CONFIGURAR_FORZADA' ORDER BY id DESC LIMIT 1`)
    .first<{ accion: string; detalle: string }>();
  assert.ok(audForce, "Debe auditar IMPRENTA_SIN_CONFIGURAR_FORZADA");

  // Nota de Crédito y Nota de Débito sobre el documento sin configurar también bloquean 409 para Admin
  const ncSinCfg = await reqJson(env, jarAdmin, `/api/documentos/${docId}/devolver`, "POST", {
    motivo: "Prueba NC sin configurar",
    lineas: [{ orden: 1, cantidad: 1 }],
  });
  assert.equal(ncSinCfg.status, 409);
  assert.equal(ncSinCfg.data.codigo, "IMPRENTA_NO_CONFIGURADA");

  const ndSinCfg = await reqJson(env, jarAdmin, `/api/documentos/${docId}/nota-debito`, "POST", {
    motivo: "Prueba ND sin configurar",
    lineas: [{ descripcion: "Recargo", cantidad: 1, precio_usd: 10, alicuota_iva: 16 }],
  });
  assert.equal(ndSinCfg.status, 409);
  assert.equal(ndSinCfg.data.codigo, "IMPRENTA_NO_CONFIGURADA");

  // 4) Configurar Producción real y emitir factura #2 (simulando red HKA OK) + verificar /:id/fiscal mantiene reintento
  const cfgProd = await reqJson(env, jarSuper, "/api/sistema/imprenta", "POST", {
    proveedor_tipo: "THE_FACTORY_HKA",
    url: "https://emisionv2.thefactoryhka.com.ve/",
    usuario: "hka_real_v610",
    clave: "HkaClaveProdReal!2026",
    ambiente: "PRODUCCION",
    password: CLAVE_SUPER,
    confirmo: true,
  });
  assert.equal(cfgProd.status, 200);

  const borr2 = await reqJson(env, jarAdmin, "/api/documentos", "POST", {
    cliente_id: clienteId,
    tipo: "FACTURA",
    lineas: [{ catalogo_id: productoId, cantidad: 1, precio_usd: 50 }],
  });
  assert.equal(borr2.status, 200, JSON.stringify(borr2.data));
  const docId2 = Number(borr2.data.id);

  // Mock temporal de TFHKA: primer intento falla por red -> documento queda EMITIDO y reintento /:id/fiscal lo sella
  const fetchOrig = globalThis.fetch;
  let llamadaNum = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = String(input);
    if (u.includes("thefactoryhka.com.ve")) {
      llamadaNum++;
      if (llamadaNum === 1) {
        return new Response("Gateway Timeout", { status: 502 });
      }
      if (u.includes("Autenticacion") || u.includes("token") || u.includes("Login")) {
        return new Response(JSON.stringify({ token: "jwt_hka_ok_token_valido_2026", codigo: 0 }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          codigo: "200",
          resultado: { numeroControl: "00-00000102", fechaAsignacion: "2026-12-12T10:00:00Z", qr: "https://hka.ve/qr/102" },
        }),
        { status: 200 }
      );
    }
    return fetchOrig(input);
  }) as typeof fetch;

  try {
    const emProd = await reqJson(env, jarAdmin, `/api/documentos/${docId2}/emitir`, "POST", {});
    assert.equal(emProd.status, 200, JSON.stringify(emProd.data));
    assert.equal(emProd.data.numero, 2);

    const retryFiscal = await reqJson(env, jarAdmin, `/api/documentos/${docId2}/fiscal`, "POST", {});
    assert.equal(retryFiscal.status, 200, JSON.stringify(retryFiscal.data));
    assert.equal(retryFiscal.data.control_fiscal, "00-00000102");
  } finally {
    globalThis.fetch = fetchOrig;
  }
});

test("v6.0.10 (2): Privacidad de credenciales duplicadas entre empresas (genérico para ADMIN, detalle y auditoría para SUPER_ADMIN)", async () => {
  const { db1, env, jarSuper } = await prepararPlataforma({ conDb1: true });
  assert.ok(db1);

  // Configurar clave exclusiva en 'principal'
  const cfgPrin = await reqJson(env, jarSuper, "/api/sistema/imprenta", "POST", {
    proveedor_tipo: "CG_IMPRENTA",
    url: "https://produccion.cgimprenta.digital/",
    usuario: "cuenta_secreta_principal",
    clave: "ClaveSecretaPrincipal!999",
    ambiente: "PRODUCCION",
    serie: "A",
    password: CLAVE_SUPER,
    confirmo: true,
  });
  assert.equal(cfgPrin.status, 200);

  // Crear empresa DB_1 con su propio Admin
  const altaDb1 = await reqJson(env, jarSuper, "/api/inquilinos", "POST", {
    ranura_db: "DB_1",
    nombre_negocio: "COMERCIAL ANDES DB1 C.A.",
    rif: "J-40099111-1",
    direccion: "Mérida, Venezuela",
    nombre_dueno: "Laura Admin DB1",
    telefono: "0414-7778899",
    email_dueno: "laura-db1@ejemplo.invalid",
    medio_facturacion: "IMPRENTA_DIGITAL",
    imprenta_proveedor_tipo: "THE_FACTORY_HKA",
    imprenta_url: "https://emisionv2.thefactoryhka.com.ve/",
    imprenta_usuario: "usuario_propio_db1",
    imprenta_clave: "ClavePropiaDB1!888",
    imprenta_ambiente: "PRODUCCION",
  });
  assert.equal(altaDb1.status, 200);

  // Loguear al Admin de DB_1 (no es Super Admin)
  const jarAdminDb1: Record<string, string> = {};
  const logDb1 = await reqJson(env, jarAdminDb1, "/api/login", "POST", {
    email: "laura-db1@ejemplo.invalid",
    clave: altaDb1.data.clave_temporal,
  });
  assert.equal(logDb1.status, 200);
  await reqJson(env, jarAdminDb1, "/api/cuenta/clave", "POST", {
    actual: altaDb1.data.clave_temporal,
    nueva: "ClaveLauraDB1!2026",
  });

  // Admin de DB_1 intenta guardar la clave (o cuenta) de 'principal' -> 409 genérico SIN nombre ni código
  const colisionAdmin = await reqJson(env, jarAdminDb1, "/api/sistema/imprenta", "POST", {
    proveedor_tipo: "CG_IMPRENTA",
    url: "https://produccion.cgimprenta.digital/",
    usuario: "cuenta_secreta_principal",
    clave: "ClaveSecretaPrincipal!999",
    ambiente: "PRODUCCION",
    password: "ClaveLauraDB1!2026",
    confirmo: true,
  });
  assert.equal(colisionAdmin.status, 409);
  assert.equal(
    colisionAdmin.data.error,
    "Esa clave o cuenta de API ya está asignada a otra empresa de la plataforma. Usa credenciales propias o contacta a soporte."
  );
  assert.equal(String(colisionAdmin.data.error).includes("CORPORACION PRINCIPAL"), false);
  assert.equal(String(colisionAdmin.data.error).includes("principal"), false);
  assert.equal(String(colisionAdmin.data.error).includes("cuenta_secreta_principal"), false);

  // Súper Admin intentando desde la vista de DB_1 sí ve el detalle y se audita en rawDb
  await reqJson(env, jarSuper, "/api/inquilinos/cambiar", "POST", { codigo: "DB_1" });
  const colisionSuper = await reqJson(
    env,
    jarSuper,
    "/api/sistema/imprenta",
    "POST",
    {
      proveedor_tipo: "CG_IMPRENTA",
      url: "https://produccion.cgimprenta.digital/",
      usuario: "otra_cuenta_cg",
      clave: "ClaveSecretaPrincipal!999",
      ambiente: "PRODUCCION",
      password: CLAVE_SUPER,
      confirmo: true,
    },
    { "X-Inquilino": "DB_1" }
  );
  assert.equal(colisionSuper.status, 409);
  assert.match(String(colisionSuper.data.error), /CORPORACION PRINCIPAL V610 C\.A\./);
  assert.match(String(colisionSuper.data.error), /\(principal\)/);

  const { DB } = { DB: env.DB as ReturnType<typeof crearBaseDatosD1> };
  const aud = await DB
    .prepare(`SELECT COUNT(*) AS n FROM auditoria WHERE accion = 'IMPRENTA_CREDENCIAL_DUPLICADA'`)
    .first<{ n: number }>();
  assert.ok(Number(aud?.n ?? 0) >= 2, "Debe auditar intentos de colisión de credenciales");
});

test("v6.0.10 (3): Switch Paid bloquea 409 FREE_DETECTADO sin guardar cambios y permite PAID_CONFIRMADO / SIN_TOKEN_CF / forzar auditado", async () => {
  const { dbPrin, env, jarSuper } = await prepararPlataforma({ modoFree: true });

  // Sin token CF -> SIN_TOKEN_CF permite PAID con advertencia
  const resSinToken = await ejecutarSwitchPlanCloudflare(dbPrin, env, { destino: "PAID" });
  assert.equal(resSinToken.ok, true);
  if (resSinToken.ok) {
    assert.match(String(resSinToken.advertencia || ""), /Sin API Token de Cloudflare/i);
  }
  // Volver a Free para probar FREE_DETECTADO y PAID_CONFIRMADO con token mockeado
  const backFree = await ejecutarSwitchPlanCloudflare(dbPrin, env, { destino: "FREE" });
  assert.equal(backFree.ok, true);
  await dbPrin.prepare(`DELETE FROM integraciones WHERE clave LIKE 'cf_plan_%'`).run();
  invalidarCacheInquilinos(dbPrin);

  await dbPrin
    .prepare(
      `INSERT OR REPLACE INTO integraciones (clave, valor, actualizado_en)
       VALUES ('cf_account_id', 'acc_v610', datetime('now')),
              ('cf_api_token', 'tok_v610', datetime('now')),
              ('cf_worker_name', 'facturaya', datetime('now'))`
    )
    .run();
  invalidarCacheInquilinos(dbPrin);

  const mockFreeFetch: typeof fetch = async (input) => {
    const u = String(input);
    if (u.includes("/d1/database")) {
      return new Response(JSON.stringify({ success: true, result: [{ uuid: "u1" }] }), { status: 200 });
    }
    if (u.includes("/settings")) {
      return new Response(JSON.stringify({ success: true, result: { bindings: [{ name: "DB", type: "d1" }] } }), { status: 200 });
    }
    if (u.includes("/subscriptions")) {
      return new Response(
        JSON.stringify({ success: true, result: [{ rate_plan: { id: "workers_free", public_name: "Workers Free" }, state: "Active" }] }),
        { status: 200 }
      );
    }
    return new Response("Not found", { status: 404 });
  };

  // 1) FREE_DETECTADO sin forzar -> 409 y NO guarda cf_plan_override
  const bloqFree = await ejecutarSwitchPlanCloudflare(dbPrin, env, {
    destino: "PAID",
    fetchFn: mockFreeFetch,
  });
  assert.equal(bloqFree.ok, false);
  if (!bloqFree.ok) {
    assert.equal(bloqFree.status, 409);
    assert.equal(bloqFree.codigo, "FREE_DETECTADO");
    assert.equal(bloqFree.puede_forzar, true);
    assert.match(bloqFree.error, /Cloudflare todavía muestra Workers Free/i);
  }
  assert.equal(await leerOverridePlanCacheado(dbPrin, { forzar: true }), null);

  // 2) PAID_CONFIRMADO -> 200 ok sin advertencia de bloqueo
  const mockPaidFetch: typeof fetch = async (input) => {
    const u = String(input);
    if (u.includes("/subscriptions")) {
      return new Response(
        JSON.stringify({ success: true, result: [{ rate_plan: { id: "workers_paid", public_name: "Workers Paid" }, state: "Paid" }] }),
        { status: 200 }
      );
    }
    return mockFreeFetch(input);
  };
  const okPaid = await ejecutarSwitchPlanCloudflare(dbPrin, env, {
    destino: "PAID",
    fetchFn: mockPaidFetch,
  });
  assert.equal(okPaid.ok, true);
  assert.equal(await leerOverridePlanCacheado(dbPrin, { forzar: true }), "PAID");

  // Volver a Free y probar endpoint HTTP con globalThis.fetch devolviendo FREE_DETECTADO -> 409, luego forzar: true -> 200 auditado
  await ejecutarSwitchPlanCloudflare(dbPrin, env, { destino: "FREE", fetchFn: mockFreeFetch });

  const fetchOrig = globalThis.fetch;
  globalThis.fetch = mockFreeFetch;
  try {
    const http409 = await reqJson(env, jarSuper, "/api/inquilinos/plan-cloudflare/switch", "POST", {
      destino: "PAID",
      confirmo: true,
      clave: CLAVE_SUPER,
    });
    assert.equal(http409.status, 409);
    assert.equal(http409.data.codigo, "FREE_DETECTADO");
    assert.equal(http409.data.puede_forzar, true);

    const httpForzado = await reqJson(env, jarSuper, "/api/inquilinos/plan-cloudflare/switch", "POST", {
      destino: "PAID",
      confirmo: true,
      forzar: true,
      clave: CLAVE_SUPER,
    });
    assert.equal(httpForzado.status, 200, JSON.stringify(httpForzado.data));
    assert.equal(httpForzado.data.forzado, true);

    const audForz = await dbPrin
      .prepare(`SELECT accion, detalle FROM auditoria WHERE accion = 'PLATAFORMA_PLAN_SWITCH_FORZADO' ORDER BY id DESC LIMIT 1`)
      .first<{ accion: string; detalle: string }>();
    assert.ok(audForz, "Debe auditar PLATAFORMA_PLAN_SWITCH_FORZADO");
    assert.match(audForz.detalle, /FORZADO_FREE_DETECTADO/);
  } finally {
    globalThis.fetch = fetchOrig;
  }
});

test("v6.0.10 (4 & 5): Informe 'Empresas afectadas', banners Admin, .dev.vars en README y consistencia v6.0.10", async () => {
  const dbPrin = crearBaseDatosD1(":memory:");
  const db1 = crearBaseDatosD1(":memory:");
  const db2 = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: dbPrin,
    DB_1: db1,
    DB_2: db2,
    MASTER_KEY: "llave_maestra_sintetica_v6010_afectadas",
    SUPER_ADMIN_EMAIL: "super-afec@ejemplo.invalid",
  };
  const jarSuper: Record<string, string> = {};
  await reqJson(env, jarSuper, "/api/instalar", "POST", {
    nombre: "PRINCIPAL AFECTADA PRUEBAS C.A.",
    rif: "J-50061011-1",
    direccion: "Caracas",
    telefono: "0414-0001111",
    email: "super-afec@ejemplo.invalid",
    tipo_contribuyente: "ORDINARIO",
    medio_facturacion: "IMPRENTA_DIGITAL",
    clave: CLAVE_SUPER,
  });
  await dbPrin
    .prepare(`UPDATE perfil_emisor SET tasa_bcv = '52.00', tasa_bcv_fecha = ? WHERE id = 1`)
    .bind(new Date().toISOString())
    .run();

  // Poner principal en PRUEBAS con una factura emitida forzada
  await reqJson(env, jarSuper, "/api/sistema/imprenta", "POST", {
    proveedor_tipo: "CG_IMPRENTA",
    url: "https://calidad.cgimprenta.digital/",
    usuario: "principal_calidad",
    clave: "ClaveCalidadPrincipal!1",
    ambiente: "PRUEBAS",
    password: CLAVE_SUPER,
    confirmo: true,
  });
  const cli = await reqJson(env, jarSuper, "/api/clientes", "POST", {
    nombre_apellido: "Cliente Afec",
    rif_cedula: "J-40000123-1",
    direccion: "Caracas",
  });
  assert.equal(cli.status, 200, JSON.stringify(cli.data));
  const borr = await reqJson(env, jarSuper, "/api/documentos", "POST", {
    cliente_id: cli.data.id,
    tipo: "FACTURA",
    lineas: [{ descripcion: "Servicio", cantidad: 1, precio_usd: 20, alicuota_iva: 16 }],
  });
  assert.equal(borr.status, 200, JSON.stringify(borr.data));
  const emForz = await reqJson(env, jarSuper, `/api/documentos/${borr.data.id}/emitir`, "POST", {
    confirmar_imprenta_pruebas: true,
  });
  assert.equal(emForz.status, 200, JSON.stringify(emForz.data));

  // DB_1 en PRODUCCION (NO afectada)
  await reqJson(env, jarSuper, "/api/inquilinos", "POST", {
    ranura_db: "DB_1",
    nombre_negocio: "EMPRESA EN PRODUCCION OK C.A.",
    rif: "J-40000222-2",
    direccion: "Valencia",
    nombre_dueno: "Ana Ok",
    telefono: "0414-2222222",
    email_dueno: "ana-ok@ejemplo.invalid",
    medio_facturacion: "IMPRENTA_DIGITAL",
    imprenta_proveedor_tipo: "THE_FACTORY_HKA",
    imprenta_url: "https://emisionv2.thefactoryhka.com.ve/",
    imprenta_usuario: "ana_hka_prod",
    imprenta_clave: "ClaveAnaProd!1",
    imprenta_ambiente: "PRODUCCION",
  });

  // DB_2 sin configurar credenciales en REAL + IMPRENTA_DIGITAL (SÍ afectada como SIN_CONFIGURAR)
  await reqJson(env, jarSuper, "/api/inquilinos", "POST", {
    ranura_db: "DB_2",
    nombre_negocio: "EMPRESA SIN CREDENCIALES C.A.",
    rif: "J-40000333-3",
    direccion: "Maracay",
    nombre_dueno: "Luis Pendiente",
    telefono: "0414-3333333",
    email_dueno: "luis-pend@ejemplo.invalid",
    medio_facturacion: "IMPRENTA_DIGITAL",
    imprenta_proveedor_tipo: "CG_IMPRENTA",
    imprenta_url: "",
    imprenta_usuario: "",
    imprenta_clave: "",
  });

  const listaAfec = await listarEmpresasImprentaAfectadas(dbPrin, env);
  const cods = listaAfec.map((e) => e.codigo);
  assert.ok(cods.includes("principal"), "principal en PRUEBAS debe figurar");
  assert.ok(cods.includes("DB_2"), "DB_2 sin configurar debe figurar");
  assert.equal(cods.includes("DB_1"), false, "DB_1 en PRODUCCION no debe figurar");

  const filaPrin = listaAfec.find((e) => e.codigo === "principal")!;
  assert.equal(filaPrin.ambiente, "PRUEBAS");
  assert.equal(filaPrin.ultima_factura_numero, 1);

  const respEndpoint = await reqJson(env, jarSuper, "/api/inquilinos/empresas-afectadas");
  assert.equal(respEndpoint.status, 200);
  assert.equal(respEndpoint.data.empresas_afectadas.length, 2);

  const respDashboard = await reqJson(env, jarSuper, "/api/inquilinos");
  assert.equal(respDashboard.status, 200);
  assert.equal(respDashboard.data.empresas_afectadas.length, 2);

  // Verificación estática de UI, README y versiones v6.0.10
  const inqJs = fs.readFileSync(path.resolve("public/inquilinos.js"), "utf8");
  const appJs = fs.readFileSync(path.resolve("public/app.js"), "utf8");
  const facJs = fs.readFileSync(path.resolve("public/factura.js"), "utf8");
  const readme = fs.readFileSync(path.resolve("README.md"), "utf8");
  const pkg = JSON.parse(fs.readFileSync(path.resolve("package.json"), "utf8"));
  const lock = JSON.parse(fs.readFileSync(path.resolve("package-lock.json"), "utf8"));

  assert.match(inqJs, /card-empresas-afectadas/);
  assert.match(inqJs, /sw_plan_forzar_texto/);
  assert.match(inqJs, /FORZAR-PAID/);
  assert.match(inqJs, /aviso-cf-billing-manual/);
  assert.match(appJs, /inicio-aviso-imprenta-sin-config/);
  assert.match(appJs, /inicio-aviso-imprenta-pruebas/);
  assert.match(facJs, /IMPRENTA_NO_CONFIGURADA/);
  assert.match(facJs, /aviso-imprenta-sin-config/);

  assert.match(readme, /\.dev\.vars/);
  assert.match(readme, /TURNSTILE_SITE_KEY=""/);
  assert.match(readme, /npx wrangler dev --local --port 8787/);
  assert.match(readme, /Empresas afectadas/i);
  assert.match(readme, /CHANGELOG\.md/);
  const changelog = fs.readFileSync(path.resolve("CHANGELOG.md"), "utf8");
  assert.match(changelog, /v6\.0\.10/);

  assert.equal(pkg.version, "7.1.1");
  assert.equal(lock.version, "7.1.1");
  assert.equal(pkg.dependencies.react, undefined);
  assert.equal(pkg.devDependencies.vite, undefined);
  assert.ok(lock.packages?.["node_modules/@esbuild/win32-x64"], "package-lock debe incluir @esbuild/win32-x64 para npm ci multiplataforma");
});
