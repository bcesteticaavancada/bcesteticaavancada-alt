# Maya no BC Gestão
A mudança parte da Maya já presente nas áreas de Fernando, Mel e equipe. O projeto preserva a personagem e as orientações existentes. Na versão de trabalho, a primeira tela pergunta **O que você quer fazer?** O chat apresenta um cartão e abre o registro que a pessoa acabou de confirmar.

## Caso de referência

“Maya, cadastra o Zé Maria, 33 anos, WhatsApp (31) 90000-0033. Ele quer quatro sessões de limpeza de pele e já pagou R$ 680 no Pix em 15/10/2026.”

O cartão apresenta o total de R$ 680, as quatro sessões, o nome, o telefone e o dia do Pix. **Confirmar** registra o conjunto fictício. **Corrigir** aceita outra frase. **Abrir ficha** e **Ver recebimento** abrem as duas partes do resultado. A idade é a informada, as sessões continuam previstas e o lançamento tem uma data própria.

## Construção em dez entregas

| Etapa | Uso no dia a dia | Critério de aceite |
| --- | --- | --- |
| 1. **Conversa e cadastro** | A Mel escreve o nome e o WhatsApp. Um OK salva a ficha; se faltar o telefone, a Maya pergunta só por ele. | A Mel cadastra e corrige a Íris no celular sem orientação. Duplo toque gera uma ficha. |
| 2. **Um pedido completo** | A mesma frase pode conter cliente, idade informada, procedimento, sessões e recebimento. Um cartão reúne os dados. | No ensaio do Zé Maria, o OK abre a ficha e o recebimento. Duas tentativas produzem um lançamento. |
| 3. **Áudio na conversa** | A Mel grava o pedido enquanto está atendendo. A transcrição alimenta o mesmo cartão. | Nome, data e valor entendidos aparecem para conferência. Uma palavra corrigida mantém o resto. |
| 4. **Caixa e pagamentos retroativos** | Ligar o pedido confirmado ao cliente, ao pacote ou atendimento correto e ao financeiro de homologação. | R$ 680 entram uma vez. O pagamento conta no dia informado; o histórico guarda quando e por quem foi lançado. |
| 5. **Foto de ficha ou documento** | Fotografar, ler os campos e oferecer anexar o original à ficha escolhida. Um trecho incerto pode ser ampliado. | Nome legível é aproveitado. Um dígito duvidoso gera uma pergunta. O anexo abre na ficha da pessoa certa. |
| 6. **Dez clientes de uma vez** | Enviar um lote de fichas. A Maya agrupa as prontas e mostra quais precisam de esclarecimento. | Em um teste com oito legíveis e duas duvidosas, um OK grava as oito. É possível retomar as duas depois. |
| 7. **Abrir e corrigir** | “Abre a ficha do Zé” leva ao registro certo. “Troca o telefone” mostra o valor anterior e o novo. | A equipe corrige o campo autorizado. Estornos e exclusões seguem a autorização dos responsáveis. |
| 8. **Agenda e consultas** | “Abre o retorno do Zé” ou “quanto entrou em outubro?” usa a agenda ou o caixa do perfil conectado. | A resposta abre a origem do número ou do horário. Uma consulta preserva os registros. |
| 9. **Roque e Gemini** | Ligar a Maya a um modelo pelo servidor. A ponte recebe dúvidas de funcionamento e exemplos fictícios para revisão. | A Maya responde na mesma conversa. Um segundo parecer pode ser solicitado para uma dúvida delimitada. |
| 10. **Uso diário da equipe** | Fernando e Mel comparam o piloto com o fluxo manual; depois, a equipe recebe as funções aprovadas na Maya do site. | Medir tempo, correções e duplicidades. Liberar cada operação no site depois do teste correspondente. |

## Implementado e pendente

A interface, o cadastro por texto e o ensaio composto são entregas de homologação. Os testes do cadastro usam PostgreSQL descartável. O exemplo financeiro usa IndexedDB privado do navegador. O site oficial continua na versão de orientação. Gravar no caixa oficial depende do vínculo a pacote ou atendimento, da homologação com os perfis do BC Gestão e da liberação. Se o sistema de destino exigir um atendimento, a Maya deve localizar o vínculo ou perguntar por ele antes de propor um recebimento.

No celular da Mel, comparar tarefas equivalentes pelo caminho manual e pela Maya. Anotar tempo, perguntas adicionais, correções de campos e cadastros ou recebimentos duplicados. Para o pedido completo, o alvo é um OK e uma gravação. Para foto e voz, medir os erros de nome, telefone, data e valor com exemplos fictícios antes do uso diário.

## Duas formas de colaboração

A ponte profissional no Drive recebe questões de projeto e devoluções de revisão. Um segundo caminho, a implementar, é um serviço no servidor da BC para a própria Maya pedir apoio a um modelo da OpenAI ou do Google no momento da conversa. Começar com um provedor por pedido. Encaminhar a outro apenas a dúvida delimitada, com o mínimo de dados. A base da clínica continua responsável por autorizar e gravar. A melhoria contínua usa perguntas anonimizadas e casos fictícios, revistos e versionados.

A documentação da OpenAI e do Google descreve ferramentas chamadas a partir de uma conversa. Na proposta da BC, o modelo preenche operações previstas como localizar cliente ou preparar recebimento. O servidor verifica a sessão, os valores, os vínculos e o OK. O modelo devolve a proposta e a aplicação devolve a ficha salva. [OpenAI](https://developers.openai.com/api/docs/guides/function-calling) · [Gemini](https://ai.google.dev/gemini-api/docs/function-calling) · [Supabase](https://supabase.com/docs/guides/database/postgres/row-level-security)

A consulta a modelos multimodais fundamenta o fluxo de fotos e PDFs. Escrita pouco nítida ou de cabeça para baixo pede revisão do trecho que gerou a dúvida. Uma chave de API e a configuração de custo ficam no servidor quando essa integração for habilitada. [Gemini e documentos](https://ai.google.dev/gemini-api/docs/document-processing) · [OpenAI e imagens](https://developers.openai.com/api/docs/guides/images-vision)
