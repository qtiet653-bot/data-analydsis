/* Phase 3 preview. No persistent project writes, model requests or file uploads. */
(function(root){
  'use strict';
  const L=root.Linked,P=root.PanelResearch;
  function el(tag,props={},...children){
    const node=document.createElement(tag);
    for(const [k,v] of Object.entries(props)){
      if(k.startsWith('aria-'))node.setAttribute(k,v);else node[k]=v;
    }
    node.append(...children.flat().filter(c=>c!=null));
    return node;
  }
  const div=(className,...items)=>el('div',{className},...items);
  const bar=(...items)=>div('mw-actions',...items);
  const grid=(...items)=>div('lab-grid',...items);
  const group=(title,...items)=>el('section',{className:'mw-panel'},el('h3',{},title),...items);
  const details=(title,...items)=>el('details',{},el('summary',{},title),...items);
  const note=t=>el('p',{className:'mw-note'},t);
  const warn=t=>el('p',{className:'mw-warn',role:'status'},t);
  const btn=(text,onclick,primary=false)=>el('button',{type:'button',className:(primary?'btn-solid':'btn-ghost')+' sm',onclick},text);
  const field=(label,input)=>el('label',{className:'mw-field'},el('span',{},label),input);
  const check=(label,checked=false)=>el('label',{className:'mw-confirm'},el('input',{type:'checkbox',checked}),label);
  const select=(pairs,v)=>{
    const node=el('select',{},Object.entries(pairs).map(([value,text])=>el('option',{value},text)));
    node.value=v;return node;
  };
  const fmt=n=>Number.isFinite(n)?n.toLocaleString('zh-CN',{maximumFractionDigits:6}):'—';
  const table=(header,data)=>div('mw-scroll',el('table',{className:'mw-table'},
    el('thead',{},el('tr',{},header.map(h=>el('th',{scope:'col'},h)))),
    el('tbody',{},data.map(row=>el('tr',{},row.map(x=>el('td',{},typeof x==='number'||x==null?fmt(x):x)))))));
  function download(filename,data,type='application/json'){
    const href=URL.createObjectURL(new Blob([data],{type}));
    const link=el('a',{download:filename,href});link.click();setTimeout(()=>URL.revokeObjectURL(href),10000);
  }
  const jsonBtn=(label,name,input)=>btn(label,()=>download(name,JSON.stringify(input,null,2)));
  function picker(label,accept,read,report){
    const input=el('input',{type:'file',accept,hidden:true,'aria-label':label});
    const trigger=btn(label,()=>input.click());
    input.onchange=async()=>{
      const file=input.files[0];input.value='';
      if(!file)return;
      trigger.disabled=true;
      try{await read(file);}catch(e){report(e.message);}
      finally{trigger.disabled=false;}
    };
    return bar(trigger,input);
  }
  const messages={
    OPENING_BALANCE:'期初资产与负债加权益不相等',OPENING_BASIS:'核对收入与受限现金',
    TERMINAL_RATES:'WACC 与稳定期资本回报率都要高于永续增速',DISPOSAL:'处置超过折旧后的可用资产',
    REPAYMENT:'还本超过期初债务',FUNDING_GAP:'资金缺口超过剩余额度',RECONCILIATION:'三表勾稽不符',
    TERMINAL_CASH_FLOW:'末年 FCFF 或税后经营利润非正',OVERFLOW:'超出计算范围',
    CAPITAL_BASIS:'请核对期初权益、资本基数、最低比率及权益成本与稳定期 ROE 是否高于增长率',
    CAPITAL_GAP:'分红前仍有资本缺口',OPENING_CAPITAL_GAP:'期初资本不足',CAPITAL_RECONCILIATION:'股利与剩余收益估值不一致',
    REVIEW_INPUTS:'请复核期初余额及稳态再投资',CREDIT_USED:'已按授信额度补充融资',SHARES_UNKNOWN:'未填股数，每股价值留空',
    TERMINAL_DEPENDENCY:'终值现值占比超过 70%',CAPITAL_PROXY:'简化资本约束，未核实监管口径',
    SOURCE:'请填写输入依据',BASIS:'请核对报表范围、币种与快照口径'
  };
  function audit(input,r){
    const report=div('lab-stack'),A=root.Reconcile;
    const load=picker('导入手工值','.csv',async file=>{
      report.replaceChildren();
      if(file.size>1000000)throw Error('对账表超过 1 MB');
      const diff=A.compare(input,r,await file.text()),unmatched=diff.filter(row=>row.status!=='一致');
      report.replaceChildren(bar(note('已核对 '+diff.length+' 项 · 一致 '+(diff.length-unmatched.length)+' 项 · 其余 '+unmatched.length+' 项'),
        btn('导出逐项差异',()=>download('differences.csv',A.diffCsv(diff),'text/csv;charset=utf-8'))));
      if(unmatched.length)report.append(table(['期间','报表','项目','手工值','试算值','差额','状态'],
        unmatched.map(row=>[String(row.period),row.block,row.name,row.reference,row.actual,row.gap,row.status])));
    },msg=>report.replaceChildren(warn(msg)));
    return group('独立手工模型对账',
      note('请核实为同一公司与假设。仅在模板 reference 列填写独立模型的结果，比例用小数，另存为 UTF-8 CSV。缺失留空。'),
      bar(btn('下载空白对账表',()=>download('reference.csv',A.template(input,r),'text/csv;charset=utf-8')),load),report);
  }
  function showModel(input,r,reference){
    const {valuation:v,rows}=r,company=input.engineVersion===L.linked,b=input.base;
    const out=div('lab-stack');
    if(!r.ok){
      const code=r.diagnostics[0],d=r.detail;
      out.append(warn([d.year&&d.year+' 年',messages[code]||'请核对字段范围',code,
        d.gap!=null&&'差额 '+fmt(d.gap)+' 元',d.shortfall!=null&&'缺口 '+fmt(d.shortfall)+' 元'].filter(Boolean).join(' · ')));
    }else{
      const cards=company?[['企业价值',v.ev],['股权价值',v.equityValue],['每股价值',v.perShare],
        ['终值占比',v.terminalShare==null?'—':fmt(v.terminalShare*100)+'%']]:
        [['剩余收益法',v.equityValue],['股利折现法',v.ddm],['每股价值',v.perShare]];
      out.append(group('试算结果 · 待核验（元）',
        div('mw-values',cards.map(([label,value])=>el('div',{},el('span',{},label),el('strong',{},typeof value==='string'?value:fmt(value))))),
        warn(r.diagnostics.map(k=>messages[k]).join(' · ')),
        bar(jsonBtn('导出模型输入',input.engineVersion+'.json',input),
          company?btn('导出公式 Excel',()=>download('linked-v1.xlsx',root.ModelBook.build(input),
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')):null)));
    }
    const annual=(label,names)=>{
      const pairs=Object.entries(names);
      out.append(group(label,table(['财年',...pairs.map(x=>x[1])],rows.map(r=>[String(r.year),...pairs.map(([k])=>r[k])]))));
    };
    if(!rows.length)return out;
    if(!company){
      annual('净盈余滚动与分红约束（元）',{profit:'净利润',risk:'资本基数',required:'最低权益',target:'目标分红',dividend:'实际分红',book:'期末权益',residual:'剩余收益'});
      return out;
    }
    annual('利润表（元）',{revenue:'收入',cost:'成本',expenses:'费用',da:'折旧',ebit:'EBIT',interest:'利息',ebt:'税前利润',tax:'税费',profit:'净利润',dividend:'分红'});
    annual('资产负债表（元）',{cash:'现金',receivables:'应收',inventory:'存货',ppe:'固定资产净额',totalAssets:'资产合计',payables:'应付',debt:'有息债务',liabilities:'负债合计',retained:'留存收益',equity:'权益'});
    annual('现金流量表与融资（元）',{cfo:'经营',cfi:'投资',cff:'筹资',draw:'动用授信',remaining:'剩余额度',cash:'期末现金'});
    annual('自由现金流与勾稽差额（元）',{nopat:'NOPAT',capex:'购置',dnwc:'ΔNWC',fcff:'FCFF',pv:'折现',balanceGap:'资产负债差',cashGap:'现金差',equityGap:'权益差'});
    if(reference&&reference.basePeriod===b.fiscalYear&&input.scope===reference.scope){
      out.append(group('与带入时的 annual-v1 对照（元）',note('含本次修改的全部影响。年度按财年匹配。'),
        table(['财年','原 ΔNWC','新 ΔNWC','新减原'],rows.map(r=>{
          const old=reference.rows.find(x=>x.fiscalYear===r.year)?.dnwc;
          return [String(r.year),old,r.dnwc,old==null?null:r.dnwc-old];
        }))));
    }
    if(v){
      const changes=[-100,-50,0,50,100];
      out.append(group('股权价值调整（元）',table(['显性期现值','终值现值','超额现金','非经营资产','债务','租赁','少数股权','优先股','股权价值'],
        [[v.pvExplicit,v.pvTerminal,v.excessCash,b.nonOperating,-b.debt,-b.lease,-b.minority,-b.preferred,v.equityValue]]),
        note('稳定期再投资率 '+fmt(v.reinvestment*100)+'% · 首年稳定 FCFF '+fmt(v.stableFcff)+' 元')),
        group('企业价值敏感性（元）',note('行调整 WACC，列调整永续增速。单位为 bp，超出模型边界的格子留空。'),
          table(['WACC / g',...changes],r.sensitivity.map((row,i)=>[changes[i],...row]))),audit(input,r));
    }
    return out;
  }

  function modelPage(engine,seed){
    const company=engine===L.linked,defs=L.schemas[engine],page=div('lab-stack');
    const label=([name,unit])=>name+'（'+unit+'）';
    function cell(key,d,v,index){
      const percent=d[1]==='%';
      const text=v==null?'':percent?String(Number((v*100).toPrecision(15))):String(v);
      const name=(index==null?'':'第 '+(index+1)+' 年 ')+label(d);
      const node=el('input',{type:'text',inputMode:'decimal',value:text,placeholder:key==='shares'?'可空':'待补','aria-label':name});
      node.read=()=>{
        const s=node.value.trim();
        if(key==='shares'&&!s)return null;
        const x=s===text&&v!=null?v:Number(s)/(percent?100:1);
        if(!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s)||!Number.isFinite(x)||x<d[2]||x>d[3]||
          (['shares','fiscalYear'].includes(key)&&(!/^\d+$/.test(s)||!Number.isSafeInteger(x)))){
          node.focus();throw Error('请补齐或修正 '+name);
        }
        return x;
      };
      return node;
    }
    function setup(data,reference){
      const result=div('lab-stack'),report=msg=>result.replaceChildren(warn(msg));
      const source=el('input',{type:'text',value:data.source,maxLength:300});
      const scope=select({'':'待核对',consolidated:'合并',parent:'母公司'},data.scope||'');
      const horizon=select(Object.fromEntries(Array.from({length:10},(_,i)=>[i+1,i+1+' 年'])),data.years.length);
      const cells=(entries,record,i)=>Object.fromEntries(Object.entries(entries).map(([k,d])=>[k,cell(k,d,record[k],i)]));
      const read=fields=>Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.read()]));
      const base=cells(defs.base,data.base),annual=data.years.map((a,i)=>cells(defs.annual,a,i));
      const box=div('lab-annual');
      let count=annual.length;
      const redraw=()=>box.replaceChildren(table(['假设',...Array.from({length:count},(_,i)=>'第 '+(i+1)+' 年')],
        Object.entries(defs.annual).map(([k,d])=>[label(d),...annual.slice(0,count).map(row=>row[k])])));
      const consent=check(company?'已核对数据来源、人民币口径及期初余额，适用于一般非金融企业':'已核对权益和资本基数口径，仅作简化资本情景试算');
      function invalidate(e){
        if(result.contains(e.target))return;
        result.replaceChildren();
        if(e.target!==consent.firstChild)consent.firstChild.checked=false;
      }
      page.oninput=invalidate;
      horizon.onchange=()=>{
        count=Number(horizon.value);
        while(annual.length<count)annual.push(cells(defs.annual,{},annual.length));
        redraw();
      };
      const copy=btn('复制第一年到后续各年',()=>{
        if(count<=1||!root.confirm('用第一年的全部假设覆盖后续各年？'))return;
        for(const row of annual.slice(1,count))for(const k of Object.keys(row))row[k].value=annual[0][k].value;
        page.dispatchEvent(new Event('input',{bubbles:true}));
      });
      const calculate=btn('计算并核对',()=>{
        try{
          if(!consent.firstChild.checked)throw Error('请先核对并勾选建模口径。');
          const input={...data,source:source.value.trim(),scope:scope.value,base:read(base),years:annual.slice(0,count).map(read)};
          result.replaceChildren(showModel(input,L.run(input),reference));
        }catch(e){report(e.message);}
      },true);
      const reset=blank=>{
        if(!root.confirm('替换当前页的输入？'))return;
        const x=L.example(engine);
        if(blank){x.source='';x.scope='';x.base={};x.years=[{}];}
        setup(x);
      };
      const load=picker('打开模型输入','.json',async file=>{
        if(file.size>100000)throw Error('请输入 100 KB 以内的模型 JSON');
        const x=JSON.parse(await file.text());
        if(x.engineVersion!==engine)throw Error('模型类型不符，请切换页签');
        L.validate(x);
        if(root.confirm('载入文件并替换本页输入？'))setup(x);
      },report);
      page.replaceChildren(group(company?'一般企业 · 三表联动':'金融机构 · 权益与分红',
        note(company?'基期录入期末余额。其他资产与其他负债固定。按期初净额折旧、期初债务计息。授信填 0 即不自动借款。':
          '采用净盈余假设，按最低权益要求限制分红。稳定期资本基数与权益同比增长。未覆盖监管扣减、发行与其他综合收益。'),
        bar(btn('新建空白',()=>reset(true)),btn('载入虚构算例',()=>reset(false)),load),
        reference?warn('已从冻结年度试算带入可用字段。请核实来源、补齐空格，借款代理未作总债务使用。仅作单向复制。'):null,
        grid(field('来源或依据',source),field('报表范围',scope),field('预测期限',horizon))),
        group('基期与估值参数',note('金额单位为元。百分数输入 9 表示 9%。除股数外，零值须明确填写。'),
          grid(Object.entries(base).map(([k,node])=>field(label(defs.base[k]),node)))),
        group('逐年假设',bar(copy,note('增加预测年数后请补齐空白列。')),box,consent,bar(calculate)),result);
      redraw();
    }
    if(seed&&company){
      try{setup(L.fromAnnual(seed.snapshot,seed.result),seed.result);}
      catch{page.append(warn('快照身份或报表口径不一致，请回到工作区核对。'));}
    }else setup(L.example(engine));
    return page;
  }

  function showPanel(recipe){
    const {panel:p,regression:r,error}=P.rebuild(recipe),rows=p.rows;
    const out=div('lab-stack'),stats=Object.entries(p.stats);
    const csv=(label,name,list,keys)=>btn(label,()=>download(name,P.csv(list,keys),'text/csv;charset=utf-8'));
    const downloads=bar(csv('导出长表','panel.csv',rows,P.panelKeys(rows)),
      csv('导出剔除明细','excluded.csv',p.log,['firm','year','version','line','reason']),
      btn('导出复现输入',()=>{
        if(root.confirm('复现输入包含两张表的全部原始列及映射，请仅在可信本机保存。'))download('recipe.json',JSON.stringify(recipe));
      }));
    if(rows.length)downloads.append(btn('导出 Stata 脚本',()=>{
      try{download('replay.do',P.stata(recipe.regression),'text/plain;charset=utf-8');}
      catch(e){downloads.append(warn(e.message));}
    }));
    out.append(group('样本形成 · '+rows.length+' 条观测',downloads,
      note('按版本匹配有效公告 '+p.matched+' / '+p.reportCount+' · 数据截止 '+(p.config.asOf||'最新重述')+' · 金额已换算为元'),
      table(['步骤','观测数','主体数'],p.steps.map(s=>[s.stage,s.rows,s.firms])),
      details('剔除明细（前 100 条）',table(['主体','财年','版本','记录行','原因'],p.log.slice(0,100).map(v=>[v.firm,String(v.year),v.version,v.line,v.reason]))),
      details('入样明细（前 100 条）',table(['主体','证券','市场','财年','版本','公告日','表行','公告行','上期版本'],
        rows.slice(0,100).map(v=>[v.firm,v.security,v.market,String(v.year),v.version,v.date,v.line,v.noticeLine,v.lagVersion])))));
    if(!rows.length)return out;
    out.append(group('变量与描述统计',table(['变量','定义','有效','缺失','均值','标准差','最小','中位','最大'],
      stats.map(([k,s])=>[k,p.dictionary[k],s.n,s.missing,s.mean,s.sd,s.min,s.median,s.max])),
      details('两两相关性',table(['变量一','变量二','共同观测','相关系数'],p.correlations.map(c=>[c.x,c.y,c.n,c.corr])))));
    const peerView=div('lab-stack'),firm=el('input',{type:'text',value:rows[0].firm}),
      year=el('input',{type:'text',value:String(rows[0].year)});
    const compare=()=>{
      try{
        const results=P.peers(rows,firm.value.trim(),Number(year.value));
        peerView.replaceChildren(table(['变量','本公司','同业数','同业中位数','同业主体（前 10 家）'],
          results.map(r=>[r.variable,r.value,r.n,r.median,r.members.slice(0,10).join('、')])));
      }catch(e){peerView.replaceChildren(warn(e.message));}
    };
    firm.oninput=year.oninput=()=>peerView.replaceChildren();
    out.append(group('同业对照',note('使用入样公司缩尾前指标。同年度、同市场、同行业，排除本公司。有效同业不足 3 家时中位数留空。'),
      bar(field('对照主体 ID',firm),field('对照财年',year),btn('比较同业',compare)),peerView));
    compare();
    if(!r){out.append(warn('样本保留，回归未完成。'+error));return out;}
    const effects={both:'公司与年度',firm:'公司',year:'年度',none:'无'};
    out.append(group('回归结果 · OLS',note(r.y+' ~ '+r.xs.join(' + ')+' · 固定效应 '+effects[r.effect]+' · 按'+effects[r.cluster]+'聚类'),
      note('观测 '+r.n+' · 聚类 '+r.groups+' · 秩 '+r.rank+' · 残差自由度 '+r.df+' · R² '+fmt(r.r2)),
      table(['变量','系数','聚类标准误'],r.terms.map(t=>[t.name,t.b,t.se])),
      note('固定效应虚拟变量系数省略。小样本或聚类较少时需谨慎解释，相关关系不代表因果。'),
      details('回归另剔除 '+r.excluded.length+' 条（前 100 条）',table(['主体','财年','缺失变量'],
        r.excluded.slice(0,100).map(e=>[e.firm,String(e.year),e.missing.join('、')])))));
    return out;
  }
  async function inputTable(file){
    if(file.size>8000000)throw Error('请使用不超过 8 MB 的文件');
    const buffer=await file.arrayBuffer();
    if(!/\.xlsx$/i.test(file.name))return P.matrix(new TextDecoder('utf-8',{fatal:true}).decode(buffer));
    const book=await root.ImpXlsx.parse(buffer,{research:true});
    if(book.sheets.length!==1)throw Error('请仅保留一个可见工作表');
    return book.sheets[0].table.matrix;
  }
  function panelPage(){
    const page=div('lab-stack'),tables={},names={},maps={},titles={reports:'财务年报',notices:'披露日期'};
    const mapping=div('lab-stack'),result=div('lab-stack'),message=div('lab-stack');
    const consent=check('两表来自同一批实际年报或配套虚构样例，均为自然年末、合并口径、人民币，已核对字段映射');
    const date=el('input',{type:'date',value:P.options.asOf}),latest=check('使用全部最新重述'),
      unit=select({'元':'元','万元':'万元','亿元':'亿元'},'元'),industry=el('input',{placeholder:'不限'}),
      st=check('排除 ST',true),listed=check('仅上市',true),winsor=select({0:'不缩尾',0.01:'双侧各 1%',0.05:'双侧各 5%'},0);
    const variables=Object.keys(P.dictionary),vars=Object.fromEntries(variables.map(k=>[k,k]));
    const y=select(vars,'roa'),xs=Object.fromEntries(variables.map(k=>[k,check(k,['leverage','turnover'].includes(k))]));
    const effect=select({both:'公司与年度',firm:'公司',year:'年度',none:'无'},'both'),cluster=select({firm:'公司',year:'年度'},'firm');
    latest.firstChild.onchange=()=>{date.disabled=latest.firstChild.checked;};
    let sample=false,loading=false;
    const report=t=>message.replaceChildren(warn(t));
    const invalidate=()=>{result.replaceChildren();message.replaceChildren();};
    const update=()=>{invalidate();consent.firstChild.checked=false;};
    const readMaps=()=>Object.fromEntries(Object.keys(maps).map(t=>[t,Object.fromEntries(Object.entries(maps[t]).map(([k,node])=>[k,node.value]))]));
    function refresh(saved=readMaps()){
      update();mapping.replaceChildren();
      for(const [t,title] of Object.entries(titles)){
        const rows=tables[t];
        if(!rows){delete maps[t];mapping.append(note(title+' · 待导入'));continue;}
        const header=rows[0];
        const cols=Object.fromEntries(header.map(v=>[v,v]));
        maps[t]={};
        const fields=P.fields[t].map(k=>{
          const target=saved[t]?.[k]??(header.includes(k)?k:P.labels[k]);
          const control=select({'':'选择列',...cols},header.includes(target)?target:'');
          maps[t][k]=control;
          return field(P.labels[k]+' · '+k,control);
        });
        const section=details(title+' · '+names[t]+' · '+(rows.length-1)+' 条',grid(fields));
        section.open=Object.values(maps[t]).some(n=>!n.value);
        mapping.append(section);
      }
    }
    function clear(){
      for(const t of Object.keys(titles)){delete tables[t];delete names[t];}
      sample=false;refresh({});
    }
    function example(){
      if(loading||(!sample&&Object.keys(tables).length&&!root.confirm('要用虚构算例替换当前两表吗？')))return;
      clear();sample=true;
      for(const [t,text] of Object.entries(P.example())){tables[t]=P.matrix(text);names[t]='虚构样例';}
      unit.value='元';date.value=P.options.asOf;date.disabled=false;latest.firstChild.checked=false;refresh({});
    }
    async function load(t,file){
      if(loading)throw Error('请等待上一个文件读取完成');
      loading=true;
      try{
        if(sample)clear();
        delete tables[t];refresh();
        const rows=await inputTable(file),header=rows?.[0];
        if(!header?.length||rows.length<2||header.some(h=>!h)||new Set(header).size!==header.length)throw Error('请检查表头、重复列及数据行');
        tables[t]=rows;names[t]=file.name;refresh();
      }finally{loading=false;}
    }
    const upload=t=>picker('导入'+titles[t],'.csv,.tsv,.xlsx',file=>load(t,file),report);
    const applyMap=picker('载入映射','.json',async file=>{
      if(file.size>100000||!tables.reports||!tables.notices)throw Error('请先导入两表并选择正确的映射文件');
      const x=JSON.parse(await file.text());
      if(x.version!=='mapping-v1')throw Error('映射版本不支持');
      for(const key of Object.keys(titles))P.mapTable(tables[key],key,x.mapping[key]);
      refresh(x.mapping);
    },report);
    const saveMap=btn('保存映射',()=>{
      try{
        const mapping=readMaps();
        for(const key of Object.keys(titles))P.mapTable(tables[key],key,mapping[key]);
        download('mapping.json',JSON.stringify({version:'mapping-v1',mapping},null,2));
      }catch(e){report(e.message);}
    });
    const build=btn('构建样本与回归',()=>{
      invalidate();
      try{
        if(loading||!tables.reports||!tables.notices)throw Error('请先完成两表导入');
        if(!latest.firstChild.checked&&!date.value)throw Error('请选择截止日或明确使用最新重述');
        const config={asOf:latest.firstChild.checked?'':date.value,unit:unit.value,industry:industry.value.trim(),
          listedOnly:listed.firstChild.checked,excludeST:st.firstChild.checked,winsor:Number(winsor.value)};
        const regression={y:y.value,xs:variables.filter(k=>xs[k].firstChild.checked),effect:effect.value,cluster:cluster.value};
        result.append(showPanel({version:'panel-v1',...tables,mapping:readMaps(),confirmedAnnualCNY:consent.firstChild.checked,config,regression}));
      }catch(e){report(e.message);}
    },true);
    const inputs=div('lab-stack',group('1 · 按主体、财年及版本合并',
      note('选用配套样例，或分别导入 UTF-8 CSV、TSV、无公式 XLSX。证券代码须为文本，日期用 YYYY-MM-DD，上市与 ST 用 0 或 1。'),
      bar(upload('reports'),upload('notices'),btn('载入两张样例表',example),btn('清空表格',()=>{if(!loading&&root.confirm('清空本页两表？'))clear();})),
      mapping,bar(saveMap,applyMap,...Object.entries(P.example()).map(([t,s])=>btn('下载'+titles[t]+'样例',()=>download(t+'.csv',s,'text/csv;charset=utf-8'))))),
      group('2 · 确定观察时点与样本',
        grid(field('公告截止日',date),field('原始金额单位',unit),field('行业代码',industry),field('变量缩尾',winsor)),
        bar(latest,listed,st),note('先按可见版本计算连续年度滞后，再筛选当期公司。缩尾在筛选后的全样本上逐变量执行。')),
      group('3 · 指定回归',
        grid(field('因变量',y),field('固定效应',effect),field('聚类层级',cluster)),bar(note('解释变量'),...Object.values(xs)),
        consent,bar(build)));
    inputs.oninput=e=>{invalidate();if(mapping.contains(e.target)||e.target===unit)consent.firstChild.checked=false;};
    page.append(inputs,message,result);refresh();
    return page;
  }
  function open(seed){
    if(root.Demo?.enabled()||document.querySelector('.lab-dialog'))return;
    const dialog=el('dialog',{className:'lab-dialog','aria-label':'建模与研究预览'});
    let dirty=false;
    const close=()=>{
      if(dirty&&!root.confirm('关闭后将清除本次预览的输入和结果，确认已导出所需文件？'))return;
      dialog.close();dialog.remove();
    };
    const tabs=bar(),body=div('mw-workspace'),pages=new Map();
    const factories=[()=>modelPage(L.linked,seed),()=>modelPage(L.capital),panelPage];
    const buttons=['三表联动','金融机构','公司面板'].map((name,i)=>btn(name,()=>show(i)));
    function show(i){
      if(!pages.has(i))pages.set(i,factories[i]());
      body.replaceChildren(pages.get(i));body.scrollTop=0;
      buttons.forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)));
    }
    tabs.append(...buttons);
    dialog.append(div('lab-head',div('mw-head',el('h2',{},'建模与研究 · 预览'),el('button',{type:'button',className:'dismiss-x','aria-label':'关闭预览',onclick:close},'×')),tabs,
      note('在浏览器内计算，不调用 AI。输入仅本次保留，关闭前请导出。结果均待核验。')),body);
    dialog.oncancel=e=>{e.preventDefault();close();};
    dialog.addEventListener('input',()=>{dirty=true;});
    document.body.append(dialog);show(0);dialog.showModal();
  }
  root.Lab=Object.freeze({open});
  document.getElementById('labOpen')?.addEventListener('click',()=>open());
})(globalThis);
