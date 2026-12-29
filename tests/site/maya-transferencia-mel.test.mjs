import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { parseHTML } from 'linkedom';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const mayaJs = read('maya/maya-publica.js');
const conversaHtml = read('conversa/index.html');
const publicJson = JSON.parse(read('maya/respostas-publicas.json'));

function loadApi() {
  const context = {};
  vm.runInNewContext(mayaJs, context);
  return context.BCMayaPublica;
}

/* Sobe a Maya pública num DOM de mentira, com fetch controlado.
   ia: resposta da função maya-ia, ou null para simular IA fora do ar. */
function loadMaya({ ia }) {
  const { document, window: domWindow } = parseHTML('<!doctype html><html><body></body></html>');
  const store = new Map();
  const sessionStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  const fakeWindow = {
    location: { href: 'https://www.bcesteticaavancada.com.br/' },
    sessionStorage,
  };
  const fetchStub = async (url) => {
    if (String(url).includes('maya-ia')) {
      if (!ia) return { ok: false, json: async () => ({}) };
      return { ok: true, json: async () => ia };
    }
    return { ok: true, json: async () => publicJson };
  };
  const context = { document, window: fakeWindow, fetch: fetchStub, URL, console };
  vm.runInNewContext(mayaJs, context);

  const ask = async (question) => {
    document.querySelector('.bc-maya-button').click();
    const input = document.querySelector('#bcMayaInput');
    input.value = question;
    document.querySelector('.bc-maya-form')
      .dispatchEvent(new domWindow.Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  return { document, fakeWindow, store, ask };
}

test('shouldOfferMel: botão só quando transfere ou a resposta sugere a Mel', () => {
  const api = loadApi();
  assert.equal(api.shouldOfferMel('Não tenho uma resposta aprovada para isso.', true), true);
  assert.equal(api.shouldOfferMel('O Botox relaxa a musculatura da região.', false), false);
  assert.equal(api.shouldOfferMel('Isso quem confirma é a Mel, melhor falar com a Mel.', false), true);
  assert.equal(api.shouldOfferMel('Depende de avaliação com a Mel.', false), true);
  assert.equal(api.shouldOfferMel('', false), false);
});

test('buildMelSummary: resumo curto, sem dado pessoal e dentro do limite do chat', () => {
  const api = loadApi();
  const resumo = api.buildMelSummary([
    { de: 'cliente', texto: 'Vocês fazem procedimento fictício X?' },
    { de: 'maya', texto: 'Não tenho uma resposta aprovada para isso. Melhor falar com a Mel.' },
    { de: 'cliente', texto: 'meu e-mail é pessoa@exemplo.com e telefone 31 99999-8888' },
  ]);
  assert.match(resumo, /Olá, Mel! Vim da Maya do site/);
  assert.match(resumo, /Eu: Vocês fazem procedimento fictício X\?/);
  assert.match(resumo, /Maya: Não tenho uma resposta aprovada/);
  assert.doesNotMatch(resumo, /pessoa@exemplo\.com|99999-8888/);
  assert.match(resumo, /\[e-mail removido\]/);
  assert.match(resumo, /\[telefone removido\]/);
  assert.ok(resumo.length <= 4000);

  const longa = Array.from({ length: 30 }, (_, i) => ({
    de: i % 2 ? 'maya' : 'cliente',
    texto: 'texto fictício '.repeat(40),
  }));
  assert.ok(api.buildMelSummary(longa).length <= 4000);
});

test('Maya sem resposta aprovada mostra "Falar com a Mel" e só grava o resumo no toque', async () => {
  const { document, fakeWindow, store, ask } = loadMaya({
    ia: {
      resposta: 'Não tenho uma resposta aprovada para isso na minha base. Melhor falar com a Mel.',
      fonte: 'sem-base',
      transferir: true,
    },
  });
  await ask('Vocês fazem procedimento fictício X?');

  const melButton = document.querySelector('.bc-maya-mel button');
  assert.ok(melButton, 'botão Falar com a Mel deveria aparecer');
  assert.equal(melButton.textContent, 'Falar com a Mel');
  assert.match(document.querySelector('.bc-maya-mel small').textContent, /Você confere o texto antes de enviar/);
  // Nada gravado nem enviado antes do toque explícito.
  assert.equal(store.size, 0);
  assert.equal(fakeWindow.location.href, 'https://www.bcesteticaavancada.com.br/');

  melButton.click();
  const saved = JSON.parse(store.get('bc-maya-transferencia-mel'));
  assert.equal(saved.origem, 'maya');
  assert.match(saved.resumo, /Eu: Vocês fazem procedimento fictício X\?/);
  assert.match(saved.resumo, /Maya: Não tenho uma resposta aprovada/);
  assert.ok(fakeWindow.location.href.endsWith('/conversa/'), fakeWindow.location.href);
});

test('Maya com resposta normal não mostra botão; sugestão textual da Mel mostra', async () => {
  const normal = loadMaya({
    ia: { resposta: 'A limpeza de pele remove impurezas e células mortas.', fonte: 'ia', transferir: false },
  });
  await normal.ask('O que acontece em uma limpeza de pele?');
  assert.equal(normal.document.querySelector('.bc-maya-mel'), null);
  assert.equal(normal.store.size, 0);

  const sugere = loadMaya({
    ia: { resposta: 'Isso depende do seu caso; melhor confirmar com a Mel.', fonte: 'ia', transferir: false },
  });
  await sugere.ask('Qual procedimento combina comigo?');
  assert.ok(sugere.document.querySelector('.bc-maya-mel button'));
});

test('IA fora do ar e sem resposta local também oferece a Mel; preço idem, sem citar valor', async () => {
  const semBase = loadMaya({ ia: null });
  await semBase.ask('qual o sentido da vida');
  assert.ok(semBase.document.querySelector('.bc-maya-mel button'));
  assert.match(semBase.document.querySelector('.bc-maya-messages').textContent, /Ainda não tenho uma resposta aprovada/);

  const preco = loadMaya({ ia: null });
  await preco.ask('quanto custa o botox?');
  assert.ok(preco.document.querySelector('.bc-maya-mel button'));
  assert.doesNotMatch(preco.document.querySelector('.bc-maya-messages').textContent, /R\$\s?\d/);
});

test('dado pessoal na Maya não gera botão nem resumo', async () => {
  const { document, store, ask } = loadMaya({ ia: null });
  await ask('meu telefone é 31999998888');
  assert.equal(document.querySelector('.bc-maya-mel'), null);
  assert.equal(store.size, 0);
});

test('/conversa/ carrega o resumo como rascunho, sem enviar sozinho', () => {
  const api = loadApi();
  // Mesma chave dos dois lados.
  assert.ok(conversaHtml.includes(`const MAYA_TRANSFER_KEY = '${api.MEL_STORAGE_KEY}'`));
  // Aviso claro de que nada foi enviado e opção de descartar.
  assert.match(conversaHtml, /Nada foi enviado ainda/);
  assert.match(conversaHtml, /chatClienteMayaDescartar/);
  // Resumo vira rascunho na caixa de mensagem (conferir antes de enviar).
  assert.match(conversaHtml, /if \(!input\.value\.trim\(\)\) input\.value = resumo;/);
  // Resumo velho expira e é apagado.
  assert.match(conversaHtml, /2 \* 60 \* 60 \* 1000/);
  // Sem envio automático: sendChatMessage só é chamado no submit do formulário.
  const calls = conversaHtml.match(/sendChatMessage\(/g) ?? [];
  assert.equal(calls.length, 1, 'sendChatMessage deve ter uma única chamada (o submit)');
  const loadDraft = conversaHtml.slice(
    conversaHtml.indexOf('function loadMayaDraft()'),
    conversaHtml.indexOf('function clearMayaDraft()'),
  );
  assert.doesNotMatch(loadDraft, /sendChatMessage|openChatConversation/);
  // Depois do envio pela pessoa, o rascunho guardado é limpo; o push
  // existente do chat (trigger na mensagem) é quem avisa a Mel.
  assert.match(conversaHtml, /if \(mayaDraft\) clearMayaDraft\(\);/);
});
