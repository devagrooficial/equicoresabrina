-- ============================================================
-- EquiCore — Enquadramento da capa do animal (17/12/2026)
-- O dono arrasta a foto da capa para escolher a parte que aparece.
-- Guarda a posição como no CSS background-position: "X% Y%" (ex.: "50% 30%").
-- Execute no Supabase SQL Editor (idempotente). Sem esta coluna a capa continua
-- centralizada e o botão "Ajustar capa" avisa que falta rodar este SQL.
-- ============================================================

alter table equinos
  add column if not exists cover_position text;

-- Só aceita o formato "N% N%" com N entre 0 e 100
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'equinos_cover_position_fmt') then
    alter table equinos add constraint equinos_cover_position_fmt
      check (cover_position is null or cover_position ~ '^(100|[0-9]{1,2})% (100|[0-9]{1,2})%$');
  end if;
end $$;
