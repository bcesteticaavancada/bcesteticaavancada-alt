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
  ['estetica-avancada', 'Sala de Estética Avançada', '8.43'],
  ['estetica-facial', 'Sala de Estética Facial', '12.87'],
  ['massagem', 'Sala de Massagem', '6.47'],
];

test('home, ambiente e clínica mostram as três salas novas clicáveis', () => {
  for (const [slug, nome] of SALAS) {
    for (const [page, prefix] of [[home, ''], [ambiente, '../'], [clinica, '../']]) {
      assert.match(page, new RegExp(`data-titulo="${nome}"`), nome);
      // Capa real nova no cartão; referência 3D panorâmica no visualizador.
      assert.ok(page.includes(`data-foto="${prefix}assets/referencia-3d-sala-de-${slug}.webp" data-foto-panoramica="1"`), slug);
      assert.ok(page.includes(`src="${prefix}assets/capa-sala-de-${slug}-560.webp"`), slug);
      assert.ok(page.includes(`${prefix}assets/capa-sala-de-${slug}.webp 1122w`), slug);
      assert.ok(existsSync(new URL(`../../assets/capa-sala-de-${slug}.webp`, import.meta.url)), slug);
      assert.ok(existsSync(new URL(`../../assets/capa-sala-de-${slug}-560.webp`, import.meta.url)), slug);
      assert.ok(existsSync(new URL(`../../assets/referencia-3d-sala-de-${slug}.webp`, import.meta.url)), slug);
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
    for (const [slug] of SALAS) {
      assert.match(page, new RegExp(`data-video="[^"]*assets/videos/sala-de-${slug}-3d\\.mp4"`), slug);
    }
    // Nenhum <video> novo baixando na abertura da página.
    assert.doesNotMatch(page, /<video[^>]*sala-de-[^"]*-3d\.mp4/);
  }
  // O cartão do tour completo em /ambiente/ segue com o vídeo dele.
  assert.match(ambiente, /data-video="\.\.\/assets\/videos\/tour-completo-bc\.mp4"/);
});

test('cada sala aponta o vídeo próprio, sem áudio, do início ao fim', () => {
  // Vídeos reais tratados por sala (2026-12-28), sem trilha de áudio:
  // massagem 6,47s, facial 12,87s, avançada 8,43s.
  for (const [slug, nome, fim] of SALAS) {
    for (const [page, prefix] of [[home, ''], [ambiente, '../'], [clinica, '../']]) {
      const cartao = page.match(
        new RegExp(`data-titulo="${nome}"[^>]*>`),
      )?.[0] ?? '';
      assert.ok(cartao.includes(`data-video="${prefix}assets/videos/sala-de-${slug}-3d.mp4"`), `${nome} vídeo`);
      assert.ok(cartao.includes('data-video-inicio="0"'), `${nome} início`);
      assert.ok(cartao.includes(`data-video-fim="${fim}"`), `${nome} fim`);
      assert.ok(cartao.includes('data-video-titulo="Assistir ao tour da sala"'), `${nome} título`);
      assert.ok(cartao.includes(`data-poster="${prefix}assets/videos/sala-de-${slug}-3d-poster.webp"`), `${nome} poster`);
    }
    assert.ok(existsSync(new URL(`../../assets/videos/sala-de-${slug}-3d.mp4`, import.meta.url)), slug);
    assert.ok(existsSync(new URL(`../../assets/videos/sala-de-${slug}-3d-poster.webp`, import.meta.url)), slug);
  }
  assert.match(ambiente, /data-titulo="Tour completo da BC"[^>]*data-video-inicio="3\.8" data-video-fim="34\.8"/);
});

test('visualizador 3D: arraste caminha no vídeo e foto gira em cilindro', () => {
  // Arraste-no-vídeo: o arraste muda o tempo do tour, com inércia e play.
  assert.match(viewer, /data-video-inicio/);
  assert.match(viewer, /tempoAlvo \+= vTempo/);
  assert.match(viewer, /fastSeek/);
  assert.match(viewer, /Arraste para caminhar pela sala/);
  assert.match(viewer, /Assistir ao tour/);
  assert.doesNotMatch(viewer, /Assistir com som/); // vídeos das salas sem áudio
  // Foto 360°: projeção cilíndrica em WebGL, não a foto deslizando.
  assert.match(viewer, /getContext\('webgl'/);
  assert.match(viewer, /uniform float yaw/);
  // Referência panorâmica 2:1 usa a imagem inteira; cartaz mantém o recorte.
  assert.match(viewer, /uniform float panoramica/);
  assert.match(viewer, /data-foto-panoramica/);
  assert.match(viewer, /lon\/3\.4/);
  assert.match(viewer, /Ver foto 360°/);
  assert.match(viewerCss, /sala-viewer-canvas/);
  // Giroscópio opcional, só com permissão e a pedido da pessoa.
  assert.match(viewer, /requestPermission/);
  assert.match(viewer, /deviceorientation/);
  // O pan antigo com zoom (rejeitado no teste do Fernando) não volta.
  assert.doesNotMatch(viewer, /ZOOM = 1\.45/);
});
