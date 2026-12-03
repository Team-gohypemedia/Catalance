import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowRight, Compass } from "lucide-react";
import { api } from "@/lib/api/client";
import { useAuth } from "@/context/AuthContext";
import { formatDuration, formatINR } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge, Skeleton } from "@/components/ui/primitives";
import { Avatar } from "@/components/ui/overlays";
import { EmptyState, ErrorState } from "@/components/ui/campus";
import { LANGUAGE_SHORT, LESSON_TYPES } from "@/components/learning/meta";
import { COURSE_STATUS, LEVEL_CONTENT, LEVEL_LABELS, enrolmentChip, feeParts } from "@/components/learning/catalog-meta";
import { courseVisual } from "@/components/learning/course-visuals";
import { EnrolButton } from "@/components/payments/EnrolButton";
import { CourseAssessmentPanel } from "@/components/assessment/CourseAssessmentPanel";
import { NoGuarantee } from "@/components/marketing/NoGuarantee";
import { usePlatformConfig } from "@/lib/platform";
import { ThinProgress } from "@/components/learning/CourseCard";
import { lineForCourse, useCart } from "@/components/cart/useCart";
import { CourseHero } from "@/components/course/CourseHero";
import { PurchaseCard, usesBatches } from "@/components/course/PurchaseCard";
import { BuildCards, Checklist, Curriculum, FaqList, JourneySteps, SectionHeading } from "@/components/course/CourseSections";

function DetailSkeleton() {
  return (
    <div className="mx-auto grid max-w-[1320px] gap-x-12 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-4">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-10 w-3/4" />
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="mt-8 h-48 w-full rounded-lg" />
        <Skeleton className="h-72 w-full rounded-lg" />
      </div>
      <Skeleton className="hidden h-[34rem] w-full rounded-xl xl:block" />
    </div>
  );
}

const cleanModuleTitle = (t = "") => t.replace(/^module\s*\d+\s*[:.\-–]\s*/i, "");

const SECTIONS = [
  { id: "overview", label: "Overview" },
  { id: "curriculum", label: "Curriculum" },
  { id: "assessment", label: "Assessment" },
  { id: "faqs", label: "FAQs" },
];

