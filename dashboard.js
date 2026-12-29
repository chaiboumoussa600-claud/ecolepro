/* =========================================================================
   ÉCOLEPRO — dashboard.js
   Sidebar commune à toutes les pages (menu mobile, réduction, déconnexion,
   plein écran) + vue du tableau de bord, branchée sur les vraies données.
========================================================================= */

/* =========================================================================
   INITIALISATION GLOBALE DE LA SIDEBAR
   Contrairement aux vues (dashboard/students/...), ceci doit s'exécuter
   UNE SEULE FOIS au démarrage de l'app, peu importe quelle vue s'affiche
   en premier — pas à chaque changement de vue.
========================================================================= */

function initSidebarGlobal() {

    /* =========================================
       MENU MOBILE (fermeture : overlay ; ouverture : bouton de l'en-tête,
       voir initHeaderControls)
    ========================================= */

    const sidebar = document.getElementById("dashSidebar");
    const overlay = document.getElementById("dashOverlay");

    if (overlay) {
        overlay.addEventListener("click", function () {
            sidebar.classList.remove("open");
            overlay.classList.remove("show");
        });
    }

    /* =========================================
       MODULES PAS ENCORE DISPONIBLES (ex. Messages)
    ========================================= */

    document.querySelectorAll(".dash-nav a.nav-soon").forEach(function (link) {
        link.addEventListener("click", function (event) {
            event.preventDefault();
        });
    });

    /* =========================================
       RÉDUIRE LA SIDEBAR (persisté)
    ========================================= */

    const collapseBtn = document.getElementById("collapseBtn");
    if (collapseBtn && sidebar) {
        collapseBtn.addEventListener("click", function () {
            const isCollapsed = sidebar.classList.toggle("collapsed");
            localStorage.setItem("ecolepro_sidebar_collapsed", isCollapsed ? "1" : "0");
        });
    }

    /* =========================================
       DÉCONNEXION RAPIDE
    ========================================= */

    const logoutBtn = document.getElementById("sidebarLogoutBtn");
    if (logoutBtn) {
        logoutBtn.addEventListener("click", async function () {
            if (typeof ecoleProClient !== "undefined") {
                await ecoleProClient.auth.signOut();
            }
            window.location.href = "login.html";
        });
    }

    initHeaderControls();
}

/* =========================================================================
   EN-TÊTE DE PAGE (bouton menu mobile, plein écran)
   L'en-tête fait partie du contenu remplacé à chaque changement de page
   (app-router.js) : ces boutons sont donc réactivés après chaque navigation.
========================================================================= */

function initHeaderControls() {

    const sidebar = document.getElementById("dashSidebar");
    const overlay = document.getElementById("dashOverlay");
    const menuToggle = document.getElementById("dashMenuToggle");

    if (menuToggle && sidebar) {
        menuToggle.addEventListener("click", function () {
            const open = !sidebar.classList.contains("open");
            sidebar.classList.toggle("open", open);
            if (overlay) overlay.classList.toggle("show", open);
        });
    }

    const fullscreenBtn = document.getElementById("dashFullscreenBtn");
    if (fullscreenBtn) {
        fullscreenBtn.addEventListener("click", function () {
            const icon = fullscreenBtn.querySelector("i");
            if (!document.fullscreenElement) {
                document.documentElement.requestFullscreen().catch(function () {});
                icon.classList.remove("fa-expand");
                icon.classList.add("fa-compress");
            } else {
                document.exitFullscreen();
                icon.classList.remove("fa-compress");
                icon.classList.add("fa-expand");
            }
        });
    }
}

/* =========================================================================
   VUE : TABLEAU DE BORD (données réelles : élèves, enseignants,
   paiements scolaires, frais, présences). Règles de calcul partagées :
   school-utils.js.
========================================================================= */

