import MessageCircle from "lucide-react/dist/esm/icons/message-circle";
import X from "lucide-react/dist/esm/icons/x";
import { toast } from "sonner";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

const normalizeWhatsappDigits = (value) => {
  let digits = String(value || "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return digits.length >= 11 ? digits : null;
};

export const getProjectManagerWhatsappLink = (manager) => {
  if (!manager) return null;
  if (manager.whatsappLink) return manager.whatsappLink;
  const digits = normalizeWhatsappDigits(
    manager.whatsappNumber || manager.phoneNumber || manager.phone,
  );
  return digits ? `https://wa.me/${digits}` : null;
};

const getInitials = (name = "") =>
  String(name || "PM")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "PM";

// Round 4 (C2): `title` / `subtitle` let the expert's project page show the same card with its own words.
const ProjectManagerWelcomeCard = ({ manager, className = "", onDismiss, title = null, subtitle = null }) => {
  if (!manager?.fullName) return null;
  const whatsappLink = getProjectManagerWhatsappLink(manager);

  return (
    <Card className={className}>
      <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar className="h-12 w-12 shrink-0 border bg-background">
            <AvatarImage src={manager.avatar || undefined} alt={manager.fullName} className="object-cover" />
            <AvatarFallback className="bg-primary/10 text-primary">
              {getInitials(manager.fullName)}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground dark:text-white">
              {title || `Welcome aboard! Meet ${manager.fullName}, your project manager.`}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {subtitle || "Your single point of contact for this project."}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {whatsappLink ? (
            <Button asChild size="sm" className="rounded-full">
              <a href={whatsappLink} target="_blank" rel="noopener noreferrer">
                <MessageCircle className="mr-1.5 h-4 w-4" />
                Say Hi on WhatsApp
              </a>
            </Button>
          ) : null}
          {onDismiss ? (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-8 w-8 rounded-full"
              onClick={onDismiss}
              aria-label="Dismiss"
            >
              <X className="h-4 w-4" />
            </Button>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
};

/**
 * Shows the PM card right after a successful payment. Pass the
 * `assignedManager` from the payment verify response.
 */
export const showProjectManagerWelcome = (manager) => {
  if (!manager?.fullName) return;
  toast.custom(
    (toastId) => (
      <ProjectManagerWelcomeCard
        manager={manager}
        className="w-[min(92vw,420px)] shadow-lg"
        onDismiss={() => toast.dismiss(toastId)}
      />
    ),
    { id: `pm-welcome-${manager.id}`, duration: 30000 },
  );
};

export default ProjectManagerWelcomeCard;
