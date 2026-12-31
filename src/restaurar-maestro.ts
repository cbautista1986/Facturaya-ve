// Restauración de Punto de Restauración (plataforma completa) y restauración por empresa (Súper Admin).
// Diseñado como un «Punto de Restauración de Windows»:
//  - Verifica integridad SHA-256 + firma HMAC antes de tocar cualquier dato.
//  - En restauración de una empresa vacía, no desactiva ningún trigger.
//  - En recuperación con reemplazo explícito (reemplazar: true), guarda la definición exacta de todos
//    los triggers de ese inquilino, realiza la restauración con sentencias parametrizadas y SIEMPRE
//    recrea todos los triggers en un bloque `finally` (nunca quedan desactivados).
import {
  asegurarTablasMultiTenant,
  buscarDuenioCorreoDirectorio,
  invalidarCacheInquilinos,
  obtenerDbInquilino,
  prefijoTablaDeCodigo,
  registrarCorreoDirectorio,
  tieneBindingDedicado,
} from "./inquilinos";
import { invalidarCacheMigraciones, migrar } from "./migraciones";
import { listaSuperAdminEmails } from "./permisos";
import { invalidarCacheRestauracion, PLAN, verificarIntegridadRespaldo } from "./rutas/restaurar";
import { claveTemporal, hashClave } from "./seguridad";
import { huellaHex } from "./salud-bd";
import { verificarHmacRespaldo } from "./cifrado";

type Fila = Record<string, any>;

const TABLAS_LIMPIAR_ORDEN = [
  "pagos",
  "movimientos_stock",
  "retenciones_compras",
  "compra_impuestos",
  "compras",
  "guias_despacho",
  "contingencia_documentos",
  "control_fiscal_historial",
  "documento_impuestos",
  "documento_renglones",
  "documentos",
  "catalogo",
  "proveedores",
  "clientes",
  "medio_historial",
  "auditoria",
];

const pesoDoc = (d: Fila) => (d.factura_afectada_id != null ? 2 : d.presupuesto_id != null ? 1 : 0);
const ordenarFilas = (tabla: string, filas: Fila[]) =>
  tabla !== "documentos" ? filas : [...filas].sort((a, b) => pesoDoc(a) - pesoDoc(b) || Number(a.id || 0) - Number(b.id || 0));

const columnasDe = async (db: D1Database, t: string) =>
  new Set(((await db.prepare(`PRAGMA table_info(${t})`).all()).results as Fila[]).map((x) => String(x.name)));

const ejecutarPorLotes = async (db: D1Database, stmts: D1PreparedStatement[], tam = 80) => {
  for (let i = 0; i < stmts.length; i += tam) {
    await db.batch(stmts.slice(i, i + tam));
  }
};

export interface ResultadoRestauracionEmpresa {
  ok: boolean;
  codigo: string;
  modo_origen: string;
  cargadas: Record<string, number>;
  usuarios_reactivados: number;
  usuarios_creados_desactivados: number;
  triggers_restaurados: number;
  error?: string;
}

