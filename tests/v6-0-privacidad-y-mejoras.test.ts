import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import app from "../src/index";
import { crearBaseDatosD1 } from "./d1";

const crearD1Memoria = () => crearBaseDatosD1(":memory:");

async function reqApi(
  env: Record<string, unknown>,
  ruta: string,
  opc?: { method?: string; cookie?: string; body?: unknown; headers?: Record<string, string> }
) {
  const headers: Record<string, string> = { ...(opc?.headers || {}) };
  if (opc?.cookie) headers.Cookie = opc.cookie;
  if (opc?.body !== undefined) headers["Content-Type"] = "application/json";
  const res = await app.fetch(
    new Request(`http://127.0.0.1${ruta}`, {
      method: opc?.method || "GET",
      headers,
      body: opc?.body !== undefined ? JSON.stringify(opc.body) : undefined,
    }),
    env as never
  );
  const setCookies = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() || [];
  const rawSet = setCookies.length ? setCookies.join("; ") : res.headers.get("set-cookie") || "";
  const sidMatch = rawSet.match(/sid=[^;]+/);
  const inqMatch = rawSet.match(/inq=[^;]+/);
  const partes = [sidMatch?.[0], inqMatch?.[0]].filter(Boolean);
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json, cookie: partes.join("; ") || null };
}

