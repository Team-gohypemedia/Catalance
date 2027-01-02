import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import ChevronRight from "lucide-react/dist/esm/icons/chevron-right";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down";
import Pause from "lucide-react/dist/esm/icons/pause";
import Play from "lucide-react/dist/esm/icons/play";
import Hand from "lucide-react/dist/esm/icons/hand";
import Undo2 from "lucide-react/dist/esm/icons/undo-2";
import Zap from "lucide-react/dist/esm/icons/zap";
import Pencil from "lucide-react/dist/esm/icons/pencil";
import Plus from "lucide-react/dist/esm/icons/plus";
import Send from "lucide-react/dist/esm/icons/send";
import Trash2 from "lucide-react/dist/esm/icons/trash-2";
import ExternalLink from "lucide-react/dist/esm/icons/external-link";
import ShieldCheck from "lucide-react/dist/esm/icons/shield-check";
import RefreshCcw from "lucide-react/dist/esm/icons/refresh-ccw";
import { toast } from "sonner";
import Loader from "@/components/common/Loader";
import { useAuth } from "@/shared/context/AuthContext";
import { PmShell } from "@/modules/project-manager/components/PmShell";
import { AiPmEscalationCard } from "@/modules/project-manager/components/AiPmEscalationCard";
// WS-A
import { AiPmProjectAlertBanner } from "@/modules/project-manager/components/AiPmProjectAlertBanner";
import { AiPmTimeline } from "@/modules/project-manager/components/AiPmTimeline";
import { AiPmChangeRoundSwitch } from "@/modules/project-manager/components/AiPmChangeRoundSwitch";
import { AiPmExpertWaitingBadge } from "@/modules/project-manager/components/AiPmExpertWaitingBadge"; // WS-E
import { AiPmDateNoticeToggle } from "@/modules/project-manager/components/AiPmDateNoticeToggle"; // WS-C
import { AiPmPaymentTracker } from "@/modules/project-manager/components/AiPmPaymentTracker";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import {
  aiPmApi,
  normalizeAiPmRecord,
  formatDate,
  formatDateTime,
  toDateInput,
  TASK_STATUS_LABELS,
  PHASE_STATUS_LABELS,
  PROJECT_STATUS_LABELS,
  VERIFICATION_LABELS,
  OUTBOX_STATUS_LABELS,
  OUTBOX_KIND_LABELS,
  TO_ROLE_LABELS,
} from "@/modules/project-manager/services/ai-pm-api";
import {
  aiTaskWaitingLabel,
  openIssuesBreakdown,
  pmProjectHealthApi,
  splitOutbox,
  tasksDoneText,
} from "@/modules/project-manager/services/pm-project-health-api";
import { ProjectHealthCard } from "@/modules/project-manager/components/project/ProjectHealthCard";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

const LABEL = "text-[10px] font-black uppercase tracking-widest text-slate-500";
const SELECT = "h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700";
const EDITABLE_TASK_STATUSES = ["TODO", "IN_PROGRESS", "CLAIMED_DONE", "VERIFIED", "APPROVED", "COMPLETED", "BLOCKED", "CANCELLED"];

const TASK_STATUS_STYLES = {
  TODO: "bg-slate-100 text-slate-700 border-slate-300",
  IN_PROGRESS: "bg-[#D9692A]/10 text-[#D9692A] border-[#D9692A]/20",
  CLAIMED_DONE: "bg-amber-100 text-amber-700 border-amber-300",
  VERIFIED: "bg-blue-100 text-blue-700 border-blue-300",
  APPROVED: "bg-teal-100 text-teal-700 border-teal-300",
  COMPLETED: "bg-emerald-100 text-emerald-700 border-emerald-300",
  BLOCKED: "bg-rose-100 text-rose-700 border-rose-300",
  CANCELLED: "bg-slate-100 text-slate-500 border-slate-300",
};
const VERIFICATION_STYLES = {
  VERIFIED: "bg-emerald-100 text-emerald-700 border-emerald-300",
  NOT_VERIFIED: "bg-rose-100 text-rose-700 border-rose-300",
  COULD_NOT_OPEN: "bg-amber-100 text-amber-700 border-amber-300",
};

/** Date input value -> ISO at midday IST, so the day never shifts. */
const fromDateInput = (value) => (value ? `${value}T12:00:00+05:30` : null);

const describeLogItem = (item) => {
  if (item === null || item === undefined) return "";
  if (typeof item !== "object") return String(item);
  const text = item.text || item.summary || item.note || item.message || item.title || item.description;
  if (text) return String(text);
  const parts = [item.type || item.kind || item.action, item.taskTitle || item.task || item.to || item.toRole, item.status]
    .filter(Boolean)
    .map(String);
  if (parts.length) return parts.join(" · ");
  const raw = JSON.stringify(item);
  return raw.length > 200 ? `${raw.slice(0, 200)}...` : raw;
};

const asList = (value) => (Array.isArray(value) ? value : value ? [value] : []);

// ---- tasks ---------------------------------------------------------------------------------------------

