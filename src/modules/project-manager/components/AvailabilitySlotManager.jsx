import { useCallback, useEffect, useMemo, useState } from "react";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import Plus from "lucide-react/dist/esm/icons/plus";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/shared/context/AuthContext";
import { cn } from "@/shared/lib/utils";
import { pmApi } from "@/modules/project-manager/services/pm-api";
import {
  STATUS_DOT_CLASS,
  formatClock,
  formatDayKey,
  formatHourRange,
  groupHourRanges,
  hoursBetween,
  nextAvailabilityHours,
  toSlotDayKey,
} from "@/modules/project-manager/lib/pm-files-display";

const FROM_HOURS = Array.from({ length: 24 }, (_, index) => index);
const FIELD_CLASS =
  "h-10 w-full rounded-lg border border-border bg-background px-2.5 text-sm font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary disabled:opacity-60";
const LABEL_CLASS = "mb-1 block text-xs font-semibold text-muted-foreground";

// The month around a day, as GET /appointments/availability takes it.
const getMonthRange = (dayKey) => {
  const [year, month] = String(dayKey).split("-").map(Number);
  const start = new Date(year, month - 1, 1);
  const end = new Date(year, month, 0);
  return { startDate: toSlotDayKey(start), endDate: toSlotDayKey(end) };
};

