import React, { useEffect, useState } from "react";
import AdminLayout from "./AdminLayout";
import { AdminTopBar } from "./AdminTopBar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/shared/context/AuthContext";
import { toast } from "sonner";
import { Reorder } from "framer-motion";
import * as LucideIcons from "lucide-react";

import ServiceQuestionFlow from "./ServiceQuestionFlow";

const QUESTION_TYPE_META = {
    input: {
        label: "Text Input",
        badgeClassName: "border-border bg-background/80 text-foreground",
        accentClassName: "bg-muted-foreground/70"
    },
    single_option: {
        label: "Single Select",
        badgeClassName: "border-primary/25 bg-primary/12 text-primary",
        accentClassName: "bg-primary"
    },
    multi_option: {
        label: "Multi Select",
        badgeClassName: "border-emerald-500/25 bg-emerald-500/12 text-emerald-300",
        accentClassName: "bg-emerald-400"
    }
};

// Rules kept in a question's logic next to the branching rules (WhatsApp bot, backend
// whatsapp-agent/question-flow.js): { type: "show_when", field, condition, value } asks the question
// only when an earlier answer matches; { type: "prefill", enabled } says whether its answer may be
// filled from what the client already said. Branching rules have no type.
const isTypedRule = (rule) => Boolean(rule && typeof rule === "object" && String(rule.type || "").trim());
const branchRulesOf = (logic) => (Array.isArray(logic) ? logic.filter((rule) => !isTypedRule(rule)) : []);
const typedRuleOf = (logic, type) =>
    (Array.isArray(logic) ? logic.find((rule) => isTypedRule(rule) && String(rule.type).trim().toLowerCase() === type) : null) || null;
const prefillModeOf = (logic) => {
    const rule = typedRuleOf(logic, "prefill");
    if (!rule) return "default";
    return rule.enabled === false ? "off" : "on";
};
const PREFILL_LABELS = { default: "As in Bot Control settings", on: "Yes", off: "No, always ask" };
const CONDITION_WORDS = { equals: "is", not_equals: "is not", contains: "contains" };
const optionLabelOf = (option) => (option && typeof option === "object" ? option.label || option.value || "" : String(option ?? ""));
const examplesListOf = (value) =>
    (Array.isArray(value) ? value : String(value ?? "").split(/[,;\n]+/)).map((entry) => String(entry ?? "").trim()).filter(Boolean);
const showWhenText = (rule) => (rule ? `${rule.field} ${CONDITION_WORDS[rule.condition] || "is"} "${rule.value}"` : "");

// Version history (backend modules/projects/service-questions-history.js): a copy of the questions is
// kept before each save, delete, reorder, import and restore.
const formatVersionDate = (value) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "Unknown date";
    return date.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

const SummaryMetric = ({ label, value, note }) => (
    <div className="rounded-2xl border border-border bg-background/70 px-3.5 py-3.5 backdrop-blur">
        <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-primary/70">{label}</p>
        <p className="mt-2 text-2xl font-medium tracking-tight [font-variant-numeric:tabular-nums]">{value}</p>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">{note}</p>
    </div>
);

