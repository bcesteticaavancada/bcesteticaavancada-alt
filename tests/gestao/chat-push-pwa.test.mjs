import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  chatPushPayload,
  createReturnReminderHandler,
} from '../../supabase/functions/return-reminders/handler.mjs';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const sql = (await read('../../supabase/migrations/20261228060000_bc_chat_push_pwa.sql')).toLowerCase();
const panel = await read('../../gestao/js/chat-panel.js');
const sw = await read('../../gestao/return-reminder-sw.js');

test('payload do chat é genérico: primeiro nome, sem conteúdo nem dado clínico', () => {
  const payload = chatPushPayload({
    kind: 'mensagem',
    conversation_id: 'abc-123',
    cliente_primeiro_nome: 'Maria Clara Souza',
  });
  assert.equal(payload.body, 'Nova mensagem de Maria no chat da BC.');
  assert.equal(payload.url, '/gestao/login/?conversa=abc-123#conversas');
  assert.equal(payload.tag, 'bc-chat-abc-123');
  assert.ok(!('corpo' in payload) && !('telefone' in payload));
  assert.equal(chatPushPayload({ kind: 'mensagem' }).body, 'Nova mensagem no chat da BC.');
  assert.match(chatPushPayload({ kind: 'teste' }).body, /ativadas neste aparelho/);
});

test('worker despacha chat e retorno na mesma chamada', async () => {
  const calls = [];
  const push = [];
  const service = {
    rpc: async (name, payload) => {
      calls.push({ name, payload });
      if (name === 'bc_return_push_worker_config') return { data: { public_key: 'p', private_key: 's' } };
      if (name === 'bc_return_push_claim') return { data: [] };
      if (name === 'bc_chat_push_claim') {
        return {
          data: [{
            id: 'd1', claim_token: 'c1', kind: 'mensagem',
            conversation_id: 'conv1', cliente_primeiro_nome: 'Ana',
            subscription: { endpoint: 'https://fcm.googleapis.com/x', keys: {} },
          }],
        };
      }
      return { data: true };
    },
  };
  const handler = createReturnReminderHandler({
    service,
    sendNotification: async (sub, body) => { push.push(JSON.parse(body)); },
  });
  const result = await handler(new Request('https://example.test', {
    method: 'POST', headers: { 'x-bc-reminder-key': 'secret' },
  }));
  assert.equal(result.status, 200);
  const body = await result.json();
  assert.equal(body.chat.delivered, 1);
  assert.equal(push[0].body, 'Nova mensagem de Ana no chat da BC.');
  assert.deepEqual(
    calls.filter((x) => x.name === 'bc_chat_push_finish').map((x) => x.payload.p_outcome),
    ['delivered'],
  );
});

test('fila do chat ainda não migrada não derruba os lembretes', async () => {
  const service = {
    rpc: async (name) => {
      if (name === 'bc_return_push_worker_config') return { data: { public_key: 'p', private_key: 's' } };
      if (name === 'bc_return_push_claim') return { data: [] };
      if (name === 'bc_chat_push_claim') return { error: { message: 'function does not exist' } };
      return { data: true };
    },
  };
  const handler = createReturnReminderHandler({
    service,
    sendNotification: async () => { throw Error('unexpected'); },
  });
  const result = await handler(new Request('https://example.test', {
    method: 'POST', headers: { 'x-bc-reminder-key': 'secret' },
  }));
  assert.equal(result.status, 200);
  assert.equal((await result.json()).chat.processed, 0);
});

test('trigger avisa admins e responsável, só mensagem da cliente, agrupando rajada', () => {
  assert.match(sql, /bc_chat_messages_push_enqueue/);
  assert.match(sql, /sp\.role = 'admin'/);
  assert.match(sql, /sp\.role = 'colaborador'[\s\S]*assigned_staff_user_id/);
  assert.match(sql, /bc_client_auth_links[\s\S]*status = 'confirmado'/);
  assert.match(sql, /status = 'encerrada'/);
  // Agrupamento: já existe entrega pendente/processando na conversa.
  assert.match(sql, /not exists \([\s\S]*d\.status in \('pendente', 'processando'\)/);
  // Mesma inscrição dos lembretes; nada de chave nova.
  assert.match(sql, /private\.bc_return_push_subscriptions/);
  assert.doesNotMatch(sql, /private_key|vapid.*insert/);
});

test('encerrar conversa cancela aviso pendente e inscrição morta desliga', () => {
  assert.match(sql, /bc_chat_conversations_push_cancel/);
  assert.match(sql, /p_outcome = 'expired'[\s\S]*bc_return_push_subscriptions[\s\S]*active = false/);
  assert.match(sql, /bc_chat_push_test_impl[\s\S]*is_bc_active_staff/);
  assert.match(sql, /grant execute on function public\.bc_chat_push_claim\(\) to service_role/);
  assert.match(sql, /revoke all on function public\.bc_chat_push_claim\(\) from public, anon, authenticated/);
});

test('tela de ativação mostra estado, teste e instrução de instalar', () => {
  assert.match(panel, /Notificações do chat neste aparelho/);
  assert.match(panel, /data-push-on/);
  assert.match(panel, /data-push-test/);
  assert.match(panel, /data-push-off/);
  assert.match(panel, /Adicionar à Tela de Início/);
  assert.match(panel, /Instalar app/);
  assert.match(panel, /beginEnableReturnPush/);
});

test('service worker agrupa por conversa e abre a conversa certa', () => {
  assert.match(sw, /tag: payload\.tag/);
  assert.match(sw, /renotify: false/);
  assert.match(sw, /notificationclick/);
  assert.match(sw, /startsWith\('\/gestao\/'\)/);
});
