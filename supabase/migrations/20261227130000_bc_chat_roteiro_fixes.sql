-- Correções do roteiro real do chat (27/12/2026). Aditiva: não apaga dado.
-- 1) Responsável atribuída enxerga/responde mesmo sem linha de participante
--    (atribuição direta no banco não criava participante).
-- 2) Reivindicação divergente gera vínculo 'pendente' aprovável, mesmo se o
--    cadastro já estiver vinculado a outra conta (só um 'confirmado' por
--    cliente continua garantido por índice único parcial).
-- 3) Lista de vínculos para a administração aprovar/recusar/revogar.
-- 4) Lista da gestão esconde conversa vazia; realtime também na conversa
--    (encerramento chega na aba aberta da cliente).

create or replace function private.bc_chat_can_read(p_conversation_id uuid)
returns boolean
language sql stable security definer
set search_path = pg_catalog, public, auth, private
as $$
  select private.is_bc_admin()
      or exists (
           select 1 from public.bc_chat_conversations c
            where c.id = p_conversation_id
              and c.assigned_staff_user_id = auth.uid()
         )
      or exists (
           select 1 from public.bc_chat_participants p
            where p.conversation_id = p_conversation_id
              and p.user_id = auth.uid()
         );
$$;

-- Backfill: responsável vira participante das conversas já atribuídas.
insert into public.bc_chat_participants (conversation_id, user_id, papel)
select c.id, c.assigned_staff_user_id, 'colaboradora'
  from public.bc_chat_conversations c
 where c.assigned_staff_user_id is not null
on conflict do nothing;

-- Um confirmado por cliente; pendentes podem coexistir para aprovação.
drop index if exists public.bc_client_auth_links_cliente_ativo_unico;
create unique index if not exists bc_client_auth_links_cliente_confirmado_unico
  on public.bc_client_auth_links (cliente_id)
  where status = 'confirmado';

create or replace function private.bc_chat_claim_client_link_impl(p_telefone text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_cliente public.clientes%rowtype;
  v_link public.bc_client_auth_links%rowtype;
  v_confirmed boolean;
  v_outra_confirmada boolean;
begin
  if v_uid is null then raise exception 'Sessão necessária.' using errcode = '42501'; end if;
  if exists (select 1 from public.staff_profiles sp where sp.user_id = v_uid and sp.active) then
    raise exception 'Conta de equipe não reivindica vínculo de cliente.' using errcode = '42501';
  end if;

  select * into v_link from public.bc_client_auth_links where user_id = v_uid;
  if found and v_link.status = 'confirmado' then
    return jsonb_build_object('status', 'confirmado', 'cliente_id', v_link.cliente_id);
  end if;

  select c.* into v_cliente
    from public.clientes c
   where private.bc_chat_phone_digits(c.telefone) = private.bc_chat_phone_digits(p_telefone)
     and length(private.bc_chat_phone_digits(p_telefone)) >= 10
   limit 2;
  if not found then
    return jsonb_build_object('status', 'sem_cadastro');
  end if;
  if (select count(*) from public.clientes c
       where private.bc_chat_phone_digits(c.telefone) = private.bc_chat_phone_digits(p_telefone)) > 1 then
    return jsonb_build_object('status', 'pendente_equipe');
  end if;

  select exists (select 1 from public.bc_client_auth_links l
                  where l.cliente_id = v_cliente.id and l.user_id <> v_uid
                    and l.status = 'confirmado') into v_outra_confirmada;

  -- Confirma sozinha só com e-mail do cadastro E nenhuma outra conta já
  -- confirmada; nos demais casos nasce pendente aprovável pela admin,
  -- sem revelar à solicitante se o cadastro já tem vínculo.
  v_confirmed := v_email <> ''
    and lower(trim(coalesce(v_cliente.email, ''))) = v_email
    and not v_outra_confirmada;

  insert into public.bc_client_auth_links as l
    (user_id, cliente_id, status, metodo, confirmed_at, requested_at, updated_at)
  values (
    v_uid, v_cliente.id,
    case when v_confirmed then 'confirmado' else 'pendente' end,
    case when v_confirmed then 'email_telefone' else null end,
    case when v_confirmed then now() else null end,
    now(), now()
  )
  on conflict (user_id) do update
    set cliente_id = excluded.cliente_id,
        status = excluded.status,
        metodo = excluded.metodo,
        confirmed_at = excluded.confirmed_at,
        requested_at = now(),
        updated_at = now()
    where l.status <> 'confirmado'
  returning * into v_link;

  return jsonb_build_object('status', v_link.status, 'cliente_id', v_link.cliente_id);
end;
$$;

create or replace function private.bc_chat_approve_client_link_impl(p_user_id uuid, p_confirm boolean)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare v_link public.bc_client_auth_links%rowtype;
begin
  if not private.is_bc_admin() then
    raise exception 'Somente a administração aprova vínculo de cliente.' using errcode = '42501';
  end if;
  select * into v_link from public.bc_client_auth_links where user_id = p_user_id for update;
  if not found then raise exception 'Vínculo não encontrado.' using errcode = 'P0002'; end if;
  if p_confirm and exists (select 1 from public.bc_client_auth_links l
                            where l.cliente_id = v_link.cliente_id
                              and l.user_id <> p_user_id and l.status = 'confirmado') then
    raise exception 'Este cadastro já está vinculado a outra conta. Revogue o vínculo atual antes de aprovar este.'
      using errcode = '23505';
  end if;
  update public.bc_client_auth_links
     set status = case when p_confirm then 'confirmado' else 'revogado' end,
         metodo = case when p_confirm then 'aprovacao_admin' else metodo end,
         confirmed_at = case when p_confirm then now() else confirmed_at end,
         confirmed_by = auth.uid(),
         updated_at = now()
   where user_id = p_user_id
  returning * into v_link;
  insert into public.audit_log (actor_user_id, action, entity_type, entity_id, new_data)
  values (auth.uid(), case when p_confirm then 'chat_link_confirmado' else 'chat_link_revogado' end,
          'bc_client_auth_links', v_link.cliente_id,
          jsonb_build_object('user_id', v_link.user_id, 'status', v_link.status));
  return jsonb_build_object('status', v_link.status, 'cliente_id', v_link.cliente_id);
end;
$$;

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

create or replace function public.bc_chat_list_links()
returns jsonb language sql security invoker
set search_path = pg_catalog, public, auth, private
as $$ select private.bc_chat_list_links_impl(); $$;

revoke all on function private.bc_chat_list_links_impl() from public, anon;
grant execute on function private.bc_chat_list_links_impl() to authenticated;
revoke all on function public.bc_chat_list_links() from public, anon;
grant execute on function public.bc_chat_list_links() to authenticated;

-- Responsável sem participante (atribuição antiga) entra como participante
-- ao responder/ler, em vez de falhar.
create or replace function private.bc_chat_ensure_assigned_participant(p_conversation_id uuid)
returns void
language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
begin
  insert into public.bc_chat_participants (conversation_id, user_id, papel)
  select c.id, c.assigned_staff_user_id, 'colaboradora'
    from public.bc_chat_conversations c
   where c.id = p_conversation_id and c.assigned_staff_user_id = auth.uid()
  on conflict do nothing;
end;
$$;
revoke all on function private.bc_chat_ensure_assigned_participant(uuid) from public, anon, authenticated;

create or replace function private.bc_chat_mark_read_impl(p_conversation_id uuid)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
begin
  if auth.uid() is null then raise exception 'Sessão necessária.' using errcode = '42501'; end if;
  perform private.bc_chat_ensure_assigned_participant(p_conversation_id);
  update public.bc_chat_participants
     set last_read_at = now()
   where conversation_id = p_conversation_id and user_id = auth.uid();
  if not found then raise exception 'Conversa não encontrada.' using errcode = 'P0002'; end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Lista da gestão: conversa vazia (só vínculo confirmado) não polui a fila.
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

-- Encerramento/redistribuição chegam em tempo real à aba aberta.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public' and tablename = 'bc_chat_conversations'
     ) then
    alter publication supabase_realtime add table public.bc_chat_conversations;
  end if;
