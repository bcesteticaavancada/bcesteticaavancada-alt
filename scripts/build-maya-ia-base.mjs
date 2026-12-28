/* Gera a base aprovada da Maya IA (piloto) a partir do que já está no repo:
   respostas internas da gestão (67, revisadas pela Mel) + públicas (53) +
   nomes de procedimentos (sem preços). Rodar ao atualizar as respostas:
   node scripts/build-maya-ia-base.mjs */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const read = (path) => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'));
const internas = read('gestao/maya-beta/respostas-65.json').items;
const publicas = read('maya/respostas-publicas.json').items;
const procedimentos = read('assets/dados/procedimentos.json');

const byId = new Map();
for (const item of [...publicas, ...internas]) {
  byId.set(item.id, {
    id: item.id,
    question: item.question,
    triggers: item.triggers || [],
    answer: item.answer,
  });
}
const items = [...byId.values()];
/* Horário vigente aprovado pelo Fernando em 27/12/2026: segunda a sábado,
   9h às 19h, pausa das 12h às 13h. Substitui as respostas antigas
   (terça a sábado) só na base da Maya IA. */
const HORARIO = 'A BC atende de segunda a sábado, das 9h às 19h, com pausa das 12h às 13h. Os horários disponíveis para cada procedimento e profissional podem variar; para reservar, escolha a data no site e veja as opções livres. O horário só é confirmado depois que a equipe verificar a agenda e falar com você pelo WhatsApp.';
for (const item of items) {
  if (item.id === 'agendamento-horarios' || item.id === 'app-agenda-expediente') item.answer = HORARIO;
}
items.push({
  id: 'horario-funcionamento',
  question: 'Quais dias e horários a clínica abre? Como funciona o atendimento?',
  triggers: ['horario', 'horarios', 'dias', 'abre', 'funcionamento', 'atendimento', 'expediente'],
  answer: HORARIO,
});
/* Queixa -> procedimentos, validado pela Mel em 28/12/2026 (lista montada da
   página Protocolos). Regra dela: explicar o que o procedimento faz ANTES de
   citar o nome dado. */
