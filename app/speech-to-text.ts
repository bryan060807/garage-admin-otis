import { OTIS_MAX_AUDIO_BYTES, baseAudioMimeType, isSupportedAudioMimeType } from "./otis-voice.ts";

export interface SpeechToTextProvider {
  transcribe(input: {
    audio: ArrayBuffer;
    mimeType: string;
    language?: string;
  }): Promise<{
    text: string;
    durationMs?: number;
    provider?: string;
  }>;
}

export class SpeechToTextError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

type ProviderOptions = {
  apiKey: string;
  endpoint: string;
  model: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

const MAX_PROVIDER_RESPONSE_BYTES = 64 * 1024;

function clean(value: unknown, max: number) {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max)
    : "";
}

function safeEndpoint(value: string) {
  try {
    const endpoint = new URL(value);
    if (
      endpoint.protocol !== "https:" ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash
    ) return null;
    return endpoint.toString();
  } catch {
    return null;
  }
}

function audioFilename(mimeType: string) {
  switch (baseAudioMimeType(mimeType)) {
    case "audio/ogg": return "otis-recording.ogg";
    case "audio/mp4": return "otis-recording.m4a";
    case "audio/mpeg":
    case "audio/mp3": return "otis-recording.mp3";
    case "audio/wav":
    case "audio/x-wav": return "otis-recording.wav";
    default: return "otis-recording.webm";
  }
}

export function createOpenAISpeechToTextProvider(options: ProviderOptions): SpeechToTextProvider {
  const endpoint = safeEndpoint(options.endpoint);
  if (!options.apiKey || !endpoint || !options.model) {
    throw new SpeechToTextError(
      "transcription_unavailable",
      "Voice transcription is not configured.",
      503,
    );
  }
  const fetchImpl = options.fetchImpl || fetch;
  const timeoutMs = Math.min(60_000, Math.max(5_000, options.timeoutMs || 30_000));

  return {
    async transcribe(input) {
      if (!input.audio.byteLength || input.audio.byteLength > OTIS_MAX_AUDIO_BYTES) {
        throw new SpeechToTextError("invalid_audio", "Recorded audio is empty or too large.", 400);
      }
      if (!isSupportedAudioMimeType(input.mimeType)) {
        throw new SpeechToTextError("unsupported_audio", "This audio format is not supported.", 415);
      }

      const form = new FormData();
      form.append("file", new Blob([input.audio], { type: input.mimeType }), audioFilename(input.mimeType));
      form.append("model", options.model);
      form.append("response_format", "json");
      if (input.language) form.append("language", input.language);

      let response: Response;
      try {
        response = await fetchImpl(endpoint, {
          method: "POST",
          headers: { Authorization: `Bearer ${options.apiKey}` },
          body: form,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw new SpeechToTextError(
          "transcription_unavailable",
          "Voice transcription could not be reached.",
          502,
        );
      }

      const declaredLength = Number(response.headers.get("content-length"));
      if (Number.isFinite(declaredLength) && declaredLength > MAX_PROVIDER_RESPONSE_BYTES) {
        throw new SpeechToTextError("invalid_provider_response", "Voice transcription returned an invalid response.", 502);
      }
      const body = await response.text();
      if (new TextEncoder().encode(body).byteLength > MAX_PROVIDER_RESPONSE_BYTES) {
        throw new SpeechToTextError("invalid_provider_response", "Voice transcription returned an invalid response.", 502);
      }
      if (!response.ok) {
        throw new SpeechToTextError("transcription_failed", "Voice transcription failed. Try recording again.", 502);
      }

      let payload: { text?: unknown; duration?: unknown };
      try {
        payload = JSON.parse(body) as { text?: unknown; duration?: unknown };
      } catch {
        throw new SpeechToTextError("invalid_provider_response", "Voice transcription returned an invalid response.", 502);
      }
      const text = clean(payload.text, 1_200);
      if (!text) {
        throw new SpeechToTextError("empty_transcript", "No speech could be transcribed. Try recording again.", 422);
      }
      const duration = typeof payload.duration === "number" && Number.isFinite(payload.duration)
        ? Math.max(0, Math.round(payload.duration * 1_000))
        : undefined;
      return { text, ...(duration === undefined ? {} : { durationMs: duration }), provider: "openai" };
    },
  };
}

export function configuredSpeechToTextProvider() {
  const rawTimeout = Number(process.env.OPENAI_TRANSCRIPTION_TIMEOUT_MS);
  return createOpenAISpeechToTextProvider({
    apiKey: clean(process.env.OPENAI_API_KEY || process.env.OpenAI_API_KEY, 300),
    endpoint: clean(process.env.OPENAI_TRANSCRIPTION_URL, 500),
    model: clean(process.env.OPENAI_TRANSCRIPTION_MODEL, 120),
    timeoutMs: Number.isFinite(rawTimeout) ? rawTimeout : undefined,
  });
}
