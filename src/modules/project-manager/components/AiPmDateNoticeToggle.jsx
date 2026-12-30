// "Tell the client about the new date" tick under a due date being edited on the AI PM project page
// (WS-C). Shown only when the date moves later. Without a tick of your own, a part follows Rules "Tell the
// client when a part's date moves later" and a task stays quiet; `value` is undefined until you tick.
import { useEffect, useState } from "react";
import PropTypes from "prop-types";
import { Checkbox } from "@/components/ui/checkbox";
import { useAuth } from "@/shared/context/AuthContext";
import { loadDecisionCatalog } from "@/modules/project-manager/services/ai-pm-api";

export function AiPmDateNoticeToggle({ kind = "task", fromDate, toDate, value, onChange, className = "" }) {
  const { authFetch } = useAuth();
  const [ruleDefault, setRuleDefault] = useState(true);

  useEffect(() => {
    if (kind !== "phase") return undefined;
    let alive = true;
    loadDecisionCatalog(authFetch)
      .then((catalog) => {
        if (alive) setRuleDefault(catalog?.rules?.tellClientWhenDateMoves !== false);
      })
      .catch(() => null);
    return () => {
      alive = false;
    };
  }, [authFetch, kind]);

  // yyyy-mm-dd strings compare in date order. Only a later date sends a note.
  const later = Boolean(fromDate && toDate && toDate > fromDate);
  if (!later) return null;
  const checked = typeof value === "boolean" ? value : kind === "phase" ? ruleDefault : false;

  return (
    <label className={`flex items-start gap-2 rounded-xl border border-border/60 bg-background px-3 py-2 text-xs text-muted-foreground ${className}`}>
      <Checkbox checked={checked} onCheckedChange={(next) => onChange?.(next === true)} className="mt-0.5" />
      <span>
        <span className="font-medium text-foreground">Tell the client about the new date</span>
        <span className="block">A short, friendly note with the new date. It does not say why.</span>
      </span>
    </label>
  );
}

AiPmDateNoticeToggle.propTypes = {
  kind: PropTypes.oneOf(["task", "phase"]),
  fromDate: PropTypes.string,
  toDate: PropTypes.string,
  value: PropTypes.bool,
  onChange: PropTypes.func,
  className: PropTypes.string,
};

export default AiPmDateNoticeToggle;
