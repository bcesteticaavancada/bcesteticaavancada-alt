import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';

const migration = readFileSync(
  new URL('../../supabase/migrations/20261225140000_bc_whatsapp_avisos_fase1.sql', import.meta.url),
  'utf8',
);

test('migration nasce desligada, privada e sem chave no código', () => {
  assert.match(migration, /enabled boolean not null default false/);
  assert.match(migration, /private\.bc_staff_whatsapp/);
  assert.match(migration, /revoke all on private\.bc_staff_whatsapp/);
  assert.match(migration, /idempotency_key text not null unique/);
  assert.match(migration, /receives_all_copies/);
  assert.doesNotMatch(migration, /sk_live|KAPSO_API_KEY\s*=\s*['"][^'"]+['"]/);
  const panel = readFileSync(new URL('../../gestao/js/whatsapp-avisos-panel.js', import.meta.url), 'utf8');
  assert.doesNotMatch(panel, /api[_-]?key/i);
});

test('worker sem segredo nega e sem chave da Kapso não reclama a fila', async () => {
  const { createWhatsappWorkerHandler } = await import(
    '../../supabase/functions/whatsapp-worker/handler.mjs');
  let calls = 0;
  const service = { rpc: async () => { calls += 1; return { data: [] }; } };
  const handler = createWhatsappWorkerHandler({ service, workerSecret: 'segredo' });
  assert.equal((await handler(new Request('https://x.test', { method: 'POST' }))).status, 401);
  const disabled = await handler(new Request('https://x.test', {
    method: 'POST', headers: { 'x-bc-whatsapp-key': 'segredo' },
  }));
  assert.equal(disabled.status, 200);
  assert.equal((await disabled.json()).disabled, true);
  assert.equal(calls, 0);
});

test('worker revalida antes de enviar e cancela aviso velho', async () => {
  const { createWhatsappWorkerHandler } = await import(
    '../../supabase/functions/whatsapp-worker/handler.mjs');
  const outcomes = []; let fetches = 0;
  const service = { rpc: async (name, payload) => {
    if (name === 'bc_whatsapp_claim') return { data: [
      { id: '1', claim_token: 'c1', to: '5531999990000', template_name: 'bc_confirmacao_agendamento', template_params: ['Ana'] },
      { id: '2', claim_token: 'c2', to: '5531999990001', template_name: 'bc_confirmacao_agendamento', template_params: ['Bia'] },
    ] };
    if (name === 'bc_whatsapp_is_current') return { data: payload.p_id === '1' };
    outcomes.push(payload.p_outcome); return { data: true };
  } };
  const handler = createWhatsappWorkerHandler({
    service, workerSecret: 'segredo', apiKey: 'chave-teste', phoneNumberId: '123',
    fetchFn: async (url, options) => {
      fetches += 1;
      assert.match(url, /api\.kapso\.ai\/meta\/whatsapp\/v24\.0\/123\/messages/);
      assert.equal(options.headers['X-API-Key'], 'chave-teste');
      const body = JSON.parse(options.body);
      assert.equal(body.template.language.code, 'pt_BR');
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.1' }] }) };
    },
  });
  const response = await handler(new Request('https://x.test', {
    method: 'POST', headers: { 'x-bc-whatsapp-key': 'segredo' },
  }));
  assert.equal(response.status, 200);
  assert.equal(fetches, 1);
  assert.deepEqual(outcomes, ['sent', 'cancelled']);
});

