// WS-D: the fixed texts for approvals, payment points and the handover (Admin → AI PM Control →
// Messages). Kept in their own file so messages.js only spreads them into its catalog.
//
// Amounts ({amount}, {gst}, {total}, {percent}) and the payment {link} are always filled in by code from
// the project's payment plan: the AI never writes or changes them, and these texts are never reworded by
// the AI (they are sent exactly as written here or as the team reworded them in Messages).
//
// `allowMoney: true` marks the few texts that may name an amount or the word payment: the safety check
// (guard.js) then skips only the amount and payment-word rules for them; budget, margin, payout,
// commission, bank or card details, passwords and "a new expert" are still refused.
//
// LOCAL holds the built-in Hindi and Hinglish versions of the client texts. They are used when Rules say
// "Each person's language", the client writes Hindi or Hinglish, and the team has not reworded the text.

const entry = (key, group, kind, label, text, options = {}) => ({
  key,
  group,
  kind,
  label,
  text,
  role: options.role || "ANY",
  vars: options.vars || [],
  hint: options.hint || "",
  ...(options.allowMoney ? { allowMoney: true } : {}),
});

const C = { role: "CLIENT" };
const E = { role: "FREELANCER" };
const MONEY_HINT = "{amount}, {gst} and {total} are filled in from the project's payment plan (with the ₹ sign). {percent} is the part of the project price. Keep {link}.";

export const PAYMENT_MESSAGE_GROUPS = Object.freeze([
  { id: "payments", title: "Payment links", description: "Sent to the client at each payment point of the project's plan, and once a day as a reminder. Amounts and the link come from the payment plan; the AI never changes them." },
  { id: "thanks", title: "Thank you after an approval", description: "Sent when the client approves a part, and when the next part can start." },
  { id: "handover", title: "Handover at the end", description: "Sent once when the last part is approved and everything is paid." },
]);

