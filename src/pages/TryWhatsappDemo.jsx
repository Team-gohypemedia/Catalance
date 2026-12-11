import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { fetchTryDemoTenant, resetTryDemo, sendTryDemoMessage } from "@/shared/lib/api-client";
import logo from "@/assets/logos/logo.svg";
import Send from "lucide-react/dist/esm/icons/send";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw";
import ExternalLink from "lucide-react/dist/esm/icons/external-link";
import List from "lucide-react/dist/esm/icons/list";
import CheckCheck from "lucide-react/dist/esm/icons/check-check";
import ChevronLeft from "lucide-react/dist/esm/icons/chevron-left";
import Sparkles from "lucide-react/dist/esm/icons/sparkles";

// catalance.in/try — WhatsApp-style simulator for the Catalance AI hiring assistant demo.
// Talks to /api/whatsapp-agent/demo/* (sample freelancers only, nothing is saved to Catalance).
// The backend is stateless: every response carries the conversation `state`, which this page sends
// back with the next message and keeps (with the messages) in sessionStorage so a refresh keeps the chat.

const SESSION_KEY = "catalance_try_demo_session";
const CHAT_KEY = "catalance_try_demo_chat";
const MAX_SAVED_MESSAGES = 80;
const DEFAULT_PROMPTS = [
  "I need a website for my restaurant",
  "Build an AI chatbot for my clinic",
  "How does Catalance work?",
];

const newSessionId = () => {
  const random =
    typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, "")
      : `${Date.now()}${Math.random().toString(36).slice(2)}`;
  return `try_${random}`.slice(0, 40);
};

const loadSessionId = () => {
  try {
    const saved = window.sessionStorage.getItem(SESSION_KEY);
    if (saved && /^[a-zA-Z0-9_-]{8,64}$/.test(saved)) return saved;
    const created = newSessionId();
    window.sessionStorage.setItem(SESSION_KEY, created);
    return created;
  } catch {
    return newSessionId();
  }
};

const loadSavedChat = (sessionId) => {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(CHAT_KEY) || "null");
    if (saved && saved.sessionId === sessionId && Array.isArray(saved.messages)) {
      return { messages: saved.messages, state: saved.state ?? null };
    }
  } catch {
    /* corrupt or unavailable storage */
  }
  return { messages: [], state: null };
};

const saveChat = (sessionId, messages, state) => {
  try {
    window.sessionStorage.setItem(
      CHAT_KEY,
      JSON.stringify({ sessionId, messages: messages.slice(-MAX_SAVED_MESSAGES), state })
    );
  } catch {
    /* quota exceeded or private mode: the chat still works, it just won't survive a refresh */
  }
};

const clearSavedChat = () => {
  try {
    window.sessionStorage.removeItem(CHAT_KEY);
  } catch {
    /* ignore */
  }
};

const isSafeUrl = (value) => /^https:\/\/[^\s]+$/i.test(String(value || ""));
const timeLabel = (date) =>
  date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

// WhatsApp formatting (*bold*, _italic_, ~strike~) and https links, rendered as React elements (no HTML injection).
const renderInline = (line, keyPrefix) => {
  const parts = [];
  const pattern = /(https:\/\/[^\s]+)|\*([^*\n]+)\*|_([^_\n]+)_|~([^~\n]+)~/g;
  let last = 0;
  let match;
  let index = 0;
  while ((match = pattern.exec(line)) !== null) {
    if (match.index > last) parts.push(line.slice(last, match.index));
    const key = `${keyPrefix}-${index++}`;
    if (match[1]) {
      parts.push(
        <a key={key} href={match[1]} target="_blank" rel="noopener noreferrer" className="break-all text-[#027eb5] underline">
          {match[1]}
        </a>
      );
    } else if (match[2]) parts.push(<strong key={key}>{match[2]}</strong>);
    else if (match[3]) parts.push(<em key={key}>{match[3]}</em>);
    else if (match[4]) parts.push(<s key={key}>{match[4]}</s>);
    last = pattern.lastIndex;
  }
  if (last < line.length) parts.push(line.slice(last));
  return parts;
};

const FormattedText = ({ text }) => {
  const lines = String(text || "").split("\n");
  return lines.map((line, i) => (
    <Fragment key={i}>
      {renderInline(line, `l${i}`)}
      {i < lines.length - 1 ? <br /> : null}
    </Fragment>
  ));
};

