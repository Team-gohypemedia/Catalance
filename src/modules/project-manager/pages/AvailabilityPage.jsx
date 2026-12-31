import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import ChevronLeft from "lucide-react/dist/esm/icons/chevron-left";
import ChevronRight from "lucide-react/dist/esm/icons/chevron-right";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import Plus from "lucide-react/dist/esm/icons/plus";
import X from "lucide-react/dist/esm/icons/x";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/shared/context/AuthContext";
import { cn } from "@/shared/lib/utils";
import { PmShell } from "@/modules/project-manager/components/PmShell";
import { pmApi } from "@/modules/project-manager/services/pm-api";
import {
  STATUS_DOT_CLASS,
  formatClock,
  formatDayKey,
  formatHourRange,
  groupSlotsByDay,
  hoursBetween,
  nextAvailabilityHours,
  toSlotDayKey,
} from "@/modules/project-manager/lib/pm-files-display";

const FROM_HOURS = Array.from({ length: 24 }, (_, index) => index);

// Quick picks fill From and To. They match the old presets: 9 AM to 1 PM, 1 PM to 7 PM, 9 AM to 7 PM.
const QUICK_PICKS = [
  { label: "Morning", from: 9, to: 13 },
  { label: "Afternoon", from: 13, to: 19 },
  { label: "Full day", from: 9, to: 19 },
];

const FIELD_CLASS =
  "h-10 w-full rounded-lg border border-border bg-background px-2.5 text-sm font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary disabled:opacity-60";
const LABEL_CLASS = "mb-1 block text-xs font-semibold text-muted-foreground";

const monthStartOf = (dayKey) => {
  const [year, month] = String(dayKey).split("-").map(Number);
  return new Date(year, month - 1, 1);
};

// The month around a day, as GET /appointments/availability takes it.
const getMonthRange = (monthStart) => {
  const start = new Date(monthStart.getFullYear(), monthStart.getMonth(), 1);
  const end = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0);
  return { startDate: toSlotDayKey(start), endDate: toSlotDayKey(end) };
};

const monthLabel = (monthStart) =>
  monthStart.toLocaleDateString("en-IN", { month: "long", year: "numeric" });

