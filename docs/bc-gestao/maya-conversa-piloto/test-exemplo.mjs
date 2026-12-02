// Navegador isolado, sem serviços externos. A mesma página e os mesmos módulos da prévia.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {exampleOrder} from '../../../gestao/maya-beta/conversa/pacote.js';
const {chromium} = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH || undefined});
try {
  const context = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const root = new URL('../../../gestao/maya-beta/conversa/',import.meta.url);
  const allowed = new Set(['index.html','boot.js','maya.css','maya-avatar.svg','cadastro.js','drafts.js','conversa.js','pacote.js','ensaio.js']);
  await context.route('**/*',async route => {
    const u = new URL(route.request().url()), file = u.pathname.slice(1) || 'index.html';
    if (u.hostname !== 'maya-teste.invalid' || !allowed.has(file)) return route.abort();
    const types={html:'text/html',js:'text/javascript',svg:'image/svg+xml',css:'text/css'};
    const source = new URL(file,file==='boot.js'?import.meta.url:root);
    await route.fulfill({body:await readFile(source),contentType:types[file.split('.').pop()]});
  });
  const page=await context.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('https://maya-teste.invalid/');
  const active=page.locator('#active'), message=page.getByRole('textbox');
  async function send(s){await message.fill(s);await page.getByRole('button',{name:'Enviar',exact:true}).click();}
  const counts=()=>page.evaluate(async()=>{
    const db=await new Promise(ok=>{const r=indexedDB.open('bc-maya-piloto-cadastro-1');r.onsuccess=()=>ok(r.result);});
    try {
      const tx=db.transaction(['clients','receipts']);
      return await Promise.all(['clients','receipts'].map(name=>new Promise(ok=>{const r=tx.objectStore(name).count();r.onsuccess=()=>ok(r.result);})));
    } finally { db.close(); }
  });
  await page.getByRole('button',{name:'Experimentar com Zé Maria'}).click();
  await active.getByText('4 sessões de limpeza de pele').waitFor();
  assert.deepEqual(await counts(),[0,0]);
  await active.getByRole('button',{name:'Corrigir'}).click();await send('Na verdade são cinco sessões.');
  await active.getByText('5 sessões de limpeza de pele').waitFor();
  await context.setOffline(true);await active.getByRole('button',{name:'Confirmar',exact:true}).click();
  await active.getByRole('button',{name:'Tentar novamente'}).waitFor();assert.deepEqual(await counts(),[0,0]);
  await context.setOffline(false);await active.getByRole('button',{name:'Tentar novamente'}).click();
  await page.getByRole('button',{name:'Abrir ficha'}).click();
  await page.getByRole('region',{name:'Ficha de cadastro'}).getByText('33 anos').waitFor();
  await page.getByRole('button',{name:'Ver recebimento'}).click();
  const receipt=page.getByRole('region',{name:'Recebimento de teste'});
  await receipt.getByText('15/10/2026').waitFor();await receipt.getByText(/680,00/).waitFor();
  await receipt.getByText('5 sessões de limpeza de pele').waitFor();
  await send(exampleOrder.replace('4 sessões','5 sessões'));
  await active.getByRole('button',{name:'Confirmar',exact:true}).click();
  await page.getByText('Encontrei esse mesmo recebimento no teste.',{exact:true}).first().waitFor();
  assert.deepEqual(await counts(),[1,1]);assert.deepEqual(errors,[]);
  console.log('Pedido composto · correção, retomada, ficha, data retroativa e lançamento único verificados em 390 × 844.');
} finally { await browser.close(); }
