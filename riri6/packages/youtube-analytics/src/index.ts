export interface VideoAnalyticsSnapshot {
  videoId: string; capturedAt: string; views: number; watchTimeMinutes: number;
  impressions: number; clicks: number; likes: number; comments: number; subscribersGained: number;
}
export interface VideoPerformance {
  ctr: number; averageViewDurationSeconds: number; engagementRate: number; notes: string[];
}
export function analyzeVideoPerformance(snapshot: VideoAnalyticsSnapshot, durationSeconds?: number): VideoPerformance {
  if (!snapshot.videoId.trim() || !Number.isFinite(Date.parse(snapshot.capturedAt))) throw new Error("Video id and valid capture time are required");
  for (const [key, value] of Object.entries(snapshot)) {
    if (["videoId", "capturedAt"].includes(key)) continue;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error(`${key} must be a non-negative integer`);
  }
  if (durationSeconds !== undefined && (!Number.isSafeInteger(durationSeconds) || durationSeconds <= 0)) throw new Error("Video duration must be positive");
  const ctr = snapshot.impressions ? snapshot.clicks / snapshot.impressions : 0;
  const averageViewDurationSeconds = snapshot.views ? snapshot.watchTimeMinutes * 60 / snapshot.views : 0;
  const engagementRate = snapshot.views ? (snapshot.likes + snapshot.comments) / snapshot.views : 0;
  const notes: string[] = [];
  if (!snapshot.impressions) notes.push("No impression data: click-through rate cannot be assessed.");
  if (!snapshot.views) notes.push("No view data: average view duration and engagement rate cannot be assessed.");
  if (durationSeconds && averageViewDurationSeconds > durationSeconds) notes.push("Average view duration exceeds supplied video duration; verify analytics inputs.");
  return { ctr, averageViewDurationSeconds, engagementRate, notes };
}
export function compareSnapshots(current: VideoAnalyticsSnapshot, previous: VideoAnalyticsSnapshot): { viewsDelta: number; watchTimeDelta: number; subscribersDelta: number } {
  if (current.videoId !== previous.videoId) throw new Error("Snapshots must refer to the same video");
  return {
    viewsDelta: current.views - previous.views,
    watchTimeDelta: current.watchTimeMinutes - previous.watchTimeMinutes,
    subscribersDelta: current.subscribersGained - previous.subscribersGained
  };
}
