'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
global.window=global;
for(const f of ['data','fin-core','fin','bench','fin-snapshot','scenario'])require('../js/'+f+'.js');
const F=Fin,S=FinSnapshot,C=FinScenario;
const golden=require('./fixtures/pr4-reference.json');
const clone=x=>JSON.parse(JSON.stringify(x));
const close=(x,y,e=1e-9)=>assert.ok(Number.isFinite(x)&&Math.abs(x-y)<=e,`${x} != ${y} (${e})`);
const amount=(x,y)=>close(x,y,Math.max(.01,Math.abs(y)*1e-10));
function compare(actual,expected,key=''){
  if(typeof expected==='number'){
    if(['year','perShare','tvShare'].includes(key))close(actual,expected);
    else amount(actual,expected);
  }else if(expected===null||typeof expected!=='object')assert.equal(actual,expected,key);
  else {
    if(Array.isArray(expected))assert.equal(actual.length,expected.length,key);
    for(const k of Object.keys(expected))compare(actual[k],expected[k],k);
  }
}
const fixture=(periods=['2023','2024','2025E'])=>F.parseTable('PR4 synthetic',[
  ['科目',...periods],['营业收入',100,120,900],['营业利润',20,24,800],
  ['利润总额',20,24,800],['所得税费用',4,0,200],['有息负债',20,0,100],
  ['货币资金',5,0,100],['所有者权益合计',60,70,500],['资本开支',5,0,500]
],{unit:'元',scope:'consolidated',currency:'CNY',assumptions:{wacc:.1,price:10,shares:1}}).model;
test('B/G/M/J：四组共 20 行、估值桥、WACC、差额与归因参照',async()=>{
 const m=F.sampleModel(),s=await S.capture(m),runs={};
 for(const [id,g] of Object.entries(golden.results)){
  const r=await C.run(s,{growthBp:g.growthBp,marginBp:g.marginBp});runs[id]=r;
  compare(r.result,g.expected);close(r.result.wacc,s.base.wacc,1e-12);
  assert.deepEqual(r.baseline,F.dcf(m));
  for(const row of r.result.rows)amount(row.fcff,row.nopat+row.da-row.capex-row.dnwc);
  amount(r.result.ev,r.result.pvFcff+r.result.pvTv);
  amount(r.result.equityValue,r.result.ev-r.result.netDebt);
 }
 const [b,g,m1,j]=['B','G','M','J'].map(k=>runs[k].result.perShare);
 close((g-b+j-m1)/2,golden.attribution.growth);
 close((m1-b+j-g)/2,golden.attribution.margin);
 close(j-b,golden.attribution.total);close(runs.J.difference.absolute,j-b);
 close(runs.J.difference.relative,(j-b)/b);
 amount(runs.G.result.rows[0].fcff-runs.B.result.rows[0].fcff,2224000);
});
test('快照递归冻结、无原表引用、历史输出不变；多次运行无累加',async()=>{
 const m=F.sampleModel(),original=clone(m),historical=F.computeRatios(m),s=await S.capture(m);
 assert.ok(Object.isFrozen(s)&&Object.isFrozen(s.input.data.revenue)&&Object.isFrozen(s.assumptionMeta.growth));
 assert.throws(()=>{s.input.data.revenue[4]=1},TypeError);
 const a=await C.run(s,{growthBp:-200});await C.run(s,{marginBp:-100});
 assert.deepEqual(await C.run(s,{growthBp:-200}),a);
 assert.deepEqual(m,original);assert.deepEqual(F.computeRatios(m),historical);
 assert.equal(s.input.rawMap,undefined);assert.equal(s.input.data.netProfit,undefined);
 assert.equal(s.input.data.ebit[0],null);
});
test('源码项目变化、删除字段、替换假设后仍可从 JSON 原快照回放',async()=>{
 const m=F.sampleModel(),s=await S.capture(m,'rev-1'),r=await C.run(s,{marginBp:50});
 m.data.revenue[4]*=2;m.assumptions.growth=0;m.assumptions.useBorrowingsProxy=false;
 delete m.cellMeta;delete m.sources;
 assert.deepEqual(await C.run(clone(s),{marginBp:50}),r);
 assert.notEqual((await S.capture(m,'rev-2')).snapshotId,s.snapshotId);
 assert.equal(s.sourceRef.revision,'rev-1');
});
test('摘要稳定不依赖对象键顺序，金额零与缺失不能等同',async()=>{
 const m=fixture(),s=await S.capture(m);
 const reordered=Object.fromEntries(Object.entries(clone(m)).reverse());
 assert.equal((await S.capture(reordered)).snapshotId,s.snapshotId);
 assert.equal(s.base.debt,0);assert.equal(s.base.cash,0);
 const changed=clone(m);changed.data.interestDebt[1]=null;
 assert.notEqual((await S.capture(changed)).snapshotId,s.snapshotId);
});
test('预测期排除、真零保留、缺期 CAGR 以及假设来源',async()=>{
 const m=fixture(['2022','2024','2025E']),s=await S.capture(m);
 assert.equal(s.base.period,'2024');assert.equal(s.base.revenue,120);
 assert.equal(s.assumptions.taxRate,0);assert.equal(s.assumptions.capexRatio,0);
 assert.equal(s.assumptionMeta.taxRate.kind,'derived');
 assert.deepEqual(s.cagr.gaps,[2023]);
 assert.equal(s.input.data.revenue[2],null);
 assert.deepEqual((await C.run(s)).result,F.dcf(m));
});
test('同年冲突或缺实际年度期间时不可用',async()=>{
 const conflict=fixture();conflict.periodMeta[0].fiscalYear=2024;conflict.periods[0]='2024A';
 for(const m of [conflict,fixture(['2023E','2024E','2025E'])]){
  const s=await S.capture(m),r=await C.run(s,{growthBp:-200});
  assert.equal(s.base.index,-1);assert.equal(r.result.level,'unavailable');
  assert.ok(r.result.diagnostics.includes('BASE_PERIOD'));assert.equal(r.difference.metric,null);
 }
});
test('借款代理未经确认不补零，手动 WACC 仍允许 EV',async()=>{
 const m=F.sampleModel();m.assumptions.useBorrowingsProxy=false;
 let r=await C.run(await S.capture(m),{growthBp:-100});
 assert.equal(r.result.level,'unavailable');assert.ok(r.result.diagnostics.includes('WACC_UNKNOWN'));
 m.assumptions.wacc=.1;r=await C.run(await S.capture(m),{growthBp:-100});
 assert.equal(r.result.level,'ev');assert.equal(r.result.netDebt,null);assert.equal(r.result.perShare,null);
 assert.equal(r.difference.metric,'ev');
});
test('缺股数仅股权层；有效零净债务不会被丢弃',async()=>{
 const m=fixture();m.assumptions.shares=0;
 const s=await S.capture(m),r=await C.run(s,{marginBp:100});
 assert.equal(r.result.level,'equityValue');assert.equal(r.result.netDebt,0);assert.equal(r.result.perShare,null);
 assert.equal(r.difference.metric,'equityValue');
});
test('多个范围不明来源且债务现金不可比时保留原版分级',async()=>{
 const m=fixture();m.periodMeta[1].scope='unknown';
 m.sources=[{sourceId:'a'},{sourceId:'b'}];m.cellMeta.interestDebt[1].sourceId='a';m.cellMeta.cash[1].sourceId='b';
 const r=await C.run(await S.capture(m),{marginBp:-50});
 assert.deepEqual(r.baseline,F.dcf(m));assert.equal(r.result.netDebt,null);assert.equal(r.difference.metric,'ev');
});
test('拒绝非法调整和额外字段；无效估值保留诊断不产生差值',async()=>{
 const s=await S.capture(F.sampleModel());
 for(const x of [{growthBp:'-200'},{growthBp:null},{growthBp:Infinity},{growthBp:1.5},{growthBp:NaN},{growthBp:1e30},{wacc:.2},[],null])
  await assert.rejects(C.run(s,x),TypeError);
 const r=await C.run(s,{growthBp:-20000});
 assert.equal(r.result.level,'unavailable');assert.ok(r.result.diagnostics.includes('INVALID_ASSUMPTION'));
 assert.equal(r.difference.absolute,null);
 const m=F.sampleModel();m.assumptions.wacc=.02;
 const invalid=await C.run(await S.capture(m));assert.equal(invalid.result.level,'unavailable');
 assert.ok(invalid.result.diagnostics.includes('WACC_BOUNDARY'));
});
test('摘要篡改、未知版本、快照内容不一致均拒绝',async()=>{
 const s=await S.capture(F.sampleModel());
 const tampered=clone(s);tampered.input.data.revenue[4]=1;
 await assert.rejects(C.run(tampered),/摘要/);
 await assert.rejects(C.run({...s,engineVersion:'annual-v1'}),/版本/);
 const {snapshotId,...payload}=clone(s);payload.base.revenue=1;
 const hash=require('node:crypto').createHash('sha256').update(S.canonical(payload)).digest('hex');
 await assert.rejects(C.run({...payload,snapshotId:hash}),/口径/);
});
test('基准非正只报绝对差额；无调整与显式零等价',async()=>{
 const m=F.sampleModel();m.assumptions.ebitMargin=-.5;
 const s=await S.capture(m),b=await C.run(s),z=await C.run(s,{growthBp:0,marginBp:-0});
 assert.deepEqual(b,z);assert.ok(b.result.perShare<0);
 assert.equal(b.difference.absolute,0);assert.equal(b.difference.relative,null);
});

test('行情观测时点、原单位和项目修订号冻结，输入摘要与来源身份区分',async()=>{
 const m=F.sampleModel();m.sourceCode='000000';
 m.marketMeta={price:{sourceId:'quote:price',unit:'元/股',asOf:null,observedAt:'2026-12-22T00:00:00Z'},
 shares:{sourceId:'quote:shares',unit:'股',asOf:'2025-12-31',observedAt:'2026-12-22T00:00:00Z'}};
 const s=await S.capture(m,'1');
 assert.equal(s.sourceRef.marketMeta.price.asOf,null);
 assert.equal(s.sourceRef.marketMeta.shares.asOf,'2025-12-31');
 assert.equal(s.sourceRef.unit,'万元');assert.equal(s.sourceRef.sourceCode,'000000');
 assert.match(s.inputDigest,/^[0-9a-f]{64}$/);
 m.marketMeta.price.observedAt='2026-12-23T00:00:00Z';
 const t=await S.capture(m,'2');
 assert.equal(s.inputDigest,t.inputDigest);assert.notEqual(s.snapshotId,t.snapshotId);
 assert.equal((await S.restore(clone(s))).sourceRef.marketMeta.price.observedAt,'2026-12-22T00:00:00Z');
});
