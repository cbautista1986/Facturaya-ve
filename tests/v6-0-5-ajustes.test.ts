import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { crearBaseDatosD1 } from "./d1";
import { migrar } from "../src/migraciones";
import { asegurarTablasMultiTenant, obtenerDiagnosticoPlanCloudflare } from "../src/inquilinos";
import {
  adquirirCandadoNocturno,
  ejecutarMantenimientoNocturno,
  liberarCandadoNocturno,
  renovarCandadoNocturno,
  TTL_CANDADO_NOCTURNO_MS,
} from "../src/mantenimiento";

test("v6.0.5 (1): Archivo LICENSE restrictivo existe en la raíz y protege la autoría EXENET / FacturaYa Venezuela", () => {
  const ruta = path.resolve("LICENSE");
  assert.equal(fs.existsSync(ruta), true, "Debe existir el archivo LICENSE en la raíz");
  const contenido = fs.readFileSync(ruta, "utf8").trim();
  assert.ok(contenido.length > 40, "LICENSE no puede estar vacío");
  assert.match(contenido, /Copyright/i);
  assert.match(contenido, /EXENET\s*\/\s*FacturaYa Venezuela/i);
  assert.match(contenido, /prohibido copiarlo, modificarlo o redistribuirlo/i);
});

test("v6.0.5 (2): Guardia de campos [COMPLETAR] en legales (advierte en CI normal y falla estricto con RELEASE_LEGAL=1)", () => {
  const archivos = ["public/terminos.html", "public/privacidad.html"];
  const hallazgos: string[] = [];
  for (const rel of archivos) {
    const contenido = fs.readFileSync(path.resolve(rel), "utf8");
    const matches = contenido.match(/\[COMPLETAR[^\]]*\]/gi) || [];
    for (const m of matches) {
      hallazgos.push(`${rel}: ${m}`);
    }
  }
  const esReleaseLegal = process.env.RELEASE_LEGAL === "1";
  if (hallazgos.length > 0) {
    if (esReleaseLegal) {
      assert.equal(
        hallazgos.length,
        0,
        `RELEASE_LEGAL=1 exige completar todos los marcadores legales pendientes:\n${hallazgos.join("\n")}`
      );
    } else {
      console.warn(
        `[AVISO LEGAL] Quedan ${hallazgos.length} campo(s) [COMPLETAR] en public/terminos.html y public/privacidad.html; ejecuta RELEASE_LEGAL=1 tras completarlos.`
      );
    }
  }
  assert.ok(Array.isArray(hallazgos));
});

test("v6.0.5 (3): Candado nocturno amplía TTL a 150 s y permite renovación por lote en Workers Paid con tiempo simulado", async () => {
  assert.ok(TTL_CANDADO_NOCTURNO_MS >= 150_000, "El TTL base del candado debe ser >= 150_000 ms (150 s)");
  const rawDb = crearBaseDatosD1(":memory:");
  await migrar(rawDb);
  await asegurarTablasMultiTenant(rawDb);

  const t0 = 1_765_100_000_000;
  assert.equal(await adquirirCandadoNocturno(rawDb, "turno-A", t0, TTL_CANDADO_NOCTURNO_MS), true);

  // Un token ajeno NO puede renovar el candado
  assert.equal(await renovarCandadoNocturno(rawDb, "turno-intruso", t0 + 100_000, TTL_CANDADO_NOCTURNO_MS), false);

  // A los 100 s de ejecución (Workers Paid con latencia real), turno-A renueva expira_en por otros 150 s
  assert.equal(await renovarCandadoNocturno(rawDb, "turno-A", t0 + 100_000, TTL_CANDADO_NOCTURNO_MS), true);

  // Al minuto 2:40 (t0 + 160_000 > TTL original de 150_000), turno-B SIGUE bloqueado gracias a la renovación
  assert.equal(await adquirirCandadoNocturno(rawDb, "turno-B", t0 + 160_000, TTL_CANDADO_NOCTURNO_MS), false);

  // Solo tras vencer el TTL renovado (t0 + 100_000 + 150_000 + 1) otro turno puede tomar el candado
  assert.equal(
    await adquirirCandadoNocturno(rawDb, "turno-B", t0 + 100_000 + TTL_CANDADO_NOCTURNO_MS + 1, TTL_CANDADO_NOCTURNO_MS),
    true
  );
  await liberarCandadoNocturno(rawDb, "turno-B");

  // Verificación integrada en Workers Paid (MODO_PLAN_FREE=0, multi-empresa)
  await rawDb
    .prepare(
      `INSERT OR REPLACE INTO perfil_emisor (id, instalado, nombre_razon_social, rif, direccion_fiscal, email, tasa_bcv, tasa_bcv_fecha, medio_facturacion, tipo_contribuyente, igtf_activo)
       VALUES (1, 1, 'Paid Principal C.A.', 'J-50009001-1', 'Caracas', 'super@paid-lock.test', 52, '2026-12-08', 'APP_SENIAT', 'ORDINARIO', 0)`
    )
    .run();
  await rawDb
    .prepare(
      `INSERT OR REPLACE INTO _mt_inquilinos (codigo, tipo_db, nombre_negocio, rif, direccion, telefono, nombre_dueno, email_dueno, medio_facturacion, tipo_contribuyente, plan_usd, activo)
       VALUES ('principal', 'PRINCIPAL', 'Paid Principal C.A.', 'J-50009001-1', 'Caracas', '04120000000', 'Super', 'super@paid-lock.test', 'APP_SENIAT', 'ORDINARIO', 0, 1),
              ('emp_p1', 'PREFIJO', 'Cliente Paid Prefijo', 'J-50009002-1', 'Caracas', '04120000001', 'Dueño', 'p1@paid-lock.test', 'APP_SENIAT', 'ORDINARIO', 500, 1)`
    )
    .run();
  const resPaid = await ejecutarMantenimientoNocturno(
    rawDb,
    { DB: rawDb, MASTER_KEY: "clave-paid-lock-v605-test!!", MODO_PLAN_FREE: "0" },
    { tipo: "NOCTURNO_AUTO", hoyIso: "2026-12-08" }
  );
  assert.equal(resPaid.ok, true);
  assert.equal(resPaid.empresas_revisadas, 2);
});

