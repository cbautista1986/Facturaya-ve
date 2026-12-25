// Service Worker seguro de FacturaYa Venezuela (v7.2.1)
// REGLA FISCAL INQUEBRANTABLE: JAMÁS cachea /api/*, /descargar-cf/* ni peticiones POST/PUT/DELETE.
// Solo resguarda la carcasa estática para arranque instantáneo y aviso limpio cuando no hay internet.
const CACHE_NAME = "facturaya-shell-v721";
const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/estilos.css",
  "/logo-oficial.png",
  "/favicon-32x32.png",
  "/favicon.ico",
  "/favicon.svg",
  "/manifest.webmanifest",
  "/pwa-192x192.png",
  "/pwa-512x512.png",
  "/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        SHELL_ASSETS.map((url) =>
          cache.add(new Request(url, { cache: "reload" })).catch(() => {})
        )
      )
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
      .then(() => self.clients.matchAll({ type: "window", includeUncontrolled: true }))
      .then((clients) => {
        for (const client of clients) {
          client.postMessage({ type: "SW_UPDATED", cache: CACHE_NAME });
        }
      })
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "GET_VERSION") {
    event.ports?.[0]?.postMessage({ type: "SW_VERSION", cache: CACHE_NAME });
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Nunca interceptar rutas de API, descargas ni scripts internos de vista previa
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/descargar-cf/") ||
    url.pathname === "/__preview_compat.js" ||
    url.pathname.endsWith(".zip")
  ) {
    return;
  }

  // Estrategia Network-First con revalidación HTTP en HTML/JS/CSS: siempre toma la versión más fresca en producción
  // (evita que la PWA de PC o móvil se quede pegada con caché de disco) y solo recurre al caché si no hay conexión.
  const esShellCodigo =
    req.mode === "navigate" ||
    url.pathname === "/" ||
    /\.(?:html|js|css)$/i.test(url.pathname);
  const reqRed = esShellCodigo ? new Request(req, { cache: "no-cache" }) : req;
  event.respondWith(
    fetch(reqRed)
      .then((res) => {
        if (res && res.ok && res.type === "basic") {
          const copia = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copia)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req, { ignoreSearch: true });
        if (cached) return cached;
        if (req.mode === "navigate") {
          const idx = await caches.match("/index.html", { ignoreSearch: true });
          if (idx) return idx;
        }
        return new Response("Sin conexión a internet. Reconecta para continuar operando FacturaYa Venezuela.", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      })
  );
});
