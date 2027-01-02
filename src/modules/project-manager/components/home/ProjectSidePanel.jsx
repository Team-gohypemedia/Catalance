// The Home side panel: opens over the list (a Sheet), so the PM stays on Home. The page keeps it
// open through ?project=<id>; Esc closes it. Shows the problem, the health facts, open decisions,
// the chat summary, the last 5 messages and the actions (open, assign, take over, give back, dispute).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import PropTypes from "prop-types";
import { Link } from "react-router-dom";
import ArrowRight from "lucide-react/dist/esm/icons/arrow-right";
import Hand from "lucide-react/dist/esm/icons/hand";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import MessageSquare from "lucide-react/dist/esm/icons/message-square";
import Paperclip from "lucide-react/dist/esm/icons/paperclip";
import ShieldAlert from "lucide-react/dist/esm/icons/shield-alert";
import UserPlus from "lucide-react/dist/esm/icons/user-plus";
import { toast } from "sonner";
import { useAuth } from "@/shared/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { HealthChip } from "@/modules/project-manager/components/home/HealthChip";
import { SafeChatSummary } from "@/modules/project-manager/components/home/SafeParts";
import { GiveBackToAiButton } from "@/modules/project-manager/components/assign/GiveBackToAiButton";
import { PersonPageLink } from "@/modules/project-manager/components/people/PeopleParts"; // round 7 (S3)
import { peopleLinksOf } from "@/modules/project-manager/services/pm-people-api"; // round 7 (S3)
import { pmHomeApi } from "@/modules/project-manager/services/pm-home-api";
import { aiPmApi } from "@/modules/project-manager/services/ai-pm-api";
import {
  decisionView,
  healthFacts,
  lateTaskLines,
  panelLinks,
  recentMessageLines,
  resolveAiState,
  sidePanelActions,
} from "@/modules/project-manager/lib/pm-home-panel";
import { expertLoadWarning, isViewerPm, managedByText, unreadText } from "@/modules/project-manager/lib/pm-home";
import { ExpertLoadChip } from "@/modules/project-manager/components/home/HomeProjectList"; // round 7 (S1)

const Section = ({ title, children }) => (
  <section className="space-y-2">
    <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
    {children}
  </section>
);

Section.propTypes = { title: PropTypes.string.isRequired, children: PropTypes.node };

// Loads the project's health and the AI PM list while the panel is open. Data for another
// project is never shown; the last data stays while the panel slides away.
const usePanelData = (authFetch, projectId, open) => {
  const [state, setState] = useState({ forId: null, loading: false, error: null, detail: null, aiList: null });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!projectId || !open) return undefined;
    let cancelled = false;
    setState((previous) =>
      previous.forId === projectId
        ? { ...previous, loading: true, error: null }
        : { forId: projectId, loading: true, error: null, detail: null, aiList: null }
    );
    Promise.all([
      pmHomeApi.getProjectHealth(authFetch, projectId),
      // Only to know whether the AI runs the project; Home works without it.
      aiPmApi.listProjects(authFetch).catch(() => null),
    ])
      .then(([detail, aiList]) => {
        if (!cancelled) setState({ forId: projectId, loading: false, error: null, detail, aiList: Array.isArray(aiList) ? aiList : null });
      })
      .catch((error) => {
        if (!cancelled) setState({ forId: projectId, loading: false, error, detail: null, aiList: null });
      });
    return () => {
      cancelled = true;
    };
  }, [authFetch, projectId, open, reloadKey]);

  const reload = useCallback(() => setReloadKey((key) => key + 1), []);
  const mine = state.forId === projectId;
  return {
    loading: mine ? state.loading : Boolean(projectId),
    error: mine ? state.error : null,
    detail: mine ? state.detail : null,
    aiList: mine ? state.aiList : null,
    reload,
  };
};

