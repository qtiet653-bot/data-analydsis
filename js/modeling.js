/* PR6 — versioned, local annual-v1 scenarios; no network or implicit writes. */
(function(root){
  'use strict';
  const S=root.FinSnapshot,F=root.Fin,C=root.FinCore;
  const clone=v=>JSON.parse(S.canonical(v));
  const freeze=v=>{if(v&&typeof v==='object'&&!Object.isFrozen(v)){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
  const fail=m=>{throw Error(m);};
  const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join('|')===keys.slice().sort().join('|');
  const size=v=>new TextEncoder().encode(S.canonical(v)).length;
  const LIMIT=32*1024*1024,MAX=100;
  const id=()=>root.crypto.randomUUID();
  async function digest(v){return Array.from(new Uint8Array(await root.crypto.subtle.digest('SHA-256',new TextEncoder().encode(S.canonical(v)))),b=>b.toString(16).padStart(2,'0')).join('');}
  const bounded=(s,n)=>typeof s==='string'&&s.trim()&&s.length<=n;
  const has=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
  const metricNames={perShare:'每股价值（元/股）',equityValue:'股权价值（元）',ev:'企业价值（元）'};
  const labels={growth:'营收增速',ebitMargin:'EBIT 利润率',taxRate:'预测税率',daRatio:'折旧摊销率',capexRatio:'资本开支率',nwcRatio:'营运资本率'};
  function compare(a,b){
    if(!a?.ok||!b?.ok)return {ok:false,reason:'路径不可计算'};
    const keys=['snapshotId','engineVersion','basePeriod','currency','scope','debtCoverage','netDebt','shares'];
    if(keys.some(k=>a[k]!==b[k])||a.rows.length!==b.rows.length||!a.snapshotId)return {ok:false,reason:'基准、方法、期间或债务口径不同'};
    const metric=['perShare','equityValue','ev'].find(k=>Number.isFinite(a[k])&&Number.isFinite(b[k]));
    if(!metric)return {ok:false,reason:'无共同估值层级'};
    const absolute=b[metric]-a[metric];
    if(!Number.isFinite(absolute))return {ok:false,reason:'差异超出数值范围'};
    const relative=a[metric]>0?absolute/a[metric]:null;
    return {ok:true,metric,absolute,relative:Number.isFinite(relative)?relative:null,publicationStatus:a.publicationStatus==='ready'&&b.publicationStatus==='ready'?'ready':'review'};
  }
  // Inputs copied before any asynchronous snapshot verification.
  async function calculate(snapshot,options,shocks){
    const opts=clone(options),changes=clone(shocks),snap=await S.restore(snapshot);
    const run=await root.FinScenario.runAnnual(snap,opts,changes);
    if(!run.ok)fail('试算不可用：'+(run.diagnostics||run.result?.diagnostics||['PATH_UNAVAILABLE']).join('、'));
    const reference=await root.FinScenario.runAnnual(snap,{horizon:run.result.rows.length},{});
    const prepared=F.annualInput({...snap.input,marketMeta:snap.sourceRef.marketMeta},opts);
    const input=run.result.input;
    const sensitivity=C.sensitivity(run.result,input.terminalGrowth,(wacc,terminalGrowth)=>C.evaluatePrepared(prepared,{...input,base:{...input.base,wacc},terminalGrowth},snap.snapshotId),true);
    return freeze(clone({run,reference:reference.ok?reference.result:null,sensitivity,comparison:compare(reference.result,run.result)}));
  }
  async function createRevision(snapshot,options,shocks,meta){
    const m=clone(meta),opts=clone(options),changes=clone(shocks),snap=await S.restore(snapshot);
    if(!bounded(m.name,120)||!bounded(m.reason,1000)||m.confirmed!==true)fail('必须填写名称、理由并确认基准及适用范围');
    const result=await calculate(snap,opts,changes);
    const payload={id:id(),parentId:m.parentId??null,snapshotId:snap.snapshotId,name:m.name.trim(),reason:m.reason.trim(),
      createdAt:new Date().toISOString(),engineVersion:'annual-v1',inputDigest:snap.inputDigest,options:result.run.options,shocks:result.run.changes,confirmed:true,result};
    return freeze({...payload,digest:await digest(payload)});
  }
  async function verifyRevision(snapshot,revision){
    const r=clone(revision);
    if(!exact(r,['id','parentId','snapshotId','name','reason','createdAt','engineVersion','inputDigest','options','shocks','confirmed','result','digest'])||
       !bounded(r.id,128)||!(r.parentId===null||bounded(r.parentId,128))||!bounded(r.name,120)||!bounded(r.reason,1000)||
       typeof r.createdAt!=='string'||!Number.isFinite(Date.parse(r.createdAt))||r.confirmed!==true||r.snapshotId!==snapshot.snapshotId||
       r.inputDigest!==snapshot.inputDigest||r.engineVersion!=='annual-v1')fail('情景修订格式、版本或引用无效');
    const {digest:expected,...payload}=r;
    if(expected!==await digest(payload))fail('情景修订摘要不匹配');
    const result=await calculate(snapshot,r.options,r.shocks);
    if(S.canonical(result)!==S.canonical(r.result))fail('情景结果与重新计算不一致');
    return freeze(r);
  }
  function empty(){return {schemaVersion:1,revision:0,snapshots:[],scenarios:[]};}
  function append(area,snapshot,revision,projectId){
    const a=area||empty();
    if(a.schemaVersion!==1||!Array.isArray(a.snapshots)||!Array.isArray(a.scenarios)||a.revision!==a.scenarios.length)fail('建模存储版本无效');
    if(snapshot.sourceRef.projectId!==projectId||revision.snapshotId!==snapshot.snapshotId||
       a.scenarios.some(r=>r.id===revision.id)||a.scenarios.length>=MAX)fail('项目引用、版本 ID 或存储数量无效（最多 100 个修订）');
    if(revision.parentId!==null&&!a.scenarios.some(r=>r.id===revision.parentId&&r.snapshotId===revision.snapshotId))fail('父修订必须存在且使用同一基准');
    const existing=a.snapshots.find(s=>s.snapshotId===snapshot.snapshotId);
    if(existing&&S.canonical(existing)!==S.canonical(snapshot))fail('基准摘要冲突');
    const next={schemaVersion:1,revision:a.revision+1,snapshots:existing?a.snapshots:[...a.snapshots,snapshot],scenarios:[...a.scenarios,revision]};
    if(size(next)>LIMIT)fail('建模区超过 32 MiB，请先导出备份');
    return next;
  }
  async function validate(area,projectId){
    if(!exact(area,['schemaVersion','revision','snapshots','scenarios'])||area.schemaVersion!==1||
      !Array.isArray(area.snapshots)||!Array.isArray(area.scenarios)||area.revision!==area.scenarios.length||
      area.scenarios.length>MAX||area.snapshots.length>MAX||size(area)>LIMIT)fail('建模区格式、大小或版本无效');
    const a=clone(area),snapshots=new Map();
    for(const s of a.snapshots){
      if(s.sourceRef?.projectId!==projectId||snapshots.has(s.snapshotId))fail('基准项目引用重复或无效');
      snapshots.set(s.snapshotId,await S.restore(s));
    }
    let built=empty();
    for(const r of a.scenarios){
      const s=snapshots.get(r.snapshotId);if(!s)fail('修订引用的基准不存在');
      built=append(built,s,await verifyRevision(s,r),projectId);
    }
    if(snapshots.size!==built.snapshots.length)fail('存在未引用的冻结基准');
    return freeze(a);
  }
  async function changed(snapshot,model){
    const live=await S.capture(model,snapshot.sourceRef.revision);
    return {changed:live.snapshotId!==snapshot.snapshotId,live};
  }
  // CSV retains full numeric precision; blank = unavailable; strings cannot be formulas.
  function csv(bundle){
    const rows=[['路径','财年','收入(元)','EBIT(元)','NOPAT(元)','折旧(元)','资本开支(元)','营运资本增加(元)','FCFF(元)','现值(元)',...Object.values(labels),'WACC','永续增速','企业价值(元)','股权价值(元)','每股价值(元/股)','发布状态','估值层级','诊断','基准ID','引擎','报表口径','债务覆盖','估值时点','WACC来源','输入假设来源']];
    const paths=[['冻结参考',bundle.reference],['编辑零冲击',bundle.run.baseline],['增速单项',bundle.run.growth],['利润率单项',bundle.run.margin],['联合情景',bundle.run.result]];
    for(const [name,p] of paths){
      if(!p?.ok){rows.push([name,...Array(20).fill(null),'unavailable',null,(p?.diagnostics||['PATH_UNAVAILABLE']).join(';'),bundle.run.snapshotId,'annual-v1',null,null,null,null,null]);continue;}
      for(const r of p.rows)rows.push([name,r.fiscalYear,r.revenue,r.ebit,r.nopat,r.da,r.capex,r.dnwc,r.fcff,r.pv,...C.fields.map(k=>r.assumptions[k]),p.wacc,p.terminalGrowth,p.ev,p.equityValue,p.perShare,p.publicationStatus,p.level,p.diagnostics.join(';'),p.snapshotId,p.engineVersion,p.scope,p.debtCoverage,p.basis.valuationDate,p.waccSource,JSON.stringify(bundle.run.options)]);
    }
    return rows.map(r=>r.map(v=>v==null?'':typeof v==='number'?String(v):'"'+String(v).replace(/^[\s]*[=+\-@]/,"'$&").replace(/"/g,'""')+'"').join(',')).join('\r\n');
  }
  const md=s=>String(s??'—').replace(/[\\`*_{}\[\]<>|#]/g,'\\$&').replace(/[\r\n]+/g,' ');
  function markdown(snapshot,bundle,meta){
    const p=bundle.run.result,b=p.basis,a=bundle.run.attribution,cmp=bundle.comparison;
    const lines=['# 情景建模 · '+md(meta.name),'','理由：'+md(meta.reason),'','- 引擎：annual-v1；基准：'+snapshot.snapshotId,
      '- 输入摘要：'+snapshot.inputDigest,'- 基期：'+md(b.period)+'；口径：'+md(b.scope)+'；币种：'+md(b.currency)+'；时点：'+md(b.valuationDate)+(b.dateAssumed?'（假定年末）':''),
      '- 价格及股数来源：'+md(JSON.stringify(b.marketMeta)),'- 资本成本：'+md(JSON.stringify(b.capitalCost)),
      '- 报表来源：'+md(JSON.stringify(b.sources)),'- 债务覆盖：'+md(p.debtCoverage)+'；代理确认：'+snapshot.base.useBorrowingsProxy,
      '- 发布状态：'+p.publicationStatus+'；层级：'+p.level+'；警告：'+p.diagnostics.join('、'),
      '- EV：'+p.ev+' 元；股权价值：'+(p.equityValue??'不可用')+' 元；每股价值：'+(p.perShare??'不可用')+' 元/股',
      '- WACC：'+p.wacc+'；永续增速：'+p.terminalGrowth+'；终值现值：'+p.pvTv+' 元',
      '- FCFF = NOPAT + 折旧摊销 − 资本开支 − 营运资本增加；EV = 预测期现值 + 终值现值。',
      '- 仅一般非金融企业 FCFF 模型，机械试算，不构成投资建议。','',
      '## 逐年预测（元，未舍入）','|财年|收入|EBIT|NOPAT|折旧|Capex|ΔNWC|FCFF|PV|','|---|---|---|---|---|---|---|---|---|',
      ...p.rows.map(r=>'|'+[r.fiscalYear,r.revenue,r.ebit,r.nopat,r.da,r.capex,r.dnwc,r.fcff,r.pv].join('|')+'|'),'',
      '## 假设（小数）','|财年|'+Object.values(labels).join('|')+'|','|---|---|---|---|---|---|---|',
      ...p.rows.map(r=>'|'+[r.fiscalYear,...C.fields.map(k=>r.assumptions[k])].join('|')+'|'),
      '', '全期与单年覆盖：'+md(JSON.stringify(bundle.run.options)),'冲击（bp）：'+md(JSON.stringify(bundle.run.changes)),
      '冻结参考比较：'+(cmp.ok?metricNames[cmp.metric]+' '+cmp.absolute+'；相对 '+(cmp.relative??'不适用'):cmp.reason),
      '两因素归因（相对编辑零冲击路径，交互已分摊）：'+md(JSON.stringify(a)),
      '逐年 FCFF 有符号桥：'+md(JSON.stringify(bundle.run.cashFlowBridge)),
      '敏感性（未舍入，含每格发布状态）：'+md(JSON.stringify(bundle.sensitivity))];
    return lines.join('\n');
  }
  async function exportJSON(snapshot,revision){const s=await S.restore(snapshot);return S.canonical({app:'insight-scenario',version:1,snapshot:s,revision:await verifyRevision(s,revision)});}
  async function importJSON(text){
    if(typeof text!=='string'||new TextEncoder().encode(text).length>LIMIT)fail('情景文件过大');
    const j=JSON.parse(text.replace(/^\ufeff/,''));
    if(!exact(j,['app','version','snapshot','revision'])||j.app!=='insight-scenario'||j.version!==1)fail('情景文件版本不支持');
    const snapshot=await S.restore(j.snapshot);return {snapshot,revision:await verifyRevision(snapshot,j.revision)};
  }
  root.Modeling=Object.freeze({calculate,createRevision,verifyRevision,empty,append,validate,changed,compare,csv,markdown,exportJSON,importJSON,labels,metricNames,LIMIT});
})(globalThis);
