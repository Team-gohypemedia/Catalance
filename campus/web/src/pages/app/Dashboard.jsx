import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from "recharts";
import {
  ArrowRight, ArrowUpRight, Award, BadgeCheck, BookOpen, Briefcase, CalendarDays, Check, CheckCircle2, Clock, Compass, FileCheck2, Flame, Hourglass,
  Inbox, PlayCircle, Receipt, RotateCcw, Send, ShoppingBag, Video,
} from "lucide-react";
import { api } from "@/lib/api/client";
import { useAuth } from "@/context/AuthContext";
import { DIVISIONS, cn, formatDate, formatDuration, formatINR, formatNumber } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge, Skeleton } from "@/components/ui/primitives";
import { Progress } from "@/components/ui/overlays";
import { DivisionBadge, EmptyState, ErrorState } from "@/components/ui/campus";
import { CourseCard } from "@/components/learning/CourseCard";
import { CoursePoster } from "@/components/learning/CoursePoster";
import { Img } from "@/components/marketing/Img";
import { LESSON_TYPES } from "@/components/learning/meta";
import { ProgressRing } from "@/components/learning/ProgressRing";
import { AspirantPlanCard } from "@/components/aspirants/AspirantPlanCard";
import { NoGuarantee } from "@/components/marketing/NoGuarantee";
import { usePlatformConfig } from "@/lib/platform";
import { useCart } from "@/components/cart/useCart";
import { useMyOrders } from "@/components/payments/EnrolButton";
import { Panel, SectionTitle, StatTile } from "@/components/student/ui";

const reveal = { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.25, ease: "easeOut" } };

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-9 w-72" />
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Skeleton className="h-72 rounded-xl lg:col-span-2" />
        <Skeleton className="h-72 rounded-xl" />
      </div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-36 rounded-2xl" />)}
      </div>
    </div>
  );
}

/* ───────────────────────── hero: continue learning ───────────────────────── */

function ContinueCard({ item }) {
  const next = item.nextLesson;
  const NextIcon = next ? LESSON_TYPES[next.type]?.icon || PlayCircle : PlayCircle;
  const done = item.completedLessonIds?.length ?? null;
  const resumeTo = next ? `/app/courses/${item.course.id}/learn/${next.id}` : `/app/courses/${item.course.id}`;
  return (
    <motion.section {...reveal} aria-labelledby="continue-title" className="lg:col-span-2">
      <Panel className="flex h-full flex-col overflow-hidden sm:flex-row">
        <Link to={resumeTo} tabIndex={-1} aria-hidden="true" className="block shrink-0 sm:w-[42%] sm:max-w-[360px]">
          <CoursePoster course={item.course} className="aspect-video h-full w-full rounded-none sm:aspect-auto sm:min-h-52" badge={<span />} />
        </Link>
        <div className="flex min-w-0 flex-1 flex-col p-5 sm:p-6">
          <p className="text-[13px] font-medium text-muted">Continue learning</p>
          <h2 id="continue-title" className="font-display mt-1 text-xl leading-snug font-bold tracking-tight text-balance text-fg sm:text-[22px]">
            <Link to={resumeTo} className="hover:text-primary">{item.course.title}</Link>
          </h2>
          {item.course.mentor?.name && <p className="mt-0.5 text-sm text-muted">with {item.course.mentor.name}</p>}

          <div className="mt-4">
            <div className="mb-1.5 flex items-center justify-between text-xs text-muted">
              <span>{done != null && item.course.lessonsCount ? `${done} of ${item.course.lessonsCount} lessons done` : "Your progress"}</span>
              <span className="font-semibold text-fg tabular-nums">{item.progressPercent}%</span>
            </div>
            <Progress value={item.progressPercent} className="h-1.5" aria-label="Course progress" />
          </div>

          {next && (
            <p className="mt-4 flex min-w-0 items-center gap-2 text-sm text-muted">
              <NextIcon className="size-4 shrink-0 text-subtle" strokeWidth={1.9} aria-hidden="true" />
              <span className="shrink-0">Up next:</span>
              <span className="truncate font-medium text-fg">{next.title}</span>
              {next.durationMinutes ? <span className="shrink-0 text-xs">· {formatDuration(next.durationMinutes)}</span> : null}
            </p>
          )}

          <div className="mt-auto flex flex-wrap items-center gap-2 pt-5">
            <Button to={resumeTo}>{next ? "Resume" : "Open course"}</Button>
            <Button to={`/app/courses/${item.course.id}`} variant="ghost">Syllabus</Button>
          </div>
        </div>
      </Panel>
    </motion.section>
  );
}

