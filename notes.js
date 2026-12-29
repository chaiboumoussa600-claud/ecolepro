/* =========================================================================
   ÉCOLEPRO — notes.js
   Page Notes : une barre « Évaluation » (classe, matière, période, type,
   nom, coefficient), puis trois onglets :
     - Saisie       : feuille de notes de la classe, enregistrée en une fois
     - Évaluations  : toutes les évaluations, avec avancement et moyenne
     - Synthèse     : moyennes par matière pour une classe
   Calculs (notes ramenées sur 20, moyennes pondérées) : bulletin-utils.js.
========================================================================= */

document.addEventListener("DOMContentLoaded", async function () {

    const esc = schoolEscape;

    let currentSchoolId = null;
    let allClasses = [];
    let allStudents = [];
    let allGrades = [];
    let classSubjects = [];
    let evaluations = [];        // évaluations regroupées (voir buildEvaluations)
    let current = null;          // évaluation ouverte : { className, subject, period, type, evalName, coef }
    let entryRows = [];          // [{ student, grade, original }]
    let dirty = false;

    const profile = await schoolRequireSession();
    if (!profile) return;
    currentSchoolId = profile.school_id;

    /* =========================================
       OUTILS
    ========================================= */

    function fmt(n) {
        return n === null || n === undefined || isNaN(n) ? "—" : (Math.round(n * 100) / 100).toString().replace(".", ",");
    }

    function avgClass(v) {
        return v >= 12 ? "good" : v >= 10 ? "mid" : "bad";
    }

    const APPRECIATIONS = [
        { min: 16, label: "Excellent", cls: "excellent" },
        { min: 14, label: "Très bien", cls: "tres-bien" },
        { min: 12, label: "Bien", cls: "bien" },
        { min: 10, label: "Assez bien", cls: "assez-bien" },
        { min: 8, label: "Passable", cls: "passable" },
        { min: 0, label: "Insuffisant", cls: "insuffisant" }
    ];

    function appreciation(score) {
        return APPRECIATIONS.find(function (a) { return score >= a.min; }) || APPRECIATIONS[APPRECIATIONS.length - 1];
    }

    function evalKey(g) {
        return [g.class_name, g.subject, g.period, g.evaluation_type, g.evaluation_name].join("|");
    }

    function sameEval(g, sel) {
        return g.class_name === sel.className && g.subject === sel.subject && g.period === sel.period &&
            g.evaluation_type === sel.type && g.evaluation_name === sel.evalName;
    }

    function activeStudentsOf(className) {
        return allStudents.filter(function (s) { return s.class_name === className && s.status === "actif"; }).sort(schoolSortByName);
    }

    /* =========================================
       CHARGEMENT
    ========================================= */

    async function loadAll() {
        const [classesRes, studentsRes, gradesRes, subjectsRes] = await Promise.all([
            ecoleProClient.from("classes").select("id, name, status").eq("school_id", currentSchoolId),
            schoolFetchAll(function () { return ecoleProClient.from("students").select("id, first_name, last_name, matricule, class_name, status, photo_url").eq("school_id", currentSchoolId).order("id"); }),
            schoolFetchAll(function () { return ecoleProClient.from("grades").select("*").eq("school_id", currentSchoolId).order("id"); }),
            ecoleProClient.from("class_subjects").select("class_id, subject").eq("school_id", currentSchoolId)
        ]);

        schoolShowLoadErrors([
            { res: gradesRes, label: "notes", script: "06_ecolepro_grades_schema.sql" },
            { res: studentsRes, label: "élèves", script: "03_ecolepro_students_schema.sql" }
        ]);

        allClasses = (classesRes.data || []).filter(function (c) { return c.status !== "inactive"; });
        allStudents = studentsRes.data || [];
        allGrades = gradesRes.data || [];
        classSubjects = subjectsRes.data || [];

        populateClassSelects();
        refreshSubjectList();
        refreshAll();
    }

    function classNames() {
        const names = new Set(allClasses.map(function (c) { return c.name; }));
        allGrades.forEach(function (g) { names.add(g.class_name); });
        return schoolSortClassNames(Array.from(names));
    }

    function populateClassSelects() {
        const options = classNames().map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join("");
        [["selClass", "Choisir..."], ["evalFilterClass", "Toutes les classes"], ["synthClass", "Choisir une classe..."]].forEach(function (pair) {
            const el = document.getElementById(pair[0]);
            const value = el.value;
            el.innerHTML = '<option value="">' + pair[1] + '</option>' + options;
            el.value = value;
        });
        // Synthèse : par défaut, la dernière classe notée (sinon la première)
        const synth = document.getElementById("synthClass");
        if (!synth.value && classNames().length) {
            const latest = allGrades.slice().sort(function (a, b) { return (b.created_at || "").localeCompare(a.created_at || ""); })[0];
            synth.value = latest ? latest.class_name : classNames()[0];
        }
    }

    /** Matières proposées pour la classe choisie (matières de la classe + déjà notées). */
    function refreshSubjectList() {
        const className = document.getElementById("selClass").value;
        const cls = allClasses.find(function (c) { return c.name === className; });
        const names = new Set();
        classSubjects.forEach(function (s) { if (!cls || s.class_id === cls.id) names.add(s.subject); });
        allGrades.forEach(function (g) { if (!className || g.class_name === className) names.add(g.subject); });
        document.getElementById("subjectList").innerHTML = Array.from(names).sort(function (a, b) { return a.localeCompare(b, "fr"); })
            .map(function (n) { return '<option value="' + esc(n) + '"></option>'; }).join("");
        refreshEvalNameList();
    }

    /** Noms d'évaluations déjà utilisés pour cette classe / matière / période / type. */
    function refreshEvalNameList() {
        const sel = readSelection();
        const names = new Set();
        allGrades.forEach(function (g) {
            if (g.class_name === sel.className && g.subject === sel.subject && g.period === sel.period && g.evaluation_type === sel.type) names.add(g.evaluation_name);
        });
        document.getElementById("evalNameList").innerHTML = Array.from(names).sort()
            .map(function (n) { return '<option value="' + esc(n) + '"></option>'; }).join("");
    }

    document.getElementById("selClass").addEventListener("change", refreshSubjectList);
    ["selSubject", "selPeriod", "selType"].forEach(function (id) {
        document.getElementById(id).addEventListener("change", refreshEvalNameList);
    });

    /* =========================================
       ÉVALUATIONS (regroupement des notes)
    ========================================= */

    function buildEvaluations() {
        const map = {};
        allGrades.forEach(function (g) {
            const key = evalKey(g);
            if (!map[key]) {
                map[key] = { key: key, className: g.class_name, subject: g.subject, period: g.period, type: g.evaluation_type, evalName: g.evaluation_name, coef: parseFloat(g.coefficient) || 1, grades: [], date: g.created_at };
            }
            map[key].grades.push(g);
            const d = g.updated_at || g.created_at;
            if (d && d > map[key].date) map[key].date = d;
        });
        evaluations = Object.keys(map).map(function (k) {
            const e = map[k];
            e.size = activeStudentsOf(e.className).length;
            e.average = e.grades.length ? e.grades.reduce(function (s, g) { return s + bulletinScoreOn20(g); }, 0) / e.grades.length : null;
            return e;
        }).sort(function (a, b) { return (b.date || "").localeCompare(a.date || ""); });
    }

    function refreshAll() {
        buildEvaluations();
        computeGlobalStats();
        renderRecent();
        renderEvaluations();
        renderSynthesis();
    }

    function computeGlobalStats() {
        const total = allGrades.length;
        document.getElementById("statTotal").textContent = total.toLocaleString("fr-FR");
        document.getElementById("statEvals").textContent = evaluations.length + " évaluation" + (evaluations.length > 1 ? "s" : "");
        document.getElementById("evalCount").textContent = evaluations.length;

        if (!total) {
            ["statAverage", "statBest", "statBelow"].forEach(function (id) { document.getElementById(id).textContent = "—"; });
            document.getElementById("statBestWhere").textContent = "";
            document.getElementById("statBelowPct").textContent = "";
            return;
        }

        const on20 = allGrades.map(bulletinScoreOn20);
        document.getElementById("statAverage").textContent = fmt(on20.reduce(function (s, v) { return s + v; }, 0) / total) + " /20";

        const byClass = {};
        allGrades.forEach(function (g) { (byClass[g.class_name] = byClass[g.class_name] || []).push(g); });
        let best = null;
        Object.keys(byClass).forEach(function (c) {
            const avg = bulletinWeightedAverage(byClass[c]);
            if (avg !== null && (!best || avg > best.avg)) best = { name: c, avg: avg };
        });
        document.getElementById("statBest").textContent = best ? best.name : "—";
        document.getElementById("statBestWhere").textContent = best ? "Moyenne " + fmt(best.avg) + " /20" : "";

        const below = on20.filter(function (v) { return v < 10; }).length;
        document.getElementById("statBelow").textContent = below.toLocaleString("fr-FR");
        document.getElementById("statBelowPct").textContent = Math.round(below / total * 100) + "% des notes";
    }

    function progressHtml(done, size) {
        const pct = size ? Math.min(100, done / size * 100) : 0;
        const cls = pct >= 100 ? "" : pct >= 50 ? " warn" : " bad";
        return '<div class="notes-progress"><div class="progress-bar' + cls + '"><span style="width:' + pct + '%"></span></div><span>' + done + '/' + size + '</span></div>';
    }

    function renderRecent() {
        const box = document.getElementById("recentEvals");
        const recent = evaluations.slice(0, 6);
        box.innerHTML = recent.length
            ? recent.map(function (e) {
                return '<button type="button" class="notes-recent-card" data-key="' + esc(e.key) + '">' +
                    '<div class="notes-recent-top"><strong>' + esc(e.evalName) + '</strong>' +
                        (e.average === null ? "" : '<span class="avg-pill ' + avgClass(e.average) + '">' + fmt(e.average) + '</span>') + '</div>' +
                    '<span class="notes-recent-meta">' + esc(e.subject) + ' · ' + esc(e.className) + '</span>' +
                    '<span class="notes-recent-meta">' + esc(e.period) + ' · ' + esc(e.type) + ' · coef. ' + fmt(e.coef) + '</span>' +
                    progressHtml(e.grades.length, e.size) +
                '</button>';
            }).join("")
            : '<div class="empty-panel-state"><i class="fa-solid fa-clipboard"></i>Aucune évaluation pour l\'instant : créez la première avec la barre ci-dessus.</div>';
    }

    function openByKey(key) {
        const e = evaluations.find(function (x) { return x.key === key; });
        if (!e) return;
        document.getElementById("selClass").value = e.className;
        refreshSubjectList();
        document.getElementById("selSubject").value = e.subject;
        document.getElementById("selPeriod").value = e.period;
        document.getElementById("selType").value = e.type;
        document.getElementById("selEvalName").value = e.evalName;
        document.getElementById("selCoef").value = e.coef;
        openEvaluation();
    }

    document.getElementById("recentEvals").addEventListener("click", function (event) {
        const card = event.target.closest("[data-key]");
        if (card) openByKey(card.getAttribute("data-key"));
    });

    /* =========================================
       SAISIE D'UNE ÉVALUATION
    ========================================= */

    function readSelection() {
        return {
            className: document.getElementById("selClass").value,
            subject: document.getElementById("selSubject").value.trim(),
            period: document.getElementById("selPeriod").value,
            type: document.getElementById("selType").value,
            evalName: document.getElementById("selEvalName").value.trim(),
            coef: parseFloat(document.getElementById("selCoef").value) || 1
        };
    }

    function openEvaluation() {
        const sel = readSelection();
        if (!sel.className || !sel.subject || !sel.evalName) {
            alert("Choisissez la classe et la matière, et donnez un nom à l'évaluation (ex. Devoir N°1).");
            return;
        }
        if (dirty && !confirm("Les notes en cours ne sont pas enregistrées. Ouvrir une autre évaluation quand même ?")) return;

        // Évaluation existante : on reprend son coefficient
        const existing = allGrades.filter(function (g) { return sameEval(g, sel); });
        if (existing.length) {
            sel.coef = parseFloat(existing[0].coefficient) || 1;
            document.getElementById("selCoef").value = sel.coef;
        }

        current = sel;
        entryRows = activeStudentsOf(sel.className).map(function (s) {
            const grade = existing.find(function (g) { return g.student_id === s.id; }) || null;
            return { student: s, grade: grade, original: grade ? String(parseFloat(grade.score)) : "" };
        });
        // Élèves notés mais plus actifs / changés de classe : on les garde visibles
        existing.forEach(function (g) {
            if (!entryRows.some(function (r) { return r.student.id === g.student_id; })) {
                const s = allStudents.find(function (x) { return x.id === g.student_id; });
                if (s) entryRows.push({ student: s, grade: g, original: String(parseFloat(g.score)), outside: true });
            }
        });

        document.querySelector('.detail-tab[data-tab="entry"]').click();
        renderEntry();
        setDirty(false);
        const first = document.querySelector("#entryList .notes-input");
        if (first) first.focus();
    }

    document.getElementById("showGradesBtn").addEventListener("click", openEvaluation);
    document.getElementById("selEvalName").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); openEvaluation(); } });

    document.getElementById("closeSheetBtn").addEventListener("click", function () {
        if (dirty && !confirm("Les notes en cours ne sont pas enregistrées. Fermer quand même ?")) return;
        current = null;
        setDirty(false);
        document.getElementById("entryOpen").style.display = "none";
        document.getElementById("entryEmptyState").style.display = "";
    });

    function renderEntry() {
        document.getElementById("entryEmptyState").style.display = "none";
        document.getElementById("entryOpen").style.display = "";

        document.getElementById("sheetTitle").textContent = current.evalName + " — " + current.subject;
        document.getElementById("sheetMeta").textContent = current.className + " · " + current.period + " · " + current.type + " · coefficient " + fmt(current.coef);

        const list = document.getElementById("entryList");
        if (!entryRows.length) {
            list.innerHTML = '<div class="empty-panel-state"><i class="fa-solid fa-user-graduate"></i>Aucun élève actif dans cette classe.</div>';
            updateEntryStats();
            return;
        }

        list.innerHTML = entryRows.map(function (r, i) {
            const s = r.student;
            return '<div class="notes-row' + (r.outside ? " outside" : "") + '" data-index="' + i + '">' +
                '<span class="notes-num">' + (i + 1) + '</span>' +
                (s.photo_url ? '<img src="' + esc(s.photo_url) + '" alt="" class="student-avatar-sm" style="object-fit:cover;">' : '<div class="student-avatar-sm">' + schoolInitials(s.first_name, s.last_name) + '</div>') +
                '<div class="notes-name"><strong>' + esc(s.last_name + " " + s.first_name) + '</strong><span>' + esc(s.matricule) + (r.outside ? " · n'est plus dans la classe" : "") + '</span></div>' +
                '<input type="number" class="notes-input" min="0" max="20" step="0.25" inputmode="decimal" placeholder="—" value="' + esc(r.original) + '" aria-label="Note de ' + esc(s.first_name + " " + s.last_name) + '">' +
                '<span class="notes-appr" data-appr></span>' +
                '<button type="button" class="notes-clear" title="Effacer la note" data-clear><i class="fa-solid fa-xmark"></i></button>' +
            '</div>';
        }).join("");

        list.querySelectorAll(".notes-row").forEach(function (row) { refreshRow(row); });
        updateEntryStats();
    }

    function refreshRow(row) {
        const input = row.querySelector(".notes-input");
        const r = entryRows[parseInt(row.getAttribute("data-index"), 10)];
        const v = parseFloat(input.value);
        const invalid = input.value !== "" && (isNaN(v) || v < 0 || v > 20);
        input.classList.toggle("invalid", invalid);
        row.classList.toggle("changed", input.value !== r.original);
        const appr = row.querySelector("[data-appr]");
        if (input.value === "" || invalid) {
            appr.innerHTML = invalid ? '<span class="notes-error">0 à 20</span>' : "";
        } else {
            const a = appreciation(v);
            appr.innerHTML = '<span class="appreciation-badge ' + a.cls + '">' + a.label + '</span>';
        }
    }

    function setDirty(value) {
        dirty = value;
        document.getElementById("dirtyBadge").style.display = value ? "" : "none";
    }

    document.getElementById("entryList").addEventListener("input", function (event) {
        const row = event.target.closest(".notes-row");
        if (!row) return;
        refreshRow(row);
        setDirty(Array.from(document.querySelectorAll("#entryList .notes-row")).some(function (rw) {
            return rw.querySelector(".notes-input").value !== entryRows[parseInt(rw.getAttribute("data-index"), 10)].original;
        }));
        updateEntryStats();
    });

    document.getElementById("entryList").addEventListener("keydown", function (event) {
        if (event.key !== "Enter" || !event.target.classList.contains("notes-input")) return;
        event.preventDefault();
        const inputs = Array.from(document.querySelectorAll("#entryList .notes-input"));
        const next = inputs[inputs.indexOf(event.target) + 1];
        if (next) { next.focus(); next.select(); } else { document.getElementById("saveAllBtn").focus(); }
    });

    document.getElementById("entryList").addEventListener("click", function (event) {
        if (!event.target.closest("[data-clear]")) return;
        const row = event.target.closest(".notes-row");
        const input = row.querySelector(".notes-input");
        input.value = "";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.focus();
    });

    /** Statistiques en direct, d'après les notes affichées (enregistrées ou non). */
    function updateEntryStats() {
        const values = Array.from(document.querySelectorAll("#entryList .notes-input"))
            .map(function (i) { return i.value === "" ? NaN : parseFloat(i.value); })
            .filter(function (v) { return !isNaN(v) && v >= 0 && v <= 20; });
        const size = entryRows.length;

        document.getElementById("entryCount").textContent = values.length + " / " + size + " élève" + (size > 1 ? "s" : "") + " noté" + (values.length > 1 ? "s" : "");

        const avg = values.length ? values.reduce(function (s, v) { return s + v; }, 0) / values.length : null;
        const avgEl = document.getElementById("evalAverage");
        avgEl.textContent = fmt(avg);
        avgEl.className = avg === null ? "" : "avg-" + avgClass(avg);
        document.getElementById("evalMax").textContent = values.length ? fmt(Math.max.apply(null, values)) : "—";
        document.getElementById("evalMin").textContent = values.length ? fmt(Math.min.apply(null, values)) : "—";
        document.getElementById("evalPass").textContent = values.length ? Math.round(values.filter(function (v) { return v >= 10; }).length / values.length * 100) + "%" : "—";

        const counts = APPRECIATIONS.map(function (a) { return { a: a, n: 0 }; });
        values.forEach(function (v) { counts.find(function (c) { return c.a === appreciation(v); }).n++; });
        const maxN = Math.max.apply(null, counts.map(function (c) { return c.n; }).concat([1]));
        document.getElementById("evalDistribution").innerHTML = counts.map(function (c) {
            return '<div class="notes-dist-row"><span class="notes-dist-label">' + c.a.label + '</span>' +
                '<div class="notes-dist-track"><span class="notes-dist-bar ' + c.a.cls + '" style="width:' + (c.n / maxN * 100) + '%"></span></div>' +
                '<span class="notes-dist-count">' + c.n + '</span></div>';
        }).join("");
    }

    /* =========================================
       ENREGISTREMENT (toute la feuille)
    ========================================= */

    document.getElementById("saveAllBtn").addEventListener("click", async function () {
        if (!current) return;
        const btn = this;
        const rows = Array.from(document.querySelectorAll("#entryList .notes-row"));
        const upserts = [];
        const deletes = [];
        const invalid = [];

        rows.forEach(function (row) {
            const r = entryRows[parseInt(row.getAttribute("data-index"), 10)];
            const value = row.querySelector(".notes-input").value;
            if (value === "") {
                if (r.grade) deletes.push(r.grade.id);
                return;
            }
            const score = parseFloat(value);
            if (isNaN(score) || score < 0 || score > 20) { invalid.push(r.student.first_name + " " + r.student.last_name); return; }
            upserts.push({
                school_id: currentSchoolId,
                student_id: r.student.id,
                class_name: current.className,
                subject: current.subject,
                period: current.period,
                evaluation_type: current.type,
                evaluation_name: current.evalName,
                score: score,
                max_score: 20,
                coefficient: current.coef
            });
        });

        if (invalid.length) { alert("Note invalide (0 à 20) pour : " + invalid.join(", ")); return; }
        if (!upserts.length && !deletes.length) { alert("Aucune note à enregistrer."); return; }
        if (deletes.length && !confirm(deletes.length + " note(s) effacée(s) seront supprimée(s). Continuer ?")) return;

        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Enregistrement...';

        let error = null;
        if (upserts.length) {
            const res = await ecoleProClient.from("grades")
                .upsert(upserts, { onConflict: "student_id,subject,period,evaluation_type,evaluation_name" })
                .select();
            error = res.error;
            if (!error) {
                (res.data || []).forEach(function (g) {
                    const i = allGrades.findIndex(function (x) { return x.id === g.id; });
                    if (i === -1) allGrades.push(g); else allGrades[i] = g;
                });
            }
        }
        if (!error && deletes.length) {
            ({ error } = await ecoleProClient.from("grades").delete().in("id", deletes));
            if (!error) allGrades = allGrades.filter(function (g) { return deletes.indexOf(g.id) === -1; });
        }

        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Enregistrer les notes';

        if (error) { alert("Erreur : " + error.message); return; }

        // La feuille reflète maintenant ce qui est en base
        entryRows.forEach(function (r) {
            r.grade = allGrades.find(function (g) { return g.student_id === r.student.id && sameEval(g, current); }) || null;
            r.original = r.grade ? String(parseFloat(r.grade.score)) : "";
        });
        setDirty(false);
        document.querySelectorAll("#entryList .notes-row").forEach(function (row) { row.classList.remove("changed"); });
        refreshAll();
        refreshEvalNameList();

        btn.classList.add("saved");
        btn.innerHTML = '<i class="fa-solid fa-check"></i> Enregistré';
        setTimeout(function () {
            btn.classList.remove("saved");
            btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Enregistrer les notes';
        }, 1600);
    });

    // Notes non enregistrées : prévenir avant de quitter la page
    window.addEventListener("beforeunload", function (event) {
        if (dirty) { event.preventDefault(); event.returnValue = ""; }
    });
    window.addEventListener("ecolepro:beforenavigate", function (event) {
        if (dirty && !confirm("Les notes en cours ne sont pas enregistrées. Quitter la page quand même ?")) event.preventDefault();
    });

    /* =========================================
       ONGLET ÉVALUATIONS
    ========================================= */

    function renderEvaluations() {
        const search = document.getElementById("evalSearch").value.trim().toLowerCase();
        const cls = document.getElementById("evalFilterClass").value;
        const period = document.getElementById("evalFilterPeriod").value;

        const list = evaluations.filter(function (e) {
            return (!cls || e.className === cls) && (!period || e.period === period) &&
                (!search || (e.evalName + " " + e.subject + " " + e.type).toLowerCase().includes(search));
        });

        document.getElementById("evalTableBody").innerHTML = list.length
            ? list.map(function (e) {
                return '<tr>' +
                    '<td><strong>' + esc(e.evalName) + '</strong><div class="muted-cell">' + esc(e.subject) + ' · ' + esc(e.type) + '</div></td>' +
                    '<td>' + esc(e.className) + '</td>' +
                    '<td>' + esc(e.period) + '</td>' +
                    '<td>' + fmt(e.coef) + '</td>' +
                    '<td style="min-width:150px;">' + progressHtml(e.grades.length, e.size) + '</td>' +
                    '<td>' + (e.average === null ? "—" : '<span class="avg-pill ' + avgClass(e.average) + '">' + fmt(e.average) + '</span>') + '</td>' +
                    '<td class="muted-cell">' + (e.date ? new Date(e.date).toLocaleDateString("fr-FR") : "—") + '</td>' +
                    '<td><button class="btn-outline notes-open-btn" data-key="' + esc(e.key) + '"><i class="fa-solid fa-pen"></i> Ouvrir</button></td>' +
                '</tr>';
            }).join("")
            : '<tr><td colspan="8"><div class="table-empty-state"><i class="fa-solid fa-list-check"></i>' +
                (evaluations.length ? "Aucune évaluation ne correspond à ces critères." : "Aucune évaluation pour l'instant.") + '</div></td></tr>';
    }

    document.getElementById("evalTableBody").addEventListener("click", function (event) {
        const btn = event.target.closest("[data-key]");
        if (btn) openByKey(btn.getAttribute("data-key"));
    });
    document.getElementById("evalSearch").addEventListener("input", renderEvaluations);
    ["evalFilterClass", "evalFilterPeriod"].forEach(function (id) {
        document.getElementById(id).addEventListener("change", renderEvaluations);
    });

    /* =========================================
       ONGLET SYNTHÈSE PAR MATIÈRE
    ========================================= */

    function renderSynthesis() {
        const className = document.getElementById("synthClass").value;
        const period = document.getElementById("synthPeriod").value;
        const tbody = document.getElementById("synthesisTableBody");

        if (!className) {
            tbody.innerHTML = '<tr><td colspan="7"><div class="table-empty-state"><i class="fa-solid fa-chart-simple"></i>Choisissez une classe.</div></td></tr>';
            return;
        }

        const grades = allGrades.filter(function (g) { return g.class_name === className && (!period || g.period === period); });
        if (!grades.length) {
            tbody.innerHTML = '<tr><td colspan="7"><div class="table-empty-state"><i class="fa-solid fa-chart-simple"></i>Aucune note pour ' + esc(className) + (period ? " (" + esc(period) + ")" : "") + '.</div></td></tr>';
            return;
        }

        const bySubject = {};
        grades.forEach(function (g) { (bySubject[g.subject] = bySubject[g.subject] || []).push(g); });

        tbody.innerHTML = Object.keys(bySubject).sort(function (a, b) { return a.localeCompare(b, "fr"); }).map(function (subject) {
            const list = bySubject[subject];
            const on20 = list.map(bulletinScoreOn20);
            const avg = bulletinWeightedAverage(list);
            const evalsCount = new Set(list.map(evalKey)).size;
            const below = on20.filter(function (v) { return v < 10; }).length;
            return '<tr>' +
                '<td><strong>' + esc(subject) + '</strong></td>' +
                '<td>' + evalsCount + '</td>' +
                '<td>' + list.length + '</td>' +
                '<td><div class="notes-avg-bar"><div class="progress-bar' + (avg >= 12 ? "" : avg >= 10 ? " warn" : " bad") + '"><span style="width:' + (avg / 20 * 100) + '%"></span></div>' +
                    '<span class="avg-pill ' + avgClass(avg) + '">' + fmt(avg) + '</span></div></td>' +
                '<td>' + fmt(Math.max.apply(null, on20)) + '</td>' +
                '<td>' + fmt(Math.min.apply(null, on20)) + '</td>' +
                '<td>' + (below ? '<span class="status-pill absent">' + below + '</span>' : '<span class="muted-cell">0</span>') + '</td>' +
            '</tr>';
        }).join("");
    }

    ["synthClass", "synthPeriod"].forEach(function (id) {
        document.getElementById(id).addEventListener("change", renderSynthesis);
    });

    /* =========================================
       ONGLETS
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

    /* =========================================
       EXPORT CSV
    ========================================= */

    document.getElementById("exportBtn").addEventListener("click", function () {
        if (!allGrades.length) { alert("Aucune note à exporter."); return; }
        schoolDownloadCsv(
            "notes-ecolepro-" + schoolTodayIso() + ".csv",
            ["Classe", "Matière", "Période", "Type", "Évaluation", "Matricule", "Élève", "Note", "Sur", "Coefficient"],
            allGrades.map(function (g) {
                const s = allStudents.find(function (x) { return x.id === g.student_id; });
                return [g.class_name, g.subject, g.period, g.evaluation_type, g.evaluation_name, s ? s.matricule : "",
                    s ? s.last_name + " " + s.first_name : "—", g.score, g.max_score, g.coefficient];
            })
        );
    });

    loadAll();

});
