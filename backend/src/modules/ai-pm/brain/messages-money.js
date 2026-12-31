// Round 5 (P5): the fixed texts of payment answers and paid extra work (Admin → AI PM Control → Messages).
// Kept in their own file so messages.js only spreads them into its catalog.
//
// Payment answers (Rules → "The AI answers payment questions"): what is paid, what is due next and when, the
// amount with GST, the open payment link and where the invoices are. Every amount, date and link is filled in by
// code from the project's payment plan (ai-pm/money-answers.js); the AI never writes or changes them, and these
// texts are never reworded by the AI.
//
// Extra work (Rules → "The AI prices extra work", off by default): the quote from the price table (the row's
// Recommended price + 18% GST, or its Basic or Premium price when the client asks for a smaller or bigger
// version), the payment link after the client's YES, and the notes once it is paid (ai-pm/extras.js).
//
// `allowMoney: true` marks the texts that may name an amount or the word payment (guard.js skips only the amount
// and payment-word rules for them). Expert texts never name money.
//
// MONEY_LOCAL_TEXTS holds the built-in Hindi and Hinglish versions of the client texts (used when Rules say
// "Each person's language", the client writes Hindi or Hinglish, and the team has not reworded the text).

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
const AMOUNT_HINT = "{amount}, {gst} and {total} are filled in by code (with the ₹ sign).";

export const MONEY_MESSAGE_GROUPS = Object.freeze([
  { id: "money_answers", title: "Payment answers", description: "Sent when the client asks about payments (Rules, The AI answers payment questions). The lines that apply are put together in one message. Amounts, dates and links come from the project's payment plan; the AI never changes them. Sent even when client messages are drafts. A discount, a refund or cancelling always goes to a person." },
  { id: "extras", title: "Extra work", description: "Sent when the client asks for work outside the plan and Rules, The AI prices extra work, is on. The price comes from the price table (Bot Control, Price table): the row's Recommended price plus 18% GST, or its Basic or Premium price when the client asks for a smaller or a bigger version. Nothing is added until the client replies YES and pays." },
]);

