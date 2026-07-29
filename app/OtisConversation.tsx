"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  OTIS_ACTIVITY_LABELS,
  OTIS_MAX_RECORDING_MS,
  OTIS_MIN_RECORDING_MS,
  OTIS_SPEECH_PITCH,
  OTIS_SPEECH_RATE,
  formatRecordingElapsed,
  orderOtisSpeechVoices,
  otisVoiceId,
  readOtisVoicePreference,
  selectOtisSpeechVoice,
  selectRecordingMimeType,
  writeOtisVoicePreference,
  type OtisActivity,
} from "./otis-voice";

type Message = { role: "user" | "assistant"; content: string };
type ServiceContext = { displayName: string; condition: string; activity?: string; warnings?: string[] };
type TranscriptionResponse = {
  transcript?: { text?: string };
  error?: string | { code?: string; message?: string };
};

const STARTER: Message = {
  role: "assistant",
  content: "You’re on shift. I’m watching the machine floor. Ask me what needs attention, what the evidence says, or what I recommend next.",
};
const SUGGESTIONS = ["What needs attention?", "Give me the short version.", "What should we inspect next?"];
const CAPTURE_PHASES = new Set<OtisActivity>([
  "requesting-microphone",
  "listening",
  "processing-audio",
  "transcribing",
]);

function currentTimeMs() {
  return Date.now();
}

function responseError(payload: TranscriptionResponse, fallback: string) {
  if (typeof payload.error === "string") return payload.error;
  return payload.error?.message || fallback;
}

