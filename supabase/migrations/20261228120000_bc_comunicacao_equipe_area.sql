-- BC Comunicação da equipe + área da cliente ampliada.
-- Canal interno e DMs entre colaboradores em tabelas SEPARADAS do chat
-- com clientes: cliente nunca lê conversa interna (RLS só equipe ativa
-- participante; admin vê o canal geral, DM só os dois participantes).
-- Área da cliente ganha retornos/orientações da própria cliente e o
-- estado neutro dos Pontos BC enquanto o programa estiver desligado.
-- Migration aditiva, aplicar em janela após aprovação.

create table if not exists public.bc_team_conversations (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('canal', 'dm')),
  titulo text,
  dm_key text unique,
  last_message_at timestamptz,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.bc_team_participants (
  conversation_id uuid not null references public.bc_team_conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  last_read_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create table if not exists public.bc_team_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.bc_team_conversations(id) on delete cascade,
  sender_user_id uuid not null references auth.users(id) on delete cascade,
  corpo text not null default '' check (char_length(corpo) <= 4000),
  client_msg_id text not null check (char_length(client_msg_id) between 8 and 80),
  pinned_at timestamptz,
  pinned_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid references auth.users(id),
  unique (sender_user_id, client_msg_id)
);
create index if not exists bc_team_messages_conversation_idx
  on public.bc_team_messages (conversation_id, created_at);
create index if not exists bc_team_participants_user_idx
  on public.bc_team_participants (user_id, conversation_id);

alter table public.bc_team_conversations enable row level security;
alter table public.bc_team_participants enable row level security;
alter table public.bc_team_messages enable row level security;
revoke all on public.bc_team_conversations, public.bc_team_participants,
  public.bc_team_messages from public, anon, authenticated;
grant select on public.bc_team_conversations, public.bc_team_participants,
  public.bc_team_messages to authenticated;
grant select, insert, update, delete on public.bc_team_conversations,
  public.bc_team_participants, public.bc_team_messages to service_role;

create or replace function private.bc_team_can_read(p_conversation_id uuid)
returns boolean language sql stable security definer
set search_path = pg_catalog, public, auth, private
as $$
  select private.is_bc_active_staff() and exists (
    select 1 from public.bc_team_participants p
     where p.conversation_id = p_conversation_id and p.user_id = auth.uid());
$$;
revoke all on function private.bc_team_can_read(uuid) from public, anon;
grant execute on function private.bc_team_can_read(uuid) to authenticated;

drop policy if exists "bc_team_conversations_participant_select" on public.bc_team_conversations;
create policy "bc_team_conversations_participant_select"
  on public.bc_team_conversations for select to authenticated
  using (private.bc_team_can_read(id));
drop policy if exists "bc_team_participants_participant_select" on public.bc_team_participants;
create policy "bc_team_participants_participant_select"
  on public.bc_team_participants for select to authenticated
  using (private.bc_team_can_read(conversation_id));
drop policy if exists "bc_team_messages_participant_select" on public.bc_team_messages;
create policy "bc_team_messages_participant_select"
  on public.bc_team_messages for select to authenticated
  using (private.bc_team_can_read(conversation_id));

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public'
         and tablename = 'bc_team_messages') then
    alter publication supabase_realtime add table public.bc_team_messages;
  end if;
end $$;

create or replace function private.bc_team_require_staff()
returns uuid language plpgsql stable security definer
set search_path = pg_catalog, public, auth, private
as $$
begin
  if auth.uid() is null or not private.is_bc_active_staff() then
    raise exception 'Acesso restrito à equipe da BC.' using errcode = '42501';
  end if;
  return auth.uid();
end;
$$;

-- Canal geral: nasce na primeira abertura, toda a equipe ativa participa.
create or replace function private.bc_team_open_channel_impl()
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare v_uid uuid := private.bc_team_require_staff(); v_conv public.bc_team_conversations%rowtype;
begin
  select * into v_conv from public.bc_team_conversations
   where tipo = 'canal' order by created_at limit 1;
  if not found then
    insert into public.bc_team_conversations (tipo, titulo, created_by)
    values ('canal', 'Equipe BC', v_uid) returning * into v_conv;
  end if;
  insert into public.bc_team_participants (conversation_id, user_id)
  select v_conv.id, sp.user_id from public.staff_profiles sp
   where sp.active and sp.role in ('admin', 'colaborador')
  on conflict do nothing;
  return jsonb_build_object('id', v_conv.id, 'tipo', 'canal', 'titulo', v_conv.titulo);
