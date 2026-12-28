import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHandler, PROCEDIMENTOS, SELO } from '../../supabase/functions/maya-simulacao/handler.mjs';

const foto = Buffer.alloc(3000, 7).toString('base64');
const req = (body) => new Request('https://x/maya-simulacao', {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: 'https://www.bcesteticaavancada.com.br', 'x-forwarded-for': '1.2.3.4' },
  body: JSON.stringify(body),
});
const ok = { procedimento: 'limpeza-pele', consentimento: true, maiorIdade: true, fotoBase64: foto, mime: 'image/jpeg' };
const handler = (over = {}) => createHandler({ enabled: true, editor: async () => 'aW1hZ2Vt', ...over });

test('desligada responde 503 sem chamar o provedor', async () => {
  let called = 0;
  const res = await handler({ enabled: false, editor: async () => { called += 1; return 'x'; } })(req(ok));
  assert.equal(res.status, 503);
  assert.equal(called, 0);
});

test('exige consentimento, maioridade, procedimento da lista e foto válida', async () => {
  for (const body of [
    { ...ok, consentimento: false },
    { ...ok, maiorIdade: false },
    { ...ok, procedimento: 'cirurgia' },
    { ...ok, fotoBase64: 'curta' },
    { ...ok, mime: 'image/gif' },
  ]) {
    assert.equal((await handler()(req(body))).status, 400);
  }
});

test('gera as 4 fases com selo, explicando antes do nome', async () => {
  const prompts = [];
  const res = await handler({ editor: async (p) => { prompts.push(p); return 'aW1hZ2Vt'; } })(req(ok));
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.selo, SELO);
  assert.match(data.procedimento, /^Higienização profunda/);
  assert.deepEqual(data.fases.map((f) => f.rotulo), ['Dia 1', 'Dia 3', '1 semana', '1 mês']);
  assert.ok(data.fases.every((f) => f.imagemBase64 && f.texto));
  assert.ok(prompts.every((p) => /Preserve identity/.test(p)));
});

test('limite por pessoa e erro do provedor viram mensagem amigável', async () => {
  const h = handler({ limits: { perIpPerDay: 1 } });
  assert.equal((await h(req(ok))).status, 200);
  const limite = await h(req(ok));
  assert.equal(limite.status, 429);
  const erro = await handler({ editor: async () => { throw Error('x'); } })(req(ok));
  assert.equal(erro.status, 502);
});

test('página tem consentimento, selo e nenhuma chave', () => {
  const page = readFileSync(new URL('../../simulacao/index.html', import.meta.url), 'utf8');
  assert.match(page, /não fica guardada/);
  assert.match(page, /maior de 18 anos/);
  assert.ok(!/CF_API_TOKEN|api\.cloudflare\.com/.test(page));
  assert.equal(Object.keys(PROCEDIMENTOS).length, 8);
});
