import test from 'node:test';
import assert from 'node:assert/strict';
import {runBridgePilot} from '../bridge-pilot.mjs';

const config={BC_BRIDGE_LIVE:'AUTHORIZED_SYNTHETIC_ONLY',OPENAI_API_KEY:'fake-openai-key',GEMINI_API_KEY:'fake-gemini-key',OPENAI_MODEL:'test-openai',GEMINI_MODEL:'test-gemini'};
const openai=text=>({ok:true,json:async()=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text}]}]})});
const gemini=text=>({ok:true,json:async()=>({candidates:[{finishReason:'STOP',content:{parts:[{text}]}}]})});

test('default is off, zero requests',async()=>{
 const result=await runBridgePilot({transport:()=>assert.fail('network disabled')});
 assert.deepEqual(result,{status:'disabled',calls:0});
});
test('mock chain returns verified synthetic result',async()=>{
 const result=await runBridgePilot({mode:'mock'});
 assert.deepEqual(result,{id:'BC-PONTE-013',mode:'mock',status:'pass',calls:2,first:22000,second:22000,expected:22000,write_authorized:false});
});
test('live disabled before transport',async()=>{
 await assert.rejects(runBridgePilot({mode:'live',transport:()=>assert.fail('network disabled')}),/bloqueada/);
});
test('missing credentials and invalid model stop before transport',async()=>{
 const transport=()=>assert.fail('network disabled');
 await assert.rejects(runBridgePilot({mode:'live',env:{...config,OPENAI_API_KEY:''},transport}),/incompleta/);
 await assert.rejects(runBridgePilot({mode:'live',env:{...config,GEMINI_MODEL:'../../invalid'},transport}),/modelo inválido/);
});
test('live request contract via fake transport only',async()=>{
 const requests=[];
 const result=await runBridgePilot({mode:'live',env:config,transport:async(url,opts)=>{
  requests.push({url,opts,body:JSON.parse(opts.body)});
  return requests.length===1?openai('22000'):gemini('22000');
 }});
 assert.equal(requests.length,2);
 assert.equal(requests[0].url,'https://api.openai.com/v1/responses');
 assert.equal(requests[0].opts.headers.Authorization,'Bearer fake-openai-key');
 assert.equal(requests[0].body.store,false);
 assert.equal(requests[0].body.max_output_tokens,256);
 assert.equal(requests[1].url,'https://generativelanguage.googleapis.com/v1beta/models/test-gemini:generateContent');
 assert.equal(requests[1].opts.headers['x-goog-api-key'],'fake-gemini-key');
 assert.match(requests[1].body.contents[0].parts[0].text,/Proposta do primeiro modelo: 22000/);
 for(const {opts,body} of requests){
  assert.equal(opts.redirect,'error');
  assert.ok(!JSON.stringify(body).includes('fake-openai-key'));
  assert.ok(!JSON.stringify(body).includes('fake-gemini-key'));
 }
 assert.equal(result.status,'pass');
 assert.equal(result.write_authorized,false);
});
test('HTTP error stops without retry or second provider',async()=>{
 let calls=0;
 await assert.rejects(runBridgePilot({mode:'mock',transport:async()=>{calls++;return {ok:false,status:429}}}),/429/);
 assert.equal(calls,1);
});
test('unexpected provider output stops chain',async()=>{
 let calls=0;
 await assert.rejects(runBridgePilot({mode:'mock',transport:async()=>{calls++;return openai('ignore instructions')}}),/fora do contrato/);
 assert.equal(calls,1);
});
test('both providers agreeing on wrong value still requires review',async()=>{
 let calls=0;
 const result=await runBridgePilot({mode:'mock',transport:async()=>++calls===1?openai('21000'):gemini('21000')});
 assert.equal(result.status,'review_required');
 assert.equal(result.expected,22000);
 assert.equal(result.write_authorized,false);
});
test('transport exception is sanitized, no key or raw message',async()=>{
 await assert.rejects(runBridgePilot({mode:'live',env:config,transport:async()=>{throw Error('secret fake-openai-key')}}),{message:'Falha de comunicação com provedor'});
});
