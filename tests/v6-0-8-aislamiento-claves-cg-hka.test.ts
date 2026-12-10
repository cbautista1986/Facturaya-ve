import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import app from "../src/index";
import { CLAVES_SECRETAS, recifrarSecretosHeredados } from "../src/recifrado";
import { esCodigoRanuraSecundaria, hidratarBindingsCloudflare } from "../src/inquilinos";
import { CORREOS_DEMO } from "../src/demo";
import { crearBaseDatosD1 } from "./d1";

const CLAVE_SUPER = "SuperClaveUnica2026!";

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
    { ...env }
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

async function prepararPlataforma(conBindings = true) {
  const dbPrin = crearBaseDatosD1(":memory:");
  const db1 = crearBaseDatosD1(":memory:");
  const dbDemo = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: dbPrin,
    ...(conBindings ? { DB_1: db1 } : {}),
    DB_DEMO: dbDemo,
    MASTER_KEY: "llave_maestra_aislamiento_cg_hka_v608_sintetica",
    SUPER_ADMIN_EMAIL: "super-v608@facturayave.invalid",
  };
  const jarSuper: Record<string, string> = {};
  const inst = await reqJson(env, jarSuper, "/api/instalar", "POST", {
    nombre: "EXENET PRINCIPAL V608 C.A.",
    rif: "J-50060800-1",
    direccion: "Av. Principal, Caracas",
    telefono: "0414-0006080",
    email: "super-v608@facturayave.invalid",
    tipo_contribuyente: "ORDINARIO",
    medio_facturacion: "IMPRENTA_DIGITAL",
    clave: CLAVE_SUPER,
  });
  assert.equal(inst.status, 200, `Instalar principal falló: ${JSON.stringify(inst.data)}`);
  await dbPrin
    .prepare(`UPDATE perfil_emisor SET tasa_bcv = '50.00', tasa_bcv_fecha = ? WHERE id = 1`)
    .bind(new Date().toISOString())
    .run();
  return { dbPrin, db1, dbDemo, env, jarSuper };
}

