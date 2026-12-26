import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { NotebookPen, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { clean, itemErrorsFor, newId } from "./control-utils";
import { Callout, CharCount, EmptyState, TextArea } from "./parts";
import KnowledgeItem from "./KnowledgeItem";

const stripLabel = (text) => String(text).replace(/^Note \d+(?: \(".*?"\))?:\s*/, "").replace(/^./, (letter) => letter.toUpperCase());

export default function NotesEditor({ notes, liveNotes = [], setContent, limits, warnings, errors, problems, focus = null }) {
  const [open, setOpen] = useState(() => new Set(focus?.id ? [focus.id] : []));
  const [focusId, setFocusId] = useState(null);

  // Opened from the Test lab: show this note and scroll to it.
  useEffect(() => {
    if (!focus?.id) return;
    setOpen((existing) => new Set(existing).add(focus.id));
    window.requestAnimationFrame(() => document.getElementById(`note-${focus.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }, [focus]);

  const warningById = useMemo(() => new Map(warnings.filter((warning) => warning?.type === "note").map((warning) => [warning.id, warning])), [warnings]);
  const liveById = useMemo(() => new Map(liveNotes.map((note) => [note.id, note])), [liveNotes]);
  const problemsById = useMemo(() => {
    const map = new Map();
    for (const problem of problems) {
      if (problem.target?.type !== "note") continue;
      map.set(problem.target.id, [...(map.get(problem.target.id) || []), stripLabel(problem.text)]);
    }
    return map;
  }, [problems]);

  const statusOf = (note) => {
    if (!clean(note.title) && !clean(note.text)) return null;
    const live = liveById.get(note.id);
    if (!live) return "new";
    return clean(live.title) !== clean(note.title) || clean(live.text) !== clean(note.text) ? "changed" : null;
  };

  const toggle = (id) =>
    setOpen((existing) => {
      const next = new Set(existing);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const updateNote = (id, patch) => setContent((existing) => ({ ...existing, notes: existing.notes.map((note) => (note.id === id ? { ...note, ...patch } : note)) }));

  const addNote = () => {
    const id = newId("note");
    setContent((existing) => ({ ...existing, notes: [{ id, title: "", text: "" }, ...existing.notes] }));
    setOpen((existing) => new Set(existing).add(id));
    setFocusId(id);
  };

  const removeNote = (note, index) => {
    setContent((existing) => ({ ...existing, notes: existing.notes.filter((item) => item.id !== note.id) }));
    if (!clean(note.title) && !clean(note.text)) return;
    toast("Note deleted.", {
      action: {
        label: "Undo",
        onClick: () =>
          setContent((existing) => {
            if (existing.notes.some((item) => item.id === note.id)) return existing;
            const next = [...existing.notes];
            next.splice(Math.min(index, next.length), 0, note);
            return { ...existing, notes: next };
          }),
      },
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-muted-foreground">
          {notes.length} of {limits.notes} notes. Longer knowledge: how Catalance works, the review process, what a good update looks like. The AI PM
          uses the parts that match a question.
        </p>
        <Button onClick={addNote} disabled={notes.length >= limits.notes} className="h-9 shrink-0">
          <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Add note
        </Button>
      </div>

      {!notes.length ? (
        <EmptyState
          icon={NotebookPen}
          title="No notes yet"
          action={
            <Button size="sm" onClick={addNote}>
              <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Add the first note
            </Button>
          }
        >
          Paste the things a new project manager would read in their first week: how a project runs at Catalance, how approvals and change rounds
          work, what experts are expected to share each day.
        </EmptyState>
      ) : null}

      <div className="space-y-2">
        {notes.map((note, index) => {
          const warning = warningById.get(note.id);
          const issues = [...new Set([...itemErrorsFor("note", index, errors), ...(problemsById.get(note.id) || [])])];
          const words = clean(note.text) ? clean(note.text).split(/\s+/).length : 0;
          return (
            <KnowledgeItem
              key={note.id}
              id={`note-${note.id}`}
              open={open.has(note.id)}
              onToggle={() => toggle(note.id)}
              title={clean(note.title)}
              placeholder="New note"
              preview={words ? `${words.toLocaleString()} words · ${clean(note.text).slice(0, 140)}` : ""}
              warning={Boolean(warning)}
              invalid={issues.length > 0}
              status={statusOf(note)}
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor={`note-t-${note.id}`}>Title</Label>
                  <CharCount value={note.title} max={limits.noteTitle} />
                </div>
                <Input
                  id={`note-t-${note.id}`}
                  value={note.title}
                  onChange={(event) => updateNote(note.id, { title: event.target.value })}
                  placeholder="How a project runs at Catalance"
                  autoFocus={focusId === note.id}
                  aria-invalid={issues.some((issue) => /title/i.test(issue)) || undefined}
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor={`note-x-${note.id}`}>Text</Label>
                  <CharCount value={note.text} max={limits.noteText} />
                </div>
                <TextArea
                  id={`note-x-${note.id}`}
                  value={note.text}
                  onChange={(event) => updateNote(note.id, { text: event.target.value })}
                  placeholder="Paste or write the text here. Headings and lists are fine."
                  rows={10}
                  aria-invalid={issues.some((issue) => /text/i.test(issue)) || undefined}
                  className="max-h-[60vh] resize-y leading-relaxed"
                />
              </div>
              {warning ? (
                <Callout tone="warning" title="Parts of this note are skipped">
                  <p>{warning.message}</p>
                </Callout>
              ) : null}
              {issues.map((issue) => (
                <p key={issue} className="text-xs font-medium text-destructive">
                  {issue}
                </p>
              ))}
              <div className="flex justify-end">
                <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => removeNote(note, index)}>
                  <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  Delete
                </Button>
              </div>
            </KnowledgeItem>
          );
        })}
      </div>
    </div>
  );
}
