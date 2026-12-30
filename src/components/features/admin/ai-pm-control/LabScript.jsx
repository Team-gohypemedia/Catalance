import { ArrowDown, ArrowUp, ChevronDown, FlaskConical, GitCompareArrows, Loader2, Play, Plus, RotateCcw, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/shared/lib/utils";
import { ADD_STEP_ORDER, CHAT_IDEAS, CLIENT_NAME, EXPERT_NAME, MAX_STEPS, MAX_TEXT, STEP_KINDS, newStep } from "./lab-utils";

// The left panel of the Test lab: the sample project, the switches, ready-made scripts and the
// editable list of steps, with the buttons that run the test.

const NO_AI_TEXT = "No AI key on the server: the test shows the fixed wording";

function Segmented({ label, value, options, onChange }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1 rounded-lg bg-muted p-1 text-sm">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "flex-1 rounded-md px-3 py-1.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            value === option.value ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground"
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function StepRow({ step, index, count, invalid, onText, onMove, onRemove, onRun }) {
  const info = STEP_KINDS[step.kind];
  const Icon = info.icon;
  const person = step.kind === "client" ? CLIENT_NAME : EXPERT_NAME;
  const fieldId = `lab-step-${step.id}`;
  return (
    <li className={cn("rounded-xl border bg-card p-2.5 shadow-xs transition", invalid && "border-rose-400/70")}>
      <div className="flex items-center gap-2">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold tabular-nums">{index + 1}</span>
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        {info.chat ? (
          <label htmlFor={fieldId} className="min-w-0 flex-1 truncate text-sm font-medium">
            {info.label}
          </label>
        ) : (
          <span className="min-w-0 flex-1 truncate text-sm font-medium" title={info.hint}>
            {info.label}
          </span>
        )}
        <div className="flex shrink-0 items-center">
          <Button type="button" variant="ghost" size="icon-xs" aria-label={`Move step ${index + 1} up`} disabled={index === 0} onClick={() => onMove(index, -1)}>
            <ArrowUp />
          </Button>
          <Button type="button" variant="ghost" size="icon-xs" aria-label={`Move step ${index + 1} down`} disabled={index === count - 1} onClick={() => onMove(index, 1)}>
            <ArrowDown />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={`Remove step ${index + 1}`}
            className="text-muted-foreground hover:text-destructive"
            onClick={() => onRemove(index)}
          >
            <Trash2 />
          </Button>
        </div>
      </div>
      {info.chat ? (
        <div className="mt-2 space-y-1.5 pl-8">
          <Textarea
            id={fieldId}
            value={step.text}
            maxLength={MAX_TEXT}
            rows={2}
            aria-invalid={invalid || undefined}
            placeholder={`What ${person} writes in the project chat`}
            className="min-h-14 resize-none text-sm"
            onChange={(event) => onText(index, event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                onRun();
              }
            }}
          />
          {!step.text.trim() ? (
            <div className="flex flex-wrap gap-1" aria-label="Ideas">
              {CHAT_IDEAS[step.kind].slice(0, 3).map((idea) => (
                <button
                  key={idea}
                  type="button"
                  onClick={() => onText(index, idea)}
                  className="max-w-full truncate rounded-full border border-dashed px-2 py-0.5 text-[11px] text-muted-foreground transition hover:border-primary/50 hover:text-primary"
                >
                  {idea}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

export default function LabScript({ script, onChange, services, scenarios, llm, hasLive, running, issues, onLoadScenario, onReset, onRun }) {
  const { steps } = script;
  const hasStart = steps.some((step) => step.kind === "start" || step.kind === "pay"); // WS-E: "Client pays" also starts the AI
  const StartIcon = STEP_KINDS.start.icon;
  const full = steps.length >= MAX_STEPS;
  const canRun = !running && !issues.length;

  const setSteps = (next) => onChange({ steps: next });
  const addStep = (kind) => {
    if (full) return;
    setSteps(kind === "start" ? [newStep("start"), ...steps] : [...steps, newStep(kind)]);
  };
  const setText = (index, text) => setSteps(steps.map((step, i) => (i === index ? { ...step, text } : step)));
  const move = (index, delta) => {
    const target = index + delta;
    if (target < 0 || target >= steps.length) return;
    const next = [...steps];
    [next[index], next[target]] = [next[target], next[index]];
    setSteps(next);
  };
  const remove = (index) => setSteps(steps.filter((_step, i) => i !== index));
  const runSingle = () => canRun && onRun("single");

  const aiSwitch = (
    <Switch id="lab-use-ai" checked={llm && script.useAi} disabled={!llm} className={llm ? undefined : "pointer-events-none"} onCheckedChange={(checked) => onChange({ useAi: checked })} aria-describedby={llm ? undefined : "lab-no-ai"} />
  );

  return (
    <div className="space-y-5">
      <div>
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <FlaskConical className="size-4 text-primary" aria-hidden="true" />
          Script
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Play out a project step by step with {CLIENT_NAME} (client) and {EXPERT_NAME} (expert). Nothing is sent to anyone.
        </p>
      </div>

      <div className="space-y-3">
        {services.length ? (
          <div className="space-y-1.5">
            <Label htmlFor="lab-service">Kind of project</Label>
            <Select value={script.serviceKey || ""} onValueChange={(value) => onChange({ serviceKey: value })}>
              <SelectTrigger id="lab-service" className="w-full">
                <SelectValue placeholder="Choose a service" />
              </SelectTrigger>
              <SelectContent position="popper">
                {services.map((service) => (
                  <SelectItem key={service.key} value={service.key}>
                    {service.name || service.key}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor="lab-title">
            Project title <span className="font-normal text-muted-foreground">(optional)</span>
          </Label>
          <Input id="lab-title" value={script.projectTitle} maxLength={120} placeholder="Bloom Bakery website" onChange={(event) => onChange({ projectTitle: event.target.value })} />
        </div>
      </div>

      <div className="space-y-3 rounded-xl border bg-muted/20 p-3">
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="lab-use-ai" className={cn("flex items-center gap-1.5", !llm && "text-muted-foreground")}>
            <Sparkles className="size-3.5 text-violet-500" aria-hidden="true" />
            Use the real AI
          </Label>
          {llm ? (
            aiSwitch
          ) : (
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span tabIndex={0} className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {aiSwitch}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="left" className="max-w-56">
                  {NO_AI_TEXT}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}
        </div>
        <p id="lab-no-ai" className="text-[11px] text-muted-foreground">
          {llm
            ? script.useAi
              ? "The AI reads messages and words the texts, like in real projects. Slower (up to 40 s)."
              : "Fixed wording only, and messages are read without the AI. Fast."
            : `${NO_AI_TEXT}.`}
        </p>
        <div className="space-y-1.5">
          <p className="text-xs font-medium">Test</p>
          <Segmented
            label="Which training to test"
            value={script.source}
            onChange={(value) => onChange({ source: value })}
            options={[
              { value: "draft", label: "Draft" },
              { value: "live", label: "Live" },
            ]}
          />
          <p className="text-[11px] text-muted-foreground">
            {script.source === "draft" ? "Your edits in this editor, saved or not." : hasLive ? "The published training the AI PM uses today." : "Nothing is published yet: the built-in behaviour."}
          </p>
        </div>
      </div>

      {scenarios.length ? (
        <details className="group rounded-xl border" open>
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium [&::-webkit-details-marker]:hidden">
            Ready-made scripts
            <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <ul className="grid gap-2 border-t p-2">
            {scenarios.map((scenario) => (
              <li key={scenario.id}>
                <button
                  type="button"
                  onClick={() => onLoadScenario(scenario)}
                  className="w-full rounded-lg border bg-card px-3 py-2 text-left transition hover:border-primary/50 hover:bg-primary/3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium">{scenario.title}</span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">{Array.isArray(scenario.steps) ? scenario.steps.length : 0} steps</span>
                  </span>
                  {scenario.description ? <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">{scenario.description}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium">
            Steps <span className="font-normal text-muted-foreground">({steps.length})</span>
          </p>
          <Button type="button" variant="ghost" size="xs" onClick={onReset} className="text-muted-foreground">
            <RotateCcw />
            Start over
          </Button>
        </div>
        {steps.length ? (
          <ol className="space-y-2">
            {steps.map((step, index) => (
              <StepRow
                key={step.id}
                step={step}
                index={index}
                count={steps.length}
                invalid={Boolean(STEP_KINDS[step.kind]?.chat && !step.text.trim())}
                onText={setText}
                onMove={move}
                onRemove={remove}
                onRun={runSingle}
              />
            ))}
          </ol>
        ) : (
          <p className="rounded-xl border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">No steps yet. Add one, or load a ready-made script.</p>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" className="w-full border-dashed" disabled={full}>
              <Plus />
              {full ? `Up to ${MAX_STEPS} steps` : "Add step"}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72">
            <DropdownMenuLabel className="text-xs text-muted-foreground">What happens next?</DropdownMenuLabel>
            {ADD_STEP_ORDER.map((kind) => {
              const info = STEP_KINDS[kind];
              const Icon = info.icon;
              return (
                <DropdownMenuItem key={kind} onSelect={() => addStep(kind)} className="items-start">
                  <Icon className="mt-0.5" />
                  <span>
                    <span className="block text-sm">{info.short || info.label}</span>
                    <span className="block text-xs text-muted-foreground">{info.hint}</span>
                  </span>
                </DropdownMenuItem>
              );
            })}
            {!hasStart ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => addStep("start")} className="items-start">
                  <StartIcon className="mt-0.5" />
                  <span>
                    <span className="block text-sm">{STEP_KINDS.start.label}</span>
                    <span className="block text-xs text-muted-foreground">Added at the top: {STEP_KINDS.start.hint.toLowerCase()}</span>
                  </span>
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="space-y-2 border-t pt-4">
        <Button type="button" size="lg" className="h-11 w-full text-base shadow-sm" disabled={!canRun} onClick={runSingle}>
          {running ? <Loader2 className="animate-spin" /> : <Play />}
          {running ? "Running…" : "Run test"}
        </Button>
        <Button type="button" variant="outline" className="w-full" disabled={!canRun} onClick={() => onRun("compare")}>
          <GitCompareArrows />
          Compare draft with live
        </Button>
        {issues.length ? (
          <ul className="space-y-0.5 text-xs text-rose-600 dark:text-rose-400" aria-live="polite">
            {issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        ) : (
          <p className="text-center text-[11px] text-muted-foreground">Ctrl + Enter in a message runs the test.</p>
        )}
      </div>
    </div>
  );
}
