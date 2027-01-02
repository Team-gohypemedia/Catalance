// Admin → Emails (round 4, E2): every automatic email Catalance sends, each with on/off, its subject and
// text (with the placeholders it supports), how repeats are merged, and "Send a test" to you.
// Codes, password links and receipts are never merged and cannot be switched off.
// API: GET/PUT /admin/emails, POST /admin/emails/restore, POST /admin/emails/:key/test
// (backend/src/routes/admin-ops.routes.js).
// round 8 (P3): a second tab "Sent and failed" (email health: sent, failed, waiting, Retry, Send test email;
// admin-ops/EmailHealthPanel.jsx). Open it directly with /admin/emails?tab=health.

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import Lock from "lucide-react/dist/esm/icons/lock";
import Mail from "lucide-react/dist/esm/icons/mail";
import Save from "lucide-react/dist/esm/icons/save";
import Send from "lucide-react/dist/esm/icons/send";

import AdminLayout from "./AdminLayout";
import { AdminTopBar } from "./AdminTopBar";
import { useAuth } from "@/shared/context/AuthContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { SettingHistory } from "./admin-ops/admin-ops-shared";
import { formatDateTime, requestJson } from "./admin-ops/admin-ops-api";
import EmailHealthPanel from "./admin-ops/EmailHealthPanel";

const AUDIENCE_LABELS = { client: "Clients", expert: "Experts", user: "Everyone", pm: "Project managers", team: "Catalance team" };
const AUDIENCE_ORDER = ["client", "expert", "user", "pm", "team"];

const draftFrom = (data) => ({
  groupWindowMinutes: String(data?.groupWindowMinutes ?? 10),
  emails: Object.fromEntries(
    (data?.emails || []).map((item) => [item.key, { enabled: item.enabled, subject: item.subject || "", text: item.text || "", group: item.group, groupSubject: item.groupSubject || "" }])
  ),
});

const EmailRow = ({ item, draft, onChange, onTest, testing }) => {
  const [open, setOpen] = useState(false);
  // round 6 (R3): the server says which emails have editable words (a locked one can: the password reset)
  const editable = typeof item.editable === "boolean" ? item.editable : !item.locked && !item.codeOnly;
  const required = Array.isArray(item.required) ? item.required : [];
  const value = draft || {};
  return (
    <div className="rounded-xl border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{item.label}</span>
            {item.locked ? (
              <Badge variant="outline" className="gap-1">
                <Lock className="h-3 w-3" /> Never merged, cannot be switched off
              </Badge>
            ) : null}
            {item.codeOnly ? <Badge variant="outline">Sent by the code: listed only</Badge> : null}
            {!item.defaultEnabled ? <Badge variant="outline">Off by default</Badge> : null}
            {item.groupable && editable ? <Badge variant="secondary">Repeats merged</Badge> : null}
          </div>
          <p className="text-sm text-muted-foreground">{item.description}</p>
          <p className="text-xs text-muted-foreground">Key: {item.key}</p>
        </div>
        <div className="flex items-center gap-3">
          <Switch
            checked={item.locked ? true : Boolean(value.enabled)}
            disabled={!editable || item.locked}
            onCheckedChange={(checked) => onChange({ ...value, enabled: checked })}
            aria-label={`Send "${item.label}"`}
          />
          {editable ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen((current) => !current)}>
              {open ? "Close" : "Edit words"}
            </Button>
          ) : null}
        </div>
      </div>
      {open && editable ? (
        <div className="mt-4 space-y-3">
          <p className="text-xs text-muted-foreground">
            Leave a field empty to keep the words the code writes. Placeholders: {item.placeholders.filter((name) => name !== "count").map((name) => `{${name}}`).join(" ")}
            {" "}({"{message}"} is the email&apos;s own text).
            {required.length ? ` ${required.map((name) => `{${name}}`).join(" ")} is always in the email: if the text leaves it out, it is added at the end.` : ""}
          </p>
          <div className="space-y-1">
            <label className="text-sm font-medium">Subject</label>
            <Input value={value.subject || ""} maxLength={200} onChange={(event) => onChange({ ...value, subject: event.target.value })} placeholder="As the code writes it" />
          </div>
          <div className="space-y-1">
            <label className="text-sm font-medium">Text</label>
            <Textarea rows={5} value={value.text || ""} maxLength={5000} onChange={(event) => onChange({ ...value, text: event.target.value })} placeholder={"Hi {name},\n\n{message}\n\nTeam Catalance"} />
          </div>
          {item.groupable ? (
            <div className="space-y-2 rounded-lg bg-muted/40 p-3">
              <div className="flex items-center gap-3">
                <Switch checked={value.group !== false} onCheckedChange={(checked) => onChange({ ...value, group: checked })} aria-label="Merge repeats" />
                <span className="text-sm">Merge repeats to the same person (and project) into one email</span>
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium">Subject of the merged email</label>
                <Input value={value.groupSubject || ""} maxLength={200} onChange={(event) => onChange({ ...value, groupSubject: event.target.value })} placeholder={item.groupSubject || "{count} updates: {subject}"} />
                <p className="text-xs text-muted-foreground">Placeholders: {"{count} {project} {subject} {name}"}</p>
              </div>
            </div>
          ) : null}
          <Button type="button" variant="outline" size="sm" disabled={testing} onClick={() => onTest(item.key, value)}>
            {testing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
            Send a test to me
          </Button>
        </div>
      ) : null}
    </div>
  );
};

