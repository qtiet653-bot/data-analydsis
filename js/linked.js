/* Pure preview engines. Same input and output in a browser and in Node. */
(function(root){
  'use strict';
  const linked='linked-v1', capital='capital-v1';
  // Label, unit, inclusive bounds. No substitutions for missing values.
  const money=name=>[name,'元',0,1e15], ratio=name=>[name,'%',0,1];
  const common={
    fiscalYear:['基准财年','年',1900,2190],
    shares:['普通股股数（可空）','股',1,Number.MAX_SAFE_INTEGER]
  };
  const opening={
    ...common,revenue:money('营业收入'),cash:money('货币资金'),receivables:money('应收账款'),
    inventory:money('存货'),ppe:money('固定资产净额'),otherAssets:money('其他资产'),
    payables:money('应付账款'),debt:money('有息债务'),otherLiabilities:money('其他负债'),
    equity:['权益合计','元',-1e15,1e15],retained:['留存收益','元',-1e15,1e15],
    restricted:money('受限现金'),minCash:money('最低可用现金'),credit:money('新增授信总额（0 关闭）'),
    nonOperating:money('其他非经营资产价值'),minority:money('少数股权价值'),
    preferred:money('优先股价值'),lease:money('未计入债务的租赁负债'),
    wacc:ratio('WACC'),g:ratio('永续增长率'),roic:ratio('稳定期增量资本回报率')
  };
  const growth=['收入增长率','%',-0.9999,10];
  const annual={
    growth,costRate:ratio('营业成本率（不含折旧）'),expenseRate:ratio('费用率（不含折旧）'),
    tax:ratio('所得税率'),dso:['应收天数','天',0,3650],dio:['存货天数','天',0,3650],
    dpo:['应付天数','天',0,3650],capexRate:ratio('购置额 / 收入'),
    depreciation:ratio('期初净额折旧率'),disposal:money('按账面净额处置'),
    interestRate:ratio('借款利率'),borrow:money('计划新增借款'),repay:money('计划还本'),
    payout:ratio('正利润分红率')
  };
  const bank={
    ...common,book:money('普通股账面权益'),risk:money('资本要求计算基数'),
    capitalRatio:ratio('最低权益 / 基数'),ke:ratio('权益成本'),g:ratio('稳定期增长'),
    terminalRoe:ratio('稳定期 ROE')
  };
  const bankYear={roe:['期初权益回报率','%',-1,1],riskGrowth:['基数增长率','%',-0.9999,10],payout:ratio('目标分红率')};
  const schemas={[linked]:{base:opening,annual},[capital]:{base:bank,annual:bankYear}};
  function example(engine=linked){
    const company=engine===linked;
    const base=company?{fiscalYear:2025,shares:100,revenue:1000,cash:100,receivables:120,inventory:100,
      ppe:350,otherAssets:30,payables:80,debt:180,otherLiabilities:40,equity:400,retained:150,
      restricted:10,minCash:25,credit:0,nonOperating:0,minority:0,preferred:0,lease:0,wacc:.09,g:.025,roic:.125}:
      {fiscalYear:2025,shares:100,book:150,risk:1000,capitalRatio:.12,ke:.1,g:.03,terminalRoe:.115};
    const years=Array.from({length:5},(_,i)=>company?{
      growth:[.09,.08,.07,.05,.035][i],costRate:.56,expenseRate:.19,tax:.25,dso:45,dio:60,dpo:50,
      capexRate:.07,depreciation:.12,disposal:0,interestRate:.045,borrow:0,repay:30,payout:.3
    }:{roe:.12,riskGrowth:.06,payout:.4});
    return {schemaVersion:1,engineVersion:engine,source:'内置虚构算例',currency:'CNY',scope:'consolidated',
      sector:company?'operating':'financial',base,years};
  }

  function ensure(ok,code){if(!ok)throw new TypeError(code);}
  function exact(a,keys){
    return a&&typeof a==='object'&&!Array.isArray(a)&&Object.keys(a).length===keys.length&&keys.every(k=>Object.hasOwn(a,k));
  }
  function validate(input){
    ensure(exact(input,['schemaVersion','engineVersion','source','currency','scope','sector','base','years']),'INPUT');
    const {schemaVersion,engineVersion:engine,base:b,years,source}=input;
    ensure(schemaVersion===1&&[linked,capital].includes(engine),'VERSION');
    ensure(input.currency==='CNY'&&['consolidated','parent'].includes(input.scope)&&
      input.sector===(engine===linked?'operating':'financial'),'BASIS');
    ensure(typeof source==='string'&&source.trim()&&source.length<=300&&!/[\x00-\x1f]/.test(source),'SOURCE');
    function fields(a,defs,label){
      ensure(exact(a,Object.keys(defs)),label+'.KEYS');
      for(const [k,[,,lo,hi]] of Object.entries(defs)){
        const x=a[k];
        if(k==='shares'&&x===null)continue;
        ensure(Number.isFinite(x)&&x>=lo&&x<=hi&&(!['shares','fiscalYear'].includes(k)||Number.isSafeInteger(x)),label+'.'+k);
      }
    }
    fields(b,schemas[engine].base,'base');
    ensure(Array.isArray(years)&&years.length>=1&&years.length<=10&&Object.keys(years).length===years.length,'HORIZON');
    for(let i=0;i<years.length;i++)fields(years[i],schemas[engine].annual,'year'+(i+1));
  }
  const sum=(rows,key)=>rows.reduce((n,r)=>n+r[key],0);
  const bounded=x=>Number.isFinite(x)&&Math.abs(x)<=Number.MAX_SAFE_INTEGER;
  function auditRow(r){
    ensure(Object.values(r).every(bounded),'OVERFLOW');
  }
  // Tolerate rounding noise, never invent a balancing "other" item.
  const close=(gap,scale)=>Math.abs(gap)<=Math.max(.005,Math.abs(scale)*Number.EPSILON*32);
  function stop(code,rows=[],detail={}){
    return {ok:false,publicationStatus:'unavailable',diagnostics:[code],rows,detail,valuation:null};
  }
  function value(b,rows,wacc,g){
    if(wacc<=g||g>=b.roic)return null;
    const stableNopat=rows.at(-1).nopat*(1+g),reinvestment=g/b.roic;
    const stableFcff=stableNopat*(1-reinvestment);
    if(stableFcff<=0)return null;
    const pvTerminal=stableFcff/(wacc-g)/(1+wacc)**rows.length;
    const pvExplicit=rows.reduce((n,r,i)=>n+r.fcff/(1+wacc)**(i+1),0);
    const ev=pvExplicit+pvTerminal,excessCash=Math.max(0,b.cash-b.restricted-b.minCash);
    const equityValue=ev+excessCash+b.nonOperating-b.debt-b.lease-b.minority-b.preferred;
    const v={stableNopat,reinvestment,stableFcff,pvTerminal,pvExplicit,ev,excessCash,equityValue,
      perShare:b.shares===null?null:equityValue/b.shares,terminalShare:ev>0?pvTerminal/ev:null};
    return Object.values(v).every(x=>x===null||bounded(x))?v:null;
  }
  function operating({base:b,years}){
    const rows=[];
    const assets=b.cash+b.receivables+b.inventory+b.ppe+b.otherAssets;
    const gap=assets-(b.debt+b.payables+b.otherLiabilities+b.equity);
    if(!close(gap,assets))return stop('OPENING_BALANCE',[],{gap});
    if(!b.revenue||b.restricted>b.cash)return stop('OPENING_BASIS');
    if(!(b.wacc>b.g&&b.roic>b.g))return stop('TERMINAL_RATES');
    let prev=b,remaining=b.credit;
    for(const [i,a] of years.entries()){
      const year=b.fiscalYear+i+1,revenue=prev.revenue*(1+a.growth);
      const cost=revenue*a.costRate,expenses=revenue*a.expenseRate,da=prev.ppe*a.depreciation;
      const capex=revenue*a.capexRate,ppe=prev.ppe-da-a.disposal+capex;
      if(a.disposal>prev.ppe-da)return stop('DISPOSAL',rows,{year});
      if(a.repay>prev.debt)return stop('REPAYMENT',rows,{year});
      const ebit=revenue-cost-expenses-da,interest=prev.debt*a.interestRate;
      const ebt=ebit-interest,tax=Math.max(0,ebt)*a.tax,profit=ebt-tax;
      const dividend=Math.max(0,profit)*a.payout,retained=prev.retained+profit-dividend;
      const equity=b.equity-b.retained+retained;
      const receivables=revenue*a.dso/365,inventory=cost*a.dio/365,payables=cost*a.dpo/365;
      const nwc=receivables+inventory-payables,dnwc=nwc-(prev.receivables+prev.inventory-prev.payables);
      const nopat=ebit-Math.max(0,ebit)*a.tax;
      const fcff=nopat+da-capex+a.disposal-dnwc,pv=fcff/(1+b.wacc)**(i+1);
      const cfo=profit+da-dnwc,cfi=a.disposal-capex;
      const cashBefore=prev.cash+cfo+cfi+a.borrow-a.repay-dividend;
      const draw=Math.max(0,b.minCash+b.restricted-cashBefore);
      if(draw>remaining)return stop('FUNDING_GAP',rows,{year,shortfall:draw-remaining,remaining});
      const used=Math.min(draw,remaining);
      remaining-=used;
      const debt=prev.debt+a.borrow-a.repay+used,cff=a.borrow-a.repay-dividend+used;
      const cash=cashBefore+used;
      const totalAssets=cash+receivables+inventory+ppe+b.otherAssets;
      const liabilities=payables+debt+b.otherLiabilities;
      // Reconstruct cash independently using collections and payments.
      const receipts=revenue+prev.receivables-receivables;
      const payments=cost+inventory-prev.inventory+prev.payables-payables;
      const direct=receipts-payments-expenses-interest-tax;
      const balanceGap=totalAssets-liabilities-equity;
      const cashGap=cash-(prev.cash+direct+cfi+cff),equityGap=equity-(prev.equity+profit-dividend);
      const row={year,revenue,cost,expenses,da,ebit,interest,ebt,tax,profit,dividend,nopat,receivables,
        inventory,payables,nwc,dnwc,capex,ppe,cfo,cfi,cff,draw:used,remaining,cash,debt,
        retained,equity,totalAssets,liabilities,fcff,pv,balanceGap,cashGap,equityGap};
      auditRow(row);
      if(![balanceGap,cashGap,equityGap].every(x=>close(x,Math.max(totalAssets,revenue))))return stop('RECONCILIATION',rows,{year});
      rows.push(row);prev=row;
    }
    if(rows.at(-1).fcff<=0||rows.at(-1).nopat<=0)return stop('TERMINAL_CASH_FLOW',rows);
    const valuation=value(b,rows,b.wacc,b.g);
    if(!valuation)return stop('OVERFLOW',rows);
    const shifts=[-.01,-.005,0,.005,.01];
    const sensitivity=shifts.map(dw=>shifts.map(dg=>{
      if(b.g+dg<0)return null;
      return value(b,rows,b.wacc+dw,b.g+dg)?.ev??null;
    }));
    const diagnostics=['REVIEW_INPUTS'];
    if(valuation.terminalShare>.7)diagnostics.push('TERMINAL_DEPENDENCY');
    if(b.shares===null)diagnostics.push('SHARES_UNKNOWN');
    if(rows.some(r=>r.draw>0))diagnostics.push('CREDIT_USED');
    return {ok:true,publicationStatus:'review',rows,valuation,diagnostics,sensitivity};
  }

  // Clean surplus proxy. Capital base and minimum are explicitly supplied, never inferred from FCFF.
  function financial({base:b,years}){
    const rows=[];
    if(!(b.book>0&&b.risk>0&&b.capitalRatio>0&&b.ke>b.g&&b.terminalRoe>b.g))return stop('CAPITAL_BASIS');
    if(b.book<b.risk*b.capitalRatio)return stop('OPENING_CAPITAL_GAP',[],{shortfall:b.risk*b.capitalRatio-b.book});
    let prev=b;
    for(const [i,a] of years.entries()){
      const year=b.fiscalYear+i+1,profit=prev.book*a.roe,risk=prev.risk*(1+a.riskGrowth);
      const required=risk*b.capitalRatio,available=prev.book+profit-required;
      if(available<0)return stop('CAPITAL_GAP',rows,{year,shortfall:-available});
      const target=Math.max(0,profit)*a.payout,dividend=Math.min(available,target);
      const book=prev.book+profit-dividend,residual=profit-b.ke*prev.book,df=(1+b.ke)**(i+1);
      const row={year,profit,risk,required,target,dividend,book,residual,pvIncome:residual/df,pvDividend:dividend/df};
      auditRow(row);rows.push(row);prev=row;
    }
    const factor=prev.book/(b.ke-b.g)/(1+b.ke)**rows.length;
    const equityValue=b.book+sum(rows,'pvIncome')+(b.terminalRoe-b.ke)*factor;
    const ddm=sum(rows,'pvDividend')+(b.terminalRoe-b.g)*factor;
    auditRow({equityValue,ddm});
    if(!close(equityValue-ddm,equityValue))return stop('CAPITAL_RECONCILIATION',rows);
    return {ok:true,publicationStatus:'review',rows,diagnostics:['CAPITAL_PROXY'],
      valuation:{equityValue,ddm,perShare:b.shares===null?null:equityValue/b.shares}};
  }
  function run(input){
    try{
      validate(input);
      return {engineVersion:input.engineVersion,...(input.engineVersion===linked?operating(input):financial(input))};
    }catch(e){return stop(e instanceof TypeError?e.message:'INPUT');}
  }
  function fromAnnual(snapshot,result){
    ensure(snapshot?.snapshotId&&snapshot.snapshotId===result?.snapshotId&&result.ok&&
      result.engineVersion==='annual-v1'&&result.currency==='CNY'&&
      !result.diagnostics.includes('REPORT_BASIS_CONFLICT'),'BASIS');
    const i=snapshot.base.index;
    const blank=defs=>Object.fromEntries(Object.keys(defs).map(k=>[k,null]));
    const base={...blank(opening),fiscalYear:result.basePeriod,shares:result.shares,revenue:result.baseRevenue,
      wacc:result.wacc,g:result.terminalGrowth};
    for(const k of ['cash','receivables','inventory','payables','equity'])base[k]=snapshot.input.data[k][i];
    if(result.debtCoverage==='reportedTotal')base.debt=snapshot.input.data.interestDebt[i];
    return {schemaVersion:1,engineVersion:linked,currency:'CNY',sector:'operating',
      source:'annual-v1 · '+snapshot.snapshotId,scope:result.scope,base,
      years:result.rows.map(({assumptions:a})=>({...blank(annual),growth:a.growth,tax:a.taxRate,capexRate:a.capexRatio}))};
  }
  const api=Object.freeze({linked,capital,schemas,example,run,fromAnnual,validate});
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.Linked=api;
})(globalThis);
