// Catalance's real policies as starter training for the WhatsApp bot (Admin → WhatsApp Bot Control →
// "Add Catalance's policies"). Every fact is taken from the website or the code, never invented; the
// source is named above each entry. The admin reviews it in the editor and saves and publishes it
// like any other training, so nothing here reaches clients without an admin.
//
//   withStarterContent(content, { frontendUrl }) → { content, changes, skipped }
//     adds the FAQs and notes that are not there yet (same question or title = already there);
//     never changes or removes the admin's own entries.
//
// Money: the payment plan and the only refund promise are the business documents' words (the same
// as the Sales Bot's, brain/prompt.js → sales/options-api.js). Any other refund question points to
// the website's Refund Policy page (src/components/pages/RefundPolicy.jsx), which is not repeated
// here, so the bot never promises more than the written policy.
//
// Keep this in step with the pages it quotes when they change.

import { applyTeachOperations, validateContent } from "./content.js";
import { paymentPlanLine, refund48hLine, refundAnswerLine, refundPolicyLink } from "./prompt.js";
import { DEFAULT_PAYMENT_PLAN, WEBSITE_PAYMENT_PLAN, describePaymentPlan } from "../../projects/service-payment-plan.js";

const sameText = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

/** The starter FAQs, with links to `frontendUrl` (the website). */
export const starterFaqs = (frontendUrl = "https://catalance.in") => [
  // The business documents (48-hour rule) + src/components/pages/RefundPolicy.jsx (linked, not repeated)
  {
    question: "Can I get a refund?",
    answer: refundAnswerLine("en", frontendUrl),
  },
  // src/components/pages/RefundPolicy.jsx (linked, not repeated)
  {
    question: "How do I ask for a refund and how long does it take?",
    answer: `How to ask for a refund, how long it takes and which fees are refunded are all on our Refund Policy page: ${refundPolicyLink(frontendUrl)}. Our team can help too: type *agent*.`,
  },
  // The payment plans (Admin → Services → Payment plan; defaults in src/shared/lib/service-payment-plan.js)
  {
    question: "How do I pay for a project?",
    answer: `${paymentPlanLine("en")} Websites: ${describePaymentPlan(WEBSITE_PAYMENT_PLAN)}. Your proposal shows the plan for your service.`,
  },
  // src/components/pages/FeesPricing.jsx
  {
    question: "Are there any Catalance fees?",
    answer:
      "Clients pay a marketplace or transaction fee on each payment, shown at checkout, and may pay a one-time contract initiation fee. GST may be added where the law requires it. Currency conversion fees may apply when paying in a currency other than INR.",
  },
  // src/shared/data/sopTemplates.js (default phases) + the project flow in agent.js
  {
    question: "How does a project work on Catalance?",
    answer: `You tell us what you need and we prepare your proposal with its price. ${refund48hLine("en")} After you hire, the work runs in 4 phases: onboarding and requirements, core work and 50% delivery, final work and 100% delivery, then QA, handover and closure. Each phase is verified, and the payments follow your service's plan, shown on your proposal. For most services: ${describePaymentPlan(DEFAULT_PAYMENT_PLAN)}.`,
  },
  // src/components/pages/ContactUs.jsx
  {
    question: "How do I contact the Catalance team?",
    answer:
      "Email support@catalance.in or call +91 7056063693 during business hours (10 am to 6 pm IST, Monday to Friday). We aim to reply within two business days. Security issues: security@catalance.in.",
  },
];

export const STARTER_FAQS = Object.freeze(starterFaqs().map((faq) => Object.freeze(faq)));

export const STARTER_NOTES = Object.freeze([
  // backend/src/modules/whatsapp-agent/sales/constants.js (SERVICES)
  {
    title: "Services Catalance offers",
    text: [
      "Website development, app development, software development, SEO, social media management, performance marketing (Meta and Google ads), branding kits and logos, creative and design, WhatsApp chatbots, AI automation, voice agents, lead generation, video services, CGI videos, 3D modeling, influencer marketing, UGC marketing, writing and content, customer support, and CRM and ERP solutions.",
      "Prices: only from the price table (every price + 18% GST). The proposal shows the price for the client's work; it depends on what they need.",
    ].join("\n\n"),
  },
]);

/** The starter FAQs and notes the content does not have yet, added to it. */
export const withStarterContent = (content, { frontendUrl = "https://catalance.in" } = {}) => {
  const current = validateContent(content || {}).value;
  const faqs = starterFaqs(frontendUrl);
  const addFaqs = faqs.filter((faq) => !current.faqs.some((own) => sameText(own.question, faq.question)));
  const addNotes = STARTER_NOTES.filter((note) => !current.notes.some((own) => sameText(own.title, note.title)));
  const skipped = [
    ...faqs.filter((faq) => !addFaqs.includes(faq)).map((faq) => `Already there: "${faq.question}"`),
    ...STARTER_NOTES.filter((note) => !addNotes.includes(note)).map((note) => `Already there: "${note.title}"`),
  ];
  if (!addFaqs.length && !addNotes.length) return { content: current, changes: [], skipped };
  const result = applyTeachOperations(current, { add_faqs: addFaqs, add_notes: addNotes });
  return { content: validateContent(result.content).value, changes: result.changes, skipped: [...skipped, ...result.skipped] };
};
