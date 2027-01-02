// Default texts of the five legal pages (round 8, W1), editable in Admin → Website content → Legal pages
// (each page has Save, History and Restore).
// round 8 (lead): these defaults are the texts the website already showed before round 8, copied from the
// old page files (the user asked that code does not change the website text). Until the team saves a page
// in admin, the website shows the old page file itself (custom: false in the public answer), so these texts
// are only the starting point of the editor. Body text is plain: an empty line starts a new paragraph and a
// line that starts with "- " is a bullet. The old pages' bold words and the one email link are plain text here.

export const LEGAL_PAGE_SLUGS = Object.freeze(["terms", "privacy", "refund", "fees", "security"]);

// The "last updated" date of the old pages.
export const DEFAULT_LEGAL_UPDATED = "2026-02-23";

const page = (title, sections, lastUpdated = DEFAULT_LEGAL_UPDATED) =>
  Object.freeze({
    title,
    lastUpdated,
    sections: Object.freeze(sections.map(([heading, lines]) => Object.freeze({ heading, body: lines.join("\n") }))),
  });

const terms = page("Terms of Service", [
  [
    "Agreement to Terms",
    [
      "Welcome to Catalance. By accessing our website or using any Catalance services you agree to be bound by these Terms of Service. This agreement is legally binding and includes important information about your legal rights and obligations. If you do not agree to these Terms, please do not use our services.",
    ],
  ],
  [
    "Eligibility and account registration",
    [
      "You must be at least 18 years old (or the age of majority in your jurisdiction) and have legal capacity to enter into a contract.",
      "",
      "You must create an account to access certain features; registration is subject to our approval for lawful reasons. You are responsible for maintaining the confidentiality of your login credentials, and if you register on behalf of a business, you must have authority to bind that entity.",
    ],
  ],
  [
    "Use of the platform",
    [
      "Catalance provides an online marketplace where clients post projects and freelancers offer services. We are not a party to the contracts between clients and freelancers. The contract for project delivery remains between the client and freelancer and may include escrow instructions and related documents.",
      "",
      "Catalance users remain responsible for taxes and legal compliance. Users grant Catalance a non-exclusive license to use any content they post, and agree not to:",
      "",
      "- Violate applicable laws",
      "- Submit false information",
      "- Attempt to bypass platform policies",
      "- Engage in fraud or spam",
      "- Interfere with platform security",
      "",
      "Users should keep communication and payments on-platform for security, auditability, and dispute support.",
    ],
  ],
  [
    "Fees and payments",
    [
      "Commercial terms and payment requirements are shown during the project flow and may vary by contract type.",
      "",
      "Users must keep payment activity on-platform and follow milestone and approval workflows as defined by the service.",
    ],
  ],
  [
    "Refunds and disputes",
    [
      "Clients may request refunds within 180 days of payment, but Catalance reserves the right to mediate disputes. In case of conflict, users should attempt resolution via messaging; Catalance may offer mediation but is not obligated to decide the dispute.",
      "",
      "Users agree to pursue arbitration or legal remedies in Delhi, India, unless prohibited by law.",
    ],
  ],
  [
    "Limitation of liability",
    [
      "Catalance provides the platform as is and disclaims all warranties. We are not liable for indirect, incidental, or consequential damages.",
    ],
  ],
  [
    "Modification and termination",
    [
      "Catalance may modify these Terms at any time and will update the Last Updated date. Continued use constitutes acceptance.",
      "",
      "Catalance may terminate or suspend accounts at its discretion. Users may close their accounts after fulfilling their obligations.",
    ],
  ],
]);