export default function OtisConversation({
  service,
  onClose,
  onActivityChange,
}: {
  service: ServiceContext;
  onClose: () => void;
  onActivityChange?: (activity: OtisActivity) => void;
}) {
  const [messages, setMessages] = useState<Message[]>([STARTER]);
  const [input, setInput] = useState("");
  const [activity, setActivity] = useState<OtisActivity>("idle");
  const [connection, setConnection] = useState<"checking" | "online" | "offline">("checking");
  const [voiceError, setVoiceError] = useState("");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [microphoneSupported, setMicrophoneSupported] = useState<boolean | null>(null);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [speechVoices, setSpeechVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceId, setSelectedVoiceId] = useState("");
  const [spokenResponses, setSpokenResponses] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordingStartedRef = useRef(0);
  const recordingCancelledRef = useRef(false);
  const elapsedTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const maximumTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transcriptionAbortRef = useRef<AbortController | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  const thinking = activity === "submitting" || activity === "thinking";
  const captureActive = CAPTURE_PHASES.has(activity);
  const controlsBusy = captureActive || thinking;
  const selectedSpeechVoice = selectOtisSpeechVoice(speechVoices, selectedVoiceId);

  useEffect(() => {
    onActivityChange?.(activity);
  }, [activity, onActivityChange]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, thinking]);

  useEffect(() => {
    let removeVoiceListener = () => {};
    const timer = window.setTimeout(() => {
      const recorderAvailable = typeof MediaRecorder !== "undefined";
      const microphoneAvailable = Boolean(navigator.mediaDevices?.getUserMedia);
      const supported = recorderAvailable && microphoneAvailable;
      const canSpeak = "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
      setMicrophoneSupported(supported);
      setSpeechSupported(canSpeak);
      if (canSpeak) {
        const refreshVoices = () => {
          setSpeechVoices(orderOtisSpeechVoices(window.speechSynthesis.getVoices()));
        };
        try {
          setSelectedVoiceId(readOtisVoicePreference(window.localStorage));
        } catch {
          setSelectedVoiceId("");
        }
        refreshVoices();
        window.speechSynthesis.addEventListener("voiceschanged", refreshVoices);
        removeVoiceListener = () => window.speechSynthesis.removeEventListener("voiceschanged", refreshVoices);
      }
      if (!supported) setActivity("unavailable");
    }, 0);
    return () => {
      window.clearTimeout(timer);
      removeVoiceListener();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/otis", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("unavailable");
        const data = await response.json() as { connected?: boolean };
        setConnection(data.connected ? "online" : "offline");
      })
      .catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) setConnection("offline");
      });
    return () => controller.abort();
  }, []);

  const clearCaptureTimers = useCallback(() => {
    if (elapsedTimerRef.current) clearInterval(elapsedTimerRef.current);
    if (maximumTimerRef.current) clearTimeout(maximumTimerRef.current);
    elapsedTimerRef.current = null;
    maximumTimerRef.current = null;
  }, []);

  const stopTracks = useCallback(() => {
    for (const track of streamRef.current?.getTracks() || []) track.stop();
    streamRef.current = null;
  }, []);

  const returnToReady = useCallback(() => {
    setActivity(microphoneSupported === false ? "unavailable" : "idle");
  }, [microphoneSupported]);

  const stopSpeech = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    utteranceRef.current = null;
    setActivity((current) => current === "speaking" ? (microphoneSupported === false ? "unavailable" : "idle") : current);
  }, [microphoneSupported]);

  useEffect(() => () => {
    recordingCancelledRef.current = true;
    transcriptionAbortRef.current?.abort();
    chatAbortRef.current?.abort();
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    stopTracks();
    clearCaptureTimers();
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    onActivityChange?.("idle");
  }, [clearCaptureTimers, onActivityChange, stopTracks]);

  function speakReply(text: string) {
    if (!spokenResponses || !speechSupported) return false;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = OTIS_SPEECH_RATE;
    utterance.pitch = OTIS_SPEECH_PITCH;
    if (selectedSpeechVoice) utterance.voice = selectedSpeechVoice;
    utterance.onstart = () => {
      if (utteranceRef.current === utterance) setActivity("speaking");
    };
    utterance.onend = () => {
      if (utteranceRef.current !== utterance) return;
      utteranceRef.current = null;
      returnToReady();
    };
    utterance.onerror = (event) => {
      if (utteranceRef.current !== utterance) return;
      utteranceRef.current = null;
      if (event.error === "canceled" || event.error === "interrupted") {
        returnToReady();
        return;
      }
      setVoiceError("Otis could not play the spoken response. The text reply is still available.");
      setActivity("error");
    };
    utteranceRef.current = utterance;
    window.speechSynthesis.speak(utterance);
    return true;
  }

  async function send(text = input, source: "text" | "voice" = "text") {
    const content = text.trim().slice(0, 280);
    if (!content || thinking) return;
    stopSpeech();
    const nextMessages = [...messages, { role: "user" as const, content }].slice(-7);
    setMessages(nextMessages);
    setInput("");
    setVoiceError("");
    setActivity(source === "voice" ? "submitting" : "thinking");
    if (source === "voice") {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    }
    chatAbortRef.current?.abort();
    const controller = new AbortController();
    chatAbortRef.current = controller;

    try {
      const pendingResponse = fetch("/api/otis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: nextMessages,
          context: { service: service.displayName, condition: service.condition, activity: service.activity, evidence: service.warnings || [] },
        }),
        signal: controller.signal,
      });
      setActivity("thinking");
      const response = await pendingResponse;
      const data = await response.json() as { reply?: string; error?: string };
      const reply = data.reply || data.error || "I lost the thread. Give me a second and try that again.";
      setConnection(response.ok && Boolean(data.reply) ? "online" : "offline");
      setMessages((current) => [...current, { role: "assistant" as const, content: reply }].slice(-8));
      if (!(response.ok && data.reply && speakReply(data.reply))) returnToReady();
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setConnection("offline");
      setMessages((current) => [...current, { role: "assistant" as const, content: "My line to the office is down. The garage evidence is still available without me." }].slice(-8));
      returnToReady();
    } finally {
      if (chatAbortRef.current === controller) chatAbortRef.current = null;
    }
  }

  async function transcribe(blob: Blob) {
    setActivity("transcribing");
    const controller = new AbortController();
    transcriptionAbortRef.current = controller;
    const form = new FormData();
    form.append("audio", blob, "otis-recording");

    try {
      const response = await fetch("/api/otis/transcribe", {
        method: "POST",
        body: form,
        signal: controller.signal,
      });
      const payload = await response.json() as TranscriptionResponse;
      if (!response.ok) throw new Error(responseError(payload, "Voice transcription failed."));
      const transcript = payload.transcript?.text?.trim() || "";
      if (!transcript) throw new Error("No speech could be transcribed. Try recording again.");
      if (transcript.length > 280) {
        setInput(transcript.slice(0, 280));
        throw new Error("The transcript exceeded the 280-character chat limit. Review the draft, then press Send.");
      }
      setActivity("submitting");
      await send(transcript, "voice");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        returnToReady();
        return;
      }
      setVoiceError(error instanceof Error ? error.message : "Voice transcription failed safely.");
      setActivity("error");
    } finally {
      if (transcriptionAbortRef.current === controller) transcriptionAbortRef.current = null;
    }
  }

  function stopRecording() {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== "recording") return;
    setActivity("processing-audio");
    setElapsedMs(currentTimeMs() - recordingStartedRef.current);
    clearCaptureTimers();
    recorder.stop();
    stopTracks();
  }

  function cancelVoiceCapture() {
    recordingCancelledRef.current = true;
    transcriptionAbortRef.current?.abort();
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    recorderRef.current = null;
    chunksRef.current = [];
    stopTracks();
    clearCaptureTimers();
    setElapsedMs(0);
    setVoiceError("");
    returnToReady();
  }

  async function startRecording() {
    if (controlsBusy || activity === "speaking") return;
    stopSpeech();
    setVoiceError("");
    setElapsedMs(0);
    recordingCancelledRef.current = false;

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setMicrophoneSupported(false);
      setVoiceError("This browser does not provide the secure microphone recording APIs Otis needs.");
      setActivity("unavailable");
      return;
    }

    setActivity("requesting-microphone");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (recordingCancelledRef.current) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      streamRef.current = stream;
      const mimeType = selectRecordingMimeType((candidate) => MediaRecorder.isTypeSupported(candidate));
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        recordingCancelledRef.current = true;
        stopTracks();
        clearCaptureTimers();
        setVoiceError("The microphone stopped unexpectedly. Try recording again.");
        setActivity("error");
      };
      recorder.onstop = () => {
        recorderRef.current = null;
        stopTracks();
        clearCaptureTimers();
        if (recordingCancelledRef.current) {
          chunksRef.current = [];
          return;
        }
        const durationMs = currentTimeMs() - recordingStartedRef.current;
        const captured = new Blob(chunksRef.current, { type: recorder.mimeType || chunksRef.current[0]?.type || "audio/webm" });
        chunksRef.current = [];
        if (durationMs < OTIS_MIN_RECORDING_MS || captured.size < 256) {
          setVoiceError("That recording was too short to use. Hold the thought a little longer and retry.");
          setActivity("error");
          return;
        }
        void transcribe(captured);
      };
      recordingStartedRef.current = currentTimeMs();
      recorder.start();
      setActivity("listening");
      elapsedTimerRef.current = setInterval(() => setElapsedMs(currentTimeMs() - recordingStartedRef.current), 250);
      maximumTimerRef.current = setTimeout(() => stopRecording(), OTIS_MAX_RECORDING_MS);
    } catch (error) {
      stopTracks();
      clearCaptureTimers();
      const name = error instanceof DOMException ? error.name : "";
      if (name === "NotFoundError" || name === "NotReadableError") {
        setMicrophoneSupported(false);
        setVoiceError("No usable microphone is available. Check the device and browser input settings.");
        setActivity("unavailable");
      } else {
        setVoiceError(name === "NotAllowedError"
          ? "Microphone permission was denied. Allow microphone access for OTIS Console, then retry."
          : "Otis could not start the microphone. Check browser permissions and retry.");
        setActivity("error");
      }
    }
  }

  function toggleSpokenResponses() {
    if (spokenResponses) stopSpeech();
    setSpokenResponses(!spokenResponses);
  }

  function selectSpeechVoice(voiceId: string) {
    stopSpeech();
    setSelectedVoiceId(voiceId);
    try {
      writeOtisVoicePreference(window.localStorage, voiceId);
    } catch {
      // Some privacy modes block access to localStorage itself; voice playback still works.
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void send();
  }

  function closeConversation() {
    cancelVoiceCapture();
    chatAbortRef.current?.abort();
    stopSpeech();
    onClose();
  }

  const status = activity === "idle"
    ? connection === "online" ? "OPENAI LINK ONLINE" : connection === "offline" ? "OPENAI LINK OFFLINE" : "CHECKING THE OFFICE LINE…"
    : OTIS_ACTIVITY_LABELS[activity].toUpperCase();

  return <aside className="otis-conversation" aria-label="Conversation with Otis">
    <header>
      <span className={`chat-avatar ${activity === "thinking" ? "thinking" : ""} ${activity === "speaking" ? "speaking" : ""}`}><i/><b/><em/></span>
      <div><p>OTIS · AI FOREMAN</p><strong aria-live="polite">{status}</strong></div>
      <button type="button" onClick={closeConversation} aria-label="Close conversation">×</button>
    </header>
    <div className="conversation-context"><span>LOOKING AT</span><b>{service.displayName}</b><em>{service.condition.toUpperCase()}</em></div>
    <div className="conversation-scroll" ref={scrollRef} aria-live="polite">
      {messages.map((message, index) => <div key={`${message.role}-${index}`} className={`chat-message ${message.role}`}><span>{message.role === "assistant" ? "OTIS" : "YOU"}</span><p>{message.content}</p></div>)}
      {thinking && <div className="chat-message assistant typing"><span>OTIS</span><p><i/><i/><i/></p></div>}
    </div>
    {messages.length < 3 && <div className="quick-prompts">{SUGGESTIONS.map((prompt) => <button type="button" key={prompt} onClick={() => void send(prompt)} disabled={controlsBusy}>{prompt}</button>)}</div>}
    <section className={`voice-console voice-${activity}`} aria-label="Otis push-to-talk controls">
      <div className="voice-status" role="status" aria-live="polite">
        <span>VOICE INPUT · PUSH TO TALK</span>
        <strong>{OTIS_ACTIVITY_LABELS[activity]}</strong>
        {activity === "listening" && <time>{formatRecordingElapsed(elapsedMs)} / 0:30</time>}
      </div>
      {voiceError && <p className="voice-error" role="alert">{voiceError}</p>}
      <div className="voice-actions">
        {(activity === "idle" || activity === "error" || activity === "unavailable") && <button type="button" className="microphone-control" onClick={() => void startRecording()} disabled={thinking} aria-label={activity === "idle" ? "Start voice recording" : "Retry microphone recording"}>
          <span aria-hidden="true">MIC</span>{activity === "idle" ? "START RECORDING" : "RETRY MICROPHONE"}
        </button>}
        {activity === "listening" && <button type="button" className="microphone-control recording" onClick={stopRecording} aria-label="Stop voice recording and transcribe"><span aria-hidden="true">STOP</span>STOP &amp; SUBMIT</button>}
        {captureActive && <button type="button" className="voice-cancel" onClick={cancelVoiceCapture}>CANCEL RECORDING</button>}
        <button type="button" className="voice-output" onClick={toggleSpokenResponses} disabled={!speechSupported} aria-pressed={spokenResponses}>
          VOICE OUTPUT: {speechSupported ? spokenResponses ? "UNMUTED" : "MUTED" : "UNAVAILABLE"}
        </button>
        {activity === "speaking" && <button type="button" className="voice-stop" onClick={stopSpeech}>STOP OTIS SPEAKING</button>}
      </div>
      <label className="voice-picker" htmlFor="otis-speech-voice">
        <span>OTIS VOICE</span>
        <select
          id="otis-speech-voice"
          value={selectedSpeechVoice ? otisVoiceId(selectedSpeechVoice) : ""}
          onChange={(event) => selectSpeechVoice(event.target.value)}
          disabled={!speechSupported || speechVoices.length === 0}
          aria-describedby="otis-voice-settings"
        >
          {speechVoices.length === 0 && <option value="">{speechSupported ? "Loading browser voices…" : "Speech unavailable"}</option>}
          {speechVoices.map((voice) => <option key={otisVoiceId(voice)} value={otisVoiceId(voice)}>
            {voice.name} · {voice.lang}{voice.default ? " · browser default" : ""}
          </option>)}
        </select>
      </label>
      <small id="otis-voice-settings">Browser voice · rate {OTIS_SPEECH_RATE.toFixed(2)} · pitch {OTIS_SPEECH_PITCH.toFixed(2)}. Your voice choice stays on this device.</small>
      <small>Microphone starts only when you press Record. Audio is sent once for transcription and is not stored by OTIS Console.</small>
    </section>
    <form onSubmit={submit}>
      <label htmlFor="otis-input">Talk to Otis</label>
      <div><input id="otis-input" value={input} onChange={(event) => setInput(event.target.value)} maxLength={280} placeholder="Ask about the shift…" disabled={controlsBusy}/><button type="submit" disabled={!input.trim() || controlsBusy}>SEND</button></div>
      <small>Short conversations · operational context only · Otis cannot approve or execute repairs</small>
    </form>
  </aside>;
}
