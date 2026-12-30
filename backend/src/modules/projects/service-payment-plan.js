// A service's payment plan (Admin → Services, Service.paymentPlan) and its words ({plan}).
// The pure code lives in src/shared/lib/service-payment-plan.js so the admin page's live preview
// uses exactly the same rules; this path stays the backend's import (the WhatsApp bot, the proposal,
// the receipt, project-payment-plan.js). The database lookup is in ./service-plan-lookup.js.
//
// Exports: PLAN_LANGUAGES, MAX_PLAN_PARTS, MAX_PHASES, MAX_LABEL_LENGTH, DEFAULT_PAYMENT_PLAN,
// WEBSITE_PAYMENT_PLAN, validatePaymentPlan, planOrDefault, describePaymentPlan, advancePercentage,
// paymentPartLabel, isWebsiteService, defaultPaymentPlanFor, clonePaymentPlan.

export * from "../../../../src/shared/lib/service-payment-plan.js";
