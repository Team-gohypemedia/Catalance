// Knowledge base for the catalance.in/try demo assistant.
//
// Generic descriptions of how Catalance works. Deliberately no hard numbers (fees, counts, response
// times, guarantees): anything firm-specific is confirmed by the Catalance team.

const text = (...parts) => parts.join("\n");

export const KNOWLEDGE = [
  {
    id: "overview",
    title: "What is Catalance?",
    tags: ["catalance", "about", "what is catalance", "marketplace", "hire freelancers", "kya hai"],
    content: text(
      "Catalance is a marketplace that connects businesses with vetted freelancers and agencies for digital projects.",
      "• Clients describe what they need, get a clear proposal, and are matched with freelancers whose skills fit the project.",
      "• Work runs in milestones, with payments tied to approved milestones.",
      "• A project manager can help with scoping, coordination and quality checks."
    ),
  },
  {
    id: "services",
    title: "Services you can hire for",
    tags: ["services", "what can i hire", "website", "mobile app", "ai agents", "automation", "ui ux", "seo", "marketing", "branding", "logo"],
    content: text(
      "Common project types on Catalance:",
      "• Website development: business sites, landing pages, e-commerce stores and web apps",
      "• Mobile app development: Android and iOS apps, including cross-platform builds",
      "• AI agents & automation: chatbots, WhatsApp bots, AI assistants and workflow automation",
      "• UI/UX design: user flows, wireframes, app and dashboard design, prototypes",
      "• SEO: audits, technical fixes, keyword and content plans",
      "• Digital marketing: social media, paid ads and campaign management",
      "• Branding: logo, visual identity, packaging and brand guidelines"
    ),
  },
  {
    id: "how-it-works",
    title: "How hiring works: proposal → match → start",
    tags: ["how it works", "how does catalance work", "process", "steps", "hire", "how to hire", "hiring process", "matching", "kaise kaam karta hai"],
    content: text(
      "Hiring on Catalance follows a simple path:",
      "1. Describe your project: the service, what you want built, budget and timeline.",
      "2. Get a proposal: your requirements become a structured proposal with scope, deliverables, milestones and timeline.",
      "3. See matches: freelancers and agencies are ranked by skills, experience, budget fit and availability.",
      "4. Send the proposal: pick a freelancer and send it; they can accept, suggest changes or decline.",
      "5. Start work: agree the milestones, then work and payments move milestone by milestone.",
      "In this demo you can do steps 1-4 right in the chat."
    ),
  },
  {
    id: "proposals",
    title: "What goes into a project proposal",
    tags: ["proposal", "project brief", "scope", "requirements", "deliverables", "milestones", "edit proposal"],
    content: text(
      "A proposal turns your idea into something a freelancer can quote on: service and title, a summary and key features, deliverables, a suggested milestone split with amounts, the timeline and a budget band.",
      "You can revise a proposal any time by sharing new details; the latest version becomes the active one."
    ),
  },
  {
    id: "vetting",
    title: "How freelancers are vetted",
    tags: ["vetted", "verification", "quality", "trusted", "profile", "ratings", "reviews", "verified"],
    content: text(
      "Freelancers on Catalance go through onboarding before they are matched with clients: a profile and skills review including portfolio work, verification of identity and contact details, and ratings and reviews from completed projects.",
      "In this demo the freelancer profiles shown are fictional samples, not real Catalance freelancers."
    ),
  },
  {
    id: "payments",
    title: "Payments and milestones",
    tags: ["payment", "payments", "pay", "how do payments work", "milestone", "escrow", "advance", "refund", "safe", "money", "paisa"],
    content: text(
      "Projects are split into milestones. Payment for a milestone is linked to the work being delivered and approved, so you pay as the project progresses rather than all up front.",
      "• Each milestone has a clear deliverable and amount.",
      "• You review the work before approving the milestone.",
      "• If something goes wrong, the Catalance team can help resolve it.",
      "Exact payment terms, fees and refund rules are confirmed by the Catalance team for your project."
    ),
  },
  {
    id: "project-manager",
    title: "Project manager support",
    tags: ["project manager", "pm", "support", "manager", "coordination", "consultation", "talk to team", "human", "agent"],
    content: text(
      "A Catalance project manager can help you scope the project, choose the right freelancer, set milestones and keep work on track.",
      "You can reach the team from the Contact page on catalance.in."
    ),
  },
  {
    id: "pricing",
    title: "How much will my project cost?",
    tags: ["price", "pricing", "price of", "cost of", "how much", "how much does", "what will it cost", "cost", "budget", "rates", "charges", "fees", "kitna", "kharcha"],
    content: text(
      "Project cost depends on the scope, the freelancer and the timeline. You set a budget in your proposal; freelancers can accept it or suggest a different amount.",
      "• A clear scope and feature list gets you more accurate quotes.",
      "• Agencies usually cost more than individual freelancers but bring a full team.",
      "• Trimming optional features is the easiest way to fit a smaller budget.",
      "Platform fees, if any, are confirmed by the Catalance team."
    ),
  },
  {
    id: "become-freelancer",
    title: "Joining Catalance as a freelancer",
    tags: ["become a freelancer", "join as freelancer", "freelancer signup", "find work", "get projects", "agency signup"],
    content: text(
      "Freelancers and agencies can join Catalance by creating a profile with their services, skills and portfolio. After onboarding they receive project proposals from clients.",
      "Sign-up happens on the Catalance website."
    ),
  },
  {
    id: "demo",
    title: "About this demo",
    tags: ["demo", "is this real", "sample", "fake", "are freelancers real", "official", "bot", "whatsapp"],
    content: text(
      "This is a demo of Catalance's AI hiring assistant.",
      "• Proposals you create are kept in this chat only.",
      "• Freelancer profiles are fictional samples, and their replies are simulated.",
      "• Nothing is charged and no real freelancer is contacted.",
      "To hire for real, use the Catalance website."
    ),
  },
];

const STOP = new Set(["the", "a", "an", "is", "are", "do", "does", "how", "what", "i", "my", "to", "of", "on", "in", "it", "can", "you", "me", "for", "and", "work"]);

const words = (value) =>
  String(value || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w));

/** Keyword search: tag phrase hits weigh most, then word overlap with title/tags/content. */
export const searchKnowledge = (query, { limit = 2 } = {}) => {
  const q = String(query || "").toLowerCase();
  const qWords = words(q);
  const scored = KNOWLEDGE.map((doc) => {
    let score = 0;
    for (const tag of doc.tags) if (q.includes(tag)) score += tag.includes(" ") ? 6 : 4;
    const hay = `${doc.title} ${doc.tags.join(" ")}`.toLowerCase();
    const body = doc.content.toLowerCase();
    for (const w of qWords) {
      if (hay.includes(w)) score += 2;
      else if (body.includes(w)) score += 1;
    }
    return { doc, score };
  })
    .filter((r) => r.score >= 3)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(1, limit)).map((r) => r.doc);
};

export const knowledgeDigest = () => KNOWLEDGE.map((d) => `## ${d.title}\n${d.content}`).join("\n\n");
