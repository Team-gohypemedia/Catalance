// Small dialogs behind the decision buttons (AiPmEscalationCard): pick a date, write a reply, check a
// fixed message before it goes out, add a note, call the expert, close many decisions at once.
// What each button does lives in the backend (decisions.js); this only collects what it needs.
import { useEffect, useState } from "react";
import PropTypes from "prop-types";
import Phone from "lucide-react/dist/esm/icons/phone";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import Loader from "@/components/common/Loader";
import { actionProblem, todayInIndia } from "@/shared/lib/ai-pm-decision-queue";

const TEXT_PLACEHOLDERS = {
  reply_client: "Write your reply to the client.",
  reply_expert: "Write your reply to the expert.",
  quote: "Write the quote you decided, for example the price, what it includes and when it can be ready.",
  say_no: "Tell the client, in your own words, that this extra round is not included.",
  not_possible: "Tell the client, in your own words, why this cannot be done.",
};

const previewOf = (def, escalation) => {
  if (!def) return null;
  if (def.previews) return def.previews[escalation?.type] || def.previews.default || null;
  return def.preview || null;
};

function CheckRow({ id, checked, onChange, children }) {
  return (
    <div className="flex items-start gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(value) => onChange(value === true)} className="mt-0.5" />
      <Label htmlFor={id} className="text-sm font-normal leading-snug">
        {children}
      </Label>
    </div>
  );
}

CheckRow.propTypes = { id: PropTypes.string.isRequired, checked: PropTypes.bool, onChange: PropTypes.func.isRequired, children: PropTypes.node };

