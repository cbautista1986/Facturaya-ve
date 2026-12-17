# CONTEXTO TÉCNICO MAESTRO — ECOSISTEMA EXENET & FACTURAYA VENEZUELA (`v6.0.4`)

> **Propósito de este documento:** Entregar a cualquier arquitecto de software o asistente de IA (Claude, Gemini, ChatGPT, Cursor, etc.) el contexto **completo, exacto y cronológico** desde el día 1 hasta el estado actual de producción (`v6.0.4` + web corporativa **EXENET**), con todas las decisiones de negocio, arquitectura, reglas fiscales inquebrantables, historial de cambios, despliegue y errores ya resueltos.

---

## 1. Resumen Ejecutivo del Ecosistema

El proyecto comprende **dos activos web independientes pero comercialmente enlazados**, propiedad de **Cristian Bautista Meier** (Venezuela):

| Proyecto | Dominio en Producción | Repositorio / Origen | Función |
| :--- | :--- | :--- | :--- |
| **FacturaYa Venezuela** | `https://facturayave.com` | `https://github.com/cbautista1986/Facturaya-ve` *(Público, 130 archivos, `v6.0.4`)* | Plataforma SaaS multi-inquilino de facturación digital SENIAT, inventario, compras, retenciones IVA/ISLR y libros contables. |
| **EXENET Venezuela** | `https://exenetve.facturayave.com` | Carpeta independiente `exenetve-site/` → empaquetada en `exenetve-pages.zip` (Cloudflare Workers & Pages Static Assets) | Web corporativa de servicios de infraestructura TI (redes Wi-Fi/VLANs/POS, soporte Windows/macOS, ciberseguridad/backups/VPN/Azure AD, CCTV IP) que además dirige prospectos hacia FacturaYa. |

### Cómo se retroalimentan ambos sitios (tráfico cruzado sin perder foco)
1. **Desde `exenetve.facturayave.com` → `facturayave.com`:**
   - EXENET presenta a FacturaYa Venezuela como su plataforma propia de facturación digital SENIAT (sección `#facturaya` + enlaces en hero y footer) y ofrece contacto directo por WhatsApp (`+58 414-226-5423`, `https://wa.me/584142265423`).
2. **Desde `facturayave.com` → `exenetve.facturayave.com`:**
   - En la portada pública de FacturaYa (`public/app.js`, entre la banda CTA `#contacto` y el formulario de login `#acceso-empresa`) existe la sección ejecutiva `#ecosistema-exenet` (*"Respaldado por EXENET · Soluciones de Infraestructura e Ingeniería TI"*), que presenta los 4 pilares de servicio corporativo y enlaza exclusivamente a `https://exenetve.facturayave.com` — **sin quitar protagonismo a FacturaYa ni exponer teléfonos personales en el repositorio de FacturaYa**.

---

## 2. Estado Actual Verificado (Producción & GitHub)

- **FacturaYa Venezuela (`https://facturayave.com`):**
  - Responde `HTTP/2 200` y `/api/estado` responde `HTTP 200` en Cloudflare Workers.
  - Versión: **`6.0.4`** (`package.json` y `package-lock.json` sincronizados).
  - Último commit en `main`: **`dfbe1ff`** (`Remove generated media artifacts`) precedido por **`c3da7ed`** (`Add EXENET ecosystem section`) y **`50f9198`** (`Add password visibility and update tooling`).
  - **GitHub Actions (`CI — FacturaYa Venezuela`):** Verde (`success`) en Node 22:
    - `node --check public/*.js` → **PASS**
    - `npx tsc --noEmit` → **PASS**
    - `npx tsx --test tests/*.test.ts` → **146 PASS / 0 FAIL / 3 SKIPPED** (`149` tests en `36` suites `.test.ts` + `tests/d1.ts`)
    - `npx wrangler deploy --dry-run` → **PASS**
  - **Estado del repositorio GitHub (`cbautista1986/Facturaya-ve`):**
    - Visibilidad: **Público** (decisión explícita del dueño).
    - Estructura exacta: **130 archivos totales**, `0` archivos de `.aistudio/`, `0` archivos temporales o sobrantes, **0 secretos** en el código (todos viven en Cloudflare *Variables and Secrets*).
