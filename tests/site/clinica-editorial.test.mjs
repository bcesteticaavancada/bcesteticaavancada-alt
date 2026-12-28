import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../../clinica/index.html', import.meta.url), 'utf8');

function navBlock(source) {
  const start = source.indexOf('<nav class="drawer-nav"');
  const end = source.indexOf('</nav>', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  return source.slice(start, end);
}

test('A Clinica loads the isolated editorial module', () => {
  assert.match(html, /<link[^>]+href="\.\.\/editorial\.css"/);
});

test('A Clinica uses the Native editorial storytelling primitives', () => {
  for (const className of ['editorial-section', 'editorial-split', 'cinematic-frame', 'editorial-quote', 'bc-cta-band']) {
    assert.match(html, new RegExp(`class="[^"]*\\b${className}\\b`), `missing ${className}`);
  }
});

test('A Clinica preserves official identity and location facts', () => {
  assert.match(html, /Beleza &amp; Companhia Estética Avançada/);
  assert.match(html, />2025</);
  assert.match(html, /Rua Gávea, 358/);
  assert.match(html, /Nova Suissa/);
  assert.match(html, /Segunda a sábado, 09h às 19h, com intervalo das 12h às 13h/);
  assert.match(html, /Menos achismo\. Mais ciência\./);
});

test('a recepção e as três salas usam os cartazes novos com legenda HTML e visualizador', () => {
  assert.equal((html.match(/03-recepcao-bc-estetica\.jpg"[^>]*width=/g) || []).length, 1);
  for (const [room, name] of [
    ['estetica-avancada', 'Sala de Estética Avançada'],
    ['estetica-facial', 'Sala de Estética Facial'],
    ['massagem', 'Sala de Massagem'],
  ]) {
    const figure = html.split('id="sala-' + room + '"')[1]?.split('</figure>')[0];
    assert.ok(figure?.includes('capa-sala-de-' + room + '-560.webp'), room);
    assert.ok(figure.includes('data-sala'), room);
    assert.ok(figure.includes('<figcaption>' + name + '</figcaption>'), room);
    assert.match(figure, /width="1122" height="1402"[^>]*loading="lazy" decoding="async"/);
  }
});

test('A Clinica keeps the eleven-item navigation shell', () => {
  const nav = navBlock(html);
  assert.equal((nav.match(/<a\b/g) || []).length, 11);
});

test('os arquivos locais de cada foto e logo existem nas quatro páginas da visita', () => {
  for (const path of ['index.html', 'clinica/index.html', 'ambiente/index.html', 'equipe/index.html']) {
    const url = new URL('../../' + path, import.meta.url);
    const source = readFileSync(url, 'utf8');
    const links = [...source.matchAll(/<(?:img|source)\b[^>]*?\b(?:src|srcset)="([^"]+)"/g)];
    assert.ok(links.length > 1, path);
    for (const [, list] of links) {
      for (const part of list.split(',')) {
        const file = part.trim().split(/\s+/)[0];
        if (!/\.(?:webp|avif|jpe?g|png|svg)$/i.test(file)) continue;
        assert.ok(readFileSync(new URL(file, url)).byteLength, path + ' → ' + file);
      }
    }
  }
});
