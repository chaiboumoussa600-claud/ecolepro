/* =========================================================================
   ÉCOLEPRO — csv-import.js
   Import en masse depuis un fichier CSV (Excel : "Enregistrer sous > CSV").
   Utilisé par students.html et teachers.html. Accepte la virgule ou le
   point-virgule comme séparateur (Excel en français utilise ";"), et les
   en-têtes du fichier exporté par ÉcolePro.

   ecoleProOpenCsvImport({
       title, templateFile,
       columns: [{ key, label, aliases: [], required, parse: function (raw) { return { value } | { error } } }],
       onImport: async function (rows) { return { inserted, error } },
       maxRows: optionnel, nombre maximum de lignes importables (limite du plan)
   })
========================================================================= */

function csvImportEscape(value) {
    return String(value == null ? "" : value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Découpe un texte CSV en lignes de cellules (gère les guillemets et les retours à la ligne entre guillemets). */
function csvImportParse(text) {
    text = text.replace(/^﻿/, "");
    const firstLine = text.split(/\r?\n/)[0] || "";
    const sep = (firstLine.split(";").length > firstLine.split(",").length) ? ";" : ",";

    const rows = [];
    let row = [], cell = "", inQuotes = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inQuotes) {
            if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
            else if (ch === '"') inQuotes = false;
            else cell += ch;
        } else if (ch === '"') {
            inQuotes = true;
        } else if (ch === sep) {
            row.push(cell); cell = "";
        } else if (ch === "\n" || ch === "\r") {
            if (ch === "\r" && text[i + 1] === "\n") i++;
            row.push(cell); rows.push(row); row = []; cell = "";
        } else {
            cell += ch;
        }
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (c) { return c.trim() !== ""; }); });
}

function csvImportNormalize(header) {
    return String(header || "").trim().toLowerCase()
        .normalize("NFD").replace(/[̀-ͯ]/g, "")
        .replace(/[^a-z0-9]/g, "");
}

/* ---- Convertisseurs courants ---- */

function csvImportParseSex(raw) {
    const v = csvImportNormalize(raw);
    if (!v) return { value: null };
    if (["m", "masculin", "h", "homme", "garcon", "male"].indexOf(v) !== -1) return { value: "M" };
    if (["f", "feminin", "femme", "fille", "female"].indexOf(v) !== -1) return { value: "F" };
    return { error: "sexe « " + raw + " » non reconnu (M ou F)" };
}

function csvImportParseDate(raw) {
    const v = String(raw || "").trim();
    if (!v) return { value: null };
    let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) return { value: m[1] + "-" + m[2].padStart(2, "0") + "-" + m[3].padStart(2, "0") };
    m = v.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
    if (m) {
        const d = parseInt(m[1], 10), mo = parseInt(m[2], 10);
        if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return { value: m[3] + "-" + m[2].padStart(2, "0") + "-" + m[1].padStart(2, "0") };
    }
    return { error: "date « " + v + " » invalide (JJ/MM/AAAA)" };
}

function csvImportParseText(raw) {
    const v = String(raw || "").trim();
    return { value: v || null };
}

/* ---- Fenêtre d'import ---- */

