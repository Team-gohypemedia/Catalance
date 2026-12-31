# AI Project Manager

Runs each Catalance project day to day: builds the plan from the proposal and the SOP, sends the
expert today's tasks, reads the project chat (and WhatsApp replies), opens work links to check them,
asks the client for approvals and escalates to the human project manager. Built from the spec
"Catalance AI project manager: build spec" (Dec 22, 2026). How the parts fit: `CONTRACTS.md`.

**A human project manager stays in charge.** The AI never approves a phase or releases a payment. It
changes the expert or adds paid extra work only after the client says yes, and only when the team switched
that on (AI PM Control → Rules, both off by default; round 5: `expert-replacement.js`, `extras.js`). It never
changes scope, price or a deadline by itself. When the client approves a phase, the human PM
confirms it on the AI PM page, which ticks the phase in Catalance so the existing payment step runs.

## Switch it on

Off by default. Nothing runs and the API refuses every action until you set, in `backend/.env`:

```
AI_PM_ENABLED=true
# optional: WhatsApp messages are only logged, not sent (for a trial run)
# AI_PM_WHATSAPP_DRY_RUN=true
# optional: start the AI by itself on every paid project in progress with a hired expert, old and new
# AI_PM_AUTO_START=true
# optional, with auto-start: send client messages without a draft check (default: drafts)
# AI_PM_AUTO_START_CLIENT_MODE=AUTO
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
   Or, on the **AI Project Manager** page, use **Waiting for the AI**: every paid project in progress
   with a hired expert where the AI is not running yet (admins see all, project managers their own),
   with **Start** per project and **Start the AI on all**. With `AI_PM_AUTO_START=true` this happens by
   itself: up to 5 projects every 15 minutes (at :07, :22, :37, :52), and new projects as soon as the
   client has paid (status IN_PROGRESS). Unpaid projects (AWAITING_PAYMENT) wait. A paused or stopped
   AI project is never restarted.

### Projects that were already running

The plan keeps the work recorded in Catalance: steps in `Project.verifiedTasks` are **Completed**
(a phase with every step verified is **Client approved**, confirmed in Catalance), steps only in
`Project.completedTasks` are **Said done, no proof yet**, and the remaining steps get due dates over the
remaining share of the timeline, from today. The first phase not approved is **In progress**. The
welcome says the AI joins from today and where the work is ("part 2 of 4") instead of "let's get
started" (also when the expert was hired more than 2 days ago). The project's own record is not changed.

## Schedule (IST, Monday to Saturday)

The times, the message hours and the alert thresholds below are the defaults; admins change them in
**Admin → AI PM Control → Rules** (see `brain/README.md`). The daily and follow-up jobs tick every hour
and act at the hour set there, once per day.

| When | What |
|---|---|
| 10:00 | Daily run: read replies and chat, check links, update the record, send today's tasks and the client update |
| 15:00 | Follow-up: one reminder if the expert has not replied, or a client approval is pending |
| 19:00 | (in the 15 min check) the expert still has not replied: a decision for the PM the same evening |
| every 15 min | Send queued messages, answer questions (2 working hours), silence and lateness escalations (one late work decision per project, `decisions.js`) |
| on every new chat message / WhatsApp reply | Read it right away |

Messages to clients and experts go out only 9 am to 9 pm, Monday to Saturday; outside those hours
they wait. Escalations to the PM go out at once.

## Files and access from the client (`client-inputs.js`)

An SOP step with **Needs the client** on (Admin → AI PM SOPs; the built-in SOPs tick the obvious
first steps, e.g. website access and the logo, photos and page text) is asked of the client directly:
in the welcome (client messages on AUTO) or as its own `INPUT_REQUEST`, with a date (6 pm, the step's
"Days to send it", default 2 working days). The task waits on the client (`BLOCKED`, `waitingOn CLIENT`)
and is not in the expert's list; the expert is told what was asked. The daily run reminds the client
(`INPUT_CHASE`) after Rules `inputChaseWorkingDays` (1), at most `inputMaxChases` (2) times; then, once
the date has passed, one `CLIENT_INPUT_LATE` decision goes to the PM. While the client is late the
later dates in that part move by the working days lost (logged, the expert is told; the project end
date is never changed). A client message with a file, or "sent / shared / uploaded", marks it received
and the expert is told at once. When the expert says they wait for the client, the client is asked
directly (no blocker alert); a person is asked only when it does not come by the date. Running
projects read the step fields from the live SOP library, so a step is asked for on the next morning
run, once ever. State: `settings.clientInputs` and `settings.inputShifts` on the AI project.

## Training (Admin → AI PM Control)

Admins train the AI PM's style, knowledge (FAQs, notes, per-service notes), the wording of every fixed
message and the Rules above, test it in a sandboxed Test lab (the real engine on a sample project,
nothing sent) and publish. Versioned in `ai_pm_brain_versions`; without that table or without training
the AI PM runs exactly as before. Details: `brain/README.md`.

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
