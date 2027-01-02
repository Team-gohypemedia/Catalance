import { Bot, CircleCheck, FileText, GitCompareArrows, Hourglass, Info, PenLine, RefreshCw, ShieldX, Siren, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/shared/lib/utils";
import { humanize, runStats } from "./lab-utils";

// The top of the "What happens" panel: what was tested, counts, the recipient filter, the draft/live
// view switch of a comparison and a notice when the script changed after the run.

const FILTERS = [
  { value: "all", label: "Everyone", count: "messages" },
  { value: "CLIENT", label: "Client", count: "CLIENT", dot: "bg-sky-500" },
  { value: "FREELANCER", label: "Expert", count: "FREELANCER", dot: "bg-emerald-500" },
  { value: "PM", label: "Catalance team", count: "PM", dot: "bg-violet-500" },
];

const VIEWS = [
  { value: "side", label: "Side by side" },
  { value: "draft", label: "Draft" },
  { value: "live", label: "Live" },
];

function Stat({ icon: Icon, tone, children }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", tone)}>
      <Icon className="size-3" aria-hidden="true" />
      {children}
    </span>
  );
}

function Toggle({ label, value, options, onChange, render }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1 rounded-lg bg-muted p-1 text-xs">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "flex items-center gap-1.5 rounded-md px-2.5 py-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            value === option.value ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground"
          )}
        >
          {render ? render(option) : option.label}
        </button>
      ))}
    </div>
  );
}

const differText = (count) => {
  if (!count) return "Draft and live send the same texts";
  return count === 1 ? "1 message differs between draft and live" : `${count} messages differ between draft and live`;
};

const timeOf = (ms) => {
  try {
    return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
};

// WS-A: the AI writing model the run used (draft vs live when comparing and they differ).
const labModelText = (record, shown, comparing) => {
  if (!comparing) return shown?.model || "";
  const draft = record?.draft?.model || "";
  const live = record?.live?.model || "";
  return draft === live ? draft : [draft && `draft ${draft}`, live && `live ${live}`].filter(Boolean).join(", ");
};

export default function LabResultsHeader({ record, shown, comparing, marks, view, onView, filter, onFilter, stale, running, onRerun }) {
  const stats = runStats(shown);
  const project = shown.project;
  const tested = comparing ? "Draft vs live" : record.source === "live" ? "Live training" : "Draft training";
  const aiAsked = Boolean(record.useAi);
  const usedAi = comparing ? record.draft.usedAi || record.live.usedAi : shown.usedAi;
  const meta = [project.serviceName || humanize(project.serviceKey), project.title, tested, record.ranAt ? `ran at ${timeOf(record.ranAt)}` : ""].filter(Boolean);

  return (
    <div className="space-y-3 rounded-2xl border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">What happens</h2>
          <p className="truncate text-xs text-muted-foreground">{meta.join(" · ")}</p>
        </div>
        {usedAi ? (
          <Stat icon={Sparkles} tone="bg-violet-500/10 text-violet-700 dark:text-violet-300">
            Real AI{labModelText(record, shown, comparing) ? ` · ${labModelText(record, shown, comparing)}` : ""}
          </Stat>
        ) : (
          <Stat icon={FileText} tone="bg-muted text-muted-foreground">
            Fixed wording
          </Stat>
        )}
      </div>

      {stale ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-sky-500/10 px-3 py-2 text-xs text-sky-800 dark:text-sky-200" role="status">
          <Info className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">The script or the training changed after this run.</span>
          <Button type="button" size="xs" variant="outline" onClick={onRerun} disabled={running} className="bg-background">
            <RefreshCw />
            Run again
          </Button>
        </div>
      ) : null}

      {aiAsked && !usedAi ? (
        <p className="flex items-center gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
          <Info className="size-3.5 shrink-0" aria-hidden="true" />
          The AI was not used in this run, so the texts are the fixed wording.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Toggle
          label="Show messages to"
          value={filter}
          options={FILTERS}
          onChange={onFilter}
          render={(option) => (
            <>
              {option.dot ? <span className={cn("size-2 rounded-full", option.dot)} aria-hidden="true" /> : null}
              {option.label}
              <span className="tabular-nums text-muted-foreground">{stats[option.count]}</span>
            </>
          )}
        />
        <div className="flex flex-wrap gap-1.5 sm:ml-auto">
          {stats.escalations ? (
            <Stat icon={Siren} tone="bg-amber-500/15 text-amber-800 dark:text-amber-300">
              {stats.escalations} asked a person
            </Stat>
          ) : null}
          {stats.handledByAi ? (
            <Stat icon={Bot} tone="bg-muted text-muted-foreground">
              {stats.handledByAi} handled by the AI
            </Stat>
          ) : null}
          {stats.drafts ? (
            <Stat icon={PenLine} tone="bg-sky-500/10 text-sky-700 dark:text-sky-300">
              {stats.drafts} draft{stats.drafts === 1 ? "" : "s"}
            </Stat>
          ) : null}
          {stats.queued ? (
            <Stat icon={Hourglass} tone="bg-indigo-500/10 text-indigo-700 dark:text-indigo-300">
              {stats.queued} wait{stats.queued === 1 ? "s" : ""}
            </Stat>
          ) : null}
          {stats.blocked ? (
            <Stat icon={ShieldX} tone="bg-rose-500/10 text-rose-700 dark:text-rose-300">
              {stats.blocked} stopped
            </Stat>
          ) : null}
          {stats.aiWritten ? (
            <Stat icon={Sparkles} tone="bg-violet-500/10 text-violet-700 dark:text-violet-300">
              {stats.aiWritten} written by the AI
            </Stat>
          ) : null}
        </div>
      </div>

      {comparing ? (
        <div className="flex flex-wrap items-center gap-2 border-t pt-3">
          <Toggle label="How to compare" value={view} options={VIEWS} onChange={onView} />
          <span className={cn("flex items-center gap-1.5 text-xs", marks.changed ? "text-amber-700 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-300")}>
            {marks.changed ? <GitCompareArrows className="size-3.5" aria-hidden="true" /> : <CircleCheck className="size-3.5" aria-hidden="true" />}
            {differText(marks.changed)}
          </span>
        </div>
      ) : null}
    </div>
  );
}
