// Round 4 (C1): badge labels for the expert account and KYC states (admin-experts.routes.js).
export const ACCOUNT_STATE = {
  APPROVED: { label: "Approved", className: "bg-green-100 text-green-700 border-0" },
  PENDING: { label: "Pending approval", className: "bg-primary/10 text-primary border-0" },
  REJECTED: { label: "Rejected", className: "bg-red-100 text-red-700 border-0" },
  SUSPENDED: { label: "Suspended", className: "bg-muted text-muted-foreground border-0" },
};
export const KYC_STATE = {
  APPROVED: { label: "KYC approved", className: "bg-green-100 text-green-700 border-0" },
  PENDING: { label: "KYC not reviewed", className: "bg-amber-100 text-amber-700 border-0" },
  REJECTED: { label: "KYC rejected", className: "bg-red-100 text-red-700 border-0" },
};
