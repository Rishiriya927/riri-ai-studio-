export type PersistedWorkflowStatus = "queued" | "running" | "waiting_approval" | "succeeded" | "failed" | "cancelled";
export interface WorkflowRunInput {
  id: string; projectId?: string; taskId?: string; workflowType: string;
  idempotencyKey: string; inputJson?: string; createdAt: string;
}
export interface WorkflowTransition {
  id: string; from: PersistedWorkflowStatus; to: PersistedWorkflowStatus;
  resultJson?: string; errorCode?: string; at: string;
}
export interface D1WorkflowDatabase {
  prepare(query: string): {
    bind(...values: unknown[]): { run<T = unknown>(): Promise<{success:boolean;meta?:{changes?:number}}>; first<T = unknown>(): Promise<T|null> };
  };
}
const terminal = new Set<PersistedWorkflowStatus>(["succeeded","failed","cancelled"]);
const allowed: Record<PersistedWorkflowStatus, readonly PersistedWorkflowStatus[]> = {
  queued:["running","cancelled"], running:["waiting_approval","succeeded","failed","cancelled"],
  waiting_approval:["queued","cancelled"], succeeded:[], failed:["queued"], cancelled:[]
};
function required(value:string,label:string):void { if(!value.trim()) throw new Error(label+" is required"); }
function validStatus(value:string): value is PersistedWorkflowStatus {
  return ["queued","running","waiting_approval","succeeded","failed","cancelled"].includes(value);
}
export class D1WorkflowRunRepository {
  constructor(private readonly db:D1WorkflowDatabase) {}
  async create(input:WorkflowRunInput):Promise<{created:boolean;id:string}> {
    for(const [v,l] of [[input.id,"Run id"],[input.workflowType,"Workflow type"],[input.idempotencyKey,"Idempotency key"],[input.createdAt,"Created at"]] as const) required(v,l);
    if(input.inputJson!==undefined){try{JSON.parse(input.inputJson);}catch{throw new Error("Workflow input must be valid JSON");}}
    const result=await this.db.prepare(
      "INSERT INTO workflow_runs (id, project_id, task_id, workflow_type, status, idempotency_key, input_json, created_at, updated_at) VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?) ON CONFLICT(idempotency_key) DO NOTHING"
    ).bind(input.id,input.projectId??null,input.taskId??null,input.workflowType,input.idempotencyKey,input.inputJson??null,input.createdAt,input.createdAt).run();
    if(!result.success) throw new Error("Workflow run insert failed");
    if((result.meta?.changes??0)===1) return {created:true,id:input.id};
    const existing=await this.db.prepare("SELECT id FROM workflow_runs WHERE idempotency_key = ?").bind(input.idempotencyKey).first<{id:string}>();
    if(!existing) throw new Error("Workflow run insert did not persist");
    return {created:false,id:existing.id};
  }
  async transition(input:WorkflowTransition):Promise<void> {
    for(const [v,l] of [[input.id,"Run id"],[input.at,"Transition time"]] as const) required(v,l);
    if(!validStatus(input.from)||!validStatus(input.to)||!allowed[input.from].includes(input.to)) throw new Error("Invalid workflow status transition");
    if(input.resultJson!==undefined){try{JSON.parse(input.resultJson);}catch{throw new Error("Workflow result must be valid JSON");}}
    if(input.errorCode!==undefined && input.errorCode.length>128) throw new Error("Workflow error code is too long");
    const finished=terminal.has(input.to);
    const result=await this.db.prepare(
      "UPDATE workflow_runs SET status = ?, result_json = ?, error_code = ?, started_at = CASE WHEN ? = 'running' AND started_at IS NULL THEN ? ELSE started_at END, finished_at = CASE WHEN ? = 1 THEN ? ELSE NULL END, updated_at = ? WHERE id = ? AND status = ?"
    ).bind(input.to,input.resultJson??null,input.errorCode??null,input.to,input.at,finished?1:0,input.at,input.at,input.id,input.from).run();
    if(!result.success) throw new Error("Workflow transition write failed");
    if((result.meta?.changes??0)!==1) throw new Error("Workflow run missing or status changed concurrently");
  }
  async getStatus(id:string):Promise<PersistedWorkflowStatus|null> {
    required(id,"Run id");
    const row=await this.db.prepare("SELECT status FROM workflow_runs WHERE id = ?").bind(id).first<{status:string}>();
    if(!row) return null;
    if(!validStatus(row.status)) throw new Error("Stored workflow status is invalid");
    return row.status;
  }
}
