-- ==========================================================================
-- Ajout du champ « prénom » aux demandes de devis
-- À exécuter une fois dans Supabase : SQL Editor > New query > Run
-- (à lancer AVANT d'utiliser la nouvelle version du formulaire)
-- ==========================================================================

alter table public.demandes_devis
    add column if not exists prenom text
    check (prenom is null or char_length(prenom) between 1 and 80);

-- Les visiteurs peuvent remplir ce nouveau champ
grant insert (prenom) on public.demandes_devis to anon;
