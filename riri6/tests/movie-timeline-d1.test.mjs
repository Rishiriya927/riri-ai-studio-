import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import ts from "typescript";
const src=readFileSync(fileURLToPath(new URL("../packages/movie-studio/src/d1-timeline-repository.ts",import.meta.url)),"utf8");
const js=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const {D1MovieTimelineRepository,validateMovieTimeline}=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
const timeline={id:"tl1",projectId:"p1",durationMs:120000,tracks:[{id:"tr1",kind:"dialogue",language:"en",assetId:"a1",startMs:0,durationMs:5000,gainMilliDb:0,muted:false},{id:"tr2",kind:"subtitle",language:"hi",assetId:"a2",startMs:1000,durationMs:4000,gainMilliDb:0,muted:false}]};
test("validates timeline tracks and boundaries",()=>{assert.doesNotThrow(()=>validateMovieTimeline(timeline));assert.throws(()=>validateMovieTimeline({...timeline,tracks:[{...timeline.tracks[0],startMs:119000,durationMs:2000}]}),/outside/);});
test("rejects duplicate track IDs and invalid gain",()=>{assert.throws(()=>validateMovieTimeline({...timeline,tracks:[timeline.tracks[0],{...timeline.tracks[0]}]}),/unique/);assert.throws(()=>validateMovieTimeline({...timeline,tracks:[{...timeline.tracks[0],gainMilliDb:13000}]}),/gain/);});
test("saves timeline and tracks in one D1 batch",async()=>{let batchCount=0,statements=[];const db={prepare(sql){return {sql,values:[],bind(...v){this.values=v;return this;},async first(){return {id:"tl1",project_id:"p1",duration_ms:120000};},async all(){return {success:true,results:[]};},async run(){return {success:true};}};},async batch(s){batchCount++;statements=s;return s.map(()=>({success:true}));}};const repo=new D1MovieTimelineRepository(db);await repo.save(timeline,"2026-12-21T00:00:00Z");assert.equal(batchCount,1);assert.equal(statements.length,4);assert.match(statements[0].sql,/INSERT INTO movie_timelines/);assert.match(statements[1].sql,/DELETE FROM movie_timeline_tracks/);});
test("loads tracks ordered from database",async()=>{const db={prepare(sql){return {bind(){return this;},async first(){return {id:"tl1",project_id:"p1",duration_ms:120000};},async all(){return {success:true,results:[{id:"tr1",kind:"dialogue",language:"en",asset_id:"a1",start_ms:0,duration_ms:5000,gain_millidb:0,muted:0}]};}};}};const got=await new D1MovieTimelineRepository(db).get("tl1");assert.equal(got.tracks[0].assetId,"a1");assert.equal(got.tracks[0].muted,false);});

test("rejects timeline id reassignment before replacing tracks",async()=>{const db={prepare(){return {bind(){return this;},async first(){return {project_id:"another-project"};}};},async batch(){throw new Error("batch must not run");}};await assert.rejects(()=>new D1MovieTimelineRepository(db).save(timeline),/different project/);});
