<?php
// ==========================================================================
// Formulaire de devis -> e-mails, envoyés par le serveur d'hébergement (cPanel).
// Même principe que sur couscous.saraoui.fr : pas de service tiers, pas de mot
// de passe, pas de base de données. PHP 7.4+.
//
//   1. une notification à Redouane (MAIL_TO), avec le client en « répondre à » ;
//   2. un accusé de réception au client.
//
// Test sans envoi : lancer le serveur avec DEVIS_DRY_RUN=1, les e-mails sont
// alors écrits dans les logs.
// ==========================================================================
declare(strict_types=1);

mb_internal_encoding('UTF-8');

// Adresse qui reçoit les demandes
const MAIL_TO = 'redouane@saraoui.fr';
// Expéditeur : doit être une vraie boîte mail du compte d'hébergement, sinon le serveur refuse l'envoi
const MAIL_FROM = 'info@saraoui.fr';
const FROM_NAME = 'r.saraoui';
const SITE = 'https://redouane.saraoui.fr';

const BESOINS = [
    "Création d'un site",
    "Refonte d'un site existant",
    "Hébergement d'un site existant",
    "Maintenance de mon site",
    'Autre',
];

// Limites anti-abus
const MAX_PAR_IP = 5;              // demandes par adresse IP...
const FENETRE_IP = 600;            // ...par tranche de 10 minutes
const MAX_ACCUSES_PAR_EMAIL = 1;   // accusés de réception par adresse et par heure
const MAX_ACCUSES_TOTAL = 30;      // accusés de réception par heure, toutes adresses confondues

// Copie de secours des demandes, au cas où un e-mail se perdrait.
// Dossier placé à la racine du compte d'hébergement, hors de public_html (donc
// hors du web, et pas effacé par un déploiement) :
// /home/<compte>/devis-sauvegarde/demandes.jsonl
function sauvegarde_dir(): string
{
    $override = getenv('DEVIS_BACKUP_DIR');
    if ($override) {
        return $override;
    }
    $site = str_replace('\\', '/', dirname(__DIR__));
    $pos = strpos($site, '/public_html');
    return ($pos !== false ? substr($site, 0, $pos) : dirname($site)) . '/devis-sauvegarde';
}
const SAUVEGARDE_JOURS = 180;      // les demandes plus anciennes sont effacées automatiquement

// ---------------------------------------------------------------------------
// Réponse : JSON pour le script du site, petite page HTML sans JavaScript
// ---------------------------------------------------------------------------
function respond(bool $ok, int $status, string $message, array $extra = []): void
{
    http_response_code($status);
    header('Cache-Control: no-store');
    header('X-Robots-Tag: noindex');
    if (strpos($_SERVER['HTTP_ACCEPT'] ?? '', 'application/json') !== false) {
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode(['ok' => $ok, 'message' => $message] + $extra, JSON_UNESCAPED_UNICODE);
    } else {
        header('Content-Type: text/html; charset=utf-8');
        $text = htmlspecialchars($message, ENT_QUOTES);
        echo '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            . '<title>r.saraoui</title><body style="font-family:system-ui,sans-serif;background:#eef1f4;color:#1d2633;display:grid;place-items:center;min-height:100vh;margin:0;padding:1rem">'
            . '<main style="max-width:32rem;text-align:center"><p style="font-size:1.25rem">' . $text . '</p>'
            . '<p><a href="../#contact" style="color:#8c4f22">← Retour au site</a></p></main></body></html>';
    }
    exit;
}

function field(string $key, int $max): string
{
    $value = $_POST[$key] ?? '';
    return is_string($value) ? mb_substr(trim($value), 0, $max) : '';
}

function is_email(string $s): bool
{
    return filter_var($s, FILTER_VALIDATE_EMAIL) !== false;
}

function e(string $s): string
{
    return htmlspecialchars($s, ENT_QUOTES);
}

/** Retire ce qui permettrait d'injecter des en-têtes d'e-mail. */
function header_safe(string $s): string
{
    return trim(mb_substr(preg_replace('/[\r\n<>"]+/', ' ', $s), 0, 120));
}