end;
$$;

create or replace function private.bc_team_open_dm_impl(p_other_user_id uuid)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare
  v_uid uuid := private.bc_team_require_staff();
  v_key text; v_conv public.bc_team_conversations%rowtype;
begin
  if p_other_user_id is null or p_other_user_id = v_uid then
    raise exception 'Escolha outra pessoa da equipe.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.staff_profiles sp
                  where sp.user_id = p_other_user_id and sp.active
                    and sp.role in ('admin', 'colaborador')) then
    raise exception 'Pessoa da equipe não encontrada.' using errcode = 'P0002';
  end if;
  v_key := least(v_uid::text, p_other_user_id::text) || ':' ||
           greatest(v_uid::text, p_other_user_id::text);
  insert into public.bc_team_conversations (tipo, dm_key, created_by)
  values ('dm', v_key, v_uid)
  on conflict (dm_key) do update set updated_at = now()
  returning * into v_conv;
  insert into public.bc_team_participants (conversation_id, user_id)
  values (v_conv.id, v_uid), (v_conv.id, p_other_user_id)
  on conflict do nothing;
  return jsonb_build_object('id', v_conv.id, 'tipo', 'dm');
end;
$$;

create or replace function private.bc_team_list_impl()
returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, public, auth, private
as $$
declare v_uid uuid := private.bc_team_require_staff();
begin
  return coalesce((
    select jsonb_agg(item order by item.nao_lidas desc, item.last_message_at desc nulls last)
    from (
      select c.id, c.tipo, c.titulo, c.last_message_at,
        (select sp.display_name from public.bc_team_participants p2
          join public.staff_profiles sp on sp.user_id = p2.user_id
         where p2.conversation_id = c.id and p2.user_id <> v_uid
         order by sp.display_name limit 1) as outro_nome,
        (select count(*) from public.bc_team_messages m
          where m.conversation_id = c.id and m.deleted_at is null
            and m.sender_user_id <> v_uid
            and (p.last_read_at is null or m.created_at > p.last_read_at)) as nao_lidas,
        (select case when m.deleted_at is not null then 'Mensagem apagada' else left(m.corpo, 120) end
           from public.bc_team_messages m where m.conversation_id = c.id
          order by m.created_at desc limit 1) as previa
      from public.bc_team_conversations c
      join public.bc_team_participants p
        on p.conversation_id = c.id and p.user_id = v_uid
    ) item), '[]'::jsonb);
end;
$$;

create or replace function private.bc_team_send_impl(
  p_conversation_id uuid, p_corpo text, p_client_msg_id text)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare
  v_uid uuid := private.bc_team_require_staff();
  v_text text := nullif(trim(coalesce(p_corpo, '')), '');
  v_msg public.bc_team_messages%rowtype;
begin
  if v_text is null or char_length(v_text) > 4000 then
    raise exception 'Escreva uma mensagem de até 4000 caracteres.' using errcode = '22023';
  end if;
  if not private.bc_team_can_read(p_conversation_id) then
    raise exception 'Conversa interna não encontrada.' using errcode = '42501';
  end if;
  -- Anti-abuso simples: 60 mensagens/minuto por pessoa.
  if (select count(*) from public.bc_team_messages
       where sender_user_id = v_uid and created_at > now() - interval '1 minute') >= 60 then
    raise exception 'Muitas mensagens em pouco tempo. Aguarde um minuto.' using errcode = '54000';
  end if;
  select * into v_msg from public.bc_team_messages
   where sender_user_id = v_uid and client_msg_id = p_client_msg_id;
  if found then
    return jsonb_build_object('id', v_msg.id, 'duplicada', true);
  end if;
  insert into public.bc_team_messages (conversation_id, sender_user_id, corpo, client_msg_id)
  values (p_conversation_id, v_uid, v_text, p_client_msg_id) returning * into v_msg;
  update public.bc_team_conversations
     set last_message_at = v_msg.created_at, updated_at = now()
   where id = p_conversation_id;
  update public.bc_team_participants set last_read_at = v_msg.created_at
   where conversation_id = p_conversation_id and user_id = v_uid;
  return jsonb_build_object('id', v_msg.id, 'created_at', v_msg.created_at, 'duplicada', false);
end;
$$;