function StartCard() {
  return (
    <motion.section {...reveal} className="lg:col-span-2">
      <Panel className="flex h-full flex-col overflow-hidden sm:flex-row">
        <Img photo="mobileLearner" alt="" ratio={null} sizes="(min-width: 640px) 360px, 100vw" priority className="aspect-video w-full shrink-0 rounded-none border-0 sm:aspect-auto sm:min-h-56 sm:w-[42%] sm:max-w-[360px]" />
        <div className="flex flex-1 flex-col justify-center p-5 sm:p-7">
          <h2 className="font-display text-2xl leading-tight font-bold tracking-tight">Pick your first course</h2>
          <p className="mt-2 max-w-md text-sm text-muted sm:text-[15px]">Learn with practical lessons in a dated batch. Pass one final task to get verified.</p>
          <div className="mt-5">
            <Button to="/app/catalog" rightIcon={ArrowRight}>Explore courses</Button>
          </div>
        </div>
      </Panel>
    </motion.section>
  );
}

/* ───────────────────────── next step ───────────────────────── */

const NEXT_ICONS = {
  VIEW_OFFER: Inbox,
  REASSESS: RotateCcw,
  VERIFY: BadgeCheck,
  SUBMIT_ASSESSMENT: Send,
  PAYMENT: Receipt,
  CONTINUE_LESSON: PlayCircle,
  START_ASSESSMENT: FileCheck2,
  UNDER_REVIEW: Hourglass,
  VERIFICATION_PENDING: Hourglass,
  OPPORTUNITIES: Inbox,
  EXPLORE: Compass,
  CART: ShoppingBag,
};

function NextActionCard({ action, wide = false }) {
  const Icon = NEXT_ICONS[action.kind] || ArrowRight;
  return (
    <motion.section {...reveal} aria-labelledby="next-step-title" className={cn(wide && "lg:col-span-3")}>
      <Panel className={cn("flex h-full flex-col p-5 sm:p-6", wide && "sm:flex-row sm:items-center sm:gap-6")}>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[13px] font-medium text-primary">
            <Icon className="size-4" strokeWidth={2} aria-hidden="true" /> Your next step
          </p>
          <h2 id="next-step-title" className="font-display mt-1.5 text-lg leading-snug font-bold tracking-tight text-balance">{action.title}</h2>
          {action.body && <p className="mt-1.5 text-sm text-muted">{action.body}</p>}
        </div>
        <Button to={action.to} rightIcon={ArrowRight} className={cn("w-full", wide ? "mt-5 sm:mt-0 sm:w-auto" : "mt-6")}>
          {action.cta}
        </Button>
      </Panel>
    </motion.section>
  );
}

/* ───────────────────────── Learn & Earn path ───────────────────────── */

const PASSED_STATES = ["PASSED", "VERIFIED"];
const SUBMITTED_STATES = ["SUBMITTED", "UNDER_REVIEW", "APPEAL_PENDING", "REASSESSMENT_REQUIRED", "FAILED", ...PASSED_STATES];