items.push({
  id: 'simulacao-antes-depois',
  question: 'A BC tem simulação antes/depois com a minha foto?',
  triggers: ['simulacao', 'simulação', 'antes e depois', 'antes/depois', 'foto'],
  answer: 'Tem sim: na página https://www.bcesteticaavancada.com.br/simulacao/ a cliente envia uma foto com consentimento, escolhe entre limpeza de pele + peeling, skinbooster, microagulhamento, peeling, despigmentação, ultrassom microfocado, radiofrequência fracionada ou combo colágeno, e recebe uma simulação ilustrativa da evolução no dia 1, dia 3, 1 semana e 1 mês. A foto não fica guardada, cada imagem leva o selo de simulação ilustrativa e a indicação real é confirmada na avaliação com a Mel. Ofereça esse link quando a pessoa quiser imaginar o resultado.',
});
const QUEIXAS = [
  ['queixa-manchas', 'O que a BC oferece para manchas, melasma ou tom irregular da pele?',
    ['manchas', 'mancha', 'melasma', 'pigmentacao', 'tom irregular'],
    'Para manchas e tom irregular, os caminhos da BC são: estratégia direcionada às alterações de pigmentação, definida após avaliação (Despigmentação); higienização profunda associada à renovação superficial da pele (Limpeza de pele + Peeling); renovação controlada com protocolo escolhido profissionalmente (Peeling, Black Peel ou Peeling Coreano); microperfurações controladas que ativam a renovação natural da pele (Microagulhamento); e hidratação profunda com pequenas aplicações para qualidade da pele (Skinbooster Facial). A indicação depende de avaliação com a Mel.'],
  ['queixa-acne', 'O que a BC oferece para acne, oleosidade e poros?',
    ['acne', 'oleosidade', 'poros', 'cravos', 'espinhas'],
    'Para acne, oleosidade e poros, os caminhos da BC são: higienização profunda com remoção de impurezas associada à renovação superficial (Limpeza de pele + Peeling); renovação controlada com protocolo escolhido profissionalmente (Peeling ou Black Peel); e microperfurações controladas que ativam a renovação natural da pele (Microagulhamento). A indicação depende de avaliação com a Mel.'],
  ['queixa-rugas', 'O que a BC oferece para linhas de expressão e rugas?',
    ['rugas', 'linhas de expressao', 'botox', 'toxina'],
    'Para linhas de expressão, os caminhos da BC são: planejamento para suavizar temporariamente as linhas e equilibrar a dinâmica muscular, em regiões como testa, glabela e olhos (Toxina Botulínica); hidratação profunda e qualidade da pele com pequenas aplicações (Skinbooster Facial); substâncias que estimulam progressivamente a produção de colágeno (Bioestimulador de Colágeno); e combinação de técnicas voltadas ao colágeno (Combo Colágeno). A indicação depende de avaliação com a Mel.'],
  ['queixa-flacidez', 'O que a BC oferece para flacidez e firmeza do rosto?',
    ['flacidez', 'firmeza', 'rosto caido', 'contorno do rosto'],
    'Para flacidez e firmeza, os caminhos da BC são: ultrassom concentrado em profundidades específicas da pele (Ultrassom Microfocado); energia térmica para firmeza e textura (Radiofrequência Fracionada ou Criofrequência); substâncias que estimulam progressivamente a produção de colágeno (Bioestimulador de Colágeno e Combo Colágeno); e microperfurações controladas que ativam a renovação natural (Microagulhamento). A indicação depende de avaliação com a Mel.'],
  ['queixa-vico', 'O que a BC oferece para pele sem viço, ressecada ou com textura irregular?',
    ['vico', 'ressecada', 'textura', 'hidratacao da pele', 'glow'],
    'Para viço, hidratação e textura, os caminhos da BC são: hidratação profunda e qualidade global da pele com pequenas aplicações (Skinbooster Facial ou Profhilo); protocolos de revitalização e luminosidade combinados conforme avaliação (Reset Glow e Monaco Glow); higienização profunda com renovação superficial (Limpeza de pele + Peeling); e microperfurações controladas de renovação (Microagulhamento). A indicação depende de avaliação com a Mel.'],
  ['queixa-harmonizacao', 'O que a BC oferece para harmonização, volumes e proporções do rosto?',
    ['harmonizacao', 'preenchimento', 'volumes', 'proporcoes', 'labios'],
    'Para volumes, contorno e proporções, os caminhos da BC são: planejamento individualizado com ácido hialurônico em pontos definidos após avaliação anatômica (Harmonização / Preenchimento); protocolo que combina toxina e preenchimento de forma estratégica (Face Reset); e suavização das linhas de expressão equilibrando a dinâmica muscular (Toxina Botulínica). Indicação, produto, quantidade e regiões são definidos individualmente com a Mel.'],
  ['queixa-gordura', 'O que a BC oferece para gordura localizada e contorno corporal?',
    ['gordura localizada', 'contorno corporal', 'barriga', 'culote'],
    'Para gordura localizada e contorno corporal, os caminhos da BC são: protocolo de contorno com tecnologia selecionada conforme avaliação (Sculpt Cryo); aplicações localizadas de ativos escolhidos conforme objetivo e indicação (Enzimas / Intradermoterapia); e técnica manual voltada ao contorno dentro de um planejamento individualizado (Massagem Redutora / Modeladora). A indicação depende de avaliação com a Mel.'],
  ['queixa-papada', 'O que a BC oferece para papada?',
    ['papada', 'queixo duplo', 'submento'],
    'Para papada, os caminhos da BC são: cuidado da região abaixo do queixo definido após avaliação de volume, flacidez e características da pele (protocolo de Papada); ultrassom concentrado em profundidades específicas (Ultrassom Microfocado); e aplicações localizadas de ativos conforme indicação (Enzimas / Intradermoterapia). A indicação depende de avaliação com a Mel.'],
  ['queixa-inchaco', 'O que a BC oferece para inchaço, retenção e tensão corporal?',
    ['inchaco', 'retencao', 'drenagem', 'tensao', 'relaxar'],
    'Para inchaço, retenção e tensão, os caminhos da BC são: cuidado manual para inchaço, retenção e sensação de leveza (Drenagem Linfática) e técnica manual voltada à tensão corporal e à sensação de descanso (Massagem Relaxante). A escolha depende da necessidade de cada pessoa.'],
  ['queixa-vasinhos', 'O que a BC oferece para vasinhos e microvasos?',
    ['vasinhos', 'microvasos', 'varizes', 'vasos'],
    'Para vasinhos, o caminho da BC é o cuidado direcionado a pequenos vasos superficiais, conforme avaliação profissional (Microvasos). A indicação depende de avaliação com a Mel.'],
  ['queixa-estrias', 'O que a BC oferece para estrias?',
    ['estrias'],
    'Para estrias, os caminhos da BC são: técnicas escolhidas conforme tipo, cor, profundidade e localização das estrias (protocolo de Estrias); microperfurações controladas que ativam a renovação natural da pele (Microagulhamento); e energia térmica para firmeza e textura (Radiofrequência Fracionada). A indicação depende de avaliação com a Mel.'],
  ['queixa-cabelo', 'O que a BC oferece para cabelo, queda, falhas e sobrancelhas?',
    ['cabelo', 'queda de cabelo', 'capilar', 'sobrancelhas', 'falhas'],
    'Para fios e couro cabeludo, os caminhos da BC são: cuidado capilar personalizado com ativos e tecnologias após avaliação (Fort Hair), versão intensiva que pode combinar recursos adicionais e cuidados em casa (Fort Hair Plus) e protocolo para sobrancelhas com falhas ou redução de densidade (Fort Brow). A indicação depende de avaliação com a Mel.'],
  ['queixa-tatuagem', 'A BC remove tatuagem ou micropigmentação?',
    ['tatuagem', 'micropigmentacao', 'remocao a laser'],
    'Para tatuagem e micropigmentação, o caminho da BC é a tecnologia direcionada aos pigmentos, cuja resposta depende de cor, profundidade e pigmento (Remoção a Laser). A indicação depende de avaliação com a Mel.'],
];
for (const [id, question, triggers, answer] of QUEIXAS) items.push({ id, question, triggers, answer });

