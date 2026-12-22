'use strict';
// node --test tools/pr1-check.cjs  (offline, Node 22+)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const env = vm.createContext({AbortSignal});
env.window = env;
for (const name of ['data','fin-core','fin','bench','imp-pdf','imp-fetch','backup','calcdoc']) {
  vm.runInContext(read('js/' + name + '.js'), env, {filename:name + '.js'});
}
const {Fin:F, ImpPdf:P, Backup} = env;
const table = (...rows) => F.parseTable('甲', [['科目','2024'], ...rows], {unit:'元'}).model;
const pdf = (sourceId, matrix, extra={}) => ({
  company:'甲', scope:'consolidated', currency:'CNY', sourceId,
  balance:{unit:'元',matrix}, ...extra
});
function aligned(m) {
  const n = m.periods.length;
  assert.equal(m.periodMeta.length,n);
  for (const [k,series] of Object.entries(m.data)) {
    assert.equal(series.length,n);
    assert.equal(m.cellMeta[k].length,n);
    assert.equal(m.rawMap[k].length,n);
    series.forEach((v,i)=>{
      const meta = m.cellMeta[k][i];
      assert.ok(v === null || Number.isFinite(v));
      assert.equal(meta.kind === 'missing', v === null);
      assert.equal(m.rawMap[k][i],meta.kind === 'reported');
    });
  }
}

test('F05 缺两项、仅短借 80、仅长借 0 均不产生总额', () => {
  const m = F.parseTable('甲', [['科目','2022','2023','2024'],
    ['短期借款','',80,null],['长期借款',null,'',0]], {unit:'元'}).model;
  aligned(m);
  assert.deepEqual([...m.data.interestDebt],[null,null,null]);
  assert.equal(m.data.shortDebt[1],80);
  assert.equal(m.data.longDebt[2],0);
  assert.equal(m.cellMeta.interestDebt[1].reason,'partialBorrowings');
  assert.equal(m.cellMeta.interestDebt[2].reason,'partialBorrowings');
  assert.notEqual(F.matchItem('无息负债'),'interestDebt');
  assert.notEqual(F.matchItem('短期有息负债'),'interestDebt');
});

test('F05 两类借款均为零与明确披露总额分开', () => {
  for (const amount of [0,80]) {
    const m = table(['短期借款',amount],['长期借款',0]);
    assert.equal(m.data.interestDebt[0],amount);
    assert.equal(m.cellMeta.interestDebt[0].coverage,'borrowingsOnly');
    assert.equal(m.rawMap.interestDebt[0],false);
    assert.match(m.inputWarnings.join(' '),/借款代理/);
    assert.match(F.debtInputLabel(m),/假设仅含短借和长借/);
    const total = table(['短期借款',80],['长期借款',10],['有息负债合计',amount]);
    assert.equal(total.data.interestDebt[0],amount);
    assert.equal(total.cellMeta.interestDebt[0].coverage,'reportedTotal');
    assert.equal(total.rawMap.interestDebt[0],true);
  }
});

const old = pdf('old',[['科目','2023','2024'],['资产总计',90,100],['负债合计',55,60],['所有者权益合计',35,40]]);
const recent = [['科目','2025','2024'],['资产总计',125,105],['负债合计',70,60]];
for (const restated of [false,true]) {
  test(restated ? 'F08 新报告明确重述为 45，来源切至新报告' : 'F08 新推导 45 不覆盖旧披露 40', () => {
    const next = pdf('new',restated ? [...recent,['所有者权益合计',55,45]] : recent);
    for (const reports of [[old,next],[next,old]]) {
      const m = P.buildModel(reports).model;
      aligned(m);
      assert.deepEqual([...m.periods],['2023','2024','2025']);
      assert.equal(m.data.equity[1],restated ? 45 : 40);
      assert.equal(m.cellMeta.equity[1].sourceId,restated ? 'new' : 'old');
      assert.equal(m.cellMeta.equity[1].kind,'reported');
      assert.equal(m.rawMap.equity[1],true);
    }
  });
}

test('F08 报告日期优先于文件名，同优先级冲突留空并警告', () => {
  const a = pdf('z.pdf',[['科目','2024'],['所有者权益合计',40]],{reportDate:'2025-03-01'});
  const b = pdf('a.pdf',[['科目','2024'],['所有者权益合计',45]],{reportDate:'2025-04-01'});
  assert.equal(P.buildModel([b,a]).model.data.equity[0],45);
  b.reportDate = a.reportDate;
  const {model,warnings} = P.buildModel([a,b]);
  assert.equal(model.data.equity[0],null);
  assert.equal(model.cellMeta.equity[0].reason,'conflict');
  assert.match(warnings.join(' '),/冲突/);
});

