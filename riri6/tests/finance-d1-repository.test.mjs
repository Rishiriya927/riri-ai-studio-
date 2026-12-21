import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
const source=readFileSync(fileURLToPath(new URL("../packages/finance-ledger/src/d1-repository.ts",import.meta.url)),"utf8");
const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const {D1CreditLedgerRepository}=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
function fakeDb(initialBalance=100){
  let balance=initialBalance; const rows=new Map(); let lastSql="";
  return {
    get balance(){return balance;},get lastSql(){return lastSql;},
    prepare(sql){lastSql=sql;let values=[];return {bind(...v){values=v;return this;},async run(){const [id,account,typeAmount,refType,refId]=values;const key=[account,refType,refId,"debit"].join("|");if(rows.has(key)||balance<typeAmount)return {success:true,meta:{changes:0}};rows.set(key,{id,amount:typeAmount});balance-=typeAmount;return {success:true,meta:{changes:1}};},async first(){if(sql.includes("SUM("))return {balance};const [account,refType,refId]=values;return rows.get([account,refType,refId,"debit"].join("|"))??null;}};}
  };
}
const input={id:"d1",accountId:"owner",amount:40,referenceType:"video_job",referenceId:"job-1",reason:"Generation",createdBy:"owner",createdAt:"2026-12-21T00:00:00Z"};
test("D1 debit uses a single conditional insert with balance guard",async()=>{const db=fakeDb();const repo=new D1CreditLedgerRepository(db);assert.deepEqual(await repo.debit(input),{inserted:true});assert.equal(db.balance,60);assert.match(db.lastSql,/INSERT INTO credit_ledger/);assert.match(db.lastSql,/WHERE COALESCE/);});
test("D1 debit is idempotent for same reference and amount",async()=>{const db=fakeDb();const repo=new D1CreditLedgerRepository(db);assert.equal((await repo.debit(input)).inserted,true);assert.equal((await repo.debit({...input,id:"retry"})).inserted,false);assert.equal(db.balance,60);});
test("D1 debit rejects insufficient balance and changed retry amount",async()=>{const db=fakeDb(10);const repo=new D1CreditLedgerRepository(db);await assert.rejects(repo.debit(input),/Insufficient/);const enough=fakeDb();const r=new D1CreditLedgerRepository(enough);await r.debit(input);await assert.rejects(r.debit({...input,amount:30,id:"retry"}),/different debit amount/);});
test("D1 balance query uses integer ledger arithmetic",async()=>{const db=fakeDb(77);const repo=new D1CreditLedgerRepository(db);assert.equal(await repo.getBalance("owner"),77);assert.match(db.lastSql,/SUM\(CASE/);});
