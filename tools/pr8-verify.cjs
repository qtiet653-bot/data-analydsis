'use strict';
// No installation, writes, existing app server or persistent browser profile required.
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {createServer}=require('../server');
const root=path.resolve(__dirname,'..'),env={...process.env};
const suite=['1','2','3','4','5','51','6','7','8','81','82'].map(n=>'tools/pr'+n+'-check.cjs');
async function run(...args){
  const child=spawn(process.execPath,args,{cwd:root,env,stdio:'inherit'});
  const [code]=await once(child,'exit');
  if(code!==0)throw Error('FAILED: node '+args.join(' '));
}
(async()=>{
  await run('--test','--test-timeout=30000',...suite);
  await run('tools/publish-check.js','--local');
  if(process.argv.includes('--node-only'))return;
  if(process.platform==='win32'){
    env.NODE_PATH=[env.NODE_PATH,path.join(os.tmpdir(),'pw-pr3','node_modules')].filter(Boolean).join(path.delimiter);
    if(!env.INSIGHT_CHROME){
      const chrome=[env.ProgramFiles,env['ProgramFiles(x86)'],env.LOCALAPPDATA].filter(Boolean)
        .map(dir=>path.join(dir,'Google','Chrome','Application','chrome.exe')).find(file=>fs.existsSync(file));
      if(chrome)env.INSIGHT_CHROME=chrome;
    }
  }
  const server=createServer();
  try{
    server.listen(0,'127.0.0.1');await once(server,'listening');
    env.INSIGHT_LOCAL_URL='http://127.0.0.1:'+server.address().port+'/index.html';
    for(const n of [3,4,5,6,7,8])await run('tools/pr'+n+'-browser-check.cjs');
    console.log('PASS PR3–PR8 browser 6/6');
  }finally{server.close();server.closeAllConnections();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
