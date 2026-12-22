import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
const source=readFileSync(fileURLToPath(new URL("../packages/movie-studio/src/audio-timeline.ts",import.meta.url)),"utf8");
const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const audio=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
const timeline={id:"tl1",projectId:"baxter",durationMs:120000,tracks:[
{id:"en",kind:"dialogue",language:"en",assetId:"voice-en",startMs:0,durationMs:60000,gainMilliDb:0,muted:false},
{id:"hi",kind:"dialogue",language:"hi",assetId:"voice-hi",startMs:0,durationMs:60000,gainMilliDb:-3000,muted:true}
]};
test("audio timeline supports separate English and Hindi tracks",()=>{assert.doesNotThrow(()=>audio.validateTimeline(timeline));assert.equal(audio.tracksForLanguage(timeline,"HI").length,1);});
test("timeline rejects duplicate ids, overflow and unsafe gain",()=>{assert.throws(()=>audio.validateTimeline({...timeline,tracks:[...timeline.tracks,timeline.tracks[0]]}),/unique/);assert.throws(()=>audio.validateTimeline({...timeline,tracks:[{...timeline.tracks[0],durationMs:130000}]}),/outside/);assert.throws(()=>audio.validateTimeline({...timeline,tracks:[{...timeline.tracks[0],gainMilliDb:13000}]}),/gain/);});
test("export estimate is deterministic and bitrate bounded",()=>{assert.deepEqual(audio.estimateTimelineExport(timeline,128),{durationSeconds:120,estimatedBytes:1920000});assert.throws(()=>audio.estimateTimelineExport(timeline,32),/Bitrate/);});
