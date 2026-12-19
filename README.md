# FacturaYa Venezuela — Plataforma de Facturación Digital SENIAT y Libros Contables (`v6.0.15`)

Software web de facturación digital, control administrativo, inventario, retenciones y libros contables diseñado para contribuyentes **Formales**, **Ordinarios** y **Especiales (SPE)** en la República Bolivariana de Venezuela.

Sitio oficial: **[https://facturayave.com](https://facturayave.com)** · [Términos de Uso](https://facturayave.com/terminos.html) · [Política de Privacidad](https://facturayave.com/privacidad.html)

---

## 1. Marco Normativo Fiscal Implementado (Venezuela)

El motor fiscal adapta automáticamente formularios, validaciones del servidor, comprobantes PDF y libros contables según la condición tributaria de cada empresa (`FORMAL`, `ORDINARIO` o `ESPECIAL`):

| Norma Tributaria | Alcance técnico y contable implementado |
| :--- | :--- |
| **Providencia SNAT/2026/00093** *(Gaceta 43.484 · 21-oct-2026)* | Régimen general de facturación y medios de emisión (período de adecuación de 180 días hasta ~19-abr-2027). Libre elección entre **Imprenta Digital Autorizada**, **Sistema Digital SENIAT** o Máquina Fiscal, correlativos atómicos inmutables, **hora exacta de emisión (VET)** en vistas y comprobantes PDF, lectura dinámica del parámetro fiscal `providencia_facturacion_vigente`, **Guías de Despacho / Órdenes de Entrega** (`src/rutas/guias.ts`) y módulo de **Contingencia con talonario físico** (`src/rutas/contingencia.ts`). |
| **Providencia SNAT/2024/000102** *(Vigente en transición)* | Conectores API verificados en ambientes de pruebas/certificación con **The Factory HKA** *(21/21 casos en Demo, saneamiento automático de `TransaccionId` según regla `[1002]`)* y **CG La Imprenta Digital / Corporación Gráfica** *(13/13 casos en Calidad)*, listos para credenciales de producción, con idempotencia de emisión, asignación oficial de N.º de Control, códigos QR legales, descarga segura de PDF oficial y distinción `[EXONERADA]` / `[NO SUJETA]` en renglones al 0% (código tributario `E`). |
| **Providencia SNAT/2011/0071** | Estructura legal de Facturas, Notas de Crédito (`NC`), Notas de Débito (`ND`) y Presupuestos con identificación completa de emisor/receptor, RIF, domicilio fiscal y leyenda obligatoria `CONTRIBUYENTE FORMAL · SIN DERECHO A CRÉDITO FISCAL` cuando corresponde. |
| **Providencia SNAT/2022/000013 (IGTF 3% total y parcial)** | Exclusivo para **Sujetos Pasivos Especiales (SPE)** (oculto y bloqueado en servidor para Formales y Ordinarios). Soporta **IGTF 3% total o parcial en pagos mixtos** (porción en divisas + remanente en Bolívares) en Facturas, Notas de Débito y Notas de Crédito proporcionales con tope de base disponible, registro congelado (`igtf_base_usd` / `igtf_base_bs`), relación quincenal Forma 99032 y división automática de `FormasPago` (`09` USD + `02` VES) en The Factory HKA. |
| **Arts. 70 y 72 del RLIVA · Art. 34 LIVA** | **Libro de Ventas** (con criterio seleccionable de tasa BCV del día o histórica en Notas de Crédito) y **Libro de Compras** completo con **Notas de Crédito y Notas de Débito de proveedores**, clasificación de crédito fiscal (**100% deducible**, **Prorrata Art. 34 LIVA** automática en enteros exactos o **Sin derecho a crédito**), campos de importación (**Planilla DUA / Expediente**), separación al 0% en Exentas, Exoneradas y No Sujetas, Resumen de IVA, Alcaldía y exportación en PDF y Excel/CSV. |
| **Art. 128 de la Ley del BCV** | Doble expresión bimoneda con monto legal obligatorio en Bolívares (`Bs.`) a tasa oficial del Banco Central de Venezuela congelada históricamente en cada documento y pago, semáforo diario de vigencia y bloqueo fiscal en Modo Real ante tasa vencida (con soporte de feriados bancarios y *override* auditado para Administradores). |
| **Providencia SNAT/2025/000054 (Retención IVA)** | Registro en ventas y módulo completo de **Agente de Retención en Compras (SPE)** al **75% o 100%** con correlativo legal atómico `AAAAMMSSSSSSSS`, comprobante PDF, bloqueo de anulación en quincena cerrada y descarga directa del **archivo TXT oficial SENIAT (16 columnas tabuladas, expansión multi-alícuota)** para enteramiento quincenal. |
| **Decreto 1.808 · SNAT/2025/000048 (Retención ISLR y UT)** | Módulo de **Agente de Retención ISLR en Compras** con **catálogo ampliado de 16 conceptos Decreto 1.808** y validación estricta por defecto contra tarifa oficial (permitiendo excepción explícita vía `porcentaje_manual`), **Unidad Tributaria configurable** (sembrada a Bs. 43,00 desde `02/06/2025`, Gaceta 43.140), cálculo automático del sustraendo para Personas Naturales en `BigInt`, comprobante PDF y exportación del **archivo XML oficial SENIAT**. |

---

## 2. Reglas Contables e Invariantes de Integridad

1. **Aritmética monetaria en centavos enteros (`BigInt`):** Todos los montos en Bolívares y Dólares, el sustraendo ISLR y las tasas BCV (`tasa_e8`, escala $10^8$) se procesan y almacenan exclusivamente como enteros exactos. Jamás se usa aritmética de punto flotante en cálculos monetarios ni en impuestos.
2. **Inmutabilidad fiscal a nivel de base de datos (Modo Real):** **24 *triggers* nativos de SQLite** bloquean cualquier `UPDATE` o `DELETE` sobre documentos, renglones, impuestos, pagos, compras, impuestos de compra, comprobantes de retención practicados (`retenciones_compras`), guías de despacho (`guias_despacho`), contingencias (`contingencia_documentos`), historial de control fiscal (`control_fiscal_historial`) y movimientos de stock emitidos en Modo Real (incluyendo el congelamiento de `igtf_base_usd` e `igtf_base_bs`, con ventana auditada de 24h para `control_fiscal` manual en `APP_SENIAT` sin entrega ni pagos). Las correcciones fiscales solo proceden vía anulación justificada, Nota de Crédito o Nota de Débito.
3. **Correlativos atómicos y guardas anti-concurrencia:** Los contadores de Facturas, NC, ND, Presupuestos, Control Interno, Recibos y Comprobantes de Retención (`AAAAMMSSSSSSSS`) se incrementan dentro del mismo `db.batch()` atómico de emisión, junto con verificaciones SQL que impiden devoluciones o reversiones de IGTF superiores al disponible original.
4. **Migraciones estrictamente acumulativas:** El esquema evoluciona mediante **32 migraciones numeradas (`0001` a `0032_pagos_conciliacion_v6_16`)** aplicadas de forma idempotente sin alterar migraciones desplegadas previamente; soporta alícuotas de IVA `0%`, `8%`, `16%` y `31%` (adicional/suntuario), clasifica históricos al 0% como `EXENTA`, compras previas como `FACTURA` con crédito fiscal `TOTAL`, evita duplicados de retenciones vigentes mediante índice único parcial y almacena opcionalmente datos bancarios de conciliación y desglose de efectivo/vuelto (`pagos`).
5. **Separación de inventario y gastos operativos:** Las facturas de proveedores combinan productos de Kardex (con costo promedio ponderado) y gastos operativos o servicios que alimentan el Libro de Compras sin distorsionar existencias.
6. **Aislamiento de costos y RBAC en servidor:** Roles **Súper Admin**, **Administrador** (sin censura dentro de su negocio), **Supervisor** (operación diaria sin modificar ajustes fiscales, APIs ni ver costos/ganancias), **Cajero** (facturación y cobros), **Bodega** (productos, compras e inventario) y **Contador** (solo lectura con acceso al costo contable en Inventario Valorizado y Compras, sin acceso a Ganancias ni edición) validados en cada petición. `CAJERO` y `SUPERVISOR` jamás reciben costos ni ganancias desde SQL ni a través del filtro central `sinCostos()`.
7. **Guardia de tasa manual en pagos en Bolívares y en Ajustes:** Si una tasa tecleada manualmente en pagos difiere más del margen configurable (`MAX_DESVIACION_TASA_PAGO_PCT`, 5% por defecto) respecto a `perfil_emisor.tasa_bcv`, el servidor responde `409 TASA_DISTINTA` y exige confirmación auditada de un Administrador (`TASA_PAGO_DISTINTA_OVERRIDE`). Adicionalmente, en `PUT /api/config`, si la tasa manual BCV difiere más del margen configurable (`MAX_DESVIACION_TASA_MANUAL_PCT`, 15% por defecto) respecto a la tasa vigente o a `_mt_tasa_bcv_global`, rechaza con `409 TASA_FUERA_DE_RANGO` (solo el Administrador puede confirmar variaciones moderadas con `confirmar_tasa_distinta: true`; el Supervisor nunca puede forzar y recibe aviso por correo al Administrador y Súper Admin; valores extremos `< 1/10×` o `> 10×` quedan bloqueados salvo autorización del Súper Admin), registrando siempre `TASA_BCV_CAMBIO` con valor anterior y nuevo.

---

## 3. Arquitectura Técnica (Edge Serverless Multi-Inquilino)

- **Runtime y Edge Placement:** Cloudflare Workers con Hono v4 y TypeScript estricto (`src/index.ts`), **`[placement] mode = "smart"`** en `wrangler.toml` para ejecutar el Worker junto a D1, paralelización de `GET /api/estado` (`Promise.all`) y servicio de activos estáticos (`public/`) desde Cloudflare Assets con **caché Edge de 30 días** en `/vendor/*`, `/img/*`, `*.png`, `*.ico` y `*.svg`.
- **Base de datos:** Cloudflare D1 (SQLite distribuido) con aislamiento por empresa (*database-per-tenant*) y **`primary_location_hint: "enam"`** (Este de Norteamérica, la región D1 de menor latencia hacia Venezuela) al aprovisionar nuevas bases, diagnóstico automático de salud (`src/salud-bd.ts`), snapshots previos al `PATCH` de bindings Cloudflare con reversión segura desde Súper Admin, historial de cobros SaaS paginado/filtrado sin tope global (índice compuesto `0025`) y verificación de integridad centavo a centavo.
- **Respaldos, exportación portable y Cloudflare R2:**
  - Exportación en *streaming* comprimido (`.json.gz` vía `CompressionStream("gzip")`), paginación *keyset*, subida multipart y firma criptográfica **`hmac:v2`** (SHA-256 *streaming*) sin cargar bases completas en memoria.
  - Exportación portable por cliente en **`.zip`** (`GET /api/sistema/respaldo-portable` y `/api/inquilinos/:codigo/respaldo-portable`) con **`respaldo-completo.json`** restaurable + hojas **`.csv`** compatibles con Excel/LibreOffice/otros sistemas + `LEEME.txt`.
  - **Punto de Restauración Maestro** (`POST /api/inquilinos/restaurar-maestro`) y **restauración por empresa** (`POST /api/inquilinos/:codigo/restaurar`) tipo Windows con validación HMAC/SHA-256 y preservación garantizada de triggers.
  - Copias diarias operativas retenidas 30 días y respaldos mensuales operativos sin poda automática (**la custodia fiscal legal de 10 años corresponde al contribuyente y a su Imprenta Digital autorizada**, no a FacturaYa).
- **Correo transaccional multi-proveedor:** Failover automático `Brevo → Resend → Zoho ZeptoMail` con cuotas diarias UTC, `Message-ID` RFC 5322, `Idempotency-Key`, estado previo `INTENTANDO`/`INDETERMINADO`, webhooks autenticados (fail-closed) y bloqueos almacenados solo como HMAC-SHA256.
- **Tasa BCV oficial primero:** Prioriza `bcv.org.ve` con extracción de `fecha_valor` real, validación cruzada con respaldo secundario (>0.5% prioriza BCV oficial) y guardia anti-anomalías (>15% retenido para aprobación explícita).
- **Seguridad y cumplimiento:**
  - Contraseñas con PBKDF2-SHA256 + *pepper* HMAC (`pbkdf2p$`), sesiones `HttpOnly` / `Secure` / `SameSite=Lax`, y **2FA TOTP (RFC 6238)** con QR SVG local y códigos de respaldo de un solo uso.
  - Cifrado en reposo **AES-256-GCM** para credenciales de integraciones externas con rotación sin cortes (`MASTER_KEY_ANTERIOR`).
  - Protección CSRF estricta (`Origin`/`Referer` validado contra `c.req.url` + `Sec-Fetch-Site`), Cloudflare Turnstile, cabeceras de seguridad (`HSTS`, `CSP`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`) y descarga de PDF remoto de Imprenta Digital con validación manual de cada redirección (`redirect: "manual"`, máx. 3 saltos HTTPS verificados).
  - Páginas legales estáticas (`/terminos.html` y `/privacidad.html`) libres de scripts inline (100% conformes con CSP) e indexadas en `public/sitemap.xml`.
- **Frontend SPA + PWA:** JavaScript modular estándar (22 módulos ES nativos en `public/`, incluidos `guias.js` y `contingencia.js`, cero rastreadores publicitarios), generación local de documentos PDF (`pdf-lib`), exportación CSV/Excel, Manual Ilustrado de Usuario (`public/manual.html` + `public/Manual-FacturaYa-VE.pdf` vía `npm run manual:pdf`), **Guía de Formalización para Emprendedores** atemporal sin versión de programa (`public/guia-formalizacion.html`, `public/guia-formalizacion.js`, `public/guia-img/*` y `public/Guia-Formalizacion-FacturaYa-VE.pdf` vía `npm run guia:pdf`) y Service Worker *Network-First* (`facturaya-shell-v615`) que jamás cachea rutas `/api/*`.

---

## 4. Automatización Nocturna, Modo Plan Free y Silencio Diurno

`wrangler.toml` separa la operación comercial diurna del mantenimiento nocturno y soporta **`MODO_PLAN_FREE = "1"`** (1 empresa por turno cada 2 minutos por fases con candado exclusivo y checklist visible en panel) para operar holgadamente dentro de los límites de Cloudflare Workers Free (10 ms CPU / 50 consultas D1 por invocación) antes de migrar a Workers Paid (`MODO_PLAN_FREE = "0"`, lotes de 25 empresas y cobros SaaS de hasta 40/turno encadenados):

| Cron (UTC) | Hora Venezuela (VET) | Proceso ejecutado |
| :--- | :--- | :--- |
| `*/2 6-7 * * *` | **2:00 – 3:58 AM (cada 2 min)** | Ventana nocturna única sin solapamiento (**60 turnos/noche**, protegida por candado exclusivo atómico con **TTL de 150 s y renovación automática por empresa en lotes Workers Paid**): tasa BCV global, bindings D1 y ejecución escalonada por fases (`EMPRESAS` → `COBRO_SAAS` días 1–3 hasta 2/turno en Free o 40/turno encadenados en Paid sin suspensión automática → `PROMOCION_MENSUAL` R2 hasta 8/turno con 0 lecturas D1 → `CIERRE` dedicado con poda R2 y resumen). Al completar el día, los turnos restantes salen en <5 ms. |
| `0 12,17,22 * * *` | **8:00 AM / 1:00 PM / 6:00 PM** | **Silencio diurno (6:00 AM – 9:00 PM VET):** consulta únicamente la tasa BCV oficial global y limpia entornos `DB_DEMO` expirados. |

---

## 5. Configuración de Secretos y Despliegue

> **Seguridad:** Ninguna clave privada, token ni contraseña forma parte de este repositorio. Todas las credenciales se configuran exclusivamente en **Cloudflare Dashboard → Workers → Variables and Secrets** (o mediante `wrangler secret put`).

Consulta `.env.example` para ver el listado de variables de entorno admitidas (sin valores reales):
- Requeridos en producción: `MASTER_KEY` y `SUPER_ADMIN_EMAIL`.
- Rotación sin pérdida de acceso: `MASTER_KEY_ANTERIOR` (opcional, permite descifrar credenciales previas y validar firmas de respaldos antiguos mientras se recifran).
- Opcionales según integraciones activas: claves de proveedores de correo y sus secretos de webhook, `TURNSTILE_SECRET_KEY`, `PBKDF2_ITERACIONES`, `WHATSAPP_CONTACTO` y `CG_PAYLOAD_V2` (**activa por defecto** según especificación oficial CG v14; definir `"0"` solo para forzar el esquema legado V1).

### Medición real de CPU en Cloudflare (`wrangler tail`) y ajuste de `PBKDF2_ITERACIONES`
- Con `MODO_PLAN_FREE = "1"` el sistema usa **50.000 iteraciones PBKDF2** (medido en pruebas: **8,6 ms de mediana y 12,7 ms de p95** en `POST /api/login` frente al límite de 10 ms del plan gratuito; el panel de Súper Admin muestra las iteraciones vigentes).
- Para auditar el consumo real de CPU en producción ejecuta:
  ```bash
  npx wrangler tail --format json
  ```
  Inspecciona el campo `cpuTime` de `POST /api/login`, `/api/informes/*` y ejecuciones `scheduled`. Si registras errores `1102` (CPU exceeded) en `POST /api/login` bajo Plan Free, configura `PBKDF2_ITERACIONES` hacia `30000` (mínimo permitido: **nunca por debajo de `30000`**), o activa **Workers Paid ($5/mes)** y cambia `MODO_PLAN_FREE = "0"` para operar con 100.000 iteraciones.

### Desarrollo local sin Turnstile (`.dev.vars`)
Para levantar el Worker en local con Cloudflare Wrangler sin activar el widget anti-bots de Turnstile, crea un archivo `.dev.vars` en la raíz del proyecto (**excluido de Git en `.gitignore`; nunca lo subas al repositorio**):

```ini
TURNSTILE_SITE_KEY=""
MASTER_KEY="tu_llave_maestra_local_de_prueba_32_bytes"
SUPER_ADMIN_EMAIL="tu_correo_local@ejemplo.invalid"
```

Luego inicia el servidor local de Wrangler en el puerto `8787`:

```bash
npx wrangler dev --local --port 8787
```

### Lista de comprobación previa al primer cliente (Lanzamiento formal)
1. Completar todos los marcadores `[COMPLETAR]` (titular/razón social, RIF, domicilio fiscal y jurisdicción competente) en `public/terminos.html` y `public/privacidad.html`, y validarlos con un abogado mercantil/tributario en Venezuela.
2. Verificar el cumplimiento legal en frío ejecutando:
   ```bash
   RELEASE_LEGAL=1 npx tsx --test tests/v6-0-5-ajustes.test.ts
   ```
   *(En CI normal solo emite advertencia; con `RELEASE_LEGAL=1` falla si queda algún `[COMPLETAR`).*
3. Revisar en Súper Admin el informe **«Empresas afectadas»** antes de desplegar para confirmar que ningún cliente en `REAL` + `IMPRENTA_DIGITAL` siga en `PRUEBAS` o sin credenciales de Producción.
4. Confirmar con tu contador el catálogo ISLR (16 conceptos Decreto 1.808), la descarga TXT/XML en el validador del SENIAT y activar **Workers Paid** apenas incorpores clientes pagos.

### Checklist técnico verificado para Producción (TFHKA v2.2 y CG v14)
Tanto **The Factory HKA** (API Emisión v2 `IT-21-01-01 V02` · `emisionv2.thefactoryhka.com.ve` / `demoemisionv2.thefactoryhka.com.ve`) como **CG La Imprenta Digital** (API v14 · `produccion.cgimprenta.digital` / `calidad.cgimprenta.digital`) cuentan con validación estructural completa contra especificaciones oficiales y esquemas JSON del proveedor:

1. **The Factory HKA (`THE_FACTORY_HKA`):**
   - **Retención de IVA (`05`) multi-alícuota:** Compras con renglones gravados (16%/8%/31%) y exentos (0%) envían múltiples líneas en `DetallesRetencion` con aritmética entera exacta y `TotalBaseImponible` consistente.
   - **Retención de IVA (`05`) negativa sobre Nota de Crédito:** Envío de `EsNegativo: true`, `TipoDocumento: "02"` y `InfoAdicionalItem: [{ Campo: "Fafectada", Valor: ... }]`.
   - **Retención de ISLR (`06`) con y sin sustraendo:** Persona Natural con sustraendo (`TipoComprobante: "2"`, 4 decimales en `PorcentajeRetencion`, ausencia de campos `[0128]` como `TotalIVA`/`TotalRetenido`/`MontoExento`/`Porcentaje`), Persona Jurídica sin sustraendo (`TipoComprobante: "1"`), `TipoDocumento` real (`01`/`02`/`03`) y sin copiar la serie del comprador a `SerieDocumento` del proveedor.
   - **Factura con IGTF 3% parcial y total:** Pago mixto (`FormasPago` `09` USD + `02` VES), derivación exacta Bs/USD cuando se informa `igtf_base_usd`, y `TransaccionId` alfanumérico (regla `[1002]`).
   - **Guía de Despacho / Orden de Entrega (`04`):** Emisión y descarga de PDF oficial vía `DescargaArchivo`.
2. **CG La Imprenta Digital (`CG_IMPRENTA`, `CG_PAYLOAD_V2` activo por defecto):**
   - **Reglas CG v14 activas por defecto (`CG_PAYLOAD_V2`):** Mapeo tributario **`"N"` (Monto No Sujeto)** y **`"E"` (Exento / Exonerado)**, desambiguación determinista `D2`/`D3` (incluyendo Notas de Crédito parciales), campo `sucursal` hasta 300 caracteres y `mostrar_formas_de_pago` + `order_payment_methods` (`divisa` + `efectivo`) en IGTF parcial/total. (Configurable con `CG_PAYLOAD_V2="0"` para revertir al legado V1).
   - **Validación previa de RIF:** Rechazo `HTTP 400` antes de invocar la red ante RIF inválido sin consumir cupo en CG.

---

## 6. Protección de Datos ante Actualizaciones y Errores

Actualizar el código del sistema en GitHub o Cloudflare **jamás borra ni altera las bases de datos de los clientes** (facturas, notas de crédito/débito, clientes, compras, pagos ni retenciones):
1. **Separación total código vs. datos + `keep_bindings`:** El script `scripts/deploy-seguro-cloudflare.mjs` sube únicamente el código compilado con `keep_bindings: ["d1", "r2_bucket", "plain_text", "secret_text", "assets"]` y `keep_assets: true` para **no desconectar jamás las bases dedicadas `DB_n`**. Además, el mantenimiento de las **2:00 AM** detecta automáticamente cualquier `DB_n` sin enlace nativo y lo reconecta vía Cloudflare API.
2. **Migraciones acumulativas y atómicas:** Cada migración (`0001`..`0033`, incluyendo `idx_compras_modo_fecha` en `0033`) solo agrega estructuras nuevas con valores por defecto retrocompatibles y se ejecuta en bloque todo-o-nada (`db.batch`). Si ocurre un error, SQLite revierte el cambio automáticamente sin tocar datos previos.
3. **Inmutabilidad a nivel de base de datos:** **24 *triggers* nativos en SQLite** impiden cualquier borrado o modificación destructiva sobre registros emitidos en Modo Real.
4. **Respaldo, portabilidad y recuperación multicapa:** Exportación portable `.zip` (`JSON` + `CSV` Excel) por empresa, respaldo automático diario `.json.gz` firmado en R2 (30 días), respaldo mensual operativo sin poda, **Punto de Restauración Maestro** y por cliente desde Súper Admin, *snapshots* con reversión para bindings de Cloudflare y *Time Travel* de Cloudflare D1. *(La custodia fiscal legal de 10 años corresponde al contribuyente y a su Imprenta Digital autorizada).*

---

## 7. Pruebas Automatizadas e Integración Continua (CI)

El repositorio cuenta con **198 pruebas unitarias y de integración** (más **3 benchmarks *opt-in* de presupuesto Plan Free** activables con `RUN_PRESUPUESTO_GRATIS=1`; **201 subtests en total**) en `tests/` ejecutadas automáticamente en cada `push`/`PR` mediante `.github/workflows/ci.yml` (Node.js 22):

```bash
npm ci
npm run tipos
npx tsx --test tests/*.test.ts
RUN_PRESUPUESTO_GRATIS=1 npx tsx --test tests/prueba_*_plan_gratuito.test.ts
npx wrangler deploy --dry-run
```

Para regenerar `public/Manual-FacturaYa-VE.pdf` y/o `public/Guia-Formalizacion-FacturaYa-VE.pdf` directamente desde sus fuentes HTML (Chromium headless, sin dependencias de producción):

```bash
npm run manual:pdf   # regenera Manual-FacturaYa-VE.pdf y Guia-Formalizacion-FacturaYa-VE.pdf
npm run guia:pdf     # regenera únicamente Guia-Formalizacion-FacturaYa-VE.pdf
```

### Documentación y Manuales Incluidos en la App
- **Manual Ilustrado paso a paso (`public/manual.html` + `public/Manual-FacturaYa-VE.pdf`):** Recorrido visual con 20 capturas reales de interfaz de usuario (`ADMIN`, sin pantallas de Súper Admin): acceso/2FA/PWA, clientes y catálogo, emisión de facturas/presupuestos/NC/ND, cobros mixtos y recibos, inventario/compras/retenciones IVA e ISLR, libros SENIAT por quincena, ajustes de tasa BCV/modalidad digital y **Cap. 10 (Guías de Despacho y Contingencia)**.
- **Guía de Formalización para Emprendedores (`public/guia-formalizacion.html` + `public/Guia-Formalizacion-FacturaYa-VE.pdf`):** Guía financiera y legal interactiva de 15 páginas (edición atemporal `2026`, sin número de versión del sistema) con lista de arranque, selector de contribuyente (`Formal` / `Ordinario` / `Especial`), simulador de pago mixto con IGTF 3% y asistente *¿Anular o Nota de Crédito?*
- **Entorno Demo aislado (`DB_DEMO`):** Crea empresas ficticias con **6 meses completos de historial realista** (48 facturas, 18 compras/gastos, NC/ND, presupuestos, pagos Fase 1 con referencias únicas y efectivo/vuelto, guías de despacho, contingencia y retenciones IVA/ISLR en `ESPECIAL`). Al vencer el contador o cerrarse manualmente desde Súper Admin, **cierra sesión en todos los dispositivos** (revocando `sesiones` y borrando cookies `sid`/`inq`) y vacía `DB_DEMO` por completo.

### Batería E2E local contra Worker real (`workerd` + D1/R2 locales)
> **⚠️ IMPORTANTE — NO ejecutar contra producción:** `scripts/prueba_e2e_workerd_facturaya.py` crea datos sintéticos de prueba (usuarios, clientes, facturas, pagos, contingencias y guías) y bloquea automáticamente cualquier `--base-url` distinto de `127.0.0.1` o `localhost`. Ejecútalo exclusivamente contra `wrangler dev --local` con `.dev.vars` local sin Turnstile:

```bash
npx wrangler dev --local --port 8787
python3 scripts/prueba_e2e_workerd_facturaya.py --base-url http://127.0.0.1:8787
```

Cobertura verificada:
- Precisión en centavos enteros (`public/dinero.js`, `src/reglas-fiscales.ts` y 0 multiplicaciones flotantes en todo `src/`, incluido el entorno Demo).
- Compatibilidad e integración API con **The Factory HKA** (incluyendo saneamiento `TransaccionId` regla `[1002]`, `FormasPago` mixtas e IGTF parcial) y **CG La Imprenta Digital** (incluyendo descarga de PDF oficial con validación de redirecciones).
- IGTF parcial (SNAT/2022/000013), inmutabilidad D1, informe IGTF y NC proporcional.
- Separación fiscal IVA 0% (`EXENTA`, `EXONERADA`, `NO_SUJETA`) y alícuotas `0%`, `8%`, `16%` y `31%` en Catálogo, Facturación, Compras, Libros y cierre mensual CSV.
- Agente de Retención en Compras (IVA SPE 75%/100% + ISLR Decreto 1.808 con catálogo de 16 conceptos, validación estricta por defecto, UT configurable y sustraendo automático en `BigInt`, TXT IVA SENIAT 16 columnas y XML ISLR SENIAT).
- Cumplimiento **SNAT/2026/00093**, migración `0029`, higiene de repositorio (cero datos personales), páginas legales estáticas sin scripts inline, `sitemap.xml`, `package-lock.json` sincronizado y protección de datos ante migraciones repetidas o fallidas.
- RBAC de costos, tasa BCV oficial + guardia anti-anomalías + bloqueo de tasa vencida, escala multi-inquilino (130+ empresas), respaldos R2 *streaming* `.json.gz` con límite anti *zip-bomb* y validación HMAC previa, failover de correo, CSRF, PBKDF2 *pepper* y 2FA TOTP.

---

## 8. Historial Técnico de Actualizaciones Recientes

### Actualización Post-`v6.0.15` (2026-12-18 / 2026-12-19) — Fase 1 Conciliación de Pagos, Cierre Global Demo + 6 Meses y Fix CI Caracas
- **Fase 1 — Conciliación bancaria opcional, referencias únicas y contador de billetes/vuelto (Migración `0032_pagos_conciliacion_v6_16`):** Campos opcionales en `pagos` (`banco_emisor`, `banco_receptor`, `pagador_nombre`, `pagador_documento`, `pagador_contacto`, `referencia_norm`, `detalle_efectivo_json`) con índices únicos parciales anti-duplicados por banco/referencia (`idx_pagos_ref_banco_unica` e `idx_pagos_ref_global_unica`), sugerencia automática de teléfono/correo del cliente en **Pago Móvil, Transferencia, Zelle, Binance y PayPal**, y desglose exacto de billetes recibidos + cálculo de vuelto en efectivo en enteros exactos.
- **Blindaje del ciclo de vida Demo y anti-trampa Súper Admin (`src/index.ts`, `src/inquilinos.ts`, `src/rutas/inquilinos.ts`, `src/demo.ts`, `public/app.js`):** Corrige el fallo donde entrar a ver `DB_DEMO` persistía en `_mt_super_vista` y podía dejar atrapado al Súper Admin al vencer la Demo. Ahora `_mt_super_vista` **jamás** guarda `DB_DEMO`; al expirar el contador o cerrarse manualmente (`POST /api/demo/cerrar`), el sistema invalida el estado global, borra todas las filas de `DB_DEMO.sesiones`, elimina cookies `sid`/`inq` para cualquier usuario (incluido Súper Admin), limpia `inq_tab`, vacía por completo `DB_DEMO` y mantiene accesos de salida visibles (`↩️ Volver a Principal` e `🏢 Inquilinos`).
- **Entorno Demo ampliado a 6 meses realistas por régimen (`src/demo.ts`, `public/inquilinos.js`, `tests/demo-v4-9.test.ts`):** Duplica el historial semilla de 3 a **6 meses completos** (`48 facturas` + `18 compras/gastos` + NC/ND + presupuestos), fiel a cada régimen (`FORMAL` exento 0%, `ORDINARIO` IVA 16%/8%/0% sin IGTF, `ESPECIAL` IVA + IGTF 3% + `retenciones_compras` IVA 75% e ISLR 5%), incorporando datos bancarios Fase 1, efectivo/vuelto, `guias_despacho` y `contingencia_documentos`.
- **Corrección de pruebas por zona horaria UTC → Caracas (`tests/v6-0-13-etapa2.test.ts`, `tests/v6-0-14-ajustes.test.ts`):** Reemplaza `new Date().toISOString().slice(0, 10)` por `fechaCaracas()` para evitar fallos en GitHub Actions entre 20:00 y 23:59 VET (CI `1ebd2dc` en verde).
- **Endurecimiento post-auditoría (`0033` + `keep_bindings` + Portabilidad ZIP + Punto de Restauración + Custodia 10 años):**
  - **Despliegue seguro (`scripts/deploy-seguro-cloudflare.mjs`):** sube el bundle con `keep_bindings: ["d1", "r2_bucket", "plain_text", "secret_text", "assets"]` y `keep_assets: true` (nota: `"d1"` es el tipo oficial de la REST API de Cloudflare para D1) para no desconectar bases `DB_n` dinámicas.
  - **Auto-reconexión D1 a las 2:00 AM (`src/mantenimiento.ts`):** detecta cualquier `DB_n` activa que haya perdido su binding en `env` incluso en lotes de continuación y la reconecta automáticamente vía Cloudflare API.
  - **Migración `0033_indice_compras_modo_fecha`:** añade `CREATE INDEX IF NOT EXISTS idx_compras_modo_fecha ON compras (modo, fecha)` sin riesgo para datos existentes.
  - **Exportación portable ZIP (`src/zip-export.ts`):** descarga en `.zip` (compatible con Windows/Mac/Android/Excel) con `respaldo-completo.json` restaurable + carpeta `csv/` con todas las tablas operativas + `LEEME.txt`.
  - **Punto de Restauración Maestro y por empresa (`src/restaurar-maestro.ts`):** restauración individual (`POST /api/inquilinos/:codigo/restaurar`) y total (`POST /api/inquilinos/restaurar-maestro`) tipo Windows, con validación SHA-256/HMAC, contraseña de Súper Admin, confirmación explícita y preservación garantizada de triggers en bloque `finally`.
  - **Corrección legal de custodia 10 años y ruta de prueba:** elimina afirmaciones de que FacturaYa guarda facturas por 10 años en portada, EXENET, Términos, Privacidad, R2 y manuales (la custodia legal de 10 años corresponde al contribuyente y su Imprenta Digital autorizada), y actualiza `tests/demo-v4-9.test.ts` a `/api/correos/panel`.
  - **Informe de Auditoría Anónimo (`src/auditoria-sistema.ts`, `GET /api/inquilinos/informe-auditoria`):** botón en *Súper Admin → Salud BD* para descargar `.json` o copiar resumen técnico de solo lectura (migraciones, triggers, `idx_compras_modo_fecha`, bindings `DB_n` desconectados, latencias D1, crons y circuitos de correo) sanitizado estrictamente sin clientes, RIFs, correos, teléfonos, IPs, facturas ni secretos.

### `v6.0.15` (2026-12-18) — Plausibilidad de Tasa BCV Manual, Auditoría/Alertas y Batería E2E Local Reutilizable
- **Validación de plausibilidad en Tasa BCV Manual (`src/reglas-fiscales.ts`, `src/index.ts`, `public/app.js`, `.env.example`):** `evaluarPlausibilidadTasaManual()` en aritmética entera exacta `BigInt` valida la nueva tasa manual contra la tasa vigente de `perfil_emisor` y la tasa oficial global (`_mt_tasa_bcv_global`, expuesta en `GET /api/estado`). Desviaciones `> 15%` (`MAX_DESVIACION_TASA_MANUAL_PCT`) devuelven `HTTP 409 TASA_FUERA_DE_RANGO` salvo `confirmar_tasa_distinta: true` de `ADMIN`/`SUPER_ADMIN`; el `SUPERVISOR` recibe `403` si intenta forzar y `409` sin confirmar; valores extremos `< 1/10×` o `> 10×` quedan bloqueados incluso con confirmación de `ADMIN` (solo `SUPER_ADMIN`). En `public/app.js`, el formulario muestra la advertencia en vivo `«La nueva tasa difiere X % de la anterior»` antes de guardar.
- **Auditoría exacta y alerta por correo (`src/index.ts`):** Cada cambio en `tasa_bcv` o `tasa_bcv_modo` registra `TASA_BCV_CAMBIO` con valor anterior, nuevo, modo, usuario, rol y porcentaje de desviación; cuando quien realiza el ajuste es un `SUPERVISOR`, notifica por correo electrónico al `ADMIN` de la empresa y al `SUPER_ADMIN` respetando cuotas de plataforma.
- **Batería E2E reutilizable para `workerd` (`scripts/prueba_e2e_workerd_facturaya.py`, `README.md`, `public/manual.html`, `public/Manual-FacturaYa-VE.pdf`):** Incorpora el script Python 3 sin dependencias externas para validar seguridad HTTP, RBAC, ciclo de ventas, concurrencia, contingencia, guías, respaldos, plausibilidad de tasa y formato `control_fiscal` contra `wrangler dev --local` (con bloqueo estricto contra ejecución en producción), junto con actualización de `public/manual.html` y regeneración de `public/Manual-FacturaYa-VE.pdf` (`Edición 18-dic-2026 · v6.0.15`).
- **Guía de Formalización para Emprendedores (`public/guia-formalizacion.html`, `public/guia-formalizacion.js`, `public/guia-img/*`, `public/Guia-Formalizacion-FacturaYa-VE.pdf`, `tests/v6-0-15-guia-formalizacion.test.ts`):** Guía financiera y legal interactiva **sin número de versión del sistema** (edición atemporal `2026`) con lista de arranque persistente, selector de contribuyente (`Formal` / `Ordinario` / `Especial`), simulador de pago mixto con IGTF 3%, asistente *¿Anular o Nota de Crédito?* + diagrama SVG en español, matriz de 4 escenarios y versión PDF de 15 páginas (con equivalentes estáticos imprimibles). Enlazada en el pie de portada, en **Ajustes → Soporte** y en `public/manual.html`. Además se reubicó `exenetve-pages.zip` fuera de `public/` para evitar su publicación accidental en Cloudflare Assets.

### `v6.0.14` (2026-12-16 / 2026-12-18) — Hardening `control_fiscal`, Conectores CG v14 / TFHKA v2.2 Listos para Producción, Limpieza `src/d1.ts` y Manual Completo (Etapa 3)
- **Hardening del N.º de Control manual en «Sistema Digital SENIAT» (`src/migraciones.ts`, `src/reglas-fiscales.ts`, `src/rutas/documentos.ts`, `src/rutas/sistema.ts`, `public/factura.js`, `public/app.js`, `public/medio.js`):** Nueva migración acumulativa **`0031_ajustes_v6_14`** con tabla *append-only* `control_fiscal_historial` (y *triggers* de inmutabilidad), columna `entregado_en` y recreación de `doc_inmutable` permitiendo una única ventana de corrección controlada de **24 horas** solo para `ADMIN`/`SUPER_ADMIN` cuando no haya entrega de PDF ni pagos vigentes (con auditoría `CONTROL_FISCAL_CORREGIDO`). Validación de formato contra lista configurable `control_fiscal_formatos` en `parametros_fiscales` (por defecto `^\d{2}-\d{8}$`, rechazo `HTTP 400`), entrada doble con vista previa ampliada, alertas no bloqueantes de saltos de secuencia, filtro/pestaña **«Facturas sin N.º de control»** y contador/aviso clickable en Inicio (`facturas_sin_control`).
- **Conectores CG La Imprenta Digital v14 y The Factory HKA v2.2 listos para producción (`src/imprenta-cg-payloads.ts`, `src/imprenta-tfhka-payloads.ts`, `src/imprenta-tfhka.ts`, `src/rutas/compras.ts`, `src/rutas/documentos.ts`, `.env.example`):** Activa **`CG_PAYLOAD_V2` por defecto** (`"N"`, desambiguación `D2`/`D3` también en NC parcial, `sucursal`, `order_payment_methods` / `mostrar_formas_de_pago`; apagable con `CG_PAYLOAD_V2="0"`), rechaza RIFs malformados con `HTTP 400` y 0 llamadas a CG, sincroniza `igtf_base_bs`/`igtf_base_usd` en enteros exactos para TFHKA, emite `DetallesRetencion` multi-alícuota/exento en retenciones IVA Tipo `05`, corrige `TipoDocumento` en retenciones ISLR Tipo `06` sin copiar `imprenta_serie` del comprador a `SerieDocumento` del proveedor.
- **Guía de 4 pasos `APP_SENIAT`, limpieza de `src/d1.ts` y Manual Ilustrado Etapa 3 (`public/medio.js`, `public/manual.html`, `public/Manual-FacturaYa-VE.pdf`, `src/cloudflare-api.ts`):** Muestra flujo explícito de 4 pasos al elegir «Sistema Digital SENIAT» (aclarando que el PDF sin N.º de Control es **de referencia**), elimina `src/d1.ts` dejando únicamente `tests/d1.ts` para pruebas locales, y actualiza el Manual Ilustrado de Usuario + PDF (`Edición 17-dic-2026 · v6.0.14`) con **Cap. 10 (Guías y Contingencia)** y todas las funciones operativas (PWA, recuperación/2FA, presupuestos, pagos mixtos, recibos, compras/UT, retenciones vía imprenta e informes por quincena).

### `v6.0.13` (2026-12-15) — Etapa 2: Retenciones vía Imprenta Digital, Guías de Despacho y Contingencia `SNAT/2026/00093`
- **Migración `0030_etapa2_retenciones_guias_contingencia_v6_13` (`src/migraciones.ts`):** Incorpora soporte de sellado en Imprenta Digital sobre `retenciones_compras`, nuevas tablas inmutables `guias_despacho` y `contingencia_documentos` con sus *triggers* SQLite de protección en Modo Real (`guia_*`, `contingencia_*`), elevando los candados de integridad a **24 triggers**.
- **Retenciones IVA/ISLR vía Imprenta Digital (`src/rutas/compras.ts`, `public/compras.js`):** Transmite automáticamente comprobantes de retención cuando el negocio opera con Imprenta Digital autorizada, habilitando **🏛️ PDF Imprenta Oficial**, **🔄 Reintentar Imprenta** y anulación notificada.
- **Guías de Despacho / Órdenes de Entrega y Contingencia (`src/rutas/guias.ts`, `src/rutas/contingencia.ts`, `public/guias.js`, `public/contingencia.js`):** Gestión integral de traslados (`GD-` / `OE-`) vinculados a factura o independientes con sellado digital, más registro de contingencia en talonario físico sin consumir correlativos digitales, integrado en Libro de Ventas / Resumen IVA y seguimiento de PDF pendiente.

### `v6.0.12` (2026-12-14) — Etapa 1: Alineación Estructural de Payloads CG v14 y TFHKA v2.2
- **Validación estructural completa (`src/imprenta-cg-payloads.ts`, `src/imprenta-tfhka-payloads.ts`, `tests/v6-0-12-etapa1-imprentas.test.ts`):** Incorpora modo V2 de **CG La Imprenta Digital** (`tipoImpuesto: "N"` para No Sujeto, `"E"` para Exento/Exonerado, `sucursal`, `order_payment_methods` y desambiguación `D2`/`D3`) y corrige payloads de **The Factory HKA v2** para retenciones IVA Tipo `05` multi-banda/NC negativa y retenciones ISLR Tipo `06` con sustraendo a 4 decimales y regla `[0128]`.

### `v6.0.11` (2026-12-13) — Saneamiento del Manual Público, Fuente Única HTML → PDF y Cierres Menores
- **Eliminación de pantallas de Súper Admin en el manual público (`public/manual-img/`, `public/manual.html`):** Se recapturaron las Fig. 1, 17, 19 y 20 iniciando sesión con una cuenta `ADMIN` de empresa cliente (sin barra Súper Admin, sin *«Mis Inquilinos»*, sin *«Panel Global de Correos»* ni *«Reiniciar base de datos de fábrica»*), con prueba automatizada anti-fuga (`tests/v6-0-11-manual-y-cierre.test.ts`).
- **Corrección normativa, citas y notas de edición en el manual (`public/manual.html`):** Sello de edición (`Edición 13-dic-2026 · v6.0.11`) y nota de transición hacia `SNAT/2026/00093` (~`19-abr-2027`) en portada y pie; integración con The Factory HKA y CG La Imprenta Digital aclarada como certificada en ambiente de pruebas del proveedor; anulación ajustada a mes en curso o quincena en curso para Contribuyentes Especiales; redacción de validación previa para TXT IVA / XML ISLR; y marcado explícito *«por confirmar»* (con lista oculta para contador/abogado) en Art. 128 Ley del BCV, Art. 37 SNAT/2011/0071 y SNAT/2022/000013 (Forma 99032).
- **Fuente única HTML → PDF (`scripts/generar-manual-pdf.mjs`, `package.json`, `public/Manual-FacturaYa-VE.pdf`):** Script Node 22 sin nuevas dependencias que renderiza `public/Manual-FacturaYa-VE.pdf` directamente desde `public/manual.html` (`npm run manual:pdf`), con verificación automática del texto generado.
- **Recordatorio de límite de gasto en Workers Paid y cobertura `empresas-afectadas` (`public/inquilinos.js`, `tests/v6-0-11-manual-y-cierre.test.ts`):** El panel de Súper Admin recuerda configurar límite de gasto y alerta de facturación en Cloudflare tras pasar a Paid, y se agrega prueba dedicada verificando `REAL + IMPRENTA_DIGITAL + PRUEBAS` vs. `PRODUCCION` en `GET /api/inquilinos/empresas-afectadas`.

### `v6.0.10` (2026-12-12) — Cierre de Riesgos de Producción, Privacidad Entre Empresas y Consistencia `npm ci`
- **Bloqueo estricto y fallo cerrado en Imprenta sin configurar (`src/rutas/documentos.ts`, `src/index.ts`, `public/app.js`, `public/factura.js`):** Con `modo = REAL` y `medio = IMPRENTA_DIGITAL`, emitir/devolver/nota de débito sin URL, usuario o clave configurada devuelve HTTP **`409 IMPRENTA_NO_CONFIGURADA`** sin consumir correlativos ni inventario; si la lectura/descifrado de configuración falla (p. ej. `MASTER_KEY` inconsistente), responde **`503 IMPRENTA_CONFIG_ILEGIBLE`** (*fail-closed*). El Súper Admin puede forzar explícitamente con `confirmar_imprenta_sin_configurar: true` (auditado `IMPRENTA_SIN_CONFIGURAR_FORZADA`), y `/:id/fiscal` mantiene el reintento de documentos emitidos afectados por red.
- **Privacidad de credenciales de Imprenta Digital (`src/inquilinos.ts`, `src/rutas/sistema.ts`, `src/rutas/inquilinos.ts`):** Ante colisión de clave o cuenta API con otro negocio, los administradores de empresa reciben un mensaje genérico HTTP `409` sin revelar razón social, código interno ni cuenta ajena; el Súper Admin conserva el detalle y cada intento queda auditado (`IMPRENTA_CREDENCIAL_DUPLICADA`).
- **Guardia `FREE_DETECTADO` en el Switch Plan Paid (`src/inquilinos.ts`, `src/rutas/inquilinos.ts`, `public/inquilinos.js`):** `ejecutarSwitchPlanCloudflare(destino: "PAID")` bloquea con HTTP **`409 FREE_DETECTADO`** sin mutar estado si Cloudflare Billing sigue reportando `Workers Free` (salvo `forzar: true` con segunda confirmación escrita `FORZAR-PAID` en UI y auditoría `PLATAFORMA_PLAN_SWITCH_FORZADO`). Cuando el token carece de permiso de Facturación (`SIN_TOKEN_CF` / `NO_DISPONIBLE_TOKEN`), permite activar con advertencia clara y casilla de confirmación.
- **Informe «Empresas afectadas» y transición previa a Producción (`src/inquilinos.ts`, `src/rutas/inquilinos.ts`, `public/inquilinos.js`, `public/app.js`, `public/factura.js`):** Las empresas en `modo = REAL` + `IMPRENTA_DIGITAL` con ambiente `PRUEBAS` (`409 IMPRENTA_EN_PRUEBAS`) o sin credenciales (`409 IMPRENTA_NO_CONFIGURADA`) aparecen en el informe **«Empresas afectadas»** del Súper Admin (empresa, proveedor, ambiente y última factura emitida) y muestran banners de aviso permanente a sus Administradores.
- **Higiene de dependencias para Cloudflare Workers Builds (`package.json`, `package-lock.json`):** Limpieza de dependencias no utilizadas y regeneración de `package-lock.json` compatible con `npm ci` multiplataforma.

### `v6.0.7` (2026-12-09) — Empresas Nuevas en Modo Real + Imprenta Producción por Defecto, Botón de Prueba API Sin Facturas y Guardia Fiscal
- **Inicio directo en Modo Real y Producción por defecto (`src/rutas/inquilinos.ts`, `src/rutas/sistema.ts`, `public/medio.js`, `public/inquilinos.js`):** Toda empresa nueva inicia en `REAL` y la configuración/alta de Imprenta Digital prioriza y selecciona `PRODUCCION` por defecto, validando coherencia estricta entre ambiente y host (`CG La Imprenta Digital` y `The Factory HKA`).
- **Botón «Probar API de Producción (sin crear factura)» de solo lectura (`src/rutas/sistema.ts`, `public/medio.js`, `public/inquilinos.js`):** Disponible tanto en *Ajustes → Modalidad Digital* como en *Inquilinos → Dar de Alta Cliente* para credenciales guardadas o recién escritas en formulario (usando un proxy D1 de solo lectura sin mutaciones reales ni consumo de correlativos: `GET api/Invoice/payments_methods` en CG y `ConsultaNumeraciones` en TFHKA; 0 facturas emitidas).
- **Guardia fiscal `409 IMPRENTA_EN_PRUEBAS` (`src/rutas/documentos.ts`, `src/index.ts`, `public/app.js`, `public/factura.js`, `public/pdf.js`):** Bloquea antes de mutar correlativos o inventarios la emisión/reintento/NC/ND en `REAL` + `IMPRENTA_DIGITAL` cuando el ambiente configurado sigue en `PRUEBAS`, exponiendo avisos permanentes en UI y marca de agua `DOCUMENTO DE PRUEBA SIN VALIDEZ FISCAL` en PDFs forzados por Súper Admin.

### `v6.0.5` (2026-12-08) — Licencia Explícita, Candado Renovable en Paid, Diagnóstico PBKDF2 y Quincenas en Informes
- **Licencia restrictiva (`LICENSE`) y guardia legal `RELEASE_LEGAL=1` (`tests/v6-0-5-ajustes.test.ts`):** Se añade `LICENSE` explícito para el repositorio público (solo visualización/evaluación; prohibida copia, modificación o redistribución sin autorización escrita) y verificación automatizada sobre `[COMPLETAR]` en `public/terminos.html` y `public/privacidad.html` (advertencia en CI normal; fallo estricto con `RELEASE_LEGAL=1`).
- **Candado nocturno renovable y TTL 150 s (`src/mantenimiento.ts`):** Eleva `TTL_CANDADO_NOCTURNO_MS` a `150_000` (150 s) y añade `renovarCandadoNocturno()`, renovando `expira_en` tras cada empresa en lotes multi-empresa de Workers Paid para evitar solapamientos ante latencias reales de D1.
- **Visibilidad de iteraciones PBKDF2 y división por quincena en Informes (`src/inquilinos.ts`, `public/inquilinos.js`, `public/informe-tabla.js`, `public/informes.js`):** El diagnóstico del Súper Admin muestra «Iteraciones PBKDF2 vigentes» (`Plan Free` / `Plan Paid`), y cuando un informe en Plan Free recibe HTTP 400 por rango/límite excedido (>400 docs), ofrece botones **«Primera quincena»** y **«Segunda quincena»** para repetir la consulta sin digitar fechas.

### `v6.0.4` (2026-12-07) — Candado Exclusivo de Cron Nocturno, Escala Cobro SaaS 100+ en Paid e Higiene de Repositorio
- **Eliminación de solapamiento de cron a las 2:00 AM VET + Candado atómico por turno (`wrangler.toml`, `src/mantenimiento.ts`):** Se unifica el disparador nocturno en `*/2 6-7 * * *` (eliminando la colisión con `0 6 * * *` a las 6:00 UTC) y se incorpora un candado exclusivo atómico en SQLite/D1 con TTL de 90 s (`adquirirCandadoNocturno`/`liberarCandadoNocturno`) que evita turnos simultáneos y escrituras R2 duplicadas manteniendo compatibilidad retroactiva con `0 6 * * *`.
- **Cobro SaaS automático escalable a 100+ empresas en Workers Paid (`src/suscripciones.ts`, `src/mantenimiento.ts`):** El tope por turno en Workers Paid sube de 10 a **40 empresas** (`MAX_COBROS_SAAS_POR_TURNO_PAID`) y encadena automáticamente la fase `COBRO_SAAS` si quedan inquilinos pendientes, asegurando facturación completa desde el día 1 (con días 2–3 como red de seguridad y sin suspensión automática).
- **Higiene de configuración y citas normativas (`.env.example`, `.gitignore`, `src/regimen.ts`):** Se restauran las variables oficiales de FacturaYa en `.env.example`, las exclusiones `.wrangler/` y `.dev.vars` en `.gitignore`, y se depura la cita normativa no verificada en `src/regimen.ts`.

### `v6.0.3` (2026-12-05) — Blindaje End-to-End Plan Free Cloudflare, Modo PREFIJO + Migración a D1 Dedicada y Corrección Definitiva Modo REAL
- **Informes y Pagos optimizados para Plan Free (`src/rutas/informes.ts`, `src/rutas/pagos.ts`, `public/informes.js`, `public/informe-tabla.js`, `public/pagos.js`):** Límite de rango a 62 días y tope de 400 filas en informes pesados bajo `MODO_PLAN_FREE=1` (manteniendo `/resumen-iva` anual íntegro), cálculos `usar_tasa_factura` y `tipo_compra` movidos a SQL, paginación y tope de 300 filas en `/por-cobrar` y consolidación en un solo `db.batch()` para `/pagos/resumen`.
- **Mantenimiento nocturno por fases cada 2 minutos (`wrangler.toml`, `src/mantenimiento.ts`, `src/respaldos-r2.ts`, `src/suscripciones.ts`):** Ventana nocturna `*/2 6-7 * * *` (2:00–3:58 AM VET, ~60 turnos/noche) con fases separadas (`EMPRESAS` → `COBRO_SAAS` días 1–3 máx. 2/turno sin suspensión automática → `PROMOCION_MENSUAL` R2 máx. 8/turno con 0 consultas D1 → `CIERRE` dedicado con poda R2), garantizando `< 50` consultas D1 en cada turno incluso en día 1 del mes, y blindaje SQL explícito al depurar borradores huérfanos NC/ND.
- **Modo `PREFIJO` endurecido, Diagnóstico del Plan y Migración 1-clic a D1 Dedicada (`src/inquilinos.ts`, `src/rutas/inquilinos.ts`, `public/inquilinos.js`):** Aislamiento estricto anti-`_mt_*` y preservación de literales `'...'` en `reescribirSqlInquilino`, fallback automático a `PREFIJO` al alcanzar 10 bases D1 en Plan Gratis, panel **«Diagnóstico del Plan Cloudflare»** y migración verificada centavo a centavo (`POST /api/inquilinos/:codigo/migrar-d1`) respetando los 18 *triggers* SENIAT.
- **PBKDF2 auto-rehash solo hacia arriba, legales diarios y corrección definitiva de `MODO PRÁCTICA` (`src/seguridad.ts`, `src/index.ts`, `src/rutas/sistema.ts`, `public/app.js`, `public/terminos.html`, `public/privacidad.html`):** Auto-actualización de hashes `50.000 → 100.000` al pasar a Paid (jamás hacia abajo), horario diario de soporte (8:00 AM–8:00 PM VET) con marcadores revisables `[COMPLETAR]`, instalación y reinicio de fábrica directo en `REAL`, autocuración automática al desplegar `v603` si una BD principal quedó en `PRACTICA` sin documentos de prueba, y botón de recuperación para Súper Admin en Ajustes.

### `v6.0.2` (2026-12-04) — Optimización Cloudflare Plan Free (CPU/D1), Checklist Nocturno 1 a 1, Legales y Etiqueta Normativa Dinámica
- **Arranque en frío ultra-ligero (`src/migraciones.ts`, `src/inquilinos.ts`, `src/index.ts`, `src/seguridad-red.ts`):** Marca de versión `mt_esquema_version = "v602"` y verificación de 1 sola lectura en `migrar()` para evitar ~27 sentencias DDL (`CREATE TABLE` / `ALTER TABLE`) redundantes en cada arranque en frío; `recifrarSecretosHeredados()` sale del tráfico normal y corre solo en rotación de `MASTER_KEY_ANTERIOR` o mantenimiento.
- **Empaquetado `db.batch()` en `GET /api/estado`, BCV acotado y `PBKDF2` configurable (`src/index.ts`, `src/tasa-bcv.ts`, `src/seguridad.ts`):** Reduce drásticamente consultas D1 y latencia al cargar la app, recorta únicamente la ventana de `id="dolar"` / `Fecha Valor` al leer `bcv.org.ve` y habilita `MODO_PLAN_FREE = "1"` / `PBKDF2_ITERACIONES` (50.000 ciclos en nuevos hashes con 100% retrocompatibilidad para hashes de 100.000).
- **Mantenimiento Nocturno 1 empresa por turno cada 5 min + Checklist visual (`src/mantenimiento.ts`, `wrangler.toml`, `src/rutas/inquilinos.ts`, `public/inquilinos.js`):** 12 turnos escalonados de 2:00 a 2:55 AM VET (1 empresa por disparo en Plan Free) con checklist diario por empresa (`✅ Lista`, `⏳ Pendiente`, `⚠️ Alerta`, hora VET y estado de respaldo R2) visible en el panel de Súper Admin.
- **Dirección de clientes opcional, legales y normativa por fecha (`src/rutas/clientes.ts`, `public/clientes.js`, `public/terminos.html`, `public/privacidad.html`, `src/reglas-fiscales.ts`, `public/factura.js`, `public/pdf.js`):** Dirección del cliente ahora opcional (acepta ciudad corta como *«Caracas»* o vacío), Términos y Privacidad ampliados con acceso técnico auditado, alojamiento Cloudflare (`enam`) y horario de soporte (lunes a sábado 8:00 AM–8:00 PM VET), y cita legal dinámica según `providencia_facturacion_vigente` y fecha (`SNAT/2024/000102` en adecuación → `SNAT/2026/00093` desde `2027-04-19`).

### `v6.0.1` (2026-12-03) — Auditoría de Plataforma Aislada, Baja Limpia y ES Modules Unificados
- **Corrección de navegación y botones de Inquilinos (`public/*.js`, `public/comun.js`, `public/index.html`):** Unificación total de la versión `?v=20261203v601` en todos los módulos ES y respaldo de `PERMISOS` en `globalThis.__FACTURAYA_PERMISOS__`. Elimina la doble instancia de `comun.js` que ocultaba los botones de la barra inferior en Inventario/Libros y devolvía al Inicio al pulsar *«Mis Inquilinos»* / *«Inquilinos»*.
- **Baja definitiva sin error 500 al eliminar el inquilino actualmente en vista (`src/comun.ts`, `src/rutas/inquilinos.ts`, `src/rutas/correos.ts`, `src/index.ts`, `public/inquilinos.js`):** Todas las acciones globales del Súper Administrador (`auditarPlataforma()`) se registran siempre en la base de datos principal (`rawDb`) y jamás en la base del cliente que se esté visualizando. Así se evita escribir registros de plataforma en el historial/respaldo del cliente y se elimina el error `500` que aparecía al dar de baja un inquilino cuando la vista seguía posicionada en esa misma empresa, devolviendo automáticamente la sesión a `principal`.

### `v6.0.0` (2026-12-02) — Privacidad Total Súper Admin, Avatar Neutro, Clientes SENIAT, Enfriamiento BCV y UX Clara
- **Aislamiento total de privacidad del Súper Administrador en cuentas de inquilinos (`src/tasa-bcv.ts`, `src/rutas/usuarios.ts`, `src/rutas/sistema.ts`, `src/salud-bd.ts`, `src/rutas/inquilinos.ts`, `src/rutas/informes.ts`, `public/app.js`):**
  - El **Cierre Contable Mensual por Correo** (manual y automático) excluye estrictamente a `SUPER_ADMIN` y al correo del Súper Administrador en cuentas de clientes (`inqCod !== "principal"`), enviándose únicamente al Administrador y Contadores del cliente.
  - La lista de **Usuarios (`/api/usuarios`)** oculta la cuenta de plataforma (`SUPER_ADMIN`) a los administradores y empleados del inquilino (sin consumir cupo y respondiendo `404` ante cualquier intento de acceso).
  - El botón **«Enviar correo de prueba»** en Ajustes de un inquilino envía la prueba automáticamente al **Administrador de ese cliente** (nunca al correo del Súper Administrador).
  - Los **Respaldos JSON de clientes** (`/api/sistema/respaldo` y `/api/inquilinos/:codigo/respaldo`) excluyen al usuario `SUPER_ADMIN`, y el historial de modalidad muestra *«Soporte Plataforma»* para acciones administrativas externas.
- **Avatar neutro cuando la empresa no carga logo (`public/app.js`, `public/estilos.css`):** Si un cliente aún no sube su logotipo, el encabezado muestra un avatar limpio con las iniciales de su negocio (o ícono neutro) en lugar de reutilizar el logotipo oficial de FacturaYa. Los PDFs continúan generándose sin logo hasta que el cliente suba el suyo.
- **Alta legal de clientes SENIAT y avisos claros de contacto (`src/rutas/clientes.ts`, `public/clientes.js`, `public/factura.js`, `public/pagos.js`):** Exige **Cédula/RIF**, **Nombre o Razón Social** y **Dirección fiscal/domicilio** (SNAT/2011/0071 Art. 13), manteniendo **WhatsApp/Teléfono** y **Correo** como campos opcionales visibles con avisos explícitos si el usuario intenta enviar un documento por WhatsApp o correo sin haberlos guardado.
- **Protección global de consultas BCV (`src/tasa-bcv.ts`, `src/index.ts`, `public/app.js`):** Enfriamiento global de **10 minutos** (`COOLDOWN_SYNC_BCV_MS`) en `POST /api/sistema/tasa-bcv/sincronizar` respaldado por `_mt_tasa_bcv_global`: aunque 5 o más usuarios pulsen *«Sincronizar con BCV ahora»* al mismo tiempo, solo se realiza 1 consulta externa y el resto lee instantáneamente desde la base de datos.
- **Mensajes de error comprensibles y mejoras acumuladas (`src/index.ts`, `public/comun.js`, `public/app.js`, `public/inquilinos.js`):** Traducción amigable de errores HTTP/servidor en español claro (con código de referencia para soporte), reseteo automático del bloque 2FA al cambiar de correo en el login (`totp_activo = 0` explícito en altas), fecha de alta en hora `America/Caracas` y conteo dinámico `18/18` candados SENIAT en Salud BD.

### `v5.11.2` (2026-12-02) — Login 2FA Opcional al Cambiar Cuenta, Fecha Alta VE y Salud BD 18/18
- **Login 2FA siempre opcional (`public/app.js`, `src/rutas/inquilinos.ts`, `src/index.ts`):** Al cambiar el correo en la pantalla de acceso (por ejemplo, tras intentar ingresar con una cuenta con 2FA activo y luego escribir el correo de un cliente recién creado), el bloque `#bloque-2fa` se oculta automáticamente, limpia `required` y restaura el botón a *«Ingresar al sistema»*. Además, el alta de inquilino garantiza explícitamente `totp_activo = 0` para el nuevo administrador y el login usa comparación `lower(email)`.
- **Panel Multi-Tenant (`public/inquilinos.js`):** La fecha de alta por defecto usa zona horaria `America/Caracas` (evitando saltar al día siguiente después de las 8:00 PM VE) y el diagnóstico de Salud BD muestra el conteo dinámico de candados SENIAT (`18/18` en lugar de `16/16` fijo).
- **Pruebas (`tests/v5-11-normativa-y-legal.test.ts`):** Nueva prueba end-to-end verificando que un cliente nuevo en `DB_1` ingresa con su clave temporal sin pedir 2FA (aun cuando el Súper Admin tenga 2FA activo) y pasa directo a elegir su contraseña personal.

### `v5.11.1` (2026-12-01) — Endurecimiento PDF, SEO, Consistencia y Portada Imprentas Digitales
- **Seguridad en descarga de PDF oficial (`src/rutas/documentos.ts`):** Se reemplazó `redirect: "follow"` por validación manual salto a salto (`redirect: "manual"`, máx. 3 redirecciones) verificando cada destino con `validarUrlPdfSegura()` antes de emitir la solicitud de red.
- **Portada comercial y SEO (`public/app.js`, `public/index.html`, `public/sitemap.xml`, `public/sw.js`):**
  - Se destacó de forma explícita en portada, tarjetas de soluciones, marco legal y preguntas frecuentes JSON-LD la compatibilidad certificada con **The Factory HKA**, **CG La Imprenta Digital (Corporación Gráfica)** y **Sistema Digital SENIAT**.
  - Se actualizó `public/sitemap.xml` (`2026-12-01`) incorporando `/terminos.html` y `/privacidad.html` (manteniendo `Allow: /api/estado` en `robots.txt` para renderizado SPA de Googlebot con el resto de `/api/` bloqueado).
  - Se sincronizó `package-lock.json` a `5.11.1` y se actualizó el caché del Service Worker a `facturaya-shell-v5111`.
- **Documentación y pruebas (`README.md`, `tests/v5-11-normativa-y-legal.test.ts`):** Actualización completa del README técnico y nuevas aserciones automatizadas sobre redirecciones de PDF, consistencia de `package-lock.json`, `sitemap.xml` y portada.

### `v5.11.0` (2026-12-01) — Adecuación SNAT/2026/00093, Catálogo ISLR 16 Conceptos y Páginas Legales
- **Migración `0029_snat_2026_00093_y_ut_v5_11`:** Registra fecha oficial de Unidad Tributaria (`2025-06-02`, Bs. 43,00 · Gaceta 43.140 / SNAT/2025/000048) y parámetro normativo `providencia_facturacion_vigente = 'SNAT/2026/00093'` (`2026-10-21`, Gaceta 43.484).
- **Preparación SNAT/2026/00093 en UI y PDFs:** Hora exacta de emisión (VET) visible en vista de documento emitido y comprobante PDF (`public/factura.js`, `public/pdf.js`), junto con leyendas legales actualizadas a `SNAT/2026/00093` y `SNAT/2024/000102`.
- **ISLR Decreto 1.808 ampliado (`src/reglas-fiscales.ts`, `src/rutas/compras.ts`):** Catálogo expandido de 8 a **16 conceptos** frecuentes en Venezuela con validación estricta por defecto del porcentaje contra tarifa oficial (y soporte explícito para `porcentaje_manual: true`).
- **Páginas legales y limpieza de repositorio:** Nuevas páginas estáticas `/public/terminos.html` y `/public/privacidad.html` (cero scripts inline, CSP estricta) enlazadas desde la portada, alineación de versión y limpieza total de RIF personal en pruebas.

### `v5.10.2` (2026-12-01) — Optimización Cloudflare Edge, Certificación Imprentas y UT Configurable
- **Certificación de Imprentas Digitales:** Verificación en vivo de **The Factory HKA Demo (21/21 OK)** con saneamiento `limpiarTransaccionIdTfhka()` para regla `[1002]` (solo alfanumérico sin guiones, ñ ni acentos) y **CG La Imprenta Digital Calidad (13/13 OK)**.
- **Optimización Edge Cloudflare:** Activación de `[placement] mode = "smart"` en `wrangler.toml`, `primary_location_hint: "enam"` al crear bases D1 dedicadas (`src/cloudflare-api.ts`), caché de 30 días en `public/_headers` para activos estáticos y paralelización de consultas en `GET /api/estado` (`Promise.all`).
- **Migración `0028_ut_islr_v5_10_2`:** Unidad Tributaria configurable por Administrador (`GET /api/compras/catalogo-islr`, `PUT /api/compras/unidad-tributaria`) con cálculo automático del sustraendo ISLR en `BigInt` (`calcularSustraendoIslrBsCent`) y gestión directa desde la UI de Compras.

### `v5.8.0` – `v5.10.0` — Estabilización Fiscal, Retenciones, Optimización y Protección de Datos
- Paquete fiscal avanzado **v5.8.0** (migración `0026`): Libro de Compras con NC/ND de proveedores, Prorrata Art. 34 LIVA, DUA importaciones y Agente de Retención IVA/ISLR con TXT 16 columnas y XML SENIAT.
- Optimización y modularización **v5.9.0**: compresión de imágenes (-76%), extracción de `public/inquilinos.js` y submódulos `imprenta-*-payloads.ts`, más suite de protección de datos ante migraciones.
- Estabilización integral **v5.10.0** (migración `0027`): alícuota adicional 31% LIVA, índice único de retenciones vigentes, rotación `MASTER_KEY_ANTERIOR`, HTTP 413 uniforme y 23 mejoras de robustez y seguridad.
