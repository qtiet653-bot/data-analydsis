/* PR4: whole-horizon shocks (integer basis points) on an immutable DCF baseline. */
(function (root) {
  'use strict';
  const F=root.Fin, S=root.FinSnapshot;
  function normalize(args={}) {
    if (!args || typeof args !== 'object' || ![Object.prototype,null].includes(Object.getPrototypeOf(args)) ||
        Object.keys(args).some(k => k !== 'growthBp' && k !== 'marginBp'))
      throw new TypeError('仅支持营收增速与 EBIT 利润率的基点调整');
    const result={growthBp:0,marginBp:0,...args};
    for (const k of ['growthBp','marginBp']) {
      if (!Number.isSafeInteger(result[k])) throw new TypeError(k+' 必须为安全整数基点');
      if (result[k]===0) result[k]=0;
    }
    return Object.freeze(result);
  }
  const finite = v => Number.isFinite(v) ? v : null;
  function difference(base,next) {
    const levels=['perShare','equityValue','ev'];
    const metric=base.ok && next.ok && base.debtCoverage===next.debtCoverage ?
      levels.find(k=>Number.isFinite(base[k]) && Number.isFinite(next[k])) : null;
    if (!metric) return {metric:null,absolute:null,relative:null};
    const absolute=finite(next[metric]-base[metric]);
    return {metric,absolute,relative:absolute!==null&&base[metric]>0?finite(absolute/base[metric]):null};
  }
  async function run(snapshot,args) {
    const changes=normalize(args);
    const s=await S.restore(snapshot);
    const baseline=F.dcf(s.input), overrides={};
    if(changes.growthBp!==0) overrides.growth=s.assumptions.growth+changes.growthBp/10000;
    if(changes.marginBp!==0) overrides.ebitMargin=s.assumptions.ebitMargin+changes.marginBp/10000;
    const result=F.dcf(s.input,overrides);
    // Match the baseline calculation, including unavailable states. Never mutate the snapshot.
    return {schemaVersion:1,engineVersion:S.engineVersion,snapshotId:s.snapshotId,
      changes,baseline,result,difference:difference(baseline,result)};
  }
  // Both changes are always relative to the same unmodified annual path.
  // Replay all four combinations to split the interaction once.
  async function runAnnual(snapshot,opts,shocks) {
    const changes=normalize(shocks), core=root.FinCore;
    const draft=F.normalizeAnnualOptions(opts);
    if (!draft.ok) return draft;
    const s=await S.restore(snapshot);
    const prepared=F.annualInput({...s.input,marketMeta:s.sourceRef.marketMeta},draft.options);
    if (!prepared.ok) return {...prepared,snapshotId:s.snapshotId,sourceRef:s.sourceRef,options:draft.options};
    const {baseline,growth,margin,result}=core.scenarioPaths(prepared,changes,s.snapshotId);
    const bridge=core.cashFlowBridge(baseline,result);
    return Object.freeze({ok:baseline.ok&&result.ok,schemaVersion:1,engineVersion:'annual-v1',snapshotId:s.snapshotId,
      sourceRef:s.sourceRef,options:draft.options,input:baseline.input,basis:baseline.basis,changes,
      baseline,growth,margin,result,attribution:Object.freeze(core.attribute(baseline,growth,margin,result)),
      cashFlowBridge:bridge&&Object.freeze(bridge.map(row=>Object.freeze(row)))});
  }

  root.FinScenario=Object.freeze({run,runAnnual});
})(globalThis);
