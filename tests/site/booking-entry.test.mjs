import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const base = new URL('https://www.bcesteticaavancada.com.br/');
const read = (file) => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
const pages = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, href]) => new URL(href));

test('Toda chamada pública de reserva direciona à agenda, sem substituir a pré-anamnese', () => {
  assert.ok(pages.length > 0);
  for (const page of pages) {
    assert.equal(page.origin, base.origin);
    const html = read(page.pathname.slice(1) + 'index.html');
    for (const [link, href, content] of html.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
      const text = content.replace(/<[^>]+>/g, '').trim();
      if (/^Agendar\b|^Agende sua avaliação/i.test(text) || /aria-label="(?:Ir para agendamento|Agendar avaliação)"/.test(link)) {
        const target = new URL(href, page);
        assert.equal(target.origin + target.pathname, base.href + 'agenda/', page.pathname + ' ' + text);
      }
    }
  }
  assert.match(read('index.html'), /class="hero-intake" href="agendamento\/#preAnamneseForm"/);
  assert.match(read('agendamento/index.html'), /id="preAnamneseForm"/);
});

test('Imagens do mapa público reservam espaço antes da transferência', () => {
  for (const page of pages) {
    const html = read(page.pathname.slice(1) + 'index.html');
    for (const [img] of html.matchAll(/<img\b[^>]+>/gi)) {
      assert.match(img, /\swidth="[1-9]\d*"/i, page.pathname);
      assert.match(img, /\sheight="[1-9]\d*"/i, page.pathname);
    }
  }
});
