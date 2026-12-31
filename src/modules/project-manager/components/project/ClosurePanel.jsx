// "Close project" tab: the closing checklist, one line of explanation per item. The page keeps the
// ticks and the save (pm-api.js finalizeHandover): it saves until every item is ticked, then closes.
import PropTypes from "prop-types";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";
import CircleCheck from "lucide-react/dist/esm/icons/circle-check";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import { CLOSURE_ITEMS } from "@/modules/project-manager/lib/pm-project-view";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/shared/lib/utils";

export function ClosurePanel({ checklist, onToggle, closing = false, isProjectClosed = false, allChecked = false, onFinalize, blockers = [] }) {
  const done = CLOSURE_ITEMS.filter((item) => Boolean(checklist[item.key])).length;

  return (
    <section aria-labelledby="pm-closure-title" className="rounded-2xl border border-border/70 bg-card p-4 shadow-xs sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id="pm-closure-title" className="text-base font-semibold text-foreground">
            Closing checklist
          </h3>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Tick each item when it is done and save. The project closes only when every item is ticked, no dispute is open and
            all payments are settled.
          </p>
        </div>
        <p className="text-sm text-muted-foreground">
          {done} of {CLOSURE_ITEMS.length} ticked
        </p>
      </div>

      <ul className="mt-4 space-y-2">
        {CLOSURE_ITEMS.map((item) => {
          const checked = Boolean(checklist[item.key]);
          const inputId = `pm-closure-${item.key}`;
          return (
            <li key={item.key}>
              <label
                htmlFor={inputId}
                className={cn(
                  "flex items-start gap-3 rounded-xl border border-border/70 p-3 transition-colors",
                  isProjectClosed ? "cursor-default" : "cursor-pointer hover:bg-muted/40",
                  checked && "bg-muted/30"
                )}
              >
                <Checkbox
                  id={inputId}
                  checked={checked}
                  disabled={isProjectClosed || closing}
                  onCheckedChange={(value) => onToggle(item.key, Boolean(value))}
                  className="mt-0.5"
                  aria-describedby={`${inputId}-help`}
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-foreground">{item.label}</span>
                  <span id={`${inputId}-help`} className="block text-xs text-muted-foreground">
                    {item.help}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>

      {blockers.length > 0 ? (
        <div role="alert" className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <p className="flex items-center gap-2 font-medium">
            <AlertTriangle className="size-4" aria-hidden="true" />
            The project can&apos;t be closed yet:
          </p>
          <ul className="mt-1 list-disc space-y-0.5 pl-6">
            {blockers.map((blocker) => (
              <li key={blocker}>{blocker}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mt-5">
        {isProjectClosed ? (
          <p className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm font-medium text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
            <CircleCheck className="size-4" aria-hidden="true" />
            Project closed
          </p>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Button type="button" onClick={onFinalize} disabled={closing} className="h-10 rounded-full px-6">
              {closing ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
              {allChecked ? "Close the project" : "Save checklist"}
            </Button>
            <p className="text-xs text-muted-foreground">
              {allChecked
                ? "Everything is ticked: this closes the project and marks it finished."
                : "Saving keeps your ticks. The project stays open until every item is ticked."}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

ClosurePanel.propTypes = {
  checklist: PropTypes.object.isRequired,
  onToggle: PropTypes.func.isRequired,
  closing: PropTypes.bool,
  isProjectClosed: PropTypes.bool,
  allChecked: PropTypes.bool,
  onFinalize: PropTypes.func.isRequired,
  blockers: PropTypes.arrayOf(PropTypes.string),
};

export default ClosurePanel;