create or replace function private.bc_team_mark_read_impl(p_conversation_id uuid)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare v_uid uuid := private.bc_team_require_staff();
begin
  update public.bc_team_participants set last_read_at = now()
   where conversation_id = p_conversation_id and user_id = v_uid;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function private.bc_team_pin_impl(p_message_id uuid, p_pin boolean)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare v_uid uuid := private.bc_team_require_staff(); v_msg public.bc_team_messages%rowtype;
begin
  if not private.is_bc_admin() then
    raise exception 'Só a gestão fixa avisos internos.' using errcode = '42501';
  end if;
  select * into v_msg from public.bc_team_messages where id = p_message_id for update;
  if not found or v_msg.deleted_at is not null then
    raise exception 'Mensagem não encontrada.' using errcode = 'P0002';
  end if;
  update public.bc_team_messages
     set pinned_at = case when p_pin then now() else null end,
         pinned_by = case when p_pin then v_uid else null end
   where id = p_message_id;
  insert into public.audit_log (actor_user_id, action, entity_type, entity_id)
  values (v_uid, case when p_pin then 'equipe_aviso_fixado' else 'equipe_aviso_desfixado' end,
          'bc_team_messages', p_message_id);
  return jsonb_build_object('ok', true, 'fixada', p_pin);
end;
$$;

create or replace function private.bc_team_delete_impl(p_message_id uuid)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare v_uid uuid := private.bc_team_require_staff(); v_msg public.bc_team_messages%rowtype;
begin
  select * into v_msg from public.bc_team_messages where id = p_message_id for update;
  if not found then raise exception 'Mensagem não encontrada.' using errcode = 'P0002'; end if;
  if v_msg.sender_user_id <> v_uid and not private.is_bc_admin() then
    raise exception 'Somente quem enviou ou a gestão apaga a mensagem.' using errcode = '42501';
  end if;
  update public.bc_team_messages
     set corpo = '', deleted_at = now(), deleted_by = v_uid, pinned_at = null, pinned_by = null
   where id = p_message_id;
  insert into public.audit_log (actor_user_id, action, entity_type, entity_id)
  values (v_uid, 'equipe_mensagem_apagada', 'bc_team_messages', p_message_id);
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function private.bc_team_unread_total_impl()
returns integer language plpgsql stable security definer
set search_path = pg_catalog, public, auth, private
as $$
declare v_uid uuid := private.bc_team_require_staff();
begin
  return (select count(*)::integer from public.bc_team_messages m
    join public.bc_team_participants p
      on p.conversation_id = m.conversation_id and p.user_id = v_uid
   where m.deleted_at is null and m.sender_user_id <> v_uid
     and (p.last_read_at is null or m.created_at > p.last_read_at));
end;
$$;

-- Gestão: retornos de clientes que precisam de contato (só equipe).
create or replace function private.bc_team_returns_impl()
returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, public, auth, private
as $$
begin
  perform private.bc_team_require_staff();
  return coalesce((
    select jsonb_agg(item order by item.retorno_sugerido_em)
    from (
      select c.id as cliente_id, c.nome as cliente_nome, c.telefone as cliente_telefone,
             p.nome as procedimento, sp.display_name as profissional,
             r.retorno_sugerido_em,
             exists (select 1 from public.agendamentos a
                      where a.cliente_id = c.id and a.status = 'agendado'
                        and a.inicio >= now()) as ja_agendou
        from public.clinical_treatment_reports r
        join public.clinical_treatments t on t.id = r.treatment_id
        join public.clientes c on c.id = t.cliente_id
        left join public.procedimentos p on p.id = t.procedimento_id
        left join public.staff_profiles sp on sp.user_id = t.profissional_user_id
       where r.retorno_necessario and r.retorno_sugerido_em is not null
         and r.retorno_sugerido_em <= (now() at time zone 'America/Sao_Paulo')::date + 14
         and (private.is_bc_admin() or t.profissional_user_id = auth.uid())
       order by r.retorno_sugerido_em limit 50
    ) item), '[]'::jsonb);
end;
$$;

-- Push interno: reaproveita fila/aparelhos do chat com clientes.
alter table private.bc_chat_push_deliveries
  add column if not exists team_message_id uuid
    references public.bc_team_messages(id) on delete cascade,
  add column if not exists team_conversation_id uuid
    references public.bc_team_conversations(id) on delete cascade;
alter table private.bc_chat_push_deliveries
  drop constraint if exists bc_chat_push_deliveries_kind_check;
alter table private.bc_chat_push_deliveries
  add constraint bc_chat_push_deliveries_kind_check
  check (kind in ('mensagem', 'teste', 'equipe'));
