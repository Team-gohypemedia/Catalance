# WhatsApp sales flow

The lead flow from the spec "Catalance WhatsApp Bot: Final Spec for Conversions" ([SPEC.txt](./SPEC.txt)):
hello → business → 2–5 AI questions → inspiration → 2 priced options → proposal + 20% pay link → paid →
choose experts → expert accepts. Interfaces between the parts: [CONTRACTS.md](./CONTRACTS.md).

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
- the Talk to an expert number, plus alert numbers and emails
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
- **GST invoice:** none exists in Catalance yet. The lead gets a payment receipt by email; the team sends the GST invoice (fill in the company details in the admin page).
- **Refunds after work starts:** a refund after the payment was applied to a hired project (the "design not liked after 3 rounds" case) is handled by the team, not automatically.
- **Start date:** experts don't give one, so the acceptance message says "tomorrow".
- **The simulator** (`POST /api/whatsapp-agent/simulate`, dry run) does not use the sales flow.

## Tests

From `backend/`:
- `node --test src/modules/whatsapp-agent/sales/__tests__/*.test.mjs` (fakes only; no DB, network or `.env`).
- The end-to-end test `__tests__/e2e-db.test.mjs` only runs against a throwaway local database. See its header.
