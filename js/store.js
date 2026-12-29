/* store.js — 本地持久化（IndexedDB，受限环境降级 localStorage）
 * 纯本地模式：数据集与问答记录只写入当前浏览器，应用本身不向任何服务器上传数据。
 * 注意区分：数据获取中心的「A 股抓取」「网址导入」是由浏览器直接请求外部站点
 * （东方财富公开接口 / 用户填写的网址），那是取数，不是把本地数据上传。 */
window.Store = (function () {
  'use strict';

  const DB_NAME = 'insight_agent';
  const DB_VER = 1;
  const ST_DATASETS = 'datasets';
  const ST_MESSAGES = 'messages';
  const LS_KEY = 'insight_agent_fallback';
  let dbPromise = null;
  let useFallback = false;

  // 演示模式：读写全部走内存快照，写操作直接拒绝
  function demoOn() { return !!(window.Demo && window.Demo.enabled()); }

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve) {
      let settled = false;
      function done(db) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(db);
      }
      // 部分隐私模式 / 受限环境下 IndexedDB 既不成功也不报错，超时后降级
      const timer = setTimeout(function () { useFallback = true; done(null); }, 1600);

      if (!window.indexedDB) { useFallback = true; done(null); return; }
      let req;
      try { req = indexedDB.open(DB_NAME, DB_VER); }
      catch (e) { useFallback = true; done(null); return; }

      req.onupgradeneeded = function () {
        const db = req.result;
        if (!db.objectStoreNames.contains(ST_DATASETS)) db.createObjectStore(ST_DATASETS, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(ST_MESSAGES)) db.createObjectStore(ST_MESSAGES, { keyPath: 'dsId' });
      };
      req.onsuccess = function () { done(req.result); };
      req.onerror = function () { useFallback = true; done(null); };
      req.onblocked = function () { useFallback = true; done(null); };
    });
    return dbPromise;
  }

  function ls() {
    try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}'); } catch (e) { return {}; }
  }
  function lsSave(o) {
    try {
      const s = JSON.stringify(o);
      localStorage.setItem(LS_KEY, s);
      return localStorage.getItem(LS_KEY) === s;
    } catch (e) { return false; }
  }

  function tx(storeName, mode, fn) {
    return open().then(function (db) {
      if (!db || useFallback) return null;
      return new Promise(function (resolve, reject) {
        let t;
        try { t = db.transaction(storeName, mode); } catch (e) { reject(e); return; }
        const store = t.objectStore(storeName);
        let out;
        try { out = fn(store); } catch (e) { reject(e); return; }
        t.oncomplete = function () { resolve(out && out.result !== undefined ? out.result : out); };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error); };
      });
    });
  }

  const copy = v => JSON.parse(JSON.stringify(v));
  const token = d => d?._insightRevision ?? null;
  const fresh = () => globalThis.crypto?.randomUUID?.() || Date.now()+'-'+Math.random();
  function conflict() { const e = Error('项目已更新或删除：请重新加载，保留草稿或导出 JSON'); e.code='CONFLICT'; return e; }
  // The read, compare and put happen in one transaction. No fallback after an IDB error.
  function atomic(db, names, mode, action) {
    return new Promise((resolve,reject)=>{
      let t, out, failure;
      try { t=db.transaction(names,mode); } catch(e){ reject(e);return; }
      const abort=e=>{failure=e;try{t.abort();}catch(_){}};
      t.oncomplete=()=>resolve(out);
      t.onabort=()=>reject(failure||t.error||Error('存储事务已中止，未提交'));
      t.onerror=()=>{};
      try{action(t,v=>{out=v;},abort);}catch(e){abort(e);}
    });
  }
  function read(req,fn,abort){req.onsuccess=()=>{try{fn(req.result);}catch(e){abort(e);}};}
  function edited(incoming,current,existing,allowCloud){
    if(incoming.type!=='financial'&&current?.type!=='financial')return incoming;
    if(existing||current){
      if(!current||!existing||current.type!==incoming.type||token(current)!==token(incoming))throw conflict();
    }else if(token(incoming)!==null)throw conflict();
    const next={...incoming,_insightRevision:fresh()};
    // A normal edit or a legacy writer cannot silently relax a project's AI policy.
    if(current?.sensitive)next.sensitive=true;
    if(current?.localOnly&&!allowCloud)next.localOnly=true;
    delete next.modeling;
    if(current?.modeling)next.modeling=current.modeling;
    return next;
  }
  async function saveDataset(ds,opts={}) {
    if (demoOn()) throw window.Demo.readOnlyError();
    const incoming=copy(ds),existing=opts.existing===true||token(incoming)!==null;
    if(incoming.modeling&&!existing)throw Error('新建项目不能直接写入建模区，请使用已验证的备份恢复');
    const db=await open();
    let saved;
    if(!db||useFallback){
      const all=ls();all.datasets=all.datasets||{};
      saved=edited(incoming,all.datasets[ds.id],existing,opts.allowCloud===true);
      if(saved.modeling)throw Error('降级存储不能修改含建模修订的项目');
      all.datasets[ds.id]=saved;
      if(!lsSave(all))throw Error('本地存储空间不足，未保存');
    }else{
      saved=await atomic(db,[ST_DATASETS],'readwrite',(t,done,abort)=>{
        const s=t.objectStore(ST_DATASETS);
        read(s.get(incoming.id),current=>{const next=edited(incoming,current,existing,opts.allowCloud===true);s.put(next);done(next);},abort);
      });
    }
    if(saved.type==='financial'){ds._insightRevision=saved._insightRevision;if(saved.modeling)ds.modeling=saved.modeling;}
    return saved;
  }
  async function saveModeling(id,expectedRevision,snapshot,revision){
    if(demoOn())throw window.Demo.readOnlyError();
    const snapInput=JSON.parse(FinSnapshot.canonical(snapshot)),revInput=JSON.parse(FinSnapshot.canonical(revision));
    const snap=await FinSnapshot.restore(snapInput),rev=await Modeling.verifyRevision(snap,revInput);
    const db=await open();
    if(!db||useFallback)throw Error('当前为 localStorage 降级模式，仅允许试算和下载 JSON');
    return atomic(db,[ST_DATASETS],'readwrite',(t,done,abort)=>{
      const s=t.objectStore(ST_DATASETS);
      read(s.get(id),current=>{
        if(!current||current.type!=='financial'||token(current)!==expectedRevision)throw conflict();
        const next={...current,modeling:Modeling.append(current.modeling,snap,rev,id),_insightRevision:fresh()};
        s.put(next);done(next);
      },abort);
    });
  }

  async function exportState(){
    if(demoOn())throw window.Demo.readOnlyError();
    const db=await open();
    if(!db||useFallback){
      const all=ls();return {datasets:Object.values(all.datasets||{}),messages:Object.fromEntries(Object.entries(all.messages||{}).map(([id,v])=>[id,v.list]))};
    }
    return atomic(db,[ST_DATASETS,ST_MESSAGES],'readonly',(t,done,abort)=>{
      const ds=t.objectStore(ST_DATASETS).getAll(),ms=t.objectStore(ST_MESSAGES).getAll();
      let d,m;const finish=()=>{if(d&&m)done({datasets:d,messages:Object.fromEntries(m.map(x=>[x.dsId,x.list]))});};
      read(ds,v=>{d=v;finish();},abort);read(ms,v=>{m=v;finish();},abort);
    });
  }
  // Caller provides a fully validated, detached backup. Revalidate here as well for public entry.
  async function restoreAll(json,mode){
    if(demoOn())throw window.Demo.readOnlyError();
    const j=await Backup.validate(json);
    if(!['merge','replace'].includes(mode))throw Error('恢复模式不支持');
    const db=await open();
    const prepare=d=>d.type==='financial'?{...d,_insightRevision:fresh()}:d;
    const result=replaced=>({datasets:j.datasets.length,messages:Object.keys(j.messages).length,replaced});
    if(!db||useFallback){
      if(j.datasets.some(d=>d.modeling))throw Error('降级存储不能恢复建模修订');
      const old=ls();if(Object.values(old.datasets||{}).some(d=>d.modeling))throw Error('降级存储不能覆盖建模修订');
      const all=mode==='replace'?{}:old;all.datasets=all.datasets||{};all.messages=all.messages||{};
      const count=mode==='replace'?Object.keys(old.datasets||{}).length:0;
      for(const d of j.datasets){all.datasets[d.id]=prepare(d);delete all.messages[d.id];}
      for(const [id,list] of Object.entries(j.messages))all.messages[id]={list};
      if(!lsSave(all))throw Error('恢复存储空间不足，未提交');
      return result(count);
    }
    return atomic(db,[ST_DATASETS,ST_MESSAGES],'readwrite',(t,done,abort)=>{
      const ds=t.objectStore(ST_DATASETS),ms=t.objectStore(ST_MESSAGES);
      read(ds.getAllKeys(),keys=>{
        if(mode==='replace'){ds.clear();ms.clear();}
        for(const d of j.datasets){ds.put(prepare(d));ms.delete(d.id);}
        for(const [id,list] of Object.entries(j.messages))ms.put({dsId:id,list});
        done(result(mode==='replace'?keys.length:keys.filter(k=>j.datasets.some(d=>d.id===k)).length));
      },abort);
    });
  }

  function listDatasets() {
    if (demoOn()) return Promise.resolve(window.Demo.list());
    return open().then(function (db) {
      if (!db || useFallback) {
        const all = ls();
        return Object.values(all.datasets || {});
      }
      return new Promise(function (resolve, reject) {
        const t = db.transaction(ST_DATASETS, 'readonly');
        const req = t.objectStore(ST_DATASETS).getAll();
        req.onsuccess = function () { resolve(req.result || []); };
        req.onerror = function () { reject(req.error); };
      });
    }).then(function (list) {
      return (list || []).sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
    });
  }

  function getDataset(id) {
    if (demoOn()) return Promise.resolve(window.Demo.get(id));
    return open().then(function (db) {
      if (!db || useFallback) {
        const all = ls();
        return (all.datasets || {})[id] || null;
      }
      return new Promise(function (resolve, reject) {
        const t = db.transaction(ST_DATASETS, 'readonly');
        const req = t.objectStore(ST_DATASETS).get(id);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  async function deleteDataset(id,opts={}) {
    if(demoOn())throw window.Demo.readOnlyError();
    const db=await open();
    const check=current=>{if(current?.type==='financial'&&(!Object.prototype.hasOwnProperty.call(opts,'expectedRevision')||token(current)!==opts.expectedRevision))throw conflict();};
    if(!db||useFallback){
      const all=ls();check(all.datasets?.[id]);
      if(all.datasets)delete all.datasets[id];if(all.messages)delete all.messages[id];
      if(!lsSave(all))throw Error('删除失败');return;
    }
    return atomic(db,[ST_DATASETS,ST_MESSAGES],'readwrite',(t,done,abort)=>{
      const ds=t.objectStore(ST_DATASETS);
      read(ds.get(id),current=>{check(current);ds.delete(id);t.objectStore(ST_MESSAGES).delete(id);done();},abort);
    });
  }

  function getMessages(dsId) {
    if (demoOn()) return Promise.resolve(window.Demo.messages(dsId));
    return open().then(function (db) {
      if (!db || useFallback) {
        const all = ls();
        return ((all.messages || {})[dsId] || {}).list || [];
      }
      return new Promise(function (resolve, reject) {
        const t = db.transaction(ST_MESSAGES, 'readonly');
        const req = t.objectStore(ST_MESSAGES).get(dsId);
        req.onsuccess = function () { resolve(req.result ? req.result.list : []); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  function saveMessages(dsId, list) {
    if (demoOn()) return Promise.reject(window.Demo.readOnlyError());
    return open().then(function (db) {
      if (!db || useFallback) {
        const all = ls();
        all.messages = all.messages || {};
        if(!all.datasets?.[dsId])throw conflict();
        all.messages[dsId] = { list: list };
        lsSave(all);
        return;
      }
      return atomic(db,[ST_DATASETS,ST_MESSAGES],'readwrite',(t,done,abort)=>{read(t.objectStore(ST_DATASETS).get(dsId),d=>{if(!d)throw conflict();t.objectStore(ST_MESSAGES).put({dsId,list});done();},abort);});
    });
  }

  function usage() {
    if (demoOn()) return Promise.resolve({ mode: 'demo', bytes: 0 });
    return open().then(function (db) {
      if (!db || useFallback) {
        const raw = localStorage.getItem(LS_KEY) || '';
        return { mode: 'localStorage', bytes: raw.length };
      }
      return { mode: 'IndexedDB', bytes: 0 };
    });
  }

  function localOnly() {
    return open().then(function (db) {
      if (!db || useFallback) {
        const all = ls();
        return Object.values(all.datasets || {});
      }
      return new Promise(function (resolve) {
        const t = db.transaction(ST_DATASETS, 'readonly');
        const req = t.objectStore(ST_DATASETS).getAll();
        req.onsuccess = function () { resolve(req.result || []); };
        req.onerror = function () { resolve([]); };
      });
    });
  }

  return {
    saveDataset: saveDataset,
    saveModeling, exportState, restoreAll, token,
    listDatasets: listDatasets,
    getDataset: getDataset,
    deleteDataset: deleteDataset,
    getMessages: getMessages,
    saveMessages: saveMessages,
    usage: usage,
    localOnly: localOnly
  };
})();
