import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Bot,
  Building2,
  CreditCard,
  ExternalLink,
  Globe, // round 8 (B4)
  History as HistoryIcon,
  Link2,
  Loader2,
  MessageCircle,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Tags,
  Timer,
  Trash2,
  Undo2,
  Users,
} from "lucide-react";
import AdminLayout from "./AdminLayout";
import { AdminTopBar } from "./AdminTopBar";
import { useAuth } from "@/shared/context/AuthContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

// Backend: backend/src/modules/whatsapp-agent/sales/admin-router.js (settings, leads) and
// payments-router.js (prepayments). Both are admin-only on the server.
const SALES_ADMIN_API = "/whatsapp-agent/sales/admin";
const PAY_ADMIN_API = "/whatsapp-agent/sales/pay/admin";

// Labels = the website's service names (client "choose a service" page).
const PRICE_SERVICES = [
  { value: "website", label: "Website Development" },
  { value: "store", label: "Website Development (online store)" },
  { value: "app", label: "App Development" },
  { value: "seo", label: "SEO Optimization" },
  { value: "social", label: "Social Media Management" },
  { value: "ads", label: "Performance Marketing" },
  { value: "branding", label: "Branding Kit" },
  { value: "automation", label: "WhatsApp Chat Bot" },
  { value: "fix", label: "Website Development (fixes)" },
  { value: "ai_automation", label: "AI Automation" },
  { value: "creative_design", label: "Creative & Design" },
  { value: "software", label: "Software Development" },
  { value: "lead_generation", label: "Lead Generation" },
  { value: "video", label: "Video Services" },
  { value: "cgi_video", label: "CGI Videos" },
  { value: "modeling_3d", label: "3D Modeling" },
  { value: "influencer", label: "Influencer Marketing" },
  { value: "ugc", label: "UGC Marketing" },
  { value: "writing", label: "Writing & Content" },
  { value: "customer_support", label: "Customer Support" },
  { value: "crm_erp", label: "CRM & ERP Solutions" },
  { value: "voice_agent", label: "Voice Agent" },
];
const PRICE_SERVICE_LABEL = Object.fromEntries(PRICE_SERVICES.map((s) => [s.value, s.label]));

// Sales-flow service keys (constants.js SERVICES + EXTRA_SERVICES) and their price-table service.
const SALES_SERVICES = [
  { value: "website", label: "Website Development", priceService: "website" },
  { value: "store", label: "Website Development (online store)", priceService: "store" },
  { value: "app", label: "App Development", priceService: "app" },
  { value: "seo", label: "SEO Optimization", priceService: "seo" },
  { value: "social", label: "Social Media Management", priceService: "social" },
  { value: "ads", label: "Performance Marketing", priceService: "ads" },
  { value: "logo", label: "Branding Kit", priceService: "branding" },
  { value: "fix", label: "Website Development (fixes)", priceService: "fix" },
  { value: "chatbot", label: "WhatsApp Chat Bot", priceService: "automation" },
  { value: "ai_automation", label: "AI Automation", priceService: "ai_automation" },
  { value: "creative_design", label: "Creative & Design", priceService: "creative_design" },
  { value: "software", label: "Software Development", priceService: "software" },
  { value: "lead_generation", label: "Lead Generation", priceService: "lead_generation" },
  { value: "video", label: "Video Services", priceService: "video" },
  { value: "cgi_video", label: "CGI Videos", priceService: "cgi_video" },
  { value: "modeling_3d", label: "3D Modeling", priceService: "modeling_3d" },
  { value: "influencer", label: "Influencer Marketing", priceService: "influencer" },
  { value: "ugc", label: "UGC Marketing", priceService: "ugc" },
  { value: "writing", label: "Writing & Content", priceService: "writing" },
  { value: "customer_support", label: "Customer Support", priceService: "customer_support" },
  { value: "crm_erp", label: "CRM & ERP Solutions", priceService: "crm_erp" },
  { value: "voice_agent", label: "Voice Agent", priceService: "voice_agent" },
];
const SALES_SERVICE_LABEL = Object.fromEntries(SALES_SERVICES.map((s) => [s.value, s.label]));

// Row ids the bot's matching rules know (pricing.js pickRow / smaller scopes).
const BUILT_IN_ROW_IDS = new Set([
  "web_landing", "web_business", "web_redesign", "web_premium", "web_portal", "store_basic", "store_custom",
  "app_one", "app_both", "seo_local", "seo_full", "social_monthly", "ads_mgmt", "brand_logo", "brand_kit",
  "auto_chatbot", "fix_small", "fix_maintenance",
]);

const LEAD_STAGES = [
  "hello", "business", "understand", "inspiration", "options", "name", "proposal",
  "paid", "experts", "sent", "accepted", "hired", "stopped",
];

const PREPAYMENT_STATUSES = [
  "CREATED", "PAID", "APPLIED", "EXPIRED", "CANCELLED", "FAILED", "MISMATCH", "REFUND_PENDING", "REFUNDED",
];
const REFUNDABLE_STATUSES = new Set(["REFUND_PENDING", "PAID"]);
const RECHECK_STATUSES = new Set(["CREATED", "PAID", "REFUND_PENDING", "MISMATCH", "FAILED"]);

const STATUS_BADGE = {
  CREATED: "bg-slate-100 text-slate-700 border-0 dark:bg-slate-900/40 dark:text-slate-300",
  PAID: "bg-green-100 text-green-700 border-0 dark:bg-green-900/30 dark:text-green-400",
  APPLIED: "bg-emerald-100 text-emerald-700 border-0 dark:bg-emerald-900/30 dark:text-emerald-400",
  EXPIRED: "bg-zinc-100 text-zinc-600 border-0 dark:bg-zinc-900/40 dark:text-zinc-400",
  CANCELLED: "bg-zinc-100 text-zinc-600 border-0 dark:bg-zinc-900/40 dark:text-zinc-400",
  FAILED: "bg-red-100 text-red-700 border-0 dark:bg-red-900/30 dark:text-red-400",
  MISMATCH: "bg-red-100 text-red-700 border-0 dark:bg-red-900/30 dark:text-red-400",
  REFUND_PENDING: "bg-amber-100 text-amber-800 border-0 dark:bg-amber-900/30 dark:text-amber-300",
  REFUNDED: "bg-blue-100 text-blue-700 border-0 dark:bg-blue-900/30 dark:text-blue-300",
};

const EMPTY_ROW_FORM = {
  id: "",
  service: "website",
  // The service in Admin → Services this row prices (its id). The price group above is filled from it.
  serviceId: "",
  originalServiceId: "",
  originalService: "",
  scenario: "",
  low: "",
  high: "",
  openEnded: false,
  unit: "one_time",
  time: "",
  basic: "",
  recommended: "",
  // Round 5: the premium version, offered by the AI project manager when a client wants a bigger version of extra work.
  premium: "",
  // What each plan includes, one item per line (backend price row "includes"). Empty = the bot's own lists.
  includesBasic: "",
  includesRecommended: "",
  includesPremium: "",
  // null = default (on for Performance Marketing rows, off for the rest).
  adSpendNote: null,
  // round 4 (B1): words that mean a small version of this work ("8 posts"): the one price is then the
  // row's Basic price. One per line; empty = the bot's own words for the service.
  smallWords: "",
};
const MAX_SMALL_WORDS = 20;

const MAX_INCLUDES = 5;
const MAX_INCLUDE_CHARS = 48;
const MAX_SAMPLES_PER_SERVICE = 3;
const INCLUDE_DASH_RE = /[-‐‑‒–—―−]/;
const INCLUDE_EMOJI_RE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u{FE0F}\u{20E3}]/u;
const includeLines = (text) =>
  String(text || "")
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);
const adSpendDefault = (service) => service === "ads";

// Follow-up templates (settings followups.templates) and team alert routes (talk_to_expert.routes).
// Keep in step with backend sales/wa-templates.js TEMPLATE_KINDS and sales/settings.js ALERT_TYPES.
// Round 4 (B2): one template per follow-up number; quiet_price / quiet_proposal (older picks by stage) stay saved
// and are used when a follow-up number has no pick of its own.
const TEMPLATE_KINDS = [
  { value: "followup_1", label: "Follow-up 1", hint: "The first follow-up after the lead went quiet." },
  { value: "followup_2", label: "Follow-up 2", hint: "The second follow-up (usually outside the 24-hour window, so a template goes out)." },
  { value: "followup_3", label: "Follow-up 3", hint: "The last follow-up. Nothing more is sent after it." },
  { value: "expert_accepted", label: "Expert accepted", hint: "The message that an expert accepted the project." },
  { value: "payment_reminder", label: "Payment link sent by the team", hint: "Resend link in the WhatsApp Inbox, when the chat is older than 24 hours." },
];
const FOLLOWUP_STEP_COUNT = 3;
const DEFAULT_SEQUENCE_HOURS = [6, 42, 84]; // settings.js DEFAULT_FOLLOWUP_SEQUENCE_HOURS
const BOT_CONTROL_MESSAGES_PATH = "/admin/whatsapp-bot/training";
const ALERT_ROUTES = [
  { value: "talk", label: "Talk to a human", hint: "A lead taps Talk to a human." },
  { value: "high_value", label: "High-value proposal", hint: "A proposal at or above the high-value threshold." },
  { value: "payment_failed", label: "Payment failed", hint: "A 20% payment fails (once per payment)." },
  { value: "new_lead", label: "New lead", hint: "A first-time number picks a service." },
];
const DEFAULT_TEMPLATE = "__default__"; // the Select value of "no pick" (Radix Select has no empty value)
const MAX_TEMPLATE_VALUES = 20; // settings.js templatePick limits
const MAX_BUTTON_INDEX = 9;
const templateKey = (template) => `${template?.name || ""}|${template?.language || ""}`;
const templatePickOf = (template) => {
  if (!template?.name) return { name: "", language: "" };
  const shape = template.shape || {};
  const names = Array.isArray(shape.paramNames) ? shape.paramNames.slice(0, MAX_TEMPLATE_VALUES) : [];
  return {
    name: template.name,
    language: template.language,
    bodyParams: Math.min(Number.isInteger(shape.bodyParams) ? shape.bodyParams : 3, MAX_TEMPLATE_VALUES),
    ...(names.length ? { paramNames: names } : {}),
    header: shape.header || "",
    button: shape.button || "",
    buttonIndex: Math.min(Number.isInteger(shape.buttonIndex) ? shape.buttonIndex : 0, MAX_BUTTON_INDEX),
  };
};
const fullTemplatePicks = (templates) => ({
  ...(templates || {}),
  ...Object.fromEntries(TEMPLATE_KINDS.map(({ value }) => [value, templates?.[value] || { name: "", language: "" }])),
});
const sequenceOf = (followups) => {
  const list = Array.isArray(followups?.sequence) ? followups.sequence : [];
  return Array.from({ length: FOLLOWUP_STEP_COUNT }, (_, index) => ({ afterHours: list[index]?.afterHours ?? DEFAULT_SEQUENCE_HOURS[index] }));
};
const describeHours = (hours) => {
  const value = Number(hours);
  if (!Number.isFinite(value) || value <= 0) return "";
  if (value < 24) return `${value} hours`;
  const days = Math.round((value / 24) * 10) / 10;
  return `${value} hours (about ${days} day${days === 1 ? "" : "s"})`;
};
const fullAlertRoutes = (routes) =>
  Object.fromEntries(ALERT_ROUTES.map(({ value }) => [value, { whatsapp: [], emails: [], ...(routes?.[value] || {}) }]));

// ------------------------------------------------------------------ helpers
const formatInr = (value) => {
  if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return "—";
  return `₹${Number(value).toLocaleString("en-IN")}`;
};

const formatDateTime = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
};

// Only http(s) links from an ad's source_url are rendered as links.
const safeHttpUrl = (value) => {
  const url = String(value || "").trim();
  return /^https?:\/\//i.test(url) ? url : null;
};

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const numberOrBlank = (value) => (value === "" || value === null || value === undefined ? "" : Number(value));
const parseList = (text) =>
  String(text || "")
    .split(/[\n,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);

const listPrepayments = (json) => {
  const data = json?.data;
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.prepayments)) return data.prepayments;
  if (Array.isArray(data?.items)) return data.items;
  if (Array.isArray(json?.prepayments)) return json.prepayments;
  return [];
};

const rowToForm = (row) => ({
  ...EMPTY_ROW_FORM,
  ...row,
  low: row?.low ?? "",
  high: row?.high ?? "",
  basic: row?.basic ?? "",
  recommended: row?.recommended ?? "",
  premium: row?.premium ?? "",
  openEnded: Boolean(row?.openEnded),
  time: row?.time ?? "",
  includesBasic: (row?.includes?.basic || []).join("\n"),
  includesRecommended: (row?.includes?.recommended || []).join("\n"),
  includesPremium: (row?.includes?.premium || []).join("\n"),
  adSpendNote: typeof row?.adSpendNote === "boolean" ? row.adSpendNote : null,
  smallWords: (Array.isArray(row?.smallWords) ? row.smallWords : []).join("\n"),
  serviceId: row?.serviceId ?? "",
});

