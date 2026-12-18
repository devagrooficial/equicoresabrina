-- ============================================================
-- EquiCore — Resultado da conferência da assinatura digital (18/12/2026)
-- Guarda, em cada PDF assinado enviado pelo veterinário, quem assinou e com que
-- tipo de certificado. A conferência é feita no servidor (src/lib/pdfSignature.ts).
-- Execute no Supabase SQL Editor (idempotente). Sem isto o envio já recusa PDF
-- sem assinatura válida, mas o selo "Assinado por" não aparece depois.
-- ============================================================

BEGIN;

alter table vet_equine_documents add column if not exists signers jsonb;                  -- [{name, cpf (mascarado), kind, signedAt}]
alter table vet_equine_documents add column if not exists signature_match text;           -- cpf | nome | diferente
alter table vet_equine_documents add column if not exists signature_checked_at timestamptz;
alter table vet_equine_documents add column if not exists file_sha256 text;

-- A policy do veterinário é "for all" na própria linha: sem esta trava ele poderia
-- gravar o próprio selo pela API. Só o servidor (service_role) e o SQL Editor
-- escrevem estes campos; trocar o arquivo da linha apaga o selo.
create or replace function public.protect_document_signature()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' or new.file_path is distinct from old.file_path then
    new.signers := null;
    new.signature_match := null;
    new.signature_checked_at := null;
    new.file_sha256 := null;
  else
    new.signers := old.signers;
    new.signature_match := old.signature_match;
    new.signature_checked_at := old.signature_checked_at;
    new.file_sha256 := old.file_sha256;
  end if;
  return new;
end;
$$;

drop trigger if exists vet_equine_documents_protect_signature on vet_equine_documents;
create trigger vet_equine_documents_protect_signature
  before insert or update on vet_equine_documents
  for each row execute procedure public.protect_document_signature();

COMMIT;

notify pgrst, 'reload schema';
