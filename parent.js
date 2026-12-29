/* =========================================================================
   ÉCOLEPRO — parent.js
   Espace parent (sans compte) : le parent saisit le code d'accès de son
   enfant ; la fonction SQL parent_portal(code) (script 19) renvoie, en
   lecture seule, les données de cet élève uniquement. Les calculs (reste à
   payer, moyennes, assiduité) sont les mêmes que dans l'application.
========================================================================= */

document.addEventListener("DOMContentLoaded", function () {

    const esc = schoolEscape;
    const STORAGE_KEY = "ecolepro_parent_code";
    const year = schoolCurrentYear();
    const range = schoolYearRange(year);

    function normalize(code) {
        return String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    }

    function showMsg(text) {
        const el = document.getElementById("ppMsg");
        el.textContent = text;
        el.className = "settings-msg show error";
    }

    function empty(text) {
        return '<div class="empty-panel-state">' + esc(text) + '</div>';
    }

    async function open(code) {
        code = normalize(code);
        if (code.length !== 10) { showMsg("Le code doit contenir 10 caractères."); return; }

        const btn = document.getElementById("ppSubmit");
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Vérification...';

        const { data, error } = await ecoleProClient.rpc("parent_portal", { p_code: code });

        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-right-to-bracket"></i> Accéder';

        if (error) { showMsg("Service momentanément indisponible. Réessayez plus tard."); return; }
        if (!data) { showMsg("Code inconnu. Vérifiez le code ou demandez-en un nouveau à l'école."); try { sessionStorage.removeItem(STORAGE_KEY); } catch (e) {} return; }

        try { sessionStorage.setItem(STORAGE_KEY, code); } catch (e) { /* ignore */ }
        // Le code ne reste pas dans l'adresse (historique, capture d'écran...)
        if (window.location.search) history.replaceState(null, "", "parent.html");
        render(data);
    }

    function render(d) {
        const s = d.student;
        const school = d.school || {};

        document.getElementById("ppLogin").style.display = "none";
        document.getElementById("ppContent").style.display = "block";
        document.getElementById("ppSchoolName").textContent = school.name || "Espace parent";
        document.getElementById("ppSchoolPhone").textContent = school.phone ? " au " + school.phone : "";
        document.title = s.first_name + " " + s.last_name + " - Espace parent";

        const avatar = document.getElementById("ppAvatar");
        avatar.innerHTML = s.photo_url ? '<img src="' + esc(s.photo_url) + '" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:inherit;">' : schoolInitials(s.first_name, s.last_name);
        document.getElementById("ppName").textContent = s.first_name + " " + s.last_name;
        document.getElementById("ppClass").textContent = s.class_name || "—";
        document.getElementById("ppMatricule").textContent = s.matricule;
        document.getElementById("ppYear").textContent = year;

        // ---- Frais et paiements ----
        const finance = schoolStudentFinance(s, d.fees || [], d.payments || [], year);
        const status = schoolFinanceStatus(finance);
        document.getElementById("ppBalance").textContent = finance.due > 0 ? schoolFormatMoney(finance.balance) : "—";
        document.getElementById("ppBalanceLabel").textContent = finance.due > 0 ? "Reste à payer · " + status.label : "Aucun frais";

        document.getElementById("ppFees").innerHTML = finance.fees.length
            ? finance.fees.map(function (r) {
                return '<div class="side-list-item"><div><strong>' + esc(r.fee.name) + '</strong>' +
                    '<span class="meta">' + (r.fee.due_date ? "À régler avant le " + schoolFormatDate(r.fee.due_date) : "") + '</span></div>' +
                    '<div style="text-align:right;"><span class="money-cell">' + schoolFormatMoney(r.amount) + '</span>' +
                    '<span class="meta">' + (r.balance > 0 ? "reste " + schoolFormatMoney(r.balance) : "payé") + '</span></div></div>';
            }).join("") +
            '<div class="side-list-item"><strong>Total</strong><div style="text-align:right;"><span class="money-cell">' + schoolFormatMoney(finance.due) + '</span>' +
                '<span class="meta" style="color:' + (finance.balance > 0 ? "var(--db-red)" : "var(--db-green)") + ';font-weight:700;">' + (finance.balance > 0 ? "reste " + schoolFormatMoney(finance.balance) : "soldé") + '</span></div></div>'
            : empty("Aucun frais pour cette année.");

        const payments = (d.payments || []).filter(function (p) { return p.status !== "annule"; });
        document.getElementById("ppPayments").innerHTML = payments.length
            ? payments.map(function (p) {
                return '<div class="side-list-item"><div><strong>' + schoolFormatDate(p.paid_at) + '</strong><span class="meta">Reçu ' + esc(p.receipt_number) + ' · ' + esc(p.fee_name || "") + ' · ' + esc(SCHOOL_PAYMENT_METHODS[p.method] || p.method) + '</span></div>' +
                    '<span class="money-cell ok">' + schoolFormatMoney(p.amount) + '</span></div>';
            }).join("")
            : empty("Aucun paiement enregistré.");

        // ---- Bulletins ----
        const cards = d.report_cards || [];
        document.getElementById("ppCards").innerHTML = cards.length
            ? cards.map(function (c) {
                const avg = c.general_average === null ? null : parseFloat(c.general_average);
                const mention = bulletinMention(avg);
                return '<div class="side-list-item"><div><strong>' + esc(c.period) + ' ' + esc(c.school_year || "") + '</strong>' +
                    '<span class="meta">' + esc(c.class_name) + ' · rang ' + bulletinFormatRank(c.class_rank, c.class_size) + (mention ? " · " + esc(mention.label) : "") + '</span>' +
                    (c.general_comment ? '<span class="meta">« ' + esc(c.general_comment) + ' »</span>' : "") + '</div>' +
                    (avg === null ? "" : '<span class="avg-pill ' + (avg >= 12 ? "good" : avg >= 10 ? "mid" : "bad") + '">' + avg.toFixed(2).replace(".", ",") + '</span>') + '</div>';
            }).join("")
            : empty("Aucun bulletin publié pour le moment.");

        // ---- Notes de l'année ----
        const grades = (d.grades || []).filter(function (g) { return !range || (g.created_at || "").slice(0, 10) >= range.from; });
        const avg = bulletinGeneralAverage(grades);
        document.getElementById("ppAverage").textContent = avg === null ? "—" : avg.toFixed(2).replace(".", ",") + "/20";

        const subjects = bulletinSubjectAverages(grades);
        document.getElementById("ppSubjects").innerHTML = subjects.length
            ? subjects.map(function (x) {
                const cls = x.average >= 12 ? "" : x.average >= 10 ? " warn" : " bad";
                return '<div class="report-bar-row"><span class="label">' + esc(x.subject) + '</span>' +
                    '<div class="progress-bar' + cls + '"><span style="width:' + (x.average / 20 * 100) + '%"></span></div>' +
                    '<span class="value">' + x.average.toFixed(2).replace(".", ",") + ' /20</span></div>';
            }).join("")
            : empty("Aucune note cette année.");

        document.getElementById("ppGrades").innerHTML = grades.length
            ? grades.slice(0, 10).map(function (g) {
                const on20 = bulletinScoreOn20(g);
                return '<div class="side-list-item"><div><strong>' + esc(g.subject) + '</strong><span class="meta">' + esc(g.evaluation_name) + ' · ' + esc(g.period) + '</span></div>' +
                    '<span class="avg-pill ' + (on20 >= 12 ? "good" : on20 >= 10 ? "mid" : "bad") + '">' + parseFloat(g.score).toString().replace(".", ",") + ' / ' + parseFloat(g.max_score) + '</span></div>';
            }).join("")
            : empty("Aucune note cette année.");

        // ---- Assiduité ----
        const attendance = (d.attendance || []).filter(function (a) { return !range || (a.date >= range.from && a.date <= range.to); });
        const stats = schoolAttendanceStats(attendance);
        document.getElementById("ppAttendance").textContent = stats.rate === null ? "—" : Math.round(stats.rate) + "%";
        document.getElementById("ppAttendanceLabel").textContent = stats.total ? "Présence · " + stats.absent + " abs., " + stats.late + " ret." : "Présence (aucun appel)";

        const issues = attendance.filter(function (a) { return a.status !== "present"; });
        document.getElementById("ppAbsences").innerHTML = issues.length
            ? issues.map(function (a) {
                return '<div class="side-list-item"><div><strong>' + schoolFormatDate(a.date) + '</strong>' + (a.reason ? '<span class="meta">' + esc(a.reason) + '</span>' : "") + '</div>' +
                    '<span class="status-pill ' + a.status + '">' + SCHOOL_ATTENDANCE_STATUS[a.status] + (a.justified ? " · justifié" : "") + '</span></div>';
            }).join("")
            : empty(stats.total ? "Aucune absence ni aucun retard. Bravo !" : "Aucun appel enregistré.");
    }

    document.getElementById("ppForm").addEventListener("submit", function (event) {
        event.preventDefault();
        open(document.getElementById("ppCode").value);
    });

    document.getElementById("ppLogout").addEventListener("click", function () {
        try { sessionStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ }
        window.location.href = "parent.html";
    });

    // Lien direct (?code=...) ou code déjà saisi dans cet onglet
    const fromUrl = new URLSearchParams(window.location.search).get("code");
    let remembered = null;
    try { remembered = sessionStorage.getItem(STORAGE_KEY); } catch (e) { /* ignore */ }
    if (fromUrl || remembered) {
        document.getElementById("ppCode").value = fromUrl || remembered;
        open(fromUrl || remembered);
    }

});
