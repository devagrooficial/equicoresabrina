import type { APIRoute } from 'astro';
import { isValidUUID } from '../../../lib/supabase';
import { getSupabaseAdmin } from '../../../lib/supabaseAdmin';
import { apiSession, json } from '../../../lib/apiSession';
import { loadExam, loadFichaTecnica } from '../../../lib/fichaTecnica';
import { buildLaudoPdf, mimeFromPath, type FileBytes } from '../../../lib/laudoPdf';
import { isSgqConfigured } from '../../../lib/sgq/crypto';
import { importLaudo } from '../../../lib/sgq/sync';

export const prerender = false;

// Laudo montado em PDF (capa + resenha + laudo do laboratório) para o
// veterinário assinar fora do app. O acesso ao exame é conferido pelo RLS com a
// sessão dele; os arquivos são lidos com service_role depois dessa checagem.
export const GET: APIRoute = async ({ request, url }) => {
  const s = await apiSession(request, true);
  if ('response' in s) return s.response;
  const { db, headers } = s.session;

  const examId = url.searchParams.get('examId') ?? '';
  if (!isValidUUID(examId)) return json({ error: 'Exame inválido.' }, 400, headers);
  const exam = await loadExam(db, examId);
  const ficha = exam ? await loadFichaTecnica(db, exam.equine_id) : null;
  if (!exam || !ficha) return json({ error: 'Exame não encontrado.' }, 404, headers);

  let admin;
  try { admin = getSupabaseAdmin(); } catch { return json({ error: 'Serviço indisponível no servidor.' }, 503, headers); }

  const download = async (path: string | null | undefined): Promise<FileBytes | null> => {
    if (!path) return null;
    try {
      if (path.startsWith('http')) {
        const res = await fetch(path);
        if (!res.ok) return null;
        return { bytes: new Uint8Array(await res.arrayBuffer()), mime: res.headers.get('content-type') || mimeFromPath(path) };
      }
      const { data, error } = await admin.storage.from('docs').download(path);
      if (error || !data) return null;
      return { bytes: new Uint8Array(await data.arrayBuffer()), mime: data.type || mimeFromPath(path) };
    } catch { return null; }
  };

  // Laudo guardado no EquiCore; se ainda não foi baixado do portal, busca agora (como "Abrir laudo")
  const { data: raw } = await admin.from('vet_equine_exams')
    .select('id, vet_id, equine_id, exam_type, number, sgq_code, laudo_path').eq('id', examId).maybeSingle();
  let laudoPath: string | null = raw?.laudo_path ?? null;
  if (!laudoPath && raw?.sgq_code && isSgqConfigured()) {
    try { laudoPath = (await importLaudo({ admin, db: admin, vetId: raw.vet_id }, raw)).path; } catch (err) { console.error('[laudo-montado] importLaudo', err); }
  }

  const logo = await fetch(new URL('/images/logodark.png', url).toString())
    .then(async r => (r.ok ? { bytes: new Uint8Array(await r.arrayBuffer()), mime: 'image/png' } : null))
    .catch(() => null);

  try {
    const pdf = await buildLaudoPdf({
      ficha, exam, logo,
      resenha: await download(ficha.equine.resenha_url),
      laudo: await download(laudoPath),
    });
    const name = `laudo-${exam.number}-${ficha.equine.name}`.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '-').slice(0, 80);
    const h = new Headers(headers);
    h.set('Content-Type', 'application/pdf');
    h.set('Content-Disposition', `attachment; filename="${name}.pdf"`);
    h.set('Cache-Control', 'no-store');
    return new Response(pdf, { status: 200, headers: h });
  } catch (err) {
    console.error('[laudo-montado]', err);
    return json({ error: 'Não foi possível montar o PDF.' }, 500, headers);
  }
};
