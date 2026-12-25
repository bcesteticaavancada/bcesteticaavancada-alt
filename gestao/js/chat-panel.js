import {
  chatUnreadTotal,
  closeChat,
  listChatConversations,
  listChatMessages,
  markChatRead,
  sendChatMessage,
  subscribeChatMessages,
} from './chat-api.js';

export const CHAT_NOTICE =
  'Este chat não é canal de urgência. Em emergência, procure atendimento imediato. ' +
  'Respondemos no horário de funcionamento da clínica.';

const escapeHtml = (value) => String(value ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');

const formatWhen = (value) => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
};

export function renderChatShell(root) {
  root.innerHTML = `
    <div class="bcg-section-head">
      <div><p class="bcg-eyebrow">CONVERSAS</p><h2>Chat com as clientes</h2></div>
    </div>
    <p class="bcg-chat-notice" role="note">${escapeHtml(CHAT_NOTICE)}</p>
    <p class="bcg-status" data-chat-status role="status" aria-live="polite"></p>
    <div class="bcg-chat-layout">
      <div class="bcg-chat-list" data-chat-list><div class="bcg-empty">Carregando conversas…</div></div>
      <div class="bcg-chat-thread" data-chat-thread>
        <div class="bcg-empty">Selecione uma conversa.</div>
      </div>
    </div>`;
  return {
    status: root.querySelector('[data-chat-status]'),
    list: root.querySelector('[data-chat-list]'),
    thread: root.querySelector('[data-chat-thread]'),
  };
}

