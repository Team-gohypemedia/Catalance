/** Customer Support: Run Chat, Email and Voice Support Like a Pro — Learn & Earn course for the Catalance "Customer Support" service (customer_support). */
export default {
  serviceKey: "customer_support",
  slug: "customer-support-operations",
  title: "Customer Support: Run Chat, Email and Voice Support Like a Pro",
  subtitle: "Helpdesks, macros, SLAs and calm replies in English and Hindi for growing Indian brands",
  description:
    "Brands hire support teams to answer chats, emails and calls quickly and kindly. In this course you learn to set up a helpdesk like Freshdesk or Zoho Desk, write a tone guide and reply macros, meet response-time targets, escalate the right way and turn angry customers around. You will also learn the numbers clients track, like first response time and CSAT.",
  level: "BEGINNER",
  languages: ["en", "hi"],
  cover: { from: "#0D9488", to: "#22C55E", pattern: "waves" },
  mentorId: "m_5",
  durationDays: 15,
  outcome: "Set up a support desk with macros and SLAs, and handle tickets across chat, email and voice.",
  whoFor: "Anyone with clear written English or Hindi who wants remote customer support work.",
  skills: ["Helpdesk Setup", "Ticket Handling", "Reply Macros", "Tone of Voice", "SLAs", "Escalation", "De-escalation", "CSAT & FRT"],
  whatYouBuild: [
    "A support tone guide for a D2C brand",
    "A set of 10 bilingual reply macros",
    "A configured helpdesk with SLAs, categories and automations",
    "An escalation matrix for a client team",
    "A weekly support report with FRT, resolution time and CSAT",
  ],
  requirements: [
    "Clear written English; Hindi is a plus",
    "A laptop or desktop with a stable internet connection",
    "Patience and willingness to practise real conversations",
  ],
  modules: [
    {
      title: "How Support Works",
      lessons: [
        {
          title: "What brands expect from a support team",
          type: "VIDEO",
          durationMinutes: 7,
          isPreview: true,
          content: `## Key points
- Support is part of the product: a good reply can save an order and a customer.
- Channels: chat (website, WhatsApp), email, voice and social DMs; many brands need all of them.
- Brands care about speed, accuracy, tone and not losing tickets.
- Support hours vary: business hours, extended hours or 24/7.
- You will learn to run support for a client, not just answer messages.

## Transcript
Hi, I'm Debjani Roy. Most people know me as a copywriter, but some of my best-paying long-term work has been setting up and running support for D2C brands. Because support is writing, just under pressure.

Think about the last time you ordered something and it was late. A quick, honest reply calmed you down. A copy-paste reply that ignored your question made you angry. That difference is the job.

In this course we'll work with an example brand, Kesar Skincare from Jaipur. They sell on their website and Instagram, get 80 queries a day, and want replies within an hour. By the end, you'll be able to set up and run that desk.`,
        },
        {
          title: "Channels, tickets and the life of a query",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## Everything becomes a ticket

A helpdesk turns every chat, email, call and DM into a **ticket** with a status, an owner and a history. Nothing gets lost in someone's personal inbox.

## The life of a ticket
1. **New:** customer writes "Where is my order #KS1042?"
2. **Open:** an agent picks it up and replies
3. **Pending:** waiting for the customer or the courier
4. **Resolved:** answer given, problem fixed
5. **Closed:** automatically after a few days with no reply

## Channels and their rhythm
| Channel | Customer expects | Notes |
|---|---|---|
| WhatsApp / chat | Reply in minutes | Short messages, quick back-and-forth |
| Email | Reply within a few hours | Complete answers, proper formatting |
| Voice | Answer within a few rings | Notes logged after the call |
| Instagram DMs | Same day | Public comments may need moving to DMs |

## Categories (tags)
Tag every ticket so the brand learns what's going wrong:
- Order status / delay
- Return or exchange
- Refund
- Product question (ingredients, usage)
- Payment issue (UPI debited, order not created)
- Complaint

## Common Indian e-commerce queries
- COD vs prepaid, and COD refunds to a bank account
- UPI amount debited but order not placed
- Pincode not serviceable
- Delivery delays during festive sales

> **Tip:** Read the last 50 real queries before you write a single macro. The patterns tell you exactly what to prepare.

## Multichannel setup
Connect email, website chat and WhatsApp into one helpdesk so one agent sees the full history, even if the customer emailed yesterday and chats today.`,
        },
        {
          title: "Check: support basics",
          type: "QUIZ",
          durationMinutes: 5,
          content: "Spot good support practice.",
          quiz: {
            questions: [
              {
                prompt: "A customer emailed yesterday and now writes on WhatsApp about the same order. What does a good setup let you do?",
                options: ["Start from scratch", "See both conversations in one ticket history", "Ask them to email again", "Ignore the WhatsApp message"],
                correct: 1,
                explanation: "A multichannel helpdesk keeps the full history so the customer never repeats themselves.",
              },
              {
                prompt: "You're waiting for the courier to confirm a delivery. Which status fits?",
                options: ["New", "Pending", "Closed", "Spam"],
                correct: 1,
                explanation: "Pending means the ticket is waiting on someone else and shouldn't count against your response time.",
              },
              {
                prompt: "Why tag every ticket with a category?",
                options: ["It looks neat", "So the brand sees which problems are most common and fixes them", "Tags are required by law", "To slow agents down"],
                correct: 1,
                explanation: "Category data shows the root causes, like a courier partner causing most delays.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Writing Replies That Calm and Solve",
      lessons: [
        {
          title: "A tone guide for English and Hindi support",
          type: "ARTICLE",
          durationMinutes: 11,
          content: `## Tone is a brand decision

A tone guide makes ten agents sound like one brand. Keep it to one page.

## Kesar Skincare tone guide (example)
- **Warm, not overfamiliar:** "Hi Ritu," not "Dear Valued Customer" and not "Hey babe"
- **Clear:** short sentences, one idea each
- **Owning:** "I'll check this for you" instead of "It is being checked"
- **Honest:** never promise a date you can't control

## Structure of a good reply
1. Greet by name
2. Acknowledge the problem in their words
3. Give the answer or the next step, with a time
4. Close with what happens next

\`\`\`text
Hi Ritu, I'm sorry your order #KS1042 hasn't arrived yet. I checked with our courier:
it's at the Jaipur hub and is scheduled for delivery tomorrow by 7 pm. I'll message you
here once it's out for delivery. – Aman, Kesar Skincare
\`\`\`

## Hindi and Hinglish
Reply in the language the customer uses. Keep it simple and respectful:
\`\`\`text
Namaste Sunita ji, aapka order #KS1042 kal shaam 7 baje tak deliver ho jayega.
Out for delivery hote hi hum aapko yahin message karenge. – Aman, Kesar Skincare
\`\`\`
Use "aap", not "tum". Avoid heavy Sanskritised Hindi that customers don't use.

## Words to avoid
- "As per policy" (sounds like a wall)
- "Kindly do the needful"
- "Unfortunately there is nothing we can do"

> **Tip:** Read your reply aloud. If it sounds like a government notice, rewrite it.

## Signing off
Sign with a first name. Customers are kinder to a person than to "Team Support".`,
        },
        {
          title: "Macros: fast replies that don't sound copy-pasted",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## What macros are

A **macro** (canned response) is a saved reply with placeholders, plus actions like setting a tag or status. They make agents fast and consistent.

## A good macro
\`\`\`text
Name: Order delayed – courier confirmed date
Tags: order-delay | Status: Pending
Hi {{ticket.requester.first_name}}, I'm sorry for the wait on order {{order_id}}.
I checked with {{courier}}: it's now expected by {{date}}. I'll update you as soon
as it's out for delivery.
\`\`\`

## Rules for macros
- Always edit the first line to respond to what the customer actually said
- Keep placeholders obvious so nobody sends "{{date}}" to a customer
- One macro per situation, not one giant reply for everything
- Review macros monthly; policies and couriers change

## Starter set for a D2C brand
1. Order status (in transit)
2. Order delayed
3. Return request accepted
4. Return outside window (with an alternative)
5. Refund processed (prepaid: 5–7 working days to source)
6. COD refund (asking for bank details securely)
7. UPI debited but no order
8. Pincode not serviceable
9. Product usage question
10. Escalated to specialist team

Write each in English and Hindi.

> **Tip:** Never ask for card numbers, CVV or UPI PINs. For refunds, use the payment gateway's refund or a secure form. Say this clearly to customers, because fraudsters copy brand names.

## Measuring macro quality
Check CSAT by macro. If customers rate a macro badly, rewrite it.`,
        },
        {
          title: "De-escalating angry customers",
          type: "VIDEO",
          durationMinutes: 9,
          content: `## Key points
- Anger usually means the customer feels ignored; acknowledge first, solve second.
- Use the customer's words to show you read their message.
- Offer a clear next step and a time, then keep the promise.
- Move public complaints on Instagram to DMs politely, after a public acknowledgement.
- Know when to escalate: threats, legal mentions, safety issues, repeated failures.

## Transcript
Let me read you a real-style message: "This is the third time I'm writing. Worst brand ever. I want my money back today." Our instinct is to defend. Don't.

Start with: "Ritu, I'm really sorry you've had to write three times. That shouldn't happen." Then the fix: "I've raised your refund of ₹1,249 now. You'll get a confirmation SMS within an hour, and the money in 5 to 7 working days." Specific, owned, with a time.

On voice calls, slow down and lower your voice slightly. Let them finish. Gusse mein insaan pehle sunna chahta hai, phir solution. And if they mention consumer court or social media threats, stay calm and escalate according to the client's matrix.`,
        },
        {
          title: "Write a tone guide and macros",
          type: "ASSIGNMENT",
          durationMinutes: 60,
          content: "Create the writing foundation for a client's support desk.",
          assignment: {
            brief: `## Your task
Create the support writing kit for Kesar Skincare (or a brand you know).

## Steps
1. Write a one-page tone guide with do's, don'ts and two example replies.
2. Write 10 macros from the starter set, in English and Hindi.
3. Rewrite this angry message reply: "Third time writing. Worst brand. Refund today." Show your reply and explain your choices in 3 lines.

## Deliverable
A Google Doc link with the tone guide, macros and de-escalation reply.`,
            rubric: [
              { criterion: "Tone guide is clear and usable by a new agent", points: 25 },
              { criterion: "Macros are accurate, specific and safe", points: 35 },
              { criterion: "Hindi versions are natural and respectful", points: 20 },
              { criterion: "De-escalation reply acknowledges and resolves", points: 20 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
    {
      title: "Running the Helpdesk",
      lessons: [
        {
          title: "Setting up Freshdesk or Zoho Desk",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## The setup checklist

Both Freshdesk and Zoho Desk have free plans for small teams. The setup steps are similar.

### 1. Channels
- Support email forwarded to the helpdesk (support@brand.in)
- Website chat widget
- WhatsApp Business (through the helpdesk's integration or a BSP)
- Optional: phone (cloud telephony like Exotel or the helpdesk's own)

### 2. Ticket fields
- Category (dropdown), Order ID, Channel, Language

### 3. Groups and agents
- Groups: Orders, Returns & Refunds, Escalations
- Agents added with the right roles; client team members added as collaborators for escalations

### 4. SLAs
| Priority | First response | Resolution |
|---|---|---|
| Urgent (payment debited, safety) | 30 min | 4 hours |
| High (delayed order) | 1 hour | 24 hours |
| Normal | 4 hours | 48 hours |
Set business hours and holidays (Diwali, Holi) so SLA timers are fair.

### 5. Automations
- Auto-assign by category to the right group
- Auto-tag "payment" when message contains "debited" or "UPI"
- Reminder to the agent when an SLA is close to breach
- Auto-close resolved tickets after 3 days, with a CSAT survey

> **Tip:** Send yourself test messages from every channel before go-live and check they all land in the right group with the right tags.

### 6. Knowledge base
Publish 10–15 FAQ articles (shipping times, returns, COD) and link them in replies. Good FAQs reduce tickets.`,
        },
        {
          title: "Escalation: to the client team or fully managed",
          type: "ARTICLE",
          durationMinutes: 9,
          content: `## Two models

Catalance clients choose one of two escalation models:
1. **Forwarded to the client's internal team:** you handle first-line queries; complex cases (refund approvals, product defects, legal) go to named people at the brand.
2. **Fully managed:** your team owns cases end to end, with clear authority limits agreed in advance.

## The escalation matrix
| Situation | Who | Within |
|---|---|---|
| Refund above ₹5,000 | Brand operations manager | 4 hours |
| Product reaction / safety | Brand founder + quality | 1 hour |
| Legal notice / consumer court mention | Founder | Same day |
| Courier lost parcel | Logistics executive | 24 hours |
| Social media escalation (viral) | Marketing head | 1 hour |

## How to escalate well
- Summarise in three lines: customer, problem, what's been done
- Attach order details and conversation
- Tell the customer honestly: "I've passed this to our specialist team; you'll hear from us by 6 pm today."
- Keep ownership: follow up until it's closed

## Authority limits for fully managed support
Write down what agents can do without approval: for example, refunds up to ₹2,000, free reshipping once, a 10% coupon for delays.

> **Tip:** Get the escalation matrix signed off on day one. Most support disputes between freelancers and clients come from "you should have asked me first" or "why didn't you just fix it".`,
        },
        {
          title: "Check: SLAs and escalation",
          type: "QUIZ",
          durationMinutes: 6,
          content: "Handle real desk situations.",
          quiz: {
            questions: [
              {
                prompt: "A customer says ₹1,499 was debited via UPI but no order was created. What priority fits?",
                options: ["Low", "Normal", "Urgent", "Ignore until they write again"],
                correct: 2,
                explanation: "Money taken without an order is urgent: it hurts trust fast and needs a quick check with the payment gateway.",
              },
              {
                prompt: "A customer reports a skin reaction after using a product. What do you do?",
                options: ["Send the usage macro", "Escalate immediately per the matrix and reply with care", "Offer a 10% coupon", "Close the ticket"],
                correct: 1,
                explanation: "Safety issues go straight to the named people in the escalation matrix.",
              },
              {
                prompt: "Why set business hours and holidays in the SLA settings?",
                options: ["To make reports look worse", "So SLA timers only count the hours the team is supposed to work", "It's required by WhatsApp", "To stop customers writing"],
                correct: 1,
                explanation: "Without business hours, overnight tickets look like SLA breaches even when the agreed hours were met.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Measure and Report",
      lessons: [
        {
          title: "The metrics clients track: FRT, resolution time and CSAT",
          type: "VIDEO",
          durationMinutes: 8,
          content: `## Key points
- First response time (FRT): time until the customer gets a real first reply.
- Resolution time: time until the problem is actually solved.
- CSAT: share of customers rating the support as good, from a short survey.
- Ticket volume by category shows what the brand should fix.
- A weekly one-page report keeps the client confident and the contract running.

## Transcript
Clients don't see your work unless you show them. Every Monday, I send a one-page report: tickets received, median first response time, median resolution time, CSAT, and the top three categories.

Then one insight. For example: "38% of tickets were delivery delays, mostly from one courier in the Northeast. Suggest switching courier for those pincodes." Ab aap sirf support agent nahi ho, aap business ko improve kar rahe ho.

Keep it honest. If FRT got worse during the sale, say so and explain the plan. Clients forgive bad weeks; they don't forgive hidden ones.`,
        },
        {
          title: "Check: support metrics",
          type: "QUIZ",
          durationMinutes: 5,
          content: "Read the numbers like a support lead.",
          quiz: {
            questions: [
              {
                prompt: "An agent sends an auto-acknowledgement in 1 minute and a real answer after 5 hours. What is the true first response time?",
                options: ["1 minute", "About 5 hours", "Zero", "It can't be measured"],
                correct: 1,
                explanation: "FRT should measure the first real human reply, not an automatic acknowledgement.",
              },
              {
                prompt: "40% of tickets this week were 'pincode not serviceable'. What's the useful insight for the client?",
                options: ["Agents are slow", "Show serviceability on the product page before checkout", "Customers are wrong", "Close those tickets faster"],
                correct: 1,
                explanation: "Category data points to a fix in the product or website that removes the tickets entirely.",
              },
              {
                prompt: "FRT got worse during a big sale. What do you put in the weekly report?",
                options: ["Hide it", "State it honestly with the reason and the plan", "Change the numbers", "Skip the report that week"],
                correct: 1,
                explanation: "Honest reporting keeps trust; clients forgive bad weeks, not hidden ones.",
              },
            ],
          },
        },
        {
          title: "Run a support desk for a week",
          type: "ASSIGNMENT",
          durationMinutes: 90,
          content: "Set up a helpdesk and report on simulated tickets.",
          assignment: {
            brief: `## Your task
Set up a free Freshdesk or Zoho Desk account for a practice brand and run it on 20 simulated tickets.

## Steps
1. Connect at least email and chat. Add categories, groups and three SLA priorities.
2. Add your macros and two automations.
3. Create 20 realistic tickets (ask friends to send them, or send them yourself) and resolve them.
4. Write a weekly report: volume, FRT, resolution time, CSAT (simulate ratings), top categories and one insight.

## Deliverable
A Google Doc with setup screenshots, three example ticket threads and the weekly report.`,
            rubric: [
              { criterion: "Helpdesk configured with SLAs and automations", points: 30 },
              { criterion: "Replies follow the tone guide and solve the problem", points: 30 },
              { criterion: "Report has correct metrics and a useful insight", points: 25 },
              { criterion: "Clear screenshots and documentation", points: 15 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
  ],
  finalAssessment: {
    brief: `**Client:** GharKaKhana, a Bengaluru D2C brand selling ready-to-cook mixes, gets 120 queries a day on WhatsApp, email and calls, and wants first replies within one hour in English and Hindi.

**Your task**
- Write a one-page tone guide and 10 bilingual macros.
- Set up a helpdesk with categories, groups, SLAs and two automations.
- Write an escalation matrix with authority limits.
- Answer the five sample tickets provided in the brief (delay, UPI debited, angry repeat complaint, return outside window, product allergy).
- Prepare a weekly report template with FRT, resolution time and CSAT.

**Deliver:** a Google Doc link with the guide, macros, setup screenshots, matrix, ticket replies and report template.`,
    allowedFormats: ["link", "text", "file"],
    criteria: [
      { id: "replies", label: "Reply quality", weight: 30, critical: true, guide: "Replies acknowledge, solve and set a clear next step, in the brand's tone, in English and Hindi." },
      { id: "safety", label: "Safe and honest handling", weight: 20, critical: true, guide: "No false promises; safety and payment cases escalated correctly; never asks for card details or PINs." },
      { id: "setup", label: "Helpdesk setup", weight: 25, critical: false, guide: "Channels, categories, SLAs and automations are configured and sensible." },
      { id: "process", label: "Escalation and authority", weight: 15, critical: false, guide: "Matrix names who, when and limits clearly." },
      { id: "reporting", label: "Reporting", weight: 10, critical: false, guide: "Report template tracks FRT, resolution time, CSAT and categories." },
    ],
  },
};