test("v6.0.5 (4): Panel Súper Admin expone iteraciones PBKDF2 vigentes (Plan Free / Plan Paid / custom) y README documenta wrangler tail", async () => {
  const rawDb = crearBaseDatosD1(":memory:");
  await migrar(rawDb);
  await asegurarTablasMultiTenant(rawDb);

  const diagFree = await obtenerDiagnosticoPlanCloudflare(rawDb, { MODO_PLAN_FREE: "1" });
  assert.equal(diagFree.pbkdf2_iteraciones, 50_000);
  assert.equal(diagFree.pbkdf2_plan, "Plan Free");

  const diagCustom = await obtenerDiagnosticoPlanCloudflare(rawDb, { MODO_PLAN_FREE: "1", PBKDF2_ITERACIONES: "35000" });
  assert.equal(diagCustom.pbkdf2_iteraciones, 35_000);
  assert.equal(diagCustom.pbkdf2_plan, "Plan Free");

  const diagPaid = await obtenerDiagnosticoPlanCloudflare(rawDb, { MODO_PLAN_FREE: "0" });
  assert.equal(diagPaid.pbkdf2_iteraciones, 100_000);
  assert.equal(diagPaid.pbkdf2_plan, "Plan Paid");

  const inqJs = fs.readFileSync(path.resolve("public/inquilinos.js"), "utf8");
  assert.match(inqJs, /Iteraciones PBKDF2 vigentes:/);

  const readme = fs.readFileSync(path.resolve("README.md"), "utf8");
  assert.match(readme, /npx wrangler tail --format json/);
  assert.match(readme, /PBKDF2_ITERACIONES/);
  assert.match(readme, /30000|30\.000/);
  assert.match(readme, /RELEASE_LEGAL=1/);
});

