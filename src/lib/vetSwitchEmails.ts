import type { Mail } from './mailer';

// E-mails da troca de veterinário. HTML em tabelas com estilo inline e cores
// em hex: é o que Gmail, Outlook e Apple Mail renderizam de forma consistente.

export const APP_URL = 'https://www.equicore.com.br';
const MAX_HORSES = 12;

const C = {
  green: '#0D8769',
  greenDark: '#075443',
  greenSoft: '#E7F3F0',
  amber: '#9A5B13',
  amberSoft: '#FDF1E1',
  ink: '#14211E',
  text: '#3A4845',
  muted: '#62716D',
  line: '#E1E8E6',
  panel: '#F8FAFA',
  page: '#EEF3F1',
};
const FONT = "font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";

type Content = Omit<Mail, 'to'>;
type Tone = 'success' | 'neutral';

export function escapeHtml(v: string): string {
  return v.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Nomes vêm do usuário: sem quebras de linha (cabeçalho do e-mail) e com tamanho limitado. */
function clean(v: string | null | undefined, fallback: string): string {
  const s = (v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 120);
  return s || fallback;
}

function formatDate(d: Date): string {
  return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Sao_Paulo' }).format(d);
}

function initials(name: string): string {
  const parts = name.split(/\s+/).filter(w => /^[\p{L}\p{N}]/u.test(w));
  const first = parts[0]?.[0] ?? '?';
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return (first + last).toUpperCase();
}

const toneColors = (tone: Tone) => tone === 'success'
  ? { fg: C.greenDark, bg: C.greenSoft }
  : { fg: C.amber, bg: C.amberSoft };

// ── Blocos ───────────────────────────────────────────────────────────────────

const p = (html: string, extra = '') =>
  `<p style="margin:0 0 14px;font-size:15px;line-height:1.65;color:${C.text};${extra}">${html}</p>`;

const sectionTitle = (label: string) =>
  `<p style="margin:26px 0 10px;font-size:12px;line-height:1.4;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:${C.muted};">${label}</p>`;

/** Lista com marcador redondo à esquerda (número ou símbolo). */
function markedList(items: { mark: string; tone: Tone | 'muted'; html: string }[]): string {
  const rows = items.map(({ mark, tone, html }) => {
    const { fg, bg } = tone === 'muted' ? { fg: C.muted, bg: '#EDF1F0' } : toneColors(tone);
    return `<tr>
  <td width="40" valign="top" style="padding:0 0 14px;">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr><td width="28" height="28" align="center" valign="middle" bgcolor="${bg}" style="width:28px;height:28px;border-radius:14px;background:${bg};color:${fg};font-size:13px;font-weight:800;line-height:28px;${FONT}">${mark}</td></tr></table>
  </td>
  <td valign="top" style="padding:4px 0 14px;font-size:15px;line-height:1.55;color:${C.text};${FONT}">${html}</td>
</tr>`;
  }).join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>`;
}

function layout(o: {
  tone: Tone; icon: string; preheader: string; badge: string; title: string; subtitle: string;
  body: string; cta: { label: string; href: string }; footnote: string;
  /** Por que a pessoa recebeu o aviso (rodapé). */
  reason?: string;
}): string {
  const { fg, bg } = toneColors(o.tone);
  // Espaçadores invisíveis: impedem o cliente de completar a prévia com o corpo do e-mail.
  const spacer = '&#8199;&#65279;&#847; '.repeat(40);
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${o.title}</title></head>
<body style="margin:0;padding:0;background:${C.page};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${o.preheader}${spacer}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.page}" style="background:${C.page};"><tr><td align="center" style="padding:36px 14px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;background:#FFFFFF;border:1px solid ${C.line};border-radius:20px;overflow:hidden;">
    <tr><td align="center" bgcolor="${C.greenDark}" style="background:${C.greenDark};background-image:linear-gradient(135deg,${C.green} 0%,${C.greenDark} 100%);padding:26px 24px;">
      <img src="${APP_URL}/images/logowhite.png" width="140" height="42" alt="EquiCore" style="display:block;border:0;color:#FFFFFF;font-size:24px;font-weight:800;${FONT}">
    </td></tr>
    <tr><td style="padding:36px 36px 6px;${FONT}">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td width="52" height="52" align="center" valign="middle" bgcolor="${bg}" style="width:52px;height:52px;border-radius:26px;background:${bg};color:${fg};font-size:24px;font-weight:800;line-height:52px;${FONT}">${o.icon}</td>
        <td style="padding-left:14px;"><span style="display:inline-block;padding:5px 12px;border-radius:999px;background:${bg};color:${fg};font-size:12px;font-weight:700;letter-spacing:.02em;${FONT}">${o.badge}</span></td>
      </tr></table>
      <h1 style="margin:22px 0 8px;font-size:25px;line-height:1.28;font-weight:800;color:${C.ink};letter-spacing:-.01em;">${o.title}</h1>
      <p style="margin:0 0 24px;font-size:16px;line-height:1.55;color:${C.muted};">${o.subtitle}</p>
      <div style="height:1px;line-height:1px;font-size:1px;background:${C.line};margin:0 0 24px;">&nbsp;</div>
      ${o.body}
    </td></tr>
    <tr><td align="center" style="padding:18px 36px 10px;${FONT}">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="${C.green}" style="border-radius:12px;background:${C.green};">
        <a href="${o.cta.href}" style="display:inline-block;padding:15px 34px;color:#FFFFFF;font-size:15px;font-weight:700;text-decoration:none;border-radius:12px;${FONT}">${o.cta.label} &rarr;</a>
      </td></tr></table>
    </td></tr>
    <tr><td style="padding:12px 36px 34px;${FONT}">
      <p style="margin:0;font-size:13px;line-height:1.6;color:${C.muted};text-align:center;">${o.footnote}</p>
    </td></tr>
    <tr><td style="padding:22px 36px;background:${C.panel};border-top:1px solid ${C.line};${FONT}">
      <p style="margin:0 0 4px;font-size:13px;font-weight:700;color:${C.ink};">EquiCore</p>
      <p style="margin:0;font-size:12px;line-height:1.6;color:${C.muted};">Gestão sanitária de equinos para proprietários e veterinários.<br>${o.reason ?? 'Você recebeu este aviso porque tem uma conta de veterinário no EquiCore.'}<br><a href="${APP_URL}" style="color:${C.green};text-decoration:none;font-weight:600;">www.equicore.com.br</a></p>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}

// ── E-mails ──────────────────────────────────────────────────────────────────

/** Para o veterinário que deixou de atender o dono. Não revela quem assumiu. */
export function vetRemovedEmail(d: { vetName: string | null; ownerName: string | null; when?: Date }): Content {
  const vet = clean(d.vetName, 'veterinário(a)');
  const owner = clean(d.ownerName, 'Um proprietário');
  const date = formatDate(d.when ?? new Date());
  const o = escapeHtml(owner);
  const changes = [
    { mark: '&times;', tone: 'muted' as const, html: `Você deixa de ser o veterinário responsável pelos cavalos de <strong>${o}</strong>.` },
    { mark: '&#10003;', tone: 'success' as const, html: '<strong>Seus registros continuam com você.</strong> Exames, laudos e anotações que você criou ficam na sua conta. Nada foi apagado.' },
    { mark: '&#10003;', tone: 'success' as const, html: 'Seus outros vínculos e plantéis seguem exatamente como estavam.' },
  ];
  return {
    subject: `${owner} encerrou o vínculo com você no EquiCore`,
    html: layout({
      tone: 'neutral',
      icon: '&#8644;',
      preheader: `${o} escolheu outro veterinário responsável. Seus registros continuam na sua conta.`,
      badge: 'Vínculo encerrado',
      title: 'Seu vínculo com este plantel foi encerrado',
      subtitle: `${o} escolheu outro veterinário responsável em ${date}.`,
      body: p(`Olá, <strong>${escapeHtml(vet)}</strong>.`)
        + p(`Queremos avisar que <strong>${o}</strong> decidiu trocar o veterinário responsável pelos cavalos no EquiCore. A mudança já está valendo.`)
        + sectionTitle('O que muda para você')
        + markedList(changes)
        + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 4px;"><tr><td bgcolor="${C.panel}" style="padding:16px 18px;background:${C.panel};border:1px solid ${C.line};border-radius:12px;font-size:14px;line-height:1.6;color:${C.text};${FONT}">Obrigado pelo cuidado com os animais de ${o}. Esperamos continuar junto com você nos seus próximos atendimentos.</td></tr></table>`,
      cta: { label: 'Ver meus vínculos', href: `${APP_URL}/vet/vinculos` },
      footnote: 'Se achar que foi um engano, fale diretamente com o proprietário. Só ele pode escolher o veterinário responsável.',
    }),
    text: [
      `Olá, ${vet}.`,
      `${owner} decidiu trocar o veterinário responsável pelos cavalos no EquiCore em ${date}. A mudança já está valendo.`,
      [
        'O que muda para você:',
        `- Você deixa de ser o veterinário responsável pelos cavalos de ${owner}.`,
        '- Seus registros continuam com você: exames, laudos e anotações ficam na sua conta. Nada foi apagado.',
        '- Seus outros vínculos e plantéis seguem como estavam.',
      ].join('\n'),
      `Ver meus vínculos: ${APP_URL}/vet/vinculos`,
      'Se achar que foi um engano, fale diretamente com o proprietário.',
    ].join('\n\n'),
  };
}