function JourneyCard({ enrolled, learned, assessed, verified }) {
  const steps = [
    { label: "Enrol in a course", hint: "Pick a skill and a batch", done: enrolled, to: "/app/catalog" },
    { label: "Finish the lessons", hint: "Practical lessons and tasks", done: learned, to: "/app/learn" },
    { label: "Submit the assessment", hint: "One final practical task", done: assessed, to: "/app/assessments" },
    { label: "Get verified", hint: "Pass and complete your profile", done: verified, to: "/app/skills" },
    { label: "Eligible for projects", hint: "Considered for Catalance client work", done: verified, to: "/app/opportunities" },
  ];
  const current = steps.findIndex((s) => !s.done);
  const doneCount = steps.filter((s) => s.done).length;
  return (
    <Panel className="flex h-full flex-col p-5 sm:p-6">
      <div className="mb-5 flex items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold tracking-tight">Your Learn &amp; Earn path</h2>
          <p className="mt-0.5 text-[13px] text-muted">{doneCount} of {steps.length} steps done</p>
        </div>
      </div>
      <ol className="relative space-y-1">
        {steps.map((s, i) => {
          const active = i === current;
          return (
            <li key={s.label} className="relative">
              {i < steps.length - 1 && (
                <span aria-hidden="true" className={cn("absolute top-10 left-[19px] h-[calc(100%-24px)] w-0.5 rounded-full", s.done ? "bg-success" : "bg-line")} />
              )}
              <Link to={s.to} className={cn("group flex items-center gap-3 rounded-xl p-1.5 pr-2 transition-colors hover:bg-surface-2", active && "bg-surface-2")}>
                <span
                  className={cn(
                    "relative flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ring-4 ring-surface",
                    s.done ? "bg-success text-white" : active ? "bg-primary text-primary-fg" : "border-2 border-line-strong bg-surface text-muted",
                    active && "ring-surface-2",
                  )}
                  style={{ marginLeft: 5 }}
                >
                  {s.done ? <Check className="size-4" strokeWidth={3} aria-hidden="true" /> : i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cn("block text-sm font-semibold", s.done ? "text-muted" : "text-fg")}>{s.label}</span>
                  <span className="block truncate text-xs text-muted">{s.hint}</span>
                </span>
                {active && <ArrowRight className="size-4 shrink-0 text-primary" aria-hidden="true" />}
                <span className="sr-only">{s.done ? "(done)" : active ? "(current step)" : ""}</span>
              </Link>
            </li>
          );
        })}
      </ol>
      <NoGuarantee className="mt-4 border-t border-line pt-4" />
    </Panel>
  );
}

/* ───────────────────────── batches ───────────────────────── */

