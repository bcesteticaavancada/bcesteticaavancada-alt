import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startLab} from '../server.mjs';
import {ReviewStore,actorDemo,digest} from '../store.mjs';

async function session(t){
  const store=new ReviewStore(), app=await startLab({store,bridgeOptions:{env:{},transport:()=>assert.fail('network')}});
  t.after(app.close);
  async function post(path,body={},cookie,origin=app.origin){
    const r=await fetch(app.origin+'/api/'+path,{method:'POST',headers:{origin,'content-type':'application/json',...(cookie?{cookie}:{})},body:JSON.stringify(body)});
    return {status:r.status,body:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};
  }
  const {cookie}=await post('session',{ticket:app.issue()});
  const turn=(message,requestId=randomUUID())=>post('conversation',{message,requestId},cookie);
  return {store,app,cookie,post,turn};
}
test('chat local pergunta o mínimo, corrige, invalida a autorização antiga e confirma uma única ficha',async t=>{
  const {store,cookie,post,turn}=await session(t);
  let answer=await turn('Maya, cadastra uma cliente para mim.');
  assert.equal(answer.body.text,'Qual é o nome completo da cliente?');
  answer=await turn('Íris Exemplo');assert.match(answer.body.text,/WhatsApp/);
  const id=randomUUID();
  const [a,b]=await Promise.all([turn('(31) 90000-1111',id),turn('(31) 90000-1111',id)]);
  assert.deepEqual(a.body,b.body);assert.deepEqual(a.body.card.lines,['Íris Exemplo','(31) 90000-1111']);
  assert.equal(store.db.prepare('SELECT count(*) n FROM records').get().n,0);
  const {id:op,token}=a.body.card;
  assert.equal((await post('invalidate',{id:op},cookie)).status,200);
  const fixed=await turn('Íris Exemplo Silva');assert.equal(fixed.body.card.lines[0],'Íris Exemplo Silva');
  assert.equal((await post('confirm',{id:op,token},cookie)).status,403);
  const save=()=>post('confirm',{id:op,token:fixed.body.card.token},cookie);
  const [first,second]=await Promise.all([save(),save()]);assert.equal(first.status,200);
  assert.equal(first.body.referencia_homologacao,second.body.referencia_homologacao);
  const file=await post('client',{id:first.body.referencia_homologacao},cookie);
  assert.equal(file.body.nome,'Íris Exemplo Silva');
  assert.equal(store.db.prepare('SELECT count(*) n FROM records').get().n,1);
});
test('pagamento retroativo com correção, saldo calculado dos registros confirmados e replay',async t=>{
  const {store,cookie,post,turn}=await session(t);
  const p={...store.profile(actorDemo),session:randomUUID(),until:Date.now()+30000};
  const source={modalidade:'texto',mime_type:'text/plain',sha256_arquivo:digest('teste de caixa'),motor_utilizado:'parser_texto_local',processado_100_local:true,confianca_global:null};
  const write=(tipo,campos)=>{
    const op=store.intake(p,[{tipo,campos,origem_captura:source,evidencias:[],depends:[]}]).entidades[0];
    const {token}=store.review(p,op.id,campos);return store.confirm(p,op.id,token).referencia_homologacao;
  };
  const cliente_id=write('cadastro',{nome:'Íris Exemplo',telefone:'31900001111'});
  write('atendimento',{cliente_id,procedimento:'Limpeza de pele',profissional:'Ana Exemplo',data:'2026-10-10',hora:'10:00',contratado_centavos:90000});
  assert.match((await turn('Maya, quanto falta receber?')).body.text,/900,00/);
  assert.match((await turn('Maya, lança esse pagamento.')).body.text,/cliente/i);
  const r=await turn('Íris Exemplo pagou R$ 600 via Pix em 15/10/2026');
  assert.equal(r.status,200);assert.match(r.body.card.lines.join(' '),/600,00.*15\/10\/2026/);
  const corrected=await turn('O valor é R$ 680');assert.match(corrected.body.card.lines.join(' '),/680,00/);
  assert.match((await turn('Maya, quanto falta receber?')).body.text,/900,00/);
  const card=corrected.body.card;
  const payload={id:card.id,token:card.token};
  const [x,y]=await Promise.all([post('confirm',payload,cookie),post('confirm',payload,cookie)]);
  assert.equal(x.status,200);assert.equal(x.body.referencia_homologacao,y.body.referencia_homologacao);
  assert.match((await turn('Maya, quanto falta receber?')).body.text,/220,00/);
  const rows=store.db.prepare("SELECT body FROM records WHERE kind='recebimento'").all().map(r=>JSON.parse(r.body));
  assert.equal(rows.length,1);assert.equal(rows[0].data,'2026-10-15');assert.equal(rows[0].valor_centavos,68000);
});
test('a rota privada rejeita modelo, papel e autorização do cliente; preserva a via existente para pedidos compostos',async t=>{
  const {app,cookie,post,turn}=await session(t);
  const request={requestId:randomUUID(),message:'Maya, quanto falta receber?'};
  assert.equal((await post('conversation',request)).status,401);
  assert.equal((await post('conversation',request,cookie,'https://example.invalid')).status,403);
  for(const extra of [{mode:'dual'},{gravar:true},{kind:'aprovar'},{env:{}}])
    assert.equal((await post('conversation',{...request,...extra},cookie)).status,400);
  const denied=await post('session',{ticket:app.issue(randomUUID(),'admin_criacao')});
  assert.equal((await post('conversation',request,denied.cookie)).status,403);
  assert.equal((await turn('Cadastre. Nome: Íris Exemplo; realizou um procedimento de R$ 900, pagou R$ 680 e precisa de retorno.')).body.handled,false);
  assert.equal((await fetch(app.origin+'/bridge-providers.mjs')).status,404);
});

