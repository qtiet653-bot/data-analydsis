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
  const VERSION = 1;

  function two(n) { return n < 10 ? '0' + n : String(n); }

  function stamp(d) {
    d = d || new Date();
    return d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) + '-' + two(d.getHours()) + two(d.getMinutes());
  }

  /** 汇总当前浏览器里的全部数据 */
  async function build() {
    const datasets = await Store.listDatasets();
    const messages = {};
    let msgCount = 0;
    for (let i = 0; i < datasets.length; i++) {
      const list = await Store.getMessages(datasets[i].id);
      if (list && list.length) {
        messages[datasets[i].id] = list;
        msgCount += list.length;
      }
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

  function sizeOf(json) { return new Blob([JSON.stringify(json)]).size; }

  /** 解析并校验备份文件内容；给出明确、可操作的错误信息 */
  function parseText(text) {
    let json;
    try { json = JSON.parse(String(text).replace(/^\ufeff/, '')); }
    catch (e) { throw new Error('文件不是合法的 JSON，无法读取'); }

    if (json && json.app === 'insight') {
      throw new Error('这是只读演示包，不是备份文件。演示包只包含导出时选中的数据，不能用来恢复；请选择用「备份与恢复」导出的备份文件。');
    }
    if (!json || json.app !== MARK || !Array.isArray(json.datasets)) {
      throw new Error('不是 Insight 的备份文件（缺少 app / datasets 字段）');
    }
    if (typeof json.version !== 'number' || json.version > VERSION) {
      throw new Error('备份文件版本（' + json.version + '）高于当前程序支持的版本（' + VERSION + '），请先升级程序');
    }

    const bad = [];
    const datasets = json.datasets.filter(function (d) {
      if (!d || typeof d.id !== 'string' || !d.id || typeof d.name !== 'string') { bad.push('数据集缺少 id 或名称'); return false; }
      if (d.type !== 'financial' && !Array.isArray(d.rows)) { bad.push('「' + d.name + '」没有数据行'); return false; }
      return true;
    }).map(d => window.Fin ? Fin.withProvenance(d) : d);
    if (!datasets.length) throw new Error('备份文件里没有可恢复的数据集');

    const messages = {};
    const rawMsg = json.messages || {};
    Object.keys(rawMsg).forEach(function (id) {
      if (Array.isArray(rawMsg[id])) messages[id] = rawMsg[id];
    });

    return {
      app: MARK, version: json.version, createdAt: json.createdAt || null,
      datasets: datasets, messages: messages,
      skipped: bad
    };
  }

  /**
   * 写回本机浏览器
   * @param {object} json  parseText 的返回值
   * @param {'merge'|'replace'} mode  merge=按 id 覆盖同名，其余保留；replace=先清空现有数据
   */
  async function restore(json, mode) {
    if (window.Demo && window.Demo.enabled()) throw window.Demo.readOnlyError();

    let replaced = 0;
    if (mode === 'replace') {
      const existing = await Store.listDatasets();
      for (let i = 0; i < existing.length; i++) {
        await Store.deleteDataset(existing[i].id);
        replaced++;
      }
    }

    for (let i = 0; i < json.datasets.length; i++) {
      await Store.saveDataset(json.datasets[i]);
    }
    const ids = Object.keys(json.messages);
    for (let i = 0; i < ids.length; i++) {
      await Store.saveMessages(ids[i], json.messages[ids[i]]);
    }
    return { datasets: json.datasets.length, messages: ids.length, replaced: replaced };
  }

  return {
    MARK: MARK,
    VERSION: VERSION,
    build: build,
    parseText: parseText,
    restore: restore,
    stamp: stamp,
    sizeOf: sizeOf
  };
})();
