// WS-B1: on a client change task (AI PM project page, task row), the project manager decides whether
// it uses one of the client's change rounds or is rework (the work missed the brief or earlier
// feedback: no round used, never charged). Saves { countsAsRound } through the task PATCH route.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import Loader from "@/components/common/Loader";

const EXTRA_RE = /^\s*extra change\s*\(/i;

/** "round" (a numbered or extra change round) or "rework" (no round used). */
const changeKindOf = (task) => {
  if (!task?.isChangeRequest) return null;
  return task.revisionRound != null || EXTRA_RE.test(String(task.title || "")) ? "round" : "rework";
};

export const AiPmChangeRoundSwitch = ({ task, onSave }) => {
  const [saving, setSaving] = useState(false);
  const kind = changeKindOf(task);
  if (!kind || ["COMPLETED", "CANCELLED"].includes(task.status)) return null;
  const countsAsRound = kind === "round";

  const toggle = async () => {
    setSaving(true);
    try {
      await onSave(task.id, { countsAsRound: !countsAsRound });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span>{countsAsRound ? "Uses one of the client's change rounds." : "Rework: no change round used."}</span>
      <Button type="button" variant="outline" size="sm" className="h-6 rounded-full px-2.5 text-xs" onClick={toggle} disabled={saving}>
        {saving ? <Loader size="sm" /> : countsAsRound ? "Make it rework (no round used)" : "Count it as a change round"}
      </Button>
    </div>
  );
};

export default AiPmChangeRoundSwitch;
