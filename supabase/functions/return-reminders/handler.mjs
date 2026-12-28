const reply = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

// Payload do chat: genérico e seguro para tela bloqueada. Nunca leva
// conteúdo da mensagem nem dado clínico; no máximo o primeiro nome.
export function chatPushPayload(job) {
  if (job?.kind === 'teste') {
    return {
      kind: 'chat-teste',
      title: 'BC Gestão — teste',
      body: 'Notificações do chat ativadas neste aparelho.',
      url: '/gestao/login/#conversas',
      tag: 'bc-chat-teste',
    };
  }
  if (job?.kind === 'equipe') {
    const sender = String(job?.equipe_primeiro_nome ?? '').trim().split(/\s+/)[0];
    const teamId = String(job?.team_conversation_id ?? '');
    return {
      kind: 'equipe',
      title: 'BC Gestão — equipe',
      body: sender ? `Nova mensagem de ${sender} na comunicação interna.` : 'Nova mensagem na comunicação interna da BC.',
      url: teamId ? `/gestao/login/?equipe=${encodeURIComponent(teamId)}#conversas` : '/gestao/login/#conversas',
      tag: teamId ? `bc-equipe-${teamId}` : 'bc-equipe',
    };
  }
  const firstName = String(job?.cliente_primeiro_nome ?? '').trim().split(/\s+/)[0];
  const conversationId = String(job?.conversation_id ?? '');
  return {
    kind: 'chat',
    title: 'BC Gestão — chat',
    body: firstName
      ? `Nova mensagem de ${firstName} no chat da BC.`
      : 'Nova mensagem no chat da BC.',
    url: conversationId
      ? `/gestao/login/?conversa=${encodeURIComponent(conversationId)}#conversas`
      : '/gestao/login/#conversas',
    tag: conversationId ? `bc-chat-${conversationId}` : 'bc-chat',
  };
}

async function dispatchQueue({ service, sendNotification, config, rpcPrefix, payloadFor }) {
  const claimed = await service.rpc(`${rpcPrefix}_claim`);
  // Fila ainda não migrada neste ambiente: ignora sem derrubar a outra.
  if (claimed.error || !Array.isArray(claimed.data)) {
    return { processed: 0, delivered: 0, failed: 0, unavailable: Boolean(claimed.error) };
  }
  let delivered = 0;
  let failed = 0;
  for (const job of claimed.data) {
    let outcome = 'delivered';
    try {
      // Recheck after claim so a cancelled/closed item is not sent stale.
      const valid = await service.rpc(`${rpcPrefix}_is_current`, {
        p_delivery_id: job.id,
        p_claim_token: job.claim_token,
      });
      if (valid.error) throw Error('queue_revalidation_unavailable');
      if (valid.data !== true) outcome = 'cancelled';
      else {
        await sendNotification(
          job.subscription,
          JSON.stringify(payloadFor(job)),
          {
            TTL: 3600,
            timeout: 10000,
            vapidDetails: {
              subject: 'mailto:mluisafdeassis@gmail.com',
              publicKey: config.public_key,
              privateKey: config.private_key,
            },
          },
        );
      }
    } catch (error) {
      outcome = [404, 410].includes(error?.statusCode) ? 'expired' : 'retry';
    }
    const finished = await service.rpc(`${rpcPrefix}_finish`, {
      p_delivery_id: job.id,
      p_claim_token: job.claim_token,
      p_outcome: outcome,
    });
    if (outcome === 'delivered' && !finished.error) delivered++;
    else failed++;
  }
  return { processed: claimed.data.length, delivered, failed, unavailable: false };
}

export function createReturnReminderHandler({ service, sendNotification }) {
  return async (req) => {
    if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
    const secret = req.headers.get('x-bc-reminder-key');
    if (!secret || secret.length > 256) return reply(401, { error: 'unauthorized' });
    const config = await service.rpc('bc_return_push_worker_config', { p_secret: secret });
    if (config.error || !config.data) return reply(401, { error: 'unauthorized' });

    const returns = await dispatchQueue({
      service,
      sendNotification,
      config: config.data,
      rpcPrefix: 'bc_return_push',
      payloadFor: () => ({
        kind: 'retorno',
        title: 'BC Gestão — retorno',
        body: 'Você tem um lembrete de retorno. Abra a gestão para conferir.',
        url: '/gestao/login/#lembretes',
        tag: 'bc-retorno',
      }),
    });
    if (returns.unavailable) return reply(503, { error: 'queue_unavailable' });

    const chat = await dispatchQueue({
      service,
      sendNotification,
      config: config.data,
      rpcPrefix: 'bc_chat_push',
      payloadFor: chatPushPayload,
    });

    return reply(200, {
      processed: returns.processed + chat.processed,
      delivered: returns.delivered + chat.delivered,
      failed: returns.failed + chat.failed,
      chat: {
        processed: chat.processed,
        delivered: chat.delivered,
        failed: chat.failed,
      },
    });
  };
}
