import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import CheckCircle2 from "lucide-react/dist/esm/icons/check-circle-2";
import ShieldCheck from "lucide-react/dist/esm/icons/shield-check";
import Star from "lucide-react/dist/esm/icons/star";
import MessageSquare from "lucide-react/dist/esm/icons/message-square";
import Plus from "lucide-react/dist/esm/icons/plus";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import User from "lucide-react/dist/esm/icons/user";
import Briefcase from "lucide-react/dist/esm/icons/briefcase";
import Clock from "lucide-react/dist/esm/icons/clock";
import MapPin from "lucide-react/dist/esm/icons/map-pin";
import Globe from "lucide-react/dist/esm/icons/globe";
import Sparkles from "lucide-react/dist/esm/icons/sparkles";
import IdCard from "lucide-react/dist/esm/icons/id-card";
import ExternalLink from "lucide-react/dist/esm/icons/external-link";
import Check from "lucide-react/dist/esm/icons/check";
import AlertCircle from "lucide-react/dist/esm/icons/alert-circle";
import FolderKanban from "lucide-react/dist/esm/icons/folder-kanban";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";
import { toast } from "sonner";
import { PmShell } from "@/modules/project-manager/components/PmShell";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/shared/context/AuthContext";
import { pmApi } from "@/modules/project-manager/services/pm-api";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { STATUS_DOT_CLASS } from "@/modules/project-manager/lib/pm-files-display";
import { safeHttpUrl } from "@/modules/project-manager/services/pm-files-api";
import {
  TONE_PILL_CLASS,
  clientPagePath,
  expertLoadInfo,
  lateTaskText,
  pmPeopleApi,
  projectHealthInfo,
  projectPagePath,
  replyTimeText,
  waitingOnText,
} from "@/modules/project-manager/services/pm-people-api";
import { cn } from "@/shared/lib/utils";

const resolveText = (...values) =>
  values
    .map((value) => (typeof value === "string" ? value.trim() : ""))
    .find(Boolean) || "";

const resolveList = (value) => (Array.isArray(value) ? value : []);
const resolveObject = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
const toCsv = (value) => resolveList(value).map((entry) => String(entry || "").trim()).filter(Boolean).join(", ");
const fromCsv = (value) =>
  String(value || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
const toPositiveNumber = (value) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) return 0;
  return Math.round(numeric);
};

const resolveSkillLabel = (entry) => {
  if (typeof entry === "string") return entry;
  if (entry && typeof entry === "object") {
    return resolveText(entry.label, entry.name, entry.title);
  }
  return "";
};

const resolveLanguages = (value) =>
  resolveList(value)
    .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
    .filter(Boolean);

const normalizePortfolioRows = (rows = []) =>
  resolveList(rows)
    .map((entry, index) => {
      if (typeof entry === "string") {
        const value = entry.trim();
        return {
          title: `Project ${index + 1}`,
          link: value || "",
          image: "",
          summary: "",
        };
      }

      if (!entry || typeof entry !== "object") return null;

      return {
        title: resolveText(entry.title, entry.name) || `Project ${index + 1}`,
        link: resolveText(entry.link, entry.url, entry.website),
        image: resolveText(entry.image, entry.thumbnail, entry.coverImage),
        summary: resolveText(entry.description, entry.summary),
      };
    })
    .filter(Boolean);

const createPmFormState = ({ source = {}, currentUser = null }) => {
  const profileRecord = resolveObject(source?.profile || source);
  const pendingRequest = resolveObject(source?.pendingRequest);
  const pendingData = resolveObject(pendingRequest?.requestedData);
  const profileDetails = resolveObject(profileRecord?.managerProfile?.profileDetails);
  const contactDetails = resolveObject(pendingData.contactDetails);
  const pendingAvailability = resolveObject(pendingData.availability);
  const pendingIdentity = resolveObject(pendingData.identity);
  const pendingIdentification = resolveObject(pendingData.identification);
  const storedAvailability = resolveObject(profileDetails.availability);
  const storedIdentity = resolveObject(profileDetails.identity);
  const storedIdentification = resolveObject(profileDetails.identification);

  return {
    fullName: resolveText(pendingData.fullName, profileRecord?.fullName, currentUser?.fullName),
    contactEmail: resolveText(
      contactDetails.email,
      profileRecord?.email,
      currentUser?.email
    ),
    contactPhone: resolveText(
      contactDetails.phone,
      profileRecord?.phoneNumber,
      currentUser?.phoneNumber
    ),
    skillsInput: toCsv(pendingData.skills || profileDetails.skills),
    expertiseSummary: resolveText(
      pendingData.expertise,
      pendingIdentity.professionalSummary,
      profileDetails?.bio,
      storedIdentity.professionalSummary
    ),
    yearsExperience: String(
      pendingData?.experience?.years ??
        pendingData?.yearsOfExperience ??
        profileDetails?.yearsOfExperience ??
        0
    ),
    availabilityStatus: resolveText(
      pendingAvailability.status,
      storedAvailability.status,
      profileRecord?.status === "ACTIVE" ? "Available" : "Busy"
    ),
    availabilityHours: resolveText(
      pendingAvailability.hoursPerWeek,
      storedAvailability.hoursPerWeek,
      profileDetails?.availabilityHoursPerWeek
    ),
    availabilitySchedule: resolveText(
      pendingAvailability.workingSchedule,
      storedAvailability.workingSchedule
    ),
    availabilityTimezone: resolveText(
      pendingAvailability.timezone,
      storedAvailability.timezone
    ),
    location: resolveText(
      pendingIdentity.location,
      storedIdentity.location,
      profileRecord?.location
    ),
    identityType: resolveText(
      pendingIdentification.type,
      storedIdentification.type
    ),
    identityNumber: resolveText(
      pendingIdentification.number,
      storedIdentification.number
    ),
    identityDocumentUrl: resolveText(
      pendingIdentification.documentUrl,
      storedIdentification.documentUrl
    ),
  };
};

