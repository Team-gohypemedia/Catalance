import { useId, useState } from "react";
import { BookOpen, Briefcase, ChevronDown, CircleHelp, FileText, Languages, Mail, MessageCircle, MessageSquare, PenLine, Sparkles, TriangleAlert, Users } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import LabTextDiff from "./LabTextDiff";
import { KNOWLEDGE_LABELS, URL_SPLIT, becauseText, kindLabel, languageLabel, parseBody, recipientOf, statusOf, useLab } from "./lab-utils";

// One message the AI PM would send in the test: who gets it, where, its status, the text with
// numbered task lines, and "Why this text" (from the composer's trace).

const CHANNELS = {
  CHAT: { label: "Project chat", icon: MessageSquare },
  WHATSAPP: { label: "WhatsApp", icon: MessageCircle },
  EMAIL: { label: "Email", icon: Mail },
};

const KNOWLEDGE_ICONS = { faq: CircleHelp, note: BookOpen, service: Briefcase };

function Linkified({ text }) {
  return String(text || "")
    .split(URL_SPLIT)
    .map((part, index) =>
      index % 2 === 1 ? (
        <span key={index} className="break-all text-primary underline decoration-dotted underline-offset-2" title="Links do not open in the test">
          {part}
        </span>
      ) : (
        <span key={index}>{part}</span>
      )
    );
}

/** The body with line breaks kept; consecutive numbered lines become a styled task list. */
export function MessageBody({ body, className }) {
  const { prefixes } = useLab();
  const blocks = [];
  for (const line of parseBody(body, prefixes)) {
    const last = blocks[blocks.length - 1];
    if (line.type === "task") {
      if (last?.type === "tasks") last.items.push(line);
      else blocks.push({ type: "tasks", items: [line] });
    } else blocks.push(line);
  }
  return (
    <div className={cn("space-y-1.5 text-sm leading-relaxed", className)}>
      {blocks.map((block, index) => {
        if (block.type === "blank") return <div key={index} className="h-1" aria-hidden="true" />;
        if (block.type === "text") {
          return (
            <p key={index} className="whitespace-pre-wrap wrap-break-word">
              <Linkified text={block.text} />
            </p>
          );
        }
        return (
          <ol key={index} className="space-y-1">
            {block.items.map((item, itemIndex) => (
              <li key={itemIndex} className="flex gap-2.5 rounded-lg bg-muted/60 px-2.5 py-1.5">
                <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary" aria-hidden="true">
                  {item.num}
                </span>
                <span className="min-w-0 wrap-break-word">
                  <span className="sr-only">{item.num}. </span>
                  {item.prefix ? (
                    <>
                      <span className="mr-1.5 inline-block rounded bg-amber-500/15 px-1.5 py-px text-[11px] font-medium text-amber-800 dark:text-amber-300">{item.prefix.trim()}</span>{" "}
                    </>
                  ) : null}
                  <Linkified text={item.text} />
                </span>
              </li>
            ))}
          </ol>
        );
      })}
    </div>
  );
}

function RecipientAvatar({ to, size = "size-8" }) {
  const recipient = recipientOf(to);
  return (
    <span className={cn("flex shrink-0 items-center justify-center rounded-full text-xs font-semibold shadow-sm", size, recipient.avatar)} aria-hidden="true">
      {to === "PM" ? <Users className="size-4" /> : recipient.initial}
    </span>
  );
}

function ChannelIcons({ channels }) {
  const known = channels.filter((channel) => CHANNELS[channel]);
  if (!known.length) return null;
  return (
    <span className="flex items-center gap-1 text-muted-foreground" aria-label={`Goes to: ${known.map((channel) => CHANNELS[channel].label).join(", ")}`}>
      {known.map((channel) => {
        const Icon = CHANNELS[channel].icon;
        return (
          <span key={channel} title={CHANNELS[channel].label} className="flex size-6 items-center justify-center rounded-md bg-muted">
            <Icon className="size-3.5" aria-hidden="true" />
          </span>
        );
      })}
    </span>
  );
}

export function StatusBadge({ status }) {
  const info = statusOf(status);
  return <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset", info.tone)}>{info.label}</span>;
}

function WhySection({ title, children }) {
  return (
    <div className="space-y-1.5">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      {children}
    </div>
  );
}

function ChipButton({ icon: Icon, children, onClick, title }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className="inline-flex max-w-full items-center gap-1.5 rounded-full border bg-background px-2.5 py-1 text-left text-xs transition hover:border-primary/50 hover:bg-primary/5 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {Icon ? <Icon className="size-3.5 shrink-0" aria-hidden="true" /> : null}
      <span className="truncate">{children}</span>
    </button>
  );
}

