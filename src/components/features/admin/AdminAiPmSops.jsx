import { useCallback, useEffect, useMemo, useState } from "react";
import ArrowDown from "lucide-react/dist/esm/icons/arrow-down";
import ArrowUp from "lucide-react/dist/esm/icons/arrow-up";
import ClipboardList from "lucide-react/dist/esm/icons/clipboard-list";
import Plus from "lucide-react/dist/esm/icons/plus";
import RefreshCcw from "lucide-react/dist/esm/icons/refresh-ccw";
import Save from "lucide-react/dist/esm/icons/save";
import Trash2 from "lucide-react/dist/esm/icons/trash-2";
import { toast } from "sonner";

import AdminLayout from "./AdminLayout";
import { AdminTopBar } from "./AdminTopBar";
import { SopPhasePaymentNote } from "./ai-pm-sops/SopPhasePaymentNote";
import { useAuth } from "@/shared/context/AuthContext";
import { aiPmApi } from "@/modules/project-manager/services/ai-pm-api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import SopStepClientFields from "./ai-pm-sops/SopStepClientFields";
import { clientFieldsPayload } from "./ai-pm-sops/sop-client-fields";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

const LABEL = "text-[10px] font-black uppercase tracking-widest text-slate-500";
const SERVICE_KEY_PATTERN = /^[a-z0-9_]{2,60}$/;

const uid = (prefix) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const emptyStep = () => ({ id: uid("s"), title: "", doneDefinition: "", typicalDays: 2 });
const emptyPhase = () => ({ id: uid("p"), name: "", steps: [emptyStep()] });

const toDraft = (sop) => ({
  isNew: false,
  serviceKey: sop.serviceKey,
  name: sop.name || "",
  active: sop.active !== false,
  keywordsText: Array.isArray(sop.keywords) ? sop.keywords.join(", ") : "",
  phases: (Array.isArray(sop.phases) ? sop.phases : [])
    .slice()
    .sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0))
    .map((phase) => ({
      ...phase,
      id: String(phase.id),
      name: phase.name || "",
      steps: (Array.isArray(phase.steps) ? phase.steps : []).map((step) => ({
        ...step,
        id: String(step.id),
        title: step.title || "",
        doneDefinition: step.doneDefinition || "",
        typicalDays: step.typicalDays ?? 2,
      })),
    })),
});

const newDraft = () => ({
  isNew: true,
  serviceKey: "",
  name: "",
  active: true,
  keywordsText: "",
  phases: [emptyPhase()],
});

const move = (list, index, delta) => {
  const target = index + delta;
  if (target < 0 || target >= list.length) return list;
  const next = list.slice();
  [next[index], next[target]] = [next[target], next[index]];
  return next;
};

const toPayload = (draft) => ({
  name: draft.name.trim(),
  active: Boolean(draft.active),
  keywords: draft.keywordsText
    .split(",")
    .map((word) => word.trim())
    .filter(Boolean),
  phases: draft.phases.map((phase, index) => {
    const { steps, ...rest } = phase;
    return {
      ...rest,
      name: phase.name.trim(),
      order: index + 1,
      steps: steps.map((step) => {
        const days = Number(step.typicalDays);
        const out = { ...step, title: step.title.trim() };
        const done = String(step.doneDefinition || "").trim();
        if (done) out.doneDefinition = done;
        else delete out.doneDefinition;
        if (Number.isFinite(days) && days >= 1) out.typicalDays = Math.min(30, Math.round(days));
        else delete out.typicalDays;
        delete out.inputDueDays;
        return { ...out, ...clientFieldsPayload(step) }; // WS-B2: what the step needs from the client
      }),
    };
  }),
});

