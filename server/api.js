'use strict';
const {randomUUID}=require('node:crypto');
const linked=require('../js/linked');
const {annual}=require('../js/fin-core');
const {limits,Fault,check,exact,secret,matches,read,authorize}=require('./policy');
const {prepare,execute}=require('./tasks');

function createApi({scriptToken,mockPort,ollama,cloud,cloudTimeoutMs=30000,timeoutMs=limits.timeoutMs,now=Date.now,offline=false}={}){
  if(scriptToken&&!/^[A-Za-z0-9_-]{32,128}$/.test(scriptToken))throw Error('Invalid INSIGHT_SCRIPT_TOKEN');
  if(mockPort!==undefined&&(!Number.isInteger(mockPort)||mockPort<1||mockPort>65535))throw Error('Invalid mock port');
  if(ollama&&(!offline||mockPort))throw Error('Ollama requires an isolated offline gateway');
  if(cloud&&(offline||ollama||mockPort))throw Error('Isolate cloud mode');
  const adapter=cloud||ollama;
  let checking=false;
  const bootstrap=secret(),expires=now()+60000;
  let session=null,expiryTimer=null;
  const log=[];
  function cancel(job){
    if(!job)return;
    clearTimeout(job.expiry);
    if(job.controller)job.controller.abort(new Fault(409,'CANCELLED'));
    else session.job=null;
  }
  function dispose(){
    clearTimeout(expiryTimer);
    cancel(session?.job);
    session=null;
  }
  function authenticated(req){
    const prefix='insight_session_'+req.socket.localPort+'=';
    const cookie=(req.headers.cookie||'').split(/;\s*/).find(x=>x.startsWith(prefix));
    check(session&&now()<session.expires&&matches(cookie?.slice(prefix.length),session.id),401,'SESSION');
    return session;
  }
  function providers(){
    if(cloud){
      const info=cloud.capabilities();
      return {mode:'cloud',offline:false,limits:{...limits,timeoutMs:cloudTimeoutMs,cloudBudget:info.budget.capNano/1e9},providers:[info]};
    }
    if(ollama)return {mode:'local',offline,limits,providers:[ollama.capabilities()]};
    return {mode:mockPort?'mock':'off',offline,limits,
      providers:mockPort?[{providerId:'mock',modelAlias:'mock-v1',ready:true,tasks:['plan','explain']}]:[]};
  }
  async function task(s,route,input,res){
    check(mockPort||adapter,403,'AI_DISABLED');
    check(!checking,429,'BUSY');
    const old=s.job;
    if(route==='preview'){
      check(!old?.promise,429,'BUSY');
      cancel(old);
      const provider=adapter?.capabilities();
      if(cloud){
        check(input?.nonSensitive===true,403,'LOCAL_ONLY');
        const {nonSensitive,...rest}=input;
        input=rest;
      }
      if(provider)check(provider.ready,409,'CHECK_MODEL');
      const job={...prepare(input,provider),requestId:randomUUID(),ticket:secret(),expires:now()+limits.ticketSeconds*1000};
      if(cloud)job.quote=cloud.quote();
      job.expiry=setTimeout(()=>{
        if(s.job===job&&!job.promise)s.job=null;
      },limits.ticketSeconds*1000).unref();
      s.job=job;
      return {requestId:job.requestId,ticket:job.ticket,expires:job.expires,body:job.body,
        contextDigest:job.contextDigest,providerId:job.providerId,modelAlias:job.model,digest:job.digest,costUpperBound:job.quote?.limitNano/1e9||0,...(cloud?{quote:job.quote,endpoint:provider.endpoint}:{})};
    }
    check(exact(input,['requestId','ticket']),400,'CONFIRM_FORMAT');
    check(old&&old.task===route&&old.requestId===input.requestId&&matches(input.ticket,old.ticket),409,'TICKET');
    // No await between checking and consuming. A concurrent duplicate joins this operation.
    if(old.promise)return old.promise;
    if(now()>=old.expires){s.job=null;throw new Fault(409,'EXPIRED');}
    check(!res.destroyed,409,'CANCELLED');
    clearTimeout(old.expiry);
    old.controller=new AbortController();
    const abort=()=>{if(!res.writableEnded)cancel(old);};
    res.once('close',abort);
    const start=now();
    old.promise=execute(old,mockPort,cloud?cloudTimeoutMs:timeoutMs,adapter).finally(()=>{
      res.off('close',abort);
      if(s.job===old)s.job=null;
    });
    let status='OK',tokens=null;
    try{const result=await old.promise;tokens=result.tokens??null;return result;}
    catch(e){status=e.code;e.requestId=old.requestId;throw e;}
    finally{
      log.push({requestId:old.requestId,task:route,elapsedMs:now()-start,status,...(adapter?{tokens:old.receipt?.usage.total??tokens}:{})});
      if(log.length>100)log.shift();
    }
  }
  async function handle(req,res){
    const path=req.url.slice('/api/v1'.length),method=req.method,h=req.headers;
    const route=method+' '+path;
    if(route==='GET /health')return {ok:true};
    const valuation=route==='POST /valuations';
    const caller=authorize(req,'http://127.0.0.1:'+req.socket.localPort,scriptToken,valuation);
    if(method==='POST'){
      check(/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type']||'')&&!h['content-encoding'],400,'JSON_REQUIRED');
    }
    if(route==='POST /session'){
      const input=await read(req,1024);
      check(!session&&now()<expires&&exact(input,['code'])&&matches(input.code,bootstrap),401,'BOOTSTRAP');
      session={id:secret(),csrf:secret(),expires:now()+1800000,job:null};
      expiryTimer=setTimeout(dispose,1800000).unref();
      res.setHeader('Set-Cookie','insight_session_'+req.socket.localPort+'='+session.id+'; Path=/api/v1; HttpOnly; SameSite=Strict; Max-Age=1800');
      return {csrf:session.csrf,expires:session.expires};
    }
    const s=caller==='script'?null:authenticated(req);
    if(route==='GET /session'){
      check(h['x-insight-session']==='resume',403,'SESSION_HEADER');
      return {csrf:s.csrf,expires:s.expires};
    }
    if(route==='GET /providers')return providers();
    if(s)check(matches(h['x-insight-csrf'],s.csrf),403,'CSRF');
    if(method==='DELETE'&&/^\/requests\/[a-f0-9-]{36}$/.test(path)){
      check(s.job&&s.job.requestId===path.slice(10),409,'UNKNOWN_REQUEST');
      cancel(s.job);
      return {cancelled:true};
    }
    if(route==='POST /providers/ollama/check'){
      check(ollama,403,'AI_DISABLED');
      check(exact(await read(req,128),[]),400,'CHECK_FORMAT');
      check(s===authenticated(req),401,'SESSION');
      check(!s.job?.promise&&!checking,429,'BUSY');
      cancel(s.job);checking=true;
      try{return await ollama.health();}finally{checking=false;}
    }
    if(route==='POST /context/reset'){
      check(exact(await read(req,128),[]),400,'RESET_FORMAT');
      cancel(s.job);
      return {reset:true};
    }
    const ai=method==='POST'&&/^\/ai\/(preview|plan|explain)$/.exec(path);
    check(valuation||ai,404,'NOT_FOUND');
    const input=await read(req,limits.requestBytes);
    if(s)check(s===authenticated(req),401,'SESSION');
    if(valuation){
      if(input?.engineVersion===linked.linked||input?.engineVersion===linked.capital){
        const result=linked.run(input);
        check(result.ok,422,result.diagnostics[0]);
        return result;
      }
      const result=annual(input);
      check(result.ok,422,result.diagnostics[0]);
      return {...result,waccSource:'caller'};
    }
    return task(s,ai[1],input,res);
  }
  return {handle,bootstrap,dispose};
}
module.exports={createApi};
