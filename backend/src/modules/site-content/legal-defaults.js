// Default texts of the five legal pages (round 8, W1; senior's final fix list 2.1 and 6.1, 2 Jan 2027).
// Written to match the offer and what the platform really does:
//   20/40/40 + 18% GST, the whole 20% back when no expert is assigned within 48 hours, refunds only by a
//   Catalance manager, free changes until the client approves each part, a project manager runs the
//   project, payments through Razorpay, ad spend paid by the client to the ad platform (our fee and its
//   GST never include it), no hourly contracts and no refunds approved by experts.
// The team reads and edits them in Admin → Website content → Legal pages before launch (each page has
// Save, History and Restore). Body text is plain: an empty line starts a new paragraph and a line that
// starts with "- " is a bullet. The business details block (name, GSTIN, address, email) is shown with
// every page from Admin → Website content → Contact and business, so it is not repeated here.

export const LEGAL_PAGE_SLUGS = Object.freeze(["terms", "privacy", "refund", "fees", "security"]);

export const DEFAULT_LEGAL_UPDATED = "2027-01-02";

const page = (title, sections) =>
  Object.freeze({
    title,
    lastUpdated: DEFAULT_LEGAL_UPDATED,
    sections: Object.freeze(sections.map(([heading, lines]) => Object.freeze({ heading, body: lines.join("\n") }))),
  });

const terms = page("Terms of Service", [
  [
    "About these terms",
    [
      "These terms apply when you use the Catalance website, the Catalance WhatsApp chat or any Catalance service. By using Catalance you agree to them. If you do not agree, please do not use Catalance.",
      "",
      "Catalance is run by the business shown in the business details on this page.",
    ],
  ],
  [
    "What Catalance does",
    [
      "Catalance gets digital work done for you, such as websites, apps, marketing and design.",
      "- You tell us what you need, on our website or on WhatsApp.",
      "- We send you a proposal with the scope, the price and the payment plan.",
      "- When you accept the proposal and pay the first part, we assign a verified expert to your project.",
      "- A Catalance project manager runs your project from start to finish and is your main contact.",
    ],
  ],
  [
    "Prices and payments",
    [
      "Every project has a fixed price for the agreed scope. We do not bill by the hour and there are no hourly contracts.",
      "- Most projects are paid in three parts: 20% to start, 40% at the middle step and 40% before the final delivery. Your proposal shows the exact plan for your project.",
      "- 18% GST is added to each part.",
      "- You pay through Razorpay, our payment partner.",
      "",
      "The Fees and Pricing page explains this in more detail.",
    ],
  ],
  [
    "Ad spend for marketing services",
    [
      "For ads services, the money spent on the ads (the ad spend) is not part of our fee. You pay it directly to the ad platform, such as Meta or Google. Our fee and its GST do not include the ad spend.",
    ],
  ],
  [
    "Changes to the work",
    [
      "Changes are free until you approve each part of the work. When you approve a part, the free changes for that part end.",
      "",
      "Work that is outside the agreed scope is extra. We tell you the price first, and we add it only if you agree.",
    ],
  ],
  [
    "Refunds",
    [
      "If no expert is assigned to your project within 48 hours of your first payment (the 20%), you can ask for that 20% back in full.",
      "",
      "Every refund is checked and approved by a Catalance manager. Experts do not approve refunds. The Refund Policy explains how refunds work.",
    ],
  ],
  [
    "What we need from you",
    [
      "- Give correct details and send what the project needs (content, logins, brand files) on time.",
      "- Reply to questions and review the work, so the project keeps moving.",
      "- Keep the project chat and all payments for the project on Catalance.",
      "- Do not use Catalance for anything illegal or harmful.",
    ],
  ],
  [
    "Experts",
    [
      "Experts are approved by our team before they can be assigned to a project. Your project manager stays in charge of the project and of the expert's work.",
    ],
  ],
  [
    "Your account",
    [
      "You sign in with a one-time code (OTP) sent to your WhatsApp or your email. Keep your account to yourself, and tell us straight away if you think someone else has used it.",
    ],
  ],
  [
    "Changes to these terms",
    [
      "We may update these terms. The date at the top of this page shows when they last changed.",
    ],
  ],
  [
    "Questions",
    [
      "Write to us at the email in the business details on this page, or message us on WhatsApp.",
    ],
  ],
]);

