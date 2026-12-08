// ==========================================================================
// r.saraoui · scripts du site
// ==========================================================================

(function () {
    'use strict';

    const $ = (sel, ctx = document) => ctx.querySelector(sel);
    const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));
    const root = document.documentElement;

    // ---------- Année du pied de page ----------
    const year = $('#year');
    if (year) year.textContent = new Date().getFullYear();

    // ---------- Thème clair / sombre ----------
    // Par défaut, le site suit le thème du système (sans attribut data-theme).
    // Le bouton force l'autre thème ; revenir au thème du système, ou un
    // changement de thème du système, efface ce choix manuel.
    const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const systemTheme = () => (darkQuery.matches ? 'dark' : 'light');
    const currentTheme = () => root.getAttribute('data-theme') || systemTheme();

    function followSystem() {
        root.removeAttribute('data-theme');
        try { localStorage.removeItem('theme'); } catch (e) { /* stockage indisponible */ }
    }

    function updateToggleLabel() {
        $$('.theme-toggle').forEach((btn) => {
            btn.setAttribute('aria-label', currentTheme() === 'dark' ? 'Passer au thème clair' : 'Passer au thème sombre');
        });
    }

    // Un choix enregistré identique au thème du système n'a plus de raison d'être
    if (root.getAttribute('data-theme') === systemTheme()) followSystem();

    $$('.theme-toggle').forEach((btn) => {
        btn.addEventListener('click', () => {
            const next = currentTheme() === 'dark' ? 'light' : 'dark';
            if (next === systemTheme()) {
                followSystem();
            } else {
                root.setAttribute('data-theme', next);
                try { localStorage.setItem('theme', next); } catch (e) { /* stockage indisponible */ }
            }
            updateToggleLabel();
        });
    });

    // Le système change de thème (ex. mode sombre automatique le soir) : on le suit
    const onSystemChange = () => { followSystem(); updateToggleLabel(); };
    if (darkQuery.addEventListener) darkQuery.addEventListener('change', onSystemChange);
    else if (darkQuery.addListener) darkQuery.addListener(onSystemChange); // anciens Safari
    updateToggleLabel();

    // ---------- Menu mobile ----------
    const navToggle = $('.nav-toggle');
    const nav = $('#site-nav');
    if (navToggle && nav) {
        const setOpen = (open) => {
            nav.classList.toggle('is-open', open);
            navToggle.setAttribute('aria-expanded', String(open));
            navToggle.setAttribute('aria-label', open ? 'Fermer le menu' : 'Ouvrir le menu');
        };
        navToggle.addEventListener('click', () => setOpen(!nav.classList.contains('is-open')));
        $$('a', nav).forEach((a) => a.addEventListener('click', () => setOpen(false)));
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setOpen(false); });
        document.addEventListener('click', (e) => {
            if (nav.classList.contains('is-open') && !nav.contains(e.target) && !navToggle.contains(e.target)) setOpen(false);
        });
    }

    // ---------- Lien actif dans la navigation ----------
    const navLinks = $$('.site-nav a[href^="#"]:not(.btn)');
    const sections = navLinks.map((a) => $(a.getAttribute('href'))).filter(Boolean);
    if ('IntersectionObserver' in window && sections.length) {
        const io = new IntersectionObserver((entries) => {
            entries.forEach((entry) => {
                if (!entry.isIntersecting) return;
                navLinks.forEach((a) => a.classList.toggle('is-active', a.getAttribute('href') === '#' + entry.target.id));
            });
        }, { rootMargin: '-40% 0px -55% 0px' });
        sections.forEach((s) => io.observe(s));
    }

    // ---------- Formulaire de contact ----------
    const form = $('#contactForm');
    if (!form) return;
    const status = $('#formStatus');
    const submitBtn = $('button[type="submit"]', form);
    const FALLBACK = 'Vous pouvez aussi m\'écrire directement à redouane@saraoui.fr.';

    // Avec JavaScript, la validation et les messages sont gérés ici.
    // Sans JavaScript, le navigateur valide et le formulaire est envoyé normalement.
    form.noValidate = true;

    // Les liens « Demander un devis » des offres présélectionnent le type de projet
    $$('a[data-besoin]').forEach((a) => {
        a.addEventListener('click', () => { form.elements.besoin.value = a.dataset.besoin; });
    });

    function setStatus(msg, type) {
        status.textContent = msg;
        status.className = 'form-status' + (type ? ' is-' + type : '');
    }

    const MESSAGES = {
        prenom: 'Indiquez votre prénom.',
        nom: 'Indiquez votre nom.',
        email: 'Indiquez une adresse e-mail valide.',
        besoin: 'Choisissez le type de projet.',
        message: 'Décrivez votre projet en quelques mots (10 caractères minimum).',
        consent: 'Cochez la case pour que je puisse vous répondre.'
    };

    function showInvalid(el) {
        setStatus(MESSAGES[el.name] || 'Vérifiez les champs du formulaire.', 'error');
        el.focus();
    }

    function validate() {
        let firstInvalid = null;
        $$('input, select, textarea', form).forEach((el) => {
            if (el.name === 'site') return;
            const ok = el.checkValidity();
            el.setAttribute('aria-invalid', ok ? 'false' : 'true');
            if (!ok && !firstInvalid) firstInvalid = el;
        });
        return firstInvalid;
    }

    form.addEventListener('input', (e) => {
        if (e.target.getAttribute('aria-invalid') === 'true' && e.target.checkValidity()) {
            e.target.setAttribute('aria-invalid', 'false');
        }
    });

    form.addEventListener('submit', async (e) => {
        e.preventDefault();

        const invalid = validate();
        if (invalid) { showInvalid(invalid); return; }

        submitBtn.disabled = true;
        setStatus('Envoi en cours…');

        try {
            // Le serveur (api/devis.php) envoie les e-mails ; il gère aussi le piège à robots
            const res = await fetch(form.action, {
                method: 'POST',
                headers: { 'Accept': 'application/json' },
                body: new FormData(form)
            });
            const data = await res.json().catch(() => null);

            if (res.ok && data && data.ok) {
                form.reset();
                $$('[aria-invalid]', form).forEach((el) => el.removeAttribute('aria-invalid'));
                setStatus('Merci, votre demande a bien été envoyée. Je vous réponds sous 48 heures.', 'ok');
            } else if (data && data.error === 'fields') {
                // Champ refusé par le serveur alors que le navigateur l'acceptait
                const el = form.elements[Object.keys(data.errors || {})[0]];
                if (el && el.setAttribute) { el.setAttribute('aria-invalid', 'true'); showInvalid(el); }
                else setStatus('Vérifiez les champs du formulaire.', 'error');
            } else if (data && data.error === 'rate') {
                setStatus('Trop de demandes en peu de temps. Réessayez dans quelques minutes. ' + FALLBACK, 'error');
            } else {
                throw new Error('HTTP ' + res.status);
            }
        } catch (err) {
            console.error('Envoi du formulaire impossible :', err);
            setStatus('Votre demande n\'a pas pu être envoyée. ' + FALLBACK, 'error');
        } finally {
            submitBtn.disabled = false;
        }
    });
})();
