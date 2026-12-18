import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.PUBLIC_SUPABASE_URL;

// Tipado como `any` — mesmo padrão do restante do projeto, que não usa
// tipos gerados do schema do Supabase (ver uso de `as any` em VinculosAdmin.tsx).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let client: any = null;

// Client com service_role — ignora RLS. Uso exclusivo em rotas server-side
// sem sessão de usuário (ex.: webhook da Stripe). NUNCA importar em
// código de cliente nem expor a service role key com prefixo PUBLIC_.
export function getSupabaseAdmin(): any {
  if (client) return client;

  const serviceRoleKey = import.meta.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY não configurada.');
  }

  client = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

/**
 * URL assinada de um arquivo do bucket "docs" gerada no servidor (17/12/2026).
 * Use SÓ depois de a sessão do usuário ter lido, com RLS, a linha que aponta
 * para este arquivo (ex.: o vet_equine compartilhado): a leitura direta do
 * bucket fica restrita à pasta do próprio usuário. Sem service_role no servidor,
 * tenta com o cliente do usuário (`fallback`).
 */
export async function signDocsPath(
  path: string | null | undefined,
  expiresIn: number,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  fallback?: any,
): Promise<string | null> {
  if (!path) return null;
  if (path.startsWith('http')) {
    const marker = '/object/public/docs/';
    const idx = path.indexOf(marker);
    if (idx === -1) return path;
    path = decodeURIComponent(path.slice(idx + marker.length));
  }
  let db = fallback;
  try { db = getSupabaseAdmin(); } catch { /* sem service_role: usa o cliente do usuário */ }
  if (!db) return null;
  const { data } = await db.storage.from('docs').createSignedUrl(path, expiresIn);
  return data?.signedUrl ?? null;
}
