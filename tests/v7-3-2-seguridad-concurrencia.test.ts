import test from "node:test";
import assert from "node:assert/strict";
import { crearBaseDatosD1 } from "./d1";
import app from "../src/index";

const CLAVE_SUPER = "SuperClaveV732!2026";

class CookieJar {
  private jar = new Map<string, string>();
  guardar(res: Response) {
    const lista =
      typeof (res.headers as any).getSetCookie === "function"
        ? ((res.headers as any).getSetCookie() as string[])
        : ([res.headers.get("set-cookie")].filter(Boolean) as string[]);
    for (const c of lista) {
      const [par] = c.split(";");
      const i = par.indexOf("=");
      if (i > 0) {
        const k = par.slice(0, i).trim();
        const v = par.slice(i + 1).trim();
        if (!v) this.jar.delete(k);
        else this.jar.set(k, v);
      }
    }
  }
  header() {
    return [...this.jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

async function reqJson(
  env: Record<string, unknown>,
  jar: CookieJar | null,
  ruta: string,
  metodo = "GET",
  cuerpo?: unknown
) {
  const headers: Record<string, string> = {};
  if (jar?.header()) headers["Cookie"] = jar.header();
  if (cuerpo !== undefined) headers["Content-Type"] = "application/json";
  const res = await app.request(
    `http://localhost${ruta}`,
    {
      method: metodo,
      headers,
      body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
    },
    env as any
  );
  if (jar) jar.guardar(res);
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data };
}

async function instalarPrincipal(env: Record<string, unknown>, emailSuper = "super@v732.test") {
  const jarSuper = new CookieJar();
  const inst = await reqJson(env, jarSuper, "/api/instalar", "POST", {
    nombre: "MATRIZ V732 CA",
    rif: "J-50073200-1",
    direccion: "Caracas",
    telefono: "0412-0007320",
    email: emailSuper,
    clave: CLAVE_SUPER,
    tipo_contribuyente: "ORDINARIO",
    acepto_terminos: true,
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.data));
  await reqJson(env, jarSuper, "/api/config", "PUT", { tasa_bcv: "50", tasa_bcv_modo: "MANUAL" });
  return jarSuper;
}

test("H-01: 5 y 20 altas simultáneas de empresas en modo PREFIJO no mezclan RIF ni usuarios", async () => {
  const dbMain = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: dbMain,
    MASTER_KEY: "llave-maestra-v732-concurrencia-h01-32b!!",
    SUPER_ADMIN_EMAIL: "super@v732.test",
  };
  const jarSuper = await instalarPrincipal(env);

  // Tanda 1: 5 altas simultáneas
  const lote5 = await Promise.all(
    Array.from({ length: 5 }, (_, i) => {
      const n = i + 1;
      return reqJson(env, jarSuper, "/api/inquilinos", "POST", {
        nombre_negocio: `NEGOCIO A${n} CA`,
        rif: `J-4000010${n}-1`,
        direccion: `Ciudad ${n}`,
        telefono: `0414-000010${n}`,
        nombre_dueno: `Dueno A${n}`,
        email_dueno: `dueno.a${n}@v732.test`,
        acepto_terminos: true,
      });
    })
  );

  const ok5 = lote5.filter((r) => r.status === 200);
  assert.equal(ok5.length, 5, `Todas las 5 altas simultáneas deben triunfar: ${JSON.stringify(lote5.map((r) => [r.status, r.data?.error || r.data?.codigo]))}`);
  const codigos5 = new Set(ok5.map((r) => r.data.codigo));
  assert.equal(codigos5.size, 5, "Las 5 empresas deben recibir códigos DB_n únicos");

  for (let i = 0; i < 5; i++) {
    const n = i + 1;
    const cod = lote5[i].data.codigo as string;
    const pref = `db${cod.split("_")[1]}_`;
    const perfil = await dbMain.prepare(`SELECT nombre_razon_social, rif, email FROM ${pref}perfil_emisor WHERE id = 1`).first<any>();
    assert.equal(perfil?.rif, `J-4000010${n}-1`, `RIF contaminado en ${cod}`);
    assert.equal(perfil?.email, `dueno.a${n}@v732.test`, `Correo contaminado en ${cod}`);
    const admins = await dbMain.prepare(`SELECT email FROM ${pref}usuarios WHERE rol = 'ADMIN'`).all<{ email: string }>();
    assert.deepEqual(admins.results.map((u) => u.email), [`dueno.a${n}@v732.test`], `ADMIN ajeno infiltrado en ${cod}`);
  }

  // Tanda 2: 20 altas simultáneas
  const lote20 = await Promise.all(
    Array.from({ length: 20 }, (_, i) => {
      const n = i + 1;
      const pad = String(n).padStart(2, "0");
      return reqJson(env, jarSuper, "/api/inquilinos", "POST", {
        nombre_negocio: `NEGOCIO B${pad} CA`,
        rif: `J-400002${pad}-2`,
        direccion: `Ciudad B${pad}`,
        telefono: `0414-00002${pad}`,
        nombre_dueno: `Dueno B${pad}`,
        email_dueno: `dueno.b${pad}@v732.test`,
        acepto_terminos: true,
      });
    })
  );

  const ok20 = lote20.filter((r) => r.status === 200);
  assert.equal(ok20.length, 20, `Las 20 altas simultáneas deben triunfar sin colisión: ${JSON.stringify(lote20.filter((r) => r.status !== 200).map((r) => [r.status, r.data?.error]))}`);
  const todosCodigos = new Set([...ok5.map((r) => r.data.codigo), ...ok20.map((r) => r.data.codigo)]);
  assert.equal(todosCodigos.size, 25, "Las 25 empresas deben tener códigos DB_n únicos");

  for (let i = 0; i < 20; i++) {
    const n = i + 1;
    const pad = String(n).padStart(2, "0");
    const cod = lote20[i].data.codigo as string;
    const pref = `db${cod.split("_")[1]}_`;
    const perfil = await dbMain.prepare(`SELECT rif, email FROM ${pref}perfil_emisor WHERE id = 1`).first<any>();
    assert.equal(perfil?.rif, `J-400002${pad}-2`, `RIF contaminado en ${cod}`);
    const admins = await dbMain.prepare(`SELECT email FROM ${pref}usuarios WHERE rol = 'ADMIN'`).all<{ email: string }>();
    assert.deepEqual(admins.results.map((u) => u.email), [`dueno.b${pad}@v732.test`], `ADMIN ajeno en ${cod}`);
  }

  // Ninguna fila debe quedar atascada en __CREANDO__
  const pendientes = await dbMain.prepare(`SELECT COUNT(*) AS n FROM _mt_inquilinos WHERE motivo_suspension = '__CREANDO__'`).first<{ n: number }>();
  assert.equal(pendientes?.n, 0);
});

test("H-01: dos altas simultáneas con la misma ranura explícita o el mismo correo no sobrescriben la ganadora", async () => {
  const dbMain = crearBaseDatosD1(":memory:");
  const db1 = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: dbMain,
    DB_1: db1,
    MASTER_KEY: "llave-maestra-v732-concurrencia-dup-32b!!",
    SUPER_ADMIN_EMAIL: "super@v732.test",
  };
  const jarSuper = await instalarPrincipal(env);

  // Misma ranura explícita DB_1 (modo BINDING)
  const [r1, r2] = await Promise.all([
    reqJson(env, jarSuper, "/api/inquilinos", "POST", {
      ranura_db: "DB_1",
      nombre_negocio: "GANADOR UNO CA",
      rif: "J-41111111-1",
      direccion: "Caracas",
      telefono: "0414-1111111",
      nombre_dueno: "Uno",
      email_dueno: "uno@v732.test",
      acepto_terminos: true,
    }),
    reqJson(env, jarSuper, "/api/inquilinos", "POST", {
      ranura_db: "DB_1",
      nombre_negocio: "PERDEDOR DOS CA",
      rif: "J-42222222-2",
      direccion: "Valencia",
      telefono: "0414-2222222",
      nombre_dueno: "Dos",
      email_dueno: "dos@v732.test",
      acepto_terminos: true,
    }),
  ]);
  const exitos = [r1, r2].filter((r) => r.status === 200);
  const conflictos = [r1, r2].filter((r) => r.status === 409);
  assert.equal(exitos.length, 1, `Exactamente 1 debe ganar DB_1: ${JSON.stringify([r1.status, r2.status])}`);
  assert.equal(conflictos.length, 1, `Exactamente 1 debe recibir 409: ${JSON.stringify([r1.status, r2.status])}`);
  const ganEmail = exitos[0].data.email_dueno || (r1.status === 200 ? "uno@v732.test" : "dos@v732.test");
  const ganRif = r1.status === 200 ? "J-41111111-1" : "J-42222222-2";
  const perfil = await db1.prepare(`SELECT rif, email FROM perfil_emisor WHERE id = 1`).first<any>();
  assert.equal(perfil?.rif, ganRif);
  assert.equal(perfil?.email, ganEmail);
  const admins = await db1.prepare(`SELECT email FROM usuarios WHERE rol = 'ADMIN'`).all<{ email: string }>();
  assert.deepEqual(admins.results.map((u) => u.email), [ganEmail]);

  // Mismo correo en dos altas simultáneas (ranuras automáticas)
  const [e1, e2] = await Promise.all([
    reqJson(env, jarSuper, "/api/inquilinos", "POST", {
      nombre_negocio: "CORREO UNO CA",
      rif: "J-43333333-3",
      direccion: "Merida",
      telefono: "0414-3333333",
      nombre_dueno: "Mismo Uno",
      email_dueno: "mismo@v732.test",
      acepto_terminos: true,
    }),
    reqJson(env, jarSuper, "/api/inquilinos", "POST", {
      nombre_negocio: "CORREO DOS CA",
      rif: "J-44444444-4",
      direccion: "Maracaibo",
      telefono: "0414-4444444",
      nombre_dueno: "Mismo Dos",
      email_dueno: "mismo@v732.test",
      acepto_terminos: true,
    }),
  ]);
  assert.equal([e1, e2].filter((r) => r.status === 200).length, 1, `Solo 1 alta con el mismo correo debe ganar: ${JSON.stringify([e1.status, e2.status])}`);
  assert.equal([e1, e2].filter((r) => r.status === 409).length, 1, `La otra alta con el mismo correo debe recibir 409: ${JSON.stringify([e1.status, e2.status])}`);
});

