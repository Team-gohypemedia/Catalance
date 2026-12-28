# WhatsApp sales flow

The lead flow from the spec "Catalance WhatsApp Bot: Final Spec for Conversions" ([SPEC.txt](./SPEC.txt)):
hello → business → 2–5 AI questions → inspiration → 2 priced options → proposal + 20% pay link → paid →
choose experts → expert accepts. Interfaces between the parts: [CONTRACTS.md](./CONTRACTS.md).

Live "Start a project" runs on the admin's Bot Control flow (`agent.js`); at the chosen plan it calls
`salesFlow.startFromProposal()`, and from there this flow does the money parts (20% link, follow-ups, receipt, experts, 48 h
refund, Talk to a human). Plans and money words for both come from `options-api.js` (CONTRACTS.md section G).

Money words (the same in both engines):
- **Payment plan:** every service has 4 SOP phases: 20% to start, 40% when the client approves phase 2, 40% when phase 4 is done (each + 18% GST).
- **Refund:** the only promise is "If we can't assign an expert within 48 hours, you get a full refund" (said before the pay link); anything else follows the website's Refund Policy (`/refund-policy`). No "design not liked" refund.
- **Changes:** "{rounds} rounds of changes in each phase", the number from Admin → AI PM Control (default 3).
- **Receipt:** "You get a payment receipt for every payment" (no GST invoice is promised).

How the AI is used:
- **Understanding:** every typed message goes through `understand.js`. Rules come first (price question, "later", "talk to a person", STOP…). One AI call then decides whether it really answers the open question and pulls out every detail, so steps are skipped and nothing is asked twice.
- **Questions:** `planner.js` chooses and words the next question or recommendation. The coverage list in `constants.js` is direction, not a script.
- **Reply check:** every reply is checked before it is sent (`checker.js`). Fixed rules run on every message: no budget/timeline question, no invented price, no "freelancer", no jargon, no urgency, Meta limits. AI-written text also passes an AI judge; if it fails, it is rewritten once, then a fixed text is used. If the judge is slow (over 2.5 s), the rules decide.

## Switches (all off by default; with them off nothing changes)

| Env var | Meaning |
|---|---|
| `WHATSAPP_AI_AGENT_ENABLED=true` | needed: the webhook reaches the agent through it |
| `WHATSAPP_SALES_FLOW_ENABLED=true` | turns the sales flow on |
| `WHATSAPP_SALES_FLOW_ALLOWLIST` | optional, comma separated numbers (last 10 digits). Empty = everyone. Use it for the trial |
| `RAZORPAY_API_KEY` / `RAZORPAY_API_SECRET` | existing keys, used for the 20% pay links |
| `RAZORPAY_WEBHOOK_SECRET` | optional but recommended. Enables `POST /api/whatsapp-agent/sales/pay/webhook`. Events: `payment_link.paid`, `payment_link.expired`, `payment_link.cancelled`, `payment.failed` |
| `WHATSAPP_SALES_CALLBACK_BASE_URL` | optional. Base of the Razorpay return URL (default: first `FRONTEND_URL`, then `/api/whatsapp-agent/sales/pay/callback`) |
| `META_CAPI_ACCESS_TOKEN`, `META_PIXEL_ID` (or `META_WA_DATASET_ID`), `META_GRAPH_VERSION`, `META_TEST_EVENT_CODE` | Meta LeadSubmitted / Purchase for ad leads (only when the first message carried a `ctwa_clid`). Keep `META_WA_DATASET_ID` unset or equal to the pixel, or Purchase can count twice |

## Admin

Use `/admin/whatsapp-bot` on the website. It covers:
- the price table
- the Talk to an expert number (the client sees "Talk to a human"; it also gets the last 15 chat messages), plus alert numbers and emails
- the ₹30,000 alert threshold
- the reviews link: leave it empty until a real reviews page exists
- follow-ups and the template name
- the refund rule: the 48 h no-expert refund waits for one admin click unless "auto refund" is on
- company details for receipts
- add-ons
- flow switches: marketplace off by default, min/max questions, auto-hire on first acceptance, the AI judge
- recent leads, and the 20% payments with "Approve refund"

## Deploy (VPS)

1. `npx prisma migrate deploy` (migration `20261223120000_add_whatsapp_sales_flow`: 4 new tables only) and `npx prisma generate`.
2. Build the frontend (admin page).
3. Set `WHATSAPP_SALES_FLOW_ENABLED=true` and `WHATSAPP_SALES_FLOW_ALLOWLIST=<your test numbers>`, then restart.
4. Test from a fresh number with the checklist on the last page of SPEC.txt, then empty the allowlist for everyone.

## Not in scope / known limits

- **Later payments:** parts 2 and 3 (40% + 40%) are paid on the website's Pay & Start, not by WhatsApp link.
- **GST invoice:** none exists in Catalance yet. The bot and the email only promise a payment receipt; if the team sends GST invoices by hand, that is outside the bot (fill in the company details in the admin page).
- **Refunds after work starts:** only the 48 h no-expert refund is automatic (one admin click unless auto refund is on). Anything else follows the Refund Policy page and is handled by the team.
- **Start date:** experts don't give one, so the acceptance message says "tomorrow".
- **The simulator** (`POST /api/whatsapp-agent/simulate`, dry run) does not use the sales flow.
- **STOP / bots:** the agent handles STOP / START and calls `salesFlow.setOptOut(phone, on)`; STOP is permanent (a later "hi" does not restart follow-ups). A suspected auto-reply bot is marked with `salesFlow.markBot(phone)`: no follow-ups and no team alerts until a button tap.
- **Slow saves:** saving the proposal or making a pay link waits at most 45 s; then the lead gets [Try again] and the team an alert.

## Tests

From `backend/`:
- `node --test src/modules/whatsapp-agent/sales/__tests__/*.test.mjs` (fakes only; no DB, network or `.env`). The Bot Control hand-off: `engine-handoff.test.mjs`.
- The end-to-end test `__tests__/e2e-db.test.mjs` only runs against a throwaway local database. See its header.
