import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import {
  AlertTriangle,
  BookOpen,
  Bot,
  History,
  ListChecks,
  Loader2,
  MessageCircle,
  MessageCircleQuestion,
  MessagesSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  ShoppingCart,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
} from "lucide-react";
import AdminLayout from "./AdminLayout";
import { AdminTopBar } from "./AdminTopBar";
import MessagesEditor from "./whatsapp-bot/MessagesEditor";
import BotSettingsEditor from "./whatsapp-bot/BotSettingsEditor";
import BotSimulator from "./whatsapp-bot/BotSimulator";
import QuestionFlowEditor from "./whatsapp-bot/QuestionFlowEditor";
import SalesFlowEditor from "./whatsapp-bot/SalesFlowEditor";
import TranslationsToUpdate from "./whatsapp-bot/TranslationsToUpdate"; // round 8 (B3)
import {
  changedSettingSections,
  comparableSettings,
  completeSettings,
  effectiveMessages,
  messagesWithProblems,
  rolloutSummary,
  stableJson,
} from "./whatsapp-bot/bot-control-utils";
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
// One versioned content controls the WhatsApp bot: its fixed messages and buttons, its behaviour
// settings (including who gets the new bot), and the training for AI replies. The bot reads the
// published version within 30 s. The service questions live in Admin → Service Questions.
const TRAINING_API = "/whatsapp-agent/brain/admin";

const EMPTY = Object.freeze({ instructions: "", faqs: [], notes: [], messages: {}, settings: {}, interview: { guide: "", services: {} } });
const DEFAULT_LIMITS = { instructions: 8000, faqs: 300, question: 500, answer: 3000, notes: 50, noteTitle: 120, noteText: 30000 };
const NO_META = Object.freeze({ catalog: [], groups: [], defaults: null, services: [], server: null });

const SETTING_NAMES = {
  rollout: "Who gets the new bot",
  ai: "AI replies",
  signup: "Sign-up",
  questions: "Project questions",
  budgetOptions: "Budget buttons",
  timelineOptions: "Timeline buttons",
  services: "Services on WhatsApp",
  experts: "Experts",
  teamPauseMinutes: "Pause when the team replies",
};

const TEACH_EXAMPLES = [
  "Let the AI ask the project questions in a natural conversation. Start with what their business does and keep budget and timeline for the end.",
  "For SEO projects, always ask which city their customers are in.",
  "Make the welcome message shorter and friendlier, and call the \"Hire an expert\" button \"Find an expert\".",
  "Don't ask new customers for their email.",
  "Show at most 3 experts and hide the match score.",
  "When someone asks about refunds, explain that they get a full refund if no expert accepts within 48 hours.",
  "Reply in Hindi when the customer writes in Hindi.",
  "Change the team hours in the hand-off message to Mon–Fri, 9am–6pm.",
];

const tempId = (prefix) => `${prefix}_new_${Math.random().toString(36).slice(2, 10)}`;
const isMap = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Editor shape: settings complete (defaults + changes), messages only the changes. */
const normalize = (content, defaults) => ({
  instructions: String(content?.instructions || ""),
  faqs: Array.isArray(content?.faqs) ? content.faqs.map((f) => ({ id: f.id || tempId("faq"), question: f.question || "", answer: f.answer || "" })) : [],
  notes: Array.isArray(content?.notes) ? content.notes.map((n) => ({ id: n.id || tempId("note"), title: n.title || "", text: n.text || "" })) : [],
  messages: Object.fromEntries(Object.entries(isMap(content?.messages) ? content.messages : {}).filter(([, text]) => typeof text === "string")),
  messageDates: isMap(content?.messageDates) ? { ...content.messageDates } : {}, // round 8 (B3): when each text last changed
  settings: completeSettings(content?.settings, defaults),
  interview: {
    guide: String(content?.interview?.guide || ""),
    services: Object.fromEntries(Object.entries(isMap(content?.interview?.services) ? content.interview.services : {}).filter(([, text]) => typeof text === "string")),
  },
});

