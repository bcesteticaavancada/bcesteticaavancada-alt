import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const sql = (await read('../../supabase/migrations/20261228020000_bc_chat_area_revisao.sql')).toLowerCase();
const area = await read('../../minha-area/index.html');
const conversa = await read('../../conversa/index.html');
const panel = await read('../../gestao/js/chat-panel.js');

test('anti-abuso limita cliente sem travar equipe', () => {
  assert.match(sql, /30 mensagens\/minuto e 300\/dia/);
  assert.match(sql, /interval '1 minute'[\s\S]*then 30 else 120/);
  assert.match(sql, /limite diário de mensagens/);
});

test('cancelamento só do próprio horário e com antecedência', () => {
  assert.match(sql, /bc_area_cancel_appointment_impl/);
  assert.match(sql, /cliente_id = v_cliente_id/);
  assert.match(sql, /interval '2 hours'/);
  assert.match(sql, /area_cliente_agendamento_cancelado/);
  assert.match(area, /data-cancel/);
  assert.match(area, /bc_area_cancel_appointment/);
});

test('recuperar senha existe nas duas portas', () => {
  assert.match(area, /Esqueci minha senha/);
  assert.match(area, /resetPasswordForEmail/);
  assert.match(area, /type=recovery/);
  assert.match(conversa, /Esqueci minha senha/);
});

test('equipe busca, vê não lidas primeiro e tem respostas rápidas', () => {
  assert.match(panel, /data-chat-search/);
  assert.match(panel, /visibleConversations/);
  assert.match(panel, /QUICK_REPLIES/);
  assert.match(panel, /data-chat-quick/);
});
