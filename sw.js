// Offline support: cache the app shell on install, serve it cache-first.
// Bump VERSION whenever any of these files change.
const VERSION = "photoscrub-v1";
const SHELL = [
  "./",
  "index.html",
  "style.css",
  "manifest.webmanifest",
  "src/app.js",
  "src/strip.js",
  "vendor/exifr.mjs",
  "vendor/fflate.mjs",
  "vendor/heic2any.min.js",
  "icons/icon.svg",
  "icons/icon-192.png",
  "icons/icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)),
  );
});
