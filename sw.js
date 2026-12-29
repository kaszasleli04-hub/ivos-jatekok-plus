"use strict";

const CACHE_NAME = "ivos-jatekok-plus-v1.1.0";
const PRECACHE_ASSETS = [
  "./",
  "./index.html",
  "./hub.css",
  "./hub.js",
  "./manifest.webmanifest",
  "./icons/apple-touch-icon.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./games/top5/index.html",
  "./games/top5/styles.css",
  "./games/top5/app.js",
  "./games/top5/hub-back.js",
  "./games/top5/questions.js",
  "./games/top5/questions_18plus.js",
  "./games/5mp/index.html",
  "./games/5mp/styles.css",
  "./games/5mp/app.js",
  "./games/5mp/prompts.js",
  "./games/szamtipp/index.html",
  "./games/szamtipp/styles.css",
  "./games/szamtipp/app.js",
  "./games/szamtipp/questions.js",
  "./games/vegyes/index.html",
  "./games/vegyes/styles.css",
  "./games/vegyes/app.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === "navigate") {
    event.respondWith(
      caches.match(req, { ignoreSearch: true }).then((cached) => {
        if (cached) return cached;
        return fetch(req).catch(() => caches.match("./index.html"));
      })
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok && res.type === "basic") {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, clone));
        }
        return res;
      });
    })
  );
});
