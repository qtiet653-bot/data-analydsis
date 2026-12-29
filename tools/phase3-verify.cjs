'use strict';
// No paid or local model calls. Do not reuse a personal profile or a real ledger.
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),env={...process.env};
delete env.DEEPSEEK_API_KEY;
delete env.INSIGHT_SCRIPT_TOKEN;
if(process.platform==='win32'){
  env.NODE_PATH=[env.NODE_PATH,path.join(os.tmpdir(),'pw-pr3','node_modules')].filter(Boolean).join(path.delimiter);
  if(!env.INSIGHT_CHROME){
    const chrome=[env.ProgramFiles,env['ProgramFiles(x86)'],env.LOCALAPPDATA].filter(Boolean)
      .map(dir=>path.join(dir,'Google','Chrome','Application','chrome.exe')).find(file=>fs.existsSync(file));
    if(chrome)env.INSIGHT_CHROME=chrome;
  }
  env.PYTHONUTF8='1';
}
function run(cmd,...args){
  const child=spawnSync(cmd,args,{cwd:root,env,stdio:'inherit'});
  if(child.error)throw child.error;
  if(child.status!==0)throw Error('FAILED '+args.join(' '));
}
try{
  const node=process.execPath,nodeOnly=process.argv.includes('--node-only');
  run(node,'tools/pr9-verify.cjs',...(nodeOnly?['--node-only']:[]));
  run(node,'--test','tools/linked-check.cjs','tools/panel-check.cjs');
  if(!nodeOnly)run(node,'tools/phase3-browser-check.cjs');
  const independent=process.argv.includes('--independent');
  if(independent){
    const python=process.env.PYTHON||(process.platform==='win32'?'python':'python3');
    run(python,'tools/check-workbook.py');run(python,'tools/check-panel.py');
  }
  console.log('PASS Phase 3 preview | browser '+(nodeOnly?'SKIPPED':'8/8')+' | Calc and NumPy '+(independent?'PASS':'SKIPPED')+' | simulated AI only');
}catch(e){console.error(e.message);process.exitCode=1;}
