/* =========================================================================
   ÉCOLEPRO — card-template.js
   Modèles de carte d'élève personnalisés (collés dans Paramètres).
   Partagé par settings.html (aperçu) et student-card.html (carte réelle).
   Nécessite la librairie qrcode-generator pour le QR code.

   SÉCURITÉ : le modèle est du HTML/CSS libre. Il est TOUJOURS affiché
   dans une iframe sandbox (sans scripts, origine isolée) : un modèle
   copié sur internet ne peut ni exécuter de JavaScript, ni lire la
   session Supabase, ni modifier le reste de la page.
========================================================================= */

// Taille d'une carte CR80 (85,6 × 53,98 mm) à 96 dpi, comme .id-card
const ECOLEPRO_CARD_WIDTH = 337.9;
const ECOLEPRO_CARD_HEIGHT = 214.4;

// Limite de taille d'un modèle (filet de sécurité, aussi vérifié en base)
const ECOLEPRO_TEMPLATE_MAX_LENGTH = 50000;

// Variables disponibles dans un modèle : {{nom}}, {{prenom}}, ...
const ECOLEPRO_CARD_PLACEHOLDERS = [
    { key: "nom", desc: "Nom de famille (majuscules)" },
    { key: "prenom", desc: "Prénom" },
    { key: "date_naissance", desc: "Date de naissance" },
    { key: "niveau", desc: "Niveau (ex. 6ème)" },
    { key: "classe", desc: "Classe (ex. 6ème A)" },
    { key: "contact", desc: "Téléphone (ou email) du parent" },
    { key: "annee", desc: "Année scolaire" },
    { key: "matricule", desc: "Matricule" },
    { key: "ecole", desc: "Nom de l'école" },
    { key: "ville", desc: "Ville de l'école" },
    { key: "telephone_ecole", desc: "Téléphone de l'école" },
    { key: "photo", desc: "Photo (balise <img class=\"photo\">, ou initiales)" },
    { key: "photo_url", desc: "Adresse de la photo seule" },
    { key: "qr", desc: "QR code (SVG) avec toutes les infos" }
];

const ECOLEPRO_DEFAULT_CARD_TEMPLATE = [
    '<style>',
    '  * { box-sizing: border-box; margin: 0; padding: 0; }',
    '  body { font-family: Arial, Helvetica, sans-serif; }',
    '  .card { width: 100%; height: 100%; display: flex; flex-direction: column; background: #fff; }',
    '  .head { background: linear-gradient(135deg, #0f766e, #115e59); color: #fff; padding: 8px 12px;',
    '          display: flex; justify-content: space-between; align-items: center; }',
    '  .head .school { font-size: 11px; font-weight: 800; }',
    '  .head .title { font-size: 7.5px; font-weight: 700; text-transform: uppercase;',
    '                 background: rgba(255,255,255,.2); padding: 3px 7px; border-radius: 50px; }',
    '  .body { flex: 1; display: flex; gap: 10px; padding: 10px 12px; }',
    '  .photo { width: 62px; height: 74px; border-radius: 6px; object-fit: cover; flex-shrink: 0; }',
    '  .photo-fallback { background: #0f766e; color: #fff; display: flex; align-items: center;',
    '                    justify-content: center; font-weight: 800; font-size: 20px; }',
    '  .info { flex: 1; font-size: 8px; color: #5b6472; }',
    '  .info div { margin-bottom: 3px; }',
    '  .info b { color: #171b23; }',
    '  .qr { width: 72px; height: 72px; align-self: flex-end; flex-shrink: 0; }',
    '  .qr svg { width: 100%; height: 100%; display: block; }',
    '  .foot { background: #171b23; color: #fff; font-size: 8px; font-weight: 700;',
    '          text-align: center; padding: 4px; letter-spacing: .5px; }',
    '</style>',
    '',
    '<div class="card">',
    '  <div class="head">',
    '    <span class="school">{{ecole}}</span>',
    '    <span class="title">Carte élève</span>',
    '  </div>',
    '  <div class="body">',
    '    {{photo}}',
    '    <div class="info">',
    '      <div>NOM : <b>{{nom}}</b></div>',
    '      <div>PRÉNOM : <b>{{prenom}}</b></div>',
    '      <div>DATE DE NAISSANCE : <b>{{date_naissance}}</b></div>',
    '      <div>NIVEAU : <b>{{niveau}}</b></div>',
    '      <div>CONTACT : <b>{{contact}}</b></div>',
    '      <div>ANNÉE : <b>{{annee}}</b></div>',
    '    </div>',
    '    <div class="qr">{{qr}}</div>',
    '  </div>',
    '  <div class="foot">{{matricule}}</div>',
    '</div>'
].join("\n");

