import { Link } from "react-router-dom";
import {
  ArrowDown,
  ArrowRight,
  BookOpenText,
  Bot,
  BriefcaseBusiness,
  CircleCheckBig,
  ClipboardList,
  ExternalLink,
  FlaskConical,
  Lock,
  MessageSquareText,
  NotebookPen,
  PenLine,
  Rocket,
  SlidersHorizontal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/shared/lib/utils";
import { Pill, ProgressRing } from "./parts";

function ChecklistCard({ checklist, onOpenTab, onPublish, canPublish }) {
  const done = checklist.filter((item) => item.done).length;
  const total = checklist.length || 1;
  const next = checklist.find((item) => !item.done);
  return (
    <Card className="rounded-3xl border-border/60 shadow-xs">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Setup checklist</CardTitle>
        <CardDescription>What a well-trained AI project manager has. Each step takes a few minutes.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex flex-col items-center gap-5 sm:flex-row">
          <ProgressRing value={done / total} label={`${done} of ${checklist.length} steps done`}>
            <span className="text-2xl font-bold tabular-nums">{Math.round((done / total) * 100)}%</span>
            <span className="text-[11px] text-muted-foreground">
              {done} of {checklist.length}
            </span>
          </ProgressRing>
          <div className="min-w-0 flex-1 text-center sm:text-left">
            {next ? (
              <>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Next step</p>
                <p className="mt-1 font-semibold">{next.label}</p>
                {next.hint ? <p className="mt-1 text-sm text-muted-foreground">{next.hint}</p> : null}
              </>
            ) : (
              <>
                <p className="flex items-center justify-center gap-2 font-semibold text-emerald-600 dark:text-emerald-400 sm:justify-start">
                  <CircleCheckBig className="h-4 w-4" aria-hidden="true" />
                  Fully set up
                </p>
                <p className="mt-1 text-sm text-muted-foreground">Keep improving it as you see how the AI PM writes on real projects.</p>
              </>
            )}
          </div>
        </div>
        <ul className="divide-y rounded-2xl border">
          {checklist.map((item) => (
            <li key={item.id} className="flex items-center gap-3 px-3 py-2.5">
              {item.done ? (
                <CircleCheckBig className="h-5 w-5 shrink-0 text-emerald-500" aria-label="Done" />
              ) : (
                <span className="h-5 w-5 shrink-0 rounded-full border-2 border-muted-foreground/30" aria-label="Not done" />
              )}
              <div className="min-w-0 flex-1">
                <p className={cn("text-sm font-medium", item.done && "text-muted-foreground line-through decoration-muted-foreground/40")}>{item.label}</p>
                {!item.done && item.hint ? <p className="text-xs text-muted-foreground">{item.hint}</p> : null}
              </div>
              {!item.done && item.tab && item.tab !== "overview" ? (
                <Button variant="outline" size="sm" className="h-7 shrink-0 rounded-full px-3 text-xs" onClick={() => onOpenTab(item.tab)}>
                  Go
                  <ArrowRight className="ml-1 h-3 w-3" aria-hidden="true" />
                </Button>
              ) : null}
              {!item.done && item.tab === "overview" && /publish/i.test(`${item.id} ${item.label}`) ? (
                <Button size="sm" className="h-7 shrink-0 rounded-full px-3 text-xs" onClick={onPublish} disabled={!canPublish}>
                  Publish
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function StatusRow({ label, children }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium">{children}</span>
    </div>
  );
}

function LiveStatusCard({ status }) {
  const projects = status?.projects || {};
  return (
    <Card className="rounded-3xl border-border/60 shadow-xs">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Bot className="h-4 w-4 text-primary" aria-hidden="true" />
          The AI PM right now
        </CardTitle>
        <CardDescription>What is running on this server, whatever the training says.</CardDescription>
      </CardHeader>
      <CardContent>
        {status ? (
          <div className="divide-y">
            <StatusRow label="AI project manager">
              <Pill tone={status.enabled ? "success" : "warning"}>{status.enabled ? "On" : "Off on the server"}</Pill>
            </StatusRow>
            <StatusRow label="AI writing">
              {status.llm ? (
                <span className="font-mono text-xs">
                  {status.modelInUse || status.model || "On"}
                  {/* WS-A: picked in Rules → How the AI thinks → AI writing model */}
                  {status.modelSource === "rules" ? <span className="ml-1.5 font-sans text-muted-foreground">(chosen in Rules)</span> : null}
                </span>
              ) : (
                <span className="text-amber-600 dark:text-amber-400">Off: fixed wording only</span>
              )}
            </StatusRow>
            {status.dryRun ? (
              <StatusRow label="Dry run">
                <Pill tone="info">Nothing is really sent</Pill>
              </StatusRow>
            ) : null}
            <StatusRow label="Projects running">
              <span className="tabular-nums">
                {projects.running ?? "–"}
                <span className="text-muted-foreground"> of {projects.total ?? "–"}</span>
              </span>
            </StatusRow>
            <StatusRow label="Need a decision">
              <span className={cn("tabular-nums", status.openEscalations ? "text-amber-600 dark:text-amber-400" : "")}>{status.openEscalations ?? 0}</span>
            </StatusRow>
            <StatusRow label="Drafts waiting to be checked">
              <span className={cn("tabular-nums", status.drafts ? "text-sky-600 dark:text-sky-400" : "")}>{status.drafts ?? 0}</span>
            </StatusRow>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">The server did not send the AI PM status.</p>
        )}
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          <Button asChild variant="outline" size="sm" className="justify-between rounded-full">
            <Link to="/project-manager/ai-pm">
              AI PM projects
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm" className="justify-between rounded-full">
            <Link to="/admin/ai-pm-sops">
              Service SOPs
              <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function StatCard({ icon: Icon, label, value, detail, onClick, tone = "default" }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex flex-col gap-2 rounded-2xl border border-border/60 bg-card p-4 text-left shadow-xs transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">{label}</span>
        <Icon className={cn("h-4 w-4", tone === "active" ? "text-primary" : "text-muted-foreground/60 group-hover:text-primary")} aria-hidden="true" />
      </span>
      <span className="text-2xl font-semibold tabular-nums">{value}</span>
      <span className="text-xs text-muted-foreground">{detail}</span>
    </button>
  );
}

const FLOW = [
  { id: "draft", icon: PenLine, title: "Draft", text: "Every edit saves on its own. Real projects don't see it yet." },
  { id: "lab", icon: FlaskConical, title: "Test lab", text: "Run the real AI PM on a sample project. Nothing is sent." },
  { id: "publish", icon: Rocket, title: "Publish", text: "Makes a new version. You can roll back at any time." },
  { id: "live", icon: Bot, title: "AI PM uses it", text: "Running projects pick it up within 30 seconds." },
];

function FlowCard({ onOpenTab, onPublish }) {
  const act = { draft: () => onOpenTab("teach"), lab: () => onOpenTab("lab"), publish: onPublish, live: null };
  return (
    <Card className="rounded-3xl border-border/60 shadow-xs">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">How training reaches the AI</CardTitle>
        <CardDescription>The AI PM only ever reads the published version.</CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="flex flex-col items-stretch gap-2 md:flex-row md:items-center">
          {FLOW.map((step, index) => {
            const Icon = step.icon;
            const inner = (
              <>
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{step.title}</span>
                  <span className="block text-xs text-muted-foreground">{step.text}</span>
                </span>
              </>
            );
            const box = "flex flex-1 items-start gap-3 rounded-2xl border bg-muted/20 p-3 text-left md:flex-col";
            return (
              <li key={step.id} className="flex flex-1 flex-col items-stretch gap-2 md:flex-row md:items-center">
                {step.id === "live" ? (
                  <Link to="/project-manager/ai-pm" className={cn(box, "transition hover:border-primary/40")}>
                    {inner}
                  </Link>
                ) : (
                  <button type="button" onClick={act[step.id]} className={cn(box, "transition hover:border-primary/40")}>
                    {inner}
                  </button>
                )}
                {index < FLOW.length - 1 ? (
                  <span className="flex justify-center text-muted-foreground/50" aria-hidden="true">
                    <ArrowRight className="hidden h-4 w-4 md:block" />
                    <ArrowDown className="h-4 w-4 md:hidden" />
                  </span>
                ) : null}
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}

function LockedRulesCard({ rules }) {
  return (
    <Card className="rounded-3xl border-border/60 shadow-xs">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Lock className="h-4 w-4 text-primary" aria-hidden="true" />
          Locked rules: training can never change these
        </CardTitle>
        <CardDescription>Written in code and checked on every message the AI PM sends.</CardDescription>
      </CardHeader>
      <CardContent>
        {rules.length ? (
          <ul className="space-y-2">
            {rules.map((rule) => (
              <li key={rule} className="flex gap-2.5 rounded-xl border bg-muted/20 px-3 py-2 text-sm">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span>{rule}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            The AI never approves a phase or releases a payment, and never discusses discounts or refunds. It answers payment questions only from the project&apos;s payment plan, with fixed texts. It changes the expert or adds paid extra work only after the client taps yes, and only when the team switched that on in Rules. Who hears about each event is set in Rules, Who handles each event.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export default function OverviewTab({ checklist, stats, ctx, status, lockedRules = [], onOpenTab, onPublish, canPublish }) {
  const servicesTotal = ctx.services.length;
  return (
    <div className="space-y-6">
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <ChecklistCard checklist={checklist} onOpenTab={onOpenTab} onPublish={onPublish} canPublish={canPublish} />
        <LiveStatusCard status={status} />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard
          icon={PenLine}
          label="Style"
          value={stats.instructionsChars.toLocaleString()}
          detail={stats.instructionsChars ? `characters of ${ctx.limits.instructions.toLocaleString()}` : "Not written yet"}
          tone={stats.instructionsChars ? "active" : "default"}
          onClick={() => onOpenTab("teach")}
        />
        <StatCard icon={BookOpenText} label="FAQs" value={stats.faqs} detail="answers it may give" tone={stats.faqs ? "active" : "default"} onClick={() => onOpenTab("knowledge")} />
        <StatCard icon={NotebookPen} label="Notes" value={stats.notes} detail="longer knowledge" tone={stats.notes ? "active" : "default"} onClick={() => onOpenTab("knowledge")} />
        <StatCard
          icon={BriefcaseBusiness}
          label="Services"
          value={servicesTotal ? `${stats.services}/${servicesTotal}` : stats.services}
          detail="kinds of project covered"
          tone={stats.services ? "active" : "default"}
          onClick={() => onOpenTab("knowledge")}
        />
        <StatCard
          icon={MessageSquareText}
          label="Messages"
          value={ctx.catalog.length ? `${stats.messages}/${ctx.catalog.length}` : stats.messages}
          detail="reworded by the team"
          tone={stats.messages ? "active" : "default"}
          onClick={() => onOpenTab("messages")}
        />
        <StatCard
          icon={SlidersHorizontal}
          label="Rules"
          value={ctx.fields.length ? `${stats.settings}/${ctx.fields.length}` : stats.settings}
          detail="changed from built-in"
          tone={stats.settings ? "active" : "default"}
          onClick={() => onOpenTab("rules")}
        />
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <FlowCard onOpenTab={onOpenTab} onPublish={onPublish} />
        <LockedRulesCard rules={lockedRules} />
      </div>
    </div>
  );
}
