import test from "node:test";
import assert from "node:assert/strict";
import { crearBaseDatosD1 } from "./d1";
import { migrar } from "../src/migraciones";
import { asegurarTablasMultiTenant } from "../src/inquilinos";
import { ejecutarMantenimientoNocturno } from "../src/mantenimiento";

const ACTIVO = process.env.RUN_PRESUPUESTO_GRATIS === "1";

function crearMedidorGlobal() {
  let consultas = 0;
  const envolver = (db: D1Database): D1Database => {
    const envolverStmt = (st: D1PreparedStatement): D1PreparedStatement => {
      const wrapped: D1PreparedStatement & { __rawStmt?: D1PreparedStatement } = {
        bind(...vals: unknown[]) {
          return envolverStmt(st.bind(...vals));
        },
        first<T = Record<string, unknown>>(colName?: string) {
          consultas++;
          return st.first<T>(colName);
        },
        all<T = Record<string, unknown>>() {
          consultas++;
          return st.all<T>();
        },
        run() {
          consultas++;
          return st.run();
        },
      };
      wrapped.__rawStmt = st;
      return wrapped;
    };
    return {
      prepare(q: string) {
        return envolverStmt(db.prepare(q));
      },
      batch<T = Record<string, unknown>>(stmts: D1PreparedStatement[]) {
        consultas++;
        const unwrapped = stmts.map((s) => (s as D1PreparedStatement & { __rawStmt?: D1PreparedStatement }).__rawStmt ?? s);
        return db.batch<T>(unwrapped);
      },
    };
  };
  return {
    envolver,
    leer: () => consultas,
    reiniciar: () => {
      consultas = 0;
    },
  };
}

function crearR2Memoria() {
  const objetos = new Map<string, { data: Uint8Array; uploaded: Date }>();
  return {
    objetos,
    async put(key: string, value: ArrayBuffer | Uint8Array | string | ReadableStream<Uint8Array>) {
      let bytes: Uint8Array;
      if (typeof value === "string") bytes = new TextEncoder().encode(value);
      else if (value instanceof Uint8Array) bytes = value;
      else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value);
      else {
        const reader = value.getReader();
        const chunks: Uint8Array[] = [];
        while (true) {
          const { done, value: ch } = await reader.read();
          if (done) break;
          if (ch) chunks.push(ch);
        }
        const total = chunks.reduce((a, b) => a + b.length, 0);
        bytes = new Uint8Array(total);
        let off = 0;
        for (const c of chunks) {
          bytes.set(c, off);
          off += c.length;
        }
      }
      objetos.set(key, { data: bytes, uploaded: new Date() });
      return { key, size: bytes.length, uploaded: new Date() };
    },
    async get(key: string) {
      const o = objetos.get(key);
      if (!o) return null;
      return {
        key,
        size: o.data.length,
        uploaded: o.uploaded,
        async arrayBuffer() {
          return o.data.slice().buffer;
        },
        async text() {
          return new TextDecoder().decode(o.data);
        },
      };
    },
    async list(opts?: { prefix?: string }) {
      const pref = opts?.prefix || "";
      return {
        objects: Array.from(objetos.entries())
          .filter(([k]) => k.startsWith(pref))
          .map(([key, v]) => ({ key, size: v.data.length, uploaded: v.uploaded })),
        truncated: false,
      };
    },
    async delete(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) objetos.delete(k);
    },
  };
}

