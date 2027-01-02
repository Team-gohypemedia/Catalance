// Admin → Expert rules (round 4, C1). Three admin controls, each with Save, History and Restore:
//   1. "Profile needed before approval": bio, minimum work samples and skills (used by Approve account in
//      Admin → Approvals and Approve in Admin → Freelancer onboarding; new approvals only).
//   2. "Matching rules" for the WhatsApp expert cards: factors on/off, their order or weights, internal team
//      first, hide experts above the price, how many experts to show. Plus "Why shown": the reasons saved for
//      each expert the bot showed (lead events "experts_shown").
//   3. "Internal team": the expert accounts that are Catalance team members.
// API: backend/src/routes/admin-experts.routes.js (GET/PUT /admin/experts/profile-rules | /matching-rules,
// POST …/restore, GET /admin/experts/matching-rules/shown, GET/POST /admin/experts/internal-team).

import React, { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import ArrowDown from "lucide-react/dist/esm/icons/arrow-down";
import ArrowUp from "lucide-react/dist/esm/icons/arrow-up";
import History from "lucide-react/dist/esm/icons/history";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw";
import Save from "lucide-react/dist/esm/icons/save";
import Trash2 from "lucide-react/dist/esm/icons/trash-2";
import UserPlus from "lucide-react/dist/esm/icons/user-plus";

import AdminLayout from "./AdminLayout";
import { AdminTopBar } from "./AdminTopBar";
import { useAuth } from "@/shared/context/AuthContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import ExpertProfileReminderCard from "./admin-ops/ExpertProfileReminderCard"; // round 8 (P3)
import { Switch } from "@/components/ui/switch";

const API = "/admin/experts";

const formatDateTime = (value) => {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};
const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const readJson = async (res) => res.json().catch(() => null);
const errorText = (payload, fallback) =>
  payload?.errors?.length ? payload.errors.map((entry) => entry.message).join(". ") : payload?.message || fallback;

/** Load / Save / Restore of one setting (GET path, PUT path { rules }, POST path/restore { versionId }). */
function useSetting(path) {
  const { authFetch } = useAuth();
  const [state, setState] = useState(null);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);

  const apply = (data) => {
    setState(data);
    setDraft(clone(data?.rules));
  };
  const load = useCallback(async () => {
    try {
      const res = await authFetch(`${API}/${path}`);
      const payload = await readJson(res);
      if (!res.ok) throw new Error(errorText(payload, "Could not load the setting."));
      apply(payload?.data);
    } catch (error) {
      toast.error(error?.message || "Could not load the setting.");
    }
  }, [authFetch, path]);
  useEffect(() => {
    void load();
  }, [load]);

  const send = async (method, url, body, success) => {
    setBusy(true);
    try {
      const res = await authFetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const payload = await readJson(res);
      if (!res.ok) throw new Error(errorText(payload, "Could not save."));
      apply(payload?.data);
      toast.success(success);
    } catch (error) {
      toast.error(error?.message || "Could not save.");
    } finally {
      setBusy(false);
    }
  };
  const save = () => send("PUT", `${API}/${path}`, { rules: draft }, "Saved. The old value is kept in History.");
  const restore = (versionId) => send("POST", `${API}/${path}/restore`, { versionId }, "Restored. The value before it is kept in History.");
  const dirty = state && draft && !same(state.rules, draft);
  return { state, draft, setDraft, busy, save, restore, dirty, reset: () => setDraft(clone(state?.rules)), useDefaults: () => setDraft(clone(state?.defaults)) };
}

