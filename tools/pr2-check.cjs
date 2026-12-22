'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const env=vm.createContext({});env.window=env;
for(const f of ['data','fin-core','fin','bench','calcdoc']) vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',f+'.js'),'utf8'),env);
const F=env.Fin;
const model=(rows,periods=['2025'],opts={})=>F.parseTable('测试公司',[['科目',...periods],...rows],{unit:'元',scope:'consolidated',...opts}).model;
const close=(a,b)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<1e-9*Math.max(1,Math.abs(b)),a+' != '+b);
const scenario={horizon:1,growth:0,ebitMargin:.125,taxRate:.2,daRatio:.03,capexRatio:.03,nwcRatio:.1,wacc:.1,g:0,shares:1};
const valuationRows=[['营业收入',1e9],['有息负债',1e8],['货币资金',2e7],['所有者权益合计',5e8]];
function historical(tax=20){return model([['营业收入',1000],['营业利润',100],['财务费用',0],['利润总额',100],['所得税费用',tax],['有息负债',100],['所有者权益合计',300]]);}
test('F01 历史 ROIC 严格使用历史有效税率，预测变化不改历史及说明书代入',()=>{
 const m=historical(),a=F.analyze({...m,assumptions:{...m.assumptions,taxRate:.15,wacc:.1}}),b=F.analyze({...m,assumptions:{...m.assumptions,taxRate:.25,wacc:.1}});
 close(a.ratios.latest.roic.value,.2);close(b.ratios.latest.roic.value,.2);
 assert.ok(a.dcf.rows[0].fcff>b.dcf.rows[0].fcff);
 const block=r=>env.CalcDoc.build(m,r).split('#### ROIC')[1].split('#### ')[0];
 assert.equal(block(a),block(b));assert.match(block(a),/历史有效税率 20/);
 close(F.computeRatios(historical(0)).latest.roic.value,.25);
});
test('F01 历史缺失税费、税前亏损、异常税率、非正投入资本均不出数',()=>{
 for(const tax of [null,-1,101])assert.equal(F.computeRatios(historical(tax)).latest.roic.value,null);
 const m=historical();m.data.totalProfit[0]=-100;assert.equal(F.roicDetail(m,0).value,null);
 m.data.totalProfit[0]=100;m.data.equity[0]=-100;assert.equal(F.roicDetail(m,0).value,null);
});
test('F01 借款代理 ROIC 有明确口径，缺失负债不按零',()=>{
 const m=historical();m.cellMeta.interestDebt[0].coverage='borrowingsOnly';
 assert.match(F.computeRatios(m).latest.roic.label,/简化 ROIC/);
 close(F.roicDetail(m,0).value,.2);
 m.data.interestDebt[0]=null;assert.equal(F.roicDetail(m,0).value,null);
});
test('F02 F06 显式零与恢复自动，来源可追溯',()=>{
 const m=historical();
 const a=F.dcf(m,{...scenario,taxRate:0,capexRatio:0,kd:.04,growth:0,ebitMargin:0,daRatio:0,nwcRatio:0});
 assert.equal(a.ok,true);close(a.kd,.04);assert.equal(a.assumptions.capexRatio,0);close(a.rows[0].fcff,0);
 assert.equal(a.assumptionMeta.growth.kind,'user');
 const auto=F.resolveAssumptions(m,{taxRate:null,capexRatio:null});
 close(auto.assumptions.taxRate,.2);assert.equal(auto.assumptionMeta.taxRate.kind,'derived');
 assert.equal(auto.assumptionMeta.capexRatio.kind,'default');close(auto.assumptions.capexRatio,.06);
 const zero=model([['营业收入',100],['资本开支',0]]);
 assert.equal(zero.assumptions.capexRatio,0);assert.equal(zero.assumptionMeta.capexRatio.kind,'derived');
});
test('F03 CAGR、画像、自动预测使用实际年度差，同时显示中间缺期',()=>{
 const m=model([['营业收入',100,121,1000]],['2022','2024','2025E']);
 const c=F.cagrOf(m,'revenue');close(c.value,.1);assert.equal(c.start,'2022');assert.equal(c.end,'2024');assert.equal(c.years,2);assert.equal(c.gaps.join(','),'2023');
 close(m.assumptions.growth,.1);close(F.featureVector(m,F.computeRatios(m)).revGrowth,.1);
 assert.equal(F.computeRatios(m).latest.revGrowth.value,null);
 assert.equal(F.computeRatios(m).series.revGrowth[2],null);
});
test('F03 真实年度差、限幅与非正端点分别处理',()=>{
 const m=model([['营业收入',100,400]],['2022','2024']);
 close(F.cagrOf(m,'revenue').value,1);close(m.assumptions.growth,.35);
 const z=model([['营业收入',100,0]],['2022','2024']);assert.equal(F.cagrOf(z,'revenue').value,null);
});
test('F04 当期缺失、真正为零、前期零与利润扭亏分开',()=>{
 for(const [v,expected] of [[null,null],[0,-1]]){
   const m=model([['营业收入',100,v],['净利润',-10,10]],['2024','2025']);
   assert.equal(F.computeRatios(m).latest.revGrowth.value,expected);
   assert.equal(F.computeRatios(m).latest.npGrowth.value,null);assert.equal(F.growthDetail(m,'netProfit',1).reason,'扭亏');
 }
 const m=model([['营业收入',0,100]],['2024','2025']);assert.equal(F.growthDetail(m,'revenue',1).value,null);
});
test('估值基准财年不能跨年或使用预测列，缺资产负债表字段保持未知',()=>{
 const m=model([['营业收入',1e9,1e9,9e12],['货币资金',2e7,null,9e12],['有息负债',1e8,null,9e12],['所有者权益合计',5e8,5e8,9e12]],['2024','2025','2026E']);
 const d=F.dcf(m,scenario);assert.ok(d.ok);assert.equal(d.basePeriod,'2025');close(d.ev,1e9);
 assert.equal(d.level,'ev');assert.equal(d.netDebt,null);assert.equal(d.equityValue,null);assert.equal(d.perShare,null);
 assert.equal(F.dcf(m,{...scenario,wacc:null}).ok,false);
 const rel=F.relative(m,5,1);assert.equal(rel.ev,null);assert.equal(rel.evEbitda,null);
 const s=F.sensitivity(m,scenario);assert.equal(s.metric,'ev');close(s.matrix[2][2],d.ev);
});
test('基准年度缺营收不退回上年或预测值',()=>{
 const m=model([['营业收入',100,null,999]],['2024','2025','2026E']);assert.equal(F.dcf(m,scenario).ok,false);
 const p=model([['营业收入',100]],['2025H1']);assert.equal(F.dcf(p,scenario).ok,false);
});
test('独立 EV、权益和每股复算；明确披露零债务可自动 WACC',()=>{
 const m=model(valuationRows);const d=F.dcf(m,scenario);close(d.ev,1e9);close(d.equityValue,9.2e8);close(d.perShare,9.2);
 const z=model([['营业收入',100],['有息负债',0],['货币资金',0],['所有者权益合计',100]]);
 const v=F.dcf(z,{...scenario,wacc:null});assert.ok(v.ok);close(v.wd,0);close(v.netDebt,0);
});
test('借款代理须明确确认才用于估值',()=>{
 const m=model([['营业收入',1e9],['短期借款',4e7],['长期借款',6e7],['货币资金',2e7],['所有者权益合计',5e8]]);
 assert.equal(F.dcf(m,scenario).level,'ev');
 assert.equal(F.dcf(m,{...scenario,wacc:null}).ok,false);
 const d=F.dcf(m,{...scenario,useBorrowingsProxy:true});close(d.perShare,9.2);assert.equal(d.debtCoverage,'borrowingsOnly');
});
test('相对估值折旧和净债务缺任一项时不补零',()=>{
 const m=model([...valuationRows,['营业利润',100],['财务费用',0]]);
 assert.equal(F.relative(m,5,1).evEbitda,null);
 const withDA=model([...valuationRows,['营业利润',100],['财务费用',0],['折旧摊销',0]]);
 assert.ok(Number.isFinite(F.relative(withDA,5,1).evEbitda));
});
test('敏感性中心格与 DCF 相等，无效 WACC/g 格为空，非法输入不能变成默认',()=>{
 const m=model(valuationRows);
 const a={...scenario,wacc:.051,g:.05};
 const d=F.dcf(m,a),s=F.sensitivity(m,a);
 close(s.matrix[2][2],d.perShare);assert.equal(s.matrix[0][4],null);
 assert.equal(F.dcf(m,{...a,wacc:0}).ok,false);
 assert.equal(F.dcf(m,{...a,taxRate:Infinity}).ok,false);
 assert.equal(F.sensitivity(m,{...a,wacc:.04}),null);
});
test('范围变化时拒绝跨范围 CAGR/同比；最新同期有歧义时不出估值',()=>{
 const m=model([['营业收入',100,121]],['2024','2025']);m.periodMeta[1].scope='parent';
 assert.equal(F.cagrOf(m,'revenue').value,null);assert.equal(F.computeRatios(m).latest.revGrowth.value,null);
 const amb=model([['营业收入',100,121]],['2025','2025A'],{scope:'unknown'});
 assert.equal(F.dcf(amb,scenario).ok,false);
});
