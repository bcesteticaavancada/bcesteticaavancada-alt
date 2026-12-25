import {
  getWhatsappAdmin, saveWhatsappStaff, setWhatsappEnabled, listWhatsappLog,
} from './whatsapp-avisos-api.js';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

const STATUS = {
  pending: 'na fila', processing: 'enviando', sent: 'enviado',
  delivered: 'entregue', read: 'lido', failed: 'falhou',
  cancelled: 'cancelado', skipped: 'ignorado',
};
const EVENT = {
  confirmacao: 'Confirmação', lembrete_vespera: 'Lembrete de véspera',
  remarcacao: 'Remarcação', cancelamento: 'Cancelamento',
  resumo_dia: 'Resumo do dia',
};
const KIND = { cliente: 'cliente', profissional: 'profissional', gestora_copia: 'cópia da clínica' };

export async function initWhatsappAvisos({ client, root = document }) {
  const host = root.getElementById('whatsappAvisos');
  if (!host) return { refresh: async () => {} };

  async function refresh() {
    let data;
    try {
      data = await getWhatsappAdmin({ client });
    } catch {
      host.innerHTML = '<p class="bcg-muted">Avisos de WhatsApp ainda não '
        + 'ativados neste banco (migration pendente). Nada é enviado.</p>';
      return;
    }
    const settings = data.settings || {};
    const staff = data.staff || [];
    let log = [];
    try { log = await listWhatsappLog({ client }) || []; } catch { log = []; }
    host.innerHTML = `
      <p class="bcg-muted">Módulo ${settings.enabled
        ? '<strong>ligado</strong>' : '<strong>desligado</strong>'}.
        Avisos automáticos pelo número da BC (Kapso). A Mel só recebe
        cópias, nunca é remetente. Sem número conectado e sem chave no
        servidor, nada é enviado.</p>
      <label class="bcg-check"><input type="checkbox" id="waEnabled"
        ${settings.enabled ? 'checked' : ''}> Ligar avisos automáticos</label>
      <div class="bcg-form-grid">
        <label>ID do número na Kapso
          <input id="waPhoneNumberId" value="${esc(settings.phone_number_id || '')}"
            placeholder="preencher ao conectar o número"></label>
      </div>
      <h3>WhatsApp da equipe (privado)</h3>
      ${staff.map((person) => `
        <form class="bcg-form-grid" data-wa-staff="${esc(person.user_id)}">
          <label>${esc(person.display_name)} (${esc(person.role)})
            <input name="phone" inputmode="tel" value="${esc(person.phone || '')}"
              placeholder="DDD + número"></label>
          <label class="bcg-check"><input type="checkbox" name="notices"
            ${person.notices_enabled ? 'checked' : ''}> Receber avisos</label>
          <label class="bcg-check"><input type="checkbox" name="daily"
            ${person.daily_summary_enabled ? 'checked' : ''}> Resumo da manhã</label>
          <label class="bcg-check"><input type="checkbox" name="allCopies"
            ${person.receives_all_copies ? 'checked' : ''}>
            Cópia de todos os agendamentos (Mel)</label>
          <button class="bcg-small-button" type="submit">Salvar</button>
        </form>`).join('')}
      <p class="bcg-status" id="waStatus" role="status" aria-live="polite"></p>
      <h3>Últimos avisos</h3>
      ${log.length ? `<ul class="bcg-list">${log.map((row) => `
        <li>${esc(EVENT[row.event_type] || row.event_type)} para
          ${esc(KIND[row.recipient_kind] || row.recipient_kind)}
          ${esc(row.recipient_masked)} — ${esc(STATUS[row.status] || row.status)}
          · ${esc(row.template_name)} · R$ ${Number(row.estimated_cost_brl || 0).toFixed(3)}
          ${row.last_error ? `· erro: ${esc(row.last_error)}` : ''}</li>`).join('')}
        </ul>` : '<p class="bcg-muted">Nenhum aviso enfileirado ainda.</p>'}`;

    const status = host.querySelector('#waStatus');
    host.querySelector('#waEnabled')?.addEventListener('change', async (event) => {
      try {
        await setWhatsappEnabled({
          client, enabled: event.target.checked,
          phoneNumberId: host.querySelector('#waPhoneNumberId')?.value,
        });
        status.textContent = event.target.checked
          ? 'Avisos ligados. Confira número conectado e chave no servidor.'
          : 'Avisos desligados.';
        await refresh();
      } catch (error) { status.textContent = error.message; }
    });
    host.querySelectorAll('[data-wa-staff]').forEach((form) => {
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const fields = new FormData(form);
        try {
          await saveWhatsappStaff({
            client, userId: form.dataset.waStaff,
            phone: fields.get('phone'), notices: fields.get('notices'),
            daily: fields.get('daily'), allCopies: fields.get('allCopies'),
          });
          status.textContent = 'WhatsApp da equipe salvo.';
        } catch (error) { status.textContent = error.message; }
      });
    });
  }

  await refresh();
  return { refresh };
}
