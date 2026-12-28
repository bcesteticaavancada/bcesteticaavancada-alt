-- BC Chat push no PWA da gestão — avisa Fernando e Mel (admins) e a
-- colaboradora responsável quando a cliente manda mensagem nova.
-- Reaproveita a inscrição, o VAPID e o worker dos lembretes de retorno
-- (private.bc_return_push_subscriptions + função return-reminders);
-- aqui só liga a fila do chat, desenhada na fase 1 e até então inerte.
-- Payload nunca leva conteúdo da mensagem nem dado clínico: no máximo
-- o primeiro nome da cliente. Migration aditiva, aplicar em janela.

-- A fila ganha o necessário para claim/lease/retry e agrupamento.
alter table private.bc_chat_push_deliveries
  add column if not exists conversation_id uuid
    references public.bc_chat_conversations(id) on delete cascade,
  add column if not exists subscription_id uuid
    references private.bc_return_push_subscriptions(id) on delete cascade,
  add column if not exists kind text not null default 'mensagem'
    check (kind in ('mensagem', 'teste')),
  add column if not exists claim_token uuid,
  add column if not exists lease_until timestamptz,
  add column if not exists next_attempt_at timestamptz not null default now(),
  add column if not exists last_error text;

-- Teste de notificação não tem mensagem; entrega real sempre tem.
alter table private.bc_chat_push_deliveries
  alter column message_id drop not null;

-- Estados do worker, no mesmo vocabulário da fila de retorno.
alter table private.bc_chat_push_deliveries
  drop constraint if exists bc_chat_push_deliveries_status_check;
alter table private.bc_chat_push_deliveries
  add constraint bc_chat_push_deliveries_status_check
  check (status in ('pendente', 'processando', 'enviada', 'falhou',
                    'expirada', 'cancelada'));

-- Um aparelho por entrega: a unicidade antiga (mensagem, destinatário)
-- impediria avisar celular e computador da mesma pessoa.
alter table private.bc_chat_push_deliveries
  drop constraint if exists bc_chat_push_deliveries_message_id_recipient_user_id_key;
create unique index if not exists bc_chat_push_deliveries_message_subscription_unico
  on private.bc_chat_push_deliveries (message_id, subscription_id)
  where message_id is not null and subscription_id is not null;
create index if not exists bc_chat_push_deliveries_ready_idx
  on private.bc_chat_push_deliveries (next_attempt_at)
  where status in ('pendente', 'processando');
create index if not exists bc_chat_push_deliveries_conversation_idx
  on private.bc_chat_push_deliveries (conversation_id, recipient_user_id, status);

-- Enfileira na entrada da mensagem da cliente. Mensagem da equipe não
-- avisa ninguém; conversa encerrada também não. Rajada na mesma
-- conversa agrupa: se já há entrega pendente/processando para aquele
-- aparelho naquela conversa, a nova não gera outro aviso.
create or replace function private.bc_chat_push_enqueue()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare
  v_conv public.bc_chat_conversations%rowtype;
begin
  select * into v_conv from public.bc_chat_conversations
   where id = new.conversation_id;
  if not found or v_conv.status = 'encerrada' then
    return new;
  end if;
  -- Só mensagem da cliente vinculada à conversa gera aviso.
  if not exists (
    select 1 from public.bc_client_auth_links l
     where l.user_id = new.sender_user_id
       and l.cliente_id = v_conv.cliente_id
       and l.status = 'confirmado'
  ) then
    return new;
  end if;

  insert into private.bc_chat_push_deliveries
    (message_id, conversation_id, recipient_user_id, subscription_id, kind)
  select new.id, v_conv.id, s.user_id, s.id, 'mensagem'
    from private.bc_return_push_subscriptions s
    join public.staff_profiles sp
      on sp.user_id = s.user_id and sp.active
     and (sp.role = 'admin'
          or (sp.role = 'colaborador'
              and sp.user_id = v_conv.assigned_staff_user_id))
   where s.active
     and s.user_id <> new.sender_user_id
     and not exists (
       select 1 from private.bc_chat_push_deliveries d
        where d.subscription_id = s.id
          and d.conversation_id = v_conv.id
          and d.kind = 'mensagem'
          and d.status in ('pendente', 'processando')
     )
  on conflict do nothing;
  return new;
end;
$$;

revoke all on function private.bc_chat_push_enqueue()
  from public, anon, authenticated;

drop trigger if exists bc_chat_messages_push_enqueue on public.bc_chat_messages;
create trigger bc_chat_messages_push_enqueue
  after insert on public.bc_chat_messages
  for each row execute function private.bc_chat_push_enqueue();

