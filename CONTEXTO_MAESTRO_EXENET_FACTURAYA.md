# DOSSIER MAESTRO DE SUPERVISIÓN Y AUDITORÍA — FACTURAYA VENEZUELA (`EXENET`) · `v6.0.17` · rev. `2026-12-21` (Ronda 1 + Endurecimiento cerrados)

> **Propósito de este documento:** Entregar a **Claude** y **Gemini** (actuando como arquitectos supervisores, auditores fiscales y revisores de seguridad) el mapa **completo, verificado y sin omisiones** del ecosistema **FacturaYa Venezuela** (`https://facturayave.com`) y **EXENET Venezuela** (`https://exenetve.facturayave.com`) hasta el cierre de **`v6.0.17` · rev. `2026-12-21`** (Ronda 1 operativa + re-auditoría + endurecimiento post-auditoría), incluyendo qué está 100% verificado en código/pruebas, qué quedó pendiente fuera del software y exactamente dónde enfocar una segunda opinión crítica y recomendaciones.

---

## 0. INSTRUCCIONES PARA LA IA SUPERVISORA (CLAUDE / GEMINI)

Cuando leas este dossier para auditar el repositorio (`https://github.com/cbautista1986/Facturaya-ve.git`):
1. **No inventes verificación en vivo:** Ninguna IA tuvo acceso a credenciales productivas reales de The Factory HKA, CG La Imprenta Digital, Cloudflare Account del dueño ni al validador oficial del portal SENIAT. Distingue siempre entre lo verificado en código/SQLite/workerd local y lo que requiere prueba real externa.
2. **Respeta el contrato fiscal inquebrantable (Sección 4):** Nunca propongas usar punto flotante (`number` con decimales) para dinero, tasas o impuestos, nunca propongas editar/borrar documentos emitidos en `REAL`, ni modificar migraciones ya desplegadas (`0001`–`0032`).
3. **Qué espera el dueño de ti como supervisor:**
   - Detectar posibles **riesgos fiscales, legales, de seguridad o de escala** que se nos hayan escapado entre `v6.0.12`, `v6.0.13`, `v6.0.14` y Etapa 3.
   - Revisar especialmente la **estrategia de salida a producción** (con 20 primeros clientes hacia 100 clientes × 5 usuarios), el manejo de **Imprentas Digitales (CG v14 / TFHKA v2)** vs **Sistema Digital SENIAT (`APP_SENIAT`)**, el límite del plan gratuito de Cloudflare (`MODO_PLAN_FREE`) y las consultas pendientes con **contador** y **abogado**.
   - Emitir **recomendaciones concretas y priorizadas** (Alta / Media / Baja) sin proponer reescrituras innecesarias sobre lo que ya funciona.

---

## 1. IDENTIDAD DEL ECOSISTEMA Y MODELO DE NEGOCIO

| Activo | Dominio | Repositorio / Origen | Rol comercial |
| :--- | :--- | :--- | :--- |
| **FacturaYa Venezuela** | `https://facturayave.com` | `https://github.com/cbautista1986/Facturaya-ve` *(Público, Worker `facturaya`, `workers_dev = false`)* | SaaS multi-inquilino de facturación digital SENIAT, inventario, compras, retenciones IVA/ISLR, guías de despacho, contingencia física y libros contables. |
| **EXENET Venezuela** | `https://exenetve.facturayave.com` | Carpeta independiente `exenetve-site/` → `exenetve-pages.zip` en raíz (preview local, fuera de `public/`) | Web corporativa de servicios TI (redes Wi-Fi/VLAN/POS, soporte Windows/macOS, servidores/backups/VPN, CCTV IP) que deriva prospectos hacia FacturaYa. |

- **Titular / Autor:** Cristian Augusto Bautista Meier (`soporte@facturayave.com`).
- **Mercado objetivo:** Emprendedores, profesionales independientes y PYMEs en Venezuela (contribuyentes **Formales**, **Ordinarios** y **Especiales / SPE**) que necesitan control administrativo, inventario y cumplimiento SENIAT sin depender de impresoras fiscales costosas.
- **Modelo comercial SaaS:**
  - Promoción inicial **USD 5/mes** los primeros **3 meses** y **USD 10/mes** a partir del mes 4 (referencia BCV). *(Nota para supervisor: revisar con abogado si un primer mes prorrateado cuenta como Mes 1 del período promocional).*
  - Cobros mensuales SaaS gestionados dentro de la plataforma (`src/suscripciones.ts`), acceso de solo lectura para Contadores y entorno Demo efímero aislado (`DB_DEMO`) para prospectos.
- **Canales públicos del sistema:** soporte `soporte@facturayave.com`, pagos `pagos@facturayave.com`, horario 8:00 AM – 8:00 PM todos los días, WhatsApp comercial inyectado solo vía secreto `WHATSAPP_CONTACTO` en Cloudflare (jamás hardcodeado en el repo de FacturaYa).

---

## 2. ESTADO ACTUAL VERIFICADO (`v6.0.17` · rev. `2026-12-21`)

- **Versión sincronizada:** **`6.0.17`** en `package.json`, `package-lock.json`, `src/auditoria-sistema.ts`, `public/index.html` (`?v=20261220v617` y Schema.org `softwareVersion` con `$5/$10` IVA incl. y 7 reportes comerciales), `public/sw.js` (`facturaya-shell-v617`), `public/*.js`, `README.md` y **`public/manual.html` + `public/Manual-FacturaYa-VE.pdf` (`Edición 21-dic-2026 · v6.0.17`)** *(la Guía de Formalización sigue siendo atemporal `2026`, sin cambios)*.
- **Resultados de verificación tras Ronda 1 + re-auditoría (`v6.0.17` · rev. `2026-12-21`):**
  - `node --check public/*.js` + `tsc --noEmit` + `compile_applet` → **PASS** (0 errores).
  - `npx tsx --test tests/*.test.ts` → **219 subtests: 216 PASS · 0 FAIL · 3 SKIPPED** *(incluye `tests/v6-0-17-hardening-auditoria.test.ts` y `tests/v6-0-17-ronda1-mejoras.test.ts`)*.
  - `npm audit --omit=dev` → **0 vulnerabilidades**.