end $$;
create or replace function private.bc_chat_send_message_impl(
  p_conversation_id uuid,
  p_corpo text,
  p_client_msg_id text
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare
  v_uid uuid := auth.uid();
  v_conv public.bc_chat_conversations%rowtype;
  v_msg public.bc_chat_messages%rowtype;
  v_corpo text := trim(coalesce(p_corpo, ''));
  v_is_client boolean;
begin
  if v_uid is null then raise exception 'Sessão necessária.' using errcode = '42501'; end if;
  if v_corpo = '' or char_length(v_corpo) > 4000 then
    raise exception 'Mensagem deve ter entre 1 e 4000 caracteres.' using errcode = '22023';
  end if;
  if coalesce(char_length(trim(p_client_msg_id)), 0) not between 8 and 80 then
    raise exception 'Identificador da mensagem inválido.' using errcode = '22023';
  end if;

  -- Idempotência: reenvio com o mesmo client_msg_id devolve a original.
  select * into v_msg from public.bc_chat_messages
   where sender_user_id = v_uid and client_msg_id = trim(p_client_msg_id);
  if found then
    if v_msg.conversation_id <> p_conversation_id then
      raise exception 'Identificador já usado em outra conversa.' using errcode = '23505';
    end if;
    return jsonb_build_object('id', v_msg.id, 'conversation_id', v_msg.conversation_id,
      'created_at', v_msg.created_at, 'duplicada', true);
  end if;

  select * into v_conv from public.bc_chat_conversations where id = p_conversation_id for update;
  if not found or not private.bc_chat_can_read(p_conversation_id) then
    raise exception 'Conversa não encontrada.' using errcode = 'P0002';
  end if;
  if v_conv.status = 'encerrada' then
    raise exception 'Conversa encerrada.' using errcode = '22023';
  end if;
  perform private.bc_chat_ensure_assigned_participant(p_conversation_id);
  if not exists (select 1 from public.bc_chat_participants p
                  where p.conversation_id = p_conversation_id and p.user_id = v_uid) then
    raise exception 'Você não participa desta conversa.' using errcode = '42501';
  end if;

  insert into public.bc_chat_messages (conversation_id, sender_user_id, corpo, client_msg_id)
  values (p_conversation_id, v_uid, v_corpo, trim(p_client_msg_id))
  returning * into v_msg;

  select exists (select 1 from public.bc_chat_participants p
                  where p.conversation_id = p_conversation_id and p.user_id = v_uid
                    and p.papel = 'cliente') into v_is_client;

  update public.bc_chat_conversations
     set last_message_at = v_msg.created_at,
         status = case when v_is_client then 'aguardando' else 'aberta' end,
         updated_at = now()
   where id = p_conversation_id;

  update public.bc_chat_participants
     set last_read_at = v_msg.created_at
   where conversation_id = p_conversation_id and user_id = v_uid;

  insert into private.bc_chat_push_deliveries (message_id, recipient_user_id)
  select v_msg.id, p.user_id
    from public.bc_chat_participants p
   where p.conversation_id = p_conversation_id and p.user_id <> v_uid
  on conflict do nothing;

  return jsonb_build_object('id', v_msg.id, 'conversation_id', v_msg.conversation_id,
    'created_at', v_msg.created_at, 'duplicada', false);
end;
$$;
