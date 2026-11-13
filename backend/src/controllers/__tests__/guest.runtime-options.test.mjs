import test from "node:test";
import assert from "node:assert/strict";

const { __testables } = await import("../guest.controller.js");

const {
  applyAdminControlsToOptions,
  applyExtractedAnswerUpdates,
  buildAdminControlSummaryText,
  buildBusinessNameGuardPrompt,
  buildBudgetRuntimeOptions,
  buildCustomRuntimeOptionCandidate,
  buildDiscoveryCoverageSummary,
  buildCurrentQuestionValidationPrompt,
  buildSupplementalDescriptiveExtractions,
  buildLockedServiceReply,
  buildPersistedAnswersPayload,
  buildSessionStartPrefill,
  buildSupplementalBudgetExtractions,
  buildQuestionDisplayAnswer,
  extractMentionedServiceTools,
  stripAdminDirectiveLines,
  rewriteSinceLeadInSentences,
  stripAllNumberedOptionLines,
  extractNumberedOptionLabelsFromMessage,
  messageUsesExpectedOptionLabels,
  stripQuestionStepLabels,
  findExtractedBudgetMinimumViolation,
  findBudgetMinimumViolationChange,
  getBusinessNameValidationGuardAction,
  getDisplayedQuestionOptions,
  getBudgetMinimumValidationResult,
  normalizeAdviceVisibleOptions,
  normalizeGuestAdvicePayload,
  getQuestionAdminControls,
  getQuestionIdentityType,
  getFastLocalValidationResult,
  getMostRecentMessageContentByRole,
  getPostProposalBudgetFollowupAction,
  getSemanticDependentIndexesForChanges,
  getServiceScopedMessages,
  isBudgetQuestion,
  isProposalRequestMessage,
  mergeExtractedAnswers,
  normalizeAnswerForQuestion,
  parseKnownBrandAffiliationResponse,
  parseAdminControlText,
  resolveNextQuestionIndex,
  shouldReplaceBudgetFallbackQuestion,
  shouldReplaceMismatchedQuestionReply,
  shouldUseConversationalRecovery,
  shouldSkipMessageAnswerExtraction,
  toChronologicalGuestHistory,
  prepareClientFacingQuestions,
  buildServiceAwareOpeningMessage,
} = __testables;

const question = {
  slug: "frontend_framework",
  text: "Which frontend framework do you prefer?",
  type: "single_select",
  options: [
    { label: "Next.js", value: "nextjs" },
    { label: "React", value: "react" },
    { label: "Other", value: "other" },
  ],
};

const runtimeOptionsByQuestionSlug = {
  frontend_framework: [
    { label: "Fast Next.js build", value: "nextjs" },
    { label: "Plain React app", value: "react" },
    { label: "Other", value: "other" },
  ],
};

test("normalizes runtime option labels back to canonical values", () => {
  assert.equal(
    normalizeAnswerForQuestion(question, "Fast Next.js build", runtimeOptionsByQuestionSlug),
    "nextjs"
  );
  assert.equal(
    normalizeAnswerForQuestion(question, "React", runtimeOptionsByQuestionSlug),
    "react"
  );
});

test("persists canonical bySlug answers and readable byQuestionText answers", () => {
  const payload = buildPersistedAnswersPayload(
    { frontend_framework: "nextjs" },
    [question],
    { runtimeOptionsByQuestionSlug }
  );

  assert.equal(payload.bySlug.frontend_framework, "nextjs");
  assert.equal(
    payload.byQuestionText["Which frontend framework do you prefer?"],
    "Fast Next.js build"
  );
  assert.equal(
    payload.uiState.runtimeOptionsByQuestionSlug.frontend_framework[0].label,
    "Fast Next.js build"
  );
});

test("extracts only mentioned admin-managed service tools from user chat context", () => {
  assert.deepEqual(
    extractMentionedServiceTools({
      service: {
        tools: [
          { id: 1, name: "Framer" },
          { id: 2, name: "Webflow" },
          { id: 3, name: "Shopify" },
        ],
      },
      answersPayload: {
        byQuestionText: {
          "What tools do you prefer?": "Framer and Webflow",
        },
      },
      messages: [
        { role: "assistant", content: "Do you prefer Framer, Webflow, or Shopify?" },
        { role: "user", content: "We are deciding between Framer and Webflow for now." },
      ],
    }),
    ["Framer", "Webflow"],
  );
});

test("builds displayed answers from runtime option labels", () => {
  assert.equal(
    buildQuestionDisplayAnswer(question, "nextjs", runtimeOptionsByQuestionSlug),
    "Fast Next.js build"
  );
  assert.equal(
    getDisplayedQuestionOptions(question, runtimeOptionsByQuestionSlug)[0].label,
    "Fast Next.js build"
  );
});

test("detects explicit proposal generation requests from natural chat", () => {
  assert.equal(
    isProposalRequestMessage("I don't want to answer everything, just generate proposal now."),
    true
  );
  assert.equal(
    isProposalRequestMessage("Can you explain the difference between React and Next.js first?"),
    false
  );
});

test("marks conversational recovery when the user asks for guidance instead of a direct field answer", () => {
  assert.equal(
    shouldUseConversationalRecovery({
      userMessage: "Not sure. Which option do you recommend for a small laundry business?",
      validationResult: { status: "info_request" },
      extractedAnswers: [],
    }),
    true
  );
});

test("uses conversational recovery for a greeting on the opening name step", () => {
  assert.equal(
    shouldUseConversationalRecovery({
      userMessage: "hi",
      validationResult: { status: "invalid_answer" },
      extractedAnswers: [],
      currentQuestion: { text: "May I know your name?" },
      isOpeningIntakeStep: true,
    }),
    true
  );
});

test("accepts numeric budget answers that meet the service minimum via fast local validation", () => {
  const result = getFastLocalValidationResult({
    question: { slug: "estimated_budget", text: "What is your estimated budget for this project?" },
    service: { name: "Branding Kit", minBudget: 5000, currency: "INR" },
    userMessage: "5555",
  });

  assert.ok(result);
  assert.equal(result.isValid, true);
  assert.equal(result.status, "valid_answer");
  assert.equal(result.normalizedAnswer, "5555");
});

