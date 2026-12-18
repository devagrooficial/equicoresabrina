-- ============================================================
-- EquiCore — Documentos assinados pelo veterinário (17/12/2026)
-- O veterinário baixa o laudo montado (ficha + resenha + laudo), assina fora do
-- app (gov.br ou certificado digital) e envia o PDF assinado. Cada documento é
-- compartilhado com o dono individualmente; ao compartilhar, o dono recebe e-mail.
-- Execute no Supabase SQL Editor (idempotente) ANTES de usar o envio na tela.
-- ============================================================

create table if not exists vet_equine_documents (
  id           uuid primary key default gen_random_uuid(),
  vet_id       uuid not null references auth.users(id) on delete cascade,
  equine_id    uuid not null references vet_equines(id) on delete cascade,
  exam_id      uuid references vet_equine_exams(id) on delete set null,
  kind         text not null default 'laudo_assinado' check (kind in ('laudo_assinado')),
  file_path    text not null,                     -- bucket docs: {vet_id}/equinos/{equine_id}/...
  file_name    text,
  shared_with_owner boolean not null default false,
  shared_at    timestamptz,
  created_at   timestamptz not null default now()
);

create index if not exists vet_equine_documents_equine_idx on vet_equine_documents (equine_id, created_at desc);
create index if not exists vet_equine_documents_exam_idx on vet_equine_documents (exam_id);

alter table vet_equine_documents enable row level security;

-- Veterinário: tudo nos próprios documentos
drop policy if exists "Vet gerencia seus documentos" on vet_equine_documents;
create policy "Vet gerencia seus documentos"
  on vet_equine_documents for all
  using (auth.uid() = vet_id)
  with check (
    auth.uid() = vet_id
    and exists (select 1 from vet_equines e where e.id = equine_id and e.vet_id = auth.uid())
  );

-- Dono: só lê os documentos compartilhados dos animais compartilhados com ele
drop policy if exists "Dono vê documentos compartilhados" on vet_equine_documents;
create policy "Dono vê documentos compartilhados"
  on vet_equine_documents for select
  using (
    shared_with_owner = true
    and exists (
      select 1 from vet_equines e
      where e.id = vet_equine_documents.equine_id
        and e.shared_with_owner = true
        and public.vet_equine_belongs_to_user(e.owner_id)
    )
  );

-- Admin: leitura de tudo
drop policy if exists "Admin vê documentos" on vet_equine_documents;
create policy "Admin vê documentos"
  on vet_equine_documents for select
  using (public.is_admin());
