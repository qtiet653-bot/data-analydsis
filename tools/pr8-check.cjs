'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const A=require('../js/fin-assistant');
const {questions,unclear,denied,explanations}=require('./pr8-cases.cjs');
const {createOllama}=require('../server/providers/ollama');
const {createServer}=require('../server');
const fixture=require('./pr8-fixture.cjs');
const {prepare,execute}=require('../server/tasks');
async function setup(t){
  const f=await fixture();t.after(f.close);assert.equal((await f.login()).status,200);return f;
}
test('L01 40 explicit Chinese questions match independently specified effects',()=>{
  assert.equal(questions.length,40);
  for(const q of questions)assert.deepEqual(A.parse(q.question),{tool:'dcf.scenario',args:q.args},q.question);
  assert.equal(A.parse('营收增速降低 0.29 个百分点').args.growthBp,-29);
});
test('L02 10 ambiguous and 10 out of scope requests stop before inference',async t=>{
  const f=await setup(t);await f.check();
  for(const text of [...unclear,...denied]){
    assert.throws(()=>A.parse(text));
    assert.equal((await f.preview(text)).code,'CLARIFY',text);
  }
  assert.equal(f.calls.length,0);
});
test('L03 reject URLs, tags pointing to cloud, missing tag and non-offline gateway',()=>{
  for(const m of ['abc','https://example.org/v1','foo:cloud','abc:5b-cloud','../a:b','aaa:b?c','foo:remote'])assert.throws(()=>createOllama(m));
  assert.throws(()=>createServer({ollama:createOllama('abc:local')}));
});
test('L04 explicit check, capability pinning, exact body, metering, single use',async t=>{
  const f=await setup(t);
  assert.equal((await f.api('providers')).providers[0].ready,false);
  assert.equal((await f.preview()).code,'CHECK_MODEL');
  assert.deepEqual(f.requests,[]);
  const info=await f.check();assert.equal(info.ready,true);
  const p=await f.preview();assert.equal(p.digest,info.digest);
  assert.equal(f.calls.length,0);assert.deepEqual(f.requests,['/api/tags','/api/show','/api/version']);
  const r=await f.confirm(p);assert.equal(r.status,200);assert.equal(r.tokens,90);
  assert.deepEqual(r.candidate,f.state.candidate);assert.equal(r.digest,info.digest);
  assert.equal((await f.confirm(p)).status,409);assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].text,p.body);
  assert.equal(JSON.parse(p.body).model,info.modelAlias);
  assert.ok(!p.body.includes(p.contextDigest));
  for(const key of ['cookie','authorization','origin','x-insight-csrf'])assert.ok(!f.calls[0].headers[key]);
});
test('L05 remote manifest, absent and non-generative models, digest change blocked',async t=>{
  const f=await setup(t);
  f.state.remote=true;assert.equal((await f.check()).code,'MODEL_NOT_LOCAL');
  f.state.remote=false;f.state.missing=true;assert.equal((await f.check()).code,'MODEL_MISSING');
  f.state.missing=false;f.state.capabilities=['embedding'];assert.equal((await f.check()).code,'MODEL_CAPABILITY');
  f.state.capabilities=['completion'];await f.check();const p=await f.preview();
  f.state.digest='c'.repeat(64);
  assert.equal((await f.confirm(p)).code,'MODEL_CHANGED');
  assert.equal(f.calls.length,0);
});
test('L06 swapped direction, extra actions, duplicate keys, truncation and redirect rejected',async t=>{
  const f=await setup(t);await f.check();
  for(const raw of ['{"tool":"dcf.scenario","args":{"growthBp":200,"marginBp":0}}',
    '{"tool":"dcf.scenario","args":{"growthBp":-200,"marginBp":10}}',
    '{"tool":"dcf.scenario","args":{"growthBp":-200,"marginBp":0},"write":true}',
    '{"tool":"dcf.scenario","args":{"growthBp":20,"growthBp":-200,"marginBp":0}}','{"tool":','<html>bad</html>']){
    f.state.raw=raw;const r=await f.confirm(await f.preview());
    assert.equal(r.status,502);assert.ok(!r.candidate);
  }
  f.state.redirect=true;assert.equal((await f.confirm(await f.preview())).status,502);
  assert.ok(!f.requests.includes('/other'));
});
test('L07 10 explanations validate normalized evidence and allowlisted templates',async t=>{
  const f=await setup(t);await f.check();
  for(const {facts,template} of explanations){
    const p=await f.api('ai/preview',{task:'explain',facts,sameBasis:true,providerId:'ollama',contextDigest:'f'.repeat(64)});
    const sent=JSON.parse(JSON.parse(p.body).messages[1].content);
    assert.equal(Math.max(...Object.values(sent.facts).map(Math.abs)),1);
    f.state.candidate=template;
    const result=await f.confirm(p,'explain');assert.deepEqual(result.template,template);
    assert.ok(A.explain({facts,template,label:'2026 年'},result.template).includes('元'));
  }
});
test('L08 same-run annual evidence, no mutation or prompt storage, no invented per-share values',async()=>{
  global.window=global;
  for(const f of ['data','fin-core','fin','fin-snapshot','scenario','modeling'])require('../js/'+f);
  const m=Fin.sampleModel(),before=JSON.stringify(m),s=await FinSnapshot.capture(m);
  const text=questions[0].question,{args}=A.parse(text);
  const b=await Modeling.calculate(s,{horizon:5},args);
  const items=A.facts(b.run);
  assert.ok(Math.abs(items[0].facts.dFcff-2224000)<.01);
  assert.ok(Math.abs(items.at(-1).facts.dPerShare+.881691888678933)<1e-8);
  assert.throws(()=>A.explain(items[0],items.at(-1).template));
  const run=structuredClone(b.run);run.result.perShare=null;
  assert.equal(A.facts(run).some(x=>x.template.reason==='value_down'),false);
  run.result.snapshotId='other';assert.deepEqual(A.facts(run),[]);
  assert.equal(JSON.stringify(m),before);assert.ok(!JSON.stringify(b).includes(text));
});
test('L09 abort before send, cancellation in flight and no retry',async t=>{
  const f=await setup(t);await f.check();
  const p=await f.preview();await f.api('requests/'+p.requestId,null,'DELETE');
  assert.equal((await f.confirm(p)).status,409);assert.equal(f.calls.length,0);
  const next=await f.preview();f.state.hold=true;const pending=f.confirm(next);
  for(let i=0;i<100&&!f.calls.length;i++)await new Promise(r=>setTimeout(r,10));
  await f.api('requests/'+next.requestId,null,'DELETE');
  assert.equal((await pending).code,'CANCELLED');assert.equal(f.calls.length,1);
});
test('L10 model timeout is bounded and leaves the local rule available',async t=>{
  const f=await setup(t);await f.check();f.state.hold=true;
  const j=prepare({task:'plan',providerId:'ollama',question:questions[0].question,contextDigest:'d'.repeat(64)},f.ollama.capabilities());
  j.controller=new AbortController();
  await assert.rejects(execute(j,null,150,f.ollama),{code:'TIMEOUT'});
  assert.deepEqual(A.parse(questions[0].question).args,questions[0].args);
});
test('L11 assistant UI previews engine years, never applies on edit or changed project, confirms once',async()=>{
  global.window=global;
  for(const f of ['data','fin-core','fin','fin-snapshot','scenario','modeling'])require('../js/'+f);
  const vm=require('node:vm'),fs=require('node:fs');
  const model=Fin.sampleModel(),snapshot=await FinSnapshot.capture(model);
  const opts={horizon:5,all:{},byYear:{2:{growth:.085}}},shocks={growthBp:0,marginBp:-80};
  const actual=await Modeling.calculate(snapshot,opts,questions[0].args);
  let token='initial',rows,applied=[];
  const context={FinAssistant:A,Fin,FinSnapshot,InsightGateway:{invalidate:async()=>{}},
    Store:{getDataset:async()=>model,token:()=>token}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../js/assistant-ui'),'utf8'),context);
  function H(tag,attrs={},children=[]){
    return {tag,...attrs,children,isConnected:true,append(...c){this.children.push(...c);},
      replaceChildren(...c){this.children=c;},addEventListener(k,fn){this[k]=fn;}};
  }
  const state={draft:{confirmed:true},snapshot,token,id:'example'};
  const {box}=context.AssistantUI.mount(state,{H,note:text=>H('p',{text}),button:(text,click)=>H('button',{text,click}),
    table:(_,r)=>{rows=r;return H('table');},pct:v=>v,parseDraft:()=>({opts,shocks}),valid:()=>false,apply:a=>applied.push(a)});
  const all=x=>[x,...x.children.flatMap(all)],get=name=>all(box).find(x=>x.text===name);
  const q=all(box).find(x=>x.tag==='input'),confirm='确认调整并试算';
  q.value=questions[0].question;q.input();
  await get('生成调整预览').click();
  assert.equal(applied.length,0);assert.equal(rows.length,5);
  for(const [i,r] of actual.run.result.rows.entries()){
    assert.equal(rows[i][0],r.fiscalYear);
    assert.equal(rows[i][2],r.assumptions.growth);
    assert.equal(rows[i][4],r.assumptions.ebitMargin);
  }
  q.input();assert.ok(!get(confirm));
  await get('生成调整预览').click();
  token='changed';await get(confirm).click();assert.equal(applied.length,0);
  token='initial';await get('生成调整预览').click();await get(confirm).click();
  assert.deepEqual(applied,[questions[0].args]);
});
test('L12 wrong explanation, model identity or unsupported claims never reach the display',async t=>{
  const f=await setup(t);await f.check();
  const facts={dPerShare:-.3};
  const preview=()=>f.api('ai/preview',{task:'explain',facts,sameBasis:true,providerId:'ollama',contextDigest:'f'.repeat(64)});
  for(const candidate of [{reason:'cash_offset',factIds:['dPerShare']},
    {reason:'value_down',factIds:['dPerShare'],html:'<img>'},
    {reason:'value_down',factIds:['dPerShare','revenue']}]){
    f.state.candidate=candidate;
    const r=await f.confirm(await preview(),'explain');
    assert.equal(r.code,'INVALID_UPSTREAM');assert.ok(!r.template);
  }
  f.state.candidate={reason:'value_down',factIds:['dPerShare']};
  f.state.responseModel='other:1b';
  assert.equal((await f.confirm(await preview(),'explain')).code,'INVALID_UPSTREAM');
});
