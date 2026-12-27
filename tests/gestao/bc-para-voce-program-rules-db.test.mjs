// Validação local das migrations do BC para Você em PGlite, com stubs das
// tabelas/papéis do Supabase e somente dados fictícios. Nenhum banco real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const migrationsDir = new URL('../../supabase/migrations/', import.meta.url);
const CLIENTE = 'a1000000-0000-4000-8000-000000000101';
const CLIENTE2 = 'a1000000-0000-4000-8000-000000000102';
const PROC = 'a1000000-0000-4000-8000-000000000201';
const ADMIN = 'a1000000-0000-4000-8000-000000000301';

let treatmentSeq = 0;
async function finalize(db, { cliente = CLIENTE, amount = 1000, mode = 'fixed', cycle = null, finalPrice = null } = {}) {
  treatmentSeq += 1;
  const id = `a1000000-0000-4000-8000-${String(1000 + treatmentSeq).padStart(12, '0')}`;
  await db.query(
    `insert into public.clinical_treatments
       (id, cliente_id, procedimento_id, status, finalized_at, cycle_key,
        price_mode_snapshot, base_price_snapshot, final_price)
     values ($1, $2, $3, 'em_atendimento', null, $4, $5, $6, $7)`,
    [id, cliente, PROC, cycle, mode, amount, finalPrice]);
  await db.query(
    `update public.clinical_treatments
     set status = 'finalizado', finalized_at = now() where id = $1`, [id]);
  return id;
}

async function rpc(db, sql, params = []) {
  const { rows } = await db.query(sql, params);
  return rows[0][Object.keys(rows[0])[0]];
}
const summary = (db, cliente = CLIENTE) =>
  rpc(db, 'select public.bc_para_voce_staff_summary($1) as v', [cliente]);