test("accepts numeric budget answers below the service minimum with the smaller-offer reply", () => {
  const result = getFastLocalValidationResult({
    question: { slug: "estimated_budget", text: "What is your estimated budget for this project?" },
    service: { name: "Branding Kit", minBudget: 5000, currency: "INR" },
    userMessage: "2000",
  });

  assert.ok(result);
  assert.equal(result.isValid, true);
  assert.equal(result.status, "valid_answer");
  assert.equal(result.message, "No problem. Let's start with what fits your budget.");
  assert.doesNotMatch(result.message, /at least|increase/i);
});

test("saves the top number of the chosen budget chip", () => {
  const question = { slug: "project_budget", text: "What is your budget?", type: "single option" };
  const service = { name: "Web Development", minBudget: 10000, currency: "INR" };

  const mid = getFastLocalValidationResult({ question, service, userMessage: "₹25k–50k" });
  assert.equal(mid.isValid, true);
  assert.equal(mid.normalizedAnswer, "INR 50,000");

  const top = getFastLocalValidationResult({ question, service, userMessage: "₹50k–1L" });
  assert.equal(top.normalizedAnswer, "INR 1,00,000");

  const open = getFastLocalValidationResult({ question, service, userMessage: "₹1L+" });
  assert.equal(open.normalizedAnswer, "INR 1,00,000");

  const low = getFastLocalValidationResult({ question, service, userMessage: "Under ₹25k" });
  assert.equal(low.normalizedAnswer, "INR 25,000");
  assert.equal(low.message, "No problem. Let's start with what fits your budget.");

  const hinglish = getFastLocalValidationResult({
    question,
    service,
    userMessage: "Under ₹25k",
    clientLanguage: "hinglish",
  });
  assert.match(hinglish.message, /Koi baat nahi/);
});

test("does not read ages or counts as a budget answer", () => {
  const question = { slug: "project_budget", text: "What is your budget?" };
  const service = { name: "Web Development", minBudget: 10000, currency: "INR" };
  for (const userMessage of ["I'm 25", "5 pages", "10 products", "3 years"]) {
    assert.equal(
      getFastLocalValidationResult({ question, service, userMessage }),
      null,
      `"${userMessage}" must not be accepted as a budget`
    );
  }
});

test("does not use conversational recovery for invalid budget answers", () => {
  assert.equal(
    shouldUseConversationalRecovery({
      userMessage: "2000",
      validationResult: { status: "invalid_answer" },
      extractedAnswers: [{ slug: "estimated_budget", answer: "2000" }],
      currentQuestion: { slug: "estimated_budget", text: "What is your estimated budget for this project?" },
    }),
    false
  );
});

test("scores discovery coverage for early proposal readiness", () => {
  const summary = buildDiscoveryCoverageSummary({
    questions: [
      { slug: "client_name", text: "May I know your name?", required: true },
      { slug: "company_name", text: "What is your business or company name?", required: true },
      { slug: "project_brief", text: "Tell me about your project requirement.", required: true },
      { slug: "budget", text: "What is your budget for this project?", required: true },
      { slug: "timeline", text: "When do you want to launch?", required: false },
    ],
    answersBySlug: {
      client_name: "Ravi",
      company_name: "Cleclo",
      project_brief: "Booking website for laundry pickup and delivery",
    },
  });

  assert.equal(summary.answeredCount, 3);
  assert.equal(summary.criticalAnsweredCount >= 3, true);
  assert.equal(summary.enoughForExplicitRequest, true);
});

test("normalizes popup advice options from numbered chat option objects", () => {
  const options = normalizeAdviceVisibleOptions([
    { number: 1, text: "Shopify (recommended for online stores)" },
    { number: 2, text: "WordPress (with WooCommerce)" },
    { number: 4, text: "Not sure - need suggestion" },
  ]);

  assert.deepEqual(
    options.map((option) => option.label),
    [
      "Shopify (recommended for online stores)",
      "WordPress (with WooCommerce)",
      "Not sure - need suggestion",
    ]
  );
});

test("maps AI recommendation text back to the exact visible option label", () => {
  const visibleOptionObjects = normalizeAdviceVisibleOptions([
    { number: 1, text: "Shopify (recommended for online stores)" },
    { number: 2, text: "WordPress (with WooCommerce)" },
  ]);

  const payload = normalizeGuestAdvicePayload({
    payload: {
      notice: "Recommended: Shopify. It gives you fast performance and strong SEO.",
      placeholder: "e.g. Shopify",
      recommendedAnswer: "Shopify",
    },
    isRecommendationMode: true,
    visibleOptionObjects,
  });

  assert.equal(payload.recommendedAnswer, "Shopify (recommended for online stores)");
  assert.equal(payload.notice, "Recommended: Shopify. It gives you fast performance and strong SEO.");
});

test("keeps binary recommendation answers hidden from visible helper copy", () => {
  const payload = normalizeGuestAdvicePayload({
    payload: {
      notice: "Recommended: Yes. This keeps the launch scope aligned with the stronger flow.",
      placeholder: "e.g. Yes",
      recommendedAnswer: "Yes",
    },
    isRecommendationMode: true,
  });

  assert.equal(payload.recommendedAnswer, "Yes");
  assert.match(payload.notice, /^Recommended direction:/);
  assert.doesNotMatch(payload.notice, /^Recommended:\s*(yes|no)\b/i);
  assert.notEqual(payload.placeholder.toLowerCase(), "e.g. yes");
});

test("clamps budget recommendations to the most affordable visible option", () => {
  const visibleOptionObjects = normalizeAdviceVisibleOptions([
    { number: 1, text: "Within INR 25,000" },
    { number: 2, text: "Within INR 50,000" },
    { number: 3, text: "Within INR 1,00,000" },
    { number: 4, text: "INR 2,50,000+" },
  ]);

  const payload = normalizeGuestAdvicePayload({
    payload: {
      notice: "Recommended: Within INR 2,50,000 so the project has room for advanced features.",
      placeholder: "e.g. Within INR 2,50,000",
      recommendedAnswer: "Within INR 2,50,000",
    },
    isRecommendationMode: true,
    visibleOptionObjects,
    currentQuestion: {
      slug: "estimated_budget",
      text: "What is your estimated budget for this project?",
    },
  });

  assert.equal(payload.recommendedAnswer, "Within INR 25,000");
});

test("reorders displayed options from question-level admin priority directives", () => {
  const prioritizedQuestion = {
    slug: "platform",
    text: "Which platform do you want to launch on?",
    type: "single_select",
    subtitle: "@prioritize: Android and iOS | Android only | iOS only",
    options: [
      { label: "iOS only", value: "ios" },
      { label: "Android only", value: "android" },
      { label: "Android and iOS", value: "both" },
    ],
  };

  assert.deepEqual(
    getDisplayedQuestionOptions(prioritizedQuestion, {}).map((option) => option.label),
    ["Android and iOS", "Android only", "iOS only"]
  );
});

