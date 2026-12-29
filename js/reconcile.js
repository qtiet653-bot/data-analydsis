/* A request for independent figures. Templates never contain the computed outputs. */
(function(root){
  'use strict';
  const P=typeof module==='object'?require('./panel'):root.PanelResearch;
  const statements={
    '利润':{revenue:'收入',cost:'成本',expenses:'费用',da:'折旧',ebit:'EBIT',interest:'利息',ebt:'税前利润',tax:'税费',profit:'净利润',dividend:'股利',nopat:'NOPAT'},
    '资产负债':{cash:'现金',receivables:'应收',inventory:'存货',ppe:'固定资产净额',totalAssets:'资产合计',payables:'应付',nwc:'净营运资本',debt:'有息债务',liabilities:'负债合计',retained:'留存收益',equity:'权益合计'},
    '现金流':{capex:'购置',dnwc:'营运资本增量',cfo:'经营现金流',cfi:'投资现金流',remaining:'剩余额度',draw:'动用授信',cff:'融资现金流',fcff:'FCFF',pv:'折现值'},
    '校验':{balanceGap:'资产负债差',cashGap:'现金差',equityGap:'权益差'},
    '估值':{stableNopat:'稳态 NOPAT',reinvestment:'再投资率',stableFcff:'稳态 FCFF',pvTerminal:'终值现值',pvExplicit:'显性期现值',ev:'企业价值',excessCash:'超额现金',equityValue:'普通股价值',perShare:'每股价值',terminalShare:'终值占比'}
  };
  const keys=['scope','baseYear','period','block','metric','name','unit','reference'];
  const identify=r=>JSON.stringify([r.period,r.block,r.metric]);
  function rows(input,result){
    if(!result.ok||result.engineVersion!=='linked-v1')throw Error('请先完成三表试算');
    const out=[];
    for(const [block,fields] of Object.entries(statements)){
      const values=block==='估值'?[result.valuation]:result.rows;
      for(const v of values)for(const [metric,name] of Object.entries(fields)){
        const unit=['terminalShare','reinvestment'].includes(metric)?'小数':metric==='perShare'?'元/股':'元';
        out.push({scope:input.scope,baseYear:input.base.fiscalYear,period:v.year??input.base.fiscalYear,
          block,metric,name,unit,reference:null,actual:v[metric]});
      }
    }
    return out;
  }
  const template=(input,result)=>P.csv(rows(input,result),keys);
  function compare(input,result,text){
    const [header,...body]=P.matrix(text),expected=rows(input,result);
    if(JSON.stringify(keys)!==JSON.stringify(header)||body.length!==expected.length)throw Error('表头或记录数不符，请用本次试算的模板');
    const values=new Map();
    for(const line of body){
      const record=Object.fromEntries(keys.map((k,i)=>[k,line[i]])),key=identify(record);
      if(line.length!==keys.length||values.has(key))throw Error('表格缺列、增列或存在重复指标');
      values.set(key,record);
    }
    return expected.map(row=>{
      const key=identify({...row,period:String(row.period)}),item=values.get(key);
      if(!item||keys.slice(0,-1).some(k=>String(row[k])!==item[k]))throw Error('期间、范围或指标不一致，请核对模板');
      const text=item.reference;
      if(text&&(!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text)||!Number.isFinite(Number(text))))throw Error('对账值无效 '+row.period+' '+row.name);
      const reference=text===''?null:Number(text),tolerance=row.unit==='元'?.01:row.unit==='元/股'?.0001:.000001;
      const gap=reference===null||row.actual==null?null:row.actual-reference;
      const status=gap===null?(row.actual==null&&reference===null?'双方缺值':'待补齐'):Math.abs(gap)<=tolerance?'一致':'差异';
      return {...row,reference,gap,tolerance,status};
    });
  }
  const diffCsv=diff=>P.csv(diff,[...keys,'actual','gap','tolerance','status']);
  const api=Object.freeze({template,compare,diffCsv});
  if(typeof module==='object'&&module.exports)module.exports=api;else root.Reconcile=api;
})(globalThis);
