import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import Search from "lucide-react/dist/esm/icons/search";
import Plus from "lucide-react/dist/esm/icons/plus";
import ChevronLeft from "lucide-react/dist/esm/icons/chevron-left";
import ChevronRight from "lucide-react/dist/esm/icons/chevron-right";
import CalendarIcon from "lucide-react/dist/esm/icons/calendar";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";
import X from "lucide-react/dist/esm/icons/x";
import { useAuth } from "@/shared/context/AuthContext";
import { PmShell } from "@/modules/project-manager/components/PmShell";
import { pmApi } from "@/modules/project-manager/services/pm-api";
import { isConflictError, pmExtraApi } from "@/modules/project-manager/services/pm-extra-api";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Calendar } from "@/components/ui/calendar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AvailabilitySlotManager } from "@/modules/project-manager/components/AvailabilitySlotManager";
import { MeetingListCard } from "@/modules/project-manager/components/MeetingCard";
import {
  buildHourWindow,
  collectMeetingDayKeys,
  filterMeetingsByDay,
  isActiveProjectStatus,
  isHttpUrl,
  isMeetingClosed,
  isMeetingNotEnded,
  isUsableMeetingLink,
  readMeetingConflicts,
  toHourWindowParts,
  toLocalDayKey,
} from "@/shared/lib/pm-workspace";
import {
  describeAudience,
  describeConflictSentence,
  formatClock,
  formatDayKey,
  formatIstRange,
  meetingSectionOf,
  meetingStatusInfo,
} from "@/modules/project-manager/lib/pm-files-display";
import { cn } from "@/shared/lib/utils";

const TABS = [
  { value: "requests", label: "Requests to approve", short: "Requests" },
  { value: "upcoming", label: "Coming up", short: "Coming up" },
  { value: "past", label: "Past", short: "Past" },
];

// Old links (the Overview page's "?time=UPCOMING") still open the right tab.
const TAB_FROM_TIME_PARAM = {
  REQUESTS: "requests",
  UPCOMING: "upcoming",
  CURRENT: "upcoming",
  PREVIOUS: "past",
  PAST: "past",
};

const formatInitialsSafe = (value) => String(value || "").trim();

// FREELANCER is the API's word for the expert.
const SCOPE_OPTIONS = [
  { value: "BOTH", label: "Client and expert" },
  { value: "CLIENT", label: "Client only" },
  { value: "FREELANCER", label: "Expert only" },
];

const PLATFORM_OPTIONS = [
  { value: "GOOGLE_MEET", label: "Google Meet" },
  { value: "ZOOM", label: "Zoom" },
  { value: "INTERNAL", label: "Other" },
];

const PLATFORM_LABELS = { GOOGLE_MEET: "Google Meet", ZOOM: "Zoom", INTERNAL: "Other" };

// The backend keeps meetings in whole hours, so the pickers offer whole hours (12 AM to 11 PM).
const START_HOURS = Array.from({ length: 23 }, (_, index) => index);
const LAST_START_HOUR = START_HOURS[START_HOURS.length - 1];
const LAST_END_HOUR = 23;

// The pickers use this device's clock; the server keeps India time. Say so when they differ.
const DEVICE_TIME_ZONE = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    return "";
  }
})();
const DEVICE_IS_IST = ["Asia/Kolkata", "Asia/Calcutta"].includes(DEVICE_TIME_ZONE);
const PICKER_ZONE_LABEL = DEVICE_IS_IST ? "IST" : "your time";

const FIELD_CLASS =
  "h-10 w-full rounded-lg border border-border bg-background px-2.5 text-sm font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary disabled:opacity-60";
const FIELD_LABEL_CLASS = "mb-1 block text-xs font-semibold text-muted-foreground";
const INPUT_CLASS = "h-10 rounded-lg border-border bg-background text-sm text-foreground";
const MEETING_DAY_DOT_CLASS =
  "relative after:pointer-events-none after:absolute after:bottom-1 after:left-1/2 after:z-10 after:size-1.5 after:-translate-x-1/2 after:rounded-full after:bg-primary";

const upperText = (value) => String(value || "").trim().toUpperCase();

const formatSlot = (slot) => formatIstRange(slot?.startsAt, slot?.endsAt);

// POST /pm/meetings answers notified: { client, freelancer }.
const describeNotified = (notified) => {
  if (!notified || typeof notified !== "object") return undefined;
  const told = [];
  if (notified.client) told.push("client");
  if (notified.freelancer) told.push("expert");
  if (told.length === 0) return "No one was told yet. Share the details in Messages.";
  return told.length === 2 ? "The client and the expert were told." : `The ${told[0]} was told.`;
};

const buildDefaultWindow = (preferredDayKey = "") => {
  const now = new Date();
  const todayKey = toLocalDayKey(now);
  if (preferredDayKey && preferredDayKey > todayKey) {
    return { dayKey: preferredDayKey, startHour: 10, endHour: 11 };
  }
  const nextHour = now.getHours() + 1;
  if (nextHour > LAST_START_HOUR) {
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    return { dayKey: toLocalDayKey(tomorrow), startHour: 10, endHour: 11 };
  }
  return { dayKey: todayKey, startHour: nextHour, endHour: nextHour + 1 };
};

