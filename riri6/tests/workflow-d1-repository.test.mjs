import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import ts from "typescript";
const src=readFileSync(fileURLToPath(new URL("../packages/workflow-engine/src/d1-run-repository.ts",import.meta.url)),"utf8");
const js=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const {D1WorkflowRunRepository}=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
function dbMock(){const runs=new Map();let sqls=[];return {runs,sqls,prepare(sql){sqls.push(sql);let args=[];return {bind(...v){args=v;return this;},async run(){if(sql.startsWith("INSERT")){const [id,,,,key]=args;if([...runs.values()].some(x=>x.key===key))return {success:true,meta:{changes:0}};runs.set(id,{status:"queued",key});return {success:true,meta:{changes:1}};}if(sql.startsWith("UPDATE")){const status=args[0],id=args[8],from=args[9];const row=runs.get(id);if(!row||row.status!==from)return {success:true,meta:{changes:0}};row.status=status;return {success:true,meta:{changes:1}};}return {success:true,meta:{changes:0}};},async first(){if(sql.includes("WHERE idempotency_key")){const row=[...runs.entries()].find(([,v])=>v.key===args[0]);return row?{id:row[0]}:null;}const row=runs.get(args[0]);return row?{status:row.status}:null;}};}};}
const input={id:"run-1",workflowType:"movie_generation",idempotencyKey:"req-1",inputJson:"{}",createdAt:"2026-12-21T00:00:00Z"};
test("creates workflow run and deduplicates retry",async()=>{const db=dbMock(),repo=new D1WorkflowRunRepository(db);assert.deepEqual(await repo.create(input),{created:true,id:"run-1"});assert.deepEqual(await repo.create({...input,id:"run-2"}),{created:false,id:"run-1"});});
test("status transitions use compare-and-set and reject illegal edges",async()=>{const db=dbMock(),repo=new D1WorkflowRunRepository(db);await repo.create(input);await repo.transition({id:"run-1",from:"queued",to:"running",at:"2026-12-21T00:01:00Z"});assert.equal(await repo.getStatus("run-1"),"running");await assert.rejects(repo.transition({id:"run-1",from:"running",to:"queued",at:"2026-12-21T00:02:00Z"}),/Invalid workflow status/);});
test("concurrent stale status update fails safely",async()=>{const db=dbMock(),repo=new D1WorkflowRunRepository(db);await repo.create(input);await repo.transition({id:"run-1",from:"queued",to:"running",at:"2026-12-21T00:01:00Z"});await assert.rejects(repo.transition({id:"run-1",from:"queued",to:"cancelled",at:"2026-12-21T00:02:00Z"}),/concurrently/);});
test("rejects invalid workflow JSON",async()=>{const repo=new D1WorkflowRunRepository(dbMock());await assert.rejects(repo.create({...input,inputJson:"{broken"}),/valid JSON/);});
