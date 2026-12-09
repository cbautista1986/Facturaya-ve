import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import app from "../src/index";
import { crearBaseDatosD1 } from "./d1";
import { migrar } from "../src/migraciones";
import { PROVEEDOR_CG, PROVEEDOR_GENERICO, PROVEEDOR_TFHKA } from "../src/imprenta-cg";
import { validarCoherenciaAmbienteUrlImprenta } from "../src/rutas/sistema";
import {
  FECHA_VIGENCIA_SNAT_2026_00093,
  NORMATIVA_FACTURACION_ACTUAL,
  NORMATIVA_FACTURACION_TRANSICION,
  resolverProvidenciaFacturacionVigente,
} from "../src/reglas-fiscales";

const CLAVE_TEST = "ClaveProdImprentaTest2026!";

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

async function prepararNegocio() {
  const db = crearBaseDatosD1(":memory:");
  await migrar(db);
  const env = {
    DB: db,
    MASTER_KEY: "llave_maestra_sintetica_pruebas_v606_produccion_imprentas",
    SUPER_ADMIN_EMAIL: "admin-v606@ejemplo.invalid",
  };
  const jar: Record<string, string> = {};
  const inst = await reqJson(env, jar, "/api/instalar", "POST", {
    nombre: "Comercial Demo Prueba C.A.",
    rif: "J-50000099-1",
    direccion: "Av. Principal Prueba, Caracas",
    telefono: "04145550000",
    email: "admin-v606@ejemplo.invalid",
    tipo_contribuyente: "ORDINARIO",
    medio_facturacion: "IMPRENTA_DIGITAL",
    clave: CLAVE_TEST,
  });
  assert.equal(inst.status, 200);
  return { db, env, jar };
}

test("v6.0.6 (1): Candado estricto ambiente<->URL impide mezclar Producción y Demo/Calidad en CG y TFHKA", () => {
  // TFHKA
  assert.equal(validarCoherenciaAmbienteUrlImprenta(PROVEEDOR_TFHKA, "PRODUCCION", "https://emisionv2.thefactoryhka.com.ve/").ok, true);
  assert.equal(validarCoherenciaAmbienteUrlImprenta(PROVEEDOR_TFHKA, "PRUEBAS", "https://demoemisionv2.thefactoryhka.com.ve/").ok, true);
  const tfProdConDemo = validarCoherenciaAmbienteUrlImprenta(PROVEEDOR_TFHKA, "PRODUCCION", "https://demoemisionv2.thefactoryhka.com.ve/");
  assert.equal(tfProdConDemo.ok, false);
  const tfPruebasConProd = validarCoherenciaAmbienteUrlImprenta(PROVEEDOR_TFHKA, "PRUEBAS", "https://emisionv2.thefactoryhka.com.ve/");
  assert.equal(tfPruebasConProd.ok, false);

  // CG La Imprenta Digital
  assert.equal(validarCoherenciaAmbienteUrlImprenta(PROVEEDOR_CG, "PRODUCCION", "https://produccion.cgimprenta.digital/").ok, true);
  assert.equal(validarCoherenciaAmbienteUrlImprenta(PROVEEDOR_CG, "PRUEBAS", "https://calidad.cgimprenta.digital/").ok, true);
  const cgProdConCalidad = validarCoherenciaAmbienteUrlImprenta(PROVEEDOR_CG, "PRODUCCION", "https://calidad.cgimprenta.digital/");
  assert.equal(cgProdConCalidad.ok, false);
  const cgPruebasConProd = validarCoherenciaAmbienteUrlImprenta(PROVEEDOR_CG, "PRUEBAS", "https://produccion.cgimprenta.digital/");
  assert.equal(cgPruebasConProd.ok, false);

  // Genérico no restringe URLs custom HTTPS
  assert.equal(validarCoherenciaAmbienteUrlImprenta(PROVEEDOR_GENERICO, "PRODUCCION", "https://api.miimprenta.invalid/").ok, true);
});