function ecoleProOpenCsvImport(config) {
    let overlay = document.getElementById("csvImportModal");
    if (overlay) overlay.remove();

    overlay = document.createElement("div");
    overlay.className = "modal-overlay show";
    overlay.id = "csvImportModal";
    overlay.innerHTML =
        '<div class="modal-box modal-wide">' +
            '<div class="modal-header"><h3>' + csvImportEscape(config.title) + '</h3>' +
                '<button class="modal-close-btn" data-close><i class="fa-solid fa-xmark"></i></button></div>' +
            '<div class="modal-body">' +
                '<p class="settings-desc">Fichier CSV avec une ligne d\'en-tête. Colonnes reconnues : ' +
                    config.columns.map(function (c) { return "<strong>" + csvImportEscape(c.label) + "</strong>" + (c.required ? " *" : ""); }).join(", ") +
                    '. Depuis Excel : <em>Fichier › Enregistrer sous › CSV</em>.</p>' +
                '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px;">' +
                    '<label class="btn-primary" style="cursor:pointer;"><i class="fa-solid fa-file-csv"></i> Choisir un fichier' +
                        '<input type="file" accept=".csv,text/csv" data-file hidden></label>' +
                    '<button type="button" class="btn-outline" data-template><i class="fa-solid fa-download"></i> Télécharger le modèle</button>' +
                '</div>' +
                '<div class="bulletin-gen-status" data-status><i class="fa-solid fa-circle-info"></i><span>Aucun fichier choisi.</span></div>' +
                '<div class="import-preview" data-preview style="display:none;"></div>' +
                '<div class="settings-msg" data-msg style="margin-top:12px;"></div>' +
            '</div>' +
            '<div class="modal-footer">' +
                '<button class="btn-outline" data-close>Annuler</button>' +
                '<button class="btn-primary" data-submit disabled><i class="fa-solid fa-upload"></i> Importer</button>' +
            '</div>' +
        '</div>';
    document.body.appendChild(overlay);

    const $ = function (sel) { return overlay.querySelector(sel); };
    let validRows = [];

    function close() { overlay.remove(); }
    overlay.querySelectorAll("[data-close]").forEach(function (b) { b.addEventListener("click", close); });
    overlay.addEventListener("click", function (e) { if (e.target === overlay) close(); });

    $("[data-template]").addEventListener("click", function () {
        const csv = config.columns.map(function (c) { return '"' + c.label + '"'; }).join(";") + "\n";
        const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = config.templateFile || "modele-import.csv";
        a.click();
        URL.revokeObjectURL(url);
    });

    $("[data-file]").addEventListener("change", function (event) {
        const file = event.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = function () { analyse(String(reader.result || "")); };
        reader.readAsText(file, "utf-8");
    });

    function analyse(text) {
        const status = $("[data-status]");
        const preview = $("[data-preview]");
        const submit = $("[data-submit]");
        const table = csvImportParse(text);
        validRows = [];

        if (table.length < 2) {
            status.className = "bulletin-gen-status warn";
            status.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i><span>Le fichier est vide ou ne contient que l\'en-tête.</span>';
            preview.style.display = "none";
            submit.disabled = true;
            return;
        }

        // Correspondance colonnes du fichier -> champs
        const headers = table[0].map(csvImportNormalize);
        const indexOf = {};
        config.columns.forEach(function (c) {
            const names = [c.label].concat(c.aliases || []).map(csvImportNormalize);
            indexOf[c.key] = headers.findIndex(function (h) { return names.indexOf(h) !== -1; });
        });

        const missing = config.columns.filter(function (c) { return c.required && indexOf[c.key] === -1; });
        if (missing.length) {
            status.className = "bulletin-gen-status warn";
            status.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i><span>Colonne(s) obligatoire(s) introuvable(s) : <strong>' +
                missing.map(function (c) { return csvImportEscape(c.label); }).join(", ") + '</strong>. Vérifiez la ligne d\'en-tête (ou utilisez le modèle).</span>';
            preview.style.display = "none";
            submit.disabled = true;
            return;
        }

        const checked = table.slice(1).map(function (cells, i) {
            const record = {}, errors = [];
            config.columns.forEach(function (c) {
                const raw = indexOf[c.key] === -1 ? "" : (cells[indexOf[c.key]] || "");
                const res = (c.parse || csvImportParseText)(raw);
                if (res.error) errors.push(res.error);
                else record[c.key] = res.value;
                if (c.required && !String(raw).trim()) errors.push(c.label + " manquant");
            });
            return { line: i + 2, record: record, errors: errors };
        });

        validRows = checked.filter(function (r) { return !r.errors.length; }).map(function (r) { return r.record; });
        const invalid = checked.filter(function (r) { return r.errors.length; });
        let limitNote = "";
        if (typeof config.maxRows === "number" && validRows.length > config.maxRows) {
            limitNote = " Votre abonnement ne permet d'en ajouter que <strong>" + Math.max(0, config.maxRows) + "</strong> : seules les premières seront importées.";
            validRows = validRows.slice(0, Math.max(0, config.maxRows));
        }

        status.className = "bulletin-gen-status" + (invalid.length || limitNote ? " warn" : "");
        status.innerHTML = '<i class="fa-solid ' + (invalid.length ? "fa-triangle-exclamation" : "fa-circle-check") + '"></i><span><strong>' + validRows.length +
            '</strong> ligne(s) prête(s) à importer' + (invalid.length ? ", <strong>" + invalid.length + "</strong> ligne(s) ignorée(s) (en rouge)" : "") + "." + limitNote + '</span>';

        preview.style.display = "block";
        preview.innerHTML = '<table><thead><tr><th>Ligne</th>' + config.columns.map(function (c) { return "<th>" + csvImportEscape(c.label) + "</th>"; }).join("") + '<th>Problème</th></tr></thead><tbody>' +
            checked.slice(0, 200).map(function (r) {
                return '<tr' + (r.errors.length ? ' class="invalid"' : "") + '><td>' + r.line + '</td>' +
                    config.columns.map(function (c) { return "<td>" + csvImportEscape(r.record[c.key] == null ? "" : r.record[c.key]) + "</td>"; }).join("") +
                    '<td>' + csvImportEscape(r.errors.join(" ; ")) + '</td></tr>';
            }).join("") +
            '</tbody></table>' + (checked.length > 200 ? '<div class="muted-cell" style="padding:8px;">Aperçu limité aux 200 premières lignes.</div>' : "");

        submit.disabled = !validRows.length;
        submit.innerHTML = '<i class="fa-solid fa-upload"></i> Importer ' + validRows.length + ' ligne(s)';
    }

    $("[data-submit]").addEventListener("click", async function () {
        const btn = this;
        const msg = $("[data-msg]");
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Import en cours...';

        const result = await config.onImport(validRows);

        if (result.error) {
            msg.textContent = (result.inserted ? result.inserted + " ligne(s) importée(s), puis erreur : " : "Erreur : ") + result.error.message;
            msg.className = "settings-msg show error";
            btn.innerHTML = '<i class="fa-solid fa-upload"></i> Réessayer';
            btn.disabled = false;
            return;
        }

        msg.textContent = result.inserted + " ligne(s) importée(s) avec succès.";
        msg.className = "settings-msg show success";
        btn.innerHTML = '<i class="fa-solid fa-check"></i> Terminé';
        setTimeout(close, 1200);
    });
}

/** Insère par paquets de 200 lignes. Renvoie { inserted, error }. */
async function csvImportInsertBatches(table, rows) {
    let inserted = 0;
    for (let i = 0; i < rows.length; i += 200) {
        const chunk = rows.slice(i, i + 200);
        const { error } = await ecoleProClient.from(table).insert(chunk);
        if (error) return { inserted: inserted, error: error };
        inserted += chunk.length;
    }
    return { inserted: inserted, error: null };
}
