// Round 4 (D): Admin → Users header tools.
//   - "Find duplicates": accounts with the same email or phone. Pick the account that stays, preview what
//     moves, then merge (one transaction, logged). GET /admin/accounts/duplicates ·
//     GET /admin/accounts/merge-preview?keepId&mergeId · POST /admin/accounts/merge { keepId, mergeId, reason }
//   - "Add team member as expert": makes a FREELANCER account for a team member (or use the row menu for an
//     existing account) and adds it to the internal team. POST /admin/team-experts { fullName, email, phone }
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, Loader2, UserPlus } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/shared/context/AuthContext";

const AccountLine = ({ account }) => (
  <span className="min-w-0">
    <span className="font-medium">{account.fullName || "No name"}</span>
    <span className="ml-2 text-xs text-muted-foreground">
      {[account.email, account.phone].filter(Boolean).join(" · ")}
    </span>
    <span className="ml-2 inline-flex gap-1 align-middle">
      <Badge variant="outline" className="text-[10px] px-1 py-0">
        {String(account.role || "").replace("_", " ")}
      </Badge>
      {account.status !== "ACTIVE" ? (
        <Badge variant="outline" className="text-[10px] px-1 py-0">
          {account.status}
        </Badge>
      ) : null}
      {account.isTest ? (
        <Badge variant="outline" className="text-[10px] px-1 py-0">
          Test
        </Badge>
      ) : null}
    </span>
  </span>
);

