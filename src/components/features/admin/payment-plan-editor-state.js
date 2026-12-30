// State of the Admin → Services payment plan editor (ServicePaymentPlanEditor.jsx).
//   { mode: "default" | "custom", draft: { parts: [{ percentage: string, dueAfterCompletedPhases, label: { en, hinglish, hi } }] } }
// "default" saves paymentPlan: null (the service uses the default plan).
import {
    clonePaymentPlan,
    defaultPaymentPlanFor,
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

/** The editor state for a service from GET /admin/services (paymentPlan null = the default). */
export const buildPlanEditorState = (service = null) => {
    const defaults = defaultPaymentPlanFor(service?.id || service?.slug, service?.name);
    return service?.paymentPlan
        ? { mode: "custom", draft: editablePlan(service.paymentPlan) }
        : { mode: "default", draft: editablePlan(defaults) };
};

/** The draft as the plan shape validatePaymentPlan reads (empty languages left out). */
export const toPlanInput = (draft) => ({
    parts: (draft?.parts || []).map((part) => ({
        percentage: Number(String(part.percentage).trim() === "" ? NaN : part.percentage),
        dueAfterCompletedPhases: Number(part.dueAfterCompletedPhases),
        label: Object.fromEntries(Object.entries(part.label || {}).filter(([, text]) => String(text || "").trim()))
    }))
});

/** What to send as paymentPlan on save → { paymentPlan, errors }. null = use the default plan. */
export const planEditorPayload = (editor) => {
    if (!editor || editor.mode !== "custom") return { paymentPlan: null, errors: [] };
    const { value, errors } = validatePaymentPlan(toPlanInput(editor.draft));
    return { paymentPlan: value, errors };
};
