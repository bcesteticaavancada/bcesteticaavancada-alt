-- BC para Você / Pontos BC: regras comerciais aprovadas por Fernando em
-- 2026-12-25, TODAS configuráveis no BC Gestão (valores abaixo são só o seed
-- inicial, nunca fixos no código): 1 ponto/R$ 1; resgate de 1.000 pontos =
-- R$ 50; validade de 12 meses renovando a cada atendimento; níveis Bronze
-- 1.000, Prata 2.000, Ouro 4.000, Pérola 6.000, Diamante 10.000 com os
-- benefícios aprovados; pacote pontua por sessão concluída; 500 pontos de
-- boas-vindas na ativação; sem acumular com a campanha 1 Ano Diamond.
-- O programa continua nascendo DESLIGADO (automatic_enabled=false e
-- effective_at nulo, da migration anterior): aplicar esta migration não
-- credita, não resgata e não ativa nada sozinha. Ativação autenticada da
-- cliente e liberação de PDFs/termos/fotos NÃO fazem parte desta etapa.

-- 1) Configuração singleton editável (estende a tabela de settings já criada).
alter table private.bc_para_voce_program_settings
  add column points_per_real numeric(10, 4) not null default 1
    check (points_per_real > 0 and points_per_real <= 1000),
  add column redeem_points integer not null default 1000
    check (redeem_points between 1 and 1000000),
  add column redeem_value_cents integer not null default 5000
    check (redeem_value_cents between 0 and 100000000),
  add column validity_months integer not null default 12
    check (validity_months between 1 and 120),
  add column welcome_points integer not null default 500
    check (welcome_points between 0 and 100000),
  add column diamond_campaign_key text not null default '1-ano-diamond'
    check (pg_catalog.btrim(diamond_campaign_key) <> ''
      and pg_catalog.length(diamond_campaign_key) <= 100),
  add column anti_accumulation_enabled boolean not null default true,
  add column package_points_per_session boolean not null default true;

-- 2) Níveis editáveis (limiar e benefício vêm daqui, não do código).
create table private.bc_para_voce_levels (
  key text primary key check (key ~ '^[a-z0-9_-]{1,40}$'),
  name text not null check (pg_catalog.btrim(name) <> ''),
  threshold integer not null check (threshold between 0 and 10000000),
  benefit text not null default '' check (pg_catalog.length(benefit) <= 500),
  sort integer not null default 0,
  updated_at timestamptz not null default now()
);
insert into private.bc_para_voce_levels(key, name, threshold, benefit, sort) values
  ('adesao', 'Em adesão', 0, 'Acompanhamento do progresso', 0),
  ('bronze', 'Bronze', 1000, 'Avaliação gratuita a cada 6 meses', 1),
  ('prata', 'Prata', 2000, '5% de desconto em produtos + prioridade de horário', 2),
  ('ouro', 'Ouro', 4000, '1 sessão de manutenção por ano + mimo de aniversário', 3),
  ('perola', 'Pérola', 6000, '10% de desconto em pacotes', 4),
  ('diamante', 'Diamante', 10000, '15% de desconto + concierge de agenda no WhatsApp', 5)
on conflict (key) do nothing;

alter table private.bc_para_voce_levels enable row level security;
revoke all on private.bc_para_voce_levels
  from public, anon, authenticated, service_role;

-- 3) Conta ganha ativação e marca de boas-vindas (uma única vez).
alter table private.bc_para_voce_accounts
  add column activated_at timestamptz,
  add column welcome_awarded_at timestamptz;

-- 4) Eventos: crédito, boas-vindas e resgate no mesmo livro-razão.
-- treatment_id deixa de ser PK (resgate/boas-vindas não têm atendimento),
-- mas continua único quando presente: reconclusão nunca duplica crédito.
alter table private.bc_para_voce_point_events
  add column id uuid default gen_random_uuid(),
  add column event_type text not null default 'credit'
    check (event_type in ('credit', 'welcome', 'redemption')),
  add column expires_at timestamptz,
  add column campaign_key text,
  add column idempotency_key text,
  add column metadata jsonb not null default '{}'::jsonb;
update private.bc_para_voce_point_events set id = gen_random_uuid() where id is null;
alter table private.bc_para_voce_point_events
  drop constraint bc_para_voce_point_events_pkey;
