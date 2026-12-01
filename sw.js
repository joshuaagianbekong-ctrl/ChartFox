/* ChartFox service worker (v2)
 * - Caches the app files so ChartFox opens fast and the shell works offline.
 * - Chat, login, billing and every other call to your Worker always go to the
 *   network (never cached), so accounts and payments stay correct.
 * - Every time you change any file, change CACHE_VERSION (v3, v4...) so
 *   phones download the new version.
 */
const CACHE_VERSION = "chartfox-v14";

const APP_FILES = [
  "./",
  "./index.html",
  "./chartfox.html",
  "./privacy.html",
  "./terms.html",
  "./chatbot.js",
  "./chartbot.js",              // in case your file is spelled this way
  "./chartfox-auth-fix.js",
  "./react.development.js",
  "./react-dom.development.js",
  "./babel.min.js",
  "./fox.jpeg",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) =>
      // Add one by one so a missing file does not break the whole install
      Promise.all(APP_FILES.map((file) => cache.add(file).catch(() => null)))
    )
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  // Only handle files from our own site.
  // Your Cloudflare Worker, Paystack and everything else go straight to network.
  if (url.origin !== self.location.origin) return;

  // Pages: network first, fall back to the saved copy when offline.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
          return res;
        })
        .catch(async () => {
          return (
            (await caches.match(req)) ||
            (await caches.match("./chartfox.html")) ||
            (await caches.match("./")) ||
            Response.error()
          );
        })
    );
    return;
  }

  // Other files: use the saved copy first, refresh it in the background.
  event.respondWith(
    caches.match(req).then((cached) => {
      const fresh = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || fresh;
    })
  );
});