test("v6.0.8 (1): Cada empresa tiene clave y cuenta API CG/HKA únicas (bloquea HTTP 409 duplicados y respeta mayúsculas/minúsculas)", async () => {
  const { env, jarSuper } = await prepararPlataforma(true);

  // 1.1 Configurar CG Producción única en 'principal'
  const cfgPrin = await reqJson(env, jarSuper, "/api/sistema/imprenta", "POST", {
    proveedor_tipo: "CG_IMPRENTA",
    url: "https://produccion.cgimprenta.digital/",
    usuario: "principal_cg@empresa.invalid",
    clave: "ClaveUnica_CG_Principal!",
    ambiente: "PRODUCCION",
    serie: "A",
    password: CLAVE_SUPER,
    confirmo: true,
  });
  assert.equal(cfgPrin.status, 200);

  // 1.2 Intentar crear DB_1 reutilizando EXACTAMENTE la misma clave CG de principal -> 409 Conflict
  const dupClaveAlta = await reqJson(env, jarSuper, "/api/inquilinos", "POST", {
    ranura_db: "DB_1",
    nombre_negocio: "EMPRESA CLON CLAVE C.A.",
    rif: "J-40000111-1",
    direccion: "Valencia, Carabobo",
    nombre_dueno: "Pedro Clave",
    telefono: "0414-1112233",
    email_dueno: "pedro@clon.invalid",
    medio_facturacion: "IMPRENTA_DIGITAL",
    imprenta_proveedor_tipo: "CG_IMPRENTA",
    imprenta_url: "https://produccion.cgimprenta.digital/",
    imprenta_usuario: "otro_usuario_cg@empresa.invalid",
    imprenta_clave: "ClaveUnica_CG_Principal!",
  });
  assert.equal(dupClaveAlta.status, 409);
  assert.match(String(dupClaveAlta.data.error), /clave|asignada exclusivamente/i);

  // 1.3 Intentar crear DB_1 con misma cuenta (proveedor+host+usuario en otra capitalización) aunque cambie la clave -> 409 Conflict
  const dupCuentaAlta = await reqJson(env, jarSuper, "/api/inquilinos", "POST", {
    ranura_db: "DB_1",
    nombre_negocio: "EMPRESA CLON USUARIO C.A.",
    rif: "J-40000111-2",
    direccion: "Valencia, Carabobo",
    nombre_dueno: "Laura Usuario",
    telefono: "0414-1112234",
    email_dueno: "laura@clon.invalid",
    medio_facturacion: "IMPRENTA_DIGITAL",
    imprenta_proveedor_tipo: "CG_IMPRENTA",
    imprenta_url: "https://produccion.cgimprenta.digital/",
    imprenta_usuario: "PRINCIPAL_CG@EMPRESA.INVALID",
    imprenta_clave: "ClaveCompletamenteDistinta_1!",
  });
  assert.equal(dupCuentaAlta.status, 409);
  assert.match(String(dupCuentaAlta.data.error), /cuenta API|asignada exclusivamente/i);

  // 1.4 Clave que difiere SOLO en mayúsculas/minúsculas (case-sensitive) y usuario distinto -> SÍ es única (200)
  const db1Hka = await reqJson(env, jarSuper, "/api/inquilinos", "POST", {
    ranura_db: "DB_1",
    nombre_negocio: "EMPRESA HKA UNO C.A.",
    rif: "J-40000222-3",
    direccion: "Maracaibo, Zulia",
    nombre_dueno: "Marta HKA",
    telefono: "0414-2223344",
    email_dueno: "marta@empresahka.invalid",
    medio_facturacion: "IMPRENTA_DIGITAL",
    imprenta_proveedor_tipo: "THE_FACTORY_HKA",
    imprenta_url: "https://emisionv2.thefactoryhka.com.ve/",
    imprenta_usuario: "tfhka_empresa_db1",
    imprenta_clave: "claveunica_cg_principal!", // misma secuencia en minúsculas que principal, debe distinguirse por case-sensitivity
  });
  assert.equal(db1Hka.status, 200, `DB_1 debió aceptarse: ${JSON.stringify(db1Hka.data)}`);

  // 1.5 Crear DB_2 en modo PREFIJO (sin binding DB_2 en env) con su propia clave CG única
  const db2Cg = await reqJson(env, jarSuper, "/api/inquilinos", "POST", {
    ranura_db: "DB_2",
    nombre_negocio: "EMPRESA CG PREFIJO DOS C.A.",
    rif: "J-40000333-4",
    direccion: "Barquisimeto, Lara",
    nombre_dueno: "José CG",
    telefono: "0414-3334455",
    email_dueno: "jose@empresacg2.invalid",
    medio_facturacion: "IMPRENTA_DIGITAL",
    imprenta_proveedor_tipo: "CG_IMPRENTA",
    imprenta_url: "https://produccion.cgimprenta.digital/",
    imprenta_usuario: "cg_empresa_db2@empresa.invalid",
    imprenta_clave: "ClaveExclusiva_CG_DB2_999",
  });
  assert.equal(db2Cg.status, 200, `DB_2 PREFIJO debió crearse: ${JSON.stringify(db2Cg.data)}`);
  assert.equal(db2Cg.data.tipo_db, "PREFIJO");

  // 1.6 Desde DB_2 PREFIJO (tras habilitar sesión Súper Admin en DB_2) intentar sobrescribir su clave con la clave de DB_1 -> 409
  const entDb2 = await reqJson(env, jarSuper, "/api/inquilinos/cambiar", "POST", { codigo: "DB_2" });
  assert.equal(entDb2.status, 200);
  const dupDesdeSistema = await reqJson(
    env,
    jarSuper,
    "/api/sistema/imprenta",
    "POST",
    {
      proveedor_tipo: "THE_FACTORY_HKA",
      url: "https://emisionv2.thefactoryhka.com.ve/",
      usuario: "otro_tfhka_db2",
      clave: "claveunica_cg_principal!", // usada en DB_1
      ambiente: "PRODUCCION",
      password: CLAVE_SUPER,
      confirmo: true,
    },
    { "X-Inquilino": "DB_2" }
  );
  assert.equal(dupDesdeSistema.status, 409);

  // 1.7 La misma empresa DB_2 sí puede actualizar su propia serie/plan manteniendo su propia clave (200)
  const updMisma = await reqJson(
    env,
    jarSuper,
    "/api/sistema/imprenta",
    "POST",
    {
      proveedor_tipo: "CG_IMPRENTA",
      url: "https://produccion.cgimprenta.digital/",
      usuario: "cg_empresa_db2@empresa.invalid",
      clave: "",
      ambiente: "PRODUCCION",
      serie: "B",
      plan_cupo_total: 1000,
      password: CLAVE_SUPER,
      confirmo: true,
    },
    { "X-Inquilino": "DB_2" }
  );
  assert.equal(updMisma.status, 200);
  assert.equal(updMisma.data.serie, "B");
});

