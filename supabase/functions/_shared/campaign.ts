// Convite de acesso com a campanha "Visa Free for Life" (novembro de 2026).
// Enquanto a campanha está ativa, o convite do portal (invite-client) usa este email: o conteúdo da
// campanha e o botão com o link pessoal de acesso. Depois da data limite volta o convite normal.
import { type EmailMessage, escapeHtml, logoUrl, type OrgBranding } from "./email.ts";
import { expiryText } from "./i18n.ts";

export interface Campaign {
  id: string;
  /** Fim da campanha (inclusive), com fuso horário. */
  endsAt: string;
  /** Data limite como aparece no email. */
  deadlineText: string;
}

export const VISA_FREE_2026_11: Campaign = {
  id: "visa-free-2026-11",
  endsAt: "2026-11-30T23:59:59+04:00",
  deadlineText: "30 de novembro",
};

/** Campanha ativa nesta data (só para a Orvel), ou null. */
export function activeInviteCampaign(org: Pick<OrgBranding, "slug">, now: Date = new Date()): Campaign | null {
  if (org.slug !== "orvel") return null;
  return now.getTime() <= Date.parse(VISA_FREE_2026_11.endsAt) ? VISA_FREE_2026_11 : null;
}

export interface CampaignInviteInput {
  campaign: Campaign;
  org: OrgBranding;
  to: { email: string; name?: string | null };
  link: string;
  /** Endereço do portal para pedir um novo link (…/entrar). */
  loginUrl: string;
  expiryHours: number;
  supabaseUrl?: string;
}

const FONT = "'Source Sans 3','Source Sans Pro',Helvetica,Arial,sans-serif";