test("maps admin-configured aliases back to the canonical option value", () => {
  const mappedQuestion = {
    slug: "platform",
    text: "Which platform do you want to launch on?",
    type: "single_select",
    subtitle: "@map: cross platform => Android and iOS; both apps => Android and iOS",
    options: [
      { label: "Android only", value: "android" },
      { label: "iOS only", value: "ios" },
      { label: "Android and iOS", value: "both" },
    ],
  };

  assert.equal(
    normalizeAnswerForQuestion(mappedQuestion, "cross platform", {}),
    "both"
  );
});

test("resolves branching from AI-generated option labels back to the canonical option path", () => {
  const questions = [
    {
      slug: "service_type",
      text: "Which service do you need?",
      type: "single_select",
      options: [
        { label: "Website SEO", value: "Website SEO" },
        { label: "Google Business Profile (GMB) Optimization", value: "GMB" },
        { label: "Both Website SEO & GMB", value: "Both" },
      ],
      logic: [
        {
          value: "Google Business Profile (GMB) Optimization",
          condition: "equals",
          nextQuestionSlug: "gmb_status",
        },
      ],
    },
    {
      slug: "website_url",
      text: "What is your website URL?",
      type: "input",
    },
    {
      slug: "gmb_status",
      text: "Do you already have a Google Business Profile?",
      type: "single_select",
      options: [
        { label: "Yes", value: "Yes" },
        { label: "No", value: "No" },
      ],
    },
  ];

  const nextIndex = resolveNextQuestionIndex(questions, 0, "GMB", {
    answersBySlug: { service_type: "GMB" },
    runtimeOptionsByQuestionSlug: {
      service_type: [
        { label: "Local SEO & Google Business Profile (GMB) Optimization", value: "GMB" },
        { label: "Full Website SEO (on-page & technical)", value: "Website SEO" },
        { label: "SEO + GMB end-to-end", value: "Both" },
      ],
    },
  });

  assert.equal(nextIndex, 2);
});

test("supports branching rules that depend on another answered field", () => {
  const questions = [
    {
      slug: "service_type",
      text: "Which service do you need?",
      type: "single_select",
      options: [
        { label: "Website SEO", value: "Website SEO" },
        { label: "Google Business Profile (GMB) Optimization", value: "GMB" },
        { label: "Both Website SEO & GMB", value: "Both" },
      ],
    },
    {
      slug: "seo_goal",
      text: "What is your primary goal from SEO?",
      type: "single_select",
      options: [
        { label: "More Leads", value: "More Leads" },
        { label: "More Sales", value: "More Sales" },
      ],
      logic: [
        {
          field: "service_type",
          value: "Both",
          condition: "equals",
          nextQuestionSlug: "gmb_status",
        },
      ],
      nextQuestionSlug: "estimated_budget",
    },
    {
      slug: "estimated_budget",
      text: "What is your budget?",
      type: "input",
    },
    {
      slug: "gmb_status",
      text: "Do you already have a Google Business Profile?",
      type: "single_select",
      options: [
        { label: "Yes", value: "Yes" },
        { label: "No", value: "No" },
      ],
    },
  ];

  const nextIndex = resolveNextQuestionIndex(questions, 1, "More Leads", {
    answersBySlug: {
      service_type: "Both",
      seo_goal: "More Leads",
    },
    runtimeOptionsByQuestionSlug: {
      service_type: [
        { label: "SEO + GMB end-to-end", value: "Both" },
      ],
    },
  });

  assert.equal(nextIndex, 3);
});

test("merges service and question admin controls with question overrides first", () => {
  const controls = getQuestionAdminControls(
    {
      subtitle: [
        "Choose the best launch platform.",
        "@prioritize: Android and iOS | Android only",
        "@map: cross platform => Android and iOS",
      ].join("\n"),
    },
    [
      "@reply: Keep replies concise.",
      "@recommend: Android and iOS",
      "@prioritize: iOS only",
    ].join("\n")
  );

  assert.equal(controls.recommendedOption, "Android and iOS");
  assert.deepEqual(controls.prioritizeOptions, [
    "Android and iOS",
    "Android only",
    "iOS only",
  ]);
  assert.deepEqual(controls.optionMappings, [
    { source: "cross platform", target: "Android and iOS" },
  ]);
  assert.match(buildAdminControlSummaryText(controls), /prefer Android and iOS/i);
});

test("prefills the first personal-name question from a logged-in user name", () => {
  const questions = [
    {
      slug: "company_name",
      text: "What is your company name?",
      type: "input",
    },
    {
      slug: "client_name",
      text: "What is your name?",
      type: "input",
    },
    {
      slug: "contact_name",
      text: "What is the contact name for this project?",
      type: "input",
    },
  ];

  assert.deepEqual(
    buildSessionStartPrefill({
      questions,
      prefillName: "  Ravindra    Kumar  ",
    }),
    {
      answersBySlug: {
        client_name: "Ravindra Kumar",
        contact_name: "Ravindra Kumar",
      },
      acknowledgedQuestion: questions[1],
      acknowledgedAnswer: "Ravindra Kumar",
    }
  );
});

test("does not prefill when the service has no personal-name question", () => {
  const questions = [
    {
      slug: "company_name",
      text: "What is your company name?",
      type: "input",
    },
  ];

  assert.deepEqual(
    buildSessionStartPrefill({
      questions,
      prefillName: "Ravindra",
    }),
    {
      answersBySlug: {},
      acknowledgedQuestion: null,
      acknowledgedAnswer: "",
    }
  );
});

test("parses admin control directives from free-text fields", () => {
  const parsed = parseAdminControlText([
    "Use this question to confirm the preferred launch path.",
    "@reply: Keep the answer short and direct.",
    "@validate: Treat WooCommerce as WordPress.",
    "@map: woocommerce => WordPress; elementor => WordPress",
  ].join("\n"));

  assert.equal(parsed.contextText, "Use this question to confirm the preferred launch path.");
  assert.deepEqual(parsed.responseRules, ["Keep the answer short and direct."]);
  assert.deepEqual(parsed.validationRules, ["Treat WooCommerce as WordPress."]);
  assert.deepEqual(parsed.optionMappings, [
    { source: "woocommerce", target: "WordPress" },
    { source: "elementor", target: "WordPress" },
  ]);
});

