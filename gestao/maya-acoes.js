/* Camada de ações da Maya na BC Gestão — autonomia com travas.
   Executa somente com o cliente Supabase da sessão de quem está usando,
   pelos mesmos caminhos oficiais dos painéis (clientes-api, agenda-api,
   support-api). Toda gravação nasce como "preparo" com resumo e só roda
   após confirmação explícita. Sem exclusão, sem financeiro, sem
   prontuário/anamnese/consentimento, sem chave administrativa, sem contornar RLS. */
import { listClients, getClient, createClientV2, updateClientV2, findPotentialDuplicates } from './js/clientes-api.js';
import { listAppointments, listActiveProcedures, listEligibleProcedures, listStaffDirectory, createAppointment, updateAppointment, setAppointmentStatus } from './js/agenda-api.js';
import { getSupportClient, updateSupportClient } from './js/support-api.js';
import { clinicLocalDateTimeToIso } from './js/agenda-format.js';

export const FORBIDDEN = ['exclu', 'apag', 'arquiv', 'financeiro', 'pagamento', 'comissão', 'comissao', 'prontuário', 'prontuario', 'anamnese', 'consentimento', 'permissão', 'permissao', 'senha'];
export const EDITABLE_FIELDS = ['nome', 'telefone', 'email'];

const normalize = (v) => String(v || '').toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

export function canAct(profile, action) {
  if (!profile?.active) return false;
  if (profile.role === 'admin' || profile.role === 'colaborador') return true;
  if (profile.role === 'admin_criacao') return ['buscar', 'alterar'].includes(action);
  return false;
}

export function cleanPhone(value) {
  const raw = String(value || '').trim();
  if (!/^[+\d() .\-]+$/.test(raw)) return '';
  let digits = raw.replace(/\D/g, '');
  if (/^55\d{10,11}$/.test(digits)) digits = digits.slice(2);
  return /^[1-9]{2}(?:9\d{8}|[2-5]\d{7})$/.test(digits) ? digits : '';
}

export function parseDateTime(value) {
  const raw = String(value || '').trim();
  const br = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(?:às\s+)?(\d{1,2})[:h](\d{2})?)?$/i);
  if (br) {
    const [, d, m, y, hh = '9', mm = '00'] = br;
    return clinicLocalDateTimeToIso(`${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}T${hh.padStart(2, '0')}:${mm}`);
  }
  const iso = raw.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
  if (iso) return clinicLocalDateTimeToIso(`${iso[1]}T${iso[2]}`);
  return null;
}

function deny(profile, action) {
  if (!canAct(profile, action)) throw new Error('Seu perfil não permite esta ação pela Maya. Use a tela correspondente ou fale com a Mel.');
}

/* Códigos crus do banco viram mensagem amigável; código interno nunca vaza. */
const FRIENDLY_ERRORS = {
  slot_unavailable: 'Esse horário não está disponível para essa profissional. Quer tentar outro horário?',
  period: 'Esse período não está aberto na agenda dessa profissional. Quer tentar outra data?',
  profile: 'Não consegui confirmar o perfil dessa profissional na agenda. Confira na tela da agenda.',
  invalid: 'Alguma informação do agendamento não foi aceita. Confira cliente, procedimento e horário e tente de novo.',
  rate_limit_exceeded: 'Muitas tentativas seguidas. Aguarde um instante e tente de novo.',
};
export function friendlyAgendaError(error) {
  const raw = String(error?.message || error || '');
  for (const [code, message] of Object.entries(FRIENDLY_ERRORS)) {
    if (raw.includes(code)) return Object.assign(new Error(message), { code });
  }
  if (/^[a-z][a-z0-9_]*$/.test(raw.trim())) return new Error('Não consegui concluir na agenda agora. Confira na tela da agenda e tente de novo.');
  return error instanceof Error ? error : new Error(raw || 'Não consegui concluir agora.');
}

/* Desambiguação não é erro final: carrega as opções para o fluxo continuar. */
function ambiguous(field, options, message) {
  return Object.assign(new Error(message), { code: 'maya-ambiguo', field, options });
}

function pending(kind, summary, run) {
  return { kind, summary, confirmed: false, run };
}

export async function confirmAction(action) {
  if (!action || typeof action.run !== 'function') throw new Error('Nenhuma ação aguardando confirmação.');
  action.confirmed = true;
  return action.run();
}