const TaskRow = ({ task, onSave }) => {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({});
  const [tellClient, setTellClient] = useState(undefined); // WS-C

  const startEdit = () => {
    setForm({
      title: task.title || "",
      dueDate: toDateInput(task.dueDate),
      status: task.status || "TODO",
      waitingOn: task.waitingOn || "FREELANCER",
    });
    setTellClient(undefined);
    setEditing(true);
  };

  const save = async () => {
    if (!form.title.trim()) {
      toast.error("Task name cannot be empty.");
      return;
    }
    const patch = {};
    if (form.title.trim() !== task.title) patch.title = form.title.trim();
    if (form.dueDate !== toDateInput(task.dueDate)) patch.dueDate = fromDateInput(form.dueDate);
    if (form.status !== task.status) patch.status = form.status;
    if (form.waitingOn !== task.waitingOn) patch.waitingOn = form.waitingOn;
    if (!Object.keys(patch).length) {
      setEditing(false);
      return;
    }
    if (patch.dueDate && typeof tellClient === "boolean") patch.tellClient = tellClient; // WS-C
    setSaving(true);
    const ok = await onSave(task.id, patch);
    setSaving(false);
    if (ok) setEditing(false);
  };

  const waitingLabel = aiTaskWaitingLabel(task);
  const isDone = task.status === "COMPLETED";

  if (editing) {
    return (
      <div className="rounded-xl border border-primary/30 bg-primary/5 p-3 space-y-3">
        <div className="space-y-1">
          <p className={LABEL}>Task</p>
          <Input value={form.title} maxLength={300} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} className="h-9" />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <p className={LABEL}>Due date</p>
            <Input type="date" value={form.dueDate} onChange={(e) => setForm((f) => ({ ...f, dueDate: e.target.value }))} className="h-9" />
          </div>
          <div className="space-y-1">
            <p className={LABEL}>Status</p>
            <select value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))} className={SELECT}>
              {EDITABLE_TASK_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {TASK_STATUS_LABELS[status]}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <p className={LABEL}>Waiting on</p>
            <select value={form.waitingOn} onChange={(e) => setForm((f) => ({ ...f, waitingOn: e.target.value }))} className={SELECT}>
              <option value="FREELANCER">Expert</option>
              <option value="CLIENT">Client</option>
              <option value="CATALANCE">Catalance</option>
              <option value="NONE">Nobody</option>
            </select>
          </div>
        </div>
        <AiPmDateNoticeToggle kind="task" fromDate={toDateInput(task.dueDate)} toDate={form.dueDate} value={tellClient} onChange={setTellClient} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={() => setEditing(false)} disabled={saving}>
            Cancel
          </Button>
          <Button type="button" size="sm" className="rounded-full" onClick={save} disabled={saving}>
            {saving ? <Loader size="sm" /> : "Save"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border/60 bg-muted/20 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className={`text-sm font-medium ${isDone ? "text-muted-foreground" : "text-foreground"}`}>
            {task.title}
            {task.isChangeRequest ? (
              <span className="ml-2 text-xs font-normal text-[#D9692A]">
                Change request{task.revisionRound ? ` (round ${task.revisionRound})` : ""}
              </span>
            ) : null}
          </p>
          <p className="text-xs text-muted-foreground">
            {task.dueDate ? `Due ${formatDate(task.dueDate)}` : "No due date"}
            {task.carriedOverCount ? ` · Carried over ${task.carriedOverCount}x` : ""}
            {task.completedAt ? ` · Completed ${formatDate(task.completedAt)}` : ""}
          </p>
          <AiPmChangeRoundSwitch task={task} onSave={onSave} />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" className={TASK_STATUS_STYLES[task.status] || ""}>
            {TASK_STATUS_LABELS[task.status] || task.status}
          </Badge>
          {!isDone && waitingLabel ? (
            <Badge variant="outline" className="bg-background text-muted-foreground">
              {waitingLabel}
            </Badge>
          ) : null}
          <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={startEdit} aria-label="Edit task">
            <Pencil className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
      {task.verification || task.workLink ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          {task.verification ? (
            <Badge variant="outline" className={VERIFICATION_STYLES[task.verification] || ""}>
              {VERIFICATION_LABELS[task.verification] || task.verification}
            </Badge>
          ) : null}
          {task.workLink ? (
            <a
              href={task.workLink}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex max-w-full items-center gap-1 truncate font-medium text-primary hover:underline"
            >
              <ExternalLink className="h-3 w-3 shrink-0" />
              <span className="truncate">{task.workLink}</span>
            </a>
          ) : null}
          {task.verificationNote ? <span className="text-muted-foreground">{task.verificationNote}</span> : null}
        </div>
      ) : null}
      {task.lastStatusNote ? <p className="mt-1 text-xs text-muted-foreground">Last update: {task.lastStatusNote}</p> : null}
    </div>
  );
};

