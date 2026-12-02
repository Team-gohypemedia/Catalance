/** SEO: Rank Local Businesses on Google — Learn & Earn course for the Catalance "SEO (Search Engine Optimisation)" service (seo). */
export default {
  serviceKey: "seo",
  slug: "seo-rank-local-businesses",
  title: "SEO: Rank Local Businesses on Google",
  subtitle: "Keyword research, on-page fixes, Google Business Profile and monthly reporting, the way SEO freelancers actually deliver it",
  description:
    "Learn SEO by doing the exact work Indian businesses hire freelancers for: find the searches that bring paying customers, fix the pages Google reads, make a Google Business Profile show up on Maps, and report progress in plain language. Examples come from local service businesses, D2C brands and B2B companies in Indian cities. You finish with a full SEO audit and 90-day plan you can show to your first client.",
  level: "BEGINNER",
  languages: ["en", "hi"],
  cover: { from: "#F97316", to: "#E5484D", pattern: "grid" },
  mentorId: "m_3",
  durationDays: 21,
  outcome: "Audit a business's search presence and deliver a 90-day local SEO plan with tracked KPIs.",
  whoFor: "Beginners who want to start SEO freelancing. No website or coding experience needed.",
  skills: ["Keyword Research", "Search Intent", "On-page SEO", "Technical SEO Basics", "Google Business Profile", "Local Citations", "Google Search Console", "SEO Reporting"],
  whatYouBuild: [
    "A keyword map for a local business grouped by intent and page",
    "Rewritten title tags, meta descriptions and H1s for three key pages",
    "A Google Business Profile audit with a review-request workflow",
    "A technical SEO checklist run on a live website",
    "A full SEO audit and 90-day plan with a monthly report template",
  ],
  requirements: [
    "A laptop or phone with internet and a Google account",
    "One local business you can study (a clinic, coaching centre, cafe or shop)",
    "No prior marketing or coding experience",
  ],
  modules: [
    {
      title: "How Google Search Works for Businesses",
      lessons: [
        {
          title: "What clients really buy when they hire you for SEO",
          type: "VIDEO",
          durationMinutes: 8,
          isPreview: true,
          content: `## Key points
- SEO means helping the right pages show up when people search for what a business sells, in the area it serves.
- Business owners don't buy "rankings"; they buy calls, enquiries, direction requests and orders.
- Catalance clients come in three types: local service businesses, e-commerce or D2C brands, and B2B companies. Each needs a different plan.
- SEO is slow by design: most clients sign for 3, 6 or 12 months, so your monthly reporting matters as much as the fixes.
- This course follows one deliverable path: keywords, on-page, Google Business Profile, technical checks, then reporting.

## Transcript
Hi, I'm Sana. I've run growth for D2C brands and a lot of local businesses, and SEO is the skill that keeps paying because every business with a website needs it. Let's get one thing clear on day one: a dentist in Indore does not care that she ranks number three for some keyword. She cares that more patients call the clinic.

So in this course we always connect SEO work to business results. Ek simple rule yaad rakhna: if you can't explain how a task leads to a call, an enquiry or a sale, it is probably not the first task to do.

We'll start with how Google decides what to show, then keyword research, then on-page fixes, then Google Business Profile, which is honestly the fastest win for any local business. By the end, you'll build a full audit and 90-day plan that you can send to a real client.`,
        },
        {
          title: "Crawl, index, rank: Google in plain language",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## Three jobs Google does

Before you can improve a website's position, you need to know the three jobs Google's systems do for every page.

### 1. Crawling
Google's bot, Googlebot, follows links from page to page and downloads what it finds. If no link points to a page and it isn't in the sitemap, Google may never discover it. A new "Physiotherapy in Kothrud" page that is not linked from the menu or the homepage is close to invisible.

### 2. Indexing
After crawling, Google decides whether a page is worth storing. Pages can be skipped when they are thin (a 40-word service page), duplicates of another page, blocked by a \`noindex\` tag, or very slow and broken. Google Search Console shows which pages are indexed and why others are not.

### 3. Ranking
When someone searches "physiotherapist near me", Google picks and orders indexed pages using hundreds of signals. For your clients, the ones that matter most are:
- **Relevance:** does the page clearly match what the person wants?
- **Quality and trust:** is the content helpful, accurate and from a real business? Reviews, an address and real photos help.
- **Links:** do other trusted sites mention or link to it, like a local news site or an industry directory?
- **Experience:** does the page load fast on a ₹10,000 Android phone on 4G, and is it easy to use?
- **Location:** for local searches, distance from the searcher matters a lot.

## The two results that matter for local businesses

For a search like "cake shop in Malviya Nagar", Google usually shows:
1. **The local pack (Maps results):** three businesses with stars, distance and a Call button. This comes from Google Business Profile.
2. **Organic results:** ordinary website listings below the map.

Most local businesses get more calls from the local pack than from their website. That's why this course gives Google Business Profile a full module.

> **Tip:** When you audit a new client, search their main service plus city on a phone in incognito mode. Screenshot the result. That screenshot becomes your "before" picture and makes your monthly reports far more convincing.

## What SEO cannot do

Be honest with clients. SEO cannot guarantee position one, cannot fix a bad product, and rarely shows strong results in the first 30 days. Promise a clear process, monthly reporting and steady improvement in the numbers that matter.`,
        },
        {
          title: "Search intent: matching pages to what people want",
          type: "ARTICLE",
          durationMinutes: 9,
          content: `## Intent comes before keywords

Every search has a purpose behind it. Google ranks pages that satisfy that purpose, so your first job is to understand it.

| Intent | Example search | What the person wants | Best page type |
|---|---|---|---|
| Informational | "how to reduce knee pain at home" | Advice | Blog article |
| Commercial | "best physiotherapy clinic Pune reviews" | To compare options | Service page with reviews, comparison or list |
| Transactional | "book physiotherapy session Kothrud" | To act now | Service or booking page with a clear CTA |
| Navigational | "Apex Physio Kothrud" | A specific business | Homepage and Google Business Profile |

## How to check intent in two minutes

Search the keyword yourself and look at the top five results:
- If they are all blog posts, Google thinks the intent is informational. A service page will struggle.
- If they are mostly local businesses with a map pack, the intent is local and transactional.
- If they are marketplaces like Practo, Justdial or Amazon, your client may need a listing on those platforms as well as their own page.

## A common mistake

A coaching institute in Kota wanted to rank for "JEE preparation tips". They put the keyword on their admissions page. It never ranked, because people searching that phrase want tips, not an admission form. The fix was a genuinely useful article with a soft link to the admissions page, plus a separate page targeting "JEE coaching in Kota fees".

> **Tip:** Write the intent next to every keyword in your keyword sheet. It stops you from forcing the wrong keyword onto the wrong page, which is the most common beginner error.`,
        },
        {
          title: "Check-in: how search works",
          type: "QUIZ",
          durationMinutes: 6,
          content: "Apply the basics of crawling, indexing, ranking and intent to real client situations.",
          quiz: {
            questions: [
              {
                prompt: "A Jaipur jeweller created a new 'Bridal sets' page two months ago. Search Console says 'Discovered - currently not indexed' and no menu or page links to it. What should you do first?",
                options: ["Buy backlinks to the page", "Link it from the menu and homepage and add it to the sitemap", "Change the logo", "Run Google Ads"],
                correct: 1,
                explanation: "Google found the URL but sees it as unimportant and hard to reach. Internal links and the sitemap help it get crawled and indexed.",
              },
              {
                prompt: "The top results for 'how to choose a water purifier' are all blog articles. Your client sells purifiers. Which page should target this keyword?",
                options: ["The checkout page", "The homepage", "A helpful buying-guide article that links to product pages", "The contact page"],
                correct: 2,
                explanation: "The intent is informational. A buying guide matches it and can still send readers to products.",
              },
              {
                prompt: "For 'dentist near me', where do most clicks for a local clinic usually come from?",
                options: ["Image search", "The local map pack powered by Google Business Profile", "Page two of organic results", "YouTube"],
                correct: 1,
                explanation: "Local searches show a map pack at the top, which gets most of the calls and direction requests.",
              },
              {
                prompt: "A client asks you to guarantee the number one position in 30 days. What is the honest answer?",
                options: ["Agree, to win the project", "Explain that no one can guarantee rankings, and commit to a clear plan and monthly reporting", "Say SEO doesn't work", "Ask for double the fee"],
                correct: 1,
                explanation: "Google controls rankings. Promising them is dishonest and against Catalance's no-guarantee policy. Promise process and transparent reporting instead.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Keyword Research and On-page SEO",
      lessons: [
        {
          title: "Free keyword research workflow for Indian businesses",
          type: "VIDEO",
          durationMinutes: 11,
          content: `## Key points
- Start from the customer's words: ask the owner what customers say on calls and WhatsApp.
- Expand with Google autocomplete, "People also ask", related searches and Google Keyword Planner (free with a Google Ads account).
- Add location and language variants: city, area names, and Hinglish forms like "sasta" or "near me".
- Judge each keyword by intent, business value and how strong the current top results are, not by volume alone.
- Group keywords into clusters, and give each cluster one page.

## Transcript
Chalo, let's do keyword research for a real kind of client: a pest control company in Hyderabad. I don't open any paid tool first. I call the owner and ask, "What do customers say when they call you?" They say things like "cockroach control for flat", "termite treatment price", "pest control for restaurant". Those are gold.

Then I type each phrase into Google and note the autocomplete suggestions and the "People also ask" box. Then Keyword Planner for rough volumes. Volumes in India for local services look small, maybe 50 or 200 a month, but each search is someone ready to pay ₹1,500 to ₹5,000. That's why a "small" keyword can be worth a lot.

Finally, I group them. Termite keywords go to a termite page, cockroach keywords to a cockroach page, commercial keywords to a restaurant and office page. One cluster, one page. That map becomes the backbone of everything else we do.`,
        },
        {
          title: "On-page SEO checklist: titles, headings and content",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## What "on-page" covers

On-page SEO is everything on the page itself that helps Google and people understand it. Use this checklist for every important page.

### Title tag (the blue link in Google)
- 50 to 60 characters, main keyword near the start, city included for local pages.
- Write for clicks too. Compare:
  - Weak: \`Home | Sharma Dental\`
  - Better: \`Dental Clinic in Indore | Painless Root Canal | Sharma Dental\`

### Meta description
- About 150 characters that sell the click: services, proof, and a reason to act.
- Example: \`Root canal, braces and implants in Vijay Nagar. 4.8 stars from 600+ patients. Same-day appointments. Call or WhatsApp now.\`

### One H1, then clear H2s
- The H1 says what the page is: "Dental Clinic in Vijay Nagar, Indore".
- H2s cover what customers ask: treatments, prices, timings, location, FAQs.

### Content that answers real questions
- Prices or price ranges in ₹ (people search "root canal cost in Indore").
- Who does the work, years of experience, photos of the real clinic.
- An FAQ section built from "People also ask" questions.
- A clear call to action: Call, WhatsApp, or Book, visible on mobile without scrolling.

### URL, images and links
- Short URLs: \`/root-canal-treatment-indore\`, not \`/page?id=342\`.
- Compress images (WebP, under 200 KB) and write descriptive alt text.
- Link related pages to each other, for example from the blog post on tooth pain to the root canal page.

## Local signals on the page
Put the business name, address and phone (NAP) in the footer, exactly as it appears on Google Business Profile. Embed a Google Map on the contact page, and mention neighbourhood names naturally.

> **Tip:** Before rewriting anything, record each page's current title, meta description and H1 in a sheet with today's date. Clients love seeing a before-and-after table in the first monthly report.`,
        },
        {
          title: "Assignment: keyword map and on-page rewrite",
          type: "ASSIGNMENT",
          durationMinutes: 75,
          content: "This is the first half of a real SEO deliverable. Treat the business owner as your client.",
          assignment: {
            brief: `## Your task
Build a keyword map and on-page recommendations for one local business (your Module 1 practice business or any clinic, coaching centre, cafe or service company near you).

## Steps
1. **Collect 20-30 keywords** using the free workflow: owner or customer phrases, autocomplete, People also ask, related searches and Keyword Planner.
2. **Label each keyword** with intent (informational, commercial, transactional, navigational), rough monthly volume, and business value (high, medium, low).
3. **Cluster** keywords and assign each cluster to one existing or new page.
4. **Rewrite three key pages**: give the current and recommended title tag, meta description and H1, plus three specific content fixes per page.

## Deliverable
One Google Sheet (keyword map) and one Google Doc (on-page rewrite), both shared as "anyone with the link can view". Submit the Doc link with the Sheet linked inside it.`,
            rubric: [
              { criterion: "Keywords are relevant, local and labelled with intent and value", points: 30 },
              { criterion: "Clusters map cleanly to pages with no keyword competing on two pages", points: 25 },
              { criterion: "Rewritten titles, descriptions and H1s follow the checklist and read well", points: 30 },
              { criterion: "Content fixes are specific and written for a non-expert owner", points: 15 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
    {
      title: "Local SEO and Google Business Profile",
      lessons: [
        {
          title: "Google Business Profile: the fastest local win",
          type: "VIDEO",
          durationMinutes: 9,
          content: `## Key points
- Choose the most specific primary category; it is one of the strongest local ranking signals.
- Complete every field: hours, services with prices, attributes, service areas and a description written for customers.
- Real photos every month: exterior, interior, team and work. Avoid stock photos.
- Reviews matter for ranking and for clicks: ask every happy customer, and reply to every review.
- Weekly Google posts and accurate holiday hours show the business is active.

## Transcript
Most local clients I take on have a Google Business Profile that someone made five years ago and never touched. Wrong category, old phone number, three blurry photos. Fixing that alone often brings more calls within a few weeks.

Start with the category. A "Physiotherapist" is not the same as "Medical clinic". Pick the most specific one, then add secondary categories. Next, services with prices in rupees, hours, and real photos. Then reviews: we'll build a simple WhatsApp message the owner sends after every visit, with the direct review link.

And please reply to every review, even the angry ones. Calmly, politely, without sharing private details. Future customers read those replies more carefully than the reviews themselves.`,
        },
        {
          title: "Reviews, citations and neighbourhood pages",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## Reviews: a system, not luck

Most happy customers never leave a review because nobody asks them at the right moment. Build a simple workflow for the client:

1. Get the direct review link from Google Business Profile ("Ask for reviews").
2. Create a WhatsApp quick reply:
   > Thank you for visiting Apex Physio today, Ritu ji. If we helped, a short Google review would mean a lot to our small team: [link]
3. Send it the same day, when the experience is fresh.
4. Track review count and average rating weekly in a sheet.

Never buy reviews or offer discounts in exchange for 5 stars. It breaks Google's policies and can get the profile suspended.

## Citations: consistent NAP everywhere

A citation is any mention of the business name, address and phone (NAP) on another site. In India the important ones are Justdial, Sulekha, IndiaMART (for B2B), Practo (for doctors), Zomato and Swiggy (for restaurants), plus Facebook, Instagram and Apple Maps.

What matters is **consistency**. "Shop No. 4, MG Road" on one site and "4, Mahatma Gandhi Rd" on another, or an old phone number on Justdial, confuses both Google and customers. Your job:
- Make a citation sheet listing each site, the current NAP, and whether it matches.
- Fix mismatches and claim unclaimed listings.

## Neighbourhood and service-area pages

A business that serves several areas, like a home-cleaning company in Bengaluru, can build pages such as "Deep Cleaning in Whitefield" and "Deep Cleaning in HSR Layout". Each page must be genuinely useful: local photos, prices, team availability and reviews from that area. Copy-pasting the same text and swapping the area name produces thin pages Google ignores.

> **Tip:** Ask the owner for the five areas that bring the most revenue. Build pages for those first instead of for every pin code in the city.`,
        },
        {
          title: "Check-in: local SEO decisions",
          type: "QUIZ",
          durationMinutes: 6,
          content: "Test your judgement on Google Business Profile, reviews and citations.",
          quiz: {
            questions: [
              {
                prompt: "A bakery in Lucknow is listed under the category 'Store'. What is the best change?",
                options: ["Leave it, categories don't matter", "Set the primary category to 'Bakery' and add 'Cake shop' as secondary", "Set it to 'Restaurant'", "Delete the profile and start again"],
                correct: 1,
                explanation: "The most specific primary category is a strong local signal. Secondary categories cover related searches.",
              },
              {
                prompt: "A client suggests giving 10% off to customers who leave 5-star reviews. What do you advise?",
                options: ["Great idea, do it", "Offer 20% instead", "Don't: incentivised reviews break Google's policies. Ask every customer politely instead", "Only do it on weekends"],
                correct: 2,
                explanation: "Incentivised or fake reviews risk suspension. A consistent, polite request workflow is safe and effective.",
              },
              {
                prompt: "Justdial shows an old phone number for your client. Why fix it?",
                options: ["Inconsistent NAP confuses Google and sends customers to a dead number", "Justdial will fine the client", "It changes the website's design", "It doesn't matter"],
                correct: 0,
                explanation: "Consistent name, address and phone across the web builds trust with Google and stops lost calls.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Technical SEO, Reporting and Your First Client",
      lessons: [
        {
          title: "Technical SEO basics you can check without coding",
          type: "ARTICLE",
          durationMinutes: 11,
          content: `## The ten-point technical check

You don't need to be a developer to find most technical problems. Run these checks on any site:

1. **Indexing:** search \`site:example.in\` on Google. Are the important pages there? In Search Console, open Pages and read the "Why pages aren't indexed" reasons.
2. **Mobile:** open every key page on a phone. Text readable? Buttons easy to tap? No sideways scrolling?
3. **Speed:** run PageSpeed Insights on the homepage and one service page. Note the mobile Core Web Vitals (LCP, INP, CLS). Huge images and too many plugins are the usual culprits.
4. **HTTPS:** the padlock should show on every page, with no "Not secure" warnings.
5. **Sitemap:** \`/sitemap.xml\` exists and is submitted in Search Console.
6. **robots.txt:** \`/robots.txt\` doesn't block important folders by mistake (a common leftover from the developer's staging site).
7. **Broken links:** use a free crawler like Screaming Frog (500 URLs free) to find 404 pages and fix or redirect them.
8. **Duplicate pages:** \`http\`, \`https\`, \`www\` and non-\`www\` versions should all redirect to one version.
9. **Structured data:** a LocalBusiness schema with name, address, phone and hours helps Google understand a local business. Check with the Rich Results Test.
10. **Titles:** the crawler also flags missing or duplicate title tags.

## Writing it up for the client

Group findings by impact, not by order of discovery:
- **Fix now:** pages blocked from Google, site not mobile-friendly, broken contact form.
- **Fix this month:** slow images, missing schema, broken links.
- **Nice to have:** minor duplicate titles on old blog posts.

For anything that needs a developer, write the problem, the evidence (a screenshot) and the expected result. Clear tickets get fixed faster.

> **Tip:** Many WordPress sites in India run on cheap shared hosting with 15 plugins. Before blaming the theme, check image sizes. Converting the 4 MB homepage banner to a 150 KB WebP is often the biggest single speed win.`,
        },
        {
          title: "Monthly SEO reports clients actually read",
          type: "ARTICLE",
          durationMinutes: 9,
          content: `## Why reporting keeps clients

SEO results arrive slowly, so the monthly report is how a client knows the money is well spent. A clear one-page report is often the difference between a 3-month and a 12-month engagement.

## The one-page structure

**1. Headline results (top of the page)**
- Calls, direction requests and website clicks from Google Business Profile.
- Organic clicks and enquiries from Search Console and the contact form or WhatsApp button.
- Compare with last month and with the month before you started.

**2. Rankings for 10-15 priority keywords**
Show position this month, last month and change. Keep the list stable so trends are visible.

**3. Work done this month**
Five to eight bullets in plain language: "Rewrote the root canal page title and FAQ", "Got 14 new Google reviews (now 4.7 from 212)".

**4. Next month's plan**
Three to five priorities and anything you need from the client, such as new photos or developer time.

## Tools that are free
- Google Search Console: clicks, impressions, queries, indexing.
- Google Business Profile Performance: calls, directions, website clicks.
- Google Analytics 4: enquiries, if form submits and WhatsApp clicks are tracked as events.
- Looker Studio: a free dashboard that pulls Search Console and GA4 together.

## Talking about bad months
Traffic dips happen: festivals, exam seasons, Google updates. Explain the likely reason, show the longer trend, and say what you are doing about it. Clients forgive a dip; they don't forgive silence.

> **Tip:** Send the report on the same date every month with a two-line WhatsApp summary on top. Most owners read the WhatsApp message, not the PDF.`,
        },
        {
          title: "Pricing and pitching SEO as a beginner",
          type: "VIDEO",
          durationMinutes: 8,
          content: `## Key points
- Start with a paid audit (one-time) before asking for a monthly retainer.
- Price monthly local SEO by scope: number of pages, locations and reporting depth. Catalance's minimum for SEO clients is ₹7,000 a month.
- Put scope in writing: what you will do each month, what the client must provide, and what is not included.
- Use your course audit and before/after screenshots as portfolio proof.
- Under-promise on timelines: first movements often show in 6-12 weeks.

## Transcript
When you're new, the hardest part is the first client. My advice: don't sell "SEO". Sell a clear audit. Show the owner the screenshot of their competitor in the map pack and their own business missing. That one picture does more than any pitch deck.

Once they trust your audit, offer a monthly plan with a written scope: Google Business Profile management, two page improvements, review workflow, and a monthly report. Be specific, aur timeline realistic rakho. Never promise rankings.

On Catalance, SEO projects start at ₹7,000 a month, and projects come to verified students after they pass the course assessment. So your final project in this course is not just homework. It's the sample you'll show.`,
        },
        {
          title: "Check-in: technical SEO and reporting",
          type: "QUIZ",
          durationMinutes: 6,
          content: "Decide what to fix first and how to report it.",
          quiz: {
            questions: [
              {
                prompt: "robots.txt on a client's site contains 'Disallow: /'. What does this mean?",
                options: ["Nothing important", "Search engines are told not to crawl the whole site, which is urgent to fix", "The site is faster", "Only images are blocked"],
                correct: 1,
                explanation: "'Disallow: /' blocks crawling of every page. It is often left over from a staging site and must be fixed first.",
              },
              {
                prompt: "Which belongs in the headline section of a monthly report for a local clinic?",
                options: ["Number of plugins installed", "Calls, direction requests and enquiries compared with last month", "The colour of the website", "Your hours worked"],
                correct: 1,
                explanation: "Lead with the business results the owner cares about, then show rankings and work done.",
              },
              {
                prompt: "PageSpeed Insights shows a slow LCP on mobile and the homepage banner is 4 MB. What is the best first fix?",
                options: ["Change the domain", "Compress and convert the banner to WebP at a sensible size", "Add more keywords", "Remove the contact page"],
                correct: 1,
                explanation: "Oversized images are the most common cause of slow LCP and the easiest to fix.",
              },
            ],
          },
        },
      ],
    },
  ],
  finalAssessment: {
    brief: `**Client:** a local service business in an Indian city (clinic, coaching centre, salon, restaurant or home-services company) that gets few calls from Google.

**Your task**
- Run a full SEO audit: keyword map (25+ keywords with intent), on-page review of the three most important pages, Google Business Profile audit, citation check on at least five sites, and the ten-point technical check.
- Prioritise findings into "fix now", "this month" and "nice to have", with evidence screenshots.
- Write a 90-day plan with weekly tasks and the KPIs you will track (calls, direction requests, organic clicks, reviews, priority keyword positions).
- Add a one-page monthly report template filled with the business's current baseline numbers.

**Deliver:** a Google Doc or PDF link with the audit, plan and report template, plus the keyword sheet link. Write it for the owner, not for another SEO expert.`,
    allowedFormats: ["link", "text", "file"],
    criteria: [
      { id: "research", label: "Keyword research and intent", weight: 25, critical: true, guide: "Keywords are relevant and local, labelled by intent and value, and mapped to one page each." },
      { id: "audit", label: "Audit accuracy and evidence", weight: 25, critical: true, guide: "On-page, Google Business Profile, citation and technical findings are correct and backed by screenshots." },
      { id: "plan", label: "Prioritised 90-day plan", weight: 20, critical: false, guide: "Tasks are ordered by impact, realistic for 90 days and clear about who does what." },
      { id: "measurement", label: "KPIs and reporting", weight: 15, critical: false, guide: "Baseline numbers are recorded and the report template tracks business results, not just rankings." },
      { id: "communication", label: "Client-ready communication", weight: 15, critical: false, guide: "Plain language, no ranking guarantees, easy for a non-expert owner to act on." },
    ],
  },
};