-- Encerrar a conversa cancela avisos ainda não enviados dela.
create or replace function private.bc_chat_push_cancel_closed()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
begin
  if new.status = 'encerrada' and old.status <> 'encerrada' then
    update private.bc_chat_push_deliveries
       set status = 'cancelada', claim_token = null, lease_until = null
     where conversation_id = new.id
       and status in ('pendente', 'processando');
  end if;
  return new;
end;
$$;

revoke all on function private.bc_chat_push_cancel_closed()
  from public, anon, authenticated;

drop trigger if exists bc_chat_conversations_push_cancel
  on public.bc_chat_conversations;
create trigger bc_chat_conversations_push_cancel
  after update of status on public.bc_chat_conversations
  for each row execute function private.bc_chat_push_cancel_closed();

-- Teste de notificação: só equipe ativa, só para os próprios aparelhos.
create or replace function private.bc_chat_push_test_impl()
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare
  v_user uuid := auth.uid();
  v_count integer;
begin
  if v_user is null or not private.is_bc_active_staff() then
    raise exception 'Acesso negado.' using errcode = '42501';
  end if;
  insert into private.bc_chat_push_deliveries
    (message_id, conversation_id, recipient_user_id, subscription_id, kind)
  select null, null, s.user_id, s.id, 'teste'
    from private.bc_return_push_subscriptions s
   where s.active and s.user_id = v_user;
  get diagnostics v_count = row_count;
  return jsonb_build_object('ok', v_count > 0, 'aparelhos', v_count);
end;
$$;

create or replace function public.bc_chat_push_test()
returns jsonb language sql security invoker set search_path = ''
as $$ select private.bc_chat_push_test_impl(); $$;

revoke all on function public.bc_chat_push_test() from public, anon;
grant execute on function public.bc_chat_push_test() to authenticated;
revoke all on function private.bc_chat_push_test_impl() from public, anon;
grant execute on function private.bc_chat_push_test_impl() to authenticated;

-- Worker (service_role): claim com lease, revalidação e desfecho,
-- no mesmo padrão da fila de retorno.
create or replace function public.bc_chat_push_claim()
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare
  v_id uuid;
  v_token uuid;
  v_result jsonb := '[]'::jsonb;
  v_job jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Acesso negado.' using errcode = '42501';
  end if;
  update private.bc_chat_push_deliveries
     set status = 'falhou', claim_token = null, lease_until = null
   where status = 'processando' and lease_until < now() and attempts >= 5;
  for v_id in
    select d.id
      from private.bc_chat_push_deliveries d
      join private.bc_return_push_subscriptions s
        on s.id = d.subscription_id and s.active
       and s.user_id = d.recipient_user_id
      join public.staff_profiles sp
        on sp.user_id = d.recipient_user_id and sp.active
       and sp.role in ('admin', 'colaborador')
      left join public.bc_chat_conversations c on c.id = d.conversation_id
     where d.status in ('pendente', 'processando')
       and d.attempts < 5
       and d.next_attempt_at <= now()
       and (d.lease_until is null or d.lease_until < now())
       and (d.kind = 'teste' or c.status <> 'encerrada')
     order by d.next_attempt_at
     limit 20
     for update of d skip locked
  loop
    v_token := gen_random_uuid();
    update private.bc_chat_push_deliveries
       set status = 'processando', attempts = attempts + 1,
           claim_token = v_token,
           lease_until = now() + interval '3 minutes'
     where id = v_id;
    select jsonb_build_object(
             'id', d.id,
             'claim_token', v_token,
             'subscription', s.subscription,
             'kind', d.kind,
             'conversation_id', d.conversation_id,
             'cliente_primeiro_nome',
               nullif(split_part(trim(coalesce(cl.nome, '')), ' ', 1), '')
           )
      into v_job
      from private.bc_chat_push_deliveries d
      join private.bc_return_push_subscriptions s on s.id = d.subscription_id
      left join public.bc_chat_conversations c on c.id = d.conversation_id
      left join public.clientes cl on cl.id = c.cliente_id
     where d.id = v_id;
    v_result := v_result || jsonb_build_array(v_job);
  end loop;
  return v_result;
end;
$$;

create or replace function public.bc_chat_push_is_current(
  p_delivery_id uuid, p_claim_token uuid)