test("applies admin-recommended option ordering deterministically", () => {
  const reordered = applyAdminControlsToOptions(
    [
      { label: "WordPress", value: "wordpress" },
      { label: "Shopify", value: "shopify" },
      { label: "Custom Development", value: "custom" },
    ],
    {
      recommendedOption: "Custom Development",
      prioritizeOptions: ["Shopify"],
      optionMappings: [{ source: "bespoke", target: "Custom Development" }],
    }
  );

  assert.deepEqual(
    reordered.map((option) => option.label),
    ["Custom Development", "Shopify", "WordPress"]
  );
  assert.match(reordered[0].aliases.join(" "), /bespoke/i);
});

test("keeps custom off-menu option answers as-is", () => {
  const durationQuestion = {
    slug: "duration",
    text: "How long would you like to continue SEO services?",
    type: "single_select",
    options: [
      { label: "3 months", value: "3_months" },
      { label: "6 months", value: "6_months" },
      { label: "12 months", value: "12_months" },
    ],
  };

  assert.equal(normalizeAnswerForQuestion(durationQuestion, "2 months", {}), "2 months");
  assert.equal(buildQuestionDisplayAnswer(durationQuestion, "2 months", {}), "2 months");
  assert.equal(normalizeAnswerForQuestion(durationQuestion, "4 months", {}), "4 months");
  assert.equal(buildQuestionDisplayAnswer(durationQuestion, "4 months", {}), "4 months");
});

test("builds a custom runtime option candidate from a direct custom answer for the same question", () => {
  const question = {
    slug: "payment_gateway",
    text: "Which payment method do you prefer right now?",
    type: "single_select",
    options: [
      { label: "Razorpay", value: "razorpay" },
      { label: "PayU", value: "payu" },
      { label: "Cash on Delivery", value: "cod" },
    ],
  };

  const customOption = buildCustomRuntimeOptionCandidate(question, {
    payment_gateway_other: "Chinese payment gateway",
  });

  assert.equal(customOption.label, "Chinese payment gateway");
  assert.equal(customOption.value, "Chinese payment gateway");
});

test("locks the chat to the originally selected service when another service is mentioned", () => {
  assert.equal(
    buildLockedServiceReply({
      currentServiceName: "SEO (Search Engine Optimisation)",
      targetServiceName: "Web Development",
    }),
    "Web Development is a different service from the current SEO (Search Engine Optimisation) service. This chat will stay on SEO (Search Engine Optimisation)."
  );
});

test("scopes proposal history to the active service boundary", () => {
  const messages = [
    {
      role: "assistant",
      content: "Old SEO proposal",
      createdAt: new Date("2026-03-25T09:00:00.000Z"),
    },
    {
      role: "user",
      content: "Create website proposal",
      createdAt: new Date("2026-03-25T09:05:00.000Z"),
    },
    {
      role: "assistant",
      content: "What are your website requirements?",
      createdAt: new Date("2026-03-25T09:10:00.000Z"),
    },
  ];

  const scoped = getServiceScopedMessages(messages, "2026-03-25T09:06:00.000Z");
  assert.deepEqual(
    scoped.map((message) => message.content),
    ["What are your website requirements?"]
  );
});

test("sorts guest history chronologically before returning it to the client", () => {
  const history = toChronologicalGuestHistory([
    {
      role: "assistant",
      content: "Latest reply",
      createdAt: new Date("2026-03-24T10:00:02.000Z"),
    },
    {
      role: "assistant",
      content: "First question",
      createdAt: new Date("2026-03-24T10:00:00.000Z"),
    },
    {
      role: "user",
      content: "My answer",
      createdAt: new Date("2026-03-24T10:00:01.000Z"),
    },
  ]);

  assert.deepEqual(history, [
    { role: "assistant", content: "First question" },
    { role: "user", content: "My answer" },
    { role: "assistant", content: "Latest reply" },
  ]);
});

test("classifies personal-name and business-name questions separately", () => {
  assert.equal(
    getQuestionIdentityType({ slug: "client_name", text: "What is your name?" }),
    "person_name",
  );
  assert.equal(
    getQuestionIdentityType({ slug: "company_name", text: "What is your company or brand name?" }),
    "business_name",
  );
});

test("accepts short business descriptions for about-business questions", () => {
  const result = getFastLocalValidationResult({
    question: {
      slug: "about_business",
      text: "Tell us a little about your business.",
    },
    userMessage: "it is about music",
  });

  assert.ok(result);
  assert.equal(result.isValid, true);
  assert.equal(result.status, "valid_answer");
  assert.equal(result.normalizedAnswer, "it is about music");
});

test("builds the four budget chips (words only, top-of-band values)", () => {
  const options = buildBudgetRuntimeOptions({
    question: {
      slug: "project_budget",
      text: "What is your budget for this website project (minimum INR 10,000)?",
      type: "single_select",
    },
    serviceCurrency: "INR",
    serviceMinBudget: 10000,
  });

  assert.deepEqual(
    options.map((option) => option.label),
    ["Under ₹25k", "₹25k–50k", "₹50k–1L", "₹1L+"]
  );
  assert.equal(options.some((option) => /\$/.test(option.label)), false);
});

test("captures a website brief from the same message as the brand name", () => {
  const questions = [
    { slug: "brand_name", text: "What is your company or brand name?" },
    {
      slug: "project_requirements_detail",
      text: "What are your requirements for this Web Development project in detail?",
    },
    { slug: "budget", text: "What is your budget for this project?" },
  ];

  const extracted = buildSupplementalDescriptiveExtractions({
    message: "Gohype. I need a coded footwear e-commerce website with 3D animation.",
    questions,
    currentQuestion: questions[0],
    currentStep: 0,
    currentAnswer: "Gohype",
  });

  assert.deepEqual(extracted, [
    {
      slug: "project_requirements_detail",
      answer: "I need a coded footwear e-commerce website with 3D animation.",
      confidence: 0.96,
    },
  ]);
});

test("does not capture a descriptive brief when the user only shares the brand name", () => {
  const questions = [
    { slug: "brand_name", text: "What is your company or brand name?" },
    {
      slug: "project_requirements_detail",
      text: "What are your requirements for this Web Development project in detail?",
    },
  ];

  const extracted = buildSupplementalDescriptiveExtractions({
    message: "Gohype",
    questions,
    currentQuestion: questions[0],
    currentStep: 0,
    currentAnswer: "Gohype",
  });

  assert.deepEqual(extracted, []);
});

