/* parse.js — 分隔文本 / JSON / JSONL / XML 的读取与成表 */
window.ImpParse = (function () {
  'use strict';

  const MAX_ROWS = 50000;

  function splitLines(text) {
    return String(text || '').replace(/^\ufeff/, '').split(/\r\n|\n|\r/);
  }

  /* ---------------- 分隔文本 ---------------- */

  /** 逐字符扫描，正确处理引号内的分隔符与换行 */
  function tokenize(text, delim) {
    const out = [];
    let row = [], cell = '', inQ = false;
    const s = String(text || '').replace(/^\ufeff/, '');
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (inQ) {
        if (c === '"') {
          if (s[i + 1] === '"') { cell += '"'; i++; }
          else inQ = false;
        } else cell += c;
      } else if (c === '"') {
        inQ = true;
      } else if (c === delim) {
        row.push(cell); cell = '';
      } else if (c === '\n') {
        row.push(cell); out.push(row); row = []; cell = '';
      } else if (c === '\r') {
        // 交给 \n 处理
      } else {
        cell += c;
      }
    }
    if (cell !== '' || row.length) { row.push(cell); out.push(row); }
    return out;
  }

  function parseDelimited(text, opts) {
    opts = opts || {};
    const delim = opts.delimiter || ',';
    let rows = tokenize(text, delim).filter(function (r) {
      return r.some(function (c) { return String(c).trim() !== ''; });
    });
    if (!rows.length) throw new Error('文件是空的，没有可解析的内容');
    if (rows.length > MAX_ROWS + 1) rows = rows.slice(0, MAX_ROWS + 1);

    const first = rows[0].map(function (c) { return String(c).trim(); });
    const headerLooksReal = first.some(function (c) { return c && !Kit.isNumericLike(c) && !Kit.parseDate(c); }) &&
      new Set(first).size === first.length &&
      first.filter(function (c) { return c !== ''; }).length >= Math.max(1, Math.ceil(first.length * 0.6));

    let headers, body;
    if (opts.hasHeader === false || !headerLooksReal) {
      headers = first.map(function (_, i) { return '列' + (i + 1); });
      body = rows;
    } else {
      headers = dedupe(first.map(function (c, i) { return c || ('列' + (i + 1)); }));
      body = rows.slice(1);
    }

    const width = headers.length;
    const norm = body.map(function (r) {
      const out = new Array(width);
      for (let i = 0; i < width; i++) {
        const v = r[i];
        out[i] = v === undefined ? '' : String(v).trim();
      }
      return out;
    });

    const table = buildTable(headers, norm);
    return { table: table, hasHeader: headerLooksReal, note: body.length >= MAX_ROWS ? '仅解析前 ' + MAX_ROWS + ' 行' : null };
  }

  function dedupe(list) {
    const seen = {};
    return list.map(function (h) {
      let name = String(h).trim() || '列';
      if (!seen[name]) { seen[name] = 1; return name; }
      seen[name] += 1;
      return name + '_' + seen[name];
    });
  }

  /* ---------------- 成表与类型推断 ---------------- */

  /**
   * @param {string[]} headers
   * @param {Array<Array<string|number|null>>} rawRows
   */
  function buildTable(headers, rawRows) {
    const columns = headers.map(function (name) {
      return { name: name, type: 'string', unit: null, precision: null };
    });

    const stats = columns.map(function () { return { num: 0, date: 0, nonEmpty: 0, pct: 0, units: {} }; });

    rawRows.forEach(function (row) {
      row.forEach(function (v, i) {
        if (v === null || v === undefined || String(v).trim() === '') return;
        const s = stats[i];
        s.nonEmpty++;
        const n = Kit.parseNum(v);
        if (n) { s.num++; if (n.unit) s.units[n.unit] = (s.units[n.unit] || 0) + 1; if (n.unit === '%') s.pct++; }
        else if (Kit.parseDate(v)) s.date++;
      });
    });

    columns.forEach(function (col, i) {
      const s = stats[i];
      if (!s.nonEmpty) { col.type = 'string'; return; }
      const numRatio = s.num / s.nonEmpty;
      const dateRatio = s.date / s.nonEmpty;
      if (numRatio >= 0.8) {
        col.type = 'number';
        if (s.pct / s.nonEmpty >= 0.5) {
          col.percent = true;
          col.unit = '%';
        } else {
          const keys = Object.keys(s.units).filter(function (k) { return k !== '%'; });
          if (keys.length && s.units[keys[0]] / s.nonEmpty >= 0.5) col.unit = keys[0];
        }
      } else if (dateRatio >= 0.8) {
        col.type = 'date';
        let prec = 'day';
        let month = 0, year = 0;
        rawRows.forEach(function (row) {
          const d = Kit.parseDate(row[i]);
          if (!d) return;
          if (d.precision === 'month') month++;
          if (d.precision === 'year') year++;
        });
        if (year > s.date * 0.6) prec = 'year';
        else if (month > s.date * 0.6) prec = 'month';
        col.precision = prec;
      }
    });

    const rows = rawRows.map(function (row) {
      return columns.map(function (col, i) {
        const v = row[i];
        if (v === null || v === undefined || String(v).trim() === '') return null;
        if (col.type === 'number') {
          const n = Kit.parseNum(v);
          return n ? n.value : null;
        }
        if (col.type === 'date') {
          const d = Kit.parseDate(v);
          return d ? d.ts : null;
        }
        return String(v).trim();
      });
    });

    return { columns: columns, rows: rows, rowCount: rows.length };
  }

  /* ---------------- JSON ---------------- */

  function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  function typeName(v) {
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'array';
    return typeof v;
  }

  function summarize(node, depth, acc) {
    depth = depth || 0;
    acc = acc || { depth: 0, nodes: 0, arrays: 0, objects: 0 };
    acc.nodes++;
    if (depth > acc.depth) acc.depth = depth;
    if (Array.isArray(node)) {
      acc.arrays++;
      const take = Math.min(node.length, 6);
      for (let i = 0; i < take; i++) summarize(node[i], depth + 1, acc);
    } else if (isPlainObject(node)) {
      acc.objects++;
      const keys = Object.keys(node);
      for (let i = 0; i < Math.min(keys.length, 50); i++) summarize(node[keys[i]], depth + 1, acc);
    }
    return acc;
  }

  /** 把对象按点路径展平，嵌套数组转成字符串 */
  function flatten(obj, prefix, out, depth) {
    prefix = prefix || '';
    out = out || {};
    depth = depth || 0;
    if (obj === null || obj === undefined) { out[prefix || 'value'] = null; return out; }
    if (Array.isArray(obj)) {
      if (depth >= 3) { out[prefix || 'value'] = arraysToText(obj); return out; }
      obj.slice(0, 5).forEach(function (v, i) {
        flatten(v, (prefix ? prefix + '.' : '') + '[' + (i + 1) + ']', out, depth + 1);
      });
      if (obj.length > 5) out[(prefix ? prefix + '.' : '') + '…'] = '共 ' + obj.length + ' 项';
      return out;
    }
    if (isPlainObject(obj)) {
      if (depth >= 3) { out[prefix || 'value'] = JSON.stringify(obj); return out; }
      const keys = Object.keys(obj);
      if (!keys.length) { out[prefix || 'value'] = '{}'; return out; }
      keys.forEach(function (k) { flatten(obj[k], prefix ? prefix + '.' + k : k, out, depth + 1); });
      return out;
    }
    out[prefix || 'value'] = obj;
    return out;
  }

  function arraysToText(arr) {
    return arr.map(function (v) {
      if (v === null || v === undefined) return '';
      if (typeof v === 'object') return JSON.stringify(v);
      return String(v);
    }).join('、').slice(0, 120);
  }

  /** 从任意 JSON 里找出最像表格的数组 */
  function findRows(root) {
    if (Array.isArray(root)) return { rows: root, path: '(根数组)' };
    if (!isPlainObject(root)) return null;
    let best = null;
    Object.keys(root).forEach(function (k) {
      const v = root[k];
      if (Array.isArray(v) && v.length >= 2 && v.some(isPlainObject)) {
        if (!best || v.length > best.rows.length) best = { rows: v, path: k };
      }
    });
    if (best) return best;
    // 再向下一层找
    const keys = Object.keys(root);
    for (let i = 0; i < keys.length; i++) {
      const v = root[keys[i]];
      if (isPlainObject(v)) {
        const inner = findRows(v);
        if (inner) return { rows: inner.rows, path: keys[i] + '.' + inner.path };
      }
    }
    return null;
  }

  function tableFromObjects(list) {
    const flat = list.map(function (item) {
      if (!isPlainObject(item)) return { value: item };
      return flatten(item, '', {}, 0);
    });
    const headers = [];
    flat.forEach(function (o) {
      Object.keys(o).forEach(function (k) { if (headers.indexOf(k) < 0) headers.push(k); });
    });
    if (!headers.length) return null;
    const capped = headers.slice(0, 40);
    const rows = flat.map(function (o) {
      return capped.map(function (k) {
        const v = o[k];
        if (v === null || v === undefined) return '';
        if (typeof v === 'object') return JSON.stringify(v);
        return String(v);
      });
    });
    return buildTable(capped, rows);
  }

  function parseJSON(text) {
    let root;
    try { root = JSON.parse(String(text).replace(/^\ufeff/, '')); }
    catch (e) { return { ok: false, error: 'JSON 解析失败：' + e.message }; }

    const s = summarize(root);
    const found = findRows(root);
    if (found) {
      const items = found.rows.filter(function (x) { return x !== null && x !== undefined; }).slice(0, MAX_ROWS);
      const table = tableFromObjects(items);
      if (table && table.columns.length) {
        return {
          ok: true, kind: 'table', table: table,
          structure: {
            shape: Array.isArray(root) ? '数组，共 ' + root.length + ' 项' : '对象，表格位于 ' + found.path,
            depth: s.depth, nodes: s.nodes,
            keys: Array.isArray(root) ? Object.keys(items[0] || {}).slice(0, 12) : Object.keys(root).slice(0, 12),
            rowsPath: found.path
          }
        };
      }
    }

    return {
      ok: true, kind: 'tree',
      structure: {
        shape: Array.isArray(root) ? '数组（' + root.length + ' 项，非对象）' : '对象',
        depth: s.depth, nodes: s.nodes,
        keys: Array.isArray(root) ? [] : Object.keys(root).slice(0, 20)
      },
      raw: root
    };
  }

  function parseJSONL(text) {
    const lines = splitLines(text).filter(function (l) { return l.trim() !== ''; });
    const items = [];
    let bad = 0;
    lines.slice(0, MAX_ROWS).forEach(function (l) {
      try { items.push(JSON.parse(l)); } catch (e) { bad++; }
    });
    if (!items.length) return { ok: false, error: '没有一行能被解析为 JSON' };
    const table = tableFromObjects(items.filter(isPlainObject));
    if (!table) return { ok: false, error: '每行 JSON 不是对象，无法成表' };
    return {
      ok: true, kind: 'table', table: table,
      structure: {
        shape: 'JSON Lines，共 ' + lines.length + ' 行' + (bad ? '（' + bad + ' 行解析失败已跳过）' : ''),
        depth: 2, nodes: items.length,
        keys: table.columns.slice(0, 12).map(function (c) { return c.name; })
      }
    };
  }

  /* ---------------- XML ---------------- */

  function parseXML(text) {
    const src = String(text).replace(/^\ufeff/, '');
    const doc = new DOMParser().parseFromString(src, 'text/xml');
    const err = doc.querySelector('parsererror');
    if (err) return { ok: false, error: 'XML 解析失败：' + (err.textContent || '').split('\n')[0] };

    const root = doc.documentElement;
    if (!root) return { ok: false, error: 'XML 没有根元素' };

    // 找重复出现的元素作为数据行
    let bestParent = null, bestTag = null, bestCount = 0;
    const all = root.getElementsByTagName('*');
    for (let i = 0; i < all.length; i++) {
      const node = all[i];
      const counts = {};
      for (let j = 0; j < node.children.length; j++) {
        const t = node.children[j].tagName;
        counts[t] = (counts[t] || 0) + 1;
      }
      Object.keys(counts).forEach(function (t) {
        if (counts[t] > bestCount) { bestCount = counts[t]; bestParent = node; bestTag = t; }
      });
    }

    if (!bestParent || bestCount < 2) {
      return {
        ok: true, kind: 'tree',
        structure: { shape: 'XML 根元素 <' + root.tagName + '>，未找到重复记录节点', depth: depthOf(root), nodes: all.length + 1, keys: childTags(root) }
      };
    }

    const rowsNodes = [];
    for (let i = 0; i < bestParent.children.length; i++) {
      if (bestParent.children[i].tagName === bestTag) rowsNodes.push(bestParent.children[i]);
    }

    const headers = [];
    rowsNodes.forEach(function (n) {
      for (let i = 0; i < n.attributes.length; i++) {
        const k = '@' + n.attributes[i].name;
        if (headers.indexOf(k) < 0) headers.push(k);
      }
      for (let i = 0; i < n.children.length; i++) {
        const t = n.children[i].tagName;
        if (headers.indexOf(t) < 0) headers.push(t);
      }
    });

    const rows = rowsNodes.slice(0, MAX_ROWS).map(function (n) {
      return headers.map(function (h) {
        if (h[0] === '@') {
          const a = n.getAttribute(h.slice(1));
          return a === null ? '' : a;
        }
        const c = n.getElementsByTagName(h)[0];
        return c ? (c.textContent || '').trim() : '';
      });
    });

    return {
      ok: true, kind: 'table', table: buildTable(headers, rows),
      structure: {
        shape: 'XML：<' + root.tagName + '> 下重复节点 <' + bestTag + '> × ' + rowsNodes.length,
        depth: depthOf(root), nodes: all.length + 1,
        keys: headers.slice(0, 12),
        note: '按重复节点展平成表格，属性以 @ 开头'
      }
    };
  }

  function childTags(node) {
    const out = [];
    for (let i = 0; i < node.children.length; i++) out.push(node.children[i].tagName);
    return out.slice(0, 20);
  }

  function depthOf(node) {
    let d = 0;
    for (let i = 0; i < node.children.length; i++) d = Math.max(d, depthOf(node.children[i]));
    return d + 1;
  }

  /* ---------------- HTML 页面表格 ---------------- */

  /** 提取页面里的 <table>，返回 {ok, tables:[table], structure} */
  function parseHTML(text) {
    let doc;
    try { doc = new DOMParser().parseFromString(String(text).replace(/^\ufeff/, ''), 'text/html'); }
    catch (e) { return { ok: false, error: 'HTML 解析失败：' + e.message }; }
    if (!doc) return { ok: false, error: 'HTML 解析失败' };

    // 去掉 script/style
    Array.prototype.forEach.call(doc.querySelectorAll('script,style,noscript'), function (n) { n.remove(); });

    const nodes = Array.prototype.slice.call(doc.querySelectorAll('table'));
    const tables = [];
    nodes.forEach(function (tb) {
      const table = htmlTable(tb);
      if (table && table.rows.length >= 2 && table.columns.length >= 2) tables.push(table);
    });
    if (!tables.length) {
      return {
        ok: false,
        error: '页面里没有可提取的数据表格（需要至少 2 行 × 2 列的 <table>）',
        structure: { shape: 'HTML 文档，未找到成规模表格', depth: 1, nodes: doc.querySelectorAll('*').length }
      };
    }
    return {
      ok: true, tables: tables,
      structure: {
        shape: 'HTML 页面，找到 ' + tables.length + ' 个数据表格',
        depth: 1, nodes: doc.querySelectorAll('*').length,
        note: '表格列数/行数取自 <table> 结构；单元格文本已去除标签'
      }
    };
  }

  function htmlTable(tb) {
    const trs = Array.prototype.slice.call(tb.querySelectorAll('tr')).slice(0, ImpParseMaxRows);
    if (trs.length < 2) return null;
    const grid = [];
    trs.forEach(function (tr, ri) {
      const cells = Array.prototype.slice.call(tr.children).filter(function (c) {
        const tag = c.tagName;
        return tag === 'TD' || tag === 'TH';
      });
      let ci = 0;
      cells.forEach(function (c) {
        while (grid[ri] && grid[ri][ci] !== undefined) ci++;
        const span = Math.max(1, parseInt(c.getAttribute('colspan') || '1', 10) || 1);
        const txt = (c.textContent || '').replace(/\s+/g, ' ').trim();
        for (let k = 0; k < span && k < 60; k++) {
          if (!grid[ri]) grid[ri] = [];
          grid[ri][ci + k] = k === 0 ? txt : '';
        }
        ci += span;
      });
    });
    // 补齐行宽
    let width = 0;
    grid.forEach(function (r) { if (r) { for (let i = 0; i < r.length; i++) if (r[i] !== undefined && i + 1 > width) width = i + 1; } });
    if (width < 2) return null;
    const norm = grid.filter(function (r) { return r; }).map(function (r) {
      const out = [];
      for (let i = 0; i < width; i++) out.push(r[i] === undefined ? '' : String(r[i]));
      return out;
    }).filter(function (r) { return r.some(function (v) { return v !== ''; }); });
    if (norm.length < 2) return null;

    const first = norm[0].map(function (v) { return v.trim(); });
    const headerLooksReal = first.some(function (c) { return c && !Kit.isNumericLike(c) && !Kit.parseDate(c); }) &&
      new Set(first).size === first.length;
    const headers = headerLooksReal
      ? first.map(function (c, i) { return c || ('列' + (i + 1)); })
      : first.map(function (_, i) { return '列' + (i + 1); });
    const body = headerLooksReal ? norm.slice(1) : norm;
    const dedup = {};
    const uniq = headers.map(function (h) {
      if (!dedup[h]) { dedup[h] = 1; return h; }
      dedup[h] += 1;
      return h + '_' + dedup[h];
    });
    return buildTable(uniq, body);
  }

  const ImpParseMaxRows = 20000;

  return {
    parseDelimited: parseDelimited,
    parseJSON: parseJSON,
    parseJSONL: parseJSONL,
    parseXML: parseXML,
    parseHTML: parseHTML,
    buildTable: buildTable,
    tokenize: tokenize,
    MAX_ROWS: MAX_ROWS
  };
})();
