/* =========================================================================
   ÉCOLEPRO — student-card.js
   Deux modes :
     ?id=...       -> la carte d'un élève
     ?class=...    -> les cartes de tous les élèves actifs d'une classe
   Données et moteur de modèle : voir card-template.js
========================================================================= */

document.addEventListener("DOMContentLoaded", async function () {

    const params = new URLSearchParams(window.location.search);
    const studentId = params.get("id");
    const className = params.get("class");

    document.getElementById("backLink").href = studentId ? "student-detail.html?id=" + encodeURIComponent(studentId) : "students.html";

    if (!studentId && !className) {
        window.location.href = "students.html";
        return;
    }

    const { data: sessionData } = await ecoleProClient.auth.getSession();
    if (!sessionData.session) { window.location.href = "login.html"; return; }

    function fail(message) {
        const el = document.getElementById("cardLoading");
        el.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> ';
        el.appendChild(document.createTextNode(message));
    }

    /* ---------- Élèves à afficher ---------- */

    let query = ecoleProClient.from("students").select("*, schools(name, city, phone)");
    query = studentId
        ? query.eq("id", studentId)
        : query.eq("class_name", className).eq("status", "actif");

    const { data: students, error } = await query;

    if (error) { fail("Erreur de chargement : " + error.message); return; }
    if (!students || !students.length) {
        fail(studentId ? "Élève introuvable." : "Aucun élève actif dans la classe " + className + ".");
        return;
    }

    students.sort(function (a, b) {
        return (a.last_name + " " + a.first_name).localeCompare(b.last_name + " " + b.first_name, "fr");
    });

    const schoolId = students[0].school_id;
    const school = students[0].schools;

    // Niveau et année scolaire des classes concernées (rattachement par nom,
    // voir 05_ecolepro_classes_schema.sql)
    const classNames = students.map(function (s) { return s.class_name; }).filter(Boolean);
    const classesByName = {};
    if (classNames.length) {
        const { data: classes } = await ecoleProClient
            .from("classes")
            .select("name, level, school_year")
            .eq("school_id", schoolId)
            .in("name", classNames.filter(function (n, i) { return classNames.indexOf(n) === i; }));
        (classes || []).forEach(function (c) { classesByName[c.name] = c; });
    }

    // Modèle personnalisé de l'école (Paramètres > Modèle de carte).
    // Requête séparée et erreur ignorée : si le script SQL 10 n'a pas
    // encore été exécuté, on garde simplement la carte par défaut.
    const { data: tpl } = await ecoleProClient
        .from("schools")
        .select("card_template")
        .eq("id", schoolId)
        .maybeSingle();
    const customTemplate = tpl && tpl.card_template;

    /* ---------- Rendu : une carte par élève, à partir du modèle HTML ---------- */

    const template = document.getElementById("idCard");
    const sheet = document.getElementById("cardsSheet");

    students.forEach(function (student) {
        const data = ecoleProCardData(student, school, classesByName[student.class_name] || null);
        const card = template.cloneNode(true);
        card.removeAttribute("id");

        if (customTemplate) {
            renderCustomCard(card, customTemplate, data);
        } else {
            renderDefaultCard(card, data);
        }

        // Les id du modèle ne doivent pas être dupliqués dans la page
        card.querySelectorAll("[id]").forEach(function (el) { el.removeAttribute("id"); });
        sheet.appendChild(card);
    });
    template.remove();

    /* ---------- Barre d'outils ---------- */

    const isBatch = !studentId;
    const formatSelect = document.getElementById("printFormat");

    if (isBatch) {
        document.title = "Cartes " + className + " - ÉcolePro";
        const info = document.getElementById("cardBatchInfo");
        info.textContent = students.length + " carte" + (students.length > 1 ? "s" : "") + " · " + className;
        info.style.display = "inline-flex";
        document.getElementById("printBtnText").textContent = "Imprimer les " + students.length + " cartes";
    } else {
        document.title = "Carte " + students[0].last_name + " " + students[0].first_name + " - ÉcolePro";
        formatSelect.value = "printer";
    }

    function applyFormat() {
        const format = formatSelect.value;
        document.body.classList.toggle("cards-print-a4", format === "a4");
        document.body.classList.toggle("cards-print-printer", format === "printer");
        document.getElementById("cardPageStyle").textContent = format === "a4"
            ? "@media print { @page { size: A4 portrait; margin: 8mm; } }"
            : "@media print { @page { size: 85.6mm 53.98mm; margin: 0; } }";
    }

    formatSelect.addEventListener("change", applyFormat);
    applyFormat();

    // Les cartes s'affichent avant tout : un souci de QR ne doit jamais bloquer la page.
    document.getElementById("cardLoading").style.display = "none";
    document.getElementById("cardContent").style.display = "block";

    document.getElementById("printBtn").addEventListener("click", function () {
        window.print();
    });

    /* ---------- Remplissage d'une carte ---------- */

    function renderCustomCard(card, template, data) {
        // Le modèle est affiché dans une iframe sandbox (voir card-template.js)
        card.innerHTML = "";
        card.classList.add("id-card-custom");
        const frame = ecoleProCreateCardFrame();
        frame.srcdoc = ecoleProRenderCardTemplate(template, data);
        card.appendChild(frame);
    }

    function renderDefaultCard(card, data) {
        const $ = function (id) { return card.querySelector("#" + id); };

        $("cardSchoolName").textContent = data.ecole;
        $("cardLastName").textContent = data.nom || "—";
        $("cardFirstName").textContent = data.prenom || "—";
        $("cardBirthDate").textContent = data.date_naissance;
        $("cardLevel").textContent = data.niveau;
        $("cardContact").textContent = data.contact;
        $("cardYear").textContent = data.annee;
        $("cardMatriculeStrip").textContent = data.matricule;
        $("cardFooterCity").textContent = data.ville;

        // Photo (ou repli sur les initiales si aucune photo n'a été ajoutée)
        const photoSlot = $("cardPhotoSlot");
        const initials = ((data.prenom || "?")[0] + (data.nom || "?")[0]).toUpperCase();
        const fallback = document.createElement("div");
        fallback.className = "id-card-photo-fallback";
        fallback.textContent = initials;

        if (data.photo_url) {
            const img = document.createElement("img");
            img.className = "id-card-photo";
            img.alt = "";
            img.onerror = function () { img.replaceWith(fallback); };
            img.src = data.photo_url;
            photoSlot.appendChild(img);
        } else {
            photoSlot.appendChild(fallback);
        }

        // QR code : toutes les infos de la carte, en texte brut
        $("cardQr").innerHTML = ecoleProQrSvg(ecoleProCardQrText(data));
    }

});
