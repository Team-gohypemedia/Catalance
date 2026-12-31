import { useCallback, useMemo, useState } from "react";
import { MessageSquareText, Search, X } from "lucide-react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/shared/lib/utils";
import { currentText, effectiveMessages, isLocked, messageErrorsFor, messageProblems } from "./control-utils";
import { EmptyState, SectionHeading } from "./parts";
import MessageField from "./MessageField";

const has = (object, key) => Boolean(object) && Object.prototype.hasOwnProperty.call(object, key);

const ROLE_FILTERS = [
  { value: "all", label: "All" },
  { value: "FREELANCER", label: "To experts" },
  { value: "CLIENT", label: "To clients" },
];

export default function MessagesTab({ messages, liveMessages, messageLocks = {}, liveMessageLocks = {}, setContent, ctx, errors, focusKeys = null, onClearFocus }) {
  const { catalog, groups, samples } = ctx;
  const [search, setSearch] = useState("");
  const [onlyReworded, setOnlyReworded] = useState(false);
  const [role, setRole] = useState("all");
  const [open, setOpen] = useState([]);

  const onSet = useCallback((key, value) => setContent((existing) => ({ ...existing, messages: { ...existing.messages, [key]: value } })), [setContent]);
  const onReset = useCallback(
    (key) =>
      setContent((existing) => {
        const next = { ...existing.messages };
        delete next[key];
        return { ...existing, messages: next };
      }),
    [setContent],
  );

  // Round 5 (P1): Lock = sent exactly as written, the AI never rewords it. Stored only where it differs from the built-in lock.
  const onToggleLock = useCallback(
    (entry, locked) =>
      setContent((existing) => {
        const next = { ...(existing.messageLocks || {}) };
        if (locked === (entry.locked === true)) delete next[entry.key];
        else next[entry.key] = locked;
        return { ...existing, messageLocks: next };
      }),
    [setContent],
  );

  const effective = useMemo(() => effectiveMessages(messages, catalog), [messages, catalog]);
  const liveEffective = useMemo(() => effectiveMessages(liveMessages, catalog), [liveMessages, catalog]);
  const groupTitle = useCallback((id) => groups.find((group) => group.id === id)?.title || id, [groups]);

  const problemsByKey = useMemo(() => {
    const map = {};
    for (const entry of catalog) {
      const local = has(messages, entry.key) ? messageProblems(entry, messages[entry.key]) : [];
      const server = messageErrorsFor(entry, groups, errors);
      const found = local.length ? [...local, ...server.filter((error) => /talks about/i.test(error))] : server;
      if (found.length) map[entry.key] = [...new Set(found)];
    }
    return map;
  }, [catalog, groups, messages, errors]);

  const needle = search.trim().toLowerCase();
  const focusSet = useMemo(() => (focusKeys?.length ? new Set(focusKeys) : null), [focusKeys]);

  const shownGroups = useMemo(() => {
    const visible = catalog.filter((entry) => {
      if (focusSet) return focusSet.has(entry.key);
      if (onlyReworded && !effective[entry.key] && !problemsByKey[entry.key]) return false;
      if (role !== "all" && entry.role !== role && entry.role !== "ANY") return false;
      if (!needle) return true;
      return `${entry.label}\n${entry.text}\n${currentText(entry, messages)}\n${entry.key}\n${groupTitle(entry.group)}`.toLowerCase().includes(needle);
    });
    const map = new Map(groups.map((group) => [group.id, []]));
    for (const entry of visible) {
      if (!map.has(entry.group)) map.set(entry.group, []);
      map.get(entry.group).push(entry);
    }
    return [...map.entries()].filter(([, entries]) => entries.length);
  }, [catalog, groups, focusSet, onlyReworded, effective, problemsByKey, role, needle, messages, groupTitle]);

  const filtering = Boolean(focusSet || needle || onlyReworded || role !== "all");
  const openValue = filtering ? shownGroups.map(([id]) => id) : open;
  const rewordedCount = Object.keys(effective).length;

  return (
    <div className="space-y-4">
      <SectionHeading
        icon={MessageSquareText}
        title="Messages"
        description="Every fixed sentence the AI PM sends: first messages, the morning tasks, client updates, approval requests and email subjects. Words in {curly brackets} are filled in for each project. With AI wording on, the AI then polishes the sentence in your style and the person's language."
      />

      {!catalog.length ? (
        <EmptyState icon={MessageSquareText} title="The message list did not load">
          The server may need the latest backend update.
        </EmptyState>
      ) : (
        <Card className="rounded-3xl border-border/60 shadow-xs">
          <CardContent className="space-y-4 p-4 sm:p-6">
            {focusSet ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-primary/40 bg-primary/5 p-3 text-sm">
                <span>Showing the {focusSet.size === 1 ? "message" : `${focusSet.size} messages`} from the Test lab.</span>
                <Button variant="outline" size="sm" onClick={onClearFocus}>
                  <X className="mr-1 h-4 w-4" aria-hidden="true" />
                  Show all messages
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search messages, e.g. reminder, approve, subject" className="pl-9" aria-label="Search messages" />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="inline-flex rounded-lg border bg-muted/40 p-0.5" role="radiogroup" aria-label="Who reads it">
                    {ROLE_FILTERS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={role === option.value}
                        onClick={() => setRole(option.value)}
                        className={cn(
                          "rounded-md px-2.5 py-1 text-xs font-medium transition",
                          role === option.value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                  <label className="flex items-center gap-2 text-sm">
                    <Switch checked={onlyReworded} onCheckedChange={setOnlyReworded} aria-label="Show only reworded messages" />
                    Only reworded ({rewordedCount})
                  </label>
                </div>
              </div>
            )}

            <p className="text-xs text-muted-foreground">
              {rewordedCount} of {catalog.length} messages reworded. Only reworded messages are stored, so improvements to the built-in text still reach
              the rest.
            </p>

            {!shownGroups.length ? <p className="py-6 text-center text-sm text-muted-foreground">No message matches.</p> : null}

            <Accordion type="multiple" value={openValue} onValueChange={(value) => !filtering && setOpen(value)} className="space-y-2">
              {shownGroups.map(([groupId, entries]) => {
                const group = groups.find((item) => item.id === groupId) || { id: groupId, title: groupId, description: "" };
                const changedHere = entries.filter((entry) => effective[entry.key]).length;
                const brokenHere = entries.some((entry) => problemsByKey[entry.key]);
                return (
                  <AccordionItem key={groupId} value={groupId} className={cn("rounded-2xl border px-3 sm:px-4", brokenHere && "border-destructive/40")}>
                    <AccordionTrigger className="py-3 hover:no-underline">
                      <div className="flex flex-1 flex-wrap items-center gap-2 pr-2 text-left">
                        <span className="font-semibold">{group.title}</span>
                        <span className="text-xs font-normal text-muted-foreground">{entries.length} texts</span>
                        {changedHere ? <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">{changedHere} reworded</span> : null}
                        {brokenHere ? <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive">Needs fixing</span> : null}
                      </div>
                    </AccordionTrigger>
                    <AccordionContent className="space-y-3 pb-4">
                      {group.description ? <p className="text-sm text-muted-foreground">{group.description}</p> : null}
                      {entries.map((entry) => (
                        <MessageField
                          key={entry.key}
                          entry={entry}
                          value={currentText(entry, messages)}
                          reworded={Boolean(effective[entry.key])}
                          unpublished={(effective[entry.key] || null) !== (liveEffective[entry.key] || null)}
                          problems={problemsByKey[entry.key] || []}
                          onSet={onSet}
                          onReset={onReset}
                          locked={isLocked(entry, messageLocks)}
                          lockUnpublished={isLocked(entry, messageLocks) !== isLocked(entry, liveMessageLocks)}
                          onToggleLock={onToggleLock}
                          samples={samples}
                        />
                      ))}
                    </AccordionContent>
                  </AccordionItem>
                );
              })}
            </Accordion>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
