import assert from 'node:assert/strict';
import {request} from 'node:http';
import {test} from 'node:test';
import {startLab} from '../server.mjs';

const preview='https://8080-cs-bc-ficticia.test-region.cloudshell.dev';
const host=new URL(preview).host;
const other='https://8080-cs-outra.test-region.cloudshell.dev';

// The transport is always loopback. Headers below model what reaches the HTTP listener.
function send(lab,path,{headers={},data}={}){
 return new Promise((resolve,reject)=>{
  const req=request(lab.localOrigin+path,{
   method:data===undefined?'GET':'POST',
   headers:{'Content-Type':'application/json',...headers}
  },res=>{
   res.resume();
   res.on('end',()=>resolve({status:res.statusCode,headers:res.headers}));
  });
  req.on('error',reject);
  req.end(data===undefined?undefined:JSON.stringify(data));
 });
}
async function setup(t,options={}){
 const lab=await startLab({previewOrigin:preview,...options});
 t.after(lab.close);
 return lab;
}

test('configuração de prévia exige uma única origem HTTPS da porta 8080',async()=>{
 for(const value of ['', 'https://*.cloudshell.dev',preview.replace('8080-','8081-'),
   preview.replace('https:','http:'),preview+':444',preview+'/extra',preview+'?q=1',
   preview+'#ticket',preview.replace('://','://user@'),preview+'.example.invalid',preview+','+other]){
  await assert.rejects(startLab({previewOrigin:value}),/MAYA_LAB_PREVIEW_ORIGIN/);
 }
});

test('aceita a origem exata com Host preservado ou reescrito para o listener',async t=>{
 const lab=await setup(t,{previewOrigin:preview+'/'});
 assert.equal(lab.origin,preview);
 const local=new URL(lab.localOrigin);
 for(const authority of [host,host+':443',local.host,'localhost:'+local.port]){
  const headers={host:authority,origin:preview};
  assert.equal((await send(lab,'/app.mjs',{headers})).status,200);
  const login=await send(lab,'/api/session',{headers,data:{ticket:lab.issue()}});
  assert.equal(login.status,200);
  const [cookie]=login.headers['set-cookie'];
  assert.match(cookie,/^__Host-maya_lab=[a-f0-9]{64};/);
  for(const flag of ['Secure','HttpOnly','SameSite=Strict','Path=/','Max-Age=2700'])assert.ok(cookie.split('; ').includes(flag));
  assert.doesNotMatch(cookie,/Domain=/i);
  assert.equal((await send(lab,'/api/cash',{headers:{...headers,cookie:cookie.split(';')[0]},data:{}})).status,200);
 }
});

test('outras origens, Host e cabeçalhos encaminhados não autorizam pedidos',async t=>{
 const lab=await setup(t);
 const forwarded={forwarded:'host='+host+';proto=https','x-forwarded-host':host,
  'x-forwarded-proto':'https','x-forwarded-port':'443','x-forwarded-origin':preview};
 const ticket=lab.issue();
 for(const headers of [
  {host:new URL(other).host,origin:preview},{host:host+':80',origin:preview},
  {host,origin:other},{host,origin:lab.localOrigin},{host,origin:'null'},{host},
  {host,origin:[preview,other]},{host:host+', '+new URL(other).host,origin:preview}
 ]){
  const response=await send(lab,'/api/session',{headers:{...forwarded,...headers},data:{ticket}});
  assert.equal(response.status,403);
  assert.equal(response.headers['set-cookie'],undefined);
  assert.equal(response.headers['access-control-allow-origin'],undefined);
 }
 assert.equal((await send(lab,'/',{headers:{...forwarded,host:new URL(other).host}})).status,403);
 assert.equal((await send(lab,'/api/session',{headers:{host,origin:preview},data:{ticket}})).status,200);
});

test('código de uso único vence aos 300 s, sessão aos 45 min e logout revoga o cookie',async t=>{
 let now=Date.now();
 const lab=await setup(t,{clock:()=>now}),headers={host,origin:preview};
 const session=ticket=>send(lab,'/api/session',{headers,data:{ticket}});
 const cash=cookie=>send(lab,'/api/cash',{headers:{...headers,cookie},data:{}});
 const expiring=lab.issue(),usable=lab.issue();
 now+=299999;
 const login=await session(usable);
 assert.equal(login.status,200);
 assert.equal((await session(usable)).status,401);
 now++;
 assert.equal((await session(expiring)).status,401);
 const cookie=login.headers['set-cookie'][0].split(';')[0];
 now+=45*60000-2;
 assert.equal((await cash(cookie)).status,200);
 now++;
 assert.equal((await cash(cookie)).status,401);
 const fresh=(await session(lab.issue())).headers['set-cookie'][0].split(';')[0];
 const logout=await send(lab,'/api/logout',{headers:{...headers,cookie:fresh},data:{}});
 assert.equal(logout.status,200);
 assert.match(logout.headers['set-cookie'][0],/^__Host-maya_lab=; .*Max-Age=0; Secure$/);
 assert.equal((await cash(fresh)).status,401);
});

test('modo padrão ignora o proxy e continua aceitando somente loopback',async t=>{
 const lab=await setup(t,{previewOrigin:undefined});
 assert.equal(lab.origin,lab.localOrigin);
 const ticket=lab.issue(),data={ticket};
 assert.equal((await send(lab,'/',{headers:{host}})).status,403);
 assert.equal((await send(lab,'/api/session',{headers:{origin:preview},data})).status,403);
 const login=await send(lab,'/api/session',{headers:{origin:lab.origin},data});
 assert.equal(login.status,200);
 assert.match(login.headers['set-cookie'][0],/^maya_lab=/);
});
