import PropTypes from "prop-types";
import { Badge } from "@/components/ui/badge";
import { PM_STATUS_TONE_CLASSES } from "@/modules/project-manager/constants";
import { projectStatusInfo } from "@/modules/project-manager/lib/pm-plain";
import { cn } from "@/shared/lib/utils";

/**
 * A project status in plain words with a small colour dot, and the help text as a tooltip.
 * `status` takes a raw enum (IN_PROGRESS) or a display string ("In Progress"). label, tone and help
 * override the project words, so other lists (disputes) can use the same badge.
 */
export const StatusBadge = ({ status, label, tone, help, className }) => {
  const info = projectStatusInfo(status);
  const resolvedTone = PM_STATUS_TONE_CLASSES[tone || info.tone] ? tone || info.tone : "grey";
  const classes = PM_STATUS_TONE_CLASSES[resolvedTone];
  const text = label || info.label;
  const tip = help ?? info.help;

  return (
    <Badge
      title={tip || undefined}
      className={cn(
        "gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium",
        classes.badge,
        className,
      )}
    >
      <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", classes.dot)} />
      {text}
    </Badge>
  );
};

StatusBadge.propTypes = {
  status: PropTypes.string.isRequired,
  label: PropTypes.string,
  tone: PropTypes.oneOf(["green", "blue", "amber", "red", "grey"]),
  help: PropTypes.string,
  className: PropTypes.string,
};
