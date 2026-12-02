/** Influencer Marketing: Plan and Run Creator Campaigns — Learn & Earn course for the Catalance "Influencer Marketing" service (influencer_marketing). */
export default {
  serviceKey: "influencer_marketing",
  slug: "influencer-marketing-campaigns",
  title: "Influencer Marketing: Plan and Run Creator Campaigns",
  subtitle: "Pick the right creators, brief them well, stay ASCI-compliant and prove results with tracking",
  description:
    "Learn to run influencer campaigns the way Indian brands order them: set an objective, choose platforms and creator tiers, find and vet creators, negotiate and brief, follow ASCI disclosure rules, and track results with UTM links and discount codes. You will finish with a full campaign plan and a client-ready report template.",
  level: "BEGINNER",
  languages: ["en", "hi"],
  cover: { from: "#F97316", to: "#DB2777", pattern: "rings" },
  mentorId: "m_6",
  durationDays: 18,
  outcome: "Plan, run and report an influencer campaign with vetted creators and tracked results.",
  whoFor: "Beginners interested in social media who want to manage creator campaigns for brands.",
  skills: ["Campaign Planning", "Creator Tiers", "Influencer Vetting", "Outreach & Negotiation", "Creator Briefs", "ASCI Guidelines", "UTM Tracking", "Campaign Reporting"],
  whatYouBuild: [
    "A campaign plan with objective, platforms, tiers and budget split",
    "A vetted shortlist of 10 creators with engagement and audience checks",
    "An outreach message, creator brief and simple agreement",
    "A tracking sheet with UTM links and codes, plus a client report",
  ],
  requirements: [
    "A smartphone or laptop with Instagram and YouTube",
    "Google Sheets (free)",
    "No marketing experience needed",
  ],
  modules: [
    {
      title: "Campaign Strategy",
      lessons: [
        {
          title: "How brands use influencers today",
          type: "VIDEO",
          durationMinutes: 8,
          isPreview: true,
          content: `## Key points
- Influencer marketing means paying or rewarding creators to share a brand with their audience.
- Every campaign needs one main objective: reach, trust and credibility, or conversions and sales.
- Platform and creator size follow from the objective, not from follower counts.
- The job includes vetting, briefing, contracts, compliance, tracking and reporting.
- Honest disclosure protects the brand, the creator and you.

## Transcript
Hi, I'm Farhan. I've worked with creators for years as an editor, and for the last few years I've also helped brands run creator campaigns, from a Kochi ayurvedic brand working with fifty nano creators to a Gurugram fintech app working with three big YouTubers.

The first question I ask every brand: what do you want from this campaign? Reach, so lots of people hear about you? Trust, so people believe you? Or sales, measured in orders? Jawab ke hisaab se poori campaign badal jaati hai, platform, creator size, content type and how we measure it.

In this course you'll do the full job: plan, find and vet creators, outreach, brief, contracts and ASCI rules, tracking and the final report. That's what clients on Catalance ask for.`,
        },
        {
          title: "Objectives, platforms and creator tiers",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Pick one main objective

| Objective | What success looks like | Typical metric |
|---|---|---|
| Brand reach | Many new people see the brand | Reach, views, cost per 1,000 views |
| Trust and credibility | People believe the brand is good | Saves, comments, positive sentiment, follower growth |
| Conversions and sales | Orders, sign-ups, app installs | Clicks, code redemptions, cost per order, ROAS |

A campaign can help with all three, but it should be judged on one.

## Platforms

- **Instagram:** Reels and Stories. Strong for fashion, beauty, food, travel and D2C products. Stories with link stickers drive clicks.
- **YouTube:** long-form reviews and integrations. Strong for tech, finance, education and considered purchases. Videos keep getting views for months.
- **LinkedIn:** B2B, SaaS, hiring and professional services. Founders and industry voices work better than "influencers".

## Creator tiers (followers)

| Tier | Followers | Strengths |
|---|---|---|
| Nano | 1K-10K | High trust, close community, affordable, often product barter |
| Micro | 10K-100K | Niche authority, good engagement, reasonable cost |
| Macro | 100K+ | Big reach, professional content, higher cost |

For a Kochi ayurvedic hair oil brand with a ₹1.5 lakh budget and a sales objective, 20-30 nano and micro creators in Kerala and Tamil Nadu will usually teach you more than one macro creator, because you get many tests and regional trust.

## Budget split

A simple starting split:
- 70-80% creator fees and products.
- 10-15% boosting the best-performing posts as ads (with permission).
- 10% buffer for re-shoots, shipping and tools.

Ask whether creator fees include GST and whether you are invoicing the brand for your management fee separately.

## Campaign timeline

1. Week 1: plan, shortlist and outreach.
2. Week 2: briefs, agreements, product shipping.
3. Week 3: content drafts, approvals, posting.
4. Week 4: tracking, boosting winners, report.

> **Tip:** Write the objective and the single success metric at the top of every document: plan, brief and report. When a client later asks "why didn't we get more followers?", you can point back to what you agreed.

## Seasonality

Indian brands peak around festivals, wedding season, sale events and exam or back-to-college periods. Book creators early; good creators fill up before Diwali.`,
        },
        {
          title: "Quiz: campaign strategy",
          type: "QUIZ",
          durationMinutes: 6,
          content: `Match objectives, platforms and tiers to realistic briefs.`,
          quiz: {
            questions: [
              {
                prompt: "A B2B payroll software startup in Bengaluru wants credibility with HR heads. Which platform fits best?",
                options: ["Instagram Reels with dance creators", "LinkedIn with HR leaders and founders", "YouTube Shorts with comedy creators", "Snapchat"],
                correct: 1,
                explanation: "LinkedIn is where HR decision-makers spend professional time; credible voices there build trust.",
              },
              {
                prompt: "A new Madurai snack brand has ₹80,000 and wants orders in Tamil Nadu. What is a sensible plan?",
                options: [
                  "One national macro influencer",
                  "Several nano and micro food creators in Tamil Nadu with tracked codes",
                  "Only LinkedIn creators",
                  "Spend it all on product samples with no tracking",
                ],
                correct: 1,
                explanation: "Regional nano/micro creators offer trust and several tests within the budget, and codes show sales.",
              },
              {
                prompt: "Which metric best judges a campaign with a sales objective?",
                options: ["Total likes", "Follower growth", "Cost per order from codes and tracked links", "Number of comments"],
                correct: 2,
                explanation: "Sales campaigns are judged on orders and their cost, not engagement alone.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Finding and Vetting Creators",
      lessons: [
        {
          title: "Finding the right creators",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## Start from the audience, not the follower count

Write down who the brand wants to reach: city or region, language, age, interests. Then look for creators whose **audience** matches, not just creators who look good.

## Where to search

- **Instagram search and hashtags:** niche plus city tags like #puneFoodie, #chennaiMoms, #delhiFashion. Check Reels tabs, not just posts.
- **Competitor tagged posts:** see which creators already talk about similar brands.
- **YouTube search:** "best budget earbuds under 2000", "Kerala hair care routine"; note creators whose reviews rank.
- **LinkedIn:** search topics and look at who gets thoughtful comments, not just likes.
- **The brand's own followers and customers:** often the best nano creators already love the product.
- **Influencer platforms and agencies:** useful for scale, but still vet every creator yourself.

## Build a long list

Collect 30-50 names in a Google Sheet:

| Column | Example |
|---|---|
| Handle and link | @tanvi.cooks |
| Platform | Instagram |
| Followers | 18,400 |
| Niche | Home cooking, Marathi |
| City / language | Pune, Marathi + Hindi |
| Average Reel views | 9,000-15,000 |
| Past brand work | 2 kitchen brands |
| Contact | Email in bio |

## Content fit

Watch 10 recent posts of each creator:
- Do they integrate brands naturally or does every post feel like an ad?
- Does their style suit the brand's tone?
- Are the comments real conversations in the audience's language?
- Have they posted anything that would embarrass the brand (hate, misinformation, unsafe stunts)?

## Regional creators

India's creator economy is strongly regional. A Bhojpuri, Bengali, Kannada or Telugu creator with 40,000 followers can drive more action in their region than a national creator with ten times the audience.

> **Tip:** Add a "why this creator" column with one sentence each. When the client reviews the shortlist, they see reasoning, not just numbers, and approve faster.

## Short-listing

From the long list, pick 10-15 for vetting in the next lesson. Keep a few backups; some creators won't reply or will be over budget.`,
        },
        {
          title: "Vetting: fake followers and real engagement",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Why vetting matters

Bought followers and engagement pods are common. A creator with 200K followers and no real audience is worth less than a genuine creator with 15K. Vetting protects the client's money and your reputation.

## Engagement rate

A simple formula for Instagram:

> Engagement rate = (average likes + comments on last 10-12 posts) / followers x 100

For Reels, also look at **views relative to followers**. Very rough guides (they vary by niche):
- Nano: often 3-8% engagement.
- Micro: often 1.5-4%.
- Macro: often 1-2%.

Very low engagement suggests an inactive or fake audience. Suspiciously high engagement with generic comments can suggest pods or bought engagement.

## Red flags

1. **Sudden follower jumps** with no viral post to explain them (check with analytics tools or ask for screenshots).
2. **Generic comments:** "Nice pic", "Wow", random emojis, from accounts with no posts.
3. **Audience mismatch:** a Jaipur fashion creator whose audience is mostly from other countries.
4. **Views far below followers:** 300K followers, 3K Reel views.
5. **Many brand posts in a row** for competing brands.

## Ask for insights

Ask shortlisted creators for screenshots of their Instagram or YouTube analytics:
- Audience location (top cities and countries).
- Age and gender split.
- Average reach and views for the last 30 days.
- Stats from one past sponsored post, if possible.

Professional creators share these routinely.

## Brand safety

Scroll back several months. Check for content that conflicts with the brand's values, past controversies, or claims that would break advertising rules. Search their name on Google and X for news.

## Scoring

Score each creator 1-5 on: audience fit, engagement quality, content quality, brand safety and cost. Keep the scores in your sheet.

> **Tip:** Never rely only on follower count tools. Combine numbers with reading real comments; ten minutes of reading comments reveals more than any dashboard.

## Final shortlist

Present 8-10 creators with scores, insights screenshots, proposed deliverables and estimated cost, and let the client approve before outreach.`,
        },
        {
          title: "Assignment: a vetted creator shortlist",
          type: "ASSIGNMENT",
          durationMinutes: 75,
          content: `Build the shortlist a client would approve.`,
          assignment: {
            brief: `## Your task
Choose a real or realistic Indian brand and campaign objective (for example a Pune bakery launching cupcakes, sales objective, Instagram).

## Steps
1. Write the objective, platform, audience and budget in four lines.
2. Build a long list of 25 creators in Google Sheets with the columns from this module.
3. Vet 10 of them: engagement rate, views vs followers, comment quality, brand safety.
4. Score them 1-5 on five factors and recommend your top five with one-line reasons.

## Deliverable
A Google Sheets link (view access) with the long list, the vetting tab and your recommendations.`,
            rubric: [
              { criterion: "Creators match the defined audience, region and language", points: 30 },
              { criterion: "Engagement and authenticity checks are calculated correctly", points: 30 },
              { criterion: "Brand safety and red flags are noted with evidence", points: 20 },
              { criterion: "Clear, reasoned final recommendations", points: 20 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
    {
      title: "Outreach, Briefs and Compliance",
      lessons: [
        {
          title: "Outreach and negotiation",
          type: "VIDEO",
          durationMinutes: 9,
          content: `## Key points
- Personalise every outreach message: mention a specific post and why the creator fits.
- Be clear upfront: brand, deliverables, timeline, usage and whether it's paid or barter.
- Negotiate on the package (deliverables, rights, timeline), not just the price.
- Confirm everything in writing before shipping products or paying advances.
- Respect creators' time; slow replies from brands lose good creators.

## Transcript
Creators get dozens of brand DMs a week. "Hi dear, collab?" goes straight to ignore. So I write like this: "Hi Tanvi, I loved your Reel on the five-minute poha. I'm working with a Pune bakery launching cupcakes and your audience is exactly who they want to reach." Then the offer: one Reel and two Stories, timeline, paid fee or product barter, and that we'd like to boost the Reel for 30 days.

Negotiation mein sirf price nahi hota. If the fee is too high, adjust the package: drop one Story, shorten usage rights, give a longer timeline. Many nano creators prefer fair, simple deals and quick payments over big promises.

And once you agree, put it in writing: deliverables, dates, fee, payment terms, rights and disclosure. Then ship the product.`,
        },
        {
          title: "Creator briefs, agreements and ASCI guidelines",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## The creator brief

A good brief gives direction without killing the creator's style. Include:

1. **About the brand** in two lines, plus the product link.
2. **Campaign objective** and the one message to land.
3. **Deliverables:** "1 Reel (30-60 s) + 2 Stories with link sticker".
4. **Key points to mention** (max three) and **things not to say**.
5. **Creative freedom:** "Use your usual format; we love your morning-routine videos."
6. **Mandatory elements:** product shown clearly, discount code, link, disclosure.
7. **Timeline:** draft date, approval window, posting date and time.
8. **Tracking:** the creator's unique code and UTM link.

## The agreement

Even for barter deals, confirm in writing:
- Parties, deliverables and posting dates.
- Fee, GST if applicable, payment terms (for example 50% on signing, 50% after posting via UPI or bank transfer).
- Approval process and number of revisions.
- **Usage rights:** can the brand repost, boost as an ad or use on the website, and for how long?
- Exclusivity: no competing brands for a period, if agreed and paid for.
- Disclosure requirement and what happens if the post is deleted early.

## ASCI influencer guidelines

The Advertising Standards Council of India requires disclosure whenever there is a **material connection** between the brand and the creator: money, free products, discounts, trips or any other benefit.

Key points:
- Use a clear label such as **#ad**, **#collab**, **#sponsored**, **#partnership** or **#freegift**, placed upfront.
- The label must be visible without clicking "more" and not hidden in a pile of hashtags.
- Use the platform's paid partnership tool in addition, not instead.
- In videos and Stories, show the disclosure on screen; in audio-only content, say it.
- Creators should have used the product and should not make claims that can't be backed up. Some categories, such as financial and health products, have extra requirements, including qualifications for those giving advice.

The Central Consumer Protection Authority has also issued endorsement guidelines that apply to brands and endorsers. Misleading endorsements can lead to penalties.

> **Tip:** Put the disclosure line in the brief and check it in the draft before approving. It's much easier to fix before posting than after a complaint.

## Approvals

Review drafts for brand accuracy, claims and disclosure, but avoid rewriting the creator's voice. The audience follows them for how they talk.`,
        },
        {
          title: "Quiz: outreach and compliance",
          type: "QUIZ",
          durationMinutes: 6,
          content: `Check how you handle creators and the rules that protect everyone.`,
          quiz: {
            questions: [
              {
                prompt: "A nano creator received a free skincare kit and liked it. Does their post need disclosure?",
                options: [
                  "No, because there was no payment",
                  "Yes, a free product is a material connection and must be disclosed upfront",
                  "Only if they have more than 100K followers",
                  "Only on YouTube",
                ],
                correct: 1,
                explanation: "ASCI treats free products as a material connection, regardless of follower count.",
              },
              {
                prompt: "A creator's fee is above budget. What is a good negotiation move?",
                options: [
                  "Threaten to report them",
                  "Adjust the package: fewer deliverables, shorter usage rights or a flexible timeline",
                  "Promise future work you can't guarantee",
                  "Skip the agreement to save time",
                ],
                correct: 1,
                explanation: "Changing scope keeps the deal fair for both sides.",
              },
              {
                prompt: "The brand wants to boost a creator's Reel as an ad for 60 days. Where should this be agreed?",
                options: [
                  "Nowhere, boosting is automatic",
                  "In the written agreement under usage rights",
                  "In a comment on the Reel",
                  "After the campaign ends",
                ],
                correct: 1,
                explanation: "Paid usage and its duration are rights the creator must grant in writing.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Tracking and Reporting",
      lessons: [
        {
          title: "Tracking with UTM links, codes and landing pages",
          type: "ARTICLE",
          durationMinutes: 11,
          content: `## Why tracking

Without tracking, a campaign report is just screenshots of likes. With tracking, you can say "Creator A drove 64 orders at ₹212 each; Creator B drove 9 orders at ₹1,100 each", and the client knows where to spend next time.

## UTM links

A UTM link adds tags to a URL so Google Analytics (GA4) can show where visitors came from:

\`\`\`
https://cupcakeco.in/launch?utm_source=instagram&utm_medium=influencer&utm_campaign=cupcake_launch&utm_content=tanvi_cooks
\`\`\`

- **utm_source:** the platform (instagram, youtube, linkedin).
- **utm_medium:** always "influencer" for this campaign, so it's easy to filter.
- **utm_campaign:** one campaign name.
- **utm_content:** the creator's handle, so every creator is separate.

Use Google's Campaign URL Builder and shorten links with a link shortener so they're easy to put in Stories and YouTube descriptions.

## Discount codes

Many buyers see a Reel and then search for the brand later, so links alone miss sales. Give each creator a unique code: **TANVI10**, **RAHULEATS10**. Shopify, WooCommerce and most D2C platforms report orders by code.

## Other tracking options

- **WhatsApp:** a click-to-chat link with a pre-filled message like "Hi, I saw Tanvi's Reel" tells the business which creator sent the enquiry.
- **Dedicated landing pages** for big creators.
- **App installs:** use the app store's campaign links or an attribution tool.

## The tracking sheet

| Creator | Post link | Posted | Views | Link clicks | Code orders | Revenue (₹) | Cost (₹) | Cost per order |
|---|---|---|---|---|---|---|---|---|

Update it at day 3, day 7 and day 30. Ask creators for Story screenshots (reach, link clicks) within 24 hours, since Stories disappear.

> **Tip:** Test every UTM link and code before it goes to the creator. A broken link on a creator's Story can't be fixed after it's posted, and that traffic is lost.

## Limits of tracking

Not every sale can be traced; people see a post and buy days later in a store or on a marketplace. Report tracked results honestly and mention likely untracked impact, without inflating numbers.`,
        },
        {
          title: "Reporting results to the client",
          type: "VIDEO",
          durationMinutes: 8,
          content: `## Key points
- Lead the report with the objective and the main result in one sentence.
- Show creator-by-creator results in one table: cost, reach, clicks, orders, cost per order.
- Highlight the best content and explain why it worked.
- Be honest about what didn't work and what you'll change.
- End with clear recommendations for the next campaign.

## Transcript
Clients read the first line of a report, sometimes only the first line. So I start with: "Objective: cupcake launch orders in Pune. Result: 182 tracked orders from 12 creators at an average cost of ₹265 per order." Then one table with every creator.

Next, the best content: screenshot, link and why it worked, maybe the creator showed the cupcake being cut open in the first second. Phir honestly batao kya kaam nahi kiya. Two creators had low views because they posted at 2 pm on a weekday. That's useful learning, not failure.

End with recommendations: rebook the top three, try more Marathi creators, boost the best Reel. A report that tells the client what to do next is how one campaign turns into a monthly retainer.`,
        },
        {
          title: "Quiz: tracking and reporting",
          type: "QUIZ",
          durationMinutes: 6,
          content: `Make the tracking and reporting decisions clients rely on.`,
          quiz: {
            questions: [
              {
                prompt: "Which UTM parameter should hold the creator's handle so you can compare creators?",
                options: ["utm_source", "utm_medium", "utm_campaign", "utm_content"],
                correct: 3,
                explanation: "utm_content distinguishes individual creators within the same source, medium and campaign.",
              },
              {
                prompt: "Why give each creator a unique discount code as well as a link?",
                options: [
                  "Codes look nicer",
                  "Many people buy later without clicking; codes still attribute the order",
                  "Links are banned in Reels",
                  "Codes replace disclosure",
                ],
                correct: 1,
                explanation: "Codes capture purchases that don't come through a tracked click.",
              },
              {
                prompt: "What should the first line of a campaign report say?",
                options: [
                  "A thank-you note",
                  "The objective and the main result",
                  "The list of creators contacted",
                  "The total likes",
                ],
                correct: 1,
                explanation: "Clients need the answer first: did the campaign meet its objective?",
              },
            ],
          },
        },
        {
          title: "Assignment: campaign plan and report template",
          type: "ASSIGNMENT",
          durationMinutes: 90,
          content: `Bring the whole campaign together in client-ready documents.`,
          assignment: {
            brief: `## Your task
Using your shortlist from Module 2, prepare the campaign documents.

## Steps
1. Write the campaign plan: objective, success metric, platforms, tiers, budget split and timeline.
2. Write an outreach message and a creator brief, including the ASCI disclosure requirement.
3. Write a one-page agreement covering deliverables, fee, payment, usage rights and disclosure.
4. Create UTM links and codes for five creators and test them.
5. Build a report template with sample (clearly labelled dummy) numbers and three recommendations.

## Deliverable
A Google Drive folder link with the plan, brief, agreement, tracking sheet and report template.`,
            rubric: [
              { criterion: "Plan has one clear objective, metric, budget split and timeline", points: 25 },
              { criterion: "Brief and agreement are complete and include disclosure and usage rights", points: 30 },
              { criterion: "UTM links and codes are correctly structured per creator", points: 25 },
              { criterion: "Report leads with the result and ends with actionable recommendations", points: 20 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
  ],
  finalAssessment: {
    brief: `**Client:** Sutra Silver, a Jaipur silver jewellery brand selling on its Shopify store, wants a Diwali campaign with Instagram creators. Budget: ₹2,00,000 including creator fees. Objective: tracked sales.

**Your task**
- Write a campaign plan: objective, success metric, tiers, budget split and timeline.
- Build a vetted shortlist of 10 creators with engagement and brand-safety checks.
- Write the outreach message, creator brief and agreement with ASCI-compliant disclosure and usage rights.
- Set up UTM links and unique codes, and a report template with recommendations.

**Deliver:** a Google Drive folder or Doc link with all documents and the sheet, plus a 150-300 word note on your key choices.`,
    allowedFormats: ["link", "text", "file"],
    criteria: [
      { id: "strategy", label: "Fits the brief and audience", weight: 25, critical: false, guide: "Objective, platforms and creator tiers fit the brand, budget and Diwali timing." },
      { id: "vetting", label: "Creator selection and vetting", weight: 25, critical: false, guide: "Creators match the audience; engagement and authenticity are checked with evidence." },
      { id: "compliance", label: "Honest claims and disclosure", weight: 25, critical: true, guide: "Brief and agreement require upfront ASCI disclosure; usage rights and claims are clear." },
      { id: "measurement", label: "Tracking and reporting", weight: 25, critical: true, guide: "UTM links and codes per creator; the report judges results on cost per order." },
    ],
  },
};
