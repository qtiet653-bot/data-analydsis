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

  function saveDataset(ds) {
    if (demoOn()) return Promise.reject(window.Demo.readOnlyError());
    return open().then(function (db) {
      if (!db || useFallback) {
        const all = ls();
        all.datasets = all.datasets || {};
        all.datasets[ds.id] = ds;
        if (!lsSave(all)) throw new Error('本地存储空间不足，无法保存这份数据。请减少行数或拆分成多个文件。');
        return ds;
      }
      return tx(ST_DATASETS, 'readwrite', function (s) { s.put(ds); }).then(function () { return ds; })
        .catch(function () {
          useFallback = true;
          const all = ls();
          all.datasets = all.datasets || {};
          all.datasets[ds.id] = ds;
          if (!lsSave(all)) throw new Error('本地存储空间不足，无法保存这份数据。请减少行数或拆分成多个文件。');
          return ds;
        });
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

  function deleteDataset(id) {
    if (demoOn()) return Promise.reject(window.Demo.readOnlyError());
    return open().then(function (db) {
      if (!db || useFallback) {
        const all = ls();
        if (all.datasets) delete all.datasets[id];
        if (all.messages) delete all.messages[id];
        lsSave(all);
        return;
      }
      return Promise.all([
        tx(ST_DATASETS, 'readwrite', function (s) { s.delete(id); }),
        tx(ST_MESSAGES, 'readwrite', function (s) { s.delete(id); })
      ]);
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
        all.messages[dsId] = { list: list };
        lsSave(all);
        return;
      }
      return tx(ST_MESSAGES, 'readwrite', function (s) { s.put({ dsId: dsId, list: list }); });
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
    listDatasets: listDatasets,
    getDataset: getDataset,
    deleteDataset: deleteDataset,
    getMessages: getMessages,
    saveMessages: saveMessages,
    usage: usage,
    localOnly: localOnly
  };
})();
