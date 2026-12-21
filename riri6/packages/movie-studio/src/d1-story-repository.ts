export interface StoryProjectRecord {
  id:string;projectId:string;title:string;logline:string;language:string;targetAudience:string;
  characters:StoryCharacterRecord[];scenes:StorySceneRecord[];
}
export interface StoryCharacterRecord {
  id:string;name:string;species:string;role:string;
  profileJson:string;
}
export interface StorySceneRecord {id:string;sequence:number;sceneJson:string;}
export interface StoryStatement {
  bind(...values:unknown[]):StoryStatement;
  run<T=unknown>():Promise<{success:boolean;meta?:{changes?:number}}>;
  first<T=unknown>():Promise<T|null>;
  all<T=unknown>():Promise<{success:boolean;results?:T[]}>;
}
export interface StoryDatabase {
  prepare(query:string):StoryStatement;
  batch<T=unknown>(statements:StoryStatement[]):Promise<Array<{success:boolean;meta?:{changes?:number}}>>;
}
function required(v:string,label:string,max:number):void{if(!v.trim()||v.length>max)throw new Error(label+" is invalid");}
function jsonObject(v:string,label:string):void{try{const parsed=JSON.parse(v);if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))throw new Error();}catch{throw new Error(label+" must be a JSON object");}}
export function validateStoryProjectRecord(p:StoryProjectRecord):void{
  required(p.id,"Story project id",128);required(p.projectId,"Project id",128);
  required(p.title,"Title",200);required(p.logline,"Logline",4000);
  required(p.language,"Language",16);required(p.targetAudience,"Target audience",160);
  const charIds=new Set<string>();
  for(const c of p.characters){required(c.id,"Character id",128);required(c.name,"Character name",120);required(c.species,"Character species",80);required(c.role,"Character role",120);jsonObject(c.profileJson,"Character profile");if(charIds.has(c.id))throw new Error("Character ids must be unique");charIds.add(c.id);}
  const sceneIds=new Set<string>(),seqs=new Set<number>();
  for(const s of p.scenes){required(s.id,"Scene id",128);if(!Number.isSafeInteger(s.sequence)||s.sequence<1||seqs.has(s.sequence))throw new Error("Scene sequence must be positive and unique");jsonObject(s.sceneJson,"Scene");if(sceneIds.has(s.id))throw new Error("Scene ids must be unique");sceneIds.add(s.id);seqs.add(s.sequence);}
}
export class D1StoryProjectRepository{
  constructor(private readonly db:StoryDatabase){}
  async save(p:StoryProjectRecord,updatedAt=new Date().toISOString()):Promise<void>{
    validateStoryProjectRecord(p);required(updatedAt,"Updated timestamp",64);
    const existingByProject=await this.db.prepare("SELECT id FROM story_projects WHERE project_id=?").bind(p.projectId).first<{id:string}>();
    if(existingByProject&&existingByProject.id!==p.id)throw new Error("Project already has a different story project id");
    const existingById=await this.db.prepare("SELECT project_id FROM story_projects WHERE id=?").bind(p.id).first<{project_id:string}>();
    if(existingById&&existingById.project_id!==p.projectId)throw new Error("Story project id belongs to a different project");
    const statements=[
      this.db.prepare("INSERT INTO story_projects (id,project_id,title,logline,language,target_audience,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,logline=excluded.logline,language=excluded.language,target_audience=excluded.target_audience,updated_at=excluded.updated_at WHERE story_projects.project_id=excluded.project_id").bind(p.id,p.projectId,p.title,p.logline,p.language,p.targetAudience,updatedAt),
      this.db.prepare("DELETE FROM story_characters WHERE story_project_id=?").bind(p.id),
      this.db.prepare("DELETE FROM story_scenes WHERE story_project_id=?").bind(p.id)
    ];
    for(const c of p.characters)statements.push(this.db.prepare("INSERT INTO story_characters (id,story_project_id,name,species,role,profile_json) VALUES (?,?,?,?,?,?)").bind(c.id,p.id,c.name,c.species,c.role,c.profileJson));
    for(const s of p.scenes)statements.push(this.db.prepare("INSERT INTO story_scenes (id,story_project_id,sequence,scene_json,updated_at) VALUES (?,?,?,?,?)").bind(s.id,p.id,s.sequence,s.sceneJson,updatedAt));
    const result=await this.db.batch(statements);
    if(result.length!==statements.length||result.some(x=>!x.success))throw new Error("Story project batch save failed");
  }
  async getByProject(projectId:string):Promise<StoryProjectRecord|null>{
    required(projectId,"Project id",128);
    const p=await this.db.prepare("SELECT id,project_id,title,logline,language,target_audience FROM story_projects WHERE project_id=?").bind(projectId).first<{id:string;project_id:string;title:string;logline:string;language:string;target_audience:string}>();
    if(!p)return null;
    const chars=await this.db.prepare("SELECT id,name,species,role,profile_json FROM story_characters WHERE story_project_id=? ORDER BY created_at,id").bind(p.id).all<{id:string;name:string;species:string;role:string;profile_json:string}>();
    const scenes=await this.db.prepare("SELECT id,sequence,scene_json FROM story_scenes WHERE story_project_id=? ORDER BY sequence").bind(p.id).all<{id:string;sequence:number;scene_json:string}>();
    if(!chars.success||!scenes.success)throw new Error("Story project children could not be loaded");
    return {id:p.id,projectId:p.project_id,title:p.title,logline:p.logline,language:p.language,targetAudience:p.target_audience,
      characters:(chars.results??[]).map(c=>({id:c.id,name:c.name,species:c.species,role:c.role,profileJson:c.profile_json})),
      scenes:(scenes.results??[]).map(s=>({id:s.id,sequence:s.sequence,sceneJson:s.scene_json}))};
  }
}
