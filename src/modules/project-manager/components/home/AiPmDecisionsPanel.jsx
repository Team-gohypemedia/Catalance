// PM Home: "Decisions from the AI PM". The open decisions of the manager's projects (an admin sees all),
// oldest first, each with: open (all the decision's buttons), take over the project chat or hand it back
// to the AI, and reply to the client as the manager (project chat and WhatsApp).
// Data: GET /api/ai-pm/decisions.
import { useMemo, useState } from "react";
import PropTypes from "prop-types";
import { Link } from "react-router-dom";
import Bot from "lucide-react/dist/esm/icons/bot";
import Hand from "lucide-react/dist/esm/icons/hand";
import MessageSquare from "lucide-react/dist/esm/icons/message-square";
import Undo2 from "lucide-react/dist/esm/icons/undo-2";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { AiPmEscalationCard } from "@/modules/project-manager/components/AiPmEscalationCard";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { aiPmApi, ESCALATION_TYPE_LABELS } from "@/modules/project-manager/services/ai-pm-api";
import { pmApi } from "@/modules/project-manager/services/pm-api";
import { ageHoursOf, ageLabel, sortDecisions } from "@/shared/lib/ai-pm-decision-queue";

const PAGE = 5;
const MAX_REPLY = 900;

export function AiPmDecisionsPanel({ authFetch, onChanged }) {
  const decisions = useAsyncResource(() => aiPmApi.listDecisions(authFetch, "OPEN"), [authFetch]);
  const rows = useMemo(() => sortDecisions(Array.isArray(decisions.data) ? decisions.data : []), [decisions.data]);
  const [openId, setOpenId] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [busy, setBusy] = useState("");
  const [reply, setReply] = useState(null); // the decision being answered
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);

  const refresh = async () => {
    await decisions.refresh().catch(() => null);
    onChanged?.();
  };

  const control = async (row) => {
    setBusy(row.id);
    try {
      await aiPmApi.control(authFetch, row.projectId, row.takenOver ? "handback" : "takeover");
      toast.success(row.takenOver ? "Handed back to the AI." : "You took over the chat. The AI will not write to the client or the expert.");
      await refresh();
    } catch (error) {
      toast.error(error?.message || "That did not work. Please try again.");
    } finally {
      setBusy("");
    }
  };

  const send = async () => {
    const content = text.trim();
    if (!reply || !content) return;
    setSending(true);
    try {
      await pmApi.sendProjectMessage(authFetch, reply.projectId, content, "CLIENT");
      toast.success("Sent to the client in the project chat and on WhatsApp.");
      setReply(null);
      setText("");
    } catch (error) {
      toast.error(error?.message || "Could not send the message.");
    } finally {
      setSending(false);
    }
  };

  // Nothing to show on an older server, or before the first answer.
  if (!decisions.data && !decisions.error) return null;

  return (
    <Card className="rounded-3xl border border-border/60 shadow-xs">
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
          <span className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-primary" aria-hidden="true" />
            Decisions from the AI PM
            {rows.length ? <span className="text-sm font-normal text-muted-foreground">({rows.length})</span> : null}
          </span>
          <Link to="/project-manager/ai-pm" className="text-xs font-medium text-primary hover:underline">
            Open the AI PM page
          </Link>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {decisions.error && !rows.length ? (
          <p className="text-sm text-rose-600">{decisions.error.message || "Could not load the decisions."}</p>
        ) : !rows.length ? (
          <p className="text-sm text-muted-foreground">Nothing waiting for you from the AI PM.</p>
        ) : (
          rows.slice(0, shown).map((row) => {
            const open = openId === row.id;
            return (
              <div key={row.id} className="space-y-2 rounded-2xl border border-border/60 bg-muted/20 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-foreground">{row.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {row.projectTitle || "Project"} · {ESCALATION_TYPE_LABELS[row.type] || row.type} · waiting {ageLabel(ageHoursOf(row))}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {row.takenOver ? (
                      <Badge variant="outline" className="border-blue-300 bg-blue-100 text-blue-700">
                        Taken over
                      </Badge>
                    ) : null}
                    <Button type="button" size="sm" className="h-8 rounded-full text-xs" aria-expanded={open} onClick={() => setOpenId(open ? "" : row.id)}>
                      {open ? "Hide" : "Open"}
                    </Button>
                    <Button type="button" size="sm" variant="outline" className="h-8 rounded-full text-xs" disabled={busy === row.id || !row.projectId} onClick={() => control(row)}>
                      {row.takenOver ? <Undo2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> : <Hand className="mr-1 h-3.5 w-3.5" aria-hidden="true" />}
                      {row.takenOver ? "Hand back to the AI" : "Take over the chat"}
                    </Button>
                    <Button type="button" size="sm" variant="outline" className="h-8 rounded-full text-xs" disabled={!row.projectId} onClick={() => { setReply(row); setText(""); }}>
                      <MessageSquare className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                      Reply as the manager
                    </Button>
                  </div>
                </div>
                {open ? <AiPmEscalationCard escalation={row} authFetch={authFetch} showProject onResolved={refresh} /> : null}
              </div>
            );
          })
        )}
        {rows.length > shown ? (
          <Button type="button" variant="outline" className="w-full rounded-full text-xs" onClick={() => setShown((value) => value + PAGE)}>
            Show more ({rows.length - shown} left)
          </Button>
        ) : null}
      </CardContent>

      <Dialog open={Boolean(reply)} onOpenChange={(value) => (!value && !sending ? setReply(null) : null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reply to the client</DialogTitle>
            <DialogDescription>
              {reply?.projectTitle || "Project"}. Your words go to the client in the project chat and on WhatsApp. The decision stays open.
            </DialogDescription>
          </DialogHeader>
          <Textarea value={text} onChange={(event) => setText(event.target.value)} rows={5} maxLength={MAX_REPLY} aria-label="Your message to the client" placeholder="Write your reply to the client." />
          <DialogFooter>
            <Button type="button" variant="outline" className="rounded-full" disabled={sending} onClick={() => setReply(null)}>
              Cancel
            </Button>
            <Button type="button" className="rounded-full" disabled={sending || !text.trim()} onClick={send}>
              {sending ? "Sending..." : "Send"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

AiPmDecisionsPanel.propTypes = {
  authFetch: PropTypes.func.isRequired,
  onChanged: PropTypes.func,
};

export default AiPmDecisionsPanel;
