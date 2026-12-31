// Round 4 (D): account tools in Admin → Users.
//   - AdminAccountActions (per row): mark / unmark test account, add to / remove from the team as an expert,
//     Open to Work on / off / automatic (experts), delete account (soft: suspended, personal details hidden,
//     records kept). PATCH /admin/users/:id/test-account · POST /admin/team-experts ·
//     PATCH /admin/users/:id/open-to-work · POST /admin/users/:id/delete-account
//   - AdminAccountBadges: "Test account" / "Deleted" / "Open to Work: on|off" next to the name.
import { useState } from "react";
import { toast } from "sonner";
import { Loader2, MoreHorizontal } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/shared/context/AuthContext";

const rolesOf = (user) => [user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].map((role) => String(role || "").toUpperCase());
const openToWorkMode = (user) => {
  const value = String(user?.freelancerProfile?.openToWorkOverride || "").toUpperCase();
  return value === "ON" || value === "OFF" ? value : "AUTO";
};

export const AdminAccountBadges = ({ user }) => {
  if (!user) return null;
  const mode = openToWorkMode(user);
  return (
    <>
      {user.isTest ? (
        <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-amber-300 text-amber-700">
          Test account
        </Badge>
      ) : null}
      {user.deletedAt ? (
        <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-rose-300 text-rose-700">
          Deleted
        </Badge>
      ) : null}
      {mode !== "AUTO" && rolesOf(user).includes("FREELANCER") ? (
        <Badge variant="outline" className="text-[10px] px-1.5 py-0">
          Open to Work: {mode === "ON" ? "always on" : "off"}
        </Badge>
      ) : null}
    </>
  );
};

const AdminAccountActions = ({ user, onChanged }) => {
  const { authFetch } = useAuth();
  const [busy, setBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [reason, setReason] = useState("");
  if (!user?.id) return null;
  const roles = rolesOf(user);
  const isExpert = roles.includes("FREELANCER");
  const isAdmin = roles.includes("ADMIN");
  const deleted = Boolean(user.deletedAt);

  const call = async (url, options, success) => {
    if (busy) return false;
    setBusy(true);
    try {
      const res = await authFetch(url, { headers: { "Content-Type": "application/json" }, ...options });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.message || "That did not work. Please try again.");
      toast.success(typeof success === "function" ? success(payload?.data) : success);
      onChanged?.();
      return true;
    } catch (error) {
      toast.error(error?.message || "That did not work. Please try again.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const setTest = (isTest) =>
    call(`/admin/users/${user.id}/test-account`, { method: "PATCH", body: JSON.stringify({ isTest }) }, isTest ? "Marked as a test account. Its projects, payments and leads are left out of every number." : "No longer a test account.");
  const setTeam = (on) =>
    call("/admin/team-experts", { method: "POST", body: JSON.stringify({ userId: user.id, on }) }, on ? `${user.fullName} is now a team expert.` : `${user.fullName} was removed from the team.`);
  const setOpenToWork = (mode) =>
    call(`/admin/users/${user.id}/open-to-work`, { method: "PATCH", body: JSON.stringify({ mode }) }, mode === "AUTO" ? "Open to Work is automatic again." : `Open to Work is ${mode === "ON" ? "always on" : "off"}.`);
  const removeAccount = async () => {
    const ok = await call(`/admin/users/${user.id}/delete-account`, { method: "POST", body: JSON.stringify({ reason: reason.trim() }) }, "Account deleted. It is suspended and its personal details are hidden; its records are kept.");
    if (ok) {
      setDeleteOpen(false);
      setReason("");
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="h-8 w-8 p-0" aria-label={`More actions for ${user.fullName}`} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <MoreHorizontal className="h-4 w-4" />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel className="text-xs">Account</DropdownMenuLabel>
          {deleted ? (
            <DropdownMenuItem disabled>This account is deleted</DropdownMenuItem>
          ) : (
            <>
              <DropdownMenuItem onSelect={() => setTest(!user.isTest)}>{user.isTest ? "Not a test account" : "Mark as test account"}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setTeam(true)}>Add to the team as an expert</DropdownMenuItem>
              {isExpert ? <DropdownMenuItem onSelect={() => setTeam(false)}>Remove from the team</DropdownMenuItem> : null}
              {isExpert ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="text-xs">Open to Work</DropdownMenuLabel>
                  <DropdownMenuRadioGroup value={openToWorkMode(user)} onValueChange={setOpenToWork}>
                    <DropdownMenuRadioItem value="AUTO">Automatic (by project limit)</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="ON">Always on</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="OFF">Off</DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                </>
              ) : null}
              {isAdmin ? null : (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDeleteOpen(true)}>
                    Delete account
                  </DropdownMenuItem>
                </>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={deleteOpen} onOpenChange={(next) => (busy ? null : setDeleteOpen(next))}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete {user.fullName}&apos;s account</DialogTitle>
            <DialogDescription>
              The account is suspended and its name, email, phone and photo are hidden. Projects, payments and messages stay for records. This cannot be undone from here.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor={`delete-account-${user.id}`}>Reason</Label>
            <Textarea id={`delete-account-${user.id}`} rows={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="For example: asked by the user" />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleteOpen(false)} disabled={busy}>
              Keep
            </Button>
            <Button type="button" variant="destructive" onClick={removeAccount} disabled={busy || reason.trim().length < 3}>
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Delete account
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

export default AdminAccountActions;
