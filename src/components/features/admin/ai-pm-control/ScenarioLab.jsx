import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import LabPlanCard from "./LabPlanCard";
import LabResultsHeader from "./LabResultsHeader";
import LabRunAll from "./LabRunAll";
import LabScript from "./LabScript";
import LabTimeline from "./LabTimeline";
import { LabEmptyState, LabErrorState, LabLoadingState } from "./LabRunStates";
import {
  CLIENT_NAME,
  DEFAULT_STEPS,
  EXPERT_NAME,
  LabContext,
  STEP_KINDS,
  compareRuns,
  fromApiSteps,
  loadScript,
  requestSimulation,
  saveScript,
  taskPrefixes,
  toApiSteps,
} from "./lab-utils";

// Admin → AI PM Control → Test lab. An admin plays out a project with sample people (Priya the
// client, Arjun the expert) and sees what the AI PM would send to the client, the expert and the
// Catalance team, and why, before publishing. POST {apiBase}/simulate runs the real engine in memory
// on the server; nothing is sent. The script is kept in sessionStorage, and the last run (or the run
// still going) is kept in memory until the page is reloaded, so switching tabs loses nothing.

const list = (value) => (Array.isArray(value) ? value : []);

// Survives the tab being unmounted: the last result, a run still going, the last error.
const memory = { record: null, pending: null, error: null };

const stepLabel = (step) => {
  const info = STEP_KINDS[step.kind];
  if (!info?.chat) return info?.label || "Step";
  const who = step.kind === "client" ? CLIENT_NAME : EXPERT_NAME;
  const text = step.text.trim();
  return `${who}: “${text.length > 70 ? `${text.slice(0, 70)}…` : text}”`;
};

const toError = (error, mode) => ({
  message: error?.message || "The test did not run. Please try again.",
  errors: list(error?.errors),
  mode,
});

function pickService(services, wanted) {
  if (services.some((service) => service.key === wanted)) return wanted;
  return services.find((service) => service.key === "website")?.key || services[0]?.key || "";
}

function initialScript(data) {
  const services = list(data?.services);
  const saved = loadScript();
  if (saved) return { ...saved, serviceKey: services.length ? pickService(services, saved.serviceKey) : saved.serviceKey };
  const first = list(data?.scenarios).find((scenario) => list(scenario?.steps).length);
  return { steps: fromApiSteps(first ? first.steps : DEFAULT_STEPS), serviceKey: pickService(services, ""), projectTitle: "", useAi: true, source: "draft" };
}

