/* ==================================================================
   sw.js — service worker = the reason this works offline.

   On install it downloads the "app shell" into Cache Storage.
   Afterwards it answers requests from cache first (fast + offline),
   and caches any other local asset the first time it is used.
   ================================================================== */

const CACHE = "md-viewer-v4";
const KATEX_FONTS = [
  "KaTeX_AMS-Regular", "KaTeX_Caligraphic-Bold", "KaTeX_Caligraphic-Regular",
  "KaTeX_Fraktur-Bold", "KaTeX_Fraktur-Regular", "KaTeX_Main-Bold",
  "KaTeX_Main-BoldItalic", "KaTeX_Main-Italic", "KaTeX_Main-Regular",
  "KaTeX_Math-BoldItalic", "KaTeX_Math-Italic", "KaTeX_SansSerif-Bold",
  "KaTeX_SansSerif-Italic", "KaTeX_SansSerif-Regular", "KaTeX_Script-Regular",
  "KaTeX_Size1-Regular", "KaTeX_Size2-Regular", "KaTeX_Size3-Regular",
  "KaTeX_Size4-Regular", "KaTeX_Typewriter-Regular",
].map((n) => "./vendor/vditor/dist/js/katex/fonts/" + n + ".woff2");

const CORE = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./reader.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",

  "./vendor/vditor/dist/index.css",
  "./vendor/vditor/dist/method.min.js",
  "./vendor/vditor/dist/js/lute/lute.min.js",
  "./vendor/vditor/dist/js/i18n/en_US.js",
  "./vendor/vditor/dist/js/icons/ant.js",

  "./vendor/vditor/dist/css/content-theme/light.css",
  "./vendor/vditor/dist/css/content-theme/dark.css",
  "./vendor/vditor/dist/css/content-theme/ant-design.css",

  "./vendor/vditor/dist/js/highlight.js/highlight.min.js",
  "./vendor/vditor/dist/js/highlight.js/styles/github.min.css",
  "./vendor/vditor/dist/js/highlight.js/styles/atom-one-dark.min.css",

  "./vendor/vditor/dist/js/katex/katex.min.js",
  "./vendor/vditor/dist/js/katex/katex.min.css",
  ...KATEX_FONTS,
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(CORE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // never touch third-party traffic

  // Navigating to the app: try network first so updates arrive, but fall back offline.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put("./index.html", copy));
          return response;
        })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }

  // App shell (our own JS/CSS) is network-first: code changes land on reload,
  // but a cached copy still saves us when offline.
  if (!url.pathname.includes("/vendor/")) {
    event.respondWith(
      fetch(req)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(req, copy));
          }
          return response;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // Vendored Vditor files never change without a version bump: cache-first.
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((response) => {
        if (response && response.status === 200) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return response;
      });
    })
  );
});
