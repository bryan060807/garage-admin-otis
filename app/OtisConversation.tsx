"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

type Message = { role: "user" | "assistant"; content: string };
type ServiceContext = { displayName: string; condition: string; activity?: string; warnings?: string[] };

const STARTER: Message = {
  role: "assistant",
  content: "You’re on shift. I’m watching the machine floor. Ask me what needs attention, what the evidence says, or what I recommend next.",
};

const SUGGESTIONS = ["What needs attention?", "Give me the short version.", "What should we inspect next?"];

export default function OtisConversation({ service, onClose }: { service: ServiceContext; onClose: () => void }) {
  const [messages, setMessages] = useState<Message[]>([STARTER]);
  const [input, setInput] = useState("");
  const [thinking, setThinking] = useState(false);
  const [connection, setConnection] = useState<"checking" | "online" | "offline">("checking");
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" }); }, [messages, thinking]);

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

  async function send(text = input) {
    const content = text.trim().slice(0, 280);
    if (!content || thinking) return;
    const nextMessages = [...messages, { role: "user" as const, content }].slice(-7);
    setMessages(nextMessages);
    setInput("");
    setThinking(true);
    try {
      const response = await fetch("/api/otis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: nextMessages,
          context: { service: service.displayName, condition: service.condition, activity: service.activity, evidence: service.warnings || [] },
        }),
      });
      const data = await response.json() as { reply?: string; error?: string };
      setConnection(response.ok && Boolean(data.reply) ? "online" : "offline");
      setMessages((current) => [...current, { role: "assistant" as const, content: data.reply || data.error || "I lost the thread. Give me a second and try that again." }].slice(-8));
    } catch {
      setConnection("offline");
      setMessages((current) => [...current, { role: "assistant" as const, content: "My line to the office is down. The garage evidence is still available without me." }].slice(-8));
    } finally {
      setThinking(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    send();
  }

  return <aside className="otis-conversation" aria-label="Conversation with Otis">
    <header>
      <span className={`chat-avatar ${thinking ? "thinking" : ""}`}><i/><b/><em/></span>
      <div><p>OTIS · AI FOREMAN</p><strong>{thinking ? "THINKING IT THROUGH…" : connection === "online" ? "OPENAI LINK ONLINE" : connection === "offline" ? "OPENAI LINK OFFLINE" : "CHECKING THE OFFICE LINE…"}</strong></div>
      <button onClick={onClose} aria-label="Close conversation">×</button>
    </header>
    <div className="conversation-context"><span>LOOKING AT</span><b>{service.displayName}</b><em>{service.condition.toUpperCase()}</em></div>
    <div className="conversation-scroll" ref={scrollRef} aria-live="polite">
      {messages.map((message, index) => <div key={`${message.role}-${index}`} className={`chat-message ${message.role}`}><span>{message.role === "assistant" ? "OTIS" : "YOU"}</span><p>{message.content}</p></div>)}
      {thinking && <div className="chat-message assistant typing"><span>OTIS</span><p><i/><i/><i/></p></div>}
    </div>
    {messages.length < 3 && <div className="quick-prompts">{SUGGESTIONS.map((prompt) => <button key={prompt} onClick={() => send(prompt)}>{prompt}</button>)}</div>}
    <form onSubmit={submit}>
      <label htmlFor="otis-input">Talk to Otis</label>
      <div><input id="otis-input" value={input} onChange={(event) => setInput(event.target.value)} maxLength={280} placeholder="Ask about the shift…" disabled={thinking}/><button type="submit" disabled={!input.trim() || thinking}>SEND</button></div>
      <small>Short conversations · operational context only · Otis cannot approve or execute repairs</small>
    </form>
  </aside>;
}
