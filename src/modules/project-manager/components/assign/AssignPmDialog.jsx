// "Assign human PM": pick a project manager and say why, then POST /pm/projects/:id/assign-pm.
// The list (GET /pm/managers) shows each PM's running projects, waiting decisions and a capacity bar,
// and marks "You". A PM at capacity cannot be picked, except by an admin ("Assign anyway", force: true).
// Used on Home (each line and the side panel) and on the project page (agent C2).
import { useEffect, useMemo, useState } from "react";
import PropTypes from "prop-types";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import UserPlus from "lucide-react/dist/esm/icons/user-plus";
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
import {
  assignButtonLabel,
  assignFormError,
  assignToast,
  capacityPercent,
  capacityText,
  isAdminUser,
  isCurrentManager,
  managerLoadText,
  managerOptionState,
  REASON_MAX_LENGTH,
} from "@/modules/project-manager/lib/pm-assign";
import { cn } from "@/shared/lib/utils";

const barColour = (percent) => {
  if (percent >= 100) return "bg-rose-500";
  if (percent >= 80) return "bg-amber-500";
  return "bg-emerald-500";
};

const CapacityBar = ({ manager }) => {
  const percent = capacityPercent(manager);
  return (
    <div className="mt-1.5 flex items-center gap-2">
      {percent === null ? null : (
        <div
          className="h-1.5 w-24 overflow-hidden rounded-full bg-muted"
          role="img"
          aria-label={`${capacityText(manager)} in use`}
        >
          <div className={cn("h-full rounded-full", barColour(percent))} style={{ width: `${percent}%` }} />
        </div>
      )}
      <span className={cn("text-xs", manager?.atCapacity ? "font-medium text-rose-700 dark:text-rose-300" : "text-muted-foreground")}>
        {capacityText(manager)}
      </span>
    </div>
  );
};

CapacityBar.propTypes = { manager: PropTypes.object.isRequired };

export function AssignPmDialog({ open, onOpenChange, projectId, projectTitle, currentManagerId, onAssigned }) {
  const { authFetch, user } = useAuth();
  const isAdmin = isAdminUser(user);
  const [managers, setManagers] = useState([]);
  const [loadState, setLoadState] = useState("idle");
  const [loadError, setLoadError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [pmId, setPmId] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setLoadState("loading");
    setLoadError("");
    pmAssignApi
      .listManagers(authFetch)
      .then((list) => {
        if (cancelled) return;
        setManagers(list);
        setLoadState("ready");
      })
      .catch((error) => {
        if (cancelled) return;
        setLoadError(error?.message || "Could not load the project managers.");
        setLoadState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [open, authFetch, reloadKey]);

  // A fresh form each time the dialog opens.
  useEffect(() => {
    if (!open) return;
    setPmId("");
    setReason("");
    setFormError("");
  }, [open, projectId]);

  const selected = useMemo(
    () => managers.find((manager) => String(manager?.id ?? "") === pmId) || null,
    [managers, pmId]
  );

  const handleOpenChange = (next) => {
    if (saving) return;
    onOpenChange(next);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (saving) return;
    const problem = assignFormError({ pmId, reason });
    if (problem) {
      setFormError(problem);
      return;
    }
    const state = managerOptionState(selected, { isAdmin, currentManagerId });
    if (!selected || state.disabled) {
      setFormError("This project manager is full. Choose someone else.");
      return;
    }
    setSaving(true);
    setFormError("");
    try {
      const result = await pmAssignApi.assignPm(authFetch, projectId, { pmId, reason, force: state.needsForce });
      const message = assignToast(result, { manager: selected, projectTitle });
      toast.success(message.title, { description: message.description });
      onOpenChange(false);
      onAssigned?.(result);
    } catch (error) {
      const message = error?.message || "The project could not be handed over.";
      setFormError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-lg rounded-2xl p-0">
        <DialogHeader className="border-b border-border/70 p-6 pb-4">
          <DialogTitle>Assign human PM</DialogTitle>
          <DialogDescription>
            {projectTitle ? `Choose who manages ${projectTitle} from now on.` : "Choose who manages this project from now on."}{" "}
            They, the client and the expert are told.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 p-6 pt-4">
          <fieldset className="space-y-2" disabled={saving}>
            <legend className="mb-2 text-sm font-medium text-foreground">Project manager</legend>
            {loadState === "loading" ? (
              <div className="space-y-2" aria-busy="true">
                {[1, 2, 3].map((key) => (
                  <div key={key} className="h-16 animate-pulse rounded-xl bg-muted/60" />
                ))}
              </div>
            ) : loadState === "error" ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2">
                <p className="text-sm text-foreground">{loadError}</p>
                <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={() => setReloadKey((key) => key + 1)}>
                  Try again
                </Button>
              </div>
            ) : managers.length === 0 ? (
              <p className="rounded-xl bg-muted/50 px-3 py-3 text-sm text-muted-foreground">No project managers to choose from.</p>
            ) : (
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {managers.map((manager) => {
                  const value = String(manager?.id ?? "");
                  const state = managerOptionState(manager, { isAdmin, currentManagerId });
                  const checked = pmId === value;
                  const current = isCurrentManager(manager, currentManagerId);
                  return (
                    <label
                      key={value}
                      className={cn(
                        "flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors",
                        checked ? "border-primary/60 bg-primary/5" : "border-border/70 hover:bg-muted/40",
                        state.disabled && "cursor-not-allowed opacity-60 hover:bg-transparent"
                      )}
                    >
                      <input
                        type="radio"
                        name="assign-pm"
                        value={value}
                        checked={checked}
                        disabled={state.disabled}
                        onChange={() => {
                          setPmId(value);
                          setFormError("");
                        }}
                        className="mt-1 size-4 shrink-0 accent-primary"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-semibold text-foreground">{manager?.name || "No name"}</span>
                          {manager?.isYou ? (
                            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">You</span>
                          ) : null}
                          {current ? (
                            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">Manages it now</span>
                          ) : null}
                        </span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">{managerLoadText(manager)}</span>
                        <CapacityBar manager={manager} />
                        {state.disabled ? (
                          <span className="mt-1 block text-xs text-muted-foreground">Full, so you cannot choose them.</span>
                        ) : null}
                        {state.needsForce ? (
                          <span className="mt-1 block text-xs text-amber-800 dark:text-amber-300">Full. As an admin you can assign anyway.</span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </fieldset>

          <div className="space-y-1.5">
            <Label htmlFor="assign-pm-reason">Why are you handing it over?</Label>
            <Textarea
              id="assign-pm-reason"
              value={reason}
              onChange={(event) => {
                setReason(event.target.value);
                setFormError("");
              }}
              disabled={saving}
              rows={3}
              maxLength={REASON_MAX_LENGTH}
              aria-required="true"
              placeholder="For example: the client asked to talk to a person."
            />
          </div>

          {formError ? (
            <p className="rounded-xl border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
              {formError}
            </p>
          ) : null}

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" className="rounded-full" disabled={saving} onClick={() => handleOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" className="rounded-full" disabled={saving || loadState !== "ready"}>
              {saving ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <UserPlus className="size-4" aria-hidden="true" />}
              {saving ? "Assigning..." : assignButtonLabel(selected, { isAdmin, currentManagerId })}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

AssignPmDialog.propTypes = {
  open: PropTypes.bool.isRequired,
  onOpenChange: PropTypes.func.isRequired,
  projectId: PropTypes.string,
  projectTitle: PropTypes.string,
  currentManagerId: PropTypes.string,
  onAssigned: PropTypes.func,
};

export default AssignPmDialog;
