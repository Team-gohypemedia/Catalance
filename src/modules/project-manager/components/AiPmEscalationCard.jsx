import { useState } from "react";
import PropTypes from "prop-types";
import { Link } from "react-router-dom";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";
import Check from "lucide-react/dist/esm/icons/check";
import X from "lucide-react/dist/esm/icons/x";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { aiPmApi, ESCALATION_TYPE_LABELS, formatDateTime } from "@/modules/project-manager/services/ai-pm-api";

const STATUS_STYLES = {
  OPEN: "bg-amber-100 text-amber-700 border-amber-300",
  APPROVED: "bg-emerald-100 text-emerald-700 border-emerald-300",
  REJECTED: "bg-rose-100 text-rose-700 border-rose-300",
  RESOLVED: "bg-slate-100 text-slate-700 border-slate-300",
};

const STATUS_LABELS = { OPEN: "Needs your decision", APPROVED: "Approved", REJECTED: "Rejected", RESOLVED: "Closed" };

export const AiPmEscalationCard = ({ escalation, authFetch, onResolved, showProject = false }) => {
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState("");
  const isOpen = escalation.status === "OPEN";

  const resolve = async (decision) => {
    if (busy) return;
    setBusy(decision);
    try {
      await aiPmApi.resolveEscalation(authFetch, escalation.id, { decision, instruction: instruction.trim() });
      toast.success(decision === "REJECTED" ? "Marked as rejected." : decision === "APPROVED" ? "Approved." : "Closed.");
      setInstruction("");
      await onResolved?.();
    } catch (error) {
      toast.error(error?.message || "Could not save your decision.");
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="rounded-2xl border border-border/60 bg-card p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-3 min-w-0">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
            <AlertTriangle className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">{escalation.title}</p>
            <p className="text-xs text-muted-foreground">
              {ESCALATION_TYPE_LABELS[escalation.type] || escalation.type}
              {escalation.createdAt ? ` · ${formatDateTime(escalation.createdAt)}` : ""}
              {showProject && escalation.projectTitle ? (
                <>
                  {" · "}
                  <Link
                    to={`/project-manager/ai-pm/${escalation.projectId}`}
                    className="font-medium text-primary hover:underline"
                  >
                    {escalation.projectTitle}
                  </Link>
                </>
              ) : null}
            </p>
          </div>
        </div>
        <Badge variant="outline" className={STATUS_STYLES[escalation.status] || ""}>
          {STATUS_LABELS[escalation.status] || escalation.status}
        </Badge>
      </div>

      <div className="grid gap-2 text-sm">
        {escalation.whatHappened ? (
          <p>
            <span className="font-semibold text-foreground">What happened: </span>
            <span className="text-muted-foreground whitespace-pre-line">{escalation.whatHappened}</span>
          </p>
        ) : null}
        {escalation.triedSoFar ? (
          <p>
            <span className="font-semibold text-foreground">Already tried: </span>
            <span className="text-muted-foreground whitespace-pre-line">{escalation.triedSoFar}</span>
          </p>
        ) : null}
        {escalation.decisionNeeded ? (
          <p>
            <span className="font-semibold text-foreground">Your decision: </span>
            <span className="text-muted-foreground whitespace-pre-line">{escalation.decisionNeeded}</span>
          </p>
        ) : null}
        {!isOpen && escalation.pmInstruction ? (
          <p>
            <span className="font-semibold text-foreground">Your note: </span>
            <span className="text-muted-foreground whitespace-pre-line">{escalation.pmInstruction}</span>
          </p>
        ) : null}
      </div>

      {isOpen ? (
        <div className="space-y-2">
          <Textarea
            value={instruction}
            onChange={(event) => setInstruction(event.target.value)}
            maxLength={2000}
            className="min-h-20"
            placeholder="Tell the AI what to do next (optional). Example: tell the client we will add this as a new task."
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={Boolean(busy)}
              onClick={() => resolve("RESOLVED")}
              className="rounded-full"
            >
              Close, handled it myself
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={Boolean(busy)}
              onClick={() => resolve("REJECTED")}
              className="rounded-full border-rose-200 text-rose-700 hover:bg-rose-50"
            >
              <X className="mr-1 h-3.5 w-3.5" />
              Reject
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={Boolean(busy)}
              onClick={() => resolve("APPROVED")}
              className="rounded-full"
            >
              <Check className="mr-1 h-3.5 w-3.5" />
              Approve
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
};

AiPmEscalationCard.propTypes = {
  escalation: PropTypes.shape({
    id: PropTypes.string.isRequired,
    type: PropTypes.string,
    title: PropTypes.string,
    whatHappened: PropTypes.string,
    triedSoFar: PropTypes.string,
    decisionNeeded: PropTypes.string,
    pmInstruction: PropTypes.string,
    status: PropTypes.string,
    createdAt: PropTypes.oneOfType([PropTypes.string, PropTypes.instanceOf(Date)]),
    projectId: PropTypes.string,
    projectTitle: PropTypes.string,
  }).isRequired,
  authFetch: PropTypes.func.isRequired,
  onResolved: PropTypes.func,
  showProject: PropTypes.bool,
};

export default AiPmEscalationCard;
