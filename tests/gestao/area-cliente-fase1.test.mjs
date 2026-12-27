import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  getAreaProfile,
  registerAreaCliente,
  updateAreaProfile,
} from '../../gestao/js/area-cliente-api.js';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const sql = (await read('../../supabase/migrations/20261227180000_bc_area_cliente_fase1.sql')).toLowerCase();
const page = await read('../../minha-area/index.html');
const conversa = await read('../../conversa/index.html');
const script = await read('../../script.js');

test('cadastro próprio vincula existente ou cria novo sem travar', () => {
  assert.match(sql, /bc_area_register_impl/);
  assert.match(sql, /lower\(trim\(coalesce\(c\.email, ''\)\)\) = v_email[\s\S]*bc_chat_phone_digits\(c\.telefone\) = v_digits/);
  assert.match(sql, /'vinculada_existente'/);
  assert.match(sql, /insert into public\.clientes[\s\S]*'site', now\(\), v_conferir/);
  assert.match(sql, /conferir_cadastro/);
  assert.match(sql, /'cadastro_site'/);
  assert.match(sql, /consentimento_area_em/);
  assert.match(sql, /p_consentimento is distinct from true/);
  assert.match(sql, /conta de equipe não usa a área da cliente/);
});

test('perfil só da própria cliente, sem prontuário nem financeiro', () => {
  assert.match(sql, /bc_area_cliente_id\(\)[\s\S]*status = 'confirmado'/);
  assert.match(sql, /a\.cliente_id = v_cliente_id/);
  assert.doesNotMatch(sql, /observacao|prontuario|pagamentos|valor/);
  assert.match(sql, /revoke all on function[\s\S]*public\.bc_area_register\(text, text, boolean\)[\s\S]*from public, anon/);
  assert.match(sql, /grant execute on function[\s\S]*public\.bc_area_profile\(\)[\s\S]*to authenticated/);
});

test('api da área chama as RPCs certas', async () => {
  const calls = [];
  const client = { rpc: async (name, payload) => { calls.push([name, payload]); return { data: { ok: true }, error: null }; } };
  await registerAreaCliente({ client, nome: ' Ana ', telefone: '31999990000', consentimento: true });
  await getAreaProfile({ client });
  await updateAreaProfile({ client, nome: 'Ana', telefone: '31999990000' });
  assert.deepEqual(calls, [
    ['bc_area_register', { p_nome: 'Ana', p_telefone: '31999990000', p_consentimento: true }],
    ['bc_area_profile', {}],
    ['bc_area_update_profile', { p_nome: 'Ana', p_telefone: '31999990000' }],
  ]);
});

test('minha área tem cadastro rápido, horários, chat e agendar', () => {
  assert.match(page, /Criar minha conta/);
  assert.match(page, /sem esperar liberação/);
  assert.match(page, /Sem propaganda embutida/);
  assert.match(page, /signUp/);
  assert.match(page, /Meus próximos horários/);
  assert.match(page, /Meu histórico/);
  assert.match(page, /href="\.\.\/conversa\/">Falar com a BC/);
  assert.match(page, /href="\.\.\/agenda\/">Agendar horário/);
  assert.match(page, /noindex/);
});

test('chat não pede mais ativação manual e menu tem Minha área', () => {
  assert.doesNotMatch(conversa, /ativação do seu acesso é feita pela equipe/);
  assert.match(conversa, /Crie grátis em menos de um minuto/);
  assert.match(conversa, /registerAreaCliente/);
  assert.match(conversa, /Ninguém precisa aprovar/);
  assert.match(script, /data-bc-area-link/);
  assert.match(script, /Minha área/);
});
