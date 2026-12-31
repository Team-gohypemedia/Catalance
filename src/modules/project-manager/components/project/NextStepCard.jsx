// "What to do next" at the top of the PM project page. The step comes from
// lib/pm-project-next-step.js pickNextStep; the page decides what each action kind does.
import PropTypes from "prop-types";
import { Link } from "react-router-dom";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";
import ArrowRight from "lucide-react/dist/esm/icons/arrow-right";
import CircleCheck from "lucide-react/dist/esm/icons/circle-check";
import CirclePause from "lucide-react/dist/esm/icons/circle-pause";
import Info from "lucide-react/dist/esm/icons/info";
import { Button } from "@/components/ui/button";
import { cn } from "@/shared/lib/utils";

const TONES = {
  red: { bar: "border-l-rose-500", icon: "text-rose-600 dark:text-rose-400", Icon: AlertTriangle },
  amber: { bar: "border-l-amber-500", icon: "text-amber-600 dark:text-amber-400", Icon: AlertTriangle },
  blue: { bar: "border-l-sky-500", icon: "text-sky-600 dark:text-sky-400", Icon: Info },
  green: { bar: "border-l-emerald-500", icon: "text-emerald-600 dark:text-emerald-400", Icon: CircleCheck },
  grey: { bar: "border-l-border", icon: "text-muted-foreground", Icon: Info },
};

export function NextStepCard({ step, onAction, busy = false }) {
  if (!step) return null;
  const tone = TONES[step.tone] || TONES.grey;
  const Icon = step.key === "paused" ? CirclePause : tone.Icon;
  const action = step.action || null;

  return (
    <section
      aria-labelledby="pm-next-step-title"
      className={cn("rounded-2xl border border-l-4 border-border/70 bg-card p-4 shadow-xs sm:p-5", tone.bar)}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <Icon className={cn("mt-0.5 size-5 shrink-0", tone.icon)} aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted-foreground">What to do next</p>
            <h2 id="pm-next-step-title" className="mt-0.5 text-base font-semibold text-foreground sm:text-lg">
              {step.title}
            </h2>
            {step.detail ? <p className="mt-1 text-sm leading-relaxed text-muted-foreground break-words">{step.detail}</p> : null}
          </div>
        </div>
        {action ? (
          action.kind === "link" && action.href ? (
            <Button asChild className="h-10 shrink-0 rounded-full px-5">
              <Link to={action.href}>
                {action.label}
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </Button>
          ) : (
            <Button type="button" className="h-10 shrink-0 rounded-full px-5" disabled={busy} onClick={() => onAction?.(action)}>
              {action.label}
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          )
        ) : null}
      </div>
    </section>
  );
}

NextStepCard.propTypes = {
  step: PropTypes.shape({
    key: PropTypes.string,
    tone: PropTypes.string,
    title: PropTypes.string.isRequired,
    detail: PropTypes.string,
    action: PropTypes.shape({
      label: PropTypes.string.isRequired,
      kind: PropTypes.string.isRequired,
      href: PropTypes.string,
      phase: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
    }),
  }),
  onAction: PropTypes.func,
  busy: PropTypes.bool,
};

export default NextStepCard;
