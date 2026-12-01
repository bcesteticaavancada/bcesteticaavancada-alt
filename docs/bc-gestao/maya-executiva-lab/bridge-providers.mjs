// Server-side adapters. The only export that builds prompts accepts a key in this catalogue.
export const fixtures = Object.freeze({
  cadastro: {message: 'Maya, cadastra uma cliente para mim.', intent: 'cadastro', cents: null},
  recebimento: {message: 'Maya, lança esse pagamento.', intent: 'recebimento', cents: null},
  saldo: {message: 'Maya, quanto falta receber?', intent: 'saldo', cents: null},
  exemplo: {message: 'No exemplo fictício, foram contratados 900 reais e recebidos 680. Quanto falta receber?', intent: 'saldo', cents: 22000},
});
export const outputLimit = 256;
// Fixed prompts, schema and messages together are under 4096 UTF-8 bytes, including framing margin.
export const reservedTokens = 4096 + outputLimit;
const schema = {
  type: 'object', additionalProperties: false, required: ['intent','cents'],
  properties: {intent: {type:'string',enum:['cadastro','recebimento','saldo']}, cents: {type:['integer','null']}},
};
const baseURL = 'https://api.openai.com/v1';
const googleURL = 'https://generativelanguage.googleapis.com/v1beta/models';
const modelPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
export class ProviderError extends Error {
  constructor(code, status = 0, waitMs = 0) {
    super(code);
    Object.assign(this,{code,status,waitMs});
  }
}
export function configFor(name, env) {
  const prefix = name.toUpperCase();
  const model = env[prefix+'_MODEL'], key = env[prefix+'_API_KEY'];
  if (!['openai','gemini'].includes(name) || !modelPattern.test(model || '') || typeof key !== 'string' || !key || /\s/.test(key)) return null;
  return {key,model};
}
function validated(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new ProviderError('contract'); }
  if (!data || typeof data !== 'object' || Object.keys(data).length !== 2 ||
      !schema.properties.intent.enum.includes(data.intent) ||
      !(data.cents === null || (Number.isSafeInteger(data.cents) && data.cents >= 0 && data.cents <= 1_000_000_000)))
    throw new ProviderError('contract');
  return {intent:data.intent,cents:data.cents};
}
function retryDelay(value, now) {
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Number(value)*1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0,date-now) : 0;
}
async function exchange(url, options, {transport=fetch,timeoutMs=8000,clock=Date.now}={}) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_,reject) => {
    timer=setTimeout(()=>{ controller.abort(); reject(new ProviderError('timeout')); },timeoutMs);
  });
  async function transfer() {
    let response;
    try { response=await transport(url,{...options,redirect:'error',signal:controller.signal}); }
    catch { throw new ProviderError(controller.signal.aborted?'timeout':'unavailable'); }
    if (!response || typeof response.ok!=='boolean') throw new ProviderError('contract');
    if (!response.ok) {
      const status=response.status;
      if (status===401 || status===403) throw new ProviderError('auth',status);
      if (status===429) {
        // Only an explicitly identified rate limit is eligible for retry. Unknown 429 may be financial.
        let data;
        try { data=await response.json(); } catch {}
        const code=data?.error?.code;
        const reason=Array.isArray(data?.error?.details) && data.error.details.some(d=>d?.reason==='RATE_LIMIT_EXCEEDED');
        const transient=code==='rate_limit_exceeded' || reason===true;
        throw new ProviderError(transient?'rate':'quota',status,retryDelay(response.headers?.get('retry-after'),clock()));
      }
      if (status===503 || status===502 || status===504) throw new ProviderError('unavailable',status,retryDelay(response.headers?.get('retry-after'),clock()));
      throw new ProviderError('refused',Number.isInteger(status)?status:0);
    }
    try { return await response.json(); } catch { throw new ProviderError('contract'); }
  }
  try { return await Promise.race([transfer(),deadline]); } finally { clearTimeout(timer); }
}
export async function listOpenAIModels(key, options={}) {
  if (typeof key!=='string' || !key || /\s/.test(key)) throw new ProviderError('missing_key');
  const body = await exchange(baseURL+'/models',{method:'GET',headers:{Authorization:'Bearer '+key}},options);
  if (!Array.isArray(body?.data) || body.data.some(row=>typeof row?.id!=='string'||!modelPattern.test(row.id))) throw new ProviderError('contract');
  return [...new Set(body.data.map(row=>row.id))].sort();
}
export async function requestProposal(name, config, fixtureId, options={}) {
  if (!Object.hasOwn(fixtures,fixtureId) || !['openai','gemini'].includes(name)) throw new ProviderError('privacy');
  const prompt='Homologação BC-PONTE-016. Identifique a intenção desta frase fictícia. Informe cents somente se ambos os valores permitirem calcular o saldo. '+fixtures[fixtureId].message;
  const openai=name==='openai';
  const payload=openai ? {
    model:config.model,store:false,input:prompt,max_output_tokens:outputLimit,
    text:{format:{type:'json_schema',name:'maya_proposta',strict:true,schema}},
  } : {
    contents:[{role:'user',parts:[{text:prompt}]}],
    generationConfig:{maxOutputTokens:outputLimit,responseMimeType:'application/json',responseJsonSchema:schema},
  };
  const url=openai ? baseURL+'/responses' : googleURL+'/'+encodeURIComponent(config.model)+':generateContent';
  const authorization=openai ? {Authorization:'Bearer '+config.key} : {'x-goog-api-key':config.key};
  const body=await exchange(url,{method:'POST',headers:{'Content-Type':'application/json',...authorization},body:JSON.stringify(payload)},options);
  if (openai) {
    if (body?.status!=='completed' || !Array.isArray(body.output)) throw new ProviderError('contract');
    const messages=body.output.filter(o=>o?.type==='message');
    const parts=messages[0]?.content;
    if (messages.length!==1 || !Array.isArray(parts) || parts.length!==1 || parts[0]?.type!=='output_text') throw new ProviderError('contract');
    return validated(parts[0].text);
  }
  const candidate=body?.candidates?.[0], parts=candidate?.content?.parts;
  if (body?.candidates?.length!==1 || candidate.finishReason!=='STOP' || !Array.isArray(parts)) throw new ProviderError('contract');
  const answer=parts.filter(p=>p?.thought!==true);
  if (answer.length!==1 || typeof answer[0]?.text!=='string') throw new ProviderError('contract');
  return validated(answer[0].text);
}
