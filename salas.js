/* Visualizador imersivo das salas da BC.
   Clicar num cartão [data-sala] abre a foto em tela cheia; arrastar com o
   dedo ou o mouse (ou usar as setas do teclado) "olha ao redor" da sala,
   com zoom leve, limites suaves e inércia. Se a sala tiver vídeo
   (data-video), o botão de tour aparece só quando o arquivo existe no
   site — nada de vídeo é baixado antes do toque. */
(function () {
  'use strict';
  var triggers = document.querySelectorAll('[data-sala]');
  if (!triggers.length || typeof HTMLDialogElement === 'undefined') return;

  var dialog = document.createElement('dialog');
  dialog.className = 'sala-viewer';
  dialog.setAttribute('aria-label', 'Visualizador da sala');
  dialog.innerHTML =
    '<div class="sala-viewer-palco">' +
    '<img class="sala-viewer-foto" alt="">' +
    '<video class="sala-viewer-video" controls playsinline preload="none"></video>' +
    '</div>' +
    '<div class="sala-viewer-topo"><div>' +
    '<h2 class="sala-viewer-titulo"></h2>' +
    '<p class="sala-viewer-descricao"></p></div>' +
    '<button type="button" class="sala-viewer-fechar" aria-label="Fechar visualizador">&times;</button>' +
    '</div>' +
    '<div class="sala-viewer-rodape">' +
    '<span class="sala-viewer-arraste">Arraste para olhar ao redor</span>' +
    '<button type="button" class="sala-viewer-acao" hidden></button>' +
    '</div>';
  document.body.appendChild(dialog);

  var palco = dialog.querySelector('.sala-viewer-palco');
  var foto = dialog.querySelector('.sala-viewer-foto');
  var video = dialog.querySelector('.sala-viewer-video');
  var titulo = dialog.querySelector('.sala-viewer-titulo');
  var descricao = dialog.querySelector('.sala-viewer-descricao');
  var fechar = dialog.querySelector('.sala-viewer-fechar');
  var acao = dialog.querySelector('.sala-viewer-acao');
  var arraste = dialog.querySelector('.sala-viewer-arraste');
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var ZOOM = 1.45;
  var x = 0, y = 0, vx = 0, vy = 0, dragging = false, lastX = 0, lastY = 0, raf = 0;
  var videoSrc = '', videoTitulo = '', ultimoFoco = null;

  function limites() {
    var w = palco.clientWidth, h = palco.clientHeight;
    return { x: (w * (ZOOM - 1)) / 2, y: (h * (ZOOM - 1)) / 2 };
  }
  function aplicar() {
    var lim = limites();
    x = Math.max(-lim.x, Math.min(lim.x, x));
    y = Math.max(-lim.y, Math.min(lim.y, y));
    foto.style.transform =
      'translate(-50%,-50%) translate(' + x + 'px,' + y + 'px) scale(' + ZOOM + ')';
  }
  function inercia() {
    if (dragging || reduced) return;
    vx *= 0.94; vy *= 0.94;
    if (Math.abs(vx) < 0.05 && Math.abs(vy) < 0.05) return;
    x += vx; y += vy; aplicar();
    raf = requestAnimationFrame(inercia);
  }
  function pararInercia() { cancelAnimationFrame(raf); vx = 0; vy = 0; }

  palco.addEventListener('pointerdown', function (e) {
    if (dialog.classList.contains('modo-video')) return;
    dragging = true; lastX = e.clientX; lastY = e.clientY;
    pararInercia();
    palco.classList.add('arrastando');
    palco.setPointerCapture(e.pointerId);
  });
  palco.addEventListener('pointermove', function (e) {
    if (!dragging) return;
    var dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    x += dx; y += dy; vx = dx; vy = dy;
    aplicar();
  });
  function soltar() {
    if (!dragging) return;
    dragging = false;
    palco.classList.remove('arrastando');
    raf = requestAnimationFrame(inercia);
  }
  palco.addEventListener('pointerup', soltar);
  palco.addEventListener('pointercancel', soltar);
  palco.addEventListener('dblclick', function () {
    pararInercia(); x = 0; y = 0; aplicar();
  });
  dialog.addEventListener('keydown', function (e) {
    var passo = 60;
    if (e.key === 'ArrowLeft') { x += passo; }
    else if (e.key === 'ArrowRight') { x -= passo; }
    else if (e.key === 'ArrowUp') { y += passo; }
    else if (e.key === 'ArrowDown') { y -= passo; }
    else return;
    e.preventDefault(); pararInercia(); aplicar();
  });
  window.addEventListener('resize', function () { if (dialog.open) aplicar(); });

  function mostrarFoto() {
    dialog.classList.remove('modo-video');
    video.pause();
    arraste.hidden = false;
    if (videoSrc) {
      acao.hidden = false;
      acao.textContent = '▶ ' + videoTitulo;
    } else {
      acao.hidden = true;
    }
  }
  function mostrarVideo() {
    if (!video.getAttribute('src')) video.src = videoSrc;
    dialog.classList.add('modo-video');
    arraste.hidden = true;
    acao.hidden = false;
    acao.textContent = 'Voltar para a foto';
    var p = video.play();
    if (p && p.catch) p.catch(function () { /* controles nativos assumem */ });
  }
  acao.addEventListener('click', function () {
    if (dialog.classList.contains('modo-video')) mostrarFoto();
    else mostrarVideo();
  });

  function conferirVideo(src) {
    /* O botão só aparece se o arquivo já estiver publicado no site. */
    if (!src || !window.fetch) return;
    fetch(src, { method: 'HEAD' }).then(function (r) {
      if (r.ok && videoSrc === src && dialog.open &&
          !dialog.classList.contains('modo-video')) {
        acao.hidden = false;
        acao.textContent = '▶ ' + videoTitulo;
      }
      if (!r.ok && videoSrc === src) videoSrc = '';
    }).catch(function () { /* sem rede: fica só a foto */ });
  }

  function abrir(trigger) {
    ultimoFoco = trigger;
    titulo.textContent = trigger.getAttribute('data-titulo') || '';
    descricao.textContent = trigger.getAttribute('data-descricao') || '';
    foto.src = trigger.getAttribute('data-foto') || '';
    foto.alt = trigger.getAttribute('data-alt') || titulo.textContent;
    videoSrc = trigger.getAttribute('data-video') || '';
    videoTitulo = trigger.getAttribute('data-video-titulo') || 'Assistir ao tour';
    video.removeAttribute('src');
    video.load();
    var poster = trigger.getAttribute('data-poster');
    if (poster) video.poster = poster; else video.removeAttribute('poster');
    x = 0; y = 0; pararInercia();
    dialog.classList.remove('modo-video');
    arraste.hidden = false;
    acao.hidden = true;
    dialog.showModal();
    aplicar();
    fechar.focus();
    conferirVideo(videoSrc);
  }

  fechar.addEventListener('click', function () { dialog.close(); });
  dialog.addEventListener('click', function (e) {
    if (e.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', function () {
    video.pause();
    pararInercia();
    if (ultimoFoco) ultimoFoco.focus();
  });

  triggers.forEach(function (trigger) {
    trigger.addEventListener('click', function () { abrir(trigger); });
  });
})();
