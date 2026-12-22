/* Deterministic DCF arithmetic, shared by quick-v1 and annual-v1. No DOM or IO. */
(function(root) {
  'use strict';
  const fields=Object.freeze(['growth','ebitMargin','taxRate','daRatio','capexRatio','nwcRatio']);
  const levels=['perShare','equityValue','ev'];
  const finite=Number.isFinite;
  const invalid='unavailable';
  const fail=code=>({ok:false,level:invalid,publicationStatus:invalid,rows:[],diagnostics:[code]});
  // The public annual-v1 JSON schema is closed, including nested records.
  const exactRecord=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&
    [Object.prototype,null].includes(Object.getPrototypeOf(v))&&
    Reflect.ownKeys(v).length===keys.length&&keys.every(k=>{
      const d=Object.getOwnPropertyDescriptor(v,k);return d&&d.enumerable&&'value' in d;
    });
  const baseKeys=['fiscalYear','currency','revenue','wacc','netDebt','shares','debtCoverage','proxyConfirmed'];
  const inputKeys=['schemaVersion','engineVersion','base','years','terminalGrowth'];
  const denseYears=v=>Array.isArray(v)&&Object.getPrototypeOf(v)===Array.prototype&&v.length>=1&&v.length<=10&&Reflect.ownKeys(v).length===v.length+1&&
    Array.from({length:v.length},(_,i)=>Object.getOwnPropertyDescriptor(v,String(i))).every(d=>d&&d.enumerable&&'value' in d&&exactRecord(d.value,fields));
  const validYear=y=>y && fields.every(k=>finite(y[k])) && y.growth>-1 &&
    y.taxRate>=0 && y.taxRate<=1 && y.daRatio>=0 && y.capexRatio>=0;

  // Keep operation order stable for quick-v1 snapshot replay.
  function project(revenue,years,wacc,g) {
    if (!finite(revenue)||revenue<=0) return fail('REVENUE');
    if (!Array.isArray(years)||years.length<1||years.length>10||Array.from(years).some(y=>!validYear(y))) return fail('INVALID_ASSUMPTION');
    if (!finite(wacc)||wacc<=0||!finite(g)||g<=-1||wacc<=g) return fail('WACC_BOUNDARY');
    let prev=revenue;
    const rows=years.map((a,i)=>{
      const year=i+1, revenue=prev*(1+a.growth), ebit=revenue*a.ebitMargin;
      const nopat=ebit*(1-a.taxRate), da=revenue*a.daRatio, capex=revenue*a.capexRatio;
      const dnwc=(revenue-prev)*a.nwcRatio, fcff=nopat+da-capex-dnwc;
      const pv=fcff*(1/Math.pow(1+wacc,year));
      prev=revenue;
      return {year,revenue,ebit,nopat,da,capex,dnwc,fcff,pv};
    });
    const last=rows[rows.length-1], tv=last.fcff*(1+g)/(wacc-g);
    const pvTv=tv/Math.pow(1+wacc,rows.length),pvFcff=rows.reduce((s,r)=>s+r.pv,0),ev=pvFcff+pvTv;
    if (![tv,pvTv,pvFcff,ev].every(finite)||rows.some(r=>!Object.values(r).every(finite))) return fail('OVERFLOW');
    return {ok:true,rows,tv,pvTv,pvFcff,ev};
  }

  function bridge(ev,netDebt,shares) {
    const equity=netDebt===null?null:ev-netDebt;
    const equityValue=finite(equity)?equity:null;
    const value=equityValue===null||shares===null?null:equityValue/shares;
    const perShare=finite(value)?value:null;
    return {equityValue,perShare,level:perShare!==null?'perShare':equityValue!==null?'equityValue':'ev'};
  }

  function calculate(input) {
    if (!exactRecord(input,inputKeys)) return fail('INVALID_INPUT');
    if (input.schemaVersion!==1 || input.engineVersion!=='annual-v1') return fail('ENGINE_VERSION');
    const {base:b,years,terminalGrowth:g}=input;
    if (!exactRecord(b,baseKeys)||!denseYears(years)) return fail('INVALID_INPUT');
    if (!Number.isInteger(b.fiscalYear)||b.fiscalYear<1||b.fiscalYear>9989) return fail('BASE_PERIOD');
    if (b.currency!=='CNY') return fail('CURRENCY');
    if (!['reportedTotal','borrowingsOnly','unknown'].includes(b.debtCoverage)||typeof b.proxyConfirmed!=='boolean'||
        (b.netDebt!==null&&!finite(b.netDebt)) ||
        (b.netDebt!==null&&(b.debtCoverage==='unknown'||(b.debtCoverage==='borrowingsOnly'&&!b.proxyConfirmed)))) return fail('DEBT_BASIS');
    if (b.shares!==null&&(!Number.isSafeInteger(b.shares)||b.shares<=0)) return fail('SHARES_UNIT');
    const result=project(b.revenue,years,b.wacc,g);
    if (!result.ok) return result;
    const diagnostics=[];
    const rows=result.rows.map((r,i)=>({...r,fiscalYear:b.fiscalYear+r.year,assumptions:Object.fromEntries(fields.map(k=>[k,years[i][k]]))}));
    if (rows.some(r=>r.ebit<0&&r.assumptions.taxRate>0)) diagnostics.push('IMMEDIATE_TAX_SHIELD');
    if (b.netDebt===null) diagnostics.push('NET_DEBT_UNKNOWN');
    if (b.shares===null) diagnostics.push('SHARES_UNKNOWN');
    if (b.debtCoverage==='borrowingsOnly') diagnostics.push('BORROWINGS_PROXY');
    if (rows.at(-1).fcff<=0) diagnostics.push('NONPOSITIVE_TERMINAL_FCFF');
    // Terminal value implicitly assumes steady-state cash flows. Flag a nonstationary
    // final setup instead of treating the mechanical continuation as a formal value.
    if (Math.abs(years.at(-1).growth-g)>1e-12 ||
        (years.length>1&&fields.slice(1).some(k=>Math.abs(years.at(-1)[k]-years.at(-2)[k])>1e-12)))
      diagnostics.push('STEADY_STATE_UNVERIFIED');
    const tvShare=result.ev>0&&finite(result.pvTv/result.ev)?result.pvTv/result.ev:null;
    if (tvShare!==null&&tvShare>.7) diagnostics.push('TERMINAL_VALUE_DEPENDENCY');
    const values=bridge(result.ev,b.netDebt,b.shares);
    return {...result,...values,rows,tvShare,engineVersion:'annual-v1',
      basePeriod:b.fiscalYear,currency:b.currency,baseRevenue:b.revenue,wacc:b.wacc,terminalGrowth:g,shares:b.shares,
      debtCoverage:b.debtCoverage,netDebt:b.netDebt,diagnostics};
  }

  const reviewCodes=new Set(['NONPOSITIVE_TERMINAL_FCFF','STEADY_STATE_UNVERIFIED','IMMEDIATE_TAX_SHIELD',
    'BORROWINGS_PROXY','REPORT_SCOPE_UNVERIFIED','REPORT_BASIS_CONFLICT']);
  function publication(r,basis,warnings=[]) {
    if (!r.ok) return r;
    const diagnostics=[...new Set([...r.diagnostics,...warnings])];
    if (!['consolidated','parent'].includes(basis?.scope)) diagnostics.push('REPORT_SCOPE_UNVERIFIED');
    const review=diagnostics.some(k=>reviewCodes.has(k));
    return {...r,diagnostics:[...new Set(diagnostics)],scope:basis?.scope??'unknown',
      publicationStatus:review?'review':'ready',
      formalValuation:review?null:{ev:r.ev,equityValue:r.equityValue,perShare:r.perShare}};
  }
  // Bare schema inputs support numerical verification, not formal report provenance.
  function annual(input) {return publication(calculate(input),null);}

  // Adapter context is separate from the closed annual-v1 numerical request.
  // JSON-safe context is detached so freezing a result never freezes the source model.
  const clone=v=>JSON.parse(JSON.stringify(v));
  function freeze(v) {
    if (v&&typeof v==='object'&&!Object.isFrozen(v)) {
      Object.values(v).forEach(freeze);Object.freeze(v);
    }
    return v;
  }
  function evaluatePrepared(prepared,input=prepared.input,snapshotId=null) {
    const basis=clone(prepared.basis), price=prepared.price;
    const r=publication(calculate(input),basis,prepared.warnings);
    const upside=r.ok&&r.perShare!==null&&price!==null?r.perShare/price-1:null;
    return freeze({...r,input:clone(input),basis,price,upside:finite(upside)?upside:null,
      scope:basis.scope,snapshotId,assumedYearEnd:prepared.assumedYearEnd,waccSource:prepared.waccSource,
      capitalTaxRate:prepared.capitalTaxRate,capitalTaxUsed:prepared.capitalTaxUsed});
  }
  function sensitivity(base,g,run,includeStatus=false) {
    if (!base.ok) return null;
    const shifts=[-.01,-.005,0,.005,.01],waccs=shifts.map(x=>base.wacc+x),gs=shifts.map(x=>g+x);
    const metric=base.level,statuses=[];
    const matrix=waccs.map((w,i)=>{statuses[i]=[];return gs.map(g=>{
      const r=run(w,g),v=r.ok&&finite(r[metric])?r[metric]:null;
      statuses[i].push(v===null?'unavailable':r.publicationStatus??'unavailable');return v;
    });});
    return matrix.some(r=>r.some(finite))?{waccs,gs,matrix,baseRow:2,baseCol:2,metric,basePeriod:base.basePeriod,
      ...(includeStatus?{publicationMatrix:statuses}:{})}:null;
  }

  // Only paths created together from the SAME prepared input can be compared.
  // WeakMap identity cannot be manufactured by spreading a result or copying a snapshotId.
  // JSON results remain inspectable; to compare again, restore and replay their snapshot.
  const pathIdentity=new WeakMap();
  function scenarioPaths(prepared,changes,snapshotId) {
    const group={};
    const {input}=prepared;
    const run=(role,growthBp,marginBp)=>{
      const r=evaluatePrepared(prepared,{...input,years:input.years.map(y=>({
        ...y,growth:y.growth+growthBp/10000,ebitMargin:y.ebitMargin+marginBp/10000
      }))},snapshotId);
      pathIdentity.set(r,{group,role,snapshotId});return r;
    };
    const baseline=run('baseline',0,0),growth=run('growth',changes.growthBp,0),margin=run('margin',0,changes.marginBp);
    const result=run('joint',changes.growthBp,changes.marginBp);
    return {baseline,growth,margin,result};
  }
  function sameRun(group,roles) {
    const first=pathIdentity.get(group[0]);
    return !!first&&typeof first.snapshotId==='string'&&first.snapshotId.length>0&&group.every((r,i)=>{
      const p=pathIdentity.get(r);return p&&p.group===first.group&&p.snapshotId===first.snapshotId&&(!roles||p.role===roles[i]);
    });
  }
  function attribute(base,a,b,joint) {
    const group=[base,a,b,joint];
    if (!group.every(x=>x?.ok)) return {ok:false,reason:'PATH_UNAVAILABLE'};
    if (!sameRun(group,['baseline','growth','margin','joint'])) return {ok:false,reason:'BASIS_MISMATCH'};
    const same=['snapshotId','scope','engineVersion','basePeriod','currency','baseRevenue','wacc','terminalGrowth','netDebt','shares','debtCoverage'];
    if (!group.every(x=>same.every(k=>x[k]===base[k])&&x.rows.length===base.rows.length)) return {ok:false,reason:'BASIS_MISMATCH'};
    const metric=levels.find(k=>group.every(x=>finite(x[k])));
    if (!metric) return {ok:false,reason:'NO_COMMON_LEVEL'};
    const [B,A,M,J]=group.map(x=>x[metric]);
    const values={first:((A-B)+(J-M))/2,second:((M-B)+(J-A))/2,interaction:J-A-M+B,total:J-B};
    return Object.values(values).every(finite)?{ok:true,metric,...values,
      publicationStatus:group.every(x=>x.publicationStatus==='ready')?'ready':'review'}:{ok:false,reason:'OVERFLOW'};
  }
  function cashFlowBridge(base,next) {
    if (!base?.ok||!next?.ok||!sameRun([base,next])||pathIdentity.get(base).role!=='baseline'||base.basePeriod!==next.basePeriod||base.baseRevenue!==next.baseRevenue||
        base.currency!==next.currency||base.rows.length!==next.rows.length) return null;
    const rows=base.rows.map((a,i)=>{
      const b=next.rows[i];
      return {year:a.year,nopat:b.nopat-a.nopat,da:b.da-a.da,capex:a.capex-b.capex,dnwc:a.dnwc-b.dnwc,total:b.fcff-a.fcff};
    });
    return rows.every(r=>Object.values(r).every(finite))?rows:null;
  }
  root.FinCore=Object.freeze({fields,project,bridge,annual,evaluatePrepared,scenarioPaths,sensitivity,attribute,cashFlowBridge});
  if (typeof module==='object' && module.exports) module.exports=root.FinCore;
})(globalThis);