// prettier-ignore
export const MONEY_MESSAGES = Object.freeze([
  // ------------------------------------------------------------ payment answers
  entry("money.intro", "money_answers", "line", "First line of a payment answer", "Hi {name}, here is where the payments for {label} stand.", { ...C, allowMoney: true, vars: ["name", "label"] }),
  entry("money.paid", "money_answers", "line", "Paid so far", "Paid so far: {paid} of {price} (GST included).", { ...C, allowMoney: true, vars: ["paid", "price"], hint: "{paid} and {price} come from the project's payment plan, with GST." }),
  entry("money.all_paid", "money_answers", "line", "Everything is paid", "Everything in your payment plan is paid. Thank you!", { ...C, allowMoney: true }),
  entry("money.next_due", "money_answers", "line", "The next payment is due now", "The next payment, {amount} + {gst} GST = {total}, is due now. You can pay securely here: {link}", { ...C, allowMoney: true, vars: ["amount", "gst", "total", "link"], hint: `${AMOUNT_HINT} {link} is the open payment link, else the client's Payments page.` }),
  entry("money.next_later", "money_answers", "line", "The next payment is due later", "The next payment, {amount} + {gst} GST = {total}, is due {when}.", { ...C, allowMoney: true, vars: ["amount", "gst", "total", "when"], hint: `${AMOUNT_HINT} {when} says which part's approval makes it due, from the payment plan.` }),
  entry("money.when_phase", "money_answers", "label", "When: after a part is approved", "after {phase} is approved", { ...C, vars: ["phase"], hint: "Used for {when} when the payment plan has no words of its own for it." }),
  entry("money.month_next", "money_answers", "line", "Monthly services: the next month", "The next month starts on {starts}. Its fee is {amount} + {gst} GST = {total}. You can pay here: {link}", { ...C, allowMoney: true, vars: ["starts", "amount", "gst", "total", "link"], hint: AMOUNT_HINT }),
  entry("money.extra_open", "money_answers", "line", "Extra work still to be paid", "Extra work {work}: {total} is still to be paid. You can pay here: {link}", { ...C, allowMoney: true, vars: ["work", "total", "link"] }),
  entry("money.invoice", "money_answers", "line", "Where the invoices are", "You can download the invoice of each payment from your Payments page on Catalance: {link}", { ...C, allowMoney: true, vars: ["link"], hint: "{link} is the client's Payments page, where each paid part has a Download invoice button." }),
  entry("subject.money", "subjects", "subject", "Payment answer", "{title}: your payments", { ...C, allowMoney: true, vars: ["title"] }),

  // ------------------------------------------------------------ extra work
  entry("extra.quote", "extras", "text", "Client: the price of extra work (Recommended)", "Hi {name}, we can add this to your project: {work}. Price: {amount} + {gst} GST = {total}. Usual time: {time}. Reply YES to add it and we will send you the payment link. This price is valid for {days} days. If you would like a smaller or a bigger version, just tell us.", { ...C, allowMoney: true, vars: ["name", "work", "amount", "gst", "total", "time", "days"], hint: `The row's Recommended price: everything the client asked for. ${AMOUNT_HINT}` }),
  entry("extra.quote_basic", "extras", "text", "Client: the price of a smaller version (Basic)", "Hi {name}, here is a smaller version of {work}. Price: {amount} + {gst} GST = {total}. Usual time: {time}. Reply YES to add it and we will send you the payment link. This price is valid for {days} days.", { ...C, allowMoney: true, vars: ["name", "work", "amount", "gst", "total", "time", "days"], hint: `Sent when the client asks for a smaller or simpler version: the row's Basic price. ${AMOUNT_HINT}` }),
  entry("extra.quote_premium", "extras", "text", "Client: the price of a bigger version (Premium)", "Hi {name}, here is the premium version of {work}. Price: {amount} + {gst} GST = {total}. Usual time: {time}. Reply YES to add it and we will send you the payment link. This price is valid for {days} days.", { ...C, allowMoney: true, vars: ["name", "work", "amount", "gst", "total", "time", "days"], hint: `Sent when the client asks for a bigger or premium version: the row's Premium price. A row without a Premium price sends the ask to a person. ${AMOUNT_HINT}` }),
  entry("extra.includes", "extras", "line", "Client: what the price includes", "It includes: {items}.", { ...C, vars: ["items"], hint: "Added to a quote when the price row lists what that version includes." }),
  entry("extra.link", "extras", "text", "Client: the payment link after YES", "Thank you, {name}. Here is the payment link for {work}, {amount} + {gst} GST = {total}: {link} We add the work to your project as soon as it is paid.", { ...C, allowMoney: true, vars: ["name", "work", "amount", "gst", "total", "link"], hint: AMOUNT_HINT }),
  entry("extra.paid", "extras", "text", "Client: paid, the work is added", "Thank you, {name}. Your payment for {work} is received. The work is added to your project and should be ready by {date}.", { ...C, allowMoney: true, vars: ["name", "work", "date"] }),
  entry("extra.approved", "extras", "line", "Client: the extra work is approved", "Thank you for approving the extra work {work}.", { ...C, vars: ["name", "work"] }),
  entry("extra.expert", "extras", "text", "Expert: extra work was added", "Hi {name}, the client added extra work to {project}: {work}. Its tasks are in your list, due by {date}.", { ...E, vars: ["name", "project", "work", "date"], hint: "Never mention money to the expert. Their share is shown in their earnings." }),
  entry("extra.expert_approved", "extras", "line", "Expert: the extra work is approved", "Hi {name}, the client approved the extra work {work}. Thank you!", { ...E, vars: ["name", "work"] }),
  entry("subject.extra", "subjects", "subject", "Extra work", "{title}: extra work", { vars: ["title"] }),
]);

export const MONEY_SAMPLE_VARS = Object.freeze({
  paid: "₹23,600",
  price: "₹59,000",
  when: "after Build is approved",
  work: "Logo",
  time: "3 to 7 days",
  days: "7",
  items: "a logo in 3 styles, 2 rounds of changes",
});

