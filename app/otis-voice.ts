export const OTIS_MAX_RECORDING_MS = 30_000;
export const OTIS_MIN_RECORDING_MS = 400;
export const OTIS_MAX_AUDIO_BYTES = 6 * 1024 * 1024;
export const OTIS_SPEECH_RATE = 0.92;
export const OTIS_SPEECH_PITCH = 0.78;
export const OTIS_VOICE_STORAGE_KEY = "otis-console:speech-voice:v1";

export type OtisSpeechVoice = Pick<
  SpeechSynthesisVoice,
  "default" | "lang" | "localService" | "name" | "voiceURI"
>;

type VoicePreferenceStorage = Pick<Storage, "getItem" | "setItem">;

const MALE_VOICE_NAME = /\b(?:aaron|alex|andrew|brian|bruce|christopher|daniel|david|eddy|eric|fred|george|gordon|guy|james|junior|mark|matthew|michael|paul|ralph|reed|richard|robert|rocko|roger|ryan|steffan|thomas|tom|william|male)\b/i;

export const OTIS_ACTIVITY_LABELS = {
  idle: "Ready for text or push-to-talk",
  "requesting-microphone": "Requesting microphone permission",
  listening: "Listening — click stop when finished",
  "processing-audio": "Processing captured audio",
  transcribing: "Transcribing spoken request",
  submitting: "Submitting transcript",
  thinking: "Otis is thinking",
  speaking: "Otis is speaking",
  error: "Voice interaction needs attention",
  unavailable: "Microphone unavailable",
} as const;

export type OtisActivity = keyof typeof OTIS_ACTIVITY_LABELS;

export const RECORDING_MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
] as const;

const SUPPORTED_AUDIO_TYPES = new Set([
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
]);

export function baseAudioMimeType(value: string) {
  return value.split(";", 1)[0].trim().toLowerCase();
}

export function isSupportedAudioMimeType(value: string) {
  return SUPPORTED_AUDIO_TYPES.has(baseAudioMimeType(value));
}

export function selectRecordingMimeType(
  isTypeSupported: (mimeType: string) => boolean,
) {
  return RECORDING_MIME_CANDIDATES.find((mimeType) => isTypeSupported(mimeType)) || "";
}

export function formatRecordingElapsed(milliseconds: number) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1_000));
  return `0:${String(seconds).padStart(2, "0")}`;
}

export function otisVoiceId(voice: OtisSpeechVoice) {
  return voice.voiceURI || `${voice.name}::${voice.lang}`;
}

function voicePreferenceScore(voice: OtisSpeechVoice) {
  const language = voice.lang.trim().toLowerCase();
  let score = 0;
  if (language === "en-us" || language.startsWith("en-us-")) score += 1_000;
  else if (language.startsWith("en")) score += 300;
  if (MALE_VOICE_NAME.test(voice.name)) score += 400;
  if (voice.default) score += 40;
  if (voice.localService) score += 10;
  return score;
}

export function orderOtisSpeechVoices<T extends OtisSpeechVoice>(voices: readonly T[]) {
  return [...voices].sort((left, right) => {
    const scoreDifference = voicePreferenceScore(right) - voicePreferenceScore(left);
    if (scoreDifference) return scoreDifference;
    const nameDifference = left.name.localeCompare(right.name);
    if (nameDifference) return nameDifference;
    return otisVoiceId(left).localeCompare(otisVoiceId(right));
  });
}

export function selectOtisSpeechVoice<T extends OtisSpeechVoice>(
  voices: readonly T[],
  selectedVoiceId = "",
) {
  const selected = voices.find((voice) => otisVoiceId(voice) === selectedVoiceId);
  return selected || orderOtisSpeechVoices(voices)[0] || null;
}

export function readOtisVoicePreference(storage: VoicePreferenceStorage) {
  try {
    return storage.getItem(OTIS_VOICE_STORAGE_KEY)?.trim() || "";
  } catch {
    return "";
  }
}

export function writeOtisVoicePreference(
  storage: VoicePreferenceStorage,
  voiceId: string,
) {
  try {
    storage.setItem(OTIS_VOICE_STORAGE_KEY, voiceId);
    return true;
  } catch {
    return false;
  }
}
