import { useEffect, useState } from "react";
import { toast } from "sonner";
import MessageCircle from "lucide-react/dist/esm/icons/message-circle";
import { useAuth } from "@/shared/context/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { normalizeIndianMobile, pmAlertsApi } from "@/modules/project-manager/services/pm-alerts-api";

// Round 3: a small banner when the signed-in project manager has no WhatsApp number for AI PM alerts.
// It loads GET /pm/me/alert-setup itself and renders nothing while loading, on an error, or once the
// number is set. With canSaveNumber (admins) it has a field and Save; otherwise it shows how to fix it
// ("Ask an admin to add your WhatsApp number"). Usage: <PmWhatsAppPrompt />

export const PmWhatsAppPrompt = () => {
  const { authFetch } = useAuth();
  const [setup, setSetup] = useState(null);
  const [phone, setPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    pmAlertsApi
      .getAlertSetup(authFetch)
      .then((data) => {
        if (alive) setSetup(data);
      })
      .catch(() => {
        if (alive) setSetup(null);
      });
    return () => {
      alive = false;
    };
  }, [authFetch]);

  if (!setup || setup.whatsapp?.hasNumber) return null;

  const save = async (event) => {
    event.preventDefault();
    if (!normalizeIndianMobile(phone)) {
      setError("Enter an Indian mobile number: +91 and 10 digits.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const result = await pmAlertsApi.saveWhatsapp(authFetch, phone);
      toast.success(result?.message || "Saved.");
      setSetup((current) => ({ ...current, whatsapp: result?.data || { hasNumber: true, masked: null } }));
    } catch (saveError) {
      setError(saveError?.message || "Could not save the number.");
    } finally {
      setSaving(false);
    }
  };

  const emailNote = setup.email?.hasEmail ? "Until then, alerts come by email only." : "Until then, alerts cannot reach you.";

  return (
    <div
      id="pm-whatsapp"
      role="status"
      className="flex flex-col gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 sm:flex-row sm:items-center"
    >
      <MessageCircle className="hidden h-4 w-4 shrink-0 sm:block" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="font-semibold">Add your WhatsApp number to get project alerts</p>
        <p className="text-xs">{setup.canSaveNumber ? emailNote : `${setup.howToFix || "Ask an admin to add your WhatsApp number"}. ${emailNote}`}</p>
      </div>
      {setup.canSaveNumber ? (
        <form onSubmit={save} className="flex w-full flex-col gap-1 sm:w-auto" noValidate>
          <div className="flex gap-2">
            <Input
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="+91 98765 43210"
              aria-label="Your WhatsApp number"
              aria-invalid={Boolean(error)}
              value={phone}
              onChange={(event) => {
                setPhone(event.target.value);
                if (error) setError("");
              }}
              className="h-8 w-full bg-white sm:w-48"
            />
            <Button type="submit" size="sm" disabled={saving} className="h-8 rounded-full px-4 text-xs">
              {saving ? "Saving..." : "Save"}
            </Button>
          </div>
          {error ? (
            <p className="text-xs text-rose-700" role="alert">
              {error}
            </p>
          ) : null}
        </form>
      ) : null}
    </div>
  );
};

export default PmWhatsAppPrompt;
