import { useEffect, useState } from 'react';
import { createClient } from '../../lib/supabase';

const C = {
  fg: 'hsl(var(--foreground))',
  muted: 'hsl(var(--muted-foreground))',
  card: 'hsl(var(--card))',
  border: 'hsl(var(--border))',
  bg: 'hsl(var(--background))',
  mutedBg: 'hsl(var(--muted))',
  red: 'hsl(0 84.2% 55%)',
  redText: 'hsl(0 72% 42%)',
  redLight: 'hsl(0 84.2% 55% / 0.08)',
  redBorder: 'hsl(0 84.2% 55% / 0.3)',
  blueLight: 'hsl(221 83% 53% / 0.07)',
  blueBorder: 'hsl(221 83% 53% / 0.25)',
};

const CONFIRM_WORD = 'EXCLUIR';

type Role = 'dono' | 'veterinario';

const WHAT_IS_DELETED: Record<Role, string[]> = {
  dono: [
    'Seu perfil e dados pessoais: nome, e-mail, CPF, telefone, foto e dados do haras.',
    'Todos os equinos que você cadastrou, com fotos, capa, genealogia e informações de saúde.',
    'Alertas, vacinas, exames e documentos anexados a cada animal.',
    'Seus pedidos de vínculo com veterinários.',
    'Sua assinatura: ela é cancelada na hora e não haverá novas cobranças.',
    'Seu login. Não será mais possível entrar com este e-mail e senha.',
  ],
  veterinario: [
    'Seu perfil profissional: nome, e-mail, telefone, CRMV, especialidade e foto.',
    'Todos os proprietários, propriedades e animais que você cadastrou.',
    'Resenhas, fotos, marcas de fogo, exames, laudos em PDF e histórico de saúde dos animais.',
    'A integração com o portal SGQ (credenciais guardadas) e o histórico de sincronizações.',
    'O compartilhamento com donos: eles deixam de ver os animais que você compartilhou.',
    'Seu login. Não será mais possível entrar com este e-mail e senha.',
  ],
};

const NOTE_BY_ROLE: Record<Role, string> = {
  dono: 'Animais que um veterinário cadastrou e compartilhou com você pertencem ao cadastro dele e continuam com ele. Você apenas perde o acesso.',
  veterinario: 'Os donos que tinham vínculo com você voltam para a fila de atribuição da administração, sem nenhum dado seu.',
};

export default function DeleteAccountSection({ role }: { role: Role }) {
  const [open, setOpen] = useState(false);

  return (
    <div style={{ background: C.card, border: `1px solid ${C.redBorder}`, borderRadius: '1rem', overflow: 'hidden', marginTop: '1rem' }}>
      <div style={{ padding: '1rem 1.25rem', borderBottom: `1px solid ${C.redBorder}`, background: C.redLight }}>
        <p style={{ fontSize: '0.9375rem', fontWeight: 700, color: C.redText }}>Excluir conta</p>
      </div>
      <div style={{ padding: '1.25rem' }}>
        <p style={{ fontSize: '0.875rem', color: C.fg, marginBottom: 10, lineHeight: 1.55 }}>
          Ao excluir sua conta, <strong>todos os seus dados são apagados de forma definitiva</strong> dos
          servidores do EquiCore. Não existe lixeira nem prazo para desfazer: depois de confirmada, a
          exclusão não pode ser revertida e nada poderá ser recuperado.
        </p>

        <p style={{ fontSize: '0.8125rem', fontWeight: 700, color: C.fg, margin: '14px 0 6px' }}>O que será apagado</p>
        <ul style={{ margin: 0, paddingLeft: '1.1rem', display: 'flex', flexDirection: 'column', gap: 4 }}>
          {WHAT_IS_DELETED[role].map(item => (
            <li key={item} style={{ fontSize: '0.8125rem', color: C.muted, lineHeight: 1.5 }}>{item}</li>
          ))}
        </ul>
        <p style={{ fontSize: '0.8125rem', color: C.muted, marginTop: 8, lineHeight: 1.5 }}>{NOTE_BY_ROLE[role]}</p>

        <LgpdNotice />

        <button
          type="button"
          onClick={() => setOpen(true)}
          style={{ marginTop: 16, padding: '0.625rem 1.25rem', borderRadius: '0.625rem', background: 'transparent', border: `1px solid ${C.red}`, color: C.redText, fontSize: '0.875rem', fontWeight: 700, cursor: 'pointer' }}
        >
          Excluir minha conta
        </button>
      </div>

      {open && <ConfirmDialog role={role} onClose={() => setOpen(false)} />}
    </div>
  );
}

function LgpdNotice() {
  return (
    <div style={{ marginTop: 16, padding: '0.875rem 1rem', borderRadius: '0.75rem', background: C.blueLight, border: `1px solid ${C.blueBorder}` }}>
      <p style={{ fontSize: '0.8125rem', fontWeight: 700, color: C.fg, marginBottom: 6 }}>Seus direitos pela LGPD</p>
      <p style={{ fontSize: '0.8125rem', color: C.muted, lineHeight: 1.55 }}>
        Esta exclusão atende ao seu direito de eliminação dos dados pessoais, previsto no art. 18, VI, da
        Lei Geral de Proteção de Dados (Lei nº 13.709/2018). Ao confirmar, o EquiCore apaga
        imediatamente seu cadastro, os arquivos enviados e os registros de auditoria ligados à sua
        conta, e encerra o tratamento dos seus dados.
      </p>
      <p style={{ fontSize: '0.8125rem', color: C.muted, lineHeight: 1.55, marginTop: 6 }}>
        Únicas exceções, permitidas pelo art. 16 da LGPD: os registros fiscais de pagamentos já feitos
        ficam com a processadora de pagamentos (Stripe) pelo prazo exigido em lei, e as cópias de
        segurança automáticas da infraestrutura são descartadas no ciclo normal de retenção, sem
        nunca serem usadas para reativar a conta. Dúvidas:{' '}
        <a href="mailto:contato@equicore.com.br" style={{ color: 'hsl(221 83% 45%)' }}>contato@equicore.com.br</a>.
        Veja também a <a href="/privacidade" target="_blank" rel="noopener" style={{ color: 'hsl(221 83% 45%)' }}>Política de Privacidade</a>.
      </p>
    </div>
  );
}