const AdminServiceQuestions = () => {
    const { authFetch } = useAuth();
    const [services, setServices] = useState([]);
    const [selectedServiceId, setSelectedServiceId] = useState("");
    const [serviceSearch, setServiceSearch] = useState("");
    const [questions, setQuestions] = useState([]);
    const [loading, setLoading] = useState(false);
    const [loadingServices, setLoadingServices] = useState(false);
    const [viewMode, setViewMode] = useState("list"); // 'list' or 'flow'

    // Dialog State
    const [isDialogOpen, setIsDialogOpen] = useState(false);
    const [currentQuestion, setCurrentQuestion] = useState(null);
    const [isImportDialogOpen, setIsImportDialogOpen] = useState(false);
    const [importJson, setImportJson] = useState("");
    const [lastImportHistory, setLastImportHistory] = useState(null);
    const [isHistoryOpen, setIsHistoryOpen] = useState(false);
    const [versions, setVersions] = useState([]);
    const [versionsLoading, setVersionsLoading] = useState(false);
    const [versionsError, setVersionsError] = useState("");
    const [versionToRestore, setVersionToRestore] = useState(null);
    const [isRestoring, setIsRestoring] = useState(false);

    // Form State
    const [formData, setFormData] = useState({
        id: "",
        type: "input",
        question: "",
        subtitle: "",
        saveResponse: false,
        showRecommendationPopup: false,
        disableAutoRecommendationPopup: false,
        questionResponseMode: "",
        questionReplyLength: "",
        nextQuestionSlug: "",
        required: true,
        options: [],
        logic: [],
        showWhen: null,
        prefillMode: "default"
    });

    useEffect(() => {
        fetchServices();
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if (selectedServiceId) {
            fetchQuestions(selectedServiceId);
        } else {
            setQuestions([]);
        }
    }, [selectedServiceId]); // eslint-disable-line react-hooks/exhaustive-deps

    const selectedService = services.find((service) => service.id === selectedServiceId) || null;
    const normalizedServiceSearch = serviceSearch.trim().toLowerCase();
    const visibleServices = services.filter((service) => {
        if (service.id === selectedServiceId) return true;
        if (!normalizedServiceSearch) return true;
        return [service.name, service.id, service.description]
            .filter(Boolean)
            .some((value) => String(value).toLowerCase().includes(normalizedServiceSearch));
    });
    const savedContextCount = questions.filter((question) => question.saveResponse).length;
    const optionalCount = questions.filter((question) => !question.required).length;
    const recommendationPopupCount = questions.filter((question) => question.showRecommendationPopup).length;
    const blockedRecommendationPopupCount = questions.filter((question) => question.disableAutoRecommendationPopup).length;
    const branchingRuleCount = questions.reduce(
        (count, question) => count + ((question.logic || []).filter((rule) => rule.nextQuestionSlug).length),
        0
    );
    const selectionQuestionCount = questions.filter((question) => question.type !== "input").length;

    const fetchServices = async () => {
        setLoadingServices(true);
        try {
            const res = await authFetch("/admin/services");
            if (!res.ok) {
                console.error("Failed to fetch services. Status:", res.status);
                toast.error(`Failed to load services: ${res.statusText}`);
                return;
            }
            const data = await res.json();

            if (data?.data) {
                setServices(data.data);
                if (data.data.length > 0 && !selectedServiceId) {
                    setSelectedServiceId(data.data[0].id);
                }
            }
        } catch (error) {
            console.error("Failed to load services:", error);
            toast.error("Failed to load services");
        } finally {
            setLoadingServices(false);
        }
    };

    const fetchQuestions = async (serviceId) => {
        setLoading(true);
        try {
            const res = await authFetch(`/admin/services/${serviceId}/questions`);
            const data = await res.json();
            if (data?.data) {
                setQuestions(data.data);
            }
        } catch (error) {
            console.error("Failed to load questions:", error);
            toast.error("Failed to load questions");
        } finally {
            setLoading(false);
        }
    };

    const handleReorder = (newOrder) => {
        setQuestions(newOrder);
    };

    const handleDragEnd = async () => {
        if (!selectedServiceId) return;
        try {
            const orderedIds = questions.map(q => q.id);
            await authFetch(`/admin/services/${selectedServiceId}/questions/reorder`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ orderedIds })
            });
            toast.success("Order saved", { duration: 1000 });
        } catch (error) {
            console.error("Failed to save order:", error);
            toast.error("Failed to save order");
        }
    };

    const handleDelete = async (question) => {
        if (!confirm("Are you sure you want to delete this question?")) return;

        try {
            const res = await authFetch(`/admin/services/${selectedServiceId}/questions/${question.id}`, {
                method: "DELETE"
            });

            if (res.ok) {
                toast.success("Question deleted");
                fetchQuestions(selectedServiceId);
            } else {
                toast.error("Failed to delete question");
            }
        } catch (error) {
            console.error("Error deleting question:", error);
            toast.error("Error deleting question");
        }
    };

    const handleOpenDialog = (question = null) => {
        if (question) {
            setCurrentQuestion(question);
            setFormData({
                id: question.id,
                type: question.type || "input",
                question: question.question,
                subtitle: question.subtitle || "",
                saveResponse: question.saveResponse || false,
                showRecommendationPopup: question.showRecommendationPopup || false,
                disableAutoRecommendationPopup: question.disableAutoRecommendationPopup || false,
                questionResponseMode: question.questionResponseMode || "",
                questionReplyLength: question.questionReplyLength || "",
                nextQuestionSlug: question.nextQuestionSlug || "",
                required: question.required !== undefined ? question.required : true,
                // Examples are edited as one comma-separated line.
                options: (question.options || []).map((option) =>
                    option && typeof option === "object" ? { ...option, examples: examplesListOf(option.examples).join(", ") } : option
                ),
                logic: branchRulesOf(question.logic),
                showWhen: (() => {
                    const rule = typedRuleOf(question.logic, "show_when");
                    return rule ? { field: String(rule.field || ""), condition: rule.condition || "equals", value: String(rule.value ?? "") } : null;
                })(),
                prefillMode: prefillModeOf(question.logic)
            });
        } else {
            setCurrentQuestion(null);
            setFormData({
                id: `q_${Date.now()}`,
                type: "input",
                question: "",
                subtitle: "",
                saveResponse: false,
                showRecommendationPopup: false,
                disableAutoRecommendationPopup: false,
                questionResponseMode: "",
                questionReplyLength: "",
                nextQuestionSlug: "",
                required: true,
                options: [],
                logic: [],
                showWhen: null,
                prefillMode: "default"
            });
        }
        setIsDialogOpen(true);
    };

    const handleOptionChange = (idx, value) => {
        const newOptions = [...formData.options];
        newOptions[idx] = { ...newOptions[idx], label: value, value };
        setFormData({ ...formData, options: newOptions });
    };

    const addOption = () => {
        setFormData({
            ...formData,
            options: [...formData.options, { label: "", value: "" }]
        });
    };

    const handleOptionExamplesChange = (idx, value) => {
        const newOptions = [...formData.options];
        newOptions[idx] = { ...newOptions[idx], examples: value };
        setFormData({ ...formData, options: newOptions });
    };

    const removeOption = (idx) => {
        const newOptions = formData.options.filter((_, i) => i !== idx);
        setFormData({ ...formData, options: newOptions });
    };

    // Logic Rules Handlers
    const addLogicRule = () => {
        setFormData({
            ...formData,
            logic: [...(formData.logic || []), { condition: "equals", value: "", nextQuestionSlug: "" }]
        });
    };

    const updateLogicRule = (idx, field, value) => {
        const newLogic = [...(formData.logic || [])];
        newLogic[idx] = { ...newLogic[idx], [field]: value };
        setFormData({ ...formData, logic: newLogic });
    };

    const removeLogicRule = (idx) => {
        const newLogic = (formData.logic || []).filter((_, i) => i !== idx);
        setFormData({ ...formData, logic: newLogic });
    };

    const setShowWhen = (patch) => setFormData({ ...formData, showWhen: { ...(formData.showWhen || { field: "", condition: "equals", value: "" }), ...patch } });

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!selectedServiceId) return;

        const { showWhen, prefillMode, ...fields } = formData;
        const showField = String(showWhen?.field || "").trim();
        const showValue = String(showWhen?.value ?? "").trim();
        if (showWhen && (showField || showValue) && !(showField && showValue)) {
            toast.error('"Show only when" needs an earlier question and an answer.');
            return;
        }

        try {
            const payload = {
                ...fields,
                options: (fields.options || []).map((option) => {
                    if (!option || typeof option !== "object") return option;
                    const { examples, ...rest } = option;
                    const list = examplesListOf(examples);
                    return list.length ? { ...rest, examples: list } : rest;
                }),
                logic: [
                    ...branchRulesOf(fields.logic),
                    ...(showField && showValue ? [{ type: "show_when", field: showField, condition: showWhen.condition || "equals", value: showValue }] : []),
                    ...(prefillMode === "on" || prefillMode === "off" ? [{ type: "prefill", enabled: prefillMode === "on" }] : [])
                ],
                existingId: currentQuestion?.id
            };

            const res = await authFetch(`/admin/services/${selectedServiceId}/questions`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });

            if (res.ok) {
                toast.success(currentQuestion ? "Question updated" : "Question created");
                fetchQuestions(selectedServiceId);
                setIsDialogOpen(false);
            } else {
                const data = await res.json().catch(() => null);
                toast.error(data?.message || "Failed to save question");
            }
        } catch (error) {
            console.error("Error saving question:", error);
            toast.error("Error saving question");
        }
    };

    const handleCopyFlow = () => {
        if (!questions || questions.length === 0) {
            toast.error("No questions to copy");
            return;
        }

        const formattedFlow = questions.map((q, index) => {
            let flowText = `${index + 1}. [${q.id}] ${q.question} (${q.type})`;
            if (q.options && q.options.length > 0) {
                const optLabels = q.options.map(o => typeof o === 'object' ? (o.label || o.value) : o);
                flowText += `\n   Options: ${optLabels.join(', ')}`;
            }
            const branches = branchRulesOf(q.logic);
            if (branches.length > 0) {
                flowText += `\n   Logic: ${branches.map(l => `If ${l.condition} '${l.value}' -> Jump to ${l.nextQuestionSlug}`).join(' | ')}`;
            }
            const showWhen = typedRuleOf(q.logic, "show_when");
            if (showWhen) {
                flowText += `\n   Show only when: ${showWhenText(showWhen)}`;
            }
            if (typedRuleOf(q.logic, "prefill")) {
                flowText += `\n   Fill from what the client said: ${PREFILL_LABELS[prefillModeOf(q.logic)]}`;
            }
            if (q.nextQuestionSlug) {
                flowText += `\n   Next: ${q.nextQuestionSlug}`;
            }
            return flowText;
        }).join('\n\n');

        const fullCopyText = `Service Content Flow\n===================\n\n${formattedFlow}\n\n===================\nRaw JSON Configuration:\n${JSON.stringify(questions, null, 2)}`;

        navigator.clipboard.writeText(fullCopyText).then(() => {
            toast.success("Flow copied to clipboard!");
        }).catch(err => {
            console.error("Failed to copy:", err);
            // Fallback for older browsers
            try {
                const textArea = document.createElement("textarea");
                textArea.value = fullCopyText;
                document.body.appendChild(textArea);
                textArea.select();
                document.execCommand("copy");
                document.body.removeChild(textArea);
                toast.success("Flow copied to clipboard!");
            } catch (fallbackErr) {
                toast.error("Failed to copy flow to clipboard");
            }
        });
    };

    const handleCopyJsonFlow = () => {
        if (!questions || questions.length === 0) {
            toast.error("No questions to copy");
            return;
        }

        const rawJsonText = JSON.stringify(questions, null, 2);

        navigator.clipboard.writeText(rawJsonText).then(() => {
            toast.success("JSON Flow copied to clipboard!");
        }).catch(err => {
            console.error("Failed to copy JSON:", err);
            try {
                const textArea = document.createElement("textarea");
                textArea.value = rawJsonText;
                document.body.appendChild(textArea);
                textArea.select();
                document.execCommand("copy");
                document.body.removeChild(textArea);
                toast.success("JSON Flow copied to clipboard!");
            } catch (fallbackErr) {
                toast.error("Failed to copy JSON flow to clipboard");
            }
        });
    };

    const handleImportFlow = async () => {
        if (!selectedServiceId) return;
        if (!importJson.trim()) {
            toast.error("Please paste flow JSON first");
            return;
        }

        try {
            let parsed;
            try {
                let jsonPart = importJson.trim();
                const jsonMarker = "Raw JSON Configuration:";
                if (jsonPart.includes(jsonMarker)) {
                    jsonPart = jsonPart.split(jsonMarker)[1].trim();
                }
                if (jsonPart.endsWith("===")) {
                    jsonPart = jsonPart.slice(0, -3).trim();
                }
                parsed = JSON.parse(jsonPart);
            } catch (jsonErr) {
                toast.error("Invalid JSON format. Please check the pasted content.");
                return;
            }

            if (!Array.isArray(parsed)) {
                toast.error("The imported flow must be an array of questions.");
                return;
            }

            const res = await authFetch(`/admin/services/${selectedServiceId}/questions/import`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ questions: parsed })
            });

            if (res.ok) {
                setLastImportHistory({
                    serviceId: selectedServiceId,
                    questions: [...questions]
                });
                toast.success("Flow imported successfully!");
                fetchQuestions(selectedServiceId);
                setIsImportDialogOpen(false);
                setImportJson("");
            } else {
                const data = await res.json();
                toast.error(data?.message || data?.error || "Failed to import flow");
            }
        } catch (error) {
            console.error("Error importing flow:", error);
            toast.error("Error importing flow");
        }
    };

    const handleUndoImport = async () => {
        if (!lastImportHistory || lastImportHistory.serviceId !== selectedServiceId) return;

        if (!confirm("Are you sure you want to undo the last JSON import and restore the previous questions?")) {
            return;
        }

        setLoading(true);
        try {
            const res = await authFetch(`/admin/services/${selectedServiceId}/questions/import`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ questions: lastImportHistory.questions })
            });

            if (res.ok) {
                toast.success("JSON import undone successfully!");
                fetchQuestions(selectedServiceId);
                setLastImportHistory(null);
            } else {
                const data = await res.json();
                toast.error(data?.message || data?.error || "Failed to undo import");
            }
        } catch (error) {
            console.error("Error undoing import:", error);
            toast.error("Error undoing import");
        } finally {
            setLoading(false);
        }
    };

    const fetchVersions = async (serviceId = selectedServiceId) => {
        if (!serviceId) return;
        setVersionsLoading(true);
        setVersionsError("");
        try {
            const res = await authFetch(`/admin/services/${serviceId}/questions/versions`);
            const data = await res.json().catch(() => null);
            if (!res.ok) {
                setVersions([]);
                setVersionsError(data?.message || "Could not load the history.");
                return;
            }
            setVersions(Array.isArray(data?.data) ? data.data : []);
        } catch (error) {
            console.error("Failed to load question history:", error);
            setVersions([]);
            setVersionsError("Could not load the history.");
        } finally {
            setVersionsLoading(false);
        }
    };

    const openHistory = () => {
        setIsHistoryOpen(true);
        fetchVersions(selectedServiceId);
    };

    const handleRestoreVersion = async () => {
        if (!versionToRestore || !selectedServiceId) return;
        setIsRestoring(true);
        try {
            const res = await authFetch(`/admin/services/${selectedServiceId}/questions/versions/${versionToRestore.id}/restore`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({})
            });
            const data = await res.json().catch(() => null);
            if (!res.ok) {
                toast.error(data?.message || "Could not restore these questions");
                return;
            }
            toast.success(`Questions restored from ${formatVersionDate(versionToRestore.createdAt)}`);
            setVersionToRestore(null);
            setLastImportHistory(null);
            fetchQuestions(selectedServiceId);
            fetchVersions(selectedServiceId);
        } catch (error) {
            console.error("Error restoring questions:", error);
            toast.error("Error restoring questions");
        } finally {
            setIsRestoring(false);
        }
    };

    return (
        <AdminLayout>
            <div className="relative mx-auto flex max-w-[1440px] flex-col gap-6 px-5 py-6 lg:px-6">
                <AdminTopBar label="Service Questions" />

                <div className="grid items-start gap-5 xl:grid-cols-[290px_minmax(0,1fr)]">

                    <Card className="rounded-[24px] border border-border bg-[linear-gradient(180deg,hsl(var(--card)),hsl(var(--muted)))] shadow-[0_18px_44px_rgba(15,23,42,0.12)] dark:bg-[linear-gradient(180deg,rgba(28,28,28,0.98),rgba(12,12,12,0.98))] dark:shadow-[0_18px_44px_rgba(0,0,0,0.28)] xl:sticky xl:top-6 xl:flex xl:flex-col xl:max-h-[calc(100vh-3rem)]">
                        <CardHeader className="space-y-3.5 border-b border-border p-4 shrink-0">
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                    <CardTitle className="text-lg font-semibold tracking-tight text-foreground">Services</CardTitle>
                                    <Badge variant="secondary" className="rounded-full font-mono text-xs px-2 py-0.5">
                                        {visibleServices.length === services.length ? services.length : `${visibleServices.length}/${services.length}`}
                                    </Badge>
                                </div>
                                {serviceSearch && (
                                    <button 
                                        type="button"
                                        onClick={() => setServiceSearch("")} 
                                        className="text-xs text-primary hover:underline transition"
                                    >
                                        Clear filter
                                    </button>
                                )}
                            </div>
                            <div className="relative rounded-xl border border-border bg-background/50 px-3 py-1.5 focus-within:border-primary/45 transition">
                                <Label htmlFor="service-search" className="sr-only">Search Services</Label>
                                <div className="flex items-center gap-2.5">
                                    <LucideIcons.Search className="h-4 w-4 text-muted-foreground" />
                                    <Input
                                        id="service-search"
                                        name="serviceSearch"
                                        value={serviceSearch}
                                        onChange={(event) => setServiceSearch(event.target.value)}
                                        placeholder="Search services..."
                                        autoComplete="off"
                                        spellCheck={false}
                                        className="h-6 border-0 bg-transparent px-0 py-0 shadow-none focus-visible:ring-0 text-sm"
                                    />
                                </div>
                            </div>
                        </CardHeader>

                        <CardContent className="pt-2 pb-0 px-0 overflow-hidden flex flex-col min-h-0 flex-1">
                            <div className="overflow-y-auto flex-1 px-3 pb-3 space-y-2">
                                    {loadingServices ? (
                                        <div className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                                            Loading services...
                                        </div>
                                    ) : visibleServices.length === 0 ? (
                                        <div className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                                            No services match this search yet.
                                        </div>
                                    ) : (
                                        visibleServices.map((service) => {
                                            const Icon = LucideIcons[service.icon] || LucideIcons.Layers;
                                            const isSelected = selectedServiceId === service.id;
                                            return (
                                                <button
                                                    key={service.id}
                                                    type="button"
                                                    onClick={() => setSelectedServiceId(service.id)}
                                                    aria-pressed={isSelected}
                                                    className={`w-full rounded-2xl border px-3.5 py-3.5 text-left transition-all duration-200 ${
                                                        isSelected
                                                            ? "border-primary/30 bg-primary/10 shadow-[0_12px_28px_rgba(255,199,0,0.1)]"
                                                            : "border-border bg-background/70 hover:border-primary/25 hover:bg-accent/40"
                                                    }`}
                                                >
                                                    <div className="flex items-start gap-3">
                                                        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border ${
                                                            isSelected
                                                                ? "border-primary/35 bg-primary/15 text-primary"
                                                                : "border-border bg-background/70 text-muted-foreground"
                                                        }`}>
                                                            <Icon className="h-[18px] w-[18px]" />
                                                        </div>
                                                        <div className="min-w-0 flex-1">
                                                            <div className="flex items-start justify-between gap-3">
                                                                <div className="min-w-0">
                                                                    <p className="line-clamp-2 text-sm font-medium leading-5 text-foreground">{service.name}</p>
                                                                    <p className="mt-1 truncate font-mono text-[11px] uppercase tracking-[0.2em] text-muted-foreground" title={service.id}>{service.id}</p>
                                                                </div>
                                                                {isSelected ? <LucideIcons.ChevronRight className="mt-1 h-4 w-4 shrink-0 text-primary" /> : null}
                                                            </div>
                                                            <div className="mt-3 flex flex-wrap items-center gap-2">
                                                                <Badge variant={service.active ? "default" : "secondary"} className="rounded-full">
                                                                    {service.active ? "Active" : "Draft"}
                                                                </Badge>
                                                                <Badge variant="outline" className="rounded-full">
                                                                    {service.questionCount} questions
                                                                </Badge>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </button>
                                            );
                                        })
                                    )}
                            </div>
                        </CardContent>
                    </Card>

                    <div className="flex flex-col gap-5">
                        <section className="relative overflow-hidden rounded-[26px] border border-border bg-[radial-gradient(circle_at_top_left,rgba(255,199,0,0.16),transparent_34%),linear-gradient(135deg,hsl(var(--card)),hsl(var(--muted)))] p-5 shadow-[0_22px_60px_rgba(15,23,42,0.12)] dark:bg-[radial-gradient(circle_at_top_left,rgba(255,199,0,0.12),transparent_34%),linear-gradient(135deg,rgba(24,24,24,0.96),rgba(8,8,8,1))] dark:shadow-[0_22px_60px_rgba(0,0,0,0.3)] lg:p-6">
                            <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(120deg,transparent,rgba(255,199,0,0.1),transparent)] opacity-50 dark:opacity-60" />
                            <div className="relative flex flex-col gap-5">
                                <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
                                    <div className="max-w-3xl">
                                        <div className="inline-flex items-center rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.24em] text-primary">
                                            Interview Design
                                        </div>
                                        <h1 className="mt-3 text-2xl font-semibold tracking-tight text-foreground [text-wrap:balance] sm:text-3xl">
                                            {selectedService ? selectedService.name : "Question Manager"}
                                        </h1>
                                        <p className="mt-2.5 max-w-2xl text-sm leading-7 text-muted-foreground sm:text-base">
                                            {selectedService
                                                ? "Tune the question order, the answers saved into AI context, and the branches that shape proposal generation."
                                                : "Select a service to start designing its AI interview flow."}
                                        </p>
                                        {selectedService ? (
                                            <div className="mt-4 flex flex-wrap items-center gap-2">
                                                <Badge variant="outline" className="max-w-full truncate rounded-full border-border bg-background/70 font-mono text-[11px] uppercase tracking-[0.2em] text-muted-foreground" title={selectedService.id}>
                                                    {selectedService.id}
                                                </Badge>
                                                <Badge variant={selectedService.active ? "default" : "secondary"} className="rounded-full">
                                                    {selectedService.active ? "Active Service" : "Draft Service"}
                                                </Badge>
                                            </div>
                                        ) : null}
                                    </div>

                                    <div className="flex flex-wrap gap-2.5">
                                        <div className="inline-flex rounded-full border border-border bg-background/70 p-1">
                                            <button
                                                type="button"
                                                onClick={() => setViewMode("list")}
                                                aria-pressed={viewMode === "list"}
                                                className={`inline-flex items-center rounded-full px-3.5 py-1.5 text-sm font-medium transition ${
                                                    viewMode === "list"
                                                        ? "bg-foreground text-background shadow-sm"
                                                        : "text-muted-foreground hover:text-foreground"
                                                }`}
                                            >
                                                <LucideIcons.List className="mr-2 h-4 w-4" />
                                                List
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setViewMode("flow")}
                                                aria-pressed={viewMode === "flow"}
                                                className={`inline-flex items-center rounded-full px-3.5 py-1.5 text-sm font-medium transition ${
                                                    viewMode === "flow"
                                                        ? "bg-foreground text-background shadow-sm"
                                                        : "text-muted-foreground hover:text-foreground"
                                                }`}
                                            >
                                                <LucideIcons.GitGraph className="mr-2 h-4 w-4" />
                                                Flow
                                            </button>
                                        </div>
                                        <Button
                                            variant="outline"
                                            onClick={handleCopyFlow}
                                            disabled={!selectedServiceId || questions.length === 0}
                                            className="rounded-full border-border bg-background/70 px-4 hover:bg-accent"
                                        >
                                            <LucideIcons.Copy className="mr-2 h-4 w-4" />
                                            Copy Flow
                                        </Button>
                                        <Button
                                            variant="outline"
                                            onClick={handleCopyJsonFlow}
                                            disabled={!selectedServiceId || questions.length === 0}
                                            className="rounded-full border-border bg-background/70 px-4 hover:bg-accent"
                                        >
                                            <LucideIcons.FileJson className="mr-2 h-4 w-4" />
                                            Copy JSON
                                        </Button>
                                        <Button
                                            variant="outline"
                                            onClick={() => setIsImportDialogOpen(true)}
                                            disabled={!selectedServiceId}
                                            className="rounded-full border-border bg-background/70 px-4 hover:bg-accent"
                                        >
                                            <LucideIcons.Upload className="mr-2 h-4 w-4" />
                                            Import Flow
                                        </Button>
                                        <Button
                                            variant="outline"
                                            onClick={openHistory}
                                            disabled={!selectedServiceId}
                                            className="rounded-full border-border bg-background/70 px-4 hover:bg-accent"
                                        >
                                            <LucideIcons.History className="mr-2 h-4 w-4" />
                                            History
                                        </Button>
                                        {lastImportHistory && lastImportHistory.serviceId === selectedServiceId && (
                                            <Button
                                                variant="outline"
                                                onClick={handleUndoImport}
                                                className="rounded-full border-orange-500/30 bg-orange-500/10 px-4 hover:bg-orange-500/20 text-orange-600 dark:text-orange-400 dark:border-orange-500/25"
                                            >
                                                <LucideIcons.Undo className="mr-2 h-4 w-4" />
                                                Undo Import
                                            </Button>
                                        )}
                                        <Button
                                            onClick={() => handleOpenDialog()}
                                            disabled={!selectedServiceId}
                                            className="rounded-full px-5 shadow-[0_14px_30px_rgba(255,199,0,0.14)]"
                                        >
                                            <LucideIcons.Plus className="mr-2 h-5 w-5" />
                                            Add Question
                                        </Button>
                                    </div>
                                </div>

                                {selectedService ? (
                                    <>
                                        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
                                            <SummaryMetric label="Questions" value={questions.length} note="Total steps in this interview flow" />
                                            <SummaryMetric label="AI Context" value={savedContextCount} note="Questions saved for downstream prompts" />
                                            <SummaryMetric label="Branches" value={branchingRuleCount} note="Conditional rules that reroute the flow" />
                                            <SummaryMetric label="Selections" value={selectionQuestionCount} note="Choice-based prompts in this flow" />
                                            <SummaryMetric label="Reco Popups" value={recommendationPopupCount} note="Questions that auto-open a recommendation helper" />
                                            <SummaryMetric label="Reco Blocked" value={blockedRecommendationPopupCount} note="Questions where auto recommendation is disabled" />
                                        </div>
                                        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-background/70 px-3.5 py-2.5 text-sm text-muted-foreground">
                                            <LucideIcons.GripVertical className="h-4 w-4 text-primary" />
                                            Drag cards to reorder. Click a card or flow node to edit it.
                                            <span className="text-muted-foreground">Optional prompts: {optionalCount}</span>
                                        </div>
                                    </>
                                ) : null}
                            </div>
                        </section>

                        <Card className="rounded-[24px] border border-border bg-[linear-gradient(180deg,hsl(var(--card)),hsl(var(--background)))] dark:bg-[linear-gradient(180deg,rgba(24,24,24,0.95),rgba(10,10,10,0.98))]">
                            {viewMode === "flow" && selectedServiceId && questions.length > 0 ? (
                                <>
                                    <div className="border-b border-border px-4 py-3 text-sm text-muted-foreground">
                                        Inspect branches visually. Click any node to open the editor for that question.
                                    </div>
                                    <div className="h-[680px] p-3.5">
                                        <ServiceQuestionFlow
                                            questions={questions}
                                            onEditQuestion={(question) => handleOpenDialog(question)}
                                        />
                                    </div>
                                </>
                            ) : (
                                <div className="p-5">
                                    <div className="space-y-4">
                                        {!selectedServiceId ? (
                                            <div className="flex min-h-[420px] flex-col items-center justify-center rounded-[28px] border border-dashed border-border bg-muted/30 px-6 text-center">
                                                <div className="mb-5 rounded-full border border-primary/20 bg-primary/10 p-4 text-primary">
                                                    <LucideIcons.MousePointer2 className="h-12 w-12" />
                                                </div>
                                                <h3 className="text-2xl font-semibold tracking-tight">Select A Service</h3>
                                                <p className="mt-3 max-w-md text-muted-foreground">
                                                    Choose a service from the rail to review its interview flow, question order, and branching logic.
                                                </p>
                                            </div>
                                        ) : loading ? (
                                            <div className="space-y-3.5">
                                                {[1, 2, 3].map((item) => (
                                                    <div key={item} className="h-36 animate-pulse rounded-[22px] border border-border bg-card/50" />
                                                ))}
                                            </div>
                                        ) : questions.length === 0 ? (
                                            <div className="flex min-h-[420px] flex-col items-center justify-center rounded-[28px] border border-dashed border-border bg-muted/30 px-6 text-center">
                                                <div className="mb-5 rounded-full border border-primary/20 bg-primary/10 p-4 text-primary">
                                                    <LucideIcons.FileQuestion className="h-10 w-10" />
                                                </div>
                                                <h3 className="text-2xl font-semibold tracking-tight">No Questions Defined</h3>
                                                <p className="mt-3 max-w-xl text-muted-foreground">
                                                    This service does not have an interview flow yet. Add the first question to start collecting the context that drives proposals and internal project JSON.
                                                </p>
                                                <Button className="mt-6 rounded-full px-5" onClick={() => handleOpenDialog()}>
                                                    <LucideIcons.Plus className="mr-2 h-4 w-4" />
                                                    Create First Question
                                                </Button>
                                            </div>
                                        ) : (
                                            <Reorder.Group axis="y" values={questions} onReorder={handleReorder} className="space-y-4">
                                                {questions.map((question, index) => {
                                                    const typeMeta = QUESTION_TYPE_META[question.type] || QUESTION_TYPE_META.input;
                                                    const logicRuleCount = branchRulesOf(question.logic).filter((rule) => rule.nextQuestionSlug).length;
                                                    const showWhenRule = typedRuleOf(question.logic, "show_when");
                                                    const prefillMode = prefillModeOf(question.logic);
                                                    const exampleCount = (question.options || []).reduce((count, option) => count + examplesListOf(option?.examples).length, 0);

                                                    return (
                                                        <Reorder.Item
                                                            key={question.id}
                                                            value={question}
                                                            onDragEnd={handleDragEnd}
                                                        >
                                                            <Card className="group relative overflow-hidden rounded-[22px] border border-border bg-[linear-gradient(180deg,hsl(var(--card)),hsl(var(--muted)))] transition-all duration-300 hover:-translate-y-0.5 hover:border-primary/25 hover:shadow-[0_16px_34px_rgba(15,23,42,0.12)] dark:bg-[linear-gradient(180deg,rgba(31,31,31,0.98),rgba(13,13,13,0.98))] dark:hover:shadow-[0_16px_34px_rgba(0,0,0,0.28)]">
                                                                <div className={`absolute left-0 top-0 h-full w-1.5 ${typeMeta.accentClassName}`} />
                                                                <CardContent className="p-5">
                                                                    <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
                                                                        <div className="flex items-center gap-3 lg:w-[72px] lg:flex-col lg:items-center lg:justify-start">
                                                                            <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-border bg-background/70 font-mono text-sm font-semibold text-foreground">
                                                                                {index + 1}
                                                                            </div>
                                                                            <div className="flex items-center gap-2 text-xs uppercase tracking-[0.2em] text-muted-foreground lg:flex-col lg:gap-1">
                                                                                <LucideIcons.GripVertical className="h-4 w-4 cursor-grab active:cursor-grabbing" />
                                                                                Drag
                                                                            </div>
                                                                        </div>

                                                                        <div className="min-w-0 flex-1 space-y-3.5">
                                                                            <div className="flex flex-col gap-3.5 xl:flex-row xl:items-start xl:justify-between">
                                                                                <div className="min-w-0 space-y-3">
                                                                                    <div className="flex flex-wrap gap-2">
                                                                                        <Badge variant="outline" className="rounded-full border-border bg-background/70 font-mono text-[11px] uppercase tracking-[0.2em] text-muted-foreground">
                                                                                            {question.id}
                                                                                        </Badge>
                                                                                        <Badge variant="outline" className={`rounded-full ${typeMeta.badgeClassName}`}>
                                                                                            {typeMeta.label}
                                                                                        </Badge>
                                                                                        {question.required ? null : (
                                                                                            <Badge variant="secondary" className="rounded-full">Optional</Badge>
                                                                                        )}
                                                                                        {showWhenRule ? (
                                                                                            <Badge variant="secondary" className="rounded-full border-indigo-500/20 bg-indigo-500/10 text-indigo-600 dark:text-indigo-300">
                                                                                                Conditional
                                                                                            </Badge>
                                                                                        ) : null}
                                                                                        {question.saveResponse ? (
                                                                                            <Badge variant="secondary" className="rounded-full border-primary/20 bg-primary/15 text-primary">
                                                                                                AI Context Saved
                                                                                            </Badge>
                                                                                        ) : null}
                                                                                        {question.showRecommendationPopup ? (
                                                                                            <Badge variant="secondary" className="rounded-full border-sky-500/20 bg-sky-500/10 text-sky-600 dark:text-sky-300">
                                                                                                Recommendation Popup
                                                                                            </Badge>
                                                                                        ) : null}
                                                                                        {question.disableAutoRecommendationPopup ? (
                                                                                            <Badge variant="secondary" className="rounded-full border-rose-500/20 bg-rose-500/10 text-rose-600 dark:text-rose-300">
                                                                                                Auto Recommendation Off
                                                                                            </Badge>
                                                                                        ) : null}
                                                                                        {question.questionResponseMode ? (
                                                                                            <Badge variant="secondary" className="rounded-full border-violet-500/20 bg-violet-500/10 text-violet-600 dark:text-violet-300">
                                                                                                {question.questionResponseMode === "final_confirmation"
                                                                                                    ? "Final Confirmation"
                                                                                                    : question.questionResponseMode === "final_confirmation_end"
                                                                                                        ? "End Flow Confirmation"
                                                                                                        : question.questionResponseMode}
                                                                                            </Badge>
                                                                                        ) : null}
                                                                                        {question.questionReplyLength ? (
                                                                                            <Badge variant="secondary" className="rounded-full border-amber-500/20 bg-amber-500/10 text-amber-700 dark:text-amber-300">
                                                                                                {`${question.questionReplyLength} chars`}
                                                                                            </Badge>
                                                                                        ) : null}
                                                                                    </div>
                                                                                    <div className="space-y-2">
                                                                                        <h3 className="text-xl font-semibold leading-tight tracking-tight text-foreground [text-wrap:balance]">
                                                                                            {question.question}
                                                                                        </h3>
                                                                                        <p className="text-sm text-muted-foreground">
                                                                                            {logicRuleCount > 0
                                                                                                ? `${logicRuleCount} conditional branch${logicRuleCount === 1 ? "" : "es"} configured.`
                                                                                                : question.nextQuestionSlug
                                                                                                    ? `Default jump: ${question.nextQuestionSlug}.`
                                                                                                    : "Follows the sequential service flow."}
                                                                                        </p>
                                                                                    </div>
                                                                                </div>

                                                                                <div className="flex shrink-0 gap-2">
                                                                                    <Button
                                                                                        variant="outline"
                                                                                        size="icon"
                                                                                        onClick={() => handleOpenDialog(question)}
                                                                                        className="rounded-full border-border bg-background/70 hover:bg-accent"
                                                                                        aria-label={`Edit ${question.id}`}
                                                                                    >
                                                                                        <LucideIcons.Pencil className="h-4 w-4" />
                                                                                    </Button>
                                                                                    <Button
                                                                                        variant="outline"
                                                                                        size="icon"
                                                                                        onClick={() => handleDelete(question)}
                                                                                        className="rounded-full border-border bg-background/70 hover:border-destructive/40 hover:bg-destructive/10"
                                                                                        aria-label={`Delete ${question.id}`}
                                                                                    >
                                                                                        <LucideIcons.Trash2 className="h-4 w-4" />
                                                                                    </Button>
                                                                                </div>
                                                                            </div>

                                                                            <div className="grid gap-3 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.9fr)]">
                                                                                <div className="rounded-2xl border border-border bg-muted/30 p-3.5">
                                                                                    <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-primary/70">AI Context</p>
                                                                                    <p className="mt-3 text-sm leading-7 text-muted-foreground">
                                                                                        {question.subtitle || "No hidden guidance yet. Add context here to help the AI interpret and reuse this answer."}
                                                                                    </p>
                                                                                </div>

                                                                                <div className="rounded-2xl border border-border bg-muted/30 p-3.5">
                                                                                    <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-primary/70">Answer Format</p>
                                                                                    {question.options && question.options.length > 0 ? (
                                                                                        <div className="mt-3 flex flex-wrap gap-2">
                                                                                            {question.options.map((option, optionIndex) => (
                                                                                                <Badge key={optionIndex} variant="outline" className="h-auto max-w-full whitespace-normal break-words rounded-xl border-border bg-background/70 px-2.5 py-1 text-left">
                                                                                                    {option.label || option}
                                                                                                </Badge>
                                                                                            ))}
                                                                                        </div>
                                                                                    ) : (
                                                                                        <p className="mt-3 text-sm text-muted-foreground">Free-form text response.</p>
                                                                                    )}
                                                                                </div>

                                                                                <div className="rounded-2xl border border-border bg-muted/30 p-3.5">
                                                                                    <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-primary/70">Flow Control</p>
                                                                                    <div className="mt-3 space-y-2 text-sm text-muted-foreground">
                                                                                        <p>Default next: <span className="text-foreground">{question.nextQuestionSlug || "Sequential"}</span></p>
                                                                                        <p>Branch rules: <span className="text-foreground">{logicRuleCount}</span></p>
                                                                                        <p>Show only when: <span className="text-foreground">{showWhenRule ? showWhenText(showWhenRule) : "Always"}</span></p>
                                                                                        <p>Fill from chat: <span className="text-foreground">{PREFILL_LABELS[prefillMode]}</span></p>
                                                                                        {exampleCount ? <p>Option examples: <span className="text-foreground">{exampleCount}</span></p> : null}
                                                                                        <p>Stored for AI: <span className="text-foreground">{question.saveResponse ? "Yes" : "No"}</span></p>
                                                                                        <p>Popup suggestion: <span className="text-foreground">{question.showRecommendationPopup ? "Auto show" : "Off"}</span></p>
                                                                                        <p>Auto recommendation: <span className="text-foreground">{question.disableAutoRecommendationPopup ? "Blocked" : "Allowed"}</span></p>
                                                                                        <p>Response mode: <span className="text-foreground">{
                                                                                            question.questionResponseMode === "final_confirmation"
                                                                                                ? "Final confirmation"
                                                                                                : question.questionResponseMode === "final_confirmation_end"
                                                                                                    ? "End flow confirmation"
                                                                                                    : question.questionResponseMode || "Universal"
                                                                                        }</span></p>
                                                                                        <p>Reply limit: <span className="text-foreground">{question.questionReplyLength ? `${question.questionReplyLength} characters` : "Universal"}</span></p>
                                                                                    </div>
                                                                                </div>
                                                                            </div>
                                                                        </div>
                                                                    </div>
                                                                </CardContent>
                                                            </Card>
                                                        </Reorder.Item>
                                                    );
                                                })}
                                            </Reorder.Group>
                                        )}
                                    </div>
                                </div>
                            )}
                        </Card>
                    </div>
                </div>

                <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
                    <DialogContent className="flex max-h-[min(90vh,860px)] w-[96vw] max-w-[960px] flex-col gap-0 overflow-hidden overscroll-contain border border-border bg-[linear-gradient(180deg,hsl(var(--card)),hsl(var(--background)))] p-0 shadow-[0_28px_80px_rgba(15,23,42,0.18)] dark:bg-[linear-gradient(180deg,rgba(28,28,28,0.98),rgba(12,12,12,0.98))] dark:shadow-[0_28px_80px_rgba(0,0,0,0.42)]">
                        <DialogHeader className="border-b border-border p-5 pb-4">
                            <DialogTitle className="text-xl font-semibold">{currentQuestion ? "Edit Question" : "Add New Question"}</DialogTitle>
                            <DialogDescription className="max-w-2xl text-sm leading-6 text-muted-foreground">
                                Build the interview step, decide whether the answer is saved into AI context, and configure where the flow should go next.
                            </DialogDescription>
                        </DialogHeader>
                        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5">
                            <form onSubmit={handleSubmit} className="space-y-5 py-4">
                                <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                                    <div className="space-y-2">
                                        <Label htmlFor="q-id">Question ID (Slug)</Label>
                                        <div className="relative">
                                            <Input
                                                id="q-id"
                                                value={formData.id}
                                                onChange={(e) => setFormData({ ...formData, id: e.target.value })}
                                                required
                                                className="pl-9 font-mono"
                                                placeholder="e.g. project_timeline"
                                            />
                                            <LucideIcons.Hash className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                                        </div>
                                        <p className="text-[10px] text-muted-foreground">Unique identifier for this question logic.</p>
                                    </div>
                                    <div className="space-y-2">
                                        <Label htmlFor="q-type">Input Type</Label>
                                        <Select
                                            value={formData.type}
                                            onValueChange={(val) => setFormData({ ...formData, type: val })}
                                        >
                                            <SelectTrigger id="q-type">
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="input">
                                                    <div className="flex items-center gap-2">
                                                        <LucideIcons.AlignLeft className="h-4 w-4 text-muted-foreground" />
                                                        <span>Text Input</span>
                                                    </div>
                                                </SelectItem>
                                                <SelectItem value="single_option">
                                                    <div className="flex items-center gap-2">
                                                        <LucideIcons.CheckCircle2 className="h-4 w-4 text-muted-foreground" />
                                                        <span>Single Selection (Radio)</span>
                                                    </div>
                                                </SelectItem>
                                                <SelectItem value="multi_option">
                                                    <div className="flex items-center gap-2">
                                                        <LucideIcons.CheckSquare className="h-4 w-4 text-muted-foreground" />
                                                        <span>Multiple Selection (Checkbox)</span>
                                                    </div>
                                                </SelectItem>
                                            </SelectContent>
                                        </Select>
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <Label htmlFor="q-text">Question Text</Label>
                                    <Input
                                        id="q-text"
                                        value={formData.question}
                                        onChange={(e) => setFormData({ ...formData, question: e.target.value })}
                                        placeholder="e.g. What is your estimated budget for this project?"
                                        className="text-base"
                                        required
                                    />
                                </div>

                                <div className="space-y-2">
                                    <Label htmlFor="q-subtitle">Subtitle (AI Context)</Label>
                                    <Textarea
                                        id="q-subtitle"
                                        value={formData.subtitle}
                                        onChange={(e) => setFormData({ ...formData, subtitle: e.target.value })}
                                        placeholder={"Intent for this question.\n@prioritize: Android and iOS | Android only | iOS only\n@recommend: Android and iOS\n@map: both => Android and iOS; cross platform => Android and iOS"}
                                        className="min-h-28 resize-y text-sm text-muted-foreground font-mono"
                                    />
                                    <p className="text-[10px] text-muted-foreground">
                                        Hidden from the user. Optional directives: <code>@prioritize:</code>, <code>@recommend:</code>, <code>@reply:</code>, <code>@validate:</code>, <code>@map:</code>.
                                    </p>
                                </div>

                                <div className="flex flex-col gap-2 pb-1">
                                    <div className="flex items-center space-x-2">
                                        <Checkbox
                                            id="q-required"
                                            checked={formData.required}
                                            onCheckedChange={(checked) => setFormData({ ...formData, required: checked })}
                                        />
                                        <Label htmlFor="q-required" className="cursor-pointer">
                                            This question is required
                                        </Label>
                                    </div>
                                    <p className="pl-6 text-[10px] text-muted-foreground">
                                        WhatsApp bot: a required question is always answered before the summary, even at the question limit.
                                    </p>
                                    <div className="flex items-center space-x-2">
                                        <Checkbox
                                            id="q-saveResponse"
                                            checked={formData.saveResponse}
                                            onCheckedChange={(checked) => setFormData({ ...formData, saveResponse: checked })}
                                        />
                                        <Label htmlFor="q-saveResponse" className="cursor-pointer">
                                            Save Response for AI Context
                                        </Label>
                                    </div>
                                    <div className="flex items-center space-x-2">
                                        <Checkbox
                                            id="q-showRecommendationPopup"
                                            checked={formData.showRecommendationPopup}
                                            onCheckedChange={(checked) => setFormData({ ...formData, showRecommendationPopup: Boolean(checked) })}
                                        />
                                        <Label htmlFor="q-showRecommendationPopup" className="cursor-pointer">
                                            Auto-show recommendation popup on user side
                                        </Label>
                                    </div>
                                    <div className="flex items-center space-x-2">
                                        <Checkbox
                                            id="q-disableAutoRecommendationPopup"
                                            checked={formData.disableAutoRecommendationPopup}
                                            onCheckedChange={(checked) => setFormData({ ...formData, disableAutoRecommendationPopup: Boolean(checked) })}
                                        />
                                        <Label htmlFor="q-disableAutoRecommendationPopup" className="cursor-pointer">
                                            Fully stop automatic recommendation popup for this question
                                        </Label>
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <Label htmlFor="q-prefill">Can be filled from what the client said</Label>
                                    <Select value={formData.prefillMode || "default"} onValueChange={(val) => setFormData({ ...formData, prefillMode: val })}>
                                        <SelectTrigger id="q-prefill">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="default">{PREFILL_LABELS.default}</SelectItem>
                                            <SelectItem value="on">Yes: not asked when the client already said it</SelectItem>
                                            <SelectItem value="off">No: always ask this question</SelectItem>
                                        </SelectContent>
                                    </Select>
                                    <p className="text-[10px] text-muted-foreground">
                                        WhatsApp bot: &quot;I need a website to get more online orders&quot; already answers a goal question, so it is filled in and not asked again. The option examples below help match the client&apos;s words.
                                    </p>
                                </div>

                                <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                                    <div className="space-y-2">
                                        <Label htmlFor="q-response-mode">Question Response Mode (Optional)</Label>
                                        <Select
                                            value={formData.questionResponseMode || "default_mode"}
                                            onValueChange={(val) => setFormData({
                                                ...formData,
                                                questionResponseMode: val === "default_mode" ? "" : val,
                                            })}
                                        >
                                            <SelectTrigger id="q-response-mode">
                                                <SelectValue placeholder="Use universal behavior" />
                                            </SelectTrigger>
                                                <SelectContent>
                                                    <SelectItem value="default_mode">
                                                        <span className="text-muted-foreground italic">Use universal behavior</span>
                                                    </SelectItem>
                                                    <SelectItem value="final_confirmation">Final confirmation</SelectItem>
                                                    <SelectItem value="final_confirmation_end">Final confirmation + end flow</SelectItem>
                                                </SelectContent>
                                        </Select>
                                        <p className="text-[10px] text-muted-foreground">
                                            <code>Final confirmation</code> accepts completion replies like <code>not really</code> or <code>nothing else</code>. <code>Final confirmation + end flow</code> accepts those replies and then ends the questionnaire immediately by generating the proposal from that question.
                                        </p>
                                    </div>

                                    <div className="space-y-2">
                                        <Label htmlFor="q-reply-length">Assistant Reply Character Limit (Optional)</Label>
                                        <Input
                                            id="q-reply-length"
                                            type="number"
                                            min="1"
                                            step="1"
                                            value={formData.questionReplyLength}
                                            onChange={(e) => setFormData({
                                                ...formData,
                                                questionReplyLength: String(e.target.value || "").replace(/[^\d]/g, ""),
                                            })}
                                            placeholder="e.g. 20 or 300"
                                        />
                                        <p className="text-[10px] text-muted-foreground">
                                            Leave empty to use the current universal approach. If filled, the assistant will try to keep this question&apos;s reply under that many characters.
                                        </p>
                                    </div>
                                </div>

                                {(formData.type === "single_option" || formData.type === "multi_option") && (
                                    <div className="space-y-4 rounded-2xl border border-border bg-muted/30 p-4">
                                        <div className="flex justify-between items-center">
                                            <Label className="text-sm font-medium">Answer Options</Label>
                                            <Button type="button" variant="secondary" size="sm" className="rounded-full" onClick={addOption}>
                                                <LucideIcons.Plus className="h-3 w-3 mr-1" /> Add Option
                                            </Button>
                                        </div>
                                        <p className="text-[10px] text-muted-foreground">
                                            Examples (up to 10 per option) are the words a client may use for that option. The WhatsApp bot uses them to pick the option from a typed answer or the first message.
                                        </p>
                                        <div className="max-h-[320px] space-y-3 overflow-y-auto overscroll-contain pr-2 custom-scrollbar">
                                            {formData.options.map((opt, idx) => (
                                                <div key={idx} className="flex gap-2 items-start">
                                                    <div className="mt-2 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border bg-background/70 text-xs text-muted-foreground">
                                                        {String.fromCharCode(65 + idx)}
                                                    </div>
                                                    <div className="min-w-0 flex-1 space-y-1.5">
                                                        <Input
                                                            value={opt.label || ""}
                                                            onChange={(e) => handleOptionChange(idx, e.target.value)}
                                                            placeholder={`Option ${idx + 1}`}
                                                            required
                                                            className="bg-background"
                                                        />
                                                        <Input
                                                            value={typeof opt.examples === "string" ? opt.examples : examplesListOf(opt.examples).join(", ")}
                                                            onChange={(e) => handleOptionExamplesChange(idx, e.target.value)}
                                                            placeholder="Examples of what clients say (comma separated), e.g. more online orders, sell more"
                                                            aria-label={`Examples for option ${idx + 1}`}
                                                            className="h-8 bg-background text-xs"
                                                        />
                                                    </div>
                                                    <Button
                                                        type="button"
                                                        variant="ghost"
                                                        size="icon"
                                                        onClick={() => removeOption(idx)}
                                                        className="hover:bg-destructive/10 hover:text-destructive shrink-0"
                                                        aria-label={`Remove option ${idx + 1}`}
                                                    >
                                                        <LucideIcons.Trash2 className="h-4 w-4" />
                                                    </Button>
                                                </div>
                                            ))}
                                            {formData.options.length === 0 && (
                                                <div className="rounded-xl border border-dashed border-border py-7 text-center text-muted-foreground">
                                                    <LucideIcons.ListChecks className="h-8 w-8 mx-auto mb-2 opacity-50" />
                                                    <p className="text-sm">No options added yet.</p>
                                                    <Button type="button" variant="link" onClick={addOption} className="h-auto p-0 mt-1">
                                                        Add your first option
                                                    </Button>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                )}

                                {/* Logic Configuration Section */}
                                <div className="space-y-4 border-t border-border pt-4">
                                    <div className="space-y-2">
                                        <Label htmlFor="q-next">Default Next Question (Optional)</Label>
                                        <Select
                                            value={formData.nextQuestionSlug || "default_next"}
                                            onValueChange={(val) => setFormData({ ...formData, nextQuestionSlug: val === "default_next" ? "" : val })}
                                        >
                                            <SelectTrigger id="q-next">
                                                <SelectValue placeholder="Next question in sequence" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="default_next">
                                                    <span className="text-muted-foreground italic">Go to next question in sequence</span>
                                                </SelectItem>
                                                {questions
                                                    .filter(q => q.id !== formData.id)
                                                    .map((q) => (
                                                        <SelectItem key={q.id} value={q.slug || q.id}>
                                                            {q.id} - {q.question.substring(0, 30)}...
                                                        </SelectItem>
                                                    ))}
                                            </SelectContent>
                                        </Select>
                                        <p className="text-[10px] text-muted-foreground">Override the default sequential flow. Advanced logic below takes precedence.</p>
                                    </div>

                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between gap-3">
                                            <Label className="text-sm font-medium">Show only when (Optional)</Label>
                                            {formData.showWhen ? (
                                                <Button type="button" variant="ghost" size="sm" className="rounded-full text-destructive hover:bg-destructive/10" onClick={() => setFormData({ ...formData, showWhen: null })}>
                                                    <LucideIcons.Trash2 className="h-3 w-3 mr-1" /> Remove
                                                </Button>
                                            ) : (
                                                <Button type="button" variant="outline" size="sm" className="rounded-full border-border bg-background/70 hover:bg-accent" onClick={() => setShowWhen({})}>
                                                    <LucideIcons.Eye className="h-3 w-3 mr-1" /> Add condition
                                                </Button>
                                            )}
                                        </div>
                                        {formData.showWhen ? (() => {
                                            const ownIndex = questions.findIndex((q) => q.id === formData.id);
                                            const earlier = questions.filter((q, index) => q.id !== formData.id && (ownIndex === -1 || index < ownIndex));
                                            const source = questions.find((q) => (q.slug || q.id) === formData.showWhen.field);
                                            const sourceOptions = (source?.options || []).map(optionLabelOf).filter(Boolean);
                                            return (
                                                <div className="flex flex-col gap-3 rounded-xl border border-border bg-background/70 p-3">
                                                    <div className="flex items-center gap-2">
                                                        <span className="w-20 text-sm font-medium text-muted-foreground">Question</span>
                                                        <Select value={formData.showWhen.field || ""} onValueChange={(val) => setShowWhen({ field: val, value: "" })}>
                                                            <SelectTrigger className="h-9 flex-1">
                                                                <SelectValue placeholder="Select an earlier question" />
                                                            </SelectTrigger>
                                                            <SelectContent>
                                                                {earlier.map((q) => (
                                                                    <SelectItem key={q.id} value={q.slug || q.id}>
                                                                        <span className="truncate block max-w-[260px]">{q.id}: {String(q.question || "").substring(0, 40)}</span>
                                                                    </SelectItem>
                                                                ))}
                                                            </SelectContent>
                                                        </Select>
                                                    </div>
                                                    <div className="flex items-center gap-2">
                                                        <Select value={formData.showWhen.condition || "equals"} onValueChange={(val) => setShowWhen({ condition: val })}>
                                                            <SelectTrigger className="h-9 w-[130px]">
                                                                <SelectValue />
                                                            </SelectTrigger>
                                                            <SelectContent>
                                                                <SelectItem value="equals">Is</SelectItem>
                                                                <SelectItem value="not_equals">Is not</SelectItem>
                                                                <SelectItem value="contains">Contains</SelectItem>
                                                            </SelectContent>
                                                        </Select>
                                                        {sourceOptions.length ? (
                                                            <Select value={formData.showWhen.value || ""} onValueChange={(val) => setShowWhen({ value: val })}>
                                                                <SelectTrigger className="h-9 flex-1">
                                                                    <SelectValue placeholder="Select an answer" />
                                                                </SelectTrigger>
                                                                <SelectContent>
                                                                    {sourceOptions.map((label, i) => (
                                                                        <SelectItem key={i} value={label}>{label}</SelectItem>
                                                                    ))}
                                                                </SelectContent>
                                                            </Select>
                                                        ) : (
                                                            <Input
                                                                value={formData.showWhen.value || ""}
                                                                onChange={(e) => setShowWhen({ value: e.target.value })}
                                                                className="h-9 flex-1"
                                                                placeholder="Answer to match"
                                                            />
                                                        )}
                                                    </div>
                                                    {!earlier.length ? (
                                                        <p className="text-xs text-muted-foreground">There is no earlier question yet. Move this question down first.</p>
                                                    ) : null}
                                                </div>
                                            );
                                        })() : null}
                                        <p className="text-[10px] text-muted-foreground">
                                            WhatsApp bot: this question is asked only when the earlier answer matches. Until that question is answered, this one is not asked.
                                        </p>
                                    </div>

                                    <div className="flex items-center justify-between gap-3 pt-1">
                                        <Label className="text-sm font-medium">Branching Logic (Advanced)</Label>
                                        <Button type="button" variant="outline" size="sm" className="rounded-full border-border bg-background/70 hover:bg-accent" onClick={addLogicRule}>
                                            <LucideIcons.GitBranch className="h-3 w-3 mr-1" /> Add Rule
                                        </Button>
                                    </div>

                                    {formData.logic && formData.logic.length > 0 ? (
                                        <div className="space-y-3 rounded-2xl border border-border bg-muted/30 p-3">
                                            {formData.logic.map((rule, idx) => (
                                                <div key={idx} className="flex flex-col gap-3 rounded-xl border border-border bg-background/70 p-3">
                                                    <div className="flex items-center gap-2">
                                                        <span className="w-20 text-sm font-medium text-muted-foreground">If Answer</span>
                                                        <Select value={rule.condition} onValueChange={(val) => updateLogicRule(idx, 'condition', val)}>
                                                            <SelectTrigger className="h-9 w-[130px]">
                                                                <SelectValue />
                                                            </SelectTrigger>
                                                            <SelectContent>
                                                                <SelectItem value="equals">Equals</SelectItem>
                                                                <SelectItem value="not_equals">Not Equals</SelectItem>
                                                                <SelectItem value="contains">Contains</SelectItem>
                                                            </SelectContent>
                                                        </Select>

                                                        {formData.options && formData.options.length > 0 ? (
                                                            <Select value={rule.value} onValueChange={(val) => updateLogicRule(idx, 'value', val)}>
                                                                <SelectTrigger className="h-9 flex-1">
                                                                    <SelectValue placeholder="Select option" />
                                                                </SelectTrigger>
                                                                <SelectContent>
                                                                    {formData.options.map((opt, i) => (
                                                                        <SelectItem key={i} value={opt.label || opt.value || opt}>{opt.label || opt}</SelectItem>
                                                                    ))}
                                                                </SelectContent>
                                                            </Select>
                                                        ) : (
                                                            <Input
                                                                value={rule.value}
                                                                onChange={(e) => updateLogicRule(idx, 'value', e.target.value)}
                                                                className="h-9 flex-1"
                                                                placeholder="Value to match"
                                                            />
                                                        )}
                                                    </div>

                                                    <div className="flex items-center gap-2">
                                                        <span className="w-20 text-sm font-medium text-muted-foreground">Jump to</span>
                                                        <Select value={rule.nextQuestionSlug} onValueChange={(val) => updateLogicRule(idx, 'nextQuestionSlug', val)}>
                                                            <SelectTrigger className="h-9 flex-1">
                                                                <SelectValue placeholder="Select target question" />
                                                            </SelectTrigger>
                                                            <SelectContent>
                                                                {questions
                                                                    .filter(q => q.id !== formData.id) // Don't jump to self
                                                                    .map((q) => (
                                                                        <SelectItem key={q.id} value={q.slug || q.id}>
                                                                            <span className="truncate block max-w-[200px]">{q.id} - {q.question.substring(0, 30)}...</span>
                                                                        </SelectItem>
                                                                    ))}
                                                            </SelectContent>
                                                        </Select>
                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            size="icon"
                                                            onClick={() => removeLogicRule(idx)}
                                                            className="h-9 w-9 text-destructive hover:bg-destructive/10"
                                                            aria-label={`Remove branching rule ${idx + 1}`}
                                                        >
                                                            <LucideIcons.Trash2 className="h-4 w-4" />
                                                        </Button>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    ) : (
                                        <div className="rounded-2xl border border-dashed border-border bg-muted/30 p-4 text-center">
                                            <p className="text-sm text-muted-foreground">No branching rules defined.</p>
                                            <p className="text-xs text-muted-foreground mt-1">Flow will proceed to the next question in order.</p>
                                        </div>
                                    )}
                                </div>

                                <DialogFooter className="border-t border-border pt-4">
                                    <Button type="button" variant="ghost" onClick={() => setIsDialogOpen(false)}>Cancel</Button>
                                    <Button type="submit">Save Question</Button>
                                </DialogFooter>
                            </form>
                        </div>
                    </DialogContent>
                </Dialog>

                <Dialog open={isImportDialogOpen} onOpenChange={setIsImportDialogOpen}>
                    <DialogContent className="flex max-h-[min(90vh,620px)] w-[96vw] max-w-[640px] flex-col gap-0 overflow-hidden border border-border bg-[linear-gradient(180deg,hsl(var(--card)),hsl(var(--background)))] p-0 shadow-[0_28px_80px_rgba(15,23,42,0.18)] dark:bg-[linear-gradient(180deg,rgba(28,28,28,0.98),rgba(12,12,12,0.98))] dark:shadow-[0_28px_80px_rgba(0,0,0,0.42)]">
                        <DialogHeader className="border-b border-border p-5 pb-4">
                            <DialogTitle className="text-xl font-semibold">Import Question Flow</DialogTitle>
                            <DialogDescription className="text-sm text-muted-foreground mt-1">
                                Paste the Raw JSON configuration or the entire text copied via the &quot;Copy Flow&quot; button.
                            </DialogDescription>
                        </DialogHeader>

                        <div className="flex-1 overflow-y-auto p-5 space-y-4">
                            <div className="space-y-2">
                                <Label htmlFor="import-json" className="text-sm font-medium text-foreground">Flow JSON / Configuration Text</Label>
                                <Textarea
                                    id="import-json"
                                    placeholder='Paste JSON here (e.g. [{"id": "q_1", "question": "What is...", "type": "input"}])'
                                    value={importJson}
                                    onChange={(e) => setImportJson(e.target.value)}
                                    className="min-h-[260px] font-mono text-xs focus-visible:ring-primary/45 resize-none bg-background/50 border-border"
                                />
                            </div>
                            <div className="text-xs text-muted-foreground bg-muted/40 rounded-xl p-3 border border-border">
                                <span className="font-semibold text-foreground">Important Note:</span> Importing a new flow will overwrite all existing questions for this service. Make sure to back up or copy your current flow first.
                            </div>
                        </div>

                        <DialogFooter className="border-t border-border p-5 pt-4">
                            <Button type="button" variant="ghost" onClick={() => { setIsImportDialogOpen(false); setImportJson(""); }} className="rounded-full">
                                Cancel
                            </Button>
                            <Button type="button" onClick={handleImportFlow} className="rounded-full px-5 shadow-[0_14px_30px_rgba(255,199,0,0.14)]">
                                Import & Overwrite
                            </Button>
                        </DialogFooter>
                    </DialogContent>
                </Dialog>

                <Dialog open={isHistoryOpen} onOpenChange={setIsHistoryOpen}>
                    <DialogContent className="flex max-h-[min(90vh,680px)] w-[96vw] max-w-[640px] flex-col gap-0 overflow-hidden border border-border bg-[linear-gradient(180deg,hsl(var(--card)),hsl(var(--background)))] p-0 shadow-[0_28px_80px_rgba(15,23,42,0.18)] dark:bg-[linear-gradient(180deg,rgba(28,28,28,0.98),rgba(12,12,12,0.98))] dark:shadow-[0_28px_80px_rgba(0,0,0,0.42)]">
                        <DialogHeader className="border-b border-border p-5 pb-4">
                            <DialogTitle className="text-xl font-semibold">Question History</DialogTitle>
                            <DialogDescription className="text-sm text-muted-foreground mt-1">
                                A copy of {selectedService ? selectedService.name : "this service"}&apos;s questions is kept before each save, delete, reorder, import and restore (the last 30).
                            </DialogDescription>
                        </DialogHeader>

                        <div className="flex-1 overflow-y-auto p-5">
                            {versionsLoading ? (
                                <div className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                                    Loading the history...
                                </div>
                            ) : versionsError ? (
                                <div className="rounded-2xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
                                    {versionsError}
                                </div>
                            ) : versions.length === 0 ? (
                                <div className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                                    No saved copies yet. One is kept the next time these questions change.
                                </div>
                            ) : (
                                <ul className="space-y-2.5">
                                    {versions.map((version) => (
                                        <li key={version.id} className="flex items-start justify-between gap-3 rounded-2xl border border-border bg-background/70 px-3.5 py-3">
                                            <div className="min-w-0">
                                                <p className="text-sm font-medium text-foreground [font-variant-numeric:tabular-nums]">{formatVersionDate(version.createdAt)}</p>
                                                <p className="mt-0.5 text-xs text-muted-foreground">
                                                    {version.createdBy?.name || "Unknown admin"}
                                                    {version.note ? ` · ${version.note}` : ""}
                                                </p>
                                            </div>
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                className="shrink-0 rounded-full"
                                                onClick={() => setVersionToRestore(version)}
                                            >
                                                <LucideIcons.RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                                                Restore
                                            </Button>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>

                        <DialogFooter className="border-t border-border p-5 pt-4">
                            <Button type="button" variant="ghost" onClick={() => setIsHistoryOpen(false)} className="rounded-full">
                                Close
                            </Button>
                        </DialogFooter>
                    </DialogContent>
                </Dialog>

                <Dialog open={Boolean(versionToRestore)} onOpenChange={(value) => { if (!value && !isRestoring) setVersionToRestore(null); }}>
                    <DialogContent className="w-[94vw] max-w-[480px] border border-border">
                        <DialogHeader>
                            <DialogTitle className="text-lg font-semibold">Restore these questions?</DialogTitle>
                            <DialogDescription className="text-sm leading-6 text-muted-foreground">
                                The questions of {selectedService ? selectedService.name : "this service"} go back to the copy from{" "}
                                {versionToRestore ? formatVersionDate(versionToRestore.createdAt) : ""}. This also changes the website chat
                                (the guest chat uses the same questions) and the WhatsApp bot. The questions as they are now are saved first,
                                so you can undo this from History.
                            </DialogDescription>
                        </DialogHeader>
                        <DialogFooter className="gap-2 sm:gap-0">
                            <Button type="button" variant="ghost" onClick={() => setVersionToRestore(null)} disabled={isRestoring} className="rounded-full">
                                Cancel
                            </Button>
                            <Button type="button" onClick={handleRestoreVersion} disabled={isRestoring} className="rounded-full px-5">
                                {isRestoring ? <LucideIcons.Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                                Restore
                            </Button>
                        </DialogFooter>
                    </DialogContent>
                </Dialog>
            </div>
        </AdminLayout>
    );
};

export default AdminServiceQuestions;