create unique index if not exists bc_chat_push_deliveries_team_subscription_unico
  on private.bc_chat_push_deliveries (team_message_id, subscription_id)
  where team_message_id is not null and subscription_id is not null;

create or replace function private.bc_team_push_enqueue()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
begin
  insert into private.bc_chat_push_deliveries
    (team_message_id, team_conversation_id, recipient_user_id, subscription_id, kind)
  select new.id, new.conversation_id, s.user_id, s.id, 'equipe'
    from private.bc_return_push_subscriptions s
    join public.bc_team_participants p
      on p.conversation_id = new.conversation_id and p.user_id = s.user_id
    join public.staff_profiles sp
      on sp.user_id = s.user_id and sp.active and sp.role in ('admin', 'colaborador')
   where s.active and s.user_id <> new.sender_user_id
     and not exists (
       select 1 from private.bc_chat_push_deliveries d
        where d.subscription_id = s.id and d.team_conversation_id = new.conversation_id
          and d.kind = 'equipe' and d.status in ('pendente', 'processando'))
  on conflict do nothing;
  return new;
end;
$$;
revoke all on function private.bc_team_push_enqueue() from public, anon, authenticated;
drop trigger if exists bc_team_messages_push_enqueue on public.bc_team_messages;
create trigger bc_team_messages_push_enqueue
  after insert on public.bc_team_messages
  for each row execute function private.bc_team_push_enqueue();

-- Área da cliente ampliada: retornos, orientações e Pontos neutro.
create or replace function private.bc_area_profile_impl()
returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, public, auth, private
as $$
declare
  v_cliente_id uuid := private.bc_area_cliente_id();
  v_cliente public.clientes%rowtype;
  v_pontos_ativo boolean := false;
begin
  if v_cliente_id is null then
    raise exception 'Cadastro ainda não vinculado.' using errcode = '42501';
  end if;
  select * into v_cliente from public.clientes where id = v_cliente_id;
  begin
    select coalesce(s.automatic_enabled, false) into v_pontos_ativo
      from private.bc_para_voce_program_settings s where s.singleton;
  exception when undefined_table then v_pontos_ativo := false;
  end;
  return jsonb_build_object(
    'nome', v_cliente.nome, 'telefone', v_cliente.telefone, 'email', v_cliente.email,
    'proximos', coalesce((
      select jsonb_agg(item order by item.inicio) from (
        select a.id, a.inicio, a.fim, a.status, p.nome as procedimento,
               sp.display_name as profissional
          from public.agendamentos a
          left join public.procedimentos p on p.id = a.procedimento_id
          left join public.staff_profiles sp on sp.user_id = a.colaboradora_user_id
         where a.cliente_id = v_cliente_id and a.inicio >= now() and a.status = 'agendado'
         order by a.inicio limit 20) item), '[]'::jsonb),
    'historico', coalesce((
      select jsonb_agg(item order by item.inicio desc) from (
        select a.inicio, a.status, p.nome as procedimento
          from public.agendamentos a
          left join public.procedimentos p on p.id = a.procedimento_id
         where a.cliente_id = v_cliente_id
           and (a.inicio < now() or a.status <> 'agendado')
         order by a.inicio desc limit 20) item), '[]'::jsonb),
    'retornos', coalesce((
      select jsonb_agg(item order by item.retorno_sugerido_em) from (
        select r.retorno_sugerido_em, p.nome as procedimento,
               sp.display_name as profissional,
               exists (select 1 from public.agendamentos a
                        where a.cliente_id = v_cliente_id and a.status = 'agendado'
                          and a.inicio >= now()) as ja_agendou
          from public.clinical_treatment_reports r
          join public.clinical_treatments t on t.id = r.treatment_id
          left join public.procedimentos p on p.id = t.procedimento_id
          left join public.staff_profiles sp on sp.user_id = t.profissional_user_id
         where t.cliente_id = v_cliente_id and r.retorno_necessario
           and r.retorno_sugerido_em is not null
           and r.retorno_sugerido_em >= (now() at time zone 'America/Sao_Paulo')::date - 30
         order by r.retorno_sugerido_em limit 10) item), '[]'::jsonb),
    'orientacoes', coalesce((
      select jsonb_agg(item order by item.data desc) from (
        select t.treatment_date as data, p.nome as procedimento, r.orientacoes
          from public.clinical_treatment_reports r
          join public.clinical_treatments t on t.id = r.treatment_id
          left join public.procedimentos p on p.id = t.procedimento_id
         where t.cliente_id = v_cliente_id
           and nullif(trim(r.orientacoes), '') is not null
         order by t.treatment_date desc limit 5) item), '[]'::jsonb),
    'pontos', jsonb_build_object('status',
      case when v_pontos_ativo then 'ativo' else 'em_preparacao' end)
  );
