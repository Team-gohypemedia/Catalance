import { useEffect, useRef, useState } from "react";
import { CircleCheck, CircleX, ListChecks, Loader2, Square } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { requestSimulation } from "./lab-utils";

// Test lab → "Run all": every ready-made script on every active service, one after the other, each with
// pass / fail checks. The browser asks for one run at a time (POST /simulate with scenarioId), so there
// is no long request to time out, the progress is real and Cancel stops at once. The last summary is
// saved on the server (PUT /simulate/last).

// Survives the tab being unmounted: a run still going keeps going.
const memory = { job: null, listener: null };

const summaryOf = (job) => ({
  startedAt: job.startedAt,
  finishedAt: job.finishedAt || "",
  useAi: job.useAi,
  source: job.source,
  total: job.total,
  cancelled: job.cancelled,
  results: job.results,
});

async function runJob(job, { authFetch, apiBase, pairs, content }) {
  for (const { service, scenario } of pairs) {
    if (job.controller.signal.aborted) break;
    const row = { serviceKey: service.key, serviceName: service.name || service.key, scenarioId: scenario.id, title: scenario.title, passed: false, failures: [] };
    try {
      const result = await requestSimulation({
        authFetch,
        apiBase,
        signal: job.controller.signal,
        body: { scenarioId: scenario.id, serviceKey: service.key, useAi: job.useAi, ...(job.source === "live" ? { useLive: true } : { content: content ?? {} }) },
      });
      const failed = result.checks.filter((check) => !check.passed);
      row.passed = result.checks.length > 0 && !failed.length;
      row.failures = failed.map((check) => `${check.label}. ${check.detail}`.trim());
      if (!result.checks.length) row.failures = ["The server did not check this run."];
    } catch (error) {
      if (job.controller.signal.aborted) break;
      row.failures = [error?.message || "The test did not run."];
    }
    job.results = [...job.results, row];
    memory.listener?.();
  }
  job.cancelled = job.controller.signal.aborted;
  job.finishedAt = new Date().toISOString();
  job.running = false;
  memory.listener?.();
  try {
    await authFetch(`${apiBase}/simulate/last`, { method: "PUT", body: JSON.stringify(summaryOf(job)), suppressToast: true });
  } catch {
    toast.error("The results could not be saved. They stay here until the page is reloaded.");
  }
}

export default function LabRunAll({ authFetch, apiBase, content, services, scenarios, llm, hasLive, source, onOpen }) {
  const [useAi, setUseAi] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [saved, setSaved] = useState(null);
  const [onlyFailed, setOnlyFailed] = useState(true);
  const [, setTick] = useState(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    memory.listener = () => alive.current && setTick((value) => value + 1);
    authFetch(`${apiBase}/simulate/last`, { suppressToast: true })
      .then((response) => (response.ok ? response.json() : null))
      .then((json) => {
        if (alive.current && Array.isArray(json?.data?.results)) setSaved(json.data);
      })
      .catch(() => null);
    return () => {
      alive.current = false;
      memory.listener = null;
    };
  }, [authFetch, apiBase]);

  const job = memory.job;
  const running = Boolean(job?.running);
  const shown = job ? summaryOf(job) : saved;
  const total = services.length * scenarios.length;
  const results = shown?.results || [];
  const failedRows = results.filter((row) => !row.passed);
  const rows = onlyFailed ? failedRows : results;
  const withAi = llm && useAi;

  const start = () => {
    setConfirming(false);
    const pairs = services.flatMap((service) => scenarios.map((scenario) => ({ service, scenario })));
    memory.job = { controller: new AbortController(), running: true, cancelled: false, startedAt: new Date().toISOString(), useAi: withAi, source: hasLive && source === "live" ? "live" : "draft", total: pairs.length, results: [] };
    runJob(memory.job, { authFetch, apiBase, pairs, content });
    setTick((value) => value + 1);
  };

  return (
    <section aria-label="Run all" className="space-y-3 rounded-2xl border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-3">
        <ListChecks className="size-4 text-primary" aria-hidden="true" />
        <div className="min-w-0 flex-1 basis-56">
          <h2 className="text-sm font-semibold">Run all</h2>
          <p className="text-xs text-muted-foreground">
            {scenarios.length} scripts on {services.length} services ({total} runs) with checks. Uses the {hasLive && source === "live" ? "published" : "draft"} training.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Switch id="lab-run-all-ai" checked={withAi} onCheckedChange={setUseAi} disabled={!llm || running} />
          <Label htmlFor="lab-run-all-ai" className="text-xs">
            {withAi ? "With the real AI" : "Without the AI"}
          </Label>
        </div>
        {running ? (
          <Button type="button" variant="outline" size="sm" onClick={() => memory.job?.controller.abort()}>
            <Square aria-hidden="true" />
            Cancel
          </Button>
        ) : confirming ? (
          <>
            <Button type="button" size="sm" onClick={start}>
              Yes, run {total} tests{withAi ? " with the AI" : ""}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(false)}>
              No
            </Button>
          </>
        ) : (
          <Button type="button" size="sm" disabled={!total} onClick={() => setConfirming(true)}>
            Run all
          </Button>
        )}
      </div>
      {confirming && withAi ? <p className="text-xs text-amber-700 dark:text-amber-300">The real AI is used for every run. This takes a long time and uses AI tokens.</p> : null}

      {running ? (
        <div className="space-y-1" aria-live="polite">
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary transition-all" style={{ width: `${Math.round((results.length / Math.max(job.total, 1)) * 100)}%` }} />
          </div>
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-3 animate-spin" aria-hidden="true" />
            {results.length} of {job.total} done, {failedRows.length} failed. Keep this page open.
          </p>
        </div>
      ) : null}

      {shown && results.length ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              {results.length - failedRows.length} passed, {failedRows.length} failed of {results.length}
              {shown.cancelled ? ` (cancelled, ${shown.total} planned)` : ""}
              {shown.startedAt ? `. ${new Date(shown.startedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}` : ""}
              {shown.useAi ? ", with the AI" : ", without the AI"}
            </span>
            <div className="flex items-center gap-2">
              <Switch id="lab-run-all-failed" checked={onlyFailed} onCheckedChange={setOnlyFailed} />
              <Label htmlFor="lab-run-all-failed" className="text-xs">
                Only failed
              </Label>
            </div>
          </div>
          {rows.length ? (
            <div className="max-h-96 overflow-auto rounded-xl border">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-muted">
                  <tr>
                    <th className="px-3 py-2 font-medium">Service</th>
                    <th className="px-3 py-2 font-medium">Script</th>
                    <th className="px-3 py-2 font-medium">Result</th>
                    <th className="px-3 py-2 font-medium">Failing check</th>
                    <th className="px-3 py-2">
                      <span className="sr-only">Open</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={`${row.serviceKey}:${row.scenarioId}`} className="border-t align-top">
                      <td className="px-3 py-2">{row.serviceName}</td>
                      <td className="px-3 py-2">{row.title}</td>
                      <td className="px-3 py-2">
                        {row.passed ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                            <CircleCheck className="size-3" aria-hidden="true" />
                            Pass
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300">
                            <CircleX className="size-3" aria-hidden="true" />
                            Fail
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">
                        {row.failures.map((failure) => (
                          <p key={failure}>{failure}</p>
                        ))}
                      </td>
                      <td className="px-3 py-2">
                        <Button type="button" variant="link" size="sm" className="h-auto px-0 text-xs" onClick={() => onOpen(row, { useAi: shown.useAi, source: shown.source })}>
                          Open
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Every run passed.</p>
          )}
        </div>
      ) : null}
    </section>
  );
}
