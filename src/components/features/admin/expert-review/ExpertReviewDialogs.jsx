import { useEffect, useState } from "react";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import ExternalLink from "lucide-react/dist/esm/icons/external-link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/shared/context/AuthContext";
import { ACCOUNT_STATE, KYC_STATE } from "./review-states";

// Round 4 (C1): expert review pieces shared by Admin → Approvals and Admin → Freelancer onboarding.
// Backend: backend/src/routes/admin-experts.routes.js (GET /admin/experts/:userId/review).

export function StateBadge({ map, value }) {
  const view = map[value] || { label: value || "Unknown", className: "" };
  return <Badge className={view.className}>{view.label}</Badge>;
}

/** What the profile still needs before approval (from the shared check). */
export function MissingList({ missing }) {
  const list = Array.isArray(missing) ? missing : [];
  if (!list.length) return <p className="text-sm text-green-700">Profile complete: ready to approve.</p>;
  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      <p className="font-medium">Not ready to approve. Missing:</p>
      <ul className="mt-1 list-disc pl-5">
        {list.map((item) => (
          <li key={item.key}>
            {item.label} <span className="text-amber-700">({item.have} now)</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * A reason (required) and, optionally, the message the expert gets. Used for "Reject account"
 * (with the message box) and "Reject KYC" (reason only).
 */
export function ReasonDialog({ open, onOpenChange, title, description, reasonLabel = "Reason", withMessage = false, confirmLabel = "Reject", busy = false, onConfirm }) {
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (open) {
      setReason("");
      setMessage("");
    }
  }, [open]);
  const tooShort = reason.trim().length < 3;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="review-reason">{reasonLabel}</Label>
            <Textarea id="review-reason" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="For example: the work samples are not the expert's own work" maxLength={1000} />
            <p className="text-xs text-muted-foreground">Saved on the account and shown in admin. At least 3 characters.</p>
          </div>
          {withMessage ? (
            <div className="space-y-1.5">
              <Label htmlFor="review-message">Message to the expert (optional)</Label>
              <Textarea id="review-message" value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Leave empty to send: Your expert profile was not approved. Reason: …" maxLength={1000} />
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button className="bg-red-600 text-white hover:bg-red-700" disabled={busy || tooShort} onClick={() => onConfirm({ reason: reason.trim(), message: message.trim() })}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Section({ title, children }) {
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <p className="text-sm font-semibold">{title}</p>
      {children}
    </div>
  );
}

const linkOrNull = (url, label) =>
  url ? (
    <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-primary underline">
      {label} <ExternalLink className="h-3 w-3" />
    </a>
  ) : null;

/** Profile, skills, work samples, ID details, account and KYC state, and what is missing. */
export function ExpertReviewPanel({ userId, refreshKey = 0 }) {
  const { authFetch } = useAuth();
  const [review, setReview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;
    setLoading(true);
    setError("");
    authFetch(`/admin/experts/${userId}/review`)
      .then(async (res) => {
        const payload = await res.json().catch(() => null);
        if (!res.ok) throw new Error(payload?.message || "Could not load the review.");
        if (!cancelled) setReview(payload?.data || null);
      })
      .catch((err) => !cancelled && setError(err?.message || "Could not load the review."))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [authFetch, userId, refreshKey]);

  if (!userId) return null;
  if (loading && !review) {
    return (
      <div className="flex min-h-[120px] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }
  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!review) return null;

  const id = review.identity || {};
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <StateBadge map={ACCOUNT_STATE} value={review.accountState} />
        <StateBadge map={KYC_STATE} value={review.kycStatus} />
        <Badge className={review.payoutEligible ? "bg-emerald-100 text-emerald-700 border-0" : "bg-muted text-muted-foreground border-0"}>
          Payout eligible: {review.payoutEligible ? "Yes" : "No"}
        </Badge>
        <Badge variant="outline">Code verified: {review.codeVerified ? "Yes" : "No"}</Badge>
      </div>
      {review.accountState === "REJECTED" && review.reviewNote ? <p className="text-sm text-red-700">Rejected: {review.reviewNote}</p> : null}
      {review.kycStatus === "REJECTED" && review.kycNote ? <p className="text-sm text-red-700">KYC rejected: {review.kycNote}</p> : null}
      <MissingList missing={review.profileMissing} />

      <div className="grid gap-3 md:grid-cols-2">
        <Section title="Profile">
          <p className="text-sm text-muted-foreground">{review.profile?.role || "No role"} {review.profile?.location ? `· ${review.profile.location}` : ""}</p>
          <p className="whitespace-pre-wrap text-sm">{review.profile?.bio || <span className="text-muted-foreground">No bio</span>}</p>
          {review.profile?.services?.length ? (
            <div className="flex flex-wrap gap-1">
              {review.profile.services.map((service) => (
                <Badge key={service} variant="outline">{service}</Badge>
              ))}
            </div>
          ) : null}
        </Section>
        <Section title={`Skills (${review.skills?.length || 0})`}>
          {review.skills?.length ? (
            <div className="flex flex-wrap gap-1">
              {review.skills.map((skill) => (
                <Badge key={skill} variant="secondary">{skill}</Badge>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No skills added</p>
          )}
        </Section>
        <Section title={`Work samples (${review.workSamples?.length || 0})`}>
          {review.workSamples?.length ? (
            <ul className="space-y-1 text-sm">
              {review.workSamples.map((sample, index) => (
                <li key={`${sample.title}-${index}`} className="flex flex-wrap items-center gap-2">
                  <span>{sample.title}</span>
                  <span className="text-xs text-muted-foreground">{sample.source}</span>
                  {linkOrNull(sample.link, "Open")}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No work samples</p>
          )}
        </Section>
        <Section title="ID details">
          <div className="flex items-center gap-3">
            {id.photo ? <img src={id.photo} alt="" className="h-12 w-12 rounded-full object-cover" /> : null}
            <div className="text-sm">
              <p className="font-medium">{id.fullName}</p>
              <p className="text-muted-foreground">{id.username ? `@${id.username}` : "No username"}</p>
              <p className="text-muted-foreground">{review.email}{review.phone ? ` · ${review.phone}` : ""}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            {linkOrNull(id.linkedinUrl, "LinkedIn")}
            {linkOrNull(id.githubUrl, "GitHub")}
            {linkOrNull(id.portfolioUrl, "Portfolio")}
            {linkOrNull(id.resume, "Resume")}
          </div>
          <p className="text-xs text-muted-foreground">No ID document is collected at onboarding today; the KYC review is of these details.</p>
        </Section>
      </div>
    </div>
  );
}
