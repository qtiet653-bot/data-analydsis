'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const P=require('../js/panel');
const data=()=>{
  const x=P.example();
  return {version:'panel-v1',confirmedAnnualCNY:true,reports:P.matrix(x.reports),notices:P.matrix(x.notices),
    mapping:{},config:{...P.options},regression:{y:'roa',xs:['leverage','turnover'],effect:'both',cluster:'firm'}};
};
test('E01 as-of panel, future restatement does not affect selected rows, statistics or estimates',()=>{
  const x=data();
  // Append a newly disclosed revision; earlier row numbers are part of the source trail.
  for(const a of [x.reports,x.notices])a.push(...a.splice(a.findIndex(t=>t[2]==='v2'),1));
  const r=P.rebuild(x);
  assert.equal(r.panel.rows.length,37);
  assert.equal(r.panel.rows[0].security,'000001');
  assert.equal(r.panel.rows.filter(t=>t.firm==='F1').at(-1).version,'v1');
  x.reports=x.reports.filter(t=>t[2]!=='v2');x.notices=x.notices.filter(t=>t[2]!=='v2');
  const past=P.rebuild(x);
  for(const k of ['rows','stats','correlations'])assert.deepEqual(past.panel[k],r.panel[k]);
  assert.deepEqual(past.regression,r.regression);
  const latest=data();latest.config.asOf='';
  assert.equal(P.rebuild(latest).panel.rows.find(t=>t.version==='v2').income,10);
});
test('E02 missing disclosure, duplicate notice, duplicate report, same-day competing versions and missing year',()=>{
  const x=data();x.notices[1][3]='';x.notices.push(x.notices[2]);x.notices[6][3]=x.notices[5][3];
  const {panel:p}=P.rebuild(x);
  assert(p.log.some(t=>t.reason==='公告键重复'));
  assert(p.log.some(t=>t.reason==='披露日缺失或无效'));
  assert.equal(p.log.filter(t=>t.reason==='最新可见版本冲突').length,4);
  assert.equal(p.rows.find(t=>t.year===2023&&t.firm==='F3').growth,null);
  x.config.asOf='2025-02-29';assert.throws(()=>P.rebuild(x),/截止/);
});
test('E03 column mapping, units, zeros, lag eligibility, complete-case exclusions and CSV safety',()=>{
  const x=data();x.reports[0][8]='总资产';x.mapping.reports={assets:'总资产'};
  x.reports[1][10]='0';x.reports[2][10]='';x.config.unit='万元';
  const {panel:p,regression:r}=P.rebuild(x);
  assert.equal(p.rows[0].assets,10000000);assert.equal(p.rows[0].roa,0);
  assert.equal(p.rows[1].roa,null);assert.equal(p.stats.roa.missing,1);
  assert.equal(r.n,36);assert.equal(r.excluded.length,1);
  assert.equal(p.rows.find(t=>t.firm==='F2'&&t.year===2024).lagAssets,12500000);
  assert.equal(P.matrix(P.csv([{a:'=1+2',b:'000123',c:-4}],['a','b','c']))[1][0],"'=1+2");
  assert.equal(P.matrix('a,b\n"one,two","12""34"')[1][1],'12"34');
  assert.throws(()=>P.matrix('a\n"bad'));assert.throws(()=>P.mapTable([['firm','firm'],['x','x']],'reports'));
  x.reports[1][8]='1e400';assert.throws(()=>P.rebuild(x));
});
test('E04 least squares and CR1 match independent values, firm and year effects',()=>{
  const r=P.rebuild(data()).regression;
  assert.deepEqual([r.n,r.rank,r.df,r.groups],[37,14,23,8]);
  const near=(x,y)=>assert(Math.abs(x-y)<1e-10);
  near(r.terms[1].b,-.0261053306970435);near(r.terms[1].se,.0568342530195278);
  near(r.terms[2].b,-.0350003036163279);near(r.terms[2].se,.0398697395573118);
  assert.match(P.stata(r),/i.fid i.year, vce\(cluster fid\)/);
  assert.throws(()=>P.stata({...r,y:'bad; arbitrary'}));
});
test('E05 invalid sample, insufficient clusters and collinearity rejected',()=>{
  const {panel:{rows}}=P.rebuild(data());
  assert.throws(()=>P.fit([...rows,rows[0]]),/重复/);
  assert.throws(()=>P.fit(rows.map(r=>({...r,leverage:1}))),/共线/);
  assert.throws(()=>P.fit(rows.filter(r=>r.firm==='F1'),{effect:'none',xs:['leverage']}),/聚类/);
  const x=data();x.confirmedAnnualCNY=false;assert.throws(()=>P.rebuild(x));
});
test('E06 regeneration, optional winsorization, untouched input and exclusion trail',()=>{
  const x=data();x.config.winsor=.05;x.config.excludeST=false;
  const saved=JSON.stringify(x),a=P.rebuild(x);
  assert.deepEqual(a,P.rebuild(JSON.parse(saved)));assert.equal(saved,JSON.stringify(x));
  assert.equal(a.panel.rows.length,38);
  assert(a.panel.rows.some(r=>r.raw_roa!==r.roa));
  assert.equal(a.panel.stats.roa.max,a.panel.cutoffs.roa.hi);
  assert.equal(a.panel.correlations.length,6);
});

test('E07 same-market raw peer median excludes the subject, duplicate keys and thin groups',()=>{
  const x=data();x.config.winsor=.05;
  const {panel:{rows}}=P.rebuild(x);
  const group=rows.filter(r=>r.year===2020).slice(0,5);
  group[0].raw_roa=9;group[1].raw_roa=.1;group[2].raw_roa=.2;group[3].raw_roa=.3;group[4].market='SH';
  const roa=P.peers(group,'F1',2020)[0];
  assert.equal(roa.median,.2);assert.equal(roa.value,9);
  assert.deepEqual(roa.members,['F2','F3','F4']);
  assert.equal(P.peers(group.slice(0,3),'F1',2020)[0].median,null);
  assert.throws(()=>P.peers([...rows,rows[0]],'F1',2020));
});
test('E08 local replay produces deterministic long table and refuses overwrite',t=>{
  const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),replay=require('./replay-panel.cjs');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'panel-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'recipe.json'),out=path.join(dir,'new');
  fs.writeFileSync(file,JSON.stringify(data()));
  const r=replay(file,out);
  assert.equal(r.used,37);assert.throws(()=>replay(file,out),/EEXIST/);
  const {panel:{rows},regression}=P.rebuild(data());
  assert.equal(fs.readFileSync(path.join(out,'panel.csv'),'utf8'),P.csv(rows,P.panelKeys(rows)));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out,'summary.json'),'utf8')).regression,regression);
});
