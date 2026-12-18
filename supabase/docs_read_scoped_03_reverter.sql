-- ============================================================
-- EquiCore — Leitura do bucket "docs" restrita ao dono do arquivo (17/12/2026)
--
-- Antes: qualquer usuário logado lia (e gerava link de) QUALQUER arquivo do
-- bucket, bastando saber o caminho. Depois: cada um lê só
--   • a própria pasta:            {uid}/...
--   • a pasta antiga do animal:   equinos/{id}/...  (se o animal é dele — vet ou dono)
--   • tudo, se for admin.
-- O dono vê a resenha e a foto que o veterinário compartilhou por links gerados
-- no servidor (depois de o RLS liberar o animal) — essa parte já está no ar no
-- código (commit da mesma data). Rode este SQL SÓ DEPOIS de publicar o código.
--
-- Rode no SQL Editor do Supabase, um arquivo por vez:
--   docs_read_scoped_01_previa.sql   (só leitura) → confira o resultado
--   docs_read_scoped_02_aplicar.sql
--   docs_read_scoped_03_reverter.sql → só se algo deixar de abrir
-- ============================================================


-- ------------------------------------------------------------
-- PASSO 3 — REVERTER (volta à leitura por qualquer usuário logado)
-- ------------------------------------------------------------
begin;
drop policy if exists "docs: leitura do dono do arquivo" on storage.objects;
create policy "docs: leitura autenticada"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'docs');
commit;