/** Para o veterinário que assumiu, com o acesso direto ao EquiCore. */
export function vetAssignedEmail(d: { vetName: string | null; ownerName: string | null; ownerEmail: string; horses: string[]; when?: Date }): Content {
  const vet = clean(d.vetName, 'veterinário(a)');
  const owner = clean(d.ownerName, 'Um proprietário');
  const email = clean(d.ownerEmail, '');
  const date = formatDate(d.when ?? new Date());
  const names = d.horses.map(h => clean(h, 'Sem nome'));
  const shown = names.slice(0, MAX_HORSES);
  const extra = names.length - shown.length;
  const o = escapeHtml(owner);
  const horsesLabel = names.length === 1 ? '1 cavalo no plantel' : `${names.length} cavalos no plantel`;
  const horsesText = shown.join(', ') + (extra > 0 ? ` e mais ${extra}` : '');

  const ownerCard = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.panel};border:1px solid ${C.line};border-radius:14px;">
  <tr><td style="padding:18px;">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr>
      <td width="46" valign="middle">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr><td width="46" height="46" align="center" valign="middle" bgcolor="${C.green}" style="width:46px;height:46px;border-radius:23px;background:${C.green};color:#FFFFFF;font-size:16px;font-weight:800;line-height:46px;${FONT}">${escapeHtml(initials(owner))}</td></tr></table>
      </td>
      <td valign="middle" style="padding-left:14px;${FONT}">
        <span style="display:block;font-size:12px;color:${C.muted};">Proprietário</span>
        <span style="display:block;font-size:16px;line-height:1.4;font-weight:700;color:${C.ink};">${o}</span>
        ${email ? `<a href="mailto:${escapeHtml(email)}" style="font-size:14px;color:${C.green};text-decoration:none;font-weight:600;">${escapeHtml(email)}</a>` : ''}
      </td>
    </tr></table>
  </td></tr>