test("v6.0.6 (2): POST /api/sistema/imprenta bloquea HTTP 400 cruces de ambiente y acepta Producción real de CG y TFHKA", async () => {
  const { env, jar } = await prepararNegocio();

  // Rechazar TFHKA Producción con URL Demo
  const errTf1 = await reqJson(env, jar, "/api/sistema/imprenta", "POST", {
    proveedor_tipo: "THE_FACTORY_HKA",
    url: "https://demoemisionv2.thefactoryhka.com.ve/",
    usuario: "usuario_sintetico",
    clave: "clave_sintetica_tfhka",
    ambiente: "PRODUCCION",
    password: CLAVE_TEST,
    confirmo: true,
  });
  assert.equal(errTf1.status, 400);

  // Rechazar TFHKA Pruebas con URL Producción
  const errTf2 = await reqJson(env, jar, "/api/sistema/imprenta", "POST", {
    proveedor_tipo: "THE_FACTORY_HKA",
    url: "https://emisionv2.thefactoryhka.com.ve/",
    usuario: "usuario_sintetico",
    clave: "clave_sintetica_tfhka",
    ambiente: "PRUEBAS",
    password: CLAVE_TEST,
    confirmo: true,
  });
  assert.equal(errTf2.status, 400);

  // Rechazar CG Producción con URL Calidad
  const errCg1 = await reqJson(env, jar, "/api/sistema/imprenta", "POST", {
    proveedor_tipo: "CG_IMPRENTA",
    url: "https://calidad.cgimprenta.digital/",
    usuario: "usuario_cg@ejemplo.invalid",
    clave: "clave_sintetica_cg",
    ambiente: "PRODUCCION",
    password: CLAVE_TEST,
    confirmo: true,
  });
  assert.equal(errCg1.status, 400);

  // Aceptar TFHKA Producción válida
  const okTfProd = await reqJson(env, jar, "/api/sistema/imprenta", "POST", {
    proveedor_tipo: "THE_FACTORY_HKA",
    url: "https://emisionv2.thefactoryhka.com.ve/",
    usuario: "usuario_tfhka_prod",
    clave: "clave_prod_tfhka",
    ambiente: "PRODUCCION",
    password: CLAVE_TEST,
    confirmo: true,
  });
  assert.equal(okTfProd.status, 200);
  assert.equal(okTfProd.data.ambiente, "PRODUCCION");
  assert.equal(okTfProd.data.url, "https://emisionv2.thefactoryhka.com.ve/");

  // Aceptar CG Producción válida
  const okCgProd = await reqJson(env, jar, "/api/sistema/imprenta", "POST", {
    proveedor_tipo: "CG_IMPRENTA",
    url: "https://produccion.cgimprenta.digital/",
    usuario: "usuario_cg_prod@ejemplo.invalid",
    clave: "clave_prod_cg",
    ambiente: "PRODUCCION",
    serie: "A",
    password: CLAVE_TEST,
    confirmo: true,
  });
  assert.equal(okCgProd.status, 200);
  assert.equal(okCgProd.data.ambiente, "PRODUCCION");
  assert.equal(okCgProd.data.url, "https://produccion.cgimprenta.digital/");
});

test("v6.0.6 (3): Fecha de vigencia SNAT/2026/00093 configurable en BD + /api/estado y /api/sistema/medio dinámicos", async () => {
  const pDef = resolverProvidenciaFacturacionVigente("2026-12-08", "SNAT/2026/00093", "fecha-invalida");
  assert.equal(pDef.fecha_entrada_vigor, FECHA_VIGENCIA_SNAT_2026_00093);
  assert.equal(pDef.codigo, NORMATIVA_FACTURACION_TRANSICION);
  assert.equal(pDef.en_transicion, true);

  const pCustom = resolverProvidenciaFacturacionVigente("2026-12-08", "SNAT/2026/00093", "2026-12-01");
  assert.equal(pCustom.fecha_entrada_vigor, "2026-12-01");
  assert.equal(pCustom.codigo, NORMATIVA_FACTURACION_ACTUAL);
  assert.equal(pCustom.en_transicion, false);

  const { db, env, jar } = await prepararNegocio();
  const medAntes = await reqJson(env, jar, "/api/sistema/medio");
  assert.equal(medAntes.status, 200);
  assert.ok(medAntes.data.providencia_vigente);
  assert.equal(medAntes.data.providencia_vigente.fecha_entrada_vigor, "2027-04-19");

  // Simular fecha de entrada en vigor adelantada por parámetro fiscal en BD
  await db
    .prepare(
      `INSERT INTO parametros_fiscales (clave, vigente_desde, valor, nota)
       VALUES ('providencia_facturacion_entrada_vigor', '2026-01-01', '2026-01-01', 'Prueba corte configurable')`
    )
    .run();

  const estDespues = await reqJson(env, jar, "/api/estado");
  assert.equal(estDespues.status, 200);
  assert.equal(estDespues.data.providencia_vigente.codigo, "SNAT/2026/00093");
  assert.equal(estDespues.data.providencia_vigente.en_transicion, false);

  const medDespues = await reqJson(env, jar, "/api/sistema/medio");
  assert.equal(medDespues.status, 200);
  assert.equal(medDespues.data.providencia_vigente.codigo, "SNAT/2026/00093");
});

test("v6.0.6 (4): UI medio.js y app.js usan etiquetas dinámicas, avisos SNAT/2026/00093 y sin afirmaciones SLA infladas", async () => {
  const medioSrc = fs.readFileSync(path.resolve("public/medio.js"), "utf8");
  const appSrc = fs.readFileSync(path.resolve("public/app.js"), "utf8");
  const pdfSrc = fs.readFileSync(path.resolve("public/pdf.js"), "utf8");

  // Avisos preventivos SNAT/2026/00093 en medio.js
  assert.match(medioSrc, /Gerencia Regional de Tributos Internos/);
  assert.match(medioSrc, /talonarios físicos de contingencia/i);
  assert.match(medioSrc, /Checklist de Producción/);
  assert.match(medioSrc, /etiquetaProvidencia/);
  assert.doesNotMatch(medioSrc, /export const NOMBRE_MEDIO = \{[^}]*SNAT\/2024\/000102/);

  // app.js portada sin "Integración certificada" ni ">90% cumplimiento de SLA"
  assert.doesNotMatch(appSrc, /Integración certificada con Imprenta Digital/);
  assert.doesNotMatch(appSrc, /cumplimiento de SLA/);
  assert.match(appSrc, /etiquetaProvidencia/);

  // pdf.js cambia pie de página según fecha de corte configurable
  assert.match(pdfSrc, /providencia_entrada_vigor/);
  assert.match(pdfSrc, /pieReciboProv/);
});
