# FacturaYa Venezuela — Plataforma de Facturación Digital SENIAT y Libros Contables (`v7.4.3`)

Software web de facturación digital, control administrativo, inventario, retenciones y libros contables diseñado para contribuyentes **Formales**, **Ordinarios** y **Especiales (SPE)** en la República Bolivariana de Venezuela.

Sitio oficial: **[https://facturayave.com](https://facturayave.com)** · [Términos de Uso](https://facturayave.com/terminos) · [Política de Privacidad](https://facturayave.com/privacidad)

---

## 1. Marco Normativo Fiscal Implementado (Venezuela)

El motor fiscal adapta automáticamente formularios, validaciones del servidor, comprobantes PDF y libros contables según la condición tributaria de cada empresa (`FORMAL`, `ORDINARIO` o `ESPECIAL`):

| Norma Tributaria | Alcance técnico y contable implementado |
| :--- | :--- |
| **Providencia SNAT/2026/00093** *(Gaceta 43.484 · 21-oct-2026)* | Régimen general de facturación y medios de emisión (período de adecuación de 180 días continuos hasta **19–20 abr. 2027**). Libre elección entre **Imprenta Digital Autorizada**, **Sistema Digital SENIAT** o Máquina Fiscal, correlativos atómicos inmutables, **hora exacta de emisión (VET)** en vistas y comprobantes PDF, lectura dinámica del parámetro fiscal `providencia_facturacion_vigente`, **Guías de Despacho / Órdenes de Entrega** (`src/rutas/guias.ts`) y módulo de **Contingencia con talonario físico** (`src/rutas/contingencia.ts`). |
| **Providencia SNAT/2024/000102** *(Vigente en transición)* | Conectores API verificados en ambientes de pruebas/certificación con **The Factory HKA** *(21/21 casos en Demo, saneamiento automático de `TransaccionId` según regla `[1002]`)* y **CG La Imprenta Digital / Corporación Gráfica** *(13/13 casos en Calidad)*, listos para credenciales de producción, con idempotencia de emisión, asignación oficial de N.º de Control, códigos QR legales, descarga segura de PDF oficial y distinción `[EXONERADA]` / `[NO SUJETA]` en renglones al 0% (código tributario `E`). |
| **Providencia SNAT/2011/0071** | Estructura legal de Facturas, Notas de Crédito (`NC`), Notas de Débito (`ND`) y Presupuestos con identificación completa de emisor/receptor, RIF, domicilio fiscal y leyenda obligatoria `CONTRIBUYENTES FORMALES DEL IVA · SIN DERECHO A CRÉDITO FISCAL` cuando corresponde (equivalencia Art. 8 Parágrafo Único `SNAT/2026/00093`). |
| **Providencia SNAT/2022/000013 (IGTF 3% total y parcial)** | Exclusivo para **Sujetos Pasivos Especiales (SPE)** (oculto y bloqueado en servidor para Formales y Ordinarios). Soporta **IGTF 3% total o parcial en pagos mixtos** (porción en divisas + remanente en Bolívares) en Facturas, Notas de Débito y Notas de Crédito proporcionales con tope de base disponible, registro congelado (`igtf_base_usd` / `igtf_base_bs`), relación quincenal Forma 99032 y división automática de `FormasPago` (`09` USD + `02` VES) en The Factory HKA. |
| **Arts. 70 y 72 del RLIVA · Art. 34 LIVA** | **Libro de Ventas** (con criterio seleccionable de tasa BCV del día o histórica en Notas de Crédito) y **Libro de Compras** completo con **Notas de Crédito y Notas de Débito de proveedores**, clasificación de crédito fiscal (**100% deducible**, **Prorrata Art. 34 LIVA** automática en enteros exactos o **Sin derecho a crédito**), campos de importación (**Planilla DUA / Expediente**), separación al 0% en Exentas, Exoneradas y No Sujetas, Resumen de IVA, Alcaldía y exportación en PDF y Excel/CSV. |
| **Arts. 128 y 129 de la Ley del BCV** | Doble expresión bimoneda con monto legal obligatorio en Bolívares (`Bs.`) a tasa oficial del Banco Central de Venezuela congelada históricamente en cada documento y pago, referencia diaria **USD y EUR (`AMBOS` por defecto, configurable en Ajustes)** desde el mismo HTML oficial de `bcv.org.ve` (0 peticiones extra), soporte de **cobros en `EUR`** convertidos en `BigInt` (`EUR → Bs → USD` con `tasa_eur_e8` congelada e IGTF 3% SPE), semáforo diario de vigencia y bloqueo fiscal en Modo Real ante tasa vencida (con soporte de feriados bancarios y *override* auditado para Administradores). |
| **Providencia SNAT/2025/000054 (Retención IVA)** | Registro en ventas y módulo completo de **Agente de Retención en Compras (SPE)** al **75% o 100%** con correlativo legal atómico `AAAAMMSSSSSSSS`, comprobante PDF (con recordatorio de entrega en **2 días hábiles** — Art. 16 y referencia de **≤ 20 UT** en caja chica/viáticos), bloqueo de anulación en quincena cerrada y descarga directa del **archivo TXT oficial SENIAT (16 columnas tabuladas, expansión multi-alícuota)** para enteramiento quincenal. |
| **Decreto 1.808 · SNAT/2025/000048 (Retención ISLR y UT)** | Módulo de **Agente de Retención ISLR en Compras** con **catálogo ampliado de 16 conceptos Decreto 1.808** y validación estricta por defecto contra tarifa oficial (permitiendo excepción explícita vía `porcentaje_manual`; confirmar especialmente los códigos **`002S`**, **`051`** regalías, **`073`**, **`078`** primas de seguros y **`radio 3% PJ`** con su contador), **Unidad Tributaria configurable** con fecha `vigente_desde` (sembrada a Bs. 43,00 desde `02/06/2025`, Gaceta 43.140), cálculo automático del sustraendo para Personas Naturales en `BigInt`, comprobante PDF y exportación del **archivo XML oficial SENIAT**. |
| **Reforma del RIF · SNAT/2026/00080** *(G.O. 43.435 · 12-ago-2026)* | Referencia normativa integrada en la aplicación, manuales y términos: elimina el vencimiento trienal del RIF, exige exhibición en publicidad digital (**Art. 10**) y mantiene el comprobante digital permanente mientras no cambien los datos del contribuyente. |
| **Reforma del COT 2026** *(G.O. Ext. 7.120 · 28-dic-2026)* | Implementada (vigente desde el **31-dic-2026**): **Art. 356** UT automática igual a la **moneda de mayor valor publicada por el BCV** (`MAYOR_VALOR_BCV`: `max(USD, EUR)` en `BigInt`, `2026-12-31` → `2028-12-31`; INPC mensual desde ene-2029; respaldo histórico Bs. 43,00 con aviso `sin_tasa_bcv` si falta sincronizar tasa BCV), administrada exclusivamente por Súper Admin y congelada por comprobante (`ut_bs_cent`, `ut_modo`, `ut_moneda` en migración `0036`; confirmar con el contador la regla del 1.er día hábil del mes siguiente del **Art. 3** para retenciones, ya que el cálculo actual usa la tasa BCV diaria); Domicilio Fiscal Electrónico obligatorio (**15 días hábiles**); días inhábiles por fallas del Portal Fiscal ≥ 2 h (**Art. 10**); prescripción confirmada **5 años ordinaria / 10 años extendida y penal (Arts. 65–67)**; intereses 1,1× (**Art. 76**); derogación de 5 parafiscales (**Art. 364**: LOCTI, Deporte, Turismo, Antidrogas/FONA y Resorte); amonestación/reapertura electrónica (**Art. 353** sobre **Art. 111** RIF); y Documentación Electrónica en 6 meses (**Art. 354**). |
| **Ley de Remisión y Amnistía** *(G.O. Ext. 7.121 · 28-dic-2026)* | Referencia informativa integrada (vigente desde el **11-feb-2027** por 180 días continuos): regularización temporal de deudas tributarias hasta dic-2025 (o jul-2026 en Pensiones) con remisión parcial del 40% al 60%. |
| **Reforma de la Ley del ISLR** *(G.O. Ext. 7.122 · 28-dic-2026)* | Referencia informativa integrada (vigente desde el **29-dic-2026**): elimina el Impuesto a los Grandes Patrimonios (IGP), incorpora declaración informativa anual para patrimonios netos **> 50M UT** y reforma tramos/desgravámenes anuales sin alterar la facturación digital diaria ni las retenciones vigentes en `Decreto 1.808`. |
| **Calendarios SENIAT multi-año (2027+)** *(G.O. N.° 43.530 · 28-dic-2026)* | **Providencia SNAT/2026/000102** (22-dic-2026) y calendario de la **Contribución Especial de Pensiones (DPP)** integrados como consulta de solo lectura por año y terminal del RIF en **Libros e Informes** (con aviso móvil `Desliza →` y carga validada de años `2028+` por Súper Admin en `_mt_parametros_plataforma`). |

---

## 2. Reglas Contables e Invariantes de Integridad

1. **Aritmética monetaria en centavos enteros (`BigInt`):** Todos los montos en Bolívares y Dólares, el sustraendo ISLR y las tasas BCV (`tasa_e8`, escala $10^8$) se procesan y almacenan exclusivamente como enteros exactos. Jamás se usa aritmética de punto flotante en cálculos monetarios ni en impuestos.
2. **Inmutabilidad fiscal a nivel de base de datos (Modo Real):** **26 *triggers* nativos de SQLite** bloquean cualquier `UPDATE` o `DELETE` sobre documentos, renglones, impuestos, pagos (incluyendo `tasa_eur_e8`), compras, impuestos de compra, comprobantes de retención practicados (`retenciones_compras`), guías de despacho (`guias_despacho`), contingencias (`contingencia_documentos`), historial de control fiscal (`control_fiscal_historial`), movimientos de stock y registros de `auditoria` (`auditoria_no_editar` incondicional y `auditoria_no_borrar_reciente` protegiendo los últimos 12 meses). Las correcciones fiscales solo proceden vía anulación justificada, Nota de Crédito o Nota de Débito.
3. **Correlativos atómicos y guardas anti-concurrencia:** Los contadores de Facturas, NC, ND, Presupuestos, Control Interno, Recibos y Comprobantes de Retención (`AAAAMMSSSSSSSS`) se incrementan dentro del mismo `db.batch()` atómico de emisión, junto con verificaciones SQL que impiden devoluciones o reversiones de IGTF superiores al disponible original.
4. **Migraciones estrictamente acumulativas:** El esquema evoluciona mediante **37 migraciones numeradas (`0001` a `0037_indices_prefijo_y_auditoria`)** aplicadas de forma idempotente sin alterar migraciones desplegadas previamente; soporta alícuotas de IVA `0%`, `8%`, `16%` y `31%` (adicional/suntuario), clasifica históricos al 0% como `EXENTA`, compras previas como `FACTURA` con crédito fiscal `TOTAL`, evita duplicados de retenciones vigentes mediante índice único parcial, almacena datos bancarios de conciliación, desglose de efectivo/vuelto y `tasa_eur_e8` (`pagos`), columnas EUR y `monedas_referencia` (`perfil_emisor`), UT congelada (`ut_bs_cent`, `ut_modo`, `ut_moneda`) en `retenciones_compras`, parámetro global `_mt_parametros_plataforma` para herencia de UT y calendarios multi-año, mantiene paridad completa de índices/triggers entre `principal` y empresas en modo `PREFIJO` (`0037` con `antes(db)` no destructivo) y garantiza unicidad de `(modo, proveedor_id, tipo_documento, factura_numero)` y `(documento_id, orden)`.
5. **Separación de inventario y gastos operativos:** Las facturas de proveedores combinan productos de Kardex (con costo promedio ponderado) y gastos operativos o servicios que alimentan el Libro de Compras sin distorsionar existencias.
6. **Aislamiento de costos y RBAC en servidor:** Roles **Súper Admin**, **Administrador** (sin censura dentro de su negocio), **Supervisor** (operación diaria sin modificar ajustes fiscales, APIs ni ver costos/ganancias), **Cajero** (facturación y cobros), **Bodega** (productos, compras e inventario) y **Contador** (solo lectura con acceso al costo contable en Inventario Valorizado y Compras, sin acceso a Ganancias ni edición) validados en cada petición. `CAJERO` y `SUPERVISOR` jamás reciben costos ni ganancias desde SQL ni a través del filtro central `sinCostos()`.
7. **Guardia unificada de tasa manual en pagos, compras, contingencia y Ajustes (`BigInt` exacto):** Si una tasa tecleada manualmente en **pagos** (`BS`, `EUR` incluyendo `tasa_eur` y `tasa`, `RETENCION_*`, vuelto cruzado `USD ↔ EUR ↔ BS` o ausencia de tasa de referencia) difiere más del margen configurable (`MAX_DESVIACION_TASA_PAGO_PCT`, 5% por defecto) respecto a la tasa vigente, el servidor responde `409 TASA_DISTINTA` y exige confirmación booleana estricta (`esFlagVerdadero()`; cadenas como `"false"` o `"0"` no autorizan) auditada por un Administrador (`TASA_PAGO_DISTINTA_OVERRIDE`). Los cobros en `EUR` en Modo Real validan también la vigencia de `tasa_eur_fecha` (y `tasa_bcv_fecha`). La misma guardia ±5% protege registros `REAL` **del mismo día** en **Compras** (`TASA_COMPRA_DISTINTA_OVERRIDE`) y **Contingencia** (`TASA_CONTINGENCIA_DISTINTA_OVERRIDE`), manteniendo flexibles las fechas históricas. En `PUT /api/config`, desviaciones mayores a `MAX_DESVIACION_TASA_MANUAL_PCT` (15%) devuelven `409 TASA_FUERA_DE_RANGO` (solo Administrador confirma variaciones moderadas; valores extremos `< 1/10×` o `> 10×` requieren Súper Admin).
8. **Ejemplar ejecutivo de control interno y confirmación IGTF solo para Administrador (`rev. 2026-12-29b`):** En modalidad `APP_SENIAT` (y guías sin sello o en modo Demo para los tres regímenes `FORMAL`, `ORDINARIO` y `ESPECIAL`), los PDFs de Factura, NC, ND y Guías muestran el subtítulo `CONTROL INTERNO` y pie alineado a la izquierda en 2 líneas (*«Ejemplar de control interno · Sin validez fiscal ni derecho a crédito fiscal»*, `SNAT/2026/00093`); los informes exportados llevan su propio pie administrativo de consulta. Además, si un Sujeto Pasivo Especial registra un cobro en divisas (`USD` o `EUR`) sobre un documento sin IGTF (3%), el servidor exige confirmación explícita **exclusivamente de un Administrador** (`409 SIN_IGTF_DIVISAS` → `puede_confirmar: false` para Cajeros, `confirmar_sin_igtf: true` auditado como `PAGO_DIVISAS_SIN_IGTF_CONFIRMADO`), recomendando consultar con el contador cómo regularizar el IGTF. `wrangler` queda fijado en versión exacta (`4.177.0`) en `package.json`.

---

## 3. Arquitectura Técnica (Edge Serverless Multi-Inquilino)

- **Runtime y Edge Placement:** Cloudflare Workers con Hono v4 y TypeScript estricto (`src/index.ts`), **`[placement] mode = "smart"`** en `wrangler.toml` para ejecutar el Worker junto a D1, paralelización de `GET /api/estado` (`Promise.all`) y servicio de activos estáticos (`public/`) desde Cloudflare Assets con **caché Edge de 30 días** en `/vendor/*`, `/img/*`, `*.png`, `*.ico` y `*.svg`.
- **Base de datos y aislamiento D1:** Cloudflare D1 (SQLite distribuido) con aislamiento por empresa (*database-per-tenant*, enrutador modular `src/inquilinos-db.ts`) y **`primary_location_hint: "enam"`** (Este de Norteamérica, la región D1 de menor latencia hacia Venezuela) al aprovisionar nuevas bases. Si una base dedicada pierde su enlace en `env`, el servidor responde **HTTP `503` (`DB_DEDICADA_NO_DISPONIBLE`)** sin caer jamás en tablas prefijadas fantasma. Incluye diagnóstico automático de salud (`src/salud-bd.ts`), snapshots previos al `PATCH` de bindings Cloudflare con reversión segura desde Súper Admin, **`limite_usuarios` configurable por empresa** (`1–30`, defecto `5`), **cobro SaaS con IVA incluido** (`$5 = $4,31 + $0,69`, `$10 = $8,62 + $1,38`), mes parcial de alta que no consume mes promocional, **tarifa cortesía `$0,00`**, historial de cobros SaaS paginado/filtrado sin tope global (índice compuesto `0025`) y verificación de integridad centavo a centavo.
- **Respaldos, exportación portable y Cloudflare R2:**
  - Exportación en *streaming* comprimido (`.json.gz` vía `CompressionStream("gzip")`), paginación *keyset*, subida multipart y firma criptográfica **`hmac:v2`** (SHA-256 *streaming*) sin cargar bases completas en memoria.
  - Exportación portable por cliente en **`.zip`** (`GET /api/sistema/respaldo-portable` y `/api/inquilinos/:codigo/respaldo-portable`) con **`respaldo-completo.json`** restaurable + hojas **`.csv`** compatibles con Excel/LibreOffice/otros sistemas + `LEEME.txt`.
  - **Punto de Restauración Maestro** (`POST /api/inquilinos/restaurar-maestro`) y **restauración por empresa** (`POST /api/inquilinos/:codigo/restaurar`) tipo Windows con validación HMAC/SHA-256 y preservación garantizada de triggers.
  - Copias diarias operativas retenidas 30 días y respaldos mensuales operativos sin poda automática (**la custodia fiscal legal de 10 años corresponde al contribuyente y a su Imprenta Digital autorizada**, no a FacturaYa).
- **Correo transaccional multi-proveedor e identidad por empresa:** Failover automático `Brevo → Resend → Zoho ZeptoMail` con cuotas diarias UTC, `Message-ID` RFC 5322, `Idempotency-Key`, estado previo `INTENTANDO`/`INDETERMINADO`, webhooks autenticados (fail-closed) y bloqueos almacenados solo como HMAC-SHA256. Todos los correos salen desde el dominio autenticado (`facturas@mail.facturayave.com` para SPF/DKIM/DMARC), pero en facturas/recibos de clientes (`alcance: "INQUILINO"`) el nombre visible es **`"<Nombre del negocio> (vía FacturaYa Venezuela)"`** y la cabecera **`Reply-To`** apunta automáticamente al correo fiscal de ese negocio (`perfil_emisor.email`), por lo que las respuestas llegan directamente al emisor y no a soporte.
- **Tasa BCV oficial primero:** Prioriza `bcv.org.ve` con extracción de `fecha_valor` real, validación cruzada con respaldo secundario (>0.5% prioriza BCV oficial) y guardia anti-anomalías (>15% retenido para aprobación explícita). En contingencia manual, la responsabilidad de usar la tasa oficial recae en el usuario.
- **Seguridad y cumplimiento:**
  - Contraseñas con PBKDF2-SHA256 + *pepper* HMAC (`pbkdf2p$`), sesiones `HttpOnly` / `Secure` / `SameSite=Lax`, y **2FA TOTP (RFC 6238)** con QR SVG local y códigos de respaldo de un solo uso.
  - Cifrado en reposo **AES-256-GCM** para credenciales de integraciones externas con rotación sin cortes (`MASTER_KEY_ANTERIOR`).
  - Protección CSRF estricta (`Origin`/`Referer` validado contra `c.req.url` + `Sec-Fetch-Site`), Cloudflare Turnstile, cabeceras de seguridad (`HSTS`, `CSP` con `script-src` sin `'unsafe-inline'` y `style-src 'self' 'unsafe-inline'`, `Permissions-Policy` con `payment=()`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`) y descarga de PDF remoto de Imprenta Digital con validación manual de cada redirección (`redirect: "manual"`, máx. 3 saltos HTTPS verificados). En Cloudflare Free Plan se mantiene activo **Bot Fight Mode / JS Detections** como decisión operativa aceptada.
  - Páginas legales y de ayuda estáticas en **URLs limpias** (`/terminos`, `/privacidad`, `/manual`, `/guia-formalizacion` con `Cache-Control: no-cache` y `rel="canonical"` exacto), libres de scripts inline (100% conformes con CSP) e indexadas en `public/sitemap.xml` (`lastmod 2026-12-30`), además de `/.well-known/security.txt` (RFC 9116), WhatsApp protegido vía secreto `WHATSAPP_CONTACTO` (`/api/contacto/whatsapp`, incluyendo `?modo=exenet&tema=...` para la web de EXENET) y actualización legal de los 5 criterios (custodia legal de 10 años exclusiva de la Imprenta Digital autorizada, tasa BCV automática y contingencia manual, política de mora >1 mes + 1 mes de gracia + envío de datos y eliminación del perfil, nube privada Cloudflare `enam`/EE.UU. bajo leyes de Venezuela, y aceptación obligatoria con descarga/envío de legales y manuales al crear perfil).
- **Frontend SPA + PWA:** JavaScript modular estándar (24 módulos ES nativos en `public/`, incluidos `calendario-2027.js`, `guias.js`, `contingencia.js` e `inquilinos-suscripcion.js`, cero rastreadores publicitarios), **fuentes tipográficas autoalojadas** (`public/fonts.css` + `public/fonts/*.woff2`, cero peticiones a Google Fonts), chequeo gradual de tipos frontend (`tsconfig.frontend.json` sobre `public/dinero.js` en CI), generación local de documentos PDF (`pdf-lib`), exportación CSV/Excel, Manual Ilustrado de Usuario (`public/manual.html` + `public/Manual-FacturaYa-VE.pdf` vía `npm run manual:pdf`), **Guía de Formalización para Emprendedores** atemporal sin versión de programa (`public/guia-formalizacion.html`, `public/guia-formalizacion.js`, `public/guia-img/*` y `public/Guia-Formalizacion-FacturaYa-VE.pdf` vía `npm run guia:pdf`) y Service Worker *Network-First* (`facturaya-shell-v743`) que jamás cachea rutas `/api/*`.

---

## 4. Automatización Nocturna, Modo Plan Free y Silencio Diurno

`wrangler.toml` separa la operación comercial diurna del mantenimiento nocturno y soporta **`MODO_PLAN_FREE = "1"`** (1 empresa por turno cada 2 minutos por fases con candado exclusivo y checklist visible en panel) para operar holgadamente dentro de los límites de Cloudflare Workers Free (10 ms CPU / 50 consultas D1 por invocación) antes de migrar a Workers Paid (`MODO_PLAN_FREE = "0"`, lotes de 25 empresas y cobros SaaS de hasta 40/turno encadenados):

| Cron (UTC) | Hora Venezuela (VET) | Proceso ejecutado |
| :--- | :--- | :--- |
| `*/2 6-7 * * *` | **2:00 – 3:58 AM (cada 2 min)** | Ventana nocturna única sin solapamiento (**60 turnos/noche**, protegida por candado exclusivo atómico con **TTL de 150 s y renovación automática por empresa en lotes Workers Paid**): tasa BCV global, bindings D1 y ejecución escalonada por fases (`EMPRESAS` → `COBRO_SAAS` días 1–3 hasta 2/turno en Free o 40/turno encadenados en Paid → `PROMOCION_MENSUAL` R2 hasta 8/turno con 0 lecturas D1 → `CIERRE` dedicado con poda R2 y resumen). *(Nota: el flujo automático de bloqueo/borrado por mora descrito en Términos §4 está pendiente de diseño dedicado; actualmente la suspensión/reactivación es manual).* Al completar el día, los turnos restantes salen en <5 ms. |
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
1. Los textos legales `public/terminos.html` y `public/privacidad.html` ya están completos (0 `[COMPLETAR]`, con los 5 criterios legales del abogado aplicados el `20-dic-2026`, `Cache-Control: no-cache` y casillas obligatorias/descargas en los flujos de alta). Pendiente diseñar aparte el flujo automático de cobro/bloqueo/baja por mora.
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
2. **Migraciones acumulativas y atómicas:** Cada migración (`0001`..`0037`, incluyendo `0035_h_auditoria_eur_ut_v7_4_2`, `0036_cot_2026_ut_congelada` y `0037_indices_prefijo_y_auditoria` con pre-chequeo no destructivo `antes(db)`) solo agrega estructuras nuevas con valores por defecto retrocompatibles y se ejecuta en bloque todo-o-nada (`db.batch`). Si ocurre un error, SQLite revierte el cambio automáticamente sin tocar datos previos.
3. **Inmutabilidad a nivel de base de datos:** **26 *triggers* nativos en SQLite** impiden cualquier borrado o modificación destructiva sobre registros emitidos en Modo Real y sobre registros recientes de auditoría (12 meses).
4. **Respaldo, portabilidad y recuperación multicapa:** Exportación portable `.zip` (`JSON` + `CSV` Excel) por empresa, respaldo automático diario `.json.gz` firmado en R2 (30 días), respaldo mensual operativo sin poda, **Punto de Restauración Maestro** y por cliente desde Súper Admin, *snapshots* con reversión para bindings de Cloudflare y *Time Travel* de Cloudflare D1. *(La custodia fiscal legal de 10 años corresponde al contribuyente y a su Imprenta Digital autorizada).*

---

## 7. Pruebas Automatizadas e Integración Continua (CI)

El repositorio cuenta con **263 pruebas unitarias y de integración en verde** (más **3 benchmarks *opt-in* de presupuesto Plan Free** activables con `RUN_PRESUPUESTO_GRATIS=1`; **266 subtests en total** en **61 suites**) en `tests/` ejecutadas automáticamente en cada `push`/`PR` mediante `.github/workflows/ci.yml` (Node.js 22):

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
- **Manual Ilustrado paso a paso (`public/manual.html` + `public/Manual-FacturaYa-VE.pdf`):** Recorrido visual (`Edición 31-dic-2026 · v7.4.2`, con **Actualización normativa `30-dic-2026`** ampliada a **5 normas**, **Novedades operativas `v7.4.2`** y PDF regenerado) con 20 capturas reales de interfaz de usuario (`ADMIN`, sin pantallas de Súper Admin): acceso/2FA/PWA, guía de inicio rápido (5 pasos), clientes con filtro *Con deuda*, catálogo, facturas con búsqueda por N.º de control fiscal, cobros con filtros por método/banco, compras/retenciones IVA e ISLR (incl. `vigente_desde` de UT, `2 días hábiles` Art. 16 y ref. `≤ 20 UT`), libros SENIAT por quincena + tarjeta **Calendario Fiscal SENIAT 2027**, **7 reportes comerciales**, ajustes de tasa BCV/modalidad digital y **Cap. 10 (Guías y Contingencia)**. Citas legales actualizadas (`Art. 36 SNAT/2011/0071`, `Art. 7` «día siguiente», Gacetas `43.484`, `43.485`, `43.435`, `42.339`, `Ext. 7.120`, `Ext. 7.121`, `Ext. 7.122`, `N.° 43.530`, `Arts. 128 y 129 Ley del BCV` y nota `002S`/`051`/`073`/`078`/radio `3%`).
- **Guía de Formalización para Emprendedores (`public/guia-formalizacion.html` + `public/Guia-Formalizacion-FacturaYa-VE.pdf`):** Guía financiera y legal interactiva (edición atemporal `2026`, sin número de versión del sistema, PDF regenerado) con lista de arranque, selector de contribuyente (`Formal` / `Ordinario` / `Especial`), simulador de pago mixto con IGTF 3%, asistente *¿Anular o Nota de Crédito?*, **Calendario Fiscal Oficial SENIAT 2027 (G.O. N.° 43.530: Literal f ISLR 2026, Matriz A y Matriz B)** y filas actualizadas para **`SNAT/2026/00080`** (`Art. 10`), **`SNAT/2026/00099`** (umbrales `600k/50k` interior y `3M/250k` Región Capital), **`Reforma del COT 2026`** (`15 días hábiles` DFE, `Art. 356` UT), **`Ley de Remisión y Amnistía`** y **`Reforma de la Ley del ISLR` (`G.O. Ext. 7.122`)** — con marcas honestas *«por confirmar»* en los puntos pendientes de contador/texto oficial (`Arts. 65–67` COT, `Art. 34 LIVA`, 16 códigos `Decreto 1.808` esp. `002S`/`051`/`073`/`078`/radio `3%`, impacto `Art. 356` UT y campos `Forma 99032`).
- **Entorno Demo aislado (`DB_DEMO`):** Crea empresas ficticias con **6 meses completos de historial realista** (48 facturas, 18 compras/gastos, NC/ND, presupuestos, pagos Fase 1 con referencias únicas y efectivo/vuelto, guías de despacho, contingencia y retenciones IVA/ISLR en `ESPECIAL`). Al vencer el contador o cerrarse manualmente desde Súper Admin, **cierra sesión en todos los dispositivos** (revocando `sesiones` y borrando cookies `sid`/`inq`) y vacía `DB_DEMO` por completo.

### Batería E2E local contra Worker real (`workerd` + D1/R2 locales)
> **⚠️ IMPORTANTE — NO ejecutar contra producción:** `scripts/prueba_e2e_workerd_facturaya.py` crea datos sintéticos de prueba (usuarios, clientes, facturas, pagos, contingencias y guías) y bloquea automáticamente cualquier `--base-url` distinto de `127.0.0.1` o `localhost`. Su sintaxis Python se valida en CI (`python3 -m py_compile`) y en `v7.0.0` incluye `acepto_terminos`, flujo completo de clave temporal por rol y payloads actualizados de contingencia y guías. Ejecútalo exclusivamente contra `wrangler dev --local` con `.dev.vars` local sin Turnstile:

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

## 8. Historial de Versiones

El historial completo de lanzamientos (desde `v5.8.0` hasta la versión actual **`v7.4.2`**) se mantiene en [`CHANGELOG.md`](CHANGELOG.md).

### Resumen de `v7.4.2` · rev. `2027-01-01` (reauditoría N-01..N-04 + COT 2026 + BCV Euro + H-01..H-08)

- **Cierre de reauditoría (`rev. 2027-01-01`):** validación unificada `BigInt` de tasa manual en pagos (`BS`, `EUR` incluyendo `tasa_eur` y `tasa`, vuelto cruzado, retenciones y falta de tasa de referencia), guardia ±5% en `REAL` mismo día para `compras` y `contingencia`, migración **`0037_indices_prefijo_y_auditoria`** asegurando paridad total de índices y triggers (26/26) en modo `PREFIJO`, prueba `v7-0-mejoras` independiente de fecha, aviso visual `sin_tasa_bcv` en **Compras**, portadas actualizadas a `UT dinámica Art. 356 COT 2026` y revisión de `wrangler.toml` (al día para Plan Free; pasar `MODO_PLAN_FREE = "0"` al activar Workers Paid).
- **Euro oficial BCV diario y Opción B (`H-03`):** extracción simultánea de USD y EUR desde el mismo portal `bcv.org.ve` (`id="euro"`), respaldo `dolarapi.com/v1/euros/oficial`, selector `Moneda de referencia` (`AMBOS` por defecto, `USD` o `EUR`), UT de plataforma heredable (`MAYOR_VALOR_BCV` desde `2026-12-31`, `VALOR_UT_DEFECTO_BS_CENT = 4300` intacto como respaldo histórico) y cobros en `EUR` (`TRANSFERENCIA`, `EFECTIVO`, `OTRO`) con rebuild atómico de `pagos` (`CHECK moneda IN ('USD','BS','EUR')` + `tasa_eur_e8`), conversión exacta `BigInt` (`EUR → Bs → USD`) y guardia IGTF 3% para SPE.
- **Seguridad y estabilidad (`H-01`, `H-02`, `H-04`..`H-08`):** bloqueo de correos duplicados entre empresas en restauración, restauración `REAL` exclusiva para Súper Admin con firma HMAC previa y verificación por lote (`hmac-lotes:v1`), paginación cliente segura de Libros de Ventas/Compras en Plan Free (sin totales parciales ante fallo), 26 triggers de inmutabilidad incluyendo `auditoria_no_editar` y `auditoria_no_borrar_reciente` (12 meses), saneamiento CSV contra fórmulas (`-2+3`), `stock_minimo: "0"` permitido y nueva foto de portada `public/img/home-hero.jpg` con textos actualizados.

### Resumen de `v7.4.1` · rev. `2026-12-30b` (actualización integral + Calendario 2027)

- **Actualización integral (`rev. 2026-12-30b`):**
  - *Prioridad Alta:* nuevo módulo puro `public/calendario-2027.js` y tarjeta interactiva de solo lectura **Calendario Fiscal SENIAT 2027 (G.O. N.° 43.530)** en **Libros e Informes** (`public/informes.js`); selector de fecha **`vigente_desde`** en **Ajustar UT** (`public/compras.js`, `COT 2026 Art. 356`) sin alterar retenciones de hoy cuando se programa una fecha futura; recordatorios operativos en Compras (`2 días hábiles` Art. 16 `SNAT/2025/000054` y ref. `≤ 20 UT`); y montos exactos en **Bolívares (`Bs.`)** dentro del error `HTTP 400` cuando el sustraendo ISLR iguala o supera el impuesto retenido bruto (`src/rutas/compras.ts`).
  - *Prioridad Media:* sincronización de **`Reforma de la Ley del ISLR (G.O. Ext. 7.122)`**, **`Calendarios SENIAT 2027 (G.O. N.° 43.530 · SNAT/2026/000102)`**, **`Arts. 128 y 129 Ley BCV`**, **`SNAT/2026/00080 Art. 10`**, **`SNAT/2026/00099`** (umbrales), **`COT 2026`** (`15 días hábiles` DFE y `Art. 356`) y códigos ISLR **`002S`/`051`/`073`/`078`** en `public/guia-formalizacion.html`, `public/manual.html`, `public/terminos.html`, `public/index.html`, `public/app.js`, `README.md` y `CONTEXTO_MAESTRO_EXENET_FACTURAYA.md`, con regeneración de ambos PDFs.
  - *Prioridad Baja (sin cambios de código por falta de confirmación oficial/contador):* se mantienen intactos **`VALOR_UT_DEFECTO_BS_CENT = 4300` (Bs. 43,00)**, tarifas y banderas de **`CATALOGO_ISLR_1808`** (`002S`, `051`, `073`, `078`, `radio 3% PJ`, `seguros ND 10%/30%`), texto definitivo de **`Arts. 65–67` COT 2026**, criterio operativo de **`Art. 34 LIVA`**, campos operativos de **`Forma 99032`** y la **reforma del IVA** (sin Gaceta Oficial verificada).

- **Sincronización normativa, PDFs y SEO (`rev. 2026-12-30`):** Commit `5e06dbe` unificó la leyenda plural **`CONTRIBUYENTES FORMALES DEL IVA`** (`SNAT/2026/00093` Art. 8), incorporó referencias a **`SNAT/2026/00080`** (RIF), **`Reforma del COT 2026` (`G.O. Ext. 7.120`)**, **`Ley de Remisión y Amnistía` (`G.O. Ext. 7.121`)** y nota sobre códigos ISLR **`051`/`078`**, agregó pie de control de imprenta en comprobantes de retención y marca `(E)` en Guías de Despacho; además se regeneraron ambos PDFs (`Manual-FacturaYa-VE.pdf` y `Guia-Formalizacion-FacturaYa-VE.pdf`) y se alinearon `README.md`, `CONTEXTO_MAESTRO_EXENET_FACTURAYA.md`, `public/index.html` y `public/sitemap.xml` (`lastmod 2026-12-30`).

- **Cierre de auditoría (`v7.4.1`):** `compra_ref` con `modo` + `tipo_documento` en `src/stock.ts`, verificación previa no destructiva en migración `0034`, guarda atómica `verificaciones` al anular Notas de Crédito, y rol **`CONTADOR` 100% solo lectura** en servidor y UI (sin emisión/reintento de retenciones ni envío de cierre por correo). Connectors de imprentas digitales intactos.

- **Auditoría total del código (`v7.4.0`):** 13 correcciones en prioridades **Alta** (rechazo de `orden` duplicado y acumulado en NC, eliminación de *fallback* ISLR `"001"`), **Media** (IVA validado en Contingencia, migración `0034` con índices `idx_compra_factura_modo_tipo` y `idx_doc_renglon_orden`, reversión de stock con `co.modo`, `RETURNING *` y validaciones estrictas en Guías de Despacho, modal accesible `confirmar()` en lugar de `confirm()`, PDF multipágina y peso/volumen obligatorio en Guías) y **Baja** (validación estricta de cabecera PDF, manejo `409` en anulación concurrente de NC, búsqueda exacta `DOC_CORREO`, aclaración legal de custodia en R2 y ajuste automático del pie de imprenta en PDF).
- **Validación fiscal y legal — Bloques 1 y 2 (`v7.3.4`):** códigos oficiales **ISLR PNR/PJD** (Decreto 1.808, honorarios `002`/`004`, obras/servicios `053`/`055` y 4 marcados *confirmar contador*), NC con tasa histórica por defecto, PDF **`APP_SENIAT`** siempre como copia de control interno, ajustes **`SNAT/2026/00093`** (`HH.MM.SS a.m./p.m.`, `CONTRIBUYENTES FORMALES DEL IVA`, `(E)`, monto original en NC/ND, `Fecha de entrega`/`Domicilio`/`Correo` en retenciones, peso/volumen en guía) y **Términos/Privacidad** actualizados (`USD 5 → USD 10`, Art. 44 Código de Comercio, aislamiento `D1 dedicada` o `prefijo lógico`, entrega oficial de respaldo en mora sin condicionar al pago, `enam`, rol `encargado`, 72 h, `dolo o culpa grave`).
- **Respaldo `wrangler.toml` y limpieza de selector duplicado (`v7.3.3`):** el botón de respaldo en *Control Cloudflare D1* ahora genera también `[observability.traces] enabled = false` y `PRINCIPAL_D1_UUID`, y se retiró el desplegable duplicado de plan (`plan_d1`) dentro de *Configurar API Token de Cloudflare* para dejar únicamente el **Switch Visual** de `#/inquilinos` (con verificación en vivo, contraseña y reversión automática).
- **Blindaje de concurrencia (`v7.3.2`):** reserva atómica de ranura y correo en alta de empresas (`H-01`), tope atómico de `limite_usuarios` (`H-05`), enrutamiento seguro HTTP `503` en rutas internas de `/api/inquilinos` (`H-03`), verificación de stock concurrente (`H-06`: 4/12 emitidas, saldo `0`) y `PRINCIPAL_D1_UUID` en `wrangler.toml`.
- **Copy corporativo en «usted» y SEO reforzado (`v7.3.1` / EXENET `v1.3`):** textos unificados en trato formal de **usted** y lenguaje sencillo en ambas webs, Schema.org completo en EXENET (`Organization`/`ProfessionalService`, `WebSite`, `FAQPage`), enlace `parentOrganization`/`sameAs` entre dominios, correo oficial **`contacto@facturayave.com`**, eliminación de `<meta name="keywords">` y saneamiento automático de `package.json`/`tsconfig.json` en `facturaya-ve-github.zip`.
- **Etiqueta de plan compacta (`v7.2.2`):** la tarjeta de precios ahora usa la etiqueta **`Promoción inicial`** en una sola línea en móvil y encabezados limpios **`Meses 1 al 3`** → **`Desde el mes 4`**.
- **Plan Único, FAQ limpia y actualización PWA corporativa obligatoria (`v7.2.1`):** portada unificada en una sola tarjeta (**Plan Único FacturaYa**: `USD 5/mes` meses 1–3 → `USD 10/mes` desde el mes 4, IVA incluido), FAQ #5 sin paréntesis innecesario y modal corporativo obligatorio de actualización (sin botón `×`) con comparación exacta `meta[name="app-version"]` vs `SW_UPDATED`/`GET_VERSION` para eliminar falsos avisos al abrir fresco.
- **SEO, velocidad y control de gastos (`v7.2.0`):** secciones visibles de **Planes (`USD 5` / `USD 10`, IVA incluido)** y **5 FAQ** idénticas al JSON-LD de `public/index.html`, carga bajo demanda (`import()` dinámico) de los 13 módulos internos en `public/app.js`, y `[observability.traces]` con `enabled = false` en `wrangler.toml`.
- **RBAC y pruebas (`v7.1.4`):** cierre de fuga de costos de compra al `SUPERVISOR` en `/api/informes/comercial/precios` (`veCostos()`), `CAMPO_PRIVADO` ampliado (`total_costo`/`total_ganancia`), script E2E real reparado (`/api/informes/ventas`, `/marcar-pdf-enviado`, `409`, `GET /api/documentos/{id}`, activación de clave temporal por `/api/estado`) y portabilidad Windows en los 3 tests de CI.
- **PWA, BCV y feriados (`v7.1.1`–`v7.1.3`):** actualización rápida de PWA (`cache: "no-cache"`, `updateViaCache: "none"`, aviso no intrusivo y refresco silencioso en Inicio), calendario bancario perpetuo SUDEBAN (2026–2027 oficiales + cálculo perpetuo 2028+) y respaldo Cotizave API v2 (`COTIZAVE_API_KEY` solo en Secrets).
1. **IVA incluido en cobro automático SaaS** (`$5 = $4,31 + $0,69`, `$10 = $8,62 + $1,38`).
2. **HTTP `503` seguro** si una base D1 dedicada pierde su binding (`DB_DEDICADA_NO_DISPONIBLE`).
3. **Script E2E local reparado** (`scripts/prueba_e2e_workerd_facturaya.py`) y chequeo `py_compile` en CI.
4. **Cita legal corregida:** `Art. 37` → **`Art. 36 SNAT/2011/0071`**.
5. **Limpieza de «por confirmar» verificados** (Gacetas `43.485`, `43.435`, `42.339`, `43.484` y `Art. 128 Ley del BCV`).
6. **`limite_usuarios` configurable** por empresa (`1..30`, defecto `5`).
7. **Mes parcial de alta** no consume mes promocional (`mes_promo_num = 0`).
8. **Tarifa cortesía `$0,00`** sin emitir facturas en cero.
9. **Reintento automático** ante concurrencia de stock en `POST /api/documentos/:id/emitir`.
10. **Historial extraído** a [`CHANGELOG.md`](CHANGELOG.md).
11. **Modularización:** `src/inquilinos-db.ts` y `public/inquilinos-suscripcion.js`.
