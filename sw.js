/* ============================================================================
 * DAVI-SEFAZ — Service Worker "Modo Interior 100% Offline"
 * Estratégia:
 *   1. Cache-First instantâneo + Revalidação em segundo plano (Stale-While-Revalidate)
 *      para o App Shell e Banco de Questões -> abre em <100ms mesmo com 0 sinal
 *      ou "sinal zumbi" de 1 barra na estrada/interior.
 *   2. Bypass total para rotas de sincronização (/api/state, /api/sync, Google Apps Script)
 *      para que a Fila Automática controle o envio real sem falso positivo de cache.
 * ============================================================================ */

const CACHE_NAME = "davi-sefaz-interior-v16-99347a4e";

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./app_davi_sefaz.html",
  "./manifest.webmanifest",
  "./pwa_icon.svg",
  "./pwa_icon_192.png",
  "./pwa_icon_512.png"
];

const OPTIONAL_DATA_ASSETS = [
  "./questoes_db.js",
  "./dados_sync/questoes_db.js",
  "./questoes_db.json",
  "./dados_sync/questoes_db.json",
  "./viz_shards_v2/manifest_v2.json",
  "./viz_shards_v2/piloto_10q_v2.json",
  "./viz_shards_v2/lote2_20q_lulu_tec_v32.json",
  "./viz_shards_v2/lote3_20q_lulu_poco_v33.json",
  "./viz_shards_v2/lote4_20q_lulu_poco_v34.json",
  "./viz_shards_v2/a2plus_s1_reforma_trib_v40.json",
  "./viz_shards_v2/a2plus_s2_lteal_aud_v40.json",
  "./viz_shards_v2/a2plus_s3_dirpub_fin_casp_v40.json",
  "./viz_shards_v2/a2plus_s4_econ_matfin_v40.json",
  "./viz_shards_v2/a2plus_s5_dados_estat_v40.json",
  "./viz_shards_v2/a2plus_s6_ia_dev_infra_v40.json",
  "./viz_shards_v2/a3plus_s1_ref_aud_v50.json",
  "./viz_shards_v2/a3plus_s2_lte_fin_econ_dev_v50.json",
  "./viz_shards_v2/a3plus_s3_dados_ia_infra_v50.json"
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.allSettled(
        CORE_ASSETS.map((url) =>
          fetch(url, { cache: "no-cache" }).then((res) => {
            if (res && res.ok) return cache.put(url, res.clone());
          })
        )
      );
      await Promise.allSettled(
        OPTIONAL_DATA_ASSETS.map((url) =>
          fetch(url, { cache: "no-cache" }).then((res) => {
            if (res && res.ok) return cache.put(url, res.clone());
          })
        )
      );
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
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

      // Para navegação HTML (ex.: /app_davi_sefaz.html?gas=...), ignora querystring na busca do cache
      const isNav = req.mode === "navigate" || urlObj.pathname.endsWith(".html") || urlObj.pathname.endsWith("/");
      let cached = await cache.match(req, { ignoreSearch: isNav });

      if (!cached && isNav) {
        cached =
          (await cache.match("./app_davi_sefaz.html", { ignoreSearch: true })) ||
          (await cache.match("./index.html", { ignoreSearch: true })) ||
          (await cache.match("./", { ignoreSearch: true }));
      }

      const fetchFresh = () =>
        fetch(req, { cache: "no-cache" })
          .then((netRes) => {
            if (netRes && netRes.ok && netRes.type === "basic") {
              const cacheKey = isNav && urlObj.search ? urlObj.origin + urlObj.pathname : req;
              cache.put(cacheKey, netRes.clone()).catch(() => {});
            }
            return netRes;
          })
          .catch(() => null);

      // Para HTML principal: tenta rede fresca até 2,5s (atualiza UI na hora no 4G/5G/Wi-Fi); se sem sinal/lento, cai pro cache instantâneo!
      if (isNav) {
        const netOrTimeout = await Promise.race([
          fetchFresh(),
          new Promise((resolve) => setTimeout(() => resolve(null), 2500))
        ]);
        if (netOrTimeout) return netOrTimeout;
        if (cached) return cached;
      }

      if (cached) {
        event.waitUntil(fetchFresh());
        return cached;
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
    event.waitUntil(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        await Promise.allSettled(
          CORE_ASSETS.concat(OPTIONAL_DATA_ASSETS).map((url) =>
            fetch(url, { cache: "no-cache" }).then((res) => {
              if (res && res.ok) return cache.put(url, res.clone());
            })
          )
        );
        if (event.source && event.source.postMessage) {
          event.source.postMessage({ type: "CACHE_WARMED", cacheName: CACHE_NAME });
        }
      })()
    );
  }
});