function HistoryList({ history, historyError, busy, onRestore }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-2">
      <Button variant="outline" size="sm" onClick={() => setOpen((value) => !value)}>
        <History className="mr-2 size-4" />
        History
      </Button>
      {open ? (
        historyError ? (
          <p className="text-sm text-muted-foreground">{historyError}</p>
        ) : !history?.length ? (
          <p className="text-sm text-muted-foreground">No saved copies yet. Each save keeps the value before it here.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {history.map((version) => (
              <li key={version.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span>
                  {formatDateTime(version.createdAt)} <span className="text-muted-foreground">· {version.note || "Copy"}</span>
                </span>
                <Button variant="outline" size="sm" disabled={busy} onClick={() => onRestore(version.id)}>
                  <RotateCcw className="mr-1.5 size-3.5" />
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </div>
  );
}

function SaveBar({ setting, note }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
      <div className="text-xs text-muted-foreground">
        {setting.state?.saved ? `Last saved ${formatDateTime(setting.state.updatedAt)}` : "Not saved yet: the defaults are used."} {note}
      </div>
      <div className="flex gap-2">
        <Button variant="ghost" size="sm" disabled={setting.busy} onClick={setting.useDefaults}>
          Use defaults
        </Button>
        <Button variant="outline" size="sm" disabled={setting.busy || !setting.dirty} onClick={setting.reset}>
          Undo changes
        </Button>
        <Button size="sm" disabled={setting.busy || !setting.dirty} onClick={setting.save}>
          {setting.busy ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}
          Save
        </Button>
      </div>
    </div>
  );
}

function NumberField({ id, label, hint, value, onChange, min = 0, max = 100 }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="number" min={min} max={max} value={value ?? ""} onChange={(event) => onChange(event.target.value === "" ? "" : Number(event.target.value))} className="w-32" />
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function SwitchRow({ id, label, hint, checked, onCheckedChange }) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
      <div>
        <Label htmlFor={id}>{label}</Label>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      <Switch id={id} checked={Boolean(checked)} onCheckedChange={onCheckedChange} />
    </div>
  );
}

function ProfileRulesCard() {
  const setting = useSetting("profile-rules");
  const draft = setting.draft;
  const set = (key, value) => setting.setDraft((current) => ({ ...current, [key]: value }));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Profile needed before approval</CardTitle>
        <CardDescription>
          Approve account (Admin → Approvals) and Approve (Admin → Freelancer onboarding) need these. Only new approvals are checked; approved experts are not touched.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!draft ? (
          <Loader2 className="size-5 animate-spin text-primary" />
        ) : (
          <>
            <SwitchRow id="profile-enabled" label="Check the profile before approval" checked={draft.enabled} onCheckedChange={(value) => set("enabled", value)} />
            <SwitchRow id="profile-bio" label="A bio is needed" checked={draft.requireBio} onCheckedChange={(value) => set("requireBio", value)} />
            <div className="grid gap-4 md:grid-cols-3">
              <NumberField id="profile-bio-chars" label="Bio: at least (characters)" value={draft.minBioChars} min={1} max={2000} onChange={(value) => set("minBioChars", value)} />
              <NumberField id="profile-samples" label="Work samples: at least" hint="Portfolio items and case studies" value={draft.minWorkSamples} max={20} onChange={(value) => set("minWorkSamples", value)} />
              <NumberField id="profile-skills" label="Skills: at least" value={draft.minSkills} max={50} onChange={(value) => set("minSkills", value)} />
            </div>
            <SaveBar setting={setting} />
            <HistoryList history={setting.state?.history} historyError={setting.state?.historyError} busy={setting.busy} onRestore={setting.restore} />
          </>
        )}
      </CardContent>
    </Card>
  );
}

function MatchingRulesCard() {
  const setting = useSetting("matching-rules");
  const draft = setting.draft;
  const factorInfo = Object.fromEntries((setting.state?.factors || []).map((factor) => [factor.key, factor]));
  const set = (key, value) => setting.setDraft((current) => ({ ...current, [key]: value }));
  const setFactor = (index, patch) =>
    setting.setDraft((current) => ({ ...current, factors: current.factors.map((factor, i) => (i === index ? { ...factor, ...patch } : factor)) }));
  const move = (index, step) =>
    setting.setDraft((current) => {
      const factors = [...current.factors];
      const target = index + step;
      if (target < 0 || target >= factors.length) return current;
      [factors[index], factors[target]] = [factors[target], factors[index]];
      return { ...current, factors };
    });
  const weights = draft?.mode === "weights";
  return (
    <Card>
      <CardHeader>
        <CardTitle>Matching rules (WhatsApp expert cards)</CardTitle>
        <CardDescription>
          How the experts shown after payment are ordered. The defaults are the rule used so far: price fits first, then service, skills and past work, rating and reviews. Pending experts are never shown.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!draft ? (
          <Loader2 className="size-5 animate-spin text-primary" />
        ) : (
          <>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label>How the factors count</Label>
                <Select value={draft.mode} onValueChange={(value) => set("mode", value)}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="order">In this order (the first decides, the next breaks ties)</SelectItem>
                    <SelectItem value="weights">By weight (one score out of 100)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <NumberField
                id="match-count"
                label="How many experts to show"
                hint={`1 to ${setting.state?.maxShown || 5}. Once saved here it replaces Bot Control → Experts shown.`}
                value={draft.showCount}
                min={1}
                max={setting.state?.maxShown || 5}
                onChange={(value) => set("showCount", value)}
              />
            </div>
            <div className="space-y-2">
              {draft.factors.map((factor, index) => (
                <div key={factor.key} className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
                  <div className="flex flex-col">
                    <Button variant="ghost" size="sm" className="h-6 w-6 p-0" disabled={index === 0} onClick={() => move(index, -1)} title="Move up">
                      <ArrowUp className="size-4" />
                    </Button>
                    <Button variant="ghost" size="sm" className="h-6 w-6 p-0" disabled={index === draft.factors.length - 1} onClick={() => move(index, 1)} title="Move down">
                      <ArrowDown className="size-4" />
                    </Button>
                  </div>
                  <Badge variant="outline">{index + 1}</Badge>
                  <div className="min-w-48 flex-1">
                    <p className="text-sm font-medium">{factorInfo[factor.key]?.label || factor.key}</p>
                    <p className="text-xs text-muted-foreground">{factorInfo[factor.key]?.hint}</p>
                  </div>
                  {weights ? (
                    <div className="flex items-center gap-2">
                      <Label htmlFor={`weight-${factor.key}`} className="text-xs">Weight</Label>
                      <Input id={`weight-${factor.key}`} type="number" min={0} max={100} className="w-20" value={factor.weight} onChange={(event) => setFactor(index, { weight: event.target.value === "" ? "" : Number(event.target.value) })} />
                    </div>
                  ) : null}
                  <Switch checked={factor.on} onCheckedChange={(value) => setFactor(index, { on: value })} aria-label={`Use ${factorInfo[factor.key]?.label || factor.key}`} />
                </div>
              ))}
            </div>
            <SwitchRow id="match-internal" label="Internal team first" hint="Experts on the internal team list (below) come before everyone else." checked={draft.internalTeamFirst} onCheckedChange={(value) => set("internalTeamFirst", value)} />
            <SwitchRow id="match-price" label="Hide experts above the price" hint="An expert whose own price is above the offer for the client's amount is not shown (the rule so far)." checked={draft.hideAbovePrice} onCheckedChange={(value) => set("hideAbovePrice", value)} />
            <SaveBar setting={setting} note="New expert lists use it within a minute." />
            <HistoryList history={setting.state?.history} historyError={setting.state?.historyError} busy={setting.busy} onRestore={setting.restore} />
          </>
        )}
      </CardContent>
    </Card>
  );
}

function WhyShownCard() {
  const { authFetch } = useAuth();
  const [events, setEvents] = useState(null);
  const [projectId, setProjectId] = useState("");
  const load = useCallback(
    async (project = "") => {
      try {
        const query = new URLSearchParams({ limit: "20" });
        if (project) query.set("projectId", project);
        const res = await authFetch(`${API}/matching-rules/shown?${query.toString()}`);
        const payload = await readJson(res);
        if (!res.ok) throw new Error(errorText(payload, "Could not load."));
        setEvents(payload?.data?.events || []);
      } catch (error) {
        setEvents([]);
        toast.error(error?.message || "Could not load.");
      }
    },
    [authFetch],
  );
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Why shown</CardTitle>
        <CardDescription>The experts the WhatsApp bot showed (or sent the project to), newest first, with the reasons for each. Only admin sees this.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void load(projectId.trim());
          }}
        >
          <Input value={projectId} onChange={(event) => setProjectId(event.target.value)} placeholder="Project id (optional)" className="w-72" />
          <Button type="submit" variant="outline">Show</Button>
        </form>
        {events === null ? (
          <Loader2 className="size-5 animate-spin text-primary" />
        ) : events.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing yet. Reasons are saved from now on, each time experts are shown.</p>
        ) : (
          <div className="space-y-3">
            {events.map((event) => (
              <div key={event.id} className="rounded-lg border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-medium">
                    {event.leadName || "WhatsApp lead"} {event.projectId ? <a className="text-primary underline" href={`/admin/projects/${event.projectId}`}>project</a> : null}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {formatDateTime(event.createdAt)} · {event.mode === "weights" ? "by weight" : "in order"}
                  </span>
                </div>
                <ol className="mt-2 space-y-1.5">
                  {event.experts.map((expert) => (
                    <li key={expert.freelancerId} className="text-sm">
                      <span className="font-medium">{expert.position}. {expert.name}</span>
                      {expert.score !== undefined ? <span className="ml-2 text-xs text-muted-foreground">score {expert.score}</span> : null}
                      <p className="text-xs text-muted-foreground">{(expert.whyShown || []).join(" · ")}</p>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function InternalTeamCard() {
  const { authFetch } = useAuth();
  const [state, setState] = useState(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const res = await authFetch(`${API}/internal-team`);
    const payload = await readJson(res);
    if (res.ok) setState(payload?.data || null);
    else toast.error(errorText(payload, "Could not load the internal team."));
  }, [authFetch]);
  useEffect(() => {
    void load();
  }, [load]);
  const send = async (url, body, success) => {
    setBusy(true);
    try {
      const res = await authFetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const payload = await readJson(res);
      if (!res.ok) throw new Error(errorText(payload, "Could not save."));
      setState(payload?.data || null);
      toast.success(success);
      return true;
    } catch (error) {
      toast.error(error?.message || "Could not save.");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Internal team</CardTitle>
        <CardDescription>Expert accounts that are Catalance team members. Used by “Internal team first” above.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <form
          className="flex gap-2"
          onSubmit={async (event) => {
            event.preventDefault();
            if (email.trim() && (await send(`${API}/internal-team`, { email: email.trim(), on: true }, "Added to the internal team"))) setEmail("");
          }}
        >
          <Input value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Expert account email" className="w-72" />
          <Button type="submit" variant="outline" disabled={busy || !email.trim()}>
            <UserPlus className="mr-2 size-4" />
            Add
          </Button>
        </form>
        {!state ? (
          <Loader2 className="size-5 animate-spin text-primary" />
        ) : state.experts.length === 0 ? (
          <p className="text-sm text-muted-foreground">No one on the internal team yet.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {state.experts.map((expert) => (
              <li key={expert.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span>
                  {expert.fullName || expert.id} <span className="text-muted-foreground">{expert.email || ""}</span>
                </span>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => send(`${API}/internal-team`, { userId: expert.id, on: false }, "Removed from the internal team")} title="Remove">
                  <Trash2 className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <HistoryList history={state?.history} historyError={state?.historyError} busy={busy} onRestore={(versionId) => send(`${API}/internal-team/restore`, { versionId }, "Restored")} />
      </CardContent>
    </Card>
  );
}

export default function AdminExpertRules() {
  return (
    <AdminLayout>
      <div className="relative flex flex-col gap-6 p-6">
        <AdminTopBar label="Expert rules" />
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Expert rules</h1>
          <p className="mt-2 text-muted-foreground">
            What a profile needs before approval, how experts are matched and shown, and who is on the internal team. Every save keeps a copy in History.
          </p>
        </div>
        <ProfileRulesCard />
        <MatchingRulesCard />
        <WhyShownCard />
        <InternalTeamCard />
        <ExpertProfileReminderCard />
      </div>
    </AdminLayout>
  );
}
