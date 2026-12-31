// "Escalate to admin" (moved from ProjectDetailsPage, same logic): POST /pm/projects/:id/escalate
// with a reason and what happened.
import { useState } from "react";
import PropTypes from "prop-types";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import { toast } from "sonner";
import { useAuth } from "@/shared/context/AuthContext";
import { pmApi } from "@/modules/project-manager/services/pm-api";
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

const ESCALATION_REASONS = [
  "Client not responding",
  "Expert not responding",
  "Quality problem",
  "Payment problem",
  "Scope disagreement",
  "Deadline at risk",
  "Other",
];

const buildEscalationDefaults = () => ({ reason: ESCALATION_REASONS[0], description: "" });

export function EscalateDialog({ open, onOpenChange, projectId }) {
  const { authFetch } = useAuth();
  const [escalateForm, setEscalateForm] = useState(() => buildEscalationDefaults());
  const [escalating, setEscalating] = useState(false);
  const [escalateError, setEscalateError] = useState("");

  const handleEscalate = async () => {
    if (escalating) return;
    const reason = String(escalateForm.reason || "").trim();
    const description = String(escalateForm.description || "").trim();
    if (!reason) {
      setEscalateError("Choose a reason.");
      return;
    }
    if (!description) {
      setEscalateError("Write what happened, so the admin can act on it.");
      return;
    }
    setEscalating(true);
    setEscalateError("");
    try {
      await pmApi.escalateProject(authFetch, projectId, reason, description);
      toast.success("Escalation sent to the admin team.", { description: `Reason: ${reason}` });
      onOpenChange(false);
      setEscalateForm(buildEscalationDefaults());
    } catch (err) {
      const message = err?.message || "The escalation could not be sent.";
      setEscalateError(message);
      toast.error(message);
    } finally {
      setEscalating(false);
    }
  };

  const handleEscalateOpenChange = (next) => {
    if (escalating) return;
    onOpenChange(next);
    if (!next) {
      setEscalateError("");
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleEscalateOpenChange}>
      <DialogContent className="max-w-lg rounded-2xl p-0">
        <DialogHeader className="border-b border-border/70 p-6 pb-4">
          <DialogTitle>Escalate to admin</DialogTitle>
          <DialogDescription>
            Tell the admin team what is wrong on this project. They will see it with the project and your name.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 p-6">
          <div className="space-y-1.5">
            <Label htmlFor="pm-escalate-reason">Reason</Label>
            <select
              id="pm-escalate-reason"
              value={escalateForm.reason}
              onChange={(e) => {
                setEscalateForm((prev) => ({ ...prev, reason: e.target.value }));
                setEscalateError("");
              }}
              disabled={escalating}
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
            >
              {ESCALATION_REASONS.map((reason) => (
                <option key={reason} value={reason}>
                  {reason}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pm-escalate-description">What happened</Label>
            <Textarea
              id="pm-escalate-description"
              value={escalateForm.description}
              onChange={(e) => {
                setEscalateForm((prev) => ({ ...prev, description: e.target.value }));
                setEscalateError("");
              }}
              disabled={escalating}
              rows={4}
              maxLength={4000}
              placeholder="What is the problem, what have you tried, and what do you need from the admin?"
            />
          </div>
          {escalateError ? (
            <p className="rounded-xl border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
              {escalateError}
            </p>
          ) : null}
          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              className="rounded-full"
              disabled={escalating}
              onClick={() => handleEscalateOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              className="rounded-full"
              disabled={escalating || !escalateForm.description.trim()}
              onClick={handleEscalate}
            >
              {escalating ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <AlertTriangle className="size-4" aria-hidden="true" />}
              {escalating ? "Sending..." : "Send to admin"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

EscalateDialog.propTypes = {
  open: PropTypes.bool.isRequired,
  onOpenChange: PropTypes.func.isRequired,
  projectId: PropTypes.string.isRequired,
};

export default EscalateDialog;