const AdminEmails = () => {
  const { authFetch } = useAuth();
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingKey, setTestingKey] = useState(null);
  const [note, setNote] = useState("");
  const [search, setSearch] = useState("");
  // round 8 (P3): "settings" (every automatic email) or "health" (sent and failed)
  const [tab, setTab] = useState(() => (new URLSearchParams(window.location.search).get("tab") === "health" ? "health" : "settings"));

  const apply = useCallback((next) => {
    setData(next);
    setDraft(draftFrom(next));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      apply(await requestJson(authFetch, "/admin/emails"));
    } catch (error) {
      toast.error(error.message);
    } finally {
      setLoading(false);
    }
  }, [apply, authFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const groups = useMemo(() => {
    const term = search.trim().toLowerCase();
    const items = (data?.emails || []).filter((item) => !term || `${item.label} ${item.description} ${item.key}`.toLowerCase().includes(term));
    return AUDIENCE_ORDER.map((audience) => ({ audience, items: items.filter((item) => item.audience === audience) })).filter((group) => group.items.length);
  }, [data, search]);

  const save = async () => {
    if (!draft) return;
    const minutes = Number(draft.groupWindowMinutes);
    if (!Number.isFinite(minutes) || minutes < 0 || minutes > 120) {
      toast.error("The merge window must be between 0 and 120 minutes.");
      return;
    }
    setSaving(true);
    try {
      apply(await requestJson(authFetch, "/admin/emails", { method: "PUT", body: JSON.stringify({ groupWindowMinutes: minutes, emails: draft.emails, note: note || undefined }) }));
      setNote("");
      toast.success("Email settings saved.");
    } catch (error) {
      toast.error(error.message);
    } finally {
      setSaving(false);
    }
  };

  const restore = async (versionId) => {
    setSaving(true);
    try {
      apply(await requestJson(authFetch, "/admin/emails/restore", { method: "POST", body: JSON.stringify({ versionId }) }));
      toast.success("The saved copy is back.");
    } catch (error) {
      toast.error(error.message);
    } finally {
      setSaving(false);
    }
  };

  const sendTest = async (key, value) => {
    setTestingKey(key);
    try {
      const result = await requestJson(authFetch, `/admin/emails/${encodeURIComponent(key)}/test`, { method: "POST", body: JSON.stringify({ subject: value?.subject || "", text: value?.text || "" }) });
      toast.success(`Test sent to ${result?.sentTo || "your email"}.`);
    } catch (error) {
      toast.error(error.message);
    } finally {
      setTestingKey(null);
    }
  };

  return (
    <AdminLayout>
      <div className="relative flex flex-col gap-6 p-6">
        <AdminTopBar label="Emails" />
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Emails</h1>
          <p className="mt-2 text-muted-foreground">Every automatic email: switch it on or off, change its words, and merge repeats into one email. No email carries emojis.</p>
        </div>

        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="w-fit">
            <TabsTrigger value="settings">Emails and words</TabsTrigger>
            <TabsTrigger value="health">Sent and failed</TabsTrigger>
          </TabsList>
          <TabsContent value="health" className="mt-6">
            {tab === "health" ? <EmailHealthPanel authFetch={authFetch} /> : null}
          </TabsContent>
          <TabsContent value="settings" className="mt-6 flex flex-col gap-6">
        {loading && !data ? (
          <div className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading emails...
          </div>
        ) : (
          <>
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Mail className="h-5 w-5" /> Merge repeated emails
                </CardTitle>
                <CardDescription>
                  The same email to the same person (and the same project or chat) within this many minutes goes as one email, for example &quot;3 new quotes received for ...&quot;. The first one goes at once. 0 = never merge.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap items-end gap-3">
                  <div className="space-y-1">
                    <label className="text-sm font-medium">Window (minutes)</label>
                    <Input className="w-32" type="number" min={0} max={120} value={draft?.groupWindowMinutes ?? ""} onChange={(event) => setDraft((current) => ({ ...current, groupWindowMinutes: event.target.value }))} />
                  </div>
                  <div className="min-w-[220px] flex-1 space-y-1">
                    <label className="text-sm font-medium">Note for History (optional)</label>
                    <Input value={note} maxLength={160} onChange={(event) => setNote(event.target.value)} placeholder="What changed" />
                  </div>
                  <Button type="button" onClick={save} disabled={saving}>
                    {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                    Save all
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Last saved: {formatDateTime(data?.updatedAt)}. Waiting to be merged now: {(data?.pending || []).reduce((total, entry) => total + entry.count, 0)}.
                </p>
                <SettingHistory history={data?.history || []} onRestore={restore} busy={saving} />
              </CardContent>
            </Card>

            <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find an email" className="max-w-sm" />

            {groups.map((group) => (
              <Card key={group.audience}>
                <CardHeader>
                  <CardTitle className="text-lg">{AUDIENCE_LABELS[group.audience] || group.audience}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {group.items.map((item) => (
                    <EmailRow
                      key={item.key}
                      item={item}
                      draft={draft?.emails?.[item.key]}
                      testing={testingKey === item.key}
                      onTest={sendTest}
                      onChange={(value) => setDraft((current) => ({ ...current, emails: { ...current.emails, [item.key]: value } }))}
                    />
                  ))}
                </CardContent>
              </Card>
            ))}
            <p className="text-sm text-muted-foreground">Changes apply after &quot;Save all&quot;.</p>
          </>
        )}
          </TabsContent>
        </Tabs>
      </div>
    </AdminLayout>
  );
};

export default AdminEmails;