/** Who wrote the text, in plain words. */
function writtenBy(message) {
  // round 6 (R2): the WhatsApp Sales Bot's messages after the first payment (Bot Control texts, never the AI PM's)
  if (message.from === "sales_bot") return { ai: false, salesBot: true, label: "WhatsApp Sales Bot, Bot Control texts" };
  const trace = message.trace;
  const ai = trace ? trace.polish === "ai" : Boolean(message.polished);
  if (ai) return { ai: true, label: trace?.style ? "Written by the AI in your style" : "Reworded by the AI" };
  return { ai: false, label: "Fixed wording" };
}

function WhyThisText({ message }) {
  const { openTab, messageInfo } = useLab();
  const trace = message.trace;
  const author = writtenBy(message);
  const overrides = Array.isArray(trace?.overrides) ? trace.overrides : [];
  const knowledge = Array.isArray(trace?.knowledge) ? trace.knowledge.filter(Boolean) : [];
  const template = typeof trace?.template === "string" ? trace.template : "";
  const showDiff = template.trim() && template.trim() !== message.body.trim();
  const language = languageLabel(message.language);

  return (
    <div className="space-y-4 text-sm">
      <WhySection title="Who wrote it">
        <p className="flex items-center gap-2">
          {author.ai ? <Sparkles className="size-4 text-violet-500" aria-hidden="true" /> : <FileText className="size-4 text-muted-foreground" aria-hidden="true" />}
          {author.label}
          {author.ai && !trace?.style ? (
            <button type="button" onClick={() => openTab("teach")} className="text-xs text-primary hover:underline">
              Set a style
            </button>
          ) : null}
        </p>
        {trace?.polishRejected ? (
          <p className="flex gap-2 rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>The AI&apos;s version was not used because {becauseText(trace.polishRejected)}.</span>
          </p>
        ) : null}
      </WhySection>

      {overrides.length ? (
        <WhySection title="Uses your reworded messages">
          <div className="flex flex-wrap gap-1.5">
            {overrides.map((key) => {
              const info = messageInfo(key);
              return (
                <ChipButton key={key} icon={PenLine} onClick={() => openTab("messages", { messageKey: key })} title={`Open in Messages: ${key}`}>
                  {info ? (
                    <>
                      {info.label}
                      {info.group ? <span className="text-muted-foreground"> · {info.group}</span> : null}
                    </>
                  ) : (
                    key
                  )}
                </ChipButton>
              );
            })}
          </div>
        </WhySection>
      ) : null}

      {trace ? (
        <WhySection title="Style applied">
          <p className="text-xs text-muted-foreground">
            {trace.style ? "Yes: your style (how the AI PM writes) was given to the AI." : "No: this text did not use your style."}
          </p>
        </WhySection>
      ) : null}

      {knowledge.length ? (
        <WhySection title="Answer based on">
          <div className="flex flex-wrap gap-1.5">
            {knowledge.map((item, index) => (
              <ChipButton
                key={`${item.type}:${item.id ?? index}`}
                icon={KNOWLEDGE_ICONS[item.type] || BookOpen}
                onClick={() => openTab("knowledge", { type: item.type, id: item.id })}
                title={`Open in Knowledge (${KNOWLEDGE_LABELS[item.type] || "item"})`}
              >
                <span className="text-muted-foreground">{KNOWLEDGE_LABELS[item.type] || "Item"}:</span> {item.title || "Untitled"}
              </ChipButton>
            ))}
          </div>
        </WhySection>
      ) : null}

      {language ? (
        <WhySection title="Language">
          <p className="flex items-center gap-2 text-xs">
            <Languages className="size-3.5 text-muted-foreground" aria-hidden="true" />
            {language}
          </p>
        </WhySection>
      ) : null}

      {showDiff ? (
        <WhySection title={author.ai ? "Fixed wording vs the AI's version" : "Fixed wording vs the sent text"}>
          <LabTextDiff before={template} after={message.body} beforeLabel="Fixed wording" afterLabel={author.ai ? "AI's version (sent)" : "Sent"} />
        </WhySection>
      ) : null}

      {author.salesBot ? (
        <WhySection title="Where this text comes from">
          <p className="text-xs text-muted-foreground">
            The WhatsApp Sales Bot sends this right after the 20% payment. Its words are in Bot Control → Messages → Experts after payment. What a card shows and the hours before we choose for the client are in Rules →
            Starting a project. The experts here are samples; a real client sees the best matched experts.
          </p>
        </WhySection>
      ) : null}

      {!trace && !author.salesBot ? <p className="text-xs text-muted-foreground">The server gave no more details for this message.</p> : null}
    </div>
  );
}

