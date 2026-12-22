-- Agenda manual: reserva interna pelo nome, sem criar cadastro ou atribuir um procedimento fictício.
-- Reutiliza agendamentos, escopo de equipe, serialização, bloqueios e agenda pública.
alter table public.agendamentos
  add column manual_booking_name text,
  alter column procedimento_id drop not null,
  drop constraint agendamentos_identity_by_origin_check,
  add constraint agendamentos_identity_by_origin_check check (
    (booking_channel='internal' and created_by is not null and
      ((manual_booking_name is null and cliente_id is not null and procedimento_id is not null)
       or (origem='interno' and manual_booking_name is not null
           and char_length(trim(manual_booking_name)) between 1 and 120 and fim is not null)))
    or (booking_channel='site' and manual_booking_name is null and procedimento_id is not null
        and nullif(trim(public_booking_name),'') is not null
        and nullif(trim(public_booking_phone),'') is not null
        and public_booking_phone_normalized is not null
        and public_booking_phone_normalized ~ '^[0-9]{10,13}$')
  ),
  add constraint agendamentos_manual_attended_complete_check check (
    manual_booking_name is null or status <> 'atendido'
    or (cliente_id is not null and procedimento_id is not null)
  );

comment on column public.agendamentos.manual_booking_name is
  'Nome informado em reserva interna; não confirma identidade clínica e não cria cadastro.';

create or replace function private.bc_schedule_effective_end(
  p_inicio timestamptz,
  p_fim timestamptz,
  p_procedimento_id uuid
)
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_duration integer;
  v_end timestamptz;
begin
  if p_inicio is null then
    raise exception 'Horário do agendamento inválido.' using errcode='22023';
  end if;

  if p_procedimento_id is null then
    -- Uma reserva interna sem tratamento definido ocupa uma hora por padrão.
    v_duration := 60;
  else
    select p.duracao_padrao into v_duration
      from public.procedimentos p
     where p.id=p_procedimento_id;
    if not found then
      raise exception 'Procedimento não encontrado.' using errcode='P0002';
    end if;
  end if;

  if p_fim is null and coalesce(v_duration,0)<=0 then
    raise exception 'Procedimento sem duração válida para agenda.' using errcode='22023';
  end if;

  v_end:=coalesce(p_fim,p_inicio+pg_catalog.make_interval(mins=>v_duration));
  if v_end<=p_inicio then
    raise exception 'Horário do agendamento inválido.' using errcode='22023';
  end if;
  return v_end;
end;
$$;

create or replace function private.bc_appointment_qualification_guard()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' then
    if new.procedimento_id is not distinct from old.procedimento_id and new.colaboradora_user_id is not distinct from old.colaboradora_user_id
      and new.inicio is not distinct from old.inicio and new.fim is not distinct from old.fim then return new; end if;
  end if;
  if new.procedimento_id is null
     and new.booking_channel='internal'
     and new.origem='interno'
     and nullif(trim(new.manual_booking_name),'') is not null then
    if not exists (select 1 from public.staff_profiles sp where sp.user_id=new.colaboradora_user_id and sp.active and sp.atende_clientes) then
      raise exception 'Profissional indisponível para agenda.' using errcode='22023';
    end if;
    return new;
  end if;
  if not private.bc_schedule_public_eligible(new.colaboradora_user_id,new.procedimento_id) then
    raise exception 'Profissional não autorizada para este procedimento.' using errcode='42501';
  end if;
  return new;
end; $$;

create or replace function private.bc_treatment_requires_linked_client()
returns trigger language plpgsql security definer set search_path=''
as $$
declare v_client uuid; v_procedure uuid;
begin
  if new.agendamento_id is null then return new; end if;
  select a.cliente_id,a.procedimento_id into v_client,v_procedure from public.agendamentos a where a.id=new.agendamento_id;
  if not found then raise exception 'Agendamento não encontrado.' using errcode='P0002'; end if;
  if v_client is null then raise exception 'Cadastro da cliente precisa ser vinculado antes do atendimento.' using errcode='55000'; end if;
  if v_procedure is null then raise exception 'Defina o procedimento da reserva antes do atendimento.' using errcode='55000'; end if;
  if new.cliente_id<>v_client then raise exception 'Cliente do atendimento não corresponde ao agendamento.' using errcode='42501'; end if;
  return new;
