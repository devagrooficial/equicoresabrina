// Sessão das rotas de API dos documentos (17/12/2026): usuário logado, perfil e
// respostas JSON padronizadas. Server-only.

import { createServerSupabaseClient } from './supabase';

export function json(body: unknown, status: number, headers?: Headers): Response {
  const h = new Headers(headers);
  h.set('Content-Type', 'application/json');
  h.set('Cache-Control', 'no-store');
  return new Response(JSON.stringify(body), { status, headers: h });
}

export interface ApiSession {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any;
  headers: Headers;
  user: { id: string; email: string | null };
  role: string;
  isAdmin: boolean;
}

/** Sessão do usuário; `onlyVet` recusa quem não é veterinário (admin passa). */
export async function apiSession(request: Request, onlyVet = false): Promise<{ session: ApiSession } | { response: Response }> {
  const headers = new Headers();
  const db = createServerSupabaseClient(request, headers);
  const { data: { user } } = await db.auth.getUser();
  if (!user) return { response: json({ error: 'Sessão expirada. Entre de novo.' }, 401, headers) };
  const { data: profile } = await db.from('profiles').select('role, admin, suspended').eq('id', user.id).maybeSingle();
  if (!profile || (profile.suspended === true && profile.admin !== true)) {
    return { response: json({ error: 'Acesso não permitido.' }, 403, headers) };
  }
  if (onlyVet && profile.role !== 'veterinario' && profile.admin !== true) {
    return { response: json({ error: 'Disponível apenas para veterinários.' }, 403, headers) };
  }
  return { session: { db, headers, user: { id: user.id, email: user.email ?? null }, role: profile.role ?? 'dono', isAdmin: profile.admin === true } };
}

/** Erro do PostgREST de tabela que ainda não existe (SQL não rodado). */
export function isMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  return !!error && (error.code === '42P01' || error.code === 'PGRST205' || /does not exist|Could not find the table/i.test(error.message ?? ''));
}
