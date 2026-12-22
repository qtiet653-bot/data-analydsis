'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
global.window=global;
for(const f of ['data','fin-core','fin','fin-snapshot','scenario'])require('../js/'+f+'.js');
const url=process.env.INSIGHT_LOCAL_URL||'http://127.0.0.1:8931/index.html';
const opts={horizon:3,all:{growth:.1},byYear:{2:{taxRate:0,capexRatio:0}}};
const shocks={growthBp:-200,marginBp:-100};
const once=async()=>{
  assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname),'仅验收本机页面');
  const browser=await chromium.launch(process.env.INSIGHT_CHROME?{executablePath:process.env.INSIGHT_CHROME}:{});
  try {
    const page=await browser.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const response=await page.goto(url);assert.ok(response.ok());
    const actual=await page.evaluate(async({opts,shocks})=>{
      const m=Fin.sampleModel();m.id='pr5-browser-golden';const snap=await FinSnapshot.capture(m);
      return {annual:Fin.dcfAnnual(m,opts),replay:await FinScenario.runAnnual(snap,opts,shocks),sensitivity:Fin.annualSensitivity(m,opts)};
    },{opts,shocks});
    const m=Fin.sampleModel();m.id='pr5-browser-golden';const snap=await FinSnapshot.capture(m);
    const expected={annual:Fin.dcfAnnual(m,opts),replay:await FinScenario.runAnnual(snap,opts,shocks),sensitivity:Fin.annualSensitivity(m,opts)};
    // Serialize the Node side as browser transport also normalizes JSON scalars.
    assert.deepEqual(actual,JSON.parse(JSON.stringify(expected)));assert.deepEqual(errors,[]);
    console.log('PASS: Chromium and Node match for annual DCF, sensitivity, frozen replay and attribution');
  } finally {await browser.close();}
};
once().catch(e=>{console.error(e);process.exitCode=1;});
