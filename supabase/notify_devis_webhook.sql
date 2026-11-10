-- ==========================================================================
-- Webhook « nouvelle demande de devis » -> Edge Function notify-devis
-- À exécuter dans Supabase : SQL Editor > New query > Run
--
-- Prérequis : le secret du webhook est enregistré dans le Vault sous le nom
-- 'notify_devis_webhook_secret' (voir le README, section Notification par e-mail).
-- ==========================================================================

-- 1. Extension qui permet à Postgres d'envoyer des requêtes HTTP
create extension if not exists pg_net;

-- 2. Supprime l'ancien webhook créé depuis l'interface, s'il existe
drop trigger if exists "notify-devis" on public.demandes_devis;

-- 3. Fonction appelée à chaque nouvelle demande
create or replace function public.notify_devis_webhook()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    webhook_secret text;
begin
    select decrypted_secret into webhook_secret
    from vault.decrypted_secrets
    where name = 'notify_devis_webhook_secret';

    perform net.http_post(
        url := 'https://bhfastbtpfqqggaukxmo.supabase.co/functions/v1/notify-devis',
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-webhook-secret', coalesce(webhook_secret, '')
        ),
        body := jsonb_build_object(
            'type', 'INSERT',
            'schema', 'public',
            'table', 'demandes_devis',
            'record', to_jsonb(new)
        ),
        timeout_milliseconds := 5000
    );
    return new;
exception when others then
    -- La notification ne doit jamais empêcher l'enregistrement de la demande
    raise warning 'notify_devis_webhook : %', sqlerrm;
    return new;
end;
$$;

revoke all on function public.notify_devis_webhook() from public, anon, authenticated;

-- 4. Déclencheur : après chaque insertion dans demandes_devis
drop trigger if exists notify_devis_email on public.demandes_devis;
create trigger notify_devis_email
    after insert on public.demandes_devis
    for each row execute function public.notify_devis_webhook();
