import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  BookOpen,
  Bot,
  GraduationCap,
  History,
  ListChecks,
  Loader2,
  MessageCircle,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Sparkles,
  Trash2,
  Undo2,
} from "lucide-react";
import AdminLayout from "./AdminLayout";
import { AdminTopBar } from "./AdminTopBar";
import { useAuth } from "@/shared/context/AuthContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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

// Backend: backend/src/modules/whatsapp-agent/brain/admin-router.js (admin only on the server).
// The bot reads the published version on every AI reply (new agent and old bot), within 30 s.
const TRAINING_API = "/whatsapp-agent/brain/admin";

const EMPTY = Object.freeze({ instructions: "", faqs: [], notes: [] });
const DEFAULT_LIMITS = { instructions: 8000, faqs: 300, question: 500, answer: 3000, notes: 50, noteTitle: 120, noteText: 30000 };

const TEACH_EXAMPLES = [
  "When someone asks about refunds, explain that they get a full refund if no expert accepts within 48 hours.",
  "Reply in Hindi when the customer writes in Hindi.",
  "Be more formal and always end with a question that moves the customer to start a project.",
  "We now offer Shopify store setup starting at ₹15,000.",
];

const tempId = (prefix) => `${prefix}_new_${Math.random().toString(36).slice(2, 10)}`;
const normalize = (content) => ({
  instructions: String(content?.instructions || ""),
  faqs: Array.isArray(content?.faqs) ? content.faqs.map((f) => ({ id: f.id || tempId("faq"), question: f.question || "", answer: f.answer || "" })) : [],
  notes: Array.isArray(content?.notes) ? content.notes.map((n) => ({ id: n.id || tempId("note"), title: n.title || "", text: n.text || "" })) : [],
});
// Rows left completely empty are dropped by the server, so they do not count as changes.
const comparable = (content) =>
  JSON.stringify({
    instructions: content.instructions.trim(),
    faqs: content.faqs.filter((f) => f.question.trim() || f.answer.trim()).map((f) => [f.question.trim(), f.answer.trim()]),
    notes: content.notes.filter((n) => n.title.trim() || n.text.trim()).map((n) => [n.title.trim(), n.text.trim()]),
  });

const formatWhen = (value) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
};

/** WhatsApp *bold* and _italic_ in the test chat. */
function WhatsappText({ text }) {
  const parts = String(text || "").split(/(\*[^*\n]+\*|_[^_\n]+_)/g);
  return (
    <span className="whitespace-pre-wrap break-words">
      {parts.map((part, index) => {
        if (/^\*[^*\n]+\*$/.test(part)) return <strong key={index}>{part.slice(1, -1)}</strong>;
        if (/^_[^_\n]+_$/.test(part)) return <em key={index}>{part.slice(1, -1)}</em>;
        return <span key={index}>{part}</span>;
      })}
    </span>
  );
}

function CharCount({ value, max }) {
  const length = String(value || "").length;
  return <span className={`text-xs ${length > max ? "font-medium text-destructive" : "text-muted-foreground"}`}>{length.toLocaleString()} / {max.toLocaleString()}</span>;
}

function WarningNote({ children }) {
  return (
    <div className="flex gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
      <div className="space-y-1">{children}</div>
    </div>
  );
}

