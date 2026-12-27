/* Maya flutuante da BC Gestão: ajuda dentro da tela atual, sem sair do painel.
   Reaproveita os guias operacionais e as 67 respostas aprovadas da Maya interna.
   Só aparece para perfil ativo da equipe e respeita o papel nos guias.
   Não consulta clientes, agenda, prontuário ou financeiro; não executa ações. */
import { getCurrentProfile } from './js/auth.js?v=20261216';
import { canUseMaya, listAppGuides, findAppGuide } from './maya-beta/app-guides.js';
import { createBcGestaoClient } from './js/supabase-client.js';
import * as acoes from './maya-acoes.js';
import { MAYA_IA_PILOTO } from './maya-ia-config.js';

const normalize = (value) => String(value || '')
  .toLocaleLowerCase('pt-BR')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9 ]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

export function areaFromHash(hash) {
  const area = String(hash || '').replace(/^#/, '').split(/[/?]/)[0];
  return area || 'agenda';
}

const contextGuides = {
  agenda: ['agendar', 'reserva-site', 'atendimento', 'disponibilidade'],
  lembretes: ['reserva-site', 'agendar', 'conexao'],
  clientes: ['cadastro', 'buscar', 'anamnese', 'pdf', 'gov'],
  financeiro: ['comissao', 'financeiro-admin'],
  disponibilidade: ['disponibilidade', 'agenda-equipe'],
  procedimentos: ['procedimentos'],
  catalogos: ['procedimentos'],
  equipe: ['agenda-equipe', 'convite'],
  'pre-anamneses': ['anamnese', 'cadastro'],
  auditoria: ['conexao', 'senha'],
  atendimentos: ['atendimento', 'pdf'],
};
const defaultGuides = ['cadastro', 'agendar', 'senha', 'conexao'];

export function guidesForArea(area, profile) {
  const allowed = listAppGuides(profile);
  const byId = new Map(allowed.map((guide) => [guide.id, guide]));
  const ids = contextGuides[area] || defaultGuides;
  const picked = ids.map((id) => byId.get(id)).filter(Boolean);
  return picked.length ? picked : defaultGuides.map((id) => byId.get(id)).filter(Boolean);
}

export function findKnowledge(items, query) {
  const q = normalize(query);
  if (!q || !Array.isArray(items)) return null;
  const exact = items.find((item) => normalize(item.question) === q ||
    item.triggers.some((t) => normalize(t) === q));
  if (exact) return exact;
  let best = null;
  let bestScore = 0;
  for (const item of items) {
    for (const trigger of item.triggers) {
      const t = normalize(trigger);
      if (t.length >= 4 && q.includes(t) && t.length > bestScore) {
        best = item;
        bestScore = t.length;
      }
    }
  }
  if (best) return best;
  const words = q.split(' ').filter((w) => w.length >= 4);
  for (const item of items) {
    const haystack = normalize(item.question + ' ' + item.triggers.join(' '));
    const score = words.filter((w) => haystack.includes(w)).length;
    if (score > bestScore) {
      best = item;
      bestScore = score;
    }
  }
  return bestScore >= 2 ? best : null;
}

export function sensitiveData(query) {
  const raw = String(query || '');
  return /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/.test(raw) ||
    raw.replace(/\D/g, '').length >= 10 ||
    /[^\s@]+@[^\s@]+\.[^\s@]+/.test(raw);
}

/* Guias guardam href relativo à página maya-beta/; aqui estamos em gestao/. */
export function adjustGuideHref(href) {
  if (href.startsWith('../../')) return '../' + href.slice(6);
  if (href.startsWith('../')) return './' + href.slice(3);
  return href;
}

async function init() {
  if (typeof document === 'undefined' || document.querySelector('.bc-maya-button')) return;
  let profile = null;
  try {
    profile = await getCurrentProfile();
  } catch {
    return;
  }
  if (!canUseMaya(profile)) return;

  const base = new URL('.', import.meta.url).href;
  let items = null;
  let loading = null;
  let greeted = false;
  let flow = null;
  let supa = null;
  const iaHistorico = [];
  const client = () => (supa ||= createBcGestaoClient(globalThis.supabase?.createClient));

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'bc-maya-button';
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-expanded', 'false');
  button.innerHTML = '<span class="bc-maya-avatar" aria-hidden="true">M</span><span>Perguntar à Maya</span>';

  const panel = document.createElement('section');
  panel.className = 'bc-maya-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Maya, ajuda interna da BC Gestão');
  panel.hidden = true;
  panel.innerHTML =
    '<div class="bc-maya-head">' +
      '<span class="bc-maya-avatar" aria-hidden="true">M</span>' +
      '<div><strong>Maya</strong><small>Ajuda interna da BC</small></div>' +
      '<button type="button" class="bc-maya-close" aria-label="Fechar ajuda da Maya">×</button>' +
    '</div>' +
    '<div class="bc-maya-messages" aria-live="polite"></div>' +
    '<div class="bc-maya-chips" aria-label="Guias desta área"></div>' +
    '<form class="bc-maya-form">' +
      '<label class="bc-maya-sr" for="bcMayaGestaoInput">Sua pergunta para a Maya</label>' +
      '<input id="bcMayaGestaoInput" type="text" autocomplete="off" maxlength="240" placeholder="Pergunte sobre esta área ou um tratamento">' +
      '<button type="submit">Enviar</button>' +
    '</form>' +
    '<p class="bc-maya-note">Posso buscar, cadastrar e alterar clientes e mexer na agenda com sua confirmação. Nunca digite senhas ou informações de saúde aqui.</p>' +
    '<div class="bc-maya-actions">' +
      '<a href="' + new URL('maya-beta/', base).href + '">Maya completa</a>' +
      '<a href="' + new URL('maya-beta/', base).href + '">Biblioteca de respostas</a>' +
    '</div>';

  document.body.append(button, panel);
  const messages = panel.querySelector('.bc-maya-messages');
  const chips = panel.querySelector('.bc-maya-chips');
  const form = panel.querySelector('.bc-maya-form');
  const input = panel.querySelector('#bcMayaGestaoInput');

  function addMessage(text, who) {
    const bubble = document.createElement('div');
    bubble.className = 'bc-maya-bubble is-' + who;
    bubble.textContent = text;
    messages.appendChild(bubble);
    messages.scrollTop = messages.scrollHeight;
    return bubble;
  }

  function loadItems() {
    if (items) return Promise.resolve(items);
    if (!loading) {
      loading = fetch(new URL('maya-beta/respostas-65.json', base).href)
        .then((response) => {
          if (!response.ok) throw new Error('respostas indisponíveis');
          return response.json();
        })
        .then((json) => {
          items = json.items;
          return items;
        });
    }
    return loading;
  }

  function showGuide(guide) {
    addMessage(guide.title + '\n' + guide.steps.map((step, i) => (i + 1) + '. ' + step).join('\n'), 'maya');
    const link = document.createElement('a');
    link.className = 'bc-maya-inline-link';
    link.href = new URL(adjustGuideHref(guide.href), base).href;
    link.textContent = 'Abrir a área deste guia';
    messages.appendChild(link);
    messages.scrollTop = messages.scrollHeight;
  }


  function askConfirm(action) {
    addMessage(action.summary + '\n\nPosso fazer?', 'maya');
    const row = document.createElement('div');
    row.className = 'bc-maya-confirm';
    const yes = document.createElement('button');
    yes.type = 'button'; yes.textContent = 'Confirmar';
    const no = document.createElement('button');
    no.type = 'button'; no.textContent = 'Cancelar';
    yes.addEventListener('click', async () => {
      row.remove();
      try { addMessage(await acoes.confirmAction(action), 'maya'); flow = null; }
      catch (e) {
        const friendly = acoes.friendlyAgendaError(e);
        if (friendly.code === 'slot_unavailable' && flow && (flow.kind === 'agendar' || flow.kind === 'remarcar')) {
          flow.step = 'quando';
          addMessage(friendly.message + ' Me diga outra data e hora. Ex.: 26/12/2026 14:30', 'maya');
          input.focus();
          return;
        }
        addMessage(friendly.message || 'Não consegui concluir. Confira na tela e tente de novo.', 'maya');
        flow = null;
      }
    });
    no.addEventListener('click', () => { row.remove(); flow = null; addMessage('Cancelado, nada foi gravado.', 'maya'); });
    row.append(yes, no);
    messages.appendChild(row);
    messages.scrollTop = messages.scrollHeight;
  }

  function pickList(items, label) {
    addMessage(items.map((item, i) => (i + 1) + '. ' + label(item)).join('\n') + '\nToque numa opção ou digite o número.', 'maya');
    const row = document.createElement('div');
    row.className = 'bc-maya-confirm';
    items.forEach((item, i) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.textContent = label(item);
      chip.addEventListener('click', () => { row.remove(); addMessage(label(item), 'person'); runFlow(String(i + 1)); });
      row.appendChild(chip);
    });
    messages.appendChild(row);
    messages.scrollTop = messages.scrollHeight;
  }

  async function tryPrepareAppointment() {
    askConfirm(await acoes.prepareCreateAppointment({ client: client(), profile, cliente: flow.cliente, procedimento: flow.procedimento, profissional: flow.profissional || '', dataHora: flow.quando }));
  }

  async function runFlow(query) {
    const step = flow.step;
    try {
      if (flow.kind === 'cadastrar') {
        if (step === 'nome') { flow.nome = query; flow.step = 'telefone'; addMessage('Qual o telefone/WhatsApp com DDD?', 'maya'); return; }
        askConfirm(await acoes.prepareCreateClient({ client: client(), profile, nome: flow.nome, telefone: query }));
        return;
      }
      if (flow.kind === 'buscar') {
        const found = await acoes.searchClients({ client: client(), profile, query });
        flow = null;
        addMessage(found.length ? found.map((c) => '• ' + c.nome + (c.telefone ? ' — ' + c.telefone : '')).join('\n') : 'Não encontrei cliente com esse termo.', 'maya');
        return;
      }
      if (flow.kind === 'alterar') {
        if (step === 'quem') {
          flow.options = await acoes.searchClients({ client: client(), profile, query });
          if (!flow.options.length) { flow = null; addMessage('Não encontrei essa cliente.', 'maya'); return; }
          flow.step = 'escolher'; pickList(flow.options, (c) => c.nome + (c.telefone ? ' — ' + c.telefone : '')); return;
        }
        if (step === 'escolher') {
          flow.cliente = flow.options[Number(query) - 1];
          if (!flow.cliente) { addMessage('Digite o número da lista.', 'maya'); return; }
          flow.step = 'campo'; addMessage('O que altero: nome, telefone ou e-mail?', 'maya'); return;
        }
        if (step === 'campo') {
          const field = query.toLocaleLowerCase('pt-BR').includes('tele') || query.includes('whats') ? 'telefone'
            : query.toLocaleLowerCase('pt-BR').includes('mail') ? 'email' : 'nome';
          flow.field = field; flow.step = 'valor';
          addMessage('Qual o novo ' + field + '?', 'maya'); return;
        }
        askConfirm(await acoes.prepareUpdateClient({ client: client(), profile, clienteId: flow.cliente.id, field: flow.field, value: query }));
        return;
      }
      if (flow.kind === 'agendar') {
        if (step === 'quem') {
          flow.options = await acoes.searchClients({ client: client(), profile, query });
          if (!flow.options.length) { flow = null; addMessage('Não encontrei essa cliente. Quer cadastrar primeiro? Toque em Cadastrar cliente.', 'maya'); return; }
          flow.step = 'escolher'; pickList(flow.options, (c) => c.nome); return;
        }
        if (step === 'escolher') {
          flow.cliente = flow.options[Number(query) - 1];
          if (!flow.cliente) { addMessage('Digite o número da lista.', 'maya'); return; }
          flow.step = 'procedimento'; addMessage('Qual procedimento?', 'maya'); return;
        }
        if (step === 'procedimento') {
          flow.procedimento = query;
          if (profile.role === 'admin' || profile.pode_gerenciar_agendas) { flow.step = 'profissional'; addMessage('Com qual profissional?', 'maya'); }
          else { flow.step = 'quando'; addMessage('Data e hora? Ex.: 26/12/2026 14:30', 'maya'); }
          return;
        }
        if (step === 'profissional') { flow.profissional = query; flow.step = 'quando'; addMessage('Data e hora? Ex.: 26/12/2026 14:30', 'maya'); return; }
        if (step === 'procedimento-escolher' || step === 'profissional-escolher') {
          const field = step.startsWith('procedimento') ? 'procedimento' : 'profissional';
          const chosen = flow.options[Number(query) - 1] ||
            flow.options.find((name) => normalize(name) === normalize(query));
          if (!chosen) { addMessage('Toque numa opção ou digite o número da lista.', 'maya'); return; }
          flow[field] = chosen;
          await tryPrepareAppointment();
          return;
        }
        flow.quando = query;
        await tryPrepareAppointment();
        return;
      }
      if (flow.kind === 'remarcar' || flow.kind === 'cancelar') {
        if (step === 'quem') {
          flow.options = await acoes.listClientAppointments({ client: client(), profile, clienteNome: query });
          if (!flow.options.length) { flow = null; addMessage('Não achei agendamento futuro com esse nome na sua agenda.', 'maya'); return; }
          flow.step = 'escolher'; pickList(flow.options, acoes.appointmentLabel); return;
        }
        if (step === 'escolher') {
          flow.appointment = flow.options[Number(query) - 1];
          if (!flow.appointment) { addMessage('Digite o número da lista.', 'maya'); return; }
          if (flow.kind === 'cancelar') { askConfirm(await acoes.prepareCancel({ client: client(), profile, appointment: flow.appointment })); return; }
          flow.step = 'quando'; addMessage('Nova data e hora? Ex.: 26/12/2026 14:30', 'maya'); return;
        }
        askConfirm(await acoes.prepareReschedule({ client: client(), profile, appointment: flow.appointment, dataHora: query }));
        return;
      }
    } catch (e) {
      if (e.code === 'maya-ambiguo' && flow?.kind === 'agendar') {
        flow.options = e.options;
        flow.step = e.field + '-escolher';
        addMessage(e.message, 'maya');
        pickList(flow.options, (name) => name);
        return;
      }
      flow = null;
      addMessage(acoes.friendlyAgendaError(e).message || 'Não consegui concluir agora.', 'maya');
    }
  }

  function startFlow(kind) {
    const prompts = {
      cadastrar: 'Vamos cadastrar. Qual o nome completo da cliente?',
      buscar: 'Quem você procura? Nome ou parte do telefone.',
      alterar: 'Alterar cadastro de quem? Nome ou telefone.',
      agendar: 'Agendar para quem? Nome ou telefone da cliente.',
      remarcar: 'Remarcar agendamento de quem?',
      cancelar: 'Cancelar agendamento de quem?',
    };
    if (!acoes.canAct(profile, kind === 'cadastrar' ? 'cadastrar' : kind === 'buscar' ? 'buscar' : kind === 'alterar' ? 'alterar' : 'agendar')) {
      addMessage('Seu perfil não permite esta ação pela Maya. Use a tela correspondente ou fale com a Mel.', 'maya');
      return;
    }
    flow = { kind, step: kind === 'cadastrar' ? 'nome' : 'quem' };
    addMessage(prompts[kind], 'maya');
    input.focus();
  }

  /* Piloto Maya IA: só roda com a flag ligada; qualquer falha cai nas
     respostas aprovadas de sempre. Ações continuam no fluxo com confirmação. */
  async function askIa(query) {
    const thinking = addMessage('Pensando…', 'maya');
    try {
      const { data, error } = await client().functions.invoke('maya-ia', {
        body: { pergunta: query.slice(0, 500), historico: iaHistorico.slice(-6) },
      });
      if (error || !data?.resposta) throw new Error('maya-ia indisponível');
      thinking.textContent = data.resposta;
      iaHistorico.push({ de: 'equipe', texto: query.slice(0, 500) }, { de: 'maya', texto: data.resposta.slice(0, 500) });
    } catch {
      thinking.remove();
      loadItems().then((loaded) => {
        const found = findKnowledge(loaded, query);
        addMessage(found ? found.answer
          : 'Ainda não tenho uma orientação aprovada para isso. Confira os guias desta área aqui em cima ou fale com a Mel.', 'maya');
      }).catch(() => addMessage('Não consegui responder agora. Tente de novo ou fale com a Mel.', 'maya'));
    }
    messages.scrollTop = messages.scrollHeight;
  }

  function answer(query) {
    if (flow) { runFlow(query); return; }
    const q = query.toLocaleLowerCase('pt-BR');
    if (acoes.forbiddenIntent(query) && /(exclu|apag|arquiv|pag|comiss|financeir|prontu|anamnese|consent|permiss|senha)/.test(q)) {
      addMessage('Isso eu não faço sozinha: exclusão, financeiro, prontuário, anamnese, consentimento, permissões e senhas ficam nas telas oficiais com a responsável. Posso te mostrar o caminho nos guias.', 'maya');
      return;
    }
    if (/cadastr/.test(q)) { startFlow('cadastrar'); return; }
    if (/remarc/.test(q)) { startFlow('remarcar'); return; }
    if (/cancel/.test(q) && /agend|hor[aá]rio/.test(q)) { startFlow('cancelar'); return; }
    if (/agend|marc(ar|a) (um )?(hor|atend)/.test(q)) { startFlow('agendar'); return; }
    if (/alter|mud(ar|a) (o )?(telefone|whats|e-?mail|nome)|corrig/.test(q)) { startFlow('alterar'); return; }
    if (/buscar|procurar|encontrar/.test(q) && /cliente/.test(q)) { startFlow('buscar'); return; }
    if (sensitiveData(query)) {
      addMessage('Por segurança, não digite senhas ou informações de saúde aqui. Para mexer em cadastro, toque em Cadastrar cliente ou Alterar cadastro que eu conduzo passo a passo.', 'maya');
      return;
    }
    const guide = findAppGuide(query, profile);
    if (guide) {
      showGuide(guide);
      return;
    }
    if (MAYA_IA_PILOTO) {
      askIa(query);
      return;
    }
    loadItems().then((loaded) => {
      const found = findKnowledge(loaded, query);
      if (found) addMessage(found.answer, 'maya');
      else addMessage('Ainda não tenho uma orientação aprovada para isso. Confira os guias desta área aqui em cima ou fale com a Mel. Na Maya completa você também pode buscar na biblioteca de respostas.', 'maya');
    }).catch(() => {
      addMessage('Não consegui carregar minhas respostas agora. Tente de novo em instantes ou abra a Maya completa.', 'maya');
    });
  }

  function renderChips() {
    chips.replaceChildren();
    const actions = [['Cadastrar cliente', 'cadastrar'], ['Buscar cliente', 'buscar'], ['Alterar cadastro', 'alterar'], ['Agendar', 'agendar'], ['Remarcar', 'remarcar'], ['Cancelar horário', 'cancelar']];
    for (const [label, kind] of actions) {
      if (!acoes.canAct(profile, kind === 'cadastrar' ? 'cadastrar' : kind === 'buscar' ? 'buscar' : kind === 'alterar' ? 'alterar' : 'agendar')) continue;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.textContent = label;
      chip.addEventListener('click', () => { addMessage(label, 'person'); startFlow(kind); });
      chips.appendChild(chip);
    }
    for (const guide of guidesForArea(areaFromHash(window.location.hash), profile)) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.textContent = guide.title;
      chip.addEventListener('click', () => {
        addMessage(guide.title, 'person');
        showGuide(guide);
      });
      chips.appendChild(chip);
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const query = input.value.trim();
    if (!query) return;
    input.value = '';
    addMessage(query, 'person');
    answer(query);
  });

  function setOpen(open) {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      renderChips();
      if (!greeted) {
        greeted = true;
        const name = profile.display_name ? ', ' + profile.display_name.split(' ')[0] : '';
        addMessage('Olá' + name + '! Sou a Maya. Estou aqui dentro da gestão para ajudar sem você sair da tela. Os atalhos abaixo são da área em que você está.', 'maya');
        loadItems().catch(() => {});
      }
      input.focus();
    } else {
      button.focus();
    }
  }

  button.addEventListener('click', () => setOpen(panel.hidden));
  panel.querySelector('.bc-maya-close').addEventListener('click', () => setOpen(false));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) setOpen(false);
  });
  window.addEventListener('hashchange', () => {
    if (!panel.hidden) renderChips();
  });
}

init();
