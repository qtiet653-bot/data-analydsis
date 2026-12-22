'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function runtime(extra={}){
 const env=vm.createContext(extra);env.window=env;
 for(const f of ['data','fin-core','fin','bench','peer','calcdoc','export','backup','fin-ui'])
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',f+'.js'),'utf8'),env);
 return env;
}
const E=runtime(), F=E.Fin, B=E.Bench, P=E.Peer;
const json=x=>JSON.parse(JSON.stringify(x));
const model=(rows,periods=['2024'],options={})=>F.parseTable('甲公司',[['科目',...periods],...rows],{unit:'元',scope:'consolidated',currency:'CNY',...options}).model;
const fixture=()=>model([['营业收入',100,121,999],['营业成本',75,80,10],['营业利润',20,30,500],['财务费用',0,0,0],['利润总额',20,30,500],['所得税费用',4,6,100],['总资产',100,150,999],['总负债',40,15,999],['所有者权益合计',60,135,0],['有息负债',20,0,999],['货币资金',5,5,0],['资本开支',4,0,99],['研发费用',5,6,0]],['2022','2024','2025E']);
const ctx={name:'甲公司',period:'2024',fiscalYear:2024,type:'FY',status:'actual',scope:'consolidated',currency:'CNY'};
const peer=(name,debt,gm,other={})=>({name,period:'2024',scope:'合并',currency:'人民币',source:'测试样本',values:{debtRatio:debt,grossMargin:gm},...other});
const metric=(a,key)=>a.metrics.find(m=>m.key===key);
test('F07 lower / higher / tie / neutral 按方向计数且经验区间不被导入改变',()=>{
 const m=model([['总资产',100],['总负债',10],['营业收入',100],['营业成本',75],['研发费用',5]]);
 const r=F.computeRatios(m),c=B.compare(m,r,'hardware');
 assert.equal(c.rows.find(x=>x.key==='debtRatio').medianRelation,'better');
 assert.equal(c.rows.find(x=>x.key==='grossMargin').medianRelation,'tie');
 assert.equal(c.rows.find(x=>x.key==='rndIntensity').medianRelation,'reference');
 assert.equal(c.betterCount,c.rows.filter(x=>x.medianRelation==='better').length);
 assert.equal(c.judgedCount,c.betterCount+c.worseCount+c.tieCount);
 const custom=B.compare({...m,peerSet:[peer('乙',.01,.99)]},r,'hardware');
 assert.deepEqual(json(custom.rows),json(c.rows));assert.equal(custom.benchmarkLabel,c.benchmarkLabel);
 assert.equal(custom.peerSource,'custom');assert.notEqual(custom.peerLabel,c.peerLabel);
 const higher=B.compare(model([['营业收入',100],['营业成本',50]]),F.computeRatios(model([['营业收入',100],['营业成本',50]])),'hardware');
 assert.equal(higher.rows.find(x=>x.key==='grossMargin').medianRelation,'better');
});
test('经验比较只取实际年度，预测列不参与，占优不生成风险因果',()=>{
 const m=fixture(),r=F.computeRatios(m),c=B.compare(m,r,'hardware');
 assert.equal(c.peerContext.period,'2024');assert.equal(c.values.debtRatio,.1);
 assert.equal(c.values.revGrowth,null);assert.doesNotMatch(B.narrate(c).join(''),/财务风险低|偿债压力可控/);
});
test('同业中位排除本公司；低者优先、高者优先、相同并列；无数据不补零',()=>{
 const a=P.analyze([peer('乙',.2,.5),peer('丙',.1,.6),peer('丁',.4,.7)],{debtRatio:.2,grossMargin:.6},ctx);
 const d=metric(a,'debtRatio'),g=metric(a,'grossMargin');
 assert.equal(d.mine.rank,2);assert.equal(g.mine.rank,2);assert.equal(d.median,.2);assert.equal(g.median,.6);
 assert.match(d.mine.verdict.text,/等于/);assert.equal(d.mine.total,4);
 assert.equal(metric(a,'roe').mine.rank,null);
});
test('旧样本、异年度、异范围、异币种、重复公司、重复本公司不得凑齐排名',()=>{
 const list=[peer('乙',.2,.3),peer('丙',.3,.4),peer('丁',.1,.3,{period:'2023'}),peer('戊',.1,.3,{scope:'母公司'}),peer('己',.1,.3,{currency:'USD'}),peer('庚',.1,.3,{period:''}),peer('乙',.5,.1),peer('甲公司',.01,.99)];
 const a=P.analyze(list,{debtRatio:.2},ctx),d=metric(a,'debtRatio');
 assert.equal(d.comparableCount,2);assert.equal(d.mine.rank,null);assert.equal(d.median,null);
 assert.equal(P.analyze(list,{debtRatio:0},{...ctx,scope:'unknown'}).metrics.find(m=>m.key==='debtRatio').mine.rank,null);
 assert.ok(a.summary.join('').includes('口径或币种不可比'));
});
test('同业列对齐且缺失留空，显式小百分数和标签可往返',()=>{
 const p=P.parseText('公司名称,报告期,报表口径,币种,来源,毛利率(%),资产负债率(%)\n乙,2024,合并,CNY,年报,0.5,20\n丙,2024,合并,CNY,年报,,40\n丁,2024,合并,CNY,年报,15%,0');
 assert.equal(p.ok,true);assert.equal(p.peers[0].values.grossMargin,.005);assert.equal(p.peers[1].values.grossMargin,null);assert.equal(p.peers[2].values.debtRatio,0);
 assert.equal(p.peers[0].source,'年报');assert.equal(P.parseValue('pct','0.5%').value,.005);
 const t=P.comparisonTable(P.analyze(p.peers,{debtRatio:.2,grossMargin:.2},ctx));
 assert.deepEqual(json(t.head),['指标','乙','丙','丁','本公司']);
 assert.deepEqual(json(t.body[0]),['毛利率',.005,null,.15,.2]);
 assert.match(E.Export.toCSV(t.head,t.body),/毛利率,0.005,,0.15,0.2/);
});
test('假设输入区分真零、留空、非法值；不可用估值也输出基期及原因',()=>{
 assert.deepEqual(json(F.assumptionInput('taxRate','0','pct')),{ok:true,value:0});
 assert.deepEqual(json(F.assumptionInput('taxRate','','pct')),{ok:true,value:null});
 for(const [k,v,t] of [['taxRate','101','pct'],['taxRate','abc','pct'],['horizon','1.2','int'],['wacc','0','pct'],['growth','-100','pct'],['capexRatio','-1','pct']])assert.equal(F.assumptionInput(k,v,t).ok,false);
 const m=fixture(),d=F.dcf(m,{wacc:.01,g:.02});assert.equal(d.ok,false);
 const rows=F.valuationRows(d);assert.equal(rows.find(r=>r[0]==='基准实际年度')[1],'2024');
 assert.equal(rows.find(r=>r[0]==='EV')[1],null);assert.match(rows.find(r=>r[0]==='缺失或限制')[1],/WACC/);
 assert.equal(E.Export.toCSV(['值'],[[0],[null],[NaN],[Infinity]]),'值\r\n0\r\n\r\n\r\n');
});
test('说明书展示实际基期、逐科目来源、历史税率、用户假设及 EV-only 缺失',()=>{
 const m=fixture();m.data.interestDebt[1]=null;m.cellMeta.interestDebt[1].kind='missing';
 m.assumptions={...m.assumptions,wacc:.1,taxRate:0,price:0};
 const a=F.analyze(m),doc=E.CalcDoc.build(m,a,a.bench);
 assert.equal(a.dcf.level,'ev');assert.match(doc,/基准实际财年：2024/);assert.match(doc,/原表行名.*原单位.*原期间.*来源/);
 assert.match(doc,/预测税率 \| 0 \| 用户输入/);assert.match(doc,/股权价值 \| 未披露或公式不适用/);
 assert.match(doc,/手动 WACC/);assert.doesNotMatch(doc,/\b(?:NaN|Infinity)\b/);
});
test('历史比率、基准和 CAGR 不随场景变动；备份保留来源、真零和同业元数据',async()=>{
 const m=fixture();m.peerSet=[peer('乙',.2,.3)];m.assumptions={...m.assumptions,wacc:.1,taxRate:0};
 const a=F.analyze(m),b=F.analyze({...m,assumptions:{...m.assumptions,taxRate:.25}});
 assert.deepEqual(json(a.ratios),json(b.ratios));assert.deepEqual(json(a.bench),json(b.bench));assert.ok(a.dcf.rows[0].fcff>b.dcf.rows[0].fcff);
 const store={listDatasets:async()=>[m],getMessages:async()=>[],saveDataset:async()=>{},saveMessages:async()=>{}};
 const e=runtime({Store:store});const backup=await e.Backup.build(),restored=e.Backup.parseText(JSON.stringify(backup)).datasets[0];
 assert.deepEqual(json(restored.peerSet),json(m.peerSet));assert.deepEqual(json(restored.cellMeta),json(m.cellMeta));
 assert.equal(restored.assumptions.taxRate,0);
});

