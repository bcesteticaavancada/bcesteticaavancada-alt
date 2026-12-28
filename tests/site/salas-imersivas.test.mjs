import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const home = read('index.html');
const ambiente = read('ambiente/index.html');
const clinica = read('clinica/index.html');
const viewer = read('salas.js');
const viewerCss = read('salas.css');

const SALAS = [
  ['estetica-avancada', 'Sala de Estética Avançada'],
  ['estetica-facial', 'Sala de Estética Facial'],
  ['massagem', 'Sala de Massagem'],
];

test('home, ambiente e clínica mostram as três salas novas clicáveis', () => {
  for (const [slug, nome] of SALAS) {
    for (const [page, prefix] of [[home, ''], [ambiente, '../'], [clinica, '../']]) {
      assert.match(page, new RegExp(`data-titulo="${nome}"`), nome);
      assert.ok(page.includes(`data-foto="${prefix}assets/sala-de-${slug}.webp"`), slug);
      assert.ok(page.includes(`${prefix}assets/sala-de-${slug}-560.webp`), slug);
      assert.ok(existsSync(new URL(`../../assets/sala-de-${slug}.webp`, import.meta.url)), slug);
      assert.ok(existsSync(new URL(`../../assets/sala-de-${slug}-560.webp`, import.meta.url)), slug);
    }
  }
  assert.equal((home.match(/data-sala/g) || []).length, 3);
  assert.equal((clinica.match(/data-sala/g) || []).length, 3);
  // Ambiente tem as três salas + o cartão do tour completo.
  assert.equal((ambiente.match(/data-sala/g) || []).length, 4);
  assert.match(ambiente, /data-titulo="Tour completo da BC"/);
  assert.ok(existsSync(new URL('../../assets/tres-salas.webp', import.meta.url)));
});

test('home renomeia os ambientes e mantém a recepção', () => {
  assert.match(home, /value="estetica-avancada"[^>]*aria-controls="foto-estetica-avancada"/);
  assert.match(home, /value="estetica-facial"[^>]*aria-controls="foto-estetica-facial"/);
  assert.match(home, /value="massagem"/);
  assert.match(home, /value="recepcao"/);
  assert.doesNotMatch(home, /06-sala-atendimento|05-sala-procedimentos|04-sala-massagem/);
});

test('as três páginas carregam o visualizador imersivo', () => {
  assert.match(home, /href="salas\.css\?v=[^"]+"/);
  assert.match(home, /src="salas\.js\?v=[^"]+"/);
  for (const page of [ambiente, clinica]) {
    assert.match(page, /href="\.\.\/salas\.css\?v=[^"]+"/);
    assert.match(page, /src="\.\.\/salas\.js\?v=[^"]+"/);
  }
});

test('visualizador: tela cheia, arrastar para olhar ao redor e teclado', () => {
  assert.match(viewer, /showModal\(\)/);
  assert.match(viewer, /pointerdown/);
  assert.match(viewer, /pointermove/);
  assert.match(viewer, /requestAnimationFrame/); // inércia
  assert.match(viewer, /ArrowLeft/);
  assert.match(viewer, /prefers-reduced-motion/);
  assert.match(viewerCss, /100dvh/);
  assert.match(viewerCss, /touch-action:none/);
});

test('vídeo só carrega após o toque e o botão espera o arquivo existir', () => {
  assert.match(viewer, /preload="none"/);
  assert.match(viewer, /method: 'HEAD'/);
  for (const page of [home, ambiente, clinica]) {
    assert.match(page, /data-video="[^"]*assets\/videos\/tour-completo-bc\.mp4"/);
    assert.match(page, /data-video="[^"]*assets\/videos\/sala-massagem-bem-estar\.mp4"/);
    // Nenhum <video> novo baixando na abertura da página.
    assert.doesNotMatch(page, /<video[^>]*tour-completo|<video[^>]*sala-massagem-bem-estar/);
  }
});

test('cada sala aponta o trecho do tour que mostra aquela sala', () => {
  // Tempos conferidos quadro a quadro nos vídeos do Fernando (2026-12-28):
  // avançada 16,8–23,6s e facial 26,8–31,6s do tour completo;
  // massagem 17,8–28,8s do vídeo de bem-estar; tour 3,8–34,8s sem vinhetas.
  const trechos = [
    ['Sala de Estética Avançada', '16.8', '23.6'],
    ['Sala de Estética Facial', '26.8', '31.6'],
    ['Sala de Massagem', '17.8', '28.8'],
  ];
  for (const [nome, ini, fim] of trechos) {
    for (const page of [home, ambiente, clinica]) {
      const cartao = page.match(
        new RegExp(`data-titulo="${nome}"[^>]*>`),
      )?.[0] ?? '';
      assert.ok(cartao.includes(`data-video-inicio="${ini}"`), `${nome} início`);
      assert.ok(cartao.includes(`data-video-fim="${fim}"`), `${nome} fim`);
    }
  }
  assert.match(ambiente, /data-titulo="Tour completo da BC"[^>]*data-video-inicio="3\.8" data-video-fim="34\.8"/);
});

test('visualizador 3D: arraste caminha no vídeo e foto gira em cilindro', () => {
  // Arraste-no-vídeo: o arraste muda o tempo do tour, com inércia e play.
  assert.match(viewer, /data-video-inicio/);
  assert.match(viewer, /tempoAlvo \+= vTempo/);
  assert.match(viewer, /fastSeek/);
  assert.match(viewer, /Arraste para caminhar pela sala/);
  assert.match(viewer, /Assistir com som/);
  // Foto 360°: projeção cilíndrica em WebGL, não a foto deslizando.
  assert.match(viewer, /getContext\('webgl'/);
  assert.match(viewer, /uniform float yaw/);
  assert.match(viewer, /Ver foto 360°/);
  assert.match(viewerCss, /sala-viewer-canvas/);
  // Giroscópio opcional, só com permissão e a pedido da pessoa.
  assert.match(viewer, /requestPermission/);
  assert.match(viewer, /deviceorientation/);
  // O pan antigo com zoom (rejeitado no teste do Fernando) não volta.
  assert.doesNotMatch(viewer, /ZOOM = 1\.45/);
});
