import type { APIRoute } from 'astro';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { createServerSupabaseClient } from '../../../lib/supabase';
import { getSupabaseAdmin } from '../../../lib/supabaseAdmin';
import { getStripe } from '../../../lib/stripe';
import { DELETE_CONFIRMATION, deleteAccountCompletely, type DeletionStripe } from '../../../lib/accountDeletion';

export const prerender = false;

function json(body: unknown, status: number, headers?: Headers): Response {
  const h = new Headers(headers);
  h.set('Content-Type', 'application/json');
  return new Response(JSON.stringify(body), { status, headers: h });
}

// Exclusão definitiva da conta do usuário logado (LGPD, art. 18, VI).
// Exige a senha atual e a palavra de confirmação.
export const POST: APIRoute = async ({ request }) => {
  const responseHeaders = new Headers();
  const supabase = createServerSupabaseClient(request, responseHeaders);

  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !user.email) return json({ error: 'Sessão expirada. Entre de novo.' }, 401);

  let body: { password?: unknown; confirmation?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Requisição inválida.' }, 400);
  }
  const password = typeof body.password === 'string' ? body.password : '';
  const confirmation = typeof body.confirmation === 'string' ? body.confirmation.trim().toUpperCase() : '';

  if (confirmation !== DELETE_CONFIRMATION) {
    return json({ error: `Digite ${DELETE_CONFIRMATION} para confirmar.` }, 400);
  }
  if (!password) return json({ error: 'Informe sua senha.' }, 400);

  // Confere a senha num client isolado (não mexe nos cookies da sessão atual).
  const verifier = createSupabaseClient(import.meta.env.PUBLIC_SUPABASE_URL, import.meta.env.PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: signed, error: pwdError } = await verifier.auth.signInWithPassword({ email: user.email, password });
  if (pwdError || signed.user?.id !== user.id) {
    return json({ error: 'Senha incorreta.' }, 403);
  }

  let admin;
  try {
    admin = getSupabaseAdmin();
  } catch {
    return json({ error: 'Exclusão indisponível no momento. Fale com contato@equicore.com.br.' }, 503);
  }

  // Conta de administrador não se exclui por aqui: o painel poderia ficar sem admin.
  const { data: profile } = await admin.from('profiles').select('admin').eq('id', user.id).maybeSingle();
  if (profile?.admin === true) {
    return json({ error: 'Contas de administrador não podem ser excluídas pelo perfil. Remova o acesso de administrador antes.' }, 409);
  }

  let stripe: DeletionStripe = null;
  try {
    stripe = getStripe();
  } catch {
    stripe = null; // só é exigida se houver cliente na Stripe
  }

  try {
    const summary = await deleteAccountCompletely(admin, stripe, user.id);
    console.info('[account/delete] conta excluída', { files: summary.files, stripe: summary.stripeCustomerDeleted });
  } catch (err) {
    console.error('[account/delete] falha', err);
    return json({
      error: 'Não foi possível concluir a exclusão. Tente de novo em instantes; se persistir, escreva para contato@equicore.com.br.',
    }, 500);
  }

  // Limpa os cookies de sessão (o login já não existe mais).
  await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
  return json({ ok: true }, 200, responseHeaders);
};
