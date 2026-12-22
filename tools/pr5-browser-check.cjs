'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
global.window=global;
for(const f of ['data','fin-core','fin','fin-snapshot','scenario'])require('../js/'+f+'.js');
const url=process.env.INSIGHT_LOCAL_URL||'http://127.0.0.1:8931/index.html';
const opts={horizon:3,all:{growth:.1},byYear:{2:{taxRate:0,capexRatio:0}}};
const shocks={growthBp:-200,marginBp:-100};
// Same reliability probes run directly in the page and in Node. Synthetic inputs only.
async function reliability(){
  const m=Fin.sampleModel();m.id='pr51-browser-golden';
  const snapshot=await FinSnapshot.capture(m);
  const options={horizon:3,all:{growth:.1},byYear:{2:{growth:.03}}};
  const pending=FinScenario.runAnnual(snapshot,options,{growthBp:-200});
  options.byYear[2].growth=.8;
  const run=await pending;
  const other=await FinScenario.runAnnual(snapshot,{horizon:3,all:{growth:.2}},{growthBp:-200});
  const mis=FinCore.attribute(run.baseline,run.growth,run.margin,other.result);
  const raw=JSON.parse(JSON.stringify(run.input));raw.base.unknown=1;
  const invalid=FinCore.annual(raw);
  m.assumptions.taxRate=2;m.assumptions.wacc=null;
  const tax=Fin.dcfAnnual(m,{all:{taxRate:0}});
  return {frozenGrowth:run.baseline.rows[1].assumptions.growth,scope:run.result.scope,
    formal:run.result.formalValuation,status:run.result.publicationStatus,assumedYearEnd:run.result.assumedYearEnd,
    basisMatches:run.basis.valuationDate===run.result.basis.valuationDate,mis,invalid:invalid.diagnostics,tax:tax.diagnostics,
    largeShares:Fin.annualShares(90071992.54740991),originalShares:Fin.annualShares('90071992.54740991')};
}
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
    assert.deepEqual(actual,JSON.parse(JSON.stringify(expected)));
    const boundary=await page.evaluate(reliability);
    assert.deepEqual(boundary,await reliability());
    assert.equal(boundary.frozenGrowth,.03);assert.equal(boundary.scope,'unknown');
    assert.equal(boundary.formal,null);assert.equal(boundary.status,'review');assert.equal(boundary.assumedYearEnd,true);
    assert.ok(boundary.basisMatches);assert.equal(boundary.mis.reason,'BASIS_MISMATCH');
    assert.deepEqual(boundary.invalid,['INVALID_INPUT']);assert.deepEqual(boundary.tax,['INVALID_CAPITAL_TAX']);
    assert.equal(boundary.largeShares,null);assert.equal(boundary.originalShares,Number.MAX_SAFE_INTEGER);
    assert.deepEqual(errors,[]);
    console.log('PASS: Chromium and Node match for annual DCF, sensitivity, frozen replay, attribution and PR5.1 reliability boundaries');
  } finally {await browser.close();}
};
once().catch(e=>{console.error(e);process.exitCode=1;});