function unirCookies(base: string, nueva: string | null): string {
  const mapa = new Map<string, string>();
  for (const fuente of [base, nueva || ""]) {
    for (const seg of fuente.split(";")) {
      const s = seg.trim();
      const idx = s.indexOf("=");
      if (idx > 0) mapa.set(s.slice(0, idx).trim(), s.slice(idx + 1).trim());
    }
  }
  return [...mapa.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

test("v6.0.0 (1): Privacidad total del Súper Admin en cuentas de inquilinos (usuarios, cierre mensual, correo de prueba, respaldos e historial de modalidad)", async () => {
  const rawDb = crearD1Memoria();
  const dbInq1 = crearD1Memoria();
  const emailSuper = "dueno.plataforma@example.com";
  const emailCliente = "admin.acme@example.com";
  const env: Record<string, unknown> = {
    DB: rawDb,
    DB_1: dbInq1,
    MASTER_KEY: "clave-maestra-v600-privacidad-32!",
    SUPER_ADMIN_EMAIL: emailSuper,
    EMAIL_PROVEEDOR: "BREVO",
    BREVO_API_KEY: "xkeysib-test-v600",
    EMAIL_REMITENTE: "notificaciones@facturayave.com",
    EMAIL_NOMBRE_REMITENTE: "FacturaYa Venezuela",
  };

  // 1) Instalar plataforma con Súper Admin
  const inst = await reqApi(env, "/api/instalar", {
    method: "POST",
    body: {
      nombre: "Plataforma Principal C.A.",
      rif: "J-50000001-1",
      direccion: "Caracas, Venezuela",
      telefono: "04120001122",
      email: emailSuper,
      clave: "ClaveSuperV600!123",
      tipo_contribuyente: "ORDINARIO",
      medio_facturacion: "APP_SENIAT",
    },
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.json));
  let cookieSuper = inst.cookie!;

  const enviosBrevo: Array<{ to: Array<{ email: string }>; subject: string }> = [];
  const fetchOrig = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("api.brevo.com")) {
      enviosBrevo.push(JSON.parse(String(init?.body || "{}")));
      return new Response(JSON.stringify({ messageId: `msg-${enviosBrevo.length}` }), { status: 201 });
    }
    return fetchOrig(input, init);
  }) as typeof fetch;

  try {
    // 2) Crear inquilino DB_1 (Acme)
    const alta = await reqApi(env, "/api/inquilinos", {
      method: "POST",
      cookie: cookieSuper,
      body: {
        ranura_db: "DB_1",
        nombre_negocio: "Acme Corporation C.A.",
        rif: "J-12344678-9",
        direccion: "Valencia, Carabobo",
        nombre_dueno: "Administrador Acme",
        email_dueno: emailCliente,
        telefono: "04141234567",
        tipo_contribuyente: "ORDINARIO",
        medio_facturacion: "APP_SENIAT",
      },
    });
    assert.equal(alta.status, 200, `Alta DB_1 falló: ${JSON.stringify(alta.json)}`);
    const claveTemporal = alta.json.clave_temporal as string;

    // 3) Ingresar como Administrador del cliente en DB_1 y cambiar clave temporal
    const loginCli = await reqApi(env, "/api/login", {
      method: "POST",
      body: { email: emailCliente, clave: claveTemporal },
    });
    assert.equal(loginCli.status, 200);
    const cookieCliente = loginCli.cookie!;
    const cambioClave = await reqApi(env, "/api/cuenta/clave", {
      method: "POST",
      cookie: cookieCliente,
      body: { actual: claveTemporal, nueva: "ClaveAcmePersonal!99" },
    });
    assert.equal(cambioClave.status, 200);

    // 4) Super Admin cambia de vista a DB_1 (eso sincroniza la fila SUPER_ADMIN de soporte en DB_1)
    const sw = await reqApi(env, "/api/inquilinos/cambiar", {
      method: "POST",
      cookie: cookieSuper,
      body: { codigo: "DB_1" },
    });
    assert.equal(sw.status, 200);
    cookieSuper = unirCookies(cookieSuper, sw.cookie);

    // 4a) Super Admin cambia modalidad en DB_1 para verificar enmascaramiento del actor en GET /api/sistema/medio
    const cambioMedio = await reqApi(env, "/api/sistema/medio", {
      method: "POST",
      cookie: cookieSuper,
      headers: { "X-Inquilino": "DB_1" },
      body: {
        medio: "IMPRENTA_DIGITAL",
        clave: "ClaveSuperV600!123",
        motivo: "Activación de imprenta digital certificada",
        confirmo: true,
      },
    });
    assert.equal(cambioMedio.status, 200);

    // 5) GET /api/usuarios como ADMIN del cliente NO debe ver al SUPER_ADMIN ni su correo
    const usuariosCli = await reqApi(env, "/api/usuarios", {
      cookie: cookieCliente,
      headers: { "X-Inquilino": "DB_1" },
    });
    assert.equal(usuariosCli.status, 200);
    const listaCli = usuariosCli.json.usuarios as Array<{ id: number; email: string; rol: string }>;
    assert.ok(listaCli.length >= 1);
    assert.equal(
      listaCli.some((u) => u.rol === "SUPER_ADMIN" || u.email.toLowerCase() === emailSuper),
      false,
      "El administrador del inquilino jamás debe ver al Súper Administrador ni su correo"
    );

    // Intentar modificar al SUPER_ADMIN por ID desde el ADMIN del cliente debe responder 404 (sin revelar existencia)
    const filaSuperDb1 = await dbInq1
      .prepare(`SELECT id FROM usuarios WHERE rol = 'SUPER_ADMIN' LIMIT 1`)
      .first<{ id: number }>();
    assert.ok(filaSuperDb1?.id, "Debe existir la fila técnica de soporte SUPER_ADMIN en DB_1");
    const intentoPut = await reqApi(env, `/api/usuarios/${filaSuperDb1.id}`, {
      method: "PUT",
      cookie: cookieCliente,
      headers: { "X-Inquilino": "DB_1" },
      body: { nombre: "Intento", rol: "CAJERO", activo: false },
    });
    assert.equal(intentoPut.status, 404);

    // 6) GET /api/sistema/medio como ADMIN del cliente enmascara el nombre del SUPER_ADMIN como "Soporte Plataforma"
    const medioCli = await reqApi(env, "/api/sistema/medio", {
      cookie: cookieCliente,
      headers: { "X-Inquilino": "DB_1" },
    });
    assert.equal(medioCli.status, 200);
    assert.equal(medioCli.json.historial[0].por, "Soporte Plataforma");

    // 7) Cierre mensual y Correo de Prueba dentro de DB_1
    enviosBrevo.length = 0;

    // 7a) Enviar cierre mensual en DB_1 -> SOLO debe ir al ADMIN de Acme, NUNCA al correo del Súper Admin
    const cierre = await reqApi(env, "/api/informes/enviar-cierre", {
      method: "POST",
      cookie: cookieCliente,
      headers: { "X-Inquilino": "DB_1" },
      body: { mes: "2026-11" },
    });
    assert.equal(cierre.status, 200, `Cierre mensual falló: ${JSON.stringify(cierre.json)}`);
    assert.deepEqual(cierre.json.destinos, [emailCliente]);
    assert.equal(cierre.json.destinos.includes(emailSuper), false, "El cierre mensual jamás debe incluir al Súper Admin");

    // 7b) Enviar correo de prueba dentro de DB_1 (incluso si lo pulsa el Súper Admin sin `para` o enviando su propio Gmail)
    //     -> siempre debe enviarse al ADMIN de Acme para demostrar que al cliente le llegan los correos
    const pruebaSuperEnInq = await reqApi(env, "/api/sistema/correo/probar", {
      method: "POST",
      cookie: cookieSuper,
      headers: { "X-Inquilino": "DB_1" },
      body: { para: emailSuper },
    });
    assert.equal(pruebaSuperEnInq.status, 200, `Correo de prueba falló: ${JSON.stringify(pruebaSuperEnInq.json)}`);
    assert.equal(pruebaSuperEnInq.json.destino, emailCliente);

    const pruebaVacia = await reqApi(env, "/api/sistema/correo/probar", {
      method: "POST",
      cookie: cookieCliente,
      headers: { "X-Inquilino": "DB_1" },
      body: {},
    });
    assert.equal(pruebaVacia.status, 200);
    assert.equal(pruebaVacia.json.destino, emailCliente);

    // Ningún correo enviado a Brevo en DB_1 puede contener el Gmail del Súper Admin
    for (const envio of enviosBrevo) {
      const destinatarios = envio.to.map((x) => x.email.toLowerCase());
      assert.equal(destinatarios.includes(emailSuper), false, `Fuga de correo Súper Admin en Brevo: ${JSON.stringify(destinatarios)}`);
    }

    // 8) Respaldo JSON de cliente (/api/sistema/respaldo y /api/inquilinos/DB_1/respaldo) excluye al SUPER_ADMIN
    const respCliente = await reqApi(env, "/api/sistema/respaldo", {
      cookie: cookieCliente,
      headers: { "X-Inquilino": "DB_1" },
    });
    assert.equal(respCliente.status, 200);
    const usuariosResp = (respCliente.json?.datos?.usuarios || []) as Array<{ rol: string; email: string }>;
    assert.equal(
      usuariosResp.some((u) => u.rol === "SUPER_ADMIN" || u.email.toLowerCase() === emailSuper),
      false,
      "El respaldo del cliente no debe exportar la cuenta del Súper Admin"
    );

    const respEntrega = await reqApi(env, "/api/inquilinos/DB_1/respaldo", {
      cookie: cookieSuper,
    });
    assert.equal(respEntrega.status, 200);
    const usuariosEntrega = (respEntrega.json?.datos?.usuarios || []) as Array<{ rol: string; email: string }>;
    assert.equal(
      usuariosEntrega.some((u) => u.rol === "SUPER_ADMIN" || u.email.toLowerCase() === emailSuper),
      false,
      "La entrega de respaldo del cliente no debe exponer al Súper Admin"
    );
  } finally {
    globalThis.fetch = fetchOrig;
  }
});

