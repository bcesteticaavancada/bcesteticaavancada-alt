import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {startLab} from '../server.mjs';
import {ReviewStore,actorDemo,digest} from '../store.mjs';

const require=createRequire(import.meta.url);
const {chromium}=require(require.resolve('playwright',{paths:[process.env.MAYA_NODE_MODULES||process.cwd()]}));
const store=new ReviewStore(), app=await startLab({store,bridgeOptions:{env:{}}});
let browser;
try {
  browser=await chromium.launch(process.env.MAYA_CHROMIUM?{executablePath:process.env.MAYA_CHROMIUM,args:['--no-sandbox','--disable-dev-shm-usage']}:{});
  const ctx=await browser.newContext({locale:'pt-BR',viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  const page=await ctx.newPage(),outbound=[],errors=[];
  page.setDefaultTimeout(7000);
  await ctx.route('**/*',route=>{
    if(new URL(route.request().url()).origin===app.origin)return route.continue();
    outbound.push(route.request().url());return route.abort();
  });
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(app.origin+'/#'+app.issue());
  const box=page.locator('#message');
  async function say(text){await box.fill(text);await page.locator('#prepare').click();}
  await say('Maya, cadastra uma cliente para mim.');
  await page.getByText('Qual é o nome completo da cliente?').waitFor();
  await say('Íris Exemplo');await page.getByText('Qual é o WhatsApp dela com DDD?').waitFor();
  await say('(31) 90000-1111');await page.getByRole('button',{name:'Corrigir',exact:true}).click();
  await say('Íris Exemplo Silva');await page.getByText('Íris Exemplo Silva',{exact:true}).waitFor();
  assert.equal(store.db.prepare("SELECT count(*) n FROM records").get().n,0);
  await page.getByRole('button',{name:'Confirmar',exact:true}).click();
  await page.getByRole('button',{name:'Abrir cadastro',exact:true}).click();
  await page.getByText('Íris Exemplo Silva · 31900001111').waitFor();
  // Seed only the previously contracted test visit. The operator enters and confirms the receipt through the UI.
  const p={...store.profile(actorDemo),session:randomUUID(),until:Date.now()+60000};
  const f={cliente_id:store.list(p,'cadastro')[0].id,procedimento:'Limpeza de pele',profissional:'Ana Exemplo',data:'2026-10-10',hora:'10:00',contratado_centavos:90000};
  const src={modalidade:'texto',mime_type:'text/plain',sha256_arquivo:digest('visita sintética'),motor_utilizado:'parser_texto_local',processado_100_local:true,confianca_global:null};
  const op=store.intake(p,[{tipo:'atendimento',campos:f,origem_captura:src,evidencias:[],depends:[]}]).entidades[0];
  store.confirm(p,op.id,store.review(p,op.id,f).token);
  await say('Maya, lança esse pagamento.');
  await page.getByText(/De qual cliente é o pagamento/).waitFor();
  await say('Íris Exemplo Silva pagou R$ 680 no Pix em 15/10/2026');
  await page.getByText('15/10/2026',{exact:true}).waitFor();
  assert.equal(store.db.prepare("SELECT count(*) n FROM records WHERE kind='recebimento'").get().n,0);
  await page.getByRole('button',{name:'Conferi e confirmo'}).click();
  await page.getByText('Recebimento registrado no teste.').waitFor();
  await say('Maya, quanto falta receber?');
  await page.getByText(/faltam R\$\s*220,00 a receber/).waitFor();
  assert.deepEqual(outbound,[]);assert.deepEqual(errors,[]);
  console.log('Chromium 390×844 · cadastro corrigido, Pix retroativo de R$ 680 e saldo de R$ 220 · 0 conexões externas');
} finally { await browser?.close();app.close(); }
