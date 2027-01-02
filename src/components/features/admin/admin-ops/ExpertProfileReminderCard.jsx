// round 8 (P3): Admin → Expert rules → Profile reminders. On/off, every how many days, and the channel
// (WhatsApp, email or both) of the reminder to experts whose profile is under 90%. Save, History, Restore.
// The defaults are what was sent before: on, every 3 days (round 8, lead), WhatsApp. The email's words: Admin → Emails →
// "Profile completion reminder". API: GET/PUT /admin/expert-reminders, POST /admin/expert-reminders/restore
// (backend/src/routes/admin-health.routes.js).

import React, { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import Save from "lucide-react/dist/esm/icons/save";

import { useAuth } from "@/shared/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { SettingHistory } from "./admin-ops-shared";
import { formatDateTime, requestJson } from "./admin-ops-api";

const CHANNEL_LABELS = {
  whatsapp: "WhatsApp only",
  email: "Email only",
  both: "WhatsApp and email",
};

const draftOf = (settings) => ({
  enabled: settings?.enabled !== false,
  everyDays: String(settings?.everyDays ?? 2),
  channel: settings?.channel || "whatsapp",
});

export default function ExpertProfileReminderCard() {
  const { authFetch } = useAuth();
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const apply = (next) => {
    setData(next);
    setDraft(draftOf(next?.settings));
  };

  const load = useCallback(async () => {
    try {
      apply(await requestJson(authFetch, "/admin/expert-reminders"));
    } catch (error) {
      toast.error(error.message);
    }
  }, [authFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const minDays = data?.minDays ?? 1;
  const maxDays = data?.maxDays ?? 30;

  const save = async () => {
    const days = Number(draft?.everyDays);
    if (!Number.isInteger(days) || days < minDays || days > maxDays) {
      toast.error(`Every how many days: a whole number from ${minDays} to ${maxDays}.`);
      return;
    }
    setBusy(true);
    try {
      apply(
        await requestJson(authFetch, "/admin/expert-reminders", {
          method: "PUT",
          body: JSON.stringify({ enabled: draft.enabled, everyDays: days, channel: draft.channel, note: note || undefined }),
        })
      );
      setNote("");
      toast.success("Profile reminder settings saved.");
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };

  const restore = async (versionId) => {
    setBusy(true);
    try {
      apply(await requestJson(authFetch, "/admin/expert-reminders/restore", { method: "POST", body: JSON.stringify({ versionId }) }));
      toast.success("The saved copy is back.");
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Profile reminders</CardTitle>
        <CardDescription>
          A reminder to experts whose profile is under 90% complete, sent at 10 am. Before this setting it went on WhatsApp about every 3 days, and those are the defaults. The email&apos;s words can be changed in Admin → Emails → &quot;Profile completion reminder&quot;.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!draft ? (
          <Loader2 className="size-5 animate-spin text-primary" />
        ) : (
          <>
            <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
              <div>
                <Label htmlFor="reminders-enabled">Send profile reminders</Label>
                <p className="text-xs text-muted-foreground">Off: no reminder goes out until you switch it on again.</p>
              </div>
              <Switch id="reminders-enabled" checked={draft.enabled} onCheckedChange={(value) => setDraft((current) => ({ ...current, enabled: value }))} />
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="reminders-days">Every how many days</Label>
                <Input
                  id="reminders-days"
                  type="number"
                  min={minDays}
                  max={maxDays}
                  value={draft.everyDays}
                  disabled={!draft.enabled}
                  onChange={(event) => setDraft((current) => ({ ...current, everyDays: event.target.value }))}
                />
                <p className="text-xs text-muted-foreground">An expert gets at most one reminder in this many days.</p>
              </div>
              <div className="space-y-1">
                <Label>Channel</Label>
                <Select value={draft.channel} disabled={!draft.enabled} onValueChange={(value) => setDraft((current) => ({ ...current, channel: value }))}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(data?.channels || Object.keys(CHANNEL_LABELS)).map((value) => (
                      <SelectItem key={value} value={value}>
                        {CHANNEL_LABELS[value] || value}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">WhatsApp needs a phone number on the account, email needs an email address.</p>
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-[220px] flex-1 space-y-1">
                <Label htmlFor="reminders-note">Note for History (optional)</Label>
                <Input id="reminders-note" value={note} maxLength={160} onChange={(event) => setNote(event.target.value)} placeholder="What changed" />
              </div>
              <Button type="button" onClick={save} disabled={busy}>
                {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                Save
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">Last saved: {formatDateTime(data?.updatedAt)}.</p>
            <SettingHistory history={data?.history || []} onRestore={restore} busy={busy} />
          </>
        )}
      </CardContent>
    </Card>
  );
}
