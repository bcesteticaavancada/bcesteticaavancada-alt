begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir ../fixtures/agenda.psql

select ok(not has_function_privilege('anon','public.bc_agendamento_manual_create(text,uuid,timestamptz)','EXECUTE'),'Site não cria reserva manual');
select ok(not has_function_privilege('anon','public.bc_agendamento_manual_update(uuid,text,timestamptz,timestamptz,uuid,uuid,text)','EXECUTE'),'Site não edita reserva manual');

select set_config('request.jwt.claim.sub',pg_temp.f('ordinary')::text,true);
set local role authenticated;
select throws_ok(format('select public.bc_agendamento_manual_create(%L,%L,%L)','Pessoa CI',pg_temp.f('worker'),(select slot from test_clock)),'42501','Acesso negado à agenda.','Colaboradora comum não agenda para outra');
reset role;

select set_config('request.jwt.claim.sub',pg_temp.f('chief')::text,true);
set local role authenticated;
insert into fixture values('manual',public.bc_agendamento_manual_create(' Pessoa CI ',pg_temp.f('worker'),(select slot from test_clock)));
select throws_ok(format('select public.bc_agendamento_manual_create(%L,%L,%L)','Outra Pessoa CI',pg_temp.f('worker'),(select slot from test_clock)),'23P01','slot_unavailable','Reserva simples não duplica horário');
select throws_ok(format('select public.bc_agendamento_create(%L,%L,%L,%L)',pg_temp.f('client'),pg_temp.f('worker'),pg_temp.f('procedure'),(select slot from test_clock)),'23P01','slot_unavailable','Reserva completa respeita a reserva simples');
select ok(public.bc_agenda_list((select slot-interval '1 minute' from test_clock),(select slot+interval '2 hours' from test_clock),'internal') @> jsonb_build_array(jsonb_build_object('id',pg_temp.f('manual'),'manual_booking_name','Pessoa CI')),'Nome aparece na agenda interna');
select throws_ok(format('select public.bc_set_agendamento_status(%L,%L)',pg_temp.f('manual'),'atendido'),'55000','Cadastro da cliente precisa ser vinculado antes do atendimento.','Reserva não permite conclusão clínica sem cadastro');
reset role;

select is((select count(*)::integer from public.clientes),1,'Não duplica nem fabrica cadastro');
select ok((select cliente_id is null and procedimento_id is null and booking_channel='internal' and fim-inicio=interval '1 hour' from public.agendamentos where id=pg_temp.f('manual')),'Somente nome, agenda e horário reservam uma hora');

select set_config('request.jwt.claim.sub',pg_temp.f('ordinary')::text,true);
set local role authenticated;
select is(jsonb_array_length(public.bc_agenda_list((select slot-interval '1 minute' from test_clock),(select slot+interval '2 hours' from test_clock),'internal')),0,'Nome da agenda alheia não é exibido');
select throws_ok(format('select public.bc_agendamento_manual_update(%L,%L,%L,null,null,null,null)',pg_temp.f('manual'),'Pessoa CI',(select slot+interval '2 hours' from test_clock)),'42501','Acesso negado ao agendamento.','Colaboradora comum não remarca agenda alheia');
reset role;

select set_config('request.jwt.claim.sub',pg_temp.f('worker')::text,true);
set local role authenticated;
select lives_ok(format('select public.bc_agendamento_manual_update(%L,%L,%L,null,null,null,null)',pg_temp.f('manual'),'Pessoa CI',(select slot+interval '2 hours' from test_clock)),'Profissional remarca pelo horário');
select lives_ok(format('select public.bc_agendamento_manual_update(%L,%L,%L,null,%L,%L,null)',pg_temp.f('manual'),'Pessoa CI',(select slot+interval '2 hours' from test_clock),pg_temp.f('procedure'),pg_temp.f('client')),'Completa a reserva com vínculos explícitos');
reset role;
select ok((select cliente_id=pg_temp.f('client') and procedimento_id=pg_temp.f('procedure') and fim-inicio=interval '30 minutes' from public.agendamentos where id=pg_temp.f('manual')),'Completar a reserva redefine a duração sem duplicar o compromisso');

set local role authenticated;
select lives_ok(format('select public.bc_set_agendamento_status(%L,%L)',pg_temp.f('manual'),'cancelado'),'Permite cancelar pelo fluxo existente');
select lives_ok(format('select public.bc_agendamento_manual_create(%L,%L,%L)','Pessoa CI 2',pg_temp.f('worker'),(select slot+interval '2 hours' from test_clock)),'Cancelamento libera o intervalo');
reset role;
select * from finish();
rollback;