test("v6.0.2 (2): Alta de clientes permite dirección opcional (vacía o corta como Caracas), mantiene WhatsApp y correo opcionales", async () => {
  const rawDb = crearD1Memoria();
  const env: Record<string, unknown> = {
    DB: rawDb,
    MASTER_KEY: "clave-maestra-v600-clientes-32!!",
    SUPER_ADMIN_EMAIL: "admin.clientes@example.com",
  };
  const inst = await reqApi(env, "/api/instalar", {
    method: "POST",
    body: {
      nombre: "Comercial Prueba C.A.",
      rif: "J-50000002-2",
      direccion: "Caracas, Venezuela",
      telefono: "04120001122",
      email: "admin.clientes@example.com",
      clave: "ClaveClientes!123",
      tipo_contribuyente: "ORDINARIO",
      medio_facturacion: "APP_SENIAT",
    },
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.json));
  const cookie = inst.cookie!;

  // Sin dirección -> v6.0.2 permite crear el cliente sin fricción en caja
  const sinDir = await reqApi(env, "/api/clientes", {
    method: "POST",
    cookie,
    body: {
      rif_cedula: "V-18123456",
      nombre_apellido: "Carlos Pérez",
    },
  });
  assert.equal(sinDir.status, 200, JSON.stringify(sinDir.json));
  assert.ok(sinDir.json.id > 0);

  // Con dirección corta ("Caracas") y SIN WhatsApp ni correo -> debe crearse correctamente
  const valido = await reqApi(env, "/api/clientes", {
    method: "POST",
    cookie,
    body: {
      rif_cedula: "V-19123456",
      nombre_apellido: "María Gómez",
      direccion: "Caracas",
    },
  });
  assert.equal(valido.status, 200, JSON.stringify(valido.json));
  assert.ok(valido.json.id > 0);
});

