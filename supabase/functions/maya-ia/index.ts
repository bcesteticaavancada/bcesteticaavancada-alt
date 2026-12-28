/* Maya IA piloto: chave só via secret do servidor (GEMINI_API_KEY).
   Piloto ligado em 27/12/2026: exige MAYA_IA_ENABLED=true nos secrets para responder. */
import { createHandler } from './handler.mjs';
import baseJson from './base.json' with { type: 'json' };

const env = (k: string) => Deno.env.get(k) || '';
const base = env('SUPABASE_URL').replace(/\/$/, '');
const anon = env('SUPABASE_ANON_KEY');
const apiKey = env('GEMINI_API_KEY');
const model = env('MAYA_IA_MODEL') || 'gemini-2.5-flash-lite';
const dailyCap = Number(env('MAYA_IA_DAILY_CAP')) || 300;

async function local(path: string, authorization: string) {
  const r = await fetch(base + path, {
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
    headers: { apikey: anon, Authorization: authorization },
  });
  if (!r.ok) {
    if (r.status === 401 && path === '/auth/v1/user') return null;
    throw Error('indisponivel');
  }
  const content = await r.text();
  return content ? JSON.parse(content) : null;
}

Deno.serve(createHandler({
  enabled: env('MAYA_IA_ENABLED') === 'true',
  apiKey,
  base: baseJson.items,
  limits: {
    maxQuestion: 500, maxHistory: 6, maxHistoryItem: 500, maxTrechos: 4,
    perUserPerHour: 30, dailyCap,
  },
  async identify(jwt: string) {
    const user = await local('/auth/v1/user', jwt);
    if (!user?.id) return null;
    const rows = await local(
      '/rest/v1/staff_profiles?select=user_id,active,role&user_id=eq.' + encodeURIComponent(user.id), jwt);
    const p = rows?.[0];
    return p?.user_id === user.id ? { id: user.id, active: p.active === true, role: p.role } : null;
  },
  async provider(prompt: string) {
    const models = [...new Set([model, 'gemini-2.5-flash-lite', 'gemini-2.0-flash-lite', 'gemini-2.5-flash'])];
    let lastError = 'provedor';
    for (const m of models) {
      const r = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models/' + m + ':generateContent',
        {
          method: 'POST',
          signal: AbortSignal.timeout(20000),
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 400 },
          }),
        });
      if (!r.ok) {
        const detail = (await r.text()).slice(0, 300);
        console.error('maya-ia provedor', m, r.status, detail);
        lastError = 'provedor ' + r.status;
        continue;
      }
      const data = await r.json();
      return data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || '').join('') || '';
    }
    throw Error(lastError);
  },
}));
