import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { ArrowRight, BookOpenText, FlaskConical, GraduationCap, History, LayoutDashboard, MessageSquareText, RefreshCw, SlidersHorizontal } from "lucide-react";
import AdminLayout from "./AdminLayout";
import { AdminTopBar } from "./AdminTopBar";
import { useAuth } from "@/shared/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
import { cn } from "@/shared/lib/utils";
import { TAB_IDS, TRAINING_API, diffContent, errorTab, fallbackChecklist, localStats, plural, settingValue } from "./ai-pm-control/control-utils";
import { useAiPmTraining } from "./ai-pm-control/useAiPmTraining";
import { Callout } from "./ai-pm-control/parts";
import ControlHeader from "./ai-pm-control/ControlHeader";
import OverviewTab from "./ai-pm-control/OverviewTab";
import TeachTab from "./ai-pm-control/TeachTab";
import KnowledgeTab from "./ai-pm-control/KnowledgeTab";
import MessagesTab from "./ai-pm-control/MessagesTab";
import RulesTab from "./ai-pm-control/RulesTab";
import HistoryTab from "./ai-pm-control/HistoryTab";
import PublishDialog from "./ai-pm-control/PublishDialog";
import TabErrorBoundary from "./ai-pm-control/TabErrorBoundary";

// Admin → AI PM Control: train the AI project manager (style, knowledge, messages, rules), try it in
// the Test lab, publish. Backend: backend/src/modules/ai-pm/brain (README.md, admin-router.js).
const ScenarioLab = lazy(() => import("./ai-pm-control/ScenarioLab.jsx"));

const TABS = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "teach", label: "Teach", icon: GraduationCap },
  { id: "knowledge", label: "Knowledge", icon: BookOpenText },
  { id: "messages", label: "Messages", icon: MessageSquareText },
  { id: "rules", label: "Rules", icon: SlidersHorizontal },
  { id: "lab", label: "Test lab", icon: FlaskConical },
  { id: "history", label: "History", icon: History },
];

const TAB_LABELS = Object.fromEntries(TABS.map((item) => [item.id, item.label]));

// Tabs the admin has looked at, for the checklist ("Messages reviewed", "Tested in the Test lab").
const REVIEWED_KEY = "catalance.aiPmControl.reviewed";
const REVIEWED_TABS = ["messages", "rules", "lab"];
const VISITED_TABS = ["messages", "rules"]; // "lab" counts once a test has run
const readReviewed = () => {
  try {
    const value = JSON.parse(window.localStorage.getItem(REVIEWED_KEY) || "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
};

function PageSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-11 w-full max-w-3xl rounded-2xl" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <Skeleton className="h-80 rounded-3xl" />
        <Skeleton className="h-80 rounded-3xl" />
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="h-28 rounded-2xl" />
        ))}
      </div>
    </div>
  );
}

function LabFallback() {
  return (
    <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)]" aria-busy="true" aria-label="Loading the Test lab">
      <Skeleton className="h-96 rounded-3xl" />
      <Skeleton className="h-96 rounded-3xl" />
    </div>
  );
}

