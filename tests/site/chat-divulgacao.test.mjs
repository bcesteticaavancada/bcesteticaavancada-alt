import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { parseHTML } from 'linkedom';

const read = (f) => readFileSync(new URL('../../' + f, import.meta.url), 'utf8');
const base = 'https://www.bcesteticaavancada.com.br/';

function page(filename) {
  const { document, window } = parseHTML(read(filename));
  const location = new URL(filename, base);
  Object.defineProperty(window, 'location', { value: location, configurable: true });
  document.querySelectorAll('a[href]').forEach((a) => {
    const raw = a.getAttribute('href');
    if (raw && !raw.startsWith('#') && !/^(?:mailto:|tel:|javascript:)/i.test(raw)) {
      a.setAttribute('href', new URL(raw, location).href);
    }
  });
  vm.runInNewContext(read('script.js'), { document, window, URL });
  return document;
}

test('chat entra discreto no menu secundário, sem poluir os 6 itens principais', () => {
  for (const route of ['index.html', 'contato/index.html', 'clinica/index.html']) {
    const document = page(route);
    const nav = document.querySelector('.drawer-nav');
    const mainLabels = [...nav.children]
      .filter((el) => !el.classList.contains('bc-drawer-secondary-row'))
      .map((el) => (el.tagName === 'DETAILS' ? el.querySelector('summary').textContent : el.textContent.trim()));
    assert.deepEqual(mainLabels, ['Início', 'Campanhas', 'Tratamentos', 'A BC', 'Agendar', 'Contato'], route);
    const chat = nav.querySelector('[data-bc-chat-link="true"]');
    assert.ok(chat, route + ' sem link do chat');
    assert.equal(chat.textContent.trim(), 'Falar com a BC', route);
    assert.equal(new URL(chat.href).pathname, '/conversa/', route);
    assert.ok(chat.closest('.bc-drawer-secondary-row'), route + ': chat fora da linha secundária');
  }
});

test('rodapé público e home ligam para o chat', () => {
  const contato = page('contato/index.html');
  const footerLinks = [...contato.querySelectorAll('.bc-footer-actions a')];
  assert.ok(footerLinks.some((a) => new URL(a.href).pathname === '/conversa/'), 'rodapé injetado sem chat');
  assert.match(read('index.html'), /href="conversa\/">Falar com a BC/);
});

test('página de contato apresenta o chat como canal da cliente', () => {
  const html = read('contato/index.html');
  assert.match(html, /Chat da BC/);
  assert.match(html, /href="\.\.\/conversa\/"/);
  assert.match(html, /Respondemos no horário de funcionamento da clínica/);
});

test('página do chat explica como entra, horário e não urgência', () => {
  const html = read('conversa/index.html');
  assert.match(html, /canal direto de conversa com a equipe da BC/);
  assert.match(html, /cadastre-se na hora com nome, WhatsApp e e-mail/);
  assert.match(html, /sem esperar liberação/);
  assert.match(html, /não é canal de urgência/);
  assert.match(html, /segunda a sábado, das 9h às 19h/);
  assert.match(html, /id="chatClienteSairVinculo"/);
});

test('Maya encaminha para o chat quando não tem resposta aprovada', () => {
  const maya = read('maya/maya-publica.js');
  assert.match(maya, /Ainda não tenho uma resposta aprovada para isso\. A Mel pode te ajudar pelo chat aqui do site/);
  assert.match(maya, /'Falar com a Mel'/);
  assert.match(maya, /new URL\('\.\.\/conversa\/', base\)/);
});
