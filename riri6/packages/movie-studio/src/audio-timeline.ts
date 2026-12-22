export type AudioTrackKind = "dialogue" | "narration" | "music" | "sound_effect" | "subtitle";
export interface AudioTrack {
  id: string; kind: AudioTrackKind; language: string; assetId: string;
  startMs: number; durationMs: number; gainMilliDb: number; muted: boolean;
}
export interface MovieTimeline { id: string; projectId: string; durationMs: number; tracks: AudioTrack[]; }
export function validateTimeline(timeline: MovieTimeline): void {
  if (!timeline.id.trim() || !timeline.projectId.trim()) throw new Error("Timeline and project ids are required");
  if (!Number.isSafeInteger(timeline.durationMs) || timeline.durationMs <= 0) throw new Error("Timeline duration must be positive");
  const ids = new Set<string>();
  for (const track of timeline.tracks) {
    if (!track.id.trim() || !track.assetId.trim() || !track.language.trim()) throw new Error("Track id, asset and language are required");
    if (ids.has(track.id)) throw new Error("Track ids must be unique");
    ids.add(track.id);
    if (!Number.isSafeInteger(track.startMs) || track.startMs < 0 ||
        !Number.isSafeInteger(track.durationMs) || track.durationMs <= 0 ||
        track.startMs + track.durationMs > timeline.durationMs) throw new Error("Track timing is outside the movie timeline");
    if (!Number.isSafeInteger(track.gainMilliDb) || track.gainMilliDb < -60000 || track.gainMilliDb > 12000) {
      throw new Error("Track gain must be between -60 dB and +12 dB");
    }
  }
}
export function tracksForLanguage(timeline: MovieTimeline, language: string): AudioTrack[] {
  validateTimeline(timeline);
  return timeline.tracks.filter(track => track.language.toLowerCase() === language.toLowerCase());
}
export function estimateTimelineExport(timeline: MovieTimeline, bitrateKbps: number): { durationSeconds: number; estimatedBytes: number } {
  validateTimeline(timeline);
  if (!Number.isSafeInteger(bitrateKbps) || bitrateKbps < 64 || bitrateKbps > 100000) throw new Error("Bitrate must be between 64 and 100000 kbps");
  const durationSeconds = timeline.durationMs / 1000;
  return { durationSeconds, estimatedBytes: Math.ceil(durationSeconds * bitrateKbps * 1000 / 8) };
}