export async function searchClients({ client, profile, query }) {
  deny(profile, 'buscar');
  const term = String(query || '').trim();
  if (term.length < 2) throw new Error('Digite pelo menos 2 letras ou parte do telefone para buscar.');
  if (profile.role === 'admin_criacao') {
    const { data, error } = await client.rpc('bc_creation_list', { p_section: 'clientes', p_offset: 0, p_search: term, p_cliente_id: null });
    if (error) throw new Error('Não foi possível buscar clientes agora.');
    return (data?.rows || []).slice(0, 8).map((r) => ({ id: r.id, nome: r.nome, telefone: r.telefone || '' }));
  }
  const rows = await listClients({ client, search: term });
  return rows.slice(0, 8).map((r) => ({ id: r.id, nome: r.nome, telefone: r.telefone || '', email: r.email || '' }));
}

export async function prepareCreateClient({ client, profile, nome, telefone, email = '' }) {
  deny(profile, 'cadastrar');
  const name = String(nome || '').trim().replace(/\s+/g, ' ');
  const phone = cleanPhone(telefone);
  if (name.length < 2) throw new Error('Preciso do nome completo da cliente.');
  if (!phone) throw new Error('Confira o telefone/WhatsApp com DDD.');
  const duplicates = await findPotentialDuplicates({ client, cpf: '', nome: name, dataNascimento: '', telefone: phone });
  const dupText = duplicates.length
    ? `\nAtenção: já existe cadastro parecido (${duplicates.slice(0, 3).map((d) => d.nome).join('; ')}). Confira se não é a mesma pessoa antes de confirmar.`
    : '';
  return pending('cadastrar-cliente',
    `Cadastrar cliente:\n• Nome: ${name}\n• Telefone: ${phone}${email ? `\n• E-mail: ${email}` : ''}${dupText}`,
    async () => {
      const id = await createClientV2({ client, payload: { nome: name, telefone: phone, email: email || '' } });
      return `Cliente ${name} cadastrada com sucesso.`;
    });
}

export async function prepareUpdateClient({ client, profile, clienteId, field, value }) {
  deny(profile, 'alterar');
  if (!EDITABLE_FIELDS.includes(field)) throw new Error('Pela Maya eu altero só nome, telefone ou e-mail. Outros dados ficam na tela do cadastro.');
  const clean = field === 'telefone' ? cleanPhone(value) : String(value || '').trim();
  if (!clean) throw new Error(field === 'telefone' ? 'Confira o telefone com DDD.' : 'Informe o novo valor.');
  if (profile.role === 'admin_criacao') {
    const current = await getSupportClient({ client, clientId: clienteId });
    const record = current?.client || current;
    return pending('alterar-cliente',
      `Alterar cadastro de ${record?.nome || 'cliente'}:\n• ${field}: ${record?.[field] || '—'} → ${clean}`,
      async () => {
        await updateSupportClient({ client, clientId: clienteId, expectedUpdatedAt: record?.updated_at, patch: { [field]: clean } });
        return `Cadastro atualizado: ${field} agora é ${clean}.`;
      });
  }
  const record = await getClient({ client, clienteId });
  const payload = { nome: record.nome, telefone: record.telefone, email: record.email || '', [field]: clean };
  return pending('alterar-cliente',
    `Alterar cadastro de ${record.nome}:\n• ${field}: ${record[field] || '—'} → ${clean}`,
    async () => {
      await updateClientV2({ client, clienteId, payload });
      return `Cadastro de ${payload.nome} atualizado: ${field} agora é ${clean}.`;
    });
}

async function resolveProcedure({ client, profile, professionalId, procedureName }) {
  const list = professionalId
    ? await listEligibleProcedures({ client, professionalUserId: professionalId }).catch(() => listActiveProcedures({ client }))
    : await listActiveProcedures({ client });
  const term = normalize(procedureName);
  const exact = list.find((p) => normalize(p.nome) === term);
  if (exact) return exact;
  const found = list.filter((p) => normalize(p.nome).includes(term));
  if (found.length === 1) return found[0];
  if (!found.length) throw new Error(`Não encontrei procedimento parecido com "${procedureName}". Confira o nome na biblioteca.`);
  const options = found.slice(0, 5).map((p) => p.nome);
  throw ambiguous('procedimento', options, `Encontrei mais de um procedimento parecido. Qual deles?`);
}

