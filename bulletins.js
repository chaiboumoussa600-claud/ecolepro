/* =========================================================================
   ÉCOLEPRO — bulletins.js
   Calculs (moyennes, rangs, mentions) : voir bulletin-utils.js
========================================================================= */

document.addEventListener("DOMContentLoaded", async function () {

    let currentSchoolId = null;
    let allClasses = [];
    let allStudents = [];
    let allGrades = [];
    let allReportCards = [];
    let profile = null;
    let editingCard = null;

    const esc = bulletinEscape;

    const { data: sessionData } = await ecoleProClient.auth.getSession();
    if (!sessionData.session) { window.location.href = "login.html"; return; }

    const { data: profileData, error: profileError } = await ecoleProClient
        .from("profiles").select("*, schools(*)").eq("id", sessionData.session.user.id).single();

    if (profileError || !profileData) { window.location.href = "login.html"; return; }
    profile = profileData;
    currentSchoolId = profile.school_id;

    const initials = (profile.full_name || "?").split(" ").map(function (w) { return w[0]; }).slice(0, 2).join("").toUpperCase();
    document.getElementById("sidebarAvatar").textContent = initials || "?";
    document.getElementById("sidebarName").textContent = profile.full_name || "—";

    /* =========================================
       CHARGEMENT
    ========================================= */

    /**
     * Supabase renvoie au plus 1000 lignes par requête : on lit par pages
     * pour ne perdre aucune note (une école dépasse vite ce volume).
     */
    async function fetchAllRows(buildQuery) {
        const pageSize = 1000;
        let rows = [];
        for (let from = 0; ; from += pageSize) {
            const { data, error } = await buildQuery().range(from, from + pageSize - 1);
            if (error) return { data: rows, error: error };
            rows = rows.concat(data || []);
            if (!data || data.length < pageSize) return { data: rows, error: null };
        }
    }

    async function loadAll() {
        const [classesRes, studentsRes, gradesRes, cardsRes] = await Promise.all([
            ecoleProClient.from("classes").select("*").eq("school_id", currentSchoolId).order("name"),
            fetchAllRows(function () { return ecoleProClient.from("students").select("*").eq("school_id", currentSchoolId).order("id"); }),
            fetchAllRows(function () { return ecoleProClient.from("grades").select("*").eq("school_id", currentSchoolId).order("id"); }),
            fetchAllRows(function () { return ecoleProClient.from("report_cards").select("*, students(first_name, last_name, matricule)").eq("school_id", currentSchoolId).order("generated_at", { ascending: false }).order("id"); })
        ]);

        allClasses = classesRes.data || [];
        allStudents = (studentsRes.data || []).sort(function (a, b) {
            return (a.last_name + " " + a.first_name).localeCompare(b.last_name + " " + b.first_name, "fr");
        });
        allGrades = gradesRes.data || [];
        allReportCards = cardsRes.data || [];

        // Une erreur n'empêche pas d'afficher le reste (classes, élèves...)
        showLoadErrors([
            { res: classesRes, label: "classes", script: "05_ecolepro_classes_schema.sql" },
            { res: studentsRes, label: "élèves", script: "03_ecolepro_students_schema.sql" },
            { res: gradesRes, label: "notes", script: "06_ecolepro_grades_schema.sql" },
            { res: cardsRes, label: "bulletins", script: "08_ecolepro_report_cards_schema.sql" }
        ]);

        fillSelects();
        renderBulletins();
        renderGenList();

        if (cardsRes.error) {
            document.getElementById("bulletinsTableBody").innerHTML =
                '<tr><td colspan="8"><div class="table-empty-state"><i class="fa-solid fa-triangle-exclamation"></i>Impossible de charger les bulletins.</div></td></tr>';
        }
    }

    /** Bandeau d'erreur en haut de page (au lieu d'une alerte bloquante). */
    function showLoadErrors(checks) {
        let banner = document.getElementById("bulletinLoadError");
        const failed = checks.filter(function (c) { return c.res.error; });

        if (!failed.length) {
            if (banner) banner.remove();
            return;
        }

        if (!banner) {
            banner = document.createElement("div");
            banner.id = "bulletinLoadError";
            banner.className = "bulletin-load-error";
            const header = document.querySelector(".dash-content .page-header");
            header.parentNode.insertBefore(banner, header.nextSibling);
        }

        banner.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i><div>' +
            failed.map(function (c) {
                const missingTable = /schema cache|does not exist/i.test(c.res.error.message);
                return '<div><strong>Impossible de charger les ' + esc(c.label) + '.</strong> ' +
                    (missingTable
                        ? 'La table n\'existe pas dans Supabase : exécutez le script <code>sql/' + esc(c.script) + '</code> dans l\'éditeur SQL de Supabase.'
                        : esc(c.res.error.message)) +
                    '</div>';
            }).join("") +
            '</div>';
    }

    function classNames() {
        // Classes déclarées + classes texte libre des élèves (rattachement par nom)
        const names = allClasses.map(function (c) { return c.name; });
        allStudents.forEach(function (s) {
            if (s.class_name && names.indexOf(s.class_name) === -1) names.push(s.class_name);
        });
        return names.sort(function (a, b) { return a.localeCompare(b, "fr", { numeric: true }); });
    }

    function fillSelect(id, firstLabel, values) {
        const select = document.getElementById(id);
        const current = select.value;
        select.innerHTML = '<option value="">' + firstLabel + '</option>' +
            values.map(function (v) { return '<option value="' + esc(v) + '">' + esc(v) + '</option>'; }).join("");
        if (values.indexOf(current) !== -1) select.value = current;
    }

    function fillSelects() {
        const names = classNames();
        fillSelect("genClass", "Choisir...", names);
        fillSelect("filterClass", "Toutes classes", names);

        const years = [];
        allReportCards.forEach(function (r) {
            if (r.school_year && years.indexOf(r.school_year) === -1) years.push(r.school_year);
        });
        fillSelect("filterYear", "Toutes années", years.sort().reverse());

        if (!document.getElementById("genYear").value) {
            document.getElementById("genYear").value = bulletinCurrentSchoolYear();
        }
    }

    /* =========================================
       TABLEAU DES BULLETINS + FILTRES
    ========================================= */

    function filteredCards() {
        const q = document.getElementById("searchInput").value.trim().toLowerCase();
        const cls = document.getElementById("filterClass").value;
        const period = document.getElementById("filterPeriod").value;
        const year = document.getElementById("filterYear").value;

        return allReportCards.filter(function (r) {
            if (cls && r.class_name !== cls) return false;
            if (period && r.period !== period) return false;
            if (year && r.school_year !== year) return false;
            if (q) {
                const s = r.students || {};
                const hay = [s.first_name, s.last_name, s.matricule].join(" ").toLowerCase();
                if (hay.indexOf(q) === -1) return false;
            }
            return true;
        });
    }

    function avgPill(avg) {
        if (avg === null || avg === undefined) return "—";
        const v = parseFloat(avg);
        const tone = v >= 14 ? "good" : v >= 10 ? "mid" : "bad";
        return '<span class="avg-pill ' + tone + '">' + v.toFixed(2).replace(".", ",") + '</span>';
    }

    function mentionBadge(avg) {
        const m = bulletinMention(avg === null ? null : parseFloat(avg));
        return m ? '<span class="mention-badge ' + m.tone + '">' + esc(m.label) + '</span>' : "—";
    }

    function renderBulletins() {
        const cards = filteredCards();
        computeStats(cards);
        document.getElementById("allCardsCount").textContent = allReportCards.length;

        const tbody = document.getElementById("bulletinsTableBody");
        if (!cards.length) {
            tbody.innerHTML = '<tr><td colspan="8"><div class="table-empty-state"><i class="fa-solid fa-award"></i>' +
                (allReportCards.length ? "Aucun bulletin ne correspond aux filtres." : "Aucun bulletin généré pour l'instant. Choisissez une classe dans « Conseil de classe » pour commencer.") +
                '</div></td></tr>';
            return;
        }

        tbody.innerHTML = cards.map(function (r) {
            const s = r.students;
            const name = s ? s.first_name + " " + s.last_name : "—";
            return (
                '<tr>' +
                    '<td><strong>' + esc(name) + '</strong>' +
                        (r.general_comment ? "" : '<div class="bulletin-row-warning"><i class="fa-solid fa-circle-exclamation"></i> Sans appréciation</div>') +
                    '</td>' +
                    '<td>' + esc(r.class_name) + '</td>' +
                    '<td>' + esc(r.period) + '<div class="bulletin-row-sub">' + esc(r.school_year || "") + '</div></td>' +
                    '<td>' + avgPill(r.general_average) + '</td>' +
                    '<td>' + esc(bulletinFormatRank(r.class_rank, r.class_size)) + '</td>' +
                    '<td>' + mentionBadge(r.general_average) + '</td>' +
                    '<td>' + new Date(r.generated_at).toLocaleDateString("fr-FR") + '</td>' +
                    '<td><div class="row-actions">' +
                        '<a class="row-action-btn" href="bulletin-print.html?id=' + esc(r.id) + '" title="Voir / Imprimer"><i class="fa-solid fa-eye"></i></a>' +
                        '<button class="row-action-btn" data-comment-id="' + esc(r.id) + '" title="Appréciation"><i class="fa-solid fa-comment-dots"></i></button>' +
                        '<button class="row-action-btn danger" data-delete-id="' + esc(r.id) + '" title="Supprimer"><i class="fa-solid fa-trash"></i></button>' +
                    '</div></td>' +
                '</tr>'
            );
        }).join("");
    }

    function computeStats(cards) {
        const withAvg = cards.filter(function (r) { return r.general_average !== null; })
            .map(function (r) { return parseFloat(r.general_average); });

        document.getElementById("statTotal").textContent = cards.length.toLocaleString("fr-FR");

        if (!withAvg.length) {
            ["statAverage", "statBest", "statPassRate"].forEach(function (id) { document.getElementById(id).textContent = "—"; });
            return;
        }
        const avg = withAvg.reduce(function (s, v) { return s + v; }, 0) / withAvg.length;
        const passed = withAvg.filter(function (v) { return v >= 10; }).length;
        document.getElementById("statAverage").textContent = avg.toFixed(2).replace(".", ",") + " /20";
        document.getElementById("statBest").textContent = Math.max.apply(null, withAvg).toFixed(2).replace(".", ",") + " /20";
        document.getElementById("statPassRate").textContent = Math.round(passed / withAvg.length * 100) + " %";
    }

    ["searchInput", "filterClass", "filterPeriod", "filterYear"].forEach(function (id) {
        document.getElementById(id).addEventListener(id === "searchInput" ? "input" : "change", renderBulletins);
    });

    document.getElementById("resetFiltersBtn").addEventListener("click", function () {
        ["searchInput", "filterClass", "filterPeriod", "filterYear"].forEach(function (id) {
            document.getElementById(id).value = "";
        });
        renderBulletins();
    });

    document.getElementById("bulletinsTableBody").addEventListener("click", function (event) {
        const commentBtn = event.target.closest("[data-comment-id]");
        if (commentBtn) { openCommentModal(commentBtn.getAttribute("data-comment-id")); return; }

        const deleteBtn = event.target.closest("[data-delete-id]");
        if (deleteBtn) deleteCard(deleteBtn.getAttribute("data-delete-id"));
    });

    async function deleteCard(id) {
        const card = allReportCards.find(function (r) { return r.id === id; });
        if (!card) return;
        const name = card.students ? card.students.first_name + " " + card.students.last_name : "cet élève";
        if (!confirm("Supprimer le bulletin de " + name + " (" + card.period + " " + (card.school_year || "") + ") ?\nLes notes ne sont pas supprimées.")) return;

        const { error } = await ecoleProClient.from("report_cards").delete().eq("id", id);
        if (error) { alert("Erreur lors de la suppression : " + error.message); return; }
        await loadAll();
    }

    /* =========================================
       PANNEAU DE GÉNÉRATION
    ========================================= */

    function gradesFor(studentId, className, period) {
        return allGrades.filter(function (g) {
            return g.student_id === studentId && g.class_name === className && g.period === period;
        });
    }

    function genSelection() {
        return {
            className: document.getElementById("genClass").value,
            period: document.getElementById("genPeriod").value,
            year: document.getElementById("genYear").value.trim()
        };
    }

    function findCard(studentId, period, year) {
        return allReportCards.find(function (r) {
            return r.student_id === studentId && r.period === period && (r.school_year || "") === year;
        });
    }

    /** Élèves de la classe avec leur moyenne et l'état de leur bulletin. */
    function classRows(sel) {
        return allStudents
            .filter(function (s) { return s.class_name === sel.className; })
            .map(function (s) {
                return {
                    student: s,
                    avg: bulletinGeneralAverage(gradesFor(s.id, sel.className, sel.period)),
                    card: findCard(s.id, sel.period, sel.year)
                };
            });
    }

    const PERIODS = ["1er Trimestre", "2ème Trimestre", "3ème Trimestre"];

    /** Périodes qui ont au moins une note pour cette classe. */
    function periodsWithGrades(className) {
        return PERIODS.filter(function (p) {
            return allGrades.some(function (g) { return g.class_name === className && g.period === p; });
        });
    }

    document.getElementById("genClass").addEventListener("change", function () {
        const className = this.value;

        // Année scolaire de la classe si elle est renseignée
        const cls = allClasses.find(function (c) { return c.name === className; });
        if (cls && cls.school_year) document.getElementById("genYear").value = cls.school_year;

        // Se place sur une période qui a des notes (la plus récente),
        // si la période choisie n'en a aucune pour cette classe
        const periodSelect = document.getElementById("genPeriod");
        const available = periodsWithGrades(className);
        if (available.length && available.indexOf(periodSelect.value) === -1) {
            periodSelect.value = available[available.length - 1];
        }

        renderGenList();
    });
    document.getElementById("genPeriod").addEventListener("change", renderGenList);
    document.getElementById("genYear").addEventListener("input", renderGenList);

    /** Année scolaire valide : "2026-2027" (deux années qui se suivent). */
    function isValidYear(year) {
        const m = /^(\d{4})-(\d{4})$/.exec(year);
        return !!m && parseInt(m[2], 10) === parseInt(m[1], 10) + 1;
    }

    function renderGenList() {
        const sel = genSelection();
        const status = document.getElementById("bulletinGenEmpty");
        const council = document.getElementById("councilWrap");
        const list = document.getElementById("bulletinGenList");
        const generateAllBtn = document.getElementById("generateAllBtn");
        const printBtn = document.getElementById("printClassBtn");
        const hint = document.getElementById("generateHint");

        function setPrint(enabled) {
            printBtn.classList.toggle("disabled", !enabled);
            printBtn.setAttribute("aria-disabled", enabled ? "false" : "true");
            printBtn.href = enabled
                ? "bulletin-print.html?class=" + encodeURIComponent(sel.className) +
                  "&period=" + encodeURIComponent(sel.period) + "&year=" + encodeURIComponent(sel.year)
                : "#";
        }

        function showStatus(html, tone) {
            status.style.display = "flex";
            status.className = "bulletin-gen-status" + (tone ? " " + tone : "");
            status.innerHTML = html;
            council.style.display = "none";
            hint.style.display = "none";
            generateAllBtn.disabled = true;
            document.getElementById("generateAllText").textContent = "Générer les bulletins";
            setPrint(false);
        }

        document.getElementById("genYear").classList.toggle("invalid", !!sel.year && !isValidYear(sel.year));

        if (!sel.className) {
            showStatus('<i class="fa-solid fa-circle-info"></i><span>Choisissez une classe pour voir qui a des notes prêtes.</span>');
            return;
        }

        const rows = classRows(sel);
        if (!rows.length) {
            showStatus('<i class="fa-solid fa-triangle-exclamation"></i><span>Aucun élève dans cette classe.</span>', "warn");
            return;
        }

        const ready = rows.filter(function (r) { return r.avg !== null; });
        const done = rows.filter(function (r) { return r.card; });

        if (!ready.length) {
            // Aucune note pour cette période : dire où il y en a
            const available = periodsWithGrades(sel.className);
            showStatus('<i class="fa-solid fa-triangle-exclamation"></i><span>' +
                'Aucune note saisie pour <strong>' + esc(sel.className) + '</strong> au ' + esc(sel.period) + '. ' +
                (available.length
                    ? 'Notes disponibles : <strong>' + available.map(esc).join(", ") + '</strong> — changez la période.'
                    : 'Saisissez d\'abord des notes dans la page <a href="notes.html">Notes</a>.') +
                '</span>', "warn");
            return;
        }

        if (!isValidYear(sel.year)) {
            showStatus('<i class="fa-solid fa-triangle-exclamation"></i><span>Année scolaire invalide : utilisez le format <strong>' +
                bulletinCurrentSchoolYear() + '</strong> (deux années qui se suivent).</span>', "warn");
            return;
        }

        status.style.display = "none";
        council.style.display = "block";

        const missing = rows.length - ready.length;
        document.getElementById("bulletinGenSummary").innerHTML =
            '<span class="gen-stat"><strong>' + rows.length + '</strong> élèves</span>' +
            '<span class="gen-stat ok"><strong>' + ready.length + '</strong> avec notes</span>' +
            '<span class="gen-stat done"><strong>' + done.length + '</strong> déjà générés</span>' +
            (missing ? '<span class="gen-stat warn"><strong>' + missing + '</strong> sans notes</span>' : "");

        generateAllBtn.disabled = false;
        document.getElementById("generateAllText").textContent = done.length
            ? "Régénérer les " + ready.length + " bulletins"
            : "Générer les " + ready.length + " bulletins";
        setPrint(done.length > 0);

        // Classement : élèves notés par moyenne (ex æquo partagés), puis ceux sans notes
        const ranks = bulletinRanks(ready.map(function (r) { return { id: r.student.id, avg: r.avg }; }));
        const ordered = ready.slice().sort(function (a, b) { return b.avg - a.avg; })
            .concat(rows.filter(function (r) { return r.avg === null; }));

        list.innerHTML = ordered.map(function (r) {
            const s = r.student;
            const rank = ranks[s.id];
            const avatar = s.photo_url
                ? '<img src="' + esc(s.photo_url) + '" alt="" class="student-avatar-sm" style="object-fit:cover;">'
                : '<div class="student-avatar-sm">' + esc(((s.first_name || "?")[0] + (s.last_name || "?")[0]).toUpperCase()) + '</div>';

            let state;
            if (r.avg === null) state = '<span class="bulletin-status-chip missing">Pas de notes</span>';
            else if (r.card) state = '<span class="bulletin-status-chip done"><i class="fa-solid fa-circle-check"></i> Généré le ' + new Date(r.card.generated_at).toLocaleDateString("fr-FR") + '</span>';
            else state = '<span class="bulletin-status-chip todo"><i class="fa-solid fa-hourglass-half"></i> À générer</span>';

            const comment = !r.card ? '<span class="muted-cell">—</span>'
                : r.card.general_comment
                    ? '<span class="council-comment" title="' + esc(r.card.general_comment) + '">' + esc(r.card.general_comment) + '</span>'
                    : '<button class="council-comment-missing" data-comment-id="' + esc(r.card.id) + '"><i class="fa-solid fa-pen"></i> À saisir</button>';

            const actions = r.avg === null ? "" :
                '<div class="row-actions">' +
                    '<button class="row-action-btn" data-gen-single="' + esc(s.id) + '" title="' + (r.card ? "Régénérer ce bulletin" : "Générer ce bulletin") + '"><i class="fa-solid ' + (r.card ? "fa-rotate" : "fa-bolt") + '"></i></button>' +
                    (r.card ? '<button class="row-action-btn" data-comment-id="' + esc(r.card.id) + '" title="Appréciation"><i class="fa-solid fa-comment-dots"></i></button>' +
                              '<a class="row-action-btn" href="bulletin-print.html?id=' + esc(r.card.id) + '" title="Voir / imprimer"><i class="fa-solid fa-print"></i></a>' : "") +
                '</div>';

            return '<tr class="' + (r.avg === null ? "council-missing" : "") + '">' +
                '<td>' + (rank ? '<span class="council-rank' + (rank <= 3 ? " top top-" + rank : "") + '">' + esc(bulletinFormatRank(rank)) + '</span>' : '<span class="muted-cell">—</span>') + '</td>' +
                '<td><div class="student-name-cell">' + avatar + '<div><strong>' + esc(s.last_name.toUpperCase() + " " + s.first_name) + '</strong><div class="muted-cell">' + esc(s.matricule || "") + '</div></div></div></td>' +
                '<td>' + (r.avg === null ? '<span class="muted-cell">—</span>' : avgPill(r.avg)) + '</td>' +
                '<td>' + (r.avg === null ? '<span class="muted-cell">—</span>' : mentionBadge(r.avg)) + '</td>' +
                '<td class="council-comment-cell">' + comment + '</td>' +
                '<td>' + state + '</td>' +
                '<td>' + actions + '</td>' +
            '</tr>';
        }).join("");
    }

    document.getElementById("printClassBtn").addEventListener("click", function (event) {
        if (this.classList.contains("disabled")) event.preventDefault();
    });

    document.getElementById("bulletinGenList").addEventListener("click", function (event) {
        const btn = event.target.closest("[data-gen-single]");
        if (btn) { generateBulletins([btn.getAttribute("data-gen-single")], btn); return; }
        const comment = event.target.closest("[data-comment-id]");
        if (comment) openCommentModal(comment.getAttribute("data-comment-id"));
    });

    /* =========================================
       ONGLETS : Conseil de classe / Tous les bulletins
    ========================================= */

    document.querySelectorAll(".detail-tab").forEach(function (tab) {
        tab.addEventListener("click", function () {
            document.querySelectorAll(".detail-tab").forEach(function (t) { t.classList.remove("active"); });
            tab.classList.add("active");
            const target = tab.getAttribute("data-tab");
            document.querySelectorAll(".detail-panel").forEach(function (panel) {
                panel.hidden = panel.getAttribute("data-panel") !== target;
            });
        });
    });

    document.getElementById("generateAllBtn").addEventListener("click", function () {
        const sel = genSelection();
        const ids = classRows(sel).filter(function (r) { return r.avg !== null; }).map(function (r) { return r.student.id; });
        if (!ids.length) return;
        if (!confirm("Générer " + ids.length + " bulletin(s) pour " + sel.className + " — " + sel.period + " " + sel.year + " ?")) return;
        generateBulletins(ids, this);
    });

    /**
     * Génère (ou met à jour) les bulletins des élèves donnés, en un seul
     * envoi. Le rang est calculé sur toute la classe, avec ex æquo.
     * L'appréciation déjà saisie est conservée ; sinon une proposition
     * basée sur la moyenne est pré-remplie (modifiable ensuite).
     */
    async function generateBulletins(studentIds, btn) {
        const sel = genSelection();
        if (!isValidYear(sel.year)) { alert("Année scolaire invalide. Format attendu : " + bulletinCurrentSchoolYear() + "."); return; }

        const rows = classRows(sel);
        const ranked = rows.filter(function (r) { return r.avg !== null; })
            .map(function (r) { return { id: r.student.id, avg: r.avg }; });
        const ranks = bulletinRanks(ranked);

        const payloads = rows
            .filter(function (r) { return r.avg !== null && studentIds.indexOf(r.student.id) !== -1; })
            .map(function (r) {
                const avg = Math.round(r.avg * 100) / 100;
                return {
                    school_id: currentSchoolId,
                    student_id: r.student.id,
                    class_name: sel.className,
                    period: sel.period,
                    school_year: sel.year,
                    general_average: avg,
                    class_rank: ranks[r.student.id],
                    class_size: ranked.length,
                    // Toutes les lignes doivent avoir les mêmes colonnes (envoi groupé) :
                    // on renvoie donc l'appréciation existante telle quelle.
                    general_comment: (r.card && r.card.general_comment) || bulletinSuggestComment(avg),
                    attendance_note: (r.card && r.card.attendance_note) || null,
                    generated_by: profile.id,
                    generated_at: new Date().toISOString()
                };
            });

        if (!payloads.length) return;

        // Assiduité non saisie : résumé automatique des appels (module Présences).
        // Si les dates du trimestre sont définies (Paramètres > Année scolaire),
        // seul ce trimestre compte ; sinon toute l'année scolaire.
        // Si le module n'est pas installé, on laisse vide.
        if (typeof schoolFetchAttendanceSummary === "function" && payloads.some(function (p) { return !p.attendance_note; })) {
            const start = parseInt(sel.year.slice(0, 4), 10);
            const today = schoolTodayIso();
            let from = start + "-09-01";
            let end = (start + 1) + "-08-31";
            const { data: periodRow } = await ecoleProClient.from("school_periods").select("start_date, end_date")
                .eq("school_id", currentSchoolId).eq("school_year", sel.year).eq("name", sel.period).maybeSingle();
            if (periodRow) { from = periodRow.start_date; end = periodRow.end_date; }
            const { data: att, error: attError } = await schoolFetchAttendanceSummary(from, end < today ? end : today);
            if (!attError) {
                const byStudent = {};
                (att || []).forEach(function (a) { byStudent[a.student_id] = a; });
                payloads.forEach(function (p) {
                    const a = byStudent[p.student_id];
                    if (p.attendance_note || !a) return;
                    p.attendance_note = a.absent + " absence" + (a.absent > 1 ? "s" : "") +
                        (a.absent ? " (" + a.absent_justified + " justifiée" + (a.absent_justified > 1 ? "s" : "") + ")" : "") +
                        ", " + a.late + " retard" + (a.late > 1 ? "s" : "");
                });
            }
        }

        const originalHtml = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>' + (btn.id === "generateAllBtn" ? " Génération de " + payloads.length + " bulletin(s)..." : "");

        const { error } = await ecoleProClient
            .from("report_cards")
            .upsert(payloads, { onConflict: "student_id,period,school_year" });

        btn.disabled = false;
        btn.innerHTML = originalHtml;

        if (error) {
            alert("Erreur lors de la génération : " + error.message);
            return;
        }

        await loadAll();
    }

    /* =========================================
       MODALE : APPRÉCIATION
    ========================================= */

    const commentModal = document.getElementById("commentModal");

    function openCommentModal(id) {
        editingCard = allReportCards.find(function (r) { return r.id === id; });
        if (!editingCard) return;

        const s = editingCard.students;
        document.getElementById("commentStudentName").textContent = s ? s.first_name + " " + s.last_name : "—";
        document.getElementById("commentContext").textContent =
            editingCard.class_name + " · " + editingCard.period + " " + (editingCard.school_year || "") +
            " · Moyenne : " + (editingCard.general_average !== null ? parseFloat(editingCard.general_average).toFixed(2) + " /20" : "—") +
            " · Rang : " + bulletinFormatRank(editingCard.class_rank, editingCard.class_size);
        document.getElementById("commentText").value = editingCard.general_comment || "";
        document.getElementById("attendanceText").value = editingCard.attendance_note || "";
        commentModal.classList.add("show");
        document.getElementById("commentText").focus();
    }

    function closeCommentModal() {
        commentModal.classList.remove("show");
        editingCard = null;
    }

    document.getElementById("closeCommentModalBtn").addEventListener("click", closeCommentModal);
    document.getElementById("cancelCommentBtn").addEventListener("click", closeCommentModal);
    commentModal.addEventListener("click", function (event) {
        if (event.target === commentModal) closeCommentModal();
    });

    document.getElementById("suggestCommentBtn").addEventListener("click", function () {
        if (!editingCard || editingCard.general_average === null) return;
        document.getElementById("commentText").value = bulletinSuggestComment(parseFloat(editingCard.general_average));
    });

    document.getElementById("saveCommentBtn").addEventListener("click", async function () {
        if (!editingCard) return;
        const btn = this;
        btn.disabled = true;

        const { error } = await ecoleProClient
            .from("report_cards")
            .update({
                general_comment: document.getElementById("commentText").value.trim() || null,
                attendance_note: document.getElementById("attendanceText").value.trim() || null
            })
            .eq("id", editingCard.id);

        btn.disabled = false;

        if (error) {
            const msg = document.getElementById("commentMsg");
            msg.textContent = "Erreur : " + error.message;
            msg.className = "settings-msg show error";
            return;
        }

        closeCommentModal();
        await loadAll();
    });

    loadAll();

});
