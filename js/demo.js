/* demo.js — 只读演示模式
 *
 * 用法：
 *   1) 正常工作区里，更多菜单 →「导出演示包」，得到一份 JSON 快照（仅所选数据集，不含问答历史和建模修订）；
 *   2) 把 JSON 放到项目 demo/ 目录，发布后分享 https://…/?demo=demo/演示包.json ；
 *   3) 打开该链接即进入只读演示：数据来自快照，写操作被拒绝，页面显示演示标记。
 *
 * 演示包只包含你主动导出的数据，不包含任何本机其他内容。
 */
window.Demo = (function () {
  'use strict';

  const VERSION = 1;
  let active = false;
  let pack = null;
  let dsMap = {};
  let msgMap = {};

  function param(name) {
    try { return new URLSearchParams(location.search).get(name); }
    catch (e) { return null; }
  }

  function source() {
    const q = param('demo');
    if (q === null) return null;
    if (q === '' || q === '1' || q === 'true') return 'demo/demo-pack.json';
    return q;
  }

  async function init() {
    const src = source();
    if (!src) return false;
    try {
      const res = await fetch(src, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = await res.json();
      load(json);
      return true;
    } catch (e) {
      active = false;
      console.error('演示包加载失败', e);
      const tip = document.getElementById('toast');
      if (tip) {
        tip.textContent = '演示包加载失败：' + (e.message || e) + '（请确认路径与文件存在）';
        tip.className = 'toast show err';
        setTimeout(function () { tip.className = 'toast'; }, 5000);
      }
      return false;
    }
  }

  function load(json) {
    if (!json || json.app !== 'insight' || !Array.isArray(json.datasets)) {
      throw new Error('不是有效的演示包（缺少 app / datasets 字段）');
    }
    pack = json;
    dsMap = {};
    msgMap = {};
    json.datasets.forEach(function (d) {
      if (!d || !d.id) return;
      const {modeling,_insightRevision,...publicData}=d;
      dsMap[d.id] = publicData;
    });
    const m = json.messages || {};
    Object.keys(m).forEach(function (k) { msgMap[k] = m[k]; });
    active = true;
  }

  function enabled() { return active; }
  function title() { return (pack && pack.title) || '演示数据'; }

  function list() {
    return Object.keys(dsMap).map(function (k) { return dsMap[k]; })
      .sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
  }

  function get(id) { return dsMap[id] || null; }
  function messages(id) { return msgMap[id] || []; }

  function readOnlyError() {
    const err = new Error('演示模式为只读：数据来自演示包快照，不会写入本机。要使用完整功能，请打开本地版。');
    err.demoReadOnly = true;
    return err;
  }

  /* ---------------- 导出 ---------------- */

  async function buildPack(titleText, ids) {
    let list = await Store.listDatasets();
    if (Array.isArray(ids)) {
      const keep = Object.create(null);
      ids.forEach(function (id) { keep[id] = 1; });
      list = list.filter(function (d) { return keep[d.id]; });
    }
    const datasets = [];
    const messages = {};
    for (let i = 0; i < list.length; i++) {
      const d = list[i];
      const scalar=v=>v===null||['string','number','boolean'].includes(typeof v);
      const pick=(o,keys)=>Object.fromEntries(keys.filter(k=>scalar(o?.[k])).map(k=>[k,o[k]]));
      if(d.type==='financial'){
        const out=pick(d,['id','name','type','createdAt','unit','scope','currency','sourceCode','industry']);
        out.periods=(d.periods||[]).filter(scalar);
        out.data={};out.rawMap={};out.cellMeta={};
        const refs=new Map();
        const sourceId=v=>{if(v==null)return null;if(!refs.has(v))refs.set(v,'source-'+(refs.size+1));return refs.get(v);};
        const items=new Set([...(window.Fin?.ITEMS||[]).map(i=>i.key),'ebit','fcf']);
        for(const k of Object.keys(d.data||{})){
          if(items.size&&!items.has(k))continue;
          out.data[k]=(d.data[k]||[]).map(v=>Number.isFinite(v)?v:null);
          if(d.rawMap?.[k])out.rawMap[k]=d.rawMap[k].map(v=>v===true);
          if(d.cellMeta?.[k])out.cellMeta[k]=d.cellMeta[k].map(c=>c?{...pick(c,['kind','coverage','signReversed','originalLabel','originalUnit','originalPeriod','statement','column','scope','currency','reason']),sourceId:sourceId(c.sourceId)}:null);
        }
        if(d.periodMeta)out.periodMeta=d.periodMeta.map(p=>pick(p,['fiscalYear','endDate','type','status','scope','currency','quarter']));
        if(typeof d.source==='string')out.source=d.source;else out.source=pick(d.source,['kind','label']);
        out.sources=(d.sources||[]).map(x=>({...pick(x,['reportYear','reportDate']),sourceId:sourceId(x.sourceId)}));
        const ak=['horizon','growth','ebitMargin','taxRate','daRatio','capexRatio','nwcRatio','rf','erp','beta','kd','g','price','shares','wacc','useBorrowingsProxy'];
        out.assumptions=pick(d.assumptions,ak);
        out.assumptionMeta=Object.fromEntries(ak.filter(k=>d.assumptionMeta?.[k]).map(k=>[k,pick(d.assumptionMeta[k],['kind','value','basePeriod'])]));
        out.marketMeta=Object.fromEntries(['price','shares'].filter(k=>d.marketMeta?.[k]).map(k=>[k,{...pick(d.marketMeta[k],['unit','asOf','observedAt']),sourceId:sourceId(d.marketMeta[k].sourceId)}]));
        datasets.push(out);
      }else{
        const out=pick(d,['id','name','createdAt','rowCount']);
        out.columns=(d.columns||[]).map(c=>pick(c,['key','name','type','precision','percent']));
        out.rows=(d.rows||[]).map(row=>pick(row,out.columns.map(c=>c.name)));
        datasets.push(out);
      }
    }
    return {
      app: 'insight',
      version: VERSION,
      title: titleText || ('Insight 演示 · ' + new Date().toLocaleDateString('zh-CN')),
      createdAt: new Date().toISOString(),
      datasets: datasets,
      messages: messages
    };
  }

  async function exportPack(titleText, ids) {
    const json = await buildPack(titleText, ids);
    if (!json.datasets.length) throw new Error('本机还没有数据集，先导入或载入示例再导出');
    const text = JSON.stringify(json);
    const size = new Blob([text]).size;
    if (size > 12 * 1024 * 1024) {
      throw new Error('演示包约 ' + (size / 1024 / 1024).toFixed(1) + ' MB，偏大。建议只保留 1-2 个较小数据集后再导出。');
    }
    return { json: json, text: text, size: size };
  }

  /* ---------------- 演示态界面 ---------------- */

  function enterUI() {
    if (!active) return;
    document.body.classList.add('demo-on');

    const bar = document.createElement('div');
    bar.className = 'demo-pill';
    bar.innerHTML = '<i></i><span>演示模式 · 只读</span><em>' + escapeHtml(title()) + '</em>';
    document.body.appendChild(bar);

    // 隐藏写入口
    ['newDsBtn', 'renameBtn', 'getBtn', 'getBtn2', 'getCenterBtn'].forEach(function (id) {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    });
    const newText = document.querySelector('.new-ds');
    if (newText) newText.hidden = true;

    // 拖拽区提示改为只读
    const dz = document.getElementById('dropZone');
    if (dz) {
      dz.style.cursor = 'default';
      const strong = dz.querySelector('strong');
      if (strong) strong.textContent = '演示模式为只读，不能导入新文件';
      const sub = dz.querySelector('.dz-sub');
      if (sub) sub.textContent = '想用自己的数据？请打开本地版；演示包只读且不影响本机数据';
    }

    const badge = document.getElementById('connBadge');
    if (badge) badge.innerHTML = '<i></i>演示数据';
    const connText = document.getElementById('connText');
    if (connText) connText.textContent = '当前展示的是打包好的只读快照，写入不会落盘';
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  return {
    init: init,
    enabled: enabled,
    list: list,
    get: get,
    messages: messages,
    readOnlyError: readOnlyError,
    exportPack: exportPack,
    enterUI: enterUI,
    title: title
  };
})();
