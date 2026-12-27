# Maya com autonomia na BC Gestão — primeira camada (25/12/2026)

Pedido do Fernando: a Maya cadastrar clientes, alterar cadastro e conduzir o
fluxo dentro da BC Gestão. Entrega: autonomia **com travas**, determinística,
sem IA generativa nova e sem migration.

## O que ela faz (painel flutuante da gestão)

- **Buscar cliente** por nome ou telefone (resumo mínimo).
- **Cadastrar cliente** (nome + telefone, e-mail opcional), com checagem de
  duplicidade antes (`bc_cliente_duplicate_candidates`) e aviso no resumo.
- **Alterar cadastro**: só nome, telefone ou e-mail.
- **Agendar, remarcar e cancelar** horário (cancelar não apaga: status
  `cancelado` no histórico).
- Condução passo a passo na conversa; antes de gravar, mostra o resumo
  completo e exige **Confirmar** explícito (botões Confirmar/Cancelar).
  Nada é gravado sem confirmação.

## Travas

- Executa com o login e as permissões de quem está usando, pelos mesmos
  caminhos oficiais dos painéis (`clientes-api`, `agenda-api`, `support-api`);
  RLS/RPCs do banco continuam valendo. Sem chave administrativa.
- Papel respeitado: admin e colaboradora usam o fluxo completo (colaboradora
  agenda para si, salvo capacidade de gerenciar agendas); admin de criação
  só busca e altera pelo apoio cadastral — não cadastra nem agenda pela Maya,
  igual ao painel dela.
- Fora desta camada, sempre: exclusão/arquivamento, financeiro/comissões,
  prontuário, anamnese, consentimento, permissões e senhas. Nesses pedidos a
  Maya explica e encaminha para a tela oficial.
- No site público nada muda: a Maya pública continua sem coletar dado pessoal,
  conduzindo para Agendar/WhatsApp.
- Auditoria: as RPCs existentes já registram as operações no banco (mesmo
  caminho dos painéis); esta camada não cria tabela nova.

## Auditoria de #93/#94 (não reaproveitados nesta fase)

- **#93 Central de Inteligência/Integrações + Roque**: página de integrações
  com Edge Function, OAuth Google, OpenAI opcional com custo e migration de
  staging. Útil no futuro para indicadores, mas não é camada de ações da Maya
  e exige ambiente isolado, segredos e aprovação de custo.
- **#94 Maya Executiva multimodal**: 90 arquivos (laboratório de voz/mídia,
  bridges, evidências) sobre o #93. Dentro dele há um piloto sério de
  cadastro por conversa com migration própria (ticket de confirmação com
  expiração e idempotência no banco). Os conceitos — validação de
  nome/telefone, duplicidade, confirmação antes de gravar — foram
  reaproveitados aqui sem a migration; o restante é grande demais para esta
  fase e conflita com a main atual em vários pontos.

## Pendências para produção

- Homologar com contas fictícias nos três perfis antes de merge.
- Confirmar na prática os campos retornados por `bc_agenda_list` (nomes de
  cliente/procedimento) e ajustar o rótulo se necessário.
- Evolução possível: ticket de confirmação no banco (ideia do #94) e auditoria
  específica "via Maya" se a clínica quiser distinguir a origem.
