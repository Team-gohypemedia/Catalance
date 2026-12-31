import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import ShieldAlert from "lucide-react/dist/esm/icons/shield-alert";
import CircleCheckBig from "lucide-react/dist/esm/icons/circle-check-big";
import MessageSquare from "lucide-react/dist/esm/icons/message-square";
import BriefcaseBusiness from "lucide-react/dist/esm/icons/briefcase-business";
import UserSearch from "lucide-react/dist/esm/icons/user-search";
import ExternalLink from "lucide-react/dist/esm/icons/external-link";
import ChevronRight from "lucide-react/dist/esm/icons/chevron-right";
import { useAuth } from "@/shared/context/AuthContext";
import { PmShell } from "@/modules/project-manager/components/PmShell";
import { StatusBadge } from "@/modules/project-manager/components/StatusBadge";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { pmExtraApi } from "@/modules/project-manager/services/pm-extra-api";
import { formatDateTimeIST, timeAgo } from "@/modules/project-manager/lib/pm-plain";
import {
  DISPUTE_TABS,
  appendResolutionNote,
  disputeStatusInfo,
  groupDisputesByStatus,
  normalizeDispute,
  pickDisputeFromQuery,
} from "@/modules/project-manager/lib/pm-disputes";
import { isHttpUrl } from "@/shared/lib/pm-workspace";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/shared/lib/utils";

const MIN_NOTE_LENGTH = 5;

const TAB_EMPTY = {
  OPEN: "Nothing is open. Every reported problem has been picked up.",
  IN_PROGRESS: "Nothing is being handled right now.",
  RESOLVED: "Nothing sorted yet. Disputes you close show up here.",
};

const raisedByLine = (row) => {
  if (row.raisedByYou) return "Raised by you";
  return `Raised by ${row.raisedByName}${row.raisedByRole ? ` (${row.raisedByRole.toLowerCase()})` : ""}`;
};

const DisputeStatusBadge = ({ status }) => {
  const info = disputeStatusInfo(status);
  return <StatusBadge status={info.key} label={info.label} tone={info.tone} help={info.help} />;
};

const DetailBlock = ({ title, children }) => (
  <section className="space-y-1.5">
    <h3 className="text-xs font-semibold text-muted-foreground">{title}</h3>
    {children}
  </section>
);

