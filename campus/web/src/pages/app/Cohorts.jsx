import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { ArrowRight, CalendarClock, DoorOpen, UserCheck, Users } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api/client";
import { Skeleton } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/campus";
import { SectionTitle, StatRow, StatTile, WorkEmpty, WorkHero } from "@/components/work/WorkUI";
import { CohortCard, CohortStatus, TrackLabel, cohortStatus } from "@/components/community/CohortCard";

export default function Cohorts() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["cohorts"], queryFn: () => api.get("/api/cohorts") });

  const join = useMutation({
    mutationFn: (c) => api.post(`/api/cohorts/${c.id}/join`),
    onSuccess: (c) => {
      qc.invalidateQueries({ queryKey: ["cohorts"] });
      qc.setQueryData(["cohort", c.id], c);
      qc.invalidateQueries({ queryKey: ["notifications"] });
      toast.success(`Welcome to ${c.title}`);
      navigate(`/app/cohorts/${c.id}`);
    },
    onError: (e) => toast.error(e.message),
  });

  const mine = (data || []).filter((c) => c.isMember);
  const others = (data || []).filter((c) => !c.isMember);
  const openCount = others.filter((c) => c.membersCount < c.maxMembers).length;
  const soonCount = (data || []).filter((c) => cohortStatus(c).upcoming).length;

  return (
    <div>
      <WorkHero
        eyebrow="Cohorts"
        icon={Users}
        tone="sky"
        title="Learn together in a small group"
        description="Each cohort has a lead mentor, a fixed weekly time and a shared feed, so you keep going week after week."
      >
        <StatRow cols={3} className="grid-cols-3">
          <StatTile dense icon={UserCheck} tone="sky" label="Joined" value={data ? mine.length : "–"} />
          <StatTile dense icon={DoorOpen} tone="success" label="Open to join" value={data ? openCount : "–"} />
          <StatTile dense icon={CalendarClock} tone="violet" label="Starting soon" value={data ? soonCount : "–"} />
        </StatRow>
      </WorkHero>

      {isLoading ? (
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-80 rounded-2xl" />
          ))}
        </div>
      ) : error ? (
        <ErrorState error={error} onRetry={refetch} />
      ) : !data?.length ? (
        <WorkEmpty icon={Users} tone="sky" title="No cohorts open right now" description="New batches open every month. We'll notify you when one starts in your track." action={<Button to="/app/community" variant="outline">Ask in the community</Button>} />
      ) : (
        <>
          {mine.length > 0 && (
            <section className="mb-12">
              <SectionTitle title="Your cohorts" count={mine.length} />
              <div className="grid gap-3 md:grid-cols-2">
                {mine.map((c) => (
                  <Link key={c.id} to={`/app/cohorts/${c.id}`} className="transition-colors hover:border-line-strong group flex items-center gap-4 rounded-2xl border border-line bg-surface p-4 sm:p-5">
                    <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-full border border-line text-muted">
                      <Users className="size-5" strokeWidth={1.8} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-display font-bold group-hover:text-primary">{c.title}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <TrackLabel track={c.track} />
                        <span className="text-xs text-subtle">{c.schedule}</span>
                        <CohortStatus cohort={c} />
                      </div>
                    </div>
                    <span className="inline-flex h-10 shrink-0 items-center gap-1 rounded-lg bg-primary-soft px-3 text-sm font-semibold text-primary">Open <ArrowRight className="size-4" aria-hidden="true" /></span>
                  </Link>
                ))}
              </div>
            </section>
          )}

          <section>
            <SectionTitle title={mine.length ? "Explore more cohorts" : "Open cohorts"} count={others.length} />
            {others.length === 0 ? (
              <WorkEmpty compact icon={UserCheck} tone="success" title="You've joined every open cohort" description="New batches open every month." />
            ) : (
              <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                {others.map((c, i) => (
                  <motion.div
                    key={c.id}
                    initial={{ opacity: 0, y: 8 }}
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true }}
                    transition={{ duration: 0.4, delay: Math.min(i, 6) * 0.03 }}
                  >
                    <CohortCard cohort={c} onJoin={(x) => join.mutate(x)} joining={join.isPending && join.variables?.id === c.id} />
                  </motion.div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
