// "Manager history" in the Updates tab of the PM project page: who managed the project (the AI
// project manager or a person), from when (IST) and why, newest first.
// Data: GET /pm/projects/:id/manager-history (pmProjectHealthApi.getManagerHistory).
import PropTypes from "prop-types";
import { describeManagerEntry } from "@/modules/project-manager/services/pm-project-health-api";

export function ManagerHistoryList({ entries = null, loading = false, currentText = "" }) {
  const rows = Array.isArray(entries) ? entries.map((entry) => describeManagerEntry(entry)) : [];

  return (
    <section aria-labelledby="pm-manager-history-title" className="rounded-2xl border border-border/70 bg-card p-4 shadow-xs sm:p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="pm-manager-history-title" className="text-sm font-semibold text-foreground">
          Manager history
        </h3>
        {currentText ? (
          <p className="text-xs text-muted-foreground">
            Now: <span className="font-medium text-foreground">{currentText}</span>
          </p>
        ) : null}
      </div>
      {loading && !entries ? (
        <p className="text-sm text-muted-foreground">Loading the manager history...</p>
      ) : rows.length > 0 ? (
        <ol className="divide-y divide-border/70">
          {rows.map((row, index) => (
            <li key={`${row.key}-${index}`} className="space-y-0.5 py-3 first:pt-0 last:pb-0">
              <p className="text-sm font-medium text-foreground break-words">{row.title}</p>
              <p className="text-xs text-muted-foreground">
                {row.when ? `From ${row.when}` : "Date not known"}
                {row.by ? ` · Changed by ${row.by}` : ""}
              </p>
              {row.reason ? <p className="text-sm text-muted-foreground break-words">Why: {row.reason}</p> : null}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted-foreground">The project manager has not changed on this project.</p>
      )}
    </section>
  );
}

ManagerHistoryList.propTypes = {
  entries: PropTypes.arrayOf(PropTypes.object),
  loading: PropTypes.bool,
  currentText: PropTypes.string,
};

export default ManagerHistoryList;
