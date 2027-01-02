// Admin → Website content → Contact and business (round 8, W1): the details shown on the contact page,
// the footer WhatsApp link, the help button and the business details block of every legal page.
// Edited once here. Save, History, Restore (setting "business").
import { useEffect, useMemo, useState } from "react";
import Building2 from "lucide-react/dist/esm/icons/building-2";
import Loader2 from "lucide-react/dist/esm/icons/loader-2";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatPhoneDisplay } from "@/shared/lib/site-info";
import SettingSaveBar from "./SettingSaveBar";
import { formatDateTime } from "./format";
import { useSiteSetting } from "./useSiteSetting";

const FIELDS = [
  { name: "businessName", label: "Business name", hint: "Shown as \"Catalance is run by ...\" on the legal pages and before the address on the contact page. Leave it empty to show neither." }, // round 8 (lead)
  { name: "gstin", label: "GSTIN", hint: "Shown on the legal pages. Leave it empty to hide it." },
  { name: "address", label: "Address", hint: "The full address, shown on the contact page and the legal pages." },
  { name: "email", label: "Email", hint: "The contact email on the contact page and the legal pages." },
  { name: "whatsappNumber", label: "WhatsApp number", hint: "With the country code. Used by every WhatsApp button on the website. Default: the number the website showed before." }, // round 8 (lead)
  { name: "callNumber", label: "Phone for calls (optional)", hint: "Empty = calls go to the WhatsApp number. Add another number if that one cannot take calls." },
  { name: "hours", label: "Working hours", hint: "For example: Monday to Saturday, 9am to 9pm." },
];

const toDraft = (value) => Object.fromEntries(FIELDS.map(({ name }) => [name, value?.[name] ? (name.endsWith("Number") ? formatPhoneDisplay(value[name]) : String(value[name])) : ""]));

const BusinessDetailsCard = () => {
  const setting = useSiteSetting("business");
  const { state, loading } = setting;
  const [draft, setDraft] = useState(null);

  useEffect(() => {
    if (state) setDraft(toDraft(state.value));
  }, [state]);

  const saved = useMemo(() => (state ? JSON.stringify(toDraft(state.value)) : ""), [state]);
  const isChanged = Boolean(draft && state && JSON.stringify(draft) !== saved);

  if (loading && !state) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="size-7 animate-spin text-primary" />
      </div>
    );
  }
  if (!state || !draft) {
    return (
      <Card className="rounded-[24px]">
        <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
          <p className="text-sm text-muted-foreground">The contact and business details could not be loaded.</p>
          <Button variant="outline" onClick={() => setting.load().catch(() => {})}>
            Try again
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <Card className="rounded-[24px] border-border shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-xl font-bold">
                <Building2 className="size-5 text-primary" />
                Contact and business details
              </CardTitle>
              <p className="mt-1 max-w-3xl text-xs text-muted-foreground">
                Edited once here and used on the contact page, the footer, the help button and the business details block of every legal page. Change the business name, GSTIN and address when the Catalance LLP is registered.
              </p>
            </div>
            <Badge variant="outline" className="self-start rounded-full px-3 py-1 text-xs">
              {state.isDefault ? "Using the defaults" : `Last saved ${formatDateTime(state.updatedAt)}`}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          {FIELDS.map((field) => {
            const error = setting.errorFor(field.name);
            return (
              <div key={field.name} className={field.name === "address" ? "space-y-1.5 md:col-span-2" : "space-y-1.5"}>
                <Label htmlFor={`site-business-${field.name}`} className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {field.label}
                </Label>
                <Input
                  id={`site-business-${field.name}`}
                  value={draft[field.name]}
                  maxLength={field.name === "address" ? 300 : 160}
                  onChange={(event) => setDraft((current) => ({ ...current, [field.name]: event.target.value }))}
                  className="h-10 rounded-xl"
                />
                <p className={error ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>{error || field.hint}</p>
              </div>
            );
          })}
          <div className="md:col-span-2">
            <Button variant="ghost" size="sm" className="rounded-lg px-2 text-xs" onClick={() => setDraft(toDraft(state.defaults))}>
              <RotateCcw className="mr-1 size-3.5" />
              Use the default details
            </Button>
          </div>
        </CardContent>
      </Card>

      <SettingSaveBar
        id="site-business"
        what="contact and business details"
        isChanged={isChanged}
        history={state.history || []}
        onDiscard={() => setDraft(toDraft(state.value))}
        onSave={(note) => setting.save(draft, note)}
        onRestore={(versionId) => setting.restore(versionId)}
        notePlaceholder="e.g. LLP registered, new address"
      />
    </div>
  );
};

export default BusinessDetailsCard;