end;
$$;

-- Wrappers públicos security invoker (padrão da casa).
create or replace function public.bc_team_open_channel()
returns jsonb language sql security invoker set search_path = ''
as $$ select private.bc_team_open_channel_impl(); $$;
create or replace function public.bc_team_open_dm(p_other_user_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.bc_team_open_dm_impl($1); $$;
create or replace function public.bc_team_list()
returns jsonb language sql security invoker set search_path = ''
as $$ select private.bc_team_list_impl(); $$;
create or replace function public.bc_team_send(p_conversation_id uuid, p_corpo text, p_client_msg_id text)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.bc_team_send_impl($1, $2, $3); $$;
create or replace function public.bc_team_mark_read(p_conversation_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.bc_team_mark_read_impl($1); $$;
create or replace function public.bc_team_pin(p_message_id uuid, p_pin boolean)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.bc_team_pin_impl($1, $2); $$;
create or replace function public.bc_team_delete_message(p_message_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.bc_team_delete_impl($1); $$;
create or replace function public.bc_team_unread_total()
returns integer language sql security invoker set search_path = ''
as $$ select private.bc_team_unread_total_impl(); $$;
create or replace function public.bc_team_returns()
returns jsonb language sql security invoker set search_path = ''
as $$ select private.bc_team_returns_impl(); $$;

revoke all on function
  private.bc_team_require_staff(), private.bc_team_open_channel_impl(),
  private.bc_team_open_dm_impl(uuid), private.bc_team_list_impl(),
  private.bc_team_send_impl(uuid, text, text), private.bc_team_mark_read_impl(uuid),
  private.bc_team_pin_impl(uuid, boolean), private.bc_team_delete_impl(uuid),
  private.bc_team_unread_total_impl(), private.bc_team_returns_impl(),
  public.bc_team_open_channel(), public.bc_team_open_dm(uuid),
  public.bc_team_list(), public.bc_team_send(uuid, text, text),
  public.bc_team_mark_read(uuid), public.bc_team_pin(uuid, boolean),
  public.bc_team_delete_message(uuid), public.bc_team_unread_total(),
  public.bc_team_returns()
from public, anon;
grant execute on function
  private.bc_team_require_staff(), private.bc_team_open_channel_impl(),
  private.bc_team_open_dm_impl(uuid), private.bc_team_list_impl(),
  private.bc_team_send_impl(uuid, text, text), private.bc_team_mark_read_impl(uuid),
  private.bc_team_pin_impl(uuid, boolean), private.bc_team_delete_impl(uuid),
  private.bc_team_unread_total_impl(), private.bc_team_returns_impl(),
  public.bc_team_open_channel(), public.bc_team_open_dm(uuid),
  public.bc_team_list(), public.bc_team_send(uuid, text, text),
  public.bc_team_mark_read(uuid), public.bc_team_pin(uuid, boolean),
  public.bc_team_delete_message(uuid), public.bc_team_unread_total(),
  public.bc_team_returns()
to authenticated;

-- Claim/revalidação passam a aceitar aviso interno da equipe.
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
       and (d.kind in ('teste','equipe') or c.status <> 'encerrada')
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
               nullif(split_part(trim(coalesce(cl.nome, '')), ' ', 1), ''),
             'equipe_primeiro_nome',
               nullif(split_part(trim(coalesce(tmsp.display_name, '')), ' ', 1), ''),
             'team_conversation_id', d.team_conversation_id
           )
      into v_job
      from private.bc_chat_push_deliveries d
      join private.bc_return_push_subscriptions s on s.id = d.subscription_id
      left join public.bc_chat_conversations c on c.id = d.conversation_id
      left join public.clientes cl on cl.id = c.cliente_id
      left join public.bc_team_messages tm on tm.id = d.team_message_id
      left join public.staff_profiles tmsp on tmsp.user_id = tm.sender_user_id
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
       and (d.kind in ('teste','equipe') or c.status <> 'encerrada')
  );
end;
$$;
create or replace function public.bc_area_profile()
returns jsonb language sql security invoker set search_path = ''
as $$ select private.bc_area_profile_impl(); $$;
revoke all on function public.bc_area_profile() from public, anon;
grant execute on function public.bc_area_profile() to authenticated;
