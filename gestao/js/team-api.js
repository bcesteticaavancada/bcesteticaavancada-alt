const required = (value, label) => {
  const text = String(value ?? '').trim();
  if (!text) throw new Error(`${label} é obrigatório.`);
  return text;
};
async function rpc(client, name, payload = {}) {
  if (!client?.rpc) throw new Error('Cliente Supabase indisponível.');
  const { data, error } = await client.rpc(name, payload);
  if (error) throw new Error(error.message || 'Não foi possível concluir a ação na equipe.');
  return data;
}
export const openTeamChannel = ({ client }) => rpc(client, 'bc_team_open_channel');
export const openTeamDm = ({ client, otherUserId }) =>
  rpc(client, 'bc_team_open_dm', { p_other_user_id: required(otherUserId, 'Pessoa') });
export const listTeamConversations = ({ client }) => rpc(client, 'bc_team_list');
export const teamUnreadTotal = ({ client }) => rpc(client, 'bc_team_unread_total');
export const listTeamReturns = ({ client }) => rpc(client, 'bc_team_returns');
export const markTeamRead = ({ client, conversationId }) =>
  rpc(client, 'bc_team_mark_read', { p_conversation_id: required(conversationId, 'Conversa') });
export const pinTeamMessage = ({ client, messageId, pin }) =>
  rpc(client, 'bc_team_pin', { p_message_id: required(messageId, 'Mensagem'), p_pin: Boolean(pin) });
export const deleteTeamMessage = ({ client, messageId }) =>
  rpc(client, 'bc_team_delete_message', { p_message_id: required(messageId, 'Mensagem') });
export function newTeamMsgId() {
  const random = globalThis.crypto?.randomUUID?.()
    ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `bc-team-${random}`.slice(0, 80);
}
export async function sendTeamMessage({ client, conversationId, corpo, clientMsgId = newTeamMsgId() }) {
  const text = String(corpo ?? '').trim();
  if (!text) throw new Error('Escreva uma mensagem.');
  if (text.length > 4000) throw new Error('Mensagem deve ter até 4000 caracteres.');
  return rpc(client, 'bc_team_send', {
    p_conversation_id: required(conversationId, 'Conversa'),
    p_corpo: text,
    p_client_msg_id: required(clientMsgId, 'Identificador da mensagem'),
  });
}
export async function listTeamMessages({ client, conversationId, limit = 100 }) {
  if (!client?.from) throw new Error('Cliente Supabase indisponível.');
  const { data, error } = await client
    .from('bc_team_messages')
    .select('id,conversation_id,sender_user_id,corpo,created_at,deleted_at,pinned_at')
    .eq('conversation_id', required(conversationId, 'Conversa'))
    .order('created_at', { ascending: false })
    .limit(Math.min(Math.max(Number(limit) || 100, 1), 200));
  if (error) throw new Error(error.message || 'Não foi possível carregar as mensagens da equipe.');
  return [...(data ?? [])].reverse();
}
export function subscribeTeamMessages({ client, conversationId, onMessage }) {
  if (!client?.channel) return null;
  const channel = client
    .channel(`bc-team-${conversationId}`)
    .on('postgres_changes', {
      event: '*', schema: 'public', table: 'bc_team_messages',
      filter: `conversation_id=eq.${conversationId}`,
    }, (payload) => onMessage?.(payload.new ?? payload.old))
    .subscribe();
  return () => { client.removeChannel?.(channel); };
}
