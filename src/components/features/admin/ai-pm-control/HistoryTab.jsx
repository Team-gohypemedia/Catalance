import { useState } from "react";
import { toast } from "sonner";
import { Eye, FilePen, History, Loader2, RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/shared/lib/utils";
import { formatAgo, formatWhen, normalizeContent } from "./control-utils";
import { Callout, EmptyState, SectionHeading } from "./parts";
import VersionDialog from "./VersionDialog";

export default function HistoryTab({ versions, available, draftMeta, matchesLive, editorContent, setContent, ctx, getVersion, onRollback, busy }) {
  const [viewing, setViewing] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [rollingBack, setRollingBack] = useState(false);

  const rollback = async () => {
    if (!confirm) return;
    setRollingBack(true);
    try {
      const live = await onRollback(confirm.version);
      toast.success(`Version ${confirm.version} is live again${live?.version ? ` (saved as version ${live.version})` : ""}. The AI PM uses it within 30 seconds.`);
      setConfirm(null);
      setViewing(null);
    } catch (error) {
      toast.error(error?.message || "Could not roll back.");
    } finally {
      setRollingBack(false);
    }
  };

  const useAsDraft = (version) => {
    if (!version?.content) return;
    setContent(normalizeContent(version.content));
    setViewing(null);
    toast.success(`Version ${version.version}'s training is in your draft now. Publish it when you are ready.`);
  };

  return (
    <div className="space-y-4">
      <SectionHeading
        icon={History}
        title="History"
        description="Every published version, newest first. Rolling back publishes an earlier version again as a new version, so nothing is ever lost."
      />

      {!available ? (
        <Callout tone="info" title="History needs the database table">
          <p>Versions are kept once the migration is applied on this server.</p>
        </Callout>
      ) : null}

      <Card className="rounded-3xl border-border/60 shadow-xs">
        <CardContent className="p-0">
          <div className="flex flex-col gap-2 border-b p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-2xl border border-dashed border-primary/50 text-primary">
                <FilePen className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <p className="font-semibold">Your draft</p>
                <p className="text-sm text-muted-foreground">
                  {matchesLive
                    ? "Same as the live version: nothing waiting to be published."
                    : draftMeta?.updatedAt
                      ? `Not published yet · saved ${formatAgo(draftMeta.updatedAt)}${draftMeta.createdByName ? ` by ${draftMeta.createdByName}` : ""}`
                      : "Not published yet."}
                </p>
              </div>
            </div>
            {!matchesLive ? <Badge variant="outline">Draft</Badge> : null}
          </div>

          {!versions.length ? (
            <div className="p-4 sm:p-6">
              <EmptyState icon={History} title="Nothing published yet">
                Until the first version is published, the AI PM uses its built-in wording and rules. Publish from the top of the page.
              </EmptyState>
            </div>
          ) : (
            <ol className="relative divide-y">
              {versions.map((version) => {
                const live = version.status === "published";
                return (
                  <li key={version.id || version.version} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                    <div className="flex min-w-0 items-start gap-3">
                      <span
                        className={cn(
                          "flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-sm font-bold tabular-nums",
                          live ? "bg-primary text-primary-foreground shadow-sm" : "border bg-muted/30 text-muted-foreground",
                        )}
                      >
                        v{version.version}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">Version {version.version}</span>
                          {live ? <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">Live</Badge> : null}
                        </div>
                        <p className={cn("truncate text-sm", version.note ? "" : "italic text-muted-foreground")}>{version.note || "No note"}</p>
                        <p className="text-xs text-muted-foreground" title={formatWhen(version.publishedAt)}>
                          {formatAgo(version.publishedAt)}
                          {version.createdByName ? ` · ${version.createdByName}` : ""}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-2 pl-13 sm:pl-0">
                      <Button variant="outline" size="sm" className="rounded-full" onClick={() => setViewing(version)}>
                        <Eye className="mr-1.5 h-4 w-4" aria-hidden="true" />
                        View
                      </Button>
                      {!live ? (
                        <Button variant="outline" size="sm" className="rounded-full" onClick={() => setConfirm(version)} disabled={!available || busy}>
                          <RotateCcw className="mr-1.5 h-4 w-4" aria-hidden="true" />
                          Roll back to this
                        </Button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </CardContent>
      </Card>

      <VersionDialog
        target={viewing}
        onClose={() => setViewing(null)}
        getVersion={getVersion}
        editorContent={editorContent}
        ctx={ctx}
        canRollback={available && !busy}
        onRollback={(version) => setConfirm(version)}
        onUseAsDraft={useAsDraft}
      />

      <AlertDialog open={Boolean(confirm)} onOpenChange={(open) => !open && !rollingBack && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Roll back to version {confirm?.version}?</AlertDialogTitle>
            <AlertDialogDescription>
              The AI PM uses version {confirm?.version}&apos;s style, knowledge, messages and rules again within 30 seconds. It is published as a new
              version, so you can come back. Your draft is replaced by it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={rollingBack}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void rollback();
              }}
              disabled={rollingBack}
            >
              {rollingBack ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />}
              Roll back
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
