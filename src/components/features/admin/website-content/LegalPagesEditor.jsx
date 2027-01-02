// Admin → Website content → Legal pages (round 8, W1): Terms, Privacy, Refund Policy, Fees and Pricing
// and Security. Each page has a title, a "last updated" date and sections (a heading and plain text);
// each page has its own Save, History and Restore (settings "legal-<page>"). The business details
// block under every page comes from the Contact and business tab.
import { useEffect, useMemo, useState } from "react";
import ArrowDown from "lucide-react/dist/esm/icons/arrow-down";
import ArrowUp from "lucide-react/dist/esm/icons/arrow-up";
import ExternalLink from "lucide-react/dist/esm/icons/external-link";
import FileText from "lucide-react/dist/esm/icons/file-text";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import Plus from "lucide-react/dist/esm/icons/plus";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw";
import Trash2 from "lucide-react/dist/esm/icons/trash-2";
import TriangleAlert from "lucide-react/dist/esm/icons/triangle-alert";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { LEGAL_PAGE_PATHS } from "@/shared/lib/site-info";
import SettingSaveBar from "./SettingSaveBar";
import { formatDateTime } from "./format";
import { useSiteSetting } from "./useSiteSetting";

const PAGES = [
  { slug: "terms", label: "Terms of Service" },
  { slug: "privacy", label: "Privacy Policy" },
  { slug: "refund", label: "Refund Policy" },
  { slug: "fees", label: "Fees and Pricing" },
  { slug: "security", label: "Security" },
];

