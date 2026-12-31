// Kept for older callers; StatusBadge now uses PM_STATUS_TONE_CLASSES below.
export const PM_PROJECT_STATUS_META = {
  Proposal: "bg-slate-100 text-slate-700 border-slate-300",
  Started: "bg-orange-100 text-[#D9692A] border-orange-300",
  "In Progress": "bg-[#D9692A]/10 text-[#D9692A] border-[#D9692A]/20",
  Completed: "bg-emerald-100 text-emerald-700 border-emerald-300",
  "Issue Raised": "bg-rose-100 text-rose-700 border-rose-300",
};

// Status badge colours by tone (lib/pm-plain.js projectStatusInfo gives the tone):
// green finished, blue in progress, amber waiting or paused, red an issue, grey cancelled or draft.
export const PM_STATUS_TONE_CLASSES = {
  green: {
    badge: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300",
    dot: "bg-emerald-500",
  },
  blue: {
    badge: "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300",
    dot: "bg-sky-500",
  },
  amber: {
    badge: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300",
    dot: "bg-amber-500",
  },
  red: {
    badge: "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300",
    dot: "bg-rose-500",
  },
  grey: {
    badge: "border-border bg-muted text-muted-foreground",
    dot: "bg-slate-400",
  },
};

export const REPORT_CATEGORIES = [
  "Freelancer misconduct",
  "Client disputes",
  "Project delays",
  "Communication problems",
];

export const REPORT_SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

export const MEETING_PARTICIPANT_SCOPES = ["CLIENT", "FREELANCER", "BOTH"];
export const MEETING_PLATFORMS = ["ZOOM", "GOOGLE_MEET", "INTERNAL"];
export const CALENDAR_VIEWS = ["day", "week", "month"];

export const PROJECT_SETUP_STEPS = [
  "Project Details",
  "Milestones & Budget",
  "Team Alignment",
  "Review & Publish",
];

export const PROFILE_LOCKED_WHEN_PENDING = [
  "fullName",
  "phone",
  "skills",
  "experienceYears",
  "availability",
  "workloadPreference",
];

