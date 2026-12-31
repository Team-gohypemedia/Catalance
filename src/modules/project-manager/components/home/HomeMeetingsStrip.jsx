// A compact "Meetings" strip under the Home list: the next 3 meetings. It shows nothing when
// there are none, so it never clutters the page.
import PropTypes from "prop-types";
import { Link } from "react-router-dom";
import ArrowRight from "lucide-react/dist/esm/icons/arrow-right";
import CalendarDays from "lucide-react/dist/esm/icons/calendar-days";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/shared/context/AuthContext";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { pmApi } from "@/modules/project-manager/services/pm-api";
import { comingUpMeetings, isMeetingRequest } from "@/modules/project-manager/lib/pm-home";
import { formatDayTimeIST } from "@/modules/project-manager/lib/pm-plain";

const STRIP_LIMIT = 3;

export const HomeMeetingsStrip = ({ now }) => {
  const { authFetch } = useAuth();
  const { data } = useAsyncResource(() => pmApi.getUpcomingMeetings(authFetch).catch(() => []), [authFetch]);
  const meetings = comingUpMeetings(Array.isArray(data) ? data : [], now).slice(0, STRIP_LIMIT);
  if (!meetings.length) return null;

  return (
    <section aria-labelledby="home-meetings" className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 id="home-meetings" className="text-base font-semibold text-foreground">Meetings</h2>
        <Button asChild variant="ghost" size="sm" className="rounded-full">
          <Link to="/project-manager/appointments?time=UPCOMING">
            See all meetings
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </Link>
        </Button>
      </div>
      <ul className="grid grid-cols-1 gap-2 md:grid-cols-3">
        {meetings.map((meeting) => (
          <li key={meeting.id} className="flex min-w-0 items-start gap-3 rounded-2xl border border-border/60 bg-card px-4 py-3">
            <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <CalendarDays className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">{formatDayTimeIST(meeting.startsAt, now)}</p>
              <p className="truncate text-sm text-foreground" title={meeting.title || "Meeting"}>{meeting.title || "Meeting"}</p>
              <p className="truncate text-xs text-muted-foreground">
                {meeting.projectName || "No project"}
                {isMeetingRequest(meeting) ? " · Waiting for your answer" : " · Confirmed"}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
};

HomeMeetingsStrip.propTypes = { now: PropTypes.number };

export default HomeMeetingsStrip;