/** One decision button's dialog. `def` comes from GET /decision-actions. */
export function AiPmActionDialog({ open, onOpenChange, name, def, escalation, catalogRules, busy, onSubmit }) {
  const [form, setForm] = useState({});

  useEffect(() => {
    if (!open || !def) return;
    setForm({
      date: "",
      text: "",
      note: "",
      tellClient: catalogRules?.tellClientWhenDateMoves !== false,
      close: Boolean(def.closes),
    });
  }, [open, def, catalogRules]);

  if (!def) return null;
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));
  const problem = actionProblem(def, form);
  const preview = previewOf(def, escalation);
  const idBase = `decision-${escalation?.id || "x"}-${name}`;

  const submit = (event) => {
    event?.preventDefault?.();
    if (problem || busy) return;
    onSubmit(form);
  };

  return (
    <Dialog open={open} onOpenChange={(value) => (!busy ? onOpenChange(value) : null)}>
      <DialogContent className="sm:max-w-lg rounded-2xl">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{def.label}</DialogTitle>
            {def.help ? <DialogDescription>{def.help}</DialogDescription> : null}
          </DialogHeader>

          {def.input === "date" ? (
            <div className="space-y-1.5">
              <Label htmlFor={`${idBase}-date`}>New date</Label>
              <Input
                id={`${idBase}-date`}
                type="date"
                min={todayInIndia()}
                value={form.date || ""}
                onChange={(event) => set("date")(event.target.value)}
                className="h-9 w-48"
              />
              <p className="text-xs text-muted-foreground">Monday to Saturday. Late tasks (and their part, when needed) move to this day.</p>
            </div>
          ) : null}

          {def.input === "text" ? (
            <div className="space-y-1.5">
              <Label htmlFor={`${idBase}-text`}>Your message</Label>
              <Textarea
                id={`${idBase}-text`}
                value={form.text || ""}
                maxLength={2000}
                className="min-h-28"
                placeholder={TEXT_PLACEHOLDERS[name] || "Write your message."}
                onChange={(event) => set("text")(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Sent as you write it. Phone numbers, email addresses, passwords and bank details are not allowed.
              </p>
            </div>
          ) : null}

          {preview && (def.input === "send" || (def.input === "date" && form.tellClient)) ? (
            <div className="space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {def.input === "date" ? "The client gets" : def.to === "FREELANCER" ? "The expert gets" : "The client gets"}
              </p>
              <p className="rounded-xl border bg-muted/30 p-3 text-sm text-foreground whitespace-pre-line">{preview}</p>
              <p className="text-xs text-muted-foreground">The words in brackets are filled in. Change this text in AI PM Control → Messages.</p>
            </div>
          ) : null}

          {def.input === "date" ? (
            <CheckRow id={`${idBase}-tell`} checked={Boolean(form.tellClient)} onChange={set("tellClient")}>
              Tell the client about the new date
            </CheckRow>
          ) : null}

          {def.input !== "text" ? (
            <div className="space-y-1.5">
              <Label htmlFor={`${idBase}-note`}>Note (optional)</Label>
              <Textarea
                id={`${idBase}-note`}
                value={form.note || ""}
                maxLength={2000}
                className="min-h-16"
                placeholder="Only the team sees this note."
                onChange={(event) => set("note")(event.target.value)}
              />
            </div>
          ) : null}

          {def.canKeepOpen ? (
            <CheckRow id={`${idBase}-close`} checked={Boolean(form.close)} onChange={set("close")}>
              Close this decision
            </CheckRow>
          ) : null}

          {problem && (form.date || form.text) ? <p className="text-sm text-rose-600">{problem}</p> : null}

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" className="rounded-full" disabled={busy} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" className="rounded-full" disabled={Boolean(problem) || busy}>
              {busy ? <Loader size="sm" /> : def.input === "send" || def.input === "text" ? "Send" : def.label}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

AiPmActionDialog.propTypes = {
  open: PropTypes.bool.isRequired,
  onOpenChange: PropTypes.func.isRequired,
  name: PropTypes.string,
  def: PropTypes.object,
  escalation: PropTypes.object,
  catalogRules: PropTypes.object,
  busy: PropTypes.bool,
  onSubmit: PropTypes.func.isRequired,
};

/** The expert's number after "Call the expert" (the press is logged on the server). */
export function AiPmCallDialog({ call, onOpenChange }) {
  return (
    <Dialog open={Boolean(call)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm rounded-2xl">
        <DialogHeader>
          <DialogTitle>Call the expert</DialogTitle>
          <DialogDescription>{call?.name ? `${call.name}'s number` : "The expert's number"}. This call was noted in the log.</DialogDescription>
        </DialogHeader>
        <p className="text-2xl font-semibold tabular-nums tracking-wide text-foreground">{call?.phone}</p>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" className="rounded-full" onClick={() => onOpenChange(false)}>
            Done
          </Button>
          {call?.tel ? (
            <Button asChild className="rounded-full">
              <a href={call.tel}>
                <Phone className="mr-1.5 h-4 w-4" />
                Call now
              </a>
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

AiPmCallDialog.propTypes = {
  call: PropTypes.shape({ phone: PropTypes.string, tel: PropTypes.string, name: PropTypes.string }),
  onOpenChange: PropTypes.func.isRequired,
};

/** "Close selected" / "Close all of this kind": one note for all of them. */
export function AiPmBulkCloseDialog({ open, onOpenChange, count, busy, onConfirm, title }) {
  const [note, setNote] = useState("");
  useEffect(() => {
    if (open) setNote("");
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={(value) => (!busy ? onOpenChange(value) : null)}>
      <DialogContent className="sm:max-w-md rounded-2xl">
        <DialogHeader>
          <DialogTitle>{title || `Close ${count} decision${count === 1 ? "" : "s"}`}</DialogTitle>
          <DialogDescription>
            Nothing is sent to the client or the expert. A part waiting for your Confirm is never closed here.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="bulk-close-note">Note (optional)</Label>
          <Textarea id="bulk-close-note" value={note} maxLength={2000} className="min-h-16" placeholder="For example: handled on a call with the expert." onChange={(event) => setNote(event.target.value)} />
        </div>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" className="rounded-full" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" className="rounded-full" disabled={busy || !count} onClick={() => onConfirm(note.trim())}>
            {busy ? <Loader size="sm" /> : `Close ${count}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

AiPmBulkCloseDialog.propTypes = {
  open: PropTypes.bool.isRequired,
  onOpenChange: PropTypes.func.isRequired,
  count: PropTypes.number.isRequired,
  busy: PropTypes.bool,
  onConfirm: PropTypes.func.isRequired,
  title: PropTypes.string,
};
