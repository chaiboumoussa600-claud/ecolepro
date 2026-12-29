/* =========================================================================
   ÉCOLEPRO — settings-extra.js
   Onglets de Paramètres ajoutés après coup (l'affichage des onglets reste
   géré par settings.js) :
     - Année scolaire : dates des trimestres (table school_periods, SQL 17)
     - Données       : export Excel de toutes les données de l'école
     - Journal       : journal des actions (table audit_log, SQL 18)
========================================================================= */

document.addEventListener("DOMContentLoaded", async function () {

    const esc = schoolEscape;

    const profile = await schoolRequireSession();
    if (!profile) return;
    const schoolId = profile.school_id;

    /* ---- Carte d'identité du profil (onglet Mon profil) ---- */
    (async function () {
        const name = profile.full_name || "—";
        document.getElementById("profileHeroAvatar").textContent = name.split(" ").map(function (w) { return w[0]; }).slice(0, 2).join("").toUpperCase() || "?";
        document.getElementById("profileHeroName").textContent = name;
        let email = "";
        try { email = (await ecoleProClient.auth.getSession()).data.session.user.email || ""; } catch (e) { /* ignore */ }
        document.getElementById("profileHeroRole").textContent = "Administrateur · " + (profile.schools && profile.schools.name ? profile.schools.name : "École") + (email ? " · " + email : "");
    })();

    function onFirstOpen(tabName, fn) {
        let done = false;
        const tab = document.querySelector('.settings-tab[data-tab="' + tabName + '"]');
        if (!tab) return;
        tab.addEventListener("click", function () {
            if (done) return;
            done = true;
            fn();
        });
        if (tab.classList.contains("active")) { done = true; fn(); }
    }

    function showMsg(id, text, ok) {
        const el = document.getElementById(id);
        el.innerHTML = text;
        el.className = "settings-msg show " + (ok ? "success" : "error");
    }

    function missingScript(error, script) {
        return /schema cache|does not exist|relation|function/i.test(error.message)
            ? "Module non installé : exécutez <code>sql/" + script + "</code> dans Supabase."
            : esc(error.message);
    }

    /* =========================================
       ANNÉE SCOLAIRE : DATES DES TRIMESTRES
    ========================================= */

    const PERIOD_NAMES = ["1er Trimestre", "2ème Trimestre", "3ème Trimestre"];
    let periodRows = [];

    function populateYears() {
        const current = schoolCurrentYear();
        const start = parseInt(current.slice(0, 4), 10);
        const years = [(start - 1) + "-" + start, current, (start + 1) + "-" + (start + 2)];
        const select = document.getElementById("periodYear");
        select.innerHTML = years.map(function (y) { return '<option value="' + y + '">' + y + (y === current ? " (en cours)" : "") + '</option>'; }).join("");
        select.value = current;
    }

    function daysBetween(a, b) {
        if (!a || !b) return null;
        return Math.round((new Date(b + "T00:00:00") - new Date(a + "T00:00:00")) / 86400000) + 1;
    }

    function renderPeriods() {
        document.getElementById("periodsTableBody").innerHTML = PERIOD_NAMES.map(function (name, i) {
            const row = periodRows.find(function (r) { return r.name === name; }) || {};
            const days = daysBetween(row.start_date, row.end_date);
            return '<tr data-index="' + i + '"><td><strong>' + esc(name) + '</strong></td>' +
                '<td><input type="date" data-field="start_date" value="' + (row.start_date || "") + '"></td>' +
                '<td><input type="date" data-field="end_date" value="' + (row.end_date || "") + '"></td>' +
                '<td class="muted-cell">' + (days ? days + " jours" : "—") + '</td></tr>';
        }).join("");
    }

    async function loadPeriods() {
        const year = document.getElementById("periodYear").value;
        const { data, error } = await ecoleProClient.from("school_periods").select("*")
            .eq("school_id", schoolId).eq("school_year", year);
        if (error) {
            document.getElementById("periodsTableBody").innerHTML =
                '<tr><td colspan="4"><div class="table-empty-state"><i class="fa-solid fa-triangle-exclamation"></i>' + missingScript(error, "17_ecolepro_school_periods.sql") + '</div></td></tr>';
            document.getElementById("periodsSaveBtn").disabled = true;
            return;
        }
        document.getElementById("periodsSaveBtn").disabled = false;
        periodRows = data || [];
        renderPeriods();
    }

    function readPeriodInputs() {
        return Array.from(document.querySelectorAll("#periodsTableBody tr[data-index]")).map(function (tr) {
            return {
                name: PERIOD_NAMES[parseInt(tr.getAttribute("data-index"), 10)],
                start_date: tr.querySelector('[data-field="start_date"]').value || null,
                end_date: tr.querySelector('[data-field="end_date"]').value || null
            };
        });
    }

    document.getElementById("periodYear").addEventListener("change", loadPeriods);

    document.getElementById("periodsTableBody").addEventListener("change", function () {
        periodRows = readPeriodInputs();
        renderPeriods();
    });

    document.getElementById("periodDefaultsBtn").addEventListener("click", function () {
        const start = parseInt(document.getElementById("periodYear").value.slice(0, 4), 10);
        const end = start + 1;
        periodRows = [
            { name: PERIOD_NAMES[0], start_date: start + "-09-15", end_date: start + "-12-20" },
            { name: PERIOD_NAMES[1], start_date: end + "-01-05", end_date: end + "-03-31" },
            { name: PERIOD_NAMES[2], start_date: end + "-04-10", end_date: end + "-06-30" }
        ];
        renderPeriods();
        showMsg("periodsMsg", "Dates proposées : ajustez-les au calendrier de votre école, puis enregistrez.", true);
    });

    document.getElementById("periodsSaveBtn").addEventListener("click", async function () {
        const year = document.getElementById("periodYear").value;
        const rows = readPeriodInputs();

        const incomplete = rows.filter(function (r) { return (r.start_date && !r.end_date) || (!r.start_date && r.end_date); });
        if (incomplete.length) { showMsg("periodsMsg", "Renseignez le début ET la fin de : " + incomplete.map(function (r) { return r.name; }).join(", ") + ".", false); return; }
        const reversed = rows.filter(function (r) { return r.start_date && r.end_date && r.end_date < r.start_date; });
        if (reversed.length) { showMsg("periodsMsg", "La fin doit être après le début pour : " + reversed.map(function (r) { return r.name; }).join(", ") + ".", false); return; }
        const filled = rows.filter(function (r) { return r.start_date && r.end_date; });
        for (let i = 1; i < filled.length; i++) {
            if (filled[i].start_date <= filled[i - 1].end_date) {
                showMsg("periodsMsg", "Les trimestres se chevauchent : " + filled[i - 1].name + " et " + filled[i].name + ".", false);
                return;
            }
        }

        const upserts = filled.map(function (r) {
            return { school_id: schoolId, school_year: year, name: r.name, start_date: r.start_date, end_date: r.end_date, sort_order: PERIOD_NAMES.indexOf(r.name) };
        });
        const emptied = rows.filter(function (r) { return !r.start_date && !r.end_date; }).map(function (r) { return r.name; });

        let error = null;
        if (upserts.length) ({ error } = await ecoleProClient.from("school_periods").upsert(upserts, { onConflict: "school_id,school_year,name" }));
        if (!error && emptied.length) ({ error } = await ecoleProClient.from("school_periods").delete().eq("school_id", schoolId).eq("school_year", year).in("name", emptied));

        if (error) { showMsg("periodsMsg", "Erreur : " + esc(error.message), false); return; }
        showMsg("periodsMsg", "Dates enregistrées pour " + year + ". Les prochains bulletins générés utiliseront l'assiduité de chaque trimestre.", true);
        loadPeriods();
    });

    onFirstOpen("schoolYear", function () { populateYears(); loadPeriods(); });

    /* =========================================
       DONNÉES : EXPORT EXCEL COMPLET
       (bibliothèque SheetJS chargée seulement au clic)
    ========================================= */

    function loadSheetJs() {
        if (window.XLSX) return Promise.resolve();
        return new Promise(function (resolve, reject) {
            const s = document.createElement("script");
            s.src = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
            s.onload = resolve;
            s.onerror = function () { reject(new Error("impossible de charger le module Excel (connexion Internet ?)")); };
            document.head.appendChild(s);
        });
    }

    document.getElementById("exportAllBtn").addEventListener("click", async function () {
        const btn = this;
        const original = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Préparation du fichier...';

        try {
            await loadSheetJs();

            const fetchTable = function (table, columns) {
                return schoolFetchAll(function () { return ecoleProClient.from(table).select(columns || "*").eq("school_id", schoolId).order("id"); });
            };

            const [students, parents, links, teachers, classes, fees, payments, grades, attendance, cards] = await Promise.all([
                fetchTable("students"), fetchTable("parents"), fetchTable("student_parents"), fetchTable("teachers"),
                fetchTable("classes"), fetchTable("fees"), fetchTable("school_payments"), fetchTable("grades"),
                fetchTable("attendance"), fetchTable("report_cards")
            ]);

            const byId = {};
            (students.data || []).forEach(function (s) { byId[s.id] = s; });
            const name = function (id) { const s = byId[id]; return s ? s.last_name + " " + s.first_name : ""; };
            const mat = function (id) { const s = byId[id]; return s ? s.matricule : ""; };
            const parentById = {};
            (parents.data || []).forEach(function (p) { parentById[p.id] = p; });

            const sheets = [
                ["Élèves", (students.data || []).map(function (s) { return { "Matricule": s.matricule, "Nom": s.last_name, "Prénom": s.first_name, "Classe": s.class_name, "Sexe": s.sex, "Date de naissance": s.birth_date, "Téléphone parent": s.parent_phone, "Email parent": s.parent_email, "Adresse": s.address, "Statut": s.status, "Inscrit le": (s.created_at || "").slice(0, 10) }; })],
                ["Parents", (links.data || []).map(function (l) { const p = parentById[l.parent_id] || {}; return { "Parent": (p.last_name || "") + " " + (p.first_name || ""), "Téléphone": p.phone, "Email": p.email, "Lien": l.relationship, "Contact principal": l.is_primary ? "Oui" : "", "Élève": name(l.student_id), "Matricule": mat(l.student_id) }; })],
                ["Enseignants", (teachers.data || []).map(function (t) { return { "Nom": t.last_name, "Prénom": t.first_name, "Matière": t.subject, "Classes": t.classes, "Téléphone": t.phone, "Email": t.email, "Statut": t.status }; })],
                ["Classes", (classes.data || []).map(function (c) { return { "Classe": c.name, "Niveau": c.level, "Salle": c.room, "Capacité": c.capacity, "Année": c.school_year, "Statut": c.status }; })],
                ["Frais", (fees.data || []).map(function (f) { return { "Frais": f.name, "Catégorie": SCHOOL_FEE_CATEGORIES[f.category] || f.category, "Montant": Number(f.amount), "Classe": f.student_id ? "Élève : " + name(f.student_id) : (f.class_name || "Toutes"), "Année": f.school_year, "Date limite": f.due_date, "Actif": f.is_active ? "Oui" : "Non" }; })],
                ["Paiements", (payments.data || []).map(function (p) { return { "N° reçu": p.receipt_number, "Date": p.paid_at, "Matricule": mat(p.student_id), "Élève": name(p.student_id), "Classe": p.class_name, "Frais": p.fee_name, "Montant": Number(p.amount), "Mode": SCHOOL_PAYMENT_METHODS[p.method] || p.method, "Référence": p.reference, "Versé par": p.payer_name, "Enregistré par": p.recorded_by_name, "Statut": p.status === "annule" ? "Annulé" : "Payé", "Motif annulation": p.cancel_reason }; })],
                ["Notes", (grades.data || []).map(function (g) { return { "Matricule": mat(g.student_id), "Élève": name(g.student_id), "Classe": g.class_name, "Matière": g.subject, "Période": g.period, "Type": g.evaluation_type, "Évaluation": g.evaluation_name, "Note": Number(g.score), "Sur": Number(g.max_score), "Coefficient": Number(g.coefficient) }; })],
                ["Présences", (attendance.data || []).filter(function (a) { return a.status !== "present"; }).map(function (a) { return { "Date": a.date, "Matricule": mat(a.student_id), "Élève": name(a.student_id), "Classe": a.class_name, "Statut": SCHOOL_ATTENDANCE_STATUS[a.status], "Justifié": a.justified ? "Oui" : "Non", "Motif": a.reason }; })],
                ["Bulletins", (cards.data || []).map(function (r) { return { "Matricule": mat(r.student_id), "Élève": name(r.student_id), "Classe": r.class_name, "Période": r.period, "Année": r.school_year, "Moyenne": r.general_average === null ? "" : Number(r.general_average), "Rang": r.class_rank, "Effectif": r.class_size, "Appréciation": r.general_comment, "Assiduité": r.attendance_note }; })]
            ];

            const wb = XLSX.utils.book_new();
            sheets.forEach(function (sheet) {
                const rows = sheet[1].length ? sheet[1] : [{ "Information": "Aucune donnée" }];
                XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), sheet[0]);
            });

            const schoolName = (profile.schools && profile.schools.name ? profile.schools.name : "ecole").replace(/[^\wÀ-ÿ-]+/g, "-");
            XLSX.writeFile(wb, "ecolepro-" + schoolName + "-" + schoolTodayIso() + ".xlsx");

            const missing = [students, parents, teachers, classes, fees, payments, grades, attendance, cards].filter(function (r) { return r.error; }).length;
            showMsg("exportAllMsg", "Fichier téléchargé : " + (students.data || []).length + " élèves, " + (payments.data || []).length + " paiements, " + (grades.data || []).length + " notes." +
                (missing ? " (" + missing + " module(s) non installé(s) : feuilles vides.)" : "") +
                " Les présences listent uniquement les absences et retards.", true);
        } catch (err) {
            showMsg("exportAllMsg", "Erreur : " + esc(err.message), false);
        } finally {
            btn.disabled = false;
            btn.innerHTML = original;
        }
    });

    /* =========================================
       JOURNAL DES ACTIONS
    ========================================= */

    const TABLE_LABELS = { school_payments: "Paiement", fees: "Frais", students: "Élève", grades: "Note", classes: "Classe", teachers: "Enseignant" };
    const ACTION_LABELS = { insert: "Ajout", update: "Modification", delete: "Suppression" };
    const FIELD_LABELS = {
        first_name: "prénom", last_name: "nom", class_name: "classe", status: "statut", amount: "montant", name: "nom",
        due_date: "date limite", is_active: "actif", parent_phone: "téléphone parent", parent_email: "email parent",
        birth_date: "date de naissance", sex: "sexe", address: "adresse", score: "note", coefficient: "coefficient",
        subject: "matière", phone: "téléphone", email: "email", classes: "classes", level: "niveau", room: "salle",
        capacity: "capacité", main_teacher_id: "enseignant principal", category: "catégorie", school_year: "année",
        method: "mode", reference: "référence", paid_at: "date", cancel_reason: "motif", photo_url: "photo"
    };
    const IGNORED_FIELDS = ["updated_at", "created_at", "cancelled_at", "parent_access_code", "id", "school_id"];

    let studentNames = {};
    let journalRows = [];
    let journalPage = 0;
    const JOURNAL_PAGE = 100;

    function fmtValue(key, v) {
        if (v === null || v === undefined || v === "") return "—";
        if (key === "amount") return schoolFormatMoney(v);
        if (key === "is_active") return v ? "oui" : "non";
        return String(v);
    }

    function changesText(oldData, newData) {
        return Object.keys(newData || {}).filter(function (k) {
            return IGNORED_FIELDS.indexOf(k) === -1 && JSON.stringify(oldData[k]) !== JSON.stringify(newData[k]);
        }).map(function (k) {
            return (FIELD_LABELS[k] || k) + " : " + fmtValue(k, oldData[k]) + " → " + fmtValue(k, newData[k]);
        }).join(" ; ");
    }

    function describe(row) {
        const d = row.new_data || row.old_data || {};
        const who = d.student_id ? (studentNames[d.student_id] || "élève supprimé") : null;
        let what = "";

        switch (row.table_name) {
            case "school_payments":
                what = "Reçu " + (d.receipt_number || "") + " — " + schoolFormatMoney(d.amount) + (who ? " — " + who : "") + (d.fee_name ? " (" + d.fee_name + ")" : "");
                if (row.action === "update" && row.old_data && row.new_data && row.old_data.status !== "annule" && row.new_data.status === "annule") {
                    return "<strong>Annulation</strong> du paiement " + esc(what) + (d.cancel_reason ? " — motif : " + esc(d.cancel_reason) : "");
                }
                break;
            case "fees":
                what = "« " + (d.name || "") + " » " + schoolFormatMoney(d.amount) + (d.student_id ? " — " + who : " — " + (d.class_name || "toutes les classes"));
                break;
            case "students":
                what = (d.first_name || "") + " " + (d.last_name || "") + " (" + (d.matricule || "") + ", " + (d.class_name || "sans classe") + ")";
                break;
            case "grades":
                what = (who || "") + " — " + (d.subject || "") + ", " + (d.evaluation_name || "") + " (" + (d.period || "") + ")";
                break;
            case "classes":
                what = d.name || "";
                break;
            case "teachers":
                what = (d.first_name || "") + " " + (d.last_name || "");
                break;
            default:
                what = row.table_name;
        }

        let html = esc(what);
        if (row.action === "update" && row.old_data && row.new_data) {
            const changes = changesText(row.old_data, row.new_data);
            if (changes) html += '<div class="muted-cell">' + esc(changes) + '</div>';
        }
        return html;
    }

    async function loadJournal(append) {
        const tbody = document.getElementById("journalTableBody");
        if (!append) {
            journalPage = 0;
            journalRows = [];
            tbody.innerHTML = '<tr><td colspan="4"><div class="table-loading-state"><i class="fa-solid fa-spinner fa-spin"></i> Chargement...</div></td></tr>';
        }

        let q = ecoleProClient.from("audit_log").select("*").eq("school_id", schoolId);
        const table = document.getElementById("journalTable").value;
        const action = document.getElementById("journalAction").value;
        const from = document.getElementById("journalFrom").value;
        if (table) q = q.eq("table_name", table);
        if (action) q = q.eq("action", action);
        if (from) q = q.gte("created_at", from + "T00:00:00");

        const { data, error } = await q.order("created_at", { ascending: false })
            .range(journalPage * JOURNAL_PAGE, (journalPage + 1) * JOURNAL_PAGE - 1);

        if (error) {
            tbody.innerHTML = '<tr><td colspan="4"><div class="table-empty-state"><i class="fa-solid fa-triangle-exclamation"></i>' + missingScript(error, "18_ecolepro_audit_log.sql") + '</div></td></tr>';
            return;
        }

        journalRows = journalRows.concat(data || []);
        journalPage++;
        document.getElementById("journalMoreBtn").style.display = (data || []).length === JOURNAL_PAGE ? "" : "none";
        renderJournal();
    }

    function renderJournal() {
        const search = document.getElementById("journalSearch").value.trim().toLowerCase();
        const rows = journalRows.map(function (r) { return { row: r, html: describe(r) }; })
            .filter(function (x) { return !search || (x.html + " " + (x.row.changed_by_name || "")).toLowerCase().includes(search); });

        document.getElementById("journalTableBody").innerHTML = rows.length
            ? rows.map(function (x) {
                const r = x.row;
                const pill = r.action === "delete" ? "absent" : r.action === "update" ? "partiel" : "present";
                return '<tr><td style="white-space:nowrap;">' + new Date(r.created_at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) + '</td>' +
                    '<td>' + esc(r.changed_by_name || "Système") + '</td>' +
                    '<td><span class="status-pill ' + pill + '">' + ACTION_LABELS[r.action] + '</span> <span class="muted-cell">' + (TABLE_LABELS[r.table_name] || r.table_name) + '</span></td>' +
                    '<td>' + x.html + '</td></tr>';
            }).join("")
            : '<tr><td colspan="4"><div class="table-empty-state"><i class="fa-solid fa-clock-rotate-left"></i>Aucune action enregistrée' + (search ? " pour cette recherche" : "") + '.</div></td></tr>';

        document.getElementById("journalSummary").textContent = rows.length + " action" + (rows.length > 1 ? "s" : "") + " affichée" + (rows.length > 1 ? "s" : "");
    }

    ["journalTable", "journalAction", "journalFrom"].forEach(function (id) {
        document.getElementById(id).addEventListener("change", function () { loadJournal(false); });
    });
    document.getElementById("journalSearch").addEventListener("input", renderJournal);
    document.getElementById("journalMoreBtn").addEventListener("click", function () { loadJournal(true); });

    onFirstOpen("journal", async function () {
        const { data } = await schoolFetchAll(function () {
            return ecoleProClient.from("students").select("id, first_name, last_name").eq("school_id", schoolId).order("id");
        });
        (data || []).forEach(function (s) { studentNames[s.id] = s.first_name + " " + s.last_name; });
        loadJournal(false);
    });

});
