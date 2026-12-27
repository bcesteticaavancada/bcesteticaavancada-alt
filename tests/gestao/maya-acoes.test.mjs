import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as acoes from '../../gestao/maya-acoes.js';

const dir = dirname(fileURLToPath(import.meta.url));
const admin = { active: true, role: 'admin', user_id: 'u-admin', display_name: 'Mel' };
const colab = { active: true, role: 'colaborador', user_id: 'u-colab', display_name: 'Equipe' };
const criacao = { active: true, role: 'admin_criacao', user_id: 'u-cria', display_name: 'Criação' };

function fakeClient({ duplicates = [], appointments = [] } = {}) {
  const calls = [];
  const client = {
    calls,
    rpc: async (name, args) => {
      calls.push(['rpc', name, args]);
      if (name === 'bc_cliente_duplicate_candidates') return { data: duplicates, error: null };
      if (name === 'bc_cliente_create_v2') return { data: 'novo-id', error: null };
      if (name === 'bc_cliente_update_v2') return { data: 'ok', error: null };
      if (name === 'bc_agenda_list') return { data: appointments, error: null };
      if (name === 'bc_agenda_eligible_procedures') return { data: [{ id: 'p1', nome: 'Botox' }], error: null };
      if (name === 'bc_staff_directory') return { data: [{ user_id: 'u-colab', display_name: 'Equipe' }], error: null };
      if (name === 'bc_creation_list') return { data: { rows: [{ id: 'c1', nome: 'Cliente Fictícia', telefone: '31999990000' }], total: 1 }, error: null };
      return { data: 'ok', error: null };
    },
    from: (table) => {
      const chain = {
        select: () => chain, eq: () => chain, ilike: () => chain, or: () => chain,
        order: async () => ({ data: table === 'procedimentos' ? [{ id: 'p1', nome: 'Botox', ativo: true }] : [{ id: 'c1', nome: 'Cliente Fictícia', telefone: '31999990000', email: '' }], error: null }),
        maybeSingle: async () => ({ data: { id: 'c1', nome: 'Cliente Fictícia', telefone: '31999990000', email: '' }, error: null }),
      };
      return chain;
    },
    functions: { invoke: async (name, opts) => { calls.push(['fn', name, opts.body]); return { data: opts.body.action === 'client_get' ? { client: { id: 'c1', nome: 'Cliente Fictícia', telefone: '31999990000', updated_at: '2026-12-25T00:00:00Z' } } : { ok: true }, error: null }; } },
  };
  return client;
}
const writes = (client) => client.calls.filter(([kind, name]) => kind === 'fn' ? name !== 'client-support' || client.calls.some(() => false) : /create|update|status/.test(name));

test('cadastro só grava após confirmação e avisa duplicidade', async () => {
  const client = fakeClient({ duplicates: [{ nome: 'Cliente Fictícia' }] });
  const action = await acoes.prepareCreateClient({ client, profile: colab, nome: 'Cliente Fictícia', telefone: '(31) 99999-0000' });
  assert.match(action.summary, /já existe cadastro parecido/);
  assert.equal(client.calls.some(([, n]) => n === 'bc_cliente_create_v2'), false);
  const result = await acoes.confirmAction(action);
  assert.match(result, /cadastrada com sucesso/);
  assert.equal(client.calls.some(([, n]) => n === 'bc_cliente_create_v2'), true);
});

test('alterar cadastro exige confirmação e limita campos', async () => {
  const client = fakeClient();
  await assert.rejects(() => acoes.prepareUpdateClient({ client, profile: admin, clienteId: 'c1', field: 'cpf', value: '123' }), /só nome, telefone ou e-mail/);
  const action = await acoes.prepareUpdateClient({ client, profile: admin, clienteId: 'c1', field: 'telefone', value: '31988887777' });
  assert.match(action.summary, /31999990000 → 31988887777/);
  assert.equal(client.calls.some(([, n]) => n === 'bc_cliente_update_v2'), false);
  await acoes.confirmAction(action);
  assert.equal(client.calls.some(([, n]) => n === 'bc_cliente_update_v2'), true);
});

test('criação busca e altera pelo apoio, mas não cadastra nem agenda', async () => {
  const client = fakeClient();
  const found = await acoes.searchClients({ client, profile: criacao, query: 'Fictícia' });
  assert.equal(found[0].nome, 'Cliente Fictícia');
  await assert.rejects(() => acoes.prepareCreateClient({ client, profile: criacao, nome: 'X Y', telefone: '31999990000' }), /não permite/);
  await assert.rejects(() => acoes.prepareCancel({ client, profile: criacao, appointment: { id: 'a1', inicio: '2026-12-26T17:30:00Z' } }), /não permite/);
  const action = await acoes.prepareUpdateClient({ client, profile: criacao, clienteId: '11111111-1111-4111-8111-111111111111', field: 'email', value: 'ficticia@exemplo.com' });
  await acoes.confirmAction(action);
  assert.ok(client.calls.some(([k, , body]) => k === 'fn' && body.action === 'client_update'));
});

