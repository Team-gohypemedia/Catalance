import React, { useMemo } from "react";
import { Plus, RotateCcw, Trash2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getSopFromTitle } from "@/shared/data/sopTemplates";
import {
    BILLING_LIMITS,
    MAX_LABEL_LENGTH,
    MAX_PHASES,
    MAX_PLAN_PARTS,
    defaultPaymentPlanFor,
    describeBilling,
    describePaymentPlan,
    validatePaymentPlan
} from "@/shared/lib/service-payment-plan";
import { editableBilling, editablePlan, toBillingInput, toPlanInput } from "./payment-plan-editor-state";

// Admin → Services → Payment plan: the parts a client pays for this service, when each is due (after
// how many SOP phases are verified) and the words the WhatsApp proposal, the payment link, the
// receipt and the AI project manager use ({plan}). "Use the default" saves null (the default plan).
// New projects copy the plan when they are made; live projects never change.

const LANGUAGES = [
    { key: "en", label: "English" },
    { key: "hinglish", label: "Hinglish (optional)" },
    { key: "hi", label: "Hindi (optional)" }
];

const draftWords = (draft) => {
    const pieces = (draft?.parts || []).map((part) => `${Number(part.percentage) || 0}% ${String(part.label?.en || "").trim() || "…"}`);
    if (pieces.length <= 1) return pieces.join("");
    return `${pieces.slice(0, -1).join(", ")} and ${pieces[pieces.length - 1]}`;
};