function step(n: string, title: string, text: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 4px 0;">
<tr>
<td width="44" valign="top" style="padding:14px 0;border-top:1px solid #d5dae2;font-family:${FONT};font-size:22px;font-weight:300;color:#546275;">${n}</td>
<td valign="top" style="padding:14px 0;border-top:1px solid #d5dae2;">
<p style="margin:0 0 4px 0;font-family:${FONT};font-size:17px;font-weight:600;color:#0b1628;">${escapeHtml(title)}</p>
<p style="margin:0;font-family:${FONT};font-size:16px;line-height:1.5;color:#4a566a;">${escapeHtml(text)}</p>
</td></tr></table>`;
}

export function buildCampaignInviteEmail(input: CampaignInviteInput): EmailMessage {
  const { campaign, org, to, link } = input;
  const locale = "pt-PT";
  const deadline = campaign.deadlineText;
  const firstName = (to.name ?? "").trim().split(/\s+/)[0] ?? "";
  const greeting = firstName ? `Olá, ${firstName}.` : "Olá.";
  const subject = "Visa Free for Life: a última semana para ter o seu visto gratuito para sempre";
  const preheader = `A sua proposta está no portal. Aceite-a até ${deadline} e garanta o visto gratuito para sempre.`;
  const expiry = expiryText(locale, input.expiryHours);
  const security =
    `Este botão é pessoal e entra diretamente na sua conta, sem password. Por segurança, expira em ${expiry}. Depois disso, abra ${input.loginUrl} e peça um novo link com o seu email.`;
  const steps: [string, string, string][] = [
    ["01", "Entre no portal", "Carregue no botão abaixo. Entra diretamente, sem password para decorar."],
    [
      "02",
      "Reveja e aceite a proposta",
      "Leia a proposta, escolha o plano e aceite no portal. A aceitação fica registada com data e hora.",
    ],
    [
      "03",
      "Peça a fatura para pagamento",
      "Depois de aceitar, peça a fatura no portal. A nossa equipa envia-lha por email e o processo arranca assim que o pagamento é confirmado.",
    ],
  ];
  const after =
    "Envia os documentos pedidos por pessoa, acompanha o percurso passo a passo e descarrega a licença, os vistos e os contratos assim que ficam prontos. Os seus documentos ficam num espaço privado, com acesso apenas seu e da equipa Orvel.";
  const logo = logoUrl(org, input.supabaseUrl);
  const brand = logo
    ? `<img src="${escapeHtml(logo)}" alt="${
      escapeHtml(org.name)
    }" height="32" style="display:block;height:32px;width:auto;border:0;">`
    : `<span style="font-family:${FONT};font-size:15px;letter-spacing:3px;color:#c3c9d2;"><strong style="font-weight:700;">ORVEL</strong> <span style="font-weight:300;">PARTNERS</span></span>`;
  const contact = org.contact_email ?? org.email_reply_to;

  const html = `<!DOCTYPE html>
<html lang="pt-PT" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<title>${escapeHtml(org.name)}</title>
<link href="https://fonts.googleapis.com/css2?family=Source+Sans+3:wght@300;400;600;700&display=swap" rel="stylesheet">
<style>
  body { margin:0; padding:0; background:#f4f6f9; -webkit-text-size-adjust:100%; }
  table { border-collapse:collapse; }
  a { color:#2a57c4; }
  @media only screen and (max-width:620px) {
    .container { width:100% !important; }
    .pad { padding-left:24px !important; padding-right:24px !important; }
    .big { font-size:36px !important; letter-spacing:-0.5px !important; }
    .sub { font-size:18px !important; line-height:1.4 !important; }
    .boxbig { font-size:30px !important; }
    .t { font-size:16px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:#f4f6f9;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#f4f6f9;font-size:1px;line-height:1px;">${
    escapeHtml(preheader)
  }&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f4f6f9">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;">

<tr><td class="pad" bgcolor="#0b1628" style="padding:26px 40px;">${brand}</td></tr>

<tr><td class="pad" bgcolor="#0b1628" style="padding:12px 40px 44px 40px;">
<p style="margin:0 0 14px 0;font-family:${FONT};font-size:12px;line-height:16px;font-weight:600;letter-spacing:2px;text-transform:uppercase;color:#c3c9d2;">Última semana</p>
<h1 class="big" style="margin:0 0 16px 0;font-family:${FONT};font-size:46px;line-height:1.1;font-weight:300;color:#ffffff;letter-spacing:-1px;">Aproveite o Visa Free for Life</h1>
<p class="sub" style="margin:0;font-family:${FONT};font-size:20px;line-height:1.45;font-weight:400;color:#c3c9d2;">A última semana para ter o seu visto gratuito para sempre. Aceite a sua proposta até ${
    escapeHtml(deadline)
  }.</p>
</td></tr>

<tr><td class="pad" bgcolor="#ffffff" style="padding:40px 40px 12px 40px;">
<p class="t" style="margin:0 0 16px 0;font-family:${FONT};font-size:17px;line-height:1.55;color:#2b3646;">${
    escapeHtml(greeting)
  }</p>
<p class="t" style="margin:0 0 24px 0;font-family:${FONT};font-size:17px;line-height:1.55;color:#2b3646;">A sua proposta já está no portal de clientes ${
    escapeHtml(org.name)
  }. Tudo se resolve lá, no seu ritmo e a partir do telemóvel.</p>
${steps.map(([n, title, text]) => step(n, title, text)).join("\n")}
<div style="border-top:1px solid #d5dae2;height:1px;line-height:1px;font-size:1px;margin:0 0 28px 0;">&nbsp;</div>
<p class="t" style="margin:0 0 16px 0;font-family:${FONT};font-size:17px;line-height:1.55;color:#2b3646;"><strong style="color:#0b1628;">E depois?</strong> ${
    escapeHtml(after)
  }</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 28px 0;">
<tr><td bgcolor="#1e3a5f" style="background:#1e3a5f;padding:28px 28px;">
<p style="margin:0 0 8px 0;font-family:${FONT};font-size:12px;font-weight:600;letter-spacing:2px;text-transform:uppercase;color:#c3c9d2;">Condição de novembro</p>
<p class="boxbig" style="margin:0 0 10px 0;font-family:${FONT};font-size:34px;line-height:1.1;font-weight:300;color:#ffffff;letter-spacing:-0.5px;">Visa Free for Life</p>
<p style="margin:0 0 14px 0;font-family:${FONT};font-size:17px;line-height:1.5;color:#ffffff;">O visto de residência do titular sem custo, na emissão e nas renovações.</p>
<p style="margin:0;padding-top:14px;border-top:1px solid #3d5a85;font-family:${FONT};font-size:14px;line-height:1.5;color:#c3c9d2;">Para propostas aceites até ${
    escapeHtml(deadline)
  } de 2026.</p>
</td></tr></table>
<div style="margin:0 0 20px 0;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td align="center" bgcolor="#2a57c4" style="border-radius:999px;">
<a href="${
    escapeHtml(link)
  }" target="_blank" style="display:inline-block;padding:14px 32px;font-family:${FONT};font-size:16px;font-weight:600;line-height:20px;color:#ffffff;text-decoration:none;border-radius:999px;">Aceder ao meu portal</a>
</td></tr></table></div>
<p style="margin:0 0 8px 0;font-family:${FONT};font-size:13px;line-height:1.5;color:#546275;">${escapeHtml(security)}</p>
<p style="margin:0 0 28px 0;font-family:${FONT};font-size:12px;line-height:1.5;color:#546275;word-break:break-all;">Se o botão não funcionar, copie este endereço para o navegador:<br><a href="${
    escapeHtml(link)
  }" style="color:#546275;">${escapeHtml(link)}</a></p>
</td></tr>

<tr><td class="pad" bgcolor="#ffffff" style="padding:8px 40px 40px 40px;">
<p class="t" style="margin:0;font-family:${FONT};font-size:17px;line-height:1.55;color:#2b3646;">Com os melhores cumprimentos,<br><strong style="color:#0b1628;">Equipa ${
    escapeHtml(org.name)
  }</strong></p>
</td></tr>

<tr><td class="pad" style="padding:28px 40px;">
<p style="margin:0 0 8px 0;font-family:${FONT};font-size:13px;line-height:1.5;color:#546275;">${
    escapeHtml(org.name)
  } · Dubai, Emirados Árabes Unidos<br><a href="mailto:${escapeHtml(contact)}" style="color:#546275;">${
    escapeHtml(contact)
  }</a></p>
<p style="margin:0;font-family:${FONT};font-size:12px;line-height:1.5;color:#546275;">Recebeu este email porque falámos consigo sobre a sua mudança para o Dubai e preparámos a sua proposta.</p>
</td></tr>

</table>
</td></tr></table>
</body>
</html>`;

  const text = [
    greeting,
    "",
    `Aproveite o Visa Free for Life: a última semana para ter o seu visto gratuito para sempre. Aceite a sua proposta até ${deadline}.`,
    "",
    `A sua proposta já está no portal de clientes ${org.name}.`,
    "",
    ...steps.map(([n, title, t]) => `${n}. ${title}: ${t}`),
    "",
    `E depois? ${after}`,
    "",
    `Visa Free for Life: o visto de residência do titular sem custo, na emissão e nas renovações. Para propostas aceites até ${deadline} de 2026.`,
    "",
    `Aceder ao meu portal: ${link}`,
    "",
    security,
    "",
    `Com os melhores cumprimentos,`,
    `Equipa ${org.name}`,
    "",
    "--",
    `${org.name} · Dubai, Emirados Árabes Unidos · ${contact}`,
  ].join("\n");

  return {
    to: { email: to.email, ...(to.name ? { name: to.name } : {}) },
    from: { email: org.email_from_address, name: org.email_from_name },
    replyTo: { email: org.email_reply_to },
    subject,
    html,
    text,
    tags: { type: "auth-invite", campaign: campaign.id, org: org.slug },
  };
}