// prettier-ignore
export const PAYMENT_MESSAGES = Object.freeze([
  // ------------------------------------------------------------ payment links
  entry("pay.request", "payments", "text", "Payment due after an approval", "Hi {name}, thank you for approving {phase}. Before we start {next}, the next payment is due: {percent}% of the project, {amount} + {gst} GST = {total}. You can pay securely here: {link}", { ...C, allowMoney: true, vars: ["name", "phase", "next", "percent", "amount", "gst", "total", "link", "label"], hint: MONEY_HINT }),
  entry("pay.request_final", "payments", "text", "Final payment after the last approval", "Hi {name}, thank you for approving {phase}. The final payment is due before the handover: {percent}% of the project, {amount} + {gst} GST = {total}. You can pay securely here: {link}", { ...C, allowMoney: true, vars: ["name", "phase", "percent", "amount", "gst", "total", "link", "label"], hint: MONEY_HINT }),
  entry("pay.request_due", "payments", "text", "Payment due (sent by a person or on a running project)", "Hi {name}, the next payment for {label} is due: {percent}% of the project, {amount} + {gst} GST = {total}. Work on {next} starts as soon as it is paid. You can pay securely here: {link}", { ...C, allowMoney: true, vars: ["name", "label", "next", "percent", "amount", "gst", "total", "link"], hint: MONEY_HINT }),
  entry("pay.reminder", "payments", "text", "Daily payment reminder", "Hi {name}, a gentle reminder: the payment of {total} for {label} is still open. Work on {next} starts as soon as it is paid. You can pay here: {link} If you have already paid, please ignore this message.", { ...C, allowMoney: true, vars: ["name", "label", "next", "percent", "amount", "gst", "total", "link"], hint: `Sent each working morning, up to the number of days in Rules. ${MONEY_HINT}` }),
  entry("pay.next_handover", "payments", "label", "Name of the step after the final payment", "the final handover", C),
  entry("pay.fact_waiting", "payments", "line", "Daily update: the next part waits", "Work on {next} starts as soon as the link we sent you is paid.", { ...C, vars: ["next"], hint: "A line of the client's daily update while the next part waits. No amounts here: the daily update is not a payment text." }),
  entry("subject.payment", "subjects", "subject", "Payment due", "{title}: next payment", { ...C, allowMoney: true, vars: ["title"] }),
  entry("subject.payment_reminder", "subjects", "subject", "Payment reminder", "{title}: payment reminder", { ...C, allowMoney: true, vars: ["title"] }),

  // ------------------------------------------------------------ thank you after an approval
  entry("thanks.next", "thanks", "line", "Client: approved, the next part starts", "Thank you for approving {phase}. Next up: {next}.", { ...C, vars: ["name", "phase", "next"] }),
  entry("thanks.soon", "thanks", "line", "Client: approved, the next step follows", "Thank you for approving {phase}. We will share the next step with you shortly.", { ...C, vars: ["name", "phase"], hint: "Used when a Catalance project manager still confirms the approval first." }),
  entry("thanks.last", "thanks", "line", "Client: the last part is approved", "Thank you for approving {phase}. We are getting the final handover ready for you.", { ...C, vars: ["name", "phase"] }),
  entry("thanks.paid", "thanks", "line", "Client: paid, the next part starts", "Thank you, {name}. All set for the next part: work on {next} starts now.", { ...C, vars: ["name", "next"] }),
  entry("thanks.expert_next", "thanks", "line", "Expert: approved, the next part starts", "Hi {name}, the client approved {phase}. Thank you! Next up: {next}.", { ...E, vars: ["name", "phase", "next"] }),
  entry("thanks.expert_wait", "thanks", "line", "Expert: approved, the next part starts soon", "Hi {name}, the client approved {phase}. Thank you! The next part, {next}, starts soon. I'll send its tasks as soon as it begins.", { ...E, vars: ["name", "phase", "next"], hint: "Sent while the next part waits. Never mention money to the expert." }),
  entry("thanks.expert_go", "thanks", "line", "Expert: the next part starts now", "Hi {name}, {next} starts now. Its tasks follow in the task list.", { ...E, vars: ["name", "next"] }),
  entry("subject.thanks", "subjects", "subject", "Thank you after an approval", "{title}: thank you", { vars: ["title"] }),

  // ------------------------------------------------------------ handover
  entry("handover.intro", "handover", "text", "Client: the work is complete", "Hi {name}, the work on {label} is complete. Thank you for working with Catalance!", { ...C, vars: ["name", "label"] }),
  entry("handover.files", "handover", "text", "Client: the final files and links", "Your final files and links:\n{links}", { ...C, vars: ["links"], hint: "{links} is one link per line, from the work the expert shared." }),
  entry("handover.files_none", "handover", "line", "Client: no links were shared", "Your Catalance project manager will share the final files with you.", C),
  entry("handover.guide", "handover", "text", "Client: a short guide", "A short guide: keep these links safe, and check everything once more on your phone and your computer. If anything needs a small fix, just reply here.", C),
  entry("handover.review", "handover", "line", "Client: please leave a review", "If you are happy with the work, a short review would mean a lot to us: {link}", { ...C, vars: ["link"], hint: "The link is the Client reviews link (WhatsApp Sales Bot → Links). Left out when that link is not set." }),
  entry("handover.offer", "handover", "line", "Client: one offer for the next service", "Need help with {offer} next? Just reply here and we will set it up for you.", { ...C, vars: ["offer"] }),
  entry("handover.expert", "handover", "line", "Expert: the project is complete", "Hi {name}, the client approved the last part of {project}. Thank you for your work on it!", { ...E, vars: ["name", "project"] }),
  entry("offer.website", "handover", "label", "Offer after a website", "SEO for your new website", C),
  entry("offer.seo", "handover", "label", "Offer after SEO work", "social media for your business", C),
  entry("offer.social", "handover", "label", "Offer after social media", "ads that bring you customers", C),
  entry("offer.ads", "handover", "label", "Offer after ads", "a landing page for your ads", C),
  entry("offer.app", "handover", "label", "Offer after an app", "a website for your app", C),
  entry("offer.other", "handover", "label", "Offer after any other project", "your next project", C),
  entry("subject.handover", "subjects", "subject", "Handover", "{title}: your project is complete", { vars: ["title"] }),
]);

/** Clearly made-up values for the admin preview and the safety check. */
export const PAYMENT_SAMPLE_VARS = Object.freeze({
  next: "Build",
  percent: "40",
  amount: "₹20,000",
  gst: "₹3,600",
  total: "₹23,600",
  links: "https://example.com/final/site\nhttps://example.com/final/files",
  offer: "SEO for your new website",
});

