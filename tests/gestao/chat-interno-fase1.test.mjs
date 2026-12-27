import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  listChatConversations,
  sendChatMessage,
} from '../../gestao/js/chat-api.js';

const migrationUrl = new URL(
  '../../supabase/migrations/20261225120000_bc_chat_interno_fase1.sql',
  import.meta.url,
);
const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();

test('tabelas da fase 1 existem sem anexos e com idempotência', () => {
  for (const table of [
    'bc_client_auth_links',
    'bc_chat_conversations',
    'bc_chat_participants',
    'bc_chat_messages',
  ]) {
    assert.match(sql, new RegExp(`create table if not exists public\\.${table}`));
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`));
  }
  assert.match(sql, /status text not null default 'aberta' check \(status in \('aberta', 'aguardando', 'encerrada'\)\)/);
  assert.match(sql, /papel text not null check \(papel in \('cliente', 'colaboradora', 'gestora'\)\)/);
  assert.match(sql, /corpo text not null default '' check \(char_length\(corpo\) <= 4000\)/);
  assert.match(sql, /unique \(sender_user_id, client_msg_id\)/);
  assert.match(sql, /deleted_at timestamptz/);
  assert.doesNotMatch(sql, /attachment_path|storage\.buckets/);
});

test('escrita direta é revogada e leitura passa por participante ou admin', () => {
  assert.match(sql, /revoke all on public\.bc_client_auth_links, public\.bc_chat_conversations,\s+public\.bc_chat_participants, public\.bc_chat_messages from public, anon, authenticated/);
  assert.match(sql, /grant select on public\.bc_client_auth_links, public\.bc_chat_conversations,\s+public\.bc_chat_participants, public\.bc_chat_messages to authenticated/);
  // Escrita direta proibida para papéis do browser; o DML explícito do
  // service_role é o contrato de grants do #105 (tabela nova declara os seus).
  assert.doesNotMatch(sql, /grant (select, )?(insert|update|delete)\b[^;]*\bon (table )?(public|private)\.[^;]*to (anon|authenticated)/);
  assert.match(sql, /grant select, insert, update, delete on public\.bc_client_auth_links,[\s\S]*?to service_role/);
  assert.match(sql, /user_id = \(select auth\.uid\(\)\) or private\.is_bc_admin\(\)/);
  assert.match(sql, /create policy "bc_chat_messages_participant_select"[\s\S]*using \(private\.bc_chat_can_read\(conversation_id\)\)/);
  assert.match(sql, /function private\.bc_chat_can_read[\s\S]*private\.is_bc_admin\(\)[\s\S]*bc_chat_participants p[\s\S]*p\.user_id = auth\.uid\(\)/);
});

test('acesso cruzado: cliente só abre a própria conversa e só envia como participante', () => {
  assert.match(sql, /v_cliente_id := private\.bc_chat_linked_cliente_id\(\)/);
  assert.match(sql, /p_cliente_id <> v_cliente_id[\s\S]*cliente só abre a própria conversa/);
  assert.match(sql, /status = 'confirmado'/);
  assert.match(sql, /bc_chat_send_message_impl[\s\S]*not private\.bc_chat_can_read\(p_conversation_id\)[\s\S]*conversa não encontrada/);
  assert.match(sql, /você não participa desta conversa/);
  assert.match(sql, /conversa encerrada/);
});

test('vínculo só confirma sozinho com e-mail do cadastro e telefone batendo', () => {
  assert.match(sql, /v_confirmed := v_email <> '' and lower\(trim\(coalesce\(v_cliente\.email, ''\)\)\) = v_email/);
  assert.match(sql, /bc_chat_phone_digits\(c\.telefone\) = private\.bc_chat_phone_digits\(p_telefone\)/);
  assert.match(sql, /case when v_confirmed then 'confirmado' else 'pendente' end/);
  assert.match(sql, /conta de equipe não reivindica vínculo de cliente/);
  assert.match(sql, /bc_chat_approve_client_link_impl[\s\S]*somente a administração aprova vínculo/);
});

test('vínculo revogado não bloqueia a cliente legítima', () => {
  assert.match(sql, /create unique index if not exists bc_client_auth_links_cliente_ativo_unico\s+on public\.bc_client_auth_links \(cliente_id\)\s+where status in \('pendente', 'confirmado'\)/);
  assert.doesNotMatch(sql, /cliente_id uuid not null unique references public\.clientes/);
});

test('idempotência devolve a mensagem original sem duplicar', () => {
  assert.match(sql, /select \* into v_msg from public\.bc_chat_messages\s+where sender_user_id = v_uid and client_msg_id = trim\(p_client_msg_id\)/);
  assert.match(sql, /'duplicada', true/);
  assert.match(sql, /identificador já usado em outra conversa/);
});

test('soft delete apaga o corpo, audita e só autor ou admin apaga', () => {
  assert.match(sql, /bc_chat_delete_message_impl[\s\S]*private\.is_bc_admin\(\) or v_msg\.sender_user_id = auth\.uid\(\)/);
  assert.match(sql, /set corpo = '', deleted_at = now\(\), deleted_by = auth\.uid\(\)/);
  assert.match(sql, /'chat_mensagem_apagada'/);
});

test('reatribuição e encerramento têm dono e auditoria', () => {
  assert.match(sql, /bc_chat_reassign_impl[\s\S]*somente a administração redistribui conversas/);
  assert.match(sql, /'chat_reatribuida'/);
  assert.match(sql, /bc_chat_close_impl[\s\S]*private\.is_bc_admin\(\) or v_conv\.assigned_staff_user_id = auth\.uid\(\)/);
  assert.match(sql, /'chat_encerrada'/);
});

test('realtime e fila de push desenhada sem conteúdo no payload', () => {
  assert.match(sql, /alter publication supabase_realtime add table public\.bc_chat_messages/);
  assert.match(sql, /create table if not exists private\.bc_chat_push_deliveries/);
  assert.match(sql, /insert into private\.bc_chat_push_deliveries \(message_id, recipient_user_id\)/);
  assert.doesNotMatch(sql, /bc_chat_push_deliveries \([^)]*corpo/);
});

test('RPCs públicas são security invoker chamando impl privada', () => {
  for (const name of [
    'bc_chat_claim_client_link',
    'bc_chat_open_conversation',
    'bc_chat_send_message',
    'bc_chat_mark_read',
    'bc_chat_reassign',
    'bc_chat_close',
    'bc_chat_delete_message',
    'bc_chat_list_conversations',
    'bc_chat_unread_total',
  ]) {
    assert.match(sql, new RegExp(`create or replace function public\\.${name}\\(`));
    assert.match(sql, new RegExp(`select private\\.${name}_impl\\(`));
  }
  assert.match(sql, /security invoker/);
  assert.match(sql, /security definer/);
});

test('chat-api valida tamanho e repassa client_msg_id', async () => {
  const calls = [];
  const client = {
    rpc: async (name, payload) => {
      calls.push([name, payload]);
      return { data: { id: 'm1' }, error: null };
    },
  };
  await assert.rejects(
    () => sendChatMessage({ client, conversationId: 'c1', corpo: '   ' }),
    /Escreva uma mensagem/,
  );
  await assert.rejects(
    () => sendChatMessage({ client, conversationId: 'c1', corpo: 'x'.repeat(4001) }),
    /até 4000 caracteres/,
  );
  const sent = await sendChatMessage({
    client, conversationId: 'c1', corpo: ' Olá ', clientMsgId: 'bc-chat-teste-1',
  });
  assert.equal(sent.id, 'm1');
  assert.deepEqual(calls, [[
    'bc_chat_send_message',
    { p_conversation_id: 'c1', p_corpo: 'Olá', p_client_msg_id: 'bc-chat-teste-1' },
  ]]);
  await listChatConversations({ client });
  assert.equal(calls[1][0], 'bc_chat_list_conversations');
});

test('telas da equipe e da cliente têm aviso de urgência e badge', async () => {
  const [admin, colaborador, cliente, boot] = await Promise.all([
    readFile(new URL('../../gestao/admin/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../../gestao/colaborador/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../../conversa/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../../gestao/js/dashboard-boot.js', import.meta.url), 'utf8'),
  ]);
  for (const html of [admin, colaborador]) {
    assert.match(html, /data-area-target="conversas"/);
    assert.match(html, /data-chat-badge/);
    assert.match(html, /id="conversas"/);
    assert.match(html, /chat\.css/);
  }
  assert.match(boot, /conversas:\{init:\(\)=>initChatPanel/);
  assert.match(cliente, /Falar com a BC/);
  assert.match(cliente, /não é canal de urgência/);
  assert.match(cliente, /chatClienteVinculo/);
});