- **Ajustes de auditoría y consistencia aplicados (`21-dic-2026`):** `src/salud-bd.ts` verifica los **24/24 triggers** (confirmado en vivo), generador `wrangler.toml` sincronizado (`[placement]`, `MODO_PLAN_FREE`, sin cron duplicado `"0 6 * * *"`), `.gitignore` ampliado, `BigInt` exacto en `contingencia.ts` y 75% de retención IVA en `pagos.ts`, lectura entera exacta `% ISLR` vía `aCentavos` en `compras.ts`, `public/sw.js` limpio y `?v=20261220v617` unificado en favicons/logos.
- **Etapa 2 — Reducción de tamaño (`21-dic-2026`):** Optimización segura de activos estáticos (`exenetve-site/img/` `-79%`, `public/guia-img/` `-86%`, `public/manual-img/` `-62%` y PNGs/íconos) + regeneración nativa con Chromium de `Manual-FacturaYa-VE.pdf` (`2,08 MB` · `28` págs.) y `Guia-Formalizacion-FacturaYa-VE.pdf` (`1,41 MB` · `15` págs.) preservando nombres, dimensiones y texto seleccionable; código y conectores intactos.
- **Hotfix BCV (`21-dic-2026`):** `src/tasa-bcv.ts` acepta atributos en `<strong>` (fix para `<strong class="strong-tb">` en `bcv.org.ve`), ventana ampliada a `1200`/`1800` chars, `User-Agent` estándar en las 3 fuentes, reconocimiento de `fechaActualizacion` medianoche VET (`T00:00:00-04:00`) en DolarApi VE como `fecha_valor` real, expiración del caché de 4 h al cambiar de día VET cuando la fecha efectiva es anterior a hoy, actualización por `fecha_valor` más nueva en inquilinos, logs/auditoría `TASA_BCV_FALLO` si fallan las 3 fuentes, timeouts `5,5s`/`5s`, paso de `env` en el cron nocturno (`src/mantenimiento.ts`), aviso explícito en `public/app.js` si `pendiente_aprobacion`, y regresiones en `tests/v5-6-tasa-bcv-fuentes.test.ts`.
- **Hotfix detector plan Cloudflare (`22-dic-2026`):** `verificarEstadoPlanCloudflare` (`src/cloudflare-api.ts`) filtra específicamente planes de pago de **Workers**, descarta `price <= 0` y expone el nombre/ID exacto del plan detectado; `POST /api/inquilinos/plan-cloudflare/verificar` (`src/rutas/inquilinos.ts`) y `public/inquilinos.js` limpian o actualizan la alerta `cf_plan_alerta_json` al instante (reutilizando `preVerificacion`, 0 llamadas extra). Regresión en `tests/v6-0-9-switch-plan-paid.test.ts`.
- **Actualizaciones 0% impacto en velocidad (`22-dic-2026`):** (1) **BCV doble confirmación + panel Súper Admin** (`src/tasa-bcv.ts`, `src/rutas/inquilinos.ts`, `public/inquilinos.js`): saltos `>15%` confirmados por 2 fuentes (`≤0,5%`) se auto-aplican con auditoría `TASA_BCV_SALTO_CONFIRMADO`; saltos de 1 fuente o discrepantes quedan retenidos con botones **Aprobar / Rechazar** en *Mis Inquilinos*; (2) **Alerta por correo `TASA_BCV_FALLO`** (máx. 1/día VET) cuando fallan todas las fuentes; (3) **Botón WhatsApp en *Por cobrar*** (`src/rutas/pagos.ts`, `public/pagos.js`) con carga perezosa de métodos al pulsar (0 consultas D1 extra al listar); (4) **Mini-ajustes `/api/estado`** (`src/index.ts`): `Promise.all` en mantenimiento + chequeo de instalación y `Content-Type: application/json; charset=utf-8`; (5) **Portada EXENET (`public/app.js`)**: redacción directa verificable sin *«equipo de ingeniería certificada»* ni *«10+ años»*.
- **Alcance protegido / sin cambios en esta revisión:** Sin migraciones de BD (`0001`–`0033` intactas), **sin cambios** en `src/imprenta-cg*.ts`, `src/imprenta-tfhka*.ts`, `public/pdf.js` ni triggers SQLite; la automatización del flujo de mora queda pendiente para diseño posterior.

---

## 3. STACK TECNOLÓGICO Y ARQUITECTURA EDGE

| Capa | Tecnología | Detalles clave verificados |
| :--- | :--- | :--- |
| **Backend / API** | **TypeScript + Hono v4** (`hono ^4.13.23`) | Cloudflare Workers (`compatibility_date = "2025-10-20"`), `[placement] mode = "smart"` para co-localizar Worker y D1. Cero código de preview en producción. |
| **Base de Datos** | **Cloudflare D1** (SQLite distribuido) | Base principal `facturacion_ve_db` (`DB`), base demo efímera `facturaya_demo_db` (`DB_DEMO`), bases dedicadas por inquilino (`DB_n`) creadas con `primary_location_hint: "enam"` (menor latencia hacia Venezuela) o modo `PREFIJO` si se alcanza límite de bases. |
| **Almacenamiento / Respaldos** | **Cloudflare R2** (`RESPALDOS_R2` → `facturaya-respaldos`) | Respaldos `.json.gz` en *streaming* multipart con firma `hmac:v2`, protección anti *zip-bomb* (`MAX_BYTES_RESPALDO_MB = 50`), retención diaria 30 días, respaldo mensual operativo sin poda automática (la custodia fiscal legal de 10 años corresponde al contribuyente e Imprenta Digital autorizada), exportación portable `.zip` (`JSON` + `CSV` Excel) y Punto de Restauración Maestro/por empresa. |
| **Frontend SPA + PWA** | **ES Modules nativos**, HTML5, CSS3 | Servido gratis vía Cloudflare Assets (`public/`, `run_worker_first = ["/api/*"]`), caché Edge 30 días en `/vendor/*`, `/img/*`, `*.png/ico/svg`. `pdf-lib.min.js` local en `public/vendor/`, Service Worker `public/sw.js` (*Network-First*, jamás cachea `/api/*`). |
| **Manual y Guía** | Fuente única HTML → PDF (`npm run manual:pdf` / `npm run guia:pdf`) | `public/manual.html` + 20 capturas → `public/Manual-FacturaYa-VE.pdf` (`2,08 MB`, 28 págs.), más la **Guía de Formalización para Emprendedores** atemporal (`public/guia-formalizacion.html`, `public/guia-formalizacion.js`, 4 ilustraciones en `public/guia-img/` → `public/Guia-Formalizacion-FacturaYa-VE.pdf`, `1,41 MB`, 15 págs., sin versión del programa). |
| **Imprentas Digitales** | **CG La Imprenta Digital (v14)** + **The Factory HKA (v2.2)** | Conectores productivos listos + modalidad **Sistema Digital SENIAT (`APP_SENIAT`)**. |
| **Correo Transaccional** | **Brevo → Resend → Zoho ZeptoMail** | Failover automático multi-proveedor, cuotas UTC (`300 / 100 / 10.000`), *circuit breakers*, `Message-ID` RFC 5322, `Idempotency-Key`, bloqueos por HMAC-SHA256 y webhooks fail-closed. Todos los envíos salen desde `facturas@mail.facturayave.com`: en facturas/recibos (`INQUILINO`) el nombre visible es `"<Negocio> (vía FacturaYa Venezuela)"` y el `Reply-To` apunta automáticamente a `perfil_emisor.email` (las respuestas llegan al propio negocio). |
| **Seguridad Edge** | Turnstile + CSP estricta + HSTS + 2FA TOTP | AES-256-GCM (`MASTER_KEY` + rotación `MASTER_KEY_ANTERIOR`), PBKDF2-SHA256 + *pepper* HMAC (`pbkdf2p$`), CSRF (`Origin`/`Referer` + `Sec-Fetch-Site`), 2FA RFC 6238 con 8 códigos de respaldo (solo `ADMIN` y `SUPER_ADMIN`). |
| **CI / Pruebas** | `node:test` + `tsx` + `tsc --noEmit` + Wrangler | Node 22 (`.github/workflows/ci.yml`), SQLite nativo `node:sqlite` encapsulado **únicamente** en `tests/d1.ts` (prohibido en `src/`), `node --check public/*.js`, **219 subtests (`216 PASS · 0 FAIL · 3 SKIPPED`)** y `wrangler deploy --dry-run`. |

