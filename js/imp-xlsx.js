/* xlsx.js — 读取 .xlsx：解析 ZIP 容器 + 工作表 XML（依赖浏览器 DecompressionStream） */
window.ImpXlsx = (function () {
  'use strict';

  const MAX_ROWS = 50000;
  const MAX_COLS = 60;

  function supported() {
    return typeof DecompressionStream === 'function';
  }

  /* ---------------- ZIP ---------------- */

  function findEOCD(view) {
    const len = view.byteLength;
    const start = Math.max(0, len - 66000);
    for (let i = len - 22; i >= start; i--) {
      if (view.getUint32(i, true) === 0x06054b50) return i;
    }
    return -1;
  }

  async function readZip(buf) {
    const view = new DataView(buf);
    const eocd = findEOCD(view);
    if (eocd < 0) throw new Error('不是有效的 ZIP/XLSX 文件');

    const total = view.getUint16(eocd + 10, true);
    const cdOffset = view.getUint32(eocd + 16, true);
    if (total === 0xffff || cdOffset === 0xffffffff) throw new Error('暂不支持 ZIP64 格式的超大工作簿');

    const entries = {};
    let p = cdOffset;
    for (let i = 0; i < total; i++) {
      if (view.getUint32(p, true) !== 0x02014b50) break;
      const method = view.getUint16(p + 10, true);
      const compSize = view.getUint32(p + 20, true);
      const nameLen = view.getUint16(p + 28, true);
      const extraLen = view.getUint16(p + 30, true);
      const commentLen = view.getUint16(p + 32, true);
      const localOff = view.getUint32(p + 42, true);
      const name = utf8(view, p + 46, nameLen);
      entries[name] = { method: method, compSize: compSize, localOff: localOff };
      p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  function utf8(view, off, len) {
    let s = '';
    for (let i = 0; i < len; i++) s += String.fromCharCode(view.getUint8(off + i));
    try { return decodeURIComponent(escape(s)); } catch (e) { return s; }
  }

  async function entryData(buf, entry) {
    const view = new DataView(buf);
    const p = entry.localOff;
    if (view.getUint32(p, true) !== 0x04034b50) throw new Error('ZIP 条目损坏');
    const nameLen = view.getUint16(p + 26, true);
    const extraLen = view.getUint16(p + 28, true);
    const start = p + 30 + nameLen + extraLen;
    const raw = new Uint8Array(buf, start, entry.compSize);
    if (entry.method === 0) return raw;
    if (entry.method !== 8) throw new Error('不支持的压缩方式：' + entry.method);
    if (!supported()) throw new Error('当前浏览器不支持解压，请改用 Chrome 103+ / Edge 103+，或把表格另存为 CSV');
    const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const out = await new Response(stream).arrayBuffer();
    return new Uint8Array(out);
  }

  async function textOf(buf, entries, name) {
    if (!entries[name]) return null;
    const data = await entryData(buf, entries[name]);
    return new TextDecoder('utf-8').decode(data);
  }

  /* ---------------- 解析工作簿 ---------------- */

  function xmlDoc(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('工作表 XML 解析失败');
    return doc;
  }

  function tag(node, name) {
    return node.getElementsByTagName(name);
  }

  function attr(node, name) {
    for (let i = 0; i < node.attributes.length; i++) {
      const a = node.attributes[i];
      if (a.name === name || a.localName === name) return a.value;
    }
    return null;
  }

  function colIndex(ref) {
    const m = String(ref || '').match(/^([A-Z]+)/);
    if (!m) return 0;
    let n = 0;
    for (let i = 0; i < m[1].length; i++) n = n * 26 + (m[1].charCodeAt(i) - 64);
    return n - 1;
  }

  function rowIndex(ref) {
    const m = String(ref || '').match(/(\d+)$/);
    return m ? parseInt(m[1], 10) - 1 : -1;
  }

  const BUILTIN_DATE = { 14: 1, 15: 1, 16: 1, 17: 1, 18: 1, 19: 1, 20: 1, 21: 1, 22: 1, 45: 1, 46: 1, 47: 1 };

  function dateStyleIds(stylesXml) {
    const out = {};
    if (!stylesXml) return out;
    const doc = xmlDoc(stylesXml);
    const custom = {};
    const fmts = tag(doc, 'numFmt');
    for (let i = 0; i < fmts.length; i++) {
      const id = +attr(fmts[i], 'numFmtId');
      const code = attr(fmts[i], 'formatCode') || '';
      custom[id] = /[ymdhs]/i.test(code) && !/^[#0.,%\s]+$/.test(code);
    }
    const xfs = tag(doc, 'cellXfs')[0];
    if (!xfs) return out;
    const list = xfs.children;
    for (let i = 0; i < list.length; i++) {
      const id = +attr(list[i], 'numFmtId');
      if (BUILTIN_DATE[id] || custom[id]) out[i] = true;
    }
    return out;
  }

  function serialToISO(n, withTime) {
    // Excel 1900 日期系统（含 1900-02-29 的历史 bug），基准为 1899-12-30
    const ms = Math.round(n * 86400000);
    const d = new Date(Date.UTC(1899, 11, 30) + ms);
    const y = d.getUTCFullYear();
    const mo = d.getUTCMonth() + 1;
    const dd = d.getUTCDate();
    if (y < 1900 || y > 2200) return null;
    if (withTime && (d.getUTCHours() || d.getUTCMinutes())) {
      return y + '-' + Kit.pad(mo) + '-' + Kit.pad(dd) + ' ' + Kit.pad(d.getUTCHours()) + ':' + Kit.pad(d.getUTCMinutes());
    }
    return y + '-' + Kit.pad(mo) + '-' + Kit.pad(dd);
  }

  async function parse(arrayBuffer, options = {}) {
    const research = options.research === true;
    if (!supported()) {
      throw new Error('当前浏览器不支持解压（DecompressionStream）。请用 Chrome/Edge 103+，或把工作簿另存为 CSV 后导入');
    }
    const entries = await readZip(arrayBuffer);
    const wbXml = await textOf(arrayBuffer, entries, 'xl/workbook.xml');
    if (!wbXml) throw new Error('没有找到 xl/workbook.xml，可能不是 .xlsx 文件');

    const wb = xmlDoc(wbXml);
    if (research && ['1','true'].includes(attr(tag(wb, 'workbookPr')[0] || {attributes:[]}, 'date1904'))) throw Error('请先将 1904 日期系统工作簿转为 CSV');
    const relsXml = await textOf(arrayBuffer, entries, 'xl/_rels/workbook.xml.rels');
    const rels = {};
    if (relsXml) {
      const rdoc = xmlDoc(relsXml);
      const list = tag(rdoc, 'Relationship');
      for (let i = 0; i < list.length; i++) {
        rels[attr(list[i], 'Id')] = attr(list[i], 'Target');
      }
    }

    const sharedXml = await textOf(arrayBuffer, entries, 'xl/sharedStrings.xml');
    const shared = [];
    if (sharedXml) {
      const sdoc = xmlDoc(sharedXml);
      const sis = tag(sdoc, 'si');
      for (let i = 0; i < sis.length; i++) {
        const ts = sis[i].getElementsByTagName('t');
        let s = '';
        for (let j = 0; j < ts.length; j++) s += ts[j].textContent;
        shared.push(s);
      }
    }

    const styleDate = dateStyleIds(await textOf(arrayBuffer, entries, 'xl/styles.xml'));

    const sheetNodes = tag(wb, 'sheet');
    const sheets = [];
    for (let i = 0; i < sheetNodes.length; i++) {
      const name = attr(sheetNodes[i], 'name') || ('Sheet' + (i + 1));
      const state = attr(sheetNodes[i], 'state');
      if (state === 'hidden' || state === 'veryHidden') continue;
      const rid = attr(sheetNodes[i], 'id') || attr(sheetNodes[i], 'r:id');
      let target = rels[rid] || ('worksheets/sheet' + (i + 1) + '.xml');
      target = String(target).replace(/^\/?xl\//, '').replace(/^\.\//, '');
      const path = 'xl/' + target;
      const xml = await textOf(arrayBuffer, entries, path);
      if (!xml && research) throw Error('无法读取工作表');
      if (!xml) continue;
      if (sheets.length >= 12) break;
      sheets.push({ name: name, table: parseSheet(xml, shared, styleDate, research) });
    }

    if (!sheets.length) throw new Error('工作簿里没有可读取的工作表');
    return { sheets: sheets, hidden: sheetNodes.length - sheets.length };
  }

  function parseSheet(xml, shared, styleDate, research) {
    const doc = xmlDoc(xml);
    const rowsNodes = tag(doc, 'row');
    if (research && (rowsNodes.length>MAX_ROWS || tag(doc,'f').length)) throw Error('研究表须为数值粘贴，无公式，含表头最多 50000 行');
    const grid = [];
    let maxCol = -1;

    for (let i = 0; i < rowsNodes.length && i < MAX_ROWS; i++) {
      const rNode = rowsNodes[i];
      let r = rowIndex(attr(rNode, 'r'));
      if (r < 0) r = i;
      const cells = rNode.getElementsByTagName('c');
      if (research && (r>=MAX_ROWS || grid[r] || cells.length>MAX_COLS)) throw Error('研究表行列超限或行号重复');
      const row = [];
      for (let j = 0; j < cells.length && j < MAX_COLS; j++) {
        const c = cells[j];
        let ci = colIndex(attr(c, 'r'));
        if (ci < 0) ci = j;
        if (research && (ci>=MAX_COLS || row[ci]!==undefined || attr(c,'t')==='e')) throw Error('研究表有错误单元格、重复列或超过 60 列');
        if (ci >= MAX_COLS) continue;
        row[ci] = cellValue(c, shared, styleDate);
        if (ci > maxCol) maxCol = ci;
      }
      grid[r] = row;
    }

    const width = maxCol + 1;
    if (width <= 0) return { columns: [], rows: [], rowCount: 0 };

    const matrix = [];
    for (let r = 0; r < grid.length; r++) {
      const src = grid[r] || [];
      const line = new Array(width);
      for (let c = 0; c < width; c++) {
        const v = src[c];
        line[c] = (v === undefined || v === null) ? '' : v;
      }
      matrix.push(line);
    }

    const cleaned = matrix.filter(function (line) {
      return line.some(function (v) { return String(v).trim() !== ''; });
    });
    if (!cleaned.length) return { columns: [], rows: [], rowCount: 0 };

    const header = cleaned[0].map(function (v, i) {
      const s = String(v).trim();
      return s || ('列' + (i + 1));
    });
    if (research) {
      const matrix = cleaned.map(line=>line.map(v=>String(v??'').trim()));
      return {matrix};
    }
    const uniq = {};
    const headers = header.map(function (h) {
      if (!uniq[h]) { uniq[h] = 1; return h; }
      uniq[h] += 1;
      return h + '_' + uniq[h];
    });

    const body = cleaned.slice(1).map(function (line) {
      return line.map(function (v) { return v === null || v === undefined ? '' : String(v); });
    });

    return ImpParse.buildTable(headers, body);
  }

  function cellValue(c, shared, styleDate) {
    const t = attr(c, 't');
    const s = attr(c, 's');
    const vNode = c.getElementsByTagName('v')[0];
    const isNode = c.getElementsByTagName('is')[0];

    if (t === 'inlineStr') {
      if (!isNode) return '';
      const ts = isNode.getElementsByTagName('t');
      let str = '';
      for (let i = 0; i < ts.length; i++) str += ts[i].textContent;
      return str;
    }
    if (!vNode) return '';

    const raw = vNode.textContent;
    if (t === 's') {
      const idx = parseInt(raw, 10);
      return shared[idx] !== undefined ? shared[idx] : '';
    }
    if (t === 'str') return raw;
    if (t === 'b') return raw === '1' ? 'TRUE' : 'FALSE';
    if (t === 'e') return '';

    const num = parseFloat(raw);
    if (!isFinite(num)) return raw;
    if (s !== null && styleDate[+s]) {
      const iso = serialToISO(num, true);
      if (iso) return iso;
    }
    return num;
  }

  return { parse: parse, supported: supported };
})();
