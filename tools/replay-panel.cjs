#!/usr/bin/env node
// Local, deterministic rebuild. Requires a new destination to prevent accidental replacement.
'use strict';
const fs=require('node:fs'),path=require('node:path');
const P=require('../js/panel');
function replay(file,dir){
  if(!file||!dir)throw Error('node tools/replay-panel.cjs recipe.json new-output-directory');
  if(fs.statSync(file).size>128*1024*1024)throw Error('复现文件超过 128 MiB');
  const recipe=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  const {panel,regression,error}=P.rebuild(recipe),{rows,log,...summary}=panel;
  const files={
    'panel.csv':P.csv(rows,P.panelKeys(rows)),
    'excluded.csv':P.csv(log,['firm','year','version','line','reason']),
    'summary.json':JSON.stringify({...summary,regression,error},null,2)
  };
  if(rows.length&&regression)files['replay.do']=P.stata(regression);
  fs.mkdirSync(dir);
  for(const [name,data] of Object.entries(files))fs.writeFileSync(path.join(dir,name),data,{flag:'wx'});
  return {n:rows.length,excluded:log.length,used:regression?.n??null,error};
}
if(require.main===module){
  try{
    const counts=replay(process.argv[2],process.argv[3]);
    console.log(counts);
    if(counts.error)process.exitCode=2;
  }catch(e){console.error(e.message);process.exitCode=1;}
}
module.exports=replay;
