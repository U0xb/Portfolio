# r.saraoui

Site vitrine de r.saraoui, l'activité de création de sites web de Redouane Saraoui à Rouen.
En ligne sur https://redouane.saraoui.fr

## Structure

| Fichier | Rôle |
|---|---|
| `index.html` | Page d'accueil : offres, méthode, réalisations, à propos, FAQ, contact |
| `styles.css` | Styles : thème clair « Ardoise claire » et thème sombre « Nuit & laiton » |
| `script.js` | Thème, menu mobile, navigation active, envoi du formulaire |
| `api/devis.php` | Reçoit le formulaire et envoie les e-mails (notification et accusé de réception) |
| `mentions-legales.html`, `politique-confidentialite.html` | Pages légales |
| `favicon.svg`, `favicon.png`, `banner.png` | Icône et image de partage (Open Graph) |

Site statique sans étape de build, avec un seul script PHP pour le formulaire.

## Formulaire de contact

Même principe que sur couscous.saraoui.fr : le formulaire est envoyé à `api/devis.php`, qui envoie
les e-mails avec la messagerie de l'hébergement (fonction `mail()` de PHP). Aucun service tiers,
aucun mot de passe, aucune base de données.

Chaque demande déclenche deux e-mails :

1. une notification à `MAIL_TO`, avec l'adresse du client en « répondre à » : il suffit de répondre au mail ;
2. un accusé de réception au client (sans reprendre son message libre).

Réglages, en haut de `api/devis.php` :

- `MAIL_TO` : adresse qui reçoit les demandes ;
- `MAIL_FROM` : expéditeur. Ce doit être une vraie boîte mail du compte cPanel, sinon le serveur refuse l'envoi ;
- `BESOINS` : la liste des types de projet. Elle doit rester identique aux `<option>` du formulaire dans `index.html`.

Protections anti-abus : champ piège invisible, 5 demandes par adresse IP toutes les 10 minutes,
1 accusé de réception par adresse e-mail et par heure, 30 accusés par heure au total.

Copie de secours : chaque demande est aussi ajoutée à `devis-sauvegarde/demandes.jsonl`, dans un dossier
placé à la racine du compte sur le serveur (`/home/cpe0004089/devis-sauvegarde/`, hors de `public_html`), donc hors du web et
jamais effacé par un déploiement. Une ligne JSON par demande, à consulter dans le gestionnaire de fichiers
de cPanel si un e-mail n'arrive pas. Les demandes de plus de 180 jours sont effacées automatiquement
(`SAUVEGARDE_JOURS`). La politique de confidentialité annonce 6 mois : garder les deux valeurs alignées.

Sans JavaScript, le formulaire fonctionne quand même : le script PHP répond par une petite page de confirmation.

### Tester en local

```bash
DEVIS_DRY_RUN=1 php -S 127.0.0.1:8080
```

Avec `DEVIS_DRY_RUN=1`, les e-mails ne partent pas : ils s'affichent dans le terminal.

### Dépannage

- Les demandes n'arrivent pas : vérifier que `MAIL_FROM` existe dans cPanel > Comptes de messagerie,
  puis regarder cPanel > Suivi de la livraison des e-mails (Track Delivery).
- Les e-mails arrivent en spam chez les clients : vérifier SPF et DKIM dans cPanel > Délivrabilité des e-mails.
- Erreurs PHP : fichier `error_log` dans le dossier `api/` sur le serveur.

## Photo

La photo est `photo-redouane.jpg` (720x900, sans métadonnées). Pour la changer, remplacer ce fichier en gardant le format 4:5.

## Déploiement

Push sur la branche `main` : cPanel copie les fichiers via `.cpanel.yml`.
