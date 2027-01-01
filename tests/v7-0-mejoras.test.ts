import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { crearBaseDatosD1 } from "./d1";
import app from "../src/index";
import {
  ErrorBaseDedicadaNoDisponible,
  obtenerDbInquilinoSeguro,
} from "../src/inquilinos-db";
import { calcularCobroSuscripcion, emitirYEnviarCobroSaas } from "../src/suscripciones";

const CLAVE_SUPER = "SuperClaveV700!2026";
const CLAVE_EMP = "EmpleadoV700!2026";

class CookieJar {
  private jar = new Map<string, string>();
  guardar(res: Response) {
    const lista =
      typeof (res.headers as any).getSetCookie === "function"
        ? ((res.headers as any).getSetCookie() as string[])
        : [res.headers.get("set-cookie")].filter(Boolean) as string[];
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

test("v7.0.0 (1, 7, 8): IVA incluido en cobro SaaS, mes parcial no quema promo y cortesía $0,00", async () => {
  const tasa60 = 60_0000_0000;

  // 1) $5,00 con IVA 16% incluido = $4,31 + $0,69
  const promoIva = calcularCobroSuscripcion({
    fecha_alta: "2026-11-01",
    periodo_ym: "2026-11",
    tasa_e8: tasa60,
    alicuota_cent: 1600,
    precio_promo_usd_cent: 500,
    precio_regular_usd_cent: 1000,
    meses_promo: 3,
  });
  assert.equal(promoIva.iva_incluido, true);
  assert.equal(promoIva.subtotal_usd_cent, 431);
  assert.equal(promoIva.iva_usd_cent, 69);
  assert.equal(promoIva.total_usd_cent, 500);
  assert.equal(promoIva.total_bs_cent, 30000);
  assert.equal(promoIva.subtotal_bs_cent + promoIva.iva_bs_cent, promoIva.total_bs_cent);

  // $10,00 con IVA 16% incluido = $8,62 + $1,38
  const regIva = calcularCobroSuscripcion({
    fecha_alta: "2026-11-01",
    periodo_ym: "2027-02",
    tasa_e8: tasa60,
    alicuota_cent: 1600,
    precio_promo_usd_cent: 500,
    precio_regular_usd_cent: 1000,
    meses_promo: 3,
  });
  assert.equal(regIva.es_promo, false);
  assert.equal(regIva.subtotal_usd_cent, 862);
  assert.equal(regIva.iva_usd_cent, 138);
  assert.equal(regIva.total_usd_cent, 1000);
  assert.equal(regIva.total_bs_cent, 60000);

  // 7) Alta el día 15: mes parcial = mes_promo_num 0 (NO quema promo)
  const mParcial = calcularCobroSuscripcion({
    fecha_alta: "2026-11-15",
    periodo_ym: "2026-11",
    tasa_e8: tasa60,
    meses_promo: 3,
  });
  assert.equal(mParcial.prorrateado, true);
  assert.equal(mParcial.mes_promo_num, 0);
  assert.equal(mParcial.es_promo, true);
  assert.match(mParcial.concepto, /no consume mes promo/i);

  const mPromo1 = calcularCobroSuscripcion({ fecha_alta: "2026-11-15", periodo_ym: "2026-12", tasa_e8: tasa60, meses_promo: 3 });
  const mPromo2 = calcularCobroSuscripcion({ fecha_alta: "2026-11-15", periodo_ym: "2027-01", tasa_e8: tasa60, meses_promo: 3 });
  const mPromo3 = calcularCobroSuscripcion({ fecha_alta: "2026-11-15", periodo_ym: "2027-02", tasa_e8: tasa60, meses_promo: 3 });
  const mReg1 = calcularCobroSuscripcion({ fecha_alta: "2026-11-15", periodo_ym: "2027-03", tasa_e8: tasa60, meses_promo: 3 });
  assert.equal(mPromo1.mes_promo_num, 1);
  assert.equal(mPromo2.mes_promo_num, 2);
  assert.equal(mPromo3.mes_promo_num, 3);
  assert.equal(mPromo3.es_promo, true);
  assert.equal(mReg1.es_promo, false);
  assert.equal(mReg1.total_usd_cent, 1000);

  // 8) Tarifa cortesía $0,00
  const cortesia = calcularCobroSuscripcion({
    fecha_alta: "2026-11-01",
    periodo_ym: "2026-11",
    tasa_e8: tasa60,
    precio_promo_usd_cent: 0,
    precio_regular_usd_cent: 0,
    meses_promo: 3,
  });
  assert.equal(cortesia.cortesia, true);
  assert.equal(cortesia.total_usd_cent, 0);
  assert.equal(cortesia.total_bs_cent, 0);
  assert.match(cortesia.concepto, /cortesía/i);
});

test("v7.0.0 (2): Base dedicada sin binding lanza ErrorBaseDedicadaNoDisponible y API responde HTTP 503 sin tablas fantasma", async () => {
  const dbMain = crearBaseDatosD1(":memory:");
  const db1 = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: dbMain,
    DB_1: db1,
    MASTER_KEY: "llave-maestra-v700-d1-dedicada-segura-32b!!",
    SUPER_ADMIN_EMAIL: "super@v700.test",
  };

  assert.throws(
    () => obtenerDbInquilinoSeguro(env, "DB_99", "CLOUDFLARE_API"),
    (err: unknown) => err instanceof ErrorBaseDedicadaNoDisponible && err.codigo === "DB_DEDICADA_NO_DISPONIBLE"
  );
  assert.throws(
    () => obtenerDbInquilinoSeguro(env, "DB_99", "BINDING", "uuid-remoto-123"),
    (err: unknown) => err instanceof ErrorBaseDedicadaNoDisponible && err.codigo === "DB_DEDICADA_NO_DISPONIBLE"
  );

  // Instalar principal y crear DB_1 dedicada
  const jar = new CookieJar();
  const inst = await reqJson(env, jar, "/api/instalar", "POST", {
    nombre: "EXENET V700 CA",
    rif: "J-50070000-1",
    direccion: "Caracas",
    telefono: "0412-0007000",
    email: "super@v700.test",
    clave: CLAVE_SUPER,
    tipo_contribuyente: "ORDINARIO",
    acepto_terminos: true,
  });
  assert.equal(inst.status, 200, JSON.stringify(inst.data));
  await reqJson(env, jar, "/api/config", "PUT", { tasa_bcv: "50", tasa_bcv_modo: "MANUAL" });

  const alta = await reqJson(env, jar, "/api/inquilinos", "POST", {
    ranura_db: "DB_1",
    nombre_negocio: "PILOTO CORTESIA CA",
    rif: "J-40070001-2",
    direccion: "Valencia",
    telefono: "0414-0007001",
    nombre_dueno: "Ana Piloto",
    email_dueno: "ana@v700.test",
    precio_promo_usd_cent: 0,
    precio_regular_usd_cent: 0,
    limite_usuarios: 5,
  });
  assert.equal(alta.status, 200, JSON.stringify(alta.data));

  // Cobro en empresa cortesía $0,00 debe omitirse sin crear documentos (período dinámico = mes actual)
  const periodoActualYm = new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 7);
  const resCortesia = await emitirYEnviarCobroSaas(dbMain, env, {
    codigo: "DB_1",
    periodoYm: periodoActualYm,
    usuarioId: 1,
  });
  assert.equal(resCortesia.ok, true);
  assert.equal(resCortesia.cortesia, true);
  assert.equal(resCortesia.omitido, true);
  const docsPrincipal = await dbMain.prepare("SELECT COUNT(*) AS n FROM documentos").first<{ n: number }>();
  assert.equal(docsPrincipal?.n, 0, "Una cuenta cortesía $0,00 no debe emitir factura en cero");

  // Marcar DB_1 como dedicada remota y simular pérdida de binding en env -> debe responder HTTP 503 sin crear tablas db1_* en dbMain
  await dbMain.prepare("UPDATE _mt_inquilinos SET tipo_db = 'CLOUDFLARE_API', d1_uuid = 'uuid-db1-simulado' WHERE codigo = 'DB_1'").run();
  const envSinBinding = { ...env };
  delete envSinBinding.DB_1;

  const rLogin = await reqJson(envSinBinding, null, "/api/login", "POST", {
    email: "ana@v700.test",
    clave: alta.data.clave_temporal || "X",
  });
  assert.equal(rLogin.status, 503, JSON.stringify(rLogin.data));
  assert.equal(rLogin.data?.codigo, "DB_DEDICADA_NO_DISPONIBLE");

  const tablasFantasma = await dbMain
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'db1_%'")
    .all<{ name: string }>();
  assert.equal((tablasFantasma.results || []).length, 0, "No deben crearse tablas fantasma db1_* en DB principal");
});

