/* Visualizador 3D das salas da BC (v3).
   Clicar num cartão [data-sala] abre a sala em tela cheia com a sensação de
   estar dentro dela:
   - Modo vídeo (principal): arrastar para os lados avança/volta o tour real
     da sala quadro a quadro, como virar a cabeça/caminhar; o botão de play
     toca o vídeo da própria sala (sem áudio), do início ao fim
     (data-video-inicio / data-video-fim, em segundos).
   - Modo foto 360°: a imagem da sala é projetada num cilindro (WebGL), então
     arrastar gira a vista ao redor com perspectiva de verdade — não é a foto
     deslizando. Cartões com data-foto-panoramica="1" usam a referência 3D
     panorâmica 2:1 inteira; os demais mantêm o recorte do cartaz. No celular,
     o giroscópio é opcional (botão, com permissão).
   Nada de vídeo é baixado antes do clique na sala; o modo vídeo só entra
   quando o arquivo já existe no site (conferência HEAD). */
(function () {
  'use strict';
  var triggers = document.querySelectorAll('[data-sala]');
  if (!triggers.length || typeof HTMLDialogElement === 'undefined') return;

  var dialog = document.createElement('dialog');
  dialog.className = 'sala-viewer';
  dialog.setAttribute('aria-label', 'Visualizador 3D da sala');
  dialog.innerHTML =
    '<div class="sala-viewer-palco">' +
    '<canvas class="sala-viewer-canvas" aria-hidden="true"></canvas>' +
    '<img class="sala-viewer-foto" alt="">' +
    '<video class="sala-viewer-video" playsinline preload="none"></video>' +
    '<span class="sala-viewer-carregando" hidden>Carregando a sala…</span>' +
    '</div>' +
    '<div class="sala-viewer-topo"><div>' +
    '<h2 class="sala-viewer-titulo"></h2>' +
    '<p class="sala-viewer-descricao"></p></div>' +
    '<button type="button" class="sala-viewer-fechar" aria-label="Fechar visualizador">&times;</button>' +
    '</div>' +
    '<div class="sala-viewer-rodape">' +
    '<span class="sala-viewer-arraste">Arraste para olhar ao redor</span>' +
    '<div class="sala-viewer-progresso" hidden role="slider" tabindex="0" ' +
    'aria-label="Posição no tour da sala" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">' +
    '<span class="sala-viewer-progresso-barra"></span></div>' +
    '<div class="sala-viewer-botoes">' +
    '<button type="button" class="sala-viewer-giro" hidden>Usar giroscópio</button>' +
    '<button type="button" class="sala-viewer-modo" hidden></button>' +
    '<button type="button" class="sala-viewer-play" hidden></button>' +
    '</div></div>';
  document.body.appendChild(dialog);

  var palco = dialog.querySelector('.sala-viewer-palco');
  var canvas = dialog.querySelector('.sala-viewer-canvas');
  var foto = dialog.querySelector('.sala-viewer-foto');
  var video = dialog.querySelector('.sala-viewer-video');
  var carregando = dialog.querySelector('.sala-viewer-carregando');
  var titulo = dialog.querySelector('.sala-viewer-titulo');
  var descricao = dialog.querySelector('.sala-viewer-descricao');
  var fechar = dialog.querySelector('.sala-viewer-fechar');
  var arraste = dialog.querySelector('.sala-viewer-arraste');
  var progresso = dialog.querySelector('.sala-viewer-progresso');
  var progressoBarra = dialog.querySelector('.sala-viewer-progresso-barra');
  var botaoPlay = dialog.querySelector('.sala-viewer-play');
  var botaoModo = dialog.querySelector('.sala-viewer-modo');
  var botaoGiro = dialog.querySelector('.sala-viewer-giro');
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var modo = 'foto'; // 'foto' (360°) ou 'video' (arraste no tour)
  var videoSrc = '', videoTitulo = '', segIni = 0, segFim = 0;
  var videoPronto = false, usuarioEscolheuFoto = false, ultimoFoco = null;
  var fotoPanoramica = false;
  var dragging = false, lastX = 0, lastY = 0, raf = 0;

  /* ---------- Foto 360°: projeção cilíndrica em WebGL ---------- */
  var gl = null, glPrograma = null, glTextura = null, glUniforms = {};
  var yaw = 0, pitch = 0, vYaw = 0, vPitch = 0;
  var YAW_MAX = 0.92, PITCH_MAX = 0.38;
  var giroAtivo = false, giroYaw = 0, giroPitch = 0, giroBase = null;

  function iniciarGL() {
    if (gl) return true;
    try { gl = canvas.getContext('webgl', { antialias: true }); } catch (e) { gl = null; }
    if (!gl) return false;
    var vs = 'attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.,1.);}';
    var fs =
      'precision mediump float;varying vec2 v;uniform sampler2D t;' +
      'uniform float yaw;uniform float pitch;uniform float aspecto;' +
      'uniform float panoramica;' +
      'void main(){' +
      /* Raio da tela -> longitude/latitude na esfera ao redor de quem olha. */
      'float tanV=0.72;float tanH=tanV*aspecto;' +
      'float lon=yaw+atan(v.x*tanH);' +
      'float lat=pitch+atan(v.y*tanV/max(0.35,cos(atan(v.x*tanH))));' +
      /* Panorâmica 2:1: imagem inteira, faixa de longitude mais larga.
         Cartaz: mapeia só a faixa útil (sem logo no topo nem título embaixo). */
      'vec2 uv;' +
      'if(panoramica>0.5){float u=0.5+lon/3.4;float w=0.5-lat/1.9;' +
      'uv=vec2(u,mix(0.98,0.02,w));}' +
      'else{float u=0.5+lon/2.05;float w=0.5-lat/1.55;' +
      'uv=vec2(mix(0.015,0.985,u),mix(0.86,0.10,w));}' +
      'vec4 c=texture2D(t,clamp(uv,0.001,0.999));' +
      /* Vinheta nas bordas para a sala "fechar" ao redor sem emenda dura. */
      'float borda=smoothstep(1.25,0.72,abs(lon))*smoothstep(0.95,0.55,abs(lat));' +
      'gl_FragColor=vec4(c.rgb*mix(0.25,1.0,borda),1.0);}';
    function shader(tipo, fonte) {
      var s = gl.createShader(tipo);
      gl.shaderSource(s, fonte); gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    }
    var sv = shader(gl.VERTEX_SHADER, vs), sf = shader(gl.FRAGMENT_SHADER, fs);
    if (!sv || !sf) { gl = null; return false; }
    glPrograma = gl.createProgram();
    gl.attachShader(glPrograma, sv); gl.attachShader(glPrograma, sf);
    gl.linkProgram(glPrograma);
    if (!gl.getProgramParameter(glPrograma, gl.LINK_STATUS)) { gl = null; return false; }
    gl.useProgram(glPrograma);
    var buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(glPrograma, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    glUniforms = {
      yaw: gl.getUniformLocation(glPrograma, 'yaw'),
      pitch: gl.getUniformLocation(glPrograma, 'pitch'),
      aspecto: gl.getUniformLocation(glPrograma, 'aspecto'),
      panoramica: gl.getUniformLocation(glPrograma, 'panoramica')
    };
    glTextura = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, glTextura);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return true;
  }

  function carregarTextura(src) {
    if (!iniciarGL()) { dialog.classList.add('sem-webgl'); return; }
    dialog.classList.remove('sem-webgl');
    var img = new Image();
    img.onload = function () {
      if (!gl) return;
      gl.bindTexture(gl.TEXTURE_2D, glTextura);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
      desenharFoto();
    };
    img.src = src;
  }

  function desenharFoto() {
    if (!gl || modo !== 'foto' || !dialog.open) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.round(palco.clientWidth * dpr);
    var h = Math.round(palco.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w; canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
    gl.uniform1f(glUniforms.yaw, yaw + (giroAtivo ? giroYaw : 0));
    gl.uniform1f(glUniforms.pitch, pitch + (giroAtivo ? giroPitch : 0));
    gl.uniform1f(glUniforms.aspecto, w / Math.max(1, h));
    gl.uniform1f(glUniforms.panoramica, fotoPanoramica ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function limitarFoto() {
    yaw = Math.max(-YAW_MAX, Math.min(YAW_MAX, yaw));
    pitch = Math.max(-PITCH_MAX, Math.min(PITCH_MAX, pitch));
  }

  /* ---------- Vídeo: arrastar caminha pelo tour ---------- */
  var tempoAlvo = 0, vTempo = 0, buscando = false;

  function duracaoTrecho() { return Math.max(0.1, segFim - segIni); }
  function aplicarTempo() {
    tempoAlvo = Math.max(segIni, Math.min(segFim, tempoAlvo));
    if (videoPronto && !buscando &&
        Math.abs(video.currentTime - tempoAlvo) > 0.03) {
      buscando = true;
      if (video.fastSeek) video.fastSeek(tempoAlvo);
      else video.currentTime = tempoAlvo;
    }
    atualizarProgresso();
  }
  video.addEventListener('seeked', function () {
    buscando = false;
    if (modo === 'video' && video.paused &&
        Math.abs(video.currentTime - tempoAlvo) > 0.05) aplicarTempo();
  });
  function atualizarProgresso() {
    var t = modo === 'video' && !video.paused ? video.currentTime : tempoAlvo;
    var pct = Math.round(((t - segIni) / duracaoTrecho()) * 100);
    pct = Math.max(0, Math.min(100, pct));
    progressoBarra.style.width = pct + '%';
    progresso.setAttribute('aria-valuenow', String(pct));
  }
  video.addEventListener('timeupdate', function () {
    if (modo !== 'video') return;
    if (!video.paused && video.currentTime >= segFim - 0.05) {
      video.pause();
      tempoAlvo = segFim;
      rotuloPlay();
    }
    atualizarProgresso();
  });
  function rotuloPlay() {
    botaoPlay.textContent = video.paused ? '▶ Assistir ao tour' : '❚❚ Pausar';
  }
  botaoPlay.addEventListener('click', function () {
    if (!videoPronto) return;
    if (video.paused) {
      if (video.currentTime >= segFim - 0.1) {
        tempoAlvo = segIni; aplicarTempo();
      }
      var p = video.play();
      if (p && p.catch) p.catch(function () { /* reprodução recusada: fica pausado */ });
    } else {
      video.pause();
      tempoAlvo = video.currentTime;
    }
    rotuloPlay();
  });
  progresso.addEventListener('pointerdown', function (e) {
    if (modo !== 'video') return;
    var r = progresso.getBoundingClientRect();
    var pct = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    video.pause(); rotuloPlay();
    tempoAlvo = segIni + pct * duracaoTrecho();
    aplicarTempo();
  });

  /* ---------- Modos ---------- */
  function mostrarFoto() {
    modo = 'foto';
    dialog.classList.remove('modo-video');
    video.pause(); rotuloPlay();
    progresso.hidden = true;
    botaoPlay.hidden = true;
    arraste.textContent = 'Arraste para olhar ao redor';
    botaoModo.hidden = !videoPronto;
    botaoModo.textContent = '▶ ' + videoTitulo;
    botaoGiro.hidden = !(window.DeviceOrientationEvent && !giroAtivo);
    desenharFoto();
  }
  function mostrarVideo() {
    if (!videoPronto) return;
    modo = 'video';
    dialog.classList.add('modo-video');
    progresso.hidden = false;
    botaoPlay.hidden = false;
    arraste.textContent = 'Arraste para caminhar pela sala';
    botaoModo.hidden = false;
    botaoModo.textContent = 'Ver foto 360°';
    botaoGiro.hidden = true;
    rotuloPlay();
    aplicarTempo();
  }
  botaoModo.addEventListener('click', function () {
    if (modo === 'video') { usuarioEscolheuFoto = true; mostrarFoto(); }
    else { usuarioEscolheuFoto = false; mostrarVideo(); }
  });

  function prepararVideo(src) {
    /* Só baixa depois do clique na sala e se o arquivo já estiver no site. */
    if (!src || !window.fetch) return;
    carregando.hidden = false;
    fetch(src, { method: 'HEAD' }).then(function (r) {
      if (videoSrc !== src || !dialog.open) return;
      if (!r.ok) { carregando.hidden = true; return; }
      video.preload = 'auto';
      video.src = src;
      video.load();
    }).catch(function () { carregando.hidden = true; });
  }
  video.addEventListener('loadedmetadata', function () {
    if (!segFim || segFim > video.duration) segFim = video.duration;
    tempoAlvo = segIni;
    video.currentTime = segIni;
  });
  video.addEventListener('canplay', function () {
    if (videoPronto) return;
    videoPronto = true;
    carregando.hidden = true;
    tempoAlvo = Math.max(segIni, Math.min(segFim, video.currentTime || segIni));
    /* O tour é a experiência principal: entra direto, pausado no começo do
       trecho, esperando o arraste — a menos que a pessoa já tenha escolhido
       a foto 360°. */
    if (!usuarioEscolheuFoto && dialog.open) mostrarVideo();
    else if (modo === 'foto') mostrarFoto();
  });

  /* ---------- Arrastar (foto gira, vídeo caminha) ---------- */
  function inercia() {
    if (dragging || reduced || !dialog.open) return;
    if (modo === 'foto') {
      vYaw *= 0.94; vPitch *= 0.94;
      if (Math.abs(vYaw) < 0.0004 && Math.abs(vPitch) < 0.0004) return;
      yaw += vYaw; pitch += vPitch; limitarFoto(); desenharFoto();
    } else {
      vTempo *= 0.94;
      if (Math.abs(vTempo) < 0.002) return;
      tempoAlvo += vTempo; aplicarTempo();
    }
    raf = requestAnimationFrame(inercia);
  }
  function pararInercia() {
    cancelAnimationFrame(raf);
    vYaw = 0; vPitch = 0; vTempo = 0;
  }

  palco.addEventListener('pointerdown', function (e) {
    dragging = true; lastX = e.clientX; lastY = e.clientY;
    pararInercia();
    if (modo === 'video' && !video.paused) { video.pause(); rotuloPlay(); }
    palco.classList.add('arrastando');
    palco.setPointerCapture(e.pointerId);
  });
  palco.addEventListener('pointermove', function (e) {
    if (!dragging) return;
    var dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    if (modo === 'foto') {
      /* Arrastar para a esquerda vira a cabeça para a direita, como no VR. */
      vYaw = -dx * 0.0032; vPitch = dy * 0.0022;
      yaw += vYaw; pitch += vPitch; limitarFoto(); desenharFoto();
    } else {
      vTempo = (dx / Math.max(1, palco.clientWidth)) * duracaoTrecho() * 1.35;
      tempoAlvo += vTempo; aplicarTempo();
    }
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
    pararInercia();
    if (modo === 'foto') { yaw = 0; pitch = 0; desenharFoto(); }
    else botaoPlay.click();
  });

  dialog.addEventListener('keydown', function (e) {
    if (e.key === ' ' && modo === 'video' &&
        e.target === palco) { e.preventDefault(); botaoPlay.click(); return; }
    var passoFoto = 0.14, passoVideo = duracaoTrecho() * 0.06;
    if (e.key === 'ArrowLeft') {
      if (modo === 'foto') yaw += passoFoto; else tempoAlvo -= passoVideo;
    } else if (e.key === 'ArrowRight') {
      if (modo === 'foto') yaw -= passoFoto; else tempoAlvo += passoVideo;
    } else if (e.key === 'ArrowUp' && modo === 'foto') pitch += passoFoto / 2;
    else if (e.key === 'ArrowDown' && modo === 'foto') pitch -= passoFoto / 2;
    else return;
    e.preventDefault(); pararInercia();
    if (modo === 'foto') { limitarFoto(); desenharFoto(); }
    else { video.pause(); rotuloPlay(); aplicarTempo(); }
  });
  window.addEventListener('resize', function () { desenharFoto(); });

  /* ---------- Giroscópio opcional (foto 360°) ---------- */
  function aoGirarAparelho(e) {
    if (!giroAtivo || modo !== 'foto' || e.gamma === null) return;
    if (!giroBase) giroBase = { gamma: e.gamma, beta: e.beta };
    giroYaw = Math.max(-YAW_MAX, Math.min(YAW_MAX,
      -((e.gamma - giroBase.gamma) * Math.PI) / 180));
    giroPitch = Math.max(-PITCH_MAX, Math.min(PITCH_MAX,
      ((e.beta - giroBase.beta) * Math.PI) / 360));
    desenharFoto();
  }
  botaoGiro.addEventListener('click', function () {
    function ligar() {
      giroAtivo = true; giroBase = null;
      botaoGiro.hidden = true;
      window.addEventListener('deviceorientation', aoGirarAparelho);
    }
    if (window.DeviceOrientationEvent &&
        typeof DeviceOrientationEvent.requestPermission === 'function') {
      DeviceOrientationEvent.requestPermission()
        .then(function (r) { if (r === 'granted') ligar(); })
        .catch(function () { /* sem permissão: fica no arraste */ });
    } else if (window.DeviceOrientationEvent) ligar();
  });

  /* ---------- Abrir/fechar ---------- */
  function abrir(trigger) {
    ultimoFoco = trigger;
    titulo.textContent = trigger.getAttribute('data-titulo') || '';
    descricao.textContent = trigger.getAttribute('data-descricao') || '';
    var fotoSrc = trigger.getAttribute('data-foto') || '';
    fotoPanoramica = trigger.getAttribute('data-foto-panoramica') === '1';
    foto.src = fotoSrc;
    foto.alt = trigger.getAttribute('data-alt') || titulo.textContent;
    videoSrc = trigger.getAttribute('data-video') || '';
    videoTitulo = trigger.getAttribute('data-video-titulo') || 'Tour em vídeo';
    segIni = parseFloat(trigger.getAttribute('data-video-inicio')) || 0;
    segFim = parseFloat(trigger.getAttribute('data-video-fim')) || 0;
    videoPronto = false;
    usuarioEscolheuFoto = false;
    video.pause();
    video.removeAttribute('src');
    video.preload = 'none';
    video.load();
    var poster = trigger.getAttribute('data-poster');
    if (poster) video.poster = poster; else video.removeAttribute('poster');
    yaw = 0; pitch = 0; giroYaw = 0; giroPitch = 0; giroBase = null;
    pararInercia();
    carregando.hidden = true;
    dialog.showModal();
    mostrarFoto();
    carregarTextura(fotoSrc);
    fechar.focus();
    prepararVideo(videoSrc);
  }

  fechar.addEventListener('click', function () { dialog.close(); });
  dialog.addEventListener('click', function (e) {
    if (e.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', function () {
    video.pause();
    pararInercia();
    giroAtivo = false;
    window.removeEventListener('deviceorientation', aoGirarAparelho);
    if (ultimoFoco) ultimoFoco.focus();
  });

  triggers.forEach(function (trigger) {
    trigger.addEventListener('click', function () { abrir(trigger); });
  });
})();
