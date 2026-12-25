import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.93.3';
import { createWhatsappWorkerHandler } from './handler.mjs';

const service = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

// Segredos (Supabase > Edge Functions > Secrets), nunca no frontend:
// KAPSO_API_KEY, KAPSO_PHONE_NUMBER_ID, BC_WHATSAPP_WORKER_SECRET.
Deno.serve(createWhatsappWorkerHandler({
  service,
  apiKey: Deno.env.get('KAPSO_API_KEY'),
  phoneNumberId: Deno.env.get('KAPSO_PHONE_NUMBER_ID'),
  workerSecret: Deno.env.get('BC_WHATSAPP_WORKER_SECRET'),
}));
