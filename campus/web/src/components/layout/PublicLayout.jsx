import { useEffect, useMemo, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import * as SheetPrimitive from "@radix-ui/react-dialog";
import { ArrowRight, ArrowUpRight, BadgeCheck, ChevronRight, LayoutDashboard, Lock, Mail, Menu, Moon, ReceiptText, ShieldCheck, Sun, X } from "lucide-react";
import { Logo } from "@/components/brand/Logo";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import { useTheme } from "@/context/ThemeContext";
import { CATALANCE_URL, cn, formatDate, formatINR } from "@/lib/utils";
import { usePlatformConfig } from "@/lib/platform";
import { CartButton } from "@/components/cart/CartButton";
import { GROUP_THEMES, SERVICE_VISUALS } from "@/components/learning/course-visuals";
import { COURSE_PRICE_INR, SERVICE_GROUPS, courseHref, groupCourses, nextBatchOf } from "@/components/marketing/launch";
import { SECTION_PHOTOS, photoSrc, photoSrcSet } from "@/components/marketing/photos";
import { usePublicCourses } from "@/components/marketing/landing/ServiceCourses";

// spec §4.1 public pages. `flag` items hide while that platform feature flag is off.
const NAV = [
  { to: "/tracks", label: "Courses" },
  { to: "/skills", label: "Skills" },
  { to: "/how-it-works", label: "How it works" },
  { to: "/pricing", label: "Pricing" },
  { to: "/for-companies", label: "For businesses" },
];
const MOBILE_EXTRA = [
  { to: "/aspirants", label: "Govt exam prep", flag: "aspirants" },
  { to: "/for-colleges", label: "For colleges" },
  { to: "/faqs", label: "FAQs" },
  { to: "/contact", label: "Contact" },
  { to: "/about", label: "About" },
];

function ThemeToggle({ className }) {
  const { theme, toggleTheme } = useTheme();
  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
      className={cn("flex size-10 cursor-pointer items-center justify-center rounded-lg text-fg transition-colors hover:bg-surface-2", className)}
    >
      {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </button>
  );
}

function dashboardPath(user) {
  if (!user) return "/app";
  if (user.role === "ADMIN") return "/admin";
  if (user.role === "STUDENT" && !user.onboarded) return "/onboarding";
  return "/app";
}

function Navbar() {
  const { isAuthed, user, status } = useAuth();
  const { flags } = usePlatformConfig();
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const location = useLocation();
  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  const authButtons =
    status === "loading" ? (
      <div className="h-10 w-32" aria-hidden="true" />
    ) : isAuthed ? (
      <Link to={dashboardPath(user)} className="font-display inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-fg transition-colors hover:bg-primary-hover">
        <LayoutDashboard className="size-4" aria-hidden="true" /> Dashboard
      </Link>
    ) : (
      <>
        <Link to="/login" className="font-display inline-flex h-10 items-center rounded-lg border border-line px-3.5 text-sm font-semibold text-fg transition-colors hover:bg-surface-2">
          Log in
        </Link>
        <Link to="/signup" className="font-display inline-flex h-10 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-fg transition-colors hover:bg-primary-hover">
          Sign up
        </Link>
      </>
    );

  return (
    <header className={cn("sticky top-0 z-40 border-b border-line bg-surface transition-shadow duration-200", scrolled && "shadow-sm")}>
      <div className="container-campus flex h-16 items-center justify-between gap-3 lg:h-[72px]">
        <Logo className="min-w-0" />
        <nav aria-label="Main" className="hidden items-center gap-0.5 lg:flex">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              className={({ isActive }) =>
                cn(
                  "relative inline-flex h-10 items-center rounded-lg px-3.5 text-[15px] font-medium transition-colors",
                  isActive ? "text-primary after:absolute after:inset-x-3.5 after:-bottom-[15px] after:h-0.5 after:bg-primary" : "text-fg hover:text-primary",
                )
              }
            >
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="flex items-center gap-1 sm:gap-1.5">
          <ThemeToggle />
          <CartButton className="size-10" />
          <div className="hidden items-center gap-1.5 sm:flex">{authButtons}</div>
          <SheetPrimitive.Root open={open} onOpenChange={setOpen}>
            <SheetPrimitive.Trigger asChild>
              <button type="button" aria-label="Open menu" className="flex size-10 cursor-pointer items-center justify-center rounded-lg border border-line bg-surface text-fg hover:bg-surface-2 lg:hidden">
                <Menu className="size-5" />
              </button>
            </SheetPrimitive.Trigger>
            <SheetPrimitive.Portal>
              <SheetPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50" />
              <SheetPrimitive.Content className="fixed inset-y-0 right-0 z-50 flex w-[min(92vw,380px)] flex-col border-l border-line bg-bg shadow-lg focus:outline-none" aria-describedby={undefined}>
                <div className="flex h-16 shrink-0 items-center justify-between border-b border-line px-4">
                  <SheetPrimitive.Title className="sr-only">Menu</SheetPrimitive.Title>
                  <Logo />
                  <SheetPrimitive.Close className="flex size-10 cursor-pointer items-center justify-center rounded-xl hover:bg-surface-2" aria-label="Close menu">
                    <X className="size-5" />
                  </SheetPrimitive.Close>
                </div>
                <nav aria-label="Mobile" className="flex-1 overflow-y-auto px-3 py-4">
                  <ul className="space-y-1">
                    {NAV.map((n) => (
                      <li key={n.to}>
                        <NavLink
                          to={n.to}
                          className={({ isActive }) =>
                            cn(
                              "flex min-h-12 items-center justify-between rounded-lg px-4 text-base font-semibold transition-colors",
                              isActive ? "bg-primary-soft text-primary" : "text-fg hover:bg-surface-2",
                            )
                          }
                        >
                          {n.label}
                          <ChevronRight className="size-5 opacity-50" aria-hidden="true" />
                        </NavLink>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-6 px-4 text-sm font-medium text-subtle">Course groups</p>
                  <ul className="mt-2 grid grid-cols-2 gap-2 px-1">
                    {SERVICE_GROUPS.map((g) => {
                      const t = GROUP_THEMES[g.id];
                      return (
                        <li key={g.id}>
                          <Link to={`/tracks?cat=${g.id}`} className="flex min-h-12 items-center gap-2.5 rounded-lg border border-line px-3 py-2 text-[13px] leading-snug font-medium text-fg hover:bg-surface-2">
                            <span className="size-2 shrink-0 rounded-full" style={{ background: t?.from }} aria-hidden="true" />
                            {g.label}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="mt-6 px-4 text-sm font-medium text-subtle">More</p>
                  <ul className="mt-1">
                    {MOBILE_EXTRA.filter((n) => !n.flag || flags[n.flag]).map((n) => (
                      <li key={n.to}>
                        <NavLink
                          to={n.to}
                          className={({ isActive }) =>
                            cn("flex min-h-11 items-center rounded-xl px-4 text-[15px] font-medium transition-colors", isActive ? "text-primary" : "text-muted hover:bg-surface-2 hover:text-fg")
                          }
                        >
                          {n.label}
                        </NavLink>
                      </li>
                    ))}
                  </ul>
                </nav>
                <div className="grid gap-2 border-t border-line p-4">
                  {isAuthed ? (
                    <Button to={dashboardPath(user)} size="xl" leftIcon={LayoutDashboard} className="font-display rounded-xl font-bold">
                      Go to dashboard
                    </Button>
                  ) : (
                    <>
                      <Button to="/signup" size="xl" className="font-display rounded-xl font-bold">
                        Sign up
                      </Button>
                      <Button to="/login" variant="outline" size="xl" className="font-display rounded-xl font-bold">
                        Log in
                      </Button>
                    </>
                  )}
                </div>
              </SheetPrimitive.Content>
            </SheetPrimitive.Portal>
          </SheetPrimitive.Root>
        </div>
      </div>
    </header>
  );
}

const FOOTER_COLS = [
  {
    title: "Learn",
    links: [
      { to: "/tracks", label: "All courses" },
      { to: "/skills", label: "Skills" },
      { to: "/how-it-works", label: "How it works" },
      { to: "/pricing", label: "Pricing" },
      { to: "/faqs", label: "FAQs" },
      { to: "/aspirants", label: "Govt exam prep", flag: "aspirants" },
    ],
  },
  {
    title: "Company",
    links: [
      { to: "/about", label: "About us" },
      { to: "/for-companies", label: "For businesses" },
      { to: "/for-colleges", label: "For colleges" },
      { to: "/contact", label: "Contact and support" },
    ],
  },
  {
    title: "Legal",
    links: [
      { to: "/legal/terms", label: "Terms" },
      { to: "/legal/privacy", label: "Privacy" },
      { to: "/legal/refund", label: "Refunds" },
      { to: "/legal/assessment", label: "Assessment policy" },
      { to: "/legal/project", label: "Project policy" },
    ],
  },
];

/** Only facts that are always true; no invented numbers. */
const TRUST = [
  { icon: Lock, title: "Secure checkout", text: "Pay online or by bank transfer" },
  { icon: ReceiptText, title: "Receipt for every payment", text: "Fee and 18% GST shown separately" },
  { icon: BadgeCheck, title: "Certificates you can verify", text: "Every certificate has a public check link" },
];

function VerifyLink() {
  const [code, setCode] = useState("");
  const navigate = useNavigate();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (code.trim()) navigate(`/verify/${encodeURIComponent(code.trim())}`);
      }}
      className="mt-6 max-w-sm"
    >
      <label htmlFor="footer-verify" className="text-sm font-semibold text-ink-fg">
        Check a certificate
      </label>
      <div className="mt-2 flex gap-2">
        <input
          id="footer-verify"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Enter certificate code"
          className="h-11 min-w-0 flex-1 rounded-lg border border-ink-line bg-ink-2 px-3.5 text-sm text-ink-fg outline-none placeholder:text-ink-muted focus:border-primary"
        />
        <button
          type="submit"
          className="inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-ink-line px-4 text-sm font-semibold text-ink-fg transition-colors hover:bg-ink-2"
        >
          <ShieldCheck className="size-4" aria-hidden="true" /> Verify
        </button>
      </div>
    </form>
  );
}

/** Photo call-to-action at the top of the footer. Batch date and seats come from the course list (real data). */
function FooterCta({ courses }) {
  const soonest = useMemo(() => {
    // soonest batch that has NOT started yet (a started batch can still be joined, but "starts on" must be a future date)
    const now = Date.now();
    let best = null;
    for (const c of courses) {
      const list = Array.isArray(c.batches) && c.batches.length ? c.batches : [nextBatchOf(c)];
      for (const b of list) {
        if (!b?.startDate || new Date(b.startDate).getTime() <= now || b.isFull) continue;
        const s = b.displayStatus || b.status;
        if (s && s !== "OPEN") continue;
        if (!best || new Date(b.startDate) < new Date(best.startDate)) best = b;
      }
    }
    return best;
  }, [courses]);
  const photo = SECTION_PHOTOS.friendsStudying;
  return (
    <div className="grid overflow-hidden rounded-2xl bg-surface text-fg md:grid-cols-[1.15fr_1fr]">
      <div className="flex flex-col justify-center p-6 sm:p-10">
        <p className="text-sm font-semibold text-primary">
          {soonest ? `Next batch starts ${formatDate(soonest.startDate, { day: "numeric", month: "long" })}` : "Dated batches, limited seats"}
        </p>
        <h2 className="font-display mt-2 text-2xl leading-tight font-bold tracking-tight sm:text-3xl">Start learning a skill clients pay for</h2>
        <p className="mt-3 max-w-lg text-[15px] leading-relaxed text-muted">
          Pick one of {courses.length || 20} courses. Every course is {formatINR(COURSE_PRICE_INR)} + GST, taught in a dated batch, with a certificate when you finish.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button to="/tracks" size="lg" rightIcon={ArrowRight}>Explore courses</Button>
          <Button to="/contact" size="lg" variant="outline">Talk to us</Button>
        </div>
      </div>
      <div className="relative hidden min-h-64 md:block" style={{ backgroundColor: photo.color }}>
        <img
          src={photoSrc(photo, 900, { height: 600 })}
          srcSet={photoSrcSet(photo, [600, 900, 1200])}
          sizes="(min-width: 768px) 45vw, 0px"
          alt={photo.alt}
          loading="lazy"
          decoding="async"
          className="absolute inset-0 size-full object-cover"
        />
      </div>
    </div>
  );
}

function FooterHeading({ children }) {
  return <p className="mb-3 text-sm font-semibold text-ink-fg">{children}</p>;
}
const FLINK = "inline-flex min-h-9 items-center text-sm text-ink-muted transition-colors hover:text-ink-fg";

function Footer() {
  const { flags, support } = usePlatformConfig();
  const coursesQ = usePublicCourses();
  const courses = useMemo(() => (Array.isArray(coursesQ.data) ? coursesQ.data : []), [coursesQ.data]);
  const groups = useMemo(() => groupCourses(courses), [courses]);
  const email = support?.email || "support@catalance.in";

  return (
    <footer className="bg-ink text-ink-fg dark:border-t dark:border-ink-line">
      <div className="container-campus pt-12 sm:pt-16">
        <FooterCta courses={courses} />

        <div className="mt-14 grid gap-12 lg:grid-cols-[1.3fr_2fr] lg:gap-16">
          <div>
            <Logo tagline dark />
            <p className="mt-5 max-w-sm text-sm leading-relaxed text-ink-muted">
              Learn the skills Catalance clients hire for, get verified and become eligible for real Catalance projects.
            </p>
            <a href={`mailto:${email}`} className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-ink-fg hover:text-primary">
              <Mail className="size-4" aria-hidden="true" /> {email}
            </a>
            <VerifyLink />
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-10 sm:grid-cols-3">
            {FOOTER_COLS.map((col) => (
              <div key={col.title}>
                <FooterHeading>{col.title}</FooterHeading>
                <ul>
                  {col.links.filter((l) => !l.flag || flags[l.flag]).map((l) => (
                    <li key={l.label}>
                      <Link to={l.to} className={FLINK}>
                        {l.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-14 border-t border-ink-line pt-10">
          <div className="flex items-baseline justify-between gap-4">
            <p className="font-display text-lg font-bold">Our courses</p>
            <Link to="/tracks" className="inline-flex items-center gap-1 text-sm font-semibold text-ink-muted hover:text-ink-fg">
              View all <ChevronRight className="size-4" aria-hidden="true" />
            </Link>
          </div>
          <div className="mt-6 grid grid-cols-2 gap-x-6 gap-y-8 lg:grid-cols-4 lg:gap-x-8">
            {(groups.length ? groups : SERVICE_GROUPS.map((g) => ({ ...g, courses: [] }))).map((g) => (
              <div key={g.id}>
                <Link to={`/tracks?cat=${g.id}`} className="inline-flex items-center gap-2 text-sm font-semibold text-ink-fg hover:text-primary">
                  <span className="size-2 shrink-0 rounded-full" style={{ background: GROUP_THEMES[g.id]?.from || "var(--primary)" }} aria-hidden="true" />
                  {g.label}
                </Link>
                {g.courses.length ? (
                  <ul className="mt-2">
                    {g.courses.map((c) => (
                      <li key={c.id}>
                        <Link to={courseHref(c)} className={cn(FLINK, "min-h-8")}>
                          {SERVICE_VISUALS[c.serviceKey]?.short || c.title}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ))}
          </div>
        </div>

        <ul className="mt-12 grid gap-4 border-t border-ink-line pt-8 sm:grid-cols-3">
          {TRUST.map((t) => (
            <li key={t.title} className="flex items-start gap-3">
              <t.icon className="mt-0.5 size-5 shrink-0 text-ink-muted" aria-hidden="true" />
              <span>
                <span className="block text-sm font-semibold text-ink-fg">{t.title}</span>
                <span className="block text-sm text-ink-muted">{t.text}</span>
              </span>
            </li>
          ))}
        </ul>

        <div className="mt-10 flex flex-col gap-3 border-t border-ink-line py-6 text-xs text-ink-muted sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} Catalance Campus. Made in India. Projects and earnings are not guaranteed.</p>
          <a href={CATALANCE_URL} className="inline-flex items-center gap-1 font-semibold text-ink-fg hover:text-primary">
            A Catalance product <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </a>
        </div>
      </div>
    </footer>
  );
}

/** Marketing shell (sticky navbar + dark multi-column footer). */
export default function PublicLayout() {
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-fg">
        Skip to content
      </a>
      <Navbar />
      <main id="main" className="flex-1">
        <Outlet />
      </main>
      <Footer />
    </div>
  );
}
