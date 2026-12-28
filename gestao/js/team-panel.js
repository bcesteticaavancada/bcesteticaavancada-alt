import { listChatStaff } from './chat-api.js';
import {
  deleteTeamMessage, listTeamConversations, listTeamMessages, listTeamReturns,
  markTeamRead, openTeamChannel, openTeamDm, pinTeamMessage, sendTeamMessage,
  subscribeTeamMessages,
} from './team-api.js';

const escapeHtml = (value) => String(value ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const fmtDate = (value) => {
  if (!value) return '';
  const d = new Date(`${value}T12:00:00`);
  return Number.isNaN(d.getTime()) ? String(value)
    : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
};

// Comunicação interna da equipe + retornos que precisam de contato.
// Cliente nunca vê esta seção: as RPCs exigem equipe ativa e as tabelas
// internas são separadas do chat com clientes.
export async function initTeamPanel({ client, profile, host, onUnreadChange = null }) {
  if (!host) return { refresh: async () => {} };
  host.innerHTML = `
    <div class="bcg-section-head">
      <div><p class="bcg-eyebrow">EQUIPE BC</p><h2>Comunicação interna</h2></div>
    </div>
    <p class="bcg-muted">Canal da equipe e mensagens diretas entre colaboradores. A cliente não vê nada daqui.</p>
    <p class="bcg-status" data-team-status role="status" aria-live="polite"></p>
    <div data-team-returns></div>
    <div class="bcg-chat-layout">
      <div>
        <button class="bcg-button" type="button" data-team-channel>Canal Equipe BC</button>
        <label class="bcg-muted">Mensagem direta
          <select class="bcg-input" data-team-dm><option value="">Escolha a pessoa…</option></select>
        </label>
        <div class="bcg-chat-list" data-team-list><div class="bcg-empty">Carregando…</div></div>
      </div>
      <div class="bcg-chat-thread" data-team-thread>
        <div class="bcg-empty">Abra o canal ou escolha uma pessoa.</div>
      </div>
    </div>`;
  const ui = {
    status: host.querySelector('[data-team-status]'),
    list: host.querySelector('[data-team-list]'),
    thread: host.querySelector('[data-team-thread]'),
    dm: host.querySelector('[data-team-dm]'),
    returns: host.querySelector('[data-team-returns]'),
  };
  let conversations = [];
  let staff = [];
  let currentId = null;
  let unsubscribe = null;
  const nameOf = (userId) => staff.find((s) => s.user_id === userId)?.display_name ?? 'Equipe';
  const setStatus = (t) => { ui.status.textContent = t ?? ''; };

  async function renderReturns() {
    try {
      const items = await listTeamReturns({ client });
      const pending = (items ?? []).filter((i) => !i.ja_agendou);
      ui.returns.innerHTML = pending.length ? `
        <div class="bcg-empty"><strong>Retornos para contato (${pending.length})</strong>
        ${pending.slice(0, 10).map((i) => `<div>${escapeHtml(i.cliente_nome)}
          ${i.procedimento ? `• ${escapeHtml(i.procedimento)}` : ''}
          • retorno ${escapeHtml(fmtDate(i.retorno_sugerido_em))}
          ${i.profissional ? `• ${escapeHtml(i.profissional)}` : ''}</div>`).join('')}
        </div>` : '';
    } catch { ui.returns.innerHTML = ''; }
  }

  function renderList() {
    ui.list.innerHTML = conversations.length ? conversations.map((c) => `
      <button class="bcg-chat-item" type="button" data-team-open="${escapeHtml(c.id)}">
        <strong>${escapeHtml(c.tipo === 'canal' ? (c.titulo || 'Equipe BC') : (c.outro_nome || 'Mensagem direta'))}</strong>
        ${Number(c.nao_lidas) ? `<span class="bcg-chip">${escapeHtml(c.nao_lidas)}</span>` : ''}
        <span class="bcg-muted">${escapeHtml(c.previa ?? '')}</span>
      </button>`).join('')
      : '<div class="bcg-empty">Nenhuma conversa interna ainda.</div>';
    ui.list.querySelectorAll('[data-team-open]').forEach((b) =>
      b.addEventListener('click', () => openConversation(b.dataset.teamOpen)));
  }

  async function refresh() {
    try {
      conversations = await listTeamConversations({ client }) ?? [];
      renderList();
    } catch (error) {
      ui.list.innerHTML = '<div class="bcg-empty">Comunicação interna ainda não ativada neste ambiente.</div>';
      setStatus(error.message);
    }
    renderReturns();
  }

  async function renderThread() {
    const messages = await listTeamMessages({ client, conversationId: currentId });
    const pinned = messages.filter((m) => m.pinned_at && !m.deleted_at);
    ui.thread.innerHTML = `
      ${pinned.length ? `<div class="bcg-empty"><strong>Avisos fixados</strong>
        ${pinned.map((m) => `<div>📌 ${escapeHtml(m.corpo)}</div>`).join('')}</div>` : ''}
      <div class="bcg-chat-messages">
      ${messages.length ? messages.map((m) => `
        <div class="bcg-chat-message">
          <strong>${escapeHtml(nameOf(m.sender_user_id))}</strong>
          <span>${m.deleted_at ? '<em>Mensagem apagada</em>' : escapeHtml(m.corpo)}</span>
          ${!m.deleted_at && profile?.role === 'admin'
            ? `<button class="bcg-small-button" type="button" data-team-pin="${escapeHtml(m.id)}" data-pin="${m.pinned_at ? '0' : '1'}">${m.pinned_at ? 'Desfixar' : 'Fixar aviso'}</button>` : ''}
          ${!m.deleted_at
            ? `<button class="bcg-small-button" type="button" data-team-del="${escapeHtml(m.id)}">Apagar</button>` : ''}
        </div>`).join('') : '<div class="bcg-empty">Nenhuma mensagem ainda.</div>'}
      </div>
      <form data-team-form class="bcg-form">
        <label class="bcg-sr-only" for="bcTeamText">Mensagem para a equipe</label>
        <textarea id="bcTeamText" class="bcg-input" rows="2" maxlength="4000" required
          placeholder="Mensagem para a equipe…"></textarea>
        <button class="bcg-button" type="submit">Enviar</button>
      </form>`;
    ui.thread.querySelector('[data-team-form]').addEventListener('submit', async (event) => {
      event.preventDefault();
      const text = event.currentTarget.querySelector('textarea').value;
      try {
        await sendTeamMessage({ client, conversationId: currentId, corpo: text });
        await renderThread(); await refresh();
      } catch (error) { setStatus(error.message); }
    });
    ui.thread.querySelectorAll('[data-team-pin]').forEach((b) =>
      b.addEventListener('click', async () => {
        try {
          await pinTeamMessage({ client, messageId: b.dataset.teamPin, pin: b.dataset.pin === '1' });
          await renderThread();
        } catch (error) { setStatus(error.message); }
      }));
    ui.thread.querySelectorAll('[data-team-del]').forEach((b) =>
      b.addEventListener('click', async () => {
        if (!confirm('Apagar esta mensagem interna?')) return;
        try {
          await deleteTeamMessage({ client, messageId: b.dataset.teamDel });
          await renderThread(); await refresh();
        } catch (error) { setStatus(error.message); }
      }));
  }

  async function openConversation(id) {
    currentId = id;
    unsubscribe?.();
    unsubscribe = subscribeTeamMessages({
      client, conversationId: id,
      onMessage: () => { renderThread().catch(() => {}); refresh(); },
    });
    try {
      await renderThread();
      await markTeamRead({ client, conversationId: id });
      onUnreadChange?.();
      await refresh();
    } catch (error) { setStatus(error.message); }
  }

  host.querySelector('[data-team-channel]').addEventListener('click', async () => {
    try {
      const conv = await openTeamChannel({ client });
      await refresh();
      await openConversation(conv.id);
    } catch (error) { setStatus(error.message); }
  });
  ui.dm.addEventListener('change', async () => {
    if (!ui.dm.value) return;
    try {
      const conv = await openTeamDm({ client, otherUserId: ui.dm.value });
      ui.dm.value = '';
      await refresh();
      await openConversation(conv.id);
    } catch (error) { setStatus(error.message); }
  });

  staff = await listChatStaff({ client }).catch(() => []);
  ui.dm.innerHTML = '<option value="">Escolha a pessoa…</option>' + staff
    .filter((s) => s.user_id !== profile?.user_id)
    .map((s) => `<option value="${escapeHtml(s.user_id)}">${escapeHtml(s.display_name)}</option>`)
    .join('');
  await refresh();
  const wanted = new URLSearchParams(globalThis.location?.search ?? '').get('equipe');
  if (wanted && conversations.some((c) => c.id === wanted)) await openConversation(wanted);
  return { refresh, destroy() { unsubscribe?.(); } };
}
