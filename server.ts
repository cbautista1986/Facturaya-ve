import { serve } from "@hono/node-server";
import { Hono } from "hono";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import app from "./src/index";
import { crearBaseDatosD1 } from "./src/d1";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const PORT = Number(process.env.DEFAULT_APP_PORT) || 3000;

const db = crearBaseDatosD1();
const dbDemo = crearBaseDatosD1(process.env.SQLITE_DEMO_PATH || "/tmp/facturaya_demo.sqlite");
const servidor = new Hono();

// Almacenamiento R2 local en memoria (solo para vista previa de desarrollo en Node; en producción usa el bucket real Cloudflare R2)
const r2Store = new Map<string, { bytes: Uint8Array; size: number; uploaded: Date; customMetadata?: Record<string, string> }>();
async function aBytesLocal(value: string | ArrayBuffer | ArrayBufferView | Blob | ReadableStream | null): Promise<Uint8Array> {
  if (value === null || value === undefined) return new Uint8Array(0);
  if (typeof value === "string") return new TextEncoder().encode(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
  if (typeof (value as Blob).arrayBuffer === "function") return new Uint8Array(await (value as Blob).arrayBuffer());
  if (typeof (value as ReadableStream<Uint8Array>).getReader === "function") {
    const reader = (value as ReadableStream<Uint8Array>).getReader();
    const partes: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value: chunk, done } = await reader.read();
      if (done) break;
      const b = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      partes.push(b);
      total += b.byteLength;
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const p of partes) {
      out.set(p, off);
      off += p.byteLength;
    }
    return out;
  }
  return new Uint8Array(0);
}
const bucketR2Local = {
  async put(key: string, value: string | ArrayBuffer | ArrayBufferView | Blob | ReadableStream | null, options?: { customMetadata?: Record<string, string> }) {
    const bytes = await aBytesLocal(value);
    const size = bytes.byteLength;
    const uploaded = new Date();
    r2Store.set(key, { bytes, size, uploaded, customMetadata: options?.customMetadata });
    return { key, size, uploaded, customMetadata: options?.customMetadata };
  },
  async createMultipartUpload(key: string, options?: { customMetadata?: Record<string, string> }) {
    const partes = new Map<number, Uint8Array>();
    return {
      async uploadPart(partNumber: number, value: ArrayBuffer | ArrayBufferView | Blob | ReadableStream | string) {
        const b = await aBytesLocal(value);
        partes.set(partNumber, b);
        return { partNumber, etag: `local-part-${partNumber}-${b.byteLength}` };
      },
      async complete(uploadedParts: { partNumber: number; etag: string }[]) {
        const orden = [...uploadedParts].sort((a, b) => a.partNumber - b.partNumber);
        let total = 0;
        for (const p of orden) total += partes.get(p.partNumber)?.byteLength ?? 0;
        const out = new Uint8Array(total);
        let off = 0;
        for (const p of orden) {
          const b = partes.get(p.partNumber);
          if (b) {
            out.set(b, off);
            off += b.byteLength;
          }
        }
        const uploaded = new Date();
        r2Store.set(key, { bytes: out, size: out.byteLength, uploaded, customMetadata: options?.customMetadata });
        return { key, size: out.byteLength, uploaded, customMetadata: options?.customMetadata };
      },
      async abort() {
        partes.clear();
      },
    };
  },
  async get(key: string) {
    const item = r2Store.get(key);
    if (!item) return null;
    const bytes = item.bytes;
    return {
      key,
      size: item.size,
      uploaded: item.uploaded,
      customMetadata: item.customMetadata,
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes.slice(0));
          controller.close();
        },
      }),
      async text() { return new TextDecoder().decode(bytes); },
      async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); },
    };
  },
  async list(options?: { prefix?: string; limit?: number }) {
    const pref = options?.prefix || "";
    const lim = options?.limit ?? 100;
    const objects = [...r2Store.entries()]
      .filter(([k]) => k.startsWith(pref))
      .slice(0, lim)
      .map(([key, v]) => ({ key, size: v.size, uploaded: v.uploaded, customMetadata: v.customMetadata }));
    return { objects, truncated: false };
  },
  async delete(keys: string | string[]) {
    for (const k of Array.isArray(keys) ? keys : [keys]) r2Store.delete(k);
  },
};

const MIME_TYPES: Record<string, string> = {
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
  ".xml": "application/xml; charset=utf-8",
  ".pdf": "application/pdf",
  ".zip": "application/zip",
};

