#!/usr/bin/env python3
"""
Batería E2E local contra Cloudflare Wrangler (`npx wrangler dev --local`) para FacturaYa Venezuela.

⚠️ ADVERTENCIA CRÍTICA DE SEGURIDAD:
   NO ejecutar este script contra producción (`https://facturayave.com`).
   Este script crea datos sintéticos de prueba (empresa, usuarios, facturas, pagos, contingencias
   y guías) y bloquea explícitamente cualquier `--base-url` que no apunte a `127.0.0.1` o `localhost`.

Uso recomendado (con `.dev.vars` local sin Turnstile):
   npx wrangler dev --local --port 8787
   python3 scripts/prueba_e2e_workerd_facturaya.py --base-url http://127.0.0.1:8787
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import http.cookiejar
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request


HOST_LOCALES = {"127.0.0.1", "localhost", "::1"}
EMAIL_SUPER = "super-e2e@ejemplo.invalid"
CLAVE_SUPER = "ClaveSuperE2E!2026"
EMAIL_SUP = "sup-e2e@ejemplo.invalid"
CLAVE_EMP = "ClaveEmpleadoE2E!2026"
EMAIL_CAJ = "caj-e2e@ejemplo.invalid"
EMAIL_CONT = "cont-e2e@ejemplo.invalid"
EMAIL_BOD = "bod-e2e@ejemplo.invalid"


def hoy_vet() -> str:
    return (datetime.now(timezone.utc) - timedelta(hours=4)).strftime("%Y-%m-%d")


class SesionHttp:
    def __init__(self, base_url: str) -> None:
        self.base_url = base_url.rstrip("/")
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def request(
        self,
        method: str,
        path: str,
        body: object | None = None,
        headers: dict[str, str] | None = None,
        raw_body: bytes | None = None,
    ) -> tuple[int, dict[str, str], bytes]:
        url = f"{self.base_url}{path}"
        hdrs = {
            "Origin": self.base_url,
            "Sec-Fetch-Site": "same-origin",
            "User-Agent": "FacturaYa-E2E-Workerd/1.0",
        }
        data: bytes | None = raw_body
        if body is not None:
            hdrs["Content-Type"] = "application/json"
            data = json.dumps(body).encode("utf-8")
        if headers:
            hdrs.update(headers)
        req = urllib.request.Request(url, data=data, headers=hdrs, method=method.upper())
        try:
            with self.opener.open(req, timeout=15) as resp:
                return resp.status, {k.lower(): v for k, v in resp.headers.items()}, resp.read()
        except urllib.error.HTTPError as err:
            return err.code, {k.lower(): v for k, v in err.headers.items()}, err.read()

    def json(
        self,
        method: str,
        path: str,
        body: object | None = None,
        headers: dict[str, str] | None = None,
    ) -> tuple[int, dict[str, str], dict]:
        st, hdrs, raw = self.request(method, path, body=body, headers=headers)
        try:
            parsed = json.loads(raw.decode("utf-8"))
        except Exception:
            parsed = {"_raw": raw.decode("utf-8", errors="replace")}
        return st, hdrs, parsed if isinstance(parsed, dict) else {"_data": parsed}


class Verificador:
    def __init__(self) -> None:
        self.ok = 0
        self.fail = 0

    def check(self, nombre: str, condicion: bool, detalle: str = "") -> bool:
        if condicion:
            self.ok += 1
            print(f"  [OK]   {nombre}")
            return True
        self.fail += 1
        print(f"  [FAIL] {nombre}" + (f" -> {detalle}" if detalle else ""))
        return False


def validar_url_local(base_url: str) -> str:
    parsed = urllib.parse.urlparse(base_url)
    host = (parsed.hostname or "").lower()
    if parsed.scheme not in {"http", "https"} or host not in HOST_LOCALES:
        print(
            f"❌ BLOQUEADO POR SEGURIDAD: '{base_url}' no es un entorno local ({sorted(HOST_LOCALES)}).\n"
            "   Este script NUNCA debe ejecutarse contra producción ni servidores remotos.",
            file=sys.stderr,
        )
        sys.exit(2)
    return base_url.rstrip("/")


def main() -> int:
    parser = argparse.ArgumentParser(description="Pruebas E2E locales en workerd para FacturaYa Venezuela")
    parser.add_argument("--base-url", default="http://127.0.0.1:8787", help="URL local de wrangler dev (solo localhost/127.0.0.1)")
    parser.add_argument("--super-email", default=EMAIL_SUPER, help="Correo del Súper Admin (debe coincidir con SUPER_ADMIN_EMAIL en .dev.vars)")
    parser.add_argument("--super-clave", default=CLAVE_SUPER, help="Contraseña de prueba para instalar o iniciar sesión")
    parser.add_argument("--omitir-paralelo", action="store_true", help="Omite la ráfaga de 15 emisiones concurrentes")
    args = parser.parse_args()

    base_url = validar_url_local(args.base_url)
    v = Verificador()
    s_super = SesionHttp(base_url)
    hoy = hoy_vet()

    print(f"▶ Ejecutando batería E2E local contra {base_url} ...")

    # 1. Activos públicos y cabeceras
    for ruta in ["/", "/manual.html", "/Manual-FacturaYa-VE.pdf", "/terminos.html", "/privacidad.html", "/sw.js", "/manifest.webmanifest"]:
        st, hdrs, raw = s_super.request("GET", ruta)
        v.check(f"Asset público {ruta}", st == 200 and len(raw) > 50, f"status={st}, len={len(raw)}")

    # 2. Seguridad básica (sin sesión, rutas de escáner, CSRF, body grande, JSON inválido)
    st, hdrs, _ = SesionHttp(base_url).json("GET", "/api/documentos")
    v.check("Sin sesión -> 401", st == 401, f"status={st}")
    v.check(
        "Cabeceras de seguridad presentes",
        "nosniff" in hdrs.get("x-content-type-options", "").lower() and "no-store" in hdrs.get("cache-control", "").lower(),
        f"headers={hdrs}",
    )

    for probe in ["/.env", "/.git/config", "/wp-login.php"]:
        st, _, raw = SesionHttp(base_url).request("GET", probe)
        txt = raw.decode("utf-8", errors="ignore")
        v.check(f"Sonda estática segura {probe}", "MASTER_KEY=" not in txt and "[core]" not in txt, f"status={st}")

    st, _, _ = SesionHttp(base_url).json(
        "POST",
        "/api/login",
        {"email": args.super_email, "clave": args.super_clave},
        headers={"Origin": "https://atacante.ejemplo.invalid", "Sec-Fetch-Site": "cross-site"},
    )
    v.check("CSRF origen ajeno -> 403", st == 403, f"status={st}")

    st, _, _ = s_super.request("POST", "/api/login", raw_body=b"{json_roto", headers={"Content-Type": "application/json"})
    v.check("JSON inválido rechazado", st in (400, 401), f"status={st}")

    big_payload = b'{"x":"' + (b"a" * (3 * 1024 * 1024)) + b'"}'
    st, _, _ = s_super.request("POST", "/api/login", raw_body=big_payload, headers={"Content-Type": "application/json"})
    v.check("Payload >3 MB -> 413", st == 413, f"status={st}")

    # 3. Instalar o iniciar sesión
    st, _, est = s_super.json("GET", "/api/estado")
    v.check("GET /api/estado disponible", st == 200, f"status={st}")
    if not est.get("instalado"):
        st, _, inst = s_super.json(
            "POST",
            "/api/instalar",
            {
                "nombre": "Comercial E2E Workerd C.A.",
                "rif": "J-40998877-6",
                "direccion": "Av. Principal, Caracas",
                "telefono": "04140009988",
                "email": args.super_email,
                "clave": args.super_clave,
                "tipo_contribuyente": "ORDINARIO",
                "medio_facturacion": "APP_SENIAT",
            },
        )
        if not v.check("Instalación inicial -> 200", st == 200, f"status={st} resp={inst}"):
            print("❌ No se pudo instalar la base local (revisa SUPER_ADMIN_EMAIL en .dev.vars).", file=sys.stderr)
            return 1
    elif not est.get("sesion"):
        st, _, log = s_super.json("POST", "/api/login", {"email": args.super_email, "clave": args.super_clave})
        if not v.check("Login Súper Admin -> 200", st == 200, f"status={st} resp={log}"):
            print("❌ Inicia una BD local limpia (.wrangler/state) o pasa --super-email/--super-clave.", file=sys.stderr)
            return 1

    # Clave incorrecta en sesión anónima -> 401
    st, _, _ = SesionHttp(base_url).json("POST", "/api/login", {"email": args.super_email, "clave": "ClaveIncorrecta999!"})
    v.check("Login clave mala -> 401", st == 401, f"status={st}")

    # 4. Tomar la tasa BCV global vigente (o 100,00 si no hay red) y probar guardias de plausibilidad (v6.0.15)
    # Así la batería pasa igual en entornos offline y cuando workerd consulta bcv.org.ve en vivo.
    st_est2, _, est_post = s_super.json("GET", "/api/estado")
    raw_tasa_global = None
    if st_est2 == 200 and isinstance(est_post, dict):
        raw_tasa_global = (
            (est_post.get("tasa_bcv_global") or {}).get("tasa_bcv")
            or (est_post.get("negocio") or {}).get("tasa_bcv")
            or est_post.get("tasa_bcv")
        )
    def _parse_tasa(val: object) -> float:
        try:
            n = float(str(val or "").strip().replace(",", "."))
            return round(n, 2) if n > 0 else 100.0
        except Exception:
            return 100.0
    def _fmt_tasa(val: float) -> str:
        return f"{val:.2f}".replace(".", ",")
    tasa_base = _parse_tasa(raw_tasa_global)
    tasa_base_str = _fmt_tasa(tasa_base)
    tasa_mas_4_str = _fmt_tasa(round(tasa_base * 1.04, 2))
    tasa_menos_30_str = _fmt_tasa(round(tasa_base * 0.70, 2))
    tasa_mas_2_str = _fmt_tasa(round(tasa_base * 1.02, 2))
    tasa_mas_50_str = _fmt_tasa(round(tasa_base * 1.50, 2))

    st, _, r_tasa_init = s_super.json("PUT", "/api/config", {"tasa_bcv_modo": "MANUAL", "tasa_bcv": tasa_base_str, "confirmar_tasa_distinta": True})
    v.check(f"Tasa inicial {tasa_base_str} -> 200", st == 200, f"resp={r_tasa_init}")

    # Crear empleados (SUPERVISOR, CAJERO, CONTADOR, BODEGA) y un ADMIN normal de empresa
    empleados = [
        ("Supervisor E2E", EMAIL_SUP, "SUPERVISOR"),
        ("Cajero E2E", EMAIL_CAJ, "CAJERO"),
        ("Contador E2E", EMAIL_CONT, "CONTADOR"),
        ("Bodega E2E", EMAIL_BOD, "BODEGA"),
    ]
    claves_temp: dict[str, str] = {}
    for nom, em, rol in empleados:
        st, _, res_u = s_super.json("POST", "/api/usuarios", {"nombre": nom, "email": em, "rol": rol, "acepto_terminos": True})
        v.check(f"Crear usuario {rol}", st in (200, 409), f"status={st} resp={res_u}")
        if st == 200 and res_u.get("clave_temporal"):
            claves_temp[em] = str(res_u["clave_temporal"])

    def abrir_sesion_rol(email: str, etiqueta: str) -> SesionHttp:
        ses = SesionHttp(base_url)
        clave_ini = claves_temp.get(email, CLAVE_EMP)
        st_l, _, r_l = ses.json("POST", "/api/login", {"email": email, "clave": clave_ini})
        if st_l != 200 and clave_ini != CLAVE_EMP:
            st_l, _, r_l = ses.json("POST", "/api/login", {"email": email, "clave": CLAVE_EMP})
            clave_ini = CLAVE_EMP
        if st_l == 200:
            debe_cambiar = bool(r_l.get("debe_cambiar_clave") or r_l.get("cambiar_clave"))
            if not debe_cambiar:
                st_e, _, r_e = ses.json("GET", "/api/estado")
                if st_e == 200:
                    debe_cambiar = bool((r_e.get("usuario") or {}).get("debe_cambiar_clave"))
            if debe_cambiar:
                st_c, _, r_c = ses.json("POST", "/api/cuenta/clave", {"actual": clave_ini, "nueva": CLAVE_EMP})
                v.check(f"Activar clave personal {etiqueta} -> 200", st_c == 200, f"status={st_c} resp={r_c}")
        v.check(f"Login {etiqueta} -> 200", st_l == 200, f"status={st_l} resp={r_l}")
        return ses

    # Sesiones por rol (activando clave temporal cuando el usuario es recién creado)
    s_sup = abrir_sesion_rol(EMAIL_SUP, "Supervisor")
    s_caj = abrir_sesion_rol(EMAIL_CAJ, "Cajero")
    s_cont = abrir_sesion_rol(EMAIL_CONT, "Contador")
    s_bod = abrir_sesion_rol(EMAIL_BOD, "Bodega")

    # Plausibilidad tasa manual
    st, _, r_4 = s_super.json("PUT", "/api/config", {"tasa_bcv_modo": "MANUAL", "tasa_bcv": tasa_mas_4_str})
    v.check(f"Tasa {tasa_base_str} -> {tasa_mas_4_str} (+4%) -> 200", st == 200, f"status={st} resp={r_4}")
    s_super.json("PUT", "/api/config", {"tasa_bcv_modo": "MANUAL", "tasa_bcv": tasa_base_str})

    st, _, r_30 = s_super.json("PUT", "/api/config", {"tasa_bcv_modo": "MANUAL", "tasa_bcv": tasa_menos_30_str})
    v.check(f"Tasa {tasa_base_str} -> {tasa_menos_30_str} (-30%) sin confirmar -> 409 TASA_FUERA_DE_RANGO", st == 409 and r_30.get("codigo") == "TASA_FUERA_DE_RANGO", f"status={st} resp={r_30}")

    st, _, _ = s_sup.json("PUT", "/api/config", {"tasa_bcv_modo": "MANUAL", "tasa_bcv": tasa_menos_30_str, "confirmar_tasa_distinta": True})
    v.check("Supervisor intentando confirmar tasa distinta -> 403", st == 403, f"status={st}")

    st, _, _ = s_sup.json("PUT", "/api/config", {"tasa_bcv_modo": "MANUAL", "tasa_bcv": tasa_mas_2_str})
    v.check(f"Supervisor ajuste menor (+2%: {tasa_mas_2_str}) -> 200", st == 200, f"status={st}")

    # Restaurar tasa base exacta
    s_super.json("PUT", "/api/config", {"tasa_bcv_modo": "MANUAL", "tasa_bcv": tasa_base_str, "confirmar_tasa_distinta": True})

    # 5. Salir a Modo REAL
    s_super.json(
        "POST",
        "/api/sistema/salir-en-vivo",
        {"primer_factura": 1, "primer_nota_credito": 1, "primer_nota_debito": 1, "primer_control": 1, "primer_presupuesto": 1, "primer_recibo": 1, "confirmo": True},
    )

    # 6. Catálogo, Clientes y RBAC de costos
    st, _, r_prod = s_super.json("POST", "/api/catalogo", {"tipo": "PRODUCTO", "nombre": "Repuesto E2E", "precio_usd": "100,00", "costo_usd": "45,00", "alicuota_iva": 16, "stock_actual": "20", "stock_minimo": "2"})
    v.check("Crear producto con costo", st == 200, f"resp={r_prod}")
    prod_id = r_prod.get("id")

    _, _, cat_caj = s_caj.json("GET", "/api/catalogo")
    items_caj = cat_caj.get("productos") or cat_caj.get("items") or []
    v.check("Cajero NO recibe costo_usd en catálogo", all("costo_usd" not in it for it in items_caj), f"items={items_caj[:1]}")

    st, _, _ = s_caj.json("GET", "/api/informes/ganancias")
    v.check("Cajero bloqueado en Ganancias -> 403", st == 403, f"status={st}")
    st, _, _ = s_cont.json("POST", "/api/clientes", {"rif_cedula": "V-12345678-1", "nombre_apellido": "Bloqueo Contador"})
    v.check("Contador solo lectura -> 403 al escribir", st == 403, f"status={st}")
    st, _, _ = s_bod.json("GET", "/api/informes/ventas")
    v.check("Bodega sin informes -> 403", st == 403, f"status={st}")
    st_pr, _, r_pr = s_sup.json("GET", f"/api/informes/comercial/precios?desde={hoy}&hasta={hoy}")
    filas_compra_sup = [f for f in (r_pr.get("filas") or []) if f.get("origen") == "COMPRA"] if isinstance(r_pr, dict) else []
    v.check("Supervisor NO recibe costos de compra en /comercial/precios", st_pr == 200 and len(filas_compra_sup) == 0, f"status={st_pr} compras={filas_compra_sup[:1]}")

    st, _, r_cli = s_super.json("POST", "/api/clientes", {"rif_cedula": "J-30112233-4", "nombre_apellido": "Cliente Prueba E2E C.A.", "direccion": "Caracas"})
    v.check("Crear cliente", st == 200, f"resp={r_cli}")
    cli_id = r_cli.get("id")

    # 7. Ciclo de Facturación + N.º de Control manual (TAREA 2) + Pagos + NC/ND
    st, _, r_fac = s_super.json(
        "POST",
        "/api/documentos",
        {"tipo": "FACTURA", "cliente_id": cli_id, "condicion": "CONTADO", "lineas": [{"catalogo_id": prod_id, "cantidad": "2", "precio_usd": "100,00"}]},
    )
    fac_id = r_fac.get("id")
    v.check("Borrador factura -> 200", st == 200 and bool(fac_id), f"resp={r_fac}")

    st, _, r_em = s_super.json("POST", f"/api/documentos/{fac_id}/emitir", {})
    st_doc, _, r_doc = s_super.json("GET", f"/api/documentos/{fac_id}")
    doc_total_usd = (r_doc.get("documento") or r_doc).get("total_usd") if st_doc == 200 else None
    v.check("Emitir factura REAL -> 200 ($232,00)", st == 200 and st_doc == 200 and doc_total_usd == 23200, f"emit={r_em} doc_status={st_doc} total_usd={doc_total_usd}")

    # Doble emisión -> 409
    st, _, _ = s_super.json("POST", f"/api/documentos/{fac_id}/emitir", {})
    v.check("Doble emisión bloqueada -> 409", st == 409, f"status={st}")

    # Control fiscal inválido "ABC" -> 400; válido "00-00000001" -> 200
    st, _, r_bad_cf = s_super.json("POST", f"/api/documentos/{fac_id}/fiscal", {"numero": "ABC", "numero_confirmacion": "ABC"})
    v.check("Control fiscal 'ABC' rechazado -> 400", st == 400, f"status={st} resp={r_bad_cf}")

    st, _, r_ok_cf = s_super.json("POST", f"/api/documentos/{fac_id}/fiscal", {"numero": "00-00000001", "numero_confirmacion": "00-00000001"})
    v.check("Control fiscal '00-00000001' aceptado -> 200", st == 200, f"status={st} resp={r_ok_cf}")

    # Pagos parciales, desvío tasa >5%, sobrepago, bloqueo de anulación
    st, _, _ = s_super.json("POST", "/api/pagos", {"documento_id": fac_id, "moneda": "BS", "metodo": "PAGO_MOVIL", "monto": "1000,00", "tasa": tasa_mas_50_str, "fecha_pago": hoy})
    v.check("Pago en Bs con tasa +50% sin confirmar -> 409", st == 409, f"status={st}")

    st, _, r_pago = s_super.json("POST", "/api/pagos", {"documento_id": fac_id, "moneda": "USD", "metodo": "EFECTIVO", "monto": "100,00", "fecha_pago": hoy})
    v.check("Pago parcial $100 -> 200", st == 200, f"resp={r_pago}")

    st, _, _ = s_super.json("POST", "/api/pagos", {"documento_id": fac_id, "moneda": "USD", "metodo": "EFECTIVO", "monto": "500,00", "fecha_pago": hoy})
    v.check("Sobrepago rechazado -> 400", st == 400, f"status={st}")

    st, _, _ = s_super.json("POST", f"/api/documentos/{fac_id}/anular", {"motivo": "Prueba"})
    v.check("Factura con pagos no se anula directo -> 409", st == 409, f"status={st}")

    # Nota de Crédito parcial y sobredevolución
    st, _, r_nc = s_super.json("POST", f"/api/documentos/{fac_id}/devolver", {"motivo": "Devolución parcial E2E", "lineas": [{"orden": 1, "cantidad": "1"}]})
    v.check("Nota de Crédito parcial (1 unidad) -> 200", st == 200, f"resp={r_nc}")

    st, _, _ = s_super.json("POST", f"/api/documentos/{fac_id}/devolver", {"motivo": "Exceso", "lineas": [{"orden": 1, "cantidad": "2"}]})
    v.check("Sobredevolución rechazada -> 409", st == 409, f"status={st}")

    # Nota de Débito
    st, _, r_nd = s_super.json("POST", f"/api/documentos/{fac_id}/nota-debito", {"motivo": "Flete adicional E2E", "lineas": [{"descripcion": "Flete", "cantidad": "1", "precio_usd": "20,00", "alicuota_iva": 16}]})
    v.check("Nota de Débito -> 200", st == 200, f"resp={r_nd}")

    # Libros
    st, _, lib_v = s_cont.json("GET", f"/api/informes/ventas?desde={hoy}&hasta={hoy}")
    v.check("Libro de Ventas legible por Contador -> 200", st == 200 and len(lib_v.get("filas", [])) >= 3, f"status={st}")

    # 8. Contingencia y Guías de Despacho
    num_cont = f"CONT-{int(time.time()) % 100000:05d}"
    st, _, r_cont = s_super.json(
        "POST",
        "/api/contingencia",
        {
            "tipo_documento": "FACTURA",
            "numero_talonario": num_cont,
            "control_talonario": "00-99000001",
            "fecha_emision": hoy,
            "cliente_nombre": "Cliente Contingencia",
            "cliente_rif": "V-12345678-1",
            "tasa_bcv": tasa_base_str,
            "motivo_contingencia": "Falla eléctrica local E2E",
            "lineas": [{"descripcion": "Servicio de contingencia E2E", "cantidad": "1", "precio_usd": "50,00", "alicuota_iva": 16}],
        },
    )
    cont_id = (r_cont.get("documento") or {}).get("id")
    v.check("Contingencia creada -> 200", st == 200 and bool(cont_id), f"resp={r_cont}")
    if cont_id:
        st, _, _ = s_super.json("POST", f"/api/contingencia/{cont_id}/marcar-pdf-enviado", {"referencia": "DESCARGA"})
        v.check("Contingencia marcar PDF enviado -> 200", st == 200, f"status={st}")
        st, _, _ = s_super.json("POST", f"/api/contingencia/{cont_id}/marcar-pdf-enviado", {"referencia": "DESCARGA"})
        v.check("Contingencia segundo envío PDF -> 409", st == 409, f"status={st}")

    st, _, r_guia = s_super.json(
        "POST",
        "/api/guias",
        {
            "tipo_entrega": "GUIA_DESPACHO",
            "cliente_nombre": "Almacén Destino E2E",
            "cliente_rif": "J-30112233-4",
            "origen": "Caracas, Distrito Capital",
            "destino": "Valencia, Carabobo",
            "motivo_traslado": "VENTA",
            "lineas": [{"descripcion": "Caja prueba", "cantidad": "2", "precio_usd": "10,00"}],
        },
    )
    v.check("Guía de Despacho creada -> 200", st == 200, f"resp={r_guia}")

    # 9. Concurrencia (15 emisiones paralelas sin colisiones)
    if not args.omitir_paralelo:
        draft_ids = []
        for i in range(15):
            st_b, _, rb = s_super.json(
                "POST",
                "/api/documentos",
                {"tipo": "FACTURA", "cliente_id": cli_id, "condicion": "CONTADO", "lineas": [{"descripcion": f"Srv Conc {i}", "cantidad": "1", "precio_usd": "10,00", "alicuota_iva": 16}]},
            )
            if st_b == 200 and rb.get("id"):
                draft_ids.append(rb["id"])

        def emitir_uno(doc_id: int) -> tuple[int, int | None]:
            st_e, _, re = s_super.json("POST", f"/api/documentos/{doc_id}/emitir", {})
            return st_e, re.get("numero")

        with ThreadPoolExecutor(max_workers=6) as pool:
            res_conc = list(pool.map(emitir_uno, draft_ids))
        nums = [n for st_e, n in res_conc if st_e == 200 and isinstance(n, int)]
        v.check("Concurrencia: 15 facturas paralelas con números únicos", len(nums) == 15 and len(set(nums)) == 15, f"res={res_conc}")

    # 10. Respaldo JSON sin secretos ni hashes
    st, _, resp_bytes = s_super.request("GET", "/api/sistema/respaldo")
    txt_resp = resp_bytes.decode("utf-8", errors="replace")
    v.check(
        "Respaldo descargable sin password_hash ni claves",
        st == 200 and "password_hash" not in txt_resp and "pbkdf2" not in txt_resp and "firma" in txt_resp,
        f"status={st}",
    )

    print(f"\nResumen E2E workerd: {v.ok} OK, {v.fail} FAIL")
    return 0 if v.fail == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
