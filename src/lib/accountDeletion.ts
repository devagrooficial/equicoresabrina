// Exclusão definitiva de conta (LGPD, art. 18, VI) — roda só no servidor,
// com o client service_role. Apaga, nesta ordem:
//   1. assinatura na Stripe (cliente removido = cobrança cancelada na hora);
//   2. arquivos no storage (pasta do usuário em todos os buckets + qualquer
//      arquivo citado nas linhas dele, inclusive URLs legadas);
//   3. linhas do banco, tabela por tabela (não depende só de ON DELETE CASCADE);
//   4. a trilha de auditoria que guardava cópias desses dados;
//   5. o usuário em auth.users.
// Tudo é idempotente: se falhar no meio, rodar de novo termina o serviço.

/* eslint-disable @typescript-eslint/no-explicit-any */

export const DELETE_CONFIRMATION = 'EXCLUIR';

export type DeletionStripe = {
  customers: { del(id: string): Promise<unknown> };
} | null;

const KNOWN_BUCKETS = ['docs', 'avatars'];

/** Tabela ainda não criada (migration não aplicada) — nada a apagar nela. */
function isMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === '42P01' || error.code === 'PGRST205' || /does not exist|schema cache/i.test(error.message ?? '');
}

function fail(step: string, error: { message?: string } | null | undefined): never {
  throw new Error(`${step}: ${error?.message ?? 'erro desconhecido'}`);
}

/**
 * Extrai referências a arquivos do storage de um valor qualquer de coluna.
 * Reconhece URL pública/assinada do Supabase (`/storage/v1/object/<tipo>/<bucket>/<path>`)
 * e path relativo do bucket `docs` (`<uuid>/...`), que é o formato atual.
 */
export function storageRefsFrom(value: unknown): { bucket: string; path: string }[] {
  if (typeof value !== 'string' || !value) return [];
  const out: { bucket: string; path: string }[] = [];

  const url = value.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/?#]+)\/([^?#]+)/);
  if (url) {
    out.push({ bucket: url[1], path: decodeURIComponent(url[2]) });
    return out;
  }

  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/\S+$/i.test(value)) {
    out.push({ bucket: 'docs', path: value });
  }
  return out;
}

