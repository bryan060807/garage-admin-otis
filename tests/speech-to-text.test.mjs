import assert from "node:assert/strict";
import test from "node:test";

import {
  SpeechToTextError,
  createOpenAISpeechToTextProvider,
} from "../app/speech-to-text.ts";

const options = {
  apiKey: "test-only-key",
  endpoint: "https://speech.example.test/v1/audio/transcriptions",
  model: "test-transcription-model",
};

test("the OpenAI transcription adapter submits bounded multipart audio and normalizes text", async () => {
  let observedBody = null;
  const provider = createOpenAISpeechToTextProvider({
    ...options,
    fetchImpl: async (_url, init) => {
      observedBody = init?.body;
      return Response.json({ text: "  Check the selected service.  ", duration: 1.25 });
    },
  });
  const result = await provider.transcribe({
    audio: new Uint8Array(512).buffer,
    mimeType: "audio/webm;codecs=opus",
  });

  assert.ok(observedBody instanceof FormData);
  assert.ok(observedBody.get("file") instanceof File);
  assert.equal(observedBody.get("file").name, "otis-recording.webm");
  assert.equal(observedBody.get("model"), options.model);
  assert.deepEqual(result, {
    text: "Check the selected service.",
    durationMs: 1_250,
    provider: "openai",
  });
});

test("the transcription adapter rejects unsupported audio before provider contact", async () => {
  let called = false;
  const provider = createOpenAISpeechToTextProvider({
    ...options,
    fetchImpl: async () => {
      called = true;
      return Response.json({ text: "unused" });
    },
  });
  await assert.rejects(
    provider.transcribe({ audio: new Uint8Array(512).buffer, mimeType: "text/plain" }),
    (error) => error instanceof SpeechToTextError && error.code === "unsupported_audio" && error.status === 415,
  );
  assert.equal(called, false);
});

test("provider failures return sanitized errors without provider response details", async () => {
  const provider = createOpenAISpeechToTextProvider({
    ...options,
    fetchImpl: async () => Response.json(
      { error: { message: "provider-internal-secret-detail" } },
      { status: 429 },
    ),
  });
  await assert.rejects(
    provider.transcribe({ audio: new Uint8Array(512).buffer, mimeType: "audio/webm" }),
    (error) => {
      assert.ok(error instanceof SpeechToTextError);
      assert.equal(error.code, "transcription_failed");
      assert.doesNotMatch(error.message, /provider-internal/i);
      return true;
    },
  );
});

test("missing or unsafe provider configuration fails closed", () => {
  assert.throws(
    () => createOpenAISpeechToTextProvider({ ...options, endpoint: "http://speech.example.test/transcribe" }),
    (error) => error instanceof SpeechToTextError && error.code === "transcription_unavailable",
  );
  assert.throws(
    () => createOpenAISpeechToTextProvider({ ...options, model: "" }),
    (error) => error instanceof SpeechToTextError && error.status === 503,
  );
});
