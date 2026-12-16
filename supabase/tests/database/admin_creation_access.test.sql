begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
-- Transactional preflight before migration registration.
-- An additional, opt-in workspace for active administrators. No profiles are granted here.
-- Preserve the read-only role, existing raw-data policies, function ACL and projected columns.
set local lock_timeout = '4s';
alter table public.staff_profiles add column pode_acessar_criacao boolean not null default false;

create or replace function private.bc_creation_list_impl(
  p_section text,p_offset integer default 0,p_search text default '',p_cliente_id uuid default null)
returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,public,auth,private as $$
declare q text; data jsonb; n bigint; term text:=coalesce(trim(p_search),'');
begin
  if auth.uid() is null or not exists(select 1 from public.staff_profiles
    where user_id=auth.uid() and active
      and (role='admin_criacao' or (role='admin' and pode_acessar_criacao))) then
    raise exception 'Acesso restrito ao Admin de Criação.' using errcode='42501';
  end if;
  if p_offset is null or p_offset<0 or p_offset>100000 or char_length(term)>80 then
    raise exception 'Consulta inválida.' using errcode='22023';
  end if;
  case p_section
    when 'agenda' then q:='select jsonb_build_object(''id'',t.id,''cliente_id'',t.cliente_id,''colaboradora_user_id'',t.colaboradora_user_id,''procedimento_id'',t.procedimento_id,''inicio'',t.inicio,''fim'',t.fim,''status'',t.status,''origem'',t.origem,''public_booking_name'',t.public_booking_name,''public_booking_phone'',t.public_booking_phone,''cliente'',coalesce(c.nome,t.public_booking_name),''profissional'',s.display_name,''procedimento'',p.nome) as row from public.agendamentos t left join public.clientes c on c.id=t.cliente_id left join public.staff_profiles s on s.user_id=t.colaboradora_user_id left join public.procedimentos p on p.id=t.procedimento_id';
    when 'clientes' then q:='select jsonb_build_object(''id'',t.id,''nome'',t.nome,''telefone'',t.telefone,''email'',t.email,''ativo'',t.ativo,''cpf'',t.cpf,''data_nascimento'',t.data_nascimento,''cep'',t.cep,''logradouro'',t.logradouro,''numero'',t.numero,''complemento'',t.complemento,''bairro'',t.bairro,''cidade'',t.cidade,''uf'',t.uf,''responsavel_nome'',t.responsavel_nome,''responsavel_cpf'',t.responsavel_cpf,''responsavel_parentesco'',t.responsavel_parentesco,''responsavel_telefone'',t.responsavel_telefone) as row from public.clientes t';
    when 'equipe' then q:='select jsonb_build_object(''user_id'',t.user_id,''display_name'',t.display_name,''role'',t.role,''active'',t.active,''atende_clientes'',t.atende_clientes,''profissao'',t.profissao,''conselho'',t.conselho,''registro_conselho'',t.registro_conselho,''pode_gerenciar_agendas'',t.pode_gerenciar_agendas,''pode_gerenciar_procedimentos'',t.pode_gerenciar_procedimentos,''procedure_scope'',t.procedure_scope) as row from public.staff_profiles t';
    when 'procedimentos' then q:='select jsonb_build_object(''id'',t.id,''nome'',t.nome,''ativo'',t.ativo,''duracao_padrao'',t.duracao_padrao,''access_mode'',t.access_mode,''versao'',v.version,''categoria'',v.categoria,''descricao'',v.descricao,''orientacoes_antes'',v.pre_guidance,''orientacoes_depois'',v.post_guidance,''exige_anamnese'',v.requires_general_anamnesis,''exige_foto'',v.requires_photo,''exige_lote'',v.requires_product_lot,''exige_equipamento'',v.requires_equipment) as row from public.procedimentos t left join public.procedure_versions v on v.id=t.current_version_id';
    when 'atendimentos' then q:='select jsonb_build_object(''id'',t.id,''cliente_id'',t.cliente_id,''profissional_user_id'',t.profissional_user_id,''agendamento_id'',t.agendamento_id,''status'',t.status,''treatment_date'',t.treatment_date,''queixa_dia'',t.queixa_dia,''objetivo'',t.objetivo,''avaliacao_profissional'',t.avaliacao_profissional,''regiao'',t.regiao,''resposta_imediata'',t.resposta_imediata,''intercorrencias_ato'',t.intercorrencias_ato,''orientacoes'',t.orientacoes,''retorno'',t.retorno,''evolucao'',t.evolucao,''feedback'',t.feedback,''observacoes'',t.observacoes,''started_at'',t.started_at,''finalized_at'',t.finalized_at,''cliente'',c.nome,''profissional'',s.display_name,''procedimento'',p.nome) as row from public.clinical_treatments t left join public.clientes c on c.id=t.cliente_id left join public.staff_profiles s on s.user_id=t.profissional_user_id left join public.procedimentos p on p.id=t.procedimento_id';
    when 'anamneses' then q:='select jsonb_build_object(''id'',t.id,''cliente_id'',t.cliente_id,''version'',t.version,''status'',t.status,''source'',t.source,''reviewed_at'',t.reviewed_at,''finalized_at'',t.finalized_at,''valid_until'',t.valid_until,''created_at'',t.created_at,''cliente'',c.nome) as row from public.anamneses_gerais t left join public.clientes c on c.id=t.cliente_id';
    when 'preanamneses' then q:='select jsonb_build_object(''id'',t.id,''cliente_id'',t.cliente_id,''created_at'',t.created_at,''status'',t.status,''patient_name'',t.patient_name,''patient_phone'',t.patient_phone,''procedure'',t.procedure,''reviewed_at'',t.reviewed_at) as row from public.bc_pre_anamneses t';
    when 'documentos' then q:='select jsonb_build_object(''id'',t.id,''cliente_id'',t.cliente_id,''document_type'',t.document_type,''document_code'',t.document_code,''document_version'',t.document_version,''status'',t.status,''profissional_nome'',t.profissional_nome,''generated_at'',t.generated_at,''created_at'',t.created_at,''cliente'',c.nome) as row from public.clinical_documents t left join public.clientes c on c.id=t.cliente_id';
    when 'alertas' then q:='select jsonb_build_object(''id'',t.id,''cliente_id'',t.cliente_id,''level'',t.level,''origin_type'',t.origin_type,''description'',t.description,''active'',t.active,''created_at'',t.created_at,''cliente'',c.nome) as row from public.clinical_alerts t left join public.clientes c on c.id=t.cliente_id';
    when 'produtos' then q:='select jsonb_build_object(''id'',t.id,''name'',t.name,''manufacturer'',t.manufacturer,''category'',t.category,''default_unit'',t.default_unit,''tracks_lot'',t.tracks_lot,''active'',t.active) as row from public.clinical_products t';
    when 'lotes' then q:='select jsonb_build_object(''id'',t.id,''product_id'',t.product_id,''lot_code'',t.lot_code,''expires_on'',t.expires_on,''active'',t.active,''produto'',p.name) as row from public.clinical_product_lots t left join public.clinical_products p on p.id=t.product_id';
    when 'equipamentos' then q:='select jsonb_build_object(''id'',t.id,''name'',t.name,''manufacturer'',t.manufacturer,''model'',t.model,''internal_code'',t.internal_code,''serial_number'',t.serial_number,''active'',t.active) as row from public.clinical_equipment t';
    when 'disponibilidade' then q:='select jsonb_build_object(''id'',t.id,''professional_user_id'',t.professional_user_id,''local_date'',t.local_date,''enabled'',t.enabled,''start_time'',t.start_time,''end_time'',t.end_time,''profissional'',s.display_name) as row from public.professional_availability_days t left join public.staff_profiles s on s.user_id=t.professional_user_id';
    when 'bloqueios' then q:='select jsonb_build_object(''id'',t.id,''professional_user_id'',t.professional_user_id,''starts_at'',t.starts_at,''ends_at'',t.ends_at,''block_type'',t.block_type,''profissional'',s.display_name) as row from public.professional_schedule_blocks t left join public.staff_profiles s on s.user_id=t.professional_user_id';
    when 'intercorrencias' then q:='select jsonb_build_object(''id'',t.id,''cliente_id'',t.cliente_id,''treatment_id'',t.treatment_id,''moment'',t.moment,''severity'',t.severity,''description'',t.description,''action_taken'',t.action_taken,''status'',t.status,''occurred_at'',t.occurred_at,''closed_at'',t.closed_at,''cliente'',c.nome) as row from public.clinical_intercurrences t left join public.clientes c on c.id=t.cliente_id';
    when 'auditoria' then q:='select jsonb_build_object(''id'',t.id,''actor_user_id'',t.actor_user_id,''action'',t.action,''entity_type'',t.entity_type,''entity_id'',t.entity_id,''created_at'',t.created_at,''responsavel'',s.display_name) as row from public.audit_log t left join public.staff_profiles s on s.user_id=t.actor_user_id where t.action in (''cliente_created'',''cliente_updated'',''cliente_archived'',''cliente_reactivated'',''agendamento_created'',''agendamento_updated'',''agendamento_status_changed'',''clinical_treatment_finalized'',''clinical_treatment_started'',''staff_onboarding_configured'') and t.entity_type in (''clientes'',''agendamentos'',''clinical_treatments'',''staff_profiles'')';
    else raise exception 'Área de consulta inválida.' using errcode='22023';
  end case;
  -- Only the fixed query above is interpolated; all user filters stay bound parameters.
  execute 'select count(*) from ('||q||') r where ($1='''' or strpos(lower(r.row::text),lower($1))>0) and ($2 is null or r.row->>''cliente_id''=$2::text)'
    into n using term,p_cliente_id;
  execute 'select coalesce(jsonb_agg(row order by coalesce(row->>''inicio'',row->>''local_date'',row->>''starts_at'',row->>''treatment_date'',row->>''created_at'',row->>''nome'',row->>''name'',row->>''display_name''),row->>''id'',row->>''user_id''),''[]''::jsonb) from (select row from ('||q||') r where ($1='''' or strpos(lower(r.row::text),lower($1))>0) and ($2 is null or r.row->>''cliente_id''=$2::text) order by coalesce(row->>''inicio'',row->>''local_date'',row->>''starts_at'',row->>''treatment_date'',row->>''created_at'',row->>''nome'',row->>''name'',row->>''display_name''),row->>''id'',row->>''user_id'' limit 50 offset $3) page'
    into data using term,p_cliente_id,p_offset;
  return jsonb_build_object('rows',data,'total',n,'offset',p_offset,'limit',50,'has_more',p_offset+50<n);