---

## 4. CONTRATO INQUEBRANTABLE (7 REGLAS DE ORO DEL REPO)

1. **Aritmética monetaria exclusivamente en enteros (`BigInt` / centavos):**
   - Montos USD y Bs en **centavos enteros** (`$15,00 = 1500`).
   - Tasas BCV en escala $10^8$ (`tasa_e8`, ej. `Bs. 43,1234 = 4312340000`).
   - Cantidades en milésimas (`cantidad_milli`, `1 = 1000`). Alícuotas en centésimas (`16% = 1600`, `3% = 300`).
   - **Prohibido usar punto flotante** en cálculos monetarios, impuestos, prorrata o sustraendos (`tests/v5-9-optimizacion-y-proteccion.test.ts` audita estáticamente todo `src/`).
2. **Inmutabilidad fiscal en `modo = 'REAL'` mediante 24 Triggers SQLite:**
   - Todo registro emitido en `REAL` (documentos, renglones, impuestos, pagos, compras, impuestos de compra, movimientos de stock, retenciones practicadas, guías de despacho, registros de contingencia e historial de correcciones de control fiscal) es **inmutable**.
   - **Lista exacta de los 24 triggers:** `doc_no_borrar`, `doc_inmutable`, `documento_renglones_{insert,update,delete}_emitido`, `documento_impuestos_{insert,update,delete}_emitido`, `pago_no_borrar`, `pago_inmutable`, `compra_no_borrar`, `compra_inmutable`, `compra_impuestos_no_borrar`, `compra_impuestos_no_cambiar`, `mov_no_borrar`, `mov_no_cambiar`, `retencion_compra_no_borrar`, `retencion_compra_inmutable`, `guia_no_borrar`, `guia_inmutable`, `contingencia_no_borrar`, `contingencia_inmutable`, `ctrl_fiscal_hist_no_borrar`, `ctrl_fiscal_hist_no_cambiar`.
   - Excepción controlada y auditada: corrección del `control_fiscal` manual en `APP_SENIAT` **solo** por `ADMIN`/`SUPER_ADMIN` dentro de las primeras **24 horas**, siempre que el documento no haya sido enviado por correo ni tenga pagos registrados, dejando fila inmutable en `control_fiscal_historial`.
3. **Correlativos atómicos sin saltos ni duplicados:**
   - Facturas, NC, ND, Presupuestos, Control Interno, Recibos, Guías (`GD-`/`OE-`) y Comprobantes de Retención (`AAAAMMSSSSSSSS`) se incrementan dentro del mismo `db.batch()` atómico. Nunca se reutilizan números anulados.
4. **Migraciones estrictamente acumulativas (Append-Only):**
   - **33 migraciones numeradas** (`0001_base` hasta `0033_indice_compras_modo_fecha`). Jamás modificar migraciones anteriores; cualquier cambio futuro debe ir en `0034_...` en `src/migraciones.ts`.
5. **RBAC y aislamiento de costos en servidor (`src/permisos.ts`):**
   - Roles: `SUPER_ADMIN`, `ADMIN`, `SUPERVISOR`, `CAJERO`, `BODEGA`, `CONTADOR`.
   - `CAJERO` y `SUPERVISOR` jamás reciben costos ni ganancias (ni en SQL ni en JSON vía `sinCostos()`). `CONTADOR` es solo lectura (accede a libros, retenciones, compras y costo contable en Inventario Valorizado, sin Ganancias ni edición).
6. **Pruebas sin dependencia de runtime local en `src/`:**
   - `src/d1.ts` fue eliminado permanentemente; `node:sqlite` solo vive en `tests/d1.ts`.
7. **Privacidad y cero secretos en el repositorio público:**
   - Ninguna API key, contraseña, teléfono real ni RIF personal existe en `src/`, `tests/`, `public/` ni `wrangler.toml`. El módulo `v6.0.10` también impide filtrar nombre o código interno de otra empresa al rechazar credenciales de imprenta duplicadas (`HTTP 409`).

---

## 5. CRONOLOGÍA COMPLETA HASTA `v6.0.17` · rev. `2026-12-21`