const ARCHIVOS_CF: Record<string, { nombre: string; mime: string; contenido: string }> = {
  "package.json": {
    nombre: "package.json",
    mime: "application/json; charset=utf-8",
    contenido: JSON.stringify(
      {
        name: "facturaya-ve",
        version: "5.10.0",
        private: true,
        type: "module",
        scripts: {
          dev: "wrangler dev --local --ip 127.0.0.1 --port 8787",
          build: "tsc --noEmit",
          deploy: "wrangler deploy",
          tipos: "tsc --noEmit",
          test: "tsx --test tests/*.test.ts",
        },
        dependencies: {
          hono: "^4.13.13",
        },
        devDependencies: {
          "@cloudflare/workers-types": "^4.20250520.0",
          "@types/node": "^22.15.0",
          tsx: "^4.23.15",
          typescript: "^5.8.3",
          wrangler: "^4.14.0",
        },
      },
      null,
      2
    ) + "\n",
  },
  "tsconfig.json": {
    nombre: "tsconfig.json",
    mime: "application/json; charset=utf-8",
    contenido: `{\n  "compilerOptions": {\n    "target": "ES2022",\n    "module": "ES2022",\n    "moduleResolution": "Bundler",\n    "lib": ["ES2022"],\n    "strict": true,\n    "allowJs": true,\n    "checkJs": false,\n    "noEmit": true,\n    "skipLibCheck": true,\n    "types": ["@cloudflare/workers-types"]\n  },\n  "include": ["src"],\n  "exclude": ["src/d1.ts", "server.ts"]\n}\n`,
  },
  "_headers": {
    nombre: "_headers",
    mime: "application/octet-stream",
    contenido: `/*\n  Strict-Transport-Security: max-age=31536000; includeSubDomains\n  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n  Referrer-Policy: no-referrer\n  Permissions-Policy: geolocation=(), microphone=(), camera=()\n  Content-Security-Policy: default-src 'self'; script-src 'self' https://challenges.cloudflare.com https://static.cloudflareinsights.com; frame-src https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob:; connect-src 'self' https://challenges.cloudflare.com https://cloudflareinsights.com; font-src 'self' https://fonts.gstatic.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'\n\n/\n  Cache-Control: no-cache\n\n/index.html\n  Cache-Control: no-cache\n\n/*.js\n  Cache-Control: no-cache\n\n/*.css\n  Cache-Control: no-cache\n\n/sw.js\n  Cache-Control: no-cache\n\n/manifest.webmanifest\n  Cache-Control: no-cache\n`,
  },
};

servidor.get("/healthz", (c) => c.json({ ok: true }));

// Montar las rutas de la API de Hono inyectando los bindings DB, DB_DEMO (aislado) y R2 local de vista previa
servidor.all("/api/*", (c) => app.fetch(c.req.raw, {
  DB: db,
  DB_DEMO: dbDemo,
  RESPALDOS_R2: bucketR2Local,
  PERMITIR_LLAVE_EN_BD: "1",
  SUPER_ADMIN_EMAIL: process.env.SUPER_ADMIN_EMAIL || "admin@facturaya.local",
  WHATSAPP_CONTACTO: process.env.WHATSAPP_CONTACTO || "584140000000",
  PRINCIPAL_D1_UUID: process.env.PRINCIPAL_D1_UUID,
}));

