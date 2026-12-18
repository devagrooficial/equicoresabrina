import type { APIRoute } from 'astro';
import { isValidUUID } from '../../../lib/supabase';
import { getSupabaseAdmin } from '../../../lib/supabaseAdmin';
import { apiSession, json } from '../../../lib/apiSession';
import { isMailConfigured, sendMail } from '../../../lib/mailer';
import { documentSharedEmail } from '../../../lib/vetSwitchEmails';
import { maskCpfCnpj, onlyDigits } from '../../../lib/br';
import { EXAM_LABEL, type ExamType } from '../../../lib/sgq/labels';

export const prerender = false;

// POST { id, shared } — o veterinário compartilha (ou para de compartilhar) um
// documento assinado com o dono. Compartilhar um documento também libera o
// animal para o dono (sem isso ele não veria a página do animal). Ao
// compartilhar, o dono — a conta do EquiCore com o mesmo CPF/CNPJ do
// proprietário — recebe um e-mail. Falha no e-mail não desfaz o compartilhamento.
export const POST: APIRoute = async ({ request }) => {
  const s = await apiSession(request, true);
  if ('response' in s) return s.response;
  const { db, headers, user } = s.session;

  let id = '', shared = true;
  try {
    const body = await request.json();
    id = String(body?.id ?? '');
    shared = body?.shared !== false;
  } catch { return json({ error: 'Requisição inválida.' }, 400, headers); }
  if (!isValidUUID(id)) return json({ error: 'Documento inválido.' }, 400, headers);

  const { data: doc } = await db.from('vet_equine_documents')
    .select('id, vet_id, equine_id, exam_id, shared_with_owner').eq('id', id).maybeSingle();
  if (!doc || doc.vet_id !== user.id) return json({ error: 'Documento não encontrado.' }, 404, headers);

  const { error: updErr } = await db.from('vet_equine_documents')
    .update({ shared_with_owner: shared, shared_at: shared ? new Date().toISOString() : null }).eq('id', id);
  if (updErr) return json({ error: 'Não foi possível atualizar o compartilhamento.' }, 500, headers);
  if (!shared) return json({ ok: true, shared: false }, 200, headers);

  const { data: equine } = await db.from('vet_equines')
    .select('id, name, owner_id, shared_with_owner').eq('id', doc.equine_id).maybeSingle();
  if (equine && !equine.shared_with_owner) {
    await db.from('vet_equines').update({ shared_with_owner: true }).eq('id', equine.id);
  }

  // Aviso por e-mail ao dono (já compartilhado antes = não repete o e-mail)
  if (doc.shared_with_owner) return json({ ok: true, shared: true, email: 'already' }, 200, headers);
  if (!isMailConfigured()) return json({ ok: true, shared: true, email: 'unavailable' }, 200, headers);

  let email: 'sent' | 'no_account' | 'failed' = 'failed';
  try {
    const admin = getSupabaseAdmin();
    const [{ data: owner }, { data: exam }, { data: vet }] = await Promise.all([
      admin.from('vet_owners').select('name, cpf_cnpj').eq('id', equine?.owner_id ?? '').maybeSingle(),
      doc.exam_id ? admin.from('vet_equine_exams').select('exam_type, number').eq('id', doc.exam_id).maybeSingle() : Promise.resolve({ data: null }),
      admin.from('profiles').select('full_name').eq('id', user.id).maybeSingle(),
    ]);
    const digits = onlyDigits(owner?.cpf_cnpj ?? '');
    const { data: accounts } = digits
      ? await admin.from('profiles').select('id, full_name, role').in('cpf', [digits, maskCpfCnpj(digits)])
      : { data: [] };
    const targets = (accounts ?? []).filter((a: { role: string | null }) => a.role !== 'veterinario');
    if (targets.length === 0) {
      email = 'no_account';
    } else {
      const results = await Promise.all(targets.map(async (a: { id: string; full_name: string | null }) => {
        const { data, error } = await admin.auth.admin.getUserById(a.id);
        if (error || !data?.user?.email) return false;
        await sendMail({
          to: data.user.email,
          ...documentSharedEmail({
            ownerName: a.full_name ?? owner?.name ?? null,
            vetName: vet?.full_name ?? null,
            horseName: equine?.name ?? 'seu animal',
            examLabel: exam ? EXAM_LABEL[exam.exam_type as ExamType] ?? 'Exame' : 'Laudo',
            examNumber: exam?.number ?? '',
            equineId: doc.equine_id,
          }),
        });
        return true;
      }));
      email = results.some(Boolean) ? 'sent' : 'failed';
    }
  } catch (err) {
    console.error('[documentos/compartilhar] e-mail', err);
    email = 'failed';
  }
  return json({ ok: true, shared: true, email }, 200, headers);
};
