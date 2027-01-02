import { Link } from "react-router-dom";
import { AlertTriangle, ArrowDown, ArrowUp, Bot, ExternalLink, Eye, EyeOff, Plus, Trash2, Users, Workflow } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { engineSetting, normalizeTestNumber, serverRolloutText } from "./bot-control-utils";

// How the WhatsApp question bot behaves (backend/src/modules/whatsapp-agent/brain/settings.js).
// `settings` is always complete here; the server stores only what differs from the defaults.

function SettingRow({ id, title, description, checked, onChange }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <div className="space-y-0.5">
        <Label htmlFor={id} className="font-medium">
          {title}
        </Label>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      <Switch id={id} checked={Boolean(checked)} onCheckedChange={onChange} />
    </div>
  );
}

const ROLLOUT_OPTIONS = [
  { value: "server", title: "As the server is set up", description: (server) => `Right now ${serverRolloutText(server) || "the server decides"}.` },
  { value: "off", title: "Off: everyone gets the old bot", description: () => "The old button-menu bot answers every number. Use this to stop the new bot quickly." },
  { value: "numbers", title: "Only test numbers", description: () => "The numbers below get the new bot; everyone else keeps the old one. Best for trying it out." },
  { value: "everyone", title: "Everyone", description: () => "Every WhatsApp customer gets the new bot." },
];

// What runs when a client starts a project (brain/settings.js → engine).
const ENGINE_OPTIONS = [
  {
    value: "bot_control",
    title: "Bot Control flow (same as the preview)",
    description: "Your questions, messages and settings from this page: the proposal with its two options, then the 20% payment link. What you see in the preview is what clients get.",
  },
  {
    value: "test_numbers",
    title: "Bot Control flow for test numbers only",
    description: "The numbers below get the Bot Control flow; every other client keeps the Sales Bot. Best for trying the new flow on real chats first.",
  },
  {
    value: "sales_bot",
    title: "Sales Bot (old flow)",
    description: "The Sales Bot's own fixed conversation takes over once the client picks a service, as before.",
  },
];