const buildInitialForm = ({ mode, meeting, defaultDayKey, defaultProjectId }) => {
  const fallback = buildDefaultWindow(defaultDayKey);
  const parts = mode === "reschedule" ? toHourWindowParts(meeting) : null;
  const startHour = Math.min(LAST_START_HOUR, parts?.startHour ?? fallback.startHour);
  const endHour = Math.min(LAST_END_HOUR, Math.max(startHour + 1, parts?.endHour ?? fallback.endHour));
  return {
    projectId: defaultProjectId || "",
    title: "Project call",
    participantScope: "BOTH",
    platform: "GOOGLE_MEET",
    meetingLink: "",
    notes: "",
    dayKey: parts?.dayKey || fallback.dayKey,
    startHour,
    endHour,
  };
};

const ConflictPanel = ({ conflict, action, onPickSlot }) => {
  if (!conflict) return null;
  const conflicts = Array.isArray(conflict.conflicts) ? conflict.conflicts : [];
  const slots = Array.isArray(conflict.suggestedSlots) ? conflict.suggestedSlots : [];

  return (
    <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-2">
          <p className="font-semibold">{describeConflictSentence(conflicts, { action })}</p>
          {slots.length > 0 ? (
            <div>
              <p className="mb-1.5 text-xs font-semibold">Free times you can pick:</p>
              <div className="flex flex-wrap gap-1.5">
                {slots.map((slot) => (
                  <button
                    type="button"
                    key={`${slot.startsAt}-${slot.endsAt}`}
                    onClick={() => onPickSlot(slot)}
                    className="min-h-10 rounded-full border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-card"
                  >
                    {formatSlot(slot)}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs">No free times are saved for that day.</p>
          )}
        </div>
      </div>
    </div>
  );
};

// One dialog for "Schedule a meeting" (POST /pm/meetings) and "Move" (PATCH .../reschedule).
const MeetingFormDialog = ({
  mode,
  open,
  meeting = null,
  defaultDayKey = "",
  defaultProjectId = "",
  projectOptions = [],
  projectsLoading = false,
  onOpenChange,
  onSubmit,
  resolveConflict,
}) => {
  const isCreate = mode === "create";
  const [form, setForm] = useState(() =>
    buildInitialForm({ mode, meeting, defaultDayKey, defaultProjectId })
  );
  const [conflict, setConflict] = useState(null);
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const meetingId = meeting?.id || "";
  // Keep the last meeting's text on screen while the dialog closes.
  const [shownMeeting, setShownMeeting] = useState(meeting);
  useEffect(() => {
    if (meeting) setShownMeeting(meeting);
  }, [meeting]);

  useEffect(() => {
    if (!open) return;
    setForm(buildInitialForm({ mode, meeting, defaultDayKey, defaultProjectId }));
    setConflict(null);
    setFormError("");
  }, [defaultDayKey, defaultProjectId, meeting, mode, open]);

  const projectValue = projectOptions.some((option) => option.id === form.projectId)
    ? form.projectId
    : "";
  const selectedProject = projectOptions.find((option) => option.id === projectValue) || null;
  const freelancerMissing =
    isCreate && selectedProject && !selectedProject.hasFreelancer && form.participantScope !== "CLIENT";
  const startHour = Number(form.startHour);
  const endHours = Array.from(
    { length: Math.max(0, LAST_END_HOUR - startHour) },
    (_, index) => startHour + 1 + index
  );

  const update = (patch) => {
    setForm((current) => {
      const next = { ...current, ...patch };
      if (Number(next.endHour) <= Number(next.startHour)) {
        next.endHour = Math.min(LAST_END_HOUR, Number(next.startHour) + 1);
      }
      return next;
    });
    setConflict(null);
    setFormError("");
  };

  const pickSlot = (slot) => {
    const parts = toHourWindowParts(slot);
    if (!parts) return;
    const nextStart = Math.min(LAST_START_HOUR, parts.startHour);
    update({
      dayKey: parts.dayKey,
      startHour: nextStart,
      endHour: Math.min(LAST_END_HOUR, Math.max(nextStart + 1, parts.endHour)),
    });
  };

  const submit = async (force = false) => {
    if (submitting) return;
    const slot = buildHourWindow(form.dayKey, startHour, Number(form.endHour));
    if (!slot) {
      setFormError("Pick a date, a start time and a later end time.");
      return;
    }
    if (new Date(slot.startsAt).getTime() <= Date.now()) {
      setFormError("Pick a time that has not passed yet.");
      return;
    }
    if (isCreate) {
      if (!projectValue) {
        setFormError("Pick a project.");
        return;
      }
      if (form.participantScope === "FREELANCER" && selectedProject && !selectedProject.hasFreelancer) {
        setFormError("This project has no expert yet.");
        return;
      }
      if (form.meetingLink.trim() && !isHttpUrl(form.meetingLink)) {
        setFormError("The meeting link must start with http:// or https://.");
        return;
      }
    }

    setSubmitting(true);
    setFormError("");
    try {
      await onSubmit({ ...form, projectId: projectValue, ...slot }, { force });
      onOpenChange(false);
    } catch (error) {
      if (isConflictError(error)) {
        setConflict(await resolveConflict(error, slot, isCreate ? null : meetingId));
      } else {
        setFormError(error?.message || "Something went wrong. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!submitting) onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[92dvh] max-w-lg overflow-y-auto rounded-2xl border-border bg-card p-5 text-foreground sm:p-6">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold text-foreground">
            {isCreate ? "Schedule a meeting" : "Move this meeting"}
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {isCreate
              ? "Pick the project, who joins and when."
              : `${shownMeeting?.title || "Meeting"}. Now: ${formatSlot(shownMeeting) || "time not set"}.`}
          </DialogDescription>
        </DialogHeader>

        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            submit(false);
          }}
        >
          {isCreate ? (
            <>
              <div>
                <label htmlFor="pm-meeting-project" className={FIELD_LABEL_CLASS}>
                  Project
                </label>
                <select
                  id="pm-meeting-project"
                  value={projectValue}
                  onChange={(event) => update({ projectId: event.target.value })}
                  className={FIELD_CLASS}
                  disabled={projectsLoading}
                >
                  <option value="">{projectsLoading ? "Loading projects..." : "Pick a project"}</option>
                  {projectOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
                {!projectsLoading && projectOptions.length === 0 ? (
                  <p className="mt-1 text-xs text-muted-foreground">You have no projects yet.</p>
                ) : null}
              </div>
              <div>
                <label htmlFor="pm-meeting-title" className={FIELD_LABEL_CLASS}>
                  Title
                </label>
                <Input
                  id="pm-meeting-title"
                  value={form.title}
                  maxLength={120}
                  onChange={(event) => update({ title: event.target.value })}
                  className={INPUT_CLASS}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="pm-meeting-scope" className={FIELD_LABEL_CLASS}>
                    Who joins
                  </label>
                  <select
                    id="pm-meeting-scope"
                    value={form.participantScope}
                    onChange={(event) => update({ participantScope: event.target.value })}
                    className={FIELD_CLASS}
                  >
                    {SCOPE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="pm-meeting-platform" className={FIELD_LABEL_CLASS}>
                    Platform
                  </label>
                  <select
                    id="pm-meeting-platform"
                    value={form.platform}
                    onChange={(event) => update({ platform: event.target.value })}
                    className={FIELD_CLASS}
                  >
                    {PLATFORM_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {freelancerMissing ? (
                <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
                  This project has no expert yet, so only the client can join.
                </p>
              ) : null}
            </>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor={`pm-meeting-day-${mode}`} className={FIELD_LABEL_CLASS}>
                Date
              </label>
              <Input
                id={`pm-meeting-day-${mode}`}
                type="date"
                min={toLocalDayKey(new Date())}
                value={form.dayKey}
                onChange={(event) => update({ dayKey: event.target.value })}
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label htmlFor={`pm-meeting-start-${mode}`} className={FIELD_LABEL_CLASS}>
                From ({PICKER_ZONE_LABEL})
              </label>
              <select
                id={`pm-meeting-start-${mode}`}
                value={startHour}
                onChange={(event) => update({ startHour: Number(event.target.value) })}
                className={FIELD_CLASS}
              >
                {START_HOURS.map((hour) => (
                  <option key={hour} value={hour}>
                    {formatClock(hour)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={`pm-meeting-end-${mode}`} className={FIELD_LABEL_CLASS}>
                To ({PICKER_ZONE_LABEL})
              </label>
              <select
                id={`pm-meeting-end-${mode}`}
                value={Number(form.endHour)}
                onChange={(event) => update({ endHour: Number(event.target.value) })}
                className={FIELD_CLASS}
              >
                {endHours.map((hour) => (
                  <option key={hour} value={hour}>
                    {formatClock(hour)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {!DEVICE_IS_IST && DEVICE_TIME_ZONE ? (
            <p className="text-xs text-muted-foreground">
              These times use your device&apos;s time zone ({DEVICE_TIME_ZONE}). Meetings are shown in India time (IST).
            </p>
          ) : null}

          {isCreate ? (
            <>
              <div>
                <label htmlFor="pm-meeting-link" className={FIELD_LABEL_CLASS}>
                  Meeting link (optional)
                </label>
                <Input
                  id="pm-meeting-link"
                  inputMode="url"
                  placeholder="https://meet.google.com/..."
                  value={form.meetingLink}
                  onChange={(event) => update({ meetingLink: event.target.value })}
                  className={INPUT_CLASS}
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  Paste your Meet or Zoom link. Without one, there is no Join button.
                </p>
              </div>
              <div>
                <label htmlFor="pm-meeting-notes" className={FIELD_LABEL_CLASS}>
                  Notes (optional)
                </label>
                <Textarea
                  id="pm-meeting-notes"
                  rows={2}
                  maxLength={1000}
                  value={form.notes}
                  onChange={(event) => update({ notes: event.target.value })}
                  className="min-h-16 rounded-lg border-border bg-background text-sm text-foreground"
                />
              </div>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">
              The meeting keeps its title, link and people. Only the time changes.
            </p>
          )}

          <ConflictPanel conflict={conflict} action={isCreate ? "schedule" : "move"} onPickSlot={pickSlot} />
          {formError ? (
            <p role="alert" className="text-sm font-semibold text-destructive">
              {formError}
            </p>
          ) : null}

          <DialogFooter className="gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              className="h-10 rounded-lg text-sm font-semibold"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Close
            </Button>
            {conflict ? (
              <Button
                type="button"
                variant="outline"
                className="h-10 rounded-lg border-amber-300 text-sm font-semibold text-amber-800 hover:bg-amber-50 dark:text-amber-300"
                onClick={() => submit(true)}
                disabled={submitting}
              >
                {isCreate ? "Schedule anyway" : "Move anyway"}
              </Button>
            ) : null}
            <Button type="submit" className="h-10 rounded-lg px-5 text-sm font-semibold" disabled={submitting}>
              {submitting ? <Loader2 className="size-4 animate-spin" /> : null}
              {isCreate ? "Schedule" : "Save new time"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

const ACTION_COPY = {
  cancel: { title: "Cancel this meeting?", confirm: "Cancel meeting", dismiss: "Keep meeting", danger: true },
  approve: { title: "Approve this request?", confirm: "Approve", dismiss: "Back", danger: false },
  reject: { title: "Decline this request?", confirm: "Decline", dismiss: "Back", danger: true },
};

// Confirm step for cancel (own meeting) and approve / decline (a request from a client or expert).
// PATCH /appointments/:id/status takes no reason, so the dialog asks for none.
const ActionConfirmDialog = ({ action, onClose, onConfirm }) => {
  const [meetingLink, setMeetingLink] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // Keep the last action on screen while the dialog closes.
  const [shownAction, setShownAction] = useState(action);
  useEffect(() => {
    if (action) setShownAction(action);
  }, [action]);
  const type = shownAction?.type || "cancel";
  const meeting = shownAction?.meeting || null;
  const copy = ACTION_COPY[type] || ACTION_COPY.cancel;
  const bookerName = shownAction?.booker?.fullName || "The person who asked";
  const meetingTitle = meeting?.title || "This meeting";
  const when = formatSlot(meeting) || "the asked time";

  useEffect(() => {
    setMeetingLink("");
    setError("");
  }, [type, meeting?.id]);

  const description =
    type === "approve"
      ? `${bookerName} asked for "${meetingTitle}" on ${when}.`
      : type === "reject"
        ? `The time (${when}) opens again for other bookings. ${bookerName} is not told by this, so let them know.`
        : `"${meetingTitle}" on ${when} will be cancelled and the time freed. The client and expert are not told by this, so tell them in Messages.`;

  const confirm = async () => {
    if (submitting || !action?.meeting) return;
    const link = meetingLink.trim();
    if (type === "approve" && link && !isHttpUrl(link)) {
      setError("The meeting link must start with http:// or https://.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      await onConfirm(action, { meetingLink: type === "approve" ? link : "" });
      onClose();
    } catch (err) {
      setError(err?.message || "Something went wrong. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={Boolean(action)}
      onOpenChange={(next) => {
        if (!next && !submitting) onClose();
      }}
    >
      <DialogContent className="max-w-md rounded-2xl border-border bg-card p-5 text-foreground sm:p-6">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold text-foreground">{copy.title}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">{description}</DialogDescription>
        </DialogHeader>
        {type === "approve" ? (
          <div>
            <label htmlFor="pm-approve-link" className={FIELD_LABEL_CLASS}>
              Meeting link (optional)
            </label>
            <Input
              id="pm-approve-link"
              inputMode="url"
              placeholder="https://meet.google.com/..."
              value={meetingLink}
              onChange={(event) => {
                setMeetingLink(event.target.value);
                setError("");
              }}
              className={INPUT_CLASS}
            />
            <p className="mt-1 text-xs text-muted-foreground">
              Leave it empty to keep the request&apos;s link. If it has none, a Jitsi link is made.
            </p>
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm font-semibold text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="ghost"
            className="h-10 rounded-lg text-sm font-semibold"
            onClick={onClose}
            disabled={submitting}
          >
            {copy.dismiss}
          </Button>
          <Button
            type="button"
            onClick={confirm}
            disabled={submitting}
            variant={copy.danger ? "destructive" : "default"}
            className="h-10 rounded-lg px-5 text-sm font-semibold"
          >
            {submitting ? <Loader2 className="size-4 animate-spin" /> : null}
            {copy.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

const EmptyState = ({ text, actionLabel, onAction }) => (
  <div className="rounded-2xl border border-dashed border-border bg-card p-6 text-center">
    <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
      <CalendarIcon className="size-6" aria-hidden="true" />
    </div>
    <p className="text-sm font-semibold text-foreground">{text}</p>
    {actionLabel && onAction ? (
      <Button type="button" variant="outline" className="mt-3 h-10 rounded-lg text-sm font-semibold" onClick={onAction}>
        {actionLabel}
      </Button>
    ) : null}
  </div>
);

const CalendarPage = () => {
  const navigate = useNavigate();
  const { authFetch, user } = useAuth();
  const [searchParams] = useSearchParams();
  const [date, setDate] = useState(() => new Date());
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  // Off: every date. On: only meetings on the picked date.
  const [dayFilterOn, setDayFilterOn] = useState(false);
  const [search, setSearch] = useState("");
  const [projectFilter, setProjectFilter] = useState("ALL");
  const [tab, setTab] = useState(() => TAB_FROM_TIME_PARAM[upperText(searchParams.get("time"))] || "");
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [projectsRequested, setProjectsRequested] = useState(false);
  const [rescheduleTarget, setRescheduleTarget] = useState(null);
  const [pendingAction, setPendingAction] = useState(null);
  const [availabilityRefreshKey, setAvailabilityRefreshKey] = useState(0);
  // Moves a meeting from "Coming up" to "Past" as time goes by.
  const [now, setNow] = useState(() => Date.now());
  const tabChosenRef = useRef(Boolean(tab));

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  const meetingsResource = useAsyncResource(
    () =>
      pmApi.getMeetings(authFetch, {
        view: "all",
        from: new Date().toISOString().slice(0, 10),
      }),
    [authFetch]
  );
  const { data, loading, error: meetingsError } = meetingsResource;
  const refreshMeetings = meetingsResource.refresh;
  const silentRefreshMeetings = meetingsResource.silentRefresh;

  // GET /appointments tells who booked each one: the PM (own meeting) or a client / expert.
  const appointmentsResource = useAsyncResource(
    () => pmExtraApi.listManagerAppointments(authFetch),
    [authFetch]
  );
  const silentRefreshAppointments = appointmentsResource.silentRefresh;

  // Projects for the Schedule dialog, loaded the first time it opens.
  const projectsResource = useAsyncResource(
    () => (projectsRequested ? pmApi.getProjects(authFetch) : Promise.resolve([])),
    [authFetch, projectsRequested]
  );

  const meetingList = useMemo(
    () => (Array.isArray(data?.meetings) ? data.meetings : []),
    [data?.meetings]
  );

  const bookerById = useMemo(() => {
    const map = new Map();
    (Array.isArray(appointmentsResource.data) ? appointmentsResource.data : []).forEach((appointment) => {
      if (!appointment?.id) return;
      const booker =
        appointment.bookedBy || (appointment.bookedById ? { id: appointment.bookedById } : null);
      if (booker) map.set(String(appointment.id), booker);
    });
    return map;
  }, [appointmentsResource.data]);

  const getMeetingOwnership = useCallback(
    (meeting) => {
      const booker = meeting?.bookedBy || bookerById.get(String(meeting?.id || "")) || null;
      if (booker?.id && user?.id) {
        return { isOwn: String(booker.id) === String(user.id), booker };
      }
      // Until we know who booked it, a pending one is a request that waits for an answer.
      return { isOwn: upperText(meeting?.status) !== "PENDING", booker };
    },
    [bookerById, user?.id]
  );

  const scheduleProjectOptions = useMemo(() => {
    const rows = Array.isArray(projectsResource.data) ? projectsResource.data : [];
    return rows
      .filter((project) => project?.id)
      .map((project) => {
        const active = isActiveProjectStatus(project.status);
        const hasFreelancer = (Array.isArray(project.proposals) ? project.proposals : []).some(
          (proposal) =>
            ["ACCEPTED", "REPLACED"].includes(upperText(proposal?.status)) &&
            Boolean(proposal?.freelancerId || proposal?.freelancer)
        );
        const title = project.title || "Untitled project";
        const suffix = upperText(project.status) === "PAUSED" ? " (paused)" : " (completed)";
        return { id: String(project.id), label: active ? title : `${title}${suffix}`, active, hasFreelancer };
      })
      .sort((left, right) =>
        left.active === right.active ? left.label.localeCompare(right.label) : left.active ? -1 : 1
      );
  }, [projectsResource.data]);

  // A new "?time=" link opens its tab.
  useEffect(() => {
    const requested = TAB_FROM_TIME_PARAM[upperText(searchParams.get("time"))];
    if (requested) {
      setTab(requested);
      tabChosenRef.current = true;
    }
  }, [searchParams]);

  const projectOptions = useMemo(() => {
    const grouped = new Map();

    meetingList.forEach((meeting) => {
      const id = String(meeting?.projectId || "");
      const name = meeting?.projectName || "General";
      const current = grouped.get(id) || { id, name, count: 0 };
      current.count += 1;
      grouped.set(id, current);
    });

    return Array.from(grouped.values()).sort((left, right) =>
      left.name.localeCompare(right.name)
    );
  }, [meetingList]);

  const filteredBySearchAndProject = useMemo(() => {
    const term = search.trim().toLowerCase();

    return meetingList.filter((meeting) => {
      const matchesProject =
        projectFilter === "ALL" || String(meeting?.projectId || "") === projectFilter;
      if (!matchesProject) return false;

      if (!term) return true;
      const participants = Array.isArray(meeting?.participants) ? meeting.participants : [];
      const participantNames = participants.map((participant) => participant?.name || "").join(" ");
      const bookerName = getMeetingOwnership(meeting).booker?.fullName || "";
      const haystack = `${meeting?.title || ""} ${meeting?.projectName || ""} ${participantNames} ${bookerName}`.toLowerCase();
      return haystack.includes(term);
    });
  }, [getMeetingOwnership, meetingList, projectFilter, search]);

  // Dots on the calendar: days with meetings for the current search and project.
  const meetingDayKeys = useMemo(
    () => collectMeetingDayKeys(filteredBySearchAndProject),
    [filteredBySearchAndProject]
  );

  const filteredMeetings = useMemo(
    () =>
      dayFilterOn
        ? filterMeetingsByDay(filteredBySearchAndProject, date)
        : filteredBySearchAndProject,
    [date, dayFilterOn, filteredBySearchAndProject]
  );

  const sections = useMemo(() => {
    const grouped = { requests: [], upcoming: [], past: [] };
    filteredMeetings.forEach((meeting) => {
      const ownership = getMeetingOwnership(meeting);
      const section = meetingSectionOf(meeting, { isRequest: !ownership.isOwn, now });
      grouped[section].push({ meeting, ...ownership });
    });
    const byStart = (left, right) => new Date(left.meeting.startsAt) - new Date(right.meeting.startsAt);
    grouped.requests.sort(byStart);
    grouped.upcoming.sort(byStart);
    grouped.past.sort((left, right) => byStart(right, left));
    return grouped;
  }, [filteredMeetings, getMeetingOwnership, now]);

  // With no tab asked for, open Requests when some wait for an answer, else Coming up.
  useEffect(() => {
    if (tabChosenRef.current || loading || !data) return;
    tabChosenRef.current = true;
    setTab(sections.requests.length > 0 ? "requests" : "upcoming");
  }, [data, loading, sections.requests.length]);
  const activeTab = tab || "upcoming";

  const openMeetingProject = (projectId) => {
    if (!projectId) return;
    navigate(`/project-manager/projects/${projectId}`);
  };

  const refreshAfterChange = useCallback(async () => {
    await Promise.all([silentRefreshMeetings(), silentRefreshAppointments()]).catch(() => null);
    // A cancelled or declined request frees its time in the availability list.
    setAvailabilityRefreshKey((key) => key + 1);
  }, [silentRefreshAppointments, silentRefreshMeetings]);

  // A 409 may carry { conflicts, suggestedSlots }. When it does not, ask the conflict check.
  const resolveConflict = useCallback(
    async (error, slot, excludeMeetingId) => {
      const parsed = readMeetingConflicts(error?.payload);
      const message = parsed.message || error?.message || "This time clashes with your schedule.";
      if (parsed.conflicts.length > 0 || parsed.suggestedSlots.length > 0) {
        return { ...parsed, message };
      }
      try {
        const check = await pmExtraApi.checkMeetingConflicts(authFetch, slot);
        const details = readMeetingConflicts(check);
        return {
          message,
          conflicts: details.conflicts.filter(
            (item) => !excludeMeetingId || String(item?.id || "") !== String(excludeMeetingId)
          ),
          suggestedSlots: details.suggestedSlots,
        };
      } catch {
        return { ...parsed, message };
      }
    },
    [authFetch]
  );

  const openScheduleDialog = () => {
    setProjectsRequested(true);
    setScheduleOpen(true);
  };

  const submitSchedule = useCallback(
    async (values, { force } = {}) => {
      const meetingLink = String(values.meetingLink || "").trim();
      const result = await pmExtraApi.scheduleMeeting(authFetch, {
        projectId: values.projectId,
        title: String(values.title || "").trim() || "Project sync",
        participantScope: values.participantScope,
        platform: values.platform,
        notes: String(values.notes || "").trim(),
        startsAt: values.startsAt,
        endsAt: values.endsAt,
        ...(meetingLink ? { meetingLink } : {}),
        ...(force ? { force: true } : {}),
      });
      toast.success(`Meeting scheduled for ${formatSlot(values)}.`, {
        description: describeNotified(result.notified),
      });
      await refreshAfterChange();
    },
    [authFetch, refreshAfterChange]
  );

  const rescheduleTargetId = rescheduleTarget?.id || "";
  const submitReschedule = useCallback(
    async (values, { force } = {}) => {
      if (!rescheduleTargetId) return;
      const result = await pmExtraApi.rescheduleMeeting(authFetch, rescheduleTargetId, {
        startsAt: values.startsAt,
        endsAt: values.endsAt,
        force: Boolean(force),
      });
      toast.success(`Meeting moved to ${formatSlot(values)}.`, {
        description: result.notified
          ? describeNotified(result.notified)
          : "If needed, tell the client and expert in Messages.",
      });
      await refreshAfterChange();
    },
    [authFetch, refreshAfterChange, rescheduleTargetId]
  );

  const confirmAction = useCallback(
    async (action, { meetingLink } = {}) => {
      const status =
        action.type === "approve" ? "APPROVED" : action.type === "reject" ? "REJECTED" : "CANCELLED";
      await pmExtraApi.setAppointmentStatus(authFetch, action.meeting.id, { status, meetingLink });
      toast.success(
        action.type === "approve"
          ? "Request approved."
          : action.type === "reject"
            ? "Request declined."
            : "Meeting cancelled."
      );
      await refreshAfterChange();
    },
    [authFetch, refreshAfterChange]
  );

  const selectedDayLabel = formatDayKey(toLocalDayKey(date));
  const hasFilters = Boolean(search.trim()) || projectFilter !== "ALL";
  const clearFilters = () => {
    setSearch("");
    setProjectFilter("ALL");
  };

  const renderMeeting = ({ meeting, isOwn, booker }, section) => {
    const status = upperText(meeting.status);
    const closed = isMeetingClosed(meeting);
    const notEnded = isMeetingNotEnded(meeting, now);
    const isRequest = section === "requests";
    const info = meetingStatusInfo(meeting, { isRequest: !isOwn, now });
    // Only a real http(s) link gets a Join button; a made-up one is hidden.
    const joinUrl =
      !isRequest && !closed && notEnded && isUsableMeetingLink(meeting.meetingLink) ? meeting.meetingLink : "";
    const canChange = isOwn && !closed && notEnded;
    const canAnswer = !isOwn && status === "PENDING" && notEnded;
    const bookerRole = upperText(booker?.role);
    const bookerRoleLabel = bookerRole === "CLIENT" ? "client" : bookerRole === "FREELANCER" ? "expert" : "";
    const names = (Array.isArray(meeting.participants) ? meeting.participants : [])
      .filter((participant) => upperText(participant?.role) !== "PM" && formatInitialsSafe(participant?.name))
      .map((participant) => participant.name);
    const audience = describeAudience(meeting.participantScope);
    const whoText = isOwn
      ? names.length
        ? `${audience}: ${names.join(" and ")}`
        : audience
      : `Asked by ${booker?.fullName || "a client or expert"}${bookerRoleLabel ? ` (${bookerRoleLabel})` : ""}`;
    const platformText =
      meeting.platformLabel || PLATFORM_LABELS[upperText(meeting.platform)] || meeting.platform || "Other";

    return (
      <MeetingListCard
        key={meeting.id}
        title={meeting.title || "Project meeting"}
        projectName={meeting.projectName || ""}
        statusLabel={info.label}
        statusTone={info.tone}
        timeText={formatSlot(meeting)}
        whoText={whoText}
        platformText={platformText}
        notes={meeting.notes || ""}
        joinUrl={joinUrl}
        muted={closed || !notEnded}
        onOpenProject={meeting.projectId ? () => openMeetingProject(meeting.projectId) : undefined}
        onMove={canChange ? () => setRescheduleTarget(meeting) : undefined}
        onCancel={canChange ? () => setPendingAction({ type: "cancel", meeting, booker }) : undefined}
        onApprove={canAnswer ? () => setPendingAction({ type: "approve", meeting, booker }) : undefined}
        onDecline={canAnswer ? () => setPendingAction({ type: "reject", meeting, booker }) : undefined}
      />
    );
  };

  const emptyStateFor = (section) => {
    if (hasFilters) {
      return <EmptyState text="No meetings match these filters." actionLabel="Clear filters" onAction={clearFilters} />;
    }
    if (section === "requests") {
      return (
        <EmptyState
          text={dayFilterOn ? `No requests for ${selectedDayLabel}.` : "No requests are waiting for you."}
          actionLabel="See coming up"
          onAction={() => setTab("upcoming")}
        />
      );
    }
    if (section === "past") {
      return (
        <EmptyState
          text={dayFilterOn ? `No past meetings on ${selectedDayLabel}.` : "No past meetings yet."}
          actionLabel={dayFilterOn ? "Show all dates" : "See coming up"}
          onAction={dayFilterOn ? () => setDayFilterOn(false) : () => setTab("upcoming")}
        />
      );
    }
    return (
      <EmptyState
        text={dayFilterOn ? `No meetings on ${selectedDayLabel}.` : "No meetings coming up."}
        actionLabel="Schedule one"
        onAction={openScheduleDialog}
      />
    );
  };

  return (
    <PmShell
      title="Meetings"
      subtitle="Your calls with clients and experts. Approve requests, move or cancel meetings."
      className="overflow-x-clip"
      actions={
        <>
          <Button className="h-10 rounded-xl px-4 text-sm font-semibold" onClick={openScheduleDialog}>
            <Plus className="size-4" aria-hidden="true" />
            Schedule meeting
          </Button>
          <Button
            variant="outline"
            className="h-10 rounded-xl px-4 text-sm font-semibold"
            onClick={() => navigate("/project-manager/availability")}
          >
            My availability
          </Button>
        </>
      }
    >
      <div className="grid min-w-0 gap-6 lg:grid-cols-[320px_minmax(0,1fr)]">
        {/* Calendar and filters */}
        <div className="min-w-0 space-y-4">
          <Card className="min-w-0 overflow-hidden rounded-2xl border-border bg-card p-4 shadow-xs">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-lg font-bold text-foreground">
                  {month.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}
                </h2>
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />
                  Dots mark days with meetings. Pick a day to see only that day.
                </p>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Previous month"
                  className="size-10 rounded-xl"
                  onClick={() => setMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1))}
                >
                  <ChevronLeft className="size-4" />
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Next month"
                  className="size-10 rounded-xl"
                  onClick={() => setMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1))}
                >
                  <ChevronRight className="size-4" />
                </Button>
              </div>
            </div>

            <Calendar
              mode="single"
              required
              selected={date}
              onSelect={(day) => {
                if (!day) return;
                setDate(day);
                setDayFilterOn(true);
              }}
              month={month}
              onMonthChange={setMonth}
              modifiers={{ hasMeeting: (day) => meetingDayKeys.has(toLocalDayKey(day)) }}
              modifiersClassNames={{ hasMeeting: MEETING_DAY_DOT_CLASS }}
              className="w-full min-w-0 bg-transparent p-0 [--cell-size:--spacing(10)]"
              classNames={{
                root: "w-full",
                months: "w-full",
                month: "flex w-full flex-col gap-2",
                month_caption: "hidden",
                nav: "hidden",
              }}
            />
          </Card>

          <div className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-xs">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search meetings or people"
                aria-label="Search meetings"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="h-10 rounded-lg border-border bg-background pl-9 text-sm"
              />
            </div>
            <div>
              <label htmlFor="pm-meetings-project-filter" className={FIELD_LABEL_CLASS}>
                Project
              </label>
              <select
                id="pm-meetings-project-filter"
                value={projectFilter}
                onChange={(event) => setProjectFilter(event.target.value)}
                className={FIELD_CLASS}
              >
                <option value="ALL">All projects</option>
                {projectOptions.map((option) => (
                  <option key={option.id || option.name} value={option.id}>
                    {option.name} ({option.count})
                  </option>
                ))}
              </select>
            </div>
            <Button
              type="button"
              variant="ghost"
              className="h-10 w-full rounded-lg text-sm font-semibold text-muted-foreground"
              onClick={() => navigate("/project-manager/projects")}
            >
              Open projects
            </Button>
          </div>
        </div>

        {/* The meetings */}
        <div className="min-w-0 space-y-4">
          <Tabs
            value={activeTab}
            onValueChange={(next) => {
              tabChosenRef.current = true;
              setTab(next);
            }}
            className="gap-4"
          >
            <TabsList className="grid h-auto w-full grid-cols-3 gap-1 rounded-2xl border border-border bg-muted/50 p-1">
              {TABS.map((entry) => {
                const count = sections[entry.value].length;
                return (
                  <TabsTrigger
                    key={entry.value}
                    value={entry.value}
                    className="h-auto min-h-11 w-full whitespace-normal rounded-xl px-2 py-1.5 text-xs font-semibold leading-tight text-muted-foreground data-[state=active]:text-foreground sm:text-sm"
                  >
                    <span className="sm:hidden">{entry.short}</span>
                    <span className="hidden sm:inline">{entry.label}</span>
                    <span
                      className={cn(
                        "ml-1 inline-flex min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-bold",
                        entry.value === "requests" && count > 0
                          ? "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200"
                          : "bg-background text-muted-foreground"
                      )}
                    >
                      {loading && !data ? "–" : count}
                    </span>
                  </TabsTrigger>
                );
              })}
            </TabsList>

            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <p className="text-sm text-muted-foreground">
                {dayFilterOn ? (
                  <>
                    Showing <span className="font-semibold text-foreground">{selectedDayLabel}</span> only.
                  </>
                ) : (
                  "Showing all dates. Times are in India time (IST)."
                )}
              </p>
              {dayFilterOn ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setDayFilterOn(false)}
                  className="h-10 rounded-lg text-sm font-semibold"
                >
                  <X className="size-4" aria-hidden="true" />
                  Show all dates
                </Button>
              ) : null}
            </div>

            {TABS.map((entry) => (
              <TabsContent key={entry.value} value={entry.value} className="space-y-3">
                {meetingsError && !data ? (
                  <div className="rounded-2xl border border-rose-200 bg-rose-50/60 p-5 text-center dark:border-rose-500/30 dark:bg-rose-500/10">
                    <p className="text-sm font-semibold text-rose-700 dark:text-rose-300">Could not load your meetings.</p>
                    <p className="mt-1 text-xs text-muted-foreground">{meetingsError?.message || "Please try again."}</p>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => refreshMeetings().catch(() => null)}
                      className="mt-3 h-10 rounded-lg text-sm font-semibold"
                    >
                      Try again
                    </Button>
                  </div>
                ) : loading && !data ? (
                  Array.from({ length: 2 }).map((_, index) => (
                    <div key={index} className="h-36 w-full animate-pulse rounded-2xl border border-border bg-muted/40" />
                  ))
                ) : sections[entry.value].length > 0 ? (
                  <>
                    {entry.value === "requests" ? (
                      <p className="px-1 text-xs text-muted-foreground">
                        A client or expert asked for these calls. Approve or decline each one.
                      </p>
                    ) : null}
                    {sections[entry.value].map((row) => renderMeeting(row, entry.value))}
                  </>
                ) : (
                  emptyStateFor(entry.value)
                )}
              </TabsContent>
            ))}
          </Tabs>
        </div>
      </div>

      <AvailabilitySlotManager selectedDate={date} refreshKey={availabilityRefreshKey} />

      <MeetingFormDialog
        mode="create"
        open={scheduleOpen}
        onOpenChange={setScheduleOpen}
        defaultDayKey={dayFilterOn ? toLocalDayKey(date) : ""}
        defaultProjectId={projectFilter !== "ALL" ? projectFilter : ""}
        projectOptions={scheduleProjectOptions}
        projectsLoading={projectsResource.loading}
        onSubmit={submitSchedule}
        resolveConflict={resolveConflict}
      />
      <MeetingFormDialog
        mode="reschedule"
        open={Boolean(rescheduleTarget)}
        meeting={rescheduleTarget}
        onOpenChange={(next) => {
          if (!next) setRescheduleTarget(null);
        }}
        onSubmit={submitReschedule}
        resolveConflict={resolveConflict}
      />
      <ActionConfirmDialog
        action={pendingAction}
        onClose={() => setPendingAction(null)}
        onConfirm={confirmAction}
      />
    </PmShell>
  );
};

export default CalendarPage;