// prettier-ignore
export const PAYMENT_LOCAL_TEXTS = Object.freeze({
  "pay.request": {
    hinglish: "Hi {name}, {phase} approve karne ke liye shukriya. {next} shuru karne se pehle agla payment due hai: project ka {percent}%, {amount} + {gst} GST = {total}. Aap yahan safely pay kar sakte hain: {link}",
    hi: "नमस्ते {name}, {phase} को मंज़ूरी देने के लिए धन्यवाद। {next} शुरू करने से पहले अगला भुगतान बाकी है: प्रोजेक्ट का {percent}%, {amount} + {gst} GST = {total}। आप यहाँ सुरक्षित भुगतान कर सकते हैं: {link}",
  },
  "pay.request_final": {
    hinglish: "Hi {name}, {phase} approve karne ke liye shukriya. Final handover se pehle aakhri payment due hai: project ka {percent}%, {amount} + {gst} GST = {total}. Aap yahan safely pay kar sakte hain: {link}",
    hi: "नमस्ते {name}, {phase} को मंज़ूरी देने के लिए धन्यवाद। फ़ाइनल हैंडओवर से पहले आख़िरी भुगतान बाकी है: प्रोजेक्ट का {percent}%, {amount} + {gst} GST = {total}। आप यहाँ सुरक्षित भुगतान कर सकते हैं: {link}",
  },
  "pay.request_due": {
    hinglish: "Hi {name}, {label} ka agla payment due hai: project ka {percent}%, {amount} + {gst} GST = {total}. Payment hote hi {next} ka kaam shuru hoga. Aap yahan safely pay kar sakte hain: {link}",
    hi: "नमस्ते {name}, {label} का अगला भुगतान बाकी है: प्रोजेक्ट का {percent}%, {amount} + {gst} GST = {total}। भुगतान होते ही {next} का काम शुरू होगा। आप यहाँ सुरक्षित भुगतान कर सकते हैं: {link}",
  },
  "pay.reminder": {
    hinglish: "Hi {name}, ek chhota sa reminder: {label} ka {total} ka payment abhi baaki hai. Payment hote hi {next} ka kaam shuru hoga. Aap yahan pay kar sakte hain: {link} Agar aap pay kar chuke hain, to is message ko ignore kar dijiye.",
    hi: "नमस्ते {name}, एक छोटा सा रिमाइंडर: {label} का {total} का भुगतान अभी बाकी है। भुगतान होते ही {next} का काम शुरू होगा। आप यहाँ भुगतान कर सकते हैं: {link} अगर आप भुगतान कर चुके हैं, तो इस मैसेज को अनदेखा करें।",
  },
  "pay.next_handover": { hinglish: "final handover", hi: "फ़ाइनल हैंडओवर" },
  "thanks.next": { hinglish: "{phase} approve karne ke liye shukriya. Ab agla kaam: {next}.", hi: "{phase} को मंज़ूरी देने के लिए धन्यवाद। अब आगे: {next}।" },
  "thanks.soon": { hinglish: "{phase} approve karne ke liye shukriya. Agla step hum aapko jaldi batayenge.", hi: "{phase} को मंज़ूरी देने के लिए धन्यवाद। अगला कदम हम आपको जल्द बताएँगे।" },
  "thanks.last": { hinglish: "{phase} approve karne ke liye shukriya. Hum aapka final handover ready kar rahe hain.", hi: "{phase} को मंज़ूरी देने के लिए धन्यवाद। हम आपका फ़ाइनल हैंडओवर तैयार कर रहे हैं।" },
  "thanks.paid": { hinglish: "Shukriya, {name}. Sab set hai: {next} ka kaam ab shuru ho raha hai.", hi: "धन्यवाद, {name}। सब तैयार है: {next} का काम अब शुरू हो रहा है।" },
  "handover.intro": { hinglish: "Hi {name}, {label} poora ho gaya hai. Catalance ke saath kaam karne ke liye shukriya!", hi: "नमस्ते {name}, {label} पूरा हो गया है। Catalance के साथ काम करने के लिए धन्यवाद!" },
});

// "your website" for the client (same table as composer.js clientProjectLabel), plus the offer key.
const SERVICE_KINDS = [
  [/web|site|landing|shop|store|ecom/i, "website", { hi: "आपकी वेबसाइट", hinglish: "aapki website" }],
  [/seo/i, "seo", { hi: "आपका SEO काम", hinglish: "aapka SEO kaam" }],
  [/social|instagram|content/i, "social", { hi: "आपका सोशल मीडिया", hinglish: "aapka social media" }],
  [/ads|ppc|marketing|campaign/i, "ads", { hi: "आपके ऐड्स", hinglish: "aapke ads" }],
  [/app|mobile/i, "app", { hi: "आपका ऐप", hinglish: "aapka app" }],
];
const OTHER_KIND = ["other", { hi: "आपका प्रोजेक्ट", hinglish: "aapka project" }];

/** { kind: "website" | "seo" | ... | "other", local: { hi, hinglish } } from the service key or title. */
export const serviceKindOf = ({ serviceKey = "", serviceType = "", title = "" } = {}) => {
  const hint = `${serviceKey || ""} ${serviceType || ""} ${title || ""}`;
  const found = SERVICE_KINDS.find(([pattern]) => pattern.test(hint));
  return found ? { kind: found[1], local: found[2] } : { kind: OTHER_KIND[0], local: OTHER_KIND[1] };
};
