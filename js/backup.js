/* backup.js — 完整数据备份与恢复
 *
 * 备份 = 当前浏览器里全部数据集（表格 / 财务模型）+ 全部问答记录，导出为一个 JSON 文件。
 * 恢复 = 把备份文件写回本机浏览器，可选「合并」或「先清空再恢复」。
 *
 * 与「演示包」的区别：演示包是给外人看的只读快照，不保证完整、不能用来恢复；
 * 日常备份请用这里导出的文件，并妥善另存到浏览器之外（清浏览器数据会一并清掉本机数据）。
 */
window.Backup = (function () {
  'use strict';

  const MARK = 'insight-backup';
  const VERSION = 2;
  const MAX_BYTES=128*1024*1024;

  function two(n) { return n < 10 ? '0' + n : String(n); }

  function stamp(d) {
    d = d || new Date();
    return d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) + '-' + two(d.getHours()) + two(d.getMinutes());
  }

  /** 汇总当前浏览器里的全部数据 */
  async function build() {
    const state=Store.exportState?await Store.exportState():null;
    const datasets=state?state.datasets:await Store.listDatasets();
    const messages=Object.create(null);
    let msgCount=0;
    for(const d of datasets){
      const list=state?state.messages[d.id]:await Store.getMessages(d.id);
      if(list&&list.length){messages[d.id]=list;msgCount+=list.length;}
    }
    return {
      app: MARK,
      version: VERSION,
      createdAt: new Date().toISOString(),
      datasets: datasets,
      messages: messages,
      summary: {
        datasets: datasets.length,
        financial: datasets.filter(function (d) { return d.type === 'financial'; }).length,
        tabular: datasets.filter(function (d) { return d.type !== 'financial'; }).length,
        messages: msgCount
      }
    };
  }

  function byteSize(text){return typeof Blob==='function'?new Blob([text]).size:encodeURIComponent(text).replace(/%[0-9A-F]{2}/g,'x').length;}
  function sizeOf(json) { return byteSize(JSON.stringify(json)); }

  /** 解析并校验备份文件内容；给出明确、可操作的错误信息 */
  function parseText(text) {
    if(typeof text!=='string'||byteSize(text)>MAX_BYTES)throw Error('备份文件超过 128 MiB');
    let json;
    try{json=JSON.parse(text.replace(/^\ufeff/,''));}catch(e){throw Error('文件不是合法的 JSON，无法读取');}
    return structure(json);
  }
  function structure(json){
    if(json?.app==='insight')throw Error('这是只读演示包，不是完整备份文件');
    if(!json||json.app!==MARK||!Array.isArray(json.datasets)||![1,2].includes(json.version))throw Error('备份格式或版本不支持');
    const safeId=id=>typeof id==='string'&&id.length>0&&id.length<=200&&!['__proto__','constructor','prototype'].includes(id);
    const ids=new Set();
    const finiteTree=(v,depth=0)=>{
      if(depth>80)throw Error('备份层级过深');
      if(typeof v==='number'&&!Number.isFinite(v))throw Error('备份含非有限数');
      if(v&&typeof v==='object')Object.values(v).forEach(x=>finiteTree(x,depth+1));
    };
    finiteTree(json);
    if(sizeOf(json)>MAX_BYTES)throw Error('备份文件超过 128 MiB');
    const datasets=json.datasets.map(d=>{
      if(!d||!safeId(d.id)||ids.has(d.id)||typeof d.name!=='string')throw Error('数据集 ID 重复或名称无效');
      ids.add(d.id);
      if(d.type==='financial'){
        if(!Array.isArray(d.periods)||!d.data||typeof d.data!=='object')throw Error('财务模型结构无效');
      }else if(!Array.isArray(d.rows)||!Array.isArray(d.columns))throw Error('表格数据集结构无效');
      if(Object.prototype.hasOwnProperty.call(d,'modeling')&&(json.version!==2||d.type!=='financial'||!d.modeling))throw Error('建模区与备份版本不一致');
      return window.Fin?Fin.withProvenance(d):d;
    });
    const raw=json.messages??{};
    if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('问答区结构无效');
    const messages=Object.create(null);
    for(const [id,list] of Object.entries(raw)){
      if(!ids.has(id)||!Array.isArray(list))throw Error('问答区引用无效');
      messages[id]=list;
    }
    return {app:MARK,version:json.version,createdAt:json.createdAt||null,datasets,messages,skipped:[]};
  }
  async function validate(json){
    // Validate finite numbers before serializing; detach inputs before any await.
    const j=structure(json);
    const detached=JSON.parse(JSON.stringify(j));
    for(const d of detached.datasets)if(d.modeling){
      if(!window.Modeling)throw Error('缺少建模版本验证器');
      await Modeling.validate(d.modeling,d.id);
    }
    return detached;
  }
  async function restore(json,mode){
    if(window.Demo&&Demo.enabled())throw Demo.readOnlyError();
    const j=await validate(json);
    if(!Store.restoreAll)throw Error('缺少事务恢复接口');
    return Store.restoreAll(j,mode);
  }

  return {
    MARK: MARK,
    VERSION: VERSION,
    build: build,
    parseText: parseText,
    validate,
    restore: restore,
    stamp: stamp,
    sizeOf: sizeOf
  };
})();
