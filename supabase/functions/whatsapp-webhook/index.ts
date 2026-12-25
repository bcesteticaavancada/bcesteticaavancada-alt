import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.93.3';
import { createWhatsappWebhookHandler } from './handler.mjs';

const service = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

// Segredos: KAPSO_WEBHOOK_SECRET e BC_WHATSAPP_VERIFY_TOKEN.
// Esta função precisa ser publicada com verify_jwt=false (a Kapso não
// manda JWT do Supabase); a proteção é a assinatura HMAC acima.
Deno.serve(createWhatsappWebhookHandler({
  service,
  webhookSecret: Deno.env.get('KAPSO_WEBHOOK_SECRET'),
  verifyToken: Deno.env.get('BC_WHATSAPP_VERIFY_TOKEN'),
}));