const privacy = page("Privacy Policy", [
  [
    "Introduction",
    [
      "This Privacy Policy explains how Catalance collects, uses, stores, and shares personal information. This policy applies to users and visitors, and Catalance may update it from time to time with a revised \"Last updated\" date.",
    ],
  ],
  [
    "Information we collect",
    [
      "We collect information you provide directly, including name, email, password, profile details, payment information, identity documents, and uploaded content.",
      "",
      "We also collect data automatically, such as device details, IP address, log data, usage statistics, cookies, transaction data, and approximate geolocation.",
      "",
      "We may receive information from third parties such as identity verification and payment processors to detect fraud and support risk assessment.",
    ],
  ],
  [
    "Legal basis for processing",
    [
      "We process personal data to perform contracts (for example, payments and support), pursue legitimate interests (for example, improving and securing the platform), comply with legal obligations (for example, anti-money-laundering requirements), and obtain consent when required.",
      "",
      "As reflected in comparable marketplace policies, legitimate interest processing is balanced against users' rights.",
    ],
  ],
  [
    "How we use information",
    [
      "We use information to:",
      "",
      "- Create and manage accounts",
      "- Enable communications between users",
      "- Process payments and provide support",
      "- Improve and personalize services",
      "- Conduct research and analytics",
      "- Protect marketplace integrity and prevent fraud",
      "- Send service and marketing communications with opt-out",
      "- Comply with legal obligations",
    ],
  ],
  [
    "Sharing of information",
    [
      "Catalance shares data with service providers and other users as necessary to perform contracts. We may also share information with regulators or prospective buyers in corporate transactions.",
      "",
      "We do not sell personal information. Some marketplace platforms offer a \"Do Not Sell My Personal Information\" option under the CCPA; Catalance follows the principle of not selling personal data.",
    ],
  ],
  [
    "Data retention",
    [
      "We retain personal information only as long as necessary for the purposes described in this policy or as required by law.",
    ],
  ],
  [
    "Cookies and tracking technologies",
    [
      "We use cookies to recognize users, improve functionality, analyze usage, and deliver targeted advertising. Users can manage cookie preferences via browser settings.",
      "",
      "Similar to major platform policies, Catalance may not respond to Do Not Track signals.",
    ],
  ],
  [
    "International data transfers",
    [
      "If personal data is transferred outside India, we will implement appropriate safeguards, including standard contractual clauses where required.",
    ],
  ],
  [
    "Data security",
    [
      "We implement administrative, technical, and physical safeguards to protect personal information.",
      "",
      "Industry best practices can include measures such as multi-factor authentication, HTTPS/HSTS encryption, malware and spam scanning, and controls aligned with standards like SOC 2, PCI DSS, and ISO 27001/27018. Catalance aims to follow similar best practices over time.",
    ],
  ],
  [
    "Your rights",
    [
      "Depending on your jurisdiction, you may have the right to access, rectify, delete, or port your personal data, object to or restrict processing, and withdraw consent where processing is based on consent.",
    ],
  ],
  [
    "Children's privacy",
    [
      "Our services are intended for users at least 18 years old. Catalance does not knowingly collect personal information from children under 13 and does not offer services intended for children.",
    ],
  ],
  [
    "Updates",
    [
      "We may update this Privacy Policy from time to time and will post the revised version with an updated \"Last updated\" date. Continued use of the service after updates constitutes acceptance.",
    ],
  ],
]);

const refund = page("Refund Policy and Fees & Pricing", [
  [
    "Introduction",
    [
      "Catalance aims for satisfaction but recognizes that refunds may be necessary.",
    ],
  ],
  [
    "Eligibility and time frame",
    [
      "Clients may request a refund within 180 days of payment. Refunds may apply to fixed-price milestone payments or unused escrow funds.",
      "",
      "Refunds for hourly contracts are at the freelancer's discretion. Depending on contract terms and work status, a freelancer may issue a full, partial, or no refund.",
    ],
  ],
  [
    "Refund process",
    [
      "1. Initiate request: The client selects \"Request Refund\" and provides a reason.",
      "",
      "2. Freelancer response: The freelancer may approve or decline. If approved, the refunded amount is credited back to the client's original payment method, typically within three to five business days.",
      "",
      "3. Dispute or mediation: If the freelancer declines, the client may open a dispute. Catalance offers mediation for eligible fixed-price contracts.",
    ],
  ],
  [
    "Refund of fees",
    [
      "If a client receives a refund, Catalance will refund the corresponding freelancer service fee.",
      "",
      "Contract initiation fees and processing charges are non-refundable after payment.",
    ],
  ],
  [
    "Refund to payment method or credit balance",
    [
      "Funds are returned to the original payment method when possible. In some cases, funds may be added as account credit based on payment partner constraints and account settings.",
      "",
      "Catalance allows clients to choose either Catalance credit or a refund to the original payment method. Refunds cannot be sent to a different payment method.",
    ],
  ],
  [
    "Fees and Pricing",
    [
      "Catalance's fee structure covers payment processing, fraud prevention, and platform development.",
    ],
  ],
  [
    "For freelancers",
    [
      "A service fee is charged on each payment earned. The applicable fee is variable by contract.",
      "",
      "Catalance will display the applicable fee before a job is accepted and fix it for the contract's duration. If a payment is refunded to a client, Catalance will refund the corresponding service fee.",
    ],
  ],
  [
    "For clients",
    [
      "Clients pay a marketplace or transaction fee on each payment. Catalance may also charge a one-time contract initiation fee.",
      "",
      "Catalance's fee is disclosed at checkout and may vary by transaction size and payment method. Catalance charges a one-time contract initiation fee that is non-refundable once payment is made. This covers onboarding and dispute services.",
    ],
  ],
  [
    "Other costs",
    [
      "Currency conversion fees may apply when paying in currencies other than INR.",
      "",
      "Clients and freelancers are responsible for applicable taxes. GST or VAT may be added where required by law.",
    ],
  ],
]);