alter table private.bc_para_voce_point_events
  alter column id set not null,
  alter column treatment_id drop not null,
  add primary key (id),
  add constraint bc_para_voce_point_events_idempotency_key_key
    unique (idempotency_key);
create unique index bc_para_voce_point_events_treatment_key
  on private.bc_para_voce_point_events(treatment_id)
  where treatment_id is not null;
create index bc_para_voce_point_events_expiry_idx
  on private.bc_para_voce_point_events(cliente_id, expires_at)
  where event_type in ('credit', 'welcome') and points > 0;

-- Pontos negativos só em resgate; crédito/boas-vindas nunca negativos.
alter table private.bc_para_voce_point_events
  drop constraint bc_para_voce_point_events_points_check,
  add constraint bc_para_voce_point_events_points_check check (
    (event_type = 'redemption' and points between -1000000 and -1)
    or (event_type <> 'redemption' and points between 0 and 100000)
  ),
  drop constraint bc_para_voce_point_events_calculation_mode_check,
  add constraint bc_para_voce_point_events_calculation_mode_check
    check (calculation_mode in (
      'legacy_manual', 'manual', 'disabled', 'automatic_fixed',
      'automatic_final', 'pending_price', 'pending_cycle', 'no_charge',
      'package_session', 'welcome', 'redemption'
    ));

-- 5) Ajudantes internos de saldo. Saldo disponível = créditos e boas-vindas
-- não expirados menos resgates, nunca negativo. Nível usa os pontos
-- acumulados na vida: resgate e expiração não rebaixam ninguém.
create function private.bc_para_voce_available_points(p_cliente_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(coalesce(sum(e.points), 0), 0)::bigint
  from private.bc_para_voce_point_events e
  where e.cliente_id = p_cliente_id
    and (e.event_type = 'redemption'
      or e.expires_at is null or e.expires_at > pg_catalog.now());
$$;

create function private.bc_para_voce_lifetime_points(p_cliente_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(e.points), 0)::bigint
  from private.bc_para_voce_point_events e
  where e.cliente_id = p_cliente_id and e.event_type in ('credit', 'welcome');
$$;

-- Crédito novo renova a validade dos créditos ainda vigentes da cliente.
create function private.bc_para_voce_renew_expiry(
  p_cliente_id uuid, p_from timestamptz, p_months integer, p_except_id uuid
) returns void
language sql
security definer
set search_path = ''
as $$
  update private.bc_para_voce_point_events e
  set expires_at = greatest(
    e.expires_at, p_from + pg_catalog.make_interval(months => p_months))
  where e.cliente_id = p_cliente_id
    and e.event_type in ('credit', 'welcome') and e.points > 0
    and e.expires_at is not null and e.expires_at > p_from
    and (p_except_id is null or e.id <> p_except_id);
$$;

create function private.bc_para_voce_program_config_json()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'automatic_enabled', s.automatic_enabled,
    'effective_at', s.effective_at,
    'points_per_real', s.points_per_real,
    'redeem_points', s.redeem_points,
    'redeem_value_cents', s.redeem_value_cents,
    'validity_months', s.validity_months,
    'welcome_points', s.welcome_points,
    'diamond_campaign_key', s.diamond_campaign_key,
    'anti_accumulation_enabled', s.anti_accumulation_enabled,
    'package_points_per_session', s.package_points_per_session,
    'levels', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'key', l.key, 'name', l.name, 'threshold', l.threshold,
        'benefit', l.benefit, 'sort', l.sort
      ) order by l.sort, l.threshold, l.key)
      from private.bc_para_voce_levels l
    ), '[]'::jsonb)
  )
  from private.bc_para_voce_program_settings s where s.singleton;
$$;

-- 6) Crédito na conclusão usando a configuração vigente.
create or replace function private.bc_para_voce_record_points()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rule_points integer;
  v_settings private.bc_para_voce_program_settings%rowtype;
  v_awarded_at timestamptz := coalesce(new.finalized_at, pg_catalog.now());
  v_amount numeric;
  v_points integer := 0;
  v_mode text;
  v_event_id uuid;