test("v6.0.8 (2): Cambiar de proveedor CG <-> HKA en la misma empresa exige clave nueva y limpia JWT previo", async () => {
  const { dbPrin, env, jarSuper } = await prepararPlataforma(false);

  const cfgCg = await reqJson(env, jarSuper, "/api/sistema/imprenta", "POST", {
    proveedor_tipo: "CG_IMPRENTA",
    url: "https://produccion.cgimprenta.digital/",
    usuario: "cuenta_cg_unic@ejemplo.invalid",
    clave: "ClaveCgOriginal2026!",
    ambiente: "PRODUCCION",
    serie: "A",
    password: CLAVE_SUPER,
    confirmo: true,
  });
  assert.equal(cfgCg.status, 200);

  // Simular JWT cacheado de CG en integraciones
  await dbPrin
    .prepare(`INSERT INTO integraciones (clave, valor, actualizado_en) VALUES ('imprenta_cg_jwt', 'jwt-cg-previo', datetime('now'))`)
    .run();

  // Intentar cambiar a THE_FACTORY_HKA con clave vacía -> DEBE RECHAZAR 400 (nunca hereda la clave de CG)
  const cambioSinClave = await reqJson(env, jarSuper, "/api/sistema/imprenta", "POST", {
    proveedor_tipo: "THE_FACTORY_HKA",
    url: "https://emisionv2.thefactoryhka.com.ve/",
    usuario: "cuenta_hka_nueva",
    clave: "",
    ambiente: "PRODUCCION",
    password: CLAVE_SUPER,
    confirmo: true,
  });
  assert.equal(cambioSinClave.status, 400);
  assert.match(String(cambioSinClave.data.error), /clave|contraseña/i);

  // Intentar probar conexión de THE_FACTORY_HKA sin clave nueva -> DEBE RECHAZAR 400
  const probarOtroSinClave = await reqJson(env, jarSuper, "/api/sistema/imprenta/probar", "POST", {
    proveedor_tipo: "THE_FACTORY_HKA",
    url: "https://emisionv2.thefactoryhka.com.ve/",
    usuario: "cuenta_hka_nueva",
    clave: "",
    ambiente: "PRODUCCION",
  });
  assert.equal(probarOtroSinClave.status, 400);

  // Confirmar que la configuración anterior CG sigue intacta
  const med = await reqJson(env, jarSuper, "/api/sistema/medio");
  assert.equal(med.status, 200);
  assert.equal(med.data.imprenta.proveedor_tipo, "CG_IMPRENTA");
  assert.equal(med.data.imprenta.usuario, "cuenta_cg_unic@ejemplo.invalid");

  // Cambiar a THE_FACTORY_HKA proveyendo clave única nueva -> OK (200) y purga JWT CG
  const cambioConClave = await reqJson(env, jarSuper, "/api/sistema/imprenta", "POST", {
    proveedor_tipo: "THE_FACTORY_HKA",
    url: "https://emisionv2.thefactoryhka.com.ve/",
    usuario: "cuenta_hka_nueva",
    clave: "ClaveTfhkaExclusiva2026!",
    ambiente: "PRODUCCION",
    password: CLAVE_SUPER,
    confirmo: true,
  });
  assert.equal(cambioConClave.status, 200);
  assert.equal(cambioConClave.data.proveedor_tipo, "THE_FACTORY_HKA");

  const jwtCgRestante = await dbPrin.prepare(`SELECT valor FROM integraciones WHERE clave = 'imprenta_cg_jwt'`).first();
  assert.equal(jwtCgRestante, null, "El JWT de CG debe eliminarse al cambiar a TFHKA");
});