const RUTAS_DESCARGA: Record<string, string> = {
  "medio.js": path.join(PUBLIC_DIR, "medio.js"),
  "pdf.js": path.join(PUBLIC_DIR, "pdf.js"),
  "factura.js": path.join(PUBLIC_DIR, "factura.js"),
  "pagos.js": path.join(PUBLIC_DIR, "pagos.js"),
  "compras.js": path.join(PUBLIC_DIR, "compras.js"),
  "qr.js": path.join(PUBLIC_DIR, "qr.js"),
  "informe-tabla.js": path.join(PUBLIC_DIR, "informe-tabla.js"),
  "informes.js": path.join(PUBLIC_DIR, "informes.js"),
  "usuarios.js": path.join(PUBLIC_DIR, "usuarios.js"),
  "comun.js": path.join(PUBLIC_DIR, "comun.js"),
  "dinero.js": path.join(PUBLIC_DIR, "dinero.js"),
  "app.js": path.join(PUBLIC_DIR, "app.js"),
  "pwa.js": path.join(PUBLIC_DIR, "pwa.js"),
  "sw.js": path.join(PUBLIC_DIR, "sw.js"),
  "manifest.webmanifest": path.join(PUBLIC_DIR, "manifest.webmanifest"),
  "correos.js": path.join(PUBLIC_DIR, "correos.js"),
  "restaurar.js": path.join(PUBLIC_DIR, "restaurar.js"),
  "estilos.css": path.join(PUBLIC_DIR, "estilos.css"),
  "logo-oficial.png": path.join(PUBLIC_DIR, "logo-oficial.png"),
  "favicon-32x32.png": path.join(PUBLIC_DIR, "favicon-32x32.png"),
  "favicon.ico": path.join(PUBLIC_DIR, "favicon.ico"),
  "favicon.svg": path.join(PUBLIC_DIR, "favicon.svg"),
  "pwa-192x192.png": path.join(PUBLIC_DIR, "pwa-192x192.png"),
  "pwa-512x512.png": path.join(PUBLIC_DIR, "pwa-512x512.png"),
  "pwa-maskable-512x512.png": path.join(PUBLIC_DIR, "pwa-maskable-512x512.png"),
  "apple-touch-icon.png": path.join(PUBLIC_DIR, "apple-touch-icon.png"),
  "og-facturaya.png": path.join(PUBLIC_DIR, "og-facturaya.png"),
  "og-facturaya.svg": path.join(PUBLIC_DIR, "og-facturaya.svg"),
  "sitemap.xml": path.join(PUBLIC_DIR, "sitemap.xml"),
  "robots.txt": path.join(PUBLIC_DIR, "robots.txt"),
  "index.html": path.join(PUBLIC_DIR, "index.html"),
  "_headers": path.join(PUBLIC_DIR, "_headers"),
  "migraciones.ts": path.join(__dirname, "src", "migraciones.ts"),
  "inquilinos.ts": path.join(__dirname, "src", "inquilinos.ts"),
  "mantenimiento.ts": path.join(__dirname, "src", "mantenimiento.ts"),
  "demo.ts": path.join(__dirname, "src", "demo.ts"),
  "suscripciones.ts": path.join(__dirname, "src", "suscripciones.ts"),
  "rutas-inquilinos.ts": path.join(__dirname, "src", "rutas", "inquilinos.ts"),
  "rutas-demo.ts": path.join(__dirname, "src", "rutas", "demo.ts"),
  "compras.ts": path.join(__dirname, "src", "rutas", "compras.ts"),
  "totp.ts": path.join(__dirname, "src", "totp.ts"),
  "respaldos-r2.ts": path.join(__dirname, "src", "respaldos-r2.ts"),
  "correo.ts": path.join(__dirname, "src", "correo.ts"),
  "correo-plataforma.ts": path.join(__dirname, "src", "correo-plataforma.ts"),
  "rutas-correos.ts": path.join(__dirname, "src", "rutas", "correos.ts"),
  "permisos.ts": path.join(__dirname, "src", "permisos.ts"),
  "comun.ts": path.join(__dirname, "src", "comun.ts"),
  "index.ts": path.join(__dirname, "src", "index.ts"),
  "sistema.ts": path.join(__dirname, "src", "rutas", "sistema.ts"),
  "usuarios.ts": path.join(__dirname, "src", "rutas", "usuarios.ts"),
  "documentos.ts": path.join(__dirname, "src", "rutas", "documentos.ts"),
  "informes.ts": path.join(__dirname, "src", "rutas", "informes.ts"),
  "pagos.ts": path.join(__dirname, "src", "rutas", "pagos.ts"),
  "restaurar.ts": path.join(__dirname, "src", "rutas", "restaurar.ts"),
  "salud-bd.ts": path.join(__dirname, "src", "salud-bd.ts"),
  "seguridad-red.ts": path.join(__dirname, "src", "seguridad-red.ts"),
  "cifrado.ts": path.join(__dirname, "src", "cifrado.ts"),
  "cloudflare-api.ts": path.join(__dirname, "src", "cloudflare-api.ts"),
  "tasa-bcv.ts": path.join(__dirname, "src", "tasa-bcv.ts"),
  "regimen.ts": path.join(__dirname, "src", "regimen.ts"),
  "reglas-fiscales.ts": path.join(__dirname, "src", "reglas-fiscales.ts"),
  "imprenta-cg.ts": path.join(__dirname, "src", "imprenta-cg.ts"),
  "imprenta-cg-payloads.ts": path.join(__dirname, "src", "imprenta-cg-payloads.ts"),
  "imprenta-tfhka.ts": path.join(__dirname, "src", "imprenta-tfhka.ts"),
  "imprenta-tfhka-payloads.ts": path.join(__dirname, "src", "imprenta-tfhka-payloads.ts"),
  "inquilinos.js": path.join(PUBLIC_DIR, "inquilinos.js"),
  "wrangler.toml": path.join(__dirname, "wrangler.toml"),
  "README.md": path.join(__dirname, "README.md"),
};

