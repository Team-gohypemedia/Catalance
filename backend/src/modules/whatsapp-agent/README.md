# WhatsApp AI agent (Catalance)

A conversational agent for Catalance on WhatsApp. Clients can describe a project, get an AI-written proposal saved to their account, see matched freelancers, and send the proposal without leaving WhatsApp. Freelancers get the invite on WhatsApp and can accept or decline it with buttons. Either side can open the website already signed in, through a magic link that is valid for 15 minutes and works once.

**The existing bot is unchanged by default.** The agent only runs when `WHATSAPP_AI_AGENT_ENABLED=true`. When `WHATSAPP_AI_AGENT_ALLOWLIST` is set, only those numbers reach the agent. Every other number keeps getting the old menu bot (`services/whatsapp-bot.service.js`).

## Flows

| Who | What happens on WhatsApp | What it uses in the backend |
| --- | --- | --- |
| Unknown number | Choose Hire or Freelancer → name → email (can skip) → account created | Same rules as phone sign-up: random password; clients are `ACTIVE`, freelancers are `PENDING_APPROVAL` |
| Client | Chats about the project; the agent gathers the service, description, budget and timeline → "Create proposal" | `ai.service.generateProposalMarkdown` → `project.controller.createProject` (status `OPEN`, same payload as the website) |
| Client | Find freelancers → list → profile card → Send proposal | `proposal-matching.matchFreelancersForProposal` → `proposal.controller.createProposal` (client-price conversion, duplicate checks, notifications) |
| Client | My projects, edit, project status | `project.controller.updateProject`, Prisma reads |
| Freelancer | Invite with Accept / Decline (with a reason) / View details | `proposal.controller.updateProposalStatus`. On quote-priced projects, Accept becomes `QUOTED` |
| Both | Open website → `FRONTEND_URL/wa/continue?token=…` | `POST /api/whatsapp-agent/link/exchange` |
| Both | Talk to team, or an admin replies from the dashboard | Admins get an in-app notification. The agent goes quiet for 10 minutes after an admin reply (same rule as the old bot) |

The agent calls the existing controllers in-process with a synthetic request (`invoke-controller.js`). WhatsApp and the website therefore follow exactly the same business rules. None of those files were modified.

Without an LLM key, or when the LLM fails, the agent falls back to a guided button flow (service list → description → budget → timeline → confirm). The LLM can only send proposals to freelancer ids from the latest match list stored in the session, and its tool arguments are validated with zod.

## Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `WHATSAPP_AI_AGENT_ENABLED` | yes, to turn it on | `true` sends inbound messages to the agent. Anything else keeps the old bot |
| `WHATSAPP_AI_AGENT_ALLOWLIST` | recommended at first | Numbers separated by commas, compared on the last 10 digits. Empty means everyone |
| `WHATSAPP_AI_AGENT_MODEL` | no | OpenRouter model id. Default: `OPENROUTER_MODEL`, with the old bot's guard (`*5.1*` → `openai/gpt-4o-mini`) |
| `WHATSAPP_AI_AGENT_PROPOSAL_TIMEOUT_MS` | no | Default 25000. After this, a template proposal is used |
| `WHATSAPP_AGENT_SIM_KEY` | no | Turns on `POST /api/whatsapp-agent/simulate` |
| `OPENROUTER_API_KEY` / `OPENAI_API_KEY` | for AI | Without one, the guided flow is used |
| `FRONTEND_URL` | yes | Base URL for magic links (the first value if it is a comma-separated list) |
| `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_GRAPH_VERSION`, `WHATSAPP_BUSINESS_NUMBER` | existing | Same values the old bot uses |

## Database

New table `whatsapp_agent_sessions` (Prisma model `WhatsAppAgentSession`, migration `20261211120000_add_whatsapp_agent_sessions`). It is additive and has no foreign keys.

```bash
npx prisma migrate deploy   # run against the target DB when ready
```

Until the table exists, sessions live in memory. That works on a single long-running server. On Vercel the memory does not survive across instances, and magic links lose their single-use guarantee, so apply the migration before you go live.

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
