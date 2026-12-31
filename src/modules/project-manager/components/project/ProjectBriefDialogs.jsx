// The full brief and the client profile windows of the PM project page (moved from the page).
import PropTypes from "prop-types";
import { formatRupees } from "@/modules/project-manager/lib/pm-plain";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const initialsOf = (name) =>
  String(name || "Client")
    .split(" ")
    .map((part) => part?.[0] || "")
    .join("")
    .slice(0, 2)
    .toUpperCase();

function BriefSections({ sections, fallbackText }) {
  if (sections.length === 0) {
    return (
      <div className="rounded-xl border border-border/70 bg-muted/30 p-4">
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">{fallbackText}</p>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {sections.map((section, idx) => (
        <div key={`${section.title}-${idx}`} className="overflow-hidden rounded-xl border border-border/70 bg-card">
          <h4 className="border-b border-border/70 bg-muted/40 px-4 py-2 text-sm font-semibold text-foreground">{section.title}</h4>
          <div className="space-y-3 p-4">
            {section.content ? (
              <p className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{section.content}</p>
            ) : null}
            {section.items.length > 0 ? (
              <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
                {section.items.map((item, itemIdx) => (
                  <li key={itemIdx} className="flex items-start gap-2 rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-sm text-foreground">
                    <span className="mt-2 size-1.5 shrink-0 rounded-full bg-muted-foreground" aria-hidden="true" />
                    <span className="leading-relaxed">{item}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}

BriefSections.propTypes = {
  sections: PropTypes.arrayOf(PropTypes.object).isRequired,
  fallbackText: PropTypes.string,
};

export function ProjectBriefDialog({ open, onOpenChange, title, clientName, expertName, price, sections, description, onOpenClient }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl overflow-hidden rounded-2xl p-0">
        <DialogHeader className="border-b border-border/70 p-6 pb-4">
          <DialogTitle>{title || "Untitled project"}</DialogTitle>
          <DialogDescription>What the client asked for, in full.</DialogDescription>
        </DialogHeader>

        <div className="subtle-scrollbar max-h-[75vh] space-y-5 overflow-y-auto p-6">
          <dl className="flex flex-wrap gap-2 text-sm">
            <div className="flex items-center gap-2 rounded-full border border-border/70 px-3 py-1">
              <dt className="text-muted-foreground">Client</dt>
              <dd className="font-medium text-foreground">{clientName || "Unknown"}</dd>
            </div>
            <div className="flex items-center gap-2 rounded-full border border-border/70 px-3 py-1">
              <dt className="text-muted-foreground">Price</dt>
              <dd className="font-medium text-foreground">{formatRupees(price || 0)}</dd>
            </div>
            {expertName ? (
              <div className="flex items-center gap-2 rounded-full border border-border/70 px-3 py-1">
                <dt className="text-muted-foreground">Expert</dt>
                <dd className="font-medium text-foreground">{expertName}</dd>
              </div>
            ) : null}
          </dl>

          <BriefSections sections={sections} fallbackText={description || "No description yet."} />

          <div className="flex justify-end">
            <Button type="button" variant="outline" className="rounded-full" onClick={onOpenClient}>
              Client profile
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

ProjectBriefDialog.propTypes = {
  open: PropTypes.bool.isRequired,
  onOpenChange: PropTypes.func.isRequired,
  title: PropTypes.string,
  clientName: PropTypes.string,
  expertName: PropTypes.string,
  price: PropTypes.number,
  sections: PropTypes.arrayOf(PropTypes.object).isRequired,
  description: PropTypes.string,
  onOpenClient: PropTypes.func.isRequired,
};

export function ClientProfileDialog({ open, onOpenChange, client, company, price, sections, requirementsText, onOpenBrief }) {
  const name = client?.clientName || "Unknown client";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl overflow-hidden rounded-2xl p-0">
        <DialogHeader className="border-b border-border/70 p-6 pb-4">
          <DialogTitle>Client profile</DialogTitle>
          <DialogDescription>Who the client is and what they asked for.</DialogDescription>
        </DialogHeader>

        <div className="subtle-scrollbar max-h-[80vh] space-y-6 overflow-y-auto p-6">
          <div className="flex min-w-0 items-center gap-3">
            <Avatar className="size-12 shrink-0 rounded-xl border border-border">
              <AvatarImage src={client?.avatar || ""} alt="" />
              <AvatarFallback className="rounded-xl bg-muted text-sm font-semibold text-foreground">{initialsOf(name)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <p className="truncate text-base font-semibold text-foreground">{name}</p>
              {company ? <p className="truncate text-sm text-muted-foreground">{company}</p> : null}
            </div>
          </div>

          <dl className="grid gap-4 rounded-xl border border-border/70 bg-muted/30 p-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">Name</dt>
              <dd className="mt-0.5 truncate text-sm font-medium text-foreground">{name}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">Email</dt>
              <dd className="mt-0.5 truncate text-sm font-medium text-foreground" title={client?.email || undefined}>
                {client?.email || "Not available"}
              </dd>
            </div>
            {company ? (
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">Company</dt>
                <dd className="mt-0.5 truncate text-sm font-medium text-foreground">{company}</dd>
              </div>
            ) : null}
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">Price</dt>
              <dd className="mt-0.5 text-sm font-medium text-foreground">{formatRupees(price || 0)}</dd>
            </div>
          </dl>

          <div>
            <h4 className="mb-3 text-sm font-semibold text-foreground">What the client asked for</h4>
            <div className="subtle-scrollbar max-h-[44vh] overflow-y-auto pr-1">
              <BriefSections sections={sections} fallbackText={requirementsText || "No requirements shared yet."} />
            </div>
          </div>

          <div className="flex justify-end border-t border-border/70 pt-4">
            <Button type="button" variant="outline" className="rounded-full" onClick={onOpenBrief}>
              Full brief
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

ClientProfileDialog.propTypes = {
  open: PropTypes.bool.isRequired,
  onOpenChange: PropTypes.func.isRequired,
  client: PropTypes.object,
  company: PropTypes.string,
  price: PropTypes.number,
  sections: PropTypes.arrayOf(PropTypes.object).isRequired,
  requirementsText: PropTypes.string,
  onOpenBrief: PropTypes.func.isRequired,
};
