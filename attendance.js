/* =========================================================================
   ÉCOLEPRO — attendance.js
   Appel quotidien par classe (table attendance : une ligne par élève et
   par jour) + historique des absences et retards.
   Statistiques : school-utils.js (schoolAttendanceStats).
========================================================================= */

document.addEventListener("DOMContentLoaded", async function () {

    const esc = schoolEscape;

    let currentSchoolId = null;
    let allClasses = [];
    let allStudents = [];
    let callStudents = [];
    let callState = {};          // studentId -> { status, justified, reason }
    let callDirty = false;
    let historyRows = [];
    let filteredHistory = [];
    let histPage = 1;
    const perPage = 25;

    const profile = await schoolRequireSession();
    if (!profile) return;
    currentSchoolId = profile.school_id;

    const today = schoolTodayIso();
    const monthStart = today.slice(0, 8) + "01";

    /* =========================================
       CHARGEMENT
    ========================================= */

    async function loadBase() {
        const [classesRes, studentsRes] = await Promise.all([
            ecoleProClient.from("classes").select("name, status").eq("school_id", currentSchoolId),
            schoolFetchAll(function () { return ecoleProClient.from("students").select("id, first_name, last_name, matricule, class_name, status, photo_url").eq("school_id", currentSchoolId).order("id"); })
        ]);

        allClasses = classesRes.data || [];
        allStudents = (studentsRes.data || []).sort(schoolSortByName);

        const names = new Set(allClasses.filter(function (c) { return c.status !== "inactive"; }).map(function (c) { return c.name; }));
        allStudents.forEach(function (s) { if (s.class_name && s.status === "actif") names.add(s.class_name); });
        const options = schoolSortClassNames(Array.from(names)).map(function (c) {
            return '<option value="' + esc(c) + '">' + esc(c) + '</option>';
        }).join("");

        document.getElementById("callClass").innerHTML = '<option value="">Choisir une classe...</option>' + options;
        document.getElementById("histClass").innerHTML = '<option value="">Toutes les classes</option>' + options;
    }

    async function loadMonthStats() {
        const res = await schoolFetchAll(function () {
            return ecoleProClient.from("attendance").select("student_id, class_name, date, status, justified")
                .eq("school_id", currentSchoolId).gte("date", monthStart).lte("date", today).order("id");
        });

        if (schoolShowLoadErrors([{ res: res, label: "présences", script: "14_ecolepro_attendance_schema.sql" }])) return;

        const records = res.data || [];
        const stats = schoolAttendanceStats(records);
        document.getElementById("statRate").textContent = stats.rate === null ? "—" : stats.rate.toFixed(1).replace(".", ",") + "%";
        document.getElementById("statUnjustified").textContent = stats.absentUnjustified.toLocaleString("fr-FR");
        document.getElementById("statJustified").textContent = stats.absentJustified.toLocaleString("fr-FR");
        document.getElementById("statLate").textContent = stats.late.toLocaleString("fr-FR");

        const classesWithStudents = new Set(allStudents.filter(function (s) { return s.status === "actif" && s.class_name; }).map(function (s) { return s.class_name; }));
        const calledToday = new Set(records.filter(function (r) { return r.date === today; }).map(function (r) { return r.class_name; }));
        document.getElementById("statCallsToday").textContent = calledToday.size + " / " + classesWithStudents.size;
        document.getElementById("statCallsTodaySub").textContent = classesWithStudents.size ? "classes" : "";
    }

    /* =========================================
       FAIRE L'APPEL
    ========================================= */

    document.getElementById("callDate").value = today;
    document.getElementById("callDate").max = today;

    async function loadCall() {
        const className = document.getElementById("callClass").value;
        const date = document.getElementById("callDate").value;
        const status = document.getElementById("callStatus");
        const wrap = document.getElementById("callTableWrap");
        document.getElementById("callMsg").className = "settings-msg";

        callDirty = false;
        document.getElementById("allPresentBtn").disabled = !className;

        if (!className || !date) {
            wrap.style.display = "none";
            status.className = "bulletin-gen-status";
            status.innerHTML = '<i class="fa-solid fa-circle-info"></i><span>Choisissez une classe et une date. Par défaut, tous les élèves sont marqués présents : ne changez que les absents et les retards.</span>';
            return;
        }

        callStudents = allStudents.filter(function (s) { return s.class_name === className && s.status === "actif"; });

        if (!callStudents.length) {
            wrap.style.display = "none";
            status.className = "bulletin-gen-status warn";
            status.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i><span>Aucun élève actif dans cette classe.</span>';
            return;
        }

        const { data, error } = await ecoleProClient.from("attendance").select("*")
            .eq("school_id", currentSchoolId).eq("date", date)
            .in("student_id", callStudents.map(function (s) { return s.id; }));

        const offline = error && isNetworkError(error);
        if (error && !offline) {
            schoolShowLoadErrors([{ res: { error: error }, label: "présences", script: "14_ecolepro_attendance_schema.sql" }]);
            return;
        }

        callState = {};
        callStudents.forEach(function (s) { callState[s.id] = { status: "present", justified: false, reason: "" }; });
        (data || []).forEach(function (r) {
            callState[r.student_id] = { status: r.status, justified: r.justified, reason: r.reason || "" };
        });
        // Un appel de cette classe/date encore en attente d'envoi est prioritaire (plus récent)
        const pending = readQueue().filter(function (q) { return q.className === className && q.date === date; }).pop();
        if (pending) {
            pending.rows.forEach(function (r) {
                if (callState[r.student_id]) callState[r.student_id] = { status: r.status, justified: r.justified, reason: r.reason || "" };
            });
        }

        const alreadyDone = (data || []).length > 0 || !!pending;
        status.className = "bulletin-gen-status" + (offline ? " warn" : "");
        status.innerHTML = offline
            ? '<i class="fa-solid fa-wifi"></i><span>Hors connexion : faites l\'appel normalement, il sera gardé sur cet appareil et envoyé automatiquement au retour du réseau.</span>'
            : alreadyDone
            ? '<i class="fa-solid fa-circle-check"></i><span>L\'appel du ' + schoolFormatDate(date) + ' a déjà été fait pour cette classe : vous pouvez le corriger puis l\'enregistrer à nouveau.</span>'
            : '<i class="fa-solid fa-circle-info"></i><span>Appel du ' + schoolFormatDate(date) + ' — ' + callStudents.length + ' élève' + (callStudents.length > 1 ? "s" : "") + '. Tous sont présents par défaut.</span>';

        wrap.style.display = "block";
        renderCall();
    }

    function renderCall() {
        document.getElementById("callTableBody").innerHTML = callStudents.map(function (s) {
            const st = callState[s.id];
            const canJustify = st.status !== "present";
            return '<tr data-student-id="' + s.id + '">' +
                '<td><div class="student-name-cell">' +
                    (s.photo_url ? '<img src="' + esc(s.photo_url) + '" alt="" class="student-avatar-sm" style="object-fit:cover;">' : '<div class="student-avatar-sm">' + schoolInitials(s.first_name, s.last_name) + '</div>') +
                    '<strong>' + esc(s.last_name + " " + s.first_name) + '</strong></div></td>' +
                '<td>' + esc(s.matricule) + '</td>' +
                '<td><div class="attendance-toggle">' +
                    ["present", "absent", "retard"].map(function (k) {
                        return '<button type="button" data-status="' + k + '" class="' + (st.status === k ? "on" : "") + '">' + SCHOOL_ATTENDANCE_STATUS[k] + '</button>';
                    }).join("") +
                '</div></td>' +
                '<td><div class="attendance-extra">' +
                    '<label><input type="checkbox" data-field="justified"' + (st.justified ? " checked" : "") + (canJustify ? "" : " disabled") + '> Justifié</label>' +
                    '<input type="text" data-field="reason" placeholder="Motif (optionnel)" value="' + esc(st.reason) + '"' + (canJustify ? "" : " disabled") + '>' +
                '</div></td>' +
            '</tr>';
        }).join("");
        renderCallCounts();
    }

    function renderCallCounts() {
        const records = callStudents.map(function (s) { return callState[s.id]; });
        const stats = schoolAttendanceStats(records);
        document.getElementById("callCounts").innerHTML =
            '<span>Présents : <strong>' + stats.present + '</strong></span>' +
            '<span>Absents : <strong>' + stats.absent + '</strong></span>' +
            '<span>Retards : <strong>' + stats.late + '</strong></span>' +
            '<span>Taux : <strong>' + (stats.rate === null ? "—" : Math.round(stats.rate) + "%") + '</strong></span>';
    }

    document.getElementById("callTableBody").addEventListener("click", function (event) {
        const btn = event.target.closest("[data-status]");
        if (!btn) return;
        const id = btn.closest("tr").getAttribute("data-student-id");
        callState[id].status = btn.getAttribute("data-status");
        if (callState[id].status === "present") {
            callState[id].justified = false;
            callState[id].reason = "";
        }
        callDirty = true;
        renderCall();
    });

    document.getElementById("callTableBody").addEventListener("input", function (event) {
        const field = event.target.getAttribute("data-field");
        if (!field) return;
        const id = event.target.closest("tr").getAttribute("data-student-id");
        callState[id][field] = field === "justified" ? event.target.checked : event.target.value;
        callDirty = true;
    });

    document.getElementById("allPresentBtn").addEventListener("click", function () {
        callStudents.forEach(function (s) { callState[s.id] = { status: "present", justified: false, reason: "" }; });
        callDirty = true;
        renderCall();
    });

    ["callClass", "callDate"].forEach(function (id) {
        document.getElementById(id).addEventListener("change", function () {
            if (callDirty && !confirm("L'appel en cours n'est pas enregistré. Changer quand même ?")) return;
            loadCall();
        });
    });

    window.addEventListener("beforeunload", function (event) {
        if (callDirty) { event.preventDefault(); event.returnValue = ""; }
    });

    // Changement de page sans rechargement (app-router.js)
    window.addEventListener("ecolepro:beforenavigate", function (event) {
        if (callDirty && !confirm("L'appel en cours n'est pas enregistré. Quitter la page quand même ?")) event.preventDefault();
    });

    document.getElementById("saveCallBtn").addEventListener("click", async function () {
        const btn = this;
        const msg = document.getElementById("callMsg");
        const className = document.getElementById("callClass").value;
        const date = document.getElementById("callDate").value;

        btn.disabled = true;
        btn.textContent = "Enregistrement...";

        const rows = callStudents.map(function (s) {
            const st = callState[s.id];
            return {
                school_id: currentSchoolId,
                student_id: s.id,
                class_name: className,
                date: date,
                status: st.status,
                justified: st.status !== "present" && !!st.justified,
                reason: st.status !== "present" ? (st.reason || "").trim() || null : null
            };
        });

        let error = null;
        if (navigator.onLine === false) {
            error = { message: "offline", offline: true };
        } else {
            try {
                ({ error } = await ecoleProClient.from("attendance").upsert(rows, { onConflict: "student_id,date" }));
            } catch (e) {
                error = { message: String(e && e.message || e), offline: true };
            }
        }

        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Enregistrer l\'appel';

        if (error && (error.offline || isNetworkError(error))) {
            queueCall(className, date, rows);
            callDirty = false;
            msg.textContent = "Pas de connexion : appel gardé sur cet appareil, il sera envoyé automatiquement.";
            msg.className = "settings-msg show success";
            return;
        }

        if (error) {
            msg.textContent = "Erreur : " + error.message;
            msg.className = "settings-msg show error";
            return;
        }

        callDirty = false;
        msg.textContent = "Appel enregistré.";
        msg.className = "settings-msg show success";
        loadMonthStats();
    });

    /* =========================================
       APPELS HORS CONNEXION
       Un appel qui n'a pas pu être envoyé (réseau coupé) est gardé dans le
       navigateur de cet appareil, puis envoyé dès que la connexion revient
       (événement "online", ouverture de la page, ou bouton « Envoyer »).
    ========================================= */

    const QUEUE_KEY = "ecolepro_attendance_queue_" + currentSchoolId;

    function isNetworkError(error) {
        return /failed to fetch|networkerror|network request failed|load failed|fetch/i.test(String(error && error.message || ""));
    }

    function readQueue() {
        try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]"); } catch (e) { return []; }
    }

    function writeQueue(queue) {
        try { localStorage.setItem(QUEUE_KEY, JSON.stringify(queue)); } catch (e) { /* stockage indisponible */ }
        renderQueueBanner();
    }

    function queueCall(className, date, rows) {
        // Un seul appel en attente par classe et par jour : le dernier remplace le précédent
        const queue = readQueue().filter(function (q) { return !(q.className === className && q.date === date); });
        queue.push({ className: className, date: date, rows: rows, queuedAt: new Date().toISOString() });
        writeQueue(queue);
    }

    let flushing = false;

    async function flushQueue() {
        const queue = readQueue();
        if (!queue.length || flushing || navigator.onLine === false) return;
        flushing = true;
        const remaining = [];
        let sent = 0;
        for (const item of queue) {
            try {
                const { error } = await ecoleProClient.from("attendance").upsert(item.rows, { onConflict: "student_id,date" });
                if (error) remaining.push(item); else sent++;
            } catch (e) {
                remaining.push(item);
            }
        }
        flushing = false;
        writeQueue(remaining);
        if (sent) {
            const msg = document.getElementById("callMsg");
            msg.textContent = sent + " appel(s) en attente envoyé(s).";
            msg.className = "settings-msg show success";
            loadMonthStats();
        }
    }

    function renderQueueBanner() {
        let banner = document.getElementById("attendanceQueueBanner");
        const queue = readQueue();
        if (!queue.length) { if (banner) banner.remove(); return; }
        if (!banner) {
            banner = document.createElement("div");
            banner.id = "attendanceQueueBanner";
            banner.className = "bulletin-gen-status warn";
            banner.style.marginBottom = "16px";
            const tabs = document.querySelector(".dash-content .detail-tabs");
            tabs.parentNode.insertBefore(banner, tabs);
        }
        banner.innerHTML = '<i class="fa-solid fa-cloud-arrow-up"></i><span><strong>' + queue.length + '</strong> appel(s) pas encore envoyé(s) (' +
            queue.map(function (q) { return esc(q.className) + " du " + schoolFormatDate(q.date); }).join(", ") +
            ') : envoi automatique au retour de la connexion. <a href="#" id="flushQueueLink">Envoyer maintenant</a></span>';
        document.getElementById("flushQueueLink").addEventListener("click", function (e) { e.preventDefault(); flushQueue(); });
    }

    window.addEventListener("online", flushQueue);

    /* =========================================
       HISTORIQUE
    ========================================= */

    document.getElementById("histFrom").value = monthStart;
    document.getElementById("histTo").value = today;

    async function loadHistory() {
        const from = document.getElementById("histFrom").value;
        const to = document.getElementById("histTo").value;
        const className = document.getElementById("histClass").value;
        const statusVal = document.getElementById("histStatus").value;

        document.getElementById("histTableBody").innerHTML =
            '<tr><td colspan="7"><div class="table-loading-state"><i class="fa-solid fa-spinner fa-spin"></i> Chargement...</div></td></tr>';

        const res = await schoolFetchAll(function () {
            let q = ecoleProClient.from("attendance").select("*").eq("school_id", currentSchoolId).neq("status", "present");
            if (from) q = q.gte("date", from);
            if (to) q = q.lte("date", to);
            if (className) q = q.eq("class_name", className);
            if (statusVal) q = q.eq("status", statusVal);
            return q.order("date", { ascending: false }).order("id");
        });

        if (res.error) {
            document.getElementById("histTableBody").innerHTML =
                '<tr><td colspan="7"><div class="table-empty-state"><i class="fa-solid fa-triangle-exclamation"></i>Erreur : ' + esc(res.error.message) + '</div></td></tr>';
            return;
        }

        historyRows = res.data || [];
        filterHistory();
    }

    function studentById(id) {
        return allStudents.find(function (s) { return s.id === id; });
    }

    function filterHistory() {
        const search = document.getElementById("histSearch").value.trim().toLowerCase();
        const justifiedVal = document.getElementById("histJustified").value;

        filteredHistory = historyRows.filter(function (r) {
            const s = studentById(r.student_id);
            const name = s ? (s.first_name + " " + s.last_name + " " + s.matricule).toLowerCase() : "";
            return (!search || name.includes(search)) &&
                (!justifiedVal || (justifiedVal === "yes") === !!r.justified);
        });

        histPage = 1;
        renderHistory();
    }

    function renderHistory() {
        const tbody = document.getElementById("histTableBody");

        if (!filteredHistory.length) {
            tbody.innerHTML = '<tr><td colspan="7"><div class="table-empty-state"><i class="fa-solid fa-calendar-check"></i>Aucune absence ni aucun retard sur cette période.</div></td></tr>';
            document.getElementById("histSummary").textContent = "0 enregistrement";
            document.getElementById("histPagination").innerHTML = "";
            return;
        }

        const totalPages = Math.max(1, Math.ceil(filteredHistory.length / perPage));
        histPage = Math.min(histPage, totalPages);
        const start = (histPage - 1) * perPage;

        tbody.innerHTML = filteredHistory.slice(start, start + perPage).map(function (r) {
            const s = studentById(r.student_id);
            return '<tr>' +
                '<td>' + schoolFormatDate(r.date) + '</td>' +
                '<td>' + (s ? '<a href="student-detail.html?id=' + s.id + '&tab=presences" style="text-decoration:none;font-weight:600;">' + esc(schoolFullName(s)) + '</a>' : "—") + '</td>' +
                '<td>' + esc(r.class_name) + '</td>' +
                '<td><span class="status-pill ' + r.status + '">' + SCHOOL_ATTENDANCE_STATUS[r.status] + '</span></td>' +
                '<td>' + (r.justified ? '<span class="status-pill justified">Justifié</span>' : '<span class="muted-cell">Non justifié</span>') + '</td>' +
                '<td>' + esc(r.reason || "—") + '</td>' +
                '<td><div class="row-actions">' +
                    '<button class="row-action-btn" title="' + (r.justified ? "Retirer la justification" : "Justifier") + '" data-justify-id="' + r.id + '"><i class="fa-solid ' + (r.justified ? "fa-file-circle-xmark" : "fa-file-circle-check") + '"></i></button>' +
                    '<button class="row-action-btn" title="Marquer présent (erreur d\'appel)" data-present-id="' + r.id + '"><i class="fa-solid fa-user-check"></i></button>' +
                '</div></td>' +
            '</tr>';
        }).join("");

        document.getElementById("histSummary").textContent =
            "Affichage de " + (start + 1) + " à " + Math.min(start + perPage, filteredHistory.length) + " sur " + filteredHistory.length + " enregistrements";

        const el = document.getElementById("histPagination");
        let html = '<button class="page-btn" data-page="' + (histPage - 1) + '" ' + (histPage === 1 ? "disabled" : "") + '><i class="fa-solid fa-chevron-left"></i></button>';
        let startPage = Math.max(1, histPage - 2);
        const endPage = Math.min(totalPages, startPage + 4);
        startPage = Math.max(1, endPage - 4);
        for (let p = startPage; p <= endPage; p++) {
            html += '<button class="page-btn' + (p === histPage ? " active" : "") + '" data-page="' + p + '">' + p + '</button>';
        }
        html += '<button class="page-btn" data-page="' + (histPage + 1) + '" ' + (histPage === totalPages ? "disabled" : "") + '><i class="fa-solid fa-chevron-right"></i></button>';
        el.innerHTML = html;
        el.querySelectorAll("[data-page]").forEach(function (btn) {
            btn.addEventListener("click", function () {
                histPage = parseInt(btn.getAttribute("data-page"), 10);
                renderHistory();
            });
        });
    }

    document.getElementById("histTableBody").addEventListener("click", async function (event) {
        const justifyBtn = event.target.closest("[data-justify-id]");
        const presentBtn = event.target.closest("[data-present-id]");
        let update = null, id = null;

        if (justifyBtn) {
            id = justifyBtn.getAttribute("data-justify-id");
            const row = historyRows.find(function (r) { return r.id === id; });
            if (row.justified) {
                update = { justified: false };
            } else {
                const reason = prompt("Motif de la justification (optionnel) :", row.reason || "");
                if (reason === null) return;
                update = { justified: true, reason: reason.trim() || row.reason || null };
            }
        }
        if (presentBtn) {
            id = presentBtn.getAttribute("data-present-id");
            if (!confirm("Marquer cet élève présent ce jour-là (correction d'une erreur d'appel) ?")) return;
            update = { status: "present", justified: false, reason: null };
        }
        if (!update) return;

        const { error } = await ecoleProClient.from("attendance").update(update).eq("id", id);
        if (error) { alert("Erreur : " + error.message); return; }
        await Promise.all([loadHistory(), loadMonthStats()]);
    });

    ["histFrom", "histTo", "histClass", "histStatus"].forEach(function (id) {
        document.getElementById(id).addEventListener("change", loadHistory);
    });
    document.getElementById("histJustified").addEventListener("change", filterHistory);
    document.getElementById("histSearch").addEventListener("input", filterHistory);

    /* =========================================
       ONGLETS
    ========================================= */

    let historyLoaded = false;

    document.querySelectorAll(".detail-tab").forEach(function (tab) {
        tab.addEventListener("click", function () {
            document.querySelectorAll(".detail-tab").forEach(function (t) { t.classList.remove("active"); });
            tab.classList.add("active");
            const target = tab.getAttribute("data-tab");
            document.querySelectorAll(".detail-panel").forEach(function (panel) {
                panel.hidden = panel.getAttribute("data-panel") !== target;
            });
            if (target === "history" && !historyLoaded) {
                historyLoaded = true;
                loadHistory();
            }
        });
    });

    /* =========================================
       EXPORT CSV
    ========================================= */

    document.getElementById("exportBtn").addEventListener("click", async function () {
        if (!historyLoaded) { historyLoaded = true; await loadHistory(); }
        if (!filteredHistory.length) {
            alert("Aucune absence ni aucun retard à exporter avec les filtres de l'historique.");
            return;
        }
        schoolDownloadCsv(
            "absences-retards-" + schoolTodayIso() + ".csv",
            ["Date", "Matricule", "Élève", "Classe", "Statut", "Justifié", "Motif"],
            filteredHistory.map(function (r) {
                const s = studentById(r.student_id);
                return [r.date, s ? s.matricule : "", s ? schoolFullName(s) : "", r.class_name, SCHOOL_ATTENDANCE_STATUS[r.status], r.justified ? "Oui" : "Non", r.reason];
            })
        );
    });

    /* =========================================
       LANCEMENT (?class=... présélectionne la classe)
    ========================================= */

    await loadBase();
    loadMonthStats();
    renderQueueBanner();
    flushQueue();

    const classParam = new URLSearchParams(window.location.search).get("class");
    if (classParam) {
        document.getElementById("callClass").value = classParam;
        loadCall();
    }

});
