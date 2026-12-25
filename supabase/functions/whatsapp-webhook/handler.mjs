// Webhook da Kapso/Meta: entrega, leitura, falha, botão e PARAR.
// Assinatura HMAC-SHA256 do corpo cru: Kapso usa X-Webhook-Signature
// (hex puro); Meta usa X-Hub-Signature-256 (sha256=hex). Sem segredo
// configurado, o endpoint responde desativado e não processa nada.
const reply = (status, body) => new Response(
  typeof body === 'string' ? body : JSON.stringify(body),
  { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } },
);

async function hmacHex(secret, text) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'HMAC', key, new TextEncoder().encode(text),
  );
  return [...new Uint8Array(signature)]
    .map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function verifyWebhookSignature({ secret, rawBody, headers }) {
  if (!secret) return false;
  const expected = await hmacHex(secret, rawBody);
  const kapso = headers.get('x-webhook-signature');
  if (kapso && safeEqual(kapso.trim().toLowerCase(), expected)) return true;
  const meta = headers.get('x-hub-signature-256');
  if (meta && safeEqual(meta.trim().toLowerCase(), `sha256=${expected}`)) return true;
  return false;
}

export function createWhatsappWebhookHandler({ service, webhookSecret, verifyToken }) {
  return async (req) => {
    const url = new URL(req.url);
    if (req.method === 'GET') {
      const mode = url.searchParams.get('hub.mode');
      const token = url.searchParams.get('hub.verify_token');
      const challenge = url.searchParams.get('hub.challenge');
      if (mode === 'subscribe' && verifyToken && token === verifyToken && challenge) {
        return new Response(challenge, { status: 200 });
      }
      return reply(403, { error: 'forbidden' });
    }
    if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
    if (!webhookSecret) return reply(503, { error: 'webhook_disabled' });
    const rawBody = await req.text();
    const valid = await verifyWebhookSignature({
      secret: webhookSecret, rawBody, headers: req.headers,
    });
    if (!valid) return reply(401, { error: 'invalid_signature' });
    let payload;
    try { payload = JSON.parse(rawBody); } catch {
      return reply(400, { error: 'invalid_json' });
    }
    const recorded = await service.rpc('bc_whatsapp_record_event', {
      p_payload: payload,
    });
    if (recorded.error) return reply(503, { error: 'record_unavailable' });
    return reply(200, { ok: true, handled: recorded.data?.handled ?? 0 });
  };
}
