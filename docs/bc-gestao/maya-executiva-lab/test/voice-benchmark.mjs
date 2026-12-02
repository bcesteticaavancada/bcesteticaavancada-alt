// Run against the same server and worker as the microphone. All WAV input is synthesized locally.
import { readFile, writeFile } from 'node:fs/promises';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { startLab } from '../server.mjs';

const require = createRequire(import.meta.url);
const { chromium, webkit, devices } = require('playwright');
const [engine, audioDir, outputFile, models = 'tiny,base'] = process.argv.slice(2);
if (!['chromium', 'webkit'].includes(engine) || !audioDir || !outputFile ||
    models.split(',').some(x => !['tiny','base'].includes(x))) {
  throw Error('Uso: node test/voice-benchmark.mjs chromium|webkit DIRETORIO_WAV RESULTADO.json [tiny,base]');
}
const corpus = JSON.parse(await readFile(new URL('./voice-samples/corpus.json', import.meta.url)));
const fixture = JSON.parse(await readFile(join(audioDir, 'samples.json')));
const profile = engine === 'chromium' ? 'Pixel 7' : 'iPhone 13';
const launch = engine === 'chromium' ? {
  executablePath: process.env.MAYA_CHROMIUM || undefined,
  args: ['--disable-dev-shm-usage','--disable-gpu','--no-sandbox']
} : {};
const report = {
  engine, profile, platform:process.platform, architecture:process.arch,
  playwright:require('playwright/package.json').version, physical:false,
  syntheticAudio:fixture, models:[]
};
const save = () => writeFile(resolve(outputFile), JSON.stringify(report, null, 2) + '\n');
const round = x => Math.round(x);
const plain = text => text.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function sumPss(pid) {
  // Process-tree PSS apportions shared pages. A missing measurement stays unknown.
  const children = new Map();
  for (const id of readdirSync('/proc').filter(i=>/^\d+$/.test(i))) {
    try {
      const parent = Number(readFileSync('/proc/'+id+'/status','utf8').match(/^PPid:\s+(\d+)/m)[1]);
      if (!children.has(parent)) children.set(parent,[]);
      children.get(parent).push(Number(id));
    } catch { /* Processes may exit during enumeration. */ }
  }
  function processTree(id) {
    const pss=readFileSync('/proc/'+id+'/smaps_rollup','utf8').match(/^Pss:\s+(\d+) kB$/m);
    if (!pss) throw Error('PSS indisponível');
    return (children.get(id)||[]).reduce((sum, child)=>sum+processTree(child),Number(pss[1]));
  }
  return processTree(pid);
}

