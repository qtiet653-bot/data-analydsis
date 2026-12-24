'use strict';
const {randomBytes,timingSafeEqual}=require('node:crypto');
const limits=Object.freeze({question:500,requestBytes:16384,responseBytes:65536,
  outputTokens:256,concurrent:1,ticketSeconds:60,timeoutMs:90000,cloudBudget:0});
const secret=()=>randomBytes(32).toString('base64url');
function matches(value,expected){
  if(typeof value!=='string'||!expected) return false;
  const a=Buffer.from(value),b=Buffer.from(expected);
  return a.length===b.length&&timingSafeEqual(a,b);
}
class Fault extends Error {
  constructor(status,code,field=null){super(code); Object.assign(this,{status,code,field});}
}
function check(condition,status,code,field){if(!condition)throw new Fault(status,code,field);}
function exact(obj,keys){
  return !!obj&&typeof obj==='object'&&!Array.isArray(obj)&&
    Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
}
// JSON.parse validates grammar. Walk the already valid tokens to reject duplicate
// object keys (including escaped spellings), excessive nesting and overflow.
function parse(bytes){
  try{
    const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    const value=JSON.parse(text);
    const stack=[];
    for(const m of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\]]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/gs)){
      const t=m[0];
      if(t==='{'||t==='['){
        if(stack.length>=24)throw Error();
        stack.push(new Set());
      }else if(t==='}'||t===']')stack.pop();
      else if(t[0]==='"'){
        if(/^\s*:/.test(text.slice(m.index+t.length))){
          const key=JSON.parse(t),seen=stack.at(-1);
          if(seen.has(key))throw Error();
          seen.add(key);
        }
      }else if(!Number.isFinite(Number(t)))throw Error();
    }
    return value;
  }catch{throw new Fault(400,'INVALID_JSON');}
}
async function read(stream,max){
  check(!(Number(stream.headers['content-length'])>max),413,'TOO_LARGE');
  let size=0;const chunks=[];
  for await(const buf of stream.iterator({destroyOnReturn:false})){
    size+=buf.length;
    check(size<=max,413,'TOO_LARGE');
    chunks.push(buf);
  }
  return parse(Buffer.concat(chunks));
}
function sameOrigin(req,origin){
  const h=req.headers;
  check(!h['sec-fetch-site']||h['sec-fetch-site']==='same-origin',403,'ORIGIN');
  check(h.origin===origin||(req.method==='GET'&&!h.origin&&h['sec-fetch-site']==='same-origin'),403,'ORIGIN');
}
function authorize(req,origin,token,valuation){
  const h=req.headers;
  if(h.authorization!==undefined){
    check(valuation&&token&&matches(h.authorization,'Bearer '+token)&&
      !Object.keys(h).some(k=>k.startsWith('sec-fetch-')||['origin','referer','cookie'].includes(k)),403,'SCRIPT_DENIED');
    return 'script';
  }
  sameOrigin(req,origin);
  return 'browser';
}
module.exports={Fault,limits,secret,matches,check,exact,parse,read,authorize};
