import {
  BookOpenText,
  BriefcaseBusiness,
  Check,
  MessageSquareText,
  NotebookPen,
  PenLine,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/shared/lib/utils";
import { changeValueText } from "./control-utils";
import { DiffText } from "./parts";

// The AI helper's proposal (POST /teach) or the starter knowledge (POST /starter), change by change.

const TYPE_INFO = {
  instructions: { icon: PenLine, name: "Style" },
  faq: { icon: BookOpenText, name: "FAQ" },
  note: { icon: NotebookPen, name: "Note" },
  service: { icon: BriefcaseBusiness, name: "Service notes" },
  message: { icon: MessageSquareText, name: "Message" },
  setting: { icon: SlidersHorizontal, name: "Rule" },
};

const ACTION_INFO = {
  add: { label: "New", tone: "bg-emerald-500/10 text-emerald-700 border-emerald-500/30 dark:text-emerald-300" },
  update: { label: "Changed", tone: "bg-sky-500/10 text-sky-700 border-sky-500/30 dark:text-sky-300" },
  remove: { label: "Removed", tone: "bg-destructive/10 text-destructive border-destructive/30" },
  reset: { label: "Back to built-in", tone: "bg-muted text-muted-foreground border-border" },
};

function ChangeRow({ change, fields, state, onApply, readOnly }) {
  const info = TYPE_INFO[change.type] || { icon: Sparkles, name: change.type };
  const action = ACTION_INFO[change.action] || ACTION_INFO.update;
  const Icon = info.icon;
  const before = changeValueText(change, change.before, fields);
  const after = changeValueText(change, change.after, fields);
  const short = change.type === "setting" || (before.length < 60 && after.length < 60 && !before.includes("\n") && !after.includes("\n"));
  return (
    <li className={cn("rounded-2xl border p-3 transition", state === "applied" && "border-emerald-500/40 bg-emerald-500/5", state === "failed" && "border-amber-500/40")}>
      <div className="flex flex-wrap items-start gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{info.name}</span>
            <span className={cn("rounded-full border px-1.5 py-0 text-[10px] font-semibold", action.tone)}>{action.label}</span>
          </div>
          <p className="mt-0.5 font-medium leading-snug">{change.label || change.key || info.name}</p>
        </div>
        {readOnly ? null : state === "applied" ? (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            Applied
          </span>
        ) : (
          <Button size="sm" variant="outline" className="h-7 rounded-full px-3 text-xs" onClick={onApply}>
            Apply
          </Button>
        )}
      </div>
      {before || after ? (
        <div className="mt-2 pl-11">
          {short ? (
            <p className="flex flex-wrap items-center gap-2 text-sm">
              {before ? <span className="rounded-md bg-destructive/10 px-1.5 py-0.5 text-destructive line-through decoration-destructive/50">{before}</span> : null}
              {before && after ? <span className="text-muted-foreground">→</span> : null}
              {after ? <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-emerald-800 dark:text-emerald-200">{after}</span> : null}
            </p>
          ) : (
            <DiffText before={before} after={after} />
          )}
        </div>
      ) : null}
      {state === "failed" ? (
        <p className="mt-2 pl-11 text-xs text-amber-700 dark:text-amber-300">
          This one could not be applied on its own (the text it changes was edited meanwhile). Ask again, or edit it by hand.
        </p>
      ) : null}
    </li>
  );
}

/**
 * review = { title, request?, summary, changes, states: { [index]: "applied"|"failed" }, errors, skipped?, canUndo }
 */
export default function TeachReview({ review, fields, onApply, onApplyAll, onDiscard, onUndo, readOnly = false }) {
  const pending = review.changes.filter((_, index) => review.states[index] !== "applied").length;
  const anyApplied = Object.values(review.states).includes("applied");
  return (
    <div className="space-y-4 rounded-3xl border border-primary/30 bg-gradient-to-b from-primary/5 to-transparent p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="flex items-center gap-2 font-semibold">
            <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
            {review.title}
          </p>
          {review.request ? <p className="text-xs text-muted-foreground">You asked: &ldquo;{review.request}&rdquo;</p> : null}
          {review.summary ? <p className="text-sm">{review.summary}</p> : null}
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {anyApplied && review.canUndo ? (
            <Button variant="ghost" size="sm" onClick={onUndo}>
              <Undo2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Undo
            </Button>
          ) : null}
          <Button variant="outline" size="sm" onClick={onDiscard}>
            <X className="mr-1.5 h-4 w-4" aria-hidden="true" />
            {pending && !readOnly ? "Discard" : "Close"}
          </Button>
          {!readOnly && pending ? (
            <Button size="sm" onClick={onApplyAll}>
              <Check className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Apply all ({pending})
            </Button>
          ) : null}
        </div>
      </div>

      {review.changes.length ? (
        <ul className="space-y-2">
          {review.changes.map((change, index) => (
            <ChangeRow
              key={`${change.type}-${change.key || change.label}-${index}`}
              change={change}
              fields={fields}
              state={review.states[index]}
              onApply={() => onApply(index)}
              readOnly={readOnly}
            />
          ))}
        </ul>
      ) : (
        <p className="rounded-2xl border border-dashed p-4 text-center text-sm text-muted-foreground">No change was proposed. Try saying it another way.</p>
      )}

      {review.skipped?.length ? (
        <div className="text-sm">
          <p className="font-medium">Already in your training ({review.skipped.length})</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
            {review.skipped.map((item, index) => (
              <li key={`${item}-${index}`}>{item}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {review.errors?.length ? (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          <p className="font-medium">The AI helper also noted</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {review.errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