const AddTaskForm = ({ phaseId, onAdd }) => {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ title: "", dueDate: "", doneDefinition: "" });

  const submit = async () => {
    if (!form.title.trim()) {
      toast.error("Write the task name first.");
      return;
    }
    setSaving(true);
    const fields = { phaseId, title: form.title.trim() };
    if (form.dueDate) fields.dueDate = fromDateInput(form.dueDate);
    if (form.doneDefinition.trim()) fields.doneDefinition = form.doneDefinition.trim();
    const ok = await onAdd(fields);
    setSaving(false);
    if (ok) {
      setForm({ title: "", dueDate: "", doneDefinition: "" });
      setOpen(false);
    }
  };

  if (!open) {
    return (
      <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={() => setOpen(true)}>
        <Plus className="mr-1 h-3.5 w-3.5" />
        Add task
      </Button>
    );
  }

  return (
    <div className="rounded-xl border border-dashed border-border p-3 space-y-3">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px]">
        <div className="space-y-1">
          <p className={LABEL}>New task</p>
          <Input value={form.title} maxLength={300} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} className="h-9" placeholder="Example: Make the contact page" />
        </div>
        <div className="space-y-1">
          <p className={LABEL}>Due date</p>
          <Input type="date" value={form.dueDate} onChange={(e) => setForm((f) => ({ ...f, dueDate: e.target.value }))} className="h-9" />
        </div>
      </div>
      <div className="space-y-1">
        <p className={LABEL}>When is it done? (optional)</p>
        <Input value={form.doneDefinition} maxLength={2000} onChange={(e) => setForm((f) => ({ ...f, doneDefinition: e.target.value }))} className="h-9" placeholder="Example: Page is live and the form sends an email" />
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={() => setOpen(false)} disabled={saving}>
          Cancel
        </Button>
        <Button type="button" size="sm" className="rounded-full" onClick={submit} disabled={saving}>
          {saving ? <Loader size="sm" /> : "Add task"}
        </Button>
      </div>
    </div>
  );
};

// ---- phases ---------------------------------------------------------------------------------------------