function ecoleProEscapeHtml(value) {
    return String(value == null ? "" : value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

/**
 * Texte encodé dans le QR code : toutes les infos de la carte, lisibles
 * par n'importe quelle appli de scan, sans connexion internet.
 */
function ecoleProCardQrText(data) {
    return [
        data.ecole,
        "NOM : " + (data.nom || "—"),
        "PRÉNOM : " + (data.prenom || "—"),
        "DATE DE NAISSANCE : " + data.date_naissance,
        "NIVEAU : " + data.niveau,
        "CONTACT : " + data.contact,
        "ANNÉE : " + data.annee,
        "MATRICULE : " + data.matricule
    ].filter(Boolean).join("\n");
}

/**
 * QR code en SVG (chaîne). Retourne "" si la librairie est absente ou
 * en cas d'erreur : un QR manquant ne doit jamais bloquer la carte.
 * (qrcode-generator et non qrcodejs, qui plante avec "code length
 * overflow" sur ce volume de texte avec accents.)
 */
function ecoleProQrSvg(text) {
    if (!window.qrcode) return "";
    try {
        qrcode.stringToBytes = qrcode.stringToBytesFuncs["UTF-8"]; // accents corrects au scan
        const qr = qrcode(0, "L"); // 0 = taille choisie automatiquement
        qr.addData(text);
        qr.make();
        return qr.createSvgTag({ cellSize: 4, margin: 0 });
    } catch (err) {
        console.error("Génération du QR code impossible :", err);
        return "";
    }
}

/**
 * Moteur commun (cartes ET bulletins) : remplace les {{variables}} du
 * modèle et retourne un document HTML complet, à placer dans le srcdoc
 * d'une iframe sandbox.
 *   data    : valeurs texte, échappées automatiquement
 *   rawHtml : fragments HTML générés par nous (photo, QR, tableau de notes)
 */
function ecoleProBuildTemplateDocument(template, data, rawHtml, width, height) {
    const body = String(template || "").replace(/\{\{\s*([a-z_]+)\s*\}\}/g, function (match, key) {
        if (Object.prototype.hasOwnProperty.call(rawHtml, key)) return rawHtml[key];
        if (Object.prototype.hasOwnProperty.call(data, key)) return ecoleProEscapeHtml(data[key]);
        return match; // variable inconnue : laissée telle quelle pour être repérée
    });

    return '<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8">' +
        // Défense en profondeur : en plus de la sandbox, aucun script autorisé
        '<meta http-equiv="Content-Security-Policy" content="script-src \'none\'; object-src \'none\'; base-uri \'none\'; form-action \'none\'">' +
        '<style>html,body{margin:0;padding:0;width:' + width + 'px;height:' + height + 'px;' +
        'overflow:hidden;-webkit-print-color-adjust:exact;print-color-adjust:exact;}</style>' +
        '</head><body>' + body + '</body></html>';
}

/** Photo de l'élève pour un modèle : <img class="photo"> ou initiales. */
function ecoleProTemplatePhoto(photoUrl, prenom, nom) {
    const initials = ((prenom || "?")[0] + (nom || "?")[0]).toUpperCase();
    return photoUrl
        ? '<img class="photo" src="' + ecoleProEscapeHtml(photoUrl) + '" alt="">'
        : '<div class="photo photo-fallback">' + ecoleProEscapeHtml(initials) + '</div>';
}

/** Document HTML d'une carte d'élève à partir d'un modèle. */
function ecoleProRenderCardTemplate(template, data) {
    return ecoleProBuildTemplateDocument(template, data, {
        photo: ecoleProTemplatePhoto(data.photo_url, data.prenom, data.nom),
        qr: ecoleProQrSvg(ecoleProCardQrText(data))
    }, ECOLEPRO_CARD_WIDTH, ECOLEPRO_CARD_HEIGHT);
}

/**
 * Crée l'iframe isolée qui affiche un modèle rendu.
 * sandbox="" : pas de scripts, pas de formulaires, pas de navigation,
 * origine unique (aucun accès aux cookies / localStorage de l'appli).
 */
function ecoleProCreateTemplateFrame(width, height, title, className) {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "");
    frame.setAttribute("title", title);
    frame.className = className;
    frame.width = width;
    frame.height = height;
    return frame;
}

function ecoleProCreateCardFrame() {
    return ecoleProCreateTemplateFrame(ECOLEPRO_CARD_WIDTH, ECOLEPRO_CARD_HEIGHT, "Carte d'élève", "id-card-frame");
}

/** Année scolaire en cours : bascule en septembre (oct. 2026 -> 2026-2027). */
function ecoleProCurrentSchoolYear() {
    const now = new Date();
    const start = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
    return start + "-" + (start + 1);
}

/**
 * Données d'une carte, sous les noms des variables de modèle ({{nom}}...).
 * cls : la classe de l'élève (niveau, année scolaire), ou null.
 */
function ecoleProCardData(student, school, cls) {
    return {
        nom: (student.last_name || "").toUpperCase(),
        prenom: student.first_name || "",
        date_naissance: student.birth_date ? new Date(student.birth_date).toLocaleDateString("fr-FR") : "—",
        niveau: (cls && cls.level) || student.class_name || "—",
        classe: student.class_name || "—",
        contact: student.parent_phone || student.parent_email || "—",
        annee: (cls && cls.school_year) || ecoleProCurrentSchoolYear(),
        matricule: student.matricule,
        ecole: school ? school.name : "École",
        ville: school && school.city ? school.city : "",
        telephone_ecole: school && school.phone ? school.phone : "",
        photo_url: student.photo_url || ""
    };
}