/** The question training as the server keeps it: trimmed, empty service notes left out. */
const comparableInterview = (interview) => ({
  guide: String(interview?.guide || "").trim(),
  services: Object.fromEntries(Object.entries(interview?.services || {}).map(([id, text]) => [id, String(text || "").trim()]).filter(([, text]) => text)),
});

// What the server would keep: empty rows, texts equal to the built-in ones and blank test-number
// lines are dropped there, so they do not count as changes here.
const comparable = (content, catalog) =>
  JSON.stringify({
    instructions: content.instructions.trim(),
    faqs: content.faqs.filter((f) => f.question.trim() || f.answer.trim()).map((f) => [f.question.trim(), f.answer.trim()]),
    notes: content.notes.filter((n) => n.title.trim() || n.text.trim()).map((n) => [n.title.trim(), n.text.trim()]),
    messages: stableJson(effectiveMessages(content.messages, catalog)),
    messageDates: stableJson(content.messageDates || {}), // round 8 (B3): "Still right" is a change to save
    settings: stableJson(comparableSettings(content.settings)),
    interview: stableJson(comparableInterview(content.interview)),
  });

const formatWhen = (value) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
};

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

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
  const [meta, setMeta] = useState(NO_META); // message catalog, setting defaults, services, server rollout
  const [live, setLive] = useState(null);
  const [draftMeta, setDraftMeta] = useState(null); // { updatedAt } of the saved draft
  const [versions, setVersions] = useState([]);

  // ---------------------------------------------------------------- editor
  const [content, setContent] = useState(() => normalize(EMPTY, null));
  const [baseline, setBaseline] = useState(() => comparable(normalize(EMPTY, null), []));
  const [errors, setErrors] = useState([]);
  const [tab, setTab] = useState("questions");
  const [focusKeys, setFocusKeys] = useState(null); // messages opened from the preview
  const [faqSearch, setFaqSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishNote, setPublishNote] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [rollbackTarget, setRollbackTarget] = useState(null);
  const [rollingBack, setRollingBack] = useState(false);
  const tabsRef = useRef(null);

  const current = useMemo(() => comparable(content, meta.catalog), [content, meta.catalog]);
  const dirty = current !== baseline;
  const liveSettings = useMemo(() => completeSettings(live?.content?.settings, meta.defaults), [live, meta.defaults]);
  const liveMatchesEditor = useMemo(
    () => Boolean(live) && comparable(normalize(live.content, meta.defaults), meta.catalog) === current,
    [live, meta.defaults, meta.catalog, current],
  );

  const changedMessages = useMemo(() => Object.keys(effectiveMessages(content.messages, meta.catalog)).length, [content.messages, meta.catalog]);
  const questionTraining = useMemo(() => {
    const kept = comparableInterview(content.interview);
    return { guide: Boolean(kept.guide), services: Object.keys(kept.services).length };
  }, [content.interview]);
  const messageProblemCount = useMemo(() => messagesWithProblems(content.messages, meta.catalog), [content.messages, meta.catalog]);
  const changedSections = useMemo(() => (meta.defaults ? changedSettingSections(content.settings, meta.defaults) : []), [content.settings, meta.defaults]);
  const rolloutChange = useMemo(() => {
    if (!meta.defaults) return null;
    const before = comparableSettings(liveSettings).rollout;
    const after = comparableSettings(content.settings).rollout;
    if (stableJson(before) === stableJson(after)) return null;
    return { before: rolloutSummary(liveSettings, meta.server), after: rolloutSummary(content.settings, meta.server) };
  }, [content.settings, liveSettings, meta.defaults, meta.server]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const data = await api("/");
      const defaults = isMap(data?.settingsDefaults) ? data.settingsDefaults : null;
      const catalog = Array.isArray(data?.catalog) ? data.catalog : [];
      setAvailable(data?.available !== false);
      setUnavailableMessage(data?.message || "");
      setAiReady(Boolean(data?.ai));
      setLimits({ ...DEFAULT_LIMITS, ...(data?.limits || {}) });
      setMeta({
        catalog,
        groups: Array.isArray(data?.groups) ? data.groups : [],
        defaults,
        services: Array.isArray(data?.services) ? data.services : [],
        server: data?.server || null,
      });
      setLive(data?.live || null);
      setDraftMeta(data?.draft ? { updatedAt: data.draft.updatedAt } : null);
      setVersions(Array.isArray(data?.versions) ? data.versions : []);
      const start = normalize(data?.draft?.content || data?.live?.content || EMPTY, defaults);
      setContent(start);
      setBaseline(comparable(start, catalog));
      setErrors([]);
      setFocusKeys(null);
    } catch (error) {
      console.error("Failed to load the WhatsApp bot control:", error);
      setLoadError(error?.message || "Failed to load the bot settings.");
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

  const update = (patch) => setContent((existing) => ({ ...existing, ...patch }));
  const updateFaq = (id, patch) => setContent((existing) => ({ ...existing, faqs: existing.faqs.map((f) => (f.id === id ? { ...f, ...patch } : f)) }));
  const updateNote = (id, patch) => setContent((existing) => ({ ...existing, notes: existing.notes.map((n) => (n.id === id ? { ...n, ...patch } : n)) }));
  const addFaq = (question = "", answer = "") => {
    setContent((existing) => ({ ...existing, faqs: [{ id: tempId("faq"), question, answer }, ...existing.faqs] }));
    setFaqSearch("");
    setTab("faqs");
  };
  const removeFaq = (id) => setContent((existing) => ({ ...existing, faqs: existing.faqs.filter((f) => f.id !== id) }));
  const addNote = () => {
    setContent((existing) => ({ ...existing, notes: [{ id: tempId("note"), title: "", text: "" }, ...existing.notes] }));
    setTab("notes");
  };
  const removeNote = (id) => setContent((existing) => ({ ...existing, notes: existing.notes.filter((n) => n.id !== id) }));

  const showErrors = (error, fallback) => {
    setErrors(error?.errors || []);
    toast.error(error?.message || fallback);
    if (error?.status === 409) toast.message("Reload the page to see the newer draft.");
  };

  const saveDraft = async () => {
    setSaving(true);
    try {
      const data = await api("/draft", { method: "PUT", body: { content, expectedUpdatedAt: draftMeta?.updatedAt || null } });
      const saved = normalize(data?.draft?.content, meta.defaults);
      setContent(saved);
      setBaseline(comparable(saved, meta.catalog));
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
      setContent(normalize(data?.content, meta.defaults));
      setTeachResult({ summary: data?.summary || "", changes: data?.changes || [], before });
      setErrors(data?.errors || []);
      if (data?.changes?.length) {
        setTeachRequest("");
        toast.success("Changes are in the editor. Try them in the preview, then save or publish.");
      } else {
        toast.message(data?.summary || "Nothing was changed.");
      }
    } catch (error) {
      toast.error(error?.message || "The AI helper could not make that change.");
    } finally {
      setTeaching(false);
    }
  };

  // Catalance's real refund, payment, fee, process and contact facts (backend brain/starter-content.js),
  // added to the editor only: the admin checks them, then saves or publishes.
  const [addingStarter, setAddingStarter] = useState(false);
  const addStarter = async () => {
    setAddingStarter(true);
    try {
      const data = await api("/starter", { method: "POST", body: { content } });
      const changes = data?.changes || [];
      if (!changes.length) {
        toast.message("Catalance's policies are already in your training.");
        return;
      }
      const before = content;
      setContent(normalize(data?.content, meta.defaults));
      setTeachResult({ summary: "Added Catalance's refund, payment, fee, process and contact facts. Check them, then save or publish.", changes, before });
      toast.success("Policies added to the editor. Check them, then save or publish.");
    } catch (error) {
      toast.error(error?.message || "The policies could not be added.");
    } finally {
      setAddingStarter(false);
    }
  };

  const undoTeach = () => {
    if (!teachResult?.before) return;
    setContent(teachResult.before);
    setTeachResult(null);
    toast.message("The AI's change was undone.");
  };

  // ---------------------------------------------------------------- from the preview
  const [fix, setFix] = useState(null); // { question, answer }

  const showTab = (value) => {
    setTab(value);
    window.requestAnimationFrame(() => tabsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const openMessages = (keys) => {
    setFocusKeys(keys);
    showTab("messages");
  };

  // round 4 (B2): "Edit text" links from other admin pages (?messages=sales.followup_1,...) open those messages.
  const linkedMessagesDone = useRef(false);
  useEffect(() => {
    if (loading || linkedMessagesDone.current) return;
    linkedMessagesDone.current = true;
    const keys = String(new URLSearchParams(window.location.search).get("messages") || "")
      .split(",")
      .map((key) => key.trim())
      .filter((key) => /^[a-z0-9_.]{1,80}$/i.test(key));
    if (keys.length) {
      setFocusKeys(keys);
      setTab("messages");
    }
  }, [loading]);

  // A question the AI wrote while asking about the project: it is trained, not edited word by word.
  const openQuestionTraining = () => {
    showTab("questions");
    toast.message("The AI wrote that question. Train how it asks here: the guide, or the notes for this service.");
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
        <AdminTopBar label="WhatsApp Bot Control" />

        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
          {/* ---------------------------------------------------- header */}
          <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
            <div>
              <h1 className="flex items-center gap-2 text-3xl font-bold tracking-tight">
                <Bot className="h-7 w-7 text-primary" />
                WhatsApp Bot Control
              </h1>
              <p className="mt-2 max-w-3xl text-muted-foreground">
                Control what the WhatsApp bot says and does, in plain words: how the AI asks a client about their project, every message
                and button, who gets it, and how its AI replies talk. Try it in the preview, then publish: the bot uses the published version within
                30 seconds, with no code change. Payments, accounts and safety rules stay fixed. The questions for each service are in{" "}
                <Link to="/admin/service-questions" className="font-medium text-primary hover:underline">
                  Service Questions
                </Link>
                .
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                {live ? (
                  <Badge variant="secondary">Live: version {live.version}{live.publishedAt ? ` · ${formatWhen(live.publishedAt)}` : ""}</Badge>
                ) : (
                  <Badge variant="outline">Nothing published yet: the bot uses its built-in texts and behaviour</Badge>
                )}
                {meta.defaults ? <Badge variant="outline">{rolloutSummary(liveSettings, meta.server)}</Badge> : null}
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
              <p className="font-medium">Could not load the bot settings.</p>
              <p>{loadError}</p>
            </WarningNote>
          ) : null}

          {!loading && !available ? (
            <WarningNote>
              <p className="font-medium">Saving is not set up on this server yet.</p>
              <p>{unavailableMessage || "The bot's table is missing."} You can still edit and use the preview; changes are lost on reload.</p>
            </WarningNote>
          ) : null}

          {!loading && !aiReady ? (
            <WarningNote>
              <p className="font-medium">The AI is not configured on this server.</p>
              <p>
                The AI helper and AI replies need OPENROUTER_API_KEY. Messages, buttons and questions still work in the preview, and you can
                edit, save and publish by hand.
              </p>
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
            <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_440px]">
              {/* ---------------------------------------------------- left: editor */}
              <div className="min-w-0 space-y-6">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-lg">
                      <Sparkles className="h-5 w-5 text-primary" />
                      Tell the bot what to change
                    </CardTitle>
                    <CardDescription>
                      Write it like you would tell a new team member: how to ask about projects, a message or button, a setting, a rule or an
                      answer. The AI makes
                      the change in the editor below; nothing goes live until you publish. Who gets the new bot and the AI switch are changed
                      by hand only.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <Textarea
                      value={teachRequest}
                      onChange={(event) => setTeachRequest(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void teach();
                      }}
                      placeholder="For example: Make the welcome message shorter, and don't ask new customers for their email."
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
                        {teaching ? "Making the change…" : "Apply with AI"}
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

                <div ref={tabsRef} className="scroll-mt-6">
                <Tabs value={tab} onValueChange={setTab}>
                  <TabsList className="h-auto flex-wrap">
                    <TabsTrigger value="questions">
                      <MessageCircleQuestion className="mr-1.5 h-4 w-4" />
                      Questions{content.settings?.questions?.mode === "ai" ? " (AI)" : ""}
                    </TabsTrigger>
                    {/* round 4 (B1): the steps after the questions (one price, Accept, proposal, payment link) */}
                    <TabsTrigger value="sales-flow">
                      <ShoppingCart className="mr-1.5 h-4 w-4" />
                      Sales flow
                    </TabsTrigger>
                    <TabsTrigger value="messages">
                      <MessagesSquare className="mr-1.5 h-4 w-4" />
                      Messages{changedMessages ? ` (${changedMessages} changed)` : ""}
                      {messageProblemCount ? <span className="ml-1.5 h-2 w-2 rounded-full bg-destructive" aria-label="Has problems" /> : null}
                    </TabsTrigger>
                    <TabsTrigger value="settings">
                      <SlidersHorizontal className="mr-1.5 h-4 w-4" />
                      Settings{changedSections.length ? ` (${changedSections.length} changed)` : ""}
                    </TabsTrigger>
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

                  {/* -------------------------------------------- questions */}
                  <TabsContent value="questions" className="mt-4">
                    <QuestionFlowEditor
                      api={api}
                      settings={meta.defaults ? content.settings : null}
                      interview={content.interview}
                      services={meta.services}
                      aiReady={aiReady}
                      onSettingsChange={(settings) => update({ settings })}
                      onInterviewChange={(interview) => update({ interview })}
                    />
                  </TabsContent>

                  {/* -------------------------------------------- sales flow (saved on its own, with History) */}
                  <TabsContent value="sales-flow" className="mt-4">
                    <SalesFlowEditor />
                  </TabsContent>

                  {/* -------------------------------------------- messages */}
                  <TabsContent value="messages" className="mt-4">
                    <Card>
                      <CardHeader>
                        <CardTitle className="text-lg">Messages and buttons</CardTitle>
                        <CardDescription>
                          {
                            "Everything the bot sends that the AI does not write: the welcome, menus, buttons, project questions, the proposal summary, expert cards and updates. Words in {curly brackets} are filled in by the bot. Use \"Change this reply\" in the preview to jump to the text you see there."
                          }
                        </CardDescription>
                      </CardHeader>
                      <CardContent>
                        {/* round 8 (B3): Hinglish and Hindi texts older than their English text */}
                        {meta.catalog.length ? (
                          <div className="mb-4">
                            <TranslationsToUpdate
                              catalog={meta.catalog}
                              groups={meta.groups}
                              messages={content.messages}
                              dates={content.messageDates}
                              onChange={({ messages, messageDates }) => update({ messages, messageDates })}
                            />
                          </div>
                        ) : null}
                        {meta.catalog.length ? (
                          <MessagesEditor
                            catalog={meta.catalog}
                            groups={meta.groups}
                            messages={content.messages}
                            onChange={(messages) => update({ messages })}
                            focusKeys={focusKeys}
                            onClearFocus={() => setFocusKeys(null)}
                          />
                        ) : (
                          <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                            The messages did not load. The server may need the latest backend update.
                          </p>
                        )}
                      </CardContent>
                    </Card>
                  </TabsContent>

                  {/* -------------------------------------------- settings */}
                  <TabsContent value="settings" className="mt-4">
                    <BotSettingsEditor
                      settings={meta.defaults ? content.settings : null}
                      defaults={meta.defaults}
                      services={meta.services}
                      server={meta.server}
                      onChange={(settings) => update({ settings })}
                    />
                  </TabsContent>

                  {/* -------------------------------------------- instructions */}
                  <TabsContent value="instructions" className="mt-4">
                    <Card>
                      <CardHeader>
                        <CardTitle className="text-lg">How the AI replies should talk and behave</CardTitle>
                        <CardDescription>
                          One rule per line works best. These shape every reply the AI writes (answers to questions, the proposal text) on top
                          of the bot&apos;s built-in style and win over it (for example the language or tone), but never over the fixed rules: it
                          will not invent experts, prices or project details. Fixed messages and buttons are in the Messages tab.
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
                          <Button
                            variant="outline"
                            onClick={addStarter}
                            disabled={addingStarter || content.faqs.length >= limits.faqs}
                            title="Refunds, payments, fees, how a project works and how to reach the team, as written on catalance.in"
                          >
                            {addingStarter ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <BookOpen className="mr-2 h-4 w-4" />}
                            Add Catalance&apos;s policies
                          </Button>
                        </div>
                        {!content.faqs.length ? (
                          <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                            No FAQs yet. Add one, ask the AI helper above, or use <strong>Change this reply</strong> on an AI answer in the preview.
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
                        <CardDescription>
                          Each version holds the messages, settings and training together. Roll back puts an earlier version live again; it is
                          saved as a new version, so nothing is lost.
                        </CardDescription>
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
              </div>

              {/* ---------------------------------------------------- right: the whole bot */}
              <div className="min-w-0">
                <BotSimulator
                  api={api}
                  content={content}
                  dirty={dirty}
                  aiReady={aiReady}
                  catalog={meta.catalog}
                  messages={content.messages}
                  onEditMessages={openMessages}
                  onFixAnswer={(question, answer) => setFix({ question, answer })}
                  onTrainQuestions={openQuestionTraining}
                />
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* ---------------------------------------------------- publish */}
      <Dialog open={publishOpen} onOpenChange={(open) => !publishing && setPublishOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Publish these changes?</DialogTitle>
            <DialogDescription>Every WhatsApp chat uses them within 30 seconds. You can roll back from History at any time.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {rolloutChange ? (
              <WarningNote>
                <p className="font-medium">Who gets the new bot changes</p>
                <p>
                  {rolloutChange.before} → <strong>{rolloutChange.after}</strong>
                </p>
              </WarningNote>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="publish-note">What changed? (optional)</Label>
              <Input
                id="publish-note"
                value={publishNote}
                onChange={(event) => setPublishNote(event.target.value)}
                placeholder="Shorter welcome, no email question"
                maxLength={200}
              />
            </div>
            <div className="space-y-0.5 text-xs text-muted-foreground">
              <p>
                {plural(changedMessages, "message")} changed · {plural(changedSections.length, "setting")} changed · {plural(content.faqs.length, "FAQ")} ·{" "}
                {plural(content.notes.length, "note")} · {content.instructions.trim() ? "instructions set" : "no instructions"}
              </p>
              <p>
                Project questions: {content.settings?.questions?.mode === "ai" ? "AI conversation" : "fixed questions"}
                {questionTraining.guide ? " · question guide set" : ""}
                {questionTraining.services ? ` · notes for ${plural(questionTraining.services, "service")}` : ""}
              </p>
              {changedSections.length ? <p>Settings changed from the built-in: {changedSections.map((key) => SETTING_NAMES[key] || key).join(", ")}</p> : null}
            </div>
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

      {/* ---------------------------------------------------- fix an AI answer */}
      <Dialog open={Boolean(fix)} onOpenChange={(open) => !open && setFix(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Teach the right answer</DialogTitle>
            <DialogDescription>
              This reply was written by the AI, so it becomes an FAQ: the bot answers it this way from now on (after you save or publish).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="fix-question">When a customer asks</Label>
              <Input id="fix-question" value={fix?.question || ""} onChange={(event) => setFix((existing) => ({ ...existing, question: event.target.value }))} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="fix-answer">The bot should answer</Label>
              <Textarea
                id="fix-answer"
                value={fix?.answer || ""}
                onChange={(event) => setFix((existing) => ({ ...existing, answer: event.target.value }))}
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
              Customers get version {rollbackTarget?.version} again within 30 seconds: its messages, settings and training, including who
              gets the new bot.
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