test("v7.0.0 (6, 9): limite_usuarios configurable por empresa (defecto 5) y reintento ante concurrencia de stock", async () => {
  const dbMain = crearBaseDatosD1(":memory:");
  const db1 = crearBaseDatosD1(":memory:");
  const env: Record<string, unknown> = {
    DB: dbMain,
    DB_1: db1,
    MASTER_KEY: "llave-maestra-v700-limites-stock-segura-32b!!",
    SUPER_ADMIN_EMAIL: "super@limites.test",
  };
  const jarSuper = new CookieJar();
  const inst = await reqJson(env, jarSuper, "/api/instalar", "POST", {
    nombre: "MATRIZ V700 CA",
    rif: "J-50070010-1",
    direccion: "Caracas",
    telefono: "0412-0007010",
    email: "super@limites.test",
    clave: CLAVE_SUPER,
    tipo_contribuyente: "ORDINARIO",
    acepto_terminos: true,
  });
  assert.equal(inst.status, 200);

  await reqJson(env, jarSuper, "/api/config", "PUT", { tasa_bcv: "50", tasa_bcv_modo: "MANUAL" });

  // Crear empresa DB_1 con limite_usuarios = 2 (para probar rechazo rápido del usuario #3 y luego subir a 5)
  const alta = await reqJson(env, jarSuper, "/api/inquilinos", "POST", {
    ranura_db: "DB_1",
    nombre_negocio: "TIENDA LIMITES CA",
    rif: "J-40070011-9",
    direccion: "Barquisimeto",
    telefono: "0414-0007011",
    nombre_dueno: "Luis Limite",
    email_dueno: "luis@limites.test",
    limite_usuarios: 2,
  });
  assert.equal(alta.status, 200, JSON.stringify(alta.data));
  assert.equal(alta.data.limite_usuarios, 2);

  // Actualizar límite via PUT /api/inquilinos/DB_1/suscripcion a 3 y validar rango
  const putBad = await reqJson(env, jarSuper, "/api/inquilinos/DB_1/suscripcion", "PUT", { limite_usuarios: 99 });
  assert.equal(putBad.status, 400);
  const putOk = await reqJson(env, jarSuper, "/api/inquilinos/DB_1/suscripcion", "PUT", { limite_usuarios: 5 });
  assert.equal(putOk.status, 200);
  assert.equal(putOk.data.limite_usuarios, 5);

  // Iniciar sesión como admin de DB_1 (cambio de clave obligatorio)
  const jarEmp = new CookieJar();
  const l1 = await reqJson(env, jarEmp, "/api/login", "POST", {
    email: "luis@limites.test",
    clave: alta.data.clave_temporal,
  });
  assert.equal(l1.status, 200);
  const ch = await reqJson(env, jarEmp, "/api/cuenta/clave", "POST", {
    actual: alta.data.clave_temporal,
    nueva: CLAVE_EMP,
  });
  assert.equal(ch.status, 200, JSON.stringify(ch.data));

  // Ya existe 1 usuario (Luis). Crear 4 más -> total 5 (permitido); el #6 -> rechazado con HTTP 409
  for (let i = 2; i <= 5; i++) {
    const r = await reqJson(env, jarEmp, "/api/usuarios", "POST", {
      nombre: `Cajero ${i}`,
      email: `cajero${i}@limites.test`,
      rol: "CAJERO",
      acepto_terminos: true,
    });
    assert.equal(r.status, 200, `Usuario ${i}: ${JSON.stringify(r.data)}`);
  }
  const r6 = await reqJson(env, jarEmp, "/api/usuarios", "POST", {
    nombre: "Cajero Exceso",
    email: "cajero6@limites.test",
    rol: "CAJERO",
    acepto_terminos: true,
  });
  assert.equal(r6.status, 409, JSON.stringify(r6.data));
  assert.match(String(r6.data?.error || ""), /5 usuario\(s\)/i);

  // 9) Prueba de concurrencia de inventario: 4 unidades disponibles, 12 borradores emitidos simultáneamente
  const rTasaEmp = await reqJson(env, jarEmp, "/api/config", "PUT", { tasa_bcv: "50", tasa_bcv_modo: "MANUAL" });
  assert.equal(rTasaEmp.status, 200);

  const cli = await reqJson(env, jarEmp, "/api/clientes", "POST", {
    rif_cedula: "V-12345678-0",
    nombre_apellido: "Cliente Concurrencia",
    direccion: "Barquisimeto",
  });
  assert.equal(cli.status, 200, JSON.stringify(cli.data));

  const prod = await reqJson(env, jarEmp, "/api/catalogo", "POST", {
    tipo: "PRODUCTO",
    codigo: "SKU-CONC-1",
    nombre: "Producto Escaso",
    precio_usd: "10.00",
    alicuota_iva: 16,
    controla_stock: true,
  });
  assert.equal(prod.status, 200, JSON.stringify(prod.data));

  const carga = await reqJson(env, jarEmp, "/api/existencias/carga", "POST", {
    producto_id: prod.data.id,
    cantidad: "4",
    costo_usd: "5.00",
  });
  assert.equal(carga.status, 200, JSON.stringify(carga.data));

  const borradores: number[] = [];
  for (let i = 0; i < 12; i++) {
    const d = await reqJson(env, jarEmp, "/api/documentos", "POST", {
      tipo: "FACTURA",
      cliente_id: cli.data.id,
      lineas: [{ catalogo_id: prod.data.id, descripcion: "Producto Escaso", cantidad: "1", precio_usd: "10.00", alicuota_cent: 1600 }],
    });
    assert.equal(d.status, 200, JSON.stringify(d.data));
    borradores.push(d.data.id);
  }

  const resultados = await Promise.all(
    borradores.map((id) => reqJson(env, jarEmp, `/api/documentos/${id}/emitir`, "POST", {}))
  );
  const exitos = resultados.filter((r) => r.status === 200);
  const fallos = resultados.filter((r) => r.status !== 200);
  assert.equal(exitos.length, 4, `Deben emitirse exactamente 4 facturas: ${exitos.length} OK / ${fallos.length} fail`);
  assert.equal(fallos.length, 8);

  const stockFinal = await db1
    .prepare("SELECT COALESCE(SUM(cantidad_milli), 0) AS s FROM movimientos_stock WHERE producto_id = ?")
    .bind(prod.data.id)
    .first<{ s: number }>();
  assert.equal(stockFinal?.s, 0, "El inventario final debe ser exactamente 0");
});

