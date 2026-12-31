// The project chat on the PM project page: the message list (with files and meeting cards), the
// composer (who sees it, a file, send) and the "last messages" card of the Overview tab.
// Files: uploaded with pm-files-api.js uploadChatFile and shown only when their link is http(s)
// (readMessageAttachment). The page keeps the draft, so switching tabs does not lose it.
import { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useParams } from "react-router-dom";
import CalendarIcon from "lucide-react/dist/esm/icons/calendar";
import ExternalLink from "lucide-react/dist/esm/icons/external-link";
import FileText from "lucide-react/dist/esm/icons/file-text";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import Lock from "lucide-react/dist/esm/icons/lock";
import Eye from "lucide-react/dist/esm/icons/eye";
import MessageCircle from "lucide-react/dist/esm/icons/message-circle";
import Paperclip from "lucide-react/dist/esm/icons/paperclip";
import Send from "lucide-react/dist/esm/icons/send";
import X from "lucide-react/dist/esm/icons/x";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/shared/lib/utils";
import { formatDayTimeIST } from "@/modules/project-manager/lib/pm-plain";
import {
  MESSAGE_AUDIENCES,
  describeMessageAudience,
  messageScopeTag,
  readMessageScope,
} from "@/modules/project-manager/lib/pm-project-view";
import {
  CHAT_FILE_ACCEPT,
  CHAT_FILE_KINDS_TEXT,
  describeFileKind,
  formatFileSize,
  isImageAttachment,
  readMessageAttachment,
} from "@/modules/project-manager/services/pm-files-api";
import { isUsableMeetingLink } from "@/shared/lib/pm-workspace";
import { chatSenderLabel, isTeamMessage } from "@/shared/lib/chat-labels";
import { ChatSummary } from "@/modules/project-manager/components/chat/ChatSummary";

// The Catalance side (the AI, a project manager, the team) is on the right.
const isPmMessage = (message) => isTeamMessage(message);

// Meeting messages the server posts ("Meeting "Project Sync" scheduled for ... Join Meeting: https://...").
const readMeetingMessage = (text) => {
  const isMeeting =
    /meeting/i.test(text) &&
    (text.includes("scheduled") || text.includes("Invitation") || text.includes("Join") || text.includes("Project Sync"));
  if (!isMeeting) return null;
  const titleMatch = text.match(/"([^"]+)"/);
  const linkMatch = text.match(/https?:\/\/[^\s]+/);
  const rawLink = linkMatch ? linkMatch[0].replace(/[.,;)]+$/, "") : "";
  const timeMatch = text.match(/scheduled for ([^\n.]+)/i);
  let when = timeMatch ? timeMatch[1].replace(/\.?\s*Join Meeting.*$/i, "").trim() : "";
  if (!when) {
    const fallbackTime = text.match(/\b\d{1,2}\/\d{1,2}\/\d{4}[^.]*/);
    if (fallbackTime) when = fallbackTime[0].trim();
  }
  return {
    title: titleMatch ? titleMatch[1] : "Project Sync",
    link: isUsableMeetingLink(rawLink) ? rawLink : "",
    when,
  };
};

function MessageAttachment({ attachment }) {
  const size = formatFileSize(attachment.size);
  if (attachment.isImage) {
    return (
      <figure className="min-w-0 space-y-1">
        <a
          href={attachment.url}
          target="_blank"
          rel="noopener noreferrer"
          className="block overflow-hidden rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`Open ${attachment.name} in a new tab`}
        >
          <img
            src={attachment.url}
            alt={attachment.name}
            loading="lazy"
            className="block max-h-56 w-auto max-w-full rounded-xl bg-muted object-cover"
          />
        </a>
        <figcaption className="truncate text-xs text-muted-foreground">{[attachment.name, size].filter(Boolean).join(" · ")}</figcaption>
      </figure>
    );
  }
  return (
    <a
      href={attachment.url}
      target="_blank"
      rel="noopener noreferrer"
      download={attachment.name}
      aria-label={`Download ${attachment.name}${size ? `, ${size}` : ""}`}
      className="flex min-h-11 w-full min-w-0 max-w-xs items-center gap-3 rounded-xl border border-border bg-card px-3 py-2 text-left text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <FileText className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{attachment.name}</span>
        <span className="block text-xs text-muted-foreground">{[describeFileKind(attachment), size].filter(Boolean).join(" · ")}</span>
      </span>
    </a>
  );
}

MessageAttachment.propTypes = {
  attachment: PropTypes.shape({
    url: PropTypes.string.isRequired,
    name: PropTypes.string,
    size: PropTypes.number,
    isImage: PropTypes.bool,
  }).isRequired,
};

