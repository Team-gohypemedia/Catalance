// Edit a project's title, description and deadline: PATCH /pm/projects/:id/edit with only the fields
// that changed. The price has its own window (ChangePriceDialog).
import { useEffect, useMemo, useState } from "react";
import PropTypes from "prop-types";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import { toast } from "sonner";
import { useAuth } from "@/shared/context/AuthContext";
import { pmApi } from "@/modules/project-manager/services/pm-api";
import {
  DESCRIPTION_MAX,
  TIMELINE_MAX,
  TITLE_MAX,
  diffEditForm,
  summarizeChanges,
} from "@/modules/project-manager/lib/pm-project-price";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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

const toForm = (initial) => ({
  title: String(initial?.title ?? ""),
  description: String(initial?.description ?? ""),
  timeline: String(initial?.timeline ?? ""),
});

function FieldError({ id, text }) {
  if (!text) return null;
  return (
    <p id={id} className="text-xs font-medium text-destructive">
      {text}
    </p>
  );
}

FieldError.propTypes = { id: PropTypes.string.isRequired, text: PropTypes.string };

export function EditProjectDialog({ open, onOpenChange, projectId, initial, timelineKnown = true, onSaved }) {
  const { authFetch } = useAuth();
  const [form, setForm] = useState(() => toForm(initial));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (open) {
      setForm(toForm(initial));
      setError("");
      setTouched(false);
    }
    // Only when the window opens: a background refresh must not wipe what the PM is typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const { payload, errors } = useMemo(() => diffEditForm(toForm(initial), form), [initial, form]);
  const hasChanges = Object.keys(payload).length > 0;
  const hasErrors = Object.keys(errors).length > 0;

  const update = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }));
    setTouched(true);
    setError("");
  };

  const handleOpenChange = (next) => {
    if (saving) return;
    onOpenChange(next);
  };

  const submit = async (event) => {
    event?.preventDefault?.();
    if (saving || !hasChanges || hasErrors) return;
    setSaving(true);
    setError("");
    try {
      const result = await pmApi.editProject(authFetch, projectId, payload);
      const summary = summarizeChanges(result?.changes);
      toast.success(result?.message || "The project details are saved.", summary ? { description: summary } : undefined);
      onOpenChange(false);
      onSaved?.(result);
    } catch (err) {
      setError(err?.message || "The details could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  const showErrors = touched;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto rounded-2xl">
        <DialogHeader>
          <DialogTitle>Edit details</DialogTitle>
          <DialogDescription>
            Change the name, the description or the deadline. The change is saved in the project history.
          </DialogDescription>
        </DialogHeader>

        <form className="space-y-4" onSubmit={submit} noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="pm-edit-title">Title</Label>
            <Input
              id="pm-edit-title"
              value={form.title}
              onChange={update("title")}
              maxLength={TITLE_MAX}
              disabled={saving}
              aria-invalid={showErrors && errors.title ? true : undefined}
              aria-describedby={showErrors && errors.title ? "pm-edit-title-error" : undefined}
            />
            <FieldError id="pm-edit-title-error" text={showErrors ? errors.title : ""} />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="pm-edit-description">Description</Label>
            <Textarea
              id="pm-edit-description"
              value={form.description}
              onChange={update("description")}
              maxLength={DESCRIPTION_MAX}
              rows={7}
              disabled={saving}
              aria-invalid={showErrors && errors.description ? true : undefined}
              aria-describedby={showErrors && errors.description ? "pm-edit-description-error" : "pm-edit-description-hint"}
            />
            <p id="pm-edit-description-hint" className="text-xs text-muted-foreground">
              What the client asked for. {form.description.trim().length}/{DESCRIPTION_MAX}
            </p>
            <FieldError id="pm-edit-description-error" text={showErrors ? errors.description : ""} />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="pm-edit-timeline">Deadline / timeline</Label>
            <Input
              id="pm-edit-timeline"
              value={form.timeline}
              onChange={update("timeline")}
              maxLength={TIMELINE_MAX}
              disabled={saving}
              placeholder="For example: 6 weeks, or by 15 Feb 2027"
              aria-describedby="pm-edit-timeline-hint"
              aria-invalid={showErrors && errors.timeline ? true : undefined}
            />
            <p id="pm-edit-timeline-hint" className="text-xs text-muted-foreground">
              {timelineKnown
                ? "Leave it empty to clear the deadline."
                : "The current deadline could not be loaded. Type one only if you want to set it."}
            </p>
            <FieldError id="pm-edit-timeline-error" text={showErrors ? errors.timeline : ""} />
          </div>

          {error ? (
            <p role="alert" className="rounded-xl border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" className="rounded-full" disabled={saving} onClick={() => handleOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" className="rounded-full" disabled={saving || !hasChanges || hasErrors}>
              {saving ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
              {saving ? "Saving..." : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

EditProjectDialog.propTypes = {
  open: PropTypes.bool.isRequired,
  onOpenChange: PropTypes.func.isRequired,
  projectId: PropTypes.string.isRequired,
  initial: PropTypes.shape({
    title: PropTypes.string,
    description: PropTypes.string,
    timeline: PropTypes.string,
  }),
  timelineKnown: PropTypes.bool,
  onSaved: PropTypes.func,
};

export default EditProjectDialog;