export default function AdminWhatsappBotTraining() {
  const { authFetch } = useAuth();

  const api = useCallback(
    async (path, { method = "GET", body } = {}) => {
      const res = await authFetch(`${TRAINING_API}${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
      let json = null;
      try {
        json = await res.json();
      } catch {
        json = null;
      }
      if (!res.ok) {
        const error = new Error(json?.message || `Request failed (${res.status})`);
        error.status = res.status;
        error.errors = Array.isArray(json?.errors) ? json.errors : [];
        throw error;
      }
      return json?.data;
    },
    [authFetch],
  );

  // ---------------------------------------------------------------- server state
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [available, setAvailable] = useState(true);
  const [unavailableMessage, setUnavailableMessage] = useState("");
  const [aiReady, setAiReady] = useState(true);
  const [limits, setLimits] = useState(DEFAULT_LIMITS);
  const [live, setLive] = useState(null);
  const [draftMeta, setDraftMeta] = useState(null); // { updatedAt } of the saved draft
  const [versions, setVersions] = useState([]);

  // ---------------------------------------------------------------- editor
  const [content, setContent] = useState(() => normalize(EMPTY));
  const [baseline, setBaseline] = useState(() => comparable(normalize(EMPTY)));
  const [errors, setErrors] = useState([]);
  const [tab, setTab] = useState("instructions");
  const [faqSearch, setFaqSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishNote, setPublishNote] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [rollbackTarget, setRollbackTarget] = useState(null);
  const [rollingBack, setRollingBack] = useState(false);

  const dirty = useMemo(() => comparable(content) !== baseline, [content, baseline]);
  const liveMatchesEditor = useMemo(() => Boolean(live) && comparable(normalize(live.content)) === comparable(content), [live, content]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const data = await api("/");
      setAvailable(data?.available !== false);
      setUnavailableMessage(data?.message || "");
      setAiReady(Boolean(data?.ai));
      setLimits({ ...DEFAULT_LIMITS, ...(data?.limits || {}) });
      setLive(data?.live || null);
      setDraftMeta(data?.draft ? { updatedAt: data.draft.updatedAt } : null);
      setVersions(Array.isArray(data?.versions) ? data.versions : []);
      const start = normalize(data?.draft?.content || data?.live?.content || EMPTY);
      setContent(start);
      setBaseline(comparable(start));
      setErrors([]);
    } catch (error) {
      console.error("Failed to load bot training:", error);
      setLoadError(error?.message || "Failed to load the training.");
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const update = (patch) => setContent((current) => ({ ...current, ...patch }));
  const updateFaq = (id, patch) => setContent((current) => ({ ...current, faqs: current.faqs.map((f) => (f.id === id ? { ...f, ...patch } : f)) }));
  const updateNote = (id, patch) => setContent((current) => ({ ...current, notes: current.notes.map((n) => (n.id === id ? { ...n, ...patch } : n)) }));
  const addFaq = (question = "", answer = "") => {
    setContent((current) => ({ ...current, faqs: [{ id: tempId("faq"), question, answer }, ...current.faqs] }));
    setFaqSearch("");
    setTab("faqs");
  };
  const removeFaq = (id) => setContent((current) => ({ ...current, faqs: current.faqs.filter((f) => f.id !== id) }));
  const addNote = () => {
    setContent((current) => ({ ...current, notes: [{ id: tempId("note"), title: "", text: "" }, ...current.notes] }));
    setTab("notes");
  };
  const removeNote = (id) => setContent((current) => ({ ...current, notes: current.notes.filter((n) => n.id !== id) }));

  const showErrors = (error, fallback) => {
    setErrors(error?.errors || []);
    toast.error(error?.message || fallback);
    if (error?.status === 409) toast.message("Reload the page to see the newer draft.");
  };

  const saveDraft = async () => {
    setSaving(true);
    try {
      const data = await api("/draft", { method: "PUT", body: { content, expectedUpdatedAt: draftMeta?.updatedAt || null } });
      const saved = normalize(data?.draft?.content);
      setContent(saved);
      setBaseline(comparable(saved));
      setDraftMeta({ updatedAt: data?.draft?.updatedAt });
      setErrors([]);
      toast.success("Draft saved. Customers still get the live version until you publish.");
    } catch (error) {
      showErrors(error, "Could not save the draft.");
    } finally {
      setSaving(false);
    }
  };

  const publish = async () => {
    setPublishing(true);
    try {
      const data = await api("/publish", { method: "POST", body: { content, note: publishNote.trim() || null } });
      setPublishOpen(false);
      setPublishNote("");
      toast.success(`Version ${data?.live?.version} is live. The bot uses it within 30 seconds.`);
      await load();
    } catch (error) {
      showErrors(error, "Could not publish.");
    } finally {
      setPublishing(false);
    }
  };

  const rollback = async () => {
    if (!rollbackTarget) return;
    setRollingBack(true);
    try {
      const data = await api("/rollback", { method: "POST", body: { version: rollbackTarget.version } });
      toast.success(`Version ${rollbackTarget.version} is live again (as version ${data?.live?.version}).`);
      setRollbackTarget(null);
      await load();
    } catch (error) {
      toast.error(error?.message || "Could not roll back.");
    } finally {
      setRollingBack(false);
    }
  };

  // ---------------------------------------------------------------- AI helper
  const [teachRequest, setTeachRequest] = useState("");
  const [teaching, setTeaching] = useState(false);
  const [teachResult, setTeachResult] = useState(null); // { summary, changes, before }

  const teach = async () => {
    if (!teachRequest.trim()) return;
    setTeaching(true);
    try {
      const data = await api("/teach", { method: "POST", body: { request: teachRequest, content } });
      const before = content;
      setContent(normalize(data?.content));
      setTeachResult({ summary: data?.summary || "", changes: data?.changes || [], before });
      setErrors(data?.errors || []);
      if (data?.changes?.length) {
        setTeachRequest("");
        toast.success("Changes are in the editor. Test them, then save or publish.");
      } else {
        toast.message(data?.summary || "Nothing was changed.");
      }
    } catch (error) {
      toast.error(error?.message || "The AI helper could not make that change.");
    } finally {
      setTeaching(false);
    }
  };

  const undoTeach = () => {
    if (!teachResult?.before) return;
    setContent(teachResult.before);
    setTeachResult(null);
    toast.message("The AI's change was undone.");
  };

  // ---------------------------------------------------------------- test chat
  const [chat, setChat] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [chatSending, setChatSending] = useState(false);
  const [chatSource, setChatSource] = useState("editor"); // editor | live
  const [fix, setFix] = useState(null); // { question, answer }
  const chatEndRef = useRef(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [chat, chatSending]);

  const sendTest = async (event) => {
    event?.preventDefault();
    const text = chatInput.trim();
    if (!text || chatSending) return;
    const next = [...chat, { role: "user", content: text }];
    setChat(next);
    setChatInput("");
    setChatSending(true);
    try {
      const body = chatSource === "live" ? { useLive: true, messages: next } : { content, messages: next };
      const data = await api("/test", { method: "POST", body });
      setChat([...next, { role: "assistant", content: data?.reply || "(no reply)" }]);
    } catch (error) {
      setChat([...next, { role: "assistant", content: error?.message || "The bot did not answer.", failed: true }]);
    } finally {
      setChatSending(false);
    }
  };

  const openFix = (index) => {
    const question = [...chat.slice(0, index)].reverse().find((entry) => entry.role === "user")?.content || "";
    setFix({ question, answer: chat[index]?.content || "" });
  };

  const saveFix = () => {
    const question = fix?.question.trim();
    const answer = fix?.answer.trim();
    if (!question || !answer) {
      toast.error("Write both the question and the right answer.");
      return;
    }
    const existing = content.faqs.find((f) => f.question.trim().toLowerCase() === question.toLowerCase());
    if (existing) updateFaq(existing.id, { answer });
    else addFaq(question, answer);
    setFix(null);
    setChatSource("editor");
    toast.success(existing ? "FAQ updated in the editor. Ask again to check, then save or publish." : "Added to FAQs. Ask again to check, then save or publish.");
  };

  // ---------------------------------------------------------------- render helpers
  const visibleFaqs = useMemo(() => {
    const needle = faqSearch.trim().toLowerCase();
    if (!needle) return content.faqs;
    return content.faqs.filter((f) => `${f.question}\n${f.answer}`.toLowerCase().includes(needle));
  }, [content.faqs, faqSearch]);

  const busy = saving || publishing || rollingBack;

  return (
    <AdminLayout>
      <div className="relative flex flex-col gap-6 p-6">
        <AdminTopBar label="WhatsApp Bot Training" />

        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
          {/* ---------------------------------------------------- header */}
          <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
            <div>
              <h1 className="flex items-center gap-2 text-3xl font-bold tracking-tight">
                <GraduationCap className="h-7 w-7 text-primary" />
                Train the WhatsApp bot
              </h1>
              <p className="mt-2 max-w-3xl text-muted-foreground">
                Teach the bot how to talk and what to say, in plain words. Try your changes in the test chat, then publish: the bot uses the
                published version for every AI reply within 30 seconds, with no code change. Payments, accounts and safety rules stay fixed.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                {live ? (
                  <Badge variant="secondary">Live: version {live.version}{live.publishedAt ? ` · ${formatWhen(live.publishedAt)}` : ""}</Badge>
                ) : (
                  <Badge variant="outline">Nothing published yet: the bot uses its built-in behaviour</Badge>
                )}
                {dirty ? <Badge className="bg-amber-500 text-white hover:bg-amber-500">Unsaved changes</Badge> : null}
                {!dirty && draftMeta ? <Badge variant="outline">Draft saved, not published</Badge> : null}
                {!dirty && !draftMeta && liveMatchesEditor ? <Badge variant="outline">Editor matches the live version</Badge> : null}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => void load()} disabled={loading || busy}>
                <RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />
                Reload
              </Button>
              <Button variant="outline" onClick={() => void saveDraft()} disabled={!available || !dirty || busy}>
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                Save draft
              </Button>
              <Button onClick={() => setPublishOpen(true)} disabled={!available || busy || (liveMatchesEditor && !draftMeta)}>
                <Send className="mr-2 h-4 w-4" />
                Publish
              </Button>
            </div>
          </div>

          {loading && !live && !loadError ? (
            <div className="flex items-center justify-center rounded-xl border bg-card p-10">
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
            </div>
          ) : null}

          {loadError ? (
            <WarningNote>
              <p className="font-medium">Could not load the training.</p>
              <p>{loadError}</p>
            </WarningNote>
          ) : null}

          {!loading && !available ? (
            <WarningNote>
              <p className="font-medium">Saving is not set up on this server yet.</p>
              <p>{unavailableMessage || "The training table is missing."} You can still edit and use the test chat; changes are lost on reload.</p>
            </WarningNote>
          ) : null}

          {!loading && !aiReady ? (
            <WarningNote>
              <p className="font-medium">The AI is not configured on this server.</p>
              <p>The AI helper and the test chat need OPENROUTER_API_KEY. You can still edit, save and publish by hand.</p>
            </WarningNote>
          ) : null}

          {errors.length ? (
            <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm">
              <p className="font-medium text-destructive">Please fix these first:</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {errors.map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {!loading || live || loadError ? (
            <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
              {/* ---------------------------------------------------- left: editor */}
              <div className="min-w-0 space-y-6">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-lg">
                      <Sparkles className="h-5 w-5 text-primary" />
                      Tell the bot what to change
                    </CardTitle>
                    <CardDescription>
                      Write it like you would tell a new team member. The AI updates the instructions and FAQs below; nothing goes live until you publish.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <Textarea
                      value={teachRequest}
                      onChange={(event) => setTeachRequest(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void teach();
                      }}
                      placeholder="For example: When someone asks about refunds, explain the 48-hour full refund rule."
                      rows={3}
                      maxLength={4000}
                      disabled={teaching}
                    />
                    <div className="flex flex-wrap gap-2">
                      {TEACH_EXAMPLES.map((example) => (
                        <button
                          key={example}
                          type="button"
                          className="rounded-full border px-3 py-1 text-left text-xs text-muted-foreground transition hover:border-primary hover:text-foreground"
                          onClick={() => setTeachRequest(example)}
                          disabled={teaching}
                        >
                          {example.length > 60 ? `${example.slice(0, 58)}…` : example}
                        </button>
                      ))}
                    </div>
                    <div className="flex justify-end">
                      <Button onClick={() => void teach()} disabled={!aiReady || teaching || !teachRequest.trim()}>
                        {teaching ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
                        {teaching ? "Updating the training…" : "Apply with AI"}
                      </Button>
                    </div>
                    {teachResult ? (
                      <div className="rounded-lg border bg-muted/40 p-3 text-sm">
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            {teachResult.summary ? <p className="font-medium">{teachResult.summary}</p> : null}
                            {teachResult.changes.length ? (
                              <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
                                {teachResult.changes.map((change) => (
                                  <li key={change}>{change}</li>
                                ))}
                              </ul>
                            ) : (
                              <p className="text-muted-foreground">Nothing was changed.</p>
                            )}
                          </div>
                          {teachResult.changes.length ? (
                            <Button variant="ghost" size="sm" onClick={undoTeach}>
                              <Undo2 className="mr-1 h-4 w-4" />
                              Undo
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                  </CardContent>
                </Card>

                <Tabs value={tab} onValueChange={setTab}>
                  <TabsList className="flex-wrap">
                    <TabsTrigger value="instructions">
                      <ListChecks className="mr-1.5 h-4 w-4" />
                      Instructions
                    </TabsTrigger>
                    <TabsTrigger value="faqs">
                      <MessageCircle className="mr-1.5 h-4 w-4" />
                      FAQs ({content.faqs.length})
                    </TabsTrigger>
                    <TabsTrigger value="notes">
                      <BookOpen className="mr-1.5 h-4 w-4" />
                      Knowledge ({content.notes.length})
                    </TabsTrigger>
                    <TabsTrigger value="history">
                      <History className="mr-1.5 h-4 w-4" />
                      History
                    </TabsTrigger>
                  </TabsList>

                  {/* -------------------------------------------- instructions */}
                  <TabsContent value="instructions" className="mt-4">
                    <Card>
                      <CardHeader>
                        <CardTitle className="text-lg">How the bot should talk and behave</CardTitle>
                        <CardDescription>
                          One rule per line works best. These come on top of the bot&apos;s built-in style and win over it (for example the
                          language or tone), but never over the fixed rules: it will not invent experts, prices or project details.
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-2">
                        <Textarea
                          value={content.instructions}
                          onChange={(event) => update({ instructions: event.target.value })}
                          placeholder={"- Greet people by their first name.\n- Reply in Hindi when the customer writes in Hindi.\n- Never discuss prices before the proposal is ready; say the team will share a quote."}
                          rows={14}
                          className="font-mono text-sm"
                        />
                        <div className="flex justify-end">
                          <CharCount value={content.instructions} max={limits.instructions} />
                        </div>
                      </CardContent>
                    </Card>
                  </TabsContent>

                  {/* -------------------------------------------- FAQs */}
                  <TabsContent value="faqs" className="mt-4">
                    <Card>
                      <CardHeader>
                        <CardTitle className="text-lg">Questions customers ask</CardTitle>
                        <CardDescription>
                          Write the answer the way the bot should say it. The bot picks the FAQs that match each message, so you can add many.
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <div className="relative flex-1">
                            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                            <Input value={faqSearch} onChange={(event) => setFaqSearch(event.target.value)} placeholder="Search FAQs" className="pl-9" />
                          </div>
                          <Button variant="outline" onClick={() => addFaq()} disabled={content.faqs.length >= limits.faqs}>
                            <Plus className="mr-2 h-4 w-4" />
                            Add FAQ
                          </Button>
                        </div>
                        {!content.faqs.length ? (
                          <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                            No FAQs yet. Add one, ask the AI helper above, or use <strong>Fix this answer</strong> in the test chat.
                          </p>
                        ) : null}
                        {content.faqs.length && !visibleFaqs.length ? (
                          <p className="text-sm text-muted-foreground">No FAQ matches &quot;{faqSearch}&quot;.</p>
                        ) : null}
                        {visibleFaqs.map((faq) => (
                          <div key={faq.id} className="space-y-2 rounded-lg border p-3">
                            <div className="flex items-start gap-2">
                              <div className="flex-1 space-y-1">
                                <Label htmlFor={`q-${faq.id}`} className="text-xs text-muted-foreground">
                                  Customer asks
                                </Label>
                                <Input
                                  id={`q-${faq.id}`}
                                  value={faq.question}
                                  onChange={(event) => updateFaq(faq.id, { question: event.target.value })}
                                  placeholder="Do you build Shopify stores?"
                                />
                              </div>
                              <Button variant="ghost" size="icon" className="mt-5 shrink-0" onClick={() => removeFaq(faq.id)} aria-label="Delete FAQ">
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                            <div className="space-y-1">
                              <Label htmlFor={`a-${faq.id}`} className="text-xs text-muted-foreground">
                                Bot answers
                              </Label>
                              <Textarea
                                id={`a-${faq.id}`}
                                value={faq.answer}
                                onChange={(event) => updateFaq(faq.id, { answer: event.target.value })}
                                placeholder="Yes! Our experts build Shopify stores, from setup to payments and shipping."
                                rows={3}
                              />
                              <div className="flex justify-end">
                                <CharCount value={faq.answer} max={limits.answer} />
                              </div>
                            </div>
                          </div>
                        ))}
                      </CardContent>
                    </Card>
                  </TabsContent>

                  {/* -------------------------------------------- notes */}
                  <TabsContent value="notes" className="mt-4">
                    <Card>
                      <CardHeader>
                        <CardTitle className="text-lg">Knowledge</CardTitle>
                        <CardDescription>
                          Paste longer text the bot can use: policies, how payments work, service details, office hours. Only the parts that
                          match a customer&apos;s message are used, so long notes are fine.
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <div className="flex justify-end">
                          <Button variant="outline" onClick={addNote} disabled={content.notes.length >= limits.notes}>
                            <Plus className="mr-2 h-4 w-4" />
                            Add note
                          </Button>
                        </div>
                        {!content.notes.length ? (
                          <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">No knowledge notes yet.</p>
                        ) : null}
                        {content.notes.map((note) => (
                          <div key={note.id} className="space-y-2 rounded-lg border p-3">
                            <div className="flex items-center gap-2">
                              <Input
                                value={note.title}
                                onChange={(event) => updateNote(note.id, { title: event.target.value })}
                                placeholder="Title, e.g. Payment and refund policy"
                                maxLength={limits.noteTitle}
                              />
                              <Button variant="ghost" size="icon" className="shrink-0" onClick={() => removeNote(note.id)} aria-label="Delete note">
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                            <Textarea
                              value={note.text}
                              onChange={(event) => updateNote(note.id, { text: event.target.value })}
                              placeholder="Paste the text here."
                              rows={8}
                            />
                            <div className="flex justify-end">
                              <CharCount value={note.text} max={limits.noteText} />
                            </div>
                          </div>
                        ))}
                      </CardContent>
                    </Card>
                  </TabsContent>

                  {/* -------------------------------------------- history */}
                  <TabsContent value="history" className="mt-4">
                    <Card>
                      <CardHeader>
                        <CardTitle className="text-lg">Published versions</CardTitle>
                        <CardDescription>Roll back puts an earlier version live again. It is saved as a new version, so nothing is lost.</CardDescription>
                      </CardHeader>
                      <CardContent>
                        {!versions.length ? (
                          <p className="text-sm text-muted-foreground">Nothing has been published yet.</p>
                        ) : (
                          <ul className="divide-y">
                            {versions.map((version) => (
                              <li key={version.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="font-medium">Version {version.version}</span>
                                    {version.status === "published" ? <Badge>Live</Badge> : null}
                                  </div>
                                  <p className="truncate text-sm text-muted-foreground">
                                    {formatWhen(version.publishedAt)}
                                    {version.note ? ` · ${version.note}` : ""}
                                  </p>
                                </div>
                                {version.status !== "published" ? (
                                  <Button variant="outline" size="sm" onClick={() => setRollbackTarget(version)} disabled={!available || busy}>
                                    <RotateCcw className="mr-2 h-4 w-4" />
                                    Roll back to this
                                  </Button>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        )}
                      </CardContent>
                    </Card>
                  </TabsContent>
                </Tabs>
              </div>

              {/* ---------------------------------------------------- right: test chat */}
              <div className="min-w-0">
                <Card className="xl:sticky xl:top-6">
                  <CardHeader className="pb-3">
                    <CardTitle className="flex items-center gap-2 text-lg">
                      <Bot className="h-5 w-5 text-primary" />
                      Test chat
                    </CardTitle>
                    <CardDescription>
                      Chat like a customer. Nothing is sent on WhatsApp and nothing is saved. Projects and experts are not available here.
                    </CardDescription>
                    <div className="flex gap-1 rounded-lg bg-muted p-1 text-sm">
                      {[
                        { value: "editor", label: dirty ? "Your edits (unsaved)" : "Your edits" },
                        { value: "live", label: "Live version" },
                      ].map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          onClick={() => setChatSource(option.value)}
                          className={`flex-1 rounded-md px-3 py-1.5 transition ${chatSource === option.value ? "bg-background font-medium shadow-sm" : "text-muted-foreground"}`}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="h-[420px] space-y-3 overflow-y-auto rounded-lg border bg-[#efeae2] p-3 dark:bg-muted/30">
                      {!chat.length ? (
                        <p className="pt-16 text-center text-sm text-muted-foreground">Ask something a customer would ask, like &quot;Do you offer refunds?&quot;</p>
                      ) : null}
                      {chat.map((entry, index) => (
                        <div key={index} className={`flex ${entry.role === "user" ? "justify-end" : "justify-start"}`}>
                          <div
                            className={`max-w-[85%] rounded-lg px-3 py-2 text-sm shadow-sm ${
                              entry.role === "user"
                                ? "bg-[#d9fdd3] text-slate-900"
                                : entry.failed
                                  ? "bg-destructive/10 text-destructive"
                                  : "bg-white text-slate-900 dark:bg-card dark:text-foreground"
                            }`}
                          >
                            <WhatsappText text={entry.content} />
                            {entry.role === "assistant" && !entry.failed ? (
                              <button
                                type="button"
                                onClick={() => openFix(index)}
                                className="mt-1 flex items-center gap-1 text-xs text-primary hover:underline"
                              >
                                <Pencil className="h-3 w-3" />
                                Fix this answer
                              </button>
                            ) : null}
                          </div>
                        </div>
                      ))}
                      {chatSending ? (
                        <div className="flex justify-start">
                          <div className="rounded-lg bg-white px-3 py-2 text-sm text-muted-foreground shadow-sm dark:bg-card">
                            <Loader2 className="inline h-4 w-4 animate-spin" /> typing…
                          </div>
                        </div>
                      ) : null}
                      <div ref={chatEndRef} />
                    </div>
                    <form onSubmit={sendTest} className="flex gap-2">
                      <Input
                        value={chatInput}
                        onChange={(event) => setChatInput(event.target.value)}
                        placeholder={aiReady ? "Type a message" : "The AI is not configured"}
                        disabled={!aiReady || chatSending}
                        maxLength={1500}
                      />
                      <Button type="submit" size="icon" disabled={!aiReady || chatSending || !chatInput.trim()} aria-label="Send">
                        <Send className="h-4 w-4" />
                      </Button>
                    </form>
                    {chat.length ? (
                      <Button variant="ghost" size="sm" className="w-full" onClick={() => setChat([])} disabled={chatSending}>
                        <RotateCcw className="mr-2 h-4 w-4" />
                        Start a new test chat
                      </Button>
                    ) : null}
                  </CardContent>
                </Card>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* ---------------------------------------------------- publish */}
      <Dialog open={publishOpen} onOpenChange={(open) => !publishing && setPublishOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Publish this training?</DialogTitle>
            <DialogDescription>
              Every customer chat uses it within 30 seconds. You can roll back from History at any time.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="publish-note">What changed? (optional)</Label>
            <Input
              id="publish-note"
              value={publishNote}
              onChange={(event) => setPublishNote(event.target.value)}
              placeholder="Added refund FAQ, Hindi replies"
              maxLength={200}
            />
            <p className="text-xs text-muted-foreground">
              {content.faqs.length} FAQs · {content.notes.length} notes · {content.instructions.trim() ? "instructions set" : "no instructions"}
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPublishOpen(false)} disabled={publishing}>
              Cancel
            </Button>
            <Button onClick={() => void publish()} disabled={publishing}>
              {publishing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
              Publish
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ---------------------------------------------------- fix an answer */}
      <Dialog open={Boolean(fix)} onOpenChange={(open) => !open && setFix(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Teach the right answer</DialogTitle>
            <DialogDescription>This becomes an FAQ, so the bot answers it this way from now on (after you save or publish).</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="fix-question">When a customer asks</Label>
              <Input id="fix-question" value={fix?.question || ""} onChange={(event) => setFix((current) => ({ ...current, question: event.target.value }))} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="fix-answer">The bot should answer</Label>
              <Textarea
                id="fix-answer"
                value={fix?.answer || ""}
                onChange={(event) => setFix((current) => ({ ...current, answer: event.target.value }))}
                rows={5}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFix(null)}>
              Cancel
            </Button>
            <Button onClick={saveFix}>
              <Plus className="mr-2 h-4 w-4" />
              Add to FAQs
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ---------------------------------------------------- roll back */}
      <AlertDialog open={Boolean(rollbackTarget)} onOpenChange={(open) => !open && !rollingBack && setRollbackTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Roll back to version {rollbackTarget?.version}?</AlertDialogTitle>
            <AlertDialogDescription>
              Customers get version {rollbackTarget?.version} again within 30 seconds.
              {dirty ? " Your unsaved edits in the editor will be replaced." : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={rollingBack}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void rollback();
              }}
              disabled={rollingBack}
            >
              {rollingBack ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-2 h-4 w-4" />}
              Roll back
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdminLayout>
  );
}
