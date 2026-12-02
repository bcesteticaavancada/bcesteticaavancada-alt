# Maya Executiva — fundação multimodal (rascunho)

[Missão 020 — testar o microfone da Maya e conferir os resultados em português](MISSAO-020.md).

[Missão 016 — ponte, critérios de aceite e diagnóstico protegido da OpenAI](./MISSAO-016.md)

Branch derivada do PR #93. Sem integração produtiva. O módulo prepare é somente um contrato de revisão sintético, não um mecanismo de autorização real. O campo clientVerified é um fixture e nunca deve ser confiado quando enviado pelo navegador.
## Próximas etapas
- Texto, áudio, foto e PDF: adaptadores de extração substituíveis, desligados por padrão. OCR local primeiro; avaliar provedores e LGPD antes de qualquer envio de dados pessoais. Conteúdo extraído é dado não confiável, nunca instrução.
- Reutilizar createClientV2, busca e duplicidade em clientes-panel.js; uploadClientFile e bc_client_document_feed em client-documents-panel.js. Confirmar contratos, RLS e vínculo ao atendimento antes de integrar. Preservar original e hash, classificar e revisar; não publicar automaticamente na área da cliente.
- Pagamentos: reconciliar PR #91 e APIs oficiais; centavos inteiros, data, cliente e vínculo confirmados; comprovante não prova liquidação. Não conceder pontos automaticamente.
- Backend: perfil ativo verificado no servidor, autorização por ação e objeto, confirmação vinculada ao hash do payload, expiração, idempotência transacional, auditoria mínima, sem SQL livre. Perfil criação não acessa financeiro.
- Arquivos privados: verificar assinatura MIME, tamanho, malware, hash, quarentena, retenção, acesso por cliente e profissional, URLs temporárias. Separar armazenamento interno de liberação à cliente.
- Testar exclusivamente fixtures fictícios, duplicidade, homônimos, documento ilegível, injeção em imagem, sessão revogada, falha parcial, acesso cruzado, Android e WebKit. Nenhuma chave ou dado real.
## Teste
node --test docs/bc-gestao/maya-executiva-lab/prepare.test.mjs
O protótipo inicial passou em nove verificações isoladas em JavaScript.

## Missão 006 — piloto integrado

A Maya usa o parser de centavos do #91 e o handler de caixa do #93. A revisão, o perfil ativo, os movimentos confirmados e o arquivo original compartilham o SQLite privado do laboratório. O caixa soma recebimentos e desconta despesas liquidadas até a data da clínica. A competência do atendimento e a data do recebimento são independentes.

O roteiro em `test/missao-006.mjs` gera um banco descartável e abre uma segunda conexão somente para leitura. O Chromium percorre a interface com um PDF fictício. O teste compara as respostas HTTP com os registros gravados, repete confirmações em paralelo e avança o relógio do laboratório para verificar o limite de 300 segundos. O job de homologação executa esse roteiro com loopback como única interface de rede.

[Matriz executada e evidências sintéticas](evidencias/missao-006.json)

## Missão 010 — prévia privada do Cloud Shell

No terminal da conta BC, a partir do repositório com os motores já preparados, execute este bloco. A atualização da branch é somente por avanço direto e reutiliza a pasta local `.assets`.

```bash
(
  set -e
  cd "$(git rev-parse --show-toplevel 2>/dev/null || printf '%s' "$HOME/bcesteticaavancada-alt")"
  b=work/maya-executiva-multimodal-foundation
  git switch "$b"
  git pull --ff-only origin "$b"
  MAYA_LAB_PREVIEW_ORIGIN="https://8080-${WEB_HOST:?Use o Google Cloud Shell da BC}" \
    node docs/bc-gestao/maya-executiva-lab/server.mjs
)
```

Abra em uma nova aba do celular, na mesma conta Google, o endereço completo impresso pelo terminal, incluindo o trecho após `#`. O código é de uso único e vale cinco minutos. Mantenha o terminal aberto durante a demonstração. Ctrl+C encerra o laboratório e descarta o banco fictício em memória.

O listener usa `127.0.0.1:8080` neste modo. A API compara a origem do navegador com o único endereço configurado. O proxy pode manter o Host público ou usar a autoridade do listener. Cabeçalhos de encaminhamento não concedem acesso. Com a variável ausente, continua valendo o acesso direto em loopback e porta automática.

### Evidências de 28/11/2026

Execução com Node 26.13.0, Chromium 158.0.8127.0 em perfil Pixel 7, proxy TLS de teste e rede limitada a loopback.

| Verificação | Resultado observado |
| --- | --- |
| Antes da correção, commit `830718d` | **Fail** para a origem HTTPS. A troca do código devolveu 403 com Host preservado e reescrito. Acesso direto em loopback devolveu 200. |
| Origem e sessão | **Pass**. Cinco testes específicos passaram. Origem autorizada devolveu 200. Outro Host ou Origin, inclusive com cabeçalhos de encaminhamento, devolveu 403. Reuso do código e expiração aos 300 s devolveram 401. Logout e limite de 45 min encerraram a sessão. |
| Navegador móvel emulado | **Pass**. O CLI iniciou na porta 8080. A Maya retirou o fragmento da barra de endereço. O proxy não recebeu o código na URL ou no Referer. O cookie HTTPS, HttpOnly e SameSite=Strict conservou a sessão após recarregar. |
| Cadastro e financeiro | **Pass**. A operadora simulada revisou R$ 600,00, voltou e corrigiu para R$ 680,00. O caixa exibiu zero antes da confirmação. A ficha mostrou uma única entrada, R$ 900,00 contratados, R$ 680,00 recebidos e R$ 220,00 a receber. |
| Motores locais | **Pass** para leitura PDF.js, geração PDF-lib, OCR português e entrega do módulo Vosk e do modelo português com SHA-256 conferido. Zero requisições externas do aplicativo. |
| Reconhecimento automático de voz | **Fail** no ensaio adicional com áudio sintético. O Vosk 0.0.8 tentou gerar JavaScript dinamicamente no worker. A CSP bloqueou a inicialização e a interface ofereceu a transcrição manual. O mesmo bloqueio ocorreu no código anterior em loopback. |
| Regressões | **Pass** nos seis testes existentes selecionados de cadastro, sessão, RBAC, confirmação, idempotência e recebimento. Os 52 testes anteriores foram preservados. |
| Prévia Google da conta BC e celular físico da Mel | **Pendente**. O acesso a `shell.cloud.google.com` por este ambiente devolveu HTTP 403 antes da abertura de um terminal. |

Testes reproduzíveis em `test/cloud-preview.test.mjs` e `test/cloud-preview-browser.mjs`. O teste de navegador requer Playwright, Chromium, OpenSSL e os motores já preparados com voz.