const PhaseCard = ({ phase, onSaveTask, onSavePhase, onAddTask, onConfirmPayment, roundsIncluded = 2 }) => {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ name: "", dueDate: "" });
  const [tellClient, setTellClient] = useState(undefined); // WS-C
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const tasks = phase.tasks.filter((task) => task.status !== "CANCELLED");
  const cancelledCount = phase.tasks.length - tasks.length;
  const completed = tasks.filter((task) => task.status === "COMPLETED");
  const pending = tasks.filter((task) => task.status !== "COMPLETED");
  const revisions = Number(phase.revisionRounds || 0);
  const canConfirm = phase.paymentStepStatus === "READY_FOR_PM";

  const savePhase = async () => {
    const patch = {};
    if (form.name.trim() && form.name.trim() !== phase.name) patch.name = form.name.trim();
    if (form.dueDate !== toDateInput(phase.dueDate)) patch.dueDate = fromDateInput(form.dueDate);
    if (!Object.keys(patch).length) {
      setEditing(false);
      return;
    }
    if (patch.dueDate && typeof tellClient === "boolean") patch.tellClient = tellClient; // WS-C
    setSaving(true);
    const ok = await onSavePhase(phase.id, patch);
    setSaving(false);
    if (ok) setEditing(false);
  };

  const confirm = async () => {
    setConfirming(true);
    const ok = await onConfirmPayment(phase.id);
    setConfirming(false);
    if (ok) setConfirmOpen(false);
  };

  return (
    <Card className="rounded-3xl border border-border/60 shadow-xs">
      <CardContent className="p-5 space-y-4">
        {editing ? (
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px_auto] sm:items-end">
            <div className="space-y-1">
              <p className={LABEL}>Phase name</p>
              <Input value={form.name} maxLength={200} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} className="h-9" />
            </div>
            <div className="space-y-1">
              <p className={LABEL}>Due date</p>
              <Input type="date" value={form.dueDate} onChange={(e) => setForm((f) => ({ ...f, dueDate: e.target.value }))} className="h-9" />
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={() => setEditing(false)} disabled={saving}>
                Cancel
              </Button>
              <Button type="button" size="sm" className="rounded-full" onClick={savePhase} disabled={saving}>
                {saving ? <Loader size="sm" /> : "Save"}
              </Button>
            </div>
            <AiPmDateNoticeToggle kind="phase" className="sm:col-span-3" fromDate={toDateInput(phase.dueDate)} toDate={form.dueDate} value={tellClient} onChange={setTellClient} />
          </div>
        ) : (
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-base font-semibold text-foreground">{phase.name}</h3>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  aria-label="Edit phase"
                  onClick={() => {
                    setForm({ name: phase.name || "", dueDate: toDateInput(phase.dueDate) });
                    setTellClient(undefined);
                    setEditing(true);
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                {/* round 7 (S1): the AI's own working list (AI task rows, with its extras); the shared count is at the top. */}
                {phase.dueDate ? `Due ${formatDate(phase.dueDate)}` : "No due date"} · {completed.length} of {tasks.length} AI tasks completed ·
                {roundsIncluded > 0 ? (
                  <>
                    Changes used {Math.min(revisions, roundsIncluded)} of {roundsIncluded}
                    {revisions > roundsIncluded ? ` (+${revisions - roundsIncluded} more asked)` : ""}
                  </>
                ) : (
                  `${revisions} change${revisions === 1 ? "" : "s"} asked (no limit)`
                )}
                {cancelledCount ? ` · ${cancelledCount} cancelled` : ""}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">{PHASE_STATUS_LABELS[phase.status] || phase.status}</Badge>
              {phase.paymentStepStatus === "CONFIRMED" ? (
                <Badge variant="outline" className="bg-emerald-100 text-emerald-700 border-emerald-300">
                  Confirmed in Catalance
                </Badge>
              ) : null}
              {canConfirm ? (
                <Button type="button" size="sm" className="rounded-full" onClick={() => setConfirmOpen(true)}>
                  <ShieldCheck className="mr-1 h-3.5 w-3.5" />
                  Confirm phase
                </Button>
              ) : null}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="space-y-2">
            <p className={LABEL}>Pending AI tasks ({pending.length})</p>
            {pending.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing pending.</p>
            ) : (
              pending.map((task) => <TaskRow key={task.id} task={task} onSave={onSaveTask} />)
            )}
          </div>
          <div className="space-y-2">
            <p className={LABEL}>Completed AI tasks ({completed.length})</p>
            {completed.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing completed yet.</p>
            ) : (
              completed.map((task) => <TaskRow key={task.id} task={task} onSave={onSaveTask} />)
            )}
          </div>
        </div>

        <AddTaskForm phaseId={phase.id} onAdd={onAddTask} />
      </CardContent>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirm &quot;{phase.name}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>
              The client has approved this phase. This marks the phase verified in Catalance so the existing payment
              step can proceed. Please check the work yourself before you confirm. This cannot be undone here.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={confirming}>Not yet</AlertDialogCancel>
            <AlertDialogAction
              disabled={confirming}
              onClick={(event) => {
                event.preventDefault();
                confirm();
              }}
            >
              {confirming ? "Confirming..." : "Yes, confirm phase"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};

// ---- outbox -------------------------------------------------------------------------------------------

const DraftItem = ({ message, onSend, onDiscard }) => {
  const [text, setText] = useState(message.body || "");
  const [busy, setBusy] = useState("");

  const run = async (kind) => {
    setBusy(kind);
    if (kind === "send") await onSend(message.id, text.trim() !== (message.body || "").trim() ? text.trim() : undefined);
    else await onDiscard(message.id);
    setBusy("");
  };

  return (
    <div className="rounded-2xl border border-border/60 bg-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-foreground">
          {OUTBOX_KIND_LABELS[message.kind] || message.kind} to {TO_ROLE_LABELS[message.toRole] || message.toRole}
        </p>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">{asList(message.channels).join(", ")}</span>
          <Badge variant="outline" className={message.status === "BLOCKED" || message.status === "FAILED" ? "bg-rose-100 text-rose-700 border-rose-300" : "bg-blue-100 text-blue-700 border-blue-300"}>
            {OUTBOX_STATUS_LABELS[message.status] || message.status}
          </Badge>
        </div>
      </div>
      {message.error ? <p className="text-xs text-rose-600">{message.error}</p> : null}
      {message.subject ? <p className="text-xs text-muted-foreground">Subject: {message.subject}</p> : null}
      <Textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} className="min-h-28 text-sm" />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" className="rounded-full" disabled={Boolean(busy)} onClick={() => run("discard")}>
          <Trash2 className="mr-1 h-3.5 w-3.5" />
          Discard
        </Button>
        <Button type="button" size="sm" className="rounded-full" disabled={Boolean(busy) || !text.trim()} onClick={() => run("send")}>
          {busy === "send" ? <Loader size="sm" /> : <Send className="mr-1 h-3.5 w-3.5" />}
          Send now
        </Button>
      </div>
    </div>
  );
};

const MessageLogItem = ({ message }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-xl border border-border/60 bg-muted/20 p-3">
      <button type="button" className="flex w-full items-center justify-between gap-2 text-left" onClick={() => setOpen((v) => !v)}>
        <span className="min-w-0 truncate text-sm text-foreground">
          {OUTBOX_KIND_LABELS[message.kind] || message.kind} to {TO_ROLE_LABELS[message.toRole] || message.toRole}
          <span className="ml-2 text-xs text-muted-foreground">{formatDateTime(message.sentAt || message.scheduledFor || message.createdAt)}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {/* WS-A: a partly failed message must not look sent */}
          <Badge variant="outline" className={message.status === "PARTIAL" ? "bg-amber-100 text-amber-800 border-amber-300" : message.status === "FAILED" ? "bg-rose-100 text-rose-700 border-rose-300" : ""}>
            {OUTBOX_STATUS_LABELS[message.status] || message.status}
          </Badge>
          <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
        </span>
      </button>
      {open ? (
        <div className="mt-2 space-y-1">
          <p className="text-xs text-muted-foreground">Channels: {asList(message.channels).join(", ") || "-"}</p>
          <p className="whitespace-pre-line text-sm text-foreground">{message.body}</p>
          {message.error ? <p className="text-xs text-rose-600">{message.error}</p> : null}
        </div>
      ) : null}
    </div>
  );
};

