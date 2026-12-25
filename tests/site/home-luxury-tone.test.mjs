import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = name => readFileSync(new URL('../../' + name, import.meta.url), 'utf8');

test('BC Essência prioriza a foto da equipe e usa fontes locais com as licenças', () => {
  const html = read('index.html');
  const css = read('essencia.css');
  assert.match(html, /rel="preload" as="image" href="assets\/bc-estetica-equipe-hero-luxo-dourado\.webp"/);
  assert.doesNotMatch(html, /rel="preload" as="image" href="assets\/essencia\/essencia\.webp/);
  assert.equal((css.match(/font-display:swap/g) || []).length, 4);
  assert.doesNotMatch(css, /url\(['"]?https?:/);
  for(const family of ['cormorant-garamond', 'dm-sans']) {
    assert.match(read('assets/essencia/' + family + '-OFL.txt'), /SIL OPEN FONT LICENSE/i);
  }
});
