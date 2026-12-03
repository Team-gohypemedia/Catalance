import { Award, BookOpen, CalendarClock, ClipboardCheck } from "lucide-react";
import { useHomeCourses } from "./home-data";

/**
 * Light facts row under the hero. Only facts that are always true, plus the real course count and batch size.
 * No learner/mentor counts.
 */
export function FactsStrip() {
  const data = useHomeCourses();

  const facts = [
    { icon: BookOpen, title: `${data.count} courses`, text: "One for every Catalance service" },
    { icon: CalendarClock, title: "Dated batches", text: data.seatCap ? `Up to ${data.seatCap} seats in a batch` : "Limited seats in every batch" },
    { icon: ClipboardCheck, title: "Mentor-reviewed", text: "A mentor checks your final assessment" },
    { icon: Award, title: "Certificate", text: "Plus a verified skill on your profile" },
  ];

  return (
    <section aria-label="Learn & Earn at a glance" className="border-b border-line bg-surface-2">
      <ul className="container-campus grid grid-cols-2 gap-x-6 gap-y-5 py-6 sm:py-7 lg:grid-cols-4">
        {facts.map((f) => (
          <li key={f.title} className="flex items-start gap-3">
            <f.icon className="mt-0.5 size-5 shrink-0 text-primary" strokeWidth={1.8} aria-hidden="true" />
            <span className="min-w-0">
              <span className="block text-[15px] font-semibold text-fg">{f.title}</span>
              <span className="mt-0.5 block text-[13px] leading-snug text-muted">{f.text}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
