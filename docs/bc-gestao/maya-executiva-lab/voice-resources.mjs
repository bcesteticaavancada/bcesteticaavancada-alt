import {readFile, stat} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';

export const voiceCsp = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
const mimeTypes = {wasm:'application/wasm', mjs:'text/javascript; charset=utf-8', json:'application/json', md:'text/plain; charset=utf-8', txt:'text/plain; charset=utf-8'};

export function voiceResources(root) {
  const assets = join(root,'.assets','voice');
  async function catalog() {
    const lock = JSON.parse(await readFile(join(root,'voice-assets','manifest.lock.json'),'utf8'));
    const installed = JSON.parse(await readFile(join(assets,'manifest.json'),'utf8'));
    if (installed.version !== lock.version) throw Error('resources');
    const present = new Set(installed.files.map(file => file.path));
    const groups = ['shared','tiny','base'].filter(group => {
      const entries = lock.files.filter(file => file.group === group);
      return entries.length && entries.every(file => present.has(file.path));
    });
    const files = lock.files.filter(file => groups.includes(file.group)).map(({path,group,bytes,sha256})=>({path,group,bytes,sha256}));
    return {version:lock.version, files, credits:lock.credits || []};
  }
  async function available(model='tiny') {
    try{
      const {files} = await catalog();
      if (!files.some(file=>file.group===model) || !files.some(file=>file.group==='shared')) return false;
      const forModel=files.filter(file=>file.group==='shared'||file.group===model);
      return (await Promise.all(forModel.map(async file=>(await stat(join(assets,file.path))).size===file.bytes))).every(Boolean);
    }catch{return false;}
  }
  async function serve(path,res,headers) {
    try{
      const {version,files,credits} = await catalog();
      const name = path.slice('/assets/voice/'.length);
      if (name==='manifest.json') {
        res.writeHead(200,{...headers,'Content-Type':'application/json'});
        res.end(JSON.stringify({version,files}));
        return;
      }
      const file = [...files,...credits].find(entry=>entry.path===name);
      if (!file) throw Error('resources');
      const bytes = await readFile(join(assets,file.path));
      if (bytes.length!==file.bytes || createHash('sha256').update(bytes).digest('hex')!==file.sha256) throw Error('integrity');
      const mime = mimeTypes[name.split('.').at(-1)] || 'application/octet-stream';
      res.writeHead(200,{...headers,'Content-Security-Policy':voiceCsp,'Content-Type':mime,'Content-Length':bytes.length});
      res.end(bytes);
    }catch{
      res.writeHead(404,{...headers,'Content-Type':'text/plain; charset=utf-8'});
      res.end('Recurso de voz indisponível.');
    }
  }
  return {available,serve};
}