// The free times of one day, shown under the Meetings page.
// selectedDate: the day picked on the Meetings calendar. refreshKey: bump it to load the times
// again (the Meetings page does so after a cancel or a decline frees a time).
export const AvailabilitySlotManager = ({ selectedDate = new Date(), refreshKey = 0 }) => {
  const { authFetch, user } = useAuth();
  const selectedKey = toSlotDayKey(selectedDate);
  const todayKey = toSlotDayKey(new Date());
  const [dayKey, setDayKey] = useState(selectedKey);
  const [fromHour, setFromHour] = useState(10);
  const [toHour, setToHour] = useState(13);
  const [monthSlots, setMonthSlots] = useState([]);
  const [loadState, setLoadState] = useState("loading");
  const [busy, setBusy] = useState("");
  const [reloadSeed, setReloadSeed] = useState(0);

  // A new day on the calendar shows that day here.
  useEffect(() => {
    if (selectedKey) setDayKey(selectedKey);
  }, [selectedKey]);

  const monthRange = useMemo(() => (dayKey ? getMonthRange(dayKey) : null), [dayKey]);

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
    if (!authFetch || !user?.id || !monthRange) {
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
      .catch(() => {
        if (!active) return;
        setMonthSlots([]);
        setLoadState("error");
      });
    return () => {
      active = false;
    };
  }, [authFetch, fetchMonth, monthRange, refreshKey, reloadSeed, user?.id]);

  const daySlots = useMemo(
    () => monthSlots.filter((slot) => toSlotDayKey(slot?.date) === dayKey),
    [dayKey, monthSlots]
  );
  const ranges = useMemo(() => groupHourRanges(daySlots), [daySlots]);
  const isPast = Boolean(dayKey) && dayKey < todayKey;
  const dayLabel = formatDayKey(dayKey) || "this day";
  const shortDayLabel = formatDayKey(dayKey, { year: false }) || "this day";
  // From the hour after "From" up to midnight (24).
  const toHours = Array.from({ length: 24 - fromHour }, (_, index) => fromHour + 1 + index);

  // POST /appointments/availability replaces every open hour of the day, so read the day again
  // first and send all hours that should stay.
  const saveDay = async (change, successText) => {
    if (!authFetch || !user?.id || !dayKey) return false;
    const freshDay = (await fetchMonth(getMonthRange(dayKey))).filter(
      (slot) => toSlotDayKey(slot?.date) === dayKey
    );
    const hours = nextAvailabilityHours(freshDay, change);
    await pmApi.setManagerAvailability(authFetch, {
      date: dayKey,
      slots: hours.map((startHour) => ({ startHour, endHour: startHour + 1 })),
    });
    toast.success(successText);
    setReloadSeed((seed) => seed + 1);
    return true;
  };

  const addTime = async (event) => {
    event.preventDefault();
    if (busy) return;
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
      await saveDay({ add: hours }, `Added ${formatHourRange(fromHour, toHour)} on ${shortDayLabel}.`);
    } catch (error) {
      toast.error(error?.message || "Could not save your time. Please try again.");
    } finally {
      setBusy("");
    }
  };

  const removeRange = async (range) => {
    if (busy) return;
    setBusy(`remove-${range.startHour}`);
    try {
      await saveDay(
        { remove: range.hours },
        `Removed ${formatHourRange(range.startHour, range.endHour)} on ${shortDayLabel}.`
      );
    } catch (error) {
      toast.error(error?.message || "Could not remove this time. Please try again.");
    } finally {
      setBusy("");
    }
  };

  return (
    <Card className="mt-6 min-w-0 rounded-2xl border-border bg-card p-4 shadow-xs sm:p-5">
      <div>
        <h2 className="text-lg font-bold text-foreground">My availability</h2>
        <p className="text-sm text-muted-foreground">
          Times when clients and experts can book a call with you.
        </p>
      </div>

      <div className="mt-4 grid min-w-0 gap-5 md:grid-cols-2">
        <section aria-labelledby="pm-slot-day-heading" className="min-w-0">
          <h3 id="pm-slot-day-heading" className="text-sm font-bold text-foreground">
            {dayLabel}
          </h3>
          {loadState === "loading" ? (
            <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin text-primary" aria-hidden="true" />
              Loading your times...
            </p>
          ) : loadState === "error" ? (
            <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50/60 p-3 dark:border-rose-500/30 dark:bg-rose-500/10">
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
          ) : ranges.length > 0 ? (
            <ul className="mt-3 space-y-2">
              {ranges.map((range) => {
                const text = formatHourRange(range.startHour, range.endHour);
                const removing = busy === `remove-${range.startHour}`;
                return (
                  <li
                    key={`${range.startHour}-${range.booked}`}
                    className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background p-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-foreground">{text}</p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span
                          className={cn("size-2 shrink-0 rounded-full", range.booked ? STATUS_DOT_CLASS.blue : STATUS_DOT_CLASS.green)}
                          aria-hidden="true"
                        />
                        {range.booked ? "Booked. It stays until the call is cancelled." : "Open for booking"}
                      </p>
                    </div>
                    {!range.booked && !isPast ? (
                      <Button
                        type="button"
                        variant="ghost"
                        className="h-10 shrink-0 rounded-lg px-3 text-sm font-semibold text-rose-700 hover:bg-rose-50 hover:text-rose-800 dark:text-rose-300"
                        onClick={() => removeRange(range)}
                        disabled={Boolean(busy)}
                        aria-label={`Remove ${text} on ${shortDayLabel}`}
                      >
                        {removing ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
                        Remove
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="mt-3 rounded-xl border border-dashed border-border p-4 text-center">
              <p className="text-sm font-semibold text-foreground">
                {isPast ? "This day has passed." : "No free times on this day yet."}
              </p>
              {!isPast ? (
                <Button
                  type="button"
                  variant="outline"
                  className="mt-2 h-10 rounded-lg text-sm font-semibold"
                  onClick={() => document.getElementById("pm-slot-from")?.focus()}
                >
                  Add a time
                </Button>
              ) : null}
            </div>
          )}
        </section>

        <form onSubmit={addTime} className="min-w-0 rounded-xl border border-border bg-muted/30 p-3 sm:p-4">
          <h3 className="text-sm font-bold text-foreground">Add a time</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="pm-slot-day" className={LABEL_CLASS}>
                Day
              </label>
              <Input
                id="pm-slot-day"
                type="date"
                min={todayKey}
                value={dayKey}
                onChange={(event) => {
                  if (event.target.value) setDayKey(event.target.value);
                }}
                className="h-10 rounded-lg border-border bg-background text-sm"
              />
            </div>
            <div>
              <label htmlFor="pm-slot-from" className={LABEL_CLASS}>
                From (IST)
              </label>
              <select
                id="pm-slot-from"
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
              <label htmlFor="pm-slot-to" className={LABEL_CLASS}>
                To (IST)
              </label>
              <select
                id="pm-slot-to"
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
          <p className="mt-3 text-xs text-muted-foreground" aria-live="polite">
            {isPast
              ? "Pick today or a later day."
              : `Clients and experts can book ${shortDayLabel}, ${formatHourRange(fromHour, toHour)}, one hour per call.`}
          </p>
          <Button
            type="submit"
            className="mt-3 h-10 w-full rounded-lg text-sm font-semibold sm:w-auto"
            disabled={Boolean(busy) || isPast}
          >
            {busy === "add" ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="size-4" aria-hidden="true" />
            )}
            Add time
          </Button>
        </form>
      </div>
    </Card>
  );
};