// ---- run log -------------------------------------------------------------------------------------------

const RUN_KIND_LABELS = {
  START: "Started",
  DAILY: "Daily check",
  FOLLOWUP: "Follow-up",
  EVENT: "New message read",
  PHASE: "Phase update",
  MANUAL: "Your change",
  SWEEP: "Regular check",
};

const RunLogItem = ({ log }) => {
  const [open, setOpen] = useState(false);
  const changes = asList(log.changes);
  const messages = asList(log.messages);
  const escalations = asList(log.escalations);
  const readItems = log.read && typeof log.read === "object" && !Array.isArray(log.read) ? Object.entries(log.read) : [];
  return (
    <div className="relative pl-6">
      <span className={`absolute left-0 top-1.5 h-2.5 w-2.5 rounded-full ${log.error ? "bg-rose-500" : "bg-primary"}`} />
      <button type="button" className="flex w-full items-center justify-between gap-2 text-left" onClick={() => setOpen((v) => !v)}>
        <span className="text-sm font-medium text-foreground">
          {RUN_KIND_LABELS[log.kind] || log.kind}
          <span className="ml-2 text-xs font-normal text-muted-foreground">{formatDateTime(log.startedAt)}</span>
        </span>
        <span className="text-xs text-muted-foreground">
          {changes.length} changes · {messages.length} messages · {escalations.length} escalations
        </span>
      </button>
      {log.error ? <p className="text-xs text-rose-600">{log.error}</p> : null}
      {open ? (
        <div className="mt-2 space-y-2 text-xs text-muted-foreground">
          {log.trigger ? <p>Why: {log.trigger}</p> : null}
          {readItems.length ? (
            <p>
              Read:{" "}
              {readItems
                .map(([key, value]) => `${key}: ${typeof value === "object" ? JSON.stringify(value) : value}`)
                .join(" · ")}
            </p>
          ) : null}
          {[
            ["Changes", changes],
            ["Messages", messages],
            ["Escalations", escalations],
          ].map(([title, items]) =>
            items.length ? (
              <div key={title}>
                <p className="font-semibold text-foreground">{title}</p>
                <ul className="list-disc pl-4">
                  {items.map((item, index) => (
                    <li key={index}>{describeLogItem(item)}</li>
                  ))}
                </ul>
              </div>
            ) : null
          )}
        </div>
      ) : null}
    </div>
  );
};

// ---- page ----------------------------------------------------------------------------------------------

