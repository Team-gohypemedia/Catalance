// The coloured status chip for a project's health: red Stuck, amber Late, green On track,
// grey Paused or Finished. Used on Home and on the Projects list.
import PropTypes from "prop-types";
import { healthChip } from "@/modules/project-manager/lib/pm-home";
import { cn } from "@/shared/lib/utils";

const TONE_CLASSES = {
  red: "bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300",
  amber: "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300",
  green: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  grey: "bg-muted text-muted-foreground",
};

export const HealthChip = ({ status, className }) => {
  const chip = healthChip(status);
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold",
        TONE_CLASSES[chip.tone] || TONE_CLASSES.grey,
        className
      )}
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {chip.label}
    </span>
  );
};

HealthChip.propTypes = {
  status: PropTypes.string,
  className: PropTypes.string,
};

export default HealthChip;
