import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import RefreshCw from "lucide-react/dist/esm/icons/refresh-cw";
import AlertCircle from "lucide-react/dist/esm/icons/alert-circle";

// Admin → WhatsApp Analytics → Funnel (GET /admin/whatsapp/funnel): how many people reached each
// step of a project chat (started, service picked, price shown, proposal made, option picked, 20%
// paid, Talk to a human), per day and per service, with the conversion from the step before.
// Counts are people (distinct numbers), so one client who saw two prices counts once.

const ALL = "all";
const ENGINES = [
  { value: ALL, label: "Both engines" },
  { value: "bot_control", label: "Bot Control" },
  { value: "sales_bot", label: "Sales Bot" },
];

const percentText = (value) => (value === null || value === undefined ? "" : `${value}%`);

function StepCell({ counts, conversion, step }) {
  const count = counts?.[step] ?? 0;
  const rate = conversion?.[step];
  return (
    <TableCell className="text-right tabular-nums">
      <span className="font-medium">{count}</span>
      {rate !== null && rate !== undefined ? <span className="ml-1 text-[11px] text-muted-foreground">{percentText(rate)}</span> : null}
    </TableCell>
  );
}

export default function WhatsappFunnelReport({ authFetch }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [service, setService] = useState(ALL);
  const [engine, setEngine] = useState(ALL);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      if (service !== ALL) params.set("service", service);
      if (engine !== ALL) params.set("engine", engine);
      const res = await authFetch(`/admin/whatsapp/funnel?${params.toString()}`);
      const data = await res.json().catch(() => null);
      if (res.status === 503) {
        setUnavailable(data?.message || "The funnel report is not set up on this server yet.");
        setReport(null);
        return;
      }
      if (!res.ok || !data?.success) throw new Error(data?.message || "Could not load the funnel.");
      setUnavailable("");
      setReport(data.data || null);
    } catch (err) {
      setError(err.message || "Could not load the funnel.");
    } finally {
      setLoading(false);
    }
  }, [authFetch, engine, from, service, to]);

  useEffect(() => {
    void load();
  }, [load]);

  const steps = report?.steps || [];
  const linear = steps.filter((step) => step.id !== "talk_to_human");
  const totals = report?.totals || { counts: {}, conversion: {} };
  const top = Math.max(1, ...linear.map((step) => totals.counts?.[step.id] || 0));
  const serviceOptions = [
    ...(report?.serviceOptions || []),
    ...(report?.services || []).filter((row) => row.service !== "none" && !(report?.serviceOptions || []).some((option) => option.id === row.service)).map((row) => ({ id: row.service, name: row.name })),
  ];
  const days = [...(report?.days || [])].reverse();

  return (
    <div className="space-y-6">
      {/* Filters, in one row above the report */}
      <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-3 shadow-sm">
        <label className="space-y-1 text-xs font-medium text-muted-foreground">
          <span>From</span>
          <Input type="date" value={from || report?.from || ""} max={to || report?.to || undefined} onChange={(event) => setFrom(event.target.value)} className="h-9 w-40" />
        </label>
        <label className="space-y-1 text-xs font-medium text-muted-foreground">
          <span>To</span>
          <Input type="date" value={to || report?.to || ""} min={from || report?.from || undefined} onChange={(event) => setTo(event.target.value)} className="h-9 w-40" />
        </label>
        <div className="space-y-1 text-xs font-medium text-muted-foreground">
          <span>Service</span>
          <Select value={service} onValueChange={setService}>
            <SelectTrigger className="h-9 w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All services</SelectItem>
              {serviceOptions.map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1 text-xs font-medium text-muted-foreground">
          <span>Engine</span>
          <Select value={engine} onValueChange={setEngine}>
            <SelectTrigger className="h-9 w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ENGINES.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {from || to ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setFrom("");
                setTo("");
              }}
            >
              Last 30 days
            </Button>
          ) : null}
          <Button variant="outline" size="sm" onClick={() => load()} disabled={loading}>
            {loading ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />}
            Refresh
          </Button>
        </div>
      </div>

      {unavailable ? (
        <Card className="border-amber-500/30">
          <CardContent className="flex items-start gap-3 p-4 text-sm">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <p>{unavailable}</p>
          </CardContent>
        </Card>
      ) : null}
      {error ? <p className="text-sm text-red-600">{error}</p> : null}

      {report ? (
        <>
          <Card className="shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">People at each step</CardTitle>
              <CardDescription>
                {report.from} to {report.to} (India time). The percent is the share of the step before; Talk to a human is the share of Started.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {linear.map((step) => {
                const count = totals.counts?.[step.id] || 0;
                const rate = totals.conversion?.[step.id];
                return (
                  <div key={step.id} className="grid grid-cols-[9rem_1fr_6rem] items-center gap-3 text-sm" title={`${step.label}: ${count} ${count === 1 ? "person" : "people"}`}>
                    <span className="text-muted-foreground">{step.label}</span>
                    <div className="h-5 rounded-r bg-muted/40">
                      <div className="h-5 rounded-r bg-primary/80" style={{ width: `${Math.max(count ? 2 : 0, (count / top) * 100)}%` }} />
                    </div>
                    <span className="text-right tabular-nums">
                      <span className="font-semibold">{count}</span>
                      {rate !== null && rate !== undefined ? <span className="ml-1.5 text-xs text-muted-foreground">{percentText(rate)}</span> : null}
                    </span>
                  </div>
                );
              })}
              <div className="grid grid-cols-[9rem_1fr_6rem] items-center gap-3 border-t pt-2 text-sm">
                <span className="text-muted-foreground">Talk to a human</span>
                <span className="text-xs text-muted-foreground">Asked for a person</span>
                <span className="text-right tabular-nums">
                  <span className="font-semibold">{totals.counts?.talk_to_human || 0}</span>
                  {totals.conversion?.talk_to_human !== null && totals.conversion?.talk_to_human !== undefined ? (
                    <span className="ml-1.5 text-xs text-muted-foreground">{percentText(totals.conversion.talk_to_human)}</span>
                  ) : null}
                </span>
              </div>
            </CardContent>
          </Card>

          <Card className="shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">By service</CardTitle>
              <CardDescription>A chat counts for the service the client picked; &quot;No service yet&quot; started but did not pick one.</CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {report.services.length ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Service</TableHead>
                      {steps.map((step) => (
                        <TableHead key={step.id} className="text-right">
                          {step.label}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.services.map((row) => (
                      <TableRow key={row.service}>
                        <TableCell className="font-medium">{row.name}</TableCell>
                        {steps.map((step) => (
                          <StepCell key={step.id} counts={row.counts} conversion={row.conversion} step={step.id} />
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <p className="text-sm text-muted-foreground">No chats in these days.</p>
              )}
            </CardContent>
          </Card>

          <Card className="shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">By day</CardTitle>
              <CardDescription>Newest first. A person who came back on two days counts on both.</CardDescription>
            </CardHeader>
            <CardContent className="max-h-[520px] overflow-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Day</TableHead>
                    {steps.map((step) => (
                      <TableHead key={step.id} className="text-right">
                        {step.label}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {days.map((row) => (
                    <TableRow key={row.day}>
                      <TableCell className="whitespace-nowrap font-medium">
                        {new Date(`${row.day}T00:00:00`).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}
                      </TableCell>
                      {steps.map((step) => (
                        <StepCell key={step.id} counts={row.counts} conversion={row.conversion} step={step.id} />
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      ) : loading && !unavailable ? (
        <div className="flex items-center justify-center p-10 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      ) : null}
    </div>
  );
}
