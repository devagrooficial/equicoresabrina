import { useEffect, useState } from 'react';
import { createClient } from '../../lib/supabase';
import type { VetSummary } from '../../lib/vetSwitch';

const C = {
  green: 'hsl(168 83% 29%)',
  greenLight: 'hsl(168 83% 29% / 0.08)',
  greenBorder: 'hsl(168 83% 29% / 0.25)',
  fg: 'hsl(var(--foreground))',
  muted: 'hsl(var(--muted-foreground))',
  card: 'hsl(var(--card))',
  border: 'hsl(var(--border))',
  bg: 'hsl(var(--background))',
  muted_bg: 'hsl(var(--muted))',
  amberLight: 'hsl(38 92% 50% / 0.14)',
  redBorder: 'hsl(0 84.2% 55% / 0.35)',
  redLight: 'hsl(0 84.2% 55% / 0.08)',
};

const card: React.CSSProperties = { background: C.card, border: `1px solid ${C.border}`, borderRadius: '1rem', padding: '1.25rem', marginBottom: '1rem' };
const primaryBtn: React.CSSProperties = { padding: '0.5625rem 1.25rem', borderRadius: '0.625rem', background: C.green, color: '#fff', fontWeight: 600, fontSize: '0.875rem', border: 'none', cursor: 'pointer', whiteSpace: 'nowrap' };
const ghostBtn: React.CSSProperties = { ...primaryBtn, background: C.muted_bg, color: C.fg, border: `1px solid ${C.border}` };

interface State { vet: VetSummary | null; status: 'accepted' | 'pending' | null; canSwitch: boolean }

const vetName = (v: VetSummary) => v.full_name || 'Veterinário(a)';
const vetInfo = (v: VetSummary) => [v.crmv && `CRMV ${v.crmv}`, v.specialty].filter(Boolean).join(' · ') || 'Veterinário(a)';

