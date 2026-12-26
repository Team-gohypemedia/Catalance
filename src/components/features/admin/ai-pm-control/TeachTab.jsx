import { useRef, useState } from "react";
import { toast } from "sonner";
import { BookOpenText, Lightbulb, Loader2, PenLine, Sparkles, WandSparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { TEACH_EXAMPLES, applyChange, comparableContent, normalizeContent, plural } from "./control-utils";
import { Callout, CharCount, TextArea } from "./parts";
import TeachReview from "./TeachReview";

const list = (value) => (Array.isArray(value) ? value : []);
const itemText = (item) => (typeof item === "string" ? item : item?.label || item?.title || item?.question || item?.key || "");

const STYLE_TIPS = [
  "One habit per line works best.",
  "Say who it is for: experts, clients or both.",
  "Give an example sentence when the tone matters.",
  "The style changes the wording only. The locked rules and the safety check still apply.",
  "Leave out money, prices and payment details: the AI PM never talks about them.",
];

export default function TeachTab({ content, setContent, ctx, warnings, errors, status, trainingModel, aiWritingOn, onTeach, onStarter, onOpenTab }) {
  const [request, setRequest] = useState("");
  const [teaching, setTeaching] = useState(false);
  const [teachError, setTeachError] = useState("");
  const [starting, setStarting] = useState(false);
  const [review, setReview] = useState(null);
  const requestRef = useRef(null);

  const aiReady = status?.llm !== false;

  const announceApplied = () =>
    toast.success("Applied to your draft. Try it in the Test lab, then publish.", {
      action: { label: "Open Test lab", onClick: () => onOpenTab("lab") },
    });

  const runTeach = async () => {
    const text = request.trim();
    if (!text || teaching) return;
    setTeaching(true);
    setTeachError("");
    try {
      const result = await onTeach(text);
      const changes = list(result?.changes);
      setReview({
        title: changes.length ? `The AI suggests ${plural(changes.length, "change")}` : "No change proposed",
        request: text,
        summary: result?.summary || "",
        changes,
        states: {},
        errors: list(result?.errors).map(itemText).filter(Boolean),
        proposed: result?.content || null,
        baseKey: comparableContent(content, ctx),
        undoTo: null,
        canUndo: true,
        readOnly: false,
      });
      if (changes.length) setRequest("");
    } catch (error) {
      const message = error?.message || "The AI helper could not make that change.";
      setTeachError(error?.errors?.length ? `${message} ${error.errors.join(" ")}` : message);
    } finally {
      setTeaching(false);
    }
  };

  const applyOne = (index) => {
    if (!review?.proposed) return;
    const next = applyChange(content, review.changes[index], review.proposed);
    if (!next) {
      setReview((existing) => ({ ...existing, states: { ...existing.states, [index]: "failed" } }));
      return;
    }
    const undoTo = review.undoTo || content;
    setContent(next);
    setReview((existing) => ({ ...existing, undoTo, states: { ...existing.states, [index]: "applied" } }));
  };

  const applyAll = () => {
    if (!review?.proposed) return;
    const untouched = !Object.values(review.states).includes("applied") && comparableContent(content, ctx) === review.baseKey;
    const undoTo = review.undoTo || content;
    if (untouched) {
      setContent(normalizeContent(review.proposed));
      setReview((existing) => ({ ...existing, undoTo, states: Object.fromEntries(existing.changes.map((_, index) => [index, "applied"])) }));
      announceApplied();
      return;
    }
    let next = content;
    const states = { ...review.states };
    review.changes.forEach((change, index) => {
      if (states[index] === "applied") return;
      const applied = applyChange(next, change, review.proposed);
      if (applied) {
        next = applied;
        states[index] = "applied";
      } else {
        states[index] = "failed";
      }
    });
    setContent(next);
    setReview((existing) => ({ ...existing, undoTo, states }));
    if (Object.values(states).includes("failed")) toast.warning("Some changes could not be applied because the editor changed meanwhile.");
    else announceApplied();
  };

  const undo = () => {
    if (!review?.undoTo) return;
    setContent(review.undoTo);
    setReview((existing) => ({ ...existing, title: "Undone: your draft is back to how it was", undoTo: null, states: {}, readOnly: false }));
    toast.message("Undone. Your draft is back to how it was.");
  };

  const runStarter = async () => {
    if (starting) return;
    setStarting(true);
    try {
      const result = await onStarter();
      const changes = list(result?.changes);
      const skipped = list(result?.skipped).map(itemText).filter(Boolean);
      if (!changes.length) {
        toast.message("Catalance's starter knowledge is already in your training.");
        setReview({ title: "Starter knowledge", summary: "Everything in the starter set is already in your training.", changes: [], states: {}, errors: [], skipped, readOnly: true, canUndo: false });
        return;
      }
      const undoTo = content;
      setContent(normalizeContent(result?.content));
      setReview({
        title: `Added ${plural(changes.length, "item")} of Catalance's starter knowledge`,
        summary: "These are in your draft now. Read them, change anything that is not right, then try them in the Test lab.",
        changes,
        states: Object.fromEntries(changes.map((_, index) => [index, "applied"])),
        errors: [],
        skipped,
        proposed: result?.content || null,
        undoTo,
        canUndo: true,
        readOnly: true,
      });
      toast.success("Starter knowledge added to your draft.");
    } catch (error) {
      toast.error(error?.message || "The starter knowledge could not be added.");
    } finally {
      setStarting(false);
    }
  };

  const styleWarnings = warnings.filter((warning) => warning?.type === "instructions");
  const styleErrors = errors.filter((error) => /^The instructions/.test(error));
  const overLimit = content.instructions.trim().length > ctx.limits.instructions;

  return (
    <div className="space-y-6">
      {/* ------------------------------------------------ teach */}
      <Card className="overflow-hidden rounded-3xl border-border/60 shadow-xs">
        <div className="bg-gradient-to-br from-primary/10 via-primary/5 to-transparent p-5 sm:p-6">
          <div className="flex flex-col gap-1">
            <h2 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
              <WandSparkles className="h-5 w-5 text-primary" aria-hidden="true" />
              Tell the AI PM what to do differently
            </h2>
            <p className="max-w-3xl text-sm text-muted-foreground">
              Write it the way you would tell a new project manager. The AI helper turns it into changes to the style, knowledge, messages or rules
              and shows you each one before anything changes.{trainingModel && typeof trainingModel === "string" ? ` Uses ${trainingModel}.` : ""}
            </p>
          </div>
          <div className="mt-4 space-y-3">
            <Label htmlFor="teach-request" className="sr-only">
              What should the AI PM do differently?
            </Label>
            <TextArea
              id="teach-request"
              ref={requestRef}
              value={request}
              onChange={(event) => setRequest(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  void runTeach();
                }
              }}
              placeholder="For example: Be warmer with clients, use their first name, and never send more than 3 tasks in a morning."
              rows={4}
              maxLength={4000}
              disabled={teaching}
              className="min-h-28 resize-y bg-background text-base"
            />
            <div className="flex flex-wrap gap-2" aria-label="Examples">
              {TEACH_EXAMPLES.map((example) => (
                <button
                  key={example}
                  type="button"
                  className="rounded-full border bg-background/70 px-3 py-1 text-left text-xs text-muted-foreground transition hover:border-primary hover:text-foreground disabled:opacity-50"
                  onClick={() => {
                    setRequest(example);
                    requestRef.current?.focus();
                  }}
                  disabled={teaching}
                >
                  {example}
                </button>
              ))}
            </div>
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-muted-foreground">Ctrl + Enter to send. Nothing goes live until you publish.</p>
              <Button onClick={() => void runTeach()} disabled={!aiReady || teaching || !request.trim()} className="rounded-full">
                {teaching ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Sparkles className="mr-2 h-4 w-4" aria-hidden="true" />}
                {teaching ? "Thinking…" : "Suggest changes"}
              </Button>
            </div>
            {!aiReady ? (
              <Callout tone="info" title="The AI helper is off on this server">
                <p>It needs an AI key on the server. You can still change everything by hand in the tabs.</p>
              </Callout>
            ) : null}
            {teachError ? (
              <Callout tone="danger" title="The AI helper could not do that">
                <p>{teachError}</p>
              </Callout>
            ) : null}
          </div>
        </div>
        {review ? (
          <CardContent className="pt-5">
            <TeachReview
              review={review}
              fields={ctx.fields}
              readOnly={review.readOnly}
              onApply={applyOne}
              onApplyAll={applyAll}
              onUndo={undo}
              onDiscard={() => setReview(null)}
            />
          </CardContent>
        ) : null}
      </Card>

      {/* ------------------------------------------------ style */}
      <Card className="rounded-3xl border-border/60 shadow-xs">
        <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-start sm:justify-between sm:space-y-0">
          <div className="space-y-1.5">
            <CardTitle className="flex items-center gap-2 text-base">
              <PenLine className="h-4 w-4 text-primary" aria-hidden="true" />
              Style: how the AI PM writes
            </CardTitle>
            <CardDescription>Tone and habits for every message the AI words for clients and experts.</CardDescription>
          </div>
          <Button variant="outline" size="sm" className="shrink-0 rounded-full" onClick={() => void runStarter()} disabled={starting}>
            {starting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <BookOpenText className="mr-2 h-4 w-4" aria-hidden="true" />}
            Add Catalance&apos;s starter knowledge
          </Button>
        </CardHeader>
        <CardContent>
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
            <div className="space-y-2">
              <Label htmlFor="style-text" className="sr-only">
                Style
              </Label>
              <TextArea
                id="style-text"
                value={content.instructions}
                onChange={(event) => setContent((existing) => ({ ...existing, instructions: event.target.value }))}
                placeholder={"- Greet people by their first name.\n- Keep messages short: 3 to 5 lines.\n- With clients, be warm and calm; with experts, be clear and direct.\n- Write in Hinglish when the person writes in Hinglish."}
                rows={12}
                aria-invalid={overLimit || styleErrors.length ? true : undefined}
                className="min-h-64 resize-y leading-relaxed"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  {aiWritingOn && status?.llm !== false
                    ? "Used by the AI wording step on every message."
                    : "AI wording is off, so messages go out in the fixed wording. The style is used once it is on."}
                </span>
                <CharCount value={content.instructions} max={ctx.limits.instructions} />
              </div>
              {styleErrors.map((error) => (
                <p key={error} className="text-xs font-medium text-destructive">
                  {error}
                </p>
              ))}
              {styleWarnings.map((warning) => (
                <Callout key={warning.message} tone="warning">
                  <p>{warning.message}</p>
                </Callout>
              ))}
            </div>
            <aside className="space-y-2 rounded-2xl border bg-muted/20 p-4">
              <p className="flex items-center gap-2 text-sm font-semibold">
                <Lightbulb className="h-4 w-4 text-primary" aria-hidden="true" />
                Tips
              </p>
              <ul className="space-y-2 text-sm text-muted-foreground">
                {STYLE_TIPS.map((tip) => (
                  <li key={tip} className="flex gap-2">
                    <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                    <span>{tip}</span>
                  </li>
                ))}
              </ul>
            </aside>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
