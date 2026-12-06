import test from "node:test";
import assert from "node:assert/strict";
import app from "../src/index";
import { crearBaseDatosD1 } from "./d1";

const ACTIVO = process.env.RUN_PRESUPUESTO_GRATIS === "1";

function envolverContadorD1(db: D1Database) {
  let consultas = 0;
  const sqls: string[] = [];
  const envolverStmt = (st: D1PreparedStatement, sql: string): D1PreparedStatement => ({
    bind(...vals: unknown[]) {
      return envolverStmt(st.bind(...vals), sql);
    },
    first<T = Record<string, unknown>>(colName?: string) {
      consultas++;
      sqls.push(sql.slice(0, 80));
      return st.first<T>(colName);
    },
    all<T = Record<string, unknown>>() {
      consultas++;
      sqls.push(sql.slice(0, 80));
      return st.all<T>();
    },
    run() {
      consultas++;
      sqls.push(sql.slice(0, 80));
      return st.run();
    },
  });
  const proxy: D1Database = {
    prepare(query: string) {
      return envolverStmt(db.prepare(query), query);
    },
    batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]) {
      consultas += statements.length;
      sqls.push(`[batch:${statements.length}]`);
      return db.batch<T>(statements);
    },
  };
  return {
    db: proxy,
    leer: () => ({ consultas, sqls: [...sqls] }),
    reiniciar: () => {
      consultas = 0;
      sqls.length = 0;
    },
  };
}

async function reqApi(
  env: Record<string, unknown>,
  ruta: string,
  opts: { method?: string; body?: unknown; cookie?: string } = {}
) {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.cookie) headers["Cookie"] = opts.cookie;
  const req = new Request(`https://facturayave.test${ruta}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const res = await app.fetch(req, env as any);
  const cookies =
    typeof (res.headers as any).getSetCookie === "function"
      ? ((res.headers as any).getSetCookie() as string[])
      : [res.headers.get("set-cookie") || ""].filter(Boolean);
  const pares = cookies
    .map((s) => s.split(";")[0]?.trim())
    .filter((s) => Boolean(s && (s.startsWith("sid=") || s.startsWith("inq="))));
  const json = await res.json().catch(() => null);
  return { status: res.status, json, cookie: pares.join("; ") };
}

test(
  "Benchmark Plan Free (1): Rutas calientes (/estado, /documentos, /pagos/*, /informes/*) operan bajo < 50 consultas D1",
  { skip: !ACTIVO },
  async () => {
    const base = crearBaseDatosD1(":memory:");
    const medidor = envolverContadorD1(base);
    const email = "bench@facturayave.test";
    const env: Record<string, unknown> = {
      DB: medidor.db,
      MASTER_KEY: "clave-benchmark-plan-free-v603!!",
      SUPER_ADMIN_EMAIL: email,
      MODO_PLAN_FREE: "1",
    };

    const inst = await reqApi(env, "/api/instalar", {
      method: "POST",
      body: {
        nombre: "Benchmark Plan Free C.A.",
        rif: "J-50002001-1",
        direccion: "Caracas",
        telefono: "04120000002",
        email,
        clave: "BenchPassword!2026",
        tipo_contribuyente: "ORDINARIO",
        medio_facturacion: "APP_SENIAT",
      },
    });
    assert.equal(inst.status, 200);
    const cookie = inst.cookie;

    // Sembrar tasa BCV y 20 facturas para probar consultas reales
    await base
      .prepare(`UPDATE perfil_emisor SET tasa_bcv = 52, tasa_bcv_fecha = '2026-12-05' WHERE id = 1`)
      .run();
    await base
      .prepare(`INSERT INTO clientes (id, rif_cedula, nombre_apellido, direccion) VALUES (1, 'V-12345678', 'Cliente Bench', 'Caracas')`)
      .run();
    for (let i = 1; i <= 20; i++) {
      await base
        .prepare(
          `INSERT INTO documentos (id, modo, tipo, numero, estado, cliente_id, cliente_nombre, cliente_rif, fecha_emision, tasa_e8, subtotal_usd, subtotal_bs, iva_usd, iva_bs, total_usd, total_bs, creado_por)
           VALUES (?, 'REAL', 'FACTURA', ?, 'EMITIDO', 1, 'Cliente Bench', 'V-12345678', '2026-12-04', 5200000000, 1000, 52000, 160, 8320, 1160, 60320, 1)`
        )
        .bind(i, i)
        .run();
    }

    const rutas = [
      "/api/estado",
      "/api/documentos?tipo=FACTURA&limite=25",
      "/api/pagos/por-cobrar?pagina=1&limite=25",
      "/api/pagos/resumen",
      "/api/informes/ventas?desde=2026-11-01&hasta=2026-12-06",
      "/api/informes/compras?desde=2026-11-01&hasta=2026-12-06",
      "/api/informes/resumen-iva?desde=2026-01-01&hasta=2026-12-31",
    ];

    for (const r of rutas) {
      medidor.reiniciar();
      const t0 = performance.now();
      const resp = await reqApi(env, r, { cookie });
      const dt = performance.now() - t0;
      const { consultas, sqls } = medidor.leer();
      assert.equal(resp.status, 200, `${r} devolvió ${resp.status}`);
      assert.ok(
        consultas < 50,
        `${r} excedió presupuesto D1 Free (< 50 consultas): ${consultas} (${JSON.stringify(sqls)})`
      );
      assert.ok(dt < 500, `${r} tardó demasiado en local: ${dt.toFixed(1)}ms`);
    }
  }
);
