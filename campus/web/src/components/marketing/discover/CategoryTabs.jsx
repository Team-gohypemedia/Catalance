import { cn } from "@/lib/utils";
import { GROUP_THEMES } from "@/components/learning/course-visuals";

/**
 * Category pills with counts (a small coloured dot per category). Scrolls sideways on phones (no page overflow);
 * keyboard friendly (real buttons, aria-pressed). tabs: [{ id, label, count, icon }]; "all" is added first.
 * `icon` is accepted for compatibility but not drawn.
 */
export function CategoryTabs({ tabs, value = "all", onChange, total, className, label = "Course categories" }) {
  const all = { id: "all", label: "All courses", count: total };
  return (
    <div role="group" aria-label={label} className={cn("-mx-4 flex gap-2 overflow-x-auto px-4 py-1 scrollbar-none sm:mx-0 sm:px-0 lg:flex-wrap lg:overflow-visible", className)}>
      {[all, ...tabs].map((t) => {
        const active = value === t.id;
        const theme = GROUP_THEMES[t.id];
        return (
          <button
            key={t.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(t.id)}
            className={cn(
              "inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-full border px-4 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg",
              active ? "border-fg bg-fg text-bg" : "border-line bg-surface text-fg hover:border-line-strong hover:bg-surface-2",
            )}
          >
            {theme && <span className="size-2 rounded-full" style={{ background: theme.from }} aria-hidden="true" />}
            {t.label}
            {t.count != null && <span className={cn("text-xs tabular-nums", active ? "text-bg/70" : "text-subtle")}>{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