const MergeDialog = ({ open, onOpenChange, onChanged }) => {
  const { authFetch } = useAuth();
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(false);
  const [keepByGroup, setKeepByGroup] = useState({});
  const [pair, setPair] = useState(null); // { keepId, mergeId }
  const [preview, setPreview] = useState(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch("/admin/accounts/duplicates");
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.message || "Could not look for duplicates.");
      setGroups(payload?.data?.groups || []);
    } catch (error) {
      toast.error(error?.message || "Could not look for duplicates.");
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  const openPreview = async (keepId, mergeId) => {
    setPair({ keepId, mergeId });
    setPreview(null);
    try {
      const res = await authFetch(`/admin/accounts/merge-preview?keepId=${encodeURIComponent(keepId)}&mergeId=${encodeURIComponent(mergeId)}`);
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.message || "Could not prepare the merge.");
      setPreview(payload?.data || null);
    } catch (error) {
      toast.error(error?.message || "Could not prepare the merge.");
      setPair(null);
    }
  };

  const merge = async () => {
    if (!pair || saving) return;
    setSaving(true);
    try {
      const res = await authFetch("/admin/accounts/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...pair, reason: reason.trim() }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.message || "The accounts could not be merged.");
      toast.success("Accounts merged. The duplicate is suspended.");
      setPair(null);
      setPreview(null);
      setReason("");
      onChanged?.();
      load();
    } catch (error) {
      toast.error(error?.message || "The accounts could not be merged.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (saving ? null : onOpenChange(next))}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{pair ? "Merge two accounts" : "Duplicate accounts"}</DialogTitle>
          <DialogDescription>
            {pair
              ? "Everything of the duplicate moves to the account that stays. The duplicate is suspended. This is logged."
              : "Accounts that share an email or a phone number. Choose the account that stays, then merge the others into it."}
          </DialogDescription>
        </DialogHeader>

        {pair ? (
          !preview ? (
            <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Checking what moves
            </div>
          ) : (
            <div className="space-y-3 text-sm">
              <div className="rounded-md border p-2">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Stays</div>
                <AccountLine account={preview.keep} />
              </div>
              <div className="rounded-md border border-dashed p-2">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Merged in, then suspended</div>
                <AccountLine account={preview.merge} />
              </div>
              <div>
                <p className="font-medium">
                  {preview.totalRecords} record{preview.totalRecords === 1 ? "" : "s"} move
                </p>
                {preview.moves?.length ? (
                  <ul className="mt-1 grid grid-cols-1 gap-x-4 text-xs text-muted-foreground sm:grid-cols-2">
                    {preview.moves.map((row) => (
                      <li key={`${row.model}.${row.field}`}>
                        {row.label}: {row.count}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {preview.addRoles?.length ? <p className="mt-1 text-xs">Roles added: {preview.addRoles.join(", ")}</p> : null}
                {preview.copyPhone ? <p className="mt-1 text-xs">The phone number moves to the account that stays.</p> : null}
                {preview.afterMerge ? <p className="mt-1 text-xs text-muted-foreground">{preview.afterMerge}</p> : null}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="merge-reason">Reason (optional)</Label>
                <Textarea id="merge-reason" rows={2} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Same person, two sign-ups" />
              </div>
            </div>
          )
        ) : loading ? (
          <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Looking for duplicates
          </div>
        ) : !groups.length ? (
          <p className="py-8 text-center text-sm text-muted-foreground">No duplicate accounts found.</p>
        ) : (
          <div className="space-y-3">
            {groups.map((group, index) => {
              const keepId = keepByGroup[index] || group.accounts[0]?.id;
              return (
                <div key={group.accounts.map((account) => account.id).join("-")} className="space-y-1.5 rounded-lg border p-3">
                  <p className="text-xs text-muted-foreground">Same {group.matchedBy.map((reasonText) => reasonText.replace("same ", "")).join(" and ")}</p>
                  {group.accounts.map((account) => (
                    <div key={account.id} className="flex items-center justify-between gap-2 text-sm">
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                        <input
                          type="radio"
                          name={`keep-${index}`}
                          checked={keepId === account.id}
                          onChange={() => setKeepByGroup((prev) => ({ ...prev, [index]: account.id }))}
                        />
                        <AccountLine account={account} />
                      </label>
                      {keepId === account.id ? (
                        <Badge variant="secondary" className="text-[10px]">
                          Stays
                        </Badge>
                      ) : (
                        <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => openPreview(keepId, account.id)}>
                          Merge into the one that stays
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        )}

        <DialogFooter>
          {pair ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setPair(null);
                  setPreview(null);
                }}
                disabled={saving}
              >
                Back
              </Button>
              <Button type="button" variant="destructive" onClick={merge} disabled={!preview || saving}>
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Merge accounts
              </Button>
            </>
          ) : (
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

const TeamExpertDialog = ({ open, onOpenChange, onChanged }) => {
  const { authFetch } = useAuth();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const ready = fullName.trim().length >= 2 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  const submit = async () => {
    if (!ready || saving) return;
    setSaving(true);
    try {
      const res = await authFetch("/admin/team-experts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fullName: fullName.trim(), email: email.trim(), phone: phone.trim() }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.message || "The team member could not be added.");
      toast.success(`${fullName.trim()} is now a team expert. They sign in with their phone (OTP), or set a password with Forgot password.`);
      setFullName("");
      setEmail("");
      setPhone("");
      onOpenChange(false);
      onChanged?.();
    } catch (error) {
      toast.error(error?.message || "The team member could not be added.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (saving ? null : onOpenChange(next))}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add team member as expert</DialogTitle>
          <DialogDescription>
            Makes an expert (FREELANCER) account and adds it to the internal team, so it can be chosen on projects and in Change expert. For someone who already has an account, use the row menu instead.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="team-name">Name</Label>
            <Input id="team-name" value={fullName} maxLength={120} onChange={(event) => setFullName(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="team-email">Email</Label>
            <Input id="team-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="team-phone">Phone (optional)</Label>
            <Input id="team-phone" inputMode="tel" value={phone} onChange={(event) => setPhone(event.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Back
          </Button>
          <Button type="button" onClick={submit} disabled={!ready || saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Add expert
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

const AdminAccountTools = ({ onChanged }) => {
  const [mergeOpen, setMergeOpen] = useState(false);
  const [teamOpen, setTeamOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setMergeOpen(true)}>
        <Copy className="h-4 w-4" />
        Find duplicates
      </Button>
      <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setTeamOpen(true)}>
        <UserPlus className="h-4 w-4" />
        Add team member as expert
      </Button>
      <MergeDialog open={mergeOpen} onOpenChange={setMergeOpen} onChanged={onChanged} />
      <TeamExpertDialog open={teamOpen} onOpenChange={setTeamOpen} onChanged={onChanged} />
    </div>
  );
};

export default AdminAccountTools;
