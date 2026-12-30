import { useMemo, useState } from "react";
import { toast } from "sonner";
import TriangleAlert from "lucide-react/dist/esm/icons/triangle-alert";
import FlaskConical from "lucide-react/dist/esm/icons/flask-conical";
import CalendarX from "lucide-react/dist/esm/icons/calendar-x";
import RotateCw from "lucide-react/dist/esm/icons/rotate-cw";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { aiPmApi } from "@/modules/project-manager/services/ai-pm-api";
import { Button } from "@/components/ui/button";
import { FailedDeliveryRow } from "@/modules/project-manager/components/AiPmAlertsPanel";
import { retryOneDelivery } from "@/modules/project-manager/services/ai-pm-retry";

// WS-A: on the AI PM project page. A test project notice, a past due notice, and a red banner with
// the messages of this project that did not fully go out in the last 7 days, each with Retry.

const DAYS = 7;

export const AiPmProjectAlertBanner = ({ authFetch, projectId, refreshKey = null, onChanged }) => {
  const failed = useAsyncResource(() => aiPmApi.listFailedDeliveries(authFetch, { projectId, days: DAYS, limit: 20 }), [authFetch, projectId, refreshKey]);
  const flags = useAsyncResource(() => aiPmApi.getOpsFlags(authFetch, { projectId }), [authFetch, projectId, refreshKey]);
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const rows = useMemo(() => (Array.isArray(failed.data?.rows) ? failed.data.rows : []), [failed.data]);
  const flag = useMemo(() => Object.values(flags.data?.flags || {})[0] || {}, [flags.data]);
  const shown = showAll ? rows : rows.slice(0, 3);

  const refresh = () => {
    failed.refresh().catch(() => null);
    flags.refresh().catch(() => null);
    onChanged?.();
  };

  const retryRow = async (row) => {
    setBusy(true);
    await retryOneDelivery(authFetch, row);
    setBusy(false);
    refresh();
  };

  const retryAll = async () => {
    setBusy(true);
    try {
      const result = await aiPmApi.retryAllDeliveries(authFetch, { projectId });
      if (!result?.tried) toast.info("Nothing to retry.");
      else if (!result.stillFailing) toast.success(`All ${result.tried} sent this time.`);
      else toast.warning(`${result.fixed} of ${result.tried} went out. The others still did not reach everyone.`);
    } catch (error) {
      toast.error(error?.message || "Could not retry the messages.");
    } finally {
      setBusy(false);
      refresh();
    }
  };

  return (
    <>
      {flag.isTest ? (
        <div className="flex items-start gap-2 rounded-2xl border border-violet-300 bg-violet-50 p-4 text-sm text-violet-800">
          <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            This is a test project. The AI stays off and sends nothing to the client or the expert. To make it a normal project, use &quot;Test projects&quot; on the
            AI Project Manager page.
          </span>
        </div>
      ) : null}
      {flag.pastDue ? (
        <div className="flex items-start gap-2 rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800">
          <CalendarX className="mt-0.5 h-4 w-4 shrink-0" />
          <span>This project is past its planned end date and the AI is still running it. Agree a new date with the client, or close the project.</span>
        </div>
      ) : null}
      {rows.length ? (
        <div className="space-y-3 rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800" role="alert">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex items-center gap-2 font-semibold">
              <TriangleAlert className="h-4 w-4 shrink-0" />
              {rows.length === 1 ? "1 message" : `${failed.data?.total || rows.length} messages`} did not fully go out in the last {DAYS} days.
            </p>
            {rows.length > 1 ? (
              <Button size="sm" className="h-8 rounded-full bg-rose-600 px-3 text-xs text-white hover:bg-rose-700" disabled={busy} onClick={retryAll}>
                <RotateCw className="mr-1 h-3.5 w-3.5" />
                Retry all
              </Button>
            ) : null}
          </div>
          <ul className="space-y-2 text-foreground">
            {shown.map((row) => (
              <FailedDeliveryRow key={row.id} row={row} busy={busy} onRetry={retryRow} showProject={false} />
            ))}
          </ul>
          {rows.length > 3 ? (
            <button type="button" className="text-xs font-semibold text-rose-700 hover:underline" onClick={() => setShowAll((value) => !value)}>
              {showAll ? "Show less" : `Show all ${rows.length}`}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
};
