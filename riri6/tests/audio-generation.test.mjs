import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import ts from "typescript";
const source=readFileSync(fileURLToPath(new URL("../packages/audio-generation/src/index.ts",import.meta.url)),"utf8");
const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const audio=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
const request={id:"speech-1",projectId:"baxter",language:"en",text:"Hello Baxter",providerId:"test-provider",voiceId:"voice-en",idempotencyKey:"speech-key-1",maxCostMinor:100,currency:"USD",outputFormat:"mp3"};
const adapter={id:"test-provider",supportedLanguages:["en","hi"],async submit(){return {providerJobId:"job-1"};},async getStatus(){return {status:"processing"};}};

test("speech coordinator prepares explicit English and Hindi provider requests",()=>{
 const coordinator=new audio.SpeechGenerationCoordinator();coordinator.register(adapter);
 assert.equal(coordinator.prepare(request).adapter.id,"test-provider");
 assert.equal(coordinator.prepare({...request,id:"speech-2",language:"hi",idempotencyKey:"speech-key-2"}).request.language,"hi");
});
test("speech coordinator rejects unknown providers, unsupported language and idempotency conflicts",()=>{
 const coordinator=new audio.SpeechGenerationCoordinator();coordinator.register(adapter);
 assert.throws(()=>coordinator.prepare({...request,providerId:"missing"}),/not registered/);
 assert.throws(()=>coordinator.prepare({...request,language:"fr"}),/Only English and Hindi/);
 coordinator.prepare(request);
 assert.throws(()=>coordinator.prepare({...request,id:"speech-other",text:"Different text"}),/Idempotency key/);
});
test("speech requests enforce text, currency, budget and output format limits",()=>{
 assert.throws(()=>audio.validateSpeechRequest({...request,text:"x".repeat(10001)}),/10000/);
 assert.throws(()=>audio.validateSpeechRequest({...request,currency:"usd"}),/3-letter/);
 assert.throws(()=>audio.validateSpeechRequest({...request,maxCostMinor:-1}),/non-negative/);
 assert.throws(()=>audio.validateSpeechRequest({...request,outputFormat:"flac"}),/Unsupported/);
});
test("speech job lifecycle requires output asset before success",()=>{
 const job={requestId:"speech-1",providerId:"test-provider",status:"processing",createdAt:"2026-12-21T00:00:00Z",updatedAt:"2026-12-21T00:00:00Z"};
 assert.throws(()=>audio.transitionSpeechJob(job,"succeeded"),/output asset/);
 const completed=audio.transitionSpeechJob({...job,outputAssetId:"asset-1"},"succeeded");
 assert.equal(completed.status,"succeeded");
 assert.throws(()=>audio.transitionSpeechJob(completed,"processing"),/Invalid speech job transition/);
});

test("owner approval gate binds approval to exact request and cost ceiling without submitting audio",()=>{
 const coordinator=new audio.SpeechGenerationCoordinator();let submissions=0;
 coordinator.register({...adapter,async submit(){submissions++;return {providerJobId:"job-1"};}});
 const fingerprint=audio.speechRequestFingerprint(request);
 const approval={requestId:request.id,requestFingerprint:fingerprint,approvedBy:"owner",approvedAt:"2026-12-21T00:00:00.000Z",expiresAt:"2026-12-22T00:00:00.000Z",maxCostMinor:80,currency:"USD"};
 const result=audio.authorizeSpeechGeneration(request,approval,60,Date.parse("2026-12-21T12:00:00.000Z"));
 assert.equal(result.authorized,true);
 assert.equal(result.approvedMaximumCostMinor,80);
 assert.equal(submissions,0);
});
test("owner approval gate rejects stale, mismatched and over-budget approvals",()=>{
 const fingerprint=audio.speechRequestFingerprint(request);
 const approval={requestId:request.id,requestFingerprint:fingerprint,approvedBy:"owner",approvedAt:"2026-12-21T00:00:00.000Z",expiresAt:"2026-12-21T01:00:00.000Z",maxCostMinor:80,currency:"USD"};
 const now=Date.parse("2026-12-21T00:30:00.000Z");
 assert.throws(()=>audio.authorizeSpeechGeneration(request,{...approval,requestFingerprint:"different"},10,now),/does not match/);
 assert.throws(()=>audio.authorizeSpeechGeneration(request,approval,81,now),/exceeds/);
 assert.throws(()=>audio.authorizeSpeechGeneration(request,approval,10,Date.parse("2026-12-21T02:00:00.000Z")),/expired/);
 assert.throws(()=>audio.authorizeSpeechGeneration(request,{...approval,currency:"INR"},10,now),/currency/);
 assert.throws(()=>audio.authorizeSpeechGeneration(request,{...approval,approvedBy:" "},10,now),/identified owner/);
});

test("owner approval registry consumes each approval once",()=>{
 const registry=new audio.SpeechApprovalRegistry();
 const approval={requestId:request.id,requestFingerprint:audio.speechRequestFingerprint(request),approvedBy:"owner",approvedAt:"2026-12-21T00:00:00.000Z",expiresAt:"2026-12-22T00:00:00.000Z",maxCostMinor:80,currency:"USD"};
 const now=Date.parse("2026-12-21T12:00:00.000Z");
 registry.consume(request,approval,60,now);
 assert.equal(registry.hasConsumed(request.id),true);
 assert.throws(()=>registry.consume(request,approval,60,now),/already been consumed/);
});
