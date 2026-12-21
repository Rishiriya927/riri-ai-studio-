export type VideoOperation = "text_to_video" | "image_to_video" | "video_extend";
export type VideoJobStatus = "queued" | "submitted" | "processing" | "succeeded" | "failed" | "cancelled";

export interface VideoGenerationRequest {
  id: string;
  projectId: string;
  sceneId: string;
  operation: VideoOperation;
  prompt: string;
  durationSeconds: number;
  resolution: "720p" | "1080p";
  providerId: string;
  idempotencyKey: string;
  maxCostMinor: number;
  currency: string;
}

export interface VideoJob {
  requestId: string;
  providerId: string;
  providerJobId?: string;
  status: VideoJobStatus;
  attempts: number;
  createdAt: string;
  updatedAt: string;
  outputAssetId?: string;
  errorCode?: string;
}

export interface VideoProviderAdapter {
  id: string;
  supportedOperations: VideoOperation[];
  submit(request: VideoGenerationRequest): Promise<{ providerJobId: string }>;
  getStatus(providerJobId: string): Promise<{ status: VideoJobStatus; outputAssetId?: string; errorCode?: string }>;
}

const terminal = new Set<VideoJobStatus>(["succeeded", "failed", "cancelled"]);
const transitions: Record<VideoJobStatus, VideoJobStatus[]> = {
  queued: ["submitted", "cancelled", "failed"],
  submitted: ["processing", "succeeded", "failed", "cancelled"],
  processing: ["processing", "succeeded", "failed", "cancelled"],
  succeeded: [], failed: [], cancelled: []
};

export function validateVideoRequest(request: VideoGenerationRequest): void {
  if (![request.id, request.projectId, request.sceneId, request.prompt, request.providerId, request.idempotencyKey].every(v => typeof v === "string" && v.trim())) {
    throw new Error("Request, project, scene, prompt, provider and idempotency key are required");
  }
  if (!Number.isSafeInteger(request.durationSeconds) || request.durationSeconds < 1 || request.durationSeconds > 180) {
    throw new Error("Clip duration must be between 1 and 180 seconds");
  }
  if (!Number.isSafeInteger(request.maxCostMinor) || request.maxCostMinor < 0) {
    throw new Error("Maximum cost must be a non-negative safe integer");
  }
  if (!/^[A-Z]{3}$/.test(request.currency)) throw new Error("Currency must be a 3-letter uppercase code");
}

export function transitionVideoJob(job: VideoJob, next: VideoJobStatus, now = new Date().toISOString()): VideoJob {
  if (!transitions[job.status].includes(next)) throw new Error(`Invalid video job transition: ${job.status} -> ${next}`);
  if (next === "succeeded" && !job.outputAssetId) {
    throw new Error("A succeeded job must have an output asset id");
  }
  return { ...job, status: next, updatedAt: now };
}

export function retryVideoJob(job: VideoJob, maxAttempts: number): VideoJob {
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1) throw new Error("Maximum attempts must be positive");
  if (job.status !== "failed" || job.attempts >= maxAttempts) throw new Error("Job is not eligible for retry");
  return { ...job, status: "queued", attempts: job.attempts + 1, providerJobId: undefined, errorCode: undefined, updatedAt: new Date().toISOString() };
}

export class VideoGenerationCoordinator {
  private readonly providers = new Map<string, VideoProviderAdapter>();
  private readonly idempotency = new Map<string, string>();

  register(adapter: VideoProviderAdapter): void {
    if (!adapter.id.trim() || this.providers.has(adapter.id)) throw new Error("Provider id must be unique and non-empty");
    this.providers.set(adapter.id, adapter);
  }

  prepare(request: VideoGenerationRequest): { request: VideoGenerationRequest; adapter: VideoProviderAdapter } {
    validateVideoRequest(request);
    const adapter = this.providers.get(request.providerId);
    if (!adapter) throw new Error("Requested provider is not registered");
    if (!adapter.supportedOperations.includes(request.operation)) throw new Error("Provider does not support this operation");
    const prior = this.idempotency.get(request.idempotencyKey);
    if (prior && prior !== request.id) throw new Error("Idempotency key already belongs to a different request");
    this.idempotency.set(request.idempotencyKey, request.id);
    return { request, adapter };
  }
}
