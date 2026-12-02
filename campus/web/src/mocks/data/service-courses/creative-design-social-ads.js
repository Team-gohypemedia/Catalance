/** Creative & Design: Social Media and Ad Creatives That Convert — Learn & Earn course for the Catalance "Creative & Design" service (creative_design). */
export default {
  serviceKey: "creative_design",
  slug: "creative-design-social-ads",
  title: "Creative & Design: Social Media and Ad Creatives That Convert",
  subtitle: "Design social posts, ad creatives and print collaterals in Canva and Figma, to spec and on deadline",
  description:
    "Learn the everyday design work Indian brands order most: social media creatives, ad creatives in every Meta and Google size, and marketing collaterals like flyers, menus and brochures. You will design from real-style briefs, batch variants quickly, and export files that pass ad review and print correctly.",
  level: "BEGINNER",
  languages: ["en", "hi"],
  cover: { from: "#C026D3", to: "#F97316", pattern: "dots" },
  mentorId: "u_mentor",
  durationDays: 18,
  outcome: "Design an on-brand set of social posts, ad creatives and a print flyer from a client brief.",
  whoFor: "Beginners with a laptop who want to design social and ad creatives for local brands and D2C businesses.",
  skills: ["Layout & Hierarchy", "Canva", "Figma", "Social Media Creatives", "Ad Creatives", "Print Collaterals", "Export Specs"],
  whatYouBuild: [
    "A set of six on-brand Instagram posts and a carousel",
    "Ad creatives in 1:1, 4:5 and 9:16 with three headline variants",
    "A print-ready A5 flyer or restaurant menu with bleed",
    "A reusable Canva template kit for a client",
  ],
  requirements: [
    "A laptop with internet (Canva free and Figma free are enough)",
    "No design experience needed",
    "An eye for posts and ads you see every day",
  ],
  modules: [
    {
      title: "Design Foundations for Marketing",
      lessons: [
        {
          title: "What brands actually order from a designer",
          type: "VIDEO",
          durationMinutes: 7,
          isPreview: true,
          content: `## Key points
- Most creative work is social creatives, ad creatives and marketing collaterals, often all three for one launch.
- Clients judge you on three things: on-brand, on-message and on-time.
- Every creative has one job: one message and one action.
- Canva is fast for templates clients can edit; Figma is better for precise layouts and large batches.
- Good briefs save you rework: always ask for the goal, size list, copy and deadline.

## Transcript
Hi, I'm Priya. I've been a product designer for seven years, and through most of that time I've also freelanced on marketing creatives, Diwali campaigns for a Chennai saree store, launch ads for a Bengaluru coffee brand, menus for cloud kitchens. That's the work you'll learn here.

When a business orders "creatives", they usually mean three buckets. Social media posts and carousels. Ad creatives in many sizes, because Meta and Google need different shapes. And print collaterals: flyers, brochures, menus, standees. Same brand, very different specs.

Before you design anything, get the brief: what is the goal, who sees it, which sizes, what copy, and by when. Brief clear hai toh aadha kaam ho gaya.`,
        },
        {
          title: "Hierarchy, contrast and one clear message",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## The three-second test

People scroll past a post in under three seconds. In that time they should understand **what it is** and **what to do**. Design every creative with a clear order of reading:

1. **Hook:** the biggest element, usually an image or a short headline ("Flat 30% off this Diwali").
2. **Support:** one line that adds detail ("On all silk sarees till 2 Nov").
3. **Action:** a clear call to action ("Order on WhatsApp", "Shop now").
4. **Brand:** logo, small, consistent position.

If everything is big and bold, nothing is.

## Contrast

Contrast creates hierarchy. Use it on purpose:
- **Size:** headline at least twice the size of supporting text.
- **Weight:** bold headline, regular body.
- **Colour:** dark text on light background (or the reverse). Avoid text on busy photos without an overlay.
- **Space:** empty space around the headline makes it louder than any effect.

## Alignment and grids

Pick one alignment (left or centre) and stick to it. Keep consistent margins, for example 64 px on a 1080 px post. Line up the edges of text, logo and buttons. Misaligned elements are the most common reason a design "feels off" to clients who can't say why.

## Text on images

Indian festive creatives often use rich photos with lots of colour. To keep text readable:
- Add a solid or gradient band behind text.
- Place text in calm areas of the photo (sky, wall, table).
- Keep a maximum of about 20 words on an ad creative.

## Real example

A Kochi bakery's Christmas post said: "Plum cakes, cupcakes, cookies, brownies, now available, order today, free delivery above ₹999, call us." Everything was the same size. The redesign: a big photo of the plum cake, headline "Kerala plum cake is back", one line "Free delivery above ₹999", and a "Order on WhatsApp" button. Same content, clearer job.

> **Tip:** Before you send a design, shrink it to phone size on your screen and look away for three seconds. If you can't say the message from memory, simplify it.`,
        },
        {
          title: "Quiz: layout basics",
          type: "QUIZ",
          durationMinutes: 5,
          content: `Check your eye for hierarchy and clarity in everyday creatives.`,
          quiz: {
            questions: [
              {
                prompt: "A gym's offer post has 6 lines of text in the same size and weight. What is the first fix?",
                options: [
                  "Add more colours",
                  "Create hierarchy: one large hook, one supporting line, one clear call to action",
                  "Add a second logo",
                  "Use a fancier font",
                ],
                correct: 1,
                explanation: "Without hierarchy the eye doesn't know where to start. Size and weight differences create reading order.",
              },
              {
                prompt: "Headline text placed over a busy wedding photo is hard to read. What works best?",
                options: [
                  "Make the text smaller",
                  "Add a solid or gradient band behind the text, or move it to a calm area",
                  "Add a drop shadow to every word",
                  "Use red text",
                ],
                correct: 1,
                explanation: "An overlay or calm area keeps contrast high without hiding the photo.",
              },
              {
                prompt: "What should every marketing creative have?",
                options: [
                  "As many offers as possible",
                  "One message and one action",
                  "At least three fonts",
                  "A full address and GST number",
                ],
                correct: 1,
                explanation: "Each creative has one job. Extra offers dilute it.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Social Media Creatives",
      lessons: [
        {
          title: "Formats: posts, carousels, stories and LinkedIn",
          type: "ARTICLE",
          durationMinutes: 11,
          content: `## Sizes you will use every week

| Format | Size (px) | Notes |
|---|---|---|
| Instagram feed post | 1080 x 1350 (4:5) | Takes more screen space than square |
| Square post | 1080 x 1080 | Still common, works on Facebook |
| Story / Reel cover | 1080 x 1920 (9:16) | Keep text inside the middle 1080 x 1420 safe zone |
| LinkedIn post | 1200 x 1200 or 1080 x 1350 | Cleaner, more professional tone |
| YouTube thumbnail | 1280 x 720 | Big face, 3-4 words |

## Carousels that get saved

Carousels are the highest-saving format on Instagram for education and product brands. Structure:
1. **Slide 1:** a hook that promises value ("5 sarees every bride's mother needs").
2. **Slides 2-6:** one idea per slide, same layout, numbered.
3. **Last slide:** a call to action ("Save this", "DM us 'SAREE' for the catalogue").

Keep a consistent grid so the swipe feels smooth. Continuous backgrounds that flow across slides look premium but take longer; quote for it.

## The grid view

Clients look at their profile grid, not single posts. Plan in rows of three:
- Alternate photo-heavy and text-heavy posts.
- Use the brand palette consistently.
- Avoid three offer posts in a row.

## Festive calendar

Indian brands plan around festivals and sale days: Republic Day, Holi, Ramzan, Akshaya Tritiya, Independence Day, Raksha Bandhan, Onam, Navratri, Diwali, Christmas, and regional new years. Build a template per festival in advance so you are not designing at midnight before Diwali.

> **Tip:** Ask clients for their sale and festival calendar in the first week. Offering a "festive pack" of six pre-designed templates is an easy upsell that also saves you rush jobs.

## Copy is part of design

Push back politely on long text. If a client sends a paragraph, suggest moving details to the caption and keeping only the headline and action on the creative.`,
        },
        {
          title: "Canva and Figma workflows for client work",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## When to use which

- **Canva:** best when the client's team will edit later. Brand Kits, locked elements and easy sharing make it ideal for template packs.
- **Figma:** best for precise layouts, components and producing many sizes at once. Free plan is enough to start.

Many freelancers design the master in Figma, then build editable templates in Canva for the client.

## Setting up a brand kit

In Canva (Brand Kit) or Figma (styles), save:
- Logo variants (colour, white, black).
- Brand colours with HEX codes.
- Fonts for headings and body.

Never pick colours by eye from a screenshot. Ask for the brand guidelines or HEX codes.

## Components and auto layout in Figma

- Make a **component** for the logo block, the CTA button and the price tag.
- Use **auto layout** for buttons and text blocks, so changing "Order now" to "Book a free trial" resizes the button automatically.
- Use **frames** named by size: \`Post 4x5\`, \`Story 9x16\`.

When the client changes the offer from 30% to 40%, you edit one component and every size updates.

## Naming and versions

Name files like this: \`brand_campaign_format_version\`, for example \`zaika_diwali_story_v2.png\`. Keep a "Final" folder separate from work in progress. Clients often forward files to agencies; clear names make you look professional.

## Fonts and images legally

- Use fonts from Google Fonts or Canva's licensed library.
- Use the client's own photos, licensed stock (Canva Pro, Unsplash, Pexels) or AI images only if the client agrees. Never lift images from Google search or Pinterest.

> **Tip:** Lock background and logo elements in Canva templates before sharing. Clients will still change text and photos, but they won't accidentally move the logo or delete the brand colours.

## Sharing for feedback

Share a view link in Figma or Canva and ask for comments directly on the design. Feedback on WhatsApp voice notes gets lost; comments pinned to the design don't.`,
        },
        {
          title: "Assignment: an on-brand social set",
          type: "ASSIGNMENT",
          durationMinutes: 75,
          content: `Design a set of social creatives for a real or practice local brand.`,
          assignment: {
            brief: `## Your task
Design a week of social creatives for a local business (a cafe, salon, boutique, coaching centre or clinic).

## Steps
1. Set up a brand kit: logo, 3-5 colours, 2 fonts.
2. Design four feed posts (1080 x 1350) with mixed content: offer, product, testimonial, tip.
3. Design one five-slide carousel with a hook and a call to action.
4. Design one story (1080 x 1920) inside the safe zone.
5. Show a 3 x 3 grid preview with your posts in it.

## Deliverable
A view-only Canva or Figma link with all designs and the grid preview. Add a short note on the brand choices you made.`,
            rubric: [
              { criterion: "Clear hierarchy: each creative has one message and one action", points: 30 },
              { criterion: "Consistent use of brand colours, fonts and layout", points: 25 },
              { criterion: "Correct sizes and safe zones for each format", points: 25 },
              { criterion: "Grid preview looks balanced and the carousel flows", points: 20 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
    {
      title: "Ad Creatives",
      lessons: [
        {
          title: "Ad creatives that stop the scroll",
          type: "VIDEO",
          durationMinutes: 9,
          content: `## Key points
- An ad creative competes with friends' photos and Reels, so the first visual must stop the thumb.
- Show the product in use, the result or a clear offer within the first glance.
- Brands test creatives: deliver variants (visual, headline, format), not one "perfect" design.
- Keep text short; Meta still shows ads with lots of text to fewer people in practice.
- Every variant needs a clear name so the media buyer can read results.

## Transcript
Ads are different from organic posts. Nobody followed this brand, so you get maybe one second. What stops the scroll? A face, a product in hand, a bold price, a before-and-after. What doesn't? A logo in the centre and "Welcome to our store".

The other big difference is testing. A media buyer will run three to six creatives and keep the winner. So don't sell one design, sell a set: same offer, different hooks. For a Jaipur jewellery brand we ran "Under ₹999", "Handmade in Jaipur", and a customer photo, and the customer photo beat the others by a wide margin. Hum guess nahi karte, test karte hain.

Name your files so results are readable: brand, offer, hook, format. That small habit makes ad managers want to work with you again.`,
        },
        {
          title: "Meta and Google ad sizes, safe zones and policies",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Meta (Facebook and Instagram)

| Placement | Ratio | Size (px) |
|---|---|---|
| Feed | 4:5 or 1:1 | 1080 x 1350 / 1080 x 1080 |
| Stories and Reels | 9:16 | 1080 x 1920 |
| Right column / some placements | 1.91:1 | 1200 x 628 |

For 9:16, keep text and logos out of the top 14% and bottom 20%, where the profile name and buttons cover them.

## Google

- **Responsive display ads:** upload a landscape 1200 x 628, a square 1200 x 1200 and logos (1200 x 1200 and 1200 x 300). Google mixes them automatically, so each image must work alone.
- **Performance Max:** needs the same image sets plus portrait 960 x 1200, and short and long headlines written separately.
- **YouTube thumbnail / video cover:** 1280 x 720.

Keep files under the size limit (generally 5 MB for images) and export as JPG or PNG.

## Policies to respect

Ads get rejected or accounts get restricted when creatives break rules. Watch for:
- **Before-and-after claims** for weight loss, skin or hair, which are restricted.
- **Personal attributes:** "Are you diabetic?" style copy is not allowed on Meta.
- **Misleading buttons:** fake play buttons or fake notification badges.
- **Unprovable claims:** "Best in India", "Guaranteed results", "100% cure". India's ASCI code also expects claims to be honest and backed by evidence.
- **Trademarks and celebrities** you have no rights to.

## The variant matrix

For one campaign, produce a matrix:

| | Hook A: price | Hook B: benefit | Hook C: social proof |
|---|---|---|---|
| 4:5 | A-45 | B-45 | C-45 |
| 9:16 | A-916 | B-916 | C-916 |
| 1:1 | A-11 | B-11 | C-11 |

Nine creatives from one design system. In Figma, components make this an hour of work instead of a day.

> **Tip:** Agree the variant count in your quote, for example "3 hooks x 3 sizes = 9 creatives, one revision round". Clients often expect "just resize it" to be free; the matrix makes the work visible.`,
        },
        {
          title: "Quiz: ad creatives",
          type: "QUIZ",
          durationMinutes: 6,
          content: `Make the calls a media buyer will expect from you.`,
          quiz: {
            questions: [
              {
                prompt: "A skincare client wants a 9:16 story ad with the offer text at the very bottom. What is the problem?",
                options: [
                  "Nothing, the bottom is the most visible area",
                  "The bottom area is covered by buttons and captions; move key text into the safe zone",
                  "9:16 is not allowed for skincare",
                  "Text must always be at the top",
                ],
                correct: 1,
                explanation: "Story and Reel placements overlay UI at the top and bottom. Keep key text inside the safe zone.",
              },
              {
                prompt: "A client asks for \"Lose 10 kg in 10 days, guaranteed\" on an ad creative. What do you do?",
                options: [
                  "Design it exactly as asked",
                  "Explain it will likely be rejected and breaks honest-advertising rules, and suggest a truthful benefit line",
                  "Make the text smaller so reviewers miss it",
                  "Put the claim in the image instead of the text",
                ],
                correct: 1,
                explanation: "Unprovable health claims break Meta policy and the ASCI code. Offer a compliant alternative.",
              },
              {
                prompt: "Why deliver several hooks instead of one polished ad?",
                options: [
                  "To charge more without reason",
                  "Media buyers test variants and keep the best performer",
                  "Meta requires at least nine creatives",
                  "So the client can choose their favourite colour",
                ],
                correct: 1,
                explanation: "Performance marketing depends on testing; variants are what make testing possible.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Collaterals, Batching and Delivery",
      lessons: [
        {
          title: "Flyers, menus and brochures that print right",
          type: "ARTICLE",
          durationMinutes: 11,
          content: `## Print is not a big screen

Print collaterals fail for technical reasons more than design reasons. Learn the basics:

- **Size:** A4 (210 x 297 mm), A5 (148 x 210 mm), DL (99 x 210 mm) for flyers. Menus are often A4 folded or custom.
- **Bleed:** extend background colours and images 3 mm beyond the trim line.
- **Safe margin:** keep text at least 5 mm inside the trim line.
- **Resolution:** images at 300 DPI at the final printed size.
- **Colour:** export as CMYK PDF when the printer asks; bright RGB colours can print dull.
- **Fonts:** outline text or embed fonts in the PDF.

## Restaurant menus

A cloud kitchen in Hyderabad or a dhaba in Ludhiana has the same menu problem: too many items. Help with structure:
- Group items into clear sections (Starters, Biryani, Breads, Desserts).
- Put best sellers and high-margin dishes at the top right of a spread and mark them.
- Show veg and non-veg symbols correctly (green and brown/red marks as used on Indian packaged food).
- Align prices in one column without the ₹ symbol on every line if space is tight; state "All prices in ₹, GST extra" or "inclusive of GST" as the client confirms.

## Brochures

For a tri-fold brochure:
1. Front panel: brand, a strong image and one promise.
2. Inside panels: services, proof (photos, numbers, testimonials), process.
3. Back panel: contact, address, map QR code, WhatsApp number.

Add a QR code that opens WhatsApp or a Google Maps location. Test-scan it from 30 cm before sending.

## Working with the local printer

Call or message the printer the client uses. Ask: paper size, GSM, finish (matte or gloss), file format and whether they need bleed and crop marks. Five minutes on the phone avoids a reprint at the client's cost.

> **Tip:** Print one copy at home or a nearby xerox shop at actual size before sending. Text that looks fine on a 27-inch monitor is often too small on paper.`,
        },
        {
          title: "Batching variants and exporting to spec",
          type: "VIDEO",
          durationMinutes: 8,
          content: `## Key points
- Build one master design, then derive every size from components.
- Export in the right format: PNG for text-heavy graphics, JPG for photos, PDF for print.
- Name files consistently: brand_campaign_hook_format_version.
- Deliver in a structured Drive folder with a short delivery note.
- Agree revision rounds before you start and log feedback in one place.

## Transcript
Let me show you how I turn one approved design into twenty files in an hour. The master is a 4:5 post built with components: logo block, headline, price tag, button. I duplicate the frame into 9:16 and 1:1, and only rearrange, never redesign.

Export is where beginners lose marks. Photos as high-quality JPG, graphics with text as PNG, print as PDF with bleed. Check file sizes, ad platforms reject heavy files. Then a Drive folder: Social, Ads, Print, each with clear names.

Finally, the delivery note. Two or three lines on WhatsApp or email: what's in the folder, which file goes where, and that one revision round is included till Friday. Clients remember the designer who made their life easy.`,
        },
        {
          title: "Quiz: print and delivery",
          type: "QUIZ",
          durationMinutes: 6,
          content: `Check the technical details clients rarely notice until something goes wrong.`,
          quiz: {
            questions: [
              {
                prompt: "A flyer comes back from the printer with a thin white edge on one side. What was likely missing?",
                options: ["A logo", "3 mm bleed on the background", "A QR code", "RGB colours"],
                correct: 1,
                explanation: "Without bleed, small cutting shifts leave white edges. Extend backgrounds 3 mm past the trim.",
              },
              {
                prompt: "Which export format suits a text-heavy social graphic with flat colours?",
                options: ["Low-quality JPG", "PNG", "GIF", "BMP"],
                correct: 1,
                explanation: "PNG keeps text and flat colour edges sharp; JPG compression blurs them.",
              },
              {
                prompt: "A client sends feedback across WhatsApp, email and a phone call. What is the best practice?",
                options: [
                  "Apply whatever came last",
                  "Collect feedback in one place (design comments or one list), confirm it, then revise",
                  "Ignore the phone call",
                  "Start a new design",
                ],
                correct: 1,
                explanation: "One consolidated, confirmed list avoids missed changes and extra revision rounds.",
              },
            ],
          },
        },
        {
          title: "Assignment: an ad and print campaign pack",
          type: "ASSIGNMENT",
          durationMinutes: 90,
          content: `Produce a complete campaign pack the way a client would order it.`,
          assignment: {
            brief: `## Your task
A Pune cloud kitchen, "Zaika Box", is launching a ₹149 lunch combo. Design the campaign pack.

## Steps
1. Design three ad hooks (price, taste/benefit, social proof).
2. Export each hook in 4:5, 9:16 and 1:1 (nine ad creatives), respecting safe zones.
3. Design an A5 print flyer with bleed and a WhatsApp QR code.
4. Name every file consistently and organise them in a Drive folder.
5. Write a three-line delivery note.

## Deliverable
A view-only Drive or Figma link with all files and the delivery note.`,
            rubric: [
              { criterion: "Three distinct, compliant hooks with clear hierarchy", points: 30 },
              { criterion: "Correct sizes, safe zones and export formats for all nine creatives", points: 25 },
              { criterion: "Flyer is print ready (bleed, margins, resolution, working QR)", points: 25 },
              { criterion: "File naming, folder structure and delivery note", points: 20 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
  ],
  finalAssessment: {
    brief: `**Client:** Rangoli Threads, a Surat ethnic-wear store launching a Navratri sale on Instagram, Meta ads and in-store flyers.

**Your task**
- Design four Instagram feed posts and one carousel for the sale, on brand.
- Design ad creatives: three hooks in 4:5, 9:16 and 1:1 (nine files), inside safe zones, with honest claims.
- Design a print-ready A5 flyer with bleed and a WhatsApp QR code.
- Deliver an organised folder and a 150-300 word note on your choices.

**Deliver:** a view-only Figma, Canva or Drive link with all files, plus the note.`,
    allowedFormats: ["link", "text", "file"],
    criteria: [
      { id: "brief", label: "Meets the brief", weight: 30, critical: true, guide: "Every required creative is present and communicates the sale clearly." },
      { id: "craft", label: "Visual craft", weight: 25, critical: false, guide: "Clear hierarchy, consistent brand use, readable text in every size." },
      { id: "specs", label: "Specs and compliance", weight: 25, critical: true, guide: "Correct sizes, safe zones, bleed and export formats; no misleading claims." },
      { id: "delivery", label: "Delivery", weight: 20, critical: false, guide: "Files named and organised; the note explains choices in plain language." },
    ],
  },
};