test("H-05: 40 altas simultáneas de usuarios respetan estrictamente limite_usuarios en la empresa", async () => {
  const dbMain = crearBaseDatosD1(":memory:");
  const db1 = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: dbMain,
    DB_1: db1,
    MASTER_KEY: "llave-maestra-v732-concurrencia-h05-32b!!",
    SUPER_ADMIN_EMAIL: "super@v732.test",
  };
  const jarSuper = await instalarPrincipal(env);

  const alta = await reqJson(env, jarSuper, "/api/inquilinos", "POST", {
    ranura_db: "DB_1",
    nombre_negocio: "TIENDA TOPE CA",
    rif: "J-45555555-5",
    direccion: "Caracas",
    telefono: "0414-5555555",
    nombre_dueno: "Dueno Tope",
    email_dueno: "dueno.tope@v732.test",
    limite_usuarios: 5,
    acepto_terminos: true,
  });
  assert.equal(alta.status, 200, JSON.stringify(alta.data));

  // Ingresar como dueño de DB_1 y activar clave definitiva
  const jarAdmin = new CookieJar();
  const l1 = await reqJson(env, jarAdmin, "/api/login", "POST", {
    email: "dueno.tope@v732.test",
    clave: alta.data.credenciales?.clave_temporal || alta.data.clave_temporal,
  });
  assert.equal(l1.status, 200, JSON.stringify(l1.data));
  const cambio = await reqJson(env, jarAdmin, "/api/cuenta/clave", "POST", {
    actual: alta.data.credenciales?.clave_temporal || alta.data.clave_temporal,
    nueva: "ClaveFuerteAdmin!2026",
  });
  assert.equal(cambio.status, 200, JSON.stringify(cambio.data));

  // Ya existe 1 ADMIN; limite_usuarios = 5 -> máximo 4 usuarios nuevos
  const intentos = await Promise.all(
    Array.from({ length: 40 }, (_, i) =>
      reqJson(env, jarAdmin, "/api/usuarios", "POST", {
        nombre: `Cajero ${i + 1}`,
        email: `cajero.${i + 1}@v732.test`,
        rol: "CAJERO",
        acepto_terminos: true,
      })
    )
  );
  const okCount = intentos.filter((r) => r.status === 200).length;
  const conflictoCount = intentos.filter((r) => r.status === 409).length;
  const totalEnDb = await db1.prepare(`SELECT COUNT(*) AS n FROM usuarios WHERE rol <> 'SUPER_ADMIN'`).first<{ n: number }>();

  assert.equal(totalEnDb?.n, 5, `Total en DB_1 debe ser exactamente 5 (no ${totalEnDb?.n})`);
  assert.equal(okCount, 4, `Solo 4 altas nuevas deben responder 200 (llegaron ${okCount})`);
  assert.equal(conflictoCount, 36, `Las 36 sobrantes deben responder 409 (llegaron ${conflictoCount})`);
});