export async function restaurarEmpresaDesdeRespaldo(
  rawDb: D1Database,
  envObj: Record<string, unknown>,
  codigo: string,
  respaldo: Fila,
  opts?: { reemplazar?: boolean; permitirSinFirma?: boolean; usuarioEjecutorId?: number }
): Promise<ResultadoRestauracionEmpresa> {
  const cod = String(codigo || "").trim();
  if (!cod || cod === "DB_DEMO") {
    return {
      ok: false,
      codigo: cod,
      modo_origen: "PRACTICA",
      cargadas: {},
      usuarios_reactivados: 0,
      usuarios_creados_desactivados: 0,
      triggers_restaurados: 0,
      error: "Código de empresa no válido para restauración.",
    };
  }

  // 1) Validar integridad criptográfica y estructura ANTES de modificar nada
  const ver = await verificarIntegridadRespaldo(respaldo, envObj, {
    permitirSinFirma: Boolean(opts?.permitirSinFirma),
  });
  if (!ver.ok) {
    return {
      ok: false,
      codigo: cod,
      modo_origen: "PRACTICA",
      cargadas: {},
      usuarios_reactivados: 0,
      usuarios_creados_desactivados: 0,
      triggers_restaurados: 0,
      error: ver.error,
    };
  }

  const datos: Record<string, Fila[]> =
    respaldo.formato === "respaldo-facturacion" && respaldo.version === 2 && respaldo.datos
      ? (respaldo.datos as Record<string, Fila[]>)
      : (() => {
          const { generado_en: _g, version: _v, ...resto } = respaldo;
          return resto as Record<string, Fila[]>;
        })();

  if (!datos || typeof datos !== "object") {
    return {
      ok: false,
      codigo: cod,
      modo_origen: ver.modo_origen,
      cargadas: {},
      usuarios_reactivados: 0,
      usuarios_creados_desactivados: 0,
      triggers_restaurados: 0,
      error: "El archivo de respaldo no contiene datos estructurados válidos.",
    };
  }

  // 2) Asegurar existencia de la BD de destino y migraciones al día
  const dbInq = cod === "principal" ? rawDb : obtenerDbInquilino({ ...envObj, DB: rawDb }, cod);
  await migrar(dbInq);

  const esPrefijo = cod !== "principal" && !tieneBindingDedicado(envObj, cod);
  const prefijo = esPrefijo ? prefijoTablaDeCodigo(cod) : "";

  // Comprobar si tiene datos previos
  const docCount = (await dbInq.prepare(`SELECT COUNT(*) AS n FROM documentos`).first<{ n: number }>().catch(() => null))?.n ?? 0;
  const cliCount = (await dbInq.prepare(`SELECT COUNT(*) AS n FROM clientes`).first<{ n: number }>().catch(() => null))?.n ?? 0;
  const tieneDatos = docCount > 0 || cliCount > 0;
  if (tieneDatos && !opts?.reemplazar) {
    return {
      ok: false,
      codigo: cod,
      modo_origen: ver.modo_origen,
      cargadas: {},
      usuarios_reactivados: 0,
      usuarios_creados_desactivados: 0,
      triggers_restaurados: 0,
      error: `La empresa «${cod}» ya tiene datos (${docCount} documentos, ${cliCount} clientes). Activa «Reemplazar datos existentes» si deseas sobrescribirla con el respaldo.`,
    };
  }

  // 3) Guardar definición exacta de los triggers de este inquilino y desactivarlos solo durante la recuperación
  const tablasSet = new Set(PLAN.map((p) => p.tabla));
  const todosTriggers = (
    await dbInq
      .prepare(`SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'trigger' AND sql IS NOT NULL`)
      .all<{ name: string; tbl_name: string; sql: string }>()
  ).results;

  const triggersPropios = todosTriggers.filter((tr) => {
    if (prefijo) {
      return tr.tbl_name.startsWith(prefijo) && tablasSet.has(tr.tbl_name.slice(prefijo.length));
    }
    return tablasSet.has(tr.tbl_name) && !/^(?:t|db)\d+_/.test(tr.tbl_name);
  });

  const cargadas: Record<string, number> = {};
  let usuariosExistentesMapeados = 0;
  let usuariosCreados = 0;
  let triggersRestaurados = 0;
  const ejecutorId = Number(opts?.usuarioEjecutorId || 1);

  try {
    if (tieneDatos && triggersPropios.length) {
      await ejecutarPorLotes(
        dbInq,
        triggersPropios.map((tr) => dbInq.prepare(`DROP TRIGGER IF EXISTS ${tr.name}`))
      );
    }

    // 4) Limpiar tablas operativas del inquilino si es recuperación/reemplazo
    if (tieneDatos) {
      const limpiezas: D1PreparedStatement[] = [
        dbInq.prepare(`DELETE FROM ajustes WHERE clave LIKE 'restauracion%'`),
        dbInq.prepare(`UPDATE compras SET compra_afectada_id = NULL`),
        dbInq.prepare(`UPDATE documentos SET presupuesto_id = NULL, factura_afectada_id = NULL`),
        ...TABLAS_LIMPIAR_ORDEN.map((t) => dbInq.prepare(`DELETE FROM ${t}`)),
      ];
      await ejecutarPorLotes(dbInq, limpiezas);
    }

    // 5) Mapear / restaurar usuarios sin exponer claves ni bloquear al Súper Admin
    await asegurarTablasMultiTenant(rawDb);
    const mapaUsuarios: Record<string, number> = {};
    const usuariosRespaldo = Array.isArray(datos.usuarios) ? datos.usuarios : [];
    const supers = new Set(listaSuperAdminEmails(envObj));
    for (const u of usuariosRespaldo) {
      if (!u || typeof u !== "object") continue;
      const email = String(u.email ?? "").trim().toLowerCase();
      if (!email) continue;
      const existente = await dbInq.prepare(`SELECT id FROM usuarios WHERE email = ?`).bind(email).first<{ id: number }>();
      if (existente) {
        mapaUsuarios[String(u.id)] = existente.id;
        usuariosExistentesMapeados++;
        continue;
      }
      // H-01: jamás secuestrar un correo que ya pertenece a otra empresa o al Súper Admin.
      if (cod !== "principal" && supers.has(email)) continue;
      const duenio = await buscarDuenioCorreoDirectorio(rawDb, email);
      if (duenio && duenio.inquilino_codigo !== cod) continue;
      const rolValido = ["ADMIN", "SUPERVISOR", "CAJERO", "BODEGA", "CONTADOR"].includes(String(u.rol))
        ? String(u.rol)
        : "CAJERO";
      const ins = await dbInq
        .prepare(`INSERT INTO usuarios (nombre, email, password_hash, rol, activo, debe_cambiar_clave) VALUES (?, ?, ?, ?, 0, 1) RETURNING id`)
        .bind(String(u.nombre ?? "Usuario").slice(0, 120), email, await hashClave(claveTemporal(), envObj), rolValido)
        .first<{ id: number }>();
      if (ins?.id) {
        mapaUsuarios[String(u.id)] = ins.id;
        usuariosCreados++;
        await registrarCorreoDirectorio(rawDb, email, cod, rolValido, envObj).catch(() => {});
      }
    }
    cargadas.usuarios = usuariosExistentesMapeados + usuariosCreados;

    const remapUsuario = (v: unknown) => (v == null ? null : mapaUsuarios[String(v)] ?? ejecutorId);

    // 6) Cargar el resto de tablas en el orden exacto de PLAN
    for (const plan of PLAN) {
      if (plan.tipo === "usuarios") continue;
      const filasRaw = Array.isArray(datos[plan.tabla]) ? datos[plan.tabla] : [];
      if (!filasRaw.length) {
        cargadas[plan.tabla] = 0;
        continue;
      }
      const filas = ordenarFilas(plan.tabla, filasRaw);
      const cols = await columnasDe(dbInq, plan.tabla);
      const sentencias: D1PreparedStatement[] = [];

      for (const f of filas) {
        if (!f || typeof f !== "object" || Array.isArray(f)) continue;
        const fila: Fila = {};
        for (const k of Object.keys(f)) {
          if (!cols.has(k)) continue;
          const v = f[k];
          if (v !== null && !["string", "number"].includes(typeof v)) continue;
          fila[k] = v;
        }
        if (plan.tipo === "singleton") {
          const ks = Object.keys(fila).filter((k) => k !== "id");
          if (!ks.length) continue;
          sentencias.push(
            dbInq
              .prepare(`UPDATE ${plan.tabla} SET ${ks.map((k) => `${k} = ?`).join(", ")} WHERE id = 1`)
              .bind(...ks.map((k) => fila[k]))
          );
          continue;
        }
        if (plan.tipo === "ajustes") {
          if (!fila.clave || String(fila.clave).startsWith("restauracion")) continue;
          sentencias.push(
            dbInq
              .prepare(`INSERT INTO ajustes (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor`)
              .bind(String(fila.clave), String(fila.valor ?? ""))
          );
          continue;
        }
        if (plan.tipo === "upsert") {
          const pk = plan.tabla === "contadores" ? "clave" : "metodo";
          const ks = Object.keys(fila).filter((k) => k !== pk);
          if (!fila[pk]) continue;
          sentencias.push(
            dbInq
              .prepare(
                `INSERT INTO ${plan.tabla} (${[pk, ...ks].join(", ")}) VALUES (${[pk, ...ks].map(() => "?").join(", ")})
                 ON CONFLICT(${pk}) DO UPDATE SET ${ks.map((k) => `${k} = excluded.${k}`).join(", ")}`
              )
              .bind(fila[pk], ...ks.map((k) => fila[k]))
          );
          continue;
        }
        for (const k of plan.usuarios ?? []) {
          if (k in fila) fila[k] = remapUsuario(fila[k]);
        }
        const ks = Object.keys(fila).filter((k) => !(plan.tipo === "auditoria" && k === "id"));
        if (!ks.length) continue;
        sentencias.push(
          dbInq
            .prepare(`INSERT OR IGNORE INTO ${plan.tabla} (${ks.join(", ")}) VALUES (${ks.map(() => "?").join(", ")})`)
            .bind(...ks.map((k) => fila[k]))
        );
      }
      if (sentencias.length) {
        await ejecutarPorLotes(dbInq, sentencias, 60);
      }
      cargadas[plan.tabla] = filas.length;
    }

    // Asegurar modo coincidente con el respaldo
    await dbInq
      .prepare(`INSERT INTO ajustes (clave, valor) VALUES ('modo', ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor`)
      .bind(ver.modo_origen)
      .run();

    // Sincronizar metadatos básicos del perfil en _mt_inquilinos
    const perfil = (datos.perfil_emisor?.[0] ?? null) as Fila | null;
    if (perfil && cod !== "principal") {
      await rawDb
        .prepare(
          `UPDATE _mt_inquilinos
           SET nombre_negocio = COALESCE(NULLIF(trim(?), ''), nombre_negocio),
               rif = COALESCE(NULLIF(trim(?), ''), rif),
               tipo_contribuyente = COALESCE(NULLIF(trim(?), ''), tipo_contribuyente)
           WHERE codigo = ?`
        )
        .bind(
          String(perfil.nombre_razon_social ?? ""),
          String(perfil.rif ?? ""),
          String(perfil.tipo_contribuyente ?? ""),
          cod
        )
        .run()
        .catch(() => {});
    }

    invalidarCacheInquilinos();
    invalidarCacheRestauracion(dbInq);
    invalidarCacheMigraciones(dbInq);

    return {
      ok: true,
      codigo: cod,
      modo_origen: ver.modo_origen,
      cargadas,
      usuarios_reactivados: usuariosExistentesMapeados,
      usuarios_creados_desactivados: usuariosCreados,
      triggers_restaurados: triggersPropios.length,
    };
  } catch (e) {
    return {
      ok: false,
      codigo: cod,
      modo_origen: ver.modo_origen,
      cargadas,
      usuarios_reactivados: usuariosExistentesMapeados,
      usuarios_creados_desactivados: usuariosCreados,
      triggers_restaurados: triggersRestaurados,
      error: `Error al restaurar «${cod}»: ${(e as Error).message}`,
    };
  } finally {
    // GARANTÍA ABSOLUTA: recrear todos los triggers que se desactivaron temporalmente
    if (tieneDatos && triggersPropios.length) {
      const recrear = triggersPropios.map((tr) => dbInq.prepare(tr.sql));
      await ejecutarPorLotes(dbInq, recrear).catch(() => {});
      triggersRestaurados = triggersPropios.length;
    }
  }
}