test("v7.0.0 (3, 4, 5, 10, 11): E2E Python válido, Art. 36, Gacetas verificadas, CHANGELOG.md y módulos divididos", () => {
  // 3) Script E2E Python compilable y con campos exactos
  const pyBin = ["python3", "python", "py"].find((cmd) => spawnSync(cmd, ["--version"], { encoding: "utf8" }).status === 0) ?? "python3";
  const pyCheck = spawnSync(pyBin, ["-m", "py_compile", "scripts/prueba_e2e_workerd_facturaya.py"], {
    encoding: "utf8",
  });
  assert.equal(pyCheck.status, 0, String(pyCheck.stderr ?? pyCheck.error?.message ?? "Error ejecutando Python"));
  const e2eSrc = fs.readFileSync(path.resolve("scripts/prueba_e2e_workerd_facturaya.py"), "utf8");
  for (const token of ["acepto_terminos", "abrir_sesion_rol", "tipo_documento", "numero_talonario", "tipo_entrega", "origen", "destino"]) {
    assert.ok(e2eSrc.includes(token), `Falta token en prueba_e2e_workerd_facturaya.py: ${token}`);
  }
  const ciYml = fs.readFileSync(path.resolve(".github/workflows/ci.yml"), "utf8");
  assert.match(ciYml, /py_compile scripts\/prueba_e2e_workerd_facturaya\.py/);

  // 4) Cero citas residuales Art. 37 y presencia de Art. 36
  for (const rel of ["public/factura.js", "public/manual.html", "public/guia-formalizacion.html", "public/guia-formalizacion.js"]) {
    const src = fs.readFileSync(path.resolve(rel), "utf8");
    assert.doesNotMatch(src, /Art\.?\s*37\b/i, `Queda Art. 37 en ${rel}`);
    assert.match(src, /Art\.?\s*36\b/i, `Falta Art. 36 en ${rel}`);
  }

  // 5) Limpieza de «por confirmar» ya verificados manteniendo pendientes de contador
  const guiaHtml = fs.readFileSync(path.resolve("public/guia-formalizacion.html"), "utf8");
  assert.match(guiaHtml, /43\.485/);
  assert.match(guiaHtml, /43\.435/);
  assert.match(guiaHtml, /42\.339/);
  assert.match(guiaHtml, /43\.484/);
  assert.match(guiaHtml, /Art\. 34 LIVA/);
  assert.match(guiaHtml, /16 códigos por confirmar con contador/i);
  assert.match(guiaHtml, /Forma 99032/i);

  // 10) CHANGELOG.md separado y enlazado desde README.md
  assert.ok(fs.existsSync(path.resolve("CHANGELOG.md")));
  const changelog = fs.readFileSync(path.resolve("CHANGELOG.md"), "utf8");
  assert.match(changelog, /v7\.0\.0/);
  assert.match(changelog, /v6\.0\.17/);
  const readme = fs.readFileSync(path.resolve("README.md"), "utf8");
  assert.match(readme, /CHANGELOG\.md/);
  assert.match(readme, /v7\.0\.0/);

  // 11) Módulos extraídos
  assert.ok(fs.existsSync(path.resolve("src/inquilinos-db.ts")));
  assert.ok(fs.existsSync(path.resolve("public/inquilinos-suscripcion.js")));
  assert.match(fs.readFileSync(path.resolve("src/inquilinos.ts"), "utf8"), /from "\.\/inquilinos-db"/);
  assert.match(fs.readFileSync(path.resolve("public/inquilinos.js"), "utf8"), /inquilinos-suscripcion\.js\?v=20270101v743/);
});