const AvailabilityPage = () => {
  const navigate = useNavigate();
  const { authFetch, user } = useAuth();
  const todayKey = toSlotDayKey(new Date());
  const [dayKey, setDayKey] = useState(todayKey);
  const [fromHour, setFromHour] = useState(10);
  const [toHour, setToHour] = useState(13);
  const [viewMonth, setViewMonth] = useState(() => monthStartOf(todayKey));
  const [monthSlots, setMonthSlots] = useState([]);
  const [loadState, setLoadState] = useState("loading");
  const [busy, setBusy] = useState("");
  const [reloadSeed, setReloadSeed] = useState(0);

  const monthRange = useMemo(() => getMonthRange(viewMonth), [viewMonth]);

  const fetchMonth = useCallback(
    async (range) => {
      const data = await pmApi.getManagerAvailability(authFetch, user.id, {
        startDate: range.startDate,
        endDate: range.endDate,
      });
      return Array.isArray(data) ? data : [];
    },
    [authFetch, user?.id]
  );

  useEffect(() => {
    if (!authFetch || !user?.id) {
      setMonthSlots([]);
      setLoadState("ready");
      return undefined;
    }
    let active = true;
    setLoadState("loading");
    fetchMonth(monthRange)
      .then((rows) => {
        if (!active) return;
        setMonthSlots(rows);
        setLoadState("ready");
      })
      .catch((error) => {
        if (!active) return;
        console.error("Failed to load manager availability:", error);
        setMonthSlots([]);
        setLoadState("error");
      });
    return () => {
      active = false;
    };
  }, [authFetch, fetchMonth, monthRange, reloadSeed, user?.id]);

  const days = useMemo(() => groupSlotsByDay(monthSlots), [monthSlots]);
  const summary = useMemo(
    () =>
      days.reduce(
        (total, day) => ({
          days: total.days + 1,
          open: total.open + day.openHours,
          booked: total.booked + day.bookedHours,
        }),
        { days: 0, open: 0, booked: 0 }
      ),
    [days]
  );

  const toHours = Array.from({ length: 24 - fromHour }, (_, index) => fromHour + 1 + index);
  const shortDayLabel = formatDayKey(dayKey, { year: false }) || "this day";
  const formReady = Boolean(dayKey) && dayKey >= todayKey && toHour > fromHour;

  const pickDay = (nextKey) => {
    if (!nextKey) return;
    setDayKey(nextKey);
    // The list follows the day you pick.
    const nextMonth = monthStartOf(nextKey);
    if (Number.isFinite(nextMonth.getTime())) {
      setViewMonth((current) =>
        current.getFullYear() === nextMonth.getFullYear() && current.getMonth() === nextMonth.getMonth()
          ? current
          : nextMonth
      );
    }
  };

  // POST /appointments/availability replaces every open hour of a day, so read the day again
  // first and send all hours that should stay.
  const saveDay = async (targetKey, change, successText) => {
    const freshDay = (await fetchMonth(getMonthRange(monthStartOf(targetKey)))).filter(
      (slot) => toSlotDayKey(slot?.date) === targetKey
    );
    const hours = nextAvailabilityHours(freshDay, change);
    await pmApi.setManagerAvailability(authFetch, {
      date: targetKey,
      slots: hours.map((startHour) => ({
        startHour,
        endHour: Math.min(startHour + 1, 24),
        isEnabled: true,
      })),
    });
    toast.success(successText);
    setReloadSeed((seed) => seed + 1);
  };

  const addTime = async (event) => {
    event.preventDefault();
    if (busy || !authFetch || !user?.id) return;
    const hours = hoursBetween(fromHour, toHour);
    if (!dayKey || hours.length === 0) {
      toast.error("Pick a day, a start time and a later end time.");
      return;
    }
    if (dayKey < todayKey) {
      toast.error("Pick today or a later day.");
      return;
    }
    setBusy("add");
    try {
      await saveDay(dayKey, { add: hours }, `Added ${formatHourRange(fromHour, toHour)} on ${shortDayLabel}.`);
    } catch (error) {
      console.error("Failed to save availability:", error);
      toast.error(error?.message || "Could not save your time. Please try again.");
    } finally {
      setBusy("");
    }
  };

  const removeHours = async (targetKey, hours, text) => {
    if (busy || !authFetch || !user?.id) return;
    setBusy(`remove-${targetKey}-${hours[0]}`);
    try {
      await saveDay(targetKey, { remove: hours }, text);
    } catch (error) {
      console.error("Failed to save availability:", error);
      toast.error(error?.message || "Could not remove this time. Please try again.");
    } finally {
      setBusy("");
    }
  };

  const focusDayInput = () => document.getElementById("pm-availability-day")?.focus();

  return (
    <PmShell
      title="My availability"
      subtitle="Times when clients and experts can book a call with you."
      actions={
        <Button
          variant="outline"
          className="h-10 rounded-xl px-4 text-sm font-semibold"
          onClick={() => navigate("/project-manager/appointments")}
        >
          Open meetings
        </Button>
      }
    >
      <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        <Card className="h-fit min-w-0 rounded-2xl border-border bg-card p-4 shadow-xs sm:p-5">
          <form onSubmit={addTime}>
            <h2 className="text-lg font-bold text-foreground">Add a free time</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Pick a day and the hours you are free. Each call takes one hour.
            </p>

            <div className="mt-4 space-y-3">
              <div>
                <label htmlFor="pm-availability-day" className={LABEL_CLASS}>
                  Day
                </label>
                <Input
                  id="pm-availability-day"
                  type="date"
                  min={todayKey}
                  value={dayKey}
                  onChange={(event) => pickDay(event.target.value)}
                  className="h-10 rounded-lg border-border bg-background text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="pm-availability-from" className={LABEL_CLASS}>
                    From (IST)
                  </label>
                  <select
                    id="pm-availability-from"
                    value={fromHour}
                    onChange={(event) => {
                      const next = Number(event.target.value);
                      setFromHour(next);
                      if (toHour <= next) setToHour(next + 1);
                    }}
                    className={FIELD_CLASS}
                  >
                    {FROM_HOURS.map((hour) => (
                      <option key={hour} value={hour}>
                        {formatClock(hour)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="pm-availability-to" className={LABEL_CLASS}>
                    To (IST)
                  </label>
                  <select
                    id="pm-availability-to"
                    value={toHour}
                    onChange={(event) => setToHour(Number(event.target.value))}
                    className={FIELD_CLASS}
                  >
                    {toHours.map((hour) => (
                      <option key={hour} value={hour}>
                        {hour === 24 ? "Midnight" : formatClock(hour)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <p className={LABEL_CLASS}>Quick picks</p>
                <div className="flex flex-wrap gap-2">
                  {QUICK_PICKS.map((pick) => {
                    const active = pick.from === fromHour && pick.to === toHour;
                    return (
                      <Button
                        key={pick.label}
                        type="button"
                        variant="outline"
                        aria-pressed={active}
                        onClick={() => {
                          setFromHour(pick.from);
                          setToHour(pick.to);
                        }}
                        className={cn(
                          "h-10 rounded-lg px-3 text-sm font-semibold",
                          active && "border-primary bg-primary/10 text-primary hover:bg-primary/15"
                        )}
                      >
                        {pick.label}
                        <span className="text-xs font-medium text-muted-foreground">
                          {formatClock(pick.from).replace(":00", "")} to {formatClock(pick.to).replace(":00", "")}
                        </span>
                      </Button>
                    );
                  })}
                </div>
              </div>

              <p className="rounded-lg bg-muted/50 p-3 text-sm text-foreground" aria-live="polite">
                {formReady
                  ? `Clients and experts can book ${shortDayLabel}, ${formatHourRange(fromHour, toHour)}.`
                  : "Pick today or a later day."}
              </p>
              <p className="text-xs text-muted-foreground">
                Times you add join the times you already have. Booked hours never change here.
              </p>

              <Button
                type="submit"
                className="h-10 w-full rounded-lg text-sm font-semibold"
                disabled={Boolean(busy) || !formReady}
              >
                {busy === "add" ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Plus className="size-4" aria-hidden="true" />
                )}
                Add time
              </Button>
            </div>
          </form>
        </Card>

        <Card className="min-w-0 rounded-2xl border-border bg-card p-4 shadow-xs sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-foreground">Your free times in {monthLabel(viewMonth)}</h2>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {loadState === "ready"
                  ? summary.days > 0
                    ? `${summary.days} ${summary.days === 1 ? "day" : "days"}, ${summary.open} open ${
                        summary.open === 1 ? "hour" : "hours"
                      }, ${summary.booked} booked.`
                    : "Nothing saved for this month."
                  : "All times are in India time (IST)."}
              </p>
            </div>
            <div className="flex shrink-0 gap-1">
              <Button
                variant="outline"
                size="icon"
                aria-label="Previous month"
                className="size-10 rounded-xl"
                onClick={() => setViewMonth((current) => new Date(current.getFullYear(), current.getMonth() - 1, 1))}
              >
                <ChevronLeft className="size-4" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                aria-label="Next month"
                className="size-10 rounded-xl"
                onClick={() => setViewMonth((current) => new Date(current.getFullYear(), current.getMonth() + 1, 1))}
              >
                <ChevronRight className="size-4" />
              </Button>
            </div>
          </div>

          <div className="mt-4">
            {loadState === "loading" ? (
              <div className="space-y-2">
                {Array.from({ length: 3 }).map((_, index) => (
                  <div key={index} className="h-16 animate-pulse rounded-xl border border-border bg-muted/40" />
                ))}
              </div>
            ) : loadState === "error" ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-4 text-center dark:border-rose-500/30 dark:bg-rose-500/10">
                <p className="text-sm font-semibold text-rose-700 dark:text-rose-300">Could not load your times.</p>
                <Button
                  type="button"
                  variant="outline"
                  className="mt-2 h-10 rounded-lg text-sm font-semibold"
                  onClick={() => setReloadSeed((seed) => seed + 1)}
                >
                  Try again
                </Button>
              </div>
            ) : days.length > 0 ? (
              <ul className="space-y-3">
                {days.map((day) => {
                  const past = day.dayKey < todayKey;
                  const dayText = formatDayKey(day.dayKey, { year: false });
                  const openRanges = day.ranges.filter((range) => !range.booked);
                  const openHours = openRanges.flatMap((range) => range.hours);
                  return (
                    <li
                      key={day.dayKey}
                      className={cn("rounded-xl border border-border bg-background p-3", past && "opacity-70")}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-bold text-foreground">
                          {dayText}
                          {past ? <span className="ml-2 text-xs font-medium text-muted-foreground">Passed</span> : null}
                        </p>
                        {!past && openRanges.length > 1 ? (
                          <Button
                            type="button"
                            variant="ghost"
                            className="h-10 rounded-lg px-3 text-sm font-semibold text-muted-foreground"
                            disabled={Boolean(busy)}
                            onClick={() =>
                              removeHours(day.dayKey, openHours, `Removed all open times on ${dayText}.`)
                            }
                          >
                            Remove all open times
                          </Button>
                        ) : null}
                      </div>
                      <ul className="mt-2 flex flex-wrap gap-2">
                        {day.ranges.map((range) => {
                          const text = formatHourRange(range.startHour, range.endHour);
                          const removing = busy === `remove-${day.dayKey}-${range.hours[0]}`;
                          return (
                            <li
                              key={`${range.startHour}-${range.booked}`}
                              className="flex min-h-10 items-center gap-2 rounded-full border border-border bg-card py-1 pl-3 pr-1 text-sm"
                            >
                              <span
                                className={cn(
                                  "size-2 shrink-0 rounded-full",
                                  range.booked ? STATUS_DOT_CLASS.blue : STATUS_DOT_CLASS.green
                                )}
                                aria-hidden="true"
                              />
                              <span className="font-medium text-foreground">{text}</span>
                              <span className="text-xs text-muted-foreground">{range.booked ? "Booked" : "Open"}</span>
                              {!range.booked && !past ? (
                                <button
                                  type="button"
                                  onClick={() => removeHours(day.dayKey, range.hours, `Removed ${text} on ${dayText}.`)}
                                  disabled={Boolean(busy)}
                                  aria-label={`Remove ${text} on ${dayText}`}
                                  className="relative flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors after:absolute after:-inset-1 hover:bg-rose-50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                                >
                                  {removing ? (
                                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                                  ) : (
                                    <X className="size-4" aria-hidden="true" />
                                  )}
                                </button>
                              ) : (
                                <span className="w-2" aria-hidden="true" />
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="rounded-xl border border-dashed border-border p-6 text-center">
                <p className="text-sm font-semibold text-foreground">
                  No free times in {monthLabel(viewMonth)} yet. Clients and experts cannot book you until you add some.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  className="mt-3 h-10 rounded-lg text-sm font-semibold"
                  onClick={focusDayInput}
                >
                  Add a time
                </Button>
              </div>
            )}
          </div>
          <p className="mt-4 text-xs text-muted-foreground">
            Booked hours stay until the call is cancelled or declined on the Meetings page.
          </p>
        </Card>
      </div>
    </PmShell>
  );
};

export default AvailabilityPage;
