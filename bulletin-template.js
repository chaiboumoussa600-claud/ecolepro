/* =========================================================================
   ÉCOLEPRO — bulletin-template.js
   Modèles de bulletin personnalisés (collés dans Paramètres).
   Partagé par settings.html (aperçu) et bulletin-print.html (impression).
   Nécessite card-template.js (moteur de modèle) et bulletin-utils.js
   (calculs). Comme pour la carte, le modèle est TOUJOURS affiché dans une
   iframe sandbox : aucun script exécuté, aucun accès à la session.
========================================================================= */

// Page A4 à 96 dpi (210 × 297 mm), légèrement arrondie vers le bas pour
// qu'un bulletin ne déborde jamais sur une 2e page à l'impression.
const ECOLEPRO_BULLETIN_WIDTH = 793;
const ECOLEPRO_BULLETIN_HEIGHT = 1120;

const ECOLEPRO_BULLETIN_PLACEHOLDERS = [
    { key: "ecole", desc: "Nom de l'école" },
    { key: "ville", desc: "Ville de l'école" },
    { key: "telephone_ecole", desc: "Téléphone de l'école" },
    { key: "nom", desc: "Nom de famille (majuscules)" },
    { key: "prenom", desc: "Prénom" },
    { key: "matricule", desc: "Matricule" },
    { key: "date_naissance", desc: "Date de naissance" },
    { key: "classe", desc: "Classe" },
    { key: "periode", desc: "Période (ex. 1er Trimestre)" },
    { key: "annee", desc: "Année scolaire" },
    { key: "tableau_notes", desc: "Tableau des notes par matière (HTML, classe \"notes\")" },
    { key: "moyenne", desc: "Moyenne générale (ex. 14.56)" },
    { key: "rang", desc: "Rang (ex. 1er)" },
    { key: "effectif", desc: "Effectif de la classe" },
    { key: "mention", desc: "Distinction (Félicitations...)" },
    { key: "appreciation", desc: "Appréciation du conseil de classe" },
    { key: "assiduite", desc: "Assiduité (absences...)" },
    { key: "total_coef", desc: "Total des coefficients" },
    { key: "total_points", desc: "Total des points" },
    { key: "photo", desc: "Photo (balise <img class=\"photo\">, ou initiales)" }
];

