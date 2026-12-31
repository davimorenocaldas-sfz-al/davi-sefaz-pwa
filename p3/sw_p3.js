/* ============================================================================
 * FuturoAFE_AL P3 — Service Worker Independente ("Modo Rua 100% Offline")
 * Escopo isolado: ./ (subpasta /p3/)
 * Prefixo de CacheStorage exclusivo: "futuroafe-p3-" (100% disjunto do cache
 * "davi-sefaz-interior-*" do PWA principal para coexistência sem interferência).
 * ============================================================================ */

const CACHE_NAME = "futuroafe-p3-v1-854a3fee";

const CORE_ASSETS = [
  "./",
  "./p3_db.js",
  "./manifest.webmanifest",
  "./pwa_p3_icon.svg",
  "./pwa_p3_icon_192.png",
  "./pwa_p3_icon_512.png"
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.allSettled(
        CORE_ASSETS.map(async (url) => {
          const hit = await cache.match(url, { ignoreSearch: url === "./" });
          if (hit) return;
          const res = await fetch(url, { cache: "no-cache" });
          if (res && res.ok) await cache.put(url, res.clone());
        })
      );
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      if (self.registration && self.registration.navigationPreload) {
        try { await self.registration.navigationPreload.disable(); } catch (_) {}
      }
      const keys = await caches.keys();
      await Promise.all(
        keys.map((k) => {
          // Limpa ESTRITAMENTE caches antigos do Modo P3, jamais tocando no PWA Objetiva
          if (k !== CACHE_NAME && k.startsWith("futuroafe-p3-")) {
            return caches.delete(k);
          }
        })
      );
      await self.clients.claim();
      const allClients = await self.clients.matchAll({ type: "window" });
      for (const client of allClients) {
        client.postMessage({ type: "P3_SW_ACTIVATED", cacheName: CACHE_NAME });
      }
    })()
  );
});

function isSyncOrExternalApi(urlObj, request) {
  if (request.method !== "GET") return true;
  const href = urlObj.href;
  const path = urlObj.pathname;
  if (path.includes("/api/")) return true;
  if (href.includes("script.google.com") || href.includes("googleusercontent.com")) return true;
  return false;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  let urlObj;
  try {
    urlObj = new URL(req.url);
  } catch (_) {
    return;
  }

  if (isSyncOrExternalApi(urlObj, req)) return;
  if (urlObj.origin !== self.location.origin) return;

  // Não intercepta navegação para fora de /p3/ (ex.: botão 🎯 Modo Objetiva -> ../)
  if (!urlObj.pathname.includes("/p3/") && !urlObj.pathname.endsWith("/p3")) {
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const isNav = req.mode === "navigate" || urlObj.pathname.endsWith(".html") || urlObj.pathname.endsWith("/") || urlObj.pathname.endsWith("/p3");
      const isStaticIconOrManifest = /\.(?:png|svg|ico|webmanifest)$/i.test(urlObj.pathname);
      let cached = isNav
        ? ((await cache.match("./", { ignoreSearch: true })) || (await cache.match(req, { ignoreSearch: true })))
        : ((await cache.match(req, { ignoreSearch: false })) || (isStaticIconOrManifest ? (await cache.match(req, { ignoreSearch: true })) : null));

      const fetchFresh = () =>
        fetch(isNav ? "./" : req, { cache: "no-cache" })
          .then((netRes) => {
            if (netRes && netRes.ok && netRes.type === "basic") {
              const cacheKey = isNav ? "./" : req;
              cache.put(cacheKey, netRes.clone()).catch(() => {});
            }
            return netRes;
          })
          .catch(() => null);

      // Instant Cache-First (<30ms) + background Stale-While-Revalidate (ETag/304)
      if (cached) {
        event.waitUntil(fetchFresh());
        return cached;
      }

      if (isNav && event.preloadResponse) {
        try {
          const preloaded = await event.preloadResponse;
          if (preloaded && preloaded.ok && preloaded.type === "basic") {
            cache.put("./", preloaded.clone()).catch(() => {});
            return preloaded;
          }
        } catch (_) {}
      }

      const netRes = await fetchFresh();
      if (netRes) return netRes;

      return new Response(
        "<!DOCTYPE html><html lang='pt-BR'><head><meta charset='UTF-8'><title>AFE_AL P3 Offline</title></head>" +
          "<body style='background:#151413;color:#e3ddd1;font-family:sans-serif;padding:24px;text-align:center;'>" +
          "<h2>📡 Modo Rua P3 Offline</h2><p>Abra o aplicativo FuturoAFE P3 uma primeira vez com conexão para gravar as questões discursivas no aparelho.</p></body></html>",
        { headers: { "Content-Type": "text/html; charset=utf-8" } }
      );
    })()
  );
});

self.addEventListener("message", (event) => {
  if (!event.data) return;
  if (event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  } else if (event.data.type === "WARM_CACHE_P3") {
    const force = Boolean(event.data && event.data.force);
    event.waitUntil(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        await Promise.allSettled(
          CORE_ASSETS.map(async (url) => {
            if (!force) {
              const hit = await cache.match(url, { ignoreSearch: url === "./" });
              if (hit) return;
            }
            const res = await fetch(url, { cache: "no-cache" });
            if (res && res.ok) return cache.put(url, res.clone());
          })
        );
        if (event.source && event.source.postMessage) {
          event.source.postMessage({ type: "P3_CACHE_WARMED", cacheName: CACHE_NAME });
        }
      })()
    );
  }
});
