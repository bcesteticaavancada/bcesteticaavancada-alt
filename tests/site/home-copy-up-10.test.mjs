import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = name => readFileSync(new URL('../../' + name, import.meta.url), 'utf8');

test('a abertura não desloca o texto em relação à altura da tela', () => {
  const html = read('index.html');
  const hero = html.match(/<section class="home-hero"[\s\S]*?<\/section>/)[0];
  assert.doesNotMatch(html, /bc-home-hero-v2/);
  assert.doesNotMatch(read('script.js'), /translateY\(-?\d+vh\)/);
  assert.equal((hero.match(/href="agenda\/"/g) || []).length, 1);
  assert.match(hero, /href="#a-bc"/);
  assert.doesNotMatch(hero, /preAnamneseForm/);
  assert.match(html, /href="agendamento\/#preAnamneseForm"/);
  assert.match(hero, /<h1[^>]*>Sua beleza\.<br><em>Sua essência\./);
});
