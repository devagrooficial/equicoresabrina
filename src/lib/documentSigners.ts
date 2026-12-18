// Selo "Assinado por" dos laudos enviados (18/12/2026): o que é guardado no banco
// e como aparece nas telas do veterinário e do dono. Sem nada de servidor aqui.

export interface StoredSigner { name: string; cpf: string | null; kind: 'icp' | 'govbr'; signedAt: string | null }

export const KIND_LABEL: Record<StoredSigner['kind'], string> = { icp: 'ICP-Brasil', govbr: 'gov.br' };

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '';

/** "Assinado por Fulana (ICP-Brasil) em 18/12/2026, 10:00 · Beltrano (gov.br)"; null = não conferido. */
export function signersText(signers: unknown): string | null {
  if (!Array.isArray(signers) || signers.length === 0) return null;
  return 'Assinado por ' + (signers as StoredSigner[])
    .map(s => `${s.name} (${KIND_LABEL[s.kind] ?? s.kind})${s.signedAt ? ` em ${fmt(s.signedAt)}` : ''}`)
    .join(' · ');
}

/** Colunas criadas por supabase/document_signatures.sql; sem o SQL rodado, a leitura é refeita sem elas. */
export const SIGNATURE_COLUMNS = 'signers, signature_match';
export const isMissingColumn = (error: { code?: string; message?: string } | null | undefined) =>
  !!error && (error.code === '42703' || error.code === 'PGRST204');
