#!/usr/bin/env node
/**
 * Genera `public/Manual-FacturaYa-VE.pdf` y `public/Guia-Formalizacion-FacturaYa-VE.pdf`
 * directamente desde sus archivos HTML usando Chromium headless vía DevTools Protocol
 * (WebSocket nativo de Node 22), sin añadir dependencias de producción ni desarrollo.
 *
 * Uso:
 *   npm run manual:pdf              # Genera ambos PDFs
 *   npm run guia:pdf                # Genera solo Guia-Formalizacion-FacturaYa-VE.pdf
 *   node scripts/generar-manual-pdf.mjs --solo-manual
 *   MANUAL_PDF_BROWSER=/ruta/a/chromium node scripts/generar-manual-pdf.mjs
 */

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const RAIZ = path.resolve(import.meta.dirname, "..");
const PUBLIC_DIR = path.join(RAIZ, "public");

const TODOS_LOS_DOCS = [
  {
    clave: "manual",
    html: path.join(PUBLIC_DIR, "manual.html"),
    urlPath: "/manual.html",
    pdf: path.join(PUBLIC_DIR, "Manual-FacturaYa-VE.pdf"),
  },
  {
    clave: "guia",
    html: path.join(PUBLIC_DIR, "guia-formalizacion.html"),
    urlPath: "/guia-formalizacion.html",
    pdf: path.join(PUBLIC_DIR, "Guia-Formalizacion-FacturaYa-VE.pdf"),
  },
];

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

function buscarNavegador() {
  const candidatos = [
    process.env.MANUAL_PDF_BROWSER,
    "/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
  ].filter(Boolean);

  for (const c of candidatos) {
    if (fs.existsSync(c)) return c;
  }

  for (const bin of ["chromium", "chromium-browser", "google-chrome", "chrome-headless-shell"]) {
    const r = spawnSync("which", [bin], { encoding: "utf8" });
    const ruta = (r.stdout || "").trim();
    if (r.status === 0 && ruta && fs.existsSync(ruta)) return ruta;
  }

  throw new Error(
    "No se encontró Chromium/chrome-headless-shell instalado. Define MANUAL_PDF_BROWSER=/ruta/al/binario o abre la página HTML en Chrome y usa Imprimir -> Guardar como PDF."
  );
}

async function iniciarServidorEstatico() {
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    const rel = decodeURIComponent(reqUrl.pathname === "/" ? "manual.html" : reqUrl.pathname.replace(/^\/+/, ""));
    const ruta = path.resolve(PUBLIC_DIR, rel);
    if (!ruta.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(ruta) || !fs.statSync(ruta).isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const ext = path.extname(ruta).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    fs.createReadStream(ruta).pipe(res);
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("No se pudo asignar puerto local temporal.");
  return { server, puerto: addr.port };
}

async function obtenerPageWs(browserWsUrl) {
  const baseHttp = browserWsUrl.replace(/^ws:/, "http:").replace(/\/devtools\/.*/, "");
  const listRes = await fetch(`${baseHttp}/json/list`);
  if (listRes.ok) {
    const targets = await listRes.json();
    const existente = Array.isArray(targets) && targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    if (existente) return existente.webSocketDebuggerUrl;
  }
  const putRes = await fetch(`${baseHttp}/json/new?about:blank`, { method: "PUT" }).catch(() => null);
  if (putRes && putRes.ok) {
    const nuevo = await putRes.json();
    if (nuevo?.webSocketDebuggerUrl) return nuevo.webSocketDebuggerUrl;
  }
  const getRes = await fetch(`${baseHttp}/json/new?about:blank`).catch(() => null);
  if (getRes && getRes.ok) {
    const nuevo = await getRes.json();
    if (nuevo?.webSocketDebuggerUrl) return nuevo.webSocketDebuggerUrl;
  }
  throw new Error("No se pudo abrir pestaña CDP en Chromium.");
}

async function cdpClient(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", (e) => reject(new Error(`Error WebSocket CDP: ${e?.message || "conexión"}`)), {
      once: true,
    });
  });

  let seq = 1;
  const pending = new Map();
  const listeners = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
      else resolve(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      listeners.get(msg.method)(msg.params);
    }
  });

  return {
    send: (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = seq++;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      }),
    once: (method) => new Promise((resolve) => listeners.set(method, (p) => { listeners.delete(method); resolve(p); })),
    close: () => ws.close(),
  };
}

