'use strict';
// Integer nano-CNY. Prices in CNY per million tokens, stored as nano-CNY/token.
// Peak rates. Use the full context size for reservations, never a guessed tokenizer.
const {check,Fault,limits}=require('./policy');
const prices=Object.freeze({
  'deepseek-flash':Object.freeze({hit:40,miss:2000,out:8000}),
  'deepseek-v4-pro':Object.freeze({hit:300,miss:9000,out:27000})
});
const maxInput=1048576;
function amount(text){
  check(typeof text==='string'&&/^(0|[1-9]\d{0,3})(\.\d{1,9})?$/.test(text),400,'BUDGET_CONFIG');
  const [a,b='']=text.split('.');
  return Number(a)*1e9+Number(b.padEnd(9,'0'));
}
function day(ms){
  const d=new Date(ms);
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
}
function accounting(usage,rates){
  const {prompt_tokens:p,completion_tokens:o,total_tokens:t,prompt_cache_hit_tokens:h,prompt_cache_miss_tokens:m}=usage||{};
  check([p,o,t,h,m].every(v=>Number.isSafeInteger(v)&&v>=0)&&p>0&&p<=maxInput&&o<=limits.outputTokens&&
    p+o===t&&h+m===p&&!usage.server_tool_use,502,'USAGE_UNKNOWN');
  return {input:p,output:o,cached:h,total:t,costNano:h*rates.hit+m*rates.miss+o*rates.out};
}
function dbPath(){
  const path=require('node:path');
  return path.join(require('node:os').homedir(),'.insight','deepseek-v1.sqlite');
}
function openLedger({file=dbPath(),budget='0',now=Date.now}={}){
  const cap=amount(budget);
  const {DatabaseSync}=require('node:sqlite');
  if(file!==':memory:')require('node:fs').mkdirSync(require('node:path').dirname(file),{recursive:true,mode:0o700});
  const db=new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=1000;
    PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS days(day TEXT PRIMARY KEY, spent INTEGER NOT NULL CHECK(spent>=0),
      tokens INTEGER NOT NULL, calls INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS pending(slot INTEGER PRIMARY KEY CHECK(slot=1),
      id TEXT NOT NULL,day TEXT NOT NULL,hold INTEGER NOT NULL);`);
  const pending=()=>db.prepare('SELECT id,day,hold FROM pending').get();
  function transaction(fn){
    try{
      db.exec('BEGIN IMMEDIATE');
      const result=fn();
      db.exec('COMMIT');
      return result;
    }catch(e){
      try{db.exec('ROLLBACK');}catch{}
      if(e instanceof Fault)throw e;
      throw new Fault(503,'LEDGER');
    }
  }
  function status(){
    const date=day(now());
    const row=db.prepare('SELECT * FROM days WHERE day=?').get(date),p=pending();
    return {date,capNano:cap,spentNano:row?.spent||0,tokens:row?.tokens||0,calls:row?.calls||0,
      heldNano:p?.hold||0,pendingId:p?.id||null,pendingDate:p?.day||null};
  }
  function quote(model){
    check(Object.hasOwn(prices,model),400,'MODEL_NAME');
    const rates=prices[model],limit=maxInput*rates.miss+limits.outputTokens*rates.out;
    const b=status();
    check(!b.pendingId,409,'REVIEW_REQUIRED');
    check(b.spentNano+limit<=cap,429,'BUDGET_LIMIT');
    return {date:b.date,model,rates,maxInput,limitNano:limit,remainingNano:cap-b.spentNano};
  }
  function reserve(id,q){
    transaction(()=>{
      const latest=quote(q.model);
      check(latest.date===q.date&&latest.limitNano===q.limitNano,409,'REQUOTE');
      db.prepare('INSERT INTO pending VALUES(1,?,?,?)').run(id,q.date,q.limitNano);
    });
  }
  function settle(id,cost,tokens){
    return transaction(()=>{
      const p=pending();
      check(p&&p.id===id,409,'RESERVATION');
      check(Number.isSafeInteger(cost)&&cost>=0&&Number.isSafeInteger(tokens)&&tokens>=0,400,'USAGE_UNKNOWN');
      db.prepare(`INSERT INTO days VALUES(?,?,?,1) ON CONFLICT(day) DO UPDATE SET
        spent=spent+excluded.spent,tokens=tokens+excluded.tokens,calls=calls+1`).run(p.day,cost,tokens);
      db.exec('DELETE FROM pending');
      return status();
    });
  }
  return {status,quote,reserve,settle,close:()=>db.close()};
}
module.exports={openLedger,prices,accounting,amount};