function BatchesCard({ items, loading }) {
  return (
    <Panel className="flex h-full flex-col p-5 sm:p-6">
      <SectionTitle title="Your batches" hint="Start dates of the batches you joined" link="/app/learn" linkLabel="My learning" />
      {loading ? (
        <div className="space-y-3">{Array.from({ length: 2 }).map((_, i) => <Skeleton key={i} className="h-16 rounded-xl" />)}</div>
      ) : items.length === 0 ? (
        <EmptyState icon={CalendarDays} title="No batch yet" description="When you join a dated batch, its start date shows here." action={<Button to="/app/catalog" size="sm" variant="outline">Find a batch</Button>} className="flex-1 border-dashed py-8 shadow-none" />
      ) : (
        <ul className="space-y-2.5">
          {items.slice(0, 4).map(({ batch, course }) => {
            const started = new Date(batch.startDate) <= new Date();
            return (
              <li key={`${course.id}-${batch.id}`}>
                <Link to={`/app/courses/${course.id}`} className="group flex items-center gap-3.5 rounded-xl border border-line p-2.5 transition-colors hover:border-line-strong hover:bg-surface-2">
                  <span className="flex w-12 shrink-0 flex-col items-center rounded-lg border border-line py-1.5">
                    <span className="text-[10px] font-semibold text-primary uppercase">{formatDate(batch.startDate, { month: "short" })}</span>
                    <span className="text-lg leading-none font-semibold">{formatDate(batch.startDate, { day: "numeric" })}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold group-hover:text-primary">{course.title}</span>
                    <span className="block truncate text-xs text-muted">{batch.name}</span>
                  </span>
                  <Badge tone={started ? "success" : "sky"} className="shrink-0 font-semibold">{started ? "Started" : "Upcoming"}</Badge>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

/* ───────────────────────── assessments / skills / offers ───────────────────────── */

/** Assessment status chips (spec §8.1 states). */
const ASSESSMENT_STATUS = {
  NOT_STARTED: { label: "Not started", tone: "neutral" },
  IN_PROGRESS: { label: "In progress", tone: "sky" },
  SUBMITTED: { label: "Submitted", tone: "violet" },
  UNDER_REVIEW: { label: "Under review", tone: "violet" },
  PASSED: { label: "Passed", tone: "success" },
  REASSESSMENT_REQUIRED: { label: "Reassessment required", tone: "warning" },
  FAILED: { label: "Not passed", tone: "danger" },
  APPEAL_PENDING: { label: "Appeal pending", tone: "warning" },
  VERIFIED: { label: "Verified", tone: "success" },
};

const LEVEL_LABEL = { BEGINNER: "Beginner", INTERMEDIATE: "Intermediate", ADVANCED: "Advanced", STANDARD: "Standard" };

function AssessmentsCard({ items }) {
  return (
    <Panel className="h-full p-5 sm:p-6">
      <SectionTitle title="Assessments" hint="One final practical task per course" link="/app/assessments" linkLabel="All" />
      {items.length === 0 ? (
        <EmptyState icon={FileCheck2} title="No assessments yet" description="Enrol in a course to see its final assessment here." className="border-dashed py-8 shadow-none" />
      ) : (
        <ul className="space-y-2">
          {items.slice(0, 4).map((a) => {
            const st = ASSESSMENT_STATUS[a.status] || ASSESSMENT_STATUS.NOT_STARTED;
            return (
              <li key={a.course.id}>
                <Link to={`/app/assessments/${a.course.id}`} className="group flex items-center gap-3 rounded-lg border border-line px-3.5 py-3 transition-colors hover:bg-surface-2">
                  <FileCheck2 className="size-[18px] shrink-0 text-subtle" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold transition-colors group-hover:text-primary">{a.course.title}</p>
                    <Badge tone={st.tone} className="mt-1 font-semibold sm:hidden">{st.label}</Badge>
                    <p className="mt-0.5 text-xs text-muted">
                      {a.totalScore != null ? `${a.totalScore}/100` : a.attemptNo ? `Attempt ${a.attemptNo}` : "Not started"}
                      {a.reassessUntil && a.status === "REASSESSMENT_REQUIRED" ? ` · by ${formatDate(a.reassessUntil, { day: "numeric", month: "short" })}` : ""}
                    </p>
                  </div>
                  <Badge tone={st.tone} className="hidden font-semibold sm:inline-flex">{st.label}</Badge>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function SkillsCard({ skills }) {
  const active = skills.filter((s) => s.status === "ACTIVE");
  return (
    <Panel className="flex h-full flex-col p-5 sm:p-6">
      <SectionTitle title="Verified skills" hint="Passed and checked by Catalance" link="/app/skills" linkLabel="My skills" />
      {active.length === 0 ? (
        <EmptyState icon={BadgeCheck} title="No verified skills yet" description="Pass a final assessment and complete your profile to get verified." className="border-dashed py-8 shadow-none" />
      ) : (
        <ul className="flex flex-wrap gap-2">
          {active.map((v) => (
            <li key={v.id}>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-sm font-medium text-fg">
                <BadgeCheck className="size-4 text-success" strokeWidth={2} aria-hidden="true" />
                {v.skill?.name}
                <span className="text-xs font-medium text-muted">· {LEVEL_LABEL[v.level] || v.level}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function OffersCard({ offers }) {
  if (!offers.length) return null;
  return (
    <Panel className="p-5 sm:p-6">
      <SectionTitle title="Open project offers" hint="Reply before the offer expires" link="/app/opportunities" linkLabel="All offers" />
      <ul className="space-y-2">
        {offers.map((o) => (
          <li key={o.id}>
            <Link to={`/app/projects/${o.id}`} className="group flex items-center gap-4 rounded-xl border border-line px-4 py-3 transition-colors hover:border-line-strong hover:bg-surface-2">
              <Briefcase className="size-[18px] shrink-0 text-success" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold transition-colors group-hover:text-primary">{o.title}</p>
                {o.expiresAt && <p className="mt-0.5 text-xs text-muted">Expires {formatDate(o.expiresAt, { day: "numeric", month: "short" })}</p>}
              </div>
              <span className="font-display shrink-0 text-base font-semibold tabular-nums">{formatINR(o.payoutINR)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/* ───────────────────────── activity / rank / sessions / gigs ───────────────────────── */

function GoalCard({ goal, streak, showStreak }) {
  const pct = Math.round((goal.doneMinutes / Math.max(1, goal.targetMinutes)) * 100);
  const done = goal.doneMinutes >= goal.targetMinutes;
  return (
    <Panel className="flex h-full flex-col p-5 sm:p-6">
      <h2 className="font-display text-lg font-bold tracking-tight">Today's goal</h2>
      <div className="flex flex-1 items-center gap-5 py-4 lg:flex-col lg:justify-center lg:text-center">
        <ProgressRing value={pct} size={108} stroke={9} color={done ? "var(--success)" : "var(--primary)"}>
          <span className="font-display text-2xl leading-none font-semibold tabular-nums">{goal.doneMinutes}</span>
          <span className="mt-1 text-[11px] text-muted">of {goal.targetMinutes} min</span>
        </ProgressRing>
        <div>
          <p className="font-semibold">{done ? "Goal done for today" : `${goal.targetMinutes - goal.doneMinutes} minutes to go`}</p>
          <p className="mt-1 text-sm text-muted">{done ? "Nicely done. Rest or keep going." : "One short lesson gets you there."}</p>
        </div>
      </div>
      {showStreak && (
        <p className="flex items-center justify-center gap-1.5 border-t border-line pt-4 text-xs text-muted">
          <Flame className="size-3.5 text-primary" aria-hidden="true" /> {streak}-day streak{done ? ", safe for today" : ""}
        </p>
      )}
    </Panel>
  );
}

function ActivityTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-md">
      <p className="font-medium">{label}</p>
      <p className="text-muted">{d.minutes} min learned</p>
      {payload[0].payload.showPoints && <p className="text-muted">{formatNumber(d.points)} pts earned</p>}
    </div>
  );
}

function WeeklyCard({ data: raw, showPoints }) {
  const data = raw.map((d) => ({ ...d, showPoints }));
  const totalMin = data.reduce((s, d) => s + d.minutes, 0);
  const totalPts = data.reduce((s, d) => s + d.points, 0);
  const activeDays = data.filter((d) => d.minutes > 0).length;
  const stats = [[formatDuration(totalMin), "learned"], ...(showPoints ? [[formatNumber(totalPts), "points"]] : []), [`${activeDays}/7`, "active days"]];
  return (
    <Panel className="h-full p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-bold tracking-tight">This week</h2>
          <p className="mt-0.5 text-[13px] text-muted">Minutes learned per day</p>
        </div>
        <dl className="flex gap-6 sm:gap-8">
          {stats.map(([v, l]) => (
            <div key={l}>
              <dt className="sr-only">{l}</dt>
              <dd className="font-display text-lg leading-none font-semibold tabular-nums sm:text-xl">{v}</dd>
              <dd className="mt-1 text-[11px] text-muted">{l}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="mt-5 h-44" role="img" aria-label={`Bar chart of minutes learned over the last 7 days, ${totalMin} minutes in total`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 0, left: -28, bottom: 0 }} barCategoryGap="30%">
            <CartesianGrid vertical={false} stroke="var(--line)" />
            <XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fill: "var(--subtle)", fontSize: 12 }} dy={6} />
            <YAxis axisLine={false} tickLine={false} tick={{ fill: "var(--subtle)", fontSize: 11 }} allowDecimals={false} />
            <ChartTooltip content={<ActivityTooltip />} cursor={{ fill: "var(--surface-2)", radius: 6 }} />
            <Bar dataKey="minutes" radius={[6, 6, 0, 0]} maxBarSize={36} isAnimationActive={false}>
              {data.map((d, i) => (
                <Cell key={d.day + i} fill="var(--primary)" fillOpacity={i === data.length - 1 ? 1 : 0.35} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-3 flex items-center gap-4 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-primary/35" /> Past days</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-primary" /> Today</span>
      </p>
    </Panel>
  );
}

function RankCard({ rank, college }) {
  const order = Object.keys(DIVISIONS);
  const next = order[order.indexOf(rank.division) + 1];
  const curMin = DIVISIONS[rank.division]?.min || 0;
  const pct = rank.nextDivisionAt ? Math.round(((rank.seasonPoints - curMin) / (rank.nextDivisionAt - curMin)) * 100) : 100;
  return (
    <Link to="/app/leaderboard" className="group block h-full rounded-xl border border-line bg-surface p-5 transition-colors hover:border-line-strong sm:p-6">
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold tracking-tight">Season rank</h2>
          <ArrowUpRight className="size-4 text-subtle transition-colors group-hover:text-primary" aria-hidden="true" />
        </div>
        <div className="mt-4 flex items-end gap-3">
          <p className="text-4xl leading-none font-semibold tabular-nums">#{formatNumber(rank.position)}</p>
          <DivisionBadge division={rank.division} size="md" className="mb-1" />
        </div>
        <p className="mt-2 text-sm text-muted">
          in India this season
          {rank.collegePosition ? ` · #${rank.collegePosition} at ${college?.shortName || "your college"}` : ""}
        </p>
        <div className="mt-auto pt-8">
          <div className="mb-2 flex justify-between gap-2 text-xs">
            <span className="font-semibold tabular-nums">{formatNumber(rank.seasonPoints)} pts</span>
            {next && <span className="text-muted">{DIVISIONS[next].label} at {formatNumber(rank.nextDivisionAt)}</span>}
          </div>
          <Progress value={Math.min(100, pct)} className="h-1.5" />
          <p className="mt-2.5 text-xs text-muted">
            {next ? `${formatNumber(rank.nextDivisionAt - rank.seasonPoints)} pts to ${DIVISIONS[next].label}, about ${Math.ceil((rank.nextDivisionAt - rank.seasonPoints) / 20)} lessons` : "Top division. Defend it."}
          </p>
        </div>
      </div>
    </Link>
  );
}

function SessionsCard({ sessions }) {
  return (
    <Panel className="h-full p-5 sm:p-6">
      <SectionTitle title="Upcoming sessions" hint="1:1 time with working freelancers" link="/app/mentors" linkLabel="Book" />
      {sessions.length === 0 ? (
        <EmptyState icon={CalendarDays} title="No sessions booked" description="A 30-minute 1:1 with a working freelancer can save you weeks." action={<Button to="/app/mentors" size="sm" variant="outline">Find a mentor</Button>} className="border-dashed py-8 shadow-none" />
      ) : (
        <ul className="divide-y divide-line">
          {sessions.map((s) => (
            <li key={s.id} className="flex items-center gap-4 py-3.5 first:pt-0 last:pb-0">
              <div className="flex w-11 shrink-0 flex-col items-center rounded-lg border border-line py-1.5">
                <span className="text-[10px] font-semibold text-primary uppercase">{formatDate(s.date || s.startsAt, { month: "short" })}</span>
                <span className="text-base leading-none font-semibold">{formatDate(s.date || s.startsAt, { day: "numeric" })}</span>
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{s.topic}</p>
                <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted"><Clock className="size-3" aria-hidden="true" /> {s.time} · {s.mentor?.name}</p>
              </div>
              {s.meetLink && (
                <a href={s.meetLink} target="_blank" rel="noreferrer" className="flex size-10 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg" aria-label={`Join session: ${s.topic}`}>
                  <Video className="size-4" strokeWidth={1.75} />
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function GigsCard({ gigs, stage }) {
  return (
    <Panel className="h-full p-5 sm:p-6">
      <SectionTitle title="Practice gigs" hint={`Earn ladder stage ${stage} of 5`} link="/app/gigs" linkLabel="All gigs" />
      {gigs.length === 0 ? (
        <EmptyState icon={Briefcase} title="Gigs unlock soon" description="Finish lessons and assignments to unlock practice gigs." className="border-dashed py-8 shadow-none" />
      ) : (
        <ul className="divide-y divide-line">
          {gigs.map((g) => (
            <li key={g.id}>
              <Link to={`/app/gigs/${g.id}`} className="group flex items-center gap-4 py-3.5">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-2 text-sm font-semibold text-muted">
                  {(g.company?.name || "?").slice(0, 1)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold transition-colors group-hover:text-primary">{g.title}</p>
                  <p className="mt-0.5 truncate text-xs text-muted">{g.company?.name} · {g.durationDays} days</p>
                </div>
                <span className="shrink-0 text-sm font-semibold tabular-nums">{formatINR(g.payoutINR)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/* ───────────────────────── page ───────────────────────── */

export default function Dashboard() {
  const { user: authUser } = useAuth();
  const { flags } = usePlatformConfig();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["dashboard"], queryFn: () => api.get("/api/me/dashboard") });
  // the same lists My learning and Certificates use, for real totals and batch dates
  const enrollments = useQuery({ queryKey: ["enrollments"], queryFn: () => api.get("/api/me/enrollments") });
  const certificates = useQuery({ queryKey: ["certificates"], queryFn: () => api.get("/api/me/certificates") });
  const orders = useMyOrders();
  const cart = useCart();

  if (isLoading) return <DashboardSkeleton />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;

  const user = data.user || authUser;
  const firstName = user?.name?.split(" ")[0] || "there";
  const [hero, ...moreInProgress] = data.continueLearning || [];
  const today = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" });
  const gamified = Boolean(flags.gamification && data.rank);
  // a waiting cart outranks the generic "explore" / "opportunities" nudges
  const cartCount = cart.data?.count ?? cart.data?.items?.length ?? 0;
  const nextAction =
    cartCount > 0 && (!data.nextAction || ["EXPLORE", "OPPORTUNITIES"].includes(data.nextAction.kind))
      ? {
          kind: "CART",
          title: "Finish booking your seat",
          body: `${cartCount} ${cartCount === 1 ? "course" : "courses"} in your cart · ${formatINR(cart.data.totalINR)} total. Seats are confirmed when you pay.`,
          cta: "Go to cart",
          to: "/app/cart",
        }
      : data.nextAction;

  // today's goal sits in the hero row unless that slot holds the next step
  const goalBelow = Boolean(nextAction);

  // real totals
  const list = enrollments.data || [];
  const inProgressCount = enrollments.data ? list.filter((e) => !e.completedAt).length : (data.continueLearning || []).length;
  const lessonsDone = list.reduce((s, e) => s + (e.completedLessonIds?.length || 0), 0);
  const certCount = certificates.data?.length ?? 0;
  const verifiedCount = (data.verifiedSkills || []).filter((v) => v.status === "ACTIVE").length;

  // batches: the enrolment's own batch, else the batch on its paid order
  const paidBatch = Object.fromEntries((orders.data || []).filter((o) => o.status === "PAID" && o.batch).map((o) => [o.courseId, o.batch]));
  const batches = list
    .filter((e) => !e.completedAt)
    .map((e) => ({ batch: e.batch || paidBatch[e.courseId] || null, course: e.course }))
    .filter((b) => b.batch?.startDate)
    .sort((a, b) => new Date(a.batch.startDate) - new Date(b.batch.startDate));

  // journey checklist from real states
  const assessments = data.assessments || [];
  const journey = {
    enrolled: list.length > 0 || (data.continueLearning || []).length > 0,
    learned: list.some((e) => e.completedAt) || assessments.some((a) => a.status !== "NOT_STARTED"),
    assessed: assessments.some((a) => SUBMITTED_STATES.includes(a.status)),
    verified: verifiedCount > 0,
  };

  return (
    <div className="space-y-6 sm:space-y-8">
      <header className="flex flex-col gap-4 border-b border-line pb-5 sm:flex-row sm:items-end sm:justify-between sm:pb-6">
        <div className="min-w-0">
          <p className="text-sm font-medium text-muted">{today}</p>
          <h1 className="font-display mt-0.5 text-2xl leading-tight font-bold tracking-tight sm:text-[30px]">
            {greeting()}, {firstName}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          {gamified && (
            <span className="inline-flex h-9 w-fit items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-[13px] font-medium">
              <DivisionBadge division={user?.division} size="sm" />
            </span>
          )}
          <Button to="/app/catalog" variant="outline" leftIcon={Compass}>Explore courses</Button>
        </div>
      </header>

      {/* hero row */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {hero ? (
          <>
            <ContinueCard item={hero} />
            {nextAction ? <NextActionCard action={nextAction} /> : <GoalCard goal={data.todayGoal} streak={user?.streak ?? 0} showStreak={gamified} />}
          </>
        ) : nextAction ? (
          <NextActionCard action={nextAction} wide />
        ) : (
          <>
            <StartCard />
            <GoalCard goal={data.todayGoal} streak={user?.streak ?? 0} showStreak={gamified} />
          </>
        )}
      </div>

      {/* quick stats */}
      <section aria-label="Your numbers" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile icon={BookOpen} label="In progress" value={inProgressCount} to="/app/learn" />
        <StatTile icon={CheckCircle2} label="Lessons done" value={enrollments.isLoading ? "–" : lessonsDone} to="/app/learn" />
        <StatTile icon={Award} label="Certificates" value={certificates.isLoading ? "–" : certCount} to="/app/certificates" />
        <StatTile icon={BadgeCheck} label="Verified skills" value={verifiedCount} to="/app/skills" />
      </section>

      <OffersCard offers={data.openOffers || []} />

      {flags.aspirants && data.aspirantPlan && <AspirantPlanCard plan={data.aspirantPlan} aspirant={user?.aspirant || authUser?.aspirant} />}

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        <JourneyCard {...journey} />
        <div className="flex flex-col gap-5">
          <BatchesCard items={batches} loading={enrollments.isLoading} />
          {moreInProgress.length > 0 && (
            <Panel className="p-5 sm:p-6">
              <SectionTitle title="Also in progress" link="/app/learn" linkLabel="My learning" />
              <ul className="space-y-2.5">
                {moreInProgress.slice(0, 3).map((e) => (
                  <li key={e.id}>
                    <Link
                      to={e.nextLesson ? `/app/courses/${e.course.id}/learn/${e.nextLesson.id}` : `/app/courses/${e.course.id}`}
                      className="group flex items-center gap-3.5 rounded-xl p-1.5 transition-colors hover:bg-surface-2"
                    >
                      <CoursePoster course={e.course} size="thumb" className="size-12" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold transition-colors group-hover:text-primary">{e.course.title}</p>
                        <p className="mt-0.5 truncate text-xs text-muted">{e.nextLesson ? `Next: ${e.nextLesson.title}` : "All lessons done"}</p>
                        <div className="mt-2 flex items-center gap-3">
                          <Progress value={e.progressPercent} className="h-1.5 flex-1" />
                          <span className="text-xs font-semibold text-muted tabular-nums">{e.progressPercent}%</span>
                        </div>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <AssessmentsCard items={assessments} />
        <SkillsCard skills={data.verifiedSkills || []} />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className={goalBelow || gamified ? "lg:col-span-2" : "lg:col-span-3"}>
          <WeeklyCard data={data.weeklyActivity || []} showPoints={gamified} />
        </div>
        {goalBelow && <GoalCard goal={data.todayGoal} streak={user?.streak ?? 0} showStreak={gamified} />}
        {gamified && <RankCard rank={data.rank} college={user?.college} />}
      </div>

      {(flags.mentorBooking || flags.gigs) && (
        <div className={cn("grid grid-cols-1 gap-5", flags.mentorBooking && flags.gigs && "lg:grid-cols-2")}>
          {flags.mentorBooking && <SessionsCard sessions={data.upcomingSessions || []} />}
          {flags.gigs && <GigsCard gigs={data.openGigsForYou || []} stage={user?.ladderStage ?? 1} />}
        </div>
      )}

      <section className="pt-2" aria-labelledby="rec-title">
        <div className="mb-4 flex items-end justify-between gap-3">
          <div>
            <h2 id="rec-title" className="font-display text-xl font-bold tracking-tight">Recommended for you</h2>
            <p className="mt-0.5 text-[13px] text-muted">Picked from your goal and interests</p>
          </div>
          <Link to="/app/catalog" className="inline-flex min-h-10 shrink-0 items-center gap-1 text-sm font-semibold text-primary hover:underline">
            Explore all <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
        {(data.recommended || []).length === 0 ? (
          <EmptyState icon={Compass} title="You've enrolled in everything" description="New courses are added regularly. Check back soon." />
        ) : (
          <div className="scrollbar-none -mx-4 flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-2 sm:gap-5 sm:overflow-visible sm:px-0 xl:grid-cols-4">
            {data.recommended.map((c, i) => (
              <div key={c.id} className="w-[78%] max-w-[320px] shrink-0 snap-start sm:w-auto sm:max-w-none">
                <CourseCard course={c} index={i} />
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
