// Workload card on the AI PM page (WS-C): per project manager, how many AI projects are running and how
// many decisions are waiting (and since when). Admins see every project manager; a project manager sees
// their own line. Data: GET /api/ai-pm/workload.
import PropTypes from "prop-types";
import Users from "lucide-react/dist/esm/icons/users";
import Loader from "@/components/common/Loader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { aiPmApi, ESCALATION_TYPE_LABELS } from "@/modules/project-manager/services/ai-pm-api";
import { ageHoursOf, ageLabel } from "@/shared/lib/ai-pm-decision-queue";

const topKinds = (byType = {}) =>
  Object.entries(byType)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([type, count]) => `${count} ${ESCALATION_TYPE_LABELS[type] || type}`)
    .join(", ");

export function AiPmWorkloadCard({ authFetch, refreshKey = 0 }) {
  const workload = useAsyncResource(() => aiPmApi.getWorkload(authFetch), [authFetch, refreshKey]);
  const rows = Array.isArray(workload.data) ? workload.data : [];

  return (
    <Card className="rounded-3xl border border-border/60 shadow-xs">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Users className="h-4 w-4 text-primary" />
          Workload
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {workload.loading && !rows.length ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader size="sm" />
            Loading...
          </div>
        ) : workload.error ? (
          <p className="text-sm text-rose-600">{workload.error.message || "Could not load the workload."}</p>
        ) : !rows.length ? (
          <p className="text-sm text-muted-foreground">No project manager has AI projects yet.</p>
        ) : (
          rows.map((row) => {
            const oldest = row.oldestOpenAt ? ageLabel(ageHoursOf({ createdAt: row.oldestOpenAt })) : null;
            const kinds = topKinds(row.byType);
            return (
              <div
                key={row.pmId || "none"}
                className={`rounded-2xl border px-3 py-2 text-sm ${row.pmId ? "border-border/60 bg-muted/20" : "border-amber-300 bg-amber-50"}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={`truncate font-medium ${row.pmId ? "text-foreground" : "text-amber-800"}`}>{row.name}</span>
                  <span className="text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">{row.liveProjects}</span> running
                    {row.projects > row.liveProjects ? ` of ${row.projects}` : ""}
                  </span>
                </div>
                <p className={`mt-0.5 text-xs ${row.openDecisions ? "text-amber-700" : "text-muted-foreground"}`}>
                  {row.openDecisions
                    ? `${row.openDecisions} decision${row.openDecisions === 1 ? "" : "s"} waiting${oldest ? `, oldest ${oldest}` : ""}`
                    : "No decision waiting"}
                </p>
                {kinds ? <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{kinds}</p> : null}
                {!row.pmId && row.projects ? (
                  <p className="mt-1 text-[11px] text-amber-800">
                    These projects have no project manager, so alerts cannot reach anyone. Set one on the project page.
                  </p>
                ) : null}
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}

AiPmWorkloadCard.propTypes = {
  authFetch: PropTypes.func.isRequired,
  refreshKey: PropTypes.number,
};

export default AiPmWorkloadCard;
