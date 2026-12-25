'use strict';
const https=require('node:https');
const {check,Fault,read,limits}=require('../policy');
const {prices,accounting}=require('../budget');
const endpoint='https://api.deepseek.com/chat/completions';
const errors=new Map([[400,'CLOUD_FORMAT'],[401,'CLOUD_AUTH'],[403,'CLOUD_AUTH'],[402,'CLOUD_BALANCE'],
  [404,'CLOUD_MODEL'],[422,'CLOUD_MODEL'],[429,'CLOUD_RATE']]);
function send(options,body){
  return new Promise((resolve,reject)=>{
    const req=https.request(options,async res=>{
      try{
        check(res.statusCode===200,502,errors.get(res.statusCode)||'CLOUD_HTTP');
        check(/^application\/json(?:;|$)/i.test(res.headers['content-type']||''),502,'CLOUD_RESPONSE');
        resolve(await read(res,limits.responseBytes));
      }catch(e){res.destroy();reject(e);}
    });
    req.once('error',()=>reject(new Fault(502,'CLOUD_NETWORK')));
    req.end(body);
  });
}
// Only test code supplies a transport. The browser cannot supply URLs or headers.
function createDeepSeek({key,model,ledger,transport=send}){
  check(Object.hasOwn(prices,model),400,'MODEL_NAME');
  check(typeof key==='string'&&/^[A-Za-z0-9_-]{16,256}$/.test(key),400,'CLOUD_KEY');
  const capabilities=()=>({providerId:'deepseek',modelAlias:model,endpoint,ready:true,
    tasks:['plan','explain'],rates:prices[model],budget:ledger.status()});
  function quote(){return ledger.quote(model);}
  async function complete(job,signal){
    signal.throwIfAborted();
    check(job.model===model&&job.quote.model===model,409,'REQUOTE');
    ledger.reserve(job.requestId,job.quote);
    // Persist the reservation before writing anything. Ambiguous failures remain blocked.
    let reply;
    try{
      reply=await transport({protocol:'https:',hostname:'api.deepseek.com',port:443,
        path:'/chat/completions',method:'POST',agent:false,rejectUnauthorized:true,signal,
        headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Content-Length':Buffer.byteLength(job.body)}},job.body);
    }catch(e){
      if(e instanceof Fault&&[...errors.values()].includes(e.code)){
        ledger.settle(job.requestId,0,0);
        throw e;
      }
      throw new Fault(502,'REVIEW_REQUIRED');
    }
    check(reply?.model===model,502,'CLOUD_ID');
    // Charge valid usage even if the generated JSON is rejected later.
    const usage=accounting(reply.usage,prices[model]);
    const budget=ledger.settle(job.requestId,usage.costNano,usage.total);
    job.receipt={usage,budget};
    return reply;
  }
  return Object.freeze({capabilities,health:capabilities,quote,complete});
}
module.exports={createDeepSeek,send};
