const required = (value, label) => {
  const text = String(value ?? '').trim();
  if (!text) throw new Error(`${label} é obrigatório.`);
  return text;
};

async function rpc(client, name, payload = {}) {
  if (!client?.rpc) throw new Error('Cliente Supabase indisponível.');
  const { data, error } = await client.rpc(name, payload);
  if (error) throw new Error(error.message || 'Não foi possível concluir a ação no chat.');
  return data;
}

export const listChatConversations = ({ client }) => rpc(client, 'bc_chat_list_conversations');
export const chatUnreadTotal = ({ client }) => rpc(client, 'bc_chat_unread_total');
export const openChatConversation = ({ client, clienteId = null, assignedStaffUserId = null }) =>
  rpc(client, 'bc_chat_open_conversation', {
    p_cliente_id: clienteId,
    p_assigned_staff_user_id: assignedStaffUserId,
  });
export const markChatRead = ({ client, conversationId }) =>
  rpc(client, 'bc_chat_mark_read', { p_conversation_id: required(conversationId, 'Conversa') });
export const reassignChat = ({ client, conversationId, assignedStaffUserId }) =>
  rpc(client, 'bc_chat_reassign', {
    p_conversation_id: required(conversationId, 'Conversa'),
    p_assigned_staff_user_id: assignedStaffUserId ?? null,
  });
export const closeChat = ({ client, conversationId }) =>
  rpc(client, 'bc_chat_close', { p_conversation_id: required(conversationId, 'Conversa') });
export const deleteChatMessage = ({ client, messageId }) =>
  rpc(client, 'bc_chat_delete_message', { p_message_id: required(messageId, 'Mensagem') });
export const approveClientLink = ({ client, userId, confirm }) =>
  rpc(client, 'bc_chat_approve_client_link', {
    p_user_id: required(userId, 'Conta'),
    p_confirm: Boolean(confirm),
  });
export const listChatLinks = ({ client }) => rpc(client, 'bc_chat_list_links');
export const testChatPush = ({ client }) => rpc(client, 'bc_chat_push_test');
export async function listChatStaff({ client }) {
  if (!client?.from) throw new Error('Cliente Supabase indisponível.');
  const { data, error } = await client
    .from('staff_profiles')
    .select('user_id,display_name,role')
    .eq('active', true)
    .in('role', ['admin', 'colaborador'])
    .order('display_name', { ascending: true });
  if (error) throw new Error(error.message || 'Não foi possível carregar a equipe.');
  return data ?? [];
}
export const claimClientLink = ({ client, telefone }) =>
  rpc(client, 'bc_chat_claim_client_link', { p_telefone: required(telefone, 'Telefone') });

export function newClientMsgId() {
  const random = globalThis.crypto?.randomUUID?.()
    ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `bc-chat-${random}`.slice(0, 80);
}

export async function sendChatMessage({ client, conversationId, corpo, clientMsgId = newClientMsgId() }) {
  const text = String(corpo ?? '').trim();
  if (!text) throw new Error('Escreva uma mensagem.');
  if (text.length > 4000) throw new Error('Mensagem deve ter até 4000 caracteres.');
  return rpc(client, 'bc_chat_send_message', {
    p_conversation_id: required(conversationId, 'Conversa'),
    p_corpo: text,
    p_client_msg_id: required(clientMsgId, 'Identificador da mensagem'),
  });
}

export async function listChatMessages({ client, conversationId, limit = 100 }) {
  if (!client?.from) throw new Error('Cliente Supabase indisponível.');
  const { data, error } = await client
    .from('bc_chat_messages')
    .select('id,conversation_id,sender_user_id,corpo,created_at,deleted_at')
    .eq('conversation_id', required(conversationId, 'Conversa'))
    .order('created_at', { ascending: false })
    .limit(Math.min(Math.max(Number(limit) || 100, 1), 200));
  if (error) throw new Error(error.message || 'Não foi possível carregar as mensagens.');
  return [...(data ?? [])].reverse();
}

// Tempo real via Supabase Realtime; sem ele, quem chama usa o polling da tela.
export function subscribeChatMessages({ client, conversationId, onMessage }) {
  if (!client?.channel) return null;
  const channel = client
    .channel(`bc-chat-${conversationId}`)
    .on('postgres_changes', {
      event: '*',
      schema: 'public',
      table: 'bc_chat_messages',
      filter: `conversation_id=eq.${conversationId}`,
    }, (payload) => onMessage?.(payload.new ?? payload.old))
    .subscribe();
  return () => { client.removeChannel?.(channel); };
}

// Mudanças na conversa (encerrar/redistribuir) em tempo real.
export function subscribeChatConversation({ client, conversationId, onChange }) {
  if (!client?.channel) return null;
  const channel = client
    .channel(`bc-chat-conv-${conversationId}`)
    .on('postgres_changes', {
      event: 'UPDATE',
      schema: 'public',
      table: 'bc_chat_conversations',
      filter: `id=eq.${conversationId}`,
    }, (payload) => onChange?.(payload.new))
    .subscribe();
  return () => { client.removeChannel?.(channel); };
}

// Qualquer mensagem nova/apagada atualiza o badge sem esperar o polling.
export function subscribeChatBadge({ client, onChange }) {
  if (!client?.channel) return null;
  const channel = client
    .channel('bc-chat-badge')
    .on('postgres_changes', {
      event: '*',
      schema: 'public',
      table: 'bc_chat_messages',
    }, () => onChange?.())
    .subscribe();
  return () => { client.removeChannel?.(channel); };
}
