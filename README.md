# FacturaYa Venezuela — Plataforma de Facturación Digital SENIAT y Libros Contables

Software web de facturación digital, control administrativo, inventario, retenciones y libros contables diseñado para contribuyentes **Formales**, **Ordinarios** y **Especiales (SPE)** en la República Bolivariana de Venezuela.

Sitio oficial: **[https://facturayave.com](https://facturayave.com)**

---

## 1. Marco Normativo Fiscal Implementado (Venezuela)

El motor fiscal adapta automáticamente formularios, validaciones del servidor, comprobantes PDF y libros contables según la condición tributaria de cada empresa (`FORMAL`, `ORDINARIO` o `ESPECIAL`):

| Norma Tributaria | Alcance técnico y contable implementado |
| :--- | :--- |
| **Providencia SNAT/2011/0071** | Emisión de Facturas, Notas de Crédito (`NC`), Notas de Débito (`ND`) y Presupuestos con identificación completa del emisor y receptor, RIF, domicilio fiscal, correlativos atómicos sin saltos y leyenda obligatoria `CONTRIBUYENTE FORMAL · SIN DERECHO A CRÉDITO FISCAL` cuando aplica. |
| **Providencia SNAT/2024/000102** | Operación dual para **Sistema Digital SENIAT** e integración API con **Imprentas Digitales Autorizadas** (conectores productivos para **Corporación Gráfica / CG** y **The Factory HKA**) con idempotencia de emisión, trazabilidad de números de control y códigos QR de verificación. |
| **Providencia SNAT/2022/000013 (IGTF 3% total y parcial)** | Exclusivo para **Sujetos Pasivos Especiales (SPE)** (oculto y bloqueado en servidor para Formales y Ordinarios). Soporta **IGTF 3% total o parcial en pagos mixtos** (porción en divisas + remanente en Bolívares) en Facturas, Notas de Débito y Notas de Crédito proporcionales con tope de base disponible, registro congelado (`igtf_base_usd` / `igtf_base_bs`), relación quincenal Forma 99032 y envío dividido de `FormasPago` (`09` USD + `02` VES) a The Factory HKA. |
| **Arts. 70 y 72 del RLIVA** | **Libro de Ventas** y **Libro de Compras** (o *Relación de Ventas / Compras* para Contribuyente Formal) con **separación contable explícita de operaciones al 0% en Exentas, Exoneradas y No Sujetas**, además de bases gravadas al 8% y 16%, crédito/débito fiscal, Resumen de IVA, Alcaldía y exportación directa en PDF y Excel/CSV. |
| **Art. 128 de la Ley del BCV** | Doble expresión bimoneda con monto legal obligatorio en Bolívares (`Bs.`) a tasa oficial del Banco Central de Venezuela congelada históricamente en cada documento y pago, semáforo diario de vigencia y bloqueo fiscal en Modo Real ante tasa vencida (con soporte de feriados bancarios y *override* auditado para Administradores). |
| **Providencia SNAT/2025/000054** | Registro, control quincenal (Art. 11) e imputación en Libro de Ventas de comprobantes de **Retención de IVA (75% y 100%)** conforme a G.O. N.º 43.171. |
| **Decreto 1.808** | Registro, relación y exportación de comprobantes de **Retención de ISLR** con alícuotas configurables (1%, 2%, 3% y 5%). |

---

## 2. Reglas Contables e Invariantes de Integridad

1. **Aritmética monetaria en centavos enteros (`BigInt`):** Todos los montos en Bolívares y Dólares y las tasas BCV (`tasa_e8`, escala $10^8$) se procesan y almacenan exclusivamente como enteros exactos. Jamás se usa aritmética de punto flotante en cálculos monetarios ni en impuestos.
2. **Inmutabilidad fiscal a nivel de base de datos (Modo Real):** 16 *triggers* nativos de SQLite bloquean cualquier `UPDATE` o `DELETE` sobre documentos, renglones, impuestos, pagos, compras y movimientos de stock emitidos en Modo Real (incluyendo el congelamiento de `igtf_base_usd` e `igtf_base_bs`). Las correcciones solo proceden vía anulación justificada, Nota de Crédito o Nota de Débito.
3. **Correlativos atómicos y guardas anti-concurrencia:** Los contadores de Facturas, NC, ND, Presupuestos, Control Interno y Recibos se incrementan dentro del mismo `db.batch()` atómico de emisión, junto con verificaciones SQL que impiden devoluciones o reversiones de IGTF superiores al disponible original.
4. **Migraciones estrictamente acumulativas:** El esquema evoluciona mediante migraciones numeradas (`0001` a `0024_igtf_parcial_y_exenciones_iva`) aplicadas de forma idempotente sin alterar migraciones desplegadas previamente; los registros históricos al 0% clasifican automáticamente como `EXENTA`.
5. **Separación de inventario y gastos operativos:** Las facturas de proveedores combinan productos de Kardex (con costo promedio ponderado) y gastos operativos o servicios que alimentan el Libro de Compras sin distorsionar existencias.
6. **Aislamiento de costos y RBAC en servidor:** Roles **Súper Admin**, **Administrador**, **Supervisor**, **Cajero**, **Bodega** y **Contador** (solo lectura) validados en cada petición. `CAJERO`, `SUPERVISOR` y `BODEGA` jamás reciben costos ni ganancias desde SQL, protegidos adicionalmente por el filtro central `sinCostos()`.

---

## 3. Arquitectura Técnica (Edge Serverless Multi-Inquilino)

- **Runtime:** Cloudflare Workers con Hono v4 y TypeScript estricto (`src/index.ts`), sirviendo la aplicación web estática (`public/`) desde Cloudflare Assets sin consumo innecesario del Worker.
- **Base de datos:** Cloudflare D1 (SQLite distribuido) con aislamiento por empresa mediante bases D1 dedicadas o espacios prefijados administrados, diagnóstico automático de salud (`src/salud-bd.ts`) y verificación de integridad centavo a centavo.
- **Respaldos y archivo fiscal en Cloudflare R2:**
  - Exportación en *streaming* comprimido (`.json.gz` vía `CompressionStream("gzip")`), paginación *keyset*, subida multipart y firma criptográfica **`hmac:v2`** (SHA-256 *streaming*) sin cargar bases completas en memoria.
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
| `0 6 * * *` | **2:00 AM** | Inicio de mantenimiento nocturno: salud y migración de inquilinos, respaldos R2 `.json.gz`, archivado >12 meses, cierre mensual por correo (días 1–5) y facturación de suscripciones (día 1). |
| `15,30,45 6 * * *` | **2:15 / 2:30 / 2:45 AM** | Lotes adicionales con **rotación circular multi-día** (retoma desde puntero persistido; alerta crítica si alguna empresa supera 2 días sin respaldo R2). |
| `0 12,17,22 * * *` | **8:00 AM / 1:00 PM / 6:00 PM** | **Silencio diurno (6:00 AM – 9:00 PM VET):** consulta únicamente la tasa BCV oficial global y limpia entornos `DB_DEMO` expirados. |

---

## 5. Configuración de Secretos y Despliegue

> **Seguridad:** Ninguna clave privada, token ni contraseña forma parte de este repositorio. Todas las credenciales se configuran exclusivamente en **Cloudflare Dashboard → Workers → Variables and Secrets** (o mediante `wrangler secret put`).

Consulta `.env.example` para ver el listado de variables de entorno admitidas (sin valores reales):
- Requeridos en producción: `MASTER_KEY` y `SUPER_ADMIN_EMAIL`.
- Opcionales según integraciones activas: claves de proveedores de correo y sus secretos de webhook, `TURNSTILE_SECRET_KEY` y `WHATSAPP_CONTACTO`.

---

## 6. Pruebas Automatizadas (95 pruebas)

El repositorio cuenta con **95 pruebas unitarias y de integración** en `tests/` ejecutables con:

```bash
npm ci
npm run tipos
npm test
```

Cobertura verificada:
- Precisión en centavos enteros (`public/dinero.js`) y reglas fiscales (`src/reglas-fiscales.ts`).
- IGTF parcial (SNAT/2022/000013), inmutabilidad D1, informe IGTF, NC proporcional y división `FormasPago` en TFHKA.
- Separación fiscal IVA 0% (`EXENTA`, `EXONERADA`, `NO_SUJETA`) en Catálogo, Facturación, Compras, Libro de Ventas, Libro de Compras, Resumen IVA, cierre mensual CSV, compatibilidad histórica e Imprentas Digitales (CG y TFHKA).
- RBAC de costos, tasa BCV oficial + guardia anti-anomalías + bloqueo de tasa vencida, escala multi-inquilino (130+ empresas), respaldos R2 *streaming* `.json.gz`, failover de correo, CSRF, PBKDF2 *pepper* y 2FA TOTP.