// Descargas con Content-Disposition explícito para que el navegador respete siempre el nombre y extensión exactos
servidor.get("/descargar-cf/:archivo", async (c) => {
  const clave = c.req.param("archivo");
  if (clave === "facturaya-ve-github.zip") {
    const zipBuffer = await fs.readFile(path.join(PUBLIC_DIR, "facturaya-ve-github.zip"));
    return new Response(zipBuffer, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": 'attachment; filename="facturaya-ve-github.zip"',
        "Cache-Control": "no-store",
      },
    });
  }
  if (RUTAS_DESCARGA[clave]) {
    const buf = await fs.readFile(RUTAS_DESCARGA[clave]);
    return new Response(buf, {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": `attachment; filename="${clave}"`,
        "Cache-Control": "no-store",
      },
    });
  }
  const item = ARCHIVOS_CF[clave];
  if (!item) return c.text("No encontrado", 404);
  return new Response(item.contenido, {
    status: 200,
    headers: {
      "Content-Type": item.mime,
      "Content-Disposition": `attachment; filename="${item.nombre}"`,
      "Cache-Control": "no-store",
    },
  });
});

const PREVIEW_COMPAT_JS = `(function(){
  function fixFetch(obj){
    if(!obj) return;
    try {
      var d = Object.getOwnPropertyDescriptor(obj, "fetch");
      if (d && !d.writable && !d.set && d.configurable !== false) {
        var fn = d.get ? d.get.call(window) : d.value;
        Object.defineProperty(obj, "fetch", {
          configurable: true,
          enumerable: true,
          get: function(){ return fn; },
          set: function(v){ if (typeof v === "function") fn = v; }
        });
      }
    } catch (_) {}
  }
  fixFetch(window);
  fixFetch(Window.prototype);
  fixFetch(globalThis);
  document.addEventListener("DOMContentLoaded", function(){ fixFetch(window); fixFetch(Window.prototype); }, true);
  window.addEventListener("error", function(e){
    var m = String((e && e.message) || "");
    var f = String((e && e.filename) || "");
    if (f.indexOf("chrome-extension://") === 0 || m.indexOf("Cannot set property fetch") !== -1) {
      e.stopImmediatePropagation();
      e.preventDefault();
    }
  }, true);
})();\n`;

servidor.get("/__preview_compat.js", () => {
  return new Response(PREVIEW_COMPAT_JS, {
    status: 200,
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
});

// Servir archivos estáticos de la carpeta public/
servidor.get("*", async (c) => {
  const reqPath = c.req.path === "/" ? "/index.html" : c.req.path;
  const seguro = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, "");
  const archivo = path.join(PUBLIC_DIR, seguro);

  if (!archivo.startsWith(PUBLIC_DIR)) {
    return c.text("No encontrado", 404);
  }

  try {
    const stat = await fs.stat(archivo);
    const destino = stat.isDirectory() ? path.join(archivo, "index.html") : archivo;
    const raw = await fs.readFile(destino);
    const ext = path.extname(destino).toLowerCase();
    const baseName = path.basename(destino);
    const headers: Record<string, string> = {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": "no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob:; connect-src 'self' https://challenges.cloudflare.com; font-src 'self' https://fonts.gstatic.com; base-uri 'none'; form-action 'self'",
    };
    if (ext === ".zip") {
      headers["Content-Disposition"] = `attachment; filename="${baseName}"`;
    }
    if (ext === ".html") {
      const html = raw
        .toString("utf-8")
        .replace("<head>", '<head>\n  <script src="/__preview_compat.js"></script>');
      return new Response(html, { status: 200, headers });
    }
    return new Response(raw, {
      status: 200,
      headers,
    });
  } catch {
    return c.text("No encontrado", 404);
  }
});

const httpServer = serve(
  {
    fetch: servidor.fetch,
    port: PORT,
    hostname: "0.0.0.0",
  },
  (info) => {
    console.log(`Server listening on http://${info.address}:${info.port}`);
  }
);

httpServer.on("error", (err: NodeJS.ErrnoException) => {
  console.error("Dev server error:", err.message);
  process.exit(1);
});

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection in dev server:", reason);
});

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    try {
      (httpServer as { closeIdleConnections?: () => void }).closeIdleConnections?.();
      (httpServer as { closeAllConnections?: () => void }).closeAllConnections?.();
    } catch {
      // ignore
    }
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 250).unref();
  });
}
