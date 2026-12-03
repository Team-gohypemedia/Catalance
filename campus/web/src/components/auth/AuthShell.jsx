/**
 * Auth building blocks: AuthShell (split layout with a photo panel), PasswordInput, DemoChips, postAuthPath.
 */
import { forwardRef, useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { ArrowLeft, BadgeCheck, BookOpen, Briefcase, Eye, EyeOff, Lock } from "lucide-react";
import { Logo } from "@/components/brand/Logo";
import { Img } from "@/components/marketing/Img";
import { Input } from "@/components/ui/primitives";
import { IS_DEMO } from "@/lib/api/client";
import { isStaff, staffHome } from "@/lib/platform";
import { cn } from "@/lib/utils";

/** Where to go after login/signup. Honors a safe ?next= path. */
export function postAuthPath(user, next) {
  if (user?.role === "STUDENT" && !user.onboarded) return "/onboarding";
  if (next && next.startsWith("/") && !next.startsWith("//")) return next;
  if (isStaff(user)) return staffHome(user);
  return "/app";
}

const PATH = ["Enrol in a dated batch", "Learn with practical lessons", "Pass one final assessment", "Get verified and become eligible for projects"];

/** Photo panel (desktop): a real photo of a student, with one small card of plain facts. No testimonials. */
function BrandPanel() {
  return (
    <div className="relative flex h-full flex-col">
      <Img
        photo="heroStudent"
        alt=""
        ratio={null}
        priority
        sizes="(min-width: 1024px) 46vw, 0px"
        position="50% 30%"
        credit="tr"
        className="absolute inset-0 h-full w-full rounded-xl border-0"
      />
      <div className="relative mx-5 mt-auto mb-5 max-w-md rounded-xl border border-line bg-surface p-5 shadow-sm xl:mx-6 xl:mb-6">
        <p className="font-display text-lg leading-snug font-bold tracking-tight text-fg">Learn a skill, get verified, become eligible for real projects.</p>
        <ol className="mt-3 space-y-1.5">
          {PATH.map((step, i) => (
            <li key={step} className="flex items-center gap-2.5 text-sm text-fg/85">
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[11px] font-semibold text-muted tabular-nums">{i + 1}</span>
              {step}
            </li>
          ))}
        </ol>
        <p className="mt-3 border-t border-line pt-3 text-xs text-muted">₹1,999 + GST per course. Projects and earnings are not guaranteed.</p>
      </div>
    </div>
  );
}

/** Split auth layout: vivid brand panel left (desktop), form card right. */
export function AuthShell({ title, description, children, footer }) {
  return (
    <div className="flex min-h-dvh bg-bg">
      <aside className="hidden w-[46%] max-w-[640px] shrink-0 p-4 lg:block">
        <div className="sticky top-4 h-[calc(100dvh-2rem)]">
          <BrandPanel />
        </div>
      </aside>

      <div className="relative isolate flex min-w-0 flex-1 flex-col">
        <header className="flex h-20 w-full items-center justify-between px-4 sm:px-8">
          <Logo />
          <Link to="/" className="inline-flex min-h-10 items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium text-muted transition-colors hover:text-fg">
            <ArrowLeft className="size-4" aria-hidden="true" /> Back to home
          </Link>
        </header>

        <main className="mx-auto flex w-full max-w-[480px] flex-1 flex-col justify-center px-4 py-6 sm:px-0">
          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
            <div className="sm:rounded-xl sm:border sm:border-line sm:bg-surface sm:p-10">
              <h1 className="font-display text-2xl leading-tight font-bold tracking-tight sm:text-[28px]">{title}</h1>
              {description && <p className="mt-2 text-[15px] text-muted">{description}</p>}
              <div className="mt-6">{children}</div>
            </div>
            {footer && <div className="mt-6 text-center text-sm text-muted">{footer}</div>}
            <ul className="mt-8 flex flex-wrap justify-center gap-x-5 gap-y-2 text-xs font-semibold text-muted lg:hidden">
              {[
                [BookOpen, "Practical courses"],
                [BadgeCheck, "Skill verification"],
                [Briefcase, "Project eligibility"],
              ].map(([Icon, label]) => (
                <li key={label} className="flex items-center gap-1.5">
                  <Icon className="size-4 text-subtle" strokeWidth={2} aria-hidden="true" /> {label}
                </li>
              ))}
            </ul>
          </motion.div>
        </main>

        <p className="pb-6 text-center text-xs text-subtle">
          © {new Date().getFullYear()} Catalance Campus ·{" "}
          <Link to="/about" className="hover:text-fg">
            A Catalance product
          </Link>
        </p>
      </div>
    </div>
  );
}

export const PasswordInput = forwardRef(function PasswordInput({ className, ...props }, ref) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input ref={ref} type={show ? "text" : "password"} leftIcon={Lock} className={cn("pr-11", className)} {...props} />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        className="absolute top-1/2 right-1.5 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"
        aria-label={show ? "Hide password" : "Show password"}
        aria-pressed={show}
      >
        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
});

const DEMO = [
  { label: "Student", email: "student@campus.dev" },
  { label: "Mentor", email: "mentor@campus.dev" },
  { label: "Admin", email: "admin@campus.dev" },
  { label: "Aspirant", email: "aspirant@campus.dev" },
  { label: "Evaluator", email: "evaluator@campus.dev" },
  { label: "PM", email: "pm@campus.dev" },
  { label: "Finance", email: "finance@campus.dev" },
];

/** One-click demo logins: a quiet row, only rendered in demo mode. */
export function DemoChips({ onPick, loadingEmail }) {
  if (!IS_DEMO) return null;
  return (
    <div className="pt-2">
      <div className="flex items-center gap-3 text-xs text-subtle">
        <span className="h-px flex-1 bg-line" />
        <span>Exploring the demo?</span>
        <span className="h-px flex-1 bg-line" />
      </div>
      <div className="mt-4 flex flex-wrap justify-center gap-1.5">
        {DEMO.map((d) => (
          <button
            key={d.email}
            type="button"
            disabled={!!loadingEmail}
            onClick={() => onPick(d.email, "campus123")}
            className="min-h-8 cursor-pointer rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted transition-colors hover:border-line-strong hover:text-fg disabled:opacity-50"
            aria-label={`Sign in as demo ${d.label.toLowerCase()}`}
          >
            {loadingEmail === d.email ? "Signing in…" : d.label}
          </button>
        ))}
      </div>
      <p className="mt-2.5 text-center text-[11px] text-subtle">Demo password: campus123</p>
    </div>
  );
}
