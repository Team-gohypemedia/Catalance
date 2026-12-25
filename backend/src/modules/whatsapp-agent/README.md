# WhatsApp AI agent (Catalance)

A conversational agent for Catalance on WhatsApp. Clients can describe a project, get an AI-written proposal saved to their account, see matched freelancers, and send the proposal without leaving WhatsApp. Freelancers get the invite on WhatsApp and can accept or decline it with buttons. Either side can open the website already signed in, through a magic link that is valid for 15 minutes and works once.

**The existing bot is unchanged by default.** The agent only runs when `WHATSAPP_AI_AGENT_ENABLED=true`. When `WHATSAPP_AI_AGENT_ALLOWLIST` is set, only those numbers reach the agent. Every other number keeps getting the old menu bot (`services/whatsapp-bot.service.js`).

## Flows

| Who | What happens on WhatsApp | What it uses in the backend |
| --- | --- | --- |
| Unknown number | Choose Hire or Freelancer → name → email (can skip) → account created | Same rules as phone sign-up: random password; clients are `ACTIVE`, freelancers are `PENDING_APPROVAL` |
| Client | Picks a service (or just types "I need a website for my cafe"). The agent then asks **that service's questions from Admin → Service Questions**, one at a time, with the same branching as the website → review → "Create proposal" | `platform.getServiceFlow` (Service + ServiceQuestion) → `ai.service.generateProposalMarkdown` with the service's AI instructions, proposal template and the answers → `project.controller.createProject` (status `OPEN`, same payload as the website) |
| Client | Find freelancers → list → profile card → Send proposal | `proposal-matching.matchFreelancersForProposal` → `proposal-auto-send.sendProjectToSelectedFreelancers`, the same service as the website's **Find Freelancers** and **Get Quotes** (quote pricing, at most 5 open invites, no duplicates, notifications) |
| Client | My projects, edit, project status | `project.controller.updateProject`, Prisma reads |
| Freelancer | Invite with Accept / Decline (with a reason) / View details | `proposal.controller.updateProposalStatus`. Accept hires the expert (`ACCEPTED`, project waits for the client's first payment) |
| Freelancer who hires | **Hire talent**, *hire*, or "create a proposal" / "I need a website…" (then a confirm button) switches the chat to client mode and runs the client flow above. *freelancer* switches back. Tapping an invite or client button switches to that side | `platform.addUserRole` adds `CLIENT` to `user.roles` (primary role unchanged, same as the website's phone sign-up). Their own profile is left out of matches |
| Both | Open website (or type *dashboard*) → `FRONTEND_URL/wa/continue?token=…` | `POST /api/whatsapp-agent/link/exchange`. The link signs in with the chat's current role if the account holds it |
| Both | Talk to team, or an admin replies from the dashboard | Admins get an in-app notification. The agent goes quiet for 10 minutes after an admin reply (same rule as the old bot) |

The agent calls the existing controllers in-process with a synthetic request (`invoke-controller.js`). WhatsApp and the website therefore follow exactly the same business rules. None of those files were modified.

### Service questionnaire

The questions are read live from the database, so editing them in Admin → Service Questions changes WhatsApp too (no deploy needed). `question-flow.js` turns each one into a WhatsApp message:

| Question | On WhatsApp |
| --- | --- |
| Text input | A plain question; optional ones get a **Skip** button |
| Single select, up to 3 short options | Reply buttons |
| Single select, up to 10 options | A list ("Choose") |
| Multi select, or more than 10 options | Numbered options; the client replies "1, 3" or types an answer |

- Branching (`logic`: equals / not_equals / contains → `nextQuestionSlug`, and the default `nextQuestionSlug`) follows the website's `resolveNextQuestionIndex`.
- "What's your name?" is filled from the WhatsApp account instead of being asked. Admin numbering in the text ("Q1.", "Q6A.") is removed; the agent shows its own counter.
- With an LLM, details the client already gave in their first message are filled in (never budgets or dates the message did not state), and side questions ("what is SEO?") get a short answer before the question is repeated.
- The budget comes from the `*budget*` question (website parser: "₹25k – ₹1L" → 25000) and the timeline from the `*timeline*` / `launch_*` question. Only if a service has no such question does the agent ask its own budget/timeline buttons.
- The review lists every answer, with **Change an answer**, **Create proposal** and **Start over**. Typing "menu" leaves the questions; "hi" resumes them.
- A service with no questions in the admin uses the built-in steps (description → budget → timeline).
- The service list shows every active service with its admin description. A WhatsApp list holds 10 rows, so with more than 10 services it shows the 9 most-asked plus **More services** (typing "more" works too).
- A voice note, sticker or file without a caption is never saved as an answer; the agent asks for a typed answer and repeats the question.

Questionnaire answers, wizard steps and messages that clearly name a service are handled in code, not by the LLM, so the flow behaves the same with any model. The LLM handles everything else (general questions, project status, finding and sending to freelancers), and starts a project through its `start_project` tool. It can only send proposals to freelancer ids from the latest match list stored in the session, and its tool arguments are validated with zod. Without an LLM key, or when the LLM fails, everything above still works with buttons.

## Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `WHATSAPP_AI_AGENT_ENABLED` | yes, to turn it on | `true` sends inbound messages to the agent. Anything else keeps the old bot |
| `WHATSAPP_AI_AGENT_ALLOWLIST` | recommended at first | Numbers separated by commas, compared on the last 10 digits. Empty means everyone |
| `WHATSAPP_AI_AGENT_MODEL` | no | OpenRouter model id. Default: `OPENROUTER_MODEL`, with the old bot's guard (`*5.1*` → `openai/gpt-4o-mini`) |
| `WHATSAPP_AI_AGENT_PROPOSAL_TIMEOUT_MS` | no | Default 35000 (the function limit is 60 s). After this, a template proposal with the client's answers is used |
| `WHATSAPP_AGENT_SIM_KEY` | no | Turns on `POST /api/whatsapp-agent/simulate` |
| `OPENROUTER_API_KEY` / `OPENAI_API_KEY` | for AI | Without one, the guided flow is used |
| `FRONTEND_URL` | yes | Base URL for magic links (the first value if it is a comma-separated list) |
| `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_GRAPH_VERSION`, `WHATSAPP_BUSINESS_NUMBER` | existing | Same values the old bot uses |

## Database

New table `whatsapp_agent_sessions` (Prisma model `WhatsAppAgentSession`, migration `20261211120000_add_whatsapp_agent_sessions`). It is additive and has no foreign keys.

```bash
npx prisma migrate deploy   # run against the target DB when ready
```

Until the table exists, sessions live in memory. That works on a single long-running server. On Vercel the memory does not survive across instances, and magic links lose their single-use guarantee, so apply the migration before you go live. Without it a questionnaire can restart from the beginning partway through.

The agent also uses `QUOTED` from `20261113120000_add_proposal_quoted_status`. If that migration is missing, the invite list falls back to `PENDING` and `ACCEPTED`. Accepting a quote-priced invite still fails, on the website too, until it is applied.

## Rollout

1. Deploy, and apply the migration.
2. Set `WHATSAPP_AI_AGENT_ENABLED=true` and `WHATSAPP_AI_AGENT_ALLOWLIST=<your test numbers>`. Note that freelancers only get interactive invite buttons if they are also on the allowlist. Everyone else still gets the existing template notification.
3. Test end-to-end on real phones, or with the simulator (below).
4. Clear the allowlist to open it to everyone. To roll back, set `WHATSAPP_AI_AGENT_ENABLED=false`.

The webhook awaits the agent before it returns 200, so the reply is not cut off on serverless. Proposal generation can take 20–40 seconds; if Meta re-sends a webhook, the existing `wamid` de-duplication drops the retry.

## Simulator

```bash
curl -X POST "$API/api/whatsapp-agent/simulate" \
  -H "x-agent-sim-key: $WHATSAPP_AGENT_SIM_KEY" -H "Content-Type: application/json" \
  -d '{"phone":"919876543210","text":"I need an online store for my bakery"}'
# tap a button: {"phone":"…","buttonId":"wa_find:<projectId>"}
```

The simulator returns the messages instead of sending them to Meta. It **does write real data**: it creates users, projects and proposals, and the existing in-app notifications (including their WhatsApp template messages) still fire. Use it against a staging database.

`GET /api/whatsapp-agent/status` shows whether the agent is on, which store is in use, and the model.

## Tests

```bash
node --test src/modules/whatsapp-agent/__tests__/*.test.mjs
```

The tests use fakes for Prisma, fetch, the LLM and the platform. They need neither a database nor network access.