test("does not auto-capture unrelated future _other answers from a pages selection", () => {
  const questions = [
    {
      slug: "pages_required",
      text: "Which pages do you need?",
      type: "multi_select",
      options: [
        { label: "Home", value: "home" },
        { label: "Shop / Products", value: "shop" },
      ],
    },
    {
      slug: "design_style",
      text: "How would you like your website to look and feel?",
      type: "single_select",
      options: [
        { label: "Clean and modern", value: "clean_modern" },
        { label: "Premium and luxury", value: "premium_luxury" },
        { label: "Other", value: "other" },
      ],
    },
    {
      slug: "design_style_other",
      text: "Please describe your preferred design style.",
      type: "input",
    },
  ];

  const result = applyExtractedAnswerUpdates({
    baseAnswersBySlug: {
      pages_required: "Home, Shop / Products",
    },
    existingAnswersBySlug: {},
    extractedAnswers: [
      {
        slug: "design_style_other",
        answer: "Home, Shop / Products, Product Detail Page, Cart & Checkout, About Us, Contact",
        confidence: 0.96,
      },
    ],
    questionIndexBySlug: new Map(questions.map((question, index) => [question.slug, index])),
    questionsBySlug: new Map(questions.map((question) => [question.slug, question])),
    questionSlugSet: new Set(questions.map((question) => question.slug)),
    runtimeOptionsByQuestionSlug: {},
    currentStep: 0,
    currentQuestion: questions[0],
    ignoreSlug: "pages_required",
    correctionIntent: false,
    logPrefix: "[Test Auto Capture]",
  });

  assert.equal(result.answersBySlug.design_style_other, undefined);
  assert.deepEqual(result.updatedSlugs, []);
});

test("does not auto-capture unrelated future _other answers during a correction flow", () => {
  const questions = [
    {
      slug: "pages_required",
      text: "Which pages do you need?",
      type: "multi_select",
      options: [
        { label: "Home", value: "home" },
        { label: "Shop / Products", value: "shop" },
      ],
    },
    {
      slug: "design_style",
      text: "How would you like your website to look and feel?",
      type: "single_select",
      options: [
        { label: "Clean and modern", value: "clean_modern" },
        { label: "Premium and luxury", value: "premium_luxury" },
        { label: "Other", value: "other" },
      ],
    },
    {
      slug: "design_style_other",
      text: "Please describe your preferred design style.",
      type: "input",
    },
  ];

  const result = applyExtractedAnswerUpdates({
    baseAnswersBySlug: {
      pages_required: "Home, Shop / Products",
    },
    existingAnswersBySlug: {
      pages_required: "Home, Shop / Products",
    },
    extractedAnswers: [
      {
        slug: "design_style_other",
        answer: "Home, Shop / Products, Product Detail Page, Cart & Checkout, About Us, Contact",
        confidence: 0.96,
      },
    ],
    questionIndexBySlug: new Map(questions.map((question, index) => [question.slug, index])),
    questionsBySlug: new Map(questions.map((question) => [question.slug, question])),
    questionSlugSet: new Set(questions.map((question) => question.slug)),
    runtimeOptionsByQuestionSlug: {},
    currentStep: 0,
    currentQuestion: questions[0],
    ignoreSlug: "pages_required",
    correctionIntent: true,
    logPrefix: "[Test Auto Capture]",
  });

  assert.equal(result.answersBySlug.design_style_other, undefined);
  assert.deepEqual(result.updatedSlugs, []);
});

test("does not display captured _other text unless the base option was actually other", () => {
  const question = {
    slug: "design_style",
    text: "How would you like your website to look and feel?",
    type: "single_select",
    options: [
      { label: "Clean and modern", value: "clean_modern" },
      { label: "Premium and luxury", value: "premium_luxury" },
      { label: "Other", value: "other" },
    ],
  };

  const pollutedOptions = getDisplayedQuestionOptions(question, {}, {
    design_style_other: "Home, Shop / Products, Product Detail Page, Cart & Checkout, About Us, Contact",
  });
  assert.equal(
    pollutedOptions.some((option) => /Home, Shop \/ Products/i.test(option.label)),
    false
  );

  const validCustomOptions = getDisplayedQuestionOptions(question, {}, {
    design_style: "other",
    design_style_other: "Dark and futuristic",
  });
  assert.equal(validCustomOptions[0].label, "Dark and futuristic");
});

test("filters orphan _other answers out of persisted payloads", () => {
  const questions = [
    {
      slug: "pages_required",
      text: "Which pages do you need?",
      type: "multi_select",
      options: [
        { label: "Home", value: "home" },
        { label: "Shop / Products", value: "shop" },
      ],
    },
    {
      slug: "design_style",
      text: "How would you like your website to look and feel?",
      type: "single_select",
      options: [
        { label: "Clean and modern", value: "clean_modern" },
        { label: "Premium and luxury", value: "premium_luxury" },
        { label: "Other", value: "other" },
      ],
    },
    {
      slug: "design_style_other",
      text: "Please describe your preferred design style.",
      type: "input",
    },
  ];

  const orphanPayload = buildPersistedAnswersPayload(
    {
      pages_required: "Home, Shop / Products",
      design_style_other: "Dark and futuristic",
    },
    questions,
    { runtimeOptionsByQuestionSlug: {}, existingPayload: {} }
  );

  assert.equal(orphanPayload.bySlug.design_style_other, undefined);
  assert.equal(orphanPayload.byQuestionText["Please describe your preferred design style."], undefined);

  const validPayload = buildPersistedAnswersPayload(
    {
      pages_required: "Home, Shop / Products",
      design_style: "other",
      design_style_other: "Dark and futuristic",
    },
    questions,
    { runtimeOptionsByQuestionSlug: {}, existingPayload: {} }
  );

  assert.equal(validPayload.bySlug.design_style_other, "Dark and futuristic");
  assert.equal(validPayload.byQuestionText["Please describe your preferred design style."], "Dark and futuristic");
});

test("replaces budget fallback text when the actual next question is not budget", () => {
  assert.equal(
    shouldReplaceBudgetFallbackQuestion({
      replyText: "What is your budget for this project?",
      nextQuestion: {
        slug: "design_style",
        text: "How would you like your website to look and feel?",
      },
    }),
    true
  );

  assert.equal(
    shouldReplaceBudgetFallbackQuestion({
      replyText: "What is your budget for this project?",
      nextQuestion: {
        slug: "user_budget",
        text: "What is your budget for this website project?",
      },
    }),
    false
  );
});

