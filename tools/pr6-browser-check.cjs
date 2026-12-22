'use strict';
// A real Chromium test with a fresh browser profile; never touches the user's ordinary profile.
const assert=require('node:assert/strict'),fs=require('node:fs/promises');
const {chromium}=require('playwright');
const url=process.env.INSIGHT_LOCAL_URL||'http://127.0.0.1:8931/index.html';
(async()=>{
  assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname),'仅本机服务');
  const browser=await chromium.launch(process.env.INSIGHT_CHROME?{executablePath:process.env.INSIGHT_CHROME}:{});
  try{
    const context=await browser.newContext({acceptDownloads:true,viewport:{width:1440,height:1000}});
    const page=await context.newPage(),other=await context.newPage(),errors=[];
    for(const p of [page,other]){p.on('pageerror',e=>errors.push(e.message));await p.goto(url);await p.waitForFunction(()=>window.ModelingUI&&window.Store&&window.FinUI);}
    const fixture=await page.evaluate(async()=>{
      const m=Fin.sampleModel();m.id='pr6-browser-fixture';m.name='PR6 虚构工业企业';
      await Store.saveDataset(m);return {id:m.id,history:JSON.stringify(Fin.computeRatios(m)),quick:JSON.stringify(Fin.dcf(m)),original:JSON.stringify(m.data)};
    });
    async function mount(p){
      await p.evaluate(async id=>{
        const m=await Store.getDataset(id);
        const el=document.createElement('main');el.id='pr6-regression';el.style.cssText='position:fixed;inset:0;z-index:99999;overflow:auto;background:#f6f7fb';document.body.append(el);
        FinUI.mount(el,{toast(){}});FinUI.show(m);
      },fixture.id);
      await p.locator('#pr6-regression').getByRole('button',{name:'情景建模',exact:true}).click();
      await p.getByText('确认上述基期、范围、来源及债务口径，且适用于一般非金融企业').waitFor();
    }
    await mount(page);await mount(other);
    const root=page.locator('#pr6-regression'),root2=other.locator('#pr6-regression');
    const btn=(r,n)=>r.getByRole('button',{name:n,exact:true});
    const field=(r,n)=>r.getByLabel(n,{exact:true});
    const confirm=async r=>r.locator('.mw-confirm input').check();
    const trial=async r=>{await btn(r,'运行试算').click();await r.locator('[data-mw-status]').filter({hasText:'试算完成'}).waitFor();};
    const download=async(r,name)=>{
      const p=r===root?page:other, waiting=p.waitForEvent('download');await btn(r,name).click();
      const d=await waiting;return fs.readFile(await d.path(),'utf8');
    };
    // Legacy read does not create modeling. Two tabs capture the same expected revision.
    assert.equal(await page.evaluate(async id=>(await Store.getDataset(id)).modeling,fixture.id),undefined);
    await confirm(root);await field(root,'预测年数').selectOption('3');
    await field(root,'营收增速 全期').fill('5');await field(root,'营收增速 第2年').fill('0');
    await field(root,'预测税率 第2年').fill('0');await field(root,'营收增速冲击').fill('-200');
    await field(root,'EBIT 利润率冲击').fill('-100');await trial(root);
    assert.equal(await root.locator('.mw-chart svg.chart-svg').count()>0||await root.locator('.mw-chart svg.chart-svg').waitFor().then(()=>true),true);
    await field(root,'手动 WACC').fill('invalid');assert.equal(await btn(root,'导出 JSON').isDisabled(),true);
    await btn(root,'运行试算').click();await root.locator('[data-mw-status]').filter({hasText:'有效数字'}).waitFor();
    assert.equal(await btn(root,'保存新修订').isDisabled(),true);assert.equal(await root.locator('[data-mw-result].mw-stale').count(),1);
    await btn(root,'撤销上次编辑').click();await trial(root);
    await field(root,'情景名称').fill('A');await field(root,'假设理由').fill('年度覆盖测试');
    const json=JSON.parse(await download(root,'导出 JSON'));
    assert.equal(json.revision.result.run.result.rows[1].assumptions.growth,-.02);
    assert.equal(json.revision.result.run.result.rows[1].assumptions.taxRate,0);
    const csv=await download(root,'导出 CSV'),md=await download(root,'导出 Markdown');
    assert.ok(csv.includes(String(json.revision.result.run.result.rows[0].fcff)));assert.ok(md.includes(json.snapshot.snapshotId));
    // Other window has an independently calculated draft before the first save.
    await confirm(root2);await field(root2,'情景名称').fill('B');await field(root2,'假设理由').fill('冲突验收');await trial(root2);
    await btn(root,'保存新修订').click();
    await root.locator('[data-mw-status]').filter({hasText:'历史修订 · 只读'}).waitFor();
    await btn(root2,'保存新修订').click();
    await root2.locator('[data-mw-status]').filter({hasText:'已更新或删除'}).waitFor();
    assert.equal(await btn(root2,'导出 JSON').isEnabled(),true);
    assert.equal(await field(root2,'情景名称').inputValue(),'B');
    await btn(root2,'重载版本列表（保留草稿）').click();
    await root2.getByText(/已保存 1 个追加修订/).waitFor();
    await btn(root2,'保存新修订').click();
    await root2.locator('[data-mw-status]').filter({hasText:'历史修订 · 只读'}).waitFor();
    // First page reloads, views and copies saved history; no overwritten revision.
    await btn(root,'重载版本列表（保留草稿）').click();await root.getByText(/已保存 2 个追加修订/).waitFor();
    await btn(root,'复制为草稿').click();await field(root,'情景名称').fill('A2');await field(root,'假设理由').fill('复制修订');
    await field(root,'营收增速 第2年').fill('');await trial(root);
    const copyJSON=JSON.parse(await download(root,'导出 JSON'));
    const copiedGrowth=copyJSON.revision.result.run.result.rows[1].assumptions.growth;
    // 5% - 200bp is 3%; IEEE-754 may represent it as 0.030000000000000002.
    assert.ok(Number.isFinite(copiedGrowth)&&Math.abs(copiedGrowth-.03)<=1e-12,'Expected inherited second-year growth of 3%');
    // Inject real browser transaction failure at put; no localStorage downgrade, draft retained.
    await page.evaluate(()=>{const put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(...args){IDBObjectStore.prototype.put=put;throw new DOMException('模拟配额不足','QuotaExceededError');};});
    await btn(root,'保存新修订').click();await root.locator('[data-mw-status]').filter({hasText:'模拟配额不足'}).waitFor();
    assert.equal(await btn(root,'导出 JSON').isEnabled(),true);
    assert.equal(await page.evaluate(async()=> (await Store.usage()).mode),'IndexedDB');
    await btn(root,'保存新修订').click();await root.locator('[data-mw-status]').filter({hasText:'历史修订 · 只读'}).waitFor();
    const check=await page.evaluate(async ({id,history,quick,original})=>{
      const m=await Store.getDataset(id);
      const h=JSON.stringify(Fin.computeRatios(m))===history&&JSON.stringify(Fin.dcf(m))===quick&&JSON.stringify(m.data)===original;
      const backup=await Backup.build();let rejected=false;
      const bad=structuredClone(backup);bad.datasets.find(d=>d.id===id).modeling.scenarios[0].reason='damage';
      try{await Backup.restore(bad,'replace');}catch(e){rejected=true;}
      const after=await Store.getDataset(id);const unchanged=JSON.stringify(after)===JSON.stringify(m);
      const put=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(){IDBObjectStore.prototype.put=put;throw new DOMException('restore quota','QuotaExceededError');};
      let quotaRollback=false;try{await Backup.restore(backup,'replace');}catch(e){quotaRollback=JSON.stringify(await Store.getDataset(id))===JSON.stringify(m);}
      const pack=await Demo.exportPack('demo',[id]);
      const demoSafe=!pack.json.datasets[0].modeling&&Object.keys(pack.json.messages).length===0;
      const legacy=structuredClone(m);await Store.deleteDataset(id,{expectedRevision:Store.token(m)});
      let blocked=false;try{await Store.saveDataset(legacy,{existing:true});}catch(e){blocked=e.code==='CONFLICT';}
      await Backup.restore(backup,'replace');const restored=await Store.getDataset(id);
      return {h,rejected,unchanged,quotaRollback,demoSafe,blocked,count:restored.modeling.revision,same:JSON.stringify(restored.modeling)===JSON.stringify(m.modeling),tokenChanged:Store.token(restored)!==Store.token(m)};
    },fixture);
    assert.deepEqual(check,{h:true,rejected:true,unchanged:true,quotaRollback:true,demoSafe:true,blocked:true,count:3,same:true,tokenChanged:true});
    // Deferred quick-assumption write is canceled on switching to another model.
    await page.evaluate(async({id})=>{
      const m=await Store.getDataset(id);FinUI.show(m);
      const other=Fin.sampleModel();other.id='pr6-switch-target';await Store.saveDataset(other);
    },fixture);
    await btn(root,'估值').click();
    const tax=root.locator('.assump-field').filter({hasText:'所得税率'}).locator('input');
    const priorTax=await page.evaluate(async id=>(await Store.getDataset(id)).assumptions.taxRate,fixture.id);
    await tax.fill('13');await tax.press('Tab');
    await page.evaluate(async()=>FinUI.show(await Store.getDataset('pr6-switch-target')));
    await page.waitForTimeout(900); // deliberately crosses the 700ms legacy debounce
    assert.equal(await page.evaluate(async id=>(await Store.getDataset(id)).assumptions.taxRate,fixture.id),priorTax);
    assert.deepEqual(errors,[]);
    console.log('PASS: PR6 真浏览器工作区、零值/撤销、三格式导出、双窗口冲突、配额失败、追加修订、历史隔离、损坏备份与事务恢复');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
