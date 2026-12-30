import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ExternalLink, Loader2, MessageCircleQuestion, Plus, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";

// How the WhatsApp bot asks a client about their project (backend: whatsapp-agent/interview.js).
// settings.questions: { mode: "fixed" | "ai", maxQuestions, quickReplies, noTimeline } (complete settings here).
// interview: { guide, services: { serviceId: notes } }: the admins' question training.

const GUIDE_MAX = 6000;
const NOTES_MAX = 3000;

const GUIDE_IDEAS = [
  "Start by asking what their business does.",
  "Ask about one thing per message.",
  "Keep budget and timeline for the end.",
  "When a question is unclear to them, give an example answer.",
  "Use their first name once, at the start.",
  "If they are unsure about the budget, suggest our budget ranges.",
  "Ask a short follow-up when an answer is vague.",
];

const MODES = [
  {
    value: "ai",
    title: "AI conversation",
    badge: "Trained by you",
    description:
      "The AI finds out what each service's questions ask, in a natural chat: its own order and words, follow-ups when an answer is vague, nothing asked twice, side questions answered. You train how it asks below.",
  },
  {
    value: "fixed",
    title: "Fixed questions",
    description: "Each service's questions are asked one by one, exactly as written in Service Questions, with buttons for the options.",
  },
];

function Count({ value, max }) {
  const length = String(value || "").length;
  return <span className={`text-xs ${length > max ? "font-medium text-destructive" : "text-muted-foreground"}`}>{length.toLocaleString()} / {max.toLocaleString()}</span>;
}

function Checklist({ state }) {
  if (!state || state.loading) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading the questions…
      </p>
    );
  }
  if (state.error) return <p className="text-sm text-destructive">{state.error}</p>;
  return (
    <ol className="space-y-1.5 text-sm">
      {state.items.map((item) => (
        <li key={item.id} className="rounded-md border px-3 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium">{item.ask}</span>
            <Badge variant={item.required ? "secondary" : "outline"} className="h-5 px-1.5 text-[10px]">
              {item.required ? "Needed" : "Optional"}
            </Badge>
            {item.conditional ? (
              <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                Only after some answers
              </Badge>
            ) : null}
            {item.notedOnly ? (
              <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                Noted by the AI, never asked
              </Badge>
            ) : item.builtIn ? (
              <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                Asked by the bot
              </Badge>
            ) : null}
          </div>
          {item.options?.length ? <p className="mt-0.5 text-xs text-muted-foreground">Options: {item.options.join(" · ")}</p> : null}
        </li>
      ))}
    </ol>
  );
}

