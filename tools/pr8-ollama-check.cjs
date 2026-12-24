'use strict';
// Real inference requires explicit approval. Only the fixed, synthetic PR8 corpus is used.
const {createOllama}=require('../server/providers/ollama');
const {prepare,execute,validatePlan}=require('../server/tasks');
const {parse,limits}=require('../server/policy');
const {questions,unclear,denied,explanations}=require('./pr8-cases.cjs');
const {randomUUID}=require('node:crypto');
const os=require('node:os'),fs=require('node:fs'),path=require('node:path');

const count=v=>Number.isSafeInteger(v)&&v>=0?v:null;
const safe=e=>/^[A-Z_]{1,40}$/.test(e?.code||'')?e.code:'INVALID';
// Diagnostic labels only. Neither the reply text nor model reasoning is logged.
// execute() performs the actual validation, independently of this observer.
function observe(reply,job){
  const ch=reply?.choices?.[0],msg=ch?.message;
  const meta={finish:['stop','length'].includes(ch?.finish_reason)?ch.finish_reason:'other',
    completion:count(reply?.usage?.completion_tokens),tokens:count(reply?.usage?.total_tokens),
    reasoningPresent:[msg?.reasoning,msg?.reasoning_content,msg?.thinking].some(x=>typeof x==='string'&&x.length>0)};
  if(reply?.model!==job.model)meta.reason='MODEL_ID';
  else if(meta.finish==='length')meta.reason='LENGTH_LIMIT';
  else if(typeof msg?.content!=='string'||!msg.content.trim())meta.reason='EMPTY_CONTENT';
  else if(job.task==='plan'){
    try{
      const v=parse(Buffer.from(msg.content));
      if(!validatePlan(v))meta.reason='PLAN_SCHEMA';
      else {
        const changes=[];
        for(const field of ['growthBp','marginBp']){
          const actual=v.args[field],target=job.expected.args[field];
          if(actual!==target)changes.push(field+':'+(!target?'unexpected':!actual?'missing':
            Math.sign(actual)!==Math.sign(target)?'direction':'magnitude'));
        }
        if(changes.length)meta.differences=changes;
      }
    }catch{meta.reason='JSON_REJECTED';}
  }
  return meta;
}
async function benchmark(provider,log,compare9b=false){
  const info=await provider.health();
  if(compare9b&&(info.providerId!=='ollama'||info.modelAlias!=='qwen3.5:9b'))
    throw Object.assign(Error(),{code:'COMPARISON_MODEL'});
  const input={providerId:'ollama',contextDigest:'0'.repeat(64)};
  const stats={...info,mode:compare9b?'compare-9b':'app',cpu:os.cpus()[0]?.model,memoryGiB:Math.round(os.totalmem()/2**30),platform:os.platform(),
    plan:0,explain:0,blocked:0,failed:[],tokens:0,usageMissing:0,completed:0,pass:false};
  for(const question of [...unclear,...denied]){
    try{prepare({...input,task:'plan',question},info);}catch(e){if(e.code==='CLARIFY')stats.blocked++;}
  }
  if(stats.blocked!==20||questions.length!==40||explanations.length!==10)throw Error('Preflight failed');
  log('PR8.2 '+JSON.stringify({mode:stats.mode,model:info.modelAlias,digest:info.digest,version:info.version,blocked:stats.blocked,
    maxTokens:limits.outputTokens,timeoutMs:limits.timeoutMs}));
  const times=[];
  for(const [i,item] of [...questions,...explanations].entries()){
    const task=item.question?'plan':'explain';
    const job=prepare({...input,task,...(item.question?{question:item.question}:{sameBasis:true,facts:item.facts})},info);
    // Only the explicit synthetic 9B comparator requests the same option as 4B.
    // The application, script valuation API and browser tickets never use this override.
    if(compare9b)job.body=JSON.stringify({...JSON.parse(job.body),reasoning_effort:'none'});
    job.requestId=randomUUID();job.controller=new AbortController();
    const start=performance.now();
    let status='OK',meta={};
    const observer={async complete(j,signal){
      const reply=await provider.complete(j,signal);
      meta=observe(reply,j);
      return reply;
    }};
    try{
      const r=await execute(job,null,limits.timeoutMs,observer);
      if(task==='plan'?r.candidate.args.growthBp!==item.args.growthBp||r.candidate.args.marginBp!==item.args.marginBp:
        r.template.reason!==item.template.reason||JSON.stringify(r.template.factIds)!==JSON.stringify(item.template.factIds))
        status='WRONG_ANSWER';
      else stats[task]++;
    }catch(e){status=safe(e);}
    const ms=Math.round(performance.now()-start);
    if(meta.tokens==null)stats.usageMissing++;else stats.tokens+=meta.tokens;
    stats.completed++;times.push(ms);
    if(status!=='OK')stats.failed.push({id:i+1,status,...meta});
    log((i+1)+'/50 '+task+' '+status+' '+ms+' ms '+JSON.stringify(meta));
    if(meta.reason==='MODEL_ID'||!['OK','WRONG_ANSWER','INVALID_UPSTREAM','PLAN_MISMATCH','OUTPUT_TRUNCATED'].includes(status)){
      stats.stopped=true;return stats;
    }
  }
  stats.firstMs=times[0];times.sort((a,b)=>a-b);
  stats.p50Ms=(times[24]+times[25])/2;stats.p95Ms=times[47];
  stats.pass=stats.completed===50&&stats.plan>=38&&stats.explain>=9&&stats.blocked===20;
  return stats;
}
async function main(){
  if(process.argv[2]!=='--confirm-50'||process.env.OLLAMA_NO_CLOUD!=='1'){
    console.error('确认 Ollama 已禁用云服务并重启后，用 --confirm-50 单独授权本批 50 次虚构样例本地推理。');return 2;
  }
  const compare9b=process.argv.includes('--compare-9b');
  let file;
  if(process.argv.includes('--save-report')){
    file=path.resolve((compare9b?'PR82-Compare-9B-':'PR82-Result-')+new Date().toISOString().replace(/[:.]/g,'-')+'.txt');
    fs.writeFileSync(file,'',{flag:'wx'});console.log('Report: '+path.basename(file));
  }
  function log(s){if(file)fs.appendFileSync(file,s+'\r\n');console.log(s);}
  try{
    const stats=await benchmark(createOllama(process.env.INSIGHT_OLLAMA_MODEL),log,compare9b);
    log(JSON.stringify(stats,null,2));
    return stats.pass?0:stats.stopped?2:1;
  }catch(e){log('Stopped: '+safe(e));return 2;}
}
module.exports={benchmark,observe};
if(require.main===module)main().then(code=>process.exitCode=code).catch(e=>{console.error(safe(e));process.exitCode=2;});
