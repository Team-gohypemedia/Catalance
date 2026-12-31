// State of the Admin → Services payment plan editor (ServicePaymentPlanEditor.jsx).
//   { mode: "default" | "custom", draft: { parts: [{ percentage: string, dueAfterCompletedPhases, label: { en, hinglish, hi } }] },
//     billing: { mode: "one_time" | "monthly", linkDaysBefore: string, reminderAfterDays: string } }
// "default" saves paymentPlan: null (the service uses the default plan, one-time).
// Round 4 (F): "monthly" billing is stored on the service's plan (so the plan is the service's own).
import {
    DEFAULT_MONTHLY_BILLING,
    clonePaymentPlan,
    defaultPaymentPlanFor,
    planBilling,
    validatePaymentPlan
} from "@/shared/lib/service-payment-plan";

/** A plan as editable fields (percentages as text, every language present). */
export const editablePlan = (plan) => ({
    parts: clonePaymentPlan(plan).parts.map((part) => ({
        percentage: String(part.percentage),
        dueAfterCompletedPhases: part.dueAfterCompletedPhases,
        label: { en: part.label?.en || "", hinglish: part.label?.hinglish || "", hi: part.label?.hi || "" }
    }))
});

/** Billing as editable fields (days as text). One-time unless the saved plan says monthly. */
export const editableBilling = (plan) => {
    const billing = planBilling(plan);
    return {
        mode: billing ? "monthly" : "one_time",
        linkDaysBefore: String(billing?.linkDaysBefore ?? DEFAULT_MONTHLY_BILLING.linkDaysBefore),
        reminderAfterDays: String(billing?.reminderAfterDays ?? DEFAULT_MONTHLY_BILLING.reminderAfterDays)
    };
};

/** The editor state for a service from GET /admin/services (paymentPlan null = the default). */
export const buildPlanEditorState = (service = null) => {
    const defaults = defaultPaymentPlanFor(service?.id || service?.slug, service?.name);
    return service?.paymentPlan
        ? { mode: "custom", draft: editablePlan(service.paymentPlan), billing: editableBilling(service.paymentPlan) }
        : { mode: "default", draft: editablePlan(defaults), billing: editableBilling(null) };
};

/** The billing fields as the plan's `billing` (left out for one-time). */
export const toBillingInput = (billing) =>
    billing?.mode === "monthly"
        ? {
              mode: "monthly",
              linkDaysBefore: String(billing.linkDaysBefore ?? "").trim() === "" ? undefined : Number(billing.linkDaysBefore),
              reminderAfterDays: String(billing.reminderAfterDays ?? "").trim() === "" ? undefined : Number(billing.reminderAfterDays)
          }
        : undefined;

/** The draft as the plan shape validatePaymentPlan reads (empty languages left out). */
export const toPlanInput = (draft, billing = null) => {
    const input = {
        parts: (draft?.parts || []).map((part) => ({
            percentage: Number(String(part.percentage).trim() === "" ? NaN : part.percentage),
            dueAfterCompletedPhases: Number(part.dueAfterCompletedPhases),
            label: Object.fromEntries(Object.entries(part.label || {}).filter(([, text]) => String(text || "").trim()))
        }))
    };
    const billingInput = toBillingInput(billing);
    return billingInput ? { ...input, billing: billingInput } : input;
};

/** What to send as paymentPlan on save → { paymentPlan, errors }. null = use the default plan. */
export const planEditorPayload = (editor) => {
    if (!editor || editor.mode !== "custom") return { paymentPlan: null, errors: [] };
    const { value, errors } = validatePaymentPlan(toPlanInput(editor.draft, editor.billing));
    return { paymentPlan: value, errors };
};
