// Receipt email for the first 20% paid from WhatsApp (sales flow, CONTRACTS.md "D").
// Pure: builds { subject, title, html, text } for the existing sender (lib/email-service.js sendEmail,
// which wraps `html` in the Catalance email layout). Says to keep it as the payment receipt (no GST invoice exists) and uses
// the admin `company` setting. Never mentions refunds (the spec: only when the lead asks).

import { proposalPagePath } from "./constants.js";

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

export const formatInr = (amount) => `₹${Math.round(Number(amount) || 0).toLocaleString("en-IN")}`;

const formatIstDate = (date) => {
  try {
    return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(date);
  } catch {
    return new Date(date).toISOString();
  }
};

const TEXTS = Object.freeze({
  en: {
    subject: ({ total, title }) => `Payment received: ${total} for ${title}`,
    title: "Payment received, thank you!",
    hello: ({ name }) => (name ? `Hi ${name},` : "Hi,"),
    intro: ({ total, title }) => `We received your payment of ${total} to start "${title}".`,
    amountPaid: "Amount paid",
    breakup: ({ base, gst, pct }) => `${base} (${pct}% of the price) + ${gst} GST (18%)`,
    projectPrice: "Project price",
    priceValue: ({ price }) => `${price} + GST`,
    paymentId: "Payment ID",
    date: "Date",
    nextTitle: "What's next",
    next: [
      "Choose the experts you'd like to send your project to, on WhatsApp or on your proposal page.",
      "When an expert accepts, your project starts.",
      "Next payments: 40% when you approve phase 2 (the first half of the work), and 40% when phase 4 is done and everything is handed over (each + 18% GST).",
    ],
    invoice: "Keep this email as your payment receipt.",
    view: "View your proposal",
    gstin: "GSTIN",
  },
  hi: {
    subject: ({ total, title }) => `भुगतान मिल गया: ${total}, ${title}`,
    title: "भुगतान मिल गया, धन्यवाद!",
    hello: ({ name }) => (name ? `नमस्ते ${name},` : "नमस्ते,"),
    intro: ({ total, title }) => `"${title}" शुरू करने के लिए आपका ${total} का भुगतान मिल गया है।`,
    amountPaid: "भुगतान की गई राशि",
    breakup: ({ base, gst, pct }) => `${base} (कीमत का ${pct}%) + ${gst} GST (18%)`,
    projectPrice: "प्रोजेक्ट की कीमत",
    priceValue: ({ price }) => `${price} + GST`,
    paymentId: "पेमेंट ID",
    date: "तारीख",
    nextTitle: "आगे क्या होगा",
    next: [
      "WhatsApp पर या अपने प्रपोज़ल पेज पर वे एक्सपर्ट चुनिए जिन्हें आप अपना प्रोजेक्ट भेजना चाहते हैं।",
      "जैसे ही कोई एक्सपर्ट स्वीकार करेगा, आपका प्रोजेक्ट शुरू हो जाएगा।",
      "अगले भुगतान: फेज़ 2 (पहला आधा काम) मंज़ूर करने पर 40%, और फेज़ 4 पूरा होने और सब कुछ सौंपे जाने पर 40% (हर एक + 18% GST)।",
    ],
    invoice: "इस ईमेल को अपने भुगतान की रसीद के रूप में रखें।",
    view: "अपना प्रपोज़ल देखें",
    gstin: "GSTIN",
  },
  hinglish: {
    subject: ({ total, title }) => `Payment mil gaya: ${total}, ${title}`,
    title: "Payment mil gaya, shukriya!",
    hello: ({ name }) => (name ? `Hi ${name},` : "Hi,"),
    intro: ({ total, title }) => `"${title}" shuru karne ke liye aapka ${total} ka payment mil gaya hai.`,
    amountPaid: "Payment amount",
    breakup: ({ base, gst, pct }) => `${base} (price ka ${pct}%) + ${gst} GST (18%)`,
    projectPrice: "Project price",
    priceValue: ({ price }) => `${price} + GST`,
    paymentId: "Payment ID",
    date: "Date",
    nextTitle: "Aage kya hoga",
    next: [
      "WhatsApp par ya apne proposal page par woh experts chuniye jinhe aap apna project bhejna chahte hain.",
      "Jaise hi koi expert accept karega, aapka project shuru ho jayega.",
      "Agle payments: 40% jab aap phase 2 (pehla aadha kaam) approve karein, aur 40% jab phase 4 poora ho aur sab kuch handover ho jaye (har ek + 18% GST).",
    ],
    invoice: "Is email ko apne payment ki receipt ke roop mein rakhiye.",
    view: "Apna proposal dekhiye",
    gstin: "GSTIN",
  },
});