test("v6.0.0 (3): Enfriamiento global de 10 minutos en BCV evita saturar API externa ante múltiples clics simultáneos", async () => {
  const rawDb = crearD1Memoria();
  const env: Record<string, unknown> = {
    DB: rawDb,
    MASTER_KEY: "clave-maestra-v600-bcv-cooldown!",
    SUPER_ADMIN_EMAIL: "admin.bcv@example.com",
  };
  const inst = await reqApi(env, "/api/instalar", {
    method: "POST",
    body: {
      nombre: "Negocio BCV C.A.",
      rif: "J-50000003-3",
      direccion: "Barquisimeto, Lara",
      telefono: "04120001122",
      email: "admin.bcv@example.com",
      clave: "ClaveBcvTest!123",
      tipo_contribuyente: "ORDINARIO",
      medio_facturacion: "APP_SENIAT",
    },
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.json));
  const cookie = inst.cookie!;

  let llamadasExternas = 0;
  let llamadasEurExternas = 0;
  const fetchOrig = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("bcv.org.ve")) {
      return new Response("offline", { status: 503 });
    }
    if (url.includes("dolarapi.com/v1/dolares/oficial")) {
      llamadasExternas++;
      return new Response(JSON.stringify({ promedio: 54.32, fechaActualizacion: "2026-12-02T14:00:00.000Z" }), { status: 200 });
    }
    if (url.includes("dolarapi.com/v1/euros/oficial")) {
      llamadasEurExternas++;
      return new Response(JSON.stringify({ promedio: 59.10, fechaActualizacion: "2026-12-02T14:00:00.000Z" }), { status: 200 });
    }
    return fetchOrig(input, init);
  }) as typeof fetch;

  try {
    // 1er clic: sí consulta la fuente externa y guarda en _mt_tasa_bcv_global
    const r1 = await reqApi(env, "/api/sistema/tasa-bcv/sincronizar", {
      method: "POST",
      cookie,
      body: {},
    });
    assert.equal(r1.status, 200);
    assert.equal(r1.json.tasa_bcv, "54.32");
    assert.equal(r1.json.enfriamiento_activo, false);
    assert.equal(llamadasExternas, 1);
    assert.equal(llamadasEurExternas, 1);

    // 4 clics adicionales inmediatos (simulando 5 usuarios pulsando "Sincronizar con BCV ahora"):
    // TODOS deben leer desde D1 sin disparar ni una sola petición externa adicional
    for (let i = 0; i < 4; i++) {
      const rExtra = await reqApi(env, "/api/sistema/tasa-bcv/sincronizar", {
        method: "POST",
        cookie,
        body: {},
      });
      assert.equal(rExtra.status, 200);
      assert.equal(rExtra.json.tasa_bcv, "54.32");
      assert.equal(rExtra.json.desde_cache, true);
      assert.equal(rExtra.json.enfriamiento_activo, true);
    }
    assert.equal(llamadasExternas, 1, "5 usuarios pulsando actualizar BCV dentro de 10 min solo deben hacer 1 consulta externa USD");
    assert.equal(llamadasEurExternas, 1, "5 usuarios pulsando actualizar BCV dentro de 10 min solo deben hacer 1 consulta externa EUR");
  } finally {
    globalThis.fetch = fetchOrig;
  }
});

