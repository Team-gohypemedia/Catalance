// Admin → Website content (round 4, E1): the homepage hero title and sub line, the "projects delivered"
// badge (the real count, off by default), the client testimonials and the website chat style (Cata's
// max questions before the proposal and reply length). Save keeps a copy of the old value in History;
// Restore puts one back. API: GET/PUT /admin/site-content, POST /admin/site-content/restore
// (backend/src/routes/site-content.routes.js). The homepage reads GET /site-content.
// Round 8 (W1): tabs for the contact and business details, the legal pages and the page switches
// (Marketplace, Campus), each with its own Save, History and Restore (./website-content/).

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import ArrowDown from "lucide-react/dist/esm/icons/arrow-down";
import ArrowUp from "lucide-react/dist/esm/icons/arrow-up";
import Globe from "lucide-react/dist/esm/icons/globe";
import History from "lucide-react/dist/esm/icons/history";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import MessageSquare from "lucide-react/dist/esm/icons/message-square";
import Plus from "lucide-react/dist/esm/icons/plus";
import Quote from "lucide-react/dist/esm/icons/quote";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw";
import Save from "lucide-react/dist/esm/icons/save";
import Trash2 from "lucide-react/dist/esm/icons/trash-2";
import Trophy from "lucide-react/dist/esm/icons/trophy";

import AdminLayout from "./AdminLayout";
import { AdminTopBar } from "./AdminTopBar";
import { useAuth } from "@/shared/context/AuthContext";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
// round 8 (W1): contact and business details, legal pages and page switches, each with Save, History, Restore.
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import BusinessDetailsCard from "./website-content/BusinessDetailsCard";
import LegalPagesEditor from "./website-content/LegalPagesEditor";
import SiteSwitchesCard from "./website-content/SiteSwitchesCard";

const API = "/admin/site-content";
const NO_RATING = "none";

