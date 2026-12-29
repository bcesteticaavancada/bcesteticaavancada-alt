/* Maya pública da BC: respostas aprovadas pela Mel (base local e Maya IA),
   sem persistir conversa. Quando não há resposta aprovada, oferece o botão
   "Falar com a Mel": só no toque da pessoa um resumo vai, via sessionStorage,
   para o chat interno (/conversa/) como rascunho que ela confere e envia.
   Publicação aprovada pelo Fernando em 25/12/2026; transferência em 28/12/2026. */
(function () {
  'use strict';

  function normalize(s) {
    return String(s || '')
      .toLocaleLowerCase('pt-BR')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function guard(query) {
    var raw = String(query || '');
    var digits = raw.replace(/\D/g, '');
    if (/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/.test(raw) || digits.length >= 10 ||
        /[^\s@]+@[^\s@]+\.[^\s@]+/.test(raw)) return 'dados-pessoais';
    var q = normalize(raw);
    if (/\b(preco|valor|valores|custa|custo|parcela|parcelado|pix|pagamento|quanto e|quanto fica)\b/.test(q)) return 'preco';
    return null;
  }

  function findAnswer(items, query) {
    var q = normalize(query);
    if (!q || !Array.isArray(items)) return null;
    var exact = items.find(function (item) {
      return normalize(item.question) === q ||
        item.triggers.some(function (t) { return normalize(t) === q; });
    });
    if (exact) return exact;
    var best = null;
    var bestScore = 0;
    items.forEach(function (item) {
      item.triggers.forEach(function (trigger) {
        var t = normalize(trigger);
        if (t.length >= 4 && q.indexOf(t) !== -1 && t.length > bestScore) {
          best = item;
          bestScore = t.length;
        }
      });
    });
    if (best) return best;
    var words = q.split(' ').filter(function (w) { return w.length >= 4; });
    items.forEach(function (item) {
      var haystack = normalize(item.question + ' ' + item.triggers.join(' '));
      var score = words.filter(function (w) { return haystack.indexOf(w) !== -1; }).length;
      if (score > bestScore) {
        best = item;
        bestScore = score;
      }
    });
    return bestScore >= 2 ? best : null;
  }

  /* Transferência Maya → Mel. A chave é a mesma lida em /conversa/. */
  var MEL_STORAGE_KEY = 'bc-maya-transferencia-mel';

  var MEL_SUGGESTIONS = [
    'falar com a mel', 'conversar com a mel', 'confirmar com a mel',
    'avaliacao com a mel', 'perguntar para a mel', 'perguntar a mel',
    'mel confirma', 'mel avalia', 'mel responde'
  ];

  /* Botão aparece quando o servidor sinaliza transferir (sem base, preço,
     limite, erro) ou quando a própria resposta sugere falar com a Mel. */
  function shouldOfferMel(resposta, transferir) {
    if (transferir === true) return true;
    var text = ' ' + normalize(resposta) + ' ';
    return MEL_SUGGESTIONS.some(function (phrase) {
      return text.indexOf(' ' + phrase) !== -1 || text.indexOf(phrase + ' ') !== -1;
    });
  }

  /* Defesa extra: mesmo com as guardas da Maya, dado pessoal que tenha
     escapado numa pergunta não entra no resumo levado ao chat. */
  function redactPersonal(text) {
    return String(text || '')
      .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[e-mail removido]')
      .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[documento removido]')
      .replace(/(?:\+?55[\s-]?)?(?:\(?\d{2}\)?[\s-]?)?\d{4,5}[\s-]?\d{4}\b/g, '[telefone removido]');
  }

  /* Resumo curto da conversa para a Mel, montado só no toque no botão.
     conversa: [{ de: 'cliente' | 'maya', texto }]. Cabe no limite do chat. */
  function buildMelSummary(conversa) {
    var lines = (Array.isArray(conversa) ? conversa : [])
      .filter(function (item) { return item && (item.de === 'cliente' || item.de === 'maya') && String(item.texto || '').trim(); })
      .slice(-12)
      .map(function (item) {
        return (item.de === 'cliente' ? 'Eu: ' : 'Maya: ') +
          redactPersonal(item.texto).trim().slice(0, 320);
      });
    var header = 'Olá, Mel! Vim da Maya do site e ela não tinha uma resposta aprovada para mim. ' +
      'Segue o resumo da nossa conversa:';
    var footer = 'Pode me ajudar?';
    while (lines.length > 2 &&
        (header.length + lines.join('\n').length + footer.length) > 3400) {
      lines.shift();
    }
    return [header, '', lines.join('\n'), '', footer].join('\n');
  }

  var api = {
    normalize: normalize, guard: guard, findAnswer: findAnswer,
    shouldOfferMel: shouldOfferMel, buildMelSummary: buildMelSummary,
    redactPersonal: redactPersonal, MEL_STORAGE_KEY: MEL_STORAGE_KEY
  };
  if (typeof globalThis !== 'undefined') globalThis.BCMayaPublica = api;
  if (typeof document === 'undefined' || document.querySelector('.bc-maya-button')) return;

  var script = document.currentScript;
  var base = script && script.src ? new URL('.', script.src).href : new URL('maya/', window.location.href).href;
  var agendaUrl = new URL('../agenda/', base).href;
  var valoresUrl = new URL('../valores/', base).href;
  var simulacaoUrl = new URL('../simulacao/', base).href;
  var conversaUrl = new URL('../conversa/', base).href;
  var whatsappUrl = 'https://wa.me/5531995184110';
  var items = null;
  var loading = null;

  var button = document.createElement('button');
  button.type = 'button';
  button.className = 'bc-maya-button';
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-expanded', 'false');
  button.innerHTML = '<span class="bc-maya-avatar" aria-hidden="true">M</span><span>Perguntar à Maya</span>';

  var panel = document.createElement('section');
  panel.className = 'bc-maya-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Maya, assistente virtual da BC Estética Avançada');
  panel.hidden = true;
  panel.innerHTML =
    '<div class="bc-maya-head">' +
      '<span class="bc-maya-avatar" aria-hidden="true">M</span>' +
      '<div><strong>Maya</strong><small>Assistente virtual da BC</small></div>' +
      '<button type="button" class="bc-maya-close" aria-label="Fechar conversa com a Maya">×</button>' +
    '</div>' +
    '<a class="bc-maya-sim" href="' + simulacaoUrl + '"><span>✨ Simulação antes/depois com sua foto</span><small>Veja dia 1, dia 3, 1 semana e 1 mês</small></a>' +
    '<div class="bc-maya-messages" aria-live="polite"></div>' +
    '<div class="bc-maya-chips" aria-label="Perguntas frequentes"></div>' +
    '<form class="bc-maya-form">' +
      '<label class="bc-maya-sr" for="bcMayaInput">Sua pergunta para a Maya</label>' +
      '<input id="bcMayaInput" type="text" autocomplete="off" maxlength="240" placeholder="Pergunte sobre tratamentos e a clínica">' +
      '<button type="submit">Enviar</button>' +
    '</form>' +
    '<p class="bc-maya-note">Respostas aprovadas pela equipe da BC. Não envie dados pessoais ou de saúde por aqui.</p>' +
    '<div class="bc-maya-actions">' +
      '<a href="' + simulacaoUrl + '">Simulação</a>' +
      '<a href="' + agendaUrl + '">Agendar</a>' +
      '<a href="' + whatsappUrl + '" target="_blank" rel="noopener">WhatsApp</a>' +
    '</div>';

  document.body.append(button, panel);
  var messages = panel.querySelector('.bc-maya-messages');
  var chips = panel.querySelector('.bc-maya-chips');
  var form = panel.querySelector('.bc-maya-form');
  var input = panel.querySelector('#bcMayaInput');
  var greeted = false;

  function addMessage(text, who) {
    var bubble = document.createElement('div');
    bubble.className = 'bc-maya-bubble is-' + who;
    bubble.textContent = text;
    messages.appendChild(bubble);
    messages.scrollTop = messages.scrollHeight;
    return bubble;
  }

  /* Conversa desta sessão do painel, só em memória: vira resumo para a Mel
     apenas se a pessoa tocar em "Falar com a Mel". Nada é enviado sozinho. */
  var conversaMaya = [];
  function registrar(de, texto) {
    conversaMaya.push({ de: de, texto: String(texto || '') });
    if (conversaMaya.length > 24) conversaMaya = conversaMaya.slice(-24);
  }

  function offerMel() {
    var previous = messages.querySelector('.bc-maya-mel');
    if (previous) previous.remove();
    var wrap = document.createElement('div');
    wrap.className = 'bc-maya-mel';
    var melButton = document.createElement('button');
    melButton.type = 'button';
    melButton.textContent = 'Falar com a Mel';
    var note = document.createElement('small');
    note.textContent = 'Ao tocar, levamos um resumo desta conversa para o chat aqui do site. Você confere o texto antes de enviar.';
    melButton.addEventListener('click', function () {
      try {
        window.sessionStorage.setItem(MEL_STORAGE_KEY, JSON.stringify({
          resumo: buildMelSummary(conversaMaya),
          origem: 'maya',
          criadoEm: Date.now()
        }));
      } catch (error) { /* sem sessionStorage, o chat abre sem o resumo */ }
      window.location.href = conversaUrl;
    });
    wrap.append(melButton, note);
    messages.appendChild(wrap);
    messages.scrollTop = messages.scrollHeight;
  }

  function loadItems() {
    if (items) return Promise.resolve(items);
    if (!loading) {
      loading = fetch(new URL('respostas-publicas.json', base).href)
        .then(function (response) {
          if (!response.ok) throw new Error('respostas indisponíveis');
          return response.json();
        })
        .then(function (json) {
          items = json.items;
          return items;
        });
    }
    return loading;
  }

  function answer(query) {
    var kind = guard(query);
    if (kind === 'dados-pessoais') {
      addMessage('Por segurança, não envie dados pessoais ou de saúde por este chat. Para agendar, use o formulário do site ou fale com a equipe pelo WhatsApp.', 'maya');
      return;
    }
    if (kind === 'preco') {
      var precoTexto = 'Eu não informo valores por aqui, porque o investimento depende da avaliação de cada caso. Você pode ver a página de Valores do site ou pedir uma estimativa à equipe pelo WhatsApp.';
      addMessage(precoTexto, 'maya');
      registrar('cliente', query);
      registrar('maya', precoTexto);
      var link = document.createElement('a');
      link.className = 'bc-maya-inline-link';
      link.href = valoresUrl;
      link.textContent = 'Ver a página de Valores';
      messages.appendChild(link);
      messages.scrollTop = messages.scrollHeight;
      offerMel();
      return;
    }
    var thinking = addMessage('Deixa eu pensar…', 'maya');
    askIa(query).then(function (result) {
      thinking.textContent = result.resposta;
      registrar('cliente', query);
      registrar('maya', result.resposta);
      messages.scrollTop = messages.scrollHeight;
      if (shouldOfferMel(result.resposta, result.transferir)) offerMel();
    }).catch(function () {
      loadItems().then(function (loaded) {
        var found = findAnswer(loaded, query);
        thinking.textContent = found ? found.answer
          : 'Ainda não tenho uma resposta aprovada para isso. A Mel pode te ajudar pelo chat aqui do site, pelo WhatsApp, ou você pode agendar uma avaliação para conversar pessoalmente.';
        registrar('cliente', query);
        registrar('maya', thinking.textContent);
        messages.scrollTop = messages.scrollHeight;
        if (!found || shouldOfferMel(found.answer, false)) offerMel();
      }).catch(function () {
        thinking.textContent = 'Não consegui carregar minhas respostas agora. Fale com a Mel pelo chat aqui do site, com a equipe pelo WhatsApp ou tente de novo em instantes.';
        registrar('cliente', query);
        registrar('maya', thinking.textContent);
        offerMel();
      });
    });
  }

  var historico = [];
  function askIa(query) {
    return fetch('https://tpqsmerlxquyrzrjbogj.supabase.co/functions/v1/maya-ia', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pergunta: query, historico: historico.slice(-10), publico: true })
    }).then(function (r) {
      if (!r.ok) throw new Error('ia');
      return r.json();
    }).then(function (data) {
      if (!data || !data.resposta) throw new Error('ia');
      historico.push({ de: 'equipe', texto: query }, { de: 'maya', texto: data.resposta });
      return { resposta: data.resposta, transferir: data.transferir === true };
    });
  }

  var topics = [
    'Como agendar uma avaliação na BC?',
    'A aplicação de Botox dói?',
    'O que acontece em uma limpeza de pele?',
    'Como saber qual procedimento combina comigo?',
    'Quero fazer a simulação antes/depois ✨'
  ];
  topics.forEach(function (topic) {
    var chip = document.createElement('button');
    chip.type = 'button';
    chip.textContent = topic;
    chip.addEventListener('click', function () {
      if (topic.indexOf('simulação antes/depois') !== -1) {
        window.location.href = 'https://www.bcesteticaavancada.com.br/simulacao/';
        return;
      }
      addMessage(topic, 'person');
      answer(topic);
    });
    chips.appendChild(chip);
  });

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var query = input.value.trim();
    if (!query) return;
    input.value = '';
    addMessage(query, 'person');
    answer(query);
  });

  function setOpen(open) {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      if (!greeted) {
        greeted = true;
        addMessage('Olá! Sou a Maya, assistente virtual da BC. Posso tirar dúvidas sobre tratamentos e a clínica, e pesquisar informações gerais e te mostrar a simulação antes/depois com sua foto. Como posso ajudar?', 'maya');
        loadItems().catch(function () {});
      }
      input.focus();
    } else {
      button.focus();
    }
  }

  button.addEventListener('click', function () { setOpen(panel.hidden); });
  panel.querySelector('.bc-maya-close').addEventListener('click', function () { setOpen(false); });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && !panel.hidden) setOpen(false);
  });
})();
