import {recorderMime,transcribeFile} from './voice-session.mjs';

const copy={
  ready:'Pronta para ouvir.',requesting:'Abrindo o microfone…',listening:'Estou ouvindo.',
  processing:'Estou organizando o que você falou.',review:'Confira se entendi corretamente.',
  microphone:'Microfone indisponível. Você pode tentar novamente ou digitar.',
  unavailable:'Não consegui transcrever esse áudio. Você pode tentar novamente ou digitar.'
};
export function installVoice({mic,panel,state,edit,accept,discard,message,prepare,available,
    isBusy=()=>false,transcribe=transcribeFile,obtain=opts=>navigator.mediaDevices.getUserMedia(opts)}){
  let current='ready',generation=0,stream,recorder,controller,timer,permissionTimer;
  const blocksSubmit=()=>['requesting','listening','processing','review'].includes(current);
  function refresh(){
    prepare.disabled=isBusy()||blocksSubmit();
    mic.disabled=(isBusy()&&current!=='listening')||['requesting','processing','review'].includes(current);
  }
  function paint(next,override){
    current=next;state.dataset.state=next;state.textContent=override||copy[next];
    panel.hidden=false;edit.hidden=accept.hidden=next!=='review';
    discard.hidden=!['requesting','listening','processing','review'].includes(next);
    refresh();
    mic.textContent=next==='listening'?'Encerrar gravação':'Gravar áudio';
    mic.setAttribute('aria-pressed',String(next==='listening'));
  }
  function release(){
    clearTimeout(timer);clearTimeout(permissionTimer);controller?.abort();controller=null;
    if(recorder){
      recorder.onstop=recorder.ondataavailable=recorder.onerror=null;
      if(recorder.state!=='inactive'){try{recorder.stop();}catch{}}
      recorder=null;
    }
    if(stream){for(const track of stream.getTracks()){track.onended=null;track.stop();}stream=null;}
  }
  function reset(next='ready',hint){
    ++generation;release();edit.value='';paint(next,hint);
  }
  async function review(file,ticket){
    paint('processing');controller=new AbortController();
    try{
      const model=available();
      if(!model)throw Error('unavailable');
      const text=await transcribe(file,{model,signal:controller.signal,onPhase:phase=>{
        if(ticket===generation)paint('processing',phase==='assets'?'Preparando a voz neste aparelho…':copy.processing);
      }});
      if(ticket!==generation)return;
      if(!text?.trim())throw Error('empty');
      edit.value=text;paint('review');edit.focus();
    }catch{if(ticket===generation)reset('unavailable');}
    finally{if(ticket===generation)controller=null;}
  }
  async function start(){
    if(current==='listening'){
      if(recorder?.state==='recording'){paint('processing');try{recorder.stop();}catch{reset('unavailable');}}
      return;
    }
    if(isBusy()||!['ready','microphone','unavailable'].includes(current))return;
    if(!globalThis.MediaRecorder||!navigator.mediaDevices?.getUserMedia){reset('microphone');return;}
    const ticket=++generation;paint('requesting');
    permissionTimer=setTimeout(()=>{if(generation===ticket)reset('microphone');},30000);
    try{
      const captured=await obtain({audio:true,video:false});
      if(ticket!==generation){for(const track of captured.getTracks())track.stop();return;}
      clearTimeout(permissionTimer);stream=captured;
      const mime=recorderMime();recorder=new MediaRecorder(stream,mime?{mimeType:mime}:undefined);
      let chunks=[],bytes=0;
      recorder.ondataavailable=({data})=>{
        if(ticket!==generation||!data.size)return;
        bytes+=data.size;if(bytes>8*1024*1024){reset('unavailable');return;}
        chunks.push(data);
      };
      recorder.onerror=()=>{if(ticket===generation)reset('microphone');};
      for(const track of stream.getAudioTracks())track.onended=()=>{if(ticket===generation)reset('microphone','A gravação foi interrompida. Toque no microfone para repetir.');};
      recorder.onstop=()=>{
        if(ticket!==generation)return;
        const type=recorder.mimeType||mime||chunks[0]?.type;
        const blob=new Blob(chunks,{type});chunks=[];
        release();if(!blob.size){reset('unavailable');return;}
        void review(blob,ticket);
      };
      recorder.start(1000);paint('listening');
      timer=setTimeout(()=>{if(current==='listening'&&ticket===generation)void start();},58000);
    }catch{if(ticket===generation)reset('microphone');}
  }
  function cancel(){reset();mic.focus();}
  mic.onclick=start;discard.onclick=cancel;
  accept.onclick=()=>{
    const text=edit.value.trim();
    if(!text){edit.focus();return;}
    const before=message.value.trimEnd();
    const merged=(before?before+'\n':'')+text;
    if(merged.length>message.maxLength && message.maxLength>0){paint('review','O texto ficou longo. Encurte um trecho antes de usar.');return;}
    message.value=merged;message.dispatchEvent(new Event('input',{bubbles:true}));
    reset('ready','Texto na conversa. Confira e envie quando quiser.');message.focus();
  };
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden&&['requesting','listening','processing'].includes(current))reset('ready','A gravação foi interrompida. Toque no microfone para repetir.');
  });
  paint('ready');
  return {
    reset,refresh,get blocksSubmit(){return blocksSubmit();},
    async fromFile(file){
      if(blocksSubmit())throw Error('Confira ou descarte o áudio antes de abrir outro.');
      await review(file,++generation);
    }
  };
}
