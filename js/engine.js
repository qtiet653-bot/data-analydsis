/* engine.js — 自然语言查询解析与分析执行引擎 */
window.Engine = (function () {
  'use strict';

  const U = window.DataUtil;

  /* 指标格式化：比率型指标自动按百分比呈现（每次分析切换） */
  let NUM = U.formatNum;
  function pctFmt(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return (v * 100).toFixed(2) + '%';
  }
  function fmtCol(v, col) {
    return col && col.percent ? pctFmt(v) : U.formatNum(v);
  }

  /* ================= 归一化 ================= */

  function normalize(s) {
    return String(s || '')
      .replace(/[\uff01-\uff5e]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xfee0); })
      .replace(/\u3000/g, ' ')
      .toLowerCase()
      .replace(/[\s,，。、;；:：!！?？"'“”‘’()（）\[\]【】{}<>《》~`]/g, '');
  }

  function esc(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  /* ================= 词表 ================= */

  const WORDS = {
    anomaly: ['异常', '离群', 'outlier', '突变', '突增', '突降', '暴跌', '暴涨', '骤增', '骤降', '波动', '可疑', '不正常', '偏离', '离群点'],
    correlation: ['相关', '关系', '关联', '散点', 'scatter', '线性', '影响'],
    trend: ['趋势', '走势', '变化', '增长', '下降', '环比', '同比', '逐月', '逐日', '时间线', '演变', '随时间', '波动趋势', 'line'],
    distribution: ['分布', '占比', '构成', '结构', '比例', '份额', '贡献', '组成', '比重'],
    compare: ['对比', '比较', '相比', '差异', '差距', 'vs', '排名', '排行', 'top', '排序', '领先', '垫底', '谁最高', '哪个最高', '哪个最低', '最高的是', '最低的是', '高低'],
    filter: ['筛选', '找出', '查找', '列出', '显示', '查看', '哪些', '满足', '符合', '查询'],
    summary: ['概览', '概况', '总体', '整体', '描述', '总结', '画像', '数据情况', '基本情况', '汇总一下', '全貌']
  };

  const AGG_RULES = [
    { agg: 'distinct', words: ['去重', '唯一值', '不重复', 'distinct', '独立'] },
    { agg: 'median', words: ['中位数', 'median'] },
    { agg: 'avg', words: ['平均', '均值', '人均', 'avg', '平均数'] },
    { agg: 'max', words: ['最大值', '峰值', '最高值', 'max'] },
    { agg: 'min', words: ['最小值', '谷值', '最低值', 'min'] },
    { agg: 'count', words: ['数量', '条数', '记录数', '次数', 'count', '多少个', '多少条', '几笔'] },
    { agg: 'sum', words: ['总和', '合计', '求和', '总计', '总额', '总量', '累计', 'sum'] }
  ];

  const RANK_RE = /(?:排名|排行|排序|top\d*|前\d+|最高|最低|最多|最少|哪个更|领先|垫底)/;

  const AGG_LABEL = { sum: '求和', avg: '平均值', max: '最大值', min: '最小值', count: '计数', distinct: '去重计数', median: '中位数' };

  const OP_RULES = [
    { op: 'gte', re: '(?:大于等于|不小于|不低于|至少|>=|≥)' },
    { op: 'lte', re: '(?:小于等于|不大于|不超过|至多|<=|≤)' },
    { op: 'gt', re: '(?:大于|超过|高于|多于|超出|>)' },
    { op: 'lt', re: '(?:小于|低于|少于|不足|<)' },
    { op: 'ne', re: '(?:不等于|≠|不是)' },
    { op: 'eq', re: '(?:等于|==|=|是|为)' }
  ];

  const OP_LABEL = { gt: '>', gte: '≥', lt: '<', lte: '≤', eq: '=', ne: '≠', in: '属于', contains: '包含' };

  function hasAny(nq, words) {
    for (let i = 0; i < words.length; i++) if (nq.indexOf(normalize(words[i])) >= 0) return words[i];
    return null;
  }

  function detectAgg(nq, hasMetric) {
    for (let i = 0; i < AGG_RULES.length; i++) {
      if (hasAny(nq, AGG_RULES[i].words)) return AGG_RULES[i].agg;
    }
    if (/多少/.test(nq) && !hasMetric) return 'count';
    return null;
  }

  /* 未显式指定聚合方式时，按指标语义推断：比率/评分类取均值，其余求和 */
  function defaultAggFor(col, ds) {
    if (!col) return 'count';
    if (/率|占比|比例|百分比|满意|评分|得分|指数|单价|均价|客单|平均|均温|气温/.test(col.name)) return 'avg';
    if (ds) {
      const st = U.statOf(U.values(ds, col.name));
      if (st && st.min >= 0 && st.max <= 1) return 'avg';
    }
    return 'sum';
  }

  /* ================= 字段匹配 ================= */

  function columnMentions(nq, columns) {
    const out = [];
    columns.forEach(function (c) {
      const key = normalize(c.name);
      if (!key) return;
      let idx = nq.indexOf(key);
      while (idx >= 0) {
        out.push({ col: c, at: idx, len: key.length });
        idx = nq.indexOf(key, idx + 1);
      }
    });
    out.sort(function (a, b) { return a.at - b.at; });
    // 去掉被更长字段名完全覆盖的匹配（如"销售额"与"销售额度"）
    return out.filter(function (m) {
      return !out.some(function (o) {
        return o !== m && o.at <= m.at && o.at + o.len >= m.at + m.len && o.len > m.len;
      });
    });
  }

  function detectGroupBy(nq, ds, mentions, exclude) {
    for (let i = 0; i < mentions.length; i++) {
      const m = mentions[i];
      if (exclude.indexOf(m.col.name) >= 0) continue;
      if (m.col.type === 'number') continue;
      const before = nq.slice(Math.max(0, m.at - 5), m.at);
      if (/(按|按照|各|各个|每|每个|分别|分组|分|不同)$/.test(before)) return m.col;
    }
    // 「按」后面只跟了一个分类字段
    if (/按|各|每|分组/.test(nq)) {
      const cands = mentions.filter(function (m) {
        return m.col.type !== 'number' && exclude.indexOf(m.col.name) < 0;
      });
      const uniq = [];
      cands.forEach(function (c) { if (!uniq.some(function (u) { return u.name === c.col.name; })) uniq.push(c.col); });
      if (uniq.length === 1) return uniq[0];
    }
    return null;
  }

  function detectFilters(nq, ds, mentions) {
    const filters = [];
    const used = {};

    // 1. 数值比较： 字段 + 比较词 + 数字
    ds.columns.forEach(function (c) {
      if (c.type !== 'number') return;
      const key = esc(normalize(c.name));
      for (let i = 0; i < OP_RULES.length; i++) {
        const re = new RegExp(key + '(' + OP_RULES[i].re + ')(-?[0-9]+(?:\\.[0-9]+)?)(万|亿|k|K)?');
        const m = nq.match(re);
        if (m) {
          let v = parseFloat(m[2]);
          const unit = m[3] || '';
          if (unit === '万') v *= 1e4; else if (unit === '亿') v *= 1e8; else if (/k/i.test(unit)) v *= 1e3;
          filters.push({ col: c.name, type: c.type, op: OP_RULES[i].op, value: v, label: c.name + ' ' + OP_LABEL[OP_RULES[i].op] + ' ' + NUM(v) });
          used[c.name] = true;
          break;
        }
      }
    });

    // 2. 分类值：查询中出现某个字段值
    const catCols = ds.columns.filter(function (c) { return c.type === 'string'; });
    const hits = {};
    catCols.forEach(function (c) {
      const vals = U.distinctValues(ds, c.name, 400);
      if (vals.length > 300) return;
      vals.forEach(function (v) {
        const key = normalize(v);
        if (!key || key.length < 2) return;
        if (nq.indexOf(key) >= 0) {
          if (!hits[c.name]) hits[c.name] = [];
          if (hits[c.name].indexOf(v) < 0) hits[c.name].push(v);
        }
      });
    });
    Object.keys(hits).forEach(function (colName) {
      if (used[colName]) return;
      const vals = hits[colName];
      if (vals.length === 1) {
        filters.push({ col: colName, type: 'string', op: 'eq', value: vals[0], label: colName + ' = ' + vals[0] });
      } else {
        filters.push({ col: colName, type: 'string', op: 'in', value: vals, label: colName + ' ∈ {' + vals.join('、') + '}' });
      }
    });

    return filters;
  }

  function detectTimeRange(nq, dateCol) {
    if (!dateCol) return null;
    const now = new Date();
    const todayTs = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const endOfToday = todayTs + 86400000;
    let m;

    m = nq.match(/最近(\d+)(天|日|周|个?月|年)/);
    if (m) {
      const n = +m[1];
      const unit = m[2];
      if (unit === '天' || unit === '日') {
        return { start: todayTs - (n - 1) * 86400000, end: endOfToday, label: '最近' + n + '天' };
      }
      if (unit === '周') {
        return { start: todayTs - n * 7 * 86400000, end: endOfToday, label: '最近' + n + '周' };
      }
      if (/月/.test(unit)) {
        const s = new Date(now.getFullYear(), now.getMonth() - (n - 1), 1);
        return { start: Date.UTC(s.getFullYear(), s.getMonth(), 1), end: endOfToday, label: '最近' + n + '个月' };
      }
      return { start: Date.UTC(now.getFullYear() - n + 1, 0, 1), end: endOfToday, label: '最近' + n + '年' };
    }

    m = nq.match(/(本|这个|上|下)(个)?(月|季度|年|周)/);
    if (m) {
      const dir = m[1] === '上' ? -1 : (m[1] === '下' ? 1 : 0);
      const unit = m[3];
      if (unit === '月') {
        const d = new Date(now.getFullYear(), now.getMonth() + dir, 1);
        return { start: Date.UTC(d.getFullYear(), d.getMonth(), 1), end: Date.UTC(d.getFullYear(), d.getMonth() + 1, 1), label: m[1] + '月' };
      }
      if (unit === '年') {
        const y = now.getFullYear() + dir;
        return { start: Date.UTC(y, 0, 1), end: Date.UTC(y + 1, 0, 1), label: m[1] + '年' };
      }
      if (unit === '季度') {
        const q = Math.floor(now.getMonth() / 3) + dir;
        const y = now.getFullYear() + Math.floor(q / 4);
        const qq = ((q % 4) + 4) % 4;
        return { start: Date.UTC(y, qq * 3, 1), end: Date.UTC(y, qq * 3 + 3, 1), label: m[1] + '季度' };
      }
      if (unit === '周') {
        const t = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const dow = (t.getDay() + 6) % 7;
        const s = Date.UTC(t.getFullYear(), t.getMonth(), t.getDate() - dow + dir * 7);
        return { start: s, end: s + 7 * 86400000, label: m[1] + '周' };
      }
    }

    m = nq.match(/(\d{4})年(?:(\d{1,2})月)?/);
    if (m) {
      const y = +m[1];
      if (m[2]) {
        const mo = +m[2] - 1;
        return { start: Date.UTC(y, mo, 1), end: Date.UTC(y, mo + 1, 1), label: y + '年' + m[2] + '月' };
      }
      return { start: Date.UTC(y, 0, 1), end: Date.UTC(y + 1, 0, 1), label: y + '年' };
    }
    m = nq.match(/(\d{4})-(\d{1,2})/);
    if (m) {
      const y = +m[1], mo = +m[2] - 1;
      return { start: Date.UTC(y, mo, 1), end: Date.UTC(y, mo + 1, 1), label: m[1] + '-' + m[2] };
    }
    return null;
  }

  function detectGrain(nq, spanDays) {
    if (/年度|每年|按年|逐年|年趋势/.test(nq)) return 'year';
    if (/季度|按季|逐季/.test(nq)) return 'quarter';
    if (/月度|按月|每月|逐月|月份/.test(nq)) return 'month';
    if (/每周|按周|逐周|周度/.test(nq)) return 'week';
    if (/每日|按天|每天|逐日|日度/.test(nq)) return 'day';
    return null;
  }

  function autoGrain(spanDays) {
    if (spanDays > 760) return 'year';
    if (spanDays > 120) return 'month';
    if (spanDays > 35) return 'week';
    return 'day';
  }

  /* 依据数据自身的采样间隔推断粒度（月度数据即使用户没明说也按月聚合） */
  function inferNaturalGrain(tsList) {
    const uniq = Array.from(new Set(tsList)).sort(function (a, b) { return a - b; });
    if (uniq.length < 3) return null;
    const gaps = [];
    for (let i = 1; i < uniq.length; i++) gaps.push((uniq[i] - uniq[i - 1]) / 86400000);
    gaps.sort(function (a, b) { return a - b; });
    const med = gaps[Math.floor(gaps.length / 2)];
    if (med >= 300) return 'year';
    if (med >= 80) return 'quarter';
    if (med >= 25) return 'month';
    if (med >= 6) return 'week';
    return null;
  }

  /* 选择合适的分类维度作为分组依据 */
  function pickCategory(ds, nq, filters, exclude) {
    const cats = ds.columns.filter(function (c) { return c.type === 'string' && exclude.indexOf(c.name) < 0; });
    if (!cats.length) return null;
    const mentioned = cats.find(function (c) { return nq.indexOf(normalize(c.name)) >= 0; });
    if (mentioned) return mentioned;
    const f = filters.find(function (x) { return x.type === 'string'; });
    if (f) {
      const c = cats.find(function (x) { return x.name === f.col; });
      if (c) return c;
    }
    let best = null, bestScore = -1;
    cats.forEach(function (c) {
      if (U.isIdLike(c.name)) return;
      const n = U.distinctValues(ds, c.name, 80).length;
      if (n < 2) return;
      const score = n <= 30 ? 100 - n : 0;
      if (score > bestScore) { bestScore = score; best = c; }
    });
    return best || cats[0];
  }

  /* ================= 解析主流程 ================= */

  function parse(question, ds) {
    const raw = String(question || '').trim();
    const nq = normalize(raw);
    const notes = [];
    const mentions = columnMentions(nq, ds.columns);
    const pickedMetricMentions = [];

    // 时间字段与时间范围
    const dateCols = U.dateColumns(ds);
    const timeCol = dateCols.find(function (c) { return nq.indexOf(normalize(c.name)) >= 0; }) || dateCols[0] || null;
    const timeRange = detectTimeRange(nq, timeCol);

    // 度量：被提及的数值列（按出现顺序）
    const nums = ds.columns.filter(function (c) { return c.type === 'number' && !U.isIdLike(c.name); });
    nums.forEach(function (c) {
      const at = nq.indexOf(normalize(c.name));
      if (at >= 0) pickedMetricMentions.push({ col: c, at: at });
    });
    pickedMetricMentions.sort(function (a, b) { return a.at - b.at; });

    let metrics = pickedMetricMentions.map(function (m) { return m.col; });
    const groupByCol = detectGroupBy(nq, ds, mentions, metrics.map(function (m) { return m.name; }));
    if (groupByCol) metrics = metrics.filter(function (c) { return c.name !== groupByCol.name; });

    const agg = detectAgg(nq, metrics.length > 0);
    if (!metrics.length) {
      const scored = nums.map(function (c) {
        const st = U.statOf(U.values(ds, c.name));
        return { c: c, v: st ? st.std : 0 };
      }).filter(function (x) { return x.v > 0; }).sort(function (a, b) { return b.v - a.v; });
      if (scored.length) metrics = [scored[0].c];
    }
    metrics = metrics.slice(0, 2);
    const aggMode = agg || defaultAggFor(metrics[0], ds);

    const filters = detectFilters(nq, ds, mentions);

    // 意图判定
    const hasDate = !!timeCol;
    const anomalyW = hasAny(nq, WORDS.anomaly);
    const corrW = hasAny(nq, WORDS.correlation);
    const trendW = hasAny(nq, WORDS.trend);
    const distW = hasAny(nq, WORDS.distribution);
    const cmpW = hasAny(nq, WORDS.compare);
    const filtW = hasAny(nq, WORDS.filter);
    const sumW = hasAny(nq, WORDS.summary);
    const rankW = RANK_RE.test(nq);
    const catMentioned = mentions.some(function (m) { return m.col.type === 'string'; });
    const recognized = !!mentions.length || !!filters.length || !!(anomalyW || corrW || trendW || distW || cmpW || filtW || sumW) || rankW;

    let intent;
    if (anomalyW) intent = 'anomaly';
    else if (corrW && nums.length >= 2) intent = 'correlation';
    else if (trendW && hasDate) intent = 'trend';
    else if (distW && (groupByCol || catMentioned)) intent = 'distribution';
    else if (cmpW || rankW) intent = 'compare';
    else if (groupByCol) intent = 'aggregate';
    else if (filters.length || filtW) intent = 'filter';
    else if (sumW) intent = 'summary';
    else if (hasDate && metrics.length) intent = 'trend';
    else intent = 'summary';

    if (!recognized && !groupByCol) {
      intent = 'summary';
      notes.push('没有识别到具体字段或分析动作，先给出整体概览');
    }

    // 分组维度补全 / 兜底
    let groupBy = groupByCol ? groupByCol.name : null;
    if (!groupBy && (intent === 'aggregate' || intent === 'compare' || intent === 'distribution')) {
      const guess = pickCategory(ds, nq, filters, metrics.map(function (m) { return m.name; }));
      if (guess) {
        groupBy = guess.name;
        notes.push('未指定分组维度，自动选用「' + guess.name + '」');
      } else {
        intent = 'summary';
        notes.push('当前数据没有合适的分类字段，改为整体概览');
      }
    }

    return finalize({
      intent: intent, ds: ds, metric: metrics[0] || null, metrics: metrics,
      groupBy: groupBy, timeCol: timeCol, timeRange: timeRange,
      grain: detectGrain(nq), filters: filters, agg: aggMode,
      limit: detectLimit(nq),
      sort: /升序|asc|从小到大|从低到高|最少|最低/.test(nq) ? 'asc' : 'desc',
      nq: nq, raw: raw, notes: notes
    });
  }

  function detectLimit(nq) {
    let m = nq.match(/(?:前|top|排名前|最高的?|最低的?|最多的?|最少的?)(\d+)/);
    if (m) return +m[1];
    if (/排名|排行|top|前几/.test(nq)) return 5;
    return null;
  }

  function finalize(plan) {
    plan.notes = plan.notes || [];
    if (plan.timeRange) {
      plan.filters = plan.filters.concat([{
        col: plan.timeCol.name, type: 'date', op: 'range',
        value: [plan.timeRange.start, plan.timeRange.end],
        label: plan.timeCol.name + ' ∈ ' + plan.timeRange.label
      }]);
    }
    return plan;
  }

  /* ================= 执行辅助 ================= */

  function applyFilters(ds, filters) {
    if (!filters || !filters.length) return ds.rows;
    return ds.rows.filter(function (r) {
      return filters.every(function (f) {
        const v = r[f.col];
        switch (f.op) {
          case 'gt': return typeof v === 'number' && v > f.value;
          case 'gte': return typeof v === 'number' && v >= f.value;
          case 'lt': return typeof v === 'number' && v < f.value;
          case 'lte': return typeof v === 'number' && v <= f.value;
          case 'eq': return String(v) === String(f.value);
          case 'ne': return String(v) !== String(f.value);
          case 'in': return f.value.indexOf(String(v)) >= 0;
          case 'contains': return String(v).indexOf(f.value) >= 0;
          case 'range': return typeof v === 'number' && v >= f.value[0] && v < f.value[1];
          default: return true;
        }
      });
    });
  }

  function aggregateValues(rows, col, agg) {
    if (agg === 'count') return rows.length;
    if (agg === 'distinct') {
      const s = {};
      rows.forEach(function (r) { if (r[col] !== '' && r[col] !== null) s[r[col]] = 1; });
      return Object.keys(s).length;
    }
    const vals = rows.map(function (r) { return r[col]; }).filter(function (v) { return typeof v === 'number' && isFinite(v); });
    if (!vals.length) return null;
    if (agg === 'sum') return vals.reduce(function (a, b) { return a + b; }, 0);
    if (agg === 'avg') return vals.reduce(function (a, b) { return a + b; }, 0) / vals.length;
    if (agg === 'max') return Math.max.apply(null, vals);
    if (agg === 'min') return Math.min.apply(null, vals);
    if (agg === 'median') return U.statOf(vals).median;
    return null;
  }

  function bucketOf(ts, grain) {
    const d = new Date(ts);
    const y = d.getUTCFullYear(), m = d.getUTCMonth(), day = d.getUTCDate();
    if (grain === 'year') return { key: y + '年', order: y };
    if (grain === 'quarter') {
      const q = Math.floor(m / 3);
      return { key: y + ' Q' + (q + 1), order: y * 4 + q };
    }
    if (grain === 'month') return { key: y + '-' + U.pad(m + 1), order: y * 12 + m };
    if (grain === 'week') {
      const base = Date.UTC(y, m, day);
      const dow = (new Date(base).getUTCDay() + 6) % 7;
      const t = base - dow * 86400000;
      const dd = new Date(t);
      return { key: U.pad(dd.getUTCMonth() + 1) + '-' + U.pad(dd.getUTCDate()), order: Math.floor(t / 86400000 / 7) };
    }
    return { key: y + '-' + U.pad(m + 1) + '-' + U.pad(day), order: Math.floor(Date.UTC(y, m, day) / 86400000) };
  }

  function groupSeries(rows, keyCol, metrics, agg, grain) {
    const map = new Map();
    rows.forEach(function (r) {
      let key, order;
      if (grain) {
        const v = r[keyCol];
        if (typeof v !== 'number') return;
        const b = bucketOf(v, grain);
        key = b.key; order = b.order;
      } else {
        const v = r[keyCol];
        key = (v === '' || v === null || v === undefined) ? '未填写' : String(v);
        order = key;
      }
      if (!map.has(key)) map.set(key, { key: key, order: order, rows: [] });
      map.get(key).rows.push(r);
    });
    const list = Array.from(map.values());
    list.sort(function (a, b) {
      if (grain) return a.order - b.order;
      return String(a.order).localeCompare(String(b.order), 'zh-CN');
    });
    list.forEach(function (g) {
      g.values = metrics.map(function (m) {
        return m ? aggregateValues(g.rows, m.name, agg) : g.rows.length;
      });
      g.count = g.rows.length;
    });
    return list;
  }

  function pct(a, b) { return b ? a / b : 0; }

  function fmtDelta(cur, prev) {
    if (prev === null || prev === undefined || prev === 0 || cur === null) return null;
    return (cur - prev) / Math.abs(prev);
  }

  /* ================= 各意图的分析执行 ================= */

  function metricName(m, agg) {
    if (!m) return '记录数';
    return m.name;
  }

  function runTrend(plan) {
    const ds = plan.ds;
    const rows = applyFilters(ds, plan.filters);
    if (!rows.length) return emptyResult(plan);
    const timeCol = plan.timeCol;
    const tsList = rows.map(function (r) { return r[timeCol.name]; }).filter(function (v) { return typeof v === 'number'; });
    if (!tsList.length) return emptyResult(plan);
    const spanDays = (Math.max.apply(null, tsList) - Math.min.apply(null, tsList)) / 86400000;
    const fullTs = ds.rows.map(function (r) { return r[timeCol.name]; }).filter(function (v) { return typeof v === 'number'; });
    const grain = plan.grain || inferNaturalGrain(fullTs.length >= 3 ? fullTs : tsList) || autoGrain(spanDays);

    const groups = groupSeries(rows, timeCol.name, plan.metrics, plan.agg, grain);
    const cats = groups.map(function (g) { return g.key; });
    const series = plan.metrics.map(function (m, i) {
      return { name: metricName(m, plan.agg), data: groups.map(function (g) { return g.values[i]; }) };
    });
    if (!series.length) series.push({ name: '记录数', data: groups.map(function (g) { return g.count; }) });

    const primary = series[0].data.slice();
    const conclusions = [];
    const first = primary[0], last = primary[primary.length - 1];
    const direction = last > first ? '上升' : (last < first ? '下降' : '基本持平');
    const totalChg = fmtDelta(last, first);

    conclusions.push('「' + series[0].name + '」在 ' + cats[0] + ' 至 ' + cats[cats.length - 1] + ' 期间' + direction +
      (totalChg === null ? '。' : '，由 ' + NUM(first) + ' 变为 ' + NUM(last) + '（' + U.formatSigned(totalChg * 100) + '%）。'));

    let maxIdx = 0, minIdx = 0;
    primary.forEach(function (v, i) {
      if (v !== null && v > primary[maxIdx]) maxIdx = i;
      if (v !== null && v < primary[minIdx]) minIdx = i;
    });
    conclusions.push('峰值出现在 ' + cats[maxIdx] + '（' + NUM(primary[maxIdx]) + '），谷值出现在 ' +
      cats[minIdx] + '（' + NUM(primary[minIdx]) + '），峰谷差距 ' +
      NUM(Math.abs(primary[maxIdx] - primary[minIdx])) + '。');

    // 环比波动最大的一期
    let bigJump = null;
    for (let i = 1; i < primary.length; i++) {
      const d = fmtDelta(primary[i], primary[i - 1]);
      if (d !== null && (!bigJump || Math.abs(d) > Math.abs(bigJump.d))) bigJump = { i: i, d: d };
    }
    if (bigJump) {
      conclusions.push('变化最剧烈的是 ' + cats[bigJump.i] + '，环比 ' + U.formatSigned(bigJump.d * 100) + '%，是整段时间内的主要拐点。');
    }

    if (primary.length >= 4) {
      const inc = [];
      for (let i = 1; i < primary.length; i++) inc.push(primary[i] > primary[i - 1]);
      const lastSeq = inc.slice(-3);
      const upCount = lastSeq.filter(Boolean).length;
      if (upCount === lastSeq.length) conclusions.push('最近 ' + lastSeq.length + ' 期连续增长，短期动能向上。');
      else if (upCount === 0) conclusions.push('最近 ' + lastSeq.length + ' 期连续回落，需关注下行风险。');
      const upRatio = inc.filter(Boolean).length / inc.length;
      conclusions.push('期内 ' + Math.round(upRatio * 100) + '% 的相邻周期为增长，整体' + (upRatio > 0.6 ? '以上行为主' : upRatio < 0.4 ? '以下行为主' : '涨跌交替、缺乏明确单边趋势') + '。');
    }

    // 趋势线（线性拟合）
    const fit = linearFit(primary);

    const table = {
      columns: [{ name: timeCol.name, align: 'left' }].concat(series.map(function (s) {
        return { name: s.name + '（' + AGG_LABEL[plan.agg] + '）', align: 'right' };
      })).concat([{ name: '环比', align: 'right' }]),
      rows: cats.map(function (c, i) {
        const row = [c];
        series.forEach(function (s) { row.push(NUM(s.data[i])); });
        const d = i > 0 ? fmtDelta(primary[i], primary[i - 1]) : null;
        row.push(d === null ? '—' : U.formatSigned(d * 100) + '%');
        return row;
      }),
      caption: '共 ' + cats.length + ' 个时间点'
    };

    return {
      ok: true,
      intent: 'trend',
      title: '「' + series[0].name + '」' + grainLabel(grain) + '趋势',
      subtitle: (plan.groupBy ? '按 ' + plan.groupBy + ' · ' : '') + cats.length + ' 个时间点 · ' + AGG_LABEL[plan.agg],
      chart: {
        type: 'line',
        categories: cats,
        series: series,
        area: true,
        annotations: maxIdx >= 0 ? [{ idx: maxIdx, label: '峰值' }, { idx: minIdx, label: '谷值' }] : [],
        fitLine: fit,
        yFormat: 'number'
      },
      table: table,
      conclusions: conclusions,
      plan: plan,
      followups: ['找出「' + series[0].name + '」的异常点', plan.groupBy ? '按「' + plan.groupBy + '」拆分的趋势' : '各分类对' + series[0].name + '的贡献占比']
    };
  }

  function grainLabel(g) {
    return { year: '年度', quarter: '季度', month: '月度', week: '周度', day: '每日' }[g] || '';
  }

  function linearFit(arr) {
    const pts = [];
    arr.forEach(function (v, i) { if (typeof v === 'number' && isFinite(v)) pts.push([i, v]); });
    if (pts.length < 3) return null;
    let sx = 0, sy = 0, sxy = 0, sxx = 0;
    pts.forEach(function (p) { sx += p[0]; sy += p[1]; sxy += p[0] * p[1]; sxx += p[0] * p[0]; });
    const n = pts.length;
    const den = n * sxx - sx * sx;
    if (!den) return null;
    const slope = (n * sxy - sx * sy) / den;
    const intercept = (sy - slope * sx) / n;
    return { slope: slope, intercept: intercept, from: pts[0][0], to: pts[pts.length - 1][0] };
  }

  function runAggregate(plan) {
    const ds = plan.ds;
    const rows = applyFilters(ds, plan.filters);
    if (!rows.length) return emptyResult(plan);
    const groups = groupSeries(rows, plan.groupBy, plan.metrics, plan.agg, null);
    let list = groups.slice();
    const sortKey = 0;
    list.sort(function (a, b) {
      const av = a.values[sortKey], bv = b.values[sortKey];
      return plan.sort === 'asc' ? (av - bv) : (bv - av);
    });
    const totalGroups = list.length;
    const limit = plan.limit;
    if (limit && list.length > limit) list = list.slice(0, limit);

    const primary = list.map(function (g) { return g.values[0]; });
    const total = primary.reduce(function (a, b) { return a + (b || 0); }, 0);
    const shareable = plan.agg === 'sum' || plan.agg === 'count';
    const conclusions = [];
    const mName = plan.metrics[0] ? plan.metrics[0].name : '记录数';

    if (shareable) {
      conclusions.push('按「' + plan.groupBy + '」拆分后共 ' + totalGroups + ' 个分组，「' + list[0].key + '」的' + mName +
        '最高，为 ' + NUM(primary[0]) + (plan.agg === 'count' ? ' 条' : '') + '，占总量 ' + (pct(primary[0], total) * 100).toFixed(1) + '%。');
    } else {
      conclusions.push('按「' + plan.groupBy + '」拆分后共 ' + totalGroups + ' 个分组，「' + list[0].key + '」的' + mName +
        '（' + AGG_LABEL[plan.agg] + '）最高，为 ' + NUM(primary[0]) + '。');
    }

    if (list.length >= 2) {
      const gap = primary[0] - primary[1];
      conclusions.push('第二名「' + list[1].key + '」为 ' + NUM(primary[1]) + '，与第一名相差 ' +
        NUM(gap) + '（' + (pct(gap, primary[1]) * 100).toFixed(1) + '%）。');
    }
    if (list.length >= 3) {
      const last = primary[primary.length - 1];
      conclusions.push('最低的「' + list[list.length - 1].key + '」为 ' + NUM(last) +
        '，仅为最高值的 ' + (pct(last, primary[0]) * 100).toFixed(1) + '%。');
    }
    if (list.length >= 3 && shareable) {
      const cr2 = pct(primary[0] + primary[1], total);
      const cr3 = pct(primary[0] + primary[1] + primary[2], total);
      conclusions.push('集中度：CR2 = ' + (cr2 * 100).toFixed(1) + '%，CR3 = ' + (cr3 * 100).toFixed(1) + '%，' +
        (cr2 > 0.6 ? '头部集中明显，资源应向 TOP 分组倾斜。' : '结构相对分散，长尾部分同样值得关注。'));
    }
    const avg = total / totalGroups;
    const above = primary.filter(function (v) { return v > avg; }).length;
    conclusions.push('高于分组均值（' + NUM(avg) + '）的分组有 ' + above + ' 个，占 ' + (above / totalGroups * 100).toFixed(0) + '%。');

    const chartType = list.length <= 12 && plan.groupBy ? 'bar' : 'hbar';
    const chart = {
      type: chartType,
      categories: list.map(function (g) { return g.key; }),
      series: plan.metrics.map(function (m, i) {
        return { name: metricName(m, plan.agg), data: list.map(function (g) { return g.values[i]; }) };
      }),
      valueLabels: true,
      yFormat: 'number'
    };
    if (!plan.metrics.length) chart.series = [{ name: '记录数', data: list.map(function (g) { return g.count; }) }];

    return {
      ok: true,
      intent: 'aggregate',
      title: '按「' + plan.groupBy + '」的' + (plan.metrics[0] ? plan.metrics[0].name : '记录数') + '排名',
      subtitle: AGG_LABEL[plan.agg] + ' · ' + totalGroups + ' 个分组' + (limit && totalGroups > limit ? ' · 展示 TOP ' + limit : ''),
      chart: chart,
      table: {
        columns: [{ name: plan.groupBy, align: 'left' }, { name: (plan.metrics[0] ? plan.metrics[0].name : '记录数'), align: 'right' }]
          .concat(shareable ? [{ name: '占比', align: 'right' }] : [])
          .concat([{ name: '记录数', align: 'right' }]),
        rows: list.map(function (g) {
          const row = [g.key, NUM(g.values[0])];
          if (shareable) row.push((pct(g.values[0], total) * 100).toFixed(1) + '%');
          row.push(g.count);
          return row;
        }),
        caption: '共 ' + totalGroups + ' 个分组'
      },
      conclusions: conclusions,
      plan: plan,
      followups: ['「' + list[0].key + '」的' + mName + '随时间如何变化', '找出「' + mName + '」的异常点']
    };
  }

  function runCompare(plan) {
    const r = runAggregate(Object.assign({}, plan, { intent: 'compare' }));
    if (!r.ok) return r;
    r.intent = 'compare';
    r.title = '「' + plan.groupBy + '」维度对比 · ' + (plan.metrics[0] ? plan.metrics[0].name : '记录数');
    r.chart.type = 'bar';
    return r;
  }

  function runDistribution(plan) {
    const ds = plan.ds;
    const rows = applyFilters(ds, plan.filters);
    if (!rows.length) return emptyResult(plan);
    const metric = plan.metrics[0] || null;
    if (!metric) return runAggregate(Object.assign({}, plan, { intent: 'aggregate' }));
    // 比率型指标不适合"构成占比"，退回分组对比
    if (plan.agg !== 'sum' && plan.agg !== 'count') {
      return runAggregate(Object.assign({}, plan, { intent: 'aggregate' }));
    }

    const groups = groupSeries(rows, plan.groupBy, [metric], 'sum', null);
    let list = groups.slice().sort(function (a, b) { return b.values[0] - a.values[0]; });
    const total = list.reduce(function (a, g) { return a + g.values[0]; }, 0);
    const MAX = 8;
    let chartItems = list;
    let otherVal = 0;
    if (list.length > MAX) {
      otherVal = list.slice(MAX - 1).reduce(function (a, g) { return a + g.values[0]; }, 0);
      chartItems = list.slice(0, MAX - 1).concat([{ key: '其他', values: [otherVal], count: 0 }]);
    }

    const conclusions = [];
    conclusions.push(metric.name + '在「' + plan.groupBy + '」上的分布中，「' + list[0].key + '」贡献最多，占比 ' +
      (pct(list[0].values[0], total) * 100).toFixed(1) + '%，绝对额为 ' + NUM(list[0].values[0]) + '。');
    if (list.length >= 2) {
      conclusions.push('TOP 3 合计占比 ' +
        (pct(list[0].values[0] + list[1].values[0] + (list[2] ? list[2].values[0] : 0), total) * 100).toFixed(1) +
        '%，' + (list.length > 6 ? '长尾分组数量较多，共 ' + list.length + ' 个。' : '分布维度较为精简。'));
    }
    const hhi = list.reduce(function (a, g) { return a + Math.pow(pct(g.values[0], total), 2) }, 0);
    conclusions.push('赫芬达尔指数 HHI = ' + (hhi * 10000).toFixed(0) + '，' +
      (hhi > 0.25 ? '集中度高，结构较为单一。' : hhi > 0.15 ? '集中度中等，存在一定头部效应。' : '结构均衡，无明显垄断分组。'));

    return {
      ok: true,
      intent: 'distribution',
      title: '「' + metric.name + '」在「' + plan.groupBy + '」上的分布',
      subtitle: '合计 ' + NUM(total) + ' · ' + list.length + ' 个分组',
      chart: {
        type: 'pie',
        items: chartItems.map(function (g) { return { name: g.key, value: g.values[0] }; })
      },
      table: {
        columns: [{ name: plan.groupBy, align: 'left' }, { name: metric.name, align: 'right' }, { name: '占比', align: 'right' }],
        rows: list.map(function (g) { return [g.key, NUM(g.values[0]), (pct(g.values[0], total) * 100).toFixed(1) + '%']; }),
        caption: '合计 ' + NUM(total)
      },
      conclusions: conclusions,
      plan: plan,
      followups: ['「' + list[0].key + '」的构成如何', '按' + plan.groupBy + '看' + metric.name + '排名']
    };
  }

  function runAnomaly(plan) {
    const ds = plan.ds;
    const rows = applyFilters(ds, plan.filters);
    if (!rows.length) return emptyResult(plan);
    const metric = plan.metrics[0];
    if (!metric) return emptyResult(plan);
    const timeCol = plan.timeCol;

    let cats = [], vals = [], grain = null;
    if (timeCol) {
      const tsList = rows.map(function (r) { return r[timeCol.name]; }).filter(function (v) { return typeof v === 'number'; });
      const spanDays = (Math.max.apply(null, tsList) - Math.min.apply(null, tsList)) / 86400000;
      const fullTs = ds.rows.map(function (r) { return r[timeCol.name]; }).filter(function (v) { return typeof v === 'number'; });
      grain = plan.grain || inferNaturalGrain(fullTs.length >= 3 ? fullTs : tsList) || autoGrain(spanDays);
      const groups = groupSeries(rows, timeCol.name, [metric], plan.agg, grain);
      cats = groups.map(function (g) { return g.key; });
      vals = groups.map(function (g) { return g.values[0]; });
    } else {
      vals = rows.map(function (r) { return r[metric.name]; }).filter(function (v) { return typeof v === 'number'; });
      cats = vals.map(function (_, i) { return '#' + (i + 1); });
    }

    const clean = vals.filter(function (v) { return typeof v === 'number' && isFinite(v); });
    const st = U.statOf(clean);
    if (!st || clean.length < 4) return emptyResult(plan);

    const out = [];
    vals.forEach(function (v, i) {
      if (typeof v !== 'number' || !isFinite(v) || st.std === 0) return;
      const z = (v - st.mean) / st.std;
      if (Math.abs(z) >= 2) out.push({ i: i, v: v, z: z });
    });

    const conclusions = [];
    const ratio = out.length / clean.length;
    conclusions.push('在 ' + clean.length + ' 个数据点中检测到 ' + out.length + ' 个异常值（|z| ≥ 2），占比 ' + (ratio * 100).toFixed(1) + '%。');
    if (out.length) {
      const sorted = out.slice().sort(function (a, b) { return Math.abs(b.z) - Math.abs(a.z); });
      const top = sorted[0];
      conclusions.push('偏离最大的是 ' + cats[top.i] + '：' + NUM(top.v) + '，' +
        (top.z > 0 ? '高于' : '低于') + '均值 ' + Math.abs(top.z).toFixed(1) + ' 个标准差（' +
        U.formatSigned((top.v - st.mean) / st.mean * 100) + '%）。');
      if (sorted.length > 1) {
        const others = sorted.slice(1, 4).map(function (o) { return cats[o.i] + '（' + U.formatSigned(o.z.toFixed(1) * 1) + 'σ）'; });
        conclusions.push('其余异常点：' + others.join('、') + '，' + (out.length > 4 ? '共 ' + out.length + ' 处。' : '建议逐一核查业务原因。'));
      }
      const recent = out.some(function (o) { return o.i >= vals.length - 3; });
      conclusions.push(recent ? '注意：异常集中在最近 3 个周期内，属于正在发生的波动，建议优先排查。' : '异常点分散在历史区间内，暂未形成连续性风险。');
    } else {
      conclusions.push('数据整体平稳，均值 ' + NUM(st.mean) + '，标准差 ' + NUM(st.std) + '，未发现显著离群点。');
    }

    const annotations = out.map(function (o) { return { idx: o.i, label: '异常', anomaly: true }; });

    return {
      ok: true,
      intent: 'anomaly',
      title: '「' + metric.name + '」异常检测',
      subtitle: (grain ? grainLabel(grain) + ' · ' : '') + 'Z-Score ≥ 2 · ' + clean.length + ' 个数据点',
      chart: {
        type: 'line',
        categories: cats,
        series: [{ name: metric.name, data: vals }],
        area: true,
        annotations: annotations,
        bands: [{ mean: st.mean, std: st.std }],
        yFormat: 'number'
      },
      table: {
        columns: [{ name: timeCol ? timeCol.name : '序号', align: 'left' }, { name: metric.name, align: 'right' }, { name: 'Z 值', align: 'right' }, { name: '偏离均值', align: 'right' }],
        rows: out.sort(function (a, b) { return Math.abs(b.z) - Math.abs(a.z); }).map(function (o) {
          return [cats[o.i], NUM(o.v), o.z.toFixed(2), U.formatSigned((o.v - st.mean) / st.mean * 100) + '%'];
        }),
        caption: out.length ? '共 ' + out.length + ' 个异常点' : '未检测到异常点'
      },
      conclusions: conclusions,
      plan: plan,
      followups: ['「' + metric.name + '」的整体趋势如何', '按' + (plan.groupBy || (ds.columns.find(function (c) { return c.type === 'string'; }) || {}).name || '分类') + '拆分看异常']
    };
  }

  function runFilter(plan) {
    const ds = plan.ds;
    const rows = applyFilters(ds, plan.filters);
    const total = ds.rowCount;
    const metric = plan.metrics[0] || U.numericColumns(ds)[0] || null;

    if (!rows.length) {
      return {
        ok: true, intent: 'filter', title: '筛选结果为空', subtitle: '0 行匹配',
        chart: null, table: null,
        conclusions: ['没有数据满足当前条件组合。当前条件：' + plan.filters.map(function (f) { return f.label; }).join('，') + '。',
          '建议放宽数值阈值，或确认分类值是否拼写一致（共 ' + total + ' 行原始数据）。'],
        plan: plan, followups: ['查看数据整体概况', '按分类看记录数分布']
      };
    }

    const conclusions = [];
    conclusions.push('共匹配 ' + rows.length + ' 行，占全部数据的 ' + (rows.length / total * 100).toFixed(1) + '%。');
    if (metric) {
      const mAll = aggregateValues(ds.rows, metric.name, 'avg');
      const mSel = aggregateValues(rows, metric.name, 'avg');
      const sumSel = aggregateValues(rows, metric.name, 'sum');
      conclusions.push('匹配行的「' + metric.name + '」合计 ' + NUM(sumSel) + '，平均值 ' + NUM(mSel) +
        '，' + (mSel >= mAll ? '高于' : '低于') + '整体均值 ' + NUM(mAll) + '（' + U.formatSigned((mSel - mAll) / mAll * 100) + '%）。');
    }
    if (plan.filters.length) {
      conclusions.push('生效条件：' + plan.filters.map(function (f) { return f.label; }).join('；') + '。');
    }

    const preview = rows.slice(0, 100);
    const cols = ds.columns.slice(0, 7);

    let chart = null;
    if (metric) {
      const vals = rows.map(function (r) { return r[metric.name]; }).filter(function (v) { return typeof v === 'number'; });
      if (vals.length >= 5) chart = histogram(metric.name, vals);
    }
    if (!chart) {
      const catCol = ds.columns.find(function (c) { return c.type === 'string'; });
      if (catCol) {
        const groups = groupSeries(rows, catCol.name, [], 'count', null).sort(function (a, b) { return b.count - a.count; }).slice(0, 10);
        chart = { type: 'bar', categories: groups.map(function (g) { return g.key; }), series: [{ name: '记录数', data: groups.map(function (g) { return g.count; }) }], valueLabels: true, yFormat: 'number' };
      }
    }

    return {
      ok: true,
      intent: 'filter',
      title: '筛选结果',
      subtitle: rows.length + ' / ' + total + ' 行',
      chart: chart,
      table: {
        columns: cols.map(function (c) { return { name: c.name, align: c.type === 'number' ? 'right' : 'left' }; }),
        rows: preview.map(function (r) {
          return cols.map(function (c) {
            const v = r[c.name];
            if (c.type === 'number') return fmtCol(v, c);
            if (c.type === 'date') return U.formatDate(v, c.precision);
            return v === '' ? '—' : String(v);
          });
        }),
        caption: rows.length > 100 ? '仅展示前 100 行' : '全部 ' + rows.length + ' 行'
      },
      conclusions: conclusions,
      plan: plan,
      followups: [metric ? '看「' + metric.name + '」的分布' : '查看数据概况']
    };
  }

  function histogram(name, vals) {
    const st = U.statOf(vals);
    if (!st) return null;
    const min = st.min, max = st.max;
    if (max === min) return null;
    const binCount = Math.min(12, Math.max(5, Math.round(Math.sqrt(vals.length))));
    const width = (max - min) / binCount;
    const bins = new Array(binCount).fill(0);
    vals.forEach(function (v) {
      let i = Math.floor((v - min) / width);
      if (i >= binCount) i = binCount - 1;
      if (i < 0) i = 0;
      bins[i]++;
    });
    const cats = bins.map(function (_, i) {
      const a = min + i * width, b = a + width;
      return NUM(a) + '~' + NUM(b);
    });
    return { type: 'bar', categories: cats, series: [{ name: '频数', data: bins }], valueLabels: true, yFormat: 'number' };
  }

  function runSummary(plan) {
    const ds = plan.ds;
    const nums = U.numericColumns(ds);
    const cats = U.stringColumns(ds);
    const dates = U.dateColumns(ds);
    const conclusions = [];

    conclusions.push('数据集「' + ds.name + '」共 ' + ds.rowCount.toLocaleString('zh-CN') + ' 行、' + ds.columns.length +
      ' 个字段，其中数值字段 ' + nums.length + ' 个、分类字段 ' + cats.length + ' 个、时间字段 ' + dates.length + ' 个。');

    if (dates.length && dates[0].precision) {
      const ts = ds.rows.map(function (r) { return r[dates[0].name]; }).filter(function (v) { return typeof v === 'number'; });
      if (ts.length) {
        conclusions.push('时间跨度：' + U.formatDate(Math.min.apply(null, ts), dates[0].precision) + ' 至 ' +
          U.formatDate(Math.max.apply(null, ts), dates[0].precision) + '。');
      }
    }

    const table = { columns: [], rows: [] };
    if (nums.length) {
      table.columns = [{ name: '字段', align: 'left' }, { name: '均值', align: 'right' }, { name: '中位数', align: 'right' },
        { name: '最小值', align: 'right' }, { name: '最大值', align: 'right' }, { name: '标准差', align: 'right' }];
      table.rows = nums.map(function (c) {
        const st = U.statOf(U.values(ds, c.name));
        if (!st) return [c.name, '—', '—', '—', '—', '—'];
        return [c.name, fmtCol(st.mean, c), fmtCol(st.median, c), fmtCol(st.min, c), fmtCol(st.max, c), fmtCol(st.std, c)];
      });
      table.caption = '数值字段统计';
    }

    cats.forEach(function (c) {
      const n = U.distinctValues(ds, c.name, 1000).length;
      conclusions.push('「' + c.name + '」有 ' + n + ' 个不同取值' + (n <= 8 ? '，分类较为规整，适合作为分组维度。' : '。'));
    });

    // 缺失值
    let miss = 0;
    ds.columns.forEach(function (c) {
      ds.rows.forEach(function (r) {
        const v = r[c.name];
        if (v === '' || v === null || v === undefined) miss++;
      });
    });
    if (miss) conclusions.push('共发现 ' + miss + ' 个空值（' + (miss / (ds.rowCount * ds.columns.length) * 100).toFixed(2) + '%），分析时已自动忽略。');
    else conclusions.push('数据完整度良好，未发现空值。');

    let chart = null;
    if (nums.length) {
      const vals = ds.rows.map(function (r) { return r[nums[0].name]; }).filter(function (v) { return typeof v === 'number'; });
      if (vals.length >= 5) chart = histogram(nums[0].name, vals);
    }

    return {
      ok: true,
      intent: 'summary',
      title: '数据概览',
      subtitle: ds.rowCount + ' 行 × ' + ds.columns.length + ' 列',
      chart: chart,
      chartTitle: chart ? '「' + nums[0].name + '」分布直方图' : null,
      table: table.rows.length ? table : null,
      conclusions: conclusions,
      plan: plan,
      followups: nums.length ? ['「' + nums[0].name + '」随时间的变化趋势', '按' + (cats[0] ? cats[0].name : '分类') + '看「' + nums[0].name + '」排名'] : ['查看数据概况']
    };
  }

  function runCorrelation(plan) {
    const ds = plan.ds;
    const rows = applyFilters(ds, plan.filters);
    const nums = U.numericColumns(ds).filter(function (c) { return !U.isIdLike(c.name); });
    let xCol = plan.metrics[0], yCol = plan.metrics[1];
    if (!xCol || !yCol) {
      xCol = nums[0]; yCol = nums[1];
    }
    if (!xCol || !yCol) return emptyResult(plan);

    const pts = [];
    rows.forEach(function (r) {
      const x = r[xCol.name], y = r[yCol.name];
      if (typeof x === 'number' && typeof y === 'number' && isFinite(x) && isFinite(y)) pts.push({ x: x, y: y });
    });
    if (pts.length < 5) return emptyResult(plan);

    let sx = 0, sy = 0, sxy = 0, sxx = 0, syy = 0;
    pts.forEach(function (p) { sx += p.x; sy += p.y; sxy += p.x * p.y; sxx += p.x * p.x; syy += p.y * p.y; });
    const n = pts.length;
    const den = Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy));
    const r = den ? (n * sxy - sx * sy) / den : 0;
    const slope = (n * sxx - sx * sx) ? (n * sxy - sx * sy) / (n * sxx - sx * sx) : 0;
    const intercept = (sy - slope * sx) / n;

    const strength = Math.abs(r) > 0.8 ? '强' : Math.abs(r) > 0.5 ? '中等' : Math.abs(r) > 0.3 ? '弱' : '几乎无';
    const dir = r > 0 ? '正' : '负';
    const conclusions = [
      '「' + xCol.name + '」与「' + yCol.name + '」的皮尔逊相关系数 r = ' + r.toFixed(3) + '，呈' + strength + dir + '相关（样本 ' + n + ' 条）。',
      '拟合关系：' + yCol.name + ' ≈ ' + NUM(slope) + ' × ' + xCol.name + (intercept >= 0 ? ' + ' : ' − ') + NUM(Math.abs(intercept)) + '。',
      Math.abs(r) > 0.5 ? '两者存在可解释的联动关系，可作为归因分析的候选线索；但相关不等于因果，仍需业务验证。'
        : '线性关系不明显，说明该指标更可能受多个因素共同影响，建议结合分组维度做进一步拆分。'
    ];

    return {
      ok: true,
      intent: 'correlation',
      title: '「' + xCol.name + '」与「' + yCol.name + '」的相关性',
      subtitle: 'n = ' + n + ' · r = ' + r.toFixed(3),
      chart: {
        type: 'scatter',
        points: pts.slice(0, 1200).map(function (p) { return { x: p.x, y: p.y }; }),
        xName: xCol.name, yName: yCol.name,
        fit: { slope: slope, intercept: intercept }
      },
      table: {
        columns: [{ name: '指标', align: 'left' }, { name: '值', align: 'right' }],
        rows: [['样本量', n], ['皮尔逊 r', r.toFixed(3)], ['R²', (r * r).toFixed(3)], ['斜率', NUM(slope)], ['截距', NUM(intercept)]],
        caption: '相关性检验'
      },
      conclusions: conclusions,
      plan: plan,
      followups: ['按分类看「' + yCol.name + '」的差异', '「' + yCol.name + '」的趋势如何']
    };
  }

  function emptyResult(plan) {
    return {
      ok: false,
      intent: plan.intent,
      title: '没有可分析的数据',
      subtitle: '0 行',
      chart: null, table: null,
      conclusions: ['当前条件下没有匹配的数据行。' + (plan.filters && plan.filters.length ? '生效条件：' + plan.filters.map(function (f) { return f.label; }).join('；') : '数据集中可能没有数值字段。'),
        '可以尝试放宽筛选条件，或换一个分析角度。'],
      plan: plan,
      followups: ['查看数据概况', '按分类看记录数']
    };
  }

  /* ================= 执行入口 ================= */

  function run(plan) {
    const m0 = plan.metrics && plan.metrics[0];
    NUM = (plan.intent !== 'summary' && m0 && m0.percent) ? pctFmt : U.formatNum;
    let res;
    switch (plan.intent) {
      case 'trend': res = runTrend(plan); break;
      case 'anomaly': res = runAnomaly(plan); break;
      case 'distribution': res = runDistribution(plan); break;
      case 'compare': res = runCompare(plan); break;
      case 'aggregate': res = runAggregate(plan); break;
      case 'filter': res = runFilter(plan); break;
      case 'correlation': res = runCorrelation(plan); break;
      case 'summary':
      default: res = runSummary(plan); break;
    }
    if (res && res.chart) {
      res.chart.percent = !!(m0 && m0.percent);
      if (res.table && res.table.columns && res.table.rows) res.table.percentCol = !!(m0 && m0.percent);
    }
    return res;
  }

  function ask(question, ds) {
    const plan = parse(question, ds);
    return run(plan);
  }

  return { parse: parse, run: run, ask: ask, normalize: normalize, AGG_LABEL: AGG_LABEL };
})();
