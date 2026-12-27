import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  approveClientLink,
  listChatLinks,
  listChatStaff,
} from '../../gestao/js/chat-api.js';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const sql = (await read('../../supabase/migrations/20261227130000_bc_chat_roteiro_fixes.sql')).toLowerCase();
const panel = await read('../../gestao/js/chat-panel.js');
const cliente = await read('../../conversa/index.html');
const boot = await read('../../gestao/js/dashboard-boot.js');

test('responsável atribuída lê mesmo sem participante e vira participante', () => {
  assert.match(sql, /bc_chat_can_read[\s\S]*assigned_staff_user_id = auth\.uid\(\)/);
  assert.match(sql, /insert into public\.bc_chat_participants[\s\S]*assigned_staff_user_id, 'colaboradora'/);
  assert.match(sql, /bc_chat_ensure_assigned_participant\(p_conversation_id\)/);
});

test('reivindicação divergente gera pendente aprovável sem vazar vínculo', () => {
  assert.match(sql, /where status = 'confirmado'/);
  assert.match(sql, /pendente_equipe[\s\S]*select exists \(select 1 from public\.bc_client_auth_links/);
  assert.match(sql, /v_outra_confirmada/);
  assert.match(sql, /case when v_confirmed then 'confirmado' else 'pendente' end/);
  assert.match(sql, /bc_chat_list_links_impl[\s\S]*somente a administração vê vínculos/);
  assert.match(sql, /revogue o vínculo atual antes de aprovar/);
});

test('lista esconde conversa vazia e realtime cobre encerramento', () => {
  assert.match(sql, /c\.last_message_at is not null/);
  assert.match(sql, /alter publication supabase_realtime add table public\.bc_chat_conversations/);
});

test('gestão tem redistribuir, vínculos e apagar mensagem', () => {
  assert.match(panel, /data-chat-reassign/);
  assert.match(panel, /reassignChat\(/);
  assert.match(panel, /data-link-approve/);
  assert.match(panel, /data-link-reject/);
  assert.match(panel, /Revogar/);
  assert.match(panel, /data-chat-delete/);
  assert.match(panel, /deleteChatMessage\(/);
  assert.match(panel, /nenhuma conversa atribuída a você/i);
});

test('badge atualiza ao ler e em tempo real', () => {
  assert.match(panel, /subscribeChatBadge/);
  assert.match(panel, /onUnreadChange\?\.\(\)/);
  assert.match(boot, /onUnreadChange:\(\)=>chatBadge\?\.refresh\(\)/);
});

test('cliente vê encerrada, abre nova e apaga a própria mensagem', () => {
  assert.match(cliente, /chatClienteEncerrada/);
  assert.match(cliente, /Abrir nova conversa/);
  assert.match(cliente, /subscribeChatConversation/);
  assert.match(cliente, /data-delete-message/);
  assert.match(cliente, /encerrada\/i\.test/);
});

test('chat-api expõe vínculos e equipe', async () => {
  const calls = [];
  const client = {
    rpc: async (name, payload) => { calls.push([name, payload]); return { data: [], error: null }; },
    from: () => ({
      select: () => ({
        eq: () => ({
          in: () => ({
            order: async () => ({ data: [{ user_id: 'u1' }], error: null }),
          }),
        }),
      }),
    }),
  };
  await approveClientLink({ client, userId: 'u2', confirm: true });
  await listChatLinks({ client });
  const staff = await listChatStaff({ client });
  assert.deepEqual(calls, [
    ['bc_chat_approve_client_link', { p_user_id: 'u2', p_confirm: true }],
    ['bc_chat_list_links', {}],
  ]);
  assert.equal(staff[0].user_id, 'u1');
});
