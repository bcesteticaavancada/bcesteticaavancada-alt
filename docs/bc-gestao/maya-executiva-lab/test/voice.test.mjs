import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { voiceResources, voiceCsp } from '../voice-resources.mjs';
import { hasUsableSpeech, tokenLimit } from '../web/voice-quality.mjs';

test('a voz mantém datas, valores e correções para a pessoa conferir', () => {
  for (const draft of [
    'Maya, quanto falta receber?', 'Ana Exemplo pagou seiscentos e oitenta reais por Pix.',
    'Não, Maya, corrige o valor. Foram setecentos reais.', 'Quinze de outubro.'
  ]) assert.equal(hasUsableSpeech(draft, 16000 * 5), true);
});

test('silêncio rotulado e repetição observados nas amostras não viram um rascunho', () => {
  for (const draft of [' ', '(música)', '[Música]', '♪', 'eu vou fazer uma coisa '.repeat(50)]) {
    assert.equal(hasUsableSpeech(draft, 16000 * 4), false);
  }
  assert.equal(hasUsableSpeech('vou fazer uma coisa '.repeat(4), 16000 * 15), false);
  assert.ok(tokenLimit(16000 * 3) < tokenLimit(16000 * 10));
});

test('o servidor só entrega um recurso conforme o manifesto confiável', async () => {
  const root = await mkdtemp(join(tmpdir(),'bc-voz-'));
  try {
    const path = 'modelo.bin', data = Buffer.from('ficticio');
    const file = { group:'tiny', path, bytes:data.length, sha256:createHash('sha256').update(data).digest('hex') };
    const manifest = JSON.stringify({version:'teste',files:[file]});
    const local = join(root,'.assets','voice');
    await mkdir(local,{recursive:true});
    await mkdir(join(root,'voice-assets'));
    await writeFile(join(root,'voice-assets','manifest.lock.json'),manifest);
    await writeFile(join(local,'manifest.json'),manifest);
    await writeFile(join(local,path),data);
    const catalog = voiceResources(root);
    const response = () => ({writeHead(status,headers){this.status=status;this.headers=headers;},end(bytes){this.bytes=bytes;}});
    const ok=response();
    await catalog.serve('/assets/voice/modelo.bin',ok,{});
    assert.equal(ok.status,200);
    assert.equal(ok.headers['Content-Security-Policy'],voiceCsp);
    assert.doesNotMatch(voiceCsp,/'unsafe-eval'/);
    await writeFile(join(local,path),'alterado');
    for (const key of ['modelo.bin','fora-do-catalogo']) {
      const blocked=response();
      await catalog.serve('/assets/voice/'+key,blocked,{});
      assert.equal(blocked.status,404);
    }
  } finally {await rm(root,{recursive:true,force:true});}
});