/**
 * mark (compare): { state: "changed", other } | { state: "only" }; otherLabel names the other version
 * ("live" or "draft").
 */
export default function LabMessageCard({ message, mark, otherLabel }) {
  const [open, setOpen] = useState(false);
  const [showOther, setShowOther] = useState(false);
  const panelId = useId();
  const recipient = recipientOf(message.to);
  const author = writtenBy(message);
  const overrides = Array.isArray(message.trace?.overrides) ? message.trace.overrides.length : 0;
  const knowledge = Array.isArray(message.trace?.knowledge) ? message.trace.knowledge.length : 0;

  return (
    <article
      className={cn(
        "overflow-hidden rounded-xl border border-l-4 bg-card shadow-sm transition-shadow hover:shadow-md",
        recipient.stripe,
        mark ? "ring-1 ring-amber-400/60 dark:ring-amber-400/40" : ""
      )}
      aria-label={`${kindLabel(message.kind)} to ${message.toName || recipient.name} (${recipient.role})`}
    >
      <header className="flex flex-wrap items-start gap-x-3 gap-y-2 px-4 pt-3">
        <RecipientAvatar to={message.to} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">
            {message.toName || recipient.name} <span className={cn("ml-1 rounded-full px-1.5 py-px text-[11px] font-medium", recipient.soft)}>{recipient.role}</span>
          </p>
          <p className="text-xs text-muted-foreground">{kindLabel(message.kind)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {mark ? (
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
              {mark.state === "changed" ? "Changed" : `Not in ${otherLabel}`}
            </span>
          ) : null}
          <ChannelIcons channels={message.channels} />
          <StatusBadge status={message.status} />
        </div>
      </header>

      {message.subject ? (
        <p className="px-4 pt-2 text-sm">
          <span className="text-muted-foreground">Subject: </span>
          <span className="font-medium">{message.subject}</span>
        </p>
      ) : null}

      <MessageBody body={message.body} className="px-4 py-3" />

      {/* round 6 (R2): the WhatsApp buttons the client can tap (Send request, Let us choose, Talk to a human) */}
      {Array.isArray(message.buttons) && message.buttons.length ? (
        <div className="flex flex-wrap gap-1.5 px-4 pb-3" aria-label="Buttons the client can tap">
          {message.buttons.map((button, index) => (
            <span key={`${button}-${index}`} className="inline-flex items-center rounded-full border bg-background px-3 py-1 text-xs font-medium text-primary" title="Buttons do not work in the test">
              {button}
            </span>
          ))}
        </div>
      ) : null}

      {mark?.state === "changed" && mark.other ? (
        <div className="border-t border-dashed px-4 py-2">
          <button type="button" aria-expanded={showOther} onClick={() => setShowOther((value) => !value)} className="flex items-center gap-1 text-xs font-medium text-amber-700 hover:underline dark:text-amber-300">
            <ChevronDown className={cn("size-3.5 transition-transform", showOther && "rotate-180")} aria-hidden="true" />
            What changed from {otherLabel}
          </button>
          {showOther ? (
            <div className="pt-2">
              <LabTextDiff
                before={[mark.other.subject, mark.other.body].filter(Boolean).join("\n\n")}
                after={[message.subject, message.body].filter(Boolean).join("\n\n")}
                beforeLabel={otherLabel === "live" ? "Live" : "Draft"}
                afterLabel={otherLabel === "live" ? "Draft" : "Live"}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      <footer className="border-t bg-muted/30">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={() => setOpen((value) => !value)}
          className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-left text-xs text-muted-foreground transition hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="font-medium text-foreground">Why this text</span>
          <span className="flex items-center gap-1">
            {author.ai ? <Sparkles className="size-3 text-violet-500" aria-hidden="true" /> : <FileText className="size-3" aria-hidden="true" />}
            {author.label}
          </span>
          {message.trace?.polishRejected ? <span className="text-amber-700 dark:text-amber-300">AI version not used</span> : null}
          {overrides ? <span>{overrides} reworded message{overrides === 1 ? "" : "s"}</span> : null}
          {knowledge ? <span>based on {knowledge} knowledge item{knowledge === 1 ? "" : "s"}</span> : null}
          <ChevronDown className={cn("ml-auto size-4 transition-transform", open && "rotate-180")} aria-hidden="true" />
        </button>
        {open ? (
          <div id={panelId} className="border-t bg-card px-4 py-3">
            <WhyThisText message={message} />
          </div>
        ) : null}
      </footer>
    </article>
  );
}
