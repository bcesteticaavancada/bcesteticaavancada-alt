// A private TLS proxy and a mobile browser exercise the actual port-8080 CLI.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createHash,X509Certificate} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer as createTunnel,request} from 'node:http';
import {createServer as createTLS} from 'node:https';
import {createRequire} from 'node:module';
import {connect} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const host='8080-cs-bc-ficticia.test-region.cloudshell.dev',origin='https://'+host;
const require=createRequire(import.meta.url);
const {chromium,devices}=require(require.resolve('playwright',{paths:[process.env.MAYA_NODE_MODULES||process.cwd()]}));
const directory=await mkdtemp(join(tmpdir(),'bc-preview-'));
const keyfile=join(directory,'key.pem'),certfile=join(directory,'cert.pem');
const paths=new Set(),external=new Set();
let cli,proxy,tunnel,browser;
try{
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
  '-subj','/CN='+host,'-addext','subjectAltName=DNS:'+host,'-keyout',keyfile,'-out',certfile],{stdio:'ignore'});
 const cert=await readFile(certfile),key=await readFile(keyfile);
 const spki=new X509Certificate(cert).publicKey.export({format:'der',type:'spki'});
 const pin=createHash('sha256').update(spki).digest('base64');
 cli=spawn(process.execPath,[fileURLToPath(new URL('../server.mjs',import.meta.url))],
  {env:{...process.env,MAYA_LAB_PREVIEW_ORIGIN:origin},stdio:['ignore','pipe','inherit']});
 const startup=await Promise.race([once(cli.stdout,'data').then(([chunk])=>chunk.toString()),
  once(cli,'exit').then(([code])=>{throw Error('O servidor da porta 8080 encerrou com código '+code);})]);
 const entry=startup.split('\n').find(line=>line.startsWith(origin+'/#'));
 assert.ok(entry&&/^#[a-f0-9]{64}$/.test(new URL(entry).hash),'O CLI deve imprimir a URL completa com fragmento.');
 const ticket=new URL(entry).hash.slice(1);
 let leaked=false;
 proxy=createTLS({cert,key},(req,res)=>{
  paths.add(req.url);
  if(req.url.includes(ticket)||req.headers.referer?.includes(ticket))leaked=true;
  const upstream=request({hostname:'127.0.0.1',port:8080,method:req.method,path:req.url,
   headers:{...req.headers,host:'localhost:8080'}},reply=>{
   res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);
  });
  upstream.on('error',()=>{res.writeHead(502);res.end();});
  req.pipe(upstream);
 });
 await new Promise((ok,fail)=>{proxy.once('error',fail);proxy.listen(0,'127.0.0.1',ok);});
 // Resolve only the synthetic HTTPS authority, entirely on loopback.
 tunnel=createTunnel((_req,res)=>{res.writeHead(403);res.end();});
 tunnel.on('connect',(req,socket,head)=>{
  if(req.url!==host+':443'){socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');return;}
  const tlsSocket=connect(proxy.address().port,'127.0.0.1',()=>{
   socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
   if(head.length)tlsSocket.write(head);
   socket.pipe(tlsSocket).pipe(socket);
  });
  tlsSocket.on('error',()=>socket.destroy());socket.on('error',()=>tlsSocket.destroy());
  socket.on('close',()=>tlsSocket.destroy());
 });
 await new Promise((ok,fail)=>{tunnel.once('error',fail);tunnel.listen(0,'127.0.0.1',ok);});
 browser=await chromium.launch({executablePath:process.env.MAYA_CHROMIUM||undefined,
  proxy:{server:'http://127.0.0.1:'+tunnel.address().port},
  args:['--disable-dev-shm-usage','--no-zygote','--disable-gpu','--ignore-certificate-errors-spki-list='+pin]});
 const context=await browser.newContext({...devices['Pixel 7'],locale:'pt-BR',timezoneId:'America/Sao_Paulo',serviceWorkers:'block'});
 await context.route(/^https?:\/\//,route=>{
  const target=new URL(route.request().url());
  if(target.origin===origin)return route.continue();
  external.add(target.origin);return route.abort();
 });
 const page=await context.newPage();
 page.setDefaultTimeout(15000);
 const errors=[];
 page.on('pageerror',err=>errors.push(err.message));
 await page.goto(entry).catch(error=>{throw Error('Falha ao abrir a prévia de teste: '+error.message.split(' at ')[0]);});
 await page.locator('#desk').waitFor();
 assert.equal(page.url(),origin+'/');
 assert.equal(await page.evaluate(()=>isSecureContext&&!document.cookie.includes('maya_lab')),true);
 const [cookie]=(await context.cookies(origin)).filter(c=>c.name==='__Host-maya_lab');
 assert.ok(cookie?.httpOnly&&cookie.secure&&cookie.sameSite==='Strict'&&cookie.domain===host);
 await page.reload();await page.locator('#desk').waitFor();
 console.log('PASS • URL do CLI, fragmento removido, cookie HTTPS e sessão após recarga.');

 await page.locator('#example').click();
 await page.locator('#prepare').click();
 const card=type=>page.locator('[data-kind="'+type+'"]');
 const review=box=>box.getByRole('button',{name:'Revisar campos'}).click();
 async function confirm(box){
  await box.getByRole('button',{name:'Confirmar no laboratório'}).click();
  await box.getByText('Registrado no laboratório',{exact:true}).waitFor();
 }
 const client=card('cadastro'),visit=card('atendimento'),payment=card('recebimento');
 await client.locator('[name=telefone]').fill('00900000010');
 await review(client);await confirm(client);
 const date='2026-03-10';
 for(const [field,value] of Object.entries({procedimento:'Procedimento fictício 010',profissional:'Equipe Exemplo',data:date,hora:'10:00'})){
  await visit.locator('[name='+field+']').fill(value);
 }
 await review(visit);await confirm(visit);
 await payment.locator('[name=data]').fill(date);
 await payment.locator('[name=conferencia]').selectOption('recebimento_conferido');
 await payment.locator('[name=valor_centavos]').fill('600,00');
 await review(payment);
 await payment.getByRole('button',{name:'Voltar e corrigir'}).click();
 await payment.locator('[name=valor_centavos]').fill('680,00');
 await review(payment);
 await page.locator('#cash').click();await page.getByText('Saldo realizado: R$ 0,00',{exact:true}).waitFor();
 await confirm(payment);
 await page.getByText('Saldo realizado: R$ 680,00',{exact:true}).waitFor();
 await payment.getByRole('button',{name:'Abrir cadastro'}).click();
 const file=page.locator('#client');
 for(const label of ['Contratado R$ 900,00','Recebido R$ 680,00','A receber R$ 220,00'])await file.getByText(label,{exact:true}).waitFor();
 assert.equal(await file.getByText(/^Recebimento em /).count(),1);
 assert.match(await file.locator('p').innerText(),/Íris Exemplo/);
 console.log('PASS • Cadastro fictício, correção de R$ 600,00 para R$ 680,00, caixa zero antes da confirmação e ficha R$ 900,00 / R$ 680,00 / R$ 220,00.');

 const pdf=fileURLToPath(new URL('./fixtures/missao-006.pdf',import.meta.url));
 await page.locator('#files').setInputFiles(pdf);
 const text=page.locator('.attachment textarea');await text.waitFor();
 assert.match(await text.inputValue(),/TCLE FICTICIO 006/);
 const engines=await page.evaluate(async()=>{
  const {readMedia,makePdf}=await import('/media.mjs');
  const canvas=document.createElement('canvas');canvas.width=700;canvas.height=195;
  const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,700,195);
  ctx.fillStyle='black';ctx.font='48px sans-serif';ctx.fillText('MAYA TESTE',60,110);
  const png=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  const photo=await readMedia(new File([png],'teste.png',{type:'image/png'}));
  const pdfCopy=await makePdf([photo]);
  const script=document.createElement('script');script.src='/assets/vosk.js';
  await new Promise((ok,fail)=>{script.onload=ok;script.onerror=fail;document.head.append(script);});
  const model=await fetch('/assets/voz-pt.tar.gz');
  if(!model.ok)throw Error('O proxy não entregou o modelo português de voz.');
  const hash=await crypto.subtle.digest('SHA-256',await model.arrayBuffer());
  return {ocr:photo.source.motor_utilizado,text:photo.text,pdf:pdfCopy.size,voiceModule:typeof Vosk.Model,
   modelHash:Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')};
 });
 assert.equal(engines.ocr,'tesseract_wasm_local');assert.match(engines.text,/TESTE/i);
 assert.ok(engines.pdf>0);assert.equal(engines.voiceModule,'function');
 const lock=JSON.parse(await readFile(new URL('../assets.lock.json',import.meta.url),'utf8'));
 assert.equal(engines.modelHash,lock.models['voz-pt.tar.gz'].sha256);
 for(const path of ['/api/session','/api/features','/api/confirm','/api/client','/api/cash',
  '/assets/pdf.worker.mjs','/assets/ocr-worker.js','/assets/por.traineddata.gz','/assets/voz-pt.tar.gz']){
  assert.ok(paths.has(path),'Recurso ausente no proxy: '+path);
 }
 assert.equal(leaked,false);assert.deepEqual([...external],[]);assert.deepEqual(errors,[]);
 console.log('PASS • Leitura PDF.js, PDF-lib, OCR português e entrega do Vosk e de seu modelo com SHA-256 conferido. Zero requisições externas do aplicativo. Chromium '+browser.version()+'.');
}finally{
 await browser?.close();
 tunnel?.close();
 if(proxy){proxy.close();proxy.closeAllConnections();}
 if(cli&&cli.exitCode===null&&cli.signalCode===null)cli.kill();
 await rm(directory,{recursive:true,force:true});
}