test('agendar, remarcar e cancelar só após confirmar', async () => {
  const appt = { id: 'a1', cliente_nome: 'Cliente Fictícia', procedimento_id: 'p1', procedimento_nome: 'Botox', inicio: '2026-12-26T17:30:00Z', status: 'agendado' };
  const client = fakeClient({ appointments: [appt] });
  const create = await acoes.prepareCreateAppointment({ client, profile: colab, cliente: { id: 'c1', nome: 'Cliente Fictícia' }, procedimento: 'botox', dataHora: '26/12/2026 14:30' });
  assert.equal(client.calls.some(([, n]) => n === 'bc_agendamento_create'), false);
  await acoes.confirmAction(create);
  assert.equal(client.calls.some(([, n]) => n === 'bc_agendamento_create'), true);

  const listed = await acoes.listClientAppointments({ client, profile: colab, clienteNome: 'Fictícia' });
  assert.equal(listed.length, 1);
  const reschedule = await acoes.prepareReschedule({ client, profile: colab, appointment: appt, dataHora: '27/12/2026 10:00' });
  assert.equal(client.calls.some(([, n]) => n === 'bc_agendamento_update'), false);
  await acoes.confirmAction(reschedule);
  const cancel = await acoes.prepareCancel({ client, profile: colab, appointment: appt });
  assert.match(cancel.summary, /não é apagado/);
  assert.equal(client.calls.some(([, n]) => n === 'bc_set_agendamento_status'), false);
  await acoes.confirmAction(cancel);
  assert.ok(client.calls.some(([, n, args]) => n === 'bc_set_agendamento_status' && args.p_status === 'cancelado'));
});

test('nenhuma ação proibida existe na camada', () => {
  const source = readFileSync(resolve(dir, '../../gestao/maya-acoes.js'), 'utf8');
  for (const banned of ['setClientActive', 'bc_cliente_set_active', 'registerAttendance', 'service_role', '.delete(', 'finance-']) {
    assert.equal(source.includes(banned), false, banned);
  }
  assert.equal(acoes.forbiddenIntent('exclui essa cliente'), true);
  assert.equal(acoes.canAct({ active: false, role: 'admin' }, 'buscar'), false);
  assert.equal(acoes.cleanPhone('(31) 99999-0000'), '31999990000');
  assert.ok(acoes.parseDateTime('26/12/2026 14:30'));
});

test('desambiguação de procedimento carrega opções e escolha exata conclui o preparo', async () => {
  const client = fakeClient();
  const original = client.rpc;
  client.rpc = async (name, args) => name === 'bc_agenda_eligible_procedures'
    ? { data: [{ id: 'p1', nome: 'Limpeza de pele' }, { id: 'p2', nome: 'Limpeza de pele com peeling' }], error: null }
    : original(name, args);
  const base = { client, profile: colab, cliente: { id: 'c1', nome: 'Cliente Fictícia' }, dataHora: '25/01/2027 10:00' };
  await assert.rejects(() => acoes.prepareCreateAppointment({ ...base, procedimento: 'Limpeza' }),
    (e) => e.code === 'maya-ambiguo' && e.field === 'procedimento' &&
      e.options.join('|') === 'Limpeza de pele|Limpeza de pele com peeling');
  const action = await acoes.prepareCreateAppointment({ ...base, procedimento: 'Limpeza de pele' });
  assert.match(action.summary, /Procedimento: Limpeza de pele\n/);
  await acoes.confirmAction(action);
  assert.ok(client.calls.some(([, n, args]) => n === 'bc_agendamento_create' && args.p_procedimento_id === 'p1'));
});

test('slot_unavailable vira mensagem amigável sem vazar código', async () => {
  const client = fakeClient();
  const original = client.rpc;
  client.rpc = async (name, args) => /bc_agendamento_(create|update)/.test(name)
    ? { data: null, error: { message: 'slot_unavailable' } }
    : original(name, args);
  const appt = { id: 'a1', cliente_nome: 'Cliente Fictícia', procedimento_id: 'p1', procedimento_nome: 'Botox', inicio: '2026-12-26T17:30:00Z', status: 'agendado' };
  const reschedule = await acoes.prepareReschedule({ client, profile: colab, appointment: appt, dataHora: '27/12/2026 11:00' });
  await assert.rejects(() => acoes.confirmAction(reschedule),
    (e) => e.code === 'slot_unavailable' && /não está disponível/.test(e.message) && !e.message.includes('slot_unavailable'));
  assert.equal(acoes.friendlyAgendaError(new Error('period')).message.includes('period'), false);
  assert.match(acoes.friendlyAgendaError(new Error('codigo_estranho')).message, /Não consegui concluir na agenda/);
});

test('fluxo do painel mantém agendamento aberto na desambiguação e no horário ocupado', () => {
  const source = readFileSync(resolve(dir, '../../gestao/maya-flutuante.js'), 'utf8');
  assert.match(source, /maya-ambiguo/);
  assert.match(source, /procedimento-escolher/);
  assert.match(source, /slot_unavailable[\s\S]*flow\.step = 'quando'/);
});
