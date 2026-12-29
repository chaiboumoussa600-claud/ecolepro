/* =========================================================================
   ÉCOLEPRO — student-detail.js
========================================================================= */

document.addEventListener("DOMContentLoaded", async function () {

    const params = new URLSearchParams(window.location.search);
    const studentId = params.get("id");

    if (!studentId) {
        window.location.href = "students.html";
        return;
    }

    /* =========================================
       GARDE D'AUTHENTIFICATION
    ========================================= */

    const { data: sessionData } = await ecoleProClient.auth.getSession();
    if (!sessionData.session) {
        window.location.href = "login.html";
        return;
    }

    const { data: profile } = await ecoleProClient
        .from("profiles")
        .select("*")
        .eq("id", sessionData.session.user.id)
        .single();

    if (profile) {
        const initials = (profile.full_name || "?").split(" ").map(function (w) { return w[0]; }).slice(0, 2).join("").toUpperCase();
        document.getElementById("sidebarAvatar").textContent = initials || "?";
        document.getElementById("sidebarName").textContent = profile.full_name || "—";
    }

    /* =========================================
       CHARGEMENT DE L'ÉLÈVE
    ========================================= */

    let student = null;

    function formatDate(iso) {
        if (!iso) return "—";
        return new Date(iso).toLocaleDateString("fr-FR");
    }

    function initialsOf(first, last) {
        return ((first || "?")[0] + (last || "?")[0]).toUpperCase();
    }

    async function loadStudent() {
        const { data, error } = await ecoleProClient
            .from("students")
            .select("*")
            .eq("id", studentId)
            .single();

        if (error || !data) {
            document.getElementById("detailLoading").innerHTML =
                '<i class="fa-solid fa-triangle-exclamation"></i> Élève introuvable, ou vous n\'avez pas accès à cette fiche.';
            return;
        }

        student = data;
        renderStudent();

        document.getElementById("detailLoading").style.display = "none";
        document.getElementById("detailContent").style.display = "block";

        // Ouvre directement la modale d'édition si ?edit=1 dans l'URL
        // (venant du bouton crayon de la liste des élèves)
        if (params.get("edit") === "1") {
            openEditModal();
        }

        // ?tab=paiements (depuis Frais / Paiements / Rapports) ouvre l'onglet voulu
        const tabParam = params.get("tab");
        const tabBtn = tabParam && document.querySelector('.detail-tab[data-tab="' + tabParam + '"]');
        if (tabBtn) tabBtn.click();

        loadModules();
    }

    /* =========================================
       NOTES, PRÉSENCES, PAIEMENTS, BULLETINS, PARENTS
       Chaque module est chargé indépendamment : si une table n'existe
       pas encore (script SQL non exécuté), seul son onglet l'indique.
    ========================================= */

    const esc = schoolEscape;
    let studentGrades = [];

    function fmt2(n) {
        return n === null || n === undefined || isNaN(n) ? "—" : n.toFixed(2).replace(".", ",");
    }

    function emptyRow(colspan, icon, text) {
        return '<tr><td colspan="' + colspan + '"><div class="table-empty-state"><i class="fa-solid ' + icon + '"></i>' + text + '</div></td></tr>';
    }

    function errorText(error, script) {
        return /schema cache|does not exist|relation|function/i.test(error.message)
            ? 'Module non installé : exécutez <code>sql/' + script + '</code> dans Supabase.'
            : esc(error.message);
    }

    async function loadModules() {
        const year = schoolCurrentYear();
        const yearStart = year.slice(0, 4) + "-09-01";

        const [gradesRes, attRes, feesRes, paymentsRes, cardsRes, linksRes] = await Promise.all([
            ecoleProClient.from("grades").select("*").eq("student_id", student.id).order("created_at", { ascending: false }),
            ecoleProClient.from("attendance").select("*").eq("student_id", student.id).gte("date", yearStart).order("date", { ascending: false }),
            ecoleProClient.from("fees").select("*").eq("school_id", student.school_id),
            ecoleProClient.from("school_payments").select("*").eq("student_id", student.id).order("paid_at", { ascending: false }),
            ecoleProClient.from("report_cards").select("*").eq("student_id", student.id).order("generated_at", { ascending: false }),
            ecoleProClient.from("student_parents").select("relationship, is_primary, parents(*)").eq("student_id", student.id)
        ]);

        renderGrades(gradesRes);
        renderAttendance(attRes, year);
        renderFinance(feesRes, paymentsRes, year);
        renderBulletins(cardsRes);
        renderParents(linksRes);
        renderParentAccess();
    }

    /* =========================================
       ESPACE PARENT : code d'accès de l'élève (script SQL 19)
    ========================================= */

    function formatAccessCode(code) {
        return code ? code.slice(0, 4) + "-" + code.slice(4, 8) + "-" + code.slice(8) : "";
    }

    function parentPortalUrl(code) {
        return new URL("parent.html?code=" + encodeURIComponent(code), window.location.href).href;
    }

    function renderParentAccess() {
        const panel = document.getElementById("parentAccessPanel");
        const code = student.parent_access_code;

        if (!code) {
            panel.innerHTML = '<div class="empty-panel-state"><i class="fa-solid fa-key"></i>Module non installé : exécutez <code>sql/19_ecolepro_parent_portal.sql</code> dans Supabase.</div>';
            return;
        }

        const phone = String(student.parent_phone || "").replace(/[^\d]/g, "");
        panel.innerHTML =
            '<p class="settings-hint" style="margin-bottom:8px;">Code à remettre au parent : il voit les notes, absences et paiements de cet élève, sans pouvoir rien modifier.</p>' +
            '<div class="parent-code-box">' + esc(formatAccessCode(code)) + '</div>' +
            '<div class="parent-code-actions">' +
                (phone ? '<a class="btn-outline" target="_blank" rel="noopener" href="https://wa.me/' + phone + '?text=' +
                    encodeURIComponent("Bonjour, voici votre accès à l'espace parent de " + student.first_name + " " + student.last_name + " : " + parentPortalUrl(code) + " (code : " + formatAccessCode(code) + ")") +
                    '"><i class="fa-brands fa-whatsapp"></i> WhatsApp</a>' : "") +
                '<button type="button" class="btn-outline" id="copyParentLinkBtn"><i class="fa-solid fa-link"></i> Copier le lien</button>' +
                '<button type="button" class="btn-outline" id="printParentSlipBtn"><i class="fa-solid fa-print"></i> Fiche d\'accès</button>' +
                '<button type="button" class="btn-outline" id="newParentCodeBtn" title="L\'ancien code ne fonctionnera plus"><i class="fa-solid fa-rotate"></i> Nouveau code</button>' +
            '</div>';

        document.getElementById("copyParentLinkBtn").addEventListener("click", async function () {
            const url = parentPortalUrl(code);
            try {
                await navigator.clipboard.writeText(url);
                this.innerHTML = '<i class="fa-solid fa-check"></i> Copié';
            } catch (e) {
                prompt("Copiez ce lien :", url);
            }
        });

        document.getElementById("printParentSlipBtn").addEventListener("click", function () {
            const w = window.open("", "_blank", "width=520,height=640");
            if (!w) { alert("Autorisez les fenêtres pop-up pour imprimer la fiche."); return; }
            const url = parentPortalUrl(code);
            w.document.write('<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><title>Fiche d\'accès parent</title>' +
                '<style>body{font-family:Arial,sans-serif;padding:30px;color:#171b23}h1{font-size:20px;margin:0 0 4px}' +
                '.box{border:2px dashed #4b2fa8;border-radius:12px;padding:22px;margin-top:20px}.code{font:800 28px "Courier New",monospace;letter-spacing:4px;text-align:center;margin:16px 0}' +
                'p{font-size:14px;line-height:1.5}small{color:#5b6472}</style></head><body>' +
                '<h1>Espace parent — ÉcolePro</h1><small>Suivi de la scolarité de votre enfant</small>' +
                '<div class="box"><p><strong>Élève :</strong> ' + esc(student.first_name + " " + student.last_name) + '<br><strong>Classe :</strong> ' + esc(student.class_name || "—") +
                '<br><strong>Matricule :</strong> ' + esc(student.matricule) + '</p>' +
                '<p>1. Ouvrez sur votre téléphone :<br><strong>' + esc(url.split("?")[0]) + '</strong></p>' +
                '<p>2. Saisissez votre code d\'accès :</p><div class="code">' + esc(formatAccessCode(code)) + '</div>' +
                '<p><small>Vous y verrez les notes, bulletins, absences et le reste à payer. Gardez ce code pour vous : il donne accès aux informations de votre enfant.</small></p></div>' +
                '<script>window.onload=function(){window.print();}<\/script></body></html>');
            w.document.close();
        });

        document.getElementById("newParentCodeBtn").addEventListener("click", async function () {
            if (!confirm("Créer un nouveau code ? L'ancien code ne fonctionnera plus (à utiliser si le code a été perdu ou divulgué).")) return;
            const { data, error } = await ecoleProClient.rpc("regenerate_parent_access_code", { p_student_id: student.id });
            if (error) { alert("Erreur : " + error.message); return; }
            student.parent_access_code = data;
            renderParentAccess();
        });
    }

    // ---- Notes ----

    function renderGrades(res) {
        const tbody = document.getElementById("notesTableBody");
        if (res.error) {
            tbody.innerHTML = emptyRow(6, "fa-triangle-exclamation", errorText(res.error, "06_ecolepro_grades_schema.sql"));
            document.getElementById("overviewSubjects").innerHTML = "";
            document.getElementById("lastGradesPanel").innerHTML = '<div class="empty-panel-state"><i class="fa-solid fa-file-lines"></i>Notes indisponibles.</div>';
            return;
        }

        studentGrades = res.data || [];
        const periods = Array.from(new Set(studentGrades.map(function (g) { return g.period; }))).sort();
        document.getElementById("notesPeriod").innerHTML = '<option value="">Toutes les périodes</option>' +
            periods.map(function (p) { return '<option value="' + esc(p) + '">' + esc(p) + '</option>'; }).join("");

        const avg = bulletinGeneralAverage(studentGrades);
        document.getElementById("statAverage").textContent = avg === null ? "—" : fmt2(avg) + "/20";

        // Vue d'ensemble : moyennes par matière + par période
        const subjects = bulletinSubjectAverages(studentGrades);
        document.getElementById("overviewSubjects").innerHTML = subjects.length
            ? subjects.map(function (s) {
                const cls = s.average >= 12 ? "" : s.average >= 10 ? " warn" : " bad";
                return '<div class="report-bar-row"><span class="label" title="' + esc(s.subject) + '">' + esc(s.subject) + '</span>' +
                    '<div class="progress-bar' + cls + '"><span style="width:' + (s.average / 20 * 100) + '%"></span></div>' +
                    '<span class="value">' + fmt2(s.average) + ' /20 · ' + esc(bulletinAppreciation(s.average)) + '</span></div>';
            }).join("")
            : '<div class="empty-panel-state"><i class="fa-solid fa-chart-line"></i>Aucune note enregistrée pour cet élève.</div>';

        document.getElementById("overviewPeriods").innerHTML = periods.length
            ? periods.map(function (p) {
                const a = bulletinGeneralAverage(studentGrades.filter(function (g) { return g.period === p; }));
                return '<div class="mini-stat"><strong>' + fmt2(a) + '</strong><span>' + esc(p) + '</span></div>';
            }).join("")
            : '<div class="mini-stat"><strong>—</strong><span>Aucune période notée</span></div>';

        renderGradesTable();

        document.getElementById("lastGradesPanel").innerHTML = studentGrades.length
            ? studentGrades.slice(0, 5).map(function (g) {
                const on20 = bulletinScoreOn20(g);
                return '<div class="side-list-item"><div><strong>' + esc(g.subject) + '</strong><span class="meta">' + esc(g.evaluation_name) + ' · ' + esc(g.period) + '</span></div>' +
                    '<span class="avg-pill ' + (on20 >= 12 ? "good" : on20 >= 10 ? "mid" : "bad") + '">' + fmt2(parseFloat(g.score)) + '/' + parseFloat(g.max_score) + '</span></div>';
            }).join("")
            : '<div class="empty-panel-state"><i class="fa-solid fa-file-lines"></i>Aucune note enregistrée pour le moment.</div>';
    }

    function renderGradesTable() {
        const period = document.getElementById("notesPeriod").value;
        const list = studentGrades.filter(function (g) { return !period || g.period === period; })
            .slice().sort(function (a, b) { return a.subject.localeCompare(b.subject, "fr") || a.period.localeCompare(b.period); });

        document.getElementById("notesTableBody").innerHTML = list.length
            ? list.map(function (g) {
                const on20 = bulletinScoreOn20(g);
                return '<tr><td><strong>' + esc(g.subject) + '</strong></td><td>' + esc(g.period) + '</td>' +
                    '<td>' + esc(g.evaluation_name) + ' <span class="muted-cell">(' + esc(g.evaluation_type) + ')</span></td>' +
                    '<td>' + fmt2(parseFloat(g.score)) + ' / ' + parseFloat(g.max_score) + '</td>' +
                    '<td><span class="avg-pill ' + (on20 >= 12 ? "good" : on20 >= 10 ? "mid" : "bad") + '">' + fmt2(on20) + '</span></td>' +
                    '<td>' + String(g.coefficient).replace(".", ",") + '</td></tr>';
            }).join("")
            : emptyRow(6, "fa-file-lines", 'Aucune note. Les notes se saisissent dans <a href="notes.html">Notes</a>.');
    }

    document.getElementById("notesPeriod").addEventListener("change", renderGradesTable);

    // ---- Présences ----

    function renderAttendance(res, year) {
        document.getElementById("attendanceYear").textContent = year;
        const tbody = document.getElementById("attendanceTableBody");

        if (res.error) {
            tbody.innerHTML = emptyRow(4, "fa-triangle-exclamation", errorText(res.error, "14_ecolepro_attendance_schema.sql"));
            return;
        }

        const records = res.data || [];
        const stats = schoolAttendanceStats(records);
        document.getElementById("statAttendance").textContent = stats.rate === null ? "—" : Math.round(stats.rate) + "%";
        document.getElementById("statAttendanceLabel").textContent = stats.total
            ? "Présences · " + stats.absent + " abs., " + stats.late + " ret."
            : "Présences (aucun appel)";

        document.getElementById("attendanceStats").innerHTML =
            '<div class="mini-stat"><strong>' + (stats.rate === null ? "—" : stats.rate.toFixed(1).replace(".", ",") + "%") + '</strong><span>Taux de présence (' + stats.total + ' jours)</span></div>' +
            '<div class="mini-stat"><strong>' + stats.absent + '</strong><span>Absences dont ' + stats.absentJustified + ' justifiée' + (stats.absentJustified > 1 ? "s" : "") + '</span></div>' +
            '<div class="mini-stat"><strong>' + stats.late + '</strong><span>Retard' + (stats.late > 1 ? "s" : "") + '</span></div>';

        const issues = records.filter(function (r) { return r.status !== "present"; });
        tbody.innerHTML = issues.length
            ? issues.map(function (r) {
                return '<tr><td>' + schoolFormatDate(r.date) + '</td>' +
                    '<td><span class="status-pill ' + r.status + '">' + SCHOOL_ATTENDANCE_STATUS[r.status] + '</span></td>' +
                    '<td>' + (r.justified ? '<span class="status-pill justified">Justifié</span>' : '<span class="muted-cell">Non justifié</span>') + '</td>' +
                    '<td>' + esc(r.reason || "—") + '</td></tr>';
            }).join("")
            : emptyRow(4, "fa-circle-check", stats.total ? "Aucune absence ni aucun retard cette année." : 'Aucun appel enregistré. L\'appel se fait dans <a href="attendance.html">Présences</a>.');
    }

    // ---- Frais & paiements ----

    /* ---- Modifier la scolarité de l'élève (frais fees.student_id, script SQL 16) ---- */

    let latestFees = [];

    document.getElementById("editTuitionBtn").addEventListener("click", async function () {
        const year = schoolCurrentYear();
        const own = schoolStudentTuition(student, latestFees, year);
        const classTuition = schoolClassTuitionTotal(student.class_name, latestFees, year);
        const current = own ? parseFloat(own.amount) : classTuition;

        const answer = prompt(
            "Scolarité " + year + " de " + student.first_name + " " + student.last_name + " (FCFA)\n" +
            (classTuition > 0 ? "Scolarité de la classe " + student.class_name + " : " + schoolFormatMoney(classTuition) + "\n" : "") +
            "Saisissez 0 pour un élève exonéré.",
            current ? String(Math.round(current)) : ""
        );
        if (answer === null) return;

        const amount = parseFloat(String(answer).replace(/\s/g, "").replace(",", "."));
        if (isNaN(amount) || amount < 0) { alert("Montant invalide."); return; }

        let error = null;
        if (own && classTuition > 0 && Math.round(amount) === Math.round(classTuition)) {
            // Revient au tarif de la classe : la scolarité personnelle n'a plus lieu d'être
            const paidOnOwn = (await ecoleProClient.from("school_payments").select("id").eq("fee_id", own.id).eq("status", "valide")).data || [];
            ({ error } = paidOnOwn.length
                ? await ecoleProClient.from("fees").update({ amount: amount }).eq("id", own.id)
                : await ecoleProClient.from("fees").delete().eq("id", own.id));
        } else if (own) {
            ({ error } = await ecoleProClient.from("fees").update({
                amount: amount,
                description: amount === 0 ? "Exonéré" : "Montant propre à l'élève"
            }).eq("id", own.id));
        } else if (Math.round(amount) !== Math.round(classTuition)) {
            ({ error } = await ecoleProClient.from("fees").insert({
                school_id: student.school_id,
                student_id: student.id,
                name: "Scolarité " + year,
                category: "scolarite",
                amount: amount,
                school_year: year,
                description: amount === 0 ? "Exonéré" : "Montant propre à l'élève"
            }));
        }

        if (error) {
            alert("Erreur : " + (/student_id|schema cache/i.test(error.message)
                ? "exécutez d'abord le script sql/16_ecolepro_student_tuition.sql dans Supabase."
                : error.message));
            return;
        }
        loadModules();
    });

    function renderFinance(feesRes, paymentsRes, year) {
        latestFees = feesRes.data || [];
        document.getElementById("financeYear").textContent = year;
        document.getElementById("collectPaymentBtn").href = "payments.html?student=" + student.id;

        const feesBody = document.getElementById("feesTableBody");
        const paymentsBody = document.getElementById("paymentsTableBody");
        const duePanel = document.getElementById("dueDatesPanel");

        if (feesRes.error || paymentsRes.error) {
            const text = errorText(feesRes.error || paymentsRes.error, "13_ecolepro_fees_payments_schema.sql");
            feesBody.innerHTML = emptyRow(6, "fa-triangle-exclamation", text);
            paymentsBody.innerHTML = "";
            duePanel.innerHTML = '<div class="empty-panel-state"><i class="fa-solid fa-calendar"></i>Frais indisponibles.</div>';
            return;
        }

        const payments = paymentsRes.data || [];
        const finance = schoolStudentFinance(student, feesRes.data || [], payments, year);
        const status = schoolFinanceStatus(finance);

        // Pastille à côté du nom : visible d'un coup d'œil, mène à l'onglet Paiements
        const pill = document.getElementById("profileBalancePill");
        if (finance.due > 0) {
            pill.style.display = "inline-flex";
            pill.className = "status-pill " + (finance.balance > 0 ? (finance.overdue ? "inactif" : "partiel") : "actif");
            pill.textContent = finance.balance > 0
                ? "Reste à payer : " + schoolFormatMoney(finance.balance) + (finance.overdue ? " (en retard)" : "")
                : "Scolarité soldée";
            pill.onclick = function (event) {
                event.preventDefault();
                document.querySelector('.detail-tab[data-tab="paiements"]').click();
            };
        } else {
            pill.style.display = "none";
        }

        document.getElementById("statBalance").textContent = finance.due > 0 ? schoolFormatMoney(finance.balance) : "—";
        document.getElementById("statBalanceLabel").textContent = finance.due > 0 ? "Reste à payer · " + status.label : "Aucun frais défini";

        const today = schoolTodayIso();
        feesBody.innerHTML = finance.fees.length
            ? finance.fees.map(function (r) {
                const st = r.balance <= 0 ? { label: "Soldé", cls: "actif" } : r.paid > 0 ? { label: r.overdue ? "Partiel (en retard)" : "Partiel", cls: "partiel" } : { label: r.overdue ? "En retard" : "À payer", cls: r.overdue ? "inactif" : "neutral" };
                return '<tr><td><strong>' + esc(r.fee.name) + '</strong></td>' +
                    '<td>' + schoolFormatDate(r.fee.due_date) + '</td>' +
                    '<td class="money-cell">' + schoolFormatMoney(r.amount) + '</td>' +
                    '<td class="money-cell ok">' + schoolFormatMoney(r.paid) + '</td>' +
                    '<td class="money-cell' + (r.balance > 0 ? " danger" : "") + '">' + schoolFormatMoney(r.balance) + '</td>' +
                    '<td><span class="status-pill ' + st.cls + '">' + st.label + '</span>' +
                        (r.balance > 0 ? ' <a class="row-action-btn" style="display:inline-flex;" href="payments.html?student=' + student.id + '&fee=' + r.fee.id + '" title="Encaisser"><i class="fa-solid fa-cash-register"></i></a>' : "") + '</td></tr>';
            }).join("") +
            '<tr><td><strong>Total</strong></td><td></td><td class="money-cell">' + schoolFormatMoney(finance.due) + '</td><td class="money-cell ok">' + schoolFormatMoney(finance.paid) + '</td>' +
                '<td class="money-cell' + (finance.balance > 0 ? " danger" : "") + '">' + schoolFormatMoney(finance.balance) + '</td><td><span class="status-pill ' + status.cls + '">' + status.label + '</span></td></tr>'
            : emptyRow(6, "fa-sack-dollar", 'Aucun frais ne concerne cet élève cette année. Les frais se fixent dans la fiche de sa classe (<a href="classes.html">Classes</a>).');

        paymentsBody.innerHTML = payments.length
            ? payments.map(function (p) {
                const cancelled = p.status === "annule";
                return '<tr' + (cancelled ? ' class="row-cancelled"' : "") + '><td><strong>' + esc(p.receipt_number) + '</strong></td>' +
                    '<td>' + schoolFormatDate(p.paid_at) + '</td>' +
                    '<td>' + esc(p.fee_name || "Versement libre") + '</td>' +
                    '<td><span class="money-cell">' + schoolFormatMoney(p.amount) + '</span></td>' +
                    '<td>' + esc(SCHOOL_PAYMENT_METHODS[p.method] || p.method) + '</td>' +
                    '<td><span class="status-pill ' + p.status + '">' + (cancelled ? "Annulé" : "Payé") + '</span></td>' +
                    '<td><a class="row-action-btn" href="receipt.html?id=' + p.id + '" title="Reçu"><i class="fa-solid fa-receipt"></i></a></td></tr>';
            }).join("")
            : emptyRow(7, "fa-credit-card", "Aucun paiement enregistré pour cet élève.");

        const upcoming = finance.fees.filter(function (r) { return r.balance > 0; })
            .sort(function (a, b) { return (a.fee.due_date || "9999").localeCompare(b.fee.due_date || "9999"); })
            .slice(0, 5);
        duePanel.innerHTML = upcoming.length
            ? upcoming.map(function (r) {
                const late = r.fee.due_date && r.fee.due_date < today;
                return '<div class="side-list-item"><div><strong>' + esc(r.fee.name) + '</strong>' +
                    '<span class="meta"' + (late ? ' style="color:var(--db-red);"' : "") + '>' + (r.fee.due_date ? (late ? "En retard depuis le " : "Avant le ") + schoolFormatDate(r.fee.due_date) : "Sans date limite") + '</span></div>' +
                    '<span class="money-cell danger">' + schoolFormatMoney(r.balance) + '</span></div>';
            }).join("")
            : '<div class="empty-panel-state"><i class="fa-solid fa-calendar-check"></i>' + (finance.due > 0 ? "Tous les frais sont payés." : "Aucune échéance enregistrée.") + '</div>';
    }

    // ---- Bulletins ----

    function renderBulletins(res) {
        const tbody = document.getElementById("bulletinsTableBody");
        if (res.error) {
            tbody.innerHTML = emptyRow(7, "fa-triangle-exclamation", errorText(res.error, "08_ecolepro_report_cards_schema.sql"));
            return;
        }
        const cards = res.data || [];

        if (cards.length) {
            document.getElementById("statLastBulletin").textContent = cards[0].general_average === null ? "—" : fmt2(parseFloat(cards[0].general_average)) + "/20";
            document.getElementById("statLastBulletinLabel").textContent = "Dernier bulletin · " + cards[0].period;
        }

        tbody.innerHTML = cards.length
            ? cards.map(function (c) {
                const avg = c.general_average === null ? null : parseFloat(c.general_average);
                const mention = bulletinMention(avg);
                return '<tr><td><strong>' + esc(c.period) + '</strong></td><td>' + esc(c.school_year || "—") + '</td><td>' + esc(c.class_name) + '</td>' +
                    '<td>' + (avg === null ? "—" : '<span class="avg-pill ' + (avg >= 12 ? "good" : avg >= 10 ? "mid" : "bad") + '">' + fmt2(avg) + '</span>') + '</td>' +
                    '<td>' + bulletinFormatRank(c.class_rank, c.class_size) + '</td>' +
                    '<td>' + (mention ? '<span class="mention-badge ' + mention.tone + '">' + esc(mention.label) + '</span>' : "—") + '</td>' +
                    '<td><a class="row-action-btn" href="bulletin-print.html?id=' + c.id + '" title="Voir / imprimer"><i class="fa-solid fa-print"></i></a></td></tr>';
            }).join("")
            : emptyRow(7, "fa-award", 'Aucun bulletin généré. Les bulletins se génèrent dans <a href="bulletins.html">Bulletins</a>.');
    }

    // ---- Parents ----

    function renderParents(res) {
        const panel = document.getElementById("parentsPanel");
        const links = res.error ? [] : (res.data || []).filter(function (l) { return l.parents; });

        if (!links.length) {
            // Repli : contact saisi directement sur la fiche élève
            panel.innerHTML = (student.parent_phone || student.parent_email)
                ? '<div class="side-list-item"><div><strong>Contact parent</strong><span class="meta">' + esc([student.parent_phone, student.parent_email].filter(Boolean).join(" · ")) + '</span></div></div>' +
                  '<div class="muted-cell" style="padding-top:6px;">Aucune fiche parent liée. <a href="parents.html">Créer la fiche</a></div>'
                : '<div class="empty-panel-state"><i class="fa-solid fa-people-roof"></i>' + (res.error ? errorText(res.error, "12_ecolepro_parents_schema.sql") : "Aucun parent rattaché.") + '</div>';
            return;
        }

        links.sort(function (a, b) { return (b.is_primary === true) - (a.is_primary === true); });
        panel.innerHTML = links.map(function (l) {
            const p = l.parents;
            return '<div class="side-list-item"><div><strong>' + esc(schoolFullName(p)) + '</strong>' +
                '<span class="meta">' + esc(l.relationship) + (l.is_primary ? " · contact principal" : "") + '</span>' +
                '<span class="meta">' + esc([p.phone, p.email].filter(Boolean).join(" · ") || "—") + '</span></div>' +
                (p.phone ? '<a class="row-action-btn" href="tel:' + esc(p.phone.replace(/\s/g, "")) + '" title="Appeler"><i class="fa-solid fa-phone"></i></a>' : "") +
            '</div>';
        }).join("");
    }

    function renderAvatar() {
        const wrap = document.getElementById("profileAvatarWrap");
        const existingImg = wrap.querySelector("img.avatar-photo");
        if (existingImg) existingImg.remove();

        const span = document.getElementById("profileAvatar");
        if (student.photo_url) {
            const img = document.createElement("img");
            img.src = student.photo_url;
            img.alt = student.first_name + " " + student.last_name;
            img.className = "avatar-photo";
            wrap.insertBefore(img, span);
            span.style.display = "none";
        } else {
            span.style.display = "block";
            span.textContent = initialsOf(student.first_name, student.last_name);
        }

        document.getElementById("photoAddText").textContent = student.photo_url ? "Changer la photo" : "Ajouter une photo";
        document.getElementById("photoRemoveBtn").style.display = student.photo_url ? "inline-flex" : "none";
    }

    /* =========================================
       ENVOI DE LA PHOTO DE PROFIL
    ========================================= */

    document.getElementById("profilePhotoInput").addEventListener("change", async function (event) {
        const file = event.target.files[0];
        if (!file) return;

        const wrap = document.getElementById("profileAvatarWrap");
        wrap.classList.add("uploading");

        try {
            const publicUrl = await ecoleProUploadProfilePhoto(
                ecoleProClient, "students", student.school_id, student.id, file
            );

            const { error } = await ecoleProClient
                .from("students")
                .update({ photo_url: publicUrl })
                .eq("id", student.id);

            if (error) throw error;

            student.photo_url = publicUrl;
            renderAvatar();
        } catch (err) {
            alert("Erreur lors de l'envoi de la photo : " + err.message);
        } finally {
            wrap.classList.remove("uploading");
            event.target.value = "";
        }
    });

    document.getElementById("photoRemoveBtn").addEventListener("click", async function () {
        if (!student.photo_url) return;
        if (!confirm("Retirer la photo de " + student.first_name + " " + student.last_name + " ?")) return;

        const wrap = document.getElementById("profileAvatarWrap");
        wrap.classList.add("uploading");

        try {
            const { error } = await ecoleProClient
                .from("students")
                .update({ photo_url: null })
                .eq("id", student.id);

            if (error) throw error;

            // Le fichier lui-même est supprimé après coup : si ça échoue,
            // la fiche est déjà correcte (le prochain envoi l'écrasera).
            await ecoleProDeleteProfilePhoto(ecoleProClient, "students", student.school_id, student.id);

            student.photo_url = null;
            renderAvatar();
        } catch (err) {
            alert("Erreur lors de la suppression de la photo : " + err.message);
        } finally {
            wrap.classList.remove("uploading");
        }
    });

    function renderStudent() {
        document.getElementById("generateCardBtn").href = "student-card.html?id=" + student.id;
        renderAvatar();
        document.getElementById("profileName").textContent = student.first_name + " " + student.last_name;
        document.getElementById("profileMatricule").textContent = student.matricule;

        const statusPill = document.getElementById("profileStatusPill");
        statusPill.textContent = student.status === "actif" ? "Actif" : "Inactif";
        statusPill.className = "status-pill " + student.status;

        document.getElementById("infoBirthDate").textContent = formatDate(student.birth_date);
        document.getElementById("infoSex").textContent = student.sex === "M" ? "Masculin" : student.sex === "F" ? "Féminin" : "—";
        document.getElementById("infoClass").textContent = student.class_name || "—";
        document.getElementById("infoCreatedAt").textContent = formatDate(student.created_at);
        document.getElementById("infoParentPhone").textContent = student.parent_phone || "—";
        document.getElementById("infoParentEmail").textContent = student.parent_email || "—";
        document.getElementById("infoAddress").textContent = student.address || "—";

        // Duplique les infos dans l'onglet "Informations"
        const infoTabGrid = document.getElementById("infoTabGrid");
        infoTabGrid.innerHTML = [
            ["Prénom", student.first_name],
            ["Nom", student.last_name],
            ["Matricule", student.matricule],
            ["Date de naissance", formatDate(student.birth_date)],
            ["Sexe", student.sex === "M" ? "Masculin" : "Féminin"],
            ["Classe", student.class_name || "—"],
            ["Téléphone parent", student.parent_phone || "—"],
            ["Email parent", student.parent_email || "—"],
            ["Adresse", student.address || "—"],
            ["Statut", student.status === "actif" ? "Actif" : "Inactif"],
            ["Inscrit le", formatDate(student.created_at)]
        ].map(function (row) {
            return '<div class="info-item"><span class="info-label" style="min-width:160px;">' + row[0] + '</span><span class="info-value">' + row[1] + '</span></div>';
        }).join("");
    }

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
       MODALE MODIFIER
    ========================================= */

    const editModal = document.getElementById("editStudentModal");

    /** Classes existantes (un élève est toujours dans une classe qui existe : elle porte ses frais). */
    async function fillClassSelect() {
        const { data } = await ecoleProClient.from("classes").select("name").eq("school_id", student.school_id).eq("status", "active");
        const names = schoolSortClassNames((data || []).map(function (c) { return c.name; }));
        // Ancienne valeur saisie à la main, absente des classes : affichée pour ne pas la perdre en silence
        if (student.class_name && names.indexOf(student.class_name) === -1) names.unshift(student.class_name);
        document.getElementById("editClass").innerHTML = names.map(function (n) {
            const unknown = n === student.class_name && (data || []).every(function (c) { return c.name !== n; });
            return '<option value="' + schoolEscape(n) + '">' + schoolEscape(n) + (unknown ? " (classe inexistante — à corriger)" : "") + '</option>';
        }).join("");
        document.getElementById("editClass").value = student.class_name || "";
    }

    async function openEditModal() {
        await fillClassSelect();
        document.getElementById("editFirstName").value = student.first_name || "";
        document.getElementById("editLastName").value = student.last_name || "";
        document.getElementById("editBirthDate").value = student.birth_date || "";
        document.getElementById("editSex").value = student.sex || "M";
        document.getElementById("editClass").value = student.class_name || "";
        document.getElementById("editStatus").value = student.status || "actif";
        document.getElementById("editParentPhone").value = student.parent_phone || "";
        document.getElementById("editParentEmail").value = student.parent_email || "";
        document.getElementById("editAddress").value = student.address || "";
        document.getElementById("editStudentMsg").classList.remove("show");
        editModal.classList.add("show");
    }

    function closeEditModal() {
        editModal.classList.remove("show");
    }

    document.getElementById("editStudentBtn").addEventListener("click", openEditModal);
    document.getElementById("closeEditModalBtn").addEventListener("click", closeEditModal);
    document.getElementById("cancelEditBtn").addEventListener("click", closeEditModal);
    editModal.addEventListener("click", function (e) { if (e.target === editModal) closeEditModal(); });

    document.getElementById("editStudentForm").addEventListener("submit", async function (event) {
        event.preventDefault();

        const submitBtn = document.getElementById("submitEditBtn");
        submitBtn.disabled = true;
        submitBtn.textContent = "Enregistrement...";

        const payload = {
            first_name: document.getElementById("editFirstName").value.trim(),
            last_name: document.getElementById("editLastName").value.trim(),
            birth_date: document.getElementById("editBirthDate").value || null,
            sex: document.getElementById("editSex").value,
            class_name: document.getElementById("editClass").value.trim(),
            status: document.getElementById("editStatus").value,
            parent_phone: document.getElementById("editParentPhone").value.trim(),
            parent_email: document.getElementById("editParentEmail").value.trim(),
            address: document.getElementById("editAddress").value.trim()
        };

        const { error } = await ecoleProClient.from("students").update(payload).eq("id", studentId);

        submitBtn.disabled = false;
        submitBtn.innerHTML = '<i class="fa-solid fa-check"></i> Enregistrer';

        const msg = document.getElementById("editStudentMsg");
        if (error) {
            msg.textContent = "Erreur : " + error.message;
            msg.className = "settings-msg show error";
            return;
        }

        msg.textContent = "Élève mis à jour avec succès.";
        msg.className = "settings-msg show success";
        student = Object.assign(student, payload);
        renderStudent();
        loadModules(); // la classe a pu changer : frais applicables différents
        setTimeout(closeEditModal, 900);
    });

    loadStudent();

});