const ServicePaymentPlanEditor = ({ value, onChange, serviceSlug = "", serviceName = "" }) => {
    const editor = value || { mode: "default", draft: { parts: [] }, billing: editableBilling(null) };
    const billing = editor.billing || editableBilling(null);
    const defaults = useMemo(() => defaultPaymentPlanFor(serviceSlug, serviceName), [serviceSlug, serviceName]);
    const phaseNames = useMemo(() => {
        const phases = getSopFromTitle(serviceName || serviceSlug || "")?.phases || [];
        return phases.map((phase) => String(phase?.name || "").replace(/\s*\(\s*Phase-\d+\s*\)/i, "").trim());
    }, [serviceName, serviceSlug]);

    const parts = editor.mode === "custom" ? editor.draft.parts : editablePlan(defaults).parts;
    const check = editor.mode === "custom" ? validatePaymentPlan(toPlanInput(editor.draft, billing)) : { value: defaults, errors: [] };
    const total = parts.reduce((sum, part) => sum + (Number(part.percentage) || 0), 0);

    // Any edit makes the plan this service's own (like the structure editors above).
    const edit = (nextParts) => onChange({ mode: "custom", draft: { parts: nextParts }, billing });
    const baseParts = () => (editor.mode === "custom" ? editor.draft.parts : editablePlan(defaults).parts);
    const changePart = (index, patch) => edit(baseParts().map((part, at) => (at === index ? { ...part, ...patch } : part)));
    const changeLabel = (index, language, text) =>
        edit(baseParts().map((part, at) => (at === index ? { ...part, label: { ...part.label, [language]: text } } : part)));
    const removePart = (index) => edit(baseParts().filter((_, at) => at !== index));
    const addPart = () => {
        const current = baseParts();
        if (current.length >= MAX_PLAN_PARTS) return;
        const lastPhase = Number(current[current.length - 1]?.dueAfterCompletedPhases) || 0;
        edit([...current, { percentage: "", dueAfterCompletedPhases: Math.min(MAX_PHASES, Math.max(1, lastPhase)), label: { en: "", hinglish: "", hi: "" } }]);
    };
    const useDefault = () => onChange({ mode: "default", draft: editablePlan(defaults), billing: editableBilling(null) });
    // Round 4 (F): Billing (one-time or monthly) is part of this service's own plan.
    const changeBilling = (patch) => onChange({ mode: "custom", draft: { parts: baseParts() }, billing: { ...billing, ...patch } });
    const billingWords = describeBilling(toBillingInput(billing));

    const phaseOptions = Array.from({ length: MAX_PHASES + 1 }, (_, phase) => ({
        value: String(phase),
        label: phase === 0
            ? "Before the work starts (phase 0)"
            : `After phase ${phase} is verified${phaseNames[phase - 1] ? ` · ${phaseNames[phase - 1]}` : ""}`
    }));

    return (
        <Card className="border-border bg-card/95">
            <CardHeader className="p-5 pb-0">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                        <CardTitle className="text-base font-semibold">Payment Plan</CardTitle>
                        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
                            How a client pays for this service: the parts, and when each one is due. Shown in the proposal as{" "}
                            <code>{"{plan}"}</code> and used by the payment link, the receipt and the AI project manager. New projects
                            keep the plan they started with, so a change here never changes a live project.
                        </p>
                    </div>
                    <div className="flex items-center gap-2">
                        <Badge variant={editor.mode === "custom" ? "default" : "secondary"} className="rounded-full">
                            {editor.mode === "custom" ? "This service's plan" : "Default plan"}
                        </Badge>
                        <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={useDefault} disabled={editor.mode !== "custom"}>
                            <RotateCcw className="mr-2 h-4 w-4" />
                            Use the default
                        </Button>
                    </div>
                </div>
            </CardHeader>
            <CardContent className="space-y-4 p-5">
                <div className="rounded-2xl border border-primary/25 bg-primary/5 p-3.5" aria-live="polite">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-primary/80">Preview</p>
                    {check.value ? (
                        <div className="mt-1.5 space-y-1 text-sm">
                            <p className="font-medium text-foreground">{describePaymentPlan(check.value)}</p>
                            <p className="text-muted-foreground">Hinglish: {describePaymentPlan(check.value, { language: "hinglish" })}</p>
                            <p className="text-muted-foreground">Hindi: {describePaymentPlan(check.value, { language: "hi" })}</p>
                        </div>
                    ) : (
                        <div className="mt-1.5 space-y-2 text-sm">
                            <p className="text-foreground">{draftWords(editor.draft)}</p>
                            <ul className="list-disc space-y-0.5 pl-5 text-destructive">
                                {check.errors.map((error) => (
                                    <li key={error}>{error}</li>
                                ))}
                            </ul>
                        </div>
                    )}
                </div>

                <div className="space-y-3">
                    {parts.map((part, index) => (
                        <div key={index} className="space-y-3 rounded-2xl border border-border bg-background/70 p-3.5">
                            <div className="flex items-center justify-between gap-3">
                                <p className="text-sm font-semibold text-foreground">Part {index + 1}</p>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="h-8 rounded-full px-2.5 text-muted-foreground hover:text-destructive"
                                    onClick={() => removePart(index)}
                                    disabled={parts.length <= 1}
                                    aria-label={`Remove part ${index + 1}`}
                                >
                                    <Trash2 className="h-4 w-4" />
                                </Button>
                            </div>
                            <div className="grid gap-3 md:grid-cols-[120px_minmax(0,1fr)]">
                                <div className="space-y-1.5">
                                    <Label htmlFor={`plan-part-${index}-percentage`}>Percentage</Label>
                                    <div className="relative">
                                        <Input
                                            id={`plan-part-${index}-percentage`}
                                            type="number"
                                            inputMode="numeric"
                                            min={1}
                                            max={100}
                                            step={1}
                                            value={part.percentage}
                                            onChange={(event) => changePart(index, { percentage: event.target.value })}
                                            className="pr-7"
                                        />
                                        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">%</span>
                                    </div>
                                </div>
                                <div className="space-y-1.5">
                                    <Label htmlFor={`plan-part-${index}-due`}>Due after</Label>
                                    <Select
                                        value={String(part.dueAfterCompletedPhases)}
                                        onValueChange={(next) => changePart(index, { dueAfterCompletedPhases: Number(next) })}
                                    >
                                        <SelectTrigger id={`plan-part-${index}-due`}><SelectValue /></SelectTrigger>
                                        <SelectContent>
                                            {phaseOptions.map((option) => (
                                                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>
                            </div>
                            <div className="grid gap-3 md:grid-cols-3">
                                {LANGUAGES.map((language) => (
                                    <div key={language.key} className="space-y-1.5">
                                        <Label htmlFor={`plan-part-${index}-label-${language.key}`}>When it is due · {language.label}</Label>
                                        <Input
                                            id={`plan-part-${index}-label-${language.key}`}
                                            value={part.label?.[language.key] || ""}
                                            maxLength={MAX_LABEL_LENGTH}
                                            onChange={(event) => changeLabel(index, language.key, event.target.value)}
                                            placeholder={language.key === "en" ? (index === 0 ? "to start" : "after the design is approved") : "Uses English when empty"}
                                        />
                                    </div>
                                ))}
                            </div>
                        </div>
                    ))}
                </div>

                <div className="space-y-3 rounded-2xl border border-border bg-background/70 p-3.5">
                    <div className="grid gap-3 md:grid-cols-[220px_minmax(0,1fr)]">
                        <div className="space-y-1.5">
                            <Label htmlFor="plan-billing-mode">Billing</Label>
                            <Select value={billing.mode} onValueChange={(next) => changeBilling({ mode: next })}>
                                <SelectTrigger id="plan-billing-mode"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="one_time">One-time</SelectItem>
                                    <SelectItem value="monthly">Monthly (full monthly fee before each month)</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                        <p className="self-end text-sm leading-6 text-muted-foreground">{billingWords}</p>
                    </div>
                    {billing.mode === "monthly" ? (
                        <div className="grid gap-3 md:grid-cols-2">
                            <div className="space-y-1.5">
                                <Label htmlFor="plan-billing-link-days">Send the link (days before the month starts)</Label>
                                <Input
                                    id="plan-billing-link-days"
                                    type="number"
                                    inputMode="numeric"
                                    min={BILLING_LIMITS.linkDaysBefore.min}
                                    max={BILLING_LIMITS.linkDaysBefore.max}
                                    step={1}
                                    value={billing.linkDaysBefore}
                                    onChange={(event) => changeBilling({ linkDaysBefore: event.target.value })}
                                />
                            </div>
                            <div className="space-y-1.5">
                                <Label htmlFor="plan-billing-reminder-days">One reminder (days after the link, if unpaid)</Label>
                                <Input
                                    id="plan-billing-reminder-days"
                                    type="number"
                                    inputMode="numeric"
                                    min={BILLING_LIMITS.reminderAfterDays.min}
                                    max={BILLING_LIMITS.reminderAfterDays.max}
                                    step={1}
                                    value={billing.reminderAfterDays}
                                    onChange={(event) => changeBilling({ reminderAfterDays: event.target.value })}
                                />
                            </div>
                        </div>
                    ) : null}
                    {billing.mode === "monthly" ? (
                        <p className="text-xs leading-5 text-muted-foreground">
                            Only projects made after you save use this; running projects keep their plan. The texts the client gets are in AI PM Control → Messages → Monthly services.
                        </p>
                    ) : null}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className={`text-sm ${total === 100 ? "text-muted-foreground" : "font-medium text-destructive"}`}>
                        Total: {total}% {total === 100 ? "" : "(must be 100%)"}
                    </p>
                    <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={addPart} disabled={parts.length >= MAX_PLAN_PARTS}>
                        <Plus className="mr-2 h-4 w-4" />
                        Add a part {parts.length >= MAX_PLAN_PARTS ? `(at most ${MAX_PLAN_PARTS})` : ""}
                    </Button>
                </div>
            </CardContent>
        </Card>
    );
};

export default ServicePaymentPlanEditor;