/** Varre todas as colunas texto das linhas em busca de arquivos do storage. */
export function collectStorageRefs(rows: Record<string, unknown>[]): { bucket: string; path: string }[] {
  const seen = new Set<string>();
  const out: { bucket: string; path: string }[] = [];
  for (const row of rows) {
    for (const value of Object.values(row)) {
      for (const ref of storageRefsFrom(value)) {
        const key = `${ref.bucket}\u0000${ref.path}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(ref);
      }
    }
  }
  return out;
}

async function selectRows(db: any, table: string, column: string, value: string | string[]): Promise<Record<string, unknown>[]> {
  const query = db.from(table).select('*');
  const { data, error } = Array.isArray(value) ? await query.in(column, value) : await query.eq(column, value);
  if (isMissingTable(error)) return [];
  if (error) fail(`ler ${table}`, error);
  return data ?? [];
}

async function deleteRows(db: any, table: string, column: string, value: string | string[]): Promise<void> {
  if (Array.isArray(value) && value.length === 0) return;
  const query = db.from(table).delete();
  const { error } = Array.isArray(value) ? await query.in(column, value) : await query.eq(column, value);
  if (isMissingTable(error)) return;
  if (error) fail(`apagar ${table}`, error);
}

/** Lista recursivamente todos os arquivos abaixo de `prefix` num bucket. */
async function listFolder(db: any, bucket: string, prefix: string): Promise<string[]> {
  const files: string[] = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await db.storage.from(bucket).list(prefix, { limit: pageSize, offset });
    if (error) {
      if (/not found/i.test(error.message ?? '')) return files;
      fail(`listar arquivos (${bucket})`, error);
    }
    const entries: { name: string; id: string | null }[] = data ?? [];
    for (const entry of entries) {
      const full = `${prefix}/${entry.name}`;
      // Pastas vêm sem id
      if (entry.id === null) files.push(...await listFolder(db, bucket, full));
      else files.push(full);
    }
    if (entries.length < pageSize) return files;
  }
}

export type DeletionSummary = {
  files: number;
  stripeCustomerDeleted: boolean;
};

export async function deleteAccountCompletely(
  db: any,
  stripe: DeletionStripe,
  userId: string,
): Promise<DeletionSummary> {
  // ── 0. Levanta tudo o que pertence ao usuário ─────────────────────────────
  const profiles      = await selectRows(db, 'profiles', 'id', userId);
  const subscriptions = await selectRows(db, 'subscriptions', 'owner_id', userId);
  const equinos       = await selectRows(db, 'equinos', 'user_id', userId);
  const equinoIds     = equinos.map(r => r.id as string);
  const alerts        = equinoIds.length ? await selectRows(db, 'equine_alerts', 'equine_id', equinoIds) : [];
  const vetEquines    = await selectRows(db, 'vet_equines', 'vet_id', userId);
  const vetExams      = await selectRows(db, 'vet_equine_exams', 'vet_id', userId);
  const vetHealth     = await selectRows(db, 'vet_equine_health_records', 'vet_id', userId);

  // ── 1. Stripe: apagar o cliente cancela as assinaturas imediatamente ──────
  let stripeCustomerDeleted = false;
  const customerIds = [...new Set(subscriptions.map(s => s.stripe_customer_id).filter(Boolean) as string[])];
  if (customerIds.length) {
    if (!stripe) throw new Error('Stripe não configurada no servidor; a assinatura não pôde ser cancelada.');
    for (const id of customerIds) {
      try {
        await stripe.customers.del(id);
        stripeCustomerDeleted = true;
      } catch (err: any) {
        // Já removido antes (nova tentativa) — segue.
        if (err?.code !== 'resource_missing') throw new Error(`cancelar assinatura na Stripe: ${err?.message ?? err}`);
      }
    }
  }

  // ── 2. Storage ────────────────────────────────────────────────────────────
  const byBucket = new Map<string, Set<string>>();
  const add = (bucket: string, path: string) => {
    if (!byBucket.has(bucket)) byBucket.set(bucket, new Set());
    byBucket.get(bucket)!.add(path);
  };

  let buckets = KNOWN_BUCKETS;
  const { data: bucketList } = await db.storage.listBuckets();
  if (Array.isArray(bucketList) && bucketList.length) {
    buckets = [...new Set([...KNOWN_BUCKETS, ...bucketList.map((b: { name: string }) => b.name)])];
  }
  for (const bucket of buckets) {
    for (const path of await listFolder(db, bucket, userId)) add(bucket, path);
  }
  const rows = [...profiles, ...equinos, ...alerts, ...vetEquines, ...vetExams, ...vetHealth];
  for (const ref of collectStorageRefs(rows)) add(ref.bucket, ref.path);

  let files = 0;
  for (const [bucket, set] of byBucket) {
    const paths = [...set];
    for (let i = 0; i < paths.length; i += 500) {
      const chunk = paths.slice(i, i + 500);
      const { error } = await db.storage.from(bucket).remove(chunk);
      if (error && !/not found/i.test(error.message ?? '')) fail(`apagar arquivos (${bucket})`, error);
      files += chunk.length;
    }
  }

  // ── 3. Banco: filhos antes dos pais (vet_equines.owner_id é RESTRICT) ──────
  await deleteRows(db, 'vet_equine_exams', 'vet_id', userId);
  await deleteRows(db, 'vet_equine_health_records', 'vet_id', userId);
  await deleteRows(db, 'vet_equines', 'vet_id', userId);
  await deleteRows(db, 'vet_owners', 'vet_id', userId);
  await deleteRows(db, 'vet_properties', 'vet_id', userId);
  await deleteRows(db, 'sgq_sync_jobs', 'vet_id', userId);
  await deleteRows(db, 'vet_integrations', 'vet_id', userId);

  // Pedidos de vínculo feitos pelo próprio usuário (como dono) somem.
  await deleteRows(db, 'vet_owner_links', 'owner_id', userId);
  // Pedidos de donos endereçados a este veterinário voltam para a fila do
  // admin (os dados ali são do dono, não deste usuário).
  {
    const { error } = await db.from('vet_owner_links')
      .update({ vet_id: null, status: 'pending', resolved_at: null, assigned_by_admin: false, note: 'Veterinário excluiu a conta' })
      .eq('vet_id', userId);
    if (error && !isMissingTable(error)) fail('liberar vínculos', error);
  }

  await deleteRows(db, 'equine_alerts', 'equine_id', equinoIds);
  await deleteRows(db, 'equinos', 'user_id', userId);
  await deleteRows(db, 'subscriptions', 'owner_id', userId);
  await deleteRows(db, 'profiles', 'id', userId);

  // ── 4. Auditoria: os triggers guardam cópias (old_data/new_data) dos
  //       cadastros do veterinário — inclusive das exclusões acima. Precisa
  //       vir antes do passo 5: apagar o login zera audit_log.actor_id.
  {
    const { error } = await db.from('audit_log').delete()
      .or(`actor_id.eq.${userId},old_data->>vet_id.eq.${userId},new_data->>vet_id.eq.${userId}`);
    if (error && !isMissingTable(error)) fail('apagar trilha de auditoria', error);
  }

  // ── 5. Login ──────────────────────────────────────────────────────────────
  const { error: authError } = await db.auth.admin.deleteUser(userId);
  if (authError && !/not found/i.test(authError.message ?? '')) fail('apagar login', authError);

  return { files, stripeCustomerDeleted };
}
