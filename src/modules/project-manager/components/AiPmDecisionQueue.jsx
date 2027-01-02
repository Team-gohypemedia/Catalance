// The problems queue on the AI PM page (WS-C): every open decision of the projects you can see, oldest
// first, with filters (kind, project, project manager, age), the owner and age of each, and bulk close
// ("Close selected", "Close all of this kind on this project"). Data: GET /api/ai-pm/decisions.
import { useEffect, useMemo, useState } from "react";
import PropTypes from "prop-types";
import Bot from "lucide-react/dist/esm/icons/bot";
import Filter from "lucide-react/dist/esm/icons/filter";
import { toast } from "sonner";
import Loader from "@/components/common/Loader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AiPmEscalationCard } from "@/modules/project-manager/components/AiPmEscalationCard";
import { AiPmBulkCloseDialog } from "@/modules/project-manager/components/AiPmDecisionDialogs";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { aiPmApi, ESCALATION_TYPE_LABELS } from "@/modules/project-manager/services/ai-pm-api";
import {
  AGE_FILTERS,
  bulkClosableIds,
  DEFAULT_QUEUE_FILTERS,
  filterDecisions,
  filterOptions,
  sameKindIds,
  sortDecisions,
} from "@/shared/lib/ai-pm-decision-queue";

const PAGE = 20;