function ListSheet({ list, onPick, onClose }) {
  return (
    <div className="absolute inset-0 z-20 flex items-end bg-black/40" onClick={onClose}>
      <div
        className="max-h-[75%] w-full overflow-y-auto rounded-t-2xl bg-white pb-4 text-[#111b21]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="sticky top-0 flex items-center justify-between border-b bg-white px-4 py-3">
          <button type="button" onClick={onClose} className="text-sm text-[#008069]">Close</button>
          <span className="font-semibold">{list.buttonLabel || "Options"}</span>
          <span className="w-10" />
        </div>
        {(list.sections || []).map((section, sIndex) => (
          <div key={sIndex}>
            {section.title ? (
              <p className="px-4 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-[#008069]">{section.title}</p>
            ) : null}
            {(section.rows || []).map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => onPick({ id: row.id, title: row.title })}
                className="flex w-full flex-col items-start border-b border-gray-100 px-4 py-3 text-left hover:bg-gray-50"
              >
                <span className="text-[15px]">{row.title}</span>
                {row.description ? <span className="text-xs text-gray-500">{row.description}</span> : null}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function BotMessage({ message, onPick, onOpenList, disabled }) {
  const payload = message.payload || {};
  const buttons = Array.isArray(payload.buttons) ? payload.buttons : [];
  const cta = payload.cta && isSafeUrl(payload.cta.url) ? payload.cta : null;
  // The cta text already ends with the URL; hide that duplicate line when a button is shown.
  const text = cta ? String(message.text || "").replace(`\n${cta.url}`, "") : message.text;
  return (
    <div className="flex max-w-[85%] flex-col self-start">
      <div className="rounded-lg rounded-tl-none bg-white px-3 py-2 text-[14.5px] leading-snug text-[#111b21] shadow-sm">
        <div className="whitespace-pre-wrap break-words">
          <FormattedText text={text} />
        </div>
        {payload.footer ? <p className="mt-1 text-xs text-gray-500">{payload.footer}</p> : null}
        <p className="mt-1 text-right text-[11px] text-gray-400">{message.time}</p>
      </div>
      {buttons.map((button) => (
        <button
          key={button.id}
          type="button"
          disabled={disabled}
          onClick={() => onPick({ id: button.id, title: button.title })}
          className="mt-1 rounded-lg bg-white py-2 text-center text-[14px] font-medium text-[#027eb5] shadow-sm hover:bg-gray-50 disabled:opacity-60"
        >
          {button.title}
        </button>
      ))}
      {payload.list ? (
        <button
          type="button"
          disabled={disabled}
          onClick={() => onOpenList(payload.list)}
          className="mt-1 flex items-center justify-center gap-2 rounded-lg bg-white py-2 text-[14px] font-medium text-[#027eb5] shadow-sm hover:bg-gray-50 disabled:opacity-60"
        >
          <List className="h-4 w-4" /> {payload.list.buttonLabel || "View options"}
        </button>
      ) : null}
      {cta ? (
        <a
          href={cta.url}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-1 flex items-center justify-center gap-2 rounded-lg bg-white py-2 text-[14px] font-medium text-[#027eb5] shadow-sm hover:bg-gray-50"
        >
          <ExternalLink className="h-4 w-4" /> {cta.label || "Open"}
        </a>
      ) : null}
    </div>
  );
}

function TryWhatsappDemo() {
  const [sessionId, setSessionId] = useState(loadSessionId);
  const [tenant, setTenant] = useState(null);
  const [initialChat] = useState(() => loadSavedChat(sessionId));
  const [messages, setMessages] = useState(initialChat.messages);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [openList, setOpenList] = useState(null);
  const scrollRef = useRef(null);
  const startedRef = useRef(false);
  const stateRef = useRef(initialChat.state);

  useEffect(() => {
    if (messages.length) saveChat(sessionId, messages, stateRef.current);
  }, [messages, sessionId]);

  useEffect(() => {
    document.title = "Try the Catalance AI hiring assistant";
    fetchTryDemoTenant()
      .then((data) => setTenant(data?.tenant || null))
      .catch(() => setTenant(null));
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, sending]);

  const send = useCallback(
    async ({ text, interactive }, { silent = false } = {}) => {
      const shown = interactive?.title || text;
      if (!shown || sending) return;
      setError("");
      setOpenList(null);
      if (!silent) {
        setMessages((prev) => [...prev, { id: `u${Date.now()}`, from: "user", text: shown, time: timeLabel(new Date()) }]);
      }
      setSending(true);
      try {
        const data = await sendTryDemoMessage({ sessionId, text, interactive, state: stateRef.current });
        if (data && "state" in data) stateRef.current = data.state;
        const replies = (data?.replies || []).map((reply, i) => ({
          ...reply,
          id: reply.id || `b${Date.now()}${i}`,
          from: "bot",
          time: timeLabel(new Date()),
        }));
        setMessages((prev) => [...prev, ...replies]);
      } catch (err) {
        setError(err?.message || "The assistant could not reply. Please try again.");
      } finally {
        setSending(false);
      }
    },
    [sending, sessionId]
  );

  const handleSubmit = (event) => {
    event.preventDefault();
    const text = input.trim();
    if (!text) return;
    setInput("");
    send({ text });
  };

  const handleReset = async () => {
    const oldSession = sessionId;
    resetTryDemo(oldSession).catch(() => null);
    const next = newSessionId();
    try {
      window.sessionStorage.setItem(SESSION_KEY, next);
    } catch {
      /* private mode */
    }
    clearSavedChat();
    stateRef.current = null;
    setSessionId(next);
    setMessages([]);
    setError("");
    startedRef.current = false;
  };

  // Open with the assistant's welcome message (on load and after a restart).
  useEffect(() => {
    if (!startedRef.current && messages.length === 0 && !sending) {
      startedRef.current = true;
      send({ text: "Hi" }, { silent: true });
    }
  }, [sessionId, messages.length, sending, send]);

  const assistantName = tenant?.assistantName || "Catalance Assistant";
  const prompts = tenant?.starterPrompts?.length ? tenant.starterPrompts : DEFAULT_PROMPTS;
  const lastBot = [...messages].reverse().find((m) => m.from === "bot");

  return (
    <div className="flex min-h-screen w-full flex-col items-center bg-gradient-to-b from-[#0b141a] to-[#111b21] px-3 py-6 md:flex-row md:items-center md:justify-center md:gap-12">
      <div className="mb-6 max-w-sm text-center text-white md:mb-0 md:text-left">
        <Link to="/" className="inline-flex items-center gap-2">
          <img src={logo} alt="Catalance" className="h-8" />
        </Link>
        <h1 className="mt-4 text-2xl font-semibold md:text-3xl">Hire freelancers right from WhatsApp</h1>
        <p className="mt-3 text-sm text-gray-300">
          Tell the assistant what you want to build. It writes your project proposal, shows matching freelancers and
          sends the proposal to the one you pick — all inside the chat.
        </p>
        <ul className="mt-4 space-y-1 text-sm text-gray-300">
          <li>1. Describe your project</li>
          <li>2. Get an instant proposal with milestones</li>
          <li>3. Pick a freelancer and send it</li>
        </ul>
        <p className="mt-4 text-xs text-gray-400">
          Demo: freelancer profiles here are samples and nothing is saved to your account.
        </p>
      </div>

      <div className="relative flex h-[78vh] max-h-[760px] min-h-[540px] w-full max-w-[400px] flex-col overflow-hidden rounded-[28px] border-[6px] border-black bg-[#efeae2] shadow-2xl">
        <header className="flex items-center gap-3 bg-[#008069] px-3 py-2.5 text-white">
          <Link to="/" aria-label="Back to Catalance">
            <ChevronLeft className="h-5 w-5" />
          </Link>
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/90 text-sm font-semibold text-[#008069]">
            {tenant?.brand?.avatarInitials || <Sparkles className="h-4 w-4" />}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold">{assistantName}</p>
            <p className="truncate text-xs text-white/80">{sending ? "typing…" : "AI hiring assistant · Catalance"}</p>
          </div>
          <button type="button" onClick={handleReset} disabled={sending} aria-label="Restart chat" title="Restart chat" className="rounded-full p-1.5 hover:bg-white/10">
            <RotateCcw className="h-4 w-4" />
          </button>
        </header>

        <div ref={scrollRef} className="flex flex-1 flex-col gap-2 overflow-y-auto px-3 py-3">
          <p className="mx-auto rounded-md bg-[#ffeecd] px-3 py-1 text-center text-[11.5px] text-[#54656f]">
            Demo chat · sample freelancers · nothing is saved
          </p>
          {messages.map((message) =>
            message.from === "user" ? (
              <div key={message.id} className="max-w-[85%] self-end rounded-lg rounded-tr-none bg-[#d9fdd3] px-3 py-2 text-[14.5px] text-[#111b21] shadow-sm">
                <p className="whitespace-pre-wrap break-words">{message.text}</p>
                <p className="mt-1 flex items-center justify-end gap-1 text-[11px] text-gray-500">
                  {message.time} <CheckCheck className="h-3.5 w-3.5 text-[#53bdeb]" />
                </p>
              </div>
            ) : (
              <BotMessage
                key={message.id}
                message={message}
                disabled={sending || message !== lastBot}
                onPick={(interactive) => send({ interactive })}
                onOpenList={setOpenList}
              />
            )
          )}
          {sending ? (
            <div className="self-start rounded-lg bg-white px-3 py-2 text-sm text-gray-500 shadow-sm">
              <span className="animate-pulse">typing…</span>
            </div>
          ) : null}
          {error ? (
            <div className="self-center rounded-md bg-red-50 px-3 py-2 text-center text-xs text-red-700">
              {error}
            </div>
          ) : null}
        </div>

        {messages.length <= 1 && !sending ? (
          <div className="flex gap-2 overflow-x-auto px-3 pb-2">
            {prompts.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => send({ text: prompt })}
                className="shrink-0 rounded-full border border-[#008069]/30 bg-white px-3 py-1.5 text-xs text-[#008069] hover:bg-[#f0faf7]"
              >
                {prompt}
              </button>
            ))}
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="flex items-center gap-2 bg-[#f0f2f5] px-2 py-2">
          <input
            value={input}
            onChange={(event) => setInput(event.target.value)}
            maxLength={1000}
            placeholder="Type a message"
            aria-label="Message"
            className="min-w-0 flex-1 rounded-full bg-white px-4 py-2.5 text-[15px] text-[#111b21] outline-none placeholder:text-gray-400"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            aria-label="Send"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[#008069] text-white disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>

        {openList ? <ListSheet list={openList} onPick={(interactive) => send({ interactive })} onClose={() => setOpenList(null)} /> : null}
      </div>
    </div>
  );
}

export default TryWhatsappDemo;
