// Simulação antes/depois da Maya: foto só com consentimento, nada é guardado.
// Nasce desligada: exige MAYA_SIM_ENABLED=true + credenciais do provedor de imagem.
export const SELO = 'Simulação ilustrativa — o resultado real varia e é confirmado na avaliação com a Mel.';

const PRESERVAR = 'Edit this exact photo of the same person. Preserve identity, face shape, features, skin tone, hair, clothing, pose, background and lighting exactly. Photorealistic, subtle and natural, no beauty filter, no makeup change, no slimming, no text, no watermark. ';

export const PROCEDIMENTOS = {
  'limpeza-pele': {
    nome: 'Higienização profunda com renovação superficial (Limpeza de pele + Peeling)',
    fases: [
      ['dia1', 'Dia 1', 'Logo após: pele limpa, leve vermelhidão passageira é comum.', 'Show the skin freshly cleansed with very slight temporary pinkness on the cheeks and nose, pores looking clean.'],
      ['dia3', 'Dia 3', 'A vermelhidão cede e a pele começa a ficar mais uniforme.', 'Show calm skin with even tone, clean pores and a healthy natural glow.'],
      ['semana1', '1 semana', 'Textura mais lisa e viço aparecendo.', 'Show smoother skin texture, refined pores and fresh natural radiance.'],
      ['mes1', '1 mês', 'Pele mais uniforme e luminosa com a rotina de cuidados.', 'Show clear, even-toned, luminous healthy skin, still completely natural.'],
    ],
  },
  skinbooster: {
    nome: 'Hidratação profunda com pequenas aplicações (Skinbooster Facial)',
    fases: [
      ['dia1', 'Dia 1', 'Pequenos pontinhos e leve inchaço podem aparecer no início.', 'Show very subtle tiny application points and slight puffiness on the cheeks, skin looking hydrated.'],
      ['dia3', 'Dia 3', 'Os pontinhos somem e a hidratação aparece.', 'Show plump, deeply hydrated skin with soft natural sheen, no marks.'],
      ['semana1', '1 semana', 'Viço e maciez mais evidentes.', 'Show dewy, supple skin with improved elasticity and glow.'],
      ['mes1', '1 mês', 'Qualidade da pele renovada, com viço duradouro.', 'Show radiant, firm-looking, well-hydrated skin with even texture.'],
    ],
  },
  microagulhamento: {
    nome: 'Microperfurações que ativam a renovação natural (Microagulhamento)',
    fases: [
      ['dia1', 'Dia 1', 'Vermelhidão e sensibilidade são esperadas no primeiro dia.', 'Show noticeable but natural facial redness like a mild sunburn, skin slightly sensitive.'],
      ['dia3', 'Dia 3', 'A vermelhidão diminui e pode haver leve descamação.', 'Show fading pinkness with very light flaking, skin recovering.'],
      ['semana1', '1 semana', 'Pele renovada, textura começando a melhorar.', 'Show renewed skin, smoother texture and healthy glow.'],
      ['mes1', '1 mês', 'Estímulo de colágeno: textura e firmeza melhores.', 'Show firmer-looking skin with refined texture, softened fine lines and even tone.'],
    ],
  },
  peeling: {
    nome: 'Renovação controlada por protocolo profissional (Peeling)',
    fases: [
      ['dia1', 'Dia 1', 'Pele sensível, com leve vermelhidão e sensação de repuxamento.', 'Show slightly pink, taut-looking skin right after a professional peel.'],
      ['dia3', 'Dia 3', 'Descamação leve pode acontecer nesta fase.', 'Show light peeling/flaking on cheeks and around the nose, pinkness fading.'],
      ['semana1', '1 semana', 'Pele nova aparecendo, tom mais uniforme.', 'Show fresh new skin with more even tone and soft glow, no flaking.'],
      ['mes1', '1 mês', 'Manchas suavizadas e luminosidade renovada.', 'Show brighter, even-toned skin with softened pigmentation and natural radiance.'],
    ],
  },
  despigmentacao: {
    nome: 'Estratégia focada em pigmentação para uniformizar o tom (Despigmentação)',
    fases: [
      ['dia1', 'Dia 1', 'Leve vermelhidão e sensibilidade podem aparecer no início.', 'Show slight pinkness on pigmented areas, skin looking treated and calm.'],
      ['dia3', 'Dia 3', 'As manchas podem parecer mais escuras antes de clarear; é uma fase comum.', 'Show pigmented spots looking slightly darker and dry, beginning to flake very lightly.'],
      ['semana1', '1 semana', 'Descamação leve e tom começando a uniformizar.', 'Show fading pigmentation, more even skin tone and soft glow.'],
      ['mes1', '1 mês', 'Tom mais uniforme e manchas suavizadas com a rotina indicada.', 'Show clearly more even-toned skin with softened dark spots, natural and luminous.'],
    ],
  },
  'ultrassom-microfocado': {
    nome: 'Energia focada nas camadas profundas para firmeza (Ultrassom Microfocado)',
    fases: [
      ['dia1', 'Dia 1', 'Leve inchaço ou sensibilidade podem aparecer logo após.', 'Show very slight puffiness along the jawline and cheeks, skin otherwise natural.'],
      ['dia3', 'Dia 3', 'O inchaço cede e a pele volta ao normal.', 'Show calm skin with a subtly more defined jawline.'],
      ['semana1', '1 semana', 'Firmeza inicial começando a aparecer.', 'Show slightly firmer-looking cheeks and jawline, natural contour.'],
      ['mes1', '1 mês', 'Estímulo de colágeno em andamento: contorno mais definido.', 'Show firmer, lifted-looking facial contour with defined jawline, still completely natural.'],
    ],
  },
  'radiofrequencia-fracionada': {
    nome: 'Calor fracionado que estimula colágeno e textura (Radiofrequência Fracionada)',
    fases: [
      ['dia1', 'Dia 1', 'Vermelhidão e marquinhas da aplicação são esperadas no primeiro dia.', 'Show natural facial redness with a subtle dotted pattern on cheeks, like after fractional treatment.'],
      ['dia3', 'Dia 3', 'A vermelhidão diminui e a pele pode descamar de leve.', 'Show fading pinkness with light dryness and tiny crusts resolving.'],
      ['semana1', '1 semana', 'Textura renovada e viço aparecendo.', 'Show renewed smoother texture, refined pores and healthy glow.'],
      ['mes1', '1 mês', 'Colágeno estimulado: textura e firmeza melhores.', 'Show firmer-looking skin with refined texture, softened fine lines and even tone.'],
    ],
  },
  'combo-colageno': {
    nome: 'Combinação de estímulos para qualidade e firmeza da pele (Combo Colágeno)',
    fases: [
      ['dia1', 'Dia 1', 'Leve vermelhidão e sensibilidade são comuns no início.', 'Show slight pinkness and hydrated, freshly treated skin.'],
      ['dia3', 'Dia 3', 'A pele acalma e a hidratação aparece.', 'Show calm, plump, well-hydrated skin with soft sheen.'],
      ['semana1', '1 semana', 'Viço, maciez e textura mais uniformes.', 'Show dewy skin with smoother texture and improved elasticity.'],
      ['mes1', '1 mês', 'Qualidade da pele renovada, com firmeza e luminosidade.', 'Show radiant, firm-looking skin with even tone and refined texture.'],
    ],
  },
};

