/* bench.js — 行业基准与可比公司参照库
 *
 * 说明：这里的行业区间来自公开行业研究的经验口径，用于判断「相对位置」，
 * 不是实时行情数据，也不代表任何具体上市公司。可比公司按行业内的
 * 典型定位（龙头 / 稳健 / 成长 / 承压）构造，用于横向对照。
 */
window.Bench = (function () {
  'use strict';

  /* ================= 指标定义 ================= */

  const METRICS = [
    { key: 'grossMargin', label: '毛利率', fmt: 'pct', dir: 'higher' },
    { key: 'netMargin', label: '净利率', fmt: 'pct', dir: 'higher' },
    { key: 'roe', label: 'ROE', fmt: 'pct', dir: 'higher' },
    { key: 'revGrowth', label: '营收增速', fmt: 'pct', dir: 'higher' },
    { key: 'taTurn', label: '总资产周转率', fmt: 'x', dir: 'higher' },
    { key: 'invDays', label: '存货周转天数', fmt: 'day', dir: 'lower' },
    { key: 'arDays', label: '应收周转天数', fmt: 'day', dir: 'lower' },
    { key: 'debtRatio', label: '资产负债率', fmt: 'pct', dir: 'lower' },
    { key: 'rndIntensity', label: '研发费用率', fmt: 'pct', dir: 'neutral' },
    { key: 'sellingIntensity', label: '销售费用率', fmt: 'pct', dir: 'neutral' },
    { key: 'capexIntensity', label: '资本开支/营收', fmt: 'pct', dir: 'neutral' },
    { key: 'ocfToNp', label: '经营现金流/净利润', fmt: 'x', dir: 'higher' },
    { key: 'currentRatio', label: '流动比率', fmt: 'x', dir: 'higher' }
  ];

  // 可比公司指标顺序：毛利率、净利率、ROE、营收增速、资产负债率、总资产周转率
  const PEER_KEYS = ['grossMargin', 'netMargin', 'roe', 'revGrowth', 'debtRatio', 'taTurn'];

  function metricDef(k) {
    for (let i = 0; i < METRICS.length; i++) if (METRICS[i].key === k) return METRICS[i];
    return null;
  }

  /* ================= 行业库 ================= */
  // bench: [P25, 中位, P75]
  // peers: [名称, 定位, 毛利率, 净利率, ROE, 营收增速, 资产负债率, 总资产周转率]

  const INDUSTRIES = [
    {
      key: 'hardware',
      name: '智能硬件与电子制造',
      desc: '规模化制造与供应链效率驱动，毛利中等、周转较快，胜负手在产能利用率、客户结构与料本控制。',
      bench: {
        grossMargin: [0.18, 0.25, 0.34],
        netMargin: [0.04, 0.07, 0.11],
        roe: [0.08, 0.13, 0.19],
        revGrowth: [0.03, 0.11, 0.22],
        taTurn: [0.7, 1.0, 1.4],
        invDays: [55, 80, 115],
        arDays: [50, 72, 100],
        debtRatio: [0.38, 0.50, 0.62],
        rndIntensity: [0.03, 0.05, 0.08],
        sellingIntensity: [0.02, 0.05, 0.09],
        capexIntensity: [0.03, 0.05, 0.08],
        ocfToNp: [0.6, 0.95, 1.35],
        currentRatio: [1.2, 1.6, 2.1]
      },
      peers: [
        ['规模龙头（整机+代工）', '龙头', 0.19, 0.055, 0.14, 0.06, 0.55, 1.05],
        ['稳健型（细分品类）', '稳健', 0.26, 0.075, 0.12, 0.09, 0.46, 1.15],
        ['成长型（新品类）', '成长', 0.33, 0.09, 0.17, 0.28, 0.40, 0.95],
        ['承压型（低端产能）', '承压', 0.11, 0.005, 0.03, -0.05, 0.66, 0.75]
      ]
    },
    {
      key: 'heavy',
      name: '重资产流程制造',
      desc: '化工、材料、钢铁一类，固定资产重、周期性强，利润弹性来自产能周期与价差，成本曲线位置决定生死。',
      bench: {
        grossMargin: [0.10, 0.16, 0.24],
        netMargin: [0.02, 0.045, 0.08],
        roe: [0.04, 0.08, 0.13],
        revGrowth: [-0.02, 0.06, 0.14],
        taTurn: [0.4, 0.6, 0.85],
        invDays: [60, 90, 130],
        arDays: [30, 50, 75],
        debtRatio: [0.45, 0.58, 0.70],
        rndIntensity: [0.01, 0.025, 0.04],
        sellingIntensity: [0.01, 0.02, 0.04],
        capexIntensity: [0.06, 0.10, 0.16],
        ocfToNp: [0.7, 1.05, 1.5],
        currentRatio: [0.9, 1.3, 1.8]
      },
      peers: [
        ['一体化龙头', '龙头', 0.20, 0.065, 0.12, 0.05, 0.52, 0.72],
        ['成本领先型', '稳健', 0.15, 0.04, 0.085, 0.03, 0.58, 0.65],
        ['扩张型（新产能）', '成长', 0.17, 0.035, 0.07, 0.18, 0.68, 0.45],
        ['周期承压型', '承压', 0.07, -0.01, -0.02, -0.09, 0.74, 0.50]
      ]
    },
    {
      key: 'consumer',
      name: '品牌消费',
      desc: '高毛利、高销售投入，增长靠品牌力与渠道效率；要看费用投放的边际产出，而不是单看收入。',
      bench: {
        grossMargin: [0.38, 0.48, 0.60],
        netMargin: [0.08, 0.13, 0.20],
        roe: [0.10, 0.16, 0.24],
        revGrowth: [0.02, 0.09, 0.18],
        taTurn: [0.6, 0.9, 1.3],
        invDays: [45, 75, 115],
        arDays: [15, 30, 55],
        debtRatio: [0.25, 0.38, 0.52],
        rndIntensity: [0.01, 0.025, 0.04],
        sellingIntensity: [0.15, 0.22, 0.30],
        capexIntensity: [0.02, 0.04, 0.07],
        ocfToNp: [0.8, 1.1, 1.5],
        currentRatio: [1.4, 1.9, 2.6]
      },
      peers: [
        ['全国性品牌龙头', '龙头', 0.62, 0.19, 0.26, 0.08, 0.30, 1.10],
        ['区域强势品牌', '稳健', 0.47, 0.12, 0.16, 0.06, 0.36, 0.95],
        ['新消费成长品牌', '成长', 0.55, 0.07, 0.10, 0.32, 0.44, 1.35],
        ['价格带下移品牌', '承压', 0.33, 0.045, 0.07, -0.03, 0.55, 0.80]
      ]
    },
    {
      key: 'retail',
      name: '商贸零售与流通',
      desc: '薄利多销，靠周转与账期赚钱；核心是坪效/人效、存货周转，以及对上游的资金占用能力。',
      bench: {
        grossMargin: [0.10, 0.15, 0.22],
        netMargin: [0.01, 0.025, 0.045],
        roe: [0.07, 0.12, 0.19],
        revGrowth: [0.01, 0.07, 0.15],
        taTurn: [1.5, 2.2, 3.2],
        invDays: [25, 45, 75],
        arDays: [3, 10, 25],
        debtRatio: [0.50, 0.62, 0.72],
        rndIntensity: [0.002, 0.008, 0.02],
        sellingIntensity: [0.10, 0.15, 0.22],
        capexIntensity: [0.01, 0.025, 0.05],
        ocfToNp: [1.2, 1.8, 2.8],
        currentRatio: [0.8, 1.1, 1.5]
      },
      peers: [
        ['全国连锁龙头', '龙头', 0.17, 0.035, 0.16, 0.08, 0.60, 2.60],
        ['区域连锁', '稳健', 0.14, 0.025, 0.11, 0.05, 0.63, 2.10],
        ['即时零售新锐', '成长', 0.10, 0.005, 0.04, 0.35, 0.70, 3.20],
        ['传统百货转型', '承压', 0.19, -0.005, -0.02, -0.08, 0.72, 0.90]
      ]
    },
    {
      key: 'software',
      name: '软件与信息服务',
      desc: '高毛利、轻资产、重研发，早期利润被研发与获客吃掉；要看订阅/续费质量与现金流转化。',
      bench: {
        grossMargin: [0.50, 0.62, 0.75],
        netMargin: [0.03, 0.10, 0.20],
        roe: [0.04, 0.10, 0.18],
        revGrowth: [0.06, 0.16, 0.30],
        taTurn: [0.45, 0.65, 0.90],
        invDays: [5, 15, 35],
        arDays: [60, 90, 130],
        debtRatio: [0.22, 0.35, 0.50],
        rndIntensity: [0.08, 0.13, 0.20],
        sellingIntensity: [0.12, 0.20, 0.30],
        capexIntensity: [0.01, 0.025, 0.05],
        ocfToNp: [0.5, 0.85, 1.25],
        currentRatio: [1.5, 2.2, 3.2]
      },
      peers: [
        ['平台型龙头', '龙头', 0.72, 0.22, 0.20, 0.14, 0.32, 0.70],
        ['行业软件稳健型', '稳健', 0.58, 0.10, 0.11, 0.10, 0.36, 0.60],
        ['SaaS 成长型', '成长', 0.66, 0.02, 0.03, 0.38, 0.42, 0.45],
        ['项目制集成商', '承压', 0.35, 0.03, 0.05, 0.02, 0.55, 0.85]
      ]
    },
    {
      key: 'project',
      name: '工程与项目交付',
      desc: '项目制、长周期、重垫资；应收账款与现金流是命门，收入确认节奏容易掩盖真实回款质量。',
      bench: {
        grossMargin: [0.09, 0.14, 0.20],
        netMargin: [0.015, 0.03, 0.05],
        roe: [0.05, 0.09, 0.14],
        revGrowth: [0.0, 0.07, 0.16],
        taTurn: [0.45, 0.65, 0.90],
        invDays: [25, 60, 110],
        arDays: [95, 140, 200],
        debtRatio: [0.55, 0.65, 0.75],
        rndIntensity: [0.005, 0.015, 0.03],
        sellingIntensity: [0.005, 0.015, 0.03],
        capexIntensity: [0.01, 0.03, 0.06],
        ocfToNp: [0.3, 0.7, 1.2],
        currentRatio: [1.0, 1.25, 1.6]
      },
      peers: [
        ['央企工程龙头', '龙头', 0.13, 0.032, 0.10, 0.06, 0.66, 0.62],
        ['专业分包稳健型', '稳健', 0.16, 0.035, 0.09, 0.04, 0.60, 0.75],
        ['新能源工程成长型', '成长', 0.18, 0.028, 0.08, 0.24, 0.72, 0.55],
        ['地方施工承压型', '承压', 0.08, 0.005, 0.02, -0.06, 0.78, 0.42]
      ]
    },
    {
      key: 'pharma',
      name: '医药与研发驱动',
      desc: '极高毛利、高研发高销售，专利与管线决定长期价值；要区分「研发投入」与「研发资本化」。',
      bench: {
        grossMargin: [0.55, 0.68, 0.80],
        netMargin: [0.05, 0.12, 0.22],
        roe: [0.06, 0.12, 0.20],
        revGrowth: [0.03, 0.11, 0.22],
        taTurn: [0.35, 0.55, 0.80],
        invDays: [60, 95, 140],
        arDays: [55, 85, 120],
        debtRatio: [0.20, 0.32, 0.45],
        rndIntensity: [0.05, 0.09, 0.15],
        sellingIntensity: [0.18, 0.26, 0.35],
        capexIntensity: [0.03, 0.06, 0.10],
        ocfToNp: [0.6, 0.95, 1.4],
        currentRatio: [1.6, 2.3, 3.2]
      },
      peers: [
        ['创新药龙头', '龙头', 0.82, 0.24, 0.19, 0.12, 0.28, 0.50],
        ['仿创结合稳健型', '稳健', 0.68, 0.13, 0.12, 0.08, 0.33, 0.60],
        ['Biotech 成长型', '成长', 0.74, -0.05, -0.06, 0.45, 0.40, 0.30],
        ['原料药/仿制药承压', '承压', 0.42, 0.05, 0.06, -0.04, 0.50, 0.70]
      ]
    },
    {
      key: 'utility',
      name: '公用事业与基础设施',
      desc: '重资产、高杠杆、稳定现金流，回报率被监管与资金成本框住；看资本开支节奏与债务成本。',
      bench: {
        grossMargin: [0.22, 0.32, 0.45],
        netMargin: [0.05, 0.10, 0.18],
        roe: [0.05, 0.09, 0.13],
        revGrowth: [0.0, 0.05, 0.11],
        taTurn: [0.18, 0.30, 0.45],
        invDays: [5, 20, 45],
        arDays: [25, 45, 70],
        debtRatio: [0.48, 0.58, 0.68],
        rndIntensity: [0.002, 0.01, 0.02],
        sellingIntensity: [0.002, 0.008, 0.02],
        capexIntensity: [0.12, 0.20, 0.32],
        ocfToNp: [1.4, 2.0, 3.0],
        currentRatio: [0.7, 1.0, 1.5]
      },
      peers: [
        ['水电气一体化龙头', '龙头', 0.38, 0.14, 0.12, 0.05, 0.55, 0.32],
        ['区域公用事业', '稳健', 0.30, 0.09, 0.085, 0.03, 0.58, 0.28],
        ['新能源运营成长型', '成长', 0.45, 0.12, 0.10, 0.18, 0.66, 0.22],
        ['高杠杆项目型', '承压', 0.18, 0.02, 0.03, 0.01, 0.74, 0.15]
      ]
    },
    {
      key: 'assetLight',
      name: '轻资产服务',
      desc: '检测、设计、物流一类，固定资产少、人力密集；看人均产出、回款速度与并购整合能力。',
      bench: {
        grossMargin: [0.30, 0.38, 0.48],
        netMargin: [0.04, 0.08, 0.13],
        roe: [0.08, 0.13, 0.20],
        revGrowth: [0.03, 0.10, 0.20],
        taTurn: [1.1, 1.6, 2.2],
        invDays: [3, 10, 25],
        arDays: [45, 70, 100],
        debtRatio: [0.30, 0.42, 0.55],
        rndIntensity: [0.01, 0.03, 0.05],
        sellingIntensity: [0.03, 0.06, 0.10],
        capexIntensity: [0.02, 0.04, 0.07],
        ocfToNp: [0.9, 1.3, 1.9],
        currentRatio: [1.3, 1.8, 2.4]
      },
      peers: [
        ['全国网络型龙头', '龙头', 0.42, 0.12, 0.19, 0.09, 0.38, 1.80],
        ['区域深耕型', '稳健', 0.35, 0.08, 0.13, 0.06, 0.42, 1.50],
        ['并购扩张型', '成长', 0.33, 0.06, 0.10, 0.25, 0.52, 1.20],
        ['人力密集承压型', '承压', 0.22, 0.02, 0.04, -0.03, 0.55, 2.00]
      ]
    }
  ];

  /* ================= 行业代表企业 =================
   [名称, 代码, 定位, 关注点]
   仅用于指明「该跟谁比」，金额与比率不取自这些公司的披露数据。
  */

  const COMPANIES = {
    hardware: [
      ['立讯精密', '002475.SZ', '龙头', '看大客户份额能否守住、毛利率是否被压'],
      ['工业富联', '601138.SH', '龙头', '看 AI 服务器订单与代工毛利'],
      ['歌尔股份', '002241.SZ', '稳健', '看声学与整机代工的客户集中度'],
      ['蓝思科技', '300433.SZ', '稳健', '看盖板单价与良率爬坡'],
      ['闻泰科技', '600745.SH', '成长', '看 ODM 出货与半导体业务整合'],
      ['领益智造', '002600.SZ', '成长', '看精密结构件料本与产能利用率']
    ],
    heavy: [
      ['万华化学', '600309.SH', '龙头', '看 MDI 价差与新产能爬坡'],
      ['中国石化', '600028.SH', '龙头', '看炼油毛利与化工板块盈亏'],
      ['华鲁恒升', '600426.SH', '稳健', '看成本曲线位置与煤气化平台'],
      ['宝钢股份', '600019.SH', '稳健', '看板材价差与汽车钢需求'],
      ['荣盛石化', '002493.SZ', '成长', '看炼化一体化开工率与负债'],
      ['恒力石化', '600346.SH', '成长', '看 PX/PTA 价差与资本开支节奏']
    ],
    consumer: [
      ['贵州茅台', '600519.SH', '龙头', '看批价与渠道库存'],
      ['美的集团', '000333.SZ', '龙头', '看内销均价与出口份额'],
      ['五粮液', '000858.SZ', '稳健', '看主力产品动销与打款节奏'],
      ['伊利股份', '600887.SH', '稳健', '看液态奶增速与销售费用率'],
      ['海天味业', '603288.SH', '稳健', '看吨价与渠道库存'],
      ['安踏体育', '2020.HK', '成长', '看多品牌流水与折扣率']
    ],
    retail: [
      ['京东', '9618.HK', '龙头', '看自营毛利率与履约费用率'],
      ['美团', '3690.HK', '成长', '看即时零售单量与履约成本'],
      ['永辉超市', '601933.SH', '稳健', '看同店增速与生鲜损耗'],
      ['重庆百货', '600729.SH', '稳健', '看坪效与自有品牌占比'],
      ['家家悦', '603708.SH', '稳健', '看区域密度与供应链效率'],
      ['王府井', '600859.SH', '承压', '看百货客流与免税业务爬坡']
    ],
    software: [
      ['金山办公', '688111.SH', '龙头', '看订阅 ARPU 与付费转化率'],
      ['用友网络', '600588.SH', '稳健', '看云收入占比与实施人力成本'],
      ['恒生电子', '600570.SH', '稳健', '看券商 IT 支出周期'],
      ['广联达', '002410.SZ', '稳健', '看造价软件续费与施工业务'],
      ['金蝶国际', '0268.HK', '成长', '看云订阅续费率与亏损收窄'],
      ['中国软件', '600536.SH', '承压', '看集成项目毛利与回款']
    ],
    project: [
      ['中国建筑', '601668.SH', '龙头', '看房建订单与新开工面积'],
      ['中国中铁', '601390.SH', '龙头', '看基建订单与毛利率'],
      ['中国铁建', '601186.SH', '龙头', '看海外订单与经营现金流'],
      ['中国电建', '601669.SH', '成长', '看新能源投资与运营收入占比'],
      ['中国交建', '601800.SH', '稳健', '看港口航道订单与应收规模'],
      ['中国中冶', '601618.SH', '稳健', '看冶金工程与资源开发']
    ],
    pharma: [
      ['恒瑞医药', '600276.SH', '龙头', '看创新药收入占比与集采影响'],
      ['药明康德', '603259.SH', '龙头', '看在手订单与海外产能布局'],
      ['复星医药', '600196.SH', '稳健', '看创新药放量与投资收益'],
      ['石药集团', '1093.HK', '稳健', '看集采品种与新品接续'],
      ['智飞生物', '300122.SZ', '成长', '看代理品种批签发量'],
      ['百济神州', '688235.SH', '成长', '看核心产品放量与研发投入']
    ],
    utility: [
      ['长江电力', '600900.SH', '龙头', '看来水情况与上网电价'],
      ['中国核电', '601985.SH', '稳健', '看装机投产与利用小时'],
      ['华能国际', '600011.SH', '稳健', '看煤价与上网电价'],
      ['国投电力', '600886.SH', '稳健', '看水电与火电的结构'],
      ['三峡能源', '600905.SH', '成长', '看风光装机与补贴回款'],
      ['粤电力A', '000539.SZ', '承压', '看燃料成本与利用小时']
    ],
    assetLight: [
      ['顺丰控股', '002352.SZ', '龙头', '看时效件单价与单票成本'],
      ['圆通速递', '600233.SH', '稳健', '看单票毛利与件量增速'],
      ['华测检测', '300012.SZ', '稳健', '看实验室利用率与人均产出'],
      ['中设集团', '603018.SH', '稳健', '看勘察设计毛利与应收'],
      ['苏交科', '300284.SZ', '成长', '看设计订单与回款周期'],
      ['韵达股份', '002120.SZ', '承压', '看价格战下的单票收入']
    ]
  };

  INDUSTRIES.forEach(function (ind) {
    ind.companies = (COMPANIES[ind.key] || []).map(function (c) {
      return { name: c[0], code: c[1], role: c[2], note: c[3] };
    });
  });

  function industry(key) {
    for (let i = 0; i < INDUSTRIES.length; i++) if (INDUSTRIES[i].key === key) return INDUSTRIES[i];
    return null;
  }

  /* ================= 数值计算 ================= */

  function ratio(a, b) { return Number.isFinite(a) && Number.isFinite(b) && b !== 0 && Number.isFinite(a / b) ? a / b : null; }

  /** 与历史分析使用相同的实际年度和指标结果。 */
  function values(model, ratios) {
    const F = window.Fin, i = ratios.latestIndex ?? F.baseIndex(model);
    const at = key => F.valueAt(model, key, i);
    const metric = key => ratios.series[key]?.[i] ?? null;
    const days = key => ratio(365, metric(key));
    const rv = at('revenue');
    return {
      grossMargin: metric('grossMargin'), netMargin: metric('netMargin'), roe: metric('roe'),
      revGrowth: metric('revGrowth'), taTurn: metric('taTurn'), invDays: days('invTurn'), arDays: days('arTurn'),
      debtRatio: metric('debtRatio'), rndIntensity: ratio(at('rnd'), rv),
      sellingIntensity: ratio(at('selling'), rv), capexIntensity: metric('capexIntensity'),
      ocfToNp: metric('ocfRatio'), currentRatio: metric('currentRatio')
    };
  }

  // 标准正态分布（Abramowitz-Stegun 近似）
  function normCdf(z) {
    const t = 1 / (1 + 0.2316419 * Math.abs(z));
    const dd = 0.3989423 * Math.exp(-z * z / 2);
    const p = dd * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return z > 0 ? 1 - p : p;
  }

  /**
   * 由 P25 / 中位 / P75 估计分位数（假设区间内近似正态）
   * dir = 'lower' 时反向
   */
  function percentile(v, band, dir) {
    if (v === null || v === undefined || !isFinite(v)) return null;
    if (!band || band.length < 3) return null;
    const sign = dir === 'lower' ? -1 : 1;
    const x = sign * v;
    const p25 = sign * band[0], med = sign * band[1], p75 = sign * band[2];
    const iqr = Math.abs(p75 - p25);
    if (Math.abs(x-med) < 1e-12) return 50;
    if (iqr < 1e-9) return x > med ? 60 : 40;
    const sigma = iqr / 1.349;
    const p = normCdf((x - med) / sigma) * 100;
    return Math.max(1, Math.min(99, p));
  }

  function verdictOf(p, dir) {
    if (p === null) return { key: 'na', text: '—' };
    if (dir === 'neutral') return { key: 'na', text: '参考' };
    if (p >= 75) return { key: 'good', text: '经验基准偏优' };
    if (p >= 55) return { key: 'ok', text: '中上' };
    if (p >= 30) return { key: 'soft', text: '中下' };
    return { key: 'bad', text: '经验基准偏弱' };
  }

  /* ================= 格式化 ================= */

  function fmt(v, kind, digits) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    if (kind === 'pct') {
      const p = v * 100;
      const dg = digits === undefined ? (Math.abs(p) < 1 ? 2 : 1) : digits;
      return p.toFixed(dg) + '%';
    }
    if (kind === 'day') return v.toFixed(0) + ' 天';
    if (kind === 'x') return v.toFixed(2) + 'x';
    return String(v);
  }

  function money(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    const a = Math.abs(v);
    if (a >= 1e8) return (v / 1e8).toFixed(2) + ' 亿';
    if (a >= 1e4) return (v / 1e4).toFixed(1) + ' 万';
    return v.toFixed(0);
  }

  /* ================= 行业对比 ================= */

  /**
   * @param model   财务模型
   * @param ratios  Fin.computeRatios 结果
   * @param key     行业 key；不传则用 model.industry，再退回第一个
   */
  function compare(model, ratios, key) {
    const ind = industry(key) || industry(model && model.industry) || INDUSTRIES[0];
    const mine = values(model, ratios);
    const rows = [];

    METRICS.forEach(function (def) {
      const band = ind.bench[def.key];
      if (!band) return;
      const v = mine[def.key];
      if (v === null || v === undefined || !isFinite(v)) return;
      const p = percentile(v, band, def.dir);
      const vd = verdictOf(p, def.dir);
      const gap = Math.abs(v-band[1]) < 1e-12 ? 0 : v-band[1];
      const relation = def.dir === 'neutral' ? 'reference' : gap === 0 ? 'tie' :
        ((def.dir === 'lower' ? gap < 0 : gap > 0) ? 'better' : 'worse');
      rows.push({
        key: def.key,
        label: def.label,
        fmt: def.fmt,
        dir: def.dir,
        value: v,
        p25: band[0],
        median: band[1],
        p75: band[2],
        percentile: p,
        gap: gap,
        gapText: (gap >= 0 ? '+' : '') + fmt(gap, def.fmt, 1),
        valueText: fmt(v, def.fmt),
        medianText: fmt(band[1], def.fmt),
        verdict: vd.key,
        verdictText: relation === 'tie' ? '等于中位' : vd.text,
        medianRelation: relation, medianRelationText: {reference:'仅参考',tie:'等于中位',better:'优于中位',worse:'低于方向基准'}[relation]
      });
    });

    // 综合分位（仅方向明确的指标）
    const judged = rows.filter(function (r) { return r.dir !== 'neutral' && r.percentile !== null; });
    const avgP = judged.length ? judged.reduce(function (a, r) { return a + r.percentile; }, 0) / judged.length : null;
    const better = rows.filter(function (r) { return r.medianRelation === 'better'; }).length;
    const judgedAll = rows.filter(function (r) { return r.dir !== 'neutral'; }).length;

    // 自定义可比公司优先（用户导入的真实数据），否则用内置定位原型
    const custom = Array.isArray(model && model.peerSet) ? model.peerSet.filter(function (x) {
      return x && x.name && x.values;
    }) : [];
    const useCustom = custom.length > 0;

    let peers;
    if (useCustom) {
      peers = custom.map(function (x) {
        const o = { ...x, code: x.code || '', tag: x.tag || '导入', values: {}, isCompany: false, examples: [] };
        PEER_KEYS.forEach(function (k) {
          const v = x.values[k];
          o.values[k] = (v === null || v === undefined || !isFinite(v)) ? null : v;
        });
        return o;
      });
    } else {
      peers = ind.peers.map(function (p) {
        const role = p[1];
        const ex = (ind.companies || []).filter(function (c) { return c.role === role; })
          .slice(0, 2).map(function (c) { return c.name; });
        const o = { name: p[0], tag: role, values: {}, isCompany: false, examples: ex };
        PEER_KEYS.forEach(function (k, idx) { o.values[k] = p[idx + 2]; });
        return o;
      });
    }
    const idx = ratios.latestIndex ?? window.Fin.baseIndex(model);
    const period = model.periods[idx];
    const p = model.periodMeta?.[idx] || window.Fin.periodInfo(period);
    const peerContext = {name:model.name, code:model.sourceCode || model.code || '', period, scope:p.scope, currency:p.currency,
      fiscalYear:p.fiscalYear, type:p.type, status:p.status, endDate:p.endDate};
    peers.push({
      name: model.name,
      ...peerContext,
      tag: '本公司',
      isCompany: true,
      examples: [],
      values: (function () {
        const o = {};
        PEER_KEYS.forEach(function (k) { o[k] = mine[k]; });
        return o;
      })()
    });

    return {
      key: ind.key,
      name: ind.name,
      desc: ind.desc,
      rows: rows,
      judges: judged,
      peers: peers,
      peerKeys: PEER_KEYS,
      companies: ind.companies || [],
      peerSource: useCustom ? 'custom' : 'builtin',
      benchmarkSource: 'builtin-experience', benchmarkLabel: '内置经验基准（非真实同业排名）',
      peerLabel: useCustom ? '用户导入同业样本' : '内置定位原型（非真实财报）', peerContext,
      tieCount: rows.filter(r=>r.medianRelation==='tie').length,
      worseCount: rows.filter(r=>r.medianRelation==='worse').length,
      peerCount: peers.length - 1,
      values: mine,
      overall: avgP,
      betterCount: better,
      judgedCount: judgedAll,
      rankWord: avgP === null ? '—' : avgP >= 70 ? '经验基准上段' : avgP >= 55 ? '经验基准中上段' : avgP >= 45 ? '经验基准中段' : avgP >= 30 ? '经验基准中下段' : '经验基准下段'
    };
  }

  /** 行业对比的文字结论 */
  function narrate(cmp) {
    if (!cmp || !cmp.rows.length) return ['暂无可用于行业对比的指标。'];
    const ps = [];
    ps.push('以「' + cmp.name + '」为参照系：' + cmp.judgedCount + ' 项可比指标中，' + cmp.betterCount +
      ' 项优于经验中位，' + cmp.tieCount + ' 项等于中位，估计分位 ' + (cmp.overall === null ? '—' : cmp.overall.toFixed(0)) + '，整体处于' + cmp.rankWord + '。');

    const sorted = cmp.rows.slice().filter(function (r) { return r.percentile !== null && r.dir !== 'neutral'; })
      .sort(function (a, b) { return b.percentile - a.percentile; });
    const detail = function (r) {
      return r.label + '（' + r.valueText + '，经验中位 ' + r.medianText + '，估计分位 ' + r.percentile.toFixed(0) + '）';
    };
    if (sorted.length) {
      const top = sorted.filter(function (r) { return r.percentile >= 60; }).slice(0, 2);
      const weak = sorted.slice().reverse().filter(function (r) { return r.percentile < 40; }).slice(0, 2);
      if (top.length) ps.push('相对优势在' + top.map(detail).join('、') + '。');
      if (weak.length) {
        ps.push('相对短板是' + weak.map(detail).join('、') + '；仅表示指标方向上的差异，不代表风险或因果判断。');
      }
      if (!top.length && !weak.length) ps.push('各项指标都落在经验基准中段，没有明显的长短项。');
    }
    if (cmp.peerSource === 'custom' && cmp.peerCount) {
      ps.push('同业样本区另行显示你导入的 ' + cmp.peerCount + ' 家公司数据；经验分位不使用这些样本。');
    } else if (cmp.companies && cmp.companies.length) {
      ps.push('对标对象取自' + cmp.name + '的代表性上市公司（' +
        cmp.companies.slice(0, 4).map(function (c) { return c.name; }).join('、') +
        (cmp.companies.length > 4 ? ' 等 ' + cmp.companies.length + ' 家' : '') +
        '）；下方数值为行业定位原型的典型水平，不是这些公司披露的财务数据。');
    }
    if (cmp.judgedCount < 5) {
      ps.push('可比指标只有 ' + cmp.judgedCount + ' 项，分位结论的参考价值有限；补齐资产负债表与现金流量表科目后会更可靠。');
    }
    ps.push('说明：行业区间为内置经验基准，用于判断相对位置；真实可比公司财报另行计算样本排名；不替换经验区间。');
    return ps;
  }

  return {
    METRICS: METRICS,
    PEER_KEYS: PEER_KEYS,
    INDUSTRIES: INDUSTRIES,
    industry: industry,
    values: values,
    percentile: percentile,
    verdictOf: verdictOf,
    compare: compare,
    narrate: narrate,
    fmt: fmt,
    money: money
  };
})();
