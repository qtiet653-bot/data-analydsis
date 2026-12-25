'use strict';
// Local operator only. Stop all cloud gateways before reconciliation.
const {openLedger,amount}=require('../server/budget');
const db=openLedger();
try{
  const [command,id,cost,...rest]=process.argv.slice(2);
  if(command==='--reviewed'&&id&&cost&&!rest.length){
    db.settle(id,amount(cost),0);
    console.log('已记录人工核账金额。未知 token 数未计入统计。');
  }else if(command)throw Error('Usage: node tools/pr9-ledger.cjs [--reviewed REQUEST_ID ACTUAL_CNY]');
  const b=db.status();
  console.log('本地日期',b.date,'已记账（元）',b.spentNano/1e9,'待核账',b.pendingId||'无','预留（元）',b.heldNano/1e9);
}finally{db.close();}
