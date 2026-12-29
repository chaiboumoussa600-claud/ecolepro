/* =========================================================================
   ÉCOLEPRO — bulletin-utils.js
   Calculs partagés par bulletins.html (génération) et bulletin-print.html
   (impression) : les deux pages utilisent exactement les mêmes règles.
========================================================================= */

function bulletinEscape(value) {
    return String(value == null ? "" : value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

/** Note ramenée sur 20, quel que soit le barème (ex. 8/10 -> 16/20). */
function bulletinScoreOn20(grade) {
    const max = parseFloat(grade.max_score) || 20;
    return parseFloat(grade.score) / max * 20;
}

/** Moyenne pondérée par coefficient, sur 20. null si aucune note. */
function bulletinWeightedAverage(grades) {
    let points = 0, coefs = 0;
    grades.forEach(function (g) {
        const coef = parseFloat(g.coefficient) || 1;
        points += bulletinScoreOn20(g) * coef;
        coefs += coef;
    });
    return coefs > 0 ? points / coefs : null;
}

/**
 * Moyenne par matière : [{ subject, average, coefficient }], triée par nom.
 * Le coefficient est saisi par évaluation (page Notes) : celui d'une
 * matière est la somme des coefficients de ses évaluations.
 */
function bulletinSubjectAverages(grades) {
    const bySubject = {};
    grades.forEach(function (g) {
        (bySubject[g.subject] = bySubject[g.subject] || []).push(g);
    });
    return Object.keys(bySubject).sort(function (a, b) { return a.localeCompare(b, "fr"); }).map(function (subject) {
        const list = bySubject[subject];
        return {
            subject: subject,
            average: bulletinWeightedAverage(list),
            coefficient: list.reduce(function (sum, g) { return sum + (parseFloat(g.coefficient) || 1); }, 0),
            count: list.length
        };
    });
}

/**
 * Moyenne générale = moyenne de toutes les évaluations pondérée par leur
 * coefficient (même règle qu'avant ; équivaut à la moyenne des matières
 * pondérée par leur coefficient total).
 */
function bulletinGeneralAverage(grades) {
    return bulletinWeightedAverage(grades);
}

/**
 * Rangs avec ex æquo : deux moyennes égales (au centième) ont le même rang,
 * et le rang suivant est sauté (1, 2, 2, 4).
 * items : [{ id, avg }] -> { id: rang }
 */
function bulletinRanks(items) {
    const sorted = items.slice().sort(function (a, b) { return b.avg - a.avg; });
    const ranks = {};
    sorted.forEach(function (item, i) {
        const prev = sorted[i - 1];
        ranks[item.id] = (prev && Math.round(prev.avg * 100) === Math.round(item.avg * 100))
            ? ranks[prev.id]
            : i + 1;
    });
    return ranks;
}

function bulletinFormatRank(rank, size) {
    if (!rank) return "—";
    return (rank === 1 ? "1er" : rank + "e") + (size ? " / " + size : "");
}

function bulletinAppreciation(avg) {
    if (avg === null || avg === undefined || isNaN(avg)) return "—";
    if (avg >= 16) return "Excellent";
    if (avg >= 14) return "Très bien";
    if (avg >= 12) return "Bien";
    if (avg >= 10) return "Assez bien";
    if (avg >= 8) return "Passable";
    return "Insuffisant";
}

/** Distinction du conseil de classe, selon la moyenne générale. */
function bulletinMention(avg) {
    if (avg === null || avg === undefined || isNaN(avg)) return null;
    if (avg >= 16) return { label: "Félicitations", tone: "gold" };
    if (avg >= 14) return { label: "Encouragements", tone: "green" };
    if (avg >= 12) return { label: "Tableau d'honneur", tone: "blue" };
    if (avg >= 10) return { label: "Passable", tone: "gray" };
    if (avg >= 8) return { label: "Avertissement travail", tone: "orange" };
    return { label: "Blâme travail", tone: "red" };
}

/** Appréciation générale proposée (modifiable avant enregistrement). */
function bulletinSuggestComment(avg) {
    if (avg === null || avg === undefined || isNaN(avg)) return "";
    if (avg >= 16) return "Excellent trimestre. Travail remarquable et sérieux, félicitations. Continuez ainsi.";
    if (avg >= 14) return "Très bon trimestre. Élève sérieux(se) et appliqué(e). Encouragements à poursuivre ces efforts.";
    if (avg >= 12) return "Bon trimestre. Les résultats sont satisfaisants ; il est possible de faire encore mieux.";
    if (avg >= 10) return "Trimestre juste satisfaisant. Des efforts supplémentaires sont nécessaires pour progresser.";
    if (avg >= 8) return "Résultats insuffisants. Un travail plus régulier est indispensable au prochain trimestre.";
    return "Trimestre très difficile. Un travail sérieux et un suivi rapproché sont nécessaires.";
}

/** Année scolaire en cours : bascule en septembre (oct. 2026 -> 2026-2027). */
function bulletinCurrentSchoolYear() {
    const now = new Date();
    const start = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
    return start + "-" + (start + 1);
}
