/** 3D Modeling: Product and Interior Models in Blender — Learn & Earn course for the Catalance "3D Modeling" service (modeling_3d). */
export default {
  serviceKey: "modeling_3d",
  slug: "3d-modeling-blender",
  title: "3D Modeling: Product and Interior Models in Blender",
  subtitle: "Model, texture, light and deliver product, interior and game-ready assets in Blender",
  description:
    "Learn 3D modelling for the work clients actually order: product visualisation for e-commerce, interior and architectural scenes, game and metaverse assets, and marketing visuals. You will model with clean topology, unwrap UVs, build PBR materials, light and render in Cycles and Eevee, and export in the formats clients ask for. You finish with three portfolio models and a per-model price sheet.",
  level: "STANDARD",
  languages: ["en", "hi"],
  cover: { from: "#7C3AED", to: "#F59E0B", pattern: "grid" },
  mentorId: "m_8",
  durationDays: 30,
  outcome: "Model, texture, render and deliver a client-ready 3D product or interior model.",
  whoFor: "Beginners with a decent laptop who enjoy visual work and want to sell 3D models.",
  skills: ["Blender Modelling", "Topology", "UV Unwrapping", "PBR Materials", "Lighting", "Cycles and Eevee Rendering", "Game-Ready Assets", "FBX/GLB/OBJ Export"],
  whatYouBuild: [
    "A photorealistic product model with studio renders for e-commerce",
    "A furnished interior room scene with natural lighting",
    "A low-poly, game-ready prop exported as GLB and FBX",
    "A turntable animation and a client delivery folder",
    "A per-model pricing sheet based on detail level",
  ],
  requirements: [
    "A laptop or PC with 8 GB RAM or more (a dedicated GPU helps but is not required)",
    "Blender (free) installed",
    "A three-button mouse is strongly recommended",
  ],
  modules: [
    {
      title: "Blender Basics and How 3D Work Is Sold",
      lessons: [
        {
          title: "What clients order from a 3D modeller",
          type: "VIDEO",
          durationMinutes: 8,
          isPreview: true,
          content: `## Key points
- Four common orders: product visualisation, architectural or interior scenes, game or metaverse assets, and marketing visuals.
- Clients choose a detail level: basic, medium, or high photorealistic. Price and time depend on it.
- The deliverable is usually renders plus files in agreed formats (FBX, GLB, OBJ, .blend).
- Blender is free and industry-capable, which makes it ideal for freelancers.
- Good references and a clear brief save more time than any shortcut.

## Transcript
Hello, I'm Meghna Bose. I run a small brand and design studio in Kolkata, and over the last few years more than a third of our work has become 3D: product renders for D2C brands, interior visuals for architects, and small assets for AR filters and games.

When a client asks for "a 3D model", I always ask: what is it for? A product render for Amazon listings needs photorealism and clean studio lighting. A game asset needs low polygon counts and efficient textures. An interior visual needs believable light and materials. Same software, very different jobs.

We'll learn all of this in Blender, which is free. First the interface and navigation, then modelling, then materials, lighting and rendering, and finally delivery and pricing. Chalo, Blender kholiye.`,
        },
        {
          title: "Navigating Blender and setting up a clean project",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## The essentials

- **Navigate:** middle mouse to orbit, Shift + middle mouse to pan, scroll to zoom. Numpad 1, 3 and 7 give front, side and top views.
- **Modes:** Object Mode (move whole objects) and Edit Mode (vertices, edges, faces). Tab switches between them.
- **Transform:** G to move, R to rotate, S to scale; type X, Y or Z to lock to an axis, then a number for precision.
- **Add objects:** Shift + A.

## Work at real-world scale

Set **Scene Properties > Units** to Metric with centimetres or millimetres. A 1 L oil bottle is about 28 cm tall; a standard Indian door is about 210 x 90 cm. Real scale matters because lighting, depth of field and physics behave correctly, and because clients will import your model into other software.

## Name and organise from day one

- Name objects clearly: \`Bottle_Body\`, \`Bottle_Cap\`, \`Label\`
- Group with **Collections**: Model, Lights, Cameras, Reference
- Apply scale (Ctrl + A > Scale) before modifiers and export
- Save versions: \`ClientName_Product_v01.blend\`, \`v02\`

## Using references

Ask the client for product photos from front, side, top and close-ups, and the actual dimensions. Load them as reference images (Add > Image > Reference) in the matching views. For interiors, get the floor plan with measurements, or measure it in the real room.

> **Tip:** Turn on **File > External Data > Automatically Pack Resources** or keep all textures in a \`textures\` folder next to the .blend file. Missing textures (pink materials) are the most common problem when a client opens your file.

## Performance on a laptop

Keep viewport in Solid mode while modelling, use Material Preview only to check looks, and render final images in Cycles with denoising on. Close other apps while rendering.`,
        },
        {
          title: "Quiz: briefs and Blender basics",
          type: "QUIZ",
          durationMinutes: 6,
          content: "Check you can set up a 3D job correctly.",
          quiz: {
            questions: [
              {
                prompt: "A D2C brand wants images for Amazon listings. Which detail level fits best?",
                options: ["Basic blockout", "High photorealistic detail with studio lighting", "Low-poly game asset", "Wireframe only"],
                correct: 1,
                explanation: "Marketplace listings need renders that look like real photographs.",
              },
              {
                prompt: "Why model at real-world scale?",
                options: ["It renders in colour", "Lighting, depth of field and imports into other software behave correctly", "Blender requires it to save", "It reduces file size to zero"],
                correct: 1,
                explanation: "Correct scale keeps light and camera behaviour believable and makes files usable by clients.",
              },
              {
                prompt: "A client opens your file and sees pink materials. What went wrong?",
                options: ["The model is too big", "Texture files are missing because they were not packed or included", "The camera is off", "Eevee is broken"],
                correct: 1,
                explanation: "Pink means Blender cannot find image textures. Pack resources or include a textures folder.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Modelling with Clean Topology",
      lessons: [
        {
          title: "Hard-surface modelling: a product bottle step by step",
          type: "VIDEO",
          durationMinutes: 12,
          content: `## Key points
- Start from a primitive close to the shape (a cylinder for a bottle) and match the reference outline.
- Use loop cuts (Ctrl + R), extrude (E) and inset (I) for most product shapes.
- Add support loops or a Bevel modifier so edges catch light realistically.
- Use Subdivision Surface for smooth curves, but keep the base mesh simple.
- Keep quads where possible; avoid long thin triangles on curved surfaces.

## Transcript
Let's model a 500 ml cold-pressed oil bottle for a Nashik brand. I start with a cylinder, 24 sides is plenty, scale it to the real diameter, then in Edit Mode I add loop cuts and scale rings to follow the reference silhouette: the base, the shoulder, the neck.

Cap is a separate object. Ridges on the cap? Select alternate faces, extrude slightly. Then a Bevel modifier with 2 or 3 segments, because in real life no edge is perfectly sharp, and that tiny highlight on the edge is what makes renders look real.

Then Subdivision Surface. If the shape goes soft where it should be crisp, add support loops near that edge. Bas, yahi pura game hai: simple base mesh, controlled edges.`,
        },
        {
          title: "Topology, detail levels and modelling for different uses",
          type: "ARTICLE",
          durationMinutes: 12,
          content: `## Why topology matters

Topology is the layout of polygons on your model. Good topology:
- Deforms well if animated
- Subdivides smoothly
- Is easy for others to edit
- Keeps polygon counts sensible

**Rules of thumb:** prefer quads, keep edge flow following the form, avoid poles (vertices with many edges) on visible curved areas, and remove hidden faces that will never be seen.

## Detail levels and what they mean

| Level | Use | Polygon budget (rough) | Typical time |
|---|---|---|---|
| Basic | Concept, layout, simple web 3D | Low | 1-3 hours |
| Medium | Website viewers, AR, catalogues | Moderate | 4-10 hours |
| High photorealistic | Hero renders, ads, packaging | High, with bevels and fine detail | 1-3 days |

## Game and metaverse assets

Game engines and web viewers (Unity, Unreal, Three.js, AR filters) need efficient models:
- Low polygon count, for example 500-5,000 triangles for a prop
- Details "baked" from a high-poly version into normal maps
- One material and texture set where possible
- Correct pivot point and scale (usually metres, Y-up or Z-up depending on the engine)

## Interiors and architecture

For an architect in Ahmedabad:
- Model walls, floor and ceiling from the floor plan with exact measurements
- Use modular pieces for windows and doors
- Furniture can come from licensed asset libraries if the client agrees; credit sources
- Focus detail on what the camera sees

> **Tip:** Agree the detail level and the camera angles in writing before modelling. A client who expected a close-up hero shot will be disappointed by a medium-detail model, and you will have to redo hours of work.

## Checking your mesh

Use Face Orientation overlay (blue outside, red means flipped normals), Mesh Analysis for thin faces, and Merge by Distance to remove duplicate vertices before export.`,
        },
        {
          title: "Assignment: model a real product",
          type: "ASSIGNMENT",
          durationMinutes: 90,
          content: "Model a product from a real Indian brand with accurate proportions and clean topology.",
          assignment: {
            brief: `## Your task
Model one product you own (a bottle, jar, speaker, shoe, kettle or packaged food item) at real-world scale.

## Steps
1. **References:** photograph it from front, side, top and close-up, and measure it.
2. **Model:** build it in Blender with separate objects for separate parts, bevels and clean topology.
3. **Check:** face orientation, applied scale, merged duplicates, clear object names.
4. **Show:** a clay render (grey material) from three angles and a wireframe view.

## Deliverable
A Google Drive folder with the .blend file, the reference photos and the renders. Submit the folder link.`,
            rubric: [
              { criterion: "Proportions and scale match the real product", points: 30 },
              { criterion: "Clean topology with bevels and no mesh errors", points: 30 },
              { criterion: "Organised file: names, collections, applied scale", points: 20 },
              { criterion: "Clear clay renders and wireframe from three angles", points: 20 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
    {
      title: "UVs, Materials and Lighting",
      lessons: [
        {
          title: "UV unwrapping and PBR materials",
          type: "ARTICLE",
          durationMinutes: 13,
          content: `## UVs in one sentence

UV unwrapping flattens a 3D surface into 2D so an image (like a product label) can be placed on it without stretching.

## How to unwrap

1. In Edit Mode, mark seams (Ctrl + E > Mark Seam) where a real object would be cut, often in hidden places
2. Select all and press U > Unwrap
3. Check with a UV grid texture: squares should look square and evenly sized
4. For a label, unwrap the label area separately so the artwork can be placed precisely

## PBR materials

PBR (physically based rendering) materials behave like real surfaces under light. Blender's **Principled BSDF** shader covers most needs:

| Property | What it controls | Example |
|---|---|---|
| Base Color | Colour or texture | Brand label artwork |
| Metallic | Metal (1) or not (0) | Steel kettle = 1 |
| Roughness | Sharp (0) or blurry (1) reflections | Glossy glass 0.05, matte plastic 0.6 |
| Normal | Small surface detail | Fabric weave, brushed metal |
| Transmission | Glass and clear plastic | Oil bottle |

## Common materials for Indian product work

- **Glass oil bottle:** Transmission 1, Roughness 0.02-0.05, IOR about 1.45-1.5
- **Kraft paper pouch:** paper texture in Base Color, Roughness around 0.8, a subtle normal map
- **Brass diya:** Metallic 1, Base Color warm gold, Roughness 0.25 plus slight scratches
- **Matte plastic jar:** Roughness 0.5-0.7, slight colour variation

## Textures and resolution

Use 2K textures for most product work and 4K only for extreme close-ups. Licensed or free libraries (Poly Haven is CC0) are fine; keep a list of sources for the client.

> **Tip:** Ask the client for the print-ready label file (PDF or AI) rather than a photo of the label. Exporting it at high resolution gives you sharp text in renders, which brand teams always check first.

## Imperfections sell realism

Real objects have fingerprints, dust and slight roughness variation. A very subtle roughness texture often makes the difference between "3D render" and "photo".`,
        },
        {
          title: "Lighting and rendering in Cycles and Eevee",
          type: "VIDEO",
          durationMinutes: 11,
          content: `## Key points
- Three-point lighting (key, fill, rim) works for most product shots.
- Use large soft area lights for products; HDRI environments for interiors and reflections.
- Cycles is physically accurate and slower; Eevee is fast and good for previews and stylised work.
- Turn on denoising and set sample counts sensibly for laptops.
- Use Filmic or AgX colour management and check exposure on a phone screen too.

## Transcript
Lighting is where a model becomes a product shot. For the oil bottle: one big soft area light at 45 degrees as the key, a weaker fill on the other side, and a rim light behind to outline the glass. A white or light grey curved backdrop, like a real photo studio.

For interiors I start with an HDRI or a sun lamp through the window, then add soft fill lights so corners aren't black. Interiors in Indian homes often have strong daylight and warm tube or LED light inside, so match that mood to the client's brief.

Final renders in Cycles with denoising, around 256 to 512 samples is usually enough. Eevee for quick previews and turntables when deadlines are tight. Render karke phone pe bhi dekho, because that's where most customers will see it.`,
        },
        {
          title: "Quiz: materials and lighting",
          type: "QUIZ",
          durationMinutes: 6,
          content: "Pick the setting a professional would choose.",
          quiz: {
            questions: [
              {
                prompt: "The label artwork looks stretched on the bottle. What do you fix?",
                options: ["Increase light strength", "The UV unwrap of the label area", "Switch to Eevee", "Add more polygons"],
                correct: 1,
                explanation: "Stretching means the UVs are distorted. Re-unwrap and check with a grid texture.",
              },
              {
                prompt: "Which Principled BSDF setting suits a matte plastic jar?",
                options: ["Metallic 1, Roughness 0", "Transmission 1", "Metallic 0, Roughness about 0.6", "Emission 10"],
                correct: 2,
                explanation: "Plastic is non-metal with fairly blurry reflections.",
              },
              {
                prompt: "You need a quick turntable preview today and final hero stills tomorrow. Which approach fits?",
                options: ["Cycles for both at 5,000 samples", "Eevee for the preview, Cycles with denoising for the final stills", "No rendering", "Eevee only, no lights"],
                correct: 1,
                explanation: "Use the fast engine for previews and the accurate one for final images.",
              },
            ],
          },
        },
      ],
    },
    {
      title: "Delivery, Formats and Pricing",
      lessons: [
        {
          title: "Exporting FBX, GLB and OBJ the right way",
          type: "ARTICLE",
          durationMinutes: 11,
          content: `## Which format for which job

| Format | Best for | Notes |
|---|---|---|
| .blend | Clients who use Blender, future edits | Pack textures |
| FBX | Unity, Unreal, 3ds Max, Maya | Check scale and axis settings |
| GLB / glTF | Web viewers, AR, e-commerce 3D, Three.js | Single file with textures; keep it small |
| OBJ + MTL | Simple exchange, 3D printing prep | No animation; textures separate |
| STL | 3D printing | Geometry only |

## Before you export

1. Apply all transforms (Ctrl + A > All Transforms)
2. Apply or check modifiers (export settings can apply them)
3. Set the origin sensibly (bottom centre for products)
4. Remove hidden helper objects
5. Check polygon count against the brief

## GLB for web and AR

A Shopify or website 3D viewer should load fast on Indian mobile networks. Aim for a few MB:
- Reduce polygons with the Decimate modifier where detail is not visible
- Use 1K-2K textures, compressed
- Bake complex materials into simple textures

Test the GLB in a free online glTF viewer before sending.

## A delivery folder

\`\`\`
ClientName_Product_Final/
  renders/   (PNG, 3000 x 3000, white and transparent backgrounds)
  turntable/ (MP4, 1080 x 1080, 8 seconds)
  models/    (.blend, .fbx, .glb)
  textures/
  README.txt (formats, scale, polygon count, software version, licences)
\`\`\`

> **Tip:** Always render one image with a transparent background. Marketplace and website teams reuse it for banners and you avoid a revision request.

## Licences

State who owns the final model. Usually the client gets full usage rights after payment; you may ask permission to show it in your portfolio. Third-party assets keep their own licences.`,
        },
        {
          title: "Pricing per model and working with clients",
          type: "ARTICLE",
          durationMinutes: 10,
          content: `## Price by detail and use, not by hours alone

Catalance clients often think per model, and the platform's minimum for this service is ₹2,000 per model. A simple structure for beginners:

| Detail level | Example | Indicative beginner price |
|---|---|---|
| Basic | Simple box packaging, blockout furniture | ₹2,000-₹4,000 per model |
| Medium | Bottle with label, chair with materials | ₹4,000-₹10,000 per model |
| High photorealistic | Hero product with renders, detailed interior room | ₹10,000-₹40,000+ |

Add separately: extra render angles, turntable animation, urgent delivery, revisions beyond two rounds, and AR/game optimisation.

## The brief questions

1. Purpose: product visualisation, interior, game/AR asset or marketing visual?
2. Detail level and camera angles
3. Number of models (a single model, 2-5, or more than 5)
4. File formats and target software
5. Deadline: urgent, standard or flexible

## Milestones

For bigger jobs, share progress at three points: clay model (shape approval), materials (look approval), final renders. Changes to shape after materials are done cost much more time; make that clear in the quote.

> **Tip:** Send a clay render for approval before texturing. Clients spot wrong proportions instantly in grey, and fixing shape at that stage takes minutes instead of hours.

## Payments and GST

Take an advance (commonly 30-50%) for new clients, invoice the rest on delivery, and add GST if you are registered. Never send final high-resolution files and source files before the agreed payment.`,
        },
        {
          title: "Quiz: delivery and pricing",
          type: "QUIZ",
          durationMinutes: 6,
          content: "Make the delivery and pricing calls a client would trust.",
          quiz: {
            questions: [
              {
                prompt: "A client wants the model in a 3D viewer on their Shopify product page. Which format do you send?",
                options: ["STL", "A compressed GLB of a few MB", "Only the .blend file", "A 4K PNG"],
                correct: 1,
                explanation: "GLB is the web and AR standard; keep it light for mobile networks.",
              },
              {
                prompt: "When should the client approve the shape of the model?",
                options: ["After final renders", "At the clay render stage, before texturing", "Never", "After payment only"],
                correct: 1,
                explanation: "Shape changes are cheap before materials and lighting are done.",
              },
              {
                prompt: "A client asks for a high photorealistic hero model at the basic-level price. What is the best response?",
                options: ["Accept and rush it", "Explain the detail levels and offer either a basic model at that price or a revised quote", "Ignore the message", "Deliver a basic model without saying anything"],
                correct: 1,
                explanation: "Be clear about scope; detail level drives time and price.",
              },
            ],
          },
        },
        {
          title: "Assignment: portfolio product render and delivery folder",
          type: "ASSIGNMENT",
          durationMinutes: 90,
          content: "Turn your modelled product into a complete client delivery.",
          assignment: {
            brief: `## Your task
Finish the product you modelled in Module 2 as if for a paying D2C client.

## Steps
1. **UVs and materials:** unwrap and apply PBR materials, including the label artwork.
2. **Lighting and renders:** three studio renders (front, three-quarter, close-up) at 3000 x 3000, one with a transparent background.
3. **Turntable:** an 8-second 1080 x 1080 MP4.
4. **Exports:** .blend (packed), FBX and a GLB under 10 MB tested in a glTF viewer.
5. **README and quote:** formats, scale, polygon count, and what you would charge for this job.

## Deliverable
A Google Drive folder organised like the delivery folder in this module. Submit the folder link.`,
            rubric: [
              { criterion: "Materials and UVs look realistic and labels are sharp", points: 30 },
              { criterion: "Lighting and render quality suit e-commerce", points: 30 },
              { criterion: "Exports work and meet size and format requirements", points: 25 },
              { criterion: "Delivery folder, README and quote are professional", points: 15 },
            ],
            submissionType: "LINK",
          },
        },
      ],
    },
  ],
  finalAssessment: {
    brief: `**Client:** Pitara Home, a Jaipur home decor brand launching a brass table lamp online and wanting a living-room visual for its website.

**Your task**
- Model the brass table lamp at real scale with clean topology (high photorealistic detail).
- Unwrap and texture it with PBR materials, then light and render three studio shots, one with a transparent background.
- Place the lamp in a simple furnished living-room scene and render one interior visual.
- Export a web-ready GLB (under 10 MB) and an FBX, both tested.
- Write a README and a per-model quote with detail level, revisions and timeline.

**Deliver:** A Google Drive link to the delivery folder (renders, turntable optional, models, textures, README) plus a 150-300 word note on your choices.`,
    allowedFormats: ["link", "text", "file"],
    criteria: [
      { id: "model", label: "Model accuracy and topology", weight: 25, critical: true, guide: "Correct proportions at real scale, clean topology, bevels, no mesh errors." },
      { id: "look", label: "Materials and lighting", weight: 25, critical: false, guide: "Believable brass and fabric materials, clean studio lighting and a natural interior mood." },
      { id: "render", label: "Render quality", weight: 20, critical: false, guide: "Sharp, noise-free renders at the requested sizes, transparent version included." },
      { id: "delivery", label: "Working exports and handover", weight: 20, critical: true, guide: "GLB and FBX open correctly, textures included, README and folder are clear." },
      { id: "pricing", label: "Quote and scope", weight: 10, critical: false, guide: "Realistic per-model price with detail level, revisions and timeline stated." },
    ],
  },
};