test('regras aprovadas do Pontos BC: config, boas-vindas, resgate, validade e níveis', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema private; create schema extensions; create schema auth;
      create function extensions.digest(text, text) returns bytea
        language sql immutable as $$ select decode(repeat(md5($1), 2), 'hex') $$;
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create function private.is_bc_admin() returns boolean language sql stable as
        $$ select coalesce(current_setting('test.is_admin', true), '') = 'true' $$;
      create function private.is_bc_active_staff() returns boolean language sql stable as
        $$ select coalesce(current_setting('test.is_staff', true), '') = 'true' $$;
      create table public.clientes (id uuid primary key, ativo boolean not null default true);
      create table public.procedimentos (id uuid primary key);
      create table public.clinical_treatments (
        id uuid primary key, cliente_id uuid, procedimento_id uuid,
        status text, finalized_at timestamptz, cycle_key text,
        price_mode_snapshot text, base_price_snapshot numeric, final_price numeric);
      create table public.agendamentos (
        id uuid primary key default gen_random_uuid(), cliente_id uuid,
        status text, inicio timestamptz);
      create table public.audit_log (
        id uuid primary key default gen_random_uuid(), actor_user_id uuid,
        action text not null, entity_type text not null, entity_id uuid not null,
        old_data jsonb, new_data jsonb, created_at timestamptz not null default now());
      select set_config('test.is_admin', 'true', false);
      select set_config('test.is_staff', 'true', false);
      select set_config('request.jwt.claim.sub', '${ADMIN}', false);
    `);
    for (const name of [
      '20261226195001_bc_client_portal.sql',
      '20261226195002_bc_para_voce_membership_and_points.sql',
      '20261226195003_bc_para_voce_mixed_points_homologation.sql',
      '20261226195004_bc_para_voce_program_rules.sql',
    ]) {
      await db.exec(await readFile(new URL(name, migrationsDir), 'utf8'));
    }
    await db.query('insert into public.procedimentos(id) values ($1)', [PROC]);
    await db.query('insert into public.clientes(id) values ($1), ($2)', [CLIENTE, CLIENTE2]);

    // Programa nasce desligado, com o seed aprovado e editável.
    const config = await rpc(db, 'select public.bc_para_voce_get_program_config() as v');
    assert.equal(config.automatic_enabled, false);
    assert.equal(config.effective_at, null);
    assert.equal(Number(config.points_per_real), 1);
    assert.equal(config.redeem_points, 1000);
    assert.equal(config.redeem_value_cents, 5000);
    assert.equal(config.validity_months, 12);
    assert.equal(config.welcome_points, 500);
    assert.equal(config.diamond_campaign_key, '1-ano-diamond');
    assert.equal(config.anti_accumulation_enabled, true);
    assert.equal(config.package_points_per_session, true);
    assert.deepEqual(config.levels.map((l) => [l.key, l.threshold]), [
      ['adesao', 0], ['bronze', 1000], ['prata', 2000],
      ['ouro', 4000], ['perola', 6000], ['diamante', 10000],
    ]);
    assert.match(config.levels[1].benefit, /Avaliação gratuita/);
    assert.match(config.levels[5].benefit, /concierge/);

    // Desligado: conclusão não credita e ativação não paga boas-vindas.
    await finalize(db, { amount: 1000 });
    let view = await summary(db);
    assert.equal(view.available_points, 0);
    assert.equal(view.program_enabled, false);
    let activation = await rpc(db,
      'select public.bc_para_voce_activate_account($1) as v', [CLIENTE]);
    assert.equal(activation.welcome_points_credited, 0);
    assert.equal(activation.welcome_awarded, false);

    // Liga o programa (só neste banco fictício) e ativa: boas-vindas uma vez.
    await db.exec(`update private.bc_para_voce_program_settings
      set automatic_enabled = true, effective_at = now() - interval '1 minute'`);
    activation = await rpc(db,
      'select public.bc_para_voce_activate_account($1) as v', [CLIENTE]);
    assert.equal(activation.welcome_points_credited, 500);
    activation = await rpc(db,
      'select public.bc_para_voce_activate_account($1) as v', [CLIENTE]);
    assert.equal(activation.welcome_points_credited, 0, 'boas-vindas uma única vez');
    view = await summary(db);
    assert.equal(view.account_state, 'ativo');
    assert.equal(view.available_points, 500);
    assert.equal(view.level, 'adesao');

    // Crédito por atendimento usa points_per_real da configuração.
    await finalize(db, { amount: 600 });
    view = await summary(db);
    assert.equal(view.available_points, 1100);
    assert.equal(view.lifetime_points, 1100);
    assert.equal(view.level, 'bronze');
    assert.match(view.benefit, /Avaliação gratuita/);
    assert.equal(view.next_level, 'prata');
    assert.equal(view.points_to_next, 900);
    assert.ok(view.expires_at, 'resumo informa a próxima expiração');

    // Pacote pontua por sessão concluída; desligando a opção, volta a pendente.
    await finalize(db, { amount: 400, cycle: 'pacote-ficticio', finalPrice: 400 });
    view = await summary(db);
    assert.equal(view.available_points, 1500);
    assert.equal(view.pending_count, 0);
    await rpc(db, 'select public.bc_para_voce_update_program_config($1::jsonb) as v',
      [JSON.stringify({ package_points_per_session: false })]);
    await finalize(db, { amount: 400, cycle: 'pacote-ficticio', finalPrice: 400 });
    view = await summary(db);
    assert.equal(view.available_points, 1500);
    assert.equal(view.pending_count, 1);
    await rpc(db, 'select public.bc_para_voce_update_program_config($1::jsonb) as v',
      [JSON.stringify({ package_points_per_session: true })]);

    // Anti-acúmulo Diamond bloqueia; outra campanha e sem campanha passam.
    await assert.rejects(rpc(db,
      'select public.bc_para_voce_redeem_points($1, 1, $2, $3) as v',
      [CLIENTE, 'resgate-diamond', '1-ano-diamond']), /não acumulam/);

    // Resgate de 1 bloco = 1.000 pontos = R$ 50; repetir a chave não debita.
    const redeem = await rpc(db,
      'select public.bc_para_voce_redeem_points($1, 1, $2, $3) as v',
      [CLIENTE, 'resgate-1', null]);
    assert.equal(redeem.redeemed_points, 1000);
    assert.equal(redeem.value_cents, 5000);
    assert.equal(redeem.available_points, 500);
    assert.equal(redeem.replayed, false);
    const replay = await rpc(db,
      'select public.bc_para_voce_redeem_points($1, 1, $2, $3) as v',
      [CLIENTE, 'resgate-1', null]);
    assert.equal(replay.replayed, true);
    assert.equal(replay.available_points, 500, 'idempotência não debita duas vezes');
    view = await summary(db);
    assert.equal(view.lifetime_points, 1500, 'resgate não rebaixa o nível');
    assert.equal(view.level, 'bronze');

    // Saldo insuficiente e chave de outra cliente são recusados.
    await assert.rejects(rpc(db,
      'select public.bc_para_voce_redeem_points($1, 1, $2, $3) as v',
      [CLIENTE, 'resgate-2', null]), /insuficiente/);
    await assert.rejects(rpc(db,
      'select public.bc_para_voce_redeem_points($1, 1, $2, $3) as v',
      [CLIENTE2, 'resgate-1', null]), /já utilizada/);

    // Expiração derruba o saldo disponível, nunca o nível nem abaixo de zero.
    await db.exec(`update private.bc_para_voce_point_events
      set expires_at = now() - interval '1 day'
      where cliente_id = '${CLIENTE}' and event_type in ('credit', 'welcome')`);
    view = await summary(db);
    assert.equal(view.available_points, 0);
    assert.equal(view.lifetime_points, 1500);
    assert.equal(view.level, 'bronze');

    // Crédito novo renova a validade dos créditos ainda vigentes.
    await finalize(db, { cliente: CLIENTE2, amount: 100 });
    await db.exec(`update private.bc_para_voce_point_events
      set expires_at = now() + interval '10 days'
      where cliente_id = '${CLIENTE2}' and event_type = 'credit'`);
    await finalize(db, { cliente: CLIENTE2, amount: 100 });
    const renewed = await rpc(db, `select min(expires_at) > now() + interval '11 months' as v
      from private.bc_para_voce_point_events where cliente_id = $1`, [CLIENTE2]);
    assert.equal(renewed, true, 'validade renova a cada atendimento');

    // Configuração manda: taxa, bloco de resgate e limiar de nível editáveis.
    await rpc(db, 'select public.bc_para_voce_update_program_config($1::jsonb) as v',
      [JSON.stringify({ points_per_real: 2, redeem_points: 100, redeem_value_cents: 1000 })]);
    await finalize(db, { cliente: CLIENTE2, amount: 100 });
    view = await summary(db, CLIENTE2);
    assert.equal(view.lifetime_points, 400, '2 pontos por real após editar a configuração');
    const smallRedeem = await rpc(db,
      'select public.bc_para_voce_redeem_points($1, 1, $2, $3) as v',
      [CLIENTE2, 'resgate-pequeno', 'outra-campanha']);
    assert.equal(smallRedeem.redeemed_points, 100);
    assert.equal(smallRedeem.value_cents, 1000);
    await rpc(db,
      'select public.bc_para_voce_update_level($1, $2, $3, $4, $5) as v',
      ['bronze', 'Bronze', 300, 'Benefício editado fictício', 1]);
    view = await summary(db, CLIENTE2);
    assert.equal(view.level, 'bronze');
    assert.equal(view.benefit, 'Benefício editado fictício');

    // Editor não liga o programa; colaboradora não edita configuração.
    await assert.rejects(rpc(db,
      'select public.bc_para_voce_update_program_config($1::jsonb) as v',
      [JSON.stringify({ automatic_enabled: true })]), /não é editável/);
    await db.exec(`select set_config('test.is_admin', 'false', false)`);
    await assert.rejects(rpc(db,
      'select public.bc_para_voce_get_program_config() as v'), /administração/);
    await assert.rejects(rpc(db,
      'select public.bc_para_voce_update_program_config($1::jsonb) as v',
      [JSON.stringify({ welcome_points: 999 })]), /administração/);
    await db.exec(`select set_config('test.is_admin', 'true', false)`);

    // Auditoria registrou configuração, nível, ativação e resgate.
    const actions = await rpc(db, `select jsonb_agg(distinct action) as v
      from public.audit_log`);
    for (const action of [
      'bc_para_voce_program_config_updated', 'bc_para_voce_level_updated',
      'bc_para_voce_account_activated', 'bc_para_voce_points_redeemed',
    ]) assert.ok(actions.includes(action), `auditoria: ${action}`);

    // anon não executa as RPCs novas nem lê as tabelas privadas.
    const anonGrants = await rpc(db, `select count(*)::int as v from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname like 'bc_para_voce_%'
        and has_function_privilege('anon', p.oid, 'execute')`);
    assert.equal(anonGrants, 0);
  } finally {
    await db.close();
  }
});
