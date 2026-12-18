-- ============================================================
-- EquiCore — Trava plan, admin e suspended em profiles
-- Execute no SQL Editor do Supabase (bloco único, idempotente)
-- ============================================================
-- Problema: a policy "Usuário gerencia próprio perfil" (schema.sql) é
-- "for all using (auth.uid() = id)". Com ela, qualquer usuário logado
-- consegue gravar na própria linha de profiles qualquer coluna,
-- inclusive:
--   • plan      → escolher "haras" no cadastro (ou por chamada direta à
--                 API) e ter equinos ilimitados sem pagar;
--   • admin     → virar administrador;
--   • suspended → tirar a própria suspensão.
--
-- Correção: um trigger BEFORE INSERT/UPDATE em profiles.
--   • INSERT: todo perfil novo nasce com plan = 'free', admin = false e
--     suspended = false, venha de onde vier (upsert do navegador ou
--     trigger handle_new_user lendo os metadados do signup).
--   • UPDATE: só o admin do EquiCore, o service_role (webhook da Stripe)
--     e o próprio banco (SQL Editor) mudam esses campos. Para os demais, o
--     valor antigo é mantido sem erro, para não quebrar o upsert do cadastro
--     e do login, que reenviam a linha inteira.
-- As outras colunas (nome, telefone, fazenda, notificações etc.) seguem
-- editáveis pelo próprio usuário, como hoje.

BEGIN;

create or replace function public.protect_profile_privileged_fields()
returns trigger
language plpgsql
-- SECURITY INVOKER de propósito: current_user precisa ser o papel de quem
-- fez a chamada (authenticated / anon / service_role / postgres).
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.plan      := 'free';
    new.admin     := false;
    new.suspended := false;
    return new;
  end if;

  -- Webhook da Stripe (service_role) e SQL Editor (postgres) passam direto.
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  -- Admin do painel (UsuariosAdmin → trocar plano, suspender).
  if public.is_admin() then
    return new;
  end if;

  new.plan      := old.plan;
  new.admin     := old.admin;
  new.suspended := old.suspended;
  return new;
end;
$$;

drop trigger if exists profiles_protect_privileged on profiles;
create trigger profiles_protect_privileged
  before insert or update on profiles
  for each row execute procedure public.protect_profile_privileged_fields();

COMMIT;

-- ============================================================
-- DEPOIS DE RODAR: conferir quem já tem plano pago sem assinatura
-- (só consulta, não altera nada)
-- ============================================================
-- select p.id, p.full_name, p.email, p.plan, p.created_at,
--        s.status as assinatura
--   from profiles p
--   left join subscriptions s on s.owner_id = p.id
--  where p.role = 'dono'
--    and p.plan <> 'free'
--    and coalesce(s.status, 'none') not in ('active', 'trialing')
--  order by p.created_at desc;
--
-- Quem aparecer ali ganhou o plano pelo cadastro ou por um admin no
-- painel. Se for o caso de voltar algum para o gratuito, decida um a um:
-- update profiles set plan = 'free' where id = '<uuid>';
