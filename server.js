// Node 22+. No external service is started by the launcher.
'use strict';
const http=require('node:http');
const {spawn}=require('node:child_process');
const {createApi}=require('./server/api');
const {load}=require('./server/static');
const {Fault,check}=require('./server/policy');
const {randomUUID}=require('node:crypto');

function createServer(options={}){
  const {offline=false,demo=false}=options;
  if(options.cloud&&demo)throw Error('No cloud in demo');
  const serve=load(__dirname,offline,demo,!!options.cloud);
  const api=demo?null:createApi(options);
  const server=http.createServer({requestTimeout:15000,headersTimeout:10000,maxHeaderSize:8192},async(req,res)=>{
    const id=randomUUID();
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','same-origin');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('X-Frame-Options','DENY');
    function send(status,data){
      if(!res.destroyed&&!res.writableEnded)res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(data));
    }
    try{
      const host='127.0.0.1:'+req.socket.localPort;
      check(req.headers.host===host&&req.headersDistinct.host.length===1,403,'HOST');
      check(req.url.startsWith('/')&&!req.url.startsWith('//'),400,'PATH');
      if(api&&req.url.startsWith('/api/v1/')){
        send(200,await api.handle(req,res));
      }else serve(req,res);
    }catch(e){
      const f=e instanceof Fault?e:new Fault(500,'INTERNAL');
      if(f.status===413)res.setHeader('Connection','close');
      send(f.status,{requestId:f.requestId||id,code:f.code,field:f.field,retryable:!options.cloud&&[429,502,504].includes(f.status)});
    }
  });
  server.on('close',()=>api?.dispose());
  server.launchURL=()=> 'http://127.0.0.1:'+server.address().port+(demo?'/demo/':'/index.html#bootstrap='+api.bootstrap);
  return server;
}
module.exports={createServer};
if(require.main===module){
  const args=process.argv.slice(2),demo=args.includes('--demo');
  if(args.some(x=>!['--offline','--demo','--open','--ollama','--deepseek'].includes(x)&&!/^\d+$/.test(x))||
      args.filter(x=>!x.startsWith('--')).length>1)throw Error('Usage: node server.js [port] [--offline] [--demo] [--open] [--ollama | --deepseek]');
  const port=Number(args.find(x=>!x.startsWith('--'))??(demo?8932:8931));
  if(!Number.isInteger(port)||port<1||port>65535||demo&&port===8931)throw Error('Invalid port. Use a separate port for demo.');
  let ollama,cloud;
  const key=process.env.DEEPSEEK_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
  if(args.includes('--deepseek')){
    if(demo||args.includes('--offline')||args.includes('--ollama'))throw Error('DeepSeek requires a separate online gateway.');
    if(process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0'||process.env.NODE_DEBUG||process.env.NODE_DEBUG_NATIVE)
      throw Error('Use normal TLS verification without debug logs.');
    const ledger=require('./server/budget').openLedger({budget:process.env.INSIGHT_DAILY_CNY});
    cloud=require('./server/providers/deepseek').createDeepSeek({
      key,ledger,model:process.env.INSIGHT_DEEPSEEK_MODEL||'deepseek-flash'});
  }
  if(args.includes('--ollama')){
    if(demo||!args.includes('--offline')||process.env.OLLAMA_NO_CLOUD!=='1')
      throw Error('请先在 Ollama 禁用云功能并重启，再使用 --offline --ollama。演示模式不支持助手。');
    ollama=require('./server/providers/ollama').createOllama(process.env.INSIGHT_OLLAMA_MODEL);
  }
  const server=createServer({demo,ollama,cloud,offline:args.includes('--offline'),scriptToken:process.env.INSIGHT_SCRIPT_TOKEN});
  const direct=cloud&&process.platform==='win32'&&args.includes('--open');
  if(direct)require('./server/browser-launch').watch(server);
  server.on('error',e=>{console.error('Insight 启动失败',e.code);process.exitCode=1;});
  server.listen(port,'127.0.0.1',()=>{
    if(direct)return require('./server/browser-launch').open(server);
    const url=server.launchURL();
    console.log(demo?'只读演示':'Insight 已启动，请在 60 秒内打开一次性链接，请勿分享',url,'（Ctrl+C 关闭）');
    if(process.platform==='win32'&&args.includes('--open')){
      const child=spawn(require('node:path').join(process.env.SystemRoot,'explorer.exe'),[url],
        {stdio:'ignore',env:{SystemRoot:process.env.SystemRoot,USERPROFILE:process.env.USERPROFILE}});
      child.on('error',()=>console.error('请在浏览器打开上方链接。'));
      child.unref();
    }
  });
}
