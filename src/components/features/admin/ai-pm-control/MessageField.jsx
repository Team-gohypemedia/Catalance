import { memo, useRef } from "react";
import { Eye, Lock, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/shared/lib/utils";
import { isMultiLine, messageMax, previewParts } from "./control-utils";
import { CharCount, RoleBadge, TextArea } from "./parts";

// One fixed sentence of the AI PM: the team's wording, its placeholders, a live preview.

const BUBBLE = {
  FREELANCER: "border-violet-500/20 bg-violet-500/5",
  CLIENT: "border-sky-500/20 bg-sky-500/5",
  ANY: "border-border bg-muted/30",
};

function MessageField({ entry, value, reworded, unpublished, problems, onSet, onReset, locked = false, lockUnpublished = false, onToggleLock, samples }) {
  const ref = useRef(null);
  const caret = useRef(null);
  const id = `msg-${entry.key}`;
  const multi = isMultiLine(entry);
  const lockable = entry.kind !== "subject" && typeof onToggleLock === "function";
  const parts = previewParts(value.trim() ? value : entry.text, samples, entry.vars || []);

  const remember = (event) => {
    caret.current = { start: event.target.selectionStart, end: event.target.selectionEnd };
  };

  const insert = (name) => {
    const token = `{${name}}`;
    const start = caret.current?.start ?? value.length;
    const end = caret.current?.end ?? start;
    const before = value.slice(0, start);
    const spacer = before && !/\s$/.test(before) && start === value.length ? " " : "";
    const next = `${before}${spacer}${token}${value.slice(end)}`;
    const position = start + spacer.length + token.length;
    caret.current = { start: position, end: position };
    onSet(entry.key, next);
    window.requestAnimationFrame(() => {
      const element = ref.current;
      if (!element) return;
      element.focus();
      element.setSelectionRange(position, position);
    });
  };

  return (
    <div className={cn("space-y-2 rounded-2xl border p-3 sm:p-4", reworded ? "border-primary/40 bg-primary/[0.03]" : "bg-card", problems.length && "border-destructive/50")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <Label htmlFor={id} className="font-semibold">
            {entry.label}
          </Label>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">{entry.kindName || entry.kind}</span>
            <RoleBadge role={entry.role} />
            {reworded ? <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">Reworded</span> : null}
            {unpublished || lockUnpublished ? <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">Not published</span> : null}
            {locked ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                <Lock className="h-3 w-3" aria-hidden="true" />
                Locked
              </span>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {lockable ? (
            <label
              className="flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs text-muted-foreground"
              title="Locked: sent exactly as written. The AI never rewords a message that uses this text."
            >
              <Switch checked={locked} onCheckedChange={(next) => onToggleLock(entry, next)} aria-label={`Lock "${entry.label}"`} className="scale-75" />
              Lock
            </label>
          ) : null}
          {reworded || value !== entry.text ? (
            <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => onReset(entry.key)}>
              <RotateCcw className="mr-1 h-3 w-3" aria-hidden="true" />
              Reset to built-in
            </Button>
          ) : null}
        </div>
      </div>

      {multi ? (
        <TextArea
          id={id}
          ref={ref}
          value={value}
          onChange={(event) => {
            remember(event);
            onSet(entry.key, event.target.value);
          }}
          onSelect={remember}
          rows={Math.min(6, Math.max(2, Math.ceil(value.length / 90)))}
          aria-invalid={problems.length ? true : undefined}
          className="resize-y"
        />
      ) : (
        <Input
          id={id}
          ref={ref}
          value={value}
          onChange={(event) => {
            remember(event);
            onSet(entry.key, event.target.value);
          }}
          onSelect={remember}
          aria-invalid={problems.length ? true : undefined}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1" aria-label="Placeholders">
          {(entry.vars || []).map((name) => (
            <button
              key={name}
              type="button"
              onClick={() => insert(name)}
              className="rounded-md border bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground transition hover:border-primary hover:text-foreground"
              title={`Add {${name}}; it is filled in, e.g. "${samples[name] ?? name}"`}
            >
              {`{${name}}`}
            </button>
          ))}
          {!(entry.vars || []).length ? <span className="text-[11px] text-muted-foreground">No placeholders here</span> : null}
        </div>
        <CharCount value={value} max={messageMax(entry)} />
      </div>

      <div className={cn("rounded-xl border px-3 py-2 text-sm", BUBBLE[entry.role] || BUBBLE.ANY)}>
        <p className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          <Eye className="h-3 w-3" aria-hidden="true" />
          Preview
        </p>
        <p className="whitespace-pre-wrap wrap-break-word leading-relaxed">
          {parts.map((part, index) =>
            part.placeholder ? (
              <mark
                key={index}
                className={cn("rounded px-0.5", part.unknown ? "bg-destructive/15 text-destructive" : "bg-primary/15 text-foreground")}
                title={part.unknown ? "Not filled in here" : `{${part.placeholder}}`}
              >
                {part.text}
              </mark>
            ) : (
              <span key={index}>{part.text}</span>
            ),
          )}
        </p>
      </div>

      {problems.map((problem) => (
        <p key={problem} className="text-xs font-medium text-destructive">
          {problem}
        </p>
      ))}
      {entry.hint ? <p className="text-xs text-muted-foreground">{entry.hint}</p> : null}
      {locked && lockable ? (
        <p className="text-xs text-muted-foreground">Locked: the message that uses this text is sent exactly as written. To a Hindi or Hinglish speaker the built-in translation is sent, because the AI does not translate a locked text.</p>
      ) : null}
      {/* round 4: change rounds have "No limit" by default, so a round number in a text is dropped when sent */}
      {/\{(?:round|max)\}/.test(value) ? (
        <p className="text-xs font-medium text-amber-600">
          This text uses {"{round}"} or {"{max}"}. With Rules → &quot;Change rounds included in each part&quot; on &quot;No limit&quot;, they are left out of the sent message (with the words around them in brackets). Clients should not be told a number of rounds.
        </p>
      ) : null}
      {reworded ? (
        <p className="whitespace-pre-wrap wrap-break-word text-xs text-muted-foreground">
          <span className="font-medium">Built-in:</span> {entry.text}
        </p>
      ) : null}
      {!value.trim() && value !== entry.text ? <p className="text-xs text-muted-foreground">Empty: the built-in text is used.</p> : null}
    </div>
  );
}

const same = (a, b) =>
  a.entry === b.entry &&
  a.value === b.value &&
  a.reworded === b.reworded &&
  a.unpublished === b.unpublished &&
  a.samples === b.samples &&
  a.onSet === b.onSet &&
  a.onReset === b.onReset &&
  a.locked === b.locked &&
  a.lockUnpublished === b.lockUnpublished &&
  a.onToggleLock === b.onToggleLock &&
  a.problems.join("\n") === b.problems.join("\n");

export default memo(MessageField, same);
