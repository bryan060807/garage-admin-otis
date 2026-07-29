import assert from "node:assert/strict";
import test from "node:test";

import {
  OTIS_ACTIVITY_LABELS,
  OTIS_MAX_AUDIO_BYTES,
  OTIS_MAX_RECORDING_MS,
  OTIS_MIN_RECORDING_MS,
  OTIS_SPEECH_PITCH,
  OTIS_SPEECH_RATE,
  OTIS_VOICE_STORAGE_KEY,
  baseAudioMimeType,
  formatRecordingElapsed,
  isSupportedAudioMimeType,
  orderOtisSpeechVoices,
  otisVoiceId,
  readOtisVoicePreference,
  selectOtisSpeechVoice,
  selectRecordingMimeType,
  writeOtisVoicePreference,
} from "../app/otis-voice.ts";

test("the shared Otis activity contract exposes every voice milestone", () => {
  assert.deepEqual(Object.keys(OTIS_ACTIVITY_LABELS), [
    "idle",
    "requesting-microphone",
    "listening",
    "processing-audio",
    "transcribing",
    "submitting",
    "thinking",
    "speaking",
    "error",
    "unavailable",
  ]);
});

test("recording policy is bounded and rejects unusably short capture", () => {
  assert.equal(OTIS_MAX_RECORDING_MS, 30_000);
  assert.equal(OTIS_MIN_RECORDING_MS, 400);
  assert.equal(OTIS_MAX_AUDIO_BYTES, 6 * 1024 * 1024);
});

test("browser recording MIME selection prefers Opus and degrades safely", () => {
  assert.equal(selectRecordingMimeType((type) => type === "audio/webm;codecs=opus"), "audio/webm;codecs=opus");
  assert.equal(selectRecordingMimeType((type) => type === "audio/mp4"), "audio/mp4");
  assert.equal(selectRecordingMimeType(() => false), "");
  assert.equal(baseAudioMimeType("Audio/WebM;codecs=opus"), "audio/webm");
  assert.equal(isSupportedAudioMimeType("audio/webm;codecs=opus"), true);
  assert.equal(isSupportedAudioMimeType("text/plain"), false);
});

test("elapsed recording time is readable", () => {
  assert.equal(formatRecordingElapsed(0), "0:00");
  assert.equal(formatRecordingElapsed(1_001), "0:02");
  assert.equal(formatRecordingElapsed(30_000), "0:30");
});

const voices = [
  { voiceURI: "samantha", name: "Samantha", lang: "en-US", default: true, localService: true },
  { voiceURI: "daniel", name: "Daniel", lang: "en-GB", default: false, localService: true },
  { voiceURI: "david", name: "Microsoft David", lang: "en-US", default: false, localService: true },
  { voiceURI: "pierre", name: "Pierre", lang: "fr-FR", default: false, localService: true },
];

test("Otis speech defaults use the requested measured delivery", () => {
  assert.equal(OTIS_SPEECH_RATE, 0.92);
  assert.equal(OTIS_SPEECH_PITCH, 0.78);
});

test("voice selection prefers a male-sounding en-US browser voice", () => {
  assert.equal(selectOtisSpeechVoice(voices)?.voiceURI, "david");
  assert.deepEqual(orderOtisSpeechVoices(voices).map((voice) => voice.voiceURI), [
    "david",
    "samantha",
    "daniel",
    "pierre",
  ]);
});

test("an available operator selection wins and stale selections fall back safely", () => {
  assert.equal(selectOtisSpeechVoice(voices, "samantha")?.voiceURI, "samantha");
  assert.equal(selectOtisSpeechVoice(voices, "missing")?.voiceURI, "david");
  assert.equal(selectOtisSpeechVoice([], "missing"), null);
  assert.equal(otisVoiceId({ ...voices[0], voiceURI: "" }), "Samantha::en-US");
});

test("voice preference stays in local browser storage and storage failures are non-fatal", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  assert.equal(writeOtisVoicePreference(storage, "david"), true);
  assert.equal(values.get(OTIS_VOICE_STORAGE_KEY), "david");
  assert.equal(readOtisVoicePreference(storage), "david");

  const blockedStorage = {
    getItem: () => { throw new Error("blocked"); },
    setItem: () => { throw new Error("blocked"); },
  };
  assert.equal(readOtisVoicePreference(blockedStorage), "");
  assert.equal(writeOtisVoicePreference(blockedStorage, "david"), false);
});
