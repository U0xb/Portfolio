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
    const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const currentTheme = () => root.getAttribute('data-theme') || (darkQuery.matches ? 'dark' : 'light');

    function updateToggleLabel() {
        const btn = $('.theme-toggle');
        if (!btn) return;
        btn.setAttribute('aria-label', currentTheme() === 'dark' ? 'Passer au thème clair' : 'Passer au thème sombre');
    }

    $$('.theme-toggle').forEach((btn) => {
        btn.addEventListener('click', () => {
            const next = currentTheme() === 'dark' ? 'light' : 'dark';
            root.setAttribute('data-theme', next);
            try { localStorage.setItem('theme', next); } catch (e) { /* stockage indisponible */ }
            updateToggleLabel();
        });
    });
    darkQuery.addEventListener?.('change', updateToggleLabel);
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

    function setStatus(msg, type) {
        status.textContent = msg;
        status.className = 'form-status' + (type ? ' is-' + type : '');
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
        if (invalid) {
            const messages = {
                prenom: 'Indiquez votre prénom.',
                nom: 'Indiquez votre nom.',
                email: 'Indiquez une adresse e-mail valide.',
                besoin: 'Choisissez le type de besoin.',
                message: 'Décrivez votre besoin en quelques mots (10 caractères minimum).',
                consent: 'Cochez la case pour que je puisse vous répondre.'
            };
            setStatus(messages[invalid.name] || 'Vérifiez les champs du formulaire.', 'error');
            invalid.focus();
            return;
        }

        const data = new FormData(form);

        // Piège à robots rempli : on fait comme si tout s'était bien passé
        if (data.get('site')) {
            form.reset();
            setStatus('Merci, votre demande a bien été envoyée.', 'ok');
            return;
        }

        const payload = {
            prenom: String(data.get('prenom')).trim(),
            nom: String(data.get('nom')).trim(),
            email: String(data.get('email')).trim(),
            telephone: String(data.get('telephone') || '').trim() || null,
            profil: data.get('profil'),
            besoin: data.get('besoin'),
            message: String(data.get('message')).trim()
        };

        if (typeof SUPABASE_URL === 'undefined' || typeof SUPABASE_ANON_KEY === 'undefined') {
            setStatus('L\'envoi est indisponible pour le moment. ' + FALLBACK, 'error');
            return;
        }

        submitBtn.disabled = true;
        setStatus('Envoi en cours…');

        try {
            const res = await fetch(SUPABASE_URL + '/rest/v1/demandes_devis', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'apikey': SUPABASE_ANON_KEY,
                    'Authorization': 'Bearer ' + SUPABASE_ANON_KEY,
                    'Prefer': 'return=minimal'
                },
                body: JSON.stringify(payload)
            });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            form.reset();
            $$('[aria-invalid]', form).forEach((el) => el.removeAttribute('aria-invalid'));
            setStatus('Merci, votre demande a bien été envoyée. Je vous réponds sous 48 heures.', 'ok');
        } catch (err) {
            console.error('Envoi du formulaire impossible :', err);
            setStatus('Votre demande n\'a pas pu être envoyée. ' + FALLBACK, 'error');
        } finally {
            submitBtn.disabled = false;
        }
    });
})();