async function initDashboardView() {

    const esc = schoolEscape;

    /* =========================================
       COMPTEURS ANIMÉS
    ========================================= */

    function animateCounter(el, target) {
        const suffix = el.getAttribute("data-suffix") || "";
        const duration = 1200;
        const start = performance.now();

        function step(now) {
            const progress = Math.min((now - start) / duration, 1);
            const eased = 1 - Math.pow(1 - progress, 3);
            el.textContent = Math.round(target * eased).toLocaleString("fr-FR") + suffix;
            if (progress < 1) requestAnimationFrame(step);
        }
        requestAnimationFrame(step);
    }

    function setCount(id, value) {
        const el = document.getElementById(id);
        if (el) animateCounter(el, value);
    }

    function setDelta(id, text, direction) {
        const el = document.getElementById(id);
        if (!el) return;
        if (!text) { el.innerHTML = ""; return; }
        el.className = "kpi-delta" + (direction ? " " + direction : "");
        el.innerHTML = (direction === "up" ? '<i class="fa-solid fa-arrow-up"></i> ' : direction === "down" ? '<i class="fa-solid fa-arrow-down"></i> ' : "") + esc(text);
    }

    /* =========================================
       SESSION + ÉCOLE
    ========================================= */

    const profile = await schoolRequireSession();
    if (!profile) return;
    const schoolId = profile.school_id;
    const schoolName = profile.schools ? profile.schools.name : "École";
    document.getElementById("headerSchoolName").textContent = schoolName;
    document.getElementById("topSchoolName").textContent = schoolName;
    document.getElementById("footerYear").textContent = new Date().getFullYear();

    /* =========================================
       CHARGEMENT
    ========================================= */

    const today = schoolTodayIso();
    const monthKey = today.slice(0, 7);
    const monthStart = monthKey + "-01";
    const year = schoolCurrentYear();

    const [studentsRes, teachersRes, classesRes, feesRes, paymentsRes, notifRes] = await Promise.all([
        schoolFetchAll(function () { return ecoleProClient.from("students").select("id, first_name, last_name, class_name, status, created_at").eq("school_id", schoolId).order("id"); }),
        schoolFetchAll(function () { return ecoleProClient.from("teachers").select("id, status, created_at").eq("school_id", schoolId).order("id"); }),
        ecoleProClient.from("classes").select("name, level").eq("school_id", schoolId),
        schoolFetchAll(function () { return ecoleProClient.from("fees").select("*").eq("school_id", schoolId).order("id"); }),
        schoolFetchAll(function () { return ecoleProClient.from("school_payments").select("id, receipt_number, student_id, fee_id, class_name, amount, status, paid_at, recorded_by_name, created_at").eq("school_id", schoolId).order("id"); }),
        ecoleProClient.from("saas_notifications").select("id", { count: "exact", head: true }).eq("school_id", schoolId).eq("is_read", false)
    ]);

    const students = studentsRes.data || [];
    const active = students.filter(function (s) { return s.status === "actif"; });
    const teachers = teachersRes.data || [];
    const classes = classesRes.data || [];
    const fees = feesRes.data || [];
    const payments = paymentsRes.data || [];
    const validPayments = payments.filter(function (p) { return p.status !== "annule"; });

    if (notifRes && notifRes.count) {
        const badge = document.getElementById("notifBadge");
        badge.textContent = notifRes.count;
        badge.style.display = "";
    }

    /* =========================================
       KPI
    ========================================= */

    function createdThisMonth(list) {
        return list.filter(function (x) { return (x.created_at || "").slice(0, 7) === monthKey; }).length;
    }

    setCount("kpiStudents", active.length);
    const newStudents = createdThisMonth(students);
    setDelta("kpiStudentsDelta", newStudents ? "+" + newStudents + " ce mois" : "Aucun nouvel élève ce mois", newStudents ? "up" : "");

    const activeTeachers = teachers.filter(function (t) { return t.status !== "inactif"; });
    setCount("kpiTeachers", activeTeachers.length);
    const newTeachers = createdThisMonth(teachers);
    setDelta("kpiTeachersDelta", newTeachers ? "+" + newTeachers + " ce mois" : "Aucun nouveau ce mois", newTeachers ? "up" : "");

    function sumOf(list) { return list.reduce(function (s, p) { return s + (parseFloat(p.amount) || 0); }, 0); }

    const prev = new Date(); prev.setDate(1); prev.setMonth(prev.getMonth() - 1);
    const prevKey = prev.getFullYear() + "-" + String(prev.getMonth() + 1).padStart(2, "0");
    const thisMonthTotal = sumOf(validPayments.filter(function (p) { return (p.paid_at || "").slice(0, 7) === monthKey; }));
    const prevMonthTotal = sumOf(validPayments.filter(function (p) { return (p.paid_at || "").slice(0, 7) === prevKey; }));
    setCount("kpiPayments", thisMonthTotal);
    if (prevMonthTotal > 0) {
        const pct = Math.round((thisMonthTotal - prevMonthTotal) / prevMonthTotal * 100);
        setDelta("kpiPaymentsDelta", (pct >= 0 ? "+" : "") + pct + "% vs mois dernier", pct >= 0 ? "up" : "down");
    } else {
        setDelta("kpiPaymentsDelta", paymentsRes.error ? "Module Paiements non installé" : "", "");
    }

    const yearFees = fees.filter(function (f) { return !f.school_year || f.school_year === year; });
    const yearFeeIds = new Set(yearFees.map(function (f) { return f.id; }));
    const yearPayments = validPayments.filter(function (p) { return !p.fee_id || yearFeeIds.has(p.fee_id); });
    let unpaid = 0, debtors = 0;
    active.forEach(function (s) {
        const balance = schoolStudentFinance(s, yearFees, yearPayments, year).balance;
        unpaid += balance;
        if (balance > 0) debtors++;
    });
    setCount("kpiUnpaid", unpaid);
    setDelta("kpiUnpaidDelta", yearFees.length ? debtors + " élève" + (debtors > 1 ? "s" : "") + " concerné" + (debtors > 1 ? "s" : "") : "Aucun frais défini", debtors ? "down" : "");

    /* =========================================
       GRAPHIQUE : ÉVOLUTION DES PAIEMENTS
    ========================================= */

    let paymentsChart = null;

    function chartSeries(range) {
        if (range === "year") {
            const labels = [], data = [];
            for (let i = 11; i >= 0; i--) {
                const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i);
                const key = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
                labels.push(d.toLocaleDateString("fr-FR", { month: "short", year: "2-digit" }));
                data.push(sumOf(validPayments.filter(function (p) { return (p.paid_at || "").slice(0, 7) === key; })));
            }
            return { labels: labels, data: data };
        }
        // Ce mois : cumul jour par jour jusqu'à aujourd'hui
        const labels = [], data = [];
        const day = parseInt(today.slice(8, 10), 10);
        const monthLabel = new Date().toLocaleDateString("fr-FR", { month: "short" });
        let cumul = 0;
        for (let d = 1; d <= day; d++) {
            const key = monthKey + "-" + String(d).padStart(2, "0");
            cumul += sumOf(validPayments.filter(function (p) { return p.paid_at === key; }));
            labels.push(d + " " + monthLabel);
            data.push(cumul);
        }
        return { labels: labels, data: data };
    }

    function drawPaymentsChart() {
        const ctx = document.getElementById("paymentsChart");
        if (!ctx || !window.Chart) return;
        const series = chartSeries(document.getElementById("paymentsRange").value);

        const gradient = ctx.getContext("2d").createLinearGradient(0, 0, 0, 220);
        gradient.addColorStop(0, "rgba(75, 47, 168, 0.20)");
        gradient.addColorStop(1, "rgba(75, 47, 168, 0.00)");

        if (paymentsChart) paymentsChart.destroy();
        paymentsChart = new Chart(ctx, {
            type: "line",
            data: {
                labels: series.labels,
                datasets: [{
                    label: "Paiements",
                    data: series.data,
                    borderColor: "#4b2fa8",
                    backgroundColor: gradient,
                    borderWidth: 2.5,
                    pointBackgroundColor: "#4b2fa8",
                    pointBorderColor: "#ffffff",
                    pointBorderWidth: 2,
                    pointRadius: series.labels.length > 15 ? 2 : 4,
                    pointHoverRadius: 6,
                    tension: 0.35,
                    fill: true
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                animation: { duration: 1000, easing: "easeOutQuart" },
                interaction: { intersect: false, mode: "index" },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        backgroundColor: "#171b23",
                        padding: 10,
                        cornerRadius: 8,
                        displayColors: false,
                        callbacks: { label: function (c) { return schoolFormatMoney(c.parsed.y); } }
                    }
                },
                scales: {
                    x: { grid: { display: false }, ticks: { font: { family: "DM Sans", size: 11.5 }, color: "#9aa2b1", maxTicksLimit: 8 } },
                    y: {
                        beginAtZero: true,
                        grid: { color: "#eef1f6" },
                        ticks: {
                            font: { family: "DM Sans", size: 11.5 },
                            color: "#9aa2b1",
                            callback: function (v) { return v >= 1000000 ? (v / 1000000) + "M" : v >= 1000 ? (v / 1000) + "K" : v; }
                        }
                    }
                }
            }
        });
    }

    drawPaymentsChart();
    document.getElementById("paymentsRange").addEventListener("change", drawPaymentsChart);

    /* =========================================
       DONUT : RÉPARTITION PAR NIVEAU
       (niveau de la classe s'il est renseigné, sinon nom de la classe)
    ========================================= */

    const palette = ["#4b2fa8", "#17a34a", "#f59e0c", "#3f86d6", "#ef5ba1", "#16b8a6", "#fb7185", "#0ea5e9", "#a16207", "#64748b"];
    const levelOf = {};
    classes.forEach(function (c) { levelOf[c.name] = c.level || c.name; });

    const counts = {};
    active.forEach(function (s) {
        const key = s.class_name ? (levelOf[s.class_name] || s.class_name) : "Sans classe";
        counts[key] = (counts[key] || 0) + 1;
    });
    let groups = schoolSortClassNames(Object.keys(counts)).map(function (k) { return { label: k, value: counts[k] }; });
    if (groups.length > palette.length) {
        const kept = groups.slice().sort(function (a, b) { return b.value - a.value; }).slice(0, palette.length - 1);
        const others = groups.filter(function (g) { return kept.indexOf(g) === -1; }).reduce(function (s, g) { return s + g.value; }, 0);
        groups = kept.concat([{ label: "Autres", value: others }]);
    }
    groups.forEach(function (g, i) { g.color = palette[i % palette.length]; });

    setCount("donutTotal", active.length);

    const donutCtx = document.getElementById("classesDonut");
    if (donutCtx && window.Chart && groups.length) {
        new Chart(donutCtx, {
            type: "doughnut",
            data: {
                labels: groups.map(function (d) { return d.label; }),
                datasets: [{
                    data: groups.map(function (d) { return d.value; }),
                    backgroundColor: groups.map(function (d) { return d.color; }),
                    borderColor: "#ffffff",
                    borderWidth: 3,
                    hoverOffset: 6
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                cutout: "72%",
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        backgroundColor: "#171b23",
                        padding: 10,
                        cornerRadius: 8,
                        callbacks: { label: function (c) { return c.label + " : " + c.parsed + " élèves"; } }
                    }
                }
            }
        });
    }

    document.getElementById("donutLegend").innerHTML = groups.length
        ? groups.map(function (d) {
            return '<li><span class="dot" style="background:' + (d.color === "#4b2fa8" ? "var(--db-blue)" : d.color) + '"></span>' +
                '<span class="legend-label">' + esc(d.label) + '</span>' +
                '<span class="legend-value">' + d.value + '</span></li>';
        }).join("")
        : '<li><span class="legend-label">Aucun élève actif</span></li>';

    /* =========================================
       DERNIERS PAIEMENTS
    ========================================= */

    const byId = {};
    students.forEach(function (s) { byId[s.id] = s; });
    const last = payments.slice().sort(function (a, b) { return (b.created_at || "").localeCompare(a.created_at || ""); }).slice(0, 5);

    document.getElementById("lastPaymentsBody").innerHTML = last.length
        ? last.map(function (p) {
            const s = byId[p.student_id];
            const cancelled = p.status === "annule";
            return '<tr' + (cancelled ? ' class="row-cancelled"' : "") + '>' +
                '<td><a href="receipt.html?id=' + p.id + '" style="text-decoration:none;">' + esc(p.receipt_number) + '</a></td>' +
                '<td>' + esc(s ? schoolFullName(s) : "—") + '</td>' +
                '<td>' + esc(p.class_name || "—") + '</td>' +
                '<td><span class="money-cell">' + schoolFormatMoney(p.amount) + '</span></td>' +
                '<td>' + schoolFormatDate(p.paid_at) + '</td>' +
                '<td>' + esc(p.recorded_by_name || "—") + '</td>' +
                '<td><span class="status-pill ' + p.status + '">' + (cancelled ? "Annulé" : "Payé") + '</span></td>' +
            '</tr>';
        }).join("")
        : '<tr><td colspan="7"><div class="table-empty-state"><i class="fa-solid fa-credit-card"></i>' +
            (paymentsRes.error ? 'Module Paiements non installé : exécutez sql/13_ecolepro_fees_payments_schema.sql.' : 'Aucun paiement pour le moment. <a href="payments.html">Enregistrer un paiement</a>') +
          '</div></td></tr>';

    /* =========================================
       RÉSUMÉ DES ABSENCES (mois en cours)
    ========================================= */

    const attRes = await schoolFetchAttendanceSummary(monthStart, today);
    if (!attRes.error) {
        const stats = schoolSumAttendance(attRes.data || []);
        setCount("absUnjustified", stats.absentUnjustified);
        setCount("absJustified", stats.absentJustified);
        if (stats.rate !== null) setCount("absRate", Math.round(stats.rate));
    }
}

/* =========================================================================
   LANCEMENT
   initSidebarGlobal() tourne sur TOUTE page qui charge ce fichier (sidebar,
   menu mobile, réduction, déconnexion, plein écran). initDashboardView()
   ne tourne que sur dashboard.html spécifiquement (repéré par la présence
   d'un élément qui n'existe que sur cette page), pour éviter une erreur
   sur les autres pages où les cartes KPI/graphiques n'existent pas.
========================================================================= */

document.addEventListener("DOMContentLoaded", function () {
    initSidebarGlobal();
    if (document.getElementById("paymentsChart")) {
        initDashboardView();
    }
});

