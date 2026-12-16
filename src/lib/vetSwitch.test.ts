import { describe, expect, it } from 'vitest';
import { currentLink, switchVet, type VetLinkRow } from './vetSwitch';
import { vetAssignedEmail, vetRemovedEmail } from './vetSwitchEmails';
import { safeNext } from './safeNext';

const OWNER = { id: '00000000-0000-4000-8000-000000000001', name: 'Ana', email: 'ana@example.com' };
const OLD = '00000000-0000-4000-8000-0000000000a1';
const NEW = '00000000-0000-4000-8000-0000000000b2';

type Row = Record<string, unknown>;

// Banco falso mínimo: aplica os filtros e as escritas numa lista em memória.
function fakeDb(links: Row[], profiles: Row[], beforeUpdate?: (links: Row[]) => void) {
  const tables: Record<string, Row[]> = { vet_owner_links: links, profiles };
  return {
    tables,
    from(table: string) {
      let op = 'select'; let payload: Row = {};
      const filters: ((r: Row) => boolean)[] = [];
      const run = () => {
        if (op === 'insert') { tables[table].push({ id: 'novo', ...payload }); return { data: null, error: null }; }
        if (op === 'update') beforeUpdate?.(tables[table]);
        const hit = tables[table].filter(r => filters.every(f => f(r)));
        if (op === 'update') hit.forEach(r => Object.assign(r, payload));
        if (op === 'delete') tables[table] = tables[table].filter(r => !hit.includes(r));
        return { data: hit.map(r => ({ ...r })), error: null };
      };
      const q: any = {
        select: () => q, order: () => q,
        insert: (p: Row) => { op = 'insert'; payload = p; return q; },
        update: (p: Row) => { op = 'update'; payload = p; return q; },
        delete: () => { op = 'delete'; return q; },
        eq: (c: string, v: unknown) => { filters.push(r => r[c] === v); return q; },
        in: (c: string, v: unknown[]) => { filters.push(r => v.includes(r[c])); return q; },
        maybeSingle: () => { const { data } = run(); return Promise.resolve({ data: data?.[0] ?? null, error: null }); },
        then: (ok: any, ko: any) => Promise.resolve(run()).then(ok, ko),
      };
      return q;
    },
  };
}

const vets = () => [{ id: OLD, role: 'veterinario' }, { id: NEW, role: 'veterinario' }];
const link = (id: string, vet_id: string | null, status: string, day: number): Row =>
  ({ id, owner_id: OWNER.id, vet_id, status, requested_at: `2026-01-0${day}T00:00:00+00:00` });

describe('switchVet', () => {
  it('passa a titularidade e informa quem saiu', async () => {
    const db = fakeDb([link('l1', OLD, 'accepted', 1)], vets());
    expect(await switchVet(db, OWNER, NEW)).toEqual({ ok: true, previousVetIds: [OLD] });
    expect(db.tables.vet_owner_links).toHaveLength(1);
    expect(db.tables.vet_owner_links[0]).toMatchObject({ id: 'l1', vet_id: NEW, status: 'accepted', owner_email: OWNER.email });
  });
  it('cria o vínculo quando o dono ainda não tinha nenhum', async () => {
    const db = fakeDb([], vets());
    expect(await switchVet(db, OWNER, NEW)).toEqual({ ok: true, previousVetIds: [] });
    expect(db.tables.vet_owner_links[0]).toMatchObject({ owner_id: OWNER.id, vet_id: NEW, status: 'accepted' });
  });
  it('não trata como desligado quem só tinha um pedido pendente ou recusado', async () => {
    const db = fakeDb([link('l1', OLD, 'pending', 2), link('l2', OLD, 'rejected', 1)], vets());
    expect(await switchVet(db, OWNER, NEW)).toEqual({ ok: true, previousVetIds: [] });
    expect(db.tables.vet_owner_links).toHaveLength(1);
  });
  it('não mexe nos vínculos de outros donos', async () => {
    const other = { ...link('x', OLD, 'accepted', 1), owner_id: 'outro' };
    const db = fakeDb([link('l1', OLD, 'accepted', 1), other], vets());
    await switchVet(db, OWNER, NEW);
    expect(db.tables.vet_owner_links.find(r => r.id === 'x')).toMatchObject({ vet_id: OLD });
  });
  it('recusa o mesmo veterinário, quem não é veterinário, suspenso e id inválido', async () => {
    const run = (profiles: Row[], id: string) => switchVet(fakeDb([link('l1', OLD, 'accepted', 1)], profiles), OWNER, id);
    expect(await run(vets(), OLD)).toEqual({ ok: false, reason: 'same_vet' });
    expect(await run([{ id: NEW, role: 'dono' }], NEW)).toEqual({ ok: false, reason: 'vet_not_found' });
    expect(await run([{ id: NEW, role: 'veterinario', suspended: true }], NEW)).toEqual({ ok: false, reason: 'vet_not_found' });
    expect(await run(vets(), 'abc')).toEqual({ ok: false, reason: 'vet_not_found' });
  });
  it('detecta troca concorrente', async () => {
    const db = fakeDb([link('l1', OLD, 'accepted', 1)], vets(), ls => { ls[0].requested_at = 'mudou'; });
    expect(await switchVet(db, OWNER, NEW)).toEqual({ ok: false, reason: 'conflict' });
  });
});

describe('currentLink', () => {
  it('prefere o aceito ao pedido pendente mais novo', () => {
    const rows = [link('p', NEW, 'pending', 3), link('a', OLD, 'accepted', 1)] as unknown as VetLinkRow[];
    expect(currentLink(rows)?.id).toBe('a');
    expect(currentLink([])).toBeNull();
  });
});

describe('e-mails', () => {
  it('escapa HTML e remove quebras de linha do assunto', () => {
    const m = vetRemovedEmail({ vetName: '<b>Bia</b>', ownerName: 'Ana\r\nBcc: x@example.com' });
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.html).toContain('&lt;b&gt;Bia');
    expect(m.html).not.toContain('<b>Bia');
  });
  it('e-mail de quem assume traz o acesso, o contato e os cavalos', () => {
    const horses = Array.from({ length: 14 }, (_, i) => `Cavalo ${i + 1}`);
    const m = vetAssignedEmail({ vetName: 'Bia', ownerName: 'Ana', ownerEmail: OWNER.email, horses });
    expect(m.html).toContain('href="https://www.equicore.com.br/vet/vinculos"');
    expect(m.html).toContain(OWNER.email);
    expect(m.html).toContain('14 cavalos no plantel');
    expect(m.html).toContain('e mais 2');
  });
});

describe('safeNext', () => {
  it('aceita só caminhos internos das áreas logadas', () => {
    expect(safeNext('/vet/vinculos')).toBe('/vet/vinculos');
    for (const bad of ['https://x.com', '//x.com', '/\\x.com', '/vet/../api', '/vetx', '/login', '', null, 'javascript:alert(1)']) {
      expect(safeNext(bad)).toBeNull();
    }
  });
});
