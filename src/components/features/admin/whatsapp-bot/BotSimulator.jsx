import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, List, Loader2, Pencil, RotateCcw, Send, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { matchMessageKeys, partsOf } from "./bot-control-utils";
import TestChatsPanel from "./TestChatsPanel";

// The whole WhatsApp bot with the editor's changes (POST /whatsapp-agent/brain/admin/simulate):
// the real agent, real services and questions, sandboxed accounts, projects and sample experts.
// Nothing is saved, nobody is messaged. "Saved tests" plays scripted chats through the same preview
// and checks them (TestChatsPanel.jsx).

const PERSONAS = [
  { value: "new", label: "New number" },
  { value: "client", label: "Client" },
  { value: "expert", label: "Expert" },
  // round 8 (B1): a client whose sample project is running, and an expert hired on one (preview.js).
  { value: "client_live", label: "Paid client" },
  { value: "expert_live", label: "Hired expert" },
];

/** WhatsApp *bold* and _italic_. */
function WhatsappText({ text }) {
  const parts = String(text || "").split(/(\*[^*\n]+\*|_[^_\n]+_)/g);
  return (
    <span className="whitespace-pre-wrap break-words">
      {parts.map((part, index) => {
        if (/^\*[^*\n]+\*$/.test(part)) return <strong key={index}>{part.slice(1, -1)}</strong>;
        if (/^_[^_\n]+_$/.test(part)) return <em key={index}>{part.slice(1, -1)}</em>;
        return <span key={index}>{part}</span>;
      })}
    </span>
  );
}

