// Admin → AI Usage → "Cost and budget" (round 4, E2): the month's AI cost against the monthly budget,
// cost per feature and month, and the settings: the per-model rate table (USD per 1M input / output
// tokens), the USD → INR rate, the monthly budget and its alerts (80% / 100%: email + team alert).
// Old calls saved with cost 0 are counted with a cost recalculated from their tokens (marked "recalc.").
// API: GET/PUT /admin/ai-cost, POST /admin/ai-cost/restore (backend/src/routes/admin-ops.routes.js).

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import Plus from "lucide-react/dist/esm/icons/plus";
import Save from "lucide-react/dist/esm/icons/save";
import Trash2 from "lucide-react/dist/esm/icons/trash-2";

import { useAuth } from "@/shared/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SettingHistory } from "./admin-ops/admin-ops-shared";
import { formatDateTime, requestJson } from "./admin-ops/admin-ops-api";

const inr = (value) => `INR ${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

const toDraft = (settings) => ({
  usdToInr: String(settings?.usdToInr ?? 85),
  defaultInput: String(settings?.defaultRate?.input ?? 2.5),
  defaultOutput: String(settings?.defaultRate?.output ?? 10),
  rates: (settings?.rates || []).map((row) => ({ model: row.model, input: String(row.input), output: String(row.output) })),
  monthlyBudgetInr: settings?.monthlyBudgetInr ? String(settings.monthlyBudgetInr) : "",
  alertAt: (settings?.alertAt || [80, 100]).join(", "),
  alertEmails: (settings?.alertEmails || []).join(", "),
  teamAlert: settings?.teamAlert !== false,
});

const AdminAiCostPanel = () => {
  const { authFetch } = useAuth();
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState("");

  const apply = useCallback((next) => {
    setData(next);
    setDraft(toDraft(next?.settings));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      apply(await requestJson(authFetch, "/admin/ai-cost?months=6"));
    } catch (error) {
      toast.error(error.message);
    } finally {
      setLoading(false);
    }
  }, [apply, authFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const report = data?.report;
  const budget = report?.budget;
  const percent = budget?.percent ?? null;
  const barColor = percent === null ? "bg-muted" : percent >= 100 ? "bg-rose-500" : percent >= 80 ? "bg-amber-500" : "bg-emerald-500";

  // Feature × month table.
  const table = useMemo(() => {
    const months = report?.months || [];
    const features = report?.features || [];
    return features
      .map((featureKey) => ({
        featureKey,
        cells: months.map((month) => month.features.find((row) => row.featureKey === featureKey) || null),
        total: months.reduce((sum, month) => sum + (month.features.find((row) => row.featureKey === featureKey)?.cost || 0), 0),
      }))
      .sort((a, b) => b.total - a.total);
  }, [report]);

  const save = async () => {
    setSaving(true);
    try {
      const body = {
        usdToInr: Number(draft.usdToInr),
        defaultRate: { input: Number(draft.defaultInput), output: Number(draft.defaultOutput) },
        rates: draft.rates.filter((row) => row.model.trim()).map((row) => ({ model: row.model.trim(), input: Number(row.input), output: Number(row.output) })),
        monthlyBudgetInr: draft.monthlyBudgetInr ? Number(draft.monthlyBudgetInr) : 0,
        alertAt: draft.alertAt.split(/[\s,]+/).filter(Boolean).map(Number),
        alertEmails: draft.alertEmails.split(/[\s,;]+/).filter(Boolean),
        teamAlert: draft.teamAlert,
        note: note || undefined,
      };
      apply(await requestJson(authFetch, "/admin/ai-cost?months=6", { method: "PUT", body: JSON.stringify(body) }));
      setNote("");
      toast.success("AI cost settings saved.");
    } catch (error) {
      toast.error(error.message);
    } finally {
      setSaving(false);
    }
  };

  const restore = async (versionId) => {
    setSaving(true);
    try {
      apply(await requestJson(authFetch, "/admin/ai-cost/restore?months=6", { method: "POST", body: JSON.stringify({ versionId }) }));
      toast.success("The saved copy is back.");
    } catch (error) {
      toast.error(error.message);
    } finally {
      setSaving(false);
    }
  };

  const setRate = (index, field, value) => setDraft((current) => ({ ...current, rates: current.rates.map((row, i) => (i === index ? { ...row, [field]: value } : row)) }));

  if (loading && !data) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading the AI cost...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Card className="border-border/70">
        <CardHeader>
          <CardTitle>This month ({budget?.month || "-"})</CardTitle>
          <CardDescription>
            {inr(budget?.spentInr)} spent{budget?.monthlyBudgetInr ? ` of the ${inr(budget.monthlyBudgetInr)} budget.` : ". No monthly budget is set."} Alerts at {(budget?.alertAt || []).join("% and ")}%.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="h-3 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={percent ?? 0} aria-valuemin={0} aria-valuemax={100}>
            <div className={`h-full ${barColor}`} style={{ width: `${Math.min(100, percent ?? 0)}%` }} />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">{percent === null ? "Set a budget below to see the bar." : `${percent}% of the budget used.`}</p>
        </CardContent>
      </Card>

      <Card className="border-border/70">
        <CardHeader>
          <CardTitle>Cost per feature and month</CardTitle>
          <CardDescription>Calls saved before the fix had cost 0: their cost is recalculated here from their tokens (the stored rows are not changed).</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Feature</TableHead>
                  {(report?.months || []).map((month) => (
                    <TableHead key={month.key} className="text-right">{month.key}</TableHead>
                  ))}
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {table.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={(report?.months?.length || 0) + 2} className="h-20 text-center text-muted-foreground">No AI calls in these months.</TableCell>
                  </TableRow>
                ) : (
                  table.map((row) => (
                    <TableRow key={row.featureKey}>
                      <TableCell className="font-medium">{row.featureKey}</TableCell>
                      {row.cells.map((cell, index) => (
                        <TableCell key={index} className="whitespace-normal text-right align-top">
                          {cell ? (
                            <div>
                              <div>{inr(cell.cost)}</div>
                              <div className="text-xs text-muted-foreground">{cell.calls} calls</div>
                              {cell.recalculatedCost > 0 ? <div className="text-xs text-muted-foreground">{inr(cell.recalculatedCost)} recalc.</div> : null}
                            </div>
                          ) : (
                            <span className="text-muted-foreground">-</span>
                          )}
                        </TableCell>
                      ))}
                      <TableCell className="text-right font-medium">{inr(row.total)}</TableCell>
                    </TableRow>
                  ))
                )}
                {table.length ? (
                  <TableRow>
                    <TableCell className="font-semibold">All features</TableCell>
                    {(report?.months || []).map((month) => (
                      <TableCell key={month.key} className="text-right font-semibold">{inr(month.total)}</TableCell>
                    ))}
                    <TableCell className="text-right font-semibold">{inr((report?.months || []).reduce((sum, month) => sum + month.total, 0))}</TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {draft ? (
        <Card className="border-border/70">
          <CardHeader>
            <CardTitle>Rates, budget and alerts</CardTitle>
            <CardDescription>Prices in USD per 1 million tokens. When OpenRouter reports a call&apos;s own cost, that is used instead. A model not in the table uses the default rate.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-4 md:grid-cols-4">
              <div className="space-y-1">
                <label className="text-sm font-medium">USD → INR</label>
                <Input type="number" min={1} step="0.01" value={draft.usdToInr} onChange={(event) => setDraft({ ...draft, usdToInr: event.target.value })} />
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium">Default input (USD / 1M)</label>
                <Input type="number" min={0} step="0.01" value={draft.defaultInput} onChange={(event) => setDraft({ ...draft, defaultInput: event.target.value })} />
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium">Default output (USD / 1M)</label>
                <Input type="number" min={0} step="0.01" value={draft.defaultOutput} onChange={(event) => setDraft({ ...draft, defaultOutput: event.target.value })} />
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium">Monthly budget (INR, empty = none)</label>
                <Input type="number" min={0} value={draft.monthlyBudgetInr} onChange={(event) => setDraft({ ...draft, monthlyBudgetInr: event.target.value })} />
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-sm font-medium">Rate per model</div>
              {draft.rates.map((row, index) => (
                <div key={index} className="flex flex-wrap items-center gap-2">
                  <Input className="min-w-[240px] flex-1" value={row.model} onChange={(event) => setRate(index, "model", event.target.value)} placeholder="provider/model" />
                  <Input className="w-32" type="number" min={0} step="0.01" value={row.input} onChange={(event) => setRate(index, "input", event.target.value)} aria-label="Input price" />
                  <Input className="w-32" type="number" min={0} step="0.01" value={row.output} onChange={(event) => setRate(index, "output", event.target.value)} aria-label="Output price" />
                  <Button type="button" variant="ghost" size="icon" onClick={() => setDraft({ ...draft, rates: draft.rates.filter((_, i) => i !== index) })} aria-label="Remove">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              <Button type="button" variant="outline" size="sm" onClick={() => setDraft({ ...draft, rates: [...draft.rates, { model: "", input: draft.defaultInput, output: draft.defaultOutput }] })}>
                <Plus className="mr-2 h-4 w-4" /> Add a model
              </Button>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-1">
                <label className="text-sm font-medium">Alert at (% of the budget)</label>
                <Input value={draft.alertAt} onChange={(event) => setDraft({ ...draft, alertAt: event.target.value })} placeholder="80, 100" />
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium">Alert emails</label>
                <Input value={draft.alertEmails} onChange={(event) => setDraft({ ...draft, alertEmails: event.target.value })} placeholder="name@example.com, ..." />
              </div>
              <div className="flex items-center gap-3 pt-6">
                <Switch checked={draft.teamAlert} onCheckedChange={(checked) => setDraft({ ...draft, teamAlert: checked })} aria-label="Team alert" />
                <span className="text-sm">Also the team alert (in-app and WhatsApp to admins)</span>
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-[220px] flex-1 space-y-1">
                <label className="text-sm font-medium">Note for History (optional)</label>
                <Input value={note} maxLength={160} onChange={(event) => setNote(event.target.value)} />
              </div>
              <Button type="button" onClick={save} disabled={saving}>
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                Save
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">Last saved: {formatDateTime(data?.updatedAt)}. The budget is checked every hour; each alert goes once a month.</p>
            <SettingHistory history={data?.history || []} onRestore={restore} busy={saving} />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
};

export default AdminAiCostPanel;
