/* =========================================================================
   ÉCOLEPRO — classes.js
   Les effectifs élèves/enseignants par classe sont calculés en comparant
   students.class_name / teachers.classes (texte) au nom de la classe —
   pas une vraie relation en base (voir note dans le fichier SQL).
========================================================================= */

document.addEventListener("DOMContentLoaded", async function () {

    let currentUser = null;
    let currentSchoolId = null;
    let allClasses = [];
    let filteredClasses = [];
    let allStudents = [];
    let allTeachers = [];
    let selectedClassId = null;
    let editingClassId = null;
    let allFees = [];
    let feesAvailable = true;
    const feesYear = schoolCurrentYear();

    /* =========================================
       FRAIS DE LA CLASSE (table fees, script SQL 13)
       Saisis dans la fiche de la classe : scolarité annuelle et frais
       d'inscription de l'année en cours. Si la scolarité a été découpée
       en plusieurs tranches dans Frais scolaires, elle se gère là-bas.
    ========================================= */

    const CLASS_FEE_FIELDS = [
        { category: "scolarite", input: "cTuition", name: "Scolarité annuelle", label: "La scolarité" },
        { category: "inscription", input: "cRegistration", name: "Frais d'inscription", label: "Les frais d'inscription" }
    ];

    function classFees(className, category) {
        return allFees.filter(function (f) {
            return !f.student_id && f.is_active !== false && f.class_name === className && f.category === category &&
                (!f.school_year || f.school_year === feesYear);
        });
    }

    function classFeeTotal(className, category) {
        return classFees(className, category).reduce(function (s, f) { return s + (parseFloat(f.amount) || 0); }, 0);
    }

    /** Remplit la partie « Frais de la classe » du formulaire. */
    function fillFeesForm(className) {
        document.getElementById("cFeesYear").textContent = feesYear;
        const note = document.getElementById("cFeesNote");
        const notes = [];

        CLASS_FEE_FIELDS.forEach(function (field) {
            const input = document.getElementById(field.input);
            const list = className ? classFees(className, field.category) : [];
            input.value = list.length ? Math.round(classFeeTotal(className, field.category)) : "";
            input.disabled = !feesAvailable || list.length > 1;
            if (list.length > 1) notes.push(field.label + " est découpée en " + list.length + " tranches : modifiez-la dans <a href=\"payments.html?tab=tarifs\">Paiements › Frais &amp; tarifs</a>.");
        });

        const tuition = className ? classFees(className, "scolarite") : [];
        document.getElementById("cTuitionDue").value = tuition.length === 1 ? (tuition[0].due_date || "") : "";
        document.getElementById("cTuitionDue").disabled = !feesAvailable || tuition.length > 1;

        if (!feesAvailable) notes.push("Module Frais scolaires non installé : exécutez <code>sql/13_ecolepro_fees_payments_schema.sql</code> dans Supabase pour fixer les frais de la classe.");

        note.style.display = notes.length ? "flex" : "none";
        note.className = "bulletin-gen-status warn";
        note.innerHTML = '<i class="fa-solid fa-circle-info"></i><span>' + notes.join("<br>") + '</span>';
    }

    /**
     * Enregistre les frais de la classe après la classe elle-même.
     * Renvoie un message d'erreur, ou null.
     */
    async function saveClassFees(className, oldName) {
        // Classe renommée : ses élèves et ses frais (toutes années) suivent le nouveau nom,
        // sinon les élèves ne seraient plus rattachés à la classe ni à ses frais
        if (oldName && oldName !== className) {
            const studentsRes = await ecoleProClient.from("students").update({ class_name: className })
                .eq("school_id", currentSchoolId).eq("class_name", oldName);
            if (studentsRes.error) return "les élèves n'ont pas pu être déplacés vers le nouveau nom : " + studentsRes.error.message;
        }
        if (!feesAvailable) return null;

        // Frais de la classe renommée
        if (oldName && oldName !== className) {
            const { error } = await ecoleProClient.from("fees").update({ class_name: className })
                .eq("school_id", currentSchoolId).eq("class_name", oldName).is("student_id", null);
            if (error) return error.message;
            allFees.forEach(function (f) { if (f.class_name === oldName && !f.student_id) f.class_name = className; });
        }

        for (const field of CLASS_FEE_FIELDS) {
            const input = document.getElementById(field.input);
            if (input.disabled) continue;   // tranches gérées dans Frais scolaires

            const amount = parseFloat(input.value) || 0;
            const existing = classFees(className, field.category)[0];
            const dueDate = field.category === "scolarite" ? (document.getElementById("cTuitionDue").value || null) : undefined;
            let res = null;

            if (amount > 0 && existing) {
                const update = { amount: amount };
                if (dueDate !== undefined) update.due_date = dueDate;
                res = await ecoleProClient.from("fees").update(update).eq("id", existing.id);
            } else if (amount > 0) {
                res = await ecoleProClient.from("fees").insert({
                    school_id: currentSchoolId,
                    name: field.name,
                    category: field.category,
                    amount: amount,
                    class_name: className,
                    school_year: feesYear,
                    due_date: dueDate || null,
                    is_active: true
                });
            } else if (existing) {
                // Montant effacé : supprimé s'il n'a encore aucun paiement, sinon désactivé (les reçus restent)
                const { data: paid } = await ecoleProClient.from("school_payments").select("id").eq("fee_id", existing.id).limit(1);
                res = (paid && paid.length)
                    ? await ecoleProClient.from("fees").update({ is_active: false }).eq("id", existing.id)
                    : await ecoleProClient.from("fees").delete().eq("id", existing.id);
            }

            if (res && res.error) return field.label + " n'a pas pu être enregistrée : " + res.error.message;
        }
        return null;
    }

    /* =========================================
       GARDE D'AUTHENTIFICATION
    ========================================= */

    const { data: sessionData } = await ecoleProClient.auth.getSession();
    if (!sessionData.session) { window.location.href = "login.html"; return; }
    currentUser = sessionData.session.user;

    const { data: profile, error: profileError } = await ecoleProClient
        .from("profiles").select("*, schools(*)").eq("id", currentUser.id).single();

    if (profileError || !profile) { window.location.href = "login.html"; return; }
    currentSchoolId = profile.school_id;

    const initials = (profile.full_name || "?").split(" ").map(function (w) { return w[0]; }).slice(0, 2).join("").toUpperCase();
    document.getElementById("sidebarAvatar").textContent = initials || "?";
    document.getElementById("sidebarName").textContent = profile.full_name || "—";

    /* =========================================
       CHARGEMENT
    ========================================= */

    async function loadAll() {
        const [classesRes, studentsRes, teachersRes, feesRes] = await Promise.all([
            ecoleProClient.from("classes").select("*, teachers(id, first_name, last_name, phone, email, photo_url)").eq("school_id", currentSchoolId).order("name"),
            ecoleProClient.from("students").select("*").eq("school_id", currentSchoolId),
            ecoleProClient.from("teachers").select("*").eq("school_id", currentSchoolId),
            ecoleProClient.from("fees").select("*").eq("school_id", currentSchoolId)
        ]);

        feesAvailable = !feesRes.error;
        allFees = feesRes.data || [];

        if (classesRes.error) {
            document.getElementById("classesGrid").innerHTML =
                '<div class="table-empty-state" style="grid-column:1/-1;"><i class="fa-solid fa-triangle-exclamation"></i>Erreur : ' + classesRes.error.message + '</div>';
            return;
        }

        allClasses = classesRes.data || [];
        allStudents = studentsRes.data || [];
        allTeachers = teachersRes.data || [];

        populateLevelFilter();
        populateTeacherSelect();
        computeStats();
        applyFilters();
    }

    function studentsInClass(className) {
        return allStudents.filter(function (s) { return s.class_name === className; });
    }
    function teachersInClass(className) {
        return allTeachers.filter(function (t) {
            return (t.classes || "").split(",").map(function (c) { return c.trim(); }).indexOf(className) !== -1;
        });
    }

    function populateLevelFilter() {
        const levels = Array.from(new Set(allClasses.map(function (c) { return c.level; }).filter(Boolean))).sort();
        const select = document.getElementById("filterLevel");
        const current = select.value;
        select.innerHTML = '<option value="">Tous les niveaux</option>' +
            levels.map(function (l) { return '<option value="' + schoolEscape(l) + '">' + schoolEscape(l) + '</option>'; }).join("");
        select.value = current;
    }

    function populateTeacherSelect() {
        const select = document.getElementById("cMainTeacher");
        select.innerHTML = '<option value="">Aucun</option>' +
            allTeachers.map(function (t) { return '<option value="' + t.id + '">' + schoolEscape(t.first_name + ' ' + t.last_name) + '</option>'; }).join("");
    }

    function computeStats() {
        document.getElementById("statTotal").textContent = allClasses.length.toLocaleString("fr-FR");
        document.getElementById("statStudents").textContent = allStudents.length.toLocaleString("fr-FR");
        document.getElementById("statActive").textContent = allClasses.filter(function (c) { return c.status === "active"; }).length.toLocaleString("fr-FR");
        document.getElementById("statInactive").textContent = allClasses.filter(function (c) { return c.status === "inactive"; }).length.toLocaleString("fr-FR");
    }

    /* =========================================
       FILTRES
    ========================================= */

    function applyFilters() {
        const search = document.getElementById("searchInput").value.trim().toLowerCase();
        const levelVal = document.getElementById("filterLevel").value;
        const statusVal = document.getElementById("filterStatus").value;

        filteredClasses = allClasses.filter(function (c) {
            const matchesSearch = !search || c.name.toLowerCase().includes(search);
            const matchesLevel = !levelVal || c.level === levelVal;
            const matchesStatus = !statusVal || c.status === statusVal;
            return matchesSearch && matchesLevel && matchesStatus;
        });

        renderGrid();
    }

    document.getElementById("searchInput").addEventListener("input", applyFilters);
    ["filterLevel", "filterStatus"].forEach(function (id) {
        document.getElementById(id).addEventListener("change", applyFilters);
    });
    document.getElementById("resetFiltersBtn").addEventListener("click", function () {
        document.getElementById("searchInput").value = "";
        document.getElementById("filterLevel").value = "";
        document.getElementById("filterStatus").value = "";
        applyFilters();
    });

    /* =========================================
       RENDU DE LA GRILLE
    ========================================= */

    function renderGrid() {
        const grid = document.getElementById("classesGrid");

        if (filteredClasses.length === 0) {
            grid.innerHTML = '<div class="table-empty-state" style="grid-column:1/-1;"><i class="fa-solid fa-school"></i>Aucune classe ne correspond à ces critères.</div>';
            return;
        }

        grid.innerHTML = filteredClasses.map(function (c) {
            const studentCount = studentsInClass(c.name).length;
            const teacher = c.teachers;
            return (
                '<div class="class-card' + (c.id === selectedClassId ? " selected" : "") + '" data-class-id="' + c.id + '">' +
                    '<div class="class-card-header"><h4>' + schoolEscape(c.name) + '</h4><span class="status-pill ' + (c.status === "active" ? "actif" : "inactif") + '">' + (c.status === "active" ? "Active" : "Inactive") + '</span></div>' +
                    '<div class="class-card-level">Niveau : ' + (c.level || "—") + '</div>' +
                    '<div class="class-card-row"><i class="fa-solid fa-user-graduate"></i> Élèves <strong>' + studentCount + '</strong></div>' +
                    '<div class="class-card-row"><i class="fa-solid fa-sack-dollar"></i> Scolarité <strong>' + (classFeeTotal(c.name, "scolarite") ? schoolFormatMoney(classFeeTotal(c.name, "scolarite")) : "—") + '</strong></div>' +
                    '<div class="class-card-row"><i class="fa-solid fa-chalkboard-user"></i> Enseignant principal <span class="teacher-name">' + (teacher ? schoolEscape(teacher.first_name + ' ' + teacher.last_name) : "—") + '</span></div>' +
                '</div>'
            );
        }).join("");

        grid.querySelectorAll("[data-class-id]").forEach(function (card) {
            card.addEventListener("click", function () { selectClass(card.getAttribute("data-class-id")); });
        });
    }

    /* =========================================
       SÉLECTION / DÉTAIL D'UNE CLASSE
    ========================================= */

    /* Une classe ouverte remplace la liste (statistiques, filtres, cartes) ;
       « Retour aux classes » ou le bouton Précédent du navigateur la
       réaffichent. L'URL porte ?id=... : un lien ou un rechargement
       rouvre directement la classe. */

    function showList() {
        selectedClassId = null;
        document.getElementById("classDetailSection").style.display = "none";
        document.getElementById("classListView").style.display = "";
        renderGrid();
        window.scrollTo(0, 0);
    }

    function goBackToList() {
        if (history.state && history.state.classId) {
            history.back();               // revient à la liste (voir popstate ci-dessous)
        } else {
            history.replaceState({ ecolepro: true }, "", "classes.html");
            showList();
        }
    }

    document.getElementById("backToClassesBtn").addEventListener("click", goBackToList);
    document.getElementById("backToClassesLink").addEventListener("click", function (event) {
        event.preventDefault();
        goBackToList();
    });

    function onHistoryChange() {
        const id = new URLSearchParams(window.location.search).get("id");
        if (id && allClasses.some(function (c) { return c.id === id; })) selectClass(id, { fromHistory: true });
        else showList();
    }

    if (window.__ecoleProRouter) {
        // Même page : app-router.js nous laisse gérer le Précédent / Suivant
        window.addEventListener("ecolepro:samepagepop", function (event) {
            event.preventDefault();
            onHistoryChange();
        });
    } else {
        window.addEventListener("popstate", onHistoryChange);
    }

    function selectClass(id, options) {
        options = options || {};
        const cls = allClasses.find(function (c) { return c.id === id; });
        if (!cls) return;
        selectedClassId = id;

        if (!options.fromHistory && new URLSearchParams(window.location.search).get("id") !== id) {
            const url = "classes.html?id=" + encodeURIComponent(id);
            if (options.replace) history.replaceState({ ecolepro: true, classId: id }, "", url);
            else history.pushState({ ecolepro: true, classId: id }, "", url);
        }

        document.getElementById("classListView").style.display = "none";
        document.getElementById("classDetailSection").style.display = "block";
        document.getElementById("detailClassName").textContent = cls.name;
        document.getElementById("breadcrumbClassName").textContent = cls.name;
        document.getElementById("quickAddStudentLink").href = "students.html?add=1&class=" + encodeURIComponent(cls.name);
        const statusPill = document.getElementById("detailStatusPill");
        statusPill.textContent = cls.status === "active" ? "Active" : "Inactive";
        statusPill.className = "status-pill " + (cls.status === "active" ? "actif" : "inactif");

        const students = studentsInClass(cls.name);
        const teachersOfClass = teachersInClass(cls.name);
        const boys = students.filter(function (s) { return s.sex === "M"; }).length;
        const girls = students.filter(function (s) { return s.sex === "F"; }).length;

        document.getElementById("infoLevel").textContent = cls.level || "—";
        document.getElementById("infoName").textContent = cls.name;
        document.getElementById("infoCount").textContent = students.length + " élèves";
        document.getElementById("infoGenderSplit").textContent = boys + " garçons / " + girls + " filles";
        document.getElementById("infoYear").textContent = cls.school_year || "—";
        document.getElementById("infoRoom").textContent = cls.room || "—";
        document.getElementById("infoStatus").textContent = cls.status === "active" ? "Active" : "Inactive";
        document.getElementById("infoCreatedAt").textContent = cls.created_at ? new Date(cls.created_at).toLocaleDateString("fr-FR") : "—";
        const tuitionTotal = classFeeTotal(cls.name, "scolarite");
        const registrationTotal = classFeeTotal(cls.name, "inscription");
        document.getElementById("infoTuition").textContent = tuitionTotal ? schoolFormatMoney(tuitionTotal) + " / élève" : "Non définie";
        document.getElementById("infoRegistration").textContent = registrationTotal ? schoolFormatMoney(registrationTotal) + " / élève" : "—";
        document.getElementById("infoClassFinance").textContent = "Calcul en cours...";

        document.getElementById("tabStudentCount").textContent = students.length;
        document.getElementById("tabTeacherCount").textContent = teachersOfClass.length;

        const teacherBox = document.getElementById("principalTeacherBox");
        if (cls.teachers) {
            const t = cls.teachers;
            const tInitials = ((t.first_name || "?")[0] + (t.last_name || "?")[0]).toUpperCase();
            teacherBox.innerHTML =
                '<div class="principal-teacher-card">' +
                    (t.photo_url
                        ? '<img src="' + t.photo_url + '" alt="" class="student-avatar-lg" style="object-fit:cover;">'
                        : '<div class="student-avatar-lg">' + tInitials + '</div>') +
                    '<div><strong>' + schoolEscape(t.first_name + ' ' + t.last_name) + '</strong>' +
                    '<div class="contact-line"><i class="fa-solid fa-phone"></i>' + (t.phone || "—") + '</div>' +
                    '<div class="contact-line"><i class="fa-solid fa-envelope"></i>' + (t.email || "—") + '</div></div>' +
                '</div>';
        } else {
            teacherBox.innerHTML = '<div class="empty-panel-state"><i class="fa-solid fa-chalkboard-user"></i>Aucun enseignant principal assigné.</div>';
        }

        // Onglet élèves
        document.getElementById("classStudentsBody").innerHTML = students.length
            ? students.map(function (s) {
                return '<tr><td>' + schoolEscape(s.first_name + ' ' + s.last_name) + '</td><td>' + schoolEscape(s.matricule) + '</td><td>' + (s.sex === "M" ? "Masculin" : s.sex === "F" ? "Féminin" : "—") + '</td><td>' + schoolEscape(s.parent_phone || "—") + '</td><td><span class="status-pill ' + s.status + '">' + (s.status === "actif" ? "Actif" : "Inactif") + '</span></td></tr>';
            }).join("")
            : '<tr><td colspan="5"><div class="table-empty-state">Aucun élève dans cette classe.</div></td></tr>';

        // Onglet enseignants
        document.getElementById("classTeachersBody").innerHTML = teachersOfClass.length
            ? teachersOfClass.map(function (t) {
                return '<tr><td>' + schoolEscape(t.first_name + ' ' + t.last_name) + '</td><td>' + schoolEscape(t.subject || "—") + '</td><td>' + schoolEscape(t.phone || "—") + '</td><td>' + schoolEscape(t.email || "—") + '</td><td><span class="status-pill ' + t.status + '">' + t.status + '</span></td></tr>';
            }).join("")
            : '<tr><td colspan="5"><div class="table-empty-state">Aucun enseignant dans cette classe.</div></td></tr>';

        // Reviens à l'onglet Vue d'ensemble par défaut
        document.querySelectorAll(".detail-tab").forEach(function (t, i) { t.classList.toggle("active", i === 0); });
        document.querySelectorAll(".detail-panel").forEach(function (p) { p.hidden = p.getAttribute("data-panel") !== "overview"; });

        window.scrollTo(0, 0);

        loadClassModules(cls);
    }

    /* =========================================
       MATIÈRES, EMPLOI DU TEMPS, STATISTIQUES, RAPPORT
       (tables class_subjects / schedule_slots, script SQL 15 ;
       notes, présences et frais pour les statistiques)
    ========================================= */

    const esc = schoolEscape;
    let classGrades = [];
    let classSubjects = [];
    let classSlots = [];
    let editingSubjectId = null;
    let editingSlotId = null;

    function teacherName(id) {
        const t = allTeachers.find(function (x) { return x.id === id; });
        return t ? t.first_name + " " + t.last_name : null;
    }

    function fmt2(n) {
        return n === null || n === undefined || isNaN(n) ? "—" : n.toFixed(2).replace(".", ",");
    }

    async function loadClassModules(cls) {
        const students = studentsInClass(cls.name);
        const ids = students.map(function (s) { return s.id; });
        const year = schoolCurrentYear();
        const yearStart = year.slice(0, 4) + "-09-01";

        const [gradesRes, subjectsRes, slotsRes, feesRes, paymentsRes, attRes] = await Promise.all([
            schoolFetchAll(function () { return ecoleProClient.from("grades").select("student_id, subject, period, score, max_score, coefficient").eq("school_id", currentSchoolId).eq("class_name", cls.name).order("id"); }),
            ecoleProClient.from("class_subjects").select("*").eq("class_id", cls.id).order("subject"),
            ecoleProClient.from("schedule_slots").select("*").eq("class_id", cls.id).order("day_of_week").order("start_time"),
            ecoleProClient.from("fees").select("*").eq("school_id", currentSchoolId),
            ids.length ? ecoleProClient.from("school_payments").select("student_id, fee_id, amount, status").in("student_id", ids) : Promise.resolve({ data: [] }),
            schoolFetchAttendanceSummary(yearStart, schoolTodayIso())
        ]);

        if (selectedClassId !== cls.id) return; // une autre classe a été choisie entre-temps

        classGrades = gradesRes.data || [];
        classSubjects = subjectsRes.data || [];
        classSlots = slotsRes.data || [];

        // ---- Statistiques (vue d'ensemble) ----
        const active = students.filter(function (s) { return s.status === "actif"; });
        const byStudent = {};
        classGrades.forEach(function (g) { (byStudent[g.student_id] = byStudent[g.student_id] || []).push(g); });
        const averages = active.filter(function (s) { return byStudent[s.id]; })
            .map(function (s) { return { student: s, avg: bulletinGeneralAverage(byStudent[s.id]) }; })
            .filter(function (x) { return x.avg !== null; })
            .sort(function (a, b) { return b.avg - a.avg; });
        const classAvg = averages.length ? averages.reduce(function (s, x) { return s + x.avg; }, 0) / averages.length : null;

        const idSet = new Set(ids);
        const att = attRes.error ? null : schoolSumAttendance((attRes.data || []).filter(function (r) { return idSet.has(r.student_id); }));

        let financeText = "—", financeSub = "Frais de l'année";
        if (!feesRes.error && !paymentsRes.error) {
            const yearFees = (feesRes.data || []).filter(function (f) { return !f.school_year || f.school_year === year; });
            let due = 0, balance = 0;
            active.forEach(function (s) {
                const f = schoolStudentFinance(s, yearFees, paymentsRes.data || [], year);
                due += f.due; balance += f.balance;
            });
            if (due > 0) {
                financeText = Math.round((due - balance) / due * 100) + "%";
                financeSub = "Recouvré · reste " + schoolFormatMoney(balance);
            } else {
                financeSub = "Aucun frais défini";
            }
            const debtors = active.filter(function (s) { return schoolStudentFinance(s, yearFees, paymentsRes.data || [], year).balance > 0; }).length;
            document.getElementById("infoClassFinance").innerHTML = due > 0
                ? schoolFormatMoney(due - balance) + " encaissés sur " + schoolFormatMoney(due) +
                  ' · <strong style="color:var(--db-red);">reste ' + schoolFormatMoney(balance) + '</strong> (' + debtors + ' élève' + (debtors > 1 ? "s" : "") + ' concerné' + (debtors > 1 ? "s" : "") + ') · ' +
                  '<a href="payments.html?tab=situation&class=' + encodeURIComponent(cls.name) + '">voir le détail</a>'
                : "Aucun frais défini pour cette classe";
        } else {
            document.getElementById("infoClassFinance").textContent = "Module Frais scolaires non installé";
        }

        document.getElementById("classStatsBox").innerHTML =
            '<div class="mini-stat"><strong>' + (classAvg === null ? "—" : fmt2(classAvg) + "/20") + '</strong><span>Moyenne de classe</span></div>' +
            '<div class="mini-stat"><strong>' + (averages.length ? Math.round(averages.filter(function (x) { return x.avg >= 10; }).length / averages.length * 100) + "%" : "—") + '</strong><span>Taux de réussite</span></div>' +
            '<div class="mini-stat"><strong style="font-size:15px;">' + (averages.length ? esc(schoolFullName(averages[0].student)) : "—") + '</strong><span>Meilleur élève' + (averages.length ? " (" + fmt2(averages[0].avg) + ")" : "") + '</span></div>' +
            '<div class="mini-stat"><strong>' + (att && att.rate !== null ? att.rate.toFixed(1).replace(".", ",") + "%" : "—") + '</strong><span>Taux de présence' + (att && att.total ? " · " + att.absent + " abs." : "") + '</span></div>' +
            '<div class="mini-stat"><strong>' + financeText + '</strong><span>' + esc(financeSub) + '</span></div>' +
            '<div class="mini-stat"><strong>' + classSubjects.length + '</strong><span>Matière' + (classSubjects.length > 1 ? "s" : "") + ' · ' + classSlots.length + ' cours / sem.</span></div>';

        renderSubjects(subjectsRes.error);
        renderSchedule(slotsRes.error);
        renderClassReport();
        populateSubjectHelpers();
    }

    function missingScriptHtml(error) {
        return '<div class="table-empty-state"><i class="fa-solid fa-triangle-exclamation"></i>' +
            (/schema cache|does not exist|relation/i.test(error.message)
                ? 'Exécutez le script <code>sql/15_ecolepro_subjects_schedule_schema.sql</code> dans Supabase.'
                : esc(error.message)) + '</div>';
    }

    function populateSubjectHelpers() {
        const names = new Set(classSubjects.map(function (s) { return s.subject; }));
        classGrades.forEach(function (g) { names.add(g.subject); });
        allTeachers.forEach(function (t) { if (t.subject) names.add(t.subject); });
        document.getElementById("subjectsDatalist").innerHTML = Array.from(names).sort(function (a, b) { return a.localeCompare(b, "fr"); })
            .map(function (n) { return '<option value="' + esc(n) + '"></option>'; }).join("");

        const teacherOptions = '<option value="">Non assigné</option>' + allTeachers.map(function (t) {
            return '<option value="' + t.id + '">' + esc(t.first_name + " " + t.last_name) + (t.subject ? " (" + esc(t.subject) + ")" : "") + '</option>';
        }).join("");
        document.getElementById("subTeacher").innerHTML = teacherOptions;
        document.getElementById("slotTeacher").innerHTML = teacherOptions;
    }

    // ---- Matières ----

    function renderSubjects(error) {
        const tbody = document.getElementById("classSubjectsBody");
        if (error) { tbody.innerHTML = '<tr><td colspan="6">' + missingScriptHtml(error) + '</td></tr>'; return; }

        if (!classSubjects.length) {
            tbody.innerHTML = '<tr><td colspan="6"><div class="table-empty-state"><i class="fa-solid fa-book"></i>Aucune matière déclarée pour cette classe.</div></td></tr>';
            return;
        }

        tbody.innerHTML = classSubjects.map(function (s) {
            const avg = bulletinWeightedAverage(classGrades.filter(function (g) { return g.subject === s.subject; }));
            return '<tr>' +
                '<td><strong>' + esc(s.subject) + '</strong></td>' +
                '<td>' + esc(teacherName(s.teacher_id) || "—") + '</td>' +
                '<td>' + String(s.coefficient).replace(".", ",") + '</td>' +
                '<td>' + (s.hours_per_week ? String(s.hours_per_week).replace(".", ",") + " h" : "—") + '</td>' +
                '<td>' + (avg === null ? '<span class="muted-cell">Pas de notes</span>' : '<span class="avg-pill ' + (avg >= 12 ? "good" : avg >= 10 ? "mid" : "bad") + '">' + fmt2(avg) + '</span>') + '</td>' +
                '<td><div class="row-actions">' +
                    '<button class="row-action-btn" title="Modifier" data-edit-subject="' + s.id + '"><i class="fa-solid fa-pen"></i></button>' +
                    '<button class="row-action-btn danger" title="Retirer" data-delete-subject="' + s.id + '"><i class="fa-solid fa-trash"></i></button>' +
                '</div></td>' +
            '</tr>';
        }).join("");
    }

    const subjectModal = document.getElementById("subjectModal");

    function openSubjectModal(id) {
        editingSubjectId = id || null;
        const s = id ? classSubjects.find(function (x) { return x.id === id; }) : null;
        document.getElementById("subjectForm").reset();
        document.getElementById("subjectMsg").classList.remove("show");
        document.getElementById("subjectModalTitle").textContent = s ? "Modifier la matière" : "Ajouter une matière";
        document.getElementById("subName").value = s ? s.subject : "";
        document.getElementById("subTeacher").value = s ? (s.teacher_id || "") : "";
        document.getElementById("subCoef").value = s ? s.coefficient : 1;
        document.getElementById("subHours").value = s && s.hours_per_week ? s.hours_per_week : "";
        subjectModal.classList.add("show");
    }

    function closeSubjectModal() { subjectModal.classList.remove("show"); }

    document.getElementById("addSubjectBtn").addEventListener("click", function () { openSubjectModal(null); });
    document.getElementById("closeSubjectModalBtn").addEventListener("click", closeSubjectModal);
    document.getElementById("cancelSubjectBtn").addEventListener("click", closeSubjectModal);
    subjectModal.addEventListener("click", function (e) { if (e.target === subjectModal) closeSubjectModal(); });

    document.getElementById("classSubjectsBody").addEventListener("click", async function (event) {
        const edit = event.target.closest("[data-edit-subject]");
        const del = event.target.closest("[data-delete-subject]");
        if (edit) openSubjectModal(edit.getAttribute("data-edit-subject"));
        if (del) {
            if (!confirm("Retirer cette matière de la classe ? Les notes déjà saisies sont conservées.")) return;
            const { error } = await ecoleProClient.from("class_subjects").delete().eq("id", del.getAttribute("data-delete-subject"));
            if (error) { alert("Erreur : " + error.message); return; }
            loadClassModules(allClasses.find(function (c) { return c.id === selectedClassId; }));
        }
    });

    document.getElementById("subjectForm").addEventListener("submit", async function (event) {
        event.preventDefault();
        const msg = document.getElementById("subjectMsg");
        const payload = {
            school_id: currentSchoolId,
            class_id: selectedClassId,
            subject: document.getElementById("subName").value.trim(),
            teacher_id: document.getElementById("subTeacher").value || null,
            coefficient: parseFloat(document.getElementById("subCoef").value) || 1,
            hours_per_week: parseFloat(document.getElementById("subHours").value) || null
        };
        const { error } = editingSubjectId
            ? await ecoleProClient.from("class_subjects").update(payload).eq("id", editingSubjectId)
            : await ecoleProClient.from("class_subjects").insert(payload);

        if (error) {
            msg.textContent = "Erreur : " + (error.message.includes("duplicate") ? "cette matière existe déjà dans la classe." : error.message);
            msg.className = "settings-msg show error";
            return;
        }
        closeSubjectModal();
        loadClassModules(allClasses.find(function (c) { return c.id === selectedClassId; }));
    });

    // ---- Emploi du temps ----

    function renderSchedule(error) {
        const grid = document.getElementById("scheduleGrid");
        if (error) { grid.style.display = "block"; grid.innerHTML = missingScriptHtml(error); return; }
        grid.style.display = "";

        const colors = ["#4b2fa8", "#17a34a", "#f59e0c", "#3f86d6", "#ef5ba1", "#16b8a6", "#fb7185", "#0ea5e9"];
        const subjectColor = {};
        Array.from(new Set(classSlots.map(function (s) { return s.subject; }))).sort().forEach(function (s, i) { subjectColor[s] = colors[i % colors.length]; });

        grid.innerHTML = [1, 2, 3, 4, 5, 6].map(function (day) {
            const slots = classSlots.filter(function (s) { return s.day_of_week === day; });
            return '<div class="schedule-day"><h5>' + SCHOOL_DAYS[day] + '</h5>' +
                (slots.length ? slots.map(function (s) {
                    const color = subjectColor[s.subject];
                    return '<div class="schedule-slot" style="border-left-color:' + color + ';background:' + color + '14;">' +
                        '<div class="slot-actions">' +
                            '<button type="button" title="Modifier" data-edit-slot="' + s.id + '"><i class="fa-solid fa-pen"></i></button>' +
                            '<button type="button" class="danger" title="Supprimer" data-delete-slot="' + s.id + '"><i class="fa-solid fa-xmark"></i></button>' +
                        '</div>' +
                        '<span class="time">' + s.start_time.slice(0, 5) + ' – ' + s.end_time.slice(0, 5) + '</span>' +
                        '<strong>' + esc(s.subject) + '</strong>' +
                        '<span class="meta">' + esc([teacherName(s.teacher_id), s.room].filter(Boolean).join(" · ") || "—") + '</span>' +
                    '</div>';
                }).join("") : '<div class="schedule-empty-day">Aucun cours</div>') +
            '</div>';
        }).join("");
    }

    const slotModal = document.getElementById("slotModal");

    function openSlotModal(id) {
        editingSlotId = id || null;
        const s = id ? classSlots.find(function (x) { return x.id === id; }) : null;
        const cls = allClasses.find(function (c) { return c.id === selectedClassId; });
        document.getElementById("slotForm").reset();
        document.getElementById("slotMsg").classList.remove("show");
        document.getElementById("slotModalTitle").textContent = s ? "Modifier le cours" : "Ajouter un cours";
        document.getElementById("slotDay").value = s ? s.day_of_week : 1;
        document.getElementById("slotSubject").value = s ? s.subject : "";
        document.getElementById("slotStart").value = s ? s.start_time.slice(0, 5) : "08:00";
        document.getElementById("slotEnd").value = s ? s.end_time.slice(0, 5) : "10:00";
        document.getElementById("slotTeacher").value = s ? (s.teacher_id || "") : "";
        document.getElementById("slotRoom").value = s ? (s.room || "") : (cls && cls.room ? cls.room : "");
        slotModal.classList.add("show");
    }

    function closeSlotModal() { slotModal.classList.remove("show"); }

    document.getElementById("addSlotBtn").addEventListener("click", function () { openSlotModal(null); });
    document.getElementById("closeSlotModalBtn").addEventListener("click", closeSlotModal);
    document.getElementById("cancelSlotBtn").addEventListener("click", closeSlotModal);
    slotModal.addEventListener("click", function (e) { if (e.target === slotModal) closeSlotModal(); });

    // L'enseignant de la matière est proposé automatiquement
    document.getElementById("slotSubject").addEventListener("change", function () {
        const match = classSubjects.find(function (s) { return s.subject === document.getElementById("slotSubject").value.trim(); });
        if (match && match.teacher_id && !document.getElementById("slotTeacher").value) {
            document.getElementById("slotTeacher").value = match.teacher_id;
        }
    });

    document.getElementById("scheduleGrid").addEventListener("click", async function (event) {
        const edit = event.target.closest("[data-edit-slot]");
        const del = event.target.closest("[data-delete-slot]");
        if (edit) openSlotModal(edit.getAttribute("data-edit-slot"));
        if (del) {
            if (!confirm("Supprimer ce cours de l'emploi du temps ?")) return;
            const { error } = await ecoleProClient.from("schedule_slots").delete().eq("id", del.getAttribute("data-delete-slot"));
            if (error) { alert("Erreur : " + error.message); return; }
            loadClassModules(allClasses.find(function (c) { return c.id === selectedClassId; }));
        }
    });

    document.getElementById("slotForm").addEventListener("submit", async function (event) {
        event.preventDefault();
        const msg = document.getElementById("slotMsg");
        const payload = {
            school_id: currentSchoolId,
            class_id: selectedClassId,
            day_of_week: parseInt(document.getElementById("slotDay").value, 10),
            subject: document.getElementById("slotSubject").value.trim(),
            start_time: document.getElementById("slotStart").value,
            end_time: document.getElementById("slotEnd").value,
            teacher_id: document.getElementById("slotTeacher").value || null,
            room: document.getElementById("slotRoom").value.trim() || null
        };

        if (payload.end_time <= payload.start_time) {
            msg.textContent = "L'heure de fin doit être après l'heure de début.";
            msg.className = "settings-msg show error";
            return;
        }

        // Chevauchement avec un autre cours de la même classe
        const overlap = classSlots.find(function (s) {
            return s.id !== editingSlotId && s.day_of_week === payload.day_of_week &&
                s.start_time.slice(0, 5) < payload.end_time && payload.start_time < s.end_time.slice(0, 5);
        });
        if (overlap && !confirm("Ce créneau chevauche « " + overlap.subject + " » (" + overlap.start_time.slice(0, 5) + "–" + overlap.end_time.slice(0, 5) + "). Enregistrer quand même ?")) return;

        // Même enseignant déjà en cours dans une autre classe sur ce créneau
        if (payload.teacher_id) {
            const { data: busy } = await ecoleProClient.from("schedule_slots").select("id, class_id, start_time, end_time")
                .eq("teacher_id", payload.teacher_id).eq("day_of_week", payload.day_of_week)
                .lt("start_time", payload.end_time).gt("end_time", payload.start_time);
            const conflict = (busy || []).find(function (s) { return s.id !== editingSlotId && s.class_id !== selectedClassId; });
            if (conflict) {
                const other = allClasses.find(function (c) { return c.id === conflict.class_id; });
                if (!confirm("Cet enseignant a déjà cours en " + (other ? other.name : "une autre classe") + " sur ce créneau. Enregistrer quand même ?")) return;
            }
        }

        const { error } = editingSlotId
            ? await ecoleProClient.from("schedule_slots").update(payload).eq("id", editingSlotId)
            : await ecoleProClient.from("schedule_slots").insert(payload);

        if (error) {
            msg.textContent = "Erreur : " + error.message;
            msg.className = "settings-msg show error";
            return;
        }
        closeSlotModal();
        loadClassModules(allClasses.find(function (c) { return c.id === selectedClassId; }));
    });

    // ---- Rapport de la classe ----

    function renderClassReport() {
        const cls = allClasses.find(function (c) { return c.id === selectedClassId; });
        if (!cls) return;
        const period = document.getElementById("classReportPeriod").value;
        const grades = classGrades.filter(function (g) { return !period || g.period === period; });

        const subjects = bulletinSubjectAverages(grades);
        document.getElementById("classSubjectAverages").innerHTML = subjects.length
            ? subjects.map(function (s) {
                const pct = s.average / 20 * 100;
                const cls2 = s.average >= 12 ? "" : s.average >= 10 ? " warn" : " bad";
                return '<div class="report-bar-row"><span class="label" title="' + esc(s.subject) + '">' + esc(s.subject) + '</span>' +
                    '<div class="progress-bar' + cls2 + '"><span style="width:' + pct + '%"></span></div>' +
                    '<span class="value">' + fmt2(s.average) + ' /20</span></div>';
            }).join("")
            : '<div class="empty-panel-state"><i class="fa-solid fa-file-lines"></i>Aucune note' + (period ? " pour cette période" : "") + '.</div>';

        const byStudent = {};
        grades.forEach(function (g) { (byStudent[g.student_id] = byStudent[g.student_id] || []).push(g); });
        const ranked = studentsInClass(cls.name).filter(function (s) { return byStudent[s.id]; })
            .map(function (s) { return { id: s.id, student: s, avg: bulletinGeneralAverage(byStudent[s.id]) }; })
            .filter(function (x) { return x.avg !== null; });
        const ranks = bulletinRanks(ranked);
        ranked.sort(function (a, b) { return b.avg - a.avg; });

        document.getElementById("classRanking").innerHTML = ranked.length
            ? ranked.map(function (x) {
                const mention = bulletinMention(x.avg);
                return '<div class="side-list-item"><div><a href="student-detail.html?id=' + x.id + '&tab=notes" style="text-decoration:none;font-weight:600;">' +
                    bulletinFormatRank(ranks[x.id]) + ' · ' + esc(schoolFullName(x.student)) + '</a>' +
                    '<span class="meta">' + esc(mention ? mention.label : "") + '</span></div>' +
                    '<span class="avg-pill ' + (x.avg >= 12 ? "good" : x.avg >= 10 ? "mid" : "bad") + '">' + fmt2(x.avg) + '</span></div>';
            }).join("")
            : '<div class="empty-panel-state"><i class="fa-solid fa-ranking-star"></i>Aucun élève noté' + (period ? " pour cette période" : "") + '.</div>';
    }

    document.getElementById("classReportPeriod").addEventListener("change", renderClassReport);

    /* =========================================
       ONGLETS DU DÉTAIL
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

    document.querySelectorAll("[data-tab-link]").forEach(function (link) {
        link.addEventListener("click", function (e) {
            e.preventDefault();
            document.querySelector('.detail-tab[data-tab="' + link.getAttribute("data-tab-link") + '"]').click();
        });
    });

    /* =========================================
       MODALE CRÉER / MODIFIER
    ========================================= */

    const modal = document.getElementById("classModal");

    function openAddModal() {
        editingClassId = null;
        document.getElementById("classModalTitle").textContent = "Créer une classe";
        document.getElementById("classForm").reset();
        document.getElementById("classMsg").classList.remove("show");
        fillFeesForm(null);
        modal.classList.add("show");
    }

    function openEditModal() {
        const cls = allClasses.find(function (c) { return c.id === selectedClassId; });
        if (!cls) return;
        editingClassId = cls.id;
        document.getElementById("classModalTitle").textContent = "Modifier la classe";
        document.getElementById("cName").value = cls.name;
        document.getElementById("cLevel").value = cls.level || "";
        document.getElementById("cMainTeacher").value = cls.main_teacher_id || "";
        document.getElementById("cRoom").value = cls.room || "";
        document.getElementById("cYear").value = cls.school_year || "";
        document.getElementById("cCapacity").value = cls.capacity || "";
        document.getElementById("cStatus").value = cls.status;
        document.getElementById("classMsg").classList.remove("show");
        fillFeesForm(cls.name);
        modal.classList.add("show");
    }

    function closeModal() { modal.classList.remove("show"); }

    document.getElementById("addClassBtn").addEventListener("click", openAddModal);
    document.getElementById("editClassBtn").addEventListener("click", openEditModal);
    document.getElementById("closeModalBtn").addEventListener("click", closeModal);
    document.getElementById("cancelModalBtn").addEventListener("click", closeModal);
    modal.addEventListener("click", function (e) { if (e.target === modal) closeModal(); });

    document.getElementById("classForm").addEventListener("submit", async function (event) {
        event.preventDefault();
        const submitBtn = document.getElementById("submitClassBtn");
        submitBtn.disabled = true;
        submitBtn.textContent = "Enregistrement...";

        const payload = {
            name: document.getElementById("cName").value.trim(),
            level: document.getElementById("cLevel").value.trim(),
            main_teacher_id: document.getElementById("cMainTeacher").value || null,
            room: document.getElementById("cRoom").value.trim(),
            school_year: document.getElementById("cYear").value.trim(),
            capacity: parseInt(document.getElementById("cCapacity").value, 10) || null,
            status: document.getElementById("cStatus").value
        };

        const oldName = editingClassId ? (allClasses.find(function (c) { return c.id === editingClassId; }) || {}).name : null;
        let error;
        if (editingClassId) {
            ({ error } = await ecoleProClient.from("classes").update(payload).eq("id", editingClassId));
        } else {
            payload.school_id = currentSchoolId;
            ({ error } = await ecoleProClient.from("classes").insert(payload));
        }

        const msg = document.getElementById("classMsg");
        if (error) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = '<i class="fa-solid fa-check"></i> Enregistrer';
            msg.textContent = "Erreur : " + (error.message.includes("duplicate") ? "une classe avec ce nom existe déjà." : error.message);
            msg.className = "settings-msg show error";
            return;
        }

        const feesError = await saveClassFees(payload.name, oldName);

        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fa-solid fa-check"></i> Enregistrer';

        if (feesError) {
            msg.textContent = "Classe enregistrée, mais " + feesError.charAt(0).toLowerCase() + feesError.slice(1);
            msg.className = "settings-msg show error";
            await loadAll();
            return;
        }

        msg.textContent = "Classe enregistrée avec succès.";
        msg.className = "settings-msg show success";
        await loadAll();
        setTimeout(closeModal, 900);
    });

    /* =========================================
       SUPPRESSION
    ========================================= */

    document.getElementById("deleteClassBtn").addEventListener("click", async function () {
        if (!selectedClassId) return;
        if (!confirm("Supprimer définitivement cette classe ? Les élèves et enseignants qui y sont rattachés ne seront pas supprimés.")) return;

        const { error } = await ecoleProClient.from("classes").delete().eq("id", selectedClassId);
        if (error) { alert("Erreur : " + error.message); return; }

        history.replaceState({ ecolepro: true }, "", "classes.html");
        await loadAll();
        showList();
    });

    /* =========================================
       EXPORT CSV
    ========================================= */

    document.getElementById("exportBtn").addEventListener("click", function () {
        if (filteredClasses.length === 0) { alert("Aucune classe à exporter."); return; }
        const headers = ["Nom", "Niveau", "Effectif", "Enseignant principal", "Salle", "Année scolaire", "Statut"];
        const rows = filteredClasses.map(function (c) {
            const teacher = c.teachers ? c.teachers.first_name + " " + c.teachers.last_name : "";
            return [c.name, c.level || "", studentsInClass(c.name).length, teacher, c.room || "", c.school_year || "", c.status]
                .map(function (v) { return '"' + String(v).replace(/"/g, '""') + '"'; }).join(",");
        });
        const csv = [headers.join(","), ...rows].join("\n");
        const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "classes-ecolepro-" + new Date().toISOString().slice(0, 10) + ".csv";
        a.click();
        URL.revokeObjectURL(url);
    });

    /* =========================================
       PASSAGE DE FIN D'ANNÉE
       Pour une classe : chaque élève actif est admis (il passe dans la
       classe choisie), redouble (il reste) ou quitte l'école (statut
       inactif). Proposition selon la moyenne générale de l'année scolaire
       en cours (notes saisies depuis le 1er septembre).
    ========================================= */

    const promotionModal = document.getElementById("promotionModal");
    let promoStudents = [];   // [{ student, avg, decision }]

    function openPromotionModal() {
        const names = schoolSortClassNames(allClasses.filter(function (c) { return c.status === "active"; }).map(function (c) { return c.name; }));
        const options = names.map(function (n) { return '<option value="' + esc(n) + '">' + esc(n) + '</option>'; }).join("");
        document.getElementById("promoFrom").innerHTML = '<option value="">Choisir...</option>' + options;
        document.getElementById("promoTo").innerHTML = '<option value="">Choisir...</option>' + options;
        document.getElementById("promoTableBody").innerHTML = '<tr><td colspan="3"><div class="table-empty-state">Choisissez la classe actuelle.</div></td></tr>';
        document.getElementById("promoSummary").style.display = "none";
        document.getElementById("promoMsg").className = "settings-msg";
        document.getElementById("applyPromotionBtn").disabled = true;
        promoStudents = [];
        promotionModal.classList.add("show");
    }

    function closePromotionModal() { promotionModal.classList.remove("show"); }

    document.getElementById("promotionBtn").addEventListener("click", openPromotionModal);
    document.getElementById("closePromotionBtn").addEventListener("click", closePromotionModal);
    document.getElementById("cancelPromotionBtn").addEventListener("click", closePromotionModal);
    promotionModal.addEventListener("click", function (e) { if (e.target === promotionModal) closePromotionModal(); });

    /** Propose la classe suivante : même suffixe dans le niveau suivant (6ème A -> 5ème A). */
    function suggestNextClass(fromName) {
        const cls = allClasses.find(function (c) { return c.name === fromName; });
        if (!cls || !cls.level) return "";
        const suffix = fromName.replace(cls.level, "").trim();
        const candidates = allClasses.filter(function (c) { return c.level && c.level !== cls.level && c.status === "active"; });
        // Ordre des niveaux usuel (collège / lycée) ; sinon pas de proposition
        const ORDER = ["CI", "CP", "CE1", "CE2", "CM1", "CM2", "6ème", "5ème", "4ème", "3ème", "2nde", "1ère", "Terminale"];
        const idx = ORDER.indexOf(cls.level);
        if (idx === -1 || idx === ORDER.length - 1) return "";
        const nextLevel = ORDER[idx + 1];
        const sameSuffix = candidates.find(function (c) { return c.level === nextLevel && c.name.replace(c.level, "").trim() === suffix; });
        const anyNext = candidates.find(function (c) { return c.level === nextLevel; });
        return sameSuffix ? sameSuffix.name : anyNext ? anyNext.name : "";
    }

    async function loadPromotionStudents() {
        const fromName = document.getElementById("promoFrom").value;
        const tbody = document.getElementById("promoTableBody");
        if (!fromName) { promoStudents = []; renderPromotion(); return; }

        if (!document.getElementById("promoTo").value) {
            document.getElementById("promoTo").value = suggestNextClass(fromName);
        }

        tbody.innerHTML = '<tr><td colspan="3"><div class="table-loading-state"><i class="fa-solid fa-spinner fa-spin"></i> Chargement...</div></td></tr>';

        const students = allStudents.filter(function (s) { return s.class_name === fromName && s.status === "actif"; }).sort(schoolSortByName);
        const range = schoolYearRange(schoolCurrentYear());
        const { data: grades } = await schoolFetchAll(function () {
            return ecoleProClient.from("grades").select("student_id, score, max_score, coefficient, created_at")
                .eq("school_id", currentSchoolId).eq("class_name", fromName)
                .gte("created_at", range.from + "T00:00:00").order("id");
        });

        const byStudent = {};
        (grades || []).forEach(function (g) { (byStudent[g.student_id] = byStudent[g.student_id] || []).push(g); });

        promoStudents = students.map(function (s) {
            const avg = byStudent[s.id] ? bulletinGeneralAverage(byStudent[s.id]) : null;
            return { student: s, avg: avg, decision: avg !== null && avg < 10 ? "redouble" : "admis" };
        });
        renderPromotion();
    }

    function renderPromotion() {
        const tbody = document.getElementById("promoTableBody");
        const fromName = document.getElementById("promoFrom").value;
        const toName = document.getElementById("promoTo").value;
        const summary = document.getElementById("promoSummary");
        const applyBtn = document.getElementById("applyPromotionBtn");

        if (!fromName) {
            tbody.innerHTML = '<tr><td colspan="3"><div class="table-empty-state">Choisissez la classe actuelle.</div></td></tr>';
            summary.style.display = "none";
            applyBtn.disabled = true;
            return;
        }
        if (!promoStudents.length) {
            tbody.innerHTML = '<tr><td colspan="3"><div class="table-empty-state">Aucun élève actif dans cette classe.</div></td></tr>';
            summary.style.display = "none";
            applyBtn.disabled = true;
            return;
        }

        tbody.innerHTML = promoStudents.map(function (x, i) {
            return '<tr><td><strong>' + esc(x.student.last_name + " " + x.student.first_name) + '</strong> <span class="muted-cell">' + esc(x.student.matricule) + '</span></td>' +
                '<td>' + (x.avg === null ? '<span class="muted-cell">Pas de notes</span>' : '<span class="avg-pill ' + (x.avg >= 12 ? "good" : x.avg >= 10 ? "mid" : "bad") + '">' + fmt2(x.avg) + '</span>') + '</td>' +
                '<td><div class="attendance-toggle" data-index="' + i + '">' +
                    [["admis", "Admis"], ["redouble", "Redouble"], ["quitte", "Quitte l'école"]].map(function (d) {
                        return '<button type="button" data-decision="' + d[0] + '" class="' + (x.decision === d[0] ? "on" : "") + '">' + d[1] + '</button>';
                    }).join("") +
                '</div></td></tr>';
        }).join("");

        const admis = promoStudents.filter(function (x) { return x.decision === "admis"; }).length;
        const redouble = promoStudents.filter(function (x) { return x.decision === "redouble"; }).length;
        const quitte = promoStudents.filter(function (x) { return x.decision === "quitte"; }).length;
        const sameClass = toName && toName === fromName;

        summary.style.display = "flex";
        summary.className = "bulletin-gen-status" + ((admis && !toName) || sameClass ? " warn" : "");
        summary.innerHTML = '<i class="fa-solid fa-list-check"></i><span>' +
            '<strong>' + admis + '</strong> admis' + (toName && !sameClass ? " → " + esc(toName) : "") + ' · <strong>' + redouble + '</strong> redoublant' + (redouble > 1 ? "s" : "") + ' (restent en ' + esc(fromName) + ') · <strong>' + quitte + '</strong> départ' + (quitte > 1 ? "s" : "") + ' (élève inactif)' +
            (admis && !toName ? " — choisissez la classe de l'année prochaine." : "") +
            (sameClass ? " — la classe de l'année prochaine doit être différente." : "") + '</span>';

        applyBtn.disabled = !((admis === 0 || (toName && !sameClass)) && (admis + quitte) > 0);
    }

    document.getElementById("promoFrom").addEventListener("change", function () {
        document.getElementById("promoTo").value = "";
        loadPromotionStudents();
    });
    document.getElementById("promoTo").addEventListener("change", renderPromotion);

    document.getElementById("promoTableBody").addEventListener("click", function (event) {
        const btn = event.target.closest("[data-decision]");
        if (!btn) return;
        const i = parseInt(btn.closest("[data-index]").getAttribute("data-index"), 10);
        promoStudents[i].decision = btn.getAttribute("data-decision");
        renderPromotion();
    });

    document.getElementById("applyPromotionBtn").addEventListener("click", async function () {
        const fromName = document.getElementById("promoFrom").value;
        const toName = document.getElementById("promoTo").value;
        const admisIds = promoStudents.filter(function (x) { return x.decision === "admis"; }).map(function (x) { return x.student.id; });
        const quitteIds = promoStudents.filter(function (x) { return x.decision === "quitte"; }).map(function (x) { return x.student.id; });
        const msg = document.getElementById("promoMsg");

        if (!confirm("Confirmer le passage de " + fromName + " ?\n" +
            admisIds.length + " élève(s) passent en " + (toName || "—") + ", " + quitteIds.length + " quittent l'école (deviennent inactifs).\n" +
            "Les notes, bulletins et paiements de l'année restent conservés.")) return;

        const btn = this;
        btn.disabled = true;
        btn.textContent = "Application...";

        let error = null;
        if (admisIds.length) ({ error } = await ecoleProClient.from("students").update({ class_name: toName }).in("id", admisIds));
        if (!error && quitteIds.length) ({ error } = await ecoleProClient.from("students").update({ status: "inactif" }).in("id", quitteIds));

        btn.innerHTML = '<i class="fa-solid fa-check"></i> Appliquer le passage';

        if (error) {
            msg.textContent = "Erreur : " + error.message;
            msg.className = "settings-msg show error";
            btn.disabled = false;
            return;
        }

        msg.textContent = "Passage appliqué : " + admisIds.length + " élève(s) en " + (toName || "—") + ", " + quitteIds.length + " départ(s). Choisissez la classe suivante à traiter.";
        msg.className = "settings-msg show success";
        await loadAll();
        document.getElementById("promoFrom").value = "";
        document.getElementById("promoTo").value = "";
        promoStudents = [];
        renderPromotion();
    });

    /* ---- Lancement : ?id=... rouvre directement la classe ---- */

    await loadAll();
    const initialId = new URLSearchParams(window.location.search).get("id");
    if (initialId) selectClass(initialId, { replace: true });

});