end;$$;

create or replace function private.bc_agenda_list_impl(p_from timestamptz,p_to timestamptz,p_origin text)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare v_user uuid:=auth.uid(); v_result jsonb;
begin
 if v_user is null or not private.is_bc_active_staff() then
   raise exception 'Acesso negado à agenda.' using errcode='42501';
 end if;
 if p_from is null or p_to is null or p_to<=p_from or p_origin is null or p_origin not in ('all','site','internal') then
   raise exception 'Filtro de agenda inválido.' using errcode='22023';
 end if;
 select coalesce(jsonb_agg(jsonb_build_object(
   'id',a.id,'cliente_id',a.cliente_id,'colaboradora_user_id',a.colaboradora_user_id,
   'procedimento_id',a.procedimento_id,'inicio',a.inicio,'fim',a.fim,'status',a.status,
   'origem',a.origem,'booking_channel',a.booking_channel,'public_booking_name',a.public_booking_name,'manual_booking_name',a.manual_booking_name,
   'public_booking_phone',a.public_booking_phone,'public_booking_phone_normalized',a.public_booking_phone_normalized,
   'observacao_administrativa',a.observacao_administrativa,
   'clientes',case when c.id is null then null else jsonb_build_object('id',c.id,'nome',c.nome,'telefone',c.telefone,'email',c.email) end,
   'procedimentos',jsonb_build_object('id',p.id,'nome',p.nome,'duracao_padrao',p.duracao_padrao)
 ) order by a.inicio,a.id),'[]'::jsonb) into v_result
 from public.agendamentos a
 left join public.clientes c on c.id=a.cliente_id
 left join public.procedimentos p on p.id=a.procedimento_id
 where a.inicio>=p_from and a.inicio<p_to
   and (a.colaboradora_user_id=v_user or private.bc_can_manage_all_agendas())
   and (p_origin='all' or a.booking_channel=p_origin);
 return v_result;
end;$$;

create or replace function private.bc_agendamento_manual_create_impl(
  p_nome text, p_professional_user_id uuid, p_inicio timestamptz
) returns uuid
language plpgsql security definer set search_path=''
as $$
declare
  v_user uuid := auth.uid();
  v_nome text := trim(coalesce(p_nome,''));
  v_end timestamptz;
  v_id uuid;
begin
  if v_user is null or not private.is_bc_active_staff() or not private.bc_schedule_can_manage(p_professional_user_id) then
    raise exception 'Acesso negado à agenda.' using errcode='42501';
  end if;
  if char_length(v_nome) not between 1 and 120 then
    raise exception 'Informe o nome da pessoa (até 120 caracteres).' using errcode='22023';
  end if;
  if not exists(select 1 from public.staff_profiles sp where sp.user_id=p_professional_user_id and sp.active and sp.atende_clientes) then
    raise exception 'Profissional indisponível para agenda.' using errcode='22023';
  end if;
  v_end := private.bc_agendamento_lock_and_assert_no_conflict(p_professional_user_id,null,p_inicio,null,null);
  insert into public.agendamentos(
    cliente_id,colaboradora_user_id,procedimento_id,inicio,fim,status,created_by,origem,booking_channel,manual_booking_name
  ) values(
    null,p_professional_user_id,null,p_inicio,v_end,'agendado',v_user,'interno','internal',v_nome
  ) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.bc_agendamento_manual_create(
  p_nome text, p_professional_user_id uuid, p_inicio timestamptz
) returns uuid
language sql security invoker set search_path=''
as $$ select private.bc_agendamento_manual_create_impl($1,$2,$3); $$;

create or replace function private.bc_agendamento_manual_update_impl(
  p_agendamento_id uuid, p_nome text, p_inicio timestamptz,
  p_fim timestamptz, p_procedimento_id uuid, p_cliente_id uuid, p_observacao text
) returns uuid
language plpgsql security definer set search_path=''
as $$
declare
  v_user uuid := auth.uid();
  v_a public.agendamentos%rowtype;
  v_nome text := trim(coalesce(p_nome,''));
  v_client uuid;
  v_requested_end timestamptz;
  v_end timestamptz;
