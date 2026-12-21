'use strict';
// Use the existing local server and a fresh Chromium context. No project data is saved.
const assert=require('node:assert/strict');
const expected=require('./fixtures/pr4-reference.json');
(async()=>{
 const {chromium}=require('playwright');
 const url=process.env.INSIGHT_LOCAL_URL||'http://127.0.0.1:8931/index.html';
 assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname),'仅允许本地服务器');
 const browser=await chromium.launch(process.env.INSIGHT_CHROME?{executablePath:process.env.INSIGHT_CHROME}:{});
 try{
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(url);await page.waitForFunction(()=>window.FinSnapshot&&window.FinScenario&&window.FinUI);
  const values=await page.evaluate(async()=>{
   const m=Fin.sampleModel(),before=JSON.stringify(m),history=JSON.stringify(Fin.computeRatios(m));
   const s=await FinSnapshot.capture(m),results={};
   for(const [id,growthBp,marginBp] of [['B',0,0],['G',-200,0],['M',0,-100],['J',-200,-100]]){
    const r=await FinScenario.run(s,{growthBp,marginBp});results[id]=r.result;
   }
   const unchanged=before===JSON.stringify(m)&&history===JSON.stringify(Fin.computeRatios(m));
   m.data.revenue[4]=1;
   const replay=await FinScenario.run(JSON.parse(JSON.stringify(s)),{growthBp:-200,marginBp:-100});
   return {results,unchanged,replay:replay.result.perShare,digest:s.snapshotId,secure:window.isSecureContext};
  });
  assert.ok(values.secure&&values.unchanged);assert.match(values.digest,/^[a-f0-9]{64}$/);
  for(const [id,r] of Object.entries(values.results)){
   const golden=expected.results[id].expected;
   assert.equal(r.level,golden.level);assert.equal(r.rows.length,5);
   assert.ok(Math.abs(r.perShare-golden.perShare)<1e-9);
   for(let i=0;i<5;i++)for(const key of ['revenue','ebit','nopat','da','capex','dnwc','fcff','pv']){
    const want=golden.rows[i][key];
    assert.ok(Math.abs(r.rows[i][key]-want)<=Math.max(.01,Math.abs(want)*1e-10),id+' '+i+' '+key);
   }
  }
  assert.equal(values.replay,values.results.J.perShare);assert.deepEqual(errors,[]);
  console.log('PASS：Chromium 实际页面加载、四组情景 20 行、摘要、历史隔离与 JSON 回放');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