export default function CourseDetail() {
  const { courseId } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, refreshUser } = useAuth();
  const config = usePlatformConfig();
  const cart = useCart();
  const { data: course, isLoading, error, refetch } = useQuery({
    queryKey: ["course", courseId],
    queryFn: () => api.get(`/api/courses/${courseId}`),
    retry: (n, e) => e?.status !== 404 && n < 2,
  });

  const lessons = course?.modules?.flatMap((m) => m.lessons) || [];
  const enrollment = course?.enrollment;
  const resumeLesson = enrollment ? lessons.find((l) => !l.completed) || lessons.find((l) => l.id === enrollment.lastLessonId) || lessons[0] : lessons[0];
  const resumeTo = course && resumeLesson ? `/app/courses/${course.id}/learn/${resumeLesson.id}` : undefined;

  const onEnrolled = () => {
    qc.invalidateQueries({ queryKey: ["course", courseId] });
    qc.invalidateQueries({ queryKey: ["enrollments"] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
    qc.invalidateQueries({ queryKey: ["courses"] });
    qc.invalidateQueries({ queryKey: ["notifications"] });
    refreshUser().catch(() => {});
    toast.success("You're enrolled. Start your first lesson.");
    if (lessons[0]) navigate(`/app/courses/${course.id}/learn/${lessons[0].id}`);
  };

  if (isLoading) return <DetailSkeleton />;
  if (error?.status === 404)
    return (
      <EmptyState
        icon={Compass}
        title="Course not available"
        description="It may be unpublished or archived. Explore the open courses instead."
        action={<Button to="/app/catalog">Explore courses</Button>}
      />
    );
  if (error) return <ErrorState error={error} onRetry={refetch} />;

  const typeCounts = lessons.reduce((acc, l) => ({ ...acc, [l.type]: (acc[l.type] || 0) + 1 }), {});
  const maxAttempts = config.assessment?.maxAttempts ?? 2;
  const levelInfo = LEVEL_CONTENT[course.level];
  const learn = (course.modules || []).map((m) => cleanModuleTitle(m.title)).filter(Boolean).slice(0, 8);
  const statusMeta = COURSE_STATUS[course.status];
  const isStaffView = user && (user.role === "ADMIN" || user.id === course.mentorId);
  const chip = enrolmentChip(course);
  const { fee, tax } = feeParts(course);
  const { tools } = courseVisual(course);
  const batchCourse = usesBatches(course);
  const gst = course.gstPercent ?? config.pricing?.gstPercent ?? 18;
  const langs = (course.languages || []).map((l) => LANGUAGE_SHORT[l] || l).join(", ");
  const cardProps = { course, resumeTo, onEnrolled, maxAttempts };

  const steps = [
    { title: "Learn by doing", text: `${course.lessonsCount} short lessons with practice tasks${course.durationDays ? ` over ${course.durationDays} days` : ""}.` },
    { title: "Submit your project", text: "Finish the final project. It is scored with a clear, published rubric." },
    { title: "Get verified", text: `Pass and your skill${course.skill?.name ? ` in ${course.skill.name}` : ""} is verified on your profile.` },
    { title: "Become eligible", text: "Verified learners can be shortlisted for real Catalance client projects." },
  ];

  const faqs = [
    !course.isFree && {
      q: "How much does this course cost?",
      a: (
        <>
          {fee} + {gst}% GST{course.priceWithGstINR ? ` = ${formatINR(course.priceWithGstINR)} in total` : ""}. You pay once, in full, before you start. Every payment gets a receipt on your Payments page.
        </>
      ),
    },
    batchCourse && {
      q: "What is a batch?",
      a: "A batch is a group of learners that starts on a fixed date. Each batch has limited seats. Your seat is confirmed when your payment is confirmed. If a batch fills up before you pay, you can pick another one.",
    },
    !course.isFree && {
      q: "How can I pay?",
      a: "Pick a payment method at checkout: pay online, or pay by bank transfer or UPI and share the reference number. Your course unlocks once the payment is confirmed.",
    },
    {
      q: "What happens after I finish the lessons?",
      a: `You submit a final project for assessment.${maxAttempts > 1 ? ` If you don't pass the first time, you get feedback and ${maxAttempts - 1 === 1 ? "one reassessment" : `${maxAttempts - 1} reassessments`}.` : ""} When you pass, your skill is verified.`,
    },
    {
      q: "Will I get client projects?",
      a: (
        <>
          Verified learners become eligible for relevant Catalance projects, and you can accept or decline any offer. <NoGuarantee className="mt-2 !text-sm" />
        </>
      ),
    },
    langs && { q: "What language is the course in?", a: `This course is taught in ${langs}.` },
    {
      q: "Can I get a refund?",
      a: (
        <>
          Refunds follow our{" "}
          <Link to="/legal/refund" className="font-semibold text-primary underline underline-offset-2">
            refund policy
          </Link>
          . Please read it before you pay.
        </>
      ),
    },
  ].filter(Boolean);

  const skillChips = [...new Set([...(tools || []), ...(course.skills || []).map((x) => (typeof x === "string" ? x : x?.name)).filter(Boolean)])].slice(0, 12);

  return (
    <div className="mx-auto max-w-[1320px] pb-28 lg:pb-16">
      {["DRAFT", "ARCHIVED"].includes(course.status) && isStaffView && (
        <div className="mb-4 rounded-lg border border-line bg-surface-2/60 px-4 py-3 text-sm text-muted" role="status">
          <span className="font-medium text-fg">{statusMeta?.label}.</span> {statusMeta?.hint}
        </div>
      )}

      <div className="grid gap-x-12 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0">
          <CourseHero course={course} posterClassName="mx-auto max-w-2xl" />

          {/* Mobile / tablet: purchase card right after the header */}
          <div id="enrol-mobile" className="mt-6 max-w-xl scroll-mt-24 xl:hidden">
            <PurchaseCard {...cardProps} idPrefix="batch-mobile" />
          </div>

          {/* in-page navigation */}
          <nav aria-label="Course sections" className="scrollbar-none -mx-4 mt-8 flex gap-6 overflow-x-auto border-b border-line px-4 sm:mx-0 sm:px-0">
            {SECTIONS.map((s) => (
              <a
                key={s.id}
                href={`#${s.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  document.getElementById(s.id)?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
                className="-mb-px inline-flex h-11 shrink-0 items-center border-b-2 border-transparent text-sm font-semibold text-muted transition-colors hover:border-fg hover:text-fg"
              >
                {s.label}
              </a>
            ))}
          </nav>

          <div className="mt-8 space-y-10 sm:space-y-12">
            {learn.length > 0 && (
              <section id="overview" className="scroll-mt-24" aria-labelledby="learn-title">
                <SectionHeading id="learn-title" title="What you'll learn" />
                <Checklist items={learn} />
              </section>
            )}

            {skillChips.length > 0 && (
              <section aria-labelledby="skills-title" id={learn.length ? undefined : "overview"} className="scroll-mt-24">
                <SectionHeading id="skills-title" title="Skills and tools you'll use" />
                <ul className="flex flex-wrap gap-2">
                  {skillChips.map((c) => (
                    <li key={c} className="rounded-full border border-line bg-surface px-3 py-1 text-sm">
                      {c}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {(course.whatYouBuild?.length > 0 || levelInfo) && (
              <section aria-labelledby="build-title">
                <SectionHeading id="build-title" title="What you'll build" description="Real deliverables, the same kind of work clients pay freelancers for." />
                {course.whatYouBuild?.length > 0 && <BuildCards items={course.whatYouBuild.slice(0, 6)} />}
                {levelInfo && (
                  <p className="mt-3 text-sm leading-relaxed text-muted">
                    <span className="font-semibold text-fg">{LEVEL_LABELS[course.level]} level.</span> {levelInfo.focus} You finish with: {levelInfo.output}
                  </p>
                )}
              </section>
            )}

            <section id="curriculum" className="scroll-mt-24" aria-labelledby="curriculum-title">
              <SectionHeading id="curriculum-title" title="Course content" />
              <Curriculum
                modules={course.modules}
                courseId={course.id}
                enrolled={Boolean(enrollment)}
                summary={`${course.modules.length} sections · ${lessons.length} lessons · ${formatDuration(course.durationMinutes)} total${
                  Object.keys(typeCounts).length
                    ? ` (${Object.entries(typeCounts)
                        .map(([t, n]) => `${n} ${(LESSON_TYPES[t]?.label || t).toLowerCase()}${n > 1 ? "s" : ""}`)
                        .join(", ")})`
                    : ""
                }`}
                defaultOpenIds={course.modules.filter((m, i) => i === 0 || m.lessons.some((l) => l.id === resumeLesson?.id)).map((m) => m.id)}
              />
            </section>

            {course.requirements?.length > 0 && (
              <section aria-labelledby="req-title">
                <SectionHeading id="req-title" title="Requirements" />
                <ul className="list-disc space-y-1.5 pl-5 text-[15px] leading-relaxed marker:text-subtle">
                  {course.requirements.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </section>
            )}

            {course.whoFor && (
              <section aria-labelledby="who-title">
                <SectionHeading id="who-title" title="Who this course is for" />
                <ul className="list-disc space-y-1.5 pl-5 text-[15px] leading-relaxed marker:text-subtle">
                  <li>{course.whoFor}</li>
                </ul>
              </section>
            )}

            {course.description && (
              <section aria-labelledby="about-title">
                <SectionHeading id="about-title" title="Description" />
                <p className="max-w-[72ch] text-[15px] leading-relaxed text-fg/90">{course.description}</p>
              </section>
            )}

            <section id="assessment" className="scroll-mt-24" aria-labelledby="assessment-title">
              <SectionHeading id="assessment-title" title="Assessment and verification" description="How you go from lessons to a verified skill." />
              <div className="rounded-lg border border-line bg-surface p-5 sm:p-6">
                <JourneySteps steps={steps} />
              </div>
              <div className="mt-4">
                <CourseAssessmentPanel course={course} enrollment={enrollment} />
              </div>
              <div className="mt-4 rounded-lg border border-line bg-surface-2/60 p-5">
                <p className="font-semibold">About project eligibility</p>
                <p className="mt-1 text-sm leading-relaxed text-muted">Verified learners can be shortlisted for relevant Catalance projects. You can accept or decline any offer.</p>
              </div>
            </section>

            {course.mentor && (
              <section aria-labelledby="mentor-title">
                <SectionHeading id="mentor-title" title="Your mentor" />
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                  <Avatar name={course.mentor.name} src={course.mentor.avatarUrl} size="lg" />
                  <div className="min-w-0 flex-1">
                    <Link to={`/app/mentors/${course.mentor.id}`} className="text-lg font-bold text-primary underline-offset-4 hover:underline">
                      {course.mentor.name}
                    </Link>
                    {course.mentor.headline && <p className="mt-0.5 text-sm text-muted">{course.mentor.headline}</p>}
                  </div>
                  <Button to={`/app/mentors/${course.mentor.id}`} variant="outline" rightIcon={ArrowRight} className="self-start sm:self-auto">
                    View profile
                  </Button>
                </div>
              </section>
            )}

            <section id="faqs" className="scroll-mt-24" aria-labelledby="faq-title">
              <SectionHeading id="faq-title" title="Frequently asked questions" />
              <FaqList items={faqs} />
              <p className="mt-4 text-sm break-words text-muted">
                Still have a question? Write to{" "}
                <a href={`mailto:${config.support?.email}`} className="font-semibold text-primary underline-offset-4 hover:underline">
                  {config.support?.email}
                </a>
                , read{" "}
                <Link to="/faqs" className="font-semibold text-primary underline-offset-4 hover:underline">
                  all FAQs
                </Link>{" "}
                or{" "}
                <Link to="/contact" className="font-semibold text-primary underline-offset-4 hover:underline">
                  contact us
                </Link>
                .
              </p>
            </section>
          </div>
        </div>

        {/* Desktop: purchase card in the right column, sticky while you scroll */}
        <aside className="hidden xl:block" aria-label="Enrol">
          <div className="sticky top-24">
            <PurchaseCard {...cardProps} showPoster idPrefix="batch-desktop" />
          </div>
        </aside>
      </div>

      {/* Mobile sticky CTA: price + one primary action */}
      <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 border-t border-line bg-surface px-4 py-3 shadow-[0_-4px_12px_-6px_rgb(0_0_0/0.12)] lg:bottom-0 lg:left-64 xl:hidden">
        <div className="mx-auto flex max-w-xl items-center gap-3">
          <div className="min-w-0 flex-1">
            {enrollment ? (
              <>
                <p className="text-xs font-semibold text-muted">{enrollment.progressPercent}% complete</p>
                <ThinProgress value={enrollment.progressPercent} done={Boolean(enrollment.completedAt)} className="mt-1.5" />
              </>
            ) : (
              <>
                <p className="font-display text-xl leading-none font-bold tabular-nums">{fee}</p>
                <p className="mt-1 truncate text-[11px] text-muted">
                  {tax}
                  {course.priceWithGstINR ? ` · ${formatINR(course.priceWithGstINR)} total` : !tax ? chip?.label : ""}
                </p>
              </>
            )}
          </div>
          {enrollment ? (
            <Button to={resumeTo} size="lg" className="rounded-lg font-semibold" rightIcon={ArrowRight}>
              Continue learning
            </Button>
          ) : batchCourse && course.enrolmentOpen ? (
            lineForCourse(cart.data, course.id) ? (
              <Button to="/app/cart" size="lg" className="rounded-lg font-semibold" rightIcon={ArrowRight}>
                Go to cart
              </Button>
            ) : (
              <Button size="lg" className="rounded-lg font-semibold" onClick={() => document.getElementById("enrol-mobile")?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                Choose a batch
              </Button>
            )
          ) : course.enrolmentOpen ? (
            <div className="shrink-0">
              <EnrolButton course={course} enrollment={enrollment} onEnrolled={onEnrolled} />
            </div>
          ) : (
            chip && <Badge tone={chip.tone}>{chip.label}</Badge>
          )}
        </div>
      </div>
    </div>
  );
}
