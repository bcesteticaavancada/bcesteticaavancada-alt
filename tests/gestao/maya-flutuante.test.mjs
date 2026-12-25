import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { areaFromHash, guidesForArea, findKnowledge, sensitiveData, adjustGuideHref } from '../../gestao/maya-flutuante.js';

const dir = dirname(fileURLToPath(import.meta.url));
const read = (path) => readFileSync(resolve(dir, '../..', path), 'utf8');
const items = JSON.parse(read('gestao/maya-beta/respostas-65.json')).items;
const admin = { active: true, role: 'admin', display_name: 'Mel' };
const colaboradora = { active: true, role: 'colaborador', display_name: 'Equipe' };
const criacao = { active: true, role: 'admin_criacao', display_name: 'Criação' };

test('Maya flutuante carrega nos três painéis da gestão', () => {
  for (const page of ['gestao/admin/index.html', 'gestao/colaborador/index.html', 'gestao/criacao/index.html']) {
    const html = read(page);
    assert.ok(html.includes('href="../assets/maya-flutuante.css?v=20261225-maya"'), page + ' sem CSS');
    assert.ok(html.includes('src="../maya-flutuante.js?v=20261225-maya"'), page + ' sem JS');
    assert.match(html, /data-maya-entry>Ajuda da Maya/, page + ' mantém atalho da Maya completa');
  }
});

test('atalhos seguem a área atual e respeitam o papel', () => {
  assert.equal(areaFromHash('#clientes'), 'clientes');
  assert.equal(areaFromHash(''), 'agenda');
  const clientes = guidesForArea('clientes', colaboradora).map((g) => g.id);
  assert.ok(clientes.includes('cadastro') && clientes.includes('anamnese'));
  const financeiroColab = guidesForArea('financeiro', colaboradora).map((g) => g.id);
  assert.deepEqual(financeiroColab, ['comissao']);
  const financeiroAdmin = guidesForArea('financeiro', admin).map((g) => g.id);
  assert.ok(financeiroAdmin.includes('financeiro-admin'));
  assert.ok(!financeiroAdmin.includes('comissao'));
  const criacaoFinanceiro = guidesForArea('financeiro', criacao).map((g) => g.id);
  assert.ok(!criacaoFinanceiro.includes('comissao') && !criacaoFinanceiro.includes('financeiro-admin'));
});

test('respostas internas e guardas da Maya flutuante', () => {
  assert.equal(findKnowledge(items, 'botox dói?').id, 'botox-dor');
  assert.equal(findKnowledge(items, 'qual o sentido da vida'), null);
  assert.equal(sensitiveData('cliente 31999998888'), true);
  assert.equal(sensitiveData('como cadastrar uma cliente'), false);
  assert.equal(adjustGuideHref('../colaborador/#clientes'), './colaborador/#clientes');
  assert.equal(adjustGuideHref('../../instalar/'), '../instalar/');
});