export default function AdminAiPmControl() {
  const { authFetch } = useAuth();
  const [reviewed, setReviewed] = useState(readReviewed);
  const training = useAiPmTraining(authFetch, { reviewed });
  const { data, ctx, content, setContent, liveContent, errors, problems, warnings } = training;

  // ---------------------------------------------------------------- tabs (?tab=… or #…)
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const requested = searchParams.get("tab") || location.hash.replace(/^#/, "");
  const tab = TAB_IDS.includes(requested) ? requested : "overview";
  const tabsRef = useRef(null);
  const problemsRef = useRef(null);
  const [labVisited, setLabVisited] = useState(tab === "lab");
  const [focusKeys, setFocusKeys] = useState(null); // messages opened from the Test lab
  const [knowledgeFocus, setKnowledgeFocus] = useState(null); // { type, id } opened from the Test lab

  const markReviewed = useCallback((id) => {
    setReviewed((existing) => {
      if (existing[id]) return existing;
      const next = { ...existing, [id]: true };
      try {
        window.localStorage.setItem(REVIEWED_KEY, JSON.stringify(next));
      } catch {
        // Private mode: the checklist simply forgets it.
      }
      return next;
    });
  }, []);
  const markLabTested = useCallback(() => markReviewed("lab"), [markReviewed]);

  useEffect(() => {
    if (tab === "lab") setLabVisited(true);
    if (VISITED_TABS.includes(tab)) markReviewed(tab);
  }, [tab, markReviewed]);

  const selectTab = useCallback(
    (next) => {
      if (!TAB_IDS.includes(next)) return;
      setSearchParams(
        (params) => {
          const updated = new URLSearchParams(params);
          if (next === "overview") updated.delete("tab");
          else updated.set("tab", next);
          return updated;
        },
        { replace: true },
      );
      if (location.hash) window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    },
    [setSearchParams, location.hash],
  );

  /** The tab bar: a plain switch, without anything pointed at from the Test lab. */
  const onTabChange = useCallback(
    (next) => {
      setFocusKeys(null);
      setKnowledgeFocus(null);
      selectTab(next);
    },
    [selectTab],
  );

  /**
   * Opens a tab from anywhere on the page, scrolling to it when needed. The Test lab can point at one
   * thing: openTab("messages", { messageKey } | { keys }) or openTab("knowledge", { type, id }).
   */
  const openTab = useCallback(
    (next, focus = null) => {
      if (!TAB_IDS.includes(next)) return;
      const keys = Array.isArray(focus?.keys) ? focus.keys : focus?.messageKey ? [focus.messageKey] : null;
      setFocusKeys(next === "messages" && keys?.length ? keys : null);
      setKnowledgeFocus(next === "knowledge" && focus?.type ? { type: focus.type, id: focus.id ?? null } : null);
      selectTab(next);
      window.requestAnimationFrame(() => {
        const element = tabsRef.current;
        if (element && element.getBoundingClientRect().top < 0) element.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    },
    [selectTab],
  );

  // ---------------------------------------------------------------- derived
  const status = data?.status || null;
  const live = data?.live || null;
  const versions = useMemo(() => (Array.isArray(data?.versions) ? data.versions : []), [data]);
  const lockedRules = useMemo(() => (Array.isArray(data?.lockedRules) ? data.lockedRules.filter((rule) => typeof rule === "string") : []), [data]);
  const stats = useMemo(() => localStats(content, ctx.catalog), [content, ctx.catalog]);
  const checklist = useMemo(
    () =>
      (training.checklist || fallbackChecklist(content, { live, labVisited: Boolean(reviewed.lab), catalog: ctx.catalog })).map((item) => ({
        ...item,
        done: Boolean(item.done || (REVIEWED_TABS.includes(item.id) && reviewed[item.id])),
      })),
    [training.checklist, content, live, reviewed, ctx.catalog],
  );
  const liveAiWriting = useMemo(() => {
    const field = ctx.fields.find((item) => item.key === "aiWriting");
    return field ? Boolean(settingValue(liveContent.settings, field, ctx.defaults)) : true;
  }, [ctx.fields, ctx.defaults, liveContent.settings]);
  const draftAiWriting = useMemo(() => {
    const field = ctx.fields.find((item) => item.key === "aiWriting");
    return field ? Boolean(settingValue(content.settings, field, ctx.defaults)) : true;
  }, [ctx.fields, ctx.defaults, content.settings]);

  const tabProblems = useMemo(() => {
    const found = new Set(problems.map((problem) => problem.tab));
    for (const error of errors) found.add(errorTab(error, ctx));
    return found;
  }, [problems, errors, ctx]);

  const problemList = useMemo(() => errors.map((error) => ({ text: error, tab: errorTab(error, ctx) })), [errors, ctx]);

  const canPublish = Boolean(data) && training.available && !training.matchesLive && !errors.length && !training.conflict;
  const canDiscard = Boolean(data) && !training.conflict && (!training.matchesLive || training.dirty);

  // ---------------------------------------------------------------- dialogs
  const [publishOpen, setPublishOpen] = useState(false);
  const [confirm, setConfirm] = useState(null); // { title, description, action, run }
  const publishDiff = useMemo(() => (publishOpen ? diffContent(liveContent, content, ctx) : null), [publishOpen, liveContent, content, ctx]);

  // The full list opens on request (the header pill, Ctrl+S, Publish) so it never pushes the editor down while typing.
  const [problemsOpen, setProblemsOpen] = useState(false);
  useEffect(() => {
    if (!errors.length) setProblemsOpen(false);
  }, [errors.length]);
  const showProblems = useCallback(() => {
    setProblemsOpen(true);
    window.requestAnimationFrame(() => problemsRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }, []);

  const openPublish = () => {
    if (!training.available) {
      toast.error("Publishing needs the migration on the server.");
      return;
    }
    if (errors.length) {
      toast.error(`Fix ${plural(errors.length, "problem")} before publishing.`);
      showProblems();
      return;
    }
    setPublishOpen(true);
  };

  const publish = async (note) => {
    const published = await training.publish(note);
    toast.success(`${published?.version ? `Version ${published.version}` : "The new version"} is live. The AI PM uses it within 30 seconds.`);
  };

  const askDiscard = () =>
    setConfirm({
      title: "Discard your draft?",
      description: live
        ? `The editor goes back to the live version (version ${live.version}). Your unpublished changes are lost.`
        : "The editor goes back to an empty training (the AI PM's built-in behaviour). Your unpublished changes are lost.",
      action: "Discard draft",
      run: async () => {
        const ok = await training.discard();
        if (ok) toast.success(live ? `Back to version ${live.version}.` : "Back to the built-in behaviour.");
      },
    });

  const reload = () => {
    if (training.dirty) {
      setConfirm({
        title: "Reload and lose unsaved changes?",
        description: "Your latest edits have not been saved yet. Reloading shows what is saved on the server.",
        action: "Reload",
        run: () => training.load(),
      });
      return;
    }
    void training.load();
  };

  const loadTheirs = () =>
    setConfirm({
      title: "Load the other draft?",
      description: "Your edits since the other save are replaced by what is saved on the server.",
      action: "Load their draft",
      run: () => training.load(),
    });

  const keepMine = async () => {
    const ok = await training.saveNow({ overwrite: true });
    if (ok) toast.success("Your draft was saved over the other one.");
  };

  // ---------------------------------------------------------------- save now (Ctrl/Cmd+S)
  const manualSave = useCallback(async () => {
    if (!training.data) return;
    if (!training.available) {
      toast.message("Saving needs the migration on the server. Your edits stay in this tab.");
      return;
    }
    if (training.conflict) {
      toast.error("Someone else saved the draft. Choose which version to keep first.");
      return;
    }
    if (training.blocked) {
      toast.error(`Fix ${plural(Math.max(1, training.errors.length), "problem")} first.`);
      showProblems();
      return;
    }
    if (!training.dirty) {
      toast.success("All changes are saved.");
      return;
    }
    const ok = await training.saveNow();
    if (ok) toast.success("Draft saved. Real projects keep the live version until you publish.");
  }, [training, showProblems]);

  const manualSaveRef = useRef(manualSave);
  useEffect(() => {
    manualSaveRef.current = manualSave;
  }, [manualSave]);

  useEffect(() => {
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && String(event.key).toLowerCase() === "s") {
        event.preventDefault();
        void manualSaveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const unsaved = training.dirty || (!training.available && !training.matchesLive);
  useEffect(() => {
    if (!unsaved) return undefined;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  // ---------------------------------------------------------------- render
  const badgeFor = (id) => {
    if (id === "knowledge") return stats.faqs + stats.notes + stats.services || null;
    if (id === "messages") return stats.messages || null;
    if (id === "rules") return stats.settings || null;
    if (id === "history") return versions.length || null;
    if (id === "overview") {
      const done = checklist.filter((item) => item.done).length;
      return checklist.length ? `${done}/${checklist.length}` : null;
    }
    return null;
  };

  return (
    <AdminLayout>
      <div className="relative flex flex-col gap-6 p-4 sm:p-6">
        <AdminTopBar label="AI PM Control" />

        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
          <ControlHeader
            loading={training.loading && !data}
            live={live}
            status={status}
            aiWritingOn={liveAiWriting}
            saveStatus={training.saveStatus}
            saveError={training.saveError}
            lastSavedAt={training.lastSavedAt}
            matchesLive={training.matchesLive}
            problemCount={errors.length}
            canPublish={canPublish}
            canDiscard={canDiscard}
            busy={training.saving}
            onPublish={openPublish}
            onDiscard={askDiscard}
            onReload={reload}
            onSaveNow={() => void manualSave()}
            onShowProblems={showProblems}
            onOpenLab={() => openTab("lab")}
          />

          {training.loadError ? (
            <Callout
              tone="danger"
              title="Could not load the AI PM training"
              actions={
                <Button variant="outline" size="sm" onClick={() => void training.load()}>
                  <RefreshCw className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  Try again
                </Button>
              }
            >
              <p>{training.loadError}</p>
              {!data ? <p className="text-muted-foreground">The server may not have the AI PM training update yet.</p> : null}
            </Callout>
          ) : null}

          {data && !training.available ? (
            <Callout tone="warning" title="Training is not set up on this server yet">
              <p>
                Run <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">npx prisma migrate deploy</code> on the server (migration{" "}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">20261227120000_add_ai_pm_brain</code>). You can still edit and use the Test
                lab; saving and publishing need the migration.
              </p>
            </Callout>
          ) : null}

          {training.conflict ? (
            <Callout
              tone="danger"
              title="Someone else saved the draft after you opened this page"
              actions={
                <>
                  <Button variant="outline" size="sm" onClick={loadTheirs}>
                    Load their draft
                  </Button>
                  <Button size="sm" onClick={() => void keepMine()} disabled={training.saving}>
                    Keep mine
                  </Button>
                </>
              }
            >
              <p>Autosave is paused so nothing is overwritten. Load their draft, or save yours over it.</p>
            </Callout>
          ) : null}

          {problemList.length && (problemsOpen || training.saveStatus === "error") ? (
            <div ref={problemsRef} className="scroll-mt-24">
              <Callout
                tone={training.saveStatus === "error" ? "danger" : "warning"}
                title={`${plural(problemList.length, "thing")} to fix before this can be saved and published`}
                actions={
                  training.saveStatus === "error" ? null : (
                    <Button variant="ghost" size="sm" onClick={() => setProblemsOpen(false)}>
                      Hide
                    </Button>
                  )
                }
              >
                <ul className="mt-1 space-y-1.5">
                  {problemList.slice(0, 12).map((problem) => (
                    <li key={problem.text} className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                      <span className="min-w-0">{problem.text}</span>
                      {problem.tab !== "overview" && problem.tab !== tab ? (
                        <button type="button" className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-primary hover:underline" onClick={() => openTab(problem.tab)}>
                          {TAB_LABELS[problem.tab]}
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {problemList.length > 12 ? <p className="text-xs text-muted-foreground">…and {problemList.length - 12} more.</p> : null}
              </Callout>
            </div>
          ) : null}

          {!data && training.loading ? <PageSkeleton /> : null}

          {data ? (
            <div ref={tabsRef} className="scroll-mt-4">
              <Tabs value={tab} onValueChange={onTabChange}>
                <TabsList className="h-auto w-full justify-start gap-1 overflow-x-auto rounded-2xl p-1 lg:w-fit" aria-label="AI PM Control sections">
                  {TABS.map((item) => {
                    const Icon = item.icon;
                    const badge = badgeFor(item.id);
                    return (
                      <TabsTrigger key={item.id} value={item.id} className="relative flex-none gap-1.5 rounded-xl px-3 py-2">
                        <Icon className="h-4 w-4" aria-hidden="true" />
                        {item.label}
                        {badge ? <span className="rounded-full bg-muted px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground">{badge}</span> : null}
                        {tabProblems.has(item.id) ? <span className="h-2 w-2 rounded-full bg-destructive" aria-label="Has problems" /> : null}
                      </TabsTrigger>
                    );
                  })}
                </TabsList>

                <TabsContent value="overview" className="mt-6">
                  <TabErrorBoundary name="Overview">
                    <OverviewTab
                      checklist={checklist}
                      stats={stats}
                      ctx={ctx}
                      status={status}
                      lockedRules={lockedRules}
                      onOpenTab={openTab}
                      onPublish={openPublish}
                      canPublish={canPublish}
                    />
                  </TabErrorBoundary>
                </TabsContent>

                <TabsContent value="teach" forceMount className="mt-6 data-[state=inactive]:hidden">
                  <TabErrorBoundary name="Teach">
                    <TeachTab
                      content={content}
                      setContent={setContent}
                      ctx={ctx}
                      warnings={warnings}
                      errors={errors}
                      status={status}
                      trainingModel={data.trainingModel}
                      aiWritingOn={draftAiWriting}
                      onTeach={training.teach}
                      onStarter={training.addStarter}
                      onOpenTab={openTab}
                    />
                  </TabErrorBoundary>
                </TabsContent>

                <TabsContent value="knowledge" className="mt-6">
                  <TabErrorBoundary name="Knowledge">
                    <KnowledgeTab
                      content={content}
                      liveContent={liveContent}
                      setContent={setContent}
                      ctx={ctx}
                      warnings={warnings}
                      errors={errors}
                      problems={problems}
                      focus={knowledgeFocus}
                      onOpenTab={openTab}
                    />
                  </TabErrorBoundary>
                </TabsContent>

                <TabsContent value="messages" className="mt-6">
                  <TabErrorBoundary name="Messages">
                    <MessagesTab
                      messages={content.messages}
                      liveMessages={liveContent.messages}
                      messageLocks={content.messageLocks}
                      liveMessageLocks={liveContent.messageLocks}
                      setContent={setContent}
                      ctx={ctx}
                      errors={errors}
                      focusKeys={focusKeys}
                      onClearFocus={() => setFocusKeys(null)}
                    />
                  </TabErrorBoundary>
                </TabsContent>

                <TabsContent value="rules" className="mt-6">
                  <TabErrorBoundary name="Rules">
                    <RulesTab settings={content.settings} liveSettings={liveContent.settings} setContent={setContent} ctx={ctx} errors={errors} />
                  </TabErrorBoundary>
                </TabsContent>

                {labVisited || tab === "lab" ? (
                  <TabsContent value="lab" forceMount className="mt-6 data-[state=inactive]:hidden">
                    <TabErrorBoundary name="The Test lab">
                      <Suspense fallback={<LabFallback />}>
                        <ScenarioLab content={content} data={data} authFetch={authFetch} apiBase={TRAINING_API} onOpenTab={openTab} onRun={markLabTested} />
                      </Suspense>
                    </TabErrorBoundary>
                  </TabsContent>
                ) : null}

                <TabsContent value="history" className="mt-6">
                  <TabErrorBoundary name="History">
                    <HistoryTab
                      versions={versions}
                      available={training.available}
                      draftMeta={training.draftMeta}
                      matchesLive={training.matchesLive}
                      editorContent={content}
                      setContent={setContent}
                      ctx={ctx}
                      getVersion={training.getVersion}
                      onRollback={training.rollback}
                      busy={training.saving}
                    />
                  </TabErrorBoundary>
                </TabsContent>
              </Tabs>
            </div>
          ) : null}
        </div>
      </div>

      <PublishDialog
        open={publishOpen}
        onOpenChange={setPublishOpen}
        diff={publishDiff}
        nextVersion={Math.max(Number(versions[0]?.version) || 0, Number(live?.version) || 0) + 1}
        errors={errors}
        warnings={warnings}
        services={ctx.services}
        onPublish={publish}
      />

      <AlertDialog open={Boolean(confirm)} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirm?.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={cn(confirm?.action === "Discard draft" && "bg-destructive text-white hover:bg-destructive/90")}
              onClick={() => {
                const run = confirm?.run;
                setConfirm(null);
                if (run) void run();
              }}
            >
              {confirm?.action}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdminLayout>
  );
}
