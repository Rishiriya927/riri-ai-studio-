import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const source = readFileSync(fileURLToPath(new URL("../packages/provider-gateway/src/elevenlabs-tts.ts", import.meta.url)), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }
}).outputText;
const adapter = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));

test("ElevenLabs cost estimate rounds up to the configured minor-unit rate", () => {
  assert.equal(adapter.estimateElevenLabsSpeechCost(1001, 7), 8);
  assert.equal(adapter.estimateElevenLabsSpeechCost(1000, 7), 7);
});

test("ElevenLabs cost estimate rejects invalid inputs", () => {
  assert.throws(() => adapter.estimateElevenLabsSpeechCost(0, 7), /invalid_speech_character_count/);
  assert.throws(() => adapter.estimateElevenLabsSpeechCost(100, 0), /invalid_provider_cost_configuration/);
});

test("ElevenLabs adapter sends the selected voice and returns bounded audio bytes", async () => {
  let captured;
  const bytes = await adapter.synthesizeElevenLabsSpeech(
    { apiKey: "test-key", costPerThousandCharactersMinor: 7, currency: "USD" },
    { text: "Hello RiRi", voiceId: "voice/123", outputFormat: "mp3" },
    async (url, init) => {
      captured = { url, init };
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "audio/mpeg" } });
    }
  );
  assert.deepEqual([...bytes], [1, 2, 3]);
  assert.match(captured.url, /voice%2F123/);
  assert.equal(captured.init.headers["xi-api-key"], "test-key");
  assert.deepEqual(JSON.parse(captured.init.body), { text: "Hello RiRi", model_id: "eleven_multilingual_v2" });
});

test("ElevenLabs adapter fails closed for provider errors and non-audio responses", async () => {
  const config = { apiKey: "test-key", costPerThousandCharactersMinor: 7, currency: "USD" };
  const input = { text: "Hello", voiceId: "voice-1", outputFormat: "mp3" };
  await assert.rejects(() => adapter.synthesizeElevenLabsSpeech(config, input, async () => new Response("secret", { status: 401 })), /elevenlabs_request_failed_401/);
  await assert.rejects(() => adapter.synthesizeElevenLabsSpeech(config, input, async () => new Response("not audio", { status: 200, headers: { "content-type": "application/json" } })), /elevenlabs_invalid_audio_response/);
});

test("ElevenLabs adapter rejects invalid request and oversized audio", async () => {
  const config = { apiKey: "test-key", costPerThousandCharactersMinor: 7, currency: "USD" };
  await assert.rejects(() => adapter.synthesizeElevenLabsSpeech(config, { text: " ", voiceId: "voice-1", outputFormat: "mp3" }, async () => new Response()), /invalid_elevenlabs_speech_request/);
  await assert.rejects(() => adapter.synthesizeElevenLabsSpeech(config, { text: "Hello", voiceId: "voice-1", outputFormat: "mp3" }, async () => new Response(new Uint8Array(20 * 1024 * 1024 + 1), { headers: { "content-type": "audio/mpeg" } })), /elevenlabs_audio_size_out_of_range/);
});
