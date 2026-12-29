import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const mel = readFileSync(new URL('../../mel/index.html', import.meta.url), 'utf8');

test('Mel page works as link na bio with the approved buttons in order', () => {
  assert.match(mel, /<title>Mel Assis \| BC Estética Avançada no Nova Suissa, BH<\/title>/);
  assert.match(mel, /class="mel-links-photo"[^>]+01-mel-perfil\.jpg/);
  assert.match(mel, /<h1>Mel Assis<\/h1>/);
  assert.match(mel, /Estética Avançada · BC · Nova Suissa, BH/);
  assert.match(mel, /Sua beleza\. Sua essência\./);

  const buttons = [...mel.matchAll(/<a class="mel-links-btn[^"]*" href="([^"]+)"[^>]*>([^<]+)/g)]
    .map(match => [match[2].trim(), match[1]]);
  assert.deepEqual(buttons, [
    ['Agendar minha avaliação', '../agenda/'],
    ['Falar com a BC', '../conversa/'],
    ['WhatsApp da clínica', 'https://wa.me/5531995184110?text=Ol%C3%A1!%20Vim%20pelo%20Instagram%20da%20Mel%20e%20quero%20agendar%20uma%20avalia%C3%A7%C3%A3o.'],
    ['Tratamentos e protocolos', '../protocolos/'],
    ['Campanha 1 Ano Diamond', '../diamond/'],
    ['Como chegar', '../contato/'],
  ]);
  assert.match(mel, /Segunda a sábado · 9h às 19h \(pausa 12h–13h\)/);
  assert.equal(existsSync(new URL('../../mel/mel-links.css', import.meta.url)), true);
  assert.match(mel, /href="mel-links\.css\?v=/);
});

test('Mel page keeps the editorial profile below the links', () => {
  assert.match(mel, /Maria Luisa Franco de Assis/);
  assert.match(mel, /Harmonização Invisível/);
  assert.match(mel, /property="og:image" content="https:\/\/www\.bcesteticaavancada\.com\.br\/assets\/01-mel-perfil\.jpg"/);
});
