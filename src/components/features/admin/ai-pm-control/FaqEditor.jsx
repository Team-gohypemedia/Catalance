import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { BookOpenText, ChevronsDownUp, ChevronsUpDown, Plus, Search, Trash2, WandSparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { clean, itemErrorsFor, newId } from "./control-utils";
import { Callout, CharCount, EmptyState, TextArea } from "./parts";
import KnowledgeItem from "./KnowledgeItem";

const stripLabel = (text) => String(text).replace(/^FAQ \d+:\s*/, "").replace(/^./, (letter) => letter.toUpperCase());

export default function FaqEditor({ faqs, liveFaqs = [], setContent, limits, warnings, errors, problems, focus = null, onOpenTab }) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(() => new Set(focus?.id ? [focus.id] : []));
  const [focusId, setFocusId] = useState(null);

  // Opened from the Test lab: show this faq and scroll to it.
  useEffect(() => {
    if (!focus?.id) return;
    setOpen((existing) => new Set(existing).add(focus.id));
    setSearch("");
    window.requestAnimationFrame(() => document.getElementById(`faq-${focus.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }, [focus]);

  const warningById = useMemo(() => new Map(warnings.filter((warning) => warning?.type === "faq").map((warning) => [warning.id, warning])), [warnings]);
  const liveById = useMemo(() => new Map(liveFaqs.map((faq) => [faq.id, faq])), [liveFaqs]);
  const problemsById = useMemo(() => {
    const map = new Map();
    for (const problem of problems) {
      if (problem.target?.type !== "faq") continue;
      map.set(problem.target.id, [...(map.get(problem.target.id) || []), stripLabel(problem.text)]);
    }
    return map;
  }, [problems]);

  const needle = search.trim().toLowerCase();
  const rows = useMemo(
    () => faqs.map((faq, index) => ({ faq, index })).filter(({ faq }) => !needle || `${faq.question}\n${faq.answer}`.toLowerCase().includes(needle)),
    [faqs, needle],
  );

  const statusOf = (faq) => {
    if (!clean(faq.question) && !clean(faq.answer)) return null;
    const live = liveById.get(faq.id);
    if (!live) return "new";
    return clean(live.question) !== clean(faq.question) || clean(live.answer) !== clean(faq.answer) ? "changed" : null;
  };

  const toggle = (id) =>
    setOpen((existing) => {
      const next = new Set(existing);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const updateFaq = (id, patch) => setContent((existing) => ({ ...existing, faqs: existing.faqs.map((faq) => (faq.id === id ? { ...faq, ...patch } : faq)) }));

  const addFaq = () => {
    const id = newId("faq");
    setContent((existing) => ({ ...existing, faqs: [{ id, question: "", answer: "" }, ...existing.faqs] }));
    setSearch("");
    setOpen((existing) => new Set(existing).add(id));
    setFocusId(id);
  };

  const removeFaq = (faq, index) => {
    setContent((existing) => ({ ...existing, faqs: existing.faqs.filter((item) => item.id !== faq.id) }));
    if (!clean(faq.question) && !clean(faq.answer)) return;
    toast("FAQ deleted.", {
      action: {
        label: "Undo",
        onClick: () =>
          setContent((existing) => {
            if (existing.faqs.some((item) => item.id === faq.id)) return existing;
            const next = [...existing.faqs];
            next.splice(Math.min(index, next.length), 0, faq);
            return { ...existing, faqs: next };
          }),
      },
    });
  };

  const allOpen = rows.length > 0 && rows.every(({ faq }) => open.has(faq.id));

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search questions and answers" className="pl-9" aria-label="Search FAQs" />
        </div>
        <div className="flex gap-2">
          {faqs.length ? (
            <Button
              variant="ghost"
              size="sm"
              className="h-9"
              onClick={() => setOpen(allOpen ? new Set() : new Set(rows.map(({ faq }) => faq.id)))}
              aria-label={allOpen ? "Close all FAQs" : "Open all FAQs"}
            >
              {allOpen ? <ChevronsDownUp className="h-4 w-4" aria-hidden="true" /> : <ChevronsUpDown className="h-4 w-4" aria-hidden="true" />}
            </Button>
          ) : null}
          <Button onClick={addFaq} disabled={faqs.length >= limits.faqs} className="h-9 flex-1 sm:flex-none">
            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Add FAQ
          </Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {faqs.length} of {limits.faqs} FAQs. The AI PM answers a question only from the project details and these answers; anything else goes to a person.
      </p>

      {!faqs.length ? (
        <EmptyState icon={BookOpenText} title="No FAQs yet" action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button size="sm" onClick={addFaq}>
              <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Add the first FAQ
            </Button>
            <Button size="sm" variant="outline" onClick={() => onOpenTab("teach")}>
              <WandSparkles className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Use the starter knowledge
            </Button>
          </div>
        }>
          Add the questions clients and experts ask most: how change rounds work, when they hear from the AI PM, how to share work. Answer
          them the way the AI PM should.
        </EmptyState>
      ) : null}
      {faqs.length && !rows.length ? <p className="py-6 text-center text-sm text-muted-foreground">No FAQ matches &ldquo;{search}&rdquo;.</p> : null}

      <div className="space-y-2">
        {rows.map(({ faq, index }) => {
          const warning = warningById.get(faq.id);
          const issues = [...new Set([...itemErrorsFor("faq", index, errors), ...(problemsById.get(faq.id) || [])])];
          return (
            <KnowledgeItem
              key={faq.id}
              id={`faq-${faq.id}`}
              open={open.has(faq.id)}
              onToggle={() => toggle(faq.id)}
              title={clean(faq.question)}
              placeholder="New question"
              preview={clean(faq.answer)}
              warning={Boolean(warning)}
              invalid={issues.length > 0}
              status={statusOf(faq)}
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor={`faq-q-${faq.id}`}>Someone asks</Label>
                  <CharCount value={faq.question} max={limits.question} />
                </div>
                <Input
                  id={`faq-q-${faq.id}`}
                  value={faq.question}
                  onChange={(event) => updateFaq(faq.id, { question: event.target.value })}
                  placeholder="How do change rounds work?"
                  autoFocus={focusId === faq.id}
                  aria-invalid={issues.some((issue) => /question/i.test(issue)) || undefined}
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor={`faq-a-${faq.id}`}>The AI PM answers</Label>
                  <CharCount value={faq.answer} max={limits.answer} />
                </div>
                <TextArea
                  id={`faq-a-${faq.id}`}
                  value={faq.answer}
                  onChange={(event) => updateFaq(faq.id, { answer: event.target.value })}
                  placeholder="Each part of the work includes a few rounds of changes. Send everything you want changed in one message and the expert updates it."
                  rows={4}
                  aria-invalid={issues.some((issue) => /answer/i.test(issue)) || undefined}
                  className="resize-y"
                />
              </div>
              {warning ? (
                <Callout tone="warning" title="The AI won't use this: it talks about money, payment or login details">
                  <p>{warning.message}</p>
                </Callout>
              ) : null}
              {issues.map((issue) => (
                <p key={issue} className="text-xs font-medium text-destructive">
                  {issue}
                </p>
              ))}
              <div className="flex justify-end">
                <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => removeFaq(faq, index)}>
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
