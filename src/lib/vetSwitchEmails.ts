import type { Mail } from './mailer';

// E-mails da troca de veterinário. HTML em tabelas com estilo inline e cores
// em hex: é o que Gmail, Outlook e Apple Mail renderizam de forma consistente.

export const APP_URL = 'https://www.equicore.com.br';
const GREEN = '#0D8769';
const GREEN_DARK = '#075443';
const MAX_HORSES = 12;

type Content = Omit<Mail, 'to'>;

export function escapeHtml(v: string): string {
  return v.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Nomes vêm do usuário: sem quebras de linha (cabeçalho do e-mail) e com tamanho limitado. */
function clean(v: string | null | undefined, fallback: string): string {
  const s = (v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 120);
  return s || fallback;
}

function layout(o: { preheader: string; badge: string; title: string; body: string; cta: { label: string; href: string }; footnote: string }): string {
  const font = "font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${o.title}</title></head>
<body style="margin:0;padding:0;background:#F1F5F4;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${o.preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F1F5F4;"><tr><td align="center" style="padding:32px 16px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF;border:1px solid #E1E8E6;border-radius:18px;overflow:hidden;">
    <tr><td align="center" bgcolor="${GREEN_DARK}" style="background:${GREEN_DARK};background-image:linear-gradient(135deg,${GREEN},${GREEN_DARK});padding:30px 24px;">
      <img src="${APP_URL}/images/logowhite.png" width="150" height="45" alt="EquiCore" style="display:block;border:0;color:#FFFFFF;font-size:24px;font-weight:800;${font}">
    </td></tr>
    <tr><td style="padding:34px 32px 8px;${font}">
      <span style="display:inline-block;padding:5px 12px;border-radius:999px;background:#E7F3F0;color:${GREEN_DARK};font-size:12px;font-weight:700;">${o.badge}</span>
      <h1 style="margin:16px 0 14px;font-size:23px;line-height:1.3;font-weight:800;color:#14211E;">${o.title}</h1>
      ${o.body}
    </td></tr>
    <tr><td style="padding:14px 32px 32px;${font}">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="${GREEN}" style="border-radius:11px;">
        <a href="${o.cta.href}" style="display:inline-block;padding:14px 28px;color:#FFFFFF;font-size:15px;font-weight:700;text-decoration:none;${font}">${o.cta.label}</a>
      </td></tr></table>
      <p style="margin:18px 0 0;font-size:13px;line-height:1.6;color:#62716D;">${o.footnote}</p>
    </td></tr>
    <tr><td style="padding:20px 32px;background:#F8FAFA;border-top:1px solid #E1E8E6;${font}">
      <p style="margin:0;font-size:12px;line-height:1.6;color:#62716D;">Você recebeu este aviso porque tem uma conta de veterinário no EquiCore.<br><a href="${APP_URL}" style="color:${GREEN};text-decoration:none;">www.equicore.com.br</a></p>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}

const p = (html: string) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.65;color:#3A4845;">${html}</p>`;

/** Para o veterinário que deixou de atender o dono. Não revela quem assumiu. */
export function vetRemovedEmail(d: { vetName: string | null; ownerName: string | null }): Content {
  const vet = clean(d.vetName, 'veterinário(a)');
  const owner = clean(d.ownerName, 'Um proprietário');
  return {
    subject: `${owner} encerrou o vínculo com você no EquiCore`,
    html: layout({
      preheader: `${escapeHtml(owner)} escolheu outro veterinário responsável.`,
      badge: 'Vínculo encerrado',
      title: 'Seu vínculo foi encerrado',
      body: p(`Olá, <strong>${escapeHtml(vet)}</strong>.`)
        + p(`<strong>${escapeHtml(owner)}</strong> escolheu outro veterinário para cuidar dos cavalos. A partir de agora, você deixa de ser responsável por esse plantel no EquiCore.`)
        + p('Os registros que você criou na sua conta continuam com você. Obrigado pelo cuidado com os animais.'),
      cta: { label: 'Ver meus vínculos', href: `${APP_URL}/vet/vinculos` },
      footnote: 'Se achar que foi um engano, fale diretamente com o proprietário.',
    }),
    text: `Olá, ${vet}.\n\n${owner} escolheu outro veterinário para cuidar dos cavalos. A partir de agora, você deixa de ser responsável por esse plantel no EquiCore.\n\nOs registros que você criou na sua conta continuam com você.\n\nVer meus vínculos: ${APP_URL}/vet/vinculos\n\nSe achar que foi um engano, fale diretamente com o proprietário.`,
  };
}

/** Para o veterinário que assumiu, com o acesso direto ao EquiCore. */
export function vetAssignedEmail(d: { vetName: string | null; ownerName: string | null; ownerEmail: string; horses: string[] }): Content {
  const vet = clean(d.vetName, 'veterinário(a)');
  const owner = clean(d.ownerName, 'Um proprietário');
  const email = clean(d.ownerEmail, '');
  const names = d.horses.map(h => clean(h, 'Sem nome'));
  const shown = names.slice(0, MAX_HORSES);
  const extra = names.length - shown.length;
  const row = (label: string, value: string, first = false) =>
    `<tr><td style="padding:12px 16px;${first ? '' : 'border-top:1px solid #E1E8E6;'}"><span style="display:block;font-size:12px;color:#62716D;">${label}</span><span style="font-size:15px;line-height:1.5;font-weight:600;color:#14211E;">${value}</span></td></tr>`;
  const horsesLabel = names.length === 1 ? '1 cavalo no plantel' : `${names.length} cavalos no plantel`;
  const horsesText = shown.join(', ') + (extra > 0 ? ` e mais ${extra}` : '');
  return {
    subject: `${owner} escolheu você para cuidar dos cavalos`,
    html: layout({
      preheader: `Você agora cuida dos cavalos de ${escapeHtml(owner)}.`,
      badge: 'Novo vínculo',
      title: 'Um novo plantel está sob seus cuidados',
      body: p(`Olá, <strong>${escapeHtml(vet)}</strong>.`)
        + p(`<strong>${escapeHtml(owner)}</strong> escolheu você para cuidar dos cavalos no EquiCore. O vínculo já está ativo.`)
        + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 10px;background:#F8FAFA;border:1px solid #E1E8E6;border-radius:12px;">`
        + row('Proprietário', escapeHtml(owner), true)
        + (email ? row('Contato', escapeHtml(email)) : '')
        + (names.length ? row(horsesLabel, escapeHtml(horsesText)) : '')
        + '</table>',
      cta: { label: 'Abrir no EquiCore', href: `${APP_URL}/vet/vinculos` },
      footnote: 'Se você não estiver conectado, entre com seu e-mail e senha e o EquiCore abre direto nos seus vínculos.',
    }),
    text: `Olá, ${vet}.\n\n${owner} escolheu você para cuidar dos cavalos no EquiCore. O vínculo já está ativo.\n\nProprietário: ${owner}\n${email ? `Contato: ${email}\n` : ''}${names.length ? `${horsesLabel}: ${horsesText}\n` : ''}\nAbrir no EquiCore: ${APP_URL}/vet/vinculos`,
  };
}
