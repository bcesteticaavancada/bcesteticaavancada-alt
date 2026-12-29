/* Maya IA — piloto interno na BC Gestão (fase 1 da proposta de 27/12/2026).
   Desligada por padrão: sem MAYA_IA_ENABLED=true e sem GEMINI_API_KEY (secret
   do servidor), responde 503 e o painel segue com o comportamento atual.
   RAG simples sobre a base aprovada (base.json, gerada das respostas da Mel);
   sem trecho na base, admite e sugere a Mel sem chamar o provedor. */

export const LIMITS = {
  maxQuestion: 500,
  maxHistory: 10,
  maxHistoryItem: 500,
  maxTrechos: 4,
  perUserPerHour: 30,
  dailyCap: 300,
};

const normalize = (value) => String(value || '')
  .toLocaleLowerCase('pt-BR')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9 ]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const STOP = new Set(['para', 'como', 'qual', 'quais', 'isso', 'essa', 'esse', 'voce', 'voces', 'sobre', 'depois', 'antes', 'muito', 'tambem', 'pode', 'posso', 'quero', 'saber', 'fazer', 'fica', 'tem', 'uma', 'uns', 'das', 'dos', 'que', 'com', 'sem', 'por', 'pra', 'aqui', 'ainda', 'quando', 'onde', 'quem']);