test("v6.0.0 (4): Avatar neutro sin logo de plataforma, mensajes de error amigables y metadatos v6.0.0", () => {
  const appJs = fs.readFileSync(path.resolve("public/app.js"), "utf8");
  const comunJs = fs.readFileSync(path.resolve("public/comun.js"), "utf8");
  const indexHtml = fs.readFileSync(path.resolve("public/index.html"), "utf8");
  const swJs = fs.readFileSync(path.resolve("public/sw.js"), "utf8");

  // logoHeader no debe caer al logo oficial de FacturaYa cuando el cliente no tiene logo
  const inicioLogoHeader = appJs.indexOf("function logoHeader(");
  assert.ok(inicioLogoHeader >= 0);
  const bloqueLogoHeader = appJs.slice(inicioLogoHeader, inicioLogoHeader + 700);
  assert.ok(bloqueLogoHeader.includes("logo-avatar"), "logoHeader debe renderizar avatar neutro cuando falta el logo");
  assert.equal(bloqueLogoHeader.includes("/logo-oficial.png"), false, "logoHeader no debe reutilizar /logo-oficial.png en cuentas sin logo");

  // Botón correo de prueba ya no envía estado.usuario.email
  assert.equal(appJs.includes('{ para: estado.usuario.email }'), false);

  // Traductor de errores claros presente en comun.js
  assert.ok(comunJs.includes("export function traducirErrorHttp("));

  // Metadatos v7.0.0 sincronizados
  assert.ok(indexHtml.includes('"softwareVersion": "7.4.4"'));
  assert.ok(swJs.includes('const CACHE_NAME = "facturaya-shell-v744"'));
});

test("v6.0.1 (5): Auditoría de plataforma aislada en rawDb y baja definitiva limpia mientras se visualiza el mismo inquilino", async () => {
  const rawDb = crearD1Memoria();
  const dbInq1 = crearD1Memoria();
  const emailSuper = "dueno.plataforma@example.com";
  const emailCliente = "admin.prueba@example.com";
  const claveSuper = "ClaveSuperV601!123";
  const env: Record<string, unknown> = {
    DB: rawDb,
    DB_1: dbInq1,
    MASTER_KEY: "clave-maestra-v601-baja-limpia!!",
    SUPER_ADMIN_EMAIL: emailSuper,
  };

  // 1) Instalar plataforma y crear cliente DB_1
  const inst = await reqApi(env, "/api/instalar", {
    method: "POST",
    body: {
      nombre: "Plataforma Principal C.A.",
      rif: "J-50000010-9",
      direccion: "Caracas, Venezuela",
      telefono: "04120002233",
      email: emailSuper,
      clave: claveSuper,
      tipo_contribuyente: "ORDINARIO",
      medio_facturacion: "APP_SENIAT",
    },
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.json));
  let cookieSuper = inst.cookie!;

  const alta = await reqApi(env, "/api/inquilinos", {
    method: "POST",
    cookie: cookieSuper,
    body: {
      nombre_negocio: "Cliente Prueba Baja C.A.",
      rif: "J-40009999-1",
      direccion: "Valencia, Carabobo",
      telefono: "04141112233",
      nombre_dueno: "Dueño Prueba",
      email_dueno: emailCliente,
      tipo_contribuyente: "ORDINARIO",
      medio_facturacion: "APP_SENIAT",
    },
  });
  assert.equal(alta.status, 200, JSON.stringify(alta.json));
  assert.equal(alta.json.codigo, "DB_1");

  // 2) Súper Admin cambia su vista activa a DB_1 (escenario exacto del usuario en producción)
  const cambiar = await reqApi(env, "/api/inquilinos/cambiar", {
    method: "POST",
    cookie: cookieSuper,
    body: { codigo: "DB_1" },
  });
  assert.equal(cambiar.status, 200, JSON.stringify(cambiar.json));
  cookieSuper = unirCookies(cookieSuper, cambiar.cookie);
  const hdrInq1 = { "X-Inquilino": "DB_1" };

  // 3) Suspender DB_1 mientras la vista sigue en DB_1
  const susp = await reqApi(env, "/api/inquilinos/DB_1/estado", {
    method: "PUT",
    cookie: cookieSuper,
    headers: hdrInq1,
    body: { activo: false, motivo: "Prueba de suspensión", clave: claveSuper },
  });
  assert.equal(susp.status, 200, JSON.stringify(susp.json));

  // 4) Descargar respaldo de entrega mientras la vista sigue en DB_1
  const respRes = await app.fetch(
    new Request("http://127.0.0.1/api/inquilinos/DB_1/respaldo", {
      method: "GET",
      headers: { Cookie: cookieSuper, ...hdrInq1 },
    }),
    env as never
  );
  assert.equal(respRes.status, 200);
  const respaldoJson = (await respRes.json()) as { datos: { auditoria: Array<{ accion: string }> } };

  // Verificar que NINGÚN log de plataforma (INQUILINO_ESTADO, INQUILINO_RESPALDO_ENTREGA, etc.) se filtró a DB_1.auditoria
  const accionesInq1 = (respaldoJson.datos?.auditoria || []).map((a) => a.accion);
  assert.equal(accionesInq1.includes("INQUILINO_ESTADO"), false, "INQUILINO_ESTADO no debe escribirse en DB_1.auditoria");
  assert.equal(accionesInq1.includes("INQUILINO_RESPALDO_ENTREGA"), false, "INQUILINO_RESPALDO_ENTREGA no debe escribirse en DB_1.auditoria");

  // 5) Eliminar definitivamente DB_1 mientras la vista/cookie/header SIGUE en DB_1 -> debe responder 200 OK y regresar a principal
  const elim = await reqApi(env, "/api/inquilinos/DB_1/eliminar", {
    method: "POST",
    cookie: cookieSuper,
    headers: hdrInq1,
    body: { clave: claveSuper, confirmar: "ELIMINAR", eliminar_d1_cloudflare: false },
  });
  assert.equal(elim.status, 200, JSON.stringify(elim.json));
  assert.equal(elim.json.ok, true);
  assert.equal(elim.json.codigo_liberado, "DB_1");
  assert.equal(elim.json.inquilino_actual, "principal");

  // 6) Confirmar que los 3 logs de plataforma quedaron registrados en la BD principal (rawDb.auditoria)
  const logsPrincipal = await rawDb
    .prepare(`SELECT accion FROM auditoria WHERE accion IN ('INQUILINO_ESTADO', 'INQUILINO_RESPALDO_ENTREGA', 'INQUILINO_BAJA_DEFINITIVA')`)
    .all<{ accion: string }>();
  const accionesPrincipal = new Set((logsPrincipal.results || []).map((r) => r.accion));
  assert.ok(accionesPrincipal.has("INQUILINO_ESTADO"));
  assert.ok(accionesPrincipal.has("INQUILINO_RESPALDO_ENTREGA"));
  assert.ok(accionesPrincipal.has("INQUILINO_BAJA_DEFINITIVA"));
});

