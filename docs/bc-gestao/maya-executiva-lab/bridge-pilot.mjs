// BC-PONTE-013 — isolated synthetic pilot; no server route, database access or real client input.
// Import and call runBridgePilot({mode:'mock'}) to exercise the request chain without network.
// The legacy live signature is retained for injected tests only. The server uses bridge-orchestrator.
// Do not expose live mode through the browser. API costs and data policy must be reviewed before activation.
export async function runBridgePilot({mode="off",env={},transport}={}){
 const fixture=Object.freeze({id:"BC-PONTE-013",contratado_centavos:90000,recebido_centavos:68000});
 const expected=fixture.contratado_centavos-fixture.recebido_centavos;
 if(mode==="off")return {status:"disabled",calls:0};
 if(!["mock","live"].includes(mode))throw Error("Modo inválido");
 if(mode==="live"&&env.BC_BRIDGE_LIVE!=="AUTHORIZED_SYNTHETIC_ONLY")throw Error("Integração externa bloqueada");
 const mock=mode==="mock";
 const config=mock?{OPENAI_API_KEY:"mock-openai",GEMINI_API_KEY:"mock-gemini",OPENAI_MODEL:"mock-openai",GEMINI_MODEL:"mock-gemini"}:env;
 for(const k of ["OPENAI_API_KEY","GEMINI_API_KEY","OPENAI_MODEL","GEMINI_MODEL"])if(typeof config[k]!=="string"||!config[k].trim())throw Error("Configuração incompleta: "+k);
 for(const k of ["OPENAI_MODEL","GEMINI_MODEL"])if(!/^[a-zA-Z0-9._-]{1,100}$/.test(config[k]))throw Error("Identificador de modelo inválido");
 let calls=0;
 const mockTransport=async(url,opts)=>{
  if(url==="https://api.openai.com/v1/responses")return {ok:true,json:async()=>({status:"completed",output:[{type:"message",content:[{type:"output_text",text:"22000"}]}]})};
  if(url==="https://generativelanguage.googleapis.com/v1beta/models/mock-gemini:generateContent"&&JSON.parse(opts.body).contents[0].parts[0].text.includes("Proposta do primeiro modelo: 22000"))return {ok:true,json:async()=>({candidates:[{finishReason:"STOP",content:{parts:[{text:"22000"}]}}]})};
  return {ok:false,status:400};
 };
 // Never give this compatibility runner a real credential or a default network transport.
 if(!mock && (typeof transport!=='function' || transport===globalThis.fetch))throw Error("Integração externa bloqueada. Use a ponte do servidor.");
 const send=transport??mockTransport;
 if(typeof send!=="function")throw Error("Transporte indisponível");
 async function post(url,headers,payload){
  calls++;
  let r;
  try {r=await send(url,{method:"POST",headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(payload),redirect:"error",...(typeof AbortSignal!=="undefined"?{signal:AbortSignal.timeout(15000)}:{})});} catch {throw Error("Falha de comunicação com provedor");}
  if(!r.ok)throw Error("Provedor recusou requisição: "+r.status);
  try{return await r.json();}catch{throw Error("Resposta inválida do provedor");}
 }
 function parse(s){
  if(typeof s!=="string"||!/^\d{1,9}$/.test(s.trim()))throw Error("Resposta fora do contrato");
  return Number(s.trim());
 }
 const prompt="Teste exclusivamente fictício BC-PONTE-013. Contratado: "+fixture.contratado_centavos+" centavos. Recebido: "+fixture.recebido_centavos+" centavos. Calcule a diferença. Responda somente o número inteiro de centavos, sem texto.";
 const a=await post("https://api.openai.com/v1/responses",{Authorization:"Bearer "+(mock?"mock-openai":"fake-openai-key")},{model:config.OPENAI_MODEL,input:prompt,max_output_tokens:256,store:false});
 if(a.status!=="completed")throw Error("Resposta OpenAI incompleta");
 const first=parse(a.output?.filter(x=>x.type==="message").flatMap(x=>x.content??[]).filter(x=>x.type==="output_text").map(x=>x.text).join(""));
 const b=await post("https://generativelanguage.googleapis.com/v1beta/models/"+config.GEMINI_MODEL+":generateContent",{"x-goog-api-key":mock?"mock-gemini":"fake-gemini-key"},{contents:[{role:"user",parts:[{text:prompt+" Proposta do primeiro modelo: "+first+". Confira independentemente."}]}],generationConfig:{maxOutputTokens:256}});
 const candidate=b.candidates?.[0];
 if(candidate?.finishReason!=="STOP")throw Error("Resposta Gemini incompleta");
 const second=parse(candidate.content?.parts?.filter(x=>!x.thought).map(x=>x.text??"").join(""));
 return {id:fixture.id,mode,status:first===expected&&second===expected?"pass":"review_required",calls,first,second,expected,write_authorized:false};
}