const today = () => {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

const toDraft = (value) => ({
  title: value?.title || "",
  lastUpdated: value?.lastUpdated || "",
  sections: Array.isArray(value?.sections) ? value.sections.map((section) => ({ heading: section.heading || "", body: section.body || "" })) : [],
});

const FieldLabel = ({ htmlFor, children }) => (
  <Label htmlFor={htmlFor} className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
    {children}
  </Label>
);

const LegalPageForm = ({ slug, label, onDirtyChange }) => {
  const setting = useSiteSetting(`legal-${slug}`);
  const { state, loading } = setting;
  const [draft, setDraft] = useState(null);

  useEffect(() => {
    if (state) setDraft(toDraft(state.value));
  }, [state]);

  const saved = useMemo(() => (state ? JSON.stringify(toDraft(state.value)) : ""), [state]);
  const isChanged = Boolean(draft && state && JSON.stringify(draft) !== saved);

  useEffect(() => {
    onDirtyChange?.(isChanged);
  }, [isChanged, onDirtyChange]);

  if (loading && !state) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="size-7 animate-spin text-primary" />
      </div>
    );
  }
  if (!state || !draft) {
    return (
      <Card className="rounded-[24px]">
        <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
          <p className="text-sm text-muted-foreground">This page could not be loaded.</p>
          <Button variant="outline" onClick={() => setting.load().catch(() => {})}>
            Try again
          </Button>
        </CardContent>
      </Card>
    );
  }

  const limits = state.limits || {};
  const maxSections = limits.sections?.max || 40;
  const update = (patch) => setDraft((current) => ({ ...current, ...patch }));
  const updateSection = (index, patch) =>
    setDraft((current) => ({ ...current, sections: current.sections.map((section, at) => (at === index ? { ...section, ...patch } : section)) }));
  const moveSection = (index, step) =>
    setDraft((current) => {
      const list = [...current.sections];
      const target = index + step;
      if (target < 0 || target >= list.length) return current;
      [list[index], list[target]] = [list[target], list[index]];
      return { ...current, sections: list };
    });
  const removeSection = (index) => setDraft((current) => ({ ...current, sections: current.sections.filter((_, at) => at !== index) }));
  const addSection = () => setDraft((current) => ({ ...current, sections: [...current.sections, { heading: "", body: "" }] }));

  return (
    <div className="flex flex-col gap-6">
      <Card className="rounded-[24px] border-border shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-xl font-bold">
                <FileText className="size-5 text-primary" />
                {label}
              </CardTitle>
              <p className="mt-1 text-xs text-muted-foreground">
                Plain text only. An empty line starts a new paragraph. Start a line with &quot;- &quot; for a bullet point.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 self-start">
              <Badge variant="outline" className="rounded-full px-3 py-1 text-xs">
                {state.isDefault ? "Default text, not saved yet" : `Last saved ${formatDateTime(state.updatedAt)}`}
              </Badge>
              <Button asChild variant="outline" size="sm" className="rounded-lg">
                <a href={LEGAL_PAGE_PATHS[slug]} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="mr-1 size-4" />
                  Open the page
                </a>
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_220px]">
            <div className="space-y-1.5">
              <FieldLabel htmlFor={`legal-${slug}-title`}>Page title</FieldLabel>
              <Input
                id={`legal-${slug}-title`}
                maxLength={limits.title || 120}
                value={draft.title}
                onChange={(event) => update({ title: event.target.value })}
                className="h-10 rounded-xl"
              />
              {setting.errorFor("title") ? <p className="text-xs text-destructive">{setting.errorFor("title")}</p> : null}
            </div>
            <div className="space-y-1.5">
              <FieldLabel htmlFor={`legal-${slug}-date`}>Last updated</FieldLabel>
              <div className="flex gap-2">
                <Input
                  id={`legal-${slug}-date`}
                  type="date"
                  value={draft.lastUpdated}
                  onChange={(event) => update({ lastUpdated: event.target.value })}
                  className="h-10 rounded-xl"
                />
                <Button variant="outline" className="h-10 rounded-xl px-3 text-xs" onClick={() => update({ lastUpdated: today() })}>
                  Today
                </Button>
              </div>
              {setting.errorFor("lastUpdated") ? <p className="text-xs text-destructive">{setting.errorFor("lastUpdated")}</p> : null}
            </div>
          </div>

          {setting.errorFor("sections") ? <p className="text-xs text-destructive">{setting.errorFor("sections")}</p> : null}
          {draft.sections.map((section, index) => {
            const fieldError = (name) => setting.errorFor(`sections.${index}.${name}`);
            return (
              <div key={index} className="space-y-3 rounded-2xl border border-border bg-muted/10 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-foreground">Section {index + 1}</p>
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="icon" className="size-8" aria-label="Move up" disabled={index === 0} onClick={() => moveSection(index, -1)}>
                      <ArrowUp className="size-4" />
                    </Button>
                    <Button variant="ghost" size="icon" className="size-8" aria-label="Move down" disabled={index === draft.sections.length - 1} onClick={() => moveSection(index, 1)}>
                      <ArrowDown className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 text-destructive"
                      aria-label="Delete section"
                      disabled={draft.sections.length <= 1}
                      onClick={() => removeSection(index)}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <FieldLabel htmlFor={`legal-${slug}-h-${index}`}>Heading</FieldLabel>
                  <Input
                    id={`legal-${slug}-h-${index}`}
                    maxLength={limits.heading || 160}
                    value={section.heading}
                    onChange={(event) => updateSection(index, { heading: event.target.value })}
                    className="h-10 rounded-xl"
                  />
                  {fieldError("heading") ? <p className="text-xs text-destructive">{fieldError("heading")}</p> : null}
                </div>
                <div className="space-y-1.5">
                  <FieldLabel htmlFor={`legal-${slug}-b-${index}`}>Text</FieldLabel>
                  <Textarea
                    id={`legal-${slug}-b-${index}`}
                    rows={Math.min(14, Math.max(4, section.body.split("\n").length + 1))}
                    maxLength={limits.body || 8000}
                    value={section.body}
                    onChange={(event) => updateSection(index, { body: event.target.value })}
                    className="resize-y rounded-xl font-normal leading-relaxed"
                  />
                  {fieldError("body") ? <p className="text-xs text-destructive">{fieldError("body")}</p> : null}
                </div>
              </div>
            );
          })}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="rounded-xl" disabled={draft.sections.length >= maxSections} onClick={addSection}>
              <Plus className="mr-2 size-4" />
              Add section
            </Button>
            <Button variant="ghost" className="rounded-xl text-xs" onClick={() => setDraft(toDraft(state.defaults))}>
              <RotateCcw className="mr-1 size-3.5" />
              Use the default text
            </Button>
          </div>
        </CardContent>
      </Card>

      <SettingSaveBar
        id={`legal-${slug}`}
        what={`${label} page`}
        isChanged={isChanged}
        history={state.history || []}
        onDiscard={() => setDraft(toDraft(state.value))}
        onSave={(note) => setting.save(draft, note)}
        onRestore={(versionId) => setting.restore(versionId)}
        saveDescription="The page on the website shows the new text within a minute or two. The current text is kept in History, so this can be undone."
        notePlaceholder="e.g. Reviewed by the team"
      />
    </div>
  );
};

const LegalPagesEditor = () => {
  const [slug, setSlug] = useState(PAGES[0].slug);
  const [dirty, setDirty] = useState(false);
  const current = PAGES.find((page) => page.slug === slug) || PAGES[0];

  const choose = (next) => {
    if (next === slug) return;
    if (dirty && !window.confirm("This page has changes that are not saved. Leave them?")) return;
    setDirty(false);
    setSlug(next);
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-200">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <p>
          {/* round 8 (lead): the defaults are the pages the website shows today */}
          These are the texts the website shows today. Each page stays exactly as it is now until you save it here; after that the website shows your saved text.
          When the team is ready, rewrite each page to match our offer (20/40/40 + 18% GST, the 20% back if no expert is assigned in 48 hours, refunds only by a Catalance manager, free changes until the client approves each part) and save it.
        </p>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Legal pages">
        {PAGES.map((page) => (
          <Button
            key={page.slug}
            role="tab"
            aria-selected={page.slug === slug}
            variant={page.slug === slug ? "default" : "outline"}
            size="sm"
            className="rounded-full"
            onClick={() => choose(page.slug)}
          >
            {page.label}
          </Button>
        ))}
      </div>

      <LegalPageForm key={current.slug} slug={current.slug} label={current.label} onDirtyChange={setDirty} />
    </div>
  );
};

export default LegalPagesEditor;
