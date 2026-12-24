'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {benchmark}=require('./pr8-ollama-check.cjs');
const {questions,explanations}=require('./pr8-cases.cjs');
const four='qwen3:4b-q4_K_M',nine='qwen3.5:9b';
// Fixed from the standalone Control B build, in corpus order. No answers in prompts.
const reference='733de8ff3a6399c521dc452eed546c3f0e100cb5e8270c058a7e61a74793d35e';
function hash(requests){return createHash('sha256').update(JSON.stringify(requests)).digest('hex');}
async function run(modelAlias,compare=false){
  const requests=[];
  const stats=await benchmark({
    health:async()=>({providerId:'ollama',modelAlias}),
    async complete(job){
      const i=requests.length;requests.push(job.body);
      const value=i<40?{tool:'dcf.scenario',args:questions[i].args}:explanations[i-40].template;
      return {model:modelAlias,choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]};
    }
  },()=>{},compare);
  assert.equal(stats.completed,50);assert.equal(stats.blocked,20);assert.equal(stats.pass,true);
  return {stats,requests};
}
test('B01 all 50 application requests for 4B match the fixed Control B corpus',async()=>{
  const {requests,stats}=await run(four);
  assert.equal(stats.mode,'app');assert.equal(hash(requests),reference);
  for(const [i,text] of requests.entries()){
    const body=JSON.parse(text);
    assert.equal(body.max_tokens,256);assert.equal(body.reasoning_effort,'none');
    if(i<40)assert.equal(body.messages[1].content,questions[i].question);
  }
});
test('B02 synthetic 9B comparison differs from Control B only by model',async()=>{
  const {requests,stats}=await run(nine,true);
  assert.equal(stats.mode,'compare-9b');
  assert.equal(hash(requests.map(s=>{
    const b=JSON.parse(s);assert.equal(b.model,nine);return JSON.stringify({...b,model:four});
  })),reference);
});
test('B03 comparison requires exact tag and does not change the 9B product default',async()=>{
  await assert.rejects(run(four,true),{code:'COMPARISON_MODEL'});
  const {requests}=await run(nine);
  assert.ok(requests.every(s=>!Object.hasOwn(JSON.parse(s),'reasoning_effort')));
});
