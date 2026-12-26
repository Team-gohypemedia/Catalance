import { useState } from "react";
import { BookOpenText, BriefcaseBusiness, ChevronDown, Loader2, MessageSquareText, NotebookPen, PenLine, Rocket, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/shared/lib/utils";
import { diffPhrases, plural } from "./control-utils";
import { Callout } from "./parts";
import ContentDiff from "./ContentDiff";

function Tile({ icon: Icon, label, part, flag = null }) {
  const counts = part ? [part.added.length, part.changed.length, part.removed.length] : null;
  const changed = flag !== null ? flag : counts.some(Boolean);
  return (
    <div className={cn("rounded-2xl border p-3", changed ? "border-primary/40 bg-primary/5" : "bg-muted/20")}>
      <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        {label}
      </p>
      {flag !== null ? (
        <p className={cn("mt-1 text-sm font-semibold", !changed && "text-muted-foreground")}>{changed ? "Changed" : "No change"}</p>
      ) : changed ? (
        <p className="mt-1 flex flex-wrap gap-x-2 text-sm font-semibold tabular-nums">
          {counts[0] ? <span className="text-emerald-600 dark:text-emerald-400">+{counts[0]}</span> : null}
          {counts[1] ? <span className="text-sky-600 dark:text-sky-400">~{counts[1]}</span> : null}
          {counts[2] ? <span className="text-destructive">−{counts[2]}</span> : null}
        </p>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">No change</p>
      )}
    </div>
  );
}

export default function PublishDialog({ open, onOpenChange, diff, nextVersion, errors, warnings, services, onPublish }) {
  const [note, setNote] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [publishErrors, setPublishErrors] = useState([]);
  const [details, setDetails] = useState(false);
  const phrases = diffPhrases(diff);
  const blocking = [...new Set([...errors, ...publishErrors])];
  const close = (value) => {
    if (publishing) return;
    if (!value) setPublishErrors([]);
    onOpenChange(value);
  };

  const publish = async () => {
    setPublishing(true);
    setPublishErrors([]);
    try {
      await onPublish(note.trim() || phrases.join(", ").slice(0, 200) || null);
      setNote("");
      setDetails(false);
      onOpenChange(false);
    } catch (error) {
      setPublishErrors(error?.errors?.length ? error.errors : [error?.message || "Could not publish."]);
    } finally {
      setPublishing(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Rocket className="h-5 w-5 text-primary" aria-hidden="true" />
            Publish version {nextVersion}?
          </DialogTitle>
          <DialogDescription>
            Running projects use it within 30 seconds. You can roll back from History at any time.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {diff?.total ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Tile icon={PenLine} label="Style" flag={Boolean(diff.instructions)} />
              <Tile icon={BookOpenText} label="FAQs" part={diff.faqs} />
              <Tile icon={NotebookPen} label="Notes" part={diff.notes} />
              <Tile icon={BriefcaseBusiness} label="Service notes" part={diff.services} />
              <Tile icon={MessageSquareText} label="Messages" part={diff.messages} />
              <Tile icon={SlidersHorizontal} label="Rules" flag={diff.settings.length > 0} />
            </div>
          ) : (
            <Callout tone="info" title="Nothing changed">
              <p>The draft is the same as the live version.</p>
            </Callout>
          )}

          {diff?.total ? (
            <div>
              <button type="button" className="flex items-center gap-1 text-sm font-medium text-primary hover:underline" onClick={() => setDetails((value) => !value)} aria-expanded={details}>
                <ChevronDown className={cn("h-4 w-4 transition-transform", details && "rotate-180")} aria-hidden="true" />
                {details ? "Hide the changes" : `See all ${plural(diff.total, "change")}`}
              </button>
              {details ? (
                <div className="mt-3 max-h-[40vh] overflow-y-auto rounded-2xl border p-3">
                  <ContentDiff diff={diff} services={services} />
                </div>
              ) : null}
            </div>
          ) : null}

          {warnings.length ? (
            <Callout tone="warning" title={`${plural(warnings.length, "piece")} of knowledge will not be used`}>
              <p>They talk about money, payment or login details, which the AI PM never discusses. You can publish anyway; those parts are skipped.</p>
            </Callout>
          ) : null}

          {blocking.length ? (
            <Callout tone="danger" title="Fix these first">
              <ul className="list-disc space-y-0.5 pl-5">
                {blocking.map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            </Callout>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="publish-note">What changed? (optional)</Label>
            <Input
              id="publish-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder={phrases.join(", ") || "Warmer tone with clients"}
              maxLength={200}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !blocking.length && !publishing) void publish();
              }}
            />
            <p className="text-xs text-muted-foreground">Shown in History. Left empty, the summary above is used.</p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)} disabled={publishing}>
            Cancel
          </Button>
          <Button onClick={() => void publish()} disabled={publishing || errors.length > 0 || !diff?.total}>
            {publishing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Rocket className="mr-2 h-4 w-4" aria-hidden="true" />}
            Publish
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
