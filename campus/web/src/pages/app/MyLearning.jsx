import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { ArrowRight, Award, BookOpen, CalendarDays, ClipboardList, Compass, Hourglass, Link2, PlayCircle, Star, Trophy } from "lucide-react";
import { api } from "@/lib/api/client";
import { cn, formatDate, timeAgo } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/primitives";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/overlays";
import { EmptyState, ErrorState } from "@/components/ui/campus";
import { CoursePoster } from "@/components/learning/CoursePoster";
import { courseVisual } from "@/components/learning/course-visuals";
import { StudentHeader } from "@/components/student/ui";
import { ThinProgress } from "@/components/learning/CourseCard";
import { useMyOrders } from "@/components/payments/EnrolButton";
import { batchStartLabel } from "@/components/cart/batch";

function ProgressRow({ enrollment, index, batch }) {
  const c = enrollment.course;
  const done = Boolean(enrollment.completedAt);
  const to = enrollment.lastLessonId && !done ? `/app/courses/${c.id}/learn/${enrollment.lastLessonId}` : `/app/courses/${c.id}`;
  const { theme } = courseVisual(c);
  const category = c.skill?.category?.name || theme.label;
  const started = enrollment.progressPercent > 0 || enrollment.completedLessonIds.length > 0;
  return (
    <motion.li initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
      <div className="group flex flex-col overflow-hidden rounded-xl border border-line bg-surface transition-colors hover:border-line-strong sm:flex-row">
        <Link to={`/app/courses/${c.id}`} className="relative hidden shrink-0 sm:block sm:w-56 md:w-64" tabIndex={-1} aria-hidden="true">
          <CoursePoster
            course={c}
            className="h-full sm:aspect-auto sm:min-h-full"
            showTools={false}
            badge={
              <span className={cn("rounded-md bg-surface px-2 py-0.5 text-[11px] font-semibold", done ? "text-success" : "text-fg")}>
                {done ? "Completed" : started ? `${enrollment.progressPercent}% done` : "Not started"}
              </span>
            }
          />
        </Link>
        <div className="flex min-w-0 flex-1 flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-center lg:gap-6">
          <div className="min-w-0 flex-1">
            <div className="flex items-start gap-3">
              <CoursePoster course={c} size="thumb" className="size-14 sm:hidden" />
              <div className="min-w-0 flex-1">
                <span className="block truncate text-xs text-muted">
                  {category}
                </span>
                <Link to={`/app/courses/${c.id}`} className="mt-0.5 line-clamp-2 block text-base leading-snug font-semibold hover:text-primary sm:text-[17px]">
                  {c.title}
                </Link>
              </div>
            </div>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium text-muted">
              {batch ? (
                <span className="inline-flex items-center gap-1"><CalendarDays className="size-3.5" aria-hidden="true" /> {batch.name} · {batchStartLabel(batch)}</span>
              ) : (
                <span className="inline-flex items-center gap-1"><CalendarDays className="size-3.5" aria-hidden="true" /> Started {formatDate(enrollment.startedAt, { day: "numeric", month: "short" })}</span>
              )}
              {c.mentor?.name ? <span>with {c.mentor.name}</span> : null}
            </p>
            <div className="mt-4">
              <div className="mb-1.5 flex justify-between text-xs font-semibold">
                <span className="text-muted">{enrollment.completedLessonIds.length} of {c.lessonsCount} lessons</span>
                <span className={cn("tabular-nums", done ? "text-success" : "text-fg")}>{done ? "Completed" : `${enrollment.progressPercent}%`}</span>
              </div>
              <ThinProgress value={enrollment.progressPercent} done={done} className="h-1.5" />
            </div>
          </div>
          <div className="flex shrink-0 gap-2 lg:flex-col lg:items-stretch">
            <Button to={to} variant={done ? "outline" : "primary"} rightIcon={ArrowRight} className="flex-1 lg:flex-none">
              {done ? "Revisit" : started ? "Resume" : "Start course"}
            </Button>
            {done && <Button to="/app/certificates" variant="ghost" leftIcon={Award} className="flex-1 lg:flex-none">Certificate</Button>}
          </div>
        </div>
      </div>
    </motion.li>
  );
}

function SubmissionRow({ s, courseTitle }) {
  const reviewed = s.status === "REVIEWED";
  return (
    <li className="flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:p-6">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link to={`/app/courses/${s.courseId}/learn/${s.lessonId}`} className="font-bold hover:text-primary">{s.lessonTitle}</Link>
          <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold", reviewed ? "bg-success-soft text-success" : "bg-warning-soft text-warning")}>
            <span className="size-1.5 rounded-full bg-current" />
            {reviewed ? "Reviewed" : "Awaiting review"}
          </span>
        </div>
        <p className="mt-1 text-xs text-muted">{courseTitle} · submitted {timeAgo(s.createdAt)}</p>
        {s.link && (
          <a href={s.link} target="_blank" rel="noreferrer" className="mt-2 flex max-w-full items-center gap-1.5 truncate text-sm text-primary hover:underline">
            <Link2 className="size-3.5 shrink-0" /> <span className="truncate">{s.link}</span>
          </a>
        )}
        {s.feedback && <p className="mt-3 border-l-2 border-line-strong pl-3 text-sm leading-relaxed text-fg/85">{s.feedback}</p>}
      </div>
      {reviewed && s.score != null && (
        <div className="shrink-0 text-left sm:text-right">
          <p className="text-2xl leading-none font-medium tracking-tight tabular-nums">{s.score}<span className="text-sm text-muted">/{s.maxScore}</span></p>
          <p className="mt-1.5 text-xs text-muted">{formatDate(s.reviewedAt, { day: "numeric", month: "short" })}</p>
        </div>
      )}
    </li>
  );
}

