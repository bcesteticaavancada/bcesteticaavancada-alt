import {cleanName, displayPhone, interpret, phoneDigits} from './cadastro.js';
import {draftStore} from './drafts.js';

const byId = id => document.getElementById(id);
function element(tag, text, css) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (css) node.className = css;
  return node;
}
function button(label, run, primary = false) {
  const node = element('button', label, primary ? 'primary' : '');
  node.type = 'button';
  node.addEventListener('click', run);
  return node;
}
function row(...children) {
  const node = element('div', '', 'actions');
  node.append(...children);
  return node;
}
function fields(name, phone) {
  const list = element('dl');
  list.append(element('dt','Nome'), element('dd',name), element('dt','WhatsApp'), element('dd',displayPhone(phone) || phone));
  return list;
}

export function startChat({api, scope, actor, signOut, helpUrl, previewLabel = '', sampleMessage}) {
  const store = draftStore(scope);
  let draft = store.read();
  let running = false;
  let closed = false;
  let operation = 0;
  const active = byId('active');
  const turns = byId('turns');
  const message = byId('message');
  const footer = byId('footer');
  const gate = byId('gate');

  function announce(text) { byId('notice').textContent = text; }
  function reveal(node) { requestAnimationFrame(() => node.scrollIntoView({block:'nearest'})); }
  function persist() {
    if (draft) store.write(draft);
    else store.clear();
  }
  function bubble(container, author, text, isUser = false) {
    const group = element('div', '', 'turn' + (isUser ? ' user' : ''));
    group.append(element('p', author, 'author'), element('p',text,isUser ? 'bubble' : 'answer'));
    container.append(group);
    reveal(group);
    return group;
  }
  function card(container, text) {
    const group = element('div','','turn');
    const content = element('div','','card');
    content.append(element('p',text));
    group.append(element('p','Maya','author'),content);
    container.append(group);
    announce(text);
    reveal(group);
    return content;
  }
  function lockComposer() {
    byId('send').disabled = running;
    message.readOnly = running;
    if (draft?.name && !draft.phone) message.inputMode = 'tel';
    else message.inputMode = 'text';
  }
  function fresh(name = '', phone = '', other = false) {
    return {key: crypto.randomUUID(), name, phone, other, state:'collect', ticket:null, retry:null};
  }
  function finish() {
    const current = draft;
    draft = null;
    persist();
    active.replaceChildren();
    return current;
  }
  function drop() {
    if (running) return;
    finish();
    bubble(turns,'Maya','Pedido descartado.');
    lockComposer();
  }
  function openButton(key, content) {
    let detail;
    const link = button('Abrir ficha', async () => {
      if (closed) return;
      link.disabled = true;
      link.textContent = 'Abrindo…';
      try {
        const result = await api('open',{key});
        if (closed) return;
        if (result.state !== 'record') throw new Error('unavailable');
        detail?.remove();
        detail = element('section');
        detail.setAttribute('aria-label','Ficha de cadastro');
        detail.append(element('h2','Ficha de cadastro'),fields(result.name,result.phone));
        const close = button('Fechar ficha', () => {
          detail.remove(); link.hidden = false; link.focus();
        });
        detail.append(row(close));
        content.append(detail);
        link.hidden = true;
        announce('Ficha de ' + result.name);
        reveal(detail);
      } catch {
        if (closed) return;
        detail?.remove();
        detail = element('p','Não consegui abrir a ficha agora. Tente de novo.');
        content.append(detail); announce(detail.textContent);
      } finally { link.textContent = 'Abrir ficha'; link.disabled = false; }
    });
    return link;
  }
  function saved() {
    const current = finish();
    const content = card(turns,current.name.split(' ')[0] + ' cadastrada.');
    content.append(row(openButton(current.key,content)));
  }
  function another(result) {
    const samePhone = result.match === 'phone';
    draft = fresh(draft.name,samePhone ? '' : draft.phone,true);
    persist();
    if (draft.phone) void request('prepare');
    else { render(); message.focus(); }
  }
  function showExisting(result) {
    const text = 'Já encontrei ' + result.name + ' com o WhatsApp ' + (displayPhone(result.phone) || result.phone) + '. Quer abrir a ficha?';
    const content = card(active,text);
    content.append(row(openButton(draft.key,content), button('É outra pessoa',() => another(result))));
  }
  function edit() {
    draft.state = 'edit'; persist(); render();
    byId('editName')?.focus();
  }
  function editField(form, label, id, value, type) {
    const wrap = element('label',label);
    const input = element('input');
    input.id = id; input.type = type; input.value = value;
    input.required = true; input.maxLength = type === 'tel' ? 32 : 120;
    wrap.append(input); form.append(wrap);
    return input;
  }
  function editor() {
    const content = card(active,'O que você quer ajustar?');
    const form = element('form');
    const name = editField(form,'Nome','editName',draft.name,'text');
    const phone = editField(form,'WhatsApp','editPhone',displayPhone(draft.phone),'tel');
    const save = element('button','Confirmar','primary'); save.type = 'submit';
    form.append(row(save,button('Cancelar',() => { draft.state = 'check'; persist(); void request('prepare'); })));
    content.append(form);
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (running) return;
      const n = cleanName(name.value), p = phoneDigits(phone.value);
      if (!n || !p) {
        const input = !n ? name : phone;
        input.setCustomValidity(!n ? 'Confira o nome da cliente.' : 'Confira o WhatsApp com DDD.');
        input.reportValidity(); input.setCustomValidity(''); return;
      }
      const unchanged = n === draft.name && p === draft.phone;
      if (!unchanged) draft = fresh(n,p,draft.other && n === draft.name);
      void request('prepare',true);
    });
    reveal(form);
  }
  function render() {
    active.replaceChildren();
    lockComposer();
    if (!draft) return;
    if (running) {
      const saving = ['confirm','renew'].includes(draft.retry) || draft.approved;
      const busy = button(saving ? 'Salvando cadastro…' : 'Conferindo…',() => {},true);
      busy.disabled = true;
      card(active,draft.name || 'Seu pedido').append(row(busy));
      announce(busy.textContent);
      return;
    }
    if (draft.state === 'collect') {
      const text = draft.invalid ? 'Esse número parece incompleto. Pode conferir o WhatsApp com DDD?' :
        !draft.name ? 'Qual é o nome da cliente?' : 'Qual é o WhatsApp da ' + draft.name + '?';
      bubble(active,'Maya',text); announce(text); return;
    }
    if (draft.state === 'edit') return editor();
    if (draft.state === 'existing') return showExisting(draft.result);
    if (draft.state === 'ambiguous' || draft.state === 'archived') {
      const content = card(active,draft.state === 'archived' ? 'Encontrei um cadastro arquivado. Confira com a Mel antes de continuar.' :
        'Encontrei mais de uma ficha com esses dados. Confira o nome e o WhatsApp.');
      content.append(row(button('Corrigir',edit),button('Descartar',drop)));
      if (draft.result?.match === 'name') content.append(row(button('É outra pessoa',() => another(draft.result))));
      return;
    }
    if (draft.state === 'retry') {
      const problem = navigator.onLine === false ? 'A conexão caiu.' : 'Não consegui concluir agora.';
      const text = problem + (store.persistent ? ' Seu pedido ficou salvo aqui.' : ' Mantenha esta tela aberta para tentar de novo.');
      const content = card(active,text);
      content.append(fields(draft.name,draft.phone),row(button('Tentar novamente',() => request(draft.retry || 'prepare',draft.approved),true),button('Descartar',drop)));
      return;
    }
    const expired = draft.state === 'expired';
    const content = card(active,expired ? 'O prazo deste pedido terminou. Quer confirmar o cadastro de ' + draft.name + ' de novo?' :
      'Posso cadastrar ' + draft.name + ' com esse WhatsApp?');
    content.append(fields(draft.name,draft.phone),row(button(expired ? 'Confirmar novamente' : 'Confirmar',
      () => request(expired ? 'renew' : 'confirm',expired),true),button('Corrigir',edit)));
  }
  async function request(action, approved = false) {
    if (running || closed || !draft) return;
    const seq = ++operation;
    running = true;
    draft.state = 'retry'; draft.retry = action; draft.approved = approved;
    persist(); render();
    try {
      let result = await api(action,draft);
      if (closed || seq !== operation) return;
      if (result.state === 'ready' && approved) {
        draft.ticket = result.ticket; draft.retry = 'confirm'; draft.approved = false;
        persist();
        result = await api('confirm',draft);
      }
      if (closed || seq !== operation) return;
      if (result.state === 'stale' || result.state === 'unknown') {
        // Recover the server ticket or create an expired draft again. A fresh card asks for a new OK.
        result = await api('prepare',draft);
      }
      if (closed || seq !== operation) return;
      if (result.state === 'saved') { saved(); return; }
      if (!['ready','expired','existing','archived','ambiguous'].includes(result.state)) throw new Error('state');
      draft.ticket = result.ticket || draft.ticket;
      draft.state = result.state;
      draft.result = ['existing','archived','ambiguous'].includes(result.state) ? result : null;
      draft.retry = null; draft.approved = false; persist();
    } catch {
      if (!closed && seq === operation) { draft.state = 'retry'; persist(); }
    } finally {
      if (!closed && seq === operation) { running = false; render(); }
    }
  }
  function submit(event) {
    event.preventDefault();
    const text = message.value.trim();
    if (!text || running || closed) return;
    byId('example').hidden = true;
    if (helpUrl && /^(?:ajuda|como faço|como uso)/iu.test(text)) {
      bubble(turns,actor,text,true);
      const content=card(turns,'Posso te mostrar o caminho dentro do BC Gestão.');
      const link=element('a','Abrir ajuda da Maya'); link.href=helpUrl; content.append(row(link));
      message.value=''; resize(); return;
    }
    if (draft && !['collect','existing','archived','ambiguous'].includes(draft.state)) {
      announce('Confira o pedido que está na tela.'); reveal(active); return;
    }
    const collecting = draft?.state === 'collect';
    const input = interpret(text,collecting ? draft : undefined);
    if (input.unsupported) {
      bubble(turns,actor,text,true);
      const reply = 'Posso cadastrar uma cliente. Me diga o nome e o WhatsApp com DDD.';
      bubble(turns,'Maya',reply); announce(reply); message.value = ''; resize(); return;
    }
    bubble(turns,actor,text,true);
    message.value = ''; resize();
    draft = fresh(input.name,input.phone,Boolean(collecting && draft.other));
    draft.invalid = input.invalid && !input.phone;
    persist();
    if (draft.name && draft.phone) void request('prepare');
    else { render(); message.focus(); }
  }
  function resize() {
    message.style.height = 'auto';
    message.style.height = Math.min(message.scrollHeight,96) + 'px';
  }
  function clearView() {
    closed = true; operation++;
    store.clear();
    turns.replaceChildren(); active.replaceChildren(); message.value = '';
    byId('chat').hidden = true; footer.hidden = true; byId('exit').hidden = true;
    byId('scope').hidden = true; byId('notice').textContent = '';
  }
  byId('composer').addEventListener('submit',submit);
  message.addEventListener('input',resize);
  message.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); byId('composer').requestSubmit(); }
  });
  byId('exit').hidden = false;
  byId('exit').addEventListener('click',async () => {
    if (closed) return;
    clearView();
    gate.hidden = false; gate.textContent = 'Saindo…';
    try { await signOut(); } catch { gate.textContent = 'A saída não foi concluída. '; gate.append(button('Tentar sair novamente',signOut)); }
  });
  if (sampleMessage && !draft) {
    byId('example').hidden = false;
    byId('example').onclick = () => { message.value = sampleMessage; byId('composer').requestSubmit(); };
  }
  gate.hidden = true; footer.hidden = false; byId('chat').hidden = false;
  if (previewLabel) { byId('scope').textContent = previewLabel; byId('scope').hidden = false; }
  if (draft?.state === 'ready' || draft?.state === 'check') void request('prepare');
  else render();
  return {clearView};
}
