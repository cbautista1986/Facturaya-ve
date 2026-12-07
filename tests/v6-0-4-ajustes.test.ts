import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { crearBaseDatosD1 } from "./d1";
import { migrar } from "../src/migraciones";
import { asegurarTablasMultiTenant } from "../src/inquilinos";
import {
  adquirirCandadoNocturno,
  CRON_MANTENIMIENTO_NOCTURNO,
  ejecutarMantenimientoNocturno,
  esCronMantenimientoNocturno,
  liberarCandadoNocturno,
  TTL_CANDADO_NOCTURNO_MS,
} from "../src/mantenimiento";
import { ejecutarCobroAutomaticoDia1, MAX_COBROS_SAAS_POR_TURNO_PAID } from "../src/suscripciones";

test("v6.0.4 (1): wrangler.toml elimina solapamiento de cron 2:00 AM VET manteniendo compatibilidad retroactiva", () => {
  const wrangler = fs.readFileSync(path.resolve("wrangler.toml"), "utf8");
  const mCrons = wrangler.match(/crons\s*=\s*\[([^\]]+)\]/);
  assert.ok(mCrons, "Debe definir crons en [triggers]");
  const crons = [...mCrons![1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(crons.includes("*/2 6-7 * * *"), "Debe incluir la ventana nocturna única */2 6-7 * * *");
  assert.ok(crons.includes("0 12,17,22 * * *"), "Debe incluir el cron diurno ultraliviano");
  assert.equal(crons.includes("0 6 * * *"), false, "No debe duplicar 0 6 * * * (solapaba exactamente a las 6:00 UTC con */2 6-7 * * *)");
  assert.ok(crons.length <= 5, "Debe respetar el límite máximo de 5 crons de Cloudflare Plan Free");
  assert.equal(CRON_MANTENIMIENTO_NOCTURNO, "*/2 6-7 * * *");
  // Compatibilidad retroactiva para invocaciones o pruebas legadas con "0 6 * * *"
  assert.equal(esCronMantenimientoNocturno("0 6 * * *"), true);
  assert.equal(esCronMantenimientoNocturno("*/2 6-7 * * *"), true);
  assert.equal(esCronMantenimientoNocturno("0 12,17,22 * * *"), false);
});

test("v6.0.4 (2): Candado exclusivo atómico de mantenimiento nocturno bloquea solapamientos, respeta TTL y evita R2 duplicados", async () => {
  const rawDb = crearBaseDatosD1(":memory:");
  await migrar(rawDb);
  await asegurarTablasMultiTenant(rawDb);

  const t0 = 1_765_000_000_000;
  // 1) Adquisición exclusiva, rechazo concurrente, no-liberación por token ajeno y expiración por TTL
  assert.equal(await adquirirCandadoNocturno(rawDb, "turno-A", t0, TTL_CANDADO_NOCTURNO_MS), true);
  assert.equal(await adquirirCandadoNocturno(rawDb, "turno-B", t0 + 10_000, TTL_CANDADO_NOCTURNO_MS), false);
  await liberarCandadoNocturno(rawDb, "token-ajeno");
  assert.equal(await adquirirCandadoNocturno(rawDb, "turno-B", t0 + 20_000, TTL_CANDADO_NOCTURNO_MS), false);
  // Al vencer TTL, otro turno puede recuperar el candado automáticamente
  assert.equal(await adquirirCandadoNocturno(rawDb, "turno-C", t0 + TTL_CANDADO_NOCTURNO_MS + 1, TTL_CANDADO_NOCTURNO_MS), true);
  await liberarCandadoNocturno(rawDb, "turno-C");

  // 2) Simular turno ya en curso: ejecutarMantenimientoNocturno debe salir de inmediato sin escribir en R2
  await rawDb
    .prepare(
      `INSERT OR REPLACE INTO perfil_emisor (id, instalado, nombre_razon_social, rif, direccion_fiscal, email, tasa_bcv, tasa_bcv_fecha, medio_facturacion, tipo_contribuyente, igtf_activo)
       VALUES (1, 1, 'Principal Lock C.A.', 'J-50007001-1', 'Caracas', 'super@lock.test', 52, '2026-12-07', 'APP_SENIAT', 'ORDINARIO', 0)`
    )
    .run();
  await rawDb
    .prepare(
      `INSERT OR REPLACE INTO _mt_inquilinos (codigo, tipo_db, nombre_negocio, rif, direccion, telefono, nombre_dueno, email_dueno, medio_facturacion, tipo_contribuyente, plan_usd, activo)
       VALUES ('principal', 'PRINCIPAL', 'Principal Lock C.A.', 'J-50007001-1', 'Caracas', '04120000000', 'Super', 'super@lock.test', 'APP_SENIAT', 'ORDINARIO', 0, 1)`
    )
    .run();

  let r2Puts = 0;
  const r2Mock = {
    async put() {
      r2Puts++;
      return { key: "k", size: 1, uploaded: new Date() };
    },
    async get() {
      return null;
    },
    async list() {
      return { objects: [], truncated: false };
    },
    async delete() {},
  };

  assert.equal(await adquirirCandadoNocturno(rawDb, "turno-en-curso", Date.now(), 60_000), true);
  const resSolapado = await ejecutarMantenimientoNocturno(
    rawDb,
    { DB: rawDb, RESPALDOS_R2: r2Mock, MASTER_KEY: "clave-candado-v604-segura!!", MODO_PLAN_FREE: "1" },
    { tipo: "NOCTURNO_AUTO", hoyIso: "2026-12-07" }
  );
  assert.equal(resSolapado.ok, true);
  assert.equal(resSolapado.omitido_en_curso, true);
  assert.equal(r2Puts, 0, "Una invocación solapada jamás debe escribir respaldos duplicados en R2");
  await liberarCandadoNocturno(rawDb, "turno-en-curso");
});

test("v6.0.4 (3): Cobro SaaS en Workers Paid escala a 40/turno sin brechas (45 inquilinos -> 40 + 5 = 45/45 sin suspensión)", async () => {
  assert.equal(MAX_COBROS_SAAS_POR_TURNO_PAID, 40);
  const rawDb = crearBaseDatosD1(":memory:");
  await migrar(rawDb);
  await asegurarTablasMultiTenant(rawDb);

  await rawDb
    .prepare(
      `INSERT OR REPLACE INTO perfil_emisor (id, instalado, nombre_razon_social, rif, direccion_fiscal, email, tasa_bcv, tasa_bcv_fecha, medio_facturacion, tipo_contribuyente, igtf_activo)
       VALUES (1, 1, 'EXENET Principal C.A.', 'J-50008000-1', 'Caracas', 'super@paid.test', 50, '2026-12-01', 'APP_SENIAT', 'ORDINARIO', 0)`
    )
    .run();
  await rawDb.prepare(`INSERT OR REPLACE INTO ajustes (clave, valor) VALUES ('modo', 'REAL')`).run();
  await rawDb
    .prepare(`INSERT INTO usuarios (id, nombre, email, password_hash, rol, activo) VALUES (1, 'Super', 'super@paid.test', 'pbkdf2p$100000$aa$bb', 'SUPER_ADMIN', 1)`)
    .run();

  const stmts: D1PreparedStatement[] = [];
  for (let i = 1; i <= 45; i++) {
    stmts.push(
      rawDb
        .prepare(
          `INSERT INTO _mt_inquilinos (codigo, tipo_db, nombre_negocio, rif, direccion, telefono, nombre_dueno, email_dueno, medio_facturacion, tipo_contribuyente, plan_usd, fecha_alta, cobro_auto_dia1, activo)
           VALUES (?, 'BINDING', ?, ?, 'Caracas', '04120000000', 'Dueño', ?, 'APP_SENIAT', 'ORDINARIO', 500, '2026-11-01', 1, 1)`
        )
        .bind(`DB_${i}`, `Empresa Paid ${i}`, `J-5008${String(i).padStart(4, "0")}-1`, `paid${i}@test.local`)
    );
  }
  await rawDb.batch(stmts);

  const envPaid: Record<string, unknown> = {
    DB: rawDb,
    MASTER_KEY: "clave-paid-cobros-v604-test!!",
    SUPER_ADMIN_EMAIL: "super@paid.test",
    MODO_PLAN_FREE: "0",
  };

  // Turno 1: factura exactamente 40 y reporta pendientes: true
  const r1 = await ejecutarCobroAutomaticoDia1(rawDb, envPaid, "2026-12-01");
  assert.equal(r1.ejecutados, 40);
  assert.equal(r1.errores, 0);
  assert.equal(r1.pendientes, true);

  // Turno 2: factura los 5 restantes y reporta pendientes: false (idempotente, 0 duplicados)
  const r2 = await ejecutarCobroAutomaticoDia1(rawDb, envPaid, "2026-12-01");
  assert.equal(r2.ejecutados, 5);
  assert.equal(r2.errores, 0);
  assert.equal(r2.pendientes, false);

  const totalCobros = await rawDb
    .prepare(`SELECT COUNT(*) AS n FROM _mt_cobros_saas WHERE periodo_ym = '2026-12'`)
    .first<{ n: number }>();
  assert.equal(Number(totalCobros?.n), 45);

  const activos = await rawDb
    .prepare(`SELECT COUNT(*) AS n FROM _mt_inquilinos WHERE codigo != 'principal' AND activo = 1`)
    .first<{ n: number }>();
  assert.equal(Number(activos?.n), 45, "El cobro SaaS jamás debe suspender cuentas automáticamente");
});

test("v6.0.4 (4): Higiene de .env.example, .gitignore y citas normativas verificadas en src/regimen.ts", () => {
  const envExample = fs.readFileSync(path.resolve(".env.example"), "utf8");
  const gitignore = fs.readFileSync(path.resolve(".gitignore"), "utf8");
  const regimen = fs.readFileSync(path.resolve("src/regimen.ts"), "utf8");

  assert.match(envExample, /MASTER_KEY=/);
  assert.match(envExample, /SUPER_ADMIN_EMAIL=/);
  assert.match(envExample, /MODO_PLAN_FREE=1/);
  assert.equal(envExample.includes("GEMINI_API_KEY"), false);

  assert.match(gitignore, /\.wrangler/);
  assert.match(gitignore, /\.dev\.vars/);

  assert.equal(regimen.includes("SNAT/2026/00099"), false, "No debe conservar citas de providencias no verificadas");
});