async function resolveProfessional({ client, profile, professionalName }) {
  const canChoose = profile.role === 'admin' || profile.pode_gerenciar_agendas === true;
  if (!canChoose) return { user_id: profile.user_id, display_name: profile.display_name || 'você' };
  if (!professionalName) throw new Error('Para qual profissional?');
  const staff = await listStaffDirectory({ client });
  const term = normalize(professionalName);
  const exact = staff.find((s) => normalize(s.display_name) === term);
  if (exact) return exact;
  const found = staff.filter((s) => normalize(s.display_name).includes(term));
  if (found.length === 1) return found[0];
  if (!found.length) throw new Error(`Não encontrei a profissional "${professionalName}".`);
  throw ambiguous('profissional', found.slice(0, 5).map((s) => s.display_name), 'Encontrei mais de uma profissional parecida. Qual delas?');
}

export async function prepareCreateAppointment({ client, profile, cliente, procedimento, profissional = '', dataHora }) {
  deny(profile, 'agendar');
  const inicioIso = parseDateTime(dataHora);
  if (!inicioIso) throw new Error('Informe data e hora assim: 26/12/2026 14:30.');
  const professional = await resolveProfessional({ client, profile, professionalName: profissional });
  const procedure = await resolveProcedure({ client, profile, professionalId: professional.user_id, procedureName: procedimento });
  const when = new Date(inicioIso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  return pending('criar-agendamento',
    `Criar agendamento:\n• Cliente: ${cliente.nome}\n• Procedimento: ${procedure.nome}\n• Profissional: ${professional.display_name}\n• Quando: ${when}`,
    async () => {
      await createAppointment({ client, clienteId: cliente.id, colaboradoraUserId: professional.user_id, procedimentoId: procedure.id, inicioIso }).catch((e) => { throw friendlyAgendaError(e); });
      return `Agendamento criado para ${cliente.nome} (${procedure.nome}) em ${when} com ${professional.display_name}.`;
    });
}

export async function listClientAppointments({ client, profile, clienteNome }) {
  deny(profile, 'agendar');
  const now = new Date();
  const rows = await listAppointments({ client, fromIso: now.toISOString(), toIso: new Date(now.getTime() + 60 * 864e5).toISOString() });
  const term = normalize(clienteNome);
  return rows.filter((r) => (r.status || 'agendado') === 'agendado' &&
    normalize(r.cliente_nome || r.clientes?.nome || r.nome_cliente || '').includes(term)).slice(0, 8);
}

export function appointmentLabel(row) {
  const when = new Date(row.inicio).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  return `${row.cliente_nome || row.clientes?.nome || 'Cliente'} — ${row.procedimento_nome || row.procedimentos?.nome || 'Procedimento'} — ${when}`;
}

export async function prepareReschedule({ client, profile, appointment, dataHora }) {
  deny(profile, 'agendar');
  const inicioIso = parseDateTime(dataHora);
  if (!inicioIso) throw new Error('Informe a nova data e hora assim: 26/12/2026 14:30.');
  const when = new Date(inicioIso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  return pending('remarcar-agendamento',
    `Remarcar:\n• ${appointmentLabel(appointment)}\n• Novo horário: ${when}`,
    async () => {
      await updateAppointment({ client, appointmentId: appointment.id, procedimentoId: appointment.procedimento_id, inicioIso }).catch((e) => { throw friendlyAgendaError(e); });
      return `Agendamento remarcado para ${when}.`;
    });
}

export async function prepareCancel({ client, profile, appointment }) {
  deny(profile, 'agendar');
  return pending('cancelar-agendamento',
    `Cancelar agendamento:\n• ${appointmentLabel(appointment)}\nO registro não é apagado; ele fica como cancelado no histórico.`,
    async () => {
      await setAppointmentStatus({ client, appointmentId: appointment.id, status: 'cancelado' }).catch((e) => { throw friendlyAgendaError(e); });
      return 'Agendamento cancelado.';
    });
}

export function forbiddenIntent(text) {
  const t = normalize(text);
  return FORBIDDEN.some((word) => t.includes(normalize(word)));
}
