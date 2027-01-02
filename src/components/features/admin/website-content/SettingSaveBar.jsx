// Save, History and Restore for one website setting (round 8, W1). Same look as the homepage content
// bar: an optional note, Discard, History (earlier copies, newest first) and Save, each save or restore
// confirmed first. The current value is always kept in History before it changes.
import { useState } from "react";
import { toast } from "sonner";
import History from "lucide-react/dist/esm/icons/history";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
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
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDateTime } from "./format";

const SettingSaveBar = ({ id, what, isChanged, onDiscard, onSave, onRestore, history = [], saveDescription, notePlaceholder = "e.g. Checked by the team" }) => {
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [confirm, setConfirm] = useState(null); // { title, description, actionLabel, onConfirm }

  const runConfirm = async () => {
    if (!confirm?.onConfirm) return;
    setSaving(true);
    try {
      await confirm.onConfirm();
    } catch (error) {
      toast.error(error?.message || `Could not save the ${what}.`);
    } finally {
      setSaving(false);
      setConfirm(null);
    }
  };

  const askSave = () =>
    setConfirm({
      title: `Save the ${what}?`,
      description: saveDescription || "The website uses the new version within a minute or two. The current version is kept in History, so this can be undone.",
      actionLabel: "Save",
      onConfirm: async () => {
        await onSave(note);
        setNote("");
        toast.success(`Saved the ${what}`);
      },
    });

  const askRestore = (version) =>
    setConfirm({
      title: "Restore this copy?",
      description: `The copy kept on ${formatDateTime(version.createdAt)} is put back. The current version is kept in History first.`,
      actionLabel: "Restore",
      onConfirm: async () => {
        await onRestore(version.id);
        toast.success(`Restored the ${what}`);
      },
    });

  return (
    <>
      <Card className="rounded-[24px] border-border shadow-sm">
        <CardContent className="flex flex-col gap-3 py-4 md:flex-row md:items-end">
          <div className="flex-1 space-y-1.5">
            <Label htmlFor={`${id}-note`} className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Why (optional)
            </Label>
            <Input id={`${id}-note`} maxLength={160} placeholder={notePlaceholder} value={note} onChange={(event) => setNote(event.target.value)} className="h-10 rounded-xl" />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="h-10 rounded-xl" disabled={!isChanged || saving} onClick={onDiscard}>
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
              <p className="text-xs text-muted-foreground">A copy is kept before every save and restore (newest first). The first copy is the default version.</p>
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
    </>
  );
};

export default SettingSaveBar;