function seleccionarDocs() {
  const args = new Set(process.argv.slice(2));
  if (args.has("--solo-guia")) return TODOS_LOS_DOCS.filter((d) => d.clave === "guia");
  if (args.has("--solo-manual")) return TODOS_LOS_DOCS.filter((d) => d.clave === "manual");
  return TODOS_LOS_DOCS;
}

async function main() {
  const docs = seleccionarDocs();
  for (const doc of docs) {
    if (!fs.existsSync(doc.html)) {
      throw new Error(`No existe ${doc.html}`);
    }
  }

  const browser = buscarNavegador();
  const { server, puerto } = await iniciarServidorEstatico();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "fy-manual-pdf-"));

  const proc = spawn(
    browser,
    [
      "--headless",
      "--disable-gpu",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );

  let client = null;
  const tmps = [];
  try {
    const browserWsUrl = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("Timeout esperando DevTools de Chromium.")), 15_000);
      let buf = "";
      const onChunk = (chunk) => {
        buf += chunk.toString();
        const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          clearTimeout(t);
          resolve(m[1]);
        }
      };
      proc.stderr.on("data", onChunk);
      proc.stdout.on("data", onChunk);
      proc.once("exit", (code) => {
        clearTimeout(t);
        reject(new Error(`Chromium salió prematuramente (${code}): ${buf.slice(-400)}`));
      });
    });

    const pageWsUrl = await obtenerPageWs(browserWsUrl);
    client = await cdpClient(pageWsUrl);
    await client.send("Page.enable");
    await client.send("Runtime.enable");
    await client.send("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    for (const doc of docs) {
      const tmpPdf = `${doc.pdf}.tmp`;
      tmps.push(tmpPdf);

      const loaded = client.once("Page.loadEventFired");
      await client.send("Page.navigate", { url: `http://127.0.0.1:${puerto}${doc.urlPath}` });
      await loaded;

      // Esperar a que todas las imágenes locales terminen de decodificarse
      await client.send("Runtime.evaluate", {
        awaitPromise: true,
        expression: `Promise.all(Array.from(document.images).map((img) => img.complete ? Promise.resolve() : new Promise((r) => { img.onload = r; img.onerror = r; })))`,
      });
      await new Promise((r) => setTimeout(r, 250));

      const pdf = await client.send("Page.printToPDF", {
        printBackground: true,
        preferCSSPageSize: true,
        displayHeaderFooter: false,
      });
      const buf = Buffer.from(pdf.data, "base64");
      if (buf.length < 50_000 || buf.subarray(0, 5).toString() !== "%PDF-") {
        throw new Error(`El PDF generado parece inválido para ${doc.clave} (${buf.length} bytes).`);
      }
      fs.writeFileSync(tmpPdf, buf);
      fs.renameSync(tmpPdf, doc.pdf);
      console.log(
        `PDF generado desde ${path.relative(RAIZ, doc.html)} -> ${path.relative(RAIZ, doc.pdf)} (${(buf.length / 1024).toFixed(1)} KB)`
      );
    }
  } finally {
    try {
      client?.close();
    } catch {}
    await new Promise((resolve) => {
      if (proc.exitCode !== null || proc.signalCode !== null) return resolve();
      const t = setTimeout(resolve, 1500);
      proc.once("exit", () => {
        clearTimeout(t);
        resolve();
      });
      try {
        proc.kill("SIGKILL");
      } catch {
        clearTimeout(t);
        resolve();
      }
    });
    for (const tmpPdf of tmps) {
      if (fs.existsSync(tmpPdf)) fs.rmSync(tmpPdf, { force: true });
    }
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {}
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
