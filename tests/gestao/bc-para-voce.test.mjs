import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import {
  bindBCParaVocePointRule,
  bindBCParaVoceProgramConfig,
  bindBCParaVoceSummary,
  renderBCParaVocePointRule,
  renderBCParaVocePointsScale,
} from '../../gestao/js/bc-para-voce-panel.js';
import { BC_LEVELS, rankBCProcedures, suggestBCPoints } from '../../gestao/js/bc-para-voce-scoring.js';
import { renderClientFolder } from '../../gestao/js/clientes-folder.js';

const nextTick = () => new Promise(resolve => setImmediate(resolve));

test('resumo interno do BC para Você consulta somente o cadastro aberto', async () => {
  const record = { id: 'cliente-teste', nome: 'Cliente fictícia', ativo: true };
  assert.doesNotMatch(renderClientFolder({ client: record }), /data-bc-para-voce/);
  const { document } = parseHTML(renderClientFolder({ client: record, canSeeBCParaVoce: true }));
  const host = document.querySelector('[data-bc-para-voce]');
  const calls = [];
  bindBCParaVoceSummary(host, {
    async rpc(name, params) {
      calls.push({ name, params });
      return { data: {
        account_state: 'ativacao_pendente', total_points: 2100, lifetime_points: 2100,
        available_points: 2100, level: 'prata', level_name: 'Prata',
        benefit: '5% de desconto em produtos + prioridade de horário',
        next_level_name: 'Ouro', points_to_next: 1900, pending_count: 1,
        expires_at: '2027-12-26T00:00:00Z', redeem_points: 1000,
        redeem_value_cents: 5000, welcome_awarded: false, program_enabled: true,
      } };
    },
  }, record.id);
  await nextTick();
  assert.deepEqual(calls, [{ name: 'bc_para_voce_staff_summary', params: { p_cliente_id: record.id } }]);
  assert.match(host.querySelector('[role=status]').textContent, /Ativação pendente · 2\.100 Pontos BC disponíveis \(2\.100 acumulados\) · Prata · 5% de desconto em produtos/);
  assert.match(host.querySelector('[role=status]').textContent, /Validade até/);
  assert.equal(host.querySelector('[data-bc-activate]').hidden, false);
  assert.equal(host.querySelector('[data-bc-redeem-row]').hidden, false);
  assert.match(host.querySelector('[role=status]').textContent, /Faltam 1\.900 para Ouro/);
  assert.match(host.querySelector('[role=status]').textContent, /1 crédito\(s\) pendente\(s\) de revisão/);
  host.querySelector('[data-bc-refresh]').click();
  await nextTick();
  assert.equal(calls.length, 2, 'Atualização manual permanece disponível após carregamento automático');
});

test('regra de Pontos BC carrega o valor atual antes de editar e salva pelo procedimento aberto', async () => {
  const { document, Event } = parseHTML(renderBCParaVocePointRule());
  const host = document.querySelector('[data-bc-point-rule]');
  const form = host.querySelector('form');
  const input = host.querySelector('input');
  const calls = [];
  form.checkValidity = () => true;
  bindBCParaVocePointRule(host, {
    async rpc(name, params) {
      calls.push({ name, params });
      return { data: name.includes('_get_') ? {
        mode: 'manual', points: 100, automatic_enabled: false, effective_at: null,
      } : 250 };
    },
  }, 'botox-ficticio');
  assert.equal(form.hidden, true);
  host.querySelector('[data-load-point-rule]').click();
  await nextTick();
  assert.equal(form.hidden, false);
  assert.equal(input.value, '100');
  input.valueAsNumber = 250;
  form.dispatchEvent(new Event('submit', { cancelable: true }));
  await nextTick();
  assert.deepEqual(calls, [
    { name: 'bc_para_voce_get_point_policy', params: { p_procedimento_id: 'botox-ficticio' } },
    { name: 'bc_para_voce_set_point_rule', params: { p_procedimento_id: 'botox-ficticio', p_points: 250 } },
  ]);
  assert.match(host.querySelector('[data-point-policy-status]').textContent, /Exceção manual ativa/);
});

test('escala proporcional só sugere pontos para preços-base positivos', () => {
  assert.equal(suggestBCPoints({ base_price: 190 }).points, 190);
  assert.deepEqual(suggestBCPoints({ base_price: '990.50', price_mode: 'starting_at' }), {
    price: 990.5, points: 991, isStartingAt: true,
  });
  for (const price of [null, '', 0, -10, 'não definido', 100001]) {
    assert.equal(suggestBCPoints({ base_price: price }), null);
  }
  assert.deepEqual(BC_LEVELS.map((item) => item.threshold), [0, 1000, 2000, 4000, 6000, 10000]);
});