export async function initChatPanel({ client, profile, root = document }) {
  const host = root.getElementById('conversas');
  if (!host) return { refresh: async () => {} };
  const ui = renderChatShell(host);
  let conversations = [];
  let currentId = null;
  let unsubscribe = null;
  let pollTimer = null;

  const setStatus = (text) => { ui.status.textContent = text ?? ''; };

  function renderList() {
    if (!conversations.length) {
      ui.list.innerHTML = '<div class="bcg-empty">Nenhuma conversa ainda. As conversas aparecem quando a cliente vinculada fala com a BC ou quando a equipe abre uma conversa.</div>';
      return;
    }
    ui.list.innerHTML = conversations.map((item) => `
      <button type="button" class="bcg-chat-item${item.id === currentId ? ' is-active' : ''}"
        data-chat-open="${escapeHtml(item.id)}">
        <span class="bcg-chat-item-top">
          <strong>${escapeHtml(item.cliente_nome ?? 'Cliente')}</strong>
          <small>${escapeHtml(formatWhen(item.last_message_at))}</small>
        </span>
        <span class="bcg-chat-item-preview">${escapeHtml(item.ultima_mensagem ?? 'Sem mensagens')}</span>
        <span class="bcg-chat-item-meta">
          ${item.assigned_nome ? `Responsável: ${escapeHtml(item.assigned_nome)}` : 'Sem responsável'}
          · ${escapeHtml(item.status)}
          ${Number(item.nao_lidas) > 0 ? `<span class="bcg-chip">${Number(item.nao_lidas)}</span>` : ''}
        </span>
      </button>`).join('');
    ui.list.querySelectorAll('[data-chat-open]').forEach((button) => {
      button.addEventListener('click', () => openConversation(button.dataset.chatOpen));
    });
  }

  async function refreshList() {
    try {
      conversations = await listChatConversations({ client });
      renderList();
      setStatus('');
    } catch (error) {
      // Migration ainda não aplicada: tela fica inerte sem quebrar o painel.
      ui.list.innerHTML = '<div class="bcg-empty">Chat ainda não ativado neste ambiente.</div>';
      setStatus(error.message);
    }
  }

  async function renderThread(conversation) {
    const messages = await listChatMessages({ client, conversationId: conversation.id });
    const mine = profile?.user_id;
    ui.thread.innerHTML = `
      <div class="bcg-chat-thread-head">
        <strong>${escapeHtml(conversation.cliente_nome ?? 'Cliente')}</strong>
        <span>${escapeHtml(conversation.status)}${conversation.assigned_nome ? ` · ${escapeHtml(conversation.assigned_nome)}` : ''}</span>
        ${profile?.role === 'admin' && conversation.status !== 'encerrada'
          ? '<button type="button" class="bcg-small-button" data-chat-close>Encerrar</button>' : ''}
      </div>
      <div class="bcg-chat-messages" data-chat-messages>
        ${messages.length ? messages.map((message) => `
          <div class="bcg-chat-bubble${message.sender_user_id === mine ? ' is-mine' : ''}">
            <p>${message.deleted_at ? '<em>Mensagem apagada</em>' : escapeHtml(message.corpo)}</p>
            <small>${escapeHtml(formatWhen(message.created_at))}</small>
          </div>`).join('') : '<div class="bcg-empty">Nenhuma mensagem nesta conversa.</div>'}
      </div>
      <form class="bcg-chat-form" data-chat-form>
        <label class="bcg-sr-only" for="bcChatInput">Mensagem</label>
        <textarea id="bcChatInput" class="bcg-input" rows="2" maxlength="4000"
          placeholder="Escreva para a cliente…" ${conversation.status === 'encerrada' ? 'disabled' : ''}></textarea>
        <button class="bcg-button" type="submit" ${conversation.status === 'encerrada' ? 'disabled' : ''}>Enviar</button>
      </form>`;
    const box = ui.thread.querySelector('[data-chat-messages]');
    if (box) box.scrollTop = box.scrollHeight;
    ui.thread.querySelector('[data-chat-close]')?.addEventListener('click', async () => {
      try {
        await closeChat({ client, conversationId: conversation.id });
        await refreshList();
        const updated = conversations.find((item) => item.id === conversation.id);
        if (updated) await renderThread(updated);
      } catch (error) { setStatus(error.message); }
    });
    ui.thread.querySelector('[data-chat-form]')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const input = ui.thread.querySelector('#bcChatInput');
      const corpo = input.value;
      input.disabled = true;
      try {
        await sendChatMessage({ client, conversationId: conversation.id, corpo });
        input.value = '';
        await renderThread(conversation);
        await refreshList();
      } catch (error) {
        setStatus(error.message);
      } finally {
        input.disabled = false;
        input.focus();
      }
    });
  }

  async function openConversation(conversationId) {
    currentId = conversationId;
    renderList();
    const conversation = conversations.find((item) => item.id === conversationId);
    if (!conversation) return;
    unsubscribe?.();
    unsubscribe = subscribeChatMessages({
      client,
      conversationId,
      onMessage: () => { renderThread(conversation).catch(() => {}); refreshList(); },
    });
    try {
      await renderThread(conversation);
      await markChatRead({ client, conversationId });
      await refreshList();
    } catch (error) { setStatus(error.message); }
  }

  await refreshList();
  // Fallback de polling quando o Realtime não está disponível.
  pollTimer = setInterval(() => { refreshList(); }, 30000);

  return {
    refresh: refreshList,
    destroy() {
      unsubscribe?.();
      if (pollTimer) clearInterval(pollTimer);
    },
  };
}

export function startChatBadge({ client, root = document, authorize } = {}) {
  const badges = () => root.querySelectorAll('[data-chat-badge]');
  let stopped = false;
  async function tick() {
    if (stopped) return;
    try {
      if (authorize && !(await authorize())) return;
      const total = Number(await chatUnreadTotal({ client })) || 0;
      badges().forEach((badge) => {
        badge.textContent = total > 99 ? '99+' : String(total);
        badge.hidden = total === 0;
      });
    } catch {
      badges().forEach((badge) => { badge.hidden = true; });
    }
  }
  tick();
  const timer = setInterval(tick, 30000);
  return { stop() { stopped = true; clearInterval(timer); }, refresh: tick };
}
