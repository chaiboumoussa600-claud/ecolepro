/* =========================================================================
   ÉCOLEPRO — reports.js
   Rapports de l'établissement : finances (frais / paiements), assiduité
   (fonction SQL attendance_summary) et résultats scolaires (notes).
   Mêmes règles de calcul que les autres pages : school-utils.js et
   bulletin-utils.js.
========================================================================= */

document.addEventListener("DOMContentLoaded", async function () {

    const esc = schoolEscape;

    let currentSchoolId = null;
    let allStudents = [], allClasses = [], allFees = [], allPayments = [], allGrades = [];
    let monthlyChart = null;

    const profile = await schoolRequireSession();
    if (!profile) return;
    currentSchoolId = profile.school_id;

    /* =========================================
       ANNÉE SCOLAIRE
    ========================================= */

    function yearRange(year) {
        const start = parseInt(String(year).slice(0, 4), 10);
        return { from: start + "-09-01", to: (start + 1) + "-08-31", start: start };
    }

    function populateYears() {
        const select = document.getElementById("yearSelect");
        const years = new Set([schoolCurrentYear()]);
        allFees.forEach(function (f) { if (f.school_year) years.add(f.school_year); });
        allPayments.forEach(function (p) {
            if (!p.paid_at) return;
            const y = parseInt(p.paid_at.slice(0, 4), 10), m = parseInt(p.paid_at.slice(5, 7), 10);
            const start = m >= 9 ? y : y - 1;
            years.add(start + "-" + (start + 1));
        });
        select.innerHTML = Array.from(years).sort().reverse().map(function (y) {
            return '<option value="' + esc(y) + '">Année ' + esc(y) + '</option>';
        }).join("");
        select.value = schoolCurrentYear();
    }

    /* =========================================
       CHARGEMENT
    ========================================= */

    async function loadAll() {
        const [studentsRes, classesRes, feesRes, paymentsRes, gradesRes] = await Promise.all([
            schoolFetchAll(function () { return ecoleProClient.from("students").select("id, first_name, last_name, matricule, class_name, sex, status").eq("school_id", currentSchoolId).order("id"); }),
            ecoleProClient.from("classes").select("*").eq("school_id", currentSchoolId),
            schoolFetchAll(function () { return ecoleProClient.from("fees").select("*").eq("school_id", currentSchoolId).order("id"); }),
            schoolFetchAll(function () { return ecoleProClient.from("school_payments").select("id, student_id, fee_id, amount, method, status, paid_at, class_name").eq("school_id", currentSchoolId).order("id"); }),
            schoolFetchAll(function () { return ecoleProClient.from("grades").select("student_id, class_name, subject, period, score, max_score, coefficient").eq("school_id", currentSchoolId).order("id"); })
        ]);

        schoolShowLoadErrors([
            { res: studentsRes, label: "élèves", script: "03_ecolepro_students_schema.sql" },
            { res: feesRes, label: "frais scolaires", script: "13_ecolepro_fees_payments_schema.sql" },
            { res: paymentsRes, label: "paiements", script: "13_ecolepro_fees_payments_schema.sql" },
            { res: gradesRes, label: "notes", script: "06_ecolepro_grades_schema.sql" }
        ]);

        allStudents = (studentsRes.data || []).sort(schoolSortByName);
        allClasses = classesRes.data || [];
        allFees = feesRes.data || [];
        allPayments = paymentsRes.data || [];
        allGrades = gradesRes.data || [];

        populateYears();
        await renderAll();
    }

    function classNames() {
        const names = new Set(allClasses.map(function (c) { return c.name; }));
        allStudents.forEach(function (s) { if (s.class_name && s.status === "actif") names.add(s.class_name); });
        return schoolSortClassNames(Array.from(names));
    }

    function studentById(id) {
        return allStudents.find(function (s) { return s.id === id; });
    }

    function pctBarHtml(label, pct, valueText, href) {
        const cls = pct >= 80 ? "" : pct >= 50 ? " warn" : " bad";
        return '<div class="report-bar-row">' +
            '<span class="label" title="' + esc(label) + '">' + (href ? '<a href="' + href + '" style="text-decoration:none;">' + esc(label) + '</a>' : esc(label)) + '</span>' +
            '<div class="progress-bar' + cls + '"><span style="width:' + Math.max(0, Math.min(100, pct)) + '%"></span></div>' +
            '<span class="value">' + valueText + '</span>' +
        '</div>';
    }

    function emptyHtml(icon, text) {
        return '<div class="empty-panel-state"><i class="fa-solid ' + icon + '"></i>' + text + '</div>';
    }

    async function renderAll() {
        const year = document.getElementById("yearSelect").value;
        const range = yearRange(year);
        const active = allStudents.filter(function (s) { return s.status === "actif"; });

        renderFinance(year, range, active);
        renderResults(active);
        renderEnrolment(active);
        await renderAttendance(range, active);
    }

    document.getElementById("yearSelect").addEventListener("change", renderAll);
    document.getElementById("periodSelect").addEventListener("change", function () {
        renderResults(allStudents.filter(function (s) { return s.status === "actif"; }));
    });
    document.getElementById("printBtn").addEventListener("click", function () { window.print(); });

    /* =========================================
       FINANCES
    ========================================= */

    function renderFinance(year, range, active) {
        const yearFees = allFees.filter(function (f) { return !f.school_year || f.school_year === year; });
        const yearFeeIds = new Set(yearFees.map(function (f) { return f.id; }));
        const yearPayments = allPayments.filter(function (p) {
            if (p.status === "annule") return false;
            if (p.fee_id) return yearFeeIds.has(p.fee_id);
            return p.paid_at >= range.from && p.paid_at <= range.to;
        });

        const situations = active.map(function (s) {
            return { student: s, finance: schoolStudentFinance(s, yearFees, yearPayments, year) };
        });
        const due = situations.reduce(function (sum, x) { return sum + x.finance.due; }, 0);
        const unpaid = situations.reduce(function (sum, x) { return sum + x.finance.balance; }, 0);
        const collected = yearPayments.reduce(function (sum, p) { return sum + (parseFloat(p.amount) || 0); }, 0);
        const debtors = situations.filter(function (x) { return x.finance.balance > 0; }).length;

        document.getElementById("kpiCollected").textContent = schoolFormatMoney(collected);
        document.getElementById("kpiCollectedSub").textContent = due > 0 ? "Recouvrement : " + Math.round((due - unpaid) / due * 100) + "%" : "Aucun frais défini";
        document.getElementById("kpiUnpaid").textContent = schoolFormatMoney(unpaid);
        document.getElementById("kpiUnpaidSub").textContent = debtors + " élève" + (debtors > 1 ? "s" : "") + " concerné" + (debtors > 1 ? "s" : "");

        // ---- Encaissements par mois (septembre -> août) ----
        const months = [];
        for (let i = 0; i < 12; i++) {
            const m = (8 + i) % 12, y = range.start + (8 + i >= 12 ? 1 : 0);
            months.push({ key: y + "-" + String(m + 1).padStart(2, "0"), label: new Date(y, m, 1).toLocaleDateString("fr-FR", { month: "short" }) });
        }
        const totals = months.map(function (mo) {
            return yearPayments.filter(function (p) { return (p.paid_at || "").slice(0, 7) === mo.key; })
                .reduce(function (s, p) { return s + (parseFloat(p.amount) || 0); }, 0);
        });

        const ctx = document.getElementById("monthlyChart");
        if (window.Chart && ctx) {
            if (monthlyChart) monthlyChart.destroy();
            monthlyChart = new Chart(ctx, {
                type: "bar",
                data: {
                    labels: months.map(function (m) { return m.label; }),
                    datasets: [{ data: totals, backgroundColor: "#4b2fa8", borderRadius: 6, maxBarThickness: 34 }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: { display: false },
                        tooltip: { callbacks: { label: function (c) { return schoolFormatMoney(c.parsed.y); } } }
                    },
                    scales: {
                        x: { grid: { display: false }, ticks: { font: { family: "DM Sans", size: 11.5 }, color: "#9aa2b1" } },
                        y: {
                            beginAtZero: true,
                            grid: { color: "#eef1f6" },
                            ticks: {
                                font: { family: "DM Sans", size: 11.5 }, color: "#9aa2b1",
                                callback: function (v) { return v >= 1000000 ? (v / 1000000) + "M" : v >= 1000 ? (v / 1000) + "K" : v; }
                            }
                        }
                    }
                }
            });
        }

        // ---- Recouvrement par classe ----
        const byClass = classNames().map(function (c) {
            const list = situations.filter(function (x) { return x.student.class_name === c; });
            const d = list.reduce(function (s, x) { return s + x.finance.due; }, 0);
            const b = list.reduce(function (s, x) { return s + x.finance.balance; }, 0);
            return { name: c, due: d, paid: d - b };
        }).filter(function (c) { return c.due > 0; });

        document.getElementById("recoveryByClass").innerHTML = byClass.length
            ? byClass.map(function (c) {
                const pct = c.paid / c.due * 100;
                return pctBarHtml(c.name, pct, Math.round(pct) + "% · reste " + schoolFormatMoney(c.due - c.paid).replace(" FCFA", ""));
            }).join("")
            : emptyHtml("fa-sack-dollar", "Aucun frais défini pour cette année.");

        // ---- Par mode de paiement ----
        const byMethod = Object.keys(SCHOOL_PAYMENT_METHODS).map(function (k) {
            return { label: SCHOOL_PAYMENT_METHODS[k], total: yearPayments.filter(function (p) { return p.method === k; }).reduce(function (s, p) { return s + (parseFloat(p.amount) || 0); }, 0) };
        }).filter(function (m) { return m.total > 0; }).sort(function (a, b) { return b.total - a.total; });

        document.getElementById("byMethod").innerHTML = byMethod.length
            ? byMethod.map(function (m) { return pctBarHtml(m.label, m.total / collected * 100, schoolFormatMoney(m.total)); }).join("")
            : emptyHtml("fa-credit-card", "Aucun paiement sur cette année.");

        // ---- Plus gros impayés ----
        const top = situations.filter(function (x) { return x.finance.balance > 0; })
            .sort(function (a, b) { return b.finance.balance - a.finance.balance; }).slice(0, 8);

        document.getElementById("topUnpaid").innerHTML = top.length
            ? top.map(function (x) {
                return '<div class="side-list-item"><div><a href="student-detail.html?id=' + x.student.id + '&tab=paiements" style="text-decoration:none;font-weight:600;">' + esc(schoolFullName(x.student)) + '</a>' +
                    '<span class="meta">' + esc(x.student.class_name || "—") + ' · payé ' + schoolFormatMoney(x.finance.paid) + ' / ' + schoolFormatMoney(x.finance.due) + '</span></div>' +
                    '<span class="money-cell danger">' + schoolFormatMoney(x.finance.balance) + '</span></div>';
            }).join("")
            : emptyHtml("fa-circle-check", "Aucun impayé : tous les élèves sont à jour.");
    }

    /* =========================================
       ASSIDUITÉ
    ========================================= */

    async function renderAttendance(range, active) {
        const to = range.to < schoolTodayIso() ? range.to : schoolTodayIso();
        const res = await schoolFetchAttendanceSummary(range.from, to);

        if (res.error) {
            const missing = /function|schema cache|does not exist/i.test(res.error.message);
            const text = missing ? "Exécutez le script sql/14_ecolepro_attendance_schema.sql dans Supabase." : esc(res.error.message);
            document.getElementById("attendanceByClass").innerHTML = emptyHtml("fa-triangle-exclamation", text);
            document.getElementById("topAbsent").innerHTML = "";
            document.getElementById("kpiAttendance").textContent = "—";
            return;
        }

        const rows = res.data || [];
        const global = schoolSumAttendance(rows);
        document.getElementById("kpiAttendance").textContent = global.rate === null ? "—" : global.rate.toFixed(1).replace(".", ",") + "%";
        document.getElementById("kpiAttendanceSub").textContent = global.total ? global.absent + " absences, " + global.late + " retards" : "Aucun appel enregistré";

        const byClass = classNames().map(function (c) {
            const ids = new Set(active.filter(function (s) { return s.class_name === c; }).map(function (s) { return s.id; }));
            const stats = schoolSumAttendance(rows.filter(function (r) { return ids.has(r.student_id); }));
            return { name: c, stats: stats };
        }).filter(function (c) { return c.stats.total > 0; });

        document.getElementById("attendanceByClass").innerHTML = byClass.length
            ? byClass.map(function (c) {
                return pctBarHtml(c.name, c.stats.rate, c.stats.rate.toFixed(1).replace(".", ",") + "% · " + c.stats.absent + " abs.", "attendance.html?class=" + encodeURIComponent(c.name));
            }).join("")
            : emptyHtml("fa-calendar-check", "Aucun appel enregistré sur cette année.");

        const top = rows.map(function (r) { return { row: r, student: studentById(r.student_id) }; })
            .filter(function (x) { return x.student && (x.row.absent - x.row.absent_justified) > 0; })
            .sort(function (a, b) { return (b.row.absent - b.row.absent_justified) - (a.row.absent - a.row.absent_justified); })
            .slice(0, 8);

        document.getElementById("topAbsent").innerHTML = top.length
            ? top.map(function (x) {
                const unjustified = x.row.absent - x.row.absent_justified;
                return '<div class="side-list-item"><div><a href="student-detail.html?id=' + x.student.id + '&tab=presences" style="text-decoration:none;font-weight:600;">' + esc(schoolFullName(x.student)) + '</a>' +
                    '<span class="meta">' + esc(x.student.class_name || "—") + ' · ' + x.row.late + ' retard' + (x.row.late > 1 ? "s" : "") + ', ' + x.row.absent_justified + ' abs. justifiée' + (x.row.absent_justified > 1 ? "s" : "") + '</span></div>' +
                    '<span class="status-pill absent">' + unjustified + ' non justifiée' + (unjustified > 1 ? "s" : "") + '</span></div>';
            }).join("")
            : emptyHtml("fa-circle-check", "Aucune absence non justifiée.");
    }

    /* =========================================
       RÉSULTATS SCOLAIRES
    ========================================= */

    function renderResults(active) {
        const period = document.getElementById("periodSelect").value;
        const grades = allGrades.filter(function (g) { return !period || g.period === period; });

        const byStudent = {};
        grades.forEach(function (g) { (byStudent[g.student_id] = byStudent[g.student_id] || []).push(g); });

        const averages = active.filter(function (s) { return byStudent[s.id]; }).map(function (s) {
            return { student: s, avg: bulletinGeneralAverage(byStudent[s.id]) };
        }).filter(function (x) { return x.avg !== null; });

        if (averages.length) {
            const mean = averages.reduce(function (s, x) { return s + x.avg; }, 0) / averages.length;
            const passed = averages.filter(function (x) { return x.avg >= 10; }).length;
            document.getElementById("kpiAverage").textContent = mean.toFixed(2).replace(".", ",") + " /20";
            document.getElementById("kpiAverageSub").textContent = "Réussite : " + Math.round(passed / averages.length * 100) + "%";
        } else {
            document.getElementById("kpiAverage").textContent = "—";
            document.getElementById("kpiAverageSub").textContent = "Aucune note" + (period ? " pour cette période" : "");
        }

        const rows = classNames().map(function (c) {
            const list = averages.filter(function (x) { return x.student.class_name === c; }).sort(function (a, b) { return b.avg - a.avg; });
            return { name: c, list: list };
        }).filter(function (c) { return c.list.length; });

        const tbody = document.getElementById("resultsByClass");
        if (!rows.length) {
            tbody.innerHTML = '<tr><td colspan="6"><div class="table-empty-state"><i class="fa-solid fa-file-lines"></i>Aucune note' + (period ? " pour " + esc(period) : "") + '. Les notes se saisissent dans <a href="notes.html">Notes</a>.</div></td></tr>';
            return;
        }

        tbody.innerHTML = rows.map(function (c) {
            const mean = c.list.reduce(function (s, x) { return s + x.avg; }, 0) / c.list.length;
            const passRate = c.list.filter(function (x) { return x.avg >= 10; }).length / c.list.length * 100;
            const best = c.list[0], worst = c.list[c.list.length - 1];
            const pillCls = mean >= 12 ? "good" : mean >= 10 ? "mid" : "bad";
            return '<tr>' +
                '<td><strong>' + esc(c.name) + '</strong></td>' +
                '<td>' + c.list.length + '</td>' +
                '<td><span class="avg-pill ' + pillCls + '">' + mean.toFixed(2).replace(".", ",") + '</span></td>' +
                '<td style="min-width:160px;">' + pctBarHtml("", passRate, Math.round(passRate) + "%").replace('class="report-bar-row"', 'class="report-bar-row" style="grid-template-columns:0 1fr 50px;"') + '</td>' +
                '<td>' + esc(schoolFullName(best.student)) + ' <span class="muted-cell">(' + best.avg.toFixed(2).replace(".", ",") + ')</span></td>' +
                '<td>' + esc(schoolFullName(worst.student)) + ' <span class="muted-cell">(' + worst.avg.toFixed(2).replace(".", ",") + ')</span></td>' +
            '</tr>';
        }).join("");
    }

    /* =========================================
       EFFECTIFS
    ========================================= */

    function renderEnrolment(active) {
        const boys = active.filter(function (s) { return s.sex === "M"; }).length;
        document.getElementById("kpiStudents").textContent = active.length.toLocaleString("fr-FR");
        document.getElementById("kpiStudentsSub").textContent = active.length ? boys + " garçons · " + (active.length - boys) + " filles" : "";

        const rows = classNames().map(function (c) {
            const list = active.filter(function (s) { return s.class_name === c; });
            const cls = allClasses.find(function (x) { return x.name === c; });
            return {
                name: c,
                boys: list.filter(function (s) { return s.sex === "M"; }).length,
                girls: list.filter(function (s) { return s.sex === "F"; }).length,
                total: list.length,
                capacity: cls && cls.capacity ? cls.capacity : null
            };
        });

        const tbody = document.getElementById("enrolmentByClass");
        if (!rows.length) {
            tbody.innerHTML = '<tr><td colspan="6"><div class="table-empty-state"><i class="fa-solid fa-school"></i>Aucune classe.</div></td></tr>';
            return;
        }

        tbody.innerHTML = rows.map(function (r) {
            const fill = r.capacity ? r.total / r.capacity * 100 : null;
            return '<tr>' +
                '<td><strong>' + esc(r.name) + '</strong></td>' +
                '<td>' + r.boys + '</td>' +
                '<td>' + r.girls + '</td>' +
                '<td><strong>' + r.total + '</strong></td>' +
                '<td>' + (r.capacity || "—") + '</td>' +
                '<td>' + (fill === null ? '<span class="muted-cell">Capacité non renseignée</span>' : Math.round(fill) + "%" + (fill > 100 ? ' <span class="status-pill absent">Surchargée</span>' : "")) + '</td>' +
            '</tr>';
        }).join("") +
        '<tr><td><strong>Total</strong></td><td><strong>' + rows.reduce(function (s, r) { return s + r.boys; }, 0) + '</strong></td>' +
            '<td><strong>' + rows.reduce(function (s, r) { return s + r.girls; }, 0) + '</strong></td>' +
            '<td><strong>' + rows.reduce(function (s, r) { return s + r.total; }, 0) + '</strong></td><td></td><td></td></tr>';
    }

    loadAll();

});
