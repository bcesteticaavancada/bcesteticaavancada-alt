import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chatPushPayload } from '../../supabase/functions/return-reminders/handler.mjs';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const sql = (await read('../../supabase/migrations/20261228120000_bc_comunicacao_equipe_area.sql')).toLowerCase();
const panel = await read('../../gestao/js/team-panel.js');
const chatPanel = await read('../../gestao/js/chat-panel.js');
const area = await read('../../minha-area/index.html');

test('interno é separado do chat com clientes e só equipe lê', () => {
  assert.match(sql, /create table if not exists public\.bc_team_conversations/);
  assert.match(sql, /bc_team_can_read/);
  assert.match(sql, /is_bc_active_staff\(\) and exists/);
  assert.match(sql, /acesso restrito à equipe/);
  assert.ok(!sql.includes('bc_client_auth_links l\n     where l.user_id = new.sender'));
});

test('canal geral, DM única, aviso fixado só admin e anti-abuso', () => {
  assert.match(sql, /bc_team_open_channel_impl/);
  assert.match(sql, /dm_key/);
  assert.match(sql, /só a gestão fixa avisos/);
  assert.match(sql, /60 mensagens\/minuto/);
  assert.match(panel, /Canal Equipe BC/);
  assert.match(panel, /Avisos fixados/);
  assert.match(chatPanel, /initTeamPanel/);
});

test('push interno genérico, sem conteúdo, abre Conversas', () => {
  assert.match(sql, /kind in \('mensagem', 'teste', 'equipe'\)/);
  assert.match(sql, /bc_team_push_enqueue/);
  const payload = chatPushPayload({
    kind: 'equipe', team_conversation_id: 'abc', equipe_primeiro_nome: 'Mel Assis',
  });
  assert.equal(payload.body, 'Nova mensagem de Mel na comunicação interna.');
  assert.equal(payload.url, '/gestao/login/?equipe=abc#conversas');
  assert.ok(!('corpo' in payload));
});

test('área mostra retornos, orientações e Pontos neutro sem saldo prometido', () => {
  assert.match(sql, /'retornos'/);
  assert.match(sql, /retorno_necessario/);
  assert.match(sql, /'orientacoes'/);
  assert.ok(!sql.includes('descricao_sessao'));
  assert.ok(!sql.includes('resposta_observada'));
  assert.match(sql, /em_preparacao/);
  assert.match(area, /Meus retornos/);
  assert.match(area, /Agendar retorno/);
  assert.match(area, /Pontos BC está em preparação/);
});

test('gestão vê retornos para contato só da própria carteira ou admin', () => {
  assert.match(sql, /bc_team_returns_impl/);
  assert.match(sql, /is_bc_admin\(\) or t\.profissional_user_id = auth\.uid\(\)/);
  assert.match(panel, /Retornos para contato/);
});
