'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fixture=require('./pr8-fixture.cjs');
const {prepare}=require('../server/tasks');
const {benchmark}=require('./pr8-ollama-check.cjs');
const {questions,explanations}=require('./pr8-cases.cjs');
const model='qwen3:4b-q4_K_M';
const task={task:'plan',providerId:'ollama',question:questions[14].question,contextDigest:'e'.repeat(64)};
async function setup(t){
  const f=await fixture(model);t.after(f.close);
  await f.login();assert.equal((await f.check()).ready,true);return f;
}
test('Q01 Ollama 4B preview and confirmed request agree for plan and explain',async t=>{
  const f=await setup(t);
  const p=await f.preview(task.question),body=JSON.parse(p.body);
  assert.equal(body.reasoning_effort,'none');assert.equal(body.max_tokens,256);
  assert.doesNotMatch(body.messages[0].content,/bps/);assert.equal(body.messages[1].content,task.question);
  assert.ok(!body.messages[0].content.includes('30'));assert.equal(f.calls.length,0);
  f.state.candidate={tool:'dcf.scenario',args:{growthBp:30,marginBp:0}};
  const r=await f.confirm(p);assert.deepEqual(r.candidate,f.state.candidate);
  assert.equal(r.requiresConfirmation,true);assert.equal(f.calls[0].text,p.body);
  const e=explanations[0],other=await f.api('ai/preview',{task:'explain',providerId:'ollama',sameBasis:true,facts:e.facts,contextDigest:task.contextDigest});
  const b=JSON.parse(other.body);assert.equal(b.reasoning_effort,'none');assert.equal(b.max_tokens,256);
  assert.ok(!b.messages[0].content.includes('growthBp'));f.state.candidate=e.template;
  assert.deepEqual((await f.confirm(other,'explain')).template,e.template);
  assert.equal(f.calls[1].text,other.body);
});
test('Q02 unauthorized overrides rejected and other tags unchanged',()=>{
  const provider={providerId:'ollama',modelAlias:model};
  for(const modelAlias of ['qwen3.5:9b','qwen3:4b','qwen3:4b-q4_K_M-extra','test-local:1b']){
    const b=JSON.parse(prepare(task,{...provider,modelAlias}).body);
    assert.equal(Object.hasOwn(b,'reasoning_effort'),false);
    assert.doesNotMatch(b.messages[0].content,/bps/);
  }
  assert.throws(()=>prepare({...task,reasoning_effort:'high'},provider),{code:'TASK_FORMAT'});
});
test('Q03 length is rejected even with complete JSON, no retry or ticket reuse',async t=>{
  const f=await setup(t);f.state.finish='length';
  for(const raw of ['',JSON.stringify(f.state.candidate)]){
    f.state.raw=raw;
    const p=await f.preview(),r=await f.confirm(p);
    assert.equal(r.code,'OUTPUT_TRUNCATED');assert.ok(!r.candidate);
    assert.equal((await f.confirm(p)).code,'TICKET');
  }
  assert.equal(f.calls.length,2);
});
test('Q04 bps mismatch never becomes an accepted candidate or a silent correction',async t=>{
  const f=await setup(t);
  for(const args of [{growthBp:-30,marginBp:0},{growthBp:3,marginBp:0},{growthBp:0,marginBp:30}]){
    f.state.candidate={tool:'dcf.scenario',args};
    const r=await f.confirm(await f.preview(task.question));
    assert.equal(r.code,'PLAN_MISMATCH');assert.ok(!r.candidate);
  }
  assert.equal(f.calls.length,3);
});
// Test doubles exercise scorekeeping only. The actual runner calls createOllama.
async function simulate(badIds){
  const logs=[];let id=0;
  const stats=await benchmark({
    health:async()=>({providerId:'ollama',modelAlias:model}),
    async complete(job){
      id++;
      assert.equal(JSON.parse(job.body).reasoning_effort,'none');
      let value=id<=40?{tool:'dcf.scenario',args:questions[id-1].args}:explanations[id-41].template;
      if(badIds.includes(id))value=id===15?{tool:'dcf.scenario',args:{growthBp:-30,marginBp:0}}:{unknown:'DO_NOT_LOG'};
      return {model,usage:{total_tokens:11,completion_tokens:5},choices:[{finish_reason:'stop',message:{content:JSON.stringify(value),reasoning:'DO_NOT_LOG'}}]};
    }
  },s=>logs.push(s));
  assert.equal(id,50);assert.equal(stats.blocked,20);assert.equal(stats.tokens,550);
  assert.doesNotMatch(JSON.stringify({logs,stats}),/DO_NOT_LOG/);return stats;
}
test('Q05 scorecard keeps strict thresholds and only exposes diagnostic categories',async()=>{
  const s=await simulate([4,15,41]);assert.equal(s.pass,true);
  assert.equal(s.plan,38);assert.equal(s.explain,9);
  assert.deepEqual(s.failed[1].differences,['growthBp:direction']);
  assert.equal((await simulate([1,4,15])).pass,false);
  assert.equal((await simulate([41,42])).pass,false);
});
test('Q06 identity changes stop the batch, incomplete sessions cannot pass',async()=>{
  const s=await benchmark({health:async()=>({providerId:'ollama',modelAlias:model}),complete:async()=>({model:'different:tag'})},()=>{});
  assert.equal(s.stopped,true);assert.equal(s.completed,1);assert.equal(s.pass,false);
});