const DisputeSheet = ({ row, open, onOpenChange, busy, onSetStatus, onSort }) => {
  const [sorting, setSorting] = useState(false);
  const [note, setNote] = useState("");

  // A fresh form for each dispute.
  useEffect(() => {
    setSorting(false);
    setNote("");
  }, [row?.id]);

  if (!row) return null;
  const trimmed = note.trim();
  const noteTooShort = trimmed.length < MIN_NOTE_LENGTH;
  const isOpen = row.status === "OPEN";
  const isHandling = row.status === "IN_PROGRESS";
  const isSorted = row.status === "RESOLVED";

  const submitSort = async (event) => {
    event.preventDefault();
    if (noteTooShort) return;
    const done = await onSort(row, trimmed);
    if (done) {
      setSorting(false);
      setNote("");
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-[min(100vw,32rem)] gap-0 p-0 sm:max-w-[32rem]">
        <SheetHeader className="border-b border-border p-5 pr-12">
          <div className="mb-1">
            <DisputeStatusBadge status={row.status} />
          </div>
          <SheetTitle className="text-lg leading-snug">{row.projectTitle}</SheetTitle>
          <SheetDescription>
            {raisedByLine(row)}
            {row.createdAt ? ` on ${formatDateTimeIST(row.createdAt)} (${timeAgo(row.createdAt)})` : ""}
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          <p className="rounded-2xl bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
            {disputeStatusInfo(row.status).help}
          </p>

          <DetailBlock title="What it is about">
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
              {row.description || "No details were given."}
            </p>
          </DetailBlock>

          <DetailBlock title="People">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Client</dt>
              <dd className="text-foreground">{row.clientName || "Not known"}</dd>
              <dt className="text-muted-foreground">Expert</dt>
              <dd className="text-foreground">{row.expertName || "No expert yet"}</dd>
              <dt className="text-muted-foreground">Handled by</dt>
              <dd className="text-foreground">{row.managerName || "Nobody yet"}</dd>
            </dl>
          </DetailBlock>

          {row.meetingDate || row.meetingLink ? (
            <DetailBlock title="Meeting about this">
              <p className="text-sm text-foreground">
                {row.meetingDate ? formatDateTimeIST(row.meetingDate) : "No time set"}
              </p>
              {isHttpUrl(row.meetingLink) ? (
                <a
                  href={row.meetingLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
                >
                  Join the meeting
                  <ExternalLink className="size-3.5" aria-hidden="true" />
                </a>
              ) : null}
            </DetailBlock>
          ) : null}

          {row.resolutionNotes ? (
            <DetailBlock title="Notes so far">
              <p className="whitespace-pre-wrap break-words rounded-2xl border border-border px-4 py-3 text-sm leading-relaxed text-foreground">
                {row.resolutionNotes}
              </p>
            </DetailBlock>
          ) : null}

          <DetailBlock title="Talk to both sides">
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline" size="sm" className="rounded-full">
                <Link to={`/project-manager/messages?projectId=${encodeURIComponent(row.projectId)}`}>
                  <MessageSquare className="size-4" aria-hidden="true" />
                  Message both
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm" className="rounded-full">
                <Link to={`/project-manager/projects/${encodeURIComponent(row.projectId)}`}>
                  <BriefcaseBusiness className="size-4" aria-hidden="true" />
                  Open project
                </Link>
              </Button>
              {row.expertName && !isSorted ? (
                <Button asChild variant="ghost" size="sm" className="rounded-full">
                  <Link to={`/project-manager/projects/${encodeURIComponent(row.projectId)}?changeExpert=1`}>
                    <UserSearch className="size-4" aria-hidden="true" />
                    Change the expert
                  </Link>
                </Button>
              ) : null}
            </div>
          </DetailBlock>

          {sorting ? (
            <form onSubmit={submitSort} className="space-y-2 rounded-2xl border border-border p-4">
              <label htmlFor="dispute-note" className="text-sm font-medium text-foreground">
                What did you agree? <span className="font-normal text-muted-foreground">(required)</span>
              </label>
              <Textarea
                id="dispute-note"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                className="min-h-24"
                placeholder="For example: The expert delivers part 2 by Friday and the client keeps the same price."
                aria-describedby="dispute-note-help"
                autoFocus
              />
              <p id="dispute-note-help" className="text-xs text-muted-foreground">
                Saved on the dispute: the admin team and whoever raised it can read it. Earlier notes are kept.
              </p>
              <div className="flex flex-wrap justify-end gap-2 pt-1">
                <Button type="button" variant="ghost" className="rounded-full" onClick={() => setSorting(false)} disabled={Boolean(busy)}>
                  Cancel
                </Button>
                <Button type="submit" className="rounded-full" disabled={noteTooShort || Boolean(busy)}>
                  {busy === "RESOLVED" ? "Saving…" : "Save and mark as sorted"}
                </Button>
              </div>
            </form>
          ) : null}
        </div>

        {!sorting ? (
          <SheetFooter className="flex-row flex-wrap justify-end gap-2 border-t border-border p-4">
            {isOpen ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-full"
                  disabled={Boolean(busy)}
                  onClick={() => setSorting(true)}
                >
                  Mark as sorted
                </Button>
                <Button
                  type="button"
                  className="rounded-full"
                  disabled={Boolean(busy)}
                  onClick={() => onSetStatus(row, "IN_PROGRESS")}
                >
                  {busy === "IN_PROGRESS" ? "Saving…" : "Mark as being handled"}
                </Button>
              </>
            ) : null}
            {isHandling ? (
              <Button type="button" className="rounded-full" disabled={Boolean(busy)} onClick={() => setSorting(true)}>
                Mark as sorted
              </Button>
            ) : null}
            {isSorted ? (
              <Button
                type="button"
                variant="outline"
                className="rounded-full"
                disabled={Boolean(busy)}
                onClick={() => onSetStatus(row, "IN_PROGRESS")}
              >
                {busy === "IN_PROGRESS" ? "Saving…" : "Not sorted after all? Reopen"}
              </Button>
            ) : null}
          </SheetFooter>
        ) : null}
      </SheetContent>
    </Sheet>
  );
};

const DisputeRow = ({ row, onOpen }) => (
  <li>
    <button
      type="button"
      onClick={() => onOpen(row)}
      aria-haspopup="dialog"
      className="flex w-full items-start gap-4 px-5 py-4 text-left outline-none transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="truncate text-sm font-semibold text-foreground">{row.projectTitle}</p>
          <DisputeStatusBadge status={row.status} />
        </div>
        <p className="line-clamp-2 text-sm text-foreground/90">{row.summary || "No details were given."}</p>
        <p className="text-xs text-muted-foreground">
          {raisedByLine(row)}
          {row.createdAt ? ` · ${timeAgo(row.createdAt)}` : ""}
        </p>
      </div>
      <ChevronRight className="mt-1 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </button>
  </li>
);

const DisputesPage = () => {
  const { authFetch, user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data, setData, loading, error, refresh, silentRefresh } = useAsyncResource(
    () => pmExtraApi.listDisputes(authFetch),
    [authFetch]
  );
  const [tab, setTab] = useState("OPEN");
  const [selectedId, setSelectedId] = useState(null);
  const [busy, setBusy] = useState(null);
  const [queryMiss, setQueryMiss] = useState(false);
  const handledQueryRef = useRef("");

  const rows = useMemo(
    () => (Array.isArray(data) ? data : []).map((dispute) => normalizeDispute(dispute, { viewerId: user?.id })),
    [data, user?.id]
  );
  const groups = useMemo(() => groupDisputesByStatus(rows), [rows]);
  const selected = rows.find((row) => row.id === selectedId) || null;
  const visibleRows = groups[tab] || [];

  // ?id= (from a notification) or ?projectId= (from Home) opens that dispute.
  const queryId = searchParams.get("id") || "";
  const queryProjectId = searchParams.get("projectId") || "";
  useEffect(() => {
    if (!Array.isArray(data)) return;
    const key = `${queryId}|${queryProjectId}`;
    if ((!queryId && !queryProjectId) || handledQueryRef.current === key) return;
    handledQueryRef.current = key;
    const match = pickDisputeFromQuery(rows, { id: queryId, projectId: queryProjectId });
    if (match) {
      setTab(match.status);
      setSelectedId(match.id);
      setQueryMiss(false);
    } else {
      setQueryMiss(true);
    }
  }, [data, rows, queryId, queryProjectId]);

  const closeSheet = useCallback(() => {
    setSelectedId(null);
    // The same link opened again later (a second click on a notification) opens it again.
    handledQueryRef.current = "";
    if (queryId || queryProjectId) {
      setSearchParams((current) => {
        const next = new URLSearchParams(current);
        next.delete("id");
        next.delete("projectId");
        return next;
      });
    }
  }, [queryId, queryProjectId, setSearchParams]);

  const applyUpdate = useCallback(
    async (row, changes, successText) => {
      setBusy(changes.status);
      try {
        const updated = await pmExtraApi.updateDispute(authFetch, row.id, changes);
        // PATCH answers the dispute without its project and people, so keep those from the list.
        setData((current) =>
          (Array.isArray(current) ? current : []).map((dispute) =>
            dispute.id === row.id ? { ...dispute, ...(updated || {}), ...changes } : dispute
          )
        );
        setTab(changes.status);
        toast.success(successText);
        silentRefresh().catch(() => null);
        return true;
      } catch (updateError) {
        toast.error(updateError?.message || "Could not save. Please try again.");
        return false;
      } finally {
        setBusy(null);
      }
    },
    [authFetch, setData, silentRefresh]
  );

  const handleSetStatus = useCallback(
    (row, status) =>
      applyUpdate(
        row,
        { status },
        row.status === "RESOLVED" ? "Reopened. It is under Being handled." : "Marked as being handled."
      ),
    [applyUpdate]
  );

  const handleSort = useCallback(
    (row, note) =>
      applyUpdate(
        row,
        { status: "RESOLVED", resolutionNotes: appendResolutionNote(row.resolutionNotes, note) },
        "Marked as sorted. Your note is saved."
      ),
    [applyUpdate]
  );

  return (
    <PmShell
      title="Disputes"
      subtitle="Problems a client or expert reported on your projects."
      help="Open one to read it, talk to both sides, then mark it as sorted with a note of what you agreed."
    >
      {queryMiss ? (
        <p className="rounded-2xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground" role="status">
          There is no dispute for that link that you can see. Here are all of yours.
        </p>
      ) : null}

      <div role="tablist" aria-label="Dispute status" className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-border bg-muted/60 p-1">
        {DISPUTE_TABS.map((entry) => {
          const active = tab === entry.key;
          const count = groups[entry.key]?.length || 0;
          return (
            <button
              key={entry.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(entry.key)}
              className={cn(
                "inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-4 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                active ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {entry.label}
              <span
                className={cn(
                  "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-xs",
                  entry.key === "OPEN" && count > 0
                    ? "bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300"
                    : "bg-muted text-muted-foreground"
                )}
              >
                {loading && !data ? "–" : count}
              </span>
            </button>
          );
        })}
      </div>

      <section aria-label="Disputes">
        {loading && !data ? (
          <div className="space-y-3">
            {[1, 2, 3].map((key) => (
              <Skeleton key={key} className="h-24 w-full rounded-3xl" />
            ))}
          </div>
        ) : error && !Array.isArray(data) ? (
          <div className="rounded-3xl border border-destructive/20 bg-destructive/5 p-10 text-center">
            <h2 className="text-lg font-semibold text-foreground">Could not load your disputes</h2>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{error?.message || "Please try again."}</p>
            <Button variant="outline" className="mt-5 rounded-full" onClick={() => refresh().catch(() => null)}>
              Try again
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center rounded-3xl border border-border bg-card px-6 py-12 text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
              <CircleCheckBig className="size-6" aria-hidden="true" />
            </div>
            <p className="mt-4 max-w-md text-sm text-foreground">
              No disputes. If a client or expert reports a problem, it shows up here.
            </p>
          </div>
        ) : visibleRows.length === 0 ? (
          <div className="flex flex-col items-center rounded-3xl border border-border bg-card px-6 py-10 text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <ShieldAlert className="size-6" aria-hidden="true" />
            </div>
            <p className="mt-4 max-w-md text-sm text-muted-foreground">{TAB_EMPTY[tab]}</p>
          </div>
        ) : (
          <ul className="divide-y divide-border/60 overflow-hidden rounded-3xl border border-border bg-card shadow-xs">
            {visibleRows.map((row) => (
              <DisputeRow key={row.id} row={row} onOpen={(item) => setSelectedId(item.id)} />
            ))}
          </ul>
        )}
      </section>

      <DisputeSheet
        row={selected}
        open={Boolean(selected)}
        onOpenChange={(next) => {
          if (!next) closeSheet();
        }}
        busy={busy}
        onSetStatus={handleSetStatus}
        onSort={handleSort}
      />
    </PmShell>
  );
};

export default DisputesPage;
