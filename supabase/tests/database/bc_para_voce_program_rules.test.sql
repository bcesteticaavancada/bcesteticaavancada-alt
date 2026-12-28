-- Regras aprovadas do Pontos BC em banco isolado, só com dados fictícios.
-- O programa é ligado apenas dentro desta transação revertida por ROLLBACK.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
\ir ../fixtures/agenda.psql

select is((select automatic_enabled from private.bc_para_voce_program_settings where singleton), false,
  'Programa nasce desligado');
select is((select effective_at from private.bc_para_voce_program_settings where singleton), null,
  'Programa nasce sem data efetiva');
select is((select redeem_points from private.bc_para_voce_program_settings where singleton), 1000,
  'Seed de resgate: 1.000 pontos');
select is((select redeem_value_cents from private.bc_para_voce_program_settings where singleton), 5000,
  'Seed de resgate: R$ 50 por bloco');
select is((select welcome_points from private.bc_para_voce_program_settings where singleton), 500,
  'Seed de boas-vindas: 500 pontos');
select is((select count(*)::integer from private.bc_para_voce_levels), 6,
  'Seed de níveis: adesão a Diamante');
select ok(not has_table_privilege('authenticated', 'private.bc_para_voce_levels', 'SELECT'),
  'Níveis só pela RPC');
select ok(not has_function_privilege('anon', 'public.bc_para_voce_redeem_points(uuid, integer, text, text)', 'EXECUTE'),
  'Resgate indisponível ao público');
select ok(not has_function_privilege('anon', 'public.bc_para_voce_get_program_config()', 'EXECUTE'),
  'Configuração indisponível ao público');

select set_config('request.jwt.claim.sub', pg_temp.f('worker')::text, true);
set local role authenticated;
select throws_ok('select public.bc_para_voce_get_program_config()',
  '42501', 'Acesso restrito à administração da clínica.',
  'Colaboradora não lê a configuração do programa');
select throws_ok('select public.bc_para_voce_update_program_config(''{"welcome_points":999}''::jsonb)',
  '42501', 'Acesso restrito à administração da clínica.',
  'Colaboradora não edita a configuração do programa');
select is(public.bc_para_voce_activate_account(pg_temp.f('client'))->>'welcome_points_credited',
  '0', 'Ativar com o programa desligado não paga boas-vindas');
reset role;

update private.bc_para_voce_program_settings
set automatic_enabled = true, effective_at = now() - interval '1 minute';

select set_config('request.jwt.claim.sub', pg_temp.f('worker')::text, true);
set local role authenticated;
select is(public.bc_para_voce_activate_account(pg_temp.f('client'))->>'welcome_points_credited',
  '500', 'Boas-vindas creditadas na ativação com o programa ligado');
select is(public.bc_para_voce_activate_account(pg_temp.f('client'))->>'welcome_points_credited',
  '0', 'Boas-vindas uma única vez');
select is(public.bc_para_voce_staff_summary(pg_temp.f('client'))->>'available_points',
  '500', 'Saldo disponível inclui boas-vindas');
select throws_ok(format('select public.bc_para_voce_redeem_points(%L, 1, %L, %L)',
    pg_temp.f('client'), 'pgtap-diamond', '1-ano-diamond'),
  '22023', 'Pontos BC não acumulam com a campanha 1 Ano Diamond neste procedimento.',
  'Anti-acúmulo bloqueia resgate na campanha Diamond');
select throws_ok(format('select public.bc_para_voce_redeem_points(%L, 1, %L, null)',
    pg_temp.f('client'), 'pgtap-sem-saldo'),
  '22023', 'Saldo de Pontos BC insuficiente para o resgate.',
  'Resgate sem saldo é recusado');

insert into fixture values ('rules-visit', public.bc_treatment_create(
  pg_temp.f('client'), pg_temp.f('procedure'), public.bc_agendamento_create(
    pg_temp.f('client'), pg_temp.f('worker'), pg_temp.f('procedure'),
    (select slot from test_clock)
  )
));
reset role;
update public.clinical_treatments
set status = 'em_atendimento', objetivo = 'Teste de regras', regiao = 'Rosto'
where id = pg_temp.f('rules-visit');
update public.clinical_treatments set status = 'finalizado', finalized_at = now()
where id = pg_temp.f('rules-visit');
select is((select points from private.bc_para_voce_point_events
  where treatment_id = pg_temp.f('rules-visit')), 100,
  'Crédito usa a taxa configurada sobre o valor-base');