test("v6.0.1 (6): Todos los ES Modules en public/ usan una única versión ?v=... (evita doble instancia de comun.js/PERMISOS)", () => {
  const dirPublic = path.resolve("public");
  const archivos = fs
    .readdirSync(dirPublic)
    .filter((f) => f.endsWith(".js") || f === "index.html")
    .map((f) => path.join(dirPublic, f));

  const versionesPorModulo = new Map<string, Set<string>>();
  const rx = /(?:\.\/|\/)([a-z0-9_-]+\.(?:js|css))\?v=([0-9A-Za-z_-]+)/g;
  for (const archivo of archivos) {
    const contenido = fs.readFileSync(archivo, "utf8");
    for (const m of contenido.matchAll(rx)) {
      const mod = m[1];
      const ver = m[2];
      if (!versionesPorModulo.has(mod)) versionesPorModulo.set(mod, new Set());
      versionesPorModulo.get(mod)!.add(ver);
    }
  }

  assert.ok(versionesPorModulo.has("comun.js"), "comun.js debe aparecer importado en public/");
  for (const [mod, versiones] of versionesPorModulo.entries()) {
    assert.equal(
      versiones.size,
      1,
      `El módulo ${mod} se importó con múltiples versiones ?v=... (${[...versiones].join(", ")}). Esto crea instancias separadas en ES Modules y rompe PERMISOS/navegacion.`
    );
  }

  const comunJs = fs.readFileSync(path.join(dirPublic, "comun.js"), "utf8");
  assert.ok(comunJs.includes("__FACTURAYA_PERMISOS__"), "PERMISOS debe respaldarse en globalThis para evitar desincronización.");
});