export default function QuestionFlowEditor({ api, settings, interview, services = [], aiReady = true, onSettingsChange, onInterviewChange }) {
  const [open, setOpen] = useState([]);
  const [checklists, setChecklists] = useState({}); // serviceId → { loading, items, error, key }

  if (!settings?.questions) {
    return (
      <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
        The question settings did not load. The server may need the latest backend update.
      </p>
    );
  }

  const questions = settings.questions;
  const aiOn = questions.mode === "ai";
  const guide = interview?.guide || "";
  const notes = interview?.services || {};
  const setQuestions = (patch) => onSettingsChange({ ...settings, questions: { ...questions, ...patch } });
  const setGuide = (value) => onInterviewChange({ ...interview, guide: value });
  const setNotes = (id, value) => onInterviewChange({ ...interview, services: { ...notes, [id]: value } });
  // Services whose summary comes without a timeline (Settings → questions.noTimeline).
  const noTimeline = new Set(questions.noTimeline || []);
  const setTimelineNeeded = (id, needed) => {
    const next = new Set(noTimeline);
    if (needed) next.delete(id);
    else next.add(id);
    setQuestions({ noTimeline: [...next] });
  };

  const addIdea = (idea) => {
    const line = `- ${idea}`;
    if (guide.includes(idea)) return;
    setGuide(guide.trim() ? `${guide.replace(/\s+$/, "")}\n${line}` : line);
  };

  // What the AI must find out per service, loaded when the service is opened. The timeline options
  // follow the editor's (unsaved) buttons; the budget is never asked, so it has none.
  const optionsKey = JSON.stringify({ timelineOptions: settings.timelineOptions, questions: { noTimeline: questions.noTimeline || [] } });
  const loadChecklist = async (serviceId) => {
    const cached = checklists[serviceId];
    if (cached && cached.key === optionsKey && !cached.error) return;
    setChecklists((current) => ({ ...current, [serviceId]: { loading: true, key: optionsKey } }));
    try {
      const data = await api(`/checklist/${encodeURIComponent(serviceId)}?settings=${encodeURIComponent(optionsKey)}`);
      setChecklists((current) => ({ ...current, [serviceId]: { items: data?.items || [], key: optionsKey } }));
    } catch (error) {
      setChecklists((current) => ({ ...current, [serviceId]: { error: error?.message || "The questions did not load.", key: optionsKey } }));
    }
  };

  const onOpenChange = (values) => {
    setOpen(values);
    for (const id of values) if (!open.includes(id)) void loadChecklist(id);
  };

  const aiBlocked = aiOn && (!aiReady || settings.ai?.enabled === false);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <MessageCircleQuestion className="h-5 w-5 text-primary" />
            How the bot asks about a project
          </CardTitle>
          <CardDescription>
            After a client picks a service, the bot finds out what that service&apos;s questions ask, plus the timeline. Then it shows the
            summary and writes the proposal. The budget is never asked: the bot notes an amount the client names, gives prices from the price table
            when asked, and otherwise recommends a budget in the summary.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <RadioGroup value={questions.mode} onValueChange={(mode) => setQuestions({ mode })} className="gap-3">
            {MODES.map((mode) => (
              <Label
                key={mode.value}
                htmlFor={`qmode-${mode.value}`}
                className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 font-normal ${questions.mode === mode.value ? "border-primary bg-primary/5" : ""}`}
              >
                <RadioGroupItem id={`qmode-${mode.value}`} value={mode.value} className="mt-0.5" />
                <span className="space-y-0.5">
                  <span className="flex items-center gap-2 font-medium">
                    {mode.title}
                    {mode.badge ? <Badge className="h-5 px-1.5 text-[10px]">{mode.badge}</Badge> : null}
                  </span>
                  <span className="block text-sm text-muted-foreground">{mode.description}</span>
                </span>
              </Label>
            ))}
          </RadioGroup>
          {aiBlocked ? (
            <div className="flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>
                {!aiReady ? "The AI is not configured on this server" : "AI replies are switched off in Settings"}, so the fixed questions are used
                until it is on.
              </span>
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="max-questions">Most questions the bot asks</Label>
              <Input
                id="max-questions"
                type="number"
                min={3}
                max={20}
                value={questions.maxQuestions}
                onChange={(event) => setQuestions({ maxQuestions: event.target.value === "" ? "" : Number(event.target.value) })}
                className="w-28"
              />
              <p className="text-xs text-muted-foreground">
                3 to 20 (default 4), in both modes. Every question counts: service questions, the AI&apos;s questions, the description and the
                timeline buttons. At this number only the questions ticked Required are still asked, then the summary.
              </p>
            </div>
            {aiOn ? (
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-0.5">
                  <Label htmlFor="quick-replies">Tap options</Label>
                  <p className="text-xs text-muted-foreground">The AI adds up to 3 buttons when its question has clear choices. Clients can always type.</p>
                </div>
                <Switch id="quick-replies" checked={Boolean(questions.quickReplies)} onCheckedChange={(quickReplies) => setQuestions({ quickReplies })} />
              </div>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <Card className={aiOn ? "" : "opacity-80"}>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Sparkles className="h-5 w-5 text-primary" />
            Train how the AI asks
          </CardTitle>
          <CardDescription>
            Tell it like you would brief a new sales person: the tone, what to ask first, how much per message, when to ask the budget, what to
            follow up on. One rule per line. Your general Instructions and Knowledge also apply.
            {aiOn ? "" : " Used when the AI conversation is on."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Textarea
            value={guide}
            onChange={(event) => setGuide(event.target.value)}
            rows={9}
            className="font-mono text-sm"
            placeholder={"- Start by asking what their business does.\n- Ask about one thing per message.\n- Keep budget and timeline for the end.\n- If they are unsure about the budget, suggest our budget ranges."}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {GUIDE_IDEAS.map((idea) => (
                <button
                  key={idea}
                  type="button"
                  onClick={() => addIdea(idea)}
                  disabled={guide.includes(idea)}
                  className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs text-muted-foreground transition hover:border-primary hover:text-foreground disabled:opacity-40"
                >
                  <Plus className="h-3 w-3" />
                  {idea}
                </button>
              ))}
            </div>
            <Count value={guide} max={GUIDE_MAX} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Per service: timeline and notes</CardTitle>
          <CardDescription>
            Open a service to choose whether its summary needs a timeline (both modes), see what the AI must find out for it, and add notes for that
            service only, e.g. &quot;Always ask for a website they
            like&quot; or &quot;For SEO, ask which city their customers are in&quot;. To add, remove or reword a question, use{" "}
            <Link to="/admin/service-questions" className="inline-flex items-center gap-1 text-primary hover:underline">
              Service Questions <ExternalLink className="h-3 w-3" />
            </Link>
            .
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!services.length ? (
            <p className="text-sm text-muted-foreground">The services did not load.</p>
          ) : (
            <Accordion type="multiple" value={open} onValueChange={onOpenChange} className="rounded-lg border px-3">
              {services.map((service) => {
                const value = notes[service.id] || "";
                return (
                  <AccordionItem key={service.id} value={service.id}>
                    <AccordionTrigger className="text-sm hover:no-underline">
                      <span className="flex items-center gap-2">
                        {service.name}
                        {value.trim() ? <Badge className="h-5 px-1.5 text-[10px]">Notes</Badge> : null}
                        {noTimeline.has(service.id) ? (
                          <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                            No timeline
                          </Badge>
                        ) : null}
                      </span>
                    </AccordionTrigger>
                    <AccordionContent className="space-y-4 pb-4">
                      <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
                        <div className="space-y-0.5">
                          <Label htmlFor={`timeline-${service.id}`}>Timeline needed</Label>
                          <p className="text-xs text-muted-foreground">
                            On: the summary waits for a timeline (asked with the timeline buttons if the client has not said one). Off: the timeline is
                            not asked for {service.name}; one the client mentions is still noted. Both question modes.
                          </p>
                        </div>
                        <Switch
                          id={`timeline-${service.id}`}
                          checked={!noTimeline.has(service.id)}
                          onCheckedChange={(needed) => setTimelineNeeded(service.id, needed)}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <p className="text-xs font-medium uppercase text-muted-foreground">What the AI must find out</p>
                        <Checklist state={checklists[service.id]} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor={`notes-${service.id}`}>Notes for {service.name}</Label>
                        <Textarea
                          id={`notes-${service.id}`}
                          value={value}
                          onChange={(event) => setNotes(service.id, event.target.value)}
                          rows={4}
                          placeholder={"- Ask for a website they like.\n- If they sell online, ask how many products."}
                        />
                        <div className="flex justify-end">
                          <Count value={value} max={NOTES_MAX} />
                        </div>
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                );
              })}
            </Accordion>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
