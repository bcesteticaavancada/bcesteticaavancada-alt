const limit=8*1024*1024;
export function recorderMime(){
  return ['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus','audio/webm'].find(m=>globalThis.MediaRecorder?.isTypeSupported?.(m))||'';
}
export async function pcm16(file){
  if(!file?.size||file.size>limit)throw Error('audio');
  const offline=globalThis.OfflineAudioContext||globalThis.webkitOfflineAudioContext;
  if(!offline)throw Error('audio');
  const ctx=new offline(1,1,16000);
  const decoded=await ctx.decodeAudioData(await file.arrayBuffer());
  if(!Number.isFinite(decoded.duration)||decoded.duration<=0||decoded.duration>60)throw Error('audio');
  const frames=Math.min(960000,Math.ceil(decoded.duration*16000));
  const render=new offline(1,frames,16000),source=render.createBufferSource();
  source.buffer=decoded;source.connect(render.destination);source.start();
  try{return new Float32Array((await render.startRendering()).getChannelData(0));}
  finally{source.disconnect();source.buffer=null;}
}
function runWorker(pcm,signal,preferGPU,onPhase,model){
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(Error('cancelled'));return;}
    const worker=new Worker('/voice-worker.mjs',{type:'module'});
    let timer,closed=false;
    function finish(error,text){
      if(closed)return;
      closed=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);
      worker.terminate();if(error)reject(error);else resolve(text);
    }
    const abort=()=>finish(Error('cancelled'));
    const arm=ms=>{clearTimeout(timer);timer=setTimeout(()=>finish(Error('timeout')),ms);};
    signal?.addEventListener('abort',abort,{once:true});
    worker.onerror=event=>{event.preventDefault();finish(Error('worker'));};
    worker.onmessageerror=()=>finish(Error('worker'));
    worker.onmessage=({data})=>{
      if(closed)return;
      if(data?.type==='phase'){onPhase?.(data.name);return;}
      if(data?.type==='progress'){arm(120000);return;}
      if(data?.type==='ready'){
        arm(150000);onPhase?.('transcribing');
        // The main thread may release the audio after a successful copy or cancellation.
        try{
          const copy=pcm.slice();
          worker.postMessage({type:'transcribe',pcm:copy},[copy.buffer]);
        }catch{finish(Error('worker'));}
      }else if(data?.type==='transcript'){finish(null,data.text);}
      else if(data?.type==='error'){finish(Error(data.code||'worker'));}
    };
    arm(120000);
    try{worker.postMessage({type:'prepare',model,backend:preferGPU?'webgpu':'wasm'});}
    catch{finish(Error('worker'));}
  });
}
export async function transcribeFile(file,{signal,onPhase,preferGPU=false,model='tiny'}={}){
  if(signal?.aborted)throw Error('cancelled');
  const pcm=await pcm16(file);
  try{
    if(signal?.aborted)throw Error('cancelled');
    try{return await runWorker(pcm,signal,preferGPU,onPhase,model);}
    catch(error){
      if(preferGPU && error.message==='gpu' && !signal?.aborted)return await runWorker(pcm,signal,false,onPhase,model);
      throw error;
    }
  }finally{pcm.fill(0);}
}