test("replaces replies whose question line clearly does not match the active question", () => {
  assert.equal(
    shouldReplaceMismatchedQuestionReply({
      replyText: "What is your budget for this project?",
      nextQuestion: {
        slug: "design_style",
        text: "How would you like your website to look and feel?",
      },
    }),
    true
  );

  assert.equal(
    shouldReplaceMismatchedQuestionReply({
      replyText: "What kind of design direction fits your website best?",
      nextQuestion: {
        slug: "design_style",
        text: "How would you like your website to look and feel?",
      },
    }),
    false
  );
});

test("strips admin directive lines from assistant output before returning it", () => {
  assert.equal(
    stripAdminDirectiveLines([
      "Thanks for sharing.",
      "@reply: Keep replies concise.",
      "Tell us a little about your business.",
    ].join("\n")),
    [
      "Thanks for sharing.",
      "Tell us a little about your business.",
    ].join("\n")
  );
});

test("rewrites repetitive since lead-ins into more natural sentences", () => {
  assert.equal(
    rewriteSinceLeadInSentences([
      "Got it, an e-commerce website.",
      "",
      "Since the store setup can vary a lot, it helps if I understand your brand a bit.",
      "",
      "What’s your name?",
    ].join("\n")),
    [
      "Got it, an e-commerce website.",
      "",
      "The store setup can vary a lot, so it helps if I understand your brand a bit.",
      "",
      "What’s your name?",
    ].join("\n")
  );

  assert.equal(
    rewriteSinceLeadInSentences("Since you want an e-commerce website, The product type and audience will shape the design."),
    "You want an e-commerce website, so the product type and audience will shape the design."
  );
});

test("strips inline question step labels from assistant output before returning it", () => {
  assert.equal(
    stripQuestionStepLabels("Thanks for sharing your brand name, dj group! Q3. Tell us a little about your business."),
    "Thanks for sharing your brand name, dj group! Tell us a little about your business."
  );
});

test("extracts numbered option labels from assistant replies", () => {
  assert.deepEqual(
    extractNumberedOptionLabelsFromMessage([
      "Which capabilities do you need?",
      "1. Product catalog, cart & checkout",
      "2. Online payments (Stripe, PayPal, etc.)",
      "3. 3D product viewer / animations",
    ].join("\n")),
    [
      "Product catalog, cart & checkout",
      "Online payments (Stripe, PayPal, etc.)",
      "3D product viewer / animations",
    ],
  );
});

test("detects when assistant reply options do not match the expected runtime options", () => {
  assert.equal(
    messageUsesExpectedOptionLabels(
      [
        "Which of these do you definitely want for gohype?",
        "1. Inventory Management",
        "2. Product Variations (sizes, colors, etc.)",
        "3. Coupon & Discount System",
      ].join("\n"),
      [
        "Product catalog, cart & checkout",
        "Online payments (Stripe, PayPal, etc.)",
        "3D product viewer / animations",
      ],
    ),
    false,
  );
});

test("removes all numbered option lines so backend can inject the runtime list deterministically", () => {
  assert.equal(
    stripAllNumberedOptionLines([
      "Nice, a footwear e-commerce site sounds like a strong concept.",
      "",
      "1. Inventory Management",
      "2. Product Variations (sizes, colors, etc.)",
      "3. Coupon & Discount System",
    ].join("\n")),
    "Nice, a footwear e-commerce site sounds like a strong concept.",
  );
});

test("skips extractor for an obvious single name answer", () => {
  assert.equal(
    shouldSkipMessageAnswerExtraction({
      message: "ravindra",
      currentQuestion: { slug: "client_name", text: "What is your name?" },
      runtimeOptionsByQuestionSlug: {},
      hasAttachmentContext: false,
      hasUrlContext: false,
      correctionIntent: false,
    }),
    true,
  );
});

test("does not skip extractor when a name reply also contains future answers", () => {
  assert.equal(
    shouldSkipMessageAnswerExtraction({
      message: "my name is ravindra and my brand is cleclo and we provide laundry services",
      currentQuestion: { slug: "client_name", text: "What is your name?" },
      runtimeOptionsByQuestionSlug: {},
      hasAttachmentContext: false,
      hasUrlContext: false,
      correctionIntent: false,
    }),
    false,
  );
});

test("skips extractor for an exact single option reply", () => {
  assert.equal(
    shouldSkipMessageAnswerExtraction({
      message: "Website content",
      currentQuestion: {
        slug: "content_type",
        text: "What type of content do you need?",
        type: "single_select",
        options: [
          { label: "Website content", value: "website_content" },
          { label: "Blog articles", value: "blog_articles" },
          { label: "Social media content", value: "social_media_content" },
        ],
      },
      runtimeOptionsByQuestionSlug: {},
      hasAttachmentContext: false,
      hasUrlContext: false,
      correctionIntent: false,
    }),
    true,
  );
});

test("never asks for team affiliation when a known company name is used as the brand", () => {
  for (const userMessage of ["google", "Instagram"]) {
    const action = getBusinessNameValidationGuardAction({
      question: { slug: "company_name", text: "What is your company or brand name?" },
      userMessage,
    });

    assert.equal(action.type, "accept_known_brand");
    assert.notEqual(action.type, "ask_known_brand_affiliation");
  }
});

test("redirects Catalance brand answers instead of accepting them", () => {
  const action = getBusinessNameValidationGuardAction({
    question: { slug: "company_name", text: "What is your company or brand name?" },
    userMessage: "Catalance",
  });

  assert.equal(action.type, "reserved_platform_brand");
  assert.equal(action.brandName, "Catalance");
});

test("accepts a known company name when the user already shared their role", () => {
  const action = getBusinessNameValidationGuardAction({
    question: { slug: "company_name", text: "What is your company or brand name?" },
    userMessage: "Spinny - I lead marketing there",
  });

  assert.equal(action.type, "accept_known_brand");
  assert.equal(action.brandName, "Spinny");
});

test("keeps a known-brand follow-up pending until the user shares a role", () => {
  const question = { slug: "company_name", text: "What is your company or brand name?" };
  const pendingState = {
    questionSlug: "company_name",
    brandName: "Google",
  };

  assert.equal(
    getBusinessNameValidationGuardAction({
      question,
      userMessage: "yes",
      pendingState,
    }).type,
    "ask_pending_brand_role",
  );

  assert.equal(
    getBusinessNameValidationGuardAction({
      question,
      userMessage: "I am the product manager there",
      pendingState,
    }).type,
    "accept_pending_brand",
  );

  assert.equal(
    getBusinessNameValidationGuardAction({
      question,
      userMessage: "no",
      pendingState,
    }).type,
    "deny_pending_brand",
  );
});