test(
  "Benchmark Plan Free (2): Noche completa de cron por fases (5 empresas + día 1 + R2 mensual + cierre) con < 50 consultas D1 en CADA turno",
  { skip: !ACTIVO },
  async () => {
    const medidor = crearMedidorGlobal();
    const rawBase = crearBaseDatosD1(":memory:");
    await migrar(rawBase);
    await asegurarTablasMultiTenant(rawBase);
    await rawBase
      .prepare(
        `INSERT OR REPLACE INTO perfil_emisor (id, instalado, nombre_razon_social, rif, direccion_fiscal, email, tasa_bcv, tasa_bcv_fecha, medio_facturacion, tipo_contribuyente, igtf_activo)
         VALUES (1, 1, 'Principal Cron C.A.', 'J-50003000-1', 'Caracas', 'super@cron.test', 52, '2026-12-01', 'APP_SENIAT', 'ORDINARIO', 0)`
      )
      .run();
    await rawBase
      .prepare(
        `INSERT INTO usuarios (id, nombre, email, password_hash, rol, activo)
         VALUES (1, 'Super', 'super@cron.test', 'pbkdf2p$50000$aa$bb', 'SUPER_ADMIN', 1)`
      )
      .run();
    await rawBase
      .prepare(
        `INSERT OR REPLACE INTO _mt_inquilinos (codigo, tipo_db, nombre_negocio, rif, direccion, telefono, nombre_dueno, email_dueno, medio_facturacion, tipo_contribuyente, plan_usd, activo)
         VALUES ('principal', 'PRINCIPAL', 'Principal Cron C.A.', 'J-50003000-1', 'Caracas', '04120000000', 'Super', 'super@cron.test', 'APP_SENIAT', 'ORDINARIO', 0, 1)`
      )
      .run();

    const r2 = crearR2Memoria();
    const rawDb = medidor.envolver(rawBase);
    const env: Record<string, unknown> = {
      DB: rawDb,
      RESPALDOS_R2: r2,
      MASTER_KEY: "clave-maestra-noche-cron-free-v603!!",
      SUPER_ADMIN_EMAIL: "super@cron.test",
      MODO_PLAN_FREE: "1",
    };

    for (let i = 1; i <= 4; i++) {
      const cliBase = crearBaseDatosD1(":memory:");
      await migrar(cliBase);
      await cliBase
        .prepare(
          `INSERT OR REPLACE INTO perfil_emisor (id, instalado, nombre_razon_social, rif, direccion_fiscal, email, tasa_bcv, tasa_bcv_fecha, medio_facturacion, tipo_contribuyente, igtf_activo)
           VALUES (1, 1, ?, ?, 'Caracas', ?, 52, '2026-12-01', 'APP_SENIAT', 'ORDINARIO', 0)`
        )
        .bind(`Empresa Cron ${i}`, `J-5000300${i}-1`, `cli${i}@cron.test`)
        .run();
      env[`DB_${i}`] = medidor.envolver(cliBase);
      await rawBase
        .prepare(
          `INSERT INTO _mt_inquilinos (codigo, tipo_db, nombre_negocio, rif, direccion, telefono, nombre_dueno, email_dueno, medio_facturacion, tipo_contribuyente, plan_usd, fecha_alta, cobro_auto_dia1, activo)
           VALUES (?, 'BINDING', ?, ?, 'Caracas', '04120000000', 'Dueño', ?, 'APP_SENIAT', 'ORDINARIO', 500, '2026-11-01', 1, 1)`
        )
        .bind(`DB_${i}`, `Empresa Cron ${i}`, `J-5000300${i}-1`, `cli${i}@cron.test`)
        .run();
    }

    const fetchOrig = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input);
      if (u.includes("bcv.org.ve")) return new Response("offline", { status: 503 });
      if (u.includes("dolarapi.com")) {
        return new Response(JSON.stringify({ promedio: 52.5, fechaActualizacion: "2026-12-01T06:00:00.000Z" }), { status: 200 });
      }
      return fetchOrig(input, init);
    }) as typeof fetch;

    try {
      let turnos = 0;
      let completado = false;
      const maxPorTurno: number[] = [];
      for (let t = 1; t <= 20; t++) {
        medidor.reiniciar();
        const res = await ejecutarMantenimientoNocturno(rawDb, env, {
          tipo: "NOCTURNO_AUTO",
          hoyIso: "2026-12-01",
        });
        const q = medidor.leer();
        turnos++;
        maxPorTurno.push(q);
        assert.ok(q < 50, `Turno ${t} excedió 50 consultas D1: ${q}`);
        if (!res.lote_parcial) {
          completado = true;
          break;
        }
      }
      assert.equal(completado, true, `La jornada nocturna debía completar en <= 20 turnos (usados: ${turnos})`);
      assert.ok(r2.objetos.size >= 5, `Debía generar respaldos R2 para las 5 empresas (actual: ${r2.objetos.size})`);

      // Turno adicional inactivo el mismo día: salida inmediata <= 6 consultas D1
      medidor.reiniciar();
      const idle = await ejecutarMantenimientoNocturno(rawDb, env, {
        tipo: "NOCTURNO_AUTO",
        hoyIso: "2026-12-01",
      });
      assert.equal(idle.omitido_ya_completado, true);
      assert.ok(medidor.leer() <= 6, `Turno inactivo excedió 6 consultas D1: ${medidor.leer()}`);
    } finally {
      globalThis.fetch = fetchOrig;
    }
  }
);
