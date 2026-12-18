import { serve } from "@hono/node-server";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import worker from "./src/index";
import { crearBaseDatosD1 } from "./tests/d1";

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.resolve(process.cwd(), "public");
const SRC_DIR = path.resolve(process.cwd(), "src");
const EXENET_DIR = path.resolve(process.cwd(), "exenetve-site");

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".zip": "application/zip",
  ".pdf": "application/pdf",
  ".ts": "text/plain; charset=utf-8",
};

const DESCARGAS_CF_PERMITIDAS: Record<string, string> = {
  "facturaya-ve-github.zip": path.join(PUBLIC_DIR, "facturaya-ve-github.zip"),
  "exenetve-pages.zip": path.join(process.cwd(), "exenetve-pages.zip"),
  "tasa-bcv.ts": path.join(SRC_DIR, "tasa-bcv.ts"),
  "mantenimiento.ts": path.join(SRC_DIR, "mantenimiento.ts"),
  "respaldos-r2.ts": path.join(SRC_DIR, "respaldos-r2.ts"),
  "salud-bd.ts": path.join(SRC_DIR, "salud-bd.ts"),
  "permisos.ts": path.join(SRC_DIR, "permisos.ts"),
  "index.ts": path.join(SRC_DIR, "index.ts"),
};

const dbPrincipal = crearBaseDatosD1(process.env.SQLITE_DB_PATH || "/tmp/facturaya_preview.sqlite");
const dbDemo = crearBaseDatosD1(process.env.SQLITE_DEMO_DB_PATH || "/tmp/facturaya_preview_demo.sqlite");

// Llave maestra efímera en memoria solo si no viene definida por entorno (jamás literal fija ni escrita a disco)
const masterKeyPreview = process.env.MASTER_KEY?.trim() || crypto.randomBytes(32).toString("base64");
const superAdminEmailPreview = process.env.SUPER_ADMIN_EMAIL?.trim() || "admin@facturayave.com";

const envLocal: Record<string, unknown> = {
  DB: dbPrincipal,
  DB_DEMO: dbDemo,
  MASTER_KEY: masterKeyPreview,
  SUPER_ADMIN_EMAIL: superAdminEmailPreview,
  MODO_PLAN_FREE: process.env.MODO_PLAN_FREE ?? "1",
  CORREO_REMITENTE_PLATAFORMA: process.env.CORREO_REMITENTE_PLATAFORMA ?? "notificaciones@facturayave.com",
  CORREO_NOMBRE_PLATAFORMA: process.env.CORREO_NOMBRE_PLATAFORMA ?? "FacturaYa Venezuela",
};

function servirArchivoSeguro(rutaArchivo: string, nombreDescarga?: string): Response {
  const resuelto = path.resolve(rutaArchivo);
  const enPublic = resuelto.startsWith(PUBLIC_DIR + path.sep);
  const enSrc = resuelto.startsWith(SRC_DIR + path.sep);
  const enExenet = resuelto.startsWith(EXENET_DIR + path.sep);
  const esExenetZip = resuelto === path.resolve(process.cwd(), "exenetve-pages.zip");
  if ((!enPublic && !enSrc && !enExenet && !esExenetZip) || !fs.existsSync(resuelto) || !fs.statSync(resuelto).isFile()) {
    return new Response("No encontrado", { status: 404 });
  }
  const ext = path.extname(resuelto).toLowerCase();
  const headers: Record<string, string> = {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Cache-Control": "no-store",
  };
  if (nombreDescarga) {
    headers["Content-Disposition"] = `attachment; filename="${nombreDescarga.replace(/[^a-zA-Z0-9._-]/g, "_")}"`;
  }
  const buf = fs.readFileSync(resuelto);
  return new Response(buf, { status: 200, headers });
}

serve(
  {
    port: PORT,
    hostname: "0.0.0.0",
    fetch: async (request: Request) => {
      const url = new URL(request.url);
      if (url.pathname.startsWith("/api/")) {
        return worker.fetch(request, { ...envLocal } as any);
      }
      if (url.pathname === "/descargar-contexto") {
        const rutaCtx = path.resolve(process.cwd(), "CONTEXTO_MAESTRO_EXENET_FACTURAYA.md");
        if (!fs.existsSync(rutaCtx) || !fs.statSync(rutaCtx).isFile()) {
          return new Response("No encontrado", { status: 404 });
        }
        return new Response(fs.readFileSync(rutaCtx), {
          status: 200,
          headers: {
            "Content-Type": "text/markdown; charset=utf-8",
            "Content-Disposition": 'attachment; filename="CONTEXTO_MAESTRO_EXENET_FACTURAYA.md"',
            "Cache-Control": "no-store",
          },
        });
      }
      if (url.pathname.startsWith("/descargar-cf/")) {
        const nombre = decodeURIComponent(url.pathname.slice("/descargar-cf/".length));
        const rutaPermitida = DESCARGAS_CF_PERMITIDAS[nombre];
        if (!rutaPermitida) return new Response("Archivo no permitido", { status: 404 });
        return servirArchivoSeguro(rutaPermitida, nombre);
      }
      if (url.pathname === "/exenetve-preview") {
        return Response.redirect(new URL("/exenetve-preview/", url).toString(), 302);
      }
      if (url.pathname.startsWith("/exenetve-preview/")) {
        const relExenet = url.pathname.slice("/exenetve-preview/".length) || "index.html";
        const candidatoExenet = path.resolve(EXENET_DIR, relExenet);
        if (candidatoExenet.startsWith(EXENET_DIR + path.sep) && fs.existsSync(candidatoExenet) && fs.statSync(candidatoExenet).isFile()) {
          return servirArchivoSeguro(candidatoExenet);
        }
        return servirArchivoSeguro(path.join(EXENET_DIR, "index.html"));
      }
      const rel = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
      const candidato = path.resolve(PUBLIC_DIR, rel);
      if (candidato.startsWith(PUBLIC_DIR + path.sep) && fs.existsSync(candidato) && fs.statSync(candidato).isFile()) {
        return servirArchivoSeguro(candidato);
      }
      return servirArchivoSeguro(path.join(PUBLIC_DIR, "index.html"));
    },
  },
  (info) => {
    console.log(`FacturaYa Venezuela v6.0.15 (preview local) escuchando en http://0.0.0.0:${info.port}`);
  }
);
