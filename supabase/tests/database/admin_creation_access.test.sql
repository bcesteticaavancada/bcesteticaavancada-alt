begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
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
