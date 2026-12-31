// Pause or resume a project: POST /projects/:id/pause | resume with an optional reason (300 characters).
// The server tells the client and the expert, and pauses or resumes the AI project manager with it.
import { useEffect, useState } from "react";
import PropTypes from "prop-types";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import { toast } from "sonner";
import { useAuth } from "@/shared/context/AuthContext";
import { pmApi } from "@/modules/project-manager/services/pm-api";
import { PAUSE_REASON_MAX } from "@/modules/project-manager/lib/pm-project-price";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const WORDS = {
  pause: {
    title: "Pause this project?",
    description: "Work stops until you resume it.",
    note: "The client and expert get a message. If the AI project manager is running, it pauses too.",
    reasonHint: "For example: the client asked to wait until the new branch opens.",
    button: "Pause project",
    busy: "Pausing...",
    fallback: "The project is paused.",
  },
  resume: {
    title: "Resume this project?",
    description: "Work starts moving again from where it stopped.",
    note: "The client and expert get a message. If the AI project manager was paused with the project, it starts again.",
    reasonHint: "For example: the new branch is open, so the work can go on.",
    button: "Resume project",
    busy: "Resuming...",
    fallback: "The project is moving again.",
  },
};

export function PauseResumeDialog({ open, onOpenChange, mode = "pause", projectId, onDone }) {
  const { authFetch } = useAuth();
  const words = WORDS[mode] || WORDS.pause;
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setReason("");
      setError("");
    }
  }, [open, mode]);

  const handleOpenChange = (next) => {
    if (saving) return;
    onOpenChange(next);
  };

  const submit = async () => {
    if (saving) return;
    const text = reason.trim();
    if (text.length > PAUSE_REASON_MAX) {
      setError(`The reason can be at most ${PAUSE_REASON_MAX} characters.`);
      return;
    }
    setSaving(true);
    setError("");
    try {
      const call = mode === "resume" ? pmApi.resumeProject : pmApi.pauseProject;
      const result = await call(authFetch, projectId, { reason: text });
      toast.success(result?.message || words.fallback);
      onOpenChange(false);
      onDone?.(result);
    } catch (err) {
      setError(err?.message || "That did not work. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-md rounded-2xl">
        <DialogHeader>
          <DialogTitle>{words.title}</DialogTitle>
          <DialogDescription>{words.description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <p className="rounded-xl border border-border/70 bg-muted/40 p-3 text-sm text-muted-foreground">{words.note}</p>
          <div className="space-y-1.5">
            <Label htmlFor="pm-pause-reason">Reason (optional)</Label>
            <Textarea
              id="pm-pause-reason"
              value={reason}
              onChange={(event) => {
                setReason(event.target.value);
                setError("");
              }}
              maxLength={PAUSE_REASON_MAX}
              rows={3}
              disabled={saving}
              placeholder={words.reasonHint}
            />
            <p className="text-xs text-muted-foreground">
              The client and expert see it. {reason.trim().length}/{PAUSE_REASON_MAX}
            </p>
          </div>
          {error ? (
            <p role="alert" className="rounded-xl border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </div>

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" className="rounded-full" disabled={saving} onClick={() => handleOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" className="rounded-full" disabled={saving} onClick={submit}>
            {saving ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
            {saving ? words.busy : words.button}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

PauseResumeDialog.propTypes = {
  open: PropTypes.bool.isRequired,
  onOpenChange: PropTypes.func.isRequired,
  mode: PropTypes.oneOf(["pause", "resume"]),
  projectId: PropTypes.string.isRequired,
  onDone: PropTypes.func,
};

export default PauseResumeDialog;
