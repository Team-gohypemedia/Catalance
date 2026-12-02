/** AI Automation: Automate Business Workflows with AI — Learn & Earn course for the Catalance "AI Automation" service (ai_automation). */
export default {
  serviceKey: "ai_automation",
  slug: "ai-automation-business-workflows",
  title: "AI Automation: Automate Business Workflows with AI",
  subtitle: "Map a messy process, connect the tools a business already uses, and add AI steps that return clean, checkable data",
  description:
    "Learn to automate real sales, operations, support and marketing work for small Indian businesses with n8n, Make and Zapier, Google Sheets, CRMs and LLM APIs. You will map processes before building, design AI steps that return structured JSON, add error handling and human review, and hand over a workflow the client can actually maintain.",
  level: "STANDARD",
  languages: ["en", "hi"],
  cover: { from: "#7C3AED", to: "#0EA5E9", pattern: "rings" },
  mentorId: "m_4",
  durationDays: 25,
  outcome: "Build, document and hand over a monitored AI workflow that saves a business real hours every week.",
  whoFor: "Learners comfortable with spreadsheets and web apps who want to sell automation to small businesses. No coding degree needed.",
  skills: ["Process mapping", "n8n / Make / Zapier", "Webhooks and APIs", "Google Sheets automation", "LLM structured output", "Error handling", "Human-in-the-loop review", "Automation pricing"],
  whatYouBuild: [
    "A process map and ROI estimate for a real small-business workflow",
    "A lead-capture workflow from a website form to Google Sheets, CRM and WhatsApp alert",
    "An AI step that classifies and extracts fields from enquiries as validated JSON",
    "An error-handling and monitoring setup with a human review queue",
    "A handover document and maintenance proposal for the client",
  ],
  requirements: [
    "A laptop with a modern browser and a Google account",
    "Comfort with Google Sheets formulas and copying data between apps",
    "Free accounts on n8n Cloud trial or Make (set up in Module 1)",
  ],
  modules: [
    {
      title: "Find the Work Worth Automating",
      lessons: [
        {
          title: "What clients actually buy when they buy automation",
          type: "VIDEO",
          durationMinutes: 9,
          isPreview: true,
          content: `## Key points
- Clients don't buy "AI". They buy hours saved, faster replies and fewer mistakes.
- The four places small businesses ask for automation: sales, operations, customer support and marketing.
- Most workflows are simple: a trigger, a few actions, and one decision. AI is one step inside, not the whole thing.
- A reliable boring workflow beats a clever fragile one. Monitoring and handover are part of the job.
- This course follows one client path: map, build, add AI, make it safe, hand it over.

## Transcript
Hi, I'm Arvind Krishnan. I spent five years as a data analyst at Mu Sigma, and for the last few years I've been freelancing as a BI and automation consultant for small Indian businesses: coaching institutes, D2C brands, a few CA firms.

Ek baat clear kar dete hain. No client has ever paid me because I used a "cool AI tool". A coaching centre in Indore paid me because their counsellors were copying 60 enquiries a day from a website form into Excel and then calling them two days late. After the automation, every enquiry landed in their sheet and CRM in seconds, the AI tagged the course interest, and the counsellor got a WhatsApp alert. That's what they bought: speed and fewer missed leads.

So in this course we always start with the process, not the tool. Then we build with n8n or Make, add AI where it genuinely helps, and make the whole thing safe with error handling and a human check. Last module, we talk about handover and pricing, because a workflow nobody can maintain is a liability.`,
        },
        {
          title: "Mapping a process before you build anything",
          type: "ARTICLE",
          durationMinutes: 11,
          content: `## Why map first?

Every failed automation project I have seen started with "let's connect these two apps" instead of "what actually happens today?". A process map is a one-page picture of the current workflow: who does what, with which tool, how often, and where things break.

## The five questions

Sit with the person who does the work (not just the owner) and ask:

1. **What starts it?** A form submission, a new order, an email, 9 am every Monday.
2. **What are the steps?** Write each step as a verb: copy, check, decide, send, update.
3. **Which tools are involved?** Google Sheets, Zoho CRM, Gmail, Tally, WhatsApp Business.
4. **How often and how long?** 40 times a day, 3 minutes each, is 2 hours of someone's day.
5. **Where does it go wrong?** Duplicates, typos in phone numbers, late follow-ups.

## Example: a Jaipur coaching institute

| Step | Who | Tool | Time |
|---|---|---|---|
| Enquiry arrives from website form | System | WordPress form | - |
| Copy to Excel | Front desk | Excel | 2 min |
| Decide course (JEE / NEET / Foundation) | Front desk | Reads message | 1 min |
| Assign counsellor | Manager | WhatsApp group | 5 min delay |
| First call | Counsellor | Phone | Often next day |

Around 50 enquiries a day x 3 minutes = **2.5 hours daily** of copy-paste, and the first call happens late. That is your automation case.

## Turn the map into a scope

Mark each step as:
- **Automate fully:** copying data, sending alerts, creating CRM records.
- **Automate with AI:** reading a free-text message and tagging the course.
- **Keep human:** the counselling call itself.

> **Tip:** Write a simple ROI line for the client: "Saves about 2.5 hours a day of front-desk time and cuts first-call delay from 1 day to 10 minutes." Owners understand time and speed far better than they understand webhooks.

## What to avoid

- Automating a broken process. If the institute has no rule for which counsellor gets which lead, decide the rule first.
- Scoping everything at once. Pick the one workflow with the highest volume and the clearest pain. Ship it, then expand.`,
        },
        {
          title: "Choosing a tool: n8n, Make or Zapier",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## Three tools, same idea

All three connect apps using **triggers** (something happened) and **actions** (do something). The differences are cost, flexibility and who will maintain it.

### Zapier
- Easiest to learn, huge app library.
- Pricing is per task, so a workflow running 3,000 times a month gets expensive fast in rupee terms.
- Good for: a solo founder who wants to maintain it themselves.

### Make (formerly Integromat)
- Visual scenarios with routers, iterators and filters.
- Cheaper per operation than Zapier for most small-business volumes.
- Good for: multi-step workflows with branches, moderate volume.

### n8n
- Open source. You can use n8n Cloud or self-host on a small VPS (around ₹500-1,000 a month).
- Has Code nodes (JavaScript), good HTTP and AI nodes, and no per-task fees when self-hosted.
- Good for: high volume, AI-heavy workflows, clients who care about data staying on their own server.

## A simple decision rule

| Situation | Pick |
|---|---|
| Owner will edit it, low volume | Zapier |
| Branches and moderate volume, agency maintains it | Make |
| High volume, AI calls, data control | n8n |

## Triggers you will use most

- **Webhook:** a form or app sends data to a URL your workflow listens on.
- **Schedule:** every day at 9 am, pull yesterday's orders.
- **App trigger:** new row in Google Sheets, new deal in the CRM, new Gmail email.

\`\`\`json
{
  "name": "Ritika Sharma",
  "phone": "+91 98290 11223",
  "message": "Need NEET crash course for my son, Class 12, evening batch?",
  "source": "website"
}
\`\`\`

That JSON is what a webhook trigger typically receives. Every later step reads fields from it.

> **Tip:** Before quoting, check the client's monthly volume. A workflow that runs 100 times a month and one that runs 20,000 times need different tools and very different pricing.`,
        },
        {
          title: "Quiz: scoping automation work",
          type: "QUIZ",
          durationMinutes: 6,
          content: `Check that you can scope automation like a consultant, not just a tool user.`,
          quiz: {
            questions: [
              {
                prompt: "A Surat textile wholesaler wants to 'add AI everywhere'. What should you do first?",
                options: ["Connect ChatGPT to their WhatsApp immediately", "Map the current order process and find the highest-volume, most painful step", "Buy a Zapier annual plan", "Build a website chatbot"],
                correct: 1,
                explanation: "Mapping shows where time and money leak. AI is then added only where it helps.",
              },
              {
                prompt: "A workflow will run about 25,000 times a month with an AI step each time, and the client wants data on their own server. Which tool fits best?",
                options: ["Zapier free plan", "Self-hosted n8n", "Manual copy-paste", "A Google Form"],
                correct: 1,
                explanation: "High volume, AI calls and data control point to self-hosted n8n with no per-task fees.",
              },
              {
                prompt: "Which step should normally stay human in a coaching institute's enquiry workflow?",
                options: ["Copying the enquiry into a sheet", "Sending the counsellor an alert", "The counselling call with the parent", "Creating the CRM record"],
                correct: 2,
                explanation: "The conversation builds trust and closes the admission. Automation should get the counsellor there faster.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Build Your First Business Workflows",
      lessons: [
        {
          title: "Webhooks, Sheets and CRM: building a lead pipeline",
          type: "VIDEO",
          durationMinutes: 12,
          content: `## Key points
- Start every build from a sample payload so you know exactly which fields arrive.
- Clean data early: trim spaces, normalise phone numbers to +91 format, lowercase emails.
- Check for duplicates before creating a CRM record.
- Send an instant alert to the right person, with the key details in one message.
- Name every node clearly; future you (and the client) will thank you.

## Transcript
Is lesson mein hum ek complete lead pipeline banayenge. Website form sends a webhook, we clean the phone number, check Google Sheets for an existing row with the same number, and only then add a new row and create a lead in Zoho CRM.

Watch how I normalise the phone. People type "9829011223", "098290 11223" and "+91-98290-11223". All three should become +919829011223, otherwise your duplicate check fails and the counsellor calls the same parent three times.

Finally, we send a WhatsApp or email alert to the counsellor: name, course interest, phone and a direct link to the CRM record. Test with five fake enquiries, including one duplicate, before you show the client.`,
        },
        {
          title: "Filters, routers and data mapping without mistakes",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## Branching logic

Real workflows rarely go in a straight line. A D2C skincare brand in Pune might want:

- Orders above ₹2,000: alert the founder on WhatsApp.
- Cash-on-delivery orders: send a confirmation message and mark "COD to verify".
- Prepaid orders: go straight to the shipping sheet.

In Make this is a **router** with **filters** on each path. In n8n it is an **IF** or **Switch** node.

## Data mapping rules

1. **Map by field name, not position.** Column order in a sheet changes; header names rarely do.
2. **Set types.** Amounts as numbers, dates as ISO dates (\`2026-12-01\`). A text "2,499" will break a "greater than 2000" filter.
3. **Handle empty values.** If the pincode is empty, decide: stop, use a default, or send to review.

## A tiny n8n Code node example

\`\`\`js
const phone = String($json.phone || "").replace(/\\D/g, "");
const normalised = phone.length === 10 ? "+91" + phone : phone.startsWith("91") ? "+" + phone : null;
return [{ json: { ...$json, phone: normalised, needsReview: !normalised } }];
\`\`\`

## Test like a client will use it

Make a test sheet with at least these cases:
- A normal order
- A duplicate
- Missing phone number
- Hindi text in the address
- A very large order amount

> **Tip:** Keep a "Test cases" tab in the client's sheet. When something changes six months later, you can re-run the same cases in ten minutes and prove nothing broke.

## Scheduled workflows

Not everything is instant. A daily 8 pm summary ("Today: 42 orders, ₹96,400, 6 COD pending") from a scheduled trigger is often the automation owners love most, because they finally see their business in one message.`,
        },
        {
          title: "Assignment: build a lead-capture workflow",
          type: "ASSIGNMENT",
          durationMinutes: 75,
          content: `Build the most common paid automation gig: a form-to-sheet-to-CRM lead pipeline with alerts.`,
          assignment: {
            brief: `## Your task
Build a lead-capture workflow for a local business of your choice (a coaching centre, clinic, interior designer or salon).

## Steps
1. Create a simple form (Google Form, Tally or a webhook test tool) with name, phone, email, service interest and message.
2. In n8n or Make, receive the submission, clean the phone number to +91 format and check for duplicates in Google Sheets.
3. Add new leads to the sheet and to a free CRM (HubSpot free or Zoho CRM free) or a second "CRM" sheet.
4. Route leads by service interest and send an alert (email or WhatsApp) to the right person.
5. Run at least 5 test cases, including a duplicate and a missing phone number.

## Deliverable
A Google Doc link with: screenshots of the workflow, your test cases and results, and a 150-word note on what you would add next. Share with "anyone with the link can view".`,
            rubric: [
              { criterion: "Workflow runs end to end from form to sheet, CRM and alert", points: 35 },
              { criterion: "Data cleaning and duplicate check work correctly", points: 25 },
              { criterion: "Routing logic matches the business rule", points: 20 },
              { criterion: "Test cases are documented with clear results", points: 20 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
    {
      title: "Adding AI Steps That Return Clean Data",
      lessons: [
        {
          title: "Calling an LLM API for structured JSON",
          type: "ARTICLE",
          durationMinutes: 13,
          content: `## AI as one step in the workflow

The most useful AI step in business automation is not a chatbot. It is a step that reads messy text and returns **structured data**: a category, a few extracted fields, a priority. The rest of the workflow then uses those fields like any other data.

## Write the prompt like a spec

\`\`\`text
You classify enquiries for Sharma Coaching, Jaipur.
Return ONLY JSON with these keys:
- course: one of "JEE", "NEET", "FOUNDATION", "OTHER"
- batch_time: one of "MORNING", "EVENING", "WEEKEND", "UNKNOWN"
- student_class: number or null
- urgency: one of "HIGH", "NORMAL"
If unsure, use "OTHER" or "UNKNOWN". Do not invent details.
Message: {{message}}
\`\`\`

Expected output:

\`\`\`json
{ "course": "NEET", "batch_time": "EVENING", "student_class": 12, "urgency": "HIGH" }
\`\`\`

## Make the output reliable

1. **Use the provider's JSON or structured-output mode** where available, and give a schema.
2. **Use fixed lists (enums).** "NEET" is useful; "medical entrance preparation" is not.
3. **Low temperature** (0 to 0.2) for classification and extraction.
4. **Validate after the call.** If \`course\` is not in your list, or JSON fails to parse, send the item to a review queue instead of guessing.

## Hindi and Hinglish input

Indian customers write "beta ke liye NEET ka evening batch chahiye". Modern models handle this well, but include two or three Hinglish examples in your prompt and test them. Always keep the original message alongside the AI output so a human can check.

## Cost in rupees

A short classification call usually costs a fraction of a rupee. At 3,000 enquiries a month, estimate the monthly API cost, add a buffer, and tell the client up front. Surprise bills end relationships.

> **Tip:** Never send more personal data to the model than the task needs. For tagging a course, the message text is enough; the phone number does not need to go to the AI step.`,
        },
        {
          title: "Classification and extraction in practice",
          type: "VIDEO",
          durationMinutes: 11,
          content: `## Key points
- Classification picks from a fixed list; extraction pulls fields out of free text.
- Test with 20 real messages and measure how many the AI gets right.
- Low-confidence or invalid output goes to a human, never silently into the CRM.
- Keep prompts in one place so the client can update categories later.
- Log input, output and errors for every run.

## Transcript
Ab hum real messages pe test karenge. I've collected 20 anonymised enquiries from a Lucknow interior design studio: some in English, some in Hinglish, a few just "price?".

Watch the extraction step: budget range, city, property type, and whether they want a site visit. The model gets 17 out of 20 right on the first prompt. Two mistakes are budget: "15-20 lakh" vs "15k". I add one example to the prompt and a validation rule that budget must be above ₹50,000 for full-home interiors, else send to review.

That's the habit: measure accuracy on real data, fix the prompt or add rules, and always have a fallback path.`,
        },
        {
          title: "Quiz: AI steps you can trust",
          type: "QUIZ",
          durationMinutes: 6,
          content: `Test whether your AI steps would survive real client data.`,
          quiz: {
            questions: [
              {
                prompt: "Your AI step returns course: \"medical\" when the allowed values are JEE, NEET, FOUNDATION, OTHER. What should the workflow do?",
                options: ["Save it anyway", "Send the item to a human review queue", "Delete the lead", "Retry forever until it says NEET"],
                correct: 1,
                explanation: "Invalid output should never silently enter the CRM. A review queue keeps data clean and loses no leads.",
              },
              {
                prompt: "Which setting suits a classification step best?",
                options: ["High temperature for creativity", "Low temperature with a fixed list of categories", "No instructions, just the message", "Asking for a long paragraph"],
                correct: 1,
                explanation: "Low temperature and enums give consistent, machine-readable answers.",
              },
              {
                prompt: "How should you judge whether an extraction prompt is good enough?",
                options: ["It worked on one example", "Test on 20+ real messages and count correct outputs", "The client likes the idea", "It sounds confident"],
                correct: 1,
                explanation: "Accuracy on real data is the only honest measure.",
              },
              {
                prompt: "A client's workflow tags enquiries. What data should go to the AI step?",
                options: ["The full customer database", "Only the message text needed for tagging", "Phone numbers and addresses too", "Payment details"],
                correct: 1,
                explanation: "Send only what the task needs. It reduces privacy risk and cost.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Reliability, Handover and Pricing",
      lessons: [
        {
          title: "Error handling, monitoring and human-in-the-loop",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Everything fails sometimes

APIs time out, a Google token expires, someone renames a sheet column, the CRM hits a rate limit. A professional workflow assumes this and handles it.

## Four layers of safety

1. **Retries:** for temporary errors (timeouts, 429 rate limits), retry 2-3 times with a wait in between.
2. **Error workflow:** in n8n set an Error Workflow; in Make add error handler routes. On failure, log the item and alert you.
3. **Review queue:** a "Needs review" tab in Google Sheets where invalid AI output, missing phones or duplicates land, with a reason column.
4. **Daily health message:** "Yesterday: 212 runs, 209 OK, 3 in review, 0 failed." Sent to you and the client's operations person.

## Human-in-the-loop design

For anything that sends money, messages customers in bulk or changes records permanently, add an approval step:
- AI drafts a reply to a complaint, a human approves it in Slack or a sheet checkbox.
- Refunds above ₹1,000 wait for the manager.

## A simple log row

\`\`\`json
{ "run_id": "2026-12-01-0912-17", "workflow": "lead-intake", "status": "REVIEW", "reason": "invalid course value", "input_ref": "row 418" }
\`\`\`

> **Tip:** Show the client the review queue on day one. When they see that uncertain cases come to a human instead of being guessed, trust in the whole system goes up.

## Monitoring checklist
- Alerts go to two people, not just you.
- Credentials are owned by the client's account, not your personal one.
- You know the monthly limits of every tool and API in the workflow.`,
        },
        {
          title: "Handover docs and maintenance plans",
          type: "ARTICLE",
          durationMinutes: 9,
          content: `## A workflow is not done until someone else can run it

The Catalance AI Automation brief asks clients whether they need ongoing maintenance. Many do, but even if they don't, your handover must let them survive without you.

## The handover document (2-4 pages)

1. **What it does:** one paragraph and a simple diagram.
2. **Accounts and owners:** which tool, whose login, which plan, monthly cost in ₹.
3. **How to check it is working:** where the logs and review queue are.
4. **Common fixes:** "If the sheet column is renamed, update node X."
5. **What not to touch:** prompts, field mappings and credentials, with reasons.
6. **Test cases:** how to re-run them.

## Maintenance plans

Offer a simple monthly retainer, for example:
- Monitoring and fixing breakages within one working day
- Up to 2 small changes a month
- A monthly summary of runs, errors and time saved

Price it based on the workflow's complexity and the hours you expect, and write down what is not included (new workflows, new integrations).

> **Tip:** Record a 10-minute screen walkthrough in Hindi or English, whatever the client's team prefers. It is the most-used part of most handovers.`,
        },
        {
          title: "Pricing automation work honestly",
          type: "VIDEO",
          durationMinutes: 8,
          content: `## Key points
- Price from scope: number of workflows, integrations, AI steps and edge cases.
- Show the client the running costs (tool plans, API usage) separately from your fee.
- Use the time-saved estimate to explain value, but never guarantee business results.
- Fixed-price phases work better than open-ended hourly billing for small businesses.
- Put change requests and maintenance in writing.

## Transcript
Pricing pe bahut log confuse hote hain. Here's how I do it. First, a discovery and process map phase with a small fixed fee. Then a fixed price for the build, based on how many apps we connect, how many AI steps and how messy the data is.

Running costs are separate: n8n hosting, the AI API, any CRM plan. I list them in rupees per month so there are no surprises. And I never say "this will double your sales". I say "this saves about two hours a day and gets every lead a call within 10 minutes". That is something I can measure and stand behind.`,
        },
        {
          title: "Assignment: AI enquiry triage with review queue",
          type: "ASSIGNMENT",
          durationMinutes: 90,
          content: `Add an AI classification step, validation and a human review queue to a workflow, then write the handover.`,
          assignment: {
            brief: `## Your task
Extend your lead workflow (or build a new one) so that an LLM classifies each enquiry and extracts key fields, with safe fallbacks.

## Steps
1. Write a prompt that returns JSON with at least 3 fields, using fixed category lists.
2. Validate the output; invalid or uncertain results go to a "Needs review" sheet tab with a reason.
3. Add retries and an error alert.
4. Test on at least 15 realistic messages (include Hinglish and very short ones). Report accuracy.
5. Write a 1-2 page handover: what it does, accounts, monthly running cost in ₹, how to check health, common fixes.

## Deliverable
A Google Drive folder link with screenshots, your prompt, test results and the handover document.`,
            rubric: [
              { criterion: "AI step returns valid structured JSON with fixed categories", points: 30 },
              { criterion: "Validation, retries and review queue handle bad output safely", points: 30 },
              { criterion: "Testing is realistic with accuracy reported", points: 20 },
              { criterion: "Handover document is clear for a non-technical owner", points: 20 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
  ],
  finalAssessment: {
    brief: `**Client:** Gupta Home Appliances, a two-store retailer in Kanpur, gets about 80 enquiries a day from its website, Instagram DMs (copied into a form) and missed-call callbacks. Staff copy them into Excel and follow up late.

**Your task**
- Map the current process and write a short ROI estimate.
- Build a workflow in n8n, Make or Zapier: intake, phone cleaning, duplicate check, Google Sheets and CRM record, and an alert to the right store.
- Add an AI step that classifies product interest (AC, refrigerator, washing machine, TV, other) and extracts budget and pincode as validated JSON.
- Add error handling, a review queue and a daily summary message.
- Write a handover document with running costs in ₹ and a maintenance proposal.

**Deliver:** A Google Drive folder link with the process map, workflow screenshots or export, test results on at least 15 messages, and the handover document.`,
    allowedFormats: ["link", "text", "file"],
    criteria: [
      { id: "workflow", label: "Workflow works end to end", weight: 30, critical: true, guide: "Intake, cleaning, duplicate check, sheet/CRM record and routing alert all run correctly on test data." },
      { id: "ai", label: "AI step is reliable", weight: 25, critical: false, guide: "Structured JSON with fixed categories, validated, tested on realistic messages with accuracy reported." },
      { id: "safety", label: "Errors and review handled", weight: 25, critical: true, guide: "Retries, error alerts and a review queue mean no enquiry is lost or silently mis-tagged." },
      { id: "handover", label: "Handover and pricing", weight: 20, critical: false, guide: "A non-technical owner can understand, check and maintain it; running costs and maintenance are clear." },
    ],
  },
};
