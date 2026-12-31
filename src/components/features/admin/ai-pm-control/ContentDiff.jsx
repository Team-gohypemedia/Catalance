import { BookOpenText, BriefcaseBusiness, MessageSquareText, Minus, NotebookPen, PenLine, Plus, SlidersHorizontal } from "lucide-react";
import { cn } from "@/shared/lib/utils";
import { formatSettingValue } from "./control-utils";
import { DiffText } from "./parts";

// A readable list of what differs between two trainings (diffContent in control-utils).

function Section({ icon: Icon, title, count, children }) {
  if (!count) return null;
  return (
    <section className="space-y-2">
      <h4 className="flex items-center gap-2 text-sm font-semibold">
        <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
        {title}
        <span className="rounded-full bg-muted px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground">{count}</span>
      </h4>
      <ul className="space-y-2">{children}</ul>
    </section>
  );
}

function Tag({ kind }) {
  const styles = {
    added: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    removed: "bg-destructive/10 text-destructive",
    changed: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  };
  const Icon = kind === "added" ? Plus : kind === "removed" ? Minus : PenLine;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold", styles[kind])}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {kind === "added" ? "Added" : kind === "removed" ? "Removed" : "Changed"}
    </span>
  );
}

function Row({ kind, title, children }) {
  return (
    <li className="space-y-1.5 rounded-xl border p-3">
      <div className="flex items-start gap-2">
        <Tag kind={kind} />
        <p className="min-w-0 flex-1 text-sm font-medium">{title}</p>
      </div>
      {children}
    </li>
  );
}

const listCount = (part) => part.added.length + part.removed.length + part.changed.length;

export default function ContentDiff({ diff, services = [], emptyText = "No differences." }) {
  if (!diff || !diff.total) return <p className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">{emptyText}</p>;
  const serviceName = (key) => services.find((service) => service.key === key)?.name || key;
  return (
    <div className="space-y-5">
      <Section icon={PenLine} title="Style" count={diff.instructions ? 1 : 0}>
        <li>{diff.instructions ? <DiffText before={diff.instructions.before} after={diff.instructions.after} /> : null}</li>
      </Section>

      <Section icon={BookOpenText} title="FAQs" count={listCount(diff.faqs)}>
        {diff.faqs.added.map((faq) => (
          <Row key={`a-${faq.id}`} kind="added" title={faq.question}>
            <p className="whitespace-pre-wrap text-sm text-muted-foreground">{faq.answer}</p>
          </Row>
        ))}
        {diff.faqs.changed.map(({ before, after }) => (
          <Row key={`c-${after.id}`} kind="changed" title={after.question}>
            {before.question !== after.question ? <DiffText before={before.question} after={after.question} /> : null}
            {before.answer !== after.answer ? <DiffText before={before.answer} after={after.answer} /> : null}
          </Row>
        ))}
        {diff.faqs.removed.map((faq) => (
          <Row key={`r-${faq.id}`} kind="removed" title={faq.question} />
        ))}
      </Section>

      <Section icon={NotebookPen} title="Notes" count={listCount(diff.notes)}>
        {diff.notes.added.map((note) => (
          <Row key={`a-${note.id}`} kind="added" title={note.title}>
            <p className="line-clamp-3 whitespace-pre-wrap text-sm text-muted-foreground">{note.text}</p>
          </Row>
        ))}
        {diff.notes.changed.map(({ before, after }) => (
          <Row key={`c-${after.id}`} kind="changed" title={after.title}>
            {before.title !== after.title ? <DiffText before={before.title} after={after.title} /> : null}
            {before.text !== after.text ? <DiffText before={before.text} after={after.text} /> : null}
          </Row>
        ))}
        {diff.notes.removed.map((note) => (
          <Row key={`r-${note.id}`} kind="removed" title={note.title} />
        ))}
      </Section>

      <Section icon={BriefcaseBusiness} title="Service notes" count={listCount(diff.services)}>
        {diff.services.added.map((item) => (
          <Row key={`a-${item.key}`} kind="added" title={serviceName(item.key)}>
            <p className="line-clamp-3 whitespace-pre-wrap text-sm text-muted-foreground">{item.after}</p>
          </Row>
        ))}
        {diff.services.changed.map((item) => (
          <Row key={`c-${item.key}`} kind="changed" title={serviceName(item.key)}>
            <DiffText before={item.before} after={item.after} />
          </Row>
        ))}
        {diff.services.removed.map((item) => (
          <Row key={`r-${item.key}`} kind="removed" title={serviceName(item.key)} />
        ))}
      </Section>

      <Section icon={MessageSquareText} title="Messages" count={listCount(diff.messages) + (diff.locks?.length || 0)}>
        {[...diff.messages.added.map((item) => ["added", item]), ...diff.messages.changed.map((item) => ["changed", item]), ...diff.messages.removed.map((item) => ["removed", item])].map(
          ([kind, item]) => (
            <Row key={`${kind}-${item.key}`} kind={kind} title={`${item.label} · ${item.group}`}>
              <DiffText before={item.before ?? item.builtIn} after={item.after ?? item.builtIn} />
              {kind === "removed" ? <p className="text-xs text-muted-foreground">Back to the built-in text.</p> : null}
            </Row>
          ),
        )}
        {(diff.locks || []).map((item) => (
          <Row key={`lock-${item.key}`} kind="changed" title={`${item.label} · ${item.group}`}>
            <p className="text-xs text-muted-foreground">{item.locked ? "Locked: sent exactly as written, the AI never rewords it." : "Unlocked: the AI may polish its wording."}</p>
          </Row>
        ))}
      </Section>

      <Section icon={SlidersHorizontal} title="Rules" count={diff.settings.length}>
        {diff.settings.map(({ field, before, after }) => (
          <li key={field.key} className="flex flex-col gap-1 rounded-xl border p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
            <span className="font-medium">{field.label}</span>
            <span className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-destructive/10 px-1.5 py-0.5 text-destructive line-through decoration-destructive/50">{formatSettingValue(field, before)}</span>
              <span className="text-muted-foreground">→</span>
              <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-emerald-800 dark:text-emerald-200">{formatSettingValue(field, after)}</span>
            </span>
          </li>
        ))}
      </Section>
    </div>
  );
}
