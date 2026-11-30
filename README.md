# FacturaYa Venezuela — Plataforma de Facturación Digital SENIAT y Libros Contables

Software web de facturación digital, control administrativo, inventario, retenciones y libros contables diseñado para contribuyentes **Formales**, **Ordinarios** y **Especiales (SPE)** en la República Bolivariana de Venezuela.

Sitio oficial: **[https://facturayave.com](https://facturayave.com)**

---

## 1. Marco Normativo Fiscal Implementado (Venezuela)

El motor fiscal adapta automáticamente formularios, validaciones del servidor, comprobantes PDF y libros contables según la condición tributaria de cada empresa (`FORMAL`, `ORDINARIO` o `ESPECIAL`):

| Norma Tributaria | Alcance técnico y contable implementado |
| :--- | :--- |
| **Providencia SNAT/2011/0071** | Emisión de Facturas, Notas de Crédito (`NC`), Notas de Débito (`ND`) y Presupuestos con identificación completa del emisor y receptor, RIF, domicilio fiscal, correlativos atómicos sin saltos y leyenda obligatoria `CONTRIBUYENTE FORMAL · SIN DERECHO A CRÉDITO FISCAL` cuando aplica. |
| **Providencia SNAT/2024/000102** | Operación dual para **Sistema Digital SENIAT** e integración API con **Imprentas Digitales Autorizadas** (conectores productivos para **Corporación Gráfica / CG** y **The Factory HKA**) con idempotencia de emisión, trazabilidad de números de control, códigos QR de verificación y distinción visual `[EXONERADA]` / `[NO SUJETA]` en renglones al 0% (manteniendo el código tributario `E`). |
| **Providencia SNAT/2022/000013 (IGTF 3% total y parcial)** | Exclusivo para **Sujetos Pasivos Especiales (SPE)** (oculto y bloqueado en servidor para Formales y Ordinarios). Soporta **IGTF 3% total o parcial en pagos mixtos** (porción en divisas + remanente en Bolívares) en Facturas, Notas de Débito y Notas de Crédito proporcionales con tope de base disponible, registro congelado (`igtf_base_usd` / `igtf_base_bs`), relación quincenal Forma 99032 y envío dividido de `FormasPago` (`09` USD + `02` VES) a The Factory HKA. |
| **Arts. 70 y 72 del RLIVA · Art. 34 LIVA** | **Libro de Ventas** (incluyendo criterio seleccionable de tasa BCV del día o histórica en Notas de Crédito) y **Libro de Compras** completo con **Notas de Crédito y Notas de Débito de proveedores**, clasificación de crédito fiscal (**100% deducible**, **Prorrata Art. 34 LIVA** automática en enteros exactos o **Sin derecho a crédito**), campos de importación (**Planilla DUA / Expediente**), separación al 0% en Exentas, Exoneradas y No Sujetas, Resumen de IVA, Alcaldía y exportación en PDF y Excel/CSV. |
| **Art. 128 de la Ley del BCV** | Doble expresión bimoneda con monto legal obligatorio en Bolívares (`Bs.`) a tasa oficial del Banco Central de Venezuela congelada históricamente en cada documento y pago, semáforo diario de vigencia y bloqueo fiscal en Modo Real ante tasa vencida (con soporte de feriados bancarios y *override* auditado para Administradores). |
| **Providencia SNAT/2025/000054 (Retención IVA)** | Registro en ventas y módulo completo de **Agente de Retención en Compras (SPE)** al **75% o 100%** con correlativo legal atómico `AAAAMMSSSSSSSS`, comprobante PDF, bloqueo de anulación en quincena cerrada y descarga directa del **archivo TXT oficial SENIAT (16 columnas tabuladas)** para enteramiento quincenal. |
| **Decreto 1.808 (Retención ISLR)** | Registro en ventas y emisión como **Agente de Retención en Compras** con catálogo de conceptos Decreto 1.808, tarifas del 1% al 34%, sustraendo opcional, comprobante PDF y descarga directa del **archivo XML oficial SENIAT** para declaración mensual y relación ARC. |

---

## 2. Reglas Contables e Invariantes de Integridad

1. **Aritmética monetaria en centavos enteros (`BigInt`):** Todos los montos en Bolívares y Dólares y las tasas BCV (`tasa_e8`, escala $10^8$) se procesan y almacenan exclusivamente como enteros exactos. Jamás se usa aritmética de punto flotante en cálculos monetarios ni en impuestos.
2. **Inmutabilidad fiscal a nivel de base de datos (Modo Real):** 18 *triggers* nativos de SQLite bloquean cualquier `UPDATE` o `DELETE` sobre documentos, renglones, impuestos, pagos, compras, comprobantes de retención practicados (`retenciones_compras`) y movimientos de stock emitidos en Modo Real (incluyendo el congelamiento de `igtf_base_usd` e `igtf_base_bs`). Las correcciones solo proceden vía anulación justificada, Nota de Crédito o Nota de Débito.
3. **Correlativos atómicos y guardas anti-concurrencia:** Los contadores de Facturas, NC, ND, Presupuestos, Control Interno, Recibos y Comprobantes de Retención (`AAAAMMSSSSSSSS`) se incrementan dentro del mismo `db.batch()` atómico de emisión, junto con verificaciones SQL que impiden devoluciones o reversiones de IGTF superiores al disponible original.
4. **Migraciones estrictamente acumulativas:** El esquema evoluciona mediante migraciones numeradas (`0001` a `0027_estabilizacion_v5_10`) aplicadas de forma idempotente sin alterar migraciones desplegadas previamente; soporta alícuotas de IVA `0%`, `8%`, `16%` y `31%` (adicional/suntuario), clasifica históricos al 0% como `EXENTA`, compras previas como `FACTURA` con crédito fiscal `TOTAL` y evita duplicados de retenciones vigentes mediante índice único parcial.
5. **Separación de inventario y gastos operativos:** Las facturas de proveedores combinan productos de Kardex (con costo promedio ponderado) y gastos operativos o servicios que alimentan el Libro de Compras sin distorsionar existencias.
6. **Aislamiento de costos y RBAC en servidor:** Roles **Súper Admin**, **Administrador** (sin censura dentro de su negocio), **Supervisor** (operación diaria sin modificar ajustes fiscales, APIs ni ver costos/ganancias), **Cajero** (facturación y cobros), **Bodega** (productos, compras e inventario) y **Contador** (solo lectura con acceso al costo contable en Inventario Valorizado y Compras, sin acceso a Ganancias ni edición) validados en cada petición. `CAJERO` y `SUPERVISOR` jamás reciben costos ni ganancias desde SQL ni a través del filtro central `sinCostos()`.
7. **Guardia de tasa manual en pagos en Bolívares (v5.7.0):** Si una tasa tecleada manualmente difiere más del margen configurable (`MAX_DESVIACION_TASA_PAGO_PCT`, 5% por defecto) respecto a `perfil_emisor.tasa_bcv`, el servidor responde `409 TASA_DISTINTA` y exige confirmación auditada de un Administrador (`TASA_PAGO_DISTINTA_OVERRIDE`).

---

## 3. Arquitectura Técnica (Edge Serverless Multi-Inquilino)

- **Runtime:** Cloudflare Workers con Hono v4 y TypeScript estricto (`src/index.ts`), sirviendo la aplicación web estática (`public/`) desde Cloudflare Assets sin consumo innecesario del Worker.
- **Base de datos:** Cloudflare D1 (SQLite distribuido) con aislamiento por empresa mediante bases D1 dedicadas o espacios prefijados administrados, diagnóstico automático de salud (`src/salud-bd.ts`), snapshots previos al `PATCH` de bindings Cloudflare con reversión segura desde el panel de Súper Admin, historial de cobros SaaS paginado/filtrado sin tope global (índice compuesto en migración `0025`) y verificación de integridad centavo a centavo.
- **Respaldos y archivo fiscal en Cloudflare R2:**
  - Exportación en *streaming* comprimido (`.json.gz` vía `CompressionStream("gzip")`), paginación *keyset*, subida multipart y firma criptográfica **`hmac:v2`** (SHA-256 *streaming*) sin cargar bases completas en memoria.
  - Descompresión protegida contra *zip-bombs* con límite configurable en *streaming* (`MAX_BYTES_RESPALDO_MB`, 50 MB por defecto) y validación obligatoria de firma HMAC + SHA-256 antes de iniciar cualquier restauración.
  - Copias diarias retenidas 30 días, archivo fiscal mensual de conservación de larga duración (10 años, Arts. 55 y 155 COT) y archivado de retención (>12 meses) para `auditoria` y `correo_envios`.
- **Correo transaccional multi-proveedor:** Failover automático `Brevo → Resend → Zoho ZeptoMail` con cuotas diarias UTC, `Message-ID` RFC 5322, `Idempotency-Key`, estado previo `INTENTANDO`/`INDETERMINADO`, webhooks autenticados (fail-closed) y bloqueos almacenados solo como HMAC-SHA256.
- **Tasa BCV oficial primero:** Prioriza `bcv.org.ve` con extracción de `fecha_valor` real, validación cruzada con respaldo secundario (>0.5% prioriza BCV oficial) y guardia anti-anomalías (>15% retenido para aprobación explícita).
- **Seguridad:**
  - Contraseñas con PBKDF2-SHA256 + *pepper* HMAC (`pbkdf2p$`) y sesiones `HttpOnly` / `Secure` / `SameSite=Lax`.
  - Autenticación en dos pasos (**2FA TOTP · RFC 6238**) con QR SVG local y códigos de respaldo de un solo uso.
  - Cifrado en reposo **AES-256-GCM** para credenciales de integraciones externas mediante secreto fuera del repositorio.
  - Protección CSRF estricta (`Origin`/`Referer` validado contra `c.req.url` + `Sec-Fetch-Site`), Cloudflare Turnstile en acceso público y cabeceras de seguridad (`HSTS`, `CSP`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`).
- **Frontend SPA + PWA:** JavaScript modular estándar (ES Modules, cero dependencias externas de rastreo), generación local de documentos PDF (`pdf-lib`), exportación CSV/Excel y Service Worker *Network-First* que jamás cachea rutas `/api/*`.

---

## 4. Automatización Nocturna y Silencio Diurno

`wrangler.toml` separa la operación comercial diurna del mantenimiento nocturno para escalar a más de 100 empresas dentro de los límites de Workers:

| Cron (UTC) | Hora Venezuela (VET) | Proceso ejecutado |
| :--- | :--- | :--- |
| `0 6 * * *` | **2:00 AM** | Inicio de mantenimiento nocturno: salud y migración de inquilinos, purga de borradores huérfanos de NC/ND (>24 h), respaldos R2 `.json.gz`, archivado >12 meses, cierre mensual por correo (días 1–5) y facturación de suscripciones (día 1). |
| `15,30,45 6 * * *` | **2:15 / 2:30 / 2:45 AM** | Lotes adicionales con **rotación circular multi-día** (retoma desde puntero persistido; alerta crítica si alguna empresa supera 2 días sin respaldo R2). |
| `0 12,17,22 * * *` | **8:00 AM / 1:00 PM / 6:00 PM** | **Silencio diurno (6:00 AM – 9:00 PM VET):** consulta únicamente la tasa BCV oficial global y limpia entornos `DB_DEMO` expirados. |

---

## 5. Configuración de Secretos y Despliegue

> **Seguridad:** Ninguna clave privada, token ni contraseña forma parte de este repositorio. Todas las credenciales se configuran exclusivamente en **Cloudflare Dashboard → Workers → Variables and Secrets** (o mediante `wrangler secret put`).

Consulta `.env.example` para ver el listado de variables de entorno admitidas (sin valores reales):
- Requeridos en producción: `MASTER_KEY` y `SUPER_ADMIN_EMAIL`.
- Rotación sin pérdida de acceso: `MASTER_KEY_ANTERIOR` (opcional, permite descifrar credenciales previas y validar firmas de respaldos antiguos mientras se recifran).
- Opcionales según integraciones activas: claves de proveedores de correo y sus secretos de webhook, `TURNSTILE_SECRET_KEY` y `WHATSAPP_CONTACTO`.

---

## 6. Protección de Datos ante Actualizaciones y Errores

Actualizar el código del sistema en GitHub o Cloudflare **jamás borra ni altera las bases de datos de los clientes** (facturas, notas de crédito/débito, clientes, compras, pagos ni retenciones):
1. **Separación total código vs. datos:** El despliegue actualiza únicamente el Worker y los archivos estáticos; las bases Cloudflare D1 (`facturacion_ve_db` y bases dedicadas `DB_n`) y el bucket Cloudflare R2 permanecen intactos en servicios independientes.
2. **Migraciones acumulativas y atómicas:** Cada migración (`0001`..`0027`) solo agrega estructuras nuevas con valores por defecto retrocompatibles y se ejecuta en bloque todo-o-nada (`db.batch`). Si ocurre un error, SQLite revierte el cambio automáticamente sin tocar datos previos.
3. **Inmutabilidad a nivel de base de datos:** 18 *triggers* nativos en SQLite impiden cualquier borrado o modificación destructiva sobre registros emitidos en Modo Real.
4. **Respaldo y recuperación multicapa:** Respaldo automático diario `.json.gz` firmado en R2 (30 días), archivo fiscal mensual de conservación a 10 años, *snapshots* con reversión para bindings de Cloudflare y soporte nativo de recuperación punto-en-el-tiempo (*Time Travel*, 30 días) de Cloudflare D1.

---

## 7. Pruebas Automatizadas (117 pruebas)

El repositorio cuenta con **117 pruebas unitarias y de integración** en `tests/` ejecutables con:

```bash
npm ci
npm run tipos
npm test
```

Cobertura verificada:
- Precisión en centavos enteros (`public/dinero.js`, `src/reglas-fiscales.ts` y 0 multiplicaciones flotantes en todo `src/`, incluido el entorno Demo).
- IGTF parcial (SNAT/2022/000013), inmutabilidad D1, informe IGTF, NC proporcional y división `FormasPago` en TFHKA.
- Separación fiscal IVA 0% (`EXENTA`, `EXONERADA`, `NO_SUJETA`) y alícuotas `0%`, `8%`, `16%` y `31%` (adicional/suntuario) en Catálogo, Facturación, Compras, Libro de Ventas, Libro de Compras, Resumen IVA, cierre mensual CSV, compatibilidad histórica e Imprentas Digitales (`src/imprenta-cg-payloads.ts` y `src/imprenta-tfhka-payloads.ts` con sufijos legales `[EXONERADA]` / `[NO SUJETA]`).
- Paquete fiscal avanzado **v5.8.0**: Notas de Crédito con selector de tasa BCV del día vs. tasa histórica de la factura original, Libro de Compras con NC/ND de proveedores, clasificación de crédito fiscal (`TOTAL` / `PRORRATA` Art. 34 LIVA / `SIN_DERECHO`), Planilla DUA de importaciones y Agente de Retención en Compras (IVA SPE 75%/100% + ISLR Decreto 1.808, correlativos atómicos `AAAAMMSSSSSSSS`, triggers D1, PDF, TXT IVA SENIAT de 16 columnas y XML ISLR SENIAT).
- Optimización y arquitectura **v5.9.0 / v5.10.0**: imágenes de portada y marca optimizadas (-76% peso total), modularización de `public/inquilinos.js` (`app.js` reducido en 63%) y submódulos de payloads de Imprentas Digitales, verificación del grafo de módulos ES en `public/`, ensayo `wrangler deploy --dry-run` en CI, estabilización integral v5.10.0 (rotación `MASTER_KEY_ANTERIOR`, HTTP 413 uniforme, bloqueo Art. 70 RLIVA en anulación de compras, expansión multi-alícuota TXT IVA, deduplicación ISLR, 18 candados + reparación de correlativos y metadatos completos en R2) y pruebas de protección de datos ante migraciones repetidas o fallidas.
- RBAC de costos (aislamiento total para Cajero/Supervisor, costo contable para Contador/Bodega y acceso completo para Administrador), tasa BCV oficial + guardia anti-anomalías + bloqueo de tasa vencida + contraste de tasa manual en pagos Bs (409 `TASA_DISTINTA` y override auditado), escala multi-inquilino (130+ empresas) con historial SaaS paginado (1.820 filas), purga nocturna de borradores huérfanos NC/ND (>24 h), snapshots y reversión de bindings Cloudflare, respaldos R2 *streaming* `.json.gz` con límite anti *zip-bomb* y validación HMAC previa, failover de correo, CSRF, PBKDF2 *pepper* y 2FA TOTP.
