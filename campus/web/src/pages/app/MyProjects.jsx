import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Archive, BadgeCheck, Briefcase, FolderKanban, Hammer, Inbox, IndianRupee } from "lucide-react";
import { api } from "@/lib/api/client";
import { formatINR } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/primitives";
import { ErrorState } from "@/components/ui/campus";
import { SegTabs, StatRow, StatTile, WorkEmpty, WorkHero } from "@/components/work/WorkUI";
import { ProjectRow } from "@/components/work/OfferCards";

const TABS = [
  { key: "active", label: "Active" },
  { key: "open", label: "Offers" },
  { key: "past", label: "Past" },
];

const EMPTY = {
  active: { icon: Hammer, title: "No active projects", description: "Projects you accept show up here with their milestones, deliveries and payout status." },
  open: { icon: Inbox, title: "No open offers", description: "New offers from your PM will appear here. You need a verified skill to be eligible." },
  past: { icon: Archive, title: "Nothing here yet", description: "Completed, declined and expired offers are kept here." },
};

/** My projects (spec §4.2): active work first, then open offers, then history. */
export default function MyProjects() {
  const [tab, setTab] = useState("active");
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["my-offers", "all"], queryFn: () => api.get("/api/me/offers") });

  const buckets = {
    active: (data || []).filter((o) => ["ACCEPTED", "IN_PROGRESS", "SUBMITTED", "REVISION_REQUESTED", "ON_HOLD", "DISPUTED"].includes(o.status)),
    open: (data || []).filter((o) => o.status === "OFFERED"),
    past: (data || []).filter((o) => ["COMPLETED", "CANCELLED", "DECLINED", "EXPIRED", "WITHDRAWN"].includes(o.status)),
  };
  const list = buckets[tab];
  const completed = (data || []).filter((o) => o.status === "COMPLETED");
  const paid = completed.filter((o) => o.payoutStatus === "PAID").reduce((s, o) => s + (o.netPayoutINR ?? o.payoutINR ?? 0), 0);
  const inProgressValue = buckets.active.reduce((s, o) => s + (o.payoutINR || 0), 0);
  const dash = (v) => (isLoading ? "–" : v);
  const empty = EMPTY[tab];

  return (
    <div>
      <WorkHero
        eyebrow="Work"
        icon={FolderKanban}
        tone="sky"
        title="My projects"
        description="Track milestones, submit your work and see when you get paid."
        actions={
          <Button variant="outline" to="/app/opportunities" leftIcon={Briefcase}>
            Opportunities
          </Button>
        }
      >
        <StatRow>
          <StatTile icon={Hammer} tone="sky" label="Active" value={dash(buckets.active.length)} hint={buckets.active.length ? `${formatINR(inProgressValue)} in progress` : "Nothing in progress"} />
          <StatTile icon={Inbox} tone="primary" label="Open offers" value={dash(buckets.open.length)} hint={buckets.open.length ? "Waiting for your reply" : "None right now"} />
          <StatTile icon={BadgeCheck} tone="violet" label="Completed" value={dash(completed.length)} hint="Client accepted" />
          <StatTile icon={IndianRupee} tone="success" label="Paid to you" value={dash(formatINR(paid))} hint="Completed work" />
        </StatRow>
      </WorkHero>

      <SegTabs
        label="Project filter"
        value={tab}
        onChange={setTab}
        className="mb-5"
        tabs={TABS.map((t) => ({ ...t, count: data ? buckets[t.key].length : null }))}
      />

      {isLoading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-32 rounded-2xl" />
          ))}
        </div>
      ) : error ? (
        <ErrorState error={error} onRetry={refetch} />
      ) : !list.length ? (
        <WorkEmpty
          compact
          icon={empty.icon}
          tone={tab === "past" ? "neutral" : tab === "open" ? "primary" : "sky"}
          title={empty.title}
          description={empty.description}
          action={
            <Button to="/app/opportunities" rightIcon={Briefcase}>
              Explore opportunities
            </Button>
          }
          secondary={
            tab !== "past" && (
              <Button variant="ghost" to="/app/assessments">
                Get verified
              </Button>
            )
          }
        />
      ) : (
        <ul className="space-y-3">
          {list.map((o) => (
            <li key={o.id}>
              <ProjectRow offer={o} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
