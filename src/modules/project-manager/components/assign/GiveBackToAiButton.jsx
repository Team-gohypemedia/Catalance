// "Give back to AI": asks to confirm, with an optional note, then POSTs
// /pm/projects/:id/give-back-to-ai. Used on Home (side panel) and on the project page (agent C2).
import { useState } from "react";
import PropTypes from "prop-types";
import Bot from "lucide-react/dist/esm/icons/bot";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import { toast } from "sonner";
import { useAuth } from "@/shared/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { pmAssignApi } from "@/modules/project-manager/services/pm-assign-api";
import { REASON_MAX_LENGTH } from "@/modules/project-manager/lib/pm-assign";
import { cn } from "@/shared/lib/utils";

export function GiveBackToAiButton({ projectId, onDone, className, size = "sm", variant = "outline" }) {
  const { authFetch } = useAuth();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const handleOpenChange = (next) => {
    if (saving) return;
    setOpen(next);
    if (next) {
      setNote("");
      setError("");
    }
  };

  const handleConfirm = async () => {
    if (saving || !projectId) return;
    setSaving(true);
    setError("");
    try {
      const result = await pmAssignApi.giveBackToAi(authFetch, projectId, { note });
      toast.success(result?.message || "The AI manages this project again.");
      setOpen(false);
      onDone?.(result);
    } catch (err) {
      const message = err?.message || "The project could not be given back to the AI.";
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Button
        type="button"
        variant={variant}
        size={size}
        className={cn("rounded-full", className)}
        disabled={!projectId}
        onClick={() => handleOpenChange(true)}
      >
        <Bot className="size-4" aria-hidden="true" />
        Give back to AI
      </Button>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="max-w-md rounded-2xl p-0">
          <DialogHeader className="border-b border-border/70 p-6 pb-4">
            <DialogTitle>Give this project back to the AI?</DialogTitle>
            <DialogDescription>
              The AI manages it again: it sends the daily tasks and messages the client and the expert as before.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 p-6 pt-4">
            <div className="space-y-1.5">
              <Label htmlFor={`give-back-note-${projectId}`}>Note (optional)</Label>
              <Textarea
                id={`give-back-note-${projectId}`}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                disabled={saving}
                rows={3}
                maxLength={REASON_MAX_LENGTH}
                placeholder="For example: the client is happy again."
              />
            </div>
            {error ? (
              <p className="rounded-xl border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
                {error}
              </p>
            ) : null}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" className="rounded-full" disabled={saving} onClick={() => handleOpenChange(false)}>
                Cancel
              </Button>
              <Button type="button" className="rounded-full" disabled={saving} onClick={handleConfirm}>
                {saving ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Bot className="size-4" aria-hidden="true" />}
                {saving ? "Giving back..." : "Give back to AI"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

GiveBackToAiButton.propTypes = {
  projectId: PropTypes.string,
  onDone: PropTypes.func,
  className: PropTypes.string,
  size: PropTypes.string,
  variant: PropTypes.string,
};

export default GiveBackToAiButton;