/**
 * Enregistre un passage pour $key et renvoie le nombre de passages sur les
 * $window dernières secondes (celui-ci compris). Seule une empreinte de la clé
 * est écrite sur le disque.
 */
function hits(string $key, int $window): int
{
    $file = sys_get_temp_dir() . '/rsaraoui-devis-' . hash('sha256', $key) . '.json';
    $now = time();
    $handle = @fopen($file, 'c+');
    if (!$handle) {
        return 0; // comptage impossible : on laisse passer plutôt que de bloquer un vrai client
    }
    flock($handle, LOCK_EX);
    $list = json_decode((string) stream_get_contents($handle), true) ?: [];
    $list = array_values(array_filter($list, function ($t) use ($now, $window) {
        return $now - (int) $t < $window;
    }));
    $list[] = $now;
    ftruncate($handle, 0);
    rewind($handle);
    fwrite($handle, json_encode($list));
    flock($handle, LOCK_UN);
    fclose($handle);
    return count($list);
}

/**
 * Copie de secours : ajoute la demande au fichier demandes.jsonl (une ligne JSON
 * par demande) et retire les lignes de plus de SAUVEGARDE_JOURS jours.
 * Ne bloque jamais l'envoi : en cas d'échec, on le note dans les logs et on continue.
 */
