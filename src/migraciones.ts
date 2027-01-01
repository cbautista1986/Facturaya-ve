// Cambios de la base de datos. Regla de oro: para cambiar algo, AGREGA una migración nueva al final;
// nunca edites las anteriores. Se aplican solas, una sola vez, en orden (no hace falta consola).
type Migracion = { id: string; sql: string[]; antes?: (db: D1Database) => Promise<void> };

// El catálogo viejo estaba vacío y guardaba el dinero como decimales. Si por algún motivo tuviera datos, NO se recrea.
async function protegerCatalogoViejo(db: D1Database) {
  const existe = await db.prepare(`SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'catalogo'`).first();
  if (!existe) return;
  const fila = await db.prepare(`SELECT COUNT(*) AS n FROM catalogo`).first<{ n: number }>();
  if (fila && fila.n > 0) throw new Error("El catálogo viejo tiene datos: no se recrea automáticamente.");
}

// Las tablas viejas de documentos (de Gemini) estaban vacías y guardaban dinero como decimales. Si tuvieran datos, NO se recrean.
async function protegerDocumentosViejos(db: D1Database) {
  for (const t of ["documentos", "documento_renglones", "documento_pagos"]) {
    const existe = await db.prepare(`SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?`).bind(t).first();
    if (!existe) continue;
    const fila = await db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>();
    if (fila && fila.n > 0) throw new Error(`La tabla vieja ${t} tiene datos: no se recrea automáticamente.`);
  }
}