const buildPmProfilePayload = (formState) => {
  const skills = fromCsv(formState.skillsInput);
  const yearsOfExperience = toPositiveNumber(formState.yearsExperience);
  const summary = resolveText(formState.expertiseSummary);

  return {
    fullName: resolveText(formState.fullName),
    contactDetails: {
      email: resolveText(formState.contactEmail),
      phone: resolveText(formState.contactPhone),
    },
    skills,
    expertise: summary,
    yearsOfExperience,
    experience: {
      years: yearsOfExperience,
    },
    availability: {
      status: resolveText(formState.availabilityStatus),
      hoursPerWeek: resolveText(formState.availabilityHours),
      workingSchedule: resolveText(formState.availabilitySchedule),
      timezone: resolveText(formState.availabilityTimezone),
    },
    identification: {
      type: resolveText(formState.identityType),
      number: resolveText(formState.identityNumber),
      documentUrl: resolveText(formState.identityDocumentUrl),
    },
    identity: {
      professionalTitle: "Project Manager",
      professionalSummary: summary,
      location: resolveText(formState.location),
    },
    workExperience:
      yearsOfExperience > 0
        ? [
            {
              role: "Project Manager",
              company: "Catalance",
              period: `${yearsOfExperience}+ years`,
              description: summary || "Operational project management experience.",
            },
          ]
        : [],
    profileMeta: {
      flow: "PM_ONBOARDING_V1",
      submittedAt: new Date().toISOString(),
    },
  };
};

const buildPmChecklist = (formState) => [
  { key: "fullName", label: "Your name", complete: Boolean(resolveText(formState.fullName)) },
  {
    key: "contact",
    label: "Email and phone",
    complete: Boolean(resolveText(formState.contactEmail) && resolveText(formState.contactPhone)),
  },
  {
    key: "skills",
    label: "Skills and summary",
    complete: fromCsv(formState.skillsInput).length > 0 && Boolean(resolveText(formState.expertiseSummary)),
  },
  {
    key: "experience",
    label: "Years of experience",
    complete: toPositiveNumber(formState.yearsExperience) > 0,
  },
  {
    key: "availability",
    label: "When you work",
    complete: Boolean(resolveText(formState.availabilityStatus) && resolveText(formState.availabilityHours)),
  },
  {
    key: "identification",
    label: "ID details",
    complete: Boolean(resolveText(formState.identityType) && resolveText(formState.identityNumber)),
  },
];

