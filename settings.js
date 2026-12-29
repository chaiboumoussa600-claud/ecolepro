/* =========================================================================
   ÉCOLEPRO — settings.js
   Contrairement à dashboard.js (données d'exemple), cette page charge et
   enregistre de VRAIES données depuis Supabase (schools, profiles,
   subscriptions) — les tables qui existent réellement dans le projet.
========================================================================= */

document.addEventListener("DOMContentLoaded", async function () {

    let currentUser = null;
    let currentProfile = null;
    let currentSchool = null;
    let currentPlanId = null;

    /* =========================================
       GARDE D'AUTHENTIFICATION
    ========================================= */

    const { data: sessionData } = await ecoleProClient.auth.getSession();

    if (!sessionData.session) {
        window.location.href = "login.html";
        return;
    }

    currentUser = sessionData.session.user;

    /* =========================================
       CHARGEMENT DES DONNÉES
    ========================================= */

    async function loadData() {
        const { data: profile, error: profileError } = await ecoleProClient
            .from("profiles")
            .select("*, schools(*)")
            .eq("id", currentUser.id)
            .single();

        if (profileError || !profile) {
            document.getElementById("settingsLoading").innerHTML =
                '<i class="fa-solid fa-triangle-exclamation"></i> Impossible de charger votre profil. Reconnectez-vous.';
            return;
        }

        currentProfile = profile;
        currentSchool = profile.schools;

        // ---- Sidebar ----
        const initials = (profile.full_name || "?").split(" ").map(function (w) { return w[0]; }).slice(0, 2).join("").toUpperCase();
        document.getElementById("sidebarAvatar").textContent = initials || "?";
        document.getElementById("sidebarName").textContent = profile.full_name || "—";

        // ---- Onglet École ----
        if (currentSchool) {
            document.getElementById("schoolName").value = currentSchool.name || "";
            document.getElementById("schoolCountry").value = currentSchool.country || "";
            document.getElementById("schoolCity").value = currentSchool.city || "";
            document.getElementById("schoolPhone").value = currentSchool.phone || "";

            // ---- Onglet Modèle de carte ----
            cardEditor.setValue(currentSchool.card_template || "");
            bulletinEditor.setValue(currentSchool.bulletin_template || "");
        }

        // ---- Onglet Mon profil ----
        document.getElementById("profileFullName").value = profile.full_name || "";
        document.getElementById("profilePhone").value = profile.phone || "";
        document.getElementById("profileEmail").value = currentUser.email || "";

        // ---- Onglet Abonnement ----
        await loadSubscription(profile.school_id);
        await loadPlanCards();

        document.getElementById("settingsLoading").style.display = "none";
        document.getElementById("settingsContent").style.display = "block";
    }

    async function loadSubscription(schoolId) {
        if (!schoolId) return;

        const { data: sub } = await ecoleProClient
            .from("subscriptions")
            .select("*, subscription_plans(*)")
            .eq("school_id", schoolId)
            .single();

        if (!sub) return;

        currentPlanId = sub.plan_id;
        const plan = sub.subscription_plans;
        document.getElementById("subPlanLabel").textContent = plan ? plan.name : "—";
        document.getElementById("subMaxStudents").textContent =
            plan && plan.max_students ? plan.max_students.toLocaleString("fr-FR") + " élèves" : "Illimité";

        const badge = document.getElementById("subStatusBadge");
        const dateLabel = document.getElementById("subDateLabel");
        const dateValue = document.getElementById("subDateValue");

        const formatDate = function (iso) {
            if (!iso) return "—";
            return new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "long", year: "numeric" });
        };

        if (sub.status === "trial") {
            const end = new Date(sub.trial_ends_at);
            const daysLeft = Math.max(0, Math.ceil((end - new Date()) / (1000 * 60 * 60 * 24)));
            badge.textContent = "🎁 Essai gratuit";
            badge.className = "sub-status-badge trial";
            dateLabel.textContent = "Jours restants";
            dateValue.textContent = daysLeft + " jour" + (daysLeft > 1 ? "s" : "");
        } else if (sub.status === "active") {
            badge.textContent = "✅ Actif";
            badge.className = "sub-status-badge active";
            dateLabel.textContent = "Expire le";
            dateValue.textContent = formatDate(sub.expires_at);
        } else {
            badge.textContent = "❌ " + sub.status;
            badge.className = "sub-status-badge expired";
            dateLabel.textContent = "Expiré le";
            dateValue.textContent = formatDate(sub.expires_at);
        }
    }

    /* =========================================
       ONGLETS
    ========================================= */

    document.querySelectorAll(".settings-tab").forEach(function (tab) {
        tab.addEventListener("click", function () {
            document.querySelectorAll(".settings-tab").forEach(function (t) { t.classList.remove("active"); });
            tab.classList.add("active");

            const target = tab.getAttribute("data-tab");
            document.querySelectorAll(".settings-panel").forEach(function (panel) {
                panel.hidden = panel.getAttribute("data-panel") !== target;
            });
        });
    });

    /* =========================================
       UTILITAIRE : message succès/erreur
    ========================================= */

    function showMsg(id, text, isError) {
        const el = document.getElementById(id);
        el.textContent = text;
        el.className = "settings-msg show " + (isError ? "error" : "success");
        setTimeout(function () { el.classList.remove("show"); }, 4000);
    }

    /* =========================================
       FORMULAIRE : ÉCOLE
    ========================================= */

    document.getElementById("schoolForm").addEventListener("submit", async function (event) {
        event.preventDefault();
        const btn = document.getElementById("schoolSaveBtn");
        btn.disabled = true;
        btn.textContent = "Enregistrement...";

        const { error } = await ecoleProClient
            .from("schools")
            .update({
                name: document.getElementById("schoolName").value.trim(),
                country: document.getElementById("schoolCountry").value.trim(),
                city: document.getElementById("schoolCity").value.trim(),
                phone: document.getElementById("schoolPhone").value.trim()
            })
            .eq("id", currentProfile.school_id);

        btn.disabled = false;
        btn.textContent = "Enregistrer les modifications";

        if (error) {
            showMsg("schoolMsg", "Erreur : " + error.message, true);
        } else {
            showMsg("schoolMsg", "École mise à jour avec succès.", false);
        }
    });

    /* =========================================
       FORMULAIRE : MON PROFIL
    ========================================= */

    document.getElementById("profileForm").addEventListener("submit", async function (event) {
        event.preventDefault();
        const btn = document.getElementById("profileSaveBtn");
        btn.disabled = true;
        btn.textContent = "Enregistrement...";

        const { error } = await ecoleProClient
            .from("profiles")
            .update({
                full_name: document.getElementById("profileFullName").value.trim(),
                phone: document.getElementById("profilePhone").value.trim()
            })
            .eq("id", currentUser.id);

        btn.disabled = false;
        btn.textContent = "Enregistrer les modifications";

        if (error) {
            showMsg("profileMsg", "Erreur : " + error.message, true);
        } else {
            showMsg("profileMsg", "Profil mis à jour avec succès.", false);
            document.getElementById("sidebarName").textContent = document.getElementById("profileFullName").value.trim();
        }
    });

    /* =========================================
       FORMULAIRE : MOT DE PASSE
    ========================================= */

    document.getElementById("passwordForm").addEventListener("submit", async function (event) {
        event.preventDefault();

        const newPassword = document.getElementById("newPassword").value;
        const confirmPassword = document.getElementById("confirmPassword").value;

        if (newPassword.length < 8 || !/\d/.test(newPassword)) {
            showMsg("passwordMsg", "8 caractères minimum, avec au moins 1 chiffre.", true);
            return;
        }
        if (newPassword !== confirmPassword) {
            showMsg("passwordMsg", "Les deux mots de passe ne correspondent pas.", true);
            return;
        }

        const btn = document.getElementById("passwordSaveBtn");
        btn.disabled = true;
        btn.textContent = "Mise à jour...";

        const { error } = await ecoleProClient.auth.updateUser({ password: newPassword });

        btn.disabled = false;
        btn.textContent = "Mettre à jour le mot de passe";

        if (error) {
            showMsg("passwordMsg", "Erreur : " + error.message, true);
        } else {
            showMsg("passwordMsg", "Mot de passe mis à jour avec succès.", false);
            document.getElementById("passwordForm").reset();
        }
    });

    /* =========================================
       DÉCONNEXION
    ========================================= */

    document.getElementById("logoutBtn").addEventListener("click", async function () {
        await ecoleProClient.auth.signOut();
        window.location.href = "login.html";
    });

    /* =========================================
       CARTES DE CHANGEMENT DE PLAN
    ========================================= */

    async function loadPlanCards() {
        const { data: plans, error } = await ecoleProClient
            .from("subscription_plans")
            .select("*")
            .eq("is_active", true)
            .order("sort_order", { ascending: true });

        if (error || !plans) return;

        const grid = document.getElementById("planPickGrid");

        grid.innerHTML = plans.map(function (plan) {
            const isCurrent = plan.id === currentPlanId;
            const features = Array.isArray(plan.features) ? plan.features : [];
            const price = Number(plan.price || 0).toLocaleString("fr-FR");
            const limit = plan.max_students ? plan.max_students.toLocaleString("fr-FR") + " élèves" : "Illimité";

            return (
                '<div class="plan-pick-card' + (isCurrent ? " current" : "") + '">' +
                    (isCurrent ? '<span class="plan-pick-current-tag">Plan actuel</span>' : "") +
                    '<h4>' + plan.name + '</h4>' +
                    '<div class="plan-pick-audience">' + (plan.description || "") + '</div>' +
                    '<div class="plan-pick-price">' + price + ' FCFA <span>/ mois</span></div>' +
                    '<div class="plan-pick-limit">' + limit + '</div>' +
                    '<ul>' + features.slice(0, 4).map(function (f) {
                        return '<li><i class="fa-solid fa-check"></i> ' + f + '</li>';
                    }).join("") + '</ul>' +
                    '<button type="button" class="plan-pick-btn" data-plan-name="' + plan.name + '"' + (isCurrent ? " disabled" : "") + '>' +
                        (isCurrent ? "Plan actuel" : "Choisir ce plan") +
                    '</button>' +
                '</div>'
            );
        }).join("");

        grid.querySelectorAll(".plan-pick-btn:not([disabled])").forEach(function (btn) {
            btn.addEventListener("click", function () {
                const msg = document.getElementById("planPickMsg");
                msg.textContent = "Le paiement en ligne n'est pas encore disponible sur ÉcolePro. " +
                    "Pour passer au plan " + btn.getAttribute("data-plan-name") + " dès maintenant, contactez le support.";
                msg.classList.add("show");
            });
        });
    }

    document.getElementById("togglePlanCardsBtn").addEventListener("click", function () {
        const grid = document.getElementById("planPickGrid");
        const isHidden = grid.hasAttribute("hidden");
        if (isHidden) {
            grid.removeAttribute("hidden");
            this.innerHTML = '<i class="fa-solid fa-xmark"></i> Fermer';
        } else {
            grid.setAttribute("hidden", "");
            document.getElementById("planPickMsg").classList.remove("show");
            this.innerHTML = '<i class="fa-solid fa-repeat"></i> Changer de plan';
        }
    });

    /* =========================================
       ÉDITEURS DE MODÈLES (carte et bulletin)
       Même composant pour les deux onglets ; les éléments HTML sont
       repérés par un préfixe d'id : "template" (carte) ou
       "bulletinTemplate" (bulletin) -> templateCode, bulletinTemplateCode...
    ========================================= */

    function setupTemplateEditor(cfg) {
        const $ = function (suffix) { return document.getElementById(cfg.prefix + suffix); };
        const code = $("Code");
        let previewTimer = null;

        function updatePreview() {
            const value = code.value;
            $("CharCount").textContent =
                value.length.toLocaleString("fr-FR") + " / " + ECOLEPRO_TEMPLATE_MAX_LENGTH.toLocaleString("fr-FR");

            const box = $("Preview");
            if (!value.trim()) {
                box.innerHTML = '<p class="settings-hint">Aucun modèle : ' + cfg.defaultLabel + ' d\'ÉcolePro est utilisé(e).</p>';
                return;
            }

            let frame = box.querySelector("iframe");
            if (!frame) {
                box.innerHTML = "";
                frame = cfg.createFrame();
                if (cfg.previewScale) {
                    // Page A4 réduite pour tenir dans la colonne d'aperçu
                    const scaler = document.createElement("div");
                    scaler.className = "template-preview-scaler";
                    scaler.style.width = (frame.width * cfg.previewScale) + "px";
                    scaler.style.height = (frame.height * cfg.previewScale) + "px";
                    frame.style.transform = "scale(" + cfg.previewScale + ")";
                    scaler.appendChild(frame);
                    box.appendChild(scaler);
                } else {
                    box.appendChild(frame);
                }
            }
            frame.srcdoc = cfg.render(value);
        }

        function insertAtCursor(text) {
            const start = code.selectionStart;
            const end = code.selectionEnd;
            code.value = code.value.slice(0, start) + text + code.value.slice(end);
            code.selectionStart = code.selectionEnd = start + text.length;
            code.focus();
            updatePreview();
        }

        code.addEventListener("input", function () {
            clearTimeout(previewTimer);
            previewTimer = setTimeout(updatePreview, 300);
        });

        // Tab insère une indentation au lieu de quitter le champ
        code.addEventListener("keydown", function (event) {
            if (event.key !== "Tab") return;
            event.preventDefault();
            insertAtCursor("  ");
        });

        $("Vars").innerHTML = cfg.placeholders.map(function (p) {
            return '<button type="button" class="template-var" data-key="' + p.key + '" title="' + ecoleProEscapeHtml(p.desc) + '">' +
                '<code>{{' + p.key + '}}</code><span>' + ecoleProEscapeHtml(p.desc) + '</span></button>';
        }).join("");

        $("Vars").addEventListener("click", function (event) {
            const btn = event.target.closest(".template-var");
            if (btn) insertAtCursor("{{" + btn.getAttribute("data-key") + "}}");
        });

        $("ExampleBtn").addEventListener("click", function () {
            if (code.value.trim() && !confirm("Remplacer le code actuel par le modèle d'exemple ?")) return;
            code.value = cfg.example;
            updatePreview();
        });

        async function save(value, successText) {
            if (value && value.length > ECOLEPRO_TEMPLATE_MAX_LENGTH) {
                showMsg(cfg.prefix + "Msg", "Modèle trop long (50 000 caractères maximum).", true);
                return;
            }

            const btn = $("SaveBtn");
            btn.disabled = true;
            btn.textContent = "Enregistrement...";

            const update = {};
            update[cfg.column] = value;
            const { error } = await ecoleProClient
                .from("schools")
                .update(update)
                .eq("id", currentProfile.school_id);

            btn.disabled = false;
            btn.textContent = "Enregistrer le modèle";

            if (error) {
                const hint = error.message.indexOf(cfg.column) !== -1
                    ? " (exécutez le script sql/" + cfg.sqlScript + " dans Supabase)"
                    : "";
                showMsg(cfg.prefix + "Msg", "Erreur : " + error.message + hint, true);
            } else {
                if (currentSchool) currentSchool[cfg.column] = value;
                showMsg(cfg.prefix + "Msg", successText, false);
            }
        }

        $("SaveBtn").addEventListener("click", function () {
            const value = code.value.trim();
            save(value || null, value
                ? "Modèle enregistré : il sera utilisé pour les prochains documents générés."
                : "Modèle vide : " + cfg.defaultLabel + " par défaut sera utilisé(e).");
        });

        $("ResetBtn").addEventListener("click", async function () {
            if (!confirm("Supprimer votre modèle et revenir " + cfg.resetLabel + " ?")) return;
            code.value = "";
            updatePreview();
            await save(null, "Modèle par défaut rétabli.");
        });

        return {
            setValue: function (value) { code.value = value; updatePreview(); },
            refresh: updatePreview
        };
    }

    const cardEditor = setupTemplateEditor({
        prefix: "template",
        column: "card_template",
        sqlScript: "10_ecolepro_card_template.sql",
        placeholders: ECOLEPRO_CARD_PLACEHOLDERS,
        example: ECOLEPRO_DEFAULT_CARD_TEMPLATE,
        defaultLabel: "la carte",
        resetLabel: "à la carte par défaut",
        createFrame: ecoleProCreateCardFrame,
        render: function (template) {
            return ecoleProRenderCardTemplate(template, {
                nom: "DIALLO",
                prenom: "Aminata",
                date_naissance: "12/05/2015",
                niveau: "6ème",
                classe: "6ème A",
                contact: "77 123 45 67",
                annee: ecoleProCurrentSchoolYear(),
                matricule: "ELV-2026-0001",
                ecole: (currentSchool && currentSchool.name) || "Mon école",
                ville: (currentSchool && currentSchool.city) || "",
                telephone_ecole: (currentSchool && currentSchool.phone) || "",
                photo_url: ""
            });
        }
    });

    const bulletinEditor = setupTemplateEditor({
        prefix: "bulletinTemplate",
        column: "bulletin_template",
        sqlScript: "11_ecolepro_bulletin_template.sql",
        placeholders: ECOLEPRO_BULLETIN_PLACEHOLDERS,
        example: ECOLEPRO_DEFAULT_BULLETIN_TEMPLATE,
        defaultLabel: "le bulletin",
        resetLabel: "au bulletin par défaut",
        createFrame: ecoleProCreateBulletinFrame,
        previewScale: 0.42,
        render: function (template) {
            const sample = ecoleProSampleBulletin(currentSchool);
            return ecoleProRenderBulletinTemplate(template, sample.card, sample.grades);
        }
    });

    // Ouvre directement un onglet depuis un lien (ex. settings.html#cardTemplate)
    const tabFromHash = document.querySelector('.settings-tab[data-tab="' + window.location.hash.slice(1) + '"]');
    if (tabFromHash) tabFromHash.click();

    /* =========================================
       LANCEMENT
    ========================================= */

    loadData();

});