- **EXENET Corporativo (`https://exenetve.facturayave.com`):**
  - Responde `HTTP/2 200` desde Cloudflare Static Assets.
  - Sitio estático puro (HTML5 + CSS3 + JS mínimo para menú móvil), con cabecera de seguridad estricta (`_headers` con HSTS, CSP, `X-Frame-Options: DENY`), modo claro/oscuro automático, 5 fotografías reales en `img/` y logo oficial `logo-exenet.png`.

---

## 3. Cronología Completa de lo Construido y Corregido en Esta Etapa

### Fase A — Construcción de la Web Corporativa EXENET (`exenetve.facturayave.com`)
1. **Arquitectura separada:** Se creó el sitio completamente desacoplado de FacturaYa dentro de `exenetve-site/` (8 archivos en total + subcarpeta `img/`), empaquetado en `public/exenetve-pages.zip` (~3,2 MB) para alojarlo gratis en Cloudflare Workers/Pages Static Assets bajo el subdominio `exenetve.facturayave.com`, sin tocar el Worker ni las bases D1 de FacturaYa.
2. **Identidad y diseño:**
   - Paleta oficial EXENET: Petróleo oscuro `#04161E` / `#06202B`, Azul corporativo `#0077B6`, Cyan circuito `#28C8F6` (acento en dark mode), Verde WhatsApp `#15803D`.
   - Tipografía: `Plus Jakarta Sans` (títulos) + `DM Sans` (lectura).
   - Modo oscuro nativo vía `prefers-color-scheme: dark` (sin librerías ni trackers).
3. **Iteración de UX tras revisión en vivo del usuario:**
   - Se eliminó una tarjeta duplicada de FacturaYa en el pie/bloque inferior.
   - Se eliminó un botón blanco innecesario de "Copiar" y un formulario/preparador de mensajes de WhatsApp considerado poco útil.
   - Se enriqueció la página con fotografía real de infraestructura (`hero-infra.jpg`, `redes-pos.jpg`, `ciberseguridad.jpg`, `cctv-soporte.jpg`, `facturaya-pos.jpg`), banda de métricas (`Factor EXENET`: 10+ años, CompTIA A+, >90% SLA), 4 bloques de servicios, spotlight de FacturaYa, sección de **Sectores** atendidos, **Metodología ITIL/ISO**, **Preguntas frecuentes** y botón flotante + CTAs directos a WhatsApp (`https://wa.me/584142265423`).
4. **Despliegue en Cloudflare:** Se guió paso a paso la subida del ZIP mediante **Cloudflare Workers & Pages → Upload assets** y la vinculación del dominio personalizado `exenetve.facturayave.com` (CNAME/Custom Domain automático en la zona `facturayave.com`).

### Fase B — Diagnóstico de Login y Despliegue Fallido en FacturaYa
1. **Problema reportado en FacturaYa (Android Chrome):** Al intentar iniciar sesión tras recibir una clave temporal o cambiar clave, el navegador mostraba error aunque el usuario escribiera los datos correctos.
   - **Causa raíz:** Android Chrome rellenaba o insertaba espacios/caracteres en campos sin botón de visibilidad, y en el modal de cambio forzado de contraseña el navegador aplicaba autocompletado de contraseña guardada sobre el campo de clave temporal.
   - **Solución implementada:**
     - En `public/comun.js` y `public/estilos.css`: se añadió botón accesible **`👁️ / 🙈`** (`data-ver-clave` / `.btn-ver-clave`) en **todos** los campos `password` generados con `campo()` (login, cambio de contraseña, creación de usuario, instalador inicial, modal de clave forzada).
     - En `public/usuarios.js`: el campo de clave temporal en el cambio forzado usa `autocomplete="one-time-code"` + `autocapitalize="characters"` y ejecuta `.trim()` sobre `actual` antes de enviarlo al backend.