begin
  if v_user is null or not private.is_bc_active_staff() then
    raise exception 'Acesso negado à agenda.' using errcode='42501';
  end if;
  select * into v_a from public.agendamentos where id=p_agendamento_id for update;
  if not found then raise exception 'Agendamento não encontrado.' using errcode='P0002'; end if;
  if not private.bc_schedule_can_manage(v_a.colaboradora_user_id) then
    raise exception 'Acesso negado ao agendamento.' using errcode='42501';
  end if;
  if v_a.manual_booking_name is null or v_a.booking_channel <> 'internal'
     or v_a.status <> 'agendado'
     or exists (select 1 from public.atendimentos a where a.agendamento_id=v_a.id)
     or exists (select 1 from public.clinical_treatments t where t.agendamento_id=v_a.id) then
    raise exception 'Esta reserva não pode ser editada pelo agendamento simples.' using errcode='55000';
  end if;
  if char_length(v_nome) not between 1 and 120 then
    raise exception 'Informe o nome da pessoa (até 120 caracteres).' using errcode='22023';
  end if;
  if v_a.cliente_id is not null and p_cliente_id is not null and v_a.cliente_id<>p_cliente_id then
    raise exception 'Reserva já vinculada a outro cadastro.' using errcode='55000';
  end if;
  v_client := coalesce(v_a.cliente_id,p_cliente_id);
  if v_client is not null and not exists(select 1 from public.clientes c where c.id=v_client and c.ativo) then
    raise exception 'Cliente não encontrado ou arquivado.' using errcode='P0002';
  end if;
  if p_procedimento_id is not null and not private.bc_schedule_public_eligible(v_a.colaboradora_user_id,p_procedimento_id) then
    raise exception 'Profissional não autorizada para este procedimento.' using errcode='42501';
  end if;
  -- Remarcação sem fim informado mantém a duração; novo procedimento usa sua duração padrão.
  v_requested_end := p_fim;
  if v_requested_end is null and p_procedimento_id is not distinct from v_a.procedimento_id then
    v_requested_end := p_inicio + (v_a.fim-v_a.inicio);
  end if;
  v_end := private.bc_agendamento_lock_and_assert_no_conflict(v_a.colaboradora_user_id,p_procedimento_id,p_inicio,v_requested_end,v_a.id);
  update public.agendamentos
    set manual_booking_name=v_nome,cliente_id=v_client,procedimento_id=p_procedimento_id,
        inicio=p_inicio,fim=v_end,observacao_administrativa=nullif(trim(p_observacao),''),updated_at=now()
    where id=v_a.id;
  return v_a.id;
end;
$$;

create or replace function public.bc_agendamento_manual_update(
  p_agendamento_id uuid, p_nome text, p_inicio timestamptz,
  p_fim timestamptz, p_procedimento_id uuid, p_cliente_id uuid, p_observacao text
) returns uuid
language sql security invoker set search_path=''
as $$ select private.bc_agendamento_manual_update_impl($1,$2,$3,$4,$5,$6,$7); $$;

revoke all on function private.bc_agendamento_manual_create_impl(text,uuid,timestamptz),
  public.bc_agendamento_manual_create(text,uuid,timestamptz),
  private.bc_agendamento_manual_update_impl(uuid,text,timestamptz,timestamptz,uuid,uuid,text),
  public.bc_agendamento_manual_update(uuid,text,timestamptz,timestamptz,uuid,uuid,text)
  from public,anon,authenticated;
grant execute on function private.bc_agendamento_manual_create_impl(text,uuid,timestamptz),
  public.bc_agendamento_manual_create(text,uuid,timestamptz),
  private.bc_agendamento_manual_update_impl(uuid,text,timestamptz,timestamptz,uuid,uuid,text),
  public.bc_agendamento_manual_update(uuid,text,timestamptz,timestamptz,uuid,uuid,text)
  to authenticated;
