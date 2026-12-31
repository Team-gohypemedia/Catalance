// Round 4 (F): the fixed texts for monthly services (social media, SEO, ads) in Admin → AI PM Control →
// Messages → "Monthly services". Spread into messages.js like the payment texts (messages-payments.js).
//
// Amounts ({amount}, {gst}, {total}) and the payment {link} are filled in by code from the month's row
// (ProjectBillingPeriod: the full monthly fee + 18% GST); the AI never writes or changes them. {starts} and
// {ends} are the month's first and last day. No change rounds or round numbers are named here.
// BILLING_LOCAL_TEXTS holds the built-in Hinglish and Hindi versions, used when the person writes Hinglish or
// Hindi and the team has not reworded the text.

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
const MONEY_HINT = "{amount}, {gst} and {total} are the month's fee, GST and total (with the ₹ sign), filled in by code. {starts} is the day the month starts. Keep {link}.";

export const BILLING_MESSAGE_GROUPS = Object.freeze([
  {
    id: "monthly",
    title: "Monthly services",
    description:
      "Social media, SEO and ads billed by the month (Admin → Services → Payment plan → Billing: Monthly). Before each new month the client gets the link for the full monthly fee, one reminder, and a note when the month waits for the payment. The new month's plan starts after the payment.",
  },
]);

// prettier-ignore
export const BILLING_MESSAGES = Object.freeze([
  entry("month.request", "monthly", "text", "Client: the next month's payment link", "Hi {name}, the next month of {label} starts on {starts}. The monthly fee is {amount} + {gst} GST = {total}. You can pay securely here: {link} The new month's plan starts as soon as it is paid.", { ...C, allowMoney: true, vars: ["name", "label", "starts", "ends", "amount", "gst", "total", "link"], hint: `Sent once, the number of days before the month that the service's Billing setting says. ${MONEY_HINT}` }),
  entry("month.reminder", "monthly", "text", "Client: the one reminder", "Hi {name}, a gentle reminder: the monthly fee of {total} for the month of {label} starting {starts} is still open. You can pay here: {link} If you have already paid, please ignore this message.", { ...C, allowMoney: true, vars: ["name", "label", "starts", "ends", "amount", "gst", "total", "link"], hint: `Sent once only, the number of days after the link that the service's Billing setting says, while it is unpaid. ${MONEY_HINT}` }),
  entry("month.overdue", "monthly", "text", "Client: the month waits for the payment", "Hi {name}, the new month of {label} was due to start on {starts}. It starts as soon as the monthly fee of {total} is paid. You can pay here: {link}", { ...C, allowMoney: true, vars: ["name", "label", "starts", "ends", "amount", "gst", "total", "link"], hint: `Sent once on the start day when the month is still unpaid. The project manager also gets a decision. ${MONEY_HINT}` }),
  entry("month.paid", "monthly", "line", "Client: thank you, the month is booked", "Thank you, {name}. All set for the next month of {label}: it starts on {starts}.", { ...C, vars: ["name", "label", "starts"], hint: "Sent when the client pays before the month starts. No amounts here." }),
  entry("month.started", "monthly", "text", "Client: the new month starts", "Thank you, {name}. The new month of {label} starts today and runs until {ends}. We will keep you posted here as usual.", { ...C, vars: ["name", "label", "starts", "ends"], hint: "Sent when the new month's plan starts (the start day, or at once when it was paid late)." }),
  entry("month.expert_started", "monthly", "text", "Expert: the new month starts", "Hi {name}, a new month of work on {project} starts today and runs until {ends}. Its tasks follow in the task list.", { ...E, vars: ["name", "project", "starts", "ends"], hint: "Never mention money to the expert." }),
  entry("subject.month_payment", "subjects", "subject", "Next month's payment", "{title}: next month's payment", { ...C, allowMoney: true, vars: ["title"] }),
  entry("subject.month_reminder", "subjects", "subject", "Monthly payment reminder", "{title}: monthly payment reminder", { ...C, allowMoney: true, vars: ["title"] }),
  entry("subject.month_started", "subjects", "subject", "The new month starts", "{title}: the new month starts", { vars: ["title"] }),
]);

/** Clearly made-up values for the admin preview and the safety check. */
export const BILLING_SAMPLE_VARS = Object.freeze({
  starts: "Monday 1 February",
  ends: "Wednesday 3 March",
});

// prettier-ignore
export const BILLING_LOCAL_TEXTS = Object.freeze({
  "month.request": {
    hinglish: "Hi {name}, {label} ka agla mahina {starts} se shuru hoga. Monthly fee {amount} + {gst} GST = {total} hai. Aap yahan safely pay kar sakte hain: {link} Payment hote hi naye mahine ka plan shuru ho jayega.",
    hi: "नमस्ते {name}, {label} का अगला महीना {starts} से शुरू होगा। मासिक फ़ीस {amount} + {gst} GST = {total} है। आप यहाँ सुरक्षित भुगतान कर सकते हैं: {link} भुगतान होते ही नए महीने का प्लान शुरू हो जाएगा।",
  },
  "month.reminder": {
    hinglish: "Hi {name}, ek chhota sa reminder: {label} ke {starts} se shuru hone wale mahine ki monthly fee {total} abhi baaki hai. Aap yahan pay kar sakte hain: {link} Agar aap pay kar chuke hain, to is message ko ignore kar dijiye.",
    hi: "नमस्ते {name}, एक छोटा सा रिमाइंडर: {label} के {starts} से शुरू होने वाले महीने की मासिक फ़ीस {total} अभी बाकी है। आप यहाँ भुगतान कर सकते हैं: {link} अगर आप भुगतान कर चुके हैं, तो इस मैसेज को अनदेखा करें।",
  },
  "month.overdue": {
    hinglish: "Hi {name}, {label} ka naya mahina {starts} se shuru hona tha. Monthly fee {total} pay hote hi yeh shuru ho jayega. Aap yahan pay kar sakte hain: {link}",
    hi: "नमस्ते {name}, {label} का नया महीना {starts} से शुरू होना था। मासिक फ़ीस {total} का भुगतान होते ही यह शुरू हो जाएगा। आप यहाँ भुगतान कर सकते हैं: {link}",
  },
  "month.paid": {
    hinglish: "Shukriya, {name}. {label} ke agle mahine ke liye sab set hai: yeh {starts} se shuru hoga.",
    hi: "धन्यवाद, {name}। {label} के अगले महीने के लिए सब तैयार है: यह {starts} से शुरू होगा।",
  },
  "month.started": {
    hinglish: "Shukriya, {name}. {label} ka naya mahina aaj se shuru hai aur {ends} tak chalega. Hum aapko yahan pehle ki tarah update dete rahenge.",
    hi: "धन्यवाद, {name}। {label} का नया महीना आज से शुरू है और {ends} तक चलेगा। हम आपको यहाँ पहले की तरह अपडेट देते रहेंगे।",
  },
  "month.expert_started": {
    hinglish: "Hi {name}, {project} par kaam ka naya mahina aaj se shuru hai aur {ends} tak chalega. Iske tasks task list mein aa rahe hain.",
    hi: "नमस्ते {name}, {project} पर काम का नया महीना आज से शुरू है और {ends} तक चलेगा। इसके टास्क टास्क लिस्ट में आ रहे हैं।",
  },
});
