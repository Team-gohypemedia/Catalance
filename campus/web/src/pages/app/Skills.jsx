import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { BadgeCheck, Copy, ExternalLink, Link2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { formatDate, appPath, appUrl } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, Skeleton } from "@/components/ui/primitives";
import { EmptyState } from "@/components/ui/campus";
import { StudentHeader } from "@/components/student/ui";
import { NoGuarantee } from "@/components/marketing/NoGuarantee";
import { LevelBadge, QueryError, VerificationChip, levelLabel } from "@/components/assessment/meta";

function SkillCard({ v }) {
  const url = appUrl(`/verify/skill/${v.verifyCode}`);
  const active = v.status === "ACTIVE";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Verify link copied.");
    } catch {
      toast.error(`Couldn't copy. Link: ${url}`);
    }
  };
  const last = v.history?.[v.history.length - 1];
  return (
    <Card className="relative isolate flex flex-col overflow-hidden p-5 shadow-sm sm:p-6">
      <div className="flex items-start gap-4">
        <span className={`flex size-14 shrink-0 items-center justify-center rounded-2xl ${active ? "bg-success text-white shadow-[0_10px_24px_-12px_var(--success)]" : "bg-surface-2 text-muted"}`}>
          <BadgeCheck className="size-7" strokeWidth={2} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <VerificationChip status={v.status} />
            <LevelBadge level={v.level} />
          </div>
          <h3 className="font-display mt-2 text-xl font-bold tracking-tight">{v.skill?.name}</h3>
          <p className="text-sm text-muted">
            {levelLabel(v.level)} · verified {formatDate(v.awardedAt)}
            {v.expiresAt ? ` · ${v.status === "EXPIRED" ? "expired" : "valid until"} ${formatDate(v.expiresAt)}` : ""}
          </p>
        </div>
      </div>

      {v.status === "REVOKED" && (
        <p className="mt-4 rounded-xl bg-danger-soft px-4 py-3 text-sm text-danger">
          Revoked{last?.at ? ` on ${formatDate(last.at)}` : ""}. {v.revokedReason}
        </p>
      )}

      <dl className="mt-5 grid gap-3 rounded-xl bg-surface-2 p-3.5 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs text-muted">From</dt>
          <dd className="mt-0.5 truncate font-semibold">{v.course?.title || "Assessment"}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Rubric</dt>
          <dd className="mt-0.5 font-semibold">Version {v.rubricVersion ?? "—"}</dd>
        </div>
      </dl>

      {v.evidence?.length > 0 && (
        <div className="mt-4">
          <p className="text-xs text-muted">Evidence</p>
          <ul className="mt-1.5 space-y-1">
            {v.evidence.map((e) => (
              <li key={e.url + e.label}>
                <a href={e.url} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1.5 text-sm break-all text-primary hover:underline">
                  <Link2 className="size-3.5 shrink-0" /> {e.label}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-auto flex flex-wrap gap-2 pt-5">
        <Button size="sm" variant="outline" leftIcon={Copy} onClick={copy} disabled={!active}>
          Copy verify link
        </Button>
        <Button size="sm" variant="ghost" leftIcon={ExternalLink} href={appPath(`/verify/skill/${v.verifyCode}`)} target="_blank" rel="noreferrer">
          Open
        </Button>
      </div>
    </Card>
  );
}

export default function Skills() {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["my-skills"], queryFn: () => api.get("/api/me/skills") });
  return (
    <div>
      <StudentHeader
        icon={BadgeCheck}
        tone="success"
        eyebrow="Verified"
        title="My skills"
        description="A skill badge means you passed a practical assessment and an admin approved it. It records the skill, level, date and your evidence."
        actions={<Button to="/app/assessments" variant="outline" className="font-semibold">Assessments</Button>}
      />
      {isLoading ? (
        <div className="grid gap-4 lg:grid-cols-2">{Array.from({ length: 2 }).map((_, i) => <Skeleton key={i} className="h-72 rounded-2xl" />)}</div>
      ) : error ? (
        <QueryError error={error} onRetry={refetch} />
      ) : !data?.length ? (
        <EmptyState
          icon={BadgeCheck}
          title="No verified skills yet"
          description="Pass a course's final assessment and complete onboarding to get your first badge. Course certificates don't count as verification."
          action={<Button to="/app/assessments">View assessments</Button>}
        />
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-2">{data.map((v) => <SkillCard key={v.id} v={v} />)}</div>
          <NoGuarantee className="mt-6" />
        </>
      )}
    </div>
  );
}
