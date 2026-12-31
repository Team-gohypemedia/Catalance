// One bar per day. The three measures have very different sizes, so one is shown at a time.
import React, { useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";

const MEASURES = [
  { key: "totalTokens", label: "Tokens" },
  { key: "cost", label: "Cost (INR)" },
  { key: "calls", label: "Calls" },
  { key: "errors", label: "Errors" },
];

const shortDay = (day) => new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
const compact = (value) => Number(value || 0).toLocaleString("en-IN", { notation: "compact", maximumFractionDigits: 1 });

const TrendChart = ({ daily }) => {
  const [measure, setMeasure] = useState("totalTokens");
  const label = MEASURES.find((item) => item.key === measure)?.label;
  return (
    <Card className="border-border/70">
      <CardHeader className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <CardTitle className="text-base">Daily trend</CardTitle>
          <CardDescription>{label} per day (India time) for the current filters.</CardDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          {MEASURES.map((item) => (
            <Button key={item.key} size="sm" variant={measure === item.key ? "default" : "outline"} onClick={() => setMeasure(item.key)}>
              {item.label}
            </Button>
          ))}
        </div>
      </CardHeader>
      <CardContent>
        {daily.length === 0 ? (
          <div className="rounded-2xl border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">No AI calls in these dates.</div>
        ) : (
          <ChartContainer config={{ [measure]: { label, color: "var(--primary)" } }} className="aspect-auto h-[260px] w-full">
            <BarChart accessibilityLayer data={daily} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="day" tickFormatter={shortDay} tickLine={false} axisLine={false} minTickGap={24} />
              <YAxis tickFormatter={compact} tickLine={false} axisLine={false} width={48} allowDecimals={measure === "cost"} />
              <ChartTooltip content={<ChartTooltipContent labelFormatter={(value, payload) => shortDay(payload?.[0]?.payload?.day || value)} />} />
              <Bar dataKey={measure} fill={`var(--color-${measure})`} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
};

export default TrendChart;
