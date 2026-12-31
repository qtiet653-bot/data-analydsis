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
    const glassOn = () => el('#wbGlass').getAttribute('aria-pressed');
    assert.equal(await glassOn(),'true');
    await click('#wbGlass');
    assert.equal(await el('.wb-ribbon').isVisible(),false);
    await page.reload();await el('.wb-empty').waitFor();
    assert.equal(await glassOn(),'false');
    await click('#wbGlass');
    assert.equal(await el('.wb-ribbon').isVisible(),true);
    await page.emulateMedia({forcedColors:'active'});
    await page.waitForFunction(()=>document.querySelector('#wbGlass').disabled);
    assert.equal(await glassOn(),'false');
    await page.emulateMedia({forcedColors:'none'});
    await page.waitForFunction(()=>!document.querySelector('#wbGlass').disabled);
    assert.equal(await glassOn(),'true');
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
    assert.equal(await el('.kpi-label').filter({hasText:'营业收入'}).first().getAttribute('title'),'Revenue');
    await click('[data-history=roe]');
    const hist=el('.hist-proof[open]');
    assert.match(await hist.innerText(),/36\.4%/);
    assert.match(await hist.innerText(),/2024/);
    assert.equal(await hist.getByRole('button',{name:'关闭'}).innerText(),'×');
    assert.match(await hist.locator('h3 span').first().getAttribute('title'),/净资产收益率/);
    await page.keyboard.press('Escape');
    await button('财务比率');
    const keys=await page.evaluate(()=>Fin.METRICS.map(m=>m.key));
    const names=el('.metric-name span[title]');
    assert.equal(await names.count(),keys.length);
    await names.filter({hasText:'ROIC'}).hover();
    assert.match(await names.filter({hasText:'ROIC'}).getAttribute('title'),/投入资本回报率 · Return on Invested Capital/);
    assert.equal(await names.filter({hasText:'营收增速'}).getAttribute('title'),'Revenue Growth');
    for(const key of keys){
      await el('[data-ratio="'+key+'"]').last().click();
      assert(await hist.locator('strong').count()>=2,key);
      if(key==='roic'){
        assert.match(await hist.innerText(),/借款代理/);
        assert.match(await hist.locator('p span').first().getAttribute('title'),/息税前利润/);
      }
      await hist.locator('button').click();
    }
    await el('[data-ratio=revGrowth]').first().click();
    assert.match(await hist.innerText(),/缺少唯一可比/);
    await page.keyboard.press('Escape');
    await button('情景建模');await click('.mw-confirm input');
    const growth=page.getByLabel('营收增速冲击',{exact:true});
    await growth.fill('-200');
    await click('#wbGo');assert.match(await el('#wbState').textContent(),/未保存/);
    await click('#wbResume');assert.equal(await growth.inputValue(),'-200');
    await click('#wbGo');await el('#wbSearch').fill('海岚');
    let prompts=0;
    page.on('dialog',async d=>{prompts++;await d.dismiss();});
    await Promise.all([page.waitForEvent('dialog'),click('.wb-row')]);await growth.waitFor();
    assert.equal(await growth.inputValue(),'-200');assert.equal(prompts,1);
    await page.getByLabel('情景名称',{exact:true}).fill('试算 A');
    await page.getByLabel('假设理由',{exact:true}).fill('测试回放');
    await button('运行试算');await el('[data-mw-status]').filter({hasText:'试算完成'}).waitFor();
    const bridge=el('.mw-bridge');
    await click('.mw-bridge summary');
    assert.equal(await el('.mw-bridge > div').count(),8);
    assert.match(await bridge.innerText(),/− \(-140,000,000\)/);
    assert.match(await bridge.innerText(),/820,000,000 ≈ 15\.41/);
    await page.setViewportSize({width:390,height:768});
    assert(await bridge.evaluate(b=>b.scrollWidth<=b.clientWidth));
    await page.setViewportSize({width:1366,height:768});
    await page.setViewportSize({width:1280,height:720});
    assert(await el(".mw-inspect .mw-scroll").evaluate(b=>b.scrollWidth<=b.clientWidth),"1280 forecast overflow");
    assert.match(await el('.mw-inspect th').filter({hasText:'FCFF'}).getAttribute('title'),/企业自由现金流/);
    const proof=el('.mw-proof');
    assert.match(await proof.innerText(),/2026 年 · FCFF/);
    await el('[data-proof=pv]').nth(1).press('Enter');
    assert.match(await proof.innerText(),/2027 年 · 现值/);
    assert.match(await proof.innerText(),/WACC/);
    await el('[data-proof=revenue]').first().click();
    assert.match(await proof.innerText(),/17.899565%/);
    await growth.fill('-100');
    assert(await proof.isHidden());
    assert(await bridge.isHidden());
    assert(await el('[data-proof=fcff]').first().isDisabled());
    await button('撤销上次编辑');
    assert.equal(await growth.inputValue(),'-200');
    await button('运行试算');await proof.waitFor();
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
    for(const width of [1920,1241,1093,910,768,320,390]){
      await page.setViewportSize({width,height:640});
      assert(await page.evaluate(()=>document.querySelector('#wbHome').scrollWidth<=document.querySelector('#wbHome').clientWidth));
    }
    await click('#wbMenu');await click('#wbGo');await click('#wbTop');
    await click('[data-wb-target=labOpen]');await el('dialog.lab-dialog').waitFor();
    await page.keyboard.press('Escape');
    await page.setViewportSize({width:1366,height:768});
    page.removeAllListeners("dialog");
    page.on("dialog",d=>d.accept());
    for(const [id,patch,reason] of [
      ['debt',{useBorrowingsProxy:false},'净债务未核实'],
      ['shares',{shares:null},'缺少可核验股数'],
      ['price',{price:null},'缺少可用现价']
    ]){
      await page.evaluate(async ({id,patch})=>{
        const m=Fin.sampleModel();
        m.id=id;m.name='缺项-'+id;
        Object.assign(m.assumptions,{wacc:0.09},patch);
        await Store.saveDataset(m);
      },{id,patch});
      await page.reload({timeout:20000});
      await el('.wb-row').filter({hasText:'缺项-'+id}).click();
      await button('情景建模');await click('.mw-confirm input');
      await button('运行试算');await click('.mw-bridge summary');
      assert((await bridge.innerText()).includes(reason),id+' missing reason');
      assert.match(await el('.mw-bridge > div').nth(3).innerText(),/≈/);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS PR11 · history / forecast / valuation / stale / undo / partial outputs');
    console.log('PASS PR10 · classic / home / glass / filters / dirty draft / single revision / responsive / offline');
  }finally{await browser?.close();server.closeAllConnections();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
