# WhatsApp sales flow: contracts between the parts

Spec: [SPEC.txt](./SPEC.txt) (text of the PDF "Catalance WhatsApp Bot: Final Spec for Conversions", Dec 23 2026).
Shared data: [constants.js](./constants.js), [lead-store.js](./lead-store.js), [llm-json.js](./llm-json.js). Schema: models
`WhatsAppBotSetting`, `WhatsAppLead`, `WhatsAppLeadEvent`, `WhatsAppPrepayment` at the end of `backend/prisma/schema.prisma`,
migration `backend/prisma/migrations/20261223120000_add_whatsapp_sales_flow/`. **Do not change the schema, constants.js,
lead-store.js or llm-json.js** without asking the lead (you may ADD exports to constants.js only if the lead agrees).

## Product intent (what the owner asked for)

1. The bot follows the spec's flow for leads (mostly from Click-to-WhatsApp ads): hello → business → 2–5 AI questions →
   inspiration → 2 priced options → proposal + 20% pay link → paid → choose experts → expert accepts.
2. **The AI decides the questions.** The spec is direction, not a fixed script: the planner chooses what to ask next and words
   it for this lead (their business, what they already said, their language), with tap options.
3. **The AI checks every user answer** (is it really an answer to the question? gibberish, "not sure", a question back, a
   price question?) and **every bot reply before it is sent** (rules + an AI judge for AI-written text).
4. Existing systems keep working exactly as before. Everything new is behind `WHATSAPP_SALES_FLOW_ENABLED=true`
   (+ optional `WHATSAPP_SALES_FLOW_ALLOWLIST`). With the switch off, nothing changes for anyone.

## Hard rules for every part

- **Additive only.** Existing files may only get additive, behaviour-preserving changes (new optional parameters with old
  defaults, new hooks that do nothing when no listener is registered). Never refactor, reformat or rename existing code.
- **Tests never touch real services**: no real database (except the final e2e on a throwaway local Postgres run by the
  lead), no real WhatsApp/email/Razorpay/Meta/OpenRouter calls, no `.env` loading. Inject fakes. Test files:
  `backend/src/modules/whatsapp-agent/sales/__tests__/<part>-*.test.mjs`, run with `node --test <file>` from `backend/`.
- Never print or commit secrets. Never run migrations or writes against any database from `.env`.
- Never ask the lead for a budget, a timeline/deadline, or a tech stack. Never invent a price: every ₹ amount comes from the
  admin price table (settings `price_table`) or is computed from it (GST, 20%, totals).
- Never say: that experts can be replaced, how experts are paid, the word "freelancer" (say "expert"), urgency/countdown lines,
  repeated payment asks, or any promise not written in the spec. Plain words (no API, CRM, tech stack, backend, SaaS...).
- WhatsApp limits: ≤ 3 reply buttons, button title ≤ 20 chars, list ≤ 10 rows, row title ≤ 24, row description ≤ 72,
  interactive body ≤ 1024. Use the builders in `../whatsapp-payloads.js` (they clamp).
- Language: `lead.language` is `"en" | "hi" | "hinglish"`. Every text the lead sees is in that language.
- Times are IST (`Asia/Kolkata`). Business hours Mon–Sat 9:00–21:00. No follow-ups 21:00–9:00.
- ESM, Node 20+, no new npm dependencies (express, zod, razorpay, node-cron, prisma are available).
- Every outward action is idempotent (dedupe by DB field or `WhatsAppLeadEvent`), because webhooks retry.

## File ownership (only the owner edits a file; read anything)

| Part | Owner of |
|---|---|
| **A** settings, pricing, admin | `sales/settings.js`, `sales/pricing.js`, `sales/admin-router.js`, frontend admin page + its route in `src/App.jsx` + admin sidebar entry |
| **B** AI brain | `sales/language.js`, `sales/validate.js`, `sales/understand.js`, `sales/planner.js`, `sales/checker.js`, `sales/answers.js`, `sales/responder.js` |
| **C** inspiration | `sales/inspiration.js` |
| **D** payments | `sales/payments.js`, `sales/meta-events.js`, `sales/receipt.js`, `sales/payments-router.js`, `backend/src/index.js` (raw body + scheduler start line), `src/components/client/client-proposal/ClientProposalDataContext.jsx` (Pay & Start skip only) |
| **E** experts, handoff, follow-ups | `backend/src/services/proposal-events.service.js` (new), additive edits in `backend/src/controllers/proposal.controller.js` and `backend/src/services/proposal-auto-send.service.js`, `sales/experts.js`, `sales/handoff.js`, `sales/acceptance.js`, `sales/followups.js` |
| **F** flow + wiring | `sales/sales-flow.js`, `sales/proposal-doc.js`, `sales/index.js`, `../agent.js`, `../index.js`, `../router.js`, `../platform.js` (additive only), `../whatsapp-payloads.js`, `../whatsapp-sender.js`, `../plain-words.js`, `backend/src/routes/whatsapp-webhook.routes.js` |

Proposal statuses (existing system): expert accepts an invite = `ACCEPTED` (actor FREELANCER), which hires the expert →
project `AWAITING_PAYMENT`. Proposals the expert accepted before this rule may still be `QUOTED`; the client hiring one sets
`ACCEPTED` (actor CLIENT) → project `AWAITING_PAYMENT`. New projects and projects that get invites are v3 (pricing only).
| lead | `constants.js`, `lead-store.js`, `llm-json.js`, `CONTRACTS.md`, schema/migration, `../llm.js` |