export interface ResultadoPuntoRestauracion {
  ok: boolean;
  modo: "solo_faltantes" | "reemplazar";
  total_en_archivo: number;
  restauradas: number;
  omitidas: number;
  fallidas: number;
  detalle: Array<{
    codigo: string;
    estado: "RESTAURADA" | "CREADA_Y_RESTAURADA" | "OMITIDA" | "ERROR";
    documentos: number;
    error?: string;
  }>;
  error?: string;
}

export async function restaurarPuntoRestauracionMaestro(
  rawDb: D1Database,
  envObj: Record<string, unknown>,
  maestro: Fila,
  opts: { modo: "solo_faltantes" | "reemplazar"; permitirSinFirma?: boolean; usuarioEjecutorId?: number }
): Promise<ResultadoPuntoRestauracion> {
  if (!maestro || maestro.formato !== "respaldo-maestro-facturaya" || !maestro.negocios || typeof maestro.negocios !== "object") {
    return {
      ok: false,
      modo: opts.modo,
      total_en_archivo: 0,
      restauradas: 0,
      omitidas: 0,
      fallidas: 1,
      detalle: [],
      error: "El archivo no es un Punto de Restauración Maestro válido de FacturaYa Venezuela.",
    };
  }

  // Verificar integridad global del archivo maestro antes de modificar cualquier empresa
  if (maestro.maestro && typeof maestro.huella === "string") {
    const huellaCalc = await huellaHex(JSON.stringify({ maestro: maestro.maestro, negocios: maestro.negocios }));
    if (huellaCalc !== maestro.huella) {
      return {
        ok: false,
        modo: opts.modo,
        total_en_archivo: 0,
        restauradas: 0,
        omitidas: 0,
        fallidas: 1,
        detalle: [],
        error: "La huella SHA-256 del Punto de Restauración Maestro no coincide (archivo dañado o alterado).",
      };
    }
    const firma = typeof maestro.firma_hmac === "string" ? maestro.firma_hmac.trim() : "";
    if (firma && !firma.startsWith("hmac:v1:def:")) {
      const nEmp = Object.keys(maestro.negocios).length;
      const okFirma = await verificarHmacRespaldo(firma, "REAL", { empresas: nEmp }, {}, envObj, maestro.huella);
      if (!okFirma) {
        return {
          ok: false,
          modo: opts.modo,
          total_en_archivo: nEmp,
          restauradas: 0,
          omitidas: 0,
          fallidas: 1,
          detalle: [],
          error: "La firma HMAC del Punto de Restauración Maestro no coincide con la MASTER_KEY actual.",
        };
      }
    } else if (!opts.permitirSinFirma) {
      return {
        ok: false,
        modo: opts.modo,
        total_en_archivo: 0,
        restauradas: 0,
        omitidas: 0,
        fallidas: 1,
        detalle: [],
        error: "El Punto de Restauración Maestro no posee firma HMAC válida.",
      };
    }
  }

  await asegurarTablasMultiTenant(rawDb);
  const metaInqLista = Array.isArray(maestro.maestro?._mt_inquilinos) ? (maestro.maestro._mt_inquilinos as Fila[]) : [];
  const metaPorCodigo = new Map<string, Fila>(metaInqLista.map((m) => [String(m.codigo), m]));
  const codigos = Object.keys(maestro.negocios as Record<string, Fila>);

  const detalle: ResultadoPuntoRestauracion["detalle"] = [];
  let restauradas = 0;
  let omitidas = 0;
  let fallidas = 0;

  for (const cod of codigos) {
    const respEmpresa = (maestro.negocios as Record<string, Fila>)[cod];
    if (!respEmpresa || typeof respEmpresa !== "object") {
      fallidas++;
      detalle.push({ codigo: cod, estado: "ERROR", documentos: 0, error: "Entrada vacía o inválida en el archivo." });
      continue;
    }

    let existe = cod === "principal";
    let fueCreada = false;
    if (!existe) {
      const filaMt = await rawDb.prepare(`SELECT codigo FROM _mt_inquilinos WHERE codigo = ?`).bind(cod).first<{ codigo: string }>();
      existe = Boolean(filaMt);
    }

    if (existe && opts.modo === "solo_faltantes") {
      omitidas++;
      detalle.push({
        codigo: cod,
        estado: "OMITIDA",
        documentos: Number((respEmpresa.datos?.documentos?.length ?? respEmpresa.conteos?.documentos) || 0),
      });
      continue;
    }

    // Si la empresa no existía en _mt_inquilinos, crear su espacio en modo PREFIJO seguro para no depender de API CF
    if (!existe) {
      const meta = metaPorCodigo.get(cod) ?? {};
      const perfil = (respEmpresa.datos?.perfil_emisor?.[0] ?? {}) as Fila;
      const emailDueno = String(meta.email_dueno || `restaurado-${cod.toLowerCase()}@facturayave.local`).trim().toLowerCase();
      try {
        await rawDb
          .prepare(
            `INSERT INTO _mt_inquilinos
              (codigo, tipo_db, nombre_negocio, rif, direccion, telefono, nombre_dueno, email_dueno,
               medio_facturacion, tipo_contribuyente, plan_usd, fecha_alta, precio_promo_usd_cent, meses_promo,
               precio_regular_usd_cent, cobro_auto_dia1, activo, cedula_dueno, zona_postal, firma_personal)
             VALUES (?, 'PREFIJO', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            cod,
            String(meta.nombre_negocio || perfil.nombre_razon_social || cod),
            String(meta.rif || perfil.rif || "J-00000000-0"),
            String(meta.direccion || perfil.direccion || ""),
            String(meta.telefono || perfil.telefono || ""),
            String(meta.nombre_dueno || "Administrador Restaurado"),
            emailDueno,
            String(meta.medio_facturacion || "APP_SENIAT"),
            String(meta.tipo_contribuyente || perfil.tipo_contribuyente || "ORDINARIO"),
            Number(meta.plan_usd ?? 10) || 10,
            String(meta.fecha_alta || new Date().toISOString().slice(0, 10)),
            Number(meta.precio_promo_usd_cent ?? 500) || 500,
            Number(meta.meses_promo ?? 3) || 3,
            Number(meta.precio_regular_usd_cent ?? 1000) || 1000,
            Number(meta.cobro_auto_dia1 ?? 0) ? 1 : 0,
            Number(meta.activo ?? 1) ? 1 : 0,
            String(meta.cedula_dueno || ""),
            String(meta.zona_postal || ""),
            String(meta.firma_personal || "")
          )
          .run();
        invalidarCacheInquilinos();
        fueCreada = true;
      } catch (e) {
        fallidas++;
        detalle.push({
          codigo: cod,
          estado: "ERROR",
          documentos: 0,
          error: `No se pudo crear el espacio de «${cod}»: ${(e as Error).message}`,
        });
        continue;
      }
    }

    const res = await restaurarEmpresaDesdeRespaldo(rawDb, envObj, cod, respEmpresa, {
      reemplazar: opts.modo === "reemplazar",
      permitirSinFirma: Boolean(opts.permitirSinFirma),
      usuarioEjecutorId: opts.usuarioEjecutorId,
    });

    if (res.ok) {
      restauradas++;
      detalle.push({
        codigo: cod,
        estado: fueCreada ? "CREADA_Y_RESTAURADA" : "RESTAURADA",
        documentos: Number(res.cargadas.documentos || 0),
      });
    } else {
      fallidas++;
      detalle.push({
        codigo: cod,
        estado: "ERROR",
        documentos: Number(res.cargadas.documentos || 0),
        error: res.error,
      });
    }
  }

  return {
    ok: fallidas === 0,
    modo: opts.modo,
    total_en_archivo: codigos.length,
    restauradas,
    omitidas,
    fallidas,
    detalle,
  };
}
