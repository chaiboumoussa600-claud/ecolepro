/* =========================================================================
   ÉCOLEPRO — bulletin-print.js
   Deux modes :
     ?id=...                          -> un seul bulletin
     ?class=...&period=...&year=...   -> tous les bulletins d'une classe,
                                         un par page A4
   Calculs (moyennes, appréciations, mentions) : voir bulletin-utils.js
========================================================================= */

document.addEventListener("DOMContentLoaded", async function () {

    const params = new URLSearchParams(window.location.search);
    const cardId = params.get("id");
    const classParam = params.get("class");
    const periodParam = params.get("period");
    const yearParam = params.get("year");
    const esc = bulletinEscape;

    document.getElementById("backLink").href = "bulletins.html";

    if (!cardId && !(classParam && periodParam)) { window.location.href = "bulletins.html"; return; }

    const { data: sessionData } = await ecoleProClient.auth.getSession();
    if (!sessionData.session) { window.location.href = "login.html"; return; }

    function fail(message) {
        document.getElementById("bLoading").innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> ' + esc(message);
    }

    /* ---------- Bulletins à afficher ---------- */

    let query = ecoleProClient
        .from("report_cards")
        .select("*, students(*), schools(name, city, phone)");

    if (cardId) {
        query = query.eq("id", cardId);
    } else {
        query = query.eq("class_name", classParam).eq("period", periodParam);
        if (yearParam) query = query.eq("school_year", yearParam);
    }

    const { data: cards, error } = await query;

    if (error) { fail("Erreur de chargement : " + error.message); return; }
    if (!cards || !cards.length) { fail(cardId ? "Bulletin introuvable." : "Aucun bulletin généré pour cette classe et cette période."); return; }

    cards.sort(function (a, b) {
        const na = a.students.last_name + " " + a.students.first_name;
        const nb = b.students.last_name + " " + b.students.first_name;
        return na.localeCompare(nb, "fr");
    });

    /* ---------- Notes détaillées (toute la classe en une fois, par pages de 1000) ---------- */

    const first = cards[0];
    let grades = [];
    for (let from = 0; ; from += 1000) {
        let gq = ecoleProClient.from("grades").select("*")
            .eq("class_name", first.class_name)
            .eq("period", first.period);
        if (cardId) gq = gq.eq("student_id", first.student_id);
        const { data, error: gErr } = await gq.order("id").range(from, from + 999);
        if (gErr || !data) break;
        grades = grades.concat(data);
        if (data.length < 1000) break;
    }

    const gradesByStudent = {};
    grades.forEach(function (g) {
        (gradesByStudent[g.student_id] = gradesByStudent[g.student_id] || []).push(g);
    });

    /* ---------- Rendu : un document par bulletin, à partir du modèle HTML ---------- */

    const template = document.getElementById("bulletinDoc");
    const container = template.parentNode;

    // Modèle personnalisé de l'école (Paramètres > Modèle de bulletin).
    // Requête séparée et erreur ignorée : si le script SQL 11 n'a pas
    // encore été exécuté, on garde simplement le bulletin par défaut.
    const { data: tpl } = await ecoleProClient
        .from("schools")
        .select("bulletin_template")
        .eq("id", first.school_id)
        .maybeSingle();
    const customTemplate = tpl && tpl.bulletin_template;

    if (customTemplate) {
        // Le modèle occupe toute la page A4 : pas de marges d'impression
        document.body.classList.add("bulletin-custom");
        const pageStyle = document.createElement("style");
        pageStyle.textContent = "@media print { @page { size: A4 portrait; margin: 0; } }";
        document.head.appendChild(pageStyle);
    }

    cards.forEach(function (card) {
        if (customTemplate) {
            // Modèle affiché dans une iframe sandbox (voir bulletin-template.js)
            const frame = ecoleProCreateBulletinFrame();
            frame.srcdoc = ecoleProRenderBulletinTemplate(customTemplate, card, gradesByStudent[card.student_id] || []);
            container.appendChild(frame);
            return;
        }
        const doc = template.cloneNode(true);
        fillBulletin(doc, card, gradesByStudent[card.student_id] || []);
        // Les id du modèle ne doivent pas être dupliqués dans la page
        doc.removeAttribute("id");
        doc.querySelectorAll("[id]").forEach(function (el) { el.removeAttribute("id"); });
        container.appendChild(doc);
    });
    template.remove();

    if (cardId) {
        const s = first.students;
        document.title = "Bulletin " + s.last_name + " " + s.first_name + " - " + first.period;
    } else {
        document.title = "Bulletins " + classParam + " - " + periodParam + (yearParam ? " " + yearParam : "");
        document.getElementById("bBatchInfo").textContent =
            cards.length + " bulletin" + (cards.length > 1 ? "s" : "") + " · " + classParam + " · " + periodParam + (yearParam ? " " + yearParam : "");
        document.getElementById("bBatchInfo").style.display = "inline-flex";
    }

    document.getElementById("bLoading").style.display = "none";
    document.getElementById("bContent").style.display = "block";

    document.getElementById("printBtn").addEventListener("click", function () {
        window.print();
    });

    /* ---------- Remplissage d'un bulletin ---------- */

    function fillBulletin(doc, card, studentGrades) {
        const student = card.students;
        const school = card.schools;
        const generalAverage = card.general_average !== null ? parseFloat(card.general_average) : null;
        const $ = function (id) { return doc.querySelector("#" + id); };

        $("bSchoolName").textContent = school ? school.name : "École";
        $("bSchoolMeta").textContent = school ? [school.city, school.phone].filter(Boolean).join(" · ") : "";
        $("bPeriodYear").textContent = card.period + (card.school_year ? " — " + card.school_year : "");

        $("bStudentName").textContent = student.last_name.toUpperCase() + " " + student.first_name;
        $("bMatricule").textContent = student.matricule;
        $("bClassName").textContent = card.class_name;
        $("bBirthDate").textContent = student.birth_date
            ? new Date(student.birth_date).toLocaleDateString("fr-FR") : "—";

        $("bAverage").textContent = generalAverage !== null ? generalAverage.toFixed(2) : "—";
        $("bRank").textContent = bulletinFormatRank(card.class_rank);
        $("bClassSize").textContent = card.class_size || "—";

        const mention = bulletinMention(generalAverage);
        $("bMention").textContent = mention ? mention.label : "—";
        if (mention) $("bMention").classList.add(mention.tone);

        $("bComment").textContent = card.general_comment || "Aucune appréciation renseignée.";
        if (card.attendance_note) {
            $("bAttendance").textContent = card.attendance_note;
            $("bAttendanceWrap").style.display = "block";
        }

        // NB : les notes n'ont pas d'année scolaire en base (table grades) ;
        // ce sont celles de la classe et de la période du bulletin.
        const subjects = bulletinSubjectAverages(studentGrades);
        let totalPoints = 0, totalCoef = 0;

        const rows = subjects.map(function (s) {
            const points = s.average * s.coefficient;
            totalPoints += points;
            totalCoef += s.coefficient;
            return '<tr>' +
                '<td>' + esc(s.subject) + '</td>' +
                '<td class="num' + (s.average < 10 ? " low" : "") + '">' + s.average.toFixed(2) + '</td>' +
                '<td class="num">' + s.coefficient + '</td>' +
                '<td class="num">' + points.toFixed(2) + '</td>' +
                '<td>' + esc(bulletinAppreciation(s.average)) + '</td>' +
                '</tr>';
        });

        if (rows.length) {
            rows.push('<tr class="total-row"><td>Total</td><td class="num">' +
                (totalCoef ? (totalPoints / totalCoef).toFixed(2) : "—") + '</td><td class="num">' + totalCoef +
                '</td><td class="num">' + totalPoints.toFixed(2) + '</td><td></td></tr>');
        }

        $("bGradesBody").innerHTML = rows.length ? rows.join("") :
            '<tr><td colspan="5" class="empty">Aucune note détaillée disponible.</td></tr>';
    }

});