begin
  select * into v_settings
  from private.bc_para_voce_program_settings s where s.singleton;

  -- O override manual é deliberado e precede o programa automático.
  select r.points into v_rule_points
  from private.bc_para_voce_point_rules r
  where r.procedimento_id = new.procedimento_id;

  if found then
    v_points := v_rule_points;
    v_mode := case when v_points = 0 then 'disabled' else 'manual' end;
  else
    if not coalesce(v_settings.automatic_enabled, false)
       or v_settings.effective_at is null
       or v_awarded_at < v_settings.effective_at then
      return new;
    end if;

    if nullif(pg_catalog.btrim(new.cycle_key), '') is not null then
      -- Pacote/ciclo: por sessão concluída quando configurado assim;
      -- senão fica pendente de conciliação, como antes.
      if v_settings.package_points_per_session then
        v_amount := coalesce(new.final_price, new.base_price_snapshot);
        v_mode := 'package_session';
      else
        v_mode := 'pending_cycle';
      end if;
    elsif new.price_mode_snapshot = 'fixed' then
      v_amount := new.base_price_snapshot;
      v_mode := 'automatic_fixed';
    elsif new.price_mode_snapshot = 'starting_at' then
      v_amount := new.final_price;
      v_mode := 'automatic_final';
    else
      v_mode := 'pending_price';
    end if;

    if v_mode in ('automatic_fixed', 'automatic_final', 'package_session') then
      if v_amount is null or v_amount > 100000 or v_amount < 0 then
        v_mode := case when v_mode = 'package_session'
          then 'pending_cycle' else 'pending_price' end;
        v_amount := null;
      elsif v_amount = 0 then
        v_mode := 'no_charge';
      else
        v_points := pg_catalog.round(
          v_amount * v_settings.points_per_real)::integer;
        if v_points > 100000 then
          v_mode := 'pending_price';
          v_points := 0;
        end if;
      end if;
    end if;
  end if;

  insert into private.bc_para_voce_point_events(
    treatment_id, cliente_id, points, awarded_at,
    calculation_mode, amount_snapshot, policy_version,
    event_type, expires_at, idempotency_key
  ) values (
    new.id, new.cliente_id, v_points, v_awarded_at,
    v_mode, v_amount, 3,
    'credit',
    case when v_points > 0 then v_awarded_at
      + pg_catalog.make_interval(months => v_settings.validity_months) end,
    'treatment:' || new.id::text
  )
  on conflict (treatment_id) where treatment_id is not null do nothing
  returning id into v_event_id;

  -- Só crédito novo de verdade renova a validade dos vigentes;
  -- reconclusão (conflito, sem linha nova) não renova nem duplica.
  if v_event_id is not null and v_points > 0 then
    perform private.bc_para_voce_renew_expiry(
      new.cliente_id, v_awarded_at, v_settings.validity_months, v_event_id);
  end if;
  return new;
end;
$$;

-- 7) Resumo da equipe: saldo disponível, acumulados, nível e benefício da
-- tabela de níveis, próximo nível, próxima expiração e estado da conta.
-- total_points segue sendo os acumulados na vida (compatibilidade).
create or replace function private.bc_para_voce_staff_summary_impl(p_cliente_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_active boolean;
  v_activated_at timestamptz;
  v_welcome_awarded_at timestamptz;
  v_lifetime bigint;
  v_available bigint;
  v_pending bigint;
  v_expires_at timestamptz;
  v_level private.bc_para_voce_levels%rowtype;
  v_next private.bc_para_voce_levels%rowtype;
  v_settings private.bc_para_voce_program_settings%rowtype;
begin
  if not private.is_bc_active_staff() then
    raise exception 'Acesso restrito à equipe clínica ativa.' using errcode = '42501';
  end if;

  select c.ativo, a.activated_at, a.welcome_awarded_at
    into v_active, v_activated_at, v_welcome_awarded_at
  from private.bc_para_voce_accounts a
  join public.clientes c on c.id = a.cliente_id
  where a.cliente_id = p_cliente_id;
  if not found then return null; end if;

  select * into v_settings
  from private.bc_para_voce_program_settings s where s.singleton;
  v_lifetime := private.bc_para_voce_lifetime_points(p_cliente_id);
  v_available := private.bc_para_voce_available_points(p_cliente_id);

  select count(*) filter (
      where e.calculation_mode in ('pending_price', 'pending_cycle')),
    min(e.expires_at) filter (
      where e.event_type in ('credit', 'welcome') and e.points > 0
        and e.expires_at > pg_catalog.now())
  into v_pending, v_expires_at
  from private.bc_para_voce_point_events e where e.cliente_id = p_cliente_id;

  select * into v_level from private.bc_para_voce_levels l
  where l.threshold <= v_lifetime
  order by l.threshold desc, l.sort desc limit 1;
  select * into v_next from private.bc_para_voce_levels l
  where l.threshold > v_lifetime
  order by l.threshold asc, l.sort asc limit 1;

  return pg_catalog.jsonb_build_object(
    'account_state', case
      when not v_active then 'arquivado'
      when v_activated_at is not null then 'ativo'
      else 'ativacao_pendente' end,
    'activated_at', v_activated_at,
    'welcome_awarded', v_welcome_awarded_at is not null,
    'total_points', v_lifetime,
    'lifetime_points', v_lifetime,
    'available_points', v_available,
    'level', v_level.key,
    'level_name', v_level.name,
    'benefit', v_level.benefit,
    'next_level', v_next.key,
    'next_level_name', v_next.name,
    'next_threshold', v_next.threshold,
    'points_to_next', case when v_next.key is null then null
      else v_next.threshold - v_lifetime end,
    'pending_count', v_pending,
    'expires_at', v_expires_at,
    'redeem_points', v_settings.redeem_points,
    'redeem_value_cents', v_settings.redeem_value_cents,
    'program_enabled', coalesce(v_settings.automatic_enabled, false)
      and v_settings.effective_at is not null
      and v_settings.effective_at <= pg_catalog.now()
  );
end;
$$;

-- 8) Configuração e níveis: só administração, com auditoria.
create function private.bc_para_voce_get_program_config_impl()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_bc_admin() then
    raise exception 'Acesso restrito à administração da clínica.' using errcode = '42501';
  end if;
  return private.bc_para_voce_program_config_json();
