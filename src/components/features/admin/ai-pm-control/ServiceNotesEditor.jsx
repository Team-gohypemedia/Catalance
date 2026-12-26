import { useEffect, useMemo, useState } from "react";
import { BriefcaseBusiness, Eraser } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { cn } from "@/shared/lib/utils";
import { clean } from "./control-utils";
import { Callout, CharCount, EmptyState, TextArea } from "./parts";

// Extra guidance for one kind of project (content.services, keyed by the SOP serviceKey).

export default function ServiceNotesEditor({ services: serviceList, notes, liveNotes = {}, setContent, limits, warnings, problems, focus = null }) {
  // Services the server knows, then any service key the training has notes for that is not listed.
  const services = useMemo(() => {
    const known = serviceList.map((service) => ({ key: service.key, name: service.name || service.key }));
    const extra = Object.keys(notes)
      .filter((key) => clean(notes[key]) && !known.some((service) => service.key === key))
      .map((key) => ({ key, name: key }));
    return [...known, ...extra];
  }, [serviceList, notes]);

  const [selected, setSelected] = useState(focus?.id || null);

  useEffect(() => {
    if (focus?.id) setSelected(focus.id);
  }, [focus]);
  const current = services.find((service) => service.key === selected) || services.find((service) => clean(notes[service.key])) || services[0] || null;
  const covered = services.filter((service) => clean(notes[service.key])).length;

  if (!services.length) {
    return (
      <EmptyState icon={BriefcaseBusiness} title="No services yet">
        Service notes belong to a kind of project (website, SEO…). Add the services in Admin → AI PM SOPs first.
      </EmptyState>
    );
  }

  const text = current ? notes[current.key] || "" : "";
  const setText = (value) => {
    setSelected(current.key); // stay on this service when its notes are emptied
    setContent((existing) => {
      const next = { ...existing.services };
      if (value) next[current.key] = value;
      else delete next[current.key];
      return { ...existing, services: next };
    });
  };
  const warning = current ? warnings.find((item) => item?.type === "service" && item.id === current.key) : null;
  const issues = current ? problems.filter((problem) => problem.target?.type === "service" && problem.target.id === current.key) : [];
  const changed = current ? clean(liveNotes[current.key]) !== clean(text) : false;

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        Notes for {covered} of {services.length} kinds of project. The AI PM reads them on projects of that kind only: what to watch for, what good
        work looks like, what to ask the expert to share.
      </p>
      <div className="grid gap-4 md:grid-cols-[240px_minmax(0,1fr)]">
        <nav className="flex gap-2 overflow-x-auto pb-1 md:flex-col md:overflow-visible md:pb-0" aria-label="Services">
          {services.map((service) => {
            const has = Boolean(clean(notes[service.key]));
            const active = current?.key === service.key;
            return (
              <button
                key={service.key}
                type="button"
                aria-pressed={active}
                onClick={() => setSelected(service.key)}
                className={cn(
                  "flex shrink-0 items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm transition md:w-full",
                  active ? "border-primary bg-primary/10 font-medium" : "hover:border-primary/40 hover:bg-muted/40",
                )}
              >
                <span className={cn("h-2 w-2 shrink-0 rounded-full", has ? "bg-emerald-500" : "bg-muted-foreground/25")} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{service.name}</span>
                {has ? <span className="sr-only">(has notes)</span> : null}
              </button>
            );
          })}
        </nav>

        {current ? (
          <div className="space-y-2 rounded-2xl border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor={`service-${current.key}`} className="text-base font-semibold">
                {current.name}
                <span className="ml-2 font-mono text-xs font-normal text-muted-foreground">{current.key}</span>
              </Label>
              <div className="flex items-center gap-2">
                {changed ? <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">Not published</span> : null}
                {text ? (
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setText("")}>
                    <Eraser className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                    Clear
                  </Button>
                ) : null}
              </div>
            </div>
            <TextArea
              id={`service-${current.key}`}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={`For ${current.name} projects: what should the AI PM know? For example, what to check before asking the client to approve, or what the expert should share each day.`}
              rows={10}
              aria-invalid={issues.length ? true : undefined}
              className="max-h-[60vh] resize-y leading-relaxed"
            />
            <div className="flex justify-end">
              <CharCount value={text} max={limits.serviceNotes} />
            </div>
            {issues.map((issue) => (
              <p key={issue.text} className="text-xs font-medium text-destructive">
                {issue.text}
              </p>
            ))}
            {warning ? (
              <Callout tone="warning">
                <p>{warning.message}</p>
              </Callout>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
