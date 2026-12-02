/** WhatsApp Chatbot: Build Bots That Book, Sell and Support — Learn & Earn course for the Catalance "WhatsApp Chatbot" service (whatsapp_chatbot). */
export default {
  serviceKey: "whatsapp_chatbot",
  slug: "whatsapp-chatbot-business",
  title: "WhatsApp Chatbot: Build Bots That Book, Sell and Support",
  subtitle: "Design and launch WhatsApp bots for lead generation, order booking and customer support, the way Indian businesses actually use them",
  description:
    "Most Indian customers would rather send a WhatsApp message than fill a form. In this course you learn how the WhatsApp Business Platform works, set up a bot through a BSP like Interakt, AiSensy or Gupshup, design conversation flows with menus and human handover, and connect catalogues, payments and analytics. You finish with a working bot and a launch checklist you can reuse with clients.",
  level: "BEGINNER",
  languages: ["en", "hi"],
  cover: { from: "#16A34A", to: "#0EA5E9", pattern: "dots" },
  mentorId: "m_4",
  durationDays: 21,
  outcome: "Launch a WhatsApp bot that captures leads, books orders and hands over to a human when needed.",
  whoFor: "Beginners who want to set up WhatsApp automation for local businesses. No coding needed.",
  skills: ["WhatsApp Business Platform", "BSP setup (Interakt, AiSensy, Gupshup)", "Template messages", "Conversation design", "Human handover", "WhatsApp catalogue and payments", "Opt-in and compliance", "Chat analytics"],
  whatYouBuild: [
    "A use-case brief and flow map for a real local business bot",
    "A menu-based lead and booking flow with quick-reply buttons",
    "Three approved-style template messages with opt-in wording",
    "A human handover and support routing setup",
    "A launch checklist and weekly analytics report",
  ],
  requirements: [
    "A smartphone with WhatsApp and a spare number for testing",
    "A laptop for building flows in a BSP dashboard (free trials are enough)",
    "No coding experience needed",
  ],
  modules: [
    {
      title: "How WhatsApp Business Really Works",
      lessons: [
        {
          title: "Why businesses want WhatsApp bots",
          type: "VIDEO",
          durationMinutes: 8,
          isPreview: true,
          content: `## Key points
- WhatsApp is where many Indian customers enquire, order and complain.
- Bots handle the repetitive part: prices, timings, booking, order status, FAQs.
- Three common goals: lead generation, customer support and order booking or enquiries.
- A good bot always offers a way to reach a human.
- Bad bots spam people; good bots answer fast and respect opt-in.

## Transcript
Namaste, I'm Arvind Krishnan. I'm a freelance automation consultant, and a big part of my work now is WhatsApp bots for clinics, coaching centres, cloud kitchens and small D2C brands.

Think about a dental clinic in Nagpur. The receptionist answers the same five questions fifty times a day: timings, fees, is the doctor available on Sunday, location, and "can I book for tomorrow?". A simple bot answers all five in seconds, books the slot and only sends complicated cases to the receptionist.

In this course we'll go step by step: how the platform works, setting up a BSP, designing flows people don't hate, then catalogues, payments, handover and analytics.`,
        },
        {
          title: "Business App vs Cloud API, and what a BSP does",
          type: "ARTICLE",
          durationMinutes: 11,
          content: `## Two very different products

### WhatsApp Business app
- Free app on one phone (plus linked devices).
- Has quick replies, labels, a greeting message, away message and a catalogue.
- No real chatbot or integrations. Fine for a small kirana or a home baker.

### WhatsApp Business Platform (Cloud API)
- Run through Meta, usually via a **Business Solution Provider (BSP)** such as Interakt, AiSensy, Gupshup or WATI.
- Supports chatbots, multiple agents, CRM integrations, broadcast campaigns with templates and APIs.
- Needs a verified Meta Business account, a phone number not active on the normal app, and a display name that follows Meta's rules.

## What the BSP gives you

- A dashboard for flows (menus, buttons, keyword replies)
- A shared team inbox for human agents
- Template message submission and approval
- Integrations with Shopify, Google Sheets, CRMs and payment links
- Analytics

## The API approval checklist

1. Meta Business Manager account in the business's legal name
2. Business verification documents (GST certificate, Udyam or similar, website or utility bill)
3. A dedicated phone number that can receive an OTP
4. Display name matching the brand
5. A website or Facebook page that shows the business is real

> **Tip:** Start the Meta verification on day one of the project. Document checks can take several days, and you can design flows in parallel. Clients often blame the freelancer for delays that are really verification delays, so set this expectation in writing.

## Costs to explain to the client

- BSP subscription (monthly, in ₹)
- Meta conversation charges, which differ by category (marketing, utility, authentication, service)
- Your setup and maintenance fee

Check the current rate cards on the BSP's site before quoting; they change.`,
        },
        {
          title: "Templates, the 24-hour window and opt-in",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## The rule that shapes every bot

When a customer messages the business, a **24-hour customer service window** opens. Inside it, the business can reply freely (text, buttons, media). Outside it, the business can only start a conversation with a **pre-approved template message**.

## Template categories

- **Utility:** order confirmations, appointment reminders, delivery updates.
- **Marketing:** offers, festive sale announcements, new arrivals.
- **Authentication:** OTPs.

A clinic's reminder template might look like:

\`\`\`text
Hi {{1}}, this is a reminder of your appointment at Smile Dental Care, Dharampeth, on {{2}} at {{3}}.
Reply 1 to confirm or 2 to reschedule.
\`\`\`

## Why templates get rejected
- Misleading or vague wording
- Wrong category (a sale message marked as utility)
- Too many variables with no fixed text
- Shortened or suspicious links

## Opt-in is not optional

Customers must agree to receive messages. Good opt-in points:
- A checkbox on the website form: "Send me updates on WhatsApp"
- A click-to-WhatsApp ad where they message first
- A QR code at the shop counter

Keep a record of when and where each person opted in, and honour "STOP" immediately.

> **Tip:** Broadcasting offers to every number in an old Excel sheet gets numbers blocked and reported, and the quality rating drops. Fewer, wanted messages protect the client's number.`,
        },
        {
          title: "Quiz: platform basics",
          type: "QUIZ",
          durationMinutes: 6,
          content: `Check that you understand the platform rules before you build.`,
          quiz: {
            questions: [
              {
                prompt: "A customer last messaged a boutique 3 days ago. The boutique wants to send a Diwali offer. What is required?",
                options: ["Nothing, just send a normal text", "An approved marketing template, sent to someone who opted in", "A utility template", "A voice note"],
                correct: 1,
                explanation: "Outside the 24-hour window only templates are allowed, and promotional content is a marketing template that needs opt-in.",
              },
              {
                prompt: "A home baker with 10 orders a week wants quick replies and a catalogue. What fits best?",
                options: ["Cloud API with a BSP and three agents", "The free WhatsApp Business app", "A custom-coded bot", "SMS"],
                correct: 1,
                explanation: "At that volume the free app's quick replies and catalogue are enough. Don't oversell.",
              },
              {
                prompt: "What should you start on the first day of a Cloud API project?",
                options: ["Designing the logo", "Meta business verification", "Writing broadcast offers", "Analytics reports"],
                correct: 1,
                explanation: "Verification can take days and blocks going live, so start it early.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Designing Conversations People Finish",
      lessons: [
        {
          title: "Conversation flows, menus and buttons",
          type: "VIDEO",
          durationMinutes: 11,
          content: `## Key points
- Start with a short greeting and 3 to 5 clear options, not a wall of text.
- Use quick-reply buttons and list messages instead of asking people to type.
- Every branch ends in an outcome: booked, answered, or handed to a human.
- Support Hindi and English: offer a language choice or reply in the language used.
- Keep each message under about 3 short lines.

## Transcript
Chaliye ek flow design karte hain for a cloud kitchen in Bengaluru. Greeting: "Hi, welcome to Annapurna Kitchen. What would you like to do?" Buttons: Order food, Today's menu, Track my order, Talk to us.

Notice that I'm not asking "how can I help you?" with an empty box. People type all kinds of things and the bot gets confused. Buttons guide them. If someone types anyway, a fallback says "Sorry, I didn't get that" and shows the menu again, and after two misses we hand over to a human.

Draw the flow on paper or in Miro first. Every box should answer: what does the customer see, what can they tap, and where does it lead?`,
        },
        {
          title: "Lead capture and booking flows",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Lead capture for a coaching institute

The Catalance brief lists lead generation as a top use case. A good lead flow asks only what the sales team needs, one question at a time:

1. "Which course are you interested in?" (JEE / NEET / Class 9-10 Foundation)
2. "Which class is the student in?" (list message)
3. "Preferred batch?" (Morning / Evening / Weekend)
4. "Can a counsellor call you today?" (Yes / Later)

The bot then saves the lead to Google Sheets or the CRM, tags it, and alerts a counsellor.

## Booking for a salon or clinic

\`\`\`text
Bot: Which service? [Haircut] [Facial] [Bridal consultation]
Bot: Pick a day: [Today] [Tomorrow] [Choose date]
Bot: Available slots tomorrow: 11:00, 13:30, 17:00
Bot: Booked. Glow Studio, Indiranagar, tomorrow 17:00. Reply 2 to reschedule.
\`\`\`

Connect the BSP to a Google Sheet or calendar tool so slots are real. A bot that books a slot that is already taken is worse than no bot.

## Order booking and enquiries
- Show the WhatsApp catalogue or a list of products with prices.
- Confirm the cart, address and pincode.
- Send a payment link (UPI or Razorpay) or offer cash on delivery if the business allows it.
- Send an order confirmation utility message.

## Validation

- Pincodes: 6 digits, and check if the business delivers there.
- Dates: never accept a past date.
- Names: accept Hindi script too.

> **Tip:** Ask the question that qualifies the lead early. For an interior designer, "Approximate budget?" with ranges in ₹ saves the designer hours of calls with people who wanted a ₹20,000 job.`,
        },
        {
          title: "Assignment: design a bot flow for a local business",
          type: "ASSIGNMENT",
          durationMinutes: 60,
          content: `Design the full conversation for a real-feeling client before you build it.`,
          assignment: {
            brief: `## Your task
Pick a local business (clinic, salon, coaching centre, cloud kitchen or showroom) and design its WhatsApp bot.

## Steps
1. Write a one-paragraph use-case brief: goal (leads, support, booking or a mix), expected daily chat volume, and who handles handover.
2. Draw the full flow (Miro, Whimsical, draw.io or paper photo): greeting, menus, each branch, fallbacks and human handover.
3. Write every bot message exactly as the customer will see it, in English and Hindi for at least the greeting and main menu.
4. Write 2 template messages (one utility, one marketing) with variables and the opt-in wording you will use.

## Deliverable
A Google Doc or PDF link with the brief, flow diagram, messages and templates.`,
            rubric: [
              { criterion: "Flow covers every branch with clear outcomes and fallbacks", points: 35 },
              { criterion: "Messages are short, clear and bilingual where required", points: 25 },
              { criterion: "Human handover is designed sensibly", points: 20 },
              { criterion: "Templates follow category and opt-in rules", points: 20 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
    {
      title: "Build, Sell and Support",
      lessons: [
        {
          title: "Building the bot in a BSP dashboard",
          type: "VIDEO",
          durationMinutes: 12,
          content: `## Key points
- Build the main menu first, then one branch at a time, testing each on your own phone.
- Use keywords and fallback replies for typed messages.
- Save captured fields (name, course, slot) as contact attributes.
- Connect Google Sheets or a CRM through the BSP's integration or a webhook.
- Test with friends who have never seen the flow.

## Transcript
Ab dashboard mein chalte hain. I'm using a BSP's flow builder, but Interakt, AiSensy and Gupshup all have similar pieces: a trigger, message blocks, buttons, conditions and actions like "save attribute" or "call webhook".

I build the greeting and menu, test it on my phone, then add the booking branch. Every time a customer taps a button, I save it as an attribute so the team can see it in the inbox. Finally I connect a Google Sheet so every booking lands as a row. Then I hand my phone to my cousin and watch where she gets stuck. That five-minute test catches more problems than an hour of my own testing.`,
        },
        {
          title: "Catalogues, payments and order updates",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## Selling inside WhatsApp

For a D2C brand or a sweet shop taking festive orders, WhatsApp can handle the whole journey.

### Catalogue
- Upload products with name, price in ₹, image and short description, or sync from Shopify or Commerce Manager.
- Keep stock status updated; customers hate ordering something that is sold out.
- Group items into collections: "Diwali hampers", "Sugar-free", "Under ₹500".

### Cart and checkout
- Customers add items to a cart and send it as a message.
- The bot confirms items, asks for the address and pincode, and calculates delivery charges.
- Send a payment link: a UPI or Razorpay link, or WhatsApp's in-chat payments where the BSP supports them.

### Order updates (utility templates)
\`\`\`text
Hi {{1}}, your order #{{2}} from Mithai Ghar, Lucknow is confirmed. Total: ₹{{3}} (incl. GST). We will deliver on {{4}}.
\`\`\`

Then "out for delivery" and "delivered" messages, ideally triggered automatically from the order system.

## What to agree with the client

- Who confirms orders: bot only, or a human for orders above a value?
- Refund and cancellation messages, worded with the owner.
- GST invoice: generated by their billing software and sent as a PDF link.

> **Tip:** Add a "Reorder last order" button for repeat customers. For grocery, medicines and daily-needs businesses it is often the most used button in the whole bot.`,
        },
        {
          title: "Human handover and support routing",
          type: "ARTICLE",
          durationMinutes: 9,
          content: `## When the bot should step aside

The Catalance service brief asks every client whether they need a human handover. Almost all do. Hand over when:

- The customer taps "Talk to a person" or types words like "agent", "complaint", "refund".
- The bot fails to understand twice in a row.
- The topic is sensitive: medical questions, payment disputes, angry messages.
- A high-value lead appears (for example, a budget above ₹5 lakh for interiors).

## How handover works

1. The bot tells the customer: "Connecting you to our team. Usual reply time is 15 minutes, 10 am to 7 pm."
2. The chat is assigned to an agent or a team in the shared inbox.
3. The bot pauses for that chat until the agent closes it.
4. Outside working hours, the bot says when the team will reply and collects the issue details.

## Routing rules

| Topic | Team |
|---|---|
| New orders above ₹10,000 | Sales lead |
| Delivery issues | Operations |
| Refunds | Accounts |

## Measure support quality
- First response time
- Resolution time
- Chats resolved by bot vs human

> **Tip:** Write 10 saved replies for agents in both Hindi and English. Consistent, polite replies matter as much as the bot itself.`,
        },
        {
          title: "Quiz: building and support",
          type: "QUIZ",
          durationMinutes: 6,
          content: `Scenario questions on flows, payments and handover.`,
          quiz: {
            questions: [
              {
                prompt: "A customer types 'refund nahi mila, very angry' into a menu-based bot. What should happen?",
                options: ["Show the main menu again", "Hand over to a human in the accounts or support team", "Ignore the message", "Send a marketing offer"],
                correct: 1,
                explanation: "Payment disputes and angry messages are clear handover triggers.",
              },
              {
                prompt: "The bot books a salon slot that is already taken. What is the root fix?",
                options: ["Apologise more", "Connect the booking flow to the real calendar or slot sheet", "Remove booking", "Ask customers to call"],
                correct: 1,
                explanation: "Slots must come from a live source so the bot only offers what is free.",
              },
              {
                prompt: "Which is the best way to collect product choice in a booking flow?",
                options: ["An open text question", "Buttons or a list message", "Asking them to email", "A voice note"],
                correct: 1,
                explanation: "Buttons and lists reduce typing errors and keep the flow on track.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Launch and Improve",
      lessons: [
        {
          title: "Analytics: reading what the bot tells you",
          type: "ARTICLE",
          durationMinutes: 9,
          content: `## Numbers that matter

After launch, review these every week with the client:

- **Conversations started** and where they came from (QR code, ads, website button)
- **Drop-off points:** which step people abandon most
- **Completion rate:** leads captured or bookings made, divided by conversations
- **Handover rate** and agent response time
- **Template performance:** delivered, read, replied, blocked

## Example weekly report for a clinic

| Metric | This week | Last week |
|---|---|---|
| Conversations | 412 | 365 |
| Bookings | 96 | 71 |
| Drop-off at "choose date" | 28% | 41% |
| Handover to reception | 54 | 60 |

The "choose date" drop-off fell after we replaced a typed date with "Today / Tomorrow / Pick a date" buttons.

## Improve one thing at a time

1. Find the biggest drop-off.
2. Change one message or step.
3. Compare the next week.

> **Tip:** Watch the block rate on marketing templates. If it rises, send fewer broadcasts and segment better. Protecting the number's quality rating protects the whole business.`,
        },
        {
          title: "Assignment: build and launch a working bot",
          type: "ASSIGNMENT",
          durationMinutes: 90,
          content: `Build the bot you designed, test it with real people and write the launch checklist.`,
          assignment: {
            brief: `## Your task
Build a working WhatsApp bot (on a BSP free trial or sandbox) from your flow design.

## Steps
1. Build the greeting, main menu and at least two complete branches (for example lead capture and booking).
2. Save captured data to Google Sheets or a CRM.
3. Add fallback replies and human handover.
4. Test with at least 3 people and note where they got stuck; fix one issue.
5. Write a launch checklist: verification, templates, opt-in, working hours message, handover owners, weekly metrics.

## Deliverable
A Google Doc link with screen recordings or screenshots of the bot, the sheet with captured data, test notes and the checklist.`,
            rubric: [
              { criterion: "Bot works end to end on at least two branches", points: 35 },
              { criterion: "Data is captured correctly in a sheet or CRM", points: 20 },
              { criterion: "Fallbacks and handover behave correctly", points: 25 },
              { criterion: "Testing notes and launch checklist are thorough", points: 20 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
  ],
  finalAssessment: {
    brief: `**Client:** CarePlus Diagnostics, a pathology lab with three collection centres in Indore, gets 150+ WhatsApp messages a day asking for test prices, home sample collection slots and report status.

**Your task**
- Write a use-case brief and draw the full conversation flow in English and Hindi.
- Build a working bot (BSP trial or sandbox) with a menu, test price lookup, home-collection booking with real slots and report-status handover.
- Write two templates (a utility reminder and a marketing health-package message) with opt-in wording.
- Set up human handover rules and working-hours replies.
- Propose a weekly analytics report with the metrics you will track.

**Deliver:** A Google Drive link with the flow diagram, screen recordings of the bot, captured data sheet, templates and a short launch plan.`,
    allowedFormats: ["link", "text", "file"],
    criteria: [
      { id: "flow", label: "Bot works and meets the brief", weight: 35, critical: true, guide: "Menu, price lookup, booking and handover all work; every branch ends in a clear outcome." },
      { id: "ux", label: "Conversation quality", weight: 20, critical: false, guide: "Short, clear, bilingual messages with buttons and sensible fallbacks." },
      { id: "compliance", label: "Templates and opt-in", weight: 25, critical: true, guide: "Templates are correctly categorised, honest, and only sent to opted-in customers; STOP is honoured." },
      { id: "analytics", label: "Measurement plan", weight: 20, critical: false, guide: "Tracks conversations, completion, drop-offs and handover times with a clear weekly format." },
    ],
  },
};
