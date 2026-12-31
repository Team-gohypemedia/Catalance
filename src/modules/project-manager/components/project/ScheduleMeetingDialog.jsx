// Schedule a meeting on this project (moved from ProjectDetailsPage, same logic): checks the PM's
// calendar first (POST /pm/meetings/conflicts), shows clashes and free slots, and "Schedule anyway"
// sends force: true. A 409 from POST /pm/meetings shows the same clash box.
import { useState } from "react";
import PropTypes from "prop-types";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import { toast } from "sonner";
import { useAuth } from "@/shared/context/AuthContext";
import { pmApi } from "@/modules/project-manager/services/pm-api";
import { formatDateTimeIST, formatTimeIST } from "@/modules/project-manager/lib/pm-plain";
import { isHttpUrl } from "@/shared/lib/pm-workspace";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const toLocalDateTimeInputValue = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  const pad = (part) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const buildMeetingFormDefaults = () => {
  const now = new Date();
  const startsAt = new Date(now);
  startsAt.setSeconds(0, 0);
  startsAt.setMinutes(0);
  startsAt.setHours(startsAt.getHours() + 1);

  const endsAt = new Date(startsAt);
  endsAt.setHours(endsAt.getHours() + 1);

  return {
    title: "Project Sync",
    participantScope: "BOTH",
    platform: "GOOGLE_MEET",
    meetingLink: "",
    notes: "",
    startsAt: toLocalDateTimeInputValue(startsAt),
    endsAt: toLocalDateTimeInputValue(endsAt),
  };
};

// The meetings API stores ZOOM, GOOGLE_MEET or INTERNAL; a phone call and "other" go in as INTERNAL.
const MEETING_PLATFORMS = [
  { value: "GOOGLE_MEET", label: "Google Meet", apiPlatform: "GOOGLE_MEET", linkRequired: true, placeholder: "https://meet.google.com/abc-defg-hij", hint: "Create the meeting in Google Meet and paste its link here." },
  { value: "ZOOM", label: "Zoom", apiPlatform: "ZOOM", linkRequired: true, placeholder: "https://zoom.us/j/123456789", hint: "Create the meeting in Zoom and paste its link here." },
  { value: "PHONE", label: "Phone call", apiPlatform: "INTERNAL", linkRequired: false, placeholder: "Optional link", hint: "Add a link only if you have one, for example a calendar invite." },
  { value: "OTHER", label: "Other", apiPlatform: "INTERNAL", linkRequired: true, placeholder: "https://...", hint: "Create the meeting in the app you use and paste its link here." },
];

const findMeetingPlatform = (value) =>
  MEETING_PLATFORMS.find((item) => item.value === value) || MEETING_PLATFORMS[0];

const joinWithAnd = (items) => {
  if (items.length <= 1) return items[0] || "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
};

const formatSlot = (slot) => {
  const start = formatDateTimeIST(slot?.startsAt);
  if (!start) return "";
  const end = formatTimeIST(slot?.endsAt);
  return end && new Date(slot.endsAt) > new Date(slot.startsAt) ? `${start} to ${end}` : start;
};

const describeConflict = (item) => {
  const title = item?.title || (item?.type === "DISPUTE" ? "Dispute session" : "Meeting");
  const projectName = item?.projectName || item?.project?.title || "";
  const pad = (hour) => `${String(hour).padStart(2, "0")}:00`;
  let when = "";
  if (item?.startsAt) {
    when = formatSlot(item);
  } else if (item?.meetingDate) {
    when = formatDateTimeIST(item.meetingDate);
  } else if (Number.isFinite(Number(item?.startHour)) && item?.startHour !== null) {
    when = `${pad(Number(item.startHour))} - ${pad(Number(item.endHour ?? Number(item.startHour) + 1))}`;
  }
  return [title, projectName ? `(${projectName})` : "", when ? `at ${when}` : ""].filter(Boolean).join(" ");
};

// What the toast says after a meeting is made: only what the server reports as done.
const describeMeetingNotice = (notified) => {
  if (!notified || typeof notified !== "object") return { title: "Meeting scheduled" };
  const who = (client, expert) =>
    joinWithAnd([client ? "the client" : "", expert ? "the expert" : ""].filter(Boolean));
  const email = notified.email && typeof notified.email === "object" ? notified.email : {};
  const lines = [];
  const emailTo = who(Boolean(email.client), Boolean(email.freelancer));
  if (emailTo) lines.push(`Email sent to ${emailTo}.`);
  const appTo = who(Boolean(notified.client), Boolean(notified.freelancer));
  if (appTo) lines.push(`App notification sent to ${appTo}.`);
  if (notified.chatMessage) lines.push("Posted in the project chat.");
  if (lines.length === 0) lines.push("No one was notified. Please let them know yourself.");
  return { title: "Meeting scheduled", description: lines.join(" ") };
};

