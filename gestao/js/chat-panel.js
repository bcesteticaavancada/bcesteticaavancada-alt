import {
  approveClientLink,
  chatUnreadTotal,
  closeChat,
  deleteChatMessage,
  listChatConversations,
  listChatLinks,
  listChatMessages,
  listChatStaff,
  markChatRead,
  reassignChat,
  sendChatMessage,
  subscribeChatBadge,
  subscribeChatConversation,
  subscribeChatMessages,
  testChatPush,
} from './chat-api.js';
import { initTeamPanel } from './team-panel.js';
import { teamUnreadTotal } from './team-api.js';
import {
  beginEnableReturnPush,
  disableReturnPush,
  pushDeviceState,
} from './return-notifications.js';

export const CHAT_NOTICE =
  'Este chat não é canal de urgência. Em emergência, procure atendimento imediato. ' +
  'Respondemos no horário de funcionamento da clínica.';

const escapeHtml = (value) => String(value ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');

// Telefone da cliente só chega da RPC para admin/responsável; aqui só
// formata e monta o link de chamada. Sem número válido, não mostra nada.
export function chatWhatsappDigits(value) {
  let digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  return digits.length === 12 || digits.length === 13 ? digits : '';
}

export function formatChatPhone(value) {
  const digits = chatWhatsappDigits(value);
  if (!digits) return '';
  const local = digits.slice(2);
  const ddd = local.slice(0, 2);
  const rest = local.slice(2);
  const split = rest.length === 9 ? 5 : 4;
  return `(${ddd}) ${rest.slice(0, split)}-${rest.slice(split)}`;
}

export function chatWhatsappHref(value) {
  const digits = chatWhatsappDigits(value);
  return digits ? `https://wa.me/${digits}` : '';
}

const whatsappLine = (telefone, { link = false } = {}) => {
  const formatted = formatChatPhone(telefone);
  if (!formatted) return '';
  const href = link ? chatWhatsappHref(telefone) : '';
  return `WhatsApp: ${escapeHtml(formatted)}${href
    ? ` · <a class="bcg-chat-whatsapp" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">Chamar no WhatsApp</a>`
    : ''}`;
};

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
    <div class="bcg-chat-push" data-chat-push></div>
    <label class="bcg-sr-only" for="bcChatSearch">Buscar conversa</label>
    <input id="bcChatSearch" class="bcg-input" type="search" placeholder="Buscar por nome ou WhatsApp…" data-chat-search>
    <div data-chat-links></div>
    <div class="bcg-chat-layout">
      <div class="bcg-chat-list" data-chat-list><div class="bcg-empty">Carregando conversas…</div></div>
      <div class="bcg-chat-thread" data-chat-thread>
        <div class="bcg-empty">Selecione uma conversa.</div>
      </div>
    </div>
    <section data-team-panel></section>`;
  return {
    status: root.querySelector('[data-chat-status]'),
    list: root.querySelector('[data-chat-list]'),
    thread: root.querySelector('[data-chat-thread]'),
    links: root.querySelector('[data-chat-links]'),
    search: root.querySelector('[data-chat-search]'),
    push: root.querySelector('[data-chat-push]'),
    team: root.querySelector('[data-team-panel]'),
  };
}

