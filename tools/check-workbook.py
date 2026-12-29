"""Optional independent recalculation. Requires Node, openpyxl and LibreOffice Calc."""
import json
import math
import os
from pathlib import Path
import subprocess
import tempfile

import openpyxl

ROOT = Path(__file__).resolve().parents[1]
MAKE = """
const L=require('./js/linked'),book=require('./js/model-book'),fs=require('node:fs');
const dir=process.argv[1];
const cases=[];
for(const n of [1,5,10]){
  const x=L.example();
  x.years=Array.from({length:n},(_,i)=>({...x.years[Math.min(4,i)],repay:i<5?30:0}));
  if(n===1){x.base.shares=null;x.years[0].tax=0;}
  if(n===10){
    Object.assign(x.base,{credit:120,minCash:180,minority:3,preferred:5,lease:7,nonOperating:10});
    Object.assign(x.years[1],{disposal:10,borrow:5});
  }
  fs.writeFileSync(dir+'/'+n+'.xlsx',book.build(x));
  cases.push(L.run(x));
}
console.log(JSON.stringify(cases));
"""
SHEETS = {
    '利润': 'revenue cost expenses da ebit interest ebt tax profit dividend nopat',
    '资产负债': 'cash receivables inventory ppe totalAssets payables nwc debt liabilities retained equity',
    '现金流': 'capex dnwc - cfo cfi remaining draw cff fcff pv',
    '校验': 'balanceGap cashGap equityGap',
    '估值': 'stableNopat reinvestment stableFcff pvTerminal pvExplicit ev excessCash equityValue perShare',
}

def compare(sheet, col, values):
    count = 0
    for row, name in enumerate(SHEETS[sheet.title].split(), 2):
        if name == '-':
            continue
        cell = sheet.cell(row, col)
        a, b = cell.value, values[name]
        if b is None:
            assert a in (None, ''), cell.coordinate
        elif not isinstance(a, (float, int)) or not math.isclose(a, b, abs_tol=1e-7, rel_tol=1e-10):
            raise ValueError((sheet.title, cell.coordinate, a, b))
        count += 1
    return count

with tempfile.TemporaryDirectory() as tmp:
    folder = Path(tmp)
    cases = json.loads(subprocess.check_output(['node', '-e', MAKE, tmp], cwd=ROOT))
    out = folder / 'recalculated'
    out.mkdir()
    subprocess.run([os.getenv('SOFFICE', 'soffice'), '-env:UserInstallation=' + (folder/'lo').as_uri(),
                    '--headless', '--convert-to', 'xlsx', '--outdir', str(out),
                    *map(str, folder.glob('*.xlsx'))], check=True, timeout=150)
    for case in cases:
        n = len(case['rows'])
        wb = openpyxl.load_workbook(out / f'{n}.xlsx', data_only=True)
        assert wb['估值']['B11'].value == 1 and len(wb.sheetnames) == 8
        count = compare(wb['估值'], 2, case['valuation'])
        for col, row in enumerate(case['rows'], 2):
            for sheet in list(SHEETS)[:-1]:
                count += compare(wb[sheet], col, row)
        wb.close()
        print('PASS Calc', n, 'years', count, 'comparisons')
