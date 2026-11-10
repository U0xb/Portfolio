# r.saraoui

Site vitrine de r.saraoui, l'activité d'informaticien indépendant de Redouane Saraoui à Rouen.
En ligne sur https://redouane.saraoui.fr

## Structure

| Fichier | Rôle |
|---|---|
| `index.html` | Page d'accueil : services, méthode, réalisations, à propos, FAQ, contact |
| `styles.css` | Styles : thème clair « Ardoise claire » et thème sombre « Nuit & laiton » |
| `script.js` | Thème, menu mobile, navigation active, envoi du formulaire |
| `supabase-credentials.js` | URL et clé publique (anon) Supabase, utilisées par le formulaire |
| `supabase/demandes_devis.sql` | Création de la table des demandes de devis (à exécuter une fois) |
| `supabase/ajout_prenom.sql` | Ajout du champ prénom (déjà inclus dans `demandes_devis.sql` pour une nouvelle installation) |
| `supabase/notify_devis_webhook.sql` | Webhook qui déclenche l'e-mail de notification |
| `supabase/functions/notify-devis/` | Edge Function qui envoie l'e-mail via Resend |
| `mentions-legales.html`, `politique-confidentialite.html` | Pages légales |
| `favicon.svg`, `favicon.png`, `banner.png` | Icône et image de partage (Open Graph) |

Site 100 % statique, sans étape de build.

## Formulaire de contact

Le formulaire envoie les demandes dans la table Supabase `demandes_devis`.
Les visiteurs peuvent seulement ajouter une demande (RLS). Les demandes se consultent dans
Supabase > Table Editor > `demandes_devis`.

Mise en place : exécuter `supabase/demandes_devis.sql` dans Supabase > SQL Editor.

### Notification par e-mail

Chaque nouvelle demande déclenche un webhook (créé en SQL) qui appelle l'Edge Function
`supabase/functions/notify-devis`. Celle-ci envoie un e-mail via Resend à info@saraoui.fr.
L'adresse du client est en « répondre à » : il suffit de répondre au mail.

Mise en place (déjà faite) :

1. Resend : compte créé avec info@saraoui.fr, clé API avec le droit « Sending access ».
2. Supabase > Edge Functions > Secrets : `RESEND_API_KEY`, `WEBHOOK_SECRET` (64 caractères aléatoires)
   et `NOTIFY_TO` (= info@saraoui.fr).
3. Supabase > Edge Functions : fonction `notify-devis` (contenu de `index.ts`), « Verify JWT » désactivé.
4. Vault : la même valeur que `WEBHOOK_SECRET`, sous le nom `notify_devis_webhook_secret` :
   `select vault.create_secret('LE_SECRET', 'notify_devis_webhook_secret');`
5. SQL Editor : exécuter `supabase/notify_devis_webhook.sql` (active pg_net, crée la fonction et le déclencheur).

Dépannage :

- Logs de la fonction : Edge Functions > notify-devis > Logs. Un 401 veut dire que le secret du Vault
  et `WEBHOOK_SECRET` ne correspondent pas.
- Derniers appels du webhook :
  `select created, status_code, left(content::text, 200) from net._http_response order by created desc limit 5;`
- Comparer les secrets sans les afficher : l'empreinte SHA-256 du Vault doit être égale au « Digest »
  de `WEBHOOK_SECRET` :
  `select encode(sha256(convert_to(decrypted_secret, 'UTF8')), 'hex') from vault.decrypted_secrets where name = 'notify_devis_webhook_secret';`

Pour envoyer depuis une adresse @saraoui.fr (au lieu de `onboarding@resend.dev`), vérifier le domaine
dans Resend (enregistrements DNS à ajouter dans cPanel) puis définir le secret `NOTIFY_FROM`,
par exemple `r.saraoui <devis@saraoui.fr>`.

## Photo

La photo est `photo-redouane.jpg` (720x900, sans métadonnées). Pour la changer, remplacer ce fichier en gardant le format 4:5.


## Déploiement

Push sur la branche `main` : cPanel copie les fichiers via `.cpanel.yml`.