end;
$$;

create function private.bc_para_voce_update_program_config_impl(p_config jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_new jsonb;
begin
  if not private.is_bc_admin() then
    raise exception 'Acesso restrito à administração da clínica.' using errcode = '42501';
  end if;
  if p_config is null or pg_catalog.jsonb_typeof(p_config) <> 'object' then
    raise exception 'Configuração inválida.' using errcode = '22023';
  end if;
  -- automatic_enabled/effective_at NÃO são editáveis por aqui: ligar o
  -- programa é o corte homologado, não um campo do editor de regras.
  if p_config ?| array['automatic_enabled', 'effective_at'] then
    raise exception 'A ativação do programa não é editável nesta tela.'
      using errcode = '22023';
  end if;

  v_old := private.bc_para_voce_program_config_json();
  update private.bc_para_voce_program_settings s set
    points_per_real = case when p_config ? 'points_per_real'
      then (p_config->>'points_per_real')::numeric else s.points_per_real end,
    redeem_points = case when p_config ? 'redeem_points'
      then (p_config->>'redeem_points')::integer else s.redeem_points end,
    redeem_value_cents = case when p_config ? 'redeem_value_cents'
      then (p_config->>'redeem_value_cents')::integer else s.redeem_value_cents end,
    validity_months = case when p_config ? 'validity_months'
      then (p_config->>'validity_months')::integer else s.validity_months end,
    welcome_points = case when p_config ? 'welcome_points'
      then (p_config->>'welcome_points')::integer else s.welcome_points end,
    diamond_campaign_key = case when p_config ? 'diamond_campaign_key'
      then pg_catalog.btrim(p_config->>'diamond_campaign_key')
      else s.diamond_campaign_key end,
    anti_accumulation_enabled = case when p_config ? 'anti_accumulation_enabled'
      then (p_config->>'anti_accumulation_enabled')::boolean
      else s.anti_accumulation_enabled end,
    package_points_per_session = case when p_config ? 'package_points_per_session'
      then (p_config->>'package_points_per_session')::boolean
      else s.package_points_per_session end,
    updated_at = pg_catalog.now()
  where s.singleton;
  v_new := private.bc_para_voce_program_config_json();

  if v_new is distinct from v_old then
    insert into public.audit_log(actor_user_id, action, entity_type, entity_id, old_data, new_data)
    values (auth.uid(), 'bc_para_voce_program_config_updated',
      'bc_para_voce_program_settings',
      '00000000-0000-4000-8000-000000000089'::uuid,
      v_old - 'levels', v_new - 'levels');
  end if;
  return v_new;
end;
$$;

create function private.bc_para_voce_update_level_impl(
  p_key text, p_name text, p_threshold integer, p_benefit text,
  p_sort integer default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old private.bc_para_voce_levels%rowtype;
  v_new private.bc_para_voce_levels%rowtype;
begin
  if not private.is_bc_admin() then
    raise exception 'Acesso restrito à administração da clínica.' using errcode = '42501';
  end if;
  if p_key is null or p_key !~ '^[a-z0-9_-]{1,40}$'
     or nullif(pg_catalog.btrim(p_name), '') is null
     or p_threshold is null or p_threshold not between 0 and 10000000
     or pg_catalog.length(coalesce(p_benefit, '')) > 500 then
    raise exception 'Nível inválido.' using errcode = '22023';
  end if;

  select * into v_old from private.bc_para_voce_levels l where l.key = p_key;
  insert into private.bc_para_voce_levels as l(key, name, threshold, benefit, sort)
  values (p_key, pg_catalog.btrim(p_name), p_threshold, coalesce(p_benefit, ''),
    coalesce(p_sort, (select coalesce(max(sort), -1) + 1
      from private.bc_para_voce_levels)))
  on conflict (key) do update set
    name = excluded.name, threshold = excluded.threshold,
    benefit = excluded.benefit,
    sort = coalesce(p_sort, l.sort), updated_at = pg_catalog.now()
  returning * into v_new;

  if v_old.key is null
     or (v_old.name, v_old.threshold, v_old.benefit, v_old.sort)
        is distinct from (v_new.name, v_new.threshold, v_new.benefit, v_new.sort) then
    insert into public.audit_log(actor_user_id, action, entity_type, entity_id, old_data, new_data)
    values (auth.uid(), 'bc_para_voce_level_updated', 'bc_para_voce_levels',
      '00000000-0000-4000-8000-000000000089'::uuid,
      case when v_old.key is null then null else pg_catalog.jsonb_build_object(
        'key', v_old.key, 'name', v_old.name, 'threshold', v_old.threshold,
        'benefit', v_old.benefit, 'sort', v_old.sort) end,
      pg_catalog.jsonb_build_object(
        'key', v_new.key, 'name', v_new.name, 'threshold', v_new.threshold,
        'benefit', v_new.benefit, 'sort', v_new.sort));
  end if;
  return pg_catalog.jsonb_build_object(
    'key', v_new.key, 'name', v_new.name, 'threshold', v_new.threshold,
    'benefit', v_new.benefit, 'sort', v_new.sort);
end;
$$;

-- 9) Ativação pela equipe com boas-vindas uma única vez. Só credita com o
-- programa ligado e data efetiva atingida; ativar com o programa desligado
-- marca a conta e as boas-vindas podem ser creditadas numa chamada futura,
-- ainda uma vez só.
create function private.bc_para_voce_activate_account_impl(p_cliente_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings private.bc_para_voce_program_settings%rowtype;
  v_account private.bc_para_voce_accounts%rowtype;
  v_welcome integer := 0;
  v_changed boolean := false;
  v_event_id uuid;
begin
  if not private.is_bc_active_staff() then
    raise exception 'Acesso restrito à equipe clínica ativa.' using errcode = '42501';
  end if;

  perform 1 from public.clientes where id = p_cliente_id and ativo for update;
  if not found then
    raise exception 'Selecione uma cliente ativa.' using errcode = '22023';
  end if;
  insert into private.bc_para_voce_accounts(cliente_id) values (p_cliente_id)
  on conflict (cliente_id) do nothing;
  select * into v_account from private.bc_para_voce_accounts a
  where a.cliente_id = p_cliente_id for update;
  select * into v_settings
  from private.bc_para_voce_program_settings s where s.singleton;

  if v_account.activated_at is null then
    update private.bc_para_voce_accounts
    set activated_at = pg_catalog.now() where cliente_id = p_cliente_id
    returning * into v_account;
    v_changed := true;
  end if;

  if v_account.welcome_awarded_at is null
     and coalesce(v_settings.automatic_enabled, false)
     and v_settings.effective_at is not null
     and v_settings.effective_at <= pg_catalog.now()
     and v_settings.welcome_points > 0 then
    insert into private.bc_para_voce_point_events(
      treatment_id, cliente_id, points, awarded_at, calculation_mode,
      policy_version, event_type, expires_at, idempotency_key, metadata
    ) values (
      null, p_cliente_id, v_settings.welcome_points, pg_catalog.now(),
      'welcome', 3, 'welcome',
      pg_catalog.now()
        + pg_catalog.make_interval(months => v_settings.validity_months),
      'welcome:' || p_cliente_id::text,
      pg_catalog.jsonb_build_object('welcome_points', v_settings.welcome_points)
    )
    on conflict (idempotency_key) do nothing
    returning id into v_event_id;
    if v_event_id is not null then
      v_welcome := v_settings.welcome_points;
      update private.bc_para_voce_accounts
      set welcome_awarded_at = pg_catalog.now() where cliente_id = p_cliente_id
      returning * into v_account;
      perform private.bc_para_voce_renew_expiry(
        p_cliente_id, pg_catalog.now(), v_settings.validity_months, v_event_id);
      v_changed := true;
    end if;
  end if;

  if v_changed then
    insert into public.audit_log(actor_user_id, action, entity_type, entity_id, new_data)
    values (auth.uid(), 'bc_para_voce_account_activated', 'clientes', p_cliente_id,
      pg_catalog.jsonb_build_object('activated_at', v_account.activated_at,
        'welcome_points_credited', v_welcome));
  end if;

  return pg_catalog.jsonb_build_object(
    'account_state', 'ativo',
    'activated_at', v_account.activated_at,
    'welcome_awarded', v_account.welcome_awarded_at is not null,
    'welcome_points_credited', v_welcome,
    'available_points', private.bc_para_voce_available_points(p_cliente_id)
  );
end;
$$;

-- 10) Resgate em blocos configuráveis, idempotente pela chave do cliente.
-- Repetir a mesma chave devolve o resgate original sem debitar de novo.
create function private.bc_para_voce_redeem_points_impl(
  p_cliente_id uuid, p_blocks integer, p_idempotency_key text,
  p_campaign_key text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings private.bc_para_voce_program_settings%rowtype;
  v_existing private.bc_para_voce_point_events%rowtype;
  v_needed bigint;
  v_value_cents bigint;
  v_campaign text := nullif(pg_catalog.btrim(coalesce(p_campaign_key, '')), '');
begin
  if not private.is_bc_active_staff() then
    raise exception 'Acesso restrito à equipe clínica ativa.' using errcode = '42501';
  end if;
  if p_blocks is null or p_blocks not between 1 and 1000
     or nullif(pg_catalog.btrim(coalesce(p_idempotency_key, '')), '') is null
     or pg_catalog.length(p_idempotency_key) > 200
     or pg_catalog.length(coalesce(v_campaign, '')) > 100 then
    raise exception 'Resgate inválido.' using errcode = '22023';
  end if;

  perform 1 from public.clientes where id = p_cliente_id and ativo for update;
  if not found then
    raise exception 'Selecione uma cliente ativa.' using errcode = '22023';
  end if;
  insert into private.bc_para_voce_accounts(cliente_id) values (p_cliente_id)
  on conflict (cliente_id) do nothing;
  perform 1 from private.bc_para_voce_accounts
  where cliente_id = p_cliente_id for update;

  select * into v_existing from private.bc_para_voce_point_events e
  where e.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.cliente_id <> p_cliente_id
       or v_existing.event_type <> 'redemption' then
      raise exception 'Chave de idempotência já utilizada.' using errcode = '23505';
    end if;
    return pg_catalog.jsonb_build_object(
      'redeemed_points', -v_existing.points,
      'value_cents', (v_existing.metadata->>'total_value_cents')::bigint,
      'available_points', private.bc_para_voce_available_points(p_cliente_id),
      'idempotency_key', p_idempotency_key,
      'replayed', true
    );
  end if;

  select * into v_settings
  from private.bc_para_voce_program_settings s where s.singleton;

  -- Resgate é do programa: desligado ou antes da data efetiva, nada debita.
  -- (Repetir a chave de um resgate já feito continua devolvendo o original.)
  if not coalesce(v_settings.automatic_enabled, false)
     or v_settings.effective_at is null
     or v_settings.effective_at > pg_catalog.now() then
    raise exception 'O programa Pontos BC ainda não está ativo para resgates.'
      using errcode = '22023';
  end if;

  if v_settings.anti_accumulation_enabled
     and v_campaign is not null
     and v_campaign = v_settings.diamond_campaign_key then
    raise exception 'Pontos BC não acumulam com a campanha 1 Ano Diamond neste procedimento.'
      using errcode = '22023';
  end if;

  v_needed := p_blocks::bigint * v_settings.redeem_points;
  v_value_cents := p_blocks::bigint * v_settings.redeem_value_cents;
  if private.bc_para_voce_available_points(p_cliente_id) < v_needed then
    raise exception 'Saldo de Pontos BC insuficiente para o resgate.'
      using errcode = '22023';
  end if;

  insert into private.bc_para_voce_point_events(
    treatment_id, cliente_id, points, awarded_at, calculation_mode,
    policy_version, event_type, expires_at, campaign_key,
    idempotency_key, metadata
  ) values (
    null, p_cliente_id, -v_needed::integer, pg_catalog.now(), 'redemption',
    3, 'redemption', null, v_campaign, p_idempotency_key,
    pg_catalog.jsonb_build_object(
      'blocks', p_blocks,
      'redeem_points', v_settings.redeem_points,
      'redeem_value_cents', v_settings.redeem_value_cents,
      'total_value_cents', v_value_cents)
  );

  insert into public.audit_log(actor_user_id, action, entity_type, entity_id, new_data)
  values (auth.uid(), 'bc_para_voce_points_redeemed', 'clientes', p_cliente_id,
    pg_catalog.jsonb_build_object('redeemed_points', v_needed,
      'value_cents', v_value_cents, 'campaign_key', v_campaign,
      'idempotency_key', p_idempotency_key));

  return pg_catalog.jsonb_build_object(
    'redeemed_points', v_needed,
    'value_cents', v_value_cents,
    'available_points', private.bc_para_voce_available_points(p_cliente_id),
    'idempotency_key', p_idempotency_key,
    'replayed', false
  );
end;
$$;

-- 11) Wrappers públicos (security invoker) e permissões no padrão existente:
-- nada para anon; authenticated só executa e as impls conferem o papel.
create function public.bc_para_voce_get_program_config()
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.bc_para_voce_get_program_config_impl(); $$;

create function public.bc_para_voce_update_program_config(p_config jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.bc_para_voce_update_program_config_impl($1); $$;

create function public.bc_para_voce_update_level(
  p_key text, p_name text, p_threshold integer, p_benefit text,
  p_sort integer default null
) returns jsonb language sql security invoker set search_path = ''
as $$ select private.bc_para_voce_update_level_impl($1, $2, $3, $4, $5); $$;

create function public.bc_para_voce_activate_account(p_cliente_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.bc_para_voce_activate_account_impl($1); $$;

create function public.bc_para_voce_redeem_points(
  p_cliente_id uuid, p_blocks integer, p_idempotency_key text,
  p_campaign_key text default null
) returns jsonb language sql security invoker set search_path = ''
as $$ select private.bc_para_voce_redeem_points_impl($1, $2, $3, $4); $$;

revoke all on function
  private.bc_para_voce_available_points(uuid),
  private.bc_para_voce_lifetime_points(uuid),
  private.bc_para_voce_renew_expiry(uuid, timestamptz, integer, uuid),
  private.bc_para_voce_program_config_json(),
  private.bc_para_voce_get_program_config_impl(),
  private.bc_para_voce_update_program_config_impl(jsonb),
  private.bc_para_voce_update_level_impl(text, text, integer, text, integer),
  private.bc_para_voce_activate_account_impl(uuid),
  private.bc_para_voce_redeem_points_impl(uuid, integer, text, text),
  public.bc_para_voce_get_program_config(),
  public.bc_para_voce_update_program_config(jsonb),
  public.bc_para_voce_update_level(text, text, integer, text, integer),
  public.bc_para_voce_activate_account(uuid),
  public.bc_para_voce_redeem_points(uuid, integer, text, text)
from public, anon, authenticated, service_role;

grant execute on function
  private.bc_para_voce_get_program_config_impl(),
  private.bc_para_voce_update_program_config_impl(jsonb),
  private.bc_para_voce_update_level_impl(text, text, integer, text, integer),
  private.bc_para_voce_activate_account_impl(uuid),
  private.bc_para_voce_redeem_points_impl(uuid, integer, text, text),
  public.bc_para_voce_get_program_config(),
  public.bc_para_voce_update_program_config(jsonb),
  public.bc_para_voce_update_level(text, text, integer, text, integer),
  public.bc_para_voce_activate_account(uuid),
  public.bc_para_voce_redeem_points(uuid, integer, text, text)
to authenticated;