const ECOLEPRO_DEFAULT_BULLETIN_TEMPLATE = [
    '<style>',
    '  * { box-sizing: border-box; margin: 0; padding: 0; }',
    '  body { font-family: Arial, Helvetica, sans-serif; color: #1f2937; }',
    '  .page { padding: 40px 46px; height: 100%; display: flex; flex-direction: column; }',
    '',
    '  .head { display: flex; justify-content: space-between; align-items: flex-end;',
    '          padding-bottom: 14px; border-bottom: 4px double #0f766e; }',
    '  .school { font-size: 20px; font-weight: 800; color: #0f766e; }',
    '  .meta { font-size: 12px; color: #6b7280; margin-top: 3px; }',
    '  .title { text-align: right; }',
    '  .title h1 { font-size: 22px; letter-spacing: 2px; color: #111827; }',
    '  .title span { font-size: 13px; color: #6b7280; }',
    '',
    '  .student { display: flex; gap: 18px; align-items: center; margin: 20px 0;',
    '             padding: 14px 18px; background: #f0fdfa; border-radius: 10px; }',
    '  .photo { width: 70px; height: 70px; border-radius: 50%; object-fit: cover; flex-shrink: 0; }',
    '  .photo-fallback { background: #0f766e; color: #fff; display: flex; align-items: center;',
    '                    justify-content: center; font-size: 24px; font-weight: 800; }',
    '  .grid { flex: 1; display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }',
    '  .label { font-size: 10px; font-weight: 700; color: #6b7280; text-transform: uppercase; }',
    '  .value { font-size: 14px; font-weight: 700; margin-top: 2px; }',
    '',
    '  /* Tableau généré par {{tableau_notes}} */',
    '  table.notes { width: 100%; border-collapse: collapse; font-size: 13px; }',
    '  table.notes th { background: #0f766e; color: #fff; padding: 9px 10px; text-align: left;',
    '                   font-size: 11px; text-transform: uppercase; }',
    '  table.notes td { padding: 8px 10px; border-bottom: 1px solid #e5e7eb; }',
    '  table.notes .num { text-align: center; }',
    '  table.notes .low { color: #dc2626; font-weight: 700; }',
    '  table.notes tr.total td { font-weight: 800; background: #f0fdfa; border-top: 2px solid #0f766e; }',
    '',
    '  .summary { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 20px 0; }',
    '  .box { border: 1.5px solid #d1fae5; border-radius: 10px; padding: 12px; text-align: center; }',
    '  .box .big { font-size: 22px; font-weight: 800; color: #0f766e; }',
    '',
    '  .comment { border-left: 4px solid #0f766e; background: #f9fafb; padding: 14px 16px;',
    '             border-radius: 6px; font-size: 13.5px; line-height: 1.5; }',
    '  .signs { margin-top: auto; display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; }',
    '  .sign { border-top: 1px solid #9ca3af; padding-top: 8px; height: 90px;',
    '          font-size: 12px; color: #6b7280; text-align: center; }',
    '</style>',
    '',
    '<div class="page">',
    '  <div class="head">',
    '    <div>',
    '      <div class="school">{{ecole}}</div>',
    '      <div class="meta">{{ville}} · {{telephone_ecole}}</div>',
    '    </div>',
    '    <div class="title">',
    '      <h1>BULLETIN DE NOTES</h1>',
    '      <span>{{periode}} — {{annee}}</span>',
    '    </div>',
    '  </div>',
    '',
    '  <div class="student">',
    '    {{photo}}',
    '    <div class="grid">',
    '      <div><div class="label">Nom et prénom</div><div class="value">{{nom}} {{prenom}}</div></div>',
    '      <div><div class="label">Matricule</div><div class="value">{{matricule}}</div></div>',
    '      <div><div class="label">Classe</div><div class="value">{{classe}}</div></div>',
    '      <div><div class="label">Né(e) le</div><div class="value">{{date_naissance}}</div></div>',
    '    </div>',
    '  </div>',
    '',
    '  {{tableau_notes}}',
    '',
    '  <div class="summary">',
    '    <div class="box"><div class="big">{{moyenne}}</div><div class="label">Moyenne générale</div></div>',
    '    <div class="box"><div class="big">{{rang}}</div><div class="label">Rang</div></div>',
    '    <div class="box"><div class="big">{{effectif}}</div><div class="label">Effectif</div></div>',
    '    <div class="box"><div class="big" style="font-size:15px; padding:5px 0;">{{mention}}</div><div class="label">Distinction</div></div>',
    '  </div>',
    '',
    '  <div class="comment">',
    '    <div class="label" style="margin-bottom:6px;">Appréciation du conseil de classe</div>',
    '    {{appreciation}}',
    '    <div style="margin-top:6px; font-size:12px;"><b>Assiduité :</b> {{assiduite}}</div>',
    '  </div>',
    '',
    '  <div class="signs">',
    '    <div class="sign">Le Directeur / La Directrice</div>',
    '    <div class="sign">Le Professeur Principal</div>',
    '    <div class="sign">Les Parents</div>',
    '  </div>',
    '</div>'
].join("\n");