test('tabela administrativa ordena do mais barato ao mais caro e sinaliza a partir de', () => {
  const procedures = [
    { id: 'caro', nome: 'Face Reset™', current_version: { base_price: 2990 } },
    { id: 'nao', nome: '<Sem preço>', current_version: { base_price: null } },
    { id: 'medio', nome: 'Peeling', current_version: { base_price: 195, price_mode: 'starting_at' } },
    { id: 'barato', nome: 'Vasinhos', current_version: { base_price: 180 } },
    { id: 'arquivado', nome: 'Antigo', archived_at: '2026-01-01', current_version: { base_price: 100 } },
  ];
  assert.deepEqual(rankBCProcedures(procedures).map((item) => item.id), ['barato', 'medio', 'caro', 'nao']);
  const html = renderBCParaVocePointsScale(procedures);
  assert.match(html, /180 pts/);
  assert.match(html, /195 pts \(referência\)/);
  assert.match(html, /A partir de R\$\s*195,00/);
  assert.match(html, /Revisão manual/);
  assert.doesNotMatch(html, /<Sem preço>/);
  assert.doesNotMatch(html, /Antigo/);
  assert.match(html, /programa permanece desligado/);
  assert.match(html, /data-bc-program-config/);
  assert.match(html, /Avaliação gratuita a cada 6 meses/);
});

test('sugestão no editor exige consulta prévia e salvamento explícito', async () => {
  const { document, Event } = parseHTML(renderBCParaVocePointRule({ base_price: 1390 }));
  const host = document.querySelector('[data-bc-point-rule]');
  const input = host.querySelector('input[name=points]');
  const suggestButton = host.querySelector('[data-suggest-point-rule]');
  const calls = [];
  host.querySelector('form').checkValidity = () => true;
  bindBCParaVocePointRule(host, {
    async rpc(name, params) {
      calls.push({ name, params });
      return { data: name.includes('_get_') ? {
        mode: 'automatic', points: 0, automatic_enabled: false, effective_at: null,
      } : 1390 };
    },
  }, 'procedimento-ficticio');
  suggestButton.click();
  assert.equal(input.value, '');
  host.querySelector('[data-load-point-rule]').click();
  await nextTick();
  assert.equal(input.value, '');
  suggestButton.click();
  assert.equal(input.value, '1390');
  assert.equal(calls.length, 1);
  input.valueAsNumber = 1390;
  host.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
  await nextTick();
  assert.deepEqual(calls.map((call) => call.name), ['bc_para_voce_get_point_policy', 'bc_para_voce_set_point_rule']);
});

test('remoção de exceção retorna ao modo misto sem ativar o programa global', async () => {
  const { document } = parseHTML(renderBCParaVocePointRule({ base_price: 490 }));
  const host = document.querySelector('[data-bc-point-rule]');
  const calls = [];
  bindBCParaVocePointRule(host, {
    async rpc(name, params) {
      calls.push({ name, params });
      if (name === 'bc_para_voce_get_point_policy') return {
        data: { mode: 'manual', points: 400, automatic_enabled: false, effective_at: null },
      };
      return { data: true };
    },
  }, 'procedimento-exemplo');
  host.querySelector('[data-load-point-rule]').click();
  await nextTick();
  host.querySelector('[data-reset-point-rule]').click();
  await nextTick();
  assert.deepEqual(calls.map(({ name }) => name), [
    'bc_para_voce_get_point_policy', 'bc_para_voce_reset_point_rule',
  ]);
  assert.equal(host.querySelector('[name=points]').value, '');
  assert.match(host.querySelector('[data-point-policy-status]').textContent, /desligado para homologação/);
  assert.match(host.querySelector('[role=status]').textContent, /Modo misto restaurado/);
});