export default function BotSettingsEditor({ settings, defaults, services = [], server = null, onChange }) {
  if (!settings || !defaults) {
    return (
      <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
        Settings did not load. The server may need the latest backend update.
      </p>
    );
  }

  const set = (section, patch) => onChange({ ...settings, [section]: { ...settings[section], ...patch } });
  const setValue = (section, value) => onChange({ ...settings, [section]: value });

  // ---------------------------------------------------------------- services in their WhatsApp order
  const order = settings.services.order || [];
  const hidden = new Set(settings.services.hidden || []);
  const ordered = [...order.map((id) => services.find((s) => s.id === id)).filter(Boolean), ...services.filter((s) => !order.includes(s.id))];
  const move = (index, delta) => {
    const ids = ordered.map((s) => s.id);
    const target = index + delta;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    set("services", { order: ids });
  };
  const toggleHidden = (id) => {
    const next = new Set(hidden);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    set("services", { hidden: [...next], order: ordered.map((s) => s.id) });
  };
  const visibleCount = ordered.filter((s) => !hidden.has(s.id)).length;

  const numbersText = (settings.rollout.numbers || []).join("\n");
  const engine = engineSetting(settings.engine);
  const engineNumbersText = engine.numbers.join("\n");
  const badEngineNumbers = engine.numbers.filter((n) => String(n).trim() && !normalizeTestNumber(n));
  const setEngine = (patch) => setValue("engine", { ...engine, ...patch });
  const budget = settings.budgetOptions || [];
  const timeline = settings.timelineOptions || [];

  return (
    <div className="space-y-6">
      {/* ------------------------------------------------ who gets the new bot */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Users className="h-5 w-5 text-primary" />
            Who gets the new bot
          </CardTitle>
          <CardDescription>
            The new bot asks your service questions, writes the proposal and finds experts. Numbers that don&apos;t get it keep the old button-menu bot.
            The change applies within 30 seconds of publishing.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <RadioGroup value={settings.rollout.mode} onValueChange={(mode) => set("rollout", { mode })} className="gap-3">
            {ROLLOUT_OPTIONS.map((option) => (
              <label
                key={option.value}
                htmlFor={`rollout-${option.value}`}
                className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${settings.rollout.mode === option.value ? "border-primary bg-primary/5" : ""}`}
              >
                <RadioGroupItem id={`rollout-${option.value}`} value={option.value} className="mt-0.5" />
                <span className="space-y-0.5">
                  <span className="block font-medium">{option.title}</span>
                  <span className="block text-sm text-muted-foreground">{option.description(server)}</span>
                </span>
              </label>
            ))}
          </RadioGroup>
          {settings.rollout.mode === "numbers" ? (
            <div className="space-y-1.5">
              <Label htmlFor="rollout-numbers">Test numbers (one per line, with country code)</Label>
              <Textarea
                id="rollout-numbers"
                value={numbersText}
                onChange={(event) => set("rollout", { numbers: event.target.value.split(/\n/) })}
                placeholder={"919876543210\n918888888888"}
                rows={4}
                className="font-mono text-sm"
              />
            </div>
          ) : null}
          {settings.rollout.mode === "everyone" ? (
            <div className="flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>All customers switch to the new bot when you publish. Try it with test numbers first if you have not yet.</span>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* ------------------------------------------------ what runs "Start a project" */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Workflow className="h-5 w-5 text-primary" />
            Start a project runs on
          </CardTitle>
          <CardDescription>Choose which flow talks to a client from the first service tap to the payment link. Payments, experts and the AI PM work the same either way.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <RadioGroup value={engine.mode} onValueChange={(mode) => setEngine({ mode })} className="gap-3">
            {ENGINE_OPTIONS.map((option) => (
              <label
                key={option.value}
                htmlFor={`engine-${option.value}`}
                className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${engine.mode === option.value ? "border-primary bg-primary/5" : ""}`}
              >
                <RadioGroupItem id={`engine-${option.value}`} value={option.value} className="mt-0.5" />
                <span className="space-y-0.5">
                  <span className="block font-medium">{option.title}</span>
                  <span className="block text-sm text-muted-foreground">{option.description}</span>
                </span>
              </label>
            ))}
          </RadioGroup>
          {engine.mode === "test_numbers" ? (
            <div className="space-y-1.5">
              <Label htmlFor="engine-numbers">Test numbers for the Bot Control flow (one per line)</Label>
              <Textarea
                id="engine-numbers"
                value={engineNumbersText}
                onChange={(event) => setEngine({ numbers: event.target.value.split(/\n/) })}
                placeholder={"9876543210\n919888888888"}
                rows={4}
                className="font-mono text-sm"
              />
              <p className="text-xs text-muted-foreground">
                A 10-digit Indian mobile number gets 91 in front when saved. Other countries: the number with its country code. A client already at the
                payment link or later stays with the Sales Bot for payment and experts.
              </p>
              {badEngineNumbers.length ? (
                <p className="text-xs text-destructive">Not a phone number: {badEngineNumbers.slice(0, 3).join(", ")}</p>
              ) : null}
            </div>
          ) : null}
          {server?.salesAllowlistOn ? (
            <div className="flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>
                The Sales Bot is limited to its own list of numbers on this server (WHATSAPP_SALES_FLOW_ALLOWLIST). This choice applies only to the numbers on
                that list; every other number gets the Bot Control flow, and its proposal is paid on the website (no payment link in WhatsApp).
              </span>
            </div>
          ) : null}
          {server && server.salesFlowEnabled === false ? (
            <div className="flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>
                The Sales Bot is off on this server (WHATSAPP_SALES_FLOW_ENABLED), so no payment link can be sent: the bot saves the proposal and clients open it on the
                website to pay.
              </span>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* ------------------------------------------------ AI */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Bot className="h-5 w-5 text-primary" />
            AI
          </CardTitle>
          <CardDescription>The AI understands typed messages and answers questions using your instructions, FAQs and knowledge.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <SettingRow
            id="ai-enabled"
            title="AI replies"
            description="Off: the bot only uses buttons, lists and your questions. Typed questions get the &quot;our team can answer it&quot; message."
            checked={settings.ai.enabled}
            onChange={(enabled) => set("ai", { enabled })}
          />
          <div className="space-y-1.5">
            <Label htmlFor="ai-model">AI model (optional)</Label>
            <Input
              id="ai-model"
              value={settings.ai.model}
              onChange={(event) => set("ai", { model: event.target.value })}
              placeholder={server?.model ? `Server default: ${server.model}` : "openai/gpt-4o-mini"}
              className="font-mono text-sm"
              disabled={!settings.ai.enabled}
            />
            <p className="text-xs text-muted-foreground">An OpenRouter model id. Leave empty for the server default. Try a new model in the preview before publishing.</p>
          </div>
        </CardContent>
      </Card>

      {/* ------------------------------------------------ sign-up and questions */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Sign-up and project questions</CardTitle>
          <CardDescription>
            How the questions are asked (an AI conversation or fixed questions) and how the AI asks them are in the <strong>Questions</strong> tab.
            The questions themselves are set per service in{" "}
            <Link to="/admin/service-questions" className="inline-flex items-center gap-1 text-primary hover:underline">
              Service Questions <ExternalLink className="h-3 w-3" />
            </Link>
            .
          </CardDescription>
        </CardHeader>
        <CardContent className="divide-y">
          <SettingRow
            id="ask-email"
            title="Ask new numbers for their email"
            description="Off: the account is made right after the name; the email can be added on the website."
            checked={settings.signup.askEmail}
            onChange={(askEmail) => set("signup", { askEmail })}
          />
          <SettingRow
            id="client-to-expert"
            title="Clients can sign up as experts"
            description='A client who taps or types "Get hired" ("I want to work with you") signs up as an expert in the same chat: email if needed, then the expert role is added and they wait for approval. Off: they are sent to the website.'
            checked={settings.signup.clientToExpert !== false}
            onChange={(clientToExpert) => set("signup", { clientToExpert })}
          />
          <SettingRow
            id="prefill"
            title="Fill answers from the first message"
            description='"I need a 5-page website for my cafe in Pune" already answers some questions; the AI fills those in so they are never asked (AI conversation and fixed questions). A question can override this in Service Questions.'
            checked={settings.questions.prefillFromMessage}
            onChange={(prefillFromMessage) => set("questions", { prefillFromMessage })}
          />
          <SettingRow
            id="show-price-range"
            title="Show the price range in the first reply"
            description='Once the service is known, the first reply starts with its price range and usual time from Sales Bot → Price table ("Price first" text in Messages). Only for a new lead asking about a service, and only once: never for a complaint, an expert or a client with a live project. Off: the range comes later.'
            checked={settings.questions.showPriceRange !== false}
            onChange={(showPriceRange) => set("questions", { showPriceRange })}
          />
          <SettingRow
            id="timeline-from-price"
            title="Timeline from the price table"
            description='When the client did not say a timeline (or could not say), the proposal uses the price table&apos;s usual time for the service. The timeline is never "To be discussed".'
            checked={settings.questions.timelineFromPrice !== false}
            onChange={(timelineFromPrice) => set("questions", { timelineFromPrice })}
          />
          <SettingRow
            id="side-questions"
            title="Answer questions asked in between (fixed questions)"
            description='"What is the difference between these options?" gets a short AI answer, then the question again. Off: the customer is asked to answer first. The AI conversation always answers.'
            checked={settings.questions.answerSideQuestions}
            onChange={(answerSideQuestions) => set("questions", { answerSideQuestions })}
          />
          <SettingRow
            id="auto-name"
            title="Skip the name question"
            description="The name is known from sign-up, so a &quot;What's your name?&quot; question is filled in, not asked."
            checked={settings.questions.autoFillName}
            onChange={(autoFillName) => set("questions", { autoFillName })}
          />
        </CardContent>
      </Card>

      {/* ------------------------------------------------ budget and timeline */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Timeline and budget buttons</CardTitle>
          <CardDescription>
            Timeline buttons are shown when a service has no timeline question of its own. WhatsApp allows 3 buttons of up to 20 characters. The bot no
            longer asks for the budget (it recommends one from the price table), so the budget buttons only serve chats that were already at that
            question; the amount is what the project gets when one is tapped.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-2">
            <p className="text-sm font-medium">
              Budget <span className="font-normal text-muted-foreground">(older chats only)</span>
            </p>
            {budget.map((option, index) => (
              <div key={index} className="flex items-center gap-2">
                <Input
                  value={option.label}
                  onChange={(event) => setValue("budgetOptions", budget.map((o, i) => (i === index ? { ...o, label: event.target.value } : o)))}
                  placeholder="Under ₹25k"
                  maxLength={40}
                  aria-label={`Budget button ${index + 1} text`}
                />
                <div className="relative w-36 shrink-0">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">₹</span>
                  <Input
                    type="number"
                    min={500}
                    step={500}
                    value={option.amount}
                    onChange={(event) => setValue("budgetOptions", budget.map((o, i) => (i === index ? { ...o, amount: event.target.value === "" ? "" : Number(event.target.value) } : o)))}
                    className="pl-6"
                    aria-label={`Budget button ${index + 1} amount`}
                  />
                </div>
                <Button variant="ghost" size="icon" onClick={() => setValue("budgetOptions", budget.filter((_, i) => i !== index))} disabled={budget.length <= 1} aria-label="Remove">
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            {budget.length < 3 ? (
              <Button variant="outline" size="sm" onClick={() => setValue("budgetOptions", [...budget, { label: "", amount: 50000 }])}>
                <Plus className="mr-1 h-4 w-4" />
                Add budget button
              </Button>
            ) : null}
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium">Timeline</p>
            {timeline.map((label, index) => (
              <div key={index} className="flex items-center gap-2">
                <Input
                  value={label}
                  onChange={(event) => setValue("timelineOptions", timeline.map((l, i) => (i === index ? event.target.value : l)))}
                  placeholder="1 month"
                  maxLength={40}
                  aria-label={`Timeline button ${index + 1}`}
                />
                <Button variant="ghost" size="icon" onClick={() => setValue("timelineOptions", timeline.filter((_, i) => i !== index))} disabled={timeline.length <= 1} aria-label="Remove">
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            {timeline.length < 3 ? (
              <Button variant="outline" size="sm" onClick={() => setValue("timelineOptions", [...timeline, ""])}>
                <Plus className="mr-1 h-4 w-4" />
                Add timeline button
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {/* ------------------------------------------------ services */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Services on WhatsApp</CardTitle>
          <CardDescription>
            The order of the service list (a WhatsApp list shows 10 rows; more go on a second page) and which services the bot offers. A hidden service is
            not listed and not matched from typed messages. {visibleCount} of {ordered.length} shown.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!ordered.length ? (
            <p className="text-sm text-muted-foreground">The service list did not load.</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {ordered.map((service, index) => {
                const isHidden = hidden.has(service.id);
                return (
                  <li key={service.id} className={`flex items-center gap-2 px-3 py-2 ${isHidden ? "opacity-60" : ""}`}>
                    <span className="w-6 text-right text-xs text-muted-foreground">{isHidden ? "–" : index + 1 - ordered.slice(0, index).filter((s) => hidden.has(s.id)).length}</span>
                    <div className="min-w-0 flex-1">
                      <p className={`truncate text-sm font-medium ${isHidden ? "line-through" : ""}`}>{service.name}</p>
                      {service.description ? <p className="truncate text-xs text-muted-foreground">{service.description}</p> : null}
                    </div>
                    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => move(index, -1)} disabled={index === 0} aria-label="Move up">
                      <ArrowUp className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => move(index, 1)} disabled={index === ordered.length - 1} aria-label="Move down">
                      <ArrowDown className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="sm" className="h-8 w-24" onClick={() => toggleHidden(service.id)} disabled={!isHidden && visibleCount <= 1}>
                      {isHidden ? <EyeOff className="mr-1 h-4 w-4" /> : <Eye className="mr-1 h-4 w-4" />}
                      {isHidden ? "Hidden" : "Shown"}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* ------------------------------------------------ round 8 (B1): a number with a live project */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">When a number with a live project writes</CardTitle>
          <CardDescription>
            A client with a paid or running project, or the expert hired on one, never gets a sales reply or a price. They get a short reply with Talk to a human and
            Open project. If they ask for a new service, the bot asks: About my project or New project.
          </CardDescription>
        </CardHeader>
        <CardContent className="divide-y">
          <SettingRow
            id="live-to-chat"
            title="Send the message to the project chat"
            description='The message is saved in the project chat as "[via WhatsApp] ...", so the team and the AI PM can read it there.'
            checked={(settings.liveProject || defaults.liveProject || {}).toChat !== false}
            onChange={(toChat) => setValue("liveProject", { ...(settings.liveProject || defaults.liveProject || {}), toChat })}
          />
          <SettingRow
            id="live-email-manager"
            title="Email the project manager"
            description="The project's manager gets an email with the message and a link to the project. Repeats are merged as set in Admin → Emails."
            checked={(settings.liveProject || defaults.liveProject || {}).emailManager !== false}
            onChange={(emailManager) => setValue("liveProject", { ...(settings.liveProject || defaults.liveProject || {}), emailManager })}
          />
        </CardContent>
      </Card>

      {/* ------------------------------------------------ experts and team */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Experts and the team</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="max-experts">Experts to show (1 to 10)</Label>
              <Input
                id="max-experts"
                type="number"
                min={1}
                max={10}
                value={settings.experts.maxShown}
                onChange={(event) => set("experts", { maxShown: event.target.value === "" ? "" : Number(event.target.value) })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pause-minutes">Pause the bot after a team reply (minutes)</Label>
              <Input
                id="pause-minutes"
                type="number"
                min={1}
                max={1440}
                value={settings.teamPauseMinutes}
                onChange={(event) => setValue("teamPauseMinutes", event.target.value === "" ? "" : Number(event.target.value))}
              />
              <p className="text-xs text-muted-foreground">When someone from the team replies from the inbox, the bot stays quiet for this long.</p>
            </div>
          </div>
          <SettingRow
            id="match-score"
            title="Show the match score"
            description='"92% match" in the expert list and on expert cards.'
            checked={settings.experts.showMatchScore}
            onChange={(showMatchScore) => set("experts", { showMatchScore })}
          />
        </CardContent>
      </Card>
    </div>
  );
}
