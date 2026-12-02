# MISSÃO 020 — Audição da Maya

**BC-PONTE-020 · Work → Roque, Gemini e Codex · 2 de dezembro de 2026 · PR #94, em homologação.**

A Mel pode tocar em **Gravar áudio**, falar, encerrar e editar a transcrição. **Usar texto na conversa** copia o rascunho para o campo de mensagem. **Descartar** apaga o rascunho. Uma ação posterior da operadora inicia a conversa. No ensaio com voz brasileira sintética, o Base preservou os valores de 680 e 700 reais e a data de 15 de outubro. Errou os nomes em dois pedidos. A aprovação da Etapa 01 continua pendente.

## Como abrir e testar

Na cópia existente do repositório no Cloud Shell profissional:

```bash
cd ~/bcesteticaavancada-alt && git switch work/maya-executiva-multimodal-foundation && git pull --ff-only && bash docs/bc-gestao/maya-executiva-lab/ouvir.sh
```

Abra no celular o endereço completo que o terminal gerar, incluindo o trecho após `#`, em até cinco minutos. Mantenha o terminal aberto. Se o navegador abrir pelo botão de prévia na porta 8080 e pedir a sessão, use o endereço completo na mesma aba. O servidor usa o banco fictício de homologação em memória. Para encerrar, use Ctrl+C no terminal.

1. Toque em **Gravar áudio**, permita o microfone e fale “Maya, quanto falta receber?”.
2. Toque em **Encerrar gravação**. Na primeira vez o aparelho prepara o modelo. Leia o que apareceu e corrija uma palavra.
3. Toque em **Usar texto na conversa** e observe a frase no campo. Grave outra vez e toque em **Descartar**. O primeiro texto deve continuar como estava. Para avaliar só a audição, termine aqui.

O script foi exercitado na porta 8080 com uma origem de prévia simulada, troca de código por sessão e seleção do Base verificadas. O teste físico com a conta e o aparelho da BC depende de Fernando ou Mel.

## Diagnóstico e implementação

