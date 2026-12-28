-- Revisão chat + área da cliente (28/12/2026): anti-abuso no envio,
-- id do agendamento na área e cancelamento pela própria cliente.
-- Aditiva; aplicar só com aprovação. Sem ela, o site segue como está
-- (botão cancelar só aparece com id vindo do perfil).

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

  -- Anti-abuso: cliente no máximo 30 mensagens/minuto e 300/dia;
  -- equipe no máximo 120/minuto. Idempotência acima não conta de novo.
  if (select count(*) from public.bc_chat_messages m
       where m.sender_user_id = v_uid
         and m.created_at > now() - interval '1 minute')
     >= (case when exists (select 1 from public.bc_chat_participants p
                           where p.conversation_id = p_conversation_id
                             and p.user_id = v_uid and p.papel = 'cliente')
             then 30 else 120 end) then
    raise exception 'Muitas mensagens em pouco tempo. Aguarde um instante e tente de novo.'
      using errcode = '54000';
  end if;
  if exists (select 1 from public.bc_chat_participants p
              where p.conversation_id = p_conversation_id
                and p.user_id = v_uid and p.papel = 'cliente')
     and (select count(*) from public.bc_chat_messages m
           where m.sender_user_id = v_uid
             and m.created_at > now() - interval '1 day') >= 300 then
    raise exception 'Limite diário de mensagens atingido. Fale com a BC pelo WhatsApp.'
      using errcode = '54000';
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

create or replace function private.bc_area_profile_impl()
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, public, auth, private
as $$
declare
  v_cliente_id uuid := private.bc_area_cliente_id();
  v_cliente public.clientes%rowtype;
begin
  if v_cliente_id is null then
    raise exception 'Cadastro ainda não vinculado.' using errcode = '42501';
  end if;
  select * into v_cliente from public.clientes where id = v_cliente_id;
  return jsonb_build_object(
    'nome', v_cliente.nome,
    'telefone', v_cliente.telefone,
    'email', v_cliente.email,
    'proximos', coalesce((
      select jsonb_agg(item order by item.inicio)
        from (
          select a.id, a.inicio, a.fim, a.status,
                 p.nome as procedimento,
                 sp.display_name as profissional
            from public.agendamentos a
            left join public.procedimentos p on p.id = a.procedimento_id
            left join public.staff_profiles sp on sp.user_id = a.colaboradora_user_id
           where a.cliente_id = v_cliente_id
             and a.inicio >= now() and a.status = 'agendado'
           order by a.inicio limit 20
        ) item), '[]'::jsonb),
    'historico', coalesce((
      select jsonb_agg(item order by item.inicio desc)
        from (
          select a.inicio, a.status, p.nome as procedimento
            from public.agendamentos a
            left join public.procedimentos p on p.id = a.procedimento_id
           where a.cliente_id = v_cliente_id
             and (a.inicio < now() or a.status <> 'agendado')
           order by a.inicio desc limit 20
        ) item), '[]'::jsonb)
  );
end;
$$;

create or replace function private.bc_area_cancel_appointment_impl(p_agendamento_id uuid)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare
  v_cliente_id uuid := private.bc_area_cliente_id();
  v_ag public.agendamentos%rowtype;
begin
  if v_cliente_id is null then
    raise exception 'Cadastro ainda não vinculado.' using errcode = '42501';
  end if;
  select * into v_ag from public.agendamentos
   where id = p_agendamento_id and cliente_id = v_cliente_id for update;
  if not found then
    raise exception 'Horário não encontrado.' using errcode = 'P0002';
  end if;
  if v_ag.status <> 'agendado' then
    raise exception 'Este horário já não está agendado.' using errcode = '22023';
  end if;
  if v_ag.inicio <= now() + interval '2 hours' then
    raise exception 'Faltam menos de 2 horas: fale com a BC pelo chat ou WhatsApp para cancelar.'
      using errcode = '22023';
  end if;
  update public.agendamentos set status = 'cancelado', updated_at = now()
   where id = v_ag.id;
  insert into public.audit_log (actor_user_id, action, entity_type, entity_id, new_data)
  values (auth.uid(), 'area_cliente_agendamento_cancelado', 'agendamentos', v_ag.id,
          jsonb_build_object('inicio', v_ag.inicio));
  return jsonb_build_object('status', 'cancelado');
end;
$$;

create or replace function public.bc_area_cancel_appointment(p_agendamento_id uuid)
returns jsonb language sql security invoker
set search_path = pg_catalog, public, auth, private
as $$ select private.bc_area_cancel_appointment_impl(p_agendamento_id); $$;

revoke all on function private.bc_area_cancel_appointment_impl(uuid) from public, anon;
grant execute on function private.bc_area_cancel_appointment_impl(uuid) to authenticated;
revoke all on function public.bc_area_cancel_appointment(uuid) from public, anon;
grant execute on function public.bc_area_cancel_appointment(uuid) to authenticated;
