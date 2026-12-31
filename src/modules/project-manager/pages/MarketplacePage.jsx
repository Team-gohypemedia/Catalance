import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams, useNavigate, Link } from "react-router-dom";
import { toast } from "sonner";
import Search from "lucide-react/dist/esm/icons/search";
import SlidersHorizontal from "lucide-react/dist/esm/icons/sliders-horizontal";
import Star from "lucide-react/dist/esm/icons/star";
import MapPin from "lucide-react/dist/esm/icons/map-pin";
import ChevronRight from "lucide-react/dist/esm/icons/chevron-right";
import BadgeCheck from "lucide-react/dist/esm/icons/badge-check";
import Award from "lucide-react/dist/esm/icons/award";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import UserPlus from "lucide-react/dist/esm/icons/user-plus";
import AlertTriangle from "lucide-react/dist/esm/icons/alert-triangle";
import { useAuth } from "@/shared/context/AuthContext";
import { PmShell } from "@/modules/project-manager/components/PmShell";
import { pmApi } from "@/modules/project-manager/services/pm-api";
import {
  TONE_PILL_CLASS,
  expertLoadInfo,
  expertPagePath,
  pmPeopleApi,
} from "@/modules/project-manager/services/pm-people-api";
import { useAsyncResource } from "@/modules/project-manager/hooks/use-async-resource";
import { STATUS_DOT_CLASS } from "@/modules/project-manager/lib/pm-files-display";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import FreelancerProfileDialog from "@/components/features/client/dashboard/FreelancerProfileDialog";
import { cn } from "@/shared/lib/utils";

const SEARCH_DEBOUNCE_MS = 300;
const ALL_TAB = "All";
const PAGE_SIZE = 6;
const VERIFIED_MEANING = "Verified: the Catalance team checked this expert's ID or profile.";

// "All" has no keywords, so it shows every expert (see matchesCategory).
const CATEGORY_KEYWORDS = {
  Developers: ["developer", "development", "frontend", "backend", "full stack", "react", "node", "web"],
  Designers: ["designer", "design", "ui", "ux", "figma", "branding"],
  "Content Writers": ["content", "writer", "copywriter", "blog", "seo content"],
  Marketing: ["marketing", "growth", "ads", "performance", "social", "campaign"],
  "Video Editors": ["video", "editor", "editing", "motion", "after effects", "premiere"],
};

const TAB_LABELS = {
  [ALL_TAB]: "All",
  Developers: "Developers",
  Designers: "Designers",
  "Content Writers": "Writers",
  Marketing: "Marketing",
  "Video Editors": "Video editors",
};

const matchesCategory = (freelancer, category) => {
  const keywords = CATEGORY_KEYWORDS[category] || [];
  if (keywords.length === 0) return true;

  const skills = Array.isArray(freelancer?.skills) ? freelancer.skills.join(" ") : "";
  const haystack = `${freelancer?.title || ""} ${freelancer?.bio || ""} ${skills}`.toLowerCase();
  return keywords.some((keyword) => haystack.includes(keyword));
};

const isAvailable = (freelancer) =>
  String(freelancer?.availability || "").toLowerCase().startsWith("available");

// The API says "Freelancer" when an expert has no job title; show our word instead.
const expertTitle = (title) => {
  const text = String(title || "").trim();
  return !text || text.toLowerCase() === "freelancer" ? "Expert" : text;
};

// "Available - Within 1 week" from the API reads better as "Available: within 1 week".
const availabilityText = (value) => {
  const text = String(value || "").trim();
  if (!text) return "";
  const [head, ...rest] = text.split(" - ");
  return rest.length ? `${head}: ${rest.join(" - ").toLowerCase()}` : head;
};

const FILTER_SELECT_CLASS =
  "h-10 w-full cursor-pointer rounded-lg border border-border bg-background px-3 text-sm font-medium text-foreground outline-none transition-all focus:ring-2 focus:ring-primary/20";
