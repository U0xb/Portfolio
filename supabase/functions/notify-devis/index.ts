// ==========================================================================
// Edge Function « notify-devis »
// Appelée par le webhook SQL (supabase/notify_devis_webhook.sql) à chaque
// nouvelle ligne dans public.demandes_devis. Envoie via Resend :
//   1. une notification à Redouane (NOTIFY_TO) ;
//   2. un accusé de réception au client (si le domaine d'envoi est vérifié).
//
// Secrets à définir dans Supabase (Edge Functions > Secrets) :
//   RESEND_API_KEY  : clé API Resend (re_...)
//   WEBHOOK_SECRET  : même valeur que le secret 'notify_devis_webhook_secret' du Vault
//   NOTIFY_TO       : adresse qui reçoit les notifications (redouane@saraoui.fr)
//   NOTIFY_FROM     : expéditeur, sur le domaine vérifié (r.saraoui <info@saraoui.fr>)
// SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont fournis automatiquement.
// ==========================================================================

const BESOINS = new Set([
  "Dépannage PC ou serveur",
  "Installation et sauvegarde",
  "Wi-Fi et réseau",
  "Réseau et pare-feu (pro)",
  "Serveurs et Active Directory",
  "Maintenance et supervision",
  "Cybersécurité",
  "Microsoft 365 et messagerie",
  "DevOps et déploiement",
  "Site web",
  "Autre",
]);

// Limites anti-abus pour l'accusé de réception
const MAX_PAR_EMAIL_HEURE = 1;
const MAX_TOTAL_HEURE = 30;

const SITE = "https://redouane.saraoui.fr";

const esc = (v: unknown) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const oneLine = (v: unknown) => String(v ?? "").replace(/[\r\n]+/g, " ").slice(0, 120);

// Nom complet affiché dans la notification
const fullName = (r: Record<string, unknown>) =>
  [r.prenom, r.nom].map((v) => String(v ?? "").trim()).filter(Boolean).join(" ");