export function ChatMessage({ message, compact = false }) {
  const mine = isPmMessage(message);
  const { scope, text } = readMessageScope(message?.content);
  const tag = messageScopeTag(scope);
  const attachment = readMessageAttachment(message);
  const meeting = text ? readMeetingMessage(text) : null;
  const when = formatDayTimeIST(message?.createdAt);

  return (
    <div className={cn("flex min-w-0 flex-col", mine ? "items-end" : "items-start")}>
      <p className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
        {/* "You" on your own messages; else "AI project manager", "Project manager (name)", "Client", "Expert". */}
        <span className="font-medium text-foreground">{message?.isMine ? "You" : chatSenderLabel(message)}</span>
        {when ? <span>{when}</span> : null}
        {tag ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-border px-1.5 py-px text-[11px]">
            <Lock className="size-3" aria-hidden="true" />
            {tag}
          </span>
        ) : null}
      </p>
      <div
        className={cn(
          "min-w-0 max-w-[92%] space-y-2 rounded-2xl border px-3.5 py-2.5 text-sm break-words sm:max-w-[80%]",
          mine ? "rounded-tr-sm border-primary/20 bg-primary/5 text-foreground" : "rounded-tl-sm border-border/70 bg-muted/50 text-foreground",
          compact && "max-w-full sm:max-w-full"
        )}
      >
        {meeting ? (
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <CalendarIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Meeting scheduled</p>
                <p className="font-medium">{meeting.title}</p>
              </div>
            </div>
            {meeting.when ? <p className="text-xs text-muted-foreground">{meeting.when}</p> : null}
            {meeting.link ? (
              <Button asChild variant="outline" size="sm" className="rounded-full">
                <a href={meeting.link} target="_blank" rel="noopener noreferrer">
                  Join meeting
                  <ExternalLink className="size-3.5" aria-hidden="true" />
                </a>
              </Button>
            ) : null}
          </div>
        ) : text ? (
          <p className={cn("whitespace-pre-wrap", compact && "line-clamp-3")}>{text}</p>
        ) : null}
        {attachment ? <MessageAttachment attachment={attachment} /> : null}
        {!text && !attachment ? <p className="text-muted-foreground">(empty message)</p> : null}
      </div>
    </div>
  );
}

ChatMessage.propTypes = {
  message: PropTypes.object.isRequired,
  compact: PropTypes.bool,
};

