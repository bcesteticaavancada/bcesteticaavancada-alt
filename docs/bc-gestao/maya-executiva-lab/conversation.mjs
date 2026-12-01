import {digest,fault} from './store.mjs';
import {cents} from '../maya-finance-preview/engine.mjs';
import {cleanName,displayPhone,interpret,nameKey,phoneDigits} from '../../../gestao/maya-beta/conversa/cadastro.js';
import {fixtureFor} from './bridge-orchestrator.mjs';
import {matchValue,types} from './contract.mjs';

const money=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(n/100);
const textSource=msg=>({modalidade:'texto',mime_type:'text/plain',sha256_arquivo:digest(msg),motor_utilizado:'parser_texto_local',processado_100_local:true,confianca_global:null});
const questions={nome:'Qual é o nome completo da cliente?',telefone:'Qual é o WhatsApp dela com DDD?',cliente_id:'De qual cliente é o pagamento? Informe o nome completo.',
  atendimento_id:'Qual atendimento recebeu esse pagamento?',valor_centavos:'Qual foi o valor recebido?',meio:'Como o pagamento foi feito?',data:'Em que dia o pagamento entrou? Use dia, mês e ano.'};
const label=s=>nameKey(s).replace(/[!?.,;:]/g,' ').replace(/\s+/g,' ').trim();
function intentFor(message){
  const s=label(message);
  if (fixtureFor(message)==='exemplo') return 'exemplo';
  if (/^(?:maya |maia )?quanto (?:ainda )?falta receber(?: ao todo| no total)?$/.test(s)) return 'saldo';
  // Compound commands and attachments keep the existing lab's multi-operation review path.
  if (/\b(?:procedimento de|realizou|retorno|parcelas?|agend|contratado|anexo)\b/.test(s)) return null;
  if (/\b(?:cadastre|cadastra|cadastrar)\b/.test(s) && !/\b(?:pagou|pagamento|recebi)\b/.test(s)) return 'cadastro';
  if (/\b(?:pagamento|recebimento|pagou|recebi)\b/.test(s)) return 'recebimento';
  return null;
}
function regFields(msg,fields,waiting) {
  const s=msg.replace(/\b(?:para|pra) mim\b/igu,'').trim();
  const parsed=interpret(s);
  const number=s.match(/(?:\+55\s*)?\(?\d{2}\)?[ .-]*\d{4,5}[- .]?\d{4}\b/)?.[0];
  if (number && phoneDigits(number)) fields.telefone=phoneDigits(number).slice(2);
  const raw=parsed.name || ((waiting==='nome' || !parsed.phone) && cleanName(s.replace(number||'\0','').replace(/^(?:o nome (?:é|e)|nome[: ]+)\s*/iu,'').replace(/[\s,.!;-]+$/u,'')));
  if (raw && raw.split(' ').length>=2 && !/^(?:maya|maia|corrig|cadast|telefone|whats|não|nao|troque|altere|pix|para mim)/iu.test(raw)) fields.nome=raw;
}
function paymentFields(msg,draft,store,p) {
  const f=draft.fields, normalized=label(msg);
  if (/\b(?:nao|ainda nao)\s+(?:pagou|paguei|recebi|recebeu)|\b(?:por sessao|a pagar)\b/.test(normalized))
    return 'Confirme o valor total que já entrou antes de lançar.';
  // Capture payment details before asking which of the homonyms is the client.
  const amount=msg.match(/(?:R\$\s*|(?:recebi|pagou|recebimento de|pagamento de|valor de)\s+)(\d+(?:[.]\d{3})*(?:,\d{1,2})?)(?![\d.,])/iu)?.[1] ??
    (draft.waiting==='valor_centavos' && /^\s*\d+(?:[.,]\d{1,2})?\s*$/.test(msg)?msg.trim():null);
  if (amount) {try{const n=cents(amount);if(n>0)f.valor_centavos=n;}catch{}}
  const method=normalized.match(/\b(pix|dinheiro|credito|debito|transferencia)\b/);
  if (method) f.meio=method[1];
  const day=msg.match(/\b(\d{2})\/(\d{2})\/(\d{4})\b/);
  const iso=day?[day[3],day[2],day[1]].join('-'):msg.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  if (iso) {
    if (!matchValue(types.recebimento.fields.data,iso)) delete f.data;
    else f.data=iso;
  }
  const names=store.list(p,'cadastro');
  let matches=names.filter(c=>(' '+normalized+' ').includes(' '+label(c.nome)+' '));
  const questionSuffix='Encontrei mais de um cadastro. Qual é o final do WhatsApp?';
  const questionFull='Mais de um cadastro tem esse final. Informe o WhatsApp completo com DDD.';
  if (matches.length>1) {
    draft.clientChoices=matches.map(c=>c.id);
    delete f.cliente_id;delete f.atendimento_id;delete draft.name;delete draft.visit;
    draft.waiting='cliente_id';
    return questionSuffix;
  }
  if (!matches.length && draft.waiting==='cliente_id') {
    const choices=draft.clientChoices ? names.filter(c=>draft.clientChoices.includes(c.id)) : names;
    const full=phoneDigits(msg);
    if (full) {
      matches=choices.filter(c=>phoneDigits(store.clientFile(p,c.id).telefone)===full);
    } else if (draft.clientChoices && /^\d{4}$/.test(normalized)) {
      matches=choices.filter(c=>c.telefone===normalized);
    }
    if (matches.length>1) {
      draft.clientChoices=matches.map(c=>c.id);
      return questionFull;
    }
    if (!matches.length && draft.clientChoices) return 'Não identifiquei a cliente entre os cadastros encontrados. Informe o WhatsApp completo com DDD.';
  }
  if (matches.length===1) {
    delete draft.clientChoices;
    if (f.cliente_id!==matches[0].id) {delete f.atendimento_id;delete draft.visit;}
    f.cliente_id=matches[0].id;draft.name=matches[0].nome;
  }
  if (f.cliente_id) {
    const visits=store.clientFile(p,f.cliente_id).atendimentos;
    let candidates=visits.filter(v=>normalized.includes(label(v.procedimento)) || (normalized.includes(v.data)&&normalized.includes(v.hora)));
    if (!candidates.length && visits.length===1) candidates=visits;
    if(candidates.length===1){f.atendimento_id=candidates[0].id;draft.visit=candidates[0].procedimento;}
    if(!f.atendimento_id && visits.length===0) return 'Essa cliente ainda precisa de um atendimento registrado. Qual é a cliente do atendimento que você quer lançar?';
  }
  return null;
}
export function createConversation({store,propose,clock=Date.now}){
  const sessions=new Map();
  function session(p){
    const now=clock();
    for (const [key,value] of sessions) if(value.until<=now)sessions.delete(key);
    if (!sessions.has(p.session)) sessions.set(p.session,{until:p.until,seen:new Map(),draft:null});
    return sessions.get(p.session);
  }
  return async function converse(p,{requestId,message},sessionActive){
    store.authorize(p);
    if(typeof message!=='string'||!message.trim()||message.length>2400||typeof requestId!=='string'||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(requestId))throw fault(400,'Pedido inválido.');
    const state=session(p),hash=digest(message),previous=state.seen.get(requestId);
    if(previous){if(previous.hash!==hash)throw fault(409,'Esse pedido já foi usado.');return previous.promise;}
    if(state.busy)throw fault(409,'Aguarde a resposta anterior.');
    if(state.seen.size>=120)throw fault(429,'Abra outra sessão para continuar.');
    let current=state.draft;
    if(current?.id && ['confirmada','cancelada'].includes(JSON.parse(store.get(p,current.id).body).estado_revisao)){current=null;state.draft=null;}
    const intent=intentFor(message);
    if(!current && !intent) return {handled:false};
    async function process(){
      const bridge=await propose(p,{requestId,message},sessionActive);
      if(bridge.status==='review_required')return {handled:true,text:'As conferências do exemplo divergiram. Confira os dados antes de continuar.'};
      if(intent==='saldo'||intent==='exemplo') {
        const value=intent==='exemplo'?bridge.proposal.cents:store.outstanding(p);
        return {handled:true,text:(intent==='exemplo'?'No exemplo fictício, faltam ':'Nos atendimentos desta base de teste, faltam ')+money(value)+' a receber.'};
      }
      if(current?.id)store.invalidate(p,current.id);
      const draft=(!current||intent&&intent!==current.kind)?{kind:intent,fields:{}}:current;
      state.draft=draft;
      const f=draft.fields;
      if(draft.kind==='cadastro')regFields(message,f,draft.waiting);
      else {
        const question=paymentFields(message,draft,store,p);
        if(question)return {handled:true,text:question};
      }
      const absent=types[draft.kind].required.find(k=>k!=='conferencia' && f[k]==null);
      if(absent){draft.waiting=absent; return {handled:true,text:questions[absent]};}
      if(draft.kind==='recebimento')f.conferencia='recebimento_conferido';
      if(!draft.id)draft.id=store.intake(p,[{tipo:draft.kind,campos:f,origem_captura:textSource(message),evidencias:[],depends:[]}]).entidades[0].id;
      const review=store.review(p,draft.id,f);
      const lines=draft.kind==='cadastro'?[f.nome,displayPhone(f.telefone)]:
        [draft.name,draft.visit,money(f.valor_centavos)+' via '+f.meio,f.data.split('-').reverse().join('/')];
      return {handled:true,text:draft.kind==='cadastro'?'Posso cadastrar essa cliente?':'Confira se esse valor entrou e confirme o recebimento.',
        card:{id:draft.id,token:review.token,lines,kind:draft.kind}};
    }
    state.busy=true;
    const promise=process().finally(()=>{state.busy=false;});
    state.seen.set(requestId,{hash,promise});
    return promise;
  };
}
