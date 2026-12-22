export type SpeechLanguage = "en" | "hi";
export type SpeechJobStatus = "queued" | "submitted" | "processing" | "succeeded" | "failed" | "cancelled";

export interface SpeechGenerationRequest {
  id: string;
  projectId: string;
  language: SpeechLanguage;
  text: string;
  providerId: string;
  voiceId: string;
  idempotencyKey: string;
  maxCostMinor: number;
  currency: string;
  outputFormat: "mp3" | "wav" | "opus";
}

export interface SpeechGenerationApproval {
  requestId: string;
  requestFingerprint: string;
  approvedBy: string;
  approvedAt: string;
  expiresAt: string;
  maxCostMinor: number;
  currency: string;
}

export function speechRequestFingerprint(request: SpeechGenerationRequest): string {
  validateSpeechRequest(request);
  return JSON.stringify([request.projectId,request.language,request.text,request.providerId,request.voiceId,request.maxCostMinor,request.currency,request.outputFormat]);
}

/** Pure approval gate. It never calls a provider or submits speech. */
export function authorizeSpeechGeneration(
  request: SpeechGenerationRequest,
  approval: SpeechGenerationApproval,
  estimatedCostMinor: number,
  now = Date.now()
): { authorized: true; requestFingerprint: string; approvedMaximumCostMinor: number } {
  const fingerprint = speechRequestFingerprint(request);
  if (!approval || approval.requestId !== request.id || approval.requestFingerprint !== fingerprint) {
    throw new Error("Owner approval does not match this exact speech request");
  }
  if (!approval.approvedBy?.trim()) throw new Error("An identified owner approval is required");
  const approvedAt = Date.parse(approval.approvedAt);
  const expiresAt = Date.parse(approval.expiresAt);
  if (!Number.isFinite(approvedAt) || !Number.isFinite(expiresAt) || approvedAt > now || expiresAt <= now || expiresAt <= approvedAt) {
    throw new Error("Owner approval is invalid, not yet active or expired");
  }
  if (!Number.isSafeInteger(approval.maxCostMinor) || approval.maxCostMinor < 0 || approval.maxCostMinor > request.maxCostMinor) {
    throw new Error("Approved maximum cost is invalid or exceeds the request limit");
  }
  if (approval.currency !== request.currency) throw new Error("Approval currency does not match the request currency");
  if (!Number.isSafeInteger(estimatedCostMinor) || estimatedCostMinor < 0) {
    throw new Error("A reliable non-negative cost estimate is required before generation");
  }
  if (estimatedCostMinor > approval.maxCostMinor || estimatedCostMinor > request.maxCostMinor) {
    throw new Error("Estimated speech cost exceeds the owner-approved maximum");
  }
  return { authorized: true, requestFingerprint: fingerprint, approvedMaximumCostMinor: approval.maxCostMinor };
}

/** In-memory single-use guard for tests and request orchestration. Production must persist consumption atomically in D1. */
export class SpeechApprovalRegistry {
  private readonly consumed = new Set<string>();
  consume(request: SpeechGenerationRequest, approval: SpeechGenerationApproval, estimatedCostMinor: number, now = Date.now()): { authorized: true; requestFingerprint: string; approvedMaximumCostMinor: number } {
    if (this.consumed.has(approval.requestId)) throw new Error("Owner approval has already been consumed");
    const result = authorizeSpeechGeneration(request, approval, estimatedCostMinor, now);
    this.consumed.add(approval.requestId);
    return result;
  }
  hasConsumed(requestId: string): boolean {
    return this.consumed.has(requestId);
  }
}

export interface SpeechJob {
  requestId: string;
  providerId: string;
  providerJobId?: string;
  status: SpeechJobStatus;
  createdAt: string;
  updatedAt: string;
  outputAssetId?: string;
  errorCode?: string;
}

export interface SpeechProviderAdapter {
  readonly id: string;
  readonly supportedLanguages: SpeechLanguage[];
  submit(request: SpeechGenerationRequest): Promise<{ providerJobId: string; estimatedCostMinor?: number; currency?: string }>;
  getStatus(providerJobId: string): Promise<{ status: SpeechJobStatus; outputAssetId?: string; errorCode?: string }>;
}

const transitions: Record<SpeechJobStatus, SpeechJobStatus[]> = {
  queued: ["submitted", "failed", "cancelled"],
  submitted: ["processing", "succeeded", "failed", "cancelled"],
  processing: ["processing", "succeeded", "failed", "cancelled"],
  succeeded: [], failed: [], cancelled: []
};

export function validateSpeechRequest(request: SpeechGenerationRequest): void {
  if (![request.id,request.projectId,request.text,request.providerId,request.voiceId,request.idempotencyKey].every(value=>typeof value==="string"&&value.trim())) {
    throw new Error("Speech request, project, text, provider, voice and idempotency key are required");
  }
  if (request.text.length>10000) throw new Error("Speech text must not exceed 10000 characters");
  if (request.language!=="en"&&request.language!=="hi") throw new Error("Only English and Hindi are supported");
  if (!Number.isSafeInteger(request.maxCostMinor)||request.maxCostMinor<0) throw new Error("Maximum cost must be a non-negative safe integer");
  if (!/^[A-Z]{3}$/.test(request.currency)) throw new Error("Currency must be a 3-letter uppercase code");
  if (!["mp3","wav","opus"].includes(request.outputFormat)) throw new Error("Unsupported speech output format");
}

export function transitionSpeechJob(job: SpeechJob,next:SpeechJobStatus,now=new Date().toISOString()):SpeechJob {
  if(!transitions[job.status].includes(next)) throw new Error(`Invalid speech job transition: ${job.status} -> ${next}`);
  if(next==="succeeded"&&!job.outputAssetId) throw new Error("A succeeded speech job must have an output asset id");
  return {...job,status:next,updatedAt:now};
}

/** Explicit provider selection only. No fallback and no paid call occurs in prepare(). */
export class SpeechGenerationCoordinator {
  private readonly providers=new Map<string,SpeechProviderAdapter>();
  private readonly keys=new Map<string,{requestId:string;fingerprint:string}>();
  register(adapter:SpeechProviderAdapter):void {
    if(!adapter.id.trim()||this.providers.has(adapter.id)) throw new Error("Provider id must be unique and non-empty");
    this.providers.set(adapter.id,adapter);
  }
  prepare(request:SpeechGenerationRequest):{request:SpeechGenerationRequest;adapter:SpeechProviderAdapter} {
    validateSpeechRequest(request);
    const adapter=this.providers.get(request.providerId);
    if(!adapter) throw new Error("Requested speech provider is not registered");
    if(!adapter.supportedLanguages.includes(request.language)) throw new Error("Provider does not support the requested language");
    const fingerprint=JSON.stringify([request.projectId,request.language,request.text,request.providerId,request.voiceId,request.maxCostMinor,request.currency,request.outputFormat]);
    const prior=this.keys.get(request.idempotencyKey);
    if(prior&&(prior.requestId!==request.id||prior.fingerprint!==fingerprint)) throw new Error("Idempotency key already belongs to a different speech request");
    this.keys.set(request.idempotencyKey,{requestId:request.id,fingerprint});
    return {request,adapter};
  }
}
