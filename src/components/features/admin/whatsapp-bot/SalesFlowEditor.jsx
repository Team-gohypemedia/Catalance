import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, History, Loader2, RotateCcw, Save } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/shared/context/AuthContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

// Bot Control → Sales flow (round 4): what the bot does after the questions, in the admin's order:
// the one price, Accept, the proposal, the payment link. Each step can be switched off (the questions
// and the payment link can't both be off) and has its own words and button label in English and
// Hinglish (empty = the bot's own text, shown greyed). Saved on its own, with History and Restore.
// Backend: backend/src/modules/whatsapp-agent/sales-flow-router.js.
const API = "/whatsapp-agent/sales-flow/admin";
const LANGUAGES = [
  { key: "en", label: "English" },
  { key: "hinglish", label: "Hinglish" },
];
const STEP_HELP = {
  questions: "The service questions (Questions tab). Always the first step when on.",
  price: "One message: the short summary, ONE price, what's included and the usual time.",
  accept: "The [Accept ₹X] button. Only after Accept is the proposal written with that price.",
  proposal: "The proposal is written and saved with the one price (one price block, no options).",
  payment: "The payment link for the first part of the project's payment plan. Nothing is sent after it.",
};

const clone = (value) => JSON.parse(JSON.stringify(value));
const formatWhen = (value) => {
  try {
    return new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
  } catch {
    return String(value || "");
  }
};

