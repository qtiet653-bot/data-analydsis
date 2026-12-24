'use strict';
// Temporary origin, synthetic fixtures and a fresh Chrome profile only.
const {chromium}=require('playwright');
const {createServer}=require('../server');
const {once}=require('node:events');
const http=require('node:http');
const assert=require('node:assert/strict');
const fixture=require('./fixtures/pr4-reference.json').results.B;
(async()=>{
  const sent=[],errors=[],external=[],servers=[];
  let browser;
  async function start(s){
    servers.push(s);
    s.listen(0,'127.0.0.1');
    await once(s,'listening');
    return s.address().port;
  }
  try{
    browser=await chromium.launch(process.env.INSIGHT_CHROME?{executablePath:process.env.INSIGHT_CHROME}:{});
    const mockPort=await start(http.createServer(async(req,res)=>{
      let text='';for await(const chunk of req)text+=chunk;
      sent.push(text);
      const content=JSON.stringify({tool:'dcf.scenario',args:{growthBp:-200,marginBp:0}});
      res.writeHead(200,{'Content-Type':'application/json'});
      res.end(JSON.stringify({model:'mock-v1',choices:[{message:{content},finish_reason:'stop'}]}));
    }));
    const app=createServer({mockPort,offline:true});await start(app);
    const demo=createServer({demo:true});await start(demo);
    const context=await browser.newContext(),page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    await context.route('**/*',route=>{
      const u=new URL(route.request().url());
      if(['http:','https:'].includes(u.protocol)&&u.hostname!=='127.0.0.1'){
        external.push(u.hostname);return route.abort();
      }
      return route.continue();
    });
    await page.goto(app.launchURL());
    assert.equal(new URL(page.url()).hash,'');
    await page.waitForFunction(()=>window.FinUI&&window.InsightGateway&&window.Store);
    const status=await page.evaluate(()=>InsightGateway.providers());
    assert.equal(status.mode,'mock');assert.equal(status.offline,true);
    const cookie=(await context.cookies()).find(c=>c.name.startsWith('insight_session_'));
    assert.ok(cookie?.httpOnly&&cookie.sameSite==='Strict');
    assert.equal(await page.evaluate(()=>document.cookie.includes('insight_session_')),false);
    await page.reload();
    const result=await page.evaluate(data=>InsightGateway.valuation(data),fixture.input);
    assert.ok(Math.abs(result.perShare-fixture.expected.perShare)<1e-9);
    assert.equal(await page.evaluate(async()=>{
      try{await Get.fetchUrl('https://example.invalid/');return false;}catch(e){return e.message.includes('离线');}
    }),true);
    const input={providerId:'mock',task:'plan',contextDigest:'c'.repeat(64),question:'营收增速下降 200 bp'};
    const preview=()=>page.evaluate(x=>InsightGateway.preview(x),input);
    const stale=await preview();
    await page.evaluate(()=>FinUI.leave());
    assert.equal(await page.evaluate(async p=>{
      try{await InsightGateway.confirm(p.requestId,p.contextDigest);return false;}catch(e){return e.message==='STALE_CONTEXT';}
    },stale),true);
    assert.equal(sent.length,0);
    const p=await preview();
    const valid=await page.evaluate(x=>InsightGateway.confirm(x.requestId,x.contextDigest),p);
    assert.equal(valid.candidate.args.growthBp,-200);
    assert.deepEqual(sent,[p.body]);
    await page.goto(demo.launchURL());
    await page.locator('a[href*="demo-fin"]').click();
    await page.waitForFunction(()=>window.Demo?.enabled());
    assert.equal(await page.evaluate(async()=>{try{await InsightGateway.providers();return false;}catch{return true;}}),true);
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    console.log('PASS PR7 真实浏览器：引导、刷新、估值、严格离线、失效、一次确认和隔离演示');
  }finally{
    if(browser)await browser.close();
    for(const s of servers){s.close();s.closeAllConnections();}
  }
})().catch(e=>{console.error(String(e.stack||e).replace(/#bootstrap=[\w-]+/g,'#bootstrap=[redacted]'));process.exitCode=1;});