function save_copy(array $d): void
{
    $dir = sauvegarde_dir();
    if (!is_dir($dir) && !@mkdir($dir, 0700, true)) {
        error_log('[devis] copie de secours impossible : dossier non créé');
        return;
    }
    // Ceinture et bretelles : même si le dossier se retrouvait un jour dans un dossier public
    if (!is_file($dir . '/.htaccess')) {
        @file_put_contents($dir . '/.htaccess', "Require all denied\n");
    }
    $handle = @fopen($dir . '/demandes.jsonl', 'c+');
    if (!$handle) {
        error_log('[devis] copie de secours impossible : fichier non ouvert');
        return;
    }
    flock($handle, LOCK_EX);
    $limit = time() - SAUVEGARDE_JOURS * 86400;
    $keep = '';
    while (($line = fgets($handle)) !== false) {
        $row = json_decode($line, true);
        if (is_array($row) && strtotime((string) ($row['date'] ?? '')) >= $limit) {
            $keep .= rtrim($line, "\r\n") . "\n";
        }
    }
    $keep .= json_encode(['date' => date('c')] + $d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n";
    ftruncate($handle, 0);
    rewind($handle);
    fwrite($handle, $keep);
    flock($handle, LOCK_UN);
    fclose($handle);
}

/** « 8 décembre 2026 à 14:32 », heure de Paris. */
function date_fr(): string
{
    $months = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
    $d = new DateTime('now', new DateTimeZone('Europe/Paris'));
    return (int) $d->format('j') . ' ' . $months[(int) $d->format('n') - 1] . ' ' . $d->format('Y') . ' à ' . $d->format('H:i');
}

/**
 * Prénom utilisable dans « Bonjour X, » : lettres, espaces, tirets et apostrophes
 * uniquement (aucun lien ni chiffre possible). Remet les majuscules si besoin.
 */
function clean_first_name(string $v): ?string
{
    $p = preg_replace('/\s+/u', ' ', trim($v));
    if (!preg_match("/^\\p{L}[\\p{L}' -]{0,39}$/u", $p)) {
        return null;
    }
    if ($p !== mb_strtolower($p) && $p !== mb_strtoupper($p)) {
        return $p;
    }
    return preg_replace_callback("/(^|[ '-])(\\p{L})/u", function ($m) {
        return $m[1] . mb_strtoupper($m[2]);
    }, mb_strtolower($p));
}

/** Envoi par le système de messagerie de l'hébergement. $replyTo : [nom, adresse] ou null. */
function send_mail(string $to, string $subject, string $html, string $text, ?array $replyTo = null): bool
{
    if (getenv('DEVIS_DRY_RUN') === '1') {
        error_log("[mail:dry-run] à $to : $subject\n$text");
        return true;
    }
    $boundary = 'rsaraoui-' . bin2hex(random_bytes(12));
    $headers = [
        'From: ' . mb_encode_mimeheader(FROM_NAME, 'UTF-8', 'B') . ' <' . MAIL_FROM . '>',
        'MIME-Version: 1.0',
        'Content-Type: multipart/alternative; boundary="' . $boundary . '"',
    ];
    if ($replyTo && is_email($replyTo[1])) {
        $name = header_safe($replyTo[0]);
        $headers[] = 'Reply-To: ' . ($name !== '' ? mb_encode_mimeheader($name, 'UTF-8', 'B') . ' ' : '') . '<' . $replyTo[1] . '>';
    }
    $part = function (string $type, string $content) use ($boundary): string {
        return '--' . $boundary . "\r\n"
            . 'Content-Type: ' . $type . "; charset=UTF-8\r\n"
            . "Content-Transfer-Encoding: base64\r\n\r\n"
            . chunk_split(base64_encode($content)) . "\r\n";
    };
    $body = $part('text/plain', $text) . $part('text/html', $html) . '--' . $boundary . "--\r\n";
    $encodedSubject = mb_encode_mimeheader(header_safe($subject), 'UTF-8', 'B');
    $allHeaders = implode("\r\n", $headers);

    // « -f » fixe l'adresse de retour ; certains hébergements l'interdisent, d'où le second essai.
    return @mail($to, $encodedSubject, $body, $allHeaders, '-f' . MAIL_FROM)
        || @mail($to, $encodedSubject, $body, $allHeaders);
}

// ---------------------------------------------------------------------------
// E-mail 1 : notification pour Redouane
// ---------------------------------------------------------------------------
function notification_email(array $d, string $date): array
{
    $row = function (string $label, string $value): string {
        return '<tr><td style="padding:6px 16px 6px 0;color:#55606f;vertical-align:top;white-space:nowrap">' . $label . '</td><td style="padding:6px 0">' . $value . '</td></tr>';
    };
    $name = trim($d['prenom'] . ' ' . $d['nom']);
    $phone = $d['telephone'] !== '' ? $d['telephone'] : 'non renseigné';

    $html = '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1d2633;max-width:600px">'
        . '<h2 style="margin:0 0 16px;font-size:20px">Nouvelle demande de devis</h2>'
        . '<table role="presentation" style="border-collapse:collapse;width:100%">'
        . $row('Nom', '<strong>' . e($name) . '</strong>')
        . $row('E-mail', '<a href="mailto:' . e($d['email']) . '" style="color:#a8622f">' . e($d['email']) . '</a>')
        . $row('Téléphone', e($phone))
        . $row('Profil', e($d['profil']))
        . $row('Projet', e($d['besoin']))
        . $row('Reçue le', e($date))
        . '</table>'
        . '<p style="margin:20px 0 6px;color:#55606f">Message&nbsp;:</p>'
        . '<div style="white-space:pre-wrap;background:#eef1f4;padding:14px;border-radius:4px">' . e($d['message']) . '</div>'
        . '<p style="margin-top:20px;font-size:13px;color:#55606f">Répondez directement à cet e-mail pour écrire au client.</p>'
        . '</div>';

    $text = implode("\n", [
        'Nouvelle demande de devis',
        '',
        'Nom : ' . $name,
        'E-mail : ' . $d['email'],
        'Téléphone : ' . $phone,
        'Profil : ' . $d['profil'],
        'Projet : ' . $d['besoin'],
        'Reçue le : ' . $date,
        '',
        'Message :',
        $d['message'],
    ]);

    return [$html, $text];
}

// ---------------------------------------------------------------------------
// E-mail 2 : accusé de réception pour le client
// Ne reprend volontairement pas le message libre (anti-spam).
// ---------------------------------------------------------------------------
function confirmation_email(array $d, string $date): array
{
    $prenom = clean_first_name($d['prenom']);
    $greetingText = $prenom !== null ? "Bonjour $prenom," : 'Bonjour,';
    $greeting = e($greetingText);
    $besoin = e($d['besoin']);
    $dateHtml = e($date);
    $site = SITE;
    $siteLabel = preg_replace('#^https?://#', '', SITE);
    $owner = MAIL_TO;

    $html = <<<HTML
<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>Votre demande a bien été reçue</title>
</head>
<body style="margin:0;padding:0;background:#eef1f4;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">Je vous réponds sous 48 heures avec une première proposition et un devis gratuit.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1f4;">
    <tr><td align="center" style="padding:32px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">

        <!-- En-tête -->
        <tr><td style="background:#1d2633;padding:24px 32px;border-radius:6px 6px 0 0;">
          <span style="font-family:Georgia,'Times New Roman',serif;font-size:24px;font-weight:bold;color:#ffffff;">r<span style="color:#d4a95a;">.</span>saraoui</span>
          <div style="font-family:'Courier New',monospace;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#c8834f;margin-top:6px;">Création de sites web · Rouen</div>
        </td></tr>

        <!-- Corps -->
        <tr><td style="background:#ffffff;padding:32px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#1d2633;">
          <h1 style="margin:0 0 16px;font-family:Georgia,'Times New Roman',serif;font-size:24px;line-height:1.25;color:#1d2633;">Votre demande a bien été reçue</h1>
          <p style="margin:0 0 16px;">{$greeting}</p>
          <p style="margin:0 0 24px;">Merci pour votre message. Je l'étudie et je vous réponds <strong>sous 48&nbsp;heures</strong> avec une première proposition et un devis gratuit.</p>

          <!-- Récapitulatif -->
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #d4dbe3;border-top:2px solid #1d2633;border-radius:4px;margin:0 0 24px;">
            <tr><td style="padding:16px 20px;">
              <div style="font-family:'Courier New',monospace;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#a8622f;margin-bottom:10px;">Récapitulatif</div>
              <table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;">
                <tr><td style="padding:3px 16px 3px 0;color:#55606f;">Projet</td><td style="padding:3px 0;"><strong>{$besoin}</strong></td></tr>
                <tr><td style="padding:3px 16px 3px 0;color:#55606f;">Reçue le</td><td style="padding:3px 0;">{$dateHtml}</td></tr>
              </table>
            </td></tr>
          </table>

          <!-- Étapes -->
          <p style="margin:0 0 10px;font-weight:bold;">La suite</p>
          <table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;margin:0 0 24px;">
            <tr><td style="padding:4px 12px 4px 0;vertical-align:top;font-family:'Courier New',monospace;color:#a8622f;">01</td><td style="padding:4px 0;color:#55606f;">Je reviens vers vous pour mieux comprendre votre activité et vos attentes.</td></tr>
            <tr><td style="padding:4px 12px 4px 0;vertical-align:top;font-family:'Courier New',monospace;color:#a8622f;">02</td><td style="padding:4px 0;color:#55606f;">Je vous envoie un devis clair et gratuit. Rien n'est engagé avant votre accord.</td></tr>
            <tr><td style="padding:4px 12px 4px 0;vertical-align:top;font-family:'Courier New',monospace;color:#a8622f;">03</td><td style="padding:4px 0;color:#55606f;">Une fois le devis validé, je vous présente une maquette avant de créer votre site.</td></tr>
          </table>

          <p style="margin:0 0 4px;">Une urgence ou une précision à ajouter&nbsp;? Écrivez-moi directement à <a href="mailto:{$owner}" style="color:#a8622f;text-decoration:none;font-weight:bold;">{$owner}</a>.</p>
          <p style="margin:24px 0 0;">À très vite,<br><strong>Redouane Saraoui</strong></p>
        </td></tr>

        <!-- Pied -->
        <tr><td style="background:#e4e9ee;padding:20px 32px;border-radius:0 0 6px 6px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.6;color:#55606f;">
          <a href="{$site}" style="color:#1d2633;font-weight:bold;text-decoration:none;">{$siteLabel}</a><br>
          Vous recevez cet e-mail car une demande de devis a été envoyée avec cette adresse depuis le site r.saraoui. Si ce n'est pas vous, ignorez simplement ce message.<br>
          <a href="{$site}/politique-confidentialite.html" style="color:#55606f;">Politique de confidentialité</a>
        </td></tr>

      </table>
    </td></tr>
  </table>
</body>
</html>
HTML;

    $text = implode("\n", [
        $greetingText,
        '',
        'Merci pour votre message. Je l\'étudie et je vous réponds sous 48 heures avec une première proposition et un devis gratuit.',
        '',
        'Projet : ' . $d['besoin'],
        'Reçue le : ' . $date,
        '',
        'La suite :',
        '1. Je reviens vers vous pour mieux comprendre votre activité et vos attentes.',
        '2. Je vous envoie un devis clair et gratuit. Rien n\'est engagé avant votre accord.',
        '3. Une fois le devis validé, je vous présente une maquette avant de créer votre site.',
        '',
        'Une urgence ou une précision à ajouter ? Écrivez-moi directement à ' . MAIL_TO . '.',
        '',
        'À très vite,',
        'Redouane Saraoui',
        'r.saraoui · ' . $siteLabel,
        '',
        'Vous recevez cet e-mail car une demande de devis a été envoyée avec cette adresse. Si ce n\'est pas vous, ignorez ce message.',
    ]);

    return [$html, $text];
}

// ---------------------------------------------------------------------------
// Point d'entrée
// ---------------------------------------------------------------------------
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST');
    respond(false, 405, 'Méthode non autorisée.', ['error' => 'method']);
}