const app = await startLab({bridgeOptions:{env:{}}});
const origin = app.localOrigin;
const http = channel('http.server.request.start');
const log = {stage:'idle', rows:[]};
const watch = ({request}) => {
  if (request.socket.localPort === Number(new URL(origin).port)) {
    log.rows.push({stage:log.stage, path:request.url.split('?')[0], method:request.method});
  }
};
http.subscribe(watch);
try {
  for (const model of models.split(',')) {
    const result = {model,cold:null,warm:null,phrases:[],net:{external:[], inference:[]},cspErrors:[]};
    report.models.push(result);
    let svc, browser, timer;
    let samples = 0, peak = 0, baseline = null;
    try {
      svc = await (engine === 'chromium' ? chromium : webkit).launchServer({headless:true,...launch});
      browser = await (engine === 'chromium' ? chromium : webkit).connect(svc.wsEndpoint());
      report.browserVersion = browser.version();
      const opts = {...devices[profile],locale:'pt-BR'};
      const ctx = await browser.newContext(opts);
      await ctx.route('**/*', route => {
        const req = route.request();
        if (!['http:','https:'].includes(new URL(req.url()).protocol) || new URL(req.url()).origin === origin) return route.continue();
        result.net.external.push({stage:log.stage, origin:new URL(req.url()).origin, method:req.method()});
        return route.abort();
      });
      ctx.on('request',req=>{
        if (log.stage==='inference') result.net.inference.push({via:'browser',origin:new URL(req.url()).origin===origin?'local':new URL(req.url()).origin,path:new URL(req.url()).pathname,method:req.method()});
      });
      const page = await ctx.newPage();
      page.on('console',msg=>{
        if (/content security policy|refused to|unsafe-eval/i.test(msg.text())) result.cspErrors.push(msg.text().slice(0,350));
      });
      const response = await page.goto(origin,{waitUntil:'networkidle'});
      report.workerCSP = (await ctx.request.get(origin+'/voice-worker.mjs')).headers()['content-security-policy'];
      report.pageCSP = response.headers()['content-security-policy'];
      await page.evaluate(async () => {
        const {pcm16} = await import('/voice-session.mjs');
        window.wavToPcm = async (base64) => {
          const buffer = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
          return pcm16(new File([buffer], 'sintetico.wav', {type:'audio/wav'}));
        };
        window.openVoice = () => {window.voice = new Worker('/voice-worker.mjs', {type:'module'});};
        window.voiceCommand = (cmd, expected, transfers=[]) => new Promise((yes,no) => {
          let last = 'início';
          const timer = setTimeout(()=>{finish();no(Error('Tempo excedido; última fase '+last));}, 240000);
          function finish() {clearTimeout(timer);window.voice.onmessage=null;window.voice.onerror=null;}
          window.voice.onerror = e => {finish();no(Error(e.message || 'Inicialização do Worker'));};
          window.voice.onmessage = ({data}) => {
            if (data.type==='phase') last=data.name;
            if (data.type==='error') {finish();const failure=Error('Worker '+data.code+'; última fase '+last);failure.code=data.code;no(failure);}
            if (data.type===expected) {finish();yes(data);}
          };
          window.voice.postMessage(cmd,transfers);
        });
      });
      function measureMemory() {
        try {
          const kib = sumPss(svc.process().pid);
          samples++; if (baseline===null) baseline=kib; peak=Math.max(kib,peak);
        } catch { /* A process may exit while /proc is being traversed. */ }
      }
      measureMemory();
      timer=setInterval(measureMemory,500);
      async function prepare() {
        return page.evaluate(async selected=>{
          window.openVoice();
          const t=performance.now();
          const ready=await window.voiceCommand({type:'prepare',model:selected},'ready');
          return {elapsedMs:Math.round(performance.now()-t),assetMs:Math.round(ready.assetMs),
            initializationMs:Math.round(ready.ms),fetchedBytes:ready.fetchedBytes,cachedBytes:ready.cachedBytes,backend:ready.backend};
        },model);
      }
      // WebKit Playwright also disables reading in-memory Blob/File when network offline is emulated.
      // Use the real browser decoder now, and send the resulting PCM only to the local Worker offline.
      log.stage='decode';
      for (const speech of corpus) {
        const wav = await readFile(join(audioDir,speech.id+'.wav'));
        const specimen=fixture.samples.find(s=>s.id===speech.id);
        if (createHash('sha256').update(wav).digest('hex')!==specimen?.sha256) throw Error('Amostra divergente: '+speech.id);
        await page.evaluate(async ({id,base64})=>{
          window.testPcm ??= new Map();
          window.testPcm.set(id,await window.wavToPcm(base64));
        },{id:speech.id,base64:wav.toString('base64')});
      }
      result.net.decoderRequests=log.rows.filter(r=>r.stage==='decode');
      log.rows.length=0;
      log.stage='cold';
      result.cold=await prepare();
      console.log(engine,model,'ready',JSON.stringify(result.cold));
      await save();
      log.stage='inference';
      await ctx.setOffline(true);
      for (const speech of corpus) {
        const actual=await page.evaluate(async id=>{
          const pcm=window.testPcm.get(id);
          window.testPcm.delete(id);
          const start=performance.now();
          try {
            const r=await window.voiceCommand({type:'transcribe',pcm},'transcript',[pcm.buffer]);
            return {text:r.text,ms:r.ms};
          } catch(error) {
            if(!['unintelligible','silence','audio'].includes(error.code))throw error;
            return {text:null,ms:performance.now()-start,reason:error.code};
          }
        },speech.id);
        const checks=Object.fromEntries(Object.entries(speech.itens).map(([k,v])=>[k,new RegExp(v).test(plain(actual.text||''))]));
        result.phrases.push({id:speech.id,reference:speech.fala,text:actual.text,...(actual.reason?{reason:actual.reason}:{}),inferenceMs:round(actual.ms),checks});
        console.log(engine,model,speech.id,round(actual.ms),actual.text||actual.reason);
        await save();
      }
      await page.evaluate(()=>window.voice.terminate());
      log.stage='warm';
      await ctx.setOffline(false);
      result.warm=await prepare();
      result.cacheBytesVerifiedOnReopen=result.warm.cachedBytes;
      await page.evaluate(()=>window.voice.terminate());
    } catch(err) {
      result.error=String(err.message).split('\n')[0].slice(0,260);
      console.error(engine,model,err.message);
    } finally {
      clearInterval(timer);
      result.memory = samples ? {metric:'PSS KiB browser + descendants on Linux, sample 500 ms',baselineKiB:baseline,peakKiB:peak,samples} : {metric:null,reason:'PSS dos processos indisponível neste host.'};
      result.net.inference.push(...log.rows.filter(r=>r.stage==='inference').map(r=>({via:'laboratorio',method:r.method,path:r.path})));
      const terms=result.phrases.flatMap(phrase=>Object.values(phrase.checks));
      const expected=corpus.reduce((sum,item)=>sum+Object.keys(item.itens).length,0);
      result.quality={criterion:'Todos os elementos críticos das seis frases preservados',passedTerms:terms.filter(Boolean).length,expectedTerms:expected,passedPhrases:result.phrases.filter(r=>Object.values(r.checks).every(Boolean)).length,phrases:corpus.length,status:terms.length!==expected?'BLOCKED':terms.every(Boolean)?'PASS':'FAIL'};
      result.net.serverRequests={cold:log.rows.filter(r=>r.stage==='cold').length,warm:log.rows.filter(r=>r.stage==='warm').length};
      log.stage='idle';
      await browser?.close();
      await svc?.close();
      await save();
    }
    if(result.error || result.net.external.length || result.net.inference.length || result.net.decoderRequests?.length || result.cspErrors.length) process.exitCode=1;
    else if(result.quality.status!=='PASS' && !process.exitCode) process.exitCode=2;
  }
} finally {http.unsubscribe(watch);await app.close();}

