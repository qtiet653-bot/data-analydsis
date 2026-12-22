'use strict';
// 仅连接本机开发服务器；新建隔离浏览器上下文，不读取用户浏览器数据。
// Windows: 双击 启动应用.bat；安装 Playwright 后执行 node tools/pr3-browser-check.cjs
// 如使用系统 Chrome/Edge，设置 INSIGHT_CHROME 为其可执行文件完整路径。
const assert=require('node:assert/strict'),fs=require('node:fs/promises');
(async()=>{
 const {chromium}=require('playwright');
 const url=process.env.INSIGHT_LOCAL_URL||'http://127.0.0.1:8931/index.html';
 assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname),'仅允许本地服务器');
 const browser=await chromium.launch(process.env.INSIGHT_CHROME?{executablePath:process.env.INSIGHT_CHROME}:{});
 try{
  const page=await browser.newPage({acceptDownloads:true}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(url);await page.waitForLoadState('load');
  await page.waitForFunction(()=>window.FinUI&&window.Fin&&window.Store&&window.Backup);
  await page.evaluate(async()=>{
   const m=Fin.parseTable('PR3 非敏感回归样例',[
    ['科目','2022','2024','2025E'],['营业收入',100,121,1000],['营业成本',75,80,100],['营业利润',20,30,100],
    ['财务费用',0,0,0],['利润总额',20,30,100],['所得税费用',4,6,20],['有息负债',20,0,100],
    ['所有者权益合计',60,135,100],['总资产',100,150,200],['总负债',40,15,100],
    ['货币资金',5,5,10],['资本开支',4,0,100]
   ],{unit:'元',scope:'consolidated',currency:'CNY'}).model;
   m.assumptions={...m.assumptions,wacc:.1,taxRate:.15};await Store.saveDataset(m);
   const root=document.createElement('main');root.id='pr3-regression';document.body.appendChild(root);
   root.style.cssText='position:fixed;inset:0;z-index:99999;overflow:auto;background:white';
   FinUI.mount(root,{toast(){}});FinUI.show(m);
  });
  const root=page.locator('#pr3-regression');
  const tab=name=>root.getByRole('button',{name,exact:true}).click();
  const download=async name=>{
   await root.locator('.export-btn').click();
   const wait=page.waitForEvent('download');await root.locator('.ei-label').filter({hasText:name}).click();
   const d=await wait;return fs.readFile(await d.path(),'utf8');
  };
  // flushCharts() 在下一帧渲染 SVG（120ms 定时器兜底）。等待实际图表就绪，
  // 而非固定 sleep；在同一次 DOM 读取中确认五维标签与取数，保留全页严格比较。
  const historicalSnapshot=async()=>{
   await tab('财务比率');
   const snapshot=await page.waitForFunction(expected=>{
    const body=document.querySelector('#pr3-regression .fin-tab-body');
    const svg=body?.querySelector('.radar-flex .chart-box svg.chart-svg');
    if(!svg)return false;
    const labels=Array.from(svg.querySelectorAll('text'),node=>node.textContent.trim());
    if(labels.length!==expected.length||!expected.every(label=>labels.includes(label)))return false;
    if(svg.querySelectorAll('circle').length!==expected.length)return false;
    return {text:body.innerText,labels};
   },['盈利能力','成长能力','偿债能力','营运能力','现金流质量'],{polling:50,timeout:10000});
   try{return await snapshot.jsonValue();}finally{await snapshot.dispose();}
  };
  const historical=await historicalSnapshot();
  const before=await download('全部数据（CSV）');
  const doc=await download('计算过程说明书（Markdown）');
  await tab('估值');
  const tax=()=>root.locator('.assump-field').filter({hasText:'所得税率'}).locator('input');
  const setTax=async v=>{await tax().fill(v);await tax().press('Tab');};
  await setTax('0');assert.equal(await page.evaluate(()=>FinUI.current().assumptions.taxRate),0);
  const zero=await page.evaluate(()=>Fin.dcf(FinUI.current()).rows[0].fcff);
  await setTax('25');assert.equal(await page.evaluate(()=>FinUI.current().assumptions.taxRate),.25);
  assert.ok(await page.evaluate(()=>Fin.dcf(FinUI.current()).rows[0].fcff)<zero);
  await setTax('101');assert.equal(await page.evaluate(()=>FinUI.current().assumptions.taxRate),.25);
  assert.match(await tax().evaluate(e=>e.validationMessage),/税率/);
  await setTax('');assert.equal(await page.evaluate(()=>Fin.resolveAssumptions(FinUI.current()).assumptions.taxRate),.2);
  assert.deepEqual(await historicalSnapshot(),historical,'财务比率页历史文字和雷达图五维标签必须保持一致');
  const after=await download('全部数据（CSV）'),afterDoc=await download('计算过程说明书（Markdown）');
  assert.equal(after.split('## 估值状态')[0],before.split('## 估值状态')[0]);
  assert.equal(afterDoc.split('## 二、财务比率')[1].split('## 五、DCF')[0],doc.split('## 二、财务比率')[1].split('## 五、DCF')[0]);
  assert.doesNotMatch(afterDoc,/\b(?:NaN|Infinity)\b/);
  assert.match(after,/基准实际年度,2024/);
  const restored=await page.evaluate(async()=>{
   FinUI.cancelPending();const m=FinUI.current();await Store.saveDataset(m,{existing:true});
   const packed=Backup.parseText(JSON.stringify(await Backup.build()));
   await Store.deleteDataset(m.id,{expectedRevision:Store.token(m)});await Backup.restore(packed,'merge');
   const recovered=await Store.getDataset(m.id);
   return JSON.stringify(recovered.cellMeta)===JSON.stringify(m.cellMeta)&&
    JSON.stringify(Fin.computeRatios(recovered))===JSON.stringify(Fin.computeRatios(m))&&
    recovered.assumptions.taxRate===null;
  });
  assert.equal(restored,true);assert.deepEqual(errors,[]);
  console.log('PASS：本地真实浏览器、历史页及 CSV/Markdown、零值/自动/非法输入、备份还原');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
