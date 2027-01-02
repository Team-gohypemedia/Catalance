// Round 8 (P2): a team member's login email and alert email (Admin → Project managers, and Admin → Users for
// admins and project managers). GET / PATCH /api/admin/users/:userId/emails { email?, alertEmail? }
// Login email: checked, unique, lower case; the old and the new address get a notice; the person stays signed
// in. Alert email: team and manager alert emails go there instead of the login email; empty = the login email.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/shared/context/AuthContext";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const AdminManagerEmailsDialog = ({ open, onOpenChange, userId, userName = "", onSaved }) => {
  const { authFetch } = useAuth();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [current, setCurrent] = useState(null);
  const [email, setEmail] = useState("");
  const [alertEmail, setAlertEmail] = useState("");

  useEffect(() => {
    if (!open || !userId) return undefined;
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await authFetch(`/admin/users/${userId}/emails`);
        const payload = await res.json().catch(() => null);
        if (!res.ok) throw new Error(payload?.message || "Could not load the emails.");
        if (cancelled) return;
        const data = payload?.data || {};
        setCurrent(data);
        setEmail(data.email || "");
        setAlertEmail(data.alertEmail || "");
      } catch (error) {
        if (!cancelled) toast.error(error?.message || "Could not load the emails.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, userId, authFetch]);

  const loginText = email.trim().toLowerCase();
  const alertText = alertEmail.trim().toLowerCase();
  const loginChanged = Boolean(current) && loginText !== String(current.email || "").toLowerCase();
  const alertChanged = Boolean(current) && alertText !== String(current.alertEmail || "").toLowerCase();
  const loginOk = EMAIL_RE.test(loginText);
  const alertOk = !alertText || EMAIL_RE.test(alertText);
  const alertReady = current?.alertEmailReady !== false;
  const ready = Boolean(current) && loginOk && alertOk && (loginChanged || (alertChanged && alertReady));

  const close = () => {
    if (saving) return;
    setCurrent(null);
    onOpenChange?.(false);
  };

  const save = async () => {
    if (!ready || saving) return;
    setSaving(true);
    try {
      const body = {};
      if (loginChanged) body.email = loginText;
      if (alertChanged && alertReady) body.alertEmail = alertText || null;
      const res = await authFetch(`/admin/users/${userId}/emails`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.message || "The emails could not be saved.");
      const data = payload?.data || {};
      const parts = [];
      if (data.changed?.email) parts.push("Login email changed. The old and the new address got a notice.");
      if (data.changed?.alertEmail) parts.push(data.alertEmail ? `Alerts now go to ${data.alertEmail}.` : "Alerts now go to the login email.");
      toast.success(parts.join(" ") || "Saved.");
      onSaved?.(data);
      setCurrent(null);
      onOpenChange?.(false);
    } catch (error) {
      toast.error(error?.message || "The emails could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange?.(true) : close())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Login and alert email</DialogTitle>
          <DialogDescription>{userName ? `${userName}. ` : ""}The login email is used to sign in. The alert email gets the team and project alerts.</DialogDescription>
        </DialogHeader>

        {loading || !current ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading...
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="staff-login-email">Login email</Label>
              <Input id="staff-login-email" type="email" autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} />
              {!loginOk ? <p className="text-xs text-destructive">Write one valid email address.</p> : null}
              {loginChanged && loginOk ? (
                <p className="text-xs text-muted-foreground">They sign in with the new address next time and stay signed in now. The old and the new address get a notice.</p>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="staff-alert-email">Alert email</Label>
              <Input
                id="staff-alert-email"
                type="email"
                autoComplete="off"
                value={alertEmail}
                onChange={(event) => setAlertEmail(event.target.value)}
                placeholder="Empty: alerts go to the login email"
                disabled={!alertReady}
              />
              {!alertOk ? <p className="text-xs text-destructive">Write one valid email address, or leave it empty.</p> : null}
              {alertReady ? (
                <p className="text-xs text-muted-foreground">Alerts go to: {alertText || loginText || current.email}</p>
              ) : (
                <p className="text-xs text-amber-700">The alert email needs the latest database update. The login email can be changed now.</p>
              )}
            </div>
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={close} disabled={saving}>
            Back
          </Button>
          <Button type="button" onClick={save} disabled={!ready || saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default AdminManagerEmailsDialog;