end $$;

\ir ../fixtures/agenda.psql

-- All identities and records are synthetic and transaction-scoped.
select is((select count(*) from public.staff_profiles where pode_acessar_criacao),0::bigint,'Permission is opt-in');
select set_config('request.jwt.claim.sub',pg_temp.f('admin')::text,true);
set local role authenticated;
select is(private.is_bc_admin(),true,'Existing administrator stays active');
select throws_ok($$select public.bc_creation_list('clientes')$$,'42501','Acesso restrito ao Admin de Criação.','No access from administrator role alone');
reset role;

update public.staff_profiles set role='admin_criacao',atende_clientes=false,
  pode_gerenciar_agendas=false,pode_gerenciar_procedimentos=false,procedure_scope='explicit'
where user_id=pg_temp.f('ordinary');
select set_config('request.jwt.claim.sub',pg_temp.f('ordinary')::text,true);
set local role authenticated;
select is(private.is_bc_admin(),false,'Read-only profile remains isolated');
select is(jsonb_array_length(public.bc_creation_list('clientes')->'rows'),1,'Standalone workspace remains operational');
reset role;
update public.staff_profiles set role='admin',pode_acessar_criacao=true where user_id=pg_temp.f('ordinary');
set local role authenticated;
select is(private.is_bc_admin(),true,'Administrator role recognized');
select is(private.is_bc_creation_identity(),false,'Dual access does not remove administrator rights');
select is((select count(*) from public.clientes where id=pg_temp.f('client')),1::bigint,'Administrative access remains available');
select is(jsonb_array_length(public.bc_creation_list('clientes')->'rows'),1,'Same account can consult the workspace');
select ok(not ((public.bc_creation_list('procedimentos')->'rows'->0) ? 'base_price'),'Creation projection stays limited');
select is((select atende_clientes from public.staff_profiles where user_id=auth.uid()),false,'Does not start offering appointments');
select throws_ok($$select public.bc_creation_list('pagamentos')$$,'22023','Área de consulta inválida.','Creation does not add finance queries');
reset role;

