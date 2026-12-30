# AI PM training ("AI PM Control")

Admins train the AI project manager from **Admin → AI PM Control** (`/admin/ai-pm/control`), the
same way the WhatsApp bot is trained from WhatsApp Bot Control. Training is versioned: admins edit a
draft, test it in the sandboxed **Test lab**, then publish. The engine reads only the published
version. Without the table (migration not applied) or without training, the AI PM behaves exactly as
before.

Locked rules (code only; training can never change them): the AI never approves a phase, discusses a
payment (it only sends the fixed payment texts with amounts from the plan, WS-D), changes scope, price,
deadline or the expert, or promises any of them. Every
outgoing message still goes through `guard.js`. Working days (Mon–Sat), the time zone and messages to
the Catalance team are not settings.

## Files

| File | What it does |
|---|---|
| `content.js` | The training's shape and `validateContent(input) → { ok, value, errors }`, `contentStats`, `contentWarnings` |
| `messages.js` | Catalog of every fixed sentence (`aiPmMessageCatalog()`, groups, `SAMPLE_VARS`), `createAiPmTexts(overrides) → t(key, vars)`, `hasOverride`, `validateMessages` (safety-checks reworded text) |
| `settings.js` | `AI_PM_SETTINGS_FIELDS`/`GROUPS`, `DEFAULT_AI_PM_SETTINGS`, `resolveAiPmSettings(stored)`, `validateAiPmSettings(input) → { stored, errors }` |
| `store.js` | Versions in `ai_pm_brain_versions` (Prisma `AiPmBrain`): `getLive` (30 s cache, never throws), `getState`, `saveDraft`, `publish`, `rollback`, `getVersion`; `getLiveAiPmBrain()` |
| `runtime.js` | Turns training into what the engine uses: knowledge picking for answers, style text for the AI wording step, service notes |
| `simulator.js` (+ `sandbox-world.js`) | The Test lab: runs the **real** engine and composer on a sample project in memory |
| `teach.js` | The AI helper: turns "tell the AI PM what to do differently" into proposed edits |
| `starter-content.js` | Catalance's real AI PM facts as starter FAQs/notes/style |
| `admin-router.js` | Admin API, mounted at `/api/ai-pm/training` |

## Content shape (`validateContent(...).value`)

```js
{
  instructions: "",                    // style: how the AI PM writes (tone, habits). Used by the AI wording step.
  faqs:     [{ id, question, answer }],// answers the AI PM may give clients/experts (used as answer sources)
  notes:    [{ id, title, text }],     // longer knowledge (process, how Catalance works)
  services: { [serviceKey]: "" },      // extra guidance per kind of project (SOP serviceKey: website, seo, ...)
  messages: { [catalogKey]: "" },      // reworded fixed sentences, only the changed ones
  settings: { [fieldKey]: value },     // only values that differ from DEFAULT_AI_PM_SETTINGS
}
```

## Engine contract (engine integration)

- `createAiPmEngine(deps)` takes `deps.getBrain: async () => content | null` (default in `index.js`:
  `getLiveAiPmBrain`). It is called once per run (in `loadContext`); errors mean `null`. The engine
  keeps `ctx.brain` (content or null) and `ctx.rules = resolveAiPmSettings(ctx.brain?.settings)`.
- Every composer method takes an optional `brain` argument (content or null) and returns
  `{ subject, body, language, polished, trace }`:
  ```js
  trace = {
    template: "the fixed text before AI wording",
    overrides: ["daily.intro", ...],   // catalog keys the team reworded that this message used
    style: true|false,                 // the team's style (instructions) was given to the AI wording step
    polish: "ai" | "template",         // which text was sent
    polishRejected: null | "plain reason",
    knowledge: [{ type: "faq"|"note"|"service", id, title }], // what an answer was based on
  }
  ```
- With `brain` null/empty and default settings, every composer output is byte-identical to today.
- Settings used by the engine: `aiWriting`, `language`, `answerQuestions`, `confidence`,
  `maxDailyTasks`, `maxRevisionRounds`, `progressWhenNoNews`, `newProjectClientMode`,
  `expertChannels`, `clientChannels`, the escalation thresholds, `workStartHour`/`workEndHour`
  (holding messages), `dailyRunHour`/`followupHour` (scheduler).

## Admin API (`/api/ai-pm/training`, requireAuth + requireAdmin)

