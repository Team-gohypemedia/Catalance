import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, Loader2, Play, Plus, Save, Trash2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

// Saved test chats (Bot Control → preview → Saved tests): scripted client chats played through the
// real bot in the preview sandbox, then checked (no question twice, the price range first, the two
// options, the service's payment plan, no experts before payment, Talk to a human, no dashes or
// emojis, the question limit). API: GET/PUT /tests, POST /tests/run (brain/admin-router.js).
// A run uses the same version as the chat preview: your edits (unsaved too) or the live version.
// Tests are saved into the draft and go live with the next publish.

const tempId = () => `test_new_${Math.random().toString(36).slice(2, 10)}`;
const blankTest = (serviceId = "") => ({ id: tempId(), name: "", serviceId, persona: "client", steps: [{ type: "text", text: "" }], reply: "", businessName: "" });
// round 8 (lead): the extra checks a launch test can have (brain/test-chats.js EXPECT_CHECKS).
const EXPECT_LABELS = Object.freeze({
  price_kept: "the same price card with Accept comes back",
  smaller_or_human: "a discount ask gets a smaller start or Talk to a human",
  budget_split: "one service never takes the whole budget",
  within_budget: "the price respects the budget",
  abroad_answer: "a client abroad gets an answer about currency or cards",
});

const comparable = (tests) => JSON.stringify(tests.map(({ id, ...rest }) => ({ id: String(id).startsWith("test_new_") ? "" : id, ...rest })));

