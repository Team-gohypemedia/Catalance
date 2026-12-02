/** UGC Marketing: Produce Creator Content That Sells — Learn & Earn course for the Catalance "UGC Marketing" service (ugc_marketing). */
export default {
  serviceKey: "ugc_marketing",
  slug: "ugc-marketing-creator-content",
  title: "UGC Marketing: Produce Creator Content That Sells",
  subtitle: "Brief creators, script hooks, shoot on a phone and test UGC videos for ads, social proof and websites",
  description:
    "UGC (user-generated content) is the creator-style video that D2C brands now run in most of their ads. Learn to plan UGC for paid ads, social proof and website pages, choose between real customers and professional creators, write briefs and scripts, handle usage rights and ASCI disclosure, and test variants so the brand learns what works.",
  level: "BEGINNER",
  languages: ["en", "hi"],
  cover: { from: "#EF4444", to: "#F59E0B", pattern: "waves" },
  mentorId: "m_6",
  durationDays: 18,
  outcome: "Plan, brief and deliver a tested set of UGC videos for a D2C brand.",
  whoFor: "Beginners who enjoy creating or managing short videos and want to run UGC projects for brands.",
  skills: ["UGC Strategy", "Creator Briefs", "Script Hooks", "Phone Videography", "Usage Rights", "ASCI Disclosure", "Creative Testing"],
  whatYouBuild: [
    "A UGC plan matching content to paid ads, social proof and website use",
    "A creator brief with three semi-scripted hook options",
    "Two UGC-style videos shot on a phone",
    "A usage-rights checklist and a variant testing plan",
  ],
  requirements: [
    "A smartphone with a decent camera",
    "CapCut or any basic video editor",
    "Comfort talking on camera, or a friend who is",
  ],
  modules: [
    {
      title: "UGC Fundamentals",
      lessons: [
        {
          title: "What UGC is and why brands pay for it",
          type: "VIDEO",
          durationMinutes: 8,
          isPreview: true,
          content: `## Key points
- UGC is content that looks and feels like a real person sharing their experience, not a polished brand ad.
- Brands use it in three places: paid ads, social proof on their pages, and website or product pages.
- It works because people trust people more than brands, when it is honest.
- A UGC project includes strategy, creators, briefs, production, rights and testing, not just "one video".
- Disclosure and honest claims are not optional in India.

## Transcript
Hi, I'm Farhan. I've edited for big YouTubers, and for the last three years I've also run UGC production for D2C brands, a Bengaluru coffee subscription, a Jaipur skincare label, a Mumbai pet food startup.

Open Instagram and count the ads that look like a friend talking to the camera: "Okay, I've been using this for two weeks and honestly..." That's UGC. Brands love it because it feels real, and it usually performs better than glossy studio ads for D2C products.

But UGC isn't just "make a video". The brand needs to know where the video will run, who should make it, what they say, whether they have the rights to use it in ads, and which version actually works. That full service is what you'll learn here.`,
        },
        {
          title: "Three uses: paid ads, social proof and website",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## Start with the purpose

When a brand asks for UGC, ask first: **where will this content live?** The answer changes everything about the brief.

## 1. Paid ads

UGC is now a standard ad format on Meta and YouTube.
- **Length:** 15-45 seconds, 9:16.
- **Structure:** hook in the first 2 seconds, problem, product in use, result, call to action.
- **Volume:** brands need many variants to test, so plan 5-10 videos or several hooks per video.
- **Rights:** the brand must have written permission to run the creator's face and voice in paid ads, for a defined period.

## 2. Social proof

These videos reassure people who are already considering the brand.
- **Where:** Instagram feed and highlights, WhatsApp catalogue, marketplace listings.
- **Style:** natural, unscripted reviews from real customers. Imperfect lighting is fine; honesty matters more.
- **Volume:** a steady stream, for example four reviews a month.

## 3. Website and product pages

- **Where:** product page galleries, landing pages, "as seen on customers" sections.
- **Style:** short (10-20 s), silent-friendly with captions, showing the product clearly in use.
- **Format:** often 4:5 or 1:1 to fit page layouts; compressed for fast loading.

## Matching content to the funnel

| Purpose | Funnel stage | Best style |
|---|---|---|
| Paid ads | Awareness to conversion | Semi-scripted, strong hook |
| Social proof | Consideration | Natural, real customers |
| Website | Conversion | Short demo with captions |

## Example plan

**Chai Point-style brand "Kadak Co."** (Pune, instant chai premix) wants more Meta sales and better reviews:
- 6 semi-scripted ad videos from 3 creators (2 hooks each).
- 8 natural reviews from real customers who get a free pack for honest feedback (with disclosure).
- 4 product-page clips showing "pour, stir, sip" in 15 seconds.

> **Tip:** Put the purpose, placement and number of videos in a one-page plan before you quote. Clients often say "UGC" but mean only ads, or only reviews; the plan makes the scope and price clear.

## What UGC is not

It is not fake reviews, scripted "customers" who never used the product, or paid content hidden as genuine opinion. Those damage the brand and break advertising rules.`,
        },
        {
          title: "Quiz: UGC basics",
          type: "QUIZ",
          durationMinutes: 5,
          content: `Check that you can match UGC to the brand's real goal.`,
          quiz: {
            questions: [
              {
                prompt: "A skincare brand wants more trust on its Instagram profile from people already considering it. Which UGC style fits best?",
                options: [
                  "Heavily scripted studio ads",
                  "Natural reviews from real customers who actually used the product",
                  "A celebrity endorsement",
                  "Stock footage with text",
                ],
                correct: 1,
                explanation: "Social proof works when it is genuinely from customers. Natural, honest reviews suit the consideration stage.",
              },
              {
                prompt: "Why do UGC ad projects usually include several videos or hooks?",
                options: [
                  "Creators insist on it",
                  "Ads need variants to test which one performs best",
                  "Meta rejects single videos",
                  "To fill the Instagram grid",
                ],
                correct: 1,
                explanation: "Performance ads depend on testing. Variants give the brand options to learn from.",
              },
              {
                prompt: "Which is NOT acceptable UGC practice?",
                options: [
                  "Giving a free product for an honest review with disclosure",
                  "Writing a hook for a creator who used the product",
                  "Presenting a paid actor who never used the product as a genuine customer",
                  "Captioning a customer's review",
                ],
                correct: 2,
                explanation: "Passing off paid, fake experiences as genuine is misleading and breaks advertising rules.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Creators, Briefs and Scripts",
      lessons: [
        {
          title: "Real customers, pro creators or both",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## Two kinds of creators

**Real customers**
- Most authentic, best for social proof.
- Inconsistent quality; you may need to guide them on light and framing.
- Usually rewarded with a free product, a discount or a small fee.

**Professional UGC creators**
- People who make creator-style videos for brands as a job. They know hooks, lighting and delivery.
- Faster and more consistent, best for paid ads.
- Typical Indian rates (late 2026) vary widely, from about ₹1,500 to ₹10,000+ per video depending on experience, language and usage rights.

Most brands use **a mix**: pros for ads, customers for reviews.

## Finding creators

- **Customers:** post-purchase WhatsApp message, insert cards in the box ("Send us a 30-second video, get ₹200 off your next order"), or reviewers who left 5-star reviews.
- **Pro creators:** Instagram search by niche and city, UGC creator communities, platforms and agencies, and referrals.

## Vetting checklist

Before you hire a creator, check:
1. **Sample videos:** natural on camera? Clear audio?
2. **Fit:** does their look, language and age match the persona? A Tamil-speaking mother in Chennai for a baby food brand in the South, for example.
3. **Language:** Hindi, English, Hinglish, Tamil, Bengali; many brands need regional versions.
4. **Reliability:** do they reply quickly and meet deadlines?
5. **Product use:** can they really use the product? For skincare, check skin type and allergies.

## Diversity and representation

Show the range of people who actually buy the product: different skin tones, body types, ages and regions. It's good ethics and it often widens the audience.

> **Tip:** Keep a simple creator sheet in Google Sheets: name, city, languages, niche, rate, sample links, rights agreed, last project, quality score. After three projects this sheet is your most valuable asset.

## Paying creators

Pay through UPI or bank transfer with an invoice. Agree in writing on the fee, number of videos, revisions, deadline and usage rights before the product is shipped.`,
        },
        {
          title: "Writing the UGC brief: scripted, semi-scripted or natural",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Three script styles

| Style | What the creator gets | Best for |
|---|---|---|
| Fully scripted | Exact lines to say | Regulated claims, precise offers |
| Semi-scripted | Hook options, key points, a call to action; own words for the rest | Most paid ads |
| Natural | Questions to answer, no lines | Genuine reviews and social proof |

Semi-scripted usually wins: the creator sounds real, and the brand's key message is still there.

## What goes in the brief

1. **Brand and product:** one paragraph, plus the product link.
2. **Purpose and placement:** "Meta ads, 9:16, 30 seconds."
3. **Audience:** the persona, in one or two lines.
4. **Key messages (max 3):** for example "dissolves in 10 seconds", "no added sugar option", "₹12 per cup".
5. **Hook options:** three to five lines to open with.
6. **Must show:** product close-up, the product in use, the result.
7. **Do not say:** unprovable claims, competitor names, medical promises.
8. **Technical specs:** vertical, 4K or 1080p, natural light, no background music, a few seconds of silence at the start and end.
9. **Deliverables and deadline:** number of videos, raw clips, revisions, date.
10. **Disclosure:** how the partnership will be labelled.

## Writing hooks

Good UGC hooks sound like a person, not a brand:
- **Problem:** "I was spending ₹40 on office chai that tasted like hot water."
- **Curiosity:** "This ₹12 sachet replaced my morning chai stall."
- **Result:** "Two weeks of this and my evening slump is gone." (only if true and allowed)
- **Objection:** "I thought instant chai would taste fake. I was wrong."

Write hooks in the creator's language: Hinglish for many metro audiences, regional languages where the brand sells.

## Example semi-scripted outline

- Hook (choose one of three).
- Show the sachet, tear and pour (close-up).
- Say in your own words how it tastes compared with your usual chai.
- Mention one key message: ₹12 per cup.
- Close: "Link in bio" or "Tap Shop now".

> **Tip:** Ask creators to record every hook option in one sitting. One shoot then gives you three or four ad variants for testing at no extra production cost.

## Review before shooting

Send the brief to the client for approval, then to the creator. Changes after filming cost everyone time.`,
        },
        {
          title: "Assignment: UGC plan and creator brief",
          type: "ASSIGNMENT",
          durationMinutes: 60,
          content: `Write the planning documents a brand would pay for before any video is shot.`,
          assignment: {
            brief: `## Your task
Pick a real or realistic Indian D2C product (a snack, skincare, a gadget accessory, a home product). Plan its UGC.

## Steps
1. Write a one-page UGC plan: purpose (ads, social proof, website), number of videos and creator mix.
2. Write a semi-scripted creator brief using the 10-point structure from this module.
3. Write five hook options in the audience's language.
4. List three "do not say" claims and why.

## Deliverable
Paste the plan, brief and hooks as text (or share a Google Doc link).`,
            rubric: [
              { criterion: "Plan matches content to purpose and placement clearly", points: 25 },
              { criterion: "Brief is complete, specific and easy for a creator to follow", points: 30 },
              { criterion: "Hooks sound natural and fit the audience", points: 25 },
              { criterion: "Claims guidance is honest and compliant", points: 20 },
            ],
            submissionType: "TEXT",
          },
        },
      ],
    },
    {
      title: "Producing UGC That Performs",
      lessons: [
        {
          title: "Formats that work: unboxing, review, problem-solution, demo",
          type: "VIDEO",
          durationMinutes: 9,
          content: `## Key points
- Four reliable formats: unboxing, honest review, problem-solution and demo or tutorial.
- Choose the format by product: demos for gadgets, before-and-after only where allowed and true, reviews for food and beauty.
- The first two seconds must show a face, the product or the problem.
- Capture extra B-roll: close-ups, hands, product in context.
- Shoot more than you need: several hooks, two endings.

## Transcript
After editing hundreds of UGC ads, I see the same four formats win again and again. Unboxing: the excitement of opening, great for gifting and premium packaging. Review: "I've used this for two weeks, here's the truth". Problem-solution: show the problem first, then the product fixing it. Demo: how to use it, step by step.

Har product ke liye format alag hoga. A phone stand? Demo. A protein bar? Review and taste reaction. A stain remover? Problem-solution, but only show results the product really gives.

When I brief creators, I always ask for extra B-roll: close-ups of the product, hands opening it, the product on a kitchen counter or office desk. That B-roll is what lets an editor make five variants from one shoot.`,
        },
        {
          title: "Shooting UGC on a phone: light, sound and framing",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## The goal: natural, but clear

UGC should feel like a real person, not a studio. But viewers still need to see the product and hear every word. Aim for "good phone video", not "bad phone video".

## Light

- Face a window during the day. Soft daylight is the best free light.
- Avoid overhead tube lights alone; they create dark eye shadows.
- Don't stand with a window behind you; you'll become a silhouette.
- A ₹1,500-2,500 ring light or small LED panel helps for evening shoots.

## Sound

- Record in a quiet room, away from traffic, pressure cookers and fans.
- Soft furnishings (curtains, a bed, a sofa) reduce echo.
- A clip-on lavalier mic (around ₹500-2,000) makes a big difference.
- Pause for two seconds before and after speaking; it makes editing easier.

## Framing

- Shoot **vertical (9:16)**, phone at eye level, ideally on a tripod or stack of books.
- Frame from mid-chest up for talking parts.
- Keep the product close to the camera when showing it, and hold it still for two seconds.
- Use the rear camera if someone can help; it's usually better than the selfie camera.
- Clean the lens with a soft cloth before every shoot.

## Settings

- 1080p or 4K at 30 fps.
- Lock focus and exposure by tapping and holding on the face (most phones support this).
- Turn off beauty filters unless the brand asks for them; for skincare, filters can make the content misleading.

## Shot list for one UGC video

1. Three hook takes (different lines).
2. Main talking part, in short sections.
3. Product close-ups: packaging, texture, label.
4. In-use shots: pouring, applying, wearing, plugging in.
5. Reaction or result shot.
6. Two endings: "link in bio" and "tap Shop now".

> **Tip:** Ask creators to send raw clips as well as an edited version. Raw clips let the brand's editor build new hooks and variants months later, which is often where the real value is.

## Delivery

Ask for originals via Google Drive, not WhatsApp, so quality isn't compressed.`,
        },
        {
          title: "Quiz: production",
          type: "QUIZ",
          durationMinutes: 6,
          content: `Make the production calls that decide whether a UGC video is usable.`,
          quiz: {
            questions: [
              {
                prompt: "A creator's video has great energy but the window is behind them and their face is dark. What is the fix for the reshoot?",
                options: ["Add a filter", "Face the window so light falls on the face", "Shoot at night", "Use the zoom"],
                correct: 1,
                explanation: "Light should fall on the face. Backlighting creates a silhouette.",
              },
              {
                prompt: "Which format suits a phone tripod accessory best?",
                options: ["Celebrity testimonial", "Demo showing setup and use", "Unboxing only", "Text-only post"],
                correct: 1,
                explanation: "Functional products sell best when people see exactly how they work.",
              },
              {
                prompt: "Why ask creators for raw clips and extra B-roll?",
                options: [
                  "To check their honesty",
                  "So editors can build new hooks and variants later",
                  "Because Meta requires raw files",
                  "To reduce the creator's fee",
                ],
                correct: 1,
                explanation: "Raw footage and B-roll multiply the number of variants from one shoot.",
              },
              {
                prompt: "A skincare creator uses a heavy beauty filter while showing results. What is the issue?",
                options: [
                  "None, it looks nicer",
                  "It can misrepresent the product's results, which is misleading",
                  "Filters are banned on Instagram",
                  "It increases file size",
                ],
                correct: 1,
                explanation: "Filters that change the very result being claimed make the content misleading.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Rights, Compliance and Testing",
      lessons: [
        {
          title: "Usage rights, agreements and ASCI disclosure",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Usage rights: who can use the video, where, and for how long

A creator owns their face, voice and content. The brand needs written permission to use it. Agree these points before the product ships:

- **Placement:** organic social only, or also paid ads, website, marketplaces, offline (in-store screens)?
- **Duration:** 3, 6 or 12 months, or perpetual (usually costs more).
- **Whitelisting / partnership ads:** can the brand run ads from the creator's handle? This needs specific permission.
- **Edits:** can the brand cut, re-caption or combine the video with other footage?
- **Exclusivity:** can the creator work with competitors during the period?

## A simple written agreement

For small projects, a one-page agreement or even a detailed email confirmed by the creator is better than nothing. Include: names, deliverables, deadlines, fee, payment terms, usage rights, revisions, disclosure, and what happens if either side cancels. For bigger projects, the brand's legal team should review.

## ASCI disclosure

In India, the Advertising Standards Council of India (ASCI) guidelines on influencer advertising require clear disclosure when there is a material connection with the brand: payment, free products, discounts or any other benefit.

- Use clear labels like **#ad**, **#collab**, **#sponsored** or **#partnership**, placed upfront where people will see them, not hidden among many hashtags.
- Use the platform's paid partnership tool where available.
- For videos, disclosure should be visible in the video too, not only in the caption.
- Creators should have actually used the product before reviewing it.

## Honest claims

- Health, finance, skincare and food claims need evidence.
- Results ("removed my tan in 7 days") must be true and typical, or clearly not presented as typical.
- Don't let creators promise what the brand can't prove.

> **Tip:** Keep a "rights tracker" sheet: video, creator, placements allowed, start date, end date. Set a reminder a week before rights expire so the brand pauses or renews the ad.

## Consumer protection

India's consumer protection rules on misleading advertisements apply to endorsements too. Brands and endorsers can both be held responsible. Your job is to keep the content honest and disclosed.`,
        },
        {
          title: "Testing variants and reading results",
          type: "VIDEO",
          durationMinutes: 9,
          content: `## Key points
- Test one thing at a time: hook, creator, format or offer.
- Look at hook rate (3-second views / impressions) and hold rate (views past 15 seconds) to judge the opening and the body.
- Judge winners on cost per purchase or lead, not likes.
- Give each test enough spend and time before deciding.
- Turn insights into the next brief.

## Transcript
UGC ka asli game testing hai. Say we have three creators and three hooks each. We don't launch all nine with different offers and different landing pages, because then we learn nothing. We change one thing at a time.

I look at two numbers first. Hook rate: what percentage of people who saw the ad watched three seconds. That tells me if the opening works. Hold rate: how many watched past fifteen seconds. That tells me if the body works. Then the real decision: cost per purchase or cost per lead, from the media buyer's report.

Then I close the loop. If "problem" hooks beat "curiosity" hooks for a snack brand, the next brief asks every creator for three problem hooks. That's how a UGC service gets better every month.`,
        },
        {
          title: "Quiz: rights and testing",
          type: "QUIZ",
          durationMinutes: 6,
          content: `Check the rules and numbers that protect the brand and improve results.`,
          quiz: {
            questions: [
              {
                prompt: "A brand wants to run a creator's organic review as a paid ad. What do they need first?",
                options: [
                  "Nothing, it's already public",
                  "Written permission covering paid ads, duration and placements",
                  "A higher follower count",
                  "A new caption",
                ],
                correct: 1,
                explanation: "Paid usage is a separate right. Agree placement and duration in writing.",
              },
              {
                prompt: "Where should a sponsored disclosure like #ad appear on a creator's Reel?",
                options: [
                  "Hidden at the end of 30 hashtags",
                  "Clearly upfront in the caption and visible in the video, using the platform's partnership label where available",
                  "Only in the creator's bio",
                  "It is not needed if the product was free",
                ],
                correct: 1,
                explanation: "ASCI expects prominent, upfront disclosure for any material connection, including free products.",
              },
              {
                prompt: "Hook rate is high but hold rate is very low. What does it suggest?",
                options: [
                  "The opening works but the middle loses people",
                  "The opening is the problem",
                  "The offer is too cheap",
                  "The ad is perfect",
                ],
                correct: 0,
                explanation: "People stop for the hook but leave during the body; tighten the middle or show the product sooner.",
              },
            ],
          },
        },
        {
          title: "Assignment: two UGC videos and a test plan",
          type: "ASSIGNMENT",
          durationMinutes: 90,
          content: `Produce UGC and plan how the brand will learn from it.`,
          assignment: {
            brief: `## Your task
Using the brief from Module 2, produce UGC for the product.

## Steps
1. Shoot two 20-40 second UGC videos on a phone (you or a friend on camera), each with a different hook.
2. Edit with captions inside safe zones and a clear call to action.
3. Add disclosure as you would for a real paid collaboration.
4. Write a usage-rights summary (placements, duration, edits allowed).
5. Write a test plan: what you test, which metrics, and how you'll pick the winner.

## Deliverable
A Google Drive link with both videos and a doc containing the rights summary and test plan.`,
            rubric: [
              { criterion: "Videos feel natural, with strong hooks and clear product use", points: 30 },
              { criterion: "Good light, clear audio, captions and correct 9:16 export", points: 25 },
              { criterion: "Disclosure and usage rights are correct and complete", points: 25 },
              { criterion: "Test plan isolates variables and uses the right metrics", points: 20 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
  ],
  finalAssessment: {
    brief: `**Client:** Nimbu Fresh, a Hyderabad D2C brand selling natural kitchen cleaners, wants UGC for Meta ads and its product page.

**Your task**
- Write a UGC plan (purpose, placements, number of videos, creator mix).
- Write a semi-scripted creator brief with five hooks and a "do not say" list.
- Produce two UGC videos on a phone with captions and disclosure.
- Write a usage-rights summary and a variant testing plan.

**Deliver:** a Google Drive link with the videos and a Google Doc with the plan, brief, rights summary and test plan, plus a 150-300 word note on your choices.`,
    allowedFormats: ["link", "text", "file"],
    criteria: [
      { id: "strategy", label: "Fits the brief and audience", weight: 25, critical: false, guide: "Plan and brief match purpose, placement and the target customer." },
      { id: "craft", label: "Video and hook quality", weight: 30, critical: false, guide: "Natural delivery, strong hooks, clear product use, clean light, audio and captions." },
      { id: "compliance", label: "Honest claims, disclosure and rights", weight: 25, critical: true, guide: "No unprovable claims; ASCI-style disclosure; usage rights clearly defined." },
      { id: "measurement", label: "Testing plan", weight: 20, critical: false, guide: "Tests one variable at a time and judges winners on cost per result." },
    ],
  },
};