test('F08 各表独立列头、错序与缺列，万元已折算，不重复放大', () => {
  const m = P.buildModel([pdf('one',[['科目','2024','2023'],['资产总计',120000,80000]],{
    income:{page:7,unit:'万元',matrix:[['科目','2023','2024A'],['营业收入',110000,125000]]},
    cashflow:{unit:'元',matrix:[['科目','2024-12-31'],['资本开支',0]]}
  })]).model;
  aligned(m);
  assert.deepEqual([...m.data.totalAssets],[80000,120000]);
  assert.deepEqual([...m.data.revenue],[110000,125000]);
  assert.deepEqual([...m.data.capex],[null,0]);
  assert.equal(m.periodMeta[1].endDate,'2024-12-31');
  const c = m.cellMeta.revenue[1];
  assert.deepEqual([c.originalPeriod,c.originalUnit,c.page,c.originalLabel],['2024A','万元',7,'营业收入']);
});

test('F08 跨报告不拼凑借款代理值或权益，不跨公司、范围、币种', () => {
  const a = pdf('a',[['科目','2024'],['短期借款',80],['资产总计',100]]);
  const b = pdf('b',[['科目','2024'],['长期借款',10],['负债合计',60]]);
  const m = P.buildModel([a,b]).model;
  assert.equal(m.data.interestDebt[0],null);
  assert.equal(m.data.equity[0],null);
  for (const change of [{company:'乙'},{company:''},{scope:'parent'},{currency:'USD'}]) {
    assert.throws(()=>P.buildModel([a,{...b,...change}]),/公司|范围|币种/);
  }
  const unknown = P.buildModel([a,{...b,scope:null}]);
  assert.ok(unknown.warnings.some(t=>t.includes('待核验')));
  assert.equal(unknown.model.periods.length,2);
});

test('F09 只有合计 100 时股利未知，另有股利 30 或 0 时两行均保留', () => {
  const mixed = ['分配股利、利润或偿付利息支付的现金',100];
  const only = table(mixed);
  assert.equal(only.data.dividends[0],null);
  assert.equal(only.data.distributionAndInterestPaid[0],100);
  for (const v of [30,0]) {
    for (const rows of [[mixed,['现金分红',v]],[['现金股利',v],mixed]]) {
      const m = table(...rows);
      aligned(m);
      assert.equal(m.data.dividends[0],v);
      assert.equal(m.data.distributionAndInterestPaid[0],100);
      assert.equal(m.cellMeta.distributionAndInterestPaid[0].originalLabel,mixed[0]);
    }
  }
  assert.notEqual(F.matchItem('现金股利（含利息）'),'dividends');
});

test('粘贴表格按财年排序，未知和预测单列，非有限值与真零分开', () => {
  const m = F.parseTable('甲',[['科目','2024','2022','2024A','2024E','2023Q1','2025H1','2028未知'],
    ['营业收入',0,12.5,null,'--',Infinity,'12％','万']],{unit:'万元'}).model;
  aligned(m);
  assert.deepEqual([...m.data.revenue],[125000,0,null,null,null,0.12,null]);
  assert.equal(m.cellMeta.revenue[0].column,2);
  assert.equal(m.periodMeta[3].status,'forecast');
  assert.equal(m.periodMeta[4].type,'Q');
  assert.equal(m.periodMeta[5].type,'H1');
  assert.equal(m.periodMeta[6].fiscalYear,null);
});

