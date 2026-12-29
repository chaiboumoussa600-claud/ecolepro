/* =========================================================================
   ÉCOLEPRO — liste.js
   « Liste de classe » : la liste numérotée des élèves d'une classe, comme
   le cahier de l'enseignant, avec deux modes :
     - Appel : présent / absent / retard (+ justifié, motif) pour une date
     - Notes : une note sur 20 par élève pour une évaluation
   Pensée pour le téléphone et installable (PWA : manifest.webmanifest +
   sw.js). Hors connexion :
     - les classes, élèves et notes déjà chargés restent sur l'appareil ;
     - un enregistrement fait sans réseau est mis en attente et envoyé
       automatiquement au retour de la connexion.
   Mêmes tables que les pages Présences et Notes (attendance, grades).
========================================================================= */

(function () {

    const esc = schoolEscape;

    /* =========================================
       ÉTAT
    ========================================= */

    let profile = null;
    let schoolId = null;
    let classes = [];
    let students = [];
    let classGrades = [];          // notes de la classe choisie
    let subjects = [];             // matières proposées pour la classe
    let mode = "call";
    let className = "";
    let rows = [];                 // [{ student, call: {...}, callOriginal, grade, gradeOriginal }]
    let evaluation = null;         // évaluation ouverte en mode Notes
    let reasonIndex = null;        // ligne dont on édite le motif

    const $ = function (id) { return document.getElementById(id); };

    function client() {
        try { return ecoleProClient; } catch (e) { return null; }   // Supabase non chargé (hors connexion)
    }

    function isNetworkError(error) {
        return !navigator.onLine || /failed to fetch|networkerror|network request failed|load failed|fetch/i.test(String(error && error.message || error || ""));
    }

    /* =========================================
       MÉMOIRE LOCALE (hors connexion)
    ========================================= */

    function cacheKey() { return "ecolepro_liste_cache_" + (schoolId || "?"); }
    function queueKey() { return "ecolepro_liste_queue_" + (schoolId || "?"); }

    function readJson(key, fallback) {
        try { const v = JSON.parse(localStorage.getItem(key) || "null"); return v === null ? fallback : v; } catch (e) { return fallback; }
    }

    function writeJson(key, value) {
        try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* stockage plein ou indisponible */ }
    }

    function readCache() { return readJson(cacheKey(), { classes: [], students: [], grades: {}, subjects: {} }); }

    function saveCache(patch) {
        const cache = readCache();
        Object.keys(patch).forEach(function (k) { cache[k] = patch[k]; });
        cache.savedAt = new Date().toISOString();
        writeJson(cacheKey(), cache);
    }

    /* ---- File d'attente des enregistrements ---- */

    function readQueue() { return readJson(queueKey(), []); }

    function writeQueue(queue) {
        writeJson(queueKey(), queue);
        renderSync();
    }

    function enqueue(item) {
        // Un seul enregistrement en attente par appel (classe + date) ou par évaluation : le dernier remplace
        const queue = readQueue().filter(function (q) { return q.id !== item.id; });
        queue.push(item);
        writeQueue(queue);
    }

    let flushing = false;

    async function flushQueue() {
        const db = client();
        const queue = readQueue();
        if (!db || !queue.length || flushing || !navigator.onLine) return;
        flushing = true;
        renderSync();
        const remaining = [];
        let sent = 0;

        for (const item of queue) {
            try {
                let error = null;
                if (item.kind === "attendance") {
                    ({ error } = await db.from("attendance").upsert(item.rows, { onConflict: "student_id,date" }));
                } else {
                    if (item.rows.length) ({ error } = await db.from("grades").upsert(item.rows, { onConflict: "student_id,subject,period,evaluation_type,evaluation_name" }));
                    if (!error && item.deletes && item.deletes.length) ({ error } = await db.from("grades").delete().in("id", item.deletes));
                }
                if (error) remaining.push(item); else sent++;
            } catch (e) {
                remaining.push(item);
            }
        }

        flushing = false;
        writeQueue(remaining);
        if (sent) {
            showBanner("success", sent + " enregistrement(s) en attente envoyé(s).");
            if (className) loadClassGrades(className).then(function () { if (mode === "grades" && evaluation) openEvaluation(true); });
        }
    }

    function renderSync() {
        const badge = $("syncBadge");
        const pending = readQueue().length;
        let icon, text, cls;
        if (flushing) { icon = "fa-rotate fa-spin"; text = "Envoi..."; cls = "busy"; }
        else if (pending) { icon = "fa-cloud-arrow-up"; text = pending + " en attente"; cls = "pending"; }
        else if (!navigator.onLine) { icon = "fa-wifi"; text = "Hors ligne"; cls = "offline"; }
        else { icon = "fa-circle-check"; text = "À jour"; cls = "ok"; }
        badge.className = "roster-sync " + cls;
        badge.innerHTML = '<i class="fa-solid ' + icon + '"></i><span>' + text + '</span>';
        badge.title = pending ? "Touchez pour envoyer maintenant" : "État de la synchronisation";
    }

    $("syncBadge").addEventListener("click", function () { flushQueue(); });
    window.addEventListener("online", function () { renderSync(); flushQueue(); });
    window.addEventListener("offline", renderSync);

    /* =========================================
       MESSAGES
    ========================================= */

    let bannerTimer = null;

    function showBanner(kind, html, sticky) {
        const el = $("rosterBanner");
        el.className = "roster-banner " + kind;
        el.innerHTML = '<i class="fa-solid ' + (kind === "success" ? "fa-circle-check" : kind === "warn" ? "fa-triangle-exclamation" : "fa-circle-info") + '"></i><span>' + html + '</span>';
        el.style.display = "flex";
        clearTimeout(bannerTimer);
        if (!sticky) bannerTimer = setTimeout(function () { el.style.display = "none"; }, 4500);
    }

    /* =========================================
       SESSION (tolère l'absence de réseau)
    ========================================= */

    async function start() {
        const db = client();
        let session = null;
        if (db) {
            try { session = (await db.auth.getSession()).data.session; } catch (e) { session = null; }
        }

        const cachedProfile = readJson("ecolepro_liste_profile", null);

        if (!session && (navigator.onLine && db || !cachedProfile)) {
            window.location.href = "login.html?next=liste.html";
            return;
        }

        if (session && db) {
            try {
                const { data, error } = await db.from("profiles").select("id, school_id, full_name, schools(name)").eq("id", session.user.id).single();
                if (error) throw error;
                profile = data;
                writeJson("ecolepro_liste_profile", data);
            } catch (e) {
                if (!cachedProfile || cachedProfile.id !== session.user.id) {
                    if (!isNetworkError(e)) { window.location.href = "login.html?next=liste.html"; return; }
                }
                profile = cachedProfile;
            }
        } else {
            profile = cachedProfile;   // hors connexion, sans session lisible : mode lecture + file d'attente
        }

        if (!profile) { window.location.href = "login.html?next=liste.html"; return; }
        schoolId = profile.school_id;
        $("rosterSchool").textContent = profile.schools && profile.schools.name ? profile.schools.name : "ÉcolePro";

        renderSync();
        await loadBase();
        flushQueue();
    }

    /* =========================================
       CLASSES ET ÉLÈVES
    ========================================= */

    async function loadBase() {
        const db = client();
        let fromCache = false;

        try {
            if (!db) throw new Error("offline");
            const [classesRes, studentsRes] = await Promise.all([
                db.from("classes").select("id, name, status").eq("school_id", schoolId),
                schoolFetchAll(function () {
                    return db.from("students").select("id, first_name, last_name, matricule, class_name, status, photo_url, sex").eq("school_id", schoolId).order("id");
                })
            ]);
            if (classesRes.error) throw classesRes.error;
            if (studentsRes.error) throw studentsRes.error;
            classes = (classesRes.data || []).filter(function (c) { return c.status !== "inactive"; });
            students = (studentsRes.data || []).filter(function (s) { return s.status === "actif"; });
            saveCache({ classes: classes, students: students });
        } catch (e) {
            const cache = readCache();
            classes = cache.classes || [];
            students = cache.students || [];
            fromCache = true;
        }

        const names = schoolSortClassNames(Array.from(new Set(classes.map(function (c) { return c.name; }))));
        $("classSelect").innerHTML = '<option value="">Choisir une classe...</option>' +
            names.map(function (n) { return '<option value="' + esc(n) + '">' + esc(n) + '</option>'; }).join("");

        if (fromCache) {
            const savedAt = readCache().savedAt;
            showBanner("warn", names.length
                ? "Hors connexion : liste enregistrée sur cet appareil" + (savedAt ? " le " + new Date(savedAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : "") + "."
                : "Hors connexion et aucune liste enregistrée sur cet appareil. Ouvrez l'application une première fois avec Internet.", true);
        }

        // Classe / mode : depuis l'adresse, sinon les derniers utilisés sur cet appareil
        const params = new URLSearchParams(window.location.search);
        const last = readJson("ecolepro_liste_last", {});
        const wantedClass = params.get("class") || last.className || "";
        const wantedMode = params.get("mode") || last.mode || "call";
        if (names.indexOf(wantedClass) !== -1) $("classSelect").value = wantedClass;
        setMode(wantedMode === "grades" ? "grades" : "call", true);
        if ($("classSelect").value) await selectClass($("classSelect").value);
    }

    async function loadClassGrades(name) {
        const db = client();
        const cache = readCache();
        try {
            if (!db) throw new Error("offline");
            const cls = classes.find(function (c) { return c.name === name; });
            const [gradesRes, subjectsRes] = await Promise.all([
                schoolFetchAll(function () { return db.from("grades").select("*").eq("school_id", schoolId).eq("class_name", name).order("id"); }),
                cls ? db.from("class_subjects").select("subject").eq("class_id", cls.id) : Promise.resolve({ data: [] })
            ]);
            if (gradesRes.error) throw gradesRes.error;
            classGrades = gradesRes.data || [];
            subjects = (subjectsRes.data || []).map(function (s) { return s.subject; });
            cache.grades = cache.grades || {};
            cache.subjects = cache.subjects || {};
            cache.grades[name] = classGrades;
            cache.subjects[name] = subjects;
            saveCache({ grades: cache.grades, subjects: cache.subjects });
        } catch (e) {
            classGrades = (cache.grades && cache.grades[name]) || [];
            subjects = (cache.subjects && cache.subjects[name]) || [];
        }

        const names = new Set(subjects);
        classGrades.forEach(function (g) { names.add(g.subject); });
        $("subjectList").innerHTML = Array.from(names).sort(function (a, b) { return a.localeCompare(b, "fr"); })
            .map(function (n) { return '<option value="' + esc(n) + '"></option>'; }).join("");
        refreshEvalList();
    }

    function refreshEvalList() {
        const subject = $("gradeSubject").value.trim();
        const period = $("gradePeriod").value;
        const type = $("gradeType").value;
        const names = new Set();
        classGrades.forEach(function (g) {
            if (g.subject === subject && g.period === period && g.evaluation_type === type) names.add(g.evaluation_name);
        });
        $("evalList").innerHTML = Array.from(names).sort().map(function (n) { return '<option value="' + esc(n) + '"></option>'; }).join("");
    }

    ["gradeSubject", "gradePeriod", "gradeType"].forEach(function (id) { $(id).addEventListener("change", refreshEvalList); });

    async function selectClass(name) {
        className = name;
        writeJson("ecolepro_liste_last", { className: name, mode: mode });
        evaluation = null;
        rows = students.filter(function (s) { return s.class_name === name; }).sort(schoolSortByName).map(function (s) {
            return { student: s, call: { status: "present", justified: false, reason: "" }, callOriginal: null, grade: "", gradeOriginal: "" };
        });

        if (!name) { renderList(); return; }

        await loadClassGrades(name);
        if (mode === "call") await loadCall(); else renderList();
    }

    $("classSelect").addEventListener("change", function () {
        if (isDirty() && !confirm("Les changements en cours ne sont pas enregistrés. Changer de classe quand même ?")) {
            this.value = className;
            return;
        }
        selectClass(this.value);
    });

    /* =========================================
       MODES
    ========================================= */

    function setMode(newMode, silent) {
        mode = newMode;
        document.querySelectorAll(".roster-mode").forEach(function (b) { b.classList.toggle("active", b.getAttribute("data-mode") === mode); });
        document.querySelectorAll(".roster-settings").forEach(function (p) { p.hidden = p.getAttribute("data-for") !== mode; });
        if (!silent) writeJson("ecolepro_liste_last", { className: className, mode: mode });
    }

    document.querySelectorAll(".roster-mode").forEach(function (btn) {
        btn.addEventListener("click", async function () {
            const target = btn.getAttribute("data-mode");
            if (target === mode) return;
            if (isDirty() && !confirm("Les changements en cours ne sont pas enregistrés. Changer de mode quand même ?")) return;
            setMode(target);
            if (!className) { renderList(); return; }
            if (mode === "call") await loadCall();
            else if (evaluation) openEvaluation(true);
            else renderList();
        });
    });

    /* =========================================
       APPEL
    ========================================= */

    $("callDate").value = schoolTodayIso();
    $("callDate").max = schoolTodayIso();

    $("callDate").addEventListener("change", function () {
        if (isDirty() && !confirm("L'appel en cours n'est pas enregistré. Changer de date quand même ?")) return;
        loadCall();
    });

    async function loadCall() {
        const date = $("callDate").value;
        const db = client();
        let existing = [];
        let offline = false;

        if (rows.length) {
            try {
                if (!db) throw new Error("offline");
                const { data, error } = await db.from("attendance").select("student_id, status, justified, reason")
                    .eq("school_id", schoolId).eq("date", date)
                    .in("student_id", rows.map(function (r) { return r.student.id; }));
                if (error) throw error;
                existing = data || [];
            } catch (e) {
                offline = true;
            }
        }

        // Un appel en attente d'envoi (plus récent) a priorité
        const pending = readQueue().find(function (q) { return q.id === "call|" + className + "|" + date; });
        const source = pending ? pending.rows : existing;

        rows.forEach(function (r) {
            const rec = source.find(function (a) { return a.student_id === r.student.id; });
            r.call = rec ? { status: rec.status, justified: !!rec.justified, reason: rec.reason || "" } : { status: "present", justified: false, reason: "" };
            r.callOriginal = JSON.stringify(r.call);
        });

        if (offline && rows.length) showBanner("warn", "Hors connexion : faites l'appel normalement, il sera envoyé au retour du réseau.");
        else if ((existing.length || pending) && rows.length) showBanner("info", "L'appel du " + schoolFormatDate(date) + " a déjà été fait : vous pouvez le corriger.");

        renderList();
    }

    $("allPresentBtn").addEventListener("click", function () {
        rows.forEach(function (r) { r.call = { status: "present", justified: false, reason: "" }; });
        renderList();
    });

    /* =========================================
       NOTES
    ========================================= */

    function readEvaluation() {
        return {
            subject: $("gradeSubject").value.trim(),
            period: $("gradePeriod").value,
            type: $("gradeType").value,
            evalName: $("gradeEvalName").value.trim(),
            coef: parseFloat($("gradeCoef").value) || 1
        };
    }

    function gradeOf(studentId, ev) {
        return classGrades.find(function (g) {
            return g.student_id === studentId && g.subject === ev.subject && g.period === ev.period &&
                g.evaluation_type === ev.type && g.evaluation_name === ev.evalName;
        }) || null;
    }

    function openEvaluation(keep) {
        const ev = keep && evaluation ? evaluation : readEvaluation();
        if (!className) { showBanner("warn", "Choisissez d'abord la classe."); return; }
        if (!ev.subject || !ev.evalName) { showBanner("warn", "Indiquez la matière et le nom de l'évaluation (ex. Devoir N°1)."); return; }

        // Évaluation déjà commencée : on garde son coefficient
        const already = classGrades.find(function (g) {
            return g.subject === ev.subject && g.period === ev.period && g.evaluation_type === ev.type && g.evaluation_name === ev.evalName;
        });
        if (already) { ev.coef = parseFloat(already.coefficient) || 1; $("gradeCoef").value = ev.coef; }
        evaluation = ev;

        const pending = readQueue().find(function (q) { return q.id === "grades|" + className + "|" + [ev.subject, ev.period, ev.type, ev.evalName].join("|"); });

        rows.forEach(function (r) {
            const g = gradeOf(r.student.id, ev);
            const p = pending && pending.rows.find(function (x) { return x.student_id === r.student.id; });
            r.gradeRecord = g;
            r.gradeOriginal = g ? String(parseFloat(g.score)) : "";
            r.grade = p ? String(p.score) : (pending && g && pending.deletes && pending.deletes.indexOf(g.id) !== -1 ? "" : r.gradeOriginal);
            if (pending) r.gradeOriginal = r.grade;   // déjà « enregistré » (en attente)
        });

        renderList();
        const first = document.querySelector(".roster-grade-input");
        if (first) first.focus();
    }

    $("openEvalBtn").addEventListener("click", function () {
        if (isDirty() && !confirm("Les notes en cours ne sont pas enregistrées. Ouvrir une autre évaluation quand même ?")) return;
        openEvaluation(false);
    });
    $("gradeEvalName").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); $("openEvalBtn").click(); } });

    function appreciation(v) {
        if (v >= 16) return { label: "Excellent", cls: "excellent" };
        if (v >= 14) return { label: "Très bien", cls: "tres-bien" };
        if (v >= 12) return { label: "Bien", cls: "bien" };
        if (v >= 10) return { label: "Assez bien", cls: "assez-bien" };
        if (v >= 8) return { label: "Passable", cls: "passable" };
        return { label: "Insuffisant", cls: "insuffisant" };
    }

    /* =========================================
       AFFICHAGE DE LA LISTE
    ========================================= */

    function renderList() {
        const list = $("rosterList");
        const search = $("searchInput").value.trim().toLowerCase();
        const head = $("sheetHead");

        if (!className) {
            head.style.display = "none";
            $("rosterBottom").style.display = "none";
            list.innerHTML = '<li class="roster-empty"><i class="fa-solid fa-users"></i><strong>Choisissez une classe</strong><span>La liste des élèves s\'affichera ici, pour faire l\'appel ou saisir les notes.</span></li>';
            return;
        }

        if (!rows.length) {
            head.style.display = "none";
            $("rosterBottom").style.display = "none";
            list.innerHTML = '<li class="roster-empty"><i class="fa-solid fa-user-slash"></i><strong>Aucun élève actif</strong><span>Cette classe ne contient aucun élève actif.</span></li>';
            return;
        }

        if (mode === "grades" && !evaluation) {
            head.style.display = "none";
            $("rosterBottom").style.display = "none";
            list.innerHTML = '<li class="roster-empty"><i class="fa-solid fa-pen-to-square"></i><strong>Choisissez l\'évaluation</strong><span>Matière, période, type et nom ci-dessus, puis « Ouvrir ». Les ' + rows.length + ' élèves de ' + esc(className) + ' s\'afficheront avec un champ de note.</span></li>';
            return;
        }

        head.style.display = "flex";
        $("rosterBottom").style.display = "flex";
        $("sheetTitle").textContent = mode === "call" ? "Appel — " + className : evaluation.evalName + " — " + evaluation.subject;
        $("sheetMeta").textContent = mode === "call"
            ? (function (d) { return d.charAt(0).toUpperCase() + d.slice(1); })(new Date($("callDate").value + "T00:00:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })) + " · " + rows.length + " élèves"
            : className + " · " + evaluation.period + " · " + evaluation.type + " · coef. " + String(evaluation.coef).replace(".", ",");

        list.innerHTML = rows.map(function (r, i) {
            const s = r.student;
            const hidden = search && (s.first_name + " " + s.last_name + " " + s.matricule).toLowerCase().indexOf(search) === -1;
            const avatar = s.photo_url
                ? '<img class="roster-avatar" src="' + esc(s.photo_url) + '" alt="">'
                : '<span class="roster-avatar">' + schoolInitials(s.first_name, s.last_name) + '</span>';
            const name = '<div class="roster-name"><strong>' + esc((s.last_name || "").toUpperCase()) + ' <span>' + esc(s.first_name) + '</span></strong><small>' + esc(s.matricule) + '</small></div>';

            let control;
            if (mode === "call") {
                const st = r.call.status;
                control = '<div class="roster-call">' +
                    ['present', 'absent', 'retard'].map(function (k) {
                        const letter = k === "present" ? "P" : k === "absent" ? "A" : "R";
                        const label = k === "present" ? "Présent" : k === "absent" ? "Absent" : "Retard";
                        return '<button type="button" class="roster-call-btn ' + k + (st === k ? " on" : "") + '" data-call="' + k + '" aria-pressed="' + (st === k) + '" aria-label="' + label + '" title="' + label + '">' + letter + '</button>';
                    }).join("") +
                    (st !== "present"
                        ? '<button type="button" class="roster-justify' + (r.call.justified ? " on" : "") + '" data-reason title="Justification / motif">' +
                            '<i class="fa-solid ' + (r.call.justified ? "fa-file-circle-check" : "fa-file-circle-question") + '"></i></button>'
                        : '<span class="roster-justify-spacer"></span>') +
                '</div>';
            } else {
                const v = parseFloat(r.grade);
                const valid = r.grade !== "" && !isNaN(v) && v >= 0 && v <= 20;
                const invalid = r.grade !== "" && !valid;
                control = '<div class="roster-grade">' +
                    '<span class="roster-appr">' + (valid ? '<span class="appreciation-badge ' + appreciation(v).cls + '">' + appreciation(v).label + '</span>' : invalid ? '<span class="notes-error">0 à 20</span>' : "") + '</span>' +
                    '<input type="number" class="roster-grade-input' + (invalid ? " invalid" : "") + '" min="0" max="20" step="0.25" inputmode="decimal" enterkeyhint="next" placeholder="—" value="' + esc(r.grade) + '" aria-label="Note de ' + esc(s.first_name + " " + s.last_name) + '">' +
                '</div>';
            }

            const changed = mode === "call" ? JSON.stringify(r.call) !== r.callOriginal : r.grade !== r.gradeOriginal;
            const reasonLine = mode === "call" && r.call.status !== "present" && (r.call.reason || r.call.justified)
                ? '<div class="roster-reason">' + (r.call.justified ? '<i class="fa-solid fa-check"></i> Justifié' : "Non justifié") + (r.call.reason ? " · " + esc(r.call.reason) : "") + '</div>'
                : "";

            return '<li class="roster-row ' + (mode === "call" ? "st-" + r.call.status : "") + (changed ? " changed" : "") + '" data-index="' + i + '"' + (hidden ? " hidden" : "") + '>' +
                '<span class="roster-num">' + (i + 1) + '</span>' + avatar +
                '<div class="roster-who">' + name + reasonLine + '</div>' +
                control +
            '</li>';
        }).join("");

        renderCounts();
    }

    function renderCounts() {
        const box = $("rosterCounts");
        if (mode === "call") {
            const c = { present: 0, absent: 0, retard: 0 };
            rows.forEach(function (r) { c[r.call.status]++; });
            box.innerHTML = '<span class="cnt present"><b>' + c.present + '</b> présents</span>' +
                '<span class="cnt absent"><b>' + c.absent + '</b> absents</span>' +
                '<span class="cnt retard"><b>' + c.retard + '</b> retards</span>';
        } else {
            const values = rows.map(function (r) { return parseFloat(r.grade); }).filter(function (v, i) { return rows[i].grade !== "" && !isNaN(v) && v >= 0 && v <= 20; });
            const avg = values.length ? values.reduce(function (s, v) { return s + v; }, 0) / values.length : null;
            box.innerHTML = '<span class="cnt"><b>' + values.length + '</b>/' + rows.length + ' notés</span>' +
                (avg === null ? "" : '<span class="cnt"><b>' + (Math.round(avg * 100) / 100).toString().replace(".", ",") + '</b> de moyenne</span>');
        }
        const dirty = isDirty();
        $("saveBtn").classList.toggle("pulse", dirty);
    }

    $("searchInput").addEventListener("input", function () {
        const search = this.value.trim().toLowerCase();
        document.querySelectorAll(".roster-row").forEach(function (li) {
            const s = rows[parseInt(li.getAttribute("data-index"), 10)].student;
            li.hidden = !!search && (s.first_name + " " + s.last_name + " " + s.matricule).toLowerCase().indexOf(search) === -1;
        });
    });

    /* ---- Interactions dans la liste ---- */

    $("rosterList").addEventListener("click", function (event) {
        const li = event.target.closest(".roster-row");
        if (!li) return;
        const r = rows[parseInt(li.getAttribute("data-index"), 10)];

        const callBtn = event.target.closest("[data-call]");
        if (callBtn) {
            const status = callBtn.getAttribute("data-call");
            r.call.status = status;
            if (status === "present") { r.call.justified = false; r.call.reason = ""; }
            if (navigator.vibrate) navigator.vibrate(12);
            renderList();
            return;
        }
        if (event.target.closest("[data-reason]")) openReason(parseInt(li.getAttribute("data-index"), 10));
    });

    $("rosterList").addEventListener("input", function (event) {
        if (!event.target.classList.contains("roster-grade-input")) return;
        const li = event.target.closest(".roster-row");
        const r = rows[parseInt(li.getAttribute("data-index"), 10)];
        r.grade = event.target.value;
        const v = parseFloat(r.grade);
        const valid = r.grade !== "" && !isNaN(v) && v >= 0 && v <= 20;
        event.target.classList.toggle("invalid", r.grade !== "" && !valid);
        li.querySelector(".roster-appr").innerHTML = valid
            ? '<span class="appreciation-badge ' + appreciation(v).cls + '">' + appreciation(v).label + '</span>'
            : (r.grade !== "" ? '<span class="notes-error">0 à 20</span>' : "");
        li.classList.toggle("changed", r.grade !== r.gradeOriginal);
        renderCounts();
    });

    $("rosterList").addEventListener("keydown", function (event) {
        if (event.key !== "Enter" || !event.target.classList.contains("roster-grade-input")) return;
        event.preventDefault();
        const inputs = Array.from(document.querySelectorAll(".roster-row:not([hidden]) .roster-grade-input"));
        const next = inputs[inputs.indexOf(event.target) + 1];
        if (next) { next.focus(); next.select(); } else { event.target.blur(); $("saveBtn").focus(); }
    });

    /* ---- Motif d'absence / de retard ---- */

    function openReason(index) {
        reasonIndex = index;
        const r = rows[index];
        $("reasonTitle").textContent = (r.call.status === "absent" ? "Absence" : "Retard") + " — " + r.student.first_name + " " + r.student.last_name;
        $("reasonJustified").checked = !!r.call.justified;
        $("reasonText").value = r.call.reason || "";
        $("reasonModal").classList.add("show");
    }

    function closeReason() { $("reasonModal").classList.remove("show"); reasonIndex = null; }

    $("reasonOkBtn").addEventListener("click", function () {
        if (reasonIndex === null) return;
        rows[reasonIndex].call.justified = $("reasonJustified").checked;
        rows[reasonIndex].call.reason = $("reasonText").value.trim();
        closeReason();
        renderList();
    });
    ["reasonCloseBtn", "reasonCancelBtn"].forEach(function (id) { $(id).addEventListener("click", closeReason); });
    $("reasonModal").addEventListener("click", function (e) { if (e.target === $("reasonModal")) closeReason(); });

    /* =========================================
       ENREGISTREMENT
    ========================================= */

    function isDirty() {
        if (!className || !rows.length) return false;
        if (mode === "call") return rows.some(function (r) { return r.callOriginal !== null && JSON.stringify(r.call) !== r.callOriginal; });
        return !!evaluation && rows.some(function (r) { return r.grade !== r.gradeOriginal; });
    }

    $("saveBtn").addEventListener("click", async function () {
        if (mode === "call") await saveCall(); else await saveGrades();
    });

    async function send(item, okMessage) {
        const db = client();
        const btn = $("saveBtn");
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Enregistrement...';

        let error = null;
        if (!db || !navigator.onLine) {
            error = { offline: true };
        } else {
            try {
                if (item.kind === "attendance") {
                    ({ error } = await db.from("attendance").upsert(item.rows, { onConflict: "student_id,date" }));
                } else {
                    if (item.rows.length) ({ error } = await db.from("grades").upsert(item.rows, { onConflict: "student_id,subject,period,evaluation_type,evaluation_name" }));
                    if (!error && item.deletes.length) ({ error } = await db.from("grades").delete().in("id", item.deletes));
                }
            } catch (e) {
                error = { message: String(e && e.message || e), offline: true };
            }
        }

        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Enregistrer';

        if (error && (error.offline || isNetworkError(error))) {
            enqueue(item);
            showBanner("warn", "Pas de connexion : enregistré sur cet appareil, envoi automatique au retour du réseau.");
            return true;
        }
        if (error) {
            showBanner("warn", "Erreur : " + esc(error.message));
            return false;
        }
        showBanner("success", okMessage);
        return true;
    }

    async function saveCall() {
        const date = $("callDate").value;
        const item = {
            id: "call|" + className + "|" + date,
            kind: "attendance",
            label: "Appel " + className + " du " + schoolFormatDate(date),
            queuedAt: new Date().toISOString(),
            rows: rows.map(function (r) {
                return {
                    school_id: schoolId,
                    student_id: r.student.id,
                    class_name: className,
                    date: date,
                    status: r.call.status,
                    justified: r.call.status !== "present" && !!r.call.justified,
                    reason: r.call.status !== "present" ? (r.call.reason || null) : null
                };
            })
        };
        if (await send(item, "Appel du " + schoolFormatDate(date) + " enregistré.")) {
            rows.forEach(function (r) { r.callOriginal = JSON.stringify(r.call); });
            renderList();
        }
    }

    async function saveGrades() {
        if (!evaluation) return;
        const invalid = rows.filter(function (r) { const v = parseFloat(r.grade); return r.grade !== "" && (isNaN(v) || v < 0 || v > 20); });
        if (invalid.length) { showBanner("warn", "Note invalide (0 à 20) pour : " + invalid.map(function (r) { return esc(r.student.first_name + " " + r.student.last_name); }).join(", ")); return; }

        const deletes = rows.filter(function (r) { return r.grade === "" && r.gradeRecord; }).map(function (r) { return r.gradeRecord.id; });
        if (deletes.length && !confirm(deletes.length + " note(s) effacée(s) seront supprimée(s). Continuer ?")) return;

        const item = {
            id: "grades|" + className + "|" + [evaluation.subject, evaluation.period, evaluation.type, evaluation.evalName].join("|"),
            kind: "grades",
            label: evaluation.evalName + " (" + evaluation.subject + ", " + className + ")",
            queuedAt: new Date().toISOString(),
            deletes: deletes,
            rows: rows.filter(function (r) { return r.grade !== ""; }).map(function (r) {
                return {
                    school_id: schoolId,
                    student_id: r.student.id,
                    class_name: className,
                    subject: evaluation.subject,
                    period: evaluation.period,
                    evaluation_type: evaluation.type,
                    evaluation_name: evaluation.evalName,
                    score: parseFloat(r.grade),
                    max_score: 20,
                    coefficient: evaluation.coef
                };
            })
        };
        if (!item.rows.length && !deletes.length) { showBanner("info", "Aucune note à enregistrer."); return; }

        if (await send(item, item.rows.length + " note(s) enregistrée(s).")) {
            rows.forEach(function (r) { r.gradeOriginal = r.grade; });
            if (navigator.onLine) await loadClassGrades(className);
            rows.forEach(function (r) { r.gradeRecord = gradeOf(r.student.id, evaluation); });
            renderList();
        }
    }

    window.addEventListener("beforeunload", function (event) {
        if (isDirty()) { event.preventDefault(); event.returnValue = ""; }
    });

    /* =========================================
       APPLICATION INSTALLABLE (PWA)
    ========================================= */

    let installPrompt = null;

    window.addEventListener("beforeinstallprompt", function (event) {
        event.preventDefault();
        installPrompt = event;
        $("installBtn").style.display = "";
    });

    $("installBtn").addEventListener("click", async function () {
        if (!installPrompt) return;
        installPrompt.prompt();
        await installPrompt.userChoice;
        installPrompt = null;
        $("installBtn").style.display = "none";
    });

    window.addEventListener("appinstalled", function () {
        $("installBtn").style.display = "none";
        showBanner("success", "Application installée : retrouvez « ÉcolePro » sur l'écran d'accueil.");
    });

    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
        navigator.serviceWorker.register("sw.js").catch(function () { /* hors ligne non disponible, l'application marche quand même */ });
    }

    /* =========================================
       LANCEMENT
    ========================================= */

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();

})();