| Versión / Hito | Cambios principales implementados y verificados |
| :--- | :--- |
| **`v5.4` → `v5.11.1`** | Motor entero `BigInt`, 18 triggers iniciales, IGTF 3% parcial/total, categorías 0% (Exenta/Exonerada/No Sujeta), Libro de Compras (NC/ND proveedor, Prorrata Art. 34, DUA), Retenciones IVA (TXT 16 cols) e ISLR (UT Bs. 43,00 + XML + sustraendo PN), 2FA TOTP, R2 *streaming* `hmac:v2`, failover de correo, hora VET `SNAT/2026/00093`, conectores CG (13/13 Calidad) y TFHKA (21/21 Demo). |
| **`v6.0.0` → `v6.0.5`** | Privacidad del Súper Admin en cuentas de inquilinos, dirección opcional en clientes al detal, enfriamiento global BCV 10 min, unificación `?v=` en ES Modules, **`MODO_PLAN_FREE = "1"`** (cron nocturno por fases cada 2 min `*/2 6-7 * * *`, PBKDF2 50k iteraciones ≈ 8,6 ms CPU), eliminación de datos personales, sitio corporativo **EXENET** (`exenetve-site/`), páginas legales `/terminos.html` y `/privacidad.html` sin JS inline, vista `👁️` en contraseñas. |
| **`v6.0.6` → `v6.0.10`** | Validación de ambiente↔URL en Imprentas, unicidad criptográfica de credenciales (`_mt_imprenta_unicidad`), botón **Probar API de Producción (sin crear factura)**, bloqueo `409 IMPRENTA_EN_PRUEBAS` y `409 IMPRENTA_NO_CONFIGURADA` en `REAL`, informe `/api/inquilinos/empresas-afectadas`, conmutador **Free ↔ Paid** con verificación Cloudflare API + rollback + aviso límite de gasto, y eliminación de fuga de nombres en duplicados. |
| **`v6.0.11`** | Auditoría y limpieza del Manual Ilustrado (cero terminología de Súper Admin, 4 capturas rehechas como ADMIN, citas «por confirmar», quincena para Especiales, fuente única HTML → PDF con Chromium + Ghostscript), identificación legal del titular en Términos/Privacidad y `LICENSE`. |
| **Etapa 1 (`v6.0.12`)** | Alineación de payloads de Imprentas: CG v14 (`"N"` No Sujeto, `"E"` Exento/Exonerado, `sucursal` 300 chars, `order_payment_methods` divisas+efectivo, desambiguación `D2`/`D3` en NC parciales) y TFHKA v2 (`05` IVA multi-banda/exentos y NC negativa, `06` ISLR 4 decimales/`TipoComprobante`/regla `[0128]`), `imprenta_aviso` en NC/ND. |
| **Etapa 2 (`v6.0.13`)** | **Migración `0030`:** 1) **Retenciones IVA/ISLR vía Imprenta Digital** (emisión, reintento, PDF oficial, anulación); 2) **Guías de Despacho y Órdenes de Entrega** (`#/guias`, `/api/guias`, vinculación opcional a factura, datos de ruta/conductor/vehículo, sellado en imprenta y PDF); 3) **Módulo de Contingencia SNAT/2026/00093** (`#/contingencia`, `/api/contingencia`, talonario físico sin alterar correlativos digitales, suma en Libro de Ventas/IVA y alerta/seguimiento de PDF hasta el día siguiente). |
| **`v6.0.14` (`PROMPT_AJUSTES_v6.0.13`)** | **Migración `0031`:** 1) Endurecimiento de `control_fiscal` manual en `APP_SENIAT` (regex configurables en `parametros_fiscales`, default `^\d{2}-\d{8}$`, doble escritura + vista previa, aviso de salto de secuencia, ventana de corrección 24h auditada en `control_fiscal_historial` y filtro/banner «Facturas sin N.º de control»); 2) **Guía rápida de 4 pasos** para `APP_SENIAT` y aclaración de PDF *de referencia*; 3) Eliminación de `src/d1.ts`; 4) Validación estricta HTTP 400 de RIF en CG sin mutar letras inválidas; 5) Activación por defecto de fixes CG v14 (`CG_PAYLOAD_V2` opt-out con `"0"`) y correcciones TFHKA (derivación exacta `igtf_base_usd` + `TipoDocumento` real sin copiar serie del comprador). |
| **Etapa 3 (cierre `v6.0.14`)** | Actualización integral de `public/manual.html`, `tests/v6-0-11-manual-y-cierre.test.ts` y `public/Manual-FacturaYa-VE.pdf`, incorporando **Cap. 10 (Guías y Contingencia)** y cobertura completa de funciones de usuario (PWA instalable, recuperación/👁️/2FA 8 códigos, presupuestos→factura, Contado/Crédito, recibos por correo/anulación, Ajustar UT/ISLR manual, quincenas e ISLR en informes, gestión completa de usuarios y Modalidad Digital) sin terminología de Súper Admin; además de sincronización de `README.md`, `.env.example` y este Dossier Maestro. |
| **`v6.0.15` (`PROMPT_AJUSTES_v6.0.14` completo)** | Cierre de Tareas 1 y 4: 1) Validación de plausibilidad en `BigInt` al guardar tasa BCV manual (`PUT /api/config`, umbral configurable `MAX_DESVIACION_TASA_MANUAL_PCT = 15%`, bloqueo absurdo `< 1/10` o `> 10×` exclusivo de `SUPER_ADMIN`), auditoría `TASA_BCV_CAMBIO` con anterior/nueva/modo/usuario/rol, correo de alerta a `ADMIN` + `SUPER_ADMIN` cuando un `SUPERVISOR` cambia la tasa, y aviso en vivo en `public/app.js` con confirmación explícita para `ADMIN`; 2) Script reutilizable local `scripts/prueba_e2e_workerd_facturaya.py` (bloqueado contra URLs no locales) y advertencia explícita en `README.md`; 3) Actualización de `public/manual.html` Cap. 9 (`Guardar Tasa`) y `public/Manual-FacturaYa-VE.pdf` (`Edición 18-dic-2026 · v6.0.15`). |
| **Post-`v6.0.15` (Fase 1 + Demo 6 meses + Endurecimiento pre-lanzamiento + Auditoría en vivo)** | 1) **Migración `0032_pagos_conciliacion_v6_16`:** campos opcionales en `pagos`, índices únicos parciales anti-duplicado, sugerencia automática y contador de billetes/vuelto exacto en enteros; 2) **Migración `0033_indice_compras_modo_fecha`:** índice `idx_compras_modo_fecha ON compras (modo, fecha)`; 3) **Deploy seguro (`scripts/deploy-seguro-cloudflare.mjs`):** `keep_bindings: ["d1", "r2_bucket", "plain_text", "secret_text", "assets"]` + auto-reconexión de `DB_n` desconectados a las 2:00 AM (`src/mantenimiento.ts`); 4) **Exportación portable ZIP (`src/zip-export.ts`):** `respaldo-completo.json` + hojas `csv/` para Excel/otros sistemas; 5) **Punto de Restauración Maestro y por empresa (`src/restaurar-maestro.ts`):** recuperación tipo Windows con SHA-256/HMAC y preservación garantizada de triggers; 6) **Informe de Auditoría Anónimo (`src/auditoria-sistema.ts`, `GET /api/inquilinos/informe-auditoria`):** tarjeta independiente al final de *Súper Admin → Salud BD* con descarga `.json` / copia, contraste nativo claro/oscuro, smoke test de solo lectura, sanitización estricta de PII/secretos y lectura real vía `leerConfigCloudflare()` (incluye `cf_api_token` cifrado en `integraciones`, corrigiendo el falso negativo `tiene_cf_api_token: false`); 7) **Corrección legal de custodia 10 años** en portada, EXENET, Términos, Privacidad, R2 y ambos manuales + fix `/api/correos/panel` en `tests/demo-v4-9.test.ts`; 8) **Blindaje Demo + 6 meses por régimen** y fix UTC → Caracas (`fechaCaracas()`). **Estado real verificado en producción (`2026-12-19`):** `SALUDABLE`, `33/33` migraciones, `18/18` triggers base en `principal`, `idx_compras_modo_fecha` activo, D1 `principal` `8 ms`, `DB_DEMO` `11 ms`, R2 OK, 3 proveedores de correo (`BREVO`, `RESEND`, `ZEPTOMAIL`) sin cortocircuitos, crons nocturnos `OK` diarios. |
| **Actualización Legal e Higiene (`20-dic-2026` · `63667f6`)** | 1) **5 puntos legales incorporados** en `public/terminos.html` y `public/privacidad.html`: custodia legal de 10 años exclusiva de la Imprenta Digital autorizada, tasa BCV automática oficial y contingencia manual bajo responsabilidad del usuario, mora > 1 mes → bloqueo + 1 mes de gracia → envío de datos al correo del Administrador y eliminación del perfil, nube privada Cloudflare (`enam` / EE.UU.) bajo leyes de Venezuela, y aceptación expresa al crear perfil; 2) **Checkboxes obligatorios y enlaces/descargas** (Términos, Privacidad, Manual PDF y Guía PDF) en instalación inicial, alta de cliente (correo de bienvenida + WhatsApp) y creación de usuario interno + auditoría `TERMINOS_ACEPTADOS`; 3) **Higiene del repositorio:** correo personal retirado de este dossier, `Cache-Control: no-cache` para `/terminos.html` y `/privacidad.html` en `public/_headers`, y ambos manuales/PDFs alineados. *(La automatización del flujo de mora/bloqueo/baja queda pendiente para diseño dedicado posterior).* |
| **`v6.0.17` + Ronda 1 + Auditoría (`20-dic-2026` / `21-dic-2026`)** | 1) **Endurecimiento post-auditoría (`4770a29`):** `leerBytesLimitados()` en streaming (`512 KB` webhooks, `8 MB` PDF oficial), `validarAceptacionTerminos()` + `TERMINOS_ACEPTADOS` exacto y recuperación unificada por correo con enfriamiento entre IPs; 2) **Detector diario Free/Paid (`src/mantenimiento.ts`, `src/inquilinos.ts`):** `verificarYAlertarDesajustePlanCf()` con 1 alerta/día al Súper Admin y estado en panel Empresas; 3) **Facturación SaaS propia IVA incluido (`src/reglas-fiscales.ts`, `src/rutas/inquilinos.ts`, `public/inquilinos.js`):** `desglosarMontoConIvaIncluido()` en `BigInt` (`$5 = $4,31 + $0,69`, `$10 = $8,62 + $1,38`), `meses_promo` hasta `120` meses y botones **Convertir en cliente** / **Borrador factura ($ IVA incl.)** (siempre `BORRADOR`, con validación de RIF); 4) **7 Reportes Comerciales no fiscales (`src/rutas/informes-comerciales.ts`):** productos, rentabilidad (`ADMIN`), clientes (redondeo `BigInt` con signo seguro), días/horas pico (VET), meses, proveedores y evolución de precios con RBAC y tope 62 días Free; 5) **Búsqueda y filtros:** `Con deuda` + paginación en clientes (reutiliza `PAGADO`), `control_fiscal` en facturas, método/banco en cobros; 6) **Onboarding 5 pasos (`GET /api/onboarding`):** 1 `db.batch()` en Inicio; 7) **Portada + Manual Ilustrado PDF (`Edición 21-dic-2026 · v6.0.17`):** actualizados sin terminología Súper Admin; **Guía de Formalización** intacta (atemporal `2026`); 8) **5 ajustes de auditoría + 3 de consistencia:** `24/24` triggers en `src/salud-bd.ts`, `wrangler.toml`/generador sincronizados, `.gitignore`, `BigInt` en contingencia y 75% IVA en `pagos.ts`, `% ISLR` entero vía `aCentavos` en `compras.ts`, `sw.js` limpio y `?v=20261220v617` en íconos/logos. **Suite: 216 PASS · 0 FAIL · 3 SKIPPED (219 subtests).** |