2. **Fallo del commit `ac8b8fd` en GitHub Actions:**
   - **Causa raíz:** El ZIP anterior había incluido el `package.json` del entorno preview (que contiene React/Express/Vite para el servidor de vista previa) junto con el `package-lock.json` de producción (`sistema-facturacion-ve`), haciendo fallar `npm ci`. Además arrastraba carpetas internas de preview (`.aistudio/`).
   - **Solución definitiva:** Se fijó la regla estricta de empaquetado de `facturaya-ve-github.zip` (ver Sección 7) inyectando el `package.json` y `tsconfig.json` exactos de producción sincronizados con `package-lock.json` y excluyendo todo archivo de preview. Validado en vivo desde el commit `50f9198` (GitHub CI + Cloudflare Workers Builds en verde).

### Fase C — Armonización Visual EXENET + Bloque Corporativo en FacturaYa
1. **Paleta armonizada (`public/estilos.css`):**
   - Se actualizó el color primario de acción de FacturaYa a la marca EXENET (`--azul: #0077B6`, `--azul-acento: #28C8F6` en modo oscuro, fondos `--fondo: #0B1620`, `--tarjeta: #13222E`), manteniendo **100% intactos** los colores semánticos funcionales de la app (`--verde: #1E8E3E` pagos/ganancia, `--morado: #7627BB` servicios, `--ambar: #E37400` pendientes, `--rojo: #D93025` alertas/anulados).
2. **Bloque Corporativo EXENET en Portada (`public/app.js` + `public/estilos.css`):**
   - Ubicado como `<section class="portada-exenet" id="ecosistema-exenet">` entre `#contacto` (CTA comercial principal de FacturaYa) y `#acceso-empresa` (login de empresas).
   - Estructura responsive 1 → 2 → 4 columnas (`.portada-exenet-grid`) con soporte claro/oscuro, 4 tarjetas de servicio (`01 Redes y conectividad comercial`, `02 Soporte especializado`, `03 Ciberseguridad y continuidad`, `04 Seguridad electrónica IP`), sello corporativo (`EXENET Venezuela · 10+ años · CompTIA A+ · >90% SLA`) y CTA `Conocer servicios de EXENET →` apuntando a `https://exenetve.facturayave.com`.
   - Verificado en navegador real (Desktop claro 1440×900, Desktop oscuro 1440×900 y Móvil 390×844) sin desbordes ni errores de consola.

### Fase D — Limpieza y Auditoría del Repositorio GitHub
1. Al revisar `https://github.com/cbautista1986/Facturaya-ve` se detectaron 11 archivos temporales dentro de `.aistudio/artifacts/...`.
2. El usuario eliminó `.aistudio/` en el commit **`dfbe1ff`** (`Remove generated media artifacts`), dejando exactamente los **130 archivos legítimos** de producción.
3. **Auditoría sobre "huellas de IA" en el código:**
   - No existe ninguna mención a IA/modelos/prompts ni en el código ni en los textos públicos.
   - Técnicamente el código tiene nivel de ingeniería senior (enteros `BigInt`, 18 triggers, AES-256-GCM, TOTP, streaming R2).
   - Solo quedan 4 detalles puramente estilísticos (no urgentes y opcionales si alguna vez se audita el código fuente): (a) etiquetas de versión/sección en ~215 comentarios internos (`// v5.7 (3.2): ...`), (b) archivos de test nombrados por versión (`v5-6-*.test.ts`), (c) tono enciclopédico del `README.md`, y (d) uso frecuente de emojis (`✅`, `⚠️`, `🔒`, `🚀`) en avisos UI.

---

## 4. Arquitectura Técnica de FacturaYa Venezuela (`v6.0.4`)

