import { AlertTriangle, ChevronDown, CircleAlert } from "lucide-react";
import { cn } from "@/shared/lib/utils";

// One FAQ or note in a list: a summary row that opens into its editor.

export default function KnowledgeItem({ id, open, onToggle, title, placeholder, preview, warning = false, invalid = false, status = null, children }) {
  const panelId = `${id}-panel`;
  return (
    <div
      id={id}
      className={cn(
        "scroll-mt-24 rounded-2xl border bg-card transition",
        open ? "border-primary/40 shadow-sm" : "hover:border-primary/30",
        invalid && "border-destructive/50",
        !invalid && warning && "border-amber-500/50",
      )}
    >
      <button
        type="button"
        className="flex w-full items-start gap-3 rounded-2xl px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panelId}
      >
        <div className="min-w-0 flex-1">
          <p className={cn("truncate font-medium", !title && "italic text-muted-foreground")}>{title || placeholder}</p>
          {!open && preview ? <p className="mt-0.5 truncate text-sm text-muted-foreground">{preview}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
          {status ? (
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary" title="Differs from the live version">
              {status === "new" ? "New" : "Changed"}
            </span>
          ) : null}
          {warning ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              Not used
            </span>
          ) : null}
          {invalid ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] font-semibold text-destructive">
              <CircleAlert className="h-3 w-3" aria-hidden="true" />
              Fix
            </span>
          ) : null}
          <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden="true" />
        </div>
      </button>
      {open ? (
        <div id={panelId} className="space-y-3 border-t px-4 pb-4 pt-3">
          {children}
        </div>
      ) : null}
    </div>
  );
}
