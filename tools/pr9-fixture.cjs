'use strict';
const {once}=require('node:events');
const {createServer}=require('../server');
const {createDeepSeek}=require('../server/providers/deepseek');
const {openLedger}=require('../server/budget');
const {Fault}=require('../server/policy');
const dummy='dummy-fixture-token-for-tests';
async function fixture({budget='5',model='deepseek-flash',file=':memory:',timeout=500,start=Date.now()}={}){
  const calls=[],state={time:start,plan:{tool:'dcf.scenario',args:{growthBp:-200,marginBp:0}}};
  const now=()=>state.time;
  const ledger=openLedger({file,budget,now});
  const cloud=createDeepSeek({key:dummy,model,ledger,async transport(options,body){
    calls.push({options,body});
    if(state.hold)await new Promise((_,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));
    if(state.delay)await new Promise(resolve=>setTimeout(resolve,25));
    if(state.error)throw new Fault(502,state.error);
    return {model:state.model||model,usage:state.usage===undefined?{prompt_tokens:100,completion_tokens:20,total_tokens:120,
      prompt_cache_hit_tokens:50,prompt_cache_miss_tokens:50}:state.usage,
      choices:[{finish_reason:state.finish||'stop',message:{content:state.content??JSON.stringify(state.plan)}}]};
  }});
  const app=createServer({cloud,now,cloudTimeoutMs:timeout});
  app.listen(0,'127.0.0.1');await once(app,'listening');
  const origin='http://127.0.0.1:'+app.address().port;
  const headers={origin,'content-type':'application/json'};
  async function api(route,body,method=body?'POST':'GET'){
    const res=await fetch(origin+'/api/v1/'+route,{method,headers,body:JSON.stringify(body)});
    if(res.headers.has('set-cookie'))headers.cookie=res.headers.get('set-cookie').split(';')[0];
    const data=await res.json();
    if(data.csrf)headers['x-insight-csrf']=data.csrf;
    return {status:res.status,...data};
  }
  const login=()=>api('session',{code:app.launchURL().split('bootstrap=')[1]});
  const input={task:'plan',question:'营收增速降 200 bp',providerId:'deepseek',contextDigest:'a'.repeat(64),nonSensitive:true};
  const preview=(change={})=>api('ai/preview',{...input,...change});
  const confirm=({ticket,requestId},task='plan')=>api('ai/'+task,{ticket,requestId});
  function close(){app.close();app.closeAllConnections();ledger.close();}
  return {app,api,login,preview,confirm,close,calls,state,ledger,input,headers,origin};
}
module.exports={fixture,dummy};
