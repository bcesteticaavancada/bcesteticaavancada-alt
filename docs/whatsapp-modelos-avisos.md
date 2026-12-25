# Modelos de WhatsApp da BC — para aprovação na Meta

Categoria: **utilidade** · Idioma: **pt_BR** · Sem dado clínico, só o
necessário do agendamento. Revisar com a Mel/Fernando antes de cadastrar
na Kapso/Meta. Para sair dos avisos, a cliente responde **PARAR**.

## bc_confirmacao_agendamento (cliente)
> Olá, {{1}}! Seu horário na BC Estética Avançada está confirmado: {{2}}
> com {{3}}, em {{4}} às {{5}}. Endereço: Rua Gávea, 358, Nova Suíssa,
> Belo Horizonte. Se precisar remarcar, responda esta mensagem.
> Para não receber avisos, responda PARAR.

## bc_lembrete_vespera (cliente, com botões)
> Olá, {{1}}! Lembrando do seu horário amanhã, {{4}} às {{5}}, com {{3}}
> na BC Estética Avançada ({{2}}). Você confirma sua presença?

Botões de resposta rápida: **Confirmar presença** · **Preciso remarcar**

## bc_remarcacao_agendamento (cliente)
> Olá, {{1}}! Seu horário na BC Estética Avançada foi remarcado: {{2}}
> com {{3}}, agora em {{4}} às {{5}}. Se não puder, responda esta mensagem.

## bc_cancelamento_agendamento (cliente)
> Olá, {{1}}! Seu horário de {{2}} com {{3}}, em {{4}} às {{5}}, foi
> cancelado na BC Estética Avançada. Para reagendar, responda esta mensagem.

## bc_novo_agendamento_profissional (profissional)
> Novo agendamento na sua agenda: {{1}}, {{2}}, em {{3}} às {{4}}.
> Confira os detalhes no BC Gestão.

## bc_remarcacao_profissional (profissional)
> Agendamento remarcado na sua agenda: {{1}}, {{2}}, agora em {{3}} às
> {{4}}. Confira os detalhes no BC Gestão.

## bc_cancelamento_profissional (profissional)
> Agendamento cancelado na sua agenda: {{1}}, {{2}}, em {{3}} às {{4}}.
> Confira os detalhes no BC Gestão.

## bc_copia_clinica_agendamento (Mel — cópia de todos)
> Cópia da clínica — {{6}}: {{1}}, {{2}} com {{3}}, em {{4}} às {{5}}.
> Detalhes no BC Gestão.

## bc_resumo_dia (profissional/Mel, manhã)
> Bom dia, {{1}}! Você tem {{2}} atendimentos hoje na BC. Primeiro
> horário às {{3}}. Agenda completa no BC Gestão.

Variáveis: {{1}} nome · {{2}} procedimento · {{3}} profissional ·
{{4}} data · {{5}} horário · {{6}} tipo do evento (cópia da clínica).
No resumo: {{1}} nome · {{2}} total · {{3}} primeiro horário.
