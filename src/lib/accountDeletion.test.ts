import { describe, expect, it } from 'vitest';
import { collectStorageRefs, deleteAccountCompletely, storageRefsFrom } from './accountDeletion';

const UID = '11111111-2222-3333-4444-555555555555';

describe('storageRefsFrom', () => {
  it('reconhece URL pública legada com querystring', () => {
    expect(storageRefsFrom(`https://x.supabase.co/storage/v1/object/public/avatars/${UID}/avatar.png?t=1`))
      .toEqual([{ bucket: 'avatars', path: `${UID}/avatar.png` }]);
  });
  it('reconhece path relativo do bucket docs', () => {
    expect(storageRefsFrom(`${UID}/equinos/abc/foto-frente-1.jpg`))
      .toEqual([{ bucket: 'docs', path: `${UID}/equinos/abc/foto-frente-1.jpg` }]);
  });
  it('ignora texto comum e não-strings', () => {
    expect(storageRefsFrom('Alazã')).toEqual([]);
    expect(storageRefsFrom(42)).toEqual([]);
    expect(storageRefsFrom(null)).toEqual([]);
  });
  it('deduplica entre linhas', () => {
    const p = `${UID}/equinos/a/capa.jpg`;
    expect(collectStorageRefs([{ a: p }, { b: p, c: 'x' }])).toHaveLength(1);
  });
});

// Banco falso: registra cada operação na ordem em que acontece.
function fakeDb(tables: Record<string, Record<string, unknown>[]>, files: Record<string, string[]>) {
  const log: string[] = [];
  const db = {
    log,
    from(table: string) {
      let op = 'select';
      let payload: unknown;
      const q: any = {
        select() { op = 'select'; return q; },
        delete() { op = 'delete'; return q; },
        update(p: unknown) { op = 'update'; payload = p; return q; },
        eq(col: string, val: string) { return q.run(col, [val]); },
        in(col: string, vals: string[]) { return q.run(col, vals); },
        or(expr: string) { log.push(`${op} ${table} or(${expr})`); return Promise.resolve({ error: null }); },
        run(col: string, vals: string[]) {
          const rows = (tables[table] ?? []).filter(r => vals.includes(r[col] as string));
          if (op === 'select') return Promise.resolve({ data: rows, error: null });
          log.push(`${op} ${table}.${col}${payload ? ' ' + JSON.stringify(payload) : ''}`);
          if (op === 'delete') tables[table] = (tables[table] ?? []).filter(r => !vals.includes(r[col] as string));
          return Promise.resolve({ error: null });
        },
      };
      return q;
    },
    storage: {
      listBuckets: () => Promise.resolve({ data: [{ name: 'docs' }, { name: 'avatars' }], error: null }),
      from(bucket: string) {
        return {
          list(prefix: string) {
            const all = files[bucket] ?? [];
            const names = new Map<string, boolean>();
            for (const f of all) {
              if (!f.startsWith(prefix + '/')) continue;
              const rest = f.slice(prefix.length + 1);
              const [head, ...tail] = rest.split('/');
              names.set(head, tail.length > 0);
            }
            return Promise.resolve({ data: [...names].map(([name, isDir]) => ({ name, id: isDir ? null : 'id' })), error: null });
          },
          remove(paths: string[]) {
            log.push(`remove ${bucket} ${[...paths].sort().join(',')}`);
            return Promise.resolve({ data: [], error: null });
          },
        };
      },
    },
    auth: { admin: { deleteUser(id: string) { log.push(`deleteUser ${id}`); return Promise.resolve({ error: null }); } } },
  };
  return db;
}

describe('deleteAccountCompletely', () => {
  it('cancela Stripe, apaga arquivos, linhas, auditoria e por fim o login', async () => {
    const legacy = `https://x.supabase.co/storage/v1/object/public/docs/equinos/old/foto.jpg`;
    const db = fakeDb(
      {
        profiles: [{ id: UID, avatar_url: `https://x.supabase.co/storage/v1/object/public/avatars/${UID}/avatar.png?t=9` }],
        subscriptions: [{ owner_id: UID, stripe_customer_id: 'cus_1' }],
        equinos: [{ id: 'e1', user_id: UID, photo_frente: legacy }],
        equine_alerts: [{ id: 'a1', equine_id: 'e1' }],
        vet_equines: [], vet_equine_exams: [], vet_equine_health_records: [],
      },
      { docs: [`${UID}/equinos/e1/capa.jpg`], avatars: [`${UID}/avatar.png`] },
    );
    const deleted: string[] = [];
    const stripe = { customers: { del: async (id: string) => { deleted.push(id); } } };

    const summary = await deleteAccountCompletely(db, stripe, UID);

    expect(deleted).toEqual(['cus_1']);
    expect(summary.stripeCustomerDeleted).toBe(true);
    expect(db.log).toContain(`remove docs ${UID}/equinos/e1/capa.jpg,equinos/old/foto.jpg`);
    expect(db.log).toContain(`remove avatars ${UID}/avatar.png`);

    const idx = (s: string) => db.log.findIndex(l => l.startsWith(s));
    // vet_equines antes de vet_owners (FK RESTRICT)
    expect(idx('delete vet_equines')).toBeLessThan(idx('delete vet_owners'));
    // vínculos endereçados ao vet voltam para a fila do admin
    expect(db.log.some(l => l.startsWith('update vet_owner_links.vet_id') && l.includes('"vet_id":null'))).toBe(true);
    // auditoria antes do login (deleteUser zera actor_id)
    expect(idx('delete audit_log')).toBeLessThan(idx('deleteUser'));
    expect(db.log[db.log.length - 1]).toBe(`deleteUser ${UID}`);
    expect(idx('delete profiles')).toBeGreaterThan(-1);
    expect(idx('delete equinos')).toBeGreaterThan(-1);
    expect(idx('delete equine_alerts')).toBeLessThan(idx('delete equinos'));
  });

  it('não apaga nada se a Stripe falhar', async () => {
    const db = fakeDb({ subscriptions: [{ owner_id: UID, stripe_customer_id: 'cus_1' }] }, {});
    const stripe = { customers: { del: async () => { throw Object.assign(new Error('boom'), { code: 'api_error' }); } } };
    await expect(deleteAccountCompletely(db, stripe, UID)).rejects.toThrow(/Stripe/);
    expect(db.log).toEqual([]);
  });

  it('exige Stripe configurada quando há cliente', async () => {
    const db = fakeDb({ subscriptions: [{ owner_id: UID, stripe_customer_id: 'cus_1' }] }, {});
    await expect(deleteAccountCompletely(db, null, UID)).rejects.toThrow(/Stripe/);
    expect(db.log).toEqual([]);
  });

  it('segue se o cliente Stripe já tinha sido removido (nova tentativa)', async () => {
    const db = fakeDb({ subscriptions: [{ owner_id: UID, stripe_customer_id: 'cus_1' }] }, {});
    const stripe = { customers: { del: async () => { throw Object.assign(new Error('gone'), { code: 'resource_missing' }); } } };
    await deleteAccountCompletely(db, stripe, UID);
    expect(db.log[db.log.length - 1]).toBe(`deleteUser ${UID}`);
  });
});