const formatDateTime = (value) => {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

const emptyTestimonial = () => ({ id: "", name: "", role: "", text: "", photoUrl: "", rating: null, visible: true });

// The form keeps numbers as text while typing; this is what gets sent.
const toPayload = (draft) => ({
  heroTitle: draft.heroTitle,
  heroSubtitle: draft.heroSubtitle,
  showProjectsDelivered: Boolean(draft.showProjectsDelivered),
  testimonials: draft.testimonials.map((entry) => ({
    ...(entry.id ? { id: entry.id } : {}),
    name: entry.name,
    role: entry.role,
    text: entry.text,
    photoUrl: entry.photoUrl,
    rating: entry.rating === null || entry.rating === "" ? null : Number(entry.rating),
    visible: entry.visible !== false,
  })),
  chat: {
    maxQuestions: String(draft.chat.maxQuestions ?? "").trim() === "" ? null : Number(draft.chat.maxQuestions),
    replyLines: Number(draft.chat.replyLines),
  },
});

const toDraft = (value) => ({
  heroTitle: value?.heroTitle || "",
  heroSubtitle: value?.heroSubtitle || "",
  showProjectsDelivered: Boolean(value?.showProjectsDelivered),
  testimonials: Array.isArray(value?.testimonials) ? value.testimonials.map((entry) => ({ ...emptyTestimonial(), ...entry, photoUrl: entry.photoUrl || "" })) : [],
  chat: {
    maxQuestions: value?.chat?.maxQuestions === null || value?.chat?.maxQuestions === undefined ? "" : String(value.chat.maxQuestions),
    replyLines: String(value?.chat?.replyLines ?? 2),
  },
});

const FieldLabel = ({ htmlFor, children }) => (
  <Label htmlFor={htmlFor} className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
    {children}
  </Label>
);

const AdminWebsiteContent = () => {
  const { authFetch } = useAuth();
  const [state, setState] = useState(null);
  const [draft, setDraft] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [confirm, setConfirm] = useState(null); // { title, description, actionLabel, onConfirm }

  const apply = useCallback((data) => {
    if (!data) return;
    setState(data);
    setDraft(toDraft(data.value));
    setErrors([]);
  }, []);

  const request = useCallback(
    async (path, options = {}) => {
      const response = await authFetch(path, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
      const json = await response.json().catch(() => null);
      if (!response.ok) {
        const error = new Error(json?.message || "Could not load or save the website content.");
        error.errors = Array.isArray(json?.errors) ? json.errors : [];
        throw error;
      }
      return json?.data || null;
    },
    [authFetch],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      apply(await request(API));
    } catch (error) {
      toast.error(error?.message || "Could not load the website content.");
    } finally {
      setLoading(false);
    }
  }, [apply, request]);

  useEffect(() => {
    void load();
  }, [load]);

  const savedPayload = useMemo(() => (state ? JSON.stringify(toPayload(toDraft(state.value))) : ""), [state]);
  const isChanged = Boolean(draft && state && JSON.stringify(toPayload(draft)) !== savedPayload);
  const errorFor = (field) => errors.find((entry) => entry.field === field)?.message || "";
  const limits = state?.limits || {};

  const update = (patch) => setDraft((current) => ({ ...current, ...patch }));
  const updateChat = (patch) => setDraft((current) => ({ ...current, chat: { ...current.chat, ...patch } }));
  const updateTestimonial = (index, patch) =>
    setDraft((current) => ({ ...current, testimonials: current.testimonials.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)) }));
  const moveTestimonial = (index, step) =>
    setDraft((current) => {
      const list = [...current.testimonials];
      const target = index + step;
      if (target < 0 || target >= list.length) return current;
      [list[index], list[target]] = [list[target], list[index]];
      return { ...current, testimonials: list };
    });
  const removeTestimonial = (index) => setDraft((current) => ({ ...current, testimonials: current.testimonials.filter((_, at) => at !== index) }));
  const addTestimonial = () => setDraft((current) => ({ ...current, testimonials: [...current.testimonials, emptyTestimonial()] }));

  const runConfirm = async () => {
    if (!confirm?.onConfirm) return;
    setSaving(true);
    try {
      await confirm.onConfirm();
      setConfirm(null);
    } catch (error) {
      setErrors(error?.errors || []);
      toast.error(error?.message || "Could not save the website content.");
      setConfirm(null);
    } finally {
      setSaving(false);
    }
  };

  const askSave = () => {
    setConfirm({
      title: "Save the website content?",
      description: "The homepage and the website chat use the new content within a minute or two. The current content is kept in History, so this can be undone.",
      actionLabel: "Save",
      onConfirm: async () => {
        apply(await request(API, { method: "PUT", body: JSON.stringify({ value: toPayload(draft), note }) }));
        setNote("");
        toast.success("Website content saved");
      },
    });
  };

  const askRestore = (version) => {
    setConfirm({
      title: "Restore this copy?",
      description: `The website content goes back to the copy kept on ${formatDateTime(version.createdAt)}. The current content is kept in History first.`,
      actionLabel: "Restore",
      onConfirm: async () => {
        apply(await request(`${API}/restore`, { method: "POST", body: JSON.stringify({ versionId: version.id }) }));
        toast.success("Website content restored");
      },
    });
  };

  const history = Array.isArray(state?.history) ? state.history : [];
  const visibleCount = draft ? draft.testimonials.filter((entry) => entry.visible !== false).length : 0;

  return (
    <AdminLayout>
      <div className="relative flex flex-col gap-6 p-6">
        <AdminTopBar label="Website content" />

        <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
          <div>
            <h1 className="flex items-center gap-2 text-3xl font-bold tracking-tight">
              <Globe className="size-7 text-primary" />
              Website content
            </h1>
            <p className="mt-2 max-w-3xl text-muted-foreground">
              The homepage hero, the projects-delivered badge, client testimonials, how Cata (the website chat) talks, the contact and business details, the legal pages and which pages are public. Every save keeps a copy in History.
            </p>
          </div>
          {state ? (
            <Badge variant="outline" className="self-start rounded-full px-3 py-1 text-xs md:self-end">
              {state.isDefault ? "Using the defaults" : `Last saved ${formatDateTime(state.updatedAt)}`}
            </Badge>
          ) : null}
        </div>

        <Tabs defaultValue="homepage" className="gap-6">{/* round 8 (W1) */}
          <TabsList className="h-auto w-full justify-start gap-1 overflow-x-auto rounded-2xl p-1 lg:w-fit" aria-label="Website content sections">
            <TabsTrigger value="homepage" className="flex-none rounded-xl px-3 py-2">Homepage and chat</TabsTrigger>
            <TabsTrigger value="contact" className="flex-none rounded-xl px-3 py-2">Contact and business</TabsTrigger>
            <TabsTrigger value="legal" className="flex-none rounded-xl px-3 py-2">Legal pages</TabsTrigger>
            <TabsTrigger value="pages" className="flex-none rounded-xl px-3 py-2">Pages on or off</TabsTrigger>
          </TabsList>

          <TabsContent value="homepage" className="flex flex-col gap-6">
        {loading && !draft ? (
          <div className="flex justify-center py-16">
            <Loader2 className="size-7 animate-spin text-primary" />
          </div>
        ) : !draft ? (
          <Card className="rounded-[24px]">
            <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
              <p className="text-sm text-muted-foreground">The website content could not be loaded.</p>
              <Button variant="outline" onClick={() => void load()}>
                Try again
              </Button>
            </CardContent>
          </Card>
        ) : (
          <>
            <Card className="rounded-[24px] border-border shadow-sm">
              <CardHeader className="pb-3">
                <CardTitle className="text-xl font-bold">Homepage hero</CardTitle>
                <p className="text-xs text-muted-foreground">The big line at the top of the homepage and the line under it.</p>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <FieldLabel htmlFor="site-hero-title">Hero title</FieldLabel>
                  <Textarea
                    id="site-hero-title"
                    rows={2}
                    maxLength={limits.heroTitle || 160}
                    value={draft.heroTitle}
                    onChange={(event) => update({ heroTitle: event.target.value })}
                    className="resize-y rounded-xl"
                  />
                  <p className="text-xs text-muted-foreground">
                    {errorFor("heroTitle") || "The first sentence shows in plain text, the rest in the accent colour."} ({draft.heroTitle.length}/{limits.heroTitle || 160})
                  </p>
                </div>
                <div className="space-y-1.5">
                  <FieldLabel htmlFor="site-hero-subtitle">Sub line</FieldLabel>
                  <Input
                    id="site-hero-subtitle"
                    maxLength={limits.heroSubtitle || 240}
                    value={draft.heroSubtitle}
                    onChange={(event) => update({ heroSubtitle: event.target.value })}
                    className="h-10 rounded-xl"
                  />
                  {errorFor("heroSubtitle") ? <p className="text-xs text-destructive">{errorFor("heroSubtitle")}</p> : null}
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="rounded-lg px-2 text-xs"
                  onClick={() => update({ heroTitle: state.defaults.heroTitle, heroSubtitle: state.defaults.heroSubtitle })}
                >
                  <RotateCcw className="mr-1 size-3.5" />
                  Use the agreed default texts
                </Button>
              </CardContent>
            </Card>

            <Card className="rounded-[24px] border-border shadow-sm">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-xl font-bold">
                  <Trophy className="size-5 text-primary" />
                  Projects delivered badge
                </CardTitle>
                <p className="text-xs text-muted-foreground">
                  The small badge above the hero title. It shows only the real number: completed projects, leaving out test accounts, internal and deleted projects.
                </p>
              </CardHeader>
              <CardContent className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div className="flex items-center gap-3">
                  <Switch
                    id="site-show-delivered"
                    checked={draft.showProjectsDelivered}
                    onCheckedChange={(checked) => update({ showProjectsDelivered: Boolean(checked) })}
                  />
                  <Label htmlFor="site-show-delivered" className="text-sm font-medium">
                    Show the badge on the homepage
                  </Label>
                </div>
                <p className="text-sm text-muted-foreground">
                  Real count now:{" "}
                  <span className="font-semibold text-foreground">{Number.isInteger(state.deliveredCount) ? state.deliveredCount : "not available"}</span>
                  {state.deliveredCount === 0 ? " (the badge stays hidden until the first project is completed)" : ""}
                </p>
              </CardContent>
            </Card>

            <Card className="rounded-[24px] border-border shadow-sm">
              <CardHeader className="pb-3">
                <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-xl font-bold">
                      <Quote className="size-5 text-primary" />
                      Testimonials
                    </CardTitle>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Real client reviews only. The homepage shows the visible ones in this order; with none visible, the testimonials section is hidden.
                    </p>
                  </div>
                  <Badge variant="outline" className="self-start rounded-full px-3 py-1 text-xs">
                    {visibleCount} visible of {draft.testimonials.length}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {errorFor("testimonials") ? <p className="text-xs text-destructive">{errorFor("testimonials")}</p> : null}
                {draft.testimonials.length === 0 ? (
                  <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                    No testimonials yet. Add a real client review to show the section on the homepage.
                  </p>
                ) : null}
                {draft.testimonials.map((entry, index) => {
                  const fieldError = (name) => errorFor(`testimonials.${index}.${name}`);
                  return (
                    <div key={entry.id || `new-${index}`} className="space-y-3 rounded-2xl border border-border bg-muted/10 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-foreground">Testimonial {index + 1}</p>
                        <div className="flex items-center gap-1">
                          <div className="mr-2 flex items-center gap-2">
                            <Switch
                              id={`site-t-visible-${index}`}
                              checked={entry.visible !== false}
                              onCheckedChange={(checked) => updateTestimonial(index, { visible: Boolean(checked) })}
                            />
                            <Label htmlFor={`site-t-visible-${index}`} className="text-xs">
                              Visible
                            </Label>
                          </div>
                          <Button variant="ghost" size="icon" className="size-8" aria-label="Move up" disabled={index === 0} onClick={() => moveTestimonial(index, -1)}>
                            <ArrowUp className="size-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-8"
                            aria-label="Move down"
                            disabled={index === draft.testimonials.length - 1}
                            onClick={() => moveTestimonial(index, 1)}
                          >
                            <ArrowDown className="size-4" />
                          </Button>
                          <Button variant="ghost" size="icon" className="size-8 text-destructive" aria-label="Delete testimonial" onClick={() => removeTestimonial(index)}>
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                      </div>
                      <div className="grid gap-3 md:grid-cols-2">
                        <div className="space-y-1.5">
                          <FieldLabel htmlFor={`site-t-name-${index}`}>Client name</FieldLabel>
                          <Input
                            id={`site-t-name-${index}`}
                            maxLength={limits.name || 80}
                            value={entry.name}
                            onChange={(event) => updateTestimonial(index, { name: event.target.value })}
                            className="h-10 rounded-xl"
                          />
                          {fieldError("name") ? <p className="text-xs text-destructive">{fieldError("name")}</p> : null}
                        </div>
                        <div className="space-y-1.5">
                          <FieldLabel htmlFor={`site-t-role-${index}`}>Role / company</FieldLabel>
                          <Input
                            id={`site-t-role-${index}`}
                            maxLength={limits.role || 120}
                            placeholder="e.g. Owner, Example Bakery"
                            value={entry.role}
                            onChange={(event) => updateTestimonial(index, { role: event.target.value })}
                            className="h-10 rounded-xl"
                          />
                          {fieldError("role") ? <p className="text-xs text-destructive">{fieldError("role")}</p> : null}
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <FieldLabel htmlFor={`site-t-text-${index}`}>What the client said</FieldLabel>
                        <Textarea
                          id={`site-t-text-${index}`}
                          rows={3}
                          maxLength={limits.text || 600}
                          value={entry.text}
                          onChange={(event) => updateTestimonial(index, { text: event.target.value })}
                          className="resize-y rounded-xl"
                        />
                        {fieldError("text") ? <p className="text-xs text-destructive">{fieldError("text")}</p> : null}
                      </div>
                      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_180px]">
                        <div className="space-y-1.5">
                          <FieldLabel htmlFor={`site-t-photo-${index}`}>Photo link (optional)</FieldLabel>
                          <Input
                            id={`site-t-photo-${index}`}
                            maxLength={limits.photoUrl || 500}
                            placeholder="https://..."
                            value={entry.photoUrl}
                            onChange={(event) => updateTestimonial(index, { photoUrl: event.target.value })}
                            className="h-10 rounded-xl"
                          />
                          <p className={fieldError("photoUrl") ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                            {fieldError("photoUrl") || "Without a photo the client's initials are shown."}
                          </p>
                        </div>
                        <div className="space-y-1.5">
                          <FieldLabel htmlFor={`site-t-rating-${index}`}>Rating (optional)</FieldLabel>
                          <Select
                            value={entry.rating === null || entry.rating === "" ? NO_RATING : String(entry.rating)}
                            onValueChange={(value) => updateTestimonial(index, { rating: value === NO_RATING ? null : Number(value) })}
                          >
                            <SelectTrigger id={`site-t-rating-${index}`} className="h-10 rounded-xl">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value={NO_RATING}>No rating</SelectItem>
                              {[5, 4, 3, 2, 1].map((value) => (
                                <SelectItem key={value} value={String(value)}>
                                  {value} out of 5
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {fieldError("rating") ? <p className="text-xs text-destructive">{fieldError("rating")}</p> : null}
                        </div>
                      </div>
                    </div>
                  );
                })}
                <Button
                  variant="outline"
                  className="rounded-xl"
                  disabled={draft.testimonials.length >= (limits.testimonials || 30)}
                  onClick={addTestimonial}
                >
                  <Plus className="mr-2 size-4" />
                  Add testimonial
                </Button>
              </CardContent>
            </Card>

            <Card className="rounded-[24px] border-border shadow-sm">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-xl font-bold">
                  <MessageSquare className="size-5 text-primary" />
                  Website chat (Cata)
                </CardTitle>
                <p className="text-xs text-muted-foreground">
                  How the chat on the website talks to a new client. Cata reads the requirement first and asks the brand name only when it is missing.
                </p>
              </CardHeader>
              <CardContent className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <FieldLabel htmlFor="site-chat-max-questions">Max questions before the proposal</FieldLabel>
                  <Input
                    id="site-chat-max-questions"
                    type="number"
                    min={limits.maxQuestions?.min || 1}
                    max={limits.maxQuestions?.max || 10}
                    step={1}
                    placeholder="No limit"
                    value={draft.chat.maxQuestions}
                    onChange={(event) => updateChat({ maxQuestions: event.target.value })}
                    className="h-10 rounded-xl"
                  />
                  <p className={errorFor("chat.maxQuestions") ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                    {errorFor("chat.maxQuestions") || `After this many answers Cata writes the proposal. Default ${state.defaults.chat.maxQuestions}; empty = no limit. New chats only.`}
                  </p>
                </div>
                <div className="space-y-1.5">
                  <FieldLabel htmlFor="site-chat-reply-lines">Reply length (short lines)</FieldLabel>
                  <Input
                    id="site-chat-reply-lines"
                    type="number"
                    min={limits.replyLines?.min || 1}
                    max={limits.replyLines?.max || 6}
                    step={1}
                    value={draft.chat.replyLines}
                    onChange={(event) => updateChat({ replyLines: event.target.value })}
                    className="h-10 rounded-xl"
                  />
                  <p className={errorFor("chat.replyLines") ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                    {errorFor("chat.replyLines") || `Each chat reply stays within this many short lines. Default ${state.defaults.chat.replyLines}.`}
                  </p>
                </div>
              </CardContent>
            </Card>

            <Card className="sticky bottom-4 z-10 rounded-[24px] border-border shadow-lg">
              <CardContent className="flex flex-col gap-3 py-4 md:flex-row md:items-end">
                <div className="flex-1 space-y-1.5">
                  <FieldLabel htmlFor="site-note">Why (optional)</FieldLabel>
                  <Input
                    id="site-note"
                    maxLength={160}
                    placeholder="e.g. Added two client reviews"
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    className="h-10 rounded-xl"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" className="h-10 rounded-xl" disabled={!isChanged || saving} onClick={() => apply(state)}>
                    Discard changes
                  </Button>
                  <Button variant="outline" className="h-10 rounded-xl" onClick={() => setHistoryOpen((open) => !open)}>
                    <History className="mr-2 size-4" />
                    History
                  </Button>
                  <Button className="h-10 rounded-xl" disabled={!isChanged || saving} onClick={askSave}>
                    <Save className="mr-2 size-4" />
                    Save
                  </Button>
                </div>
              </CardContent>
              {historyOpen ? (
                <CardContent className="pt-0">
                  <div className="space-y-2 rounded-2xl border border-border bg-muted/20 p-4">
                    <p className="text-sm font-semibold text-foreground">Earlier copies</p>
                    <p className="text-xs text-muted-foreground">A copy of the content is kept before every save and restore (newest first).</p>
                    {history.length === 0 ? (
                      <p className="text-sm text-muted-foreground">No copies yet. The first one is kept the next time you save.</p>
                    ) : (
                      <ul className="max-h-72 divide-y divide-border/60 overflow-y-auto">
                        {history.map((version) => (
                          <li key={version.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                            <div>
                              <p className="font-semibold text-foreground">{formatDateTime(version.createdAt)}</p>
                              <p className="text-xs text-muted-foreground">
                                {version.createdByName ? `By ${version.createdByName}` : "Kept automatically"}
                                {version.note ? `: ${version.note}` : ""}
                              </p>
                            </div>
                            <Button variant="outline" size="sm" className="rounded-lg" disabled={saving} onClick={() => askRestore(version)}>
                              <RotateCcw className="mr-1 size-4" />
                              Restore
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </CardContent>
              ) : null}
            </Card>
          </>
        )}
          </TabsContent>

          <TabsContent value="contact">
            <BusinessDetailsCard />
          </TabsContent>
          <TabsContent value="legal">
            <LegalPagesEditor />
          </TabsContent>
          <TabsContent value="pages">
            <SiteSwitchesCard />
          </TabsContent>
        </Tabs>
      </div>

      <AlertDialog open={Boolean(confirm)} onOpenChange={(open) => (!open && !saving ? setConfirm(null) : null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirm?.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={saving}
              onClick={(event) => {
                event.preventDefault();
                void runConfirm();
              }}
            >
              {saving ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
              {confirm?.actionLabel || "Confirm"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdminLayout>
  );
};

export default AdminWebsiteContent;
