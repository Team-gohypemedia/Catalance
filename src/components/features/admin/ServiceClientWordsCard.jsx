// Admin → Services → a service → "Words clients use" (round 6, R4).
// The words and phrases clients type for this service ("app", "android app", "gym app", "ऐप"). The WhatsApp
// bot picks the service when a message has one of them (and the service's own name). A service the team
// never saved shows its built-in words; saving an empty box goes back to them.
// Every save keeps a copy in History; Restore puts one back.
// API: GET/PUT /admin/service-words/:slug, POST /admin/service-words/:slug/restore
// (backend/src/routes/admin-service-words.routes.js).

import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useState } from "react";
import { toast } from "sonner";
import History from "lucide-react/dist/esm/icons/history";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import MessageSquareText from "lucide-react/dist/esm/icons/message-square-text";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw";
import Save from "lucide-react/dist/esm/icons/save";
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
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/shared/context/AuthContext";

const API = "/admin/service-words";

const formatDateTime = (value) => {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

/** The box's text as the server will keep it: one per line, trimmed, lower case, no repeats. */
const wordsFromText = (text) => {
  const seen = new Set();
  return String(text || "")
    .split(/[\n,;]+/)
    .map((word) => word.replace(/\s+/g, " ").trim().toLowerCase())
    .filter((word) => word.length >= 2 && !seen.has(word) && seen.add(word));
};

const ServiceClientWordsCard = forwardRef(({ serviceId, serviceName = "" }, ref) => {
  const { authFetch } = useAuth();
  const [state, setState] = useState(null);
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [restoring, setRestoring] = useState(null);

  const path = `${API}/${encodeURIComponent(serviceId || "")}`;

  const apply = useCallback((data) => {
    if (!data) return;
    setState(data);
    setText((data.words || []).join("\n"));
  }, []);

  const request = useCallback(
    async (url, options = {}) => {
      const response = await authFetch(url, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
      const json = await response.json().catch(() => null);
      if (!response.ok) throw new Error(json?.message || "Could not load or save the words clients use.");
      return json?.data || null;
    },
    [authFetch],
  );

  useEffect(() => {
    if (!serviceId) return undefined;
    let cancelled = false;
    setLoading(true);
    request(path)
      .then((data) => {
        if (!cancelled) apply(data);
      })
      .catch((error) => {
        if (!cancelled) toast.error(error?.message || "Could not load the words clients use.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apply, path, request, serviceId]);

  const draftWords = useMemo(() => wordsFromText(text), [text]);
  const savedWords = useMemo(() => state?.words || [], [state]);
  const changed = Boolean(state) && draftWords.join("\n") !== savedWords.join("\n");

  const save = useCallback(async () => {
    if (!state) return false;
    setSaving(true);
    try {
      apply(await request(path, { method: "PUT", body: JSON.stringify({ words: draftWords }) }));
      toast.success(draftWords.length ? `Words clients use saved for ${serviceName || "this service"}` : "Back to the built-in words");
      return true;
    } catch (error) {
      toast.error(error?.message || "Could not save the words clients use.");
      return false;
    } finally {
      setSaving(false);
    }
  }, [apply, draftWords, path, request, serviceName, state]);

  // The service dialog's own Save also saves words that were changed here.
  useImperativeHandle(ref, () => ({ hasChanges: () => changed, save }), [changed, save]);

  const runRestore = async () => {
    if (!restoring) return;
    setSaving(true);
    try {
      apply(await request(`${path}/restore`, { method: "POST", body: JSON.stringify({ versionId: restoring.id }) }));
      toast.success("Restored");
      setRestoring(null);
    } catch (error) {
      toast.error(error?.message || "Could not restore.");
    } finally {
      setSaving(false);
    }
  };

  const history = state?.history || [];

  return (
    <Card className="border-border bg-card/95">
      <CardHeader className="p-5 pb-0">
        <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <MessageSquareText className="size-4 text-primary" />
              Words clients use
            </CardTitle>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              What clients type when they want this service, one word or phrase per line, in English, Hinglish or Hindi. The WhatsApp bot picks this service when a message has one of them, so &quot;I need an app for my gym&quot; finds Mobile App. Leave the box empty and save to go back to the built-in words.
            </p>
          </div>
          {state ? (
            <Badge variant={state.isDefault ? "outline" : "secondary"} className="self-start rounded-full">
              {state.isDefault ? "Built-in words" : "Saved"}
            </Badge>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-3 p-5">
        {loading && !state ? (
          <div className="flex justify-center py-4">
            <Loader2 className="size-5 animate-spin text-primary" />
          </div>
        ) : (
          <>
            <Textarea
              aria-label="Words clients use"
              value={text}
              onChange={(event) => setText(event.target.value)}
              className="min-h-[140px] resize-y font-mono text-sm"
              placeholder={"app\nmobile app\nandroid app"}
              disabled={!state}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                {draftWords.length} word{draftWords.length === 1 ? "" : "s"}
                {changed ? " · not saved yet" : state?.updatedAt ? ` · saved ${formatDateTime(state.updatedAt)}` : ""}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="rounded-lg"
                  disabled={!state || saving}
                  onClick={() => setText((state?.builtIn || []).join("\n"))}
                >
                  Use built-in words
                </Button>
                <Button type="button" size="sm" className="rounded-lg" disabled={!changed || saving} onClick={() => void save()}>
                  {saving ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Save className="mr-1 size-4" />}
                  Save words
                </Button>
                <Button type="button" variant="outline" size="sm" className="rounded-lg" onClick={() => setHistoryOpen((open) => !open)}>
                  <History className="mr-1 size-4" />
                  History
                </Button>
              </div>
            </div>
            {historyOpen ? (
              <div className="space-y-2 rounded-2xl border border-border bg-muted/20 p-4">
                <p className="text-sm font-semibold text-foreground">Earlier words</p>
                <p className="text-xs text-muted-foreground">A copy is kept before every save and restore (newest first).</p>
                {history.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No copies yet. The first one is kept the next time you save.</p>
                ) : (
                  <ul className="divide-y divide-border/60">
                    {history.map((version) => (
                      <li key={version.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                        <div className="min-w-0">
                          <p className="font-semibold text-foreground">{version.summary || "Saved words"}</p>
                          <p className="text-xs text-muted-foreground">
                            {formatDateTime(version.createdAt)}
                            {version.note ? `: ${version.note}` : ""}
                          </p>
                        </div>
                        <Button type="button" variant="outline" size="sm" className="rounded-lg" disabled={saving} onClick={() => setRestoring(version)}>
                          <RotateCcw className="mr-1 size-4" />
                          Restore
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
          </>
        )}
      </CardContent>

      <AlertDialog open={Boolean(restoring)} onOpenChange={(open) => (!open && !saving ? setRestoring(null) : null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restore &quot;{restoring?.summary || "these words"}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>
              Goes back to the copy kept on {formatDateTime(restoring?.createdAt)}. The current words are kept in History first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={saving}
              onClick={(event) => {
                event.preventDefault();
                void runRestore();
              }}
            >
              {saving ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
              Restore
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
});

ServiceClientWordsCard.displayName = "ServiceClientWordsCard";

export default ServiceClientWordsCard;