export default function MeuVeterinarioTab() {
  const supabase = createClient();
  const [state, setState]         = useState<State | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false); // painel de busca aberto
  const [query, setQuery]         = useState('');
  const [results, setResults]     = useState<VetSummary[]>([]);
  const [busy, setBusy]           = useState(false);
  const [chosen, setChosen]       = useState<VetSummary | null>(null);
  const [msg, setMsg]             = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    fetch('/api/vinculo/veterinario')
      .then(async r => {
        const body = await r.json();
        if (!r.ok) throw new Error(body.error);
        setState(body);
      })
      .catch(err => setLoadError(err?.message || 'Não foi possível carregar seu veterinário.'));
  }, []);

  function closeSearch() {
    setSearching(false); setQuery(''); setResults([]); setChosen(null);
  }

  async function search(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null); setChosen(null);
    if (query.trim().length < 2) { setResults([]); setMsg({ ok: false, text: 'Digite ao menos 2 caracteres (nome ou CRMV).' }); return; }
    setBusy(true);
    const { data, error } = await supabase.rpc('search_veterinarios', { p_query: query.trim() });
    setBusy(false);
    const current = state?.status === 'accepted' ? state.vet?.id : null;
    const found = ((data ?? []) as VetSummary[]).filter(v => v.id !== current);
    setResults(found);
    if (error) setMsg({ ok: false, text: 'Não foi possível buscar agora. Tente novamente.' });
    else if (!found.length) setMsg({ ok: false, text: 'Nenhum outro veterinário encontrado com esse nome ou CRMV.' });
  }

  async function confirm() {
    if (!chosen) return;
    setBusy(true); setMsg(null);
    try {
      const r = await fetch('/api/vinculo/veterinario', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ vetId: chosen.id }),
      });
      const body = await r.json();
      if (!r.ok) { setMsg({ ok: false, text: body.error ?? 'Não foi possível concluir a troca.' }); return; }
      setState({ vet: body.vet ?? chosen, status: 'accepted', canSwitch: true });
      closeSearch();
      setMsg(body.emailsSent
        ? { ok: true, text: `${vetName(chosen)} agora cuida dos seus cavalos. Os avisos foram enviados por e-mail.` }
        : { ok: false, text: `${vetName(chosen)} agora cuida dos seus cavalos, mas um dos avisos por e-mail não foi enviado. Avise o veterinário diretamente.` });
    } catch {
      setMsg({ ok: false, text: 'Falha de conexão. Recarregue a página para conferir o vínculo.' });
    } finally {
      setBusy(false);
    }
  }

  if (loadError) return <p role="alert" style={{ color: C.fg, fontSize: '0.875rem', padding: '2rem 0' }}>{loadError}</p>;
  if (!state) return <p style={{ color: C.muted, fontSize: '0.875rem', padding: '2rem 0' }}>Carregando…</p>;

  const { vet, status, canSwitch } = state;
  const leaving = status === 'accepted' ? vet : null;

  return (
    <div>
      <div style={card}>
        <p style={{ fontSize: '0.875rem', fontWeight: 700, color: C.fg, marginBottom: '1rem' }}>Veterinário responsável</p>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 200 }}>
            {vet ? (
              <>
                <p style={{ fontSize: '1rem', fontWeight: 700, color: C.fg }}>{vetName(vet)}</p>
                <p style={{ fontSize: '0.8125rem', color: C.muted, marginTop: 2 }}>{vetInfo(vet)}</p>
                <span style={{ display: 'inline-block', marginTop: 8, padding: '3px 10px', borderRadius: 999, fontSize: '0.75rem', fontWeight: 600, background: status === 'accepted' ? C.greenLight : C.amberLight, color: status === 'accepted' ? C.green : C.fg }}>
                  {status === 'accepted' ? 'Vínculo ativo' : 'Aguardando resposta'}
                </span>
              </>
            ) : (
              <p style={{ fontSize: '0.875rem', color: C.muted }}>Você ainda não tem um veterinário vinculado.</p>
            )}
          </div>
          {canSwitch && !searching && (
            <button type="button" onClick={() => { setMsg(null); setSearching(true); }} style={primaryBtn}>
              {vet ? 'Trocar veterinário' : 'Escolher veterinário'}
            </button>
          )}
        </div>
        {!canSwitch && (
          <p style={{ fontSize: '0.8125rem', color: C.muted, marginTop: 12 }}>A troca de veterinário está indisponível no momento.</p>
        )}
      </div>

      {searching && (
        <div style={card}>
          <form onSubmit={search}>
            <label htmlFor="vet-search" style={{ display: 'block', fontSize: '0.875rem', fontWeight: 700, color: C.fg, marginBottom: 10 }}>Buscar veterinário</label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input id="vet-search" type="text" value={query} onChange={e => setQuery(e.target.value)} autoFocus placeholder="Nome ou CRMV (ex.: MT-12345)"
                style={{ flex: 1, minWidth: 180, padding: '0.5625rem 0.875rem', borderRadius: '0.625rem', border: `1px solid ${C.border}`, background: C.bg, color: C.fg, fontSize: '0.875rem' }} />
              <button type="submit" disabled={busy} style={{ ...primaryBtn, opacity: busy ? 0.7 : 1 }}>Buscar</button>
              <button type="button" disabled={busy} onClick={() => { closeSearch(); setMsg(null); }} style={ghostBtn}>Cancelar</button>
            </div>
          </form>

          {!chosen && results.map(v => (
            <div key={v.id} style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10, padding: '0.75rem 1rem', borderRadius: '0.75rem', border: `1px solid ${C.border}` }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ fontSize: '0.875rem', fontWeight: 700, color: C.fg }}>{vetName(v)}</p>
                <p style={{ fontSize: '0.75rem', color: C.muted }}>{vetInfo(v)}</p>
              </div>
              <button type="button" onClick={() => { setMsg(null); setChosen(v); }} style={ghostBtn}>Escolher</button>
            </div>
          ))}

          {chosen && (
            <div style={{ marginTop: 14, padding: '1rem', borderRadius: '0.75rem', background: C.greenLight, border: `1px solid ${C.greenBorder}` }}>
              <p style={{ fontSize: '0.9375rem', fontWeight: 700, color: C.fg }}>
                {leaving ? `Trocar ${vetName(leaving)} por ${vetName(chosen)}?` : `Escolher ${vetName(chosen)} como veterinário?`}
              </p>
              <p style={{ fontSize: '0.8125rem', lineHeight: 1.6, color: C.muted, margin: '6px 0 14px' }}>
                {vetName(chosen)} assume agora e recebe por e-mail seu nome, seu contato e os nomes dos seus cavalos.
                {leaving && ` ${vetName(leaving)} receberá um e-mail avisando que o vínculo foi encerrado.`}
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" onClick={confirm} disabled={busy} style={{ ...primaryBtn, opacity: busy ? 0.7 : 1 }}>
                  {busy ? 'Confirmando…' : leaving ? 'Confirmar troca' : 'Confirmar escolha'}
                </button>
                <button type="button" onClick={() => setChosen(null)} disabled={busy} style={ghostBtn}>Voltar</button>
              </div>
            </div>
          )}
        </div>
      )}

      {msg && (
        <p role="status" style={{ padding: '0.75rem 1rem', borderRadius: '0.75rem', fontSize: '0.875rem', fontWeight: 500, background: msg.ok ? C.greenLight : C.redLight, border: `1px solid ${msg.ok ? C.greenBorder : C.redBorder}`, color: C.fg }}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
