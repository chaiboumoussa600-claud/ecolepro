/* =========================================================================
   ÉCOLEPRO — school-utils.js
   Fonctions partagées par les modules Parents, Frais scolaires, Paiements,
   Présences, Rapports, le tableau de bord et la fiche élève : mêmes règles
   de calcul partout (soldes, taux de présence...).
========================================================================= */

/* =========================================
   AFFICHAGE
========================================= */

function schoolEscape(value) {
    return String(value == null ? "" : value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function schoolFormatMoney(value) {
    const n = Math.round(parseFloat(value) || 0);
    return n.toLocaleString("fr-FR") + " FCFA";
}

function schoolFormatDate(iso) {
    if (!iso) return "—";
    // Une date "AAAA-MM-JJ" est lue en heure locale (sinon décalage d'un jour selon le fuseau)
    const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(iso + "T00:00:00") : new Date(iso);
    return d.toLocaleDateString("fr-FR");
}

/** Date du jour au format AAAA-MM-JJ (heure locale, pas UTC). */
function schoolTodayIso() {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

function schoolInitials(first, last) {
    return (((first || "?")[0] || "?") + ((last || "?")[0] || "?")).toUpperCase();
}

function schoolFullName(person) {
    if (!person) return "—";
    return ((person.first_name || "") + " " + (person.last_name || "")).trim() || "—";
}

/** Tri alphabétique nom puis prénom (comme sur une liste d'appel). */
function schoolSortByName(a, b) {
    return ((a.last_name || "") + " " + (a.first_name || "")).localeCompare((b.last_name || "") + " " + (b.first_name || ""), "fr");
}

function schoolSortClassNames(names) {
    return names.slice().sort(function (a, b) { return a.localeCompare(b, "fr", { numeric: true }); });
}

/** Année scolaire en cours : bascule en septembre (oct. 2026 -> 2026-2027). */
function schoolCurrentYear() {
    const now = new Date();
    const start = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
    return start + "-" + (start + 1);
}

/** "2026-2027" -> { from: "2026-09-01", to: "2027-08-31" }, ou null si le format est inconnu. */
function schoolYearRange(year) {
    const start = parseInt(String(year || "").slice(0, 4), 10);
    if (!start) return null;
    return { from: start + "-09-01", to: (start + 1) + "-08-31" };
}

function schoolDownloadCsv(filename, headers, rows) {
    const csv = [headers].concat(rows).map(function (row) {
        return row.map(function (v) { return '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"'; }).join(",");
    }).join("\n");
    const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
}

/* =========================================
   SESSION + SIDEBAR
========================================= */

/**
 * Garde d'authentification commune : redirige vers login.html sans
 * session, remplit la carte utilisateur de la sidebar, renvoie le profil
 * (avec l'école dans profile.schools) ou null.
 */
async function schoolRequireSession() {
    const { data: sessionData } = await ecoleProClient.auth.getSession();
    if (!sessionData.session) {
        window.location.href = "login.html";
        return null;
    }

    const { data: profile, error } = await ecoleProClient
        .from("profiles")
        .select("*, schools(*)")
        .eq("id", sessionData.session.user.id)
        .single();

    if (error || !profile) {
        window.location.href = "login.html";
        return null;
    }

    const initials = (profile.full_name || "?").split(" ").map(function (w) { return w[0]; }).slice(0, 2).join("").toUpperCase();
    const avatar = document.getElementById("sidebarAvatar");
    const name = document.getElementById("sidebarName");
    if (avatar) avatar.textContent = initials || "?";
    if (name) name.textContent = profile.full_name || "—";

    return profile;
}

/**
 * Supabase renvoie au plus 1000 lignes par requête : on lit par pages
 * pour ne rien perdre (paiements, présences...).
 */
async function schoolFetchAll(buildQuery) {
    const pageSize = 1000;
    let rows = [];
    for (let from = 0; ; from += pageSize) {
        const { data, error } = await buildQuery().range(from, from + pageSize - 1);
        if (error) return { data: rows, error: error };
        rows = rows.concat(data || []);
        if (!data || data.length < pageSize) return { data: rows, error: null };
    }
}

/**
 * Bandeau d'erreur en haut de page, avec le script SQL à exécuter si la
 * table n'existe pas encore. checks : [{ res, label, script }]
 */
function schoolShowLoadErrors(checks) {
    let banner = document.getElementById("schoolLoadError");
    const failed = checks.filter(function (c) { return c.res && c.res.error; });

    if (!failed.length) {
        if (banner) banner.remove();
        return false;
    }

    if (!banner) {
        banner = document.createElement("div");
        banner.id = "schoolLoadError";
        banner.className = "bulletin-load-error";
        const header = document.querySelector(".dash-content .page-header") || document.querySelector(".dash-content").firstElementChild;
        header.parentNode.insertBefore(banner, header.nextSibling);
    }

    banner.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i><div>' +
        failed.map(function (c) {
            const missingTable = /schema cache|does not exist|relation/i.test(c.res.error.message);
            return '<div><strong>Impossible de charger les ' + schoolEscape(c.label) + '.</strong> ' +
                (missingTable
                    ? 'La table n\'existe pas dans Supabase : exécutez le script <code>sql/' + schoolEscape(c.script) + '</code> dans l\'éditeur SQL de Supabase.'
                    : schoolEscape(c.res.error.message)) +
                '</div>';
        }).join("") +
        '</div>';
    return true;
}

/* =========================================
   FRAIS & PAIEMENTS
========================================= */

const SCHOOL_FEE_CATEGORIES = {
    inscription: "Inscription",
    scolarite: "Scolarité",
    examen: "Examen",
    fournitures: "Fournitures",
    tenue: "Tenue",
    transport: "Transport",
    cantine: "Cantine",
    autre: "Autre"
};

const SCHOOL_PAYMENT_METHODS = {
    especes: "Espèces",
    mobile_money: "Mobile Money",
    virement: "Virement",
    cheque: "Chèque",
    autre: "Autre"
};

/**
 * Frais actifs qui s'appliquent à un élève : sa scolarité personnelle
 * (fees.student_id, saisie à l'inscription), puis les frais de sa classe
 * ou de toute l'école. Si l'élève a sa propre scolarité pour une année,
 * les frais "scolarite" de classe/école de cette année ne s'appliquent
 * plus à lui (sa scolarité les remplace).
 */
function schoolFeesForStudent(student, fees, schoolYear) {
    const active = fees.filter(function (f) {
        if (f.is_active === false) return false;
        return !(schoolYear && f.school_year && f.school_year !== schoolYear);
    });
    const own = active.filter(function (f) { return f.student_id === student.id; });
    const ownTuitionYears = own.filter(function (f) { return f.category === "scolarite"; })
        .map(function (f) { return f.school_year || ""; });

    return own.concat(active.filter(function (f) {
        if (f.student_id) return false;
        if (f.class_name && f.class_name !== student.class_name) return false;
        if (f.category === "scolarite" && ownTuitionYears.length &&
            (ownTuitionYears.indexOf(f.school_year || "") !== -1 || ownTuitionYears.indexOf("") !== -1)) return false;
        return true;
    }));
}

/** Scolarité personnelle d'un élève pour une année (frais fees.student_id), ou null. */
function schoolStudentTuition(student, fees, schoolYear) {
    return fees.find(function (f) {
        return f.student_id === student.id && f.category === "scolarite" &&
            (!schoolYear || !f.school_year || f.school_year === schoolYear);
    }) || null;
}

/** Montant de scolarité "par défaut" d'une classe : somme de ses frais "scolarite" (classe + école). */
function schoolClassTuitionTotal(className, fees, schoolYear) {
    return fees.filter(function (f) {
        return f.is_active !== false && !f.student_id && f.category === "scolarite" &&
            (!f.class_name || f.class_name === className) &&
            (!schoolYear || !f.school_year || f.school_year === schoolYear);
    }).reduce(function (s, f) { return s + (parseFloat(f.amount) || 0); }, 0);
}

/**
 * Situation financière d'un élève : { due, paid, balance, fees: [...] }.
 * Chaque paiement est d'abord imputé au frais auquel il est rattaché ;
 * ce qui dépasse (ex. 70 000 versés sur une tranche de 50 000), les
 * versements libres et ceux d'un frais qui ne concerne plus l'élève
 * (changement de classe) sont ensuite reportés sur les autres frais
 * restant dus, par ordre d'échéance.
 */
function schoolStudentFinance(student, fees, payments, schoolYear) {
    const applicable = schoolFeesForStudent(student, fees, schoolYear);

    // Seuls les paiements de l'année comptent : ceux d'un frais d'une autre année
    // scolaire, ou les versements libres datés hors de l'année, sont ignorés
    // (sinon la scolarité payée l'an dernier serait déduite de celle de cette année).
    const feeYear = {};
    fees.forEach(function (f) { feeYear[f.id] = f.school_year || ""; });
    const range = schoolYear ? schoolYearRange(schoolYear) : null;
    const studentPayments = payments.filter(function (p) {
        if (p.student_id !== student.id || p.status === "annule") return false;
        if (!schoolYear) return true;
        if (p.fee_id && feeYear[p.fee_id]) return feeYear[p.fee_id] === schoolYear;
        return !range || !p.paid_at || (p.paid_at >= range.from && p.paid_at <= range.to);
    });
    const feeIds = {};
    applicable.forEach(function (f) { feeIds[f.id] = true; });

    const today = schoolTodayIso();
    let credit = 0;

    const feeRows = applicable.map(function (f) {
        const direct = studentPayments
            .filter(function (p) { return p.fee_id === f.id; })
            .reduce(function (s, p) { return s + (parseFloat(p.amount) || 0); }, 0);
        const amount = parseFloat(f.amount) || 0;
        credit += Math.max(0, direct - amount);
        return { fee: f, amount: amount, paid: Math.min(direct, amount) };
    });

    credit += studentPayments
        .filter(function (p) { return !p.fee_id || !feeIds[p.fee_id]; })
        .reduce(function (s, p) { return s + (parseFloat(p.amount) || 0); }, 0);

    // Report du crédit sur les frais restants, échéance la plus proche d'abord
    feeRows.slice().sort(function (a, b) {
        return (a.fee.due_date || "9999").localeCompare(b.fee.due_date || "9999");
    }).forEach(function (r) {
        const take = Math.min(credit, r.amount - r.paid);
        if (take > 0) { r.paid += take; credit -= take; }
    });

    feeRows.forEach(function (r) {
        r.balance = Math.max(0, r.amount - r.paid);
        r.overdue = !!r.fee.due_date && r.fee.due_date < today && r.balance > 0;
    });

    const due = feeRows.reduce(function (s, r) { return s + r.amount; }, 0);
    const paid = studentPayments.reduce(function (s, p) { return s + (parseFloat(p.amount) || 0); }, 0);

    return {
        due: due,
        paid: paid,
        balance: feeRows.reduce(function (s, r) { return s + r.balance; }, 0),
        credit: credit,          // trop-perçu éventuel (versé au-delà de tout ce qui est dû)
        overdue: feeRows.some(function (r) { return r.overdue; }),
        fees: feeRows
    };
}

/** "Soldé", "Partiel", "Impayé", "Aucun frais" — avec la classe CSS de la pastille. */
function schoolFinanceStatus(finance) {
    if (finance.due <= 0) return { label: "Aucun frais", cls: "neutral" };
    if (finance.balance <= 0) return { label: "Soldé", cls: "actif" };
    if (finance.paid > 0) return { label: finance.overdue ? "Partiel (en retard)" : "Partiel", cls: "partiel" };
    return { label: finance.overdue ? "Impayé (en retard)" : "Impayé", cls: "inactif" };
}

/* =========================================
   PRÉSENCES
========================================= */

const SCHOOL_ATTENDANCE_STATUS = {
    present: "Présent",
    absent: "Absent",
    retard: "Retard"
};

/**
 * Statistiques sur une liste d'appels : présents, absences (justifiées ou
 * non), retards, et taux de présence (retard = présent, mais compté à part).
 */
function schoolAttendanceStats(records) {
    const stats = { total: records.length, present: 0, absent: 0, absentJustified: 0, absentUnjustified: 0, late: 0, rate: null };
    records.forEach(function (r) {
        if (r.status === "absent") {
            stats.absent++;
            if (r.justified) stats.absentJustified++; else stats.absentUnjustified++;
        } else if (r.status === "retard") {
            stats.late++;
        } else {
            stats.present++;
        }
    });
    if (stats.total > 0) stats.rate = (stats.present + stats.late) / stats.total * 100;
    return stats;
}

/**
 * Totaux d'appel par élève entre deux dates (fonction SQL attendance_summary,
 * script 14). Renvoie { data: [{ student_id, total, present, absent,
 * absent_justified, late }], error }.
 */
async function schoolFetchAttendanceSummary(from, to) {
    return schoolFetchAll(function () {
        return ecoleProClient.rpc("attendance_summary", { p_from: from, p_to: to }).order("student_id");
    });
}

/** Additionne des lignes de attendance_summary : même forme que schoolAttendanceStats. */
function schoolSumAttendance(rows) {
    const stats = { total: 0, present: 0, absent: 0, absentJustified: 0, absentUnjustified: 0, late: 0, rate: null };
    rows.forEach(function (r) {
        stats.total += r.total;
        stats.present += r.present;
        stats.absent += r.absent;
        stats.absentJustified += r.absent_justified;
        stats.late += r.late;
    });
    stats.absentUnjustified = stats.absent - stats.absentJustified;
    if (stats.total > 0) stats.rate = (stats.present + stats.late) / stats.total * 100;
    return stats;
}

const SCHOOL_DAYS =["", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];