export default function SalesFlowEditor() {
  const { authFetch } = useAuth();
  const call = useCallback(
    async (path = "", { method = "GET", body } = {}) => {
      const res = await authFetch(`${API}${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
      let json = null;
      try {
        json = await res.json();
      } catch {
        json = null;
      }
      if (!res.ok) {
        const error = new Error(json?.message || `Request failed (${res.status})`);
        error.errors = Array.isArray(json?.errors) ? json.errors : [];
        throw error;
      }
      return json?.data;
    },
    [authFetch],
  );

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saved, setSaved] = useState(null);
  const [flow, setFlow] = useState(null);
  const [meta, setMeta] = useState({ steps: [], builtIn: {}, defaults: null });
  const [errors, setErrors] = useState([]);
  const [busy, setBusy] = useState("");
  const [versions, setVersions] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const data = await call("");
      setSaved(data.flow);
      setFlow(clone(data.flow));
      setMeta({ steps: data.steps || [], builtIn: data.builtIn || {}, defaults: data.defaults || null });
      setErrors([]);
    } catch (error) {
      setLoadError(error.message || "The sales flow did not load.");
    } finally {
      setLoading(false);
    }
  }, [call]);

  useEffect(() => {
    load();
  }, [load]);

  const changed = useMemo(() => Boolean(flow && saved && JSON.stringify(flow) !== JSON.stringify(saved)), [flow, saved]);
  const stepMeta = useCallback((key) => meta.steps.find((step) => step.key === key) || { key, label: key, fields: {} }, [meta.steps]);

  // The same rules as the server (sales-flow-settings.js validateSalesFlow), shown before saving.
  const localErrors = useMemo(() => {
    if (!flow) return [];
    const steps = flow.steps || [];
    const on = (key) => steps.find((step) => step.key === key)?.enabled;
    const at = (key) => steps.findIndex((step) => step.key === key);
    const list = [];
    if (!on("questions") && !on("payment")) list.push("Questions and Payment link can't both be off.");
    if (on("questions") && steps.filter((step) => step.enabled)[0]?.key !== "questions") list.push("Questions must be the first step.");
    if (on("accept") && !on("price")) list.push("Accept needs the Price step: switch Price on, or Accept off.");
    if (on("accept") && on("price") && at("accept") < at("price")) list.push("Accept must come after Price.");
    if (on("payment") && steps.filter((step) => step.enabled).at(-1)?.key !== "payment") list.push("Payment link must be the last step that is on.");
    return list;
  }, [flow]);

  const updateStep = (index, patch) => {
    setFlow((current) => {
      const next = clone(current);
      next.steps[index] = { ...next.steps[index], ...patch };
      return next;
    });
  };
  const move = (index, delta) => {
    setFlow((current) => {
      const next = clone(current);
      const target = index + delta;
      if (target < 0 || target >= next.steps.length) return current;
      [next.steps[index], next.steps[target]] = [next.steps[target], next.steps[index]];
      return next;
    });
  };
  const setWords = (index, field, lang, value) => {
    setFlow((current) => {
      const next = clone(current);
      next.steps[index][field] = { ...(next.steps[index][field] || {}), [lang]: value };
      return next;
    });
  };

  const save = async () => {
    setBusy("save");
    setErrors([]);
    try {
      const data = await call("", { method: "PUT", body: { value: flow } });
      setSaved(data.flow);
      setFlow(clone(data.flow));
      setVersions(null);
      toast.success("Sales flow saved. The bot uses it within 30 seconds.");
    } catch (error) {
      setErrors(error.errors?.length ? error.errors : [error.message]);
      toast.error(error.message || "The sales flow was not saved.");
    } finally {
      setBusy("");
    }
  };

  const reset = async () => {
    if (!window.confirm("Go back to the built-in sales flow? The current one is kept in History.")) return;
    setBusy("reset");
    try {
      const data = await call("/reset", { method: "POST" });
      setSaved(data.flow);
      setFlow(clone(data.flow));
      setVersions(null);
      toast.success("Back to the built-in sales flow.");
    } catch (error) {
      toast.error(error.message || "Could not reset.");
    } finally {
      setBusy("");
    }
  };

  const showHistory = async () => {
    setBusy("history");
    try {
      const data = await call("/versions");
      setVersions(data.versions || []);
    } catch (error) {
      toast.error(error.message || "History is not available.");
    } finally {
      setBusy("");
    }
  };

  const restore = async (id) => {
    if (!window.confirm("Restore this saved copy? The current flow is kept in History first.")) return;
    setBusy(`restore:${id}`);
    try {
      const data = await call(`/versions/${encodeURIComponent(id)}/restore`, { method: "POST" });
      setSaved(data.flow);
      setFlow(clone(data.flow));
      setVersions(null);
      toast.success("Saved copy restored.");
    } catch (error) {
      setErrors(error.errors?.length ? error.errors : [error.message]);
      toast.error(error.message || "Could not restore.");
    } finally {
      setBusy("");
    }
  };

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading the sales flow...
        </CardContent>
      </Card>
    );
  }
  if (loadError || !flow) {
    return (
      <Card>
        <CardContent className="space-y-3 p-6 text-sm">
          <p className="text-destructive">{loadError || "The sales flow did not load."}</p>
          <Button variant="outline" size="sm" onClick={load}>
            Try again
          </Button>
        </CardContent>
      </Card>
    );
  }

  const shownErrors = errors.length ? errors : localErrors;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="text-lg">Sales flow</CardTitle>
            <CardDescription>
              {"What the bot does after the questions, in this order. Switch a step off to skip it. Leave a text empty to use the bot's own words (shown in grey). Words in {curly brackets} are filled in by the bot. Hindi chats use the Messages texts."}
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={showHistory} disabled={Boolean(busy)}>
              {busy === "history" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <History className="mr-1 h-4 w-4" />}
              History
            </Button>
            <Button variant="outline" size="sm" onClick={reset} disabled={Boolean(busy)}>
              <RotateCcw className="mr-1 h-4 w-4" />
              Reset
            </Button>
            <Button size="sm" onClick={save} disabled={Boolean(busy) || !changed || localErrors.length > 0}>
              {busy === "save" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />}
              Save
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {shownErrors.length ? (
          <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            {shownErrors.map((error) => (
              <p key={error}>{error}</p>
            ))}
          </div>
        ) : null}

        {versions ? (
          <div className="rounded-lg border p-3">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-sm font-medium">Saved copies</p>
              <Button variant="ghost" size="sm" onClick={() => setVersions(null)}>
                Close
              </Button>
            </div>
            {versions.length ? (
              <ul className="space-y-2">
                {versions.map((version) => (
                  <li key={version.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span>
                      {formatWhen(version.createdAt)}
                      {version.note ? <span className="ml-2 text-muted-foreground">{version.note}</span> : null}
                    </span>
                    <Button variant="outline" size="sm" onClick={() => restore(version.id)} disabled={Boolean(busy)}>
                      {busy === `restore:${version.id}` ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
                      Restore
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No saved copies yet. A copy is kept each time you save.</p>
            )}
          </div>
        ) : null}

        <ol className="space-y-3">
          {flow.steps.map((step, index) => {
            const info = stepMeta(step.key);
            const fields = Object.entries(info.fields || {});
            return (
              <li key={step.key} className={`rounded-lg border p-3 ${step.enabled ? "" : "opacity-70"}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge variant="outline">{index + 1}</Badge>
                    <span className="font-medium">{info.label || step.key}</span>
                    {!step.enabled ? <Badge variant="secondary">Off</Badge> : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button variant="ghost" size="icon" aria-label="Move up" onClick={() => move(index, -1)} disabled={index === 0}>
                      <ArrowUp className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" aria-label="Move down" onClick={() => move(index, 1)} disabled={index === flow.steps.length - 1}>
                      <ArrowDown className="h-4 w-4" />
                    </Button>
                    <Label htmlFor={`sales-step-${step.key}`} className="text-sm text-muted-foreground">
                      On
                    </Label>
                    <Switch id={`sales-step-${step.key}`} checked={step.enabled} onCheckedChange={(checked) => updateStep(index, { enabled: checked })} />
                  </div>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{STEP_HELP[step.key] || ""}</p>
                {fields.length ? (
                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                    {fields.map(([field, spec]) =>
                      LANGUAGES.map((lang) => {
                        const builtIn = meta.builtIn?.[spec.key]?.[lang.key] || "";
                        const value = step[field]?.[lang.key] || "";
                        const id = `sales-${step.key}-${field}-${lang.key}`;
                        const long = field === "text";
                        return (
                          <div key={id} className="space-y-1">
                            <Label htmlFor={id} className="text-xs">
                              {spec.label} ({lang.label})
                              {spec.vars?.length ? <span className="ml-1 text-muted-foreground">{spec.vars.map((v) => `{${v}}`).join(" ")}</span> : null}
                            </Label>
                            {long ? (
                              <Textarea id={id} rows={3} value={value} maxLength={spec.max} placeholder={builtIn} onChange={(event) => setWords(index, field, lang.key, event.target.value)} />
                            ) : (
                              <Input id={id} value={value} maxLength={spec.max} placeholder={builtIn} onChange={(event) => setWords(index, field, lang.key, event.target.value)} />
                            )}
                            <p className="text-right text-[11px] text-muted-foreground">
                              {value.length}/{spec.max}
                            </p>
                          </div>
                        );
                      }),
                    )}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}
