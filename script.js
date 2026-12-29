/* =========================================================================
   ÉCOLEPRO — script.js
   Menu mobile, navbar au scroll, révélations, compteurs animés,
   navigation active, validation du formulaire de contact.
========================================================================= */

document.addEventListener("DOMContentLoaded", function () {

    /* =========================================
       ANIMATION D'ENTRÉE DES CARTES DU BAS
       (libère "transform" pour le survol une fois l'entrée jouée)
    ========================================= */

    document.querySelectorAll(".bottom-feature").forEach(function (el) {
        el.addEventListener("animationend", function (event) {
            if (event.animationName === "heroFadeUp") {
                el.classList.add("entered");
            }
        });
    });


    /* =========================================
       MENU MOBILE
    ========================================= */

    const menuButton = document.getElementById("mobileMenuBtn");
    const navLinks = document.getElementById("navLinks");
    const menuIcon = menuButton ? menuButton.querySelector("i") : null;

    if (menuButton && navLinks) {
        menuButton.addEventListener("click", function () {
            const isOpen = navLinks.classList.toggle("show");
            menuButton.setAttribute("aria-expanded", String(isOpen));

            if (menuIcon) {
                menuIcon.classList.toggle("fa-bars", !isOpen);
                menuIcon.classList.toggle("fa-xmark", isOpen);
            }
        });

        // Ferme le menu après le clic sur un lien (mobile)
        navLinks.querySelectorAll("a").forEach(function (link) {
            link.addEventListener("click", function () {
                if (navLinks.classList.contains("show")) {
                    navLinks.classList.remove("show");
                    menuButton.setAttribute("aria-expanded", "false");
                    if (menuIcon) {
                        menuIcon.classList.add("fa-bars");
                        menuIcon.classList.remove("fa-xmark");
                    }
                }
            });
        });
    }


    /* =========================================
       NAVBAR : fond opaque au scroll
    ========================================= */

    const navbar = document.getElementById("navbar");

    function updateNavbarState() {
        if (!navbar) return;
        if (window.scrollY > 40) {
            navbar.classList.add("scrolled");
        } else {
            navbar.classList.remove("scrolled");
        }
    }

    updateNavbarState();
    window.addEventListener("scroll", updateNavbarState, { passive: true });


    /* =========================================
       BOUTON RETOUR EN HAUT
    ========================================= */

    const backToTop = document.getElementById("backToTop");

    function updateBackToTop() {
        if (!backToTop) return;
        if (window.scrollY > 600) {
            backToTop.classList.add("show");
        } else {
            backToTop.classList.remove("show");
        }
    }

    updateBackToTop();
    window.addEventListener("scroll", updateBackToTop, { passive: true });

    if (backToTop) {
        backToTop.addEventListener("click", function () {
            window.scrollTo({ top: 0, behavior: "smooth" });
        });
    }


    /* =========================================
       RÉVÉLATION (affichage direct, sans scroll)
       Chaque vue étant affichée en entier au clic (voir plus bas),
       son contenu apparaît directement : plus besoin d'attendre un
       défilement pour déclencher l'animation.
    ========================================= */

    function revealAll(scope) {
        (scope || document).querySelectorAll(".reveal, .reveal-stagger").forEach(function (el) {
            el.classList.add("in-view");
        });
    }


    /* =========================================
       COMPTEURS ANIMÉS (section À propos)
    ========================================= */

    function animateCounter(el) {
        const target = parseFloat(el.getAttribute("data-count"));
        const suffix = el.getAttribute("data-suffix") || "";
        const duration = 1400;
        const start = performance.now();

        function isInteger() {
            return Number.isInteger(target);
        }

        function step(now) {
            const progress = Math.min((now - start) / duration, 1);
            const eased = 1 - Math.pow(1 - progress, 3); // ease-out cubic
            const current = target * eased;

            el.textContent = (isInteger() ? Math.round(current) : current.toFixed(1)) + suffix;

            if (progress < 1) {
                requestAnimationFrame(step);
            } else {
                el.textContent = (isInteger() ? target : target.toFixed(1)) + suffix;
            }
        }

        requestAnimationFrame(step);
    }

    function playCounters(scope) {
        (scope || document).querySelectorAll(".stat-number[data-count]").forEach(function (el) {
            animateCounter(el);
        });
    }


    /* =========================================
       NAVIGATION PAR VUES (une seule section à la
       fois, sans défilement — comme des pages)
    ========================================= */

    const viewIds = ["accueil", "fonctionnalites", "tarifs", "apropos", "contact"];
    const viewSections = {};
    viewIds.forEach(function (id) {
        viewSections[id] = document.getElementById(id);
    });
    const navItems = document.querySelectorAll(".nav-links a[data-nav]");
    const navIndicator = document.getElementById("navIndicator");
    const navLinksEl = document.getElementById("navLinks");
    let currentViewId = null;
    const VIEW_OUT_MS = 220;

    // Fait glisser le trait bleu jusqu'au lien actif (desktop uniquement,
    // masqué en CSS sur mobile — inoffensif d'être calculé quand même).
    function moveNavIndicator(link) {
        if (!navIndicator || !navLinksEl || !link) return;
        const linkRect = link.getBoundingClientRect();
        const parentRect = navLinksEl.getBoundingClientRect();
        navIndicator.style.width = linkRect.width + "px";
        navIndicator.style.transform = "translateX(" + (linkRect.left - parentRect.left) + "px)";
        navIndicator.classList.add("ready");
    }

    function activateView(id) {
        viewIds.forEach(function (vid) {
            const el = viewSections[vid];
            if (el) el.classList.toggle("view-hidden", vid !== id);
        });

        navItems.forEach(function (link) {
            const isActive = link.getAttribute("data-nav") === id;
            link.classList.toggle("active", isActive);
            if (isActive) moveNavIndicator(link);
        });

        const activeSection = viewSections[id];
        if (activeSection) {
            // Retire puis force un reflow avant de rajouter la classe,
            // pour que l'animation d'entrée rejoue à chaque fois (et pas
            // seulement la toute première fois que la vue s'affiche).
            activeSection.classList.remove("view-fade-out", "view-fade-in");
            void activeSection.offsetWidth;
            activeSection.classList.add("view-fade-in");

            revealAll(activeSection);
            playCounters(activeSection);
        }

        window.scrollTo(0, 0);
        updateNavbarState();

        if (history.replaceState) {
            history.replaceState(null, "", "#" + id);
        }

        currentViewId = id;
    }

    function showView(id) {
        if (viewIds.indexOf(id) === -1) id = "accueil";
        if (id === currentViewId) return;

        const outgoing = currentViewId ? viewSections[currentViewId] : null;

        if (outgoing) {
            outgoing.classList.add("view-fade-out");
            window.setTimeout(function () {
                outgoing.classList.remove("view-fade-out");
                activateView(id);
            }, VIEW_OUT_MS);
        } else {
            activateView(id);
        }
    }

    document.querySelectorAll('a[href^="#"]').forEach(function (link) {
        const targetId = link.getAttribute("href").slice(1);
        if (viewIds.indexOf(targetId) === -1) return;

        link.addEventListener("click", function (event) {
            event.preventDefault();
            showView(targetId);
        });
    });

    const initialId = viewIds.indexOf(location.hash.slice(1)) !== -1 ? location.hash.slice(1) : "accueil";
    showView(initialId);

    window.addEventListener("resize", function () {
        const activeLink = document.querySelector(".nav-links a.active[data-nav]");
        if (activeLink) moveNavIndicator(activeLink);
    });

    // Filet de sécurité : certains navigateurs re-déclenchent un saut
    // natif vers l'ancre une fois la page (images, polices) totalement
    // chargée, ce qui annule le scrollTo(0,0) ci-dessus. On en profite
    // aussi pour recaler l'indicateur une fois les polices chargées.
    window.addEventListener("load", function () {
        window.scrollTo(0, 0);
        updateNavbarState();
        const activeLink = document.querySelector(".nav-links a.active[data-nav]");
        if (activeLink) moveNavIndicator(activeLink);
    });


    /* =========================================
       FORMULAIRE DE CONTACT
    ========================================= */

    const contactForm = document.getElementById("contactForm");

    if (contactForm) {
        const fields = {
            contactName: { min: 2, message: "Merci d'indiquer votre nom." },
            contactEmail: { email: true, message: "Merci d'indiquer un email valide." },
            contactSubject: { min: 3, message: "Merci d'indiquer un sujet." },
            contactMessage: { min: 10, message: "Votre message doit contenir au moins 10 caractères." }
        };

        function showError(id, message) {
            const input = document.getElementById(id);
            const errorEl = contactForm.querySelector('[data-error-for="' + id + '"]');
            if (input) input.classList.toggle("invalid", Boolean(message));
            if (errorEl) errorEl.textContent = message || "";
        }

        function isValidEmail(value) {
            return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
        }

        contactForm.addEventListener("submit", function (event) {
            event.preventDefault();

            let isFormValid = true;

            Object.keys(fields).forEach(function (id) {
                const rule = fields[id];
                const input = document.getElementById(id);
                const value = input ? input.value.trim() : "";

                let error = "";
                if (rule.min && value.length < rule.min) {
                    error = rule.message;
                } else if (rule.email && !isValidEmail(value)) {
                    error = rule.message;
                }

                if (error) isFormValid = false;
                showError(id, error);
            });

            const successEl = document.getElementById("formSuccess");

            if (!isFormValid) {
                if (successEl) successEl.classList.remove("show");
                return;
            }

            // NOTE : aucun backend n'est encore branché sur ce formulaire.
            // Pour un envoi réel, appeler ici une Edge Function Supabase
            // (ou un service comme Resend) qui relaie le message par email.
            const submitButton = contactForm.querySelector(".form-submit");
            if (submitButton) {
                submitButton.disabled = true;
                submitButton.textContent = "Envoi en cours...";
            }

            setTimeout(function () {
                if (successEl) successEl.classList.add("show");
                contactForm.reset();
                if (submitButton) {
                    submitButton.disabled = false;
                    submitButton.textContent = "Envoyer le message";
                }
            }, 600);
        });

        // Efface l'erreur dès que l'utilisateur corrige le champ
        Object.keys(fields).forEach(function (id) {
            const input = document.getElementById(id);
            if (input) {
                input.addEventListener("input", function () {
                    showError(id, "");
                });
            }
        });
    }

});