const privacy = page("Privacy Policy", [
  [
    "About this policy",
    [
      "This policy explains what information Catalance collects, why we collect it and how we protect it. It covers our website, our WhatsApp chat, our emails and the Catalance app.",
    ],
  ],
  [
    "What we collect",
    [
      "- Contact details: your name, phone number, email and business name.",
      "- Project details: what you tell us about your project, your messages in the website chat, the WhatsApp chat and the project chat, and the files you share.",
      "- Payment details: the amount, the status and the Razorpay reference of each payment. Razorpay handles your card, UPI and bank details. We do not store them.",
      "- Usage details: the pages you visit and the device and browser you use, collected with cookies and similar tools.",
    ],
  ],
  [
    "How we use it",
    [
      "- To reply to you, prepare your proposal and run your project.",
      "- To find a suitable expert and share with them the project details they need.",
      "- To send you project updates, payment links and sign in codes by WhatsApp, email and in the app.",
      "- To take payments and make refunds through Razorpay.",
      "- To keep Catalance safe and to stop fraud and misuse.",
      "- To improve our website and our services.",
    ],
  ],
  [
    "AI tools",
    [
      "Our website chat, our WhatsApp chat and our AI project manager use AI services to understand messages and to write replies, proposals and project updates. The text of these messages is sent to those AI services only for this purpose.",
    ],
  ],
  [
    "Who we share it with",
    [
      "- The expert on your project gets the project details they need. Phone numbers, emails and outside payment links typed in the project chat are hidden, so you and the expert talk on Catalance.",
      "- Companies that help us run Catalance: Razorpay (payments), Meta (WhatsApp messages), email providers, cloud hosting and file storage, AI services, and analytics tools (Google Analytics, Meta Pixel and Microsoft Clarity).",
      "- Government authorities, when the law requires it.",
      "",
      "We do not sell your personal information.",
    ],
  ],
  [
    "Cookies",
    [
      "We use cookies and your browser's storage to keep you signed in, to remember your settings and to see how the website is used. You can block cookies in your browser, but some parts of the website may then not work.",
    ],
  ],
  [
    "How long we keep it",
    [
      "We keep your information while your account is open and for as long as we need it for your projects, payments, tax records and legal duties.",
    ],
  ],
  [
    "Your choices",
    [
      "You can ask to see, correct or delete your information by writing to us at the email in the business details on this page. Some records, such as payment and tax records, must be kept by law.",
    ],
  ],
  [
    "Security",
    [
      "The Security page explains how we protect your information.",
    ],
  ],
  [
    "Changes to this policy",
    [
      "We may update this policy. The date at the top of this page shows when it last changed.",
    ],
  ],
]);

const refund = page("Refund Policy", [
  [
    "In short",
    [
      "- If no expert is assigned to your project within 48 hours of your first payment, you can get the 20% back in full.",
      "- Every refund is checked and approved by a Catalance manager.",
      "- Changes are free until you approve each part of the work.",
    ],
  ],
  [
    "No expert within 48 hours",
    [
      "You pay 20% to start your project. If we cannot assign an expert within 48 hours of that payment, you can ask for the 20% back in full. You can also choose to wait while we keep looking. Our team will contact you to ask what you prefer.",
    ],
  ],
  [
    "Other refund requests",
    [
      "If you are not happy with the work, tell your project manager first, so we can try to fix it with changes.",
      "",
      "If you still want a refund, a Catalance manager looks at the project, the work done and the payments made, and decides if a full or a part refund is fair. The manager tells you the decision and the reason.",
    ],
  ],
  [
    "Who approves refunds",
    [
      "Only a Catalance manager can approve a refund. Experts cannot approve or refuse refunds, and our AI assistant cannot make refunds.",
    ],
  ],
  [
    "How you get the money back",
    [
      "Approved refunds go back through Razorpay to the way you paid. It usually takes 5 to 7 working days to show in your account. If Razorpay can no longer refund a payment, we pay it back by bank transfer.",
    ],
  ],
  [
    "Ad spend",
    [
      "Ad spend that you pay directly to Meta, Google or another ad platform is not paid to Catalance, so we cannot refund it.",
    ],
  ],
  [
    "How to ask for a refund",
    [
      "Message your project manager in the project chat, or write to us at the email in the business details on this page. Tell us the project name and why you want a refund.",
    ],
  ],
]);

