async function rpc(client, name, payload = {}) {
  if (!client?.rpc) throw new Error('Cliente Supabase indisponível.');
  const { data, error } = await client.rpc(name, payload);
  if (error) throw new Error(error.message || 'Não foi possível concluir.');
  return data;
}

export const getWhatsappAdmin = ({ client }) => rpc(client, 'bc_whatsapp_admin_get');
export const saveWhatsappStaff = ({ client, userId, phone, notices, daily, allCopies }) =>
  rpc(client, 'bc_whatsapp_admin_save_staff', {
    p_user_id: userId, p_phone: phone || null,
    p_notices: Boolean(notices), p_daily: Boolean(daily),
    p_all_copies: Boolean(allCopies),
  });
export const setWhatsappEnabled = ({ client, enabled, phoneNumberId }) =>
  rpc(client, 'bc_whatsapp_admin_set_enabled', {
    p_enabled: Boolean(enabled), p_phone_number_id: phoneNumberId || null,
  });
export const listWhatsappLog = ({ client, limit = 50 }) =>
  rpc(client, 'bc_whatsapp_admin_log', { p_limit: limit });
