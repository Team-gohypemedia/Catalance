// round 8 (P3): Admin → WhatsApp Analytics → Analytics and spend → "Spend by template". Only template messages
// cost money (Meta charges by template category); Cata's replies inside the 24 hour window are free, and a
// utility template sent while the chat is open is free too. Per day (India time), by template and category.
// The rates per category and the category of each template are editable here (Save, History, Restore); Meta's
// own category wins when the template list can be read. "Meta's own numbers" asks Meta for its spend.
// Data: GET /admin/whatsapp/analytics → data.spend; settings: GET/PUT /admin/whatsapp/spend-settings,
// POST /admin/whatsapp/spend-settings/restore; Meta: GET /admin/whatsapp/spend/meta (admin-health.routes.js).

import React, { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import IndianRupee from "lucide-react/dist/esm/icons/indian-rupee";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import Plus from "lucide-react/dist/esm/icons/plus";
import Save from "lucide-react/dist/esm/icons/save";
import Settings2 from "lucide-react/dist/esm/icons/settings-2";
import Trash2 from "lucide-react/dist/esm/icons/trash-2";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SettingHistory } from "../admin-ops/admin-ops-shared";
import { formatDateTime, requestJson } from "../admin-ops/admin-ops-api";

const CATEGORIES = ["marketing", "utility", "authentication"];
const CATEGORY_LABELS = { marketing: "Marketing", utility: "Utility", authentication: "Authentication", service: "Free reply" };
const CATEGORY_TONE = {
  marketing: "border-purple-500/30 bg-purple-500/10 text-purple-700 dark:text-purple-400",
  utility: "border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-400",
  authentication: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
};
const SOURCE_LABELS = { meta: "Meta", admin: "Your list", default: "Guess", meta_billing: "Meta billing" };

const rupees = (value) => `₹${(Number(value) || 0).toFixed(2)}`;
const dayLabel = (key) => {
  const date = new Date(`${key}T00:00:00`);
  return Number.isNaN(date.getTime()) ? key : date.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
};

const CategoryBadge = ({ category }) => (
  <Badge variant="outline" className={CATEGORY_TONE[category] || ""}>
    {CATEGORY_LABELS[category] || category}
  </Badge>
);

const draftOf = (settings) => ({
  rates: Object.fromEntries(CATEGORIES.map((category) => [category, String(settings?.rates?.[category] ?? "")])),
  freeUtilityInWindow: settings?.freeUtilityInWindow !== false,
  templates: Object.entries(settings?.templates || {}).map(([name, category]) => ({ name, category })),
});