const fees = page("Fees and Pricing", [
  [
    "How pricing works",
    [
      "Each project has one fixed price for the agreed scope. You see it in your proposal before you pay. There is no hourly billing and no extra contract fee.",
    ],
  ],
  [
    "The payment plan",
    [
      "Most projects are paid in three parts:",
      "- 20% to start the project.",
      "- 40% at the middle step, for example after the design is approved.",
      "- 40% before the final delivery, for example before going live.",
      "",
      "Your proposal shows the exact plan for your project.",
    ],
  ],
  [
    "GST",
    [
      "18% GST is added to each part for clients in India. Your proposal and your payment link show the amount with GST. For clients outside India, the proposal shows if GST applies.",
    ],
  ],
  [
    "Clients outside India",
    [
      "We may show you prices in your own currency as a guide. You always pay in Indian rupees (INR), and your bank may use its own exchange rate.",
    ],
  ],
  [
    "How to pay",
    [
      "You pay through Razorpay, with the payment methods Razorpay offers you (such as UPI, cards and net banking). You enter your card, UPI or bank details on Razorpay. Catalance does not see or store them.",
    ],
  ],
  [
    "Ad spend for marketing services",
    [
      "For ads services, the ad spend is not part of our fee. You pay it directly to the ad platform, such as Meta or Google. Our fee and its GST do not include the ad spend.",
    ],
  ],
  [
    "Extra work",
    [
      "Work that is outside the agreed scope is priced separately. We tell you the price first, and we charge it only if you agree.",
    ],
  ],
  [
    "Changes and refunds",
    [
      "Changes are free until you approve each part of the work. If no expert is assigned within 48 hours of your first payment, you can get the 20% back in full. Every refund is approved by a Catalance manager. The Refund Policy has the details.",
    ],
  ],
]);

const security = page("Security", [
  [
    "How we keep Catalance safe",
    [
      "We protect your account, your payments and your project information. This page explains how, in simple words.",
    ],
  ],
  [
    "Signing in",
    [
      "You sign in with a one-time code (OTP) sent to your WhatsApp or your email. Each code works for a short time only. Where a password is used, we store it only in a scrambled (hashed) form, never as plain text.",
    ],
  ],
  [
    "Payments",
    [
      "All payments go through Razorpay. You enter your card, UPI or bank details on Razorpay, and Catalance does not store them. We check every payment with Razorpay before we mark it as paid.",
    ],
  ],
  [
    "Your information",
    [
      "Our website uses HTTPS, so what you send between your device and Catalance is encrypted. Files you upload are kept in cloud storage. Only the people who need your information for your project can see it: your project manager, the expert on your project and our admin team.",
    ],
  ],
  [
    "Project chats",
    [
      "Phone numbers, emails, outside payment links and other contact details typed in the project chat are hidden. This keeps your work and your payments on Catalance and protects you from fraud.",
      "",
      "Pay only through Catalance payment links (Razorpay). Never send money to a personal account.",
    ],
  ],
  [
    "Report a problem",
    [
      "If you find a security problem, or get a message or payment request that looks suspicious, tell us straight away at the email in the business details on this page. Please share enough detail for us to check it, and do not access other people's data.",
    ],
  ],
]);

export const DEFAULT_LEGAL_PAGES = Object.freeze({ terms, privacy, refund, fees, security });
