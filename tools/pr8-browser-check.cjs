'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const fixture=require('./pr8-fixture.cjs');
(async()=>{
  const f=await fixture();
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
    await page.goto(f.app.launchURL());
    await page.waitForFunction(()=>window.AssistantUI&&window.FinUI&&window.Store);
    const before=await page.evaluate(async()=>{
      const m=Fin.sampleModel();m.id='pr8-test';m.name='测试工业企业';
      await Store.saveDataset(m);
      const el=document.createElement('main');el.id='pr8-screen';
      el.style.cssText='position:fixed;inset:0;z-index:99999;overflow:auto;background:white';
      document.body.append(el);FinUI.mount(el,{toast(){}});FinUI.show(await Store.getDataset(m.id));
      return JSON.stringify(await Store.getDataset(m.id));
    });
    const root=page.locator('#pr8-screen'),btn=name=>root.getByRole('button',{name,exact:true});
    const q=root.getByLabel('情景调整问题'),growth=root.getByLabel('营收增速冲击',{exact:true});
    const assistant=root.locator('.fa-box');
    await btn('情景建模').click();
    await root.locator('.mw-confirm input').check();
    await assistant.locator('summary').click();
    await q.fill('营收增速下降 2%');
    await btn('生成调整预览').click();
    await assistant.getByText(/目标值与变化量/).waitFor();
    await q.fill('营收增速下降 200 bp');
    await btn('生成调整预览').click();
    await btn('确认调整并试算').waitFor();
    assert.equal(await growth.inputValue(),'0');
    assert.equal(await assistant.locator('tbody tr').first().locator('td').first().innerText(),'2026');
    await btn('确认调整并试算').click();
    await root.locator('[data-mw-status]').filter({hasText:'试算完成'}).waitFor();
    assert.equal(await growth.inputValue(),'-200');
    await btn('解释变化').click();
    await assistant.getByText(/ΔFCFF =/).waitFor();
    assert.equal(f.requests.length,0);
    await root.getByLabel('助手模式').selectOption('ollama');
    await btn('检查本地模型').click();
    await assistant.getByText(/已核对本地安装记录/).waitFor();
    await btn('预览本机请求').click();
    await btn('取消发送').click();
    assert.equal(f.calls.length,0);
    await btn('预览本机请求').click();
    await btn('确认调用本地模型').click();
    await btn('确认调整并试算').waitFor();
    assert.equal(f.calls.length,1);
    assert.ok(!f.calls[0].text.includes('测试工业企业'));
    await growth.fill('15');
    assert.equal(await btn('确认调整并试算').count(),0);
    assert.equal(await page.evaluate(async()=>JSON.stringify(await Store.getDataset('pr8-test'))),before);
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    console.log('PASS PR8 浏览器：澄清、候选、确认试算、事实解释、模拟 Ollama、失效和存储隔离');
  }finally{f.close();if(browser)await browser.close();}
})().catch(e=>{console.error(String(e.stack||e).replace(/#bootstrap=[\w-]+/g,'#bootstrap=[redacted]'));process.exitCode=1;});
