// Catalance's real policies as starter training for the WhatsApp bot (Admin → WhatsApp Bot Control →
// "Add Catalance's policies"). Every fact is taken from the website or the code, never invented; the
// source is named above each entry. The admin reviews it in the editor and saves and publishes it
// like any other training, so nothing here reaches clients without an admin.
//
//   withStarterContent(content) → { content, changes, skipped }
//     adds the FAQs and notes that are not there yet (same question or title = already there);
//     never changes or removes the admin's own entries.
//
// Keep this in step with the pages it quotes when they change.

import { applyTeachOperations, validateContent } from "./content.js";

const sameText = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

export const STARTER_FAQS = Object.freeze([
  // src/components/pages/RefundPolicy.jsx
  {
    question: "Can I get a refund?",
    answer:
      "Yes. You can ask for a refund within 180 days of payment. Refunds can apply to fixed-price milestone payments or unused escrow funds. For hourly contracts the refund is at the expert's discretion (full, partial or none, depending on the contract and the work done).",
  },
  // src/components/pages/RefundPolicy.jsx
  {
    question: "How do I ask for a refund and how long does it take?",
    answer:
      "On the website, choose \"Request Refund\" and give the reason. The expert can approve or decline. If approved, the money goes back to your original payment method, usually within 3 to 5 business days. If the expert declines, you can open a dispute; Catalance offers mediation for eligible fixed-price contracts.",
  },
  // src/components/pages/RefundPolicy.jsx
  {
    question: "Which fees are not refunded?",
    answer:
      "The one-time contract initiation fee and processing charges are non-refundable once payment is made. Refunds go to the original payment method (or as Catalance credit if you choose); they cannot be sent to a different payment method.",
  },
  // backend/src/modules/projects/project-payment-plan.js (plan used by new projects) + 18% GST
  {
    question: "How do I pay for a project?",
    answer:
      "Step by step through the Catalance website: 20% to start the project, 40% after phases 1 and 2 are verified, and the final 40% after phase 4 is verified. 18% GST is added to each payment.",
  },
  // src/components/pages/FeesPricing.jsx + RefundPolicy.jsx (fees section)
  {
    question: "Are there any Catalance fees?",
    answer:
      "Clients pay a marketplace or transaction fee on each payment, shown at checkout, and may pay a one-time contract initiation fee (non-refundable once paid). GST may be added where the law requires it. Currency conversion fees may apply when paying in a currency other than INR.",
  },
  // src/shared/data/sopTemplates.js (default phases) + the project flow in agent.js
  {
    question: "How does a project work on Catalance?",
    answer:
      "You tell us what you need and we write your project proposal. You pick experts and send it to them; an expert accepts and quotes. After you hire, the work runs in 4 phases: onboarding and requirements, core work and 50% delivery, final work and 100% delivery, then QA, handover and closure. Each phase is verified, and the payments follow the verified phases.",
  },
  // src/components/pages/ContactUs.jsx
  {
    question: "How do I contact the Catalance team?",
    answer:
      "Email support@catalance.in or call +91 7056063693 during business hours (10 am to 6 pm IST, Monday to Friday). We aim to reply within two business days. Security issues: security@catalance.in.",
  },
]);

export const STARTER_NOTES = Object.freeze([
  // backend/src/modules/whatsapp-agent/sales/constants.js (SERVICES)
  {
    title: "Services Catalance offers",
    text: [
      "Website development, app development, software development, SEO, social media management, performance marketing (Meta and Google ads), branding kits and logos, creative and design, WhatsApp chatbots, AI automation, voice agents, lead generation, video services, CGI videos, 3D modeling, influencer marketing, UGC marketing, writing and content, customer support, and CRM and ERP solutions.",
      "Prices: only from the price table (every price + 18% GST). The final price depends on the work and is confirmed in the experts' quotes.",
    ].join("\n\n"),
  },
]);

/** The starter FAQs and notes the content does not have yet, added to it. */
export const withStarterContent = (content) => {
  const current = validateContent(content || {}).value;
  const addFaqs = STARTER_FAQS.filter((faq) => !current.faqs.some((own) => sameText(own.question, faq.question)));
  const addNotes = STARTER_NOTES.filter((note) => !current.notes.some((own) => sameText(own.title, note.title)));
  const skipped = [
    ...STARTER_FAQS.filter((faq) => !addFaqs.includes(faq)).map((faq) => `Already there: "${faq.question}"`),
    ...STARTER_NOTES.filter((note) => !addNotes.includes(note)).map((note) => `Already there: "${note.title}"`),
  ];
  if (!addFaqs.length && !addNotes.length) return { content: current, changes: [], skipped };
  const result = applyTeachOperations(current, { add_faqs: addFaqs, add_notes: addNotes });
  return { content: validateContent(result.content).value, changes: result.changes, skipped: [...skipped, ...result.skipped] };
};
