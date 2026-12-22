'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test');
global.window=global;
for(const f of ['data','fin-core','fin','fin-snapshot','scenario','modeling','backup','demo'])require('../js/'+f+'.js');
global.addEventListener=()=>{};
require('../js/modeling-ui.js');
const copy=v=>structuredClone(v);
async function sample(){
  const m=Fin.sampleModel(),s=await FinSnapshot.capture(m,'source-v1');
  const options={horizon:3,all:{growth:.05},byYear:{2:{growth:0,taxRate:0}}},shocks={growthBp:-200,marginBp:-100};
  const r=await Modeling.createRevision(s,options,shocks,{name:'情景',reason:'独立验证',confirmed:true});
  return {m,s,r,options,shocks};
}
test('M01: frozen input, annual paths, sensitivity center, signed bridge and no historical mutation',async()=>{
  const {m,s,r}=await sample(),original=JSON.stringify(m);
  const p=r.result.run.result;
  assert.equal(p.rows.length,3);assert.equal(p.rows[1].assumptions.growth,-.02);
  assert.equal(p.rows[1].assumptions.taxRate,0);
  assert.equal(r.result.sensitivity.matrix[2][2],p[p.level]);
  const a=r.result.run.attribution;assert.ok(a.ok);assert.ok(Math.abs(a.first+a.second-a.total)<1e-8);
  for(const row of r.result.run.cashFlowBridge)assert.ok(Math.abs(row.nopat+row.da+row.capex+row.dnwc-row.total)<.01);
  assert.equal(JSON.stringify(m),original);assert.ok(Object.isFrozen(r.result.run.result.rows));
  assert.equal((await Modeling.changed(s,m)).changed,false);
  m.assumptions.growth=.1;assert.equal((await Modeling.changed(s,m)).changed,true);
});
test('M02: blank, zero, invalid inputs and explicit annual capital tax',()=>{
  const d={horizon:'3',all:{growth:'0',taxRate:' '},years:{2:{growth:'5',capexRatio:'0'}},wacc:'',terminalGrowth:'2.5',capitalTaxRate:'0',growthBp:'-200',marginBp:'0'};
  const {opts,shocks}=ModelingUI.parseDraft(d);
  assert.deepEqual(opts,{horizon:3,all:{growth:0},byYear:{2:{growth:.05,capexRatio:0}},terminalGrowth:.025,capitalTaxRate:0});
  assert.deepEqual(shocks,{growthBp:-200,marginBp:0});
  for(const v of ['NaN','Infinity','20%','0x11','1e999','--1'])assert.throws(()=>ModelingUI.parseDraft({...d,wacc:v}));
  assert.throws(()=>ModelingUI.parseDraft({...d,horizon:'1'}));assert.throws(()=>ModelingUI.parseDraft({...d,growthBp:'0.5'}));
});
test('M03: append-only, parent refs, project scope, digest and deterministic replay',async()=>{
  const {m,s,r,options,shocks}=await sample();
  const a=Modeling.append(null,s,r,m.id);
  const r2=await Modeling.createRevision(s,options,shocks,{name:'副本',reason:'修订',confirmed:true,parentId:r.id});
  const a2=Modeling.append(a,s,r2,m.id);
  assert.equal(a.scenarios.length,1);assert.equal(a2.revision,2);assert.equal(a2.snapshots.length,1);
  assert.deepEqual(await Modeling.validate(a2,m.id),a2);
  assert.throws(()=>Modeling.append(a,s,r,m.id));assert.throws(()=>Modeling.append(a,s,r2,'other'));
  const bad=copy(a2);bad.scenarios[1].result.run.result.ev++;
  await assert.rejects(Modeling.validate(bad,m.id),/摘要/);
  await assert.rejects(Modeling.validate({...a2,schemaVersion:2},m.id));
  await assert.rejects(Modeling.validate({...a2,snapshots:[]},m.id));
  await assert.rejects(Modeling.validate({...a2,scenarios:[r2,r]},m.id));
});
test('M04: closed JSON replay, tampering, revision metadata, partial common levels',async()=>{
  const {s,r,options,shocks,m}=await sample();
  const json=await Modeling.exportJSON(s,r),round=await Modeling.importJSON(json);
  assert.deepEqual(round.revision,r);
  const bad=JSON.parse(json);bad.revision.name='tamper';await assert.rejects(Modeling.importJSON(JSON.stringify(bad)));
  await assert.rejects(Modeling.createRevision(s,options,shocks,{name:'',reason:'',confirmed:false}));
  const alt=await Modeling.calculate(s,{horizon:2},{});assert.equal(Modeling.compare(r.result.run.result,alt.run.result).ok,false);
  const s2=await FinSnapshot.capture(m,'different-source');const alt2=await Modeling.calculate(s2,options,shocks);
  assert.equal(Modeling.compare(r.result.run.result,alt2.run.result).ok,false);
  const p=r.result.run.result;
  assert.equal(Modeling.compare({...p,perShare:null},p).metric,'equityValue');
});
test('M05: export raw numeric values, provenance, diagnostic and zero',async()=>{
  const {s,r}=await sample(),csv=Modeling.csv(r.result),md=Modeling.markdown(s,r.result,{name:'<script>bad</script>',reason:'test'});
  assert.ok(csv.includes(String(r.result.run.result.rows[1].fcff)));assert.match(csv,/,"review",/);
  assert.ok(md.includes(s.snapshotId));assert.ok(md.includes('资本成本'));assert.doesNotMatch(md,/<script>/);
  assert.match(csv,/未|路径|财年/);assert.doesNotMatch(csv,/NaN|Infinity/);
});
test('M06: v1 / v2 closed backup validation, unknown reference, corruption and nonfinite',async()=>{
  const {m,s,r}=await sample();const original={app:'insight-backup',version:1,datasets:[m],messages:{}};
  assert.equal((await Backup.validate(Backup.parseText(JSON.stringify(original)))).version,1);
  const withModel={...m,modeling:Modeling.append(null,s,r,m.id)};
  const backup={...original,version:2,datasets:[withModel]};
  assert.equal((await Backup.validate(backup)).datasets[0].modeling.revision,1);
  assert.throws(()=>Backup.parseText(JSON.stringify({...backup,version:3})));
  assert.throws(()=>Backup.parseText(JSON.stringify({...backup,version:1})));
  assert.throws(()=>Backup.parseText(JSON.stringify({...backup,datasets:[m,m]})));
  assert.throws(()=>Backup.parseText(JSON.stringify({...backup,messages:{missing:[]}})));
  await assert.rejects(Backup.validate({...backup,datasets:[{...m,createdAt:Infinity}]}),/非有限/);
  const tampered=copy(backup);tampered.datasets[0].modeling.scenarios[0].reason='bad';await assert.rejects(Backup.validate(tampered));
});
// Small transaction simulator: serializes transactions, commits copies only on success.
// Not a substitute for genuine IndexedDB/browser checks.
function simulatedIDB(){
  let data={datasets:new Map(),messages:new Map()},queue=[],running=false,failPut=false;
  function next(){
    if(running||!queue.length)return;running=true;const job=queue.shift();job();
  }
  const db={transaction(names,mode){
    const scopes=[].concat(names);let stage=[],work,pending=0,started=false,aborted=false,scheduled=false;
    const t={error:null,objectStore(name){
      if(!scopes.includes(name))throw Error('scope');
      function request(fn){
        const r={};pending++;stage.push(()=>{if(aborted)return;try{r.result=fn(work[name]);r.onsuccess?.();}catch(e){t.error=e;t.abort();}finally{pending--;drain();}});if(started)drain();return r;
      }
      return {get:k=>request(m=>copy(m.get(k))),getAll:()=>request(m=>copy([...m.values()])),getAllKeys:()=>request(m=>[...m.keys()]),
        put:v=>{if(failPut){failPut=false;throw Error('QuotaExceededError');}return request(m=>m.set(v.id??v.dsId,copy(v)));},
        delete:k=>request(m=>m.delete(k)),clear:()=>request(m=>m.clear())};
    },abort(){if(aborted)return;aborted=true;setImmediate(()=>{t.onabort?.();running=false;next();});}};
    function drain(){
      if(!started||aborted||scheduled)return;scheduled=true;setImmediate(()=>{
        scheduled=false;if(aborted)return;
        if(stage.length){stage.shift()();drain();}
        else if(!pending){if(mode==='readwrite')for(const n of scopes)data[n]=work[n];t.oncomplete?.();running=false;next();}
      });
    }
    queue.push(()=>{work={datasets:copy(data.datasets),messages:copy(data.messages)};started=true;drain();});next();return t;
  }};
  return {open(){const r={result:db};setImmediate(()=>r.onsuccess?.());return r;},fail(){failPut=true;}};
}
test('M07–M12: simulated transactional append and CAS, stale legacy writer, deletion, rollback, restore, demo',async()=>{
  const fake=simulatedIDB();global.indexedDB=fake;require('../js/store.js');
  const m=Fin.sampleModel();await Store.saveDataset(m);const original=await Store.getDataset(m.id);
  assert.equal(original.modeling,undefined);
  const s=await FinSnapshot.capture(m,Store.token(m)),r1=await Modeling.createRevision(s,{horizon:3},{},{name:'A',reason:'A',confirmed:true}),
    r2=await Modeling.createRevision(s,{horizon:3},{growthBp:-200},{name:'B',reason:'B',confirmed:true});
  const expected=Store.token(m);
  const attempts=await Promise.allSettled([Store.saveModeling(m.id,expected,s,r1),Store.saveModeling(m.id,expected,s,r2)]);
  assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);assert.equal(attempts.find(x=>x.status==='rejected').reason.code,'CONFLICT');
  const prior=await Store.getDataset(m.id);assert.equal(prior.modeling.revision,1);
  m.assumptions.taxRate=.2;await assert.rejects(Store.saveDataset(m,{existing:true}),e=>e.code==='CONFLICT');
  const current=copy(prior);current.assumptions.taxRate=0;await Store.saveDataset(current,{existing:true});
  assert.equal((await Store.getDataset(m.id)).modeling.revision,1);
  assert.deepEqual((await Store.getDataset(m.id)).modeling,prior.modeling);
  const r3=await Modeling.createRevision(s,{horizon:3},{marginBp:-100},{name:'C',reason:'quota',confirmed:true});
  fake.fail();await assert.rejects(Store.saveModeling(m.id,Store.token(current),s,r3),/Quota/);
  assert.deepEqual(await Store.getDataset(m.id),current);assert.equal((await Store.usage()).mode,'IndexedDB');
  await Store.saveMessages(m.id,[{role:'user',text:'private question'}]);
  const backup=await Backup.build();assert.equal(backup.version,2);
  const broken=copy(backup);broken.datasets[0].modeling.scenarios[0].name='tampered';
  await assert.rejects(Backup.restore(broken,'replace'));
  assert.deepEqual(await Store.getDataset(m.id),current);
  fake.fail();await assert.rejects(Backup.restore(backup,'replace'),/Quota/);assert.deepEqual(await Store.getDataset(m.id),current);
  const demo=await Demo.exportPack('demo',[m.id]);assert.equal(demo.json.datasets[0].modeling,undefined);assert.deepEqual(demo.json.messages,{});assert.ok(demo.json.datasets[0].data.ebit);
  await Store.deleteDataset(m.id,{expectedRevision:Store.token(current)});
  await assert.rejects(Store.saveDataset(current,{existing:true}),e=>e.code==='CONFLICT');assert.equal(await Store.getDataset(m.id),null);
  await Backup.restore(backup,'replace');const restored=await Store.getDataset(m.id);
  assert.deepEqual(restored.modeling,current.modeling);assert.notEqual(Store.token(restored),Store.token(current));
  await assert.rejects(Store.saveDataset(current,{existing:true}),e=>e.code==='CONFLICT');
});
test('M13: unavailable IndexedDB allows legacy storage but refuses modeling/restore writes',async()=>{
  const map=new Map();global.indexedDB=undefined;global.localStorage={getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,v)};
  delete require.cache[require.resolve('../js/store.js')];require('../js/store.js');
  const m=Fin.sampleModel();await Store.saveDataset(m);assert.equal((await Store.usage()).mode,'localStorage');
  const snap=await FinSnapshot.capture(m,Store.token(m)),rev=await Modeling.createRevision(snap,{horizon:1},{},{name:'草稿',reason:'fallback',confirmed:true});
  await assert.rejects(Store.saveModeling(m.id,Store.token(m),snap,rev),/仅允许试算/);
  assert.equal((await Store.getDataset(m.id)).modeling,undefined);
  assert.ok(await Modeling.exportJSON(snap,rev));
  const backup={app:'insight-backup',version:2,datasets:[{...m,modeling:Modeling.append(null,snap,rev,m.id)}],messages:{}};
  await assert.rejects(Backup.restore(backup,'replace'),/降级存储/);
  assert.equal((await Store.getDataset(m.id)).modeling,undefined);
});
