import { hasUsableSpeech, tokenLimit } from './voice-quality.mjs';

const root=new URL('/assets/voice/',self.location.origin).href;
const nativeFetch=self.fetch.bind(self);
const tell=(type,details={})=>self.postMessage({type,...details});
let phase='idle', modelRun, backend='wasm',cache;
const files=new Map(),memory=new Map();
function asResponse(bytes,file){
  const mime=file.path.endsWith('.wasm')?'application/wasm':file.path.endsWith('.mjs')?'text/javascript':file.path.endsWith('.json')?'application/json':'application/octet-stream';
  return new Response(bytes,{headers:{'Content-Type':mime,'Content-Length':String(file.bytes)}});
}
async function matches(bytes,file){
  if(bytes.byteLength!==file.bytes)return false;
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  return hash===file.sha256;
}
async function provision(model){
  const safeGet=url=>nativeFetch(url,{method:'GET',credentials:'same-origin',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'});
  const response=await safeGet(root+'manifest.json');
  if(!response.ok)throw Error('assets');
  const manifest=await response.json();
  if(!/^[\w.-]{1,100}$/.test(manifest.version)||!Array.isArray(manifest.files))throw Error('assets');
  for(const file of manifest.files.filter(f=>f.group==='shared'||f.group===model)){
    const url=new URL(file.path,root);
    if(!url.href.startsWith(root)||url.search||url.hash||!/^[a-f0-9]{64}$/.test(file.sha256)||
       !Number.isSafeInteger(file.bytes)||file.bytes<1||file.bytes>100_000_000)throw Error('assets');
    files.set(url.href,file);
  }
  if(!files.has(root+'models/whisper-'+model+'/onnx/encoder_model_quantized.onnx'))throw Error('assets');
  try{cache=await self.caches.open('bc-maya-voz-'+manifest.version);}catch{}
  let fetchedBytes=0,cachedBytes=0;
  for(const [url,file] of files){
    let bytes;
    if(cache){
      try{
        const cached=await cache.match(url);
        if(cached){
          const data=await cached.arrayBuffer();
          if(await matches(data,file)){bytes=data;cachedBytes+=data.byteLength;}
          else await cache.delete(url);
        }
      }catch{}
    }
    if(!bytes){
      const res=await safeGet(url);
      if(!res.ok)throw Error('assets');
      bytes=await res.arrayBuffer();
      if(!await matches(bytes,file))throw Error('integrity');
      fetchedBytes+=bytes.byteLength;
      if(cache){try{await cache.put(url,asResponse(bytes,file));}catch{memory.set(url,bytes);}}
    }
    if(!cache)memory.set(url,bytes);
    tell('progress',{fetchedBytes,cachedBytes});
  }
  return {fetchedBytes,cachedBytes};
}
// During initialization the libraries can only read model files already checked above.
// No requests are made for absent optional configuration files or for recorder data.
self.fetch=async(input,init={})=>{
  const req=new Request(input instanceof Request?input:new URL(input,self.location.origin),init);
  const url=new URL(req.url);
  if(req.method!=='GET'||req.body||!url.href.startsWith(root)||url.username||url.password)throw Error('network');
  const file=files.get(url.href);
  if(!file)return new Response(null,{status:404});
  if(memory.has(url.href))return asResponse(memory.get(url.href),file);
  const cached=await cache?.match(url.href);
  if(!cached)throw Error('assets');
  return cached;
};
for(const name of ['XMLHttpRequest','WebSocket','EventSource','WebTransport']){
  if(name in self)Object.defineProperty(self,name,{value:class{constructor(){throw Error('network');}}});
}
async function prepare(model,preferGPU){
  if(phase!=='idle'||!['tiny','base'].includes(model))throw Error('state');
  phase='preparing';tell('phase',{name:'assets'});const t=performance.now();
  const counts=await provision(model);
  const start=performance.now();tell('phase',{name:'model',ms:start-t,...counts});
  const {env,pipeline}=await import('/assets/voice/runtime/transformers.mjs');
  env.allowRemoteModels=false;env.allowLocalModels=true;env.localModelPath=root+'models/';
  env.useBrowserCache=false;env.useFSCache=false;
  Object.assign(env.backends.onnx.wasm,{numThreads:1,proxy:false,wasmPaths:{
    mjs:root+'ort/ort-wasm-simd-threaded.jsep.mjs',wasm:root+'ort/ort-wasm-simd-threaded.jsep.wasm'}});
  const open=device=>pipeline('automatic-speech-recognition','whisper-'+model,{device,dtype:'q8',local_files_only:true});
  if(preferGPU&&self.navigator.gpu){
    try{if(await self.navigator.gpu.requestAdapter()){modelRun=await open('webgpu');backend='webgpu';}}
    catch{throw Error('gpu');}
  }
  modelRun??=await open('wasm');
  phase='ready';tell('ready',{backend,ms:performance.now()-start,assetMs:start-t,...counts});
}
async function decode(pcm){
  if(phase!=='ready'||!(pcm instanceof Float32Array)||pcm.length<4000||pcm.length>960000)throw Error('audio');
  phase='working';const start=performance.now();
  try{
    let peak=0;
    for(const v of pcm){if(!Number.isFinite(v))throw Error('audio');peak=Math.max(peak,Math.abs(v));}
    if(peak<0.001)throw Error('silence');
    const output=await modelRun(pcm,{language:'portuguese',task:'transcribe',return_timestamps:false,
      chunk_length_s:20,stride_length_s:3,do_sample:false,max_new_tokens:tokenLimit(pcm.length)});
    const text=output?.text?.trim();
    if(!hasUsableSpeech(text,pcm.length))throw Error('unintelligible');
    phase='ready';tell('transcript',{text:text.slice(0,2400),backend,ms:performance.now()-start});
  }finally{pcm.fill(0);}
}
self.onmessage=async({data})=>{
  try{
    if(data?.type==='prepare')await prepare(data.model??'tiny',data.backend==='webgpu');
    else if(data?.type==='transcribe')await decode(data.pcm);
    else throw Error('state');
  }catch(e){
    const code=['assets','integrity','silence','audio','gpu','unintelligible','state'].includes(e?.message)?e.message:'engine';
    phase=['silence','unintelligible','audio'].includes(code)&&modelRun?'ready':'failed';
    tell('error',{code});
  }
};
