/** Lead Generation: Fill a Sales Pipeline with Qualified Leads — Learn & Earn course for the Catalance "Lead Generation" service (lead_generation). */
export default {
  serviceKey: "lead_generation",
  slug: "lead-generation-campaigns",
  title: "Lead Generation: Fill a Sales Pipeline with Qualified Leads",
  subtitle: "Phone, form and WhatsApp leads for B2C, and researched prospect lists for B2B, with honest quality reporting",
  description:
    "Learn to generate leads the way businesses actually measure them: not the number of form fills, but how many turn into real conversations and sales. You will build a landing page and lead form, plan Meta lead ads and WhatsApp campaigns, research B2B prospects on LinkedIn, qualify leads with BANT and keep a clean CRM. You finish with a lead generation plan and a quality report you can show a client.",
  level: "BEGINNER",
  languages: ["en", "hi"],
  cover: { from: "#0F766E", to: "#65A30D", pattern: "dots" },
  mentorId: "m_3",
  durationDays: 18,
  outcome: "Plan a lead campaign and deliver a qualified, consent-safe lead list with a quality report.",
  whoFor: "Beginners who like research and numbers and want to help businesses find customers.",
  skills: ["Lead Funnels", "Landing Pages", "Meta Lead Ads", "WhatsApp Leads", "B2B Prospect Research", "Lead Qualification (BANT)", "CRM Hygiene", "Cost per Lead"],
  whatYouBuild: [
    "A lead funnel map for a B2C service business",
    "A landing page and lead form copy with qualifying questions",
    "A researched list of 50 B2B prospects with sources",
    "A BANT qualification script and lead scoring sheet",
    "A monthly lead quality report with cost per qualified lead",
  ],
  requirements: [
    "A laptop with Google Sheets",
    "A LinkedIn account",
    "No sales or marketing experience needed",
  ],
  modules: [
    {
      title: "Leads, Funnels and What Clients Really Want",
      lessons: [
        {
          title: "A lead is not a sale: how businesses judge lead generation",
          type: "VIDEO",
          durationMinutes: 8,
          isPreview: true,
          content: `## Key points
- A lead is a person or company who has shown interest and shared a way to contact them.
- Clients care about qualified leads and sales, not raw volume.
- Three common lead types: phone calls, form submissions and WhatsApp or chat leads.
- B2C leads usually come from ads and landing pages; B2B leads also come from research and outreach.
- Your report should show cost per lead and cost per qualified lead.

## Transcript
Hi, I'm Sana Qureshi. I've generated leads for coaching institutes, interior designers, solar installers and SaaS companies. And the most common client complaint I hear about the previous freelancer is: "They gave me 500 leads and nobody picked up the phone."

So in this course, a lead is never the finish line. A lead is a person who asked for something and gave us a number or email. A qualified lead is someone who actually has the need, the budget and the timing. Clients pay for the second kind.

We'll cover both worlds. B2C: a Gurugram interior designer wanting WhatsApp enquiries from new flat owners. B2B: a Chennai logistics firm wanting meetings with D2C brands. Different tools, same discipline. Chaliye.`,
        },
        {
          title: "Mapping a lead funnel: from ad to conversation",
          type: "ARTICLE",
          durationMinutes: 11,
          content: `## The four steps

Every lead funnel has four steps, and leads leak at each one:

1. **Attract:** ads, search, social posts, outreach
2. **Capture:** landing page, instant form, WhatsApp click, call button
3. **Qualify:** questions in the form, a first call or chat
4. **Hand over:** the sales team or owner follows up, ideally within 5 minutes

## Example: SunRoof Solar, Jaipur

Goal: rooftop solar enquiries from independent house owners.

| Step | What we use | What we measure |
|---|---|---|
| Attract | Meta ads to homeowners 30-60 in Jaipur, Google Search "rooftop solar Jaipur subsidy" | CTR, CPC |
| Capture | Landing page with subsidy calculator and a 4-field form | Conversion rate, cost per lead |
| Qualify | Form asks: own house? monthly bill? roof type? | % qualified |
| Hand over | Lead goes to Google Sheet + WhatsApp alert to sales | Response time, site visits booked |

## Choosing the lead type

- **Phone calls:** high intent, best for urgent services (AC repair, ambulance, locksmith). Needs someone to answer.
- **Form submissions:** good for considered decisions (solar, interiors, education). Easy to add qualifying questions.
- **WhatsApp leads:** very natural for Indian customers; fast replies win. Use click-to-WhatsApp ads or a WhatsApp button with a pre-filled message.

## Find the leak

Ask the client for last month's numbers at each step. If 300 leads became only 6 site visits, look at follow-up speed before you buy more leads.

> **Tip:** Agree in writing what counts as a "qualified lead" before you start, for example "owns an independent house in Jaipur with a monthly bill above ₹2,500". Most lead generation disputes come from never defining this.

## Speed matters

Studies across industries consistently show leads go cold fast. Recommend an auto-reply on WhatsApp and a call-back within minutes during business hours.`,
        },
        {
          title: "Quiz: funnels and lead types",
          type: "QUIZ",
          durationMinutes: 6,
          content: "Apply the funnel to real client situations.",
          quiz: {
            questions: [
              {
                prompt: "A coaching centre gets 400 leads a month but only 8 attend a demo class. What do you check first?",
                options: ["Buy more leads", "How fast and how well the team follows up, and whether leads are qualified", "Change the logo", "Increase the ad budget"],
                correct: 1,
                explanation: "Volume exists; the leak is after capture. Look at qualification and follow-up.",
              },
              {
                prompt: "Which lead type suits an emergency plumbing service best?",
                options: ["Long form submissions", "Phone call leads", "Email newsletters", "LinkedIn InMail"],
                correct: 1,
                explanation: "Urgent needs mean people want to call immediately.",
              },
              {
                prompt: "What should you agree with the client before starting?",
                options: ["Your favourite colour", "A written definition of a qualified lead", "The number of Instagram followers", "Nothing"],
                correct: 1,
                explanation: "A shared definition prevents disputes and focuses targeting.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Capturing B2C Leads: Pages, Forms and WhatsApp",
      lessons: [
        {
          title: "Landing pages and forms that collect good leads",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## One page, one offer

A lead landing page has a single job: get a qualified person to share their details. Remove menus and distractions.

**Structure that works:**
1. Headline that names the outcome: "Cut your electricity bill by up to 80% with rooftop solar"
2. Sub-headline with the key detail: "PM Surya Ghar subsidy support, installation in 21 days, Jaipur only"
3. Proof: number of installations, 3 short reviews, photos of real roofs
4. The form, visible without scrolling on mobile
5. FAQ: price range, process, warranty
6. A WhatsApp button as an alternative

## Form fields: fewer, but smarter

Each extra field reduces submissions but can raise quality. Use 3-5 fields:
- Name
- Mobile number (with OTP verification if fake leads are a problem)
- One or two qualifying questions: "Do you own the house?" "Monthly electricity bill?" (ranges)
- City or pin code

## Consent and the DPDP Act

Under India's Digital Personal Data Protection Act, tell people why you collect data and get clear consent. Add a line under the form: "We will call or WhatsApp you about your solar enquiry. We do not share your details." Link the privacy policy. Do not pre-tick marketing consent boxes.

## Meta instant forms vs landing pages

| | Instant form | Landing page |
|---|---|---|
| Volume | Higher | Lower |
| Quality | Often lower | Often higher |
| Fix for quality | Use "Higher intent" form type with a review screen, add a qualifying question | Strong page content filters people |

> **Tip:** Add one qualifying question with a "wrong" answer, for example "I rent my home". Do not hide those leads; tag them as unqualified. You will see exactly how much budget goes to poor-fit people and can adjust targeting.

## Route every lead instantly

Connect forms to a Google Sheet or CRM and send a WhatsApp or email alert to the salesperson. A lead sitting unseen in Meta's Leads Center for two days is wasted spend.`,
        },
        {
          title: "Meta lead ads and click-to-WhatsApp campaigns",
          type: "VIDEO",
          durationMinutes: 10,
          content: `## Key points
- Use the Leads objective with instant forms, website forms or WhatsApp as the conversion location.
- Click-to-WhatsApp ads start a chat with a pre-filled message; set up quick replies and a greeting.
- Target by location radius and age first; let creative do the filtering.
- Measure cost per lead and cost per qualified lead separately.
- Test one variable at a time: offer, creative angle or form type.

## Transcript
For most local service businesses in India I start with Meta lead ads or click-to-WhatsApp. Log, especially in smaller cities, are much happier sending a WhatsApp message than filling a long form.

Setup is simple: Leads objective, choose WhatsApp as the destination, connect the business number, write a pre-filled message like "Hi, I want a rooftop solar quote for my house in Jaipur." In WhatsApp Business, set a greeting and quick replies so nobody waits.

Then the creative does the qualifying. A video of a real installation with the subsidy amount on screen attracts homeowners. A generic "Go green" image attracts everyone. And every week, we ask the sales team: how many of these chats became site visits?`,
        },
        {
          title: "Assignment: B2C lead funnel and landing page",
          type: "ASSIGNMENT",
          durationMinutes: 70,
          content: "Design the capture side of a lead campaign for a local service business.",
          assignment: {
            brief: `## Your task
Choose a local service business (interiors, solar, coaching, clinic, home services) and design its lead capture.

## Steps
1. **Funnel map:** attract, capture, qualify, hand over, with what you will measure at each step.
2. **Qualified lead definition:** one sentence agreed with the "client".
3. **Landing page copy:** headline, sub-headline, proof, FAQ and form with 3-5 fields and a consent line.
4. **Ad plan:** one Meta lead ad or click-to-WhatsApp ad with two creative angles and the pre-filled message.
5. **Routing:** how leads reach the salesperson within minutes.

## Deliverable
One Google Doc shared via link. Submit the link.`,
            rubric: [
              { criterion: "Funnel map is complete with sensible metrics", points: 20 },
              { criterion: "Clear qualified lead definition used in form questions", points: 25 },
              { criterion: "Landing page copy is specific, persuasive and includes consent", points: 30 },
              { criterion: "Ad plan and lead routing are practical", points: 25 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
    {
      title: "B2B Prospect Research",
      lessons: [
        {
          title: "Ideal customer profile and finding the right companies",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Start with the ICP

An **ideal customer profile (ICP)** describes the companies most likely to buy and succeed. For **ShipFast Logistics, Chennai**, which offers warehousing to D2C brands:
- Industry: D2C fashion, beauty, home
- Size: 10-200 employees, ₹5-100 crore revenue
- Location: South India or shipping heavily to the South
- Signal: hiring for operations, launching on quick commerce, recent funding

## Where to find companies

- **LinkedIn search and Sales Navigator:** filter by industry, headcount, location
- **Apollo, Lusha and similar tools:** company and contact data (check accuracy; free plans have limits)
- **Marketplaces:** brands selling on Nykaa, Myntra or Amazon in a category
- **News and funding:** Inc42, YourStory, Entrackr for funding announcements
- **Company websites and GST portal search:** confirm the company is real and active

## Finding the right person

Pick 1-3 roles per company: for ShipFast, Head of Operations, Supply Chain Manager, Founder (for small brands). Record:

| Company | Website | Size | Contact | Role | LinkedIn URL | Email (verified?) | Source | Signal |
|---|---|---|---|---|---|---|---|---|

## Data quality rules

- Verify emails with a checker; never guess and send.
- Record the source and date for every contact.
- Remove duplicates and people who left the company.
- Mark confidence: High (verified), Medium, Low.

> **Tip:** A list of 50 well-researched prospects with a reason to contact each one ("raised seed round in March, hiring warehouse manager") beats 2,000 scraped rows. Clients notice the difference in reply rates within a week.

## Stay legal and respectful

Use business contact details for business purposes, honour opt-outs immediately, and do not scrape personal phone numbers. Bulk cold WhatsApp messaging violates WhatsApp's policies and can get numbers banned.`,
        },
        {
          title: "Quiz: B2B research",
          type: "QUIZ",
          durationMinutes: 6,
          content: "Check your judgement on prospect research quality.",
          quiz: {
            questions: [
              {
                prompt: "Which prospect entry is most useful to a sales team?",
                options: [
                  "Company name only",
                  "Company, decision maker's role, verified email, LinkedIn URL and a recent signal",
                  "A personal mobile number found on a forum",
                  "A generic info@ email with no notes",
                ],
                correct: 1,
                explanation: "Complete, verified data plus a reason to reach out drives replies.",
              },
              {
                prompt: "A tool shows an email address you cannot verify. What do you do?",
                options: ["Send anyway", "Mark it low confidence or leave it out", "Guess a different format", "Add it as verified"],
                correct: 1,
                explanation: "Unverified emails bounce and hurt the sender's domain reputation.",
              },
              {
                prompt: "Which is a strong buying signal for a warehousing service?",
                options: ["The brand posted a festival greeting", "The brand just raised funding and is hiring an operations manager", "The founder likes cricket", "The website uses blue"],
                correct: 1,
                explanation: "Growth and operations hiring show a near-term need for fulfilment help.",
              },
            ],
          },
        },
        {
          title: "Outreach messages that get replies",
          type: "ARTICLE",
          durationMinutes: 9,
          content: `## Research is only half the job

Some clients ask you to also run first-touch outreach on LinkedIn or email. A good message is short, specific and about the prospect, not about you.

## A simple structure

1. **Personal line:** why you are writing to them specifically (the signal you found)
2. **Relevance:** the problem you think they have
3. **Proof:** one line of credibility
4. **Small ask:** a 15-minute call or a yes/no question

**Example (LinkedIn, ShipFast Logistics):**
> Hi Priya, congratulations on the Blinkit launch for Glow Botanics. Quick-commerce usually means smaller, more frequent dispatches from South India. We run 3 warehouses near Chennai and Bengaluru for D2C beauty brands like yours. Would a 15-minute call next week to compare dispatch costs be useful?

## Rules that protect the client's reputation

- Send from the client's real profile or domain, with their approval of the template
- Keep volumes modest and warm up new email domains; mass sending lands in spam
- Include an easy opt-out in emails and honour it immediately
- No bulk cold WhatsApp messages: it breaks WhatsApp's policies
- Follow up at most twice, a few days apart

## Track replies

Log every message in the CRM with date, channel, reply status and next step. Reply rate by message version tells you which personal lines and offers work.

> **Tip:** Write three versions of the first line for different signals (funding, hiring, new product launch). Personalisation tied to a real signal is what lifts reply rates, not clever wording.`,
        },
      ],
    },
    {
      title: "Qualification, CRM and Reporting",
      lessons: [
        {
          title: "Qualifying with BANT and scoring leads",
          type: "VIDEO",
          durationMinutes: 9,
          content: `## Key points
- BANT: Budget, Authority, Need, Timeline.
- Ask qualifying questions naturally in forms, chats and first calls.
- Score leads hot, warm or cold so sales calls the best ones first.
- Log every outcome in the CRM: contacted, qualified, meeting, won, lost with reason.
- Lost reasons are feedback for targeting and messaging.

## Transcript
BANT is old, but it still works. Budget: can they afford it? Authority: are they the decision maker? Need: do they actually have the problem? Timeline: are they buying soon? For the solar client: owns the house, bill above ₹2,500, wants installation in the next three months. That's a hot lead.

I build a simple scoring sheet. Each yes is a point. Three or four points: hot, call within an hour. Two: warm, nurture on WhatsApp. One or zero: cold.

Aur please, every lead ka outcome CRM mein likho. "Not interested, price too high" fifty times tells me my targeting is pulling the wrong income group. That's how we improve next month.`,
        },
        {
          title: "CRM hygiene and the monthly lead quality report",
          type: "ARTICLE",
          durationMinutes: 11,
          content: `## Clean CRM, clear decisions

Whether the client uses Zoho CRM, HubSpot free, LeadSquared or a Google Sheet, the rules are the same:
- One row per lead; merge duplicates by phone number
- Required fields: source, campaign, date, status, owner, next follow-up date
- Statuses everyone understands: New, Contacted, Qualified, Meeting/Visit, Won, Lost
- A lost reason from a fixed list: price, timing, not decision maker, not reachable, wrong fit

## Cost per qualified lead

| Source | Spend | Leads | CPL | Qualified | Cost per qualified lead | Won |
|---|---|---|---|---|---|---|
| Meta instant form | ₹20,000 | 250 | ₹80 | 50 | ₹400 | 4 |
| Click-to-WhatsApp | ₹15,000 | 120 | ₹125 | 54 | ₹278 | 6 |
| Google Search | ₹15,000 | 60 | ₹250 | 39 | ₹385 | 5 |

On cost per lead, Meta forms look best. On cost per qualified lead and wins, WhatsApp is best. That is the insight the client pays for.

## The monthly report

1. Summary: leads, qualified leads, meetings, wins, total spend
2. Table by source like the one above
3. Lead quality: % qualified, top lost reasons
4. Follow-up health: average response time, leads without follow-up
5. Next month: three specific actions

> **Tip:** Include a short "leads not followed up" count. If the sales team did not call 40 leads, say so politely. It protects your work and helps the client fix the real bottleneck.

## Data protection

Share lead data only with the people who need it, restrict sheet access, and delete or anonymise data you no longer need after the engagement.`,
        },
        {
          title: "Quiz: qualification and reporting",
          type: "QUIZ",
          durationMinutes: 6,
          content: "Read the pipeline like a client would.",
          quiz: {
            questions: [
              {
                prompt: "Meta forms give ₹80 leads with 20% qualified; WhatsApp gives ₹125 leads with 45% qualified. Which is cheaper per qualified lead?",
                options: ["Meta forms (₹400 vs ₹278)", "WhatsApp (₹278 vs ₹400)", "They are equal", "Cannot be calculated"],
                correct: 1,
                explanation: "₹80 / 0.20 = ₹400 per qualified lead; ₹125 / 0.45 = about ₹278. WhatsApp wins.",
              },
              {
                prompt: "A homeowner with a ₹4,000 monthly bill wants solar in two months and makes the decision. How do you score them?",
                options: ["Cold", "Warm", "Hot: budget, authority, need and timeline all fit", "Unqualified"],
                correct: 2,
                explanation: "All four BANT points are met, so sales should call quickly.",
              },
              {
                prompt: "Why record a lost reason for every lead?",
                options: ["To blame sales", "It reveals targeting and offer problems to fix next month", "CRMs require it to save", "It increases lead volume"],
                correct: 1,
                explanation: "Patterns in lost reasons guide better targeting and messaging.",
              },
            ],
          },
        },
        {
          title: "Assignment: B2B prospect list and lead quality report",
          type: "ASSIGNMENT",
          durationMinutes: 90,
          content: "Deliver research and reporting to the standard a paying client expects.",
          assignment: {
            brief: `## Your task
Act as a lead generation freelancer for a B2B service of your choice (logistics, accounting, IT services, packaging).

## Steps
1. **ICP:** one paragraph with industry, size, location and buying signals.
2. **Prospect list:** 50 companies with decision maker role, LinkedIn URL, email (only if verified), source, signal and confidence.
3. **Qualification:** a BANT script with 6-8 questions and a scoring sheet.
4. **Report:** a monthly lead quality report using a clearly labelled sample data set, with cost per qualified lead by source and three next actions.

## Deliverable
A Google Sheet (list + scoring) and a Google Doc (ICP, script, report), shared via link. Submit the folder link.`,
            rubric: [
              { criterion: "ICP is specific and matches the service", points: 20 },
              { criterion: "Prospect list is accurate, sourced and de-duplicated", points: 35 },
              { criterion: "Qualification script and scoring are practical", points: 20 },
              { criterion: "Report uses cost per qualified lead and gives clear actions", points: 25 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
  ],
  finalAssessment: {
    brief: `**Client:** BrightPath Academy, a Lucknow coaching institute for bank exams, wants more qualified demo-class bookings, and its B2B arm wants meetings with colleges for placement-training tie-ups.

**Your task**
- Define a qualified lead for both the student and the college side.
- Plan a B2C lead funnel (Meta lead ads or click-to-WhatsApp plus a landing page) with form questions and a consent line.
- Research 30 colleges in Uttar Pradesh with the right contact role, source and confidence.
- Write a BANT-style qualification script and a lead scoring sheet.
- Build a monthly lead quality report template showing cost per qualified lead by source.

**Deliver:** A Google Drive folder with the funnel plan, landing page copy, prospect sheet, script and report template, plus a 150-300 word note on your approach.`,
    allowedFormats: ["link", "text", "file"],
    criteria: [
      { id: "definition", label: "Qualified lead definition and funnel", weight: 25, critical: true, guide: "Clear, measurable definitions for both audiences, reflected in targeting and form questions." },
      { id: "research", label: "Prospect research quality", weight: 25, critical: false, guide: "Real, relevant colleges and roles, sourced, verified where claimed, no duplicates." },
      { id: "qualification", label: "Qualification and CRM process", weight: 20, critical: false, guide: "Practical BANT script, scoring and follow-up rules." },
      { id: "reporting", label: "Reporting", weight: 15, critical: false, guide: "Cost per qualified lead by source, lost reasons and next actions." },
      { id: "consent", label: "Consent and data protection", weight: 15, critical: true, guide: "Consent lines, no scraped personal numbers, no bulk cold WhatsApp, limited data sharing." },
    ],
  },
};
