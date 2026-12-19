/* peer.js — 同行业企业数据：字段映射、解析校验、横向对比与排名（纯逻辑，无 DOM 依赖）
 *
 * 数据格式与 bench.js 兼容：peerSet = [{ name, code, tag, values:{grossMargin,netMargin,roe,revGrowth,debtRatio,taTurn} }]
 * 供 fin-ui.js 的导入弹窗、管理弹窗与行业对比页使用；也可在 Node 中直接测试。
 */
window.Peer = (function () {
  'use strict';

  /* ================= 字段定义 ================= */

  // 参与对比的比率指标（与 bench.PEER_KEYS 一致）
  var METRIC_FIELDS = [
    { key: 'grossMargin', label: '毛利率', type: 'pct', dir: 'higher', range: [-0.6, 1.05], aliases: ['毛利率', '销售毛利率', 'grossmargin', 'gross profit'] },
    { key: 'netMargin', label: '净利率', type: 'pct', dir: 'higher', range: [-2, 2], aliases: ['净利率', '销售净利率', 'netmargin', 'net profit margin'] },
    { key: 'roe', label: 'ROE', type: 'pct', dir: 'higher', range: [-3, 3], aliases: ['roe', '净资产收益率', '净资产回报率'] },
    { key: 'revGrowth', label: '营收增速', type: 'pct', dir: 'higher', range: [-1, 10], aliases: ['营收增速', '营收增长率', '营收同比增长', '收入增速', '收入增长率', '增长增速', 'growth rate'] },
    { key: 'debtRatio', label: '资产负债率', type: 'pct', dir: 'lower', range: [0, 1.6], aliases: ['资产负债率', '负债率', 'debt ratio', '资产负债率(%)'] },
    { key: 'taTurn', label: '总资产周转率', type: 'x', dir: 'higher', range: [0, 25], aliases: ['总资产周转率', '资产周转率', '周转率', '周转次数', 'turnover'] }
  ];

  // 信息字段（不参与数值对比）
  var INFO_FIELDS = [
    { key: 'name', label: '公司名称', required: true, aliases: ['公司名称', '公司', '企业名称', '企业', '单位名称', 'company name', 'company'] },
    { key: 'code', label: '代码', aliases: ['股票代码', '证券代码', '代码', 'code'] },
    { key: 'tag', label: '定位', aliases: ['定位', '类型', '标签', 'tag'] }
  ];

  var KEYS = METRIC_FIELDS.map(function (f) { return f.key; });
  var MAX_PEERS = 24;

  // 表头能认出来、但明确不参与比率对比的列（给出原因，避免「没识别」的困惑）
  // 注意负向断言：不能把「总资产周转率」「净资产收益率」误判成金额列
  var KNOWN_UNMAPPED = [
    { re: /营业收入|营业总收入|收入金额|营收(?!增速|增长率|增长)/, reason: '金额类列不参与比率对比（对比用比率指标）' },
    { re: /净利润(?!率)|净利金额/, reason: '净利润金额不参与比率对比（对比用净利率）' },
    { re: /总资产(?!周转)|净资产(?!收益率|回报率)|负债合计|所有者权益|股东权益(?!回报)/, reason: '资产负债表金额列不参与比率对比' },
    { re: /年份|年度$|报告期|^期间|period|^year/, reason: '期间列不参与对比（对比取最近一期）' },
    { re: /^备注|^说明|^note/, reason: '备注列不参与对比' }
  ];

  function norm(s) {
    return String(s == null ? '' : s)
      .toLowerCase()
      .replace(/[\s\u3000]/g, '')
      .replace(/[（(][^）)]*[）)]/g, '')
      .replace(/%/g, '')
      .replace(/[:：]/g, '');
  }

  function normName(s) {
    return String(s == null ? '' : s).replace(/[\s\u3000]/g, '').replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').toLowerCase();
  }

  /* ================= 数值解析 ================= */

  function parseValue(type, raw) {
    if (raw === null || raw === undefined) return { ok: false, empty: true };
    var s = String(raw).trim();
    if (!s || /^(—|--|-|–|n\/a|na|null|无|不适用)$/i.test(s)) return { ok: false, empty: true };
    var neg = false;
    if (/^[（(].*[）)]$/.test(s)) { neg = true; s = s.slice(1, -1); }
    s = s.replace(/[\s,，]/g, '').replace(/[%％xX次倍]/g, '');
    if (/^[-－–—]/.test(s)) { neg = !neg; s = s.replace(/^[-－–—]/, ''); }
    if (!/^\.?\d+(\.\d+)?$/.test(s) || s === '.') return { ok: false, empty: false, raw: raw };
    var v = parseFloat(s);
    if (!isFinite(v)) return { ok: false, empty: false, raw: raw };
    if (neg) v = -v;
    if (type === 'pct' && Math.abs(v) > 1.5) v = v / 100;   // 25.3 ↔ 0.253 双口径
    return { ok: true, value: v };
  }

  function inRange(f, v) {
    if (!f.range) return true;
    return v >= f.range[0] && v <= f.range[1];
  }

  /* ================= 列映射 ================= */

  function bestFieldMatch(hn, fields, taken) {
    var best = null, bestLen = 0;
    fields.forEach(function (f) {
      if (taken[f.key]) return;
      f.aliases.forEach(function (a) {
        var an = norm(a);
        if (!an) return;
        var hit = hn === an ? 2 : (an.length >= 2 && hn.indexOf(an) >= 0 ? 1 : 0);
        if (hit && (an.length > bestLen || (an.length === bestLen && hit === 2 && bestLen === 0))) {
          best = f; bestLen = an.length;
        }
      });
    });
    return best;
  }

  /**
   * 表头 → 字段映射。
   * 返回 { map:{fieldKey:colIndex}, unmapped:[{index,header,reason?}], nameFallback:bool }
   */
  function mapColumns(header) {
    var normed = header.map(function (h) { return norm(h); });
    var map = {}, taken = {}, unmapped = [], nameFallback = false;

    normed.forEach(function (hn, i) {
      if (taken[i]) return;
      if (!hn) { unmapped.push({ index: i, header: header[i], reason: '空列名' }); taken[i] = 1; return; }
      for (var k = 0; k < KNOWN_UNMAPPED.length; k++) {
        if (KNOWN_UNMAPPED[k].re.test(hn)) {
          unmapped.push({ index: i, header: header[i], reason: KNOWN_UNMAPPED[k].reason });
          taken[i] = 1;
          return;
        }
      }
      var f = bestFieldMatch(hn, INFO_FIELDS.concat(METRIC_FIELDS), taken);
      if (f) { map[f.key] = i; taken[i] = 1; taken[f.key] = 1; }
      else unmapped.push({ index: i, header: header[i] });
    });

    // 兜底：表头没认出公司名称时，把第一个未占用列当名称列
    if (map.name === undefined) {
      for (let i = 0; i < normed.length; i++) {
        if (!taken[i] && normed[i]) { map.name = i; taken[i] = 1; nameFallback = true; break; }
      }
    }
    return { map: map, unmapped: unmapped, nameFallback: nameFallback };
  }

  /* ================= 解析 ================= */

  /** 分隔符嗅探（复用旧 parsePeerText 的规则） */
  function sniffDelimiter(lines) {
    var first = lines[0] || '';
    if (first.indexOf('\t') >= 0) return '\t';
    if (first.indexOf(';') >= 0 && first.indexOf(',') < 0) return ';';
    if (first.indexOf('|') >= 0 && first.indexOf(',') < 0) return '|';
    return ',';
  }

  function splitLine(line, delim) {
    var out = [], cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      var ch = line[i];
      if (q) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (ch === '"') q = false;
        else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === delim) { out.push(cur); cur = ''; }
      else cur += ch;
    }
    out.push(cur);
    return out.map(function (x) { return String(x).trim(); });
  }

  /**
   * 解析表头 + 数据行。
   * @param header string[]
   * @param rows   string[][]
   * @param opts   { existing:数组|null, mode:'replace'|'merge', dup:'overwrite'|'skip', baseLine:首行行号(用于报错定位,默认1) }
   * @returns {ok, peers, mapping, unmapped, nameFallback, errors, warnings, duplicates, stats}
   */
  function parseSheet(header, rows, opts) {
    opts = opts || {};
    var baseLine = opts.baseLine || 1;
    var errors = [], warnings = [], duplicates = [];

    if (!header || !header.length || header.every(function (h) { return !String(h || '').trim(); })) {
      return { ok: false, peers: [], errors: [{ line: baseLine, reason: '第一行是表头，没有识别到任何列名', snippet: '' }], warnings: [], duplicates: [], stats: { parsed: 0, blocked: 0 } };
    }

    var mp = mapColumns(header);
    var map = mp.map;
    if (map.name === undefined) {
      return { ok: false, peers: [], mapping: mp, unmapped: mp.unmapped, nameFallback: false,
        errors: [{ line: baseLine, reason: '没有识别到「公司名称」列，也没有可回退的首列', snippet: '' }], warnings: [], duplicates: [], stats: { parsed: 0, blocked: 0 } };
    }
    if (KEYS.every(function (k) { return map[k] === undefined; })) {
      return { ok: false, peers: [], mapping: mp, unmapped: mp.unmapped, nameFallback: mp.nameFallback,
        errors: [{ line: baseLine, reason: '没有识别到任何指标列（毛利率/净利率/ROE/营收增速/资产负债率/周转率），请检查表头', snippet: '' }], warnings: [], duplicates: [], stats: { parsed: 0, blocked: 0 } };
    }

    var peers = [];
    var seenInBatch = {};

    rows.forEach(function (cells, ri) {
      var line = baseLine + 1 + ri;
      if (!cells || !cells.length) return;
      if (cells.every(function (c) { return String(c || '').trim() === ''; })) return;

      var name = map.name !== undefined ? String(cells[map.name] || '').trim() : '';
      if (!name) {
        errors.push({ line: line, reason: '缺少公司名称（该行已跳过）', snippet: cells.filter(function (c) { return String(c || '').trim(); }).slice(0, 4).join(' / ') });
        return;
      }
      if (name.length > 40) { name = name.slice(0, 40); warnings.push({ line: line, name: name, reason: '公司名超过 40 字，已截断' }); }

      var values = {}, hasAny = false, warn;
      METRIC_FIELDS.forEach(function (f) {
        var raw = map[f.key] !== undefined ? cells[map[f.key]] : undefined;
        var r = parseValue(f.type, raw);
        if (r.empty) { values[f.key] = null; return; }
        if (!r.ok) {
          warnings.push({ line: line, name: name, reason: f.label + '「' + String(raw).trim() + '」不是有效数字，已按缺失处理' });
          values[f.key] = null;
          return;
        }
        var v = r.value;
        if (!inRange(f, v)) {
          warnings.push({ line: line, name: name, reason: f.label + ' ' + fmtVal(f, v) + ' 超出常见区间（' + fmtVal(f, f.range[0]) + ' ~ ' + fmtVal(f, f.range[1]) + '），已按原值保留，请核对' });
        }
        values[f.key] = v;
        hasAny = true;
      });

      if (!hasAny) {
        errors.push({ line: line, reason: '「' + name + '」没有任何有效指标数值（该行已跳过）', snippet: cells.filter(function (c) { return String(c || '').trim(); }).slice(0, 4).join(' / ') });
        return;
      }

      var peer = {
        name: name,
        code: map.code !== undefined ? String(cells[map.code] || '').trim() : '',
        tag: map.tag !== undefined && String(cells[map.tag] || '').trim() ? String(cells[map.tag]).trim() : '导入',
        values: values
      };

      // 批内重复：同名或同代码
      var key = normName(peer.name) + '|' + (peer.code || '');
      if (key !== '|' && seenInBatch[key] !== undefined) {
        duplicates.push({ name: peer.name, code: peer.code, where: '本批第 ' + seenInBatch[key].line + ' 行', action: opts.dup === 'skip' ? '跳过' : '覆盖' });
        if (opts.dup === 'skip') { warnings.push({ line: line, name: name, reason: '与前面行重复，已按「跳过」处理' }); return; }
        peers[seenInBatch[key].idx] = peer;   // 覆盖前一行
        return;
      }
      seenInBatch[key] = { line: line, idx: peers.length };
      peers.push(peer);
    });

    // 与已有数据合并：同名/同代码的行按 dup 覆盖或跳过，未匹配的已有数据保留、新数据追加
    if (opts.existing && opts.mode === 'merge') {
      var usedIncoming = [];
      var merged = [];
      (opts.existing || []).forEach(function (e) {
        var hit = null;
        peers.forEach(function (p) {
          if (hit || usedIncoming.indexOf(p) >= 0) return;
          if (normName(e.name) && normName(e.name) === normName(p.name)) hit = p;
          else if (p.code && e.code && String(e.code) === String(p.code)) hit = p;
        });
        if (hit) {
          usedIncoming.push(hit);
          duplicates.push({ name: hit.name, code: hit.code, where: '已导入数据', action: opts.dup === 'skip' ? '跳过' : '覆盖' });
          if (opts.dup === 'skip') { merged.push(e); return; }
          merged.push(hit);   // 覆盖：用新值（tag 用新值）
        } else {
          merged.push(e);     // 已有数据本批未提及 → 保留
        }
      });
      peers.forEach(function (p) {
        if (usedIncoming.indexOf(p) < 0) merged.push(p);   // 全新的同业追加在后面
      });
      peers = merged;
      if (peers.length > MAX_PEERS) {
        warnings.push({ line: 0, name: '', reason: '合并后同业超过 ' + MAX_PEERS + ' 家，只保留前 ' + MAX_PEERS + ' 家' });
        peers = peers.slice(0, MAX_PEERS);
      }
    }

    if (peers.length > MAX_PEERS) {
      warnings.push({ line: 0, name: '', reason: '同业数量超过 ' + MAX_PEERS + ' 家，只保留前 ' + MAX_PEERS + ' 家（横向对比表过宽会失去可读性）' });
      peers = peers.slice(0, MAX_PEERS);
    }

    return {
      ok: peers.length > 0,
      peers: peers,
      mapping: mp.map,
      unmapped: mp.unmapped,
      nameFallback: mp.nameFallback,
      errors: errors,
      warnings: warnings,
      duplicates: duplicates,
      stats: { parsed: peers.length, blocked: errors.length, warnCount: warnings.length }
    };
  }

  /** 从粘贴文本解析（嗅探分隔符 + 表头 + 数据行） */
  function parseText(text, opts) {
    var lines = String(text || '').split(/\r?\n/).filter(function (l) { return l.trim() !== ''; });
    if (lines.length < 2) {
      return { ok: false, peers: [], errors: [{ line: 1, reason: '至少需要一行表头和一行数据', snippet: String(text || '').slice(0, 80) }], warnings: [], duplicates: [], stats: { parsed: 0, blocked: 0 } };
    }
    var delim = sniffDelimiter(lines);
    var header = splitLine(lines[0], delim);
    var rows = lines.slice(1).map(function (l) { return splitLine(l, delim); });
    var r = parseSheet(header, rows, opts);
    if (r.ok && delim !== ',' && delim !== '\t') {
      r.warnings.unshift({ line: 0, name: '', reason: '已按「' + (delim === ';' ? '分号' : '竖线') + '」分隔解析，请核对结果' });
    }
    return r;
  }

  /* ================= 校验（管理弹窗的编辑结果） ================= */

  /**
   * rows: [{name, code, tag, values:{key:原始字符串}}] —— 管理弹窗编辑后的行
   */
  function validateRows(rows) {
    var errors = [], warnings = [], peers = [];
    rows.forEach(function (r, i) {
      var line = i + 1;
      var name = String(r.name || '').trim();
      if (!name) { errors.push({ line: line, reason: '第 ' + line + ' 行缺少公司名称', snippet: '' }); return; }
      var values = {}, hasAny = false;
      METRIC_FIELDS.forEach(function (f) {
        var raw = r.values ? r.values[f.key] : undefined;
        var pr = parseValue(f.type, raw);
        if (pr.empty) { values[f.key] = null; return; }
        if (!pr.ok) { errors.push({ line: line, reason: '第 ' + line + ' 行「' + name + '」的' + f.label + '「' + String(raw).trim() + '」不是有效数字', snippet: '' }); values[f.key] = null; return; }
        if (!inRange(f, pr.value)) warnings.push({ line: line, name: name, reason: f.label + ' ' + fmtVal(f, pr.value) + ' 超出常见区间，请核对' });
        values[f.key] = pr.value;
        hasAny = true;
      });
      if (!hasAny) { errors.push({ line: line, reason: '第 ' + line + ' 行「' + name + '」没有任何指标数值', snippet: '' }); return; }
      peers.push({ name: name, code: String(r.code || '').trim(), tag: String(r.tag || '').trim() || '导入', values: values });
    });
    // 重名检查
    var seen = {};
    peers.forEach(function (p) {
      var k = normName(p.name) + '|' + (p.code || '');
      if (seen[k]) warnings.push({ line: 0, name: p.name, reason: '存在同名同代码的重复行，后者会覆盖前者' });
      seen[k] = 1;
    });
    return { ok: errors.length === 0 && peers.length > 0, peers: peers, errors: errors, warnings: warnings };
  }

  /* ================= 横向对比与排名 ================= */

  function fmtVal(f, v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    const kind = f.type || f.fmt;
    if (kind === 'pct') return (v * 100).toFixed(1) + '%';
    if (kind === 'day') return v.toFixed(0) + ' 天';
    return v.toFixed(2) + 'x';
  }

  function medianOf(arr) {
    if (!arr.length) return null;
    var a = arr.slice().sort(function (x, y) { return x - y; });
    var m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  /**
   * 横向对比与排名。
   * @param peers  导入的同业数组（bench 兼容格式）
   * @param mine   本公司最近一期指标（bench.values 结果）
   * @returns { metrics:[{key,label,fmt,dir,rows:[{name,tag,value,isCompany}],median,mean,best,worst,count,
   *                    mine:{value,rank,total,rankText,gapText,medianText,verdict},coverage}],
   *            summary:[...] }
   */
  function analyze(peers, mine) {
    var list = (Array.isArray(peers) ? peers : []).filter(function (p) { return p && p.name && p.values; });
    var metrics = [], summary = [];

    METRIC_FIELDS.forEach(function (f) {
      var rows = [];
      list.forEach(function (p) {
        var v = p.values[f.key];
        if (v !== null && v !== undefined && isFinite(v)) rows.push({ name: p.name, tag: p.tag || '导入', value: v, isCompany: false });
      });
      var mineV = mine ? mine[f.key] : null;
      var hasMine = mineV !== null && mineV !== undefined && isFinite(mineV);
      if (hasMine) rows.push({ name: '本公司', tag: '本公司', value: mineV, isCompany: true });

      var sorted = rows.slice().sort(function (a, b) {
        return f.dir === 'lower' ? a.value - b.value : b.value - a.value;
      });
      var pool = rows.map(function (r) { return r.value; });
      var median = medianOf(pool);
      var mean = pool.length ? pool.reduce(function (a, b) { return a + b; }, 0) / pool.length : null;

      var rank = null, total = sorted.length;
      if (hasMine) {
        // 并列同名次：只统计「严格优于本公司」的数量（同值视为并列）
        var better = sorted.filter(function (r) {
          if (r.isCompany) return false;
          return f.dir === 'lower' ? r.value < mineV : r.value > mineV;
        }).length;
        rank = better + 1;
      }
      // 与中位数的差常带浮点噪声（如 -1e-17），先归零，避免页面显示成「-0.0%」
      var gapRaw = hasMine && median !== null ? mineV - median : null;
      var gap = gapRaw !== null && Math.abs(gapRaw) < 1e-12 ? 0 : gapRaw;
      var gapPctRaw = hasMine && median ? mineV / median - 1 : null;
      var gapPct = gapPctRaw !== null && Math.abs(gapPctRaw) < 1e-12 ? 0 : gapPctRaw;

      metrics.push({
        key: f.key, label: f.label, type: f.type, fmt: f.type, dir: f.dir,
        rows: sorted,
        median: median, mean: mean,
        best: sorted.length ? sorted[0] : null,
        worst: sorted.length ? sorted[sorted.length - 1] : null,
        count: rows.length,
        mine: {
          value: hasMine ? mineV : null,
          rank: rank, total: hasMine ? total : null,
          rankText: hasMine && rank ? '第 ' + rank + ' / ' + total : '—',
          medianText: fmtVal(f, median),
          gap: gap,
          gapText: hasMine && gap !== null ? (gap >= 0 ? '+' : '') + fmtVal(f, gap) : '—',
          gapPct: gapPct,
          gapPctText: gapPct !== null ? (gapPct >= 0 ? '+' : '') + (gapPct * 100).toFixed(0) + '%' : '—',
          verdict: !hasMine ? { key: 'na', text: '本公司缺数据' }
            : total < 2 ? { key: 'na', text: '同业样本不足' }
            : rank / total <= 0.34 ? { key: 'good', text: '同业领先' }
            : rank / total <= 0.67 ? { key: 'ok', text: '同业居中' }
            : { key: 'bad', text: '同业落后' }
        },
        coverage: list.length ? rows.filter(function (r) { return !r.isCompany; }).length / list.length : 0
      });
    });

    // 差异分析结论
    var usable = metrics.filter(function (m) { return m.mine.rank !== null && m.count >= 2; });
    summary.push('已导入同业 ' + list.length + ' 家；与本公司可横向对比的指标 ' +
      metrics.filter(function (m) { return m.count >= 1; }).length + ' 项。');

    var strong = usable.filter(function (m) {
      var pos = m.mine.rank / m.mine.total;
      return m.dir !== 'neutral' && pos <= 0.34;
    }).sort(function (a, b) { return a.mine.rank / a.mine.total - b.mine.rank / b.mine.total; });
    var weak = usable.filter(function (m) {
      var pos = m.mine.rank / m.mine.total;
      return m.dir !== 'neutral' && pos > 0.67;
    }).sort(function (a, b) { return b.mine.rank / b.mine.total - a.mine.rank / a.mine.total; });

    var detail = function (m) {
      return m.label + '（' + fmtVal(m, m.mine.value) + '，同业中位 ' + m.mine.medianText + '，第 ' + m.mine.rank + '/' + m.mine.total + '）';
    };
    if (strong.length) summary.push('同业领先的指标：' + strong.slice(0, 3).map(detail).join('；') + '。');
    if (weak.length) summary.push('同业落后的指标：' + weak.slice(0, 3).map(detail).join('；') + '，是相对同业最直接的改善方向。');
    if (!strong.length && !weak.length && usable.length) {
      summary.push('各项指标都落在同业中段，没有明显的长短项。');
    }

    var byGap = usable.slice().filter(function (m) { return m.mine.gapPct !== null; })
      .sort(function (a, b) { return Math.abs(b.mine.gapPct) - Math.abs(a.mine.gapPct); });
    if (byGap.length && byGap[0].mine.gapPct !== null && Math.abs(byGap[0].mine.gapPct) > 0.15) {
      var g = byGap[0];
      summary.push('与同业中位差异最大的是' + g.label + '：' + fmtVal(g, g.mine.value) +
        '，' + (g.mine.gapPct >= 0 ? '高于' : '低于') + '中位 ' + g.mine.gapPctText +
        (g.dir === 'lower' ? (g.mine.gapPct <= 0 ? '（方向有利）' : '（方向不利）') : (g.mine.gapPct >= 0 ? '（方向有利）' : '（方向不利）')) + '。');
    }

    var thin = metrics.filter(function (m) { return m.count >= 1 && m.coverage < 0.6; });
    if (thin.length) summary.push('注意：' + thin.map(function (m) { return m.label + '（' + Math.round(m.coverage * 100) + '%）'; }).join('、') + ' 的同业覆盖偏低，排名仅供参考。');
    var noMine = metrics.filter(function (m) { return m.mine.value === null; });
    if (noMine.length) summary.push('本公司缺少 ' + noMine.map(function (m) { return m.label; }).join('、') + ' 数据，未参与相应排名。');
    if (list.length < 3) summary.push('同业只有 ' + list.length + ' 家，横向对比的统计意义有限，建议补充到 3 家以上。');

    return { metrics: metrics, summary: summary, peerCount: list.length };
  }

  /* ================= 导出辅助 ================= */

  /** 横向对比表（用于导出/预览）：行=指标，列=公司 */
  function comparisonTable(analyzed) {
    var companies = [];
    (analyzed.metrics[0] ? analyzed.metrics[0].rows : []).forEach(function (r) { companies.push(r.name); });
    var head = ['指标'].concat(companies);
    var body = analyzed.metrics.map(function (m) {
      return [m.label].concat(m.rows.map(function (r) {
        var v = r.value;
        return v === null || v === undefined ? null : +(v.toFixed(6));
      }));
    });
    return { head: head, body: body };
  }

  return {
    KEYS: KEYS,
    METRIC_FIELDS: METRIC_FIELDS,
    INFO_FIELDS: INFO_FIELDS,
    MAX_PEERS: MAX_PEERS,
    normName: normName,
    parseValue: parseValue,
    mapColumns: mapColumns,
    parseSheet: parseSheet,
    parseText: parseText,
    validateRows: validateRows,
    analyze: analyze,
    comparisonTable: comparisonTable,
    fmtVal: fmtVal,
    sniffDelimiter: sniffDelimiter,
    splitLine: splitLine
  };
})();
