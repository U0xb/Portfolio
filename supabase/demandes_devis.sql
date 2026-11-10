-- ==========================================================================
-- Table des demandes de devis envoyées depuis le formulaire du site
-- À exécuter une fois dans Supabase : SQL Editor > New query > Run
-- ==========================================================================

create table if not exists public.demandes_devis (
    id          bigint generated always as identity primary key,
    created_at  timestamptz not null default now(),
    prenom      text check (prenom is null or char_length(prenom) between 1 and 80),
    nom         text not null check (char_length(nom) between 2 and 120),
    email       text not null check (char_length(email) between 5 and 200 and email like '%_@_%'),
    telephone   text check (telephone is null or char_length(telephone) <= 30),
    profil      text not null check (profil in ('particulier', 'professionnel')),
    besoin      text not null check (char_length(besoin) <= 60),
    message     text not null check (char_length(message) between 10 and 4000),
    traitee     boolean not null default false
);

-- Sécurité : les visiteurs peuvent uniquement AJOUTER une demande.
-- Ils ne peuvent ni lire, ni modifier, ni supprimer les demandes existantes.
alter table public.demandes_devis enable row level security;

drop policy if exists "Visiteurs : envoi d'une demande" on public.demandes_devis;
create policy "Visiteurs : envoi d'une demande"
    on public.demandes_devis
    for insert
    to anon
    with check (true);

-- Les visiteurs ne peuvent remplir que les colonnes du formulaire
-- (pas id, created_at ni traitee).
revoke all on public.demandes_devis from anon;
grant insert (prenom, nom, email, telephone, profil, besoin, message) on public.demandes_devis to anon;

-- Toi : consulte les demandes dans Table Editor > demandes_devis,
-- et coche « traitee » une fois la demande traitée.
