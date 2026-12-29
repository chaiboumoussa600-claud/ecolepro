/* =========================================================================
   ÉCOLEPRO — fees.js
   Onglets « Situation des élèves » et « Frais & tarifs » de la page
   Paiements (payments.html) : frais scolaires (table fees) et situation
   financière de chaque élève, calculée à partir des paiements.
   Les onglets eux-mêmes sont gérés par payments.js.
   Règles de calcul : school-utils.js (schoolStudentFinance).
========================================================================= */

document.addEventListener("DOMContentLoaded", async function () {

    const esc = schoolEscape;

    let currentSchoolId = null;
    let allFees = [];
    let allStudents = [];
    let allPayments = [];
    let allClasses = [];
    let situations = [];        // [{ student, finance, status }]
    let filteredSituations = [];
    let currentPage = 1;
    const perPage = 25;
    let editingFeeId = null;

    const profile = await schoolRequireSession();
    if (!profile) return;
    currentSchoolId = profile.school_id;

    /* =========================================
       ANNÉE SCOLAIRE
    ========================================= */

    function selectedYear() {
        return document.getElementById("feeYearSelect").value;
    }

    /** Une année "2026-2027" couvre du 1er septembre 2026 au 31 août 2027. */
    function yearRange(year) {
        const start = parseInt(String(year).slice(0, 4), 10);
        if (!start) return null;
        return { from: start + "-09-01", to: (start + 1) + "-08-31" };
    }

    /** Paiements de l'année : rattachés à un frais de l'année, ou libres et datés dans l'année. */
    function paymentsOfYear(year) {
        const feeIds = new Set(allFees.filter(function (f) { return !f.school_year || f.school_year === year; }).map(function (f) { return f.id; }));
        const range = yearRange(year);
        return allPayments.filter(function (p) {
            if (p.fee_id) return feeIds.has(p.fee_id);
            return !range || (p.paid_at >= range.from && p.paid_at <= range.to);
        });
    }

    function populateYearSelect() {
        const select = document.getElementById("feeYearSelect");
        const current = select.value || schoolCurrentYear();
        const years = new Set([schoolCurrentYear()]);
        allFees.forEach(function (f) { if (f.school_year) years.add(f.school_year); });
        select.innerHTML = Array.from(years).sort().reverse().map(function (y) {
            return '<option value="' + esc(y) + '">Année ' + esc(y) + '</option>';
        }).join("");
        select.value = years.has(current) ? current : schoolCurrentYear();
    }

    document.getElementById("feeYearSelect").addEventListener("change", computeAll);

    /* =========================================
       CHARGEMENT
    ========================================= */

    async function loadAll() {
        const [feesRes, studentsRes, paymentsRes, classesRes] = await Promise.all([
            schoolFetchAll(function () { return ecoleProClient.from("fees").select("*").eq("school_id", currentSchoolId).order("id"); }),
            schoolFetchAll(function () { return ecoleProClient.from("students").select("id, first_name, last_name, matricule, class_name, status, photo_url").eq("school_id", currentSchoolId).order("id"); }),
            schoolFetchAll(function () { return ecoleProClient.from("school_payments").select("id, student_id, fee_id, amount, status, paid_at").eq("school_id", currentSchoolId).order("id"); }),
            ecoleProClient.from("classes").select("name").eq("school_id", currentSchoolId)
        ]);

        schoolShowLoadErrors([
            { res: feesRes, label: "frais scolaires", script: "13_ecolepro_fees_payments_schema.sql" },
            { res: paymentsRes, label: "paiements", script: "13_ecolepro_fees_payments_schema.sql" },
            { res: studentsRes, label: "élèves", script: "03_ecolepro_students_schema.sql" }
        ]);

        allFees = (feesRes.data || []).sort(function (a, b) {
            return (a.due_date || "9999").localeCompare(b.due_date || "9999") || a.name.localeCompare(b.name, "fr");
        });
        allStudents = (studentsRes.data || []).sort(schoolSortByName);
        allPayments = paymentsRes.data || [];
        allClasses = classesRes.data || [];

        populateYearSelect();
        populateClassSelects();
        computeAll();
    }

    function classNames() {
        const names = new Set(allClasses.map(function (c) { return c.name; }));
        allStudents.forEach(function (s) { if (s.class_name) names.add(s.class_name); });
        return schoolSortClassNames(Array.from(names));
    }

    function populateClassSelects() {
        const options = classNames().map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join("");
        const filter = document.getElementById("sitClass");
        const current = filter.value;
        filter.innerHTML = '<option value="">Toutes les classes</option>' + options;
        filter.value = current;
        document.getElementById("fClass").innerHTML = '<option value="">Toutes les classes</option>' + options;
        document.getElementById("fCategory").innerHTML = Object.keys(SCHOOL_FEE_CATEGORIES).map(function (k) {
            return '<option value="' + k + '">' + SCHOOL_FEE_CATEGORIES[k] + '</option>';
        }).join("");
    }

    /* =========================================
       CALCULS
    ========================================= */

    function computeAll() {
        const year = selectedYear();
        const yearFees = allFees.filter(function (f) { return !f.school_year || f.school_year === year; });
        const yearPayments = paymentsOfYear(year);
        const activeStudents = allStudents.filter(function (s) { return s.status === "actif"; });

        situations = activeStudents.map(function (s) {
            const finance = schoolStudentFinance(s, yearFees, yearPayments, year);
            return { student: s, finance: finance, status: schoolFinanceStatus(finance) };
        });

        const due = situations.reduce(function (sum, x) { return sum + x.finance.due; }, 0);
        const balance = situations.reduce(function (sum, x) { return sum + x.finance.balance; }, 0);
        const paid = yearPayments.filter(function (p) { return p.status !== "annule"; })
            .reduce(function (sum, p) { return sum + (parseFloat(p.amount) || 0); }, 0);
        const overdue = situations.filter(function (x) { return x.finance.overdue; }).length;

        document.getElementById("feeStatDue").textContent = schoolFormatMoney(due);
        document.getElementById("feeStatPaid").textContent = schoolFormatMoney(paid);
        document.getElementById("feeStatBalance").textContent = schoolFormatMoney(balance);
        document.getElementById("feeStatRate").textContent = due > 0 ? Math.round((due - balance) / due * 100) + "%" : "—";
        document.getElementById("feeStatOverdue").textContent = overdue.toLocaleString("fr-FR");

        renderFees(yearFees, activeStudents, yearPayments);
        applyFilters();
    }

    /* =========================================
       FRAIS DÉFINIS
    ========================================= */

    function progressHtml(pct) {
        const cls = pct >= 80 ? "" : pct >= 40 ? " warn" : " bad";
        return '<div style="display:flex;align-items:center;gap:8px;"><div class="progress-bar' + cls + '" style="flex:1;"><span style="width:' + Math.min(100, pct) + '%"></span></div>' +
            '<span class="muted-cell">' + Math.round(pct) + '%</span></div>';
    }

    function renderFees(yearFees, activeStudents, yearPayments) {
        const tbody = document.getElementById("feesTableBody");
        // Les scolarités saisies à l'inscription (fees.student_id) sont résumées sur une ligne à part
        const personal = yearFees.filter(function (f) { return f.student_id; });
        yearFees = yearFees.filter(function (f) { return !f.student_id; });
        document.getElementById("tabFeesCount").textContent = yearFees.length;

        if (!yearFees.length && !personal.length) {
            tbody.innerHTML = '<tr><td colspan="8"><div class="table-empty-state"><i class="fa-solid fa-sack-dollar"></i>' +
                'Aucun frais défini pour cette année. Commencez par « Ajouter un frais » (inscription, scolarité, tenue...).</div></td></tr>';
            return;
        }

        const today = schoolTodayIso();

        const allYearFees = yearFees.concat(personal);
        const feesByStudent = {};
        activeStudents.forEach(function (s) { feesByStudent[s.id] = schoolFeesForStudent(s, allYearFees, selectedYear()); });

        tbody.innerHTML = yearFees.map(function (f) {
            const concerned = activeStudents.filter(function (s) { return feesByStudent[s.id].indexOf(f) !== -1; }).length;
            const expected = concerned * (parseFloat(f.amount) || 0);
            const collected = yearPayments
                .filter(function (p) { return p.fee_id === f.id && p.status !== "annule"; })
                .reduce(function (s, p) { return s + (parseFloat(p.amount) || 0); }, 0);
            const pct = expected > 0 ? collected / expected * 100 : 0;
            const late = f.due_date && f.due_date < today;

            return '<tr>' +
                '<td><strong>' + esc(f.name) + '</strong>' + (f.description ? '<div class="muted-cell">' + esc(f.description) + '</div>' : "") + '</td>' +
                '<td>' + esc(SCHOOL_FEE_CATEGORIES[f.category] || f.category) + '</td>' +
                '<td><span class="class-pill" style="background:var(--db-blue-soft);color:var(--db-blue-text);">' + esc(f.class_name || "Toutes") + '</span>' +
                    '<div class="muted-cell">' + concerned + ' élève' + (concerned > 1 ? "s" : "") + '</div></td>' +
                '<td class="money-cell">' + schoolFormatMoney(f.amount) + '</td>' +
                '<td>' + (f.due_date ? '<span' + (late ? ' style="color:var(--db-red);font-weight:600;"' : "") + '>' + schoolFormatDate(f.due_date) + '</span>' : "—") + '</td>' +
                '<td style="min-width:170px;">' + progressHtml(pct) + '<div class="muted-cell">' + schoolFormatMoney(collected) + ' / ' + schoolFormatMoney(expected) + '</div></td>' +
                '<td><span class="status-pill ' + (f.is_active ? "actif" : "neutral") + '">' + (f.is_active ? "Actif" : "Désactivé") + '</span></td>' +
                '<td><div class="row-actions">' +
                    '<button class="row-action-btn" title="Modifier" data-edit-id="' + f.id + '"><i class="fa-solid fa-pen"></i></button>' +
                    '<button class="row-action-btn danger" title="Supprimer" data-delete-id="' + f.id + '"><i class="fa-solid fa-trash"></i></button>' +
                '</div></td>' +
            '</tr>';
        }).join("") + personalTuitionRow(personal, activeStudents, yearPayments);
    }

    /** Ligne de synthèse des scolarités saisies élève par élève à l'inscription. */
    function personalTuitionRow(personal, activeStudents, yearPayments) {
        const activeIds = new Set(activeStudents.map(function (s) { return s.id; }));
        const list = personal.filter(function (f) { return f.is_active !== false && activeIds.has(f.student_id); });
        if (!list.length) return "";

        const expected = list.reduce(function (s, f) { return s + (parseFloat(f.amount) || 0); }, 0);
        const ids = new Set(list.map(function (f) { return f.id; }));
        const collected = yearPayments
            .filter(function (p) { return ids.has(p.fee_id) && p.status !== "annule"; })
            .reduce(function (s, p) { return s + (parseFloat(p.amount) || 0); }, 0);
        const exempt = list.filter(function (f) { return !(parseFloat(f.amount) > 0); }).length;

        return '<tr>' +
            '<td><strong>Scolarités fixées à l\'inscription</strong><div class="muted-cell">Montant propre à chaque élève — modifiable depuis sa fiche (onglet Paiements)' +
                (exempt ? ' · ' + exempt + ' exonéré' + (exempt > 1 ? "s" : "") : "") + '</div></td>' +
            '<td>' + SCHOOL_FEE_CATEGORIES.scolarite + '</td>' +
            '<td><span class="class-pill" style="background:var(--db-orange-soft);color:var(--db-orange-text);">Par élève</span><div class="muted-cell">' + list.length + ' élève' + (list.length > 1 ? "s" : "") + '</div></td>' +
            '<td class="money-cell">' + schoolFormatMoney(expected) + '</td>' +
            '<td>—</td>' +
            '<td style="min-width:170px;">' + progressHtml(expected > 0 ? collected / expected * 100 : 100) + '<div class="muted-cell">' + schoolFormatMoney(collected) + ' / ' + schoolFormatMoney(expected) + '</div></td>' +
            '<td><span class="status-pill actif">Actif</span></td>' +
            '<td></td>' +
        '</tr>';
    }

    document.getElementById("feesTableBody").addEventListener("click", function (event) {
        const editBtn = event.target.closest("[data-edit-id]");
        const deleteBtn = event.target.closest("[data-delete-id]");
        if (editBtn) openModal(editBtn.getAttribute("data-edit-id"));
        if (deleteBtn) deleteFee(deleteBtn.getAttribute("data-delete-id"));
    });

    async function deleteFee(id) {
        const fee = allFees.find(function (f) { return f.id === id; });
        if (!fee) return;
        const paidCount = allPayments.filter(function (p) { return p.fee_id === id && p.status !== "annule"; }).length;

        const question = paidCount
            ? "Ce frais a déjà " + paidCount + " paiement(s). Les reçus restent conservés (avec l'intitulé du frais), mais ils ne seront plus rattachés à un frais. " +
              "Conseil : désactivez plutôt le frais. Supprimer quand même « " + fee.name + " » ?"
            : "Supprimer le frais « " + fee.name + " » ?";
        if (!confirm(question)) return;

        const { error } = await ecoleProClient.from("fees").delete().eq("id", id);
        if (error) {
            alert("Erreur lors de la suppression : " + error.message);
            return;
        }
        await loadAll();
        window.dispatchEvent(new CustomEvent("ecolepro:fees-changed"));
    }

    /* =========================================
       SITUATION DES ÉLÈVES
    ========================================= */

    function applyFilters() {
        const search = document.getElementById("sitSearch").value.trim().toLowerCase();
        const classVal = document.getElementById("sitClass").value;
        const situationVal = document.getElementById("sitSituation").value;

        filteredSituations = situations.filter(function (x) {
            const s = x.student;
            const fullName = (s.first_name + " " + s.last_name).toLowerCase();
            const matchesSearch = !search || fullName.includes(search) || (s.matricule || "").toLowerCase().includes(search);
            const matchesClass = !classVal || s.class_name === classVal;
            let matchesSituation = true;
            if (situationVal === "solde") matchesSituation = x.finance.due > 0 && x.finance.balance <= 0;
            if (situationVal === "partiel") matchesSituation = x.finance.balance > 0 && x.finance.paid > 0;
            if (situationVal === "impaye") matchesSituation = x.finance.balance > 0 && x.finance.paid <= 0;
            if (situationVal === "retard") matchesSituation = x.finance.overdue;
            if (situationVal === "restant") matchesSituation = x.finance.balance > 0;
            return matchesSearch && matchesClass && matchesSituation;
        });

        currentPage = 1;
        renderSituations();
    }

    document.getElementById("sitSearch").addEventListener("input", applyFilters);
    ["sitClass", "sitSituation"].forEach(function (id) {
        document.getElementById(id).addEventListener("change", applyFilters);
    });
    document.getElementById("sitResetBtn").addEventListener("click", function () {
        document.getElementById("sitSearch").value = "";
        document.getElementById("sitClass").value = "";
        document.getElementById("sitSituation").value = "";
        applyFilters();
    });

    function renderSituations() {
        const tbody = document.getElementById("situationTableBody");

        if (!filteredSituations.length) {
            tbody.innerHTML = '<tr><td colspan="8"><div class="table-empty-state"><i class="fa-solid fa-user-graduate"></i>Aucun élève ne correspond à ces critères.</div></td></tr>';
            document.getElementById("sitSummary").textContent = "0 élève";
            document.getElementById("sitPagination").innerHTML = "";
            return;
        }

        const totalPages = Math.max(1, Math.ceil(filteredSituations.length / perPage));
        currentPage = Math.min(currentPage, totalPages);
        const start = (currentPage - 1) * perPage;

        tbody.innerHTML = filteredSituations.slice(start, start + perPage).map(function (x) {
            const s = x.student, f = x.finance;
            const pct = f.due > 0 ? (f.due - f.balance) / f.due * 100 : 100;
            return '<tr>' +
                '<td><div class="student-name-cell"><div class="student-avatar-sm">' + schoolInitials(s.first_name, s.last_name) + '</div>' +
                    '<div><strong>' + esc(schoolFullName(s)) + '</strong><div class="muted-cell">' + esc(s.matricule) + '</div></div></div></td>' +
                '<td>' + esc(s.class_name || "—") + '</td>' +
                '<td class="money-cell">' + schoolFormatMoney(f.due) + '</td>' +
                '<td class="money-cell ok">' + schoolFormatMoney(f.paid) + '</td>' +
                '<td class="money-cell' + (f.balance > 0 ? " danger" : "") + '">' + schoolFormatMoney(f.balance) + '</td>' +
                '<td style="min-width:130px;">' + (f.due > 0 ? progressHtml(pct) : '<span class="muted-cell">—</span>') + '</td>' +
                '<td><span class="status-pill ' + x.status.cls + '">' + x.status.label + '</span></td>' +
                '<td><div class="row-actions">' +
                    (f.balance > 0 ? '<a class="row-action-btn" href="payments.html?student=' + s.id + '" title="Encaisser un paiement"><i class="fa-solid fa-cash-register"></i></a>' : "") +
                    '<a class="row-action-btn" href="student-detail.html?id=' + s.id + '&tab=paiements" title="Voir la fiche"><i class="fa-solid fa-eye"></i></a>' +
                '</div></td>' +
            '</tr>';
        }).join("");

        document.getElementById("sitSummary").textContent =
            "Affichage de " + (start + 1) + " à " + Math.min(start + perPage, filteredSituations.length) + " sur " + filteredSituations.length + " élèves";

        renderPagination(totalPages);
    }

    function renderPagination(totalPages) {
        const el = document.getElementById("sitPagination");
        let html = '<button class="page-btn" data-page="' + (currentPage - 1) + '" ' + (currentPage === 1 ? "disabled" : "") + '><i class="fa-solid fa-chevron-left"></i></button>';
        let startPage = Math.max(1, currentPage - 2);
        const endPage = Math.min(totalPages, startPage + 4);
        startPage = Math.max(1, endPage - 4);
        for (let p = startPage; p <= endPage; p++) {
            html += '<button class="page-btn' + (p === currentPage ? " active" : "") + '" data-page="' + p + '">' + p + '</button>';
        }
        html += '<button class="page-btn" data-page="' + (currentPage + 1) + '" ' + (currentPage === totalPages ? "disabled" : "") + '><i class="fa-solid fa-chevron-right"></i></button>';
        el.innerHTML = html;
        el.querySelectorAll("[data-page]").forEach(function (btn) {
            btn.addEventListener("click", function () {
                currentPage = parseInt(btn.getAttribute("data-page"), 10);
                renderSituations();
            });
        });
    }

    /* =========================================
       MODALE AJOUTER / MODIFIER
    ========================================= */

    const modal = document.getElementById("feeModal");

    function openModal(feeId) {
        editingFeeId = feeId || null;
        const f = feeId ? allFees.find(function (x) { return x.id === feeId; }) : null;

        document.getElementById("feeForm").reset();
        document.getElementById("feeMsg").classList.remove("show");
        document.getElementById("feeModalTitle").textContent = f ? "Modifier le frais" : "Ajouter un frais";

        document.getElementById("fName").value = f ? f.name : "";
        document.getElementById("fCategory").value = f ? f.category : "scolarite";
        document.getElementById("fAmount").value = f ? Math.round(parseFloat(f.amount)) : "";
        document.getElementById("fClass").value = f ? (f.class_name || "") : "";
        document.getElementById("fYear").value = f ? (f.school_year || "") : selectedYear();
        document.getElementById("fDueDate").value = f ? (f.due_date || "") : "";
        document.getElementById("fActive").value = f ? String(f.is_active) : "true";
        document.getElementById("fDescription").value = f ? (f.description || "") : "";

        modal.classList.add("show");
    }

    function closeModal() { modal.classList.remove("show"); }

    document.getElementById("addFeeBtn").addEventListener("click", function () { openModal(null); });
    document.getElementById("closeFeeModalBtn").addEventListener("click", closeModal);
    document.getElementById("cancelFeeModalBtn").addEventListener("click", closeModal);
    modal.addEventListener("click", function (e) { if (e.target === modal) closeModal(); });

    document.getElementById("feeForm").addEventListener("submit", async function (event) {
        event.preventDefault();

        const submitBtn = document.getElementById("submitFeeBtn");
        const msg = document.getElementById("feeMsg");
        submitBtn.disabled = true;
        submitBtn.textContent = "Enregistrement...";

        const payload = {
            school_id: currentSchoolId,
            name: document.getElementById("fName").value.trim(),
            category: document.getElementById("fCategory").value,
            amount: parseFloat(document.getElementById("fAmount").value),
            class_name: document.getElementById("fClass").value || null,
            school_year: document.getElementById("fYear").value.trim() || null,
            due_date: document.getElementById("fDueDate").value || null,
            is_active: document.getElementById("fActive").value === "true",
            description: document.getElementById("fDescription").value.trim() || null
        };

        const { error } = editingFeeId
            ? await ecoleProClient.from("fees").update(payload).eq("id", editingFeeId)
            : await ecoleProClient.from("fees").insert(payload);

        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fa-solid fa-check"></i> Enregistrer';

        if (error) {
            msg.textContent = "Erreur : " + error.message;
            msg.className = "settings-msg show error";
            return;
        }

        msg.textContent = editingFeeId ? "Frais mis à jour." : "Frais ajouté.";
        msg.className = "settings-msg show success";
        await loadAll();
        window.dispatchEvent(new CustomEvent("ecolepro:fees-changed"));
        setTimeout(closeModal, 800);
    });

    /* =========================================
       EXPORT CSV (situation des élèves)
    ========================================= */

    document.getElementById("sitExportBtn").addEventListener("click", function () {
        if (!filteredSituations.length) {
            alert("Aucun élève à exporter avec les filtres actuels.");
            return;
        }
        schoolDownloadCsv(
            "situation-frais-" + selectedYear() + "-" + schoolTodayIso() + ".csv",
            ["Matricule", "Prénom", "Nom", "Classe", "Total dû", "Payé", "Reste", "Situation"],
            filteredSituations.map(function (x) {
                return [x.student.matricule, x.student.first_name, x.student.last_name, x.student.class_name,
                    Math.round(x.finance.due), Math.round(x.finance.paid), Math.round(x.finance.balance), x.status.label];
            })
        );
    });

    /* =========================================
       LANCEMENT (?class=... / ?situation=... filtrent la situation des élèves,
       ex. depuis la carte « Impayés » du tableau de bord ou la fiche d'une classe ;
       payments.js ouvre alors l'onglet « Situation des élèves »)
    ========================================= */

    await loadAll();

    const params = new URLSearchParams(window.location.search);
    if (params.get("class") || params.get("situation")) {
        if (params.get("class")) document.getElementById("sitClass").value = params.get("class");
        if (params.get("situation")) document.getElementById("sitSituation").value = params.get("situation");
        applyFilters();
    }

});