Parts are built at the same time. Code against the interfaces below; when another part's file does not exist yet, use a
fake in your tests. If an interface here is wrong or missing something, say so in your final report (do not silently
change another part's contract).

## Lead brief (`WhatsAppLead.brief`, JSON)

```js
{
  services: ["website"],        // 1–2 sales service keys (constants.SERVICE_KEYS), primary first
  serviceText: null,            // their words when the service is "other"
  business: "restaurant",       // constants.BUSINESS_KEYS
  businessText: "cafe",         // their words ("cafe", "dental clinic"); used in texts: "your cafe"
  businessName: "Brew Point",
  city: "Delhi",
  websiteUrl: null,
  budget: null,                 // ONLY when the lead volunteered it (rupees)
  wantsByDays: null,            // ONLY when the lead volunteered a deadline (days)
  topics: { goal: { q: "What should the website do for you most?", a: "Take orders", at: "ISO" } }, // by COVERAGE topic
  asked: ["goal"],              // topics already asked (never ask twice)
  questionCount: 1,             // 2b questions/recommendations asked so far
  pending: null,                // the question waiting for an answer: { topic, text, options: [{ title }], kind: "question"|"recommendation" }
  recommendation: null,         // last recommendation: { text, items: ["menu", ...], accepted: true|false|null }
  inspiration: null,            // { links: [{ url, title, line }], chosen: 1|2|3|null, skipped: false }
  scenarioId: null,             // price-table row id picked for the primary service
  notes: [],                    // other useful details from free text (max 10 short strings)
  resume: null,                 // internal to F: { stage, pending } to return to after a side question
  serviceBy: "tap",             // internal to F: how the main service was chosen ("tap" | "ad" | "text"); a tap is never swapped by typed text
  optOut: null,                 // { at, source: "agent" | "sales" } after STOP: no follow-ups ever (kept on a new project)
  bot: null,                    // { at } another business's auto-reply bot: no follow-ups, no team alerts (a tap clears it)
  // A Bot Control lead (section G) has only: origin: "bot_control", services, serviceTitle, serviceText (other), business /
  // businessText, answers: [{ q, a }] (≤ 15), understandDone, inspiration { skipped }, scenarioId, optionTexts, summaryFor, startedAt.
}
```

## Lead options (`WhatsAppLead.options`, JSON) = `pricing.buildOptions()` result

```js
{
  rowId: "web_business", service: "website", scenario: "Business website, 5 to 8 pages",
  unit: "one_time" | "month", time: "2 to 3 weeks",
  range: { low: 10000, high: 25000, openEnded: false },   // the row
  recommendedBudget: { low: 12000, high: 22000 },          // = basic.price .. recommended.price ("I'd recommend a budget of about ₹X to ₹Y")
  basic: { price: 12000 }, recommended: { price: 22000 },  // both ≤ brief.budget when a budget was given and fits
  budgetTooLow: false,                                     // brief.budget < smallest fitting price → `smaller` holds the nearest smaller scope
  smaller: null | { rowId, scenario, price, time },
  parts: null | [{ service, rowId, scenario, price, unit, time }], total: null | number, // two services: one option each + total
  gstRate: 0.18,
  adSpendNote: false,                                      // true: t("sales.ad_spend") goes with the plan (row checkbox; default on for ads rows)
}
```
`lead.chosenOption` is `"basic" | "recommended" | "smaller" | "combo"`; `lead.amount` the chosen price (rupees, before GST).
A Bot Control lead's options come from `options-api.buildPlanOptions()` (section G): same shape plus `origin: "bot_control"`,
`basic/recommended.includes: [...]`, `range: null`, `openEnded`.

## A. settings + pricing + admin

`sales/settings.js`
```js
export const DEFAULT_SETTINGS; // { [SETTING_KEYS.*]: value } — see shapes below
export const validateSetting = (key, value) => ({ ok, value, errors });           // zod; unknown keys rejected
export const createSettingsStore = ({ prisma, cacheMs = 30000, now }) => ({ get(key), getAll(), set(key, value, { userId }), reset(key) });
export const createMemorySettingsStore = (overrides = {}) => same interface;       // for tests
export const getSettingsStore = () => singleton with the real prisma (lazy import of ../../../lib/prisma.js)
```
`get(key)` returns the stored value deep-merged over the default (never null). Shapes and defaults:
- `price_table`: `{ gstRate: 0.18, rows: DEFAULT_PRICE_ROWS }` (row: `{ id, service, scenario, low, high, openEnded?, unit, time, basic?, recommended?, includes?, adSpendNote? }`; optional `basic`/`recommended` override the computed prices; `includes: { basic: string[], recommended: string[] }` = what each plan includes (≤ 5 items of ≤ 48 characters, no dashes or emojis; a newline-separated string is accepted; empty lists dropped; each list wins on its own, an empty Recommended = Basic + the code's extras); `adSpendNote: boolean` = say "Ad spend is paid by you directly to Meta or Google." with the plan, proposal page and receipt (unset = on for ads rows))
- `talk_to_expert`: `{ number: "918447788703", alertWhatsapp: ["918447788703"], alertEmails: [], highValueThreshold: 30000, routes: { talk, high_value, payment_failed, new_lead } }`; each route `{ whatsapp: [], emails: [] }` (≤ 10 each; numbers stored as digits with 91, emails lower case). An empty route uses `alertWhatsapp` / `alertEmails` (section I.3).
- `links`: `{ reviewsUrl: "", expertSignupPath: EXPERT_SIGNUP_PATH, samples: {} }` (reviewsUrl empty = never share a reviews link; `samples: { [price service]: [{ title ≤ 60, url https }] }`, ≤ 3 per service, empty lists dropped. The reviews link and the chosen service's samples go in one message just before the pay link, once per project (`brief.trustLinksFor`); nothing when both are empty)
- `followups`: `{ enabled: true, firstAfterHours: [3, 6], secondAfterDays: [3, 4], maxPerStage: 2, templateName: "", templates: { quiet_price, quiet_proposal, payment_reminder, expert_accepted }, paymentReminderHours: 24 }` (empty template = existing `catalance_notification_v2` via `sendWhatsappNotification`; each `templates` entry `{ name: "", language: "" }`, plus the shape read from Meta when picked: section I.2; `paymentReminderHours` 0 to 168, 0 = no payment reminder)
- `refunds`: `{ autoRefundNoAccept: false, noAcceptUpdateHours: 24, noAcceptRefundHours: 48 }`
- `company`: `{ legalName: "", gstin: "", address: "", invoiceFromEmail: "" }`: the only source of the company details. The receipt prints them (no fallback: empty fields are left out); the trust answers (`fixed.who`, `trust.location`, differentiators) name the office from `address` (`{office}` words; none when empty); the Razorpay link description starts with `legalName` (else "Catalance"); `invoiceFromEmail` is the receipt's reply-to; the website invoice PDF reads `GET /api/whatsapp-agent/sales/pay/company` (section D). There is no GST invoice numbering series.
- `add_ons`: `{ enabled: true, offers: { website: { service: "seo", fromPrice: 5000 }, store: { service: "social", fromPrice: 10000 }, app: { service: "seo", fromPrice: 5000 }, logo: { service: "social", fromPrice: 10000 }, social: { service: "ads", fromPrice: 2000 }, seo: { service: "social", fromPrice: 10000 }, ads: { service: "social", fromPrice: 10000 }, fix: { service: "seo", fromPrice: 5000 } } }`
- `inspiration`: `{ enabled: true, searchModel: "", fallback: {}, blockedDomains: [] }` (fallback key `"<service>:<business>"` or `"<service>"` → `[{ url, title, line }]`)
- `flow`: `{ marketplacePublic: false, minQuestions: 2, maxQuestions: 5, autoHireFirstAcceptance: true, aiJudge: true, judgeModel: "", plannerModel: "" }`

`sales/pricing.js` (pure functions; `table` = the `price_table` setting)
```js
rowsFor(table, priceService) → rows
serviceRange(table, salesServiceKey) → { low, high, openEnded, unit } | null     // whole service range ("Websites start at ₹5,000 and go up to ₹1 lakh+")
pickRow(table, { service, brief, text }) → row | null                            // keyword + brief rules (redesign/existing site, premium/3D, login/dashboard/portal, landing/1 page, shopify/woo ≤50 products vs custom/food ordering, android+iphone/both, local vs full SEO, logo vs brand kit, small fix vs maintenance); default = the most common row of the service
buildOptions(table, { row, budget = null, rows2 = null }) → options               // see "Lead options"; rows2 = [{ service, row }] for two services
smallerScope(table, { row, target }) → { rowId, scenario, price, time } | null   // "Can you do it for less?" at their number: cheaper row/scope, never a discount
gstOf(amount, rate = 0.18) → Math.round(amount * rate)
installments(price, rate = 0.18) → [{ part: 1, pct: 20, base, gst, total }, { part: 2, pct: 40, ... }, { part: 3, pct: 40, ... }] // part 1 of 18000 = { base: 3600, gst: 648, total: 4248 }
formatRupees(n) → "₹12,000" ; formatPrice(n, unit, lang) → "₹10,000 a month" ; formatRangeHigh(range, lang) → "₹1 lakh+" when openEnded
roundNice(n) → nearest 500 below ₹20,000, nearest 1,000 above
```
Basic ≈ low + 15% of the range, Recommended ≈ high − 15% (rounded nice, `basic < recommended`, both within the row).
With a budget: both ≤ budget; if budget < row.low → `budgetTooLow: true` + nearest smaller row that fits in `smaller`.
**The first installment must equal what `project-payment-plan.js` would charge for the same price** (D checks; A exposes `installments`).

`sales/admin-router.js` → `export const salesAdminRouter` (express Router; `requireAuth` + `requireAdmin` like `routes/admin.routes.js`):
`GET /settings` → `{ data: { settings, defaults } }` · `PUT /settings/:key` `{ value }` → `{ data: { key, value } }` (400 with errors) ·
`POST /settings/:key/reset` · `GET /leads?stage=&q=&limit=` · `GET /leads/:id` (lead + last 100 events) · admin controls
(section I): `GET /templates`, `POST /alerts/test`, `GET /settings/price_table/versions`,
`POST /settings/price_table/versions/:id/restore`.
F mounts it at `/api/whatsapp-agent/sales/admin` (lazily). Frontend admin page (A): price table editor (+ History / Restore),
Talk-to-an-expert number + alert phones/emails + ₹ threshold + the 4 alert routes with Test, reviews link, follow-up/refund
switches (+ the 4 template pickers, payment reminder hours), company details, add-ons, flow switches, recent leads, and the
prepayments list with "Approve refund" (calls D's endpoints below).

## B. AI brain

`sales/language.js`: `detectLanguage(text, previous = "en") → "en"|"hi"|"hinglish"` (Devanagari → hi; Roman Hindi words → hinglish; plain English → en; a button tap or a number keeps `previous`); `looksLikeRealName(name) → boolean` ("Priya Sharma", "Rohit" yes; "Gouravmoksh", "~ ✨", "Mr. Dev 007", brand-like single tokens no).

`sales/validate.js`: `isGibberish(text)`, `isNotSure(text)` ("not sure", "pata nahi", "nahi bas itna hi"...), `extractBudget(text) → number|null`, `extractDays(text) → number|null`, `extractUrl(text) → string|null`, `matchOption(text, options) → index|null`.

`sales/understand.js`
```js
export const INTENTS = ["answer", "price", "discount", "later", "think", "busy", "stop", "not_interested", "talk_to_human",
  "about", "trust", "side_question", "greeting", "menu", "freelancer", "proposal_link", "unclear"];
export const createUnderstander = ({ llm, logger, model = null }) => ({ understand });
understand({ text, lead, pending, stage, history = [] }) → Promise<{
  intent,                       // one of INTENTS
  trustKey: null | string,      // for intent "trust": an answers.js key under trust.* / fixed.*
  answer: null | { valid: boolean, value: string|null, optionIndex: number|null, reason: string|null }, // only when `pending` is set
  fields: { services?, serviceText?, business?, businessText?, businessName?, city?, websiteUrl?, budget?, wantsByDays?, name?, topics?: { [topic]: string }, notes?: string[] },
  language,                     // detected language of this message
  question: null | string,      // the lead's own question, for side_question / trust / price
}>
```
Rules first (fast, no LLM): STOP/later/think/busy, human phrases ("talk to someone", "call me", "insaan se baat", "expert se baat",
"I want to talk to a person", "agent", "human"), price ("how much", "kitna", "price", "cost", "charges", "rate"), discount ("less",
"kam", "discount", "cheaper", "sasta"), freelancer ("I'm a freelancer", "do you have work"), greetings, "menu". "Shopify",
"store", "sell products", "e-commerce" → services ["store"]. Then one LLM JSON call for the rest (validity of the answer,
extracted fields, side questions). Without an LLM: rules + `matchOption` + `isGibberish`/`isNotSure` (an unmatched short text is
`answer.valid = false`). Gibberish, "not sure", or a question back is **never** `valid`. `fields` include everything the message
says, even for later steps (so steps are skipped and nothing is asked twice). F never calls `understand` for a button tap.

`sales/planner.js`
```js
export const createPlanner = ({ llm, logger, model = null }) => ({ next });
next({ lead, brief, language, minQuestions = 2, maxQuestions = 5 }) → Promise<
  { done: true } |
  { done: false, kind: "question" | "recommendation", topic, text, options: [{ title }] } // 2–3 options (buttons) or up to 10 (list); typing is always allowed
>
```
The AI picks the next most useful unknown topic from `COVERAGE[primary service]` (direction, not a script: it may merge, reorder,
skip, or recommend instead of asking, e.g. "For a cafe, the most useful parts are a menu, WhatsApp orders and Google Maps. Shall I
include these?" [Yes, add these] [Something else]). Never a topic in `brief.asked`/`brief.topics`, never `FORBIDDEN_TOPICS`,
never more than `maxQuestions`; `done` once ≥ `minQuestions` were asked and the price row + inspiration can be chosen (or at
`maxQuestions`). Every text passes `checker` (via `guard`); the fallback is a fixed `QUESTION_BANK[topic][language]`.

`sales/checker.js`
```js
export const createReplyChecker = ({ llm, settings, logger, judge = true, model = null }) => ({ checkText, checkMessage, guard });
checkText(text, ctx) → Promise<{ ok: boolean, problems: string[], by: "rules" | "judge" }>
checkMessage(message, ctx) → same, for a built WhatsApp message (body, buttons, list rows, limits)
guard({ generate, fallback, ctx, maxAttempts = 2 }) → Promise<{ text, by: "ai" | "fallback", problems }>
// generate(problems: string[]) → Promise<string|null> (AI writes; problems from the previous try are fed back)
// ctx = { lead, stage, language, kind: "question"|"recommendation"|"answer"|"inspiration"|"options"|"free", allowedPrices?: number[], brief }
```
Rules (always, no LLM): forbidden budget/timeline/tech-stack questions; ₹ amounts not in `allowedPrices` ∪ prices derivable from the
price table; "freelancer"; expert replaceable / expert pay / guarantees not in the spec; urgency or countdown; jargon; wrong
language; more than one question; longer than ~350 characters for AI text; Meta limits. Judge (LLM JSON, when `judge` and the text
is AI-written): relevant to what the lead said, plain friendly words, not asking a known detail again, no invented facts or
promises (facts list = answers.js + the price table). Fixed texts from answers.js are pre-approved (rules only, problems logged).

`sales/answers.js` — every fixed text of the spec **word for word** in English, plus Hindi (Devanagari) and Hinglish with the same
meaning (spec gives some Hinglish lines; use them). `getAnswer(key, language = "en", vars = {}) → string | string[]` (falls back to
English; `{var}` placeholders). `serviceName(serviceKey, language, { plural })`, `businessName(businessKey, language)`,
`label(key, language, vars)` for button titles (≤ 20 chars in every language). Required keys:
- flow: `hello`, `hello_service` {service}, `welcome_back` {service}, `business_q`, `business_other_q`, `inspiration_intro` {business},
  `style_q`, `seo_link_q`, `budget_reco` {low} {high}, `options` {name} {basic} {basicIncludes} {recommended} {recommendedIncludes} {time},
  `options_monthly` (same vars, "a month"), `options_combo` {lines} {total}, `budget_too_low` {amount} {scope} {price},
  `price_range` {services} {low} {high}, `price_from` {services} {low}, `name_q`, `proposal` {total}, `pay_button` {amount},
  `paid` {name}, `invoice_note`, `experts_intro`, `experts_sent` {count}, `accepted_one` {expert} {start}, `accepted_many` {count},
  `still_finding`, `no_accept_refund`, `pay_failed`, `later`, `think`, `busy_q`, `reminder` {service}, `followup_1` {service},
  `followup_2` {service}, `talk_reply`, `after_hours`, `talk_prefill` {id} {business} {service} {amount}, `addon` {service} {price},
  `smaller_scope` {amount} {scope}, `fast_delivery` {service} {time}, `continue_q` {service}, `freelancer` {link}, `proposal_link` {link},
  `partner` {link}, `voice_note`, `not_understood`
- `about` (array of 3), `differentiators` (array)
- `fixed.refund` {link} (the 48 h no-expert refund + the website Refund Policy link, `/refund-policy`), `fixed.gst`, `fixed.who`, `fixed.login`, `fixed.hours`, `fixed.no_expert`
- money words shared with the Bot Control engine: `payment_plan`, `payment_plan_short` (20% to start, 40% after phase 2, 40% after
  phase 4: every service has 4 SOP phases, plan V1 of `project-payment-plan.js`), `refund_48h`, `change_rounds` {rounds},
  `change_rounds_free` {rounds}, `pm_updates`, `receipt_note`, `talk_prefill_bare` (Talk to a human before any plan).
  The only refund the bot promises is the 48 h no-expert one; no "design not liked" refund anywhere. `{rounds}` = the AI PM's
  "Change rounds included in each part" (`../change-rounds.js`, default 3); `trust.changes` / `trust.quality` use it too.
- `trust.*` — one per "Tricky questions" row: `scam`, `pay_before`, `pay_after`, `cash_emi`, `expert_disappears`, `direct_deal`,
  `cheaper_elsewhere`, `cheaper` {amount} {scope}, `past_work`, `ownership`, `domain_hosting`, `changes`, `deadline`, `fast` {service} {time},
  `privacy`, `location`, `bot`, `improve_site`, `multi_service`, `freelancer` {link}, `think`, `experts_before_pay`, `quality`, `gst`,
  `call_first`, `why_cheap`, `no_expert`, `reviews` {link}, `details_pdf` {link}, `busy`, `partner` {link}
- labels: `continue`, `talk`, `view_proposal`, `see_experts`, `send_request`, `send_top3`, `view_project`, `yes_add`,
  `something_else`, `yes`, `no`, `this_evening`, `tomorrow`, `no_need`, `try_again`, `basic` {price}, `recommended` {price},
  `style` {n}, `menu`, `choose_service`, `choose_business`, `hire` {name}, `add_it`, `no_thanks`, `go_ahead` {price}

`sales/responder.js`
```js
export const createResponder = ({ llm, checker, logger, model = null }) => ({ answerQuestion, describeOptions });
answerQuestion({ question, lead, language, settings }) → Promise<{ text, handoff: boolean }>
// Fixed/trust answer when one matches; else a short AI answer ONLY from known facts (answers.js + price table), checked by
// `checker.guard`; if it can't answer safely → handoff: true (F then offers Talk to an expert; never guess).
describeOptions({ brief, options, language }) → Promise<{ basic: string, recommended: string }>
// Short "what you get" lists from the brief: basic "menu, WhatsApp, Google Maps", recommended "all that + table booking,
// online orders". Checked; fallback from the row scenario.
```

## C. inspiration

`sales/inspiration.js`
```js
export const createInspirationFinder = ({ llm, settings, fetchImpl = fetch, checker = null, logger, now = Date.now, cacheMs = 86400000 }) => ({ find, prefetch, checkUrl });
find({ service, business, businessText, brief, language }) → Promise<{ links: [{ url, title, line }], source: "web" | "fallback" | "skip" | "none" }>
prefetch(input) → void   // starts `find` in the background (F calls it during step 2b); `find` reuses the in-flight/cached result
checkUrl(url) → Promise<boolean>
```
SEO → `{ links: [], source: "skip" }` (F asks for their website link instead). Web search through OpenRouter (`askJson(llm, {
plugins: [{ id: "web", max_results: 8 }], model: settings.inspiration.searchModel || null })`) for ~6 real references that fit
the service and business (websites for website/store/fix leads, Instagram pages for social, logos for logo/branding, ad examples
for ads), then check each opens (https, GET ≤ 4 s, status 200–399, not a login wall/parked domain/blocked domain), keep 3, one line
each (≤ 90 chars, what is nice about it, in the lead's language). Never presented as our work; no mock-ups. Fallback: settings
`inspiration.fallback["<service>:<business>"] || ["<service>"]`, also checked. `find` never throws and returns within ~12 s.

## D. payments (20% before hire)

`sales/payments.js`
```js
export const createPrepaymentService = ({ prisma, razorpay, settings, leadStore, now, logger, callbackUrl, frontendUrl }) => ({
  createLink,          // ({ lead, user, project, clientPrice, retryOf = null }) → { prepayment, shortUrl, amounts: { base, gst, total } }
  confirmFromCallback, // (query) → { ok, prepayment, status }   Razorpay redirect (signature checked)
  handleWebhook,       // ({ rawBody, signature }) → { ok }       optional, needs RAZORPAY_WEBHOOK_SECRET
  pollOpen,            // ({ limit = 20 }) → number               fetch CREATED links (newest first, < 24 h): PAID / EXPIRED / CANCELLED
  onPaid,              // (fn) → unsubscribe; fn({ prepayment, lead }) once per prepayment (F sends the chat confirmation)
  onFailed,            // (fn) → unsubscribe; fn({ prepayment, lead }) when a link expires/cancels/fails (F sends one retry)
  applyOnHire,         // ({ projectId, proposalId }) → { applied: boolean, reason }
  requestRefund,       // ({ prepaymentId, reason }) → REFUND_PENDING (or REFUNDED at once when refunds.autoRefundNoAccept)
  approveRefund,       // ({ prepaymentId, adminId }) → Razorpay refund → REFUNDED
  latestForProject,    // (projectId) → prepayment | null
  onProposalEvent,     // (event) → Promise — E's proposal event; when it is the CLIENT hiring an expert on a project with a PAID
                       // prepayment, calls applyOnHire. F registers it: registerProposalEventHook("whatsapp-sales-prepayment", s.onProposalEvent)
});
export const getPrepaymentService = () => singleton (real prisma, Razorpay from the same env as controllers/payment code);
```
- Amount: 20% of `clientPrice` + 18% GST, rupees → paise for Razorpay, and **equal to what `project-payment-plan.js` would charge
  for installment 1 of the same price** (check it; on any difference log + use the plan's number).
- The prepayment never touches `Project.spent` until hire. `applyOnHire` (called from E's proposal-event when the client hires):
  same steps as the website's `verifyUpfrontPayment` success path (atomic `updateMany where spent: 0`, status, budget, open-to-work
  sync, expert notification, `handleProjectPaymentSucceeded` with the same Razorpay payment id so the Meta Purchase dedupes),
  status APPLIED; amount mismatch → status MISMATCH + team alert, never a silent wrong amount.
- `onPaid` fires within seconds: from the callback redirect, the webhook (if configured) and `pollOpen` (F's scheduler runs it every
  ~20 s while links are open). Marking PAID is atomic (`updateMany where status: "CREATED"`), so listeners fire once.
- On paid: save the payer's email from the Razorpay payment to the user when the user only has the synthetic
  `phone-…@` email and the email is free; send the receipt email (`sales/receipt.js`, "Keep this email as your payment receipt", next parts after phase 2 / phase 4,
  uses settings `company`); `meta-events.sendPurchase`.
- One retry only: `createLink({ retryOf })` refuses a second retry of the same chain.
- `sales/meta-events.js`: `sendLeadSubmitted({ lead, project })`, `sendPurchase({ lead, prepayment })` → Meta Conversions API with
  `action_source: "business_messaging"`, `messaging_channel: "whatsapp"`, `user_data.ctwa_clid` (only when the lead has one; else
  skip), dataset `META_WA_DATASET_ID || META_PIXEL_ID`, token `META_CAPI_ACCESS_TOKEN`, event ids `lead_<projectId>` /
  `purchase_<razorpayPaymentId>`. Never throws; records `WhatsAppLeadEvent` `meta_lead` / `meta_purchase`; sets `leadEventSentAt`.
- `sales/payments-router.js` → `export const salesPaymentsRouter`: `GET /callback` (Razorpay redirect → confirm → small page "Payment
  received, go back to WhatsApp" with a wa.me button), `POST /webhook` (raw body), admin (`requireAuth` + `requireAdmin`):
  `GET /admin/prepayments?status=`, `POST /admin/prepayments/:id/refund`, `POST /admin/prepayments/:id/recheck`; signed in
  (`requireAuth`): `GET /company` → `{ data: { legalName, gstin, address } }` from the `company` setting (empty strings when
  unset or unreadable; never the email or anything else), for the website invoice PDF (`src/shared/lib/invoice-pdf.js`).
  F mounts it at `/api/whatsapp-agent/sales/pay` (lazily). D adds the raw-body parser for that one webhook path in
  `backend/src/index.js` and one guarded line to start F's scheduler: `if (process.env.WHATSAPP_SALES_FLOW_ENABLED === "true")
  import("./modules/whatsapp-agent/sales/index.js").then((m) => m.startSalesScheduler?.()).catch(...)`.
- Frontend: after a hire on the website, skip `PayAndStartDialog` when the project already has `spent > 0` (the WhatsApp prepayment
  was applied) and show a short "Already paid on WhatsApp" toast instead. No other frontend change.
- Installments 2 and 3 stay on the website's Pay & Start (same 3 parts); not in this scope.

## E. experts, handoff, follow-ups, proposal events

`backend/src/services/proposal-events.service.js` (new, generic, no knowledge of WhatsApp)
```js
export const registerProposalEventHook = (name, fn) => void;   // same name replaces (hot reload safe)
export const emitProposalEvent = (event) => Promise<void>;      // awaits all hooks, each ≤ 4 s, errors logged and swallowed
// event = { type: "proposal.created" | "proposal.status_changed", proposalId, projectId, freelancerId, ownerId,
//           fromStatus, toStatus, actorId, actorRole: "CLIENT"|"FREELANCER"|"ADMIN"|"SYSTEM", at: Date }
```
Emitted (additively, after the DB change succeeded, inside try/catch) from `proposal.controller.js` `createProposal` and
`updateProposalStatus`, and for invites created by `sendProjectToSelectedFreelancers`. With no hooks registered it does nothing.
`sendProjectToSelectedFreelancers({ ..., keepPrivate = false })`: when true, a DRAFT project is not switched to OPEN.

`sales/experts.js`
```js
export const createExpertFinder = ({ prisma, platform, frontendUrl, logger }) => ({ top, sendRequests });
top({ projectId, service, business, amount, limit = 5, excludeIds = [] }) → Promise<ExpertCard[]>
// ExpertCard = { freelancerId, name, photoUrl: string|null (real uploads only, never the random avatar), rating: number|null
//   (from real Review rows), reviewCount, projectsDone (CompletedProject), links: [{ url, title }] (≤ 2, same niche first),
//   deliveryTime: string|null, profileUrl, price: number|null }
// Only experts who can do it at `amount` (their price ≤ amount / 2, the expert's share in the v3 plan); best fit, then rating.
sendRequests({ user, projectId, freelancerIds }) → Promise<{ sent: [{ freelancerId, proposalId }], skipped: [{ freelancerId, reason }] }>
// through sendProjectToSelectedFreelancers with keepPrivate: true (max 5 open invites rule stays).
```

`sales/handoff.js`
```js
export const createHandoff = ({ settings, leadStore, notify, frontendUrl, now, logger }) => ({ talkLink, talkToExpert, alertHighValue, alertTeam, isBusinessHours });
talkLink({ lead, project, amount }) → { url, text }  // https://wa.me/<settings number>?text=<answers talk_prefill>
talkToExpert({ lead, project, user, reason: "button" | "typed", chat = null }) → Promise<{ url, outsideHours }> // chat: [{ role, content }], the Talk number also gets it // alert: WhatsApp template + email to settings recipients: name, number, need, business, amount, proposal link, ad (referral); dedupe 10 min; sets talkToExpertAt
alertHighValue({ lead, project, amount }) → Promise<boolean>   // once per lead (highValueAlertAt) when amount ≥ threshold
alertTeam({ lead, project, subject, details }) → Promise<void>
isBusinessHours(date = now()) → boolean                         // Mon–Sat 9–21 IST
// notify = { whatsappTemplate({ to, title, message, link }), email({ to, subject, text, html }) } — real ones wrap
// sendWhatsappNotification and the existing email sender; tests inject fakes.
```

`sales/acceptance.js`
```js
export const createAcceptanceHandler = ({ prisma, leadStore, settings, sendToLead, platform, logger, now }) => ({ onProposalEvent, hire });
```
Registered by F (`registerProposalEventHook("whatsapp-sales-acceptance", h.onProposalEvent)`). When an expert says yes on a project
that has a `WhatsAppLead` (find the status that means "expert accepted the invite" in the existing code): first acceptance →
`accepted_one` with [View project] and — when `flow.autoHireFirstAcceptance` — hire that expert at once through the existing client
hire path (`platform.updateProposalStatusAs` as the client); when more than one has accepted and nobody is hired yet →
`accepted_many` with one `ws_hire:<proposalId>` button per expert (≤ 3). `hire({ lead, user, proposalId })` is also called by F for
a `ws_hire` tap. Stage → `accepted`/`hired`. Idempotent per proposal (lead events `accepted:<proposalId>`).

`sales/followups.js`
```js
export const createSalesScheduler = ({ prisma, leadStore, settings, sendToLead, experts, handoff, payments, now, logger }) => ({ tick, planFollowUp });
planFollowUp(lead, { now }) → patch   // F applies it after every bot turn: { followUpStage, followUpCount, nextFollowUpAt } (counter resets when the stage changes)
tick() → Promise<{ followUps, reminders, noAccept24, noAccept48 }>
```
`tick` (F runs it every 5 min, plus `payments.pollOpen` every ~20 s): follow-ups (max 2 per stage, first after 3–6 h, second after
3–4 days by template; never 21:00–9:00 IST — postpone to 9:00+; stop when `followUpsStopped`, stage `stopped`/`hired`, or the lead
replied since); "I'm busy" reminders (`remindAt`, exactly one, then `remindSentAt`); 24 h after `requestsSentAt` with no acceptance:
`still_finding` to the lead + send to the next matches (`experts.top` excluding already-invited, `sendRequests`) + `handoff.alertTeam`
(once, `noAcceptNotifiedAt`); 48 h: `no_accept_refund` + `payments.requestRefund` (once, lead event `no_accept_refund`).

`sendToLead(lead, messages, { template })` is provided by F: sends the WhatsApp messages when the lead wrote in the last 24 h,
else the approved template with `template = { title, message, link }` (link = plain website path, no magic link). Returns
`{ sent: boolean, via: "session" | "template" | "none" }`.

## F. flow + wiring

`sales/index.js`
```js
export const isSalesFlowEnabled = (phone, source = process.env) => boolean;   // ENV.ENABLED + ENV.ALLOWLIST (last 10 digits)
export const buildSalesFlow = ({ prisma, platform, sender, llm, frontendUrl, jwtSecret, store }) => salesFlow; // wires A–E
export const getSalesRuntime = () => ({ leadStore, settings, payments, experts, handoff, acceptance, scheduler, sendToLead });
export const startSalesScheduler = () => void;  // registers proposal-event hooks (acceptance + D's applyOnHire), payments.onPaid/onFailed → flow, intervals
```
`sales/sales-flow.js`
```js
export const createSalesFlow = (deps) => ({ handle, onPaid, onFailed, sendToLead, getLead, hasLeadForProject, noteInbound, setOptOut, markBot,
  startFromProposal, resendPayLink, talkToHuman });   // the last three: section G
handle(turn, { referral = null, messageId = null, start = false } = {}) → Promise<boolean>  // true = the sales flow answered this turn
setOptOut(phone, on = true) → Promise<boolean>  // the agent's STOP (true) / START (false); brief.optOut; false when there is no lead; never throws
markBot(phone) → Promise<boolean>               // the agent saw another business's auto-reply bot; brief.bot; never throws
// deps.stepTimeoutMs (default 45000): saving the proposal and making a pay link never take longer (then [Try again] + team alert)
// deps.getAiPmBrain (index.js: the live AI PM training): the change rounds per phase; none → 3
// deps.patchProject({ projectId, data: { budget } }) (index.js: DRAFT/OPEN, spent 0 only): a Bot Control project's budget = the chosen price
```
- `start: true` (a new request mid-chat, "New project"): every per-project detail is cleared (plan, options, answers, services,
  business, city, proposal, chat history); name, number, account, `optOut`/`bot` stay; the old ad referral is not applied again
  (`refChecked`). The new project's language comes from `turn.text` (none typed: `turn.lang` / `session.state.lang`). At options /
  name, a typed clear request for another service ("I need SEO for my dental clinic") does the same in the flow itself.
- STOP: `setOptOut(phone, true)` stops follow-ups, reminders and the payment-failed nudge for good; a later "hi" or a [Continue]
  never turns them back on, only `setOptOut(phone, false)`. A bot-marked lead gets no follow-ups and no team alerts; a button tap
  clears the mark.
- Buttons added: `ws_new` (welcome back → New project; not offered once paid), `ws_retry` (the step that failed or timed out
  again; a proposal save that finished late is used, never a second project). A pay link that failed for a reason that may pass
  (timeout, `RAZORPAY_ERROR`) gets [Try again] (`ws_retrypay`) [View proposal] [Talk to a human].
- Talk to a human (client-facing name; setting key stays `talk_to_expert`): `handoff.talkToExpert({ ..., chat })` gets the last
  15 chat lines; the Talk number receives the alert, the proposal page link and the chat in up to 3 "Chat i/n" messages (links
  hidden); a number that is both the Talk number and an alert number gets the alert once.
`turn` is the agent's turn (`phone, text, buttonId, senderName, session, user, reply, defer, flush`). Routing in `agent.js`
(only when `isSalesFlowEnabled(phone)`): after the AI-PM claim, unknown numbers go to the sales flow instead of onboarding (a
freelancer intent gets the expert signup link and leaves the flow); for clients, `ws_*` buttons, a lead with an active stage,
"Start a project" (`wa_new`) and project-like text go to the sales flow; menus, "menu", My projects, Talk to us, expert mode and
the AI PM stay as they are. Account: created silently with the WhatsApp number at proposal time (`platform.createWhatsappUser`,
name rule). Project: created as `DRAFT` (marketplace off unless `flow.marketplacePublic`) with a fast template proposal from
`proposal-doc.js` (no 30-second AI writer), `budget` = chosen price; then `meta-events.sendLeadSubmitted`, `handoff.alertHighValue`.
"View proposal" = magic link to `proposalPagePath(projectId)` (verify the tab that shows a DRAFT proposal). Every outgoing message
goes through `checker` (rules; AI-written text also the judge). The webhook passes `referral` (with `ctwa_clid`) and the message id
(typing indicator when a reply will take > 1 s). `plain-words.js` must not rewrite URLs.

## G. Bot Control engine hand-off (live "Start a project")

The live "Start a project" conversation is the admin-trainable Bot Control flow in `agent.js` (questions, plan, DRAFT project).
From the chosen plan on, the sales flow does the money parts exactly as for its own leads. Owner of this section: the sales flow.

`sales/options-api.js` (pure, no I/O): the plan and the money words both engines use
```js
buildPlanOptions({ row, language = "en", business = null, text = "", table = null })
  → null | { rowId, priceService, scenario, unit: "one_time" | "month", time, gstRate, openEnded,
             basic: { amount, includes: [3–5 items] }, recommended: { amount, includes: [3–5 items] } }
// amounts = pricing.rowPrices(row) (admin overrides included); includes: the row's own lists (price_table includes) first, else
// plan-includes.js defaultIncludes (bakery list, the ads platform the client named, padded with "your own project manager" /
// "daily updates on your work"); gstRate: row, then table, then 0.18; null when an amount is 0. adSpendNote: adSpendNoteOf(row);
// when true the scenario loses its "(ad spend extra)" words (the ad spend line says it once).
tailorPlanOptions({ options, row, answers, text, language, ask, timeoutMs = 6000 }) → Promise<options of the same shape>
// one ask(prompt) → string (raw completion of a JSON-string prompt); the reply is kept only when every item is short, plain
// (no dashes, digits, ₹, %, ?, !, emojis), made of words from the base lists / the client's words / the scenario, names no
// website part for another service and not the other ads platform; Recommended = Basic + at least one more, ≤ 5 each.
// Anything else (no ask, timeout, bad JSON, a rule broken) → the base lists with the client's named features first. Never throws;
// prices never change. responder.describeOptions uses the same function (sales flow).
planText({ t = null, language = "en", serviceKey = null }) → string
// the payment line: t("proposal.plan") (Bot Control; turn.t or getBotTexts(lang)) when set, else the built-in payment_plan words.
// Used by the Sales Bot proposal message, "why pay before", the proposal page and the receipt.
PAYMENT_PLAN_TEXT                       // { en, hi, hinglish }
paymentPlanText(language = "en", { short = false } = {})
REFUND_48H_TEXT(language = "en")        // the 48 h line, said before the pay link
REFUND_POLICY_PATH = "/refund-policy"; refundPolicyUrl(frontendUrl); refundAnswerText(language, frontendUrl)
changeRoundsText(language, rounds = 3, { free = false }); receiptNoteText(language); pmUpdatesText(language)
```
`salesFlow` (sales-flow.js; `BOT_CONTROL_ORIGIN = "bot_control"` exported)
```js
startFromProposal({ turn, user = null, project, amount, chosenOption = "recommended", options = null /* buildPlanOptions() */,
  salesKey = null, serviceName = null, answers = [] /* [{ question, answer }] */, referral = null, payBody = "", language = null,
  business = null }) → Promise<{ ok, linkSent, error? }>
// errors (ok false, nothing changed): NO_PHONE, NO_PROJECT, NO_AMOUNT, PROJECT_NOT_READY (not DRAFT/OPEN), LATE_STAGE (stage
// paid/experts/sent/accepted, or the lead's project has a PAID 20% not processed yet), ERROR. Otherwise: one lead per phone,
// reset unless it is the same Bot Control project at the proposal (a double tap sends the link again); brief.origin "bot_control";
// the project's budget patched to the price; stage proposal; the 20% link (same timeout, reuse, retry rules); payBody (else the
// "proposal" text) + pay button, then [Talk to a human] [View proposal]; Meta LeadSubmitted; ₹30,000+ alert; follow-up planned.
// The link failed: { ok: true, linkSent: false, error } after [Try again] / "our team will send it" + team alert, as in F.
resendPayLink(turn) → Promise<boolean>   // at the proposal only: the open link, or one retry after a failed/expired payment
talkToHuman(turn, { chat = [] /* [{ role: "client" | "bot", text }] */, note = "", reason = "button" }) → Promise<boolean>
// any number, also without a lead (nothing saved; handoff dedupes per number in memory, 10 min): wa.me button with the plain
// prefill, alert + this chat to the Talk number ("Inbox" link when there is no proposal); note goes into the alert
getLead(phone) → lead | null             // with brief (brief.origin tells a Bot Control lead)
```
- A Bot Control lead before the proposal is never answered by this flow (`handle` returns false); at the welcome back it gets no
  New project, and `ws_new` shows its current step. From the proposal on, buttons, questions, follow-ups, `onPaid`, the receipt,
  experts, requests, the 24 h next matches, the 48 h refund and `applyOnHire` work as for the flow's own leads (they read
  `services[0]` / `business` at most; tests: `__tests__/engine-handoff.test.mjs`).
- `handoff.talkToExpert({ ..., note })`: `note` is added to the alert; a lead object without an id = a number without a lead.
- The other engine renders `t("sales.ad_spend")` with its plan when `options.adSpendNote`; its `payBody` gets no ad spend line from
  the sales flow. The trust links message (reviews + samples) is sent by `startFromProposal` too, before the pay link.

## H. Bot Control texts and settings for the Sales Bot (`sales/bot-texts.js`, `sales/sales-messages.js`)

- `sales-messages.js` (pure data): `SALES_MESSAGE_GROUPS`, `SALES_MESSAGES` (`{ key: "sales.*", group, kind, label, text, vars?, hint? }`),
  `SALES_TRANSLATIONS` (`{ hi, hinglish }`). brain/messages.js adds them to its catalog (same save rules). For a `sales.<x>` key
  where `answers.js` has `x` (or `LABELS` has it for `sales.btn_<x>`) the built-in words are the answers.js words (tested).
  `sales.ad_spend` sits in the Bot Control "proposal" group.
- An admin's text applies to every language; a text equal to a built-in one (any language) keeps the Sales Bot's own words.
  Admin texts are filled like answers.js (`{plan}`, `{office}`, money words).
- In a turn the flow reads `turn.t`; outside a turn (onPaid, onFailed, follow-ups, acceptance, receipt, handoff) it reads
  `getBotTexts(lang)` (dep of createSalesRuntime / createPrepaymentService / createSalesScheduler / createAcceptanceHandler /
  createHandoff; default with prisma: `createLiveBotReaders()`, the live training, never throws, built-in texts when it is down).
  `withBotTextsScope(t, work)` / `currentBotTexts()` carry the operation's t to handoff.
- `getBotSettings()` → `{ expertsMaxShown }`: Bot Control Settings → Experts → max shown, default 3 when not stored, at most 5
  (one WhatsApp message per card). "Send to top 3" stays 3.

## I. Admin controls (senior's doc "Catalance WhatsApp Bot: Admin Controls Needed", 28 Dec 2026)

Shared modules the sales flow uses (not its own): `../stored-phone.js`, `../funnel.js`, `../setting-versions.js`,
`../takeover.js`, `../../projects/service-payment-plan.js`. index.js wires them with the runtime's prisma (tests inject fakes;
without them nothing is recorded and no number is taken over).

### I.1 Contract with the Bot Control engine (agent.js)

```js
salesFlow.trackStep({ turn = null, phone, user = null, step, service = null, salesKey = null, serviceName = null,
                     projectId = null, amount = null, language = null })
  → Promise<{ ok, leadId?, stage?, newLead?, reason?, done: Promise }>   // never throws
// step: "service_picked" | "price_shown" | "proposal_made"; anything else → { ok: false, reason: "UNKNOWN_STEP" }.
// Cheap: one lead read and one write. The alerts run after it returns; `done` settles when they are sent (tests await it).
// salesKey / service: the sales service key (constants SERVICE_KEYS, e.g. offer.salesKey); the first one that is a
// SERVICE_KEY is used (the agent may pass its own service id as `service`). serviceName: the service's title (kept as
// brief.serviceTitle, used to find the service's payment plan). language = "en" | "hi" | "hinglish".
```
It sends nothing to the client and does not change the Bot Control chat: `handle` still returns false for a Bot Control lead
before its pay link (the stages below are all before the proposal stage).
- One lead per phone with `brief.origin: "bot_control"`:
  - `service_picked`: a fresh Bot Control project on the lead (like a new project: name, number, account, STOP and bot marks
    stay), `services: [service]`, stage `understand`, no follow-up. A phone with no lead row before = a number seen for the first
    time: the `new_lead` alert (once per number).
  - `price_shown`: stage `options` → the "quiet after price" follow-up (template kind `quiet_price`).
  - `proposal_made`: stage `name` (the proposal card is out, no option picked yet) → "quiet after proposal" (kind
    `quiet_proposal`); `projectId` and `amount` are saved; `amount` ≥ `talk_to_expert.highValueThreshold` → the `high_value`
    alert, once per project.
  - No lead yet at `price_shown` / `proposal_made`: the lead is made then (no new-lead alert: that is the service pick).
  - A lead from the Sales Bot's own chat becomes a Bot Control lead (the number's project is now the agent's), except one
    with a paid project in progress (stage paid / experts / sent / accepted): that lead is never changed (no follow-up, no
    alert for the second chat). From stage `proposal` on (the pay link is out) the stage never goes back: `price_shown`
    there changes nothing and `proposal_made` only sends the high-value alert; a new `service_picked` starts a new project.
- The follow-ups run on the Sales Bot scheduler with the same timings (`followups.firstAfterHours`, `secondAfterDays`,
  `maxPerStage`). Before the pay link, a Bot Control lead's follow-up has [Continue] id `wa_resume` (the agent resumes its
  chat) and [Talk to a human] id `wa_human` (the agent's own hand-off). Inside 24 h it is a normal message; after that the
  template picked in admin for its kind (I.2). From the pay link on, the Sales Bot's own [Continue] (`ws_cont`) and [Talk to
  a human] (`ws_talk`), which the sales flow answers, as before.

```js
salesFlow.noteClientMessage({ phone }) → Promise<boolean>   // never throws; false when the number has no lead
```
Call it on every inbound message (typed or a tap) of a Bot Control chat. `noteInbound` (already called when the sales flow
did not answer) only sets `lastInboundAt`; the scheduler reads that as "the client replied since" and drops the follow-up
without a new one. `noteClientMessage` also plans the pending follow-up again from now (same stage, same counter) and sets
`lastOutboundAt` (the agent answers every message), so the quiet timer restarts as after a Sales Bot turn. Calling both, or
calling it for a ws_* turn the sales flow answered, is harmless.

Funnel (`../funnel.js` recordFunnelStep; never awaited on the reply path, never throws):
- Bot Control leads: `trackStep` and `startFromProposal` never record `started`, `service_picked`, `price_shown`,
  `proposal_made` or `option_picked`: the agent records those.
- Both engines, recorded by the sales flow: `paid` (onPaid, once per prepayment) and `talk_to_human` (`talkToHuman` and the
  Sales Bot's own Talk to a human; once per project for a lead, each time for a number without a lead).
- Sales Bot engine chats: `started`, `service_picked`, `price_shown`, `proposal_made`, `option_picked`, once per project.
- `engine` = the lead's origin (`brief.origin: "bot_control"` → "bot_control", else "sales_bot"); a number without a lead:
  `talkToHuman(turn, { engine })`, default "bot_control". `service` = the sales service key; `data` has no personal details.

### I.2 WhatsApp templates per follow-up (control 9; `wa-templates.js`, `lib/whatsapp.js`)

- `followups.templates[kind]`, kind in `TEMPLATE_KINDS`: `quiet_price` (stage options), `quiet_proposal` (name, proposal),
  `payment_reminder` (I.7), `expert_accepted` (acceptance.js, both of its templates). Entry `{ name, language }` plus the
  shape read from Meta when picked: `bodyParams`, `paramNames?`, `header` ("" | "text" | "media"), `button` ("" | "url" |
  "other"), `buttonIndex`. `{ name: "", language: "" }` = no pick. A name needs a language.
- `GET /templates` → `{ data: { ok: true, templates: [{ name, language, category, status, body, shape, fills: [{ param,
  gets }], warnings, usable }] } }`, or `{ ok: false, templates: [], reason, message }` (Meta's reason in plain words).
  `listApprovedTemplates()` reads APPROVED templates of `WHATSAPP_WABA_ID` with the WhatsApp token, every page; never throws.
- What we fill: body `{{1}}` the client's first name, `{{2}}` the title, `{{3}}` the message (named values in the order they
  appear); a text header gets the title; a URL button with a value gets the page path (the proposal page, else "client").
  More than 3 body values, a media header or another button value can't be filled: `usable: false`, the default goes out.
- Sending: `sendToLead(lead, messages, { template: { title, message, link, kind } })` outside 24 h: `template.name` (caller)
  wins, else `pickedTemplate(followups, kind)` → `sendWhatsappNotification({ overrideTemplateName, templateLanguage,
  templateShape, fallbackTemplateName: followups.templateName })`; Meta refuses it → sent once more with
  `fallbackTemplateName` (or the default `catalance_notification_v2`). No kind or no usable pick: `followups.templateName`,
  else the default, as before.

### I.3 Alert routes (control 10; `handoff.js`)

- `talk_to_expert.routes.{talk, high_value, payment_failed, new_lead}` = `{ whatsapp: [], emails: [] }`. A route with any
  number or email uses only its own lists; both empty = the shared `alertWhatsapp` / `alertEmails` (`shared: true`). Other
  team alerts use the shared lists. `talk_to_expert.number` is kept: it still gets the hand-off with the chat.
- `sendAlert({ type, title, facts, extra, lead, chat, receiver })` → `{ attempted, results: [{ channel, to, ok, error? }] }`;
  `recipientsFor(type)` → `{ whatsapp, emails, shared }`. No email on the route = the in-app admin notification as well.
- When: `talk` = Talk to a human; `high_value` = a proposal ≥ threshold, once per project (event `high_value_alert`
  `{ projectId }`); `payment_failed` = once per prepayment (`payment_failed_alert:<prepaymentId>`; never for a paid / later
  stage, hired or an auto-reply bot); `new_lead` = a number seen for the first time picks a service (Sales Bot: once per lead,
  event `new_lead_alert`, lead made in the last 7 days; Bot Control: `trackStep` service_picked with no lead row before).
- `POST /alerts/test { type }` → `{ data: { type, title, shared, whatsapp, emails, inApp, results } }` (WhatsApp `to` = last 4
  digits): a clearly marked "Test alert" to the route as saved. 400 for an unknown type.

### I.4 Price table history (control 14; `../setting-versions.js`)

- Every `PUT /settings/price_table` is validated first (400: nothing kept, nothing saved), then a copy of the table as it is
  now is kept ("Before a change"); reset keeps "Before reset to defaults"; restore keeps "Before restore". A copy that can't
  be kept never blocks the admin's change.
- `GET /settings/price_table/versions?limit=` → `{ data: { versions: [{ id, note, createdById, createdAt }] } }` (newest
  first, default 20, no values). `POST /settings/price_table/versions/:id/restore` → `{ data: { key, value, preview,
  restoredFrom } }`; 404 unknown id or another scope; 400 when the copy is no longer valid; 503 history not available.

### I.5 Takeover (control 15; `../takeover.js`)

- `isTakenOver(phone)` (index.js `createTakeoverStore`). While the team has the chat, `sendToLead` sends nothing and returns
  `{ sent: false, via: "none", reason: "taken_over" }`. Decision: **dropped, not delayed**. A follow-up or reminder claimed
  then is not sent later (its event has `reason: "taken_over"`); a late nudge after the team spoke would confuse the client.
- Always sent (`always: true`): the payment confirmation (onPaid). A failed payment: no nudge and no new link, the team's
  `payment_failed` alert still goes. 24 h / 48 h no expert: next matches, refund and team alerts run; only the client
  message is skipped. The inbound check (the bot not answering) is in `routes/whatsapp-webhook.routes.js` (not ours).

### I.6 `{plan}` and the first part (`options-api.js`, `answers.js`, `proposal-doc.js`, `receipt.js`, `payments.js`)

- `resolvePaymentPlan({ projectId?, salesKey?, serviceName? })` (index.js `createPlanResolver`): the project's copied plan
  (`project-payment-plan.js` `readProjectPlanSnapshot`), else, before a project, the service's
  (`../../projects/service-plan-lookup.js` `resolveServicePaymentPlan`); null when unknown or on an error.
- `planText({ t, language, serviceKey, project, plan })`: `t("proposal.plan", { plan: words })` when it has no `{plan}`
  left, else `paymentPlanLine(plan)`: "Pay in N parts, each + 18% GST: <describePaymentPlan>." The plan: the project's,
  else the given one, else `defaultPaymentPlanFor(serviceKey)` (website work: WEBSITE_PAYMENT_PLAN; else
  DEFAULT_PAYMENT_PLAN: 20% to start, 40% after phase 2, 40% after phase 3). The built-in `payment_plan`,
  `payment_plan_short` and the differentiator line are built from DEFAULT_PAYMENT_PLAN (`paymentPlanLine`,
  `paymentPlanShortLine`), so the words can't drift from the plan. Nothing says "phase 4" any more.
- Used by the proposal message, the proposal (table rows: the plan's parts and labels; no plan: the 20 / 40 / 40 rows with
  the service default's labels), the receipt email, "why pay before" and the side questions.
- "20%" in a Sales Bot message says the plan's first part when a known plan starts with another share (`advanceFor`); the
  plan words are never changed. The pay link amount: `computeFirstInstallment` (`resolveProjectPaymentPlan`; the project is
  read with `paymentPlan`, an older Prisma client is retried without it).
- A project with no copied plan (made before plans) is still billed by `project-payment-plan.js` V1 (last 40% after
  phase 4); the bot now describes the default plan for it (decided 29 Dec 2026).

### I.7 Payment reminder (`followups.js` runPaymentReminders)

- `followups.paymentReminderHours` (default 24; 0 = off; at most 168). Each tick: CREATED prepayments made between
  `hours + 3 days` and `hours` ago, the newest per project. The lead must be at stage `proposal` on that project, not stopped
  or blocked, no reply since and no message in the last hour; `followups.enabled`; not 9pm to 9am. `payments.recheck` first
  (still CREATED). Once per project (event `payment_reminder { projectId, prepaymentId }`, then `payment_reminder_sent`).
- Message: body `sales.payment_reminder` (`{service}`), button `sales.pay_button` (`{amount}`), the pay link. Outside 24 h:
  template kind `payment_reminder` (title `sales.tpl_payment_title`, the proposal page). `tick()` adds `paymentReminders`.
