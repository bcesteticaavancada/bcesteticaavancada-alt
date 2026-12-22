import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = name => readFileSync(new URL('../../' + name, import.meta.url), 'utf8');

test('no celular o texto e as ações precedem a foto e não usam o recorte legado', () => {
  const html = read('index.html');
  const css = read('home-team-hero.css');
  assert.doesNotMatch(read('script.js'), /installHomeHeroFullBleedFix/);
  assert.match(html, /class="essencia-intro"[\s\S]*?class="essencia-actions"[\s\S]*?class="essencia-arc"/);
  assert.match(css, /@media\(max-width:760px\)[\s\S]*?\.home-hero\{grid-template-columns:minmax\(0,1fr\)/);
  assert.match(css, /\.essencia-main\{[^}]*min-height:56px/);
  assert.match(css, /\.essencia-arc img\{[^}]*object-fit:contain/);
});
