// "Change expert" (WS-E): Admin → Projects → project, and the project manager's project page.
// Opened by its button or by ?changeExpert=1 in the page address (other screens link here that way).
// The project, its chat (with the history), its plan and its payments stay; only the expert changes.
// Backend: GET/POST /api/projects/:id/change-freelancer (modules/projects/project-expert-change.js).

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { ArrowLeft, Loader2, Search, Star, UserCog } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/shared/context/AuthContext";

const OPEN_PARAM = "changeExpert";
const REASON_MIN = 5;
const REASON_MAX = 1000;

const rupees = (value) => `₹${Math.round(Number(value) || 0).toLocaleString("en-IN")}`;
const firstName = (name) => String(name || "").trim().split(/\s+/)[0] || "the expert";

function MoneySummary({ money, currentName }) {
  if (!money) return null;
  const rows = [
    [`Already paid out to ${firstName(currentName)}`, money.releasedToPrevious, "Stays with them."],
    [`Waiting to be paid to ${firstName(currentName)}`, money.pendingToPrevious, money.pendingToPrevious ? "Check these before paying them out." : null],
    ["Left for the new expert", money.remainingForNewExpert, "Paid to the new expert as the next parts are approved."],
  ];
  return (
    <div className="rounded-md border bg-muted/30 p-3 text-xs">
      <div className="mb-2 font-medium text-foreground">Expert payouts on this project</div>
      <dl className="space-y-1.5">
        {rows.map(([label, value, note]) =>
          value === null || value === undefined ? null : (
            <div key={label} className="flex items-start justify-between gap-3">
              <dt className="text-muted-foreground">
                {label}
                {note ? <span className="block text-[11px]">{note}</span> : null}
              </dt>
              <dd className="font-medium tabular-nums">{rupees(value)}</dd>
            </div>
          )
        )}
      </dl>
      {money.pendingPayoutRequests?.length ? (
        <p className="mt-2 text-[11px] text-amber-700">
          {money.pendingPayoutRequests.length} payout request{money.pendingPayoutRequests.length === 1 ? "" : "s"} from the current expert still open.
        </p>
      ) : null}
      <p className="mt-2 text-[11px] text-muted-foreground">The client never pays again: the payment plan stays the same.</p>
    </div>
  );
}