// prettier-ignore
export const MONEY_LOCAL_TEXTS = Object.freeze({
  "money.intro": { hinglish: "Hi {name}, {label} ke payments ki jaankari yeh hai.", hi: "नमस्ते {name}, {label} के भुगतान की जानकारी यह है।" },
  "money.paid": { hinglish: "Ab tak paid: {price} mein se {paid} (GST ke saath).", hi: "अब तक भुगतान: {price} में से {paid} (GST सहित)।" },
  "money.all_paid": { hinglish: "Aapke payment plan ka sab kuch paid hai. Shukriya!", hi: "आपके भुगतान प्लान का सब कुछ चुका दिया गया है। धन्यवाद!" },
  "money.next_due": { hinglish: "Agla payment, {amount} + {gst} GST = {total}, abhi due hai. Aap yahan safely pay kar sakte hain: {link}", hi: "अगला भुगतान, {amount} + {gst} GST = {total}, अभी बाकी है। आप यहाँ सुरक्षित भुगतान कर सकते हैं: {link}" },
  "money.next_later": { hinglish: "Agla payment, {amount} + {gst} GST = {total}, {when} due hoga.", hi: "अगला भुगतान, {amount} + {gst} GST = {total}, {when} देना होगा।" },
  "money.when_phase": { hinglish: "{phase} approve hone par", hi: "{phase} मंज़ूर होने पर" },
  "money.month_next": { hinglish: "Agla mahina {starts} se shuru hoga. Uski fee {amount} + {gst} GST = {total} hai. Aap yahan pay kar sakte hain: {link}", hi: "अगला महीना {starts} से शुरू होगा। उसकी फ़ीस {amount} + {gst} GST = {total} है। आप यहाँ भुगतान कर सकते हैं: {link}" },
  "money.extra_open": { hinglish: "Extra kaam {work}: {total} abhi baaki hai. Aap yahan pay kar sakte hain: {link}", hi: "अतिरिक्त काम {work}: {total} अभी बाकी है। आप यहाँ भुगतान कर सकते हैं: {link}" },
  "money.invoice": { hinglish: "Har payment ka invoice aap Catalance par apne Payments page se download kar sakte hain: {link}", hi: "हर भुगतान का इनवॉइस आप Catalance पर अपने Payments पेज से डाउनलोड कर सकते हैं: {link}" },
  "extra.quote": { hinglish: "Hi {name}, hum yeh aapke project mein jod sakte hain: {work}. Price: {amount} + {gst} GST = {total}. Aam taur par samay: {time}. Jodne ke liye YES reply kijiye, hum aapko payment link bhej denge. Yeh price {days} din tak valid hai. Agar aapko chhota ya bada version chahiye, to bas bataiye.", hi: "नमस्ते {name}, हम यह आपके प्रोजेक्ट में जोड़ सकते हैं: {work}। कीमत: {amount} + {gst} GST = {total}। आम तौर पर समय: {time}। जोड़ने के लिए YES लिखें, हम आपको भुगतान लिंक भेज देंगे। यह कीमत {days} दिन तक मान्य है। अगर आपको छोटा या बड़ा वर्ज़न चाहिए, तो बस बताइए।" },
  "extra.quote_basic": { hinglish: "Hi {name}, {work} ka chhota version yeh hai. Price: {amount} + {gst} GST = {total}. Aam taur par samay: {time}. Jodne ke liye YES reply kijiye, hum aapko payment link bhej denge. Yeh price {days} din tak valid hai.", hi: "नमस्ते {name}, {work} का छोटा वर्ज़न यह है। कीमत: {amount} + {gst} GST = {total}। आम तौर पर समय: {time}। जोड़ने के लिए YES लिखें, हम आपको भुगतान लिंक भेज देंगे। यह कीमत {days} दिन तक मान्य है।" },
  "extra.quote_premium": { hinglish: "Hi {name}, {work} ka premium version yeh hai. Price: {amount} + {gst} GST = {total}. Aam taur par samay: {time}. Jodne ke liye YES reply kijiye, hum aapko payment link bhej denge. Yeh price {days} din tak valid hai.", hi: "नमस्ते {name}, {work} का प्रीमियम वर्ज़न यह है। कीमत: {amount} + {gst} GST = {total}। आम तौर पर समय: {time}। जोड़ने के लिए YES लिखें, हम आपको भुगतान लिंक भेज देंगे। यह कीमत {days} दिन तक मान्य है।" },
  "extra.includes": { hinglish: "Ismein shamil hai: {items}.", hi: "इसमें शामिल है: {items}।" },
  "extra.link": { hinglish: "Shukriya, {name}. {work} ka payment link, {amount} + {gst} GST = {total}: {link} Payment hote hi hum yeh kaam aapke project mein jod denge.", hi: "धन्यवाद, {name}। {work} का भुगतान लिंक, {amount} + {gst} GST = {total}: {link} भुगतान होते ही हम यह काम आपके प्रोजेक्ट में जोड़ देंगे।" },
  "extra.paid": { hinglish: "Shukriya, {name}. {work} ka payment mil gaya hai. Yeh kaam aapke project mein jod diya gaya hai aur {date} tak ready ho jana chahiye.", hi: "धन्यवाद, {name}। {work} का भुगतान मिल गया है। यह काम आपके प्रोजेक्ट में जोड़ दिया गया है और {date} तक तैयार हो जाना चाहिए।" },
  "extra.approved": { hinglish: "Extra kaam {work} approve karne ke liye shukriya.", hi: "अतिरिक्त काम {work} को मंज़ूरी देने के लिए धन्यवाद।" },
});
