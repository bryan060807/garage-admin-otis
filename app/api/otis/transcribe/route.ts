import { assertSameOrigin, garageApiErrorResponse, requireGarageOperator } from "../../../garage-api.ts";
import { OTIS_MAX_AUDIO_BYTES, isSupportedAudioMimeType } from "../../../otis-voice.ts";
import { SpeechToTextError, configuredSpeechToTextProvider } from "../../../speech-to-text.ts";

export const dynamic = "force-dynamic";

const MAX_MULTIPART_BYTES = OTIS_MAX_AUDIO_BYTES + 64 * 1024;
const MIN_AUDIO_BYTES = 256;
const LANGUAGE = /^[A-Za-z]{2,3}(?:-[A-Za-z]{2})?$/;
const WINDOW_MS = 10 * 60 * 1_000;
const MAX_REQUESTS = 12;
const requestBuckets = new Map<string, number[]>();

function rateLimited(request: Request) {
  const identity = request.headers.get("cf-connecting-ip") || "unknown";
  const now = Date.now();
  const recent = (requestBuckets.get(identity) || []).filter((time) => now - time < WINDOW_MS);
  if (recent.length >= MAX_REQUESTS) return true;
  recent.push(now);
  requestBuckets.set(identity, recent);
  if (requestBuckets.size > 1_000) {
    const oldestIdentity = requestBuckets.keys().next().value;
    if (oldestIdentity && oldestIdentity !== identity) requestBuckets.delete(oldestIdentity);
  }
  return false;
}

function errorResponse(code: string, message: string, status: number) {
  return Response.json(
    { error: { code, message } },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  try {
    await requireGarageOperator();
    assertSameOrigin(request);
  } catch (error) {
    return garageApiErrorResponse(error);
  }
  if (rateLimited(request)) {
    return errorResponse("rate_limited", "Too many voice requests. Wait a moment and try again.", 429);
  }

  const contentType = request.headers.get("content-type") || "";
  if (!/^multipart\/form-data\s*;/i.test(contentType)) {
    return errorResponse("invalid_content_type", "Voice transcription requires a multipart audio upload.", 415);
  }
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_MULTIPART_BYTES) {
    return errorResponse("audio_too_large", "Recorded audio exceeds the upload limit.", 413);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return errorResponse("invalid_upload", "Recorded audio upload is malformed.", 400);
  }
  const fields = Array.from(form.keys());
  if (fields.some((field) => field !== "audio" && field !== "language") || form.getAll("audio").length !== 1 || form.getAll("language").length > 1) {
    return errorResponse("invalid_upload", "Recorded audio upload contains unsupported fields.", 400);
  }

  const audio = form.get("audio");
  if (!(audio instanceof File) || audio.size < MIN_AUDIO_BYTES) {
    return errorResponse("empty_audio", "The recording is empty or too short to transcribe.", 400);
  }
  if (audio.size > OTIS_MAX_AUDIO_BYTES) {
    return errorResponse("audio_too_large", "Recorded audio exceeds the upload limit.", 413);
  }
  if (!isSupportedAudioMimeType(audio.type)) {
    return errorResponse("unsupported_audio", "This audio format is not supported.", 415);
  }
  const languageValue = form.get("language");
  const language = typeof languageValue === "string" && languageValue.trim()
    ? languageValue.trim()
    : undefined;
  if (language && !LANGUAGE.test(language)) {
    return errorResponse("invalid_language", "Transcription language is invalid.", 400);
  }

  try {
    const transcript = await configuredSpeechToTextProvider().transcribe({
      audio: await audio.arrayBuffer(),
      mimeType: audio.type,
      language,
    });
    return Response.json(
      { transcript },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof SpeechToTextError) {
      return errorResponse(error.code, error.message, error.status);
    }
    return errorResponse("transcription_failed", "Voice transcription failed safely.", 502);
  }
}
