import nodemailer from 'nodemailer';

// Envio de e-mail por SMTP. Server-only. Padrão: caixa do domínio na
// Hostinger, que já tem SPF e DKIM publicados em equicore.com.br.

export interface Mail { to: string; subject: string; html: string; text: string }

export function isMailConfigured(): boolean {
  return Boolean(import.meta.env.SMTP_USER && import.meta.env.SMTP_PASS);
}

export async function sendMail(mail: Mail): Promise<void> {
  if (!isMailConfigured()) throw new Error('SMTP_USER/SMTP_PASS não configurados.');
  const port = Number(import.meta.env.SMTP_PORT || 465);
  const transport = nodemailer.createTransport({
    host: import.meta.env.SMTP_HOST || 'smtp.hostinger.com',
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: { user: import.meta.env.SMTP_USER, pass: import.meta.env.SMTP_PASS },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  await transport.sendMail({
    from: { name: 'EquiCore', address: import.meta.env.SMTP_USER },
    ...mail,
  });
}
