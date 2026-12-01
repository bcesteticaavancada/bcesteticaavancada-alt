# BC-PONTE-016 · Ponte da Maya em homologação

A Mel pode escrever “Maya, cadastra uma cliente para mim”, “Maya, lança esse pagamento” ou “Maya, quanto falta receber?” no campo que já usa no laboratório. A Maya pergunta o dado que falta e mostra um cartão com **Confirmar** e **Corrigir**. O recebimento exige que a operadora confira a entrada. A ficha abre depois da confirmação. O saldo a receber usa atendimentos e recebimentos confirmados da base fictícia da sessão autorizada.

**Situação em 1 de dezembro de 2026.** O teste percorreu o cadastro, um recebimento de R$ 680 via Pix em 15/10/2026 e a consulta de R$ 220 a receber sobre R$ 900 contratados. A geração de OpenAI e Gemini foi exercitada com transportes simulados. O site público e o Supabase de produção estão fora desta entrega.

## Aceite

| Item | Estado | Evidência reproduzível |
| --- | --- | --- |
| 1. OpenAI independente | PASS | A requisição simulada usa Responses e o esquema JSON com a chave Gemini ausente. |
| 2. Local offline | PASS | Motor local funciona com saída externa bloqueada. O Chromium contou zero conexões externas. |
| 3. Falhas isoladas | PASS | Testes de 401, 403, 429, 503, timeout de leitura, recuperação do circuito, Gemini sozinho e modo duplo degradado. |
| 4. Autorização | PASS | A API confere a sessão, origem e perfil. Alterar papel, modelo ou autorização pelo navegador é rejeitado. Correção invalida o OK anterior. |
| 5. Segredos e privacidade | PASS | Servidor usa cabeçalhos autenticados. Testes inspecionam saídas, auditoria, persistência, erros, rotas públicas e o conteúdo enviado. |
| 6. Consumo e orçamento | PASS | Reserva atômica antes de cada envio. Cobertura, chave, modelo, validade, tentativas, tokens e microdólares são limitados. Teste reabre o banco para conferir o teto. |
| 7. Funções anteriores | PASS | Contrato v1, cadastro, recebimento, correção, RBAC, duplicatas, caixa e fluxos compostos continuam passando nas regressões desta entrega. |
| 8. Testes automatizados | PASS | 71 testes Node no conjunto indicado abaixo, incluindo os nove originais. O ensaio em Chromium é adicional. O workflow distingue a ponte do job de mídia. |
| 9. Comunicação documental | PASS | Central profissional lida nas missões 013 e 015. Parecer Gemini 015 incorporado à decisão. O registro de devolução usa BC-PONTE-016. |
| 10. OpenAI real | BLOCKED | Falta a chave da organização no ambiente acessível. Saldo, modelos liberados e cobertura de custo zero não foram demonstrados. Nenhum POST real de geração. |

## Autenticação e saldo

Na cópia de homologação da branch atualizada, o proprietário pode executar no terminal privado:

~~~bash
source docs/bc-gestao/maya-executiva-lab/openai-diagnostico.sh
~~~

O comando reutiliza o segredo do ambiente ou abre uma entrada oculta. Faz somente **GET /v1/models**, mostra os IDs realmente retornados e conserva a chave validada na memória dessa sessão para o processo filho do servidor. O token fica fora de arquivos, histórico de comandos e saída. Fechar a sessão remove a variável. Usar o cofre existente do servidor para persistência entre sessões. O comando não inicia o servidor e mantém a geração desligada.

