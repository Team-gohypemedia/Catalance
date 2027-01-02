import { useMemo, useState } from "react";
import { CheckCircle2, Languages, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MULTI_LINE_KINDS, currentText, effectiveMessages, entryInLanguage, messageProblems } from "./bot-control-utils";
import { TRANSLATION_LANGS, TRANSLATION_STATE_TEXT, translationState, translationsToUpdate } from "@/shared/lib/bot-translation-status";

// Round 8 (B3, senior's "Catalance launch: final fix list", 2 Jan 2027, 3.7 and section 7): Admin → WhatsApp Bot
// Control → Messages → "Translations to update (N)". Lists the texts whose Hinglish or Hindi text is older than
// their English text, and edits them side by side: English | Hinglish | Hindi. The rule lives in
// src/shared/lib/bot-translation-status.js (the server stamps the dates when the training is saved).
//
// `messages` are the editor's texts (only the team's changes), `dates` the content's messageDates. Editing a
// text here dates it now; "Still right" dates a translation now without changing it. Save or publish keeps both.

const COLUMNS = [
  { lang: "en", title: "English" },
  { lang: "hinglish", title: "Hinglish" },
  { lang: "hi", title: "Hindi" },
];

const keyFor = (lang, key) => (lang === "en" ? key : `${lang}:${key}`);

/** The text in the box, as in the Messages editor: the team's text, else the built-in one (English when none). */
const shownText = (entry, lang, messages) => String(currentText(entryInLanguage(entry, lang), messages) ?? "");

function StateBadge({ state }) {
  if (!state) {
    return (
      <Badge variant="secondary" className="gap-1 text-[10px]">
        <CheckCircle2 className="h-3 w-3" />
        Up to date
      </Badge>
    );
  }
  return <Badge className="border-amber-500/40 bg-amber-500/15 text-[10px] text-amber-700 hover:bg-amber-500/15 dark:text-amber-300">{TRANSLATION_STATE_TEXT[state]}</Badge>;
}

function TextColumn({ entry, lang, title, messages, state, onSet, onStillRight }) {
  const value = shownText(entry, lang, messages);
  const id = `tr-${lang}-${entry.key}`;
  const multi = MULTI_LINE_KINDS.has(entry.kind);
  const problems = messageProblems(entry, value);
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor={id} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {title}
        </Label>
        {lang === "en" ? null : <StateBadge state={state} />}
      </div>
      {multi ? (
        <Textarea
          id={id}
          value={value}
          onChange={(event) => onSet(keyFor(lang, entry.key), event.target.value)}
          rows={Math.min(7, Math.max(3, Math.ceil(value.length / 60)))}
        />
      ) : (
        <Input
          id={id}
          value={value}
          onChange={(event) => onSet(keyFor(lang, entry.key), event.target.value)}
        />
      )}
      {problems.map((problem) => (
        <p key={problem} className="text-xs font-medium text-destructive">
          {problem}
        </p>
      ))}
      {lang !== "en" && state ? (
        <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => onStillRight(keyFor(lang, entry.key))}>
          <CheckCircle2 className="mr-1 h-3 w-3" />
          Still right
        </Button>
      ) : null}
    </div>
  );
}

export default function TranslationsToUpdate({ catalog = [], groups = [], messages = {}, dates = {}, onChange }) {
  const [open, setOpen] = useState(false);
  const [shownKeys, setShownKeys] = useState([]); // listed when opened, so a text stays while it is being fixed

  // The state is worked out on the texts the server would keep (a text equal to the built-in one is no change).
  const kept = useMemo(() => effectiveMessages(messages, catalog), [messages, catalog]);
  const safeDates = useMemo(() => (dates && typeof dates === "object" ? dates : {}), [dates]);
  const flagged = useMemo(() => translationsToUpdate({ catalog, messages: kept, dates: safeDates }), [catalog, kept, safeDates]);
  const byKey = useMemo(() => new Map(catalog.map((entry) => [entry.key, entry])), [catalog]);
  const groupTitle = (id) => groups.find((group) => group.id === id)?.title || "";

  const now = () => new Date().toISOString();
  const setText = (key, value) => onChange?.({ messages: { ...messages, [key]: value }, messageDates: { ...safeDates, [key]: now() } });
  const stillRight = (key) => onChange?.({ messages, messageDates: { ...safeDates, [key]: now() } });

  const toggle = () => {
    if (!open) setShownKeys(flagged.map((item) => item.key));
    setOpen(!open);
  };

  const rows = shownKeys.map((key) => byKey.get(key)).filter(Boolean);
  const left = flagged.length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant={open ? "default" : "outline"} onClick={toggle} className={!open && left ? "border-amber-500/60" : ""}>
          <Languages className="mr-1.5 h-4 w-4" />
          Translations to update ({left})
        </Button>
        {open ? (
          <Button type="button" size="sm" variant="ghost" onClick={toggle}>
            <X className="mr-1 h-4 w-4" />
            Close
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">Hinglish and Hindi texts that may be older than their English text.</span>
        )}
      </div>

      {open ? (
        <div className="space-y-3 rounded-xl border p-4">
          <div className="space-y-1 rounded-lg bg-muted/50 p-3 text-sm">
            <p className="font-medium">How a text is flagged</p>
            <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
              <li>
                <span className="font-medium text-foreground">{TRANSLATION_STATE_TEXT.older}:</span> the English text was changed after this Hinglish or Hindi text.
              </li>
              <li>
                <span className="font-medium text-foreground">{TRANSLATION_STATE_TEXT.old_builtin}:</span> the English text was changed, but Hinglish or Hindi
                chats still get the built-in translation of the old English text.
              </li>
              <li>
                <span className="font-medium text-foreground">{TRANSLATION_STATE_TEXT.no_date}:</span> both were changed before this check was added, so we cannot
                tell which one is newer. Check it once.
              </li>
            </ul>
            <p className="text-muted-foreground">
              Edit the translation here, or tap Still right when it already says the same as the English text. Then save or publish: customers get the new text
              after you publish. English texts you change in the list below are counted here after you save.
            </p>
          </div>

          {!rows.length ? <p className="text-sm text-muted-foreground">All Hinglish and Hindi texts are up to date.</p> : null}

          {rows.map((entry) => {
            const states = Object.fromEntries(TRANSLATION_LANGS.map((lang) => [lang, translationState(entry, lang, kept, safeDates)]));
            const done = TRANSLATION_LANGS.every((lang) => !states[lang]);
            return (
              <div key={entry.key} className={`space-y-3 rounded-lg border p-3 ${done ? "border-emerald-500/40 bg-emerald-500/5" : ""}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium">{entry.label}</p>
                    <p className="text-xs text-muted-foreground">
                      {[groupTitle(entry.group), entry.kindName].filter(Boolean).join(", ")}
                    </p>
                  </div>
                  {done ? (
                    <Badge variant="secondary" className="gap-1">
                      <CheckCircle2 className="h-3 w-3" />
                      Updated
                    </Badge>
                  ) : null}
                </div>
                <div className="grid gap-3 md:grid-cols-3">
                  {COLUMNS.map((column) => (
                    <TextColumn
                      key={column.lang}
                      entry={entry}
                      lang={column.lang}
                      title={column.title}
                      messages={messages}
                      state={column.lang === "en" ? null : states[column.lang]}
                      onSet={setText}
                      onStillRight={stillRight}
                    />
                  ))}
                </div>
                {entry.vars?.length ? (
                  <p className="text-xs text-muted-foreground">
                    Words the bot fills in: {entry.vars.map((name) => `{${name}}`).join(", ")}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
