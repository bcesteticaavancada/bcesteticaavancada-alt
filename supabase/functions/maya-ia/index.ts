/* Maya IA piloto: chave só via secret do servidor (GEMINI_API_KEY).
   Piloto ligado em 27/12/2026: exige MAYA_IA_ENABLED=true nos secrets para responder. */
import { createHandler } from './handler.mjs';
import baseJson from './base.json' with { type: 'json' };

const env = (k: string) => Deno.env.get(k) || '';
const base = env('SUPABASE_URL').replace(/\/$/, '');
const anon = env('SUPABASE_ANON_KEY');
const apiKey = env('GEMINI_API_KEY');
const model = env('MAYA_IA_MODEL') || 'gemini-3.5-flash-lite';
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
  search: env('MAYA_IA_SEARCH') === 'true',
  apiKey,
  base: baseJson.items,
  limits: {
    maxQuestion: 500, maxHistory: 10, maxHistoryItem: 500, maxTrechos: 4,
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
  async provider(prompt: string, opts?: { search?: boolean }) {
    const models = [...new Set([model, 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash'])];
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
            ...(opts?.search ? { tools: [{ google_search: {} }] } : {}),
            generationConfig: { temperature: 0.6, maxOutputTokens: 600 },
          }),
        });
      if (!r.ok) {
        const detail = (await r.text()).slice(0, 300);
        console.error('maya-ia provedor', m, r.status, detail);
        lastError = 'provedor ' + r.status;
        continue;
      }
      const data = await r.json();
      const texto = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || '').join('') || '';
      const fontes = (data?.candidates?.[0]?.groundingMetadata?.groundingChunks || [])
        .map((c: { web?: { title?: string; uri?: string } }) => c.web)
        .filter((w: { uri?: string }) => w?.uri)
        .slice(0, 3)
        .map((w: { title?: string; uri?: string }) => '- ' + (w.title || w.uri) + ': ' + w.uri);
      return fontes.length ? texto + '\n\nFontes:\n' + fontes.join('\n') : texto;
    }
    throw Error(lastError);
  },
}));
