-- BC Estética Avançada — avisos automáticos de WhatsApp (fase 1, inerte)
-- Migration aditiva. O módulo nasce DESLIGADO (enabled=false): sem ligar no
-- BC Gestão, sem chave da Kapso no segredo e sem número conectado, nada é
-- enfileirado nem enviado e a agenda segue exatamente como hoje.
-- Provedor do piloto: Kapso (coexistência oficial no número atual da BC).
-- A Mel só recebe avisos (receives_all_copies), nunca é remetente.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

-- Opt-in da cliente para confirmação/lembrete, separado de marketing.
alter table public.clientes
  add column if not exists whatsapp_opt_in_at timestamptz,
  add column if not exists whatsapp_opt_in_source text,
  add column if not exists whatsapp_opt_out_at timestamptz;
alter table public.agendamentos
  add column if not exists whatsapp_notice_opt_in boolean,
  add column if not exists whatsapp_notice_opt_in_at timestamptz,
  add column if not exists whatsapp_confirmed_at timestamptz;

-- WhatsApp privado da equipe: tabela no schema private, fora de qualquer
-- leitura pública ou da agenda. Só RPC de admin enxerga.
create table if not exists private.bc_staff_whatsapp (
  user_id uuid primary key references auth.users(id) on delete cascade,
  phone text check (phone is null or phone ~ '^55[0-9]{10,11}$'),
  notices_enabled boolean not null default true,
  daily_summary_enabled boolean not null default true,
  receives_all_copies boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists private.bc_whatsapp_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  daily_summary_enabled boolean not null default true,
  provider text not null default 'kapso' check (provider in ('kapso')),
  phone_number_id text,
  reminder_time time not null default '18:00',
  daily_summary_time time not null default '07:00',
  estimated_cost_brl numeric(10,4) not null default 0.0350,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
insert into private.bc_whatsapp_settings (singleton) values (true)
on conflict (singleton) do nothing;

create table if not exists private.bc_whatsapp_outbox (
  id uuid primary key default gen_random_uuid(),
  agendamento_id uuid references public.agendamentos(id) on delete set null,
  event_type text not null check (event_type in
    ('confirmacao','lembrete_vespera','remarcacao','cancelamento','resumo_dia')),
  recipient_kind text not null check (recipient_kind in
    ('cliente','profissional','gestora_copia')),
  recipient_user_id uuid references auth.users(id) on delete set null,
  recipient_phone text not null check (recipient_phone ~ '^55[0-9]{10,11}$'),
  template_name text not null,
  template_params jsonb not null default '[]'::jsonb,
  appointment_inicio timestamptz,
  idempotency_key text not null unique,
  status text not null default 'pending' check (status in
    ('pending','processing','sent','delivered','read','failed','cancelled','skipped')),
  scheduled_for timestamptz not null default now(),
  attempts integer not null default 0,
  claim_token uuid,
  lease_until timestamptz,
  next_attempt_at timestamptz not null default now(),
  provider_message_id text,
  last_error text,
  estimated_cost_brl numeric(10,4) not null default 0.0350,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists bc_whatsapp_outbox_ready_idx
  on private.bc_whatsapp_outbox (next_attempt_at)
  where status in ('pending','processing');
create index if not exists bc_whatsapp_outbox_agendamento_idx
  on private.bc_whatsapp_outbox (agendamento_id, event_type);
create index if not exists bc_whatsapp_outbox_provider_idx
  on private.bc_whatsapp_outbox (provider_message_id)
  where provider_message_id is not null;

create table if not exists private.bc_whatsapp_events (
  id uuid primary key default gen_random_uuid(),
  provider_event_id text unique,
  event_type text not null,
  phone text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);

create table if not exists private.bc_whatsapp_opt_outs (
  phone text primary key check (phone ~ '^55[0-9]{10,11}$'),
  opted_out_at timestamptz not null default now(),
  source text not null default 'whatsapp_parar'
);

alter table private.bc_staff_whatsapp enable row level security;
alter table private.bc_whatsapp_settings enable row level security;
alter table private.bc_whatsapp_outbox enable row level security;
alter table private.bc_whatsapp_events enable row level security;
alter table private.bc_whatsapp_opt_outs enable row level security;
revoke all on private.bc_staff_whatsapp, private.bc_whatsapp_settings,
  private.bc_whatsapp_outbox, private.bc_whatsapp_events,
  private.bc_whatsapp_opt_outs from public, anon, authenticated;

-- Normaliza telefone brasileiro para 55+DDD+número; null se não der.
create or replace function private.bc_whatsapp_normalize_phone(p_value text)
returns text language plpgsql immutable security invoker set search_path=''
as $fn$declare v text:=pg_catalog.regexp_replace(coalesce(p_value,''),'[^0-9]','','g');
begin
 if v like '0055%' then v:=substring(v from 5); end if;
 if length(v) in (10,11) then v:='55'||v; end if;
 if v ~ '^55[0-9]{10,11}$' then return v; end if;
 return null;
end;$fn$;

create or replace function private.bc_whatsapp_client_phone(a public.agendamentos)
returns text language plpgsql stable security definer set search_path=''
as $fn$declare v text;
begin
 v:=private.bc_whatsapp_normalize_phone(a.public_booking_phone_normalized);
 if v is not null then return v; end if;
 if a.cliente_id is not null then
  select private.bc_whatsapp_normalize_phone(c.telefone) into v
  from public.clientes c where c.id=a.cliente_id;
 end if;
 return v;
end;$fn$;

create or replace function private.bc_whatsapp_client_opted_in(a public.agendamentos, p_phone text)
returns boolean language plpgsql stable security definer set search_path=''
as $fn$begin
 if p_phone is null then return false; end if;
 if exists(select 1 from private.bc_whatsapp_opt_outs o where o.phone=p_phone) then
  return false;
 end if;
 if a.whatsapp_notice_opt_in is true then return true; end if;
 if a.whatsapp_notice_opt_in is false then return false; end if;
 return exists(select 1 from public.clientes c where c.id=a.cliente_id
   and c.whatsapp_opt_in_at is not null and c.whatsapp_opt_out_at is null);
end;$fn$;

-- Enfileira os avisos de um evento da agenda. Anti-duplicação da Mel: quem
-- tem receives_all_copies e é a profissional do atendimento recebe uma
-- mensagem só (a de profissional); sendo de outra, recebe a cópia da clínica.
create or replace function private.bc_whatsapp_enqueue_appointment(
  p_agendamento_id uuid, p_event text)
returns integer language plpgsql security definer set search_path=''
as $fn$declare
 a public.agendamentos%rowtype; s private.bc_whatsapp_settings%rowtype;
 v_client_name text; v_proc text; v_staff_name text; v_phone text;
 v_data text; v_hora text; v_count integer:=0; v_n integer; v_template text;
 v_params jsonb; r record; v_key text; v_when timestamptz;
begin
 select * into s from private.bc_whatsapp_settings where singleton;
 if not found or not s.enabled then return 0; end if;
 select * into a from public.agendamentos where id=p_agendamento_id;
 if not found then return 0; end if;
 select coalesce(nullif(trim(a.public_booking_name),''), c.nome, 'cliente'),
        coalesce(p.nome,'atendimento'), coalesce(sp.display_name,'equipe BC')
   into v_client_name, v_proc, v_staff_name
   from public.procedimentos p
   left join public.clientes c on c.id=a.cliente_id
   left join public.staff_profiles sp on sp.user_id=a.colaboradora_user_id
  where p.id=a.procedimento_id;
 v_data:=to_char(a.inicio at time zone 'America/Sao_Paulo','DD/MM/YYYY');
 v_hora:=to_char(a.inicio at time zone 'America/Sao_Paulo','HH24:MI');

 -- Cliente: confirmação, lembrete, remarcação e cancelamento, só com opt-in.
 if p_event in ('confirmacao','lembrete_vespera','remarcacao','cancelamento') then
  v_phone:=private.bc_whatsapp_client_phone(a);
  if private.bc_whatsapp_client_opted_in(a, v_phone) then
   v_template:=case p_event
     when 'confirmacao' then 'bc_confirmacao_agendamento'
     when 'lembrete_vespera' then 'bc_lembrete_vespera'
     when 'remarcacao' then 'bc_remarcacao_agendamento'
     else 'bc_cancelamento_agendamento' end;
   v_params:=jsonb_build_array(v_client_name, v_proc, v_staff_name, v_data, v_hora);
   v_when:=case when p_event='lembrete_vespera'
     then ((a.inicio at time zone 'America/Sao_Paulo')::date - 1 + s.reminder_time)
          at time zone 'America/Sao_Paulo'
     else now() end;
   if p_event<>'lembrete_vespera' or v_when>now() then
    insert into private.bc_whatsapp_outbox
      (agendamento_id,event_type,recipient_kind,recipient_phone,template_name,
       template_params,appointment_inicio,idempotency_key,scheduled_for,
       next_attempt_at,estimated_cost_brl)
    values (a.id,p_event,'cliente',v_phone,v_template,v_params,a.inicio,
      'appt:'||a.id||':'||p_event||':cliente:'||a.inicio::text,
      v_when,v_when,s.estimated_cost_brl)
    on conflict (idempotency_key) do nothing;
    get diagnostics v_n=row_count; v_count:=v_count+v_n;
   end if;
  end if;
 end if;

 -- Profissional responsável + cópias da gestora (Mel), sem duplicar.
 if p_event in ('confirmacao','remarcacao','cancelamento') then
  for r in
   select sp.user_id, sp.display_name, w.phone,
          case when sp.user_id=a.colaboradora_user_id
               then 'profissional' else 'gestora_copia' end as kind
     from public.staff_profiles sp
     join private.bc_staff_whatsapp w on w.user_id=sp.user_id
    where sp.active and w.phone is not null and w.notices_enabled
      and (sp.user_id=a.colaboradora_user_id or w.receives_all_copies)
  loop
   v_template:=case
     when r.kind='gestora_copia' then 'bc_copia_clinica_agendamento'
     when p_event='confirmacao' then 'bc_novo_agendamento_profissional'
     when p_event='remarcacao' then 'bc_remarcacao_profissional'
     else 'bc_cancelamento_profissional' end;
   v_params:=case when r.kind='gestora_copia'
     then jsonb_build_array(v_client_name,v_proc,v_staff_name,v_data,v_hora,
            case p_event when 'confirmacao' then 'novo agendamento'
                         when 'remarcacao' then 'remarcação'
                         else 'cancelamento' end)
     else jsonb_build_array(v_client_name,v_proc,v_data,v_hora) end;
   v_key:='appt:'||a.id||':'||p_event||':'||r.kind||':'||r.user_id||':'||a.inicio::text;
   insert into private.bc_whatsapp_outbox
     (agendamento_id,event_type,recipient_kind,recipient_user_id,recipient_phone,
      template_name,template_params,appointment_inicio,idempotency_key,
      estimated_cost_brl)
   values (a.id,p_event,r.kind,r.user_id,r.phone,v_template,v_params,a.inicio,
     v_key,s.estimated_cost_brl)
   on conflict (idempotency_key) do nothing;
   get diagnostics v_n=row_count; v_count:=v_count+v_n;
  end loop;
 end if;
 return v_count;
end;$fn$;

-- Resumo matinal configurável: um por profissional com atendimento no dia;
-- quem recebe cópias de tudo recebe o total da clínica.
create or replace function private.bc_whatsapp_enqueue_daily_summaries(p_day date)
returns integer language plpgsql security definer set search_path=''
as $fn$declare s private.bc_whatsapp_settings%rowtype; r record; v_count integer:=0; v_n integer;
begin
 select * into s from private.bc_whatsapp_settings where singleton;
 if not found or not s.enabled or not s.daily_summary_enabled then return 0; end if;
 for r in
  select sp.user_id, sp.display_name, w.phone, w.receives_all_copies,
    (select count(*) from public.agendamentos a
      where a.status='agendado'
        and (a.inicio at time zone 'America/Sao_Paulo')::date=p_day
        and (w.receives_all_copies or a.colaboradora_user_id=sp.user_id)) as total,
    (select to_char(min(a.inicio) at time zone 'America/Sao_Paulo','HH24:MI')
       from public.agendamentos a
      where a.status='agendado'
        and (a.inicio at time zone 'America/Sao_Paulo')::date=p_day
        and (w.receives_all_copies or a.colaboradora_user_id=sp.user_id)) as primeiro
  from public.staff_profiles sp
  join private.bc_staff_whatsapp w on w.user_id=sp.user_id
  where sp.active and w.phone is not null and w.notices_enabled
    and w.daily_summary_enabled
 loop
  if r.total>0 then
   insert into private.bc_whatsapp_outbox
     (event_type,recipient_kind,recipient_user_id,recipient_phone,template_name,
      template_params,idempotency_key,scheduled_for,next_attempt_at,estimated_cost_brl)
   values ('resumo_dia',
     case when r.receives_all_copies then 'gestora_copia' else 'profissional' end,
     r.user_id,r.phone,'bc_resumo_dia',
     jsonb_build_array(r.display_name,r.total::text,coalesce(r.primeiro,'-')),
     'resumo:'||p_day::text||':'||r.user_id,
     (p_day + s.daily_summary_time) at time zone 'America/Sao_Paulo',
     (p_day + s.daily_summary_time) at time zone 'America/Sao_Paulo',
     s.estimated_cost_brl)
   on conflict (idempotency_key) do nothing;
   get diagnostics v_n=row_count; v_count:=v_count+v_n;
  end if;
 end loop;
 return v_count;
end;$fn$;

-- Gatilho da agenda: só enfileira com o módulo ligado.
create or replace function private.bc_whatsapp_agendamento_trigger()
returns trigger language plpgsql security definer set search_path=''
as $fn$begin
 if tg_op='INSERT' then
  if new.status='agendado' then
   perform private.bc_whatsapp_enqueue_appointment(new.id,'confirmacao');
   perform private.bc_whatsapp_enqueue_appointment(new.id,'lembrete_vespera');
  end if;
 elsif tg_op='UPDATE' then
  if new.status='cancelado' and old.status<>'cancelado' then
   update private.bc_whatsapp_outbox set status='cancelled',updated_at=now()
    where agendamento_id=new.id and status='pending'
      and event_type in ('confirmacao','lembrete_vespera');
   perform private.bc_whatsapp_enqueue_appointment(new.id,'cancelamento');
  elsif new.status='agendado' and old.status='agendado'
        and (new.inicio is distinct from old.inicio
             or new.colaboradora_user_id is distinct from old.colaboradora_user_id) then
   update private.bc_whatsapp_outbox set status='cancelled',updated_at=now()
    where agendamento_id=new.id and status='pending'
      and event_type='lembrete_vespera';
   perform private.bc_whatsapp_enqueue_appointment(new.id,'remarcacao');
   perform private.bc_whatsapp_enqueue_appointment(new.id,'lembrete_vespera');
  end if;
 end if;
 return new;
end;$fn$;
drop trigger if exists agendamentos_whatsapp_avisos on public.agendamentos;
create trigger agendamentos_whatsapp_avisos
after insert or update of status, inicio, colaboradora_user_id
on public.agendamentos
for each row execute function private.bc_whatsapp_agendamento_trigger();

-- Worker (service_role): claim só com módulo ligado; revalidação antes do envio.
create or replace function public.bc_whatsapp_claim()
returns jsonb language plpgsql security definer set search_path=''
as $fn$declare v_id uuid; v_token uuid; v_result jsonb:='[]'::jsonb; v_job jsonb;
begin
 if auth.role() is distinct from 'service_role' then
  raise exception 'Acesso negado.' using errcode='42501'; end if;
 if not exists(select 1 from private.bc_whatsapp_settings
               where singleton and enabled and phone_number_id is not null) then
  return '[]'::jsonb; end if;
 update private.bc_whatsapp_outbox
    set status='failed',claim_token=null,lease_until=null,
        last_error=coalesce(last_error,'tentativas_esgotadas'),updated_at=now()
  where status='processing' and lease_until<now() and attempts>=5;
 for v_id in
  select id from private.bc_whatsapp_outbox
   where status in ('pending','processing') and attempts<5
     and scheduled_for<=now() and next_attempt_at<=now()
     and (lease_until is null or lease_until<now())
   order by scheduled_for limit 20 for update skip locked
 loop
  v_token:=gen_random_uuid();
  update private.bc_whatsapp_outbox
     set status='processing',attempts=attempts+1,claim_token=v_token,
         lease_until=now()+interval '3 minutes',updated_at=now()
   where id=v_id;
  select jsonb_build_object('id',o.id,'claim_token',v_token,
    'to',o.recipient_phone,'template_name',o.template_name,
    'template_params',o.template_params,'event_type',o.event_type)
    into v_job from private.bc_whatsapp_outbox o where o.id=v_id;
  v_result:=v_result||jsonb_build_array(v_job);
 end loop;
 return v_result;
end;$fn$;

create or replace function public.bc_whatsapp_is_current(p_id uuid,p_claim_token uuid)
returns boolean language plpgsql stable security definer set search_path=''
as $fn$declare o private.bc_whatsapp_outbox%rowtype; a public.agendamentos%rowtype;
begin
 if auth.role() is distinct from 'service_role' then
  raise exception 'Acesso negado.' using errcode='42501'; end if;
 select * into o from private.bc_whatsapp_outbox
  where id=p_id and claim_token=p_claim_token and status='processing'
    and lease_until>now();
 if not found then return false; end if;
 if not exists(select 1 from private.bc_whatsapp_settings
               where singleton and enabled) then return false; end if;
 if o.recipient_kind='cliente'
    and exists(select 1 from private.bc_whatsapp_opt_outs x
               where x.phone=o.recipient_phone) then return false; end if;
 if o.agendamento_id is null then return true; end if;
 select * into a from public.agendamentos where id=o.agendamento_id;
 if not found then return false; end if;
 if o.event_type='cancelamento' then return a.status='cancelado'; end if;
 return a.status='agendado' and a.inicio=o.appointment_inicio;
end;$fn$;

create or replace function public.bc_whatsapp_finish(
  p_id uuid,p_claim_token uuid,p_outcome text,
  p_provider_message_id text default null,p_error text default null)
returns boolean language plpgsql security definer set search_path=''
as $fn$declare o private.bc_whatsapp_outbox%rowtype;
begin
 if auth.role() is distinct from 'service_role' then
  raise exception 'Acesso negado.' using errcode='42501'; end if;
 if p_outcome not in ('sent','retry','failed','cancelled') then
  raise exception 'Resultado inválido.' using errcode='22023'; end if;
 select * into o from private.bc_whatsapp_outbox
  where id=p_id and claim_token=p_claim_token and status='processing' for update;
 if not found then return false; end if;
 update private.bc_whatsapp_outbox set
  status=case when p_outcome='retry'
              then case when attempts>=5 then 'failed' else 'pending' end
              else p_outcome end,
  provider_message_id=coalesce(p_provider_message_id,provider_message_id),
  last_error=case when p_outcome in ('retry','failed')
                  then left(coalesce(p_error,'erro_envio'),500) else last_error end,
  sent_at=case when p_outcome='sent' then now() else sent_at end,
  lease_until=null,claim_token=null,
  next_attempt_at=now()+make_interval(mins=>least(60,attempts*attempts)),
  updated_at=now()
 where id=o.id;
 return true;
end;$fn$;

-- Webhook (service_role): entrega/leitura/falha, botão e PARAR.
create or replace function public.bc_whatsapp_record_event(p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $fn$declare
 v_value jsonb; v_status jsonb; v_message jsonb; v_phone text; v_text text;
 v_button text; v_handled integer:=0;
begin
 if auth.role() is distinct from 'service_role' then
  raise exception 'Acesso negado.' using errcode='42501'; end if;
 v_value:=p_payload#>'{entry,0,changes,0,value}';
 if v_value is null then v_value:=p_payload; end if;
 for v_status in select * from jsonb_array_elements(
   coalesce(v_value->'statuses','[]'::jsonb)) loop
  insert into private.bc_whatsapp_events(provider_event_id,event_type,phone,payload,processed_at)
  values (v_status->>'id'||':'||(v_status->>'status'),'status',
          private.bc_whatsapp_normalize_phone(v_status->>'recipient_id'),
          v_status,now())
  on conflict (provider_event_id) do nothing;
  update private.bc_whatsapp_outbox set
    status=case v_status->>'status'
      when 'delivered' then 'delivered' when 'read' then 'read'
      when 'failed' then 'failed' else status end,
    delivered_at=case when v_status->>'status' in ('delivered','read')
                      then coalesce(delivered_at,now()) else delivered_at end,
    read_at=case when v_status->>'status'='read' then now() else read_at end,
    last_error=case when v_status->>'status'='failed'
                    then left(coalesce(v_status#>>'{errors,0,title}','falha_entrega'),500)
                    else last_error end,
    updated_at=now()
  where provider_message_id=v_status->>'id'
    and status in ('sent','delivered','read');
  v_handled:=v_handled+1;
 end loop;
 for v_message in select * from jsonb_array_elements(
   coalesce(v_value->'messages','[]'::jsonb)) loop
  v_phone:=private.bc_whatsapp_normalize_phone(v_message->>'from');
  v_text:=upper(trim(coalesce(v_message#>>'{text,body}','')));
  v_button:=coalesce(v_message#>>'{button,text}',
                     v_message#>>'{interactive,button_reply,title}','');
  insert into private.bc_whatsapp_events(provider_event_id,event_type,phone,payload,processed_at)
  values (v_message->>'id','mensagem_recebida',v_phone,v_message,now())
  on conflict (provider_event_id) do nothing;
  if v_phone is not null and v_text in ('PARAR','SAIR','CANCELAR AVISOS') then
   insert into private.bc_whatsapp_opt_outs(phone) values (v_phone)
   on conflict (phone) do update set opted_out_at=now();
   update public.clientes set whatsapp_opt_out_at=now()
    where private.bc_whatsapp_normalize_phone(telefone)=v_phone;
   update private.bc_whatsapp_outbox set status='cancelled',updated_at=now()
    where recipient_phone=v_phone and recipient_kind='cliente'
      and status='pending';
  elsif v_phone is not null and (v_button ilike 'confirmar%' or v_text='CONFIRMO') then
   update public.agendamentos a set whatsapp_confirmed_at=now()
    where a.status='agendado' and a.inicio>now()
      and private.bc_whatsapp_client_phone(a)=v_phone
      and a.id=(select a2.id from public.agendamentos a2
                 where a2.status='agendado' and a2.inicio>now()
                   and private.bc_whatsapp_client_phone(a2)=v_phone
                 order by a2.inicio limit 1);
  end if;
  v_handled:=v_handled+1;
 end loop;
 return jsonb_build_object('handled',v_handled);
end;$fn$;

-- Tick do resumo matinal (chamado pelo cron quando existir; inerte desligado).
create or replace function private.bc_whatsapp_daily_tick()
returns integer language plpgsql security definer set search_path=''
as $fn$declare s private.bc_whatsapp_settings%rowtype; v_now time;
begin
 select * into s from private.bc_whatsapp_settings where singleton;
 if not found or not s.enabled then return 0; end if;
 v_now:=(now() at time zone 'America/Sao_Paulo')::time;
 if v_now < s.daily_summary_time
    or v_now > s.daily_summary_time + interval '2 hours' then return 0; end if;
 return private.bc_whatsapp_enqueue_daily_summaries(
   (now() at time zone 'America/Sao_Paulo')::date);
end;$fn$;
revoke all on function private.bc_whatsapp_daily_tick() from public,anon,authenticated;
do $cron$begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.schedule('bc-whatsapp-resumo-dia','*/5 * * * *',
    'select private.bc_whatsapp_daily_tick();');
 end if;
end;$cron$;

-- RPCs do BC Gestão (só admin): configuração, WhatsApp da equipe e log.
create or replace function private.bc_whatsapp_admin_get_impl()
returns jsonb language plpgsql stable security definer set search_path=''
as $fn$begin
 if auth.uid() is null or not private.is_bc_admin() then
  raise exception 'Acesso negado.' using errcode='42501'; end if;
 return jsonb_build_object(
  'settings',(select to_jsonb(s)-'updated_by'
              from private.bc_whatsapp_settings s where singleton),
  'staff',coalesce((select jsonb_agg(jsonb_build_object(
      'user_id',sp.user_id,'display_name',sp.display_name,'role',sp.role,
      'phone',w.phone,'notices_enabled',coalesce(w.notices_enabled,true),
      'daily_summary_enabled',coalesce(w.daily_summary_enabled,true),
      'receives_all_copies',coalesce(w.receives_all_copies,false))
      order by sp.display_name)
    from public.staff_profiles sp
    left join private.bc_staff_whatsapp w on w.user_id=sp.user_id
    where sp.active),'[]'::jsonb));
end;$fn$;
create or replace function public.bc_whatsapp_admin_get()
returns jsonb language sql stable security invoker set search_path=''
as $fn$select private.bc_whatsapp_admin_get_impl();$fn$;

create or replace function private.bc_whatsapp_admin_save_staff_impl(
  p_user_id uuid,p_phone text,p_notices boolean,p_daily boolean,p_all_copies boolean)
returns boolean language plpgsql security definer set search_path=''
as $fn$declare v_phone text;
begin
 if auth.uid() is null or not private.is_bc_admin() then
  raise exception 'Acesso negado.' using errcode='42501'; end if;
 if not exists(select 1 from public.staff_profiles
               where user_id=p_user_id and active) then
  raise exception 'Profissional não encontrada.' using errcode='22023'; end if;
 v_phone:=private.bc_whatsapp_normalize_phone(p_phone);
 if nullif(trim(coalesce(p_phone,'')),'') is not null and v_phone is null then
  raise exception 'WhatsApp inválido. Use DDD + número.' using errcode='22023';
 end if;
 insert into private.bc_staff_whatsapp
   (user_id,phone,notices_enabled,daily_summary_enabled,receives_all_copies,updated_at)
 values (p_user_id,v_phone,coalesce(p_notices,true),coalesce(p_daily,true),
         coalesce(p_all_copies,false),now())
 on conflict (user_id) do update set phone=excluded.phone,
   notices_enabled=excluded.notices_enabled,
   daily_summary_enabled=excluded.daily_summary_enabled,
   receives_all_copies=excluded.receives_all_copies,updated_at=now();
 insert into public.audit_log(actor_user_id,action,entity_type,entity_id,new_data)
 values (auth.uid(),'whatsapp_staff_saved','staff_profiles',p_user_id,
   jsonb_build_object('has_phone',v_phone is not null,
     'notices_enabled',coalesce(p_notices,true),
     'receives_all_copies',coalesce(p_all_copies,false)));
 return true;
end;$fn$;
create or replace function public.bc_whatsapp_admin_save_staff(
  p_user_id uuid,p_phone text,p_notices boolean,p_daily boolean,p_all_copies boolean)
returns boolean language sql security invoker set search_path=''
as $fn$select private.bc_whatsapp_admin_save_staff_impl($1,$2,$3,$4,$5);$fn$;

create or replace function private.bc_whatsapp_admin_set_enabled_impl(
  p_enabled boolean,p_phone_number_id text default null)
returns boolean language plpgsql security definer set search_path=''
as $fn$begin
 if auth.uid() is null or not private.is_bc_admin() then
  raise exception 'Acesso negado.' using errcode='42501'; end if;
 update private.bc_whatsapp_settings set enabled=coalesce(p_enabled,false),
   phone_number_id=coalesce(nullif(trim(coalesce(p_phone_number_id,'')),''),phone_number_id),
   updated_at=now(),updated_by=auth.uid() where singleton;
 insert into public.audit_log(actor_user_id,action,entity_type,entity_id,new_data)
 values (auth.uid(),'whatsapp_module_toggled','bc_whatsapp_settings',
   '00000000-0000-0000-0000-000000000001',
   jsonb_build_object('enabled',coalesce(p_enabled,false)));
 return coalesce(p_enabled,false);
end;$fn$;
create or replace function public.bc_whatsapp_admin_set_enabled(
  p_enabled boolean,p_phone_number_id text default null)
returns boolean language sql security invoker set search_path=''
as $fn$select private.bc_whatsapp_admin_set_enabled_impl($1,$2);$fn$;

create or replace function private.bc_whatsapp_admin_log_impl(p_limit integer)
returns jsonb language plpgsql stable security definer set search_path=''
as $fn$begin
 if auth.uid() is null or not private.is_bc_admin() then
  raise exception 'Acesso negado.' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(row_to_json(x)::jsonb) from (
   select o.id,o.event_type,o.recipient_kind,
     '•••••-'||right(o.recipient_phone,4) as recipient_masked,
     o.template_name,o.status,o.attempts,o.last_error,
     o.estimated_cost_brl,o.scheduled_for,o.created_at,o.sent_at,
     o.delivered_at,o.read_at
   from private.bc_whatsapp_outbox o
   order by o.created_at desc limit least(greatest(coalesce(p_limit,50),1),200)
 ) x),'[]'::jsonb);
end;$fn$;
create or replace function public.bc_whatsapp_admin_log(p_limit integer default 50)
returns jsonb language sql stable security invoker set search_path=''
as $fn$select private.bc_whatsapp_admin_log_impl($1);$fn$;

create or replace function private.bc_whatsapp_admin_set_client_opt_in_impl(
  p_cliente_id uuid,p_opt_in boolean,p_source text default 'gestao')
returns boolean language plpgsql security definer set search_path=''
as $fn$declare v_phone text;
begin
 if auth.uid() is null or not private.is_bc_admin() then
  raise exception 'Acesso negado.' using errcode='42501'; end if;
 update public.clientes set
   whatsapp_opt_in_at=case when p_opt_in then now() else whatsapp_opt_in_at end,
   whatsapp_opt_in_source=case when p_opt_in then left(coalesce(p_source,'gestao'),60)
                               else whatsapp_opt_in_source end,
   whatsapp_opt_out_at=case when p_opt_in then null else now() end
 where id=p_cliente_id
 returning private.bc_whatsapp_normalize_phone(telefone) into v_phone;
 if not found then
  raise exception 'Cliente não encontrada.' using errcode='22023'; end if;
 if p_opt_in and v_phone is not null then
  delete from private.bc_whatsapp_opt_outs where phone=v_phone;
 end if;
 insert into public.audit_log(actor_user_id,action,entity_type,entity_id,new_data)
 values (auth.uid(),'whatsapp_client_opt_in','clientes',p_cliente_id,
   jsonb_build_object('opt_in',p_opt_in));
 return p_opt_in;
end;$fn$;
create or replace function public.bc_whatsapp_admin_set_client_opt_in(
  p_cliente_id uuid,p_opt_in boolean,p_source text default 'gestao')
returns boolean language sql security invoker set search_path=''
as $fn$select private.bc_whatsapp_admin_set_client_opt_in_impl($1,$2,$3);$fn$;

do $acl$declare sig text;begin
 foreach sig in array array[
  'bc_whatsapp_admin_get()',
  'bc_whatsapp_admin_save_staff(uuid,text,boolean,boolean,boolean)',
  'bc_whatsapp_admin_set_enabled(boolean,text)',
  'bc_whatsapp_admin_log(integer)',
  'bc_whatsapp_admin_set_client_opt_in(uuid,boolean,text)'
 ] loop
  execute 'revoke all on function public.'||sig||' from public,anon';
  execute 'grant execute on function public.'||sig||' to authenticated';
  execute 'revoke all on function private.'||replace(sig,'(','_impl(')||' from public,anon';
  execute 'grant execute on function private.'||replace(sig,'(','_impl(')||' to authenticated';
 end loop;
 foreach sig in array array[
  'bc_whatsapp_claim()','bc_whatsapp_is_current(uuid,uuid)',
  'bc_whatsapp_finish(uuid,uuid,text,text,text)',
  'bc_whatsapp_record_event(jsonb)'
 ] loop
  execute 'revoke all on function public.'||sig||' from public,anon,authenticated';
  execute 'grant execute on function public.'||sig||' to service_role';
 end loop;
end;$acl$;
revoke all on function private.bc_whatsapp_enqueue_appointment(uuid,text),
  private.bc_whatsapp_enqueue_daily_summaries(date),
  private.bc_whatsapp_agendamento_trigger(),
  private.bc_whatsapp_client_phone(public.agendamentos),
  private.bc_whatsapp_client_opted_in(public.agendamentos,text)
  from public,anon,authenticated;

-- Aceite na reserva pública: a caixinha opcional da agenda grava o opt-in
-- no próprio agendamento, já no insert, para o gatilho acima enxergar o
-- aceite ao enfileirar confirmação e lembrete. Sem aceite, grava false
-- explícito (nenhum aviso à cliente) e a reserva segue normalmente.
-- O parâmetro novo tem default false: chamadas antigas continuam válidas.
drop function if exists public.bc_public_agenda_book(text,text,uuid,uuid,timestamptz,text);
create or replace function public.bc_public_agenda_book(
  p_name text,
  p_phone text,
  p_professional_user_id uuid,
  p_procedimento_id uuid,
  p_inicio timestamptz,
  p_origin_hash text,
  p_whatsapp_opt_in boolean default false
)
returns jsonb language plpgsql security definer set search_path=''
as $fn$
declare
  v_name text:=nullif(trim(p_name),'');
  v_phone text:=nullif(trim(p_phone),'');
  v_phone_normalized text:=regexp_replace(coalesce(p_phone,''),'[^0-9]','','g');
  v_end timestamptz;
  v_id uuid;
  v_attempts integer;
begin
  if v_name is null or char_length(v_name)<2 or char_length(v_name)>160 then raise exception 'Nome inválido.' using errcode='22023'; end if;
  if char_length(v_phone_normalized)<10 or char_length(v_phone_normalized)>13 then raise exception 'WhatsApp inválido.' using errcode='22023'; end if;
  if p_origin_hash is null or char_length(p_origin_hash)<32 then raise exception 'Origem inválida.' using errcode='22023'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('bc-public-rate:'||p_origin_hash,42));
  -- Limite inicial: 10 tentativas de confirmação por 10 minutos por origem hash.
  select count(*)::integer into v_attempts
    from private.public_booking_rate_limits r
   where r.origin_hash=p_origin_hash
     and r.attempted_at>=now()-interval '10 minutes';
  if v_attempts>=10 then return jsonb_build_object('error_code','53300','error','rate_limit_exceeded'); end if;
  insert into private.public_booking_rate_limits(origin_hash) values(p_origin_hash);

  -- O sub-bloco preserva a tentativa quando o slot é recusado.
  begin
  v_end:=private.bc_schedule_assert_public_slot(p_professional_user_id,p_procedimento_id,p_inicio);
  insert into public.agendamentos(
    cliente_id,colaboradora_user_id,procedimento_id,inicio,fim,status,created_by,origem,booking_channel,
    public_booking_name,public_booking_phone,public_booking_phone_normalized,
    whatsapp_notice_opt_in,whatsapp_notice_opt_in_at
  ) values(
    null,p_professional_user_id,p_procedimento_id,p_inicio,v_end,'agendado',null,'agenda','site',
    v_name,v_phone,v_phone_normalized,
    coalesce(p_whatsapp_opt_in,false),
    case when p_whatsapp_opt_in then now() end
  ) returning id into v_id;
  exception when exclusion_violation or invalid_parameter_value then
    return jsonb_build_object('error_code',sqlstate,'error',sqlerrm);
  end;
  return jsonb_build_object('appointment_id',v_id,'start_at',p_inicio,'end_at',v_end);
end;$fn$;
revoke all on function public.bc_public_agenda_book(text,text,uuid,uuid,timestamptz,text,boolean)
  from public,anon,authenticated;
grant execute on function public.bc_public_agenda_book(text,text,uuid,uuid,timestamptz,text,boolean)
  to service_role;

drop function if exists private.bc_public_agenda_book_v2_impl(uuid,text,text,uuid,uuid,timestamptz,text);
drop function if exists public.bc_public_agenda_book_v2(uuid,text,text,uuid,uuid,timestamptz,text);
create or replace function private.bc_public_agenda_book_v2_impl(
  p_request_key uuid,p_name text,p_phone text,p_professional_user_id uuid,p_procedimento_id uuid,p_inicio timestamptz,p_origin_hash text,
  p_whatsapp_opt_in boolean default false
) returns jsonb language plpgsql security definer set search_path='' as $fn$
declare fingerprint text; previous private.public_booking_requests%rowtype; result jsonb; current_booking public.agendamentos%rowtype;
begin
  if p_request_key is null then raise exception 'Tentativa inválida.' using errcode='22023'; end if;
  fingerprint:=encode(extensions.digest(convert_to(jsonb_build_array(
    regexp_replace(trim(p_name),'\s+',' ','g'),regexp_replace(coalesce(p_phone,''),'[^0-9]','','g'),
    p_professional_user_id,p_procedimento_id,p_inicio,coalesce(p_whatsapp_opt_in,false))::text,'UTF8'),'sha256'),'hex');
  perform pg_advisory_xact_lock(hashtextextended('bc-booking-request:'||p_request_key::text,61));
  select * into previous from private.public_booking_requests where request_key=p_request_key;
  if found then
    if previous.payload_hash is distinct from fingerprint then raise exception 'request_key_mismatch' using errcode='23505'; end if;
    select * into current_booking from public.agendamentos where id=previous.appointment_id;
    if not found or current_booking.status in ('cancelado','faltou')
      or current_booking.inicio is distinct from p_inicio
      or current_booking.fim is distinct from (previous.confirmation->>'end_at')::timestamptz
      or current_booking.procedimento_id is distinct from p_procedimento_id
      or current_booking.colaboradora_user_id is distinct from p_professional_user_id then raise exception 'request_booking_changed' using errcode='55000'; end if;
    return previous.confirmation;
  end if;
  result:=public.bc_public_agenda_book(p_name,p_phone,p_professional_user_id,p_procedimento_id,p_inicio,p_origin_hash,coalesce(p_whatsapp_opt_in,false));
  if result ? 'error_code' then return result; end if;
  result:=result||jsonb_build_object('professional_id',p_professional_user_id,'procedure_id',p_procedimento_id,'procedure_name',(select nome from public.procedimentos where id=p_procedimento_id),
    'professional_name',(select display_name from public.staff_profiles where user_id=p_professional_user_id));
  insert into private.public_booking_requests(request_key,payload_hash,appointment_id,confirmation)
  values(p_request_key,fingerprint,(result->>'appointment_id')::uuid,result);
  return result;
end; $fn$;
create or replace function public.bc_public_agenda_book_v2(
  p_request_key uuid,p_name text,p_phone text,p_professional_user_id uuid,p_procedimento_id uuid,p_inicio timestamptz,p_origin_hash text,
  p_whatsapp_opt_in boolean default false
) returns jsonb language sql security invoker set search_path='' as $fn$ select private.bc_public_agenda_book_v2_impl($1,$2,$3,$4,$5,$6,$7,$8); $fn$;
revoke all on function private.bc_public_agenda_book_v2_impl(uuid,text,text,uuid,uuid,timestamptz,text,boolean),
  public.bc_public_agenda_book_v2(uuid,text,text,uuid,uuid,timestamptz,text,boolean)
  from public,anon,authenticated;
grant execute on function private.bc_public_agenda_book_v2_impl(uuid,text,text,uuid,uuid,timestamptz,text,boolean),
  public.bc_public_agenda_book_v2(uuid,text,text,uuid,uuid,timestamptz,text,boolean)
  to service_role;
