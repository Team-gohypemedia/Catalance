// One decision (escalation) with the buttons its kind offers (WS-C). The buttons and their texts come
// from the server (GET /decision-actions, Rules → Decision buttons); each press goes to
// POST /api/ai-pm/escalations/:id/action and is written to the project's run log.
import { useEffect, useState } from "react";
import PropTypes from "prop-types";
import { Link, useNavigate } from "react-router-dom";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";
import Bell from "lucide-react/dist/esm/icons/bell";
import CalendarClock from "lucide-react/dist/esm/icons/calendar-clock";
import Check from "lucide-react/dist/esm/icons/check";
import CircleCheck from "lucide-react/dist/esm/icons/circle-check";
import Hand from "lucide-react/dist/esm/icons/hand";
import MessageSquare from "lucide-react/dist/esm/icons/message-square";
import Phone from "lucide-react/dist/esm/icons/phone";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw";
import UserRoundCog from "lucide-react/dist/esm/icons/user-round-cog";
import X from "lucide-react/dist/esm/icons/x";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  aiPmApi,
  DECISION_STEP_LABELS,
  ESCALATION_TYPE_LABELS,
  formatDateTime,
  loadDecisionCatalog,
} from "@/modules/project-manager/services/ai-pm-api";
import { actionBody, ageHoursOf, ageLabel } from "@/shared/lib/ai-pm-decision-queue";
import { AiPmActionDialog, AiPmCallDialog } from "@/modules/project-manager/components/AiPmDecisionDialogs";

const STATUS_STYLES = {
  OPEN: "bg-amber-100 text-amber-700 border-amber-300",
  APPROVED: "bg-emerald-100 text-emerald-700 border-emerald-300",
  REJECTED: "bg-rose-100 text-rose-700 border-rose-300",
  RESOLVED: "bg-slate-100 text-slate-700 border-slate-300",
};

const STATUS_LABELS = { OPEN: "Needs your decision", APPROVED: "Approved", REJECTED: "Rejected", RESOLVED: "Closed" };

const ACTION_ICONS = {
  confirm: Check,
  approve_round: Check,
  move_date: CalendarClock,
  tell_client: MessageSquare,
  message_expert: MessageSquare,
  reply_client: MessageSquare,
  reply_expert: MessageSquare,
  quote: MessageSquare,
  say_no: X,
  not_possible: X,
  call_expert: Phone,
  replace_expert: UserRoundCog,
  take_over: Hand,
  refund: RotateCcw,
  remind_client: Bell,
  close: CircleCheck,
};

// Used only when the server has no button catalog yet (an older backend): the card can still close.
const FALLBACK_DEFS = { close: { label: "Close", input: "note", closes: true } };

const resultWords = (name, def, result) => {
  const parts = [];
  if (result?.moved) {
    const tasks = result.moved.tasks?.length || 0;
    const phases = result.moved.phases?.length || 0;
    parts.push(`Moved ${tasks} task${tasks === 1 ? "" : "s"}${phases ? ` and ${phases} part${phases === 1 ? "" : "s"}` : ""}.`);
    if (result.clientNotice?.words) parts.push(`The note to the client ${result.clientNotice.words}.`);
  }
  if (result?.message?.words) parts.push(`Message ${result.message.words}.`);
  if (result?.takenOver) parts.push("You took over this project. The AI will not write to the client or the expert until you hand it back.");
  if (result?.link) parts.push("Opening the project page.");
  if (result?.closed) parts.push("Decision closed.");
  return parts.join(" ") || `${def?.label || name}: done.`;
};

