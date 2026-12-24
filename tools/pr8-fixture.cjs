'use strict';
const http=require('node:http'),{once}=require('node:events');
const {createOllama}=require('../server/providers/ollama');
const {createServer}=require('../server');
async function listen(s){
  s.listen(0,'127.0.0.1');await once(s,'listening');return s.address().port;
}
async function fixture(model='test-local:1b'){
  const requests=[],calls=[];
  const state={digest:'a'.repeat(64),capabilities:['completion'],candidate:{tool:'dcf.scenario',args:{growthBp:-200,marginBp:0}}};
  const upstream=http.createServer(async(req,res)=>{
    let text='';for await(const b of req)text+=b;
    requests.push(req.url);res.setHeader('content-type','application/json');
    const send=o=>res.end(JSON.stringify(o));
    if(req.url==='/api/tags')return send({models:state.missing?[]:[{name:model,size:12345,digest:state.digest,details:{format:'gguf'}}]});
    if(req.url==='/api/show')return send({remote_model:state.remote?'cloud-model':undefined,model_info:{'general.architecture':'example'},details:{format:'gguf'},capabilities:state.capabilities});
    if(req.url==='/api/version')return send({version:'0.0.1-test'});
    if(req.url==='/v1/chat/completions'){
      calls.push({text,headers:req.headers});
      if(state.hold)return;
      if(state.redirect){res.writeHead(302,{location:'/other'});res.end();return;}
      const content=state.raw??JSON.stringify(state.candidate);
      return send({model:state.responseModel||model,usage:{total_tokens:90},choices:[{finish_reason:state.finish||'stop',message:{role:'assistant',content}}]});
    }
    res.writeHead(404);res.end();
  });
  const ollama=createOllama(model,await listen(upstream));
  const app=createServer({offline:true,ollama,timeoutMs:2500});
  const origin='http://127.0.0.1:'+await listen(app);
  const headers={origin,'content-type':'application/json'};
  async function api(route,body,method=body?'POST':'GET'){
    const res=await fetch(origin+'/api/v1/'+route,{method,headers,body:JSON.stringify(body)});
    if(res.headers.has('set-cookie'))headers.cookie=res.headers.get('set-cookie').split(';')[0];
    const data=await res.json();
    if(data.csrf)headers['x-insight-csrf']=data.csrf;
    return {status:res.status,...data};
  }
  const login=()=>api('session',{code:app.launchURL().split('bootstrap=')[1]});
  const check=()=>api('providers/ollama/check',{});
  const preview=(question='营收增速降 200 bp')=>api('ai/preview',{task:'plan',question,providerId:'ollama',contextDigest:'b'.repeat(64)});
  const confirm=({ticket,requestId},task='plan')=>api('ai/'+task,{ticket,requestId});
  function close(){for(const s of [app,upstream]){s.close();s.closeAllConnections();}}
  return {app,api,login,check,preview,confirm,close,requests,calls,state,ollama};
}
module.exports=fixture;
