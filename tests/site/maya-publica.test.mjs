import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const publicJson = JSON.parse(read('maya/respostas-publicas.json'));
const internalJson = JSON.parse(read('gestao/maya-beta/respostas-65.json'));

const pages = [
  'index.html', 'agenda/index.html', 'agendamento/index.html', 'ambiente/index.html',
  'campanhas/index.html', 'campanhas/aniversario-1-ano/index.html', 'clinica/index.html',
  'contato/index.html', 'equipe/index.html', 'mel/index.html', 'procedimentos/index.html',
  'protocolos/index.html', 'resultados/index.html', 'valores/index.html',
];

function loadApi() {
  const context = {};
  vm.runInNewContext(read('maya/maya-publica.js'), context);
  return context.BCMayaPublica;
}

test('biblioteca pública da Maya só tem respostas informativas aprovadas', () => {
  assert.equal(publicJson.items.length, 53);
  const teamIds = new Set(internalJson.items.filter(i => i.audience === 'equipe').map(i => i.id));
  const informative = new Map(internalJson.items.filter(i => i.audience === 'informativo').map(i => [i.id, i]));
  for (const item of publicJson.items) {
    assert.ok(!teamIds.has(item.id), item.id + ' é item de equipe');
    assert.ok(informative.has(item.id), item.id + ' não é informativo aprovado');
    assert.equal(item.answer, informative.get(item.id).answer, item.id + ' teve a resposta reescrita');
    assert.deepEqual(Object.keys(item).sort(), ['answer', 'id', 'question', 'triggers']);
    assert.doesNotMatch(item.answer, /R\$/, item.id + ' cita preço');
  }
  const ids = publicJson.items.map(i => i.id);
  assert.ok(!ids.includes('agendamento-horarios'), 'horário desatualizado fora até revisão');
  assert.ok(!ids.includes('app-agenda-expediente'), 'horário desatualizado fora até revisão');
});

test('Maya pública carrega nas 14 páginas públicas com caminho relativo certo', () => {
  for (const page of pages) {
    const html = read(page);
    const prefix = '../'.repeat(page.split('/').length - 1);
    assert.ok(html.includes(`href="${prefix}maya/maya-publica.css?v=20261225-maya"`), page + ' sem CSS da Maya');
    assert.ok(html.includes(`src="${prefix}maya/maya-publica.js?v=20261225-maya"`), page + ' sem JS da Maya');
  }
});

test('matching local encontra respostas e guardas encaminham preço e dados pessoais', () => {
  const api = loadApi();
  assert.equal(api.findAnswer(publicJson.items, 'botox dói?').id, 'botox-dor');
  assert.equal(api.findAnswer(publicJson.items, 'Como agendar uma avaliação na BC?').id, 'contato');
  assert.equal(api.findAnswer(publicJson.items, 'o que é skinbooster').id, 'skinbooster');
  assert.equal(api.findAnswer(publicJson.items, 'qual o sentido da vida'), null);
  assert.equal(api.guard('quanto custa o botox?'), 'preco');
  assert.equal(api.guard('meu telefone é 31999998888'), 'dados-pessoais');
  assert.equal(api.guard('meu cpf é 123.456.789-00'), 'dados-pessoais');
  assert.equal(api.guard('botox dói?'), null);
});
