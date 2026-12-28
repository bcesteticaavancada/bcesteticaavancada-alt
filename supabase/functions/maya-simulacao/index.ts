/* Simulação antes/depois: provedor de imagem Cloudflare Workers AI (FLUX.2 klein 4B,
   nível gratuito). Chaves só via secrets: CF_ACCOUNT_ID, CF_API_TOKEN e a trava
   MAYA_SIM_ENABLED=true. A foto não é guardada: passa pela função e volta. */
import { createHandler } from './handler.mjs';

const env = (k: string) => Deno.env.get(k) || '';
const account = env('CF_ACCOUNT_ID');
const token = env('CF_API_TOKEN');

Deno.serve(createHandler({
  enabled: env('MAYA_SIM_ENABLED') === 'true' && Boolean(account && token),
  limits: {
    perIpPerDay: Number(env('MAYA_SIM_PER_IP_DAY')) || 2,
    dailyCap: Number(env('MAYA_SIM_DAILY_CAP')) || 20,
  },
  async editor(prompt: string, fotoBase64: string, mime: string) {
    const bytes = Uint8Array.from(atob(fotoBase64), (c) => c.charCodeAt(0));
    const form = new FormData();
    form.append('prompt', prompt);
    form.append('input_image_0', new Blob([bytes], { type: mime }), 'foto.jpg');
    form.append('width', '768');
    form.append('height', '768');
    const r = await fetch(
      'https://api.cloudflare.com/client/v4/accounts/' + account + '/ai/run/@cf/black-forest-labs/flux-2-klein-4b',
      {
        method: 'POST',
        signal: AbortSignal.timeout(60000),
        headers: { Authorization: 'Bearer ' + token },
        body: form,
      });
    if (!r.ok) {
      console.error('maya-simulacao cloudflare', r.status, (await r.text()).slice(0, 300));
      throw Error('cloudflare ' + r.status);
    }
    const data = await r.json();
    return data?.result?.image || '';
  },
}));
