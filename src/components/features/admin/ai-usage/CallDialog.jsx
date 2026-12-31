// Everything stored about one AI call. Prompts and replies are never stored or shown.
import React from "react";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatCount, formatCurrency, formatDateTime, formatDuration } from "./format";

const rowsOf = (call) => [
  ["Time", formatDateTime(call.createdAt)],
  ["Feature", call.featureKey],
  ["Title", call.title],
  ["Provider", call.provider],
  ["Model", call.model],
  ["Status", call.responseStatus],
  ["HTTP code", call.responseStatusCode],
  ["Duration", formatDuration(call.durationMs)],
  ["Prompt tokens", formatCount(call.promptTokens)],
  ["Reply tokens", formatCount(call.completionTokens)],
  ["Total tokens", formatCount(call.totalTokens)],
  ["Cost", `${formatCurrency(call.costInRupees)}${call.costRecalculated ? " (recalculated from tokens)" : ""}`],
  ["Test call", call.isTest ? "Yes" : "No"],
  ["Visitor type", call.visitorType],
  ["User", call.user ? `${call.user.fullName || ""} ${call.user.email || ""}`.trim() : call.userId],
  ["User id", call.userId],
  ["Project", call.project ? call.project.title : null],
  ["Client", call.project?.clientName],
  ["Project id", call.projectId],
  ["Guest session", call.guestSessionId],
  ["Guest identifier", call.guestIdentifier],
  ["Page", call.pagePath],
  ["Page address", call.pageUrl],
  ["Request path", call.requestPath],
  ["Route", call.routeKey],
  ["Saved details", (call.metadataKeys || []).join(", ")],
  ...Object.entries(call.metadata || {}),
  ["Record id", call.id],
];

const CallDialog = ({ call, onClose }) => (
  <Dialog open={Boolean(call)} onOpenChange={(open) => (open ? null : onClose())}>
    <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>AI call</DialogTitle>
        <DialogDescription>Everything saved about this call. Prompts and replies are not saved.</DialogDescription>
      </DialogHeader>
      {call ? (
        <dl className="grid grid-cols-[minmax(120px,max-content)_1fr] gap-x-4 gap-y-2 text-sm">
          {rowsOf(call).map(([name, value]) => (
            <React.Fragment key={name}>
              <dt className="text-muted-foreground">{name}</dt>
              <dd className="break-all">{value === null || value === undefined || value === "" ? "Not recorded" : String(value)}</dd>
            </React.Fragment>
          ))}
        </dl>
      ) : null}
    </DialogContent>
  </Dialog>
);

export default CallDialog;