A listagem confirma autenticação e catálogo. O dinheiro disponível deve ser consultado pelo proprietário na [visão de faturamento da organização da API](https://platform.openai.com/settings/organization/billing/overview). Conferir a organização da chave, tipo de crédito, validade, limite de cobertura e condição de excedente. Saldo pré-pago e uma assinatura do ChatGPT são insuficientes para comprovar custo adicional zero. Para reposição quando o segredo original estiver perdido ou revogado, usar [as chaves do projeto BC na OpenAI](https://platform.openai.com/api-keys) e o mesmo campo protegido de homologação. Condições de cobrança ficam inalteradas.

## Como a ponte funciona

| Modo do servidor | Comportamento |
| --- | --- |
| Local, padrão | Interpretação local e preparação do cartão. Nenhuma credencial é necessária. |
| OpenAI | Apenas o adaptador Responses recebe a frase sintética do catálogo. |
| Gemini | Apenas o adaptador generateContent recebe a frase sintética do catálogo. |
| Dual | Cada serviço avalia a mesma frase de forma independente. A Maya compara as respostas com o resultado local. Divergência vai para revisão. Uma resposta válida de um único provedor é identificada como conferência parcial. |

O navegador envia o pedido e um identificador. O servidor escolhe o modo e verifica a autorização. Entrada livre, nomes, telefones, valores da base, transcrições e anexos são processados localmente. Só quatro frases fixas do catálogo podem sair do laboratório. O modelo devolve uma intenção e, quando aplicável, um saldo em centavos. Cada adaptador valida forma, tipo e conclusão. Nenhum adaptador recebe ferramentas de escrita. A gravação usa as rotas existentes de revisão e confirmação.

O identificador pertence ao perfil e à sessão. Toques repetidos compartilham a resposta e a reserva. Uma interrupção após reservar não dispara um novo envio automático. Pagamentos também passam pela deduplicação do atendimento, data, meio e valor. O caixa soma entradas realizadas. A pergunta “quanto falta receber?” calcula os valores contratados dos atendimentos menos os recebimentos vinculados, dentro do acesso da operadora.

## Configuração de homologação

| Configuração exclusiva do servidor | Efeito |
| --- | --- |
| MAYA_BRIDGE_MODE | local, openai, gemini ou dual. Valor ausente ou inválido usa local. |
| MAYA_OPENAI_ENABLED / MAYA_GEMINI_ENABLED | O valor 1 habilita individualmente um adaptador. |
| BC_BRIDGE_LIVE | O ambiente isolado precisa declarar AUTHORIZED_SYNTHETIC_ONLY para que a ponte sequer avalie uma saída. |
| MAYA_BRIDGE_KILL / MAYA_BRIDGE_KILL_FILE | Valor 1 ou presença do arquivo de parada suspende novos envios e retentativas. O processamento local continua sob o mesmo perfil. |
| OPENAI_API_KEY, OPENAI_MODEL / GEMINI_API_KEY, GEMINI_MODEL | Credencial e identificador liberado para cada provedor. Sem valores padrão. |
| MAYA_BRIDGE_DAY_REQUESTS / MAYA_BRIDGE_DAY_TOKENS / MAYA_BRIDGE_MONTH_MICROS | Tetos globais no SQLite. Restrições diárias e mensais usam UTC. Uma unidade monetária aqui é um milionésimo de dólar americano. |
| MAYA_BRIDGE_LEDGER | Banco persistente e privado fora do repositório. A geração externa do servidor exige persistência. O arquivo deve estar em diretório privado da conta de serviço. |
| MAYA_BRIDGE_GRANT_FILE | Arquivo privado, de propriedade da conta do processo, fora do repositório. A autorização existe somente após verificar uma cobertura realmente não faturável. |
| MAYA_BRIDGE_TIMEOUT_MS / MAYA_BRIDGE_RETRIES | Prazo padrão de 8 segundos, teto de 15 segundos, incluindo leitura. Por padrão há uma tentativa. A configuração permite no máximo uma retentativa espaçada. |

A autorização de cobertura tem uma entrada por provedor. Ela identifica a evidência em **reference**, a condição **coverage = non-billable**, a credencial por **keyDigest**, o **model**, a validade **expiresAt**, os limites totais **coveredRequests** e **coveredTokens**, e a estimativa máxima por chamada em **maxRequestMicros**. O responsável deve fundamentá-la no projeto e nas condições atuais do provedor. Esta missão não emitiu autorizações reais. Se a cobertura ou o limite faltar, há zero envios. A ponte reserva por tentativa 4.096 tokens para a entrada fixa e 256 para a saída. Erros, respostas perdidas e retentativas conservam a reserva.

O 401/403 abre o circuito da credencial; a indisponibilidade recorrente abre apenas o circuito do provedor afetado. Uma limitação transitória explicitamente identificada pode aguardar. O 429 financeiro ou incerto encerra a cadeia. O orçamento compartilhado e a privacidade continuam valendo no modo duplo. Auditoria registra provedor, evento e identificador opaco. Corpos de erro, texto livre, cabeçalhos e chaves ficam fora da auditoria.

## Memória comum do projeto

A Central profissional no Drive é o canal de trabalho atual. Cada registro inclui **missão, versão, origem, destinatário, estado, contexto autorizado, mensagens técnicas, evidências e decisão**. A versão seguinte referencia a anterior. O executor registra uma proposta; o responsável registra revisão e decisão. Qualquer lançamento clínico ou financeiro continua a exigir o OK autenticado na aplicação. Uma mensagem na Central nunca concede permissão de gravação.

Para uma futura base privada no Supabase, usar registros por missão com autor autenticado, destinatários explícitos, perfil, revisão, data de expiração e referências a evidências fictícias. O servidor valida transições e a permissão por missão antes de ler ou escrever. Acesso técnico de criação não concede acesso financeiro. Proposta de retenção a aprovar pela BC: histórico técnico temporário por 30 dias e evidências sintéticas de aceite por 90 dias; decisões técnicas aprovadas permanecem versionadas enquanto o projeto as utilizar. Nenhuma tabela produtiva foi criada. Os chats pessoais do ChatGPT e do Gemini ficam fora desta memória.

## Verificação e origem

~~~bash
node --test docs/bc-gestao/maya-executiva-lab/prepare.test.mjs docs/bc-gestao/maya-executiva-lab/test/*.test.mjs tests/gestao/maya-conversa-cadastro.test.mjs
node docs/bc-gestao/maya-executiva-lab/test/bridge-browser.mjs
~~~

O segundo comando usa o Chromium do Playwright ou o executável indicado em MAYA_CHROMIUM. A falha anterior do [workflow do commit 1cc1bec](https://github.com/bcesteticaavancada/bcesteticaavancada-alt/actions/runs/46665669886) ocorreu durante o download de dependências do sistema. Nessa execução os passos de teste foram pulados. A ponte agora tem um job independente dessa instalação.

Referências de implementação: [listagem de modelos OpenAI](https://platform.openai.com/docs/api-reference/models/list), [Responses](https://platform.openai.com/docs/api-reference/responses/create), [créditos da API](https://help.openai.com/en/articles/8264644-setting-up-and-managing-prepaid-api-billing), [configuração segura da chave](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety), [saída estruturada Gemini](https://ai.google.dev/gemini-api/docs/structured-output) e [indisponibilidade Gemini](https://ai.google.dev/gemini-api/docs/troubleshooting).
