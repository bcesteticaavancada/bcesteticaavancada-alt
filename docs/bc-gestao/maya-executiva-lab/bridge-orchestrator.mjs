import {setTimeout as pause} from 'node:timers/promises';
import {digest,fault} from './store.mjs';
import {configFor,fixtures,ProviderError,requestProposal} from './bridge-providers.mjs';
import {BridgeLedger,coveredGrant,externalStopped,readPrivateGrant,serverLimit} from './bridge-ledger.mjs';

const modes={local:[],openai:['openai'],gemini:['gemini'],dual:['openai','gemini']};
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const fixtureFor = message => Object.keys(fixtures).find(key=>
  fixtures[key].message.toLocaleLowerCase('pt-BR')===message.trim().toLocaleLowerCase('pt-BR'))??null;

export function createBridge({store,ledgerStore=store,env={},transport,clock=Date.now,sleep=pause,grantSource=()=>readPrivateGrant(env.MAYA_BRIDGE_GRANT_FILE)}){
  const ledger=new BridgeLedger(ledgerStore), pending=new Map();
  const externalOn=()=>env.BC_BRIDGE_LIVE==='AUTHORIZED_SYNTHETIC_ONLY' && !externalStopped(env);
  function authorize(p) {
    const profile=store.profile(p?.id);
    if (!profile || !Number.isFinite(p?.until) || !p?.session) throw fault(403,'Acesso indisponível para este perfil.');
    store.authorize({...p,role:profile.role,active:profile.active});
  }
  function audit(p,id,provider,event) {
    store.event(p,{id,tipo:'ponte_'+provider},event);
  }
  async function ask(name,fixture,id,p,sessionActive){
    const authorizeNow=()=>{authorize(p);if (!sessionActive()) throw fault(401,'Sessão encerrada.');};
    const maxAttempts=1+Math.min(1,serverLimit(env.MAYA_BRIDGE_RETRIES,1));
    for (let attempt=0;attempt<maxAttempts;attempt++) {
      authorizeNow();
      if (!externalOn()) return {reason:'kill',stop:true};
      if (env['MAYA_'+name.toUpperCase()+'_ENABLED']!=='1') return {reason:'disabled'};
      const config=configFor(name,env);
      if (!config) return {reason:'unconfigured'};
      const now=clock();
      const circuit=ledger.open(name,now);
      if (circuit) return {reason:'circuit',stop:circuit==='quota'};
      // An in-memory ledger is only meaningful for deterministic, injected test transports.
      if (!transport && !ledgerStore.persistent) return {reason:'budget',stop:true};
      const grant=coveredGrant(grantSource(),name,config,now);
      if (!grant) return {reason:'coverage',stop:true};
      const limits={dayRequests:serverLimit(env.MAYA_BRIDGE_DAY_REQUESTS),dayTokens:serverLimit(env.MAYA_BRIDGE_DAY_TOKENS),monthMicros:serverLimit(env.MAYA_BRIDGE_MONTH_MICROS)};
      if (!ledger.reserve(digest([id,name,attempt].join('/')),name,grant,limits,now)) return {reason:'budget',stop:true};
      audit(p,id,name,'tentativa');
      try {
        const timeoutMs=Math.min(15000,Math.max(10,serverLimit(env.MAYA_BRIDGE_TIMEOUT_MS,15000)||8000));
        const proposal=await requestProposal(name,config,fixture,{transport,clock,timeoutMs});
        authorizeNow();
        ledger.record(name,null,clock());
        audit(p,id,name,'resposta_validada');
        return {proposal};
      } catch(error) {
        if (!(error instanceof ProviderError)) throw error;
        ledger.record(name,error,clock());
        audit(p,id,name,error.code+(error.status?'_'+error.status:''));
        const retry=['rate','unavailable'].includes(error.code) && attempt+1<maxAttempts && error.waitMs<=5000;
        if (!retry) return {reason:error.code,stop:error.code==='quota'};
        await sleep(Math.max(1000,error.waitMs));
      }
    }
  }
  return async function propose(p,{requestId,message},sessionActive=()=>true){
    authorize(p);
    if (!sessionActive()) throw fault(401,'Sessão encerrada.');
    if (!uuid.test(requestId)||typeof message!=='string'||!message.trim()||message.length>2400) throw fault(400,'Pedido inválido.');
    const id=digest([p.id,p.session,requestId].join('/')), signature=digest(p.session+'\0'+message);
    const active=pending.get(id);
    if (active) {
      if (active.signature!==signature) throw fault(409,'Esse pedido já foi usado para outra mensagem.');
      return active.promise;
    }
    const fixture=fixtureFor(message);
    if (!fixture) {
      audit(p,id,'local','proposta_local');
      return {status:'local',providers:['local'],reasons:[],proposal:null,write_authorized:false};
    }
    const done=ledger.begin(id,signature);
    if (done) return done;
    const expected={intent:fixtures[fixture].intent,cents:fixtures[fixture].cents};
    async function run(){
      const chosen=Object.hasOwn(modes,env.MAYA_BRIDGE_MODE)?env.MAYA_BRIDGE_MODE:'local';
      const answers=[],providers=[],reasons=[];
      if (externalOn()) {
        for (const name of modes[chosen]) {
          const answer=await ask(name,fixture,id,p,sessionActive);
          if (answer.proposal) { answers.push(answer.proposal);providers.push(name); }
          else { reasons.push(answer.reason);audit(p,id,name,answer.reason); }
          if (answer.stop) break;
        }
      }
      authorize(p);
      if (!sessionActive()) throw fault(401,'Sessão encerrada.');
      const review=answers.some(a=>a.intent!==expected.intent||a.cents!==expected.cents);
      const partial=chosen==='dual' && providers.length===1;
      const status=review?'review_required':partial?'degraded':providers.length?'verified':'local';
      const result={status,providers:providers.length?providers:['local'],
        reasons,proposal:expected,write_authorized:false};
      audit(p,id,review?'local':result.providers[0],review?'divergencia':'proposta');
      ledger.finish(id,result);
      return result;
    }
    const promise=run().finally(()=>pending.delete(id));
    pending.set(id,{signature,promise});
    return promise;
  };
}
