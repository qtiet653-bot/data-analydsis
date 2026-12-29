'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('playwright');
const {fixture}=require('./pr9-fixture.cjs');
const L=require('../js/linked'),P=require('../js/panel');
(async()=>{
  const f=await fixture({timeout:3000});
  let browser;
  try{
    browser=await chromium.launch(process.env.INSIGHT_CHROME?{executablePath:process.env.INSIGHT_CHROME}:{});
    const page=await browser.newPage({viewport:{width:1440,height:1000}});
    page.setDefaultTimeout(8000);
    const errors=[],external=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',d=>d.accept());
    await page.route('**/*',route=>{
      const u=new URL(route.request().url());
      if(/^https?:$/.test(u.protocol)&&u.hostname!=='127.0.0.1'){external.push(u.hostname);return route.abort();}
      return route.continue();
    });
    const launch=new URL(f.app.launchURL());launch.search='?cloudStart=1';
    const resumed=page.waitForResponse(r=>r.url()===launch.origin+'/api/v1/session'&&r.request().method()==='GET');
    await page.goto(launch.href);assert.equal((await resumed).status(),200);
    const lab=page.locator('dialog.lab-dialog'),button=(node,name)=>node.getByRole('button',{name,exact:true});
    const click=name=>button(lab,name).click();
    const download=async name=>{
      const pending=page.waitForEvent('download');await click(name);
      return fs.readFileSync(await (await pending).path());
    };
    await page.locator('#labOpen').click();
    const run=async()=>{
      await lab.getByLabel(/已核对数据来源|已核对权益/).check();
      await click('计算并核对');
    };
    await run();
    assert.deepEqual(JSON.parse(await download('导出模型输入')),L.example());
    const workbook=await download('导出公式 Excel');
    assert.equal(workbook.toString('ascii',0,2),'PK');
    const blank=await download('下载空白对账表');
    await lab.locator('input[aria-label="导入手工值"]').setInputFiles({name:'manual.csv',mimeType:'text/csv',buffer:blank});
    await lab.getByText(/已核对 180 项 · 一致 0 项/).waitFor();
    assert.equal(P.matrix((await download('导出逐项差异')).toString()).length,181);
    await lab.getByLabel('货币资金（元）',{exact:true}).fill('0');
    assert.equal(await button(lab,'导出公式 Excel').count(),0);
    await run();await lab.getByText(/OPENING_BALANCE/).waitFor();
    await lab.locator('input[type=file]').setInputFiles({name:'input.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(L.example()))});
    await lab.getByLabel('货币资金（元）',{exact:true}).filter({visible:true}).waitFor();
    await run();await button(lab,'导出公式 Excel').waitFor();
    await click('金融机构');await run();
    assert.deepEqual(JSON.parse(await download('导出模型输入')),L.example(L.capital));
    await click('公司面板');await click('载入两张样例表');
    const construct=async()=>{await lab.getByLabel(/两表来自/).check();await click('构建样本与回归');};
    await construct();
    await lab.getByText(/37 条观测/).waitFor();
    const input=JSON.parse(await download('导出复现输入')),r=P.rebuild(input);
    assert.equal(r.regression.n,37);
    assert.equal((await download('导出长表')).toString(),P.csv(r.panel.rows,P.panelKeys(r.panel.rows)));
    assert.equal((await download('导出 Stata 脚本')).toString(),P.stata(r.regression));
    await lab.getByLabel('使用全部最新重述').check();
    assert.equal(await button(lab,'导出长表').count(),0);
    await construct();
    assert.equal(P.rebuild(JSON.parse(await download('导出复现输入'))).panel.rows.find(t=>t.firm==='F1'&&t.year===2024).version,'v2');
    const file=async(label,name,text)=>lab.locator('input[aria-label="'+label+'"]').setInputFiles({
      name,mimeType:'application/octet-stream',buffer:Buffer.from(text)});
    await file('导入财务年报','bad.xlsx',workbook);
    await lab.locator('[role=status]').filter({hasText:/无公式|一个可见工作表/}).waitFor();
    const data=P.example();
    await file('导入财务年报','r.csv',data.reports.replace('assets','原资产'));
    await lab.getByText(/r.csv/).waitFor();
    await construct();await lab.getByText(/先完成两表/).waitFor();
    await file('导入披露日期','n.csv',data.notices);await lab.getByText(/n.csv/).waitFor();
    await lab.getByLabel('总资产 · assets').selectOption('原资产');
    const mapping=JSON.parse(await download('保存映射'));
    assert.equal(mapping.mapping.reports.assets,'原资产');
    await construct();await lab.getByText(/37 条观测/).waitFor();
    await page.setViewportSize({width:390,height:844});
    assert(await lab.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
    await click('关闭预览');await page.setViewportSize({width:1440,height:1000});
    const before=await page.evaluate(async()=>{
      const m=Fin.sampleModel();m.id='phase3-test';m.name='测试工业企业';await Store.saveDataset(m);
      const el=document.createElement('main');el.id='phase3-screen';
      el.style.cssText='position:fixed;inset:0;z-index:99999;overflow:auto;background:white';
      document.body.append(el);FinUI.mount(el,{toast(){}});FinUI.show(await Store.getDataset(m.id));
      return JSON.stringify(await Store.getDataset(m.id));
    });
    const root=page.locator('#phase3-screen'),btn=name=>button(root,name);
    await btn('情景建模').click();
    await root.locator('.mw-confirm input').check();await btn('运行试算').click();
    await btn('带入三表预览').click();
    await lab.getByText(/已从冻结/).waitFor();
    assert.equal(await lab.getByLabel('固定资产净额（元）',{exact:true}).inputValue(),'');
    assert.equal(await lab.getByLabel('有息债务（元）',{exact:true}).inputValue(),'');
    assert(Number(await lab.getByLabel('营业收入（元）',{exact:true}).inputValue())>0);
    await click('关闭预览');
    assert.equal(await page.evaluate(async()=>JSON.stringify(await Store.getDataset('phase3-test'))),before);
    const mode=root.locator('select[aria-label="助手模式"] option[value="deepseek"]');
    assert.equal(await mode.count(),1);
    await btn('禁用本项目云端助手').click();await btn('恢复云端逐次授权').waitFor();
    assert.equal(await mode.count(),0);
    assert.equal(await page.evaluate(async()=>{
      const archive=await Backup.build();
      if(!archive.datasets.find(d=>d.id==='phase3-test').localOnly)return false;
      await Backup.restore(archive,'replace');
      return (await Store.getDataset('phase3-test')).localOnly;
    }),true);
    assert.equal(await page.evaluate(async()=>{
      const row=await Store.getDataset('phase3-test');delete row.localOnly;
      return (await Store.saveDataset(row,{existing:true})).localOnly;
    }),true);
    await btn('重载版本列表（保留草稿）').click();await btn('恢复云端逐次授权').click();
    await btn('禁用本项目云端助手').waitFor();assert.equal(await mode.count(),1);
    // Simulate a second editor changing permission between preview and confirmation.
    const assistant=root.locator('.fa-box');
    await assistant.locator('summary').click();
    await root.getByLabel('助手模式').selectOption('deepseek');
    await btn('查看云端配置与预算').click();
    await assistant.getByText(/配置来自本机/).waitFor();
    await root.getByLabel('情景调整问题').fill('营收增速下降 200 bp');
    await assistant.getByRole('checkbox').check();await btn('预览外发问题').click();
    await btn('确认外发并计费').waitFor();
    await page.evaluate(async()=>{
      const current=await Store.getDataset('phase3-test');
      await Store.saveDataset({...current,localOnly:true},{existing:true});
    });
    await btn('确认外发并计费').click();
    await assistant.getByText(/敏感项目只可使用/).waitFor();
    await btn('重载版本列表（保留草稿）').click();await btn('恢复云端逐次授权').waitFor();
    assert.equal(await mode.count(),0);
    assert.deepEqual(external,[]);assert.equal(f.calls.length,0);assert.deepEqual(errors,[]);
    console.log('PASS Phase 3 Chromium · statements, XLSX/JSON, capital, point-in-time samples, CSV, mapping, handoff and privacy');
  }finally{await browser?.close();await f.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
