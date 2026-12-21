export interface MediaAssetRecord {
  id:string; projectId?:string; taskId?:string; objectKey:string; mediaType:string;
  mimeType:string; sizeBytes:number; checksumSha256?:string; language?:string;
  metadataJson?:string; visibility:"private"|"restricted"; createdAt:string;
}
export interface MediaAssetDatabase {
  prepare(query:string):{
    bind(...values:unknown[]):{
      run<T=unknown>():Promise<{success:boolean;meta?:{changes?:number}}>;
      first<T=unknown>():Promise<T|null>;
      all<T=unknown>():Promise<{success:boolean;results?:T[]}>;
    };
  };
}
interface MediaAssetRow {
  id:string;project_id:string|null;task_id:string|null;object_key:string;
  media_type:string;mime_type:string;size_bytes:number;checksum_sha256:string|null;
  language:string|null;metadata_json:string|null;visibility:"private"|"restricted";created_at:string;
}
function required(v:string,label:string,max:number):void {
  if(typeof v!=="string"||!v.trim()||v.length>max) throw new Error(label+" is invalid");
}
function mapRow(r:MediaAssetRow):MediaAssetRecord {
  return {id:r.id,projectId:r.project_id??undefined,taskId:r.task_id??undefined,
    objectKey:r.object_key,mediaType:r.media_type,mimeType:r.mime_type,sizeBytes:r.size_bytes,
    checksumSha256:r.checksum_sha256??undefined,language:r.language??undefined,
    metadataJson:r.metadata_json??undefined,visibility:r.visibility,createdAt:r.created_at};
}
export function validateMediaAsset(a:MediaAssetRecord):void {
  required(a.id,"Asset id",128);required(a.objectKey,"Object key",512);
  required(a.mediaType,"Media type",32);required(a.mimeType,"MIME type",128);
  required(a.createdAt,"Created at",64);
  if(!Number.isSafeInteger(a.sizeBytes)||a.sizeBytes<0||a.sizeBytes>20*1024*1024) throw new Error("Media size must be between 0 and 20 MB");
  if(a.checksumSha256!==undefined&&!/^[a-f0-9]{64}$/i.test(a.checksumSha256)) throw new Error("Checksum must be a SHA-256 hex digest");
  if(a.language!==undefined&&!/^[a-z]{2,3}(-[A-Z]{2})?$/.test(a.language)) throw new Error("Language code is invalid");
  if(a.metadataJson!==undefined){if(a.metadataJson.length>8192)throw new Error("Metadata is too large");try{const v=JSON.parse(a.metadataJson);if(!v||typeof v!=="object"||Array.isArray(v))throw new Error();}catch{throw new Error("Metadata must be a JSON object");}}
  if(a.visibility!=="private"&&a.visibility!=="restricted")throw new Error("Unsupported media visibility");
}
/** Metadata-only repository. Object bytes stay in private R2; this adapter never creates public URLs. */
export class D1MediaAssetRepository {
  constructor(private readonly db:MediaAssetDatabase){}
  async create(a:MediaAssetRecord):Promise<void>{
    validateMediaAsset(a);
    const result=await this.db.prepare("INSERT INTO media_assets (id,project_id,task_id,object_key,media_type,mime_type,size_bytes,checksum_sha256,language,metadata_json,visibility,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(a.id,a.projectId??null,a.taskId??null,a.objectKey,a.mediaType,a.mimeType,a.sizeBytes,a.checksumSha256??null,a.language??null,a.metadataJson??null,a.visibility,a.createdAt).run();
    if(!result.success)throw new Error("Media asset metadata write failed");
  }
  async getById(id:string):Promise<MediaAssetRecord|null>{
    required(id,"Asset id",128);
    const r=await this.db.prepare("SELECT id,project_id,task_id,object_key,media_type,mime_type,size_bytes,checksum_sha256,language,metadata_json,visibility,created_at FROM media_assets WHERE id=?").bind(id).first<MediaAssetRow>();
    return r?mapRow(r):null;
  }
  async listByProject(projectId:string,limit=50):Promise<MediaAssetRecord[]>{
    required(projectId,"Project id",128);
    if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw new Error("Limit must be between 1 and 100");
    const r=await this.db.prepare("SELECT id,project_id,task_id,object_key,media_type,mime_type,size_bytes,checksum_sha256,language,metadata_json,visibility,created_at FROM media_assets WHERE project_id=? ORDER BY created_at DESC LIMIT ?").bind(projectId,limit).all<MediaAssetRow>();
    if(!r.success)throw new Error("Media asset list failed");
    return (r.results??[]).map(mapRow);
  }
}
