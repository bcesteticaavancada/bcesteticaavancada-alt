-- Piloto da conversa de cadastro. A matrícula existente e sua auditoria continuam em clientes.
begin;

create function private.bc_maya_phone(value text) returns text
language sql immutable strict set search_path = '' as $$
  with digits as (select regexp_replace(value, '[^0-9]', '', 'g') as raw),
  local_number as (select regexp_replace(raw, '^55([0-9]{10,11})$', '\1') as n from digits)
  select case when n ~ '^[1-9]{2}(9[0-9]{8}|[2-5][0-9]{7})$' then '55' || n end from local_number;
$$;
create function private.bc_maya_name(value text) returns text
language sql immutable strict set search_path = '' as $$
  select translate(lower(regexp_replace(btrim(normalize(value)), '[[:space:]]+', ' ', 'g')),
                   'áàâãäéèêëíìîïóòôõöúùûüçñýÿ', 'aaaaaeeeeiiiiooooouuuucnyy');
$$;

create index bc_maya_client_phone_idx on public.clientes (private.bc_maya_phone(telefone));
create index bc_maya_client_name_idx on public.clientes (private.bc_maya_name(nome));

create table private.bc_maya_registration (
  actor uuid not null references public.staff_profiles(user_id) on delete cascade,
  request_id uuid not null,
  fingerprint bytea not null,
  ticket uuid not null default gen_random_uuid(),
  expires_at timestamptz not null default clock_timestamp() + interval '5 minutes',
  matched_id uuid,
  saved_id uuid,
  primary key (actor,request_id)
);
alter table private.bc_maya_registration enable row level security;
revoke all on private.bc_maya_registration from public, anon, authenticated;