// El instalador viejo (Gemini) dejó una tabla "compras" con otra forma. NO se borra: se aparta como "compras_vieja" (con sus datos, si los hubiera)
// para poder crear la tabla nueva sin perder nada.
async function apartarComprasViejas(db: D1Database) {
  const t = await db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'compras'`).first<{ sql: string }>();
  if (t && t.sql.includes("num_factura_compra")) await db.prepare(`ALTER TABLE compras RENAME TO compras_vieja`).run();
}

export const MIGRACIONES: Migracion[] = [
  {
    id: "0001_base",
    sql: [
      `CREATE TABLE IF NOT EXISTS perfil_emisor (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        instalado INTEGER NOT NULL DEFAULT 0,
        especialidad TEXT NOT NULL DEFAULT 'SERVICIOS_EQUIPOS',
        nombre_razon_social TEXT NOT NULL,
        rif TEXT NOT NULL,
        direccion_fiscal TEXT NOT NULL,
        telefono TEXT, email TEXT, logo_base64 TEXT,
        tasa_bcv REAL NOT NULL DEFAULT 0,
        datos_pago_movil TEXT, datos_zelle TEXT, datos_binance TEXT, datos_paypal TEXT, datos_transferencia TEXT,
        prox_presupuesto INTEGER NOT NULL DEFAULT 1,
        prox_factura INTEGER NOT NULL DEFAULT 1,
        prox_nota_credito INTEGER NOT NULL DEFAULT 1)`,
      `CREATE TABLE IF NOT EXISTS usuarios (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nombre TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        rol TEXT NOT NULL DEFAULT 'ADMIN',
        creado_en TEXT DEFAULT (datetime('now')))`,
      `CREATE TABLE IF NOT EXISTS sesiones (
        token_hash TEXT PRIMARY KEY,
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        expira_en INTEGER NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS intentos_login (
        clave TEXT PRIMARY KEY,
        fallos INTEGER NOT NULL DEFAULT 0,
        bloqueado_hasta INTEGER NOT NULL DEFAULT 0)`,
      `CREATE TABLE IF NOT EXISTS auditoria (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        usuario_id INTEGER, accion TEXT NOT NULL, detalle TEXT, ip TEXT,
        creado_en TEXT NOT NULL DEFAULT (datetime('now')))`,
    ],
  },
  {
    id: "0002_fecha_tasa_bcv",
    sql: [`ALTER TABLE perfil_emisor ADD COLUMN tasa_bcv_fecha TEXT`],
  },
  {
    id: "0003_clientes_catalogo",
    antes: protegerCatalogoViejo,
    sql: [
      `CREATE TABLE IF NOT EXISTS clientes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        rif_cedula TEXT NOT NULL UNIQUE,
        nombre_apellido TEXT NOT NULL,
        direccion TEXT, whatsapp TEXT, email TEXT,
        creado_en TEXT DEFAULT (datetime('now')))`,
      `DROP TABLE IF EXISTS catalogo`,
      // Dinero en centavos de USD (enteros). precio_centavos NULL = "se define al facturar" (solo servicios).
      `CREATE TABLE catalogo (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        codigo TEXT,
        nombre TEXT NOT NULL,
        tipo TEXT NOT NULL DEFAULT 'SERVICIO' CHECK (tipo IN ('SERVICIO', 'PRODUCTO')),
        costo_centavos INTEGER CHECK (costo_centavos IS NULL OR costo_centavos >= 0),
        precio_centavos INTEGER CHECK (precio_centavos IS NULL OR precio_centavos >= 0),
        alicuota_iva INTEGER NOT NULL DEFAULT 16 CHECK (alicuota_iva IN (0, 8, 16)),
        activo INTEGER NOT NULL DEFAULT 1)`,
      `CREATE UNIQUE INDEX idx_catalogo_codigo ON catalogo(codigo) WHERE codigo IS NOT NULL`,
    ],
  },
  {
    id: "0004_documentos",
    antes: protegerDocumentosViejos,
    sql: [
      `DROP TABLE IF EXISTS documento_pagos`,
      `DROP TABLE IF EXISTS documento_renglones`,
      `DROP TABLE IF EXISTS documentos`,
      // Modo de trabajo: PRACTICA (documentos de prueba) o REAL. Se sale de práctica una sola vez.
      `CREATE TABLE ajustes (clave TEXT PRIMARY KEY, valor TEXT NOT NULL)`,
      `INSERT INTO ajustes (clave, valor) VALUES ('modo', 'PRACTICA')`,
      // Correlativos: se suman dentro de la misma transacción que emite el documento (sin saltos ni repetidos).
      `CREATE TABLE contadores (clave TEXT PRIMARY KEY, valor INTEGER NOT NULL DEFAULT 0)`,
      `INSERT INTO contadores (clave) VALUES ('FACTURA:PRACTICA'), ('PRESUPUESTO:PRACTICA'), ('CONTROL:PRACTICA'),
        ('FACTURA:REAL'), ('PRESUPUESTO:REAL'), ('CONTROL:REAL')`,
      // Reglas fiscales como DATOS con fecha de vigencia: si la ley cambia, se agrega una fila (no se toca el código ni el historial).
      `CREATE TABLE parametros_fiscales (clave TEXT NOT NULL, vigente_desde TEXT NOT NULL, valor TEXT NOT NULL, nota TEXT,
        PRIMARY KEY (clave, vigente_desde))`,
      `INSERT INTO parametros_fiscales (clave, vigente_desde, valor, nota) VALUES
        ('iva_alicuotas_cent', '2000-01-01', '0,800,1600', 'Alícuotas de IVA permitidas (% x 100): exento, 8% y 16%'),
        ('titulo_sin_control', '2000-01-01', 'FACTURA', 'Título del PDF mientras no exista N.º de control fiscal (decisión del dueño)'),
        ('leyenda_sin_control', '2000-01-01', 'DOCUMENTO SIN NÚMERO DE CONTROL FISCAL (pendiente de imprenta digital autorizada)', 'Aviso visible en el PDF'),
        ('leyenda_cambio', '2000-01-01', 'Montos expresados en bolívares (Bs.) con su equivalente en dólares (USD) a la tasa de cambio BCV vigente a la fecha de emisión.', 'Confirmar texto con el contador'),
        ('validez_presupuesto_dias', '2000-01-01', '15', 'Días de validez de un presupuesto'),
        ('plantilla_version', '2000-01-01', '1', 'Versión de la plantilla del PDF'),
        ('max_renglones', '2000-01-01', '30', 'Máximo de renglones por documento (cuida el límite de consultas del plan gratis de Cloudflare)')`,
      `CREATE TABLE documentos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tipo TEXT NOT NULL CHECK (tipo IN ('PRESUPUESTO', 'FACTURA')),
        estado TEXT NOT NULL DEFAULT 'BORRADOR' CHECK (estado IN ('BORRADOR', 'EMITIDO', 'FACTURADO', 'ANULADO')),
        modo TEXT NOT NULL CHECK (modo IN ('PRACTICA', 'REAL')),
        numero INTEGER, control_interno INTEGER, control_fiscal TEXT,
        presupuesto_id INTEGER REFERENCES documentos(id),
        cliente_id INTEGER REFERENCES clientes(id),
        cliente_rif TEXT, cliente_nombre TEXT, cliente_direccion TEXT, cliente_whatsapp TEXT, cliente_email TEXT,
        nota TEXT,
        fecha_emision TEXT, emitido_en TEXT,
        tasa_e8 INTEGER, tasa_cargada_en TEXT,
        subtotal_usd INTEGER, iva_usd INTEGER, total_usd INTEGER,
        subtotal_bs INTEGER, iva_bs INTEGER, total_bs INTEGER,
        costo_total_usd INTEGER,
        parametros_json TEXT, emisor_json TEXT,
        anulado_en TEXT, anulado_por INTEGER, motivo_anulacion TEXT,
        creado_en TEXT NOT NULL DEFAULT (datetime('now')), creado_por INTEGER)`,
      `CREATE UNIQUE INDEX idx_doc_numero ON documentos(tipo, modo, numero) WHERE numero IS NOT NULL`,
      `CREATE UNIQUE INDEX idx_doc_control ON documentos(modo, control_interno) WHERE control_interno IS NOT NULL`,
      `CREATE TABLE documento_renglones (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        documento_id INTEGER NOT NULL REFERENCES documentos(id),
        orden INTEGER NOT NULL,
        catalogo_id INTEGER REFERENCES catalogo(id),
        tipo TEXT NOT NULL CHECK (tipo IN ('SERVICIO', 'PRODUCTO')),
        descripcion TEXT NOT NULL,
        cantidad_milli INTEGER NOT NULL CHECK (cantidad_milli > 0),
        precio_usd INTEGER NOT NULL CHECK (precio_usd >= 0),
        costo_usd INTEGER,
        alicuota_cent INTEGER NOT NULL,
        monto_usd INTEGER NOT NULL,
        monto_bs INTEGER)`,
      `CREATE TABLE documento_impuestos (
        documento_id INTEGER NOT NULL REFERENCES documentos(id),
        alicuota_cent INTEGER NOT NULL,
        base_usd INTEGER NOT NULL, iva_usd INTEGER NOT NULL, base_bs INTEGER NOT NULL, iva_bs INTEGER NOT NULL,
        PRIMARY KEY (documento_id, alicuota_cent))`,
      // ---- Protecciones DENTRO de la base de datos (valen aunque la aplicación tenga un error). Solo documentos REALES.
      `CREATE TRIGGER doc_no_borrar BEFORE DELETE ON documentos
        WHEN old.modo = 'REAL' AND old.estado <> 'BORRADOR'
        BEGIN SELECT RAISE(ABORT, 'Documento emitido: no se puede borrar, solo anular.'); END`,
      `CREATE TRIGGER doc_inmutable BEFORE UPDATE ON documentos
        WHEN old.modo = 'REAL' AND old.estado <> 'BORRADOR' AND (
          old.estado = 'ANULADO'
          OR new.estado NOT IN ('EMITIDO', 'FACTURADO', 'ANULADO')
          OR (old.estado = 'FACTURADO' AND new.estado <> 'FACTURADO')
          OR new.tipo IS NOT old.tipo
  OR new.modo IS NOT old.modo
  OR new.numero IS NOT old.numero
  OR new.control_interno IS NOT old.control_interno
  OR new.presupuesto_id IS NOT old.presupuesto_id
  OR new.cliente_id IS NOT old.cliente_id
  OR new.cliente_rif IS NOT old.cliente_rif
  OR new.cliente_nombre IS NOT old.cliente_nombre
  OR new.cliente_direccion IS NOT old.cliente_direccion
  OR new.cliente_whatsapp IS NOT old.cliente_whatsapp
  OR new.cliente_email IS NOT old.cliente_email
  OR new.nota IS NOT old.nota
  OR new.fecha_emision IS NOT old.fecha_emision
  OR new.emitido_en IS NOT old.emitido_en
  OR new.tasa_e8 IS NOT old.tasa_e8
  OR new.tasa_cargada_en IS NOT old.tasa_cargada_en
  OR new.subtotal_usd IS NOT old.subtotal_usd
  OR new.iva_usd IS NOT old.iva_usd
  OR new.total_usd IS NOT old.total_usd
  OR new.subtotal_bs IS NOT old.subtotal_bs
  OR new.iva_bs IS NOT old.iva_bs
  OR new.total_bs IS NOT old.total_bs
  OR new.costo_total_usd IS NOT old.costo_total_usd
  OR new.parametros_json IS NOT old.parametros_json
  OR new.emisor_json IS NOT old.emisor_json
  OR new.creado_en IS NOT old.creado_en
  OR new.creado_por IS NOT old.creado_por)
        BEGIN SELECT RAISE(ABORT, 'Documento emitido: no se puede modificar, solo anular.'); END`,
      `CREATE TRIGGER documento_renglones_insert_emitido BEFORE INSERT ON documento_renglones
        WHEN (SELECT estado FROM documentos WHERE id = new.documento_id) <> 'BORRADOR'
         AND (SELECT modo FROM documentos WHERE id = new.documento_id) = 'REAL'
        BEGIN SELECT RAISE(ABORT, 'Documento emitido: sus renglones no se pueden cambiar.'); END`,
      `CREATE TRIGGER documento_renglones_update_emitido BEFORE UPDATE ON documento_renglones
        WHEN (SELECT estado FROM documentos WHERE id = old.documento_id) <> 'BORRADOR'
         AND (SELECT modo FROM documentos WHERE id = old.documento_id) = 'REAL'
        BEGIN SELECT RAISE(ABORT, 'Documento emitido: sus renglones no se pueden cambiar.'); END`,
      `CREATE TRIGGER documento_renglones_delete_emitido BEFORE DELETE ON documento_renglones
        WHEN (SELECT estado FROM documentos WHERE id = old.documento_id) <> 'BORRADOR'
         AND (SELECT modo FROM documentos WHERE id = old.documento_id) = 'REAL'
        BEGIN SELECT RAISE(ABORT, 'Documento emitido: sus renglones no se pueden cambiar.'); END`,
      `CREATE TRIGGER documento_impuestos_insert_emitido BEFORE INSERT ON documento_impuestos
        WHEN (SELECT estado FROM documentos WHERE id = new.documento_id) <> 'BORRADOR'
         AND (SELECT modo FROM documentos WHERE id = new.documento_id) = 'REAL'
        BEGIN SELECT RAISE(ABORT, 'Documento emitido: sus renglones no se pueden cambiar.'); END`,
      `CREATE TRIGGER documento_impuestos_update_emitido BEFORE UPDATE ON documento_impuestos
        WHEN (SELECT estado FROM documentos WHERE id = old.documento_id) <> 'BORRADOR'
         AND (SELECT modo FROM documentos WHERE id = old.documento_id) = 'REAL'
        BEGIN SELECT RAISE(ABORT, 'Documento emitido: sus renglones no se pueden cambiar.'); END`,
      `CREATE TRIGGER documento_impuestos_delete_emitido BEFORE DELETE ON documento_impuestos
        WHEN (SELECT estado FROM documentos WHERE id = old.documento_id) <> 'BORRADOR'
         AND (SELECT modo FROM documentos WHERE id = old.documento_id) = 'REAL'
        BEGIN SELECT RAISE(ABORT, 'Documento emitido: sus renglones no se pueden cambiar.'); END`,
    ],
  },
  {
    id: "0005_pagos",
    sql: [
      // Condición de pago: se fija al emitir la factura (contado o crédito con días de plazo).
      `ALTER TABLE documentos ADD COLUMN condicion TEXT NOT NULL DEFAULT 'CONTADO' CHECK (condicion IN ('CONTADO', 'CREDITO'))`,
      `ALTER TABLE documentos ADD COLUMN dias_credito INTEGER`,
      `ALTER TABLE documentos ADD COLUMN vence_el TEXT`,
      `DROP TRIGGER doc_inmutable`,
      // Las facturas ya emitidas (Fase 3) reciben vencimiento = su fecha de emisión (se hace con la protección apagada, antes de recrearla).
      `UPDATE documentos SET vence_el = fecha_emision WHERE tipo = 'FACTURA' AND estado <> 'BORRADOR' AND vence_el IS NULL`,
      `CREATE TRIGGER doc_inmutable BEFORE UPDATE ON documentos
        WHEN old.modo = 'REAL' AND old.estado <> 'BORRADOR' AND (
          old.estado = 'ANULADO'
          OR new.estado NOT IN ('EMITIDO', 'FACTURADO', 'ANULADO')
          OR (old.estado = 'FACTURADO' AND new.estado <> 'FACTURADO')
          OR new.tipo IS NOT old.tipo
          OR new.modo IS NOT old.modo
          OR new.numero IS NOT old.numero
          OR new.control_interno IS NOT old.control_interno
          OR new.presupuesto_id IS NOT old.presupuesto_id
          OR new.cliente_id IS NOT old.cliente_id
          OR new.cliente_rif IS NOT old.cliente_rif
          OR new.cliente_nombre IS NOT old.cliente_nombre
          OR new.cliente_direccion IS NOT old.cliente_direccion
          OR new.cliente_whatsapp IS NOT old.cliente_whatsapp
          OR new.cliente_email IS NOT old.cliente_email
          OR new.nota IS NOT old.nota
          OR new.fecha_emision IS NOT old.fecha_emision
          OR new.emitido_en IS NOT old.emitido_en
          OR new.tasa_e8 IS NOT old.tasa_e8
          OR new.tasa_cargada_en IS NOT old.tasa_cargada_en
          OR new.subtotal_usd IS NOT old.subtotal_usd
          OR new.iva_usd IS NOT old.iva_usd
          OR new.total_usd IS NOT old.total_usd
          OR new.subtotal_bs IS NOT old.subtotal_bs
          OR new.iva_bs IS NOT old.iva_bs
          OR new.total_bs IS NOT old.total_bs
          OR new.costo_total_usd IS NOT old.costo_total_usd
          OR new.parametros_json IS NOT old.parametros_json
          OR new.emisor_json IS NOT old.emisor_json
          OR new.creado_en IS NOT old.creado_en
          OR new.creado_por IS NOT old.creado_por
          OR new.condicion IS NOT old.condicion
          OR new.dias_credito IS NOT old.dias_credito
          OR new.vence_el IS NOT old.vence_el)
        BEGIN SELECT RAISE(ABORT, 'Documento emitido: no se puede modificar, solo anular.'); END`,
      // Pagos: el saldo NO se guarda, se calcula (total - pagos vigentes), así nunca puede quedar desfasado.
      `CREATE TABLE pagos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        documento_id INTEGER NOT NULL REFERENCES documentos(id),
        modo TEXT NOT NULL CHECK (modo IN ('PRACTICA', 'REAL')),
        numero INTEGER,
        metodo TEXT NOT NULL CHECK (metodo IN ('PAGO_MOVIL', 'TRANSFERENCIA', 'EFECTIVO', 'ZELLE', 'BINANCE', 'PAYPAL', 'OTRO')),
        moneda TEXT NOT NULL CHECK (moneda IN ('USD', 'BS')),
        monto_recibido INTEGER NOT NULL CHECK (monto_recibido > 0),
        tasa_e8 INTEGER,
        monto_usd INTEGER NOT NULL CHECK (monto_usd > 0),
        saldo_despues_usd INTEGER NOT NULL,
        referencia TEXT, nota TEXT,
        fecha_pago TEXT NOT NULL,
        registrado_en TEXT NOT NULL, registrado_por INTEGER,
        reglas_json TEXT,
        estado TEXT NOT NULL DEFAULT 'VIGENTE' CHECK (estado IN ('VIGENTE', 'ANULADO')),
        anulado_en TEXT, anulado_por INTEGER, motivo_anulacion TEXT)`,
      `CREATE UNIQUE INDEX idx_pago_numero ON pagos(modo, numero) WHERE numero IS NOT NULL`,
      `CREATE INDEX idx_pago_documento ON pagos(documento_id)`,
      `CREATE TRIGGER pago_no_borrar BEFORE DELETE ON pagos WHEN old.modo = 'REAL'
        BEGIN SELECT RAISE(ABORT, 'Un pago registrado no se borra: se anula.'); END`,
      `CREATE TRIGGER pago_inmutable BEFORE UPDATE ON pagos
        WHEN old.modo = 'REAL' AND (
          old.estado = 'ANULADO'
          OR new.estado NOT IN ('VIGENTE', 'ANULADO')
          OR new.documento_id IS NOT old.documento_id
          OR new.modo IS NOT old.modo
          OR new.numero IS NOT old.numero
          OR new.metodo IS NOT old.metodo
          OR new.moneda IS NOT old.moneda
          OR new.monto_recibido IS NOT old.monto_recibido
          OR new.tasa_e8 IS NOT old.tasa_e8
          OR new.monto_usd IS NOT old.monto_usd
          OR new.saldo_despues_usd IS NOT old.saldo_despues_usd
          OR new.referencia IS NOT old.referencia
          OR new.nota IS NOT old.nota
          OR new.fecha_pago IS NOT old.fecha_pago
          OR new.registrado_en IS NOT old.registrado_en
          OR new.registrado_por IS NOT old.registrado_por
          OR new.reglas_json IS NOT old.reglas_json)
        BEGIN SELECT RAISE(ABORT, 'Pago registrado: solo se puede anular.'); END`,
      `INSERT INTO contadores (clave) VALUES ('RECIBO:PRACTICA'), ('RECIBO:REAL')`,
      `INSERT INTO parametros_fiscales (clave, vigente_desde, valor, nota) VALUES
        ('leyenda_recibo', '2000-01-01', 'Recibo de pago: comprobante interno de cobro, sin valor fiscal.', 'Texto del recibo en PDF')`,
      // Datos de cobro con campos fijos por método (antes eran texto libre en Ajustes).
      `CREATE TABLE metodos_cobro (metodo TEXT PRIMARY KEY, activo INTEGER NOT NULL DEFAULT 0, datos_json TEXT NOT NULL DEFAULT '{}')`,
      `INSERT INTO metodos_cobro (metodo) VALUES ('PAGO_MOVIL'), ('TRANSFERENCIA'), ('ZELLE'), ('BINANCE'), ('PAYPAL'), ('EFECTIVO')`,
      // Lo que ya habías escrito en Ajustes se conserva como nota del método.
      `UPDATE metodos_cobro SET activo = 1, datos_json = json_object('nota', (SELECT datos_pago_movil FROM perfil_emisor WHERE id = 1))
        WHERE metodo = 'PAGO_MOVIL' AND (SELECT COALESCE(datos_pago_movil, '') FROM perfil_emisor WHERE id = 1) <> ''`,
      // Lo que ya habías escrito en Ajustes se conserva como nota del método.
      `UPDATE metodos_cobro SET activo = 1, datos_json = json_object('nota', (SELECT datos_transferencia FROM perfil_emisor WHERE id = 1))
        WHERE metodo = 'TRANSFERENCIA' AND (SELECT COALESCE(datos_transferencia, '') FROM perfil_emisor WHERE id = 1) <> ''`,
      // Lo que ya habías escrito en Ajustes se conserva como nota del método.
      `UPDATE metodos_cobro SET activo = 1, datos_json = json_object('nota', (SELECT datos_zelle FROM perfil_emisor WHERE id = 1))
        WHERE metodo = 'ZELLE' AND (SELECT COALESCE(datos_zelle, '') FROM perfil_emisor WHERE id = 1) <> ''`,
      // Lo que ya habías escrito en Ajustes se conserva como nota del método.
      `UPDATE metodos_cobro SET activo = 1, datos_json = json_object('nota', (SELECT datos_binance FROM perfil_emisor WHERE id = 1))
        WHERE metodo = 'BINANCE' AND (SELECT COALESCE(datos_binance, '') FROM perfil_emisor WHERE id = 1) <> ''`,
      // Lo que ya habías escrito en Ajustes se conserva como nota del método.
      `UPDATE metodos_cobro SET activo = 1, datos_json = json_object('nota', (SELECT datos_paypal FROM perfil_emisor WHERE id = 1))
        WHERE metodo = 'PAYPAL' AND (SELECT COALESCE(datos_paypal, '') FROM perfil_emisor WHERE id = 1) <> ''`,
    ],
  },
  {
    id: "0006_existencias",
    antes: apartarComprasViejas,
    sql: [
      // Control de existencias por producto. Los productos que ya tienes quedan SIN control (nada de lo que vendes hoy se bloquea)
      // hasta que cargues su cantidad; al registrar una compra o una carga, el producto pasa a controlarse.
      `ALTER TABLE catalogo ADD COLUMN controla_stock INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE catalogo ADD COLUMN stock_minimo_milli INTEGER`,
      // Truco de seguridad: insertar aquí una fila con ok = 0 falla a propósito y deshace TODO el lote (todo o nada).
      `CREATE TABLE verificaciones (ok INTEGER NOT NULL CHECK (ok = 1))`,
      `CREATE TABLE proveedores (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        rif TEXT NOT NULL UNIQUE,
        nombre TEXT NOT NULL,
        direccion TEXT, whatsapp TEXT, email TEXT,
        creado_en TEXT DEFAULT (datetime('now')))`,
      // Factura de compra del proveedor. Los renglones quedan dentro de la compra (renglones_json) y no se pueden cambiar.
      `CREATE TABLE compras (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        modo TEXT NOT NULL CHECK (modo IN ('PRACTICA', 'REAL')),
        proveedor_id INTEGER NOT NULL REFERENCES proveedores(id),
        proveedor_rif TEXT NOT NULL, proveedor_nombre TEXT NOT NULL,
        factura_numero TEXT NOT NULL, control_numero TEXT,
        fecha TEXT NOT NULL,
        estado TEXT NOT NULL DEFAULT 'REGISTRADA' CHECK (estado IN ('REGISTRADA', 'ANULADA')),
        subtotal_usd INTEGER NOT NULL, iva_usd INTEGER NOT NULL, total_usd INTEGER NOT NULL,
        nota TEXT, renglones_json TEXT NOT NULL,
        registrado_en TEXT NOT NULL, registrado_por INTEGER,
        anulado_en TEXT, anulado_por INTEGER, motivo_anulacion TEXT)`,
      `CREATE UNIQUE INDEX idx_compra_factura ON compras(proveedor_id, factura_numero) WHERE estado = 'REGISTRADA'`,
      // Libro de existencias: cada entrada o salida es un movimiento que NUNCA se edita ni se borra (se corrige con otro).
      // Existencias = suma de cantidades; valor = suma de valores; costo promedio = valor / existencias.
      `CREATE TABLE movimientos_stock (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        producto_id INTEGER NOT NULL REFERENCES catalogo(id),
        modo TEXT NOT NULL CHECK (modo IN ('PRACTICA', 'REAL')),
        tipo TEXT NOT NULL CHECK (tipo IN ('COMPRA', 'CARGA', 'VENTA', 'DEVOLUCION_VENTA', 'ANULACION_COMPRA', 'AJUSTE')),
        motivo TEXT CHECK (motivo IS NULL OR motivo IN ('DANADO', 'PERDIDO', 'GARANTIA', 'USO_INTERNO', 'SOBRANTE')),
        cantidad_milli INTEGER NOT NULL CHECK (cantidad_milli <> 0),
        valor_usd INTEGER NOT NULL,
        documento_id INTEGER REFERENCES documentos(id),
        compra_id INTEGER REFERENCES compras(id),
        nota TEXT,
        fecha TEXT NOT NULL, creado_en TEXT NOT NULL, creado_por INTEGER)`,
      `CREATE INDEX idx_mov_producto ON movimientos_stock(producto_id)`,
      `CREATE INDEX idx_mov_documento ON movimientos_stock(documento_id)`,
      `CREATE TRIGGER mov_no_cambiar BEFORE UPDATE ON movimientos_stock WHEN old.modo = 'REAL'
        BEGIN SELECT RAISE(ABORT, 'Un movimiento de existencias no se modifica: se corrige con otro movimiento.'); END`,
      `CREATE TRIGGER mov_no_borrar BEFORE DELETE ON movimientos_stock WHEN old.modo = 'REAL'
        BEGIN SELECT RAISE(ABORT, 'Un movimiento de existencias no se borra: se corrige con otro movimiento.'); END`,
      `CREATE TRIGGER compra_no_borrar BEFORE DELETE ON compras WHEN old.modo = 'REAL'
        BEGIN SELECT RAISE(ABORT, 'Una compra registrada no se borra: se anula.'); END`,
      `CREATE TRIGGER compra_inmutable BEFORE UPDATE ON compras
        WHEN old.modo = 'REAL' AND (
          old.estado = 'ANULADA'
          OR new.estado NOT IN ('REGISTRADA', 'ANULADA')
          OR new.modo IS NOT old.modo OR new.proveedor_id IS NOT old.proveedor_id OR new.proveedor_rif IS NOT old.proveedor_rif
          OR new.proveedor_nombre IS NOT old.proveedor_nombre OR new.factura_numero IS NOT old.factura_numero OR new.control_numero IS NOT old.control_numero
          OR new.fecha IS NOT old.fecha OR new.subtotal_usd IS NOT old.subtotal_usd OR new.iva_usd IS NOT old.iva_usd OR new.total_usd IS NOT old.total_usd
          OR new.nota IS NOT old.nota OR new.renglones_json IS NOT old.renglones_json OR new.registrado_en IS NOT old.registrado_en OR new.registrado_por IS NOT old.registrado_por)
        BEGIN SELECT RAISE(ABORT, 'Compra registrada: solo se puede anular.'); END`,
      `INSERT INTO parametros_fiscales (clave, vigente_desde, valor, nota) VALUES
        ('motivos_ajuste', '2000-01-01', 'DANADO,PERDIDO,GARANTIA,USO_INTERNO,SOBRANTE', 'Motivos permitidos para ajustar existencias')`,
    ],
  },
  {
    // Fase 6.1: las compras guardan la tasa BCV de la fecha de la factura y sus montos en bolívares (libro de compras legal, en Bs).
    // Las compras anteriores quedan con estos campos vacíos a propósito: NO se les inventa una tasa (en modo real no se pueden tocar).
    id: "0007_compras_bs",
    sql: [
      `ALTER TABLE compras ADD COLUMN tasa_e8 INTEGER`,
      `ALTER TABLE compras ADD COLUMN subtotal_bs INTEGER`,
      `ALTER TABLE compras ADD COLUMN iva_bs INTEGER`,
      `ALTER TABLE compras ADD COLUMN total_bs INTEGER`,
      // Base e IVA por alícuota de cada compra (igual que documento_impuestos en las ventas): de aquí sale el libro de compras
      `CREATE TABLE compra_impuestos (
        compra_id INTEGER NOT NULL REFERENCES compras(id),
        alicuota_cent INTEGER NOT NULL,
        base_usd INTEGER NOT NULL, iva_usd INTEGER NOT NULL,
        base_bs INTEGER NOT NULL, iva_bs INTEGER NOT NULL,
        PRIMARY KEY (compra_id, alicuota_cent))`,
      `CREATE TRIGGER compra_impuestos_no_cambiar BEFORE UPDATE ON compra_impuestos
        WHEN (SELECT modo FROM compras WHERE id = old.compra_id) = 'REAL'
        BEGIN SELECT RAISE(ABORT, 'Compra registrada: sus impuestos no se pueden cambiar.'); END`,
      `CREATE TRIGGER compra_impuestos_no_borrar BEFORE DELETE ON compra_impuestos
        WHEN (SELECT modo FROM compras WHERE id = old.compra_id) = 'REAL'
        BEGIN SELECT RAISE(ABORT, 'Compra registrada: sus impuestos no se pueden borrar.'); END`,
      // La tasa y los montos en Bs también quedan protegidos: se vuelve a crear el candado de compras con las columnas nuevas
      `DROP TRIGGER compra_inmutable`,
      `CREATE TRIGGER compra_inmutable BEFORE UPDATE ON compras
        WHEN old.modo = 'REAL' AND (
          old.estado = 'ANULADA'
          OR new.estado NOT IN ('REGISTRADA', 'ANULADA')
          OR new.modo IS NOT old.modo OR new.proveedor_id IS NOT old.proveedor_id OR new.proveedor_rif IS NOT old.proveedor_rif
          OR new.proveedor_nombre IS NOT old.proveedor_nombre OR new.factura_numero IS NOT old.factura_numero OR new.control_numero IS NOT old.control_numero
          OR new.fecha IS NOT old.fecha OR new.subtotal_usd IS NOT old.subtotal_usd OR new.iva_usd IS NOT old.iva_usd OR new.total_usd IS NOT old.total_usd
          OR new.tasa_e8 IS NOT old.tasa_e8 OR new.subtotal_bs IS NOT old.subtotal_bs OR new.iva_bs IS NOT old.iva_bs OR new.total_bs IS NOT old.total_bs
          OR new.nota IS NOT old.nota OR new.renglones_json IS NOT old.renglones_json OR new.registrado_en IS NOT old.registrado_en OR new.registrado_por IS NOT old.registrado_por)
        BEGIN SELECT RAISE(ABORT, 'Compra registrada: solo se puede anular.'); END`,
    ],
  },
  {
    // Fase 7.1: usuarios con roles (ADMIN / SUPERVISOR / CAJERO / BODEGA), desactivar sin borrar, cambio obligatorio de clave y código de recuperación.
    // El rol 'ADMIN' de siempre sigue siendo el dueño: ninguna cuenta existente cambia ni pierde acceso.
    id: "0008_usuarios_roles",
    sql: [
      `ALTER TABLE usuarios ADD COLUMN activo INTEGER NOT NULL DEFAULT 1`,
      `ALTER TABLE usuarios ADD COLUMN debe_cambiar_clave INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE usuarios ADD COLUMN codigo_recuperacion_hash TEXT`,
    ],
  },
  {
    // Fase 7.3: medio de facturación (máquina fiscal o imprenta digital, uno solo a la vez) y registro del número fiscal de cada factura.
    // El interruptor lo cambia solo el dueño y queda en un historial; cada factura guarda con qué medio se emitió y ese dato ya no se puede cambiar.
    id: "0009_medio_facturacion",
    sql: [
      `ALTER TABLE perfil_emisor ADD COLUMN medio_facturacion TEXT NOT NULL DEFAULT 'SIN_DEFINIR'`,
      `CREATE TABLE medio_historial (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        medio_anterior TEXT NOT NULL, medio_nuevo TEXT NOT NULL, motivo TEXT,
        cambiado_por INTEGER, cambiado_en TEXT NOT NULL)`,
      `ALTER TABLE documentos ADD COLUMN medio TEXT`,        // NULL = emitida antes de definir el medio
      `ALTER TABLE documentos ADD COLUMN fiscal_serial TEXT`, // serial de la máquina fiscal (solo máquina fiscal)
      // Un mismo número fiscal (de una misma máquina) no puede estar en dos facturas
      `CREATE UNIQUE INDEX documentos_fiscal_unico ON documentos (COALESCE(fiscal_serial, ''), control_fiscal) WHERE control_fiscal IS NOT NULL`,
      // El candado de facturas emitidas ahora también protege el medio y el número fiscal: el número fiscal solo se puede poner UNA vez (de vacío a un valor)
      `DROP TRIGGER doc_inmutable`,
      `CREATE TRIGGER doc_inmutable BEFORE UPDATE ON documentos
        WHEN old.modo = 'REAL' AND old.estado <> 'BORRADOR' AND (
          old.estado = 'ANULADO'
          OR new.estado NOT IN ('EMITIDO', 'FACTURADO', 'ANULADO')
          OR (old.estado = 'FACTURADO' AND new.estado <> 'FACTURADO')
          OR new.tipo IS NOT old.tipo
          OR new.modo IS NOT old.modo
          OR new.numero IS NOT old.numero
          OR new.control_interno IS NOT old.control_interno
          OR new.presupuesto_id IS NOT old.presupuesto_id
          OR new.cliente_id IS NOT old.cliente_id
          OR new.cliente_rif IS NOT old.cliente_rif
          OR new.cliente_nombre IS NOT old.cliente_nombre
          OR new.cliente_direccion IS NOT old.cliente_direccion
          OR new.cliente_whatsapp IS NOT old.cliente_whatsapp
          OR new.cliente_email IS NOT old.cliente_email
          OR new.nota IS NOT old.nota
          OR new.fecha_emision IS NOT old.fecha_emision
          OR new.emitido_en IS NOT old.emitido_en
          OR new.tasa_e8 IS NOT old.tasa_e8
          OR new.tasa_cargada_en IS NOT old.tasa_cargada_en
          OR new.subtotal_usd IS NOT old.subtotal_usd
          OR new.iva_usd IS NOT old.iva_usd
          OR new.total_usd IS NOT old.total_usd
          OR new.subtotal_bs IS NOT old.subtotal_bs
          OR new.iva_bs IS NOT old.iva_bs
          OR new.total_bs IS NOT old.total_bs
          OR new.costo_total_usd IS NOT old.costo_total_usd
          OR new.parametros_json IS NOT old.parametros_json
          OR new.emisor_json IS NOT old.emisor_json
          OR new.creado_en IS NOT old.creado_en
          OR new.creado_por IS NOT old.creado_por
          OR new.condicion IS NOT old.condicion
          OR new.dias_credito IS NOT old.dias_credito
          OR new.vence_el IS NOT old.vence_el
          OR new.medio IS NOT old.medio
          OR (new.control_fiscal IS NOT old.control_fiscal AND (old.control_fiscal IS NOT NULL OR old.medio IS NULL))
          OR (new.fiscal_serial IS NOT old.fiscal_serial AND (old.fiscal_serial IS NOT NULL OR old.medio IS NOT 'MAQUINA_FISCAL')))
        BEGIN SELECT RAISE(ABORT, 'Documento emitido: no se puede modificar, solo anular.'); END`,
    ],
  },
  {
    // Fase 7.3.1: la máquina fiscal se configura UNA vez (serial fijo + último número usado, para que el número fiscal sea correlativo) y la imprenta digital
    // guarda sus datos de conexión (la clave va aparte y NO sale en los respaldos).
    id: "0010_maquina_y_imprenta",
    sql: [
      `ALTER TABLE perfil_emisor ADD COLUMN maquina_serial TEXT`,
      `ALTER TABLE perfil_emisor ADD COLUMN maquina_ultimo INTEGER NOT NULL DEFAULT 0`,
      `CREATE TABLE integraciones (clave TEXT PRIMARY KEY, valor TEXT NOT NULL, actualizado_en TEXT NOT NULL)`,
    ],
  },
  {
    // Fase 8: IGTF (3%) activable/desactivable por factura y Devoluciones mediante Nota de Crédito según leyes venezolanas (SENIAT Providencia 0071).
    id: "0011_igtf_y_notas_credito",
    sql: [
      `ALTER TABLE perfil_emisor ADD COLUMN igtf_activo INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE documentos ADD COLUMN aplica_igtf INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE documentos ADD COLUMN igtf_alicuota_cent INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE documentos ADD COLUMN igtf_usd INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE documentos ADD COLUMN igtf_bs INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE documentos ADD COLUMN es_nota_credito INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE documentos ADD COLUMN factura_afectada_id INTEGER REFERENCES documentos(id)`,
      `ALTER TABLE documentos ADD COLUMN motivo_nc TEXT`,
      `INSERT OR IGNORE INTO contadores (clave) VALUES ('NOTA_CREDITO:PRACTICA'), ('NOTA_CREDITO:REAL')`,
      `INSERT OR IGNORE INTO parametros_fiscales (clave, vigente_desde, valor, nota) VALUES
        ('igtf_alicuota_cent', '2000-01-01', '300', 'Alícuota de IGTF (% x 100): 3% para pagos en divisas o criptoactivos')`,
      `DROP INDEX IF EXISTS idx_doc_numero`,
      `CREATE UNIQUE INDEX idx_doc_numero ON documentos(tipo, es_nota_credito, modo, numero) WHERE numero IS NOT NULL`,
      `CREATE INDEX IF NOT EXISTS idx_doc_afectada ON documentos(factura_afectada_id) WHERE factura_afectada_id IS NOT NULL`,
      `DROP TRIGGER doc_inmutable`,
      `CREATE TRIGGER doc_inmutable BEFORE UPDATE ON documentos
        WHEN old.modo = 'REAL' AND old.estado <> 'BORRADOR' AND (
          old.estado = 'ANULADO'
          OR new.estado NOT IN ('EMITIDO', 'FACTURADO', 'ANULADO')
          OR (old.estado = 'FACTURADO' AND new.estado <> 'FACTURADO')
          OR new.tipo IS NOT old.tipo
          OR new.es_nota_credito IS NOT old.es_nota_credito
          OR new.factura_afectada_id IS NOT old.factura_afectada_id
          OR new.motivo_nc IS NOT old.motivo_nc
          OR new.modo IS NOT old.modo
          OR new.numero IS NOT old.numero
          OR new.control_interno IS NOT old.control_interno
          OR new.presupuesto_id IS NOT old.presupuesto_id
          OR new.cliente_id IS NOT old.cliente_id
          OR new.cliente_rif IS NOT old.cliente_rif
          OR new.cliente_nombre IS NOT old.cliente_nombre
          OR new.cliente_direccion IS NOT old.cliente_direccion
          OR new.cliente_whatsapp IS NOT old.cliente_whatsapp
          OR new.cliente_email IS NOT old.cliente_email
          OR new.nota IS NOT old.nota
          OR new.fecha_emision IS NOT old.fecha_emision
          OR new.emitido_en IS NOT old.emitido_en
          OR new.tasa_e8 IS NOT old.tasa_e8
          OR new.tasa_cargada_en IS NOT old.tasa_cargada_en
          OR new.subtotal_usd IS NOT old.subtotal_usd
          OR new.iva_usd IS NOT old.iva_usd
          OR new.aplica_igtf IS NOT old.aplica_igtf
          OR new.igtf_alicuota_cent IS NOT old.igtf_alicuota_cent
          OR new.igtf_usd IS NOT old.igtf_usd
          OR new.total_usd IS NOT old.total_usd
          OR new.subtotal_bs IS NOT old.subtotal_bs
          OR new.iva_bs IS NOT old.iva_bs
          OR new.igtf_bs IS NOT old.igtf_bs
          OR new.total_bs IS NOT old.total_bs
          OR new.costo_total_usd IS NOT old.costo_total_usd
          OR new.parametros_json IS NOT old.parametros_json
          OR new.emisor_json IS NOT old.emisor_json
          OR new.creado_en IS NOT old.creado_en
          OR new.creado_por IS NOT old.creado_por
          OR new.condicion IS NOT old.condicion
          OR new.dias_credito IS NOT old.dias_credito
          OR new.vence_el IS NOT old.vence_el
          OR new.medio IS NOT old.medio
          OR (new.control_fiscal IS NOT old.control_fiscal AND (old.control_fiscal IS NOT NULL OR old.medio IS NULL))
          OR (new.fiscal_serial IS NOT old.fiscal_serial AND (old.fiscal_serial IS NOT NULL OR old.medio IS NOT 'MAQUINA_FISCAL')))
        BEGIN SELECT RAISE(ABORT, 'Documento emitido: no se puede modificar, solo anular.'); END`,
    ],
  },
  {
    // Fase 9: Eliminación de máquina fiscal; solo dos metodologías digitales: APP_SENIAT (Aplicación SENIAT) e IMPRENTA_DIGITAL (API Imprenta Digital).
    id: "0012_solo_facturacion_digital",
    sql: [
      `UPDATE perfil_emisor SET medio_facturacion = 'APP_SENIAT', maquina_serial = NULL, maquina_ultimo = 0 WHERE medio_facturacion IN ('MAQUINA_FISCAL', 'SIN_DEFINIR')`,
      `UPDATE parametros_fiscales SET valor = 'FACTURA' WHERE clave = 'titulo_sin_control'`,
    ],
  },
  {
    // Fase 10: Ficha integral del Certificado RIF Digital SENIAT v2.0 y Cédula del Representante Legal / Dueño.
    id: "0013_ficha_rif_seniat_y_representante",
    sql: [
      `ALTER TABLE perfil_emisor ADD COLUMN firma_personal TEXT`,
      `ALTER TABLE perfil_emisor ADD COLUMN zona_postal TEXT`,
      `ALTER TABLE perfil_emisor ADD COLUMN sector_seniat TEXT`,
      `ALTER TABLE perfil_emisor ADD COLUMN rif_comprobante TEXT`,
      `ALTER TABLE perfil_emisor ADD COLUMN rif_fecha_inscripcion TEXT`,
      `ALTER TABLE perfil_emisor ADD COLUMN rif_fecha_actualizacion TEXT`,
      `ALTER TABLE perfil_emisor ADD COLUMN rif_codigo_firma TEXT`,
      `ALTER TABLE perfil_emisor ADD COLUMN representante_nombre TEXT`,
      `ALTER TABLE perfil_emisor ADD COLUMN representante_cedula TEXT`,
      `ALTER TABLE perfil_emisor ADD COLUMN representante_fecha_nac TEXT`,
      `ALTER TABLE perfil_emisor ADD COLUMN representante_estado_civil TEXT`,
      `ALTER TABLE perfil_emisor ADD COLUMN representante_cedula_venc TEXT`,
    ],
  },
  // Retenciones de IVA practicadas por Contribuyentes Especiales (Providencias SENIAT SNAT/2015/0049 y SNAT/2025/000054):
  // agrega es_retencion_iva (0/1) y comprobante_retencion (14 dígitos AAAAMMSSSSSSSS) a pagos y actualiza el trigger pago_inmutable.
  {
    id: "0014_retenciones_iva",
    sql: [
      `ALTER TABLE pagos ADD COLUMN es_retencion_iva INTEGER NOT NULL DEFAULT 0 CHECK (es_retencion_iva IN (0, 1))`,
      `ALTER TABLE pagos ADD COLUMN comprobante_retencion TEXT`,
      `DROP TRIGGER IF EXISTS pago_inmutable`,
      `CREATE TRIGGER pago_inmutable BEFORE UPDATE ON pagos WHEN old.modo = 'REAL' AND (old.estado = 'ANULADO' OR new.numero IS NOT old.numero OR new.documento_id IS NOT old.documento_id OR new.fecha_pago IS NOT old.fecha_pago OR new.metodo IS NOT old.metodo OR new.moneda IS NOT old.moneda OR new.monto_recibido IS NOT old.monto_recibido OR new.tasa_e8 IS NOT old.tasa_e8 OR new.monto_usd IS NOT old.monto_usd OR new.saldo_despues_usd IS NOT old.saldo_despues_usd OR new.referencia IS NOT old.referencia OR new.es_retencion_iva IS NOT old.es_retencion_iva OR new.comprobante_retencion IS NOT old.comprobante_retencion OR new.reglas_json IS NOT old.reglas_json OR new.modo IS NOT old.modo OR new.estado <> 'ANULADO' OR new.motivo_anulacion IS NULL OR length(trim(new.motivo_anulacion)) < 5) BEGIN SELECT RAISE(ABORT, 'Un pago emitido no se puede modificar; solo anularse con motivo'); END`,
    ],
  },
  // Paquete de Mejoras v3.4:
  // 1) Tasa BCV Automática/Manual y Cierre Mensual por Correo en perfil_emisor.
  // 2) Notas de Débito en Ventas (es_nota_debito + contador NOTA_DEBITO + índice único y trigger doc_inmutable).
  // 3) Retenciones de ISLR recibidas en Pagos (Decreto 1.808: es_retencion_islr + porcentaje_retencion + trigger pago_inmutable).
  {
    id: "0015_paquete_v3_4",
    sql: [
      `ALTER TABLE perfil_emisor ADD COLUMN tasa_bcv_modo TEXT NOT NULL DEFAULT 'AUTOMATICO' CHECK (tasa_bcv_modo IN ('AUTOMATICO', 'MANUAL'))`,
      `ALTER TABLE perfil_emisor ADD COLUMN cierre_mensual_correo INTEGER NOT NULL DEFAULT 1 CHECK (cierre_mensual_correo IN (0, 1))`,
      `ALTER TABLE perfil_emisor ADD COLUMN ultimo_cierre_correo TEXT`,
      `ALTER TABLE documentos ADD COLUMN es_nota_debito INTEGER NOT NULL DEFAULT 0 CHECK (es_nota_debito IN (0, 1))`,
      `INSERT OR IGNORE INTO contadores (clave, valor) VALUES ('NOTA_DEBITO:PRACTICA', 0), ('NOTA_DEBITO:REAL', 0)`,
      `DROP INDEX IF EXISTS idx_doc_numero`,
      `CREATE UNIQUE INDEX idx_doc_numero ON documentos(tipo, es_nota_credito, es_nota_debito, modo, numero) WHERE numero IS NOT NULL`,
      `ALTER TABLE pagos ADD COLUMN es_retencion_islr INTEGER NOT NULL DEFAULT 0 CHECK (es_retencion_islr IN (0, 1))`,
      `ALTER TABLE pagos ADD COLUMN porcentaje_retencion INTEGER`,
      `DROP TRIGGER IF EXISTS doc_inmutable`,
      `CREATE TRIGGER doc_inmutable BEFORE UPDATE ON documentos
        WHEN old.modo = 'REAL' AND old.estado <> 'BORRADOR' AND (
          old.estado = 'ANULADO'
          OR new.estado NOT IN ('EMITIDO', 'FACTURADO', 'ANULADO')
          OR (old.estado = 'FACTURADO' AND new.estado <> 'FACTURADO')
          OR new.tipo IS NOT old.tipo
          OR new.es_nota_credito IS NOT old.es_nota_credito
          OR new.es_nota_debito IS NOT old.es_nota_debito
          OR new.factura_afectada_id IS NOT old.factura_afectada_id
          OR new.motivo_nc IS NOT old.motivo_nc
          OR new.modo IS NOT old.modo
          OR new.numero IS NOT old.numero
          OR new.control_interno IS NOT old.control_interno
          OR new.presupuesto_id IS NOT old.presupuesto_id
          OR new.cliente_id IS NOT old.cliente_id
          OR new.cliente_rif IS NOT old.cliente_rif
          OR new.cliente_nombre IS NOT old.cliente_nombre
          OR new.cliente_direccion IS NOT old.cliente_direccion
          OR new.cliente_whatsapp IS NOT old.cliente_whatsapp
          OR new.cliente_email IS NOT old.cliente_email
          OR new.nota IS NOT old.nota
          OR new.fecha_emision IS NOT old.fecha_emision
          OR new.emitido_en IS NOT old.emitido_en
          OR new.tasa_e8 IS NOT old.tasa_e8
          OR new.tasa_cargada_en IS NOT old.tasa_cargada_en
          OR new.subtotal_usd IS NOT old.subtotal_usd
          OR new.iva_usd IS NOT old.iva_usd
          OR new.aplica_igtf IS NOT old.aplica_igtf
          OR new.igtf_alicuota_cent IS NOT old.igtf_alicuota_cent
          OR new.igtf_usd IS NOT old.igtf_usd
          OR new.total_usd IS NOT old.total_usd
          OR new.subtotal_bs IS NOT old.subtotal_bs
          OR new.iva_bs IS NOT old.iva_bs
          OR new.igtf_bs IS NOT old.igtf_bs
          OR new.total_bs IS NOT old.total_bs
          OR new.costo_total_usd IS NOT old.costo_total_usd
          OR new.parametros_json IS NOT old.parametros_json
          OR new.emisor_json IS NOT old.emisor_json
          OR new.creado_en IS NOT old.creado_en
          OR new.creado_por IS NOT old.creado_por
          OR new.condicion IS NOT old.condicion
          OR new.dias_credito IS NOT old.dias_credito
          OR new.vence_el IS NOT old.vence_el
          OR new.medio IS NOT old.medio
          OR (new.control_fiscal IS NOT old.control_fiscal AND (old.control_fiscal IS NOT NULL OR old.medio IS NULL))
          OR (new.fiscal_serial IS NOT old.fiscal_serial AND (old.fiscal_serial IS NOT NULL OR old.medio IS NOT 'MAQUINA_FISCAL')))
        BEGIN SELECT RAISE(ABORT, 'Documento emitido: no se puede modificar, solo anular.'); END`,
      `DROP TRIGGER IF EXISTS pago_inmutable`,
      `CREATE TRIGGER pago_inmutable BEFORE UPDATE ON pagos WHEN old.modo = 'REAL' AND (old.estado = 'ANULADO' OR new.numero IS NOT old.numero OR new.documento_id IS NOT old.documento_id OR new.fecha_pago IS NOT old.fecha_pago OR new.metodo IS NOT old.metodo OR new.moneda IS NOT old.moneda OR new.monto_recibido IS NOT old.monto_recibido OR new.tasa_e8 IS NOT old.tasa_e8 OR new.monto_usd IS NOT old.monto_usd OR new.saldo_despues_usd IS NOT old.saldo_despues_usd OR new.referencia IS NOT old.referencia OR new.es_retencion_iva IS NOT old.es_retencion_iva OR new.es_retencion_islr IS NOT old.es_retencion_islr OR new.porcentaje_retencion IS NOT old.porcentaje_retencion OR new.comprobante_retencion IS NOT old.comprobante_retencion OR new.reglas_json IS NOT old.reglas_json OR new.modo IS NOT old.modo OR new.estado <> 'ANULADO' OR new.motivo_anulacion IS NULL OR length(trim(new.motivo_anulacion)) < 5) BEGIN SELECT RAISE(ABORT, 'Un pago emitido no se puede modificar; solo anularse con motivo'); END`,
    ],
  },
  // 0016: Escala Pro v4.0 (100 Empresas × 100 Facturas/día):
  // - Tabla `emisor_logos` deduplicada por SHA-256 (ahorra 98.5% de almacenamiento D1 al no repetir 150 KB de logo Base64 por factura)
  // - Índices compuestos SQLite para listados, reportes SENIAT, cuentas por cobrar, renglones, auditoría y limpieza de sesiones en < 5 ms
  {
    id: "0016_escala_pro_v4_0",
    sql: [
      `CREATE TABLE IF NOT EXISTS emisor_logos (
        hash TEXT PRIMARY KEY,
        logo_base64 TEXT NOT NULL,
        creado_en TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      `CREATE INDEX IF NOT EXISTS idx_renglones_doc ON documento_renglones(documento_id, orden)`,
      `CREATE INDEX IF NOT EXISTS idx_doc_modo_fecha ON documentos(modo, tipo, estado, fecha_emision DESC, id DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_doc_por_cobrar ON documentos(modo, tipo, es_nota_credito, estado, vence_el)`,
      `CREATE INDEX IF NOT EXISTS idx_pagos_modo_fecha ON pagos(modo, estado, fecha_pago DESC, id DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_auditoria_fecha ON auditoria(creado_en DESC, id DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_sesiones_expira ON sesiones(expira_en)`,
    ],
  },
  // 0017: Blindaje v4.1 (Recuperación de clave no destructiva anti-DoS + Conector Imprenta Digital):
  // - Agrega `clave_temporal_hash` y `clave_temporal_expira` en `usuarios` para que solicitar recuperación por correo
  //   NO sobrescriba la contraseña activa ni cierre las sesiones del usuario hasta que realmente inicie sesión con la clave temporal.
  {
    id: "0017_blindaje_v4_1",
    antes: async (db) => {
      const info = await db.prepare(`PRAGMA table_info(usuarios)`).all<{ name: string }>().catch(() => ({ results: [] }));
      const cols = new Set((info.results ?? []).map((c) => c.name));
      const alters: D1PreparedStatement[] = [];
      if (!cols.has("clave_temporal_hash")) {
        alters.push(db.prepare(`ALTER TABLE usuarios ADD COLUMN clave_temporal_hash TEXT`));
      }
      if (!cols.has("clave_temporal_expira")) {
        alters.push(db.prepare(`ALTER TABLE usuarios ADD COLUMN clave_temporal_expira INTEGER NOT NULL DEFAULT 0`));
      }
      if (alters.length) {
        try {
          await db.batch(alters);
        } catch (e) {
          if (!/duplicate column/i.test(String(e))) throw e;
        }
      }
      const verif = await db.prepare(`PRAGMA table_info(usuarios)`).all<{ name: string }>();
      const colsDespues = new Set((verif.results ?? []).map((c) => c.name));
      if (!colsDespues.has("clave_temporal_hash") || !colsDespues.has("clave_temporal_expira")) {
        throw new Error("Fallo de migración 0017: columnas clave_temporal_hash y clave_temporal_expira ausentes en usuarios.");
      }
    },
    sql: [
      `SELECT 1`,
    ],
  },
  // 0018: Lanzamiento Comercial v4.3 (2FA TOTP para Súper Admin):
  // - Agrega columnas en `usuarios` para secreto TOTP cifrado con MASTER_KEY, pendiente de activación, paso anti-replay y códigos de respaldo de un solo uso.
  {
    id: "0018_totp_2fa_v4_3",
    sql: [
      `ALTER TABLE usuarios ADD COLUMN totp_activo INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE usuarios ADD COLUMN totp_secreto TEXT`,
      `ALTER TABLE usuarios ADD COLUMN totp_pendiente TEXT`,
      `ALTER TABLE usuarios ADD COLUMN totp_ultimo_paso INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE usuarios ADD COLUMN totp_respaldo_json TEXT`,
    ],
  },
  // 0019: Regímenes Fiscales SENIAT v4.6 (Contribuyente Formal, Ordinario y Especial / SPE):
  // - Agrega `tipo_contribuyente` en `perfil_emisor` con valor por defecto ORDINARIO (compatible con empresas existentes).
  // - Sincroniza cuentas existentes que ya tenían `igtf_activo = 1` como ESPECIAL.
  {
    id: "0019_tipo_contribuyente_v4_6",
    sql: [
      `ALTER TABLE perfil_emisor ADD COLUMN tipo_contribuyente TEXT NOT NULL DEFAULT 'ORDINARIO' CHECK (tipo_contribuyente IN ('FORMAL', 'ORDINARIO', 'ESPECIAL'))`,
      `UPDATE perfil_emisor SET tipo_contribuyente = 'ESPECIAL' WHERE igtf_activo = 1`,
    ],
  },
  // 0020: Correo de Plataforma v4.7 (Historial por inquilino):
  // - Crea únicamente la tabla `correo_envios` dentro de la D1 de cada inquilino (las tablas globales `_mt_correos_*` viven solo en la D1 principal).
  {
    id: "0020_correo_historial_v4_7",
    sql: [
      `CREATE TABLE IF NOT EXISTS correo_envios (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        creado_en TEXT NOT NULL DEFAULT (datetime('now')),
        tipo TEXT NOT NULL DEFAULT 'GENERAL',
        destinatario TEXT NOT NULL DEFAULT '',
        asunto TEXT NOT NULL DEFAULT '',
        proveedor TEXT NOT NULL DEFAULT '',
        estado TEXT NOT NULL DEFAULT 'ENVIADO',
        motivo TEXT NOT NULL DEFAULT '',
        message_id TEXT DEFAULT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_correo_envios_fecha ON correo_envios(creado_en)`,
      `CREATE INDEX IF NOT EXISTS idx_correo_envios_msgid ON correo_envios(message_id)`,
    ],
  },
  // 0021: Imprenta Digital CG v5.1 (Trazabilidad ida/vuelta por documento y recargas de plan):
  // - Registra cada documento enviado/retornado por la Imprenta Digital (control_fiscal, pdf_url oficial, intentos, estado y anulación)
  //   sin modificar los triggers inmutables de `documentos`.
  // - Registra historial append-only de lotes/recargas contratados por el cliente con fecha pagada y vigencia.
  {
    id: "0021_imprenta_cg_v5_1",
    sql: [
      `CREATE TABLE IF NOT EXISTS imprenta_envios (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        documento_id INTEGER NOT NULL UNIQUE,
        proveedor TEXT NOT NULL DEFAULT '',
        proveedor_tipo TEXT NOT NULL DEFAULT 'CG_IMPRENTA',
        ambiente TEXT NOT NULL DEFAULT 'PRUEBAS',
        tipo_documento TEXT NOT NULL DEFAULT 'FACTURA',
        numero_documento TEXT NOT NULL DEFAULT '',
        numero_serie TEXT NOT NULL DEFAULT 'A',
        control_fiscal TEXT DEFAULT NULL,
        pdf_url TEXT DEFAULT NULL,
        estado TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (estado IN ('ENVIADO_OK', 'PENDIENTE', 'ERROR', 'ANULADO_OK')),
        intentos INTEGER NOT NULL DEFAULT 1,
        ultimo_error TEXT NOT NULL DEFAULT '',
        idempotency_key TEXT NOT NULL DEFAULT '',
        enviado_en TEXT NOT NULL DEFAULT (datetime('now')),
        retornado_en TEXT DEFAULT NULL,
        anulado_en TEXT DEFAULT NULL,
        actualizado_en TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      `CREATE INDEX IF NOT EXISTS idx_imprenta_envios_estado ON imprenta_envios(estado)`,
      `CREATE INDEX IF NOT EXISTS idx_imprenta_envios_control ON imprenta_envios(control_fiscal)`,
      `CREATE TABLE IF NOT EXISTS imprenta_plan_recargas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plan_nombre TEXT NOT NULL DEFAULT '',
        cantidad_numeros INTEGER NOT NULL DEFAULT 0 CHECK (cantidad_numeros >= 0),
        fecha_pago TEXT NOT NULL DEFAULT '',
        fecha_vence TEXT DEFAULT NULL,
        monto_usd_centavos INTEGER NOT NULL DEFAULT 0 CHECK (monto_usd_centavos >= 0),
        referencia TEXT NOT NULL DEFAULT '',
        nota TEXT NOT NULL DEFAULT '',
        registrado_por INTEGER DEFAULT NULL,
        creado_en TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      `CREATE INDEX IF NOT EXISTS idx_imprenta_recargas_fecha ON imprenta_plan_recargas(fecha_pago)`,
    ],
  },
  // 0022: Imprenta Digital v5.2 (The Factory HKA Emisión v2 + Sello Legal Inmutable SNAT/2024/000102):
  // - Agrega metadatos legales inmutables devueltos por la Imprenta Digital (fecha/hora exacta de asignación,
  //   razón social/RIF y autorización SENIAT de la imprenta) en `imprenta_envios`.
  {
    id: "0022_imprenta_legal_tfhka_v5_2",
    sql: [
      `ALTER TABLE imprenta_envios ADD COLUMN fecha_asignacion TEXT DEFAULT NULL`,
      `ALTER TABLE imprenta_envios ADD COLUMN hora_asignacion TEXT DEFAULT NULL`,
      `ALTER TABLE imprenta_envios ADD COLUMN imprenta_razon_social TEXT DEFAULT NULL`,
      `ALTER TABLE imprenta_envios ADD COLUMN imprenta_autorizacion TEXT DEFAULT NULL`,
    ],
  },
  // 0023: Imprenta Digital v5.2.1 (Unicidad Fiscal por Ámbito):
  // - Evita falsas colisiones de control_fiscal entre PRACTICA vs REAL, APP_SENIAT vs IMPRENTA_DIGITAL,
  //   Sandbox vs Producción, o entre distintos proveedores autorizados (CG vs The Factory HKA),
  //   manteniendo unicidad estricta dentro del mismo modo + medio + ámbito fiscal (fiscal_serial).
  // - Permite sellar `fiscal_serial` UNA SOLA VEZ (de NULL a valor inmutable) en IMPRENTA_DIGITAL.
  {
    id: "0023_fiscal_unico_ambito_v5_2_1",
    sql: [
      `DROP INDEX IF EXISTS documentos_fiscal_unico`,
      `CREATE UNIQUE INDEX documentos_fiscal_unico ON documentos (modo, COALESCE(medio, ''), COALESCE(fiscal_serial, ''), control_fiscal) WHERE control_fiscal IS NOT NULL`,
      `DROP TRIGGER IF EXISTS doc_inmutable`,
      `CREATE TRIGGER doc_inmutable BEFORE UPDATE ON documentos
        WHEN old.modo = 'REAL' AND old.estado <> 'BORRADOR' AND (
          old.estado = 'ANULADO'
          OR new.estado NOT IN ('EMITIDO', 'FACTURADO', 'ANULADO')
          OR (old.estado = 'FACTURADO' AND new.estado <> 'FACTURADO')
          OR new.tipo IS NOT old.tipo
          OR new.es_nota_credito IS NOT old.es_nota_credito
          OR new.es_nota_debito IS NOT old.es_nota_debito
          OR new.factura_afectada_id IS NOT old.factura_afectada_id
          OR new.motivo_nc IS NOT old.motivo_nc
          OR new.modo IS NOT old.modo
          OR new.numero IS NOT old.numero
          OR new.control_interno IS NOT old.control_interno
          OR new.presupuesto_id IS NOT old.presupuesto_id
          OR new.cliente_id IS NOT old.cliente_id
          OR new.cliente_rif IS NOT old.cliente_rif
          OR new.cliente_nombre IS NOT old.cliente_nombre
          OR new.cliente_direccion IS NOT old.cliente_direccion
          OR new.cliente_whatsapp IS NOT old.cliente_whatsapp
          OR new.cliente_email IS NOT old.cliente_email
          OR new.nota IS NOT old.nota
          OR new.fecha_emision IS NOT old.fecha_emision
          OR new.emitido_en IS NOT old.emitido_en
          OR new.tasa_e8 IS NOT old.tasa_e8
          OR new.tasa_cargada_en IS NOT old.tasa_cargada_en
          OR new.subtotal_usd IS NOT old.subtotal_usd
          OR new.iva_usd IS NOT old.iva_usd
          OR new.aplica_igtf IS NOT old.aplica_igtf
          OR new.igtf_alicuota_cent IS NOT old.igtf_alicuota_cent
          OR new.igtf_usd IS NOT old.igtf_usd
          OR new.total_usd IS NOT old.total_usd
          OR new.subtotal_bs IS NOT old.subtotal_bs
          OR new.iva_bs IS NOT old.iva_bs
          OR new.igtf_bs IS NOT old.igtf_bs
          OR new.total_bs IS NOT old.total_bs
          OR new.costo_total_usd IS NOT old.costo_total_usd
          OR new.parametros_json IS NOT old.parametros_json
          OR new.emisor_json IS NOT old.emisor_json
          OR new.creado_en IS NOT old.creado_en
          OR new.creado_por IS NOT old.creado_por
          OR new.condicion IS NOT old.condicion
          OR new.dias_credito IS NOT old.dias_credito
          OR new.vence_el IS NOT old.vence_el
          OR new.medio IS NOT old.medio
          OR (new.control_fiscal IS NOT old.control_fiscal AND (old.control_fiscal IS NOT NULL OR old.medio IS NULL))
          OR (new.fiscal_serial IS NOT old.fiscal_serial AND (old.fiscal_serial IS NOT NULL OR old.medio NOT IN ('MAQUINA_FISCAL', 'IMPRENTA_DIGITAL'))))
        BEGIN SELECT RAISE(ABORT, 'Documento emitido: no se puede modificar, solo anular.'); END`,
    ],
  },
  // 0024: Sección 8 Fiscal v5.6.1 (IGTF parcial en divisas SNAT/2022/000013 + Separación IVA 0%: Exento / Exonerado / No Sujeto Arts. 70 y 72 RLIVA):
  // - Agrega `igtf_base_usd` e `igtf_base_bs` en `documentos` (0 en filas históricas = fallback automático a subtotal + IVA)
  //   y los blinda dentro del trigger `doc_inmutable` en modo REAL.
  // - Agrega `tipo_exencion` ('EXENTA' | 'EXONERADA' | 'NO_SUJETA', defecto 'EXENTA') en `catalogo` y `documento_renglones`.
  // - Agrega desglose `exonerada_usd/bs` y `no_sujeta_usd/bs` en `documento_impuestos` y `compra_impuestos` preservando intactas las PKs
  //   y clasificando automáticamente los registros históricos 0% como EXENTA (exenta = base - exonerada - no_sujeta).
  {
    id: "0024_igtf_parcial_y_exenciones_iva",
    sql: [
      `ALTER TABLE catalogo ADD COLUMN tipo_exencion TEXT NOT NULL DEFAULT 'EXENTA' CHECK (tipo_exencion IN ('EXENTA', 'EXONERADA', 'NO_SUJETA'))`,
      `ALTER TABLE documentos ADD COLUMN igtf_base_usd INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE documentos ADD COLUMN igtf_base_bs INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE documento_renglones ADD COLUMN tipo_exencion TEXT NOT NULL DEFAULT 'EXENTA' CHECK (tipo_exencion IN ('EXENTA', 'EXONERADA', 'NO_SUJETA'))`,
      `ALTER TABLE documento_impuestos ADD COLUMN exonerada_usd INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE documento_impuestos ADD COLUMN exonerada_bs INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE documento_impuestos ADD COLUMN no_sujeta_usd INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE documento_impuestos ADD COLUMN no_sujeta_bs INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE compra_impuestos ADD COLUMN exonerada_usd INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE compra_impuestos ADD COLUMN exonerada_bs INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE compra_impuestos ADD COLUMN no_sujeta_usd INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE compra_impuestos ADD COLUMN no_sujeta_bs INTEGER NOT NULL DEFAULT 0`,
      `DROP TRIGGER IF EXISTS doc_inmutable`,
      `CREATE TRIGGER doc_inmutable BEFORE UPDATE ON documentos
        WHEN old.modo = 'REAL' AND old.estado <> 'BORRADOR' AND (
          old.estado = 'ANULADO'
          OR new.estado NOT IN ('EMITIDO', 'FACTURADO', 'ANULADO')
          OR (old.estado = 'FACTURADO' AND new.estado <> 'FACTURADO')
          OR new.tipo IS NOT old.tipo
          OR new.es_nota_credito IS NOT old.es_nota_credito
          OR new.es_nota_debito IS NOT old.es_nota_debito
          OR new.factura_afectada_id IS NOT old.factura_afectada_id
          OR new.motivo_nc IS NOT old.motivo_nc
          OR new.modo IS NOT old.modo
          OR new.numero IS NOT old.numero
          OR new.control_interno IS NOT old.control_interno
          OR new.presupuesto_id IS NOT old.presupuesto_id
          OR new.cliente_id IS NOT old.cliente_id
          OR new.cliente_rif IS NOT old.cliente_rif
          OR new.cliente_nombre IS NOT old.cliente_nombre
          OR new.cliente_direccion IS NOT old.cliente_direccion
          OR new.cliente_whatsapp IS NOT old.cliente_whatsapp
          OR new.cliente_email IS NOT old.cliente_email
          OR new.nota IS NOT old.nota
          OR new.fecha_emision IS NOT old.fecha_emision
          OR new.emitido_en IS NOT old.emitido_en
          OR new.tasa_e8 IS NOT old.tasa_e8
          OR new.tasa_cargada_en IS NOT old.tasa_cargada_en
          OR new.subtotal_usd IS NOT old.subtotal_usd
          OR new.iva_usd IS NOT old.iva_usd
          OR new.aplica_igtf IS NOT old.aplica_igtf
          OR new.igtf_alicuota_cent IS NOT old.igtf_alicuota_cent
          OR new.igtf_base_usd IS NOT old.igtf_base_usd
          OR new.igtf_usd IS NOT old.igtf_usd
          OR new.total_usd IS NOT old.total_usd
          OR new.subtotal_bs IS NOT old.subtotal_bs
          OR new.iva_bs IS NOT old.iva_bs
          OR new.igtf_base_bs IS NOT old.igtf_base_bs
          OR new.igtf_bs IS NOT old.igtf_bs
          OR new.total_bs IS NOT old.total_bs
          OR new.costo_total_usd IS NOT old.costo_total_usd
          OR new.parametros_json IS NOT old.parametros_json
          OR new.emisor_json IS NOT old.emisor_json
          OR new.creado_en IS NOT old.creado_en
          OR new.creado_por IS NOT old.creado_por
          OR new.condicion IS NOT old.condicion
          OR new.dias_credito IS NOT old.dias_credito
          OR new.vence_el IS NOT old.vence_el
          OR new.medio IS NOT old.medio
          OR (new.control_fiscal IS NOT old.control_fiscal AND (old.control_fiscal IS NOT NULL OR old.medio IS NULL))
          OR (new.fiscal_serial IS NOT old.fiscal_serial AND (old.fiscal_serial IS NOT NULL OR old.medio NOT IN ('MAQUINA_FISCAL', 'IMPRENTA_DIGITAL'))))
        BEGIN SELECT RAISE(ABORT, 'Documento emitido: no se puede modificar, solo anular.'); END`,
    ],
  },
  // 0025: v5.7.0 — Índices de soporte para purga nocturna de borradores huérfanos NC/ND (3.1)
  // y consulta filtrada/paginada del historial de cobros SaaS sin tope global (3.2).
  // Append-only: no modifica tablas ni triggers fiscales existentes.
  {
    id: "0025_v5_7_indices_cobros_y_notas",
    antes: async (db) => {
      const existeCobros = await db
        .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_mt_cobros_saas'`)
        .first()
        .catch(() => null);
      if (existeCobros) {
        await db
          .prepare(
            `CREATE INDEX IF NOT EXISTS idx_mt_cobros_saas_inq_periodo ON _mt_cobros_saas (inquilino_codigo, periodo_ym DESC, id DESC)`
          )
          .run()
          .catch(() => {});
      }
    },
    sql: [
      `CREATE INDEX IF NOT EXISTS idx_doc_borrador_notas ON documentos (estado, numero, es_nota_credito, creado_en)`,
    ],
  },
  // 0026: v5.8.0 — Paquete Fiscal Avanzado:
  // - 4.4 Libro de Compras completo: NC/ND de proveedores, clasificación de crédito fiscal (TOTAL / PRORRATA / SIN_DERECHO) e importaciones (DUA).
  // - 4.3 Agente de Retención en Compras (IVA 75%/100% SPE e ISLR Decreto 1.808) con tabla `retenciones_compras` y triggers de inmutabilidad SENIAT.
  {
    id: "0026_v5_8_fiscal_avanzado",
    sql: [
      `ALTER TABLE compras ADD COLUMN tipo_documento TEXT NOT NULL DEFAULT 'FACTURA' CHECK (tipo_documento IN ('FACTURA','NOTA_CREDITO','NOTA_DEBITO'))`,
      `ALTER TABLE compras ADD COLUMN compra_afectada_id INTEGER REFERENCES compras(id)`,
      `ALTER TABLE compras ADD COLUMN tipo_credito_fiscal TEXT NOT NULL DEFAULT 'TOTAL' CHECK (tipo_credito_fiscal IN ('TOTAL','PRORRATA','SIN_DERECHO'))`,
      `ALTER TABLE compras ADD COLUMN planilla_importacion TEXT`,
      `ALTER TABLE compras ADD COLUMN expediente_importacion TEXT`,
      `CREATE INDEX IF NOT EXISTS idx_compras_afectada ON compras (compra_afectada_id)`,
      `DROP TRIGGER IF EXISTS compra_inmutable`,
      `CREATE TRIGGER compra_inmutable BEFORE UPDATE ON compras
        WHEN old.modo = 'REAL' AND (
          old.estado = 'ANULADA'
          OR new.estado NOT IN ('REGISTRADA', 'ANULADA')
          OR new.modo IS NOT old.modo OR new.proveedor_id IS NOT old.proveedor_id OR new.proveedor_rif IS NOT old.proveedor_rif
          OR new.proveedor_nombre IS NOT old.proveedor_nombre OR new.factura_numero IS NOT old.factura_numero OR new.control_numero IS NOT old.control_numero
          OR new.fecha IS NOT old.fecha OR new.subtotal_usd IS NOT old.subtotal_usd OR new.iva_usd IS NOT old.iva_usd OR new.total_usd IS NOT old.total_usd
          OR new.tasa_e8 IS NOT old.tasa_e8 OR new.subtotal_bs IS NOT old.subtotal_bs OR new.iva_bs IS NOT old.iva_bs OR new.total_bs IS NOT old.total_bs
          OR new.nota IS NOT old.nota OR new.renglones_json IS NOT old.renglones_json OR new.registrado_en IS NOT old.registrado_en OR new.registrado_por IS NOT old.registrado_por
          OR new.tipo_documento IS NOT old.tipo_documento OR new.compra_afectada_id IS NOT old.compra_afectada_id
          OR new.tipo_credito_fiscal IS NOT old.tipo_credito_fiscal OR new.planilla_importacion IS NOT old.planilla_importacion OR new.expediente_importacion IS NOT old.expediente_importacion)
        BEGIN SELECT RAISE(ABORT, 'Compra registrada: solo se puede anular.'); END`,
      `CREATE TABLE IF NOT EXISTS retenciones_compras (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        modo TEXT NOT NULL CHECK (modo IN ('PRACTICA','REAL')),
        compra_id INTEGER NOT NULL REFERENCES compras(id),
        tipo_impuesto TEXT NOT NULL CHECK (tipo_impuesto IN ('IVA','ISLR')),
        periodo_ym TEXT NOT NULL,
        correlativo INTEGER NOT NULL,
        numero_comprobante TEXT NOT NULL,
        fecha_retencion TEXT NOT NULL,
        proveedor_rif TEXT NOT NULL,
        proveedor_nombre TEXT NOT NULL,
        factura_numero TEXT NOT NULL,
        control_numero TEXT,
        compra_tipo_documento TEXT NOT NULL DEFAULT 'FACTURA',
        base_imponible_bs INTEGER NOT NULL DEFAULT 0,
        iva_compra_bs INTEGER NOT NULL DEFAULT 0,
        porcentaje_cent INTEGER NOT NULL,
        sustraendo_bs INTEGER NOT NULL DEFAULT 0,
        monto_retenido_bs INTEGER NOT NULL,
        concepto_codigo TEXT,
        concepto_descripcion TEXT,
        estado TEXT NOT NULL DEFAULT 'VIGENTE' CHECK (estado IN ('VIGENTE','ANULADA')),
        creado_en TEXT NOT NULL DEFAULT (datetime('now')),
        creado_por INTEGER REFERENCES usuarios(id),
        anulado_en TEXT,
        anulado_por INTEGER REFERENCES usuarios(id),
        motivo_anulacion TEXT
      )`,
      `CREATE INDEX IF NOT EXISTS idx_ret_compras_compra ON retenciones_compras (compra_id)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_ret_compras_comprobante ON retenciones_compras (modo, tipo_impuesto, numero_comprobante)`,
      `CREATE INDEX IF NOT EXISTS idx_ret_compras_fecha ON retenciones_compras (modo, tipo_impuesto, fecha_retencion)`,
      `CREATE TRIGGER IF NOT EXISTS retencion_compra_no_borrar BEFORE DELETE ON retenciones_compras
        WHEN old.modo = 'REAL'
        BEGIN SELECT RAISE(ABORT, 'Comprobante de retención emitido: no se puede borrar, solo anular.'); END`,
      `CREATE TRIGGER IF NOT EXISTS retencion_compra_inmutable BEFORE UPDATE ON retenciones_compras
        WHEN old.modo = 'REAL' AND (
          old.estado = 'ANULADA'
          OR new.estado NOT IN ('VIGENTE', 'ANULADA')
          OR new.modo IS NOT old.modo OR new.compra_id IS NOT old.compra_id OR new.tipo_impuesto IS NOT old.tipo_impuesto
          OR new.periodo_ym IS NOT old.periodo_ym OR new.correlativo IS NOT old.correlativo OR new.numero_comprobante IS NOT old.numero_comprobante
          OR new.fecha_retencion IS NOT old.fecha_retencion OR new.proveedor_rif IS NOT old.proveedor_rif OR new.proveedor_nombre IS NOT old.proveedor_nombre
          OR new.factura_numero IS NOT old.factura_numero OR new.control_numero IS NOT old.control_numero
          OR new.compra_tipo_documento IS NOT old.compra_tipo_documento OR new.base_imponible_bs IS NOT old.base_imponible_bs
          OR new.iva_compra_bs IS NOT old.iva_compra_bs OR new.porcentaje_cent IS NOT old.porcentaje_cent
          OR new.sustraendo_bs IS NOT old.sustraendo_bs OR new.monto_retenido_bs IS NOT old.monto_retenido_bs
          OR new.concepto_codigo IS NOT old.concepto_codigo OR new.concepto_descripcion IS NOT old.concepto_descripcion
          OR new.creado_en IS NOT old.creado_en OR new.creado_por IS NOT old.creado_por)
        BEGIN SELECT RAISE(ABORT, 'Comprobante de retención emitido: solo se puede anular.'); END`,
    ],
  },
  {
    id: "0027_estabilizacion_v5_10",
    sql: [
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_ret_compras_vigente_unica ON retenciones_compras (compra_id, tipo_impuesto) WHERE estado = 'VIGENTE'`,
      `INSERT OR IGNORE INTO parametros_fiscales (clave, vigente_desde, valor, nota) VALUES
        ('iva_alicuotas_cent', '2026-01-01', '0,800,1600,3100', 'Alícuotas de IVA permitidas (% x 100): exento, 8%, 16% y adicional suntuario 31% (Art. 27 y 61 LIVA)')`,
    ],
  },
  {
    id: "0028_ut_islr_v5_10_2",
    sql: [
      `INSERT OR IGNORE INTO parametros_fiscales (clave, vigente_desde, valor, nota) VALUES
        ('unidad_tributaria_bs_cent', '2025-06-09', '4300', 'Unidad Tributaria SENIAT en céntimos de Bs (Bs. 43,00 · SNAT/2025/000048; editable por Admin para sustraendo ISLR Decreto 1.808)')`,
    ],
  },
  {
    id: "0029_snat_2026_00093_y_ut_v5_11",
    sql: [
      `INSERT OR IGNORE INTO parametros_fiscales (clave, vigente_desde, valor, nota) VALUES
        ('unidad_tributaria_bs_cent', '2025-06-02', '4300', 'Fecha oficial Gaceta 43.140 · Providencia SNAT/2025/000048 (Bs. 43,00 por UT)'),
        ('providencia_facturacion_vigente', '2026-10-21', 'SNAT/2026/00093', 'Gaceta Oficial 43.484 (21-oct-2026) · Normas Generales y Medios de Facturación (adecuación 180 días hasta 19-abr-2027)')`,
    ],
  },
  // 0030: v6.0.13 (Etapa 2) — Imprenta Digital en retenciones de compras, Guías de Despacho / Órdenes de Entrega y Registro de Contingencia SNAT/2026/00093.
  {
    id: "0030_etapa2_retenciones_guias_contingencia_v6_13",
    sql: [
      `ALTER TABLE retenciones_compras ADD COLUMN control_fiscal TEXT`,
      `ALTER TABLE retenciones_compras ADD COLUMN fiscal_serial TEXT`,
      `ALTER TABLE retenciones_compras ADD COLUMN imprenta_proveedor TEXT`,
      `ALTER TABLE retenciones_compras ADD COLUMN imprenta_pdf_url TEXT`,
      `ALTER TABLE retenciones_compras ADD COLUMN imprenta_estado TEXT`,
      `ALTER TABLE retenciones_compras ADD COLUMN imprenta_error TEXT`,
      `ALTER TABLE retenciones_compras ADD COLUMN imprenta_enviado_en TEXT`,
      `DROP TRIGGER IF EXISTS retencion_compra_inmutable`,
      `CREATE TRIGGER IF NOT EXISTS retencion_compra_inmutable BEFORE UPDATE ON retenciones_compras
        WHEN old.modo = 'REAL' AND (
          old.estado = 'ANULADA'
          OR new.estado NOT IN ('VIGENTE', 'ANULADA')
          OR new.modo IS NOT old.modo OR new.compra_id IS NOT old.compra_id OR new.tipo_impuesto IS NOT old.tipo_impuesto
          OR new.periodo_ym IS NOT old.periodo_ym OR new.correlativo IS NOT old.correlativo OR new.numero_comprobante IS NOT old.numero_comprobante
          OR new.fecha_retencion IS NOT old.fecha_retencion OR new.proveedor_rif IS NOT old.proveedor_rif OR new.proveedor_nombre IS NOT old.proveedor_nombre
          OR new.factura_numero IS NOT old.factura_numero OR new.control_numero IS NOT old.control_numero
          OR new.compra_tipo_documento IS NOT old.compra_tipo_documento OR new.base_imponible_bs IS NOT old.base_imponible_bs
          OR new.iva_compra_bs IS NOT old.iva_compra_bs OR new.porcentaje_cent IS NOT old.porcentaje_cent
          OR new.sustraendo_bs IS NOT old.sustraendo_bs OR new.monto_retenido_bs IS NOT old.monto_retenido_bs
          OR new.concepto_codigo IS NOT old.concepto_codigo OR new.concepto_descripcion IS NOT old.concepto_descripcion
          OR new.creado_en IS NOT old.creado_en OR new.creado_por IS NOT old.creado_por
          OR (new.control_fiscal IS NOT old.control_fiscal AND old.control_fiscal IS NOT NULL)
          OR (new.fiscal_serial IS NOT old.fiscal_serial AND old.fiscal_serial IS NOT NULL))
        BEGIN SELECT RAISE(ABORT, 'Comprobante de retención emitido: solo se puede anular.'); END`,
      `CREATE TABLE IF NOT EXISTS guias_despacho (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        modo TEXT NOT NULL CHECK (modo IN ('PRACTICA','REAL')),
        tipo_entrega TEXT NOT NULL DEFAULT 'GUIA_DESPACHO' CHECK (tipo_entrega IN ('GUIA_DESPACHO','ORDEN_ENTREGA')),
        estado TEXT NOT NULL DEFAULT 'EMITIDA' CHECK (estado IN ('EMITIDA','ANULADA')),
        numero INTEGER NOT NULL,
        control_interno INTEGER,
        control_fiscal TEXT,
        fiscal_serial TEXT,
        documento_id INTEGER REFERENCES documentos(id),
        cliente_id INTEGER REFERENCES clientes(id),
        cliente_rif TEXT NOT NULL,
        cliente_nombre TEXT NOT NULL,
        cliente_direccion TEXT NOT NULL DEFAULT '',
        cliente_whatsapp TEXT,
        cliente_email TEXT,
        origen TEXT NOT NULL,
        destino TEXT NOT NULL,
        motivo_traslado TEXT NOT NULL DEFAULT 'Traslado de mercancía',
        vehiculo_json TEXT NOT NULL DEFAULT '{}',
        conductor_json TEXT NOT NULL DEFAULT '{}',
        renglones_json TEXT NOT NULL DEFAULT '[]',
        subtotal_usd INTEGER NOT NULL DEFAULT 0,
        iva_usd INTEGER NOT NULL DEFAULT 0,
        total_usd INTEGER NOT NULL DEFAULT 0,
        subtotal_bs INTEGER NOT NULL DEFAULT 0,
        iva_bs INTEGER NOT NULL DEFAULT 0,
        total_bs INTEGER NOT NULL DEFAULT 0,
        tasa_e8 INTEGER,
        nota TEXT,
        emisor_json TEXT NOT NULL DEFAULT '{}',
        parametros_json TEXT NOT NULL DEFAULT '{}',
        imprenta_proveedor TEXT,
        imprenta_pdf_url TEXT,
        imprenta_estado TEXT,
        imprenta_error TEXT,
        fecha_emision TEXT NOT NULL,
        emitido_en TEXT NOT NULL,
        creado_en TEXT NOT NULL DEFAULT (datetime('now')),
        creado_por INTEGER REFERENCES usuarios(id),
        anulado_en TEXT,
        anulado_por INTEGER REFERENCES usuarios(id),
        motivo_anulacion TEXT
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_guias_numero ON guias_despacho (modo, tipo_entrega, numero)`,
      `CREATE INDEX IF NOT EXISTS idx_guias_fecha ON guias_despacho (modo, fecha_emision DESC, id DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_guias_doc ON guias_despacho (documento_id)`,
      `CREATE TRIGGER IF NOT EXISTS guia_no_borrar BEFORE DELETE ON guias_despacho
        WHEN old.modo = 'REAL'
        BEGIN SELECT RAISE(ABORT, 'Guía o nota de entrega emitida: no se puede borrar, solo anular.'); END`,
      `CREATE TRIGGER IF NOT EXISTS guia_inmutable BEFORE UPDATE ON guias_despacho
        WHEN old.modo = 'REAL' AND (
          old.estado = 'ANULADA'
          OR new.estado NOT IN ('EMITIDA', 'ANULADA')
          OR new.modo IS NOT old.modo OR new.tipo_entrega IS NOT old.tipo_entrega
          OR new.numero IS NOT old.numero OR new.control_interno IS NOT old.control_interno
          OR new.documento_id IS NOT old.documento_id OR new.cliente_id IS NOT old.cliente_id
          OR new.cliente_rif IS NOT old.cliente_rif OR new.cliente_nombre IS NOT old.cliente_nombre
          OR new.cliente_direccion IS NOT old.cliente_direccion OR new.cliente_whatsapp IS NOT old.cliente_whatsapp OR new.cliente_email IS NOT old.cliente_email
          OR new.origen IS NOT old.origen OR new.destino IS NOT old.destino OR new.motivo_traslado IS NOT old.motivo_traslado
          OR new.vehiculo_json IS NOT old.vehiculo_json OR new.conductor_json IS NOT old.conductor_json
          OR new.renglones_json IS NOT old.renglones_json
          OR new.subtotal_usd IS NOT old.subtotal_usd OR new.iva_usd IS NOT old.iva_usd OR new.total_usd IS NOT old.total_usd
          OR new.subtotal_bs IS NOT old.subtotal_bs OR new.iva_bs IS NOT old.iva_bs OR new.total_bs IS NOT old.total_bs
          OR new.tasa_e8 IS NOT old.tasa_e8 OR new.nota IS NOT old.nota
          OR new.emisor_json IS NOT old.emisor_json OR new.parametros_json IS NOT old.parametros_json
          OR new.fecha_emision IS NOT old.fecha_emision OR new.emitido_en IS NOT old.emitido_en
          OR new.creado_en IS NOT old.creado_en OR new.creado_por IS NOT old.creado_por
          OR (new.control_fiscal IS NOT old.control_fiscal AND old.control_fiscal IS NOT NULL)
          OR (new.fiscal_serial IS NOT old.fiscal_serial AND old.fiscal_serial IS NOT NULL))
        BEGIN SELECT RAISE(ABORT, 'Guía o nota de entrega emitida: solo se puede anular.'); END`,
      `CREATE TABLE IF NOT EXISTS contingencia_documentos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        modo TEXT NOT NULL CHECK (modo IN ('PRACTICA','REAL')),
        tipo_documento TEXT NOT NULL DEFAULT 'FACTURA' CHECK (tipo_documento IN ('FACTURA','NOTA_CREDITO','NOTA_DEBITO')),
        numero_talonario TEXT NOT NULL,
        control_talonario TEXT NOT NULL,
        fecha_emision TEXT NOT NULL,
        hora_emision TEXT NOT NULL,
        cliente_id INTEGER REFERENCES clientes(id),
        cliente_rif TEXT NOT NULL,
        cliente_nombre TEXT NOT NULL,
        tasa_e8 INTEGER NOT NULL,
        subtotal_usd INTEGER NOT NULL DEFAULT 0,
        iva_usd INTEGER NOT NULL DEFAULT 0,
        igtf_usd INTEGER NOT NULL DEFAULT 0,
        total_usd INTEGER NOT NULL DEFAULT 0,
        exenta_bs INTEGER NOT NULL DEFAULT 0,
        exonerada_bs INTEGER NOT NULL DEFAULT 0,
        no_sujeta_bs INTEGER NOT NULL DEFAULT 0,
        base_16_bs INTEGER NOT NULL DEFAULT 0,
        iva_16_bs INTEGER NOT NULL DEFAULT 0,
        base_8_bs INTEGER NOT NULL DEFAULT 0,
        iva_8_bs INTEGER NOT NULL DEFAULT 0,
        base_31_bs INTEGER NOT NULL DEFAULT 0,
        iva_31_bs INTEGER NOT NULL DEFAULT 0,
        subtotal_bs INTEGER NOT NULL DEFAULT 0,
        iva_bs INTEGER NOT NULL DEFAULT 0,
        igtf_bs INTEGER NOT NULL DEFAULT 0,
        total_bs INTEGER NOT NULL DEFAULT 0,
        estado TEXT NOT NULL DEFAULT 'EMITIDO' CHECK (estado IN ('EMITIDO','ANULADO')),
        pdf_envio_estado TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (pdf_envio_estado IN ('PENDIENTE','ENVIADO')),
        pdf_envio_en TEXT,
        pdf_envio_referencia TEXT,
        motivo_contingencia TEXT NOT NULL,
        observacion TEXT,
        creado_en TEXT NOT NULL DEFAULT (datetime('now')),
        creado_por INTEGER REFERENCES usuarios(id),
        anulado_en TEXT,
        anulado_por INTEGER REFERENCES usuarios(id),
        motivo_anulacion TEXT
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_cont_talonario ON contingencia_documentos (modo, tipo_documento, numero_talonario)`,
      `CREATE INDEX IF NOT EXISTS idx_cont_fecha ON contingencia_documentos (modo, fecha_emision DESC, id DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_cont_pendiente_pdf ON contingencia_documentos (modo, pdf_envio_estado, estado)`,
      `CREATE TRIGGER IF NOT EXISTS contingencia_no_borrar BEFORE DELETE ON contingencia_documentos
        WHEN old.modo = 'REAL'
        BEGIN SELECT RAISE(ABORT, 'Documento de contingencia registrado: no se puede borrar, solo anular.'); END`,
      `CREATE TRIGGER IF NOT EXISTS contingencia_inmutable BEFORE UPDATE ON contingencia_documentos
        WHEN old.modo = 'REAL' AND (
          old.estado = 'ANULADO'
          OR new.estado NOT IN ('EMITIDO', 'ANULADO')
          OR new.modo IS NOT old.modo OR new.tipo_documento IS NOT old.tipo_documento
          OR new.numero_talonario IS NOT old.numero_talonario OR new.control_talonario IS NOT old.control_talonario
          OR new.fecha_emision IS NOT old.fecha_emision OR new.hora_emision IS NOT old.hora_emision
          OR new.cliente_id IS NOT old.cliente_id OR new.cliente_rif IS NOT old.cliente_rif OR new.cliente_nombre IS NOT old.cliente_nombre
          OR new.tasa_e8 IS NOT old.tasa_e8
          OR new.subtotal_usd IS NOT old.subtotal_usd OR new.iva_usd IS NOT old.iva_usd OR new.igtf_usd IS NOT old.igtf_usd OR new.total_usd IS NOT old.total_usd
          OR new.exenta_bs IS NOT old.exenta_bs OR new.exonerada_bs IS NOT old.exonerada_bs OR new.no_sujeta_bs IS NOT old.no_sujeta_bs
          OR new.base_16_bs IS NOT old.base_16_bs OR new.iva_16_bs IS NOT old.iva_16_bs
          OR new.base_8_bs IS NOT old.base_8_bs OR new.iva_8_bs IS NOT old.iva_8_bs
          OR new.base_31_bs IS NOT old.base_31_bs OR new.iva_31_bs IS NOT old.iva_31_bs
          OR new.subtotal_bs IS NOT old.subtotal_bs OR new.iva_bs IS NOT old.iva_bs OR new.igtf_bs IS NOT old.igtf_bs OR new.total_bs IS NOT old.total_bs
          OR new.motivo_contingencia IS NOT old.motivo_contingencia OR new.observacion IS NOT old.observacion
          OR new.creado_en IS NOT old.creado_en OR new.creado_por IS NOT old.creado_por
          OR (old.pdf_envio_estado = 'ENVIADO' AND (new.pdf_envio_estado IS NOT 'ENVIADO' OR new.pdf_envio_en IS NOT old.pdf_envio_en)))
        BEGIN SELECT RAISE(ABORT, 'Documento de contingencia registrado: solo se puede marcar PDF enviado o anular.'); END`,
      `INSERT OR IGNORE INTO contadores (clave, valor) VALUES
        ('GUIA_DESPACHO:PRACTICA', 0), ('GUIA_DESPACHO:REAL', 0),
        ('ORDEN_ENTREGA:PRACTICA', 0), ('ORDEN_ENTREGA:REAL', 0)`,
    ],
  },
  {
    id: "0031_ajustes_v6_14",
    sql: [
      `ALTER TABLE documentos ADD COLUMN control_fiscal_registrado_en TEXT`,
      `ALTER TABLE documentos ADD COLUMN entregado_en TEXT`,
      `INSERT OR IGNORE INTO parametros_fiscales (clave, vigente_desde, valor, nota)
       VALUES ('control_fiscal_formatos', '2026-01-01', '^\\d{2}-\\d{8}$', 'Lista configurable (una expresión regular por línea) de formatos válidos para N.º de control manual APP_SENIAT')`,
      `CREATE TABLE IF NOT EXISTS control_fiscal_historial (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        documento_id INTEGER NOT NULL REFERENCES documentos(id),
        control_anterior TEXT NOT NULL,
        control_nuevo TEXT NOT NULL,
        motivo TEXT NOT NULL,
        corregido_por INTEGER REFERENCES usuarios(id),
        corregido_en TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
      `CREATE INDEX IF NOT EXISTS idx_ctrl_fiscal_hist_doc ON control_fiscal_historial (documento_id, id DESC)`,
      `CREATE TRIGGER IF NOT EXISTS ctrl_fiscal_hist_no_borrar BEFORE DELETE ON control_fiscal_historial
        BEGIN SELECT RAISE(ABORT, 'El historial de correcciones del N.º de control es inmutable y solo admite inserciones.'); END`,
      `CREATE TRIGGER IF NOT EXISTS ctrl_fiscal_hist_no_cambiar BEFORE UPDATE ON control_fiscal_historial
        BEGIN SELECT RAISE(ABORT, 'El historial de correcciones del N.º de control es inmutable y no se puede editar.'); END`,
      `DROP TRIGGER IF EXISTS doc_inmutable`,
      `CREATE TRIGGER IF NOT EXISTS doc_inmutable BEFORE UPDATE ON documentos
        WHEN old.modo = 'REAL' AND old.estado <> 'BORRADOR' AND (
          old.estado = 'ANULADO'
          OR new.estado NOT IN ('EMITIDO', 'FACTURADO', 'ANULADO')
          OR (old.estado = 'FACTURADO' AND new.estado <> 'FACTURADO')
          OR new.tipo IS NOT old.tipo
          OR new.es_nota_credito IS NOT old.es_nota_credito
          OR new.es_nota_debito IS NOT old.es_nota_debito
          OR new.factura_afectada_id IS NOT old.factura_afectada_id
          OR new.motivo_nc IS NOT old.motivo_nc
          OR new.modo IS NOT old.modo
          OR new.numero IS NOT old.numero
          OR new.control_interno IS NOT old.control_interno
          OR new.presupuesto_id IS NOT old.presupuesto_id
          OR new.cliente_id IS NOT old.cliente_id
          OR new.cliente_rif IS NOT old.cliente_rif
          OR new.cliente_nombre IS NOT old.cliente_nombre
          OR new.cliente_direccion IS NOT old.cliente_direccion
          OR new.cliente_whatsapp IS NOT old.cliente_whatsapp
          OR new.cliente_email IS NOT old.cliente_email
          OR new.nota IS NOT old.nota
          OR new.fecha_emision IS NOT old.fecha_emision
          OR new.emitido_en IS NOT old.emitido_en
          OR new.tasa_e8 IS NOT old.tasa_e8
          OR new.tasa_cargada_en IS NOT old.tasa_cargada_en
          OR new.subtotal_usd IS NOT old.subtotal_usd
          OR new.iva_usd IS NOT old.iva_usd
          OR new.aplica_igtf IS NOT old.aplica_igtf
          OR new.igtf_alicuota_cent IS NOT old.igtf_alicuota_cent
          OR new.igtf_base_usd IS NOT old.igtf_base_usd
          OR new.igtf_usd IS NOT old.igtf_usd
          OR new.total_usd IS NOT old.total_usd
          OR new.subtotal_bs IS NOT old.subtotal_bs
          OR new.iva_bs IS NOT old.iva_bs
          OR new.igtf_base_bs IS NOT old.igtf_base_bs
          OR new.igtf_bs IS NOT old.igtf_bs
          OR new.total_bs IS NOT old.total_bs
          OR new.costo_total_usd IS NOT old.costo_total_usd
          OR new.parametros_json IS NOT old.parametros_json
          OR new.emisor_json IS NOT old.emisor_json
          OR new.creado_en IS NOT old.creado_en
          OR new.creado_por IS NOT old.creado_por
          OR new.condicion IS NOT old.condicion
          OR new.dias_credito IS NOT old.dias_credito
          OR new.vence_el IS NOT old.vence_el
          OR new.medio IS NOT old.medio
          OR (new.entregado_en IS NOT old.entregado_en AND old.entregado_en IS NOT NULL)
          OR (new.control_fiscal_registrado_en IS NOT old.control_fiscal_registrado_en AND old.control_fiscal_registrado_en IS NOT NULL)
          OR (new.control_fiscal IS NOT old.control_fiscal AND NOT (
            (old.control_fiscal IS NULL AND old.medio IS NOT NULL)
            OR (
              old.medio = 'APP_SENIAT'
              AND old.control_fiscal IS NOT NULL
              AND old.control_fiscal_registrado_en IS NOT NULL
              AND old.entregado_en IS NULL
              AND datetime(old.control_fiscal_registrado_en, '+24 hours') >= datetime('now')
            )
          ))
          OR (new.fiscal_serial IS NOT old.fiscal_serial AND (old.fiscal_serial IS NOT NULL OR old.medio NOT IN ('MAQUINA_FISCAL', 'IMPRENTA_DIGITAL'))))
        BEGIN SELECT RAISE(ABORT, 'Documento emitido: no se puede modificar, solo anular.'); END`,
    ],
  },
  {
    id: "0032_pagos_conciliacion_v6_16",
    sql: [
      `ALTER TABLE pagos ADD COLUMN banco_emisor TEXT`,
      `ALTER TABLE pagos ADD COLUMN banco_receptor TEXT`,
      `ALTER TABLE pagos ADD COLUMN pagador_nombre TEXT`,
      `ALTER TABLE pagos ADD COLUMN pagador_documento TEXT`,
      `ALTER TABLE pagos ADD COLUMN pagador_contacto TEXT`,
      `ALTER TABLE pagos ADD COLUMN referencia_norm TEXT`,
      `ALTER TABLE pagos ADD COLUMN detalle_efectivo_json TEXT`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_pagos_ref_banco_unica
        ON pagos (modo, metodo, COALESCE(banco_emisor, ''), referencia_norm, fecha_pago)
        WHERE estado = 'VIGENTE' AND referencia_norm IS NOT NULL AND metodo IN ('PAGO_MOVIL', 'TRANSFERENCIA')`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_pagos_ref_global_unica
        ON pagos (modo, metodo, referencia_norm)
        WHERE estado = 'VIGENTE' AND referencia_norm IS NOT NULL AND metodo IN ('ZELLE', 'BINANCE', 'PAYPAL')`,
      `DROP TRIGGER IF EXISTS pago_inmutable`,
      `CREATE TRIGGER IF NOT EXISTS pago_inmutable BEFORE UPDATE ON pagos
        WHEN old.modo = 'REAL' AND (
          old.estado = 'ANULADO'
          OR new.numero IS NOT old.numero
          OR new.documento_id IS NOT old.documento_id
          OR new.fecha_pago IS NOT old.fecha_pago
          OR new.metodo IS NOT old.metodo
          OR new.moneda IS NOT old.moneda
          OR new.monto_recibido IS NOT old.monto_recibido
          OR new.tasa_e8 IS NOT old.tasa_e8
          OR new.monto_usd IS NOT old.monto_usd
          OR new.saldo_despues_usd IS NOT old.saldo_despues_usd
          OR new.referencia IS NOT old.referencia
          OR new.referencia_norm IS NOT old.referencia_norm
          OR new.banco_emisor IS NOT old.banco_emisor
          OR new.banco_receptor IS NOT old.banco_receptor
          OR new.pagador_nombre IS NOT old.pagador_nombre
          OR new.pagador_documento IS NOT old.pagador_documento
          OR new.pagador_contacto IS NOT old.pagador_contacto
          OR new.detalle_efectivo_json IS NOT old.detalle_efectivo_json
          OR new.es_retencion_iva IS NOT old.es_retencion_iva
          OR new.es_retencion_islr IS NOT old.es_retencion_islr
          OR new.porcentaje_retencion IS NOT old.porcentaje_retencion
          OR new.comprobante_retencion IS NOT old.comprobante_retencion
          OR new.reglas_json IS NOT old.reglas_json
          OR new.modo IS NOT old.modo
          OR new.estado <> 'ANULADO'
          OR new.motivo_anulacion IS NULL
          OR length(trim(new.motivo_anulacion)) < 5)
        BEGIN SELECT RAISE(ABORT, 'Un pago emitido no se puede modificar; solo anularse con motivo'); END`,
    ],
  },
  {
    id: "0033_indice_compras_modo_fecha",
    sql: [
      `CREATE INDEX IF NOT EXISTS idx_compras_modo_fecha ON compras (modo, fecha)`,
    ],
  },
  {
    id: "0034_indices_renglones_y_compras_modo",
    antes: async (db) => {
      const dupReng = await db
        .prepare(
          `SELECT documento_id, orden, COUNT(*) AS n
           FROM documento_renglones
           GROUP BY documento_id, orden
           HAVING COUNT(*) > 1
           LIMIT 5`
        )
        .all<{ documento_id: number; orden: number; n: number }>();
      if (dupReng.results?.length) {
        const det = dupReng.results.map((r) => `doc=${r.documento_id}/orden=${r.orden}(x${r.n})`).join(", ");
        throw new Error(`Migración 0034 detenida por renglones duplicados históricos (no se eliminó ningún dato): ${det}`);
      }
      const dupComp = await db
        .prepare(
          `SELECT modo, proveedor_id, COALESCE(tipo_documento, 'FACTURA') AS tipo, factura_numero, COUNT(*) AS n
           FROM compras
           WHERE estado = 'REGISTRADA'
           GROUP BY modo, proveedor_id, COALESCE(tipo_documento, 'FACTURA'), factura_numero
           HAVING COUNT(*) > 1
           LIMIT 5`
        )
        .all<{ modo: string; proveedor_id: number; tipo: string; factura_numero: string; n: number }>();
      if (dupComp.results?.length) {
        const det = dupComp.results.map((r) => `${r.modo}/prov=${r.proveedor_id}/${r.tipo}/${r.factura_numero}(x${r.n})`).join(", ");
        throw new Error(`Migración 0034 detenida por compras duplicadas históricas (no se eliminó ningún dato): ${det}`);
      }
    },
    sql: [
      `DROP INDEX IF EXISTS idx_compra_factura`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_compra_factura_modo_tipo ON compras(modo, proveedor_id, tipo_documento, factura_numero) WHERE estado = 'REGISTRADA'`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_renglon_orden ON documento_renglones(documento_id, orden)`,
    ],
  },
  {
    id: "0035_h_auditoria_eur_ut_v7_4_2",
    sql: [
      `ALTER TABLE perfil_emisor ADD COLUMN tasa_eur_bcv TEXT`,
      `ALTER TABLE perfil_emisor ADD COLUMN tasa_eur_fecha TEXT`,
      `ALTER TABLE perfil_emisor ADD COLUMN tasa_eur_modo TEXT NOT NULL DEFAULT 'AUTOMATICO'`,
      `ALTER TABLE perfil_emisor ADD COLUMN monedas_referencia TEXT NOT NULL DEFAULT 'AMBOS'`,
      // Rebuild atómico de pagos para admitir moneda 'EUR' en CHECK y agregar tasa_eur_e8 preservando filas, índices y triggers
      `CREATE TABLE pagos_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        documento_id INTEGER NOT NULL REFERENCES documentos(id),
        modo TEXT NOT NULL CHECK (modo IN ('PRACTICA', 'REAL')),
        numero INTEGER,
        metodo TEXT NOT NULL CHECK (metodo IN ('PAGO_MOVIL', 'TRANSFERENCIA', 'EFECTIVO', 'ZELLE', 'BINANCE', 'PAYPAL', 'OTRO')),
        moneda TEXT NOT NULL CHECK (moneda IN ('USD', 'BS', 'EUR')),
        monto_recibido INTEGER NOT NULL CHECK (monto_recibido > 0),
        tasa_e8 INTEGER,
        monto_usd INTEGER NOT NULL CHECK (monto_usd > 0),
        saldo_despues_usd INTEGER NOT NULL,
        referencia TEXT, nota TEXT,
        fecha_pago TEXT NOT NULL,
        registrado_en TEXT NOT NULL, registrado_por INTEGER,
        reglas_json TEXT,
        estado TEXT NOT NULL DEFAULT 'VIGENTE' CHECK (estado IN ('VIGENTE', 'ANULADO')),
        anulado_en TEXT, anulado_por INTEGER, motivo_anulacion TEXT,
        es_retencion_iva INTEGER NOT NULL DEFAULT 0 CHECK (es_retencion_iva IN (0, 1)),
        comprobante_retencion TEXT,
        es_retencion_islr INTEGER NOT NULL DEFAULT 0 CHECK (es_retencion_islr IN (0, 1)),
        porcentaje_retencion INTEGER,
        banco_emisor TEXT,
        banco_receptor TEXT,
        pagador_nombre TEXT,
        pagador_documento TEXT,
        pagador_contacto TEXT,
        referencia_norm TEXT,
        detalle_efectivo_json TEXT,
        tasa_eur_e8 INTEGER)`,
      `INSERT INTO pagos_new (
        id, documento_id, modo, numero, metodo, moneda, monto_recibido, tasa_e8, monto_usd, saldo_despues_usd,
        referencia, nota, fecha_pago, registrado_en, registrado_por, reglas_json, estado, anulado_en, anulado_por,
        motivo_anulacion, es_retencion_iva, comprobante_retencion, es_retencion_islr, porcentaje_retencion,
        banco_emisor, banco_receptor, pagador_nombre, pagador_documento, pagador_contacto, referencia_norm,
        detalle_efectivo_json, tasa_eur_e8
      ) SELECT
        id, documento_id, modo, numero, metodo, moneda, monto_recibido, tasa_e8, monto_usd, saldo_despues_usd,
        referencia, nota, fecha_pago, registrado_en, registrado_por, reglas_json, estado, anulado_en, anulado_por,
        motivo_anulacion, es_retencion_iva, comprobante_retencion, es_retencion_islr, porcentaje_retencion,
        banco_emisor, banco_receptor, pagador_nombre, pagador_documento, pagador_contacto, referencia_norm,
        detalle_efectivo_json, NULL
      FROM pagos`,
      `DROP TABLE pagos`,
      `ALTER TABLE pagos_new RENAME TO pagos`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_pago_numero ON pagos(modo, numero) WHERE numero IS NOT NULL`,
      `CREATE INDEX IF NOT EXISTS idx_pago_documento ON pagos(documento_id)`,
      `CREATE INDEX IF NOT EXISTS idx_pagos_modo_fecha ON pagos(modo, estado, fecha_pago DESC, id DESC)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_pagos_ref_banco_unica
        ON pagos (modo, metodo, COALESCE(banco_emisor, ''), referencia_norm, fecha_pago)
        WHERE estado = 'VIGENTE' AND referencia_norm IS NOT NULL AND metodo IN ('PAGO_MOVIL', 'TRANSFERENCIA')`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_pagos_ref_global_unica
        ON pagos (modo, metodo, referencia_norm)
        WHERE estado = 'VIGENTE' AND referencia_norm IS NOT NULL AND metodo IN ('ZELLE', 'BINANCE', 'PAYPAL')`,
      `CREATE TRIGGER IF NOT EXISTS pago_no_borrar BEFORE DELETE ON pagos WHEN old.modo = 'REAL'
        BEGIN SELECT RAISE(ABORT, 'Un pago registrado no se borra: se anula.'); END`,
      `CREATE TRIGGER IF NOT EXISTS pago_inmutable BEFORE UPDATE ON pagos
        WHEN old.modo = 'REAL' AND (
          old.estado = 'ANULADO'
          OR new.numero IS NOT old.numero
          OR new.documento_id IS NOT old.documento_id
          OR new.fecha_pago IS NOT old.fecha_pago
          OR new.metodo IS NOT old.metodo
          OR new.moneda IS NOT old.moneda
          OR new.monto_recibido IS NOT old.monto_recibido
          OR new.tasa_e8 IS NOT old.tasa_e8
          OR new.tasa_eur_e8 IS NOT old.tasa_eur_e8
          OR new.monto_usd IS NOT old.monto_usd
          OR new.saldo_despues_usd IS NOT old.saldo_despues_usd
          OR new.referencia IS NOT old.referencia
          OR new.referencia_norm IS NOT old.referencia_norm
          OR new.banco_emisor IS NOT old.banco_emisor
          OR new.banco_receptor IS NOT old.banco_receptor
          OR new.pagador_nombre IS NOT old.pagador_nombre
          OR new.pagador_documento IS NOT old.pagador_documento
          OR new.pagador_contacto IS NOT old.pagador_contacto
          OR new.detalle_efectivo_json IS NOT old.detalle_efectivo_json
          OR new.es_retencion_iva IS NOT old.es_retencion_iva
          OR new.es_retencion_islr IS NOT old.es_retencion_islr
          OR new.porcentaje_retencion IS NOT old.porcentaje_retencion
          OR new.comprobante_retencion IS NOT old.comprobante_retencion
          OR new.reglas_json IS NOT old.reglas_json
          OR new.modo IS NOT old.modo
          OR new.estado <> 'ANULADO'
          OR new.motivo_anulacion IS NULL
          OR length(trim(new.motivo_anulacion)) < 5)
        BEGIN SELECT RAISE(ABORT, 'Un pago emitido no se puede modificar; solo anularse con motivo'); END`,
      `CREATE TRIGGER IF NOT EXISTS auditoria_no_editar BEFORE UPDATE ON auditoria
        BEGIN SELECT RAISE(ABORT, 'Los registros de auditoría son inmutables y no se pueden modificar.'); END`,
      `CREATE TRIGGER IF NOT EXISTS auditoria_no_borrar_reciente BEFORE DELETE ON auditoria
        WHEN substr(replace(old.creado_en, 'T', ' '), 1, 19) >= datetime('now', '-365 days')
        BEGIN SELECT RAISE(ABORT, 'No se pueden borrar registros de auditoría con menos de 12 meses de antigüedad.'); END`,
    ],
  },
  // 0036 — COT 2026 (G.O. Ext. 7.120 · Art. 356): congelar ut_bs_cent, ut_modo y ut_moneda en cada comprobante de retención para auditoría legal perpetua.
  {
    id: "0036_cot_2026_ut_congelada",
    sql: [
      `ALTER TABLE retenciones_compras ADD COLUMN ut_bs_cent INTEGER`,
      `ALTER TABLE retenciones_compras ADD COLUMN ut_modo TEXT`,
      `ALTER TABLE retenciones_compras ADD COLUMN ut_moneda TEXT`,
      `DROP TRIGGER IF EXISTS retencion_compra_inmutable`,
      `CREATE TRIGGER IF NOT EXISTS retencion_compra_inmutable BEFORE UPDATE ON retenciones_compras
        WHEN old.modo = 'REAL' AND (
          old.estado = 'ANULADA'
          OR new.estado NOT IN ('VIGENTE', 'ANULADA')
          OR new.modo IS NOT old.modo OR new.compra_id IS NOT old.compra_id OR new.tipo_impuesto IS NOT old.tipo_impuesto
          OR new.periodo_ym IS NOT old.periodo_ym OR new.correlativo IS NOT old.correlativo OR new.numero_comprobante IS NOT old.numero_comprobante
          OR new.fecha_retencion IS NOT old.fecha_retencion OR new.proveedor_rif IS NOT old.proveedor_rif OR new.proveedor_nombre IS NOT old.proveedor_nombre
          OR new.factura_numero IS NOT old.factura_numero OR new.control_numero IS NOT old.control_numero
          OR new.compra_tipo_documento IS NOT old.compra_tipo_documento OR new.base_imponible_bs IS NOT old.base_imponible_bs
          OR new.iva_compra_bs IS NOT old.iva_compra_bs OR new.porcentaje_cent IS NOT old.porcentaje_cent
          OR new.sustraendo_bs IS NOT old.sustraendo_bs OR new.monto_retenido_bs IS NOT old.monto_retenido_bs
          OR new.concepto_codigo IS NOT old.concepto_codigo OR new.concepto_descripcion IS NOT old.concepto_descripcion
          OR new.creado_en IS NOT old.creado_en OR new.creado_por IS NOT old.creado_por
          OR new.ut_bs_cent IS NOT old.ut_bs_cent OR new.ut_modo IS NOT old.ut_modo OR new.ut_moneda IS NOT old.ut_moneda
          OR (new.control_fiscal IS NOT old.control_fiscal AND old.control_fiscal IS NOT NULL)
          OR (new.fiscal_serial IS NOT old.fiscal_serial AND old.fiscal_serial IS NOT NULL))
        BEGIN SELECT RAISE(ABORT, 'Comprobante de retención emitido: solo se puede anular.'); END`,
    ],
  },
  // 0037 — N-02 (re-auditoría): crea los 3 índices faltantes en empresas en modo PREFIJO (ya agregados a OBJETOS_ESQUEMA_INQUILINO en src/inquilinos-db.ts).
  {
    id: "0037_indices_prefijo_y_auditoria",
    antes: async (db) => {
      const dupBanco = await db
        .prepare(
          `SELECT modo, metodo, COALESCE(banco_emisor, '') AS banco, referencia_norm, fecha_pago, COUNT(*) AS n
           FROM pagos
           WHERE estado = 'VIGENTE' AND referencia_norm IS NOT NULL AND metodo IN ('PAGO_MOVIL', 'TRANSFERENCIA')
           GROUP BY modo, metodo, COALESCE(banco_emisor, ''), referencia_norm, fecha_pago
           HAVING COUNT(*) > 1
           LIMIT 1`
        )
        .first<{ modo: string; metodo: string; referencia_norm: string; n: number }>();
      if (dupBanco) {
        throw new Error(
          `Migración 0037 detenida sin borrar datos: existen ${dupBanco.n} pagos bancarios vigentes duplicados (${dupBanco.modo} ${dupBanco.metodo} ref=${dupBanco.referencia_norm}). Anula el duplicado y reintenta.`
        );
      }
      const dupGlobal = await db
        .prepare(
          `SELECT modo, metodo, referencia_norm, COUNT(*) AS n
           FROM pagos
           WHERE estado = 'VIGENTE' AND referencia_norm IS NOT NULL AND metodo IN ('ZELLE', 'BINANCE', 'PAYPAL')
           GROUP BY modo, metodo, referencia_norm
           HAVING COUNT(*) > 1
           LIMIT 1`
        )
        .first<{ modo: string; metodo: string; referencia_norm: string; n: number }>();
      if (dupGlobal) {
        throw new Error(
          `Migración 0037 detenida sin borrar datos: existen ${dupGlobal.n} pagos digitales vigentes duplicados (${dupGlobal.modo} ${dupGlobal.metodo} ref=${dupGlobal.referencia_norm}). Anula el duplicado y reintenta.`
        );
      }
    },
    sql: [
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_pagos_ref_banco_unica
        ON pagos (modo, metodo, COALESCE(banco_emisor, ''), referencia_norm, fecha_pago)
        WHERE estado = 'VIGENTE' AND referencia_norm IS NOT NULL AND metodo IN ('PAGO_MOVIL', 'TRANSFERENCIA')`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_pagos_ref_global_unica
        ON pagos (modo, metodo, referencia_norm)
        WHERE estado = 'VIGENTE' AND referencia_norm IS NOT NULL AND metodo IN ('ZELLE', 'BINANCE', 'PAYPAL')`,
      `CREATE INDEX IF NOT EXISTS idx_compras_modo_fecha ON compras (modo, fecha)`,
    ],
  },
  // 0038 — N-05 (tercera auditoría): impide a nivel de base de datos insertar retenciones IVA/ISLR en moneda distinta de BS.
  {
    id: "0038_blindaje_retencion_moneda_bs",
    sql: [
      `DROP TRIGGER IF EXISTS pago_retencion_solo_bs`,
      `CREATE TRIGGER IF NOT EXISTS pago_retencion_solo_bs BEFORE INSERT ON pagos
        WHEN (NEW.es_retencion_iva = 1 OR COALESCE(NEW.es_retencion_islr, 0) = 1) AND NEW.moneda <> 'BS'
        BEGIN SELECT RAISE(ABORT, 'Una retención solo puede registrarse en bolívares (BS).'); END`,
    ],
  },
];

const dbsMigradasEnIsolate = new WeakSet<D1Database>();

export function invalidarCacheMigraciones(db?: D1Database) {
  if (db) dbsMigradasEnIsolate.delete(db);
}

export async function migrar(db: D1Database) {
  if (dbsMigradasEnIsolate.has(db)) return;
  const ultimaId = MIGRACIONES[MIGRACIONES.length - 1]?.id;
  if (ultimaId) {
    const estado = await db
      .prepare(`SELECT COUNT(*) AS n, MAX(CASE WHEN id = ? THEN 1 ELSE 0 END) AS tiene_ultima FROM _migraciones`)
      .bind(ultimaId)
      .first<{ n: number; tiene_ultima: number }>()
      .catch(() => null);
    if (estado && Number(estado.n) >= MIGRACIONES.length && Number(estado.tiene_ultima) === 1) {
      dbsMigradasEnIsolate.add(db);
      return;
    }
  }
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS _migraciones (id TEXT PRIMARY KEY, aplicada_en TEXT NOT NULL DEFAULT (datetime('now')))`
  ).run();
  const { results } = await db.prepare(`SELECT id FROM _migraciones`).all<{ id: string }>();
  const hechas = new Set(results.map((r) => r.id));

  let bdTotalmenteNueva = false;
  if (hechas.size === 0) {
    const legadas = await db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('catalogo', 'documentos', 'compras')`)
      .all<{ name: string }>();
    bdTotalmenteNueva = (legadas.results?.length ?? 0) === 0;
  }

  for (const m of MIGRACIONES) {
    if (hechas.has(m.id)) continue;
    if (!bdTotalmenteNueva || m.id === "0017_blindaje_v4_1") {
      await m.antes?.(db);
    }
    try {
      // batch = todo o nada: INSERT OR IGNORE evita fallo 500 si dos isolates en frío aplican la misma migración en el mismo milisegundo
      await db.batch([...m.sql.map((s) => db.prepare(s)), db.prepare(`INSERT OR IGNORE INTO _migraciones (id) VALUES (?)`).bind(m.id)]);
    } catch (e) {
      const yaAplicada = await db.prepare(`SELECT 1 FROM _migraciones WHERE id = ?`).bind(m.id).first().catch(() => null);
      if (!yaAplicada) throw e;
    }
  }
  dbsMigradasEnIsolate.add(db);
}
