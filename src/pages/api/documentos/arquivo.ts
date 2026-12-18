import type { APIRoute } from 'astro';
import { isValidUUID } from '../../../lib/supabase';
import { getSupabaseAdmin } from '../../../lib/supabaseAdmin';
import { apiSession, json } from '../../../lib/apiSession';

export const prerender = false;

// Abre um documento assinado. Quem pode é decidido pelo RLS (o veterinário dono
// do documento ou o dono do animal, se compartilhado); a URL assinada sai com
// service_role, válida por 10 minutos.
export const GET: APIRoute = async ({ request, url }) => {
  const s = await apiSession(request);
  if ('response' in s) return s.response;
  const { db, headers } = s.session;
  const id = url.searchParams.get('id') ?? '';
  if (!isValidUUID(id)) return json({ error: 'Documento inválido.' }, 400, headers);

  const { data: doc } = await db.from('vet_equine_documents').select('file_path, file_name').eq('id', id).maybeSingle();
  if (!doc) return json({ error: 'Documento não encontrado.' }, 404, headers);

  let admin;
  try { admin = getSupabaseAdmin(); } catch { return json({ error: 'Serviço indisponível.' }, 503, headers); }
  const download = url.searchParams.get('baixar') === '1' ? (doc.file_name || true) : undefined;
  const { data, error } = await admin.storage.from('docs').createSignedUrl(doc.file_path, 600, download ? { download } : undefined);
  if (error || !data?.signedUrl) return json({ error: 'Não foi possível abrir o documento.' }, 500, headers);
  const res = new Response(null, { status: 302, headers: { Location: data.signedUrl, 'Cache-Control': 'no-store' } });
  headers.forEach((value, key) => res.headers.append(key, value));
  return res;
};
