import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync,writeFileSync,chmodSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ReviewStore,actorDemo,digest} from '../store.mjs';
import {readPrivateGrant,externalStopped} from '../bridge-ledger.mjs';
import {reserveMaximum} from '../budget.mjs';
import {createBridge} from '../bridge-orchestrator.mjs';
import {fixtures,reservedTokens} from '../bridge-providers.mjs';
import {diagnose} from '../openai-diagnostico.mjs';
import {runBridgePilot} from '../bridge-pilot.mjs';

const keyA='fixture-alpha', keyG='fixture-beta';
const message=fixtures.exemplo.message, expected={intent:'saldo',cents:22000};
const ok=(x)=>({ok:true,json:async()=>x});
const bad=(status,code='',after='')=>({ok:false,status,json:async()=>({error:{code,message:'privado'}}),headers:new Headers(after?{'retry-after':after}:{})});
function answer(url,value=expected){
  const text=JSON.stringify(value);
  return url.includes('openai.com')?ok({status:'completed',output:[{type:'message',content:[{type:'output_text',text}]}]}):
    ok({candidates:[{finishReason:'STOP',content:{parts:[{thought:true,text:'ignorado'},{text}]}}]});
}
function create(t,{mode='openai',reply=answer,overrides={},databasePath,ledgerStore}={}){
  let now=Date.parse('2026-12-01T12:00:00Z');
  const clock=()=>now, store=new ReviewStore({clock,databasePath});
  t.after(()=>store.db.close());
  store.db.prepare('INSERT OR IGNORE INTO profiles VALUES(?,?,1)').run(actorDemo,'admin');
  const actor={...store.profile(actorDemo),session:randomUUID(),until:now+30*86400000};
  const env={BC_BRIDGE_LIVE:'AUTHORIZED_SYNTHETIC_ONLY',MAYA_BRIDGE_MODE:mode,MAYA_OPENAI_ENABLED:'1',MAYA_GEMINI_ENABLED:'1',
    OPENAI_API_KEY:keyA,OPENAI_MODEL:'test-o',GEMINI_API_KEY:keyG,GEMINI_MODEL:'test-g',MAYA_BRIDGE_DAY_REQUESTS:'12',
    MAYA_BRIDGE_DAY_TOKENS:String(reservedTokens*12),MAYA_BRIDGE_MONTH_MICROS:'30',...overrides};
  const grant=(key,model)=>({coverage:'non-billable',reference:'TESTE-016',model,keyDigest:digest(key),expiresAt:'2027-01-01T00:00:00Z',
    coveredRequests:12,coveredTokens:reservedTokens*12,maxRequestMicros:2});
  const grants={openai:grant(keyA,'test-o'),gemini:grant(keyG,'test-g')},calls=[],delays=[];
  const advance=(ms)=>{now+=ms;};
  const propose=createBridge({store,ledgerStore,env,clock,grantSource:()=>grants,
    sleep:async ms=>{delays.push(ms);advance(ms);},
    transport:async(url,options)=>{calls.push({url,options});return reply===answer?answer(url):reply(url,options,calls.length);}
  });
  const run=(requestId=randomUUID(),text=message,p=actor)=>propose(p,{requestId,message:text});
  return {store,actor,env,grants,calls,delays,advance,propose,run};
}
test('OpenAI independente usa Responses e JSON fechado sem credencial Gemini',async t=>{
  const a=create(t,{overrides:{GEMINI_API_KEY:'',MAYA_GEMINI_ENABLED:'0'}});
  assert.deepEqual((await a.run()).providers,['openai']);
  assert.equal(a.calls.length,1);
  const [{url,options}]=a.calls;
  assert.equal(url,'https://api.openai.com/v1/responses');
  const body=JSON.parse(options.body);
  assert.equal(body.store,false);assert.equal(body.text.format.strict,true);assert.equal(body.max_output_tokens,256);
  assert.equal(options.headers.Authorization,'Bearer '+keyA);assert.equal(options.redirect,'error');
  assert.ok(!body.input.includes(keyA));
});
test('Gemini independente e dual com instruções cegas entre provedores',async t=>{
  const g=create(t,{mode:'gemini',overrides:{OPENAI_API_KEY:''}});
  assert.deepEqual((await g.run()).providers,['gemini']);
  assert.match(g.calls[0].url,/test-g:generateContent$/);
  const d=create(t,{mode:'dual'});assert.deepEqual((await d.run()).providers,['openai','gemini']);
  const second=JSON.parse(d.calls[1].options.body);
  assert.equal(second.generationConfig.responseMimeType,'application/json');
  assert.ok(!second.contents[0].parts[0].text.includes('22000'));assert.ok(!d.calls[1].url.includes(keyG));
});
test('desligado, local, kill global e texto do usuário nunca saem',async t=>{
  for(const overrides of [{BC_BRIDGE_LIVE:''},{MAYA_BRIDGE_MODE:'local'},{MAYA_BRIDGE_KILL:'1'},{MAYA_OPENAI_ENABLED:'0'}]){
    const a=create(t,{overrides});assert.deepEqual((await a.run()).providers,['local']);assert.equal(a.calls.length,0);
  }
  const a=create(t);const r=await a.run(randomUUID(),'Maya, cadastre Cliente de Teste, telefone fictício');
  assert.equal(r.proposal,null);assert.equal(r.write_authorized,false);assert.equal(a.calls.length,0);
});
test('perfil inativo, revogado ou sem acesso bloqueia antes de chamar e antes de devolver cache',async t=>{
  const a=create(t);const id=randomUUID();await a.run(id);
  a.store.db.prepare("UPDATE profiles SET role='admin_criacao' WHERE id=?").run(actorDemo);
  await assert.rejects(a.run(id),e=>e.status===403);await assert.rejects(a.run(),e=>e.status===403);
  a.store.db.prepare("UPDATE profiles SET role='admin',active=0 WHERE id=?").run(actorDemo);
  await assert.rejects(a.run(),e=>e.status===403);
  assert.equal(a.calls.length,1);
});
test('503 ou auth de um provedor deixam o outro independente',async t=>{
  const a=create(t,{mode:'dual',reply:(u)=>u.includes('openai.com')?bad(503):answer(u)});
  const r=await a.run();assert.equal(r.status,'degraded');assert.deepEqual(r.providers,['gemini']);assert.deepEqual(r.reasons,['unavailable']);
  for (const status of [401,403]) {
    const b=create(t,{reply:()=>bad(status),overrides:{MAYA_BRIDGE_RETRIES:'1'}});
    assert.deepEqual((await b.run()).providers,['local']);await b.run();assert.equal(b.calls.length,1);assert.deepEqual(b.delays,[]);
  }
});
test('rate limit retenta com espaçamento e cobra cada tentativa do limite conservador',async t=>{
  const a=create(t,{reply:(u,_,n)=>n===1?bad(429,'rate_limit_exceeded','2'):answer(u),overrides:{MAYA_BRIDGE_RETRIES:'1'}});
  assert.deepEqual((await a.run()).providers,['openai']);assert.deepEqual(a.delays,[2000]);
  assert.equal(a.store.db.prepare('SELECT sum(units) AS v FROM quota').get().v,2*reservedTokens);
  const b=create(t,{reply:()=>bad(503,'','120'),overrides:{MAYA_BRIDGE_RETRIES:'1'}});
  await b.run();assert.equal(b.calls.length,1);
});
test('429 financeiro ou indefinido encerra a cadeia, inclusive na requisição seguinte',async t=>{
  for(const code of ['insufficient_quota','']){
    const a=create(t,{mode:'dual',reply:()=>bad(429,code),overrides:{MAYA_BRIDGE_RETRIES:'1'}});
    assert.deepEqual((await a.run()).reasons,['quota']);await a.run();assert.equal(a.calls.length,1);assert.deepEqual(a.delays,[]);
  }
});
test('circuito 503 abre, descansa e deixa tentar de novo',async t=>{
  const a=create(t,{reply:(u,_,n)=>n<=2?bad(503):answer(u)});
  await a.run();await a.run();assert.deepEqual((await a.run()).reasons,['circuit']);assert.equal(a.calls.length,2);
  a.advance(30001);assert.deepEqual((await a.run()).providers,['openai']);
});
test('deadline inclui conexão e leitura do corpo; erros de transporte não aparecem no resultado nem na auditoria',async t=>{
  const slow=create(t,{reply:()=>ok(new Promise(()=>{})),overrides:{MAYA_BRIDGE_TIMEOUT_MS:'15'}});
  assert.deepEqual((await slow.run()).reasons,['timeout']);
  const a=create(t,{reply:()=>{throw Error('segredo:'+keyA);}});const r=await a.run();
  const logged=JSON.stringify([r,a.store.history(a.actor),a.store.db.prepare('SELECT * FROM bridge_tasks').all()]);
  for(const secret of [keyA,keyG,'segredo:',message])assert.ok(!logged.includes(secret));
});
test('estrutura ou divergência não viram gravação ou dados de negócio',async t=>{
  const a=create(t,{reply:u=>answer(u,{...expected,gravar:true})});
  assert.deepEqual((await a.run()).reasons,['contract']);
  const b=create(t,{mode:'dual',reply:u=>answer(u,u.includes('openai')?expected:{intent:'saldo',cents:42})});
  const r=await b.run();assert.equal(r.status,'review_required');assert.equal(r.write_authorized,false);
  assert.equal(b.store.db.prepare('SELECT count(*) AS n FROM records').get().n,0);
});
test('orçamento, contagem e tokens compartilhados, inclusive com a reserva anterior da Maya',async t=>{
  for(const overrides of [{MAYA_BRIDGE_DAY_REQUESTS:'1'},{MAYA_BRIDGE_DAY_TOKENS:String(reservedTokens)},{MAYA_BRIDGE_MONTH_MICROS:'2'}]){
    const a=create(t,{mode:'dual',overrides});const r=await a.run();
    assert.deepEqual(r.providers,['openai']);assert.deepEqual(r.reasons,['budget']);await a.run();assert.equal(a.calls.length,1);
  }
  const b=create(t,{overrides:{MAYA_BRIDGE_MONTH_MICROS:'5'}});
  reserveMaximum(b.store,{key:digest('reserva anterior'),units:1,micros:4},{dayUnits:100000,monthMicros:5},new Date('2026-12-01T12:00:00Z'));
  assert.deepEqual((await b.run()).reasons,['budget']);assert.equal(b.calls.length,0);
});
test('cobertura precisa pertencer à credencial e modelo, estar vigente e comportar o volume',async t=>{
  for(const change of [{coverage:'prepaid'},{keyDigest:'outro'},{model:'outro'},{expiresAt:'2026-11-01'},{coveredTokens:100},{coveredRequests:0}]){
    const a=create(t);Object.assign(a.grants.openai,change);await a.run();assert.equal(a.calls.length,0);
  }
  const a=create(t);a.grants.openai.coveredRequests=1;await a.run();a.advance(86400000);await a.run();assert.equal(a.calls.length,1);
});
test('mesma requisição concorrente reutiliza o resultado e o orçamento sobrevive a reabertura',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'maya-016-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'quota.sqlite');
  const a=create(t,{databasePath:path,overrides:{MAYA_BRIDGE_DAY_REQUESTS:'1'}}),id=randomUUID();
  const [x,y]=await Promise.all([a.run(id),a.run(id)]);assert.deepEqual(x,y);assert.equal(a.calls.length,1);
  await assert.rejects(a.run(id,fixtures.cadastro.message),e=>e.status===409);
  const b=create(t,{databasePath:path,overrides:{MAYA_BRIDGE_DAY_REQUESTS:'1'}});
  assert.deepEqual((await b.run()).reasons,['budget']);assert.equal(b.calls.length,0);
});
test('logout e kill durante a espera impedem nova chamada',async t=>{
  const a=create(t,{reply:()=>bad(503),overrides:{MAYA_BRIDGE_RETRIES:'1'}});
  let active=true;
  const on=createBridge({store:a.store,env:a.env,grantSource:()=>a.grants,clock:()=>Date.parse('2026-12-01T12:00:00Z'),
    transport:async()=>bad(503),sleep:async()=>{active=false;}});
  await assert.rejects(on(a.actor,{requestId:randomUUID(),message},()=>active),e=>e.status===401);
  const b=create(t,{mode:'dual',reply:(u)=>{b.env.MAYA_BRIDGE_KILL='1';return answer(u);}});
  await b.run();assert.equal(b.calls.length,1);
});
test('diagnóstico usa apenas GET /models e nunca inventa saldo ou inicia inferência',async()=>{
  let calls=0;
  const r=await diagnose({OPENAI_API_KEY:keyA,OPENAI_MODEL:'disponivel'},{
    transport:async(u,o)=>{calls++;assert.equal(u,'https://api.openai.com/v1/models');assert.equal(o.method,'GET');assert.equal(o.body,undefined);return ok({data:[{id:'disponivel'}]});}
  });
  assert.equal(calls,1);assert.equal(r.autenticacao,'ok');assert.deepEqual(r.modelos,['disponivel']);assert.equal(r.geracoes,0);
  await assert.rejects(diagnose({},{transport:()=>assert.fail('nenhum GET')}),{code:'missing_key'});
});
test('contrato legado não consegue ativar rede ou encaminhar a chave instalada',async()=>{
  const env={BC_BRIDGE_LIVE:'AUTHORIZED_SYNTHETIC_ONLY',OPENAI_API_KEY:keyA,GEMINI_API_KEY:keyG,OPENAI_MODEL:'a',GEMINI_MODEL:'b'};
  await assert.rejects(runBridgePilot({mode:'live',env}),/bloqueada/);
  await assert.rejects(runBridgePilot({mode:'live',env,transport:async(u,o)=>{
    assert.ok(!JSON.stringify(o).includes(keyA));assert.ok(!JSON.stringify(o).includes(keyG));return bad(401);
  }}),/401/);
});