### 4.1 Stack Tecnológico (Edge Serverless sin Build de Frontend)
| Capa | Tecnología | Detalles clave |
| :--- | :--- | :--- |
| **Backend / API** | **TypeScript + Hono v4** (`hono ^4.13.13`) | Cloudflare Workers (`compatibility_date = "2025-10-20"`), `[placement] mode = "smart"` para correr junto a D1. |
| **Base de Datos** | **Cloudflare D1** (SQLite distribuido) | `DB` (`facturacion_ve_db`), `DB_DEMO` (`facturaya_demo_db`) aislada y efímera, más bases dedicadas por cliente creadas con `primary_location_hint: "enam"`. |
| **Almacenamiento** | **Cloudflare R2** (`RESPALDOS_R2` → `facturaya-respaldos`) | Respaldos `.json.gz` en *streaming* multipart con firma `hmac:v2`, retención diaria 30 días y archivo fiscal mensual a 10 años. |
| **Frontend SPA + PWA** | **JS nativo (ES Modules)** + HTML5 + CSS3 | Servido gratis por Cloudflare Assets (`public/`, `run_worker_first = ["/api/*"]`). `pdf-lib.min.js` local en `public/vendor/`, Service Worker `public/sw.js` (*Network-First*, nunca cachea `/api/*`). |
| **Imprentas Digitales** | **The Factory HKA** + **CG La Imprenta Digital** | Conectores API certificados + modalidad **Sistema Digital SENIAT** (`APP_SENIAT`). |
| **Correo Transaccional** | **Brevo → Resend → Zoho ZeptoMail** | Failover automático, cuotas diarias UTC, *circuit breakers*, `Message-ID` RFC 5322, `Idempotency-Key` y webhooks autenticados. |
| **Seguridad Edge** | Turnstile + CSP estricta + HSTS + 2FA TOTP | AES-256-GCM (con rotación `MASTER_KEY_ANTERIOR`), PBKDF2-SHA256 + *pepper* HMAC (`pbkdf2p$`), CSRF por `Origin`/`Sec-Fetch-Site`. |
| **Pruebas y CI** | `node:test` + `tsx` + `tsc --noEmit` + GitHub Actions | Node 22, SQLite en memoria (`tests/d1.ts`), verificación `node --check public/*.js`, 146 pruebas en verde y `wrangler deploy --dry-run`. |

### 4.2 Modo Plan Free vs Workers Paid (`MODO_PLAN_FREE` en `wrangler.toml`)
- **`MODO_PLAN_FREE = "1"` (activo actualmente):** optimizado para operar dentro de Cloudflare Workers Free (10 ms CPU / 50 lecturas D1 por invocación):
  - Cron nocturno `*/2 6-7 * * *` (**2:00 – 3:58 AM VET**, 60 turnos/noche de 2 min) protegido por candado exclusivo atómico (TTL 90 s) y cursor persistente por fases: `EMPRESAS` (1 empresa/turno) → `COBRO_SAAS` (días 1–3, hasta 2/turno, **sin** suspensión automática) → `PROMOCION_MENSUAL` R2 (hasta 8/turno con 0 lecturas D1) → `CIERRE` (poda R2 + correo resumen). Al completar el día, los turnos sobrantes salen en <5 ms.
  - Cron diurno `0 12,17,22 * * *` (**8:00 AM / 1:00 PM / 6:00 PM VET**): solo actualiza tasa BCV oficial global y limpia demos expiradas. Prohibido correr mantenimiento pesado entre 6:00 AM y 9:00 PM VET.
- **`MODO_PLAN_FREE = "0"` (Workers Paid):** habilita lotes de 25 empresas y cobros SaaS de hasta 40/turno encadenados.

---

## 5. Reglas Contables, Fiscales y Técnicas INQUEBRANTABLES

> **CONTRATO OBLIGATORIO PARA CUALQUIER IA:** Violar cualquiera de estas reglas rompe el cumplimiento tributario en Venezuela o la integridad del repositorio.

1. **Aritmética Monetaria en Enteros Exactos (`BigInt` / Centavos):**
   - Montos USD y Bs en **centavos enteros** (`$15,00 = 1500`).
   - Tasas BCV en escala $10^8$ (`tasa_e8`, ej. `43,1234 = 4312340000`).
   - Cantidades en milésimas (`cantidad_milli`, `1 = 1000`). Alícuotas en centésimas (`16% = 1600`, `3% = 300`).
   - **Prohibido usar punto flotante** en dinero, impuestos, prorrata o sustraendos (`tests/v5-9-optimizacion-y-proteccion.test.ts` audita todo `src/` estáticamente).
2. **Inmutabilidad Fiscal en Modo Real (18 Triggers SQLite):**
   - Documentos, renglones, impuestos, pagos, compras, movimientos de stock y retenciones emitidos en `modo = 'REAL'` **jamás se editan ni borran**. Solo proceden anulación justificada, `NC` o `ND`.
