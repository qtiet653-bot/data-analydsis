// PR8. All assistant state is transient and separate from revision/backup records.
(function(root){
  'use strict';
  const A=root.FinAssistant,G=root.InsightGateway;
  const messages={
    LOCAL_ONLY:'敏感项目只可使用本机规则或本地模型。',CLOUD_AUTH:'DeepSeek 认证失败，请在服务端核对密钥。',
    CLOUD_FORMAT:'请求格式不兼容。请检查服务端适配器。',CLOUD_BALANCE:'DeepSeek 余额不足。',CLOUD_RATE:'DeepSeek 限流，请稍后重新预览。',
    CLOUD_MODEL:'模型不可用，请检查启动配置。',CLOUD_ID:'返回的模型与预览不一致，已暂停，请核账。',
    BUDGET_LIMIT:'今日余额低于单次预留上限。未外发，请改用本机规则。',REQUOTE:'日期或报价已变化，请重新预览。',
    REVIEW_REQUIRED:'存在未结算请求，请先核对账单。',USAGE_UNKNOWN:'用量不完整，已暂停云端调用，请先核账。',
    LEDGER:'本机预算账本不可用，已停止调用。',CLOUD_SETUP:'请检查云端设置并确认项目不含敏感数据。',
    AI_DISABLED:'未启用 Ollama。仍可使用本机规则。', SESSION:'请用服务启动时的一次性链接打开工作区。会话过期请重启本机服务。',
    MODEL_MISSING:'未找到指定模型，请核对 ollama list 的本地名称和标签。',
    MODEL_NOT_LOCAL:'无法确认是本地模型，已阻止推理。',MODEL_CAPABILITY:'该模型不支持文本生成。',
    OLLAMA_RESPONSE:'本机模型服务响应异常，请检查 Ollama 版本。',GATEWAY_UNAVAILABLE:'请用本机网关的一次性链接进入。',
    MODEL_CHANGED:'模型版本已变化，请重新检查。',PLAN_MISMATCH:'模型调整与原句不一致，已丢弃。请使用规则或手填。',
    OLLAMA_UNAVAILABLE:'无法连接本机 Ollama，仍可使用规则。',INVALID_UPSTREAM:'模型输出未通过校验，请改用规则或手填。',
    OUTPUT_TRUNCATED:'模型达到生成上限，输出已丢弃。可切换到本机规则或手填。',
    TIMEOUT:'模型响应超时。云端请求请先核账。',EXPIRED:'授权已过期，请重新预览。',TICKET:'授权已失效，请重新预览。',
    BUSY:'已有任务在运行，请稍后重试。',STALE_CONTEXT:'输入已变化，请重新预览。',CHECK_MODEL:'请先检查本地模型。'
  };
  async function digest(data){
    const bytes=new TextEncoder().encode(root.FinSnapshot.canonical(data));
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  }
  function mount(s,ui){
    const {H,button,note,table,pct,parseDraft,apply,valid}=ui;
    const box=H('details',{class:'mw-panel fa-box'});
    const title=H('summary'),out=H('div',{class:'fa-output',role:'status'});
    const mode=H('select',{'aria-label':'助手模式'},[
      H('option',{value:'rules',text:'本机规则'}),H('option',{value:'ollama',text:'本地 Ollama'})]);
    const allowed=G.cloud&&!s.localOnly;
    if(allowed)mode.append(H('option',{value:'deepseek',text:'云端 DeepSeek'}));
    if(G.cloud)mode.querySelector?.('option[value="ollama"]')?.remove();
    mode.value=allowed&&s.assistantMode==='deepseek'?'deepseek':
      (!G.cloud&&s.assistantMode==='ollama'?'ollama':'rules');
    const question=H('input',{type:'text','aria-label':'情景调整问题',maxlength:'500',autocomplete:'off',
      value:s.question||'',placeholder:'营收增速降 2 个百分点，EBIT 利润率降 100 bp'});
    const actions=H('div',{class:'mw-actions'}),evidence=H('div',{class:'mw-actions'});
    const status=H('span',{class:'mw-note'});
    let generation=0,disposed=false,model=null;
    const active=n=>!disposed&&n===generation&&box.isConnected;
    const local=()=>mode.value==='ollama';
    const cloud=()=>allowed&&mode.value==='deepseek';
    const yuan=v=>'¥'+(v/1e9).toFixed(9).replace(/0+$/,'').replace(/\.$/,'');
    const settings=H('section',{class:'fa-cloud','aria-label':'云端设置'});
    const config=H('div'),consent=H('input',{type:'checkbox',autocomplete:'off'});
    const receipt=H('p',{class:'mw-note',role:'status'});
    function report(info){
      const b=info.budget;
      config.replaceChildren(H('strong',{text:'DeepSeek · '+info.modelAlias}),
        note('服务端配置 · '+info.endpoint+' · 人民币高峰价估算'),
        note(b.date+' 日限额 '+yuan(b.capNano)+' · 已记账 '+yuan(b.spentNano)+' · 待结 '+yuan(b.heldNano)+' · 已知用量 '+b.tokens+' tokens'),
        note('每百万 tokens 命中 / 未命中 / 输出（元） '+[info.rates.hit,info.rates.miss,info.rates.out].map(x=>x/1000).join(' / ')));
      if(b.pendingId)config.append(H('p',{class:'mw-warn',text:'待结请求 '+b.pendingId+'。若已中断请核账，勿重复发送。'}));
    }
    async function updateBudget(n){
      try{
        const info=(await G.providers()).providers.find(p=>p.providerId==='deepseek');
        if(active(n)&&cloud()&&info){model=info;report(info);}
      }catch{if(active(n))config.replaceChildren(note('无法读取账本，请检查网关会话。'));}
    }
    const action=(name,fn)=>button(name,()=>perform(fn),false,true);
    function reset(){
      generation++;G.invalidate();out.replaceChildren();
      if(!disposed)refresh();
    }
    function refresh(){
      title.textContent='金融助手 · '+(cloud()?'云端 DeepSeek · 逐次授权':(local()?'本地 Ollama':'本机规则')+' · 云端关闭');
      settings.hidden=!cloud();
      if(cloud())consent.checked=false;
      status.textContent=cloud()?(model?'逐次授权 · 发送后可能计费':'先读取本机配置，不联网'):local()?(model?model.modelAlias+' · '+model.version+' · '+model.digest.slice(0,12):'请先检查模型'):'无需模型，问题留在页面内';
      check.hidden=!local()&&!cloud();
      if(allowed)check.textContent=cloud()?'查看云端配置与预算':'检查本地模型';
      actions.replaceChildren(action(cloud()?'预览外发问题':local()?'预览本机请求':'生成调整预览',n=>start(n)));
      evidence.replaceChildren();
      if(!valid())return;
      const run=s.bundle.run,items=A.facts(run);
      if(items.length){
        const pick=H('select',{'aria-label':'解释依据'},items.map((item,i)=>H('option',{value:String(i),text:item.label})));
        pick.addEventListener('change',()=>{const v=pick.value;reset();evidence.querySelector('select').value=v;});
        evidence.append(pick,action(cloud()?'预览外发解释':local()?'预览解释请求':'解释变化',n=>start(n,items[Number(pick.value)])));
      }else evidence.append(note('未匹配现金流抵消或每股价值下降，请查看逐年明细。'));
      if(run.result.tvShare>.7)evidence.append(note('终值现值占企业价值超过 70%，请核对长期增长与折现假设。'));
    }
    if(allowed)settings.append(config,H('label',{class:'fa-consent'},[consent,H('span',{text:'本项目不含敏感信息，允许准备本次预览。确认发送之前可改写问题。'})]),receipt);
    function cancel(){reset();out.append(note(cloud()?'已取消。已发送的请求可能产生费用，请刷新预算。':'已取消。'));}
    async function perform(fn){
      const n=++generation;
      out.replaceChildren(note('处理中…'),button('取消请求',cancel));
      try{await fn(n);}catch(e){
        if(active(n)){
          G.invalidate();
          if(cloud())void updateBudget(n);
          out.replaceChildren(H('p',{class:'mw-warn',text:messages[e.code||e.message]||e.message||'请改用手动建模。'}));
        }
      }
    }
    const check=button('检查本地模型',()=>{model=null;reset();return perform(async n=>{
      if(cloud()){
        const info=(await G.providers()).providers.find(p=>p.providerId==='deepseek');
        if(!info)throw Error('CLOUD_SETUP');
        if(active(n)){model=info;refresh();report(info);out.replaceChildren(note('配置来自本机。未发送请求，密钥有效性在首次授权调用时验证。'));}
        return;
      }
      const info=await G.checkOllama();
      if(active(n)){model=info;refresh();out.replaceChildren(note('已核对本地安装记录。请确认 Ollama 已关闭云功能。'));}
    });});
    async function fresh(n){
      if(!active(n))return false;
      if(s.token!==null||(cloud()&&root.Store?.getDataset)){
        const current=await root.Store.getDataset(s.id);
        if(cloud()&&(current?.localOnly||current?.sensitive))throw Error('LOCAL_ONLY');
        if(!current||root.Store.token(current)!==s.token)throw Error('项目版本已变化，请重载后再试。');
      }
      return active(n);
    }
    async function start(n,item){
      await G.invalidate();
      if(!active(n))return;
      if(!s.draft.confirmed||s.busy||s.readOnly||s.conflict||s.old)throw Error('请先确认当前有效的冻结基准。');
      if(cloud()){
        if(!consent.checked||model?.providerId!=='deepseek'||s.localOnly)throw Error('CLOUD_SETUP');
        consent.checked=false;receipt.textContent='';
      }
      if(local()&&!model)throw Error('CHECK_MODEL');
      const text=question.value,plan=item?null:A.parse(text);
      const {opts,shocks}=parseDraft(s.draft);
      const prepared=root.Fin.annualInput({...s.snapshot.input,marketMeta:s.snapshot.sourceRef.marketMeta},opts);
      if(!prepared.ok)throw Error('请先核对逐年假设、资本成本和基期数据。');
      const display=(candidate,template)=>{
        out.replaceChildren();
        if(item){
          const current=valid()&&A.facts(s.bundle.run).find(x=>x.label===item.label);
          if(!current||JSON.stringify(current.facts)!==JSON.stringify(item.facts))throw Error('STALE_CONTEXT');
          out.append(note(A.explain(current,template)),note('依据为当前试算的联合情景与编辑零冲击路径，按未舍入值计算。'),
            button('查看公式与依据',()=>{const el=box.parentElement.querySelector('[data-mw-result] details');if(el){el.open=true;el.scrollIntoView({block:'center'});}}));
          return;
        }
        if(!A.matches(candidate,plan))throw Error('PLAN_MISMATCH');
        const {growthBp:g,marginBp:m}=plan.args;
        const {base,years}=prepared.input;
        const rows=years.map((y,i)=>{
          const next=y.growth+g/10000;
          if(next<=-1)throw Error('调整后营收增速不大于 −100%，请修改幅度。');
          return [base.fiscalYear+i+1,pct(y.growth+shocks.growthBp/10000),pct(next),
            pct(y.ebitMargin+shocks.marginBp/10000),pct(y.ebitMargin+m/10000)];
        });
        out.append(note('全预测期替换现有冲击，不累加。营收增速 '+g+' bp，EBIT 利润率 '+m+' bp。未提及项设为 0。'),
          table(['财年','当前增速','调整后增速','当前 EBIT 率','调整后 EBIT 率'],rows),
          H('div',{class:'mw-actions'},[action('确认调整并试算',async k=>{if(await fresh(k))apply(plan.args);}),button('丢弃候选',cancel)]));
      };
      if(!local()&&!cloud()){if(await fresh(n))display(plan,item?.template);return;}
      const contextDigest=await digest({id:s.id,snapshotId:s.snapshot.snapshotId,revision:s.token,opts,shocks,model:cloud()?model.modelAlias:model.digest,
        task:item?.label||'plan',input:item?.facts||text});
      if(!await fresh(n))return;
      const preview=await G.preview({providerId:cloud()?'deepseek':'ollama',...(cloud()?{nonSensitive:true}:{}),contextDigest,...(item?
        {task:'explain',facts:item.facts,sameBasis:true}:{task:'plan',question:text})});
      if(!active(n))return;
      if(cloud()&&(preview.modelAlias!==model.modelAlias||preview.providerId!=='deepseek'||preview.endpoint!==model.endpoint))throw Error('MODEL_CHANGED');
      if(preview.digest!==model.digest||preview.contextDigest!==contextDigest)throw Error('MODEL_CHANGED');
      const notice=cloud()?H('div',{class:'fa-cloud-preview'},[
        H('strong',{text:'将发送至 '+preview.endpoint+' · '+preview.modelAlias}),
        note('单次预留上限 '+yuan(preview.quote.limitNano)+' · 今日可用 '+yuan(preview.quote.remainingNano)+' · 60 秒内有效'),
        note('按完整上下文预留，按返回用量和高峰单价估算。最终金额以平台账单为准。'),
        note(item?'仅发送归一化差额，比例仍可能敏感，请逐项核对。':'下方为完整请求正文。检查数字和文字，修改后须重新预览。')
      ]):note('请核对下方正文，避免包含敏感内容。仅发送到本机 '+preview.modelAlias+' · 60 秒内单次有效 · 云端费用 0 元');
      out.replaceChildren(notice,
        H('pre',{class:'mw-json',text:preview.body}),
        H('div',{class:'mw-actions'},[action(cloud()?'确认外发并计费':'确认调用本地模型',async k=>{
          if(!await fresh(k))return;
          const reply=await G.confirm(preview.requestId,contextDigest);
          if(!await fresh(k))return;
          if(cloud()){
            if(reply.model!==model.modelAlias||!reply.receipt)throw Error('CLOUD_ID');
            const {usage,budget}=reply.receipt;
            report({...model,budget});
            receipt.textContent='本次输入 '+usage.input+'（命中 '+usage.cached+'） · 输出 '+usage.output+' · 估算 '+yuan(usage.costNano);
          }
          if(reply.digest!==model.digest)throw Error('MODEL_CHANGED');
          display(reply.candidate,reply.template);
        }),button('取消发送',cancel)]));
    }
    consent.addEventListener('change',()=>{
      const checked=consent.checked;
      reset();consent.checked=checked;
    });
    question.addEventListener('input',()=>{s.question=question.value;reset();});
    mode.addEventListener('change',()=>{s.assistantMode=mode.value;model=null;config.replaceChildren();receipt.textContent='';reset();});
    box.append(title,H('div',{class:'fa-inner'},[
      H('div',{class:'mw-actions'},[mode,check,status]),settings,H('div',{class:'mw-fields'},[question,actions]),evidence,out]));
    box.open=!!s.assistantOpen;
    box.addEventListener('toggle',()=>{if(disposed)return;s.assistantOpen=box.open;if(!box.open)reset();});
    refresh();
    return {box,reset,dispose(){disposed=true;reset();}};
  }
  root.AssistantUI={mount};
})(globalThis);
