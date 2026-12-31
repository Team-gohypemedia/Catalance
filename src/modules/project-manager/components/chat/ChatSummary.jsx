// The two lines at the top of a project chat, for the PM only: line 1 is facts (status, who we wait on,
// late tasks, open issues), line 2 says where the problem is (written by the AI when its sentence passed
// the server's checks, marked "AI"; else made from the facts). The server caches it, so loading it is
// cheap. Shows nothing when the summary cannot be loaded.
import { useEffect, useState } from "react";
import PropTypes from "prop-types";
import { useAuth } from "@/shared/context/AuthContext";
import { pmChatApi } from "@/modules/project-manager/services/pm-chat-api";
import { cn } from "@/shared/lib/utils";

export function ChatSummary({ projectId, refreshKey = "", className = "" }) {
  const { authFetch } = useAuth();
  const [state, setState] = useState({ projectId: "", summary: null, loading: false });

  useEffect(() => {
    if (!projectId) {
      setState({ projectId: "", summary: null, loading: false });
      return undefined;
    }
    let cancelled = false;
    // A reload of the same chat keeps the lines on screen; another chat starts empty.
    setState((previous) => ({
      projectId,
      summary: previous.projectId === projectId ? previous.summary : null,
      loading: true,
    }));
    pmChatApi
      .getChatSummary(authFetch, projectId)
      .then((summary) => {
        if (!cancelled) setState({ projectId, summary, loading: false });
      })
      .catch(() => {
        if (!cancelled) setState((previous) => ({ projectId, summary: previous.projectId === projectId ? previous.summary : null, loading: false }));
      });
    return () => {
      cancelled = true;
    };
  }, [authFetch, projectId, refreshKey]);

  const summary = state.projectId === projectId ? state.summary : null;

  if (!summary) {
    if (!state.loading || !projectId) return null;
    return (
      <div className={cn("shrink-0 space-y-1.5 border-b border-border bg-muted/30 px-4 py-2.5 sm:px-6", className)} role="status" aria-label="Loading the chat summary">
        <div className="h-3 w-2/3 animate-pulse rounded bg-muted" />
        <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
      </div>
    );
  }

  const [facts, problem] = summary.lines;
  return (
    <section aria-label="Chat summary" className={cn("shrink-0 border-b border-border bg-muted/30 px-4 py-2.5 sm:px-6", className)}>
      <p className="text-xs font-semibold text-foreground break-words">{facts}</p>
      {problem ? (
        <p className="mt-0.5 flex items-start gap-1.5 text-xs text-muted-foreground">
          {summary.source === "AI" ? (
            <span
              className="mt-px inline-flex shrink-0 items-center rounded-full border border-border bg-card px-1.5 text-[10px] font-semibold leading-4 text-foreground"
              title="Written by AI from the last messages and the facts. Check before acting."
            >
              AI
            </span>
          ) : null}
          <span className="min-w-0 break-words">{problem}</span>
        </p>
      ) : null}
    </section>
  );
}

ChatSummary.propTypes = {
  projectId: PropTypes.string,
  // Loads the summary again when it changes (pass the last message id).
  refreshKey: PropTypes.string,
  className: PropTypes.string,
};

export default ChatSummary;