export default function ScenarioLab({ content, data, authFetch, apiBase, onOpenTab, onRun }) {
  const onRunRef = useRef(onRun);
  useEffect(() => {
    onRunRef.current = onRun;
  }, [onRun]);
  const services = useMemo(() => list(data?.services).filter((service) => service && typeof service.key === "string" && service.key), [data?.services]);
  const scenarios = useMemo(() => list(data?.scenarios).filter((scenario) => scenario && scenario.id !== undefined), [data?.scenarios]);
  const llm = Boolean(data?.status?.llm);

  const [script, setScript] = useState(() => initialScript(data));
  const [record, setRecord] = useState(() => memory.record);
  const [pending, setPending] = useState(() => memory.pending);
  const [error, setError] = useState(() => memory.error);
  const [filter, setFilter] = useState("all");
  const [view, setView] = useState("side");
  const [now, setNow] = useState(() => Date.now());
  const resultsRef = useRef(null);

  const patchScript = useCallback((patch) => setScript((current) => ({ ...current, ...patch })), []);

  useEffect(() => saveScript(script), [script]);

  // Services can arrive after the first render: pick one when none is chosen.
  useEffect(() => {
    if (services.length && !services.some((service) => service.key === script.serviceKey)) patchScript({ serviceKey: pickService(services, script.serviceKey) });
  }, [services, script.serviceKey, patchScript]);

  // ------------------------------------------------------------------ run
  const issues = useMemo(() => {
    const found = [];
    if (!script.steps.length) found.push("Add at least one step.");
    script.steps.forEach((step, index) => {
      if (STEP_KINDS[step.kind]?.chat && !step.text.trim()) {
        found.push(`Step ${index + 1}: write what ${step.kind === "client" ? CLIENT_NAME : EXPERT_NAME} says, or remove the step.`);
      }
    });
    return found;
  }, [script.steps]);

  const contentKey = useMemo(() => {
    try {
      return JSON.stringify(content ?? null);
    } catch {
      return "";
    }
  }, [content]);

  const useAi = llm && script.useAi;

  /** What a run depends on: a result whose key differs from the current one is out of date. */
  const keyFor = useCallback(
    (mode, source, played = script) =>
      JSON.stringify({
        mode,
        source: mode === "compare" ? "both" : source,
        steps: toApiSteps(played.steps),
        serviceKey: played.serviceKey,
        projectTitle: played.projectTitle.trim(),
        useAi: llm && played.useAi,
        content: mode === "compare" || source === "draft" ? contentKey : null,
      }),
    [script, llm, contentKey]
  );

  const run = useCallback(
    (mode) => {
      if (memory.pending || issues.length) return;
      const source = script.source;
      const base = {
        steps: toApiSteps(script.steps),
        ...(script.serviceKey ? { serviceKey: script.serviceKey } : {}),
        ...(script.projectTitle.trim() ? { projectTitle: script.projectTitle.trim() } : {}),
        useAi,
      };
      const controller = new AbortController();
      const ask = (body) => requestSimulation({ authFetch, apiBase, body, signal: controller.signal });
      const draftBody = { ...base, content: content ?? {} };
      const liveBody = { ...base, useLive: true };
      const meta = { key: keyFor(mode, source), steps: script.steps, useAi };

      const work =
        mode === "compare"
          ? Promise.all([ask(draftBody), ask(liveBody)]).then(([draft, live]) => ({ mode, draft, live, marks: compareRuns(draft, live) }))
          : ask(source === "live" ? liveBody : draftBody).then((result) => ({ mode, source, result }));

      const entry = {
        controller,
        mode,
        useAi,
        startedAt: Date.now(),
        labels: script.steps.map(stepLabel),
        promise: work.then((outcome) => ({ ...outcome, ...meta, ranAt: Date.now() })),
      };
      entry.promise
        .then(
          (next) => {
            memory.record = next;
            memory.error = null;
            onRunRef.current?.(next);
          },
          (failure) => {
            controller.abort();
            if (failure?.name !== "AbortError") memory.error = toError(failure, mode);
          }
        )
        .finally(() => {
          if (memory.pending === entry) memory.pending = null;
        });

      memory.pending = entry;
      memory.error = null;
      setError(null);
      setPending(entry);
      setNow(Date.now());
    },
    [apiBase, authFetch, content, issues.length, keyFor, script, useAi]
  );

  // Follow the run still going (also one started before the tab was switched).
  useEffect(() => {
    if (!pending) return undefined;
    let alive = true;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    pending.promise
      .then(
        (next) => {
          if (!alive) return;
          setRecord(next);
          setError(null);
          if (window.matchMedia?.("(max-width: 1023px)").matches) resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        },
        (failure) => {
          if (!alive) return;
          if (failure?.name === "AbortError") toast.message("Test stopped.");
          else setError(toError(failure, pending.mode));
        }
      )
      .finally(() => {
        if (alive) setPending(null);
      });
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [pending]);

  const stop = () => pending?.controller.abort();
  const retry = () => run(error?.mode || record?.mode || "single");

  // "Run all" → Open: the same ready-made script for that service, played again and shown here.
  const openRun = async (row, { useAi: rowAi, source }) => {
    if (memory.pending) return;
    const withAi = llm && rowAi;
    const body = { scenarioId: row.scenarioId, serviceKey: row.serviceKey, useAi: withAi, ...(source === "live" ? { useLive: true } : { content: content ?? {} }) };
    const controller = new AbortController();
    const entry = { controller, mode: "single", useAi: withAi, startedAt: Date.now(), labels: [row.title], promise: null };
    entry.promise = requestSimulation({ authFetch, apiBase, body, signal: controller.signal }).then((result) => {
      const steps = fromApiSteps(result.script);
      const next = { ...script, steps: steps.length ? steps : script.steps, serviceKey: row.serviceKey, source, useAi: rowAi };
      setScript(next);
      return { mode: "single", source, result, steps: next.steps, useAi: withAi, key: keyFor("single", source, next), ranAt: Date.now() };
    });
    entry.promise
      .then(
        (next) => {
          memory.record = next;
          memory.error = null;
        },
        (failure) => {
          if (failure?.name !== "AbortError") memory.error = toError(failure, "single");
        }
      )
      .finally(() => {
        if (memory.pending === entry) memory.pending = null;
      });
    memory.pending = entry;
    memory.error = null;
    setError(null);
    setPending(entry);
    setNow(Date.now());
  };

  // ------------------------------------------------------------------ script actions
  const loadScenario = (scenario) => {
    const steps = fromApiSteps(scenario.steps);
    if (!steps.length) {
      toast.error("This script has no steps the lab can play.");
      return;
    }
    const previous = script;
    setScript((current) => ({
      ...current,
      steps,
      ...(typeof scenario.serviceKey === "string" && services.some((service) => service.key === scenario.serviceKey) ? { serviceKey: scenario.serviceKey } : {}),
    }));
    toast.success(`Loaded “${scenario.title}”`, {
      description: "Press Run test to play it.",
      action: { label: "Undo", onClick: () => setScript(previous) },
    });
  };

  const reset = () => {
    const previous = script;
    setScript((current) => ({ ...current, steps: fromApiSteps([{ action: "start" }]) }));
    toast.message("Script cleared.", { action: { label: "Undo", onClick: () => setScript(previous) } });
  };

  // ------------------------------------------------------------------ result views
  const lab = useMemo(() => {
    const groups = new Map(list(data?.groups).map((group) => [group.id, group.title]));
    const catalog = new Map(list(data?.catalog).map((entry) => [entry.key, { label: entry.label, group: groups.get(entry.group) || "" }]));
    const liveSource = record && record.mode !== "compare" && record.source === "live";
    const settings = liveSource ? data?.live?.content?.settings : content?.settings;
    const bar = Number(settings?.confidence ?? data?.settingsDefaults?.confidence ?? 0.5);
    return {
      openTab: (tab, hint) => onOpenTab?.(tab, hint),
      messageInfo: (key) => catalog.get(key) || null,
      prefixes: taskPrefixes(data?.catalog, content?.messages),
      confidence: Number.isFinite(bar) ? bar : 0.5,
    };
  }, [data?.groups, data?.catalog, data?.live, data?.settingsDefaults, content?.settings, content?.messages, record, onOpenTab]);

  const comparing = record?.mode === "compare";
  const primary = comparing ? record.draft : record?.result || null;
  const secondary = comparing ? record.live : null;
  const shown = comparing && view === "live" ? secondary : primary;
  const stale = Boolean(record && !pending && record.key !== keyFor(record.mode, record.source));
  const elapsed = pending ? Math.max(0, Math.floor((now - pending.startedAt) / 1000)) : 0;

  return (
    <LabContext.Provider value={lab}>
      <div className="mb-6">
        <LabRunAll
          authFetch={authFetch}
          apiBase={apiBase}
          content={content}
          services={services}
          scenarios={scenarios}
          llm={llm}
          hasLive={Boolean(data?.live)}
          source={script.source}
          onOpen={openRun}
        />
      </div>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(300px,370px)_minmax(0,1fr)]">
        <aside aria-label="Script" className="rounded-2xl border bg-card p-4 shadow-sm lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
          <LabScript
            script={script}
            onChange={patchScript}
            services={services}
            scenarios={scenarios}
            llm={llm}
            hasLive={Boolean(data?.live)}
            running={Boolean(pending)}
            issues={issues}
            onLoadScenario={loadScenario}
            onReset={reset}
            onRun={run}
          />
        </aside>

        <section ref={resultsRef} aria-label="What happens" className="min-w-0 scroll-mt-4 space-y-4">
          {pending ? (
            <LabLoadingState labels={pending.labels} elapsed={elapsed} useAi={pending.useAi} comparing={pending.mode === "compare"} onStop={stop} />
          ) : error ? (
            <LabErrorState error={error} onRetry={retry} />
          ) : null}

          {!pending && primary ? (
            <>
              {!comparing && primary.checks?.length ? (
                <ul className="space-y-1 rounded-2xl border bg-card p-4 text-sm shadow-sm" aria-label="Checks of this run">
                  {primary.checks.map((check) => (
                    <li key={check.id} className={check.passed ? "text-muted-foreground" : "font-medium text-rose-700 dark:text-rose-300"}>
                      {check.passed ? "Passed: " : "Failed: "}
                      {check.label}
                      {check.detail ? `. ${check.detail}` : ""}
                    </li>
                  ))}
                </ul>
              ) : null}
              <LabResultsHeader
                record={record}
                shown={shown}
                comparing={comparing}
                marks={record.marks}
                view={view}
                onView={setView}
                filter={filter}
                onFilter={setFilter}
                stale={stale}
                running={Boolean(pending)}
                onRerun={retry}
              />
              <LabPlanCard
                project={shown.project}
                warnings={comparing ? [...new Set([...record.draft.warnings, ...record.live.warnings])] : shown.warnings}
                version={comparing ? (view === "live" ? "live" : "draft") : ""}
              />
              {shown.steps.length ? (
                <div className="rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
                  <LabTimeline primary={primary} secondary={secondary} marks={record.marks} view={view} filter={filter} scriptSteps={record.steps} />
                </div>
              ) : (
                <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">The run finished without any steps to show.</p>
              )}
            </>
          ) : null}

          {!pending && !primary && !error ? <LabEmptyState /> : null}
        </section>
      </div>
    </LabContext.Provider>
  );
}
