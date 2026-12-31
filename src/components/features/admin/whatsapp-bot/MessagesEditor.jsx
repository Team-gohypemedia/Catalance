import { useMemo, useState } from "react";
import { RotateCcw, Search, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";

import { MESSAGE_LANGUAGES, MULTI_LINE_KINDS as MULTI_LINE, currentText, entryInLanguage, messageProblems } from "./bot-control-utils";

// Every fixed message, button and label of the WhatsApp question bot (catalog from
// backend/src/modules/whatsapp-agent/brain/messages.js). `messages` holds only the admin's changes;
// a key that is not there uses the built-in text. Each chat keeps one language: the English, Hinglish
// and Hindi views edit "<key>", "hinglish:<key>" and "hi:<key>"; a text not written for a language
// uses its built-in translation there.

function MessageField({ entry, messages, onSet, onReset }) {
  const changed = Object.prototype.hasOwnProperty.call(messages, entry.key);
  const value = currentText(entry, messages);
  const problems = messageProblems(entry, value);
  const multi = MULTI_LINE.has(entry.kind);
  const length = value.trim().length;
  const id = `msg-${entry.key}`;

  const insert = (name) => onSet(entry.key, `${value}${value && !/\s$/.test(value) ? " " : ""}{${name}}`);

  return (
    <div className={`space-y-1.5 rounded-lg border p-3 ${changed ? "border-primary/40 bg-primary/5" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Label htmlFor={id} className="font-medium">
            {entry.label}
          </Label>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span>{entry.kindName}</span>
            {changed ? <Badge className="h-5 px-1.5 text-[10px]">Changed</Badge> : null}
          </div>
        </div>
        {changed ? (
          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => onReset(entry.key)}>
            <RotateCcw className="mr-1 h-3 w-3" />
            Built-in text
          </Button>
        ) : null}
      </div>
      {multi ? (
        <Textarea id={id} value={value} onChange={(event) => onSet(entry.key, event.target.value)} rows={Math.min(6, Math.max(2, Math.ceil(value.length / 90)))} />
      ) : (
        <Input id={id} value={value} onChange={(event) => onSet(entry.key, event.target.value)} />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {entry.vars.map((name) => (
            <button
              key={name}
              type="button"
              onClick={() => insert(name)}
              className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:border-primary hover:text-foreground"
              title="Add to the text; the bot fills it in"
            >
              {`{${name}}`}
            </button>
          ))}
        </div>
        <span className={`text-xs ${length > entry.max ? "font-medium text-destructive" : "text-muted-foreground"}`}>
          {length} / {entry.max}
        </span>
      </div>
      {problems.map((problem) => (
        <p key={problem} className="text-xs font-medium text-destructive">
          {problem}
        </p>
      ))}
      {entry.hint ? <p className="text-xs text-muted-foreground">{entry.hint}</p> : null}
      {entry.lang && !entry.translated && !changed ? (
        <p className="text-xs text-muted-foreground">No built-in {entry.lang === "hi" ? "Hindi" : "Hinglish"} text: these chats get the English text until you write one here.</p>
      ) : null}
      {changed && !value.trim() ? (
        <p className="text-xs text-muted-foreground">{entry.optional ? "Empty: this is left out of the message." : "Empty: the built-in text is used."}</p>
      ) : null}
      {changed ? (
        <p className="whitespace-pre-wrap break-words text-xs text-muted-foreground">
          <span className="font-medium">Built-in:</span> {entry.text || "(empty)"}
        </p>
      ) : null}
    </div>
  );
}

export default function MessagesEditor({ catalog: baseCatalog = [], groups = [], messages = {}, onChange, focusKeys = null, onClearFocus }) {
  const [search, setSearch] = useState("");
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [open, setOpen] = useState([]);
  const [lang, setLang] = useState("en");
  // The texts as edited in the chosen language (keys "hinglish:<key>" / "hi:<key>" for the others).
  const catalog = useMemo(() => baseCatalog.map((entry) => entryInLanguage(entry, lang)), [baseCatalog, lang]);

  const setMessage = (key, value) => onChange({ ...messages, [key]: value });
  const resetMessage = (key) => {
    const next = { ...messages };
    delete next[key];
    onChange(next);
  };

  const changedCount = catalog.filter((entry) => Object.prototype.hasOwnProperty.call(messages, entry.key)).length;
  const needle = search.trim().toLowerCase();
  const focus = focusKeys?.length ? new Set(focusKeys) : null;

  const visible = useMemo(() => {
    const focusSet = focusKeys?.length ? new Set(focusKeys) : null;
    return catalog.filter((entry) => {
      if (focusSet) return focusSet.has(entry.baseKey || entry.key);
      if (onlyChanged && !Object.prototype.hasOwnProperty.call(messages, entry.key)) return false;
      if (!needle) return true;
      return `${entry.label}\n${entry.text}\n${currentText(entry, messages)}\n${entry.key}`.toLowerCase().includes(needle);
    });
  }, [catalog, messages, needle, onlyChanged, focusKeys]);

  const byGroup = useMemo(() => {
    const map = new Map(groups.map((group) => [group.id, []]));
    for (const entry of visible) {
      if (!map.has(entry.group)) map.set(entry.group, []);
      map.get(entry.group).push(entry);
    }
    return map;
  }, [groups, visible]);

  const filtering = Boolean(focus || needle || onlyChanged);
  const shownGroups = [...byGroup.entries()].filter(([, entries]) => entries.length);
  // While searching or focusing, every group with a match is open.
  const openValue = filtering ? shownGroups.map(([id]) => id) : open;

  if (!catalog.length) {
    return (
      <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
        The message list did not load. The server may need the latest backend update.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">Language</span>
        {MESSAGE_LANGUAGES.map((option) => (
          <Button key={option.id} type="button" size="sm" variant={lang === option.id ? "default" : "outline"} onClick={() => setLang(option.id)}>
            {option.label}
          </Button>
        ))}
        <span className="text-xs text-muted-foreground">
          {lang === "en"
            ? "English chats. Each chat stays in the language the client first writes in."
            : `${lang === "hi" ? "Hindi" : "Hinglish"} chats. A text you leave as it is uses the built-in ${lang === "hi" ? "Hindi" : "Hinglish"} text.`}
        </span>
      </div>
      {focus ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm">
          <span>Showing the {visible.length === 1 ? "message" : `${visible.length} messages`} from the preview reply you picked.</span>
          <Button variant="outline" size="sm" onClick={onClearFocus}>
            <X className="mr-1 h-4 w-4" />
            Show all messages
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search messages and buttons, e.g. welcome, budget, Talk to a human" className="pl-9" />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={onlyChanged} onCheckedChange={setOnlyChanged} />
            Changed only ({changedCount})
          </label>
        </div>
      )}

      {!shownGroups.length ? <p className="text-sm text-muted-foreground">No message matches.</p> : null}

      <Accordion type="multiple" value={openValue} onValueChange={(value) => !filtering && setOpen(value)} className="space-y-2">
        {shownGroups.map(([groupId, entries]) => {
          const group = groups.find((item) => item.id === groupId) || { id: groupId, title: groupId, description: "" };
          const changedHere = entries.filter((entry) => Object.prototype.hasOwnProperty.call(messages, entry.key)).length;
          return (
            <AccordionItem key={groupId} value={groupId} className="rounded-lg border px-3">
              <AccordionTrigger className="py-3 hover:no-underline">
                <div className="flex flex-1 flex-wrap items-center gap-2 pr-2 text-left">
                  <span className="font-semibold">{group.title}</span>
                  <span className="text-xs font-normal text-muted-foreground">{entries.length} texts</span>
                  {changedHere ? <Badge variant="secondary">{changedHere} changed</Badge> : null}
                </div>
              </AccordionTrigger>
              <AccordionContent className="space-y-3 pb-4">
                {group.description ? <p className="text-sm text-muted-foreground">{group.description}</p> : null}
                {entries.map((entry) => (
                  <MessageField key={entry.key} entry={entry} messages={messages} onSet={setMessage} onReset={resetMessage} />
                ))}
              </AccordionContent>
            </AccordionItem>
          );
        })}
      </Accordion>
    </div>
  );
}