// A portfolio link may be saved without "https://".
const toPortfolioHref = (url) => {
  const link = resolveText(url);
  if (!link) return "";
  return safeHttpUrl(/^https?:\/\//i.test(link) ? link : `https://${link}`);
};

const FIELD_LABEL_CLASS = "mb-1.5 block text-sm font-semibold text-foreground";
const FIELD_INPUT_CLASS = "h-11 rounded-xl border-border bg-background text-foreground";

const Field = ({ id, label, hint, children }) => (
  <div>
    <label htmlFor={id} className={FIELD_LABEL_CLASS}>
      {label}
    </label>
    {children}
    {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
  </div>
);

const SectionCard = ({ icon: Icon, title, description, children, className }) => (
  <Card className={cn("space-y-4 rounded-2xl border-border bg-card p-5 shadow-xs sm:p-6", className)}>
    <div className="border-b border-border pb-3">
      <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
        {Icon ? <Icon className="size-5 text-primary" aria-hidden="true" /> : null}
        {title}
      </h2>
      {description ? <p className="mt-0.5 text-sm text-muted-foreground">{description}</p> : null}
    </div>
    {children}
  </Card>
);

const EmptyNote = ({ text, actionLabel, onAction }) => (
  <div className="rounded-xl border border-dashed border-border p-6 text-center">
    <p className="text-sm font-semibold text-foreground">{text}</p>
    {actionLabel && onAction ? (
      <Button type="button" variant="outline" className="mt-3 h-10 rounded-lg text-sm font-semibold" onClick={onAction}>
        {actionLabel}
      </Button>
    ) : null}
  </div>
);

// A work sample tile. Shows the saved picture only; no stock photos.
const WorkSample = ({ item, onOpen, large = false }) => {
  const image = safeHttpUrl(item.image);
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-background">
      <div className={cn("relative flex items-center justify-center bg-muted", large ? "h-44" : "h-32")}>
        {image ? (
          <img src={image} alt="" loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <FolderKanban className="size-8 text-muted-foreground" aria-hidden="true" />
        )}
      </div>
      <div className="space-y-2 p-4">
        <h3 className="line-clamp-1 text-sm font-bold text-foreground">{item.title}</h3>
        {large && item.summary ? (
          <p className="line-clamp-2 text-sm text-muted-foreground">{item.summary}</p>
        ) : null}
        <Button
          type="button"
          variant="outline"
          className="h-10 w-full rounded-lg text-sm font-semibold"
          onClick={() => onOpen(item.link)}
          aria-label={`Open ${item.title} (opens in a new tab)`}
        >
          Open
          <ExternalLink className="size-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
};

const WORK_LINK_CLASS =
  "break-words font-semibold text-foreground underline-offset-4 hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

// An expert's work on the projects you can see (all of them for an admin): status, who each project is
// waiting on, late tasks, how fast they reply and how many active projects they have.
const ExpertWorkSection = ({ expertId }) => {
  const { authFetch } = useAuth();
  const { data, loading, error, refresh } = useAsyncResource(
    () => pmPeopleApi.getExpertWork(authFetch, expertId),
    [authFetch, expertId]
  );
  const projects = resolveList(data?.projects);
  const lateTasks = resolveList(data?.lateTasks);
  const load = expertLoadInfo(data?.load);

  return (
    <SectionCard
      icon={Briefcase}
      title="Work on Catalance"
      description="Their projects you can see, late tasks, how fast they reply and how busy they are."
    >
      {loading && !data ? (
        <div className="grid gap-3 sm:grid-cols-3" aria-hidden="true">
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="h-20 animate-pulse rounded-xl bg-muted/50" />
          ))}
        </div>
      ) : !data ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-5 text-center dark:border-rose-500/30 dark:bg-rose-500/10">
          <p className="text-sm font-semibold text-rose-700 dark:text-rose-300">Could not load their work.</p>
          {error?.message ? <p className="mt-1 text-xs text-muted-foreground">{error.message}</p> : null}
          <Button
            type="button"
            variant="outline"
            className="mt-3 h-10 rounded-lg text-sm font-semibold"
            onClick={() => refresh().catch(() => null)}
          >
            Try again
          </Button>
        </div>
      ) : (
        <div className="space-y-5">
          <dl className="grid gap-3 sm:grid-cols-3">
            <div
              className={cn(
                "rounded-xl border p-3",
                load?.warning ? TONE_PILL_CLASS[load.tone] : "border-border bg-muted/30 text-foreground"
              )}
            >
              <dt className="text-xs font-medium opacity-80">Load</dt>
              <dd className="mt-0.5 flex items-start gap-1.5 text-sm font-bold">
                {load?.warning ? <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> : null}
                {load ? load.text : "Not known"}
              </dd>
              {load?.help ? <dd className="mt-1 text-xs opacity-90">{load.help}</dd> : null}
            </div>
            <div className="rounded-xl border border-border bg-muted/30 p-3">
              <dt className="text-xs font-medium text-muted-foreground">Replies</dt>
              <dd className="mt-0.5 text-sm font-bold text-foreground">{replyTimeText(data.avgReplyHours)}</dd>
            </div>
            <div
              className={cn(
                "rounded-xl border p-3",
                lateTasks.length ? TONE_PILL_CLASS.amber : "border-border bg-muted/30 text-foreground"
              )}
            >
              <dt className="text-xs font-medium opacity-80">Late tasks</dt>
              <dd className="mt-0.5 text-sm font-bold">
                {lateTasks.length ? `${lateTasks.length} late` : "None late"}
              </dd>
            </div>
          </dl>

          <div>
            <h3 className="mb-2 text-sm font-bold text-foreground">Projects</h3>
            {projects.length ? (
              <ul className="space-y-3">
                {projects.map((row) => {
                  const status = projectHealthInfo(row);
                  const waiting = waitingOnText(row.health);
                  const progress = row.health?.progressPercent;
                  return (
                    <li key={row.id} className="min-w-0 rounded-xl border border-border bg-background p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <Link to={projectPagePath(row.id)} className={WORK_LINK_CLASS}>
                          {row.title || "Project"}
                        </Link>
                        <span
                          className={cn(
                            "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                            TONE_PILL_CLASS[status.tone] || TONE_PILL_CLASS.grey
                          )}
                        >
                          <span
                            className={cn("size-2 rounded-full", STATUS_DOT_CLASS[status.tone] || STATUS_DOT_CLASS.grey)}
                            aria-hidden="true"
                          />
                          {status.label}
                        </span>
                      </div>
                      {row.health?.reason ? (
                        <p className="mt-1 break-words text-sm text-muted-foreground">{row.health.reason}</p>
                      ) : null}
                      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                        {waiting ? <span className="font-medium text-foreground">{waiting}</span> : null}
                        {Number.isFinite(progress) ? <span>{Math.round(progress)}% done</span> : null}
                        {row.client ? (
                          <span>
                            Client:{" "}
                            <Link to={clientPagePath(row.client.id)} className={WORK_LINK_CLASS}>
                              {row.client.name}
                            </Link>
                          </span>
                        ) : null}
                      </p>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyNote text="You do not run any projects with this expert yet. Their projects show here once you do." />
            )}
          </div>

          <div>
            <h3 className="mb-2 text-sm font-bold text-foreground">Late tasks</h3>
            {lateTasks.length ? (
              <ul className="space-y-2">
                {lateTasks.map((task, index) => (
                  <li
                    key={`${task.projectId}-${task.title}-${index}`}
                    className="min-w-0 rounded-xl border border-border bg-background px-4 py-3"
                  >
                    <p className="break-words text-sm font-semibold text-foreground">{task.title}</p>
                    <p className="mt-0.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <Link to={projectPagePath(task.projectId)} className={WORK_LINK_CLASS}>
                        {task.projectTitle}
                      </Link>
                      <span className="font-medium text-amber-800 dark:text-amber-300">{lateTaskText(task.dueDate)}</span>
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyNote text="No late tasks on these projects right now." />
            )}
          </div>
        </div>
      )}
    </SectionCard>
  );
};

const ProfessionalProfilePage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { authFetch, user: currentUser } = useAuth();
  const [activeTab, setActiveTab] = useState("about");
  const [, setEditMode] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  const [pmForm, setPmForm] = useState(() => createPmFormState({ source: {}, currentUser }));

  const profileResource = useAsyncResource(
    () => {
      if (id) return pmApi.getFreelancerDetails(authFetch, id);
      return pmApi.getProfile(authFetch); // Own profile
    },
    [authFetch, id]
  );
  const freelancer = profileResource.data;
  const loading = profileResource.loading;

  const isFreelancerProfile = Boolean(id);
  const pendingRequest = !isFreelancerProfile ? freelancer?.pendingRequest || null : null;

  useEffect(() => {
    if (isFreelancerProfile || !freelancer) return;
    const nextState = createPmFormState({ source: freelancer, currentUser });
    setPmForm(nextState);
    setEditMode(true);
  }, [isFreelancerProfile, freelancer, currentUser, pendingRequest]);

  const profile = useMemo(() => {
    const source = freelancer || {};
    if (isFreelancerProfile) {
      const skills = resolveList(source.skills)
        .map(resolveSkillLabel)
        .filter(Boolean);
      const title = resolveText(source.title);
      return {
        id: source.id,
        name: resolveText(source.name) || "Expert",
        title: !title || title.toLowerCase() === "freelancer" ? "Expert" : title,
        location: resolveText(source.location),
        avatar: resolveText(source.avatar),
        rating: Number(source.rating || 0),
        // Real flag from the server (account or profile verified); never assumed.
        isVerified: source.isVerified === true,
        bio: resolveText(source.bio),
        skills,
        languages: resolveLanguages(source.languages),
        experience: resolveList(source.experience),
        portfolio: normalizePortfolioRows(source.portfolio),
        testimonials: resolveList(source.testimonials),
        hourlyRate: Number(source.hourlyRate || 0),
        availability: resolveText(source.availability) || "Not available",
        timeCommitment: resolveText(source.timeCommitment),
      };
    }

    const profileRecord = source.profile || source;
    const managerDetails = profileRecord?.managerProfile?.profileDetails || {};
    const identity = managerDetails?.identity || {};
    const profileSkills = resolveList(managerDetails?.skills)
      .map(resolveSkillLabel)
      .filter(Boolean);

    return {
      id: profileRecord?.id || currentUser?.id,
      name: resolveText(profileRecord?.fullName, currentUser?.fullName) || "Project manager",
      title: "Project manager",
      location: resolveText(identity?.location, profileRecord?.location),
      avatar: resolveText(profileRecord?.avatar, currentUser?.avatar),
      // PMs have no public rating yet, so none is shown.
      rating: 0,
      isVerified: profileRecord?.isVerified === true,
      bio: resolveText(
        managerDetails?.bio,
        identity?.professionalSummary
      ),
      skills: profileSkills,
      languages: resolveLanguages(identity?.languages),
      experience: resolveList(managerDetails?.workExperience),
      portfolio: normalizePortfolioRows(managerDetails?.portfolioProjects),
      testimonials: [],
      hourlyRate: Number(managerDetails?.hourlyRate || 0),
      availability: profileRecord?.status === "ACTIVE" ? "Available" : "Busy",
      timeCommitment: resolveText(
        managerDetails?.availability?.hoursPerWeek,
        managerDetails?.availabilityHoursPerWeek,
        managerDetails?.availability?.workingSchedule
      ),
    };
  }, [isFreelancerProfile, freelancer, currentUser?.avatar, currentUser?.fullName, currentUser?.id]);

  const portfolioRows = resolveList(profile.portfolio);
  const experienceRows = resolveList(profile.experience);
  const testimonialRows = resolveList(profile.testimonials);
  const pmChecklist = buildPmChecklist(pmForm);
  const completedChecklist = pmChecklist.filter((item) => item.complete).length;
  const completionPercentage = Math.round((completedChecklist / (pmChecklist.length || 1)) * 100);

  const updatePmField = (key, value) => {
    setPmForm((current) => ({ ...current, [key]: value }));
  };

  const focusField = (fieldId) => {
    setActiveTab("about");
    window.setTimeout(() => document.getElementById(fieldId)?.focus(), 50);
  };

  const submitPmProfileRequest = async () => {
    if (isFreelancerProfile || savingProfile) return;

    const checklist = buildPmChecklist(pmForm);
    const incompleteItems = checklist.filter((item) => !item.complete);

    if (incompleteItems.length > 0) {
      setActiveTab("about");
      setEditMode(true);
      toast.error(`Fill in ${incompleteItems.map((item) => item.label.toLowerCase()).join(", ")} first.`);
      return;
    }

    setSavingProfile(true);
    try {
      const payload = buildPmProfilePayload(pmForm);
      await pmApi.submitProfileEdit(authFetch, payload);
      await profileResource.refresh();
      toast.success("Sent to admin. Your changes show once admin approves them.");
    } catch (error) {
      toast.error(error?.message || "Could not send your changes. Please try again.");
    } finally {
      setSavingProfile(false);
    }
  };

  const shellTitle = isFreelancerProfile ? "Expert profile" : "My profile";
  const shellSubtitle = isFreelancerProfile
    ? "An approved expert's profile. Check their work, then invite them to a project."
    : "Your details as a project manager. Admin approves each change before it shows.";

  if (loading) {
    return (
      <PmShell title={shellTitle} subtitle={shellSubtitle}>
        <Card className="h-44 animate-pulse rounded-2xl border-border bg-muted/40" />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <Card className="h-96 animate-pulse rounded-2xl border-border bg-muted/40" />
          <Card className="h-96 animate-pulse rounded-2xl border-border bg-muted/40" />
        </div>
      </PmShell>
    );
  }

  if (!freelancer) {
    return (
      <PmShell title={shellTitle} subtitle={shellSubtitle}>
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border px-4 py-16 text-center">
          <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-700 dark:bg-amber-500/10">
            <AlertCircle className="size-7" aria-hidden="true" />
          </div>
          <p className="text-base font-semibold text-foreground">We could not load this profile.</p>
          <Button
            type="button"
            variant="outline"
            className="mt-4 h-10 rounded-lg text-sm font-semibold"
            onClick={() =>
              isFreelancerProfile ? navigate("/project-manager/marketplace") : profileResource.refresh().catch(() => null)
            }
          >
            {isFreelancerProfile ? "Back to Find experts" : "Try again"}
          </Button>
        </div>
      </PmShell>
    );
  }

  const handlePrimaryAction = () => {
    if (isFreelancerProfile && profile.id) {
      navigate(`/project-manager/create-project?freelancerId=${encodeURIComponent(profile.id)}`);
      return;
    }
    navigate("/project-manager/create-project");
  };

  const handleSecondaryAction = () => {
    if (isFreelancerProfile && profile.id) {
      navigate(`/project-manager/messages?freelancerId=${encodeURIComponent(profile.id)}`);
      return;
    }
    navigate("/project-manager/messages");
  };

  const openPortfolioItem = (url) => {
    const href = toPortfolioHref(url);
    if (!href) {
      toast.info("This work sample has no link.");
      return;
    }
    window.open(href, "_blank", "noopener,noreferrer");
  };

  const isAvailable = /^available/i.test(profile.availability || "");
  const tabs = [
    { id: "about", label: isFreelancerProfile ? "About" : "My details", icon: User },
    { id: "experience", label: "Work history", icon: Briefcase },
    { id: "portfolio", label: "Work samples", icon: FolderKanban },
  ];

  return (
    <PmShell
      title={shellTitle}
      subtitle={shellSubtitle}
      actions={
        isFreelancerProfile ? (
          <Button
            type="button"
            variant="ghost"
            className="h-10 rounded-xl text-sm font-semibold"
            onClick={() => navigate("/project-manager/marketplace")}
          >
            Back to Find experts
          </Button>
        ) : null
      }
    >
      {/* Who this is */}
      <Card className="rounded-2xl border-border bg-card p-5 shadow-xs sm:p-6">
        <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:text-left">
            <div className="relative shrink-0">
              <Avatar className="size-24 rounded-full border-2 border-primary/20 bg-primary/10 shadow-sm">
                <AvatarImage src={profile.avatar} alt="" className="object-cover" />
                <AvatarFallback className="bg-primary text-2xl font-bold text-primary-foreground">
                  {profile.name ? profile.name[0]?.toUpperCase() : "PM"}
                </AvatarFallback>
              </Avatar>
              {profile.isVerified ? (
                <span
                  className="absolute bottom-0 right-0 flex size-8 items-center justify-center rounded-full border-2 border-card bg-emerald-500 text-white shadow-sm"
                  title="Verified by the Catalance team"
                >
                  <CheckCircle2 className="size-4" aria-hidden="true" />
                  <span className="sr-only">Verified by the Catalance team</span>
                </span>
              ) : null}
            </div>

            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                <h2 className="break-words text-2xl font-bold text-foreground">{profile.name}</h2>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-0.5 text-xs font-semibold text-foreground">
                  <span
                    className={cn("size-2 rounded-full", isAvailable ? STATUS_DOT_CLASS.green : STATUS_DOT_CLASS.grey)}
                    aria-hidden="true"
                  />
                  {profile.availability}
                </span>
              </div>
              <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-sm text-muted-foreground sm:justify-start">
                <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
                  <Briefcase className="size-4" aria-hidden="true" />
                  {profile.title}
                </span>
                {profile.location ? (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="size-3.5" aria-hidden="true" />
                    {profile.location}
                  </span>
                ) : null}
              </p>

              {!isFreelancerProfile ? (
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1 sm:justify-start">
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1 text-xs font-semibold text-foreground">
                    <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                    {completedChecklist} of {pmChecklist.length} parts filled in
                  </span>
                  {pendingRequest ? (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                      <span className={cn("size-2 rounded-full", STATUS_DOT_CLASS.amber)} aria-hidden="true" />
                      Waiting for admin approval
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          {isFreelancerProfile ? (
            <div className="flex flex-col gap-2 sm:flex-row md:shrink-0">
              <Button onClick={handlePrimaryAction} className="h-11 rounded-xl px-5 text-sm font-semibold">
                <Plus className="size-4" aria-hidden="true" />
                Create a project with this expert
              </Button>
              <Button onClick={handleSecondaryAction} variant="outline" className="h-11 rounded-xl px-5 text-sm font-semibold">
                <MessageSquare className="size-4" aria-hidden="true" />
                Send a message
              </Button>
            </div>
          ) : null}
        </div>

        <div className="mt-6 border-t border-border pt-4">
          <div className="inline-flex max-w-full flex-wrap gap-1 rounded-xl bg-muted/70 p-1" role="group" aria-label="Profile sections">
            {tabs.map((tab) => {
              const IconComponent = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    "flex h-10 items-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isActive ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <IconComponent className={cn("size-4", isActive ? "text-primary" : "")} aria-hidden="true" />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </Card>

      {isFreelancerProfile && profile.id ? <ExpertWorkSection expertId={profile.id} /> : null}

      <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          {activeTab === "about" &&
            (isFreelancerProfile ? (
              <>
                <SectionCard icon={User} title="About">
                  <p className="text-base leading-relaxed text-muted-foreground">{profile.bio || "No bio yet."}</p>
                </SectionCard>

                <SectionCard icon={Sparkles} title="Skills">
                  {resolveList(profile.skills).length ? (
                    <ul className="flex flex-wrap gap-2">
                      {resolveList(profile.skills).map((skill) => (
                        <li
                          key={skill}
                          className="rounded-full border border-border bg-muted px-3 py-1 text-sm font-medium text-foreground"
                        >
                          {skill}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <EmptyNote
                      text="No skills listed yet."
                      actionLabel="Ask them in Messages"
                      onAction={handleSecondaryAction}
                    />
                  )}
                </SectionCard>

                <SectionCard icon={FolderKanban} title="Work samples">
                  {portfolioRows.length ? (
                    <>
                      <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-3">
                        {portfolioRows.slice(0, 3).map((item, index) => (
                          <WorkSample key={`${item.title}-${index}`} item={item} onOpen={openPortfolioItem} />
                        ))}
                      </div>
                      {portfolioRows.length > 3 ? (
                        <Button
                          type="button"
                          variant="ghost"
                          className="h-10 rounded-lg text-sm font-semibold"
                          onClick={() => setActiveTab("portfolio")}
                        >
                          See all {portfolioRows.length} work samples
                        </Button>
                      ) : null}
                    </>
                  ) : (
                    <EmptyNote
                      text="No work samples added yet."
                      actionLabel="Ask them in Messages"
                      onAction={handleSecondaryAction}
                    />
                  )}
                </SectionCard>
              </>
            ) : (
              <>
                <Card className="rounded-2xl border-primary/20 bg-primary/5 p-5 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-foreground">Fill in your profile</h2>
                      <p className="text-sm text-muted-foreground">
                        {completedChecklist === pmChecklist.length
                          ? "Everything is filled in. Send it to admin when you are ready."
                          : `${pmChecklist.length - completedChecklist} of ${pmChecklist.length} parts still to fill in.`}
                      </p>
                    </div>
                    <span className="text-sm font-bold text-foreground">{completionPercentage}%</span>
                  </div>
                  <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-primary/15" aria-hidden="true">
                    <div
                      className="h-2.5 rounded-full bg-primary transition-all duration-500 ease-out"
                      style={{ width: `${completionPercentage}%` }}
                    />
                  </div>
                  <ul className="mt-4 grid gap-2 sm:grid-cols-2 md:grid-cols-3">
                    {pmChecklist.map((item) => (
                      <li
                        key={item.key}
                        className={cn(
                          "flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium",
                          item.complete
                            ? "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
                            : "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
                        )}
                      >
                        {item.complete ? (
                          <Check className="size-4 shrink-0 text-emerald-600" aria-hidden="true" />
                        ) : (
                          <Clock className="size-4 shrink-0 text-amber-600" aria-hidden="true" />
                        )}
                        <span className="truncate">{item.label}</span>
                        <span className="sr-only">{item.complete ? "(done)" : "(to do)"}</span>
                      </li>
                    ))}
                  </ul>
                  {pendingRequest ? (
                    <p className="mt-4 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
                      <Clock className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden="true" />
                      Your last changes are waiting for admin approval. You can still change them and send again.
                    </p>
                  ) : null}
                </Card>

                <SectionCard icon={User} title="About you">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field id="pm-profile-name" label="Your name">
                      <Input
                        id="pm-profile-name"
                        value={pmForm.fullName}
                        onChange={(event) => updatePmField("fullName", event.target.value)}
                        className={FIELD_INPUT_CLASS}
                      />
                    </Field>
                    <Field id="pm-profile-location" label="Location">
                      <Input
                        id="pm-profile-location"
                        value={pmForm.location}
                        onChange={(event) => updatePmField("location", event.target.value)}
                        className={FIELD_INPUT_CLASS}
                        placeholder="City, country"
                      />
                    </Field>
                    <Field id="pm-profile-email" label="Email">
                      <Input
                        id="pm-profile-email"
                        value={pmForm.contactEmail}
                        onChange={(event) => updatePmField("contactEmail", event.target.value)}
                        className={FIELD_INPUT_CLASS}
                        type="email"
                      />
                    </Field>
                    <Field id="pm-profile-phone" label="Phone">
                      <Input
                        id="pm-profile-phone"
                        value={pmForm.contactPhone}
                        onChange={(event) => updatePmField("contactPhone", event.target.value)}
                        className={FIELD_INPUT_CLASS}
                        inputMode="tel"
                      />
                    </Field>
                  </div>
                </SectionCard>

                <SectionCard icon={Sparkles} title="Skills and summary">
                  <div className="space-y-4">
                    <Field id="pm-profile-skills" label="Skills" hint="Put a comma between skills.">
                      <Input
                        id="pm-profile-skills"
                        value={pmForm.skillsInput}
                        onChange={(event) => updatePmField("skillsInput", event.target.value)}
                        className={FIELD_INPUT_CLASS}
                        placeholder="Planning, client calls, risk control"
                      />
                    </Field>
                    <Field id="pm-profile-summary" label="Summary">
                      <Textarea
                        id="pm-profile-summary"
                        value={pmForm.expertiseSummary}
                        onChange={(event) => updatePmField("expertiseSummary", event.target.value)}
                        className="min-h-28 rounded-xl border-border bg-background leading-relaxed text-foreground"
                        placeholder="What you are good at and the kinds of projects you run."
                      />
                    </Field>
                  </div>
                </SectionCard>

                <SectionCard icon={Clock} title="Experience and when you work">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field id="pm-profile-years" label="Years of experience">
                      <Input
                        id="pm-profile-years"
                        value={pmForm.yearsExperience}
                        onChange={(event) => updatePmField("yearsExperience", event.target.value)}
                        className={FIELD_INPUT_CLASS}
                        type="number"
                        min="0"
                        inputMode="numeric"
                      />
                    </Field>
                    <Field id="pm-profile-status" label="Are you taking projects?">
                      <Input
                        id="pm-profile-status"
                        value={pmForm.availabilityStatus}
                        onChange={(event) => updatePmField("availabilityStatus", event.target.value)}
                        className={FIELD_INPUT_CLASS}
                        placeholder="Available, Busy or Limited"
                      />
                    </Field>
                    <Field id="pm-profile-hours" label="Hours a week">
                      <Input
                        id="pm-profile-hours"
                        value={pmForm.availabilityHours}
                        onChange={(event) => updatePmField("availabilityHours", event.target.value)}
                        className={FIELD_INPUT_CLASS}
                        placeholder="30 to 40"
                      />
                    </Field>
                    <Field id="pm-profile-timezone" label="Time zone">
                      <Input
                        id="pm-profile-timezone"
                        value={pmForm.availabilityTimezone}
                        onChange={(event) => updatePmField("availabilityTimezone", event.target.value)}
                        className={FIELD_INPUT_CLASS}
                        placeholder="Asia/Kolkata"
                      />
                    </Field>
                  </div>
                  <Field id="pm-profile-schedule" label="Working days and hours">
                    <Textarea
                      id="pm-profile-schedule"
                      value={pmForm.availabilitySchedule}
                      onChange={(event) => updatePmField("availabilitySchedule", event.target.value)}
                      className="min-h-20 rounded-xl border-border bg-background text-foreground"
                      placeholder="Mon to Sat, 10:00 AM to 7:00 PM"
                    />
                  </Field>
                </SectionCard>

                <SectionCard
                  icon={IdCard}
                  title="ID details"
                  description="Only admin sees these. They are used to check who you are."
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field id="pm-profile-id-type" label="ID type">
                      <Input
                        id="pm-profile-id-type"
                        value={pmForm.identityType}
                        onChange={(event) => updatePmField("identityType", event.target.value)}
                        className={FIELD_INPUT_CLASS}
                        placeholder="Aadhaar, passport or PAN"
                      />
                    </Field>
                    <Field id="pm-profile-id-number" label="ID number">
                      <Input
                        id="pm-profile-id-number"
                        value={pmForm.identityNumber}
                        onChange={(event) => updatePmField("identityNumber", event.target.value)}
                        className={FIELD_INPUT_CLASS}
                        placeholder="The full number, or with some digits hidden"
                      />
                    </Field>
                  </div>
                  <Field id="pm-profile-id-link" label="Link to the ID document (optional)">
                    <Input
                      id="pm-profile-id-link"
                      value={pmForm.identityDocumentUrl}
                      onChange={(event) => updatePmField("identityDocumentUrl", event.target.value)}
                      className={FIELD_INPUT_CLASS}
                      inputMode="url"
                      placeholder="https://..."
                    />
                  </Field>
                </SectionCard>

                <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-end">
                  <p className="text-sm text-muted-foreground sm:mr-auto">Admin checks your changes before they show.</p>
                  <Button
                    type="button"
                    onClick={submitPmProfileRequest}
                    disabled={savingProfile}
                    className="h-11 rounded-xl px-6 text-sm font-semibold"
                  >
                    {savingProfile ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="size-4" aria-hidden="true" />
                    )}
                    Send to admin for approval
                  </Button>
                </div>
              </>
            ))}

          {activeTab === "experience" && (
            <SectionCard icon={Briefcase} title="Work history">
              {experienceRows.length > 0 ? (
                <ol className="space-y-4">
                  {experienceRows.map((exp, i) => (
                    <li key={i} className="rounded-xl border border-border bg-background p-4 sm:p-5">
                      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-base font-bold text-foreground">{exp.role || exp.title || "Role"}</h3>
                        {exp.period ? (
                          <span className="rounded-lg border border-border bg-muted px-2.5 py-0.5 text-xs font-semibold text-foreground">
                            {exp.period}
                          </span>
                        ) : null}
                      </div>
                      {exp.company ? <p className="mb-2 text-sm font-semibold text-primary">{exp.company}</p> : null}
                      {exp.description ? (
                        <p className="text-sm leading-relaxed text-muted-foreground">{exp.description}</p>
                      ) : null}
                    </li>
                  ))}
                </ol>
              ) : isFreelancerProfile ? (
                <EmptyNote
                  text="No work history added yet."
                  actionLabel="Ask them in Messages"
                  onAction={handleSecondaryAction}
                />
              ) : (
                <EmptyNote
                  text="No work history yet. It fills in from your years of experience."
                  actionLabel="Add your years of experience"
                  onAction={() => focusField("pm-profile-years")}
                />
              )}
            </SectionCard>
          )}

          {activeTab === "portfolio" && (
            <SectionCard icon={FolderKanban} title="Work samples">
              {portfolioRows.length ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  {portfolioRows.map((item, index) => (
                    <WorkSample key={`${item.title}-${index}`} item={item} onOpen={openPortfolioItem} large />
                  ))}
                </div>
              ) : (
                <EmptyNote
                  text="No work samples added yet."
                  actionLabel={isFreelancerProfile ? "Ask them in Messages" : "Back to my details"}
                  onAction={isFreelancerProfile ? handleSecondaryAction : () => setActiveTab("about")}
                />
              )}
            </SectionCard>
          )}
        </div>

        {/* Side panel */}
        <div className="min-w-0 space-y-6">
          <Card className="rounded-2xl border-border bg-card p-5 shadow-xs">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-foreground">Rate</h2>
              {profile.rating > 0 ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                  <Star className="size-3.5 fill-amber-500 text-amber-500" aria-hidden="true" />
                  {profile.rating.toFixed(1)} rating
                </span>
              ) : isFreelancerProfile ? (
                <span className="text-xs font-semibold text-muted-foreground">No ratings yet</span>
              ) : null}
            </div>
            <p className="text-3xl font-bold text-foreground">
              {profile.hourlyRate > 0 ? `₹${profile.hourlyRate.toLocaleString("en-IN")}` : "Not added"}
              {profile.hourlyRate > 0 ? <span className="text-sm font-medium text-muted-foreground"> an hour</span> : null}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {profile.hourlyRate > 0 ? "From the profile." : "No hourly rate added yet."}
            </p>

            <dl className="mt-4 space-y-3 border-t border-border pt-4 text-sm">
              <div className="flex items-start justify-between gap-3">
                <dt className="flex items-center gap-1.5 text-muted-foreground">
                  <Clock className="size-4 text-primary" aria-hidden="true" /> Time for projects
                </dt>
                <dd className="text-right font-semibold text-foreground">{profile.timeCommitment || "Not added"}</dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="flex items-center gap-1.5 text-muted-foreground">
                  <Globe className="size-4 text-primary" aria-hidden="true" /> Languages
                </dt>
                <dd className="text-right font-semibold text-foreground">
                  {resolveList(profile.languages).length ? resolveList(profile.languages).join(", ") : "Not added"}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="flex items-center gap-1.5 text-muted-foreground">
                  <MapPin className="size-4 text-primary" aria-hidden="true" /> Location
                </dt>
                <dd className="text-right font-semibold text-foreground">{profile.location || "Not added"}</dd>
              </div>
            </dl>
          </Card>

          {isFreelancerProfile ? (
            profile.isVerified ? (
              <div className="flex items-center gap-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 dark:border-emerald-500/30 dark:bg-emerald-500/10">
                <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-white">
                  <ShieldCheck className="size-6" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-emerald-950 dark:text-emerald-100">Verified expert</h2>
                  <p className="mt-0.5 text-xs text-emerald-800 dark:text-emerald-200">
                    The Catalance team checked this expert&apos;s ID or profile.
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-4 rounded-2xl border border-border bg-muted/40 p-5">
                <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                  <ShieldCheck className="size-6" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-foreground">Not verified yet</h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">The Catalance team has not checked this expert yet.</p>
                </div>
              </div>
            )
          ) : (
            <Card className="rounded-2xl border-border bg-card p-5 shadow-xs">
              <h2 className="text-sm font-bold text-foreground">How changes work</h2>
              <p className="mt-1.5 text-sm text-muted-foreground">
                You can change your profile at any time. Admin approves each change before it shows.
              </p>
              <p className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1 text-xs font-semibold text-foreground">
                <span
                  className={cn("size-2 rounded-full", pendingRequest ? STATUS_DOT_CLASS.amber : STATUS_DOT_CLASS.green)}
                  aria-hidden="true"
                />
                {pendingRequest ? "Waiting for admin approval" : "Nothing waiting for approval"}
              </p>
            </Card>
          )}

          <Card className="rounded-2xl border-border bg-card p-5 shadow-xs">
            <h2 className="mb-3 text-sm font-bold text-foreground">Reviews from project managers</h2>
            {testimonialRows.length > 0 ? (
              <ul className="space-y-4">
                {testimonialRows.map((t, i) => (
                  <li key={i} className="border-b border-border pb-4 last:border-0 last:pb-0">
                    <p className="mb-3 rounded-xl border border-border bg-muted/40 p-3 text-sm leading-relaxed text-foreground">
                      &quot;{t.text}&quot;
                    </p>
                    <div className="flex items-center gap-3">
                      <Avatar className="size-8 rounded-lg border border-border">
                        <AvatarImage src={t.avatar} alt="" />
                        <AvatarFallback className="bg-muted text-xs font-bold text-foreground">
                          {t.name ? t.name[0] : "U"}
                        </AvatarFallback>
                      </Avatar>
                      <div>
                        <p className="text-sm font-semibold text-foreground">{t.name}</p>
                        {t.role ? <p className="text-xs text-muted-foreground">{t.role}</p> : null}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                {isFreelancerProfile ? "No reviews yet." : "Project managers have no public reviews yet."}
              </p>
            )}
          </Card>
        </div>
      </div>
    </PmShell>
  );
};

export default ProfessionalProfilePage;
