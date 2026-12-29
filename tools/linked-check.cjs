'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const L=require('../js/linked'),book=require('../js/model-book');
const {fixture}=require('./pr9-fixture.cjs');
const near=(actual,y)=>assert(Math.abs(actual-y)<1e-8,'expected '+y+', got '+actual);
function fails(x,code){
  const result=L.run(x);
  assert.equal(result.ok,false);
  assert.equal(result.valuation,null);
  assert.equal(result.diagnostics[0],code);
  assert.throws(()=>book.build(x));
  return result;
}
test('D01 independent opening balances, linked first year, unchanged source and replay',()=>{
  const x=L.example(),before=JSON.stringify(x),r=L.run(x),a=r.rows[0];
  assert.equal(r.publicationStatus,'review');
  assert.equal(r.rows.length,5);
  near(a.revenue,1090);near(a.ebit,230.5);near(a.interest,8.1);near(a.profit,166.8);
  near(a.ppe,384.3);near(a.dnwc,(1090*45+610.4*10)/365-140);
  near(a.fcff,127.46815068493151);near(a.cash,141.3531506849315);
  near(a.equity,516.76);near(a.debt,150);near(r.rows[1].interest,6.75);
  for(const y of r.rows)for(const k of ['balanceGap','cashGap','equityGap'])near(y[k],0);
  assert.equal(JSON.stringify(x),before);assert.deepEqual(L.run(JSON.parse(before)),r);
});
test('D02 missing and explicit zero, out of range, wrong sector and closed inputs',()=>{
  for(const [patch,code] of [[{inventory:null},'base.inventory'],[{cash:0},'OPENING_BALANCE'],
      [{otherAssets:0},'OPENING_BALANCE'],[{extra:1},'base.KEYS'],[{shares:1.2},'base.shares'],
      [{restricted:101},'OPENING_BASIS'],[{wacc:.025},'TERMINAL_RATES'],[{roic:.01},'TERMINAL_RATES']]){
    const x=L.example();Object.assign(x.base,patch);fails(x,code);
  }
  const x=L.example();x.base.shares=null;x.years[0].tax=0;
  near(L.run(x).rows[0].tax,0);assert.equal(L.run(x).valuation.perShare,null);
  fails({...x,sector:'financial'},'BASIS');fails({...x,currency:'USD'},'BASIS');
  fails({...x,mode:'run'},'INPUT');fails({...x,years:[]},'HORIZON');
  x.years[0].growth=NaN;fails(x,'year1.growth');
});
test('D03 funding is explicit, capped across years and interest starts next year',()=>{
  const x=L.example();x.base.minCash=180;
  const first=fails(x,'FUNDING_GAP');near(first.detail.shortfall,48.6468493150685);
  x.base.credit=50;
  const r=L.run(x);assert(r.ok);near(r.rows[0].cash,190);
  near(r.rows[1].interest,r.rows[0].debt*.045);
  x.years[1].capexRate=.45;
  const gap=fails(x,'FUNDING_GAP');assert.equal(gap.rows.length,1);
  near(gap.detail.remaining,50-r.rows[0].draw);
});
test('D04 disposal, negative earnings, repayment, terminal guards and 10-year path',()=>{
  const x=L.example();x.years[0].disposal=350;fails(x,'DISPOSAL');
  x.years[0].disposal=10;x.years[0].repay=181;fails(x,'REPAYMENT');
  x.years[0].repay=0;x.years[0].expenseRate=.45;x.base.credit=100;
  x.years.push(...x.years.map(y=>({...y,repay:0})));
  const r=L.run(x);assert(r.ok);assert.equal(r.rows.length,10);
  near(r.rows[0].tax,0);near(r.rows[0].ppe,374.3);
  x.years.at(-1).expenseRate=.48;fails(x,'TERMINAL_CASH_FLOW');
  x.years.push(x.years[0]);fails(x,'HORIZON');
});
test('D05 terminal reinvestment, EV bridge and sensitivity invalid cells',()=>{
  const x=L.example();Object.assign(x.base,{minority:2,preferred:3,lease:4,nonOperating:10});
  const r=L.run(x),v=r.valuation;
  near(v.reinvestment,.2);near(v.stableFcff,r.rows.at(-1).nopat*1.025*.8);
  near(v.ev,2310.2880685919176);near(v.equityValue,v.ev+65-180+1);
  near(v.perShare,v.equityValue/100);assert.equal(r.sensitivity[2][2],v.ev);
  x.base.wacc=.031;assert.equal(L.run(x).sensitivity[0][2],null);
});
test('D06 capital-constrained payout and independent dividend vs excess return reconciliation',()=>{
  const x=L.example(L.capital);x.years[0].riskGrowth=.37;
  const r=L.run(x);assert(r.ok);
  near(r.rows[0].dividend,3.6);near(r.rows[0].book,164.4);
  near(r.valuation.equityValue,r.valuation.ddm);
  assert(!Object.hasOwn(r.valuation,'ev'));
  x.years[0].riskGrowth=.5;near(fails(x,'CAPITAL_GAP').detail.shortfall,12);
  x.base.book=100;fails(x,'OPENING_CAPITAL_GAP');
  x.base.ke=x.base.g;fails(x,'CAPITAL_BASIS');
});
test('D07 same protected API, no model transport, no implicit version switch',async t=>{
  const f=await fixture();t.after(()=>f.close());
  assert.equal((await f.api('valuations',L.example())).status,401);
  await f.login();
  for(const engine of [L.linked,L.capital]){
    const x=L.example(engine),res=await f.api('valuations',x);
    assert.deepEqual(res,{status:200,...L.run(x)});
    assert.equal((await f.api('valuations',{...x,unknown:1})).status,422);
    assert.equal((await f.api('valuations',{...x,engineVersion:'v9'})).status,422);
  }
  assert.equal(f.calls.length,0);
});
test('D08 workbook has fixed formulas and treats source strings as text',()=>{
  const input=L.example();input.source='=WEBSERVICE("x") & <source>';
  const s=Buffer.from(book.build(input)).toString('utf8');
  assert(s.includes('<t>=WEBSERVICE("x") &amp; &lt;source&gt;</t>'));
  assert(!s.includes('<f>WEBSERVICE'));assert(!s.includes('TargetMode="External"'));
  assert((s.match(/<f>/g)||[]).length>180);
});