const AiPmProjectPage = () => {
  const { projectId } = useParams();
  const location = useLocation();
  const { authFetch } = useAuth();
  const [busy, setBusy] = useState("");
  const [showAllMessages, setShowAllMessages] = useState(false);

  const recordResource = useAsyncResource(() => aiPmApi.getRecord(authFetch, projectId), [authFetch, projectId]);
  const record = useMemo(() => normalizeAiPmRecord(recordResource.data), [recordResource.data]);
  // The shared project health: the same waiting-on, task count and open issues as the project page.
  // null when the server has none yet (404) or it could not be read: the page then uses its own counts.
  const healthResource = useAsyncResource(
    () => pmProjectHealthApi.getHealth(authFetch, projectId).catch(() => null),
    [authFetch, projectId]
  );
  const healthData = healthResource.data || null;
  const health = healthData?.health || null;
  const healthLoading = healthResource.loading && !healthResource.data;

  useEffect(() => {
    if (!record || location.hash !== "#drafts") return;
    const target = document.getElementById("drafts");
    if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [record, location.hash]);

  const reload = () => {
    healthResource.silentRefresh().catch(() => null);
    return recordResource.silentRefresh().catch(() => null);
  };

  const act = async (key, fn, successText) => {
    if (busy) return false;
    setBusy(key);
    try {
      await fn();
      if (successText) toast.success(successText);
      await reload();
      return true;
    } catch (error) {
      toast.error(error?.message || "Something went wrong. Please try again.");
      return false;
    } finally {
      setBusy("");
    }
  };

  if (recordResource.loading && !record) {
    return (
      <PmShell title="AI Project Manager" subtitle="Loading the project record...">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader size="sm" />
          Loading...
        </div>
      </PmShell>
    );
  }

  if (!record) {
    const notRunning = recordResource.error?.status === 404;
    return (
      <PmShell title="AI Project Manager" subtitle={notRunning ? "The AI is not running on this project." : "Could not load this project."}>
        <div className="rounded-2xl border border-dashed border-border p-6 text-sm text-muted-foreground space-y-3">
          <p>
            {notRunning
              ? "Start the AI project manager from the project page once an expert is hired."
              : recordResource.error?.message || "Please try again."}
          </p>
          <div className="flex gap-3">
            <Link to={`/project-manager/projects/${projectId}`} className="font-semibold text-primary hover:underline">
              Open project page
            </Link>
            <Link to="/project-manager/ai-pm" className="font-semibold text-primary hover:underline">
              Back to AI Project Manager
            </Link>
          </div>
        </div>
      </PmShell>
    );
  }

  const { ai, project, people, phases, escalations, outbox, runLogs } = record;
  const status = ai.status || "ACTIVE";
  const isPaused = status === "PAUSED";
  const isTakenOver = Boolean(ai.takeoverById || ai.takenOver);
  const clientAuto = ai.clientMessageMode === "AUTO";
  const freelancerAuto = (ai.freelancerMessageMode || "AUTO") === "AUTO";
  const title = project.title || ai.title || "Project";
  const clientName = people.client?.fullName || people.client?.name || "";
  const freelancerName = people.freelancer?.fullName || people.freelancer?.name || "";

  const allTasks = phases.flatMap((phase) => phase.tasks).filter((task) => task.status !== "CANCELLED");
  const completedCount = allTasks.filter((task) => task.status === "COMPLETED").length;
  const openEscalations = escalations.filter((e) => e.status === "OPEN");
  const closedEscalations = escalations.filter((e) => e.status !== "OPEN");
  // Drafts are DRAFT only. Blocked and failed messages are their own list, never drafts.
  const { drafts, failedOrBlocked, others: otherMessages } = splitOutbox(outbox);
  const shownMessages = showAllMessages ? otherMessages : otherMessages.slice(0, 10);
  // Tasks and open issues: the shared health when the server has it (the same numbers as the project
  // page), else this record's own counts.
  const taskCounts = health ? health.tasks : { total: allTasks.length, done: completedCount, late: 0 };
  let progressPercent = 0;
  if (health) progressPercent = health.progressPercent;
  else if (taskCounts.total) progressPercent = Math.round((taskCounts.done / taskCounts.total) * 100);
  const openIssues = health ? health.openIssues : { disputes: 0, decisions: openEscalations.length, total: openEscalations.length };
  const healthNames = {
    client: healthData?.client?.name || clientName,
    expert: healthData?.expert?.name || freelancerName,
    manager: healthData?.manager?.name || people.pm?.fullName || "",
  };
  const sortedLogs = runLogs
    .slice()
    .sort((a, b) => new Date(b.startedAt || 0).getTime() - new Date(a.startedAt || 0).getTime());

  const saveTask = (taskId, patch) => act(`task:${taskId}`, () => aiPmApi.editTask(authFetch, projectId, taskId, patch), "Task saved.");
  const savePhase = (phaseId, patch) => act(`phase:${phaseId}`, () => aiPmApi.editPhase(authFetch, projectId, phaseId, patch), "Phase saved.");
  const addTask = (fields) => act("add-task", () => aiPmApi.addTask(authFetch, projectId, fields), "Task added.");
  const confirmPayment = (phaseId) =>
    act(`confirm:${phaseId}`, () => aiPmApi.confirmPhasePayment(authFetch, phaseId), "Phase confirmed in Catalance.");
  const sendDraft = (id, body) => act(`send:${id}`, () => aiPmApi.sendDraft(authFetch, id, body), "Message sent.");
  const discardDraft = (id) => act(`discard:${id}`, () => aiPmApi.discardDraft(authFetch, id), "Draft discarded.");
  const setMode = (key, auto) =>
    act("modes", () => aiPmApi.setModes(authFetch, projectId, { [key]: auto ? "AUTO" : "DRAFT" }), "Saved.");
  const runNow = (kind, text) => act(`run:${kind}`, () => aiPmApi.runNow(authFetch, projectId, kind), text);

  return (
    <PmShell
      title={title}
      subtitle="Project record kept by the AI project manager. Check it, change it, and decide where it asks you."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" className="h-9 rounded-full px-4 text-xs font-semibold" onClick={reload} disabled={Boolean(busy)}>
            <RefreshCcw className="mr-1.5 h-3.5 w-3.5" />
            Refresh
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="h-9 rounded-full px-4 text-xs font-semibold" disabled={Boolean(busy)}>
                <Zap className="mr-1.5 h-3.5 w-3.5 text-primary" />
                Run now
                <ChevronDown className="ml-1 h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => runNow("event", "Checked new messages.")}>Read new messages now</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => runNow("daily", "Daily check done.")}>Run today&apos;s daily check</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => runNow("followup", "Follow-up check done.")}>Run the follow-up check</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {isPaused ? (
            <Button className="h-9 rounded-full px-4 text-xs font-semibold" disabled={Boolean(busy)} onClick={() => act("resume", () => aiPmApi.control(authFetch, projectId, "resume"), "AI resumed.")}>
              <Play className="mr-1.5 h-3.5 w-3.5" />
              Resume
            </Button>
          ) : (
            <Button variant="outline" className="h-9 rounded-full px-4 text-xs font-semibold" disabled={Boolean(busy)} onClick={() => act("pause", () => aiPmApi.control(authFetch, projectId, "pause"), "AI paused. No messages will go out.")}>
              <Pause className="mr-1.5 h-3.5 w-3.5" />
              Pause
            </Button>
          )}
          {isTakenOver ? (
            <Button className="h-9 rounded-full px-4 text-xs font-semibold" disabled={Boolean(busy)} onClick={() => act("handback", () => aiPmApi.control(authFetch, projectId, "handback"), "Handed back to the AI.")}>
              <Undo2 className="mr-1.5 h-3.5 w-3.5" />
              Give back to AI
            </Button>
          ) : (
            <Button variant="outline" className="h-9 rounded-full px-4 text-xs font-semibold" disabled={Boolean(busy)} onClick={() => act("takeover", () => aiPmApi.control(authFetch, projectId, "takeover"), "You took over. The AI will send nothing.")}>
              <Hand className="mr-1.5 h-3.5 w-3.5" />
              Take over chat
            </Button>
          )}
        </div>
      }
    >
      <div className="mb-4 flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <Link to="/project-manager" className="hover:text-foreground">Dashboard</Link>
        <ChevronRight className="h-3 w-3 opacity-60" />
        <Link to="/project-manager/ai-pm" className="hover:text-foreground">AI Project Manager</Link>
        <ChevronRight className="h-3 w-3 opacity-60" />
        <span className="max-w-[200px] truncate font-semibold text-foreground">{title}</span>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Badge className="rounded-full border border-primary/20 bg-primary/10 px-3 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-primary">
          {PROJECT_STATUS_LABELS[status] || status}
        </Badge>
        <AiPmExpertWaitingBadge waiting={"freelancerId" in ai && !ai.freelancerId} />
        {clientName ? <span className="text-xs text-muted-foreground">Client: {clientName}</span> : null}
        {freelancerName ? <span className="text-xs text-muted-foreground">Expert: {freelancerName}</span> : null}
        {ai.endDate ? <span className="text-xs text-muted-foreground">Planned end: {formatDate(ai.endDate)}</span> : null}
        {ai.lastRunAt ? <span className="text-xs text-muted-foreground">Last check: {formatDateTime(ai.lastRunAt)}</span> : null}
        <Link to={`/project-manager/projects/${projectId}`} className="text-xs font-semibold text-primary hover:underline">
          Open project page
        </Link>
      </div>

      {isPaused ? (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-800">
          The AI is paused on this project. It sends no messages until you press Resume.
        </div>
      ) : null}
      {isTakenOver ? (
        <div className="rounded-2xl border border-blue-300 bg-blue-50 p-4 text-sm text-blue-800">
          You have taken over this chat. The AI sends nothing until you hand it back. It still keeps the record up to date.
        </div>
      ) : null}
      {/* WS-A: test project, past due, and messages that did not fully go out (with Retry) */}
      <AiPmProjectAlertBanner authFetch={authFetch} projectId={projectId} refreshKey={recordResource.data} onChanged={reload} />

      {/* Who the work really waits on: the same sentence as the project page. */}
      <ProjectHealthCard health={health} names={healthNames} showOpenIssues={false} className="rounded-3xl border-border/60" />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-border/60 bg-card p-4">
          <p className={LABEL}>Tasks done</p>
          {healthLoading ? (
            <p className="mt-1 text-sm text-muted-foreground">Loading...</p>
          ) : (
            <>
              <p className="mt-1 text-2xl font-semibold text-foreground">
                {taskCounts.done} <span className="text-base font-medium text-muted-foreground">of {taskCounts.total}</span>
              </p>
              <p className="text-xs text-muted-foreground">
                {taskCounts.total ? `${progressPercent}% done` : tasksDoneText(taskCounts)}
                {taskCounts.late ? ` · ${taskCounts.late} late` : ""}
              </p>
            </>
          )}
        </div>
        <div className="rounded-2xl border border-border/60 bg-card p-4">
          <p className={LABEL}>Open issues</p>
          {healthLoading ? (
            <p className="mt-1 text-sm text-muted-foreground">Loading...</p>
          ) : (
            <>
              <p className="mt-1 text-2xl font-semibold text-foreground">{openIssues.total}</p>
              <p className="text-xs text-muted-foreground">
                {health ? openIssuesBreakdown(openIssues) : `${openIssues.decisions} ${openIssues.decisions === 1 ? "decision" : "decisions"}` /* round 7 (S1) */}
              </p>
            </>
          )}
        </div>
        <div className="rounded-2xl border border-border/60 bg-card p-4">
          <p className={LABEL}>Drafts to check</p>
          <p className="mt-1 text-2xl font-semibold text-foreground">{drafts.length}</p>
        </div>
        <div className="rounded-2xl border border-border/60 bg-card p-4">
          <p className={LABEL}>Failed or blocked messages</p>
          <p className={`mt-1 text-2xl font-semibold ${failedOrBlocked.length ? "text-rose-700" : "text-foreground"}`}>{failedOrBlocked.length}</p>
        </div>
      </div>

      <Card className="rounded-3xl border border-border/60 shadow-xs">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">How messages go out</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <label className="flex items-start justify-between gap-4 rounded-2xl border border-border/60 bg-muted/20 p-4">
            <span>
              <span className="block text-sm font-semibold text-foreground">Client messages: {clientAuto ? "automatic" : "draft"}</span>
              <span className="block text-xs text-muted-foreground">
                {clientAuto ? "The AI sends client messages itself." : "The AI writes a draft. You check it and press send."}
              </span>
            </span>
            <Switch checked={clientAuto} disabled={busy === "modes"} onCheckedChange={(checked) => setMode("clientMessageMode", checked)} aria-label="Send client messages automatically" />
          </label>
          <label className="flex items-start justify-between gap-4 rounded-2xl border border-border/60 bg-muted/20 p-4">
            <span>
              <span className="block text-sm font-semibold text-foreground">Expert messages: {freelancerAuto ? "automatic" : "draft"}</span>
              <span className="block text-xs text-muted-foreground">
                {freelancerAuto ? "The AI sends daily tasks and reminders itself." : "The AI writes a draft. You check it and press send."}
              </span>
            </span>
            <Switch checked={freelancerAuto} disabled={busy === "modes"} onCheckedChange={(checked) => setMode("freelancerMessageMode", checked)} aria-label="Send expert messages automatically" />
          </label>
        </CardContent>
      </Card>

      <AiPmPaymentTracker projectId={projectId} onChanged={reload} />

      {openEscalations.length ? (
        <Card className="rounded-3xl border border-amber-300/60 shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Decisions ({openEscalations.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {openEscalations.map((escalation) => (
              <AiPmEscalationCard key={escalation.id} escalation={escalation} authFetch={authFetch} onResolved={reload} />
            ))}
          </CardContent>
        </Card>
      ) : null}

      <div id="drafts" className="scroll-mt-24">
        <Card className="rounded-3xl border border-border/60 shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Drafts waiting for you ({drafts.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {drafts.length === 0 ? (
              <p className="text-sm text-muted-foreground">No drafts. Messages that need your check appear here.</p>
            ) : (
              drafts.map((message) => (
                <DraftItem key={`${message.id}:${message.updatedAt || ""}`} message={message} onSend={sendDraft} onDiscard={discardDraft} />
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {failedOrBlocked.length ? (
        <Card className="rounded-3xl border border-rose-200 shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Failed or blocked messages ({failedOrBlocked.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              These did not go out: the safety check stopped them or sending failed. Fix the text and send it, or discard it.
            </p>
            {failedOrBlocked.map((message) => (
              <DraftItem key={`${message.id}:${message.updatedAt || ""}`} message={message} onSend={sendDraft} onDiscard={discardDraft} />
            ))}
          </CardContent>
        </Card>
      ) : null}

      <div className="space-y-4">
        <h2 className="text-lg font-semibold text-foreground">Plan</h2>
        {/* round 7 (S1) */}
        <p className="text-xs text-muted-foreground">
          The AI project manager&apos;s own tasks for each phase. The task count at the top is the one Home and the project page show.
        </p>
        {phases.length === 0 ? (
          <p className="text-sm text-muted-foreground">No phases yet.</p>
        ) : (
          phases.map((phase) => (
            <PhaseCard
              key={phase.id}
              phase={phase}
              onSaveTask={saveTask}
              onSavePhase={savePhase}
              onAddTask={addTask}
              onConfirmPayment={confirmPayment}
              roundsIncluded={record.changeRoundsIncluded ?? 0}
            />
          ))
        )}
      </div>

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <Card className="rounded-3xl border border-border/60 shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Messages sent</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {otherMessages.length === 0 ? (
              <p className="text-sm text-muted-foreground">No messages yet.</p>
            ) : (
              <>
                {shownMessages.map((message) => (
                  <MessageLogItem key={message.id} message={message} />
                ))}
                {otherMessages.length > 10 ? (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setShowAllMessages((v) => !v)}>
                    {showAllMessages ? "Show less" : `Show all ${otherMessages.length}`}
                  </Button>
                ) : null}
              </>
            )}
          </CardContent>
        </Card>

        <Card className="rounded-3xl border border-border/60 shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">What the AI did</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {sortedLogs.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing yet.</p>
            ) : (
              <div className="space-y-3 border-l border-border/60 pl-2">
                {sortedLogs.map((log, index) => (
                  <RunLogItem key={log.id || index} log={log} />
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* WS-A: everything that happened on the project, newest first */}
      <AiPmTimeline authFetch={authFetch} projectId={projectId} refreshKey={recordResource.data} />

      {closedEscalations.length ? (
        <Card className="rounded-3xl border border-border/60 shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Past decisions</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {closedEscalations.map((escalation) => (
              <AiPmEscalationCard key={escalation.id} escalation={escalation} authFetch={authFetch} onResolved={reload} />
            ))}
          </CardContent>
        </Card>
      ) : null}
    </PmShell>
  );
};

export default AiPmProjectPage;
