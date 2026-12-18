import type { APIRoute } from 'astro';
import { createHash } from 'node:crypto';
import { isValidUUID } from '../../../lib/supabase';
import { getSupabaseAdmin } from '../../../lib/supabaseAdmin';
import { apiSession, isMissingTable, json } from '../../../lib/apiSession';
import { loadExam } from '../../../lib/fichaTecnica';
import { checkPdfSignature, hideCpf, matchSigner } from '../../../lib/pdfSignature';
import { isMissingColumn, SIGNATURE_COLUMNS, type StoredSigner } from '../../../lib/documentSigners';

export const prerender = false;

const MAX_BYTES = 20 * 1024 * 1024;
const COLUMNS = 'id, vet_id, equine_id, exam_id, kind, file_name, shared_with_owner, shared_at, created_at';
const SQL_MSG = 'Envio de documentos indisponível: falta rodar supabase/vet_documents.sql no Supabase.';

// Documentos assinados (laudo montado e assinado fora do app).
// GET    ?equineId= | ?examId=  — lista (vet: os dele; dono: os compartilhados — RLS)
// POST   multipart examId + file (PDF) — veterinário envia o assinado; a assinatura
//        digital é conferida antes de guardar (PDF sem assinatura válida é recusado)
// DELETE ?id=                   — veterinário exclui (linha e arquivo)
export const GET: APIRoute = async ({ request, url }) => {
  const s = await apiSession(request);
  if ('response' in s) return s.response;
  const { db, headers } = s.session;
  const equineId = url.searchParams.get('equineId') ?? '';
  const examId = url.searchParams.get('examId') ?? '';
  if (!isValidUUID(equineId) && !isValidUUID(examId)) return json({ error: 'Informe o animal ou o exame.' }, 400, headers);

  const list = (columns: string) => {
    const q = db.from('vet_equine_documents').select(columns).order('created_at', { ascending: false });
    return isValidUUID(examId) ? q.eq('exam_id', examId) : q.eq('equine_id', equineId);
  };
  let { data, error } = await list(`${COLUMNS}, ${SIGNATURE_COLUMNS}`);
  if (isMissingColumn(error)) ({ data, error } = await list(COLUMNS));
  if (error) {
    if (isMissingTable(error)) return json({ documents: [], unavailable: SQL_MSG }, 200, headers);
    console.error('[documentos] lista', error);
    return json({ error: 'Não foi possível carregar os documentos.' }, 500, headers);
  }
  return json({ documents: data ?? [] }, 200, headers);
};

export const POST: APIRoute = async ({ request }) => {
  const s = await apiSession(request, true);
  if ('response' in s) return s.response;
  const { db, headers, user } = s.session;

  let form: FormData;
  try { form = await request.formData(); } catch { return json({ error: 'Envio inválido.' }, 400, headers); }
  const examId = String(form.get('examId') ?? '');
  const file = form.get('file');
  if (!isValidUUID(examId)) return json({ error: 'Exame inválido.' }, 400, headers);
  if (!(file instanceof File) || file.size === 0) return json({ error: 'Escolha o PDF assinado.' }, 400, headers);
  if (file.size > MAX_BYTES) return json({ error: 'Arquivo muito grande (máx. 20 MB).' }, 400, headers);
  const bytes = new Uint8Array(await file.arrayBuffer());
  // Confere que é PDF de verdade (assinatura %PDF), não só pela extensão
  if (!(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) {
    return json({ error: 'O arquivo precisa ser um PDF.' }, 400, headers);
  }

  // O exame precisa ser do veterinário logado (RLS)
  const exam = await loadExam(db, examId);
  if (!exam) return json({ error: 'Exame não encontrado.' }, 404, headers);
  const { data: owned } = await db.from('vet_equine_exams').select('vet_id').eq('id', examId).maybeSingle();
  if (owned?.vet_id !== user.id) return json({ error: 'Só o veterinário do exame pode enviar o laudo assinado.' }, 403, headers);

  // Assinatura digital: existe, o arquivo não mudou depois dela e o certificado é ICP-Brasil ou gov.br
  const check = checkPdfSignature(bytes);
  if (!check.ok) return json({ error: check.message, reason: check.reason }, 422, headers);
  const { data: vet } = await db.from('profiles').select('full_name, cpf').eq('id', user.id).maybeSingle();
  const match = matchSigner(check.signers, vet ?? {});
  if (match === 'outro_cpf') {
    return json({ error: 'O CPF de quem assinou este PDF não é o do seu cadastro. Assine com o seu próprio certificado.', reason: 'outro_cpf' }, 422, headers);
  }
  const signers: StoredSigner[] = check.signers.map(x => ({ ...x, cpf: hideCpf(x.cpf) }));

  const safeNumber = exam.number.replace(/[^\w-]+/g, '-').slice(0, 40);
  const path = `${user.id}/equinos/${exam.equine_id}/laudo-assinado-${safeNumber}-${Date.now()}.pdf`;
  const { error: upErr } = await db.storage.from('docs').upload(path, bytes, { contentType: 'application/pdf' });
  if (upErr) {
    console.error('[documentos] upload', upErr);
    return json({ error: 'Falha ao enviar o arquivo. Tente de novo.' }, 500, headers);
  }

  const fileName = (file.name || 'laudo-assinado.pdf').replace(/[\u0000-\u001f]+/g, ' ').slice(0, 120);
  const { data: row, error } = await db.from('vet_equine_documents').insert({
    vet_id: user.id, equine_id: exam.equine_id, exam_id: exam.id, kind: 'laudo_assinado', file_path: path, file_name: fileName,
  }).select(COLUMNS).single();
  if (error) {
    await db.storage.from('docs').remove([path]);
    if (isMissingTable(error)) return json({ error: SQL_MSG }, 503, headers);
    console.error('[documentos] insert', error);
    return json({ error: 'Não foi possível registrar o documento.' }, 500, headers);
  }
  // O selo só é gravável pelo servidor (trigger de document_signatures.sql). Se falhar
  // (ex.: SQL não rodado), o envio vale do mesmo jeito: a assinatura já foi conferida.
  const seal = { signers, signature_match: match };
  try {
    const { error: sealErr } = await getSupabaseAdmin().from('vet_equine_documents').update({
      ...seal, signature_checked_at: new Date().toISOString(), file_sha256: createHash('sha256').update(bytes).digest('hex'),
    }).eq('id', row.id);
    if (sealErr) console.error('[documentos] selo da assinatura', sealErr);
  } catch (err) { console.error('[documentos] selo da assinatura', err); }
  return json({ document: { ...row, ...seal } }, 201, headers);
};

export const DELETE: APIRoute = async ({ request, url }) => {
  const s = await apiSession(request, true);
  if ('response' in s) return s.response;
  const { db, headers, user } = s.session;
  const id = url.searchParams.get('id') ?? '';
  if (!isValidUUID(id)) return json({ error: 'Documento inválido.' }, 400, headers);

  const { data: doc } = await db.from('vet_equine_documents').select('id, vet_id, file_path').eq('id', id).maybeSingle();
  if (!doc || doc.vet_id !== user.id) return json({ error: 'Documento não encontrado.' }, 404, headers);
  const { error } = await db.from('vet_equine_documents').delete().eq('id', id);
  if (error) return json({ error: 'Não foi possível excluir.' }, 500, headers);
  try { await getSupabaseAdmin().storage.from('docs').remove([doc.file_path]); } catch (err) { console.error('[documentos] remove arquivo', err); }
  return json({ ok: true }, 200, headers);
};