test("v6.0.8 (3): Emisión, prueba y respaldo en runtime jamás mezclan claves CG/HKA entre principal, DB_1 (D1), DB_2 (PREFIJO) y DB_DEMO", async () => {
  const { dbPrin, env, jarSuper } = await prepararPlataforma(true);

  // Configurar principal con CG (clave A)
  await reqJson(env, jarSuper, "/api/sistema/imprenta", "POST", {
    proveedor_tipo: "CG_IMPRENTA",
    url: "https://produccion.cgimprenta.digital/",
    usuario: "usr_cg_prin",
    clave: "PASS_CG_PRINCIPAL",
    ambiente: "PRODUCCION",
    serie: "A",
    password: CLAVE_SUPER,
    confirmo: true,
  });

  // Crear DB_1 (binding) con HKA (clave B)
  const rDb1 = await reqJson(env, jarSuper, "/api/inquilinos", "POST", {
    ranura_db: "DB_1",
    nombre_negocio: "EMPRESA DB1 HKA C.A.",
    rif: "J-41111111-1",
    direccion: "Caracas",
    nombre_dueno: "Admin DB1",
    telefono: "0414-4441111",
    email_dueno: "admin@db1.invalid",
    medio_facturacion: "IMPRENTA_DIGITAL",
    imprenta_proveedor_tipo: "THE_FACTORY_HKA",
    imprenta_url: "https://emisionv2.thefactoryhka.com.ve/",
    imprenta_usuario: "usr_hka_db1",
    imprenta_clave: "PASS_HKA_DB1",
  });
  assert.equal(rDb1.status, 200);

  // Crear DB_2 (prefijo) con CG (clave C)
  const rDb2 = await reqJson(env, jarSuper, "/api/inquilinos", "POST", {
    ranura_db: "DB_2",
    nombre_negocio: "EMPRESA DB2 CG C.A.",
    rif: "J-42222222-2",
    direccion: "Valencia",
    nombre_dueno: "Admin DB2",
    telefono: "0414-4442222",
    email_dueno: "admin@db2.invalid",
    medio_facturacion: "IMPRENTA_DIGITAL",
    imprenta_proveedor_tipo: "CG_IMPRENTA",
    imprenta_url: "https://produccion.cgimprenta.digital/",
    imprenta_usuario: "usr_cg_db2",
    imprenta_clave: "PASS_CG_DB2",
  });
  assert.equal(rDb2.status, 200);

  // Habilitar sesión del Súper Admin en DB_1 y DB_2 y volver a principal
  assert.equal((await reqJson(env, jarSuper, "/api/inquilinos/cambiar", "POST", { codigo: "DB_1" })).status, 200);
  assert.equal((await reqJson(env, jarSuper, "/api/inquilinos/cambiar", "POST", { codigo: "DB_2" })).status, 200);
  assert.equal((await reqJson(env, jarSuper, "/api/inquilinos/cambiar", "POST", { codigo: "principal" })).status, 200);

  // Crear cliente + servicio en cada una de las 3 empresas y tasa BCV en DB_1 y DB_2
  const prepararOperativo = async (extraHeaders: Record<string, string>, label: string) => {
    await reqJson(env, jarSuper, "/api/config", "PUT", { tasa_bcv_modo: "MANUAL", tasa_bcv: "50.00" }, extraHeaders).catch(() => {});
    const cRes = await reqJson(env, jarSuper, "/api/clientes", "POST", {
      rif_cedula: "J-30123456-7",
      nombre_apellido: `CLIENTE ${label} C.A.`,
      direccion: "Venezuela",
      email: `cli-${label.toLowerCase()}@ejemplo.invalid`,
    }, extraHeaders);
    assert.equal(cRes.status, 200);
    const pRes = await reqJson(env, jarSuper, "/api/catalogo", "POST", {
      codigo: `SRV-${label}`,
      nombre: `Servicio ${label}`,
      tipo: "SERVICIO",
      precio_usd: "100,00",
      alicuota_iva: 16,
    }, extraHeaders);
    assert.equal(pRes.status, 200);
    return { cliId: cRes.data.id, prodId: pRes.data.id };
  };

  const opPrin = await prepararOperativo({ "X-Inquilino": "principal" }, "PRIN");
  const opDb1 = await prepararOperativo({ "X-Inquilino": "DB_1" }, "DB1");
  const opDb2 = await prepararOperativo({ "X-Inquilino": "DB_2" }, "DB2");

  const authLog: Array<{ url: string; usuario: string; clave: string; token: string }> = [];
  let ctrlSeq = 100;
  const fetchOrig = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const authHeader = init?.headers instanceof Headers
      ? init.headers.get("Authorization")
      : (init?.headers as Record<string, string> | undefined)?.Authorization || (init?.headers as Record<string, string> | undefined)?.authorization;

    if (u.endsWith("/api/Invoice/create_token_authenticator")) {
      const tok = body.userName === "usr_cg_prin" ? "JWT-CG-PRIN" : body.userName === "usr_cg_db2" ? "JWT-CG-DB2" : "JWT-DESCONOCIDO";
      authLog.push({ url: u, usuario: body.userName, clave: body.userPassword, token: tok });
      return new Response(JSON.stringify({ success: true, token: tok }), { status: 200 });
    }
    if (u.endsWith("/api/Invoice/payments_methods")) {
      return new Response(JSON.stringify({ success: true, payment_methods: [{ id: 1 }] }), { status: 200 });
    }
    if (u.endsWith("/api/Invoice/add_list_invoice")) {
      ctrlSeq++;
      authLog.push({ url: u, usuario: String(authHeader || ""), clave: "", token: String(authHeader || "") });
      return new Response(JSON.stringify({ success: true, control_number: `00-00000${ctrlSeq}` }), { status: 200 });
    }
    if (u.endsWith("/api/Autenticacion")) {
      authLog.push({ url: u, usuario: body.usuario, clave: body.clave, token: "JWT-HKA-DB1-2026" });
      return new Response(JSON.stringify({ codigo: 0, token: "JWT-HKA-DB1-2026" }), { status: 200 });
    }
    if (u.endsWith("/api/ConsultaNumeraciones")) {
      return new Response(JSON.stringify({ codigo: "200", numeraciones: [] }), { status: 200 });
    }
    if (u.endsWith("/api/Emision")) {
      ctrlSeq++;
      authLog.push({ url: u, usuario: String(authHeader || ""), clave: "", token: String(authHeader || "") });
      return new Response(JSON.stringify({ codigo: "200", resultado: { numeroControl: `00-00000${ctrlSeq}` } }), { status: 200 });
    }
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;

  try {
    // Alternar peticiones con X-Inquilino y emitidas en vivo en orden intercalado: DB_2 -> DB_1 -> principal
    const emitir = async (extraHeaders: Record<string, string>, op: { cliId: number; prodId: number }) => {
      const b = await reqJson(env, jarSuper, "/api/documentos", "POST", {
        tipo: "FACTURA",
        cliente_id: op.cliId,
        lineas: [{ tipo: "SERVICIO", catalogo_id: op.prodId, descripcion: "Servicio", cantidad: "1", precio_usd: "100,00", alicuota_iva: 16 }],
      }, extraHeaders);
      assert.equal(b.status, 200);
      const e = await reqJson(env, jarSuper, `/api/documentos/${b.data.id}/emitir`, "POST", {}, extraHeaders);
      assert.equal(e.status, 200);
      assert.ok(e.data.control_fiscal, `La emisión en ${extraHeaders["X-Inquilino"]} debió obtener control_fiscal: ${JSON.stringify(e.data)}`);
      return e.data;
    };

    await emitir({ "X-Inquilino": "DB_2" }, opDb2);
    await emitir({ "X-Inquilino": "DB_1" }, opDb1);
    await emitir({ "X-Inquilino": "principal" }, opPrin);

    // Probar botón de prueba de producción con clave guardada en cada empresa sin crear facturas ni mezclar claves
    const pDb1 = await reqJson(env, jarSuper, "/api/sistema/imprenta/probar", "POST", {
      usar_clave_guardada: true,
      ambiente: "PRODUCCION",
    }, { "X-Inquilino": "DB_1" });
    assert.equal(pDb1.status, 200);
    assert.equal(pDb1.data.ok, true);

    const pDb2 = await reqJson(env, jarSuper, "/api/sistema/imprenta/probar", "POST", {
      usar_clave_guardada: true,
      ambiente: "PRODUCCION",
    }, { "X-Inquilino": "DB_2" });
    assert.equal(pDb2.status, 200);
    assert.equal(pDb2.data.ok, true);

    // Verificar exactamente qué credenciales y JWT se enviaron en cada emisión y prueba
    const cgDb2Auth = authLog.find((x) => x.usuario === "usr_cg_db2");
    const cgPrinAuth = authLog.find((x) => x.usuario === "usr_cg_prin");
    const hkaDb1Auth = authLog.find((x) => x.usuario === "usr_hka_db1");
    assert.equal(cgDb2Auth?.clave, "PASS_CG_DB2");
    assert.equal(cgPrinAuth?.clave, "PASS_CG_PRINCIPAL");
    assert.equal(hkaDb1Auth?.clave, "PASS_HKA_DB1");

    const emisionesCg = authLog.filter((x) => x.url.endsWith("/api/Invoice/add_list_invoice"));
    assert.equal(emisionesCg[0].token, "Bearer JWT-CG-DB2");
    assert.equal(emisionesCg[1].token, "Bearer JWT-CG-PRIN");
    const emisionHka = authLog.find((x) => x.url.endsWith("/api/Emision"));
    assert.equal(emisionHka?.token, "Bearer JWT-HKA-DB1-2026");

    // Verificar que el objeto `env` original pasado a app.fetch nunca fue mutado por el middleware
    assert.equal(env.DB, dbPrin);
    assert.equal((env as any).__rawDb, undefined);
    assert.equal((env as any).__inquilinoCodigo, undefined);

    // Respaldo JSON jamás exporta integraciones ni imprenta_envios
    const respDb2 = await reqJson(env, jarSuper, "/api/sistema/respaldo", "GET", undefined, { "X-Inquilino": "DB_2" });
    assert.equal(respDb2.status, 200);
    assert.ok(Array.isArray(respDb2.data.datos?.documentos));
    assert.equal(respDb2.data.datos.integraciones, undefined);
    assert.equal(respDb2.data.datos.imprenta_envios, undefined);
  } finally {
    globalThis.fetch = fetchOrig;
  }

  // Verificar que DB_DEMO sigue bloqueando /api/sistema/imprenta (403) tras iniciar sesión demo real
  const crearDemo = await reqJson(env, jarSuper, "/api/demo/crear", "POST", { regimen: "ORDINARIO", duracion_min: 60 });
  assert.equal(crearDemo.status, 200);
  const jarDemo: Record<string, string> = {};
  const loginDemo = await reqJson(env, jarDemo, "/api/login", "POST", {
    email: CORREOS_DEMO.ADMIN,
    clave: crearDemo.data.credenciales.clave,
  });
  assert.equal(loginDemo.status, 200);
  const dbDemoRes = await reqJson(env, jarDemo, "/api/sistema/imprenta", "POST", {
    proveedor_tipo: "CG_IMPRENTA",
    url: "https://produccion.cgimprenta.digital/",
    usuario: "demo_cg",
    clave: "demo_clave",
    ambiente: "PRODUCCION",
    password: crearDemo.data.credenciales.clave,
    confirmo: true,
  }, { "X-Inquilino": "DB_DEMO" });
  assert.equal(dbDemoRes.status, 403);

  // Descargar respaldo de entrega obligatorio para DB_2 antes de dar de baja
  const entregaDb2 = await reqJson(env, jarSuper, "/api/inquilinos/DB_2/respaldo");
  assert.equal(entregaDb2.status, 200);

  // Verificar liberación al dar de baja DB_2
  const baja = await reqJson(env, jarSuper, "/api/inquilinos/DB_2/eliminar", "POST", {
    clave: CLAVE_SUPER,
    confirmar: "ELIMINAR",
  });
  assert.equal(baja.status, 200, `Baja DB_2 falló: ${JSON.stringify(baja.data)}`);

  // La clave de DB_2 quedó liberada y puede usarse en un nuevo cliente DB_3
  const reutilizada = await reqJson(env, jarSuper, "/api/inquilinos", "POST", {
    ranura_db: "DB_3",
    nombre_negocio: "EMPRESA REEMPLAZO DB3 C.A.",
    rif: "J-43333333-3",
    direccion: "Mérida",
    nombre_dueno: "Ana DB3",
    telefono: "0414-4443333",
    email_dueno: "ana@db3.invalid",
    medio_facturacion: "IMPRENTA_DIGITAL",
    imprenta_proveedor_tipo: "CG_IMPRENTA",
    imprenta_url: "https://produccion.cgimprenta.digital/",
    imprenta_usuario: "usr_cg_db2",
    imprenta_clave: "PASS_CG_DB2",
  });
  assert.equal(reutilizada.status, 200, `La clave liberada al dar de baja DB_2 debe quedar disponible: ${JSON.stringify(reutilizada.data)}`);
  assert.equal(reutilizada.data.codigo, "DB_3");
});

