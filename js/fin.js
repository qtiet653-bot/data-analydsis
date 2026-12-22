/* fin.js — 财务报表分析与估值引擎（纯计算，无 DOM 依赖） */
window.Fin = (function () {
  'use strict';

  const U = window.DataUtil;

  /* ================= 科目字典 ================= */

  const ITEMS = [
    // ---- 利润表 ----
    { key: 'revenue', label: '营业收入', stmt: 'is', aliases: ['营业总收入', '主营业务收入', '营业收入', '总收入', '营业额', '营收'] },
    { key: 'cost', label: '营业成本', stmt: 'is', aliases: ['主营业务成本', '营业成本'] },
    { key: 'grossProfit', label: '毛利润', stmt: 'is', aliases: ['毛利润', '毛利'] },
    { key: 'selling', label: '销售费用', stmt: 'is', aliases: ['销售费用', '营业费用', '销售及分销费用'] },
    { key: 'admin', label: '管理费用', stmt: 'is', aliases: ['管理费用', '行政费用', '业务及管理费'] },
    { key: 'rnd', label: '研发费用', stmt: 'is', aliases: ['研发费用', '研发支出', '研究及开发费用'] },
    { key: 'finance', label: '财务费用', stmt: 'is', aliases: ['财务费用', '利息费用', '利息支出'] },
    { key: 'operatingProfit', label: '营业利润', stmt: 'is', aliases: ['营业利润'] },
    { key: 'totalProfit', label: '利润总额', stmt: 'is', aliases: ['利润总额', '税前利润', '除税前利润'] },
    { key: 'tax', label: '所得税', stmt: 'is', aliases: ['所得税费用', '所得税', '税费'] },
    { key: 'netProfit', label: '净利润', stmt: 'is', aliases: ['归属于母公司股东的净利润', '归母净利润', '归属于母公司所有者的净利润', '净利润', '净利'] },
    { key: 'depreciation', label: '折旧摊销', stmt: 'is', aliases: ['折旧与摊销', '折旧摊销', '固定资产折旧', '折旧'] },

    // ---- 资产负债表 ----
    { key: 'cash', label: '货币资金', stmt: 'bs', aliases: ['货币资金', '现金及现金等价物', '期末现金及现金等价物余额'] },
    { key: 'receivables', label: '应收账款', stmt: 'bs', aliases: ['应收账款', '应收票据及应收账款', '应收款项'] },
    { key: 'inventory', label: '存货', stmt: 'bs', aliases: ['存货', '存货净额'] },
    { key: 'currentAssets', label: '流动资产合计', stmt: 'bs', aliases: ['流动资产合计', '流动资产总计', '流动资产'] },
    { key: 'fixedAssets', label: '固定资产', stmt: 'bs', aliases: ['固定资产净额', '固定资产', '物业厂房及设备'] },
    { key: 'totalAssets', label: '总资产', stmt: 'bs', aliases: ['资产总计', '总资产', '资产合计'] },
    { key: 'shortDebt', label: '短期借款', stmt: 'bs', aliases: ['短期借款'] },
    { key: 'payables', label: '应付账款', stmt: 'bs', aliases: ['应付账款', '应付票据及应付账款', '应付款项'] },
    { key: 'currentLiabilities', label: '流动负债合计', stmt: 'bs', aliases: ['流动负债合计', '流动负债总计', '流动负债'] },
    { key: 'longDebt', label: '长期借款', stmt: 'bs', aliases: ['长期借款'] },
    { key: 'totalLiabilities', label: '总负债', stmt: 'bs', aliases: ['负债合计', '总负债', '负债总计'] },
    { key: 'equity', label: '所有者权益', stmt: 'bs', aliases: ['所有者权益合计', '股东权益合计', '归属于母公司股东权益合计', '净资产', '所有者权益', '股东权益'] },
    { key: 'interestDebt', label: '有息负债', stmt: 'bs', aliases: ['有息负债', '计息负债'] },

    // ---- 现金流量表 ----
    // 注意：不要加「经营现金流」这类短别名——会命中「经营活动现金流入小计」
    { key: 'ocf', label: '经营现金流', stmt: 'cf', aliases: ['经营活动产生的现金流量净额', '经营活动现金流量净额', '经营现金流净额'] },
    { key: 'icf', label: '投资现金流', stmt: 'cf', aliases: ['投资活动产生的现金流量净额', '投资活动现金流量净额', '投资现金流净额'] },
    { key: 'fcfFin', label: '筹资现金流', stmt: 'cf', aliases: ['筹资活动产生的现金流量净额', '筹资活动现金流量净额', '筹资现金流净额'] },
    { key: 'capex', label: '资本开支', stmt: 'cf', aliases: ['购建固定资产、无形资产和其他长期资产支付的现金', '资本开支', '资本性支出', '购建固定资产支付的现金'] },
    { key: 'distributionAndInterestPaid', label: '分配股利、利润或偿付利息支付的现金', stmt: 'cf',
      aliases: ['分配股利、利润或偿付利息支付的现金', '分配股利、利润或支付利息的现金'] },
    { key: 'dividends', label: '现金分红', stmt: 'cf', aliases: ['现金股利', '现金分红', '支付的现金股利', '现金股利支付额'] },

    // ---- 每股/市场 ----
    { key: 'eps', label: '每股收益', stmt: 'mkt', aliases: ['每股收益', '基本每股收益', 'EPS'] }
  ];

  const ALIAS = [];
  ITEMS.forEach(function (it) {
    it.aliases.forEach(function (a) {
      ALIAS.push({ a: normalizeLabel(a), key: it.key, len: a.length });
    });
  });
  ALIAS.sort(function (x, y) { return y.len - x.len; });

  function normalizeLabel(s) {
    return String(s == null ? '' : s)
      .replace(/[\s\u3000]/g, '')
      .replace(/[（(][^）)]*[）)]/g, '')
      .replace(/\//g, '')
      .replace(/[:：]/g, '');
  }

  function matchItem(label) {
    const n = normalizeLabel(label);
    if (!n) return null;
    // 单独披露与合计行分开，括号内的“含利息”也不能丢掉。
    if (/股利|分红/.test(n) && /利息|付息/.test(label) && !/取得|收到/.test(n)) return 'distributionAndInterestPaid';
    if (/^(?:现金股利|现金分红|支付的现金股利|现金股利支付额|派发现金股利|分配现金股利支付的现金)$/.test(n)) return 'dividends';
    if (/^(?:有息|计息)负债(?:总额|总计|合计|余额)?$/.test(n)) return 'interestDebt';
    if (/(?:无息|非计息|有息|计息)负债/.test(n)) return null;
    let exact = null, contains = null;
    for (let i = 0; i < ALIAS.length; i++) {
      const al = ALIAS[i];
      if (n === al.a) { exact = al.key; break; }
      if (al.key === 'dividends') continue;
      if (['shortDebt','longDebt'].includes(al.key) && !/^(?:短期|长期)借款(?:总额|总计|合计|余额)?$/.test(n)) continue;
      if (!contains && n.indexOf(al.a) >= 0) {
        // 「递延所得税资产/负债」是资产负债表科目，不能当成所得税费用
        if (al.key === 'tax' && /^递延/.test(n)) continue;
        contains = al.key;
      }
    }
    return exact || contains;
  }

  /* ================= 解析 ================= */

  function scaleOf(unit) {
    if (unit === '百万元') return 1e6;
    if (unit === '万元') return 1e4;
    if (unit === '亿元') return 1e8;
    if (unit === '千元') return 1e3;
    return 1;
  }

  // 只解释可以确定的表头。日期本身不代表季度流量或半年累计口径。
  function periodInfo(label, scope, currency, interim) {
    const t = String(label).trim();
    const p = { fiscalYear: null, endDate: null, type: 'unknown', status: 'unknown',
      scope: scope || 'unknown', currency: currency || 'unknown' };
    const fy = t.match(/^((?:19|20)\d{2})(?:年度?|FY)?([AE]?)$/i);
    const half = t.match(/^((?:19|20)\d{2})(?:年)?(?:H1|半年报?|中报|半年度)$/i);
    const q = t.match(/^((?:19|20)\d{2})(?:年)?Q([1-4])$/i);
    const d = t.match(/^((?:19|20)\d{2})[-/年](\d{1,2})[-/月](\d{1,2})日?$/);
    if (d) {
      const date = new Date(Date.UTC(+d[1], +d[2] - 1, +d[3]));
      if (date.getUTCMonth() !== +d[2] - 1 || date.getUTCDate() !== +d[3]) return p;
      p.endDate = date.toISOString().slice(0, 10);
    }
    const m = fy || half || q || d;
    if (!m) return p;
    p.fiscalYear = +m[1];
    if (q) p.quarter = +q[2];
    p.type = q ? 'Q' : half ? 'H1' : interim ? 'unknown'
      : fy || (d && +d[2] === 12 && +d[3] === 31) ? 'FY' : 'unknown';
    if (p.type !== 'unknown') p.status = fy && /E/i.test(fy[2]) ? 'forecast' : 'actual';
    return p;
  }

  function periodKey(label, p) {
    // 缺少口径时只对齐完全相同的表头，不合并不同别名。
    const key = p.type === 'FY' && p.status === 'actual' && p.scope !== 'unknown'
      && p.currency !== 'unknown' ? p.fiscalYear : label;
    return JSON.stringify([key, p.type, p.status, p.scope, p.currency]);
  }

  function rawView(cellMeta) {
    return Object.fromEntries(Object.entries(cellMeta).map(([key, cells]) =>
      [key, cells.map(c => c.kind === 'reported')]));
  }

  function amount(raw, unit, key) {
    if (typeof raw !== 'string' && typeof raw !== 'number') return null;
    const text = String(raw).trim();
    if (!/\d/.test(text) || /[%％].+/.test(text)) return null;
    const v = U.parseNumber(text.replace(/％$/, '%'));
    if (!Number.isFinite(v)) return null;
    const factor = /[%％]$/.test(text) ? 0.01 : key === 'eps' || /[万亿kKmM]$/.test(text) ? 1 : scaleOf(unit);
    return Number.isFinite(v * factor) ? v * factor : null;
  }

  // 一次导入的一个报告期内完成推导。合并不同报告后绝不补算缺项。
  function deriveColumn(col) {
    const cells = col.cells;
    function derive(key, keys, formula, fn) {
      if (cells[key] && (cells[key].value !== null || cells[key].meta.reason === 'conflict')) return;
      const values = keys.map(k => cells[k] ? cells[k].value : null);
      const value = values.every(Number.isFinite) ? fn(...values) : null;
      if (!Number.isFinite(value)) return;
      const meta = { kind: 'derived', sourceId: col.sourceId, originalLabel: null, originalUnit: null,
        formula, inputs: keys, inputValues: values, scope: col.period.scope, currency: col.period.currency };
      if (key === 'interestDebt') meta.coverage = 'borrowingsOnly';
      cells[key] = { value, meta };
    }
    const sum = (a,b) => a + b;
    const diff = (a,b) => a - b;
    derive('grossProfit', ['revenue','cost'], '营业收入 − 营业成本', diff);
    derive('totalAssets', ['totalLiabilities','equity'], '负债 + 权益', sum);
    derive('totalLiabilities', ['totalAssets','equity'], '资产 − 权益', diff);
    derive('equity', ['totalAssets','totalLiabilities'], '资产 − 负债', diff);
    derive('operatingProfit', ['grossProfit','selling','admin','rnd','finance'],
      '毛利润 − 销售费用 − 管理费用 − 研发费用 − 财务费用（简化）', (g,s,a,r,f) => g-s-a-r-f);
    derive('ebit', ['operatingProfit','finance'], '营业利润 + 财务费用（简化）', sum);
    derive('netProfit', ['totalProfit','tax'], '利润总额 − 所得税', diff);
    derive('interestDebt', ['shortDebt','longDebt'], '借款代理值 = 短期借款 + 长期借款，不含债券、租赁负债等', sum);
    derive('fcf', ['ocf','capex'], '经营现金流 − 资本开支', diff);
  }

  function missing(reason, meta) {
    return { value: null, meta: Object.assign({ sourceId: null, originalLabel: null, originalUnit: null },
      meta, { kind: 'missing', reason }) };
  }

  function readPart(part, report, columns, matched, unmatched, warnings) {
    const matrix = part.matrix;
    const hasHeader = !!part.keys || !matchItem(matrix[0][0]);
    const header = hasHeader ? matrix[0] : matrix[0].map((_,i) => '期间' + i);
    const targets = header.slice(1).map(function (h, i) {
      const label = String(h == null ? '' : h).trim() || '期间' + (i + 1);
      const period = periodInfo(label, part.scope, part.currency, part.interim);
      let key = periodKey(label, period);
      if (period.type === 'unknown') {
        key += '/' + part.statement + '/' + i;
        warnings.add(label + ' 期间类型不明，不能作为实际年报');
      }
      if (!columns.has(key)) columns.set(key, { label, period, sourceId: report.sourceId, cells: {} });
      const col = columns.get(key);
      if (period.endDate) col.period.endDate = period.endDate;
      return col;
    });
    matrix.forEach(function (row, ri) {
      if (ri === 0 && hasHeader) return;
      const label = String(row[0] || '').trim();
      const key = part.keys ? part.keys[ri] : matchItem(label);
      if (!key) { if (label) unmatched.add(label); return; }
      matched.add(key);
      const priority = /^(归属于母公司|少数股东|负债和)/.test(normalizeLabel(label)) ? 0 : 1;
      const values = targets.map((_,i) => amount(row[i + 1], part.unit, key));
      const valid = values.filter(Number.isFinite);
      const flip = !part.keys && ['cost','selling','admin','rnd'].includes(key)
        && valid.length && valid.every(v => v < 0);
      targets.forEach(function (col,i) {
        const prev = col.cells[key];
        let value = values[i];
        if (flip && value !== null) value = -value;
        const meta = { kind: 'reported', sourceId: report.sourceId, originalLabel: label,
          originalUnit: part.originalUnit || part.unit, scope: col.period.scope, currency: col.period.currency,
          statement: part.statement, column: i + 1, originalPeriod: String(header[i+1] ?? '') };
        if (part.page) meta.page = part.page;
        if (flip) meta.signReversed = true;
        if (part.origins) Object.assign(meta, part.origins[ri][i]);
        if (key === 'interestDebt' && value !== null) meta.coverage = 'reportedTotal';
        if (prev) {
          if (value === null || prev.priority > priority) return;
          if (prev.priority === priority) {
            if (prev.meta.reason === 'conflict' || prev.value === value) return;
            if (prev.value !== null) {
              warnings.add(col.label + ' ' + label + ' 同期原值冲突，待核验');
              col.cells[key] = Object.assign(missing('conflict', {sourceId: report.sourceId}), { priority });
              return;
            }
          }
        }
        col.cells[key] = Object.assign(value === null ? missing('emptyOrInvalid', meta) : {value, meta}, {priority});
      });
    });
  }

  function selectCell(cols, key, warnings) {
    const available = cols.filter(c => c.cells[key] && c.cells[key].value !== null);
    const raw = available.filter(c => c.cells[key].meta.kind === 'reported');
    const candidates = raw.length ? raw : available;
    if (!candidates.length) {
      const existing = cols.map(c=>c.cells[key]).filter(Boolean);
      if (existing.some(x=>x.meta.reason==='conflict')) return missing('conflict');
      if (key === 'interestDebt') {
        const partial = cols.filter(c=>Number.isFinite(c.cells.shortDebt?.value) || Number.isFinite(c.cells.longDebt?.value));
        if (partial.length) return missing('partialBorrowings', {coverage:'partial', sourceIds:partial.map(c=>c.sourceId)});
      }
      return existing.length === 1 ? existing[0] : missing('notReported');
    }
    // 只比较所有候选共同拥有的可靠排序依据。相同优先级且不同值时不选任一方。
    const byDate = candidates.every(c => c.reportDate);
    const byYear = candidates.every(c => c.reportYear);
    const rank = c => byDate ? c.reportDate : byYear ? c.reportYear : 0;
    const ordered = candidates.slice().sort((a,b) => rank(a) < rank(b) ? 1 : rank(a) > rank(b) ? -1 :
      a.sourceId.localeCompare(b.sourceId));
    const first = ordered[0], cell = first.cells[key];
    if (ordered.some(c => rank(c) === rank(first) && c.cells[key].value !== cell.value)) {
      warnings.add(first.label + ' ' + itemLabelOf(key) + ' 同优先级报告冲突，未选值');
      return missing('conflict', {sourceIds:ordered.map(c=>c.sourceId)});
    }
    return cell;
  }

  function parseReports(name, reports, opts = {}) {
    const warnings = new Set(), matched = new Set(), unmatched = new Set(), groups = new Map();
    const sources = [];
    reports.forEach(function (report) {
      const columns = new Map();
      report.parts.forEach(part => readPart(part, report, columns, matched, unmatched, warnings));
      const actual = Array.from(columns.values()).filter(c=>c.period.type==='FY' && c.period.status==='actual');
      const reportYear = /^(19|20)\d{2}$/.test(report.reportYear)
        ? +report.reportYear : Math.max(0,...actual.map(c=>c.period.fiscalYear)) || null;
      const reportDate = periodInfo(report.reportDate).endDate;
      sources.push({sourceId:report.sourceId, reportYear, reportDate, fileName:report.fileName || null});
      columns.forEach(function (col, key) {
        deriveColumn(col);
        col.reportYear = reportYear;
        col.reportDate = reportDate;
        if (col.period.type === 'unknown') key += '/' + report.sourceId;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(col);
      });
    });
    if (!matched.size) throw new Error('没有识别出任何财务报表科目，请检查第一列是否为「营业收入」「净利润」等标准科目名');
    if (reports.length > 1 && [...groups.values()].some(([c]) =>
        c.period.scope === 'unknown' || c.period.currency === 'unknown')) {
      warnings.add('多报告范围或币种待核验，仅比对相同表头，不跨报告补算');
    }
    const rows = [];
    groups.forEach(function (cols) {
      const p = cols[0].period;
      // 口径未明且没有任何共同可核对的科目时，各报告独立展示。
      const uncertain = p.scope === 'unknown' || p.currency === 'unknown';
      const comparable = [...matched].some(k => cols.every(c=>c.cells[k]));
      if (cols.length > 1 && uncertain && !comparable) {
        warnings.add(cols[0].label + ' 口径不明且缺少共同科目，各报告分列保留');
        cols.forEach(c=>rows.push([c]));
      } else {
        rows.push(cols);
      }
    });
    const annual = p => p.type === 'FY' && p.status === 'actual';
    rows.sort(function ([a],[b]) {
      if (annual(a.period) !== annual(b.period)) return annual(a.period) ? -1 : 1;
      if (annual(a.period)) return a.period.fiscalYear - b.period.fiscalYear ||
        a.label.localeCompare(b.label) || a.sourceId.localeCompare(b.sourceId);
      return 0;
    });
    const keys = new Set([...matched,'grossProfit','totalAssets','totalLiabilities','equity','operatingProfit',
      'ebit','totalProfit','netProfit','interestDebt','fcf','dividends','revenue']);
    const data = {}, cellMeta = {}, periods = [], periodMeta = [];
    keys.forEach(k=>{ data[k]=[]; cellMeta[k]=[]; });
    rows.forEach(function (cols) {
      cols.sort((a,b)=>a.label.localeCompare(b.label));
      const {label,period} = cols[0];
      if (cols.length > 1) {
        period.endDate = cols.find(c=>c.period.endDate)?.period.endDate || null;
      }
      periods.push(label);
      periodMeta.push(period);
      keys.forEach(function (key) {
        const {value,meta} = selectCell(cols,key,warnings);
        data[key].push(value);
        cellMeta[key].push(meta);
      });
    });
    if (cellMeta.interestDebt.some(c=>c.coverage==='borrowingsOnly')) warnings.add('有息负债使用借款代理值，仅覆盖短期借款和长期借款，不代表全部有息负债');
    if (cellMeta.interestDebt.some(c=>c.coverage==='partial')) warnings.add('仅有部分借款明细，有息负债合计未知');
    const model = {
      id: opts.id || ('fin_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
      type:'financial', name:name || '未命名公司', createdAt:Date.now(), unit:opts.unit || '元',
      periods, periodMeta, data, cellMeta, rawMap:rawView(cellMeta), sources,
      source:opts.source || null, unmatched:[...unmatched].slice(0,30), inputWarnings:[...warnings],
      assumptions:Object.assign({},opts.assumptions || {})
    };
    if (unmatched.size) warnings.add('以下科目未识别，已忽略：' + [...unmatched].slice(0,6).join('、') + (unmatched.size>6?' 等':''));
    const resolved = resolveAssumptions(model);
    model.assumptions = resolved.assumptions;
    model.assumptionMeta = resolved.assumptionMeta;
    provenance(model).checks.filter(c=>!c.ok).forEach(c=>warnings.add(c.period + ' ' + c.text));
    return {model,warnings:[...warnings],matched:[...matched],unmatched:[...unmatched]};
  }

  function parseTable(name, matrix, opts) {
    opts = opts || {};
    if (!matrix || matrix.length < 2 || matrix[0].length < 2) throw new Error('至少需要表头 + 一行科目数据');
    const unit = opts.unit || '万元', source = opts.source || {};
    const part = {matrix, unit, statement:'table', scope:opts.scope || source.scope,
      currency:opts.currency || source.currency || 'CNY'};
    return parseReports(name, [{sourceId:String(opts.sourceId || source.id || opts.id || name || 'table'),
      reportYear:opts.reportYear, reportDate:opts.reportDate, parts:[part]}], Object.assign({},opts,{unit}));
  }

  // 跟随现有估值所读的最后一个有效输入，仅标注来源与覆盖范围。
  function debtInputLabel(model) {
    const debt=debtAt(model,baseIndex(model),true);
    if (debt.coverage==='borrowingsOnly') return '借款代理值（假设仅含短借和长借）';
    return debt.value===null?'有息负债（未知）':'有息负债';
  }

  // 内存中适配旧模型，不修改备份、记录 ID、金额或原有估值假设。
  function withProvenance(model) {
    if (!model || model.type !== 'financial' || !model.data || !Array.isArray(model.periods)) return model;
    if (model.cellMeta && model.periodMeta) return model;
    const cellMeta = {}, data = {};
    const warnings = new Set(model.inputWarnings || []);
    const oldPdf = model.source === 'pdf' || model.source?.kind === 'pdf';
    const periods = model.periods;
    const periodMeta = periods.map(p=>periodInfo(p, model.scope, model.currency));
    // 旧抓取模型可能省略整列，补空数组供既有页面按期间读取。
    new Set([...Object.keys(model.data), 'revenue', 'netProfit']).forEach(function (k) {
      const values = periods.map((_,i)=>Number.isFinite(model.data[k]?.[i]) ? model.data[k][i] : null);
      data[k] = values;
      cellMeta[k] = values.map(function (v,i) {
        if (v === null) return missing('legacyEmpty').meta;
        const trusted = !oldPdf && k !== 'dividends' && model.rawMap?.[k]?.[i] === true;
        if (!trusted) warnings.add('旧模型缺少可靠来源，相关科目待核验，请重新导入原表');
        if (k === 'dividends') warnings.add('旧现金分红可能包含付息等混合支出，原科目待核验');
        return {kind:trusted?'reported':'unknown', reason:trusted?null:'legacyUnverified',
          sourceId:model.id || null, originalLabel:null, originalUnit:model.unit || null};
      });
    });
    return Object.assign({},model,{periodMeta,data,cellMeta,rawMap:rawView(cellMeta),inputWarnings:[...warnings]});
  }


  /* ================= 假设与默认值 ================= */

  function defaultAssumptions() {
    return {
      horizon: 5,
      growth: null,       // null = 用历史 CAGR
      ebitMargin: null,
      taxRate: null,
      daRatio: null,
      capexRatio: null,
      nwcRatio: null,
      rf: 0.022,
      erp: 0.055,
      beta: 0.95,
      kd: 0.04,
      g: 0.025,
      price: null,
      shares: null,       // 亿股
      wacc: null,         // 用户手动指定；null 为自动计算
      useBorrowingsProxy: false
    };
  }

  function lastValid(arr) {
    if (!arr) return null;
    for (let i = arr.length - 1; i >= 0; i--) if (arr[i] !== null && isFinite(arr[i])) return arr[i];
    return null;
  }

  function periodAt(model, i) {
    return model.periodMeta?.[i] || periodInfo(model.periods[i]);
  }

  function actualYear(model, i) {
    const p = periodAt(model, i);
    return p.type === 'FY' && p.status === 'actual' && Number.isInteger(p.fiscalYear);
  }

  function baseIndex(model) {
    const indexes = model.periods.map((_,i)=>i).filter(i=>actualYear(model,i));
    if (!indexes.length) return -1;
    const year = Math.max(...indexes.map(i=>periodAt(model,i).fiscalYear));
    const latest = indexes.filter(i=>periodAt(model,i).fiscalYear===year);
    return latest.length === 1 ? latest[0] : -1;
  }

  function comparable(model, i, j) {
    if (!actualYear(model,i) || !actualYear(model,j)) return false;
    const a = periodAt(model,i), b = periodAt(model,j);
    if (a.scope !== b.scope || a.currency !== b.currency) return false;
    // 口径不明的多份报告不能默认为可比；单次导入可按同一表格的列头比较。
    if ((a.scope === 'unknown' || a.currency === 'unknown') && (model.sources?.length || 0)>1) return false;
    return true;
  }

  function priorIndex(model,i) {
    if (!actualYear(model,i)) return -1;
    const year = periodAt(model,i).fiscalYear;
    const found = model.periods.map((_,j)=>j).filter(j=>comparable(model,i,j) &&
      periodAt(model,j).fiscalYear===year-1);
    return found.length===1 ? found[0] : -1;
  }

  function valueAt(model,k,i) {
    const v = model.data[k]?.[i], meta = model.cellMeta?.[k]?.[i];
    return Number.isFinite(v) && meta?.kind !== 'unknown' && meta?.kind !== 'missing' ? v : null;
  }

  function compatibleCells(model,i,keys) {
    const p=periodAt(model,i);
    if (p.scope!=='unknown' && p.currency!=='unknown') return true;
    if ((model.sources?.length||0)<=1) return true;
    const ids=keys.map(k=>model.cellMeta?.[k]?.[i]?.sourceId);
    return ids.every(id=>id && id===ids[0]);
  }

  function growthDetail(model,k,i) {
    const j=priorIndex(model,i), a=valueAt(model,k,i), b=valueAt(model,k,j);
    const detail={value:null, priorIndex:j, current:a, prior:b, reason:null};
    if (model.periods.filter((_,k)=>comparable(model,i,k) && periodAt(model,k).fiscalYear===periodAt(model,i).fiscalYear).length!==1) detail.reason='本期年度口径不唯一';
    else if (j<0) detail.reason='缺少唯一可比的上一个实际财年';
    else if (a===null || b===null) detail.reason='本期或上期缺少可核验数值';
    else if (b===0) detail.reason='上期基数为零';
    else if (k==='netProfit' && b<0 && a>=0) detail.reason=a>0?'扭亏':'亏损转为盈亏平衡';
    else detail.value=(a-b)/Math.abs(b);
    return detail;
  }

  function cagrOf(model,k) {
    const end=baseIndex(model);
    const unavailable={value:null,start:null,end:null,years:null,gaps:[],reason:'缺少唯一可比的正值年度端点'};
    if (end<0) return unavailable;
    const candidates=model.periods.map((_,i)=>i).filter(i=>comparable(model,i,end))
      .sort((a,b)=>periodAt(model,a).fiscalYear-periodAt(model,b).fiscalYear);
    const years=candidates.map(i=>periodAt(model,i).fiscalYear);
    if (new Set(years).size!==years.length) return unavailable;
    const endpoints=candidates.filter(i=>valueAt(model,k,i)>0);
    if (endpoints.length<2) return unavailable;
    const first=endpoints[0], last=endpoints.at(-1);
    // 不把已披露为零/亏损的边界偷偷替换为较早的正值。
    const observed=candidates.filter(i=>valueAt(model,k,i)!==null);
    if (observed[0]!==first || observed.at(-1)!==last) return unavailable;
    const from=periodAt(model,first).fiscalYear, to=periodAt(model,last).fiscalYear;
    const gaps=[];
    for(let y=from+1;y<to;y++) {
      if (!candidates.some(i=>periodAt(model,i).fiscalYear===y && valueAt(model,k,i)!==null)) gaps.push(y);
    }
    const v=Math.pow(valueAt(model,k,last)/valueAt(model,k,first),1/(to-from))-1;
    return {value:Number.isFinite(v)?v:null,start:model.periods[first],end:model.periods[last],years:to-from,gaps,reason:null};
  }

  function cagrText(detail) {
    return detail.value===null?'—（'+detail.reason+'）':pct(detail.value)+'（'+detail.start+'–'+detail.end+'，'+detail.years+' 年'+
      (detail.gaps.length?'，缺期 '+detail.gaps.join('、'):'')+'）';
  }

  function taxDetail(model,i) {
    const rawTax=valueAt(model,'tax',i), profit=valueAt(model,'totalProfit',i);
    const tax=model.cellMeta?.tax?.[i]?.signReversed && rawTax!==null ? -rawTax : rawTax;
    const rate=ratioOf(tax,profit);
    return compatibleCells(model,i,["tax","totalProfit"]) && profit>0 && rate!==null && rate>=0 && rate<=1 ? rate : null;
  }

  function debtAt(model,i,allowProxy) {
    const v=valueAt(model,'interestDebt',i), meta=model.cellMeta?.interestDebt?.[i];
    if (v===null || v<0) return {value:null,reason:'有息负债未披露或不可核验'};
    if (meta?.coverage==='borrowingsOnly') return allowProxy?
      {value:v,coverage:'borrowingsOnly'}:{value:null,reason:'借款代理值尚未确认使用'};
    if (meta && meta.coverage!=='reportedTotal' && meta.kind!=='reported') return {value:null,reason:'有息负债来源不可核验'};
    return {value:v,coverage:'reportedTotal'};
  }

  function roicDetail(model,i) {
    const taxRate=taxDetail(model,i), debt=debtAt(model,i,true);
    const ebit=valueAt(model,'ebit',i), equity=valueAt(model,'equity',i);
    const result={value:null,taxRate,ebit,equity,debt:debt.value,coverage:debt.coverage,reason:null};
    if (!actualYear(model,i)) result.reason='非实际年度';
    else if (!compatibleCells(model,i,['ebit','tax','totalProfit','equity','interestDebt'])) result.reason='报表范围或币种无法确认一致';
    else if (taxRate===null) result.reason='缺少有效历史税率（正税前利润与 0–100% 税率）';
    else if (ebit===null || equity===null || debt.value===null) result.reason=debt.reason || '缺少同年 EBIT 或权益';
    else if (debt.value+equity<=0) result.reason='期末投入资本非正';
    else {
      result.nopat=ebit*(1-taxRate);
      result.capital=debt.value+equity;
      result.value=ratioOf(result.nopat,result.capital);
    }
    return result;
  }

  function ratioOf(a,b) {
    if (!Number.isFinite(a)||!Number.isFinite(b)||b===0) return null;
    const r=a/b;
    return Number.isFinite(r)?r:null;
  }

  function nwcOf(model,i) {
    const v=['receivables','inventory','payables'].map(k=>valueAt(model,k,i));
    return v.every(Number.isFinite)?v[0]+v[1]-v[2]:null;
  }

  // 先合并场景设置，之后只为缺失项求值。旧备份里已有的假设继续作为显式值。
  const ASSUMPTION_LABELS={horizon:'预测年数',growth:'营收增速',ebitMargin:'EBIT 利润率',taxRate:'预测税率',daRatio:'折旧摊销/营收',
    capexRatio:'资本开支/营收',nwcRatio:'营运资本/营收',rf:'无风险利率',erp:'股权风险溢价',beta:'贝塔',kd:'税前债务成本',
    g:'永续增长率',price:'股价（元）',shares:'股本（亿股）',wacc:'手动 WACC',useBorrowingsProxy:'确认借款代理'};
  function assumptionInput(key, raw, type) {
    if (String(raw??'').trim()==='') return {ok:true,value:null};
    const n=Number(raw), value=type==='pct'?n/100:n;
    let reason='';
    if(!Number.isFinite(value)) reason='请输入有限数值';
    else if(key==='horizon'&&(!Number.isInteger(value)||value<1||value>10)) reason='预测年数须为 1–10 的整数';
    else if(key==='taxRate'&&(value<0||value>1)) reason='税率须在 0–100% 内';
    else if(['growth','g'].includes(key)&&value<=-1) reason='增速须大于 −100%';
    else if(['daRatio','capexRatio','kd','price','shares'].includes(key)&&value<0) reason='不得为负数';
    else if(key==='wacc'&&value<=0) reason='手动 WACC 必须大于 0；留空为自动计算';
    return reason?{ok:false,reason}:{ok:true,value};
  }
  function assumptionRows(resolved) {
    return Object.entries(resolved.assumptions||{}).map(([k,v])=>[
      ASSUMPTION_LABELS[k]||k, typeof v==='boolean'?(v?'是':'否'):Number.isFinite(v)?v:null,
      {user:'用户输入',derived:'历史推导',default:'默认设置'}[resolved.assumptionMeta?.[k]?.kind]||'未知',
      resolved.assumptionMeta?.[k]?.basePeriod??null,
      v===null?'未填写 / 自动':(['price','shares'].includes(k)&&v===0?'零值，不计算市值或每股估值':'')
    ]);
  }
  function valuationRows(dc) {
    return [['基准实际年度',dc.basePeriod],['输出级别',dc.level],['状态',dc.ok?'可用':'不可用'],
      ['缺失或限制',[dc.reason,...(dc.diagnostics||[]).map(code=>({DEBT_UNKNOWN:'有息负债未披露或代理未确认',CASH_UNKNOWN:'货币资金缺失或无效',BORROWINGS_PROXY:'仅借款代理口径'}[code]||code)),dc.ok&&dc.equityValue===null?'净债务不可核验，股权及每股价值不可计算':null,dc.ok&&dc.equityValue!==null&&dc.perShare===null?'未提供有效股本，每股价值不可计算':null,dc.ok&&dc.upside===null?'缺少可比较每股价值或正股价':null].filter(Boolean).join('；')],['WACC',dc.wacc??null],
      ['WACC 来源',dc.waccSource==='user'?'手动':dc.waccSource==='derived'?'资本结构推导':null],
      ['债务覆盖',dc.debtCoverage??null],['EV',dc.ev??null],['股权价值',dc.equityValue??null],['每股价值',dc.perShare??null],
      ['净债务',dc.netDebt??null],['现价空间',dc.upside??null]];
  }

  function resolveAssumptions(model,overrides={}) {
    overrides=overrides||{};
    const base=baseIndex(model), revenue=valueAt(model,'revenue',base);
    const cagr=cagrOf(model,'revenue'), defaulted=defaultAssumptions();
    const derived={growth:cagr.value===null?null:Math.max(-0.05,Math.min(0.35,cagr.value)),
      ebitMargin:ratioOf(valueAt(model,'ebit',base),revenue),taxRate:taxDetail(model,base),
      daRatio:ratioOf(valueAt(model,'depreciation',base),revenue),
      capexRatio:ratioOf(valueAt(model,'capex',base),revenue),nwcRatio:ratioOf(nwcOf(model,base),revenue)};
    const fallbacks={growth:.1,ebitMargin:.1,taxRate:.25,daRatio:.03,capexRatio:.06,nwcRatio:.15};
    const a={},meta={};
    for(const key of Object.keys(defaulted)) {
      const direct=Object.prototype.hasOwnProperty.call(overrides,key);
      const stored=model.assumptions?.[key], old=model.assumptionMeta?.[key];
      const v=direct?overrides[key]:stored;
      const automatic=!direct && old && old.kind!=='user' && old.value===v;
      if (v!==null && v!==undefined && v!=='' && !automatic) {
        a[key]=v; meta[key]={kind:'user',value:v};
      } else if (Number.isFinite(derived[key])) {
        a[key]=derived[key]; meta[key]={kind:'derived',value:a[key],basePeriod:model.periods[base]??null};
      } else {
        a[key]=fallbacks[key]??defaulted[key]; meta[key]={kind:'default',value:a[key]};
      }
    }
    return {assumptions:a,assumptionMeta:meta,baseIndex:base,basePeriod:model.periods[base]??null,cagr};
  }

  function autoAssumptions(model) { return resolveAssumptions(model).assumptions; }

  /* ================= 比率 ================= */

  function avgCur(d, k, i, model) {
    const a=model?valueAt(model,k,i):d[k]?.[i];
    if (!Number.isFinite(a)) return null;
    const j=model?priorIndex(model,i):i-1;
    const b=model?valueAt(model,k,j):d[k]?.[j];
    return j>=0&&Number.isFinite(b)?(a+b)/2:a;
  }

  const METRICS = [
    // 盈利能力
    { key: 'grossMargin', label: '毛利率', group: 'profit', fmt: 'pct', calc: function (d, i, m) { return ratioOf(d.grossProfit[i], d.revenue[i]); }, bands: [0.40, 0.25, 0.15] },
    { key: 'opMargin', label: '营业利润率', group: 'profit', fmt: 'pct', calc: function (d, i, m) { return ratioOf(d.operatingProfit[i], d.revenue[i]); }, bands: [0.18, 0.10, 0.05] },
    { key: 'netMargin', label: '净利率', group: 'profit', fmt: 'pct', calc: function (d, i, m) { return ratioOf(d.netProfit[i], d.revenue[i]); }, bands: [0.15, 0.08, 0.03] },
    { key: 'roe', label: 'ROE', group: 'profit', fmt: 'pct', calc: function (d, i, m) { return ratioOf(d.netProfit[i], avgCur(d, 'equity', i, m)); }, bands: [0.15, 0.10, 0.05] },
    { key: 'roa', label: 'ROA', group: 'profit', fmt: 'pct', calc: function (d, i, m) { return ratioOf(d.netProfit[i], avgCur(d, 'totalAssets', i, m)); }, bands: [0.08, 0.05, 0.02] },
    { key: 'roic', label: 'ROIC', group: 'profit', fmt: 'pct', calc: function (d, i, m) { return roicDetail(m,i).value; }, bands: [0.12, 0.08, 0.04] },

    // 成长
    { key: 'revGrowth', label: '营收增速', group: 'growth', fmt: 'pct', calc: function (d,i,m) { return growthDetail(m,'revenue',i).value; }, bands: [0.20, 0.10, 0] },
    { key: 'npGrowth', label: '净利增速', group: 'growth', fmt: 'pct', calc: function (d,i,m) { return growthDetail(m,'netProfit',i).value; }, bands: [0.20, 0.10, 0] },
    { key: 'taGrowth', label: '总资产增速', group: 'growth', fmt: 'pct', calc: function (d,i,m) { return growthDetail(m,'totalAssets',i).value; }, bands: [0.15, 0.08, 0] },

    // 偿债
    { key: 'debtRatio', label: '资产负债率', group: 'solvency', fmt: 'pct', lower: true, calc: function (d, i, m) { return ratioOf(d.totalLiabilities[i], d.totalAssets[i]); }, bands: [0.40, 0.60, 0.70] },
    { key: 'currentRatio', label: '流动比率', group: 'solvency', fmt: 'x', calc: function (d, i, m) { return ratioOf(d.currentAssets[i], d.currentLiabilities[i]); }, bands: [1.5, 1.2, 1.0] },
    { key: 'quickRatio', label: '速动比率', group: 'solvency', fmt: 'x', calc: function (d, i, m) { const ca = d.currentAssets[i], inv = d.inventory?.[i]; return ratioOf(!Number.isFinite(ca)||!Number.isFinite(inv) ? null : ca - inv, d.currentLiabilities[i]); }, bands: [1.0, 0.8, 0.5] },
    { key: 'intCover', label: '利息保障倍数', group: 'solvency', fmt: 'x', calc: function (d, i, m) { return d.finance[i] > 0 ? ratioOf(d.ebit[i], d.finance[i]) : null; }, bands: [8, 4, 2] },

    // 营运
    { key: 'taTurn', label: '总资产周转率', group: 'efficiency', fmt: 'x', calc: function (d, i, m) { return ratioOf(d.revenue[i], avgCur(d, 'totalAssets', i, m)); }, bands: [0.8, 0.5, 0.3] },
    { key: 'invTurn', label: '存货周转率', group: 'efficiency', fmt: 'x', calc: function (d, i, m) { return ratioOf(d.cost ? d.cost[i] : null, avgCur(d, 'inventory', i, m)); }, bands: [6, 3, 1.5] },
    { key: 'arTurn', label: '应收周转率', group: 'efficiency', fmt: 'x', calc: function (d, i, m) { return ratioOf(d.revenue[i], avgCur(d, 'receivables', i, m)); }, bands: [8, 4, 2] },
    { key: 'ccc', label: '现金转换周期', group: 'efficiency', fmt: 'day', lower: true, calc: function (d, i, m) {
      const invT = ratioOf(d.cost ? d.cost[i] : null, avgCur(d, 'inventory', i, m));
      const arT = ratioOf(d.revenue[i], avgCur(d, 'receivables', i, m));
      const apT = ratioOf(d.cost ? d.cost[i] : null, avgCur(d, 'payables', i, m));
      if (!invT || !arT || !apT) return null;
      return 365 / invT + 365 / arT - 365 / apT;
    }, bands: [60, 100, 150] },

    // 现金流
    { key: 'ocfRatio', label: '经营现金流/净利润', group: 'cash', fmt: 'x', calc: function (d, i, m) { return ratioOf(d.ocf[i], d.netProfit[i]); }, bands: [1.1, 0.85, 0.5] },
    { key: 'fcfMargin', label: '自由现金流/营收', group: 'cash', fmt: 'pct', calc: function (d, i, m) { const o = d.ocf[i], c = d.capex[i]; return (o === null || c === null) ? null : ratioOf(o - c, d.revenue[i]); }, bands: [0.10, 0.05, 0] },
    { key: 'capexIntensity', label: '资本开支/营收', group: 'cash', fmt: 'pct', lower: true, calc: function (d, i, m) { return ratioOf(d.capex[i], d.revenue[i]); }, bands: [0.05, 0.10, 0.18] }
  ];

  const GROUP_LABEL = { profit: '盈利能力', growth: '成长能力', solvency: '偿债能力', efficiency: '营运能力', cash: '现金流质量' };
  const GROUP_WEIGHT = { profit: 0.30, growth: 0.20, solvency: 0.20, efficiency: 0.15, cash: 0.15 };

  function scoreOf(value, metric) {
    if (value === null || value === undefined || !isFinite(value)) return null;
    const b = metric.bands;
    if (metric.lower) {
      if (value <= b[0]) return 4;
      if (value <= b[1]) return 3;
      if (value <= b[2]) return 2;
      return 1;
    }
    if (value >= b[0]) return 4;
    if (value >= b[1]) return 3;
    if (value >= b[2]) return 2;
    return 1;
  }

  function computeRatios(model) {
    const d = Object.fromEntries(Object.keys(model.data).map(k=>[k,model.periods.map((_,i)=>valueAt(model,k,i))]));
    const n = model.periods.length;
    const out = { periods: model.periods, series: {}, latest: {}, details: {}, groups: {}, overall: null, grade: null };
    out.details.roic=model.periods.map((_,i)=>roicDetail(model,i));
    for(const [metric,key] of Object.entries({revGrowth:"revenue",npGrowth:"netProfit",taGrowth:"totalAssets"})) out.details[metric]=model.periods.map((_,i)=>growthDetail(model,key,i));

    METRICS.forEach(function (mt) {
      const vals = [];
      for (let i = 0; i < n; i++) {
        let v = null;
        try { if (actualYear(model,i)) v = mt.calc(d, i, model); } catch (e) { v = null; }
        vals.push(v !== null && isFinite(v) ? v : null);
      }
      out.series[mt.key] = vals;
    });

    const last = baseIndex(model);
    out.latestIndex=last;
    METRICS.forEach(function (mt) {
      out.latest[mt.key] = { value: out.series[mt.key][last] ?? null, score: scoreOf(out.series[mt.key][last], mt), label: mt.key==="roic" && out.details.roic[last]?.coverage==="borrowingsOnly" ? "简化 ROIC（借款代理口径）" : mt.label, fmt: mt.fmt };
    });

    const groups = {};
    Object.keys(GROUP_LABEL).forEach(function (g) {
      const members = METRICS.filter(function (m) { return m.group === g; });
      let sum = 0, cnt = 0;
      members.forEach(function (m) {
        const s = scoreOf(out.series[m.key][last], m);
        if (s !== null) { sum += s; cnt++; }
      });
      groups[g] = {
        label: GROUP_LABEL[g],
        score: cnt ? (sum / cnt) * 25 : null,
        weight: GROUP_WEIGHT[g]
      };
    });

    let total = 0, wsum = 0;
    Object.keys(groups).forEach(function (g) {
      if (groups[g].score !== null) { total += groups[g].score * groups[g].weight; wsum += groups[g].weight; }
    });
    out.overall = wsum ? total / wsum : null;
    out.grade = out.overall === null ? null : out.overall >= 85 ? 'A' : out.overall >= 70 ? 'B' : out.overall >= 55 ? 'C' : 'D';
    out.groups = groups;
    return out;
  }

  /* ================= 杜邦分解 ================= */

  function dupont(model, i) {
    const d = model.data;
    if (i === undefined) i = baseIndex(model);
    if (i<0 || !actualYear(model,i)) return {period:null,netMargin:null,taTurn:null,leverage:null,roe:null,check:null};
    const np = valueAt(model,"netProfit",i), rev = valueAt(model,"revenue",i);
    const ta = avgCur(d, 'totalAssets', i, model), eq = avgCur(d, 'equity', i, model);
    const netMargin = ratioOf(np, rev);
    const taTurn = ratioOf(rev, ta);
    const leverage = ratioOf(ta, eq);
    const roe = ratioOf(np, eq);
    return {
      period: model.periods[i],
      netMargin: netMargin,
      taTurn: taTurn,
      leverage: leverage,
      roe: roe,
      check: (netMargin !== null && taTurn !== null && leverage !== null) ? netMargin * taTurn * leverage : null
    };
  }

  /* ================= 估值 ================= */

  function waccOf(model,a,marketCap,i,debt) {
    const e=marketCap??valueAt(model,'equity',i), d=debt.value;
    const ke=a.rf+a.beta*a.erp, kd=a.kd*(1-a.taxRate);
    if (e===null || e<0 || d===null || e+d<=0 || (marketCap===null && !compatibleCells(model,i,['equity','interestDebt']))) return {wacc:null,ke,kd,we:null,wd:null};
    const we=e/(e+d),wd=d/(e+d);
    return {wacc:ke*we+kd*wd,ke,kd,we,wd};
  }

  // Compatibility for pre-PR5 offline VM/Node scripts that load only data.js + fin.js.
  // Keep this quick-v1-only fallback in lockstep with FinCore (tested against both paths).
  const legacyQuickCore=(()=>{
    const fields=Object.freeze(['growth','ebitMargin','taxRate','daRatio','capexRatio','nwcRatio']);
    const levels=['perShare','equityValue','ev'];
    const finite=Number.isFinite;
    const invalid='unavailable';
    const fail=code=>({ok:false,level:invalid,publicationStatus:invalid,rows:[],diagnostics:[code]});
    const validYear=y=>y && fields.every(k=>finite(y[k])) && y.growth>-1 &&
      y.taxRate>=0 && y.taxRate<=1 && y.daRatio>=0 && y.capexRatio>=0;

    // Keep operation order stable for quick-v1 snapshot replay.
    function project(revenue,years,wacc,g) {
      if (!finite(revenue)||revenue<=0) return fail('REVENUE');
      if (!Array.isArray(years)||years.length<1||years.length>10||Array.from(years).some(y=>!validYear(y))) return fail('INVALID_ASSUMPTION');
      if (!finite(wacc)||wacc<=0||!finite(g)||g<=-1||wacc<=g) return fail('WACC_BOUNDARY');
      let prev=revenue;
      const rows=years.map((a,i)=>{
        const year=i+1, revenue=prev*(1+a.growth), ebit=revenue*a.ebitMargin;
        const nopat=ebit*(1-a.taxRate), da=revenue*a.daRatio, capex=revenue*a.capexRatio;
        const dnwc=(revenue-prev)*a.nwcRatio, fcff=nopat+da-capex-dnwc;
        const pv=fcff*(1/Math.pow(1+wacc,year));
        prev=revenue;
        return {year,revenue,ebit,nopat,da,capex,dnwc,fcff,pv};
      });
      const last=rows[rows.length-1], tv=last.fcff*(1+g)/(wacc-g);
      const pvTv=tv/Math.pow(1+wacc,rows.length),pvFcff=rows.reduce((s,r)=>s+r.pv,0),ev=pvFcff+pvTv;
      if (![tv,pvTv,pvFcff,ev].every(finite)||rows.some(r=>!Object.values(r).every(finite))) return fail('OVERFLOW');
      return {ok:true,rows,tv,pvTv,pvFcff,ev};
    }

    function bridge(ev,netDebt,shares) {
      const equity=netDebt===null?null:ev-netDebt;
      const equityValue=finite(equity)?equity:null;
      const value=equityValue===null||shares===null?null:equityValue/shares;
      const perShare=finite(value)?value:null;
      return {equityValue,perShare,level:perShare!==null?'perShare':equityValue!==null?'equityValue':'ev'};
    }

    function sensitivity(base,g,run) {
      if (!base.ok) return null;
      const shifts=[-.01,-.005,0,.005,.01],waccs=shifts.map(x=>base.wacc+x),gs=shifts.map(x=>g+x);
      const metric=base.level,matrix=waccs.map(w=>gs.map(g=>{
        const r=run(w,g);return r.ok&&finite(r[metric])?r[metric]:null;
      }));
      return matrix.some(r=>r.some(finite))?{waccs,gs,matrix,baseRow:2,baseCol:2,metric,basePeriod:base.basePeriod}:null;
    }

    return Object.freeze({project,bridge,sensitivity});
  })();
  const quickCore=()=>globalThis.FinCore??legacyQuickCore;

  function dcf(model,overrides) {
    const resolved=resolveAssumptions(model,overrides);
    const a=resolved.assumptions, i=resolved.baseIndex;
    const diagnostics=[];
    const fail=(code,reason)=>({...resolved,ok:false,level:'unavailable',reason,diagnostics:[...diagnostics,code]});
    const rev0=valueAt(model,'revenue',i);
    if (i<0) return fail('BASE_PERIOD','缺少唯一的实际年度基准期');
    if (!(rev0>0)) return fail('REVENUE','基准期营业收入缺失或非正');
    const numeric=['horizon','growth','ebitMargin','taxRate','daRatio','capexRatio','nwcRatio','rf','erp','beta','kd','g'];
    if (numeric.some(k=>!Number.isFinite(a[k])) || !Number.isInteger(a.horizon) ||
      a.horizon<1 || a.horizon>10 || a.taxRate<0 || a.taxRate>1 || a.growth<=-1 ||
      a.g<=-1 || a.daRatio<0 || a.capexRatio<0 || a.kd<0)
      return fail('INVALID_ASSUMPTION','存在无效估值假设');
    if (a.wacc!==null && (!Number.isFinite(a.wacc)||a.wacc<=0))
      return fail('INVALID_WACC','手动 WACC 必须为正的有限值');
    const shares=Number.isFinite(a.shares*1e8)&&Number.isFinite(a.shares)&&a.shares>0?a.shares*1e8:null;
    const price=Number.isFinite(a.price)&&a.price>0?a.price:null;
    const marketCap=shares!==null&&price!==null&&Number.isFinite(shares*price)?shares*price:null;
    const debt=debtAt(model,i,a.useBorrowingsProxy===true);
    const cash=valueAt(model,'cash',i);
    if (debt.value===null) diagnostics.push('DEBT_UNKNOWN');
    if (cash===null || cash<0) diagnostics.push('CASH_UNKNOWN');
    if (debt.coverage==='borrowingsOnly') diagnostics.push('BORROWINGS_PROXY');
    const wComputed=waccOf(model,a,marketCap,i,debt);
    const w={...wComputed,wacc:a.wacc??wComputed.wacc};
    if (w.wacc===null) return fail('WACC_UNKNOWN','资本结构不可核验，请明确填写 WACC');
    if (!Number.isFinite(w.wacc)||w.wacc<=0||w.wacc<=a.g) return fail('WACC_BOUNDARY','WACC 必须为正且高于永续增长率');
    const horizon=a.horizon;
    const core=quickCore();
    const projected=core.project(rev0,Array(horizon).fill(a),w.wacc,a.g);
    if (!projected.ok) return fail(projected.diagnostics[0],'预测数值超出有效范围');
    const {rows,tv,pvTv,pvFcff,ev}=projected, nwcBase=nwcOf(model,i);
    const netDebt=debt.value!==null&&cash!==null&&cash>=0&&compatibleCells(model,i,['interestDebt','cash'])?debt.value-cash:null;
    const {equityValue,perShare}=core.bridge(ev,netDebt,shares);
    return {...resolved,ok:true,level:perShare!==null?'perShare':equityValue!==null?'equityValue':'ev',
      diagnostics, debtCoverage:debt.coverage??null,debtValue:debt.value,cashValue:cash,waccSource:a.wacc===null?'derived':'user',
      wacc:w.wacc,ke:w.ke,kd:w.kd,we:w.we,wd:w.wd,horizon,rows,tv,pvTv,pvFcff,ev,netDebt,equityValue,perShare,price,
      upside:perShare!==null&&price!==null?perShare/price-1:null,tvShare:ratioOf(pvTv,ev),marketCap,nwcBase};
  }

  function sensitivity(model,assumptions) {
    const base=dcf(model,assumptions);
    return quickCore().sensitivity(base,base.assumptions.g,(wacc,g)=>dcf(model,{...base.assumptions,wacc,g}));
  }

  // Convert the legacy 亿股 input by decimal shift, not rounding.
  function annualShares(value) {
    if (typeof value!=='string'&&typeof value!=='number') return null;
    // At 2^26 亿股 the spacing of a binary64 Number exceeds one actual share.
    // Only the original decimal string can establish the integer beyond this point.
    if (typeof value==='number'&&(!Number.isFinite(value)||value>=2**26)) return null;
    const m=String(value).trim().match(/^(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d+))?$/i);
    if (!m) return null;
    const fraction=m[2]??m[3]??'', digits=((m[1]??'')+fraction).replace(/^0+/,'');
    const shift=8+Number(m[4]??0)-fraction.length;
    if (!digits||!Number.isSafeInteger(shift)||shift>16||digits.length+shift>16) return null;
    if (shift<0 && (digits.length+shift<=0||/[^0]/.test(digits.slice(shift)))) return null;
    const text=shift<0?digits.slice(0,shift):digits+'0'.repeat(shift);
    const n=Number(text);
    return Number.isSafeInteger(n)&&n>0?n:null;
  }

  const annualFail=code=>({ok:false,level:'unavailable',publicationStatus:'unavailable',rows:[],diagnostics:[code]});
  const annualOwn=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
  // Only own, enumerable data fields from plain JSON records can be overrides.
  const annualRecord=o=>o!==null&&typeof o==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(o))&&
    Reflect.ownKeys(o).every(k=>typeof k==='string'&&(()=>{const d=Object.getOwnPropertyDescriptor(o,k);return d.enumerable&&'value' in d;})());
  const annualTaxValid=v=>Number.isFinite(v)&&v>=0&&v<=1;
  function normalizeAnnualOptions(opts={}) {
    const core=globalThis.FinCore;
    if (!core) return annualFail('ANNUAL_CORE_REQUIRED');
    const keys=core.fields, own=annualOwn;
    const overrides=obj=>annualRecord(obj)&&Object.keys(obj).every(k=>keys.includes(k)&&Number.isFinite(obj[k]));
    if (!annualRecord(opts)||Object.keys(opts).some(k=>!['all','byYear','horizon','wacc','terminalGrowth','capitalTaxRate'].includes(k)))
      return annualFail('INVALID_OPTIONS');
    const all=own(opts,'all')?opts.all:{}, byYear=own(opts,'byYear')?opts.byYear:{};
    if (!overrides(all)||!annualRecord(byYear)) return annualFail('INVALID_OVERRIDE');
    if (own(opts,'horizon')&&(!Number.isInteger(opts.horizon)||opts.horizon<1||opts.horizon>10)) return annualFail('HORIZON');
    for (const key of Object.keys(byYear)) {
      const year=Number(key);
      if (!Number.isInteger(year)||String(year)!==key||year<1||year>(opts.horizon??10)||!overrides(byYear[key]))
        return annualFail('INVALID_YEAR_OVERRIDE');
    }
    if (own(opts,'capitalTaxRate')&&!annualTaxValid(opts.capitalTaxRate)) return annualFail('INVALID_CAPITAL_TAX');
    if (own(opts,'wacc')&&(!Number.isFinite(opts.wacc)||opts.wacc<=0)) return annualFail('INVALID_WACC');
    if (own(opts,'terminalGrowth')&&(!Number.isFinite(opts.terminalGrowth)||opts.terminalGrowth<=-1)) return annualFail('TERMINAL_GROWTH');
    // Detach all mutable draft records before the caller's first await.
    return {ok:true,options:Object.freeze({...opts,all:Object.freeze({...all}),
      byYear:Object.freeze(Object.fromEntries(Object.entries(byYear).map(([k,v])=>[k,Object.freeze({...v})])))})};
  }

  // Record source facts rather than invent dates for the price or share count.
  function annualBasis(model,i,meta,shares,sharesYi,price) {
    const primitive=v=>typeof v==='string'||typeof v==='boolean'||Number.isFinite(v)?v:null;
    const pick=(obj,keys)=>Object.fromEntries(keys.map(k=>[k,primitive(obj?.[k])]));
    const subjects=['revenue','ebit','tax','totalProfit','depreciation','capex','receivables','inventory','payables','equity','interestDebt','cash'];
    const cells=Object.fromEntries(subjects.filter(k=>valueAt(model,k,i)!==null).map(k=>[k,
      pick(model.cellMeta?.[k]?.[i],['kind','coverage','sourceId','scope','currency','originalPeriod'])]));
    const scope=['consolidated','parent'].includes(meta.scope)?meta.scope:'unknown';
    const conflict=Object.values(cells).some(c=>
      (c.scope&&c.scope!=='unknown'&&c.scope!==scope&&scope!=='unknown')||
      (c.currency&&c.currency!=='unknown'&&c.currency!==meta.currency));
    const dateText=typeof meta.endDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(meta.endDate)?meta.endDate:null;
    const dateValue=dateText?new Date(dateText+'T00:00:00Z'):null;
    const date=dateValue&&Number.isFinite(dateValue.getTime())&&dateValue.toISOString().slice(0,10)===dateText?dateText:null;
    return {scope,currency:meta.currency??null,period:String(model.periods[i]),fiscalYear:meta.fiscalYear,
      valuationDate:date??(String(meta.fiscalYear)+'-12-31'),dateAssumed:date===null,
      basisConflict:conflict||!!(meta.endDate&&!date)||!!(date&&Number(date.slice(0,4))!==meta.fiscalYear),
      cells,sources:(model.sources||[]).map(x=>pick(x,['sourceId','reportYear','reportDate','fileName'])),
      price,priceUnit:'元/股',shares,sharesYi:primitive(sharesYi),shareInputUnit:'亿股',shareUnit:'股',
      marketMeta:Object.fromEntries(['price','shares'].map(k=>[k,pick(model.marketMeta?.[k],['sourceId','unit','asOf','observedAt'])]))};
  }

  function annualInput(model,opts={}) {
    const normalized=normalizeAnnualOptions(opts);
    if (!normalized.ok) return normalized;
    opts=normalized.options;
    const keys=globalThis.FinCore.fields, own=annualOwn, {all,byYear}=opts;
    const resolved=resolveAssumptions(model);
    const i=resolved.baseIndex,a=resolved.assumptions;
    if (i<0) return annualFail('BASE_PERIOD');
    const meta=model.periodMeta?.[i]??periodInfo(model.periods[i],model.scope,model.currency);
    if (meta.currency!=='CNY') return annualFail('CURRENCY');
    const horizon=own(opts,'horizon')?opts.horizon:a.horizon;
    if (!Number.isInteger(horizon)||horizon<1||horizon>10) return annualFail('HORIZON');
    if (Object.keys(byYear).some(key=>Number(key)>horizon)) return annualFail('INVALID_YEAR_OVERRIDE');

    const revenue=valueAt(model,'revenue',i),debt=debtAt(model,i,a.useBorrowingsProxy===true),cash=valueAt(model,'cash',i);
    const shares=annualShares(a.shares),price=Number.isFinite(a.price)&&a.price>0?a.price:null;
    const marketCap=shares!==null&&price!==null&&Number.isFinite(shares*price)?shares*price:null;
    const manualWacc=opts.wacc??a.wacc,capitalTaxRate=opts.capitalTaxRate??a.taxRate;
    const capitalTaxUsed=manualWacc===null;
    const warnings=[];
    let wacc=manualWacc,capitalBreakdown=null;
    if (capitalTaxUsed) {
      // Validate the effective inherited capital-cost inputs, not the forecast tax path.
      if (!annualTaxValid(capitalTaxRate)) return annualFail('INVALID_CAPITAL_TAX');
      if (['rf','erp','beta','kd'].some(k=>!Number.isFinite(a[k]))||a.kd<0) return annualFail('INVALID_CAPITAL_COST');
      const w=waccOf(model,{...a,taxRate:capitalTaxRate},marketCap,i,debt);
      if (w.wacc===null) return annualFail('WACC_UNKNOWN');
      wacc=w.wacc;
      capitalBreakdown={ke:w.ke,kdAfterTax:w.kd,equityWeight:w.we,debtWeight:w.wd,
        equitySource:marketCap===null?'bookEquity':'marketCap',equityValue:marketCap??valueAt(model,'equity',i),debtValue:debt.value};
    } else {
      if (!Number.isFinite(wacc)||wacc<=0) return annualFail('INVALID_WACC');
      if (!annualTaxValid(capitalTaxRate)||['rf','erp','beta','kd'].some(k=>!Number.isFinite(a[k]))||a.kd<0)
        warnings.push('UNUSED_CAPITAL_COST_INVALID');
    }
    if (!Number.isFinite(wacc)||wacc<=0) return annualFail('WACC_BOUNDARY');
    if (shares===null&&a.shares!==null&&a.shares!==undefined&&a.shares!==''&&a.shares!==0)
      warnings.push('SHARES_INPUT_UNVERIFIED');
    const netDebt=debt.value!==null&&cash!==null&&cash>=0&&compatibleCells(model,i,['interestDebt','cash'])?debt.value-cash:null;
    const base={fiscalYear:meta.fiscalYear,currency:meta.currency,revenue,wacc,netDebt,
      shares,debtCoverage:debt.coverage??'unknown',proxyConfirmed:a.useBorrowingsProxy===true};
    if (base.debtCoverage!=='reportedTotal'&&base.debtCoverage!=='borrowingsOnly') {base.debtCoverage='unknown';base.netDebt=null;}
    const basis=annualBasis(model,i,meta,shares,a.shares,price);
    if (basis.basisConflict) warnings.push('REPORT_BASIS_CONFLICT');
    if (basis.dateAssumed) warnings.push('ASSUMED_YEAR_END');
    const inputs=['rf','erp','beta','kd','taxRate'];
    basis.capitalCost={used:capitalTaxUsed,source:capitalTaxUsed?'derived':'user',
      taxSource:own(opts,'capitalTaxRate')?'override':(resolved.assumptionMeta.taxRate?.kind??'unknown'),
      inputs:Object.fromEntries(inputs.map(k=>[k,Number.isFinite(k==='taxRate'?capitalTaxRate:a[k])?(k==='taxRate'?capitalTaxRate:a[k]):null])),
      breakdown:capitalBreakdown};
    if ((price!==null&&!basis.marketMeta.price.asOf)||(shares!==null&&!basis.marketMeta.shares.asOf))
      warnings.push('MARKET_DATE_UNVERIFIED');
    const years=Array.from({length:horizon},(_,i)=>Object.fromEntries(keys.map(k=>[k,byYear[i+1]?.[k]??all[k]??a[k]])));
    if (years.some(y=>keys.some(k=>!Number.isFinite(y[k])))) return annualFail('INVALID_ASSUMPTION');
    const terminalGrowth=opts.terminalGrowth??a.g;
    if (!Number.isFinite(terminalGrowth)||terminalGrowth<=-1) return annualFail('TERMINAL_GROWTH');
    return {ok:true,input:{schemaVersion:1,engineVersion:'annual-v1',base,years,terminalGrowth},options:opts,basis,price,warnings,
      assumedYearEnd:basis.dateAssumed,waccSource:capitalTaxUsed?'derived':'user',
      capitalTaxRate:annualTaxValid(capitalTaxRate)?capitalTaxRate:null,capitalTaxUsed};
  }

  function dcfAnnual(model,opts) {
    const prepared=annualInput(model,opts);
    if (!prepared.ok) return prepared;
    return globalThis.FinCore.evaluatePrepared(prepared);
  }

  function annualSensitivity(model,opts) {
    const p=annualInput(model,opts),core=globalThis.FinCore;
    if (!p.ok) return null;
    const input=p.input,base=core.evaluatePrepared(p);
    return core.sensitivity(base,input.terminalGrowth,(wacc,terminalGrowth)=>core.evaluatePrepared(p,
      {...input,base:{...input.base,wacc},terminalGrowth}),true);
  }

  function relative(model,price,shares,allowProxy= model.assumptions?.useBorrowingsProxy===true) {
    const i=baseIndex(model);
    const np=valueAt(model,'netProfit',i),eq=valueAt(model,'equity',i),rev=valueAt(model,'revenue',i);
    const ebit=valueAt(model,'ebit',i),da=valueAt(model,'depreciation',i);
    const ebitda=ebit!==null&&da!==null?ebit+da:null;
    const mc=Number.isFinite(price)&&price>0&&Number.isFinite(shares)&&shares>0?price*shares*1e8:null;
    const debt=debtAt(model,i,allowProxy),cash=valueAt(model,'cash',i);
    const netDebt=debt.value!==null&&cash!==null&&cash>=0&&compatibleCells(model,i,['interestDebt','cash'])?debt.value-cash:null;
    const ev=mc!==null&&netDebt!==null?mc+netDebt:null;
    return {basePeriod:model.periods[i]??null,baseIndex:i,marketCap:mc,netDebt,
      debtCoverage:debt.coverage??null,pe:np>0?ratioOf(mc,np):null,pb:eq>0?ratioOf(mc,eq):null,
      ps:rev>0?ratioOf(mc,rev):null,evEbitda:ebitda>0?ratioOf(ev,ebitda):null,ev,ebitda,np,eq,rev,ebit,da};
  }

  /* ================= 文本分析 ================= */

  function pct(v, d) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return (v * 100).toFixed(d === undefined ? 1 : d) + '%';
  }
  function x(v, d) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return v.toFixed(d === undefined ? 2 : d) + 'x';
  }
  function money(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    const abs = Math.abs(v);
    if (abs >= 1e8) return (v / 1e8).toFixed(2) + ' 亿';
    if (abs >= 1e4) return (v / 1e4).toFixed(1) + ' 万';
    return v.toFixed(0);
  }
  function signed(v) {
    const s = pct(v);
    return v > 0 ? '+' + s : s;
  }

  function trendWord(series, key) {
    const v = (series[key] || []).filter(function (x) { return x !== null; });
    if (v.length < 2) return { dir: 'flat', delta: null, text: '数据不足' };
    const d = v[v.length - 1] - v[0];
    const rel = Math.abs(v[0]) > 1e-9 ? d / Math.abs(v[0]) : 0;
    const dir = rel > 0.02 ? 'up' : rel < -0.02 ? 'down' : 'flat';
    return { dir: dir, delta: rel, text: dir === 'up' ? '上升' : dir === 'down' ? '下降' : '基本持平' };
  }

  function analyze(model) {
    const r = computeRatios(model);
    const n = model.periods.length;
    const i = Math.max(0,baseIndex(model));
    const d = model.data;
    const dp = dupont(model, baseIndex(model));
    const resolved=resolveAssumptions(model).assumptions;
    const rel = relative(model, resolved.price, resolved.shares, resolved.useBorrowingsProxy===true);
    const dcfRes = dcf(model);
    const sens = sensitivity(model);
    const B = window.Bench;
    const profile = profileOf(model, r);
    const cmp = B ? B.compare(model, r, model.industry || profile.primary.key) : null;
    const benchMap = {};
    if (cmp) cmp.rows.forEach(function (row) { benchMap[row.key] = row; });
    const focus = baseIndex(model)<0?[]:focusAnalysis(model, r, profile, benchMap);
    const sec = [];
    if (baseIndex(model)<0) return {model,ratios:r,dupont:dp,relative:rel,dcf:dcfRes,sensitivity:sens,
      profile,focus,bench:cmp,sections:[{title:'期间口径待确认',paras:['缺少唯一的实际年度报表，年度分析与估值暂不可用。原始导入数值仍可查看。']}]};

    const revT = trendWord(r.series, 'revGrowth');
    const npT = trendWord(r.series, 'npGrowth');
    const gmT = trendWord(r.series, 'grossMargin');
    const nmT = trendWord(r.series, 'netMargin');

    /* 1. 规模与成长 */
    const p1 = [];
    p1.push('「' + model.name + '」' + model.periods[0] + '–' + model.periods[i] + ' 期间，营业收入由 ' +
      money(d.revenue[0]) + ' 增至 ' + money(d.revenue[i]) + '，年复合增速 ' +
      cagrText(cagrOf(model,"revenue")) + '；净利润由 ' + money(d.netProfit[0]) + ' 增至 ' + money(d.netProfit[i]) +
      '，年复合增速 ' + cagrText(cagrOf(model,"netProfit")) + '。');
    const lastG = r.series.revGrowth[i], lastN = r.series.npGrowth[i];
    p1.push('最近一期营收同比 ' + (lastG===null ? r.details.revGrowth[i].reason : signed(lastG)) + '，净利同比 ' + (lastN===null ? r.details.npGrowth[i].reason : signed(lastN)) + '，' +
      (lastN !== null && lastG !== null ? (lastN > lastG ? '利润增速快于收入增速，说明规模效应或费用率优化正在释放。' : '利润增速慢于收入增速，增长的质量在下降，需要看费用端哪里在吃利润。') : '增速数据不足，建议补充至少两期数据。'));
    const gSeries = (r.series.revGrowth || []).filter(function (v) { return v !== null; });
    if (gSeries.length >= 2) {
      const pp = (gSeries[gSeries.length - 1] - gSeries[0]) * 100;
      const tail = revT.dir === 'down' ? '，增长动能在边际减弱' : revT.dir === 'up' ? '，增长动能在恢复' : '，整体保持平稳';
      p1.push('营收增速由 ' + pct(gSeries[0]) + ' 变化至 ' + pct(gSeries[gSeries.length - 1]) + '，' +
        (Math.abs(pp) < 0.5 ? '区间内基本持平' : (pp > 0 ? '提升 ' : '回落 ') + Math.abs(pp).toFixed(1) + ' 个百分点') + tail + '。');
    } else if (revT.delta !== null) {
      p1.push('从趋势看，营收增速整体' + (revT.dir === 'down' ? '在放缓' : revT.dir === 'up' ? '在抬升' : '保持稳定') + '。');
    }
    sec.push({ title: '一、规模与成长性', paras: p1 });

    /* 2. 盈利能力 + 杜邦 */
    const p2 = [];
    p2.push('毛利率 ' + pct(r.series.grossMargin[i]) + '（趋势' + gmT.text + '），净利率 ' + pct(r.series.netMargin[i]) +
      '，ROE ' + pct(r.series.roe[i]) + '，ROA ' + pct(r.series.roa[i]) + '。');
    if (dp.roe !== null) {
      p2.push('杜邦分解：ROE = 净利率 ' + pct(dp.netMargin) + ' × 总资产周转率 ' + x(dp.taTurn) + ' × 权益乘数 ' + x(dp.leverage) +
        '。' + driverSentence(dp));
    }
    if (gmT.delta !== null && Math.abs(gmT.delta) > 0.02) {
      p2.push('毛利率' + (gmT.delta > 0 ? '改善' : '承压') + '是本期盈利变化的主线之一：' +
        (gmT.delta > 0 ? '产品结构升级或成本端改善带来的价格弹性正在体现，这部分收益相对可持续。'
          : '成本上涨或价格竞争正在侵蚀毛利，若不能通过提价或降本对冲，净利率会继续被压缩。'));
    }
    if (d.rnd && d.rnd[i] !== null) {
      p2.push('研发费用率 ' + pct(ratioOf(d.rnd[i], d.revenue[i])) + '，' + (ratioOf(d.rnd[i], d.revenue[i]) > 0.05 ? '投入强度较高，短期压利润但支撑中长期竞争力。' : '投入强度偏低，需关注产品迭代节奏。'));
    }
    /* 2. 经营特征画像 */
    const q2 = [];
    const fTxt = function (v, kind) {
      if (v === null || v === undefined || !isFinite(v)) return '—';
      return kind === 'day' ? v.toFixed(0) + ' 天' : kind === 'x' ? x(v) : pct(v);
    };
    if (profile.weak) {
      q2.push('「' + model.name + '」可用的明细科目偏少，暂时无法可靠判断经营类型；下面的结论按通用口径给出，补齐固定资产、存货、应收账款、资本开支等科目后会自动判定。');
    } else {
      q2.push('从资产结构、盈利结构、费用投向和营运效率看，「' + model.name + '」最接近「' + profile.primary.name +
        '」，特征匹配度 ' + profile.confidence + '%' +
        (profile.secondary ? '；其次是「' + profile.secondary.name + '」（' + Math.round(profile.secondary.score * 100) + '%）' : '') + '。');
    }
    if (profile.evidence.length && !profile.weak) {
      q2.push('判定依据：' + profile.evidence.slice(0, 3).map(function (e) {
        return e.label + ' ' + fTxt(e.value, e.fmt) + '（该类型典型 ' + fTxt(e.center, e.fmt) +
          (e.alt !== null && e.alt !== undefined ? '，对照类型 ' + fTxt(e.alt, e.fmt) : '') + '）';
      }).join('；') + '。');
    }
    if (!profile.weak) q2.push(profile.primary.desc);
    if (profile.tags.length) q2.push('特征标签：' + profile.tags.map(function (t) { return t.label; }).join(' · ') + '。');
    if (!profile.reliable && !profile.weak) {
      q2.push('需要说明的是，可用的明细科目有限，类型判定的置信度不高；补齐固定资产、存货、应收、资本开支等科目后，画像会明显更准。');
    }
    sec.push({ title: '二、经营特征画像', paras: q2 });

    /* 3. 重点科目穿透 */
    const q3 = [];
    if (!focus.length) {
      q3.push('明细科目不足，无法做重点科目穿透。建议至少补齐应收、存货、固定资产、资本开支中的两项。');
    } else {
      q3.push('按「' + profile.primary.short + '」的经营特征，真正决定这家公司质地的是 ' + focus.length + ' 个关注点：' +
        focus.map(function (f) { return '「' + f.label + '」'; }).join('、') + '。下面只看这些科目，不做全面复述。');
      focus.forEach(function (item) { q3.push(item.note); });
      const watchItems = focus.filter(function (f) { return f.status === 'risk' || f.status === 'watch'; });
      const goodItems = focus.filter(function (f) { return f.status === 'good'; });
      if (watchItems.length) q3.push('优先核查：' + watchItems.map(function (f) { return f.label + '（' + f.statusText + '）'; }).join('、') + '。');
      if (goodItems.length) q3.push('相对扎实：' + goodItems.map(function (f) { return f.label + '（' + f.statusText + '）'; }).join('、') + '。');
      if (!watchItems.length && !goodItems.length) q3.push('重点科目当前均处于中性区间，没有触发风险阈值。');
    }
    sec.push({ title: '三、重点科目穿透', paras: q3 });

    sec.push({ title: '四、盈利能力与杜邦分解', paras: p2 });

    /* 3. 偿债与资产质量 */
    const p3 = [];
    p3.push('资产负债率 ' + pct(r.series.debtRatio[i]) + '，流动比率 ' + x(r.series.currentRatio[i]) + '，速动比率 ' + x(r.series.quickRatio[i]) + '。');
    const dr = r.series.debtRatio[i];
    if (dr !== null) {
      p3.push(dr < 0.4 ? '资产负债率处于评分规则的较低区间；偿债能力仍需结合现金流、债务期限和融资成本判断。'
        : dr < 0.6 ? '资产负债率处于评分规则的中间区间；不单凭比率判断偿债压力。'
          : dr < 0.7 ? '杠杆偏高，利息负担开始影响利润弹性，需要关注再融资环境。'
            : '杠杆显著偏高，一旦经营现金流波动，偿债风险会快速上升。');
    }
    if (r.series.intCover[i] !== null) p3.push('利息保障倍数 ' + x(r.series.intCover[i]) + '，' + (r.series.intCover[i] > 5 ? 'EBIT 对利息的覆盖充分。' : '覆盖倍数偏低，利润对利率变化敏感。'));
    if (r.series.ccc[i] !== null) p3.push('现金转换周期 ' + r.series.ccc[i].toFixed(0) + ' 天（存货周转 ' + x(r.series.invTurn[i]) + '、应收周转 ' + x(r.series.arTurn[i]) + '），' + (r.series.ccc[i] > 120 ? '营运资金占用较重，是现金流的主要拖累项。' : '营运资金效率尚可。'));
    sec.push({ title: '五、偿债能力与资产质量', paras: p3 });

    /* 4. 现金流质量 */
    const p4 = [];
    const ocfLast = valueAt(model,'ocf',i);
    const capexLast = valueAt(model,'capex',i);
    const fcfLast = (ocfLast !== null && capexLast !== null) ? ocfLast - capexLast : null;
    const ocfN = r.series.ocfRatio[i];
    p4.push('经营现金流 ' + money(ocfLast) + '，为净利润的 ' + x(ocfN) + '；自由现金流 ' +
      money(fcfLast) + '，占营收 ' + pct(r.series.fcfMargin[i]) + '。');
    if (ocfN !== null) {
      p4.push(ocfN >= 1 ? '利润的现金含量健康，赚到的是"真钱"，这为分红和再投资提供了基础。'
        : ocfN >= 0.7 ? '现金转化略低于 1，主要来自营运资金占用，属于成长期常见现象，但要盯住应收和存货。'
          : '利润的现金含量偏低，存在"纸面利润"风险，需要核查应收账款账龄和收入确认政策。');
    }
    sec.push({ title: '六、现金流质量', paras: p4 });

    /* 7. 行业对比 */
    const q7 = [];
    if (cmp) {
      B.narrate(cmp).forEach(function (t) { q7.push(t); });
      const weak = cmp.rows.filter(function (row) {
        return row.dir !== 'neutral' && row.percentile !== null && row.percentile < 35;
      }).sort(function (a, b) { return a.percentile - b.percentile; }).slice(0, 2);
      if (cmp.overall !== null && cmp.judgedCount >= 5) {
        const best = cmp.rows.filter(function (r) { return r.dir !== 'neutral' && r.percentile !== null; })
          .sort(function (x, y) { return y.percentile - x.percentile; })[0];
        const topLabel = best ? best.label : '核心指标';
        q7.push(cmp.overall >= 68
          ? '定位判断：处于' + cmp.rankWord + '，具备享受估值溢价的基础，但前提是优势科目能持续——重点看' + topLabel + '能否稳住。'
          : cmp.overall >= 45
            ? '定位判断：处于' + cmp.rankWord + '，没有明显护城河，估值应以行业中位为锚；要向上突破，先修复' + (weak.length ? weak[0].label : '短板指标') + '。'
            : '定位判断：处于' + cmp.rankWord + '，经营质量落后于行业，先解决' + (weak.length ? weak[0].label : '盈利与周转') + '的问题，再谈估值修复。');
      }
    } else {
      q7.push('未接入行业基准库，无法做横向对比。');
    }
    sec.push({ title: '七、行业对比', paras: q7 });

    /* 5. 估值 */
    const p5 = [];
    if (rel.marketCap) {
      p5.push('按股价 ' + model.assumptions.price + ' 元、总股本 ' + model.assumptions.shares + ' 亿股计算，市值 ' + money(rel.marketCap) +
        '，对应 PE ' + x(rel.pe) + '、PB ' + x(rel.pb) + '、PS ' + x(rel.ps) + '、EV/EBITDA ' + x(rel.evEbitda) + '。');
    }
    if (dcfRes.ok) {
      p5.push('DCF 基准期 '+dcfRes.basePeriod+'，'+(dcfRes.debtCoverage==='borrowingsOnly'?'采用已确认借款代理口径，':'')+(dcfRes.level==='ev'?'净债务未知，仅展示 EV。':'')+'假设未来 ' + dcfRes.horizon + ' 年营收增速 ' + pct(dcfRes.assumptions.growth) + '、EBIT 利润率 ' +
        pct(dcfRes.assumptions.ebitMargin) + '、WACC ' + pct(dcfRes.wacc) + '、永续增速 ' + pct(dcfRes.assumptions.g) +
        '，企业价值 ' + money(dcfRes.ev) + '，股权价值 ' + money(dcfRes.equityValue) +
        (dcfRes.perShare!==null ? '，每股价值 ' + dcfRes.perShare.toFixed(2) + ' 元' : '') + '。');
      if (dcfRes.upside !== null) {
        p5.push('相对现价 ' + dcfRes.price + ' 元，' + (dcfRes.upside > 0.1 ? '存在 ' + pct(dcfRes.upside) + ' 的上行空间，估值具备安全边际。'
          : dcfRes.upside < -0.1 ? '现价高出内在价值 ' + pct(-dcfRes.upside) + '，市场已计入较乐观的预期，安全边际不足。'
            : '与内在价值基本吻合（偏离 ' + pct(dcfRes.upside) + '），定价相对合理。'));
      }
      if (dcfRes.tvShare !== null && dcfRes.tvShare > 0.7) {
        p5.push('需要注意：终值占企业价值的 ' + pct(dcfRes.tvShare) + '，估值结果对永续假设高度敏感，建议结合敏感性表交叉验证。');
      }
    } else if (dcfRes.reason) {
      p5.push('DCF 未能完成：' + dcfRes.reason);
    }
    sec.push({ title: '八、估值判断', paras: p5 });

    /* 6. 结论与关注点 */
    const p6 = [];
    p6.push('综合评分 ' + (r.overall === null ? '—' : r.overall.toFixed(0)) + ' 分（' + gradeWord(r.grade) + '）：' +
      Object.keys(r.groups).map(function (g) {
        return r.groups[g].label + ' ' + (r.groups[g].score === null ? '—' : r.groups[g].score.toFixed(0));
      }).join('，') + '。');
    p6.push('企业类型判定为「' + profile.primary.name + '」（匹配度 ' + profile.confidence + '%），' +
      (cmp ? '与行业中位相比整体处于' + cmp.rankWord + '。' : '未做行业对比。'));
    const concerns = [];
    if (dr !== null && dr > 0.6) concerns.push('资产负债率偏高（' + pct(dr) + '）');
    if (ocfN !== null && ocfN < 0.8) concerns.push('经营现金流对利润的覆盖不足（' + x(ocfN) + '）');
    if (r.series.revGrowth[i] !== null && r.series.revGrowth[i] < 0.05) concerns.push('营收增速降至 ' + pct(r.series.revGrowth[i]));
    if (r.series.grossMargin[i] !== null && gmT.dir === 'down') concerns.push('毛利率处于下行通道');
    if (r.series.ccc[i] !== null && r.series.ccc[i] > 120) concerns.push('现金转换周期偏长（' + r.series.ccc[i].toFixed(0) + ' 天）');
    if (dcfRes.ok && dcfRes.tvShare > 0.7) concerns.push('估值高度依赖永续假设');
    p6.push(concerns.length ? '需要重点跟踪：' + concerns.join('；') + '。' : '主要指标未触发风险阈值，可维持当前跟踪节奏。');
    const strengths = [];
    if (r.series.roe[i] !== null && r.series.roe[i] > 0.15) strengths.push('ROE 维持在 ' + pct(r.series.roe[i]) + ' 的较高水平');
    if (gmT.dir === 'up') strengths.push('毛利率处于改善通道');
    if (ocfN !== null && ocfN >= 1) strengths.push('现金流质量扎实');
    if (r.series.revGrowth[i] !== null && r.series.revGrowth[i] > 0.15) strengths.push('收入保持双位数增长');
    if (strengths.length) p6.push('核心优势：' + strengths.join('；') + '。');
    sec.push({ title: '九、结论与关注点', paras: p6 });

    return {
      model: model, ratios: r, dupont: dp, relative: rel, dcf: dcfRes, sensitivity: sens,
      profile: profile, focus: focus, bench: cmp, sections: sec
    };
  }

  function driverSentence(dp) {
    const parts = [
      { name: '净利率', v: dp.netMargin, w: '盈利质量' },
      { name: '总资产周转率', v: dp.taTurn, w: '运营效率' },
      { name: '权益乘数', v: dp.leverage, w: '财务杠杆' }
    ];
    if (dp.leverage > 2.5) return 'ROE 主要由权益乘数（' + x(dp.leverage) + '）驱动，属于"借杠杆赚收益"的模式，可持续性取决于负债成本。';
    if (dp.taTurn !== null && dp.taTurn < 0.5) return 'ROE 更依赖净利率而非周转，资产偏重、周转偏慢，提升空间在运营效率上。';
    if (dp.netMargin !== null && dp.netMargin > 0.15) return 'ROE 主要由高净利率支撑，属于产品力/定价权驱动的优质盈利结构。';
    return '三项驱动相对均衡，ROE 结构没有明显短板。';
  }

  function gradeWord(g) {
    return { A: '优秀', B: '良好', C: '一般', D: '偏弱' }[g] || '未评级';
  }

  /* ================= 企业特征画像 =================
   *
   * 思路：先用资产结构、盈利结构、费用投向、营运效率、资本开支五组特征
   * 刻画企业，再与各「经营类型」的典型分布做高斯匹配，取最接近的两类。
   * 匹配度不是概率，而是「特征吻合程度」，用于说明判断依据。
   */

  const FEATURE_META = {
    grossMargin: { label: '毛利率', fmt: 'pct' },
    netMargin: { label: '净利率', fmt: 'pct' },
    roe: { label: 'ROE', fmt: 'pct' },
    revGrowth: { label: '营收复合增速', fmt: 'pct' },
    fixedAssetRatio: { label: '固定资产占比', fmt: 'pct' },
    capexIntensity: { label: '资本开支率', fmt: 'pct' },
    rndIntensity: { label: '研发费用率', fmt: 'pct' },
    sellingIntensity: { label: '销售费用率', fmt: 'pct' },
    invDays: { label: '存货周转天数', fmt: 'day' },
    arDays: { label: '应收周转天数', fmt: 'day' },
    apDays: { label: '应付周转天数', fmt: 'day' },
    assetTurn: { label: '总资产周转率', fmt: 'x' },
    debtRatio: { label: '资产负债率', fmt: 'pct' },
    currentRatio: { label: '流动比率', fmt: 'x' },
    ocfToNp: { label: '经营现金流/净利润', fmt: 'x' },
    revVol: { label: '收入波动率', fmt: 'pct' }
  };

  const ARCHETYPES = [
    {
      key: 'hardware',
      name: '智能硬件与电子制造',
      short: '硬件制造',
      desc: '规模制造与供应链效率驱动，毛利中等、周转较快。经营杠杆来自产能利用率、客户集中度和料本波动，重点盯应收、存货与产能投放节奏。',
      weights: { grossMargin: 3, fixedAssetRatio: 2, capexIntensity: 2, rndIntensity: 1.5, invDays: 2, assetTurn: 2, sellingIntensity: 1.5 },
      expect: { grossMargin: [0.28, 0.09], fixedAssetRatio: [0.26, 0.10], capexIntensity: [0.06, 0.03], rndIntensity: [0.05, 0.025], invDays: [75, 30], assetTurn: [1.2, 0.45], sellingIntensity: [0.05, 0.03] },
      focus: ['receivables', 'inventory', 'grossProfit', 'capex', 'rnd']
    },
    {
      key: 'heavy',
      name: '重资产流程制造',
      short: '重资产制造',
      desc: '固定资产重、周期性强，利润弹性主要来自产能周期与产品价差。成本曲线位置和开工率决定生死，资本开支节奏比收入增速更值得关注。',
      weights: { grossMargin: 2.5, fixedAssetRatio: 3, capexIntensity: 2.5, rndIntensity: 1, invDays: 1.5, assetTurn: 2, debtRatio: 1.5 },
      expect: { grossMargin: [0.17, 0.07], fixedAssetRatio: [0.50, 0.12], capexIntensity: [0.12, 0.05], rndIntensity: [0.02, 0.012], invDays: [95, 35], assetTurn: [0.6, 0.2], debtRatio: [0.58, 0.10] },
      focus: ['fixedAssets', 'capex', 'inventory', 'interestDebt', 'grossProfit']
    },
    {
      key: 'consumer',
      name: '品牌消费',
      short: '品牌消费',
      desc: '高毛利、高销售投入，增长靠品牌力与渠道效率。费用投放的边际产出比收入增速更重要，要看销售费用率是否在换增长。',
      weights: { grossMargin: 3, sellingIntensity: 3, rndIntensity: 1.5, fixedAssetRatio: 1.5, invDays: 1.5, assetTurn: 1.5, debtRatio: 1 },
      expect: { grossMargin: [0.50, 0.10], sellingIntensity: [0.20, 0.07], rndIntensity: [0.025, 0.015], fixedAssetRatio: [0.25, 0.12], invDays: [80, 35], assetTurn: [0.9, 0.3], debtRatio: [0.36, 0.12] },
      focus: ['selling', 'grossProfit', 'inventory', 'receivables', 'ocf']
    },
    {
      key: 'retail',
      name: '商贸零售与流通',
      short: '零售流通',
      desc: '薄利多销，靠周转和账期赚钱。核心是存货周转、坪效人效，以及对上游的资金占用能力，净利率的一点波动会被高周转放大。',
      weights: { grossMargin: 3, assetTurn: 3, invDays: 2.5, arDays: 2, fixedAssetRatio: 1, debtRatio: 1 },
      expect: { grossMargin: [0.16, 0.05], assetTurn: [2.2, 0.7], invDays: [45, 20], arDays: [10, 8], fixedAssetRatio: [0.18, 0.09], debtRatio: [0.62, 0.09] },
      focus: ['inventory', 'payables', 'grossProfit', 'selling', 'cash']
    },
    {
      key: 'software',
      name: '软件与信息服务',
      short: '软件服务',
      desc: '高毛利、轻资产、重研发，早期利润被研发和获客吃掉。要看收入结构与续费质量，以及利润到现金的转化效率。',
      weights: { grossMargin: 3, rndIntensity: 3, capexIntensity: 2.5, invDays: 2, fixedAssetRatio: 1.5, assetTurn: 1.5, arDays: 1 },
      expect: { grossMargin: [0.63, 0.10], rndIntensity: [0.13, 0.05], capexIntensity: [0.025, 0.015], invDays: [15, 10], fixedAssetRatio: [0.15, 0.10], assetTurn: [0.65, 0.22], arDays: [90, 30] },
      focus: ['rnd', 'receivables', 'grossProfit', 'ocf', 'selling']
    },
    {
      key: 'project',
      name: '工程与项目交付',
      short: '项目工程',
      desc: '项目制、长周期、重垫资。应收账款和经营现金流是命门，收入确认节奏容易掩盖真实回款质量，杠杆与业主结构决定风险。',
      weights: { arDays: 3.5, grossMargin: 2, debtRatio: 2, assetTurn: 1.5, invDays: 1, ocfToNp: 2 },
      expect: { arDays: [140, 45], grossMargin: [0.14, 0.05], debtRatio: [0.65, 0.08], assetTurn: [0.65, 0.2], invDays: [60, 35], ocfToNp: [0.7, 0.35] },
      focus: ['receivables', 'cash', 'interestDebt', 'grossProfit', 'payables']
    },
    {
      key: 'pharma',
      name: '医药与研发驱动',
      short: '医药研发',
      desc: '极高毛利、高研发高销售，管线与专利决定长期价值。要区分研发投入与研发资本化，也要看销售费用是否在买准入而非买增长。',
      weights: { grossMargin: 3, sellingIntensity: 2.5, rndIntensity: 2.5, capexIntensity: 1, invDays: 1, arDays: 1 },
      expect: { grossMargin: [0.68, 0.10], sellingIntensity: [0.22, 0.08], rndIntensity: [0.09, 0.04], capexIntensity: [0.06, 0.025], invDays: [95, 30], arDays: [85, 30] },
      focus: ['rnd', 'selling', 'receivables', 'grossProfit', 'ocf']
    },
    {
      key: 'utility',
      name: '公用事业与基础设施',
      short: '公用事业',
      desc: '重资产、高杠杆、现金流稳定，回报率被监管与资金成本框住。资本开支周期和债务成本是估值的核心变量，短期利润弹性有限。',
      weights: { fixedAssetRatio: 3, debtRatio: 2, assetTurn: 3, revGrowth: 1.5, capexIntensity: 2, grossMargin: 1 },
      expect: { fixedAssetRatio: [0.65, 0.12], debtRatio: [0.58, 0.08], assetTurn: [0.30, 0.10], revGrowth: [0.05, 0.04], capexIntensity: [0.20, 0.08], grossMargin: [0.32, 0.08] },
      focus: ['fixedAssets', 'capex', 'interestDebt', 'cash', 'ocf']
    },
    {
      key: 'assetLight',
      name: '轻资产服务',
      short: '轻资产服务',
      desc: '固定资产少、人力密集，扩张不完全依赖资本开支。看人均产出、回款速度和并购整合能力，规模效应体现在费用率而非毛利率。',
      weights: { fixedAssetRatio: 2.5, grossMargin: 2, capexIntensity: 1.5, assetTurn: 2.5, invDays: 1.5, arDays: 1, sellingIntensity: 1 },
      expect: { fixedAssetRatio: [0.15, 0.08], grossMargin: [0.40, 0.12], capexIntensity: [0.03, 0.02], assetTurn: [1.6, 0.6], invDays: [10, 8], arDays: [60, 25], sellingIntensity: [0.08, 0.05] },
      focus: ['receivables', 'grossProfit', 'cash', 'ocf', 'selling']
    }
  ];

  function stdevOf(arr) {
    const v = (arr || []).filter(function (x) { return x !== null && isFinite(x); });
    if (v.length < 2) return null;
    const mean = v.reduce(function (a, b) { return a + b; }, 0) / v.length;
    const varsum = v.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / (v.length - 1);
    return Math.sqrt(varsum);
  }

  function featureVector(model, ratios) {
    const d = model.data;
    const n = model.periods.length;
    const i = Math.max(0,baseIndex(model));
    const rv = d.revenue ? d.revenue[i] : null;
    const invT = ratios.series.invTurn[i];
    const arT = ratios.series.arTurn[i];
    const apT = ratioOf(d.cost ? d.cost[i] : null, avgCur(d, 'payables', i, model));
    const f = {
      grossMargin: ratios.series.grossMargin[i],
      netMargin: ratios.series.netMargin[i],
      roe: ratios.series.roe[i],
      revGrowth: cagrOf(model,"revenue").value,
      fixedAssetRatio: ratioOf(d.fixedAssets ? d.fixedAssets[i] : null, d.totalAssets ? d.totalAssets[i] : null),
      capexIntensity: ratioOf(d.capex ? d.capex[i] : null, rv),
      rndIntensity: ratioOf(d.rnd ? d.rnd[i] : null, rv),
      sellingIntensity: ratioOf(d.selling ? d.selling[i] : null, rv),
      invDays: invT ? 365 / invT : null,
      arDays: arT ? 365 / arT : null,
      apDays: apT ? 365 / apT : null,
      assetTurn: ratios.series.taTurn[i],
      debtRatio: ratios.series.debtRatio[i],
      currentRatio: ratios.series.currentRatio[i],
      ocfToNp: ratios.series.ocfRatio[i],
      revVol: stdevOf(ratios.series.revGrowth)
    };
    Object.keys(f).forEach(function (k) {
      if (baseIndex(model)<0 || !Number.isFinite(f[k])) f[k] = null;
    });
    return f;
  }

  function scoreArchetype(a, f) {
    let sum = 0, wsum = 0, totalW = 0;
    const matched = [];
    Object.keys(a.expect).forEach(function (k) {
      const w = a.weights[k] || 1;
      totalW += w;
      const v = f[k];
      if (v === null || v === undefined || !isFinite(v)) return;
      const c = a.expect[k][0], sg = a.expect[k][1];
      const z = (v - c) / sg;
      const s = Math.exp(-0.5 * z * z);
      sum += s * w;
      wsum += w;
      matched.push({ key: k, value: v, center: c, sigma: sg, score: s, weight: w });
    });
    const cover = totalW ? wsum / totalW : 0;
    return { score: wsum ? (sum / wsum) * (0.75 + 0.25 * cover) : 0, cover: cover, matched: matched };
  }

  function tagsOf(f) {
    const tags = [];
    if (f.grossMargin !== null) {
      tags.push(f.grossMargin >= 0.5 ? { label: '高毛利', tone: 'good' }
        : f.grossMargin >= 0.25 ? { label: '中等毛利', tone: 'neutral' }
          : { label: '低毛利', tone: 'warn' });
    }
    if (f.fixedAssetRatio !== null) {
      tags.push(f.fixedAssetRatio >= 0.42 ? { label: '重资产', tone: 'neutral' }
        : f.fixedAssetRatio >= 0.2 ? { label: '资产中等' } : { label: '轻资产', tone: 'good' });
    }
    if (f.debtRatio !== null) {
      tags.push(f.debtRatio >= 0.6 ? { label: '高杠杆', tone: 'warn' }
        : f.debtRatio >= 0.4 ? { label: '杠杆适中' } : { label: '低杠杆', tone: 'good' });
    }
    if (f.assetTurn !== null) {
      tags.push(f.assetTurn >= 1.5 ? { label: '高周转', tone: 'good' }
        : f.assetTurn >= 0.6 ? { label: '周转中等' } : { label: '慢周转', tone: 'warn' });
    }
    if (f.revGrowth !== null) {
      tags.push(f.revGrowth >= 0.2 ? { label: '高增长', tone: 'good' }
        : f.revGrowth >= 0.05 ? { label: '稳健增长' }
          : f.revGrowth >= 0 ? { label: '增长停滞', tone: 'warn' } : { label: '收入收缩', tone: 'bad' });
    }
    if (f.ocfToNp !== null) {
      tags.push(f.ocfToNp >= 1.05 ? { label: '现金充沛', tone: 'good' }
        : f.ocfToNp >= 0.7 ? { label: '现金正常' } : { label: '现金偏弱', tone: 'warn' });
    }
    if (f.rndIntensity !== null && f.rndIntensity >= 0.08) tags.push({ label: '研发驱动', tone: 'brand' });
    else if (f.sellingIntensity !== null && f.sellingIntensity >= 0.15) tags.push({ label: '销售驱动', tone: 'brand' });
    else if (f.capexIntensity !== null && f.capexIntensity >= 0.10) tags.push({ label: '资本驱动', tone: 'brand' });
    return tags;
  }

  function profileOf(model, ratios) {
    const f = featureVector(model, ratios);
    const scored = ARCHETYPES.map(function (a) {
      const s = scoreArchetype(a, f);
      return { key: a.key, name: a.name, short: a.short, desc: a.desc, focus: a.focus, score: s.score, cover: s.cover, matched: s.matched };
    }).sort(function (a, b) { return b.score - a.score; });

    const primary = scored[0];
    let secondary = scored[1] || null;
    if (secondary && secondary.score < 0.28) secondary = null;
    if (secondary && secondary.score < primary.score * 0.62) secondary = null;

    // 判别依据：与次优类型差异最大的特征
    const evidence = [];
    if (secondary) {
      const altMap = {};
      const altArch = ARCHETYPES.filter(function (a) { return a.key === secondary.key; })[0];
      Object.keys(altArch.expect).forEach(function (k) { altMap[k] = altArch.expect[k]; });
      primary.matched.forEach(function (m) {
        if (!altMap[m.key]) return;
        const d1 = Math.abs(m.value - m.center) / m.sigma;
        const d2 = Math.abs(m.value - altMap[m.key][0]) / altMap[m.key][1];
        const support = (d2 - d1) * m.weight;
        evidence.push({ key: m.key, label: (FEATURE_META[m.key] || {}).label || m.key, value: m.value, fmt: (FEATURE_META[m.key] || {}).fmt, center: m.center, alt: altMap[m.key][0], support: support });
      });
      evidence.sort(function (a, b) { return b.support - a.support; });
    } else {
      primary.matched.slice().sort(function (a, b) { return b.score * b.weight - a.score * a.weight; })
        .forEach(function (m) {
          evidence.push({ key: m.key, label: (FEATURE_META[m.key] || {}).label || m.key, value: m.value, fmt: (FEATURE_META[m.key] || {}).fmt, center: m.center, alt: null, support: m.score * m.weight });
        });
    }

    const conf = Math.round(primary.score * 100);
    const reliable = primary.cover >= 0.55 && conf >= 45;
    return {
      features: f,
      list: scored,
      primary: primary,
      secondary: secondary,
      confidence: conf,
      tags: tagsOf(f),
      evidence: evidence.slice(0, 5),
      reliable: reliable,
      weak: conf < 38 || primary.cover < 0.4
    };
  }

  /* ================= 重点科目穿透 ================= */

  function lastOf(arr, pred) {
    let out = null;
    for (let i = 0; i < arr.length; i++) if (pred(arr[i])) out = arr[i];
    return out;
  }

  function firstValidOf(arr) {
    for (let i = 0; i < arr.length; i++) if (arr[i] !== null && isFinite(arr[i])) return arr[i];
    return null;
  }

  function growthOf(model,key,i) { return growthDetail(model,key,i).value; }

  function ppText(v) {
    if (v === null || !isFinite(v)) return '—';
    const p = v * 100;
    return (p >= 0 ? '+' : '') + p.toFixed(1) + 'pp';
  }

  const FOCUS_DEFS = {
    grossProfit: {
      label: '毛利与成本结构',
      build: function (m, r, f, b) {
        const d = m.data, i = Math.max(0,baseIndex(m));
        const gm = r.series.grossMargin[i];
        const gm0 = firstValidOf(r.series.grossMargin);
        const costRate = ratioOf(d.cost ? d.cost[i] : null, d.revenue[i]);
        const delta = (gm !== null && gm0 !== null) ? gm - gm0 : null;
        const bm = b && b.grossMargin ? b.grossMargin : null;
        let status = 'ok', stText = '结构稳定';
        if (gm === null) { status = 'na'; stText = '数据不足'; }
        else if (delta !== null && delta < -0.02) { status = 'watch'; stText = '毛利承压'; }
        else if (bm && bm.percentile !== null && bm.percentile >= 70) { status = 'good'; stText = '优于行业'; }
        const note = gm === null ? '缺少成本科目，无法计算毛利率。'
          : '毛利率 ' + pct(gm) + '、成本率 ' + pct(costRate) + '，较首期 ' + ppText(delta) + '。' +
          (delta !== null && delta > 0.02 ? '毛利结构在改善，产品升级或成本下行的收益正在体现，这部分相对可持续。'
            : delta !== null && delta < -0.02 ? '毛利被成本或价格竞争侵蚀，若费用率不能同步下降，净利率会继续被压缩。'
              : '毛利结构基本稳定，利润变化更多要看费用与规模效应。');
        return {
          status: status, statusText: stText, note: note,
          headline: pct(gm), headlineLabel: '毛利率',
          extras: [
            { label: '成本率', value: pct(costRate) },
            { label: '较首期', value: ppText(delta) },
            { label: '行业中位', value: bm ? pct(bm.median) : '—' }
          ]
        };
      }
    },
    selling: {
      label: '销售费用',
      build: function (m, r, f, b) {
        const d = m.data, i = Math.max(0,baseIndex(m));
        if (!d.selling || d.selling[i] === null) return null;
        const si = ratioOf(d.selling[i], d.revenue[i]);
        const g = growthOf(m,'selling',i), rg = growthOf(m,'revenue',i);
        const bm = b && b.sellingIntensity ? b.sellingIntensity : null;
        let status = 'ok', stText = '投放平稳';
        if (g !== null && rg !== null && g > rg + 0.12) { status = 'watch'; stText = '投放快于收入'; }
        if (si !== null && si > 0.3 && rg !== null && rg < 0.08) { status = 'risk'; stText = '高投放低增长'; }
        else if (bm && bm.percentile !== null && bm.percentile <= 25 && rg !== null && rg > 0.1) { status = 'good'; stText = '低投入高增长'; }
        const note = '销售费用 ' + money(d.selling[i]) + '，费用率 ' + pct(si) + '（同比 ' + signed(g) + '，收入 ' + signed(rg) + '）。' +
          (g !== null && rg !== null && g > rg + 0.12
            ? '费用增速明显快于收入，获客或渠道成本在上升；若下一期收入不能跟上，利润会被继续摊薄。'
            : g !== null && rg !== null && g < rg - 0.05
              ? '费用增速低于收入，规模效应在释放，这是利润弹性的主要来源。'
              : '费用投放与收入增长基本同步，边际效率没有明显变化。');
        return {
          status: status, statusText: stText, note: note,
          headline: pct(si), headlineLabel: '销售费用率',
          extras: [
            { label: '费用增速', value: signed(g) },
            { label: '收入增速', value: signed(rg) },
            { label: '行业中位', value: bm ? pct(bm.median) : '—' }
          ]
        };
      }
    },
    rnd: {
      label: '研发投入',
      build: function (m, r, f, b) {
        const d = m.data, i = Math.max(0,baseIndex(m));
        if (!d.rnd || d.rnd[i] === null) return null;
        const ri = ratioOf(d.rnd[i], d.revenue[i]);
        const g = growthOf(m,'rnd',i), rg = growthOf(m,'revenue',i);
        const bm = b && b.rndIntensity ? b.rndIntensity : null;
        let status = 'ok', stText = '投入稳定';
        if (ri !== null && ri >= 0.08) { status = 'good'; stText = '高强度投入'; }
        if (g !== null && g < -0.1 && rg !== null && rg > 0.05) { status = 'watch'; stText = '投入收缩'; }
        const note = '研发费用 ' + money(d.rnd[i]) + '，研发费用率 ' + pct(ri) + '（同比 ' + signed(g) + '）。' +
          (ri !== null && ri >= 0.08 ? '投入强度处于高位，短期压制利润，但决定中期产品迭代能力。'
            : g !== null && g < -0.1 && rg !== null && rg > 0.05 ? '收入仍在增长而研发在收缩，需要确认是效率提升还是砍项目保利润。'
              : '投入强度不高，更像是跟随型而非引领型技术策略。');
        return {
          status: status, statusText: stText, note: note,
          headline: pct(ri), headlineLabel: '研发费用率',
          extras: [
            { label: '研发投入', value: money(d.rnd[i]) },
            { label: '研发增速', value: signed(g) },
            { label: '行业中位', value: bm ? pct(bm.median) : '—' }
          ]
        };
      }
    },
    receivables: {
      label: '应收账款',
      build: function (m, r, f, b) {
        const d = m.data, i = Math.max(0,baseIndex(m));
        if (!d.receivables || d.receivables[i] === null) return null;
        const arDays = f.arDays;
        const g = growthOf(m,'receivables',i), rg = growthOf(m,'revenue',i);
        const share = ratioOf(d.receivables[i], d.totalAssets[i]);
        const bm = b && b.arDays ? b.arDays : null;
        let status = 'good', stText = '回款正常';
        if (arDays !== null && arDays > 180) { status = 'risk'; stText = '回款偏慢'; }
        else if (arDays !== null && arDays > 110) { status = 'watch'; stText = '回款偏慢'; }
        if (g !== null && rg !== null && g > rg + 0.15) { status = status === 'risk' ? 'risk' : 'watch'; stText = '应收快于收入'; }
        const note = '应收账款 ' + money(d.receivables[i]) + '，占总资产 ' + pct(share) + '，周转 ' + (arDays === null ? '—' : arDays.toFixed(0) + ' 天') +
          (bm ? '（行业中位 ' + bm.median.toFixed(0) + ' 天）' : '') + '；本期同比 ' + signed(g) + '，收入 ' + signed(rg) + '。' +
          (g !== null && rg !== null && g > rg + 0.15
            ? '应收增速明显快于收入，说明增长有一部分是靠放宽信用政策换来的，需要核查账龄结构和集中度。'
            : arDays !== null && arDays > 110 ? '回款周期偏长，营运资金被大量占用，是现金流的主要拖累。'
              : '回款节奏与收入增长匹配，没有明显的放宽信用迹象。');
        return {
          status: status, statusText: stText, note: note,
          headline: arDays === null ? money(d.receivables[i]) : arDays.toFixed(0) + ' 天',
          headlineLabel: '应收周转',
          extras: [
            { label: '余额', value: money(d.receivables[i]) },
            { label: '占总资产', value: pct(share) },
            { label: '同比', value: signed(g) }
          ]
        };
      }
    },
    inventory: {
      label: '存货',
      build: function (m, r, f, b) {
        const d = m.data, i = Math.max(0,baseIndex(m));
        if (!d.inventory || d.inventory[i] === null) return null;
        const invDays = f.invDays;
        const g = growthOf(m,'inventory',i);
        const costG = growthOf(m,'cost',i);
        const share = ratioOf(d.inventory[i], d.totalAssets[i]);
        const bm = b && b.invDays ? b.invDays : null;
        let status = 'good', stText = '周转健康';
        if (invDays !== null && invDays > 180) { status = 'risk'; stText = '库存高企'; }
        else if (invDays !== null && invDays > 110) { status = 'watch'; stText = '周转偏慢'; }
        if (g !== null && costG !== null && g > costG + 0.15) { status = status === 'risk' ? 'risk' : 'watch'; stText = '库存积累'; }
        const note = '存货 ' + money(d.inventory[i]) + '，占总资产 ' + pct(share) + '，周转 ' +
          (invDays === null ? '—' : invDays.toFixed(0) + ' 天') + (bm ? '（行业中位 ' + bm.median.toFixed(0) + ' 天）' : '') +
          '；存货同比 ' + signed(g) + '，营业成本 ' + signed(costG) + '。' +
          (g !== null && costG !== null && g > costG + 0.15
            ? '存货积累快于成本增长，存在备货过量或跌价风险，需要看库龄和在手订单。'
            : invDays !== null && invDays > 110 ? '周转偏慢，占用资金且面临跌价准备压力。'
              : '库存与成本增长基本匹配，周转处于可控区间。');
        return {
          status: status, statusText: stText, note: note,
          headline: invDays === null ? money(d.inventory[i]) : invDays.toFixed(0) + ' 天',
          headlineLabel: '存货周转',
          extras: [
            { label: '余额', value: money(d.inventory[i]) },
            { label: '占总资产', value: pct(share) },
            { label: '同比', value: signed(g) }
          ]
        };
      }
    },
    payables: {
      label: '应付账款与账期',
      build: function (m, r, f, b) {
        const d = m.data, i = Math.max(0,baseIndex(m));
        if (!d.payables || d.payables[i] === null) return null;
        const apDays = f.apDays;
        const share = ratioOf(d.payables[i], d.currentLiabilities[i]);
        const g = growthOf(m,'payables',i);
        const ap0 = (function () {
          const t = ratioOf(d.cost ? d.cost[0] : null, d.payables[0]);
          return t ? 365 / t : null;
        })();
        let status = 'ok', stText = '账期稳定';
        if (apDays !== null && apDays > 150) { status = 'watch'; stText = '账期偏长'; }
        if (apDays !== null && ap0 !== null && apDays < ap0 - 20) { status = 'watch'; stText = '账期收紧'; }
        const note = '应付账款 ' + money(d.payables[i]) + '，周转 ' + (apDays === null ? '—' : apDays.toFixed(0) + ' 天') +
          '，占流动负债 ' + pct(share) + '；本期同比 ' + signed(g) + '。' +
          (apDays !== null && ap0 !== null && apDays < ap0 - 20
            ? '账期较期初明显缩短，供应商在收紧信用，会直接占用经营现金流。'
            : apDays !== null && apDays > 150 ? '账期偏长，对上游资金占用较重，虽改善现金流但存在供应链稳定性风险。'
              : '账期与业务规模基本匹配，对上游的资金占用能力稳定。');
        return {
          status: status, statusText: stText, note: note,
          headline: apDays === null ? money(d.payables[i]) : apDays.toFixed(0) + ' 天',
          headlineLabel: '应付周转',
          extras: [
            { label: '余额', value: money(d.payables[i]) },
            { label: '占流动负债', value: pct(share) },
            { label: '同比', value: signed(g) }
          ]
        };
      }
    },
    fixedAssets: {
      label: '固定资产与产能',
      build: function (m, r, f, b) {
        const d = m.data, i = Math.max(0,baseIndex(m));
        if (!d.fixedAssets || d.fixedAssets[i] === null) return null;
        const share = ratioOf(d.fixedAssets[i], d.totalAssets[i]);
        const faTurn = ratioOf(d.revenue[i], avgCur(d, 'fixedAssets', i, m));
        const g = growthOf(m,'fixedAssets',i), rg = growthOf(m,'revenue',i);
        let status = 'ok', stText = '匹配';
        if (g !== null && rg !== null && g > rg + 0.18) { status = 'watch'; stText = '产能快于收入'; }
        if (faTurn !== null && faTurn < 1.0) { status = status === 'watch' ? 'watch' : 'ok'; }
        const note = '固定资产 ' + money(d.fixedAssets[i]) + '，占总资产 ' + pct(share) + '，固定资产周转 ' + x(faTurn) +
          '；固定资产同比 ' + signed(g) + '，收入 ' + signed(rg) + '。' +
          (g !== null && rg !== null && g > rg + 0.18
            ? '产能投放快于收入，短期会摊薄周转率与 ROE，需要跟踪新增产能的爬坡进度。'
            : faTurn !== null && faTurn < 1.0 ? '资产偏重、产出效率偏低，同样的收入需要更多资产支撑。'
              : '产能与收入增长基本同步，资产使用效率没有明显恶化。');
        return {
          status: status, statusText: stText, note: note,
          headline: pct(share), headlineLabel: '固定资产占比',
          extras: [
            { label: '固定资产', value: money(d.fixedAssets[i]) },
            { label: '固定资产周转', value: x(faTurn) },
            { label: '同比', value: signed(g) }
          ]
        };
      }
    },
    capex: {
      label: '资本开支',
      build: function (m, r, f, b) {
        const d = m.data, i = Math.max(0,baseIndex(m));
        if (!d.capex || d.capex[i] === null) return null;
        const ci = ratioOf(d.capex[i], d.revenue[i]);
        const da = d.depreciation ? d.depreciation[i] : null;
        const ratioDA = (da && da > 0) ? d.capex[i] / da : null;
        const g = growthOf(m,'capex',i);
        let status = 'info', stText = '扩张期';
        if (ratioDA !== null) {
          if (ratioDA < 0.8) { status = 'watch'; stText = '投入不足'; }
          else if (ratioDA <= 1.5) { status = 'ok'; stText = '维护性投入'; }
        }
        const note = '资本开支 ' + money(d.capex[i]) + '，占营收 ' + pct(ci) +
          (ratioDA !== null ? '，为折旧摊销的 ' + ratioDA.toFixed(2) + ' 倍' : '') + '；同比 ' + signed(g) + '。' +
          (ratioDA !== null && ratioDA > 1.5
            ? '开支显著高于折旧，处于产能扩张期，会压制当期自由现金流，回报要看 2–3 年后的产能利用率。'
            : ratioDA !== null && ratioDA < 0.8 ? '开支低于折旧，产能处于收缩或维护不足状态，短期现金流好看但中期竞争力存疑。'
              : '开支与折旧基本匹配，属于维护性投入，自由现金流受挤压有限。');
        return {
          status: status, statusText: stText, note: note,
          headline: pct(ci), headlineLabel: '资本开支率',
          extras: [
            { label: '资本开支', value: money(d.capex[i]) },
            { label: 'capex/折旧', value: ratioDA === null ? '—' : ratioDA.toFixed(2) + 'x' },
            { label: '同比', value: signed(g) }
          ]
        };
      }
    },
    cash: {
      label: '货币资金',
      build: function (m, r, f, b) {
        const d = m.data, i = Math.max(0,baseIndex(m));
        if (!d.cash || d.cash[i] === null) return null;
        const shortDebt = d.shortDebt ? d.shortDebt[i] : null;
        const cover = (shortDebt && shortDebt > 0) ? d.cash[i] / shortDebt : null;
        const months = ratioOf(d.cash[i], d.revenue[i]) * 12;
        let status = 'ok', stText = '资金正常';
        if (cover !== null && cover < 0.5) { status = 'risk'; stText = '短债覆盖不足'; }
        else if (cover !== null && cover < 1) { status = 'watch'; stText = '短债靠滚动'; }
        else if (cover !== null && cover >= 1.5) { status = 'good'; stText = '现金充裕'; }
        const note = '货币资金 ' + money(d.cash[i]) + '，相当于 ' + (months === null ? '—' : months.toFixed(1) + ' 个月的收入') +
          (cover !== null ? '，可覆盖短期借款 ' + cover.toFixed(2) + ' 倍' : '') + '。' +
          (cover !== null && cover < 0.5 ? '现金对短债覆盖不足，续贷能力成为关键风险点。'
            : cover !== null && cover < 1 ? '短期债务需要靠续贷或经营现金流滚动，资金链弹性有限。'
              : '账面资金对短期债务覆盖充分，财务弹性较好。');
        return {
          status: status, statusText: stText, note: note,
          headline: money(d.cash[i]), headlineLabel: '货币资金',
          extras: [
            { label: '占收入', value: months === null ? '—' : months.toFixed(1) + ' 个月' },
            { label: '短债覆盖', value: cover === null ? '—' : cover.toFixed(2) + 'x' },
            { label: '占总资产', value: pct(ratioOf(d.cash[i], d.totalAssets[i])) }
          ]
        };
      }
    },
    interestDebt: {
      label: '有息负债',
      build: function (m, r, f, b) {
        const d = m.data, i = Math.max(0,baseIndex(m));
        const debt = d.interestDebt ? d.interestDebt[i] : null;
        if (debt === null || !d.equity || d.equity[i] === null) return null;
        const de = ratioOf(debt, d.equity[i]);
        const finRate = ratioOf(d.finance ? d.finance[i] : null, d.revenue[i]);
        const cover = r.series.intCover[i];
        let status = 'ok', stText = '负债可控';
        if (de !== null && de > 1.2) { status = 'risk'; stText = '负债偏重'; }
        else if (de !== null && de > 0.7) { status = 'watch'; stText = '负债偏高'; }
        else if (de !== null && de < 0.2 && debt > 0) { status = 'good'; stText = '负债很轻'; }
        const note = '有息负债 ' + money(debt) + '，有息负债/权益 ' + x(de) + '，财务费用率 ' + pct(finRate) +
          (cover !== null ? '，利息保障 ' + x(cover) : '') + '。' +
          (de !== null && de > 1.2 ? '负债相对权益偏重，利率上行或经营波动会直接压缩利润。'
            : de !== null && de > 0.7 ? '杠杆中等偏高，尚有空间，但新增负债的边际成本要纳入测算。'
              : '仅反映有息负债相对权益的比例；不能据此推断财务风险或扩张空间。');
        return {
          status: status, statusText: stText, note: note,
          headline: x(de), headlineLabel: '有息负债/权益',
          extras: [
            { label: '有息负债', value: money(debt) },
            { label: '财务费用率', value: pct(finRate) },
            { label: '利息保障', value: x(cover) }
          ]
        };
      }
    },
    ocf: {
      label: '经营现金流',
      build: function (m, r, f, b) {
        const d = m.data, i = Math.max(0,baseIndex(m));
        if (!d.ocf || d.ocf[i] === null) return null;
        const ocfN = r.series.ocfRatio[i];
        const fcf = (d.capex && d.capex[i] !== null) ? d.ocf[i] - d.capex[i] : null;
        const g = growthOf(m,'ocf',i), ng = growthOf(m,'netProfit',i);
        const bm = b && b.ocfToNp ? b.ocfToNp : null;
        let status = 'ok', stText = '现金正常';
        if (ocfN !== null && ocfN < 0.5) { status = 'risk'; stText = '纸面利润'; }
        else if (ocfN !== null && ocfN < 0.8) { status = 'watch'; stText = '转化偏弱'; }
        else if (ocfN !== null && ocfN >= 1.1) { status = 'good'; stText = '现金扎实'; }
        const note = '经营现金流 ' + money(d.ocf[i]) + '，为净利润的 ' + x(ocfN) + '；自由现金流 ' + money(fcf) + '。' +
          (ocfN !== null && ocfN < 0.8
            ? '利润的现金含量偏低，差额主要压在营运资金上，需要和应收、存货的变化对照看。'
            : ocfN !== null && ocfN >= 1.1 ? '赚到的是"真钱"，现金转化为分红和再投资提供了基础。'
              : '现金转化基本正常，利润质量没有明显问题。');
        return {
          status: status, statusText: stText, note: note,
          headline: x(ocfN), headlineLabel: '现金流/净利润',
          extras: [
            { label: '经营现金流', value: money(d.ocf[i]) },
            { label: '自由现金流', value: money(fcf) },
            { label: '现金流增速', value: signed(g) }
          ]
        };
      }
    }
  };

  function periodRatio(d, numKey, denKey) {
    const a = d[numKey], b = d[denKey];
    if (!a || !b) return [];
    return a.map(function (v, i) { return ratioOf(v, b[i]); });
  }

  function daysSeries(turnArr) {
    return (turnArr || []).map(function (t) { return (t && isFinite(t)) ? 365 / t : null; });
  }

  function apDaysSeries(model, ratios) {
    const d = model.data;
    if (!d.payables || !d.cost) return [];
    return d.payables.map(function (_, i) {
      const t = actualYear(model,i)?ratioOf(d.cost[i], avgCur(d, 'payables', i, model)):null;
      return t ? 365 / t : null;
    });
  }

  const FOCUS_SERIES = {
    grossProfit: function (m, r) { return r.series.grossMargin; },
    selling: function (m) { return periodRatio(m.data, 'selling', 'revenue'); },
    rnd: function (m) { return periodRatio(m.data, 'rnd', 'revenue'); },
    receivables: function (m, r) { return daysSeries(r.series.arTurn); },
    inventory: function (m, r) { return daysSeries(r.series.invTurn); },
    payables: function (m, r) { return apDaysSeries(m, r); },
    fixedAssets: function (m) { return periodRatio(m.data, 'fixedAssets', 'totalAssets'); },
    capex: function (m) { return periodRatio(m.data, 'capex', 'revenue'); },
    cash: function (m) { return periodRatio(m.data, 'cash', 'revenue'); },
    interestDebt: function (m) { return periodRatio(m.data, 'interestDebt', 'equity'); },
    ocf: function (m, r) { return r.series.ocfRatio; }
  };

  function focusKeys(profile) {
    const order = [];
    const seen = {};
    (profile.primary.focus || []).forEach(function (k) {
      if (FOCUS_DEFS[k] && !seen[k]) { seen[k] = true; order.push({ key: k, weight: 1 }); }
    });
    if (profile.secondary) {
      (profile.secondary.focus || []).forEach(function (k) {
        if (FOCUS_DEFS[k] && !seen[k]) { seen[k] = true; order.push({ key: k, weight: 0.6 }); }
      });
    }
    return order.slice(0, 6);
  }

  /**
   * @param benchRows  可选，Bench.compare(...).rows 转成的 map（key -> row）
   */
  function focusAnalysis(model, ratios, profile, benchRows) {
    const f = profile.features;
    const base = {};
    focusKeys(profile).forEach(function (entry) { base[entry.key] = entry.weight; });

    // 全部科目都算一遍：类型决定「该看什么」，风险状态决定「先看什么」
    const list = [];
    Object.keys(FOCUS_DEFS).forEach(function (key) {
      const def = FOCUS_DEFS[key];
      let d = null;
      try { d = def.build(model, ratios, f, benchRows || {}); } catch (e) { d = null; }
      if (!d) return;
      const w = base[key] || 0;
      const riskBonus = d.status === 'risk' ? 1.0 : d.status === 'watch' ? 0.55 : d.status === 'good' ? 0.05 : 0;
      let series = [];
      try { series = (FOCUS_SERIES[key] ? FOCUS_SERIES[key](model, ratios) : []) || []; } catch (e) { series = []; }
      list.push({
        key: key,
        label: def.label,
        weight: w + riskBonus,
        inProfile: w > 0,
        status: d.status,
        statusText: d.statusText,
        note: d.note,
        headline: d.headline,
        headlineLabel: d.headlineLabel,
        extras: d.extras,
        series: series.map((v,i)=>actualYear(model,i)?v:null).slice(-6)
      });
    });

    list.sort(function (a, b) {
      if (Math.abs(b.weight - a.weight) > 1e-6) return b.weight - a.weight;
      return 0;
    });
    return list.slice(0, 6);
  }

  /* ================= 示例数据 ================= */

  function sampleMatrix() {
    return [
      ['科目', '2021', '2022', '2023', '2024', '2025'],
      ['营业收入', 120000, 145000, 178000, 212000, 248000],
      ['营业成本', 78000, 92000, 111000, 131000, 152000],
      ['销售费用', 8400, 9800, 11500, 13200, 14800],
      ['管理费用', 6000, 6900, 8000, 9200, 10500],
      ['研发费用', 4800, 6100, 7800, 9800, 11900],
      ['财务费用', 1200, 1350, 1500, 1600, 1650],
      ['利润总额', 21400, 28600, 38000, 47000, 57000],
      ['所得税费用', 3210, 4290, 5700, 7050, 8550],
      ['净利润', 18190, 24310, 32300, 39950, 48450],
      ['折旧摊销', 5000, 5800, 6600, 7500, 8400],
      ['货币资金', 18000, 22000, 28000, 34000, 42000],
      ['应收账款', 22000, 26500, 32000, 38500, 45000],
      ['存货', 16000, 19000, 23000, 27000, 31000],
      ['流动资产合计', 60000, 72500, 88000, 104500, 123000],
      ['固定资产', 38000, 42000, 46000, 51000, 56000],
      ['资产总计', 120000, 140000, 162000, 188000, 216000],
      ['短期借款', 8000, 9000, 10000, 11000, 12000],
      ['应付账款', 14000, 16500, 19500, 23000, 26500],
      ['流动负债合计', 30000, 35000, 41000, 48000, 55000],
      ['长期借款', 12000, 13000, 14000, 15000, 16000],
      ['负债合计', 44000, 50000, 57000, 65000, 73000],
      ['所有者权益合计', 76000, 90000, 105000, 123000, 143000],
      ['经营活动产生的现金流量净额', 20000, 26000, 33000, 41000, 50000],
      ['投资活动产生的现金流量净额', -11500, -13500, -15500, -17500, -19500],
      ['筹资活动产生的现金流量净额', -2000, -8500, -11500, -17500, -22500],
      ['购建固定资产、无形资产和其他长期资产支付的现金', 12000, 14000, 16000, 18000, 20000]
    ];
  }

  function sampleModel() {
    const r = parseTable('星海智造（示例）', sampleMatrix(), {
      unit: '万元',
      assumptions: { price: 16.8, shares: 8.2, useBorrowingsProxy:true },
      source: { kind: 'sample', label: '内置示例（虚构数据）', detail: '非真实公司，仅用于演示功能与界面' }
    });
    return r.model;
  }

  /* ================= 数据口径与可核验信息 =================
   * 页面顶部的「数据口径」条与《计算过程说明书》共用这一个函数，
   * 保证两处对「来源 / 报告期 / 单位 / 原表值与推导值 / 缺失与勾稽异常」的说法一致。
   * 这里只做核对与归纳，不重新计算任何比率。
   */

  const KEY_SUBJECTS = ['revenue', 'cost', 'netProfit', 'totalAssets', 'totalLiabilities', 'equity', 'ocf', 'capex'];
  const MISSING_EFFECT = {
    revenue: '营收类比率与增长都无法计算',
    cost: '毛利率无法计算',
    netProfit: '净利率、ROE、ROA 无法计算',
    totalAssets: '资产负债率、ROA、周转率无法计算',
    totalLiabilities: '资产负债率无法直接计算，权益可能由另两项推导',
    equity: 'ROE 无法直接计算，负债可能由另两项推导',
    ocf: '经营现金流相关比率无法计算',
    capex: '自由现金流无法计算'
  };
  const SOURCE_PRESET = {
    eastmoney: { kind: 'stock', label: 'A 股公开数据（东方财富接口）' },
    stock: { kind: 'stock', label: 'A 股公开数据（东方财富接口）' },
    pdf: { kind: 'pdf', label: '年报 PDF 解析' },
    table: { kind: 'table', label: '表格文件导入' },
    sample: { kind: 'sample', label: '内置示例（虚构数据）' }
  };

  function itemLabelOf(k) {
    const extra = { ebit: 'EBIT', fcf: '自由现金流', interestDebt: '有息负债' };
    const it = ITEMS.filter(function (x) { return x.key === k; })[0];
    return it ? it.label : (extra[k] || k);
  }

  /**
   * @returns {{source, period, unit, subjects, unmatched, missing, checks, issues}}
   *  issues 为给人读的问题清单：缺失科目、未识别科目、勾稽不平、期间不连续。
   */
  function provenance(model) {
    model = withProvenance(model);
    const periods = (model && model.periods) || [];
    const n = periods.length;
    const d = (model && model.data) || {};
    const last = baseIndex(model);
    const hasRawMap = !!(model && model.rawMap && typeof model.rawMap === 'object');

    function has(k, t) {
      return valueAt(model,k,t)!==null;
    }
    function isRaw(k, t) {
      if (model.cellMeta?.[k]?.[t]?.kind === 'unknown') return null;
      if (!hasRawMap || !model.rawMap[k]) return null;
      return !!model.rawMap[k][t];
    }

    /* ---- 来源 ---- */
    let kind = 'unknown', label = '未记录来源', detail = '';
    const src = model ? model.source : null;
    if (typeof src === 'string' && SOURCE_PRESET[src]) {
      kind = SOURCE_PRESET[src].kind;
      label = SOURCE_PRESET[src].label;
    } else if (src && typeof src === 'object') {
      kind = src.kind || 'unknown';
      label = src.label || '未记录来源';
      detail = src.detail || '';
    }
    if (kind === 'unknown') {
      detail = '该模型建立时没有记录来源信息，使用前请向导入人确认数据出处与口径';
    } else if (kind === 'stock') {
      detail = (model.sourceCode ? '股票代码 ' + model.sourceCode + ' · ' : '') + '取最近 ' + n + ' 期年报；行情与股本为抓取当时的值';
    }

    /* ---- 报告期 ---- */
    const years = (model.periodMeta || []).map(p => p.type === 'FY' && p.status === 'actual' ? p.fiscalYear : null);
    const nums = years.filter(function (y) { return y !== null; });
    const gaps = [];
    for (let t = 1; t < nums.length; t++) {
      if (nums[t] - nums[t - 1] > 1) gaps.push(nums[t - 1] + '→' + nums[t]);
    }
    const interim = (model.periodMeta || []).some(p=>p.type !== 'FY' || p.status !== 'actual') || periods.some(function (p) { return /H1|H2|中报|半年|季|Q[1-4]/i.test(String(p)); });

    /* ---- 科目：原表值 / 推导值 ---- */
    let withValue = 0, rawCount = 0;
    const derivedKeys = [];
    Object.keys(d).forEach(function (k) {
      let any = false, anyRaw = false;
      for (let t = 0; t < n; t++) {
        if (has(k, t)) any = true;
        if (isRaw(k, t) === true) anyRaw = true;
      }
      if (!any) return;
      withValue++;
      if (anyRaw) rawCount++;
      else if (model.cellMeta?.[k]?.some(c=>c.kind === 'derived')) derivedKeys.push(k);
    });

    /* ---- 最近一期缺失的关键科目 ---- */
    const missing = [];
    KEY_SUBJECTS.forEach(function (k) { if (!has(k, last)) missing.push(k); });

    /* ---- 勾稽校验：只对参与项都直接取自原表的期间做；推导值天然平衡，校验没有意义 ---- */
    const checks = [];
    const tol = 0.02;
    for (let t = 0; t < n; t++) {
      if (isRaw('totalAssets', t) === true && isRaw('totalLiabilities', t) === true && isRaw('equity', t) === true &&
        has('totalAssets', t) && has('totalLiabilities', t) && has('equity', t)) {
        const a = d.totalAssets[t], le = d.totalLiabilities[t] + d.equity[t];
        const rate = a ? Math.abs(a - le) / Math.abs(a) : 0;
        checks.push({ ok: rate <= tol, period: periods[t],
          text: '资产 ' + U.formatNum(a) + ' vs 负债+权益 ' + U.formatNum(le) + '，相差 ' + (rate * 100).toFixed(2) + '%' });
      }
      if (isRaw('netProfit', t) === true && isRaw('totalProfit', t) === true && isRaw('tax', t) === true &&
        has('netProfit', t) && has('totalProfit', t) && has('tax', t)) {
        const rate = d.totalProfit[t] ? Math.abs(d.totalProfit[t] - d.tax[t] - d.netProfit[t]) / Math.abs(d.totalProfit[t]) : 0;
        checks.push({ ok: rate <= tol, period: periods[t],
          text: '利润总额 − 所得税 = ' + U.formatNum(d.totalProfit[t] - d.tax[t]) + ' vs 净利润 ' + U.formatNum(d.netProfit[t]) + '，相差 ' + (rate * 100).toFixed(2) + '%' });
      }
      if (isRaw('grossProfit', t) === true && isRaw('revenue', t) === true && isRaw('cost', t) === true &&
        has('grossProfit', t) && has('revenue', t) && has('cost', t)) {
        const rate = d.revenue[t] ? Math.abs(d.revenue[t] - d.cost[t] - d.grossProfit[t]) / Math.abs(d.revenue[t]) : 0;
        checks.push({ ok: rate <= tol, period: periods[t],
          text: '营业收入 − 营业成本 = ' + U.formatNum(d.revenue[t] - d.cost[t]) + ' vs 毛利润 ' + U.formatNum(d.grossProfit[t]) + '，相差 ' + (rate * 100).toFixed(2) + '%' });
      }
    }

    /* ---- 给人读的问题清单 ---- */
    const unmatched = Array.isArray(model && model.unmatched) ? model.unmatched : null;
    const issues = (model.inputWarnings || []).map(text=>({type:'input', text}));
    checks.filter(function (c) { return !c.ok; }).forEach(function (c) {
      issues.push({ type: 'check', text: periods.length > 1 ? c.period + '：' + c.text : c.text });
    });
    missing.forEach(function (k) {
      issues.push({ type: 'missing', text: '最近一期缺「' + itemLabelOf(k) + '」' + (MISSING_EFFECT[k] ? '：' + MISSING_EFFECT[k] : '') });
    });
    if (unmatched && unmatched.length) {
      issues.push({ type: 'unmatched', text: '有 ' + unmatched.length + ' 个科目未被识别、已忽略：' + unmatched.slice(0, 6).join('、') + (unmatched.length > 6 ? ' 等' : '') });
    }
    if (gaps.length) issues.push({ type: 'gap', text: '报告期不连续：' + gaps.join('、') });

    return {
      source: { kind: kind, label: label, detail: detail },
      period: { from: periods[0] || '—', to: periods[n - 1] || '—', count: n, interim: interim, gaps: gaps },
      unit: { original: (model && model.unit) || '元', scale: scaleOf((model && model.unit) || '元') },
      subjects: {
        total: withValue,
        raw: hasRawMap ? rawCount : null,
        derived: hasRawMap ? derivedKeys.length : null,
        derivedLabels: derivedKeys.map(itemLabelOf),
        known: hasRawMap
      },
      unmatched: unmatched,
      missing: missing,
      checks: checks,
      issues: issues
    };
  }

  /* ================= 识别是否为财务报表 ================= */

  function looksFinancial(matrix) {
    if (!matrix || matrix.length < 4) return false;
    let hits = 0;
    const rows = matrix.slice(0, 30);
    for (let i = 0; i < rows.length; i++) {
      if (matchItem(rows[i][0])) hits++;
    }
    return hits >= 4;
  }

  return {
    ITEMS: ITEMS,
    matchItem: matchItem,
    parseTable: parseTable,
    parseReports, periodInfo, withProvenance, debtInputLabel,
    scaleOf: scaleOf,
    looksFinancial: looksFinancial,
    computeRatios: computeRatios,
    dupont: dupont,
    dcf: dcf,
    sensitivity: sensitivity,
    annualInput, dcfAnnual, annualSensitivity, annualShares, normalizeAnnualOptions,
    relative: relative,
    analyze: analyze,
    autoAssumptions, resolveAssumptions, assumptionInput, assumptionRows, valuationRows, baseIndex, cagrOf, cagrText, growthDetail, roicDetail, valueAt, priorIndex,
    profileOf: profileOf,
    featureVector: featureVector,
    focusAnalysis: focusAnalysis,
    FOCUS_DEFS: FOCUS_DEFS,
    ARCHETYPES: ARCHETYPES,
    FEATURE_META: FEATURE_META,
    sampleMatrix: sampleMatrix,
    sampleModel: sampleModel,
    METRICS: METRICS,
    GROUP_LABEL: GROUP_LABEL,
    fmt: { pct: pct, x: x, money: money, signed: signed },
    lastValid: lastValid,
    ratioOf: ratioOf,
    provenance: provenance,
    itemLabelOf: itemLabelOf
  };
})();
