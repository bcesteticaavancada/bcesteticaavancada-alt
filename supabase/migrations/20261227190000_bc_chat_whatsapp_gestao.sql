-- WhatsApp da cliente visível na gestão (27/12/2026). Aditiva: só amplia
-- o retorno de duas RPCs existentes, não apaga nem altera dado.
-- 1) Vínculos (só administração, como já era) passam a trazer o telefone
--    do cadastro, para a Mel chamar a cliente no WhatsApp se precisar.
-- 2) Lista de conversas traz o telefone SOMENTE para a administração ou
--    para a colaboradora responsável pela conversa. Cliente participante
--    e colaboradora não responsável recebem null: telefone de cliente
--    nunca vai para outra cliente nem para o site público.

create or replace function private.bc_chat_list_links_impl()
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, public, auth, private
as $$
begin
  if not private.is_bc_admin() then
    raise exception 'Somente a administração vê vínculos de cliente.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(item order by item_status, item_requested desc)
      from (
        select jsonb_build_object(
                 'user_id', l.user_id,
                 'cliente_id', l.cliente_id,
                 'cliente_nome', cl.nome,
                 'cliente_telefone', cl.telefone,
                 'conta_email', u.email,
                 'status', l.status,
                 'metodo', l.metodo,
                 'requested_at', l.requested_at,
                 'confirmed_at', l.confirmed_at
               ) as item,
               case when l.status = 'pendente' then 0 else 1 end as item_status,
               l.requested_at as item_requested
          from public.bc_client_auth_links l
          join public.clientes cl on cl.id = l.cliente_id
          left join auth.users u on u.id = l.user_id
         where l.status in ('pendente', 'confirmado')
      ) s
  ), '[]'::jsonb);
end;
$$;

create or replace function private.bc_chat_list_conversations_impl()
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, public, auth, private
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Sessão necessária.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(item order by item_last desc nulls last)
      from (
        select jsonb_build_object(
                 'id', c.id,
                 'cliente_id', c.cliente_id,
                 'cliente_nome', cl.nome,
                 'cliente_telefone', case
                   when private.is_bc_admin()
                     or c.assigned_staff_user_id = v_uid
                   then cl.telefone
                   else null
                 end,
                 'assigned_staff_user_id', c.assigned_staff_user_id,
                 'assigned_nome', sp.display_name,
                 'status', c.status,
                 'origem', c.origem,
                 'last_message_at', c.last_message_at,
                 'ultima_mensagem', case when m.deleted_at is not null then null else left(m.corpo, 140) end,
                 'nao_lidas', (
                   select count(*) from public.bc_chat_messages mm
                    where mm.conversation_id = c.id
                      and mm.sender_user_id <> v_uid
                      and mm.deleted_at is null
                      and mm.created_at > coalesce(p.last_read_at, '-infinity'::timestamptz)
                 )
               ) as item,
               c.last_message_at as item_last
          from public.bc_chat_conversations c
          join public.clientes cl on cl.id = c.cliente_id
          left join public.staff_profiles sp on sp.user_id = c.assigned_staff_user_id
          left join public.bc_chat_participants p
            on p.conversation_id = c.id and p.user_id = v_uid
          left join lateral (
            select corpo, deleted_at from public.bc_chat_messages
             where conversation_id = c.id order by created_at desc limit 1
          ) m on true
         where private.bc_chat_can_read(c.id)
           and c.last_message_at is not null
      ) s
  ), '[]'::jsonb);
end;
$$;