// 最小 DOM/下载适配器：执行真实 FinUI 事件及 Export 路径，不假装为真实浏览器。
class Element {
 constructor(tag){this.tagName=tag;this.children=[];this.attrs={};this.events={};this.style={};this.value='';this.validity={badInput:false};this.isConnected=true;this._text='';this.className='';this.classList={add:c=>this.className+=' '+c,remove:c=>this.className=this.className.split(' ').filter(x=>x!==c).join(' ')};}
 setAttribute(k,v){this.attrs[k]=String(v);if(k==='value')this.value=String(v);if(k==='hidden')this.hidden=true;}
 getAttribute(k){return this.attrs[k]??null;}
 appendChild(e){this.children.push(e);return e;}
 removeChild(e){this.children=this.children.filter(x=>x!==e);}
 set innerHTML(x){this.children=[];this._text='';}
 set textContent(x){this._text=String(x??'');this.children=[];}
 get textContent(){return this._text+this.children.map(c=>c.textContent).join('');}
 addEventListener(k,fn){(this.events[k]??=[]).push(fn);}
 dispatch(k){for(const f of this.events[k]||[])f({target:this,currentTarget:this,stopPropagation(){},preventDefault(){}});}
 click(){this.dispatch('click');}
 setCustomValidity(s){this.invalid=s;}
 reportValidity(){return !this.invalid;}
 querySelectorAll(s){const list=[];const matches=n=>s.startsWith('.')?n.className.split(' ').includes(s.slice(1)):n.tagName===s;const visit=n=>{for(const c of n.children){if(matches(c))list.push(c);visit(c);}};visit(this);return list;}
 querySelector(s){return this.querySelectorAll(s)[0]||null;}
}
test('UI 事件回归：切页、税率 0 / 25 / 留空 / 非法值、真实 CSV/Markdown 下载及历史隔离',()=>{
 const root=new Element('main'),downloads=[],body=new Element('body');
 const env=runtime({document:{body,createElement:t=>new Element(t),createTextNode:t=>{const e=new Element('#text');e.textContent=t;return e;},getElementById:()=>null,addEventListener(){}},
  Charts:{render(){}},requestAnimationFrame:f=>f(),setTimeout:()=>0,clearTimeout(){},
  Blob:class{constructor(parts){this.parts=parts;}},URL:{createObjectURL:b=>{downloads.push(b.parts.join(''));return 'blob:mock';},revokeObjectURL(){}},
  Store:{saveDataset:async()=>{}},console});
 const m=fixture();m.assumptions={...m.assumptions,wacc:.1,taxRate:.15};
 env.FinUI.mount(root,{toast(){}});env.FinUI.show(json(m));
 const tab=name=>root.querySelectorAll('.fin-tab').find(b=>b.textContent===name).click();
 const exportItem=name=>{root.querySelectorAll('.export-item').find(b=>b.textContent.startsWith(name)).click();return downloads.at(-1);};
 const hist=()=>{tab('财务比率');return root.querySelector('.fin-tab-body').textContent;};
 const initial=hist(), csv=exportItem('全部数据（CSV）'), doc=exportItem('计算过程说明书（Markdown）');
 const historicalCSV=t=>t.split('## 估值状态')[0];
 const historicalDoc=t=>t.split('## 二、财务比率')[1].split('## 五、DCF')[0];
 const input=()=>root.querySelectorAll('.assump-field').find(e=>e.textContent.includes('所得税率')).querySelector('input');
 const change=value=>{const i=input();i.value=value;i.dispatch('change');return i;};
 tab('估值');change('0');assert.equal(env.FinUI.current().assumptions.taxRate,0);
 const zero=env.Fin.dcf(env.FinUI.current());change('25');assert.equal(env.FinUI.current().assumptions.taxRate,.25);
 assert.ok(env.Fin.dcf(env.FinUI.current()).rows[0].fcff<zero.rows[0].fcff);
 const invalid=change('101');assert.match(invalid.invalid,/税率/);assert.equal(env.FinUI.current().assumptions.taxRate,.25);
 change('');assert.equal(env.FinUI.current().assumptions.taxRate,null);assert.equal(env.Fin.resolveAssumptions(env.FinUI.current()).assumptions.taxRate,.2);
 assert.equal(hist(),initial);assert.equal(historicalCSV(exportItem('全部数据（CSV）')),historicalCSV(csv));
 assert.equal(historicalDoc(exportItem('计算过程说明书（Markdown）')),historicalDoc(doc));
 tab('行业对比');
 assert.match(root.textContent,/经验基准/);
 const custom=json(env.FinUI.current());custom.peerSet=[peer('乙',.2,.3),peer('丙',.4,null),peer('丁',.1,.1)];
 env.FinUI.show(custom);tab('行业对比');assert.match(root.textContent,/本公司同业排名/);
 assert.match(root.textContent,/可比样本不足/);
});
