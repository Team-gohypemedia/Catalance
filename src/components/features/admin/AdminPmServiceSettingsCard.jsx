// Admin → Project Managers → "Per service & capacity" card (round 4).
// - Project manager per service: each Admin → Services service → one project manager account. When a
//   project gets its manager at the start (first payment, website or WhatsApp), the mapped manager wins if
//   they are active and under the max; otherwise the usual rules choose. Each project can still be changed
//   on Admin → Projects → project → Project Manager.
// - Max active projects per manager: blank = no limit. An admin can still assign past it.
// Every save keeps a copy in History; Restore puts one back.
// API: GET /admin/pm-settings, PUT /admin/pm-settings/capacity | /per-service, POST …/restore
// (backend/src/routes/admin-pm-settings.routes.js).

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import History from "lucide-react/dist/esm/icons/history";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw";
import Save from "lucide-react/dist/esm/icons/save";
import Users from "lucide-react/dist/esm/icons/users";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/shared/context/AuthContext";

const API = "/admin/pm-settings";
const AUTOMATIC = "__automatic__";

const formatDateTime = (value) => {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

const sameMap = (left = {}, right = {}) => {
  const a = Object.entries(left).filter(([, v]) => v);
  const b = Object.entries(right).filter(([, v]) => v);
  return a.length === b.length && a.every(([key, value]) => right[key] === value);
};

const HistoryList = ({ title, items, disabled, onRestore }) => (
  <div className="space-y-2 rounded-2xl border border-border bg-muted/20 p-4">
    <p className="text-sm font-semibold text-foreground">{title}</p>
    <p className="text-xs text-muted-foreground">A copy is kept before every save and restore (newest first).</p>
    {items.length === 0 ? (
      <p className="text-sm text-muted-foreground">No copies yet. The first one is kept the next time you save.</p>
    ) : (
      <ul className="divide-y divide-border/60">
        {items.map((version) => (
          <li key={version.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
            <div>
              <p className="font-semibold text-foreground">{version.summary || "Saved settings"}</p>
              <p className="text-xs text-muted-foreground">
                {formatDateTime(version.createdAt)}
                {version.createdByName ? ` by ${version.createdByName}` : ""}
                {version.note ? `: ${version.note}` : ""}
              </p>
            </div>
            <Button variant="outline" size="sm" className="rounded-lg" disabled={disabled} onClick={() => onRestore(version)}>
              <RotateCcw className="mr-1 size-4" />
              Restore
            </Button>
          </li>
        ))}
      </ul>
    )}
  </div>
);

export const AdminPmServiceSettingsCard = () => {
  const { authFetch } = useAuth();
  const [state, setState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [limitInput, setLimitInput] = useState("");
  const [mapDraft, setMapDraft] = useState({});
  const [historyOpen, setHistoryOpen] = useState(null); // "capacity" | "perService" | null
  const [confirm, setConfirm] = useState(null);

  const apply = useCallback((data) => {
    if (!data) return;
    setState(data);
    setLimitInput(data.capacity?.limit === null || data.capacity?.limit === undefined ? "" : String(data.capacity.limit));
    setMapDraft({ ...(data.perService?.map || {}) });
  }, []);

  const request = useCallback(
    async (path, options = {}) => {
      const response = await authFetch(path, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
      const json = await response.json().catch(() => null);
      if (!response.ok) throw new Error(json?.message || "Could not load or save the project manager settings.");
      return json?.data || null;
    },
    [authFetch],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      apply(await request(API));
    } catch (error) {
      toast.error(error?.message || "Could not load the project manager settings.");
    } finally {
      setLoading(false);
    }
  }, [apply, request]);

  useEffect(() => {
    void load();
  }, [load]);

  const services = useMemo(() => (Array.isArray(state?.services) ? state.services : []), [state]);
  const managers = useMemo(() => (Array.isArray(state?.managers) ? state.managers : []), [state]);
  const managerById = useMemo(() => new Map(managers.map((manager) => [manager.id, manager])), [managers]);
  const activeServices = services.filter((service) => service.active || mapDraft[service.id]);

  const trimmedLimit = limitInput.trim();
  const parsedLimit = trimmedLimit === "" ? null : Number(trimmedLimit);
  const limitValid = parsedLimit === null || (Number.isInteger(parsedLimit) && parsedLimit >= 1 && parsedLimit <= 500);
  const currentLimit = state?.capacity?.limit ?? null;
  const limitChanged = limitValid && state && parsedLimit !== currentLimit;
  const mapChanged = state && !sameMap(mapDraft, state.perService?.map || {});

  const askSaveLimit = () => {
    if (!limitValid) {
      toast.error("Enter a whole number from 1 to 500, or leave it blank for no limit.");
      return;
    }
    const words = parsedLimit === null ? "no limit" : `${parsedLimit} active projects`;
    setConfirm({
      title: `Set the max to ${words}?`,
      description: "Automatic assignment stops giving a manager new projects once they reach this number. An admin can still assign more by hand. The current value is kept in History.",
      actionLabel: "Save",
      onConfirm: async () => {
        apply(await request(`${API}/capacity`, { method: "PUT", body: JSON.stringify({ limit: parsedLimit }) }));
        toast.success(`Max active projects saved: ${words}`);
      },
    });
  };

  const askSaveMap = () => {
    const map = Object.fromEntries(Object.entries(mapDraft).filter(([, value]) => value));
    const count = Object.keys(map).length;
    setConfirm({
      title: "Save the project manager for each service?",
      description: `${count} service${count === 1 ? "" : "s"} will get their manager automatically when a new project starts. Running projects keep their manager. The current mapping is kept in History.`,
      actionLabel: "Save",
      onConfirm: async () => {
        apply(await request(`${API}/per-service`, { method: "PUT", body: JSON.stringify({ map }) }));
        toast.success("Project manager per service saved");
      },
    });
  };

  const askRestore = (kind, version) => {
    const path = kind === "capacity" ? `${API}/capacity/restore` : `${API}/per-service/restore`;
    setConfirm({
      title: `Restore "${version.summary || "this version"}"?`,
      description: `Goes back to the copy kept on ${formatDateTime(version.createdAt)}. The current value is kept in History first.`,
      actionLabel: "Restore",
      onConfirm: async () => {
        apply(await request(path, { method: "POST", body: JSON.stringify({ versionId: version.id }) }));
        toast.success("Restored");
      },
    });
  };

  const runConfirm = async () => {
    if (!confirm?.onConfirm) return;
    setSaving(true);
    try {
      await confirm.onConfirm();
      setConfirm(null);
    } catch (error) {
      toast.error(error?.message || "Could not save.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="rounded-[24px] border-border shadow-sm">
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-xl font-bold">
              <Users className="size-5 text-primary" />
              Per service &amp; capacity
            </CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              Who manages each service&apos;s new projects, and how many active projects one manager can run. The AI project manager runs the project day to day; the manager gets conflicts and requests for a real person.
            </p>
          </div>
          {state ? (
            <Badge variant="outline" className="self-start rounded-full px-3 py-1 text-xs">
              Max {currentLimit === null ? "no limit" : `${currentLimit} per manager`}
              {state.capacity?.isDefault ? " (default)" : ""}
            </Badge>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {loading && !state ? (
          <div className="flex justify-center py-6">
            <Loader2 className="size-6 animate-spin text-primary" />
          </div>
        ) : (
          <>
            <section className="space-y-3">
              <div className="grid gap-3 md:grid-cols-[220px_minmax(0,1fr)_auto] md:items-end">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted-foreground" htmlFor="pm-max-active">
                    Max active projects per manager
                  </label>
                  <Input
                    id="pm-max-active"
                    type="number"
                    min={1}
                    max={500}
                    step={1}
                    placeholder="No limit"
                    value={limitInput}
                    onChange={(event) => setLimitInput(event.target.value)}
                    className="h-10 rounded-xl"
                  />
                </div>
                <p className="text-xs text-muted-foreground md:pb-2">
                  Leave blank for no limit. The default is {state?.capacity?.defaultLimit ?? 10}. Automatic assignment skips a manager at the max; an admin can still assign more by hand.
                </p>
                <div className="flex gap-2">
                  <Button onClick={askSaveLimit} disabled={!limitChanged || saving} className="h-10 rounded-xl">
                    <Save className="mr-2 size-4" />
                    Save
                  </Button>
                  <Button variant="outline" onClick={() => setHistoryOpen((open) => (open === "capacity" ? null : "capacity"))} className="h-10 rounded-xl">
                    <History className="mr-2 size-4" />
                    History
                  </Button>
                </div>
              </div>
              {historyOpen === "capacity" ? (
                <HistoryList title="Earlier values" items={state?.capacity?.history || []} disabled={saving} onRestore={(version) => askRestore("capacity", version)} />
              ) : null}
            </section>

            <section className="space-y-3">
              <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                <div>
                  <p className="text-sm font-semibold text-foreground">Project manager per service</p>
                  <p className="text-xs text-muted-foreground">
                    The chosen manager gets the service&apos;s new projects when they are active and under the max. &quot;Automatic&quot; uses the usual rules (budget band, fewest projects). The manager&apos;s WhatsApp comes from their account.
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button onClick={askSaveMap} disabled={!mapChanged || saving} className="h-10 rounded-xl">
                    <Save className="mr-2 size-4" />
                    Save
                  </Button>
                  <Button variant="outline" onClick={() => setHistoryOpen((open) => (open === "perService" ? null : "perService"))} className="h-10 rounded-xl">
                    <History className="mr-2 size-4" />
                    History
                  </Button>
                </div>
              </div>
              {activeServices.length === 0 ? (
                <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">No active services yet. Add them in Admin → Services.</p>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {activeServices.map((service) => {
                    const chosenId = mapDraft[service.id] || "";
                    const chosen = chosenId ? managerById.get(chosenId) : null;
                    return (
                      <div key={service.id} className="flex flex-col gap-2 rounded-xl border p-3">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-medium text-foreground">{service.name}</p>
                          {!service.active ? <Badge variant="secondary">Inactive service</Badge> : null}
                        </div>
                        <Select
                          value={chosenId || AUTOMATIC}
                          onValueChange={(value) => setMapDraft((current) => ({ ...current, [service.id]: value === AUTOMATIC ? "" : value }))}
                        >
                          <SelectTrigger className="h-9 rounded-lg">
                            <SelectValue placeholder="Automatic" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={AUTOMATIC}>Automatic (usual rules)</SelectItem>
                            {managers.map((manager) => (
                              <SelectItem key={manager.id} value={manager.id}>
                                {manager.name} · {manager.runningProjects} active{manager.status !== "ACTIVE" ? " · not active" : ""}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {chosen && chosen.status !== "ACTIVE" ? (
                          <p className="text-xs text-amber-600">This account is not active, so the usual rules choose until it is.</p>
                        ) : chosen?.atCapacity ? (
                          <p className="text-xs text-amber-600">At the max right now: new projects go to the usual rules until a slot frees up.</p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
              {historyOpen === "perService" ? (
                <HistoryList title="Earlier mappings" items={state?.perService?.history || []} disabled={saving} onRestore={(version) => askRestore("perService", version)} />
              ) : null}
            </section>
          </>
        )}
      </CardContent>

      <AlertDialog open={Boolean(confirm)} onOpenChange={(open) => (!open && !saving ? setConfirm(null) : null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirm?.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={saving}
              onClick={(event) => {
                event.preventDefault();
                void runConfirm();
              }}
            >
              {saving ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
              {confirm?.actionLabel || "Confirm"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};

export default AdminPmServiceSettingsCard;