// serviceIds: the ids of Admin → Services (null when they could not be read: the old price groups are used).
const validateRowForm = (form, rows, editingIndex, { serviceIds = null } = {}) => {
  const errors = [];
  if (serviceIds && (!form.serviceId || !serviceIds.has(form.serviceId))) errors.push("Pick the service this row prices.");
  const id = String(form.id || "").trim();
  if (!id) errors.push("Row id is required.");
  else if (!/^[A-Za-z0-9_-]+$/.test(id)) errors.push("Row id: letters, digits, _ and - only.");
  else if (rows.some((row, index) => index !== editingIndex && row.id === id)) errors.push(`Row id "${id}" is already used.`);
  if (!String(form.scenario || "").trim()) errors.push("Scenario is required.");
  const isWholeRupees = (value) => value !== "" && Number.isInteger(Number(value)) && Number(value) >= 0;
  if (!isWholeRupees(form.low)) errors.push("Low must be a whole number of rupees.");
  if (!isWholeRupees(form.high)) errors.push("High must be a whole number of rupees.");
  if (isWholeRupees(form.low) && isWholeRupees(form.high) && Number(form.low) > Number(form.high)) errors.push("High must be ≥ low.");
  for (const [field, label] of [["basic", "Basic"], ["recommended", "Recommended"], ["premium", "Premium"]]) {
    if (form[field] === "") continue;
    if (!isWholeRupees(form[field])) errors.push(`${label} must be a whole number of rupees or empty.`);
    else if (Number(form[field]) < Number(form.low) || Number(form[field]) > Number(form.high)) errors.push(`${label} must be between low and high.`);
  }
  if (form.basic !== "" && form.recommended !== "" && Number(form.basic) >= Number(form.recommended)) {
    errors.push("Recommended must be higher than Basic.");
  }
  if (form.premium !== "" && form.recommended !== "" && Number(form.premium) <= Number(form.recommended)) {
    errors.push("Premium must be higher than Recommended.");
  }
  if (form.premium !== "" && form.recommended === "" && form.basic !== "" && Number(form.premium) <= Number(form.basic)) {
    errors.push("Premium must be higher than Basic.");
  }
  for (const [field, label] of [["includesBasic", "What Basic includes"], ["includesRecommended", "What Recommended includes"], ["includesPremium", "What Premium includes"]]) {
    const items = includeLines(form[field]);
    if (items.length > MAX_INCLUDES) errors.push(`${label}: at most ${MAX_INCLUDES} items.`);
    if (items.some((item) => item.length > MAX_INCLUDE_CHARS)) errors.push(`${label}: at most ${MAX_INCLUDE_CHARS} characters per item.`);
    if (items.some((item) => INCLUDE_DASH_RE.test(item))) errors.push(`${label}: no dashes, please.`);
    if (items.some((item) => INCLUDE_EMOJI_RE.test(item))) errors.push(`${label}: no emojis, please.`);
  }
  const small = includeLines(form.smallWords);
  if (small.length > MAX_SMALL_WORDS) errors.push(`Small scope words: at most ${MAX_SMALL_WORDS}.`);
  if (small.some((item) => item.length > 40 || item.length < 2)) errors.push("Small scope words: 2 to 40 characters each.");
  return errors;
};

const formToRow = (form) => {
  const row = {
    id: String(form.id).trim(),
    // Empty for a service without rows yet: the server fills it from the service.
    service: form.service,
    ...(form.serviceId ? { serviceId: form.serviceId } : {}),
    scenario: String(form.scenario).trim(),
    low: Number(form.low),
    high: Number(form.high),
    openEnded: Boolean(form.openEnded),
    unit: form.unit,
    time: String(form.time || "").trim(),
  };
  if (form.basic !== "") row.basic = Number(form.basic);
  if (form.recommended !== "") row.recommended = Number(form.recommended);
  if (form.premium !== "") row.premium = Number(form.premium);
  const includes = { basic: includeLines(form.includesBasic), recommended: includeLines(form.includesRecommended) };
  const includesPremium = includeLines(form.includesPremium);
  if (includesPremium.length) includes.premium = includesPremium;
  if (includes.basic.length || includes.recommended.length || includesPremium.length) row.includes = includes;
  // Stored only when it differs from the default of the service.
  if (typeof form.adSpendNote === "boolean" && form.adSpendNote !== adSpendDefault(form.service)) row.adSpendNote = form.adSpendNote;
  const small = includeLines(form.smallWords).map((item) => item.toLowerCase());
  if (small.length) row.smallWords = small;
  return row;
};

// links.samples ({ [service]: [{ title, url }] }) edited as one flat list.
const flattenSamples = (samples) =>
  Object.entries(samples || {}).flatMap(([service, list]) =>
    (Array.isArray(list) ? list : []).map((item) => ({ service, title: item?.title || "", url: item?.url || "" })),
  );
const groupSamples = (list) => {
  const out = {};
  for (const item of list) {
    if (!item.service) continue;
    (out[item.service] ||= []).push({ title: item.title, url: item.url });
  }
  return out;
};

// ------------------------------------------------------------------ small building blocks
function Field({ label, htmlFor, hint, children, className = "" }) {
  return (
    <div className={`space-y-2 ${className}`}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function SwitchRow({ id, label, hint, checked, onCheckedChange, disabled = false }) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
      <div className="space-y-1">
        <Label htmlFor={id}>{label}</Label>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      <Switch id={id} checked={Boolean(checked)} onCheckedChange={onCheckedChange} disabled={disabled} />
    </div>
  );
}

