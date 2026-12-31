// Full paged tables: AI use per feature, model, project, user and guest.
import React, { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { useAuth } from "@/shared/context/AuthContext";
import { buildAiUsageQuery, filterForBreakdownRow } from "@/shared/lib/ai-usage-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCount, formatCurrency, formatDateTime, formatDuration } from "./format";

const DIMENSIONS = [
  { key: "feature", label: "Feature" },
  { key: "model", label: "Model" },
  { key: "project", label: "Project" },
  { key: "user", label: "User" },
  { key: "guest", label: "Guest" },
];

const BreakdownPanel = ({ filters, reloadKey, onPick }) => {
  const { authFetch } = useAuth();
  const [by, setBy] = useState("feature");
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => setPage(1), [filters, by]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await authFetch(`/admin/ai-usage/breakdown?${buildAiUsageQuery(filters, { by, page, limit: 25 })}`);
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.message || "Failed to load the table.");
      setData(payload?.data || null);
    } catch (error) {
      toast.error(error.message);
    } finally {
      setLoading(false);
    }
  }, [authFetch, by, filters, page]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  // Rows of another dimension are never shown under the new heading while loading.
  const rows = data?.by === by ? data.rows : [];
  const totalPages = data?.totalPages || 1;
  const label = DIMENSIONS.find((item) => item.key === by)?.label;

  return (
    <Card className="border-border/70">
      <CardHeader className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <CardTitle>Usage by {label.toLowerCase()}</CardTitle>
          <CardDescription>Biggest token use first. Select a name to see its calls.</CardDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          {DIMENSIONS.map((item) => (
            <Button key={item.key} size="sm" variant={by === item.key ? "default" : "outline"} onClick={() => setBy(item.key)}>
              {item.label}
            </Button>
          ))}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="overflow-x-auto rounded-2xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{label}</TableHead>
                <TableHead className="text-right">Calls</TableHead>
                <TableHead className="text-right">Prompt tokens</TableHead>
                <TableHead className="text-right">Reply tokens</TableHead>
                <TableHead className="text-right">Total tokens</TableHead>
                <TableHead className="text-right">Cost</TableHead>
                <TableHead className="text-right">Errors</TableHead>
                <TableHead className="text-right">Average time</TableHead>
                <TableHead className="text-right">95% within</TableHead>
                <TableHead className="text-right">Last used</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} className="h-24 text-center text-muted-foreground">
                    {loading ? "Loading" : "No AI calls match the current filters."}
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((row) => {
                  const filter = row.key === "none" && by !== "feature" && by !== "model" && by !== "project" ? null : filterForBreakdownRow(by, row.key);
                  return (
                    <TableRow key={row.key}>
                      <TableCell>
                        <button
                          type="button"
                          className="max-w-[260px] text-left enabled:hover:underline"
                          disabled={!filter}
                          onClick={() => onPick(filter)}
                        >
                          <span className="block truncate font-medium">{row.label}</span>
                          {row.detail ? <span className="block truncate text-xs text-muted-foreground">{row.detail}</span> : null}
                        </button>
                      </TableCell>
                      <TableCell className="text-right">{formatCount(row.calls)}</TableCell>
                      <TableCell className="text-right">{formatCount(row.promptTokens)}</TableCell>
                      <TableCell className="text-right">{formatCount(row.completionTokens)}</TableCell>
                      <TableCell className="text-right">{formatCount(row.totalTokens)}</TableCell>
                      <TableCell className="text-right">{formatCurrency(row.totalCostInRupees)}</TableCell>
                      <TableCell className="text-right">{row.errors ? `${formatCount(row.errors)} (${row.errorRate}%)` : "0"}</TableCell>
                      <TableCell className="text-right">{formatDuration(row.avgDurationMs)}</TableCell>
                      <TableCell className="text-right">{formatDuration(row.p95DurationMs)}</TableCell>
                      <TableCell className="text-right text-sm text-muted-foreground">{formatDateTime(row.lastUsedAt)}</TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="text-sm text-muted-foreground">
            Page {page} of {totalPages}, {formatCount(data?.total)} rows
          </div>
          <div className="flex gap-2">
            <Button variant="outline" disabled={page <= 1 || loading} onClick={() => setPage((value) => Math.max(1, value - 1))}>
              Previous
            </Button>
            <Button variant="outline" disabled={page >= totalPages || loading} onClick={() => setPage((value) => value + 1)}>
              Next
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
};

export default BreakdownPanel;