test("v6.0.8 (4): Guardias de recifrado TFHKA JWT, hidratación segura y limpieza en UI/sesión", async () => {
  // 4.1 CLAVES_SECRETAS incluye imprenta_tfhka_jwt
  assert.ok(CLAVES_SECRETAS.includes("imprenta_tfhka_jwt"));
  assert.ok(CLAVES_SECRETAS.includes("imprenta_cg_jwt"));
  assert.ok(CLAVES_SECRETAS.includes("imprenta_clave"));

  // Verificar recifrado real de imprenta_tfhka_jwt en claro -> mk
  const dbTest = crearBaseDatosD1(":memory:");
  await dbTest.prepare(`CREATE TABLE IF NOT EXISTS integraciones (clave TEXT PRIMARY KEY, valor TEXT, actualizado_en TEXT)`).run();
  await dbTest.prepare(`INSERT INTO integraciones (clave, valor, actualizado_en) VALUES ('imprenta_tfhka_jwt', 'jwt-legado-texto', datetime('now'))`).run();
  const rRec = await recifrarSecretosHeredados(dbTest, { MASTER_KEY: "llave_nueva_rotacion_32_caracteres_ok" });
  assert.equal(rRec.cifrados_en_claro, 1);
  const filaJwt = await dbTest.prepare(`SELECT valor FROM integraciones WHERE clave = 'imprenta_tfhka_jwt'`).first<{ valor: string }>();
  assert.ok(String(filaJwt?.valor).startsWith("enc:v2:mk:"));

  // 4.2 esCodigoRanuraSecundaria protege contra códigos peligrosos en hidratarBindingsCloudflare
  assert.equal(esCodigoRanuraSecundaria("DB_1"), true);
  assert.equal(esCodigoRanuraSecundaria("t2"), true);
  assert.equal(esCodigoRanuraSecundaria("principal"), false);
  assert.equal(esCodigoRanuraSecundaria("DB"), false);
  assert.equal(esCodigoRanuraSecundaria("DB_DEMO"), false);
  assert.equal(esCodigoRanuraSecundaria("MASTER_KEY"), false);

  const rawDbHyd = crearBaseDatosD1(":memory:");
  await rawDbHyd.prepare(`CREATE TABLE _mt_inquilinos (codigo TEXT PRIMARY KEY, d1_uuid TEXT, activo INTEGER)`).run();
  await rawDbHyd.prepare(`CREATE TABLE integraciones (clave TEXT PRIMARY KEY, valor TEXT, actualizado_en TEXT)`).run();
  await rawDbHyd.prepare(`INSERT INTO _mt_inquilinos (codigo, d1_uuid, activo) VALUES ('DB', 'uuid-peligroso', 1), ('MASTER_KEY', 'uuid-peligroso', 1), ('DB_7', 'uuid-ok', 1)`).run();
  const envHyd: Record<string, unknown> = { DB: rawDbHyd, MASTER_KEY: "mi-llave", CF_API_TOKEN: "tok", CF_ACCOUNT_ID: "acc" };
  await hidratarBindingsCloudflare(rawDbHyd, envHyd, true);
  assert.equal(envHyd.DB, rawDbHyd);
  assert.equal(envHyd.MASTER_KEY, "mi-llave");

  // 4.3 Contratos UI anti-mezcla
  const medioJs = fs.readFileSync(path.resolve("public/medio.js"), "utf8");
  const inqJs = fs.readFileSync(path.resolve("public/inquilinos.js"), "utf8");
  const comunJs = fs.readFileSync(path.resolve("public/comun.js"), "utf8");
  const appJs = fs.readFileSync(path.resolve("public/app.js"), "utf8");

  assert.match(medioJs, /const provInicial = imprenta\.proveedor_tipo \|\| ""/);
  assert.match(medioJs, /usar_clave_guardada:\s*mismaClaveGuardadaDisponible/);
  assert.match(medioJs, /inpClave\.value = ""/);
  assert.match(inqJs, /if \(cambioTipo\)[\s\S]*?#imprenta_clave/);
  assert.match(comunJs, /ruta === "logout" \|\| \(ruta === "estado"/);
  assert.match(appJs, /#salir"\)\.addEventListener\("click", async \(\) => \{ fijarInquilinoTab\(""\)/);
});