export async function initChatPanel({ client, profile, root = document, onUnreadChange = null }) {
  const host = root.getElementById('conversas');
  if (!host) return { refresh: async () => {} };
  const ui = renderChatShell(host);
  let conversations = [];
  let currentId = null;
  let unsubscribe = null;
  let unsubscribeConv = null;
  let pollTimer = null;
  let staff = [];

  const setStatus = (text) => { ui.status.textContent = text ?? ''; };

  const QUICK_REPLIES = [
    'Olá! Como posso ajudar?',
    'Respondemos seg–sáb, das 9h às 19h. Já te retorno.',
    'Para agendar, é só tocar em Agendar no site ou me dizer o melhor dia e horário.',
    'Obrigada pela mensagem! Qualquer coisa, estou por aqui.',
  ];
  function visibleConversations() {
    const term = (ui.search?.value ?? '').trim().toLowerCase();
    const digits = term.replace(/\D/g, '');
    return [...conversations]
      .sort((a, b) => (Number(b.nao_lidas) || 0) - (Number(a.nao_lidas) || 0)
        || String(b.last_message_at ?? '').localeCompare(String(a.last_message_at ?? '')))
      .filter((item) => !term
        || String(item.cliente_nome ?? '').toLowerCase().includes(term)
        || (digits && String(item.cliente_telefone ?? '').replace(/\D/g, '').includes(digits)));
  }
  function renderList() {
    const visible = visibleConversations();
    if (!visible.length) {
      if (conversations.length) {
        ui.list.innerHTML = '<div class="bcg-empty">Nenhuma conversa encontrada para essa busca.</div>';
        return;
      }
      ui.list.innerHTML = profile?.role === 'admin'
        ? '<div class="bcg-empty">Nenhuma conversa ainda. As conversas aparecem quando a cliente vinculada fala com a BC ou quando a equipe abre uma conversa.</div>'
        : '<div class="bcg-empty">Nenhuma conversa atribuída a você no momento.</div>';
      return;
    }
    ui.list.innerHTML = visible.map((item) => `
      <button type="button" class="bcg-chat-item${item.id === currentId ? ' is-active' : ''}"
        data-chat-open="${escapeHtml(item.id)}">
        <span class="bcg-chat-item-top">
          <strong>${escapeHtml(item.cliente_nome ?? 'Cliente')}</strong>
          <small>${escapeHtml(formatWhen(item.last_message_at))}</small>
        </span>
        <span class="bcg-chat-item-preview">${escapeHtml(item.ultima_mensagem ?? 'Sem mensagens')}</span>
        ${whatsappLine(item.cliente_telefone)
          ? `<span class="bcg-chat-item-meta">${whatsappLine(item.cliente_telefone)}</span>` : ''}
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


  // Notificação no aparelho (PWA instalado): mesma inscrição dos
  // lembretes de retorno. Cada pessoa liga no próprio celular.
  async function renderPushCard() {
    if (!ui.push) return;
    const state = await pushDeviceState().catch(() => ({
      supported: false, permission: 'default', subscribed: false,
      unavailable: 'Notificações indisponíveis neste aparelho.',
    }));
    const installHint = 'Para receber com o site fechado, instale o app da BC: '
      + 'no Android, menu do navegador → Instalar app; '
      + 'no iPhone, Compartilhar → Adicionar à Tela de Início e abra pelo ícone.';
    if (!state.supported) {
      ui.push.innerHTML = `
        <div class="bcg-chat-item">
          <strong>Notificações do chat neste aparelho</strong>
          <span class="bcg-chat-item-preview">${escapeHtml(state.unavailable)}</span>
          <span class="bcg-chat-item-meta">${escapeHtml(installHint)}</span>
        </div>`;
      return;
    }
    ui.push.innerHTML = `
      <div class="bcg-chat-item">
        <strong>Notificações do chat neste aparelho: ${state.subscribed ? 'ligadas' : 'desligadas'}</strong>
        <span class="bcg-chat-item-preview">${state.subscribed
          ? 'Você é avisado quando uma cliente manda mensagem, mesmo com o site fechado.'
          : 'Ligue para ser avisado quando uma cliente mandar mensagem, mesmo com o site fechado.'}</span>
        <span class="bcg-chat-item-meta">${escapeHtml(installHint)}</span>
        <span class="bcg-chat-item-meta">
          ${state.subscribed
            ? '<button type="button" class="bcg-small-button" data-push-test>Enviar teste</button>'
              + '<button type="button" class="bcg-small-button" data-push-off>Desligar neste aparelho</button>'
            : '<button type="button" class="bcg-small-button" data-push-on>Ligar notificações</button>'}
        </span>
      </div>`;
    ui.push.querySelector('[data-push-on]')?.addEventListener('click', () => {
      // Sem await antes: a permissão nasce direto do toque (iOS).
      const enabling = beginEnableReturnPush({ client });
      enabling.then(async () => {
        setStatus('Notificações ligadas neste aparelho.');
        await renderPushCard();
      }).catch((error) => { setStatus(error.message); });
    });
    ui.push.querySelector('[data-push-off]')?.addEventListener('click', async () => {
      try {
        await disableReturnPush({ client });
        setStatus('Notificações desligadas neste aparelho.');
        await renderPushCard();
      } catch (error) { setStatus(error.message); }
    });
    ui.push.querySelector('[data-push-test]')?.addEventListener('click', async () => {
      try {
        const result = await testChatPush({ client });
        setStatus(result?.ok
          ? 'Teste enviado. A notificação chega em até 1 minuto.'
          : 'Nenhum aparelho ligado para esta conta ainda.');
      } catch (error) { setStatus(error.message); }
    });
  }

  async function renderLinks() {
    if (profile?.role !== 'admin' || !ui.links) return;
    try {
      const links = await listChatLinks({ client });
      const pendentes = links.filter((l) => l.status === 'pendente');
      const confirmados = links.filter((l) => l.status === 'confirmado');
      if (!pendentes.length && !confirmados.length) { ui.links.innerHTML = ''; return; }
      const row = (l, actions) => `
        <div class="bcg-chat-item">
          <span class="bcg-chat-item-top"><strong>${escapeHtml(l.cliente_nome ?? 'Cliente')}</strong>
          <small>${escapeHtml(l.status)}</small></span>
          <span class="bcg-chat-item-preview">Conta: ${escapeHtml(l.conta_email ?? '—')}</span>
          ${whatsappLine(l.cliente_telefone, { link: true })
            ? `<span class="bcg-chat-item-meta">${whatsappLine(l.cliente_telefone, { link: true })}</span>` : ''}
          <span class="bcg-chat-item-meta">${actions}</span>
        </div>`;
      ui.links.innerHTML = `
        ${pendentes.length ? `<h3>Vínculos aguardando aprovação</h3>${pendentes.map((l) => row(l, `
          <button type="button" class="bcg-small-button" data-link-approve="${escapeHtml(l.user_id)}">Aprovar</button>
          <button type="button" class="bcg-small-button" data-link-reject="${escapeHtml(l.user_id)}">Recusar</button>`)).join('')}` : ''}
        ${confirmados.length ? `<h3>Clientes vinculadas ao chat</h3>${confirmados.map((l) => row(l, `
          <button type="button" class="bcg-small-button" data-link-reject="${escapeHtml(l.user_id)}">Revogar</button>`)).join('')}` : ''}`;
      ui.links.querySelectorAll('[data-link-approve]').forEach((b) => b.addEventListener('click', async () => {
        try { await approveClientLink({ client, userId: b.dataset.linkApprove, confirm: true }); await refreshList(); }
        catch (error) { setStatus(error.message); }
      }));
      ui.links.querySelectorAll('[data-link-reject]').forEach((b) => b.addEventListener('click', async () => {
        try { await approveClientLink({ client, userId: b.dataset.linkReject, confirm: false }); await refreshList(); }
        catch (error) { setStatus(error.message); }
      }));
    } catch { ui.links.innerHTML = ''; }
  }

  async function refreshList() {
    try {
      conversations = await listChatConversations({ client });
      renderList();
      setStatus('');
      renderLinks();
      onUnreadChange?.();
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
        ${whatsappLine(conversation.cliente_telefone, { link: true })
          ? `<span class="bcg-chat-item-meta">${whatsappLine(conversation.cliente_telefone, { link: true })}</span>` : ''}
        ${profile?.role === 'admin' && conversation.status !== 'encerrada' ? `
          <label class="bcg-sr-only" for="bcChatAssign">Responsável</label>
          <select id="bcChatAssign" class="bcg-input">
            <option value="">Sem responsável</option>
            ${staff.map((m) => `<option value="${escapeHtml(m.user_id)}"${m.user_id === conversation.assigned_staff_user_id ? ' selected' : ''}>${escapeHtml(m.display_name)}</option>`).join('')}
          </select>
          <button type="button" class="bcg-small-button" data-chat-reassign>Redistribuir</button>
          <button type="button" class="bcg-small-button" data-chat-close>Encerrar</button>` : ''}
      </div>
      <div class="bcg-chat-messages" data-chat-messages>
        ${messages.length ? messages.map((message) => `
          <div class="bcg-chat-bubble${message.sender_user_id === mine ? ' is-mine' : ''}">
            <p>${message.deleted_at ? '<em>Mensagem apagada</em>' : escapeHtml(message.corpo)}</p>
            <small>${escapeHtml(formatWhen(message.created_at))}</small>
            ${!message.deleted_at && (message.sender_user_id === mine || profile?.role === 'admin')
              ? `<button type="button" class="bcg-small-button" data-chat-delete="${escapeHtml(message.id)}">Apagar</button>` : ''}
          </div>`).join('') : '<div class="bcg-empty">Nenhuma mensagem nesta conversa.</div>'}
      </div>
      ${conversation.status !== 'encerrada' ? `<div class="bcg-chat-quick">${QUICK_REPLIES.map((text) =>
        `<button type="button" class="bcg-small-button" data-chat-quick="${escapeHtml(text)}">${escapeHtml(text)}</button>`).join('')}</div>` : ''}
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
        conversation.status = 'encerrada';
        await renderThread(conversation);
        await refreshList();
      } catch (error) { setStatus(error.message); }
    });
    ui.thread.querySelector('[data-chat-reassign]')?.addEventListener('click', async () => {
      const select = ui.thread.querySelector('#bcChatAssign');
      try {
        await reassignChat({
          client,
          conversationId: conversation.id,
          assignedStaffUserId: select?.value || null,
        });
        setStatus('Conversa redistribuída.');
        await refreshList();
        const updated = conversations.find((item) => item.id === conversation.id);
        if (updated) await renderThread(updated);
      } catch (error) { setStatus(error.message); }
    });
    ui.thread.querySelectorAll('[data-chat-delete]').forEach((button) => {
      button.addEventListener('click', async () => {
        try {
          await deleteChatMessage({ client, messageId: button.dataset.chatDelete });
          await renderThread(conversation);
          await refreshList();
        } catch (error) { setStatus(error.message); }
      });
    });
    ui.thread.querySelectorAll('[data-chat-quick]').forEach((button) => {
      button.addEventListener('click', () => {
        const input = ui.thread.querySelector('#bcChatInput');
        if (input) { input.value = button.dataset.chatQuick; input.focus(); }
      });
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
    unsubscribeConv?.();
    unsubscribeConv = subscribeChatConversation({
      client,
      conversationId,
      onChange: (row) => {
        if (row?.status && row.status !== conversation.status) {
          conversation.status = row.status;
          renderThread(conversation).catch(() => {});
        }
        refreshList();
      },
    });
    unsubscribe = subscribeChatMessages({
      client,
      conversationId,
      onMessage: () => { renderThread(conversation).catch(() => {}); refreshList(); },
    });
    try {
      await renderThread(conversation);
      await markChatRead({ client, conversationId });
      onUnreadChange?.();
      await refreshList();
    } catch (error) { setStatus(error.message); }
  }

  if (profile?.role === 'admin') {
    staff = await listChatStaff({ client }).catch(() => []);
  }
  ui.search?.addEventListener('input', renderList);
  renderPushCard().catch(() => {});
  initTeamPanel({ client, profile, host: ui.team, onUnreadChange }).catch(() => {});
  await refreshList();
  try {
    const wanted = new URLSearchParams(globalThis.location?.search ?? '').get('conversa');
    if (wanted && conversations.some((item) => item.id === wanted)) {
      await openConversation(wanted);
    }
  } catch { /* link direto é só atalho; a lista já está na tela */ }
  // Fallback de polling quando o Realtime não está disponível.
  pollTimer = setInterval(() => { refreshList(); }, 30000);

  return {
    refresh: refreshList,
    destroy() {
      unsubscribe?.();
      unsubscribeConv?.();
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
      const total = (Number(await chatUnreadTotal({ client })) || 0)
        + (Number(await teamUnreadTotal({ client }).catch(() => 0)) || 0);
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
  const unsubscribeBadge = subscribeChatBadge({ client, onChange: tick });
  return {
    stop() { stopped = true; clearInterval(timer); unsubscribeBadge?.(); },
    refresh: tick,
  };
}
