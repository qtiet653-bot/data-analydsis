'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
global.window=global;
for (const f of ['data','fin-core','fin','fin-snapshot','scenario'])require('../js/'+f+'.js');
const F=Fin,A=FinCore,C=FinScenario;
const near=(a,b,tol=1e-9)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<=tol,`${a} != ${b}`);
const path={growth:.1,ebitMargin:.2,taxRate:.25,daRatio:.03,capexRatio:.05,nwcRatio:.2};
const contract=(b={},years=[path],terminalGrowth=.025)=>({schemaVersion:1,engineVersion:'annual-v1',
  base:{fiscalYear:2024,currency:'CNY',revenue:100,wacc:.1,netDebt:8,shares:10,debtCoverage:'reportedTotal',proxyConfirmed:false,...b},years,terminalGrowth});
const simple=()=>F.parseTable('test',[['科目','2024','2025E'],['营业收入',100,999],['营业利润',20,999],
  ['利润总额',20,999],['所得税费用',4,999],['有息负债',10,999],['货币资金',2,999],
  ['所有者权益合计',90,999]],{currency:'CNY',scope:'consolidated',unit:'元'}).model;
test('fixed assumptions preserve quick-v1 rows, valuation, and historical input',()=>{
  const m=F.sampleModel(),before=JSON.stringify(m),quick=F.dcf(m),result=F.dcfAnnual(m);
  assert.ok(result.ok);assert.equal(result.rows.length,quick.rows.length);assert.equal(result.wacc,quick.wacc);
  result.rows.forEach(({fiscalYear,assumptions,...row},i)=>assert.deepEqual(row,quick.rows[i]));
  near(result.ev,quick.ev);near(result.perShare,quick.perShare);
  assert.equal(JSON.stringify(m),before);
});
test('single-year override wins over full-period and historic defaults; forecast tax does not change WACC',()=>{
  const m=simple(),o={horizon:3,all:{growth:.1,taxRate:.3,capexRatio:0},byYear:{2:{growth:.2,taxRate:0}}};
  const r=F.dcfAnnual(m,o);
  assert.ok(r.ok);assert.deepEqual(r.rows.map(x=>x.fiscalYear),[2025,2026,2027]);
  [110,132,145.2].forEach((x,i)=>near(r.rows[i].revenue,x));
  assert.equal(r.rows[1].assumptions.taxRate,0);assert.equal(r.rows[0].assumptions.taxRate,.3);
  assert.ok(r.rows.every(x=>x.capex===0));
  assert.equal(r.wacc,F.dcfAnnual(m,{horizon:3}).wacc);
  assert.notEqual(F.dcfAnnual(m,{...o,capitalTaxRate:0}).wacc,r.wacc);
});
test('independent hand calculation of two years including discounting and EV bridge',()=>{
  const r=A.annual(contract({},[path,{...path,growth:0,taxRate:0}],0));
  // R1=110; NOPAT=16.5; DA=3.3; capex=5.5; ΔNWC=2. R2=110; FCFF=22+3.3−5.5.
  near(r.rows[0].fcff,12.3);near(r.rows[1].fcff,19.8);
  const ev=12.3/1.1+19.8/1.21+(19.8/.1)/1.21;
  near(r.ev,ev);near(r.equityValue,ev-8);near(r.perShare,(ev-8)/10);
});
test('unknown net debt and shares degrade separately; missing price affects upside only',()=>{
  const ev=A.annual(contract({netDebt:null,debtCoverage:'unknown'}));
  assert.equal(ev.level,'ev');assert.equal(ev.equityValue,null);assert.equal(ev.perShare,null);
  const e=A.annual(contract({shares:null}));assert.equal(e.level,'equityValue');assert.equal(e.perShare,null);
  const m=simple();m.assumptions={...m.assumptions,shares:1};
  assert.equal(F.dcfAnnual(m).level,'perShare');assert.equal(F.dcfAnnual(m).upside,null);
});
test('reject currency, periods, WACC boundaries, null/invalid overrides and unsafe magnitudes',()=>{
  const err=(v,k)=>assert.ok(!v.ok&&v.diagnostics.includes(k),JSON.stringify(v));
  err(A.annual(contract({currency:'USD'})),'CURRENCY');
  err(A.annual(contract({wacc:.025})),'WACC_BOUNDARY');
  err(A.annual(contract({revenue:Number.MAX_VALUE},[{...path,growth:1}])),'OVERFLOW');
  err(A.annual(contract({},[{...path,growth:-1}])),'INVALID_ASSUMPTION');
  err(A.annual(contract({debtCoverage:'borrowingsOnly'})),'DEBT_BASIS');
  err(F.dcfAnnual(simple(),{all:{taxRate:null}}),'INVALID_OVERRIDE');
  err(F.dcfAnnual(simple(),{horizon:1,byYear:{2:{growth:0}}}),'INVALID_YEAR_OVERRIDE');
  err(F.dcfAnnual(simple(),{wacc:0}),'INVALID_WACC');
  const m=simple();m.periodMeta[1]={...m.periodMeta[0]};
  err(F.dcfAnnual(m),'BASE_PERIOD');
});
test('exact decimal share conversion; fractional shares are never rounded',()=>{
  for(const [input,want] of [[8.2,820000000],['.00000001',1],['1e-8',1],['0.000000011',null],[-1,null],[null,null],['90071992.54740992',null],['90071992.54740991',Number.MAX_SAFE_INTEGER]])
    assert.equal(F.annualShares(input),want);
});
test('review separates mechanical results from publication-ready output',()=>{
  // PR5.1 strengthens the previous gate: a bare numerical contract has no report scope.
  const bare=A.annual(contract({},[{...path,growth:.025}]));
  assert.equal(bare.publicationStatus,'review');assert.equal(bare.formalValuation,null);
  assert.ok(bare.diagnostics.includes('REPORT_SCOPE_UNVERIFIED'));
  const positive=F.dcfAnnual(simple(),{horizon:1,all:{...path,growth:.025},terminalGrowth:.025,wacc:.1});
  assert.equal(positive.publicationStatus,'ready');assert.equal(positive.formalValuation.ev,positive.ev);
  const negative=A.annual(contract({},[{...path,ebitMargin:-.3}]));
  assert.ok(negative.ok);assert.equal(negative.formalValuation,null);
  assert.ok(negative.diagnostics.includes('NONPOSITIVE_TERMINAL_FCFF'));assert.ok(negative.diagnostics.includes('IMMEDIATE_TAX_SHIELD'));
});
test('annual sensitivity has the exact center and null for invalid cells',()=>{
  const m=simple(),o={wacc:.03,terminalGrowth:.025},r=F.dcfAnnual(m,o),s=F.annualSensitivity(m,o);
  assert.equal(s.matrix[2][2],r[s.metric]);assert.equal(s.matrix[0][4],null);
});
test('annual scenario replay, four-path attribution, signed FCFF bridge, and no input mutation',async()=>{
  const m=F.sampleModel(),s=await FinSnapshot.capture(m),before=JSON.stringify(s);
  const r=await C.runAnnual(s,{}, {growthBp:-200,marginBp:-100});
  assert.ok(r.ok&&r.attribution.ok);near(r.attribution.first,-.8387986,1e-6);
  near(r.attribution.second,-1.083975,1e-6);
  near(r.attribution.first+r.attribution.second,r.attribution.total);
  const row=r.cashFlowBridge[0];near(row.nopat+row.da+row.capex+row.dnwc,row.total,.00001);
  assert.equal(JSON.stringify(s),before);assert.deepEqual(await C.runAnnual(s,{}, {growthBp:-200,marginBp:-100}),r);
  assert.equal(A.attribute(r.baseline,r.growth,r.margin,{...r.result,basePeriod:1900}).reason,'BASIS_MISMATCH');
});