test("H-06: 12 ventas simultáneas de 1 unidad con stock 4 venden exactamente 4 y rechazan 8 sin sobreventa", async () => {
  const dbMain = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: dbMain,
    MASTER_KEY: "llave-maestra-v732-concurrencia-h06-32b!!",
    SUPER_ADMIN_EMAIL: "super@v732.test",
  };
  const jar = await instalarPrincipal(env);

  // Crear cliente y producto con control de stock y 4 unidades
  const cli = await reqJson(env, jar, "/api/clientes", "POST", {
    rif_cedula: "V-12345678",
    nombre_apellido: "Cliente Concurrencia",
    direccion: "Caracas",
    whatsapp: "0414-0000000",
    email: "cli@v732.test",
  });
  assert.equal(cli.status, 200, JSON.stringify(cli.data));

  const prod = await reqJson(env, jar, "/api/catalogo", "POST", {
    codigo: "PROD-4",
    nombre: "Producto Limitado",
    tipo: "PRODUCTO",
    precio_usd: "10",
    costo_usd: "5",
    alicuota_iva: 16,
    controla_stock: true,
  });
  assert.equal(prod.status, 200, JSON.stringify(prod.data));

  const carga = await reqJson(env, jar, "/api/existencias/carga", "POST", {
    producto_id: prod.data.id,
    cantidad: "4",
    costo_usd: "5",
    motivo: "INICIAL",
  });
  assert.equal(carga.status, 200, JSON.stringify(carga.data));

  // Crear 12 borradores de 1 unidad cada uno
  const borradores: number[] = [];
  for (let i = 0; i < 12; i++) {
    const b = await reqJson(env, jar, "/api/documentos", "POST", {
      tipo: "FACTURA",
      cliente_id: cli.data.id,
      lineas: [{ catalogo_id: prod.data.id, cantidad: "1", precio_usd: "10", alicuota_iva: 16 }],
    });
    assert.equal(b.status, 200, JSON.stringify(b.data));
    borradores.push(b.data.id);
  }

  // Emitir los 12 a la vez
  const emisiones = await Promise.all(
    borradores.map((id) => reqJson(env, jar, `/api/documentos/${id}/emitir`, "POST", {}))
  );
  const okEm = emisiones.filter((r) => r.status === 200).length;
  const failEm = emisiones.filter((r) => r.status === 409).length;
  const saldo = await dbMain.prepare(`SELECT COALESCE(SUM(cantidad_milli), 0) AS s FROM movimientos_stock WHERE producto_id = ?`).bind(prod.data.id).first<{ s: number }>();

  assert.ok((saldo?.s ?? -1) >= 0, `Jamás debe haber sobreventa (saldo=${saldo?.s})`);
  assert.equal(okEm, 4, `Con 4 unidades deben emitirse exactamente 4 (emitidas=${okEm}, 409=${failEm}, saldo=${saldo?.s})`);
  assert.equal(failEm, 8, `Las 8 restantes deben rechazarse con 409 (rechazadas=${failEm})`);
  assert.equal(saldo?.s, 0, `El saldo final debe quedar exactamente en 0`);
});

