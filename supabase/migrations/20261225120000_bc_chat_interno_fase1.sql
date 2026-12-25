-- BC Chat interno (fase 1) — conversas cliente <-> equipe dentro do site/PWA.
-- Migration aditiva e inerte até ser aplicada manualmente após homologação.
-- Não depende do WhatsApp/Meta. A ponte externa entra depois como origem
-- 'whatsapp' na mesma conversa, sem mudar estas tabelas.
--
-- Dependência conhecida: o login da cliente vinculado ao cadastro é a área
-- da cliente do PR #89 (homologação separada). Aqui fica apenas o vínculo
-- mínimo bc_client_auth_links + reivindicação confirmada por e-mail do
-- cadastro e telefone; sem e-mail no cadastro, o vínculo nasce 'pendente'
-- e só a admin aprova. Nada aqui assume o #89 mergeado.

create schema if not exists private;

-- Vínculo mínimo auth.users <-> clientes (não duplica a área da cliente).
create table if not exists public.bc_client_auth_links (
  user_id uuid primary key references auth.users(id) on delete cascade,
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  status text not null default 'pendente' check (status in ('pendente', 'confirmado', 'revogado')),
  metodo text check (metodo in ('email_telefone', 'aprovacao_admin')),
  requested_at timestamptz not null default now(),
  confirmed_at timestamptz,
  confirmed_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Um vínculo ativo por cliente; revogado não bloqueia a cliente legítima
-- de reivindicar o próprio cadastro depois.
create unique index if not exists bc_client_auth_links_cliente_ativo_unico
  on public.bc_client_auth_links (cliente_id)
  where status in ('pendente', 'confirmado');
create index if not exists bc_client_auth_links_confirmed_by_idx
  on public.bc_client_auth_links (confirmed_by);

create table if not exists public.bc_chat_conversations (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  assigned_staff_user_id uuid references auth.users(id) on delete set null,
  status text not null default 'aberta' check (status in ('aberta', 'aguardando', 'encerrada')),
  origem text not null default 'site' check (origem in ('site', 'whatsapp')),
  last_message_at timestamptz,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Uma conversa ativa por cliente e origem; encerrada pode reabrir outra.
create unique index if not exists bc_chat_conversations_ativa_unica
  on public.bc_chat_conversations (cliente_id, origem)
  where status <> 'encerrada';
create index if not exists bc_chat_conversations_assigned_idx
  on public.bc_chat_conversations (assigned_staff_user_id, status, last_message_at desc);
create index if not exists bc_chat_conversations_created_by_idx
  on public.bc_chat_conversations (created_by);

create table if not exists public.bc_chat_participants (
  conversation_id uuid not null references public.bc_chat_conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  papel text not null check (papel in ('cliente', 'colaboradora', 'gestora')),
  last_read_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

create index if not exists bc_chat_participants_user_idx
  on public.bc_chat_participants (user_id, conversation_id);

create table if not exists public.bc_chat_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.bc_chat_conversations(id) on delete cascade,
  sender_user_id uuid not null references auth.users(id) on delete cascade,
  corpo text not null default '' check (char_length(corpo) <= 4000),
  client_msg_id text not null check (char_length(client_msg_id) between 8 and 80),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid references auth.users(id),
  unique (sender_user_id, client_msg_id)
);

create index if not exists bc_chat_messages_conversation_idx
  on public.bc_chat_messages (conversation_id, created_at);
create index if not exists bc_chat_messages_deleted_by_idx
  on public.bc_chat_messages (deleted_by);

-- Fila de push (fase 2 liga o worker; aqui só o desenho consistente com
-- private.bc_return_push_deliveries). Payload nunca leva conteúdo da mensagem.
create table if not exists private.bc_chat_push_deliveries (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.bc_chat_messages(id) on delete cascade,
  recipient_user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pendente' check (status in ('pendente', 'enviada', 'falhou', 'cancelada')),
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (message_id, recipient_user_id)
);
create index if not exists bc_chat_push_deliveries_recipient_idx
  on private.bc_chat_push_deliveries (recipient_user_id);

alter table public.bc_client_auth_links enable row level security;
alter table public.bc_chat_conversations enable row level security;
alter table public.bc_chat_participants enable row level security;
alter table public.bc_chat_messages enable row level security;
alter table private.bc_chat_push_deliveries enable row level security;

revoke all on public.bc_client_auth_links, public.bc_chat_conversations,
  public.bc_chat_participants, public.bc_chat_messages from public, anon, authenticated;
revoke all on private.bc_chat_push_deliveries from public, anon, authenticated;
grant select on public.bc_client_auth_links, public.bc_chat_conversations,
  public.bc_chat_participants, public.bc_chat_messages to authenticated;
-- Contrato da migration de grants explícitos (#105): tabela pública nova
-- declara o DML do service_role na própria criação (BYPASSRLS não concede
-- privilégio de tabela). A fila privada de push é só do servidor (fase 2).
grant select, insert, update, delete on public.bc_client_auth_links,
  public.bc_chat_conversations, public.bc_chat_participants,
  public.bc_chat_messages to service_role;
grant select, insert, update, delete on private.bc_chat_push_deliveries
  to service_role;

-- Helpers de acesso (security definer evita recursão de RLS entre tabelas).
create or replace function private.bc_chat_linked_cliente_id()
returns uuid
language sql stable security definer
set search_path = pg_catalog, public, auth, private
as $$
  select l.cliente_id
    from public.bc_client_auth_links l
   where l.user_id = auth.uid() and l.status = 'confirmado';
$$;

create or replace function private.bc_chat_can_read(p_conversation_id uuid)
returns boolean
language sql stable security definer
set search_path = pg_catalog, public, auth, private
as $$
  select private.is_bc_admin()
      or exists (
           select 1 from public.bc_chat_participants p
            where p.conversation_id = p_conversation_id
              and p.user_id = auth.uid()
         );
$$;

revoke all on function private.bc_chat_linked_cliente_id() from public, anon;
revoke all on function private.bc_chat_can_read(uuid) from public, anon;
grant execute on function private.bc_chat_linked_cliente_id() to authenticated;
grant execute on function private.bc_chat_can_read(uuid) to authenticated;

drop policy if exists "bc_client_auth_links_self_or_admin_select" on public.bc_client_auth_links;
create policy "bc_client_auth_links_self_or_admin_select"
  on public.bc_client_auth_links for select to authenticated
  using (user_id = (select auth.uid()) or private.is_bc_admin());

drop policy if exists "bc_chat_conversations_participant_select" on public.bc_chat_conversations;
create policy "bc_chat_conversations_participant_select"
  on public.bc_chat_conversations for select to authenticated
  using (private.bc_chat_can_read(id));

drop policy if exists "bc_chat_participants_participant_select" on public.bc_chat_participants;
create policy "bc_chat_participants_participant_select"
  on public.bc_chat_participants for select to authenticated
  using (private.bc_chat_can_read(conversation_id));

drop policy if exists "bc_chat_messages_participant_select" on public.bc_chat_messages;
create policy "bc_chat_messages_participant_select"
  on public.bc_chat_messages for select to authenticated
  using (private.bc_chat_can_read(conversation_id));

-- Realtime: RLS select acima é quem filtra o que cada um recebe.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public' and tablename = 'bc_chat_messages'
     ) then
    alter publication supabase_realtime add table public.bc_chat_messages;
  end if;
end $$;

-- Normalização de telefone para comparação (só dígitos, sem DDI 55).
create or replace function private.bc_chat_phone_digits(p_value text)
returns text
language sql immutable
set search_path = pg_catalog
as $$
  select case
           when length(d) > 11 and left(d, 2) = '55' then substr(d, 3)
           else d
         end
    from (select regexp_replace(coalesce(p_value, ''), '\D', '', 'g') as d) s;
$$;

revoke all on function private.bc_chat_phone_digits(text) from public, anon, authenticated;

-- Reivindicação de vínculo: confirma sozinha só quando o e-mail autenticado
-- é o e-mail do cadastro E o telefone informado bate com o cadastro.
-- Sem isso nasce 'pendente' para aprovação da admin. Nunca revela se um
-- telefone/e-mail existe: a resposta é sempre o status do próprio vínculo.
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
  -- Telefone repetido em mais de um cadastro: não adivinha, fica pendente
  -- sem vínculo até a equipe resolver o cadastro.
  if (select count(*) from public.clientes c
       where private.bc_chat_phone_digits(c.telefone) = private.bc_chat_phone_digits(p_telefone)) > 1 then
    return jsonb_build_object('status', 'pendente_equipe');
  end if;
  if exists (select 1 from public.bc_client_auth_links l
              where l.cliente_id = v_cliente.id and l.user_id <> v_uid
                and l.status in ('pendente', 'confirmado')) then
    return jsonb_build_object('status', 'pendente_equipe');
  end if;

  v_confirmed := v_email <> '' and lower(trim(coalesce(v_cliente.email, ''))) = v_email;

  insert into public.bc_client_auth_links as l
    (user_id, cliente_id, status, metodo, confirmed_at, updated_at)
  values (
    v_uid, v_cliente.id,
    case when v_confirmed then 'confirmado' else 'pendente' end,
    case when v_confirmed then 'email_telefone' else null end,
    case when v_confirmed then now() else null end,
    now()
  )
  on conflict (user_id) do update
    set cliente_id = excluded.cliente_id,
        status = excluded.status,
        metodo = excluded.metodo,
        confirmed_at = excluded.confirmed_at,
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
  update public.bc_client_auth_links
     set status = case when p_confirm then 'confirmado' else 'revogado' end,
         metodo = case when p_confirm then 'aprovacao_admin' else metodo end,
         confirmed_at = case when p_confirm then now() else confirmed_at end,
         confirmed_by = auth.uid(),
         updated_at = now()
   where user_id = p_user_id
  returning * into v_link;
  if not found then raise exception 'Vínculo não encontrado.' using errcode = 'P0002'; end if;
  insert into public.audit_log (actor_user_id, action, entity_type, entity_id, new_data)
  values (auth.uid(), case when p_confirm then 'chat_link_confirmado' else 'chat_link_revogado' end,
          'bc_client_auth_links', v_link.cliente_id,
          jsonb_build_object('user_id', v_link.user_id, 'status', v_link.status));
  return jsonb_build_object('status', v_link.status, 'cliente_id', v_link.cliente_id);
end;
$$;

-- Abre (ou reaproveita) a conversa ativa da cliente. Equipe abre para
-- qualquer cliente; cliente vinculada abre só a própria.
create or replace function private.bc_chat_open_conversation_impl(
  p_cliente_id uuid default null,
  p_assigned_staff_user_id uuid default null
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare
  v_uid uuid := auth.uid();
  v_cliente_id uuid := p_cliente_id;
  v_conv public.bc_chat_conversations%rowtype;
  v_assigned uuid := p_assigned_staff_user_id;
begin
  if v_uid is null then raise exception 'Sessão necessária.' using errcode = '42501'; end if;

  if private.is_bc_active_staff() then
    if v_cliente_id is null then raise exception 'Informe a cliente.' using errcode = '22023'; end if;
  else
    v_cliente_id := private.bc_chat_linked_cliente_id();
    if v_cliente_id is null then
      raise exception 'Conta ainda não vinculada a um cadastro de cliente.' using errcode = '42501';
    end if;
    if p_cliente_id is not null and p_cliente_id <> v_cliente_id then
      raise exception 'Cliente só abre a própria conversa.' using errcode = '42501';
    end if;
    v_assigned := null; -- cliente não escolhe responsável
  end if;

  if not exists (select 1 from public.clientes c where c.id = v_cliente_id) then
    raise exception 'Cliente não encontrada.' using errcode = 'P0002';
  end if;
  if v_assigned is not null and not exists (
    select 1 from public.staff_profiles sp
     where sp.user_id = v_assigned and sp.active and sp.role in ('admin', 'colaborador')
  ) then
    raise exception 'Responsável inválida.' using errcode = '22023';
  end if;

  select * into v_conv from public.bc_chat_conversations
   where cliente_id = v_cliente_id and origem = 'site' and status <> 'encerrada';
  if not found then
    insert into public.bc_chat_conversations (cliente_id, assigned_staff_user_id, created_by)
    values (v_cliente_id, v_assigned, v_uid)
    returning * into v_conv;
  elsif v_assigned is not null and private.is_bc_admin() then
    update public.bc_chat_conversations
       set assigned_staff_user_id = v_assigned, updated_at = now()
     where id = v_conv.id returning * into v_conv;
  end if;

  -- Participantes: cliente vinculada, responsável e gestoras (admins).
  insert into public.bc_chat_participants (conversation_id, user_id, papel)
  select v_conv.id, l.user_id, 'cliente'
    from public.bc_client_auth_links l
   where l.cliente_id = v_cliente_id and l.status = 'confirmado'
  on conflict do nothing;
  if v_conv.assigned_staff_user_id is not null then
    insert into public.bc_chat_participants (conversation_id, user_id, papel)
    values (v_conv.id, v_conv.assigned_staff_user_id, 'colaboradora')
    on conflict do nothing;
  end if;
  insert into public.bc_chat_participants (conversation_id, user_id, papel)
  select v_conv.id, sp.user_id, 'gestora'
    from public.staff_profiles sp
   where sp.active and sp.role = 'admin'
  on conflict do nothing;

  return jsonb_build_object('id', v_conv.id, 'cliente_id', v_conv.cliente_id,
    'assigned_staff_user_id', v_conv.assigned_staff_user_id, 'status', v_conv.status);
end;
$$;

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

create or replace function private.bc_chat_mark_read_impl(p_conversation_id uuid)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
begin
  if auth.uid() is null then raise exception 'Sessão necessária.' using errcode = '42501'; end if;
  update public.bc_chat_participants
     set last_read_at = now()
   where conversation_id = p_conversation_id and user_id = auth.uid();
  if not found then raise exception 'Conversa não encontrada.' using errcode = 'P0002'; end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function private.bc_chat_reassign_impl(
  p_conversation_id uuid,
  p_assigned_staff_user_id uuid
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare v_old uuid;
begin
  if not private.is_bc_admin() then
    raise exception 'Somente a administração redistribui conversas.' using errcode = '42501';
  end if;
  if p_assigned_staff_user_id is not null and not exists (
    select 1 from public.staff_profiles sp
     where sp.user_id = p_assigned_staff_user_id and sp.active
       and sp.role in ('admin', 'colaborador')
  ) then
    raise exception 'Responsável inválida.' using errcode = '22023';
  end if;
  select assigned_staff_user_id into v_old
    from public.bc_chat_conversations where id = p_conversation_id for update;
  if not found then raise exception 'Conversa não encontrada.' using errcode = 'P0002'; end if;

  update public.bc_chat_conversations
     set assigned_staff_user_id = p_assigned_staff_user_id, updated_at = now()
   where id = p_conversation_id;
  if p_assigned_staff_user_id is not null then
    insert into public.bc_chat_participants (conversation_id, user_id, papel)
    values (p_conversation_id, p_assigned_staff_user_id, 'colaboradora')
    on conflict do nothing;
  end if;
  insert into public.audit_log (actor_user_id, action, entity_type, entity_id, old_data, new_data)
  values (auth.uid(), 'chat_reatribuida', 'bc_chat_conversations', p_conversation_id,
          jsonb_build_object('assigned_staff_user_id', v_old),
          jsonb_build_object('assigned_staff_user_id', p_assigned_staff_user_id));
  return jsonb_build_object('ok', true, 'assigned_staff_user_id', p_assigned_staff_user_id);
end;
$$;

create or replace function private.bc_chat_close_impl(p_conversation_id uuid)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare v_conv public.bc_chat_conversations%rowtype;
begin
  select * into v_conv from public.bc_chat_conversations where id = p_conversation_id for update;
  if not found then raise exception 'Conversa não encontrada.' using errcode = 'P0002'; end if;
  if not (private.is_bc_admin() or v_conv.assigned_staff_user_id = auth.uid()) then
    raise exception 'Somente a responsável ou a administração encerra a conversa.' using errcode = '42501';
  end if;
  update public.bc_chat_conversations
     set status = 'encerrada', updated_at = now() where id = p_conversation_id;
  insert into public.audit_log (actor_user_id, action, entity_type, entity_id, new_data)
  values (auth.uid(), 'chat_encerrada', 'bc_chat_conversations', p_conversation_id,
          jsonb_build_object('status', 'encerrada'));
  return jsonb_build_object('ok', true, 'status', 'encerrada');
end;
$$;

-- Soft delete: apaga o corpo (LGPD) e mantém o registro de que houve mensagem.
create or replace function private.bc_chat_delete_message_impl(p_message_id uuid)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, auth, private
as $$
declare v_msg public.bc_chat_messages%rowtype;
begin
  select * into v_msg from public.bc_chat_messages where id = p_message_id for update;
  if not found then raise exception 'Mensagem não encontrada.' using errcode = 'P0002'; end if;
  if not (private.is_bc_admin() or v_msg.sender_user_id = auth.uid()) then
    raise exception 'Somente quem enviou ou a administração apaga a mensagem.' using errcode = '42501';
  end if;
  if v_msg.deleted_at is null then
    update public.bc_chat_messages
       set corpo = '', deleted_at = now(), deleted_by = auth.uid()
     where id = p_message_id;
    insert into public.audit_log (actor_user_id, action, entity_type, entity_id, new_data)
    values (auth.uid(), 'chat_mensagem_apagada', 'bc_chat_messages', p_message_id,
            jsonb_build_object('conversation_id', v_msg.conversation_id));
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Lista para a tela (nome da cliente só para quem já pode ler a conversa).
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
      ) s
  ), '[]'::jsonb);
end;
$$;

create or replace function private.bc_chat_unread_total_impl()
returns integer
language sql stable security definer
set search_path = pg_catalog, public, auth, private
as $$
  select count(*)::integer
    from public.bc_chat_messages m
    join public.bc_chat_participants p
      on p.conversation_id = m.conversation_id and p.user_id = auth.uid()
   where m.sender_user_id <> auth.uid()
     and m.deleted_at is null
     and m.created_at > coalesce(p.last_read_at, '-infinity'::timestamptz);
$$;

-- Wrappers públicos security invoker (padrão da casa).
create or replace function public.bc_chat_claim_client_link(p_telefone text)
returns jsonb language sql security invoker
set search_path = pg_catalog, public, auth, private
as $$ select private.bc_chat_claim_client_link_impl(p_telefone); $$;

create or replace function public.bc_chat_approve_client_link(p_user_id uuid, p_confirm boolean)
returns jsonb language sql security invoker
set search_path = pg_catalog, public, auth, private
as $$ select private.bc_chat_approve_client_link_impl(p_user_id, p_confirm); $$;

create or replace function public.bc_chat_open_conversation(
  p_cliente_id uuid default null, p_assigned_staff_user_id uuid default null)
returns jsonb language sql security invoker
set search_path = pg_catalog, public, auth, private
as $$ select private.bc_chat_open_conversation_impl(p_cliente_id, p_assigned_staff_user_id); $$;

create or replace function public.bc_chat_send_message(
  p_conversation_id uuid, p_corpo text, p_client_msg_id text)
returns jsonb language sql security invoker
set search_path = pg_catalog, public, auth, private
as $$ select private.bc_chat_send_message_impl(p_conversation_id, p_corpo, p_client_msg_id); $$;

create or replace function public.bc_chat_mark_read(p_conversation_id uuid)
returns jsonb language sql security invoker
set search_path = pg_catalog, public, auth, private
as $$ select private.bc_chat_mark_read_impl(p_conversation_id); $$;

create or replace function public.bc_chat_reassign(
  p_conversation_id uuid, p_assigned_staff_user_id uuid)
returns jsonb language sql security invoker
set search_path = pg_catalog, public, auth, private
as $$ select private.bc_chat_reassign_impl(p_conversation_id, p_assigned_staff_user_id); $$;

create or replace function public.bc_chat_close(p_conversation_id uuid)
returns jsonb language sql security invoker
set search_path = pg_catalog, public, auth, private
as $$ select private.bc_chat_close_impl(p_conversation_id); $$;

create or replace function public.bc_chat_delete_message(p_message_id uuid)
returns jsonb language sql security invoker
set search_path = pg_catalog, public, auth, private
as $$ select private.bc_chat_delete_message_impl(p_message_id); $$;

create or replace function public.bc_chat_list_conversations()
returns jsonb language sql security invoker
set search_path = pg_catalog, public, auth, private
as $$ select private.bc_chat_list_conversations_impl(); $$;

create or replace function public.bc_chat_unread_total()
returns integer language sql security invoker
set search_path = pg_catalog, public, auth, private
as $$ select private.bc_chat_unread_total_impl(); $$;

revoke all on function
  private.bc_chat_claim_client_link_impl(text),
  private.bc_chat_approve_client_link_impl(uuid, boolean),
  private.bc_chat_open_conversation_impl(uuid, uuid),
  private.bc_chat_send_message_impl(uuid, text, text),
  private.bc_chat_mark_read_impl(uuid),
  private.bc_chat_reassign_impl(uuid, uuid),
  private.bc_chat_close_impl(uuid),
  private.bc_chat_delete_message_impl(uuid),
  private.bc_chat_list_conversations_impl(),
  private.bc_chat_unread_total_impl()
from public, anon;
grant execute on function
  private.bc_chat_claim_client_link_impl(text),
  private.bc_chat_approve_client_link_impl(uuid, boolean),
  private.bc_chat_open_conversation_impl(uuid, uuid),
  private.bc_chat_send_message_impl(uuid, text, text),
  private.bc_chat_mark_read_impl(uuid),
  private.bc_chat_reassign_impl(uuid, uuid),
  private.bc_chat_close_impl(uuid),
  private.bc_chat_delete_message_impl(uuid),
  private.bc_chat_list_conversations_impl(),
  private.bc_chat_unread_total_impl()
to authenticated;

revoke all on function
  public.bc_chat_claim_client_link(text),
  public.bc_chat_approve_client_link(uuid, boolean),
  public.bc_chat_open_conversation(uuid, uuid),
  public.bc_chat_send_message(uuid, text, text),
  public.bc_chat_mark_read(uuid),
  public.bc_chat_reassign(uuid, uuid),
  public.bc_chat_close(uuid),
  public.bc_chat_delete_message(uuid),
  public.bc_chat_list_conversations(),
  public.bc_chat_unread_total()
from public, anon;
grant execute on function
  public.bc_chat_claim_client_link(text),
  public.bc_chat_approve_client_link(uuid, boolean),
  public.bc_chat_open_conversation(uuid, uuid),
  public.bc_chat_send_message(uuid, text, text),
  public.bc_chat_mark_read(uuid),
  public.bc_chat_reassign(uuid, uuid),
  public.bc_chat_close(uuid),
  public.bc_chat_delete_message(uuid),
  public.bc_chat_list_conversations(),
  public.bc_chat_unread_total()
to authenticated;
