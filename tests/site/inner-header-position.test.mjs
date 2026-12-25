import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = name => readFileSync(new URL('../../' + name, import.meta.url), 'utf8');

import { parseHTML } from 'linkedom';

test('a navegação das páginas públicas mantém o menu e leva à mesma agenda', () => {
  assert.doesNotMatch(read('script.js'), /installInnerPageHeaderOffset/);
  assert.match(read('essencia.css'), /\.site-header \.header-inner\{[^}]*transform:none/);
  for (const page of ['', 'agenda/', 'agendamento/', 'ambiente/', 'campanhas/', 'campanhas/aniversario-1-ano/',
    'clinica/', 'contato/', 'equipe/', 'mel/', 'procedimentos/', 'protocolos/', 'resultados/', 'valores/']) {
    const { document } = parseHTML(read(page + 'index.html'));
    const path = a => new URL(a.getAttribute('href'), 'https://example.test/bc/' + page).pathname;
    assert.deepEqual([...document.querySelectorAll('.bc-quick-nav a')].map(path),
      ['/bc/protocolos/', '/bc/clinica/', '/bc/contato/'], page);
    assert.equal(path(document.querySelector('.header-cta')), '/bc/agenda/', page);
    assert.equal(path(document.querySelector('.brand')), '/bc/', page);
    assert.equal(document.querySelector('#menuToggle').getAttribute('aria-controls'), 'siteDrawer', page);
    assert.ok(document.querySelector('#siteDrawer[inert]'), page);
  }
});