test("H-03: rutas internas de /api/inquilinos devuelven 503 y no crean tablas fantasma ni borran directorio si falta la D1 dedicada", async () => {
  const dbMain = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: dbMain,
    MASTER_KEY: "llave-maestra-v732-concurrencia-h03-32b!!",
    SUPER_ADMIN_EMAIL: "super@v732.test",
  };
  const jarSuper = await instalarPrincipal(env);

  // Sembrar una empresa DB_9 marcada como BINDING con d1_uuid pero SIN binding físico DB_9 en env
  await dbMain
    .prepare(
      `INSERT INTO _mt_inquilinos (codigo, tipo_db, nombre_negocio, rif, direccion, telefono, nombre_dueno, email_dueno, d1_uuid, d1_nombre, activo)
       VALUES ('DB_9', 'BINDING', 'EMPRESA SIN BINDING CA', 'J-49999999-9', 'Caracas', '0414-9999999', 'Dueño 9', 'dueno9@v732.test', 'uuid-remoto-faltante-9999', 'facturaya_db_9', 1)`
    )
    .run();
  await dbMain
    .prepare(`INSERT INTO _mt_directorio (email, inquilino_codigo, rol, actualizado_en) VALUES ('dueno9@v732.test', 'DB_9', 'ADMIN', datetime('now'))`)
    .run();

  const entrar = await reqJson(env, jarSuper, "/api/inquilinos/cambiar", "POST", { codigo: "DB_9" });
  assert.equal(entrar.status, 503);
  assert.equal(entrar.data?.codigo, "DB_DEDICADA_NO_DISPONIBLE");

  const respaldo = await reqJson(env, jarSuper, "/api/inquilinos/DB_9/respaldo", "GET");
  assert.equal(respaldo.status, 503);
  assert.equal(respaldo.data?.codigo, "DB_DEDICADA_NO_DISPONIBLE");

  const portable = await reqJson(env, jarSuper, "/api/inquilinos/DB_9/respaldo-portable", "GET");
  assert.equal(portable.status, 503);
  assert.equal(portable.data?.codigo, "DB_DEDICADA_NO_DISPONIBLE");

  const liberar = await reqJson(env, jarSuper, "/api/inquilinos/liberar-correo", "POST", { email: "dueno9@v732.test" });
  assert.equal(liberar.status, 503);
  assert.equal(liberar.data?.codigo, "DB_DEDICADA_NO_DISPONIBLE");

  // Intentar dar de alta otra empresa con el mismo correo debe devolver 503 sin borrar la entrada real del directorio
  const reAlta = await reqJson(env, jarSuper, "/api/inquilinos", "POST", {
    nombre_negocio: "INTENTO DUPLICADO CA",
    rif: "J-48888888-8",
    direccion: "Caracas",
    telefono: "0414-8888888",
    nombre_dueno: "Otro",
    email_dueno: "dueno9@v732.test",
    acepto_terminos: true,
  });
  assert.equal(reAlta.status, 503);
  assert.equal(reAlta.data?.codigo, "DB_DEDICADA_NO_DISPONIBLE");

  const sigueEnDir = await dbMain.prepare(`SELECT inquilino_codigo FROM _mt_directorio WHERE email = 'dueno9@v732.test'`).first<{ inquilino_codigo: string }>();
  assert.equal(sigueEnDir?.inquilino_codigo, "DB_9", "El directorio jamás debe borrarse cuando la D1 dedicada no está disponible");

  // No debe haberse creado ninguna tabla fantasma db9_* en la base principal
  const fantasmas = await dbMain.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'db9_%'`).all<{ name: string }>();
  assert.equal(fantasmas.results.length, 0, `No deben existir tablas fantasma db9_*: ${JSON.stringify(fantasmas.results)}`);

  // La suspensión manual sigue registrando activo=0 sin crear tablas fantasma y advierte que no pudo cerrar sesiones remotas
  const susp = await reqJson(env, jarSuper, "/api/inquilinos/DB_9/estado", "PUT", { activo: false, motivo: "FALTA_PAGO", clave: CLAVE_SUPER });
  assert.equal(susp.status, 200);
  assert.equal(susp.data?.activo, false);
  assert.ok(String(susp.data?.advertencia_db_dedicada || "").includes("DB_9"));
  const fantasmasPost = await dbMain.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'db9_%'`).all<{ name: string }>();
  assert.equal(fantasmasPost.results.length, 0);
});

