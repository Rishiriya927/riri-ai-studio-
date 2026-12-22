export interface PublishingMetadataInput {
  title: string;
  description: string;
  keywords: string[];
  language: string;
  audience: string;
  chapters?: Array<{ timeSeconds: number; title: string }>;
  subtitles?: Array<{ language: string; assetId: string }>;
  thumbnailAssetId?: string;
  visibility: "private" | "unlisted" | "public";
}

export interface PublishingChecklist {
  ready: boolean;
  blockers: string[];
  warnings: string[];
}

export interface PublishApprovalRequest {
  projectId: string;
  channelId: string;
  metadata: PublishingMetadataInput;
  requestedBy: string;
  approvalId: string;
}

export function validatePublishingMetadata(input: PublishingMetadataInput): void {
  if (!input.title.trim() || input.title.length > 100) throw new Error("Title is required and must be at most 100 characters");
  if (!input.description.trim() || input.description.length > 5000) throw new Error("Description is required and must be at most 5000 characters");
  if (!input.language.trim() || !input.audience.trim()) throw new Error("Language and audience are required");
  if (input.keywords.length > 30 || input.keywords.some(word => !word.trim() || word.length > 100)) {
    throw new Error("Provide at most 30 non-empty keywords of up to 100 characters each");
  }
  const chapters = input.chapters ?? [];
  let previous = -1;
  for (const chapter of chapters) {
    if (!Number.isSafeInteger(chapter.timeSeconds) || chapter.timeSeconds < 0 || chapter.timeSeconds <= previous || !chapter.title.trim()) {
      throw new Error("Chapters must have increasing non-negative timestamps and titles");
    }
    previous = chapter.timeSeconds;
  }
  for (const subtitle of input.subtitles ?? []) {
    if (!subtitle.language.trim() || !subtitle.assetId.trim()) throw new Error("Subtitle language and asset id are required");
  }
}

export function buildPublishingChecklist(input: PublishingMetadataInput, hasApprovedMedia: boolean, channelConnected: boolean): PublishingChecklist {
  validatePublishingMetadata(input);
  const blockers: string[] = [];
  const warnings: string[] = [];
  if (!hasApprovedMedia) blockers.push("Final media asset has not been approved");
  if (!channelConnected) blockers.push("Publishing channel is not connected");
  if (!input.thumbnailAssetId) warnings.push("Thumbnail asset has not been assigned");
  if (!(input.subtitles?.length)) warnings.push("No subtitle tracks are attached");
  return { ready: blockers.length === 0, blockers, warnings };
}

/** Creates a review payload only. It never calls a publishing provider. */
export function createPublishApprovalRequest(input: PublishApprovalRequest): PublishApprovalRequest {
  if (![input.projectId, input.channelId, input.requestedBy, input.approvalId].every(value => value.trim())) {
    throw new Error("Project, channel, requester and approval id are required");
  }
  validatePublishingMetadata(input.metadata);
  if (input.metadata.visibility === "public") {
    // Public visibility is intentionally represented as an approval-gated request.
  }
  return structuredClone(input);
}
