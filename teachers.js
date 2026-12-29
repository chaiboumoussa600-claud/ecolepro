/* =========================================================================
   ÉCOLEPRO — teachers.js
========================================================================= */

document.addEventListener("DOMContentLoaded", async function () {

    let currentUser = null;
    let currentSchoolId = null;
    let allTeachers = [];
    let filteredTeachers = [];
    let currentPage = 1;
    let perPage = 25;
    let editingTeacherId = null;

    const SUBJECT_COLORS = {};
    const PALETTE = [
        { bg: "rgba(139,108,240,0.14)", fg: "#6d4fd1" },
        { bg: "rgba(52,120,229,0.14)", fg: "#2f62c4" },
        { bg: "rgba(23,163,74,0.14)", fg: "#17a34a" },
        { bg: "rgba(245,158,12,0.16)", fg: "#c2760a" },
        { bg: "rgba(22,184,166,0.16)", fg: "#0f8f81" },
        { bg: "rgba(239,91,161,0.15)", fg: "#c23c7c" },
        { bg: "rgba(56,189,248,0.16)", fg: "#0d84b0" }
    ];
    function colorForSubject(subject) {
        if (!subject) return PALETTE[0];
        if (!SUBJECT_COLORS[subject]) {
            const idx = Object.keys(SUBJECT_COLORS).length % PALETTE.length;
            SUBJECT_COLORS[subject] = PALETTE[idx];
        }
        return SUBJECT_COLORS[subject];
    }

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
       CHARGEMENT
    ========================================= */

    async function loadTeachers() {
        const { data, error } = await ecoleProClient
            .from("teachers")
            .select("*")
            .eq("school_id", currentSchoolId)
            .order("created_at", { ascending: false });

        if (error) {
            document.getElementById("teachersTableBody").innerHTML =
                '<tr><td colspan="7"><div class="table-empty-state"><i class="fa-solid fa-triangle-exclamation"></i>Erreur de chargement : ' + error.message + '</div></td></tr>';
            return;
        }

        allTeachers = data || [];
        populateSubjectFilter();
        computeStats();
        applyFilters();
    }

    function populateSubjectFilter() {
        const subjects = Array.from(new Set(allTeachers.map(function (t) { return t.subject; }).filter(Boolean))).sort();
        const select = document.getElementById("filterSubject");
        const current = select.value;
        select.innerHTML = '<option value="">Toutes les matières</option>' +
            subjects.map(function (s) { return '<option value="' + schoolEscape(s) + '">' + schoolEscape(s) + '</option>'; }).join("");
        select.value = current;
    }

    function computeStats() {
        const total = allTeachers.length;
        const men = allTeachers.filter(function (t) { return t.sex === "M"; }).length;
        const women = allTeachers.filter(function (t) { return t.sex === "F"; }).length;
        const subjects = new Set(allTeachers.map(function (t) { return t.subject; }).filter(Boolean));
        const currentYear = new Date().getFullYear();
        const newThisYear = allTeachers.filter(function (t) {
            return t.created_at && new Date(t.created_at).getFullYear() === currentYear;
        }).length;

        document.getElementById("statTotal").textContent = total.toLocaleString("fr-FR");
        document.getElementById("statMen").textContent = men.toLocaleString("fr-FR");
        document.getElementById("statWomen").textContent = women.toLocaleString("fr-FR");
        document.getElementById("statSubjects").textContent = subjects.size.toLocaleString("fr-FR");
        document.getElementById("statNew").textContent = newThisYear.toLocaleString("fr-FR");

        document.getElementById("statMenPct").textContent = total ? Math.round((men / total) * 100) + "%" : "";
        document.getElementById("statWomenPct").textContent = total ? Math.round((women / total) * 100) + "%" : "";
    }

    /* =========================================
       FILTRES / RECHERCHE
    ========================================= */

    function applyFilters() {
        const search = document.getElementById("searchInput").value.trim().toLowerCase();
        const subjectVal = document.getElementById("filterSubject").value;
        const statusVal = document.getElementById("filterStatus").value;
        const sexVal = document.getElementById("filterSex").value;

        filteredTeachers = allTeachers.filter(function (t) {
            const fullName = (t.first_name + " " + t.last_name).toLowerCase();
            const matchesSearch = !search || fullName.includes(search) || (t.subject || "").toLowerCase().includes(search) || (t.phone || "").includes(search);
            const matchesSubject = !subjectVal || t.subject === subjectVal;
            const matchesStatus = !statusVal || t.status === statusVal;
            const matchesSex = !sexVal || t.sex === sexVal;
            return matchesSearch && matchesSubject && matchesStatus && matchesSex;
        });

        currentPage = 1;
        renderTable();
    }

    document.getElementById("searchInput").addEventListener("input", applyFilters);
    ["filterSubject", "filterStatus", "filterSex"].forEach(function (id) {
        document.getElementById(id).addEventListener("change", applyFilters);
    });

    document.getElementById("resetFiltersBtn").addEventListener("click", function () {
        document.getElementById("searchInput").value = "";
        document.getElementById("filterSubject").value = "";
        document.getElementById("filterStatus").value = "";
        document.getElementById("filterSex").value = "";
        applyFilters();
    });

    /* =========================================
       RENDU DU TABLEAU + PAGINATION
    ========================================= */

    function initialsOf(first, last) {
        return ((first || "?")[0] + (last || "?")[0]).toUpperCase();
    }

    function avatarCellHtml(t) {
        if (t.photo_url) {
            return '<img src="' + t.photo_url + '" alt="" class="student-avatar-sm" style="object-fit:cover;">';
        }
        return '<div class="student-avatar-sm">' + initialsOf(t.first_name, t.last_name) + '</div>';
    }

    function statusLabel(status) {
        if (status === "actif") return "Actif";
        if (status === "inactif") return "Inactif";
        return "En congé";
    }

    function renderTable() {
        const tbody = document.getElementById("teachersTableBody");

        if (filteredTeachers.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7"><div class="table-empty-state"><i class="fa-solid fa-chalkboard-user"></i>Aucun enseignant ne correspond à ces critères.</div></td></tr>';
            document.getElementById("tableSummary").textContent = "0 enseignant";
            document.getElementById("paginationControls").innerHTML = "";
            return;
        }

        const totalPages = Math.max(1, Math.ceil(filteredTeachers.length / perPage));
        currentPage = Math.min(currentPage, totalPages);
        const start = (currentPage - 1) * perPage;
        const pageItems = filteredTeachers.slice(start, start + perPage);

        tbody.innerHTML = pageItems.map(function (t) {
            const subjColor = colorForSubject(t.subject);
            const classTags = (t.classes || "").split(",").map(function (c) { return c.trim(); }).filter(Boolean)
                .map(function (c) { return '<span class="class-tag">' + schoolEscape(c) + '</span>'; }).join("");

            return (
                '<tr>' +
                    '<td><div class="student-name-cell">' + avatarCellHtml(t) + '<div><strong>' + schoolEscape(t.first_name + ' ' + t.last_name) + '</strong><span class="role-sub">' + (t.sex === "F" ? "Enseignante" : "Enseignant") + '</span></div></div></td>' +
                    '<td><span class="subject-pill" style="background:' + subjColor.bg + ';color:' + subjColor.fg + ';">' + schoolEscape(t.subject || "—") + '</span></td>' +
                    '<td>' + (classTags || "—") + '</td>' +
                    '<td>' + schoolEscape(t.phone || "—") + '</td>' +
                    '<td>' + schoolEscape(t.email || "—") + '</td>' +
                    '<td><span class="status-pill ' + t.status + '">' + statusLabel(t.status) + '</span></td>' +
                    '<td><div class="row-actions">' +
                        '<button class="row-action-btn" title="Modifier" data-edit-id="' + t.id + '"><i class="fa-solid fa-pen"></i></button>' +
                        '<button class="row-action-btn danger" title="Supprimer" data-delete-id="' + t.id + '"><i class="fa-solid fa-trash"></i></button>' +
                    '</div></td>' +
                '</tr>'
            );
        }).join("");

        document.getElementById("tableSummary").textContent =
            "Affichage de " + (start + 1) + " à " + Math.min(start + perPage, filteredTeachers.length) + " sur " + filteredTeachers.length + " enseignants";

        renderPagination(totalPages);

        tbody.querySelectorAll("[data-delete-id]").forEach(function (btn) {
            btn.addEventListener("click", function () { deleteTeacher(btn.getAttribute("data-delete-id")); });
        });
        tbody.querySelectorAll("[data-edit-id]").forEach(function (btn) {
            btn.addEventListener("click", function () { openEditModal(btn.getAttribute("data-edit-id")); });
        });
    }

    function renderPagination(totalPages) {
        const el = document.getElementById("paginationControls");
        let html = '<button class="page-btn" id="tePrevPageBtn" ' + (currentPage === 1 ? "disabled" : "") + '><i class="fa-solid fa-chevron-left"></i></button>';

        const maxButtons = 5;
        let startPage = Math.max(1, currentPage - 2);
        let endPage = Math.min(totalPages, startPage + maxButtons - 1);
        startPage = Math.max(1, endPage - maxButtons + 1);

        for (let p = startPage; p <= endPage; p++) {
            html += '<button class="page-btn' + (p === currentPage ? " active" : "") + '" data-page="' + p + '">' + p + '</button>';
        }
        if (endPage < totalPages) html += '<span style="padding:0 4px;color:var(--db-text-muted);">…</span>';

        html += '<button class="page-btn" id="teNextPageBtn" ' + (currentPage === totalPages ? "disabled" : "") + '><i class="fa-solid fa-chevron-right"></i></button>';

        el.innerHTML = html;

        el.querySelectorAll("[data-page]").forEach(function (btn) {
            btn.addEventListener("click", function () { currentPage = parseInt(btn.getAttribute("data-page"), 10); renderTable(); });
        });
        const prevBtn = document.getElementById("tePrevPageBtn");
        const nextBtn = document.getElementById("teNextPageBtn");
        if (prevBtn) prevBtn.addEventListener("click", function () { currentPage--; renderTable(); });
        if (nextBtn) nextBtn.addEventListener("click", function () { currentPage++; renderTable(); });
    }

    /* =========================================
       SUPPRESSION
    ========================================= */

    async function deleteTeacher(id) {
        if (!confirm("Supprimer définitivement cet enseignant ? Cette action est irréversible.")) return;

        const { error } = await ecoleProClient.from("teachers").delete().eq("id", id);
        if (error) {
            alert("Erreur lors de la suppression : " + error.message);
            return;
        }
        allTeachers = allTeachers.filter(function (t) { return t.id !== id; });
        populateSubjectFilter();
        computeStats();
        applyFilters();
    }

    /* =========================================
       MODALE : AJOUTER / MODIFIER
    ========================================= */

    const modal = document.getElementById("teacherModal");

    function openAddModal() {
        editingTeacherId = null;
        document.getElementById("teacherModalTitle").textContent = "Ajouter un enseignant";
        document.getElementById("teacherForm").reset();
        document.getElementById("teacherMsg").classList.remove("show");
        document.getElementById("teacherPhotoSection").style.display = "none";
        modal.classList.add("show");
    }

    function openEditModal(id) {
        const t = allTeachers.find(function (x) { return x.id === id; });
        if (!t) return;
        editingTeacherId = id;
        document.getElementById("teacherModalTitle").textContent = "Modifier l'enseignant";
        document.getElementById("tFirstName").value = t.first_name || "";
        document.getElementById("tLastName").value = t.last_name || "";
        document.getElementById("tSex").value = t.sex || "M";
        document.getElementById("tStatus").value = t.status || "actif";
        document.getElementById("tSubject").value = t.subject || "";
        document.getElementById("tClasses").value = t.classes || "";
        document.getElementById("tPhone").value = t.phone || "";
        document.getElementById("tEmail").value = t.email || "";
        document.getElementById("teacherMsg").classList.remove("show");

        document.getElementById("teacherPhotoSection").style.display = "block";
        renderTeacherModalAvatar(t);

        modal.classList.add("show");
    }

    function renderTeacherModalAvatar(t) {
        const wrap = document.getElementById("teacherAvatarWrap");
        const existingImg = wrap.querySelector("img.avatar-photo");
        if (existingImg) existingImg.remove();
        const span = document.getElementById("teacherAvatarInitials");
        if (t.photo_url) {
            const img = document.createElement("img");
            img.src = t.photo_url;
            img.className = "avatar-photo";
            wrap.insertBefore(img, span);
            span.style.display = "none";
        } else {
            span.style.display = "block";
            span.textContent = initialsOf(t.first_name, t.last_name);
        }
    }

    document.getElementById("teacherPhotoInput").addEventListener("change", async function (event) {
        const file = event.target.files[0];
        if (!file || !editingTeacherId) return;

        const wrap = document.getElementById("teacherAvatarWrap");
        wrap.classList.add("uploading");

        try {
            const publicUrl = await ecoleProUploadProfilePhoto(
                ecoleProClient, "teachers", currentSchoolId, editingTeacherId, file
            );
            const { error } = await ecoleProClient.from("teachers").update({ photo_url: publicUrl }).eq("id", editingTeacherId);
            if (error) throw error;

            const t = allTeachers.find(function (x) { return x.id === editingTeacherId; });
            if (t) t.photo_url = publicUrl;
            renderTeacherModalAvatar(t);
            renderTable();
        } catch (err) {
            alert("Erreur lors de l'envoi de la photo : " + err.message);
        } finally {
            wrap.classList.remove("uploading");
            event.target.value = "";
        }
    });

    function closeModal() {
        modal.classList.remove("show");
    }

    document.getElementById("addTeacherBtn").addEventListener("click", openAddModal);
    document.getElementById("closeModalBtn").addEventListener("click", closeModal);
    document.getElementById("cancelModalBtn").addEventListener("click", closeModal);
    modal.addEventListener("click", function (e) { if (e.target === modal) closeModal(); });

    document.getElementById("teacherForm").addEventListener("submit", async function (event) {
        event.preventDefault();

        const submitBtn = document.getElementById("submitTeacherBtn");
        submitBtn.disabled = true;
        submitBtn.textContent = "Enregistrement...";

        const payload = {
            first_name: document.getElementById("tFirstName").value.trim(),
            last_name: document.getElementById("tLastName").value.trim(),
            sex: document.getElementById("tSex").value,
            status: document.getElementById("tStatus").value,
            subject: document.getElementById("tSubject").value.trim(),
            classes: document.getElementById("tClasses").value.trim(),
            phone: document.getElementById("tPhone").value.trim(),
            email: document.getElementById("tEmail").value.trim()
        };

        let error;
        if (editingTeacherId) {
            ({ error } = await ecoleProClient.from("teachers").update(payload).eq("id", editingTeacherId));
        } else {
            payload.school_id = currentSchoolId;
            ({ error } = await ecoleProClient.from("teachers").insert(payload));
        }

        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fa-solid fa-check"></i> Enregistrer';

        const msg = document.getElementById("teacherMsg");
        if (error) {
            // Base pas encore corrigée : la colonne « classes » est encore un tableau (text[])
            msg.textContent = /malformed array literal/i.test(error.message)
                ? "La base de données doit être mise à jour : exécutez le script sql/09_fix_teachers_classes_type.sql dans Supabase (SQL Editor), puis réessayez."
                : "Erreur : " + error.message;
            msg.className = "settings-msg show error";
            return;
        }

        msg.textContent = editingTeacherId ? "Enseignant mis à jour." : "Enseignant ajouté avec succès.";
        msg.className = "settings-msg show success";
        await loadTeachers();
        setTimeout(closeModal, 900);
    });

    /* =========================================
       EXPORT CSV
    ========================================= */

    document.getElementById("exportBtn").addEventListener("click", function () {
        if (filteredTeachers.length === 0) {
            alert("Aucun enseignant à exporter avec les filtres actuels.");
            return;
        }

        const headers = ["Prénom", "Nom", "Sexe", "Matière", "Classes", "Téléphone", "Email", "Statut"];
        const rows = filteredTeachers.map(function (t) {
            return [t.first_name, t.last_name, t.sex || "", t.subject || "", t.classes || "", t.phone || "", t.email || "", t.status]
                .map(function (v) { return '"' + String(v).replace(/"/g, '""') + '"'; }).join(",");
        });
        const csv = [headers.join(","), ...rows].join("\n");

        const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "enseignants-ecolepro-" + new Date().toISOString().slice(0, 10) + ".csv";
        a.click();
        URL.revokeObjectURL(url);
    });

    /* =========================================
       IMPORT CSV (voir csv-import.js)
    ========================================= */

    document.getElementById("importBtn").addEventListener("click", function () {
        ecoleProOpenCsvImport({
            title: "Importer des enseignants",
            templateFile: "modele-import-enseignants.csv",
            columns: [
                { key: "first_name", label: "Prénom", aliases: ["prenom"], required: true },
                { key: "last_name", label: "Nom", required: true },
                { key: "sex", label: "Sexe", aliases: ["genre"], parse: csvImportParseSex },
                { key: "subject", label: "Matière", aliases: ["matiere principale", "discipline"] },
                { key: "classes", label: "Classes", aliases: ["classes enseignees"] },
                { key: "phone", label: "Téléphone", aliases: ["telephone", "tel", "contact"] },
                { key: "email", label: "Email", aliases: ["mail", "e-mail"] }
            ],
            onImport: async function (rows) {
                const result = await csvImportInsertBatches("teachers", rows.map(function (r) {
                    return {
                        school_id: currentSchoolId,
                        first_name: r.first_name,
                        last_name: r.last_name,
                        sex: r.sex,
                        subject: r.subject || "",
                        classes: r.classes || "",
                        phone: r.phone || "",
                        email: r.email || "",
                        status: "actif"
                    };
                }));
                await loadTeachers();
                return result;
            }
        });
    });

    loadTeachers();

});
