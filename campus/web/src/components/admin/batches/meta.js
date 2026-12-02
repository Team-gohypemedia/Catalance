/** Shared helpers for course batches (Learn & Earn launch). Admin console only. */

/** Stored status is OPEN | CLOSED | CANCELLED; the API adds displayStatus (OPEN | FULL | CLOSED | CANCELLED | STARTED). */
export const BATCH_STATUS = {
  OPEN: { label: "Open", tone: "success" },
  FULL: { label: "Full", tone: "warning" },
  STARTED: { label: "Started", tone: "sky" },
  CLOSED: { label: "Closed", tone: "neutral" },
  CANCELLED: { label: "Cancelled", tone: "danger" },
};

export const EDITABLE_BATCH_STATUSES = [
  { value: "OPEN", label: "Open for payment" },
  { value: "CLOSED", label: "Closed (no new payments)" },
  { value: "CANCELLED", label: "Cancelled" },
];

/** Falls back to a client-side guess when an older API omits the derived fields. */
export function batchDisplayStatus(b) {
  if (!b) return "OPEN";
  if (b.displayStatus) return b.displayStatus;
  if (b.status === "CANCELLED" || b.status === "CLOSED") return b.status;
  if (b.seats && (b.seatsTaken || 0) >= b.seats) return "FULL";
  if (b.startDate && new Date(b.startDate) <= new Date()) return "STARTED";
  return "OPEN";
}

export const seatsLeftOf = (b) => (b?.seatsLeft ?? Math.max(0, (b?.seats || 0) - (b?.seatsTaken || 0)));

/** ISO → "YYYY-MM-DD" for <input type="date"> (calendar day in IST/local time). */
export function toDateInput(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/** "YYYY-MM-DD" → ISO at local midnight (or the end of that day). */
export function fromDateInput(v, endOfDay = false) {
  if (!v) return null;
  return new Date(`${v}T${endOfDay ? "23:59:59.999" : "00:00:00"}`).toISOString();
}

/** The 20 Catalance services a Learn & Earn course maps to (ids from the Catalance service catalogue). */
export const CATALANCE_SERVICES = [
  { key: "branding", label: "Branding Kit" },
  { key: "website_uiux", label: "Web Development" },
  { key: "seo", label: "SEO" },
  { key: "social_media_marketing_organic", label: "Social Media Marketing" },
  { key: "paid_advertising_performance", label: "Paid Advertising" },
  { key: "app_development", label: "App Development" },
  { key: "software_development", label: "Software Development" },
  { key: "lead_generation", label: "Lead Generation" },
  { key: "video_services", label: "Video Services" },
  { key: "writing_content", label: "Writing & Content" },
  { key: "customer_support", label: "Customer Support" },
  { key: "influencer_marketing", label: "Influencer Marketing" },
  { key: "ugc_marketing", label: "UGC Marketing" },
  { key: "ai_automation", label: "AI Automation" },
  { key: "whatsapp_chatbot", label: "WhatsApp Chatbot" },
  { key: "creative_design", label: "Creative & Design" },
  { key: "modeling_3d", label: "3D Modeling" },
  { key: "cgi_video_services", label: "CGI Video Services" },
  { key: "crm_erp_integrated_solutions", label: "CRM & ERP" },
  { key: "voice_agent", label: "Voice Agent" },
];
export const serviceLabel = (key) => CATALANCE_SERVICES.find((s) => s.key === key)?.label || key;

/** A safe file name part: "SEO — Jan 2027" → "seo-jan-2027" */
export const slugPart = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "batch";
