# AI Project Manager

Runs each Catalance project day to day: builds the plan from the proposal and the SOP, sends the
expert today's tasks, reads the project chat (and WhatsApp replies), opens work links to check them,
asks the client for approvals and escalates to the human project manager. Built from the spec
"Catalance AI project manager: build spec" (Dec 22, 2026). How the parts fit: `CONTRACTS.md`.

**A human project manager stays in charge.** The AI never approves a phase, releases a payment, or
changes scope, price, deadline or the expert. When the client approves a phase, the human PM
confirms it on the AI PM page, which ticks the phase in Catalance so the existing payment step runs.

## Switch it on

Off by default. Nothing runs and the API refuses every action until you set, in `backend/.env`:

```
AI_PM_ENABLED=true
# optional: WhatsApp messages are only logged, not sent (for a trial run)
# AI_PM_WHATSAPP_DRY_RUN=true
```

It reuses what is already configured: `OPENROUTER_API_KEY` (model `openai/gpt-4o-mini`, same as the
WhatsApp agent), the WhatsApp Cloud API settings, and SMTP/Resend for email. Without an AI key it still
works with fixed message templates and rules.

Run the scheduler on **one** server only (the VPS). Database constraints stop duplicate messages,
but two schedulers would both update task bookkeeping.

## Deploy

1. `cd backend && npx prisma migrate deploy` (adds 8 new `ai_pm_*` tables; changes no existing table).
2. Set `AI_PM_ENABLED=true`, restart the backend (`pm2 restart catalance-backend --update-env`).
3. Rebuild the frontend (new pages).
4. As admin: open **AI PM SOPs** and press **Seed defaults** (website, social media, SEO, paid ads and
   the other services). Edit steps and "done means…" there, no code change needed.
5. As the project manager: open a project that has a hired expert and press
   **Start AI project manager**. Client messages start in **draft** mode (you press send); expert
   messages go automatically. Switch modes on the project's AI PM page.

## Schedule (IST, Monday to Saturday)

| When | What |
|---|---|
| 10:00 | Daily run: read replies and chat, check links, update the record, send today's tasks and the client update |
| 17:00 | Follow-up: one reminder if the expert has not replied, or a client approval is pending |
| every 15 min | Send queued messages, answer questions (2 working hours), silence and lateness escalations |
| on every new chat message / WhatsApp reply | Read it right away |

Messages to clients and experts go out only 9 am to 9 pm, Monday to Saturday; outside those hours
they wait. Escalations to the PM go out at once.

## Human PM controls (AI Project Manager page)

Pause/resume, take over the chat/hand back, draft or automatic mode, edit tasks and due dates, add
tasks, run now, send/edit/discard drafts, approve or reject escalations with an instruction, confirm a
phase for payment. Every action is in the run log with its time.

## Tests

```
node --test src/modules/ai-pm/__tests__/*.test.mjs
# full run against a throwaway local database (refuses anything that is not localhost):
AI_PM_E2E_DATABASE_URL=postgresql://postgres@localhost:55434/aipm_e2e node --test src/modules/ai-pm/__tests__/e2e-db.test.mjs
```
