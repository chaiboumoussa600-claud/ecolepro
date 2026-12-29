/* =========================================================================
   ÉCOLEPRO — payments.js
   Page Paiements, onglet « Encaissements » : paiements des frais scolaires
   (table school_payments), historique, annulation, reçus (receipt.html).
   Gère aussi les 3 onglets de la page ; « Situation des élèves » et
   « Frais & tarifs » sont remplis par fees.js.
   Un paiement n'est jamais supprimé : il est annulé (status = 'annule').
========================================================================= */

document.addEventListener("DOMContentLoaded", async function () {

    const esc = schoolEscape;
    const params = new URLSearchParams(window.location.search);

    let currentSchoolId = null;
    let currentProfile = null;
    let allPayments = [];
    let allStudents = [];
    let allFees = [];
    let filteredPayments = [];
    let currentPage = 1;
    const perPage = 25;
    let selectedStudent = null;
    let cancellingPaymentId = null;

    currentProfile = await schoolRequireSession();
    if (!currentProfile) return;
    currentSchoolId = currentProfile.school_id;

    /* =========================================
       CHARGEMENT
    ========================================= */

    async function loadAll() {
        const [paymentsRes, studentsRes, feesRes] = await Promise.all([
            schoolFetchAll(function () { return ecoleProClient.from("school_payments").select("*").eq("school_id", currentSchoolId).order("created_at", { ascending: false }).order("id"); }),
            schoolFetchAll(function () { return ecoleProClient.from("students").select("id, first_name, last_name, matricule, class_name, status").eq("school_id", currentSchoolId).order("id"); }),
            schoolFetchAll(function () { return ecoleProClient.from("fees").select("*").eq("school_id", currentSchoolId).order("id"); })
        ]);

        schoolShowLoadErrors([
            { res: paymentsRes, label: "paiements", script: "13_ecolepro_fees_payments_schema.sql" },
            { res: feesRes, label: "frais scolaires", script: "13_ecolepro_fees_payments_schema.sql" },
            { res: studentsRes, label: "élèves", script: "03_ecolepro_students_schema.sql" }
        ]);

        allPayments = paymentsRes.data || [];
        allStudents = (studentsRes.data || []).sort(schoolSortByName);
        allFees = feesRes.data || [];

        if (paymentsRes.error) {
            document.getElementById("paymentsTableBody").innerHTML =
                '<tr><td colspan="10"><div class="table-empty-state"><i class="fa-solid fa-triangle-exclamation"></i>Impossible de charger les paiements.</div></td></tr>';
        }

        populateSelects();
        computeStats();
        applyFilters();
    }

    function studentById(id) {
        return allStudents.find(function (s) { return s.id === id; });
    }

    function studentLabel(s) {
        return s.last_name + " " + s.first_name + " — " + (s.class_name || "sans classe") + " — " + s.matricule;
    }

    function populateSelects() {
        const classes = schoolSortClassNames(Array.from(new Set(allStudents.map(function (s) { return s.class_name; }).filter(Boolean))));
        const classSelect = document.getElementById("filterClass");
        const currentClass = classSelect.value;
        classSelect.innerHTML = '<option value="">Toutes les classes</option>' +
            classes.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join("");
        classSelect.value = currentClass;

        const methodOptions = Object.keys(SCHOOL_PAYMENT_METHODS).map(function (k) {
            return '<option value="' + k + '">' + SCHOOL_PAYMENT_METHODS[k] + '</option>';
        }).join("");
        const methodFilter = document.getElementById("filterMethod");
        const currentMethod = methodFilter.value;
        methodFilter.innerHTML = '<option value="">Tous les modes</option>' + methodOptions;
        methodFilter.value = currentMethod;
        document.getElementById("payMethod").innerHTML = methodOptions;

        document.getElementById("payStudentsDatalist").innerHTML = allStudents
            .filter(function (s) { return s.status === "actif"; })
            .map(function (s) { return '<option value="' + esc(studentLabel(s)) + '"></option>'; })
            .join("");
    }

    function sumOf(list) {
        return list.reduce(function (s, p) { return s + (parseFloat(p.amount) || 0); }, 0);
    }

    function computeStats() {
        const today = schoolTodayIso();
        const month = today.slice(0, 7);
        const valid = allPayments.filter(function (p) { return p.status !== "annule"; });
        const ofToday = valid.filter(function (p) { return p.paid_at === today; });
        const ofMonth = valid.filter(function (p) { return (p.paid_at || "").slice(0, 7) === month; });

        document.getElementById("statToday").textContent = schoolFormatMoney(sumOf(ofToday));
        document.getElementById("statTodayCount").textContent = ofToday.length + " paiement" + (ofToday.length > 1 ? "s" : "");
        document.getElementById("statMonth").textContent = schoolFormatMoney(sumOf(ofMonth));
        document.getElementById("statMonthCount").textContent = ofMonth.length + " paiement" + (ofMonth.length > 1 ? "s" : "");
        document.getElementById("statMobile").textContent = schoolFormatMoney(sumOf(ofMonth.filter(function (p) { return p.method === "mobile_money"; })));
        document.getElementById("statCancelled").textContent = allPayments.filter(function (p) { return p.status === "annule"; }).length.toLocaleString("fr-FR");
    }

    /* =========================================
       FILTRES
    ========================================= */

    function applyFilters() {
        const search = document.getElementById("searchInput").value.trim().toLowerCase();
        const from = document.getElementById("filterFrom").value;
        const to = document.getElementById("filterTo").value;
        const classVal = document.getElementById("filterClass").value;
        const methodVal = document.getElementById("filterMethod").value;
        const statusVal = document.getElementById("filterStatus").value;

        filteredPayments = allPayments.filter(function (p) {
            const s = studentById(p.student_id);
            const haystack = [p.receipt_number, p.reference, p.payer_name, p.fee_name, s ? s.first_name + " " + s.last_name + " " + s.matricule : ""].join(" ").toLowerCase();
            return (!search || haystack.includes(search)) &&
                (!from || p.paid_at >= from) &&
                (!to || p.paid_at <= to) &&
                (!classVal || p.class_name === classVal) &&
                (!methodVal || p.method === methodVal) &&
                (!statusVal || p.status === statusVal);
        });

        const validFiltered = filteredPayments.filter(function (p) { return p.status !== "annule"; });
        document.getElementById("statFiltered").textContent = schoolFormatMoney(sumOf(validFiltered));
        document.getElementById("statFilteredCount").textContent = validFiltered.length + " paiement" + (validFiltered.length > 1 ? "s" : "") + " valide" + (validFiltered.length > 1 ? "s" : "");

        currentPage = 1;
        renderTable();
    }

    document.getElementById("searchInput").addEventListener("input", applyFilters);
    ["filterFrom", "filterTo", "filterClass", "filterMethod", "filterStatus"].forEach(function (id) {
        document.getElementById(id).addEventListener("change", applyFilters);
    });
    document.getElementById("resetFiltersBtn").addEventListener("click", function () {
        ["searchInput", "filterFrom", "filterTo", "filterClass", "filterMethod"].forEach(function (id) {
            document.getElementById(id).value = "";
        });
        document.getElementById("filterStatus").value = "valide";
        applyFilters();
    });

    /* =========================================
       TABLEAU
    ========================================= */

    function renderTable() {
        const tbody = document.getElementById("paymentsTableBody");

        if (!filteredPayments.length) {
            tbody.innerHTML = '<tr><td colspan="10"><div class="table-empty-state"><i class="fa-solid fa-credit-card"></i>' +
                (allPayments.length ? "Aucun paiement ne correspond à ces critères." : "Aucun paiement enregistré pour le moment.") + '</div></td></tr>';
            document.getElementById("tableSummary").textContent = "0 paiement";
            document.getElementById("paginationControls").innerHTML = "";
            return;
        }

        const totalPages = Math.max(1, Math.ceil(filteredPayments.length / perPage));
        currentPage = Math.min(currentPage, totalPages);
        const start = (currentPage - 1) * perPage;

        tbody.innerHTML = filteredPayments.slice(start, start + perPage).map(function (p) {
            const s = studentById(p.student_id);
            const cancelled = p.status === "annule";
            return '<tr' + (cancelled ? ' class="row-cancelled"' : "") + '>' +
                '<td><strong>' + esc(p.receipt_number) + '</strong></td>' +
                '<td>' + (s ? '<a href="student-detail.html?id=' + s.id + '&tab=paiements" style="text-decoration:none;font-weight:600;">' + esc(schoolFullName(s)) + '</a>' : '<span class="muted-cell">Élève supprimé</span>') + '</td>' +
                '<td>' + esc(p.class_name || "—") + '</td>' +
                '<td>' + esc(p.fee_name || "Versement libre") + '</td>' +
                '<td><span class="money-cell">' + schoolFormatMoney(p.amount) + '</span></td>' +
                '<td>' + esc(SCHOOL_PAYMENT_METHODS[p.method] || p.method) + (p.reference ? '<div class="muted-cell">' + esc(p.reference) + '</div>' : "") + '</td>' +
                '<td>' + schoolFormatDate(p.paid_at) + '</td>' +
                '<td>' + esc(p.recorded_by_name || "—") + '</td>' +
                '<td><span class="status-pill ' + p.status + '" title="' + esc(p.cancel_reason || "") + '">' + (cancelled ? "Annulé" : "Payé") + '</span></td>' +
                '<td><div class="row-actions">' +
                    '<a class="row-action-btn" href="receipt.html?id=' + p.id + '" title="Reçu"><i class="fa-solid fa-receipt"></i></a>' +
                    (cancelled ? "" : '<button class="row-action-btn danger" title="Annuler le paiement" data-cancel-id="' + p.id + '"><i class="fa-solid fa-ban"></i></button>') +
                '</div></td>' +
            '</tr>';
        }).join("");

        document.getElementById("tableSummary").textContent =
            "Affichage de " + (start + 1) + " à " + Math.min(start + perPage, filteredPayments.length) + " sur " + filteredPayments.length + " paiements";

        renderPagination(totalPages);
    }

    document.getElementById("paymentsTableBody").addEventListener("click", function (event) {
        const btn = event.target.closest("[data-cancel-id]");
        if (btn) openCancelModal(btn.getAttribute("data-cancel-id"));
    });

    function renderPagination(totalPages) {
        const el = document.getElementById("paginationControls");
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
                renderTable();
            });
        });
    }

    /* =========================================
       MODALE : ENREGISTRER UN PAIEMENT
    ========================================= */

    const modal = document.getElementById("paymentModal");

    function findStudentFromInput() {
        const value = document.getElementById("payStudent").value.trim();
        const lower = value.toLowerCase();
        return allStudents.find(function (s) { return studentLabel(s) === value; }) ||
            allStudents.find(function (s) { return (s.matricule || "").toLowerCase() === lower; }) || null;
    }

    /** Met à jour la liste des frais de l'élève et propose le reste à payer. */
    function onStudentChosen(student, preferredFeeId) {
        selectedStudent = student;
        const feeSelect = document.getElementById("payFee");
        const situation = document.getElementById("payStudentSituation");

        if (!student) {
            feeSelect.innerHTML = '<option value="">Versement libre (sans frais précis)</option>';
            situation.style.display = "none";
            return;
        }

        const finance = schoolStudentFinance(student, allFees, allPayments, schoolCurrentYear());
        const unpaidFirst = finance.fees.slice().sort(function (a, b) {
            return (b.balance > 0) - (a.balance > 0) || (a.fee.due_date || "9999").localeCompare(b.fee.due_date || "9999");
        });

        feeSelect.innerHTML = unpaidFirst.map(function (r) {
            return '<option value="' + r.fee.id + '" data-balance="' + r.balance + '">' +
                esc(r.fee.name) + (r.fee.school_year ? " (" + esc(r.fee.school_year) + ")" : "") + " — " +
                (r.balance > 0 ? "reste " + schoolFormatMoney(r.balance) : "soldé") + '</option>';
        }).join("") + '<option value="" data-balance="">Versement libre (sans frais précis)</option>';

        const preferred = preferredFeeId && unpaidFirst.find(function (r) { return r.fee.id === preferredFeeId; });
        feeSelect.value = preferred ? preferredFeeId : (unpaidFirst.length && unpaidFirst[0].balance > 0 ? unpaidFirst[0].fee.id : "");
        onFeeChosen();

        const status = schoolFinanceStatus(finance);
        situation.style.display = "flex";
        situation.className = "bulletin-gen-status" + (finance.balance > 0 ? " warn" : "");
        situation.innerHTML = '<i class="fa-solid fa-circle-info"></i><span><strong>' + esc(schoolFullName(student)) + '</strong> (' + esc(student.class_name || "sans classe") + ') : ' +
            'dû ' + schoolFormatMoney(finance.due) + ', payé ' + schoolFormatMoney(finance.paid) + ', <strong>reste ' + schoolFormatMoney(finance.balance) + '</strong> — ' + status.label + '.' +
            (finance.fees.length ? "" : ' Aucun frais ne concerne cet élève : fixez les frais de sa classe dans <a href="classes.html">Classes</a>.') + '</span>';
    }

    function onFeeChosen() {
        const option = document.getElementById("payFee").selectedOptions[0];
        const balance = option ? parseFloat(option.getAttribute("data-balance")) : NaN;
        document.getElementById("payAmount").value = balance > 0 ? Math.round(balance) : "";
    }

    document.getElementById("payStudent").addEventListener("change", function () { onStudentChosen(findStudentFromInput()); });
    document.getElementById("payStudent").addEventListener("input", function () {
        const s = findStudentFromInput();
        if (s && s !== selectedStudent) onStudentChosen(s);
    });
    document.getElementById("payFee").addEventListener("change", onFeeChosen);

    function openModal(studentId, feeId) {
        document.getElementById("paymentForm").reset();
        document.getElementById("paymentMsg").classList.remove("show");
        document.getElementById("payDate").value = schoolTodayIso();
        document.getElementById("payMethod").value = "especes";

        const student = studentId ? studentById(studentId) : null;
        document.getElementById("payStudent").value = student ? studentLabel(student) : "";
        onStudentChosen(student, feeId);
        modal.classList.add("show");
    }

    function closeModal() { modal.classList.remove("show"); }

    document.getElementById("addPaymentBtn").addEventListener("click", function () { openModal(null); });
    document.getElementById("closeModalBtn").addEventListener("click", closeModal);
    document.getElementById("cancelModalBtn").addEventListener("click", closeModal);
    modal.addEventListener("click", function (e) { if (e.target === modal) closeModal(); });

    document.getElementById("paymentForm").addEventListener("submit", async function (event) {
        event.preventDefault();
        const msg = document.getElementById("paymentMsg");
        const student = findStudentFromInput();

        if (!student) {
            msg.textContent = "Choisissez l'élève dans la liste proposée.";
            msg.className = "settings-msg show error";
            return;
        }

        const amount = parseFloat(document.getElementById("payAmount").value);
        const feeOption = document.getElementById("payFee").selectedOptions[0];
        const feeId = document.getElementById("payFee").value || null;
        const fee = feeId ? allFees.find(function (f) { return f.id === feeId; }) : null;
        const balance = feeOption ? parseFloat(feeOption.getAttribute("data-balance")) : NaN;

        if (fee && !isNaN(balance) && amount > balance &&
            !confirm("Le montant (" + schoolFormatMoney(amount) + ") dépasse le reste à payer pour ce frais (" + schoolFormatMoney(balance) + "). Enregistrer quand même ?")) {
            return;
        }

        const submitBtn = document.getElementById("submitPaymentBtn");
        submitBtn.disabled = true;
        submitBtn.textContent = "Enregistrement...";

        const payload = {
            school_id: currentSchoolId,
            student_id: student.id,
            fee_id: feeId,
            fee_name: fee ? fee.name : "Versement libre",
            class_name: student.class_name,
            amount: amount,
            method: document.getElementById("payMethod").value,
            reference: document.getElementById("payReference").value.trim() || null,
            payer_name: document.getElementById("payPayer").value.trim() || null,
            paid_at: document.getElementById("payDate").value,
            note: document.getElementById("payNote").value.trim() || null,
            recorded_by_name: currentProfile.full_name || null
        };

        const { data, error } = await ecoleProClient.from("school_payments").insert(payload).select("id").single();

        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fa-solid fa-check"></i> Enregistrer et imprimer le reçu';

        if (error) {
            msg.textContent = "Erreur : " + error.message;
            msg.className = "settings-msg show error";
            return;
        }

        window.location.href = "receipt.html?id=" + data.id + "&new=1";
    });

    /* =========================================
       MODALE : ANNULER UN PAIEMENT
    ========================================= */

    const cancelModal = document.getElementById("cancelPaymentModal");

    function openCancelModal(id) {
        const p = allPayments.find(function (x) { return x.id === id; });
        if (!p) return;
        cancellingPaymentId = id;
        document.getElementById("cancelPaymentForm").reset();
        document.getElementById("cancelMsg").classList.remove("show");
        document.getElementById("cancelReceiptNumber").textContent = p.receipt_number;
        cancelModal.classList.add("show");
    }

    function closeCancelModal() { cancelModal.classList.remove("show"); }

    document.getElementById("closeCancelModalBtn").addEventListener("click", closeCancelModal);
    document.getElementById("cancelCancelBtn").addEventListener("click", closeCancelModal);
    cancelModal.addEventListener("click", function (e) { if (e.target === cancelModal) closeCancelModal(); });

    document.getElementById("cancelPaymentForm").addEventListener("submit", async function (event) {
        event.preventDefault();
        const msg = document.getElementById("cancelMsg");
        const { error } = await ecoleProClient.from("school_payments").update({
            status: "annule",
            cancelled_at: new Date().toISOString(),
            cancel_reason: document.getElementById("cancelReason").value.trim()
        }).eq("id", cancellingPaymentId);

        if (error) {
            msg.textContent = "Erreur : " + error.message;
            msg.className = "settings-msg show error";
            return;
        }
        closeCancelModal();
        await loadAll();
    });

    /* =========================================
       EXPORT CSV
    ========================================= */

    document.getElementById("exportBtn").addEventListener("click", function () {
        if (!filteredPayments.length) {
            alert("Aucun paiement à exporter avec les filtres actuels.");
            return;
        }
        schoolDownloadCsv(
            "paiements-ecolepro-" + schoolTodayIso() + ".csv",
            ["N° reçu", "Date", "Matricule", "Élève", "Classe", "Frais", "Montant", "Mode", "Référence", "Versé par", "Enregistré par", "Statut", "Motif annulation"],
            filteredPayments.map(function (p) {
                const s = studentById(p.student_id);
                return [p.receipt_number, p.paid_at, s ? s.matricule : "", s ? schoolFullName(s) : "", p.class_name, p.fee_name,
                    Math.round(p.amount), SCHOOL_PAYMENT_METHODS[p.method] || p.method, p.reference, p.payer_name, p.recorded_by_name,
                    p.status === "annule" ? "Annulé" : "Payé", p.cancel_reason];
            })
        );
    });

    /* =========================================
       ONGLETS : Encaissements / Situation des élèves / Frais & tarifs
       (?tab=situation ou ?tab=tarifs dans l'URL ; ?class= / ?situation=
       ouvrent aussi la situation, voir fees.js)
    ========================================= */

    function showTab(name) {
        if (!document.querySelector('#paymentsTabs [data-tab="' + name + '"]')) name = "payments";
        document.querySelectorAll("#paymentsTabs .detail-tab").forEach(function (t) {
            t.classList.toggle("active", t.getAttribute("data-tab") === name);
        });
        document.querySelectorAll(".detail-panel[data-panel]").forEach(function (panel) {
            panel.hidden = panel.getAttribute("data-panel") !== name;
        });
        // Année scolaire : utile aux onglets frais ; export : propre à chaque onglet
        document.getElementById("feeYearSelect").style.display = name === "payments" ? "none" : "";
        document.getElementById("exportBtn").style.display = name === "payments" ? "" : "none";
    }

    document.querySelectorAll("#paymentsTabs .detail-tab").forEach(function (tab) {
        tab.addEventListener("click", function () {
            const name = tab.getAttribute("data-tab");
            showTab(name);
            const url = new URL(window.location.href);
            ["tab", "class", "situation"].forEach(function (k) { url.searchParams.delete(k); });
            if (name !== "payments") url.searchParams.set("tab", name);
            history.replaceState(history.state, "", url.pathname.split("/").pop() + url.search);
        });
    });

    showTab(params.get("tab") || (params.get("class") || params.get("situation") ? "situation" : "payments"));

    // Un frais ajouté / modifié dans « Frais & tarifs » : la liste des frais de l'encaissement suit
    window.addEventListener("ecolepro:fees-changed", function () { loadAll(); });

    /* =========================================
       LANCEMENT (?student=ID&fee=ID ouvre directement l'encaissement)
    ========================================= */

    await loadAll();

    if (params.get("student")) {
        openModal(params.get("student"), params.get("fee"));
    }

});