---

## 6. MARCO NORMATIVO VENEZOLANO IMPLEMENTADO Y PUNTOS «POR CONFIRMAR»

### 6.1 Lo implementado en código
El sistema adapta UI, validaciones, PDFs y libros a `FORMAL` (Art. 8 LIVA), `ORDINARIO` y `ESPECIAL` (SPE):
- **SNAT/2026/00093** *(Gaceta 43.484 · 21-oct-2026)*: hora exacta VET, `Guías / Entregas`, `Contingencia` con talonario físico, etiqueta normativa dinámica por fecha (`providencia_facturacion_vigente` + fecha transición estimada `2027-04-19`).
- **SNAT/2024/000102** y **SNAT/2011/0071**: conectores CG y TFHKA, `APP_SENIAT`, N.º Control, QR, leyenda Contribuyente Formal, candado de entrega en `IMPRENTA_DIGITAL`.
- **SNAT/2022/000013 (IGTF 3%)**: exclusivo SPE, soporta 3% total o parcial en pagos mixtos (`igtf_base_usd`, `igtf_base_bs`), NC proporcional con tope SQL, Forma 99032 y división `FormasPago`.
- **Art. 128 Ley BCV**: doble expresión Bs + USD, tasa congelada, prioridad `bcv.org.ve`, cross-check `>0.5%`, guardia anomalía `>15%`, feriados, bloqueo `409` ante tasa vencida en `REAL` y guardia en pagos Bs (`MAX_DESVIACION_TASA_PAGO_PCT = 5`).
- **Arts. 70/72 RLIVA · Arts. 27, 34, 61 LIVA**: alícuotas `0%/8%/16%/31%`, separación `EXENTA` / `EXONERADA` / `NO_SUJETA`, Libro de Ventas (tasa del día por defecto o histórica en NC), Libro de Compras (NC/ND proveedor, `TOTAL` / `PRORRATA` Art. 34 / `SIN_DERECHO`, DUA), Resumen IVA y Alcaldía.
- **SNAT/2025/000054 (Retención IVA)** y **Decreto 1.808 · SNAT/2025/000048 (ISLR y UT)**:
  - Retención IVA 75%/100%, correlativo `AAAAMMSSSSSSSS`, bloqueo quincena cerrada y **TXT IVA (16 columnas tabuladas con expansión multi-alícuota)**.
  - Catálogo ampliado de **16 conceptos Decreto 1.808** con validación estricta por defecto contra tarifa oficial (permite excepción explícita con `porcentaje_manual: true`), **Unidad Tributaria configurable** sembrada en **Bs. 43,00 desde `2025-06-02`**, sustraendo PN automático en `BigInt`, **XML ISLR** y sellado vía Imprenta Digital.

### 6.2 Puntos externos pendientes de validación humana (NO código)
1. **Con el Contador Público del negocio:**
   - Confirmar que los 16 códigos/porcentajes del catálogo ISLR (Decreto 1.808) coincidan con la tabla oficial aplicable.
   - Descargar un **TXT IVA** y un **XML ISLR** reales y validarlos directamente en el portal del SENIAT antes de la primera declaración formal.
   - Confirmar las 4 referencias normativas marcadas explícitamente como **`por confirmar`** en el manual/código:
     - `Art. 128 Ley del BCV` (texto y alcance vigente para doble expresión).
     - `Art. 37 Providencia SNAT/2011/0071` (anulación conservando original/copias y aplicación mensual vs quincenal SPE).
     - `Providencia SNAT/2022/000013` y `Forma 99032` (vigencia y formulario quincenal IGTF 3%).
     - Fecha definitiva de entrada en vigor de `SNAT/2026/00093` tras los 180 días de adecuación (~`19-abr-2027`).
   - Definir si algún cliente SPE exige emitir por separado el **Certificado de Débito Fiscal Exonerado** (no implementado como módulo independiente).
