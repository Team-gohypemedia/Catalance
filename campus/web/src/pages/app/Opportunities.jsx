import { useQuery } from "@tanstack/react-query";
import { BadgeCheck, Briefcase, CalendarCheck, FolderKanban, Inbox, IndianRupee, Sparkles } from "lucide-react";
import { api } from "@/lib/api/client";
import { formatINR } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/primitives";
import { ErrorState } from "@/components/ui/campus";
import { NoGuarantee } from "@/components/marketing/NoGuarantee";
import { SectionTitle, StatRow, StatTile, WorkEmpty, WorkHero } from "@/components/work/WorkUI";
import { OpportunityCard } from "@/components/work/OfferCards";

/** Open project offers for me (spec §4.2 Project opportunities, §9.1). One action per card: View project. */
export default function Opportunities() {
  const offers = useQuery({ queryKey: ["my-offers", "open"], queryFn: () => api.get("/api/me/offers?status=open") });
  const availability = useQuery({ queryKey: ["my-availability"], queryFn: () => api.get("/api/me/availability"), retry: false });
  const skills = useQuery({ queryKey: ["my-skills"], queryFn: () => api.get("/api/me/skills"), retry: false });

  const verified = (skills.data || []).filter((s) => s.status === "ACTIVE");
  const open = availability.data?.availability?.openToProjects;
  const list = offers.data || [];
  const totalPayout = list.reduce((sum, o) => sum + (o.payoutINR || 0), 0);

  return (
    <div>
      <WorkHero
        eyebrow="Work"
        icon={Briefcase}
        title="Project opportunities"
        description="Real client projects your project manager sent you. Check the payout, deadline and terms before you reply."
        actions={
          <Button variant="outline" to="/app/projects" leftIcon={FolderKanban}>
            My projects
          </Button>
        }
      >
        <StatRow>
          <StatTile icon={Inbox} tone="primary" label="Open offers" value={offers.isLoading ? "–" : list.length} hint={list.length ? "Waiting for your reply" : "None right now"} />
          <StatTile icon={IndianRupee} tone="success" label="On offer" value={offers.isLoading ? "–" : formatINR(totalPayout)} hint="Total payout" />
          <StatTile icon={BadgeCheck} tone="violet" label="Verified skills" value={skills.isLoading ? "–" : verified.length} hint={verified.length ? verified.map((s) => s.skill?.name || s.name).filter(Boolean).slice(0, 2).join(", ") || "Eligible for matching" : "Pass an assessment"} />
          <StatTile
            icon={CalendarCheck}
            tone={open ? "sky" : "warning"}
            label="Availability"
            value={availability.isLoading ? "–" : open ? "Open" : "Not set"}
            hint={open ? "PMs can match you" : "Set your hours"}
          />
        </StatRow>
      </WorkHero>

      {availability.data && !open && (
        <div className="mb-6 flex flex-col gap-3 rounded-2xl border border-warning/30 bg-warning-soft p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div className="flex gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface text-warning">
              <CalendarCheck className="size-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-sm font-semibold text-fg">You are not open to projects</p>
              <p className="text-sm text-fg/75">Set your hours and tools so PMs know when you can take work.</p>
            </div>
          </div>
          <Button variant="dark" to="/app/profile#availability" className="shrink-0">
            Set availability
          </Button>
        </div>
      )}

      {offers.isLoading ? (
        <div className="grid gap-4 md:grid-cols-2">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-72 rounded-xl" />
          ))}
        </div>
      ) : offers.error ? (
        <ErrorState error={offers.error} onRetry={offers.refetch} />
      ) : !list.length ? (
        verified.length ? (
          <WorkEmpty
            icon={Sparkles}
            tone="violet"
            title="No open offers right now"
            description="You are verified. When a client project fits your skills, your PM will send it here and we'll notify you."
            action={
              <Button variant="outline" to="/app/projects">
                View my projects
              </Button>
            }
            secondary={
              <Button variant="ghost" to="/app/portfolio">
                Improve my portfolio
              </Button>
            }
          />
        ) : (
          <WorkEmpty
            icon={BadgeCheck}
            title="Pass an assessment to become eligible for projects"
            description="Projects go to students with a verified skill. Finish a course, pass its assessment, and your PM can start sending you offers."
            steps={[
              { label: "Finish a course" },
              { label: "Pass the assessment" },
              { label: "Get offers from your PM" },
            ]}
            action={
              <Button to="/app/assessments" leftIcon={BadgeCheck}>
                Go to assessments
              </Button>
            }
            secondary={
              <Button variant="ghost" to="/app/learn">
                My courses
              </Button>
            }
          />
        )
      ) : (
        <>
          <SectionTitle title="Offers for you" count={list.length} description="Reply before an offer expires. Declining never counts against you." />
          <div className="grid gap-4 md:grid-cols-2">
            {list.map((o) => (
              <OpportunityCard key={o.id} offer={o} />
            ))}
          </div>
        </>
      )}

      <NoGuarantee className="mt-8" />
    </div>
  );
}
