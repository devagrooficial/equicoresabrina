// Ficha técnica do animal e tela do laudo (17/12/2026): os dados de um animal
// cadastrado pelo veterinário (vet_equines), para o veterinário e para o dono.
// Só para uso no servidor (páginas .astro).
//
// O acesso é decidido pela leitura com a sessão do próprio usuário (RLS): o
// veterinário lê os animais dele; o dono, os que foram compartilhados com o
// CPF/CNPJ dele. Os vínculos (proprietário, propriedade, veterinário) saem de
// loadEquineLinks, que só recebe a linha que o usuário acabou de ler.

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadEquineLinks, type LinkedOwner, type LinkedProperty, type LinkedVet } from './vetLinks';
import { HEALTH_KINDS, HEALTH_LABEL, type ExamType, type HealthKind } from './sgq/labels';

export interface FichaEquine {
  id: string;
  name: string;
  species: string | null;
  breed: string | null;
  coat: string | null;
  sex: string | null;
  birth_date: string | null;
  age_years: number | null;
  registry_brand: string | null;
  chip: string | null;
  signs_desc: string | null;
  resenha_url: string | null;
  portal_photo_url?: string | null;
  owner_id: string | null;
  property_id: string | null;
  vet_id: string | null;
}

export interface FichaExam {
  id: string;
  equine_id: string;
  exam_type: ExamType;
  number: string;
  collection_date: string | null;
  laboratory: string | null;
  laudo_available: boolean;
  sgq_code: string | null;
}

export interface FichaHealthGroup {
  kind: HealthKind;
  label: string;
  records: { id: string; event_date: string | null; title: string | null; data: Record<string, string> }[];
}

export interface FichaTecnica {
  equine: FichaEquine;
  owner: LinkedOwner | null;
  property: LinkedProperty | null;
  vet: LinkedVet | null;
  exams: FichaExam[];
  healthGroups: FichaHealthGroup[];
  resenhaUrl: string | null;
  resenhaIsImage: boolean;
  photoUrl: string | null;
  photoIsImage: boolean;
}

const BASE_COLUMNS = 'id, name, species, breed, coat, sex, birth_date, age_years, registry_brand, chip, signs_desc, resenha_url, owner_id, property_id, vet_id';
const EXAM_COLUMNS = 'id, equine_id, exam_type, number, collection_date, laboratory, laudo_available, sgq_code';

export const isImagePath = (path: string | null | undefined) => !!path && /\.(png|jpe?g|webp)$/i.test(path.split('?')[0]);

/** Carrega a ficha técnica; null quando o usuário não tem acesso ao animal (ou ele não existe). */
export async function loadFichaTecnica(supabase: SupabaseClient, equineId: string): Promise<FichaTecnica | null> {
  let { data: equine, error } = await supabase
    .from('vet_equines').select(`${BASE_COLUMNS}, portal_photo_url`).eq('id', equineId).maybeSingle();
  if (error) {
    // Banco sem a migration de exames (coluna portal_photo_url): segue sem a foto do portal
    ({ data: equine } = await supabase.from('vet_equines').select(BASE_COLUMNS).eq('id', equineId).maybeSingle());
  }
  if (!equine) return null;
  const eq = equine as FichaEquine;

  const [links, examsRes, healthRes] = await Promise.all([
    loadEquineLinks([eq]),
    supabase.from('vet_equine_exams').select(EXAM_COLUMNS).eq('equine_id', equineId)
      .order('collection_date', { ascending: false, nullsFirst: false }),
    supabase.from('vet_equine_health_records').select('id, kind, event_date, title, data').eq('equine_id', equineId)
      .order('event_date', { ascending: false, nullsFirst: false }),
  ]);

  const health = (healthRes.data ?? []) as (FichaHealthGroup['records'][number] & { kind: HealthKind })[];
  const healthGroups = HEALTH_KINDS
    .map(kind => ({ kind, label: HEALTH_LABEL[kind], records: health.filter(h => h.kind === kind) }))
    .filter(g => g.records.length > 0);

  const signed = async (path: string | null | undefined): Promise<string | null> => {
    if (!path) return null;
    if (path.startsWith('http')) return path;
    const { data } = await supabase.storage.from('docs').createSignedUrl(path, 3_600);
    return data?.signedUrl ?? null;
  };
  const [resenhaUrl, photoUrl] = await Promise.all([signed(eq.resenha_url), signed(eq.portal_photo_url)]);

  return {
    equine: eq,
    owner: eq.owner_id ? links.owners.get(eq.owner_id) ?? null : null,
    property: eq.property_id ? links.properties.get(eq.property_id) ?? null : null,
    vet: eq.vet_id ? links.vets.get(eq.vet_id) ?? null : null,
    exams: (examsRes.data ?? []) as FichaExam[],
    healthGroups,
    resenhaUrl,
    resenhaIsImage: isImagePath(eq.resenha_url),
    photoUrl,
    photoIsImage: isImagePath(eq.portal_photo_url),
  };
}

/** Exame pelo id, lido com a sessão do usuário (RLS); null sem acesso. */
export async function loadExam(supabase: SupabaseClient, examId: string): Promise<FichaExam | null> {
  const { data } = await supabase.from('vet_equine_exams').select(EXAM_COLUMNS).eq('id', examId).maybeSingle();
  return (data as FichaExam | null) ?? null;
}
