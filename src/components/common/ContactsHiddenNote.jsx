// A small line under a project chat message whose contact details are hidden (phone numbers, emails,
// UPI ids, WhatsApp / Telegram / outside payment links). The server decides (backend/src/lib/
// chat-contact-privacy.js) and flags the message:
//   contactsHidden + showsOriginal  → staff view: "Hidden from client and expert"
//   contactsHidden (own message)    → the sender's safety notice
// Nothing for anyone else (they simply see "[hidden]" in the text).
import EyeOff from "lucide-react/dist/esm/icons/eye-off";
import ShieldCheck from "lucide-react/dist/esm/icons/shield-check";
import { cn } from "@/shared/lib/utils";
import { CONTACT_HIDDEN_NOTICE, CONTACT_HIDDEN_STAFF_MARK } from "@/shared/lib/contact-mask";

const ContactsHiddenNote = ({ message, own = false, className = "" }) => {
  if (!message?.contactsHidden) return null;

  if (message.showsOriginal) {
    return (
      <p
        className={cn(
          "mt-1 inline-flex items-center gap-1 px-1 text-[10px] font-medium text-amber-700 dark:text-amber-400",
          className,
        )}
      >
        <EyeOff className="size-3 shrink-0" aria-hidden="true" />
        <span>{CONTACT_HIDDEN_STAFF_MARK}</span>
      </p>
    );
  }

  if (!own) return null;

  return (
    <p
      className={cn(
        "mt-1 inline-flex max-w-full items-start gap-1 px-1 text-[11px] leading-4 text-muted-foreground",
        className,
      )}
    >
      <ShieldCheck className="mt-px size-3.5 shrink-0" aria-hidden="true" />
      <span>{CONTACT_HIDDEN_NOTICE}</span>
    </p>
  );
};

export default ContactsHiddenNote;
