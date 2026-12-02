// Exercise the laboratory page with native browser encoders and explicitly marked fault injection.
import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { startLab } from '../server.mjs';
import { ReviewStore } from '../store.mjs';

const require = createRequire(import.meta.url);
const { chromium, webkit, devices } = require('playwright');
const [engine, fixturePath, reportPath] = process.argv.slice(2);
if (!['chromium','webkit'].includes(engine) || !fixturePath) {
  throw Error('Uso: node test/voice-ui.mjs chromium|webkit AUDIO_FICTICIO.wav [resultado.json]');
}
const fixture = await readFile(fixturePath);
const profile = engine === 'webkit' ? 'iPhone 13' : 'Pixel 7';
const evidence = {
  engine, profile, platform:process.platform, architecture:process.arch, physical:false,
  playwright:require('playwright/package.json').version,
  fixtureSha256:createHash('sha256').update(fixture).digest('hex'), checks:{},
};
const db = new ReviewStore();
const app = await startLab({store:db, bridgeOptions:{env:{}}});
const http = channel('http.server.request.start');
const serverRequests = [];
function observe({request}) {
  if (request.socket.localPort === Number(new URL(app.origin).port)) {
    serverRequests.push({method:request.method, pathname:new URL(request.url, app.origin).pathname});
  }
}
http.subscribe(observe);
let browser;
const assertFeature = async (name, fn) => {
  try {
    evidence.checks[name] = {status:'PASS', ...await fn()};
    console.log('PASS',engine,name);
  } catch (error) {
    evidence.checks[name] = {status:'FAIL',reason:String(error.message).split('\n').slice(0,2).join(' ').slice(0,300)};
    console.error('FAIL',engine,name,evidence.checks[name].reason);
    process.exitCode = 1;
  }
};
const requests = {external:[],errors:[]};
try {
  const flags = ['--no-sandbox','--disable-dev-shm-usage','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--disable-gpu'];
  browser = await (engine === 'webkit' ? webkit : chromium).launch(engine === 'chromium' ? {
    executablePath:process.env.MAYA_CHROMIUM || undefined, args:flags
  } : {});
  evidence.browserVersion=browser.version();
  const ctx = await browser.newContext({...devices[profile],locale:'pt-BR',serviceWorkers:'block'});
  try { await ctx.grantPermissions(['microphone'], {origin:app.origin}); evidence.testDevicePermission='granted'; }
  catch { evidence.testDevicePermission='browser automation did not provide this permission'; }
  await ctx.route(/^https?:\/\//, route => {
    const url = new URL(route.request().url());
    if (url.origin === app.origin) return route.continue();
    requests.external.push({origin:url.origin,method:route.request().method()});
    return route.abort();
  });
  await ctx.addInitScript(fictionalWave => {
    const qa=window.voiceQA={mode:'tone',workerMode:'stub',workers:[],recorders:[],tracks:[],ended:false,pcmFrames:[]};
    const nativeGet=navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
    qa.nativeCapture=Boolean(nativeGet && window.MediaRecorder);
    if (nativeGet) {
      async function obtain(constraints) {
        if (qa.mode==='deny') throw new DOMException('permissão negada no teste','NotAllowedError');
        let stream;
        if (qa.mode==='device') {
          stream=await nativeGet(constraints);
        } else {
          const audio=new AudioContext();
          await audio.resume();
          const destination=audio.createMediaStreamDestination();
          let source;
          if (qa.mode==='wave') {
            const bytes=Uint8Array.from(atob(fictionalWave),c=>c.charCodeAt(0));
            const decoded=await audio.decodeAudioData(bytes.buffer);
            source=audio.createBufferSource();source.buffer=decoded;
            qa.ended=false;source.onended=()=>{qa.ended=true;};
          } else {
            source=audio.createOscillator();source.frequency.value=180;
          }
          source.connect(destination);source.start(audio.currentTime+0.15);
          stream=destination.stream;
          qa.audio=audio;
          const [track]=stream.getAudioTracks(),nativeStop=track.stop.bind(track);
          track.stop=()=>{
            nativeStop();try{source.stop();}catch{}source.disconnect();void audio.close();
          };
        }
        qa.tracks.push(...stream.getAudioTracks());
        if (qa.mode==='delayed') await new Promise(res=>{qa.resolveCapture=res;});
        return stream;
      }
      Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:obtain});
    }
    const MR=window.MediaRecorder;
    if (MR) {
      qa.formats=Object.fromEntries(['audio/webm;codecs=opus','audio/mp4;codecs=mp4a.40.2','audio/mp4'].map(t=>[t,MR.isTypeSupported(t)]));
      window.MediaRecorder=new Proxy(MR,{
        get(target,prop) {
          if (prop==='isTypeSupported') return mime=>(!qa.forceFormat||mime===qa.forceFormat) && MR.isTypeSupported(mime);
          return Reflect.get(target,prop);
        },
        construct(target,args) {
          const rec=new target(...args), info={mime:rec.mimeType,bytes:0};
          qa.recorders.push(info);
          rec.addEventListener('dataavailable',event=>{info.mime=event.data.type||rec.mimeType;info.bytes+=event.data.size;});
          return rec;
        },
      });
    }
    const NativeWorker=window.Worker;
    window.Worker=new Proxy(NativeWorker,{
      construct(target,args) {
        if (!String(args[0]).endsWith('/voice-worker.mjs')) return new target(...args);
        const entry={mode:qa.workerMode,terminated:false};qa.workers.push(entry);
        if (qa.workerMode==='construction') throw new DOMException('simulação de falha ao iniciar','SecurityError');
        if (qa.workerMode==='real') {
          const worker=new target(...args), terminate=worker.terminate.bind(worker);
          worker.terminate=()=>{entry.terminated=true;terminate();};
          worker.addEventListener('message',({data})=>{if(data.type==='ready')entry.backend=data.backend;});
          return worker;
        }
        const fake={
          postMessage(command) {
            if (entry.mode==='stall') return;
            if (entry.mode==='oom') {
              return queueMicrotask(()=>fake.onmessage?.({data:{type:'error',code:'engine'}}));
            }
            if (command.type==='prepare') {
              queueMicrotask(()=>fake.onmessage?.({data:{type:'ready'}}));
            } else if (command.type==='transcribe') {
              qa.pcmFrames.push(command.pcm?.length);
              queueMicrotask(()=>fake.onmessage?.({data:{type:'transcript',text:'Texto fictício para revisão.'}}));
            }
          },
          terminate(){entry.terminated=true;},
        };
        return fake;
      },
    });
  },fixture.toString('base64'));
  const page=await ctx.newPage();
  page.on('pageerror',error=>requests.errors.push(error.message));
  page.setDefaultTimeout(9000);
  await page.goto(app.origin+'/#'+app.issue());
  await page.locator('#desk').waitFor();
  const baseline=db.db.prepare('SELECT total_changes() AS n').get().n;
  serverRequests.length=0;
  const supported=await page.evaluate(()=>({
    nativeMedia:window.voiceQA.nativeCapture, mediaRecorderTypes:window.voiceQA.formats,
    secure:isSecureContext, webGpu:Boolean(navigator.gpu),
  }));
  evidence.capabilities=supported;
  const state=desired=>page.waitForFunction(s=>document.querySelector('#voiceState').dataset.state===s,desired,{timeout:desired==='review'?60000:7500});
  const mic=page.locator('#mic'),discard=page.locator('#voiceDiscard'),use=page.locator('#voiceUse');
  const edit=page.locator('#voiceText'),message=page.locator('#message'),prepare=page.locator('#prepare');
  const setMode=(mode,workerMode='stub',forceFormat=null)=>page.evaluate(({mode,workerMode,forceFormat})=>{
    Object.assign(window.voiceQA,{mode,workerMode,forceFormat});
  },{mode,workerMode,forceFormat});
  const stopTracks=async()=>assert.equal(await page.evaluate(()=>window.voiceQA.tracks.every(t=>t.readyState==='ended')),true);
  const recordDetails=()=>page.evaluate(()=>window.voiceQA.recorders.at(-1));
  const clear=async()=>{
    if(await discard.isVisible()) await discard.click();
    await edit.evaluate(el=>el.value='');
  };
  async function recordStub(mime=null) {
    await clear();await setMode('tone','stub',mime);await mic.click();await state('listening');
    await page.waitForTimeout(1250);
    await mic.click();await state('review');
    const clip=await recordDetails();
    assert.ok(clip.bytes>0);await stopTracks();
    const frames=await page.evaluate(()=>window.voiceQA.pcmFrames.at(-1));
    assert.ok(frames>=4000 && frames<=960000);
    return {...clip,pcmFrames16kHz:frames};
  }
  const attach=()=>page.locator('#files').setInputFiles({name:'ficcao.wav',mimeType:'audio/wav',buffer:fixture});
  await assertFeature('initial-state',async()=>{
    await state('ready');assert.equal(await edit.isVisible(),false);assert.equal(await use.isVisible(),false);
    assert.match(await mic.innerText(),/Gravar/);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth && document.querySelector('#voiceState').getAttribute('aria-live')==='polite'));
    return {text:await page.locator('#voiceState').innerText()};
  });
  const nativeTest = supported.nativeMedia ? assertFeature : async name => {
    evidence.checks[name] = {status:'BLOCKED',reason:'Native MediaRecorder/getUserMedia pair unavailable in this browser build.'};
  };
  await assertFeature(supported.nativeMedia ? 'permission-denied-injected' : 'missing-recorder-handled',async()=>{
    await setMode('deny');await mic.click();await state('microphone');
    assert.equal(await mic.isEnabled(),true);assert.equal(await prepare.isEnabled(),true);
    return {message:await page.locator('#voiceState').innerText()};
  });
  // Browser test devices only; no physical microphone is available to this test.
  if (evidence.testDevicePermission==='granted' || engine==='chromium') {
    await nativeTest('getUserMedia-browser-test-device',async()=>{
      await setMode('device');await mic.click();await state('listening');await page.waitForTimeout(1250);
      await discard.click();await state('ready');await stopTracks();
      return {source:'synthetic device supplied by browser',...await recordDetails()};
    });
  } else {
    evidence.checks['getUserMedia-browser-test-device']={status:'BLOCKED',reason:'Microphone permission unavailable in this WebKit automation backend; the graph tests below supply a synthetic stream.'};
  }
  await nativeTest('permission-cancel-before-stream-resolves-injected',async()=>{
    await setMode('delayed');await mic.click();await state('requesting');
    await page.waitForFunction(()=>typeof window.voiceQA.resolveCapture==='function');
    await discard.click();await state('ready');
    await page.evaluate(()=>window.voiceQA.resolveCapture());
    await page.waitForFunction(()=>window.voiceQA.tracks.every(t=>t.readyState==='ended'));
  });
  await nativeTest('track-interrupted-event-injected',async()=>{
    await setMode('tone');await mic.click();await state('listening');
    await page.evaluate(()=>window.voiceQA.tracks.at(-1).dispatchEvent(new Event('ended')));
    await state('microphone');await stopTracks();
    assert.match(await page.locator('#voiceState').innerText(),/interrompida/);
  });
  await nativeTest('native-recording-PCM-and-edit-in-conversation',async()=>{
    await message.fill('Rascunho anterior.');
    const recorded=await recordStub();assert.equal(await prepare.isDisabled(),true);
    await edit.fill('Texto fictício corrigido.');await use.click();await state('ready');
    assert.equal(await message.inputValue(),'Rascunho anterior.\nTexto fictício corrigido.');
    assert.equal(await page.locator('#cards').locator('*').count(),0);
    assert.equal(await prepare.isEnabled(),true);
    return {source:'Web Audio test oscillator',recognition:'stub',...recorded};
  });
  for(const format of ['audio/webm;codecs=opus','audio/mp4']) {
    if (!supported.mediaRecorderTypes?.[format]) {
      evidence.checks[format]={status:'BLOCKED',reason:'Format unsupported by this native encoder.'};continue;
    }
    await assertFeature(format,async()=>{
      const draft=await message.inputValue(),recorded=await recordStub(format);
      assert.match(recorded.mime,new RegExp(format.startsWith('audio/mp4')?'mp4':'webm'));
      await discard.click();await state('ready');assert.equal(await message.inputValue(),draft);
      return {source:'Web Audio test oscillator',recognition:'stub',...recorded};
    });
  }
  await assertFeature('attachment-correct-or-discard',async()=>{
    await setMode('tone');const draft=await message.inputValue();await attach();await state('review');
    assert.equal(await prepare.isDisabled(),true);await discard.click();await state('ready');
    assert.equal(await message.inputValue(),draft);assert.equal(await edit.inputValue(),'');
  });
  await assertFeature('cancel-processing-and-terminate-worker-injected',async()=>{
    await clear();await setMode('tone','stall');await attach();await state('processing');
    await page.waitForFunction(()=>window.voiceQA.workers.at(-1)?.mode==='stall');
    await discard.click();await state('ready');
    assert.equal(await page.evaluate(()=>window.voiceQA.workers.at(-1).terminated),true);
  });
  for(const mode of ['construction','oom']) {
    await assertFeature('worker-'+mode+'-fault-injected',async()=>{
      await clear();await setMode('tone',mode);await attach();await state('unavailable');
      assert.match(await page.locator('#voiceState').innerText(),/novamente ou digitar/);
      assert.equal(await mic.isEnabled(),true);assert.equal(await prepare.isEnabled(),true);
      if(mode==='oom')assert.equal(await page.evaluate(()=>window.voiceQA.workers.at(-1).terminated),true);
      return {source:mode==='oom'?'same worker failure signal delivered for an allocation error; physical OOM not forced':'Worker constructor exception'};
    });
  }
  await (supported.nativeMedia ? assertFeature : nativeTest)('actual-recorder-to-local-Whisper-to-edit',async()=>{
    await clear();await setMode('wave','real');
    const draft=await message.inputValue();await mic.click();await state('listening');
    await page.waitForFunction(()=>window.voiceQA.ended);await mic.click();await state('processing');
    await state('review');const transcript=await edit.inputValue();assert.ok(transcript.trim());
    assert.equal(await message.inputValue(),draft);assert.equal(await prepare.isDisabled(),true);
    const worker=await page.evaluate(()=>window.voiceQA.workers.at(-1));
    assert.equal(worker.backend,'wasm');assert.equal(worker.terminated,true);await stopTracks();
    await edit.fill('Corrigido neste aparelho.');await use.click();await state('ready');
    assert.ok((await message.inputValue()).endsWith('Corrigido neste aparelho.'));
    return {source:'synthetic speech supplied to a native MediaStream track',recognition:'actual WASM Worker',
      ...await recordDetails(),backend:worker.backend,workerTerminated:worker.terminated,transcript};
  });
  if(!supported.nativeMedia) {
    await assertFeature('actual-attached-WAV-to-local-Whisper-to-edit',async()=>{
      await clear();await setMode('tone','real');
      const draft=await message.inputValue();await attach();await state('review');
      const transcript=await edit.inputValue();assert.ok(transcript.trim());
      assert.equal(await message.inputValue(),draft);assert.equal(await prepare.isDisabled(),true);
      const worker=await page.evaluate(()=>window.voiceQA.workers.at(-1));
      assert.equal(worker.backend,'wasm');assert.equal(worker.terminated,true);
      await edit.fill('Corrigido neste aparelho.');await use.click();await state('ready');
      assert.ok((await message.inputValue()).endsWith('Corrigido neste aparelho.'));
      return {source:'synthetic local WAV file',recognition:'actual WASM Worker',
        backend:worker.backend,workerTerminated:worker.terminated,transcript};
    });
  }
  await assertFeature('no-voice-writes-and-no-external-network',async()=>{
    assert.deepEqual(requests.external,[]);assert.deepEqual(requests.errors,[]);
    const writes=serverRequests.filter(req=>req.method!=='GET' && req.method!=='HEAD');
    assert.deepEqual(writes,[]);
    const changes=db.db.prepare('SELECT total_changes() AS n').get().n-baseline;
    assert.equal(changes,0);
    return {afterSessionStart:{externalRequests:requests.external.length,nonReadRequests:writes.length,
      sqliteChanges:changes,localReads:serverRequests.length},uncaughtPageErrors:requests.errors};
  });
  await ctx.close();
} finally {
  await browser?.close();http.unsubscribe(observe);app.close();
  if(reportPath) await writeFile(resolve(reportPath),JSON.stringify(evidence,null,2)+'\n');
}
