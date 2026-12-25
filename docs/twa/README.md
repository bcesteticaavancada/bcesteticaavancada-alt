# App oficial (TWA) — preparação sem D-U-N-S

Esta pasta fica em `docs/`, que o `_config.yml` exclui da publicação.
Nada aqui vai para o site. É só modelo e roteiro.

## O que já foi preparado (branch `feat/twa-preparacao`)

- `manifest.webmanifest` público com atalhos **Agendar**, **Procedimentos**
  e **Contato**. O atalho "BC Gestão" saiu do manifesto público (a URL
  `/gestao/login/` continua existindo e acessível pelo menu do site).
- `service-worker.js` na raiz + `offline.html`: cache apenas de páginas
  públicas e assets estáticos da própria origem. Agenda, agendamento/
  pré-anamnese, BC Gestão, autenticação, backup e APIs (Supabase) nunca
  são interceptados nem cacheados.
- `_config.yml` com `include: [.well-known]`, para o Jekyll/GitHub Pages
  publicar a pasta `.well-known` quando o arquivo real existir.

## O que falta: `/.well-known/assetlinks.json` (Digital Asset Links)

Sem esse arquivo válido, o TWA abre com a barra do navegador (não vira
app "de verdade"). Ele **não** foi criado ainda de propósito: o conteúdo
depende do SHA-256 do certificado de assinatura do app, que só existe
depois de gerar a chave / concluir a conta Play (D-U-N-S). Publicar um
placeholder com SHA inventado não valida nada e só gera confusão.

Quando houver a chave e o app no Play Console:

1. Pegue o SHA-256 em Play Console → Configuração → Integridade do app
   (chave de assinatura do app). Se também houver chave de upload
   separada usada em testes internos, inclua os dois fingerprints.
2. Copie `assetlinks.modelo.json` (nesta pasta) para
   **`.well-known/assetlinks.json`** na raiz do repositório, trocando
   `SUBSTITUIR_PELO_SHA256_REAL_DA_CHAVE_DE_ASSINATURA_DO_PLAY` pelo
   fingerprint real (formato `AA:BB:CC:...`, 32 bytes em hex).
3. Confirme o `package_name` final. O modelo usa
   `br.com.bcesteticaavancada.app` (proposto, ainda não confirmado).
4. Publique (merge aprovado) e confira:
   `https://www.bcesteticaavancada.com.br/.well-known/assetlinks.json`
   precisa responder 200 com o JSON, sem redirecionamento.
5. Valide com a ferramenta do Google (Statement List Tester) antes de
   enviar o AAB para revisão.

Nenhuma chave foi gerada nesta preparação, e nada foi publicado.
