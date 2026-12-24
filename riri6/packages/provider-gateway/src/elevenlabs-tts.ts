export interface ElevenLabsSpeechConfig {
  apiKey: string;
  costPerThousandCharactersMinor: number;
  currency: string;
}

export interface ElevenLabsSpeechInput {
  text: string;
  voiceId: string;
  outputFormat: "mp3";
}

export function estimateElevenLabsSpeechCost(
  characterCount: number,
  costPerThousandCharactersMinor: number
): number {
  if (!Number.isSafeInteger(characterCount) || characterCount < 1 || characterCount > 10_000) {
    throw new TypeError("invalid_speech_character_count");
  }
  if (!Number.isSafeInteger(costPerThousandCharactersMinor) || costPerThousandCharactersMinor < 1) {
    throw new TypeError("invalid_provider_cost_configuration");
  }
  return Math.ceil(characterCount * costPerThousandCharactersMinor / 1000);
}

/**
 * Explicit ElevenLabs TTS adapter. Cost is estimated from an owner-configured
 * conservative rate; no automatic provider fallback is attempted. The caller
 * must consume a server-side owner approval immediately before invoking this.
 */
export async function synthesizeElevenLabsSpeech(
  config: ElevenLabsSpeechConfig,
  input: ElevenLabsSpeechInput,
  fetcher: typeof fetch = fetch
): Promise<Uint8Array> {
  if (!config.apiKey.trim()) throw new Error("elevenlabs_not_configured");
  if (!/^[A-Z]{3}$/.test(config.currency)) throw new Error("invalid_provider_currency");
  if (!input.voiceId.trim() || !input.text.trim() || input.text.length > 10_000 || input.outputFormat !== "mp3") {
    throw new TypeError("invalid_elevenlabs_speech_request");
  }

  const url = "https://api.elevenlabs.io/v1/text-to-speech/" +
    encodeURIComponent(input.voiceId) + "?output_format=mp3_44100_128";
  const response = await fetcher(url, {
    method: "POST",
    headers: {
      "xi-api-key": config.apiKey,
      "content-type": "application/json",
      "accept": "audio/mpeg"
    },
    body: JSON.stringify({ text: input.text, model_id: "eleven_multilingual_v2" })
  });
  if (!response.ok) {
    // Do not expose provider response bodies, which may contain account details.
    throw new Error("elevenlabs_request_failed_" + response.status);
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("audio/")) {
    throw new Error("elevenlabs_invalid_audio_response");
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > 20 * 1024 * 1024) {
    throw new Error("elevenlabs_audio_size_out_of_range");
  }
  return bytes;
}
