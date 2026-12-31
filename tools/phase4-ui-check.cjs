'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {createServer}=require('../server');
const {once}=require('node:events');
(async()=>{
  const server=createServer({offline:true});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  let browser;
  try {
    browser=await chromium.launch(process.env.INSIGHT_CHROME?{executablePath:process.env.INSIGHT_CHROME}:{});
    const page=await browser.newPage({viewport:{width:1366,height:768}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      if(new URL(route.request().url()).hostname!=='127.0.0.1'){errors.push('External request');return route.abort();}
      return route.continue();
    });
    page.setDefaultTimeout(5000);
    const el=s=>page.locator(s), click=s=>el(s).click();
    const button=name=>page.getByRole('button',{name,exact:true}).click();
    const setup=async()=>page.evaluate(async()=>{
      const m=Fin.sampleModel();m.id='factory';m.name='星海智造 · 情景分析';m.localOnly=true;
      await Store.saveDataset(m);
      const x=DataUtil.SAMPLES[0].make();
      await Store.saveDataset(DataUtil.buildDataset('区域销售明细',x.matrix));
      await Store.saveDataset({...Fin.sampleModel(),id:'other',name:'海岚科技 <b>年度报告</b>'});
      return JSON.stringify((await Store.getDataset(m.id)).data);
    });
    await page.goto(server.launchURL());
    await el('#wbToggle').waitFor();
    assert.equal(await el('#wbHome').isVisible(),false);
    await click('#wbToggle');await el('.wb-empty').waitFor();
    await click('[data-wb-target=getCenterBtn]');
    await page.waitForFunction(()=>GetUI.isOpen());await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!GetUI.isOpen());
    await click('#wbGo');await click('[data-wb-target=backupBtn]');
    await el('#modalRoot h3').filter({hasText:'备份与恢复'}).waitFor();
    await page.keyboard.press('Escape');
    const original=await setup();await page.reload();
    await el('.wb-row').first().waitFor();
    assert.equal(await el('.wb-row').count(),3);
    assert.equal(await el('.wb-row b').count(),0);
    assert.equal(await el('#wbNetwork').textContent(),'严格离线');
    await page.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a instanceof CSSTransition).map(a=>a.finished.catch(()=>{}))));
    if(process.env.INSIGHT_UI_CAPTURE)await page.screenshot({path:process.env.INSIGHT_UI_CAPTURE});
    await click('[data-wb-filter=fin]');assert.equal(await el('.wb-row').count(),2);
    await el('#wbSearch').fill('星海');await click('.wb-row');
    await button('情景建模');await click('.mw-confirm input');
    const growth=page.getByLabel('营收增速冲击',{exact:true});
    await growth.fill('-200');
    await click('#wbGo');assert.match(await el('#wbState').textContent(),/未保存/);
    await click('#wbResume');assert.equal(await growth.inputValue(),'-200');
    await click('#wbGo');await el('#wbSearch').fill('海岚');
    let prompts=0;
    page.on('dialog',async d=>{prompts++;await d.dismiss();});
    await click('.wb-row');await growth.waitFor();
    assert.equal(await growth.inputValue(),'-200');assert.equal(prompts,1);
    await page.getByLabel('情景名称',{exact:true}).fill('试算 A');
    await page.getByLabel('假设理由',{exact:true}).fill('测试回放');
    await button('运行试算');await el('[data-mw-status]').filter({hasText:'试算完成'}).waitFor();
    await button('保存新修订');await el('[data-mw-status]').filter({hasText:'历史修订'}).waitFor();
    await click('#wbGo');await el('#wbSearch').fill('星海');
    await el('.wb-row').filter({hasText:'1 个已存修订'}).waitFor();
    await click('#wbToggle');await el('[data-mw-status]').waitFor();
    await page.reload();await el('#wbToggle').waitFor();
    assert.equal(await el('#wbHome').isVisible(),false);
    const saved=await page.evaluate(()=>Store.getDataset('factory'));
    assert.equal(saved.modeling.scenarios.length,1);
    assert.equal(JSON.stringify(saved.data),original);assert.equal(saved.localOnly,true);
    await page.setViewportSize({width:390,height:768});
    await click('#wbCompact');
    for(const width of [1920,1093,910,768,390]){
      await page.setViewportSize({width,height:640});
      assert(await page.evaluate(()=>document.querySelector('#wbHome').scrollWidth<=document.querySelector('#wbHome').clientWidth));
    }
    await click('#wbMenu');await click('#wbGo');await click('#wbTop');
    await click('[data-wb-target=labOpen]');await el('dialog.lab-dialog').waitFor();
    await page.keyboard.press('Escape');
    assert.deepEqual(errors,[]);
    console.log('PASS PR10 · classic / home / filters / dirty draft / single revision / responsive / offline');
  }finally{await browser?.close();server.closeAllConnections();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