items.push({
  id: 'procedimentos-lista',
  question: 'Quais procedimentos a BC oferece?',
  triggers: ['procedimentos', 'tratamentos', 'o que voces fazem', 'servicos'],
  answer: 'Procedimentos da BC (valores e indicação são confirmados na avaliação): ' +
    (procedimentos.procedimentos || []).map((p) => p.nome).join('; ') + '.',
});

/* Site inteiro: extrai o texto público das páginas (protocolos, clínica,
   campanhas, contato) em trechos, para a base se alimentar sozinha do site.
   Preços são removidos dos trechos. */
const PAGINAS = [
  ['protocolos', 'protocolos/index.html', 'Tratamentos e protocolos da BC'],
  ['clinica', 'clinica/index.html', 'A clínica BC Estética Avançada'],
  ['campanhas', 'campanhas/index.html', 'Campanhas da BC'],
  ['contato', 'contato/index.html', 'Contato e endereço da BC'],
  ['equipe', 'equipe/index.html', 'Equipe da BC'],
];
const limpar = (html) => html
  .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<svg[\s\S]*?<\/svg>/gi, ' ')
  .replace(/<[^>]+>/g, '\n')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .split('\n').map((l) => l.trim()).filter((l) => l.length > 2)
  .filter((l) => !/^(Início|Tratamentos|A BC|Contato|Agendar|Menu|WhatsApp|Saiba mais|Agendar avaliação|Anterior|Próximo|Explorar.*|Falar com a BC.*|A Clínica|Nossa Equipe|Mel|Vídeos|Resultados|Protocolos|Ambiente|Valores|Agendamento|BC|×|agora|Ir para o conteúdo|Conhecer os espaços|Ver perfil de .*|.*\| BC Estética Avançada.*)$/.test(l));
for (const [slug, arquivo, titulo] of PAGINAS) {
  const url = new URL('../' + arquivo, import.meta.url);
  if (!existsSync(url)) continue;
  const linhas = limpar(readFileSync(url, 'utf8'));
  let trecho = [];
  let n = 0;
  const fechar = () => {
    const texto = trecho.join(' ').replace(/R\$\s?[\d.,]+/g, '').replace(/\s+/g, ' ').trim();
    if (texto.length >= 120) {
      n += 1;
      items.push({ id: 'site-' + slug + '-' + n, question: titulo, triggers: [], answer: texto.slice(0, 900) });
    }
    trecho = [];
  };
  for (const linha of linhas) {
    trecho.push(linha);
    if (trecho.join(' ').length >= 700) fechar();
  }
  fechar();
}

const out = {
  fonte: 'Respostas aprovadas pela Mel, queixas validadas, procedimentos e texto público do site, sem preços',
  geradoPor: 'scripts/build-maya-ia-base.mjs',
  items,
};
writeFileSync(new URL('../supabase/functions/maya-ia/base.json', import.meta.url),
  JSON.stringify(out, null, 1) + '\n');
console.log('base maya-ia:', items.length, 'itens');
