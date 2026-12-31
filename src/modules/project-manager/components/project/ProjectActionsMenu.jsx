// The PM project page header actions: one outline "Schedule meeting" button and a "More actions"
// menu. Anything that does not apply stays in the menu, greyed out, with the reason under it.
import PropTypes from "prop-types";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";
import CalendarPlus from "lucide-react/dist/esm/icons/calendar-plus";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down";
import Copy from "lucide-react/dist/esm/icons/copy";
import IndianRupee from "lucide-react/dist/esm/icons/indian-rupee";
import Pause from "lucide-react/dist/esm/icons/pause";
import Pencil from "lucide-react/dist/esm/icons/pencil";
import Play from "lucide-react/dist/esm/icons/play";
import UserCheck from "lucide-react/dist/esm/icons/user-check";
import UserCog from "lucide-react/dist/esm/icons/user-cog";
import UserPlus from "lucide-react/dist/esm/icons/user-plus";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const FINISHED_REASON = "This project is finished.";

function MenuEntry({ icon: Icon, label, reason = "", onSelect, destructive = false }) {
  return (
    <DropdownMenuItem
      disabled={Boolean(reason)}
      variant={destructive ? "destructive" : "default"}
      onSelect={() => onSelect?.()}
      className="items-start py-2"
    >
      <Icon className="mt-0.5 size-4" aria-hidden="true" />
      <span className="min-w-0">
        <span className="block">{label}</span>
        {reason ? <span className="block text-xs text-muted-foreground">{reason}</span> : null}
      </span>
    </DropdownMenuItem>
  );
}

MenuEntry.propTypes = {
  icon: PropTypes.elementType.isRequired,
  label: PropTypes.string.isRequired,
  reason: PropTypes.string,
  onSelect: PropTypes.func,
  destructive: PropTypes.bool,
};

export function ProjectActionsMenu({
  onSchedule,
  onEditDetails,
  onChangePrice,
  onPause,
  onResume,
  onChangeExpert,
  onInviteExpert,
  onEscalate,
  onCopyId,
  onAssignPm,
  isPaused = false,
  isFinished = false,
  hasExpert = false,
}) {
  const finishedReason = isFinished ? FINISHED_REASON : "";

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" className="h-9 rounded-full px-4" onClick={onSchedule}>
        <CalendarPlus className="size-4" aria-hidden="true" />
        Schedule meeting
      </Button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" className="h-9 rounded-full px-4">
            More actions
            <ChevronDown className="size-4" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <MenuEntry icon={Pencil} label="Edit details" onSelect={onEditDetails} />
          <MenuEntry icon={IndianRupee} label="Change price" reason={finishedReason} onSelect={onChangePrice} />
          {isPaused ? (
            <MenuEntry icon={Play} label="Resume project" onSelect={onResume} />
          ) : (
            <MenuEntry icon={Pause} label="Pause project" reason={finishedReason} onSelect={onPause} />
          )}
          {hasExpert ? (
            <MenuEntry icon={UserCog} label="Change expert" reason={finishedReason} onSelect={onChangeExpert} />
          ) : (
            <MenuEntry icon={UserPlus} label="Invite an expert" reason={finishedReason} onSelect={onInviteExpert} />
          )}
          {onAssignPm ? (
            <MenuEntry icon={UserCheck} label="Assign human PM" reason={finishedReason} onSelect={onAssignPm} />
          ) : null}
          <DropdownMenuSeparator />
          <MenuEntry icon={AlertTriangle} label="Escalate to admin" onSelect={onEscalate} destructive />
          <DropdownMenuSeparator />
          <MenuEntry icon={Copy} label="Copy project ID" onSelect={onCopyId} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

ProjectActionsMenu.propTypes = {
  onSchedule: PropTypes.func.isRequired,
  onEditDetails: PropTypes.func.isRequired,
  onChangePrice: PropTypes.func.isRequired,
  onPause: PropTypes.func.isRequired,
  onResume: PropTypes.func.isRequired,
  onChangeExpert: PropTypes.func.isRequired,
  onInviteExpert: PropTypes.func.isRequired,
  onEscalate: PropTypes.func.isRequired,
  onCopyId: PropTypes.func.isRequired,
  onAssignPm: PropTypes.func,
  isPaused: PropTypes.bool,
  isFinished: PropTypes.bool,
  hasExpert: PropTypes.bool,
};

export default ProjectActionsMenu;