select ok((select expires_at > now() + interval '11 months'
  from private.bc_para_voce_point_events
  where treatment_id = pg_temp.f('rules-visit')),
  'Crédito nasce com a validade configurada');

-- Completa o saldo com regra manual deliberada e resgata um bloco.
select set_config('request.jwt.claim.sub', pg_temp.f('admin')::text, true);
set local role authenticated;
select is(public.bc_para_voce_set_point_rule(pg_temp.f('procedure'), 1000), 1000,
  'Admin define exceção manual para completar o saldo fictício');
select throws_ok('select public.bc_para_voce_update_program_config(''{"automatic_enabled":true}''::jsonb)',
  '22023', 'A ativação do programa não é editável nesta tela.',
  'Editor de regras não liga o programa');
reset role;
select set_config('request.jwt.claim.sub', pg_temp.f('worker')::text, true);
set local role authenticated;
insert into fixture values ('rules-visit-2', public.bc_treatment_create(
  pg_temp.f('client'), pg_temp.f('procedure'), public.bc_agendamento_create(
    pg_temp.f('client'), pg_temp.f('worker'), pg_temp.f('procedure'),
    (select slot + interval '1 hour' from test_clock)
  )
));
reset role;
update public.clinical_treatments
set status = 'em_atendimento', objetivo = 'Teste de regras', regiao = 'Rosto'
where id = pg_temp.f('rules-visit-2');
update public.clinical_treatments set status = 'finalizado', finalized_at = now()
where id = pg_temp.f('rules-visit-2');

select set_config('request.jwt.claim.sub', pg_temp.f('worker')::text, true);
set local role authenticated;
select is(public.bc_para_voce_staff_summary(pg_temp.f('client'))->>'available_points',
  '1600', 'Saldo soma boas-vindas e créditos vigentes');
select is(public.bc_para_voce_redeem_points(pg_temp.f('client'), 1, 'pgtap-resgate-1', null)->>'value_cents',
  '5000', 'Resgate de um bloco vale R$ 50');
select is(public.bc_para_voce_redeem_points(pg_temp.f('client'), 1, 'pgtap-resgate-1', null)->>'replayed',
  'true', 'Repetir a chave devolve o mesmo resgate');
select is(public.bc_para_voce_staff_summary(pg_temp.f('client'))->>'available_points',
  '600', 'Idempotência não debita duas vezes');
select is(public.bc_para_voce_staff_summary(pg_temp.f('client'))->>'level',
  'bronze', 'Resgate não rebaixa o nível');
reset role;

-- Expiração derruba o disponível, nunca o nível nem abaixo de zero.
update private.bc_para_voce_point_events
set expires_at = now() - interval '1 day'
where cliente_id = pg_temp.f('client') and event_type in ('credit', 'welcome');
select set_config('request.jwt.claim.sub', pg_temp.f('worker')::text, true);
set local role authenticated;
select is(public.bc_para_voce_staff_summary(pg_temp.f('client'))->>'available_points',
  '0', 'Pontos expirados saem do saldo disponível');
select is(public.bc_para_voce_staff_summary(pg_temp.f('client'))->>'lifetime_points',
  '1600', 'Acumulados na vida preservam o histórico');
reset role;

-- Limiar e benefício vêm da tabela editável.
select set_config('request.jwt.claim.sub', pg_temp.f('admin')::text, true);
set local role authenticated;
select is(public.bc_para_voce_update_level('bronze', 'Bronze', 2000,
    'Benefício fictício editado', 1)->>'threshold', '2000',
  'Admin edita o limiar do nível');
select is(public.bc_para_voce_staff_summary(pg_temp.f('client'))->>'level',
  'adesao', 'Resumo usa o limiar editado');
reset role;

select ok(exists (select 1 from public.audit_log
  where action = 'bc_para_voce_points_redeemed'), 'Auditoria registra o resgate');
select ok(exists (select 1 from public.audit_log
  where action = 'bc_para_voce_account_activated'), 'Auditoria registra a ativação');
select ok(exists (select 1 from public.audit_log
  where action = 'bc_para_voce_level_updated'), 'Auditoria registra o nível');

select * from finish();
rollback;