test('D09 snapshot transfer copies verified annual fields, never turns a borrowing proxy into total debt',()=>{
  const snapshot={snapshotId:'s',base:{index:0},input:{data:{cash:[0],receivables:[null],inventory:[3],payables:[2],equity:[9],interestDebt:[5]}}};
  const r={ok:true,engineVersion:'annual-v1',snapshotId:'s',currency:'CNY',scope:'unknown',basePeriod:2024,shares:20,baseRevenue:7,
    wacc:.1,terminalGrowth:.02,diagnostics:[],debtCoverage:'borrowingsOnly',rows:[{assumptions:{growth:0,taxRate:.25,capexRatio:.09}}]};
  const x=L.fromAnnual(snapshot,r);
  assert.equal(x.base.cash,0);assert.equal(x.base.debt,null);assert.equal(x.base.ppe,null);
  assert.equal(x.years[0].growth,0);assert.equal(x.years[0].costRate,null);
  assert.equal(L.fromAnnual(snapshot,{...r,debtCoverage:'reportedTotal'}).base.debt,5);
  assert.throws(()=>L.fromAnnual(snapshot,{...r,snapshotId:'other'}));
  assert.throws(()=>L.fromAnnual(snapshot,{...r,diagnostics:['REPORT_BASIS_CONFLICT']}));
  fails(x,'BASIS');
});

test('D10 independent comparison by year and row, missing distinct from zero, no passing partial files',()=>{
  const P=require('../js/panel'),A=require('../js/reconcile'),x=L.example(),r=L.run(x);
  const blank=A.template(x,r),[header,...lines]=P.matrix(blank);
  assert.equal(lines.length,180);assert(lines.every(v=>v.at(-1)===''));
  const line=lines.find(v=>v[4]==='revenue');line[7]='1090';
  lines.find(v=>v[4]==='balanceGap')[7]='0';
  lines.find(v=>v[4]==='profit')[7]='166.75';
  const make=()=>P.csv(lines.map(row=>Object.fromEntries(header.map((k,i)=>[k,row[i]]))),header);
  lines.reverse();
  const d=A.compare(x,r,make());
  assert.equal(d.filter(t=>t.status==='一致').length,2);
  assert.equal(d.filter(t=>t.status==='待补齐').length,177);
  near(d.find(t=>t.status==='差异').gap,.05);
  assert.equal(P.matrix(A.diffCsv(d)).length,181);
  line[7]='bad';assert.throws(()=>A.compare(x,r,make()));
  line[7]='1090';line[0]='parent';assert.throws(()=>A.compare(x,r,make()));
  lines.pop();assert.throws(()=>A.compare(x,r,make()));
});
