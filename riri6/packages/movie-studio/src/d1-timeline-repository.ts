export type TimelineTrackKind="dialogue"|"narration"|"music"|"sound_effect"|"subtitle";
export interface PersistedTimelineTrack {
  id:string;kind:TimelineTrackKind;language:string;assetId:string;
  startMs:number;durationMs:number;gainMilliDb:number;muted:boolean;
}
export interface PersistedMovieTimeline {
  id:string;projectId:string;durationMs:number;tracks:PersistedTimelineTrack[];
}
interface D1Statement {
  bind(...values:unknown[]):D1Statement;
  run<T=unknown>():Promise<{success:boolean;meta?:{changes?:number}}>;
  first<T=unknown>():Promise<T|null>;
  all<T=unknown>():Promise<{success:boolean;results?:T[]}>;
}
export interface D1BatchDatabase {
  prepare(query:string):D1Statement;
  batch<T=unknown>(statements:D1Statement[]):Promise<Array<{success:boolean;meta?:{changes?:number};results?:T[]}>>;
}
function text(v:string,label:string):void{if(!v.trim())throw new Error(label+" is required");}
export function validateMovieTimeline(t:PersistedMovieTimeline):void{
  text(t.id,"Timeline id");text(t.projectId,"Project id");
  if(!Number.isSafeInteger(t.durationMs)||t.durationMs<=0||t.durationMs>24*60*60*1000)throw new Error("Timeline duration must be between 1 ms and 24 hours");
  const ids=new Set<string>();
  for(const track of t.tracks){
    text(track.id,"Track id");text(track.assetId,"Asset id");text(track.language,"Track language");
    if(ids.has(track.id))throw new Error("Track ids must be unique");ids.add(track.id);
    if(!["dialogue","narration","music","sound_effect","subtitle"].includes(track.kind))throw new Error("Unsupported track kind");
    if(!Number.isSafeInteger(track.startMs)||track.startMs<0||!Number.isSafeInteger(track.durationMs)||track.durationMs<=0||track.startMs+track.durationMs>t.durationMs)throw new Error("Track timing is outside the timeline");
    if(!Number.isSafeInteger(track.gainMilliDb)||track.gainMilliDb< -60000||track.gainMilliDb>12000)throw new Error("Track gain must be between -60 dB and +12 dB");
  }
}
/** Saves timeline metadata and its track set in one D1 batch. Asset bytes remain in private R2. */
export class D1MovieTimelineRepository{
  constructor(private readonly db:D1BatchDatabase){}
  async save(t:PersistedMovieTimeline,updatedAt=new Date().toISOString()):Promise<void>{
    validateMovieTimeline(t);text(updatedAt,"Updated timestamp");
    const existing=await this.db.prepare("SELECT project_id FROM movie_timelines WHERE id=?").bind(t.id).first<{project_id:string}>();
    if(existing&&existing.project_id!==t.projectId)throw new Error("Timeline id belongs to a different project");
    const statements:D1Statement[]=[
      this.db.prepare("INSERT INTO movie_timelines (id,project_id,duration_ms,updated_at) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET duration_ms=excluded.duration_ms,updated_at=excluded.updated_at WHERE movie_timelines.project_id=excluded.project_id")
        .bind(t.id,t.projectId,t.durationMs,updatedAt),
      this.db.prepare("DELETE FROM movie_timeline_tracks WHERE timeline_id=?").bind(t.id)
    ];
    for(const track of t.tracks){
      statements.push(this.db.prepare("INSERT INTO movie_timeline_tracks (id,timeline_id,kind,language,asset_id,start_ms,duration_ms,gain_millidb,muted) VALUES (?,?,?,?,?,?,?,?,?)")
        .bind(track.id,t.id,track.kind,track.language,track.assetId,track.startMs,track.durationMs,track.gainMilliDb,track.muted?1:0));
    }
    const results=await this.db.batch(statements);
    if(results.length!==statements.length||results.some(r=>!r.success))throw new Error("Movie timeline batch save failed");
  }
  async get(id:string):Promise<PersistedMovieTimeline|null>{
    text(id,"Timeline id");
    const row=await this.db.prepare("SELECT id,project_id,duration_ms FROM movie_timelines WHERE id=?").bind(id).first<{id:string;project_id:string;duration_ms:number}>();
    if(!row)return null;
    interface TimelineTrackRow {id:string;kind:TimelineTrackKind;language:string;asset_id:string;start_ms:number;duration_ms:number;gain_millidb:number;muted:number;}
    const tracks=await this.db.prepare("SELECT id,kind,language,asset_id,start_ms,duration_ms,gain_millidb,muted FROM movie_timeline_tracks WHERE timeline_id=? ORDER BY start_ms,id").bind(id).all<TimelineTrackRow>();
    if(!tracks.success)throw new Error("Movie timeline tracks could not be loaded");
    return {id:row.id,projectId:row.project_id,durationMs:row.duration_ms,tracks:(tracks.results??[]).map(x=>({id:x.id,kind:x.kind,language:x.language,assetId:x.asset_id,startMs:x.start_ms,durationMs:x.duration_ms,gainMilliDb:x.gain_millidb,muted:x.muted===1}))};
  }
}