export function ChatMessageList({ messages, loading = false, className = "", projectId = "" }) {
  const scrollRef = useRef(null);
  const count = messages.length;
  // The project page's route gives the project when the page does not pass it.
  const params = useParams();
  const summaryProjectId = String(projectId || params?.projectId || "");
  const lastMessageId = count > 0 ? String(messages[count - 1]?.id || "") : "";

  useEffect(() => {
    const box = scrollRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [count]);

  return (
    <>
      {/* Two lines: the facts, and where the problem is (PM only) */}
      <ChatSummary projectId={summaryProjectId} refreshKey={lastMessageId} className="sm:px-5" />
      <div ref={scrollRef} className={cn("subtle-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-5", className)}>
        {loading && count === 0 ? (
          <p className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Loading messages...
          </p>
        ) : count > 0 ? (
          messages.map((message) => <ChatMessage key={message.id} message={message} />)
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
            <MessageCircle className="size-8 text-muted-foreground/60" aria-hidden="true" />
            <p className="text-sm text-muted-foreground">No messages yet. Send the first one.</p>
          </div>
        )}
      </div>
    </>
  );
}

ChatMessageList.propTypes = {
  messages: PropTypes.arrayOf(PropTypes.object).isRequired,
  loading: PropTypes.bool,
  className: PropTypes.string,
  // The project whose chat summary shows above the list (default: the route's :projectId).
  projectId: PropTypes.string,
};

export function ChatComposer({
  value,
  onChange,
  scope,
  onScopeChange,
  pendingFile = null,
  onPickFile,
  onRemoveFile,
  onSend,
  sending = false,
  uploading = false,
  clientName = "",
  expertName = "",
}) {
  const fileInputRef = useRef(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const audience = describeMessageAudience(scope, { clientName, expertName });
  const file = pendingFile?.file || null;
  const fileIsImage = file ? isImageAttachment({ type: file.type, name: file.name }) : false;
  const canSend = !sending && !audience.blocked && Boolean(value.trim() || file);

  useEffect(() => {
    if (!file || !fileIsImage || typeof URL?.createObjectURL !== "function") {
      setPreviewUrl("");
      return undefined;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file, fileIsImage]);

  const submit = (event) => {
    event.preventDefault();
    if (canSend) onSend();
  };

  return (
    <form onSubmit={submit} className="space-y-3 border-t border-border/70 bg-card p-3 sm:p-4">
      <fieldset className="space-y-1.5">
        <legend className="sr-only">Who sees this message</legend>
        <div role="radiogroup" aria-label="Who sees this message" className="flex flex-wrap gap-1.5">
          {MESSAGE_AUDIENCES.map((option) => {
            const active = scope === option.value;
            const disabled = option.value === "FREELANCER" && !expertName;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={disabled || sending}
                onClick={() => onScopeChange(option.value)}
                className={cn(
                  "h-8 rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
                  active ? "border-foreground/40 bg-muted text-foreground" : "border-border bg-background text-muted-foreground hover:bg-muted/60"
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
        <p className={cn("flex items-start gap-1.5 text-xs", audience.blocked ? "text-amber-800 dark:text-amber-300" : "text-muted-foreground")}>
          {scope === "BOTH" ? <Eye className="mt-px size-3.5 shrink-0" aria-hidden="true" /> : <Lock className="mt-px size-3.5 shrink-0" aria-hidden="true" />}
          <span>{audience.text}</span>
        </p>
      </fieldset>

      {file ? (
        <div className="flex min-w-0 items-center gap-3 rounded-xl border border-border/70 bg-muted/40 p-2">
          {previewUrl ? (
            <img src={previewUrl} alt="" className="size-12 shrink-0 rounded-lg object-cover" />
          ) : (
            <span aria-hidden="true" className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-card text-muted-foreground">
              <FileText className="size-5" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-foreground">{file.name}</p>
            <p className="text-xs text-muted-foreground">
              {uploading
                ? "Uploading..."
                : [describeFileKind({ type: file.type, name: file.name }), formatFileSize(file.size), pendingFile?.uploaded ? "uploaded" : ""]
                    .filter(Boolean)
                    .join(" · ")}
            </p>
          </div>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${file.name}`} disabled={sending} onClick={onRemoveFile}>
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
      ) : null}

      <div className="flex items-end gap-2">
        <input
          ref={fileInputRef}
          type="file"
          accept={CHAT_FILE_ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            const picked = event.target.files?.[0] || null;
            // Let the same file be picked again after a remove.
            event.target.value = "";
            if (picked) onPickFile(picked);
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-11 shrink-0 rounded-xl"
          aria-label={`Attach a file (${CHAT_FILE_KINDS_TEXT}, up to 25 MB)`}
          title="Attach a file"
          disabled={sending}
          onClick={() => fileInputRef.current?.click()}
        >
          <Paperclip className="size-4" aria-hidden="true" />
        </Button>
        <label htmlFor="pm-project-composer" className="sr-only">
          Message
        </label>
        <Textarea
          id="pm-project-composer"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent?.isComposing) {
              event.preventDefault();
              if (canSend) onSend();
            }
          }}
          rows={1}
          disabled={sending}
          placeholder={file ? "Add a note (optional)" : "Write a message"}
          className="max-h-40 min-h-11 flex-1 resize-y rounded-xl"
        />
        <Button type="submit" size="icon" className="size-11 shrink-0 rounded-xl" aria-label="Send message" disabled={!canSend}>
          {sending ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Send className="size-4" aria-hidden="true" />}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">Enter sends. Shift + Enter starts a new line.</p>
    </form>
  );
}

ChatComposer.propTypes = {
  value: PropTypes.string.isRequired,
  onChange: PropTypes.func.isRequired,
  scope: PropTypes.string.isRequired,
  onScopeChange: PropTypes.func.isRequired,
  pendingFile: PropTypes.shape({ file: PropTypes.object, uploaded: PropTypes.object }),
  onPickFile: PropTypes.func.isRequired,
  onRemoveFile: PropTypes.func.isRequired,
  onSend: PropTypes.func.isRequired,
  sending: PropTypes.bool,
  uploading: PropTypes.bool,
  clientName: PropTypes.string,
  expertName: PropTypes.string,
};

/** The Overview card: the last three messages and a way into the Messages tab. */
export function RecentMessages({ messages, loading = false, onOpen }) {
  const last = messages.slice(-3);
  return (
    <section aria-labelledby="pm-recent-messages" className="rounded-2xl border border-border/70 bg-card p-4 shadow-xs sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 id="pm-recent-messages" className="text-sm font-semibold text-foreground">
          Latest messages
        </h3>
        <Button type="button" variant="ghost" size="sm" className="rounded-full" onClick={onOpen}>
          Open messages
        </Button>
      </div>
      {loading && last.length === 0 ? (
        <p className="text-sm text-muted-foreground">Loading messages...</p>
      ) : last.length > 0 ? (
        <div className="space-y-3">
          {last.map((message) => (
            <ChatMessage key={message.id} message={message} compact />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No messages yet.</p>
      )}
    </section>
  );
}

RecentMessages.propTypes = {
  messages: PropTypes.arrayOf(PropTypes.object).isRequired,
  loading: PropTypes.bool,
  onOpen: PropTypes.func.isRequired,
};
