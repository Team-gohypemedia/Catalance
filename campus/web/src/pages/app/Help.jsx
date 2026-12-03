import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, LifeBuoy, Mail, Plus } from "lucide-react";
import { api } from "@/lib/api/client";
import { timeAgo } from "@/lib/utils";
import { usePlatformConfig } from "@/lib/platform";
import { Button } from "@/components/ui/button";
import { Card, Skeleton } from "@/components/ui/primitives";
import { EmptyState, ErrorState } from "@/components/ui/campus";
import { StudentHeader } from "@/components/student/ui";
import { Faq } from "@/components/marketing/primitives";
import { NewTicketDialog, TicketStatus, categoryLabel } from "@/components/support/ticket-kit";

/** Help & support (spec §4.2): own tickets, FAQs, and the route to raise a complaint. */
export default function Help() {
  const [open, setOpen] = useState(false);
  const { content, support } = usePlatformConfig();
  const { data: tickets, isLoading, error, refetch } = useQuery({ queryKey: ["support-tickets"], queryFn: () => api.get("/api/support/tickets") });

  return (
    <div>
      <StudentHeader
        icon={LifeBuoy}
        tone="sky"
        eyebrow="Support"
        title="Help & support"
        description="Ask a question, report a problem or raise a complaint. We usually reply within 2 working days."
        actions={
          <Button leftIcon={Plus} onClick={() => setOpen(true)} className="font-bold">
            New ticket
          </Button>
        }
      />

      <section aria-labelledby="my-tickets">
        <h2 id="my-tickets" className="font-display mb-3 text-lg font-bold tracking-tight">
          Your tickets
        </h2>
        {isLoading ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-20 rounded-2xl" />
            ))}
          </div>
        ) : error ? (
          <ErrorState error={error} onRetry={refetch} />
        ) : tickets.length === 0 ? (
          <EmptyState
            icon={LifeBuoy}
            title="No tickets yet"
            description="If something isn't working, tell us. Check the questions below first, the answer may be there."
            action={
              <Button size="sm" variant="brandOutline" onClick={() => setOpen(true)}>
                New ticket
              </Button>
            }
          />
        ) : (
          <ul className="space-y-3">
            {tickets.map((t) => (
              <li key={t.id}>
                <Link to={`/app/help/${t.id}`} className="group flex items-center gap-4 rounded-xl border border-line bg-surface p-4 transition-colors hover:border-line-strong sm:p-5">
                  <LifeBuoy className="hidden size-[18px] shrink-0 text-subtle sm:block" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold transition-colors group-hover:text-primary sm:text-base">{t.subject}</p>
                    <p className="mt-1 truncate text-xs text-muted">
                      {categoryLabel(t.category)} · updated {timeAgo(t.updatedAt)}
                      {t.messages?.length ? ` · ${t.messages.length} ${t.messages.length === 1 ? "reply" : "replies"}` : ""}
                    </p>
                  </div>
                  <TicketStatus status={t.status} />
                  <ArrowRight className="hidden size-4 shrink-0 text-subtle transition-colors group-hover:text-primary sm:block" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="faqs" className="mt-10">
        <div className="mb-3 flex items-end justify-between gap-3">
          <h2 id="faqs" className="font-display text-lg font-bold tracking-tight">
            Common questions
          </h2>
          <Link to="/faqs" className="inline-flex min-h-10 items-center text-sm font-semibold text-primary hover:underline">
            All FAQs
          </Link>
        </div>
        <Faq items={content.faqs.slice(0, 6)} />
      </section>

      <Card className="mt-10 flex flex-col gap-4 bg-surface-2 p-5 sm:flex-row sm:items-center sm:p-6">
        <Mail className="size-5 shrink-0 text-subtle" strokeWidth={1.75} aria-hidden="true" />
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-bold">Not happy with an answer?</p>
          <p className="mt-0.5 text-muted">
            Open the ticket and choose Raise a complaint. Complaints go to a senior team member. You can also email{" "}
            <a href={`mailto:${support.email}`} className="text-primary hover:underline">
              {support.email}
            </a>
            .
          </p>
        </div>
        <Link to="/legal/terms" className="shrink-0 text-sm text-muted hover:text-primary">
          Policies
        </Link>
      </Card>

      <NewTicketDialog open={open} onOpenChange={setOpen} />
    </div>
  );
}