2. **Con un Abogado Mercantil / Tributario en Venezuela:**
   - Los 5 ajustes indicados por el abogado ya quedaron incorporados en `public/terminos.html`, `public/privacidad.html` y los flujos de alta (`63667f6`). Queda pendiente únicamente diseñar e implementar el **flujo automatizado de cobro/bloqueo/mes de gracia/envío y borrado por mora** cuando el titular lo apruebe (hoy la suspensión/reactivación es manual desde Súper Admin).
3. **Consultas / Pruebas en Vivo con Proveedores:**
   - Ejecutar prueba real de emisión/anulación/retención/guía en cuentas de **Producción** de **CG La Imprenta Digital** y **The Factory HKA** al contratar el primer plan productivo (el cupo Calidad 50/50 del entorno de pruebas CG estaba agotado y `CG_PAYLOAD_V2` está activado por defecto para soportar `"N"`, `sucursal` y `order_payment_methods`).

---

## 7. MAPA COMPLETO DEL CÓDIGO, BASE DE DATOS Y API (`v6.0.17`)

### 7.1 Inventario de Archivos del Repositorio
- **Raíz (9):** `.env.example`, `.gitignore`, `CONTEXTO_MAESTRO_EXENET_FACTURAYA.md` *(incluido fuera de `public/` para lectura directa de Claude/Gemini en GitHub sin exponerse en `facturayave.com`)*, `LICENSE`, `README.md`, `package.json`, `package-lock.json`, `tsconfig.json`, `wrangler.toml` *(nota: `server.ts`, `metadata.json` y `bun.lock` pertenecen únicamente al entorno de preview local)*.
- **CI (1):** `.github/workflows/ci.yml` (`node --check public/*.js` → `tsc --noEmit` → `tsx --test tests/*.test.ts` → `wrangler deploy --dry-run`).
- **Scripts (3):** `scripts/deploy-seguro-cloudflare.mjs` (deploy vía API preservando `keep_bindings: ["d1", "r2_bucket", "plain_text", "secret_text", "assets"]` y `keep_assets: true`), `scripts/generar-manual-pdf.mjs` (Chromium headless HTML → PDF) y `scripts/prueba_e2e_workerd_facturaya.py` (E2E contra `wrangler dev` local, bloqueado contra producción).
- **Backend `src/` (31 archivos raíz incl. `env.d.ts` + 17 routers en `src/rutas/` = 48 archivos TS):**
  - *Núcleo (`src/`):* `auditoria-sistema.ts`, `cifrado.ts`, `cloudflare-api.ts`, `comun.ts`, `correo-plataforma.ts`, `correo.ts`, `demo.ts`, `env.d.ts`, `imprenta-cg-payloads.ts`, `imprenta-cg.ts`, `imprenta-tfhka-payloads.ts`, `imprenta-tfhka.ts`, `index.ts`, `inquilinos.ts`, `mantenimiento.ts`, `migraciones.ts`, `pagos-conciliacion.ts`, `permisos.ts`, `recifrado.ts`, `regimen.ts`, `reglas-fiscales.ts`, `respaldos-r2.ts`, `restaurar-maestro.ts`, `salud-bd.ts`, `seguridad-red.ts`, `seguridad.ts`, `stock.ts`, `suscripciones.ts`, `tasa-bcv.ts`, `totp.ts`, `zip-export.ts`.
  - *Routers (`src/rutas/`):* `catalogo.ts`, `clientes.ts`, `compras.ts`, `contingencia.ts`, `correos.ts`, `demo.ts`, `documentos.ts`, `existencias.ts`, `guias.ts`, `informes-comerciales.ts`, `informes.ts`, `inquilinos.ts`, `pagos.ts`, `proveedores.ts`, `restaurar.ts`, `sistema.ts`, `usuarios.ts`.
- **Frontend `public/`:**
  - *22 ES Modules + SW + Guía:* `app.js`, `catalogo.js`, `clientes.js`, `compras.js`, `comun.js`, `contingencia.js`, `correos.js`, `dinero.js`, `factura.js`, `guia-formalizacion.js`, `guias.js`, `informe-tabla.js`, `informes.js`, `inquilinos.js`, `manual.js`, `medio.js`, `pagos.js`, `pdf.js`, `pwa.js`, `qr.js`, `restaurar-nucleo.js`, `restaurar.js`, `sw.js`, `usuarios.js` (24 archivos `.js`).
  - *Estáticos/PWA/Manual/Guía/Legal:* `index.html`, `manual.html`, `Manual-FacturaYa-VE.pdf`, `manual-img/*` (20 PNGs), `guia-formalizacion.html`, `Guia-Formalizacion-FacturaYa-VE.pdf`, `guia-img/*` (4 JPGs), `terminos.html`, `privacidad.html`, `estilos.css`, `_headers`, `manifest.webmanifest`, `robots.txt`, `sitemap.xml`, `vendor/pdf-lib.min.js`, iconos e imágenes `img/home-*.jpg`.
- **Pruebas `tests/` (53 archivos):** `d1.ts` + 52 suites `*.test.ts` (incluyendo `v6-0-16-respaldos-y-bindings.test.ts`, `v6-0-17-hardening-auditoria.test.ts` y `v6-0-17-ronda1-mejoras.test.ts`).
- **Sitio EXENET (`exenetve-site/`, 7 archivos raíz + `img/`):** empaquetado en `exenetve-pages.zip` en la raíz (fuera de `public/` para no exponerse en `facturayave.com`).

