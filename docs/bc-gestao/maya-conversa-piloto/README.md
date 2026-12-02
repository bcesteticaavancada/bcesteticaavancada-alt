# Maya · cadastro por conversa

A entrada é **Ajuda da Maya**, já presente no BC Gestão. Em homologação ela abre a conversa em `gestao/maya-beta/conversa/`. Digitar **ajuda** leva às orientações anteriores. Usa a sessão do BC Gestão, a tabela de clientes existente e o respectivo registro de auditoria. A chave e o comprovante de confirmação pertencem ao operador e a um conjunto fixo de dados. A confirmação vale cinco minutos. Depois de salvar, repetir a mesma chave devolve o mesmo cadastro. O atalho **Abrir ficha** relê somente nome e telefone do registro associado ao pedido.

## Prévia privada para Fernando e Mel

A prévia usa a tela, o avatar e os módulos de `gestao/maya-beta/conversa/`, com o `boot.js` deste diretório. O exemplo de Zé Maria usa o adaptador fictício `ensaio.js`. Ele grava cliente, pacote e recebimento na mesma transação IndexedDB. A data do pagamento fica separada do instante do lançamento. A confirmação repetida aponta para o mesmo recebimento. Ela roda sozinha no navegador e usa IndexedDB apenas para dados fictícios do aparelho. Na área interna da clínica, o carregador é `gestao/maya-beta/conversa/boot.js` e usa a conexão autenticada do site. O piloto bloqueia o projeto produtivo e o domínio público da BC.

## Aceite no celular

| Caso | Pedido de teste | Resultado esperado |
| --- | --- | --- |
| Cadastro | Maya, cadastra a Íris Exemplo, WhatsApp (31) 90000-1111. | Um cartão. Confirmar e Abrir ficha mostram nome e WhatsApp. |
| Correção | Cadastre Clara Teste com o WhatsApp (31) 90000-2222. | Corrigir para final 2229 e confirmar uma vez. A ficha tem o novo número. |
| Dado ausente | Maya, cadastra a Marina Fictícia. | A Maya pergunta só o WhatsApp. Responder (31) 90000-3333 permite confirmar. |
| Repetição | Repetir o pedido da Íris. | A Maya encontra a ficha existente. |
| Reconexão | Preparar Beatriz Fictícia, (31) 90000-4444. Desligar a internet e confirmar. | Ao reconectar, Tentar novamente grava uma única ficha. |
| Duplo toque | Preparar Luiza Fictícia, (31) 90000-5555. | Dois toques rápidos em Confirmar geram uma única ficha. |

O aceite de uso é a Mel conseguir cadastrar, corrigir e abrir a ficha no próprio celular sem orientação. Em seguida estão previstos áudio, pagamentos retroativos, foto de ficha e lote de clientes.

O [plano em dez etapas](./PLANO.md) descreve a integração com o financeiro e os próximos testes. Para repetir o teste do pedido composto em um navegador isolado, execute `node docs/bc-gestao/maya-conversa-piloto/test-exemplo.mjs` com o Chromium do Playwright instalado. A conferência de concorrência do cadastro está em `scripts/test-maya-cadastro-concurrency.py` e usa um PostgreSQL descartável em loopback.
