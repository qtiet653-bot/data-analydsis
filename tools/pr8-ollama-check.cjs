'use strict';
// Operator opt-in only. Fixed synthetic corpus, no project, no browser session or financial files.
const {createOllama}=require('../server/providers/ollama');
const {prepare,execute}=require('../server/tasks');
const {questions,unclear,denied,explanations}=require('./pr8-cases.cjs');
const {randomUUID}=require('node:crypto');
const os=require('node:os');
async function main(){
  if(process.argv[2]!=='--confirm-50'||process.env.OLLAMA_NO_CLOUD!=='1')
    throw Error('确认 Ollama 已禁用云服务并重启后，用 --confirm-50 单独授权本批 50 次虚构样例本地推理。');
  const provider=createOllama(process.env.INSIGHT_OLLAMA_MODEL);
  const info=await provider.health();
  const input={providerId:'ollama',contextDigest:'0'.repeat(64)};
  const stats={...info,cpu:os.cpus()[0]?.model,memoryGiB:Math.round(os.totalmem()/2**30),platform:os.platform(),
    plan:0,explain:0,blocked:0,failed:[],tokens:0,usageMissing:0};
  for(const question of [...unclear,...denied]){
    try{prepare({...input,task:'plan',question},info);}catch(e){if(e.code==='CLARIFY')stats.blocked++;}
  }
  if(stats.blocked!==20)throw Error('歧义或权限检查失败，已停止。');
  const times=[];
  for(const [i,item] of [...questions,...explanations].entries()){
    const task=item.question?'plan':'explain';
    const job=prepare({...input,task,...(item.question?{question:item.question}:{sameBasis:true,facts:item.facts})},info);
    job.requestId=randomUUID();job.controller=new AbortController();
    const start=performance.now();
    let status='OK';
    try{
      const r=await execute(job,null,90000,provider);
      if(task==='plan'?r.candidate.args.growthBp!==item.args.growthBp||r.candidate.args.marginBp!==item.args.marginBp:
        r.template.reason!==item.template.reason)throw Error('MISMATCH');
      if(r.tokens===null)stats.usageMissing++;else stats.tokens+=r.tokens;
      stats[task]++;
    }catch(e){
      status=e.code||'INVALID';
      stats.failed.push({id:i+1,status});
      if(['MODEL_CHANGED','MODEL_NOT_LOCAL','MODEL_MISSING','OLLAMA_UNAVAILABLE','TIMEOUT'].includes(status))throw e;
    }
    times.push(Math.round(performance.now()-start));
    console.log(i+1+'/50',task,status,times.at(-1)+' ms');
  }
  stats.firstMs=times[0];times.sort((a,b)=>a-b);
  stats.p50Ms=(times[24]+times[25])/2;stats.p95Ms=times[47];
  stats.pass=stats.plan>=38&&stats.explain>=9&&stats.blocked===20;
  console.log(JSON.stringify(stats,null,2));
  if(!stats.pass)process.exitCode=1;
}
main().catch(e=>{console.error(e.code||e.message);process.exitCode=1;});
