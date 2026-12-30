import { useState } from "react";
import { Mail, MessageCircle, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/shared/lib/utils";

// WS-A: Rules controls for the alert contacts (types "user", "phones", "emails") and the AI model
// ("model"). The server checks the same rules again (backend ai-pm/contacts.js).

const NONE = "__none__";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** 10 digits get 91 in front, a leading 0 is dropped; 11 to 15 digits are a WhatsApp number. */
const normalisePhone = (raw) => {
  let digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return digits.length >= 11 && digits.length <= 15 ? digits : null;
};

export function UserPicker({ field, value, onChange, id, labelId }) {
  const options = Array.isArray(field.options) ? field.options : [];
  const known = options.some((option) => option.value === value);
  return (
    <div className="space-y-1.5">
      <Select value={value ? value : NONE} onValueChange={(next) => onChange(next === NONE ? "" : next)}>
        <SelectTrigger id={id} className="w-full sm:w-72" aria-labelledby={labelId}>
          <SelectValue placeholder="Nobody" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>Nobody (use the team contacts)</SelectItem>
          {value && !known ? <SelectItem value={value}>A person who is no longer in the list</SelectItem> : null}
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              <span className="flex items-center gap-2">
                {option.label}
                <span className="text-xs text-muted-foreground">{option.role === "ADMIN" ? "Admin" : "Project manager"}</span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {value && known ? <ReachBadges person={options.find((option) => option.value === value)} /> : null}
      {!options.length ? <p className="text-xs text-muted-foreground">No active project managers or admins were found.</p> : null}
    </div>
  );
}

function ReachBadges({ person }) {
  if (!person) return null;
  const badge = (ok, Icon, yes, no) => (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", ok ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-amber-500/10 text-amber-700 dark:text-amber-400")}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {ok ? yes : no}
    </span>
  );
  return (
    <div className="flex flex-wrap gap-1.5">
      {badge(person.hasWhatsapp, MessageCircle, "Has WhatsApp", "No WhatsApp number")}
      {badge(person.hasEmail, Mail, "Has email", "No email")}
    </div>
  );
}

/** A short list of phone numbers or emails (max field.max, 5 by default). */
export function ContactListInput({ field, value, onChange, id, labelId, kind }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const list = Array.isArray(value) ? value : [];
  const max = Number(field.max) || 5;
  const phones = kind === "phones";

  const add = () => {
    const raw = text.trim();
    if (!raw) return;
    const item = phones ? normalisePhone(raw) : EMAIL_RE.test(raw) ? raw.toLowerCase() : null;
    if (!item) {
      setProblem(phones ? "Write the country code and the number, for example 919876543210." : "This is not an email address.");
      return;
    }
    if (list.includes(item)) {
      setProblem("Already in the list.");
      return;
    }
    if (list.length >= max) {
      setProblem(`At most ${max}.`);
      return;
    }
    onChange([...list, item]);
    setText("");
    setProblem("");
  };

  return (
    <div className="w-full space-y-2 sm:w-80">
      {list.length ? (
        <ul className="flex flex-wrap gap-1.5" aria-labelledby={labelId}>
          {list.map((item) => (
            <li key={item} className="inline-flex items-center gap-1 rounded-full border bg-muted/40 py-0.5 pl-2.5 pr-1 text-sm tabular-nums">
              {phones ? `+${item}` : item}
              <button
                type="button"
                className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => onChange(list.filter((entry) => entry !== item))}
                aria-label={`Remove ${phones ? `+${item}` : item}`}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">None yet.</p>
      )}
      {list.length < max ? (
        <div className="flex gap-2">
          <Input
            id={id}
            aria-labelledby={labelId}
            inputMode={phones ? "tel" : "email"}
            placeholder={phones ? "919876543210" : "team@example.com"}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              if (problem) setProblem("");
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                add();
              }
            }}
            className="h-9"
          />
          <Button type="button" variant="outline" size="sm" className="h-9 shrink-0" onClick={add} disabled={!text.trim()}>
            <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
            Add
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">The list is full ({max}). Remove one to add another.</p>
      )}
      {problem ? <p className="text-xs text-destructive">{problem}</p> : null}
    </div>
  );
}

export function ModelPicker({ field, value, onChange, id, labelId }) {
  const options = Array.isArray(field.options) ? field.options : [];
  const current = value ?? "";
  return (
    <Select value={current === "" ? NONE : current} onValueChange={(next) => onChange(next === NONE ? "" : next)}>
      <SelectTrigger id={id} className="w-full sm:w-72" aria-labelledby={labelId}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value || NONE} value={option.value === "" ? NONE : option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