test("parses role-bearing brand affiliation replies as confirmed", () => {
  assert.equal(parseKnownBrandAffiliationResponse("I am the founder"), "confirmed");
  assert.equal(parseKnownBrandAffiliationResponse("yes"), "needs_more_detail");
  assert.equal(parseKnownBrandAffiliationResponse("no"), "denied");
});

test("validation prompt no longer hard-rejects every famous brand name", () => {
  const prompt = buildCurrentQuestionValidationPrompt({
    serviceName: "Web Development",
    servicePrompt: "",
    currentQuestionText: "What is your company or brand name?",
    currentQuestionOptions: [],
    currentQuestionNumberedOptions: [],
    currentQuestionCanonicalOptions: [],
    knownContextByQuestion: {},
    savedResponseContext: "",
    currentQuestionContext: "",
    lastAssistantMessage: "",
    userMessageText: "Google",
    attachmentContextText: "",
    urlContextText: "",
    attachmentInferredAnswer: "",
    validationResponseRules: "Keep the response brief.",
  });

  assert.match(prompt, /Catalance.*project or brand name/i);
  assert.match(prompt, /do NOT automatically reject/i);
});

test("builds an AI-writing prompt for business-name guard replies", () => {
  const prompt = buildBusinessNameGuardPrompt({
    serviceName: "Web Development",
    servicePrompt: "",
    scenario: "ask_known_brand_affiliation",
    brandName: "Google",
    userLastMessage: "google",
    currentQuestion: { slug: "company_name", text: "What is your company or brand name?" },
    answersByQuestionText: { "What is your name?": "Ravindra" },
    answersBySlug: { client_name: "Ravindra" },
    allQuestions: [
      { slug: "client_name", text: "What is your name?" },
      { slug: "company_name", text: "What is your company or brand name?" },
    ],
    runtimeOptionsByQuestionSlug: {},
    lastAssistantMessage: "What is your company or brand name?",
  });

  assert.match(prompt, /writing one assistant message/i);
  assert.match(prompt, /known brand affiliation check/i);
  assert.match(prompt, /Are you part of the team\? What's your role there\?/i);
  assert.match(prompt, /Return strict JSON only/i);
});

test("does not backfill a personal-name field from a business-name answer", () => {
  const questions = [
    { slug: "client_name", text: "What is your name?" },
    { slug: "company_name", text: "What is your company or brand name?" },
  ];

  const result = applyExtractedAnswerUpdates({
    baseAnswersBySlug: { company_name: "Sohan" },
    existingAnswersBySlug: {},
    extractedAnswers: [{ slug: "client_name", answer: "Sohan", confidence: 0.99 }],
    questionIndexBySlug: new Map(questions.map((question, index) => [question.slug, index])),
    questionsBySlug: new Map(questions.map((question) => [question.slug, question])),
    questionSlugSet: new Set(questions.map((question) => question.slug)),
    runtimeOptionsByQuestionSlug: {},
    currentStep: 1,
    currentQuestion: questions[1],
    ignoreSlug: "company_name",
    correctionIntent: false,
    logPrefix: "[Test Auto Capture]",
  });

  assert.deepEqual(result.answersBySlug, { company_name: "Sohan" });
  assert.deepEqual(result.updatedSlugs, []);
});

test("reopens the business-name step when a corrected personal name matches it", () => {
  const questions = [
    { slug: "client_name", text: "What is your name?" },
    { slug: "company_name", text: "What is your company or brand name?" },
    { slug: "about_business", text: "Briefly describe your business and what you offer?" },
  ];

  const result = getSemanticDependentIndexesForChanges(
    questions,
    [
      {
        index: 0,
        slug: "client_name",
        previousValue: "Ravindra",
        nextValue: "Rohan",
      },
    ],
    {
      client_name: "Rohan",
      company_name: "Rohan",
      about_business: "We create CGI videos.",
    },
  );

  assert.deepEqual(result, [1]);
});

test("finds the most recent assistant message for validation context", () => {
  const messages = [
    { role: "assistant", content: "Earlier recommendation" },
    { role: "user", content: "Can you recommend one?" },
    { role: "assistant", content: "I recommend **Cross-platform** for launch speed." },
  ];

  assert.equal(
    getMostRecentMessageContentByRole(messages, "assistant"),
    "I recommend **Cross-platform** for launch speed."
  );
});

test("builds a validation prompt that lets the model accept the assistant recommendation", () => {
  const prompt = buildCurrentQuestionValidationPrompt({
    serviceName: "App Development",
    servicePrompt: "@reply: Keep replies concise.",
    currentQuestionText: "Which platform do you want to launch on?",
    currentQuestionOptions: ["Android only", "iOS only", "Android and iOS"],
    currentQuestionNumberedOptions: [
      "1. Android only",
      "2. iOS only",
      "3. Android and iOS",
    ],
    currentQuestionCanonicalOptions: ["Android only", "iOS only", "Android and iOS"],
    knownContextByQuestion: { "Preferred app type": "Marketplace" },
    savedResponseContext: "Preferred mobile app development approach: Flutter",
    currentQuestionSubtitle: [
      "Choose the launch platform",
      "@recommend: Android and iOS",
      "@map: cross platform => Android and iOS",
    ].join("\n"),
    userMessageText: "okay",
    attachmentContextText: "",
    attachmentInferredAnswer: "",
    lastAssistantMessage:
      "I recommend **Android and iOS** because cross-platform development aligns well with your selected stack.",
    validationResponseRules: "- If VALID: use one short acknowledgement.",
  });

  assert.match(prompt, /Last Assistant Message Shown To User/);
  assert.match(prompt, /I recommend \*\*Android and iOS\*\*/);
  assert.match(prompt, /brief agreement or approval/);
  assert.match(prompt, /set "normalizedAnswer" to the exact recommended option label or value/i);
  assert.match(prompt, /Admin Controls \(highest priority when relevant\)/);
  assert.match(prompt, /Option mapping alias: "cross platform" => "Android and iOS"/);
});

test("detects budget questions from question text", () => {
  assert.equal(
    isBudgetQuestion({ slug: "user_budget", text: "What is your budget for this project?" }),
    true
  );
  assert.equal(
    isBudgetQuestion({ slug: "timeline", text: "When do you want to launch?" }),
    false
  );
});

test("detects late budget update messages outside the active budget step", () => {
  const extracted = buildSupplementalBudgetExtractions({
    message: "update budget 5k",
    currentQuestion: {
      slug: "q_final_notes",
      text: "Is there anything else you want to mention before I prepare the proposal?"
    },
    questions: [
      {
        slug: "q_web_budget",
        text: "What kind of budget range are you planning for this project?"
      },
      {
        slug: "q_final_notes",
        text: "Is there anything else you want to mention before I prepare the proposal?"
      }
    ]
  });

  assert.deepEqual(extracted, [
    {
      slug: "q_web_budget",
      answer: "update budget 5k",
      confidence: 0.99
    }
  ]);
});

test("does not flag late extracted budget updates that go below the service minimum", () => {
  const extractedAnswers = buildSupplementalBudgetExtractions({
    message: "update budget to 5k",
    currentQuestion: {
      slug: "q_final_notes",
      text: "Is there anything else you want to mention before I prepare the proposal?"
    },
    questions: [
      {
        slug: "q_web_budget",
        text: "What kind of budget range are you planning for this project?"
      }
    ]
  });

  assert.equal(extractedAnswers.length > 0, true);
  const violation = findExtractedBudgetMinimumViolation({
    extractedAnswers,
    questionsBySlug: new Map([
      [
        "q_web_budget",
        { slug: "q_web_budget", text: "What kind of budget range are you planning for this project?" }
      ]
    ]),
    service: { name: "Web Development", minBudget: 10000, currency: "INR" }
  });

  assert.equal(violation, null);
});

test("allows post-proposal regeneration when requested budget goes below minimum", () => {
  const action = getPostProposalBudgetFollowupAction({
    userMessage: "update my budget to 5k and regenerate the proposal",
    service: { name: "Web Development", minBudget: 10000, currency: "INR" },
    questions: [
      {
        slug: "q_web_budget",
        text: "What kind of budget range are you planning for this project?"
      }
    ],
    existingAnswersBySlug: { q_web_budget: "10k" },
    runtimeOptionsByQuestionSlug: {}
  });

  assert.ok(action);
  assert.equal(action.blockedMessage, "");
  assert.ok(action.proposedAnswersBySlug);
  assert.match(action.reply, /budget updated to INR 5,000/i);
});

test("prepares a valid post-proposal budget update for regeneration", () => {
  const action = getPostProposalBudgetFollowupAction({
    userMessage: "update my budget to 15k and regenerate the proposal",
    service: { name: "Web Development", minBudget: 10000, currency: "INR" },
    questions: [
      {
        slug: "q_web_budget",
        text: "What kind of budget range are you planning for this project?"
      }
    ],
    existingAnswersBySlug: { q_web_budget: "10k" },
    runtimeOptionsByQuestionSlug: {}
  });

  assert.ok(action);
  assert.equal(action.blockedMessage, "");
  assert.equal(action.proposedAnswersBySlug.q_web_budget, "update my budget to 15k and regenerate the proposal");
  assert.match(action.reply, /budget updated to INR 15,000/i);
});

test("does not reject budget answers below the service minimum", () => {
  const result = getBudgetMinimumValidationResult({
    question: { slug: "user_budget", text: "What is your budget for this project?" },
    service: { name: "Web Development", minBudget: 10000, currency: "INR" },
    answerText: "INR 5000",
  });

  assert.equal(result, null);
});

test("accepts budget answers that meet the service minimum", () => {
  const result = getBudgetMinimumValidationResult({
    question: { slug: "user_budget", text: "What is your budget for this project?" },
    service: { name: "Web Development", minBudget: 10000, currency: "INR" },
    answerText: "15k",
  });

  assert.equal(result, null);
});

test("does not block below-minimum budget corrections for earlier answers", () => {
  const violation = findBudgetMinimumViolationChange({
    changes: [
      {
        index: 0,
        slug: "q_web_budget",
        previousValue: "20k",
        nextValue: "i changed my mind, now my budget is 100rs",
      },
    ],
    questions: [
      { slug: "q_web_budget", text: "What kind of budget range are you planning for this project?" },
    ],
    service: { name: "Web Development", minBudget: 10000, currency: "INR" },
  });

  assert.equal(violation, null);
});

test("lets transcript enrichment apply an explicit lower budget update", () => {
  const merged = mergeExtractedAnswers({
    baseAnswers: { q_web_budget: "10k" },
    extractedAnswers: [
      {
        slug: "q_web_budget",
        answer: "update my budget to 5k",
        confidence: 0.95,
      },
    ],
    validSlugs: new Set(["q_web_budget"]),
    questionsBySlug: new Map([
      [
        "q_web_budget",
        { slug: "q_web_budget", text: "What kind of budget range are you planning for this project?" },
      ],
    ]),
    runtimeOptionsByQuestionSlug: {},
    service: { name: "Web Development", minBudget: 10000, currency: "INR" },
  });

  assert.notEqual(merged.q_web_budget, undefined);
});


test("client-facing questions drop tech-stack questions, chip the budget and ask business name first", () => {
  const prepared = prepareClientFacingQuestions([
    { slug: "client_name", text: "What is your name?" },
    { slug: "company_name", text: "What is your company or brand name?" },
    { slug: "frontend_framework", text: "Which frontend framework do you prefer?", type: "single option" },
    { slug: "backend_technology", text: "Which backend technology should we use?" },
    { slug: "database", text: "Which database do you prefer?" },
    { slug: "hosting", text: "Where should the site be hosted?" },
    { slug: "project_budget", text: "What is your budget for this project?", type: "input" },
    { slug: "timeline", text: "When do you want to launch?" },
  ]);

  assert.deepEqual(
    prepared.map((question) => question.slug),
    ["company_name", "client_name", "project_budget", "timeline"]
  );
  assert.equal(prepared.find((question) => question.slug === "project_budget").type, "single option");
});

test("opening message uses the CATA launch copy", () => {
  assert.equal(
    buildServiceAwareOpeningMessage({ name: "Web Development" }, { slug: "company_name", text: "What is your company or brand name?" }),
    "Hi! I'm CATA. Answer a few quick questions and get your free proposal. What's your business called?"
  );
  assert.equal(
    buildServiceAwareOpeningMessage({ name: "SEO" }, { slug: "client_name", text: "What is your name?" }),
    "Hi! I'm CATA. Answer a few quick questions and get your free proposal. What is your name?"
  );
});
