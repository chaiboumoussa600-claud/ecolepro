/* =========================================================================
   ÉCOLEPRO — notes-quick.js
   Saisie rapide des notes, pensée pour le téléphone : une évaluation, la
   liste des élèves de la classe, un grand champ par élève. Enregistre dans
   la même table que la page Notes (grades), avec la même clé d'unicité :
   reprendre une évaluation existante permet de la compléter / corriger.
========================================================================= */

document.addEventListener("DOMContentLoaded", async function () {

    const esc = schoolEscape;

    const profile = await schoolRequireSession();
    if (!profile) return;
    const schoolId = profile.school_id;

    let students = [];
    let existing = {};      // student_id -> grade
    let selection = null;

    /* =========================================
       CLASSES ET MATIÈRES
    ========================================= */

    const [classesRes, subjectsRes, gradesRes] = await Promise.all([
        ecoleProClient.from("classes").select("id, name").eq("school_id", schoolId).eq("status", "active"),
        ecoleProClient.from("class_subjects").select("class_id, subject").eq("school_id", schoolId),
        ecoleProClient.from("grades").select("class_name, subject").eq("school_id", schoolId).limit(1000)
    ]);

    const classes = (classesRes.data || []).slice().sort(function (a, b) { return a.name.localeCompare(b.name, "fr", { numeric: true }); });
    document.getElementById("qnClass").innerHTML = '<option value="">Choisir...</option>' +
        classes.map(function (c) { return '<option value="' + esc(c.name) + '">' + esc(c.name) + '</option>'; }).join("");

    function refreshSubjects() {
        const className = document.getElementById("qnClass").value;
        const cls = classes.find(function (c) { return c.name === className; });
        const names = new Set();
        (subjectsRes.data || []).forEach(function (s) { if (!cls || s.class_id === cls.id) names.add(s.subject); });
        (gradesRes.data || []).forEach(function (g) { if (!className || g.class_name === className) names.add(g.subject); });
        document.getElementById("qnSubjects").innerHTML = Array.from(names).sort(function (a, b) { return a.localeCompare(b, "fr"); })
            .map(function (n) { return '<option value="' + esc(n) + '"></option>'; }).join("");
    }

    document.getElementById("qnClass").addEventListener("change", refreshSubjects);
    refreshSubjects();

    // Reprend la dernière évaluation saisie sur cet appareil (gain de temps)
    try {
        const last = JSON.parse(localStorage.getItem("ecolepro_quick_notes_last") || "null");
        if (last) {
            ["qnClass", "qnSubject", "qnPeriod", "qnType", "qnCoef"].forEach(function (id) {
                if (last[id] !== undefined) document.getElementById(id).value = last[id];
            });
            refreshSubjects();
        }
    } catch (e) { /* ignore */ }

    /* =========================================
       LISTE DES ÉLÈVES
    ========================================= */

    function setupMsg(text) {
        const el = document.getElementById("qnSetupMsg");
        el.textContent = text;
        el.className = "settings-msg show error";
    }

    document.getElementById("qnLoadBtn").addEventListener("click", async function () {
        const sel = {
            className: document.getElementById("qnClass").value,
            subject: document.getElementById("qnSubject").value.trim(),
            period: document.getElementById("qnPeriod").value,
            type: document.getElementById("qnType").value,
            evalName: document.getElementById("qnEvalName").value.trim(),
            coef: parseFloat(document.getElementById("qnCoef").value) || 1
        };
        if (!sel.className) return setupMsg("Choisissez la classe.");
        if (!sel.subject) return setupMsg("Indiquez la matière.");
        if (!sel.evalName) return setupMsg("Donnez un nom à l'évaluation (ex. Devoir N°1).");
        document.getElementById("qnSetupMsg").className = "settings-msg";

        try {
            localStorage.setItem("ecolepro_quick_notes_last", JSON.stringify({
                qnClass: sel.className, qnSubject: sel.subject, qnPeriod: sel.period, qnType: sel.type, qnCoef: sel.coef
            }));
        } catch (e) { /* ignore */ }

        const [studentsRes, existingRes] = await Promise.all([
            ecoleProClient.from("students").select("id, first_name, last_name, matricule, photo_url")
                .eq("school_id", schoolId).eq("class_name", sel.className).eq("status", "actif"),
            ecoleProClient.from("grades").select("*").eq("school_id", schoolId).eq("class_name", sel.className)
                .eq("subject", sel.subject).eq("period", sel.period).eq("evaluation_type", sel.type).eq("evaluation_name", sel.evalName)
        ]);

        if (studentsRes.error) return setupMsg("Erreur : " + studentsRes.error.message);
        students = (studentsRes.data || []).sort(schoolSortByName);
        if (!students.length) return setupMsg("Aucun élève actif dans cette classe.");

        existing = {};
        (existingRes.data || []).forEach(function (g) { existing[g.student_id] = g; });

        // Évaluation déjà commencée : on garde son coefficient (sinon l'enregistrement
        // modifierait le coefficient des notes déjà saisies)
        const already = existingRes.data && existingRes.data[0];
        if (already && parseFloat(already.coefficient) !== sel.coef) {
            sel.coef = parseFloat(already.coefficient) || 1;
            document.getElementById("qnCoef").value = sel.coef;
        }
        selection = sel;

        document.getElementById("qnContext").textContent = "— " + sel.className + " · " + sel.subject + " · " + sel.evalName + " (" + sel.period + ", coef. " + String(sel.coef).replace(".", ",") + ")";
        document.getElementById("qnSetup").style.display = "none";
        document.getElementById("qnGradesCard").style.display = "block";
        document.getElementById("qnSaveBar").style.display = "flex";
        renderList();
        const first = document.querySelector("#qnList input");
        if (first) first.focus();
    });

    function renderList() {
        document.getElementById("qnList").innerHTML = students.map(function (s, i) {
            const g = existing[s.id];
            return '<div class="qn-row" data-student-id="' + s.id + '">' +
                '<span class="qn-num">' + (i + 1) + '</span>' +
                '<div class="qn-name"><strong>' + esc(s.last_name + " " + s.first_name) + '</strong><span class="muted-cell">' + esc(s.matricule) + '</span></div>' +
                '<input type="number" class="qn-input" min="0" max="20" step="0.25" inputmode="decimal" enterkeyhint="next" placeholder="—" ' +
                    'aria-label="Note de ' + esc(s.first_name + " " + s.last_name) + '" value="' + (g ? parseFloat(g.score) : "") + '">' +
            '</div>';
        }).join("");
        updateCount();
    }

    function updateCount() {
        const inputs = Array.from(document.querySelectorAll("#qnList .qn-input"));
        const filled = inputs.filter(function (i) { return i.value !== ""; }).length;
        document.getElementById("qnCount").textContent = filled + " / " + inputs.length + " notes";
        inputs.forEach(function (i) {
            const v = parseFloat(i.value);
            i.classList.toggle("invalid", i.value !== "" && (isNaN(v) || v < 0 || v > 20));
        });
    }

    document.getElementById("qnList").addEventListener("input", updateCount);

    // Entrée = élève suivant
    document.getElementById("qnList").addEventListener("keydown", function (event) {
        if (event.key !== "Enter") return;
        event.preventDefault();
        const inputs = Array.from(document.querySelectorAll("#qnList .qn-input"));
        const next = inputs[inputs.indexOf(event.target) + 1];
        if (next) { next.focus(); next.select(); } else { document.getElementById("qnSaveBtn").focus(); }
    });

    document.getElementById("qnChangeBtn").addEventListener("click", function () {
        document.getElementById("qnSetup").style.display = "block";
        document.getElementById("qnGradesCard").style.display = "none";
        document.getElementById("qnSaveBar").style.display = "none";
    });

    /* =========================================
       ENREGISTREMENT
    ========================================= */

    document.getElementById("qnSaveBtn").addEventListener("click", async function () {
        const btn = this;
        const rows = Array.from(document.querySelectorAll("#qnList .qn-row"));
        const payload = [];
        const invalid = [];

        rows.forEach(function (row) {
            const input = row.querySelector(".qn-input");
            if (input.value === "") return;
            const score = parseFloat(input.value);
            if (isNaN(score) || score < 0 || score > 20) { invalid.push(row.querySelector("strong").textContent); return; }
            payload.push({
                school_id: schoolId,
                student_id: row.getAttribute("data-student-id"),
                class_name: selection.className,
                subject: selection.subject,
                period: selection.period,
                evaluation_type: selection.type,
                evaluation_name: selection.evalName,
                score: score,
                max_score: 20,
                coefficient: selection.coef
            });
        });

        if (invalid.length) { alert("Note invalide (0 à 20) pour : " + invalid.join(", ")); return; }
        if (!payload.length) { alert("Aucune note saisie."); return; }

        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Enregistrement...';

        const { data, error } = await ecoleProClient.from("grades")
            .upsert(payload, { onConflict: "student_id,subject,period,evaluation_type,evaluation_name" })
            .select();

        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Enregistrer';

        if (error) { alert("Erreur : " + error.message); return; }

        (data || []).forEach(function (g) { existing[g.student_id] = g; });
        document.getElementById("qnCount").textContent = payload.length + " note(s) enregistrée(s) ✓";
    });

});