test('抓取入口按年对齐，借款缺项保留，价格、股数与报表日期分开', async () => {
  const y = new Date().getFullYear()-1;
  const row = (year,values)=>({REPORT_DATE:year+'-12-31 00:00:00',...values});
  const reports = {
    INCOME:[row(y,{TOTAL_OPERATE_INCOME:120,TOTAL_PROFIT:50,INCOME_TAX:10}),row(y-1,{TOTAL_OPERATE_INCOME:100})],
    BALANCE:[row(y-1,{SHORT_LOAN:80}),row(y,{SHORT_LOAN:0,LONG_LOAN:0})],
    CASHFLOW:[row(y,{CONSTRUCT_LONG_ASSET:0,ASSIGN_DIVIDEND_PORFIT:100})]
  };
  env.fetch = async url => {
    const rep = url.match(/RPT_DMSK_FN_(\w+)/);
    return {ok:true,json:async()=>rep ? {success:true,result:{data:reports[rep[1]]}} :
      {data:{f43:5,f84:123456789}}};
  };
  const {model:m} = await env.Get.fetchModel({c:'000000',n:'甲',m:0});
  aligned(m);
  assert.deepEqual([...m.data.interestDebt],[null,0]);
  assert.deepEqual([...m.data.capex],[null,0]);
  assert.equal(m.data.netProfit[1],40);
  assert.equal(m.cellMeta.netProfit[1].kind,'derived');
  assert.equal(m.periodMeta[1].endDate,y+'-12-31');
  assert.equal(m.cellMeta.revenue[1].reportDate,y+'-12-31');
  assert.equal(m.data.distributionAndInterestPaid[1],100);
  assert.equal(m.data.dividends[1],null);
  assert.equal(m.assumptions.shares,1.23456789);
  assert.equal(m.quote.shares,123456789);
  assert.equal(m.marketMeta.price.asOf,null);
  assert.equal(m.marketMeta.shares.asOf,null);
  assert.notEqual(m.marketMeta.price.sourceId,m.marketMeta.shares.sourceId);
  assert.ok(m.marketMeta.price.observedAt);
});

test('旧样例与旧合并 PDF 备份往返，保留 ID、假设及金额，不能核验的来源保持未知', async () => {
  const sample = JSON.parse(read('demo/demo-fin.json')).datasets[0];
  const legacy = {id:'legacy',type:'financial',name:'旧合并',periods:['2024'],source:{kind:'pdf'},
    data:{dividends:[100],equity:[40]},rawMap:{dividends:[true],equity:[true]},assumptions:{taxRate:0}};
  const items = [sample,legacy,table(['长期借款',0],['短期借款',10])];
  const store = new Map(items.map(d=>[d.id,d]));
  env.Store = {listDatasets:async()=>[...store.values()],getMessages:async()=>[],saveDataset:async d=>store.set(d.id,d),restoreAll:async j=>{for(const d of j.datasets)store.set(d.id,d);}};
  const original = await Backup.build();
  store.clear();
  await Backup.restore(Backup.parseText(JSON.stringify(original)),'merge');
  const result = await Backup.build();
  assert.equal(result.version,original.version);
  for (const d of items) {
    const restored = store.get(d.id);
    if (d === legacy) {
      assert.deepEqual(JSON.parse(JSON.stringify(restored.data)),{...d.data,revenue:[null],netProfit:[null]});
    } else {
      assert.deepEqual(JSON.parse(JSON.stringify(restored.data)),JSON.parse(JSON.stringify(d.data)));
    }
    assert.equal(JSON.stringify(restored.assumptions),JSON.stringify(d.assumptions));
  }
  const copy = store.get('legacy');
  assert.equal(copy.cellMeta.equity[0].kind,'unknown');
  assert.equal(copy.cellMeta.dividends[0].kind,'unknown');
  assert.equal(copy.rawMap.equity[0],false);
  assert.equal(legacy.rawMap.equity[0],true);
  assert.equal(store.get(items[2].id).cellMeta.interestDebt[0].coverage,'borrowingsOnly');
  assert.match(env.CalcDoc.build(copy,F.analyze(copy)),/历史来源待核验/);
});

test('F08 新披露空白不能覆盖旧披露，口径未知的互补列不能混填', () => {
  const next = pdf('next',[['科目','2025','2024'],['所有者权益合计',50,null]]);
  const m = P.buildModel([next,old]).model;
  assert.equal(m.data.equity[1],40);
  assert.equal(m.cellMeta.equity[1].sourceId,'old');
  const a = pdf('a',[['科目','2024'],['资产总计',100]],{scope:null});
  const b = pdf('b',[['科目','2024'],['负债合计',60]],{scope:null});
  const split = P.buildModel([b,a]);
  assert.equal(split.model.periods.length,2);
  assert.ok(split.warnings.some(t=>t.includes('分列')));
  assert.ok(split.model.data.equity.every(v=>v===null));
});

test('F05 旧披露总额优先于新借款代理值，来源跟随所选总额', () => {
  const a = pdf('old',[['科目','2024'],['有息负债',100]]);
  const b = pdf('new',[['科目','2024','2025'],['短期借款',80,10],['长期借款',10,20]]);
  const m = P.buildModel([b,a]).model;
  assert.deepEqual([...m.data.interestDebt],[100,30]);
  assert.deepEqual([...m.cellMeta.interestDebt].map(c=>c.sourceId),['old','new']);
  assert.deepEqual([...m.rawMap.interestDebt],[true,false]);
  assert.deepEqual([...m.cellMeta.interestDebt[1].inputValues],[10,20]);
});
