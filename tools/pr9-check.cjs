'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,dummy}=require('./pr9-fixture.cjs');
const {createServer}=require('../server');
const {createDeepSeek,send}=require('../server/providers/deepseek');
const {amount,openLedger,accounting,prices}=require('../server/budget');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
async function setup(t,opt){
  const f=await fixture(opt);t.after(f.close);await f.login();return f;
}
function temp(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'insight-pr9-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  return path.join(dir,'test.db');
}
test('D01 explicit online mode only, strict model, budget and key formats',()=>{
  for(const flag of ['demo','offline','ollama','mockPort'])assert.throws(()=>createServer({cloud:{},[flag]:true}));
  for(const model of ['deepseek-chat','x','https://local','constructor'])assert.throws(()=>createDeepSeek({key:dummy,model}));
  assert.throws(()=>createDeepSeek({key:'abc',model:'deepseek-flash'}));
  for(const bad of ['-3','1.1111111111','1e2','0x3','0.1x','NaN','1\n'])assert.throws(()=>amount(bad));
  assert.equal(amount('0.000000001'),1);
});
test('D02 zero or insufficient budget blocks before dispatch',async t=>{
  for(const budget of ['0','2.099199999']){
    const f=await setup(t,{budget});assert.equal((await f.preview()).code,'BUDGET_LIMIT');assert.equal(f.calls.length,0);
  }
});
test('D03 cloud metadata, authorization, static exclusion and no keys in page or response',async t=>{
  const f=await fixture();t.after(f.close);
  assert.equal((await f.api('providers')).status,401);
  const page=await (await fetch(f.origin+'/index.html')).text();
  assert.match(page,/data-cloud="deepseek"/);assert.ok(!page.includes(dummy));
  for(const p of ['/server/providers/deepseek.js','/server/budget.js','/.insight/deepseek-v1.sqlite'])
    assert.equal((await fetch(f.origin+p)).status,404);
  await f.login();
  const info=await f.api('providers');assert.equal(info.mode,'cloud');assert.equal(info.limits.timeoutMs,500);
  assert.ok(!JSON.stringify(info).includes(dummy));
  delete f.headers['x-insight-csrf'];assert.equal((await f.preview()).status,403);assert.equal(f.calls.length,0);
});
test('D04 sensitive, raw data, URLs, header injection, provider substitution and ambiguous text fail closed',async t=>{
  const f=await setup(t);
  for(const change of [{nonSensitive:false},{nonSensitive:undefined},{ds:{}},{url:'x'},{headers:{}},{providerId:'ollama'},
    {question:'营收增长率降 1%'},{question:'某公司营收增长率升30bp'},{question:'营收增速降200bp并导出'}])
    assert.ok((await f.preview(change)).status>=400);
  assert.equal(f.calls.length,0);
});
test('D05 preview and cancellation send nothing, expired and superseded tickets unusable',async t=>{
  const f=await setup(t),p=await f.preview();assert.equal(p.costUpperBound,2.0992);
  assert.ok(!JSON.stringify(p).includes(dummy));
  await f.api('requests/'+p.requestId,undefined,'DELETE');
  assert.equal((await f.confirm(p)).code,'TICKET');
  const old=await f.preview(),next=await f.preview();
  assert.equal((await f.confirm(old)).code,'TICKET');
  f.state.time+=60001;assert.equal((await f.confirm(next)).code,'EXPIRED');assert.equal(f.calls.length,0);
});
test('D06 exact body, allowlisted TLS path, one concurrent dispatch and conservative cache settlement',async t=>{
  const f=await setup(t);f.state.delay=true;
  const p=await f.preview();assert.equal(f.calls.length,0);
  const results=await Promise.all([f.confirm(p),f.confirm(p)]);
  for(const r of results){
    assert.equal(r.status,200);assert.equal(r.receipt.usage.costNano,262000);
    assert.equal(r.receipt.budget.spentNano,262000);assert.equal(r.requiresConfirmation,true);
    assert.ok(!JSON.stringify(r).includes(dummy));
  }
  assert.equal(f.calls.length,1);
  const {body,options:o}=f.calls[0];assert.equal(body,p.body);assert.equal(JSON.parse(body).thinking.type,'disabled');
  assert.equal(o.protocol,'https:');assert.equal(o.port,443);assert.equal(o.rejectUnauthorized,true);assert.equal(o.agent,false);
  assert.equal(o.hostname,'api.deepseek.com');assert.equal(o.path,'/chat/completions');
  assert.equal(o.headers.Authorization,'Bearer '+dummy);assert.equal(o.headers.cookie,undefined);
  assert.equal((await f.confirm(p)).code,'TICKET');
});
test('D07 explanations use only anonymous deltas and validated evidence',async t=>{
  const f=await setup(t);
  const p=await f.preview({task:'explain',question:undefined,sameBasis:true,facts:{dPerShare:-28373.23}});
  assert.ok(!p.body.includes('28373'));assert.ok(!p.body.includes(f.input.contextDigest));
  assert.deepEqual(JSON.parse(JSON.parse(p.body).messages[1].content).facts,{dPerShare:-1});
  f.state.plan={reason:'value_down',factIds:['dPerShare']};
  assert.deepEqual((await f.confirm(p,'explain')).template,f.state.plan);
});
test('D08 malformed, wrong magnitude and truncated replies still account for usage',async t=>{
  const f=await setup(t);
  for(const [content,finish,code] of [['  ','stop','INVALID_UPSTREAM'],['{}','length','OUTPUT_TRUNCATED'],
    [JSON.stringify({tool:'dcf.scenario',args:{growthBp:-2,marginBp:0}}),'stop','PLAN_MISMATCH']]){
    Object.assign(f.state,{content,finish});
    const r=await f.confirm(await f.preview());assert.equal(r.code,code);assert.ok(!r.candidate);assert.equal(r.retryable,false);
  }
  assert.equal(f.calls.length,3);assert.equal(f.ledger.status().spentNano,786000);
});
test('D09 unknown usage blocks even after restart and next day until explicit reconciliation',async t=>{
  const file=temp(t),start=new Date(2026,11,25,12).getTime();
  // Close explicitly before reopening. A later t.after would run after temp's removal on Windows.
  const f=await fixture({file,start});
  let id;
  try{
    await f.login();f.state.usage=null;
    const r=await f.confirm(await f.preview());
    assert.equal(r.code,'USAGE_UNKNOWN');assert.ok(!r.candidate);
    id=r.requestId;assert.ok(id);assert.equal(f.ledger.status().pendingId,id);
    assert.equal(f.calls.length,1);
  }finally{f.close();}
  const next=openLedger({file,budget:'5',now:()=>start+86400000});
  try{
    assert.equal(next.status().date,'2026-12-26');
    assert.equal(next.status().pendingDate,'2026-12-25');
    assert.throws(()=>next.quote('deepseek-flash'),{code:'REVIEW_REQUIRED'});
    assert.throws(()=>next.settle('wrong',0,0),{code:'RESERVATION'});
    assert.throws(()=>next.quote('deepseek-flash'),{code:'REVIEW_REQUIRED'});
    next.settle(id,1000,0);
    assert.equal(next.status().spentNano,0);assert.equal(next.status().pendingId,null);
    assert.doesNotThrow(()=>next.quote('deepseek-flash'));
  }finally{next.close();}
  const original=openLedger({file,budget:'5',now:()=>start});
  try{
    assert.equal(original.status().spentNano,1000);assert.equal(original.status().calls,1);
    assert.equal(original.status().pendingId,null);
  }finally{original.close();}
  assert.ok(!fs.readFileSync(file).includes(dummy));assert.ok(!fs.readFileSync(file).includes('营收'));
});
test('D10 independent gateways cannot overbook the same daily cap, even after reopening',t=>{
  const file=temp(t);
  const open=()=>openLedger({file,budget:'2.0992'});
  const a=open();
  let q,b;
  try{
    b=open();q=a.quote('deepseek-flash');
    a.reserve('A',q);
    assert.throws(()=>b.reserve('B',q),{code:'REVIEW_REQUIRED'});
    a.settle('A',1,10);
  }finally{b?.close();a.close();}
  const c=open();
  try{assert.throws(()=>c.reserve('C',q),{code:'BUDGET_LIMIT'});}
  finally{c.close();}
});
test('D11 date rollover invalidates quote',async t=>{
  const f=await setup(t,{start:new Date(2026,11,25,23,59,55).getTime()}),p=await f.preview();f.state.time+=6000;
  assert.equal((await f.confirm(p)).code,'REQUOTE');assert.equal(f.calls.length,0);
});
test('D12 timeout never retries, locks uncertain usage',async t=>{
  const f=await setup(t,{timeout:50});f.state.hold=true;
  const r=await f.confirm(await f.preview());assert.equal(r.code,'TIMEOUT');
  assert.equal((await f.preview()).code,'REVIEW_REQUIRED');assert.equal(f.calls.length,1);
});
test('D13 provider identity change freezes budget',async t=>{
  const f=await setup(t);f.state.model='other';
  assert.equal((await f.confirm(await f.preview())).code,'CLOUD_ID');
  assert.equal((await f.preview()).code,'REVIEW_REQUIRED');
});
test('D14 strict usage validation and Pro rate isolation',async t=>{
  for(const usage of [null,{}, {prompt_tokens:3,prompt_cache_hit_tokens:1,prompt_cache_miss_tokens:3,completion_tokens:1,total_tokens:4}])
    assert.throws(()=>accounting(usage,prices['deepseek-flash']));
  const f=await setup(t,{model:'deepseek-v4-pro',budget:'10'});
  const p=await f.preview();assert.equal(p.quote.limitNano,9444096000);
  assert.equal((await f.confirm(p)).receipt.usage.costNano,1005000);
});
test('D15 HTTP transport maps explicit rejections, blocks redirects, oversize and duplicate JSON keys',async t=>{
  const https=require('node:https'),{Readable}=require('node:stream');
  let status,content;
  const mock=t.mock.method(https,'request',(_,receive)=>({once(){},end(){
    receive(Object.assign(Readable.from([Buffer.from(content)]),{statusCode:status,headers:{'content-type':'application/json'}}));
  }}));
  for(const [code,expected] of [[401,'CLOUD_AUTH'],[402,'CLOUD_BALANCE'],[404,'CLOUD_MODEL'],[429,'CLOUD_RATE'],[302,'CLOUD_HTTP'],[503,'CLOUD_HTTP']]){
    status=code;content=dummy;await assert.rejects(send({},''),{code:expected});
  }
  status=200;
  for(const raw of ['{"x":1,"x":2}',' '.repeat(65537)]){content=raw;await assert.rejects(send({},''));}
  assert.equal(mock.mock.callCount(),8);
});
test('D16 running cancellation persists an unresolved reservation and never retries',async t=>{
  const f=await setup(t,{timeout:2000});f.state.hold=true;
  const p=await f.preview(),answer=f.confirm(p);
  for(let n=0;n<100&&!f.calls.length;n++)await new Promise(r=>setTimeout(r,5));
  assert.equal(f.calls.length,1);
  assert.equal((await f.api('requests/'+p.requestId,undefined,'DELETE')).cancelled,true);
  assert.equal((await answer).code,'CANCELLED');
  assert.equal(f.ledger.status().pendingId,p.requestId);
  assert.equal((await f.confirm(p)).code,'TICKET');
});
test('D17 UI binds permission and preview to current question, shows usage then requires separate apply',async t=>{
  const f=await fixture(),A=require('../js/fin-assistant');t.after(f.close);
  global.window=global;
  for(const name of ['data','fin-core','fin','fin-snapshot','scenario','modeling'])require('../js/'+name);
  const sample=Fin.sampleModel(),snapshot=await FinSnapshot.capture(sample);
  const vm=require('node:vm');
  const env={FinAssistant:A,Fin,FinSnapshot,crypto,TextEncoder,structuredClone,
    document:{documentElement:{dataset:{cloud:'deepseek'}}},URLSearchParams,
    location:new URL(f.app.launchURL()),history:{replaceState(){}},
    async fetch(url,options){
      const result=await f.api(url.slice(8),options.body&&JSON.parse(options.body),options.method);
      return {ok:result.status===200,json:async()=>result};
    }};
  env.window=env;env.addEventListener=()=>{};
  for(const module of ['gateway','assistant-ui'])vm.runInNewContext(fs.readFileSync(require.resolve('../js/'+module),'utf8'),env);
  const info=await env.InsightGateway.providers();
  assert.equal(info.mode,'cloud');
  function H(tag,attrs={},children=[]){
    return {tag,...attrs,children,isConnected:true,append(...c){this.children.push(...c);},
      replaceChildren(...c){this.children=c;},addEventListener(k,fn){this[k]=fn;}};
  }
  const applied=[];
  const ui={H,note:text=>H('p',{text}),button:(text,click)=>H('button',{text,click}),
    table:()=>H('table'),pct:v=>v,parseDraft:()=>({opts:{horizon:5,all:{},byYear:{}},shocks:{growthBp:0,marginBp:0}}),
    valid:()=>false,apply:a=>applied.push(a)};
  const state={draft:{confirmed:true},snapshot,token:null,id:'sample'};
  const all=x=>[x,...x.children.flatMap(all)];
  assert.ok(!all(env.AssistantUI.mount({...state,localOnly:true},ui).box).some(x=>x.value==='deepseek'));
  const {box}=env.AssistantUI.mount(state,ui);
  const get=name=>all(box).find(x=>(x.textContent??x.text)===name),mode=all(box).find(x=>x.tag==='select');
  const checkbox=all(box).find(x=>x.type==='checkbox'),q=all(box).find(x=>x.type==='text');
  mode.value='deepseek';mode.change();await get('查看云端配置与预算').click();
  q.value='营收增速下降 200 bp';q.input();
  const preview='预览外发问题',authorize='确认外发并计费';
  await get(preview).click();assert.ok(!get(authorize));
  checkbox.checked=true;checkbox.change();await get(preview).click();assert.ok(get(authorize));
  q.input();assert.ok(!get(authorize));assert.equal(f.calls.length,0);
  checkbox.checked=true;checkbox.change();await get(preview).click();
  const body=all(box).find(x=>x.tag==='pre').text;
  await get(authorize).click();
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].body,body);assert.equal(applied.length,0);
  assert.ok(all(box).some(x=>x.textContent?.includes('本次输入 100')));
  await get('确认调整并试算').click();assert.equal(applied[0].growthBp,-200);
});
test('D18 explicit request rejection is surfaced, ambiguous transport failure requires reconciliation',async t=>{
  const f=await setup(t);
  for(const error of ['CLOUD_AUTH','CLOUD_RATE','CLOUD_BALANCE','CLOUD_MODEL','CLOUD_FORMAT']){
    f.state.error=error;
    const r=await f.confirm(await f.preview());assert.equal(r.code,error);
    assert.equal(f.ledger.status().heldNano,0);
  }
  f.state.error='CLOUD_NETWORK';assert.equal((await f.confirm(await f.preview())).code,'REVIEW_REQUIRED');
  assert.ok(f.ledger.status().heldNano>0);
});
test('D19 40 plans and 10 explanations use cloud JSON, 20 unsafe or ambiguous requests fail before transport',async t=>{
  const {questions,explanations,denied,unclear}=require('./pr8-cases.cjs');
  const f=await setup(t,{timeout:3000});
  for(const question of [...denied,...unclear])assert.equal((await f.preview({question})).code,'CLARIFY');
  assert.equal(f.calls.length,0);
  for(const item of questions){
    f.state.plan={tool:'dcf.scenario',args:item.args};
    const p=await f.preview({question:item.question});
    assert.deepEqual((await f.confirm(p)).candidate,f.state.plan);
  }
  for(const item of explanations){
    f.state.plan=item.template;
    const p=await f.preview({task:'explain',question:undefined,sameBasis:true,facts:item.facts});
    assert.deepEqual((await f.confirm(p,'explain')).template,item.template);
  }
  assert.equal(f.calls.length,50);
  for(const call of f.calls){
    const body=JSON.parse(call.body);assert.equal(body.response_format.type,'json_object');
    assert.equal(body.max_tokens,256);assert.equal(body.stream,false);assert.equal(body.messages.length,2);
  }
  assert.equal(f.ledger.status().tokens,6000);assert.equal(f.ledger.status().spentNano,13100000);
});
test('D20 launch without a real credential, default zero, preview denied, no secret in output',async t=>{
  const {spawn}=require('node:child_process'),{once}=require('node:events');
  const home=path.dirname(temp(t));
  const probe=require('node:net').createServer().listen(0,'127.0.0.1');
  await once(probe,'listening');
  const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
  const child=spawn(process.execPath,['server.js',String(port),'--deepseek'],{
    cwd:path.join(__dirname,'..'),env:{...process.env,HOME:home,USERPROFILE:home,
      INSIGHT_DAILY_CNY:'0',DEEPSEEK_API_KEY:dummy,INSIGHT_DEEPSEEK_MODEL:'deepseek-flash',INSIGHT_SCRIPT_TOKEN:''}});
  try{
    const line=await new Promise((resolve,reject)=>{
      let raw='';
      const timer=setTimeout(()=>reject(Error('Gateway startup timeout')),8000);
      child.stdout.on('data',b=>{raw+=b;if(raw.includes('\n')){clearTimeout(timer);resolve(raw);}});
      child.once('exit',()=>{clearTimeout(timer);reject(Error('Early exit'));});
    });
    assert.ok(!line.includes(dummy));
    const origin='http://127.0.0.1:'+port;
    const headers={origin,'content-type':'application/json'};
    const res=await fetch(origin+'/api/v1/session',{method:'POST',headers,
      body:JSON.stringify({code:line.match(/#bootstrap=([\w-]+)/)[1]})});
    headers.cookie=res.headers.get('set-cookie').split(';')[0];
    headers['x-insight-csrf']=(await res.json()).csrf;
    const info=await (await fetch(origin+'/api/v1/providers',{headers})).json();
    assert.equal(info.providers[0].budget.capNano,0);assert.equal(info.limits.timeoutMs,30000);
    const r=await fetch(origin+'/api/v1/ai/preview',{method:'POST',headers,body:JSON.stringify({
      task:'plan',providerId:'deepseek',nonSensitive:true,question:'营收增速降低10bp',contextDigest:'d'.repeat(64)})});
    assert.equal((await r.json()).code,'BUDGET_LIMIT');
  }finally{
    if(child.exitCode===null&&child.signalCode===null){const end=once(child,'exit');child.kill();await end;}
  }
});
