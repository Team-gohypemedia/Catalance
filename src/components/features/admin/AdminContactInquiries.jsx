// Admin → Contact Inquiries (round 4, E2): messages from the public contact page with a status
// (New / Replied / Closed) and filters, a reply by email or WhatsApp from this screen (the reply is
// logged and sets the status), Close / Reopen, and the settings (who gets the alert email for each new
// inquiry, the team alert, the reply-to address, newsletter alerts) with Save / History / Restore.
// WhatsApp replies only work when the person wrote to our WhatsApp in the last 24 hours; otherwise a
// WhatsApp template is needed and the screen says so.
// API: GET /admin/contact-inquiries, PATCH /admin/contact-inquiries/:id/status,
// POST /admin/contact-inquiries/:id/reply, GET/PUT /admin/contact-inquiries/settings (+ /restore).

import React, { useCallback, useEffect, useState } from "react";
import Mail from "lucide-react/dist/esm/icons/mail";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import MessageCircle from "lucide-react/dist/esm/icons/message-circle";
import RefreshCcw from "lucide-react/dist/esm/icons/refresh-ccw";
import Save from "lucide-react/dist/esm/icons/save";
import { toast } from "sonner";

import AdminLayout from "./AdminLayout";
import { AdminTopBar } from "./AdminTopBar";
import { useAuth } from "@/shared/context/AuthContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { SettingHistory } from "./admin-ops/admin-ops-shared";
import { formatDateTime, requestJson } from "./admin-ops/admin-ops-api";

const STATUS_FILTERS = [
  { value: "ALL", label: "All" },
  { value: "NEW", label: "New" },
  { value: "REPLIED", label: "Replied" },
  { value: "CLOSED", label: "Closed" },
];

const STATUS_STYLE = {
  NEW: "bg-sky-500/10 text-sky-600 border-sky-500/30",
  REPLIED: "bg-emerald-500/10 text-emerald-600 border-emerald-500/30",
  CLOSED: "bg-muted text-muted-foreground",
};