test('homônimos: preserva pagamento, limita a escolha às candidatas e exige confirmação',async t=>{
  const {store,cookie,post,turn}=await session(t);
  const p={...store.profile(actorDemo),session:randomUUID(),until:Date.now()+30000};
  const source={modalidade:'texto',mime_type:'text/plain',sha256_arquivo:digest('homônimos fictícios'),motor_utilizado:'parser_texto_local',processado_100_local:true,confianca_global:null};
  const write=(tipo,campos,homonimo=false)=>{
    const op=store.intake(p,[{tipo,campos,origem_captura:source,evidencias:[],depends:[]}]).entidades[0];
    const {token}=store.review(p,op.id,campos,{homonimo});return store.confirm(p,op.id,token).referencia_homologacao;
  };
  const a=write('cadastro',{nome:'Íris Exemplo',telefone:'31900001111'});
  const b=write('cadastro',{nome:'Íris Exemplo',telefone:'31900002222'},true);
  const c=write('cadastro',{nome:'Íris Exemplo',telefone:'31911112222'},true);
  const other=write('cadastro',{nome:'Outra Exemplo',telefone:'31900003333'});
  for(const cliente_id of [a,b,c,other])write('atendimento',{cliente_id,procedimento:'Limpeza de pele',profissional:'Ana Exemplo',data:'2026-10-10',hora:'10:00',contratado_centavos:90000});
  let response=await turn('Íris Exemplo pagou R$ 680 via Pix em 15/10/2026');
  assert.match(response.body.text,/final do WhatsApp/);assert.equal(response.body.card,undefined);
  response=await turn('3333');
  assert.match(response.body.text,/Não identifiquei/);assert.equal(response.body.card,undefined);
  response=await turn('2222');
  assert.match(response.body.text,/WhatsApp completo/);assert.equal(response.body.card,undefined);
  response=await turn('(31) 90000-2222');
  assert.equal(response.status,200);
  assert.match(response.body.card.lines.join(' '),/680,00.*15\/10\/2026/);
  assert.equal(store.db.prepare("SELECT count(*) n FROM records WHERE kind='recebimento'").get().n,0);
  const payload={id:response.body.card.id,token:response.body.card.token};
  const [first,second]=await Promise.all([post('confirm',payload,cookie),post('confirm',payload,cookie)]);
  assert.equal(first.status,200);assert.equal(first.body.referencia_homologacao,second.body.referencia_homologacao);
  const rows=store.db.prepare("SELECT body FROM records WHERE kind='recebimento'").all().map(row=>JSON.parse(row.body));
  assert.equal(rows.length,1);assert.equal(rows[0].cliente_id,b);assert.equal(rows[0].valor_centavos,68000);assert.equal(rows[0].data,'2026-10-15');
});
