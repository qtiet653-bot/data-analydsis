/* analyze.js — 表格画像：字段统计、异常、相关性、趋势与结论 */
window.ImpAnalyze = (function () {
  'use strict';

  const AVG_HINT = /价|率|比例|占比|指数|均|温度|评分|score|rate|price|ratio|index|avg|mean/i;

  function isBlank(v) { return v === null || v === undefined || (typeof v === 'string' && v.trim() === ''); }

  function display(col, v) {
    if (isBlank(v)) return '';
    if (col.type === 'number') {
      if (col.percent) return trim(Kit.fmtNum(v)) + '%';
      return Kit.fmtNum(v);
    }
    if (col.type === 'date') return Kit.fmtDate(v, col.precision || 'day');
    return String(v);
  }

  function trim(s) { return String(s).replace(/\.0$/, ''); }

  function rawNum(col, v) {
    if (isBlank(v)) return null;
    if (col.type === 'number') return v;
    return null;
  }

  function colStats(table, col, index) {
    const vals = [];
    let missing = 0;
    const distinct = new Set();
    let min = Infinity, max = -Infinity;

    for (let i = 0; i < table.rows.length; i++) {
      const v = table.rows[i][index];
      if (isBlank(v)) { missing++; continue; }
      if (col.type === 'number') {
        if (isFinite(v)) {
          vals.push(v);
          if (v < min) min = v;
          if (v > max) max = v;
        }
      } else if (col.type === 'date') {
        if (isFinite(v)) {
          vals.push(v);
          if (v < min) min = v;
          if (v > max) max = v;
        }
      } else {
        vals.push(v);
      }
      if (distinct.size <= 4000) distinct.add(String(v));
    }

    const n = table.rows.length || 1;
    const out = {
      name: col.name,
      type: col.type,
      percent: !!col.percent,
      unit: col.unit || null,
      missing: missing,
      missingRate: missing / n,
      distinct: distinct.size,
      count: vals.length,
      min: null, max: null, mean: null, median: null, std: null, sum: null,
      p25: null, p75: null, zeros: 0, outliers: [],
      top: []
    };

    if (col.type === 'number' && vals.length) {
      const s = Kit.sum(vals);
      out.sum = s;
      out.mean = s / vals.length;
      out.median = Kit.median(vals);
      out.std = Kit.std(vals);
      out.min = min; out.max = max;
      out.p25 = Kit.quantile(vals, 0.25);
      out.p75 = Kit.quantile(vals, 0.75);
      out.zeros = vals.filter(function (v) { return v === 0; }).length;
      if (out.std && out.std > 0) {
        vals.forEach(function (v, i) {
          const z = (v - out.mean) / out.std;
          if (Math.abs(z) > 3) out.outliers.push({ v: v, z: z });
        });
      }
    } else if (col.type === 'date' && vals.length) {
      out.min = min; out.max = max;
    } else if (vals.length) {
      const counts = {};
      vals.forEach(function (v) {
        const k = String(v);
        counts[k] = (counts[k] || 0) + 1;
      });
      out.top = Object.keys(counts).map(function (k) { return { v: k, n: counts[k] }; })
        .sort(function (a, b) { return b.n - a.n; }).slice(0, 5);
    }
    return out;
  }

  function pickMetric(columns, stats) {
    const nums = stats.filter(function (s) { return s.type === 'number' && s.count >= 3 && s.std > 0; });
    if (!nums.length) return null;
    const rank = /销售额|销售|营收|收入|金额|总量|产量|销量|用户|访问|订单|amount|sales|revenue|total|count|qty|value/i;
    const scored = nums.map(function (s) {
      let score = 1;
      if (rank.test(s.name)) score += 3;
      if (s.distinct > 1) score += 1;
      if (s.missingRate < 0.05) score += 1;
      if (/id$|编号|序号/i.test(s.name)) score -= 3;
      return { s: s, score: score };
    }).sort(function (a, b) { return b.score - a.score; });
    return scored[0].s;
  }

  function dateSeries(table, dateCol, dateIndex, metric) {
    const mIndex = table.columns.indexOf(table.columns.filter(function (c) { return c.name === metric.name; })[0]);
    if (mIndex < 0 || dateIndex < 0) return null;
    const buckets = {};
    for (let i = 0; i < table.rows.length; i++) {
      const d = table.rows[i][dateIndex];
      const v = table.rows[i][mIndex];
      if (isBlank(d) || isBlank(v) || !isFinite(v)) continue;
      if (!buckets[d]) buckets[d] = { sum: 0, n: 0 };
      buckets[d].sum += v;
      buckets[d].n++;
    }
    const keys = Object.keys(buckets).map(Number).sort(function (a, b) { return a - b; });
    if (keys.length < 3) return null;
    const useAvg = AVG_HINT.test(metric.name);
    let labels = keys.map(function (k) { return Kit.fmtDate(k, dateCol.precision || 'day'); });
    let values = keys.map(function (k) { return useAvg ? buckets[k].sum / buckets[k].n : buckets[k].sum; });
    let aggNote = useAvg ? '按时间取平均' : '按时间求和';

    if (values.length > 60) {
      const step = Math.ceil(values.length / 60);
      const nl = [], nv = [];
      for (let i = 0; i < values.length; i += step) {
        nl.push(labels[i]);
        let s = 0, n = 0;
        for (let j = i; j < Math.min(i + step, values.length); j++) { s += values[j]; n++; }
        nv.push(useAvg ? s / n : s);
      }
      labels = nl; values = nv;
      aggNote = useAvg ? '按时间取平均（抽样）' : '按时间求和（抽样）';
    }
    return { labels: labels, values: values, note: aggNote, useAvg: useAvg };
  }

  function histogram(values) {
    if (!values.length) return null;
    const min = Math.min.apply(null, values);
    const max = Math.max.apply(null, values);
    if (min === max) return null;
    const bins = 8;
    const w = (max - min) / bins;
    const counts = new Array(bins).fill(0);
    values.forEach(function (v) {
      let i = Math.floor((v - min) / w);
      if (i >= bins) i = bins - 1;
      if (i < 0) i = 0;
      counts[i]++;
    });
    const labels = [];
    for (let i = 0; i < bins; i++) {
      const a = min + w * i, b = a + w;
      labels.push(Kit.fmtNum(a) + '~' + Kit.fmtNum(b));
    }
    return { labels: labels, values: counts };
  }

  function correlations(table, stats) {
    const nums = stats.filter(function (s) { return s.type === 'number' && s.count >= 8 && s.std > 0; }).slice(0, 10);
    const idxOf = {};
    table.columns.forEach(function (c, i) { idxOf[c.name] = i; });
    const out = [];
    for (let i = 0; i < nums.length; i++) {
      for (let j = i + 1; j < nums.length; j++) {
        const a = [], b = [];
        const ia = idxOf[nums[i].name], ib = idxOf[nums[j].name];
        for (let r = 0; r < table.rows.length; r++) {
          const x = table.rows[r][ia], y = table.rows[r][ib];
          if (x === null || y === null || !isFinite(x) || !isFinite(y)) continue;
          a.push(x); b.push(y);
        }
        const r0 = Kit.pearson(a, b);
        if (r0 === null) continue;
        if (Math.abs(r0) >= 0.5) out.push({ a: nums[i].name, b: nums[j].name, r: r0, n: a.length });
      }
    }
    return out.sort(function (x, y) { return Math.abs(y.r) - Math.abs(x.r); }).slice(0, 3);
  }

  function duplicateRate(table) {
    if (!table.rows.length) return 0;
    const set = new Set();
    let dup = 0;
    table.rows.forEach(function (r) {
      const k = r.join('\u0001');
      if (set.has(k)) dup++;
      else set.add(k);
    });
    return dup / table.rows.length;
  }

  function buildInsights(table, stats, extra) {
    const out = [];
    const rows = table.rows.length;
    const cols = table.columns.length;
    const nums = stats.filter(function (s) { return s.type === 'number'; });
    const dates = stats.filter(function (s) { return s.type === 'date'; });
    const texts = stats.filter(function (s) { return s.type === 'string'; });
    const miss = stats.length ? stats.reduce(function (a, s) { return a + s.missing; }, 0) / (rows * cols || 1) : 0;

    out.push({
      head: '数据规模',
      text: '共 ' + Kit.fmtInt(rows) + ' 行 × ' + cols + ' 列，识别出 ' + nums.length + ' 个数值列、' + dates.length + ' 个日期列、' +
        texts.length + ' 个文本列；整体缺失率 ' + Kit.fmtPct(miss, 1) + '。'
    });

    const metric = extra.metric;
    if (metric) {
      const spread = metric.max - metric.min;
      out.push({
        head: '「' + metric.name + '」',
        text: '合计 ' + Kit.fmtNum(metric.sum) + '，均值 ' + Kit.fmtNum(metric.mean) + '，中位数 ' + Kit.fmtNum(metric.median) +
          '，区间 ' + Kit.fmtNum(metric.min) + ' ~ ' + Kit.fmtNum(metric.max) + '（极差 ' + Kit.fmtNum(spread) + '）。' +
          (metric.mean && metric.median ? (metric.mean > metric.median * 1.3 ? '均值明显高于中位数，分布右偏，少数大值拉高了平均。' :
            (metric.median > metric.mean * 1.3 ? '中位数高于均值，分布左偏，可能存在一批偏低值。' : '均值与中位数接近，分布相对均衡。')) : '')
      });
    }

    const cat = extra.category;
    if (cat) {
      const top = cat.top[0];
      const share = top.n / cat.count;
      const top2 = cat.top.slice(0, 2).reduce(function (a, t) { return a + t.n; }, 0) / cat.count;
      out.push({
        head: '「' + cat.name + '」分布',
        text: '共 ' + cat.distinct + ' 个取值，「' + top.v + '」出现最多（' + Kit.fmtInt(top.n) + ' 次，占 ' + Kit.fmtPct(share, 1) +
          '），前两位合计占 ' + Kit.fmtPct(top2, 1) + '。' + (share > 0.6 ? '集中度很高，分析时要注意样本偏斜。' : '分布相对分散。')
      });
    }

    if (extra.trend) {
      const t = extra.trend;
      const first = t.values[0], last = t.values[t.values.length - 1];
      const chg = first ? (last - first) / Math.abs(first) : null;
      out.push({
        head: '时间趋势',
        text: '「' + t.metric + '」覆盖 ' + t.labels[0] + ' 至 ' + t.labels[t.labels.length - 1] + '（' + t.labels.length + ' 个时间点，' + t.note + '）；' +
          (chg === null ? '首末值不可比。' : '由 ' + Kit.fmtNum(first) + ' 变为 ' + Kit.fmtNum(last) + '，' +
            (Math.abs(chg) < 0.02 ? '整体基本持平。' : (chg > 0 ? '累计上升 ' : '累计下降 ') + Kit.fmtPct(Math.abs(chg), 1) + '。')) +
          ' 峰值出现在 ' + t.peakLabel + '（' + Kit.fmtNum(t.peak) + '）。'
      });
    }

    if (extra.outlier) {
      const o = extra.outlier;
      out.push({
        head: '异常值',
        text: '「' + o.name + '」有 ' + o.list.length + ' 个值偏离均值超过 3 倍标准差，最大为 ' + Kit.fmtNum(o.max) +
          '（约为均值的 ' + (o.mean ? (o.max / o.mean).toFixed(1) : '—') + ' 倍），建议单独核对这几条记录。'
      });
    } else if (extra.missingCol) {
      out.push({
        head: '缺失情况',
        text: '「' + extra.missingCol.name + '」缺失最严重（' + Kit.fmtPct(extra.missingCol.missingRate, 1) + '，' +
          Kit.fmtInt(extra.missingCol.missing) + ' 行），该列上的统计结论需要谨慎看待。'
      });
    }

    if (extra.corr.length) {
      const c = extra.corr[0];
      out.push({
        head: '相关性',
        text: '「' + c.a + '」与「' + c.b + '」的相关系数 r = ' + c.r.toFixed(2) + '（n=' + c.n + '），' +
          (Math.abs(c.r) >= 0.8 ? '呈强' : '呈中等') + (c.r > 0 ? '正' : '负') + '相关。相关不代表因果，仅作线索。'
      });
    }

    if (extra.dupRate > 0.02) {
      out.push({
        head: '重复行',
        text: '检测到 ' + Kit.fmtPct(extra.dupRate, 1) + ' 的完全重复行，若来自多次导出拼接，建议先去重再统计。'
      });
    }

    return out.slice(0, 6);
  }

  function analyze(table, opts) {
    opts = opts || {};
    const columns = table.columns || [];
    const stats = columns.map(function (c, i) { return colStats(table, c, i); });

    const dateCol = columns.filter(function (c) { return c.type === 'date'; })[0] || null;
    const dateIndex = dateCol ? columns.indexOf(dateCol) : -1;
    const metric = pickMetric(columns, stats);

    const extra = {
      metric: metric,
      category: null,
      trend: null,
      outlier: null,
      missingCol: null,
      corr: [],
      dupRate: 0
    };

    // 分类维度：文本列里排除高基数（类 ID）
    const cats = stats.filter(function (s) {
      return s.type === 'string' && s.distinct >= 2 && s.distinct <= 30 && s.count >= 5 && s.distinct / s.count < 0.8 &&
        !/^(id|编号|序号|单号|订单号|code)$/i.test(s.name);
    }).sort(function (a, b) { return a.distinct - b.distinct; });
    if (cats.length) extra.category = cats[0];

    if (metric) {
      const withOut = metric.outliers.length ? metric : null;
      if (withOut) {
        extra.outlier = {
          name: metric.name,
          list: metric.outliers.slice(0, 5),
          max: Math.max.apply(null, metric.outliers.map(function (o) { return o.v; })),
          mean: metric.mean
        };
      }
    }

    const missSorted = stats.filter(function (s) { return s.missingRate > 0.1; })
      .sort(function (a, b) { return b.missingRate - a.missingRate; });
    if (missSorted.length) extra.missingCol = missSorted[0];

    if (dateCol && metric) {
      const series = dateSeries(table, dateCol, dateIndex, metric);
      if (series) {
        let pi = 0;
        series.values.forEach(function (v, i) { if (v > series.values[pi]) pi = i; });
        extra.trend = {
          metric: metric.name,
          labels: series.labels,
          values: series.values,
          note: series.note,
          peak: series.values[pi],
          peakLabel: series.labels[pi]
        };
      }
    }

    extra.corr = correlations(table, stats);
    extra.dupRate = duplicateRate(table);

    const insights = buildInsights(table, stats, extra);

    // 图表（spec 与主程序 Charts 对齐：series[].data）
    const charts = [];
    if (extra.trend) {
      charts.push({
        type: 'line',
        title: '「' + extra.trend.metric + '」随时间的走势',
        caption: extra.trend.note + ' · 折线为趋势，圆点为峰值',
        labels: extra.trend.labels,
        series: [{ name: extra.trend.metric, data: extra.trend.values }]
      });
    }
    if (extra.category && extra.category.top.length) {
      charts.push({
        type: 'hbar',
        title: '「' + extra.category.name + '」Top 5',
        caption: '按出现次数排序',
        labels: extra.category.top.map(function (t) { return t.v; }),
        series: [{ name: '出现次数', data: extra.category.top.map(function (t) { return t.n; }) }]
      });
    }
    if (metric) {
      const vals = [];
      const mi = columns.indexOf(columns.filter(function (c) { return c.name === metric.name; })[0]);
      table.rows.forEach(function (r) {
        const v = r[mi];
        if (v !== null && isFinite(v)) vals.push(v);
      });
      const hist = histogram(vals);
      if (hist) {
        charts.push({
          type: 'bar',
          title: '「' + metric.name + '」数值分布',
          caption: '等宽分箱，纵轴为记录数',
          labels: hist.labels,
          series: [{ name: '记录数', data: hist.values }]
        });
      }
    }

    return {
      rows: table.rows.length,
      cols: columns.length,
      stats: stats,
      metric: metric,
      category: extra.category,
      insights: insights,
      charts: charts,
      preview: {
        columns: columns,
        rows: table.rows.slice(0, 12).map(function (r) {
          return columns.map(function (c, i) { return display(c, r[i]); });
        }),
        more: Math.max(0, table.rows.length - 12)
      },
      dateCol: dateCol,
      dupRate: extra.dupRate,
      table: table
    };
  }

  /* ---------------- 适合人读的结论文本（导出用） ---------------- */

  function toMarkdown(fileName, kindLabel, result) {
    const lines = [];
    lines.push('# ' + fileName + ' 分析报告');
    lines.push('');
    lines.push('- 文件类型：' + kindLabel);
    lines.push('- 数据规模：' + Kit.fmtInt(result.rows) + ' 行 × ' + result.cols + ' 列');
    lines.push('');
    lines.push('## 主要结论');
    lines.push('');
    result.insights.forEach(function (it) { lines.push('- **' + it.head + '**：' + it.text); });
    lines.push('');
    lines.push('## 字段概况');
    lines.push('');
    lines.push('| 字段 | 类型 | 缺失 | 唯一值 | 最小 | 中位 | 最大 |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    result.stats.forEach(function (s) {
      const t = s.type === 'number' ? (s.percent ? '数值(%)' : '数值') : (s.type === 'date' ? '日期' : '文本');
      const mn = s.type === 'number' || s.type === 'date' ? Kit.fmtNum(s.min) : '—';
      const md = s.type === 'number' ? Kit.fmtNum(s.median) : '—';
      const mx = s.type === 'number' || s.type === 'date' ? Kit.fmtNum(s.max) : '—';
      lines.push('| ' + s.name + ' | ' + t + ' | ' + Kit.fmtPct(s.missingRate, 1) + ' | ' + s.distinct + ' | ' + mn + ' | ' + md + ' | ' + mx + ' |');
    });
    lines.push('');
    lines.push('## 数据预览（前 12 行）');
    lines.push('');
    lines.push('| ' + result.preview.columns.map(function (c) { return c.name; }).join(' | ') + ' |');
    lines.push('| ' + result.preview.columns.map(function () { return '---'; }).join(' | ') + ' |');
    result.preview.rows.forEach(function (r) {
      lines.push('| ' + r.map(function (v) { return String(v).replace(/\|/g, '\\|'); }).join(' | ') + ' |');
    });
    lines.push('');
    lines.push('> 由 Insight 在本机解析生成，数据未经上传。');
    return lines.join('\n');
  }

  return { analyze: analyze, display: display, toMarkdown: toMarkdown };
})();