const ORIGENS = new Set([
  'https://www.bcesteticaavancada.com.br',
  'https://bcesteticaavancada.com.br',
  'https://bcesteticaavancada.github.io',
]);

export function createHandler({ enabled, editor, limits = {} }) {
  const perIpPerDay = limits.perIpPerDay ?? 2;
  const dailyCap = limits.dailyCap ?? 20;
  const maxFotoBase64 = limits.maxFotoBase64 ?? 900000;
  const counts = new Map();
  let day = '';
  let total = 0;

  const cors = (req) => {
    const origin = req.headers.get('origin') || '';
    return ORIGENS.has(origin) ? {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'content-type',
      vary: 'Origin',
    } : {};
  };
  const json = (req, status, body) => new Response(JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json', ...cors(req) },
  });

  return async (req) => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
    if (req.method !== 'POST') return json(req, 405, { erro: 'metodo' });
    if (!enabled || !editor) {
      return json(req, 503, { erro: 'desligada', mensagem: 'A simulação está em teste e ainda não foi liberada. Fale com a equipe pelo WhatsApp.' });
    }
    let body;
    try { body = await req.json(); } catch { return json(req, 400, { erro: 'corpo' }); }
    const proc = PROCEDIMENTOS[String(body?.procedimento || '')];
    if (!proc) return json(req, 400, { erro: 'procedimento', mensagem: 'Escolha um procedimento da lista.' });
    if (body?.consentimento !== true || body?.maiorIdade !== true) {
      return json(req, 400, { erro: 'consentimento', mensagem: 'Para simular, confirme o consentimento e que a foto é de uma pessoa maior de idade.' });
    }
    const foto = String(body?.fotoBase64 || '');
    const mime = String(body?.mime || 'image/jpeg');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime) || foto.length < 1000 || foto.length > maxFotoBase64 || !/^[A-Za-z0-9+/=]+$/.test(foto)) {
      return json(req, 400, { erro: 'foto', mensagem: 'Envie uma foto válida (JPG, PNG ou WebP).' });
    }
    const hoje = new Date().toISOString().slice(0, 10);
    if (hoje !== day) { day = hoje; total = 0; counts.clear(); }
    const ip = (req.headers.get('x-forwarded-for') || 'sem-ip').split(',')[0].trim().slice(0, 64);
    if ((counts.get(ip) || 0) >= perIpPerDay) {
      return json(req, 429, { erro: 'limite', mensagem: 'Você já fez suas simulações de hoje. Volta amanhã ou fala com a Mel pelo WhatsApp.' });
    }
    if (total >= dailyCap) {
      return json(req, 429, { erro: 'limite-dia', mensagem: 'As simulações de hoje esgotaram. Volta amanhã ou fala com a Mel pelo WhatsApp.' });
    }
    counts.set(ip, (counts.get(ip) || 0) + 1);
    total += 1;
    try {
      const fases = await Promise.all(proc.fases.map(async ([id, rotulo, texto, prompt]) => ({
        id, rotulo, texto,
        imagemBase64: await editor(PRESERVAR + prompt, foto, mime),
      })));
      if (fases.some((f) => !f.imagemBase64)) throw Error('sem-imagem');
      return json(req, 200, { procedimento: proc.nome, selo: SELO, fases });
    } catch (e) {
      console.error('maya-simulacao', String(e?.message || e).slice(0, 200));
      return json(req, 502, { erro: 'provedor', mensagem: 'Não consegui gerar a simulação agora. Tente de novo em instantes ou fale com a equipe.' });
    }
  };
}