create function private.bc_maya_cadastro_impl(
  p_action text, p_key uuid, p_name text, p_phone text, p_other boolean, p_ticket uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := auth.uid();
  n text := regexp_replace(btrim(normalize(p_name)), '[[:space:]]+', ' ', 'g');
  ph text := private.bc_maya_phone(p_phone);
  signature bytea;
  attempt private.bc_maya_registration%rowtype;
  customer public.clientes%rowtype;
  match_ids uuid[];
  match_type text;
begin
  if actor_id is null or not exists (
    select 1 from public.staff_profiles where user_id = actor_id and active and role in ('admin','colaborador','admin_criacao')
  ) then raise exception 'Sessão de equipe necessária.' using errcode = '42501'; end if;
  if p_key is null or p_action is null or p_action not in ('prepare','confirm','renew','open') then
    raise exception 'Pedido inválido.' using errcode = '22023';
  end if;

  if p_action = 'open' then
    select * into attempt from private.bc_maya_registration where actor = actor_id and request_id = p_key;
    if attempt.saved_id is null and attempt.expires_at < clock_timestamp() - interval '1 day' then
      return jsonb_build_object('state','unavailable');
    end if;
    select * into customer from public.clientes where id = coalesce(attempt.saved_id,attempt.matched_id) and ativo;
    if not found then return jsonb_build_object('state','unavailable'); end if;
    return jsonb_build_object('state','record','id',customer.id,'name',customer.nome,'phone',customer.telefone);
  end if;

  if n is null or length(n) not between 2 and 120 or n !~ '^[[:alpha:]]+([ ''’-][[:alpha:]]+)*$'
     or p_phone is null or length(p_phone)>32 or p_phone !~ '^[+0-9().[:space:]-]+$' or ph is null or p_other is null then
    raise exception 'Confira o nome e o WhatsApp com DDD.' using errcode = '22023';
  end if;
  signature := sha256(convert_to(jsonb_build_array(n, ph, p_other)::text, 'UTF8'));
  if p_action = 'prepare' then
    delete from private.bc_maya_registration where actor = actor_id and saved_id is null
      and expires_at < clock_timestamp() - interval '1 day';
    insert into private.bc_maya_registration (actor,request_id,fingerprint)
      values (actor_id,p_key,signature) on conflict do nothing;
  end if;
  select * into attempt from private.bc_maya_registration where actor = actor_id and request_id = p_key for update;
  if not found then return jsonb_build_object('state','unknown'); end if;
  if attempt.fingerprint <> signature then raise exception 'Este pedido já tem outros dados.' using errcode = '22023'; end if;
  if attempt.saved_id is not null then return jsonb_build_object('state','saved','id',attempt.saved_id); end if;

  if p_action = 'renew' then
    if p_ticket is distinct from attempt.ticket then return jsonb_build_object('state','stale'); end if;
    update private.bc_maya_registration set expires_at = clock_timestamp() + interval '5 minutes', ticket = gen_random_uuid()
      where actor = actor_id and request_id = p_key returning * into attempt;
  elsif p_action = 'confirm' and p_ticket is distinct from attempt.ticket then
    return jsonb_build_object('state','stale');
  end if;

  -- Serializar por nome, depois por telefone, inclusive entre operadores e chaves diferentes.
  -- Os dois espaços de bloqueio evitam inverter a ordem entre nome e telefone.
  perform pg_advisory_xact_lock(1101, hashtext(private.bc_maya_name(n)));
  perform pg_advisory_xact_lock(1102, hashtext(ph));
  select array_agg(c.id order by c.id) into match_ids from (
    select id from public.clientes where private.bc_maya_phone(telefone) = ph limit 2
  ) c;
  match_type := 'phone';
  if match_ids is null and not p_other then
    select array_agg(c.id order by c.id) into match_ids from (
      select id from public.clientes where private.bc_maya_name(nome) = private.bc_maya_name(n) limit 2
    ) c;
    match_type := 'name';
  end if;
  if cardinality(match_ids) > 1 then
    update private.bc_maya_registration set matched_id = null where actor = actor_id and request_id = p_key;
    return jsonb_build_object('state','ambiguous','match',match_type);
  end if;
  if match_ids is not null then
    select * into customer from public.clientes where id = match_ids[1];
    if not customer.ativo then return jsonb_build_object('state','archived','match',match_type); end if;
    update private.bc_maya_registration set matched_id = customer.id where actor = actor_id and request_id = p_key;
    return jsonb_build_object('state','existing','match',match_type,'id',customer.id,'name',customer.nome,'phone',customer.telefone);
  end if;
  update private.bc_maya_registration set matched_id = null where actor = actor_id and request_id = p_key;
  if attempt.expires_at <= clock_timestamp() then
    return jsonb_build_object('state','expired','ticket',attempt.ticket);
  end if;
  if p_action <> 'confirm' then
    return jsonb_build_object('state','ready','ticket',attempt.ticket);
  end if;
  -- A exceção estreita para Fernando permite apenas o cadastro mínimo, sem ampliar leitura ou edição de prontuários.
  if private.is_bc_active_staff() then
    customer.id := private.bc_cliente_create_v2_impl(jsonb_build_object('nome',n,'telefone',substr(ph,3)));
  else
    insert into public.clientes(nome,telefone,created_by) values(n,substr(ph,3),actor_id) returning id into customer.id;
  end if;
  update private.bc_maya_registration set saved_id = customer.id where actor = actor_id and request_id = p_key;
  return jsonb_build_object('state','saved','id',customer.id);
end;
$$;

create function public.bc_maya_cadastro(
  p_action text, p_key uuid, p_name text default '', p_phone text default '', p_other boolean default false, p_ticket uuid default null
) returns jsonb language sql security invoker set search_path = '' as $$
  select private.bc_maya_cadastro_impl(p_action,p_key,p_name,p_phone,p_other,p_ticket);
$$;
revoke all on function private.bc_maya_phone(text), private.bc_maya_name(text) from public, anon, authenticated;
-- Index maintenance under existing grants must still work for ordinary cliente writers.
grant execute on function private.bc_maya_phone(text), private.bc_maya_name(text) to authenticated, service_role;
revoke all on function public.bc_maya_cadastro(text,uuid,text,text,boolean,uuid),
  private.bc_maya_cadastro_impl(text,uuid,text,text,boolean,uuid) from public, anon;
grant execute on function public.bc_maya_cadastro(text,uuid,text,text,boolean,uuid),
  private.bc_maya_cadastro_impl(text,uuid,text,text,boolean,uuid) to authenticated;
commit;