function ConfirmDialog({ role, onClose }: { role: Role; onClose: () => void }) {
  const [understood, setUnderstood] = useState(false);
  const [password, setPassword] = useState('');
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const ready = understood && password.length > 0 && word.trim().toUpperCase() === CONFIRM_WORD && !busy;

  useEffect(() => {
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape' && !busy) onClose(); }
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [busy, onClose]);

  async function handleDelete(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/account/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, confirmation: word }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error ?? 'Não foi possível excluir a conta. Tente de novo.');
        setBusy(false);
        return;
      }
      await createClient().auth.signOut({ scope: 'local' }).catch(() => {});
      window.location.href = '/conta-excluida';
    } catch {
      setError('Falha de conexão. Verifique a internet e tente de novo.');
      setBusy(false);
    }
  }

  const input: React.CSSProperties = {
    width: '100%', padding: '0.5625rem 0.875rem', borderRadius: '0.625rem',
    border: `1px solid ${C.border}`, background: C.bg, color: C.fg,
    fontSize: '0.875rem', outline: 'none', boxSizing: 'border-box',
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-account-title"
      onClick={() => { if (!busy) onClose(); }}
      style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'hsl(0 0% 0% / 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
    >
      <form
        onSubmit={handleDelete}
        onClick={e => e.stopPropagation()}
        style={{ width: '100%', maxWidth: 460, maxHeight: '90vh', overflowY: 'auto', background: C.card, border: `1px solid ${C.border}`, borderRadius: '1rem', padding: '1.5rem', boxShadow: '0 20px 50px hsl(0 0% 0% / 0.3)' }}
      >
        <h2 id="delete-account-title" style={{ fontSize: '1.125rem', fontWeight: 800, color: C.redText, marginBottom: 8 }}>
          Excluir conta definitivamente?
        </h2>
        <p style={{ fontSize: '0.875rem', color: C.fg, lineHeight: 1.55, marginBottom: 12 }}>
          {role === 'veterinario'
            ? 'Todos os seus proprietários, propriedades, animais, exames, laudos e a integração SGQ serão apagados agora.'
            : 'Todos os seus equinos, fotos, alertas, documentos e a sua assinatura serão apagados agora.'}
          {' '}Salve antes qualquer documento que queira guardar. <strong>Esta ação não pode ser desfeita.</strong>
        </p>

        <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '0.75rem', borderRadius: '0.625rem', background: C.redLight, border: `1px solid ${C.redBorder}`, cursor: 'pointer', marginBottom: 14 }}>
          <input type="checkbox" checked={understood} onChange={e => setUnderstood(e.target.checked)} style={{ marginTop: 3, accentColor: C.red, flexShrink: 0 }} />
          <span style={{ fontSize: '0.8125rem', color: C.fg, lineHeight: 1.5 }}>
            Estou ciente de que vou perder <strong>todos os meus dados</strong> de forma permanente e que
            o EquiCore não conseguirá recuperá-los depois.
          </span>
        </label>

        <div style={{ marginBottom: 12 }}>
          <label htmlFor="delete-pwd" style={{ display: 'block', fontSize: '0.8125rem', fontWeight: 600, color: C.fg, marginBottom: 6 }}>Sua senha</label>
          <input id="delete-pwd" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} placeholder="••••••••" style={input} />
        </div>

        <div style={{ marginBottom: 14 }}>
          <label htmlFor="delete-word" style={{ display: 'block', fontSize: '0.8125rem', fontWeight: 600, color: C.fg, marginBottom: 6 }}>
            Digite <strong style={{ color: C.redText, letterSpacing: '0.04em' }}>{CONFIRM_WORD}</strong> para confirmar
          </label>
          <input id="delete-word" type="text" autoComplete="off" autoCapitalize="characters" spellCheck={false} value={word} onChange={e => setWord(e.target.value)} placeholder={CONFIRM_WORD} style={input} />
        </div>

        {error && <p role="alert" style={{ fontSize: '0.8125rem', fontWeight: 600, color: C.redText, marginBottom: 12 }}>{error}</p>}

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <button type="button" onClick={onClose} disabled={busy} style={{ padding: '0.625rem 1.25rem', borderRadius: '0.625rem', background: C.mutedBg, border: `1px solid ${C.border}`, color: C.fg, fontSize: '0.875rem', fontWeight: 600, cursor: busy ? 'not-allowed' : 'pointer' }}>
            Cancelar
          </button>
          <button type="submit" disabled={!ready} style={{ padding: '0.625rem 1.25rem', borderRadius: '0.625rem', background: ready ? C.red : 'hsl(0 60% 75%)', border: 'none', color: '#fff', fontSize: '0.875rem', fontWeight: 700, cursor: ready ? 'pointer' : 'not-allowed' }}>
            {busy ? 'Excluindo tudo…' : 'Excluir definitivamente'}
          </button>
        </div>
      </form>
    </div>
  );
}