test('webhook exige assinatura HMAC válida (Kapso e Meta)', async () => {
  const { createWhatsappWebhookHandler } = await import(
    '../../supabase/functions/whatsapp-webhook/handler.mjs');
  let recorded = 0;
  const service = { rpc: async () => { recorded += 1; return { data: { handled: 1 } }; } };
  const handler = createWhatsappWebhookHandler({
    service, webhookSecret: 'segredo-webhook', verifyToken: 'token',
  });
  const body = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [] } }] }] });
  const hex = createHmac('sha256', 'segredo-webhook').update(body).digest('hex');
  const bad = await handler(new Request('https://x.test', {
    method: 'POST', body, headers: { 'x-webhook-signature': 'errada' },
  }));
  assert.equal(bad.status, 401);
  const kapso = await handler(new Request('https://x.test', {
    method: 'POST', body, headers: { 'x-webhook-signature': hex },
  }));
  assert.equal(kapso.status, 200);
  const meta = await handler(new Request('https://x.test', {
    method: 'POST', body, headers: { 'x-hub-signature-256': `sha256=${hex}` },
  }));
  assert.equal(meta.status, 200);
  assert.equal(recorded, 2);
  const verify = await handler(new Request(
    'https://x.test?hub.mode=subscribe&hub.verify_token=token&hub.challenge=abc'));
  assert.equal(await verify.text(), 'abc');
});

test('painel mostra log mascarado e escapa conteúdo', async () => {
  const { parseHTML } = await import('linkedom');
  const { document } = parseHTML('<div id="whatsappAvisos"></div>');
  const client = { rpc: async (name) => {
    if (name === 'bc_whatsapp_admin_get') return { data: {
      settings: { enabled: false },
      staff: [{ user_id: 'u1', display_name: '<b>Mel</b>', role: 'admin',
        phone: null, notices_enabled: true, daily_summary_enabled: true,
        receives_all_copies: true }],
    } };
    return { data: [{ event_type: 'confirmacao', recipient_kind: 'cliente',
      recipient_masked: '•••••-5642', template_name: 'bc_confirmacao_agendamento',
      status: 'delivered', estimated_cost_brl: 0.035, last_error: null }] };
  } };
  const { initWhatsappAvisos } = await import('../../gestao/js/whatsapp-avisos-panel.js');
  await initWhatsappAvisos({ client, root: document });
  const html = document.getElementById('whatsappAvisos').innerHTML;
  assert.match(html, /desligado/);
  assert.match(html, /•••••-5642/);
  assert.doesNotMatch(html, /<b>Mel<\/b>/);
});

test('reserva pública tem aceite opcional desmarcado e grava o opt-in', () => {
  for (const page of ['../../index.html', '../../agenda/index.html']) {
    const html = readFileSync(new URL(page, import.meta.url), 'utf8');
    const match = html.match(/<input type="checkbox" name="whatsappOptIn"[^>]*>/);
    assert.ok(match, page);
    assert.doesNotMatch(match[0], /checked|required/);
    assert.match(html, /confirmação e o lembrete deste agendamento para o meu WhatsApp/);
    assert.match(html, /sem propaganda/);
    assert.match(html, /PARAR/);
  }
  const main = readFileSync(new URL('../../agenda/js/main.js', import.meta.url), 'utf8');
  assert.match(main, /whatsappOptIn: form\.querySelector\('\[name="whatsappOptIn"\]'\)\?\.checked === true/);
  const api = readFileSync(new URL('../../agenda/js/api.js', import.meta.url), 'utf8');
  assert.match(api, /whatsappOptIn:whatsappOptIn===true/);
  // Migration grava o aceite no insert do agendamento, com quando aceitou,
  // e sem aceite grava false explícito sem bloquear a reserva.
  assert.match(migration, /p_whatsapp_opt_in boolean default false/);
  assert.match(migration, /whatsapp_notice_opt_in,whatsapp_notice_opt_in_at/);
  assert.match(migration, /coalesce\(p_whatsapp_opt_in,false\),\s*case when p_whatsapp_opt_in then now\(\) end/);
  assert.match(migration, /bc_public_agenda_book_v2[\s\S]*p_whatsapp_opt_in/);
  const edge = readFileSync(
    new URL('../../supabase/functions/public-agenda/index.ts', import.meta.url), 'utf8');
  assert.match(edge, /p_whatsapp_opt_in:payload\.whatsappOptIn/);
  // Deploy fora de ordem não bloqueia a reserva: tenta sem o argumento novo.
  assert.match(edge, /PGRST202/);
});