returns boolean
language plpgsql stable security definer
set search_path = pg_catalog, public, auth, private
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Acesso negado.' using errcode = '42501';
  end if;
  return exists (
    select 1
      from private.bc_chat_push_deliveries d
      join private.bc_return_push_subscriptions s
        on s.id = d.subscription_id and s.active
       and s.user_id = d.recipient_user_id
      join public.staff_profiles sp
        on sp.user_id = d.recipient_user_id and sp.active
       and sp.role in ('admin', 'colaborador')
      left join public.bc_chat_conversations c on c.id = d.conversation_id
     where d.id = p_delivery_id
       and d.claim_token = p_claim_token
       and d.status = 'processando'
       and d.lease_until > now()
       and (d.kind = 'teste' or c.status <> 'encerrada')
  );
end;
$$;

create or replace function public.bc_chat_push_finish(
  p_delivery_id uuid, p_claim_token uuid, p_outcome text)
returns boolean
language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare
  d private.bc_chat_push_deliveries%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Acesso negado.' using errcode = '42501';
  end if;
  if p_outcome not in ('delivered', 'expired', 'retry', 'cancelled') then
    raise exception 'Resultado inválido.' using errcode = '22023';
  end if;
  select * into d from private.bc_chat_push_deliveries
   where id = p_delivery_id and claim_token = p_claim_token
     and status = 'processando'
   for update;
  if not found then
    return false;
  end if;
  -- Inscrição morta (404/410) desliga o aparelho nas duas filas.
  if p_outcome = 'expired' then
    update private.bc_return_push_subscriptions
       set active = false, updated_at = now()
     where id = d.subscription_id;
  end if;
  update private.bc_chat_push_deliveries
     set status = case
           when p_outcome = 'delivered' then 'enviada'
           when p_outcome = 'expired' then 'expirada'
           when p_outcome = 'cancelled' then 'cancelada'
           when attempts >= 5 then 'falhou'
           else 'pendente'
         end,
         sent_at = case when p_outcome = 'delivered' then now() else sent_at end,
         last_error = case when p_outcome = 'retry' then 'retry' else null end,
         lease_until = null,
         claim_token = null,
         next_attempt_at = now()
           + make_interval(mins => least(60, attempts * attempts))
   where id = d.id;
  return true;
end;
$$;

revoke all on function public.bc_chat_push_claim() from public, anon, authenticated;
revoke all on function public.bc_chat_push_is_current(uuid, uuid) from public, anon, authenticated;
revoke all on function public.bc_chat_push_finish(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.bc_chat_push_claim() to service_role;
grant execute on function public.bc_chat_push_is_current(uuid, uuid) to service_role;
grant execute on function public.bc_chat_push_finish(uuid, uuid, text) to service_role;

-- O tick de minuto existente passa a acordar o worker também quando
-- só há aviso de chat pendente (mesma função, mesmo segredo).
create or replace function private.bc_return_push_tick()
returns bigint
language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare
  c private.bc_return_push_settings%rowtype;
  v_secret text;
  v_request bigint;
begin
  update private.bc_return_push_deliveries
     set status = 'failed', claim_token = null, lease_until = null
   where status = 'processing' and lease_until < now() and attempts >= 5;
  update private.bc_chat_push_deliveries
     set status = 'falhou', claim_token = null, lease_until = null
   where status = 'processando' and lease_until < now() and attempts >= 5;
  perform private.bc_return_materialize();
  if not exists (
    select 1 from private.bc_return_push_deliveries d
    join public.bc_return_notifications n on n.id = d.notification_id
    join public.bc_return_reminders r
      on r.id = n.reminder_id and r.revision = n.revision and r.active
    join private.bc_return_push_subscriptions s
      on s.id = d.subscription_id and s.active
     and s.user_id = n.recipient_user_id
    where d.status in ('pending', 'processing') and d.attempts < 5
      and d.next_attempt_at <= now()
      and (d.lease_until is null or d.lease_until < now())
  ) and not exists (
    select 1 from private.bc_chat_push_deliveries d
    join private.bc_return_push_subscriptions s
      on s.id = d.subscription_id and s.active
     and s.user_id = d.recipient_user_id
    where d.status in ('pendente', 'processando') and d.attempts < 5
      and d.next_attempt_at <= now()
      and (d.lease_until is null or d.lease_until < now())
  ) then
    return null;
  end if;
  select * into c from private.bc_return_push_settings where singleton;
  if not found or c.function_url is null then
    return null;
  end if;
  select decrypted_secret into v_secret
    from vault.decrypted_secrets where id = c.cron_secret_id;
  if v_secret is null then
    return null;
  end if;
  select net.http_post(
           url := c.function_url,
           headers := jsonb_build_object(
             'Content-Type', 'application/json',
             'x-bc-reminder-key', v_secret),
           body := '{}'::jsonb,
           timeout_milliseconds := 10000)
    into v_request;
  return v_request;
end;
$$;

revoke all on function private.bc_return_push_tick()
  from public, anon, authenticated;