const FILTER_LABEL_CLASS = "mb-1 block text-xs font-semibold text-muted-foreground";

const MarketplacePage = () => {
  const { authFetch } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [activeTab, setActiveTab] = useState(ALL_TAB);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [availabilityFilter, setAvailabilityFilter] = useState("ALL");
  const [ratingFilter, setRatingFilter] = useState("0");
  const [experienceFilter, setExperienceFilter] = useState("0");
  const [sortFilter, setSortFilter] = useState("rating");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [assigningId, setAssigningId] = useState(null);
  const [loadingProfileId, setLoadingProfileId] = useState(null);
  const [profileDialogOpen, setProfileDialogOpen] = useState(false);
  const [viewingFreelancer, setViewingFreelancer] = useState(null);

  const projectId = searchParams.get("projectId");
  const isReassign = searchParams.get("reassign") === "true";

  const tabs = [ALL_TAB, "Developers", "Designers", "Content Writers", "Marketing", "Video Editors"];

  // Search only after the PM stops typing for a moment, not on every key.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const { data, loading, error, refresh } = useAsyncResource(
    () =>
      pmApi.searchFreelancers(authFetch, {
        search: debouncedSearch,
        availability: availabilityFilter === "ALL" ? undefined : availabilityFilter.toLowerCase(),
        rating: Number(ratingFilter || 0) > 0 ? Number(ratingFilter || 0) : undefined,
        projectExperience:
          Number(experienceFilter || 0) > 0 ? Number(experienceFilter || 0) : undefined,
        sort: sortFilter,
      }),
    [authFetch, availabilityFilter, debouncedSearch, experienceFilter, ratingFilter, sortFilter]
  );

  // The banner names the project from your own project list.
  const projectsResource = useAsyncResource(
    () => (projectId ? pmApi.getProjects(authFetch) : Promise.resolve([])),
    [authFetch, projectId]
  );
  const projectTitle = useMemo(() => {
    if (!projectId) return "";
    const rows = Array.isArray(projectsResource.data) ? projectsResource.data : [];
    const match = rows.find((project) => String(project?.id || "") === String(projectId));
    return String(match?.title || "").trim();
  }, [projectId, projectsResource.data]);

  const freelancerList = useMemo(() => data?.freelancers || [], [data?.freelancers]);
  const filteredFreelancerList = useMemo(
    () => freelancerList.filter((item) => matchesCategory(item, activeTab)),
    [activeTab, freelancerList]
  );
  const visibleFreelancers = useMemo(
    () => filteredFreelancerList.slice(0, visibleCount),
    [filteredFreelancerList, visibleCount]
  );
  const pipeline = data?.pipeline || { activeInvites: 0, unreadChats: 0, activeInterviews: 0 };

  // Each shown expert's active projects against their limit. Only a warning: the cards and the
  // invite work without it, so a failed request shows no badge.
  const [expertLoads, setExpertLoads] = useState({});
  const visibleIdsKey = visibleFreelancers.map((item) => item?.id).filter(Boolean).join(",");
  useEffect(() => {
    if (!visibleIdsKey) return undefined;
    let cancelled = false;
    pmPeopleApi
      .getExpertLoads(authFetch, visibleIdsKey.split(","))
      .then((loads) => {
        if (!cancelled) setExpertLoads((current) => ({ ...current, ...loads }));
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [authFetch, visibleIdsKey]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [activeTab, availabilityFilter, debouncedSearch, experienceFilter, ratingFilter, sortFilter]);

  const verifiedCount = useMemo(
    () => filteredFreelancerList.filter((item) => item?.isVerified === true).length,
    [filteredFreelancerList]
  );
  const resultCountText = `${filteredFreelancerList.length} ${
    filteredFreelancerList.length === 1 ? "expert" : "experts"
  } found${verifiedCount > 0 ? `, ${verifiedCount} verified` : ""}`;

  const availableCount = useMemo(
    () => filteredFreelancerList.filter(isAvailable).length,
    [filteredFreelancerList]
  );
  const topSkills = useMemo(() => {
    const counts = new Map();

    filteredFreelancerList.forEach((item) => {
      const skills = Array.isArray(item?.skills) ? item.skills : [];
      skills.forEach((skill) => {
        const key = String(skill || "").trim();
        if (!key) return;
        counts.set(key, (counts.get(key) || 0) + 1);
      });
    });

    return Array.from(counts.entries())
      .sort((left, right) => right[1] - left[1])
      .slice(0, 5);
  }, [filteredFreelancerList]);

  const hasFilters =
    Boolean(search.trim()) ||
    activeTab !== ALL_TAB ||
    availabilityFilter !== "ALL" ||
    ratingFilter !== "0" ||
    experienceFilter !== "0";

  const resetFilters = () => {
    setAvailabilityFilter("ALL");
    setRatingFilter("0");
    setExperienceFilter("0");
    setSortFilter("rating");
  };

  const resetEverything = () => {
    setSearch("");
    setDebouncedSearch("");
    setActiveTab(ALL_TAB);
    setAvailabilityFilter("ALL");
    setRatingFilter("0");
    setExperienceFilter("0");
  };

  const handleViewFreelancerProfile = useCallback(async (freelancerCard) => {
    if (!freelancerCard?.id) return;

    setLoadingProfileId(freelancerCard.id);
    try {
      const detail = await pmApi.getFreelancerDetails(authFetch, freelancerCard.id);
      const resolvedName = detail?.name || freelancerCard?.name || "Expert";
      const mergedFreelancer = {
        ...freelancerCard,
        ...detail,
        id: detail?.id || freelancerCard.id,
        name: resolvedName,
        fullName: resolvedName,
        reviewCount: Number(detail?.reviewCount ?? freelancerCard?.reviewsCount ?? 0),
        reviewsCount: Number(detail?.reviewCount ?? freelancerCard?.reviewsCount ?? 0),
      };
      setViewingFreelancer(mergedFreelancer);
      setProfileDialogOpen(true);
    } catch (e) {
      toast.error(e.message || "Could not load this expert's profile.");
    } finally {
      setLoadingProfileId(null);
    }
  }, [authFetch]);

  const handlePrimaryAction = async (freelancer) => {
    if (!projectId) {
      navigate(`/project-manager/create-project?freelancerId=${encodeURIComponent(freelancer.id)}`);
      return;
    }
    setAssigningId(freelancer.id);
    try {
      if (isReassign) {
        const result = await pmApi.replaceFreelancer(authFetch, projectId, freelancer.id);
        if (result?.approvalRequired) {
          toast.success("Sent to admin for approval. The expert changes once admin approves.");
        } else {
          toast.success("Expert changed.");
        }
      } else {
        await pmApi.inviteFreelancer(authFetch, freelancer.id, { projectId });
        toast.success(`Invite sent to ${freelancer.name || "the expert"}.`);
      }
      navigate(`/project-manager/projects/${projectId}`);
    } catch (e) {
      toast.error(e.message || "That did not work. Please try again.");
    } finally {
      setAssigningId(null);
    }
  };

  const primaryLabel = projectId
    ? isReassign
      ? "Choose as new expert"
      : "Invite to this project"
    : "Create a project with this expert";
  const bannerName = projectTitle || (projectsResource.loading ? "your project" : "this project");

  return (
    <PmShell title="Find experts" subtitle="Approved experts you can invite to a project.">
      <TooltipProvider delayDuration={150}>
        {projectId ? (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/30 bg-primary/5 p-4">
            <div className="flex min-w-0 items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <UserPlus className="size-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="break-words text-base font-bold text-foreground">
                  {isReassign ? `Choosing a new expert for ${bannerName}` : `Inviting an expert to ${bannerName}`}
                </p>
                <p className="text-sm text-muted-foreground">
                  {isReassign
                    ? "Pick an expert below. If admin needs to approve the change, we send the request for you."
                    : "Pick an expert below and press Invite to this project."}
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              className="h-10 rounded-xl text-sm font-semibold"
              onClick={() => navigate(`/project-manager/projects/${projectId}`)}
            >
              Back to project
            </Button>
          </div>
        ) : null}

        <div className="mb-6 space-y-4">
          {/* Search and filters */}
          <div className="flex flex-col items-stretch gap-3 md:flex-row md:items-center">
            <div className="relative w-full flex-1">
              <Search className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search by skill, field or name"
                aria-label="Search experts"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-11 rounded-xl border-border bg-card pl-11 text-sm text-foreground shadow-xs placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-primary/20"
              />
            </div>
            <Button
              type="button"
              variant="outline"
              aria-expanded={showAdvancedFilters}
              aria-controls="pm-expert-filters"
              onClick={() => setShowAdvancedFilters((current) => !current)}
              className="h-11 rounded-xl border-border bg-card px-5 text-sm font-semibold text-foreground"
            >
              <SlidersHorizontal className="size-4 text-muted-foreground" aria-hidden="true" />
              {showAdvancedFilters ? "Hide filters" : "More filters"}
            </Button>
          </div>

          {/* Categories */}
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Show experts by field">
            {tabs.map((tab) => (
              <button
                key={tab}
                type="button"
                aria-pressed={activeTab === tab}
                onClick={() => setActiveTab(tab)}
                className={cn(
                  "h-10 rounded-full border px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  activeTab === tab
                    ? "border-foreground bg-foreground text-background"
                    : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
              >
                {TAB_LABELS[tab] || tab}
              </button>
            ))}
          </div>

          {showAdvancedFilters ? (
            <Card id="pm-expert-filters" className="rounded-2xl border-border bg-card p-4 shadow-xs sm:p-5">
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <div>
                  <label htmlFor="pm-expert-availability" className={FILTER_LABEL_CLASS}>
                    Can start
                  </label>
                  <select
                    id="pm-expert-availability"
                    value={availabilityFilter}
                    onChange={(event) => setAvailabilityFilter(event.target.value)}
                    className={FILTER_SELECT_CLASS}
                  >
                    <option value="ALL">Anyone</option>
                    <option value="AVAILABLE">Free to start</option>
                    <option value="UNAVAILABLE">Busy now</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="pm-expert-rating" className={FILTER_LABEL_CLASS}>
                    Lowest rating
                  </label>
                  <select
                    id="pm-expert-rating"
                    value={ratingFilter}
                    onChange={(event) => setRatingFilter(event.target.value)}
                    className={FILTER_SELECT_CLASS}
                  >
                    <option value="0">Any rating</option>
                    <option value="3">3 stars and up</option>
                    <option value="4">4 stars and up</option>
                    <option value="4.5">4.5 stars and up</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="pm-expert-experience" className={FILTER_LABEL_CLASS}>
                    Experience
                  </label>
                  <select
                    id="pm-expert-experience"
                    value={experienceFilter}
                    onChange={(event) => setExperienceFilter(event.target.value)}
                    className={FILTER_SELECT_CLASS}
                  >
                    <option value="0">Any experience</option>
                    <option value="1">1 year or more</option>
                    <option value="3">3 years or more</option>
                    <option value="5">5 years or more</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="pm-expert-sort" className={FILTER_LABEL_CLASS}>
                    Order
                  </label>
                  <select
                    id="pm-expert-sort"
                    value={sortFilter}
                    onChange={(event) => setSortFilter(event.target.value)}
                    className={FILTER_SELECT_CLASS}
                  >
                    <option value="rating">Highest rated first</option>
                    <option value="best_match">Best match first</option>
                  </select>
                </div>
              </div>
              <div className="mt-4 flex justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={resetFilters}
                  className="h-10 rounded-lg px-4 text-sm font-semibold text-muted-foreground"
                >
                  Clear filters
                </Button>
              </div>
            </Card>
          ) : null}
        </div>

        <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 space-y-4">
            <p className="px-1 text-sm text-muted-foreground" aria-live="polite">
              {loading ? "Looking for experts..." : error && !data ? "" : resultCountText}
            </p>

            {loading ? (
              <div className="grid gap-4">
                {Array.from({ length: 3 }).map((_, i) => (
                  <Card key={i} className="h-48 animate-pulse rounded-2xl border-border/50 bg-muted/50" />
                ))}
              </div>
            ) : error && !data ? (
              <div className="rounded-2xl border border-rose-200 bg-rose-50/60 p-6 text-center dark:border-rose-500/30 dark:bg-rose-500/10">
                <p className="text-sm font-semibold text-rose-700 dark:text-rose-300">Could not load experts.</p>
                <p className="mt-1 text-xs text-muted-foreground">{error?.message || "Please try again."}</p>
                <Button
                  type="button"
                  variant="outline"
                  className="mt-3 h-10 rounded-lg text-sm font-semibold"
                  onClick={() => refresh().catch(() => null)}
                >
                  Try again
                </Button>
              </div>
            ) : filteredFreelancerList.length > 0 ? (
              <div className="grid gap-4">
                {visibleFreelancers.map((f) => {
                  const skills = Array.isArray(f.skills) ? f.skills : [];
                  const available = isAvailable(f);
                  const availability = availabilityText(f.availability);
                  const years = Number(f.projectExperience || 0);
                  const rate = Number(f.hourlyRate || 0);
                  const rating = Number(f.rating || 0);
                  const load = expertLoadInfo(expertLoads[f.id]);
                  return (
                    <Card key={f.id} className="min-w-0 rounded-2xl border-border/70 bg-card shadow-xs">
                      <div className="p-4 sm:p-5">
                        <div className="flex items-start gap-3 sm:gap-4">
                          <Avatar className="size-14 shrink-0 rounded-xl border border-border shadow-xs">
                            <AvatarImage src={f.avatar} alt="" />
                            <AvatarFallback className="rounded-xl bg-muted text-lg font-bold text-muted-foreground">
                              {String(f?.name || "E")[0]}
                            </AvatarFallback>
                          </Avatar>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <h3 className="min-w-0 break-words text-base font-bold leading-tight text-foreground">
                                {f.name || "Expert"}
                              </h3>
                              {f.isVerified === true ? (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <button
                                      type="button"
                                      aria-label={VERIFIED_MEANING}
                                      className="inline-flex min-h-8 items-center gap-1 rounded-full bg-emerald-50 px-2 text-xs font-semibold text-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-emerald-500/10 dark:text-emerald-300"
                                    >
                                      <BadgeCheck className="size-3.5" aria-hidden="true" />
                                      Verified
                                    </button>
                                  </TooltipTrigger>
                                  <TooltipContent side="top" className="max-w-64">
                                    {VERIFIED_MEANING}
                                  </TooltipContent>
                                </Tooltip>
                              ) : null}
                              {rating >= 4.8 ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                                  <Award className="size-3.5" aria-hidden="true" />
                                  Top rated
                                </span>
                              ) : null}
                              {load && load.active > 0 ? (
                                <Link
                                  to={expertPagePath(f.id)}
                                  title={load.help || "See their projects"}
                                  aria-label={`${load.text}. ${load.help ? `${load.help} ` : ""}See their projects.`}
                                  className={cn(
                                    "inline-flex min-h-8 items-center gap-1 rounded-full border px-2 text-xs font-semibold underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                    TONE_PILL_CLASS[load.tone] || TONE_PILL_CLASS.grey
                                  )}
                                >
                                  {load.warning ? <AlertTriangle className="size-3.5" aria-hidden="true" /> : null}
                                  {load.text}
                                </Link>
                              ) : null}
                            </div>
                            <p className="mt-0.5 break-words text-sm text-muted-foreground">{expertTitle(f.title)}</p>
                            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                              {availability ? (
                                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                                  <span
                                    className={cn(
                                      "size-2 rounded-full",
                                      available ? STATUS_DOT_CLASS.green : STATUS_DOT_CLASS.grey
                                    )}
                                    aria-hidden="true"
                                  />
                                  {availability}
                                </span>
                              ) : null}
                              <span className="inline-flex items-center gap-1">
                                <Star className="size-3.5 fill-amber-400 text-amber-400" aria-hidden="true" />
                                {rating > 0
                                  ? `${rating.toFixed(1)}${f.reviewsCount > 0 ? ` (${f.reviewsCount} ${f.reviewsCount === 1 ? "review" : "reviews"})` : ""}`
                                  : "No ratings yet"}
                              </span>
                              {years > 0 ? <span>{years} {years === 1 ? "year" : "years"} of experience</span> : null}
                              {f.location ? (
                                <span className="inline-flex items-center gap-1">
                                  <MapPin className="size-3.5" aria-hidden="true" />
                                  {f.location}
                                </span>
                              ) : null}
                              <span className="font-semibold text-foreground">
                                {rate > 0 ? `₹${rate.toLocaleString("en-IN")} an hour` : "Rate not set"}
                              </span>
                            </div>
                          </div>
                        </div>

                        <p className="mt-3 line-clamp-2 max-w-3xl text-sm leading-relaxed text-muted-foreground">
                          {f.bio || "No bio yet. Open the profile to see their work."}
                        </p>

                        {skills.length > 0 ? (
                          <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Skills">
                            {skills.slice(0, 6).map((skill) => (
                              <li
                                key={skill}
                                className="rounded-full border border-border/60 bg-muted px-2.5 py-0.5 text-xs font-medium text-foreground"
                              >
                                {skill}
                              </li>
                            ))}
                            {skills.length > 6 ? (
                              <li className="rounded-full bg-muted/60 px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                                {skills.length - 6} more
                              </li>
                            ) : null}
                          </ul>
                        ) : null}

                        <div className="mt-4 flex flex-col gap-2 border-t border-border/60 pt-4 sm:flex-row">
                          <Button
                            className="h-10 flex-1 rounded-xl text-sm font-semibold"
                            disabled={assigningId === f.id}
                            onClick={() => handlePrimaryAction(f)}
                          >
                            {assigningId === f.id ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
                            {primaryLabel}
                          </Button>
                          <Button
                            variant="outline"
                            className="h-10 flex-1 rounded-xl text-sm font-semibold"
                            disabled={loadingProfileId === f.id}
                            onClick={() => handleViewFreelancerProfile(f)}
                            aria-label={`See ${f.name || "this expert"}'s profile`}
                          >
                            {loadingProfileId === f.id ? (
                              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                            ) : (
                              <>
                                See profile
                                <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                              </>
                            )}
                          </Button>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center space-y-4 rounded-2xl border-2 border-dashed border-border bg-card px-4 py-12 text-center">
                <div className="flex size-14 items-center justify-center rounded-2xl bg-muted">
                  <Search className="size-6 text-muted-foreground" aria-hidden="true" />
                </div>
                <p className="max-w-md text-base font-semibold text-foreground">
                  {hasFilters
                    ? "No approved experts match this search. Try other words or fewer filters."
                    : "There are no approved experts yet."}
                </p>
                {hasFilters ? (
                  <Button
                    variant="outline"
                    onClick={resetEverything}
                    className="h-10 rounded-xl px-6 text-sm font-semibold"
                  >
                    Clear search and filters
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    onClick={() => navigate("/project-manager/campus-talent")}
                    className="h-10 rounded-xl px-6 text-sm font-semibold"
                  >
                    See campus talent
                  </Button>
                )}
              </div>
            )}

            {!loading && filteredFreelancerList.length > 0 ? (
              visibleFreelancers.length < filteredFreelancerList.length ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setVisibleCount((current) => current + PAGE_SIZE)}
                  className="h-11 w-full rounded-xl text-sm font-semibold text-muted-foreground hover:text-primary"
                >
                  Show more experts ({filteredFreelancerList.length - visibleFreelancers.length} left)
                </Button>
              ) : (
                <p className="py-2 text-center text-xs text-muted-foreground">
                  You have seen all {filteredFreelancerList.length}{" "}
                  {filteredFreelancerList.length === 1 ? "expert" : "experts"}.
                </p>
              )
            ) : null}
          </div>

          {/* Side panel */}
          <div className="min-w-0 space-y-4">
            <Card className="rounded-2xl border-border bg-card p-5 shadow-xs">
              <h2 className="text-sm font-bold text-foreground">Your hiring right now</h2>
              <ul className="mt-3 space-y-2 text-sm">
                <li className="flex items-center justify-between gap-3 rounded-xl bg-muted/40 px-3 py-2.5">
                  <span className="flex items-center gap-2 text-foreground">
                    <span className={cn("size-2 rounded-full", STATUS_DOT_CLASS.amber)} aria-hidden="true" />
                    Invites waiting for an answer
                  </span>
                  <span className="font-bold text-foreground">{pipeline.activeInvites}</span>
                </li>
                <li className="flex items-center justify-between gap-3 rounded-xl bg-muted/40 px-3 py-2.5">
                  <span className="flex items-center gap-2 text-foreground">
                    <span className={cn("size-2 rounded-full", STATUS_DOT_CLASS.blue)} aria-hidden="true" />
                    Meetings from today on
                  </span>
                  <span className="font-bold text-foreground">{pipeline.activeInterviews}</span>
                </li>
                <li className="flex items-center justify-between gap-3 rounded-xl bg-muted/40 px-3 py-2.5">
                  <span className="flex items-center gap-2 text-foreground">
                    <span className={cn("size-2 rounded-full", STATUS_DOT_CLASS.blue)} aria-hidden="true" />
                    Unread messages
                  </span>
                  <span className="font-bold text-foreground">{pipeline.unreadChats}</span>
                </li>
              </ul>
              <Button
                type="button"
                variant="ghost"
                className="mt-2 h-10 w-full rounded-lg text-sm font-semibold text-muted-foreground"
                onClick={() => navigate("/project-manager/messages")}
              >
                Open messages
              </Button>
            </Card>

            <Card className="rounded-2xl border-border bg-card p-5 shadow-xs">
              <h2 className="text-sm font-bold text-foreground">In these results</h2>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-emerald-200/60 bg-emerald-50/60 p-3 dark:border-emerald-500/20 dark:bg-emerald-500/10">
                  <p className="text-xl font-bold text-emerald-700 dark:text-emerald-300">{availableCount}</p>
                  <p className="text-xs font-medium text-emerald-800/80 dark:text-emerald-300/80">Free to start</p>
                </div>
                <div className="rounded-xl border border-border bg-muted/30 p-3">
                  <p className="text-xl font-bold text-foreground">
                    {Math.max(filteredFreelancerList.length - availableCount, 0)}
                  </p>
                  <p className="text-xs font-medium text-muted-foreground">Busy now</p>
                </div>
              </div>

              <h3 className="mt-5 text-sm font-bold text-foreground">Common skills</h3>
              {topSkills.length > 0 ? (
                <ul className="mt-2 space-y-1.5">
                  {topSkills.map(([skill, count]) => (
                    <li
                      key={skill}
                      className="flex min-h-10 items-center justify-between gap-2 rounded-xl border border-border/60 px-3 text-sm"
                    >
                      <span className="min-w-0 truncate font-medium text-foreground">{skill}</span>
                      <span className="shrink-0 text-xs font-semibold text-muted-foreground">
                        {count} {count === 1 ? "expert" : "experts"}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-xs text-muted-foreground">No skills to show for these results.</p>
              )}
            </Card>
          </div>
        </div>

        <FreelancerProfileDialog
          open={profileDialogOpen}
          onOpenChange={setProfileDialogOpen}
          viewingFreelancer={viewingFreelancer}
        />
      </TooltipProvider>
    </PmShell>
  );
};

export default MarketplacePage;