All responses `{ data }`; errors `{ message, errors?, code? }` with 400/404/409/502/503.
`teach`, `starter` and `simulate` take the editor's content from the request, so they work on unsaved
edits and before the migration is applied (`available: false`).

```
GET  /                  → { data: { available, draft, live, versions, catalog, groups, samples,
                                    settingsFields, settingsGroups, settingsDefaults, limits,
                                    services: [{ key, name }], scenarios, lockedRules: [string],
                                    status: { enabled, llm, model, dryRun, autoStart,
                                              projects: { running, total }, openEscalations, drafts },
                                    trainingModel } }
PUT  /draft             { content, expectedUpdatedAt? }  → { data: { draft, warnings } }
DELETE /draft                                            → { data: { removed } }   (back to the live version)
POST /publish           { content?, note? }              → { data: { live } }
POST /rollback          { version }                      → { data: { live } }
GET  /versions/:version                                  → { data: { version } }
POST /check             { content, reviewed? }           → { data: { value, errors, warnings, stats, checklist } }
POST /teach             { request, content }             → { data: { content, changes, summary, errors } }
POST /starter           { content }                      → { data: { content, changes, skipped } }
POST /simulate          { content? | useLive, steps, serviceKey?, projectTitle?, useAi? }
                                                         → { data: SimulationResult }
```

`changes` (teach/starter): `[{ type: "instructions"|"faq"|"note"|"service"|"message"|"setting",
action: "add"|"update"|"remove"|"reset", key?, label, before?, after? }]`.

`checklist`: `[{ id, label, done, hint, tab }]` (tab = overview|teach|knowledge|messages|rules|lab|history).

## Honesty and safety of the AI wording

The AI may reword a fixed message only when its version keeps every numbered task line, task title,
link and number, adds no number, passes `guard.js`, never says "freelancer" and keeps "AI" when the
message says it comes from the AI project manager. Otherwise the fixed wording is sent and the reason
is kept in `trace.polishRejected` (and logged at most once per kind and reason per hour). The team's
style is given to the AI together with who reads the message (client, expert or team).

## Test lab (`simulator.js`)

`runAiPmSimulation({ content, steps, serviceKey, projectTitle, useAi, llm, prisma, logger })`

- Builds an in-memory world (fake Prisma for the AI PM tables, chat, users and the project), sample
  people (client "Priya", expert "Arjun"), and the **real** `createAiPmEngine` with the real composer
  (`llm` only when `useAi`), the real chat reader, the real messenger with capture functions (nothing
  leaves the server), and the verifier with a stubbed fetch (links are not opened; a link that looks
  like real work counts as checked). `getBrain` returns `content`.
- The plan comes from the SOP for `serviceKey` (DB SOPs read-only through the real `prisma` when given,
  else the built-in defaults). The fake clock starts on a Monday 09:55 IST.
- `prisma` (real) is only read, never written. No outbox row, message, email or notification is real.
- Steps (replayed from the start on every run):
  `{ action: "start" }` (start the AI, first messages) ·
  `{ action: "daily" }` (next working morning) · `{ action: "followup" }` (15:00 reminder) ·
  `{ action: "evening" }` (the 19:00 check: silent expert alert) ·
  `{ actor: "client"|"expert", text }` (a chat message; read right away) ·
  `{ action: "approve" }` (the client approves the part waiting for approval) ·
  `{ action: "pay" }` (WS-D: the client pays the open payment link, made-up Razorpay; sandbox-payments.js).
- `SIMULATION_SCENARIOS`: `[{ id, title, description, steps }]` ready-made scripts.

```js
SimulationResult = {
  project: { title, serviceKey, serviceName, phases: [{ name, status, tasks: [{ title, status, statusText,
             dueDate, dueText /* "Thu 7 Jan" */, waitingForClient? /* true while waiting on the client */ }] }] },
  usedAi: boolean,
  steps: [{
    index, label, at: "Mon 10:00", actor: "system"|"client"|"expert", text?,
    messages: [{ to: "CLIENT"|"FREELANCER"|"PM", toName, kind, subject, body, channels,
                 status: "SENT"|"DRAFT"|"QUEUED"|"BLOCKED", polished, language, trace }],
    escalations: [{ type, title, whatHappened, decisionNeeded }],
    reads: [{ actor, text, type, confidence, summary }],   // how the AI understood each message
    changes: ["plain sentence", ...],                       // task/phase changes the AI made
  }],
  warnings: ["plain sentence"],
}
```
