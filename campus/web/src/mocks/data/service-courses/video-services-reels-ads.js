/** Video Services: Edit Reels, Ads and Explainers — Learn & Earn course for the Catalance "Video Services" service (video_services). */
export default {
  serviceKey: "video_services",
  slug: "video-services-reels-ads",
  title: "Video Services: Edit Reels, Ads and Explainers",
  subtitle: "Short-form, advertising and corporate videos edited with strong hooks, clean audio and the right exports",
  description:
    "Learn to edit the three kinds of video Indian businesses order most: Reels and Shorts, ad videos, and corporate or explainer videos. You will practise hooks, pacing, captions, audio cleanup, basic colour and export settings, and learn how to handle briefs and revision rounds like a professional editor.",
  level: "BEGINNER",
  languages: ["en", "hi"],
  cover: { from: "#BE185D", to: "#8B5CF6", pattern: "waves" },
  mentorId: "m_6",
  durationDays: 21,
  outcome: "Edit a captioned Reel, a 30-second ad and a short explainer to a client brief.",
  whoFor: "Beginners with a laptop or a good phone who want to edit videos for creators and businesses.",
  skills: ["Short-Form Editing", "Hooks & Pacing", "Captions", "Ad Video Structure", "Explainer Videos", "Audio Cleanup", "Colour Basics", "Export Settings"],
  whatYouBuild: [
    "A 30-45 second captioned Reel with a strong hook",
    "A 15-30 second ad video in 9:16 and 1:1",
    "A 60-90 second explainer with voiceover and simple motion text",
    "A delivery folder with correct exports and a revision log",
  ],
  requirements: [
    "A laptop with DaVinci Resolve (free), Premiere Pro or CapCut desktop, or a recent phone with CapCut",
    "Headphones",
    "No editing experience needed",
  ],
  modules: [
    {
      title: "How Video Work Is Ordered",
      lessons: [
        {
          title: "Reels, ads and explainers: three different jobs",
          type: "VIDEO",
          durationMinutes: 8,
          isPreview: true,
          content: `## Key points
- Businesses order three main types: short-form (Reels/Shorts), advertising videos and corporate or explainer videos.
- Each has a different goal: attention, action, or understanding.
- The brief decides length, ratio, tone and number of deliverables, so get it in writing.
- Good editors are judged on story and reliability as much as on effects.
- You can start with free tools; the skill is in decisions, not software.

## Transcript
Hi, I'm Farhan. For the last six years I've edited for YouTube creators, some with over five million subscribers, and for brands like a Delhi sneaker label and a Bengaluru edtech company. Everything I'll teach you comes from that work.

Pehle samjho ki client kya order kar raha hai. A Reel needs to grab attention and keep it for 30 seconds. An ad needs people to take one action: click, call, buy. A corporate or explainer video needs people to understand something: a product, a process, a company. Same timeline, very different decisions.

So in this course we'll edit all three, and we'll also practise the boring parts that make clients come back: folders, exports, revision rounds. Chalo, shuru karte hain.`,
        },
        {
          title: "The editor's workflow: brief, footage, folders",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## Start with the brief

Before footage arrives, confirm these in writing (WhatsApp or email is fine):

- **Type and goal:** Reel for reach, ad for sales, explainer for onboarding.
- **Length and ratios:** for example 30 s in 9:16 and 1:1.
- **Number of deliverables:** 4 Reels a month, or 1 ad with 3 hooks.
- **Style references:** two or three links to videos they like.
- **Brand assets:** logo, fonts, colours, music preferences.
- **Revisions and deadline:** "Two revision rounds, first cut in 48 hours."

## Receiving footage

Clients send footage by Google Drive, WeTransfer or, too often, WhatsApp. WhatsApp compresses video heavily, so ask for original files via Drive. Check quickly:
- Frame rate (25, 30 or 60 fps) and resolution (1080p or 4K).
- Whether it was shot vertical or horizontal.
- Audio quality: is there a separate mic recording?

## Folder structure

Make the same structure for every project:

\`\`\`
2026_ClientName_ProjectName/
  01_Footage/
  02_Audio/      music, voiceover, SFX
  03_Graphics/   logos, lower thirds
  04_Project/    edit project files
  05_Exports/    v1, v2, final
\`\`\`

## Proxies for slow laptops

4K footage on a budget laptop will stutter. Create **proxies** (low-resolution copies) in Premiere or DaVinci Resolve, edit with them, and export from the originals. This one habit makes a ₹40,000 laptop usable for client work.

## Music licensing

Use music you have the right to use: YouTube Audio Library, licensed libraries the client pays for, or Instagram's in-app audio when posting organically. Trending film songs in ads can get videos muted or taken down, and brands can face copyright claims.

> **Tip:** Keep a simple log for each project: date, version, what changed. When a client asks "what did we change in v2?", you answer in ten seconds.

## Time estimates

A 30-second Reel from clean footage takes 1-2 hours for a beginner; an explainer with voiceover and motion text can take a day. Quote with your real time in mind, not the video's length.`,
        },
        {
          title: "Quiz: briefs and workflow",
          type: "QUIZ",
          durationMinutes: 5,
          content: `Check your judgement before you open the timeline.`,
          quiz: {
            questions: [
              {
                prompt: "A client sends raw footage over WhatsApp. It looks soft when you zoom in. What should you do?",
                options: [
                  "Sharpen it heavily",
                  "Ask for the original files via Google Drive, since WhatsApp compresses video",
                  "Export in 4K to fix it",
                  "Edit anyway and blame the camera",
                ],
                correct: 1,
                explanation: "WhatsApp compression loses detail that no edit can recover. Original files give you clean footage.",
              },
              {
                prompt: "Which video type mainly aims to make people understand a product or process?",
                options: ["A trending Reel", "An explainer or corporate video", "A meme edit", "A 6-second bumper"],
                correct: 1,
                explanation: "Explainers are built for clarity and understanding, often with voiceover and on-screen text.",
              },
              {
                prompt: "Your laptop struggles to play 4K footage smoothly. What is the professional fix?",
                options: [
                  "Edit at 4K anyway",
                  "Create proxies, edit with them and export from the originals",
                  "Ask the client to reshoot in 720p",
                  "Use only phone editing",
                ],
                correct: 1,
                explanation: "Proxies keep editing smooth without losing quality in the final export.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Short-Form: Reels and Shorts",
      lessons: [
        {
          title: "Hooks and pacing for Reels",
          type: "VIDEO",
          durationMinutes: 10,
          content: `## Key points
- The first 1-2 seconds decide whether someone stays: start with the most interesting moment.
- Cut every pause, breath and "umm"; short-form pacing is tight.
- Change something on screen every 2-3 seconds: a cut, a zoom, text or B-roll.
- End with a payoff or a clear next step, and consider a loop.
- Watch retention graphs in Insights to learn what works.

## Transcript
Here's the mistake I see in every beginner's Reel: it starts with "Hi guys, welcome back". By the time they say the topic, half the viewers are gone. Start with the payoff. If a Lucknow chikankari brand shows a kurta being hand-embroidered, open on the needle in close-up with text "48 hours of handwork in one kurta".

Pacing ka rule simple hai: cut the silence. Remove breaths, repeated words, slow starts. Every two or three seconds, something changes: a new angle, a punch-in zoom, a text pop, a B-roll shot.

And always end on purpose: the reveal, the final look, or a clear line like "Comment SIZE for the size chart". Then check Insights after a few days. The retention graph tells you exactly where people left.`,
        },
        {
          title: "Captions, on-screen text and sound",
          type: "ARTICLE",
          durationMinutes: 11,
          content: `## Why captions matter

Many people watch Reels on mute, in offices, metros or late at night. Captions keep them watching and make videos accessible to viewers who are deaf or hard of hearing.

## Caption rules

- **Position:** inside the safe area, roughly the middle third of a 9:16 frame. Avoid the bottom 20% (caption and buttons) and the right edge (like and share icons).
- **Size and font:** bold sans serif, large enough to read on a phone at arm's length. Two lines maximum.
- **Contrast:** white text with a dark outline or a semi-transparent box.
- **Accuracy:** auto-captions in CapCut or Premiere save time but make mistakes with Hindi, Hinglish and names. Always proofread.
- **Language:** match the audience. Many Indian creators use Hinglish captions in Latin script; some brands prefer Devanagari. Ask the client.

## Emphasis without chaos

Highlight one keyword per line in the brand colour, not every word. Pop-in animations are fine, but keep them consistent across a series so the brand feels recognisable.

## Sound design

Audio is half the experience:
- **Voice first:** dialogue should be clear and loud. Music sits under it (roughly -18 to -25 dB under the voice, adjust by ear).
- **Music:** pick music that fits the brand and is licensed for the use. For organic Reels, the client can add trending audio inside Instagram at posting time.
- **Sound effects:** a subtle whoosh on a transition or a click on a text pop adds polish. Too many feel cheap.
- **Silence:** a beat of silence before a reveal can be powerful.

## Safe zones checklist

Before export, preview with an Instagram overlay template (many free ones exist). Check that captions, faces and products aren't hidden behind the profile name, caption text or buttons.

> **Tip:** Build a caption preset (font, size, outline, position) for each client. Every new Reel then starts on brand, and you save ten minutes per video.

## Thumbnails and covers

Reels need a cover frame that looks good in the profile grid (centre 1:1 crop of the 9:16 video). Agree with the client whether you design covers; it's often a separate line item.`,
        },
        {
          title: "Assignment: edit a captioned Reel",
          type: "ASSIGNMENT",
          durationMinutes: 75,
          content: `Edit a Reel from raw footage the way a creator or brand would expect.`,
          assignment: {
            brief: `## Your task
Edit a 30-45 second Reel for a small business: shoot your own footage on a phone (a cafe, a shop, a home kitchen, a workshop) or use free stock clips from Pexels.

## Steps
1. Write a one-line hook and a one-line ending (payoff or call to action).
2. Open on the hook within the first 2 seconds.
3. Cut pauses and keep a visual change every 2-3 seconds.
4. Add accurate captions inside the safe zone and licensed music under clear voice or text.
5. Export 1080 x 1920 and check it on your phone.

## Deliverable
A Google Drive or unlisted YouTube link to the final export, plus two lines on your hook choice.`,
            rubric: [
              { criterion: "Strong hook in the first 2 seconds and a clear ending", points: 30 },
              { criterion: "Tight pacing with no dead air", points: 25 },
              { criterion: "Accurate, readable captions inside safe zones", points: 25 },
              { criterion: "Clean audio balance and correct 9:16 export", points: 20 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
    {
      title: "Ad Videos and Explainers",
      lessons: [
        {
          title: "Structuring a 15-30 second ad video",
          type: "ARTICLE",
          durationMinutes: 11,
          content: `## The ad is a mini-story with a job

A simple structure that works for most D2C and local-business ads:

1. **Hook (0-3 s):** the problem, the product in action, or a bold visual. "Your phone dies by 4 pm?"
2. **Show (3-12 s):** the product solving it. Close-ups, hands using it, real results.
3. **Proof (12-20 s):** a customer quote, rating, number of orders, or a quick demonstration.
4. **Offer and action (20-30 s):** price or offer on screen, plus one action: "Shop now", "Order on WhatsApp", "Book a free demo".

## Versions, not one video

Media buyers test. A typical delivery from one shoot:
- **3 hooks** with the same body (different first 3 seconds).
- **Ratios:** 9:16 for Reels and Stories, 1:1 or 4:5 for feed, 16:9 for YouTube.
- **Lengths:** a 15-second cut and a 30-second cut.

Name each file clearly: \`powerbank_hookA_916_15s_v1.mp4\`.

## Text and claims

- Put the key message on screen; many viewers watch without sound.
- Keep claims honest and provable. "Charges your phone twice" needs to be true for the product. The ASCI code and platform policies apply to video ads too.
- Show prices including GST if that is what the customer will pay, and match the landing page.

## Example

A Coimbatore cold-pressed oil brand's ad:
- Hook: oil pouring in slow motion with text "Wood-pressed. Nothing added."
- Show: the wooden press (chekku) turning, seeds going in.
- Proof: "4.6 stars from 2,300 orders" (true for the brand).
- Offer: "1 litre at ₹349. Free delivery in Tamil Nadu." with a "Shop now" end card.

> **Tip:** Leave the last 2-3 seconds visually clean, with the offer and logo. Platforms sometimes cut ads short, and this end card is often all that people remember.

## Delivering ad edits

Export H.264 MP4, check loudness is consistent across versions, and include a simple sheet listing each file, hook, ratio and length. Media buyers love editors who do this.`,
        },
        {
          title: "Corporate and explainer videos",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## What makes them different

Corporate and explainer videos are watched on websites, in sales calls, at events and in onboarding. Viewers are more patient, but they expect clarity and a professional finish. Common types:

- **Product explainer:** how a SaaS dashboard or app works (60-120 s).
- **Company profile:** who we are, what we do, clients, team (90-180 s).
- **Testimonial video:** a customer tells their story (60-90 s).
- **Training or process video:** for staff or dealers.

## Script first

Explainers start with a script, usually written by the client or a writer. As the editor, check:
- One idea per scene.
- About 130-150 words per minute of voiceover.
- A clear structure: problem, solution, how it works, proof, next step.

## Voiceover

- Record in a quiet room with a USB or lavalier mic, or ask the client for a professional voice artist.
- Hindi, English or bilingual versions are common in India; build the edit so text layers can be swapped per language.
- Clean the voiceover (noise reduction, EQ, compression) before you cut to it.

## Visual building blocks

- **Screen recordings** for software, recorded at 1080p or higher, with zooms on the area being explained.
- **B-roll** of the office, factory or team.
- **Lower thirds** for names and titles in interviews.
- **Simple motion text and icons** in brand colours. You don't need advanced After Effects; clean, consistent text animation is enough.

## Interviews and testimonials

- Cut out false starts and filler words, but keep the speaker's natural voice.
- Cover jump cuts with B-roll.
- Never change the meaning of what someone said.

> **Tip:** For a company profile, ask for 10-15 good photos and logos of clients they are allowed to show. Permission to show client logos is the client's responsibility, but asking protects you too.

## Formats

Deliver 16:9 1080p for websites and YouTube, plus a 1:1 or 9:16 cut-down if they will share it on LinkedIn or WhatsApp. Add burnt-in subtitles or an SRT file for accessibility.`,
        },
        {
          title: "Quiz: ads and explainers",
          type: "QUIZ",
          durationMinutes: 6,
          content: `Apply ad and explainer structure to real client requests.`,
          quiz: {
            questions: [
              {
                prompt: "A media buyer asks for \"3 hooks\" for one ad. What do you deliver?",
                options: [
                  "Three completely different ads from new footage",
                  "Three versions with different opening seconds and the same body and offer",
                  "One ad with three logos",
                  "Three thumbnails",
                ],
                correct: 1,
                explanation: "Hook tests change only the opening, so results show which hook works best.",
              },
              {
                prompt: "An explainer script has 300 words for a 60-second video. What is the issue?",
                options: [
                  "Nothing",
                  "It's about twice too long; aim for roughly 130-150 words per minute",
                  "It needs more music",
                  "It should be in 9:16",
                ],
                correct: 1,
                explanation: "Rushed voiceover hurts clarity. Trim the script or extend the video.",
              },
              {
                prompt: "In a testimonial edit, a customer's answer is long with many pauses. What should you avoid?",
                options: [
                  "Removing filler words",
                  "Covering cuts with B-roll",
                  "Rearranging sentences so the meaning changes",
                  "Adding a lower third with their name",
                ],
                correct: 2,
                explanation: "Tightening is fine; changing what someone actually said is dishonest.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Finishing and Delivery",
      lessons: [
        {
          title: "Audio cleanup and colour basics",
          type: "ARTICLE",
          durationMinutes: 11,
          content: `## Audio: the fastest quality upgrade

Viewers forgive average video; they don't forgive bad audio. A basic chain for voice:

1. **Noise reduction:** remove fan, AC or traffic hum (DaVinci Resolve's Voice Isolation, Premiere's Enhance Speech, or Audacity's noise reduction).
2. **EQ:** reduce muddy low frequencies (below about 80-100 Hz) and gently lift clarity.
3. **Compression:** evens out loud and soft words.
4. **Loudness:** aim for consistent levels. Around -14 LUFS integrated works well for social platforms; keep peaks below -1 dB.

Match levels between clips so the voice doesn't jump when the camera angle changes.

## Colour: correct, then grade

**Correction** makes shots look natural and consistent:
- Fix white balance so white walls look white, not orange or blue.
- Set exposure so faces are bright but not clipped.
- Match shots from different cameras or phones.

**Grading** creates a mood: warm for a food brand, cooler and cleaner for tech. Use subtle LUTs at low intensity; heavy filters make skin look unnatural.

## Skin tones

Indian skin tones range widely. Check skin on the vectorscope (the skin-tone line) and by eye on a phone screen. Avoid making people look washed out or orange.

## Common fixes

| Problem | Fix |
|---|---|
| Echo in a small room | Reduce with de-reverb tools; next time record with a lav mic |
| Phone footage too contrasty | Lower highlights, lift shadows slightly |
| Mixed lighting (tube light + window) | Correct for the face, accept some background colour |

> **Tip:** Always do a final check of the whole video on a phone with earphones and once on the phone speaker. That's how most viewers will experience it.

## Before export

- Watch the full video once without stopping.
- Check spelling in every caption and lower third.
- Check the logo and end card are correct and current.`,
        },
        {
          title: "Exports, delivery and revision rounds",
          type: "VIDEO",
          durationMinutes: 9,
          content: `## Key points
- Export H.264 MP4, matching the source frame rate, at platform resolution (1080 x 1920, 1080 x 1350, 1920 x 1080).
- Use a sensible bitrate (for 1080p, roughly 10-16 Mbps) so files are sharp but uploadable.
- Version names: v1, v2, final; never overwrite earlier versions.
- Collect revision feedback with timestamps in one place.
- Define what counts as a revision versus a new request.

## Transcript
Export settings are boring, but they're where amateurs get caught. If your source is 30 fps, export 30 fps. For Reels, 1080 by 1920, H.264, around 10 to 16 megabits per second. For YouTube, the same in 16:9. Then actually watch the export, don't just send it.

For revisions, I ask clients to send timestamped notes: "0:12 change text to 'Free delivery'", "0:20 cut this shot". Frame.io works, but even a Google Doc or a WhatsApp list with timestamps is fine. Main kehta hoon, ek jagah pe feedback bhejo, sab saath mein karunga.

And be clear on scope. Changing a caption is a revision. "Can we make it a 60-second version with new footage?" is a new request with a new quote. Say it politely, but say it.`,
        },
        {
          title: "Quiz: finishing",
          type: "QUIZ",
          durationMinutes: 6,
          content: `Test your finishing and delivery decisions.`,
          quiz: {
            questions: [
              {
                prompt: "The voice in a Reel sounds boomy and muddy. Which step helps most?",
                options: ["Add more music", "Use EQ to reduce low frequencies below about 80-100 Hz", "Speed up the clip", "Export at 60 fps"],
                correct: 1,
                explanation: "Muddiness lives in the low end. A gentle low cut makes voice clearer.",
              },
              {
                prompt: "Footage was shot at 30 fps. What frame rate should the export use?",
                options: ["24 fps", "30 fps", "60 fps", "It doesn't matter"],
                correct: 1,
                explanation: "Matching the source avoids stutter and duplicate frames.",
              },
              {
                prompt: "After approval, a client asks for a new 60-second version with additional footage. How do you treat it?",
                options: [
                  "As a free revision",
                  "As a new request with its own quote and timeline",
                  "Refuse to work with them again",
                  "Do it secretly and invoice later without telling them",
                ],
                correct: 1,
                explanation: "New footage and a new length change the scope. Quote it clearly before starting.",
              },
            ],
          },
        },
        {
          title: "Assignment: ad video in two ratios",
          type: "ASSIGNMENT",
          durationMinutes: 90,
          content: `Edit and deliver an ad like a professional editor.`,
          assignment: {
            brief: `## Your task
Edit a 15-30 second ad for a product you can film at home (a water bottle, a snack, a skincare product, a handmade item) or use stock footage.

## Steps
1. Write a hook, show, proof and offer structure in four lines.
2. Edit two hooks with the same body and offer.
3. Clean the audio and colour-correct all shots.
4. Export each hook in 9:16 and 1:1 (four files) with clear names.
5. Add a short delivery sheet: file name, hook, ratio, length.

## Deliverable
A Google Drive link with the four exports and the delivery sheet.`,
            rubric: [
              { criterion: "Clear ad structure with two distinct hooks", points: 30 },
              { criterion: "Audio and colour are clean and consistent", points: 25 },
              { criterion: "Correct ratios, safe zones and export settings", points: 25 },
              { criterion: "File naming and delivery sheet", points: 20 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
  ],
  finalAssessment: {
    brief: `**Client:** Pahadi Roots, a Dehradun brand selling organic honey and ghee online, preparing a Diwali gifting campaign.

**Your task**
- Edit one 30-45 second captioned Reel about how the honey is collected (use stock or your own footage).
- Edit one 20-30 second ad with two hooks, each in 9:16 and 1:1, with honest claims and a clear offer.
- Edit a 60-90 second explainer of "how to order and gift" with voiceover and motion text.
- Clean audio, correct colour and write a 150-300 word note on your editing choices.

**Deliver:** a Google Drive link with all exports, a delivery sheet and the note.`,
    allowedFormats: ["link", "text"],
    criteria: [
      { id: "brief", label: "Meets the brief", weight: 25, critical: true, guide: "All three videos are delivered in the right lengths, ratios and versions." },
      { id: "pacing", label: "Hook and pacing", weight: 25, critical: false, guide: "Strong first seconds, no dead air, clear structure in the ad and explainer." },
      { id: "technical", label: "Technical quality", weight: 30, critical: true, guide: "Clean audio, readable captions in safe zones, natural colour, correct export settings." },
      { id: "delivery", label: "Delivery", weight: 20, critical: false, guide: "Files named and organised with a delivery sheet; note explains decisions clearly." },
    ],
  },
};