test('a prova de cobertura pertence ao servidor; a trava em arquivo fecha o diagnóstico e a próxima geração',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'maya-grant-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const privateFile=join(dir,'grant'),alias=join(dir,'alias'),stop=join(dir,'kill');
  writeFileSync(privateFile,JSON.stringify({teste:true}),{mode:0o600});
  assert.deepEqual(readPrivateGrant(privateFile),{teste:true});
  symlinkSync(privateFile,alias);assert.equal(readPrivateGrant(alias),null);
  chmodSync(privateFile,0o644);assert.equal(readPrivateGrant(privateFile),null);
  const a=create(t,{overrides:{MAYA_BRIDGE_KILL_FILE:stop}});
  assert.equal(externalStopped(a.env),false);await a.run();
  writeFileSync(stop,'');assert.equal(externalStopped(a.env),true);
  await a.run();assert.equal(a.calls.length,1);
  await assert.rejects(diagnose(a.env,{transport:()=>assert.fail('bloqueado')}),{code:'kill'});
});
test('nenhuma credencial, cobrança ou texto arbitrário em um resultado persistido',async t=>{
  const a=create(t);await a.run(randomUUID(),'Cadastro pessoal não canônico da conversa de teste');
  assert.equal(a.store.db.prepare('SELECT count(*) n FROM bridge_tasks').get().n,0);
  await a.run();
  for(const table of ['audit','quota','bridge_calls','bridge_tasks','bridge_circuits']){
    const value=JSON.stringify(a.store.db.prepare('SELECT * FROM '+table).all());
    for(const secret of [keyA,keyG,'Cadastro pessoal',message])assert.ok(!value.includes(secret));
  }
});
