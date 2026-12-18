// Painel do veterinário na tela do laudo (17/12/2026): 1) baixar o laudo
// montado em PDF, 2) assinar fora do app, 3) enviar o PDF assinado e
// compartilhar com o dono (que recebe e-mail). Não aparece na impressão.
import { useEffect, useRef, useState } from 'react';
import { signersText } from '../../lib/documentSigners';

interface Doc {
  id: string;
  file_name: string | null;
  shared_with_owner: boolean;
  shared_at: string | null;
  created_at: string;
  signers?: unknown;
  signature_match?: string | null;
}

const GREEN = '#138471';
const fmt = (iso: string | null) => iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '';

const EMAIL_MSG: Record<string, string> = {
  sent: 'Compartilhado. O dono recebeu um e-mail avisando.',
  no_account: 'Compartilhado. O dono ainda não tem conta no EquiCore com o CPF/CNPJ do proprietário; ele verá o documento quando se cadastrar.',
  failed: 'Compartilhado, mas o e-mail ao dono não pôde ser enviado.',
  unavailable: 'Compartilhado. O envio de e-mail está desligado no servidor.',
  already: 'Compartilhado de novo (o dono já tinha sido avisado antes).',
};

export default function SignedDocsPanel({ examId, montadoHref }: { examId: string; montadoHref: string }) {
  const [docs, setDocs] = useState<Doc[]>([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function load() {
    const res = await fetch(`/api/documentos?examId=${examId}`);
    const body = await res.json().catch(() => ({}));
    setDocs(body.documents ?? []);
    setUnavailable(body.unavailable ?? null);
    setLoading(false);
  }
  useEffect(() => { load(); }, [examId]);

  async function upload(file: File) {
    setMsg(null);
    if (file.type && file.type !== 'application/pdf') { setMsg({ ok: false, text: 'Envie o PDF assinado.' }); return; }
    setBusy('upload');
    const form = new FormData();
    form.set('examId', examId);
    form.set('file', file);
    const res = await fetch('/api/documentos', { method: 'POST', body: form });
    const body = await res.json().catch(() => ({}));
    setBusy(null);
    if (res.status === 413) { setMsg({ ok: false, text: 'Arquivo grande demais para enviar.' }); return; }
    if (!res.ok) { setMsg({ ok: false, text: body.error ?? 'Falha ao enviar.' }); return; }
    const seal = signersText(body.document?.signers) ?? 'PDF assinado enviado';
    setMsg(body.document?.signature_match === 'diferente'
      ? { ok: false, text: `${seal}. A assinatura é válida, mas o nome é diferente do seu cadastro. Confira se é o arquivo certo antes de compartilhar.` }
      : { ok: true, text: `${seal}. Assinatura válida: agora é só compartilhar com o dono.` });
    load();
  }

  async function share(doc: Doc, shared: boolean) {
    if (shared && !confirm('Compartilhar este laudo assinado com o dono? Ele recebe um e-mail e o animal passa a aparecer no aplicativo dele.')) return;
    setMsg(null);
    setBusy(doc.id);
    const res = await fetch('/api/documentos/compartilhar', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: doc.id, shared }),
    });
    const body = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) { setMsg({ ok: false, text: body.error ?? 'Falha ao compartilhar.' }); return; }
    setMsg({ ok: body.email !== 'failed', text: shared ? EMAIL_MSG[body.email] ?? 'Compartilhado.' : 'O dono deixou de ver este documento.' });
    load();
  }

  async function remove(doc: Doc) {
    if (!confirm('Excluir este PDF assinado? Se estiver compartilhado, o dono deixa de vê-lo.')) return;
    setBusy(doc.id);
    const res = await fetch(`/api/documentos?id=${doc.id}`, { method: 'DELETE' });
    setBusy(null);
    if (!res.ok) { setMsg({ ok: false, text: 'Não foi possível excluir.' }); return; }
    load();
  }

  const step = (n: number, title: string, children: React.ReactNode) => (
    <div style={{ display: 'flex', gap: 12, padding: '12px 0', borderTop: n > 1 ? '1px solid #e3e9e7' : 'none' }}>
      <span style={{ width: 26, height: 26, borderRadius: 13, background: '#e3f2ee', color: GREEN, fontWeight: 800, fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{n}</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 14, color: '#17201d' }}>{title}</p>
        <div style={{ marginTop: 6, fontSize: 13, color: '#5f6b67' }}>{children}</div>
      </div>
    </div>
  );

  return (
    <section className="no-print" style={{ maxWidth: '210mm', margin: '0 auto 16px', background: '#fff', border: '1px solid #cfe3dd', borderRadius: 14, padding: '14px 18px' }}>
      <p style={{ margin: '0 0 4px', fontSize: 11, fontWeight: 800, letterSpacing: '0.1em', textTransform: 'uppercase', color: GREEN }}>Assinatura e compartilhamento</p>
      {step(1, 'Baixe o laudo montado', <>
        PDF único com capa (animal, proprietário, propriedade e exame), resenha e o laudo do laboratório.{' '}
        <a href={montadoHref} className="doc-btn doc-btn-primary" style={{ marginTop: 8 }}>Baixar laudo montado (PDF)</a>
      </>)}
      {step(2, 'Assine fora do EquiCore', <>Use o assinador do gov.br ou o seu certificado digital e salve o PDF assinado. Não imprima nem salve o arquivo de novo depois: isso invalida a assinatura.</>)}
      {step(3, 'Envie o PDF assinado e compartilhe com o dono', <>
        {unavailable ? <span style={{ color: '#9a5a05' }}>{unavailable}</span> : (
          <>
            <input ref={fileRef} type="file" accept="application/pdf" style={{ display: 'none' }}
                   onChange={e => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ''; }} />
            <button type="button" className="doc-btn" disabled={busy === 'upload'} onClick={() => fileRef.current?.click()}>
              {busy === 'upload' ? 'Conferindo a assinatura…' : 'Enviar PDF assinado'}
            </button>
            {loading ? <p style={{ margin: '8px 0 0' }}>Carregando…</p> : docs.length > 0 && (
              <ul style={{ listStyle: 'none', margin: '10px 0 0', padding: 0 }}>
                {docs.map(doc => (
                  <li key={doc.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '8px 0', borderTop: '1px solid #eef2f0' }}>
                    <span style={{ flex: 1, minWidth: 180 }}>
                      <strong style={{ color: '#17201d' }}>{doc.file_name || 'Laudo assinado'}</strong>
                      <br />
                      {signersText(doc.signers)
                        ? <span style={{ color: GREEN, fontWeight: 600 }}>✓ {signersText(doc.signers)}</span>
                        : <span style={{ color: '#9a5a05' }}>Assinatura não conferida pelo EquiCore</span>}
                      {doc.signature_match === 'diferente' && <span style={{ color: '#9a5a05' }}> · nome diferente do seu cadastro</span>}
                      <br />
                      enviado em {fmt(doc.created_at)}{doc.shared_with_owner ? ` · compartilhado em ${fmt(doc.shared_at)}` : ' · não compartilhado'}
                    </span>
                    <a className="doc-btn" href={`/api/documentos/arquivo?id=${doc.id}`} target="_blank" rel="noopener">Abrir</a>
                    {doc.shared_with_owner
                      ? <button type="button" className="doc-btn" disabled={busy === doc.id} onClick={() => share(doc, false)}>Parar de compartilhar</button>
                      : <button type="button" className="doc-btn doc-btn-primary" disabled={busy === doc.id} onClick={() => share(doc, true)}>Compartilhar com o dono</button>}
                    <button type="button" className="doc-btn" style={{ color: '#b42323' }} disabled={busy === doc.id} onClick={() => remove(doc)}>Excluir</button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </>)}
      {msg && <p role="status" style={{ margin: '8px 0 0', fontSize: 13, fontWeight: 600, color: msg.ok ? GREEN : '#b42323' }}>{msg.text}</p>}
    </section>
  );
}
