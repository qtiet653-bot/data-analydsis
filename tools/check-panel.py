"""Independent small-panel OLS / CR1 cross-check with NumPy SVD."""
import json
from pathlib import Path
import subprocess
import numpy as np

script = """
const p=require('./js/panel'),x=p.example();
const {rows}=p.build(...['reports','notices'].map(k=>p.mapTable(p.matrix(x[k]),k)));
const fits=[];
for(const effect of ['none','firm','year','both'])for(const cluster of ['firm','year'])
  fits.push(p.fit(rows,{effect,cluster}));
console.log(JSON.stringify({rows,fits}));
"""
data = json.loads(subprocess.check_output(['node', '-e', script], cwd=Path(__file__).resolve().parents[1]))
rows = data['rows']
n = len(rows)
for fit in data['fits']:
    y = np.array([r['roa'] for r in rows])
    x = [[1, r['leverage'], r['turnover']] for r in rows]
    for key in ['firm', 'year']:
        if fit['effect'] in (key, 'both'):
            levels = sorted(set(r[key] for r in rows))[1:]
            for row, obs in zip(x, rows):
                row.extend(int(obs[key] == k) for k in levels)
    x = np.array(x)
    k = x.shape[1]
    assert k == fit['rank'] == np.linalg.matrix_rank(x)
    b = np.linalg.lstsq(x, y, rcond=None)[0]
    resid = y - x @ b
    groups = np.array([r[fit['cluster']] for r in rows])
    g = len(np.unique(groups))
    scores = np.array([x[groups == j].T @ resid[groups == j] for j in np.unique(groups)])
    bread = np.linalg.inv(x.T @ x)
    cov = bread @ (scores.T @ scores) @ bread * (n-1)/(n-k)*g/(g-1)
    expected = np.column_stack([b, np.sqrt(np.diag(cov))])[:3]
    actual = np.array([[t['b'], t['se']] for t in fit['terms']])
    np.testing.assert_allclose(actual, expected, atol=1e-10, rtol=1e-10)
    print('PASS', fit['effect'], fit['cluster'], 'N', n, 'K', k, 'G', g)
