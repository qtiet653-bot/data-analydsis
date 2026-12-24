'use strict';
const assistant=require('../js/fin-assistant');
const http=require('node:http');
const {limits,check,exact,read,parse,Fault}=require('./policy');
const cash=['dNopat','dDa','dCapex','dNwc','dFcff'];
const validBp=v=>Number.isInteger(v)&&Math.abs(v)<=500;
function validatePlan(value){
  return exact(value,['tool','args'])&&value.tool==='dcf.scenario'&&
    exact(value.args,['growthBp','marginBp'])&&Object.values(value.args).every(validBp)&&
    Object.values(value.args).some(x=>x!==0);
}
// Only anonymous, normalized deltas leave the gateway. No identifiers or raw amounts.
function explainFacts(facts){
  if(exact(facts,['dPerShare'])&&Number.isFinite(facts.dPerShare)&&facts.dPerShare<0)
    return {dPerShare:-1};
  check(exact(facts,cash)&&Object.values(facts).every(Number.isFinite),422,'FACTS','facts');
  const scale=Math.max(...Object.values(facts).map(Math.abs));
  const scaled=Object.fromEntries(cash.map(k=>[k,facts[k]/scale]));
  const {dNopat:n,dDa:d,dCapex:c,dNwc:w,dFcff:f}=scaled;
  check(n<0&&d<0&&c<0&&w<0&&f>0&&Math.abs(n+d-c-w-f)<1e-10,422,'FACTS','facts');
  return scaled;
}
const planPrompt='将用户给出的全预测期变动转为严格 JSON。只输出 {"tool":"dcf.scenario","args":{"growthBp":整数,"marginBp":整数}}。营收增速对应 growthBp，EBIT 利润率对应 marginBp。上调为正，下降为负。1 个百分点等于 100 bp。未提及字段填 0。不要输出解释。';
// Only this Ollama tag was tested locally. Apply the option before ticketing
// so the preview is byte-for-byte identical to the confirmed request.
const qwenUnits='营业收入增长率、收入增速和营收增速均填 growthBp。息税前利润率和 EBIT 利润率均填 marginBp。提升、增加、提高为正，降低、下调、减少为负。基点、bp、bps（不分大小写）是同一单位，保留原数值，只加方向符号。只有百分点需要乘以 100。';
const explainPrompt='按匿名差额选择一个严格 JSON 模板。每股价值下降仅输出 {"reason":"value_down","factIds":["dPerShare"]}。资本开支和营运资金增量减少抵消税后经营利润与折旧下降且自由现金流增加，仅输出 {"reason":"cash_offset","factIds":["dNopat","dDa","dCapex","dNwc","dFcff"]}。不添加其他内容。';
function prepare(input,provider){
  const plan=input?.task==='plan',field=plan?'question':'facts';
  check(exact(input,['task','providerId','contextDigest',field,...(plan?[]:['sameBasis'])])&&(plan||input.task==='explain'),400,'TASK_FORMAT');
  const providerId=provider?.providerId??'mock',model=provider?.modelAlias??'mock-v1';
  check(input.providerId===providerId,403,'PROVIDER_DISABLED');
  check(typeof input.contextDigest==='string'&&/^[a-f0-9]{64}$/.test(input.contextDigest),422,'CONTEXT','contextDigest');
  if(plan)check(typeof input.question==='string'&&input.question.trim()&&
    [...input.question].length<=limits.question&&!/[\u0000-\u001f]/u.test(input.question),422,'QUESTION','question');
  if(!plan)check(input.sameBasis===true,422,'BASIS','sameBasis');
  const facts=plan?null:explainFacts(input.facts);
  const content=plan?input.question:JSON.stringify({unit:'normalized',facts});
  let expected;
  if(plan){
    try{expected=assistant.parse(input.question);}catch{throw new Fault(422,'CLARIFY','question');}
  }
  const qwen4b=providerId==='ollama'&&model==='qwen3:4b-q4_K_M';
  const system=plan?planPrompt+(qwen4b?qwenUnits:''):explainPrompt;
  const body=JSON.stringify({model,stream:false,temperature:0,response_format:{type:'json_object'},max_tokens:limits.outputTokens,
    messages:[{role:'system',content:system},{role:'user',content}],
    ...(qwen4b?{reasoning_effort:'none'}:{})});
  check(Buffer.byteLength(body)<=limits.requestBytes,413,'TOO_LARGE');
  return {body,providerId,model,digest:provider?.digest,expected,task:input.task,contextDigest:input.contextDigest,facts};
}
function decode(reply,job){
  const choice=reply?.choices?.[0],content=choice?.message?.content;
  check(reply?.model===job.model&&Array.isArray(reply.choices)&&reply.choices.length===1,502,'BAD_REPLY');
  check(choice?.finish_reason!=='length',502,'OUTPUT_TRUNCATED');
  check(choice?.finish_reason==='stop'&&typeof content==='string'&&!choice.message.tool_calls,502,'BAD_REPLY');
  const value=parse(Buffer.from(content));
  if(job.task==='plan'){
    check(validatePlan(value),502,'BAD_PLAN');
    check(assistant.matches(value,job.expected),502,'PLAN_MISMATCH');
    return {candidate:value,requiresConfirmation:true};
  }
  const down=Object.hasOwn(job.facts,'dPerShare');
  check(exact(value,['reason','factIds'])&&value.reason===(down?'value_down':'cash_offset')&&
    JSON.stringify(value.factIds)===JSON.stringify(down?['dPerShare']:cash),502,'BAD_EXPLANATION');
  return {template:value};
}
// Injected only by the acceptance harness. No adapter, port, URL or key from the browser.
function mockTransport(port,body,signal){
  return new Promise((resolve,reject)=>{
    const req=http.request({host:'127.0.0.1',port,path:'/v1/chat/completions',method:'POST',
      signal,agent:false,headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}},async res=>{
      try{
        check(res.statusCode===200&&/^application\/json(?:;|$)/i.test(res.headers['content-type']||''),502,'BAD_REPLY');
        resolve(await read(res,limits.responseBytes));
      }catch(e){res.destroy();reject(e);}
    });
    req.on('error',reject);
    req.end(body);
  });
}
async function execute(job,port,timeoutMs,ollama){
  const timer=setTimeout(()=>job.controller.abort(new Fault(504,'TIMEOUT')),timeoutMs);
  const {signal}=job.controller;
  try{
    const reply=ollama?await ollama.complete(job,signal):await mockTransport(port,job.body,signal);
    signal.throwIfAborted();
    const used=reply?.usage?.total_tokens;
    return {requestId:job.requestId,contextDigest:job.contextDigest,...decode(reply,job),
      ...(ollama?{model:job.model,digest:job.digest,tokens:Number.isSafeInteger(used)&&used>=0?used:null}:{})};
  }catch(e){
    if(signal.aborted)throw signal.reason;
    if(ollama&&e instanceof Fault&&['MODEL_CHANGED','MODEL_NOT_LOCAL','MODEL_MISSING','OLLAMA_UNAVAILABLE','PLAN_MISMATCH','OUTPUT_TRUNCATED'].includes(e.code))throw e;
    throw new Fault(502,'INVALID_UPSTREAM');
  }finally{clearTimeout(timer);}
}
module.exports={prepare,execute,validatePlan};