function SpendSettings({ authFetch, onSaved }) {
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const apply = (next) => {
    setData(next);
    setDraft(draftOf(next?.settings));
  };

  const load = useCallback(async () => {
    try {
      apply(await requestJson(authFetch, "/admin/whatsapp/spend-settings"));
    } catch (error) {
      toast.error(error.message);
    }
  }, [authFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    const rates = {};
    for (const category of CATEGORIES) {
      const value = Number(draft.rates[category]);
      if (!Number.isFinite(value) || value < 0 || value > 100) {
        toast.error(`The ${CATEGORY_LABELS[category]} rate must be a number from 0 to 100.`);
        return;
      }
      rates[category] = value;
    }
    const templates = {};
    for (const row of draft.templates) {
      const name = row.name.trim().toLowerCase();
      if (!name) continue;
      if (!/^[a-z0-9_]{1,120}$/.test(name)) {
        toast.error(`"${row.name}" is not a template name (small letters, numbers and _ only).`);
        return;
      }
      templates[name] = row.category;
    }
    setBusy(true);
    try {
      apply(
        await requestJson(authFetch, "/admin/whatsapp/spend-settings", {
          method: "PUT",
          body: JSON.stringify({ rates, templates, freeUtilityInWindow: draft.freeUtilityInWindow, note: note || undefined }),
        })
      );
      setNote("");
      toast.success("Spend settings saved.");
      onSaved?.();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };

  const restore = async (versionId) => {
    setBusy(true);
    try {
      apply(await requestJson(authFetch, "/admin/whatsapp/spend-settings/restore", { method: "POST", body: JSON.stringify({ versionId }) }));
      toast.success("The saved copy is back.");
      onSaved?.();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };

  if (!draft) return <Loader2 className="size-5 animate-spin text-primary" />;
  const setTemplate = (index, patch) => setDraft((current) => ({ ...current, templates: current.templates.map((row, i) => (i === index ? { ...row, ...patch } : row)) }));
  const metaTemplates = data?.metaTemplates || { ok: false, templates: [] };

  return (
    <div className="space-y-5 rounded-xl border bg-muted/20 p-4">
      <div className="space-y-2">
        <p className="text-sm font-medium">Price per paid message (₹)</p>
        <div className="grid gap-3 sm:grid-cols-3">
          {CATEGORIES.map((category) => (
            <div key={category} className="space-y-1">
              <Label htmlFor={`rate-${category}`}>{CATEGORY_LABELS[category]}</Label>
              <Input
                id={`rate-${category}`}
                type="number"
                min={0}
                max={100}
                step="0.0001"
                value={draft.rates[category]}
                onChange={(event) => setDraft((current) => ({ ...current, rates: { ...current.rates, [category]: event.target.value } }))}
              />
            </div>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">Copy these from Meta&apos;s rate card for India (WhatsApp Manager → Billing). Replies inside the 24 hour window are always free.</p>
      </div>

      <div className="flex items-center justify-between gap-4 rounded-lg border bg-background p-3">
        <div>
          <Label htmlFor="free-utility">Utility templates are free while the chat is open</Label>
          <p className="text-xs text-muted-foreground">Meta does not charge a utility template sent when the person wrote in the last 24 hours.</p>
        </div>
        <Switch id="free-utility" checked={draft.freeUtilityInWindow} onCheckedChange={(value) => setDraft((current) => ({ ...current, freeUtilityInWindow: value }))} />
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">Category of each template</p>
        <p className="text-xs text-muted-foreground">
          {metaTemplates.ok
            ? "Meta's own category is used for the templates Meta lists below. Your list is used for any other template."
            : `Meta's template list could not be read${metaTemplates.error ? ` (${metaTemplates.error})` : ""}, so your list is used. A template not in it counts as Utility (the login code template as Authentication).`}
        </p>
        <div className="space-y-2">
          {draft.templates.map((row, index) => (
            <div key={index} className="flex flex-wrap items-center gap-2">
              <Input className="min-w-[220px] flex-1" value={row.name} placeholder="template_name" onChange={(event) => setTemplate(index, { name: event.target.value })} />
              <Select value={row.category} onValueChange={(value) => setTemplate(index, { category: value })}>
                <SelectTrigger className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CATEGORIES.map((category) => (
                    <SelectItem key={category} value={category}>
                      {CATEGORY_LABELS[category]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button type="button" variant="ghost" size="icon" aria-label="Remove" onClick={() => setDraft((current) => ({ ...current, templates: current.templates.filter((_, i) => i !== index) }))}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" onClick={() => setDraft((current) => ({ ...current, templates: [...current.templates, { name: "", category: "marketing" }] }))}>
            <Plus className="mr-1 h-4 w-4" /> Add a template
          </Button>
        </div>
        {metaTemplates.ok && metaTemplates.templates.length ? (
          <div className="flex flex-wrap gap-2 pt-1">
            {metaTemplates.templates.map((template) => (
              <span key={`${template.name}-${template.category}`} className="rounded-md border bg-background px-2 py-1 text-xs">
                {template.name}: {CATEGORY_LABELS[template.category] || template.category} (Meta)
              </span>
            ))}
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[220px] flex-1 space-y-1">
          <Label htmlFor="spend-note">Note for History (optional)</Label>
          <Input id="spend-note" value={note} maxLength={160} onChange={(event) => setNote(event.target.value)} placeholder="What changed" />
        </div>
        <Button type="button" onClick={save} disabled={busy}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
          Save
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">Last saved: {formatDateTime(data?.updatedAt)}.</p>
      <SettingHistory history={data?.history || []} onRestore={restore} busy={busy} />
    </div>
  );
}

function MetaNumbers({ authFetch, timeframe }) {
  const [state, setState] = useState(null);
  const [loading, setLoading] = useState(false);
  const span = timeframe === "today" || timeframe === "30d" ? timeframe : timeframe === "all" ? "30d" : "7d";

  const load = async () => {
    setLoading(true);
    try {
      setState(await requestJson(authFetch, `/admin/whatsapp/spend/meta?timeframe=${span}`));
    } catch (error) {
      setState({ ok: false, error: error.message });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-3">
      <Button type="button" variant="outline" size="sm" onClick={load} disabled={loading}>
        {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <IndianRupee className="mr-2 h-4 w-4" />}
        Meta&apos;s own numbers ({span === "today" ? "last day" : span === "30d" ? "last 30 days" : "last 7 days"})
      </Button>
      {state && !state.ok ? <p className="text-sm text-muted-foreground">Not available: {state.error} The figures above stay an estimate from template sends.</p> : null}
      {state?.ok ? (
        state.days.length === 0 ? (
          <p className="text-sm text-muted-foreground">Meta shows no charges for this period.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Day</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Kind</TableHead>
                  <TableHead className="text-right">Messages</TableHead>
                  <TableHead className="text-right">Cost {state.currency ? `(${state.currency})` : ""}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {state.days.map((point, index) => (
                  <TableRow key={`${point.date}-${point.category}-${point.type}-${index}`}>
                    <TableCell>{dayLabel(point.date)}</TableCell>
                    <TableCell>{CATEGORY_LABELS[point.category] || point.category}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{point.type.replace(/_/g, " ")}</TableCell>
                    <TableCell className="text-right tabular-nums">{point.volume}</TableCell>
                    <TableCell className="text-right tabular-nums">{point.cost.toFixed(2)}</TableCell>
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell colSpan={4} className="font-semibold">
                    Total (Meta)
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{Number(state.totalCost || 0).toFixed(2)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </div>
        )
      ) : null}
    </div>
  );
}

export default function WhatsappSpendPanel({ authFetch, spend, timeframe, loading, onSaved }) {
  const [showSettings, setShowSettings] = useState(false);
  const totals = spend?.totals || { costInr: 0, paid: 0, free: 0, freeReplies: 0, templateSends: 0 };
  const byDay = spend?.byDay || [];
  const byTemplate = spend?.byTemplate || [];

  return (
    <Card className="border-border shadow-sm">
      <CardHeader className="border-b pb-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base font-bold">
              <IndianRupee className="h-4 w-4 text-primary" />
              Spend by template
            </CardTitle>
            <CardDescription className="mt-0.5 text-xs">
              Meta charges only for template messages. Cata&apos;s replies inside the 24 hour window are free.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="text-xs">
              {spend?.label || "Estimate from template sends"}
            </Badge>
            <Button type="button" variant="outline" size="sm" onClick={() => setShowSettings((value) => !value)}>
              <Settings2 className="mr-1 h-4 w-4" />
              {showSettings ? "Close rates" : "Rates and categories"}
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-5 pt-4">
        {showSettings ? <SpendSettings authFetch={authFetch} onSaved={onSaved} /> : null}

        <div className="grid gap-3 sm:grid-cols-4">
          <div className="rounded-xl border p-3">
            <p className="text-xs text-muted-foreground">Spend (estimate)</p>
            <p className="text-xl font-bold text-emerald-600 dark:text-emerald-400">{loading ? "--" : rupees(totals.costInr)}</p>
          </div>
          <div className="rounded-xl border p-3">
            <p className="text-xs text-muted-foreground">Paid template messages</p>
            <p className="text-xl font-bold">{loading ? "--" : totals.paid}</p>
          </div>
          <div className="rounded-xl border p-3">
            <p className="text-xs text-muted-foreground">Free template messages</p>
            <p className="text-xl font-bold">{loading ? "--" : totals.free}</p>
          </div>
          <div className="rounded-xl border p-3">
            <p className="text-xs text-muted-foreground">Free replies in the window</p>
            <p className="text-xl font-bold">{loading ? "--" : totals.freeReplies}</p>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          {spend?.categoriesNote || ""}
          {spend?.unsavedNames ? ` ${spend.unsavedNames} older message${spend.unsavedNames === 1 ? "" : "s"} did not save the template name and count as the default template.` : ""}
        </p>

        {byTemplate.length ? (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Template</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead className="text-right">Sent</TableHead>
                  <TableHead className="text-right">Paid</TableHead>
                  <TableHead className="text-right">Free</TableHead>
                  <TableHead className="text-right">Spend</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {byTemplate.map((row) => (
                  <TableRow key={`${row.template}-${row.category}`}>
                    <TableCell className="font-mono text-xs">
                      {row.template}
                      {!row.nameSaved ? <span className="ml-1 font-sans text-[11px] text-muted-foreground">(name not saved)</span> : null}
                    </TableCell>
                    <TableCell>
                      <CategoryBadge category={row.category} />
                      <span className="ml-1 text-[11px] text-muted-foreground">{SOURCE_LABELS[row.categorySource] || ""}</span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{row.sends}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.paid}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.free}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{rupees(row.costInr)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">{loading ? "Loading..." : "No template messages in this period."}</p>
        )}

        {byDay.length ? (
          <div className="space-y-2">
            <p className="text-sm font-medium">Per day (India time)</p>
            <div className="overflow-x-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Day</TableHead>
                    <TableHead>Template</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead className="text-right">Sent</TableHead>
                    <TableHead className="text-right">Paid</TableHead>
                    <TableHead className="text-right">Spend</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {byDay.map((day) =>
                    day.rows.map((row, index) => (
                      <TableRow key={`${day.date}-${row.template}-${row.category}`}>
                        <TableCell className="whitespace-nowrap">
                          {index === 0 ? (
                            <span>
                              {dayLabel(day.date)} <span className="text-xs text-muted-foreground">{rupees(day.costInr)}</span>
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell className="font-mono text-xs">{row.template}</TableCell>
                        <TableCell>
                          <CategoryBadge category={row.category} />
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{row.sends}</TableCell>
                        <TableCell className="text-right tabular-nums">{row.paid}</TableCell>
                        <TableCell className="text-right tabular-nums">{rupees(row.costInr)}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </div>
        ) : null}

        <MetaNumbers authFetch={authFetch} timeframe={timeframe} />
      </CardContent>
    </Card>
  );
}
