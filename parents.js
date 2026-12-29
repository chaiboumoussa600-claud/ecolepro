/* =========================================================================
   ÉCOLEPRO — parents.js
   Parents / tuteurs (table parents) et leurs enfants (table student_parents).
========================================================================= */

document.addEventListener("DOMContentLoaded", async function () {

    const esc = schoolEscape;

    let currentSchoolId = null;
    let allParents = [];
    let allStudents = [];
    let allLinks = [];
    let filteredParents = [];
    let currentPage = 1;
    const perPage = 25;

    let editingParentId = null;
    let stagedChildren = []; // [{ student_id, relationship, is_primary }]

    const profile = await schoolRequireSession();
    if (!profile) return;
    currentSchoolId = profile.school_id;

    /* =========================================
       CHARGEMENT
    ========================================= */

    async function loadAll() {
        const [parentsRes, studentsRes, linksRes] = await Promise.all([
            schoolFetchAll(function () { return ecoleProClient.from("parents").select("*").eq("school_id", currentSchoolId).order("id"); }),
            schoolFetchAll(function () { return ecoleProClient.from("students").select("id, first_name, last_name, matricule, class_name, status, parent_phone, parent_email, address").eq("school_id", currentSchoolId).order("id"); }),
            schoolFetchAll(function () { return ecoleProClient.from("student_parents").select("*").eq("school_id", currentSchoolId).order("id"); })
        ]);

        const failed = schoolShowLoadErrors([
            { res: parentsRes, label: "parents", script: "12_ecolepro_parents_schema.sql" },
            { res: studentsRes, label: "élèves", script: "03_ecolepro_students_schema.sql" },
            { res: linksRes, label: "liens parents / élèves", script: "12_ecolepro_parents_schema.sql" }
        ]);

        allParents = (parentsRes.data || []).sort(schoolSortByName);
        allStudents = (studentsRes.data || []).sort(schoolSortByName);
        allLinks = linksRes.data || [];

        if (failed && parentsRes.error) {
            document.getElementById("parentsTableBody").innerHTML =
                '<tr><td colspan="7"><div class="table-empty-state"><i class="fa-solid fa-triangle-exclamation"></i>Impossible de charger les parents.</div></td></tr>';
            return;
        }

        populateFilters();
        populateDatalist();
        computeStats();
        applyFilters();
    }

    function studentById(id) {
        return allStudents.find(function (s) { return s.id === id; });
    }

    function childrenOf(parentId) {
        return allLinks
            .filter(function (l) { return l.parent_id === parentId; })
            .map(function (l) { return { link: l, student: studentById(l.student_id) }; })
            .filter(function (c) { return c.student; });
    }

    function populateFilters() {
        const classes = schoolSortClassNames(Array.from(new Set(allStudents.map(function (s) { return s.class_name; }).filter(Boolean))));
        const select = document.getElementById("filterClass");
        const current = select.value;
        select.innerHTML = '<option value="">Toutes les classes</option>' +
            classes.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join("");
        select.value = current;
    }

    function studentLabel(s) {
        return s.last_name + " " + s.first_name + " — " + (s.class_name || "sans classe") + " — " + s.matricule;
    }

    function populateDatalist() {
        document.getElementById("studentsDatalist").innerHTML = allStudents.map(function (s) {
            return '<option value="' + esc(studentLabel(s)) + '"></option>';
        }).join("");
    }

    function computeStats() {
        const linkedIds = new Set(allLinks.map(function (l) { return l.student_id; }));
        const linked = allStudents.filter(function (s) { return linkedIds.has(s.id); }).length;
        const multi = allParents.filter(function (p) { return childrenOf(p.id).length > 1; }).length;

        document.getElementById("statTotal").textContent = allParents.length.toLocaleString("fr-FR");
        document.getElementById("statLinked").textContent = linked.toLocaleString("fr-FR");
        document.getElementById("statLinkedPct").textContent = allStudents.length ? Math.round(linked / allStudents.length * 100) + "% des élèves" : "";
        document.getElementById("statOrphans").textContent = (allStudents.length - linked).toLocaleString("fr-FR");
        document.getElementById("statMulti").textContent = multi.toLocaleString("fr-FR");
        document.getElementById("statInactive").textContent = allParents.filter(function (p) { return p.status === "inactif"; }).length.toLocaleString("fr-FR");
    }

    /* =========================================
       FILTRES
    ========================================= */

    function applyFilters() {
        const search = document.getElementById("searchInput").value.trim().toLowerCase();
        const classVal = document.getElementById("filterClass").value;
        const statusVal = document.getElementById("filterStatus").value;

        filteredParents = allParents.filter(function (p) {
            const children = childrenOf(p.id);
            const haystack = [p.first_name, p.last_name, p.phone, p.phone_2, p.email]
                .concat(children.map(function (c) { return c.student.first_name + " " + c.student.last_name + " " + c.student.matricule; }))
                .join(" ").toLowerCase();
            const matchesSearch = !search || haystack.includes(search);
            const matchesClass = !classVal || children.some(function (c) { return c.student.class_name === classVal; });
            const matchesStatus = !statusVal || p.status === statusVal;
            return matchesSearch && matchesClass && matchesStatus;
        });

        currentPage = 1;
        renderTable();
    }

    document.getElementById("searchInput").addEventListener("input", applyFilters);
    ["filterClass", "filterStatus"].forEach(function (id) {
        document.getElementById(id).addEventListener("change", applyFilters);
    });
    document.getElementById("resetFiltersBtn").addEventListener("click", function () {
        document.getElementById("searchInput").value = "";
        document.getElementById("filterClass").value = "";
        document.getElementById("filterStatus").value = "";
        applyFilters();
    });

    /* =========================================
       TABLEAU
    ========================================= */

    function childrenChipsHtml(parentId) {
        const children = childrenOf(parentId);
        if (!children.length) return '<span class="muted-cell">Aucun enfant rattaché</span>';
        return '<div class="child-chips">' + children.map(function (c) {
            return '<a class="child-chip" href="student-detail.html?id=' + c.student.id + '" title="' + esc(c.link.relationship) + '">' +
                esc(c.student.first_name + " " + c.student.last_name) +
                ' <small>' + esc(c.student.class_name || "") + '</small></a>';
        }).join("") + '</div>';
    }

    function renderTable() {
        const tbody = document.getElementById("parentsTableBody");

        if (!filteredParents.length) {
            tbody.innerHTML = '<tr><td colspan="7"><div class="table-empty-state"><i class="fa-solid fa-people-roof"></i>' +
                (allParents.length ? "Aucun parent ne correspond à ces critères." : "Aucun parent enregistré. Ajoutez-en un, ou utilisez « Créer depuis les fiches élèves ».") +
                '</div></td></tr>';
            document.getElementById("tableSummary").textContent = "0 parent";
            document.getElementById("paginationControls").innerHTML = "";
            return;
        }

        const totalPages = Math.max(1, Math.ceil(filteredParents.length / perPage));
        currentPage = Math.min(currentPage, totalPages);
        const start = (currentPage - 1) * perPage;
        const pageItems = filteredParents.slice(start, start + perPage);

        tbody.innerHTML = pageItems.map(function (p) {
            return '<tr>' +
                '<td><div class="student-name-cell"><div class="student-avatar-sm">' + schoolInitials(p.first_name, p.last_name) + '</div><strong>' + esc(schoolFullName(p)) + '</strong></div></td>' +
                '<td>' + esc(p.phone || "—") + (p.phone_2 ? '<div class="muted-cell">' + esc(p.phone_2) + '</div>' : "") + '</td>' +
                '<td>' + esc(p.email || "—") + '</td>' +
                '<td>' + esc(p.profession || "—") + '</td>' +
                '<td>' + childrenChipsHtml(p.id) + '</td>' +
                '<td><span class="status-pill ' + p.status + '">' + (p.status === "actif" ? "Actif" : "Inactif") + '</span></td>' +
                '<td><div class="row-actions">' +
                    '<button class="row-action-btn" title="Modifier" data-edit-id="' + p.id + '"><i class="fa-solid fa-pen"></i></button>' +
                    '<button class="row-action-btn danger" title="Supprimer" data-delete-id="' + p.id + '"><i class="fa-solid fa-trash"></i></button>' +
                '</div></td>' +
            '</tr>';
        }).join("");

        document.getElementById("tableSummary").textContent =
            "Affichage de " + (start + 1) + " à " + Math.min(start + perPage, filteredParents.length) + " sur " + filteredParents.length + " parents";

        renderPagination(totalPages);
    }

    document.getElementById("parentsTableBody").addEventListener("click", function (event) {
        const editBtn = event.target.closest("[data-edit-id]");
        const deleteBtn = event.target.closest("[data-delete-id]");
        if (editBtn) openModal(editBtn.getAttribute("data-edit-id"));
        if (deleteBtn) deleteParent(deleteBtn.getAttribute("data-delete-id"));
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
       SUPPRESSION
    ========================================= */

    async function deleteParent(id) {
        const parent = allParents.find(function (p) { return p.id === id; });
        if (!parent) return;
        if (!confirm("Supprimer la fiche de " + schoolFullName(parent) + " ? Les élèves ne sont pas supprimés, seul le lien est retiré.")) return;

        const { error } = await ecoleProClient.from("parents").delete().eq("id", id);
        if (error) {
            alert("Erreur lors de la suppression : " + error.message);
            return;
        }
        await loadAll();
    }

    /* =========================================
       MODALE AJOUTER / MODIFIER
    ========================================= */

    const modal = document.getElementById("parentModal");

    function renderStagedChildren() {
        const list = document.getElementById("childrenList");
        if (!stagedChildren.length) {
            list.innerHTML = '<div class="link-empty">Aucun enfant rattaché pour l\'instant.</div>';
            return;
        }
        list.innerHTML = stagedChildren.map(function (c, i) {
            const s = studentById(c.student_id);
            if (!s) return "";
            return '<div class="link-list-item">' +
                '<div><strong>' + esc(s.first_name + " " + s.last_name) + '</strong> ' +
                '<span class="meta">' + esc(s.class_name || "sans classe") + ' · ' + esc(s.matricule) + '</span></div>' +
                '<div style="display:flex;align-items:center;gap:10px;">' +
                    '<span class="class-pill" style="background:var(--db-blue-soft);color:var(--db-blue);">' + esc(c.relationship) + '</span>' +
                    '<label class="muted-cell" style="display:inline-flex;align-items:center;gap:4px;"><input type="checkbox" data-primary-index="' + i + '"' + (c.is_primary ? " checked" : "") + '> Contact principal</label>' +
                    '<button type="button" class="row-action-btn danger" data-remove-index="' + i + '" title="Retirer"><i class="fa-solid fa-xmark"></i></button>' +
                '</div>' +
            '</div>';
        }).join("");
    }

    document.getElementById("childrenList").addEventListener("click", function (event) {
        const removeBtn = event.target.closest("[data-remove-index]");
        if (removeBtn) {
            stagedChildren.splice(parseInt(removeBtn.getAttribute("data-remove-index"), 10), 1);
            renderStagedChildren();
        }
    });

    document.getElementById("childrenList").addEventListener("change", function (event) {
        const box = event.target.closest("[data-primary-index]");
        if (box) stagedChildren[parseInt(box.getAttribute("data-primary-index"), 10)].is_primary = box.checked;
    });

    document.getElementById("addChildBtn").addEventListener("click", function () {
        const input = document.getElementById("childSearch");
        const value = input.value.trim();
        if (!value) return;

        const lower = value.toLowerCase();
        const student = allStudents.find(function (s) { return studentLabel(s) === value; }) ||
            allStudents.find(function (s) { return (s.matricule || "").toLowerCase() === lower; });

        const msg = document.getElementById("parentMsg");
        if (!student) {
            msg.textContent = "Élève introuvable : choisissez-le dans la liste proposée.";
            msg.className = "settings-msg show error";
            return;
        }
        if (stagedChildren.some(function (c) { return c.student_id === student.id; })) {
            msg.textContent = "Cet élève est déjà rattaché.";
            msg.className = "settings-msg show error";
            return;
        }

        msg.classList.remove("show");
        stagedChildren.push({
            student_id: student.id,
            relationship: document.getElementById("childRelationship").value,
            is_primary: stagedChildren.length === 0
        });
        input.value = "";
        renderStagedChildren();
    });

    function openModal(parentId) {
        editingParentId = parentId || null;
        const p = parentId ? allParents.find(function (x) { return x.id === parentId; }) : null;

        document.getElementById("parentForm").reset();
        document.getElementById("parentMsg").classList.remove("show");
        document.getElementById("parentModalTitle").textContent = p ? "Modifier le parent" : "Ajouter un parent";

        document.getElementById("pFirstName").value = p ? p.first_name : "";
        document.getElementById("pLastName").value = p ? p.last_name : "";
        document.getElementById("pSex").value = p ? (p.sex || "") : "";
        document.getElementById("pProfession").value = p ? (p.profession || "") : "";
        document.getElementById("pPhone").value = p ? (p.phone || "") : "";
        document.getElementById("pPhone2").value = p ? (p.phone_2 || "") : "";
        document.getElementById("pEmail").value = p ? (p.email || "") : "";
        document.getElementById("pStatus").value = p ? p.status : "actif";
        document.getElementById("pAddress").value = p ? (p.address || "") : "";
        document.getElementById("pNotes").value = p ? (p.notes || "") : "";

        stagedChildren = p ? childrenOf(p.id).map(function (c) {
            return { student_id: c.student.id, relationship: c.link.relationship, is_primary: c.link.is_primary };
        }) : [];
        renderStagedChildren();

        modal.classList.add("show");
    }

    function closeModal() { modal.classList.remove("show"); }

    document.getElementById("addParentBtn").addEventListener("click", function () { openModal(null); });
    document.getElementById("closeModalBtn").addEventListener("click", closeModal);
    document.getElementById("cancelModalBtn").addEventListener("click", closeModal);
    modal.addEventListener("click", function (e) { if (e.target === modal) closeModal(); });

    document.getElementById("parentForm").addEventListener("submit", async function (event) {
        event.preventDefault();

        const submitBtn = document.getElementById("submitParentBtn");
        const msg = document.getElementById("parentMsg");
        submitBtn.disabled = true;
        submitBtn.textContent = "Enregistrement...";

        const payload = {
            school_id: currentSchoolId,
            first_name: document.getElementById("pFirstName").value.trim(),
            last_name: document.getElementById("pLastName").value.trim(),
            sex: document.getElementById("pSex").value || null,
            profession: document.getElementById("pProfession").value.trim() || null,
            phone: document.getElementById("pPhone").value.trim() || null,
            phone_2: document.getElementById("pPhone2").value.trim() || null,
            email: document.getElementById("pEmail").value.trim() || null,
            status: document.getElementById("pStatus").value,
            address: document.getElementById("pAddress").value.trim() || null,
            notes: document.getElementById("pNotes").value.trim() || null
        };

        let parentId = editingParentId;
        let error = null;

        if (parentId) {
            ({ error } = await ecoleProClient.from("parents").update(payload).eq("id", parentId));
        } else {
            const res = await ecoleProClient.from("parents").insert(payload).select("id").single();
            error = res.error;
            if (res.data) parentId = res.data.id;
        }

        // Liens enfants : on remplace l'ensemble (quelques lignes au plus)
        if (!error) {
            const del = await ecoleProClient.from("student_parents").delete().eq("parent_id", parentId);
            error = del.error;
        }
        if (!error && stagedChildren.length) {
            const ins = await ecoleProClient.from("student_parents").insert(stagedChildren.map(function (c) {
                return { school_id: currentSchoolId, parent_id: parentId, student_id: c.student_id, relationship: c.relationship, is_primary: c.is_primary };
            }));
            error = ins.error;
        }

        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fa-solid fa-check"></i> Enregistrer';

        if (error) {
            msg.textContent = "Erreur : " + error.message;
            msg.className = "settings-msg show error";
            return;
        }

        msg.textContent = editingParentId ? "Parent mis à jour." : "Parent ajouté.";
        msg.className = "settings-msg show success";
        await loadAll();
        setTimeout(closeModal, 800);
    });

    /* =========================================
       CRÉER DEPUIS LES FICHES ÉLÈVES
       Un parent par numéro de téléphone parent distinct (les frères et
       sœurs qui partagent le même numéro sont rattachés au même parent).
       Les numéros déjà présents sur une fiche parent sont ignorés.
    ========================================= */

    function normalizePhone(phone) {
        return String(phone || "").replace(/[^\d+]/g, "");
    }

    document.getElementById("syncFromStudentsBtn").addEventListener("click", async function () {
        const btn = this;
        const knownPhones = new Set();
        allParents.forEach(function (p) {
            [p.phone, p.phone_2].forEach(function (ph) { if (normalizePhone(ph)) knownPhones.add(normalizePhone(ph)); });
        });

        const groups = {};
        allStudents.forEach(function (s) {
            const phone = normalizePhone(s.parent_phone);
            if (!phone || knownPhones.has(phone)) return;
            (groups[phone] = groups[phone] || []).push(s);
        });

        const phones = Object.keys(groups);
        if (!phones.length) {
            alert("Aucun nouveau parent à créer : tous les téléphones parents des fiches élèves ont déjà une fiche parent (ou aucun n'est renseigné).");
            return;
        }

        if (!confirm(phones.length + " fiche(s) parent vont être créées à partir des téléphones saisis sur les fiches élèves. " +
            "Le nom du parent sera provisoirement « Parent de [élève] » : pensez à le corriger ensuite. Continuer ?")) return;

        btn.disabled = true;
        let created = 0;
        let lastError = null;

        for (const phone of phones) {
            const children = groups[phone];
            const first = children[0];
            const { data, error } = await ecoleProClient.from("parents").insert({
                school_id: currentSchoolId,
                first_name: "Parent de",
                last_name: first.first_name + " " + first.last_name,
                phone: first.parent_phone,
                email: first.parent_email || null,
                address: first.address || null
            }).select("id").single();

            if (error) { lastError = error; continue; }

            const linkRes = await ecoleProClient.from("student_parents").insert(children.map(function (s, i) {
                return { school_id: currentSchoolId, parent_id: data.id, student_id: s.id, relationship: "Parent", is_primary: true };
            }));
            if (linkRes.error) lastError = linkRes.error;
            created++;
        }

        btn.disabled = false;
        await loadAll();
        alert(created + " fiche(s) parent créée(s)." + (lastError ? "\nCertaines n'ont pas pu être créées : " + lastError.message : ""));
    });

    /* =========================================
       EXPORT CSV
    ========================================= */

    document.getElementById("exportBtn").addEventListener("click", function () {
        if (!filteredParents.length) {
            alert("Aucun parent à exporter avec les filtres actuels.");
            return;
        }
        schoolDownloadCsv(
            "parents-ecolepro-" + schoolTodayIso() + ".csv",
            ["Prénom", "Nom", "Téléphone", "Téléphone 2", "Email", "Profession", "Adresse", "Enfants", "Statut"],
            filteredParents.map(function (p) {
                return [p.first_name, p.last_name, p.phone, p.phone_2, p.email, p.profession, p.address,
                    childrenOf(p.id).map(function (c) { return c.student.first_name + " " + c.student.last_name + " (" + (c.student.class_name || "") + ")"; }).join(" ; "),
                    p.status];
            })
        );
    });

    loadAll();

});