O PR começou a missão em `41af0d5c`. Os jobs `ponte` e `media` da [execução 46733662891](https://github.com/bcesteticaavancada/bcesteticaavancada-alt/actions/runs/46733662891) estavam aprovados. O Chromium gravava WebM/Opus, mas o Vosk 0.0.8 tentava gerar JavaScript dinamicamente no worker. A CSP bloqueava o reconhecimento. O histórico do ensaio está na [Missão 010](README.md#missão-010--prévia-privada-do-cloud-shell). A Central profissional e o [parecer 019 do Gemini](https://docs.google.com/document/d/1IOryz3nD0ChrLdPa_QVo5TziEo9LvyCWWsw1FPTX-pQ/edit) orientaram o trabalho.

- O botão e a conversa existentes receberam seis estados, revisão de texto, cancelamento e recuperação quando a permissão, o gravador ou o motor falham. O microfone para antes da inferência. Descartar, sair ou ocultar a página durante a gravação interrompe a operação. A gravação é limitada a 58 s e a decodificação aceita até 60 s e 8 MiB.
- O navegador decodifica a mídia para PCM mono a 16 kHz. Um Web Worker carrega um único Whisper multilíngue Q8 e faz a transcrição em português. O caminho exercitado usa WASM em uma thread. WebGPU ficou opcional, fora da seleção padrão. O cancelamento termina o worker e libera o microfone.
- O instalador da homologação baixa versões fixas e verifica tamanho e SHA-256. O celular recebe os arquivos da própria origem, antes da inferência. A cada abertura o worker verifica os bytes do modelo antes do uso. IndexedDB guarda somente recursos do modelo. Cache Storage e, em sessão sem armazenamento persistente, memória são alternativas.
- No ensaio inicial o WebKit perdia acesso aos recursos entre a verificação e a inicialização do modelo seguinte. A inicialização passou a consumir os mesmos bytes verificados. A reabertura dos dois modelos passou nos dois navegadores, com zero bytes de pesos baixados novamente. Ainda ocorrem leituras locais do worker, módulos e manifesto para iniciar uma nova sessão.
- O worker tem CSP própria, com `script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self'` e `connect-src 'self'`. A política geral do site foi preservada. Nenhuma credencial de IA é usada. O lançador desabilita os provedores externos da ponte durante o teste.
- A transcrição aguarda revisão. O worker recusa silêncio e saídas identificáveis como rótulos de som ou repetição excessiva. Esses filtros não verificam se um nome, data ou valor foi ouvido corretamente.

Os arquivos de implementação são `server.mjs`, `voice-resources.mjs`, `ouvir.sh`, `voice-assets/{manifest.lock.json,prepare.py,README.md}`, `web/{app.mjs,media.mjs,index.html,style.css,voice-controls.mjs,voice-session.mjs,voice-worker.mjs,voice-quality.mjs}`. O contrato e seu esquema passaram a aceitar a origem Whisper, preservando o identificador Vosk de registros anteriores. As versões, revisões e licenças constam do [manifesto e dos avisos de distribuição](voice-assets/README.md).

## Tiny e Base com a mesma voz brasileira

As seis frases fictícias vieram de uma voz Piper pt-BR gerada localmente. A referência tem 12 itens, incluindo nomes, valores, meio de pagamento, correção, dia, horário e data. Um acerto significa que o detalhe foi preservado no texto. Não mede a precisão geral do português, e duas execuções da mesma voz em navegadores diferentes não são doze falantes. Uma primeira rodada com outra voz, eSpeak NG, teve resultados piores e revelou uma saída repetitiva. [Referências e regras de avaliação](test/voice-samples/corpus.json) · [Primeiro ensaio com eSpeak](evidencias/missao-020-benchmark-chromium-espeak-baseline.json).

| Motor e perfil de teste Linux | Modelo e bibliotecas | Primeiro preparo dos arquivos¹ | Inicialização fria² | Inferência por frase | Pico PSS³ | Itens e frases com todos os detalhes |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Chromium 158 · Pixel 7 emulado · Tiny | 66,15 MB | 1,257 s | 2,089 s | 1,924–2,738 s | 1.290 MiB | 4/12 · 1/6 |
| Chromium 158 · Pixel 7 emulado · Base | 102,21 MB | 1,002 s | 1,850 s | 4,015–5,216 s | 2.098 MiB | 10/12 · 4/6 |
| WebKit 26.5 · iPhone 13 emulado · Tiny | 66,15 MB | 2,291 s | 1,607 s | 1,841–2,539 s | 1.594 MiB | 3/12 · 1/6 |
| WebKit 26.5 · iPhone 13 emulado · Base | 102,21 MB | 1,490 s | 1,897 s | 4,030–5,047 s | 2.506 MiB | 10/12 · 4/6 |

¹ Transferência da origem local, verificação e armazenamento no navegador. O teste usa loopback em Linux. ² Tempo de inicialização do motor após preparar os arquivos. ³ Pico do navegador e processos filhos, amostrado a cada 500 ms em Linux. Os números não medem RAM ou velocidade de um celular. O conjunto Tiny contém 43.622.127 bytes de modelo e configuração, e o Base contém 79.677.901. As bibliotecas comuns somam 22.528.676 bytes.

No servidor de testes, a primeira instalação HTTPS, incluindo verificação e avisos de licença, levou 36,692 s para o Tiny e 31,353 s para o Base. A segunda instalação reutilizou os arquivos verificados. [Medição de preparo frio e repetido](evidencias/missao-020-preparo.json).

No Base, “Maya, quanto falta receber?” virou “Maia, quanto falta receber?”. O modelo preservou R$ 680 por Pix, a correção para R$ 700 e 15 de outubro. Trocou Maria Exemplo no pedido de cadastro e perdeu Ana Exemplo no pedido de pagamento. O Tiny também perdeu R$ 680 por Pix nos dois motores. O Base foi escolhido **apenas como padrão da homologação** pelos acertos adicionais. Usa aproximadamente 36,06 MB extras e apresentou pico de memória maior. O dispositivo nunca carrega ambos na mesma gravação. A engenharia pode comparar o Tiny via `MAYA_LAB_VOICE_MODEL=tiny` ao iniciar o laboratório.

[Transcrições, tempos, rede, memória e hashes no Chromium](evidencias/missao-020-benchmark-chromium.json) · [mesmas evidências no WebKit](evidencias/missao-020-benchmark-webkit.json).

## Critérios de aceite

| Nº | Critério | Resultado | Evidência |
| ---: | --- | --- | --- |
| 1 | Captura de áudio | PASS | Chromium gravou um dispositivo de áudio sintético e uma trilha de fala com MediaRecorder real. Captura física pendente. |
| 2 | Transcrição local em português | FAIL | Motor local funcional nos dois navegadores. O critério de qualidade do ensaio exigiu preservar os 12 detalhes. O Base preservou 10. |
| 3 | Inicialização sem JavaScript unsafe-eval | PASS | Ambos os modelos inicializaram com CSP restrita, zero violações observadas. |
| 4 | Zero envio externo de áudio | PASS | Inspeção do navegador e do servidor. Nenhuma saída externa ou requisição de escrita durante o fluxo. |
| 5 | Zero requisições externas durante inferência | PASS | As 24 transcrições do comparativo foram executadas com a rede do contexto desligada. Zero requisições, inclusive à própria origem, durante a inferência. |
| 6 | Falhas sem travar a interface | PASS | Permissão, interrupção, indisponibilidade de gravador e falhas injetadas de worker e de alocação. Retomada ou digitação ficaram disponíveis. OOM físico pendente. |
| 7 | Correção antes do envio | PASS | Texto editável. O botão que copia preservou o texto já digitado e não submeteu a conversa. |
| 8 | Cancelamento | PASS | Descarte durante gravação e processamento, descarte após revisão e interrupção de trilha exercitados no ambiente compatível. |
| 9 | Regressões anteriores | PASS | 72 testes originais na linha de base. No código da missão, 75 testes Node passaram, incluindo homônimos, caixa e autorização. |
| 10 | Nenhuma gravação automática em banco | PASS | Nos dois navegadores, a diferença em total_changes() do SQLite foi zero e houve zero requisições de escrita depois da abertura da sessão. |
| 11 | Custo adicional | PASS | Inferência local usando arquivos livres, sem chamada de API paga, contas de faturamento ou infraestrutura nova. Dados usados nos testes são sintéticos. |
| 12 | Compatibilidade móvel | BLOCKED | São perfis emulados. O WebKit WPE do laboratório não expõe MediaRecorder. A entrada por WAV funcionou. Faltam Android/Chrome e iPhone/Safari físicos, incluindo MP4/AAC. |
| 13 | Interface simples | PASS | No teste do fluxo, a gravação, revisão, correção e descarte ficaram dentro da conversa existente. A experiência com a Mel ainda requer o teste de uso. |

WebM/Opus e MP4 com Opus foram gravados no Chromium. O codificador AAC não estava disponível nessa compilação. O WebKit transcreveu um WAV real quando fornecido como anexo. Para testar inferência sem rede, o roteiro decodifica os WAVs em memória antes de desligar a rede, porque o Playwright/WebKit deste ambiente também bloqueia a leitura de Blob no modo offline simulado. As requisições de rede da decodificação foram contadas separadamente. Em ambos, as injeções de erro foram restritas ao teste e identificadas no relatório. [Interface no Chromium](evidencias/missao-020-interface-chromium.json) · [Interface no WebKit](evidencias/missao-020-interface-webkit.json).

## Reprodução de engenharia

Requisitos do laboratório: Node 24 ou superior com SQLite, Python 3.11 ou superior, browsers do Playwright e espaço para os pesos. Na raiz do repositório:

```bash
lab=docs/bc-gestao/maya-executiva-lab
npm ci
npx playwright install --with-deps chromium webkit
python3 "$lab/voice-assets/prepare.py" --model both
node --test "$lab/prepare.test.mjs" "$lab"/test/*.test.mjs tests/gestao/maya-conversa-cadastro.test.mjs
node "$lab/test/voice-ui.mjs" chromium "$lab/test/voice-samples/consulta.wav"
node "$lab/test/voice-ui.mjs" webkit "$lab/test/voice-samples/consulta.wav"
```

Para o comparativo completo, instale em um ambiente Python de teste `piper-tts==1.3.0` e `onnxruntime==1.32.0`. O gerador prepara uma voz pt-BR com revisão e hashes fixos. A voz sintética atua somente na produção dos arquivos de teste.

```bash
amostras=$(mktemp -d)
python3 "$lab/test/voice-samples/generate-piper.py" "$amostras/voz" "$amostras/wav" --prepare
node "$lab/test/voice-benchmark.mjs" chromium "$amostras/wav" "$amostras/chromium.json"
node "$lab/test/voice-benchmark.mjs" webkit "$amostras/wav" "$amostras/webkit.json"
```

O comparativo retorna 2 se perdeu elementos de referência e 1 para falha de infraestrutura ou rede. As duas execuções desta entrega retornaram 2. Os testes da interface retornaram 0. A revisão documental desta etapa cabe ao Gemini. A homologação termina na Etapa 01, com teste físico e aprovação de qualidade pendentes.


## Pendência isolada para o Codex

Em uma cópia de teste, pedir à geração do Base três alternativas de decodificação (`num_beams=3`) produziu as mesmas seis frases no Chromium e manteve 10/12 detalhes. Esse ajuste foi descartado. [Ensaio comparativo](evidencias/missao-020-decoding.json).

> **Após a coleta física, investigar apenas a troca de nomes fictícios.** Usar o PR #94 e reservar para esta tarefa apenas `test/voice-benchmark.mjs`, `test/voice-samples/` e uma nova evidência de avaliação. Reproduzir a falha em pelo menos duas vozes fictícias e comparar a saída bruta do Base, a latência e a rede em Chromium e WebKit. Conferir se os nomes e valores desconhecidos são preservados, sem dar ao modelo as respostas esperadas. Manter a revisão humana, o processamento local e R$ 0 de custo. Se uma alteração de decodificação se justificar, apresentar o diff isolado para o Roque antes de qualquer alteração concorrente no worker. Entregar a comparação, os erros remanescentes e PASS, FAIL ou BLOCKED por ambiente.
