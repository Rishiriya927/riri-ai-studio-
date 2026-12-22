export type TaskStatus = "queued" | "running" | "succeeded" | "failed" | "awaiting_approval" | "cancelled";
export type OutputType = "text" | "json" | "image" | "video" | "audio" | "file";
export type ApprovalKind = "spend" | "publish" | "outreach" | "finance" | "permission_change" | "production_deploy";

export interface AgentTask {
  id: string;
  objective: string;
  projectId?: string;
  requestedBy: string;
  budgetLimitMinor?: number;
  currency?: string;
  approvalKind?: ApprovalKind;
  metadata?: Record<string, unknown>;
}

export interface AgentResult {
  taskId: string;
  agentId: string;
  status: TaskStatus;
  outputType: OutputType;
  output?: unknown;
  qualityScore?: number;
  estimatedCostMinor?: number;
  currency?: string;
  requiresApproval: boolean;
  errors?: string[];
}

export interface AgentContext {
  task: AgentTask;
  now: string;
  attempt: number;
}

export interface Agent {
  id: string;
  capabilities: string[];
  execute(context: AgentContext): Promise<AgentResult>;
}

export interface ApprovalRequest {
  taskId: string;
  kind: ApprovalKind;
  reason: string;
  requestedAt: string;
}

export interface WorkflowEvent {
  taskId: string;
  type: "started" | "agent_completed" | "approval_required" | "failed" | "completed";
  at: string;
  detail?: string;
}
