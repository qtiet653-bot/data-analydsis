/* Historical panel only. Input is a pair of annual, consolidated CNY tables.
   Preserve identifiers as strings. Never append modeling or forecast records. */
(function(root){
  'use strict';
  const labels={firm:'主体 ID',security:'证券代码',market:'市场',year:'财年',version:'报告版本',date:'披露日期',
    industry:'行业',listed:'上市标记',st:'ST 标记',assets:'总资产',liabilities:'负债合计',income:'净利润',sales:'收入'};
  const keyFields=['firm','year','version'];
  const fields={reports:[...keyFields,'security','market','industry','listed','st','assets','liabilities','income','sales'],
    notices:[...keyFields,'date']};
  const dictionary={roa:'净利润 / 期末总资产',leverage:'负债合计 / 期末总资产',
    turnover:'收入 / 期末总资产',growth:'期末总资产 / 上年末总资产 − 1'};
  const options={asOf:'2025-06-30',unit:'元',excludeST:true,listedOnly:true,industry:'',winsor:0};
  function requireValue(cond,message){if(!cond)throw Error(message);}
  function validDate(d){
    return typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
  }
  // Quoted UTF-8 CSV or pasted tabs. Refuse malformed quotes and ragged rows.
  function matrix(text){
    requireValue(typeof text==='string'&&text.length<=8e6,'请使用 8 MB 以内的表格');
    const s=text.replace(/^\ufeff/,'').replace(/\r\n?/g,'\n');
    const sep=s.split('\n',1)[0].includes('\t')?'\t':',',rows=[];
    let cell='',row=[],quoted=false,ended=false;
    for(let i=0;i<=s.length;i++){
      const c=s[i]??'\n';
      if(quoted){
        if(c!=='"')cell+=c;
        else if(s[i+1]==='"'){cell+='"';i++;}
        else {quoted=false;ended=true;}
      }else if(c===sep||c==='\n'){
        requireValue(row.length<100,'最多支持 100 列');row.push(cell.trim());cell='';ended=false;
        if(c==='\n'){
          if(row.some(Boolean))rows.push(row);
          requireValue(rows.length<=50001,'超出 50000 条记录');
          row=[];
        }
      }else if(c==='"'&&!cell&&!ended)quoted=true;
      else {requireValue(!ended&&c!=='"','引号格式错误');cell+=c;}
    }
    requireValue(!quoted,'引号未闭合');
    return rows;
  }
  function mapTable(table,type,mapping={}){
    requireValue(Array.isArray(table)&&table.length>1&&table.length<=50001&&table.every(row=>
      Array.isArray(row)&&row.length<=100&&row.every(v=>typeof v==='string')),'表格需要表头与文本记录，最多 100 列');
    const [header,...rows]=table;
    requireValue(header?.length&&header.every(Boolean)&&new Set(header).size===header.length,'表头缺失或重复');
    requireValue(rows.length>0&&rows.length<=50000,'需要 1–50000 行记录');
    const keys=fields[type];
    requireValue(keys&&mapping&&typeof mapping==='object'&&!Array.isArray(mapping)&&Object.keys(mapping).every(k=>keys.includes(k)),'字段映射不合法');
    const positions=keys.map(k=>header.indexOf(mapping[k]??k));
    requireValue(!positions.includes(-1),'缺少列 '+keys.filter((k,i)=>positions[i]<0).join('、'));
    requireValue(new Set(positions).size===keys.length,'同一列被重复使用');
    return rows.map((row,i)=>{
      requireValue(row.length===header.length,'第 '+(i+2)+' 行列数不一致');
      return Object.fromEntries(keys.map((k,j)=>[k,String(row[positions[j]]??'').trim()]));
    });
  }
  const idOk=x=>typeof x==='string'&&/^[\p{L}\p{N}][\p{L}\p{N}._-]{0,63}$/u.test(x);
  const byKey=r=>JSON.stringify([r.firm,r.year,r.version]);
  const firmYear=r=>JSON.stringify([r.firm,r.year]);
  const add=(map,key,x)=>{if(!map.has(key))map.set(key,[]);map.get(key).push(x);};
  function number(x,unit){
    if(x==='')return null;
    requireValue(typeof x==='string'&&/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(x)&&
      Number.isFinite(Number(x))&&Math.abs(Number(x)*unit)<=Number.MAX_SAFE_INTEGER,'金额格式或数量级无效');
    return Number(x)*unit;
  }
  function summary(values){
    const v=values.filter(Number.isFinite).sort((a,b)=>a-b),n=v.length;
    const mean=n?v.reduce((a,b)=>a+b,0)/n:null;
    const sd=n>1?Math.sqrt(v.reduce((a,x)=>a+(x-mean)**2,0)/(n-1)):null;
    return {n,missing:values.length-n,mean,sd,min:v[0]??null,
      median:n?(v[(n-1)>>1]+v[n>>1])/2:null,max:v.at(-1)??null};
  }
  function correlate(rows,x,y){
    const sample=rows.filter(r=>Number.isFinite(r[x])&&Number.isFinite(r[y])),n=sample.length;
    const a=summary(sample.map(r=>r[x])),b=summary(sample.map(r=>r[y]));
    const corr=a.sd&&b.sd?sample.reduce((s,r)=>s+(r[x]-a.mean)*(r[y]-b.mean),0)/((n-1)*a.sd*b.sd):null;
    return {n,corr};
  }
  function build(reports,notices,config){
    const o={...options,...config},unit=({'元':1,'万元':1e4,'亿元':1e8})[o.unit];
    requireValue(Object.keys(o).every(k=>Object.hasOwn(options,k))&&Number.isFinite(unit)&&
      [0,.01,.05].includes(o.winsor)&&typeof o.industry==='string'&&
      typeof o.excludeST==='boolean'&&typeof o.listedOnly==='boolean'&&
      (o.asOf===''||validDate(o.asOf)),'筛选设置或截止日无效');
    const log=[],steps=[],periods=new Map(),dates=new Map(),seen=new Set(),versions=new Map();
    const logRow=(r,reason)=>log.push({firm:r.firm,year:r.year,version:r.version,line:r.line,reason});
    const step=(stage,list)=>steps.push({stage,rows:list.length,firms:new Set(list.map(r=>r.firm)).size});
    const normalize=(r,i)=>{
      requireValue(idOk(r.firm)&&idOk(r.version)&&/^(19|20|21)\d\d$/.test(r.year),'主体、年份或版本无效，第 '+(i+2)+' 行');
      return {...r,year:Number(r.year),line:i+2};
    };
    notices.map(normalize).forEach(r=>add(dates,byKey(r),r));
    const input=reports.map(normalize);
    step('报表版本',input);
    for(const r of input){
      const k=byKey(r);
      seen.add(k);add(versions,k,r);
    }
    for(const [key,list] of dates)if(!seen.has(key))for(const r of list)logRow(r,'公告无报表');
    let matched=0;
    for(const r of input){
      const list=dates.get(byKey(r));
      if(!list){logRow(r,'无对应公告');continue;}
      if(list.length!==1){logRow(r,'公告键重复');continue;}
      const date=list[0].date;
      if(!validDate(date)||date<r.year+'-12-31'){logRow(r,'披露日缺失或无效');continue;}
      matched++;
      if(o.asOf&&date>o.asOf){logRow(r,'截止日后披露');continue;}
      add(periods,firmYear(r),{...r,date,noticeLine:list[0].line});
    }
    const selected=[];
    for(const group of periods.values()){
      group.sort((a,b)=>b.date.localeCompare(a.date));
      const [r,second]=group;
      if(versions.get(byKey(r)).length!==1||second?.date===r.date){
        for(const q of group)logRow(q,'最新可见版本冲突');continue;
      }
      for(const q of group.slice(1))logRow(q,'已有更新披露');
      requireValue(idOk(r.security)&&idOk(r.market)&&idOk(r.industry)&&
        ['0','1'].includes(r.st)&&['0','1'].includes(r.listed),'请核对代码、市场、行业及 0/1 状态列，第 '+r.line+' 行');
      const row={...r};
      for(const k of ['assets','liabilities','sales','income'])row[k]=number(r[k],unit);
      selected.push(row);
    }
    selected.sort((a,b)=>a.firm<b.firm?-1:a.firm>b.firm?1:a.year-b.year);
    step('唯一可见年报',selected);
    const history=new Map(selected.map(r=>[firmYear(r),r]));
    // Construct lags on the visible history before current observation filters.
    let rows=selected.map(r=>{
      const lag=history.get(firmYear({firm:r.firm,year:r.year-1}));
      const divide=(num,den)=>Number.isFinite(num)&&den>0&&Number.isFinite(num/den)?num/den:null;
      const ratio=divide(r.assets,lag?.assets);
      return {...r,lagVersion:lag?.version??null,lagDate:lag?.date??null,lagAssets:lag?.assets??null,
        roa:divide(r.income,r.assets),leverage:divide(r.liabilities,r.assets),turnover:divide(r.sales,r.assets),
        growth:ratio===null?null:ratio-1};
    });
    for(const [reason,keep] of [['未上市',r=>!o.listedOnly||r.listed==='1'],['ST',r=>!o.excludeST||r.st==='0'],
        ['行业不符',r=>!o.industry||o.industry===r.industry],['资产缺失或非正',r=>r.assets>0]]){
      rows=rows.filter(r=>{if(keep(r))return true;logRow(r,reason);return false;});step('剔除'+reason+'后',rows);
    }
    const cutoffs={};
    const names=Object.keys(dictionary);
    if(o.winsor)for(const key of names){
      const vals=rows.map(r=>r[key]).filter(Number.isFinite).sort((a,b)=>a-b);
      if(!vals.length)continue;
      const i=Math.floor(o.winsor*vals.length),lo=vals[i],hi=vals[vals.length-1-i];
      cutoffs[key]={lo,hi};
      for(const r of rows){
        r['raw_'+key]=r[key];
        if(r[key]!==null)r[key]=Math.max(lo,Math.min(hi,r[key]));
      }
    }
    const stats=Object.fromEntries(names.map(k=>[k,summary(rows.map(r=>r[k]))]));
    const correlations=names.flatMap((x,i)=>names.slice(i+1).map(y=>({x,y,...correlate(rows,x,y)})));
    return {version:'panel-v1',config:o,matched,reportCount:input.length,steps,log,rows,stats,correlations,cutoffs,dictionary};
  }

  // Small-sample OLS. Two-pass orthogonalization on unit norm columns.
  // Explicit firm/year indicators keep rank and CR1 degrees of freedom auditable.
  const dot=(x,y)=>x.reduce((s,t,i)=>s+t*y[i],0);
  function fit(rows,{y='roa',xs=['leverage','turnover'],effect='both',cluster='firm'}={}){
    requireValue(Array.isArray(xs)&&xs.length&&[y,...xs].every(k=>Object.hasOwn(dictionary,k))&&
      new Set([y,...xs]).size===xs.length+1&&['none','firm','year','both'].includes(effect)&&
      ['firm','year'].includes(cluster),'回归配置无效');
    const sample=[],excluded=[];
    for(const r of rows){
      const missing=[y,...xs].filter(k=>!Number.isFinite(r[k]));
      if(missing.length)excluded.push({firm:r.firm,year:r.year,missing});else sample.push(r);
    }
    const n=sample.length;
    requireValue(n&&new Set(sample.map(firmYear)).size===n,'缺少有效观测或公司年度重复');
    const effects=effect==='both'?['firm','year']:effect==='none'?[]:[effect];
    const dummy=effects.flatMap(k=>[...new Set(sample.map(r=>r[k]))].sort().slice(1).map(v=>[k,v]));
    const p=1+xs.length+dummy.length;
    requireValue(n>p,'有效样本不足，无法估计残差方差');
    requireValue(p<=200&&n*p*p<=2e7,'超过浏览器回归规模，请用导出的脚本估计');
    const cols=[sample.map(()=>1),...xs.map(k=>sample.map(r=>r[k])),
      ...dummy.map(([k,v])=>sample.map(r=>Number(r[k]===v)))];
    const scales=cols.map(c=>Math.sqrt(dot(c,c)));
    const q=[],R=cols.map(()=>Array(p).fill(0));
    for(let i=0;i<p;i++){
      const v=cols[i].map(x=>x/scales[i]);
      for(let pass=0;pass<2;pass++)for(let j=0;j<i;j++){
        const h=dot(q[j],v);R[j][i]+=h;
        for(let k=0;k<n;k++)v[k]-=q[j][k]*h;
      }
      const size=Math.sqrt(dot(v,v));
      requireValue(size>1e-9&&Number.isFinite(size),'变量共线或固定效应无法识别');
      R[i][i]=size;q.push(v.map(x=>x/size));
    }
    function solve(v){
      const z=v.slice();
      for(let i=p-1;i>=0;i--){
        for(let j=i+1;j<p;j++)z[i]-=R[i][j]*z[j];
        z[i]/=R[i][i];
      }
      return z.map((x,j)=>x/scales[j]);
    }
    const Y=sample.map(r=>r[y]),coef=solve(q.map(c=>dot(c,Y)));
    const resid=Y.map((v,i)=>v-cols.reduce((s,c,j)=>s+c[i]*coef[j],0));
    const scores=new Map();
    sample.forEach((r,i)=>{
      const key=r[cluster];
      if(!scores.has(key))scores.set(key,Array(p).fill(0));
      const score=scores.get(key);
      for(let j=0;j<p;j++)score[j]+=q[j][i]*resid[i];
    });
    const groups=scores.size;
    requireValue(groups>=2,'至少需要两个聚类');
    const adjustment=groups/(groups-1)*(n-1)/(n-p);
    const meat=Array(p).fill(0);
    for(const score of scores.values())solve(score).forEach((v,j)=>meat[j]+=v*v);
    const terms=['_cons',...xs].map((name,i)=>({name,b:coef[i],se:Math.sqrt(meat[i]*adjustment)}));
    const mean=Y.reduce((a,b)=>a+b)/n,tss=Y.reduce((s,v)=>s+(v-mean)**2,0);
    const r2=tss>0?1-dot(resid,resid)/tss:null;
    requireValue(terms.every(t=>Number.isFinite(t.b)&&Number.isFinite(t.se))&&(r2===null||Number.isFinite(r2)),'回归数值溢出');
    return {y,xs,effect,cluster,n,groups,rank:p,df:n-p,adjustment,r2,terms,excluded};
  }
  function csv(rows,keys){
    function field(v){
      if(v==null)return '';
      if(typeof v==='number'&&Number.isFinite(v))return String(v);
      const s=String(v);
      return '"'+(/^[\s\uFEFF]*[=+@＝＋＠－-]/.test(s)?"'":'')+s.replaceAll('"','""')+'"';
    }
    return '\ufeff'+[keys,...rows.map(r=>keys.map(k=>r[k]))].map(arr=>arr.map(field).join(',')).join('\r\n')+'\r\n';
  }
  function stata(spec){
    const {y,xs,cluster,effect}=spec;
    requireValue(Array.isArray(xs)&&xs.length&&new Set([y,...xs]).size===xs.length+1&&[y,...xs].every(k=>typeof k==='string'&&Object.hasOwn(dictionary,k))&&
      ['none','both','firm','year'].includes(effect)&&['firm','year'].includes(cluster),'脚本配置无效');
    const dummies={none:'',firm:' i.fid',year:' i.year',both:' i.fid i.year'};
    return ['* Run in a new session with panel.csv in the working directory.',
      'version 16.0','import delimited using "panel.csv", varnames(1) stringcols(_all) encoding("UTF-8")',
      'destring year '+Object.keys(dictionary).join(' ')+', replace','isid firm year','egen long fid = group(firm)',
      'regress '+y+' '+xs.join(' ')+dummies[effect]+', vce(cluster '+(cluster==='firm'?'fid':'year')+')',
      'display e(N) "  groups " e(N_clust) "  rank " e(rank)',''].join('\r\n');
  }
  function example(){
    const reports=[],notices=[];
    for(let i=1;i<=8;i++)for(let y=2020;y<=2024;y++){
      if(i===3&&y===2022)continue;
      const firm='F'+i,assets=900+i*100+(y-2020)*50;
      const row=[firm,y,'v1',String(i).padStart(6,'0'),'SZ','制造',1,Number(i===2&&y===2023),
        assets,260+((y*i*17)%290),30+((i*y*23)%83),800+((y*i*79)%500)];
      reports.push(row);notices.push([firm,y,'v1',y+1+'-04-20']);
      if(i===1&&y===2024){
        const revised=row.slice();revised[2]='v2';revised[10]=10;
        reports.push(revised);notices.push([firm,y,'v2','2026-04-20']);
      }
      if(i===8&&y===2024)reports.push(row.slice());
    }
    return {reports:csv(reports.map(r=>Object.fromEntries(fields.reports.map((k,i)=>[k,r[i]]))),fields.reports),
      notices:csv(notices.map(r=>Object.fromEntries(fields.notices.map((k,i)=>[k,r[i]]))),fields.notices)};
  }
  function rebuild(input){
    requireValue(input?.version==='panel-v1'&&input.confirmedAnnualCNY===true,'请先确认合并口径、人民币和实际年报');
    const tables=['reports','notices'].map(k=>mapTable(input[k],k,input.mapping?.[k]));
    const panel=build(...tables,input.config);
    let regression=null,error='';
    try{regression=fit(panel.rows,input.regression);}catch(e){error=e.message;}
    return {panel,regression,error};
  }
  function peers(rows,firm,year){
    const target=rows.find(r=>r.firm===firm&&r.year===year);
    requireValue(target&&new Set(rows.map(firmYear)).size===rows.length,'公司年度缺失或重复');
    const group=rows.filter(r=>r.firm!==firm&&r.year===year&&r.industry===target.industry&&r.market===target.market);
    return Object.keys(dictionary).map(k=>{
      // Compare untrimmed values even when the regression uses winsorization.
      const raw=r=>Object.hasOwn(r,'raw_'+k)?r['raw_'+k]:r[k];
      const sample=group.filter(r=>Number.isFinite(raw(r)));
      return {variable:k,value:raw(target),n:sample.length,median:sample.length>=3?summary(sample.map(raw)).median:null,
        members:sample.map(r=>r.firm)};
    });
  }
  const panelKeys=rows=>rows.length?Object.keys(rows[0]):[...fields.reports,'date',...Object.keys(dictionary)];
  const api=Object.freeze({rebuild,options,labels,fields,dictionary,example,matrix,mapTable,build,fit,csv,stata,peers,panelKeys});
  if(typeof module==='object'&&module.exports)module.exports=api;else root.PanelResearch=api;
})(globalThis);