// Prénom utilisable dans « Bonjour X, » : lettres, espaces, tirets et apostrophes
// uniquement (aucun lien ni chiffre possible). Remet les majuscules si besoin.
function cleanFirstName(v: unknown): string | null {
  const p = String(v ?? "").trim().replace(/\s+/g, " ");
  if (!/^[\p{L}][\p{L}' -]{0,39}$/u.test(p)) return null;
  if (p !== p.toLowerCase() && p !== p.toUpperCase()) return p;
  return p.toLowerCase().replace(/(^|[ '-])(\p{L})/gu, (_m, sep, c) => sep + c.toUpperCase());
}

const EMAIL_RE = /^[^\s@"(),;:<>\[\]\\]+@[^\s@"(),;:<>\[\]\\]+\.[^\s@"(),;:<>\[\]\\]{2,}$/;

// ---------------------------------------------------------------------------
// Envoi via Resend
// ---------------------------------------------------------------------------
async function sendEmail(mail: {
  from: string; to: string; reply_to?: string; subject: string; html: string; text: string;
}) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${Deno.env.get("RESEND_API_KEY")}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ...mail, to: [mail.to] }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status} : ${await res.text()}`);
}

// ---------------------------------------------------------------------------
// Compte les demandes récentes (anti-abus), avec la clé service_role
// ---------------------------------------------------------------------------
async function countRecent(filter: string): Promise<number> {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return Number.POSITIVE_INFINITY; // dans le doute, on n'envoie pas
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const res = await fetch(
    `${url}/rest/v1/demandes_devis?select=id&created_at=gte.${encodeURIComponent(since)}${filter}`,
    { method: "HEAD", headers: { apikey: key, Authorization: `Bearer ${key}`, Prefer: "count=exact" } },
  );
  const total = res.headers.get("content-range")?.split("/")[1];
  return total && total !== "*" ? Number(total) : Number.POSITIVE_INFINITY;
}

// ---------------------------------------------------------------------------
// E-mail 1 : notification pour Redouane
// ---------------------------------------------------------------------------
function notificationEmail(r: Record<string, unknown>, date: string, profil: string) {
  const row = (label: string, value: string) =>
    `<tr><td style="padding:6px 16px 6px 0;color:#55606f;vertical-align:top;white-space:nowrap">${label}</td><td style="padding:6px 0">${value}</td></tr>`;

  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1d2633;max-width:600px">
      <h2 style="margin:0 0 16px;font-size:20px">Nouvelle demande de devis</h2>
      <table role="presentation" style="border-collapse:collapse;width:100%">
        ${row("Nom", `<strong>${esc(fullName(r))}</strong>`)}
        ${row("E-mail", `<a href="mailto:${esc(r.email)}" style="color:#a8622f">${esc(r.email)}</a>`)}
        ${row("Téléphone", esc(r.telephone) || "non renseigné")}
        ${row("Profil", profil)}
        ${row("Besoin", esc(r.besoin))}
        ${row("Reçue le", esc(date))}
      </table>
      <p style="margin:20px 0 6px;color:#55606f">Message :</p>
      <div style="white-space:pre-wrap;background:#eef1f4;padding:14px;border-radius:4px">${esc(r.message)}</div>
      <p style="margin-top:20px;font-size:13px;color:#55606f">Répondez directement à cet e-mail pour écrire au client.</p>
    </div>`;

  const text = [
    "Nouvelle demande de devis",
    "",
    `Nom : ${fullName(r)}`,
    `E-mail : ${r.email}`,
    `Téléphone : ${r.telephone || "non renseigné"}`,
    `Profil : ${profil}`,
    `Besoin : ${r.besoin}`,
    `Reçue le : ${date}`,
    "",
    "Message :",
    String(r.message ?? ""),
  ].join("\n");

  return { html, text };
}

// ---------------------------------------------------------------------------
// E-mail 2 : accusé de réception pour le client
// Ne reprend volontairement pas le message libre (anti-spam).
// ---------------------------------------------------------------------------
function confirmationEmail(r: Record<string, unknown>, date: string, besoin: string) {
  const prenom = cleanFirstName(r.prenom);
  const greetingText = prenom ? `Bonjour ${prenom},` : "Bonjour,";
  const greeting = esc(greetingText);

  const html = `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>Votre demande a bien été reçue</title>
</head>
<body style="margin:0;padding:0;background:#eef1f4;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">Je vous réponds sous 48 heures avec une première analyse et un devis gratuit.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1f4;">
    <tr><td align="center" style="padding:32px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">

        <!-- En-tête -->
        <tr><td style="background:#1d2633;padding:24px 32px;border-radius:6px 6px 0 0;">
          <span style="font-family:Georgia,'Times New Roman',serif;font-size:24px;font-weight:bold;color:#ffffff;">r<span style="color:#d4a95a;">.</span>saraoui</span>
          <div style="font-family:'Courier New',monospace;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#c8834f;margin-top:6px;">Informaticien indépendant · Rouen</div>
        </td></tr>

        <!-- Corps -->
        <tr><td style="background:#ffffff;padding:32px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#1d2633;">
          <h1 style="margin:0 0 16px;font-family:Georgia,'Times New Roman',serif;font-size:24px;line-height:1.25;color:#1d2633;">Votre demande a bien été reçue</h1>
          <p style="margin:0 0 16px;">${greeting}</p>
          <p style="margin:0 0 24px;">Merci pour votre message. Je l'étudie et je vous réponds <strong>sous 48&nbsp;heures</strong> avec une première analyse et un devis gratuit.</p>

          <!-- Récapitulatif -->
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #d4dbe3;border-top:2px solid #1d2633;border-radius:4px;margin:0 0 24px;">
            <tr><td style="padding:16px 20px;">
              <div style="font-family:'Courier New',monospace;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#a8622f;margin-bottom:10px;">Récapitulatif</div>
              <table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;">
                <tr><td style="padding:3px 16px 3px 0;color:#55606f;">Besoin</td><td style="padding:3px 0;"><strong>${esc(besoin)}</strong></td></tr>
                <tr><td style="padding:3px 16px 3px 0;color:#55606f;">Reçue le</td><td style="padding:3px 0;">${esc(date)}</td></tr>
              </table>
            </td></tr>
          </table>

          <!-- Étapes -->
          <p style="margin:0 0 10px;font-weight:bold;">La suite</p>
          <table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;margin:0 0 24px;">
            <tr><td style="padding:4px 12px 4px 0;vertical-align:top;font-family:'Courier New',monospace;color:#a8622f;">01</td><td style="padding:4px 0;color:#55606f;">Je fais le point sur votre besoin, et je vous recontacte si une précision est nécessaire.</td></tr>
            <tr><td style="padding:4px 12px 4px 0;vertical-align:top;font-family:'Courier New',monospace;color:#a8622f;">02</td><td style="padding:4px 0;color:#55606f;">Je vous envoie un devis clair et gratuit. Rien n'est engagé avant votre accord.</td></tr>
            <tr><td style="padding:4px 12px 4px 0;vertical-align:top;font-family:'Courier New',monospace;color:#a8622f;">03</td><td style="padding:4px 0;color:#55606f;">J'interviens à distance ou sur place, selon ce qui est le plus adapté.</td></tr>
          </table>

          <p style="margin:0 0 4px;">Une urgence ou une précision à ajouter ? Écrivez-moi directement à <a href="mailto:redouane@saraoui.fr" style="color:#a8622f;text-decoration:none;font-weight:bold;">redouane@saraoui.fr</a>.</p>
          <p style="margin:24px 0 0;">À très vite,<br><strong>Redouane Saraoui</strong></p>
        </td></tr>

        <!-- Pied -->
        <tr><td style="background:#e4e9ee;padding:20px 32px;border-radius:0 0 6px 6px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.6;color:#55606f;">
          <a href="${SITE}" style="color:#1d2633;font-weight:bold;text-decoration:none;">redouane.saraoui.fr</a><br>
          Vous recevez cet e-mail car une demande de devis a été envoyée avec cette adresse depuis le site r.saraoui. Si ce n'est pas vous, ignorez simplement ce message.<br>
          <a href="${SITE}/politique-confidentialite.html" style="color:#55606f;">Politique de confidentialité</a>
        </td></tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const text = [
    greetingText,
    "",
    "Merci pour votre message. Je l'étudie et je vous réponds sous 48 heures avec une première analyse et un devis gratuit.",
    "",
    `Besoin : ${besoin}`,
    `Reçue le : ${date}`,
    "",
    "La suite :",
    "1. Je fais le point sur votre besoin, et je vous recontacte si une précision est nécessaire.",
    "2. Je vous envoie un devis clair et gratuit. Rien n'est engagé avant votre accord.",
    "3. J'interviens à distance ou sur place, selon ce qui est le plus adapté.",
    "",
    "Une urgence ou une précision à ajouter ? Écrivez-moi directement à redouane@saraoui.fr.",
    "",
    "À très vite,",
    "Redouane Saraoui",
    "r.saraoui · redouane.saraoui.fr",
    "",
    "Vous recevez cet e-mail car une demande de devis a été envoyée avec cette adresse. Si ce n'est pas vous, ignorez ce message.",
  ].join("\n");

  return { html, text };
}

// ---------------------------------------------------------------------------
// Point d'entrée
// ---------------------------------------------------------------------------
Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  // Seul le webhook (qui connaît le secret) peut déclencher l'envoi
  const secret = Deno.env.get("WEBHOOK_SECRET");
  if (!secret || req.headers.get("x-webhook-secret") !== secret) {
    return new Response("Unauthorized", { status: 401 });
  }

  let payload: { type?: string; table?: string; record?: Record<string, unknown> };
  try {
    payload = await req.json();
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  if (payload.type !== "INSERT" || payload.table !== "demandes_devis" || !payload.record) {
    return new Response("Ignored", { status: 200 });
  }

  const r = payload.record;
  const from = Deno.env.get("NOTIFY_FROM") ?? "r.saraoui <onboarding@resend.dev>";
  const owner = Deno.env.get("NOTIFY_TO") ?? "redouane@saraoui.fr";
  const profil = r.profil === "professionnel" ? "Professionnel" : "Particulier";
  const besoin = BESOINS.has(String(r.besoin)) ? String(r.besoin) : "Autre";
  const date = new Date(String(r.created_at ?? Date.now())).toLocaleString("fr-FR", {
    timeZone: "Europe/Paris", dateStyle: "long", timeStyle: "short",
  });
  const clientEmail = String(r.email ?? "").trim();
  const emailOk = EMAIL_RE.test(clientEmail) && clientEmail.length <= 200;

  // 1. Notification (obligatoire)
  try {
    const n = notificationEmail(r, date, profil);
    await sendEmail({
      from,
      to: owner,
      reply_to: emailOk ? clientEmail : undefined,
      subject: `Demande de devis : ${oneLine(besoin)} (${oneLine(fullName(r))})`,
      ...n,
    });
  } catch (err) {
    console.error("Notification non envoyée :", err);
    return new Response("Email failed", { status: 502 });
  }

  // 2. Accusé de réception (facultatif, protégé contre les abus)
  if (from.includes("resend.dev")) {
    console.log("Accusé de réception ignoré : domaine d'envoi non vérifié.");
  } else if (!emailOk) {
    console.log("Accusé de réception ignoré : adresse invalide.");
  } else {
    try {
      const parEmail = await countRecent(`&email=eq.${encodeURIComponent(clientEmail)}`);
      const total = await countRecent("");
      if (parEmail > MAX_PAR_EMAIL_HEURE || total > MAX_TOTAL_HEURE) {
        console.log(`Accusé de réception ignoré : limite atteinte (adresse ${parEmail}, total ${total}).`);
      } else {
        const c = confirmationEmail(r, date, besoin);
        await sendEmail({
          from,
          to: clientEmail,
          reply_to: owner,
          subject: "Votre demande a bien été reçue · r.saraoui",
          ...c,
        });
      }
    } catch (err) {
      console.error("Accusé de réception non envoyé :", err);
    }
  }

  return new Response("OK", { status: 200 });
});