test('ativação e resgate no resumo pedem confirmação e reusam a chave de idempotência', async () => {
  const { document } = parseHTML(renderClientFolder({
    client: { id: 'cliente-teste', nome: 'Cliente fictícia', ativo: true },
    canSeeBCParaVoce: true,
  }));
  const host = document.querySelector('[data-bc-para-voce]');
  const calls = [];
  let redeemAttempts = 0;
  bindBCParaVoceSummary(host, {
    async rpc(name, params) {
      calls.push({ name, params });
      if (name === 'bc_para_voce_staff_summary') return { data: {
        account_state: 'ativacao_pendente', lifetime_points: 1500, available_points: 1500,
        level: 'bronze', level_name: 'Bronze', benefit: 'Avaliação gratuita a cada 6 meses',
        next_level_name: 'Prata', points_to_next: 500, pending_count: 0,
        expires_at: null, redeem_points: 1000, redeem_value_cents: 5000,
        welcome_awarded: false, program_enabled: true,
      } };
      if (name === 'bc_para_voce_activate_account') {
        return { data: { welcome_points_credited: 500 } };
      }
      redeemAttempts += 1;
      if (redeemAttempts === 1) return { error: new Error('Falha fictícia de rede.') };
      return { data: { redeemed_points: 1000, value_cents: 5000, replayed: false } };
    },
  }, 'cliente-teste', {
    confirm: () => true,
    makeIdempotencyKey: () => 'chave-ficticia-1',
  });
  await nextTick();
  host.querySelector('[data-bc-activate]').click();
  await nextTick(); await nextTick();
  assert.match(host.querySelector('[role=status]').textContent, /Boas-vindas: 500 pontos creditados/);
  host.querySelector('[name="redeem_campaign"]').value = 'outra-campanha';
  host.querySelector('[data-bc-redeem]').click();
  await nextTick();
  assert.match(host.querySelector('[role=status]').textContent, /Falha fictícia/);
  host.querySelector('[data-bc-redeem]').click();
  await nextTick(); await nextTick();
  const redeems = calls.filter((call) => call.name === 'bc_para_voce_redeem_points');
  assert.equal(redeems.length, 2);
  assert.equal(redeems[0].params.p_idempotency_key, 'chave-ficticia-1');
  assert.equal(redeems[1].params.p_idempotency_key, 'chave-ficticia-1',
    'tentativa repetida reusa a mesma chave e não debita duas vezes');
  assert.equal(redeems[0].params.p_campaign_key, 'outra-campanha');
  assert.match(host.querySelector('[role=status]').textContent, /Resgate de 1\.000 pontos/);
});

test('editor de regras carrega configuração e níveis e salva pela RPC de admin', async () => {
  const { document, Event } = parseHTML(renderBCParaVocePointsScale([]));
  const host = document.querySelector('[data-bc-points-scale]');
  const config = {
    automatic_enabled: false, effective_at: null, points_per_real: 1,
    redeem_points: 1000, redeem_value_cents: 5000, validity_months: 12,
    welcome_points: 500, diamond_campaign_key: '1-ano-diamond',
    anti_accumulation_enabled: true, package_points_per_session: true,
    levels: BC_LEVELS.map((level, sort) => ({ ...level, sort })),
  };
  const calls = [];
  bindBCParaVoceProgramConfig(host, {
    async rpc(name, params) {
      calls.push({ name, params });
      if (name === 'bc_para_voce_get_program_config') return { data: config };
      if (name === 'bc_para_voce_update_program_config') return { data: config };
      return { data: {} };
    },
  });
  host.querySelector('[data-load-program-config]').click();
  await nextTick();
  const form = host.querySelector('[data-program-config-form]');
  assert.equal(form.hidden, false);
  assert.match(host.querySelector('[data-program-state]').textContent, /Programa desligado/);
  assert.equal(form.querySelector('[name="diamond_campaign_key"]').value, '1-ano-diamond');
  assert.equal(form.querySelector('[name="anti_accumulation_enabled"]').checked, true);
  assert.equal(host.querySelectorAll('[data-level-key]').length, 6);
  form.checkValidity = () => true;
  form.querySelector('[name="points_per_real"]').valueAsNumber = 2;
  form.querySelector('[name="redeem_points"]').valueAsNumber = 1000;
  form.querySelector('[name="redeem_value"]').valueAsNumber = 50;
  form.querySelector('[name="validity_months"]').valueAsNumber = 12;
  form.querySelector('[name="welcome_points"]').valueAsNumber = 500;
  form.dispatchEvent(new Event('submit', { cancelable: true }));
  await nextTick();
  const update = calls.find((call) => call.name === 'bc_para_voce_update_program_config');
  assert.equal(update.params.p_config.points_per_real, 2);
  assert.equal(update.params.p_config.redeem_value_cents, 5000);
  assert.equal('automatic_enabled' in update.params.p_config, false,
    'editor nunca liga o programa');
  const levelsForm = host.querySelector('[data-program-levels-form]');
  levelsForm.checkValidity = () => true;
  for (const row of host.querySelectorAll('[data-level-key]')) {
    const threshold = row.querySelector('[name="level_threshold"]');
    threshold.valueAsNumber = Number(threshold.value);
  }
  levelsForm.dispatchEvent(new Event('submit', { cancelable: true }));
  await nextTick(); await nextTick();
  assert.equal(calls.filter((call) => call.name === 'bc_para_voce_update_level').length, 6);
  assert.match(host.querySelector('[data-bc-program-config] [role=status]').textContent,
    /Níveis e benefícios salvos/);
});
