import test from "node:test";
import assert from "node:assert/strict";
import app from "../src/index";
import { crearBaseDatosD1 } from "./d1";
import { migrar } from "../src/migraciones";
import {
  asegurarTablasMultiTenant,
  crearDbInquilino,
  migrarInquilinoPrefijoADedicada,
  prefijoTablaDeCodigo,
  verificarAislamientoPrefijo,
} from "../src/inquilinos";

const ACTIVO = process.env.RUN_PRESUPUESTO_GRATIS === "1";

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
  "Benchmark Plan Free (3): Volumen alto (recorte 400 filas / 300 por cobrar), aislamiento PREFIJO y migración PREFIJO -> D1 verificada al centavo",
  { skip: !ACTIVO },
  async () => {
    const rawDb = crearBaseDatosD1(":memory:");
    const email = "vol@facturayave.test";
    const env: Record<string, unknown> = {
      DB: rawDb,
      MASTER_KEY: "clave-volumen-prefijo-v603-test!!",
      SUPER_ADMIN_EMAIL: email,
      MODO_PLAN_FREE: "1",
    };

    const inst = await reqApi(env, "/api/instalar", {
      method: "POST",
      body: {
        nombre: "Volumen Plan Free C.A.",
        rif: "J-50004001-1",
        direccion: "Caracas",
        telefono: "04120000004",
        email,
        clave: "VolPassword!2026",
        tipo_contribuyente: "ORDINARIO",
        medio_facturacion: "APP_SENIAT",
      },
    });
    assert.equal(inst.status, 200);
    const cookie = inst.cookie;

    await rawDb
      .prepare(`UPDATE perfil_emisor SET tasa_bcv = 50, tasa_bcv_fecha = '2026-12-05' WHERE id = 1`)
      .run();
    await rawDb
      .prepare(`INSERT INTO clientes (id, rif_cedula, nombre_apellido, direccion) VALUES (1, 'J-50004099-9', 'Cliente Vol', 'Caracas')`)
      .run();

    // Insertar 420 facturas emitidas recientes para validar recorte de 400 en ventas y 300 en informe por-cobrar
    const stmts: D1PreparedStatement[] = [];
    for (let i = 1; i <= 420; i++) {
      stmts.push(
        rawDb
          .prepare(
            `INSERT INTO documentos (id, modo, tipo, numero, estado, cliente_id, cliente_nombre, cliente_rif, fecha_emision, tasa_e8, subtotal_usd, subtotal_bs, iva_usd, iva_bs, total_usd, total_bs, creado_por)
             VALUES (?, 'REAL', 'FACTURA', ?, 'EMITIDO', 1, 'Cliente Vol', 'J-50004099-9', '2026-12-04', 5000000000, 1000, 50000, 160, 8000, 1160, 58000, 1)`
          )
          .bind(i, i)
      );
    }
    await rawDb.batch(stmts);

    const ventas = await reqApi(env, "/api/informes/ventas?desde=2026-12-01&hasta=2026-12-05", { cookie });
    assert.equal(ventas.status, 400);
    assert.match(String(ventas.json?.error || ""), /400 documentos en Plan Free/i);

    const porCobrarInf = await reqApi(env, "/api/informes/por-cobrar", { cookie });
    assert.equal(porCobrarInf.status, 200);
    assert.equal(porCobrarInf.json?.recortado, true);
    assert.equal(porCobrarInf.json?.n_facturas, 300);
    assert.equal(porCobrarInf.json?.limite_filas, 300);

    // Verificar aislamiento PREFIJO + migración con 50 facturas emitidas
    await asegurarTablasMultiTenant(rawDb, env);
    const cod = "DB_11";
    const dbPref = crearDbInquilino(rawDb, prefijoTablaDeCodigo(cod));
    await migrar(dbPref);
    assert.throws(() => verificarAislamientoPrefijo("DELETE FROM _mt_directorio"), /aislamiento/i);

    await rawDb
      .prepare(
        `INSERT INTO _mt_inquilinos (codigo, tipo_db, nombre_negocio, rif, direccion, telefono, nombre_dueno, email_dueno, medio_facturacion, tipo_contribuyente, plan_usd, activo)
         VALUES (?, 'PREFIJO', 'Prefijo Volumen C.A.', 'J-50004111-1', 'Maracay', '04120000011', 'Admin Pref', 'pref@vol.test', 'APP_SENIAT', 'ORDINARIO', 500, 1)`
      )
      .bind(cod)
      .run();
    await dbPref
      .prepare(
        `INSERT OR REPLACE INTO perfil_emisor (id, instalado, nombre_razon_social, rif, direccion_fiscal, email, tasa_bcv, medio_facturacion, tipo_contribuyente, igtf_activo)
         VALUES (1, 1, 'Prefijo Volumen C.A.', 'J-50004111-1', 'Maracay', 'pref@vol.test', 50, 'APP_SENIAT', 'ORDINARIO', 0)`
      )
      .run();
    await dbPref.prepare(`INSERT OR REPLACE INTO ajustes (clave, valor) VALUES ('modo', 'REAL')`).run();
    await dbPref
      .prepare(`INSERT INTO usuarios (id, nombre, email, password_hash, rol, activo) VALUES (1, 'Admin Pref', 'pref@vol.test', 'pbkdf2p$50000$aa$bb', 'ADMIN', 1)`)
      .run();
    await dbPref
      .prepare(`INSERT INTO clientes (id, rif_cedula, nombre_apellido, direccion) VALUES (1, 'V-19999999', 'Cli Pref', 'Maracay')`)
      .run();

    for (let i = 1; i <= 50; i++) {
      await dbPref
        .prepare(
          `INSERT INTO documentos (id, modo, tipo, numero, estado, cliente_id, cliente_nombre, cliente_rif, fecha_emision, tasa_e8, subtotal_usd, subtotal_bs, iva_usd, iva_bs, total_usd, total_bs, creado_por)
           VALUES (?, 'REAL', 'FACTURA', ?, 'EMITIDO', 1, 'Cli Pref', 'V-19999999', '2026-12-04', 5000000000, 1000, 50000, 160, 8000, 1160, 58000, 1)`
        )
        .bind(i, i)
        .run();
    }

    const dbDestino = crearBaseDatosD1(":memory:");
    const resMig = await migrarInquilinoPrefijoADedicada(rawDb, env, cod, {
      dbDestino,
      d1Uuid: "uuid-d1-vol-11",
      d1Nombre: "facturaya-cli-db11",
      limpiarPrefijoOrigen: true,
    });
    assert.equal(resMig.ok, true);
    assert.equal(resMig.verificacion_centavos_ok, true);
    assert.equal(resMig.conteos_por_tabla.documentos, 50);

    const sumaDest = await dbDestino
      .prepare(`SELECT COUNT(*) AS n, SUM(total_usd) AS sum_usd, SUM(total_bs) AS sum_bs FROM documentos WHERE estado = 'EMITIDO'`)
      .first<{ n: number; sum_usd: number; sum_bs: number }>();
    assert.equal(Number(sumaDest?.n), 50);
    assert.equal(Number(sumaDest?.sum_usd), 50 * 1160);
    assert.equal(Number(sumaDest?.sum_bs), 50 * 58000);
  }
);
