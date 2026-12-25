// Worker dos avisos de WhatsApp da BC (Kapso). Inerte sem chave/número:
// sem KAPSO_API_KEY ou KAPSO_PHONE_NUMBER_ID nos segredos, nada é enviado
// e a fila nem é reclamada.
const reply = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export function templatePayload(job) {
  const params = Array.isArray(job.template_params) ? job.template_params : [];
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: job.to,
    type: 'template',
    template: {
      name: job.template_name,
      language: { code: 'pt_BR' },
      components: params.length ? [{
        type: 'body',
        parameters: params.map((text) => ({ type: 'text', text: String(text) })),
      }] : [],
    },
  };
}

export function createWhatsappWorkerHandler({
  service, fetchFn = fetch, apiKey, phoneNumberId, workerSecret,
  baseUrl = 'https://api.kapso.ai/meta/whatsapp',
}) {
  return async (req) => {
    if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
    if (!workerSecret || req.headers.get('x-bc-whatsapp-key') !== workerSecret) {
      return reply(401, { error: 'unauthorized' });
    }
    if (!apiKey || !phoneNumberId) {
      return reply(200, { disabled: true, processed: 0, sent: 0, failed: 0 });
    }
    const claimed = await service.rpc('bc_whatsapp_claim');
    if (claimed.error) return reply(503, { error: 'queue_unavailable' });
    let sent = 0; let failed = 0;
    for (const job of claimed.data || []) {
      let outcome = 'sent'; let providerId = null; let errorText = null;
      try {
        // Revalida depois do claim: agendamento cancelado/remarcado ou
        // opt-out posterior não recebe aviso velho.
        const valid = await service.rpc('bc_whatsapp_is_current', {
          p_id: job.id, p_claim_token: job.claim_token,
        });
        if (valid.error) throw new Error('queue_revalidation_unavailable');
        if (valid.data !== true) {
          outcome = 'cancelled';
        } else {
          const response = await fetchFn(
            `${baseUrl}/v24.0/${phoneNumberId}/messages`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-API-Key': apiKey,
              },
              body: JSON.stringify(templatePayload(job)),
            },
          );
          const data = await response.json().catch(() => ({}));
          if (!response.ok) {
            errorText = data?.error?.message || `kapso_http_${response.status}`;
            outcome = response.status >= 500 || response.status === 429
              ? 'retry' : 'failed';
          } else {
            providerId = data?.messages?.[0]?.id || null;
          }
        }
      } catch (error) {
        outcome = 'retry';
        errorText = String(error?.message || 'send_failed').slice(0, 200);
      }
      const finished = await service.rpc('bc_whatsapp_finish', {
        p_id: job.id, p_claim_token: job.claim_token, p_outcome: outcome,
        p_provider_message_id: providerId, p_error: errorText,
      });
      if (outcome === 'sent' && !finished.error) sent += 1; else failed += 1;
    }
    return reply(200, { processed: (claimed.data || []).length, sent, failed });
  };
}