export default function ChangeExpertDialog({ projectId, currentExpert = null, onChanged, buttonLabel = "Change expert", buttonVariant = "outline", buttonSize = "sm", className = "" }) {
  const { authFetch } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState("choose");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [info, setInfo] = useState(null);
  const [selectedId, setSelectedId] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  // ?changeExpert=1 opens the dialog (the param is removed when it closes).
  useEffect(() => {
    if (searchParams.get(OPEN_PARAM) === "1" && projectId) setOpen(true);
  }, [searchParams, projectId]);

  const close = useCallback(() => {
    setOpen(false);
    setStep("choose");
    setSelectedId("");
    setReason("");
    setSearch("");
    if (searchParams.get(OPEN_PARAM)) {
      const next = new URLSearchParams(searchParams);
      next.delete(OPEN_PARAM);
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    if (!open || !projectId) return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const query = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : "";
        const res = await authFetch(`/projects/${projectId}/change-freelancer/candidates${query}`);
        const payload = await res.json().catch(() => null);
        if (!res.ok) throw new Error(payload?.message || "Could not load the experts.");
        if (!cancelled) setInfo(payload?.data || null);
      } catch (error) {
        if (!cancelled) toast.error(error?.message || "Could not load the experts.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, projectId, search, authFetch]);

  const candidates = useMemo(() => info?.candidates || [], [info]);
  const current = info?.current || (currentExpert ? { id: currentExpert.id, fullName: currentExpert.fullName } : null);
  const selected = candidates.find((item) => item.id === selectedId) || null;
  const reasonText = reason.trim();
  const reasonOk = reasonText.length >= REASON_MIN && reasonText.length <= REASON_MAX;
  const overLimit = info?.access === "PM" && Number(info?.pmChangesUsed) >= Number(info?.pmChangesAllowed || 2);

  const submit = async () => {
    if (!selected || !reasonOk || saving) return;
    setSaving(true);
    try {
      const res = await authFetch(`/projects/${projectId}/change-freelancer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ freelancerId: selected.id, reason: reasonText }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.message || "The expert could not be changed.");
      if (res.status === 202 || payload?.data?.approvalRequired) {
        toast.info(payload?.message || "An admin must approve this change. The request was sent.");
      } else {
        toast.success(payload?.message || `${selected.fullName} now works on this project.`);
        onChanged?.(payload?.data || null);
      }
      close();
    } catch (error) {
      toast.error(error?.message || "The expert could not be changed.");
    } finally {
      setSaving(false);
    }
  };

  if (!projectId) return null;

  return (
    <>
      <Button type="button" variant={buttonVariant} size={buttonSize} className={className} onClick={() => setOpen(true)}>
        <UserCog className="h-4 w-4" />
        {buttonLabel}
      </Button>
      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{step === "confirm" ? "Confirm the change" : "Change the expert"}</DialogTitle>
            <DialogDescription>
              {step === "confirm"
                ? "Please check before you confirm."
                : "The project, its chat with the full history, the plan and the payments stay. Only the expert changes."}
            </DialogDescription>
          </DialogHeader>

          {step === "choose" ? (
            <div className="space-y-4">
              <div className="text-sm">
                <span className="text-muted-foreground">Now working on it: </span>
                <span className="font-medium">{current?.fullName || "No expert yet"}</span>
              </div>
              <MoneySummary money={info?.money} currentName={current?.fullName} />
              {overLimit ? (
                <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800">
                  This project already had {info.pmChangesUsed} expert changes by its project manager, so an admin must approve this one. Your request goes to the admins.
                </p>
              ) : null}

              <div className="space-y-2">
                <Label htmlFor="change-expert-search">New expert</Label>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input id="change-expert-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by name, email or skill" className="pl-8" />
                </div>
                <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1" role="listbox" aria-label="Experts">
                  {loading && !candidates.length ? (
                    <div className="flex items-center justify-center py-6 text-sm text-muted-foreground">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading experts
                    </div>
                  ) : !candidates.length ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">No active expert found.</p>
                  ) : (
                    candidates.map((item) => {
                      const active = item.id === selectedId;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => setSelectedId(item.id)}
                          className={`w-full rounded-md border p-2.5 text-left transition ${active ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted/40"}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-sm">{item.fullName}</span>
                            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                              {item.rating ? (
                                <span className="flex items-center gap-0.5">
                                  <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                                  {Number(item.rating).toFixed(1)}
                                </span>
                              ) : null}
                              {item.isTeam ? <Badge variant="secondary" className="text-[10px]">Team</Badge> : null /* round 4 (D): internal team members first */}
                              {item.openToWork ? null : <Badge variant="outline" className="text-[10px]">Busy</Badge>}
                            </span>
                          </div>
                          {item.title ? <div className="text-xs text-muted-foreground">{item.title}</div> : null}
                          {item.skills?.length ? (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {item.skills.slice(0, 6).map((skill) => (
                                <Badge key={skill} variant="secondary" className="text-[10px] font-normal">
                                  {skill}
                                </Badge>
                              ))}
                            </div>
                          ) : null}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="change-expert-reason">Why is the expert changed?</Label>
                <Textarea
                  id="change-expert-reason"
                  value={reason}
                  maxLength={REASON_MAX}
                  rows={3}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="For example: no reply for 3 days and the work is late"
                />
                <p className="text-[11px] text-muted-foreground">Required. Saved in the project history; the current expert may see it on their proposal.</p>
              </div>
            </div>
          ) : (
            <div className="space-y-3 text-sm">
              <p>
                <span className="font-medium">{selected?.fullName}</span> replaces <span className="font-medium">{current?.fullName || "the current expert"}</span> on this project.
              </p>
              <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                <li>{firstName(selected?.fullName)} joins the same project chat and sees everything shared so far.</li>
                <li>The plan, the work already done and the client&apos;s payments stay as they are.</li>
                <li>Payouts already made stay with {firstName(current?.fullName)}; the rest goes to {firstName(selected?.fullName)}.</li>
                <li>The client and both experts are told. The AI project manager (if it runs this project) welcomes {firstName(selected?.fullName)} with the brief.</li>
              </ul>
              <div className="rounded-md border bg-muted/30 p-2 text-xs">
                <span className="font-medium">Reason: </span>
                {reasonText}
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-2">
            {step === "choose" ? (
              <>
                <Button type="button" variant="ghost" onClick={close}>
                  Cancel
                </Button>
                <Button type="button" disabled={!selected || !reasonOk} onClick={() => setStep("confirm")}>
                  Next
                </Button>
              </>
            ) : (
              <>
                <Button type="button" variant="ghost" onClick={() => setStep("choose")} disabled={saving}>
                  <ArrowLeft className="h-4 w-4" />
                  Back
                </Button>
                <Button type="button" onClick={submit} disabled={saving}>
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {overLimit ? "Send for admin approval" : "Confirm change"}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
