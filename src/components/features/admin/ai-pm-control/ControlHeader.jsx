import {
  BrainCircuit,
  CircleAlert,
  CircleCheckBig,
  CloudAlert,
  CloudCheck,
  CloudUpload,
  FlaskConical,
  Loader2,
  PenLine,
  Power,
  RefreshCw,
  Rocket,
  Sparkles,
  Undo2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatAgo, formatWhen, plural } from "./control-utils";
import { Pill } from "./parts";

const Spinner = (props) => <Loader2 {...props} className={`${props.className || ""} animate-spin`} />;

function DraftPill({ saveStatus, matchesLive, problemCount, saveError, lastSavedAt, onSaveNow, onShowProblems }) {
  switch (saveStatus) {
    case "unavailable":
      return (
        <Pill tone="warning" icon={CloudAlert} title="Edits stay in this browser tab until training is set up on the server.">
          Not saved: training not set up
        </Pill>
      );
    case "conflict":
      return (
        <Pill tone="danger" icon={CircleAlert}>
          Someone else saved the draft
        </Pill>
      );
    case "saving":
      return (
        <Pill tone="neutral" icon={Spinner}>
          Saving…
        </Pill>
      );
    case "error":
      return (
        <Pill tone="danger" icon={CloudAlert} onClick={saveError?.errors?.length ? onShowProblems : onSaveNow} title={saveError?.message || "Try again"}>
          {saveError?.errors?.length ? `Not saved: ${plural(saveError.errors.length, "problem")} to fix` : "Not saved: try again"}
        </Pill>
      );
    case "blocked":
      return (
        <Pill tone="warning" icon={PenLine} onClick={onShowProblems} title="Autosave waits until these are fixed">
          Unsaved changes · {plural(problemCount, "thing")} to fix
        </Pill>
      );
    case "pending":
      return (
        <Pill tone="warning" icon={CloudUpload} onClick={onSaveNow} title="Saves on its own in a moment. Ctrl+S saves now.">
          Unsaved changes
        </Pill>
      );
    default:
      return (
        <Pill tone={matchesLive ? "success" : "primary"} icon={CloudCheck} title={lastSavedAt ? `Saved ${formatAgo(lastSavedAt)}` : "Ctrl+S saves now"}>
          {matchesLive ? "All changes saved" : "All changes saved · not published yet"}
        </Pill>
      );
  }
}

export default function ControlHeader({
  loading,
  live,
  status,
  aiWritingOn,
  saveStatus,
  saveError,
  lastSavedAt,
  matchesLive,
  problemCount,
  canPublish,
  canDiscard,
  busy,
  onPublish,
  onDiscard,
  onReload,
  onSaveNow,
  onShowProblems,
  onOpenLab,
}) {
  const aiWriting = Boolean(status?.llm) && aiWritingOn;
  return (
    <div className="relative overflow-hidden rounded-3xl border border-border/60 bg-card p-5 shadow-xs sm:p-6">
      <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-primary/10 blur-3xl" aria-hidden="true" />
      <div className="relative flex flex-col gap-5 xl:flex-row xl:items-start xl:justify-between">
        <div className="flex min-w-0 gap-4">
          <span className="hidden h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-primary to-primary/60 text-primary-foreground shadow-md sm:flex">
            <BrainCircuit className="h-7 w-7" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">AI PM Control</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground sm:text-base">
              Train how the AI project manager writes, answers and decides. Test changes safely, then publish.
            </p>
            {loading ? (
              <div className="mt-3 flex flex-wrap gap-2">
                <Skeleton className="h-7 w-40 rounded-full" />
                <Skeleton className="h-7 w-32 rounded-full" />
                <Skeleton className="h-7 w-24 rounded-full" />
              </div>
            ) : (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {live ? (
                  <Pill
                    tone="success"
                    icon={CircleCheckBig}
                    title={`Published ${formatWhen(live.publishedAt)}${live.createdByName ? ` by ${live.createdByName}` : ""}`}
                  >
                    Live: version {live.version}
                    {live.createdByName ? ` · ${live.createdByName}` : ""}
                    {live.publishedAt ? ` · ${formatAgo(live.publishedAt)}` : ""}
                  </Pill>
                ) : (
                  <Pill tone="neutral" icon={Sparkles} title="The AI PM uses its built-in wording and rules.">
                    Not trained yet
                  </Pill>
                )}
                <DraftPill
                  saveStatus={saveStatus}
                  matchesLive={matchesLive}
                  problemCount={problemCount}
                  saveError={saveError}
                  lastSavedAt={lastSavedAt}
                  onSaveNow={onSaveNow}
                  onShowProblems={onShowProblems}
                />
                {status ? (
                  <Pill tone={status.enabled ? "success" : "warning"} icon={Power} title={status.enabled ? "The AI PM runs on this server." : "The AI PM is switched off on the server."}>
                    AI PM {status.enabled ? "on" : "off"}
                  </Pill>
                ) : null}
                {status ? (
                  <Pill tone={aiWriting ? "info" : "neutral"} icon={Sparkles} title={aiWriting ? "The AI words messages in your style" : "Messages go out in the fixed wording"}>
                    {aiWriting ? `AI writing: ${status.model || "on"}` : "AI off: fixed wording only"}
                  </Pill>
                ) : null}
                {status?.dryRun ? (
                  <Pill tone="info" icon={FlaskConical}>
                    Dry run: nothing is sent
                  </Pill>
                ) : null}
              </div>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button variant="ghost" size="icon" className="rounded-full" onClick={onReload} disabled={loading} aria-label="Reload from the server" title="Reload">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          </Button>
          <Button variant="outline" className="rounded-full" onClick={onOpenLab} disabled={loading}>
            <FlaskConical className="mr-2 h-4 w-4" aria-hidden="true" />
            Test lab
          </Button>
          <Button variant="outline" className="rounded-full" onClick={onDiscard} disabled={!canDiscard || busy}>
            <Undo2 className="mr-2 h-4 w-4" aria-hidden="true" />
            Discard draft
          </Button>
          <Button className="rounded-full" onClick={onPublish} disabled={!canPublish}>
            <Rocket className="mr-2 h-4 w-4" aria-hidden="true" />
            Publish
          </Button>
        </div>
      </div>
    </div>
  );
}