function ListSheet({ list, onPick, onClose }) {
  return (
    <Dialog open={Boolean(list)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{list?.button}</DialogTitle>
          <DialogDescription>Tap an item, as a customer would.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-3 overflow-y-auto">
          {(list?.sections || []).map((section, sIndex) => (
            <div key={sIndex}>
              {section.title ? <p className="mb-1 text-xs font-semibold uppercase text-[#008069]">{section.title}</p> : null}
              <div className="divide-y rounded-lg border">
                {(section.rows || []).map((row) => (
                  <button key={row.id} type="button" onClick={() => onPick(row)} className="block w-full px-3 py-2 text-left hover:bg-muted">
                    <span className="block text-sm font-medium">{row.title}</span>
                    {row.description ? <span className="block text-xs text-muted-foreground">{row.description}</span> : null}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function BotBubble({ message, onTap, onOpenList, onChange, changeLabel, disabled }) {
  const parts = partsOf(message);
  return (
    <div className="flex justify-start">
      <div className="max-w-[88%] space-y-1">
        <div className="rounded-lg bg-white px-3 py-2 text-sm text-slate-900 shadow-sm dark:bg-card dark:text-foreground">
          {parts.header ? <p className="mb-1 font-semibold">{parts.header}</p> : null}
          <WhatsappText text={parts.body} />
          {parts.footer ? <p className="mt-1 text-xs text-slate-500">{parts.footer}</p> : null}
          <button type="button" onClick={onChange} className="mt-1 flex items-center gap-1 text-xs text-primary hover:underline">
            <Pencil className="h-3 w-3" />
            {changeLabel}
          </button>
        </div>
        {parts.buttons?.map((button) => (
          <button
            key={button.id}
            type="button"
            disabled={disabled}
            onClick={() => onTap(button.id, button.title)}
            className="block w-full rounded-lg bg-white px-3 py-1.5 text-center text-sm font-medium text-[#008069] shadow-sm hover:bg-slate-50 disabled:opacity-60 dark:bg-card"
          >
            {button.title}
          </button>
        ))}
        {parts.list ? (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onOpenList(parts.list)}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-[#008069] shadow-sm hover:bg-slate-50 disabled:opacity-60 dark:bg-card"
          >
            <List className="h-4 w-4" />
            {parts.list.button}
          </button>
        ) : null}
        {parts.cta ? (
          <div
            className="flex w-full cursor-not-allowed items-center justify-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-[#008069] opacity-70 shadow-sm dark:bg-card"
            title="Links do not open in the preview"
          >
            <ExternalLink className="h-4 w-4" />
            {parts.cta}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function BotSimulator({ api, content, dirty, aiReady, catalog, messages, onEditMessages, onFixAnswer, onTrainQuestions }) {
  const [source, setSource] = useState("editor"); // editor | live
  const [view, setView] = useState("chat"); // chat | tests
  const [persona, setPersona] = useState("new");
  const [chat, setChat] = useState([]); // { from: "user", text } | { from: "bot", message }
  const [state, setState] = useState(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [openList, setOpenList] = useState(null);
  const [notice, setNotice] = useState("");
  const endRef = useRef(null);
  const requestRef = useRef(0); // replies to an older chat (before a restart) are dropped

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [chat, sending]);

  const run = useCallback(
    async ({ text = "", buttonId = null, shown = null, fresh = false } = {}) => {
      const request = fresh ? ++requestRef.current : requestRef.current;
      setSending(true);
      setNotice("");
      if (shown) setChat((current) => [...current, { from: "user", text: shown }]);
      try {
        const body = {
          persona,
          state: fresh ? null : state,
          text,
          buttonId,
          ...(source === "live" ? { useLive: true } : { content }),
        };
        const data = await api("/simulate", { method: "POST", body });
        if (request !== requestRef.current) return;
        setState(data?.state || null);
        // q_ai: the AI was asking about the project, so a reply it wrote there is trained, not edited.
        const step = data?.session?.step || null;
        const replies = (data?.messages || []).map((entry) => ({ from: "bot", message: entry.message, step }));
        setChat((current) => [...(fresh ? [] : current), ...replies]);
        if (data?.errors?.length) {
          setNotice(`Your edits have ${data.errors.length} problem${data.errors.length === 1 ? "" : "s"}; the bot used what it could. Fix them before saving.`);
        } else if (!replies.length) {
          setNotice(data?.status === "paused" ? "The bot is paused for this chat." : "The bot did not reply to that.");
        }
      } catch (error) {
        if (request === requestRef.current) setNotice(error?.message || "The preview did not answer.");
      } finally {
        if (request === requestRef.current) setSending(false);
      }
    },
    [api, content, persona, source, state],
  );

  // A new chat when the persona or the version changes: the bot's answer to "hi".
  const restart = useCallback(() => {
    setChat([]);
    setState(null);
    void run({ fresh: true });
  }, [run]);

  const restartKey = `${persona}:${source}`;
  const lastKey = useRef(null);
  useEffect(() => {
    if (lastKey.current === restartKey) return;
    lastKey.current = restartKey;
    restart();
  }, [restartKey, restart]);

  const send = (event) => {
    event?.preventDefault();
    const text = input.trim();
    if (!text || sending) return;
    setInput("");
    void run({ text, shown: text });
  };

  const tap = (buttonId, title) => {
    if (sending) return;
    setOpenList(null);
    void run({ text: title, buttonId, shown: title });
  };

  /** Where "change this" leads: the fixed message, the question training, or an FAQ for an AI answer. */
  const changeTarget = (entry) => {
    const keys = matchMessageKeys(entry.message, catalog, messages);
    if (keys.length) return { kind: "messages", keys, label: "Change this reply" };
    if (entry.step === "q_ai" && onTrainQuestions) return { kind: "questions", label: "Train how the AI asks" };
    return { kind: "faq", label: "Fix this answer" };
  };

  const change = (index) => {
    const message = chat[index]?.message;
    const target = changeTarget(chat[index]);
    if (target.kind === "messages") {
      onEditMessages(target.keys);
      return;
    }
    if (target.kind === "questions") {
      onTrainQuestions();
      return;
    }
    // Not a fixed message: an AI answer. Teach the right one as an FAQ.
    const question = [...chat.slice(0, index)].reverse().find((entry) => entry.from === "user")?.text || "";
    onFixAnswer(question, partsOf(message).body);
  };

  return (
    <Card className="xl:sticky xl:top-6">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <Smartphone className="h-5 w-5 text-primary" />
          Try the whole bot
        </CardTitle>
        <CardDescription>
          The real bot with your changes: tap buttons, open lists, type like a customer. Services and questions are real; accounts, projects and experts are
          samples. Nothing is saved and nobody is messaged.
        </CardDescription>
        <div className="space-y-2">
          <div className="flex gap-1 rounded-lg bg-muted p-1 text-sm">
            {[
              { value: "chat", label: "Chat" },
              { value: "tests", label: "Saved tests" },
            ].map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setView(option.value)}
                className={`flex-1 rounded-md px-3 py-1.5 transition ${view === option.value ? "bg-background font-medium shadow-sm" : "text-muted-foreground"}`}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="flex gap-1 rounded-lg bg-muted p-1 text-sm">
            {[
              { value: "editor", label: dirty ? "Your edits (unsaved)" : "Your edits" },
              { value: "live", label: "Live version" },
            ].map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setSource(option.value)}
                className={`flex-1 rounded-md px-3 py-1.5 transition ${source === option.value ? "bg-background font-medium shadow-sm" : "text-muted-foreground"}`}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className={`flex gap-1 rounded-lg bg-muted p-1 text-sm ${view === "tests" ? "hidden" : ""}`}>
            {PERSONAS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setPersona(option.value)}
                className={`flex-1 rounded-md px-2 py-1.5 transition ${persona === option.value ? "bg-background font-medium shadow-sm" : "text-muted-foreground"}`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </CardHeader>
      {view === "tests" ? (
        <CardContent>
          <TestChatsPanel api={api} content={content} source={source} />
        </CardContent>
      ) : null}
      <CardContent className={`space-y-3 ${view === "tests" ? "hidden" : ""}`}>
        <div className="h-[480px] space-y-2 overflow-y-auto rounded-lg border bg-[#efeae2] p-3 dark:bg-muted/30">
          {chat.map((entry, index) =>
            entry.from === "user" ? (
              <div key={index} className="flex justify-end">
                <div className="max-w-[85%] rounded-lg bg-[#d9fdd3] px-3 py-2 text-sm text-slate-900 shadow-sm">
                  <WhatsappText text={entry.text} />
                </div>
              </div>
            ) : (
              <BotBubble
                key={index}
                message={entry.message}
                disabled={sending}
                onTap={tap}
                onOpenList={setOpenList}
                onChange={() => change(index)}
                changeLabel={changeTarget(entry).label}
              />
            ),
          )}
          {sending ? (
            <div className="flex justify-start">
              <div className="rounded-lg bg-white px-3 py-2 text-sm text-muted-foreground shadow-sm dark:bg-card">
                <Loader2 className="inline h-4 w-4 animate-spin" /> typing…
              </div>
            </div>
          ) : null}
          <div ref={endRef} />
        </div>
        {notice ? <p className="text-xs text-muted-foreground">{notice}</p> : null}
        <form onSubmit={send} className="flex gap-2">
          <Input value={input} onChange={(event) => setInput(event.target.value)} placeholder="Type a message" disabled={sending} maxLength={1500} />
          <Button type="submit" size="icon" disabled={sending || !input.trim()} aria-label="Send">
            <Send className="h-4 w-4" />
          </Button>
        </form>
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">{aiReady ? "Every message uses your latest edits." : "AI is not configured: typed questions get the no-AI reply."}</p>
          <Button variant="ghost" size="sm" onClick={restart} disabled={sending}>
            <RotateCcw className="mr-2 h-4 w-4" />
            Restart
          </Button>
        </div>
      </CardContent>
      <ListSheet list={openList} onPick={(row) => tap(row.id, row.title)} onClose={() => setOpenList(null)} />
    </Card>
  );
}
