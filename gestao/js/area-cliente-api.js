const required = (value, label) => {
  const text = String(value ?? '').trim();
  if (!text) throw new Error(`${label} é obrigatório.`);
  return text;
};

async function rpc(client, name, payload = {}) {
  if (!client?.rpc) throw new Error('Cliente Supabase indisponível.');
  const { data, error } = await client.rpc(name, payload);
  if (error) throw new Error(error.message || 'Não foi possível concluir a ação na sua área.');
  return data;
}

export const registerAreaCliente = ({ client, nome, telefone, consentimento }) =>
  rpc(client, 'bc_area_register', {
    p_nome: required(nome, 'Nome'),
    p_telefone: required(telefone, 'WhatsApp'),
    p_consentimento: consentimento === true,
  });

export const getAreaProfile = ({ client }) => rpc(client, 'bc_area_profile');

export const updateAreaProfile = ({ client, nome, telefone }) =>
  rpc(client, 'bc_area_update_profile', {
    p_nome: required(nome, 'Nome'),
    p_telefone: required(telefone, 'WhatsApp'),
  });