### 7.2 Esquema de Base de Datos (D1 / SQLite)
- **33 Migraciones Acumulativas (`0001_base` … `0033_indice_compras_modo_fecha`):**
  - `0001`–`0029` (base, BCV, clientes, documentos, pagos, existencias, compras Bs, usuarios/roles, medio, imprenta, IGTF/NC, ficha RIF, retenciones IVA, escala Pro `v4.0`, blindaje `v4.1`, 2FA `v4.3`, tipo contribuyente `v4.6`, correo historial `v4.7`, CG `v5.1`, TFHKA `v5.2`, único ámbito `v5.2.1`, IGTF parcial/exenciones `v5.6`, índices `v5.7`, fiscal avanzado `v5.8`, estabilización `v5.10`, UT ISLR `v5.10.2`, `SNAT/2026/00093` `v5.11`).
  - `0030_etapa2_retenciones_guias_contingencia_v6_13`: agrega campos de Imprenta a `retenciones_compras`, tablas `guias_despacho` y `contingencia_documentos`, más triggers `guia_*` y `contingencia_*`.
  - `0031_ajustes_v6_14`: añade formato configurable `control_fiscal_formatos` en `parametros_fiscales`, tabla `control_fiscal_historial` con triggers de inmutabilidad `ctrl_fiscal_hist_*` y trigger actualizado `doc_inmutable` permitiendo editar `control_fiscal` solo dentro de la ventana controlada de 24h en `APP_SENIAT`.
  - `0032_pagos_conciliacion_v6_16`: agrega columnas opcionales de conciliación bancaria y efectivo/vuelto a `pagos` (`banco_emisor`, `banco_receptor`, `pagador_nombre`, `pagador_documento`, `pagador_contacto`, `referencia_norm`, `detalle_efectivo_json`) e índices únicos parciales anti-duplicado (`idx_pagos_ref_banco_unica` e `idx_pagos_ref_global_unica`).
  - `0033_indice_compras_modo_fecha`: crea `idx_compras_modo_fecha ON compras (modo, fecha)` para acelerar el Libro de Compras y reportes de IVA con alto volumen histórico.
- **Manuales y Guías incluidas (`public/`):** `manual.html` + `Manual-FacturaYa-VE.pdf` (manual ilustrado paso a paso con 20 capturas `ADMIN` incluyendo **Cap. 10 Guías y Contingencia**), y `guia-formalizacion.html` + `Guia-Formalizacion-FacturaYa-VE.pdf` (15 págs., atemporal `2026`, selector de contribuyente, simulador IGTF 3% y diagrama ¿Anular o NC?).
- **Tablas por Inquilino (31):** `_migraciones`, `ajustes`, `auditoria`, `catalogo`, `clientes`, `compra_impuestos`, `compras`, `contadores`, `contingencia_documentos`, `control_fiscal_historial`, `correo_envios`, `documento_impuestos`, `documento_renglones`, `documentos`, `emisor_logos`, `guias_despacho`, `imprenta_envios`, `imprenta_plan_recargas`, `integraciones`, `intentos_login`, `medio_historial`, `metodos_cobro`, `movimientos_stock`, `pagos`, `parametros_fiscales`, `perfil_emisor`, `proveedores`, `retenciones_compras`, `sesiones`, `usuarios`, `verificaciones`.
- **Tablas Globales de Plataforma en `DB` principal (`17` tablas `_mt_*`):** `_mt_cobros_saas`, `_mt_correos_alertas`, `_mt_correos_bloqueos`, `_mt_correos_circuito`, `_mt_correos_indice`, `_mt_correos_limites`, `_mt_correos_uso`, `_mt_demo_estado`, `_mt_directorio`, `_mt_imprenta_unicidad`, `_mt_inquilinos`, `_mt_llave_plataforma`, `_mt_mantenimiento_estado`, `_mt_mantenimiento_logs`, `_mt_rate_limit`, `_mt_super_vista`, `_mt_tasa_bcv_global`.

### 7.3 Superficie Completa de Endpoints (`/api/*`)
- **Directos en `src/index.ts`:** `GET /api/contacto/whatsapp`, `GET /api/estado` *(paralelizado)*, `POST /api/instalar`, `POST /api/login`, `POST /api/recuperar`, `POST /api/recuperar-correo`, `POST /api/logout`, `PUT /api/config`, `PUT /api/config/regimen`, `GET /api/sistema/tasa-bcv/config`, `POST /api/sistema/tasa-bcv/feriados`, `POST /api/sistema/tasa-bcv/aprobar-pendiente`, `POST /api/sistema/tasa-bcv/sincronizar`, `GET /api/imprenta/visor`.
- **Routers montados:**
  - `/api/documentos`: CRUD borradores, `resumen`, `/:id/emitir`, `/:id/devolver` (NC), `/:id/nota-debito` (ND), `/:id/anular`, `/:id/fiscal` *(creación y corrección 24h)*, `/:id/convertir`, `/:id/copiar`, `/:id/enviar-correo`, `/:id/imprenta-pdf`.
  - `/api/pagos`: `por-cobrar`, `resumen`, `metodos`, `PUT /metodos/:metodo`, CRUD pagos mixtos, `/:id/enviar-correo`, `/:id/anular`.
  - `/api/compras`: `catalogo-islr`, `PUT /unidad-tributaria`, CRUD compras, `/:id/retenciones`, `/retenciones/:retId/imprenta-reintentar`, `/retenciones/:retId/imprenta-pdf`, `/retenciones/:retId/anular`, `/:id/anular`.
  - `/api/guias`: listar, detalle, emitir, `/:id/imprenta-reintentar`, `/:id/imprenta-pdf`, `/:id/anular`.
  - `/api/contingencia`: listar, registrar talonario, `/:id/marcar-pdf-enviado`, `/:id/anular`.
  - `/api/informes`: `ventas`, `compras`, `resumen-iva`, `igtf`, `cierre-caja`, `ganancias`, `por-cobrar`, `inventario`, `islr`, `retenciones-compras`, `retenciones-compras/txt-iva`, `retenciones-compras/xml-islr`, `POST /enviar-cierre`, y **`/api/informes/comercial/:tipo`** (`productos`, `rentabilidad`, `clientes`, `dias-horas`, `meses`, `proveedores`, `precios`).
  - `/api/onboarding`: checklist de 5 pasos en 1 sola consulta `db.batch()`.
  - `/api/clientes` *(filtro `con_deuda=1` + paginación)*, `/api/proveedores`, `/api/catalogo`, `/api/existencias` (`alertas`, `/:id/movimientos`, `carga`, `ajuste`).
  - `/api/usuarios` + `/api/cuenta` (gestión empleados, reset clave, cambio clave, código recuperación, 2FA `estado`/`iniciar`/`activar`/`desactivar`).
  - `/api/sistema`: `salir-en-vivo`, `medio`, `parametros-fiscales`, `PUT /parametros-fiscales/control-fiscal-formatos`, `imprenta` (`estado`, `recarga`, `probar`, `conciliar`, `numeraciones`, `certificar-tfhka`, `certificar-cg`), `correo` (`probar`), `reiniciar-fabrica`, `respaldo`, y `/api/sistema/restaurar` (`plan`, `validar-archivo`, `estado`, `iniciar`, `lote`, `terminar`, `cancelar`).
  - `/api/correos` + `/api/correo/eventos/:proveedor` (webhooks, historial, panel global, bloqueos, circuitos, límites).
  - `/api/demo`: estado, `crear`, `extender`, `cerrar`.
  - `/api/inquilinos`: alta/estado/migración/cambio de empresa, `empresas-afectadas`, suscripciones/cobros SaaS (`meses_promo` hasta 120), `/:codigo/convertir-cliente`, `/:codigo/generar-borrador-factura`, Cloudflare API (`estado`, `config`, `wrangler-toml`, `crear-bd`, `eliminar-bd`, `sincronizar-bindings`, `bindings-snapshots`, `bindings-revertir`, `builds`, `rollback`, `plan-cloudflare/verificar`, `plan-cloudflare/switch`), `salud`, `reparar`, `informe-auditoria`, `respaldo-maestro`, `respaldos-r2`, `mantenimiento`.

