/** Voice Agent: Build AI Calling Agents for Indian Businesses — Learn & Earn course for the Catalance "Voice Agent" service (voice_agent). */
export default {
  serviceKey: "voice_agent",
  slug: "voice-agent-ai-calls",
  title: "Voice Agent: Build AI Calling Agents for Indian Businesses",
  subtitle: "Design, build and test AI voice agents that answer calls, make reminders and qualify leads in Hindi, English and Hinglish",
  description:
    "Learn how AI voice agents actually work, from speech-to-text and the LLM to text-to-speech and telephony. You will write call scripts with guardrails, build inbound and outbound agents, design human handover, follow TRAI and consent rules, and measure calls with analytics. The course is grounded in what Indian clinics, real-estate teams, NBFCs and D2C brands ask for.",
  level: "STANDARD",
  languages: ["en", "hi"],
  cover: { from: "#6D28D9", to: "#DB2777", pattern: "waves" },
  mentorId: "m_4",
  durationDays: 25,
  outcome: "Build and test a voice agent that handles a real call flow and hands over to a human safely.",
  whoFor: "Learners who have built simple automations or chatbots and want to move into AI voice and call automation.",
  skills: ["Voice agent architecture", "Speech-to-text and text-to-speech", "Prompting for voice", "Call scripts and guardrails", "Telephony (Exotel, Twilio)", "Human handover", "TRAI, DND and consent", "Call analytics"],
  whatYouBuild: [
    "A voice use-case brief and call flow for an inbound or outbound scenario",
    "A voice agent prompt with guardrails, tested in Hindi and English",
    "A working agent on a voice platform connected to a test number",
    "A handover and escalation design with call summaries sent to the team",
    "A compliance checklist and call analytics dashboard plan",
  ],
  requirements: [
    "Comfort with chatbots or no-code automation (our AI Automation or WhatsApp Chatbot course is enough)",
    "A laptop, a good headset and a phone for test calls",
    "Free trials on a voice-agent platform (set up in Module 2)",
  ],
  modules: [
    {
      title: "How Voice Agents Work",
      lessons: [
        {
          title: "What a voice agent can and cannot do",
          type: "VIDEO",
          durationMinutes: 9,
          isPreview: true,
          content: `## Key points
- Four common jobs: inbound customer calls, outbound reminders and follow-ups, lead qualification and basic support.
- Three solution types: fully automated, hybrid with human handover, or a simple assistant for basic tasks.
- Voice is harder than chat: people interrupt, accents vary, and silence feels awkward.
- Most good business deployments are hybrid. The agent handles the routine, humans handle judgement.
- Your job is the whole system: script, tech, compliance and measurement.

## Transcript
Hello, I'm Arvind Krishnan. I've been building automations for small businesses for years, and voice agents are the newest thing clients ask me about. A diagnostic lab in Pune wanted reminder calls for home sample collection. A real-estate broker in Gurugram wanted every ad lead called within two minutes.

Sach bolu toh, voice agents are powerful but not magic. A good one answers in under a second or two, understands "haan ji, kal subah chalega", and knows when to say "let me connect you to our team". A bad one talks over people and makes up prices.

So we'll learn the pipeline, then design scripts and guardrails, build and test an agent, and finish with compliance, handover and analytics.`,
        },
        {
          title: "The pipeline: STT, LLM, TTS and telephony",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Four parts of every call

1. **Telephony:** the phone line. Providers like Exotel, Knowlarity or Twilio give you a number and route calls to your agent (often over SIP or a websocket stream).
2. **Speech-to-text (STT):** turns the caller's audio into text, ideally while they are still speaking (streaming).
3. **The brain (LLM + logic):** reads the text, follows your script and rules, calls tools (check a slot, look up an order), and decides what to say.
4. **Text-to-speech (TTS):** turns the reply into a natural voice.

Voice-agent platforms package these parts so you configure rather than code everything. You still need to understand each part to debug.

## Latency is everything

On a phone call, a gap above about 1.5 seconds feels broken. Latency adds up:

| Step | Typical target |
|---|---|
| STT final text | 200-500 ms |
| LLM first words | 300-800 ms |
| TTS first audio | 150-400 ms |

Ways to keep it low: streaming everywhere, short replies, smaller and faster models for routine turns, and filler phrases like "ek second, check kar raha hoon" when a tool lookup is slow.

## Indian languages and accents

- Test STT on Hindi, English and Hinglish, and on regional accents your client's callers actually have.
- Numbers, dates and names are the hardest: "saade teen baje", "do hazaar paanch sau", "Mr. Venkataraghavan".
- Choose a TTS voice that fits the brand, and check it pronounces local place names correctly.

## Interruptions (barge-in)

Callers interrupt. Your agent must stop speaking when the caller starts, and respond to what they said.

> **Tip:** Record 20 short test phrases from friends and family in different accents, including noisy backgrounds like a market or a bike ride. Run them through two STT options before choosing. This one hour prevents weeks of complaints.`,
        },
        {
          title: "Choosing the right solution type",
          type: "ARTICLE",
          durationMinutes: 9,
          content: `## Match the solution to the job

The Catalance Voice Agent brief asks clients to choose between three solution types. Help them choose honestly.

### Basic voice assistant
- Plays information and handles simple choices: "Press or say 1 for timings".
- Good for: store timings, order status from a single lookup, simple confirmations.
- Low cost, low risk.

### Hybrid with human handover
- The agent handles the routine part and transfers to a person for anything complex, sensitive or high value.
- Good for: clinics, real estate, education counselling, insurance and loan enquiries.
- The most common choice for Indian SMBs.

### Fully automated agent
- Handles the whole call, including tool calls like booking or rescheduling.
- Good for: high-volume, repetitive calls with clear rules, such as appointment reminders or delivery confirmation.
- Needs the strongest testing and monitoring.

## Questions to ask in discovery

1. Inbound, outbound or both? Expected calls per day?
2. What does the agent need to look up or update (calendar, CRM, order system)?
3. Which languages do callers use?
4. When must a human take over?
5. What would a mistake cost? A wrong appointment time is annoying; a wrong loan amount is serious.

> **Tip:** If a mistake would be costly or the topic is regulated (health advice, financial terms), recommend hybrid and keep the agent to collecting information and scheduling. Saying this up front builds trust with serious clients.`,
        },
        {
          title: "Quiz: voice agent fundamentals",
          type: "QUIZ",
          durationMinutes: 6,
          content: `Check your understanding of the pipeline and solution choices.`,
          quiz: {
            questions: [
              {
                prompt: "Callers say the agent 'goes silent' for about 3 seconds after they speak. Which fix helps most?",
                options: ["Use a longer prompt", "Stream STT/LLM/TTS and use a faster model for routine turns", "Speak slower", "Add background music"],
                correct: 1,
                explanation: "Latency comes from each step; streaming and faster models cut the gap.",
              },
              {
                prompt: "A housing finance company wants an agent to explain loan terms and approve amounts. What do you recommend?",
                options: ["Fully automated approvals", "Hybrid: agent collects details and books a call; humans discuss terms", "No humans at all", "A basic IVR that reads interest rates"],
                correct: 1,
                explanation: "Regulated and high-stakes decisions should stay with humans; the agent speeds up the routine part.",
              },
              {
                prompt: "Which part converts the caller's speech into text?",
                options: ["TTS", "STT", "SIP trunk", "CRM"],
                correct: 1,
                explanation: "Speech-to-text (STT) transcribes audio; TTS does the reverse.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Scripts, Prompts and Guardrails",
      lessons: [
        {
          title: "Writing a call script for voice, not chat",
          type: "VIDEO",
          durationMinutes: 10,
          content: `## Key points
- Spoken sentences must be short: one idea, one question at a time.
- Open with who is calling and why, then ask permission to continue on outbound calls.
- Confirm important details back: dates, times, amounts, spellings.
- Plan for "no", "busy", "call later" and "wrong number" as carefully as "yes".
- End every call with a clear next step and a polite close.

## Transcript
Chat scripts don't work on calls. On chat you can send a menu with five options. On a call, if I say five options, the caller remembers the last one.

Here's an outbound reminder for a dental clinic: "Namaste, main Smile Dental Care se bol rahi hoon, aapke kal ke appointment ke baare mein. Kya abhi do minute baat kar sakte hain?" If yes: "Aapka appointment kal shaam 5 baje hai, Dr. Kulkarni ke saath. Kya yeh time theek hai?" If they say busy, we offer a callback time. If wrong number, we apologise, mark it in the CRM and end the call.

Notice the confirmation step. Every time and date gets repeated back. That one habit prevents most no-shows caused by misunderstanding.`,
        },
        {
          title: "Prompting the agent with guardrails",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## The system prompt is the agent's job description

A strong voice agent prompt has these sections:

\`\`\`text
ROLE: You are Priya, the appointment assistant for Smile Dental Care, Dharampeth, Nagpur.
GOAL: Confirm, reschedule or cancel tomorrow's appointments.
STYLE: Warm, polite, short sentences. Speak Hindi or English to match the caller. Never more than 2 sentences per turn.
FACTS: Clinic hours 10:00-20:00, closed Sunday. Consultation fee ₹500.
TOOLS: get_slots(date), reschedule(appointment_id, slot), cancel(appointment_id), transfer_to_reception().
RULES:
- Never give medical advice. If asked, say the doctor will advise and offer a transfer.
- Never invent slots or prices. Use only FACTS and tool results.
- If the caller is upset, asks for a human, or you fail to understand twice, call transfer_to_reception().
- Confirm any new date and time back to the caller before calling reschedule.
\`\`\`

## Guardrails that matter in India

- **No made-up numbers:** prices, EMIs and discounts only from facts or tools.
- **Sensitive topics:** health, money disputes and legal questions go to humans.
- **Identity:** the agent should not claim to be a human if sincerely asked. Follow the client's disclosure policy and current regulations.
- **Personal data:** read out only what is needed; never read full account or Aadhaar numbers.

## Testing the prompt

Write a test sheet with 25 call scenarios: happy path, reschedule, cancel, wrong number, caller speaks only Hindi, caller asks a medical question, caller is angry, background noise, caller interrupts mid-sentence. Run each one and score pass or fail.

> **Tip:** Keep a "red team" list of tricky things callers said in real tests. Add each to your test sheet. Over time this list becomes the most valuable asset in your voice-agent practice.`,
        },
        {
          title: "Quiz: scripts and guardrails",
          type: "QUIZ",
          durationMinutes: 6,
          content: `Scenario questions on scripts and safe behaviour.`,
          quiz: {
            questions: [
              {
                prompt: "A caller asks the clinic's voice agent which painkiller to take. What should the agent do?",
                options: ["Suggest a common painkiller", "Say the doctor will advise and offer to transfer or book a consult", "Hang up", "Ignore and continue the script"],
                correct: 1,
                explanation: "Medical advice is out of scope; the agent should hand over or book a consult.",
              },
              {
                prompt: "Which line suits a voice script best?",
                options: ["A paragraph listing six services and four offers", "One short question with a clear choice", "A link to the website", "Reading the full privacy policy"],
                correct: 1,
                explanation: "On calls, short single questions are easier to follow and answer.",
              },
              {
                prompt: "The caller says 'parso shaam ko'. What should the agent do before rescheduling?",
                options: ["Book any evening slot", "Repeat the exact date and time back and get confirmation", "Ask them to email", "Book tomorrow instead"],
                correct: 1,
                explanation: "Confirming back avoids mistakes with relative dates and times.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Build, Connect and Hand Over",
      lessons: [
        {
          title: "Building an agent on a voice platform",
          type: "VIDEO",
          durationMinutes: 12,
          content: `## Key points
- Configure STT, LLM and TTS choices, then paste and refine your prompt.
- Add tools as webhooks: check slots, update CRM, transfer call.
- Connect a test phone number from a telephony provider.
- Test on real phones, on mobile data, in noisy places.
- Log every call with transcript, outcome and duration.

## Transcript
Ab build karte hain. On the voice platform I pick a Hindi-capable STT, a fast LLM and a natural Indian-English and Hindi TTS voice. I paste the prompt we wrote, and add three tools: get_slots, reschedule and transfer_to_reception. Each tool is a webhook to an n8n workflow that talks to the clinic's Google Sheet calendar.

Then I connect a test number and call it from my phone, on 4G, standing near a busy road. The first test fails: the agent mishears "saade paanch" as "saat". I add examples of time phrases to the prompt and a confirmation step, and test again. That loop, call, listen, fix, is ninety percent of the work.`,
        },
        {
          title: "Human handover, summaries and CRM updates",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## Handover that doesn't annoy the caller

When the agent transfers a call, the caller should not have to repeat everything. A good handover:

1. Tells the caller: "I'm connecting you to our team now."
2. Warm-transfers to a person or queue (through the telephony provider).
3. Sends the person a short summary at the same moment, on their screen or WhatsApp.

\`\`\`json
{
  "caller": "+91 98xxxx4512",
  "intent": "reschedule",
  "language": "hi",
  "summary": "Wants to move Thursday 5 pm cleaning to Saturday morning. Asked about cost of whitening.",
  "handover_reason": "pricing question outside facts"
}
\`\`\`

## If no human is available
- Offer a callback slot and log it as a task in the CRM.
- Send a WhatsApp or SMS confirming the callback time (with consent).

## After every call
- Save the transcript, outcome (confirmed, rescheduled, transferred, no answer, wrong number) and duration.
- Update the lead or appointment record in the CRM.
- Tag calls that need review: low STT confidence, complaints, failed tool calls.

> **Tip:** Ask the client's team which three details they always need on a transferred call. Put exactly those at the top of the summary. Teams adopt the system when it makes their job easier from day one.`,
        },
        {
          title: "Assignment: build and test an outbound reminder agent",
          type: "ASSIGNMENT",
          durationMinutes: 90,
          content: `Build a working agent for one outbound use case and test it properly.`,
          assignment: {
            brief: `## Your task
Build a voice agent that makes appointment or payment-reminder calls for a business of your choice (clinic, salon, coaching centre, service centre).

## Steps
1. Write the call flow and system prompt with role, goal, style, facts, tools and rules.
2. Build it on a voice platform free trial with at least one tool (for example slot lookup from a Google Sheet) and a transfer or callback option.
3. Run at least 15 test calls covering happy path, reschedule, busy, wrong number, Hindi-only caller and an out-of-scope question.
4. Record pass or fail for each scenario and fix at least two problems.

## Deliverable
A Google Doc link with the prompt, flow, test sheet with results, two call recordings or transcripts, and a 150-word note on what you changed.`,
            rubric: [
              { criterion: "Agent completes the core call flow with a working tool", points: 30 },
              { criterion: "Prompt has clear guardrails and confirmation steps", points: 25 },
              { criterion: "Testing covers realistic scenarios in Hindi and English", points: 25 },
              { criterion: "Fixes are documented with before and after", points: 20 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
    {
      title: "Compliance, Analytics and Launch",
      lessons: [
        {
          title: "TRAI, DND and consent for calling",
          type: "ARTICLE",
          durationMinutes: 11,
          content: `## Outbound calling in India has rules

Before you switch on an outbound agent, understand the basics of telecom commercial communication rules (TRAI's TCCCPR framework). Rules and enforcement are updated, so check the current version with the client's telecom provider and legal advisor.

### Key ideas
- **Consent:** promotional calls need the customer's consent. Transactional and service calls (an appointment the customer booked, a delivery they ordered) are treated differently from promotions.
- **DND / NCPR:** many people have registered preferences to block promotional calls. Promotional campaigns must respect these.
- **Registered headers and numbers:** businesses making commercial calls use registered numbers or series through their provider, not random personal SIMs.
- **Calling hours:** keep calls to reasonable hours (follow the provider's and regulator's guidance), and never call repeatedly after a "no".

## Practical checklist for every client

1. Where did each number come from, and is there a record of consent?
2. Is this call service (reminder for a booked appointment) or promotional (offer)?
3. Is the number scrubbed against DND for promotional calls?
4. Does the agent identify the business at the start?
5. Is there an easy opt-out ("Say 'band karo' or press 9 to stop these calls"), and is it honoured?
6. Are call recordings disclosed and stored securely, with a retention period?

## Data protection

India's Digital Personal Data Protection Act expects purpose limitation and security. Store only needed data, restrict who can hear recordings, and delete them after the agreed period.

> **Tip:** Put compliance responsibilities in the proposal: the client owns consent and the lead source; you build the opt-out, disclosure and logging. Clear ownership protects both of you.`,
        },
        {
          title: "Call analytics and continuous improvement",
          type: "ARTICLE",
          durationMinutes: 9,
          content: `## The weekly voice-agent report

| Metric | Why it matters |
|---|---|
| Calls handled | Volume and capacity planning |
| Containment rate | % fully handled without a human |
| Transfer rate and reasons | Where the agent needs help |
| Goal completion | Confirmed, rescheduled, qualified |
| Average handle time | Efficiency |
| Latency (p50 / p90) | Caller experience |
| Opt-outs and complaints | Compliance and quality |

## Example: Gurugram real-estate lead qualification

Week 1: 640 calls, 58% reached, 31% of reached leads qualified (budget, location, timeline captured), 12% transferred live to sales. Most transfers were about loan eligibility, so we added a "Book a call with our loan partner" option and the transfer rate dropped.

## Review loop

1. Listen to 10 random calls and all complaint calls each week.
2. Tag failure types: misheard, wrong tool result, rambling reply, missed handover.
3. Fix the top failure, add its scenario to the test sheet, and re-run all tests.

> **Tip:** Report outcomes the business cares about (appointments confirmed, leads qualified) alongside technical metrics. Never promise conversion numbers; show what the agent measurably did.`,
        },
        {
          title: "Quiz: compliance and analytics",
          type: "QUIZ",
          durationMinutes: 6,
          content: `Check your judgement on safe launch and measurement.`,
          quiz: {
            questions: [
              {
                prompt: "A client hands you a purchased list of 50,000 numbers for promotional AI calls. What do you do?",
                options: ["Start calling immediately", "Refuse to call without consent records and DND compliance; suggest consented sources", "Call at night when lines are free", "Use personal SIMs to avoid blocks"],
                correct: 1,
                explanation: "Promotional calls need consent and DND compliance through registered channels.",
              },
              {
                prompt: "Transfer rate is 40%, mostly about loan eligibility. What is the best next step?",
                options: ["Remove the transfer option", "Add a scheduled loan-partner callback flow and re-test", "Let the agent guess eligibility", "Ignore it"],
                correct: 1,
                explanation: "Address the top transfer reason with a safe flow, without letting the agent make regulated decisions.",
              },
              {
                prompt: "Which metric shows the share of calls fully handled without a human?",
                options: ["Latency", "Containment rate", "Opt-out rate", "Handle time"],
                correct: 1,
                explanation: "Containment rate is the percentage of calls resolved by the agent alone.",
              },
            ],
          },
        },
      ],
    },
  ],
  finalAssessment: {
    brief: `**Client:** Sai Homes, a property broker in Pune, gets 120 leads a day from property portals and Meta ads. Sales calls them hours later, and many leads have already spoken to other brokers.

**Your task**
- Write a use-case brief, choose a solution type (with reasons) and draw the call flow for calling new leads within minutes.
- Write the agent prompt with guardrails: qualify budget, location, property type and timeline in Hindi or English; never quote loan terms.
- Build the agent on a voice platform with a CRM or sheet update and live transfer or callback to sales.
- Test at least 20 scenarios and document fixes.
- Write the compliance checklist (consent, opt-out, disclosure, recordings) and a weekly analytics report template.

**Deliver:** A Google Drive link with the brief, prompt, recordings or transcripts, test sheet, compliance checklist and report template.`,
    allowedFormats: ["link", "text", "file"],
    criteria: [
      { id: "agent", label: "Agent handles the call flow", weight: 30, critical: true, guide: "Qualifies leads in Hindi and English, updates the sheet or CRM, and transfers or schedules callbacks correctly." },
      { id: "guardrails", label: "Prompt and guardrails", weight: 20, critical: false, guide: "Clear role, short spoken style, confirmation steps, no invented facts, safe handling of out-of-scope topics." },
      { id: "testing", label: "Testing and iteration", weight: 20, critical: false, guide: "At least 20 realistic scenarios with results and documented fixes." },
      { id: "compliance", label: "Compliance and consent", weight: 30, critical: true, guide: "Consent sources, opt-out, disclosure and recording handling are covered and built into the agent." },
    ],
  },
};
