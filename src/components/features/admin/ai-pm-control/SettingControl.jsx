import { useState } from "react";
import { toast } from "sonner";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/shared/lib/utils";
import { formatSettingValue, hourLabel } from "./control-utils";
import { ContactListInput, ModelPicker, UserPicker } from "./AlertContactControls"; // WS-A

// One rule from settingsFields (backend brain/settings.js) with the control for its type.

function NumberStepper({ id, value, min, max, onChange, labelledBy }) {
  const [draft, setDraft] = useState(null);
  const number = Number(value);
  const commit = (text) => {
    setDraft(null);
    if (text === "" || text === null) return;
    const parsed = Number(text);
    if (Number.isFinite(parsed)) onChange(Math.min(max, Math.max(min, Math.round(parsed))));
  };
  return (
    <div className="inline-flex items-center rounded-xl border bg-background">
      <Button variant="ghost" size="icon" className="h-9 w-9 rounded-l-xl rounded-r-none" onClick={() => onChange(Math.max(min, number - 1))} disabled={number <= min} aria-label="Decrease">
        <Minus className="h-4 w-4" aria-hidden="true" />
      </Button>
      <input
        id={id}
        role="spinbutton"
        inputMode="numeric"
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={number}
        aria-labelledby={labelledBy}
        className="h-9 w-12 border-x bg-transparent text-center text-sm font-semibold tabular-nums outline-none focus-visible:bg-muted/50"
        value={draft ?? String(number)}
        onChange={(event) => setDraft(event.target.value.replace(/[^\d]/g, ""))}
        onBlur={(event) => commit(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit(event.currentTarget.value);
          if (event.key === "ArrowUp") {
            event.preventDefault();
            onChange(Math.min(max, number + 1));
          }
          if (event.key === "ArrowDown") {
            event.preventDefault();
            onChange(Math.max(min, number - 1));
          }
        }}
      />
      <Button variant="ghost" size="icon" className="h-9 w-9 rounded-l-none rounded-r-xl" onClick={() => onChange(Math.min(max, number + 1))} disabled={number >= max} aria-label="Increase">
        <Plus className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  );
}

