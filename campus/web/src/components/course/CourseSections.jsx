/**
 * Course page building blocks (plain, Udemy-like): section headings, "What you'll learn" checklist box,
 * numbered "What you'll build" list, curriculum accordion (modules → lessons, lock/preview/completed state),
 * numbered steps and FAQs. Presentation only; data comes from the course detail response.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { Check, ChevronDown, Eye, Lock } from "lucide-react";
import { cn, formatDuration } from "@/lib/utils";
import { LESSON_TYPES } from "@/components/learning/meta";

export function SectionHeading({ title, description, aside, id, className }) {
  return (
    <div className={cn("mb-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-2", className)}>
      <div className="min-w-0">
        <h2 id={id} className="font-display text-xl leading-tight font-bold sm:text-2xl">
          {title}
        </h2>
        {description && <p className="mt-1 max-w-[62ch] text-sm text-muted">{description}</p>}
      </div>
      {aside}
    </div>
  );
}

/** Two-column checklist ("What you'll learn") in a bordered box. */
export function Checklist({ items, className }) {
  return (
    <ul className={cn("grid gap-x-8 gap-y-3 rounded-lg border border-line bg-surface p-5 sm:grid-cols-2 sm:p-6", className)}>
      {items.map((w) => (
        <li key={w} className="flex gap-3 text-[15px] leading-snug">
          <Check className="mt-0.5 size-4 shrink-0 text-fg" strokeWidth={2.4} aria-hidden="true" />
          <span>{w}</span>
        </li>
      ))}
    </ul>
  );
}

/** Numbered deliverables ("What you'll build"). */
export function BuildCards({ items }) {
  return (
    <ol className="divide-y divide-line rounded-lg border border-line bg-surface">
      {items.map((w, i) => (
        <li key={w} className="flex gap-3.5 px-5 py-3.5 text-[15px] leading-snug">
          <span className="w-5 shrink-0 font-semibold text-muted tabular-nums" aria-hidden="true">
            {i + 1}.
          </span>
          <span>{w}</span>
        </li>
      ))}
    </ol>
  );
}

function ModuleRow({ module, index, courseId, enrolled, open, onToggle }) {
  const mins = module.lessons.reduce((s, l) => s + (l.durationMinutes || 0), 0);
  const done = module.lessons.filter((l) => l.completed).length;
  const allDone = enrolled && done === module.lessons.length;
  const panelId = `module-${module.id}`;
  return (
    <div className="border-b border-line last:border-b-0">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex w-full cursor-pointer items-center gap-3 bg-surface-2/70 px-4 py-3.5 text-left transition-colors hover:bg-surface-2 focus-visible:ring-4 focus-visible:ring-[var(--ring)] focus-visible:outline-none focus-visible:ring-inset sm:px-5"
      >
        <ChevronDown className={cn("size-4 shrink-0 text-muted transition-transform duration-200", open && "rotate-180")} aria-hidden="true" />
        <span className="min-w-0 flex-1 font-semibold leading-snug">
          <span className="sr-only">Module {index + 1}: </span>
          {module.title}
          <span className="mt-0.5 block text-xs font-normal text-muted sm:hidden">
            {module.lessons.length} lessons · {formatDuration(mins)}
            {enrolled && ` · ${done} of ${module.lessons.length} done`}
          </span>
        </span>
        <span className="hidden shrink-0 text-right text-[13px] text-muted sm:block">
          {enrolled ? `${done}/${module.lessons.length} done · ` : `${module.lessons.length} lessons · `}
          {formatDuration(mins)}
        </span>
        {allDone && <Check className="size-4 shrink-0 text-success" strokeWidth={2.6} aria-label="Completed" />}
      </button>
      {open && (
        <ul id={panelId} className="py-1.5">
          {module.lessons.map((l) => {
            const meta = LESSON_TYPES[l.type] || LESSON_TYPES.ARTICLE;
            const canOpen = enrolled || l.isPreview;
            const row = (
              <>
                {l.completed ? (
                  <Check className="size-4 shrink-0 text-success" strokeWidth={2.6} aria-label="Completed" />
                ) : (
                  <meta.icon className="size-4 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
                )}
                <span className="min-w-0 flex-1">
                  <span className={cn("block text-sm leading-snug sm:truncate", canOpen && "text-fg")}>{l.title}</span>
                  <span className="block text-[11px] text-subtle">{meta.label}</span>
                </span>
                {l.isPreview && !enrolled && (
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-primary underline underline-offset-4">
                    <Eye className="size-3.5" aria-hidden="true" /> Preview
                  </span>
                )}
                <span className="shrink-0 text-xs text-muted tabular-nums">{formatDuration(l.durationMinutes)}</span>
                {!canOpen && <Lock className="size-3.5 shrink-0 text-subtle" aria-label="Locked" />}
              </>
            );
            return (
              <li key={l.id}>
                {canOpen ? (
                  <Link to={`/app/courses/${courseId}/learn/${l.id}`} className="flex min-h-11 items-center gap-3 px-4 py-2 transition-colors hover:bg-surface-2/70 sm:pr-5 sm:pl-11">
                    {row}
                  </Link>
                ) : (
                  <div className="flex min-h-11 items-center gap-3 px-4 py-2 text-muted sm:pr-5 sm:pl-11">{row}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Curriculum accordion with "Expand all". `defaultOpenIds` = module ids open at first. */
export function Curriculum({ modules = [], courseId, enrolled, defaultOpenIds = [], summary }) {
  const [open, setOpen] = useState(() => new Set(defaultOpenIds));
  const allOpen = modules.length > 0 && modules.every((m) => open.has(m.id));
  const toggle = (id) =>
    setOpen((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        {summary ? <p className="text-sm text-muted">{summary}</p> : <span />}
        <button
          type="button"
          onClick={() => setOpen(allOpen ? new Set() : new Set(modules.map((m) => m.id)))}
          className="inline-flex min-h-10 cursor-pointer items-center rounded-lg text-sm font-semibold text-primary underline-offset-4 hover:underline"
        >
          {allOpen ? "Collapse all sections" : "Expand all sections"}
        </button>
      </div>
      <div className="overflow-hidden rounded-lg border border-line bg-surface">
        {modules.map((m, i) => (
          <ModuleRow key={m.id} module={m} index={i} courseId={courseId} enrolled={enrolled} open={open.has(m.id)} onToggle={() => toggle(m.id)} />
        ))}
      </div>
    </div>
  );
}

/** Numbered steps: steps = [{ title, text }]. */
export function JourneySteps({ steps }) {
  return (
    <ol className="space-y-4">
      {steps.map((s, i) => (
        <li key={s.title} className="flex gap-4">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-line-strong text-sm font-semibold tabular-nums" aria-hidden="true">
            {i + 1}
          </span>
          <span className="min-w-0 pt-0.5">
            <span className="block font-semibold">{s.title}</span>
            <span className="mt-0.5 block text-sm leading-relaxed text-muted">{s.text}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** FAQ accordion: items = [{ q, a }] (a may be JSX). */
export function FaqList({ items }) {
  return (
    <div className="divide-y divide-line rounded-lg border border-line bg-surface">
      {items.map((f) => (
        <details key={f.q} className="group">
          <summary className="flex min-h-13 cursor-pointer list-none items-center justify-between gap-4 px-5 py-3.5 font-semibold transition-colors hover:bg-surface-2/60 [&::-webkit-details-marker]:hidden">
            <span>{f.q}</span>
            <ChevronDown className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="px-5 pb-4 text-[15px] leading-relaxed text-muted">{f.a}</div>
        </details>
      ))}
    </div>
  );
}
