'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {once}=require('node:events');
const {createServer}=require('../server');
const {manifest,load}=require('../server/static');
const {annual}=require('../js/fin-core');
const {secret}=require('../server/policy');
const root=path.resolve(__dirname,'..');
const valuation={schemaVersion:1,engineVersion:'annual-v1',terminalGrowth:.02,
  base:{currency:'CNY',fiscalYear:2025,netDebt:0,shares:10,revenue:100,wacc:.1,debtCoverage:'reportedTotal',proxyConfirmed:false},
  years:[{growth:.02,ebitMargin:.15,taxRate:.25,daRatio:.03,capexRatio:.04,nwcRatio:.05}]};
const plan={task:'plan',contextDigest:'a'.repeat(64),providerId:'mock',question:'营收增速下降 200 bp'};
const candidate={tool:'dcf.scenario',args:{growthBp:-200,marginBp:0}};
const ticket=({requestId,ticket})=>({requestId,ticket});
const reply=value=>JSON.stringify({model:'mock-v1',choices:[{finish_reason:'stop',message:{content:typeof value==='string'?value:JSON.stringify(value)}}]});
async function listen(t,server){
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.close();server.closeAllConnections();});
  return server.address().port;
}
async function setup(t,opts={},upstream){
  let time=Date.now();
  const sent=[];
  if(upstream)opts.mockPort=await listen(t,http.createServer(async(req,res)=>{
    let body='';for await(const buf of req)body+=buf;
    sent.push({url:req.url,headers:req.headers,body});
    res.setHeader('content-type','application/json');
    upstream(res,sent.length);
  }));
  const server=createServer({...opts,now:()=>time});
  const port=await listen(t,server),origin='http://127.0.0.1:'+port;
  const code=server.launchURL().split('bootstrap=')[1];
  function raw(url,method='GET',body,headers={}){
    const data=body===undefined?undefined:typeof body==='string'?body:JSON.stringify(body);
    return new Promise((resolve,reject)=>{
      const req=http.request({host:'127.0.0.1',port,method,path:url,headers:{...(data===undefined?{}:{'content-type':'application/json'}),...headers}},async res=>{
        const chunks=[];for await(const chunk of res)chunks.push(chunk);
        const text=Buffer.concat(chunks).toString();
        resolve({status:res.statusCode,headers:res.headers,text,json:()=>JSON.parse(text)});
      });
      req.on('error',reject);req.end(data);
    });
  }
  const headers={origin};
  const api=(route,body,method=body===undefined?'GET':'POST',more={})=>raw('/api/v1/'+route,method,body,{...headers,...more});
  async function login(){
    const r=await api('session',{code});assert.equal(r.status,200);
    const cookie=r.headers['set-cookie'][0];
    assert.match(cookie,/HttpOnly; SameSite=Strict/);
    headers.cookie=cookie.split(';')[0];headers['x-insight-csrf']=r.json().csrf;
    return r;
  }
  async function preview(input=plan){
    const r=await api('ai/preview',input);
    assert.equal(r.status,200,r.text);return r.json();
  }
  return {raw,api,login,preview,code,headers,sent,origin,advance:ms=>time+=ms};
}
test('G01 explicit assets, no arbitrary repository files, malformed paths, host or method',async t=>{
  const {raw}=await setup(t);
  for(const name of manifest){
    const r=await raw('/'+encodeURI(name),'HEAD');assert.equal(r.status,200,name);
    assert.equal(Number(r.headers['content-length']),fs.statSync(path.join(root,name)).size);
  }
  for(const name of ['.git/config','server.js','server/api.js','server/public.json','.env','log.txt','backup.json','../index.html','%2e%2e/index.html','js%5capp.js','samples/other.log','demo/demo-pack.json','tools/pr7-check.cjs']){
    assert.equal((await raw('/'+name)).status,404,name);
  }
  assert.equal((await raw('/%ef')).status,400);
  assert.equal((await raw('/','POST')).status,405);
  assert.equal((await raw('/','GET',undefined,{host:'localhost:8931'})).status,403);
  assert.equal((await raw('/index.html?demo=1')).status,403);
});
test('G02 symlink or Windows junction on manifest path fails closed',t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'insight-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.symlinkSync(path.join(root,'assets'),path.join(dir,'assets'),'junction');
  assert.throws(()=>load(dir,false,false),/symlink/);
});
test('G03 demo server has no API, no unscoped workspace or remote packs',async t=>{
  const {raw}=await setup(t,{demo:true});
  for(const url of ['/','/demo/','/index.html?demo=demo/demo-fin.json','/demo/demo-pack.json'])assert.equal((await raw(url)).status,200);
  for(const url of ['/index.html','/index.html?demo=https://example.org','/api/v1/health','/api/v1/session'])assert.ok((await raw(url)).status>=400);
});
test('G04 health is minimal, AI and script token are disabled by default',async t=>{
  const {api,raw,login}=await setup(t);
  const r=await raw('/api/v1/health');assert.deepEqual(r.json(),{ok:true});
  assert.equal(r.headers['cache-control'],'no-store');assert.equal(r.headers['access-control-allow-origin'],undefined);
  assert.equal((await api('providers')).status,401);
  assert.equal((await raw('/api/v1/valuations','POST',valuation,{authorization:'Bearer '+secret()})).status,403);
  await login();const p=(await api('providers')).json();
  assert.equal(p.mode,'off');assert.equal(p.limits.cloudBudget,0);assert.deepEqual(p.providers,[]);
  assert.equal((await api('ai/preview',plan)).status,403);
});
test('G05 bootstrap once, session resume and expiry, origin and CSRF',async t=>{
  const {api,code,login,advance,headers}=await setup(t);
  assert.equal((await api('session',{code:'wrong'})).status,401);
  assert.equal((await api('session',{code},'POST',{origin:'null'})).status,403);
  await login();
  assert.equal((await api('session',{code})).status,401);
  assert.equal((await api('session')).status,403);
  assert.equal((await api('session',undefined,'GET',{'x-insight-session':'resume'})).json().csrf,headers['x-insight-csrf']);
  for(const h of [{origin:'https://example.org'},{'sec-fetch-site':'cross-site'},{'x-insight-csrf':''}]){
    assert.equal((await api('valuations',valuation,'POST',h)).status,403);
  }
  advance(1800000);assert.equal((await api('providers')).status,401);
  const b=await setup(t);b.advance(60000);assert.equal((await b.api('session',{code:b.code})).status,401);
});
test('G06 calculation only for an explicitly enabled non-browser script',async t=>{
  const token=secret(),{raw,origin}=await setup(t,{scriptToken:token});
  const post=(route,more)=>raw('/api/v1/'+route,'POST',valuation,{authorization:'Bearer '+token,...more});
  assert.equal((await post('valuations')).status,200);
  for(const h of [{origin},{cookie:'a=b'},{'sec-fetch-site':'none'},{referer:origin},{authorization:'Bearer x'}])
    assert.equal((await post('valuations',h)).status,403);
  for(const route of ['providers','session','ai/preview','ai/plan','ai/explain','projects'])assert.equal((await post(route)).status,403);
});
test('G07 exact annual-v1 reuse including partial outputs, review and caller WACC',async t=>{
  const {api,login}=await setup(t);await login();
  for(const b of [{},{netDebt:null,debtCoverage:'unknown'},{shares:null}]){
    const input={...valuation,base:{...valuation.base,...b}};
    const r=await api('valuations',input);assert.equal(r.status,200);
    assert.deepEqual(r.json(),{...annual(input),waccSource:'caller'});
  }
  for(const item of [{...valuation,source:'x'},{...valuation,terminalGrowth:.1},{...valuation,years:[]}]){
    const r=await api('valuations',item);assert.equal(r.status,422);
    assert.deepEqual(Object.keys(r.json()),['requestId','code','field','retryable']);
  }
});
test('G08 reject duplicate keys, overflow, invalid type, deep and oversized bodies',async t=>{
  const {api,login}=await setup(t);await login();
  for(const bad of ['{}{}','{"x":1,"x":2}','{"a":[{"a":1,"\\u0061":2}]}','[1e400]','['.repeat(30)+']'.repeat(30)]){
    assert.equal((await api('valuations',bad)).status,400,bad);
  }
  assert.equal((await api('valuations',valuation,'POST',{'content-type':'text/plain'})).status,400);
  assert.equal((await api('valuations','测'.repeat(6000))).status,413);
});
test('G09 closed request, no disclosure before confirmation, no delivery after cancellation',async t=>{
  const {api,login,preview,sent}=await setup(t,{},res=>res.end(reply(candidate)));await login();
  for(const change of [{url:'https://example.org'},{headers:{}},{projectName:'test'},{ds:{}},{question:'a'.repeat(501)},{providerId:'remote'},{contextDigest:'wrong'}]){
    assert.ok((await api('ai/preview',{...plan,...change})).status>=400);
  }
  const item=await preview();assert.equal(sent.length,0);
  assert.equal((await api('requests/'+item.requestId,undefined,'DELETE')).status,200);
  assert.equal((await api('ai/plan',ticket(item))).status,409);
  assert.equal(sent.length,0);
});
test('G10 ticket binds context, task and exact body, no forwarding caller headers',async t=>{
  const {api,login,preview,sent,advance}=await setup(t,{},res=>res.end(reply(candidate)));await login();
  const a=await preview();advance(60000);
  assert.equal((await api('ai/plan',ticket(a))).status,409);
  const b=await preview(),c=await preview({...plan,contextDigest:'b'.repeat(64)});
  assert.equal((await api('ai/plan',ticket(b))).status,409);
  assert.equal((await api('ai/explain',ticket(c))).status,409);
  assert.equal((await api('ai/plan',{...ticket(c),model:'other'})).status,400);
  assert.equal(sent.length,0);
  const r=await api('ai/plan',ticket(c),'POST',{'x-custom':'private'});
  assert.deepEqual(r.json().candidate,candidate);assert.equal(r.json().requiresConfirmation,true);
  assert.equal(sent.length,1);assert.equal(sent[0].body,c.body);
  assert.equal(sent[0].url,'/v1/chat/completions');
  assert.ok(!c.body.includes(c.contextDigest));assert.equal(JSON.parse(c.body).max_tokens,256);
  for(const k of ['cookie','authorization','x-insight-csrf','x-custom','origin'])assert.equal(sent[0].headers[k],undefined);
  assert.equal((await api('ai/plan',ticket(c))).status,409);assert.equal(sent.length,1);
});
test('G11 concurrent confirmations share one upstream, second preview is throttled',async t=>{
  const started=Promise.withResolvers();
  const {api,login,preview,sent}=await setup(t,{},res=>started.resolve(res));await login();
  const p=ticket(await preview()),first=api('ai/plan',p);
  const res=await started.promise;
  const second=api('ai/plan',p);
  assert.equal((await api('ai/preview',plan)).status,429);
  res.end(reply(candidate));
  assert.deepEqual((await first).json(),(await second).json());assert.equal(sent.length,1);
});
test('G12 abort an active HTTP call, invalidate current context and refuse replays',async t=>{
  const started=Promise.withResolvers();
  const {api,login,preview,sent}=await setup(t,{},res=>started.resolve(res));await login();
  const p=ticket(await preview()),first=api('ai/plan',p);
  const closed=once(await started.promise,'close');
  assert.equal((await api('requests/'+p.requestId,undefined,'DELETE')).status,200);
  assert.equal((await first).status,409);await closed;
  const next=await preview();await api('context/reset',{});
  assert.equal((await api('ai/plan',ticket(next))).status,409);
  assert.equal(sent.length,1);
});
test('G13 timed out request cannot be retried without new authorization',async t=>{
  const {api,login,preview,sent}=await setup(t,{timeoutMs:150},()=>{});await login();
  const p=ticket(await preview());
  const timed=await api('ai/plan',p);assert.equal(timed.status,504);assert.equal(timed.json().requestId,p.requestId);
  assert.equal((await api('ai/plan',p)).status,409);assert.equal(sent.length,1);
});
test('G14 no redirects, no oversize responses, no extra fields, malformed or unsafe candidates',async t=>{
  const replies=[null,'x'.repeat(65537),reply({...candidate,text:'secret'}),reply('{"tool":"x","tool":"x"}'),
    reply({...candidate,args:{growthBp:600,marginBp:0}}),reply('<script>secret</script>'),reply({...candidate,args:{growthBp:0,marginBp:0}})];
  const {api,login,preview,sent}=await setup(t,{},(res,i)=>{
    if(i===1)res.writeHead(307,{location:'/other'});
    res.end(replies[i-1]||'');
  });await login();
  for(const _ of replies){
    const r=await api('ai/plan',ticket(await preview()));
    assert.equal(r.status,502);assert.doesNotMatch(r.text,/secret/);
  }
  assert.equal(sent.length,replies.length);
});
test('G15 explanation facts must reconcile, be anonymous and have the same basis',async t=>{
  const facts={dNopat:-10,dDa:-2,dCapex:-6,dNwc:-9,dFcff:3};
  const template={reason:'cash_offset',factIds:Object.keys(facts)};
  const {api,login,preview}=await setup(t,{},res=>res.end(reply(template)));await login();
  const input={providerId:'mock',task:'explain',facts,sameBasis:true,contextDigest:plan.contextDigest};
  for(const change of [{sameBasis:false},{facts:{...facts,dFcff:1}},{facts:{...facts,name:'x'}},{facts:{dPerShare:2}}])
    assert.equal((await api('ai/preview',{...input,...change})).status,422);
  const p=await preview(input);assert.ok(!p.body.includes('-10'));
  assert.deepEqual((await api('ai/explain',ticket(p))).json().template,template);
  const other=await preview({...input,facts:{dPerShare:-99}});
  assert.equal((await api('ai/explain',ticket(other))).status,502);
});
test('G16 strict offline rejects network imports before fetch, and keeps local assets',async t=>{
  const {raw}=await setup(t,{offline:true});
  const page=await raw('/');assert.match(page.headers['content-security-policy'],/connect-src 'self'$/);
  assert.match(page.text,/data-offline="true"/);
  const window={InsightGateway:{offline:true}};let requests=0;
  vm.runInNewContext(fs.readFileSync(path.join(root,'js/imp-fetch.js'),'utf8'),{window,fetch:()=>requests++});
  for(const name of ['fetchModel','fetchQuote','fetchFinancials','fetchUrl'])await assert.rejects(window.Get[name](),/严格离线/);
  assert.equal(requests,0);
});
test('G17 CSV formulas are inert and numeric negatives stay numbers',()=>{
  const window={};vm.runInNewContext(fs.readFileSync(path.join(root,'js/export.js'),'utf8'),{window});
  assert.equal(window.Export.toCSV(['=formula','+x','@x'],[[-12,'-1.5',' -x']]),"'=formula,'+x,'@x\r\n-12,-1.5,' -x");
});
test('G18 gateway client through loopback: exchange, resume, valuation and stale response',async t=>{
  const server=await setup(t,{},res=>res.end(reply(candidate)));
  const ready=Promise.withResolvers(),release=Promise.withResolvers();
  let cookie='',currentURL='';
  const fetch=async(url,options)=>{
    const r=await server.raw(url,options.method,options.body,{...options.headers,origin:server.origin,...(cookie?{cookie}:{})});
    if(r.headers['set-cookie'])cookie=r.headers['set-cookie'][0].split(';')[0];
    if(url.endsWith('/ai/plan')){ready.resolve();await release.promise;}
    return {ok:r.status===200,json:r.json};
  };
  const client=hash=>{
    const window={addEventListener(){}};
    const location=new URL(server.origin+'/index.html'+hash);
    vm.runInNewContext(fs.readFileSync(path.join(root,'js/gateway.js'),'utf8'),{
      document:{documentElement:{dataset:{}}},window,location,URLSearchParams,fetch,structuredClone,
      history:{replaceState(_,__,url){currentURL=url;}}
    });
    return window.InsightGateway;
  };
  const a=client('#bootstrap='+server.code);
  assert.equal(currentURL,'/index.html');
  assert.equal((await a.providers()).mode,'mock');
  const b=client('');
  assert.equal((await b.valuation(valuation)).ev,annual(valuation).ev);
  const draft={...plan},waiting=b.preview(draft);
  draft.question='changed';
  const p=await waiting;
  assert.equal(JSON.parse(p.body).messages[1].content,plan.question);
  await assert.rejects(b.confirm(p.requestId,'wrong'),/STALE_CONTEXT/);
  const result=b.confirm(p.requestId,p.contextDigest);
  await ready.promise;await b.invalidate();release.resolve();
  await assert.rejects(result,/STALE_CONTEXT/);
  assert.equal(server.sent.length,1);
});
test('G19 all four frozen scenarios match the PR4 independent reference over HTTP',async t=>{
  const {login,api}=await setup(t);await login();
  for(const {input,expected} of Object.values(require('./fixtures/pr4-reference.json').results)){
    const r=(await api('valuations',input)).json();
    assert.equal(r.rows.length,5);
    for(const [i,row] of r.rows.entries())for(const key of ['revenue','ebit','nopat','da','capex','dnwc','fcff','pv'])
      assert.ok(Math.abs(row[key]-expected.rows[i][key])<.01,key);
    assert.ok(Math.abs(r.perShare-expected.perShare)<1e-9);
  }
});