update public.staff_profiles set pode_acessar_criacao=false where user_id=pg_temp.f('ordinary');
set local role authenticated;
select throws_ok($$select public.bc_creation_list('clientes')$$,'42501','Acesso restrito ao Admin de Criação.','Revocation takes immediate effect');
select is(private.is_bc_admin(),true,'Revoking workspace leaves management intact');
reset role;
update public.staff_profiles set pode_acessar_criacao=true,active=false where user_id=pg_temp.f('ordinary');
set local role authenticated;
select throws_ok($$select public.bc_creation_list('clientes')$$,'42501','Acesso restrito ao Admin de Criação.','Inactive administrator denied');
select is(private.is_bc_admin(),false,'Inactive account denied management');
reset role;
update public.staff_profiles set role='colaborador',active=true where user_id=pg_temp.f('ordinary');
set local role authenticated;
select throws_ok($$select public.bc_creation_list('clientes')$$,'42501','Acesso restrito ao Admin de Criação.','Flag has no effect for ordinary staff');
reset role;
update public.staff_profiles set role='admin_criacao',pode_acessar_criacao=false where user_id=pg_temp.f('ordinary');
set local role authenticated;
select is(private.is_bc_admin(),false,'Rollback removes administrative privileges');
select is(jsonb_array_length(public.bc_creation_list('clientes')->'rows'),1,'Rollback restores read-only access');
reset role;
select * from finish();
rollback;