// Piège à robots rempli : on fait comme si tout s'était bien passé
if (field('site', 200) !== '') {
    respond(true, 200, 'Merci, votre demande a bien été envoyée.');
}

$d = [
    'prenom' => field('prenom', 80),
    'nom' => field('nom', 120),
    'email' => field('email', 200),
    'telephone' => field('telephone', 30),
    'profil' => field('profil', 20) === 'professionnel' ? 'Professionnel' : 'Particulier',
    'besoin' => field('besoin', 60),
    'message' => field('message', 4000),
];

$errors = [];
if ($d['prenom'] === '') $errors['prenom'] = true;
if (mb_strlen($d['nom']) < 2) $errors['nom'] = true;
if (!is_email($d['email'])) $errors['email'] = true;
if (!in_array($d['besoin'], BESOINS, true)) $errors['besoin'] = true;
if (mb_strlen($d['message']) < 10) $errors['message'] = true;
if (field('consent', 10) === '') $errors['consent'] = true;
if ($errors) {
    respond(false, 400, 'Certains champs obligatoires sont manquants ou invalides.', ['error' => 'fields', 'errors' => $errors]);
}

if (hits('ip:' . ($_SERVER['REMOTE_ADDR'] ?? 'inconnue'), FENETRE_IP) > MAX_PAR_IP) {
    respond(false, 429, 'Trop de demandes en peu de temps. Réessayez dans quelques minutes.', ['error' => 'rate']);
}