3. **Correlativos Atómicos Sin Saltos:**
   - Contadores de Facturas, NC, ND, Presupuestos, Control Interno, Recibos y Retenciones (`AAAAMMSSSSSSSS`) se incrementan dentro del mismo `db.batch()` atómico. Jamás se reutilizan anulados.
4. **Migraciones Estrictamente Acumulativas (Append-Only):**
   - **Jamás modificar migraciones `0001` a `0029`**. Cualquier cambio de esquema requiere una nueva migración (`0030_...`) al final de `src/migraciones.ts` con valores por defecto retrocompatibles.
5. **RBAC y Aislamiento de Costos en Servidor (`src/permisos.ts`):**
   - Roles: `SUPER_ADMIN`, `ADMIN`, `SUPERVISOR`, `CAJERO`, `BODEGA`, `CONTADOR`.
   - `CAJERO` y `SUPERVISOR` jamás reciben costos ni ganancias (ni en SQL ni en JSON gracias a `sinCostos()`). `CONTADOR` es estrictamente solo lectura.
6. **NO TOCAR el conector de CG La Imprenta Digital sin motivo explícito:**
   - `src/imprenta-cg.ts` y `src/imprenta-cg-payloads.ts` ya superaron certificación en vivo en Calidad (13/13 OK). Preservar intactos. *(TFHKA `src/imprenta-tfhka*.ts` también certificado 21/21 en Demo).*
7. **Cero Secretos o Datos Personales Reales en el Repo Público de FacturaYa:**
   - Nunca hardcodear API keys, contraseñas, teléfonos personales ni RIFs reales en `src/`, `tests/`, `public/` o `wrangler.toml`. Todo secreto va en Cloudflare *Variables and Secrets*.

---

## 6. Marco Normativo Tributario Venezolano Implementado

Soporta los 3 regímenes de `perfil_emisor.tipo_contribuyente`: **`FORMAL`** (exento Art. 8 LIVA, leyenda legal), **`ORDINARIO`** (IVA 16%/8%/31%/0%) y **`ESPECIAL` / SPE** (IVA + IGTF 3% + Agente Retención IVA/ISLR).

- **SNAT/2026/00093** *(Gaceta 43.484 · 21-oct-2026)*: Libre elección Imprenta Digital / Sistema Digital SENIAT / Máquina Fiscal, hora exacta VET en vistas y PDFs, parámetro `providencia_facturacion_vigente` (migración `0029`).
- **SNAT/2024/000102**: Conectores HKA y CG, N.º Control, QR legal, candado de entrega en `REAL` hasta sellar `control_fiscal`, distinción `[EXONERADA]` / `[NO SUJETA]` manteniendo código `E`.
- **SNAT/2011/0071**: Facturas, NC, ND, presupuestos y leyenda Contribuyente Formal.
- **SNAT/2022/000013 (IGTF 3%)**: Exclusivo SPE. Soporta IGTF 3% total o parcial en pagos mixtos (`igtf_base_usd`, `igtf_base_bs`), NC proporcional con tope SQL anti-exceso, Forma 99032 y división `FormasPago` (`09` USD + `02` VES) en TFHKA.
- **Art. 128 Ley BCV**: Expresión dual obligatoria (Bs + USD) con tasa congelada, prioridad `bcv.org.ve`, cross-check (>0.5%), guardia anti-anomalía (>15%), feriados bancarios, bloqueo HTTP `409` en `REAL` si la tasa venció y guardia de desviación en pagos Bs (`MAX_DESVIACION_TASA_PAGO_PCT`, default 5%).
- **Arts. 70/72 RLIVA · Arts. 27, 34, 61 LIVA**: Alícuotas `0%/8%/16%/31%`, separación 0% (Exenta/Exonerada/No Sujeta), Libro de Ventas, Libro de Compras (NC/ND proveedor, crédito `TOTAL` / `PRORRATA` Art. 34 / `SIN_DERECHO`, Planilla DUA), Resumen IVA, Alcaldía, PDF y CSV/Excel.
- **SNAT/2025/000054 (Retención IVA)**: Agente 75%/100%, correlativo `AAAAMMSSSSSSSS`, bloqueo quincena cerrada, comprobante PDF y **TXT oficial SENIAT (16 columnas tabuladas con expansión multi-alícuota)**.
- **Decreto 1.808 · SNAT/2025/000048 (ISLR y UT)**: Catálogo de 16 conceptos Decreto 1.808, Unidad Tributaria configurable sembrada en **Bs. 43,00** desde `2025-06-02` (Gaceta 43.140), cálculo exacto del sustraendo PN en `BigInt`, comprobante PDF y **XML oficial SENIAT**.

