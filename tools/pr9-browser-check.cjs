'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {fixture,dummy}=require('./pr9-fixture.cjs');
(async()=>{
  const f=await fixture({timeout:3000});
  let browser;
  try{
    browser=await chromium.launch(process.env.INSIGHT_CHROME?{executablePath:process.env.INSIGHT_CHROME}:{});
    const page=await browser.newPage({viewport:{width:1440,height:1000}});
    const errors=[],external=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const u=new URL(route.request().url());
      if(/^https?:$/.test(u.protocol)&&u.hostname!=='127.0.0.1'){external.push(u.hostname);return route.abort();}
      return route.continue();
    });
    const launch=new URL(f.app.launchURL());
    launch.search='?cloudStart=1';
    const resumed=page.waitForResponse(r=>r.url()===launch.origin+'/api/v1/session'&&r.request().method()==='GET');
    await page.goto(launch.href);
    assert.equal((await resumed).status(),200);
    assert.equal(new URL(page.url()).hash,'');
    await page.waitForFunction(()=>window.AssistantUI&&window.FinUI&&window.Store);
    const before=await page.evaluate(async()=>{
      const m=Fin.sampleModel();m.id='pr9-test';m.name='测试工业企业';
      await Store.saveDataset(m);
      const el=document.createElement('main');el.id='pr9-screen';
      el.style.cssText='position:fixed;inset:0;z-index:99999;overflow:auto;background:white';
      document.body.append(el);FinUI.mount(el,{toast(){}});FinUI.show(await Store.getDataset(m.id));
      return JSON.stringify(await Store.getDataset(m.id));
    });
    const root=page.locator('#pr9-screen'),btn=name=>root.getByRole('button',{name,exact:true});
    const q=root.getByLabel('情景调整问题'),growth=root.getByLabel('营收增速冲击',{exact:true});
    const assistant=root.locator('.fa-box');
    await btn('情景建模').click();
    await root.locator('.mw-confirm input').check();
    await assistant.locator('summary').click();
    await root.getByLabel('助手模式').selectOption('deepseek');
    await btn('查看云端配置与预算').click();
    await assistant.getByText(/配置来自本机/).waitFor();
    const consent=assistant.getByRole('checkbox');
    const preview=async()=>{await consent.check();await btn('预览外发问题').click();await btn('确认外发并计费').waitFor();};
    await q.fill('营收增速下降 200 bp');
    await preview();
    await btn('取消发送').click();
    assert.equal(f.calls.length,0);
    await preview();
    await q.fill('营收增速下降 100 bp');
    assert.equal(await btn('确认外发并计费').count(),0);
    await q.fill('营收增速下降 200 bp');
    await preview();
    const raw=await assistant.locator('pre').textContent();
    assert.ok(!raw.includes('测试工业企业')&&!raw.includes(dummy));
    assert.equal(f.calls.length,0);
    await btn('确认外发并计费').click();
    await btn('确认调整并试算').waitFor();
    assert.equal(f.calls.length,1);assert.equal(f.calls[0].body,raw);
    assert.equal(await growth.inputValue(),'0');
    await assistant.getByText(/本次输入 100/).waitFor();
    assert.equal(await page.evaluate(async()=>JSON.stringify(await Store.getDataset('pr9-test'))),before);
    await btn('确认调整并试算').click();
    await root.locator('[data-mw-status]').filter({hasText:'试算完成'}).waitFor();
    assert.equal(await growth.inputValue(),'-200');
    assert.ok(!(await page.content()).includes(dummy));
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    console.log('PASS PR9 浏览器：配置、外发预览、取消、改写、费用、两次确认及项目隔离（模拟 DeepSeek）');
  }finally{f.close();if(browser)await browser.close();}
})().catch(e=>{console.error(String(e.stack||e).replace(/#bootstrap=[\w-]+/g,'#bootstrap=[redacted]'));process.exitCode=1;});
