'use strict';
const http=require('node:http');
const {check,read,Fault,limits}=require('../policy');
const allowed=name=>typeof name==='string'&&name.length<=120&&
  /^(?:[a-zA-Z0-9][\w.-]*\/)?[a-zA-Z0-9][\w.-]*:[a-zA-Z0-9][\w.-]*$/.test(name)&&
  !/cloud|remote|\.\./i.test(name);
function local(meta){
  return meta&&typeof meta==='object'&&!Object.keys(meta).some(k=>/^(remote|cloud)/i.test(k)&&meta[k]);
}
// Only the test harness injects a port. The app never accepts URLs or HTTP headers.
function createOllama(model,port=11434){
  check(allowed(model),400,'MODEL_NAME');
  let identity=null;
  function request(path,body,signal,max){
    return new Promise((resolve,reject)=>{
      const req=http.request({host:'127.0.0.1',port,agent:false,path,signal,method:body?'POST':'GET',
        headers:body?{'content-type':'application/json','content-length':Buffer.byteLength(body)}:{}},async res=>{
        try{
          check(res.statusCode===200&&/^application\/json(?:;|$)/i.test(res.headers['content-type']||''),502,'OLLAMA_RESPONSE');
          resolve(await read(res,max));
        }catch(e){res.destroy();reject(e);}
      });
      req.on('error',()=>reject(new Fault(502,'OLLAMA_UNAVAILABLE')));
      req.end(body);
    });
  }
  async function inspect(signal){
    const tags=await request('/api/tags',null,signal,512*1024);
    const item=Array.isArray(tags?.models)&&tags.models.find(x=>x?.name===model);
    check(item,422,'MODEL_MISSING');
    check(local(item)&&local(item.details)&&/^[a-f0-9]{64}$/.test(item.digest)&&item.size>0,403,'MODEL_NOT_LOCAL');
    const info=await request('/api/show',JSON.stringify({model}),signal,1024*1024);
    check(local(info)&&local(info.details)&&info.model_info&&Object.keys(info.model_info).length>0&&
      !/^(?:from|remote)\s+.*(?:https?:|:cloud|ollama\.com)/im.test(info.modelfile||''),403,'MODEL_NOT_LOCAL');
    check(Array.isArray(info.capabilities)&&info.capabilities.includes('completion'),422,'MODEL_CAPABILITY');
    return item.digest;
  }
  function capabilities(){
    return {providerId:'ollama',modelAlias:model,tasks:['plan','explain'],ready:!!identity,
      digest:identity?.digest,version:identity?.version};
  }
  async function health(){
    identity=null;
    const signal=AbortSignal.timeout(10000);
    try{
      const digest=await inspect(signal);
      const v=await request('/api/version',null,signal,4096);
      check(typeof v.version==='string'&&/^[\w.+-]{1,60}$/.test(v.version),502,'OLLAMA_RESPONSE');
      identity={digest,version:v.version};
      return capabilities();
    }catch(e){if(signal.aborted)throw new Fault(504,'TIMEOUT');throw e;}
  }
  async function complete(job,signal){
    check(identity&&job.digest===identity.digest,409,'MODEL_CHANGED');
    if(await inspect(signal)!==job.digest){identity=null;throw new Fault(409,'MODEL_CHANGED');}
    signal.throwIfAborted();
    return request('/v1/chat/completions',job.body,signal,limits.responseBytes);
  }
  return Object.freeze({capabilities,health,complete});
}
module.exports={createOllama};