$date = date_fr();
$name = trim($d['prenom'] . ' ' . $d['nom']);

// 0. Copie de secours, avant l'envoi : la demande est gardée même si l'e-mail échoue
save_copy($d);

// 1. Notification (obligatoire)
[$html, $text] = notification_email($d, $date);
if (!send_mail(MAIL_TO, 'Demande de devis : ' . $d['besoin'] . ' (' . $name . ')', $html, $text, [$name, $d['email']])) {
    error_log('[devis] notification non envoyée');
    respond(false, 502, 'Votre demande n\'a pas pu être envoyée. Écrivez-moi directement à ' . MAIL_TO . '.', ['error' => 'send']);
}

// 2. Accusé de réception (facultatif, protégé contre les abus)
if (hits('accuse:' . mb_strtolower($d['email']), 3600) > MAX_ACCUSES_PAR_EMAIL || hits('accuses', 3600) > MAX_ACCUSES_TOTAL) {
    error_log('[devis] accusé de réception ignoré : limite atteinte');
} else {
    [$html, $text] = confirmation_email($d, $date);
    if (!send_mail($d['email'], 'Votre demande a bien été reçue · r.saraoui', $html, $text, ['Redouane Saraoui', MAIL_TO])) {
        error_log('[devis] accusé de réception non envoyé');
    }
}

respond(true, 200, 'Merci, votre demande a bien été envoyée. Je vous réponds sous 48 heures.');
