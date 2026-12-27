import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHandler, retrieve, buildPrompt } from '../../supabase/functions/maya-ia/handler.mjs';
import { MAYA_IA_PILOTO } from '../../gestao/maya-ia-config.js';

const base = JSON.parse(readFileSync(new URL('../../supabase/functions/maya-ia/base.json', import.meta.url), 'utf8')).items;
const profile = { id: 'u1', active: true, role: 'admin' };
const req = (body, auth = 'Bearer token') => new Request('https://x/maya-ia', {
  method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
const handler = (over = {}) => createHandler({
  enabled: true, apiKey: 'chave-falsa', base,
  identify: async () => profile,
  provider: async () => 'Resposta a partir da base aprovada.',
  ...over,
});

test('flag do piloto é booleana e chave não aparece no frontend', () => {
  assert.equal(typeof MAYA_IA_PILOTO, 'boolean');
  for (const file of ['gestao/maya-flutuante.js', 'gestao/maya-ia-config.js']) {
    const src = readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
    assert.ok(!/GEMINI_API_KEY|generativelanguage/.test(src), file);
  }
  assert.ok(!JSON.stringify(base).includes('R$'), 'base sem preços');
});

test('função desligada ou sem chave responde 503 sem chamar provedor', async () => {
  let called = 0;
  const provider = async () => { called += 1; return 'x'; };
  for (const over of [{ enabled: false }, { apiKey: '' }]) {
    const res = await handler({ provider, ...over })(req({ pergunta: 'como é o botox?' }));
    assert.equal(res.status, 503);
  }
  assert.equal(called, 0);
});

test('sem base admite e sugere a Mel sem chamar o provedor', async () => {
  let called = 0;
  const res = await handler({ provider: async () => { called += 1; return 'x'; } })(
    req({ pergunta: 'qual o placar do jogo de ontem do galo?' }));
  const data = await res.json();
  assert.equal(called, 0);
  assert.equal(data.fonte, 'sem-base');
  assert.equal(data.transferir, true);
  assert.match(data.resposta, /Mel/);
});

test('preço e dado pessoal são barrados no código, sem provedor', async () => {
  let called = 0;
  const h = handler({ provider: async () => { called += 1; return 'x'; } });
  const preco = await (await h(req({ pergunta: 'quanto custa o botox?' }))).json();
  assert.equal(preco.fonte, 'guarda');
  const dado = await (await h(req({ pergunta: 'cliente cpf 123.456.789-00 pode fazer botox?' }))).json();
  assert.equal(dado.fonte, 'guarda');
  assert.equal(called, 0);
});

test('pergunta com base monta prompt só com trechos da base e responde', async () => {
  let prompt = '';
  const res = await handler({ provider: async (p) => { prompt = p; return 'O Botox relaxa os músculos.'; } })(
    req({ pergunta: 'como funciona o botox?' }));
  const data = await res.json();
  assert.equal(data.fonte, 'ia');
  assert.ok(data.trechos.includes('botox-geral'));
  assert.match(prompt, /Trechos aprovados/);
  assert.match(prompt, /toxina botulínica/i);
  assert.match(prompt, /Nunca informe nem estime preço/);
});

test('erro do provedor vira mensagem amigável', async () => {
  const res = await handler({ provider: async () => { throw new Error('boom'); } })(
    req({ pergunta: 'como funciona o botox?' }));
  const data = await res.json();
  assert.equal(data.fonte, 'erro-provedor');
  assert.match(data.resposta, /indisponível/);
});

test('saída com preço é filtrada', async () => {
  const res = await handler({ provider: async () => 'Custa R$ 999 a sessão.' })(
    req({ pergunta: 'como funciona o botox?' }));
  const data = await res.json();
  assert.equal(data.fonte, 'filtro-saida');
  assert.ok(!data.resposta.includes('999'));
});

test('perfil inativo ou sem sessão não usa o piloto; limites valem', async () => {
  const inativo = handler({ identify: async () => ({ id: 'u2', active: false, role: 'admin' }) });
  assert.equal((await inativo(req({ pergunta: 'botox?' }))).status, 403);
  assert.equal((await handler()(req({ pergunta: 'botox?' }, ''))).status, 401);
  assert.equal((await handler()(req({ pergunta: 'x'.repeat(501) }))).status, 400);
  const limitado = handler({ limits: { maxQuestion: 500, maxHistory: 6, maxHistoryItem: 500, maxTrechos: 4, perUserPerHour: 1, dailyCap: 300 } });
  await limitado(req({ pergunta: 'como funciona o botox?' }));
  const segunda = await (await limitado(req({ pergunta: 'como funciona o botox?' }))).json();
  assert.equal(segunda.fonte, 'limite');
});

test('retrieve e prompt respeitam teto de trechos e histórico', () => {
  const trechos = retrieve(base, 'botox limpeza pele peeling massagem');
  assert.ok(trechos.length <= 4);
  const prompt = buildPrompt({ pergunta: 'oi', historico: [{ de: 'equipe', texto: 'antes' }], trechos });
  assert.match(prompt, /Equipe: antes/);
});