/** Tableau HTML des notes par matière (variable {{tableau_notes}}). */
function ecoleProBulletinNotesTable(grades) {
    const esc = ecoleProEscapeHtml;
    const subjects = bulletinSubjectAverages(grades);
    let totalPoints = 0, totalCoef = 0;

    const rows = subjects.map(function (s) {
        const points = s.average * s.coefficient;
        totalPoints += points;
        totalCoef += s.coefficient;
        return '<tr><td>' + esc(s.subject) + '</td>' +
            '<td class="num' + (s.average < 10 ? " low" : "") + '">' + s.average.toFixed(2) + '</td>' +
            '<td class="num">' + s.coefficient + '</td>' +
            '<td class="num">' + points.toFixed(2) + '</td>' +
            '<td>' + esc(bulletinAppreciation(s.average)) + '</td></tr>';
    });

    const body = rows.length
        ? rows.join("") + '<tr class="total"><td>Total</td><td class="num">' +
            (totalCoef ? (totalPoints / totalCoef).toFixed(2) : "—") + '</td><td class="num">' + totalCoef +
            '</td><td class="num">' + totalPoints.toFixed(2) + '</td><td></td></tr>'
        : '<tr><td colspan="5" style="text-align:center;">Aucune note détaillée disponible.</td></tr>';

    return {
        html: '<table class="notes"><thead><tr><th>Matière</th><th class="num">Moyenne /20</th>' +
            '<th class="num">Coef.</th><th class="num">Points</th><th>Appréciation</th></tr></thead>' +
            '<tbody>' + body + '</tbody></table>',
        totalCoef: totalCoef,
        totalPoints: totalPoints
    };
}

/**
 * Document HTML d'un bulletin à partir d'un modèle.
 * card : ligne report_cards (avec card.students et card.schools)
 */
function ecoleProRenderBulletinTemplate(template, card, grades) {
    const student = card.students || {};
    const school = card.schools || {};
    const avg = card.general_average !== null && card.general_average !== undefined ? parseFloat(card.general_average) : null;
    const mention = bulletinMention(avg);
    const table = ecoleProBulletinNotesTable(grades);

    const data = {
        ecole: school.name || "École",
        ville: school.city || "",
        telephone_ecole: school.phone || "",
        nom: (student.last_name || "").toUpperCase(),
        prenom: student.first_name || "",
        matricule: student.matricule || "",
        date_naissance: student.birth_date ? new Date(student.birth_date).toLocaleDateString("fr-FR") : "—",
        classe: card.class_name || "",
        periode: card.period || "",
        annee: card.school_year || "",
        moyenne: avg !== null ? avg.toFixed(2) : "—",
        rang: bulletinFormatRank(card.class_rank),
        effectif: card.class_size || "—",
        mention: mention ? mention.label : "—",
        appreciation: card.general_comment || "Aucune appréciation renseignée.",
        assiduite: card.attendance_note || "—",
        total_coef: table.totalCoef,
        total_points: table.totalPoints.toFixed(2)
    };

    return ecoleProBuildTemplateDocument(template, data, {
        tableau_notes: table.html,
        photo: ecoleProTemplatePhoto(student.photo_url, student.first_name, student.last_name)
    }, ECOLEPRO_BULLETIN_WIDTH, ECOLEPRO_BULLETIN_HEIGHT);
}

function ecoleProCreateBulletinFrame() {
    return ecoleProCreateTemplateFrame(ECOLEPRO_BULLETIN_WIDTH, ECOLEPRO_BULLETIN_HEIGHT, "Bulletin", "bulletin-frame");
}

/** Bulletin fictif pour l'aperçu dans Paramètres. */
function ecoleProSampleBulletin(school) {
    const g = function (subject, score, coef) {
        return { subject: subject, score: score, max_score: 20, coefficient: coef };
    };
    return {
        card: {
            class_name: "6ème A", period: "1er Trimestre", school_year: ecoleProCurrentSchoolYear(),
            general_average: 14.56, class_rank: 2, class_size: 32,
            general_comment: "Très bon trimestre. Élève sérieuse et appliquée. Encouragements à poursuivre ces efforts.",
            attendance_note: "2 absences justifiées",
            students: { first_name: "Aminata", last_name: "Diallo", matricule: "ELV-2026-0001", birth_date: "2015-05-12", photo_url: "" },
            schools: { name: (school && school.name) || "Mon école", city: (school && school.city) || "", phone: (school && school.phone) || "" }
        },
        grades: [
            g("Mathématiques", 15, 4), g("Mathématiques", 17, 4), g("Français", 14, 3), g("Anglais", 16, 2),
            g("Histoire-Géographie", 12, 2), g("SVT", 9, 2), g("EPS", 18, 1)
        ]
    };
}
