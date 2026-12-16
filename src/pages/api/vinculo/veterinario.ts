import type { APIRoute } from 'astro';
import { createServerSupabaseClient } from '../../../lib/supabase';
import { getSupabaseAdmin } from '../../../lib/supabaseAdmin';
import { isMailConfigured, sendMail, type Mail } from '../../../lib/mailer';
import { currentLink, listOwnerLinks, switchVet, type VetSummary } from '../../../lib/vetSwitch';
import { vetAssignedEmail, vetRemovedEmail } from '../../../lib/vetSwitchEmails';

export const prerender = false;

function json(body: unknown, status: number, headers?: Headers): Response {
  const h = new Headers(headers);
  h.set('Content-Type', 'application/json');
  h.set('Cache-Control', 'no-store');
  return new Response(JSON.stringify(body), { status, headers: h });
}

// Só o dono logado mexe no próprio vínculo; o owner_id nunca vem do cliente.
async function ownerSession(request: Request) {
  const headers = new Headers();
  const supabase = createServerSupabaseClient(request, headers);
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !user.email) return { response: json({ error: 'Sessão expirada. Entre de novo.' }, 401) };

  const { data: profile } = await supabase
    .from('profiles').select('full_name, role, suspended').eq('id', user.id).maybeSingle();
  if (!profile || profile.role === 'veterinario' || profile.suspended === true) {
    return { response: json({ error: 'Disponível apenas para donos de cavalos.' }, 403) };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any;
  try {
    admin = getSupabaseAdmin();
  } catch {
    return { response: json({ error: 'Serviço indisponível no momento.' }, 503) };
  }
  return { admin, headers, owner: { id: user.id, email: user.email, name: profile.full_name?.trim() || user.email } };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function vetSummary(admin: any, id: string): Promise<VetSummary | null> {
  const { data } = await admin.from('profiles').select('id, full_name, crmv, specialty').eq('id', id).maybeSingle();
  return data ?? null;
}

// Veterinário atual do dono. `canSwitch` é falso enquanto o envio de e-mail não
// estiver configurado: ninguém é desligado sem ser avisado.
export const GET: APIRoute = async ({ request }) => {
  const s = await ownerSession(request);
  if (s.response) return s.response;
  try {
    const link = currentLink(await listOwnerLinks(s.admin, s.owner.id));
    const vet = link?.vet_id ? await vetSummary(s.admin, link.vet_id) : null;
    return json({ vet, status: vet ? link!.status : null, canSwitch: isMailConfigured() }, 200, s.headers);
  } catch (err) {
    console.error('[vinculo/veterinario] consulta', err);
    return json({ error: 'Não foi possível carregar seu veterinário.' }, 500, s.headers);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const s = await ownerSession(request);
  if (s.response) return s.response;
  const { admin, owner, headers } = s;

  let vetId = '';
  try {
    const body = await request.json();
    if (typeof body?.vetId === 'string') vetId = body.vetId;
  } catch {
    return json({ error: 'Requisição inválida.' }, 400, headers);
  }

  if (!isMailConfigured()) {
    return json({ error: 'A troca de veterinário está indisponível no momento.' }, 503, headers);
  }

  let previousVetIds: string[];
  try {
    const result = await switchVet(admin, owner, vetId);
    if (!result.ok) {
      if (result.reason === 'same_vet') return json({ error: 'Esse já é o seu veterinário.' }, 409, headers);
      if (result.reason === 'conflict') return json({ error: 'Seu vínculo acabou de mudar. Recarregue a página.' }, 409, headers);
      return json({ error: 'Veterinário não encontrado.' }, 404, headers);
    }
    previousVetIds = result.previousVetIds;
  } catch (err) {
    console.error('[vinculo/veterinario] troca', err);
    return json({ error: 'Não foi possível concluir a troca. Tente de novo em instantes.' }, 500, headers);
  }

  // Daqui em diante a troca já vale: falha de e-mail é registrada e informada, não desfaz.
  const vet = await vetSummary(admin, vetId).catch(() => null);
  const deliver = async (id: string, build: () => Promise<Omit<Mail, 'to'>>): Promise<boolean> => {
    try {
      // E-mail de login, não o de profiles (que é editável pelo próprio usuário).
      const { data, error } = await admin.auth.admin.getUserById(id);
      if (error || !data?.user?.email) throw error ?? new Error('veterinário sem e-mail');
      await sendMail({ to: data.user.email, ...(await build()) });
      return true;
    } catch (err) {
      console.error('[vinculo/veterinario] e-mail', { vet: id }, err);
      return false;
    }
  };

  const [newVetNotified, ...previousNotified] = await Promise.all([
    deliver(vetId, async () => {
      const { data } = await admin.from('equinos').select('name').eq('user_id', owner.id).order('name');
      return vetAssignedEmail({
        vetName: vet?.full_name ?? null, ownerName: owner.name, ownerEmail: owner.email,
        horses: (data ?? []).map((e: { name: string }) => e.name),
      });
    }),
    ...previousVetIds.map(id => deliver(id, async () =>
      vetRemovedEmail({ vetName: (await vetSummary(admin, id))?.full_name ?? null, ownerName: owner.name }))),
  ]);

  return json({ vet, status: 'accepted', canSwitch: true, emailsSent: newVetNotified && previousNotified.every(Boolean) }, 200, headers);
};
