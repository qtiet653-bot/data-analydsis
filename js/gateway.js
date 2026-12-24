// Local API only. No key, ticket, prompt or model result in durable browser storage.
(function(){
  'use strict';
  const flags=document.documentElement.dataset;
  const offline=flags.offline==='true';
  const enabled=location.protocol==='http:'&&location.hostname==='127.0.0.1'&&
    !flags.demoOnly&&!new URLSearchParams(location.search).has('demo');
  const match=enabled&&/^#bootstrap=([A-Za-z0-9_-]{43})$/.exec(location.hash);
  let revision=0, pending=null, session=null;
  async function call(path,method,body,csrf){
    if(!enabled)throw Error('GATEWAY_UNAVAILABLE');
    const headers={};
    if(csrf)headers['X-Insight-CSRF']=csrf;
    if(body!==undefined)headers['Content-Type']='application/json';
    if(path==='/session'&&method==='GET')headers['X-Insight-Session']='resume';
    const res=await fetch('/api/v1'+path,{method,headers,body:JSON.stringify(body),
      credentials:'same-origin',mode:'same-origin',redirect:'error',cache:'no-store'});
    const result=await res.json();
    if(!res.ok)throw Object.assign(Error(result.code),result);
    return result;
  }
  if(match){
    history.replaceState(null,'',location.pathname+location.search);
    session=call('/session','POST',{code:match[1]}).catch(()=>null);
  }
  async function request(path,method,body){
    if(!session)session=call('/session','GET').catch(()=>null);
    const auth=await session;
    if(!auth){session=null;throw Error('SESSION');}
    try{return await call(path,method,body,auth.csrf);}
    catch(e){if(e.code==='SESSION')session=null;throw e;}
  }
  async function preview(input){
    if(pending)throw Error('BUSY');
    const op={revision,task:input.task};
    const draft=structuredClone(input);
    pending=op;
    try{
      const item=await request('/ai/preview','POST',draft);
      if(op.revision!==revision){
        await request('/requests/'+item.requestId,'DELETE').catch(()=>{});
        throw Error('STALE_CONTEXT');
      }
      Object.assign(op,{id:item.requestId,ticket:item.ticket,digest:item.contextDigest});
      return Object.freeze(item);
    }catch(e){if(pending===op)pending=null;throw e;}
  }
  async function confirm(id,digest){
    const op=pending;
    if(!op?.id||id!==op.id||op.digest!==digest||op.running)throw Error('STALE_CONTEXT');
    op.running=true;
    try{
      const result=await request('/ai/'+op.task,'POST',{requestId:id,ticket:op.ticket});
      if(op.revision!==revision||result.contextDigest!==digest||result.requestId!==id)throw Error('STALE_CONTEXT');
      return result;
    }finally{if(pending===op)pending=null;}
  }
  function invalidate(){
    revision++;
    const op=pending;
    pending=null;
    if(op?.id)return request('/requests/'+op.id,'DELETE').catch(()=>null);
    return Promise.resolve();
  }
  window.addEventListener('pagehide',invalidate);
  window.InsightGateway=Object.freeze({offline,
    checkOllama:()=>request('/providers/ollama/check','POST',{}),
    providers:()=>request('/providers','GET'),valuation:input=>request('/valuations','POST',input),
    preview,confirm,invalidate});
})();