test("v6.0.5 (5): Informes en Plan Free muestran Primera/Segunda quincena tras HTTP 400 y repiten consulta al hacer clic", async () => {
  const tablaMod = await import("../public/informe-tabla.js");
  assert.equal(tablaMod.esErrorRangoExcedidoInforme({ status: 400, message: "Este periodo supera el límite de 400 documentos" }), true);
  assert.equal(tablaMod.esErrorRangoExcedidoInforme({ status: 400, message: "Las fechas deben tener la forma AAAA-MM-DD." }), false);
  assert.equal(tablaMod.esErrorRangoExcedidoInforme({ status: 500, message: "Error interno del servidor" }), false);
  const qs = tablaMod.quincenasDePeriodo("2026-11-01", "2026-11-30", "2026-12-08");
  assert.deepEqual(qs, {
    mes: "2026-11",
    q1: { desde: "2026-11-01", hasta: "2026-11-15" },
    q2: { desde: "2026-11-16", hasta: "2026-11-30" },
    segundaDisponible: true,
  });

  // Simular DOM mínimo + fetch HTTP 400 para ejercitar el flujo real de public/informes.js
  type FakeEl = {
    id: string;
    value: string;
    hidden: boolean;
    disabled: boolean;
    dataset: Record<string, string>;
    listeners: Record<string, ((ev?: unknown) => void)[]>;
    classList: { toggle: (_c: string, _on?: boolean) => void };
    addEventListener: (ev: string, fn: (ev?: unknown) => void) => void;
    setAttribute: (_k: string, _v: string) => void;
    click: () => void;
  };
  const crearEl = (id = "", dataset: Record<string, string> = {}): FakeEl => {
    const el: FakeEl = {
      id,
      value: "",
      hidden: false,
      disabled: false,
      dataset,
      listeners: {},
      classList: { toggle: () => {} },
      addEventListener(ev, fn) {
        (this.listeners[ev] ||= []).push(fn);
      },
      setAttribute() {},
      click() {
        for (const fn of this.listeners.click || []) fn({ preventDefault() {} });
      },
    };
    return el;
  };

  let elementos = new Map<string, FakeEl>();
  let presets: FakeEl[] = [];
  let htmlResultado = "";

  const appEl = {
    _html: "",
    get innerHTML() {
      return this._html;
    },
    set innerHTML(v: string) {
      this._html = v;
      elementos = new Map();
      presets = [];
      for (const id of ["atras", "chips", "rango", "desde", "hasta", "resultado", "exportar", "csv", "pdf"]) {
        if (v.includes(`id="${id}"`)) elementos.set(id, crearEl(id));
      }
      if (elementos.has("resultado")) {
        const resProxy = {
          ...crearEl("resultado"),
          get innerHTML() {
            return htmlResultado;
          },
          set innerHTML(rv: string) {
            htmlResultado = rv;
            for (const qId of ["btn-q1", "btn-q2"]) {
              if (rv.includes(`id="${qId}"`)) elementos.set(qId, crearEl(qId));
            }
          },
        };
        elementos.set("resultado", resProxy as unknown as FakeEl);
      }
      for (const m of v.matchAll(/data-preset="([^"]+)"/g)) {
        presets.push(crearEl("", { preset: m[1] }));
      }
    },
    querySelector(sel: string) {
      if (sel.startsWith("#")) return elementos.get(sel.slice(1)) || null;
      if (sel === "#rango .error") return crearEl("err");
      return null;
    },
    querySelectorAll(sel: string) {
      if (sel === "[data-preset]") return presets;
      return [];
    },
  };

  const llamadasFetch: string[] = [];
  const origWin = (globalThis as Record<string, unknown>).window;
  const origWinClass = (globalThis as Record<string, unknown>).Window;
  const origDoc = (globalThis as Record<string, unknown>).document;
  const origNav = (globalThis as Record<string, unknown>).navigator;
  const origLoc = (globalThis as Record<string, unknown>).location;
  const origFetch = globalThis.fetch;

  (globalThis as Record<string, unknown>).window = { dispatchEvent: () => true };
  (globalThis as Record<string, unknown>).Window = function WindowMock() {};
  (globalThis as Record<string, unknown>).document = {
    getElementById: (id: string) => (id === "app" ? appEl : crearEl(id)),
    addEventListener: () => {},
  };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine: true } });
  (globalThis as Record<string, unknown>).location = { hash: "#/informes/ventas" };

  globalThis.fetch = (async (url: string | URL) => {
    const u = String(url);
    llamadasFetch.push(u);
    if (llamadasFetch.length === 1 || llamadasFetch.length === 3) {
      return new Response(
        JSON.stringify({
          error: "Este periodo supera el límite de 400 documentos en Plan Free. Acorta el rango de fechas (por ejemplo, por quincena o semana).",
        }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(
      JSON.stringify({
        ok: true,
        hay_mas: false,
        desde: "2026-11-01",
        hasta: "2026-11-15",
        modo: "REAL",
        alicuotas: [],
        filas: [],
        n_vigentes: 0,
        n_anuladas: 0,
        n_notas_credito: 0,
        n_notas_debito: 0,
        total_bs: 0,
        total_usd: 0,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }) as typeof fetch;

  try {
    const { vistaInformes } = await import(`../public/informes.js?test=${Date.now()}`);
    await vistaInformes(
      { modo_plan_free: true, negocio: { tipo_contribuyente: "ORDINARIO" }, permisos: ["ver", "admin"] },
      "ventas"
    );

    assert.equal(llamadasFetch.length, 1);
    assert.match(htmlResultado, /id="btn-q1"/);
    assert.match(htmlResultado, /id="btn-q2"/);
    assert.match(htmlResultado, /Primera quincena/);
    assert.match(htmlResultado, /Segunda quincena/);

    // Clic en "Primera quincena" repite la consulta con rango 01..15
    elementos.get("btn-q1")?.click();
    await new Promise((r) => setTimeout(r, 25));

    assert.equal(llamadasFetch.length, 2);
    assert.match(llamadasFetch[1], /desde=\d{4}-\d{2}-01&hasta=\d{4}-\d{2}-(0\d|1[0-5])/);
    assert.match(htmlResultado, /Facturas emitidas|Sin datos en este periodo/i);

    // Cambiar a preset "anterior" (mes pasado completo) -> HTTP 400 -> clic en "Segunda quincena" (16..fin)
    const chipAnterior = presets.find((p) => p.dataset.preset === "anterior");
    assert.ok(chipAnterior, "Debe existir chip Mes anterior");
    chipAnterior!.click();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(llamadasFetch.length, 3);
    assert.match(htmlResultado, /id="btn-q2"/);

    elementos.get("btn-q2")?.click();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(llamadasFetch.length, 4);
    assert.match(llamadasFetch[3], /desde=\d{4}-\d{2}-16&hasta=\d{4}-\d{2}-(2[89]|3[01])/);
    assert.match(htmlResultado, /Facturas emitidas|Sin datos en este periodo/i);
  } finally {
    (globalThis as Record<string, unknown>).window = origWin;
    (globalThis as Record<string, unknown>).Window = origWinClass;
    (globalThis as Record<string, unknown>).document = origDoc;
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: origNav });
    (globalThis as Record<string, unknown>).location = origLoc;
    globalThis.fetch = origFetch;
  }
});
