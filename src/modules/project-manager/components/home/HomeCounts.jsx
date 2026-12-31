// The four counts at the top of Home. Clicking one filters the list; clicking it again clears it.
import PropTypes from "prop-types";
import { HOME_COUNT_CARDS, countFor } from "@/modules/project-manager/lib/pm-home";
import { cn } from "@/shared/lib/utils";

const TONES = {
  red: { dot: "bg-rose-500", active: "border-rose-400 bg-rose-50 dark:border-rose-500/60 dark:bg-rose-500/10" },
  amber: { dot: "bg-amber-500", active: "border-amber-400 bg-amber-50 dark:border-amber-500/60 dark:bg-amber-500/10" },
  green: { dot: "bg-emerald-500", active: "border-emerald-400 bg-emerald-50 dark:border-emerald-500/60 dark:bg-emerald-500/10" },
  blue: { dot: "bg-sky-500", active: "border-sky-400 bg-sky-50 dark:border-sky-500/60 dark:bg-sky-500/10" },
};

export const HomeCounts = ({ counts, active, loading, onToggle }) => (
  <section aria-label="Project counts" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
    {HOME_COUNT_CARDS.map((card) => {
      const pressed = active === card.status;
      const tone = TONES[card.tone] || TONES.blue;
      return (
        <button
          key={card.status}
          type="button"
          aria-pressed={pressed}
          onClick={() => onToggle(card.status)}
          className={cn(
            "flex min-w-0 flex-col items-start gap-1 rounded-2xl border bg-card p-4 text-left shadow-xs outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring sm:p-5",
            pressed ? tone.active : "border-border/60"
          )}
        >
          <span className="flex items-center gap-2 text-sm font-medium text-foreground">
            <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", tone.dot)} />
            {card.label}
          </span>
          <span className="text-3xl font-semibold tracking-tight text-foreground">
            {loading ? "–" : countFor(counts, card.status)}
          </span>
          <span className="text-xs text-muted-foreground">
            {pressed ? "Showing these. Click again to show all." : "Click to show these"}
          </span>
        </button>
      );
    })}
  </section>
);

HomeCounts.propTypes = {
  counts: PropTypes.object,
  active: PropTypes.string,
  loading: PropTypes.bool,
  onToggle: PropTypes.func.isRequired,
};

export default HomeCounts;
