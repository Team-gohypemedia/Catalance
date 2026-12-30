// Admin → Payout Requests → "Platform commission" card.
// The percent of each NEW project's price Catalance keeps; the expert gets the rest. Every save keeps
// a copy in History and Restore puts one back. Running and old projects keep the percent they had.
// API: GET/PUT /admin/commission, POST /admin/commission/restore (backend/src/routes/admin-commission.routes.js).

import React, { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import History from "lucide-react/dist/esm/icons/history";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import Percent from "lucide-react/dist/esm/icons/percent";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw";
import Save from "lucide-react/dist/esm/icons/save";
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
import { useAuth } from "@/shared/context/AuthContext";
import { formatINR } from "@/shared/lib/currency";

const COMMISSION_API = "/admin/commission";
const EXAMPLE_PRICE = 10000;

const formatDateTime = (value) => {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

export const AdminCommissionCard = () => {
  const { authFetch } = useAuth();
  const [state, setState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [percentInput, setPercentInput] = useState("");
  const [note, setNote] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [confirm, setConfirm] = useState(null); // { title, description, actionLabel, onConfirm }

  const apply = useCallback((data) => {
    if (!data) return;
    setState(data);
    setPercentInput(String(data.percent ?? ""));
  }, []);

  const request = useCallback(
    async (path, options = {}) => {
      const response = await authFetch(path, {
        ...options,
        headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      });
      const json = await response.json().catch(() => null);
      if (!response.ok) throw new Error(json?.message || "Could not load or save the commission.");
      return json?.data || null;
    },
    [authFetch],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      apply(await request(COMMISSION_API));
    } catch (error) {
      toast.error(error?.message || "Could not load the commission.");
    } finally {
      setLoading(false);
    }
  }, [apply, request]);

  useEffect(() => {
    void load();
  }, [load]);

  const min = state?.min ?? 1;
  const max = state?.max ?? 90;
  const parsed = Number(percentInput);
  const isValid = Number.isInteger(parsed) && parsed >= min && parsed <= max;
  const isChanged = isValid && state && parsed !== state.percent;
  const examplePercent = isValid ? parsed : state?.percent ?? 50;
  const exampleExpert = Math.round((EXAMPLE_PRICE * (100 - examplePercent)) / 100);

  const askSave = () => {
    if (!isValid) {
      toast.error(`Please enter a whole number from ${min} to ${max}.`);
      return;
    }
    setConfirm({
      title: `Change the commission to ${parsed}%?`,
      description: `New projects made from now on use ${parsed}%. Running and old projects keep the commission they had. The current value is kept in History, so this can be undone.`,
      actionLabel: "Save",
      onConfirm: async () => {
        apply(await request(COMMISSION_API, { method: "PUT", body: JSON.stringify({ percent: parsed, note }) }));
        setNote("");
        toast.success(`Commission saved: ${parsed}% for new projects`);
      },
    });
  };

  const askRestore = (version) => {
    setConfirm({
      title: `Restore ${version.percent}%?`,
      description: `The commission goes back to ${version.percent}% (kept on ${formatDateTime(version.createdAt)}). Only new projects use it. The current value is kept in History first.`,
      actionLabel: "Restore",
      onConfirm: async () => {
        apply(await request(`${COMMISSION_API}/restore`, { method: "POST", body: JSON.stringify({ versionId: version.id }) }));
        toast.success(`Commission restored to ${version.percent}%`);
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
      toast.error(error?.message || "Could not save the commission.");
    } finally {
      setSaving(false);
    }
  };

  const history = Array.isArray(state?.history) ? state.history : [];

  return (
    <Card className="rounded-[24px] border-border shadow-sm">
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-xl font-bold">
              <Percent className="size-5 text-primary" />
              Platform commission
            </CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              The part of each new project&apos;s price Catalance keeps. The expert gets the rest. Running and old projects keep the commission they had.
            </p>
          </div>
          {state ? (
            <Badge variant="outline" className="self-start rounded-full px-3 py-1 text-xs">
              Now {state.percent}%{state.isDefault ? " (default)" : ""}
            </Badge>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading && !state ? (
          <div className="flex justify-center py-6">
            <Loader2 className="size-6 animate-spin text-primary" />
          </div>
        ) : (
          <>
            <div className="grid gap-3 md:grid-cols-[160px_minmax(0,1fr)_auto] md:items-end">
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted-foreground" htmlFor="commission-percent">
                  Commission (%)
                </label>
                <Input
                  id="commission-percent"
                  type="number"
                  min={min}
                  max={max}
                  step={1}
                  value={percentInput}
                  onChange={(event) => setPercentInput(event.target.value)}
                  className="h-10 rounded-xl"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted-foreground" htmlFor="commission-note">
                  Why (optional)
                </label>
                <Input
                  id="commission-note"
                  type="text"
                  maxLength={160}
                  placeholder="e.g. New pricing from January"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  className="h-10 rounded-xl"
                />
              </div>
              <div className="flex gap-2">
                <Button onClick={askSave} disabled={!isChanged || saving} className="h-10 rounded-xl">
                  <Save className="mr-2 size-4" />
                  Save
                </Button>
                <Button variant="outline" onClick={() => setHistoryOpen((open) => !open)} className="h-10 rounded-xl">
                  <History className="mr-2 size-4" />
                  History
                </Button>
              </div>
            </div>

            <p className="text-xs text-muted-foreground">
              {isValid
                ? `Example: on a ${formatINR(EXAMPLE_PRICE)} project the expert gets ${formatINR(exampleExpert)} and Catalance keeps ${formatINR(EXAMPLE_PRICE - exampleExpert)}.`
                : `Enter a whole number from ${min} to ${max}. The default is ${state?.defaultPercent ?? 50}%.`}
            </p>

            {historyOpen ? (
              <div className="space-y-2 rounded-2xl border border-border bg-muted/20 p-4">
                <p className="text-sm font-semibold text-foreground">Earlier values</p>
                <p className="text-xs text-muted-foreground">A copy is kept before every save and restore (newest first).</p>
                {history.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No copies yet. The first one is kept the next time you save.</p>
                ) : (
                  <ul className="divide-y divide-border/60">
                    {history.map((version) => (
                      <li key={version.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                        <div>
                          <p className="font-semibold text-foreground">{version.percent}%</p>
                          <p className="text-xs text-muted-foreground">
                            {formatDateTime(version.createdAt)}
                            {version.createdByName ? ` by ${version.createdByName}` : ""}
                            {version.note ? `: ${version.note}` : ""}
                          </p>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          className="rounded-lg"
                          disabled={saving || version.percent === state?.percent}
                          onClick={() => askRestore(version)}
                        >
                          <RotateCcw className="mr-1 size-4" />
                          Restore
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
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

export default AdminCommissionCard;