function ErrorList({ errors }) {
  if (!errors?.length) return null;
  return (
    <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
      <p className="font-medium">Please fix these and save again:</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {errors.map((error, index) => (
          <li key={`${error.path || ""}-${index}`}>
            {error.path ? <span className="font-mono text-xs">{error.path}: </span> : null}
            {error.message || String(error)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Sample work links per service (up to 3 each, https only), sent with the reviews link before the pay link. */
function SampleLinksEditor({ value, onChange }) {
  const list = flattenSamples(value);
  const countOf = (service) => list.filter((item) => item.service === service).length;
  const setList = (next) => onChange(groupSamples(next));
  const freeService = PRICE_SERVICES.find((s) => countOf(s.value) < MAX_SAMPLES_PER_SERVICE)?.value;

  return (
    <div className="space-y-3">
      {list.length ? (
        list.map((item, index) => (
          <div key={`${item.service}-${index}`} className="grid gap-2 rounded-lg border p-3 md:grid-cols-[220px_1fr_1.4fr_auto]">
            <Select
              value={item.service}
              onValueChange={(service) => setList(list.map((entry, i) => (i === index ? { ...entry, service } : entry)))}
            >
              <SelectTrigger aria-label="Service">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PRICE_SERVICES.map((s) => (
                  <SelectItem
                    key={s.value}
                    value={s.value}
                    disabled={s.value !== item.service && countOf(s.value) >= MAX_SAMPLES_PER_SERVICE}
                  >
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              aria-label="Sample title"
              value={item.title}
              maxLength={60}
              placeholder="Bakery website we built"
              onChange={(event) => setList(list.map((entry, i) => (i === index ? { ...entry, title: event.target.value } : entry)))}
            />
            <Input
              aria-label="Sample link"
              value={item.url}
              placeholder="https://..."
              onChange={(event) => setList(list.map((entry, i) => (i === index ? { ...entry, url: event.target.value } : entry)))}
            />
            <Button
              variant="ghost"
              size="icon"
              aria-label="Remove sample"
              onClick={() => setList(list.filter((_entry, i) => i !== index))}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ))
      ) : (
        <p className="text-sm text-muted-foreground">No samples yet. The bot then sends only the reviews link (or nothing).</p>
      )}
      <Button
        variant="outline"
        size="sm"
        disabled={!freeService}
        onClick={() => setList([...list, { service: freeService, title: "", url: "" }])}
      >
        <Plus className="mr-2 h-4 w-4" />
        Add a sample
      </Button>
    </div>
  );
}

function WarningNote({ children }) {
  return (
    <div className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div>{children}</div>
    </div>
  );
}

/** A list edited as text (one item per line or comma separated). */
function ListInput({ id, value, onChange, placeholder, rows = 3 }) {
  const list = useMemo(() => (Array.isArray(value) ? value : []), [value]);
  const [text, setText] = useState(list.join("\n"));

  useEffect(() => {
    setText((current) => (sameJson(parseList(current), list) ? current : list.join("\n")));
  }, [list]);

  return (
    <Textarea
      id={id}
      rows={rows}
      value={text}
      placeholder={placeholder}
      onChange={(event) => {
        setText(event.target.value);
        onChange(parseList(event.target.value));
      }}
    />
  );
}

/** One follow-up's template: Meta's approved list, what each {{n}} gets and plain warnings. */
function TemplatePicker({ kind, pick, catalog, values = [], onChange }) {
  const list = catalog.list;
  const value = pick?.name ? templateKey(pick) : DEFAULT_TEMPLATE;
  const selected = pick?.name ? list.find((template) => templateKey(template) === value) || null : null;
  const missing = Boolean(pick?.name) && !selected;
  const id = `followups-template-${kind.value}`;

  const choose = (next) => {
    if (next === DEFAULT_TEMPLATE) {
      onChange({ name: "", language: "" });
      return;
    }
    const template = list.find((entry) => templateKey(entry) === next);
    if (template) onChange(templatePickOf(template));
  };

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <Label htmlFor={id}>{kind.label}</Label>
      <Select value={value} onValueChange={choose}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={DEFAULT_TEMPLATE}>Default template</SelectItem>
          {missing ? (
            <SelectItem value={value}>
              {pick.name} ({pick.language || "no language"})
            </SelectItem>
          ) : null}
          {list.map((template) => (
            <SelectItem key={templateKey(template)} value={templateKey(template)}>
              {template.name} ({template.language}){template.usable ? "" : " · can't be used"}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">{kind.hint}</p>
      {values.length ? (
        <div className="rounded-md border border-dashed p-2 text-xs">
          <p className="mb-1 font-medium">What this message fills (make the template in Meta with these values):</p>
          <ul className="space-y-0.5">
            {values.map((value) => (
              <li key={value.param}>
                <span className="font-mono">{value.param}</span> = {value.gets}
                {value.example ? <span className="text-muted-foreground">, for example &ldquo;{value.example}&rdquo;</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {selected ? (
        <div className="space-y-2 text-xs">
          {selected.body ? (
            <p className="whitespace-pre-wrap rounded-md bg-muted/60 p-2 text-muted-foreground">{selected.body}</p>
          ) : null}
          {selected.fills?.length ? (
            <ul className="space-y-0.5">
              {selected.fills.map((fill) => (
                <li key={fill.param}>
                  <span className="font-mono">{fill.param}</span> gets {fill.gets || "nothing we can fill"}
                </li>
              ))}
            </ul>
          ) : null}
          {(selected.warnings || []).map((warning) => (
            <p
              key={warning}
              className={selected.usable ? "text-amber-700 dark:text-amber-300" : "text-red-600 dark:text-red-400"}
            >
              {warning}
            </p>
          ))}
        </div>
      ) : null}
      {missing && catalog.loaded && catalog.ok ? (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          This template is not in Meta&apos;s approved list now. If Meta refuses it, the default template goes out instead.
        </p>
      ) : null}
    </div>
  );
}

function SectionCard({ title, description, icon: Icon, children, errors, saving, dirty, onSave, onReset, footerNote }) {
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-lg">
              {Icon ? <Icon className="h-5 w-5 text-primary" /> : null}
              {title}
              {dirty ? (
                <Badge className="border-0 bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">Unsaved</Badge>
              ) : null}
            </CardTitle>
            {description ? <CardDescription>{description}</CardDescription> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {onReset ? (
              <Button variant="outline" size="sm" onClick={onReset} disabled={saving}>
                <RotateCcw className="mr-2 h-4 w-4" />
                Reset to default
              </Button>
            ) : null}
            <Button size="sm" onClick={onSave} disabled={saving || !dirty}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              Save
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {children}
        <ErrorList errors={errors} />
        {footerNote ? <p className="text-xs text-muted-foreground">{footerNote}</p> : null}
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------------------ page
export default function AdminWhatsappSalesBot() {
  const { authFetch } = useAuth();

  const api = useCallback(
    async (path, { method = "GET", body } = {}) => {
      const res = await authFetch(path, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      let json = null;
      try {
        json = await res.json();
      } catch {
        json = null;
      }
      if (!res.ok) {
        const error = new Error(json?.message || `Request failed (${res.status})`);
        error.status = res.status;
        error.errors = Array.isArray(json?.errors) ? json.errors : [];
        throw error;
      }
      return json;
    },
    [authFetch],
  );

  // ---------------------------------------------------------------- settings state
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saved, setSaved] = useState(null); // { [key]: value } as stored on the server
  const [defaults, setDefaults] = useState(null);
  const [drafts, setDrafts] = useState(null);
  const [preview, setPreview] = useState({});
  // Admin → Services and how each saved price row is linked (server: price-links.js describePriceLinks).
  const [priceLinks, setPriceLinks] = useState(null);
  const [sectionErrors, setSectionErrors] = useState({});
  const [savingKey, setSavingKey] = useState("");
  const [confirm, setConfirm] = useState(null); // { title, description, actionLabel, onConfirm, destructive }
  const [confirmBusy, setConfirmBusy] = useState(false);

  const fetchSettings = useCallback(async () => {
    setLoadingSettings(true);
    setLoadError("");
    try {
      const json = await api(`${SALES_ADMIN_API}/settings`);
      const settings = json?.data?.settings || {};
      setSaved(settings);
      setDrafts(clone(settings));
      setDefaults(json?.data?.defaults || {});
      setPreview(json?.data?.preview || {});
      setPriceLinks(json?.data?.priceLinks || null);
      setSectionErrors({});
    } catch (error) {
      console.error("Failed to load WhatsApp sales bot settings:", error);
      setLoadError(
        error?.status === 404
          ? "The sales bot API is not available on this server yet (it is mounted with the WhatsApp sales flow)."
          : error?.message || "Failed to load settings",
      );
    } finally {
      setLoadingSettings(false);
    }
  }, [api]);

  useEffect(() => {
    void fetchSettings();
  }, [fetchSettings]);

  const updateDraft = useCallback((key, patch) => {
    setDrafts((current) => ({ ...current, [key]: { ...(current?.[key] || {}), ...patch } }));
  }, []);

  const isDirty = (key) => Boolean(drafts && saved && !sameJson(drafts[key], saved[key]));

  const applySaved = (key, value, nextPreview, nextLinks) => {
    setSaved((current) => ({ ...current, [key]: value }));
    setDrafts((current) => ({ ...current, [key]: clone(value) }));
    if (nextPreview) setPreview(nextPreview);
    if (nextLinks) setPriceLinks(nextLinks);
    setSectionErrors((current) => ({ ...current, [key]: [] }));
  };

  const saveSection = async (key, valueOverride) => {
    const value = valueOverride ?? drafts?.[key];
    try {
      setSavingKey(key);
      const json = await api(`${SALES_ADMIN_API}/settings/${key}`, { method: "PUT", body: { value } });
      applySaved(key, json?.data?.value ?? value, json?.data?.preview, json?.data?.priceLinks);
      toast.success("Saved");
    } catch (error) {
      console.error(`Failed to save ${key}:`, error);
      setSectionErrors((current) => ({
        ...current,
        [key]: error?.errors?.length ? error.errors : [{ path: "", message: error?.message || "Save failed" }],
      }));
      toast.error(error?.status === 400 ? "Some values are not valid" : "Failed to save");
    } finally {
      setSavingKey("");
    }
  };

  const askReset = (key, label) => {
    setConfirm({
      title: `Reset ${label} to the default?`,
      description: "The saved value is deleted and the bot goes back to the built-in default right away.",
      actionLabel: "Reset",
      destructive: true,
      onConfirm: async () => {
        const json = await api(`${SALES_ADMIN_API}/settings/${key}/reset`, { method: "POST" });
        applySaved(key, json?.data?.value ?? defaults?.[key], json?.data?.preview, json?.data?.priceLinks);
        toast.success(`${label} reset to default`);
      },
    });
  };

  const runConfirm = async () => {
    if (!confirm?.onConfirm) return;
    try {
      setConfirmBusy(true);
      await confirm.onConfirm();
      setConfirm(null);
    } catch (error) {
      console.error("Action failed:", error);
      toast.error(error?.message || "Action failed");
    } finally {
      setConfirmBusy(false);
    }
  };

  // ---------------------------------------------------------------- price table editor
  const [rowDialogOpen, setRowDialogOpen] = useState(false);
  const [rowForm, setRowForm] = useState(EMPTY_ROW_FORM);
  const [rowFormErrors, setRowFormErrors] = useState([]);
  const [editingIndex, setEditingIndex] = useState(-1);

  const priceRows = useMemo(() => drafts?.price_table?.rows || [], [drafts]);
  const savedRowsById = useMemo(
    () => Object.fromEntries((saved?.price_table?.rows || []).map((row) => [row.id, row])),
    [saved],
  );

  // ------ rows ↔ Admin → Services: every row belongs to a service by its id (renaming a service keeps its prices)
  const linkServices = useMemo(() => {
    const list = Array.isArray(priceLinks?.services) ? priceLinks.services : [];
    return [...list].sort((a, b) => Number(b.active) - Number(a.active) || String(a.name).localeCompare(String(b.name)));
  }, [priceLinks]);
  const servicesKnown = linkServices.length > 0;
  const serviceById = useMemo(() => new Map(linkServices.map((service) => [service.id, service])), [linkServices]);
  const sharedNames = useMemo(() => {
    const seen = new Map();
    for (const service of linkServices) seen.set(service.name, (seen.get(service.name) || 0) + 1);
    return new Set([...seen].filter(([, count]) => count > 1).map(([name]) => name));
  }, [linkServices]);
  const serviceLabel = (service) => `${service.name}${sharedNames.has(service.name) ? ` (${service.slug})` : ""}${service.active ? "" : " · off"}`;
  // How a draft row is linked: "id" (its service), "code" (matched by its old code, as the server said), "missing" (its service was deleted) or "none".
  const linkOf = useCallback(
    (row) => {
      if (row?.serviceId) {
        const service = serviceById.get(row.serviceId) || null;
        return { service, state: service ? "id" : "missing" };
      }
      const hint = priceLinks?.rows?.[row?.id];
      const service = hint?.linkedBy === "code" ? serviceById.get(hint.serviceId) || null : null;
      return { service, state: service ? "code" : "none" };
    },
    [serviceById, priceLinks],
  );
  const rowLinks = useMemo(() => priceRows.map((row) => linkOf(row)), [priceRows, linkOf]);
  const servicesWithoutRows = useMemo(() => {
    if (!servicesKnown) return [];
    const covered = new Set(rowLinks.map((link) => link.service?.id).filter(Boolean));
    return linkServices.filter((service) => service.active && !covered.has(service.id));
  }, [servicesKnown, rowLinks, linkServices]);
  const rowsByOldCode = servicesKnown ? rowLinks.filter((link) => link.state === "code").length : 0;
  const rowsWithoutService = servicesKnown ? rowLinks.filter((link) => link.state === "none" || link.state === "missing").length : 0;
  // Rows of a service switched off in Admin → Services: clients can't pick it, so the bot never offers them.
  const offServiceNames = servicesKnown
    ? [...new Set(rowLinks.filter((link) => link.service && !link.service.active).map((link) => link.service.name))]
    : [];
  const rowsOnOffService = servicesKnown ? rowLinks.filter((link) => link.service && !link.service.active).length : 0;
  /**
   * The price group (the bot's matching rules and payment plan) for a row moved to serviceId: a group
   * the row keeps when the service has no rows yet or already uses it, else the service's first group,
   * else "" (the server makes one from the service).
   */
  const groupFor = (serviceId, keep = "") => {
    const groups = priceRows.filter((row, index) => (rowLinks[index]?.service?.id || null) === serviceId).map((row) => row.service).filter(Boolean);
    if (keep && (!groups.length || groups.includes(keep))) return keep;
    return groups[0] || "";
  };

  const linkRowsByService = () => {
    updateDraft("price_table", {
      rows: priceRows.map((row, index) => (rowLinks[index]?.state === "code" ? { ...row, serviceId: rowLinks[index].service.id } : row)),
    });
    toast.success("Rows linked to their services. Save the price table to keep it.");
  };

  const openRowDialog = (index, { serviceId = "" } = {}) => {
    setEditingIndex(index);
    if (index >= 0) {
      const row = priceRows[index];
      const linkedId = row.serviceId || (rowLinks[index]?.state === "code" ? rowLinks[index].service.id : "");
      setRowForm({ ...rowToForm(row), serviceId: linkedId, originalServiceId: linkedId, originalService: row.service });
    } else {
      setRowForm({ ...EMPTY_ROW_FORM, ...(servicesKnown ? { serviceId, service: serviceId ? groupFor(serviceId) : "" } : {}) });
    }
    setRowFormErrors([]);
    setRowDialogOpen(true);
  };

  const applyRowForm = () => {
    const errors = validateRowForm(rowForm, priceRows, editingIndex, { serviceIds: servicesKnown ? new Set(serviceById.keys()) : null });
    if (errors.length) {
      setRowFormErrors(errors);
      return;
    }
    const row = formToRow(rowForm);
    const nextRows = [...priceRows];
    if (editingIndex >= 0) nextRows[editingIndex] = row;
    else nextRows.push(row);
    updateDraft("price_table", { rows: nextRows });
    setRowDialogOpen(false);
  };

  const askDeleteRow = (index) => {
    const row = priceRows[index];
    setConfirm({
      title: `Delete "${row?.scenario || row?.id}"?`,
      description: BUILT_IN_ROW_IDS.has(row?.id)
        ? "This is a built-in row the bot's matching rules use. Leads who need it will get the default row of the service instead. The change applies when you save the price table."
        : "The row is removed from the draft. The change applies when you save the price table.",
      actionLabel: "Delete row",
      destructive: true,
      onConfirm: async () => {
        updateDraft("price_table", { rows: priceRows.filter((_row, i) => i !== index) });
      },
    });
  };

  // ---------------------------------------------------------------- price table history (undo)
  const [historyOpen, setHistoryOpen] = useState(false);
  const [priceVersions, setPriceVersions] = useState([]);
  const [priceVersionsLoading, setPriceVersionsLoading] = useState(false);
  const [priceVersionsError, setPriceVersionsError] = useState("");
  const savedPriceTable = saved?.price_table;

  const fetchPriceVersions = useCallback(async () => {
    setPriceVersionsLoading(true);
    setPriceVersionsError("");
    try {
      const json = await api(`${SALES_ADMIN_API}/settings/price_table/versions`);
      setPriceVersions(Array.isArray(json?.data?.versions) ? json.data.versions : []);
    } catch (error) {
      console.error("Failed to load the price table history:", error);
      setPriceVersions([]);
      setPriceVersionsError(error?.message || "Failed to load the price table history");
    } finally {
      setPriceVersionsLoading(false);
    }
  }, [api]);

  // Reloaded when opened and after every save, reset or restore of the price table (each keeps a copy).
  useEffect(() => {
    if (historyOpen) void fetchPriceVersions();
  }, [historyOpen, fetchPriceVersions, savedPriceTable]);

  const askRestorePrice = (version) => {
    setConfirm({
      title: "Restore this price table?",
      description: `The price table goes back to the copy kept on ${formatDateTime(version.createdAt)}${version.note ? ` (${version.note})` : ""}. The table as it is now is kept in the history first, so this can be undone. Unsaved price table changes are lost.`,
      actionLabel: "Restore",
      onConfirm: async () => {
        const json = await api(`${SALES_ADMIN_API}/settings/price_table/versions/${encodeURIComponent(version.id)}/restore`, {
          method: "POST",
          body: {},
        });
        applySaved("price_table", json?.data?.value, json?.data?.preview, json?.data?.priceLinks);
        toast.success("Price table restored");
      },
    });
  };

  // ---------------------------------------------------------------- follow-up templates (Meta's approved list)
  const [templateCatalog, setTemplateCatalog] = useState({ loading: false, loaded: false, ok: true, list: [], kinds: [], message: "" });

  const fetchTemplates = useCallback(async () => {
    setTemplateCatalog((current) => ({ ...current, loading: true }));
    try {
      const json = await api(`${SALES_ADMIN_API}/templates`);
      const data = json?.data || {};
      setTemplateCatalog({
        loading: false,
        loaded: true,
        ok: data.ok !== false,
        list: Array.isArray(data.templates) ? data.templates : [],
        kinds: Array.isArray(data.kinds) ? data.kinds : [],
        message: data.ok === false ? data.message || "Meta didn't send the template list." : "",
      });
    } catch (error) {
      console.error("Failed to load WhatsApp templates:", error);
      setTemplateCatalog({ loading: false, loaded: true, ok: false, list: [], kinds: [], message: error?.message || "Failed to load the templates" });
    }
  }, [api]);

  useEffect(() => {
    void fetchTemplates();
  }, [fetchTemplates]);

  // ---------------------------------------------------------------- round 4 (B2): follow-ups history (undo)
  const [followupsHistoryOpen, setFollowupsHistoryOpen] = useState(false);
  const [followupsVersions, setFollowupsVersions] = useState([]);
  const [followupsVersionsLoading, setFollowupsVersionsLoading] = useState(false);
  const [followupsVersionsError, setFollowupsVersionsError] = useState("");
  const savedFollowups = saved?.followups;

  const fetchFollowupsVersions = useCallback(async () => {
    setFollowupsVersionsLoading(true);
    setFollowupsVersionsError("");
    try {
      const json = await api(`${SALES_ADMIN_API}/settings/followups/versions`);
      setFollowupsVersions(Array.isArray(json?.data?.versions) ? json.data.versions : []);
    } catch (error) {
      console.error("Failed to load the follow-ups history:", error);
      setFollowupsVersions([]);
      setFollowupsVersionsError(error?.message || "Failed to load the follow-ups history");
    } finally {
      setFollowupsVersionsLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (followupsHistoryOpen) void fetchFollowupsVersions();
  }, [followupsHistoryOpen, fetchFollowupsVersions, savedFollowups]);

  const askRestoreFollowups = (version) => {
    setConfirm({
      title: "Restore these follow-ups?",
      description: `The follow-ups go back to the copy kept on ${formatDateTime(version.createdAt)}${version.note ? ` (${version.note})` : ""}. The follow-ups as they are now are kept in the history first, so this can be undone. Unsaved follow-up changes are lost.`,
      actionLabel: "Restore",
      onConfirm: async () => {
        const json = await api(`${SALES_ADMIN_API}/settings/followups/versions/${encodeURIComponent(version.id)}/restore`, { method: "POST", body: {} });
        applySaved("followups", json?.data?.value);
        toast.success("Follow-ups restored");
      },
    });
  };

  // ---------------------------------------------------------------- round 4 (C2): refunds history (undo)
  const [refundsHistoryOpen, setRefundsHistoryOpen] = useState(false);
  const [refundsVersions, setRefundsVersions] = useState([]);
  const [refundsVersionsLoading, setRefundsVersionsLoading] = useState(false);
  const [refundsVersionsError, setRefundsVersionsError] = useState("");
  const savedRefunds = saved?.refunds;

  const fetchRefundsVersions = useCallback(async () => {
    setRefundsVersionsLoading(true);
    setRefundsVersionsError("");
    try {
      const json = await api(`${SALES_ADMIN_API}/settings/refunds/versions`);
      setRefundsVersions(Array.isArray(json?.data?.versions) ? json.data.versions : []);
    } catch (error) {
      console.error("Failed to load the refunds history:", error);
      setRefundsVersions([]);
      setRefundsVersionsError(error?.message || "Failed to load the refunds history");
    } finally {
      setRefundsVersionsLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (refundsHistoryOpen) void fetchRefundsVersions();
  }, [refundsHistoryOpen, fetchRefundsVersions, savedRefunds]);

  const askRestoreRefunds = (version) => {
    setConfirm({
      title: "Restore these refund and expert round settings?",
      description: `The refunds and expert rounds go back to the copy kept on ${formatDateTime(version.createdAt)}${version.note ? ` (${version.note})` : ""}. The settings as they are now are kept in the history first, so this can be undone. Unsaved changes in this card are lost.`,
      actionLabel: "Restore",
      onConfirm: async () => {
        const json = await api(`${SALES_ADMIN_API}/settings/refunds/versions/${encodeURIComponent(version.id)}/restore`, { method: "POST", body: {} });
        applySaved("refunds", json?.data?.value);
        toast.success("Refund settings restored");
      },
    });
  };

  // ---------------------------------------------------------------- round 8 (B4): international clients history (undo)
  const [intlHistoryOpen, setIntlHistoryOpen] = useState(false);
  const [intlVersions, setIntlVersions] = useState([]);
  const [intlVersionsLoading, setIntlVersionsLoading] = useState(false);
  const [intlVersionsError, setIntlVersionsError] = useState("");
  const savedInternational = saved?.international;

  const fetchIntlVersions = useCallback(async () => {
    setIntlVersionsLoading(true);
    setIntlVersionsError("");
    try {
      const json = await api(`${SALES_ADMIN_API}/settings/international/versions`);
      setIntlVersions(Array.isArray(json?.data?.versions) ? json.data.versions : []);
    } catch (error) {
      console.error("Failed to load the international clients history:", error);
      setIntlVersions([]);
      setIntlVersionsError(error?.message || "Failed to load the history");
    } finally {
      setIntlVersionsLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (intlHistoryOpen) void fetchIntlVersions();
  }, [intlHistoryOpen, fetchIntlVersions, savedInternational]);

  const askRestoreInternational = (version) => {
    setConfirm({
      title: "Restore these international client settings?",
      description: `The currencies, countries and switches go back to the copy kept on ${formatDateTime(version.createdAt)}${version.note ? ` (${version.note})` : ""}. The settings as they are now are kept in the history first, so this can be undone. Unsaved changes in this card are lost.`,
      actionLabel: "Restore",
      onConfirm: async () => {
        const json = await api(`${SALES_ADMIN_API}/settings/international/versions/${encodeURIComponent(version.id)}/restore`, { method: "POST", body: {} });
        applySaved("international", json?.data?.value);
        toast.success("International client settings restored");
      },
    });
  };

  // ---------------------------------------------------------------- alert routes: a test alert
  const [testingAlert, setTestingAlert] = useState("");

  const sendTestAlert = async (type, label) => {
    try {
      setTestingAlert(type);
      const json = await api(`${SALES_ADMIN_API}/alerts/test`, { method: "POST", body: { type } });
      const data = json?.data || {};
      const results = Array.isArray(data.results) ? data.results : [];
      const failed = results.filter((result) => !result.ok);
      const where = `${data.whatsapp || 0} WhatsApp, ${data.emails || 0} email${data.inApp ? ", in-app" : ""}${data.shared ? " (the shared lists)" : ""}`;
      if (!results.length) toast.error(`${label}: no one gets this alert. Add a number or an email and save.`);
      else if (failed.length) {
        toast.warning(
          `${label} test: ${results.length - failed.length} of ${results.length} sent (${where}). Failed: ${failed
            .map((result) => `${result.channel} ${result.to || ""}${result.error ? ` (${result.error})` : ""}`.trim())
            .join("; ")}`,
        );
      } else toast.success(`${label} test alert sent: ${where}`);
    } catch (error) {
      console.error("Test alert failed:", error);
      toast.error(error?.message || "Test alert failed");
    } finally {
      setTestingAlert("");
    }
  };

  // Lowest price per price-table service (for the add-on hints).
  const lowestByPriceService = useMemo(() => {
    const out = {};
    for (const row of priceRows) {
      if (out[row.service] === undefined || row.low < out[row.service]) out[row.service] = row.low;
    }
    return out;
  }, [priceRows]);

  // ---------------------------------------------------------------- inspiration fallback (JSON)
  const [fallbackText, setFallbackText] = useState("{}");
  const [fallbackError, setFallbackError] = useState("");
  const savedFallbackJson = JSON.stringify(saved?.inspiration?.fallback || {}, null, 2);
  useEffect(() => {
    setFallbackText(savedFallbackJson);
    setFallbackError("");
  }, [savedFallbackJson]);

  const onFallbackChange = (text) => {
    setFallbackText(text);
    try {
      const parsed = JSON.parse(text || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Must be a JSON object");
      setFallbackError("");
      updateDraft("inspiration", { fallback: parsed });
    } catch (error) {
      setFallbackError(error?.message || "Invalid JSON");
    }
  };

  // ---------------------------------------------------------------- leads
  const [leads, setLeads] = useState([]);
  const [leadsTotal, setLeadsTotal] = useState(0);
  const [leadsLoading, setLeadsLoading] = useState(false);
  const [leadStage, setLeadStage] = useState("all");
  const [leadSearch, setLeadSearch] = useState("");
  const [leadQuery, setLeadQuery] = useState("");
  const [leadLimit, setLeadLimit] = useState("50");
  const [leadDetail, setLeadDetail] = useState(null); // { lead, events, prepayments }
  const [leadDetailOpen, setLeadDetailOpen] = useState(false);
  const [leadDetailLoading, setLeadDetailLoading] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setLeadQuery(leadSearch.trim()), 400);
    return () => clearTimeout(timer);
  }, [leadSearch]);

  const fetchLeads = useCallback(async () => {
    setLeadsLoading(true);
    try {
      const params = new URLSearchParams({ limit: leadLimit });
      if (leadStage !== "all") params.set("stage", leadStage);
      if (leadQuery) params.set("q", leadQuery);
      const json = await api(`${SALES_ADMIN_API}/leads?${params.toString()}`);
      setLeads(Array.isArray(json?.data?.leads) ? json.data.leads : []);
      setLeadsTotal(Number(json?.data?.total) || 0);
    } catch (error) {
      console.error("Failed to load leads:", error);
      setLeads([]);
      setLeadsTotal(0);
      if (error?.status !== 404) toast.error("Failed to load leads");
    } finally {
      setLeadsLoading(false);
    }
  }, [api, leadLimit, leadQuery, leadStage]);

  useEffect(() => {
    void fetchLeads();
  }, [fetchLeads]);

  const openLead = async (lead) => {
    setLeadDetail({ lead, events: [], prepayments: [] });
    setLeadDetailOpen(true);
    setLeadDetailLoading(true);
    try {
      const json = await api(`${SALES_ADMIN_API}/leads/${encodeURIComponent(lead.id)}`);
      setLeadDetail({
        lead: json?.data?.lead || lead,
        events: Array.isArray(json?.data?.events) ? json.data.events : [],
        prepayments: Array.isArray(json?.data?.prepayments) ? json.data.prepayments : [],
      });
    } catch (error) {
      console.error("Failed to load lead:", error);
      toast.error("Failed to load lead details");
    } finally {
      setLeadDetailLoading(false);
    }
  };

  // ---------------------------------------------------------------- prepayments
  const [prepayments, setPrepayments] = useState([]);
  const [prepaymentsLoading, setPrepaymentsLoading] = useState(false);
  const [prepaymentStatus, setPrepaymentStatus] = useState("all");
  const [prepaymentsError, setPrepaymentsError] = useState("");
  const [recheckingId, setRecheckingId] = useState("");

  const fetchPrepayments = useCallback(async () => {
    setPrepaymentsLoading(true);
    setPrepaymentsError("");
    try {
      const params = new URLSearchParams();
      if (prepaymentStatus !== "all") params.set("status", prepaymentStatus);
      const query = params.toString();
      const json = await api(`${PAY_ADMIN_API}/prepayments${query ? `?${query}` : ""}`);
      setPrepayments(listPrepayments(json));
    } catch (error) {
      console.error("Failed to load prepayments:", error);
      setPrepayments([]);
      setPrepaymentsError(error?.status === 404 ? "Prepayments API is not available on this server yet." : error?.message || "Failed to load prepayments");
    } finally {
      setPrepaymentsLoading(false);
    }
  }, [api, prepaymentStatus]);

  useEffect(() => {
    void fetchPrepayments();
  }, [fetchPrepayments]);

  const askRefund = (prepayment) => {
    setConfirm({
      title: `Approve refund of ${formatInr(prepayment.totalAmount)}?`,
      description: `This refunds the 20% payment (${formatInr(prepayment.baseAmount)} + ${formatInr(prepayment.gstAmount)} GST) to the lead ${prepayment.phone ? `(${prepayment.phone}) ` : ""}through Razorpay. It cannot be undone.`,
      actionLabel: "Approve refund",
      destructive: true,
      onConfirm: async () => {
        await api(`${PAY_ADMIN_API}/prepayments/${encodeURIComponent(prepayment.id)}/refund`, { method: "POST", body: {} });
        toast.success("Refund approved");
        await fetchPrepayments();
      },
    });
  };

  const recheckPrepayment = async (prepayment) => {
    try {
      setRecheckingId(prepayment.id);
      await api(`${PAY_ADMIN_API}/prepayments/${encodeURIComponent(prepayment.id)}/recheck`, { method: "POST", body: {} });
      toast.success("Status checked with Razorpay");
      await fetchPrepayments();
    } catch (error) {
      console.error("Recheck failed:", error);
      toast.error(error?.message || "Recheck failed");
    } finally {
      setRecheckingId("");
    }
  };

  // ---------------------------------------------------------------- render helpers
  const sectionProps = (key, label) => ({
    errors: sectionErrors[key],
    saving: savingKey === key,
    dirty: isDirty(key),
    onSave: () => void saveSection(key),
    onReset: () => askReset(key, label),
  });

  const talk = drafts?.talk_to_expert || {};
  const links = drafts?.links || {};
  const followups = drafts?.followups || {};
  const refunds = drafts?.refunds || {};
  const company = drafts?.company || {};
  const addOns = drafts?.add_ons || { offers: {} };
  const inspiration = drafts?.inspiration || {};
  const flow = drafts?.flow || {};
  // round 8 (B4): international clients (server rules: backend/src/modules/whatsapp-agent/sales/international.js).
  const international = drafts?.international || {};
  const intlCurrencies = Array.isArray(international.currencies) ? international.currencies : [];
  const intlCountries = Array.isArray(international.countries) ? international.countries : [];
  const intlCodes = [...new Set(intlCurrencies.map((row) => String(row?.code || "").trim().toUpperCase()).filter((code) => /^[A-Z]{3}$/.test(code)))];
  const setIntlCurrency = (index, patch) =>
    updateDraft("international", { currencies: intlCurrencies.map((row, i) => (i === index ? { ...row, ...patch } : row)) });
  const setIntlCountry = (index, patch) =>
    updateDraft("international", { countries: intlCountries.map((row, i) => (i === index ? { ...row, ...patch } : row)) });
  const alertRoutes = fullAlertRoutes(talk.routes);
  const templatePicks = fullTemplatePicks(followups.templates);
  const followupSequence = sequenceOf(followups);
  const setSequenceHours = (index, value) =>
    updateDraft("followups", { sequence: followupSequence.map((step, i) => (i === index ? { afterHours: numberOrBlank(value) } : step)) });
  const templateValues = Object.fromEntries((templateCatalog.kinds || []).map((entry) => [entry.kind, entry.values || []]));
  const setAlertRoute = (type, patch) =>
    updateDraft("talk_to_expert", { routes: { ...alertRoutes, [type]: { ...alertRoutes[type], ...patch } } });
  const setTemplatePick = (kind, pick) => updateDraft("followups", { templates: { ...templatePicks, [kind]: pick } });

  const setOffer = (serviceKey, patch) => {
    const offers = { ...(addOns.offers || {}) };
    if (patch === null) offers[serviceKey] = null;
    else offers[serviceKey] = { service: "seo", fromPrice: 0, ...(offers[serviceKey] || {}), ...patch };
    updateDraft("add_ons", { offers });
  };

  return (
    <AdminLayout>
      <div className="relative flex flex-col gap-6 p-6">
        <AdminTopBar label="WhatsApp Sales Bot" />

        <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
            <div>
              <h1 className="text-3xl font-bold tracking-tight">WhatsApp sales bot</h1>
              <p className="mt-2 max-w-3xl text-muted-foreground">
                Prices, Talk to a human, links, follow-ups, refunds and switches of the WhatsApp sales flow. Every price the
                bot shows comes from the price table below (+ 18% GST). Each section saves on its own and applies within 30 seconds.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => void fetchSettings()} disabled={loadingSettings}>
                <RefreshCw className={`mr-2 h-4 w-4 ${loadingSettings ? "animate-spin" : ""}`} />
                Reload settings
              </Button>
            </div>
          </div>

          {loadingSettings && !drafts ? (
            <div className="flex items-center justify-center rounded-xl border bg-card p-10">
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
            </div>
          ) : null}

          {loadError ? (
            <WarningNote>
              <p className="font-medium">Could not load the settings.</p>
              <p>{loadError}</p>
            </WarningNote>
          ) : null}

          {drafts ? (
            <div className="space-y-6">
              {/* ---------------------------------------------------- price table */}
              <SectionCard
                title="Price table"
                icon={Tags}
                description="The bot picks a row from the service and what the lead described. Basic ≈ low + 15% of the range, Recommended ≈ high − 15% (rounded), unless you set them. All prices are before 18% GST."
                {...sectionProps("price_table", "the price table")}
                footerNote="Each row belongs to a service in Admin → Services, so renaming a service keeps its prices. Built-in row ids (web_business, store_basic, app_both, ...) are used by the bot's matching rules: keep the id when you change a row's prices."
              >
                <div className="flex justify-end gap-2">
                  <Button variant="outline" size="sm" onClick={() => setHistoryOpen((open) => !open)}>
                    <HistoryIcon className="mr-2 h-4 w-4" />
                    {historyOpen ? "Hide history" : "History"}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => openRowDialog(-1)}>
                    <Plus className="mr-2 h-4 w-4" />
                    Add row
                  </Button>
                </div>
                {priceLinks && !servicesKnown ? (
                  <WarningNote>
                    Admin → Services could not be read just now, so rows show their old service codes. Reload the page before you add or change rows.
                  </WarningNote>
                ) : null}
                {servicesWithoutRows.length ? (
                  <WarningNote>
                    <p className="font-medium">
                      {servicesWithoutRows.length === 1 ? "1 active service has no price row" : `${servicesWithoutRows.length} active services have no price row`}
                    </p>
                    <p className="mt-1">
                      The bot cannot price these: their proposals say “Budget: To be discussed” and no payment link is sent. Add at least one row for each.
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {servicesWithoutRows.map((service) => (
                        <Button
                          key={service.id}
                          variant="outline"
                          size="sm"
                          className="h-7 bg-background"
                          onClick={() => openRowDialog(-1, { serviceId: service.id })}
                        >
                          <Plus className="mr-1 h-3.5 w-3.5" />
                          {serviceLabel(service)}
                        </Button>
                      ))}
                    </div>
                  </WarningNote>
                ) : null}
                {rowsByOldCode ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 p-3 text-sm">
                    <p>
                      {rowsByOldCode === 1 ? "1 row is" : `${rowsByOldCode} rows are`} matched to a service by an old code, not by the
                      service itself. Link {rowsByOldCode === 1 ? "it" : "them"} so renaming a service never breaks its prices, then save.
                    </p>
                    <Button variant="outline" size="sm" onClick={linkRowsByService}>
                      <Link2 className="mr-2 h-4 w-4" />
                      Link to their services
                    </Button>
                  </div>
                ) : null}
                {rowsOnOffService ? (
                  <WarningNote>
                    {rowsOnOffService === 1 ? "1 row belongs" : `${rowsOnOffService} rows belong`} to {offServiceNames.join(", ")}, switched off in
                    Admin → Services, so the bot never offers {rowsOnOffService === 1 ? "it" : "them"}. Edit{" "}
                    {rowsOnOffService === 1 ? "it" : "each"} and pick the active service, then save.
                  </WarningNote>
                ) : null}
                {rowsWithoutService ? (
                  <WarningNote>
                    {rowsWithoutService === 1 ? "1 row has" : `${rowsWithoutService} rows have`} no service, so the bot never offers{" "}
                    {rowsWithoutService === 1 ? "it" : "them"}. Edit {rowsWithoutService === 1 ? "it" : "each"} and pick its service.
                  </WarningNote>
                ) : null}
                {historyOpen ? (
                  <div className="space-y-3 rounded-xl border p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-medium">Earlier price tables</p>
                        <p className="text-xs text-muted-foreground">
                          A copy is kept before every save, reset and restore (newest first). Restore puts one back.
                        </p>
                      </div>
                      <Button variant="ghost" size="sm" onClick={() => void fetchPriceVersions()} disabled={priceVersionsLoading}>
                        <RefreshCw className={`mr-2 h-4 w-4 ${priceVersionsLoading ? "animate-spin" : ""}`} />
                        Refresh
                      </Button>
                    </div>
                    {priceVersionsError ? <p className="text-sm text-red-600 dark:text-red-400">{priceVersionsError}</p> : null}
                    {priceVersionsLoading && !priceVersions.length ? (
                      <div className="flex justify-center py-4">
                        <Loader2 className="h-5 w-5 animate-spin text-primary" />
                      </div>
                    ) : null}
                    {!priceVersionsLoading && !priceVersionsError && !priceVersions.length ? (
                      <p className="text-sm text-muted-foreground">No copies yet. The first one is kept the next time the price table is saved.</p>
                    ) : null}
                    {priceVersions.length ? (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Kept on</TableHead>
                            <TableHead>Why</TableHead>
                            <TableHead className="text-right">Actions</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {priceVersions.map((version) => (
                            <TableRow key={version.id}>
                              <TableCell className="whitespace-nowrap">{formatDateTime(version.createdAt)}</TableCell>
                              <TableCell className="text-sm text-muted-foreground">{version.note || "—"}</TableCell>
                              <TableCell className="text-right">
                                <Button variant="outline" size="sm" onClick={() => askRestorePrice(version)} disabled={savingKey === "price_table"}>
                                  <RotateCcw className="mr-1 h-4 w-4" />
                                  Restore
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    ) : null}
                  </div>
                ) : null}
                <div className="rounded-xl border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Service</TableHead>
                        <TableHead>Scenario</TableHead>
                        <TableHead className="text-right">Range</TableHead>
                        <TableHead>Unit</TableHead>
                        <TableHead>Usual time</TableHead>
                        <TableHead className="text-right">Bot offers (Basic / Recommended)</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {priceRows.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                            No rows. Add at least one row before saving.
                          </TableCell>
                        </TableRow>
                      ) : (
                        priceRows.map((row, index) => {
                          const unchanged = savedRowsById[row.id] && sameJson(savedRowsById[row.id], row);
                          const offer = unchanged ? preview[row.id] : null;
                          const link = rowLinks[index] || { service: null, state: "none" };
                          return (
                            <TableRow key={`${row.id}-${index}`}>
                              <TableCell>
                                <div className="font-medium">
                                  {link.service ? serviceLabel(link.service) : PRICE_SERVICE_LABEL[row.service] || row.service || "No service"}
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono text-xs text-muted-foreground">{row.id}</span>
                                  {servicesKnown && link.state === "code" ? (
                                    <Badge variant="outline" className="border-amber-500/40 text-[10px] text-amber-700 dark:text-amber-300">
                                      old code
                                    </Badge>
                                  ) : null}
                                  {servicesKnown && (link.state === "none" || link.state === "missing") ? (
                                    <Badge variant="outline" className="border-red-500/40 text-[10px] text-red-700 dark:text-red-300">
                                      no service
                                    </Badge>
                                  ) : null}
                                </div>
                              </TableCell>
                              <TableCell className="max-w-xs">{row.scenario}</TableCell>
                              <TableCell className="whitespace-nowrap text-right">
                                {formatInr(row.low)} – {formatInr(row.high)}
                                {row.openEnded ? "+" : ""}
                              </TableCell>
                              <TableCell>{row.unit === "month" ? "a month" : "one time"}</TableCell>
                              <TableCell className="text-sm text-muted-foreground">{row.time || "—"}</TableCell>
                              <TableCell className="whitespace-nowrap text-right">
                                {offer ? (
                                  <span>
                                    {formatInr(offer.basic)} / {formatInr(offer.recommended)}
                                    {row.basic != null || row.recommended != null ? (
                                      <Badge variant="secondary" className="ml-2">set</Badge>
                                    ) : null}
                                  </span>
                                ) : (
                                  <span className="text-xs text-muted-foreground">Save to see</span>
                                )}
                              </TableCell>
                              <TableCell className="text-right">
                                <div className="flex justify-end gap-2">
                                  <Button variant="outline" size="sm" onClick={() => openRowDialog(index)}>
                                    <Pencil className="mr-1 h-4 w-4" />
                                    Edit
                                  </Button>
                                  <Button variant="outline" size="sm" onClick={() => askDeleteRow(index)}>
                                    <Trash2 className="h-4 w-4" />
                                    <span className="sr-only">Delete</span>
                                  </Button>
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        })
                      )}
                    </TableBody>
                  </Table>
                </div>
                {isDirty("price_table") ? (
                  <div className="flex justify-end">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => updateDraft("price_table", clone(saved.price_table))}
                    >
                      <Undo2 className="mr-2 h-4 w-4" />
                      Discard changes
                    </Button>
                  </div>
                ) : null}
              </SectionCard>

              {/* ---------------------------------------------------- talk to a human (setting key: talk_to_expert) */}
              <SectionCard
                title="Talk to a human"
                icon={MessageCircle}
                description="The WhatsApp number the lead's Talk to a human button opens, who gets the alert, and the ₹ amount from which every proposal alerts the team."
                {...sectionProps("talk_to_expert", "Talk to a human")}
              >
                <div className="grid gap-4 md:grid-cols-2">
                  <Field label="Who receives Talk to a human (WhatsApp number)" htmlFor="tte-number" hint="Digits with country code, e.g. 918447788703.">
                    <Input
                      id="tte-number"
                      value={talk.number || ""}
                      onChange={(event) => updateDraft("talk_to_expert", { number: event.target.value })}
                      placeholder="918447788703"
                    />
                  </Field>
                  <Field
                    label="High-value threshold (₹, before GST)"
                    htmlFor="tte-threshold"
                    hint="Proposals at or above this amount alert the team even without a tap, and show Talk to a human first."
                  >
                    <Input
                      id="tte-threshold"
                      type="number"
                      min="0"
                      step="1000"
                      value={numberOrBlank(talk.highValueThreshold)}
                      onChange={(event) => updateDraft("talk_to_expert", { highValueThreshold: numberOrBlank(event.target.value) })}
                    />
                  </Field>
                  <Field label="Alert WhatsApp numbers" htmlFor="tte-alert-phones" hint="One per line (or comma separated).">
                    <ListInput
                      id="tte-alert-phones"
                      value={talk.alertWhatsapp}
                      onChange={(list) => updateDraft("talk_to_expert", { alertWhatsapp: list })}
                      placeholder="918447788703"
                    />
                  </Field>
                  <Field label="Alert emails" htmlFor="tte-alert-emails" hint="One per line (or comma separated).">
                    <ListInput
                      id="tte-alert-emails"
                      value={talk.alertEmails}
                      onChange={(list) => updateDraft("talk_to_expert", { alertEmails: list })}
                      placeholder="team@example.com"
                    />
                  </Field>
                </div>
                <div className="space-y-3">
                  <div>
                    <p className="font-medium">Who gets which alert</p>
                    <p className="text-xs text-muted-foreground">
                      Leave both lists of an alert empty and it goes to the shared alert numbers and emails above. Fill either
                      one and only that alert&apos;s own lists are used. Test sends a clearly marked test alert to the alert as
                      saved: save your changes first.
                    </p>
                  </div>
                  <div className="grid gap-4 lg:grid-cols-2">
                    {ALERT_ROUTES.map((route) => {
                      const value = alertRoutes[route.value];
                      const shared = !value.whatsapp.length && !value.emails.length;
                      return (
                        <div key={route.value} className="space-y-3 rounded-lg border p-3">
                          <div className="flex items-start justify-between gap-3">
                            <div className="space-y-1">
                              <p className="flex items-center gap-2 text-sm font-medium">
                                {route.label}
                                {shared ? <Badge variant="secondary">Shared lists</Badge> : null}
                              </p>
                              <p className="text-xs text-muted-foreground">{route.hint}</p>
                            </div>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => void sendTestAlert(route.value, route.label)}
                              disabled={Boolean(testingAlert)}
                            >
                              {testingAlert === route.value ? (
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              ) : (
                                <Send className="mr-2 h-4 w-4" />
                              )}
                              Test
                            </Button>
                          </div>
                          <Field label="WhatsApp numbers" htmlFor={`tte-route-${route.value}-phones`}>
                            <ListInput
                              id={`tte-route-${route.value}-phones`}
                              rows={2}
                              value={value.whatsapp}
                              onChange={(list) => setAlertRoute(route.value, { whatsapp: list })}
                              placeholder="Empty: the shared numbers"
                            />
                          </Field>
                          <Field label="Emails" htmlFor={`tte-route-${route.value}-emails`}>
                            <ListInput
                              id={`tte-route-${route.value}-emails`}
                              rows={2}
                              value={value.emails}
                              onChange={(list) => setAlertRoute(route.value, { emails: list })}
                              placeholder="Empty: the shared emails"
                            />
                          </Field>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </SectionCard>

              {/* ---------------------------------------------------- links */}
              <SectionCard
                title="Links"
                icon={Link2}
                description="Links the bot can share in the chat."
                {...sectionProps("links", "the links")}
              >
                <div className="grid gap-4 md:grid-cols-2">
                  <Field
                    label="Client reviews link"
                    htmlFor="links-reviews"
                    hint="Leave empty and the bot never shares a reviews link."
                  >
                    <Input
                      id="links-reviews"
                      value={links.reviewsUrl || ""}
                      onChange={(event) => updateDraft("links", { reviewsUrl: event.target.value })}
                      placeholder="https://..."
                    />
                  </Field>
                  <Field
                    label="Expert signup path"
                    htmlFor="links-signup"
                    hint="Sent to people who write that they are an expert looking for work. A site path (starts with /) or an https link."
                  >
                    <Input
                      id="links-signup"
                      value={links.expertSignupPath || ""}
                      onChange={(event) => updateDraft("links", { expertSignupPath: event.target.value })}
                    />
                  </Field>
                </div>
                <Field
                  label="Sample work per service"
                  hint="Up to 3 per service, https links only. Sent with the reviews link when the client asks for reviews or past work (or, with the switch below off, once just before the pay link). Nothing is sent when both are empty."
                >
                  <SampleLinksEditor value={links.samples} onChange={(samples) => updateDraft("links", { samples })} />
                </Field>
                {/* round 4 (B1): nothing unasked before the pay link, nothing after it */}
                <SwitchRow
                  id="links-only-when-asked"
                  label="Send reviews and samples only when asked"
                  hint="On (default): the reviews link and samples go only when the client asks for them. Off: they also go once, just before the pay link."
                  checked={links.onlyWhenAsked !== false}
                  onCheckedChange={(checked) => updateDraft("links", { onlyWhenAsked: checked })}
                />
                <SwitchRow
                  id="links-after-pay-question"
                  label="Send “Any questions?” after the payment link"
                  hint="Off (default): nothing is sent after the payment message. On: “Any questions? I'm here.” with Talk to a human and View proposal."
                  checked={links.afterPayQuestion === true}
                  onCheckedChange={(checked) => updateDraft("links", { afterPayQuestion: checked })}
                />
                <WarningNote>
                  The reviews link must point to real client reviews only (for example your Google reviews page). Never link to
                  reviews that were written or edited by the team. Samples must be real work done through Catalance.
                </WarningNote>
              </SectionCard>

              {/* ---------------------------------------------------- follow-ups + refunds */}
              <div className="grid gap-6 xl:grid-cols-2">
                <SectionCard
                  title="Follow-ups"
                  icon={Timer}
                  description="Exactly 3 per lead, then never again. Each one invites the client to start the project (at the payment link step it carries the pay button). Never between 9pm and 9am, and never after a reply, “later” or STOP: a reply cancels the next one and later silence goes on with the ones left."
                  {...sectionProps("followups", "follow-ups")}
                  footerNote="The hours count from when the chat went quiet. Follow-ups planned before this change finish under the older rule."
                >
                  <div className="flex justify-end">
                    <Button variant="outline" size="sm" onClick={() => setFollowupsHistoryOpen((open) => !open)}>
                      <HistoryIcon className="mr-2 h-4 w-4" />
                      {followupsHistoryOpen ? "Hide history" : "History"}
                    </Button>
                  </div>
                  {followupsHistoryOpen ? (
                    <div className="space-y-2 rounded-lg border p-3">
                      <p className="text-xs text-muted-foreground">
                        A copy is kept before every save, reset and restore (newest first). Restore puts one back.
                      </p>
                      {followupsVersionsLoading ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : null}
                      {followupsVersionsError ? <p className="text-xs text-red-600">{followupsVersionsError}</p> : null}
                      {!followupsVersionsLoading && !followupsVersionsError && !followupsVersions.length ? (
                        <p className="text-xs text-muted-foreground">No saved copies yet.</p>
                      ) : null}
                      {followupsVersions.map((version) => (
                        <div key={version.id} className="flex items-center justify-between gap-2 text-sm">
                          <span>
                            {formatDateTime(version.createdAt)}
                            {version.note ? <span className="text-muted-foreground"> · {version.note}</span> : null}
                          </span>
                          <Button variant="outline" size="sm" onClick={() => askRestoreFollowups(version)} disabled={savingKey === "followups"}>
                            <RotateCcw className="mr-2 h-4 w-4" />
                            Restore
                          </Button>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <SwitchRow
                    id="followups-enabled"
                    label="Send follow-ups"
                    checked={followups.enabled}
                    onCheckedChange={(checked) => updateDraft("followups", { enabled: checked })}
                  />
                  <div className="space-y-2">
                    {followupSequence.map((step, index) => (
                      <div key={`followup-step-${index + 1}`} className="grid items-end gap-3 rounded-lg border p-3 md:grid-cols-[1fr_auto]">
                        <Field
                          label={`Follow-up ${index + 1}: hours after the chat went quiet`}
                          htmlFor={`followups-step-${index + 1}`}
                          hint={describeHours(step.afterHours) || "Whole hours, 1 to 336."}
                        >
                          <Input
                            id={`followups-step-${index + 1}`}
                            type="number"
                            min="1"
                            max="336"
                            value={numberOrBlank(step.afterHours)}
                            onChange={(event) => setSequenceHours(index, event.target.value)}
                          />
                        </Field>
                        <Button variant="link" size="sm" className="justify-start px-0" asChild>
                          <a href={`${BOT_CONTROL_MESSAGES_PATH}?messages=sales.followup_${index + 1}`}>Edit text</a>
                        </Button>
                      </div>
                    ))}
                  </div>
                  <Field
                    label="WhatsApp template name"
                    htmlFor="followups-template"
                    hint="An approved template (lowercase, digits, _). Leave empty to use the existing notification template. A template picked below wins for its message."
                  >
                    <Input
                      id="followups-template"
                      value={followups.templateName || ""}
                      onChange={(event) => updateDraft("followups", { templateName: event.target.value })}
                      placeholder="catalance_notification_v2"
                    />
                  </Field>
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-medium">Templates outside the 24-hour window</p>
                        <p className="text-xs text-muted-foreground">
                          Approved templates from WhatsApp. Each goes out in its own language. Default: the template name
                          above, else the notification template.
                        </p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void fetchTemplates()}
                        disabled={templateCatalog.loading}
                      >
                        <RefreshCw className={`mr-2 h-4 w-4 ${templateCatalog.loading ? "animate-spin" : ""}`} />
                        Refresh
                      </Button>
                    </div>
                    {templateCatalog.loaded && !templateCatalog.ok ? <WarningNote>{templateCatalog.message}</WarningNote> : null}
                    {templateCatalog.loaded && templateCatalog.ok && !templateCatalog.list.length ? (
                      <p className="text-xs text-muted-foreground">WhatsApp has no approved templates for this number yet.</p>
                    ) : null}
                    {TEMPLATE_KINDS.map((kind) => (
                      <TemplatePicker
                        key={kind.value}
                        kind={kind}
                        pick={templatePicks[kind.value]}
                        catalog={templateCatalog}
                        values={templateValues[kind.value] || []}
                        onChange={(pick) => setTemplatePick(kind.value, pick)}
                      />
                    ))}
                  </div>
                </SectionCard>

                <SectionCard
                  title="Refunds"
                  icon={Undo2}
                  description="If no expert accepts: round 2 of experts and a lead update, then an internal team member, then the project manager is told, then the 20% refund starts. Hours count from when the first experts were invited."
                  {...sectionProps("refunds", "refunds")}
                >
                  <div className="flex justify-end">
                    <Button variant="outline" size="sm" onClick={() => setRefundsHistoryOpen((open) => !open)}>
                      <HistoryIcon className="mr-2 h-4 w-4" />
                      {refundsHistoryOpen ? "Hide history" : "History"}
                    </Button>
                  </div>
                  {refundsHistoryOpen ? (
                    <div className="space-y-2 rounded-lg border p-3">
                      <p className="text-xs text-muted-foreground">
                        A copy is kept before every save, reset and restore (newest first). Restore puts one back.
                      </p>
                      {refundsVersionsLoading ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : null}
                      {refundsVersionsError ? <p className="text-xs text-red-600">{refundsVersionsError}</p> : null}
                      {!refundsVersionsLoading && !refundsVersionsError && !refundsVersions.length ? (
                        <p className="text-xs text-muted-foreground">No saved copies yet.</p>
                      ) : null}
                      {refundsVersions.map((version) => (
                        <div key={version.id} className="flex items-center justify-between gap-2 text-sm">
                          <span>
                            {formatDateTime(version.createdAt)}
                            {version.note ? <span className="text-muted-foreground"> · {version.note}</span> : null}
                          </span>
                          <Button variant="outline" size="sm" onClick={() => askRestoreRefunds(version)} disabled={savingKey === "refunds"}>
                            <RotateCcw className="mr-2 h-4 w-4" />
                            Restore
                          </Button>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <SwitchRow
                    id="refunds-auto"
                    label="Refund automatically when no expert accepts"
                    hint="Off: the refund waits in the prepayments list below for your approval."
                    checked={refunds.autoRefundNoAccept}
                    onCheckedChange={(checked) => updateDraft("refunds", { autoRefundNoAccept: checked })}
                  />
                  {refunds.autoRefundNoAccept ? (
                    <WarningNote>
                      Automatic refunds send money back through Razorpay with no human check. Keep this off unless you are sure the
                      expert matching works well.
                    </WarningNote>
                  ) : null}
                  <div className="grid gap-4 md:grid-cols-2">
                    <Field label="Round 2 and the lead update after (hours)" htmlFor="refunds-update" hint="Default 24.">
                      <Input
                        id="refunds-update"
                        type="number"
                        min="1"
                        value={numberOrBlank(refunds.noAcceptUpdateHours)}
                        onChange={(event) => updateDraft("refunds", { noAcceptUpdateHours: numberOrBlank(event.target.value) })}
                      />
                    </Field>
                    <Field
                      label="Experts in round 2"
                      htmlFor="refunds-round2"
                      hint="The next best experts invited at round 2 (0 to 5, default 4; 0 = no round 2). A project has at most 5 open invites."
                    >
                      <Input
                        id="refunds-round2"
                        type="number"
                        min="0"
                        max="5"
                        value={numberOrBlank(refunds.round2Experts)}
                        onChange={(event) => updateDraft("refunds", { round2Experts: numberOrBlank(event.target.value) })}
                      />
                    </Field>
                    <Field
                      label="Invite an internal team member after (hours)"
                      htmlFor="refunds-internal"
                      hint="One approved expert from the internal team list (default 36; 0 = off). Kept between round 2 and the refund."
                    >
                      <Input
                        id="refunds-internal"
                        type="number"
                        min="0"
                        value={numberOrBlank(refunds.internalAfterHours)}
                        onChange={(event) => updateDraft("refunds", { internalAfterHours: numberOrBlank(event.target.value) })}
                      />
                    </Field>
                    <Field
                      label="Tell the project manager after (hours)"
                      htmlFor="refunds-pm"
                      hint="The project's manager (else the one set per service) gets WhatsApp, email and a dashboard notice; the team is alerted too (default 42; 0 = off)."
                    >
                      <Input
                        id="refunds-pm"
                        type="number"
                        min="0"
                        value={numberOrBlank(refunds.pmAfterHours)}
                        onChange={(event) => updateDraft("refunds", { pmAfterHours: numberOrBlank(event.target.value) })}
                      />
                    </Field>
                    <Field
                      label="Start the refund after (hours)"
                      htmlFor="refunds-refund"
                      hint="Default 48. The bot's “full refund in … hours” answers say this number."
                    >
                      <Input
                        id="refunds-refund"
                        type="number"
                        min="1"
                        value={numberOrBlank(refunds.noAcceptRefundHours)}
                        onChange={(event) => updateDraft("refunds", { noAcceptRefundHours: numberOrBlank(event.target.value) })}
                      />
                    </Field>
                  </div>
                  <SwitchRow
                    id="refunds-expire"
                    label="Free unanswered round-1 invites at round 2"
                    hint="The first experts who did not answer see “This invite expired: it was not answered within … hours”, so the next experts can be invited."
                    checked={refunds.expireUnansweredAtRound2 !== false}
                    onCheckedChange={(checked) => updateDraft("refunds", { expireUnansweredAtRound2: checked })}
                  />
                </SectionCard>
              </div>

              {/* ---------------------------------------------------- company */}
              <SectionCard
                title="Company details"
                icon={Building2}
                description="The only source of the company details: the payment receipt email, the website invoice PDF, the Razorpay payment name and the bot's answers about the company. Empty fields are left out."
                {...sectionProps("company", "company details")}
              >
                <div className="grid gap-4 md:grid-cols-2">
                  <Field label="Legal name" htmlFor="company-name">
                    <Input
                      id="company-name"
                      value={company.legalName || ""}
                      onChange={(event) => updateDraft("company", { legalName: event.target.value })}
                    />
                  </Field>
                  <Field label="GSTIN" htmlFor="company-gstin" hint="15 characters, e.g. 07ABCDE1234F1Z5.">
                    <Input
                      id="company-gstin"
                      value={company.gstin || ""}
                      onChange={(event) => updateDraft("company", { gstin: event.target.value.toUpperCase() })}
                    />
                  </Field>
                  <Field
                    label="Address"
                    htmlFor="company-address"
                    className="md:col-span-2"
                    hint="The bot gives this address when a client asks who you are or where you are. Empty: it does not name a place."
                  >
                    <Textarea
                      id="company-address"
                      rows={2}
                      value={company.address || ""}
                      onChange={(event) => updateDraft("company", { address: event.target.value })}
                    />
                  </Field>
                  <Field label="Invoice from email" htmlFor="company-email" hint="Optional. Replies to the receipt email go here.">
                    <Input
                      id="company-email"
                      type="email"
                      value={company.invoiceFromEmail || ""}
                      onChange={(event) => updateDraft("company", { invoiceFromEmail: event.target.value })}
                    />
                  </Field>
                </div>
              </SectionCard>

              {/* ---------------------------------------------------- round 8 (B4): international clients */}
              <SectionCard
                title="International clients"
                icon={Globe}
                description="A client outside India sees prices in their own currency at the rate you set here, and still pays in rupees (INR) through Razorpay. Outside India means a WhatsApp number that does not start with +91, or a client who says their country or currency. Only new chats and new quotes use this. Old projects and payments never change."
                {...sectionProps("international", "international clients")}
              >
                <div className="flex justify-end">
                  <Button variant="outline" size="sm" onClick={() => setIntlHistoryOpen((open) => !open)}>
                    <HistoryIcon className="mr-2 h-4 w-4" />
                    {intlHistoryOpen ? "Hide history" : "History"}
                  </Button>
                </div>
                {intlHistoryOpen ? (
                  <div className="space-y-2 rounded-lg border p-3">
                    <p className="text-xs text-muted-foreground">
                      A copy is kept before every save, reset and restore (newest first). Restore puts one back.
                    </p>
                    {intlVersionsLoading ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : null}
                    {intlVersionsError ? <p className="text-xs text-red-600">{intlVersionsError}</p> : null}
                    {!intlVersionsLoading && !intlVersionsError && !intlVersions.length ? (
                      <p className="text-xs text-muted-foreground">No saved copies yet.</p>
                    ) : null}
                    {intlVersions.map((version) => (
                      <div key={version.id} className="flex items-center justify-between gap-2 text-sm">
                        <span>
                          {formatDateTime(version.createdAt)}
                          {version.note ? <span className="text-muted-foreground"> · {version.note}</span> : null}
                        </span>
                        <Button variant="outline" size="sm" onClick={() => askRestoreInternational(version)} disabled={savingKey === "international"}>
                          <RotateCcw className="mr-2 h-4 w-4" />
                          Restore
                        </Button>
                      </div>
                    ))}
                  </div>
                ) : null}

                <div className="space-y-2">
                  <Label>Currencies</Label>
                  <p className="text-xs text-muted-foreground">
                    Rate: how many rupees 1 unit is worth, for example 1 AED = ₹22.70. Update it when the exchange rate moves. A currency
                    with no rate is not shown, and the client sees rupees only. Local prices are rounded to the nearest step you pick. The client always pays the rupee amount.
                  </p>
                  <div className="rounded-xl border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Code</TableHead>
                          <TableHead>Symbol</TableHead>
                          <TableHead>1 unit = ₹</TableHead>
                          <TableHead>Round to</TableHead>
                          <TableHead className="text-right">Remove</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {intlCurrencies.length ? (
                          intlCurrencies.map((row, index) => (
                            <TableRow key={`currency-${index}`}>
                              <TableCell>
                                <Input
                                  aria-label="Currency code"
                                  className="w-24"
                                  maxLength={3}
                                  placeholder="AED"
                                  value={row?.code || ""}
                                  onChange={(event) => setIntlCurrency(index, { code: event.target.value.toUpperCase() })}
                                />
                              </TableCell>
                              <TableCell>
                                <Input
                                  aria-label="Currency symbol"
                                  className="w-24"
                                  maxLength={6}
                                  placeholder="$"
                                  value={row?.symbol || ""}
                                  onChange={(event) => setIntlCurrency(index, { symbol: event.target.value })}
                                />
                              </TableCell>
                              <TableCell>
                                <Input
                                  aria-label="Rupees for 1 unit"
                                  className="w-32"
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  placeholder="Not set"
                                  value={row?.rate ?? ""}
                                  onChange={(event) => setIntlCurrency(index, { rate: event.target.value === "" ? null : event.target.value })}
                                />
                              </TableCell>
                              <TableCell>
                                <Select value={String(row?.roundTo ?? 1)} onValueChange={(value) => setIntlCurrency(index, { roundTo: Number(value) })}>
                                  <SelectTrigger className="w-36" aria-label="Round to">{/* round 8 (browser): "Nearest 10" was cut off */}
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {[1, 5, 10, 50, 100].map((step) => (
                                      <SelectItem key={step} value={String(step)}>
                                        {step === 1 ? "Whole unit" : `Nearest ${step}`}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </TableCell>
                              <TableCell className="text-right">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => updateDraft("international", { currencies: intlCurrencies.filter((_, i) => i !== index) })}
                                >
                                  <Trash2 className="h-4 w-4" />
                                  <span className="sr-only">Remove currency</span>
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))
                        ) : (
                          <TableRow>
                            <TableCell colSpan={5} className="text-sm text-muted-foreground">
                              No currencies. Every client sees rupees only.
                            </TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={intlCurrencies.length >= 20}
                    onClick={() => updateDraft("international", { currencies: [...intlCurrencies, { code: "", symbol: "", rate: null, roundTo: 1 }] })}
                  >
                    <Plus className="mr-2 h-4 w-4" />
                    Add a currency
                  </Button>
                </div>

                <div className="space-y-2">
                  <Label>Countries</Label>
                  <p className="text-xs text-muted-foreground">
                    Which currency a WhatsApp number shows, by its calling code (971 for the UAE). Place names are words that mean this
                    country when the client writes them, like Dubai or UAE, one per line. A number from a country not listed here sees
                    rupees only.
                  </p>
                  <div className="space-y-3">
                    {intlCountries.map((row, index) => (
                      <div key={`country-${index}`} className="grid gap-3 rounded-lg border p-3 md:grid-cols-[7rem_9rem_1fr_1fr_auto]">
                        <Field label="Calling code" htmlFor={`intl-code-${index}`}>
                          <Input
                            id={`intl-code-${index}`}
                            inputMode="numeric"
                            maxLength={5}
                            placeholder="971"
                            value={row?.callingCode ?? ""}
                            onChange={(event) => setIntlCountry(index, { callingCode: event.target.value.replace(/[^\d]/g, "") })}
                          />
                        </Field>
                        <Field label="Currency" htmlFor={`intl-currency-${index}`}>
                          <Select value={row?.currency || ""} onValueChange={(value) => setIntlCountry(index, { currency: value })}>
                            <SelectTrigger id={`intl-currency-${index}`}>
                              <SelectValue placeholder="Pick one" />
                            </SelectTrigger>
                            <SelectContent>
                              {(row?.currency && !intlCodes.includes(row.currency) ? [row.currency, ...intlCodes] : intlCodes).map((code) => (
                                <SelectItem key={code} value={code}>
                                  {code}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                        <Field label="Country name" htmlFor={`intl-name-${index}`}>
                          <Input
                            id={`intl-name-${index}`}
                            maxLength={60}
                            value={row?.name || ""}
                            onChange={(event) => setIntlCountry(index, { name: event.target.value })}
                          />
                        </Field>
                        <Field label="Place names" htmlFor={`intl-words-${index}`}>
                          <ListInput
                            id={`intl-words-${index}`}
                            rows={2}
                            placeholder={"dubai\nuae"}
                            value={row?.words}
                            onChange={(words) => setIntlCountry(index, { words })}
                          />
                        </Field>
                        <div className="flex items-end">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => updateDraft("international", { countries: intlCountries.filter((_, i) => i !== index) })}
                          >
                            <Trash2 className="h-4 w-4" />
                            <span className="sr-only">Remove country</span>
                          </Button>
                        </div>
                      </div>
                    ))}
                    {!intlCountries.length ? <p className="text-sm text-muted-foreground">No countries. Every client sees rupees only.</p> : null}
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={intlCountries.length >= 60}
                    onClick={() =>
                      updateDraft("international", { countries: [...intlCountries, { callingCode: "", currency: intlCodes[0] || "", name: "", words: [] }] })
                    }
                  >
                    <Plus className="mr-2 h-4 w-4" />
                    Add a country
                  </Button>
                </div>

                <SwitchRow
                  id="intl-no-gst"
                  label="No GST for clients outside India (export of services, LUT in place)"
                  hint="On: a new project for a client outside India is billed without GST, and the price, proposal, payment links and receipt say “No GST: export of services”. The choice is kept with the project, so later payments follow it. Off: every client pays 18% GST."
                  checked={international.noGstExport}
                  onCheckedChange={(checked) => updateDraft("international", { noGstExport: checked })}
                />
                {international.noGstExport ? (
                  <WarningNote>
                    Turn this on only after your accountant confirms the LUT (Letter of Undertaking) is filed for this year. Without it,
                    GST is still due on these payments.
                  </WarningNote>
                ) : null}
                <SwitchRow
                  id="intl-cards"
                  label="International cards are on in Razorpay"
                  hint="This only changes what the bot says. On: the bot tells clients outside India they can pay by card. Off: it offers Talk to a human. Turn international payments on in the Razorpay dashboard first."
                  checked={international.internationalCards}
                  onCheckedChange={(checked) => updateDraft("international", { internationalCards: checked })}
                />
              </SectionCard>

              {/* ---------------------------------------------------- add-ons */}
              <SectionCard
                title="Add-ons"
                icon={Sparkles}
                description="One gentle offer, only after the 20% is paid: “Many businesses also add [service] from ₹[price]. Want me to add it?” Once, never again after a no."
                {...sectionProps("add_ons", "add-ons")}
              >
                <SwitchRow
                  id="addons-enabled"
                  label="Offer an add-on after payment"
                  checked={addOns.enabled}
                  onCheckedChange={(checked) => updateDraft("add_ons", { enabled: checked })}
                />
                <div className="rounded-xl border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Lead bought</TableHead>
                        <TableHead>Offer</TableHead>
                        <TableHead>From price (₹)</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {SALES_SERVICES.map((service) => {
                        const offer = addOns.offers?.[service.value] || null;
                        const target = SALES_SERVICES.find((s) => s.value === offer?.service);
                        const tableLow = target ? lowestByPriceService[target.priceService] : undefined;
                        return (
                          <TableRow key={service.value}>
                            <TableCell className="font-medium">{service.label}</TableCell>
                            <TableCell>
                              <Select
                                value={offer?.service || "none"}
                                onValueChange={(value) => setOffer(service.value, value === "none" ? null : { service: value })}
                              >
                                <SelectTrigger className="w-48">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="none">No add-on</SelectItem>
                                  {SALES_SERVICES.filter((s) => s.value !== service.value).map((s) => (
                                    <SelectItem key={s.value} value={s.value}>
                                      {s.label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </TableCell>
                            <TableCell>
                              {offer ? (
                                <div className="space-y-1">
                                  <Input
                                    type="number"
                                    min="0"
                                    className="w-36"
                                    value={numberOrBlank(offer.fromPrice)}
                                    onChange={(event) => setOffer(service.value, { fromPrice: numberOrBlank(event.target.value) })}
                                  />
                                  {tableLow !== undefined && Number(offer.fromPrice) !== tableLow ? (
                                    <p className="text-xs text-amber-700 dark:text-amber-300">
                                      Price table starts at {formatInr(tableLow)}
                                    </p>
                                  ) : null}
                                </div>
                              ) : (
                                <span className="text-sm text-muted-foreground">—</span>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </SectionCard>

              {/* ---------------------------------------------------- inspiration */}
              <SectionCard
                title="Inspiration links"
                icon={Sparkles}
                description="The bot searches the web for 3 references that fit the lead's business, checks they open, and shares them as inspiration (never as our work)."
                {...sectionProps("inspiration", "inspiration")}
                onSave={() => {
                  if (fallbackError) {
                    toast.error("Fix the fallback links JSON first");
                    return;
                  }
                  void saveSection("inspiration");
                }}
              >
                <SwitchRow
                  id="inspiration-enabled"
                  label="Share inspiration links"
                  checked={inspiration.enabled}
                  onCheckedChange={(checked) => updateDraft("inspiration", { enabled: checked })}
                />
                <div className="grid gap-4 md:grid-cols-2">
                  <Field label="Search model (optional)" htmlFor="inspiration-model" hint="Empty = the default model.">
                    <Input
                      id="inspiration-model"
                      value={inspiration.searchModel || ""}
                      onChange={(event) => updateDraft("inspiration", { searchModel: event.target.value })}
                    />
                  </Field>
                  <Field label="Blocked domains" htmlFor="inspiration-blocked" hint="One per line, e.g. example.com.">
                    <ListInput
                      id="inspiration-blocked"
                      value={inspiration.blockedDomains}
                      onChange={(list) => updateDraft("inspiration", { blockedDomains: list })}
                    />
                  </Field>
                  <Field
                    label="Fallback links (JSON, advanced)"
                    htmlFor="inspiration-fallback"
                    className="md:col-span-2"
                    hint={'Used when the web search finds nothing: { "website:restaurant": [{ "url": "https://...", "title": "...", "line": "..." }], "logo": [...] }'}
                  >
                    <Textarea
                      id="inspiration-fallback"
                      rows={5}
                      className="font-mono text-xs"
                      value={fallbackText}
                      onChange={(event) => onFallbackChange(event.target.value)}
                    />
                    {fallbackError ? <p className="text-xs text-red-600">{fallbackError}</p> : null}
                  </Field>
                </div>
              </SectionCard>

              {/* ---------------------------------------------------- flow switches */}
              <SectionCard
                title="Flow switches"
                icon={SlidersHorizontal}
                description="How the conversation and the hand-off behave."
                {...sectionProps("flow", "flow switches")}
              >
                <div className="grid gap-3 md:grid-cols-2">
                  <SwitchRow
                    id="flow-marketplace"
                    label="Show WhatsApp projects on the marketplace"
                    hint="Off (default): the project is only sent to the experts the lead chooses."
                    checked={flow.marketplacePublic}
                    onCheckedChange={(checked) => updateDraft("flow", { marketplacePublic: checked })}
                  />
                  <SwitchRow
                    id="flow-autohire"
                    label="Hire the first expert who accepts"
                    hint="On: the first acceptance is hired at once. Off: the lead picks."
                    checked={flow.autoHireFirstAcceptance}
                    onCheckedChange={(checked) => updateDraft("flow", { autoHireFirstAcceptance: checked })}
                  />
                  <SwitchRow
                    id="flow-judge"
                    label="AI check of AI-written replies"
                    hint="Every AI-written message is checked by a second AI before it is sent (rules always run)."
                    checked={flow.aiJudge}
                    onCheckedChange={(checked) => updateDraft("flow", { aiJudge: checked })}
                  />
                </div>
                <div className="grid gap-4 md:grid-cols-4">
                  <Field label="Min questions" htmlFor="flow-min">
                    <Input
                      id="flow-min"
                      type="number"
                      min="0"
                      max="10"
                      value={numberOrBlank(flow.minQuestions)}
                      onChange={(event) => updateDraft("flow", { minQuestions: numberOrBlank(event.target.value) })}
                    />
                  </Field>
                  <Field label="Max questions" htmlFor="flow-max">
                    <Input
                      id="flow-max"
                      type="number"
                      min="1"
                      max="10"
                      value={numberOrBlank(flow.maxQuestions)}
                      onChange={(event) => updateDraft("flow", { maxQuestions: numberOrBlank(event.target.value) })}
                    />
                  </Field>
                  <Field label="Planner model (optional)" htmlFor="flow-planner">
                    <Input
                      id="flow-planner"
                      value={flow.plannerModel || ""}
                      onChange={(event) => updateDraft("flow", { plannerModel: event.target.value })}
                    />
                  </Field>
                  <Field label="Judge model (optional)" htmlFor="flow-judge-model">
                    <Input
                      id="flow-judge-model"
                      value={flow.judgeModel || ""}
                      onChange={(event) => updateDraft("flow", { judgeModel: event.target.value })}
                    />
                  </Field>
                </div>
              </SectionCard>
            </div>
          ) : null}

          {/* ------------------------------------------------------ recent leads */}
          <Card>
            <CardHeader>
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div className="space-y-1">
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <Users className="h-5 w-5 text-primary" />
                    Recent leads
                  </CardTitle>
                  <CardDescription>
                    {leadsLoading ? "Loading..." : `${leads.length} of ${leadsTotal} leads. Click a lead to see its events.`}
                  </CardDescription>
                </div>
                <Button variant="outline" size="sm" onClick={() => void fetchLeads()} disabled={leadsLoading}>
                  <RefreshCw className={`mr-2 h-4 w-4 ${leadsLoading ? "animate-spin" : ""}`} />
                  Refresh
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
                <div className="relative w-full lg:max-w-sm">
                  <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                  <Input
                    value={leadSearch}
                    onChange={(event) => setLeadSearch(event.target.value)}
                    placeholder="Search phone, name or business"
                    className="pl-9"
                  />
                </div>
                <Select value={leadStage} onValueChange={setLeadStage}>
                  <SelectTrigger className="w-44">
                    <SelectValue placeholder="Stage" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All stages</SelectItem>
                    {LEAD_STAGES.map((stage) => (
                      <SelectItem key={stage} value={stage}>
                        {stage}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={leadLimit} onValueChange={setLeadLimit}>
                  <SelectTrigger className="w-32">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {["25", "50", "100", "200"].map((n) => (
                      <SelectItem key={n} value={n}>
                        {n} rows
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="rounded-xl border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Stage</TableHead>
                      <TableHead>Name</TableHead>
                      <TableHead>Phone</TableHead>
                      <TableHead>Service</TableHead>
                      <TableHead>Business</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead className="text-center">Ad</TableHead>
                      <TableHead>Last message</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {leadsLoading && leads.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={8} className="py-8 text-center">
                          <Loader2 className="mx-auto h-6 w-6 animate-spin text-primary" />
                        </TableCell>
                      </TableRow>
                    ) : leads.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                          No leads match.
                        </TableCell>
                      </TableRow>
                    ) : (
                      leads.map((lead) => (
                        <TableRow key={lead.id} className="cursor-pointer" onClick={() => void openLead(lead)}>
                          <TableCell>
                            <Badge variant="secondary">{lead.stage}</Badge>
                          </TableCell>
                          <TableCell className="font-medium">{lead.displayName || "—"}</TableCell>
                          <TableCell className="font-mono text-xs">{lead.phone}</TableCell>
                          <TableCell>
                            {(lead.services || []).map((s) => SALES_SERVICE_LABEL[s] || s).join(" + ") || "—"}
                          </TableCell>
                          <TableCell>
                            <div>{lead.businessName || lead.businessText || lead.business || "—"}</div>
                            {lead.businessName && (lead.businessText || lead.business) ? (
                              <div className="text-xs text-muted-foreground">{lead.businessText || lead.business}</div>
                            ) : null}
                          </TableCell>
                          <TableCell className="text-right">{formatInr(lead.amount)}</TableCell>
                          <TableCell className="text-center">
                            {lead.ad?.headline ? (
                              <div className="mx-auto max-w-56 space-y-1 text-left">
                                <div className="line-clamp-2 text-sm font-medium" title={lead.ad.headline}>
                                  {lead.ad.headline}
                                </div>
                                {safeHttpUrl(lead.ad.sourceUrl) ? (
                                  <a
                                    href={safeHttpUrl(lead.ad.sourceUrl)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(event) => event.stopPropagation()}
                                    className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                                  >
                                    <ExternalLink className="h-3 w-3" />
                                    Open ad
                                  </a>
                                ) : null}
                              </div>
                            ) : lead.adClick ? (
                              <Badge className="border-0 bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400">Yes</Badge>
                            ) : (
                              <span className="text-sm text-muted-foreground">No</span>
                            )}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-sm">{formatDateTime(lead.lastMessageAt)}</TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          {/* ------------------------------------------------------ prepayments */}
          <Card>
            <CardHeader>
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div className="space-y-1">
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <CreditCard className="h-5 w-5 text-primary" />
                    20% prepayments
                  </CardTitle>
                  <CardDescription>
                    Payments made on WhatsApp before an expert is hired. They are applied to the project when the lead hires.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Select value={prepaymentStatus} onValueChange={setPrepaymentStatus}>
                    <SelectTrigger className="w-48">
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All statuses</SelectItem>
                      {PREPAYMENT_STATUSES.map((status) => (
                        <SelectItem key={status} value={status}>
                          {status}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button variant="outline" size="sm" onClick={() => void fetchPrepayments()} disabled={prepaymentsLoading}>
                    <RefreshCw className={`mr-2 h-4 w-4 ${prepaymentsLoading ? "animate-spin" : ""}`} />
                    Refresh
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {prepaymentsError ? <WarningNote>{prepaymentsError}</WarningNote> : null}
              <div className="overflow-x-auto rounded-xl border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Created</TableHead>
                      <TableHead>Phone</TableHead>
                      <TableHead>Project</TableHead>
                      <TableHead className="text-right">Price</TableHead>
                      <TableHead className="text-right">20% + GST</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Paid</TableHead>
                      <TableHead>Applied</TableHead>
                      <TableHead>Refund</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {prepaymentsLoading && prepayments.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={10} className="py-8 text-center">
                          <Loader2 className="mx-auto h-6 w-6 animate-spin text-primary" />
                        </TableCell>
                      </TableRow>
                    ) : prepayments.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={10} className="py-8 text-center text-muted-foreground">
                          No prepayments.
                        </TableCell>
                      </TableRow>
                    ) : (
                      prepayments.map((p) => (
                        <TableRow key={p.id}>
                          <TableCell className="whitespace-nowrap text-sm">{formatDateTime(p.createdAt)}</TableCell>
                          <TableCell className="font-mono text-xs">{p.phone || "—"}</TableCell>
                          <TableCell className="max-w-[10rem] truncate font-mono text-xs" title={p.projectId}>
                            {p.projectId || "—"}
                          </TableCell>
                          <TableCell className="text-right">{formatInr(p.clientPrice)}</TableCell>
                          <TableCell className="whitespace-nowrap text-right">
                            <div className="font-medium">{formatInr(p.totalAmount)}</div>
                            <div className="text-xs text-muted-foreground">
                              {formatInr(p.baseAmount)} + {formatInr(p.gstAmount)} GST
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge className={STATUS_BADGE[p.status] || ""} variant={STATUS_BADGE[p.status] ? "default" : "secondary"}>
                              {p.status}
                            </Badge>
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-sm">{formatDateTime(p.paidAt)}</TableCell>
                          <TableCell className="whitespace-nowrap text-sm">{formatDateTime(p.appliedAt)}</TableCell>
                          <TableCell className="whitespace-nowrap text-sm">
                            {p.refundedAt ? (
                              <span>Refunded {formatDateTime(p.refundedAt)}</span>
                            ) : p.refundRequestedAt ? (
                              <span>Requested {formatDateTime(p.refundRequestedAt)}</span>
                            ) : (
                              "—"
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex justify-end gap-2">
                              {RECHECK_STATUSES.has(p.status) ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => void recheckPrepayment(p)}
                                  disabled={recheckingId === p.id}
                                >
                                  {recheckingId === p.id ? (
                                    <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                                  ) : (
                                    <RefreshCw className="mr-1 h-4 w-4" />
                                  )}
                                  Recheck
                                </Button>
                              ) : null}
                              {REFUNDABLE_STATUSES.has(p.status) ? (
                                <Button variant="destructive" size="sm" onClick={() => askRefund(p)}>
                                  Approve refund
                                </Button>
                              ) : null}
                            </div>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* -------------------------------------------------------- price row dialog */}
      <Dialog open={rowDialogOpen} onOpenChange={setRowDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editingIndex >= 0 ? "Edit price row" : "Add price row"}</DialogTitle>
            <DialogDescription>
              Prices in whole rupees, before GST. Leave Basic and Recommended empty to let the bot compute them from the range. Premium is never computed: it is offered only when you fill it in.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2 md:grid-cols-2">
            <Field
              label="Row id"
              htmlFor="row-id"
              hint={BUILT_IN_ROW_IDS.has(rowForm.id) ? "Built-in id: the bot's matching rules use it." : "Letters, digits, _ and -."}
            >
              <Input
                id="row-id"
                value={rowForm.id}
                onChange={(event) => setRowForm((form) => ({ ...form, id: event.target.value }))}
                placeholder="web_business"
              />
            </Field>
            <Field
              label="Service"
              htmlFor="row-service"
              hint={servicesKnown ? "From Admin → Services. The row stays with this service when it is renamed." : undefined}
            >
              {servicesKnown ? (
                <Select
                  value={rowForm.serviceId || ""}
                  onValueChange={(value) =>
                    setRowForm((form) => ({
                      ...form,
                      serviceId: value,
                      service: value === form.originalServiceId ? form.originalService : groupFor(value, form.originalService),
                    }))
                  }
                >
                  <SelectTrigger id="row-service">
                    <SelectValue placeholder="Pick a service" />
                  </SelectTrigger>
                  <SelectContent>
                    {linkServices.map((service) => (
                      <SelectItem key={service.id} value={service.id}>
                        {serviceLabel(service)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Select value={rowForm.service} onValueChange={(value) => setRowForm((form) => ({ ...form, service: value }))}>
                  <SelectTrigger id="row-service">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PRICE_SERVICES.map((service) => (
                      <SelectItem key={service.value} value={service.value}>
                        {service.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
            <Field label="Scenario" htmlFor="row-scenario" className="md:col-span-2">
              <Input
                id="row-scenario"
                value={rowForm.scenario}
                onChange={(event) => setRowForm((form) => ({ ...form, scenario: event.target.value }))}
                placeholder="Business website, 5 to 8 pages"
              />
            </Field>
            <Field label="Low (₹)" htmlFor="row-low">
              <Input
                id="row-low"
                type="number"
                min="0"
                value={rowForm.low}
                onChange={(event) => setRowForm((form) => ({ ...form, low: event.target.value }))}
              />
            </Field>
            <Field label="High (₹)" htmlFor="row-high">
              <Input
                id="row-high"
                type="number"
                min="0"
                value={rowForm.high}
                onChange={(event) => setRowForm((form) => ({ ...form, high: event.target.value }))}
              />
            </Field>
            <Field label="Unit" htmlFor="row-unit">
              <Select value={rowForm.unit} onValueChange={(value) => setRowForm((form) => ({ ...form, unit: value }))}>
                <SelectTrigger id="row-unit">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="one_time">One time</SelectItem>
                  <SelectItem value="month">A month</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Usual time" htmlFor="row-time">
              <Input
                id="row-time"
                value={rowForm.time}
                onChange={(event) => setRowForm((form) => ({ ...form, time: event.target.value }))}
                placeholder="2 to 3 weeks"
              />
            </Field>
            <Field label="Basic (₹, optional)" htmlFor="row-basic">
              <Input
                id="row-basic"
                type="number"
                min="0"
                value={rowForm.basic}
                onChange={(event) => setRowForm((form) => ({ ...form, basic: event.target.value }))}
                placeholder="computed"
              />
            </Field>
            <Field label="Recommended (₹, optional)" htmlFor="row-recommended">
              <Input
                id="row-recommended"
                type="number"
                min="0"
                value={rowForm.recommended}
                onChange={(event) => setRowForm((form) => ({ ...form, recommended: event.target.value }))}
                placeholder="computed"
              />
            </Field>
            <Field
              label="Premium (₹, optional)"
              htmlFor="row-premium"
              hint="The bigger version. The AI project manager offers it when a client asks for more than Recommended. Empty: a manager handles that ask."
            >
              <Input
                id="row-premium"
                type="number"
                min="0"
                value={rowForm.premium}
                onChange={(event) => setRowForm((form) => ({ ...form, premium: event.target.value }))}
                placeholder="not offered"
              />
            </Field>
            <Field
              label="What Basic includes (optional)"
              htmlFor="row-includes-basic"
              hint={`One item per line, up to ${MAX_INCLUDES}. Empty: the bot's own list for the service.`}
            >
              <Textarea
                id="row-includes-basic"
                rows={4}
                value={rowForm.includesBasic}
                onChange={(event) => setRowForm((form) => ({ ...form, includesBasic: event.target.value }))}
                placeholder={"a product gallery\na WhatsApp order button\na contact page"}
              />
            </Field>
            <Field
              label="What Recommended includes (optional)"
              htmlFor="row-includes-recommended"
              hint="Its own full list, one item per line. Empty: the Basic list plus the bot's extras."
            >
              <Textarea
                id="row-includes-recommended"
                rows={4}
                value={rowForm.includesRecommended}
                onChange={(event) => setRowForm((form) => ({ ...form, includesRecommended: event.target.value }))}
                placeholder={"a product gallery\na WhatsApp order button\nonline orders\nGoogle Maps"}
              />
            </Field>
            <Field
              label="What Premium includes (optional)"
              htmlFor="row-includes-premium"
              hint="Its own full list, one item per line. Used when a client picks the Premium version."
            >
              <Textarea
                id="row-includes-premium"
                rows={4}
                value={rowForm.includesPremium}
                onChange={(event) => setRowForm((form) => ({ ...form, includesPremium: event.target.value }))}
                placeholder={"a product gallery\nonline orders\nGoogle Maps\na blog\nsearch engine setup"}
              />
            </Field>
            <Field
              label="Small scope words (optional)"
              htmlFor="row-small-words"
              hint="One per line. When the client's answers have one of these, the bot's one price is this row's Basic price (the client's budget still caps it). Empty: the bot's own words for the service."
            >
              <Textarea
                id="row-small-words"
                rows={3}
                value={rowForm.smallWords}
                onChange={(event) => setRowForm((form) => ({ ...form, smallWords: event.target.value }))}
                placeholder={"8 posts\nlogo only\njust one page"}
              />
            </Field>
            <div className="md:col-span-2">
              <SwitchRow
                id="row-ad-spend-note"
                label="Say that ad spend is paid separately"
                hint="Adds “Ad spend is paid by you directly to Meta or Google.” to the plan, the proposal and the receipt. On by default for Performance Marketing rows."
                checked={rowForm.adSpendNote ?? adSpendDefault(rowForm.service)}
                onCheckedChange={(checked) => setRowForm((form) => ({ ...form, adSpendNote: checked }))}
              />
            </div>
            <div className="md:col-span-2">
              <SwitchRow
                id="row-open-ended"
                label="Open ended (shown as “₹1 lakh+”)"
                checked={rowForm.openEnded}
                onCheckedChange={(checked) => setRowForm((form) => ({ ...form, openEnded: checked }))}
              />
            </div>
          </div>
          {rowFormErrors.length ? <ErrorList errors={rowFormErrors.map((message) => ({ message }))} /> : null}
          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="outline" onClick={() => setRowDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={applyRowForm}>{editingIndex >= 0 ? "Apply changes" : "Add row"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* -------------------------------------------------------- lead drawer */}
      <Sheet open={leadDetailOpen} onOpenChange={setLeadDetailOpen}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <Bot className="h-5 w-5 text-primary" />
              {leadDetail?.lead?.displayName || leadDetail?.lead?.phone || "Lead"}
            </SheetTitle>
            <SheetDescription>
              {leadDetail?.lead?.phone} · stage {leadDetail?.lead?.stage} · {leadDetail?.lead?.language || "en"}
            </SheetDescription>
          </SheetHeader>
          {leadDetail?.lead ? (
            <div className="space-y-5 px-4 pb-6">
              <div className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/20 p-4 text-sm">
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Service</p>
                  <p className="font-medium">
                    {(leadDetail.lead.services || []).map((s) => SALES_SERVICE_LABEL[s] || s).join(" + ") || "—"}
                  </p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Business</p>
                  <p className="font-medium">
                    {leadDetail.lead.businessName || leadDetail.lead.businessText || leadDetail.lead.business || "—"}
                  </p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Amount</p>
                  <p className="font-medium">
                    {formatInr(leadDetail.lead.amount)}
                    {leadDetail.lead.chosenOption ? ` (${leadDetail.lead.chosenOption})` : ""}
                  </p>
                </div>
                {leadDetail.lead.ad?.headline ? (
                  <div className="col-span-2 space-y-1">
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">
                      Ad{leadDetail.lead.ad.sourceType ? ` (${leadDetail.lead.ad.sourceType})` : ""}
                    </p>
                    <p className="font-medium">{leadDetail.lead.ad.headline}</p>
                    {leadDetail.lead.ad.body ? (
                      <p className="text-xs text-muted-foreground">{leadDetail.lead.ad.body}</p>
                    ) : null}
                    {safeHttpUrl(leadDetail.lead.ad.sourceUrl) ? (
                      <a
                        href={safeHttpUrl(leadDetail.lead.ad.sourceUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                      >
                        <ExternalLink className="h-3 w-3" />
                        Open ad
                      </a>
                    ) : null}
                  </div>
                ) : (
                  <div>
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">Ad click</p>
                    <p className="font-medium">{leadDetail.lead.adClick ? "Yes" : "No"}</p>
                  </div>
                )}
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Project</p>
                  <p className="break-all font-mono text-xs">{leadDetail.lead.projectId || "—"}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Last message</p>
                  <p className="font-medium">{formatDateTime(leadDetail.lead.lastMessageAt)}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Created</p>
                  <p className="font-medium">{formatDateTime(leadDetail.lead.createdAt)}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Follow-ups</p>
                  <p className="font-medium">
                    {leadDetail.lead.followUpsStopped
                      ? "Stopped"
                      : leadDetail.lead.nextFollowUpAt
                        ? `Next ${formatDateTime(leadDetail.lead.nextFollowUpAt)}`
                        : "None planned"}
                  </p>
                </div>
              </div>

              {leadDetail.prepayments?.length ? (
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Prepayments</h3>
                  {leadDetail.prepayments.map((p) => (
                    <div key={p.id} className="flex items-center justify-between rounded-lg border p-3 text-sm">
                      <span>
                        {formatInr(p.totalAmount)} · {formatDateTime(p.createdAt)}
                      </span>
                      <Badge className={STATUS_BADGE[p.status] || ""}>{p.status}</Badge>
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="space-y-2">
                <h3 className="text-sm font-semibold">Brief</h3>
                <pre className="max-h-64 overflow-auto rounded-lg border bg-muted/30 p-3 text-xs">
                  {JSON.stringify(leadDetail.lead.brief || {}, null, 2)}
                </pre>
              </div>

              <div className="space-y-2">
                <h3 className="text-sm font-semibold">Events (newest first, last 100)</h3>
                {leadDetailLoading ? (
                  <div className="flex justify-center py-6">
                    <Loader2 className="h-6 w-6 animate-spin text-primary" />
                  </div>
                ) : leadDetail.events?.length ? (
                  <ul className="space-y-2">
                    {leadDetail.events.map((event) => (
                      <li key={event.id} className="rounded-lg border p-3">
                        <div className="flex items-center justify-between gap-2">
                          <Badge variant="secondary">{event.type}</Badge>
                          <span className="text-xs text-muted-foreground">{formatDateTime(event.createdAt)}</span>
                        </div>
                        {event.data && Object.keys(event.data).length ? (
                          <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all text-xs text-muted-foreground">
                            {JSON.stringify(event.data, null, 2)}
                          </pre>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">No events yet.</p>
                )}
              </div>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>

      {/* -------------------------------------------------------- confirm dialog */}
      <AlertDialog open={Boolean(confirm)} onOpenChange={(open) => !open && !confirmBusy && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirm?.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={confirmBusy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={confirmBusy}
              className={confirm?.destructive ? "bg-red-600 text-white hover:bg-red-700" : ""}
              onClick={(event) => {
                event.preventDefault();
                void runConfirm();
              }}
            >
              {confirmBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {confirm?.actionLabel || "Confirm"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdminLayout>
  );
}