export default function MyLearning() {
  const enrollments = useQuery({ queryKey: ["enrollments"], queryFn: () => api.get("/api/me/enrollments") });
  const submissions = useQuery({ queryKey: ["submissions"], queryFn: () => api.get("/api/me/submissions") });
  // batch per course: the enrolment's own batch, else the batch on its paid order
  const orders = useMyOrders();
  const paidBatch = Object.fromEntries((orders.data || []).filter((o) => o.status === "PAID" && o.batch).map((o) => [o.courseId, o.batch]));
  const batchFor = (e) => e.batch || paidBatch[e.courseId] || null;

  const list = enrollments.data || [];
  const inProgress = list.filter((e) => !e.completedAt);
  const completed = list.filter((e) => e.completedAt);
  const subs = submissions.data || [];
  const titles = Object.fromEntries(list.map((e) => [e.courseId, e.course.title]));
  const pending = subs.filter((s) => s.status === "SUBMITTED").length;
  const reviewed = subs.filter((s) => s.status === "REVIEWED" && s.score != null);
  const avg = reviewed.length ? Math.round(reviewed.reduce((a, s) => a + (s.score / (s.maxScore || 100)) * 100, 0) / reviewed.length) : null;

  const stats = [
    { label: "In progress", value: enrollments.isLoading ? "–" : inProgress.length, icon: PlayCircle, tone: "primary" },
    { label: "Completed", value: enrollments.isLoading ? "–" : completed.length, icon: Trophy, tone: "success" },
    { label: "Awaiting review", value: submissions.isLoading ? "–" : pending, icon: Hourglass, tone: "violet" },
    { label: "Avg. mentor score", value: avg == null ? "–" : `${avg}%`, icon: Star, tone: "warning" },
  ];

  const rows = (items, emptyProps) =>
    enrollments.isLoading ? (
      <div className="space-y-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-40 rounded-2xl" />)}</div>
    ) : enrollments.error ? (
      <ErrorState error={enrollments.error} onRetry={enrollments.refetch} />
    ) : items.length === 0 ? (
      <EmptyState {...emptyProps} />
    ) : (
      <ul className="space-y-4">{items.map((e, i) => <ProgressRow key={e.id} enrollment={e} index={i} batch={batchFor(e)} />)}</ul>
    );

  const toCatalog = <Button to="/app/catalog" rightIcon={ArrowRight}>Explore courses</Button>;

  return (
    <div>
      <StudentHeader
        icon={BookOpen}
        eyebrow="Learn"
        title="My learning"
        description="Your courses, progress and mentor feedback in one place."
        actions={<Button to="/app/catalog" variant="outline" leftIcon={Compass} >Explore courses</Button>}
      />

      <dl className="mb-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="flex min-w-0 flex-col-reverse rounded-xl border border-line bg-surface p-4">
            <dt className="mt-1.5 text-[13px] leading-tight text-muted">{s.label}</dt>
            <dd className="text-xl leading-none font-semibold tabular-nums">{s.value}</dd>
          </div>
        ))}
      </dl>

      <Tabs defaultValue="progress">
        <TabsList className="h-12 p-1 [&>button]:px-4 [&>button]:py-2 sm:[&>button]:px-5">
          <TabsTrigger value="progress">In progress{inProgress.length ? ` · ${inProgress.length}` : ""}</TabsTrigger>
          <TabsTrigger value="completed">Completed{completed.length ? ` · ${completed.length}` : ""}</TabsTrigger>
          <TabsTrigger value="all">All{list.length ? ` · ${list.length}` : ""}</TabsTrigger>
          <TabsTrigger value="submissions">Submissions{subs.length ? ` · ${subs.length}` : ""}</TabsTrigger>
        </TabsList>
        <TabsContent value="progress">
          {rows(inProgress, { icon: BookOpen, title: "Nothing in progress", description: "Pick a course and join a batch. Your courses show up here.", action: toCatalog })}
        </TabsContent>
        <TabsContent value="completed">
          {rows(completed, { icon: Trophy, title: "No completed courses yet", description: "Finish every lesson in a course to get its certificate." })}
        </TabsContent>
        <TabsContent value="all">
          {rows(list, { icon: BookOpen, title: "You have no courses yet", description: "Browse the catalogue, pick a skill and join a dated batch.", action: toCatalog })}
        </TabsContent>
        <TabsContent value="submissions">
          {submissions.isLoading ? (
            <div className="space-y-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}</div>
          ) : submissions.error ? (
            <ErrorState error={submissions.error} onRetry={submissions.refetch} />
          ) : subs.length === 0 ? (
            <EmptyState icon={ClipboardList} title="No submissions yet" description="Assignments reviewed by mentors become verified proof on your Skill Passport." />
          ) : (
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface shadow-sm">{subs.map((s) => <SubmissionRow key={s.id} s={s} courseTitle={titles[s.courseId] || "Course"} />)}</ul>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