const fees = page("Fees and Pricing", [
  [
    "Overview",
    [
      "Catalance's fee structure covers payment processing, fraud prevention, dispute support, and continued platform development. All applicable fees are displayed before payment confirmation.",
    ],
  ],
  [
    "For freelancers",
    [
      "A service fee is charged on each payment earned through the platform. Catalance uses contract-based fee logic, and rates may vary by project type and agreement terms.",
      "",
      "The applicable fee is shown before a job is accepted and remains fixed for that contract's duration. If a payment is refunded to a client, Catalance refunds the corresponding freelancer service fee for that transaction.",
    ],
  ],
  [
    "For clients",
    [
      "Clients pay a marketplace or transaction fee on payments made through Catalance. Fees are disclosed at checkout and may vary based on transaction size, payment method, and contract setup.",
      "",
      "Catalance also charges a one-time contract initiation fee per contract. Once payment is completed, this initiation fee is non-refundable because it covers onboarding, platform operations, and dispute-support services.",
    ],
  ],
  [
    "Other costs",
    [
      "Currency conversion fees may apply when paying in currencies other than INR. Clients and freelancers are responsible for applicable taxes, and GST or VAT may be added where required by law.",
    ],
  ],
  [
    "Fee transparency and updates",
    [
      "Catalance may update fees from time to time. Any new fee schedule is published in-product and shown before a transaction is confirmed. Continued use after an update means the revised fees apply to future transactions.",
    ],
  ],
]);

const security = page("Security", [
  [
    "Security commitment",
    [
      "Catalance is committed to protecting accounts, transactions, and communication on the platform through layered administrative, technical, and operational controls.",
    ],
  ],
  [
    "How to report vulnerabilities",
    [
      "If you discover a vulnerability or security issue, email security@catalance.in .",
      "",
      "Please include enough detail for triage, such as affected page or endpoint, reproduction steps, impact, and any proof-of-concept material that helps confirm the issue.",
      "",
      "Catalance follows responsible-disclosure principles, acknowledges valid reports, and may recognize contributors in a \"Security Hall of Fame\".",
    ],
  ],
  [
    "Platform safeguards",
    [
      "Catalance aims to follow recognized best practices such as encrypted transport, hardened authentication flows, suspicious activity monitoring, and secure infrastructure operations.",
      "",
      "Controls can include practices often used across modern marketplaces, such as multi-factor authentication support, HTTPS/HSTS protections, and malware/spam scanning workflows.",
    ],
  ],
  [
    "User security best practices",
    [
      "- Use strong, unique passwords and rotate them periodically.",
      "- Enable multi-factor authentication when available.",
      "- Keep communication and payments on-platform for protection and dispute traceability.",
      "- Report suspicious messages, payment requests, or account activity immediately.",
    ],
  ],
]);

export const DEFAULT_LEGAL_PAGES = Object.freeze({ terms, privacy, refund, fees, security });
