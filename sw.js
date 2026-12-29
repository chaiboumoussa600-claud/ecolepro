/* =========================================================================
   ÉCOLEPRO — sw.js (service worker : toute l'application hors connexion)
   Rôle : garder sur l'appareil les pages et fichiers de l'application pour
   pouvoir l'ouvrir sans connexion. Les DONNÉES (élèves, notes, paiements...)
   ne passent pas par ici : offline-db.js les garde dans le navigateur et met
   les envois en attente hors connexion.

   Stratégies :
     - fichiers de l'application (APP_SHELL) : réseau d'abord (toujours la
       dernière version en ligne), copie locale si hors connexion ; les pages
       publiques (accueil, inscription...) ne sont pas touchées
     - bibliothèques CDN : copie locale, mise à jour en arrière-plan
     - API Supabase      : jamais mise en cache (toujours le réseau)

   Après une modification des fichiers du site, augmenter VERSION pour que
   les téléphones récupèrent la nouvelle version.
========================================================================= */

const VERSION = "ecolepro-liste-v3";

// Toutes les pages et tous les fichiers de l'application (pas les pages publiques :
// accueil, inscription, espace parent, qui demandent Internet de toute façon).
const APP_SHELL = [
    "login.html",
    "attendance.html",
    "bulletin-print.html",
    "bulletins.html",
    "classes.html",
    "dashboard.html",
    "liste.html",
    "notes-quick.html",
    "notes.html",
    "parents.html",
    "payments.html",
    "receipt.html",
    "reports.html",
    "settings.html",
    "student-card.html",
    "student-detail.html",
    "students.html",
    "teachers.html",
    "app-router.js",
    "attendance.js",
    "bulletin-print.js",
    "bulletin-template.js",
    "bulletin-utils.js",
    "bulletins.js",
    "card-template.js",
    "classes.js",
    "csv-import.js",
    "dashboard.js",
    "fees.js",
    "liste.js",
    "notes-quick.js",
    "notes.js",
    "offline-db.js",
    "parent.js",
    "parents.js",
    "payments.js",
    "photo-upload.js",
    "receipt.js",
    "reports.js",
    "school-utils.js",
    "settings-extra.js",
    "settings.js",
    "student-card.js",
    "student-detail.js",
    "students.js",
    "supabase-client.js",
    "teachers.js",
    "theme.js",
    "dashboard.css",
    "theme-cahier.css",
    "manifest.webmanifest",
    "images/icon-192.png",
    "images/icon-512.png",
    "images/icon-180.png"
];

const CDN_HOSTS = ["cdn.jsdelivr.net", "cdnjs.cloudflare.com", "fonts.googleapis.com", "fonts.gstatic.com"];

self.addEventListener("install", function (event) {
    event.waitUntil(
        caches.open(VERSION).then(function (cache) { return cache.addAll(APP_SHELL); }).then(function () { return self.skipWaiting(); })
    );
});

self.addEventListener("activate", function (event) {
    event.waitUntil(
        caches.keys().then(function (keys) {
            return Promise.all(keys.filter(function (k) { return k.indexOf("ecolepro-liste-") === 0 && k !== VERSION; })
                .map(function (k) { return caches.delete(k); }));
        }).then(function () { return self.clients.claim(); })
    );
});

function staleWhileRevalidate(request) {
    return caches.open(VERSION).then(function (cache) {
        return cache.match(request).then(function (cached) {
            const network = fetch(request).then(function (response) {
                if (response && (response.ok || response.type === "opaque")) cache.put(request, response.clone());
                return response;
            }).catch(function () { return cached; });
            return cached || network;
        });
    });
}

function networkFirst(request) {
    return fetch(request).then(function (response) {
        if (response && response.ok) {
            const copy = response.clone();
            caches.open(VERSION).then(function (cache) { cache.put(request, copy); });
        }
        return response;
    }).catch(function () {
        return caches.match(request, { ignoreSearch: true }).then(function (cached) {
            return cached || (request.mode === "navigate" ? caches.match("liste.html") : undefined);
        });
    });
}

self.addEventListener("fetch", function (event) {
    const request = event.request;
    if (request.method !== "GET") return;

    const url = new URL(request.url);

    // API Supabase (données, connexion) : toujours le réseau, jamais de cache
    if (url.hostname.endsWith(".supabase.co")) return;

    if (url.origin === self.location.origin) {
        // Uniquement les fichiers de l'application, en "réseau d'abord" : en ligne on a
        // toujours la dernière version (y compris pour les autres pages qui partagent
        // dashboard.css / theme.js), la copie locale ne sert que hors connexion.
        const file = url.pathname.split("/").pop() || "liste.html";
        const inShell = APP_SHELL.some(function (p) { return url.pathname.endsWith("/" + p) || p === file; });
        if (inShell) event.respondWith(networkFirst(request));
        return;   // autres pages de l'application : comportement normal du navigateur
    }

    if (CDN_HOSTS.indexOf(url.hostname) !== -1) {
        event.respondWith(staleWhileRevalidate(request));
    }
});
