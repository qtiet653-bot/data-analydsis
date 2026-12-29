/* Dependency-free OOXML export. Fixed sheets and formula templates only.
   No imported strings become formulas, macros, external links or filenames. */
(function(root){
  'use strict';
  const L=typeof module==='object'?require('./linked'):root.Linked;
  const enc=new TextEncoder();
  function bytes(n,...pairs){
    const b=new Uint8Array(n),v=new DataView(b.buffer);
    for(const [offset,value,wide] of pairs)wide?v.setUint32(offset,value,true):v.setUint16(offset,value,true);
    return b;
  }
  function crc32(data){
    let c=0xffffffff;
    for(const b of data){
      c^=b;
      for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);
    }
    return (c^0xffffffff)>>>0;
  }
  function zip(files){
    const body=[],directory=[];
    let pos=0,size=0;
    for(const [key,text] of Object.entries(files)){
      const name=enc.encode(key),data=enc.encode(text),n=data.length;
      const info=bytes(26,[0,20],[8,33],[10,crc32(data),1],[14,n,1],[18,n,1],[22,name.length]);
      body.push(bytes(4,[0,0x04034b50,1]),info,name,data);
      directory.push(bytes(6,[0,0x02014b50,1],[4,20]),info,bytes(14,[10,pos,1]),name);
      pos+=30+name.length+n;size+=46+name.length;
    }
    const count=Object.keys(files).length;
    const end=bytes(22,[0,0x06054b50,1],[8,count],[10,count],[12,size,1],[16,pos,1]);
    const result=new Uint8Array(pos+size+22);
    let at=0;
    for(const chunk of [...body,...directory,end]){result.set(chunk,at);at+=chunk.length;}
    return result;
  }
  const xml=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const col=i=>String.fromCharCode(65+i);
  const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const f=formula=>({formula});
  function sheet(rows){
    const body=rows.map((row,i)=>'<row r="'+(i+1)+'">'+row.map((v,j)=>{
      const ref=' r="'+col(j)+(i+1)+'"';
      if(v===null)return '';
      if(typeof v==='number')return '<c'+ref+'><v>'+v+'</v></c>';
      if(typeof v==='string')return '<c'+ref+' t="inlineStr"><is><t>'+xml(v)+'</t></is></c>';
      return '<c'+ref+'><f>'+xml(v.formula)+'</f></c>';
    }).join('')+'</row>').join('');
    return '<worksheet xmlns="'+ns+'"><sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" state="frozen"/></sheetView></sheetViews>'+
      '<cols><col min="1" max="1" width="34" customWidth="1"/><col min="2" max="12" width="22" customWidth="1"/></cols><sheetData>'+body+'</sheetData></worksheet>';
  }
  function pack(sheets){
    const pkg='http://schemas.openxmlformats.org/package/2006',keys=Object.keys(sheets);
    const rels=items=>'<Relationships xmlns="'+pkg+'/relationships">'+items.map(([type,target],i)=>
      '<Relationship Id="rId'+(i+1)+'" Type="'+rel+'/'+type+'" Target="'+target+'"/>').join('')+'</Relationships>';
    const files={
      '[Content_Types].xml':'<Types xmlns="'+pkg+'/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
        '<Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+
        keys.map((k,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('')+'</Types>',
      '_rels/.rels':rels([['officeDocument','xl/workbook.xml']]),
      'xl/workbook.xml':'<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets>'+keys.map((key,i)=>
        '<sheet name="'+key+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+
        '</sheets><calcPr calcId="0" calcMode="auto" fullCalcOnLoad="1"/></workbook>',
      'xl/_rels/workbook.xml.rels':rels(keys.map((_,i)=>['worksheet','worksheets/sheet'+(i+1)+'.xml']))
    };
    keys.forEach((key,i)=>{files['xl/worksheets/sheet'+(i+1)+'.xml']=sheet(sheets[key]);});
    return zip(files);
  }
  function build(input){
    if(input.engineVersion!==L.linked||!L.run(input).ok)throw Error('仅可导出通过勾稽的三表试算');
    const {base:b,years}=input,defs=L.schemas[L.linked];
    const keys=Object.keys(defs.base),annual=Object.keys(defs.annual);
    const ref=k=>"'基期'!$B$"+(keys.indexOf(k)+2);
    const raw=[['基期 · 试算待核','数值（比例用小数）','单位'],
      ...keys.map(k=>[defs.base[k][0],b[k],defs.base[k][1]==='%'?'小数':defs.base[k][1]]),
      ['输入依据',input.source],['范围',input.scope],['币种',input.currency],['引擎',L.linked],
      ['修改后须回网页重新校验。公式簿供对账，不能用于正式结论。']];
    const mapping=[['键名','项目','来源位置'],...keys.map((k,i)=>[k,defs.base[k][0],'基期 B'+(i+2)]),
      ...annual.map((k,i)=>[k,defs.annual[k][0],'假设 第'+(i+2)+'行']),
      ['应收按收入计，存货与应付按成本计，全年 365 天。'],
      ['折旧、利息按期初计。处置无损益，亏损不确认税益。'],
      ['授信累计使用，不循环。其他资产、负债及受限现金不变。']];
    const header=['项目（元或小数）',...years.map((_,i)=>f(ref('fiscalYear')+'+'+(i+1)))];
    const assumptions=[header,...annual.map(k=>[defs.annual[k][0],...years.map(y=>y[k])])];
    const pnl=[header],bs=[header],cf=[header],checks=[header];
    // Each definition is a worksheet row across all forecast years.
    const fill=(table,fn)=>{
      years.forEach((_,i)=>{
        const column=col(i+1);
        const cell=(name,row)=>"'"+name+"'!"+column+row;
        const prior=(name,row,initial)=>i?"'"+name+"'!"+col(i)+row:initial;
        const prev=(row,k)=>prior('资产负债',row,ref(k));
        const arr=fn(n=>cell('利润',n),n=>cell('资产负债',n),n=>cell('现金流',n),
          k=>cell('假设',annual.indexOf(k)+2),prev,prior,i);
        arr.forEach(([name,formula],j)=>{
          if(!i)table.push([name]);
          table[j+1].push(f(formula));
        });
      });
    };
    fill(pnl,(p,s,c,a,prev,prior)=>[
      ['收入',prior('利润',2,ref('revenue'))+'*(1+'+a('growth')+')'],
      ['成本',p(2)+'*'+a('costRate')],['费用',p(2)+'*'+a('expenseRate')],
      ['折旧',prev(5,'ppe')+'*'+a('depreciation')],['EBIT',p(2)+'-'+p(3)+'-'+p(4)+'-'+p(5)],
      ['利息',prev(9,'debt')+'*'+a('interestRate')],['税前利润',p(6)+'-'+p(7)],
      ['所得税','MAX(0,'+p(8)+')*'+a('tax')],['净利润',p(8)+'-'+p(9)],
      ['股利','MAX(0,'+p(10)+')*'+a('payout')],['NOPAT',p(6)+'-MAX(0,'+p(6)+')*'+a('tax')]
    ]);
    fill(bs,(p,s,c,a,prev)=>[
      ['现金',prev(2,'cash')+'+'+c(5)+'+'+c(6)+'+'+c(9)],
      ['应收',p(2)+'*'+a('dso')+'/365'],['存货',p(3)+'*'+a('dio')+'/365'],
      ['固定资产净额',prev(5,'ppe')+'+'+c(2)+'-'+p(5)+'-'+a('disposal')],
      ['资产合计',s(2)+'+'+s(3)+'+'+s(4)+'+'+s(5)+'+'+ref('otherAssets')],
      ['应付',p(3)+'*'+a('dpo')+'/365'],['经营净营运资本',s(3)+'+'+s(4)+'-'+s(7)],
      ['有息债务',prev(9,'debt')+'+'+a('borrow')+'-'+a('repay')+'+'+c(8)],
      ['负债合计',s(7)+'+'+s(9)+'+'+ref('otherLiabilities')],
      ['留存收益',prev(11,'retained')+'+'+p(10)+'-'+p(11)],
      ['权益合计',ref('equity')+'-'+ref('retained')+'+'+s(11)]
    ]);
    fill(cf,(p,s,c,a,prev,prior,i)=>[
      ['购置',p(2)+'*'+a('capexRate')],
      ['ΔNWC',s(8)+'-('+prev(3,'receivables')+'+'+prev(4,'inventory')+'-'+prev(7,'payables')+')'],
      ['提款前现金',prev(2,'cash')+'+'+c(5)+'+'+c(6)+'+'+a('borrow')+'-'+a('repay')+'-'+p(11)],
      ['经营现金流',p(10)+'+'+p(5)+'-'+c(3)],['投资现金流',a('disposal')+'-'+c(2)],
      ['剩余额度',prior('现金流',7,ref('credit'))+'-'+c(8)],
      ['补融资','MIN('+prior('现金流',7,ref('credit'))+',MAX(0,'+ref('restricted')+'+'+ref('minCash')+'-'+c(4)+'))'],
      ['融资现金流',a('borrow')+'-'+a('repay')+'-'+p(11)+'+'+c(8)],
      ['FCFF',p(12)+'+'+p(5)+'+'+c(6)+'-'+c(3)],['折现值',c(10)+'/(1+'+ref('wacc')+')^'+(i+1)]
    ]);
    fill(checks,(p,s,c,a,prev)=>[
      ['资产负债差',s(6)+'-'+s(10)+'-'+s(12)],
      ['现金差（直接法）',s(2)+'-'+prev(2,'cash')+'-('+p(2)+'+'+prev(3,'receivables')+'-'+s(3)+'-'+p(3)+'-'+s(4)+'+'+prev(4,'inventory')+'-'+prev(7,'payables')+'+'+s(7)+'-'+p(4)+'-'+p(7)+'-'+p(9)+'+'+c(6)+'+'+c(9)+')'],
      ['权益差',s(12)+'-'+prev(12,'equity')+'-'+p(10)+'+'+p(11)],
      ['资金缺口','MAX(0,'+ref('minCash')+'+'+ref('restricted')+'-'+s(2)+')'],
      ['超额处置或还债','MAX(0,'+a('disposal')+'+'+p(5)+'-'+prev(5,'ppe')+','+a('repay')+'-'+prev(9,'debt')+')']
    ]);
    const last=col(years.length),g=ref('g'),w=ref('wacc');
    const area="'校验'!B2:"+last+"6";
    const valuation=[['估值 · 试算待核','元或小数'],
      ['稳定期 NOPAT',f("'利润'!"+last+'12*(1+'+g+')')],['再投资率',f(g+'/'+ref('roic'))],
      ['稳定期 FCFF',f('B2*(1-B3)')],['终值现值',f('B4/('+w+'-'+g+')/(1+'+w+')^'+years.length)],
      ['显性期现金流现值',f("SUM('现金流'!B11:"+last+'11)')],
      ['企业价值',f('IF(B11=1,B5+B6,NA())')],
      ['超额现金',f('MAX(0,'+ref('cash')+'-'+ref('restricted')+'-'+ref('minCash')+')')],
      ['普通股价值',f('B7+B8+'+ref('nonOperating')+'-'+ref('debt')+'-'+ref('lease')+'-'+ref('minority')+'-'+ref('preferred'))],
      ['每股价值',f('IF('+ref('shares')+'>0,B9/'+ref('shares')+',"")')],
      ['基础检查（1 通过）',f('IF(AND(MAX('+area+')<=0.005,MIN('+area+')>=-0.005,'+w+'>'+g+','+g+'>=0,B2>0,B3<1,'+ref('roic')+'>'+g+",'现金流'!"+last+'10>0),1,0)')]];
    return pack({'基期':raw,'映射':mapping,'假设':assumptions,'利润':pnl,'资产负债':bs,'现金流':cf,'估值':valuation,'校验':checks});
  }
  const api=Object.freeze({build});
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.ModelBook=api;
})(globalThis);