---

## 7. Inventario Exacto de Archivos (130 en GitHub + Sitio EXENET)

### 7.1 FacturaYa en GitHub (`cbautista1986/Facturaya-ve` — Exactamente 130 archivos)
- **Raíz (7):** `.env.example`, `.gitignore`, `README.md`, `package.json`, `package-lock.json`, `tsconfig.json`, `wrangler.toml`
- **CI (1):** `.github/workflows/ci.yml`
- **Backend `src/` (41 módulos en GitHub — excluye `src/d1.ts` que es solo local/tests):**
  - Núcleo (`27`): `cifrado.ts`, `cloudflare-api.ts`, `comun.ts`, `correo-plataforma.ts`, `correo.ts`, `demo.ts`, `env.d.ts`, `imprenta-cg-payloads.ts` *(NO TOCAR)*, `imprenta-cg.ts` *(NO TOCAR)*, `imprenta-tfhka-payloads.ts`, `imprenta-tfhka.ts`, `index.ts`, `inquilinos.ts`, `mantenimiento.ts`, `migraciones.ts` *(29 migraciones + 18 triggers)*, `permisos.ts`, `recifrado.ts`, `regimen.ts`, `reglas-fiscales.ts`, `respaldos-r2.ts`, `salud-bd.ts`, `seguridad-red.ts`, `seguridad.ts`, `stock.ts`, `suscripciones.ts`, `tasa-bcv.ts`, `totp.ts`.
  - Routers `src/rutas/` (`14`): `catalogo.ts`, `clientes.ts`, `compras.ts`, `correos.ts`, `demo.ts`, `documentos.ts`, `existencias.ts`, `informes.ts`, `inquilinos.ts`, `pagos.ts`, `proveedores.ts`, `restaurar.ts`, `sistema.ts`, `usuarios.ts`.
- **Frontend `public/` (44 archivos de producción):**
  - Estáticos/PWA/Legal (`24`): `index.html`, `terminos.html`, `privacidad.html`, `estilos.css`, `_headers`, `manifest.webmanifest`, `robots.txt`, `sitemap.xml`, `logo-oficial.png`, `favicon-32x32.png`, `favicon.ico`, `favicon.svg`, `apple-touch-icon.png`, `pwa-192x192.png`, `pwa-512x512.png`, `pwa-maskable-512x512.png`, `og-facturaya.png`, `og-facturaya.svg`, `img/home-*.jpg` (`4` fotos), `vendor/pdf-lib.min.js`, `vendor/LEEME.txt`.
  - JavaScript (`20` — `19` módulos ES + Service Worker `sw.js`): `app.js`, `catalogo.js`, `clientes.js`, `compras.js`, `comun.js`, `correos.js`, `dinero.js`, `factura.js`, `informe-tabla.js`, `informes.js`, `inquilinos.js`, `medio.js`, `pagos.js`, `pdf.js`, `pwa.js`, `qr.js`, `restaurar-nucleo.js`, `restaurar.js`, `sw.js`, `usuarios.js`.
- **Pruebas `tests/` (37 archivos):** `d1.ts` + 36 suites `*.test.ts` (146 pass, 0 fail, 3 skipped).
- **Total verificado en GitHub (`7 + 1 + 41 + 44 + 37`):** **130 archivos exactos**.