const validate = (draft) => {
  if (draft.isNew && !SERVICE_KEY_PATTERN.test(draft.serviceKey.trim())) {
    return "Service key: 2-60 small letters, numbers or _ (example: website, social_media).";
  }
  if (!draft.name.trim()) return "Write a name for this SOP.";
  if (!draft.phases.length) return "Add at least one phase.";
  for (const phase of draft.phases) {
    if (!phase.name.trim()) return "Every phase needs a name.";
    if (!phase.steps.length) return `Phase "${phase.name}" needs at least one step.`;
    if (phase.steps.some((step) => !step.title.trim())) return `Every step in "${phase.name}" needs a title.`;
  }
  return "";
};

const AdminAiPmSops = () => {
  const { authFetch } = useAuth();
  const [sops, setSops] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedKey, setSelectedKey] = useState("");
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await aiPmApi.listSops(authFetch);
      setSops(Array.isArray(rows) ? rows : []);
      return Array.isArray(rows) ? rows : [];
    } catch (error) {
      toast.error(error?.message || "Could not load SOPs.");
      return [];
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    load();
  }, [load]);

  const selected = useMemo(() => sops.find((sop) => sop.serviceKey === selectedKey) || null, [sops, selectedKey]);

  const open = (sop) => {
    setSelectedKey(sop.serviceKey);
    setDraft(toDraft(sop));
  };

  const update = (patch) => setDraft((current) => ({ ...current, ...patch }));
  const updatePhase = (index, patch) =>
    setDraft((current) => ({
      ...current,
      phases: current.phases.map((phase, i) => (i === index ? { ...phase, ...patch } : phase)),
    }));
  const updateStep = (phaseIndex, stepIndex, patch) =>
    setDraft((current) => ({
      ...current,
      phases: current.phases.map((phase, i) =>
        i === phaseIndex
          ? { ...phase, steps: phase.steps.map((step, j) => (j === stepIndex ? { ...step, ...patch } : step)) }
          : phase
      ),
    }));

  const save = async () => {
    const problem = validate(draft);
    if (problem) {
      toast.error(problem);
      return;
    }
    const key = draft.isNew ? draft.serviceKey.trim() : draft.serviceKey;
    if (draft.isNew && sops.some((sop) => sop.serviceKey === key)) {
      toast.error("An SOP with this service key already exists.");
      return;
    }
    setSaving(true);
    try {
      await aiPmApi.saveSop(authFetch, key, toPayload(draft));
      toast.success("SOP saved.");
      const rows = await load();
      const saved = rows.find((sop) => sop.serviceKey === key);
      if (saved) open(saved);
    } catch (error) {
      toast.error(error?.message || "Could not save the SOP.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!draft || draft.isNew) return;
    setSaving(true);
    try {
      await aiPmApi.deleteSop(authFetch, draft.serviceKey);
      toast.success("SOP deleted.");
      setDraft(null);
      setSelectedKey("");
      setDeleteOpen(false);
      await load();
    } catch (error) {
      toast.error(error?.message || "Could not delete the SOP.");
    } finally {
      setSaving(false);
    }
  };

  const seed = async () => {
    setSeeding(true);
    try {
      const result = await aiPmApi.seedSops(authFetch, false);
      const created = Array.isArray(result?.created) ? result.created.length : 0;
      toast.success(created ? `Added ${created} default SOPs.` : "Default SOPs are already there.");
      await load();
    } catch (error) {
      toast.error(error?.message || "Could not add default SOPs.");
    } finally {
      setSeeding(false);
    }
  };

  return (
    <AdminLayout>
      <div className="relative flex flex-col gap-6 p-6">
        <AdminTopBar label="AI PM SOPs" />

        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">AI Project Manager SOPs</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              The steps the AI project manager follows for each service. It picks the SOP whose keywords match the
              project. A project&apos;s own approved SOP always comes first.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={load} disabled={loading}>
              <RefreshCcw className="mr-1.5 h-3.5 w-3.5" />
              Refresh
            </Button>
            <Button variant="outline" size="sm" onClick={seed} disabled={seeding}>
              <ClipboardList className="mr-1.5 h-3.5 w-3.5" />
              {seeding ? "Adding..." : "Add default SOPs"}
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setSelectedKey("");
                setDraft(newDraft());
              }}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              New SOP
            </Button>
          </div>
        </div>

        <div className="grid items-start gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">SOPs</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {loading && !sops.length ? (
                <p className="text-sm text-muted-foreground">Loading...</p>
              ) : sops.length === 0 ? (
                <p className="text-sm text-muted-foreground">No SOPs yet. Press &quot;Add default SOPs&quot; to start.</p>
              ) : (
                sops.map((sop) => (
                  <button
                    key={sop.serviceKey}
                    type="button"
                    onClick={() => open(sop)}
                    className={`w-full rounded-lg border p-3 text-left transition-colors hover:bg-muted/40 ${
                      sop.serviceKey === selectedKey ? "border-primary bg-primary/5" : "border-border"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium">{sop.name}</span>
                      <Badge variant="outline" className={sop.active ? "bg-emerald-100 text-emerald-700 border-emerald-300" : ""}>
                        {sop.active ? "On" : "Off"}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {sop.serviceKey} · {Array.isArray(sop.phases) ? sop.phases.length : 0} phases
                    </p>
                  </button>
                ))
              )}
            </CardContent>
          </Card>

          {!draft ? (
            <Card>
              <CardContent className="p-10 text-center text-sm text-muted-foreground">
                Pick an SOP on the left to edit it, or press &quot;New SOP&quot;.
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">{draft.isNew ? "New SOP" : `Edit: ${selected?.name || draft.name}`}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="space-y-1">
                    <p className={LABEL}>Service key</p>
                    <Input
                      value={draft.serviceKey}
                      disabled={!draft.isNew}
                      onChange={(e) => update({ serviceKey: e.target.value.toLowerCase() })}
                      placeholder="website"
                      className="h-10"
                    />
                  </div>
                  <div className="space-y-1">
                    <p className={LABEL}>Name</p>
                    <Input value={draft.name} maxLength={160} onChange={(e) => update({ name: e.target.value })} placeholder="Website build" className="h-10" />
                  </div>
                </div>
                <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
                  <div className="space-y-1">
                    <p className={LABEL}>Keywords (comma separated)</p>
                    <Input
                      value={draft.keywordsText}
                      onChange={(e) => update({ keywordsText: e.target.value })}
                      placeholder="website, landing page, wordpress"
                      className="h-10"
                    />
                  </div>
                  <label className="flex h-10 items-center gap-2 text-sm">
                    <Switch checked={draft.active} onCheckedChange={(checked) => update({ active: checked })} />
                    {draft.active ? "In use" : "Not in use"}
                  </label>
                </div>

                <div className="space-y-4">
                  {draft.phases.map((phase, phaseIndex) => (
                    <div key={phase.id} className="rounded-xl border border-border p-4 space-y-3">
                      <div className="flex flex-wrap items-end gap-2">
                        <div className="min-w-[200px] flex-1 space-y-1">
                          <p className={LABEL}>Phase {phaseIndex + 1}</p>
                          <Input value={phase.name} maxLength={160} onChange={(e) => updatePhase(phaseIndex, { name: e.target.value })} placeholder="Design" className="h-9" />
                        </div>
                        <Button type="button" variant="ghost" size="icon" aria-label="Move phase up" disabled={phaseIndex === 0}
                          onClick={() => update({ phases: move(draft.phases, phaseIndex, -1) })}>
                          <ArrowUp className="h-4 w-4" />
                        </Button>
                        <Button type="button" variant="ghost" size="icon" aria-label="Move phase down" disabled={phaseIndex === draft.phases.length - 1}
                          onClick={() => update({ phases: move(draft.phases, phaseIndex, 1) })}>
                          <ArrowDown className="h-4 w-4" />
                        </Button>
                        <Button type="button" variant="ghost" size="icon" aria-label="Remove phase" disabled={draft.phases.length === 1}
                          onClick={() => update({ phases: draft.phases.filter((_, i) => i !== phaseIndex) })}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                      <SopPhasePaymentNote serviceKey={draft.serviceKey} phaseNumber={phaseIndex + 1} phaseCount={draft.phases.length} />

                      <div className="space-y-2">
                        {phase.steps.map((step, stepIndex) => (
                          <div key={step.id} className="grid gap-2 rounded-lg bg-muted/30 p-3 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_90px_auto] md:items-end">
                            <div className="space-y-1">
                              <p className={LABEL}>Step {stepIndex + 1}</p>
                              <Input value={step.title} maxLength={300} onChange={(e) => updateStep(phaseIndex, stepIndex, { title: e.target.value })} placeholder="Make the home page" className="h-9" />
                            </div>
                            <div className="space-y-1">
                              <p className={LABEL}>Done when</p>
                              <Input value={step.doneDefinition} maxLength={600} onChange={(e) => updateStep(phaseIndex, stepIndex, { doneDefinition: e.target.value })} placeholder="Link shared and page opens" className="h-9" />
                            </div>
                            <div className="space-y-1">
                              <p className={LABEL}>Days</p>
                              <Input type="number" min={1} max={30} value={step.typicalDays} onChange={(e) => updateStep(phaseIndex, stepIndex, { typicalDays: e.target.value })} className="h-9" />
                            </div>
                            <div className="flex">
                              <Button type="button" variant="ghost" size="icon" aria-label="Move step up" disabled={stepIndex === 0}
                                onClick={() => updatePhase(phaseIndex, { steps: move(phase.steps, stepIndex, -1) })}>
                                <ArrowUp className="h-4 w-4" />
                              </Button>
                              <Button type="button" variant="ghost" size="icon" aria-label="Move step down" disabled={stepIndex === phase.steps.length - 1}
                                onClick={() => updatePhase(phaseIndex, { steps: move(phase.steps, stepIndex, 1) })}>
                                <ArrowDown className="h-4 w-4" />
                              </Button>
                              <Button type="button" variant="ghost" size="icon" aria-label="Remove step" disabled={phase.steps.length === 1}
                                onClick={() => updatePhase(phaseIndex, { steps: phase.steps.filter((_, j) => j !== stepIndex) })}>
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                            <SopStepClientFields step={step} onChange={(patch) => updateStep(phaseIndex, stepIndex, patch)} />
                          </div>
                        ))}
                        <Button type="button" variant="outline" size="sm" onClick={() => updatePhase(phaseIndex, { steps: [...phase.steps, emptyStep()] })}>
                          <Plus className="mr-1 h-3.5 w-3.5" />
                          Add step
                        </Button>
                      </div>
                    </div>
                  ))}
                  <Button type="button" variant="outline" size="sm" onClick={() => update({ phases: [...draft.phases, emptyPhase()] })}>
                    <Plus className="mr-1 h-3.5 w-3.5" />
                    Add phase
                  </Button>
                </div>

                <p className="text-xs text-muted-foreground">
                  Changes apply to projects started after you save. Projects already running keep their plan; only
                  &quot;Needs the client&quot; and its words reach them, on their next morning run.
                </p>

                <div className="flex flex-wrap justify-between gap-2">
                  {!draft.isNew ? (
                    <Button type="button" variant="outline" className="border-rose-200 text-rose-700 hover:bg-rose-50" disabled={saving} onClick={() => setDeleteOpen(true)}>
                      <Trash2 className="mr-1.5 h-4 w-4" />
                      Delete SOP
                    </Button>
                  ) : (
                    <span />
                  )}
                  <Button type="button" onClick={save} disabled={saving}>
                    <Save className="mr-1.5 h-4 w-4" />
                    {saving ? "Saving..." : "Save SOP"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this SOP?</AlertDialogTitle>
            <AlertDialogDescription>
              New projects will no longer use it. Projects already running keep their plan. You can turn it off
              instead if you may need it later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={saving}
              onClick={(event) => {
                event.preventDefault();
                remove();
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdminLayout>
  );
};

export default AdminAiPmSops;