---

## 8. OPERACIÓN EN CLOUDFLARE: PLAN FREE VS WORKERS PAID, CARGA Y DESPLIEGUE

- **Configuración actual (`wrangler.toml`):** `MODO_PLAN_FREE = "1"`, cron nocturno `*/2 6-7 * * *` (2:00–3:58 AM VET, 60 turnos/noche con candado atómico por fases y 1 empresa/turno en Free) y cron diurno `0 12,17,22 * * *` (8 AM / 1 PM / 6 PM VET, solo tasa BCV global y limpieza `DB_DEMO`).
- **Métricas medidas de CPU y carga:**
  - `POST /api/login` con 50.000 iteraciones PBKDF2 mide **8,6 ms mediana / 12,7 ms p95** frente al límite de 10 ms de Cloudflare Workers Free (configurable por secreto `PBKDF2_ITERACIONES`, nunca `< 30000`).
  - Con `MODO_PLAN_FREE = "0"` (**Workers Paid $5/mes**): sube PBKDF2 a 100.000 iteraciones, desbloquea informes >62 días, permite lotes nocturnos de 25 empresas y cobros SaaS de hasta 40/turno encadenados, y soporta hasta 50.000 bases D1.
  - Prueba de carga simulada previa con 100 empresas × 5 usuarios (500 concurrentes, 12.800 peticiones): **0 errores HTTP, 0 duplicados, <3% consultas a la base principal**.

### Hallazgos y puntos de atención para que Claude / Gemini evalúen y recomienden:
1. **Bindings `DB_n` vs despliegues continuos (`wrangler.toml`):** `wrangler.toml` solo declara `DB` y `DB_DEMO` (por privacidad de inquilinos). Los `DB_n` se vinculan por Cloudflare API y existe respaldo/reversión de snapshots en Súper Admin, pero **conviene verificar en Cloudflare real** que *Workers Builds* (deploy automático desde GitHub) no desvincule `DB_n` añadidos por API en cada push a `main` (o cómo sincronizarlos automáticamente tras cada deploy).
2. **Transición obligatoria a Workers Paid al abrir a clientes pagos:** En Plan Free (`10 ms CPU` / `50 subrequests` / límite de lecturas D1 diarias), un pico de logins simultáneos o emisiones con Imprenta Digital podría rozar el límite. Evaluar el umbral exacto (ej. a partir de 3–5 clientes pagos o primera emisión en Producción con Imprenta).
3. **Alineación `.env.example` resuelta:** El comentario de `CG_PAYLOAD_V2` en `.env.example` ya quedó sincronizado con `wrangler.toml` y `src/imprenta-cg-payloads.ts` (**activa por defecto** en `v6.0.14`, definir `"0"` para forzar legado V1).
4. **Residuos no críticos en `public/`:** `public/exenetve-pages.zip` (~3,1 MiB) y `public/facturaya-ve-github.zip` (~12,0 MiB) están dentro de `public/` como entregables de descarga para el dueño; recordar **NO subir `public/facturaya-ve-github.zip` ni `public/exenetve-pages.zip` ni `public/assets/aistudio/`** al repositorio público de GitHub (el ZIP ya los excluye al empaquetar, pero hay que vigilarlo en subidas manuales).
5. **Estrategia comercial ante el anuncio del SENIAT (10-oct-2026) y `SNAT/2026/00093`:** Cómo posicionar FacturaYa (gestión integral: inventario, compras, cuentas por cobrar, retenciones, libros, guías, contingencia + puente hacia HKA/CG) frente a la futura app oficial del SENIAT para pequeños contribuyentes y frente a la fecha límite de adecuación (~19-abr-2027).

---

## 9. SECRETOS DE PRODUCCIÓN (SOLO EN CLOUDFLARE DASHBOARD)

- **Obligatorios:** `MASTER_KEY`, `SUPER_ADMIN_EMAIL`.
- **Rotación segura:** `MASTER_KEY_ANTERIOR` *(opcional durante rotación)*.
- **Opcional / Integraciones:** `TURNSTILE_SECRET_KEY`, `WHATSAPP_CONTACTO`, `PRINCIPAL_D1_UUID`, `BREVO_API_KEY`, `RESEND_API_KEY`, `ZEPTOMAIL_API_KEY`, `BREVO_WEBHOOK_SECRET`, `RESEND_WEBHOOK_SECRET`, `ZEPTOMAIL_WEBHOOK_SECRET`, `PBKDF2_ITERACIONES`, `MAX_DESVIACION_TASA_PAGO_PCT`, `MAX_DESVIACION_TASA_MANUAL_PCT` (default `15`), `MAX_BYTES_RESPALDO_MB`, `CG_PAYLOAD_V2` (`"0"` solo para forzar legado V1), más credenciales de Cloudflare API ingresadas vía panel Súper Admin cifradas con `AES-256-GCM`.

---

## 10. GUÍA DE PREGUNTAS PARA PEDIRLE RECOMENDACIONES A CLAUDE + GEMINI

Cuando compartas este archivo con Claude (como segundo supervisor junto a Gemini), pídele que responda concretamente a estos 5 ejes:
1. **Auditoría de riesgo residual `v6.0.12`–`v6.0.14`:** Revisando el flujo de `APP_SENIAT` (ventana 24h), `guias_despacho`, `contingencia_documentos`, `retenciones_compras` en Imprenta y `CG_PAYLOAD_V2` activo por defecto, ¿ves alguna vulnerabilidad lógica, caso borde contable o inconsistencia en `24 triggers` / `33 migraciones`?
2. **Estrategia de lanzamiento de 0 → 20 → 100 clientes:** ¿Es mejor arrancar los primeros 5 clientes en `APP_SENIAT` o directo con TFHKA/CG Producción? ¿En qué momento exacto conviene activar `MODO_PLAN_FREE = "0"` (Workers Paid)?
3. **Verificación de `DB_n` con *Cloudflare Workers Builds*:** Riesgos de mantener `DB_n` fuera de `wrangler.toml` cuando Cloudflare reconstruye el Worker automáticamente desde GitHub, y mejor práctica para blindarlo.
4. **Checklist final antes de llevarlo al Contador y Abogado:** Confirmar si falta algún libro, columna, retención o cláusula legal clave bajo normativa venezolana 2026–2027.
5. **Revisión de la arquitectura Android / PWA:** Confirmar si conviene publicar primero en Google Play mediante **TWA (Trusted Web Activity)** sobre la PWA ya existente o planificar endpoints móviles dedicados en `v6.1+`.
