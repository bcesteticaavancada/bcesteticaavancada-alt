/* Gera a base aprovada da Maya IA (piloto) a partir do que já está no repo:
   respostas internas da gestão (67, revisadas pela Mel) + públicas (53) +
   nomes de procedimentos (sem preços). Rodar ao atualizar as respostas:
   node scripts/build-maya-ia-base.mjs */
import { readFileSync, writeFileSync } from 'node:fs';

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
items.push({
  id: 'procedimentos-lista',
  question: 'Quais procedimentos a BC oferece?',
  triggers: ['procedimentos', 'tratamentos', 'o que voces fazem', 'servicos'],
  answer: 'Procedimentos da BC (valores e indicação são confirmados na avaliação): ' +
    (procedimentos.procedimentos || []).map((p) => p.nome).join('; ') + '.',
});

const out = {
  fonte: 'Respostas aprovadas pela Mel (gestão + públicas) e nomes de procedimentos, sem preços',
  geradoPor: 'scripts/build-maya-ia-base.mjs',
  items,
};
writeFileSync(new URL('../supabase/functions/maya-ia/base.json', import.meta.url),
  JSON.stringify(out, null, 1) + '\n');
console.log('base maya-ia:', items.length, 'itens');