function TestEditor({ test, services, onChange, onRemove, maxSteps }) {
  const setStep = (index, patch) => onChange({ steps: test.steps.map((step, i) => (i === index ? { ...step, ...patch } : step)) });
  return (
    <div className="space-y-2 rounded-lg border bg-muted/30 p-3 text-sm">
      <div className="grid gap-2 sm:grid-cols-2">
        <Input value={test.name} onChange={(event) => onChange({ name: event.target.value })} placeholder="Test name" maxLength={80} />
        <select
          value={test.serviceId}
          onChange={(event) => onChange({ serviceId: event.target.value })}
          className="h-9 rounded-md border bg-background px-2 text-sm"
          aria-label="Service"
        >
          <option value="">Choose the service</option>
          {services.map((service) => (
            <option key={service.id} value={service.id}>
              {service.name}
            </option>
          ))}
          {test.serviceId && !services.some((service) => service.id === test.serviceId) ? <option value={test.serviceId}>{test.serviceId} (not in the list)</option> : null}
        </select>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <select value={test.persona} onChange={(event) => onChange({ persona: event.target.value })} className="h-9 rounded-md border bg-background px-2 text-sm" aria-label="Who is chatting">
          <option value="client">Signed-up client</option>
          <option value="new">New number</option>
          {/* round 8 (B1): a number with a live project (checked for: goes to the project, no price, Talk to a human) */}
          <option value="client_live">Client with a running project</option>
          <option value="expert_live">Expert hired on a project</option>
        </select>
        <Input value={test.businessName || ""} onChange={(event) => onChange({ businessName: event.target.value })} placeholder="Business name (asked)" maxLength={80} />
        <Input value={test.reply || ""} onChange={(event) => onChange({ reply: event.target.value })} placeholder="Answer to other questions" maxLength={300} />
      </div>
      {/* round 8 (lead): typed once the price card shows, instead of tapping Accept (senior's launch tests) */}
      <Input
        value={test.afterPrice || ""}
        onChange={(event) => onChange({ afterPrice: event.target.value })}
        placeholder="After the price, client says (optional)" // round 8 (browser): the long hint was cut off
        title="What the client says after the price, for example: Can you do it for 10000?"
        maxLength={300}
        aria-label="What the client says after the price"
      />
      {Array.isArray(test.expect) && test.expect.length ? (
        <p className="text-xs text-muted-foreground">Extra checks: {test.expect.map((id) => EXPECT_LABELS[id] || id).join("; ")}.</p>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-2">
        <Input
          value={test.budget ?? ""}
          onChange={(event) => onChange({ budget: event.target.value.replace(/[^\d]/g, "") })}
          placeholder="Client's budget in ₹ (optional, said in the first message)"
          inputMode="numeric"
          maxLength={10}
          aria-label="Client's budget"
        />
        <select value={test.language || ""} onChange={(event) => onChange({ language: event.target.value || undefined })} className="h-9 rounded-md border bg-background px-2 text-sm" aria-label="Chat language">
          <option value="">Language: from the first message</option>
          <option value="en">Language: English</option>
          <option value="hinglish">Language: Hinglish</option>
          <option value="hi">Language: Hindi</option>
        </select>
      </div>
      <p className="text-xs text-muted-foreground">Steps, in order. After them the test answers on its own up to the proposal.</p>
      {test.steps.map((step, index) => (
        <div key={index} className="flex gap-2">
          <select
            value={step.type}
            onChange={(event) => setStep(index, event.target.value === "tap" ? { type: "tap", button: step.button || "first", text: undefined } : { type: "text", text: step.text || "", button: undefined })}
            className="h-9 w-36 shrink-0 rounded-md border bg-background px-2 text-xs"
            aria-label="Step type"
          >
            <option value="text">Client types</option>
            <option value="tap">Client taps</option>
          </select>
          {step.type === "tap" ? (
            <Input
              value={step.button || "first"}
              onChange={(event) => setStep(index, { button: event.target.value })}
              placeholder='"first" or a button id, e.g. wa_tl:t2'
              className="h-9 text-xs"
            />
          ) : (
            <Input
              value={step.text || ""}
              onChange={(event) => setStep(index, { text: event.target.value })}
              placeholder={index === 0 ? "First message: goal, city, timeline" : "Message"}
              className="h-9 text-xs"
              maxLength={500}
            />
          )}
          <Button
            variant="ghost"
            size="icon"
            className="h-9 w-9 shrink-0"
            onClick={() => onChange({ steps: test.steps.filter((_, i) => i !== index) })}
            disabled={test.steps.length <= 1}
            aria-label="Remove this step"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      ))}
      <div className="flex justify-between">
        <Button variant="ghost" size="sm" onClick={() => onChange({ steps: [...test.steps, { type: "text", text: "" }] })} disabled={test.steps.length >= maxSteps}>
          <Plus className="mr-1.5 h-3.5 w-3.5" />
          Add a step
        </Button>
        <Button variant="ghost" size="sm" className="text-red-600" onClick={onRemove}>
          <Trash2 className="mr-1.5 h-3.5 w-3.5" />
          Delete test
        </Button>
      </div>
    </div>
  );
}

function Transcript({ transcript }) {
  return (
    <div className="max-h-80 space-y-1.5 overflow-y-auto rounded-lg border bg-[#efeae2] p-2 text-xs dark:bg-muted/30">
      {transcript.map((entry, index) => {
        if (entry.from === "client") {
          return (
            <div key={index} className="flex justify-end">
              <div className="max-w-[85%] whitespace-pre-wrap rounded-md bg-[#d9fdd3] px-2 py-1 text-slate-900">{entry.text || entry.buttonId}</div>
            </div>
          );
        }
        const action = entry.message?.interactive?.action || {};
        const choices = [...(action.buttons || []).map((button) => button?.reply?.title), ...(action.sections || []).flatMap((section) => (section.rows || []).map((row) => row.title))].filter(Boolean);
        return (
          <div key={index} className="flex justify-start">
            <div className="max-w-[90%] rounded-md bg-white px-2 py-1 text-slate-900 shadow-sm dark:bg-card dark:text-foreground">
              <p className="whitespace-pre-wrap break-words">{entry.text}</p>
              {choices.length ? <p className="mt-1 text-[11px] text-[#008069]">[{choices.join("] [")}]</p> : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ResultView({ result }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-2">
      <ul className="space-y-1">
        {result.checks.map((check) => (
          <li key={check.id} className="flex items-start gap-1.5 text-xs">
            {check.passed ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" /> : <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" />}
            <span>
              <span className="font-medium">{check.label}</span>
              {check.detail ? <span className="text-muted-foreground">: {check.detail}</span> : null}
            </span>
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => setOpen((value) => !value)} className="flex items-center gap-1 text-xs text-primary hover:underline">
        {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        {open ? "Hide the chat" : `Show the chat (${result.turns} client message${result.turns === 1 ? "" : "s"})`}
      </button>
      {open ? <Transcript transcript={result.transcript || []} /> : null}
    </div>
  );
}

export default function TestChatsPanel({ api, content, source }) {
  const [loading, setLoading] = useState(true);
  const [info, setInfo] = useState({ checks: [], services: [], limits: { tests: 50, steps: 12 }, source: "none", available: true });
  const [tests, setTests] = useState([]);
  const [baseline, setBaseline] = useState("[]");
  const [starter, setStarter] = useState(false);
  const [editing, setEditing] = useState(null); // test id
  const [results, setResults] = useState({}); // id → { status: "running" | "done" | "error", result?, error? }
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState([]);
  const stopRef = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api("/tests");
      const saved = Array.isArray(data?.tests) ? data.tests : [];
      const list = saved.length ? saved : data?.starters || [];
      setInfo({ checks: data?.checks || [], services: data?.services || [], limits: data?.limits || { tests: 50, steps: 12 }, source: data?.source || "none", available: data?.available !== false, message: data?.message || "", launch: Array.isArray(data?.launch) ? data.launch : [] }); // round 8 (lead): launch
      setTests(list);
      setStarter(!saved.length);
      setBaseline(saved.length ? comparable(saved) : "");
    } catch (error) {
      toast.error(error?.message || "Could not load the test chats.");
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = useMemo(() => comparable(tests) !== baseline, [tests, baseline]);
  const serviceName = (id) => info.services.find((service) => service.id === id)?.name || id || "No service";

  const update = (id, patch) => setTests((list) => list.map((test) => (test.id === id ? { ...test, ...patch } : test)));
  const remove = (id) => setTests((list) => list.filter((test) => test.id !== id));
  // round 8 (lead): the senior's launch tests that this list does not have yet (by id).
  const missingLaunch = useMemo(() => (info.launch || []).filter((entry) => !tests.some((test) => test.id === entry.id)), [info.launch, tests]);
  const addLaunch = () => setTests((list) => [...list, ...missingLaunch].slice(0, info.limits?.tests || 50));
  const add = () => {
    const test = blankTest(info.services[0]?.id || "");
    setTests((list) => [...list, test]);
    setEditing(test.id);
  };

  const save = async () => {
    setSaving(true);
    setErrors([]);
    try {
      const clean = tests.map((test) => ({ ...test, id: String(test.id).startsWith("test_new_") ? undefined : test.id }));
      const data = await api("/tests", { method: "PUT", body: { tests: clean } });
      const saved = data?.tests || [];
      setTests(saved);
      setBaseline(comparable(saved));
      setStarter(false);
      setResults({});
      toast.success("Test chats saved in the draft. They go live with the next publish.");
    } catch (error) {
      setErrors(error?.errors || []);
      toast.error(error?.message || "Could not save the test chats.");
    } finally {
      setSaving(false);
    }
  };

  /** One test, in as many requests as it needs (each stays short). */
  const runOne = useCallback(
    async (test) => {
      setResults((current) => ({ ...current, [test.id]: { status: "running" } }));
      try {
        let resume = null;
        for (let request = 0; request < 10; request += 1) {
          const body = { test, resume, ...(source === "live" ? { useLive: true } : { content }) };
          const data = await api("/tests/run", { method: "POST", body });
          if (data?.done) {
            setResults((current) => ({ ...current, [test.id]: { status: "done", result: data.result } }));
            return data.result;
          }
          resume = data?.resume || null;
          if (!resume || stopRef.current) break;
        }
        throw new Error(stopRef.current ? "Stopped." : "The test took too long.");
      } catch (error) {
        setResults((current) => ({ ...current, [test.id]: { status: "error", error: error?.message || "The test did not run." } }));
        return null;
      }
    },
    [api, content, source],
  );

  const runAll = async () => {
    setRunning(true);
    stopRef.current = false;
    let passed = 0;
    let done = 0;
    for (const test of tests) {
      if (stopRef.current) break;
      const result = await runOne(test);
      done += 1;
      if (result?.passed) passed += 1;
    }
    setRunning(false);
    if (done) toast.message(`${passed} of ${done} test chats passed.`);
  };

  const runSingle = async (test) => {
    setRunning(true);
    stopRef.current = false;
    await runOne(test);
    setRunning(false);
  };

  const summary = Object.values(results).filter((entry) => entry.status === "done");
  const passedCount = summary.filter((entry) => entry.result?.passed).length;

  if (loading) {
    return (
      <div className="flex h-40 items-center justify-center text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {starter ? "Starter tests: one per service, then the launch tests (not saved yet). " : `${tests.length} saved test${tests.length === 1 ? "" : "s"}${info.source === "live" ? " (live version)" : ""}. `}
          Runs on {source === "live" ? "the live version" : "your edits"}.
          {summary.length ? ` ${passedCount} of ${summary.length} passed.` : ""}
        </p>
        <div className="flex gap-2">
          {running ? (
            <Button size="sm" variant="outline" onClick={() => (stopRef.current = true)}>
              Stop
            </Button>
          ) : (
            <Button size="sm" onClick={runAll} disabled={!tests.length}>
              <Play className="mr-1.5 h-3.5 w-3.5" />
              Run all
            </Button>
          )}
        </div>
      </div>
      {!info.available ? <p className="text-xs text-amber-700">{info.message || "Saving is not available on this server yet; you can still run the tests."}</p> : null}
      {errors.length ? (
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-red-600">
          {errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      ) : null}

      <div className="max-h-[560px] space-y-2 overflow-y-auto pr-1">
        {tests.map((test) => {
          const state = results[test.id];
          return (
            <div key={test.id} className="space-y-2 rounded-lg border p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{test.name || "Untitled test"}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {serviceName(test.serviceId)} · {test.steps[0]?.text || "(no first message)"}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {state?.status === "running" ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : null}
                  {state?.status === "done" ? (
                    <Badge variant="outline" className={state.result.passed ? "border-emerald-500/40 text-emerald-700" : "border-red-500/40 text-red-700"}>
                      {state.result.passed ? "Passed" : `${state.result.checks.filter((check) => !check.passed).length} failed`}
                    </Badge>
                  ) : null}
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setEditing(editing === test.id ? null : test.id)}>
                    {editing === test.id ? "Done" : "Edit"}
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => runSingle(test)} disabled={running} aria-label="Run this test">
                    <Play className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
              {editing === test.id ? (
                <TestEditor
                  test={test}
                  services={info.services}
                  maxSteps={info.limits?.steps || 12}
                  onChange={(patch) => update(test.id, patch)}
                  onRemove={() => {
                    remove(test.id);
                    setEditing(null);
                  }}
                />
              ) : null}
              {state?.status === "error" ? <p className="text-xs text-red-600">{state.error}</p> : null}
              {state?.status === "done" ? <ResultView result={state.result} /> : null}
            </div>
          );
        })}
        {!tests.length ? <p className="text-sm text-muted-foreground">No test chats. Add one.</p> : null}
      </div>

      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={add} disabled={tests.length >= (info.limits?.tests || 50)}>
          <Plus className="mr-1.5 h-3.5 w-3.5" />
          Add a test
        </Button>
        {missingLaunch.length ? (
          <Button variant="ghost" size="sm" onClick={addLaunch} disabled={tests.length + missingLaunch.length > (info.limits?.tests || 50)}>
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            Add the launch tests ({missingLaunch.length})
          </Button>
        ) : null}
        <Button size="sm" variant={dirty ? "default" : "outline"} onClick={save} disabled={saving || !info.available || (!dirty && !starter)}>
          {saving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1.5 h-3.5 w-3.5" />}
          {starter && !dirty ? "Save these tests" : "Save tests"}
        </Button>
      </div>
    </div>
  );
}
