/* PR6 — local modeling workspace. Drafts do not mutate the financial model. */
(function(root){
  'use strict';
  const M=root.Modeling,S=root.FinSnapshot,F=root.Fin,C=root.FinCore;
  let assistant=null,state=null,host=null,project=null,hooks={};
  const cp=v=>JSON.parse(JSON.stringify(v));
  const H=(tag,attrs={},children=[])=>{
    const e=document.createElement(tag);
    for(const [k,v] of Object.entries(attrs)){
      if(k==='class')e.className=v;else if(k==='text')e.textContent=v;
      else if(k==='value')e.value=v;else if(k==='checked'||k==='disabled')e[k]=!!v;
      else if(k.startsWith('on'))e.addEventListener(k.slice(2),v);
      else if(v!=null)e.setAttribute(k,v);
    }
    for(const ch of [].concat(children))if(ch!=null)e.append(ch instanceof Node?ch:document.createTextNode(String(ch)));
    return e;
  };
  const button=(text,fn,disabled=false,primary=false)=>H('button',{class:primary?'btn-solid sm':'btn-ghost sm',text,onclick:fn,disabled,type:'button'});
  const field=(title,el)=>H('label',{class:'mw-field'},[H('span',{text:title}),el]);
  const panel=(title,children)=>H('section',{class:'mw-panel'},[H('h3',{text:title}),...children]);
  const note=text=>H('p',{class:'mw-note',text});
  const number=v=>Number.isFinite(v)?v.toLocaleString('zh-CN',{maximumFractionDigits:2}):'—';
  const money=v=>Number.isFinite(v)?F.fmt.money(v):'—';
  const pct=v=>Number.isFinite(v)?(v*100).toLocaleString('en-US',{maximumFractionDigits:6,useGrouping:false})+'%':'—';
  const rawPct=v=>Number.isFinite(v)?String(Number((v*100).toPrecision(15))):'';
  const valid=()=>state?.bundle&&!state.stale&&!state.busy;
  const demo=()=>!!root.Demo?.enabled();
  const baseDraft=s=>({horizon:String(s.assumptions.horizon||5),all:{},years:{},wacc:'',terminalGrowth:'',capitalTaxRate:'',growthBp:'0',marginBp:'0',name:'',reason:'',confirmed:false});
  function fromRevision(r){
    return {horizon:String(r.options.horizon||r.result.run.result.rows.length),
      all:Object.fromEntries(Object.entries(r.options.all).map(([k,v])=>[k,rawPct(v)])),
      years:Object.fromEntries(Object.entries(r.options.byYear).map(([y,row])=>[y,Object.fromEntries(Object.entries(row).map(([k,v])=>[k,rawPct(v)]))])),
      ...Object.fromEntries(['wacc','terminalGrowth','capitalTaxRate'].map(k=>[k,rawPct(r.options[k])])),
      growthBp:String(r.shocks.growthBp),marginBp:String(r.shocks.marginBp),name:r.name,reason:r.reason,confirmed:r.confirmed,original:cp(r.options)};
  }
  // Mutating a draft invalidates the displayed run immediately, including export buttons.
  function edit(fn,redraw=false,calc=true){
    const s=state;if(!s||s.busy||s.readOnly)return;
    s.undo.push(cp(s.draft));if(s.undo.length>50)s.undo.shift();
    fn(s.draft);s.dirty=true;
    if(calc){s.stale=true;s.error='';s.seq++;}
    if(redraw)render();else {assistant?.reset();updateStatus();}
  }
  function parseDraft(d){
    const parse=(v,name,integer=false)=>{
      if(typeof v!=='string'||v.trim()==='')return undefined;
      if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(v.trim()))throw Error(name+' 必须为有效数字');
      const n=Number(v);if(!Number.isFinite(n)||(integer&&!Number.isSafeInteger(n)))throw Error(name+' 数值无效');
      return integer?n:n/100;
    };
    const horizon=parse(d.horizon,'预测期',true);
    if(!Number.isInteger(horizon)||horizon<1||horizon>10)throw Error('预测期必须为 1–10 年');
    const exact=(text,original,label)=>Number.isFinite(original)&&text===rawPct(original)?original:parse(text,label);
    const row=(r,o)=>Object.fromEntries(C.fields.flatMap(k=>{const v=exact(r[k],o?.[k],M.labels[k]);return v===undefined?[]:[[k,v]];}));
    const opts={horizon,all:row(d.all,d.original?.all),byYear:{}};
    for(const [y,r] of Object.entries(d.years)){
      const v=row(r,d.original?.byYear?.[y]);
      if(Object.keys(v).length){if(Number(y)>horizon)throw Error('超出预测期的年度覆盖，请先清除');opts.byYear[y]=v;}
    }
    for(const k of ['wacc','terminalGrowth','capitalTaxRate']){const v=exact(d[k],d.original?.[k],k);if(v!==undefined)opts[k]=v;}
    const shocks={growthBp:parse(d.growthBp,'增速冲击',true)??0,marginBp:parse(d.marginBp,'利润率冲击',true)??0};
    return {opts,shocks};
  }
  function canLeave(){
    if(!state)return true;
    if(state.busy){hooks.toast?.('请等待当前建模操作结束',true);return false;}
    return !state.dirty||root.confirm('当前建模草稿尚未保存。确认放弃草稿并离开？');
  }
  function clear(){assistant?.dispose();assistant=null;if(state)state.seq++;state=null;host=null;project=null;}
  root.addEventListener('beforeunload',e=>{if(state?.dirty||state?.busy){e.preventDefault();e.returnValue='';}});
  function active(s){return state===s;}
  async function init(model){
    const s={id:model.id,localOnly:!!(model.sensitive||model.localOnly),seq:0,busy:true,dirty:false,undo:[],snapshot:null,bundle:null,stale:true,error:'',readOnly:false,parentId:null,old:false,conflict:false,storage:'',area:M.empty(),token:root.Store.token(model)};
    state=s;render();
    try{
      s.storage=(await root.Store.usage()).mode;
      if(model.modeling)s.area=await M.validate(model.modeling,model.id);
      s.snapshot=await S.capture(model,s.token);
      s.draft=baseDraft(s.snapshot);
    }catch(e){s.error=e.message;}
    finally{s.busy=false;if(active(s))render();}
  }
  function mount(el,model,opts){
    host=el;project=model;hooks=opts||{};
    if(!state||state.id!==model.id){init(model);return;}render();
  }
  function knownFinancial(){
    const p=hooks.analysis?.profile?.primary,txt=[project?.name,project?.industry,project?.source?.industry,p?.name,p?.short].filter(x=>typeof x==='string').join(' ');
    return /银行|证券|保险|信托|\bbank\b|\binsurance\b|\bsecurities\b/i.test(txt);
  }
  const hint = label => root.FinUI?.term?.(label);
  function table(head,rows){
    return H('div',{class:'mw-scroll'},[H('table',{class:'mw-table'},[H('thead',{},[H('tr',{},head.map(x=>H('th',{title:hint(x)},[x])))]),
      H('tbody',{},rows.map(row=>H('tr',{},row.map(x=>H('td',{},[x])))))])]);
  }
  function updateStatus(){
    if(!host||!state)return;
    const s=state,can=!!valid(),status=host.querySelector('[data-mw-status]');
    if(status){status.textContent=s.busy?'处理中…':s.error|| (s.conflict?'版本冲突：保留草稿，重新加载后再试':s.stale?'草稿未试算 / 已失效；上次结果仅供查看':s.readOnly?'历史修订 · 只读':s.dirty?'试算完成 · 未保存':'试算完成');status.className='mw-status'+(s.error||s.conflict?' mw-warn':'');}
    host.querySelectorAll('[data-mw-export]').forEach(el=>el.disabled=!can||!s.draft?.confirmed);
    const linked=host.querySelector('[data-mw-linked]');
    if(linked)linked.disabled=!can||!s.draft?.confirmed||!!s.conflict||!!s.old||!s.bundle?.run.result.ok;
    const save=host.querySelector('[data-mw-save]');if(save)save.disabled=!can||s.readOnly||s.conflict||!s.draft?.confirmed||s.storage!=='IndexedDB'||demo()||!s.draft.name.trim()||!s.draft.reason.trim()||knownFinancial();
    const res=host.querySelector('[data-mw-result]');if(res){res.classList.toggle('mw-stale',s.stale);res.setAttribute('aria-label',s.stale?'已失效，仅供查看':'当前试算结果');}
    const bridge=host.querySelector('.mw-bridge');
    if(bridge)bridge.hidden=!can;
    const proof=host.querySelector('.mw-proof');
    if(proof)proof.hidden=!can;
    host.querySelectorAll('.mw-cell').forEach(btn=>btn.disabled=!can);
    const undo=host.querySelector('[data-mw-undo]');if(undo)undo.disabled=s.readOnly||s.busy||!s.undo.length;
    const trial=host.querySelector('[data-mw-trial]');if(trial)trial.disabled=s.busy||s.readOnly||!s.draft?.confirmed||knownFinancial();
    const cmp=host.querySelector('[aria-label="对比已保存情景"]');if(cmp)cmp.disabled=!can;
    const compareNote=host.querySelector('[data-mw-comparison]');if(compareNote)compareNote.hidden=!can;
    const pending=host.querySelector('[data-mw-dirty]');if(pending)pending.textContent=s.dirty?'未保存草稿':'';
  }
  function input(value,fn,attrs={}){
    const numeric=attrs.inputmode!=='text';
    const validText=v=>!numeric||v.trim()===''||/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(v.trim())&&Number.isFinite(Number(v));
    const el=H('input',{type:'text',inputmode:'decimal',value,disabled:state.readOnly||state.busy,...attrs,oninput:e=>{
      const ok=validText(e.target.value);e.target.setAttribute('aria-invalid',String(!ok));fn(e.target.value);
    }});
    el.setAttribute('aria-invalid',String(!validText(String(value??''))));return el;
  }
  function draftInput(key,title,attrs,calc=true){return field(title,input(state.draft[key],v=>edit(d=>d[key]=v,false,calc),attrs));}
  function assumptionTable(s){
    const d=s.draft,n=Math.max(1,Math.min(10,Number(d.horizon)||5)),snap=s.snapshot;
    const years=Array.from({length:n},(_,i)=>i+1);
    return table(['假设（%）','冻结值 / 来源','全期覆盖',...years.map(y=>String((snap.base.periodMeta?.fiscalYear||0)+y))],C.fields.map(k=>[
      M.labels[k],pct(snap.assumptions[k])+' · '+(snap.assumptionMeta[k]?.kind||'未知'),
      input(d.all[k]??'',v=>edit(x=>x.all[k]=v),{'aria-label':M.labels[k]+' 全期',placeholder:'继承'}),
      ...years.map(y=>input(d.years[y]?.[k]??'',v=>edit(x=>(x.years[y]??={})[k]=v),{'aria-label':M.labels[k]+' 第'+y+'年',placeholder:'继承'}))
    ]));
  }
  function baselinePanel(s){
    const snap=s.snapshot,b=snap.base,r=snap.sourceRef,pm=b.periodMeta||{},source=snap.input.sources||[];
    const summary=H('div',{class:'mw-facts'},[
      ['财年 / 口径',String(b.period??'—')+' / '+(pm.scope||'未知')],['截止日 / 币种',(pm.endDate||'假定年末')+' / '+(pm.currency||'未知')],
      ['原表单位',r.unit||'未知'],['基期收入',money(b.revenue)],['净债务 / 覆盖',money(b.netDebt)+' / '+(b.debtCoverage||'未知')],
      ['借款代理',b.useBorrowingsProxy?'已确认':'未授权'],['股价 / 日期',number(b.price)+' / '+(r.marketMeta.price?.asOf||'待核验')],
      ['股数（亿股）/ 日期',String(b.sharesYi??'—')+' / '+(r.marketMeta.shares?.asOf||'待核验')],
      ['WACC / 来源',pct(b.wacc)+' / '+(b.waccSource||'未知')],['基准摘要',snap.snapshotId.slice(0,16)+'…']
    ].map(([k,v])=>H('div',{},[H('span',{text:k,title:hint(k)}),H('strong',{text:v})])));
    const details=H('details',{},[H('summary',{text:'查看冻结数据来源、假设来源与完整摘要'}),H('pre',{class:'mw-json',text:JSON.stringify({sourceRef:r,sources:source,period:pm,baseCellMeta:Object.fromEntries(Object.entries(snap.input.cellMeta).map(([k,v])=>[k,v[b.index]])),assumptionMeta:snap.assumptionMeta,inputDigest:snap.inputDigest,snapshotId:snap.snapshotId},null,2)})]);
    return panel('冻结基准',[summary,details,
      note('仅用于一般非金融企业；银行、保险、证券不适用。现金按货币资金处理，少数股东权益、优先股、受限现金和租赁负债未单独调整。'),
      ...(s.old?[H('p',{class:'mw-warn',text:'旧基准：当前项目的估值输入或来源已变化。历史结果不变。'}),button('对比并迁移至新基准',migrate,s.busy||knownFinancial())]:[]),
      ...(knownFinancial()?[H('p',{class:'mw-warn',text:'检测到可能为金融机构：通用 FCFF 模板已停用。'} )]:[]),
      H('label',{class:'mw-confirm'},[H('input',{type:'checkbox',checked:s.draft.confirmed,disabled:s.readOnly||s.busy||knownFinancial(),onchange:e=>edit(d=>d.confirmed=e.target.checked,false,false)}),'确认上述基期、范围、来源及债务口径，且适用于一般非金融企业'])]);
  }
  async function trial(){
    const s=state;if(!s||s.busy||s.readOnly||!s.draft.confirmed||knownFinancial())return;
    s.busy=true;s.error='';s.stale=true;render();
    try{const d=parseDraft(s.draft);const result=await M.calculate(s.snapshot,d.opts,d.shocks);if(!active(s))return;s.bundle=result;s.stale=false;}
    catch(e){s.error=e.message;}
    finally{s.busy=false;if(active(s))render();}
  }
  async function makeRevision(){
    const s=state;if(!valid()||!s.draft.confirmed)throw Error('请先确认并重新试算');
    const {opts,shocks}=parseDraft(s.draft);
    return M.createRevision(s.snapshot,opts,shocks,{name:s.draft.name.trim()||'未保存情景',reason:s.draft.reason.trim()||'本地试算导出',confirmed:true,parentId:s.parentId});
  }
  async function save(){
    if(!valid()||state.readOnly||state.conflict||demo()||state.storage!=='IndexedDB'||!state.draft.name.trim()||!state.draft.reason.trim())return;
    const s=state;
    try{
      const pending=makeRevision();s.busy=true;render();
      const revision=await pending,row=await root.Store.saveModeling(s.id,s.token,s.snapshot,revision);
      if(!active(s))return;
      s.token=root.Store.token(row);s.area=row.modeling;s.readOnly=true;s.selected=revision.id;s.parentId=revision.id;s.dirty=false;s.undo=[];s.conflict=false;s.error='';
      project._insightRevision=s.token;project.modeling=s.area;hooks.onSaved?.(row);hooks.toast?.('已保存独立情景修订');
    }catch(e){s.error=e.message;s.conflict=e.code==='CONFLICT';}
    finally{s.busy=false;if(active(s))render();}
  }
  async function changePrivacy(){
    const s=state;
    if(!s||s.busy||demo()||project.sensitive)return;
    const enabled=!s.localOnly;
    if(!enabled&&!root.confirm('取消限制后可逐次授权云端助手。确认项目可用于云端预览？'))return;
    s.busy=true;s.assistantMode='rules';s.question='';render();
    try{
      const current=await root.Store.getDataset(s.id);
      if(!active(s))return;
      if(!current||current.sensitive||root.Store.token(current)!==s.token)throw Error('项目已变化，请先重载版本列表');
      const row=await root.Store.saveDataset({...current,localOnly:enabled},{existing:true,allowCloud:!enabled});
      if(!active(s))return;
      s.token=root.Store.token(row);s.localOnly=enabled;
      project._insightRevision=s.token;project.localOnly=enabled;
      hooks.onSaved?.(row);hooks.toast?.(enabled?'已禁用此项目的云端助手':'已恢复逐次授权');
    }catch(e){
      s.localOnly=true;s.conflict=true;s.error='权限设置未保存，当前窗口已禁用云端。请重载版本列表。'+e.message;
    }finally{s.busy=false;if(active(s))render();}
  }
  async function reload(){
    const s=state;if(!s||s.busy)return;
    s.busy=true;render();
    try{
      const latest=await root.Store.getDataset(s.id);if(!latest)throw Error('项目已删除：请下载草稿 JSON，不能重新保存');
      const area=latest.modeling?await M.validate(latest.modeling,s.id):M.empty();
      const change=await M.changed(s.snapshot,latest);
      if(!active(s))return;
      s.area=area;s.token=root.Store.token(latest);s.old=change.changed;s.conflict=false;s.error='';
      s.localOnly=!!(latest.sensitive||latest.localOnly);s.assistantMode='rules';s.question='';
      if(s.parentId&&!area.scenarios.some(r=>r.id===s.parentId)){s.parentId=null;s.selected=null;}
      // Replace the financial view with the latest authoritative row, not just its token.
      project=latest;hooks.onReload?.(latest);
      hooks.toast?.('已重载版本列表，当前草稿保留');
    }catch(e){s.error=e.message;}
    finally{s.busy=false;if(active(s))render();}
  }
  async function viewRevision(revision){
    const s=state;if(!canLeave())return;s.busy=true;render();
    try{
      const snap=s.area.snapshots.find(x=>x.snapshotId===revision.snapshotId);
      const r=await M.verifyRevision(snap,revision);
      const change=await M.changed(snap,project);
      if(!active(s))return;
      Object.assign(s,{snapshot:snap,draft:fromRevision(r),bundle:r.result,stale:false,error:'',readOnly:true,selected:r.id,parentId:r.id,dirty:false,undo:[],old:change.changed,compareId:null});
    }catch(e){s.error=e.message;}
    finally{s.busy=false;if(active(s))render();}
  }
  function copyRevision(){
    const s=state;if(s.busy||!s.readOnly)return;
    s.readOnly=false;s.dirty=true;s.draft=cp(s.draft);s.draft.name+='（副本）';s.draft.reason='';s.undo=[];s.error='';s.selected=null;render();
  }
  async function newDraft(){
    if(!canLeave())return;const s=state;s.busy=true;render();
    try{const snap=await S.capture(project,s.token);Object.assign(s,{snapshot:snap,draft:baseDraft(snap),bundle:null,stale:true,error:'',readOnly:false,selected:null,parentId:null,undo:[],dirty:false,old:false,compareId:null});}
    catch(e){s.error=e.message;}
    finally{s.busy=false;if(active(s))render();}
  }
  async function migrate(){
    const s=state;if(s.busy)return;s.busy=true;render();
    try{
      const latest=await root.Store.getDataset(s.id);if(!latest)throw Error('项目不存在');
      if(root.Store.token(latest)!==s.token)throw Error('项目已变化，请先重新加载版本列表');
      const next=await S.capture(latest,s.token);
      const old=s.snapshot;
      const diffs=['期间：'+old.base.period+' → '+next.base.period,'口径：'+old.base.periodMeta?.scope+' → '+next.base.periodMeta?.scope,
        '收入：'+money(old.base.revenue)+' → '+money(next.base.revenue),'净债务：'+money(old.base.netDebt)+' → '+money(next.base.netDebt),
        '股数：'+old.base.sharesYi+' → '+next.base.sharesYi,'WACC：'+pct(old.base.wacc)+' → '+pct(next.base.wacc),
        '价格：'+old.base.price+' → '+next.base.price,
        '报表币种/日期/单位：'+JSON.stringify([old.base.periodMeta?.currency,old.base.periodMeta?.endDate,old.sourceRef.unit])+' → '+JSON.stringify([next.base.periodMeta?.currency,next.base.periodMeta?.endDate,next.sourceRef.unit]),
        '债务覆盖/代理：'+old.base.debtCoverage+'/'+old.base.useBorrowingsProxy+' → '+next.base.debtCoverage+'/'+next.base.useBorrowingsProxy,
        '价格和股数来源：'+JSON.stringify(old.sourceRef.marketMeta)+' → '+JSON.stringify(next.sourceRef.marketMeta),
        '报表来源：'+JSON.stringify(old.input.sources)+' → '+JSON.stringify(next.input.sources),
        '来源与输入摘要：'+old.snapshotId+' → '+next.snapshotId];
      for(const k of C.fields)diffs.push(M.labels[k]+'：'+pct(old.assumptions[k])+' → '+pct(next.assumptions[k]));
      if(root.confirm(diffs.join('\n')+'\n确认迁移，保留显式覆盖、重新确认并作为新修订保存？')){
        s.snapshot=next;s.draft=cp(s.draft);s.draft.confirmed=false;s.draft.reason='';s.draft.name+='（新基准）';
        Object.assign(s,{old:false,stale:true,readOnly:false,parentId:null,selected:null,dirty:true,undo:[],error:'',compareId:null});
      }
    }catch(e){s.error=e.message;}
    finally{s.busy=false;if(active(s))render();}
  }
  async function download(type){
    const s=state;if(!valid()||!s.draft.confirmed)return;
    try{
      let content;
      if(type==='csv')content=M.csv(s.bundle);
      else if(type==='md')content=M.markdown(s.snapshot,s.bundle,s.draft);
      else{
        const revision=s.readOnly?s.area.scenarios.find(r=>r.id===s.selected)||s.imported:await makeRevision();
        content=await M.exportJSON(s.snapshot,revision);
      }
      if(!root.Export.scenario('Insight-'+(s.draft.name||'情景试算'),content,type))throw Error('导出失败');
    }catch(e){hooks.toast?.(e.message,true);}
  }
  async function importFile(file){
    if(!file||!canLeave())return;const s=state;s.busy=true;render();
    try{
      if(file.size>M.LIMIT)throw Error('情景文件过大');
      const {snapshot,revision}=await M.importJSON(await file.text());
      if(snapshot.sourceRef.projectId!==s.id)throw Error('情景属于其他项目，请在原项目打开');
      const change=await M.changed(snapshot,project);
      Object.assign(s,{snapshot,draft:fromRevision(revision),bundle:revision.result,imported:revision,stale:false,readOnly:true,selected:null,parentId:null,dirty:false,undo:[],old:change.changed,error:'',compareId:null});
    }catch(e){s.error=e.message;}
    finally{s.busy=false;if(active(s))render();}
  }
  // Read the exact annual result shown in the table, never the live form.
  function forecast(s,p){
    const fields=['revenue','ebit','nopat','da','capex','dnwc','fcff','pv'];
    const titles=['收入','EBIT','NOPAT','折旧摊销','资本开支','营运资本增量','FCFF','现值'];
    const head=['财年',...titles];
    const detail=H('aside',{class:'mw-proof','aria-live':'polite','aria-label':'预测计算依据'});
    const area=H('div',{class:'mw-inspect'},[]);
    const source=p.basis.cells?.revenue?.sourceId;
    const matches=source?p.basis.sources.filter(x=>x.sourceId===source):[];
    const file=matches.length===1?matches[0].fileName:null;
    function inspect(i,k,btn){
      const r=p.rows[i],a=r.assumptions,prev=i?p.rows[i-1].revenue:p.baseRevenue;
      const n=number;
      const steps={
        revenue:['上期收入 × (1 + 营收增速)',n(prev)+' × (1 + '+pct(a.growth)+')'],
        ebit:['收入 × EBIT 利润率',n(r.revenue)+' × '+pct(a.ebitMargin)],
        nopat:['EBIT × (1 − 预测税率)',n(r.ebit)+' × (1 − '+pct(a.taxRate)+')'],
        da:['收入 × 折旧摊销率',n(r.revenue)+' × '+pct(a.daRatio)],
        capex:['收入 × 资本开支率',n(r.revenue)+' × '+pct(a.capexRatio)],
        dnwc:['(收入 − 上期收入) × 营运资本率','('+n(r.revenue)+' − '+n(prev)+') × '+pct(a.nwcRatio)],
        fcff:['NOPAT + 折旧摊销 − 资本开支 − 营运资本增量',
          n(r.nopat)+' + '+n(r.da)+' − '+n(r.capex)+' − ('+n(r.dnwc)+')'],
        pv:['FCFF ÷ (1 + WACC) 的第 '+r.year+' 次方',n(r.fcff)+' ÷ (1 + '+pct(p.wacc)+') ^ '+r.year]
      };
      area.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
      btn.setAttribute('aria-pressed','true');
      detail.replaceChildren(
        H('strong',{title:hint(titles[fields.indexOf(k)]),text:r.fiscalYear+' 年 · '+titles[fields.indexOf(k)]+'（元）'}),
        H('div',{text:steps[k][0]}),H('div',{text:steps[k][1]+' ≈ '+n(r[k])}),
        note('联合情景 · 展示值已舍入，计算使用原精度。'),
        note('基期收入（元） '+p.basePeriod+' 年 · '+n(p.baseRevenue)+' · '+(file||'来源文件待核验')),
        note('冻结基准 '+s.snapshot.snapshotId.slice(0,16)+'…'));
    }
    const grid=table(head,p.rows.map((r,i)=>[r.fiscalYear,...fields.map(k=>{
      const btn=H('button',{type:'button',class:'mw-cell',text:number(r[k]),'data-proof':k,
        'aria-label':r.fiscalYear+' 年 '+titles[fields.indexOf(k)]+' '+number(r[k])+' 元，查看计算依据',
        'aria-pressed':'false',onclick:()=>inspect(i,k,btn)});
      return H('span',{},[btn,H('span',{class:'mw-plain',text:number(r[k])})]);
    })]));
    area.append(grid,detail);
    if(p.rows.length)inspect(0,'fcff',grid.querySelector('[data-proof=fcff]'));
    return area;
  }
  // Display only. Preserve signed values and the recorded result of this run.
  function valuationSteps(p){
    const n=number, rate=pct, last=p.rows.at(-1), years=p.rows.length;
    const term='('+rate(p.wacc)+' − ('+rate(p.terminalGrowth)+'))';
    const equityGap=p.netDebt==null?'净债务未核实，保留企业价值':'股权价值不可用';
    const shareGap=p.equityValue==null?equityGap:p.shares==null?'缺少可核验股数':'每股价值不可用';
    function step(title,formula,values,value,gap,format=n){
      return [title,formula,Number.isFinite(value)?values+' ≈ '+format(value):gap];
    }
    return [
      step('预测期现值（元）','各年 FCFF 现值之和',p.rows.map(r=>n(r.pv)).join(' + '),p.pvFcff,'预测期现值不可用'),
      step('终值（元）','末年 FCFF × (1 + 永续增速) ÷ (WACC − 永续增速)',
        n(last.fcff)+' × (1 + '+rate(p.terminalGrowth)+') ÷ '+term,p.tv,'终值不可用'),
      step('终值现值（元）','终值 ÷ (1 + WACC) ^ 预测年数',n(p.tv)+' ÷ (1 + '+rate(p.wacc)+') ^ '+years,p.pvTv,'终值现值不可用'),
      step('企业价值（元）','预测期现值 + 终值现值',n(p.pvFcff)+' + '+n(p.pvTv),p.ev,'企业价值不可用'),
      step('股权价值（元）','企业价值 − 净债务',n(p.ev)+' − ('+n(p.netDebt)+')',p.equityValue,equityGap),
      step('每股价值（元/股）','股权价值 ÷ 股数（股）',n(p.equityValue)+' ÷ '+n(p.shares),p.perShare,shareGap),
      step('相对现价','每股价值 ÷ 现价 − 1',n(p.perShare)+' ÷ '+n(p.price)+' − 1',p.upside,
        p.perShare==null?shareGap:p.price==null?'缺少可用现价':'相对现价不可用',rate),
      step('终值占比','终值现值 ÷ 企业价值',n(p.pvTv)+' ÷ '+n(p.ev),p.tvShare,
        p.ev<=0?'企业价值非正，不展示占比':'占比不可用',rate)
    ];
  }
  function valuationEvidence(s,p){
    const coverage={borrowingsOnly:'仅借款代理，未覆盖全部有息负债',reportedTotal:'已披露有息负债总额'};
    return H('details',{class:'mw-bridge'},[
      H('summary',{text:'查看估值推导 · 从现金流到每股价值'}),
      note('联合情景 · '+p.basePeriod+' 年基准 · '+s.snapshot.snapshotId.slice(0,16)+'… · '+(coverage[p.debtCoverage]||'债务口径待核验')),
      ...valuationSteps(p).map(([title,formula,values])=>H('div',{},[
        H('strong',{text:title,title:hint(title)}),H('span',{text:formula}),H('span',{text:values})
      ])),
      note('代入值已舍入，结果按原精度计算。负净债务按负数扣减。股价日期 '+(p.basis.marketMeta?.price?.asOf||'待核验')+'，股数日期 '+(p.basis.marketMeta?.shares?.asOf||'待核验')+'。')
    ]);
  }
  function resultPanel(s){
    const b=s.bundle;if(!b)return H('div',{class:'mw-empty',text:'确认冻结基准，编辑假设后点击「运行试算」。'});
    const p=b.run.result,a=b.run.attribution,c=b.comparison,sens=b.sensitivity;
    const result=H('div',{'data-mw-result':'1'},[
      panel('估值结果 · '+(p.publicationStatus==='ready'?'可供正式复核':'待核验 / 机械试算'),[
        ...(p.publicationStatus!=='ready'?[H('p',{class:'mw-warn',text:'正式估值未通过审核条件。下方仅展示机械计算结果，非正式估值结论。'})]:[]),
        H('div',{class:'mw-values'},[['企业价值 EV',money(p.ev)],['股权价值',money(p.equityValue)],['每股价值',number(p.perShare)],['相对现价',pct(p.upside)],['终值现值',money(p.pvTv)],['终值占比',pct(p.tvShare)]].map(([k,v])=>H('div',{},[H('span',{text:k,title:hint(k)}),H('strong',{text:v})]))),
        valuationEvidence(s,p),
        note('层级：'+p.level+' · WACC '+pct(p.wacc)+'（'+p.waccSource+'） · 永续增速 '+pct(p.terminalGrowth)+' · 估值时点 '+p.basis.valuationDate+(p.assumedYearEnd?'（假定年末）':'')+' · 诊断：'+(p.diagnostics.join('、')||'无')),
        note('冻结参考（同期限）比较：'+(c.ok?M.metricNames[c.metric]+' '+number(c.absolute)+'；相对 '+pct(c.relative):c.reason)),
        H('details',{},[H('summary',{text:'计算公式、资本成本与数据依据'}),note('FCFF = NOPAT + 折旧摊销 − 资本开支 − ΔNWC；PV = FCFF / (1+WACC)^t；TV = 末年 FCFF × (1+g)/(WACC−g)；EV = ΣPV + TV现值；股权价值 = EV − 净债务。预测税率不改变资本成本税率。'),H('pre',{class:'mw-json',text:JSON.stringify(p.basis,null,2)})])
      ]),
      panel('逐年现金流预测（元）',[forecast(s,p),
        table(['生效假设',...C.fields.map(k=>M.labels[k])],p.rows.map(r=>[r.fiscalYear,...C.fields.map(k=>pct(r.assumptions[k]))]))]),
      panel('两因素归因 · 相对编辑零冲击路径',[note(a.ok?M.metricNames[a.metric]+'：增速 '+number(a.first)+'；利润率 '+number(a.second)+'；合计 '+number(a.total)+'；交互 '+number(a.interaction)+'（已分摊，不重复相加）':'归因不可用：'+a.reason),
        table(['情景','EV（元）','股权价值（元）','每股（元/股）','发布状态'],[['零冲击',b.run.baseline],['增速单项',b.run.growth],['利润率单项',b.run.margin],['联合冲击',p]].map(([n,r])=>[n,number(r.ev),number(r.equityValue),number(r.perShare),r.publicationStatus||'unavailable'])),
        note('有符号 FCFF 桥（支出减少为正贡献，单位元）'),
        table(['年份','NOPAT','折旧','资本开支贡献','ΔNWC贡献','总变化'],(b.run.cashFlowBridge||[]).map(r=>[r.year,...['nopat','da','capex','dnwc','total'].map(k=>number(r[k]))]))]),
      panel('WACC × 永续增速敏感性',[note(sens?M.metricNames[sens.metric]+'；联合情景，中心格与当前估值相同；— 表示不可用。':'敏感性不可用'),
        ...(sens?[table(['WACC / g',...sens.gs.map(pct)],sens.matrix.map((row,i)=>[pct(sens.waccs[i]),...row.map((v,j)=>H('span',{class:i===2&&j===2?'mw-center':'',title:sens.publicationMatrix[i][j],text:number(v)+(sens.publicationMatrix[i][j]==='review'?' †':'')}))])),note('† 待核验，不能作为正式结论。')]:[])])
    ]);
    const chart=H('div',{class:'chart-box mw-chart'});
    result.children[1].append(chart);
    const spec={type:'line',categories:p.rows.map(r=>String(r.fiscalYear)),series:[{name:'冻结参考 FCFF',data:p.rows.map((_,i)=>b.reference?.rows[i]?.fcff??null)},{name:'联合情景 FCFF',data:p.rows.map(r=>r.fcff)}],height:220,yFormat:'number'};
    requestAnimationFrame(()=>{if(chart.isConnected)root.Charts.render(chart,spec);});
    return result;
  }
  function render(){
    assistant?.dispose();assistant=null;
    if(!host||!state)return;const s=state;host.replaceChildren();host.classList.add('mw-workspace');
    host.append(H('div',{class:'mw-head'},[H('div',{},[H('h2',{text:'情景建模工作区'}),note('逐年 DCF · annual-v1 · 手动建模可独立使用')]),H('span',{'data-mw-dirty':'1'})]));
    if(!s.snapshot||!s.draft){host.append(note(s.error||'加载冻结基准…'));return;}
    const history=H('select',{'aria-label':'已保存修订',disabled:s.busy,onchange:e=>{const r=s.area.scenarios.find(r=>r.id===e.target.value);if(r)viewRevision(r);}});
    history.append(H('option',{value:'',text:'选择已保存修订'}));
    for(const r of [...s.area.scenarios].reverse())history.append(H('option',{value:r.id,text:r.name+' · '+r.createdAt.slice(0,10)}));history.value=s.selected||'';
    const compareSelect=H('select',{'aria-label':'对比已保存情景',disabled:s.busy||!valid(),onchange:e=>{s.compareId=e.target.value;render();}});
    compareSelect.append(H('option',{value:'',text:'选另一已保存情景（A）'}));for(const r of s.area.scenarios)compareSelect.append(H('option',{value:r.id,text:r.name}));compareSelect.value=s.compareId||'';
    const other=s.area.scenarios.find(r=>r.id===s.compareId),cmp=other&&s.bundle&&M.compare(other.result.run.result,s.bundle.run.result);
    const file=H('input',{type:'file',accept:'.json,application/json',hidden:'',onchange:e=>importFile(e.target.files[0])});
    host.append(panel('情景与修订',[H('div',{class:'mw-actions'},[button('新建情景',newDraft,s.busy),history,button('复制为草稿',copyRevision,!s.readOnly||s.busy),button('重载版本列表（保留草稿）',reload,s.busy||demo()),button('打开情景 JSON',()=>file.click(),s.busy),file]),
      note('已保存 '+s.area.revision+' 个追加修订 · '+(s.storage==='IndexedDB'?'本地 IndexedDB':'仅试算 / JSON 下载（'+s.storage+'）')+(s.readOnly?' · 历史只读':'') ),
      H('div',{class:'mw-actions'},[compareSelect,cmp&&!s.stale?H('span',{'data-mw-comparison':'1',class:'mw-note',text:cmp.ok?'B−A：'+M.metricNames[cmp.metric]+' '+number(cmp.absolute)+'；相对 '+pct(cmp.relative):'不可比较：'+cmp.reason}):null])]),
      baselinePanel(s),
      panel('逐年假设',[H('div',{class:'mw-fields'},[
        field('预测年数（1–10）',H('select',{'aria-label':'预测年数',disabled:s.readOnly||s.busy,onchange:e=>{const n=Number(e.target.value);if(Object.entries(s.draft.years).some(([y,r])=>Number(y)>n&&Object.values(r).some(v=>v.trim()!==''))&&!root.confirm('缩短期限将清除超出年份的覆盖，确认？')){render();return;}edit(d=>{d.horizon=String(n);for(const k of Object.keys(d.years))if(Number(k)>n)delete d.years[k];},true);}},Array.from({length:10},(_,i)=>H('option',{value:String(i+1),text:String(i+1),...(String(i+1)===s.draft.horizon?{selected:''}:{})})))),
        draftInput('wacc','手动 WACC（%）',{placeholder:'继承 '+pct(s.snapshot.base.wacc),'aria-label':'手动 WACC'}),
        draftInput('terminalGrowth','永续增速（%）',{placeholder:'继承 '+pct(s.snapshot.assumptions.g),'aria-label':'永续增速'}),
        draftInput('capitalTaxRate','资本成本税率（%）',{placeholder:'继承 '+pct(s.snapshot.assumptions.taxRate),'aria-label':'资本成本税率'})
      ]),note('单格覆盖 > 全期覆盖 > 冻结值。留空继承，0 是有效输入；预测税率与资本成本税率分别设置。'),assumptionTable(s),
      H('div',{class:'mw-fields'},[draftInput('growthBp','全期营收增速冲击（bp）',{'aria-label':'营收增速冲击'}),draftInput('marginBp','全期 EBIT 利润率冲击（bp）',{'aria-label':'EBIT 利润率冲击'})]),
      note('冲击在生效逐年假设上加一次；100 bp = 1 个百分点。'),
      H('div',{class:'mw-actions'},[H('button',{class:'btn-solid sm',text:'运行试算','data-mw-trial':'1',onclick:trial}),H('button',{class:'btn-ghost sm',text:'撤销上次编辑','data-mw-undo':'1',onclick:()=>{if(s.undo.length){s.draft=s.undo.pop();s.stale=true;s.error='';s.dirty=true;render();}}}),H('span',{'data-mw-status':'1',role:'status'})])]),
      ...(!demo()?[H('div',{class:'mw-actions'},[
        button(s.localOnly?'恢复云端逐次授权':'禁用本项目云端助手',changePrivacy,s.busy||s.conflict||!!project.sensitive),
        note((s.localOnly?'仅限本机助手':'云端仍需逐次授权')+' · 仅控制此项目的金融助手，无法撤回已发请求')
      ])]:[]),
      ...(!s.busy&&!demo()&&!s.readOnly&&!knownFinancial()&&root.AssistantUI?[
        (assistant=root.AssistantUI.mount(s,{H,button,note,table,pct,parseDraft,valid,
          apply(args){
            if(!active(s)||s.busy||s.readOnly||s.conflict||s.old||!s.draft.confirmed||knownFinancial())return;
            edit(d=>{d.growthBp=String(args.growthBp);d.marginBp=String(args.marginBp);});
            trial();
          }
        })).box
      ]:[]),
      resultPanel(s),
      panel('保存与导出',[H('div',{class:'mw-fields'},[draftInput('name','情景名称',{'aria-label':'情景名称',maxlength:'120',inputmode:'text'},false),draftInput('reason','假设理由',{'aria-label':'假设理由',maxlength:'1000',inputmode:'text'},false)]),
        note('保存追加新修订，不覆盖历史；试算或保存不修改原财务报表。JSON 可独立校验回放。'),
        H('div',{class:'mw-actions'},[H('button',{class:'btn-solid sm',text:'保存新修订','data-mw-save':'1',onclick:save}),
          ...(!demo()&&!knownFinancial()&&root.Lab?[H('button',{class:'btn-ghost sm',text:'带入三表预览','data-mw-linked':'1',
            onclick:()=>{if(active(s)&&valid()&&s.draft.confirmed&&!s.conflict&&!s.old)root.Lab.open({snapshot:s.snapshot,result:s.bundle.run.result});}})]:[]),
          ...['csv','md','json'].map((k,i)=>H('button',{class:'btn-ghost sm',text:['导出 CSV','导出 Markdown','导出 JSON'][i],'data-mw-export':k,onclick:()=>download(k)}))])]));
    updateStatus();
  }
  root.ModelingUI=Object.freeze({mount,clear,canLeave,parseDraft,
    summary:()=>!state?'':state.busy?'建模处理中':state.conflict?'版本冲突 · 保留草稿':
      state.dirty?(state.stale?'未保存草稿 · 待试算':'已试算 · 未保存'):state.readOnly?'历史修订 · 只读':''
  });
})(globalThis);
