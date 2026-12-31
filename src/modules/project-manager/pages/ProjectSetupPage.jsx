import { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import CheckCircle2 from "lucide-react/dist/esm/icons/check-circle-2";
import Loader from "@/components/common/Loader";
import ChevronRight from "lucide-react/dist/esm/icons/chevron-right";
import ChevronsUpDown from "lucide-react/dist/esm/icons/chevrons-up-down";
import Check from "lucide-react/dist/esm/icons/check";
import X from "lucide-react/dist/esm/icons/x";
import Info from "lucide-react/dist/esm/icons/info";
import { useAuth } from "@/shared/context/AuthContext";
import { PmShell } from "@/modules/project-manager/components/PmShell";
import { pmApi } from "@/modules/project-manager/services/pm-api";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { splitBudgetByPlan } from "@/modules/project-manager/lib/pm-files-display";
import { defaultPaymentPlanFor } from "@/shared/lib/service-payment-plan";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Progress } from "@/components/ui/progress";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { cn } from "@/shared/lib/utils";

// The draft is kept in this browser only (localStorage), never on the server.
const PROJECT_SETUP_DRAFT_KEY = "pm.project-setup-draft.v1";
const SEARCH_DEBOUNCE_MS = 300;

const readPayloadOrThrow = async (response, fallbackMessage) => {
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(payload?.message || payload?.error || fallbackMessage);
  }
  return payload;
};

// People a PM can pick (GET /pm/users): name, email and avatar only. Experts are approved experts only.
const searchPeople = async (authFetch, role, query) => {
  const params = new URLSearchParams({ role, limit: "20" });
  if (query) params.set("q", query);
  const payload = await readPayloadOrThrow(await authFetch(`/pm/users?${params}`), "Could not load people.");
  return Array.isArray(payload?.data) ? payload.data : [];
};

// The same services list the marketplace and expert onboarding use.
const fetchServices = async (authFetch) => {
  const payload = await readPayloadOrThrow(
    await authFetch("/marketplace/filters/services"),
    "Could not load services."
  );
  return (Array.isArray(payload?.data) ? payload.data : [])
    .map((service) => ({
      key: String(service?.key || service?.id || "").trim(),
      label: String(service?.label || service?.name || "").trim(),
    }))
    .filter((service) => service.key && service.label);
};

const toPerson = (value) =>
  value && typeof value === "object" && value.id
    ? {
        id: String(value.id),
        fullName: String(value.fullName || value.name || "").trim(),
        email: value.email ? String(value.email) : "",
      }
    : null;

const personLabel = (person, fallback = "Not chosen") =>
  person ? person.fullName || person.email || "Unnamed" : fallback;

const formatRupees = (value) => {
  const amount = Number(value || 0);
  return `₹${(Number.isFinite(amount) && amount > 0 ? amount : 0).toLocaleString("en-IN")}`;
};

const readDraft = () => {
  if (typeof window === "undefined") return null;
  const rawDraft = window.localStorage.getItem(PROJECT_SETUP_DRAFT_KEY);
  if (!rawDraft) return null;
  try {
    const draft = JSON.parse(rawDraft);
    return draft && typeof draft === "object" ? draft : null;
  } catch {
    window.localStorage.removeItem(PROJECT_SETUP_DRAFT_KEY);
    return null;
  }
};

const pickText = (source, key) => (typeof source?.[key] === "string" ? source[key] : "");

const STEPS = [
  { title: "Project details", purpose: "Who the project is for and what needs to be done." },
  { title: "Budget and time", purpose: "What the client pays in total and how long the work should take." },
  { title: "Team", purpose: "Who runs the project and which experts work on it." },
  { title: "Review and create", purpose: "Check everything. Nothing is created until you press Create project." },
];

const LABEL_CLASS = "mb-1.5 block text-sm font-semibold text-foreground";
const HINT_CLASS = "mt-1.5 text-xs text-muted-foreground";
const INPUT_CLASS =
  "h-12 rounded-xl border-border bg-background px-4 text-base text-foreground focus-visible:border-primary/60 focus-visible:ring-primary/20";

