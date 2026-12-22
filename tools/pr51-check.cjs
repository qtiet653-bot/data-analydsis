'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
global.window=global;
for(const f of ['data','fin-core','fin','fin-snapshot','scenario'])require('../js/'+f+'.js');
const F=Fin,A=FinCore,S=FinSnapshot,C=FinScenario;
const cp=v=>JSON.parse(JSON.stringify(v));
const fixture=(scope='consolidated')=>F.parseTable('PR5.1 synthetic',[
  ['科目','2023','2024','2025E'],['营业收入',100,120,1000],['营业利润',20,24,800],['利润总额',20,24,800],
  ['所得税费用',4,4,200],['有息负债',10,10,100],['货币资金',2,2,100],
  ['所有者权益合计',90,100,500],['资本开支',5,5,500]
],{currency:'CNY',scope,unit:'元',id:'pr51-fixture',assumptions:{wacc:.1,shares:1,price:10}}).model;
const steady={horizon:5,all:{growth:.025,ebitMargin:.2,taxRate:.2,daRatio:.03,capexRatio:.06,nwcRatio:.1},terminalGrowth:.025};
const denied=(r,code)=>{assert.equal(r.ok,false);assert.ok(r.diagnostics.includes(code),JSON.stringify(r));};
const near=(a,b,e=1e-9)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<=e,a+' != '+b);

