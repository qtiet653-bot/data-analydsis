'use strict';
const fs=require('node:fs'),path=require('node:path');
const manifest=require('./public.json');
const demoFiles=['demo/index.html','demo/demo-pack.json','demo/demo-fin.json'];
const mime={html:'text/html',css:'text/css',js:'text/javascript',json:'application/json',
  csv:'text/csv',log:'text/plain',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ttf:'font/ttf',pfb:'application/octet-stream',bcmap:'application/octet-stream'};

// Snapshot trusted files at startup. Request paths are only lookup keys.
function load(root,offline,demo,cloud=false){
  const base=fs.realpathSync(root),files=new Map();
  for(const name of demo?manifest.concat(demoFiles):manifest){
    let file=base;
    for(const part of name.split('/')){
      file=path.join(file,part);
      if(fs.lstatSync(file).isSymbolicLink())throw Error('Static symlink rejected: '+name);
    }
    if(!fs.statSync(file).isFile()||fs.realpathSync(file)!==file)throw Error('Invalid static file: '+name);
    let data=fs.readFileSync(file);
    if(name==='index.html'&&cloud){
      data=Buffer.from(data.toString().replace('<html lang="zh-CN">','<html lang="zh-CN" data-cloud="deepseek">'));
    }
    if(name==='index.html'&&(offline||demo)){
      data=Buffer.from(data.toString().replace('<html lang="zh-CN">','<html lang="zh-CN" data-offline="true"'+(demo?' data-demo-only="true"':'')+'>'));
    }
    const type=mime[path.extname(file).slice(1)];
    if(!type)throw Error('Missing MIME type: '+name);
    files.set('/'+name,{data,type});
  }
  return function serve(req,res){
    const raw=req.url.split('?')[0],query=req.url.slice(raw.length+1);
    let key;
    try{key=decodeURIComponent(raw);}catch{res.writeHead(400).end();return;}
    if(key==='/')key=demo?'/demo/index.html':'/index.html';
    if(key==='/demo/')key='/demo/index.html';
    const params=new URLSearchParams(query);
    if(key==='/index.html'&&(demo?!['demo/demo-pack.json','demo/demo-fin.json'].includes(params.get('demo')):params.has('demo'))){
      res.writeHead(403).end('Use a separate demo server.');return;
    }
    const item=files.get(key);
    if(!item){res.writeHead(404).end();return;}
    if(!['GET','HEAD'].includes(req.method)){res.writeHead(405).end();return;}
    const connect=offline||demo?"'self'":"'self' https: http:";
    res.writeHead(200,{'Content-Type':item.type,'Content-Length':item.data.length,
      'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; connect-src "+connect});
    res.end(req.method==='HEAD'?undefined:item.data);
  };
}
module.exports={load,manifest};
