'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {once}=require('node:events');
const {createServer}=require('../server');
const {watch,browserPath}=require('../server/browser-launch');
const {fixture}=require('./pr9-fixture.cjs');
const source=require('node:fs').readFileSync(require.resolve('../js/gateway.js'),'utf8');

async function simulate(t,{cloud=false,drop=false,missing=false,expired=false,wrongOrigin=false}={}){
  let now=Date.now();
  const f=cloud?await fixture():null;
  const s=f?.app||createServer({offline:true,now:()=>now});
  t.after(()=>{if(f)f.close();else{s.close();s.closeAllConnections();}});
  const log=[],traffic=[];
  watch(s,line=>log.push(line));
  if(!f){s.listen(0,'127.0.0.1');await once(s,'listening');}
  const location=new URL(s.launchURL());
  location.search=cloud?'?cloudStart=1':'?sessionCheck=1';
  if(missing)location.hash='';
  if(expired)now+=61000;
  const page=await fetch(location);
  assert.equal(page.status,200);await page.text();
  const window={addEventListener(){}};
  const shown=Promise.withResolvers();
  const document={documentElement:{dataset:cloud?{cloud:'deepseek'}:{offline:'true'}},
    createElement:()=>({style:{},showModal(){shown.resolve(this.textContent);}}),body:{append(){}}};
  let cookie='';
  const request=async(path,opts)=>{
    assert.ok(['/api/v1/session','/api/v1/providers'].includes(path));
    traffic.push(opts.method+' '+path);
    const headers={...opts.headers,'sec-fetch-site':'same-origin'};
    if(opts.method==='POST')headers.origin=wrongOrigin?'null':location.origin;
    if(cookie&&!drop)headers.cookie=cookie;
    const r=await fetch(location.origin+path,{...opts,headers});
    if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];
    return r;
  };
  vm.runInNewContext(source,{window,location,document,URLSearchParams,fetch:request,structuredClone,
    history:{replaceState(a,b,v){location.href=new URL(v,location).href;}}});
  assert.equal(location.hash,'');
  if(!cloud)assert.match(await shown.promise,drop||missing||expired||wrongOrigin?/检查失败/:/检查通过/);
  else{
    assert.equal((await window.InsightGateway.providers()).mode,'cloud');
    assert.equal(f.calls.length,0);
  }
  assert.ok(log.every(line=>/^(LOGIN \d{3}|PASS SESSION|PASS PROVIDERS|S01 NO_LOGIN_REQUEST|S03 COOKIE_NOT_RETURNED)$/.test(line)));
  return {log,traffic};
}
test('Login01 direct login, cookie round trip and provider check',async t=>{
  const s=await simulate(t);
  assert.deepEqual(s.log,['LOGIN 200','PASS SESSION','PASS PROVIDERS']);
  assert.deepEqual(s.traffic,['POST /api/v1/session','GET /api/v1/session','GET /api/v1/providers']);
});
test('Login02 missing fragment does not create a new login',async t=>{
  assert.deepEqual((await simulate(t,{missing:true})).log,['S01 NO_LOGIN_REQUEST']);
});
test('Login03 expired or cross-origin login remains rejected',async t=>{
  assert.deepEqual((await simulate(t,{expired:true})).log,['LOGIN 401']);
  assert.deepEqual((await simulate(t,{wrongOrigin:true})).log,['LOGIN 403']);
});
test('Login04 missing return cookie is diagnosed separately',async t=>{
  assert.deepEqual((await simulate(t,{drop:true})).log,['LOGIN 200','S03 COOKIE_NOT_RETURNED']);
});
test('Login05 cloud launch checks session without model traffic',async t=>{
  assert.deepEqual((await simulate(t,{cloud:true})).log,['LOGIN 200','PASS SESSION','PASS PROVIDERS']);
});
test('Login06 prefer Chrome and then Edge, no shell fallback',()=>{
  const env={ProgramFiles:'C:\\Program Files',LOCALAPPDATA:'C:\\Local'};
  assert.match(browserPath(env,x=>x.endsWith('msedge.exe')||x.startsWith(env.LOCALAPPDATA)),/chrome\.exe$/);
  assert.match(browserPath(env,x=>x.endsWith('msedge.exe')),/msedge\.exe$/);
  assert.equal(browserPath(env,()=>false),undefined);
});
