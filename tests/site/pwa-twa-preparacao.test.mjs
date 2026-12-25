import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

test('manifesto público tem atalhos Agendar, Procedimentos e Contato, sem BC Gestão', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.deepEqual(
    manifest.shortcuts.map((shortcut) => [shortcut.name, shortcut.url]),
    [
      ['Agendar', './agenda/'],
      ['Procedimentos', './procedimentos/'],
      ['Contato', './contato/'],
    ],
  );
  assert.doesNotMatch(JSON.stringify(manifest), /gestao/i);
});

test('Jekyll publica .well-known, mas assetlinks real ainda não existe', () => {
  const config = read('_config.yml');
  assert.match(config, /include:\s*\n\s*-\s*\.well-known/);
  assert.match(config, /exclude:\s*\n\s*-\s*docs/);
  // Sem SHA real da chave, nenhum placeholder pode ir ao caminho publicado.
  assert.equal(existsSync(new URL('../../.well-known/assetlinks.json', import.meta.url)), false);
  const modelo = JSON.parse(read('docs/twa/assetlinks.modelo.json'));
  assert.match(
    modelo[0].target.sha256_cert_fingerprints[0],
    /^SUBSTITUIR_/,
    'modelo em docs/ (não publicado) deve deixar claro que falta o SHA real',
  );
});

test('service worker público nunca cacheia agenda, gestão, auth ou APIs', () => {
  const sw = read('service-worker.js');
  for (const prefix of ['/agenda/', '/agendamento/', '/gestao/', '/admin/', '/backup/', '/api/', '/auth/']) {
    assert.ok(sw.includes(`'${prefix}'`), `SW deve ignorar ${prefix}`);
  }
  for (const marker of ['anamnese', 'login', 'token', 'supabase']) {
    assert.ok(sw.includes(`'${marker}'`), `SW deve bloquear marcador ${marker}`);
  }
  assert.match(sw, /request\.method !== 'GET'/);
  assert.match(sw, /url\.origin !== self\.location\.origin/);
  assert.match(sw, /request\.mode === 'navigate'/);
  assert.match(sw, /OFFLINE_URL = '\/offline\.html'/);
  assert.equal(existsSync(new URL('../../offline.html', import.meta.url)), true);
});

test('registro do SW só em páginas públicas https, fora de agenda/gestão/beta', () => {
  const script = read('script.js');
  assert.match(script, /register\("\/service-worker\.js",\{scope:"\/"\}\)/);
  assert.match(script, /isMobileBeta\)return/);
  assert.match(script, /protocol!=="https:"/);
  for (const prefix of ['/agenda/', '/agendamento/', '/gestao/', '/admin/', '/backup/']) {
    assert.ok(script.includes(`"${prefix}"`), `registro deve pular ${prefix}`);
  }
});
