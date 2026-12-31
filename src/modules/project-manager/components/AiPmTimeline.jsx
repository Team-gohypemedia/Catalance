import { useMemo, useState } from "react";
import History from "lucide-react/dist/esm/icons/history";
import Loader from "@/components/common/Loader";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { aiPmApi, formatDateTime } from "@/modules/project-manager/services/ai-pm-api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

// WS-A: "Project timeline" on the AI PM project page: everything that happened on the project,
// newest first (messages and their status, decisions raised and closed, approvals, change requests,
// pauses and mode changes, payments, the WhatsApp sales bot before the AI started), with filters.
// Round 4 (E2): the server also adds chat messages, proposals / hire, payouts / refunds and PM / expert
// changes (filters "Chat", "Proposals", "People", shown when there are any). `loadTimeline` lets the
// admin project page load the same view from its own route (for projects without the AI PM too).

const FILTERS = [
  { value: "", label: "Everything" },
  { value: "message", label: "Messages" },
  { value: "decision", label: "Decisions" },
  { value: "approval", label: "Approvals" },
  { value: "change", label: "Changes" },
  { value: "control", label: "Settings" },
  { value: "payment", label: "Payments" },
  { value: "bot", label: "Sales bot" },
  { value: "chat", label: "Chat", optional: true },
  { value: "proposal", label: "Proposals", optional: true },
  { value: "people", label: "People", optional: true },
];

const DOT = {
  danger: "bg-rose-500",
  warning: "bg-amber-500",
  success: "bg-emerald-500",
  info: "bg-blue-500",
  muted: "bg-slate-300",
  default: "bg-primary",
};

const STATUS_TEXT = {
  danger: "text-rose-700",
  warning: "text-amber-700",
  success: "text-emerald-700",
  info: "text-blue-700",
  muted: "text-muted-foreground",
  default: "text-muted-foreground",
};

const PAGE = 30;

export const AiPmTimeline = ({ authFetch, projectId, refreshKey = null, loadTimeline = null }) => {
  const [type, setType] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const timeline = useAsyncResource(
    () => (loadTimeline ? loadTimeline({ types: type || undefined, limit }) : aiPmApi.getTimeline(authFetch, projectId, { types: type || undefined, limit })),
    [authFetch, projectId, type, limit, refreshKey, loadTimeline]
  );
  const events = useMemo(() => (Array.isArray(timeline.data?.events) ? timeline.data.events : []), [timeline.data]);
  const counts = timeline.data?.counts || {};
  const shownTotal = type ? Number(counts[type] || 0) : Number(timeline.data?.total || 0);

  return (
    <Card className="rounded-3xl border border-border/60 shadow-xs">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <History className="h-4 w-4 text-primary" />
          Project timeline
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
          {FILTERS.map((filter) => {
            const count = filter.value ? Number(counts[filter.value] || 0) : Number(timeline.data?.total || 0);
            const active = type === filter.value;
            if (filter.optional && !count && !active) return null;
            return (
              <button
                key={filter.value || "all"}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setType(filter.value);
                  setLimit(PAGE);
                }}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition ${active ? "border-primary/50 bg-primary/10 text-primary" : "border-border/60 text-muted-foreground hover:text-foreground"}`}
              >
                {filter.label}
                {timeline.data ? <span className="ml-1 tabular-nums opacity-70">{count}</span> : null}
              </button>
            );
          })}
        </div>

        {timeline.loading && !events.length ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader size="sm" />
            Loading...
          </div>
        ) : timeline.error ? (
          <p className="text-sm text-rose-600">{timeline.error.message || "Could not load the timeline."}</p>
        ) : events.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing here yet.</p>
        ) : (
          <ol className="space-y-3 border-l border-border/60 pl-4">
            {events.map((event) => (
              <li key={event.id} className="relative">
                <span className={`absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full ${DOT[event.tone] || DOT.default}`} />
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <p className="text-sm font-medium text-foreground">{event.title}</p>
                  <span className="text-xs text-muted-foreground">{formatDateTime(event.at)}</span>
                </div>
                {event.statusText || event.actor || (Array.isArray(event.channels) && event.channels.length) ? (
                  <p className={`text-xs ${STATUS_TEXT[event.tone] || STATUS_TEXT.default}`}>
                    {[event.statusText, event.actor ? `by ${event.actor}` : "", Array.isArray(event.channels) && event.channels.length ? event.channels.join(", ").toLowerCase() : ""]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                ) : null}
                {event.detail ? <p className="mt-0.5 line-clamp-3 whitespace-pre-line text-xs text-muted-foreground">{event.detail}</p> : null}
              </li>
            ))}
          </ol>
        )}

        {events.length && shownTotal > events.length ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => setLimit((value) => value + PAGE * 2)} disabled={timeline.loading}>
            Show more
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
};
