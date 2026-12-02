/** Paid Advertising: Run Profitable Google and Meta Ads — Learn & Earn course for the Catalance "Paid Advertising" service (paid_advertising_performance). */
export default {
  serviceKey: "paid_advertising_performance",
  slug: "paid-advertising-google-meta",
  title: "Paid Advertising: Run Profitable Google and Meta Ads",
  subtitle: "Plan, track, launch and optimise Google, Meta and LinkedIn campaigns with real rupee budgets",
  description:
    "Learn performance marketing the way it is sold to clients: pick the right objective, set up conversion tracking before spending a rupee, build Google Search and Meta campaigns, test creatives and audiences, and optimise on CPA and ROAS instead of likes. You finish with a full media plan, a tracking checklist and a weekly optimisation report for a D2C brand.",
  level: "STANDARD",
  languages: ["en", "hi"],
  cover: { from: "#EA580C", to: "#DC2626", pattern: "waves" },
  mentorId: "m_3",
  durationDays: 25,
  outcome: "Plan, launch and optimise a tracked Google and Meta campaign to a CPA target.",
  whoFor: "Learners who know social media basics and want to manage ad budgets for clients.",
  skills: ["Google Search Ads", "Performance Max", "Meta Ads Manager", "Conversion Tracking", "Audience Targeting", "Creative Testing", "ROAS and CPA", "Ad Reporting"],
  whatYouBuild: [
    "A media plan with objectives, budget split and CPA targets for a D2C brand",
    "A conversion tracking checklist for Meta Pixel, Conversions API and Google tag",
    "A Google Search campaign structure with keywords, negatives and ad copy",
    "A Meta creative testing plan with six ad variations",
    "A weekly optimisation report with clear decisions",
  ],
  requirements: [
    "Comfort with Instagram and Google as a user",
    "Basic spreadsheet skills (sum, divide, percentages)",
    "A laptop; no ad spend is needed to complete the course",
  ],
  modules: [
    {
      title: "Ad Fundamentals and the Numbers That Matter",
      lessons: [
        {
          title: "Why most small business ads lose money",
          type: "VIDEO",
          durationMinutes: 9,
          isPreview: true,
          content: `## Key points
- Ads amplify what already works; they rarely fix a weak offer, website or reply process.
- Choose the campaign objective that matches the business result, not the cheapest click.
- Set up conversion tracking before launch, or you cannot tell good ads from bad ones.
- Judge campaigns on cost per acquisition (CPA) and return on ad spend (ROAS), not reach or likes.
- Clients hire you for decisions: what to scale, what to pause and why.

## Transcript
Hi, I'm Sana Qureshi. I've run paid ads for D2C brands for six years, from a Surat saree label to a Bengaluru coffee startup, and I've seen lakhs of rupees burnt in the first week by people who boosted posts without tracking. Ads are a megaphone. If the offer is weak or nobody replies to WhatsApp leads, a bigger megaphone just makes the problem louder.

So before any campaign, I check three things: is the offer clear, is tracking in place, and can the business handle the enquiries. Only then do we choose platforms and budgets.

In this course you'll learn Google Search and Performance Max, Meta ads for Facebook and Instagram, and a little LinkedIn for B2B. Most importantly, you'll learn to read the numbers and decide. Chalo, start karte hain.`,
        },
        {
          title: "CPC, CTR, CPA, ROAS: the maths every client conversation uses",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## The funnel in numbers

Every paid campaign is a chain: impressions, clicks, conversions, revenue. Each link has a metric.

| Metric | Formula | What it tells you |
|---|---|---|
| CTR | clicks / impressions | Is the ad relevant and attractive? |
| CPC | spend / clicks | What a visit costs |
| Conversion rate | conversions / clicks | Does the landing page or form work? |
| CPA | spend / conversions | What a lead or sale costs |
| ROAS | revenue / spend | Rupees back per rupee spent |

## Worked example: Neem & Tulsi, a Jaipur skincare D2C brand

- Spend: ₹30,000 in a month
- Impressions: 6,00,000; clicks: 9,000
- Orders: 180; average order value (AOV): ₹850

**CTR** = 9,000 / 6,00,000 = 1.5%
**CPC** = 30,000 / 9,000 = ₹3.33
**Conversion rate** = 180 / 9,000 = 2%
**CPA** = 30,000 / 180 = ₹167
**ROAS** = (180 x 850) / 30,000 = 5.1

## Break-even ROAS

ROAS alone does not say whether the client made money. Work out the margin. If Neem & Tulsi keeps 50% gross margin after product, packaging and shipping, every ₹850 order earns ₹425. The **maximum CPA** they can afford is ₹425, and the **break-even ROAS** is 1 / 0.5 = 2. At 5.1 they are profitable. Remember GST: Meta and Google invoices in India add 18% GST on ad spend, so include it when you calculate true cost.

## Targets before launch

Agree a target CPA with the client before spending. A Pune coaching institute might accept ₹400 per demo-class lead because one in ten converts to a ₹25,000 course. Without that target you cannot call any campaign good or bad.

> **Tip:** Put these formulas in a Google Sheet template once. Every weekly report becomes a copy-paste of four numbers from Ads Manager, and you will never make a calculation mistake in front of a client.

## When metrics disagree

High CTR but low conversion rate usually means the ad promised something the landing page does not show. Low CTR but good conversion rate means the right people buy, but the creative needs work.`,
        },
        {
          title: "Quiz: performance maths",
          type: "QUIZ",
          durationMinutes: 7,
          content: "Do the numbers the way you would in a client review.",
          quiz: {
            questions: [
              {
                prompt: "A campaign spent ₹20,000 and got 100 sales at an AOV of ₹1,000. What is the ROAS?",
                options: ["2", "5", "0.5", "10"],
                correct: 1,
                explanation: "Revenue is 100 x 1,000 = ₹1,00,000. ₹1,00,000 / ₹20,000 = 5.",
              },
              {
                prompt: "A brand keeps 40% margin per order. What is its break-even ROAS?",
                options: ["1.4", "2.5", "4", "0.4"],
                correct: 1,
                explanation: "Break-even ROAS = 1 / margin = 1 / 0.4 = 2.5.",
              },
              {
                prompt: "CTR is high but almost nobody converts on the landing page. What is the likely issue?",
                options: ["The audience is too small", "The ad promise and the landing page don't match, or the page is hard to use", "The CPC is too low", "The pixel is too new"],
                correct: 1,
                explanation: "People want what the ad shows, but the page fails them. Fix the page or align the message.",
              },
              {
                prompt: "Why agree a target CPA before launching?",
                options: ["Platforms require it", "It is the only way to judge whether results are good for this business", "It lowers CPC", "It improves CTR"],
                correct: 1,
                explanation: "A target tied to margins and close rates turns numbers into decisions.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Tracking and Campaign Setup",
      lessons: [
        {
          title: "Conversion tracking: Meta Pixel, Conversions API and the Google tag",
          type: "ARTICLE",
          durationMinutes: 13,
          content: `## No tracking, no optimisation

Platforms optimise towards the events you send them. If you only track page views, Meta will find people who view pages. If you track purchases, it finds buyers.

## What to track

| Business | Primary conversion | Secondary |
|---|---|---|
| D2C store (Shopify) | Purchase with value | Add to cart, initiate checkout |
| Coaching centre | Lead form submit | WhatsApp click |
| Clinic | Call click, booking | Map directions |

## Meta setup checklist

1. Create the **dataset (Pixel)** in Events Manager and connect it to the website (Shopify and WooCommerce have native integrations).
2. Turn on **Conversions API** so events are sent from the server too; browser-only tracking misses many iOS and ad-blocker users.
3. Verify the domain in Business Settings.
4. Use **Test Events** to place a test order and confirm Purchase fires once with the correct value in INR.

## Google setup checklist

1. Install the **Google tag** (via Google Tag Manager or the platform integration).
2. Create conversion actions in Google Ads: purchase, lead, phone call from ads.
3. Turn on **enhanced conversions** where the client consents and the platform supports it.
4. Link Google Analytics 4 and Google Merchant Center (for shopping and Performance Max).

## Consent and privacy

India's Digital Personal Data Protection Act requires a clear purpose and consent for personal data. Make sure the site has a privacy notice and only collect what you need. Never upload customer phone lists to ad platforms without the client confirming they have consent.

> **Tip:** Before launch, place a real ₹1 or test order with the client and screenshot the event in both Events Manager and Google Ads. Save the screenshots in the project folder. When numbers look strange later, you can prove tracking worked on day one.

## Common mistakes

- Purchase event firing twice (on the thank-you page and from the app)
- Values in the wrong currency or without GST rules agreed
- Counting WhatsApp clicks as sales`,
        },
        {
          title: "Google Search and Performance Max: structure that works",
          type: "VIDEO",
          durationMinutes: 11,
          content: `## Key points
- Search ads catch people already looking; start here for high-intent services.
- Group keywords tightly by theme so ads and landing pages match the search.
- Add negative keywords from day one: "free", "jobs", "course", "near me" when irrelevant.
- Performance Max needs good conversion data and assets; it is not a starting point for a brand with no history.
- Review the search terms report weekly and keep pruning.

## Transcript
Google Search is my favourite starting point for service businesses because the intent is already there. Someone typing "AC repair Andheri same day" wants to pay someone today. Your job is to show a relevant ad and a page that makes calling easy.

Structure matters. One campaign per goal or location, ad groups by theme: "AC repair", "AC installation", "AC gas refill". Each ad group gets its own ad copy and ideally its own landing section. And negatives from day one, warna aapka paisa "AC repair course" aur "AC technician job" waale searches pe jaayega.

Performance Max uses Google's automation across Search, YouTube, Display and Maps. It can work well for e-commerce with a product feed and steady conversions, but give it good images, videos, headlines and clean conversion data. Without those, it spends money learning.`,
        },
        {
          title: "Meta campaigns: objectives, audiences and Advantage+",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Pick the objective that matches the result

Meta Ads Manager offers six objectives. For clients, three matter most:
- **Sales:** for e-commerce with purchase tracking.
- **Leads:** for instant forms, WhatsApp or website forms.
- **Engagement / Traffic:** only when the goal really is messages or visits, and you can measure what happens next.

Choosing "Traffic" for a store that wants sales is the classic beginner mistake: Meta will bring clickers, not buyers.

## Audiences in 2026

Broad targeting with strong creatives often beats narrow interest stacks, because Meta's delivery system finds buyers from conversion signals. Still, structure your tests:
- **Broad:** location, age and language only
- **Interest or lookalike:** based on purchasers or high-value customers (with consent)
- **Retargeting:** website visitors, Instagram engagers, video viewers in the last 30 days

## Budget in rupees

A practical rule: daily budget per ad set should allow at least a few conversions a week. If the target CPA is ₹300, an ad set on ₹200 a day will take a long time to learn. For a small D2C brand with ₹50,000 a month:
- ₹35,000 on prospecting (broad + one lookalike)
- ₹10,000 on retargeting
- ₹5,000 reserved for creative tests

## Placements and formats

Start with Advantage+ placements, then check the breakdown. Reels and Stories need vertical 9:16 creatives; feed works with 4:5. Add captions; many people watch muted.

> **Tip:** Change one thing at a time and wait for at least 3-4 days or around 50 conversion events per ad set before judging. Editing budgets and audiences daily resets learning and makes results look worse than they are.

## LinkedIn for B2B

For an Ahmedabad SaaS selling to HR heads, LinkedIn's job title and company size targeting is valuable even at higher CPCs (often ₹80-200). Use lead gen forms and a strong offer like a free audit or a benchmark report.`,
        },
        {
          title: "Quiz: setup decisions",
          type: "QUIZ",
          durationMinutes: 6,
          content: "Choose the setup a careful performance marketer would choose.",
          quiz: {
            questions: [
              {
                prompt: "A Shopify brand wants more online sales. Which Meta objective fits?",
                options: ["Traffic", "Awareness", "Sales with purchase tracking", "Engagement"],
                correct: 2,
                explanation: "Optimise for the event you want. Sales objective with purchase events finds buyers.",
              },
              {
                prompt: "Your Google search terms report shows clicks from 'plumber job vacancy Pune'. What do you do?",
                options: ["Raise the bid", "Add 'job' and 'vacancy' as negative keywords", "Pause the whole campaign", "Ignore it"],
                correct: 1,
                explanation: "Negatives stop spend on searches that will never convert.",
              },
              {
                prompt: "Why add Conversions API alongside the browser pixel?",
                options: ["It is required for Reels", "It sends events from the server, recovering conversions browsers miss", "It lowers GST", "It replaces the website"],
                correct: 1,
                explanation: "Browser tracking misses some users; server events make data more complete.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Creatives, Testing and Optimisation",
      lessons: [
        {
          title: "Creative testing: hooks, angles and formats",
          type: "VIDEO",
          durationMinutes: 10,
          content: `## Key points
- Creative is the biggest lever on Meta today; test angles, not tiny colour changes.
- An angle is the reason to buy: price, problem solved, social proof, founder story, comparison.
- Make 3 angles x 2 formats (video and static) to start.
- Kill losers on CPA after enough spend; scale winners gradually (20-30% budget steps).
- Refresh creatives before fatigue: watch frequency and rising CPA.

## Transcript
When a campaign stops working, beginners change the audience. Usually the problem is the creative. On Meta, the creative is your targeting: the hook decides who stops scrolling.

So I test angles. For Neem & Tulsi face wash, angle one is the problem: "Oily skin by 2 pm in Chennai humidity?" Angle two is proof: real customer reviews with before and after. Angle three is the founder: "My mother's neem recipe, now in a bottle." Each angle as a 15-second video and as a static. Six ads.

After a few days, look at CPA, not likes. Pause the expensive ones, move budget to winners slowly. Jab frequency 3 se upar jaaye aur CPA badhne lage, naya creative lao.`,
        },
        {
          title: "Weekly optimisation and client reporting",
          type: "ARTICLE",
          durationMinutes: 11,
          content: `## The weekly routine

Spend one focused hour per client per week:

1. **Check tracking:** do platform conversions roughly match the client's actual orders or leads?
2. **Pull the numbers:** spend, conversions, CPA, ROAS, CTR, frequency by campaign and ad.
3. **Decide:** for each ad set, scale, hold, fix or pause.
4. **Act:** make the changes, note them with the date.
5. **Report:** send a short update.

## A decision table

| Situation | Action |
|---|---|
| CPA below target, stable for a week | Raise budget 20-30% |
| CPA 0-30% above target | Hold, test a new creative |
| CPA more than 50% above target after enough spend | Pause or rebuild |
| High CTR, low conversion | Fix landing page or offer |
| Frequency above 3, CPA rising | New creatives |

## The client report

Owners want three answers: how much did we spend, what did we get, and what are you doing next.

**Example weekly update, Kaveri Home Decor, Mysuru:**
- Spend: ₹18,400 (incl. GST)
- Orders from ads: 41; CPA ₹449 (target ₹500)
- ROAS: 3.6 (break-even 2.2)
- What worked: customer-review video ad, CPA ₹310
- What didn't: discount static, CPA ₹890, paused
- Next week: raise review-video ad set budget by 25%, test two new review videos, add 12 negative keywords on Google

> **Tip:** Always reconcile with the client's own sales data (Shopify, CRM or lead sheet). Platforms can over-count. If you report honest numbers that match their bank statement, they will trust you with bigger budgets.

## Never hide bad weeks

Explain what happened (festival competition raised CPMs, a website outage, stock-outs) and what you changed. Clients leave freelancers who go quiet, not ones who explain a bad week clearly.`,
        },
        {
          title: "Assignment: media plan and tracking checklist",
          type: "ASSIGNMENT",
          durationMinutes: 80,
          content: "Plan a full paid campaign for a real or realistic D2C brand.",
          assignment: {
            brief: `## Your task
Pick a real Indian D2C brand (or a local business with online orders) and plan a ₹60,000/month campaign across Google and Meta.

## Steps
1. **Numbers:** estimate AOV and margin, then calculate maximum CPA and break-even ROAS.
2. **Media plan:** objectives, budget split by platform and campaign, target CPA per campaign.
3. **Tracking checklist:** which events, which tools, how you will test them.
4. **Google Search structure:** campaigns, ad groups, 10 keywords each with match types, 15 negatives, and two responsive search ads.
5. **Meta creative plan:** three angles x two formats with hook lines.

## Deliverable
One Google Sheet (plan + numbers) and one Google Doc (structure + creatives), shared via link. Submit the folder link.`,
            rubric: [
              { criterion: "Correct CPA and ROAS maths based on stated margin", points: 25 },
              { criterion: "Media plan has sensible objectives and budget split", points: 25 },
              { criterion: "Tracking checklist is complete and testable", points: 20 },
              { criterion: "Search structure and creative angles are specific and relevant", points: 30 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
    {
      title: "Scaling, Compliance and Client Work",
      lessons: [
        {
          title: "Ad policies, honest claims and scaling safely",
          type: "ARTICLE",
          durationMinutes: 9,
          content: `## Stay inside the rules

Ad accounts get restricted for avoidable reasons. Know the common traps:
- **Health and beauty:** no "cures acne in 3 days", no before/after implying guaranteed results. Indian rules (ASCI code, Drugs and Magic Remedies Act) also apply.
- **Finance and education:** no guaranteed returns, jobs or marks. "Get placed at ₹10 LPA guaranteed" will be rejected and can mislead students.
- **Personal attributes:** do not write "Are you overweight?" Speak about the product, not the viewer's body or identity.
- **Special categories:** credit, employment and housing ads have targeting limits.

## Scaling without breaking performance

1. Increase budgets in 20-30% steps every few days.
2. Duplicate winning ad sets into new audiences rather than tripling one budget.
3. Add new creatives of the winning angle before old ones fatigue.
4. Watch blended numbers: total revenue divided by total spend across all channels.

## Account hygiene

- Keep ad accounts in the **client's** Business Manager; you get partner access. Never run client spend from your personal account.
- Use the client's card or prepaid funds. Confirm who pays the 18% GST on platform invoices.
- Name campaigns clearly: \`2026-03_Sales_Broad_ReviewVideo\`.

> **Tip:** Keep a change log in the report sheet. When a client asks "why did sales drop on the 14th?", you can show exactly what changed that day, which builds trust faster than any explanation.`,
        },
        {
          title: "Quiz: optimisation and policy",
          type: "QUIZ",
          durationMinutes: 6,
          content: "Make the call a client would trust you to make.",
          quiz: {
            questions: [
              {
                prompt: "An ad set has a CPA 25% below target for 7 days. What do you do?",
                options: ["Triple the budget today", "Raise budget by 20-30% and keep watching", "Pause it", "Change the audience"],
                correct: 1,
                explanation: "Scale gradually so delivery stays stable.",
              },
              {
                prompt: "Which headline is most likely to be approved and honest for a hair-oil brand?",
                options: ["Guaranteed hair regrowth in 7 days", "Are you going bald?", "Cold-pressed coconut and bhringraj oil, loved by 12,000 customers", "Doctors hate this trick"],
                correct: 2,
                explanation: "It describes the product and real social proof without guarantees or personal attributes.",
              },
              {
                prompt: "Whose Business Manager should hold the client's ad account?",
                options: ["Yours", "The client's, with partner access for you", "Any friend's", "It does not matter"],
                correct: 1,
                explanation: "Clients must own their accounts and data; you get access as a partner.",
              },
            ],
          },
        },
        {
          title: "Assignment: a weekly optimisation report",
          type: "ASSIGNMENT",
          durationMinutes: 60,
          content: "Practise the weekly decision routine on a realistic data set.",
          assignment: {
            brief: `## Your task
Using a clearly labelled sample data set (or a real account you manage), write one week's optimisation report for a D2C brand running Google and Meta.

## Steps
1. **Data:** a table with spend (incl. GST), conversions, CPA, ROAS, CTR and frequency per campaign and ad set, for at least 6 ad sets.
2. **Tracking check:** compare platform conversions with the store's orders and note any gap.
3. **Decisions:** for each ad set, scale, hold, fix or pause, with a one-line reason using the decision table.
4. **Change log:** the exact changes you would make, with dates.
5. **Client update:** a 150-word summary written for the owner.

## Deliverable
One Google Sheet (data, decisions, change log) and the client update in the same sheet or a linked Doc. Submit the link.`,
            rubric: [
              { criterion: "Metrics are calculated correctly, including GST on spend", points: 25 },
              { criterion: "Decisions follow the data and targets with clear reasons", points: 35 },
              { criterion: "Change log is specific and dated", points: 15 },
              { criterion: "Client update is honest, short and jargon-free", points: 25 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
  ],
  finalAssessment: {
    brief: `**Client:** Malabar Spice Co., a Kochi D2C brand selling spice blends online (AOV ₹699, gross margin 55%) with a ₹75,000 monthly ad budget and patchy tracking.

**Your task**
- Calculate maximum CPA and break-even ROAS, including 18% GST on ad spend.
- Write a tracking plan for Meta Pixel + Conversions API and the Google tag, with how you will test it.
- Build a media plan across Google Search/Performance Max and Meta with budgets and target CPAs.
- Create a Meta creative test (at least three angles) and a Google Search structure with keywords, negatives and ads.
- Write a sample weekly optimisation report with decisions, using a clearly labelled sample data set.

**Deliver:** A Google Drive folder with the plan sheet, tracking checklist, ad structure and report, plus a 150-300 word note on your choices.`,
    allowedFormats: ["link", "text", "file"],
    criteria: [
      { id: "maths", label: "Numbers and targets", weight: 25, critical: true, guide: "CPA, ROAS and break-even maths are correct and include GST on spend." },
      { id: "tracking", label: "Tracking plan", weight: 20, critical: true, guide: "The right events, tools and a concrete test so the client can trust the data." },
      { id: "plan", label: "Campaign structure and budget", weight: 25, critical: false, guide: "Objectives match goals, budgets are realistic, search structure and negatives are tight." },
      { id: "creative", label: "Creative and testing", weight: 15, critical: false, guide: "Distinct angles with strong hooks and a clear test plan." },
      { id: "reporting", label: "Optimisation and honest claims", weight: 15, critical: false, guide: "Clear scale/hold/pause decisions; ad copy respects platform and ASCI rules." },
    ],
  },
};