export function ScheduleMeetingDialog({ open, onOpenChange, projectId, expertId = "", onScheduled }) {
  const { authFetch } = useAuth();
  const [meetingSubmitting, setMeetingSubmitting] = useState(false);
  const [meetingForm, setMeetingForm] = useState(() => buildMeetingFormDefaults());
  const [meetingConflict, setMeetingConflict] = useState(null);
  const [meetingError, setMeetingError] = useState("");

  const updateMeetingForm = (patch) => {
    setMeetingForm((prev) => ({ ...prev, ...patch }));
    setMeetingError("");
    if ("startsAt" in patch || "endsAt" in patch) {
      setMeetingConflict(null);
    }
  };

  const handleMeetingDialogOpenChange = (next) => {
    if (meetingSubmitting) return;
    onOpenChange(next);
    if (!next) {
      setMeetingConflict(null);
      setMeetingError("");
    }
  };

  const handleScheduleMeeting = async ({ force = false } = {}) => {
    if (meetingSubmitting) return;
    setMeetingError("");

    const startsAt = new Date(meetingForm.startsAt);
    const endsAt = new Date(meetingForm.endsAt);
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
      setMeetingError("Choose a valid start and end time. The end must be after the start.");
      return;
    }

    const scope = meetingForm.participantScope || "BOTH";
    if ((scope === "FREELANCER" || scope === "BOTH") && !expertId) {
      setMeetingError("No expert is hired on this project yet. Choose You + the client.");
      return;
    }

    const platform = findMeetingPlatform(meetingForm.platform);
    const meetingLink = String(meetingForm.meetingLink || "").trim();
    if (meetingLink && !isHttpUrl(meetingLink)) {
      setMeetingError("The meeting link must start with http:// or https://.");
      return;
    }
    if (!meetingLink && platform.linkRequired) {
      setMeetingError(
        platform.value === "OTHER" ? "Paste the meeting link." : `Paste the ${platform.label} link.`
      );
      return;
    }

    setMeetingSubmitting(true);
    try {
      const startsAtIso = startsAt.toISOString();
      const endsAtIso = endsAt.toISOString();

      if (!force) {
        const check = await pmApi.detectMeetingConflicts(authFetch, {
          startsAt: startsAtIso,
          endsAt: endsAtIso,
        });
        if (check?.hasConflict) {
          setMeetingConflict({
            conflicts: Array.isArray(check.conflicts) ? check.conflicts : [],
            suggestedSlots: Array.isArray(check.suggestedSlots) ? check.suggestedSlots : [],
          });
          return;
        }
      }

      const meeting = await pmApi.createMeeting(authFetch, {
        projectId,
        title: String(meetingForm.title || "").trim() || "Project Sync",
        participantScope: scope,
        platform: platform.apiPlatform,
        platformLabel: platform.label,
        meetingLink: meetingLink || undefined,
        notes: meetingForm.notes,
        startsAt: startsAtIso,
        endsAt: endsAtIso,
        ...(force ? { force: true } : {}),
      });

      const notice = describeMeetingNotice(meeting?.notified);
      toast.success(notice.title, notice.description ? { description: notice.description } : undefined);

      onOpenChange(false);
      setMeetingConflict(null);
      setMeetingForm(buildMeetingFormDefaults());
      onScheduled?.(meeting);
    } catch (err) {
      if (err?.status === 409) {
        const payload = err.payload || {};
        setMeetingConflict({
          conflicts: Array.isArray(payload.conflicts) ? payload.conflicts : [],
          suggestedSlots: Array.isArray(payload.suggestedSlots) ? payload.suggestedSlots : [],
          message: payload.error || payload.message || "",
        });
        return;
      }
      const message = err?.message || "The meeting could not be scheduled.";
      setMeetingError(message);
      toast.error(message);
    } finally {
      setMeetingSubmitting(false);
    }
  };

  const platformInfo = findMeetingPlatform(meetingForm.platform);
  const freeSlots = meetingConflict ? meetingConflict.suggestedSlots.filter((slot) => formatSlot(slot)) : [];

  return (
    <Dialog open={open} onOpenChange={handleMeetingDialogOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto rounded-2xl p-0">
        <DialogHeader className="border-b border-border/70 p-6 pb-4">
          <DialogTitle>Schedule meeting</DialogTitle>
          <DialogDescription>
            You are always included. Choose who else joins, the app and the meeting link. Times are your computer&apos;s time.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 p-6">
          <div className="space-y-1.5">
            <Label htmlFor="pm-meeting-title">Meeting title</Label>
            <Input
              id="pm-meeting-title"
              value={meetingForm.title}
              onChange={(e) => updateMeetingForm({ title: e.target.value })}
              placeholder="Project Sync"
              className="h-10"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="pm-meeting-who">Who joins</Label>
              <select
                id="pm-meeting-who"
                value={meetingForm.participantScope}
                onChange={(e) => updateMeetingForm({ participantScope: e.target.value })}
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
              >
                <option value="CLIENT">You + the client</option>
                <option value="FREELANCER">You + the expert</option>
                <option value="BOTH">You + the client + the expert</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pm-meeting-platform">App</Label>
              <select
                id="pm-meeting-platform"
                value={meetingForm.platform}
                onChange={(e) => updateMeetingForm({ platform: e.target.value })}
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
              >
                {MEETING_PLATFORMS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="pm-meeting-link">
              Meeting link
              {meetingForm.platform === "PHONE" ? <span className="font-normal text-muted-foreground">(optional)</span> : null}
            </Label>
            <Input
              id="pm-meeting-link"
              type="url"
              inputMode="url"
              value={meetingForm.meetingLink}
              onChange={(e) => updateMeetingForm({ meetingLink: e.target.value })}
              placeholder={platformInfo.placeholder}
              className="h-10"
              aria-describedby="pm-meeting-link-hint"
            />
            <p id="pm-meeting-link-hint" className="text-xs text-muted-foreground">
              {platformInfo.hint}
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="pm-meeting-start">Starts</Label>
              <Input
                id="pm-meeting-start"
                type="datetime-local"
                value={meetingForm.startsAt}
                onChange={(e) => updateMeetingForm({ startsAt: e.target.value })}
                className="h-10"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pm-meeting-end">Ends</Label>
              <Input
                id="pm-meeting-end"
                type="datetime-local"
                value={meetingForm.endsAt}
                onChange={(e) => updateMeetingForm({ endsAt: e.target.value })}
                className="h-10"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="pm-meeting-notes">Notes</Label>
            <Textarea
              id="pm-meeting-notes"
              value={meetingForm.notes}
              onChange={(e) => updateMeetingForm({ notes: e.target.value })}
              rows={3}
              placeholder="Agenda or instructions..."
            />
          </div>

          {meetingConflict ? (
            <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-500/30 dark:bg-amber-500/10" role="alert">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold text-foreground">This time clashes with your schedule</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {meetingConflict.message || "Pick a free slot below, or schedule anyway."}
                  </p>
                </div>
              </div>
              {meetingConflict.conflicts.length > 0 ? (
                <ul className="list-disc space-y-1 pl-6 text-xs text-foreground">
                  {meetingConflict.conflicts.slice(0, 5).map((item, index) => (
                    <li key={item?.id || index}>{describeConflict(item)}</li>
                  ))}
                </ul>
              ) : null}
              {freeSlots.length > 0 ? (
                <div>
                  <p className="mb-1.5 text-xs font-medium text-muted-foreground">Free slots</p>
                  <div className="flex flex-wrap gap-2">
                    {freeSlots.slice(0, 5).map((slot) => (
                      <Button
                        key={`${slot.startsAt}-${slot.endsAt}`}
                        type="button"
                        variant="outline"
                        size="sm"
                        className="rounded-full text-xs"
                        disabled={meetingSubmitting}
                        onClick={() =>
                          updateMeetingForm({
                            startsAt: toLocalDateTimeInputValue(slot.startsAt),
                            endsAt: toLocalDateTimeInputValue(slot.endsAt || slot.startsAt),
                          })
                        }
                      >
                        {formatSlot(slot)}
                      </Button>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">No free slot was found on that day.</p>
              )}
            </div>
          ) : null}

          {meetingError ? (
            <p className="rounded-xl border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
              {meetingError}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              className="rounded-full"
              disabled={meetingSubmitting}
              onClick={() => handleMeetingDialogOpenChange(false)}
            >
              Cancel
            </Button>
            {meetingConflict ? (
              <Button
                type="button"
                variant="outline"
                className="rounded-full"
                disabled={meetingSubmitting}
                onClick={() => handleScheduleMeeting({ force: true })}
              >
                Schedule anyway
              </Button>
            ) : null}
            <Button
              type="button"
              className="rounded-full"
              disabled={meetingSubmitting}
              onClick={() => handleScheduleMeeting()}
            >
              {meetingSubmitting ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
              {meetingSubmitting ? "Scheduling..." : meetingConflict ? "Check again" : "Schedule meeting"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

ScheduleMeetingDialog.propTypes = {
  open: PropTypes.bool.isRequired,
  onOpenChange: PropTypes.func.isRequired,
  projectId: PropTypes.string.isRequired,
  expertId: PropTypes.string,
  onScheduled: PropTypes.func,
};

export default ScheduleMeetingDialog;
