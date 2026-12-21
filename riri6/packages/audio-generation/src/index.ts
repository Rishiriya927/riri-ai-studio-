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
