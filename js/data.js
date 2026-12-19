/* data.js — CSV/JSON 解析、类型推断、字段统计、示例数据、格式化工具 */
window.DataUtil = (function () {
  'use strict';

  /* ---------- 基础格式化 ---------- */

  function parseNumber(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    let s = String(v).trim();
    if (!s) return null;
    s = s.replace(/[\s,，¥$€£₩%]/g, '');
    if (!s) return null;
    let mult = 1;
    if (/万$/.test(s)) { mult = 1e4; s = s.slice(0, -1); }
    else if (/亿$/.test(s)) { mult = 1e8; s = s.slice(0, -1); }
    else if (/[kK]$/.test(s)) { mult = 1e3; s = s.slice(0, -1); }
    else if (/[mM]$/.test(s) && s.length > 2) { mult = 1e6; s = s.slice(0, -1); }
    const n = Number(s);
    if (!isFinite(n)) return null;
    return n * mult;
  }

  function parseDateValue(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') {
      if (v > 1e12) return { ts: v, p: 'day' };
      if (v > 1e9) return { ts: v * 1000, p: 'day' };
      if (v >= 1900 && v <= 2200) return { ts: Date.UTC(v, 0, 1), p: 'year' };
      return null;
    }
    let s = String(v).trim();
    if (!s) return null;
    s = s.replace(/[年月]/g, '-').replace(/[日号]/g, '').replace(/\//g, '-').replace(/\./g, '-');
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
    if (m) return { ts: Date.UTC(+m[1], +m[2] - 1, +m[3]), p: 'day' };
    m = s.match(/^(\d{4})-(\d{1,2})$/);
    if (m) return { ts: Date.UTC(+m[1], +m[2] - 1, 1), p: 'month' };
    m = s.match(/^(\d{4})$/);
    if (m) { const y = +m[1]; if (y > 1900 && y < 2200) return { ts: Date.UTC(y, 0, 1), p: 'year' }; }
    m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (m) return { ts: Date.UTC(+m[1], +m[2] - 1, +m[3]), p: 'day' };
    m = s.match(/^(\d{4})(\d{2})$/);
    if (m) return { ts: Date.UTC(+m[1], +m[2] - 1, 1), p: 'month' };
    return null;
  }

  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  function formatDate(ts, precision) {
    if (ts === null || ts === undefined || !isFinite(ts)) return '—';
    const d = new Date(ts);
    const y = d.getUTCFullYear(), mo = pad(d.getUTCMonth() + 1), da = pad(d.getUTCDate());
    if (precision === 'year') return y + '年';
    if (precision === 'month') return y + '-' + mo;
    if (precision === 'quarter') return y + ' Q' + (Math.floor(d.getUTCMonth() / 3) + 1);
    if (precision === 'week') return y + '-' + mo + '-' + da;
    return y + '-' + mo + '-' + da;
  }

  function formatNum(v, opts) {
    opts = opts || {};
    if (v === null || v === undefined || !isFinite(v)) return '—';
    const abs = Math.abs(v);
    if (opts.percent) return (v * 100).toFixed(opts.digits == null ? 1 : opts.digits) + '%';
    if (opts.compact !== false) {
      if (abs >= 1e8) return trim(v / 1e8, 2) + '亿';
      if (abs >= 1e4) return trim(v / 1e4, 2) + '万';
    }
    if (abs > 0 && abs < 0.01) return v.toPrecision(2);
    if (Number.isInteger(v)) return v.toLocaleString('zh-CN');
    return trim(v, abs < 10 ? 2 : 1).toLocaleString('zh-CN');
  }

  function trim(v, digits) {
    let s = v.toFixed(digits);
    if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s;
  }

  function formatSigned(v, digits) {
    if (v > 0) return '+' + trim(v, digits == null ? 1 : digits);
    return trim(v, digits == null ? 1 : digits);
  }

  /* ---------- 解析 ---------- */

  function stripBOM(s) { return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s; }

  function detectDelimiter(text) {
    const line = text.split(/\r?\n/).find(function (l) { return l.trim().length > 0; }) || '';
    const cands = [',', '\t', ';', '|'];
    let best = ',', bestCount = 0;
    cands.forEach(function (d) {
      const c = line.split(d).length - 1;
      if (c > bestCount) { bestCount = c; best = d; }
    });
    return bestCount === 0 ? ',' : best;
  }

  function parseDelimited(text, delim) {
    const rows = [];
    let row = [], field = '', inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else inQuotes = false;
        } else field += ch;
      } else {
        if (ch === '"') inQuotes = true;
        else if (ch === delim) { row.push(field); field = ''; }
        else if (ch === '\n') { row.push(field); if (row.length > 1 || row[0] !== '') rows.push(row); row = []; field = ''; }
        else if (ch === '\r') { /* ignore */ }
        else field += ch;
      }
    }
    if (field.length || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  function parseJSONText(text) {
    const obj = JSON.parse(stripBOM(text));
    let arr = obj;
    if (!Array.isArray(arr)) {
      if (arr && Array.isArray(arr.data)) arr = arr.data;
      else if (arr && Array.isArray(arr.rows)) arr = arr.rows;
      else if (arr && typeof arr === 'object') arr = [arr];
      else throw new Error('JSON 需为对象数组');
    }
    const keys = [];
    arr.slice(0, 200).forEach(function (o) {
      if (o && typeof o === 'object') Object.keys(o).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
    });
    const matrix = [keys];
    arr.forEach(function (o) {
      matrix.push(keys.map(function (k) {
        const v = o ? o[k] : '';
        if (v && typeof v === 'object') return JSON.stringify(v);
        return v == null ? '' : v;
      }));
    });
    return matrix;
  }

  function dedupeHeaders(list) {
    const seen = {};
    return list.map(function (h, i) {
      let base = String(h == null ? '' : h).trim();
      if (!base) base = '字段' + (i + 1);
      let name = base, n = 2;
      while (seen[name]) { name = base + '_' + n; n++; }
      seen[name] = true;
      return name;
    });
  }

  function inferType(values) {
    const sample = [];
    for (let i = 0; i < values.length && sample.length < 400; i++) {
      const v = values[i];
      if (v === '' || v === null || v === undefined) continue;
      sample.push(v);
    }
    if (!sample.length) return { type: 'string' };
    let numOk = 0, dateOk = 0, dateP = 'day';
    const rank = { year: 1, quarter: 2, month: 3, week: 4, day: 5 };
    for (let i = 0; i < sample.length; i++) {
      if (parseNumber(sample[i]) !== null) numOk++;
      const d = parseDateValue(sample[i]);
      if (d) { dateOk++; if (rank[d.p] > rank[dateP]) dateP = d.p; }
    }
    const total = sample.length;
    if (dateOk / total >= 0.92 && dateOk >= numOk) return { type: 'date', precision: dateP };
    if (numOk / total >= 0.92) return { type: 'number' };
    return { type: 'string' };
  }

  function coerce(v, type) {
    if (type === 'number') return parseNumber(v);
    if (type === 'date') { const d = parseDateValue(v); return d ? d.ts : null; }
    if (v === null || v === undefined) return '';
    return String(v).trim();
  }

  let idSeq = 0;
  function newId() {
    idSeq++;
    return 'ds_' + Date.now().toString(36) + '_' + idSeq + Math.random().toString(36).slice(2, 6);
  }

  function buildDataset(name, matrix) {
    if (!matrix || matrix.length < 2) throw new Error('数据至少需要一行表头和一行内容');
    const headers = dedupeHeaders(matrix[0]);
    const rawRows = matrix.slice(1).filter(function (r) {
      return r.some(function (c) { return String(c == null ? '' : c).trim() !== ''; });
    });
    if (!rawRows.length) throw new Error('没有解析到有效数据行');
    const columns = headers.map(function (h, i) {
      const values = rawRows.map(function (r) { return r[i] == null ? '' : String(r[i]).trim(); });
      const t = inferType(values);
      return { key: h, name: h, type: t.type, precision: t.precision || null };
    });
    // 丢弃全空的列
    const kept = columns.filter(function (c, i) {
      return rawRows.some(function (r) { return String(r[i] == null ? '' : r[i]).trim() !== ''; });
    });
    const idxMap = columns.map(function (c) { return headers.indexOf(c.name); });
    const rows = rawRows.map(function (r) {
      const o = {};
      kept.forEach(function (c) {
        const i = idxMap[columns.indexOf(c)];
        o[c.name] = coerce(r[i], c.type);
      });
      return o;
    });
    // 比率型指标（0~1 且名称含"率/占比/比例"）标记为百分比展示
    kept.forEach(function (c) {
      if (c.type !== 'number') return;
      const st = statOf(rows.map(function (r) { return r[c.name]; }));
      if (st && st.min >= 0 && st.max <= 1 && /率|占比|比例|百分比|转化/.test(c.name)) c.percent = true;
    });
    return {
      id: newId(),
      name: name || '未命名数据集',
      createdAt: Date.now(),
      columns: kept,
      rows: rows,
      rowCount: rows.length
    };
  }

  function datasetFromText(name, text, filename) {
    const raw = stripBOM(String(text || ''));
    if (!raw.trim()) throw new Error('内容为空');
    const isJson = /\.json$/i.test(filename || '') || /^\s*[\[{]/.test(raw);
    if (isJson) return buildDataset(name, parseJSONText(raw));
    const delim = detectDelimiter(raw);
    return buildDataset(name, parseDelimited(raw, delim));
  }

  /* ---------- 统计 ---------- */

  function numericColumns(ds) { return ds.columns.filter(function (c) { return c.type === 'number'; }); }
  function dateColumns(ds) { return ds.columns.filter(function (c) { return c.type === 'date'; }); }
  function stringColumns(ds) { return ds.columns.filter(function (c) { return c.type === 'string'; }); }

  function values(ds, col) { return ds.rows.map(function (r) { return r[col]; }); }

  function distinctValues(ds, col, limit) {
    const seen = [], set = {};
    const rows = ds.rows;
    for (let i = 0; i < rows.length; i++) {
      const v = rows[i][col];
      const k = String(v);
      if (v === '' || v === null || v === undefined) continue;
      if (!set[k]) { set[k] = 1; seen.push(v); if (limit && seen.length >= limit) break; }
    }
    return seen;
  }

  function statOf(arr) {
    const v = arr.filter(function (x) { return typeof x === 'number' && isFinite(x); }).sort(function (a, b) { return a - b; });
    if (!v.length) return null;
    const n = v.length;
    const sum = v.reduce(function (a, b) { return a + b; }, 0);
    const mean = sum / n;
    const median = n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
    let sq = 0;
    for (let i = 0; i < n; i++) sq += (v[i] - mean) * (v[i] - mean);
    const std = n > 1 ? Math.sqrt(sq / (n - 1)) : 0;
    return { n: n, sum: sum, mean: mean, median: median, std: std, min: v[0], max: v[n - 1] };
  }

  function isIdLike(name) { return /(^|[_\s])(id|ID|编号|序号|代码|code|uuid|key)($|[_\s])/.test(name) || /^id$/i.test(name); }

  /* ---------- 示例数据（确定性随机） ---------- */

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function makeSample1() {
    const rnd = mulberry32(20261112);
    const regions = ['华东', '华南', '华北', '西南', '华中'];
    const products = ['智能手表', '无线耳机', '运动手环', '便携音箱'];
    const channels = ['线上商城', '线下门店', '分销代理'];
    const basePrice = { '智能手表': 1299, '无线耳机': 799, '运动手环': 399, '便携音箱': 599 };
    const regionF = { '华东': 1.45, '华南': 1.28, '华北': 1.1, '西南': 0.86, '华中': 0.95 };
    const margin = { '智能手表': 0.32, '无线耳机': 0.41, '运动手环': 0.46, '便携音箱': 0.28 };
    const rows = [['日期', '地区', '产品', '渠道', '销售额', '订单数', '利润']];
    for (let mi = 0; mi < 22; mi++) {
      const d = new Date(Date.UTC(2025, mi, 1));
      const monthIdx = d.getUTCMonth();
      const seasonal = 1 + 0.22 * Math.sin((monthIdx + 1) / 12 * Math.PI * 2) + (monthIdx === 10 || monthIdx === 11 ? 0.3 : 0) + (monthIdx === 1 ? -0.12 : 0);
      const growth = 1 + mi * 0.014;
      regions.forEach(function (rg, ri) {
        products.forEach(function (pd, pi) {
          channels.forEach(function (ch, ci) {
            // 固定跳过部分组合，保证每月构成一致，避免噪声淹没趋势
            if (((ri * 7 + pi * 3 + ci * 5) % 10) < 2) return;
            let qty = Math.round((60 + rnd() * 90) * regionF[rg] * seasonal * growth * (pd === '运动手环' ? 1.25 : 1));
            let amount = qty * basePrice[pd] * (0.88 + rnd() * 0.24);
            // 人为注入异常：2026-03 华南全渠道暴涨；2025-08 整体下滑
            const ym = d.getUTCFullYear() + '-' + pad(monthIdx + 1);
            if (ym === '2025-08') amount *= 0.7;
            if (ym === '2026-03' && rg === '华南') amount *= 1.9;
            const orders = Math.max(1, Math.round(qty * (0.72 + rnd() * 0.2)));
            const profit = amount * margin[pd] * (0.85 + rnd() * 0.3);
            rows.push([ym, rg, pd, ch, Math.round(amount), orders, Math.round(profit)]);
          });
        });
      });
    }
    return { name: '区域销售明细', matrix: rows, desc: '22 个月 · 5 地区 · 4 产品' };
  }

  function makeSample2() {
    const rnd = mulberry32(777);
    const channels = ['自然搜索', '社交媒体', '付费广告', '直接访问', '邮件营销'];
    const rows = [['日期', '渠道', '访问量', '转化率', '客单价', '新客数']];
    const start = Date.UTC(2025, 5, 1);
    let trend = 1;
    for (let i = 0; i < 518; i++) {
      const d = new Date(start + i * 86400000);
      const dow = d.getUTCDay();
      const weekend = dow === 0 || dow === 6 ? 0.78 : 1.04;
      trend += 0.0009;
      channels.forEach(function (ch, ci) {
        const f = [1.6, 1.15, 0.95, 0.75, 0.42][ci];
        let v = Math.round((4200 + rnd() * 1400) * f * weekend * trend);
        const ym = d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1);
        if (ym === '2026-02' && ch === '付费广告') v = Math.round(v * 3.6); // 异常投流
        const cvr = +(0.021 + rnd() * 0.014).toFixed(4);
        const aov = Math.round((260 + rnd() * 140) * (ch === '付费广告' ? 0.86 : 1));
        rows.push([formatDate(d.getTime(), 'day'), ch, v, cvr, aov, Math.round(v * cvr * 0.62)]);
      });
    }
    return { name: '网站流量日志', matrix: rows, desc: '518 天 · 5 渠道 · 日粒度' };
  }

  function makeSample3() {
    const rnd = mulberry32(4242);
    const stores = [
      ['国贸旗舰店', '北京'], ['西单店', '北京'], ['徐家汇店', '上海'],
      ['静安嘉里店', '上海'], ['天河城店', '广州'], ['深圳湾店', '深圳'],
      ['春熙路店', '成都'], ['江汉路店', '武汉']
    ];
    const rows = [['月份', '门店', '城市', '客流', '客单价', '营收', '满意度']];
    for (let mi = 0; mi < 24; mi++) {
      const d = new Date(Date.UTC(2025, 0, 1));
      d.setUTCMonth(d.getUTCMonth() + mi);
      const ym = d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1);
      stores.forEach(function (s, si) {
        const scale = [1.5, 0.9, 1.35, 1.1, 1.05, 1.2, 0.85, 0.95][si];
        const seasonal = 1 + 0.18 * Math.sin((d.getUTCMonth() + 2) / 12 * Math.PI * 2);
        let traffic = Math.round((9800 + rnd() * 2600) * scale * seasonal);
        if (ym === '2026-01') traffic = Math.round(traffic * 0.55); // 行业寒潮
        if (ym === '2026-01' && s[0] === '天河城店') traffic = Math.round(traffic * 0.55);
        const aov = Math.round((168 + rnd() * 96) * (scale > 1.2 ? 1.14 : 1));
        const revenue = traffic * aov * (0.19 + rnd() * 0.05);
        const csat = +(4.1 + rnd() * 0.75).toFixed(2);
        rows.push([ym, s[0], s[1], traffic, aov, Math.round(revenue), csat]);
      });
    }
    return { name: '门店运营月报', matrix: rows, desc: '24 个月 · 8 门店 · 6 指标' };
  }

  const SAMPLES = [
    { id: 'sales', title: '区域销售明细', desc: '22 个月 · 5 地区 · 4 产品', make: makeSample1 },
    { id: 'traffic', title: '网站流量日志', desc: '520 天 · 5 渠道 · 日粒度', make: makeSample2 },
    { id: 'stores', title: '门店运营月报', desc: '24 个月 · 8 门店', make: makeSample3 }
  ];

  return {
    parseNumber: parseNumber,
    parseDateValue: parseDateValue,
    detectDelimiter: detectDelimiter,
    parseDelimited: parseDelimited,
    parseJSONText: parseJSONText,
    formatDate: formatDate,
    formatNum: formatNum,
    formatSigned: formatSigned,
    buildDataset: buildDataset,
    datasetFromText: datasetFromText,
    numericColumns: numericColumns,
    dateColumns: dateColumns,
    stringColumns: stringColumns,
    values: values,
    distinctValues: distinctValues,
    statOf: statOf,
    isIdLike: isIdLike,
    SAMPLES: SAMPLES,
    pad: pad
  };
})();