export const ProjectSidePanel = ({ projectId: openId, row: openRow, viewerId, reloadSignal, onClose, onAssign, onChanged }) => {
  const { authFetch } = useAuth();
  const open = Boolean(openId);
  // Keep showing the last project while the panel slides closed.
  const lastRef = useRef({ id: openId, row: openRow });
  if (openId) lastRef.current = { id: openId, row: openRow || (lastRef.current.id === openId ? lastRef.current.row : null) };
  const projectId = openId || lastRef.current.id || "";
  const row = openId ? openRow : lastRef.current.row;
  const { loading, error, detail, aiList, reload } = usePanelData(authFetch, projectId, open);
  const [takingOver, setTakingOver] = useState(false);

  // The page bumps reloadSignal after an assign, so the panel shows the new PM.
  useEffect(() => {
    if (reloadSignal) reload();
  }, [reloadSignal, reload]);

  const current = detail;
  const health = current?.health || row?.health || null;
  const title = String(current?.project?.title || current?.title || row?.title || "").trim() || "Project";
  const clientName = String(current?.client?.name || row?.client?.name || "").trim();
  const expertName = String(current?.expert?.name || row?.expert?.name || "").trim();
  // round 7 (S3): the names open the client's and the expert's pages.
  const people = peopleLinksOf({ client: current?.client || row?.client, expert: current?.expert || row?.expert });
  const manager = current?.manager || row?.manager || null;
  const viewerIsPm = isViewerPm({ manager, health }, viewerId);

  const facts = useMemo(() => healthFacts(health, { viewerIsPm }), [health, viewerIsPm]);
  const lateTasks = useMemo(() => lateTaskLines(health), [health]);
  const decisions = useMemo(
    () => (Array.isArray(current?.decisions) ? current.decisions : []).map((decision) => decisionView(decision)),
    [current?.decisions]
  );
  const messages = useMemo(() => recentMessageLines(current?.recentMessages), [current?.recentMessages]);
  const aiState = useMemo(() => resolveAiState({ health, aiList, projectId }), [health, aiList, projectId]);
  // Take over and Give back wait for the project's own data, so they do not flash on and off.
  const actions = sidePanelActions({ projectId, health, aiState: detail ? aiState : null });
  const links = panelLinks(projectId);
  const problem = String(current?.problem || health?.reason || "").trim();
  const unread = unreadText(row?.unreadMessages);
  // round 7 (S1): the expert is at or over the limit the admin set.
  const expertLoad = expertLoadWarning(row?.expertLoad);

  const afterChange = () => {
    reload();
    onChanged?.();
  };

  const handleTakeOver = async () => {
    if (takingOver) return;
    setTakingOver(true);
    try {
      const result = await pmHomeApi.takeOver(authFetch, projectId);
      toast.success(result?.message || "You took over. The AI will send nothing until you give it back.");
      afterChange();
    } catch (err) {
      toast.error(err?.message || "Could not take over this project.");
    } finally {
      setTakingOver(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={(next) => (next ? null : onClose())}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto p-0 sm:max-w-xl">
        <SheetHeader className="space-y-2 border-b border-border/60 p-5 pr-12">
          <div className="flex flex-wrap items-center gap-2">
            {health ? <HealthChip status={health.status} /> : null}
            {unread ? <span className="text-xs font-medium text-primary">{unread}</span> : null}
          </div>
          <SheetTitle className="text-lg leading-snug">{title}</SheetTitle>
          <SheetDescription>
            {clientName ? (
              <>
                Client: <PersonPageLink href={people.client} className="text-foreground">{clientName}</PersonPageLink>
              </>
            ) : (
              "Client not known"
            )}
            {" · "}
            {expertName ? (
              <>
                Expert: <PersonPageLink href={people.expert} className="text-foreground">{expertName}</PersonPageLink>
              </>
            ) : (
              "No expert yet"
            )}
          </SheetDescription>
          <ExpertLoadChip load={expertLoad} className="w-fit" />
        </SheetHeader>

        <div className="space-y-6 p-5">
          {problem ? (
            <Section title="The problem">
              <p className="rounded-2xl bg-muted/50 px-4 py-3 text-sm text-foreground">{problem}</p>
            </Section>
          ) : null}

          {facts.length ? (
            <Section title="Facts">
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
                {facts.map((fact) => (
                  <div key={fact.label} className="contents">
                    <dt className="text-muted-foreground">{fact.label}</dt>
                    <dd className="text-foreground">{fact.value}</dd>
                  </div>
                ))}
              </dl>
              {lateTasks.length ? (
                <ul className="mt-2 space-y-1 rounded-2xl border border-amber-200 bg-amber-50/60 px-4 py-3 text-sm dark:border-amber-500/30 dark:bg-amber-500/10">
                  {lateTasks.map((task, index) => (
                    <li key={`${task.title}-${index}`} className="text-foreground">
                      {task.title}
                      <span className="text-muted-foreground"> · due {task.due} · {task.who}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </Section>
          ) : null}

          {loading && !detail ? (
            <div className="space-y-3" aria-busy="true">
              <div className="h-24 animate-pulse rounded-2xl bg-muted/60" />
              <div className="h-32 animate-pulse rounded-2xl bg-muted/60" />
            </div>
          ) : error && !detail ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/20 bg-destructive/5 px-4 py-3">
              <p className="text-sm text-foreground">Could not load this project. {error?.message || ""}</p>
              <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={reload}>
                Try again
              </Button>
            </div>
          ) : null}

          {decisions.length ? (
            <Section title="Open decisions">
              <ul className="space-y-3">
                {decisions.map((decision) => (
                  <li key={decision.id || decision.title} className="space-y-1.5 rounded-2xl border border-border/60 p-4 text-sm">
                    <p className="font-semibold text-foreground">{decision.title}</p>
                    {decision.whatHappened ? (
                      <p><span className="text-muted-foreground">What happened: </span>{decision.whatHappened}</p>
                    ) : null}
                    {decision.triedSoFar ? (
                      <p><span className="text-muted-foreground">What was tried: </span>{decision.triedSoFar}</p>
                    ) : null}
                    {decision.decisionNeeded ? (
                      <p><span className="text-muted-foreground">What is needed: </span>{decision.decisionNeeded}</p>
                    ) : null}
                    {decision.raised ? <p className="text-xs text-muted-foreground">Raised {decision.raised}</p> : null}
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          <SafeChatSummary projectId={projectId || undefined} />

          {detail ? (
            <Section title="Last messages">
              {messages.length ? (
                <ul className="space-y-2">
                  {messages.map((message, index) => (
                    <li key={message.id || index} className="rounded-2xl border border-border/60 px-4 py-2.5">
                      <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs">
                        <span className="font-semibold text-foreground">{message.who}</span>
                        <span className="text-muted-foreground">{message.when}</span>
                      </p>
                      {message.text ? <p className="mt-1 line-clamp-3 whitespace-pre-line text-sm text-foreground">{message.text}</p> : null}
                      {message.attachment ? (
                        <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                          <Paperclip className="size-3" aria-hidden="true" />
                          {message.attachment}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No messages yet.</p>
              )}
            </Section>
          ) : null}

          <Section title="Actions">
            <div className="flex flex-wrap gap-2">
              {actions.openProject ? (
                <Button asChild size="sm" className="rounded-full">
                  <Link to={links.project}>
                    Open project
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              ) : null}
              {actions.openMessages ? (
                <Button asChild size="sm" variant="outline" className="rounded-full">
                  <Link to={links.messages}>
                    <MessageSquare className="size-4" aria-hidden="true" />
                    Open messages
                  </Link>
                </Button>
              ) : null}
              {/* round 7 (S3): only an admin gets onAssign */}
              {actions.assignPm && onAssign ? (
                <Button type="button" size="sm" variant="outline" className="rounded-full" onClick={onAssign}>
                  <UserPlus className="size-4" aria-hidden="true" />
                  Assign human PM
                </Button>
              ) : null}
              {actions.takeOver ? (
                <Button type="button" size="sm" variant="outline" className="rounded-full" disabled={takingOver} onClick={handleTakeOver}>
                  {takingOver ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Hand className="size-4" aria-hidden="true" />}
                  {takingOver ? "Taking over..." : "Take over"}
                </Button>
              ) : null}
              {actions.giveBack ? <GiveBackToAiButton projectId={projectId} onDone={afterChange} /> : null}
              {actions.openDispute ? (
                <Button asChild size="sm" variant="outline" className="rounded-full border-rose-300 text-rose-800 dark:border-rose-500/40 dark:text-rose-300">
                  <Link to={links.dispute}>
                    <ShieldAlert className="size-4" aria-hidden="true" />
                    Open dispute
                  </Link>
                </Button>
              ) : null}
            </div>
            {manager || health?.managedBy ? (
              <p className="text-xs text-muted-foreground">Managed by: {managedByText({ manager, health }, viewerId)}</p>
            ) : null}
          </Section>
        </div>
      </SheetContent>
    </Sheet>
  );
};

ProjectSidePanel.propTypes = {
  projectId: PropTypes.string,
  row: PropTypes.object,
  viewerId: PropTypes.string,
  reloadSignal: PropTypes.number,
  onClose: PropTypes.func.isRequired,
  onAssign: PropTypes.func, // round 7 (S3): only for an admin
  onChanged: PropTypes.func,
};

export default ProjectSidePanel;