const pickTexts = (language) => TEXTS[language] || TEXTS.en;

/**
 * @param {object} input
 * @param {object} input.prepayment  WhatsAppPrepayment row (baseAmount, gstAmount, totalAmount, clientPrice, razorpayPaymentId, paidAt, projectId)
 * @param {object} [input.project]   { id, title }
 * @param {object} [input.company]   settings `company`: { legalName, gstin, address }
 * @returns {{ subject: string, title: string, html: string, text: string }}
 */
export const buildReceiptEmail = ({ prepayment, project = null, company = {}, language = "en", frontendUrl = "", name = "", now = Date.now } = {}) => {
  const t = pickTexts(language);
  const title = String(project?.title || "your project").trim().slice(0, 140) || "your project";
  const total = formatInr(prepayment?.totalAmount);
  const base = formatInr(prepayment?.baseAmount);
  const gst = formatInr(prepayment?.gstAmount);
  const price = formatInr(prepayment?.clientPrice);
  const pct = prepayment?.clientPrice > 0 ? Math.round((Number(prepayment.baseAmount) * 100) / Number(prepayment.clientPrice)) : 20;
  const paidAt = prepayment?.paidAt ? new Date(prepayment.paidAt) : new Date(now());
  const cleanName = String(name || "").trim().slice(0, 80);
  const projectId = prepayment?.projectId || project?.id || "";
  const link = frontendUrl && projectId ? `${String(frontendUrl).replace(/\/+$/, "")}${proposalPagePath(projectId)}` : "";
  const legalName = String(company?.legalName || "").trim() || "Catalance";
  const gstin = String(company?.gstin || "").trim();
  const address = String(company?.address || "").trim();

  const rows = [
    [t.amountPaid, `${total}`],
    ["", t.breakup({ base, gst, pct })],
    [t.projectPrice, t.priceValue({ price })],
    ...(prepayment?.razorpayPaymentId ? [[t.paymentId, String(prepayment.razorpayPaymentId)]] : []),
    [t.date, formatIstDate(paidAt)],
  ];

  const companyLines = [legalName, gstin ? `${t.gstin}: ${gstin}` : "", address].filter(Boolean);

  const html = [
    `<p>${escapeHtml(t.hello({ name: cleanName }))}</p>`,
    `<p>${escapeHtml(t.intro({ total, title }))}</p>`,
    `<table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px">`,
    ...rows.map(
      ([label, value]) =>
        `<tr><td style="padding:6px 0;color:#6b7280;vertical-align:top">${escapeHtml(label)}</td><td style="padding:6px 0;text-align:right;font-weight:600">${escapeHtml(value)}</td></tr>`
    ),
    `</table>`,
    `<p style="margin-bottom:6px;font-weight:600">${escapeHtml(t.nextTitle)}</p>`,
    `<ul style="padding-left:18px;margin-top:0">${t.next.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>`,
    `<p><strong>${escapeHtml(t.invoice)}</strong></p>`,
    link ? `<p><a class="button" href="${escapeHtml(link)}">${escapeHtml(t.view)}</a></p>` : "",
    `<p style="font-size:12px;color:#6b7280;margin-top:24px">${companyLines.map(escapeHtml).join("<br>")}</p>`,
  ]
    .filter(Boolean)
    .join("\n");

  const text = [
    t.hello({ name: cleanName }),
    "",
    t.intro({ total, title }),
    "",
    ...rows.map(([label, value]) => (label ? `${label}: ${value}` : `  ${value}`)),
    "",
    `${t.nextTitle}:`,
    ...t.next.map((line) => `- ${line}`),
    "",
    t.invoice,
    ...(link ? ["", `${t.view}: ${link}`] : []),
    "",
    ...companyLines,
  ].join("\n");

  return { subject: t.subject({ total, title }), title: t.title, html, text };
};
