import { isValidUUID } from './supabase';

// Troca do veterinário responsável, feita pelo próprio dono. Server-only:
// recebe o client service_role, porque a RLS de vet_owner_links não permite
// que o dono altere um vínculo existente.

export interface VetLinkRow {
  id: string;
  vet_id: string | null;
  status: 'pending' | 'accepted' | 'rejected';
  requested_at: string;
}

export interface VetSummary {
  id: string;
  full_name: string | null;
  crmv: string | null;
  specialty: string | null;
}

/** Vínculo a exibir como atual: o aceito mais recente; senão, o pedido em aberto mais recente. */
export function currentLink(rows: VetLinkRow[]): VetLinkRow | null {
  const recent = [...rows].sort((a, b) => b.requested_at.localeCompare(a.requested_at));
  return recent.find(r => r.vet_id && r.status === 'accepted')
    ?? recent.find(r => r.vet_id && r.status === 'pending')
    ?? null;
}

export type SwitchResult =
  | { ok: true; previousVetIds: string[] }
  | { ok: false; reason: 'same_vet' | 'vet_not_found' | 'conflict' };

function check(step: string, error: { message?: string } | null) {
  if (error) throw new Error(`${step}: ${error.message ?? 'erro desconhecido'}`);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function listOwnerLinks(db: any, ownerId: string): Promise<VetLinkRow[]> {
  const { data, error } = await db.from('vet_owner_links')
    .select('id, vet_id, status, requested_at')
    .eq('owner_id', ownerId)
    .order('requested_at', { ascending: false });
  check('listar vínculos', error);
  return data ?? [];
}

/**
 * Passa a titularidade para `newVetId`. O dono fica com uma única linha de
 * vínculo: a atual é redirecionada num só UPDATE (nunca há um instante com dois
 * veterinários ou nenhum) e pedidos antigos que sobraram são removidos.
 * Retorna quem estava efetivamente vinculado (aceito) e saiu.
 */
export async function switchVet(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  owner: { id: string; name: string; email: string },
  newVetId: string,
): Promise<SwitchResult> {
  if (!isValidUUID(newVetId) || newVetId === owner.id) return { ok: false, reason: 'vet_not_found' };

  const { data: vet, error: vetError } = await db.from('profiles')
    .select('id, role, suspended').eq('id', newVetId).maybeSingle();
  check('buscar veterinário', vetError);
  if (!vet || vet.role !== 'veterinario' || vet.suspended === true) return { ok: false, reason: 'vet_not_found' };

  const rows = await listOwnerLinks(db, owner.id);
  const accepted = rows.filter(r => r.status === 'accepted' && r.vet_id);
  if (accepted.some(r => r.vet_id === newVetId)) return { ok: false, reason: 'same_vet' };

  const now = new Date().toISOString();
  const payload = {
    vet_id: newVetId,
    status: 'accepted',
    owner_name: owner.name,
    owner_email: owner.email,
    requested_at: now,
    resolved_at: now,
    assigned_by_admin: false,
    note: 'Veterinário escolhido pelo dono',
  };

  const primary = currentLink(rows) ?? rows[0] ?? null;
  if (!primary) {
    const { error } = await db.from('vet_owner_links').insert({ owner_id: owner.id, ...payload });
    check('criar vínculo', error);
  } else {
    // requested_at muda a cada troca: se outra requisição passou na frente
    // (clique duplo, duas abas), nenhuma linha casa e ninguém recebe e-mail repetido.
    const { data, error } = await db.from('vet_owner_links').update(payload)
      .eq('id', primary.id).eq('requested_at', primary.requested_at).select('id');
    check('atualizar vínculo', error);
    if (!data?.length) return { ok: false, reason: 'conflict' };

    const leftovers = rows.filter(r => r.id !== primary.id).map(r => r.id);
    if (leftovers.length) {
      const { error: delError } = await db.from('vet_owner_links').delete().in('id', leftovers);
      check('remover pedidos antigos', delError);
    }
  }

  return { ok: true, previousVetIds: [...new Set(accepted.map(r => r.vet_id as string))] };
}