function FilterSelect({ value, onChange, allLabel, options, label }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="h-8 w-full rounded-full text-xs sm:w-auto sm:min-w-40" aria-label={label}>
        <SelectValue placeholder={allLabel} />
      </SelectTrigger>
      <SelectContent>
        {allLabel ? <SelectItem value="all">{allLabel}</SelectItem> : null}
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
            {typeof option.count === "number" ? ` (${option.count})` : ""}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

FilterSelect.propTypes = {
  value: PropTypes.string.isRequired,
  onChange: PropTypes.func.isRequired,
  allLabel: PropTypes.string,
  options: PropTypes.arrayOf(PropTypes.shape({ value: PropTypes.string, label: PropTypes.string, count: PropTypes.number })).isRequired,
  label: PropTypes.string,
};

export function AiPmDecisionQueue({ authFetch, refreshKey = 0, onChanged }) {
  const decisions = useAsyncResource(() => aiPmApi.listDecisions(authFetch, "OPEN"), [authFetch, refreshKey]);
  const rows = useMemo(() => sortDecisions(Array.isArray(decisions.data) ? decisions.data : []), [decisions.data]);
  const [filters, setFilters] = useState(DEFAULT_QUEUE_FILTERS);
  const [selected, setSelected] = useState(() => new Set());
  const [shown, setShown] = useState(PAGE);
  const [bulk, setBulk] = useState(null); // { ids, title }
  const [bulkBusy, setBulkBusy] = useState(false);

  const options = useMemo(() => filterOptions(rows, ESCALATION_TYPE_LABELS), [rows]);
  const visible = useMemo(() => filterDecisions(rows, filters), [rows, filters]);
  const page = visible.slice(0, shown);

  // Forget selections that are no longer on the list (closed, or filtered out).
  useEffect(() => {
    const ids = new Set(visible.map((row) => row.id));
    setSelected((current) => {
      const next = new Set([...current].filter((id) => ids.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [visible]);

  // A kind, project or manager whose last decision was just closed is no longer a choice: without this
  // its picker went blank and the list said "No decision matches these filters". Back to "all".
  useEffect(() => {
    if (!Array.isArray(decisions.data)) return;
    const present = { type: options.types, projectId: options.projects, ownerId: options.owners };
    setFilters((current) => {
      let next = current;
      for (const [key, list] of Object.entries(present)) {
        if (current[key] !== DEFAULT_QUEUE_FILTERS[key] && !list.some((option) => option.value === current[key])) {
          next = { ...next, [key]: DEFAULT_QUEUE_FILTERS[key] };
        }
      }
      return next;
    });
  }, [decisions.data, options]);

  const setFilter = (key) => (value) => {
    setFilters((current) => ({ ...current, [key]: value }));
    setShown(PAGE);
  };
  const filtered = Object.entries(filters).some(([key, value]) => value !== DEFAULT_QUEUE_FILTERS[key]);
  const allShownSelected = visible.length > 0 && visible.every((row) => selected.has(row.id));

  const toggle = (id, on) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const refresh = async () => {
    await decisions.refresh().catch(() => null);
    await onChanged?.();
  };

  const closeMany = async (note) => {
    if (!bulk?.ids?.length) return;
    setBulkBusy(true);
    try {
      const result = await aiPmApi.bulkResolve(authFetch, bulk.ids, note);
      const closed = result?.closed?.length || 0;
      const skipped = result?.skipped?.length || 0;
      toast.success(`Closed ${closed} decision${closed === 1 ? "" : "s"}.${skipped ? ` ${skipped} could not be closed here (already closed, or a part waiting for Confirm).` : ""}`);
      setBulk(null);
      setSelected(new Set());
      await refresh();
    } catch (error) {
      toast.error(error?.message || "Could not close them. Please try again.");
    } finally {
      setBulkBusy(false);
    }
  };

  const selectedIds = bulkClosableIds(rows, [...selected]);

  return (
    <Card className="rounded-3xl border border-border/60 shadow-xs">
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
          <span className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-primary" />
            {/* round 7 (S1): this counts decisions; the "Projects waiting for a decision" stat counts projects. */}
            Decisions
            {rows.length ? <span className="text-sm font-normal text-muted-foreground">({rows.length})</span> : null}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {rows.length ? (
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border/60 bg-muted/20 p-2">
            <Filter className="ml-1 h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            <FilterSelect label="Kind of decision" value={filters.type} onChange={setFilter("type")} allLabel="All kinds" options={options.types} />
            <FilterSelect label="Project" value={filters.projectId} onChange={setFilter("projectId")} allLabel="All projects" options={options.projects} />
            {options.owners.length > 1 ? (
              <FilterSelect label="Project manager" value={filters.ownerId} onChange={setFilter("ownerId")} allLabel="All project managers" options={options.owners} />
            ) : null}
            <FilterSelect label="Age" value={filters.age} onChange={setFilter("age")} options={AGE_FILTERS.map(({ value, label }) => ({ value, label }))} />
            {filtered ? (
              <Button type="button" variant="ghost" size="sm" className="h-8 rounded-full text-xs" onClick={() => setFilters(DEFAULT_QUEUE_FILTERS)}>
                Clear filters
              </Button>
            ) : null}
          </div>
        ) : null}

        {visible.length ? (
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Checkbox
                checked={allShownSelected}
                onCheckedChange={(value) => setSelected(value === true ? new Set(visible.map((row) => row.id)) : new Set())}
                aria-label="Select all decisions in this list"
              />
              Select all {visible.length}
              {filtered ? " in this filter" : ""}
            </label>
            {selected.size ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 rounded-full text-xs"
                disabled={!selectedIds.length}
                onClick={() => setBulk({ ids: selectedIds, title: `Close ${selectedIds.length} selected decision${selectedIds.length === 1 ? "" : "s"}` })}
              >
                Close selected ({selectedIds.length})
              </Button>
            ) : null}
          </div>
        ) : null}

        {decisions.loading && !rows.length ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader size="sm" />
            Loading...
          </div>
        ) : decisions.error ? (
          <p className="text-sm text-rose-600">{decisions.error.message || "Could not load the decisions."}</p>
        ) : !rows.length ? (
          <p className="text-sm text-muted-foreground">Nothing waiting for you right now.</p>
        ) : !visible.length ? (
          <p className="text-sm text-muted-foreground">No decision matches these filters.</p>
        ) : (
          page.map((row) => {
            const sameKind = sameKindIds(rows, row);
            return (
              <AiPmEscalationCard
                key={row.id}
                escalation={row}
                authFetch={authFetch}
                showProject
                selectable
                selected={selected.has(row.id)}
                onSelectChange={(on) => toggle(row.id, on)}
                sameKindCount={row.type === "PHASE_READY" ? 0 : sameKind.length}
                onCloseSameKind={() =>
                  setBulk({
                    ids: bulkClosableIds(rows, sameKind),
                    title: `Close all ${sameKind.length} "${ESCALATION_TYPE_LABELS[row.type] || row.type}" decisions on ${row.projectTitle || "this project"}`,
                  })
                }
                onResolved={refresh}
              />
            );
          })
        )}

        {visible.length > shown ? (
          <Button type="button" variant="outline" className="w-full rounded-full text-xs" onClick={() => setShown((value) => value + PAGE)}>
            Show more ({visible.length - shown} left)
          </Button>
        ) : null}
      </CardContent>

      <AiPmBulkCloseDialog
        open={Boolean(bulk)}
        onOpenChange={(value) => (!value ? setBulk(null) : null)}
        count={bulk?.ids?.length || 0}
        title={bulk?.title}
        busy={bulkBusy}
        onConfirm={closeMany}
      />
    </Card>
  );
}

AiPmDecisionQueue.propTypes = {
  authFetch: PropTypes.func.isRequired,
  refreshKey: PropTypes.number,
  onChanged: PropTypes.func,
};

export default AiPmDecisionQueue;