function Control({ field, value, onChange, id, labelId }) {
  switch (field.type) {
    case "hour": {
      const hours = [];
      for (let hour = field.min; hour <= field.max; hour += 1) hours.push(hour);
      return (
        <Select value={String(value)} onValueChange={(next) => onChange(Number(next))}>
          <SelectTrigger id={id} className="w-28 tabular-nums" aria-labelledby={labelId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {hours.map((hour) => (
              <SelectItem key={hour} value={String(hour)} className="tabular-nums">
                {hourLabel(hour)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    }
    case "integer":
      // Round 4: a rule whose 0 means "No limit" (zeroLabel) is a list with that choice first.
      if (field.zeroLabel && field.min === 0) {
        const numbers = [];
        for (let number = 1; number <= field.max; number += 1) numbers.push(number);
        return (
          <Select value={String(value ?? 0)} onValueChange={(next) => onChange(Number(next))}>
            <SelectTrigger id={id} className="w-40 tabular-nums" aria-labelledby={labelId}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="0">{field.zeroLabel}</SelectItem>
              {numbers.map((number) => (
                <SelectItem key={number} value={String(number)} className="tabular-nums">
                  {number}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      }
      return <NumberStepper id={id} value={value} min={field.min} max={field.max} onChange={onChange} labelledBy={labelId} />;
    case "number": {
      const percent = field.format === "percent";
      return (
        <div className="w-full space-y-1.5 sm:w-64">
          <div className="flex items-center justify-between text-sm">
            <span className="text-xs text-muted-foreground">{percent ? `${Math.round(field.min * 100)}%` : field.min}</span>
            <span className="rounded-md bg-primary/10 px-2 py-0.5 font-semibold tabular-nums text-primary">{formatSettingValue(field, value)}</span>
            <span className="text-xs text-muted-foreground">{percent ? `${Math.round(field.max * 100)}%` : field.max}</span>
          </div>
          <Slider
            id={id}
            min={field.min}
            max={field.max}
            step={field.step || 0.05}
            value={[Number(value)]}
            onValueChange={([next]) => onChange(Math.round(next * 100) / 100)}
            aria-labelledby={labelId}
          />
          {percent ? (
            <div className="flex justify-between text-[11px] text-muted-foreground">
              <span>Acts on its own more</span>
              <span>Asks a person more</span>
            </div>
          ) : null}
        </div>
      );
    }
    case "boolean":
      return <Switch id={id} checked={Boolean(value)} onCheckedChange={onChange} aria-labelledby={labelId} />;
    case "choice":
      return (
        <div className="inline-flex w-full flex-wrap rounded-xl border bg-muted/40 p-0.5 sm:w-auto" role="radiogroup" aria-labelledby={labelId}>
          {(field.options || []).map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={value === option.value}
              onClick={() => onChange(option.value)}
              className={cn(
                "flex-1 rounded-lg px-3 py-1.5 text-sm font-medium transition sm:flex-none",
                value === option.value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      );
    case "channels": {
      const selected = Array.isArray(value) ? value : [];
      const toggle = (channel, checked) => {
        if (!checked && selected.length <= 1) {
          toast.error(field.minOneMessage || "Keep at least one way to reach them.");
          return;
        }
        const next = checked ? [...selected, channel] : selected.filter((item) => item !== channel);
        onChange((field.options || []).map((option) => option.value).filter((item) => next.includes(item)));
      };
      return (
        <div className="flex flex-wrap gap-2" role="group" aria-labelledby={labelId}>
          {(field.options || []).map((option) => {
            const checked = selected.includes(option.value);
            const optionId = `${id}-${option.value}`;
            return (
              <label
                key={option.value}
                htmlFor={optionId}
                className={cn("flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 text-sm transition", checked ? "border-primary/50 bg-primary/5" : "hover:bg-muted/40")}
              >
                <Checkbox id={optionId} checked={checked} onCheckedChange={(next) => toggle(option.value, next === true)} />
                {option.label}
              </label>
            );
          })}
        </div>
      );
    }
    // WS-A: alert contacts and the AI writing model.
    case "user":
      return <UserPicker field={field} value={value} onChange={onChange} id={id} labelId={labelId} />;
    case "phones":
    case "emails":
      return <ContactListInput field={field} value={value} onChange={onChange} id={id} labelId={labelId} kind={field.type} />;
    case "model":
      return <ModelPicker field={field} value={value} onChange={onChange} id={id} labelId={labelId} />;
    default:
      return <span className="text-sm text-muted-foreground">{formatSettingValue(field, value)}</span>;
  }
}

export default function SettingControl({ field, value, defaultValue, changed, unpublished, onChange, onReset }) {
  const id = `rule-${field.key}`;
  const labelId = `${id}-label`;
  const wide = field.type === "channels" || field.type === "number" || field.type === "choice" || field.type === "phones" || field.type === "emails"; // WS-A: lists
  return (
    <div className={cn("flex flex-col gap-3 py-4 first:pt-0 last:pb-0", wide ? "lg:flex-row lg:items-center lg:justify-between" : "sm:flex-row sm:items-center sm:justify-between")}>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Label id={labelId} htmlFor={field.type === "channels" || field.type === "choice" ? undefined : id} className="font-medium leading-snug">
            {field.label}
          </Label>
          {changed ? <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-primary-foreground">Changed</span> : null}
          {unpublished ? <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">Not published</span> : null}
        </div>
        {field.help ? <p className="max-w-2xl text-sm text-muted-foreground">{field.help}</p> : null}
        {changed ? (
          <p className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
            Built-in: <span className="font-medium text-foreground">{formatSettingValue(field, defaultValue)}</span>
            <button type="button" className="ml-1 inline-flex items-center gap-1 font-medium text-primary hover:underline" onClick={onReset}>
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Reset
            </button>
          </p>
        ) : null}
      </div>
      <div className="shrink-0">
        <Control field={field} value={value} onChange={onChange} id={id} labelId={labelId} />
      </div>
    </div>
  );
}
