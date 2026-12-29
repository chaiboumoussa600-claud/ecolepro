/* =========================================================================
   ÉCOLEPRO — app-router.js
   Navigation sans rechargement entre les pages de l'application : le menu
   (sidebar) reste en place, seul le contenu (.dash-main + modales) change.

   Fonctionnement :
     1. Un clic sur un lien vers une page de l'application est intercepté.
     2. La page cible est téléchargée (fetch) et analysée (DOMParser).
     3. .dash-main et les modales de la page sont remplacés ; le titre, le
        lien actif du menu et l'URL (history.pushState) sont mis à jour.
     4. Les scripts communs manquants sont chargés une seule fois, puis le
        script propre à la page (students.js, fees.js...) est réexécuté.

   Garde-fous :
     - Les requêtes Supabase lancées par la page précédente et encore en
       cours ne "reviennent" jamais (leur promesse reste en attente) : elles
       ne peuvent donc pas écrire dans la nouvelle page.
     - Les écouteurs posés par une page sur window/document sont retirés
       quand on la quitte.
     - Au moindre problème, on retombe sur un chargement classique.

   Doit être chargé juste après supabase-client.js, avant les autres scripts.
========================================================================= */

(function () {

    if (!window.history || !window.history.pushState || !window.fetch || !window.DOMParser) return;
    if (window.__ecoleProRouter) return;
    window.__ecoleProRouter = true;

    /* Pages qui partagent le même menu (navigation sans rechargement). */
    const APP_PAGES = [
        "dashboard.html", "students.html", "student-detail.html", "parents.html", "teachers.html",
        "classes.html", "payments.html", "notes.html", "attendance.html",
        "bulletins.html", "reports.html", "settings.html", "notes-quick.html"
    ];

    /* Scripts propres à une page : réexécutés à chaque visite. Tous les
       autres (utilitaires, bibliothèques) ne sont chargés qu'une fois. */
    const PAGE_SCRIPTS = [
        "students.js", "student-detail.js", "parents.js", "teachers.js", "classes.js", "fees.js",
        "payments.js", "notes.js", "attendance.js", "bulletins.js", "reports.js", "settings.js",
        "settings-extra.js", "notes-quick.js"
    ];

    /* Types d'écouteurs window/document considérés comme propres à la page. */
    const PAGE_EVENT_TYPES = [
        "DOMContentLoaded", "load", "beforeunload", "click", "input", "change", "submit",
        "keydown", "keyup", "keypress", "scroll", "resize", "hashchange", "message", "paste",
        "ecolepro:beforenavigate", "ecolepro:samepagepop", "online", "offline"
    ];

    function pageName(url) {
        return decodeURIComponent(url.pathname.split("/").pop() || "");
    }

    if (APP_PAGES.indexOf(pageName(window.location)) === -1) return;

    const loadedScripts = new Set();
    document.querySelectorAll("script[src]").forEach(function (s) { loadedScripts.add(s.getAttribute("src")); });

    const htmlCache = new Map();
    let navId = 0;
    let navigating = false;
    let currentUrl = window.location.href;

    /* =========================================
       1. ÉCOUTEURS DE LA PAGE (window / document)
    ========================================= */

    let recording = false;
    let capturingDomReady = null;     // pendant l'exécution d'un script de page
    const pageListeners = [];

    [window, document].forEach(function (target) {
        const original = target.addEventListener;
        target.addEventListener = function (type, fn, options) {
            if (capturingDomReady && target === document && type === "DOMContentLoaded") {
                capturingDomReady.push(fn);   // exécuté juste après, à la place de l'événement
                return;
            }
            if (recording && (PAGE_EVENT_TYPES.indexOf(type) !== -1 || String(type).indexOf("ecolepro:") === 0)) {
                pageListeners.push([target, type, fn, options]);
            }
            return original.call(this, type, fn, options);
        };
    });

    function removePageListeners() {
        pageListeners.splice(0).forEach(function (l) {
            l[0].removeEventListener(l[1], l[2], l[3]);
        });
    }

    /* =========================================
       2. REQUÊTES SUPABASE DE LA PAGE QUITTÉE
       Le résultat d'une requête lancée avant un changement de page n'est
       jamais transmis : le code de l'ancienne page s'arrête là.
    ========================================= */

    function patchSupabase() {
        if (typeof ecoleProClient === "undefined") return;
        let proto = Object.getPrototypeOf(ecoleProClient.from("schools").select("id"));
        while (proto && !Object.prototype.hasOwnProperty.call(proto, "then")) proto = Object.getPrototypeOf(proto);
        if (!proto || proto.__ecoleProPatched) return;

        const originalThen = proto.then;
        const never = function () { return new Promise(function () {}); };
        proto.then = function (onFulfilled, onRejected) {
            const issuedAt = navId;
            return originalThen.call(this,
                function (res) {
                    if (issuedAt !== navId) return never();
                    return onFulfilled ? onFulfilled(res) : res;
                },
                function (err) {
                    if (issuedAt !== navId) return never();
                    if (onRejected) return onRejected(err);
                    throw err;
                });
        };
        proto.__ecoleProPatched = true;
    }

    try { patchSupabase(); } catch (e) { /* sans effet : la navigation reste fonctionnelle */ }

    /* =========================================
       3. BARRE DE PROGRESSION
    ========================================= */

    const progress = document.createElement("div");
    progress.className = "route-progress";
    progress.setAttribute("data-router", "");

    function startProgress() {
        if (!progress.isConnected) document.body.appendChild(progress);
        progress.classList.remove("done");
        void progress.offsetWidth;
        progress.classList.add("loading");
    }

    function endProgress() {
        progress.classList.add("done");
        setTimeout(function () { progress.classList.remove("loading", "done"); }, 350);
    }

    /* =========================================
       4. CHARGEMENT DES SCRIPTS
    ========================================= */

    function loadExternalScript(src) {
        return new Promise(function (resolve, reject) {
            const el = document.createElement("script");
            el.src = src;
            el.onload = function () { loadedScripts.add(src); resolve(); };
            el.onerror = reject;
            document.body.appendChild(el);
        });
    }

    async function runPageScript(src) {
        const res = await fetch(src, { cache: "no-cache" });
        if (!res.ok) throw new Error("script " + src);
        const code = await res.text();
        const el = document.createElement("script");
        // Portée isolée : le script peut être réexécuté sans conflit de déclarations
        el.textContent = "(function () {\n" + code + "\n})();\n//# sourceURL=" + src;
        el.setAttribute("data-page-script", "");
        document.body.appendChild(el);   // exécution synchrone
        el.remove();
    }

    async function fetchPage(url) {
        const key = url.pathname;
        if (htmlCache.has(key)) return htmlCache.get(key);
        const res = await fetch(url.pathname, { cache: "no-cache" });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const html = await res.text();
        htmlCache.set(key, html);
        return html;
    }

    /* =========================================
       5. NAVIGATION
    ========================================= */

    function isPageNode(node) {
        return node.nodeType === 1 &&
            !node.classList.contains("dash-layout") &&
            !node.classList.contains("dash-overlay") &&
            node.tagName !== "SCRIPT" &&
            !node.hasAttribute("data-router");
    }

    async function navigate(href, push) {
        const target = new URL(href, window.location.href);

        // Une page peut refuser de partir (ex. appel non enregistré)
        const before = new CustomEvent("ecolepro:beforenavigate", { cancelable: true, detail: { url: target.href } });
        if (!window.dispatchEvent(before)) {
            if (!push) history.pushState({ ecolepro: true }, "", currentUrl);
            return;
        }

        if (navigating) return;
        navigating = true;
        startProgress();

        try {
            const html = await fetchPage(target);
            const newDoc = new DOMParser().parseFromString(html, "text/html");
            const newMain = newDoc.querySelector(".dash-main");
            const oldMain = document.querySelector(".dash-main");
            if (!newMain || !oldMain) throw new Error("structure");

            // Scripts déjà présents dans la page (relevés maintenant : au chargement du routeur,
            // les scripts placés après lui n'étaient pas encore lus)
            document.querySelectorAll("script[src]").forEach(function (s) { loadedScripts.add(s.getAttribute("src")); });

            // Scripts communs manquants (bibliothèques, utilitaires) : avant l'échange
            const scripts = Array.from(newDoc.querySelectorAll("script[src]")).map(function (s) { return s.getAttribute("src"); });
            for (const src of scripts) {
                if (PAGE_SCRIPTS.indexOf(src) === -1 && !loadedScripts.has(src)) await loadExternalScript(src);
            }
            // Chart.js tout juste chargé : couleurs du thème (clair / sombre), voir theme.js
            if (typeof window.ecoleProEnsureChartTheme === "function") window.ecoleProEnsureChartTheme();

            // ---- À partir d'ici, l'ancienne page est abandonnée ----
            navId++;
            removePageListeners();

            const sidebar = document.getElementById("dashSidebar");
            const overlay = document.getElementById("dashOverlay");
            if (sidebar) sidebar.classList.remove("open");
            if (overlay) overlay.classList.remove("show");

            // Contenu + modales
            oldMain.replaceWith(document.importNode(newMain, true));
            Array.from(document.body.children).filter(isPageNode).forEach(function (n) { n.remove(); });
            const scriptsAnchor = document.body.querySelector("body > script");
            Array.from(newDoc.body.children).filter(isPageNode).forEach(function (n) {
                document.body.insertBefore(document.importNode(n, true), scriptsAnchor);
            });

            // Styles propres à la page (ex. format d'impression des rapports)
            document.querySelectorAll("head style[data-page-style]").forEach(function (s) { s.remove(); });
            newDoc.querySelectorAll("head style").forEach(function (s) {
                const copy = document.importNode(s, true);
                copy.setAttribute("data-page-style", "");
                document.head.appendChild(copy);
            });

            document.title = newDoc.title;
            document.body.className = newDoc.body.className;

            // Lien actif du menu : celui de la page cible (Élèves pour la fiche élève...)
            const activeLink = newDoc.querySelector(".dash-nav a.active");
            const activeHref = activeLink ? activeLink.getAttribute("href") : null;
            document.querySelectorAll(".dash-nav a").forEach(function (a) {
                a.classList.toggle("active", a.getAttribute("href") === activeHref);
            });

            if (push) history.pushState({ ecolepro: true }, "", target.href);
            currentUrl = target.href;
            window.scrollTo(0, 0);

            // Réactive l'en-tête puis lance le script de la page
            if (typeof initHeaderControls === "function") initHeaderControls();

            capturingDomReady = [];
            for (const src of scripts) {
                if (PAGE_SCRIPTS.indexOf(src) !== -1) await runPageScript(src);
            }
            const handlers = capturingDomReady;
            capturingDomReady = null;
            handlers.forEach(function (fn) {
                try { fn.call(document, new Event("DOMContentLoaded")); } catch (e) { console.error(e); }
            });

            if (document.getElementById("paymentsChart") && typeof initDashboardView === "function") {
                initDashboardView();
            }

            if (target.hash) {
                const anchor = document.getElementById(target.hash.slice(1));
                if (anchor) anchor.scrollIntoView();
            }
        } catch (err) {
            console.warn("Navigation sans rechargement impossible, chargement classique :", err);
            window.location.href = target.href;
            return;
        } finally {
            capturingDomReady = null;
            navigating = false;
            endProgress();
        }
    }

    /* =========================================
       6. INTERCEPTION DES LIENS + HISTORIQUE
    ========================================= */

    document.addEventListener("click", function (event) {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const link = event.target.closest("a[href]");
        if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;

        const url = new URL(link.getAttribute("href"), window.location.href);
        if (url.origin !== window.location.origin) return;
        if (APP_PAGES.indexOf(pageName(url)) === -1) return;
        // Simple ancre dans la même page : comportement normal
        if (url.pathname === window.location.pathname && url.search === window.location.search && url.hash) return;

        event.preventDefault();
        navigate(url.href, true);
    });

    window.addEventListener("popstate", function () {
        if (APP_PAGES.indexOf(pageName(window.location)) === -1) {
            window.location.reload();
            return;
        }
        // Précédent / Suivant sans changer de page (ex. classes.html <-> classes.html?id=...) :
        // la page peut le gérer elle-même en annulant cet événement.
        if (window.location.pathname === new URL(currentUrl).pathname) {
            const samePage = new CustomEvent("ecolepro:samepagepop", { cancelable: true });
            if (!window.dispatchEvent(samePage)) {
                currentUrl = window.location.href;
                return;
            }
        }
        navigate(window.location.href, false);
    });

    history.replaceState({ ecolepro: true }, "", window.location.href);
    document.querySelectorAll("head style").forEach(function (s) { s.setAttribute("data-page-style", ""); });

    // Tout ce qui est posé sur window/document à partir d'ici appartient à la page
    recording = true;

})();