export const AiPmEscalationCard = ({
  escalation,
  authFetch,
  onResolved,
  showProject = false,
  selectable = false,
  selected = false,
  onSelectChange,
  sameKindCount = 0,
  onCloseSameKind,
}) => {
  const navigate = useNavigate();
  const isOpen = escalation.status === "OPEN";
  const [catalog, setCatalog] = useState(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [dialog, setDialog] = useState("");
  const [busy, setBusy] = useState("");
  const [call, setCall] = useState(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    let alive = true;
    loadDecisionCatalog(authFetch)
      .then((data) => {
        if (alive) setCatalog(data);
      })
      .catch(() => {
        if (alive) setCatalogFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [authFetch, isOpen]);

  const defs = catalog?.actions || FALLBACK_DEFS;
  const names = (escalation.actions || catalog?.byType?.[escalation.type] || catalog?.fallback || ["close"]).filter((name) => defs[name]);

  const run = async (name, form = {}) => {
    const def = defs[name];
    if (!def || busy) return;
    setBusy(name);
    try {
      let result;
      if (!catalog && catalogFailed && name === "close") {
        // Older server without decision buttons: the plain close still works.
        result = await aiPmApi.resolveEscalation(authFetch, escalation.id, { decision: "RESOLVED", instruction: form.note || "" });
        result = { closed: true };
      } else {
        result = await aiPmApi.escalationAction(authFetch, escalation.id, actionBody(name, def, form));
      }
      setDialog("");
      if (result?.phone) setCall(result);
      toast.success(resultWords(name, def, result));
      if (result?.link) navigate(result.link);
      await onResolved?.();
    } catch (error) {
      toast.error(error?.message || "That did not work. Please try again.");
    } finally {
      setBusy("");
    }
  };

  const press = (name) => {
    const def = defs[name];
    if (!def) return;
    if (def.input === "call" || def.input === "link") {
      run(name);
      return;
    }
    setDialog(name);
  };

  const age = ageLabel(ageHoursOf(escalation));
  const lastStep = escalation.pmDecision ? DECISION_STEP_LABELS[escalation.pmDecision] || escalation.pmDecision : "";

  return (
    <div className={`rounded-2xl border bg-card p-4 space-y-3 ${selected ? "border-primary/60 ring-1 ring-primary/30" : "border-border/60"}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-3 min-w-0">
          {selectable && isOpen ? (
            <Checkbox
              checked={selected}
              onCheckedChange={(value) => onSelectChange?.(value === true)}
              aria-label={`Select "${escalation.title}"`}
              className="mt-2"
            />
          ) : null}
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
            <AlertTriangle className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">{escalation.title}</p>
            <p className="text-xs text-muted-foreground">
              {ESCALATION_TYPE_LABELS[escalation.type] || escalation.type}
              {escalation.createdAt ? ` · ${formatDateTime(escalation.createdAt)}` : ""}
              {isOpen && escalation.createdAt ? ` · waiting ${age}` : ""}
              {showProject && escalation.projectTitle ? (
                <>
                  {" · "}
                  <Link to={`/project-manager/ai-pm/${escalation.projectId}`} className="font-medium text-primary hover:underline">
                    {escalation.projectTitle}
                  </Link>
                </>
              ) : null}
              {showProject && escalation.ownerName ? ` · ${escalation.ownerName}` : ""}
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
        {lastStep ? (
          <p>
            <span className="font-semibold text-foreground">{isOpen ? "Last step: " : "Decision: "}</span>
            <span className="text-muted-foreground">{lastStep}</span>
          </p>
        ) : null}
        {!isOpen && escalation.pmInstruction ? (
          <p>
            <span className="font-semibold text-foreground">Note: </span>
            <span className="text-muted-foreground whitespace-pre-line">{escalation.pmInstruction}</span>
          </p>
        ) : null}
      </div>

      {isOpen ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            {sameKindCount > 1 && onCloseSameKind ? (
              <Button type="button" variant="link" size="sm" className="h-auto px-0 text-xs" onClick={onCloseSameKind} disabled={Boolean(busy)}>
                Close all {sameKindCount} of this kind on this project
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            {names.map((name) => {
              const def = defs[name];
              const Icon = ACTION_ICONS[name];
              return (
                <Button
                  key={name}
                  type="button"
                  size="sm"
                  variant={def.tone === "primary" ? "default" : "outline"}
                  className="rounded-full"
                  disabled={Boolean(busy)}
                  title={def.help || undefined}
                  onClick={() => press(name)}
                >
                  {Icon ? <Icon className="mr-1 h-3.5 w-3.5" /> : null}
                  {busy === name ? "Working..." : def.label}
                </Button>
              );
            })}
          </div>
        </div>
      ) : null}

      <AiPmActionDialog
        open={Boolean(dialog)}
        onOpenChange={(value) => (!value ? setDialog("") : null)}
        name={dialog}
        def={dialog ? defs[dialog] : null}
        escalation={escalation}
        catalogRules={catalog?.rules}
        busy={Boolean(busy)}
        onSubmit={(form) => run(dialog, form)}
      />
      <AiPmCallDialog call={call} onOpenChange={(value) => (!value ? setCall(null) : null)} />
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
    pmDecision: PropTypes.string,
    pmInstruction: PropTypes.string,
    status: PropTypes.string,
    createdAt: PropTypes.oneOfType([PropTypes.string, PropTypes.instanceOf(Date)]),
    ageHours: PropTypes.number,
    projectId: PropTypes.string,
    projectTitle: PropTypes.string,
    ownerName: PropTypes.string,
    actions: PropTypes.arrayOf(PropTypes.string),
  }).isRequired,
  authFetch: PropTypes.func.isRequired,
  onResolved: PropTypes.func,
  showProject: PropTypes.bool,
  selectable: PropTypes.bool,
  selected: PropTypes.bool,
  onSelectChange: PropTypes.func,
  sameKindCount: PropTypes.number,
  onCloseSameKind: PropTypes.func,
};

export default AiPmEscalationCard;