/** A searchable picker of people from GET /pm/users (one person, or several with `multiple`). */
const PersonPicker = ({ id, authFetch, role, value, onChange, placeholder, multiple = false, excludeIds = [] }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const rows = await searchPeople(authFetch, role, query.trim());
        if (!cancelled) {
          setResults(rows.map(toPerson).filter(Boolean));
          setError("");
        }
      } catch (loadError) {
        if (!cancelled) {
          setResults([]);
          setError(loadError?.message || "Could not load people.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [authFetch, open, query, role]);

  const selected = multiple ? (Array.isArray(value) ? value : []) : value ? [value] : [];
  const selectedIds = new Set(selected.map((person) => person.id));
  const hiddenIds = new Set(excludeIds.filter(Boolean));
  const visibleResults = results.filter((person) => !hiddenIds.has(person.id));
  const hasValue = selected.length > 0;
  const triggerText = multiple
    ? hasValue
      ? `${selected.length} chosen`
      : placeholder
    : hasValue
      ? personLabel(value)
      : placeholder;

  const pick = (person) => {
    if (multiple) {
      onChange(
        selectedIds.has(person.id)
          ? selected.filter((entry) => entry.id !== person.id)
          : [...selected, person]
      );
      return;
    }
    onChange(selectedIds.has(person.id) ? null : person);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="h-12 w-full justify-between rounded-xl border-border bg-background px-4 text-base font-semibold text-foreground hover:bg-muted/50"
        >
          <span className={`truncate ${hasValue ? "" : "font-normal text-muted-foreground"}`}>{triggerText}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-(--radix-popover-trigger-width) min-w-[280px] rounded-xl border-border p-0 shadow-xl"
      >
        <Command shouldFilter={false}>
          <CommandInput placeholder="Search by name or email" value={query} onValueChange={setQuery} />
          <CommandList>
            {loading ? (
              <div className="py-6 text-center text-sm text-muted-foreground">Searching...</div>
            ) : error ? (
              <div className="py-6 text-center text-sm text-rose-600">{error}</div>
            ) : (
              <>
                <CommandEmpty>No one found.</CommandEmpty>
                <CommandGroup>
                  {visibleResults.map((person) => (
                    <CommandItem key={person.id} value={person.id} onSelect={() => pick(person)}>
                      <Check className={`h-4 w-4 ${selectedIds.has(person.id) ? "opacity-100" : "opacity-0"}`} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{person.fullName || "Unnamed"}</p>
                        {person.email ? <p className="truncate text-xs text-muted-foreground">{person.email}</p> : null}
                      </div>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
};

// "How the client pays": the usual plan for the chosen service, with rupee amounts once a budget is set.
const PaymentPlanNote = ({ serviceKey, serviceLabel, totalBudget }) => {
  const parts = splitBudgetByPlan(defaultPaymentPlanFor(serviceKey, serviceLabel), Number(totalBudget || 0));
  return (
    <div className="rounded-xl border border-border bg-muted/30 p-4">
      <div className="flex items-start gap-3">
        <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0 space-y-2">
          <h3 className="text-sm font-bold text-foreground">How the client pays</h3>
          <p className="text-sm text-muted-foreground">
            The client pays this budget in parts. The usual plan for {serviceLabel || "a service"}:
          </p>
          <ul className="space-y-1 text-sm text-foreground">
            {parts.map((part, index) => (
              <li key={`${part.percentage}-${index}`} className="flex flex-wrap gap-x-1.5">
                <span className="font-semibold">
                  {part.percentage}%
                  {part.amount !== null ? ` (${part.exact ? "" : "about "}${formatRupees(part.amount)})` : ""}
                </span>
                <span className="text-muted-foreground">{part.label}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            An admin can set a different plan for a service. If they have, that plan is used. The expert gets their
            share after the platform fee.
          </p>
        </div>
      </div>
    </div>
  );
};

const ReviewRow = ({ label, children }) => (
  <div className="grid gap-0.5 py-2 sm:grid-cols-[160px_minmax(0,1fr)] sm:gap-3">
    <dt className="text-sm text-muted-foreground">{label}</dt>
    <dd className="min-w-0 break-words text-sm font-semibold text-foreground">{children}</dd>
  </div>
);

const ReviewSection = ({ title, onEdit, children }) => (
  <section className="rounded-xl border border-border p-4">
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-sm font-bold text-foreground">{title}</h3>
      <Button type="button" variant="ghost" className="h-10 rounded-lg px-3 text-sm font-semibold" onClick={onEdit}>
        Change
        <span className="sr-only"> {title.toLowerCase()}</span>
      </Button>
    </div>
    <dl className="mt-1 divide-y divide-border">{children}</dl>
  </section>
);

const ProjectSetupPage = () => {
  const { authFetch, user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [initialDraft] = useState(readDraft);
  const [step, setStep] = useState(() =>
    Number.isFinite(Number(initialDraft?.step)) ? Math.max(0, Math.min(3, Number(initialDraft.step))) : 0
  );
  const [publishing, setPublishing] = useState(false);
  const [result, setResult] = useState(null);
  const preselectedFreelancerId = String(searchParams.get("freelancerId") || "").trim();

  const [step1, setStep1] = useState(() => ({
    projectName: pickText(initialDraft?.step1, "projectName"),
    category: pickText(initialDraft?.step1, "category"),
    serviceKey: pickText(initialDraft?.step1, "serviceKey"),
    description: pickText(initialDraft?.step1, "description"),
  }));
  const [step2, setStep2] = useState(() => ({
    totalBudget: pickText(initialDraft?.step2, "totalBudget") || String(initialDraft?.step2?.totalBudget || ""),
    timeline: pickText(initialDraft?.step2, "timeline") || String(initialDraft?.step2?.timeline || ""),
  }));
  const [step3, setStep3] = useState(() => ({
    communicationSetup: pickText(initialDraft?.step3, "communicationSetup"),
  }));
  // The people picked, with their names, so the review shows names and not IDs.
  const [people, setPeople] = useState(() => ({
    client: toPerson(initialDraft?.people?.client),
    pm: toPerson(initialDraft?.people?.pm),
    freelancer: toPerson(initialDraft?.people?.freelancer),
    shortlist: Array.isArray(initialDraft?.people?.shortlist)
      ? initialDraft.people.shortlist.map(toPerson).filter(Boolean)
      : [],
  }));
  // A PM sets up projects for themselves unless they pick another PM.
  const isProjectManager = String(user?.role || "").toUpperCase() === "PROJECT_MANAGER";
  const assignedPm =
    people.pm ||
    (isProjectManager && user?.id
      ? { id: String(user.id), fullName: user.fullName || "You", email: user.email || "" }
      : null);
  const setPerson = (key) => (value) => setPeople((current) => ({ ...current, [key]: value }));

  const services = useAsyncResource(() => fetchServices(authFetch), [authFetch]);
  const serviceRows = Array.isArray(services.data) ? services.data : [];

  useEffect(() => {
    if (initialDraft) toast.info("Your draft from this device is back.");
  }, [initialDraft]);

  // Coming from an expert's card or profile ("Create a project with this expert"): pick that expert.
  useEffect(() => {
    if (!preselectedFreelancerId) return undefined;
    let cancelled = false;
    pmApi
      .getFreelancerDetails(authFetch, preselectedFreelancerId)
      .then((detail) => {
        if (cancelled || !detail?.id) return;
        setPeople((current) =>
          current.freelancer?.id === String(detail.id)
            ? current
            : {
                ...current,
                freelancer: { id: String(detail.id), fullName: detail.name || detail.fullName || "Expert", email: "" },
              }
        );
      })
      .catch(() => {
        if (!cancelled) toast.error("Could not load the chosen expert.");
      });
    return () => {
      cancelled = true;
    };
  }, [authFetch, preselectedFreelancerId]);

  const progress = Math.round(((step + 1) / 4) * 100);

  const saveDraft = useCallback(() => {
    if (typeof window === "undefined") return;

    window.localStorage.setItem(
      PROJECT_SETUP_DRAFT_KEY,
      JSON.stringify({
        step,
        step1,
        step2,
        step3,
        people,
        savedAt: new Date().toISOString(),
      })
    );
    toast.success("Draft saved on this device.");
  }, [step, step1, step2, step3, people]);

  const clearDraft = useCallback(() => {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(PROJECT_SETUP_DRAFT_KEY);
  }, []);

  const canGoNext = () => {
    if (step === 0) return Boolean(step1.projectName.trim() && people.client && step1.description.trim());
    if (step === 1) return Number(step2.totalBudget || 0) > 0;
    return true;
  };

  // Why "Next" is off, in one line.
  const missingForNext = () => {
    if (step === 0) {
      const missing = [];
      if (!step1.projectName.trim()) missing.push("a project name");
      if (!people.client) missing.push("a client");
      if (!step1.description.trim()) missing.push("what needs to be done");
      return missing.length
        ? `Add ${missing.length > 1 ? `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}` : missing[0]} to go on.`
        : "";
    }
    if (step === 1 && !(Number(step2.totalBudget || 0) > 0)) return "Add the total budget to go on.";
    return "";
  };

  const shortlistWithoutMain = people.shortlist.filter((person) => person.id !== people.freelancer?.id);

  const publish = async () => {
    if (!people.client) {
      toast.error("Choose a client first.");
      setStep(0);
      return;
    }
    if (!assignedPm) {
      toast.error("Choose a project manager.");
      setStep(2);
      return;
    }
    setPublishing(true);
    try {
      const payload = {
        step1: {
          projectName: step1.projectName.trim(),
          clientId: people.client.id,
          category: step1.category || undefined,
          serviceKey: step1.serviceKey || undefined,
          description: step1.description.trim(),
        },
        step2: { totalBudget: Number(step2.totalBudget || 0), timeline: step2.timeline },
        step3: {
          assignPmId: assignedPm.id,
          freelancerId: people.freelancer?.id || "",
          shortlistTalentIds: shortlistWithoutMain.map((person) => person.id),
          communicationSetup: step3.communicationSetup,
        },
      };
      const created = await pmApi.createProjectSetup(authFetch, payload);
      clearDraft();
      setResult(created);
      toast.success("Project created.");
    } catch (publishError) {
      toast.error(publishError?.message || "Could not create the project. Please try again.");
    } finally {
      setPublishing(false);
    }
  };

  if (result) {
    const newProjectId = result?.projectId ? String(result.projectId) : "";
    return (
      <PmShell title="Project created" subtitle="Your new project is ready.">
        <Card className="mx-auto max-w-2xl overflow-hidden rounded-2xl border-border shadow-sm">
          <CardContent className="space-y-5 p-6 text-center sm:p-10">
            <div className="mx-auto flex size-16 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10">
              <CheckCircle2 className="size-8" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h2 className="text-2xl font-bold text-foreground">{result?.projectName || "Project created"}</h2>
              {newProjectId ? (
                <p className="text-sm text-muted-foreground">
                  Project number: <span className="font-semibold text-foreground">#{newProjectId}</span>
                </p>
              ) : null}
            </div>
            <p className="text-sm text-muted-foreground">
              Next: write the work plan and invite an expert if the project has none yet.
            </p>
            <div className="flex flex-col justify-center gap-3 sm:flex-row">
              <Button
                className="h-11 rounded-xl px-6 text-sm font-semibold"
                onClick={() =>
                  navigate(newProjectId ? `/project-manager/projects/${newProjectId}` : "/project-manager/projects")
                }
              >
                Open the project
              </Button>
              <Button
                variant="outline"
                className="h-11 rounded-xl px-6 text-sm font-semibold"
                onClick={() =>
                  navigate(
                    newProjectId
                      ? `/project-manager/marketplace?projectId=${encodeURIComponent(newProjectId)}`
                      : "/project-manager/marketplace"
                  )
                }
              >
                Find experts
              </Button>
            </div>
          </CardContent>
        </Card>
      </PmShell>
    );
  }

  const nextHint = canGoNext() ? "" : missingForNext();
  const serviceLabel = step1.category || serviceRows.find((row) => row.key === step1.serviceKey)?.label || "";

  const footer = ({ backLabel, onBack, nextLabel, onNext, nextDisabled, busy = false }) => (
    <div className="flex flex-col gap-3 border-t border-border bg-muted/30 p-4 sm:p-6">
      {nextHint ? (
        <p className="text-sm text-muted-foreground sm:text-right" aria-live="polite">
          {nextHint}
        </p>
      ) : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        <Button type="button" variant="ghost" className="h-11 rounded-xl text-sm font-semibold" onClick={onBack}>
          {backLabel}
        </Button>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button type="button" variant="outline" className="h-11 rounded-xl px-5 text-sm font-semibold" onClick={saveDraft}>
            Save draft
          </Button>
          <Button
            type="button"
            disabled={nextDisabled}
            onClick={onNext}
            className="h-11 rounded-xl px-6 text-sm font-semibold"
          >
            {busy ? <Loader size="sm" /> : nextLabel}
            {!busy && step < 3 ? <ChevronRight className="size-4" aria-hidden="true" /> : null}
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <PmShell title="Create project" subtitle="Set up a project for a client in four steps.">
      <div className="mx-auto max-w-3xl space-y-6 pb-16">
        {/* Steps */}
        <nav aria-label="Steps" className="rounded-2xl border border-border bg-card p-4 shadow-xs sm:p-5">
          <p className="text-sm font-semibold text-foreground">
            Step {step + 1} of 4: <span className="text-primary">{STEPS[step].title}</span>
          </p>
          <Progress value={progress} className="mt-3 h-2 bg-muted" aria-hidden="true" />
          <ol className="mt-4 grid grid-cols-4 gap-1 sm:gap-2">
            {STEPS.map((entry, idx) => {
              const isActive = step === idx;
              const isDone = step > idx;
              const content = (
                <>
                  <span
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-full border-2 text-sm font-bold",
                      isActive
                        ? "border-primary bg-primary text-primary-foreground"
                        : isDone
                          ? "border-emerald-500 bg-emerald-500 text-white"
                          : "border-border bg-background text-muted-foreground"
                    )}
                    aria-hidden="true"
                  >
                    {isDone ? <Check className="size-4" /> : idx + 1}
                  </span>
                  <span
                    className={cn(
                      "text-center text-xs font-semibold leading-tight sm:text-left sm:text-sm",
                      isActive ? "text-foreground" : "text-muted-foreground"
                    )}
                  >
                    {entry.title}
                    {isDone ? <span className="sr-only"> (done, go back to it)</span> : null}
                  </span>
                </>
              );
              const itemClass = "flex min-h-11 w-full flex-col items-center gap-1.5 rounded-xl p-1.5 sm:flex-row sm:gap-2";
              return (
                <li key={entry.title} aria-current={isActive ? "step" : undefined}>
                  {isDone ? (
                    <button
                      type="button"
                      onClick={() => setStep(idx)}
                      className={cn(itemClass, "transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
                    >
                      {content}
                    </button>
                  ) : (
                    <div className={itemClass}>{content}</div>
                  )}
                </li>
              );
            })}
          </ol>
        </nav>

        <Card className="overflow-hidden rounded-2xl border-border shadow-sm">
          <div className="border-b border-border p-4 sm:p-6">
            <h2 className="text-xl font-bold text-foreground">{STEPS[step].title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{STEPS[step].purpose}</p>
          </div>

          {step === 0 && (
            <>
              <CardContent className="space-y-6 p-4 sm:p-6">
                <div>
                  <label htmlFor="pm-setup-name" className={LABEL_CLASS}>
                    Project name
                  </label>
                  <Input
                    id="pm-setup-name"
                    placeholder="For example: Kite Logistics website"
                    value={step1.projectName}
                    onChange={(e) => setStep1((p) => ({ ...p, projectName: e.target.value }))}
                    className={INPUT_CLASS}
                  />
                </div>

                <div className="grid gap-6 md:grid-cols-2">
                  <div>
                    <label htmlFor="pm-setup-client" className={LABEL_CLASS}>
                      Client
                    </label>
                    <PersonPicker
                      id="pm-setup-client"
                      authFetch={authFetch}
                      role="CLIENT"
                      value={people.client}
                      onChange={setPerson("client")}
                      placeholder="Search for a client"
                    />
                    {people.client?.email ? <p className={HINT_CLASS}>{people.client.email}</p> : null}
                  </div>
                  <div>
                    <label htmlFor="pm-setup-service" className={LABEL_CLASS}>
                      Service
                    </label>
                    <Select
                      value={step1.serviceKey}
                      onValueChange={(key) => {
                        const service = serviceRows.find((row) => row.key === key);
                        setStep1((p) => ({ ...p, serviceKey: key, category: service?.label || "" }));
                      }}
                      disabled={services.loading || serviceRows.length === 0}
                    >
                      <SelectTrigger
                        id="pm-setup-service"
                        className="h-12 w-full rounded-xl border-border bg-background px-4 text-base font-semibold text-foreground data-[size=default]:h-12"
                      >
                        <SelectValue
                          placeholder={
                            services.loading
                              ? "Loading services..."
                              : services.error
                                ? "Could not load services"
                                : "Choose a service"
                          }
                        />
                      </SelectTrigger>
                      <SelectContent className="rounded-xl border-border shadow-xl">
                        {serviceRows.map((service) => (
                          <SelectItem key={service.key} value={service.key}>
                            {service.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className={HINT_CLASS}>The service decides how the client pays (you see it in the next step).</p>
                  </div>
                </div>

                <div>
                  <label htmlFor="pm-setup-description" className={LABEL_CLASS}>
                    What needs to be done
                  </label>
                  <Textarea
                    id="pm-setup-description"
                    placeholder="The goal, what to deliver and anything the expert must know."
                    value={step1.description}
                    onChange={(e) => setStep1((p) => ({ ...p, description: e.target.value }))}
                    className="min-h-[160px] rounded-xl border-border bg-background p-4 text-base text-foreground focus-visible:border-primary/60 focus-visible:ring-primary/20"
                  />
                  <p className={HINT_CLASS}>A clear brief helps experts understand the work faster.</p>
                </div>
              </CardContent>
              {footer({
                backLabel: "Cancel",
                onBack: () => navigate("/project-manager/projects"),
                nextLabel: "Next: Budget and time",
                onNext: () => setStep(1),
                nextDisabled: !canGoNext(),
              })}
            </>
          )}

          {step === 1 && (
            <>
              <CardContent className="space-y-6 p-4 sm:p-6">
                <div className="grid gap-6 md:grid-cols-2">
                  <div>
                    <label htmlFor="pm-setup-budget" className={LABEL_CLASS}>
                      Total budget
                    </label>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 font-semibold text-muted-foreground">
                        ₹
                      </span>
                      <Input
                        id="pm-setup-budget"
                        type="number"
                        min="1"
                        inputMode="numeric"
                        placeholder="50000"
                        value={step2.totalBudget}
                        onChange={(e) => setStep2((p) => ({ ...p, totalBudget: e.target.value }))}
                        className={cn(INPUT_CLASS, "pl-9")}
                        aria-describedby="pm-setup-budget-hint"
                      />
                    </div>
                    <p id="pm-setup-budget-hint" className={HINT_CLASS}>
                      {Number(step2.totalBudget || 0) > 0
                        ? `The client pays ${formatRupees(step2.totalBudget)} in total.`
                        : "What the client pays for the whole project, in rupees."}
                    </p>
                  </div>
                  <div>
                    <label htmlFor="pm-setup-timeline" className={LABEL_CLASS}>
                      How long it should take
                    </label>
                    <div className="relative">
                      <Input
                        id="pm-setup-timeline"
                        type="number"
                        inputMode="numeric"
                        placeholder="6"
                        value={step2.timeline}
                        onChange={(e) => setStep2((p) => ({ ...p, timeline: e.target.value }))}
                        className={cn(INPUT_CLASS, "pr-20")}
                      />
                      <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-sm font-semibold text-muted-foreground">
                        months
                      </span>
                    </div>
                    <p className={HINT_CLASS}>Optional. Your best guess is fine.</p>
                  </div>
                </div>

                <PaymentPlanNote
                  serviceKey={step1.serviceKey}
                  serviceLabel={serviceLabel}
                  totalBudget={step2.totalBudget}
                />
              </CardContent>
              {footer({
                backLabel: "Back",
                onBack: () => setStep(0),
                nextLabel: "Next: Team",
                onNext: () => setStep(2),
                nextDisabled: !canGoNext(),
              })}
            </>
          )}

          {step === 2 && (
            <>
              <CardContent className="space-y-6 p-4 sm:p-6">
                <div className="grid gap-6 md:grid-cols-2">
                  <div>
                    <label htmlFor="pm-setup-pm" className={LABEL_CLASS}>
                      Project manager
                    </label>
                    <PersonPicker
                      id="pm-setup-pm"
                      authFetch={authFetch}
                      role="PROJECT_MANAGER"
                      value={assignedPm}
                      onChange={setPerson("pm")}
                      placeholder="Search for a project manager"
                    />
                    <p className={HINT_CLASS}>You, unless you pick someone else.</p>
                  </div>
                  <div>
                    <label htmlFor="pm-setup-expert" className={LABEL_CLASS}>
                      Expert (optional)
                    </label>
                    <PersonPicker
                      id="pm-setup-expert"
                      authFetch={authFetch}
                      role="FREELANCER"
                      value={people.freelancer}
                      onChange={setPerson("freelancer")}
                      placeholder="Search for an approved expert"
                    />
                    <p className={HINT_CLASS}>The expert is added to this project right away.</p>
                  </div>
                </div>

                <div>
                  <label htmlFor="pm-setup-shortlist" className={LABEL_CLASS}>
                    Experts to invite (optional)
                  </label>
                  <PersonPicker
                    id="pm-setup-shortlist"
                    authFetch={authFetch}
                    role="FREELANCER"
                    multiple
                    value={people.shortlist}
                    onChange={setPerson("shortlist")}
                    excludeIds={[people.freelancer?.id]}
                    placeholder="Add experts to invite"
                  />
                  {shortlistWithoutMain.length ? (
                    <ul className="mt-2 flex flex-wrap gap-2" aria-label="Experts to invite">
                      {shortlistWithoutMain.map((person) => (
                        <li
                          key={person.id}
                          className="inline-flex min-h-10 items-center gap-1 rounded-full border border-border bg-muted/40 py-1 pl-3 pr-1 text-sm font-medium text-foreground"
                        >
                          {personLabel(person)}
                          <button
                            type="button"
                            onClick={() =>
                              setPerson("shortlist")(people.shortlist.filter((entry) => entry.id !== person.id))
                            }
                            className="relative flex size-8 items-center justify-center rounded-full text-muted-foreground after:absolute after:-inset-1 hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            aria-label={`Remove ${personLabel(person)}`}
                          >
                            <X className="size-4" aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className={HINT_CLASS}>Each one gets an invite to this project.</p>
                  )}
                </div>

                <div>
                  <label htmlFor="pm-setup-talk" className={LABEL_CLASS}>
                    How you will talk (optional)
                  </label>
                  <Textarea
                    id="pm-setup-talk"
                    placeholder="For example: a call every Monday, updates in Messages."
                    value={step3.communicationSetup}
                    onChange={(e) => setStep3((p) => ({ ...p, communicationSetup: e.target.value }))}
                    className="min-h-[110px] rounded-xl border-border bg-background p-4 text-base text-foreground"
                  />
                </div>
              </CardContent>
              {footer({
                backLabel: "Back",
                onBack: () => setStep(1),
                nextLabel: "Next: Review",
                onNext: () => setStep(3),
                nextDisabled: false,
              })}
            </>
          )}

          {step === 3 && (
            <>
              <CardContent className="space-y-4 p-4 sm:p-6">
                <ReviewSection title="Project details" onEdit={() => setStep(0)}>
                  <ReviewRow label="Project name">{step1.projectName.trim() || "Not set"}</ReviewRow>
                  <ReviewRow label="Client">{personLabel(people.client)}</ReviewRow>
                  <ReviewRow label="Service">{serviceLabel || "Not chosen"}</ReviewRow>
                  <ReviewRow label="What needs to be done">
                    <span className="line-clamp-3 whitespace-pre-line font-normal">
                      {step1.description.trim() || "Not written"}
                    </span>
                  </ReviewRow>
                </ReviewSection>

                <ReviewSection title="Budget and time" onEdit={() => setStep(1)}>
                  <ReviewRow label="Total budget">{formatRupees(step2.totalBudget)}</ReviewRow>
                  <ReviewRow label="How long">
                    {Number(step2.timeline) > 0
                      ? `${step2.timeline} ${Number(step2.timeline) === 1 ? "month" : "months"}`
                      : "Not set"}
                  </ReviewRow>
                  <ReviewRow label="How the client pays">
                    <span className="font-normal">
                      {splitBudgetByPlan(
                        defaultPaymentPlanFor(step1.serviceKey, serviceLabel),
                        Number(step2.totalBudget || 0)
                      )
                        .map(
                          (part) =>
                            `${part.percentage}%${part.amount !== null ? ` (${part.exact ? "" : "about "}${formatRupees(part.amount)})` : ""} ${part.label}`
                        )
                        .join(", ")}
                      . The service&apos;s own plan is used if an admin set one.
                    </span>
                  </ReviewRow>
                </ReviewSection>

                <ReviewSection title="Team" onEdit={() => setStep(2)}>
                  <ReviewRow label="Project manager">{personLabel(assignedPm)}</ReviewRow>
                  <ReviewRow label="Expert">{people.freelancer ? personLabel(people.freelancer) : "None yet"}</ReviewRow>
                  <ReviewRow label="Experts to invite">
                    {shortlistWithoutMain.length ? shortlistWithoutMain.map((person) => personLabel(person)).join(", ") : "None"}
                  </ReviewRow>
                  <ReviewRow label="How you will talk">
                    <span className="whitespace-pre-line font-normal">{step3.communicationSetup.trim() || "Not written"}</span>
                  </ReviewRow>
                </ReviewSection>

                {!people.client || !assignedPm ? (
                  <p role="alert" className="text-sm font-semibold text-destructive">
                    {!people.client ? "Choose a client in Project details first." : "Choose a project manager in Team first."}
                  </p>
                ) : null}
              </CardContent>
              {footer({
                backLabel: "Back",
                onBack: () => setStep(2),
                nextLabel: "Create project",
                onNext: publish,
                nextDisabled: publishing || !people.client || !assignedPm,
                busy: publishing,
              })}
            </>
          )}
        </Card>

        <p className="text-center text-xs text-muted-foreground">Drafts are saved on this device only.</p>
      </div>
    </PmShell>
  );
};

export default ProjectSetupPage;
