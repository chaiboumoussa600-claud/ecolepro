/* =========================================================================
   ÉCOLEPRO — theme.js
   Mode clair / sombre.
     - Le thème est déjà posé sur <html data-theme="..."> par le petit script
       en tête de chaque page (pas de flash blanc au chargement).
     - Sans choix de l'utilisateur, on suit le réglage de l'appareil (et ses
       changements). Un clic sur un bouton [data-theme-toggle] fixe le choix,
       mémorisé sur cet appareil.
     - Les graphiques (Chart.js) prennent les couleurs du thème, y compris
       ceux déjà affichés au moment du changement.
   Doit être chargé AVANT app-router.js (ses écouteurs sont permanents).
========================================================================= */

(function () {

    const KEY = "ecolepro_theme";
    const media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

    function savedTheme() {
        try { return localStorage.getItem(KEY); } catch (e) { return null; }
    }

    function systemTheme() {
        return media && media.matches ? "dark" : "light";
    }

    function currentTheme() {
        return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
    }

    function cssVar(name) {
        return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    }

    /* ---- Graphiques ---- */

    function chartColors() {
        return {
            grid: cssVar("--db-border-soft") || "#eef1f6",
            ticks: cssVar("--db-text-muted") || "#9aa2b1",
            text: cssVar("--db-text-secondary") || "#5b6472",
            card: cssVar("--db-card-bg") || "#ffffff"
        };
    }

    // Encre principale (--db-blue) : violette sur papier, claire sur ardoise.
    // Les graphiques écrits avec l'une des deux suivent le mode affiché.
    const INKS = ["#4b2fa8", "#b7a7ff"];

    function inkFor(value) {
        if (Array.isArray(value)) return value.map(inkFor);
        return typeof value === "string" && INKS.indexOf(value.toLowerCase()) !== -1 ? (cssVar("--db-blue") || value) : value;
    }

    const chartThemePlugin = {
        id: "ecoleproTheme",
        beforeUpdate: function (chart) {
            const c = chartColors();
            chart.data.datasets.forEach(function (d) {
                ["borderColor", "backgroundColor", "pointBackgroundColor"].forEach(function (k) {
                    if (d[k] !== undefined) d[k] = inkFor(d[k]);
                });
            });
            const scales = chart.options && chart.options.scales ? chart.options.scales : {};
            Object.keys(scales).forEach(function (k) {
                const s = scales[k];
                if (s.grid && s.grid.display !== false) s.grid.color = c.grid;
                if (s.ticks) s.ticks.color = c.ticks;
            });
            if (chart.options && chart.options.plugins && chart.options.plugins.legend && chart.options.plugins.legend.labels) {
                chart.options.plugins.legend.labels.color = c.text;
            }
            // Courbes : contour des points de la couleur des cartes
            if (chart.config.type === "line") {
                chart.data.datasets.forEach(function (d) { if (d.pointBorderColor) d.pointBorderColor = c.card; });
            }
            // Anneaux (donut) : séparateurs de la couleur des cartes
            if (chart.config.type === "doughnut" || chart.config.type === "pie") {
                chart.data.datasets.forEach(function (d) { d.borderColor = c.card; });
            }
        }
    };

    let pluginRegistered = false;

    function ensureChartTheme() {
        if (pluginRegistered || !window.Chart || !window.Chart.register) return;
        window.Chart.register(chartThemePlugin);
        pluginRegistered = true;
    }

    function refreshCharts() {
        ensureChartTheme();
        if (!window.Chart || !window.Chart.instances) return;
        Object.keys(window.Chart.instances).forEach(function (id) {
            try { window.Chart.instances[id].update("none"); } catch (e) { /* graphique détaché */ }
        });
    }

    // Appelé par app-router.js après le chargement de Chart.js sur une nouvelle page
    window.ecoleProEnsureChartTheme = ensureChartTheme;

    /* ---- Boutons ---- */

    function updateButtons() {
        const dark = currentTheme() === "dark";
        document.querySelectorAll("[data-theme-toggle]").forEach(function (btn) {
            const icon = btn.querySelector("i");
            const label = btn.querySelector("span");
            if (icon) icon.className = dark ? "fa-solid fa-sun" : "fa-solid fa-moon";
            if (label) label.textContent = dark ? "Mode clair" : "Mode sombre";
            btn.setAttribute("aria-pressed", dark ? "true" : "false");
            btn.setAttribute("title", dark ? "Passer en mode clair" : "Passer en mode sombre");
        });
    }

    function applyTheme(theme) {
        document.documentElement.setAttribute("data-theme", theme);
        updateButtons();
        refreshCharts();
        window.dispatchEvent(new CustomEvent("ecolepro:themechange", { detail: theme }));
    }

    function toggleTheme() {
        const next = currentTheme() === "dark" ? "light" : "dark";
        try { localStorage.setItem(KEY, next); } catch (e) { /* stockage indisponible */ }
        applyTheme(next);
    }

    window.ecoleProToggleTheme = toggleTheme;

    // Délégation : marche aussi pour les boutons ajoutés plus tard
    document.addEventListener("click", function (event) {
        const btn = event.target.closest && event.target.closest("[data-theme-toggle]");
        if (!btn) return;
        event.preventDefault();
        toggleTheme();
    });

    // Réglage de l'appareil modifié : suivi tant que l'utilisateur n'a rien choisi
    if (media) {
        const onSystemChange = function () { if (!savedTheme()) applyTheme(systemTheme()); };
        if (media.addEventListener) media.addEventListener("change", onSystemChange);
        else if (media.addListener) media.addListener(onSystemChange);
    }

    // Filet de sécurité si le script de tête n'a pas tourné
    if (!document.documentElement.getAttribute("data-theme")) {
        const saved = savedTheme();
        document.documentElement.setAttribute("data-theme", saved === "dark" || saved === "light" ? saved : systemTheme());
    }

    ensureChartTheme();
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", function () { ensureChartTheme(); updateButtons(); });
    } else {
        updateButtons();
    }

})();