</table>`;

  const chip = (label: string, strong = false) =>
    `<span style="display:inline-block;margin:0 6px 8px 0;padding:7px 13px;border-radius:999px;background:${strong ? C.green : '#FFFFFF'};border:1px solid ${strong ? C.green : C.line};color:${strong ? '#FFFFFF' : C.ink};font-size:13px;font-weight:600;${FONT}">${label}</span>`;
  const horsesBlock = names.length
    ? sectionTitle(horsesLabel)
      + `<div style="line-height:1;">${shown.map(h => chip(`<span style="color:${C.green};">&#9679;</span>&nbsp; ${escapeHtml(h)}`)).join('')}${extra > 0 ? chip(`e mais ${extra}`, true) : ''}</div>`
    : '';

  const steps = [
    { mark: '1', tone: 'success' as const, html: `<strong>Abra seus vínculos</strong> no EquiCore. ${o} já aparece na sua lista.` },
    { mark: '2', tone: 'success' as const, html: `<strong>Fale com ${o}</strong> para combinar a primeira visita e o calendário de vacinas e exames.` },
    { mark: '3', tone: 'success' as const, html: '<strong>Registre os atendimentos</strong> no EquiCore e mantenha o histórico de cada cavalo sempre em dia.' },
  ];

  return {
    subject: `${owner} escolheu você para cuidar dos cavalos`,
    html: layout({
      tone: 'success',
      icon: '&#10003;',
      preheader: `Você agora cuida dos cavalos de ${o}. O vínculo já está ativo.`,
      badge: 'Novo vínculo ativo',
      title: 'Um novo plantel está sob seus cuidados',
      subtitle: `${o} escolheu você como veterinário responsável em ${date}.`,
      body: p(`Olá, <strong>${escapeHtml(vet)}</strong>.`)
        + p(`<strong>${o}</strong> confiou a você o cuidado dos cavalos. O vínculo já está ativo no EquiCore e você pode começar agora mesmo.`)
        + sectionTitle('Quem escolheu você')
        + ownerCard
        + horsesBlock
        + sectionTitle('Próximos passos')
        + markedList(steps),
      cta: { label: 'Abrir no EquiCore', href: `${APP_URL}/vet/vinculos` },
      footnote: 'Se você não estiver conectado, entre com seu e-mail e senha e o EquiCore abre direto nos seus vínculos.',
    }),
    text: [
      `Olá, ${vet}.`,
      `${owner} escolheu você para cuidar dos cavalos no EquiCore em ${date}. O vínculo já está ativo.`,
      `Proprietário: ${owner}${email ? `\nContato: ${email}` : ''}${names.length ? `\n${horsesLabel}: ${horsesText}` : ''}`,
      'Próximos passos:\n1. Abra seus vínculos no EquiCore.\n2. Fale com o proprietário para combinar a primeira visita.\n3. Registre os atendimentos no EquiCore.',
      `Abrir no EquiCore: ${APP_URL}/vet/vinculos`,
    ].join('\n\n'),
  };
}

/** Para o dono: o veterinário compartilhou um laudo assinado (17/12/2026). */
export function documentSharedEmail(d: {
  ownerName: string | null; vetName: string | null; horseName: string; examLabel: string; examNumber: string;
  equineId: string; when?: Date;
}): Content {
  const owner = clean(d.ownerName, 'proprietário(a)');
  const vet = clean(d.vetName, 'Seu veterinário');
  const horse = clean(d.horseName, 'seu animal');
  const exam = clean(`${d.examLabel} nº ${d.examNumber}`, 'exame');
  const date = formatDate(d.when ?? new Date());
  const link = `${APP_URL}/dashboard/documentos/${encodeURIComponent(d.equineId)}`;
  const v = escapeHtml(vet), h = escapeHtml(horse), e = escapeHtml(exam);
  return {
    subject: `Novo laudo assinado de ${horse} no EquiCore`,
    html: layout({
      tone: 'success',
      icon: '&#10003;',
      preheader: `${v} compartilhou o laudo assinado de ${h} (${e}).`,
      badge: 'Novo documento',
      title: `Laudo assinado de ${h}`,
      subtitle: `${v} compartilhou com você em ${date}.`,
      body: p(`Olá, <strong>${escapeHtml(owner)}</strong>.`)
        + p(`<strong>${v}</strong> assinou e compartilhou o laudo do exame <strong>${e}</strong> de <strong>${h}</strong>. Ele já está disponível na página do animal, em Documentos.`),
      cta: { label: 'Ver o laudo', href: link },
      footnote: 'O documento fica guardado no EquiCore. Você pode abrir e baixar quando precisar.',
      reason: 'Você recebeu este aviso porque um veterinário compartilhou um documento do seu animal no EquiCore.',
    }),
    text: [
      `Olá, ${owner}.`,
      `${vet} assinou e compartilhou o laudo do exame ${exam} de ${horse} em ${date}.`,
      `Ver o laudo: ${link}`,
    ].join('\n\n'),
  };
}
