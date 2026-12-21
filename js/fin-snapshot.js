/* PR4: immutable, in-memory inputs for the stable quick DCF. No storage or IO. */
(function (root) {
  'use strict';
  const F = root.Fin, VERSION = 1, ENGINE = 'quick-v1';
  const KEYS = ['revenue','ebit','tax','totalProfit','depreciation','capex',
    'receivables','inventory','payables','interestDebt','cash','equity'];
  const PERIOD = ['fiscalYear','endDate','type','status','scope','currency','quarter'];
  const CELL = ['kind','coverage','sourceId','signReversed','originalLabel','originalUnit',
    'originalPeriod','statement','column','scope','currency','reason','sourceIds'];
  const SOURCE = ['sourceId','reportYear','reportDate','fileName'];
  const QUOTE = ['sourceId','unit','asOf','observedAt'];

  function fail(message) { throw new TypeError(message); }
  function copy(v) {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
    if (typeof v === 'number' && Number.isFinite(v)) return v === 0 ? 0 : v;
    if (Array.isArray(v)) return Array.from(v, copy);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.keys(v).sort().map(k => [k, copy(v[k])]));
    }
    return fail('快照只接受有限数与 JSON 数据');
  }
  function pick(obj, keys) {
    return Object.fromEntries(keys.filter(k => obj?.[k] !== undefined).map(k => [k, copy(obj[k])]));
  }
  function freeze(v) {
    if (v && typeof v === 'object' && !Object.isFrozen(v)) {
      Object.values(v).forEach(freeze);
      Object.freeze(v);
    }
    return v;
  }
  // Stable key order, array order retained, no rounding. Digest detects changes, not authenticity.
  const canonical = v => JSON.stringify(copy(v));
  async function digest(v) {
    if (!root.crypto?.subtle) throw Error('需要安全上下文（HTTPS 或本机服务）以生成快照摘要');
    const bytes = await root.crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(v)));
    return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('');
  }
  function project(model) {
    if (!model || !Array.isArray(model.periods) || !model.data) fail('缺少财务模型');
    const periods = copy(model.periods), i = F.baseIndex(model);
    const periodMeta = periods.map((p,j) => pick(model.periodMeta?.[j] || F.periodInfo(p), PERIOD));
    const data = {}, cellMeta = {};
    // Only historical revenue participates in CAGR. Other subjects are needed only at the base.
    for (const key of KEYS) {
      const used = j => j === i || (key === 'revenue' && periodMeta[j].type === 'FY' && periodMeta[j].status === 'actual');
      data[key] = periods.map((_,j) => used(j) ? F.valueAt(model,key,j) : null);
      cellMeta[key] = periods.map((_,j) => used(j) && model.cellMeta?.[key]?.[j] ?
        pick(model.cellMeta[key][j],CELL) : null);
    }
    const known = Object.keys(F.resolveAssumptions(model).assumptions);
    const assumptions = pick(model.assumptions,known);
    const assumptionMeta = Object.fromEntries(known.filter(k => model.assumptionMeta?.[k]).map(k =>
      [k,pick(model.assumptionMeta[k],['kind','value','basePeriod'])]));
    const sources = (model.sources || []).map(s => pick(s,SOURCE));
    return {periods,periodMeta,data,cellMeta,assumptions,assumptionMeta,sources};
  }

  async function capture(model, sourceRevision = null) {
    const input = project(model);
    const resolved = F.resolveAssumptions(input);
    const dc = F.dcf(input);
    const i = resolved.baseIndex;
    const quote = Object.fromEntries(['price','shares'].filter(k => model.marketMeta?.[k]).map(k => [k,pick(model.marketMeta[k],QUOTE)]));
    const payload = {
      schemaVersion:VERSION, engineVersion:ENGINE,
      sourceRef:{projectId:model.id ?? null, revision:sourceRevision,
        unit:model.unit ?? null, sourceCode:model.sourceCode ?? null, marketMeta:quote, source:typeof model.source === 'string' ? model.source :
          pick(model.source,['kind','label','detail'])},
      base:{index:i,period:resolved.basePeriod,periodMeta:input.periodMeta[i] ?? null,
        revenue:F.valueAt(input,'revenue',i), debtCoverage:dc.debtCoverage ?? null,
        debt:dc.debtValue ?? null,cash:dc.cashValue ?? null,netDebt:dc.netDebt ?? null,
        wacc:dc.wacc ?? null,waccSource:dc.waccSource ?? null,
        ke:dc.ke ?? null,kd:dc.kd ?? null,we:dc.we ?? null,wd:dc.wd ?? null,
        price:dc.price ?? null,sharesYi:resolved.assumptions.shares,
        useBorrowingsProxy:resolved.assumptions.useBorrowingsProxy},
      assumptions:resolved.assumptions, assumptionMeta:resolved.assumptionMeta, cagr:resolved.cagr,
      input
    };
    // Detach all references before the first await, including provenance.
    const detached=copy(payload);
    detached.inputDigest=await digest(detached.input);
    return freeze({...detached,snapshotId:await digest(detached)});
  }

  // Restore only JSON snapshots produced by this engine version. Rebuild projection to
  // check shape, derived facts and metadata as well as the digest. No database reads.
  async function restore(snapshot) {
    if (!snapshot || snapshot.schemaVersion !== VERSION || snapshot.engineVersion !== ENGINE)
      fail('不支持的快照版本');
    const {snapshotId,...payload} = copy(snapshot);
    if (snapshotId !== await digest(payload)) fail('快照摘要不匹配');
    const ref = payload.sourceRef;
    const rebuilt = await capture({...payload.input,id:ref.projectId,unit:ref.unit,source:ref.source,sourceCode:ref.sourceCode,marketMeta:ref.marketMeta},ref.revision);
    if (canonical(rebuilt) !== canonical(snapshot)) fail('快照内容或计算口径不一致');
    return rebuilt;
  }

  root.FinSnapshot = Object.freeze({capture,restore,canonical,engineVersion:ENGINE});
})(globalThis);
