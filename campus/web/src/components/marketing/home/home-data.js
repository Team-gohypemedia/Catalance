import { useMemo } from "react";
import { formatDate } from "@/lib/utils";
import { usePublicCourses } from "../landing/ServiceCourses";
import { SERVICES_COUNT, nextBatchOf } from "../launch";

/**
 * Home page course data, derived from the one public course list (GET /api/courses, shared query key).
 * Only real values: course count, the soonest open batch and its seats come from the API.
 */
export function useHomeCourses() {
  const q = usePublicCourses();
  const courses = useMemo(() => (Array.isArray(q.data) ? q.data : []), [q.data]);

  const derived = useMemo(() => {
    let soonest = null;
    let seatCap = 0;
    for (const c of courses) {
      const b = nextBatchOf(c);
      if (!b) continue;
      if (Number(b.seats) > seatCap) seatCap = Number(b.seats);
      const status = b.displayStatus || b.status;
      if (status !== "OPEN" || b.isFull || !b.startDate) continue;
      if (!soonest || new Date(b.startDate) < new Date(soonest.batch.startDate)) soonest = { course: c, batch: b };
    }
    return { soonest, seatCap };
  }, [courses]);

  return {
    ...q,
    courses,
    count: courses.length || SERVICES_COUNT,
    soonest: derived.soonest,
    seatCap: derived.seatCap,
  };
}

export const shortDate = (d) => formatDate(d, { day: "numeric", month: "short" });

/** Popular searches under the hero search box. */
export const POPULAR = [
  { label: "SEO", q: "seo" },
  { label: "Web Development", q: "web development" },
  { label: "AI Automation", q: "ai automation" },
  { label: "Video Editing", q: "video" },
  { label: "Google & Meta Ads", q: "paid advertising" },
  { label: "Flutter Apps", q: "app development" },
];