export function retrieve(base, query, max = LIMITS.maxTrechos) {
  const q = normalize(query);
  const words = [...new Set(q.split(' ').filter((w) => w.length >= 4 && !STOP.has(w)))];
  if (!words.length) return [];
  const scored = [];
  for (const item of base) {
    let score = 0;
    for (const trigger of item.triggers || []) {
      const t = normalize(trigger);
      if (t.length >= 4 && q.includes(t)) score += 3 + Math.min(3, t.split(' ').length);
    }
    const question = normalize(item.question);
    const answer = normalize(item.answer);
    for (const word of words) {
      if (question.includes(word)) score += 2;
      else if (answer.includes(word)) score += 1;
    }
    if (score >= 3) scored.push({ item, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, max).map((s) => s.item);
}

export function buildPrompt({ pergunta, historico, trechos, internet = false, fontes = [] }) {
  const base = trechos.map((t, i) => `[${i + 1}] ${t.question}\n${t.answer}`).join('\n\n');
  const conversa = (historico || [])
    .map((h) => (h.de === 'maya' ? 'Maya: ' : 'Equipe: ') + h.texto).join('\n');
  return [
    'Você é a Maya, assistente da BC Estética Avançada. Converse como uma pessoa de verdade da equipe: acolhedora, natural, sem frases de robô, sem repetir a pergunta e sem começar toda resposta do mesmo jeito. Pode fazer uma pergunta curta de volta quando ajudar a entender o que a pessoa quer.',
    'Regras invioláveis:',
    internet
      ? '- Sua resposta vem da internet: use os resultados da pesquisa abaixo como fonte principal da informação geral, cite as fontes no fim e deixe claro o que é informação geral, não da BC. Os trechos aprovados são a verdade sobre a BC e têm prioridade em qualquer conflito: fato sobre a BC (horário, procedimento oferecido, regra da clínica) só sai dos trechos; se não estiver neles, diga que confirma com a Mel. Nunca invente fato da BC a partir da internet.'
      : '- Responda SOMENTE com base nos trechos aprovados abaixo. Se a resposta não estiver neles, diga que não tem essa informação aprovada e sugira falar com a Mel. Nunca complete com conhecimento próprio.',
    '- Nunca informe nem estime preço, valor ou parcelamento: encaminhe para a página de Valores e o WhatsApp da clínica.',
    '- Nunca faça diagnóstico, indicação clínica individual nem promessa de resultado. Nesses casos, oriente avaliação com a Mel.',
    '- Ao falar de um procedimento, explique primeiro o que ele faz, em linguagem simples, e só depois cite o nome dado a ele, entre parênteses. Nunca comece pelo nome comercial.',
    '- Ao listar procedimentos para uma queixa, inclua só os que os trechos relacionam àquela queixa; nunca despeje a lista geral de procedimentos nem inclua itens sem relação (ex.: massagem ou microvasos para manchas no rosto). Se os trechos não relacionarem nenhum, diga que a indicação depende de avaliação com a Mel.',
    '- Nunca peça dado pessoal de cliente (nome completo, CPF, telefone, e-mail, foto ou informação de saúde).',
    '- Português do Brasil, conversa natural e direta, no máximo 150 palavras. Termine oferecendo o próximo passo quando fizer sentido (avaliação, agenda ou falar com a Mel), sem forçar.',
    '',
    'Trechos aprovados:',
    base || '(nenhum trecho da base para esta pergunta)',
    fontes.length ? '\nResultados da pesquisa na internet (cite as fontes no fim da resposta):\n' + fontes.map((f, i) => '[' + (i + 1) + '] ' + f.titulo + ' — ' + f.url + '\n' + f.resumo).join('\n\n') : '',
    conversa ? '\nConversa até aqui:\n' + conversa : '',
    '\nPergunta da equipe: ' + pergunta,
  ].join('\n');
}

const PRICE_INTENT = /\b(preco|valor|valores|custa|custo|parcel|desconto|promocao)\b/;
const SENSITIVE = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b|[^\s@]+@[^\s@]+\.[^\s@]+/;
const PRICE_OUT = /R\$\s?\d/;

export function createHandler({ enabled, apiKey, identify, provider, base, search = false, searcher = null, publicEnabled = false, clock = () => new Date(), limits = LIMITS }) {
  const perUser = new Map();
  const searchCache = new Map();
  let day = '';
  let dayCount = 0;

  const ALLOWED_ORIGINS = new Set([
    'https://www.bcesteticaavancada.com.br',
    'https://bcesteticaavancada.com.br',
    'https://bcesteticaavancada.github.io',
  ]);
  return async function handle(req) {
    const origin = req.headers.get('origin');
    const headers = {
      'Cache-Control': 'no-store', 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': origin && ALLOWED_ORIGINS.has(origin) ? origin : 'https://www.bcesteticaavancada.com.br',
      'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Vary': 'Origin',
    };
    const reply = (status, data) => new Response(JSON.stringify(data), { status, headers });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (!enabled || !apiKey) return reply(503, { error: 'maya_ia_desligada' });
    if (req.method !== 'POST') return reply(405, { error: 'metodo' });
    let body;
    try { body = await req.json(); } catch { return reply(400, { error: 'pedido' }); }
    let profile;
    if (publicEnabled && body?.publico === true) {
      const ip = (req.headers.get('x-forwarded-for') || 'sem-ip').split(',')[0].trim().slice(0, 64);
      profile = { id: 'publico:' + ip, active: true, role: 'publico' };
    } else {
      const bearer = req.headers.get('authorization') || '';
      if (!/^Bearer [^\s]{1,8192}$/.test(bearer)) return reply(401, { error: 'sessao' });
      try { profile = await identify(bearer); } catch { return reply(503, { error: 'autenticacao_indisponivel' }); }
      if (!profile?.active || !['admin', 'colaborador', 'admin_criacao'].includes(profile.role)) {
        return reply(403, { error: 'perfil' });
      }
    }
    const pergunta = String(body?.pergunta || '').trim();
    if (!pergunta || pergunta.length > limits.maxQuestion) return reply(400, { error: 'pergunta' });
    const historico = (Array.isArray(body?.historico) ? body.historico : [])
      .filter((h) => h && ['maya', 'equipe'].includes(h.de) && typeof h.texto === 'string')
      .slice(-limits.maxHistory)
      .map((h) => ({ de: h.de, texto: h.texto.slice(0, limits.maxHistoryItem) }));

    if (SENSITIVE.test(pergunta) || pergunta.replace(/\D/g, '').length >= 10) {
      return reply(200, {
        resposta: profile.role === 'publico' ? 'Por segurança, não envie dados pessoais ou de saúde por este chat. Para agendar, use o formulário do site ou fale com a equipe pelo WhatsApp.' : 'No piloto eu não recebo dado pessoal de cliente. Para mexer em cadastro, use os atalhos de ação aqui do painel, que gravam com confirmação.',
        fonte: 'guarda', transferir: false,
      });
    }
    if (PRICE_INTENT.test(normalize(pergunta))) {
      return reply(200, {
        resposta: 'Valores eu não informo por aqui: confira a página de Valores do site ou confirme com a Mel antes de passar qualquer número.',
        fonte: 'guarda', transferir: true,
      });
    }
    const trechos = retrieve(base, pergunta, limits.maxTrechos);
    if (!trechos.length && !search && !searcher) {
      return reply(200, {
        resposta: 'Não tenho uma resposta aprovada para isso na minha base. Melhor falar com a Mel — ela confirma e, se aprovar, entra na minha base.',
        fonte: 'sem-base', transferir: true,
      });
    }

    const now = clock();
    const today = now.toISOString().slice(0, 10);
    if (today !== day) { day = today; dayCount = 0; }
    const hourKey = profile.id + ':' + now.toISOString().slice(0, 13);
    if ((perUser.get(hourKey) || 0) >= limits.perUserPerHour || dayCount >= limits.dailyCap) {
      return reply(200, {
        resposta: 'Estou com muitas perguntas agora. Tente de novo em instantes ou fale com a equipe pelo WhatsApp.',
        fonte: 'limite', transferir: true,
      });
    }
    perUser.set(hourKey, (perUser.get(hourKey) || 0) + 1);
    dayCount += 1;

    let fontes = [];
    const conversaFiada = /^(oi|ola|olá|bom dia|boa tarde|boa noite|obrigad|valeu|tchau|sim|nao|não|ok|beleza)[!. ]*$/i.test(pergunta.trim());
    if (searcher && !conversaFiada) {
      const chave = pergunta.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
      const cached = searchCache.get(chave);
      if (cached && now.getTime() - cached.at < 6 * 60 * 60 * 1000) fontes = cached.fontes;
      else {
        try { fontes = await searcher(pergunta); } catch { fontes = []; }
        if (fontes.length) {
          if (searchCache.size >= 200) searchCache.clear();
          searchCache.set(chave, { at: now.getTime(), fontes });
        }
      }
      if (!fontes.length && !trechos.length) {
        return reply(200, {
          resposta: 'Não tenho uma resposta aprovada para isso na minha base e a pesquisa não trouxe nada confiável agora. Melhor falar com a Mel.',
          fonte: 'sem-base', transferir: true,
        });
      }
    }
    let texto;
    try {
      texto = await provider(buildPrompt({ pergunta, historico, trechos, internet: search || fontes.length > 0, fontes }), { search });
    } catch {
      return reply(200, {
        resposta: 'Minha IA está indisponível agora. Fale com a equipe pelo WhatsApp ou tente de novo em instantes.',
        fonte: 'erro-provedor', transferir: true,
      });
    }
    texto = String(texto || '').trim().slice(0, 1200);
    if (!texto || PRICE_OUT.test(texto)) {
      return reply(200, {
        resposta: 'Não consegui responder com segurança a partir da base aprovada. Melhor confirmar com a Mel.',
        fonte: 'filtro-saida', transferir: true,
      });
    }
    return reply(200, { resposta: texto, fonte: 'ia', transferir: false, trechos: trechos.map((t) => t.id) });
  };
}
