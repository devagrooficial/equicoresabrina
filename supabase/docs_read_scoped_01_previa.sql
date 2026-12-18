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
-- PASSO 1 — PRÉVIA (só leitura): quantos arquivos caem em cada regra.
-- "sem dono identificado" precisa ser 0 (ou só lixo conhecido); esses
-- arquivos deixariam de abrir para todos, menos para o admin.
-- ------------------------------------------------------------
select
  case
    when (storage.foldername(o.name))[1] ~ '^[0-9a-f-]{36}$'
         and exists (select 1 from auth.users u where u.id::text = (storage.foldername(o.name))[1])
      then 'pasta de um usuário ({uid}/...)'
    when (storage.foldername(o.name))[1] = 'equinos'
         and (exists (select 1 from vet_equines e where e.id::text = (storage.foldername(o.name))[2])
              or exists (select 1 from equinos q where q.id::text = (storage.foldername(o.name))[2]))
      then 'pasta antiga de um animal (equinos/{id}/...)'
    else 'sem dono identificado'
  end as regra,
  count(*) as arquivos
from storage.objects o
where o.bucket_id = 'docs'
group by 1
order by 1;

-- Detalhe dos "sem dono identificado" (até 50), para decidir o que fazer:
-- select name, created_at from storage.objects o
-- where bucket_id = 'docs'
--   and not ((storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
--            and exists (select 1 from auth.users u where u.id::text = (storage.foldername(name))[1]))
--   and not ((storage.foldername(name))[1] = 'equinos'
--            and (exists (select 1 from vet_equines e where e.id::text = (storage.foldername(name))[2])
--                 or exists (select 1 from equinos q where q.id::text = (storage.foldername(name))[2])))
-- order by created_at desc limit 50;


