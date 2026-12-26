import { useEffect, useMemo, useState } from "react";
import { CopyPlus, RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { diffContent, formatWhen, localStats } from "./control-utils";
import { Callout } from "./parts";
import ContentDiff from "./ContentDiff";

// One published version: what it holds and how it differs from the editor.

function Stat({ label, value }) {
  return (
    <div className="rounded-xl border bg-muted/20 px-3 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}

export default function VersionDialog({ target, onClose, getVersion, editorContent, ctx, canRollback, onRollback, onUseAsDraft }) {
  const [state, setState] = useState({ loading: false, error: "", version: null });
  const versionNumber = target?.version ?? null;

  useEffect(() => {
    if (versionNumber === null) return undefined;
    let cancelled = false;
    setState({ loading: true, error: "", version: null });
    getVersion(versionNumber)
      .then((version) => {
        if (!cancelled) setState({ loading: false, error: version ? "" : "This version was not found.", version });
      })
      .catch((error) => {
        if (!cancelled) setState({ loading: false, error: error?.message || "Could not load this version.", version: null });
      });
    return () => {
      cancelled = true;
    };
  }, [versionNumber, getVersion]);

  const stats = useMemo(() => (state.version ? localStats(state.version.content, ctx.catalog) : null), [state.version, ctx.catalog]);
  const diff = useMemo(() => (state.version ? diffContent(state.version.content, editorContent, ctx) : null), [state.version, editorContent, ctx]);
  const isLive = target?.status === "published";

  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            Version {versionNumber}
            {isLive ? <Badge>Live</Badge> : null}
          </DialogTitle>
          <DialogDescription>
            {[target?.publishedAt ? `Published ${formatWhen(target.publishedAt)}` : null, target?.createdByName ? `by ${target.createdByName}` : null].filter(Boolean).join(" ")}
            {target?.note ? ` · “${target.note}”` : ""}
          </DialogDescription>
        </DialogHeader>

        {state.loading ? (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {Array.from({ length: 6 }, (_, index) => (
                <Skeleton key={index} className="h-14 rounded-xl" />
              ))}
            </div>
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-24 rounded-xl" />
          </div>
        ) : state.error ? (
          <Callout tone="danger" title="Could not open this version">
            <p>{state.error}</p>
          </Callout>
        ) : stats ? (
          <div className="space-y-5">
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              <Stat label="Style" value={stats.instructionsChars ? stats.instructionsChars.toLocaleString() : "–"} />
              <Stat label="FAQs" value={stats.faqs} />
              <Stat label="Notes" value={stats.notes} />
              <Stat label="Services" value={stats.services} />
              <Stat label="Messages" value={stats.messages} />
              <Stat label="Rules" value={stats.settings} />
            </div>
            <div className="space-y-2">
              <p className="text-sm font-semibold">From this version to your draft</p>
              <p className="text-xs text-muted-foreground">Green is in your draft and not in this version; red is in this version and not in your draft.</p>
              <ContentDiff diff={diff} services={ctx.services} emptyText="Your draft is the same as this version." />
            </div>
          </div>
        ) : null}

        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={() => onUseAsDraft(state.version)} disabled={!state.version || !diff?.total}>
            <CopyPlus className="mr-2 h-4 w-4" aria-hidden="true" />
            Use as draft
          </Button>
          {!isLive ? (
            <Button onClick={() => onRollback(target)} disabled={!canRollback}>
              <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
              Roll back to this
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
