// Shared by the local gateway and the modeling workspace. No network or writes.
(function(root){
  'use strict';
  const cashIds=['dNopat','dDa','dCapex','dNwc','dFcff'];
  const reject=message=>{throw Error(message);};
  function parse(question){
    if(typeof question!=='string'||Array.from(question).length>500||/[\u0000-\u001f]/.test(question))
      reject('请使用 500 字以内的单行问题。');
    const q=question.normalize('NFKC').trim().replace(/[。?]$/,'').trim();
    if(/%|相对|降至|降到|提高到|上升至|调整为/.test(q))reject('请区分目标值与变化量。只支持百分点或基点，目标值、相对变化请逐年手填。');
    if(/明年|去年|首年|第.+年|\d+年|季度/.test(q))reject('只支持全预测期。指定年度请在逐年假设中修改。');
    if(/利润率/.test(q.replace(/EBIT\s*利润率|息税前利润率/gi,'')))reject('请明确是毛利率、EBIT 利润率还是净利率。助手仅支持 EBIT 利润率，单位为百分点或基点。');
    const parts=q.replace(/^(?:请)?(?:将|把)?(?:预测期内|整个预测期|全预测期|全期)?(?:每年|各年)?\s*/,'')
      .split(/\s*(?:,\s*(?:同时)?|、|同时|并且|以及|并|和)\s*/);
    const args={growthBp:0,marginBp:0};
    if(parts.length>2)reject('每次只可调整营收增速和 EBIT 利润率。');
    for(let part of parts){
      part=part.replace(/^(上调|提高|下降|下调|降低)\s*(EBIT\s*(?:利润率|率)|营收增速|息税前利润率)\s*/i,'$2$1');
      const m=/^(?:将|把)?(?:每年)?(营业收入增长率|营业收入增速|营收增长率|营收增速|收入增速|收入增长率|EBIT\s*利润率|EBIT\s*率|息税前利润率)\s*(?:每年|均)?\s*(下降|降低|下调|减少|降|上升|提高|上调|增加|提升|升|减|加|[+\-])\s*(\d{1,4}(?:\.\d{1,2})?)\s*(?:个)?(百分点|基点|bps?)$/i.exec(part);
      if(!m)reject('请明确指标、方向和单位，例如“营收增速降 200 bp，EBIT 利润率降 1 个百分点”。其他操作请手动完成。');
      const key=/^(EBIT|息税前)/i.test(m[1])?'marginBp':'growthBp';
      const [whole,fraction='']=m[3].split('.');
      const bp=m[4]==='百分点'?Number(whole)*100+Number(fraction.padEnd(2,'0')):Number(m[3]);
      if(args[key]||!Number.isInteger(bp)||bp<1||bp>500)reject('每项只能调整一次，幅度为 1–500 个整数基点。');
      args[key]=/^(下|降|减|-)/.test(m[2])?-bp:bp;
    }
    return {tool:'dcf.scenario',args};
  }
  function matches(value,expected){
    const a=value?.args,b=expected?.args;
    return value?.tool==='dcf.scenario'&&Object.keys(value).length===2&&a&&b&&Object.keys(a).length===2&&
      a.growthBp===b.growthBp&&a.marginBp===b.marginBp;
  }
  function facts(run){
    const a=run?.baseline,b=run?.result;
    if(!run?.ok||!a?.ok||!b?.ok||!run.snapshotId||a.snapshotId!==run.snapshotId||
      a.rows.length!==b.rows.length||['snapshotId','currency','basePeriod','scope','debtCoverage','shares','netDebt','engineVersion','wacc','terminalGrowth']
        .some(k=>a[k]!==b[k]))return [];
    const items=[];
    for(const [i,row] of b.rows.entries()){
      const before=a.rows[i];
      if(row.fiscalYear!==before.fiscalYear)return [];
      const keys=['nopat','da','capex','dnwc','fcff'];
      if(!keys.every(k=>Number.isFinite(row[k])&&Number.isFinite(before[k])))continue;
      const values=keys.map(k=>row[k]-before[k]);
      const [n,d,c,w,f]=values;
      if(values.every(Number.isFinite)&&n<0&&d<0&&c<0&&w<0&&f>0&&
          Math.abs(n+d-c-w-f)<1e-10*Math.max(...values.map(Math.abs))){
        items.push({label:row.fiscalYear+' 年 FCFF',facts:Object.fromEntries(cashIds.map((k,j)=>[k,values[j]])),
          template:{reason:'cash_offset',factIds:[...cashIds]}});
      }
    }
    const delta=b.perShare-a.perShare;
    if(Number.isFinite(a.perShare)&&Number.isFinite(b.perShare)&&Number.isFinite(delta)&&delta<0)
      items.push({label:'每股价值',facts:{dPerShare:delta},template:{reason:'value_down',factIds:['dPerShare']}});
    return items;
  }
  function explain(item,template){
    if(!item||!template||template.reason!==item.template.reason||
      JSON.stringify(template.factIds)!==JSON.stringify(item.template.factIds))reject('解释与本次试算依据不一致。');
    const f=item.facts;
    const fmt=v=>v.toLocaleString('zh-CN',{maximumSignificantDigits:8});
    if(template.reason==='value_down')return '联合情景比零冲击情景每股价值减少 '+fmt(-f.dPerShare)+' 元。每股价值 =（企业价值 − 净债务）÷ 股数。';
    return item.label+' 增加 '+fmt(f.dFcff)+' 元。资本开支和营运资本增量分别减少 '+fmt(-f.dCapex)+'、'+fmt(-f.dNwc)+
      ' 元，超过税后经营利润和折旧摊销的减少额（分别为 '+fmt(-f.dNopat)+'、'+fmt(-f.dDa)+' 元）。ΔFCFF = ΔNOPAT + Δ折旧摊销 − Δ资本开支 − Δ营运资本增量。';
  }
  const api=Object.freeze({parse,matches,facts,explain});
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.FinAssistant=api;
})(globalThis);
