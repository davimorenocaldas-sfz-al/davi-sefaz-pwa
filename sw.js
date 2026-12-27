/* ============================================================================
 * DAVI-SEFAZ — Service Worker "Modo Interior 100% Offline"
 * Estratégia:
 *   1. Cache-First instantâneo + Revalidação em segundo plano (Stale-While-Revalidate)
 *      para o App Shell e Banco de Questões -> abre em <100ms mesmo com 0 sinal
 *      ou "sinal zumbi" de 1 barra na estrada/interior.
 *   2. Bypass total para rotas de sincronização (/api/state, /api/sync, Google Apps Script)
 *      para que a Fila Automática controle o envio real sem falso positivo de cache.
 * ============================================================================ */

const CACHE_NAME = "davi-sefaz-interior-v16-2e58951b";

const CORE_ASSETS = [
  "./",
  "./manifest.webmanifest",
  "./pwa_icon.svg",
  "./pwa_icon_192.png",
  "./pwa_icon_512.png"
];

const OPTIONAL_DATA_ASSETS = [];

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
          if (k !== CACHE_NAME && k.startsWith("davi-sefaz-")) {
            return caches.delete(k);
          }
        })
      );
      await self.clients.claim();
    })()
  );
});

function isSyncOrApiRequest(urlObj, request) {
  if (request.method !== "GET") return true;
  const href = urlObj.href;
  const path = urlObj.pathname;
  if (path.includes("/api/state") || path.includes("/api/sync")) return true;
  if (href.includes("script.google.com") || href.includes("googleusercontent.com")) return true;
  return false;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  let urlObj;
  try {
    urlObj = new URL(req.url);
  } catch (e) {
    return;
  }

  if (isSyncOrApiRequest(urlObj, req)) {
    return; // Rede direta; a fila offline do app gerencia quedas de sinal
  }

  // Apenas recursos da mesma origem
  if (urlObj.origin !== self.location.origin) {
    return;
  }

  // Sub-app independente Modo Discursiva P3 (/p3/) possui Service Worker e CacheStorage próprios
  if (urlObj.pathname.includes("/p3/") || urlObj.pathname.endsWith("/p3")) {
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);

      // Para navegação HTML (./, index.html, app_davi_sefaz.html), normaliza na chave canônica "./"
      const isNav = req.mode === "navigate" || urlObj.pathname.endsWith(".html") || urlObj.pathname.endsWith("/");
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

      // Cache-First instantâneo (<30ms) + Stale-While-Revalidate em segundo plano (sem bloqueio de rede)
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
        "<!DOCTYPE html><html lang='pt-BR'><head><meta charset='UTF-8'><title>FuturoAFE_AL 2.2 Offline</title></head>" +
          "<body style='background:#0b1120;color:#f1f5f9;font-family:sans-serif;padding:24px;text-align:center;'>" +
          "<h2>📡 Modo Interior Offline</h2><p>Abra o aplicativo FuturoAFE_AL 2.2 uma primeira vez com internet para gravar as questões no aparelho.</p></body></html>",
        { headers: { "Content-Type": "text/html; charset=utf-8" } }
      );
    })()
  );
});

self.addEventListener("message", (event) => {
  if (!event.data) return;
  if (event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  } else if (event.data.type === "WARM_CACHE") {
    const force = Boolean(event.data && event.data.force);
    event.waitUntil(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        await Promise.allSettled(
          CORE_ASSETS.concat(OPTIONAL_DATA_ASSETS).map(async (url) => {
            if (!force) {
              const hit = await cache.match(url, { ignoreSearch: url === "./" });
              if (hit) return;
            }
            const res = await fetch(url, { cache: "no-cache" });
            if (res && res.ok) return cache.put(url, res.clone());
          })
        );
        if (event.source && event.source.postMessage) {
          event.source.postMessage({ type: "CACHE_WARMED", cacheName: CACHE_NAME });
        }
      })()
    );
  }
});
