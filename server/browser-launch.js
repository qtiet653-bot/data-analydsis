'use strict';
// Windows launch diagnostics. Never print request URLs, credentials or response bodies.
const path=require('node:path');
const fs=require('node:fs');
const {spawn}=require('node:child_process');

function watch(server,log=console.log){
  let loaded=false,attempted=false,accepted=false,verified=false;
  const timer=setTimeout(()=>{
    if(!verified)log(!loaded?'S00 PAGE_NOT_OPENED':!attempted?'S01 NO_LOGIN_REQUEST':
      !accepted?'S02 LOGIN_NOT_ACCEPTED':'S03 NO_SESSION_CONFIRMATION');
  },61000).unref();
  server.once('close',()=>clearTimeout(timer));
  server.on('request',(req,res)=>{
    if(req.method==='GET'&&req.url.split('?')[0]==='/index.html')loaded=true;
    if(req.url!=='/api/v1/session'&&req.url!=='/api/v1/providers')return;
    const login=req.url==='/api/v1/session'&&req.method==='POST';
    if(login)attempted=true;
    res.once('finish',()=>{
      const code=res.statusCode;
      if(login){
        if(code===200)accepted=true;
        log('LOGIN '+code);
      }else if(req.method==='GET'){
        if(code===200){
          clearTimeout(timer);
          verified=true;
          log(req.url==='/api/v1/providers'?'PASS PROVIDERS':'PASS SESSION');
        }else if(!attempted&&code===401)log('S01 NO_LOGIN_REQUEST');
        else if(accepted&&!verified&&code===401)log('S03 COOKIE_NOT_RETURNED');
        else log('SESSION '+code);
      }
    });
  });
}
function browserPath(env,exists=fs.existsSync){
  const dirs=[env.ProgramFiles,env['ProgramFiles(x86)'],env.LOCALAPPDATA].filter(Boolean);
  for(const app of ['Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe']){
    for(const dir of dirs){
      const file=path.win32.join(dir,app);
      if(path.win32.isAbsolute(file)&&exists(file))return file;
    }
  }
}
function open(server,probe=false){
  const exe=browserPath(process.env);
  if(!exe){console.error('S00 Chrome / Edge not found');server.close();process.exitCode=1;return;}
  const url=new URL(server.launchURL());
  // A distinct document avoids fragment-only navigation in an existing workspace.
  url.search=probe?'?sessionCheck=1':'?cloudStart=1';
  console.log(probe?'SESSION CHECK - local only, no API key, no AI':'Cloud gateway - login check only, no automatic model call');
  console.log('Wait for PASS SESSION. Ctrl+C to stop.');
  const env={};
  for(const name of ['SystemRoot','WINDIR','USERPROFILE','LOCALAPPDATA','APPDATA','TEMP','TMP','ProgramFiles','ProgramFiles(x86)','ProgramData','SystemDrive','USERNAME','USERDOMAIN','HOMEDRIVE','HOMEPATH']){
    if(process.env[name])env[name]=process.env[name];
  }
  const child=spawn(exe,['--new-window',url.href],{stdio:'ignore',detached:true,shell:false,env});
  child.once('error',()=>{console.error('S00 BROWSER_START_FAILED');server.close();process.exitCode=1;});
  child.unref();
}
module.exports={watch,browserPath,open};
