/** CGI Video: Product Ads and Cinematic Shots in Blender — Learn & Earn course for the Catalance "CGI Video Services" service (cgi_video_services). */
export default {
  serviceKey: "cgi_video_services",
  slug: "cgi-video-product-ads",
  title: "CGI Video: Product Ads and Cinematic Shots in Blender",
  subtitle: "Plan, animate, light, render and deliver CGI product videos and FOOH-style ads for Reels and YouTube",
  description:
    "Brands now use CGI for product ads, launch teasers and the viral fake-out-of-home (FOOH) videos you see on Instagram. In this course you plan a CGI video from brief to storyboard, animate products and cameras in Blender, add simple simulations, light and render on a realistic budget, composite with live footage, and deliver platform-ready files. Every project is shaped around briefs from Indian D2C brands.",
  level: "STANDARD",
  languages: ["en", "hi"],
  cover: { from: "#4C1D95", to: "#0EA5E9", pattern: "rings" },
  mentorId: "m_8",
  durationDays: 30,
  outcome: "Deliver a 10-15 second CGI product video with a storyboard, render plan and platform-ready exports.",
  whoFor: "Learners who know basic Blender modelling (or finished our 3D Modeling course) and want to make CGI videos for brands.",
  skills: ["CGI storyboarding", "Blender animation", "Camera moves", "Simulation basics", "Lighting and rendering", "Compositing", "Sound design for ads", "Render budgeting"],
  whatYouBuild: [
    "A creative treatment and storyboard for a CGI product ad",
    "A 10-15 second animated product hero shot in Blender",
    "A simple simulation shot (liquid splash, cloth or particles)",
    "A mixed live-action and CGI (FOOH-style) composite",
    "A delivery package with 9:16, 1:1 and 16:9 exports",
  ],
  requirements: [
    "A laptop or desktop with a dedicated GPU is recommended (cloud render options are covered)",
    "Blender installed (free) and basic modelling knowledge",
    "A phone that shoots 4K or 1080p video for the live-action module",
  ],
  modules: [
    {
      title: "Plan the CGI Video",
      lessons: [
        {
          title: "Three kinds of CGI video clients ask for",
          type: "VIDEO",
          durationMinutes: 9,
          isPreview: true,
          content: `## Key points
- Product-focused CGI: hero shots of a bottle, phone, shoe or appliance, often for ads and listings.
- Concept or cinematic CGI: a mood or story, like a launch teaser.
- Mixed live-action and CGI: real footage with a CGI object added, including FOOH ads.
- Every CGI video is planned on paper before it is opened in Blender.
- Render time is a real cost; plan it like a budget.

## Transcript
Hi, I'm Meghna Bose. I run a small brand and design studio in Kolkata, and over the last few years more of our work has become 3D and CGI: product videos for skincare brands, a launch teaser for an electric scooter startup, and a few of those FOOH videos where a giant chai cup appears on a Mumbai street.

Ek cheez shuru mein samajh lo: CGI looks magical, but clients judge it on simple things. Does the product look exactly right, label and colour? Does the motion feel premium? Did it arrive on time in the right formats? We'll cover all of that.

The course goes from brief and storyboard to animation, simulation, lighting and rendering, compositing with live footage, and finally delivery and pricing.`,
        },
        {
          title: "From brief to treatment and storyboard",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Read the brief like a producer

For every CGI job, confirm these before you quote:

1. **Type:** product-focused, cinematic, or mixed live-action and CGI.
2. **Length and count:** one 15-second hero film, or 6 short variants for ads?
3. **Platforms:** Instagram Reels (9:16), YouTube (16:9), marketplace listings (1:1).
4. **Product assets:** CAD files, existing 3D models, or only photos? Label artwork in vector?
5. **Deadline and review rounds.**

## The treatment (one page)

A treatment explains the idea in words and references:

- **Idea:** "Ruh Botanicals' face serum falls through cool water and light, then lands on a stone surface as droplets settle."
- **Mood:** calm, premium, morning light.
- **References:** 3-5 frames from existing ads (as mood, not copying).
- **Music and sound:** soft ambient with water sounds.

## The storyboard

Draw 6-10 frames (stick figures are fine) with:

| Frame | Shot | Camera | Duration |
|---|---|---|---|
| 1 | Water surface, light rays | Slow push in | 2 s |
| 2 | Bottle drops into water | Tracking down | 3 s |
| 3 | Macro on label | Orbit 30 degrees | 3 s |
| 4 | Bottle lands on stone | Static, slight tilt | 3 s |
| 5 | End card with logo and offer | Static | 3 s |

Get the client to approve the storyboard before animation. Changes at this stage cost minutes; changes after rendering cost days.

## Animatic

Next, make a rough animatic in Blender with grey boxes and simple camera moves, timed to the music. This proves pacing early.

> **Tip:** Put the product's most important feature in the first 2 seconds for Reels. Viewers decide fast, and CGI that takes 6 seconds to "get going" loses them.`,
        },
        {
          title: "Quiz: planning CGI projects",
          type: "QUIZ",
          durationMinutes: 6,
          content: `Check your pre-production judgement.`,
          quiz: {
            questions: [
              {
                prompt: "A client wants changes to the camera path after final 4K renders. What would have prevented costly re-renders?",
                options: ["A bigger GPU", "Storyboard and animatic approval before final rendering", "Rendering at 8K", "Fewer frames"],
                correct: 1,
                explanation: "Approvals at storyboard and animatic stage lock decisions while changes are cheap.",
              },
              {
                prompt: "A D2C brand needs ads for Reels, YouTube and Amazon listings. Which formats should you plan?",
                options: ["Only 16:9", "9:16, 16:9 and 1:1, with framing planned for each", "Only 4:3", "Whatever renders fastest"],
                correct: 1,
                explanation: "Plan framing for each aspect ratio from the start so the product stays centred and readable.",
              },
              {
                prompt: "What should a treatment include?",
                options: ["Final render settings", "Idea, mood, references and sound direction", "The invoice", "Blender shortcuts"],
                correct: 1,
                explanation: "A treatment communicates the creative idea so the client can approve the direction.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Animate Products and Cameras",
      lessons: [
        {
          title: "Keyframes, curves and premium motion",
          type: "VIDEO",
          durationMinutes: 12,
          content: `## Key points
- Animate with as few keyframes as possible, then shape motion in the Graph Editor.
- Ease in and out for premium feel; avoid linear motion except for constant spins.
- Use parenting and empties for clean rotations and orbits.
- Keep the product label readable at the key moments.
- Preview with viewport playblasts before any real rendering.

## Transcript
Chalo Blender kholte hain. I've got a perfume bottle model from our 3D course. I add keyframes for its rotation at frame 1 and frame 72, three seconds at 24 fps. Default motion looks robotic, so I open the Graph Editor and soften the curves so it eases in and settles gently.

Now the camera. Instead of animating the camera directly, I parent it to an empty at the bottle's centre and rotate the empty. That gives a perfect orbit. I add a slight push in with the camera's local Z. Then I check: at frame 48, is the label facing us and sharp? If not, I adjust timing. The brand paid for the label to be seen.`,
        },
        {
          title: "Camera language for product films",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## Camera moves and what they say

| Move | Feeling | Use for |
|---|---|---|
| Slow push in | Focus, importance | Reveal the product or a feature |
| Orbit | Showcasing form | 360-degree product view |
| Macro slide | Detail, quality | Texture, stitching, label print |
| Crane down | Arrival | Product landing on a surface |
| Snap zoom | Energy | Youth brands, fast Reels |

## Lens choices

- **35-50 mm:** natural, good for wide establishing shots.
- **85-135 mm:** flattering for products, less distortion, compressed backgrounds.
- **Macro feel:** long focal length, very close, shallow depth of field.

## Depth of field

Turn on depth of field in the camera and set the focus object to the product (or an empty). Use an f-stop that keeps the logo sharp. Too shallow and the brand name blurs, which clients notice immediately.

## Shot rhythm for a 15-second ad

- 0-2 s: hook (striking motion or reveal)
- 2-10 s: 2-3 feature shots (macro, orbit, use)
- 10-15 s: hero and end card with logo and call to action

## Framing for multiple formats

Set up the camera so the product sits in the central safe area. Then create separate cameras or render regions for 9:16, 1:1 and 16:9 rather than cropping a single render, which loses quality and composition.

> **Tip:** Keep a "camera library" .blend file with your favourite rigs: orbit empty, crane, slider and macro. On a deadline, starting from a tested rig saves hours.`,
        },
        {
          title: "Simulation basics: liquids, cloth and particles",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Use simulation only where it sells the product

Simulations are slow to bake and render. Use them for a clear purpose: juice splashing around a can, a silk dupatta flowing over a jewellery box, coffee beans bursting out of a pack.

## Options in Blender

### Liquids (Mantaflow)
- Domain, flow (the liquid source) and effector (the product) objects.
- Start at low resolution (64-96) to check motion, then increase for final.
- Bake to a cache folder on a fast drive.

### Cloth
- Set the cloth object, pin groups for parts that stay fixed, and collision on the product.
- Increase quality steps if cloth passes through objects.

### Particles and rigid bodies
- Particles for dust, sparks or beans; rigid bodies for objects tumbling and landing.
- Rigid bodies are fast and great for "product pieces assembling" shots.

## A practical workflow

1. Block the shot with the product animation finished.
2. Run a low-resolution sim and play it back.
3. Adjust timing, speed and collisions.
4. Bake the final cache only after the client approves the low-res version.

## When to fake it

A short splash might be easier with a pre-made splash asset or a stock VFX element composited in. Clients care about the result and the deadline, not whether you simulated every droplet.

> **Tip:** Write render and bake times in your project sheet. "Liquid sim: 3 hours bake, 6 minutes per frame render" lets you quote future jobs accurately instead of guessing.`,
        },
        {
          title: "Assignment: animated product hero shot",
          type: "ASSIGNMENT",
          durationMinutes: 90,
          content: `Animate a short, premium product shot from storyboard to preview render.`,
          assignment: {
            brief: `## Your task
Create a 6-10 second animated hero shot of a product (use your own model or a free model of a bottle, shoe, phone or headphones).

## Steps
1. Draw a 4-6 frame storyboard with shot, camera move and timing.
2. Animate the product and camera in Blender with eased curves; keep the label or logo readable at the key moment.
3. Add one simple simulation or rigid-body effect, or explain in your notes why you chose not to.
4. Render a preview (EEVEE or low-sample Cycles is fine) at 1080x1920.

## Deliverable
A Drive or YouTube (unlisted) link to the preview video, plus a link to your storyboard image and a 100-word note on your camera choices.`,
            rubric: [
              { criterion: "Motion feels smooth and premium with good easing", points: 30 },
              { criterion: "Camera work matches the storyboard and shows the product clearly", points: 30 },
              { criterion: "Label and product details are readable at key moments", points: 20 },
              { criterion: "Storyboard and notes explain the choices", points: 20 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
    {
      title: "Light, Render and Composite",
      lessons: [
        {
          title: "Lighting and rendering on a budget",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Product lighting basics

Most product films use a studio setup:
- **Key light:** large area light at 45 degrees for main shape.
- **Rim lights:** behind and to the sides to separate edges, essential for glass and dark products.
- **Fill or HDRI:** soft overall light and reflections.
- **Reflection cards:** large white planes that create clean highlights on glossy bottles.

For glass and liquids, reflections are the look. Place lights by watching the reflections, not just the brightness.

## EEVEE or Cycles?

| | EEVEE | Cycles |
|---|---|---|
| Speed | Seconds per frame | Minutes per frame |
| Realism | Good, stylised | Physically accurate |
| Best for | Previews, stylised ads | Glass, liquids, premium hero shots |

## Render budget maths

A 15-second ad at 24 fps is 360 frames. At 3 minutes per frame that is 18 hours, per version and per aspect ratio.

Ways to cut time:
- Denoising (OpenImageDenoise) with fewer samples
- Lower light bounces where they do not show
- Render passes and fix in compositing instead of re-rendering
- Cloud render farms for deadlines (quote the cost to the client in ₹)

## Render settings checklist
- Output as an image sequence (PNG or EXR), never a single video file. A crash then loses one frame, not the whole render.
- Correct frame rate (24/25/30) agreed with the client.
- Colour management set (Filmic or AgX) and consistent.

> **Tip:** Always render a 5-frame test of the heaviest moment before starting the full sequence. It tells you the real time per frame and catches missing textures.`,
        },
        {
          title: "Mixed live-action and CGI: FOOH ads",
          type: "VIDEO",
          durationMinutes: 12,
          content: `## Key points
- Shoot steady, well-lit plate footage with clear tracking points and note lens and height.
- Camera-track the footage in Blender's Movie Clip Editor and solve the camera.
- Match lighting with an HDRI or reference photos taken on location.
- Use shadow catchers so the CGI object casts shadows on the real ground.
- Composite with colour match, grain and slight lens effects so the CGI sits in the shot.

## Transcript
FOOH ads are everywhere: a giant sneaker on a flyover, a huge lipstick on Marine Drive. They are not filmed with real giant props. We shoot a normal clip on a phone, track the camera in Blender, and add the CGI product.

Main ek chhota example dikhaati hoon: a 6-second clip of a Kolkata street corner shot on a phone, held steady and walking slowly. I track 12 points, solve the camera with a low error, and set the ground plane. Then I place a giant chai cup model, add a shadow catcher under it, match the sun direction from the footage, and render. In the compositor I add matching grain and a little motion blur. Suddenly it sits in the street.

One rule: these videos must be clearly creative content. Never present CGI as a real event in a way that could mislead people, and follow the platform's labelling rules for AI or synthetic media.`,
        },
        {
          title: "Quiz: lighting, rendering and compositing",
          type: "QUIZ",
          durationMinutes: 7,
          content: `Scenario questions from real CGI jobs.`,
          quiz: {
            questions: [
              {
                prompt: "Blender crashes at frame 290 of 360 while rendering an MP4. What should you have done?",
                options: ["Rendered a bigger MP4", "Rendered an image sequence so finished frames are kept", "Lowered the resolution", "Used a different monitor"],
                correct: 1,
                explanation: "Image sequences keep every finished frame; you resume from the crash point.",
              },
              {
                prompt: "A glass perfume bottle looks flat and grey. Which change helps most?",
                options: ["Add more fill light from the camera", "Add rim lights and reflection cards to shape the glass edges", "Increase saturation", "Turn off reflections"],
                correct: 1,
                explanation: "Glass is defined by its reflections and edge highlights; rim lights and cards create them.",
              },
              {
                prompt: "Your CGI cup floats above the real street in a FOOH shot. What is missing?",
                options: ["Music", "A shadow catcher and matched lighting", "A bigger logo", "Higher frame rate"],
                correct: 1,
                explanation: "Contact shadows and matched light direction anchor CGI in live footage.",
              },
              {
                prompt: "A 360-frame ad takes 4 minutes per frame in Cycles. Roughly how long is one full render?",
                options: ["About 2 hours", "About 24 hours", "About 6 hours", "About 48 hours"],
                correct: 1,
                explanation: "360 x 4 minutes = 1,440 minutes, which is 24 hours. Budget it per version and format.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Sound, Delivery and Client Work",
      lessons: [
        {
          title: "Sound design and edit for CGI ads",
          type: "ARTICLE",
          durationMinutes: 9,
          content: `## Sound makes CGI feel real

A silent CGI ad feels like a tech demo. Sound gives weight: the clink of a bottle landing, a whoosh on a camera move, water settling.

## Layers
1. **Music:** licensed track that fits the brand mood. Keep licence proof for the client.
2. **Sound effects:** whooshes, impacts, liquid, cloth, ambience. Use licensed libraries.
3. **Voice-over (optional):** short lines in Hindi or English, recorded clean.

## Sync rules
- Cut camera moves on musical beats.
- Place impact sounds 1-2 frames before the visual impact; it feels tighter.
- Mix so the music dips under any voice-over.

## Loudness
Social platforms normalise loudness. Export around -14 LUFS integrated for social and keep peaks below about -1 dBTP to avoid distortion on phone speakers.

## Final edit
Assemble in DaVinci Resolve, Premiere Pro or Blender's Video Sequencer: add the end card with logo, offer and call to action, and burned-in text where the client wants it for sound-off viewing.

> **Tip:** Make one version with sound and one with on-screen text that works muted. Many people scroll Reels with sound off, especially in offices and on public transport.`,
        },
        {
          title: "Delivery, revisions and pricing CGI work",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## The delivery package

| File | Spec |
|---|---|
| Reels / Shorts | 1080x1920, H.264, 24-30 fps |
| YouTube | 1920x1080 or 3840x2160, H.264 |
| Marketplace / feed | 1080x1080 |
| Stills | 3-5 hero frames as high-res PNG |
| Project | Blender files with textures packed, if agreed in the contract |

Name files clearly: \`RuhSerum_Hero15s_9x16_v3.mp4\`.

## Revision rounds

Write them into the proposal:
- Round 1 at storyboard and animatic
- Round 2 at preview render (low samples)
- Round 3 final tweaks (colour, text, timing)

Changes to approved stages are new work and are quoted separately.

## Pricing factors

CGI pricing varies a lot with complexity, so price per project with clear assumptions:
- Product model provided vs to be built
- Number of shots and seconds of animation
- Simulations or live-action tracking
- Number of formats and variants
- Render cost (own machine time or cloud farm in ₹)
- Timeline: urgent work costs more

Add GST on invoices if you are registered, and agree payment milestones (for example 40% advance, 30% at preview, 30% on delivery).

> **Tip:** Keep a showreel of 20-30 seconds with your best 6-8 shots, product name and your role. Short, high-quality reels get far more replies from brands than long portfolios.`,
        },
        {
          title: "Assignment: CGI ad delivery package",
          type: "ASSIGNMENT",
          durationMinutes: 90,
          content: `Finish a short CGI ad with sound and deliver it like a professional.`,
          assignment: {
            brief: `## Your task
Turn your hero shot into a finished 10-15 second CGI ad for an Indian D2C product.

## Steps
1. Add 2-3 more shots so the ad has a hook, features and an end card.
2. Light and render final frames (Cycles or EEVEE) as an image sequence.
3. Edit with licensed music and sound effects, and an end card with logo and call to action.
4. Export 9:16 and 16:9 versions with clear file names, plus 3 hero stills.
5. Write a render log: settings, time per frame and total render time.

## Deliverable
A Google Drive folder link with the exports, stills, render log and a 150-word note.`,
            rubric: [
              { criterion: "Ad has a clear hook, feature shots and end card", points: 30 },
              { criterion: "Lighting and render quality look premium and clean", points: 30 },
              { criterion: "Sound and edit are synced and correctly mixed", points: 20 },
              { criterion: "Exports, naming and render log are professional", points: 20 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
  ],
  finalAssessment: {
    brief: `**Client:** Bhumi Cold Press, a Bengaluru juice brand, is launching a new 250 ml mango-ginger bottle and wants a CGI ad for Instagram Reels and YouTube.

**Your task**
- Write a one-page treatment and a storyboard with timings for a 15-second ad.
- Animate the bottle with at least one product camera move and one simulation or FOOH-style live-action composite.
- Light and render the final shots, and keep a render log with time per frame.
- Edit with licensed sound, an end card and a muted-friendly text version.
- Deliver 9:16 and 16:9 exports, 3 hero stills and a short note on choices and next steps.

**Deliver:** A Google Drive or unlisted YouTube link to the exports, plus the treatment, storyboard, render log and stills in one folder.`,
    allowedFormats: ["link", "text"],
    criteria: [
      { id: "brief", label: "Meets the brief", weight: 25, critical: true, guide: "Correct length, formats and message; the product and label are accurate and clearly shown." },
      { id: "craft", label: "Animation and camera craft", weight: 25, critical: false, guide: "Smooth eased motion, purposeful camera moves, a strong hook in the first 2 seconds." },
      { id: "technical", label: "Lighting, render and composite quality", weight: 30, critical: true, guide: "Clean renders with no flicker or artefacts; CGI sits believably in any live footage; colour is consistent." },
      { id: "delivery", label: "Sound and delivery", weight: 20, critical: false, guide: "Synced, well-mixed sound, correct exports and naming, and a clear render log." },
    ],
  },
};
