// Offline helper for the radar. Keeps the game page working with a weak signal (day 7, near the boxes):
// - the page, styles, scripts, fonts and game data: network first, saved copy when the network fails
//   (so a new game file always wins when online);
// - map tiles: saved as she views them, served from the saved copy next time (fast, works offline);
// - place search and anything else: untouched (always live).
const SHELL = "radar-shell-v23";
const TILES = "radar-tiles-v1";
const MAX_TILES = 3000;
const FILES = ["./", "index.html", "manifest.webmanifest", "css/theme.css", "css/app.css", "vendor/leaflet.css",
  "vendor/leaflet.js", "vendor/geographiclib-geodesic.min.js", "fonts/VT323-subset.woff2",
  "js/app.js", "js/audio.js", "js/crypto.js", "js/dither.js", "js/gate.js", "js/geo.js", "js/link.js", "js/radar.js", "js/search.js",
  "js/radius.js", "js/state.js", "js/trace.js", "js/words.js", "data/game.enc.json", "icons/icon-192.png"];
const TILE_HOSTS = ["server.arcgisonline.com", "tile.openstreetmap.org"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => Promise.all(FILES.map((f) => c.add(f).catch(() => null)))));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => ![SHELL, TILES].includes(k)).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// always ask the server whether the file changed: GitHub lets browsers reuse old copies for 10 minutes,
// which showed the owner an old page after an update (unchanged files cost only a tiny answer)
const fresh = (req) => fetch(req.url, { cache: "no-cache", credentials: "same-origin" })
  .then((res) => (res.redirected && req.mode === "navigate" ? Response.redirect(res.url) : res));   // a page may not come from a followed redirect

// network first, but a very slow network (4 s) gives way to the saved copy
async function networkFirst(req) {
  const cache = await caches.open(SHELL);
  const net = fresh(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; });
  try {
    return await Promise.race([net, new Promise((_, no) => setTimeout(no, 4000))]);
  } catch {
    const saved = await cache.match(req, { ignoreSearch: true });
    return saved || net.catch(() => Response.error());
  }
}

let puts = 0;
async function tileFirst(req) {
  const cache = await caches.open(TILES);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    await cache.put(req, res.clone());
    if (++puts % 200 === 0) trim(cache);
  }
  return res;
}

async function trim(cache) {
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_TILES))) await cache.delete(k);
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (url.pathname.startsWith("/api/")) return;   // live link: never saved
    // the owner's pages are never kept, and always the newest version
    if (/settings|\/puzzle\/|play\.js|pieces|vendor\/(three|manifold)/.test(url.pathname)) { e.respondWith(fresh(req)); return; }
    e.respondWith(networkFirst(req));
  } else if (TILE_HOSTS.includes(url.hostname)) {
    e.respondWith(tileFirst(req));
  }
});
