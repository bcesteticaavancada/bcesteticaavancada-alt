# Maya IA — piloto interno na BC Gestão (fase 1, 27/12/2026)

Proposta: `bc-maya-ia-simulacao-proposta-2026-12-27.md`. Piloto **grátis** aprovado
pelo Fernando; o Acesso Ampliado à IA do Workspace não é necessário nem foi pago.

## O que é

- Só dentro da BC Gestão, só equipe logada. Site/app/clientes não mudam.
- Nasce **desligado em duas travas**: flag `MAYA_IA_PILOTO=false` em
  `gestao/maya-ia-config.js` (painel nem chama a função) e secret
  `MAYA_IA_ENABLED` ausente/`false` na Edge Function (responde 503).
- Com as duas ligadas: perguntas livres vão à função `maya-ia`, que busca trechos
  na base aprovada (respostas da Mel + nomes de procedimentos, sem preços —
  `supabase/functions/maya-ia/base.json`, gerada por `scripts/build-maya-ia-base.mjs`)
  e chama o Gemini Flash-Lite com guardas. Sem trecho na base, admite e sugere a
  Mel sem gastar chamada. Preço e dado pessoal são barrados no código.
- Ações de clientes/agenda continuam no fluxo com confirmação (#112/#116),
  intocadas e separadas da conversa IA. Falha da IA cai nas respostas aprovadas.
- Limites: pergunta até 500 caracteres, histórico de 6 trocas, 30 perguntas/hora
  por pessoa, teto diário `MAYA_IA_DAILY_CAP` (padrão 300; contadores em memória
  da função, zeram em reinício — suficiente para o piloto gratuito de 500/dia).

## Como ligar (depois de merge + deploy aprovados)

1. Fernando cria a chave gratuita: entrar em **aistudio.google.com** com a conta
   da BC → **Get API key** → **Create API key** → copiar a chave.
2. Fernando cola no Supabase: painel do projeto → **Edge Functions → Secrets**
   (ou Project Settings → Edge Functions) → adicionar `GEMINI_API_KEY` com a
   chave e `MAYA_IA_ENABLED` = `true`. A chave nunca vai para o chat nem para o site.
3. Muse faz o deploy da função `maya-ia` e liga a flag do painel num PR
   aprovado; Fernando testa logado na gestão com perguntas fictícias.

Para desligar: `MAYA_IA_ENABLED=false` nos secrets (efeito imediato) e/ou flag
do painel de volta para `false`.

## Cuidados do piloto gratuito

- O nível gratuito do Gemini pode usar o conteúdo para melhorar produtos do
  Google: **só perguntas internas/fictícias, nunca dado de cliente** (a função
  também barra CPF/telefone/e-mail no código).
- Produção com clientes exige a API paga (pré-pago mínimo de US$ 5) — decisão
  separada do Fernando, fase 2 da proposta.
