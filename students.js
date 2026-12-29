/* =========================================================================
   ÉCOLEPRO — students.js
   Données réelles (table students). Filtrage/recherche/pagination côté
   client (adapté à des effectifs de quelques centaines/milliers d'élèves
   par école ; à revoir côté serveur si un établissement dépasse ça).
========================================================================= */

document.addEventListener("DOMContentLoaded", async function () {

    let currentUser = null;
    let currentSchoolId = null;
    let allStudents = [];
    let filteredStudents = [];
    let currentPage = 1;
    let perPage = 25;
    let editingStudentId = null;

    /* =========================================
       GARDE D'AUTHENTIFICATION
    ========================================= */

    const { data: sessionData } = await ecoleProClient.auth.getSession();
    if (!sessionData.session) {
        window.location.href = "login.html";
        return;
    }
    currentUser = sessionData.session.user;

    const { data: profile, error: profileError } = await ecoleProClient
        .from("profiles")
        .select("*, schools(*)")
        .eq("id", currentUser.id)
        .single();

    if (profileError || !profile) {
        window.location.href = "login.html";
        return;
    }

    currentSchoolId = profile.school_id;

    const initials = (profile.full_name || "?").split(" ").map(function (w) { return w[0]; }).slice(0, 2).join("").toUpperCase();
    document.getElementById("sidebarAvatar").textContent = initials || "?";
    document.getElementById("sidebarName").textContent = profile.full_name || "—";

    /* =========================================
       CHARGEMENT DES ÉLÈVES
    ========================================= */

    async function loadStudents() {
        const { data, error } = await ecoleProClient
            .from("students")
            .select("*")
            .eq("school_id", currentSchoolId)
            .order("created_at", { ascending: false });

        if (error) {
            document.getElementById("studentsTableBody").innerHTML =
                '<tr><td colspan="8"><div class="table-empty-state"><i class="fa-solid fa-triangle-exclamation"></i>Erreur de chargement : ' + error.message + '</div></td></tr>';
            return;
        }

        allStudents = data || [];
        populateClassFilter();
        computeStats();
        applyFilters();
    }

    function populateClassFilter() {
        const classes = Array.from(new Set(allStudents.map(function (s) { return s.class_name; }).filter(Boolean))).sort();
        const select = document.getElementById("filterClass");
        const current = select.value;
        select.innerHTML = '<option value="">Toutes les classes</option>' +
            classes.map(function (c) { return '<option value="' + schoolEscape(c) + '">' + schoolEscape(c) + '</option>'; }).join("");
        select.value = current;

        const cardSelect = document.getElementById("cardClass");
        const cardCurrent = cardSelect.value;
        cardSelect.innerHTML = '<option value="">Choisir une classe...</option>' +
            classes.map(function (c) {
                const safe = String(c).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
                return '<option value="' + safe + '">' + safe + '</option>';
            }).join("");
        cardSelect.value = cardCurrent;
        renderCardsGen();
    }

    /* =========================================
       CARTES D'ÉLÈVES D'UNE CLASSE
    ========================================= */

    function renderCardsGen() {
        const className = document.getElementById("cardClass").value;
        const btn = document.getElementById("generateCardsBtn");
        const status = document.getElementById("cardsGenStatus");

        const active = allStudents.filter(function (s) { return s.class_name === className && s.status === "actif"; });
        const ready = !!className && active.length > 0;

        btn.classList.toggle("disabled", !ready);
        btn.setAttribute("aria-disabled", ready ? "false" : "true");
        btn.href = ready ? "student-card.html?class=" + encodeURIComponent(className) : "#";
        document.getElementById("generateCardsText").textContent = ready
            ? "Générer les " + active.length + " carte" + (active.length > 1 ? "s" : "") + " de la classe"
            : "Générer les cartes de la classe";

        if (!className) {
            status.className = "bulletin-gen-status";
            status.innerHTML = '<i class="fa-solid fa-circle-info"></i><span>Choisissez une classe. Le modèle de carte se modifie dans ' +
                '<a href="settings.html#cardTemplate">Paramètres › Modèle de carte</a>.</span>';
            return;
        }

        if (!active.length) {
            status.className = "bulletin-gen-status warn";
            status.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i><span>Aucun élève actif dans cette classe.</span>';
            return;
        }

        const noPhoto = active.filter(function (s) { return !s.photo_url; }).length;
        status.className = "bulletin-gen-status" + (noPhoto ? " warn" : "");
        status.innerHTML = noPhoto
            ? '<i class="fa-solid fa-camera"></i><span><strong>' + noPhoto + '</strong> élève' + (noPhoto > 1 ? "s" : "") +
              ' sans photo : leurs initiales seront affichées à la place. Ajoutez les photos depuis la fiche de chaque élève.</span>'
            : '<i class="fa-solid fa-circle-check"></i><span>Tous les élèves ont une photo.</span>';
    }

    document.getElementById("cardClass").addEventListener("change", renderCardsGen);
    document.getElementById("generateCardsBtn").addEventListener("click", function (event) {
        if (this.classList.contains("disabled")) event.preventDefault();
    });

    function computeStats() {
        const total = allStudents.length;
        const boys = allStudents.filter(function (s) { return s.sex === "M"; }).length;
        const girls = allStudents.filter(function (s) { return s.sex === "F"; }).length;
        const inactive = allStudents.filter(function (s) { return s.status === "inactif"; }).length;
        const currentYear = new Date().getFullYear();
        const newThisYear = allStudents.filter(function (s) {
            return s.created_at && new Date(s.created_at).getFullYear() === currentYear;
        }).length;

        document.getElementById("statTotal").textContent = total.toLocaleString("fr-FR");
        document.getElementById("statBoys").textContent = boys.toLocaleString("fr-FR");
        document.getElementById("statGirls").textContent = girls.toLocaleString("fr-FR");
        document.getElementById("statNew").textContent = newThisYear.toLocaleString("fr-FR");
        document.getElementById("statInactive").textContent = inactive.toLocaleString("fr-FR");

        document.getElementById("statBoysPct").textContent = total ? Math.round((boys / total) * 100) + "%" : "";
        document.getElementById("statGirlsPct").textContent = total ? Math.round((girls / total) * 100) + "%" : "";
    }

    /* =========================================
       FILTRES / RECHERCHE
    ========================================= */

    function applyFilters() {
        const search = document.getElementById("searchInput").value.trim().toLowerCase();
        const classVal = document.getElementById("filterClass").value;
        const statusVal = document.getElementById("filterStatus").value;
        const sexVal = document.getElementById("filterSex").value;

        filteredStudents = allStudents.filter(function (s) {
            const fullName = (s.first_name + " " + s.last_name).toLowerCase();
            const matchesSearch = !search || fullName.includes(search) || (s.matricule || "").toLowerCase().includes(search);
            const matchesClass = !classVal || s.class_name === classVal;
            const matchesStatus = !statusVal || s.status === statusVal;
            const matchesSex = !sexVal || s.sex === sexVal;
            return matchesSearch && matchesClass && matchesStatus && matchesSex;
        });

        currentPage = 1;
        renderTable();
    }

    ["searchInput"].forEach(function (id) {
        document.getElementById(id).addEventListener("input", applyFilters);
    });
    ["filterClass", "filterStatus", "filterSex"].forEach(function (id) {
        document.getElementById(id).addEventListener("change", applyFilters);
    });

    document.getElementById("resetFiltersBtn").addEventListener("click", function () {
        document.getElementById("searchInput").value = "";
        document.getElementById("filterClass").value = "";
        document.getElementById("filterStatus").value = "";
        document.getElementById("filterSex").value = "";
        applyFilters();
    });

    /* =========================================
       RENDU DU TABLEAU + PAGINATION
    ========================================= */

    function formatDate(iso) {
        if (!iso) return "—";
        return new Date(iso).toLocaleDateString("fr-FR");
    }

    function initialsOf(first, last) {
        return ((first || "?")[0] + (last || "?")[0]).toUpperCase();
    }

    function avatarCellHtml(s) {
        if (s.photo_url) {
            return '<img src="' + s.photo_url + '" alt="" class="student-avatar-sm" style="object-fit:cover;">';
        }
        return '<div class="student-avatar-sm">' + initialsOf(s.first_name, s.last_name) + '</div>';
    }

    function renderTable() {
        const tbody = document.getElementById("studentsTableBody");

        if (filteredStudents.length === 0) {
            tbody.innerHTML = '<tr><td colspan="8"><div class="table-empty-state"><i class="fa-solid fa-user-graduate"></i>Aucun élève ne correspond à ces critères.</div></td></tr>';
            document.getElementById("tableSummary").textContent = "0 élève";
            document.getElementById("paginationControls").innerHTML = "";
            return;
        }

        const totalPages = Math.max(1, Math.ceil(filteredStudents.length / perPage));
        currentPage = Math.min(currentPage, totalPages);
        const start = (currentPage - 1) * perPage;
        const pageItems = filteredStudents.slice(start, start + perPage);

        tbody.innerHTML = pageItems.map(function (s) {
            return (
                '<tr>' +
                    '<td><div class="student-name-cell">' + avatarCellHtml(s) + '<strong>' + schoolEscape(s.first_name + ' ' + s.last_name) + '</strong></div></td>' +
                    '<td>' + schoolEscape(s.matricule) + '</td>' +
                    '<td><span class="class-pill" style="background:var(--db-blue-soft);color:var(--db-blue-text);">' + schoolEscape(s.class_name || "—") + '</span></td>' +
                    '<td>' + formatDate(s.birth_date) + '</td>' +
                    '<td>' + (s.sex === "M" ? "Masculin" : s.sex === "F" ? "Féminin" : "—") + '</td>' +
                    '<td>' + schoolEscape(s.parent_phone || "—") + '</td>' +
                    '<td><span class="status-pill ' + s.status + '">' + (s.status === "actif" ? "Actif" : "Inactif") + '</span></td>' +
                    '<td><div class="row-actions">' +
                        '<a class="row-action-btn" href="student-detail.html?id=' + s.id + '" title="Voir"><i class="fa-solid fa-eye"></i></a>' +
                        '<a class="row-action-btn" href="student-detail.html?id=' + s.id + '&edit=1" title="Modifier"><i class="fa-solid fa-pen"></i></a>' +
                        '<button class="row-action-btn danger" title="Supprimer" data-delete-id="' + s.id + '"><i class="fa-solid fa-trash"></i></button>' +
                    '</div></td>' +
                '</tr>'
            );
        }).join("");

        document.getElementById("tableSummary").textContent =
            "Affichage de " + (start + 1) + " à " + Math.min(start + perPage, filteredStudents.length) + " sur " + filteredStudents.length + " élèves";

        renderPagination(totalPages);

        tbody.querySelectorAll("[data-delete-id]").forEach(function (btn) {
            btn.addEventListener("click", function () {
                deleteStudent(btn.getAttribute("data-delete-id"));
            });
        });
    }

    function renderPagination(totalPages) {
        const el = document.getElementById("paginationControls");
        let html = '<button class="page-btn" id="stPrevPageBtn" ' + (currentPage === 1 ? "disabled" : "") + '><i class="fa-solid fa-chevron-left"></i></button>';

        const maxButtons = 5;
        let startPage = Math.max(1, currentPage - 2);
        let endPage = Math.min(totalPages, startPage + maxButtons - 1);
        startPage = Math.max(1, endPage - maxButtons + 1);

        for (let p = startPage; p <= endPage; p++) {
            html += '<button class="page-btn' + (p === currentPage ? " active" : "") + '" data-page="' + p + '">' + p + '</button>';
        }
        if (endPage < totalPages) html += '<span style="padding:0 4px;color:var(--db-text-muted);">…</span>';

        html += '<button class="page-btn" id="stNextPageBtn" ' + (currentPage === totalPages ? "disabled" : "") + '><i class="fa-solid fa-chevron-right"></i></button>';

        el.innerHTML = html;

        el.querySelectorAll("[data-page]").forEach(function (btn) {
            btn.addEventListener("click", function () {
                currentPage = parseInt(btn.getAttribute("data-page"), 10);
                renderTable();
            });
        });
        const prevBtn = document.getElementById("stPrevPageBtn");
        const nextBtn = document.getElementById("stNextPageBtn");
        if (prevBtn) prevBtn.addEventListener("click", function () { currentPage--; renderTable(); });
        if (nextBtn) nextBtn.addEventListener("click", function () { currentPage++; renderTable(); });
    }

    /* =========================================
       SUPPRESSION
    ========================================= */

    async function deleteStudent(id) {
        if (!confirm("Supprimer définitivement cet élève ? Cette action est irréversible.")) return;

        const { error } = await ecoleProClient.from("students").delete().eq("id", id);
        if (error) {
            alert("Erreur lors de la suppression : " + error.message);
            return;
        }
        allStudents = allStudents.filter(function (s) { return s.id !== id; });
        populateClassFilter();
        computeStats();
        applyFilters();
    }

    /* =========================================
       MODALE : AJOUTER UN ÉLÈVE
    ========================================= */

    const modal = document.getElementById("addStudentModal");

    /* ---- Scolarité saisie à l'inscription (voir sql/16 et school-utils.js) ---- */

    const tuitionYear = schoolCurrentYear();
    let schoolFees = [];          // frais de l'école (pour pré-remplir la scolarité)
    let feesAvailable = true;     // false si le module Frais (script 13) n'est pas installé
    let tuitionTouched = false;   // l'utilisateur a modifié le montant à la main

    document.getElementById("stuTuitionYear").textContent = tuitionYear;
    document.getElementById("stuPaymentMethod").innerHTML = Object.keys(SCHOOL_PAYMENT_METHODS).map(function (k) {
        return '<option value="' + k + '">' + SCHOOL_PAYMENT_METHODS[k] + '</option>';
    }).join("");

    let schoolClassNames = [];

    async function loadSchoolFees() {
        const [feesRes, classesRes] = await Promise.all([
            ecoleProClient.from("fees").select("*").eq("school_id", currentSchoolId),
            ecoleProClient.from("classes").select("name").eq("school_id", currentSchoolId).eq("status", "active")
        ]);
        feesAvailable = !feesRes.error;
        schoolFees = (feesRes.data || []).filter(function (f) { return !f.student_id; });
        schoolClassNames = schoolSortClassNames((classesRes.data || []).map(function (c) { return c.name; }));
        document.getElementById("stuClass").innerHTML = '<option value="">Choisir une classe...</option>' +
            schoolClassNames.map(function (c) {
                return '<option value="' + schoolEscape(c) + '">' + schoolEscape(c) + '</option>';
            }).join("");
    }

    /**
     * Frais de la classe choisie (affichés, non modifiables ici) + versement du jour.
     * La scolarité ne se saisit que si la classe n'en a pas, ou si l'élève a un
     * tarif particulier (case à cocher).
     */
    function classFeesOf(className) {
        return schoolFees.filter(function (f) {
            return f.is_active !== false && (!f.class_name || f.class_name === className) &&
                (!f.school_year || f.school_year === tuitionYear);
        });
    }

    /** Scolarité retenue pour l'élève : celle de la classe, ou celle saisie (tarif particulier). */
    function chosenTuition(className) {
        const classTuition = schoolClassTuitionTotal(className, schoolFees, tuitionYear);
        const custom = document.getElementById("stuCustomTuition").checked || classTuition <= 0;
        const raw = document.getElementById("stuTuition").value;
        return { classTuition: classTuition, custom: custom, raw: custom ? raw : String(classTuition), amount: custom ? (parseFloat(raw) || 0) : classTuition };
    }

    function refreshTuition() {
        const className = document.getElementById("stuClass").value.trim();
        const box = document.getElementById("stuClassFeesBox");
        const summary = document.getElementById("stuTuitionSummary");
        const tuitionRow = document.getElementById("stuTuitionRow");
        const tuitionInput = document.getElementById("stuTuition");
        const customBox = document.getElementById("stuCustomTuition");
        const first = parseFloat(document.getElementById("stuFirstPayment").value) || 0;

        document.getElementById("stuPaymentRefRow").style.display = first > 0 ? "" : "none";

        if (!feesAvailable) {
            box.className = "bulletin-gen-status warn";
            box.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i><span>Le module Frais scolaires n\x27est pas installé : exécutez <code>sql/13_ecolepro_fees_payments_schema.sql</code> puis <code>sql/16_ecolepro_student_tuition.sql</code> dans Supabase.</span>';
            tuitionRow.style.display = "none";
            tuitionInput.required = false;
            summary.style.display = "none";
            return;
        }

        if (!className) {
            box.className = "bulletin-gen-status";
            box.innerHTML = '<i class="fa-solid fa-circle-info"></i><span>Choisissez la classe : ses frais s\x27afficheront ici.</span>';
            tuitionRow.style.display = "none";
            tuitionInput.required = false;
            summary.style.display = "none";
            return;
        }

        // Classe inconnue : l'élève ne serait relié à aucun frais de classe
        if (schoolClassNames.length && schoolClassNames.indexOf(className) === -1) {
            box.className = "bulletin-gen-status warn";
            box.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i><span>« ' + schoolEscape(className) + ' » n\x27est pas une classe existante : choisissez-la dans la liste pour appliquer automatiquement ses frais.</span>';
        }

        const t = chosenTuition(className);
        const others = classFeesOf(className).filter(function (f) { return f.category !== "scolarite"; });
        const othersTotal = others.reduce(function (sum, f) { return sum + (parseFloat(f.amount) || 0); }, 0);

        if (!(schoolClassNames.length && schoolClassNames.indexOf(className) === -1)) {
            box.className = "bulletin-gen-status";
            box.innerHTML = t.classTuition > 0 || othersTotal > 0
                ? '<i class="fa-solid fa-school"></i><span>Frais de la classe <strong>' + schoolEscape(className) + '</strong> : ' +
                  [t.classTuition > 0 ? "scolarité " + schoolFormatMoney(t.classTuition) : null]
                    .concat(others.map(function (f) { return schoolEscape(f.name).toLowerCase() + " " + schoolFormatMoney(f.amount); }))
                    .filter(Boolean).join(" + ") + '</span>'
                : '<i class="fa-solid fa-circle-info"></i><span>Aucun frais n\x27est défini pour <strong>' + schoolEscape(className) + '</strong> : saisissez la scolarité de l\x27élève ci-dessous, ou fixez les frais dans la fiche de la classe.</span>';
        }

        // Tarif particulier : uniquement si la classe a une scolarité ; sinon la saisie est obligatoire
        document.getElementById("stuCustomTuitionLabel").style.display = t.classTuition > 0 ? "flex" : "none";
        tuitionRow.style.display = t.custom ? "" : "none";
        tuitionInput.required = t.custom;
        document.getElementById("stuTuitionLabel").textContent = t.classTuition > 0
            ? "Scolarité de cet élève pour l'année (FCFA)"
            : "Scolarité de l'année (FCFA) — aucune n'est définie pour cette classe";
        document.getElementById("stuTuitionHint").textContent = t.classTuition > 0
            ? "Remplace la scolarité de la classe (" + schoolFormatMoney(t.classTuition) + ") pour cet élève uniquement. 0 = exonéré."
            : "Montant total de la scolarité de l'année (et non le versement du jour).";
        if (customBox.checked && t.classTuition > 0 && !tuitionTouched) tuitionInput.value = Math.round(t.classTuition);

        const due = t.amount + othersTotal;
        if (due <= 0 && first <= 0) { summary.style.display = "none"; return; }

        summary.style.display = "flex";
        summary.className = "bulletin-gen-status" + (first > due ? " warn" : "");
        summary.innerHTML = '<i class="fa-solid fa-calculator"></i><span>' +
            'Total à payer pour l\x27année : <strong>' + schoolFormatMoney(due) + '</strong>' +
            ' · versé aujourd\x27hui : <strong>' + schoolFormatMoney(first) + '</strong>' +
            ' · <strong style="color:var(--db-red);">reste à payer : ' + schoolFormatMoney(Math.max(0, due - first)) + '</strong>' +
            (first > due ? " — le versement dépasse le total dû." : "") +
            '</span>';
    }

    document.getElementById("stuClass").addEventListener("change", refreshTuition);
    document.getElementById("stuTuition").addEventListener("input", function () { tuitionTouched = true; refreshTuition(); });
    document.getElementById("stuFirstPayment").addEventListener("input", refreshTuition);
    document.getElementById("stuCustomTuition").addEventListener("change", function () { tuitionTouched = false; refreshTuition(); });

    async function openAddModal(preselectedClass) {
        document.getElementById("addStudentForm").reset();
        document.getElementById("addStudentMsg").classList.remove("show");
        editingStudentId = null;
        tuitionTouched = false;
        await loadSchoolFees();
        if (preselectedClass && schoolClassNames.indexOf(preselectedClass) !== -1) {
            document.getElementById("stuClass").value = preselectedClass;
        }
        refreshTuition();

        const { data: limitStatus } = await ecoleProClient.rpc("get_student_limit_status", { p_school_id: currentSchoolId });
        const banner = document.getElementById("planLimitBanner");
        const submitBtn = document.getElementById("submitAddBtn");

        if (limitStatus && limitStatus[0] && limitStatus[0].limit_reached) {
            banner.classList.add("show");
            submitBtn.disabled = true;
        } else {
            banner.classList.remove("show");
            submitBtn.disabled = false;
        }

        // Pas de classe = pas d'élève : la classe porte les frais de l'élève
        const noClassBanner = document.getElementById("noClassBanner");
        if (!schoolClassNames.length) {
            noClassBanner.classList.add("show");
            submitBtn.disabled = true;
        } else {
            noClassBanner.classList.remove("show");
        }

        modal.classList.add("show");
    }

    function closeModal() {
        modal.classList.remove("show");
    }

    document.getElementById("addStudentBtn").addEventListener("click", function () { openAddModal(); });
    document.getElementById("closeModalBtn").addEventListener("click", closeModal);
    document.getElementById("cancelAddBtn").addEventListener("click", closeModal);
    modal.addEventListener("click", function (e) { if (e.target === modal) closeModal(); });

    document.getElementById("addStudentForm").addEventListener("submit", async function (event) {
        event.preventDefault();

        const submitBtn = document.getElementById("submitAddBtn");

        // La classe doit être une classe existante (choisie dans la liste)
        const chosenClass = document.getElementById("stuClass").value.trim();
        if (schoolClassNames.indexOf(chosenClass) === -1) {
            const classMsg = document.getElementById("addStudentMsg");
            classMsg.innerHTML = schoolClassNames.length
                ? "Choisissez une classe existante dans la liste (« " + schoolEscape(chosenClass) + " » n'existe pas). Pour une nouvelle classe, créez-la d'abord dans <a href=\"classes.html\">Classes</a>."
                : "Aucune classe n'existe encore : créez d'abord la classe dans <a href=\"classes.html\">Classes</a>.";
            classMsg.className = "settings-msg show error";
            document.getElementById("stuClass").focus();
            return;
        }

        submitBtn.disabled = true;
        submitBtn.textContent = "Ajout en cours...";

        const payload = {
            school_id: currentSchoolId,
            first_name: document.getElementById("stuFirstName").value.trim(),
            last_name: document.getElementById("stuLastName").value.trim(),
            birth_date: document.getElementById("stuBirthDate").value || null,
            sex: document.getElementById("stuSex").value,
            class_name: document.getElementById("stuClass").value.trim(),
            parent_phone: document.getElementById("stuParentPhone").value.trim(),
            parent_email: document.getElementById("stuParentEmail").value.trim(),
            address: document.getElementById("stuAddress").value.trim()
        };

        const msg = document.getElementById("addStudentMsg");
        const chosen = chosenTuition(payload.class_name);
        const tuitionRaw = chosen.raw;
        const tuition = chosen.amount;
        const firstPayment = parseFloat(document.getElementById("stuFirstPayment").value) || 0;

        function resetButton() {
            submitBtn.disabled = false;
            submitBtn.innerHTML = '<i class="fa-solid fa-plus"></i> Ajouter l\'élève';
        }

        const { data: created, error } = await ecoleProClient.from("students").insert(payload).select("id, class_name").single();

        if (error) {
            resetButton();
            msg.textContent = "Erreur : " + error.message;
            msg.className = "settings-msg show error";
            return;
        }

        // ---- Scolarité de l'élève ----
        // Même montant que la scolarité de sa classe : rien à créer, les frais de la
        // classe (avec leurs échéances) s'appliquent. Montant différent ou aucune
        // scolarité de classe : on crée sa scolarité personnelle.
        let problem = null;
        let tuitionFeeId = null;
        const classTuition = schoolClassTuitionTotal(created.class_name, schoolFees, tuitionYear);

        if (feesAvailable && tuitionRaw !== "" && Math.round(tuition) !== Math.round(classTuition)) {
            const feeRes = await ecoleProClient.from("fees").insert({
                school_id: currentSchoolId,
                student_id: created.id,
                name: "Scolarité " + tuitionYear,
                category: "scolarite",
                amount: tuition,
                school_year: tuitionYear,
                description: tuition === 0 ? "Exonéré (saisi à l'inscription)" : "Saisie à l'inscription"
            }).select("id").single();
            if (feeRes.error) problem = "la scolarité n'a pas pu être enregistrée (" + feeRes.error.message + ")";
            else tuitionFeeId = feeRes.data.id;
        } else if (tuition > 0) {
            // Scolarité de la classe : le versement va sur sa première tranche
            const tranche = schoolFees.filter(function (f) {
                return f.is_active !== false && f.category === "scolarite" && (!f.class_name || f.class_name === created.class_name) &&
                    (!f.school_year || f.school_year === tuitionYear);
            }).sort(function (a, b) { return (a.due_date || "9999").localeCompare(b.due_date || "9999"); })[0];
            tuitionFeeId = tranche ? tranche.id : null;
        }

        // ---- Versement à l'inscription ----
        let paymentId = null;
        if (!problem && firstPayment > 0) {
            const fee = tuitionFeeId ? (schoolFees.find(function (f) { return f.id === tuitionFeeId; }) || { name: "Scolarité " + tuitionYear }) : null;
            const payRes = await ecoleProClient.from("school_payments").insert({
                school_id: currentSchoolId,
                student_id: created.id,
                fee_id: tuitionFeeId,
                fee_name: fee ? fee.name : "Versement à l'inscription",
                class_name: created.class_name,
                amount: firstPayment,
                method: document.getElementById("stuPaymentMethod").value,
                reference: document.getElementById("stuPaymentRef").value.trim() || null,
                paid_at: schoolTodayIso(),
                note: "Versement à l'inscription",
                recorded_by_name: profile.full_name || null
            }).select("id").single();
            if (payRes.error) problem = "le versement n'a pas pu être enregistré (" + payRes.error.message + ")";
            else paymentId = payRes.data.id;
        }

        resetButton();
        await loadStudents();

        if (problem) {
            msg.innerHTML = "Élève ajouté, mais " + schoolEscape(problem) + ". Vous pouvez le compléter depuis <a href=\"payments.html?student=" + created.id + "\">Paiements</a>.";
            msg.className = "settings-msg show error";
            return;
        }

        if (paymentId) {
            // Imprime directement le reçu du premier versement
            closeModal();
            window.location.href = "receipt.html?id=" + paymentId + "&new=1";
            return;
        }

        msg.textContent = "Élève ajouté avec succès.";
        msg.className = "settings-msg show success";
        setTimeout(closeModal, 900);
    });

    /* =========================================
       EXPORT CSV
    ========================================= */

    document.getElementById("exportBtn").addEventListener("click", function () {
        if (filteredStudents.length === 0) {
            alert("Aucun élève à exporter avec les filtres actuels.");
            return;
        }

        const headers = ["Matricule", "Prénom", "Nom", "Classe", "Date de naissance", "Sexe", "Téléphone parent", "Email parent", "Adresse", "Statut"];
        const rows = filteredStudents.map(function (s) {
            return [s.matricule, s.first_name, s.last_name, s.class_name || "", s.birth_date || "", s.sex || "", s.parent_phone || "", s.parent_email || "", s.address || "", s.status]
                .map(function (v) { return '"' + String(v).replace(/"/g, '""') + '"'; }).join(",");
        });
        const csv = [headers.join(","), ...rows].join("\n");

        const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "eleves-ecolepro-" + new Date().toISOString().slice(0, 10) + ".csv";
        a.click();
        URL.revokeObjectURL(url);
    });

    /* =========================================
       IMPORT CSV (voir csv-import.js) — le matricule est généré par la base
    ========================================= */

    document.getElementById("importBtn").addEventListener("click", async function () {
        const { data: limitStatus } = await ecoleProClient.rpc("get_student_limit_status", { p_school_id: currentSchoolId });
        const limit = limitStatus && limitStatus[0];
        const remaining = limit && limit.max_allowed !== null && limit.max_allowed !== undefined
            ? limit.max_allowed - limit.current_count
            : undefined;

        if (remaining !== undefined && remaining <= 0) {
            alert("Vous avez atteint la limite d'élèves de votre abonnement. Changez de plan dans Paramètres pour en ajouter davantage.");
            return;
        }

        // Seules les classes existantes sont acceptées (la classe porte les frais de l'élève)
        const { data: classRows } = await ecoleProClient.from("classes").select("name").eq("school_id", currentSchoolId);
        const existingClasses = (classRows || []).map(function (c) { return c.name; });
        if (!existingClasses.length) {
            alert("Aucune classe n'existe encore : créez d'abord les classes dans Classes, puis importez les élèves.");
            return;
        }
        // Tolère les différences de majuscules et d'espaces ; les accents doivent être identiques
        const classByKey = {};
        existingClasses.forEach(function (n) { classByKey[n.trim().toLowerCase().replace(/s+/g, " ")] = n; });
        function parseClass(raw) {
            const key = String(raw || "").trim().toLowerCase().replace(/s+/g, " ");
            if (!key) return { value: null };
            return classByKey[key] ? { value: classByKey[key] } : { error: "classe « " + String(raw).trim() + " » inexistante" };
        }

        ecoleProOpenCsvImport({
            title: "Importer des élèves",
            templateFile: "modele-import-eleves.csv",
            maxRows: remaining,
            columns: [
                { key: "first_name", label: "Prénom", aliases: ["prenom", "first name"], required: true },
                { key: "last_name", label: "Nom", aliases: ["nom de famille", "last name"], required: true },
                { key: "birth_date", label: "Date de naissance", aliases: ["date naissance", "ne le", "naissance"], parse: csvImportParseDate },
                { key: "sex", label: "Sexe", aliases: ["genre"], parse: csvImportParseSex },
                { key: "class_name", label: "Classe", required: true, parse: parseClass },
                { key: "parent_phone", label: "Téléphone parent", aliases: ["telephone", "tel parent", "contact parent"] },
                { key: "parent_email", label: "Email parent", aliases: ["email", "mail parent"] },
                { key: "address", label: "Adresse" }
            ],
            onImport: async function (rows) {
                const result = await csvImportInsertBatches("students", rows.map(function (r) {
                    return Object.assign({ school_id: currentSchoolId }, r);
                }));
                await loadStudents();
                return result;
            }
        });
    });

    /* =========================================
       LANCEMENT
    ========================================= */

    loadStudents();

    // ?add=1&class=... (depuis la fiche d'une classe) : ouvre le formulaire, classe choisie
    const launchParams = new URLSearchParams(window.location.search);
    if (launchParams.get("add") === "1") openAddModal(launchParams.get("class"));

});
