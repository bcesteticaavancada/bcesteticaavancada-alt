import {readFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
export const voiceCsp="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
export function voiceResources(root){
  async function catalog(){
    const lock=JSON.parse(await readFile(join(root,'voice-assets','manifest.lock.json'),'utf8'));
    const installed=JSON.parse(await readFile(join(root,'.assets','voice','manifest.json'),'utf8'));
    if(installed.version!==lock.version)throw Error('resources');
    const installedPaths=new Set(installed.files.map(f=>f.path));
    if(!lock.files.filter(f=>['shared','tiny'].includes(f.group)).every(f=>installedPaths.has(f.path)))throw Error('resources');
    const files=lock.files.filter(f=>installedPaths.has(f.path)).map(({path,group,bytes,sha256})=>({path,group,bytes,sha256}));
    return {version:lock.version,files};
  }
  return {
    async available(){try{const {files}=await catalog();return (await Promise.all(files.filter(f=>f.group!=='base').map(async f=>(await stat(join(root,'.assets','voice',f.path))).size===f.bytes))).every(Boolean);}catch{return false;}},
    async serve(path,res,headers){
      try{
        const manifest=await catalog(),name=path.slice('/assets/voice/'.length);
        if(name==='manifest.json'){res.writeHead(200,{...headers,'Content-Type':'application/json'});res.end(JSON.stringify(manifest));return;}
        const file=manifest.files.find(f=>f.path===name);
        if(!file)throw Error('resources');
        const bytes=await readFile(join(root,'.assets','voice',file.path));
        if(bytes.length!==file.bytes||createHash('sha256').update(bytes).digest('hex')!==file.sha256)throw Error('integrity');
        const mime=name.endsWith('.wasm')?'application/wasm':name.endsWith('.mjs')?'text/javascript; charset=utf-8':name.endsWith('.json')?'application/json':'application/octet-stream';
        res.writeHead(200,{...headers,'Content-Security-Policy':voiceCsp,'Content-Type':mime,'Content-Length':bytes.length});res.end(bytes);
      }catch{res.writeHead(404,{...headers,'Content-Type':'text/plain'});res.end('Recurso de voz indisponível.');}
    }
  };
}