### 7.2 Base de Datos D1 (44 Tablas, 18 Triggers, 29 Migraciones)
- **Tablas por Inquilino (`28`):** `_migraciones`, `ajustes`, `auditoria`, `catalogo`, `clientes`, `compra_impuestos`, `compras`, `contadores`, `correo_envios`, `documento_impuestos`, `documento_renglones`, `documentos`, `emisor_logos`, `imprenta_envios`, `imprenta_plan_recargas`, `integraciones`, `intentos_login`, `medio_historial`, `metodos_cobro`, `movimientos_stock`, `pagos`, `parametros_fiscales`, `perfil_emisor`, `proveedores`, `retenciones_compras`, `sesiones`, `usuarios`, `verificaciones`.
- **Tablas Globales de Plataforma en D1 Principal (`16`):** `_mt_cobros_saas`, `_mt_correos_alertas`, `_mt_correos_bloqueos`, `_mt_correos_circuito`, `_mt_correos_indice`, `_mt_correos_limites`, `_mt_correos_uso`, `_mt_demo_estado`, `_mt_directorio`, `_mt_inquilinos`, `_mt_llave_plataforma`, `_mt_mantenimiento_estado`, `_mt_mantenimiento_logs`, `_mt_rate_limit`, `_mt_super_vista`, `_mt_tasa_bcv_global`.
- **Los 18 Triggers de Inmutabilidad (Modo Real):** `doc_no_borrar`, `doc_inmutable`, `documento_renglones_{insert,update,delete}_emitido`, `documento_impuestos_{insert,update,delete}_emitido`, `pago_no_borrar`, `pago_inmutable`, `compra_no_borrar`, `compra_inmutable`, `compra_impuestos_no_borrar`, `compra_impuestos_no_cambiar`, `mov_no_borrar`, `mov_no_cambiar`, `retencion_compra_no_borrar`, `retencion_compra_inmutable`.
- **Las 29 Migraciones (`src/migraciones.ts`):** `0001_base` hasta `0029_snat_2026_00093_y_ut_v5_11` (append-only, idempotentes).

### 7.3 Sitio Corporativo EXENET (`exenetve-site/` → `exenetve-pages.zip`)
- `index.html`, `styles.css`, `app.js`, `_headers`, `robots.txt`, `sitemap.xml`, `logo-exenet.png`
- `img/`: `hero-infra.jpg`, `redes-pos.jpg`, `ciberseguridad.jpg`, `cctv-soporte.jpg`, `facturaya-pos.jpg`

---

## 8. Reglas Críticas de Empaquetado y Despliegue (Evitar Errores Previos)

### Al actualizar **FacturaYa Venezuela** (`facturaya-ve-github.zip` → GitHub Desktop → Cloudflare Workers)
1. **NUNCA** incluir en el ZIP archivos exclusivos del entorno AI Studio preview:
   - Excluir: `.aistudio/`, `server.ts`, `src/d1.ts`, `metadata.json`, `bun.lock`, `exenetve-site/`, `public/assets/`, `public/*.zip`, `CONTEXTO_MAESTRO_EXENET_FACTURAYA.md`, `node_modules/`, `.playwright-cli/`, `dist/`.
2. **SIEMPRE** inyectar en el ZIP el **`package.json` de producción** (`"name": "sistema-facturacion-ve"`, `"version": "6.0.4"`, con `hono`, `@hono/node-server`, `@types/node`, `tsx`, `typescript`) y el **`tsconfig.json` de producción** (`"include": ["src"]`), exactamente sincronizados con `package-lock.json` para que `npm ci` pase en GitHub Actions y Cloudflare Workers Builds.
3. Antes de entregar cualquier ZIP de FacturaYa, validarlo en carpeta limpia `/tmp/...` con:
   ```bash
   npm ci --no-audit --no-fund
   for f in public/*.js; do node --check "$f"; done
   npx tsc --noEmit
   npx tsx --test tests/*.test.ts
   ```
4. **Flujo del usuario al descomprimir en PC:** Cuando se eliminen carpetas/archivos, recordarle borrarlos manualmente en su carpeta local (o reemplazar sin mezclar carpetas viejas) antes de hacer commit & push en GitHub Desktop.

### Al actualizar **EXENET Corporativo** (`exenetve-pages.zip` → Cloudflare Workers & Pages)
1. Empaquetar únicamente el contenido de `exenetve-site/` (de modo que `index.html` quede en la **raíz del ZIP**, no dentro de una subcarpeta).
2. El usuario sube el ZIP en **Cloudflare Dashboard → Workers & Pages → proyecto `exenetve` → Deployments / Create deployment (Upload assets)**; el subdominio `https://exenetve.facturayave.com` se actualiza sin tocar `facturayave.com`.