const ReplyDialog = ({ inquiry, onClose, onDone }) => {
  const { authFetch } = useAuth();
  const [channel, setChannel] = useState("email");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [close, setClose] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    setChannel("email");
    setSubject(inquiry?.subject ? `Re: ${inquiry.subject}` : "");
    setMessage("");
    setClose(false);
    setProblem("");
  }, [inquiry]);

  const send = async () => {
    setSending(true);
    setProblem("");
    try {
      const result = await requestJson(authFetch, `/admin/contact-inquiries/${inquiry.id}/reply`, {
        method: "POST",
        body: JSON.stringify({ channel, subject: channel === "email" ? subject : undefined, message, close }),
      });
      toast.success(channel === "email" ? "Reply emailed." : "Reply sent on WhatsApp.");
      onDone(result?.inquiry || null);
    } catch (error) {
      if (error.code === "template_needed") {
        setProblem("This person has not written to our WhatsApp in the last 24 hours, so a free-text WhatsApp cannot be sent. A WhatsApp template is needed: reply by email instead.");
      } else {
        setProblem(error.message);
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={Boolean(inquiry)} onOpenChange={(open) => (!open ? onClose() : null)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Reply to {inquiry?.name || "this inquiry"}</DialogTitle>
          <DialogDescription>The reply is saved on the inquiry and its status becomes Replied.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="flex gap-2">
            <Button type="button" size="sm" variant={channel === "email" ? "default" : "outline"} onClick={() => setChannel("email")}>
              <Mail className="mr-2 h-4 w-4" /> Email
            </Button>
            <Button type="button" size="sm" variant={channel === "whatsapp" ? "default" : "outline"} onClick={() => setChannel("whatsapp")} disabled={!inquiry?.phone}>
              <MessageCircle className="mr-2 h-4 w-4" /> WhatsApp
            </Button>
          </div>
          {channel === "email" ? (
            <div className="space-y-1">
              <label className="text-sm font-medium">Subject</label>
              <Input value={subject} maxLength={200} onChange={(event) => setSubject(event.target.value)} />
            </div>
          ) : null}
          <div className="space-y-1">
            <label className="text-sm font-medium">Message</label>
            <Textarea rows={6} value={message} maxLength={4000} onChange={(event) => setMessage(event.target.value)} placeholder="Write the reply. A greeting and the Catalance sign-off are added for email." />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={close} onCheckedChange={(checked) => setClose(checked === true)} />
            Close the inquiry after this reply
          </label>
          {problem ? <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">{problem}</p> : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={send} disabled={sending || !message.trim()}>
            {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Send reply
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

const ContactSettingsCard = () => {
  const { authFetch } = useAuth();
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const apply = useCallback((next) => {
    setData(next);
    const settings = next?.settings || {};
    setDraft({
      alertEmails: (settings.alertEmails || []).join(", "),
      teamAlert: settings.teamAlert !== false,
      replyTo: settings.replyTo || "",
      newsletterAlerts: settings.newsletterAlerts !== false,
    });
  }, []);

  useEffect(() => {
    requestJson(authFetch, "/admin/contact-inquiries/settings")
      .then(apply)
      .catch((error) => toast.error(error.message));
  }, [apply, authFetch]);

  const save = async () => {
    setBusy(true);
    try {
      const body = {
        alertEmails: draft.alertEmails.split(/[\s,;]+/).filter(Boolean),
        teamAlert: draft.teamAlert,
        replyTo: draft.replyTo.trim() || null,
        newsletterAlerts: draft.newsletterAlerts,
        note: note || undefined,
      };
      apply(await requestJson(authFetch, "/admin/contact-inquiries/settings", { method: "PUT", body: JSON.stringify(body) }));
      setNote("");
      toast.success("Contact settings saved.");
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };

  const restore = async (versionId) => {
    setBusy(true);
    try {
      apply(await requestJson(authFetch, "/admin/contact-inquiries/settings/restore", { method: "POST", body: JSON.stringify({ versionId }) }));
      toast.success("The saved copy is back.");
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };

  if (!draft) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Alerts and replies</CardTitle>
        <CardDescription>Who hears about each new inquiry, and the address replies come back to.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1">
            <label className="text-sm font-medium">Alert emails (one or more)</label>
            <Input value={draft.alertEmails} onChange={(event) => setDraft({ ...draft, alertEmails: event.target.value })} placeholder="name@example.com, ..." />
          </div>
          <div className="space-y-1">
            <label className="text-sm font-medium">Reply-to address (empty = the first alert email)</label>
            <Input value={draft.replyTo} onChange={(event) => setDraft({ ...draft, replyTo: event.target.value })} placeholder="support@example.com" />
          </div>
        </div>
        <div className="flex flex-wrap gap-6">
          <label className="flex items-center gap-3 text-sm">
            <Switch checked={draft.teamAlert} onCheckedChange={(checked) => setDraft({ ...draft, teamAlert: checked })} />
            Team alert for each new inquiry (in-app and WhatsApp to admins)
          </label>
          <label className="flex items-center gap-3 text-sm">
            <Switch checked={draft.newsletterAlerts} onCheckedChange={(checked) => setDraft({ ...draft, newsletterAlerts: checked })} />
            Email the alert inboxes on newsletter sign-ups
          </label>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[220px] flex-1 space-y-1">
            <label className="text-sm font-medium">Note for History (optional)</label>
            <Input value={note} maxLength={160} onChange={(event) => setNote(event.target.value)} />
          </div>
          <Button type="button" onClick={save} disabled={busy}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Last saved: {formatDateTime(data?.updatedAt)}</p>
        <SettingHistory history={data?.history || []} onRestore={restore} busy={busy} />
      </CardContent>
    </Card>
  );
};

const AdminContactInquiries = () => {
  const { authFetch } = useAuth();
  const [inquiries, setInquiries] = useState([]);
  const [counts, setCounts] = useState(null);
  const [statusAvailable, setStatusAvailable] = useState(true);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState("ALL");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [replying, setReplying] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const loadInquiries = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: "200" });
      if (status !== "ALL") params.set("status", status);
      if (query) params.set("search", query);
      const data = await requestJson(authFetch, `/admin/contact-inquiries?${params.toString()}`);
      setInquiries(Array.isArray(data?.inquiries) ? data.inquiries : []);
      setCounts(data?.counts || null);
      setStatusAvailable(data?.statusAvailable !== false);
    } catch (error) {
      console.error("Failed to load contact inquiries:", error);
      toast.error("Failed to load contact inquiries");
    } finally {
      setLoading(false);
    }
  }, [authFetch, status, query]);

  useEffect(() => {
    loadInquiries();
  }, [loadInquiries]);

  const setInquiryStatus = async (inquiry, next) => {
    setBusyId(inquiry.id);
    try {
      await requestJson(authFetch, `/admin/contact-inquiries/${inquiry.id}/status`, { method: "PATCH", body: JSON.stringify({ status: next }) });
      toast.success(next === "CLOSED" ? "Inquiry closed." : "Inquiry reopened.");
      await loadInquiries();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <AdminLayout>
      <div className="relative flex flex-col gap-6 p-6">
        <AdminTopBar label="Contact Inquiries" />

        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Contact Inquiries</h1>
            <p className="mt-2 text-muted-foreground">Messages submitted from the public contact page. Reply from here by email or WhatsApp.</p>
          </div>

          <Card>
            <CardHeader className="space-y-4">
              <div className="flex flex-row items-center justify-between gap-3">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Mail className="h-5 w-5" />
                    Inquiries
                  </CardTitle>
                  <p className="mt-1 text-sm text-muted-foreground">{loading ? "Loading inquiries..." : `${inquiries.length} inquiries shown`}</p>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={loadInquiries} disabled={loading}>
                  <RefreshCcw className="mr-2 h-4 w-4" /> Refresh
                </Button>
              </div>
              {!statusAvailable ? (
                <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">
                  The status column is not in the database yet (the new migration has not been applied). Every inquiry shows as New until then.
                </p>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                {STATUS_FILTERS.map((filter) => (
                  <Button key={filter.value} type="button" size="sm" variant={status === filter.value ? "default" : "outline"} onClick={() => setStatus(filter.value)} disabled={!statusAvailable && filter.value !== "ALL"}>
                    {filter.label}
                    {counts && counts[filter.value] !== undefined ? <span className="ml-1 opacity-70">({counts[filter.value]})</span> : null}
                  </Button>
                ))}
                <form
                  className="ml-auto flex gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    setQuery(search.trim());
                  }}
                >
                  <Input className="w-64" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, email, subject" />
                  <Button type="submit" size="sm" variant="outline">
                    Search
                  </Button>
                </form>
              </div>
            </CardHeader>
            <CardContent>
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>From</TableHead>
                      <TableHead>Subject</TableHead>
                      <TableHead className="min-w-[260px]">Message</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Submitted</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loading ? (
                      <TableRow>
                        <TableCell colSpan={6} className="h-28 text-center text-muted-foreground">
                          <div className="inline-flex items-center gap-2">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Loading contact inquiries...
                          </div>
                        </TableCell>
                      </TableRow>
                    ) : inquiries.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} className="h-28 text-center text-muted-foreground">
                          No contact inquiries found.
                        </TableCell>
                      </TableRow>
                    ) : (
                      inquiries.map((inquiry) => {
                        const rowStatus = inquiry.status || "NEW";
                        return (
                          <TableRow key={inquiry.id}>
                            <TableCell className="align-top">
                              <div className="font-medium">{inquiry.name}</div>
                              <div className="text-xs text-muted-foreground">{inquiry.email}</div>
                              <div className="text-xs text-muted-foreground">{inquiry.phone || "No phone provided"}</div>
                            </TableCell>
                            <TableCell className="max-w-[200px] whitespace-normal break-words align-top">{inquiry.subject}</TableCell>
                            <TableCell className="min-w-[260px] max-w-[420px] whitespace-normal break-words align-top text-muted-foreground">
                              {inquiry.message}
                              {inquiry.replyNote ? <div className="mt-2 border-l-2 pl-2 text-xs">Reply: {inquiry.replyNote}</div> : null}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline" className={STATUS_STYLE[rowStatus] || ""}>
                                {rowStatus === "NEW" ? "New" : rowStatus === "REPLIED" ? "Replied" : "Closed"}
                              </Badge>
                              {inquiry.repliedAt ? <div className="mt-1 text-xs text-muted-foreground">{formatDateTime(inquiry.repliedAt)}</div> : null}
                            </TableCell>
                            <TableCell className="text-right text-sm text-muted-foreground">{formatDateTime(inquiry.createdAt)}</TableCell>
                            <TableCell className="text-right">
                              <div className="flex justify-end gap-2">
                                <Button type="button" size="sm" variant="outline" onClick={() => setReplying(inquiry)} disabled={!statusAvailable}>
                                  Reply
                                </Button>
                                {statusAvailable ? (
                                  rowStatus === "CLOSED" ? (
                                    <Button type="button" size="sm" variant="ghost" disabled={busyId === inquiry.id} onClick={() => setInquiryStatus(inquiry, "NEW")}>
                                      Reopen
                                    </Button>
                                  ) : (
                                    <Button type="button" size="sm" variant="ghost" disabled={busyId === inquiry.id} onClick={() => setInquiryStatus(inquiry, "CLOSED")}>
                                      Close
                                    </Button>
                                  )
                                ) : null}
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          <ContactSettingsCard />
        </div>
      </div>

      <ReplyDialog
        inquiry={replying}
        onClose={() => setReplying(null)}
        onDone={() => {
          setReplying(null);
          void loadInquiries();
        }}
      />
    </AdminLayout>
  );
};

export default AdminContactInquiries;