test('A01: effective auto capital tax validated independently of forecast overrides',()=>{
  const m=fixture();m.assumptions.wacc=null;
  for(const tax of [2,-.01,Infinity,'0.25']) {
    m.assumptions.taxRate=tax;
    denied(F.dcfAnnual(m,{...steady,all:{...steady.all,taxRate:0}}),'INVALID_CAPITAL_TAX');
    const fixed=F.dcfAnnual(m,{...steady,capitalTaxRate:0});
    assert.ok(fixed.ok);assert.equal(fixed.capitalTaxRate,0);assert.equal(fixed.capitalTaxUsed,true);
  }
  denied(F.dcfAnnual(m,{...steady,capitalTaxRate:2,wacc:.1}),'INVALID_CAPITAL_TAX');
});
test('A02: all effective auto WACC inputs validated; valid manual WACC may bypass unused inputs',()=>{
  for(const [key,value] of [['kd',-.2],['kd',Infinity],['rf','0.03'],['erp',NaN],['beta',Infinity]]) {
    const m=fixture();m.assumptions.wacc=null;m.assumptions[key]=value;
    denied(F.dcfAnnual(m,steady),'INVALID_CAPITAL_COST');
    const manual=F.dcfAnnual(m,{...steady,wacc:.1});
    assert.ok(manual.ok);assert.equal(manual.wacc,.1);assert.equal(manual.waccSource,'user');
    assert.equal(manual.capitalTaxUsed,false);assert.ok(manual.diagnostics.includes('UNUSED_CAPITAL_COST_INVALID'));
  }
  const m=fixture();m.assumptions.taxRate=2;m.assumptions.wacc=.1;
  const r=F.dcfAnnual(m,steady);assert.ok(r.ok);assert.equal(r.capitalTaxRate,null);
  assert.ok(r.diagnostics.includes('UNUSED_CAPITAL_COST_INVALID'));
});
test('A03: known scope allows valid formal result; unknown and conflicting scopes cannot publish',()=>{
  for(const scope of ['consolidated','parent','unknown','unrecognized']) {
    const r=F.dcfAnnual(fixture(scope),steady);assert.ok(r.ok);
    assert.ok(r.tvShare>.7);assert.ok(r.diagnostics.includes('TERMINAL_VALUE_DEPENDENCY'));
    if(['consolidated','parent'].includes(scope)) {
      assert.equal(r.scope,scope);assert.equal(r.publicationStatus,'ready');assert.equal(r.formalValuation.ev,r.ev);
    } else {
      assert.equal(r.publicationStatus,'review');assert.equal(r.formalValuation,null);assert.ok(r.diagnostics.includes('REPORT_SCOPE_UNVERIFIED'));
    }
  }
  const m=fixture();m.cellMeta.revenue[1].scope='parent';
  const r=F.dcfAnnual(m,steady);assert.ok(r.ok);assert.equal(r.publicationStatus,'review');
  assert.equal(r.formalValuation,null);assert.ok(r.diagnostics.includes('REPORT_BASIS_CONFLICT'));
  const bare=A.annual(F.annualInput(fixture(),steady).input);
  assert.ok(bare.ok);assert.equal(bare.formalValuation,null);assert.equal(bare.publicationStatus,'review');
});
test('A04: source and timing provenance preserved per path, including historical vs assumed dates',async()=>{
  const m=fixture();m.marketMeta={
    price:{sourceId:'fake-price',unit:'元/股',asOf:null,observedAt:'2026-12-22T00:00:00Z'},
    shares:{sourceId:'fake-shares',unit:'股',asOf:'2024-12-31',observedAt:'2026-12-22T00:00:00Z'}
  };
  const snap=await S.capture(m,17),r=await C.runAnnual(snap,steady,{growthBp:-200,marginBp:-100});
  assert.equal(r.sourceRef.revision,17);assert.equal(r.snapshotId,snap.snapshotId);
  assert.deepEqual(r.sourceRef.marketMeta,snap.sourceRef.marketMeta);
  assert.deepEqual(r.input,r.baseline.input);assert.deepEqual(r.options.byYear,{});
  for(const p of [r.baseline,r.growth,r.margin,r.result]) {
    assert.equal(p.snapshotId,snap.snapshotId);assert.equal(p.assumedYearEnd,true);assert.equal(p.basis.valuationDate,'2024-12-31');
    assert.equal(p.waccSource,'user');assert.equal(p.capitalTaxUsed,false);
    assert.equal(p.price,10);near(p.upside,p.perShare/10-1);
    assert.equal(p.basis.shares,100000000);assert.equal(p.basis.shareUnit,'股');assert.equal(p.basis.sharesYi,1);
    assert.deepEqual(p.basis.marketMeta,m.marketMeta);assert.equal(p.basis.cells.revenue.sourceId,m.cellMeta.revenue[1].sourceId);
    assert.equal(p.basis.scope,'consolidated');assert.equal(p.basis.fiscalYear,2024);
    assert.ok(Object.isFrozen(p)&&Object.isFrozen(p.basis.marketMeta.price)&&Object.isFrozen(p.input.years[0]));
  }
  const json=cp(r);assert.deepEqual(json,cp(await C.runAnnual(cp(snap),steady,{growthBp:-200,marginBp:-100})));
  m.periodMeta[1].endDate='2024-12-31';
  const dated=await C.runAnnual(await S.capture(m),steady);
  assert.equal(dated.baseline.assumedYearEnd,false);
  m.periodMeta[1].endDate='2024-02-31';
  const invalidDate=F.dcfAnnual(m,steady);assert.equal(invalidDate.publicationStatus,'review');
  assert.ok(invalidDate.diagnostics.includes('REPORT_BASIS_CONFLICT'));
});
test('A04: derived WACC and unknown scope preserved in snapshot replay and sensitivity',async()=>{
  const m=fixture('unknown');m.assumptions.wacc=null;
  const snap=await S.capture(m),r=await C.runAnnual(snap,{...steady,capitalTaxRate:0});
  assert.equal(r.result.waccSource,'derived');assert.equal(r.result.capitalTaxUsed,true);assert.equal(r.result.capitalTaxRate,0);
  assert.equal(r.result.publicationStatus,'review');assert.equal(r.result.formalValuation,null);
  const s=F.annualSensitivity(m,{...steady,capitalTaxRate:0});
  assert.equal(s.publicationMatrix[2][2],'review');assert.equal(s.matrix[2][2],r.baseline[s.metric]);
});
test('A05: same-run comparisons allowed; cross-snapshot/cross-draft/copied/swapped paths rejected',async()=>{
  const s=await S.capture(fixture(),1),t=await S.capture(fixture('parent'),1),u=await S.capture(fixture(),2);
  const a=await C.runAnnual(s,steady,{growthBp:-200,marginBp:-100});
  const b=await C.runAnnual(t,steady,{growthBp:-200,marginBp:-100});
  const c=await C.runAnnual(s,{...steady,byYear:{2:{growth:.03}}},{growthBp:-200,marginBp:-100});
  const d=await C.runAnnual(u,steady,{growthBp:-200,marginBp:-100});
  assert.ok(a.attribution.ok);assert.deepEqual(A.attribute(a.baseline,a.growth,a.margin,a.result),a.attribution);
  assert.ok(A.cashFlowBridge(a.baseline,a.growth));
  for(const wrong of [b.result,c.result,d.result,{...b.result,snapshotId:a.snapshotId,scope:'consolidated'},cp(a.result),a.margin]) {
    assert.equal(A.attribute(a.baseline,a.growth,a.margin,wrong).reason,'BASIS_MISMATCH');
    if(wrong!==a.margin)assert.equal(A.cashFlowBridge(a.baseline,wrong),null);
  }
  assert.equal(A.attribute(a.baseline,a.margin,a.growth,a.result).reason,'BASIS_MISMATCH');
  assert.throws(()=>{a.result.rows[0].fcff=0},TypeError);
});
test('A05: invalid shock blocks attribution without converting missing data to zero',async()=>{
  const r=await C.runAnnual(await S.capture(fixture()),steady,{growthBp:-20000});
  assert.equal(r.result.ok,false);assert.equal(r.result.publicationStatus,'unavailable');
  assert.equal(r.attribution.reason,'PATH_UNAVAILABLE');assert.equal(r.cashFlowBridge,null);
});
test('A06: draft and shocks detached before async snapshot restoration; output frozen',async()=>{
  const s=await S.capture(fixture()),opts={horizon:3,all:{growth:.1},byYear:{2:{growth:.03}},wacc:.1};
  const shock={growthBp:-200};
  const p=C.runAnnual(s,opts,shock);
  opts.byYear[2].growth=.8;opts.all.growth=.9;opts.wacc=.4;opts.horizon=1;shock.growthBp=500;
  const r=await p;
  assert.equal(r.baseline.rows.length,3);assert.equal(r.baseline.wacc,.1);
  assert.equal(r.baseline.rows[0].assumptions.growth,.1);assert.equal(r.baseline.rows[1].assumptions.growth,.03);
  near(r.growth.rows[1].assumptions.growth,.01);assert.equal(r.changes.growthBp,-200);
  assert.ok(Object.isFrozen(r.options.byYear[2]));
  assert.throws(()=>{r.options.byYear[2].growth=2},TypeError);
  denied(await C.runAnnual(s,{all:{taxRate:null}}),'INVALID_OVERRIDE');
  denied(await C.runAnnual(s,{all:{capexRatio:NaN}}),'INVALID_OVERRIDE');
  assert.equal(F.dcfAnnual(fixture(),{...steady,byYear:{2:{capexRatio:0}}}).rows[1].capex,0);
});
test('A07: unknown fields individually rejected at top, base, year and array',()=>{
  const make=()=>cp(F.annualInput(fixture(),steady).input);
  for(const edit of [x=>x.extra=true,x=>x.base.fee=1,x=>x.years[0].unknown=123,x=>x.years.extra=1,
    x=>delete x.base.shares,x=>delete x.years[0].taxRate,x=>delete x.years[2],
    x=>Object.setPrototypeOf(x.base,{revenue:10}),x=>Object.defineProperty(x,'base',{get(){throw Error('accessor evaluated');}})]) {
    const x=make();edit(x);denied(A.annual(x),'INVALID_INPUT');
  }
  const x=make();x.years[0].growth='0.1';denied(A.annual(x),'INVALID_ASSUMPTION');
  assert.ok(A.annual(make()).ok);
});
test('A08: precise decimal shares, uncertain legacy numeric share count degrades and warns',()=>{
  assert.equal(F.annualShares(2**26),null);
  assert.equal(F.annualShares(90071992.54740991),null);
  assert.equal(F.annualShares('90071992.54740991'),Number.MAX_SAFE_INTEGER);
  assert.equal(F.annualShares('67108864'),6710886400000000);
  assert.equal(F.annualShares(8.2),820000000);
  assert.equal(F.annualShares('0.000000011'),null);
  const m=fixture();m.assumptions.shares=90071992.54740991;
  const r=F.dcfAnnual(m,steady);
  assert.equal(r.level,'equityValue');assert.equal(r.perShare,null);assert.equal(r.basis.shares,null);
  assert.ok(r.diagnostics.includes('SHARES_INPUT_UNVERIFIED'));
  m.assumptions.shares='90071992.54740991';
  const exact=F.dcfAnnual(m,steady);assert.equal(exact.shares,Number.MAX_SAFE_INTEGER);assert.equal(exact.level,'perShare');
});
test('pre-PR5 offline data+fin loader gives identical quick DCF and sensitivity without FinCore',()=>{
  const env=vm.createContext({});env.window=env;
  for(const f of ['data','fin'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',f+'.js'),'utf8'),env);
  const old=env.Fin,m=F.sampleModel();
  for(const opts of [{},{growth:.03,ebitMargin:.09},{wacc:.02,g:.025},{capexRatio:0},{taxRate:2},{growth:Number.MAX_VALUE}]) {
    assert.deepEqual(cp(old.dcf(m,opts)),cp(F.dcf(m,opts)));
  }
  assert.deepEqual(cp(old.sensitivity(m)),cp(F.sensitivity(m)));
  denied(old.dcfAnnual(m),'ANNUAL_CORE_REQUIRED');
});
test('boundary: 10-year and one-year path, same values after replays, original fixture not mutated',async()=>{
  const m=fixture(),before=cp(m),s=await S.capture(m);
  for(const horizon of [1,10]) {
    const o={...steady,horizon};
    const r=await C.runAnnual(s,o,{growthBp:0,marginBp:0});
    assert.equal(r.baseline.rows.length,horizon);assert.deepEqual(r.baseline.rows,r.result.rows);
    assert.equal(r.attribution.total,0);
    near(r.result.ev,F.dcfAnnual(m,o).ev);
  }
  assert.deepEqual(cp(m),before);denied(F.dcfAnnual(m,{horizon:11}),'HORIZON');
});
