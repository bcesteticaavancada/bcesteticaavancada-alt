import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium, webkit } from 'playwright';

const base=process.cwd();
const types={'.html':'text/html','.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml','.json':'application/json','.webp':'image/webp','.jpg':'image/jpeg'};
const server=createServer(async(req,res)=>{
  try{
    const route=new URL(req.url,'http://localhost').pathname;
    const filename=path.resolve(base, '.'+(route.endsWith('/')?route+'index.html':route));
    if(!filename.startsWith(base+path.sep)){res.writeHead(403).end();return;}
    res.setHeader('Content-Type',types[path.extname(filename)]||'application/octet-stream');
    res.end(await readFile(filename));
  }catch{res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const root='http://127.0.0.1:'+server.address().port;
await mkdir('test-results/public-navigation',{recursive:true});
try{
  for(const [engine,browserType] of Object.entries({chromium,webkit})){
    const browser=await browserType.launch();
    try{
      for(const [device,width,height] of [['phone',360,780],['tablet',768,1024],['compact',320,740],['desktop',1366,900]]){
        const page=await browser.newPage({viewport:{width,height},reducedMotion:'reduce'});
        const errors=[];page.on('pageerror',error=>errors.push(error.message));
        // A navegação não depende do backend: resposta fictícia e sem tráfego para o projeto real.
        await page.route(/\.supabase\.co\//,route=>route.fulfill({
          status:200,contentType:'application/json',
          headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET, POST, OPTIONS'},
          body:JSON.stringify({days:[],slots:[],procedures:[],professionals:[]})
        }));
        await page.goto(root+'/',{waitUntil:'domcontentloaded'});
        await page.evaluate(()=>document.fonts.ready);
        await page.locator('.essencia-arc img').evaluate(image => image.decode());
        const opening = await page.evaluate(()=>{
          const image=document.querySelector('.essencia-arc img');
          const action=document.querySelector('.essencia-main');
          const rect=action.getBoundingClientRect();
          return {
            art:image.complete&&image.naturalWidth>0,
            agenda:new URL(action.href).pathname,
            reachable:rect.height>=44 && rect.right<=innerWidth+1 && rect.left>=0,
            navigation:getComputedStyle(document.querySelector('.bc-quick-nav')).display,
            overlap:document.querySelector('.essencia-intro').getBoundingClientRect().bottom > image.getBoundingClientRect().top,
          };
        });
        assert.equal(opening.art,true);
        assert.equal(opening.agenda,'/agenda/');
        assert.equal(opening.reachable,true);
        assert.equal(opening.navigation==='none',width<=900);
        if(width<=760)assert.equal(opening.overlap,false);
        await page.locator('.essencia-secondary').click();
        for (const room of ['recepcao', 'estetica-avancada', 'estetica-facial', 'massagem']) {
          const radio = page.locator('.space-choice input[value="' + room + '"]');
          await radio.check();
          const photo = page.locator('#foto-' + room + ' img');
          await photo.scrollIntoViewIfNeeded();
          await photo.evaluate(image => image.decode());
          assert.equal(await page.locator('.space-display figure:visible').count(), 1);
          assert.ok(await photo.isVisible());
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        }
        await page.locator('.space-choice input:checked').focus();
        await page.keyboard.press('ArrowLeft');
        assert.ok(await page.locator('#foto-estetica-facial').isVisible());
        await page.locator('#menuToggle').focus();
        await page.keyboard.press('Enter');
        assert.equal(await page.evaluate(()=>document.activeElement.id),'drawerClose');
        await page.keyboard.press('Escape');
        assert.equal(await page.evaluate(()=>document.activeElement.id),'menuToggle');
        assert.ok(await page.locator('#siteDrawer').evaluate(node=>node.inert));
        const formLink=page.locator('.drawer-nav .bc-drawer-secondary-row a').filter({hasText:'Pré-anamnese'});
        assert.equal(await formLink.evaluate(a=>a.hash),'#preAnamneseForm');
        await page.locator('#menuToggle').click();
        assert.equal(await page.locator('.drawer-nav > .bc-drawer-group').count(),2);
        const booking=page.locator('.drawer-nav > a[data-bc-agendar-link]');
        assert.match(await booking.getAttribute('href'),/\/agenda\/$/);
        assert.equal(await page.locator('.drawer-nav .bc-drawer-secondary-row a').filter({hasText:'Pré-anamnese'}).count(),1);
        assert.equal(await page.locator('.drawer-nav .bc-drawer-secondary-row a').filter({hasText:'Login BC Gestão'}).count(),1);
        await page.locator('.bc-drawer-group > summary').first().click();
        await page.locator('.bc-drawer-submenu a').filter({hasText:'Protocolos'}).click();
        await page.waitForURL('**/protocolos/');
        await page.locator('#menuToggle').click();
        assert.equal(await page.locator('.bc-drawer-group').first().getAttribute('open'),'');
        await page.screenshot({path:'test-results/public-navigation/'+engine+'-'+device+'.png',fullPage:true});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),engine+'/'+device+' horizontal overflow');
        await page.keyboard.press('Escape');
        const mayaButton=page.locator('.bc-maya-button');
        assert.equal(await mayaButton.count(),1);
        await mayaButton.click();
        assert.ok(await page.locator('.bc-maya-panel').isVisible());
        await page.keyboard.press('Escape');
        assert.ok(await page.locator('.bc-maya-panel').isHidden());
        await page.goto(root+'/equipe/', {waitUntil:'domcontentloaded'});
        const people = page.locator('.guide-person');
        assert.equal(await people.count(), 4);
        for (const person of await people.all()) {
          await person.locator('summary').click();
          assert.ok(await person.locator('.meta-list').isVisible());
          await person.locator('img').evaluate(image => image.decode());
          await person.locator('summary').click();
        }
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        assert.deepEqual(errors,[],engine+'/'+device+' page errors');
        await page.close();
        console.log('PASS public navigation '+engine+'/'+device);
      }
    }finally{await browser.close();}
  }
}finally{server.close();}
